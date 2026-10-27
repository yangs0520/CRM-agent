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
 * dropped in memory: no handler is registered. Kit 0.12.11: recentDialogs reads the same messages.GetDialogs answer
 * further - each private chat's last message (id, time, direction; never its text) - for the service's check of the
 * customer chats the Business bot never delivered (no new request).
 *
 * - StringSession only, always as an object: GramJS turns a plain string into a StoreSession that writes the session
 *   to disk (node-localstorage) - never used here. The session keeps no entities (TgUserSession, processEntities does
 *   nothing): GramJS's MemorySession adds a row - id, access hash, username, phone number, name - for every user of
 *   every answer and update, without end (the whole contact list every few hours). Nothing here resolves a peer through
 *   GramJS's caches: every request names its peer as an input object GramJS takes as it is (InputPeerUser with the
 *   access hash this module keeps, InputUserSelf, InputPeerEmpty); the login's requests name none.
 * - A logger that writes nothing (level none, and log() empty): GramJS's own lines can carry ids and errors.
 * - The device the account's "Active sessions" list shows: G9 CRM (VM) · Linux · the kit version · ko.
 * - connectionRetries 3; floodSleepThreshold 0 (every FLOOD_WAIT comes back to the caller, which decides);
 *   securityChecks on (GramJS 2.26.22 reads `securityChecks` - its own default sets another key, so the check of
 *   replayed server messages is off unless it is passed).
 * - Time limits (GramJS waits for a connection without end otherwise): the connection - waiting while GramJS reconnects
 *   by itself, then connecting - 30 s in all; then the request: 60 s; a send (messages.SendMessage) and the dialogs a
 *   send looks its recipient up in (messages.GetDialogs) 20 s. A caller may set a shorter total for one call (the
 *   sender's limit per delivery). GramJS reconnects by itself after a drop - a request waits for that instead of racing
 *   it - and gives up after connectionRetries tries; only then (idle and disconnected) does the next request connect.
 * - A send that failed with NETWORK (no connection, or no answer in time) may still sit in GramJS's queue, and GramJS
 *   sends whatever it holds again once it reconnects - later, after the CRM recorded the try as failed, or after the
 *   customer opted out. destroy() alone keeps those requests (MTProtoSender's _sendQueue and _pendingState), and an
 *   automatic reconnect already under way connects that sender again. So that client is abandoned at once: every
 *   unanswered request is dropped, the sender is kept from connecting or sending again, the client is destroyed, and
 *   the next request opens a fresh one (gramJsClient · abandonGramJsClient).
 * - One client per process (a second open throws until the first is closed): two connections with one session make
 *   Telegram drop both (AUTH_KEY_DUPLICATED). An abandoned client is destroyed before its successor connects. Other
 *   `crm` commands talk to the running service through the database.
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
  TG_SERVICE_USER_ID,
  TG_TEXT_MAX,
  TG_USER_ID_RE,
  TG_USERNAME_RE,
  TgUserError,
  tgUserErrorKind,
  type TgCodeVia,
  type TgUserApi,
  type TgUserContact,
  type TgUserDialog,
  type TgUserLoginApi,
  type TgUserMe,
} from "./api.js";
import type { TgUserCredentials } from "./config.js";

/** What the account's "Active sessions" list shows for this VM (InitConnection). */
export const TG_USER_DEVICE = { deviceModel: "G9 CRM (VM)", systemVersion: "Linux", appVersion: KIT_VERSION, langCode: "ko", systemLangCode: "ko" } as const;
export const TG_USER_CONNECTION_RETRIES = 3;
/** A request's own time limit: the account, the contacts, logout, the login's steps. */
export const TG_USER_TIMEOUT_MS = 60_000;
/** A send (messages.SendMessage), and the dialogs a send looks its recipient up in (messages.GetDialogs). */
export const TG_USER_SEND_TIMEOUT_MS = 20_000;
/** The connection before a request: the wait while GramJS reconnects by itself and our connect(), together. */
export const TG_USER_CONNECT_TIMEOUT_MS = 30_000;
/** Destroying a client (close, or abandoning one after a failed send). */
export const TG_USER_CLOSE_TIMEOUT_MS = 10_000;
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
  /** Close for good: nothing this client still holds may go out afterwards. */
  destroy(): Promise<void>;
}

