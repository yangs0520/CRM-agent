/**
 * The company Telegram account's session over GramJS (`telegram` 2.26.22, kit 0.10.0, PRD Q92): the only module that
 * loads GramJS. It implements api.ts - TgUserApi for the service and the whoami / logout commands, TgUserLoginApi for
 * `crm tg-user-login` - and makes exactly these requests, nothing else:
 *
 *   users.GetUsers([InputUserSelf]) · contacts.GetContacts(hash 0) · messages.GetDialogs(limit 200, users only) ·
 *   messages.SendMessage(InputPeerUser, plain text) · auth.LogOut                                          (TgUserApi)
 *   auth.SendCode · auth.SignIn · account.GetPassword · auth.CheckPassword                            (TgUserLoginApi)
 *
 * GramJS itself keeps the connection (InitConnection with help.GetConfig on connect, pings, updates.GetState when idle,
 * users.GetUsers after a reconnect, the data-centre switch of a login). Updates Telegram pushes to the session are
 * dropped in memory: no handler is registered.
 *
 * - StringSession only, always as an object: GramJS turns a plain string into a StoreSession that writes the session
 *   to disk (node-localstorage) - never used here.
 * - A logger that writes nothing (level none, and log() empty): GramJS's own lines can carry ids and errors.
 * - The device the account's "Active sessions" list shows: G9 CRM (VM) · Linux · the kit version · ko.
 * - connectionRetries 3; floodSleepThreshold 0 (every FLOOD_WAIT comes back to the caller, which decides); each request
 *   has its own time limit (60 s, connecting 30 s): GramJS waits for a connection without end otherwise. GramJS
 *   reconnects by itself after a drop - a request waits for that instead of racing it - and gives up after
 *   connectionRetries tries; only then (idle and disconnected) does the next request connect again.
 * - One client per process (a second open throws until the first is closed): two connections with one session make
 *   Telegram drop both (AUTH_KEY_DUPLICATED). Other `crm` commands talk to the running service through the database.
 * - Errors become TgUserError (api.ts): the kind, Telegram's error name, a Korean message - never the request's values.
 */
import { Api, errors, helpers, Logger, password as srp, sessions, TelegramClient } from "telegram";
import type { TelegramClientParams } from "telegram/client/telegramBaseClient.js";
import { LogLevel } from "telegram/extensions/Logger.js";
import { KIT_VERSION } from "../../version.js";
import { ConfigError, type Secret } from "../../whatsapp/config.js";
import {
  cleanRpcName,
  last4,
  randomLong,
  TG_ACCESS_HASH_RE,
  TG_TEXT_MAX,
  TG_USER_ID_RE,
  TG_USERNAME_RE,
  TgUserError,
  tgUserErrorKind,
  type TgCodeVia,
  type TgUserApi,
  type TgUserContact,
  type TgUserLoginApi,
  type TgUserMe,
} from "./api.js";
import type { TgUserCredentials } from "./config.js";

/** What the account's "Active sessions" list shows for this VM (InitConnection). */
export const TG_USER_DEVICE = { deviceModel: "G9 CRM (VM)", systemVersion: "Linux", appVersion: KIT_VERSION, langCode: "ko", systemLangCode: "ko" } as const;
export const TG_USER_CONNECTION_RETRIES = 3;
export const TG_USER_TIMEOUT_MS = 60_000;
export const TG_USER_CONNECT_TIMEOUT_MS = 30_000;
/** GetDialogs page size of resolveUser. */
export const TG_DIALOGS_LIMIT = 200;
/** The requests this module makes (the test checks the source against it). */
export const TG_USER_REQUESTS: readonly string[] = [
  "users.GetUsers", "contacts.GetContacts", "messages.GetDialogs", "messages.SendMessage", "auth.LogOut",
  "auth.SendCode", "auth.SignIn", "account.GetPassword", "auth.CheckPassword",
];

/** The part of GramJS's TelegramClient used here (tests substitute a fake: no network). */
export interface GramJsClientLike {
  readonly connected: boolean | undefined;
  /** GramJS is connecting or reconnecting by itself right now: a second connect() would race it. */
  readonly connecting?: boolean;
  connect(): Promise<boolean>;
  invoke(request: Api.AnyRequest): Promise<unknown>;
  destroy(): Promise<void>;
}

