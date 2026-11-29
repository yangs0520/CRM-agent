/**
 * The company Telegram account's own session (kit 0.10.0, PRD Q92 - MTProto, docs/BUYER_LINK_REVIEW.md §5): what the
 * CRM asks of the account, as one interface. gramjs.ts is its only implementation and the only module that loads
 * GramJS; tests use a fake. The session is a full-account credential (every chat, contact and group of the company
 * account), so the interface is deliberately small:
 *
 *   me()                                  users.GetUsers([InputUserSelf])           who the session belongs to
 *   contacts()                            contacts.GetContacts(hash 0)              the account's contact list
 *   resolveUser(user_id)                  messages.GetDialogs(limit 200)            access hash of a user the account
 *                                                                                   talked to (users only; cached)
 *   sendText(user_id, access_hash, text)  messages.SendMessage(InputPeerUser)       one approved text, plain
 *   logout()                              auth.LogOut                               ends this session
 *   recentDialogs()                       messages.GetDialogs(limit 200)            kit 0.12.11: the private chats'
 *                                                                                   last messages (id, time, in/out)
 *
 * Nothing else: no history, no groups or channels, no read marks, no contact edits. (GramJS itself keeps the
 * connection: InitConnection with help.GetConfig on connect, pings, updates.GetState when idle.)
 *
 * Errors come as TgUserError with a kind - FLOOD (wait `seconds`), PEER_FLOOD (the account is limited: stop sending
 * for 24 h), PRIVACY (the recipient cannot be written to: permanent for that message), AUTH (the session is gone:
 * log in again), NETWORK (no answer), INPUT (Telegram refused the request) - and Telegram's error name (`rpc`, e.g.
 * USER_PRIVACY_RESTRICTED), never a value of the request: no id, phone number, name, text or session.
 */
import { createHash, randomBytes } from "node:crypto";

export type TgUserErrorKind = "FLOOD" | "PEER_FLOOD" | "PRIVACY" | "AUTH" | "NETWORK" | "INPUT";

export class TgUserError extends Error {
  override name = "TgUserError";
  /** Seconds to wait (FLOOD); null when Telegram gave none. */
  readonly seconds: number | null;
  /** Telegram's error name (FLOOD_WAIT, USER_PRIVACY_RESTRICTED …) or null for a failure without one. */
  readonly rpc: string | null;
  constructor(
    readonly kind: TgUserErrorKind,
    message: string,
    opts: { seconds?: number | null; rpc?: string | null } = {},
  ) {
    super(message);
    this.seconds = opts.seconds ?? null;
    this.rpc = opts.rpc ?? null;
  }

  /** "PRIVACY:USER_PRIVACY_RESTRICTED", "NETWORK" - for logs and error columns. */
  get tag(): string {
    return this.rpc ? `${this.kind}:${this.rpc}` : this.kind;
  }
}

/** The account the session belongs to. */
export interface TgUserMe {
  user_id: string;
  first_name: string | null;
  last_name: string | null;
  username: string | null;
  /** The last four digits of the account's phone number (the number itself is never kept). */
  phone_last4: string | null;
}

/** One entry of the account's contact list, as contacts() maps it (held in memory until the storage rules pick). */
export interface TgUserContact {
  user_id: string;
  /** Telegram's access hash for this user (signed 64-bit, decimal); null when Telegram gave none. */
  access_hash: string | null;
  /** E.164 digits without "+" (the number the contact was saved with); null when hidden or missing. */
  phone_e164: string | null;
  first_name: string | null;
  last_name: string | null;
  username: string | null;
  /** They have the company account in their contacts too. */
  mutual: boolean;
}

/**
 * A private chat with a person among the account's newest dialogs, as recentDialogs() maps it (kit 0.12.11): the user,
 * whether the account keeps them as a contact, and the chat's last message - its id, time and direction. Never a name,
 * a text or an access hash; held in memory for one check (telegram/user/status.ts missedChats).
 */
export interface TgUserDialog {
  user_id: string;
  /** The user is in the account's contact list. */
  contact: boolean;
  /** The chat's last message: its id (ids count per account, as the Business bot's), time and whether it came in. */
  message_id: string;
  at: string;
  incoming: boolean;
}

export interface TgUserApi {
  me(): Promise<TgUserMe>;
  contacts(): Promise<TgUserContact[]>;
  /**
   * The access hash of a user among the account's 200 newest dialogs; null when not there. `timeoutMs`: the whole call
   * - any wait for a connection and the request - at most this long (NETWORK after it).
   */
  resolveUser(userId: string, opts?: { timeoutMs?: number }): Promise<string | null>;
  /**
   * Send `text` exactly as given (no parse mode, no entities) to one user; returns Telegram's message id (null when
   * Telegram's answer carried none - the message went out). `randomId` (signed 64-bit, decimal) makes a repeat of the
   * same message a RANDOM_ID_DUPLICATE refusal instead of a second copy. `timeoutMs` as for resolveUser.
   */
  sendText(userId: string, accessHash: string, text: string, opts?: { randomId?: string; timeoutMs?: number }): Promise<string | null>;
  logout(): Promise<void>;
  /** Disconnect (the session stays valid); the process may open a client again afterwards. */
  close(): Promise<void>;
  /**
   * Kit 0.12.11: the private chats with people (not bots, deleted accounts, Telegram's service account or the account
   * itself) among the account's 200 newest dialogs, each with its last message - the same messages.GetDialogs request
   * resolveUser makes (it fills resolveUser's cache too). Optional: an implementation without it is never asked.
   */
  recentDialogs?(opts?: { timeoutMs?: number }): Promise<TgUserDialog[]>;
}