/** What abandonGramJsClient touches inside GramJS 2.26.22's MTProtoSender (none of it is in GramJS's typings). */
interface SenderInternals {
  _sendQueue?: { _queue?: unknown[]; _pendingStates?: unknown[] };
  _pendingState?: { values(): unknown[]; clear(): void };
  _retries?: number;
  _userConnected?: boolean;
  _connection?: { disconnect(): Promise<void> };
  connect?: unknown;
  reconnect?: unknown;
  _reconnect?: unknown;
  _sendLoop?: unknown;
  _recvLoop?: unknown;
}

/** A GramJS RequestState as far as dropping it goes. */
interface RequestStateLike {
  promise?: Promise<unknown>;
  reject?: (reason?: unknown) => void;
}

/**
 * Abandon a client for good (gramjs.ts module comment): its sender forgets every request it has no answer to - those
 * waiting in its send queue and those sent and waiting for the answer, which GramJS would send again after a
 * reconnect - and the invoke waiting on each ends with an error; the sender can no longer connect, reconnect or run
 * its loops (a reconnect already under way finds nothing to send and cannot connect; a connection one still opens is
 * closed at once); then the client is destroyed. Synchronous up to the destroy, so nothing goes out in between.
 */
export function abandonGramJsClient(c: TelegramClient): Promise<void> {
  const s = c._sender as unknown as SenderInternals | undefined;
  if (s) {
    const shut = async (): Promise<void> => {
      s._userConnected = false;
      await s._connection?.disconnect().catch(() => {});
    };
    s._retries = 0;
    s.connect = async () => false;
    s.reconnect = () => {};
    s._reconnect = async () => {};
    s._sendLoop = shut;
    s._recvLoop = shut;
    const queue = s._sendQueue;
    const states = new Set<RequestStateLike>(
      [...(queue?._queue ?? []), ...(queue?._pendingStates ?? []), ...(s._pendingState?.values() ?? [])].filter((x): x is RequestStateLike => !!x && typeof x === "object"),
    );
    if (queue) {
      queue._queue = [];
      queue._pendingStates = [];
    }
    s._pendingState?.clear();
    for (const state of states) {
      // a dropped request nobody waits on (an acknowledgement) must not become an unhandled rejection
      state.promise?.catch(() => {});
      state.reject?.(new Error("the Telegram account client was abandoned"));
    }
  }
  return c.destroy();
}

/**
 * A TelegramClient as GramJsClientLike: `connecting` from its sender (GramJS's own connect loop or auto-reconnect);
 * destroy() abandons it (abandonGramJsClient), so a request it still holds never goes out later.
 */
export function gramJsClient(c: TelegramClient): GramJsClientLike {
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
    destroy: () => abandonGramJsClient(c),
  };
}

export interface GramJsOptions {
  /** Per request (default 60 s). */
  timeoutMs?: number;
  /** A send and the dialogs it looks its recipient up in (default 20 s). */
  sendTimeoutMs?: number;
  /** The connection before a request: the wait for GramJS's own reconnect and connecting, together (default 30 s). */
  connectTimeoutMs?: number;
  /** Destroying a client (default 10 s). */
  closeTimeoutMs?: number;
}

/** One call's limits: the request's own (`requestMs`), and the whole call's - connection and request - (`totalMs`). */
interface CallLimits {
  requestMs?: number;
  totalMs?: number;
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

/**
 * `p`, or NETWORK after `ms`. The request may still be under way inside GramJS: a send's client is abandoned then
 * (GramJsTgUserApi.sendText), and a send that did reach Telegram is refused when tried again (the same random id).
 */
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
  /** The client in use; null after a reset until the next request opens one. */
  #client: GramJsClientLike | null;
  /** An abandoned client being destroyed: the next request waits for it (never two connections at once). */
  #resetting: Promise<void> | null = null;
  readonly #open: () => GramJsClientLike;
  readonly #timeoutMs: number;
  readonly #connectTimeoutMs: number;
  readonly #closeTimeoutMs: number;