/** A TelegramClient as GramJsClientLike: `connecting` from its sender (GramJS's own connect loop or auto-reconnect). */
function clientLike(c: TelegramClient): GramJsClientLike {
  return {
    get connected() {
      return c.connected;
    },
    get connecting() {
      const s = c._sender;
      return !!s && (s.isConnecting || s.isReconnecting);
    },
    connect: () => c.connect(),
    invoke: (request) => c.invoke(request),
    destroy: () => c.destroy(),
  };
}

export interface GramJsOptions {
  /** Per request (default 60 s). */
  timeoutMs?: number;
  /** Connecting (default 30 s). */
  connectTimeoutMs?: number;
}

/** GramJS's logger, silenced: level none, and nothing written even if a level slips through. */
class SilentLogger extends Logger {
  constructor() {
    super(LogLevel.NONE);
  }
  override log(): void {}
}

// ------------------------------------------------------------------ one client per process

let openClients = 0;
const ONE_CLIENT = "only one Telegram account client per process (the session may not be used twice at once)";

/** Clients open in this process (0 or 1). */
export const tgUserClientsOpen = (): number => openClients;

function claimClient(): void {
  if (openClients > 0) throw new Error(ONE_CLIENT);
  openClients += 1;
}

// ------------------------------------------------------------------ errors

/** An error's class name ("TypeError"), never its text. */
const className = (err: unknown): string => {
  const n = (err as { name?: unknown } | null)?.name;
  return typeof n === "string" && /^[A-Za-z][A-Za-z0-9_]{0,40}$/u.test(n) ? n : "Error";
};

/** A system error code under a failure ("ECONNREFUSED"), or "". */
const errorCode = (err: unknown): string => {
  for (const e of [err, (err as { cause?: unknown } | null)?.cause]) {
    const c = (e as { code?: unknown } | null)?.code;
    if (typeof c === "string" && /^[A-Z][A-Z0-9_]{1,40}$/u.test(c)) return c;
  }
  return "";
};

/**
 * A GramJS failure as a TgUserError: FLOOD_WAIT (and the like) with its seconds, an RPC error by its name and code
 * (api.ts tgUserErrorKind), anything else - refused, reset, timed out, disconnected - NETWORK with the error class and
 * code only. `what` names the step ("보내기", "연락처" …).
 */
export function tgUserErrorOf(err: unknown, what: string): TgUserError {
  if (err instanceof TgUserError) return err;
  if (err instanceof errors.FloodWaitError || err instanceof errors.FloodTestPhoneWaitError || err instanceof errors.SlowModeWaitError) {
    const s = Number(err.seconds);
    const seconds = Number.isFinite(s) && s >= 0 ? Math.ceil(s) : null;
    return new TgUserError("FLOOD", `Telegram 이 ${what} 요청을 잠시 막았습니다(${seconds ?? "?"}초 기다림)`, { seconds, rpc: "FLOOD_WAIT" });
  }
  if (err instanceof errors.RPCError) {
    const rpc = cleanRpcName(err.errorMessage);
    const code = typeof err.code === "number" && Number.isInteger(err.code) ? err.code : null;
    const kind = tgUserErrorKind(rpc ?? "", code);
    return new TgUserError(kind, `Telegram ${what} — ${rpc ?? `오류 ${code ?? "?"}`}`, { rpc });
  }
  const code = errorCode(err);
  return new TgUserError("NETWORK", `Telegram 에 닿지 못했습니다(${what} · ${className(err)}${code ? ` · ${code}` : ""})`);
}

/** `p`, or NETWORK after `ms` (the request may still finish inside GramJS: a send repeats with the same random id). */
async function within<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      p,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new TgUserError("NETWORK", `Telegram 응답 없음(${what} · ${Math.round(ms / 1000)}초)`)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// ------------------------------------------------------------------ values

const big = (v: string | number) => helpers.returnBigInt(v);

/** A name as Telegram gives it: one line, at most 128 characters; null when empty. */
function plainName(v: string | null | undefined): string | null {
  const s = (v ?? "").replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ").replace(/\s+/gu, " ").trim();
  return s ? Array.from(s).slice(0, 128).join("") : null;
}

/** The user's username, or the first active one of several (collectible usernames). */
function usernameOf(u: Api.User): string | null {
  const names = [u.username, ...(u.usernames ?? []).filter((x) => x instanceof Api.Username && x.active).map((x) => (x as Api.Username).username)];
  return names.find((n): n is string => typeof n === "string" && TG_USERNAME_RE.test(n)) ?? null;
}

/** The E.164 digits Telegram gives (no "+"), or null. */
const phoneDigits = (v: string | null | undefined): string | null => (v && /^[1-9][0-9]{6,14}$/u.test(v) ? v : null);