/** Where Telegram sent the login code. */
export type TgCodeVia = "app" | "sms" | "call" | "email" | "other";

/**
 * The login steps of `crm tg-user-login` (a new session, so no TG_USER_SESSION): auth.SendCode → auth.SignIn →
 * (2-step verification) account.GetPassword + auth.CheckPassword. No sign-up: a number without an account is refused.
 */
export interface TgUserLoginApi {
  sendCode(): Promise<TgCodeVia>;
  /** The account, or "password" when 2-step verification asks for the password next. */
  signIn(code: string): Promise<TgUserMe | "password">;
  checkPassword(password: string): Promise<TgUserMe>;
  /** The new session as a string (only after a successful sign-in). */
  session(): string;
  /** auth.LogOut: ends the new session (when it could not be handed over). */
  logout(): Promise<void>;
  close(): Promise<void>;
}

/** Telegram user ids (positive, at most 20 digits) and access hashes (signed 64-bit) as the CRM stores them. */
export const TG_USER_ID_RE = /^[1-9][0-9]{0,19}$/u;
export const TG_ACCESS_HASH_RE = /^-?[0-9]{1,20}$/u;
/** Telegram's own service account (login codes, notices): never a customer. */
export const TG_SERVICE_USER_ID = "777000";
/** A Telegram username as stored (crm_tg_account_contacts.username). */
export const TG_USERNAME_RE = /^[A-Za-z0-9_]{1,64}$/u;
/** Longest text messages.SendMessage takes (UTF-16 code units). */
export const TG_TEXT_MAX = 4096;

const AUTH_RPC: ReadonlySet<string> = new Set([
  "AUTH_KEY_UNREGISTERED", "AUTH_KEY_INVALID", "AUTH_KEY_PERM_EMPTY", "AUTH_KEY_DUPLICATED", "SESSION_REVOKED", "SESSION_EXPIRED",
  "SESSION_PASSWORD_NEEDED", "USER_DEACTIVATED", "USER_DEACTIVATED_BAN",
]);
const PRIVACY_RPC: ReadonlySet<string> = new Set([
  "USER_PRIVACY_RESTRICTED", "USER_IS_BLOCKED", "INPUT_USER_DEACTIVATED", "YOU_BLOCKED_USER", "PRIVACY_PREMIUM_REQUIRED", "CHAT_WRITE_FORBIDDEN",
]);
const NETWORK_RPC: ReadonlySet<string> = new Set(["RPC_CALL_FAIL", "RPC_MCGET_FAIL", "INTERNAL", "TIMEOUT", "TIMEDOUT"]);
const FLOOD_RPC: ReadonlySet<string> = new Set(["FLOOD", "FLOOD_WAIT", "SLOWMODE_WAIT", "PHONE_PASSWORD_FLOOD", "PHONE_NUMBER_FLOOD"]);
/**
 * Refusals Telegram sends with a 5xx code although they are answers, not outages: RANDOM_ID_DUPLICATE (500) says the
 * message with this random id is already there - the sender records it sent, never tries it again.
 */
const INPUT_RPC: ReadonlySet<string> = new Set(["RANDOM_ID_DUPLICATE"]);

/**
 * The kind of a Telegram RPC error - by its name first, then by its code (gramjs.ts maps GramJS's errors with it): a
 * known name decides whatever code it came with (RANDOM_ID_DUPLICATE arrives as 500); an unknown name goes by its code
 * (420 FLOOD, 401 AUTH, 5xx NETWORK), else INPUT.
 */
export function tgUserErrorKind(rpc: string, code: number | null): TgUserErrorKind {
  const name = rpc.toUpperCase();
  if (name === "PEER_FLOOD") return "PEER_FLOOD";
  if (FLOOD_RPC.has(name) || /^FLOOD_(?:PREMIUM_)?WAIT_\d+$/u.test(name) || /^SLOWMODE_WAIT_\d+$/u.test(name)) return "FLOOD";
  if (AUTH_RPC.has(name)) return "AUTH";
  if (PRIVACY_RPC.has(name)) return "PRIVACY";
  if (INPUT_RPC.has(name)) return "INPUT";
  if (NETWORK_RPC.has(name)) return "NETWORK";
  if (code === 420) return "FLOOD";
  if (code === 401) return "AUTH";
  if (code !== null && (code >= 500 || code === -503 || code === -500)) return "NETWORK";
  return "INPUT";
}

/** Telegram's error names are upper-case words: anything else is not shown (it could carry a value). */
export const cleanRpcName = (v: unknown): string | null => (typeof v === "string" && /^[A-Z][A-Z0-9_]{1,63}$/u.test(v) ? v : null);

/** A random non-zero signed 64-bit id (decimal): messages.SendMessage's random_id. */
export function randomLong(): string {
  const v = BigInt.asIntN(64, randomBytes(8).readBigUInt64BE(0));
  return v === 0n ? "1" : v.toString();
}

/** The same non-zero signed 64-bit id for the same key (a dispatch id): Telegram refuses a repeat (RANDOM_ID_DUPLICATE). */
export function stableLong(key: string): string {
  const v = BigInt.asIntN(64, createHash("sha256").update(`g9-crm-telegram:${key}`).digest().readBigUInt64BE(0));
  return v === 0n ? "1" : v.toString();
}

/** The last four digits of an id or a number ("1234", shown as "…1234"), never more; null with fewer digits. */
export const last4 = (v: string | null | undefined): string | null => {
  const d = (v ?? "").replace(/\D/gu, "");
  return d.length >= 4 ? d.slice(-4) : null;
};