  /** `client`: the client, or how to open one (the service's: a fresh client after a reset). Opens the first now. */
  constructor(client: GramJsClientLike | (() => GramJsClientLike), opts: GramJsOptions) {
    this.#open = typeof client === "function" ? client : () => client;
    this.#timeoutMs = opts.timeoutMs ?? TG_USER_TIMEOUT_MS;
    this.#connectTimeoutMs = opts.connectTimeoutMs ?? TG_USER_CONNECT_TIMEOUT_MS;
    this.#closeTimeoutMs = opts.closeTimeoutMs ?? TG_USER_CLOSE_TIMEOUT_MS;
    claimClient();
    try {
      this.#client = this.#open();
    } catch (err) {
      openClients -= 1;
      throw err;
    }
  }

  /**
   * One request: connect when needed, then invoke - each with a time limit, and the whole call within `limits.totalMs`
   * when given; failures as TgUserError. While GramJS is (re)connecting by itself, the request waits for it - never a
   * second connect() racing GramJS's own; connect() is called only when GramJS is idle and disconnected (never connected
   * yet, or its auto-reconnect gave up after connectionRetries). The wait and the connect share one limit (30 s).
   */
  async call(request: Api.AnyRequest, what: string, limits: CallLimits = {}): Promise<unknown> {
    if (this.#closed) throw new Error("the Telegram account client is closed");
    if (this.#resetting) await this.#resetting;
    const start = Date.now();
    const end = limits.totalMs === undefined ? Number.POSITIVE_INFINITY : start + Math.max(0, limits.totalMs);
    try {
      const client = (this.#client ??= this.#open());
      if (!client.connected) {
        const until = Math.min(start + this.#connectTimeoutMs, end);
        while (client.connecting && !client.connected && Date.now() < until) {
          await new Promise((done) => setTimeout(done, Math.max(1, Math.min(250, until - Date.now()))));
        }
        if (!client.connected) {
          if (client.connecting) throw new TgUserError("NETWORK", `Telegram 에 다시 연결하는 중입니다(${what})`);
          if (until - Date.now() <= 0) throw new TgUserError("NETWORK", `Telegram 요청 시간이 다 됐습니다(${what} · 연결 전)`);
          const ok = await within(client.connect(), until - Date.now(), `${what} · 연결`);
          if (!ok) throw new TgUserError("NETWORK", `Telegram 에 연결하지 못했습니다(${what})`);
        }
      }
      // no time left for the request: it is not handed to GramJS at all
      const ms = Math.min(limits.requestMs ?? this.#timeoutMs, end - Date.now());
      if (ms <= 0) throw new TgUserError("NETWORK", `Telegram 요청 시간이 다 됐습니다(${what})`);
      return await within(client.invoke(request), ms, what);
    } catch (err) {
      throw tgUserErrorOf(err, what);
    }
  }

  /**
   * Abandon the client in use (a send failed with NETWORK - no connection, no answer in time, or a Telegram outage
   * GramJS retries inside invoke - so GramJS may still hold it): destroyed now, nothing it holds goes out later, and
   * the next request opens a fresh one.
   */
  async reset(): Promise<void> {
    const c = this.#client;
    this.#client = null;
    if (!c) return;
    const done = within(c.destroy(), this.#closeTimeoutMs, "끊기").catch(() => {});
    this.#resetting = done;
    try {
      await done;
    } finally {
      if (this.#resetting === done) this.#resetting = null;
    }
  }

  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    openClients -= 1;
    if (this.#resetting) await this.#resetting;
    const c = this.#client;
    this.#client = null;
    if (c) await within(c.destroy(), this.#closeTimeoutMs, "끊기").catch(() => {});
  }
}

/**
 * The client's settings: the device, 3 connection retries, every FLOOD_WAIT to the caller, the check of replayed server
 * messages on, a logger that writes nothing.
 */
export function tgUserClientParams(): TelegramClientParams {
  return { connectionRetries: TG_USER_CONNECTION_RETRIES, ...TG_USER_DEVICE, baseLogger: new SilentLogger(), floodSleepThreshold: 0, securityChecks: true };
}

/**
 * The session as GramJS gets it: a StringSession that keeps no entities. GramJS hands every answer and update to
 * processEntities, and MemorySession would store a new row for each user in it (id, access hash, username, phone
 * number, name) without end; nothing here looks a peer up in it (the module comment).
 */
export class TgUserSession extends sessions.StringSession {
  override processEntities(): void {}
}

/** A TelegramClient for this session (a TgUserSession object, never a string), silenced; not connected yet. */
function newClient(creds: TgUserCredentials, session: TgUserSession): TelegramClient {
  return new TelegramClient(session, creds.apiId, creds.apiHash.reveal(), tgUserClientParams());
}

/** The session of TG_USER_SESSION (none: a new, empty one); a value GramJS cannot read is a ConfigError (no value). */
export function tgUserSession(session: Secret | null): TgUserSession {
  try {
    return new TgUserSession(session ? session.reveal() : "");
  } catch {
    throw new ConfigError("TG_USER_SESSION is not a session string GramJS can read (sudo g9crm cred set tg-user)");
  }
}

// ------------------------------------------------------------------ TgUserApi

export class GramJsTgUserApi implements TgUserApi {
  readonly #conn: GramJsConnection;
  readonly #sendTimeoutMs: number;
  /** Access hashes seen in contacts() and resolveUser() (user id → hash), memory only - kept across client resets. */
  readonly #hashes = new Map<string, string>();

  /** `client`: a client, or how to open one - after a send failed with NETWORK, the next request opens a fresh one. */
  constructor(client: GramJsClientLike | (() => GramJsClientLike), opts: GramJsOptions = {}) {
    this.#conn = new GramJsConnection(client, opts);
    this.#sendTimeoutMs = opts.sendTimeoutMs ?? TG_USER_SEND_TIMEOUT_MS;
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

  async resolveUser(userId: string, opts: { timeoutMs?: number } = {}): Promise<string | null> {
    if (!TG_USER_ID_RE.test(userId)) throw new TgUserError("INPUT", "Telegram 사용자 ID 형식이 아닙니다");
    const cached = this.#hashes.get(userId);
    if (cached) return cached;
    // users only: the dialogs' chats and top messages are not read
    await this.#dialogs(opts.timeoutMs);
    return this.#hashes.get(userId) ?? null;
  }

  /**
   * Kit 0.12.11: each private chat with a person among the 200 newest dialogs and its last message - id, time and
   * direction only (api.ts TgUserDialog); groups, channels, bots, deleted accounts, Telegram's service account and the
   * account's Saved Messages are left out, and so is a chat whose last message is a service message (a call, "joined").
   */
  async recentDialogs(opts: { timeoutMs?: number } = {}): Promise<TgUserDialog[]> {
    const r = await this.#dialogs(opts.timeoutMs);
    if (!r) return [];
    const users = new Map<string, Api.User>();
    for (const u of r.users) if (u instanceof Api.User) users.set(u.id.toString(), u);
    const tops = new Map<string, Api.Message>();
    for (const m of r.messages) if (m instanceof Api.Message && m.peerId instanceof Api.PeerUser) tops.set(`${m.peerId.userId.toString()}:${m.id}`, m);
    const out: TgUserDialog[] = [];
    for (const d of r.dialogs) {
      if (!(d instanceof Api.Dialog) || !(d.peer instanceof Api.PeerUser)) continue;
      const userId = d.peer.userId.toString();
      const u = users.get(userId);
      if (!u || u.self || u.bot || u.deleted || u.support || userId === TG_SERVICE_USER_ID || !TG_USER_ID_RE.test(userId)) continue;
      const m = tops.get(`${userId}:${d.topMessage}`);
      if (!m || !Number.isSafeInteger(m.id) || m.id <= 0 || !Number.isSafeInteger(m.date) || m.date <= 0) continue;
      out.push({ user_id: userId, contact: u.contact === true, message_id: String(m.id), at: new Date(m.date * 1000).toISOString(), incoming: m.out !== true });
    }
    return out;
  }

  async sendText(userId: string, accessHash: string, text: string, opts: { randomId?: string; timeoutMs?: number } = {}): Promise<string | null> {
    if (!TG_USER_ID_RE.test(userId) || !TG_ACCESS_HASH_RE.test(accessHash)) throw new TgUserError("INPUT", "받는 사람 ID 형식이 아닙니다");
    if (!text.trim() || text.length > TG_TEXT_MAX) throw new TgUserError("INPUT", `본문은 1~${TG_TEXT_MAX}자입니다`);
    const randomId = opts.randomId ?? randomLong();
    if (!/^-?[1-9][0-9]{0,19}$/u.test(randomId)) throw new TgUserError("INPUT", "random id 형식이 아닙니다");
    let r: unknown;
    try {
      r = await this.#conn.call(
        new Api.messages.SendMessage({ peer: new Api.InputPeerUser({ userId: big(userId), accessHash: big(accessHash) }), message: text, randomId: big(randomId) }),
        "보내기",
        { requestMs: this.#sendTimeoutMs, ...(opts.timeoutMs !== undefined ? { totalMs: opts.timeoutMs } : {}) },
      );
    } catch (err) {
      // NETWORK (no connection, no answer in time, a Telegram outage): GramJS may still hold the request and send it
      // after a reconnect - not from this client (abandoned now; the next request opens a fresh one)
      if (err instanceof TgUserError && err.kind === "NETWORK") await this.#conn.reset();
      throw err;
    }
    return sentMessageId(r, randomId);
  }

  async logout(): Promise<void> {
    await this.#conn.call(new Api.auth.LogOut(), "로그아웃");
  }

  close(): Promise<void> {
    return this.#conn.close();
  }

  /**
   * messages.GetDialogs (the 200 newest, from the top) within the send's time limit - `totalMs` the whole call -, its
   * users' access hashes remembered; null for an answer without dialogs (DialogsNotModified).
   */
  async #dialogs(totalMs?: number): Promise<Api.messages.Dialogs | Api.messages.DialogsSlice | null> {
    const r = await this.#conn.call(
      new Api.messages.GetDialogs({ offsetDate: 0, offsetId: 0, offsetPeer: new Api.InputPeerEmpty(), limit: TG_DIALOGS_LIMIT, hash: big(0) }),
      "대화 목록",
      { requestMs: this.#sendTimeoutMs, ...(totalMs !== undefined ? { totalMs } : {}) },
    );
    if (!(r instanceof Api.messages.Dialogs || r instanceof Api.messages.DialogsSlice)) return null;
    for (const u of r.users) if (u instanceof Api.User) this.#remember(u);
    return r;
  }

  #remember(u: Api.User): string | null {
    if (u.min || u.accessHash === undefined) return null;
    const hash = u.accessHash.toString();
    if (!TG_ACCESS_HASH_RE.test(hash)) return null;
    this.#hashes.set(u.id.toString(), hash);
    return hash;
  }
}

/**
 * The service's (and whoami's / logout's) client for TG_USER_SESSION; nothing is connected until the first request.
 * After a send that failed with NETWORK, a fresh client of the same session replaces the abandoned one.
 */
export function openGramJsTgUserApi(creds: TgUserCredentials, session: Secret, opts: GramJsOptions = {}): GramJsTgUserApi {
  if (openClients > 0) throw new Error(ONE_CLIENT);
  // read once here: a value GramJS cannot read stops the command before anything is opened
  let first: TgUserSession | null = tgUserSession(session);
  return new GramJsTgUserApi(() => {
    const s = first ?? tgUserSession(session);
    first = null;
    return gramJsClient(newClient(creds, s));
  }, opts);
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
  const session = tgUserSession(null);
  return new GramJsTgUserLogin(gramJsClient(newClient(creds, session)), session, creds, opts);
}