function meOf(user: unknown): TgUserMe {
  if (!(user instanceof Api.User)) throw new TgUserError("INPUT", "Telegram 이 계정 정보를 주지 않았습니다");
  return { user_id: user.id.toString(), first_name: plainName(user.firstName), last_name: plainName(user.lastName), username: usernameOf(user), phone_last4: last4(user.phone) };
}

/** The message id in messages.SendMessage's answer (the one with our random id), or null when it carries none. */
export function sentMessageId(result: unknown, randomId: string): string | null {
  if (result instanceof Api.UpdateShortSentMessage) return String(result.id);
  const updates = result instanceof Api.Updates || result instanceof Api.UpdatesCombined ? result.updates : result instanceof Api.UpdateShort ? [result.update] : [];
  for (const u of updates) if (u instanceof Api.UpdateMessageID && u.randomId !== undefined && u.randomId.toString() === randomId) return String(u.id);
  for (const u of updates) if (u instanceof Api.UpdateNewMessage && u.message instanceof Api.Message && u.message.out) return String(u.message.id);
  return null;
}

// ------------------------------------------------------------------ the connection

class GramJsConnection {
  #closed = false;
  readonly #timeoutMs: number;
  readonly #connectTimeoutMs: number;

  constructor(
    readonly client: GramJsClientLike,
    opts: GramJsOptions,
  ) {
    claimClient();
    this.#timeoutMs = opts.timeoutMs ?? TG_USER_TIMEOUT_MS;
    this.#connectTimeoutMs = opts.connectTimeoutMs ?? TG_USER_CONNECT_TIMEOUT_MS;
  }

  /**
   * One request: connect when needed, then invoke - both with a time limit; failures as TgUserError. While GramJS is
   * (re)connecting by itself, the request waits for it (up to the connect limit) - never a second connect() racing
   * GramJS's own; connect() is called only when GramJS is idle and disconnected (never connected yet, or its
   * auto-reconnect gave up after connectionRetries).
   */
  async call(request: Api.AnyRequest, what: string): Promise<unknown> {
    if (this.#closed) throw new Error("the Telegram account client is closed");
    try {
      if (!this.client.connected) {
        const until = Date.now() + this.#connectTimeoutMs;
        while (this.client.connecting && !this.client.connected && Date.now() < until) {
          await new Promise((done) => setTimeout(done, Math.min(250, this.#connectTimeoutMs)));
        }
        if (!this.client.connected) {
          if (this.client.connecting) throw new TgUserError("NETWORK", `Telegram 에 다시 연결하는 중입니다(${what})`);
          const ok = await within(this.client.connect(), this.#connectTimeoutMs, `${what} · 연결`);
          if (!ok) throw new TgUserError("NETWORK", `Telegram 에 연결하지 못했습니다(${what})`);
        }
      }
      return await within(this.client.invoke(request), this.#timeoutMs, what);
    } catch (err) {
      throw tgUserErrorOf(err, what);
    }
  }

  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    openClients -= 1;
    await within(this.client.destroy(), 10_000, "끊기").catch(() => {});
  }
}

/** The client's settings: the device, 3 connection retries, every FLOOD_WAIT to the caller, a logger that writes nothing. */
export function tgUserClientParams(): TelegramClientParams {
  return { connectionRetries: TG_USER_CONNECTION_RETRIES, ...TG_USER_DEVICE, baseLogger: new SilentLogger(), floodSleepThreshold: 0 };
}

/** A TelegramClient for this session (a StringSession object, never a string), silenced; not connected yet. */
function newClient(creds: TgUserCredentials, session: sessions.StringSession): TelegramClient {
  return new TelegramClient(session, creds.apiId, creds.apiHash.reveal(), tgUserClientParams());
}

/** The StringSession of TG_USER_SESSION; a value GramJS cannot read is a ConfigError (no value shown). */
function stringSession(session: Secret | null): sessions.StringSession {
  try {
    return new sessions.StringSession(session ? session.reveal() : "");
  } catch {
    throw new ConfigError("TG_USER_SESSION is not a session string GramJS can read (sudo g9crm cred set tg-user)");
  }
}

// ------------------------------------------------------------------ TgUserApi

export class GramJsTgUserApi implements TgUserApi {
  readonly #conn: GramJsConnection;
  /** Access hashes seen in contacts() and resolveUser() (user id → hash), memory only. */
  readonly #hashes = new Map<string, string>();

  constructor(client: GramJsClientLike, opts: GramJsOptions = {}) {
    this.#conn = new GramJsConnection(client, opts);
  }

  async me(): Promise<TgUserMe> {
    const users = await this.#conn.call(new Api.users.GetUsers({ id: [new Api.InputUserSelf()] }), "계정 확인");
    return meOf(Array.isArray(users) ? users[0] : undefined);
  }

  async contacts(): Promise<TgUserContact[]> {
    const r = await this.#conn.call(new Api.contacts.GetContacts({ hash: big(0) }), "연락처");
    if (r instanceof Api.contacts.ContactsNotModified) return [];
    if (!(r instanceof Api.contacts.Contacts)) throw new TgUserError("INPUT", "Telegram 연락처 응답 형식이 다릅니다");
    const users = new Map<string, Api.User>();
    for (const u of r.users) if (u instanceof Api.User) users.set(u.id.toString(), u);
    const out: TgUserContact[] = [];
    for (const c of r.contacts) {
      const u = users.get(c.userId.toString());
      if (!u || u.self || u.bot || u.deleted || u.min) continue;
      const userId = u.id.toString();
      if (!TG_USER_ID_RE.test(userId)) continue;
      const hash = this.#remember(u);
      out.push({ user_id: userId, access_hash: hash, phone_e164: phoneDigits(u.phone), first_name: plainName(u.firstName), last_name: plainName(u.lastName), username: usernameOf(u), mutual: c.mutual === true });
    }
    return out;
  }

  async resolveUser(userId: string): Promise<string | null> {
    if (!TG_USER_ID_RE.test(userId)) throw new TgUserError("INPUT", "Telegram 사용자 ID 형식이 아닙니다");
    const cached = this.#hashes.get(userId);
    if (cached) return cached;
    const r = await this.#conn.call(
      new Api.messages.GetDialogs({ offsetDate: 0, offsetId: 0, offsetPeer: new Api.InputPeerEmpty(), limit: TG_DIALOGS_LIMIT, hash: big(0) }),
      "대화 목록",
    );
    // users only: the dialogs' chats and top messages are not read
    if (r instanceof Api.messages.Dialogs || r instanceof Api.messages.DialogsSlice) for (const u of r.users) if (u instanceof Api.User) this.#remember(u);
    return this.#hashes.get(userId) ?? null;
  }

  async sendText(userId: string, accessHash: string, text: string, opts: { randomId?: string } = {}): Promise<string | null> {
    if (!TG_USER_ID_RE.test(userId) || !TG_ACCESS_HASH_RE.test(accessHash)) throw new TgUserError("INPUT", "받는 사람 ID 형식이 아닙니다");
    if (!text.trim() || text.length > TG_TEXT_MAX) throw new TgUserError("INPUT", `본문은 1~${TG_TEXT_MAX}자입니다`);
    const randomId = opts.randomId ?? randomLong();
    if (!/^-?[1-9][0-9]{0,19}$/u.test(randomId)) throw new TgUserError("INPUT", "random id 형식이 아닙니다");
    const r = await this.#conn.call(
      new Api.messages.SendMessage({ peer: new Api.InputPeerUser({ userId: big(userId), accessHash: big(accessHash) }), message: text, randomId: big(randomId) }),
      "보내기",
    );
    return sentMessageId(r, randomId);
  }

  async logout(): Promise<void> {
    await this.#conn.call(new Api.auth.LogOut(), "로그아웃");
  }

  close(): Promise<void> {
    return this.#conn.close();
  }

  #remember(u: Api.User): string | null {
    if (u.min || u.accessHash === undefined) return null;
    const hash = u.accessHash.toString();
    if (!TG_ACCESS_HASH_RE.test(hash)) return null;
    this.#hashes.set(u.id.toString(), hash);
    return hash;
  }
}

/** The service's (and whoami's / logout's) client for TG_USER_SESSION; nothing is connected until the first request. */
export function openGramJsTgUserApi(creds: TgUserCredentials, session: Secret, opts: GramJsOptions = {}): GramJsTgUserApi {
  if (openClients > 0) throw new Error(ONE_CLIENT);
  return new GramJsTgUserApi(clientLike(newClient(creds, stringSession(session))), opts);
}

// ------------------------------------------------------------------ TgUserLoginApi

export class GramJsTgUserLogin implements TgUserLoginApi {
  readonly #conn: GramJsConnection;
  #phoneCodeHash: string | null = null;

  constructor(
    client: GramJsClientLike,
    private readonly store: { save(): string | void },
    private readonly creds: TgUserCredentials & { phone: string },
    opts: GramJsOptions = {},
  ) {
    this.#conn = new GramJsConnection(client, opts);
  }

  async sendCode(): Promise<TgCodeVia> {
    const r = await this.#conn.call(
      new Api.auth.SendCode({ phoneNumber: this.creds.phone, apiId: this.creds.apiId, apiHash: this.creds.apiHash.reveal(), settings: new Api.CodeSettings({}) }),
      "코드 보내기",
    );
    if (!(r instanceof Api.auth.SentCode)) throw new TgUserError("INPUT", "Telegram 이 로그인 코드를 보내지 않았습니다", { rpc: "SENT_CODE_UNEXPECTED" });
    if (r.type instanceof Api.auth.SentCodeTypeSetUpEmailRequired) {
      throw new TgUserError("INPUT", "이 계정은 로그인 이메일을 먼저 설정해야 합니다", { rpc: "EMAIL_SETUP_REQUIRED" });
    }
    this.#phoneCodeHash = r.phoneCodeHash;
    const t = r.type;
    if (t instanceof Api.auth.SentCodeTypeApp) return "app";
    if (t instanceof Api.auth.SentCodeTypeSms || t instanceof Api.auth.SentCodeTypeSmsWord || t instanceof Api.auth.SentCodeTypeSmsPhrase || t instanceof Api.auth.SentCodeTypeFirebaseSms || t instanceof Api.auth.SentCodeTypeFragmentSms) return "sms";
    if (t instanceof Api.auth.SentCodeTypeCall || t instanceof Api.auth.SentCodeTypeFlashCall || t instanceof Api.auth.SentCodeTypeMissedCall) return "call";
    if (t instanceof Api.auth.SentCodeTypeEmailCode) return "email";
    return "other";
  }

  async signIn(code: string): Promise<TgUserMe | "password"> {
    if (this.#phoneCodeHash === null) throw new Error("sendCode first");
    let r: unknown;
    try {
      r = await this.#conn.call(new Api.auth.SignIn({ phoneNumber: this.creds.phone, phoneCodeHash: this.#phoneCodeHash, phoneCode: code }), "로그인");
    } catch (err) {
      if (err instanceof TgUserError && err.rpc === "SESSION_PASSWORD_NEEDED") return "password";
      throw err;
    }
    // no sign-up: the company account exists
    if (r instanceof Api.auth.AuthorizationSignUpRequired) throw new TgUserError("INPUT", "이 번호의 Telegram 계정이 없습니다", { rpc: "SIGN_UP_REQUIRED" });
    if (!(r instanceof Api.auth.Authorization)) throw new TgUserError("INPUT", "Telegram 로그인 응답 형식이 다릅니다");
    return meOf(r.user);
  }

  async checkPassword(password: string): Promise<TgUserMe> {
    const p = await this.#conn.call(new Api.account.GetPassword(), "2단계 인증");
    if (!(p instanceof Api.account.Password)) throw new TgUserError("INPUT", "Telegram 2단계 인증 응답 형식이 다릅니다");
    let check: Api.TypeInputCheckPasswordSRP;
    try {
      check = await srp.computeCheck(p, password);
    } catch {
      throw new TgUserError("INPUT", "2단계 인증 방식을 계산하지 못했습니다", { rpc: "PASSWORD_ALGO_UNSUPPORTED" });
    }
    const r = await this.#conn.call(new Api.auth.CheckPassword({ password: check }), "2단계 인증");
    if (!(r instanceof Api.auth.Authorization)) throw new TgUserError("INPUT", "Telegram 2단계 인증 응답 형식이 다릅니다");
    return meOf(r.user);
  }

  session(): string {
    const s = this.store.save();
    if (typeof s !== "string" || !s) throw new TgUserError("AUTH", "세션을 만들지 못했습니다");
    return s;
  }

  async logout(): Promise<void> {
    await this.#conn.call(new Api.auth.LogOut(), "로그아웃");
  }

  close(): Promise<void> {
    return this.#conn.close();
  }
}

/** A new, empty session for `crm tg-user-login`. */
export function openGramJsTgUserLogin(creds: TgUserCredentials & { phone: string }, opts: GramJsOptions = {}): GramJsTgUserLogin {
  if (openClients > 0) throw new Error(ONE_CLIENT);
  const session = stringSession(null);
  return new GramJsTgUserLogin(clientLike(newClient(creds, session)), session, creds, opts);
}
