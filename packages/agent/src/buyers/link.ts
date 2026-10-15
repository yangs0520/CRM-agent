/**
 * Buyer links (kit 0.10.0, docs/BUYER_LINK_REVIEW.md, PRD §3 R13 · Q88~Q95): which CRM customer belongs to which ERP
 * buyer (crm_buyer_links: one buyer per customer, many customers per buyer), set automatically from phone numbers and
 * the company Telegram account's contacts, or by staff on the screen.
 *
 *   how = phone       a WhatsApp number (identity wa_id, digits) or a shared contact card (identity phone_e164, +digits)
 *                     equals a phone of exactly one buyer (crm_erp_buyers.phones, E.164 digits)
 *   how = tg_contact  the customer's Telegram user id (identity tg_user_id) is a contact of the company account matched
 *                     to a buyer by phone, username or by a person (crm_tg_account_contacts.match phone · username · manual)
 *   how = manual      set on the screen (BUYER_LINK); a manual unlink (BUYER_UNLINK) is a manual row without a buyer.
 *                     A manual row wins: relinkBuyers never changes or removes it - except to follow the ERP renaming
 *                     a buyer (below) - and a customer a person put with another buyer or with none is never a
 *                     buyer's Telegram customer through a matched contact (telegramCustomerForBuyer, cloud/buyers.ts).
 *
 * Contacts (rows Part B's contacts sync stored; relinkBuyers re-matches the ones nobody decided on - match null, phone,
 * username or name - and never touches manual or dismissed ones):
 *   phone     the contact's phone_e164 is in exactly one buyer's phones
 *   username  the buyer's messenger field holds @name / t.me/name equal (case-insensitive) to the contact's username
 *             (not a handle inside another site's link or a link's query string, not "@name.more" - normalizeName ·
 *             messengerUsernames)
 *   name      a candidate only: the normalised name (letters and digits, case- and diacritic-folded - also ı → i,
 *             ə → e, ß → ss -, legal-form and trade words left out, token-sorted; no transliteration between scripts:
 *             a Cyrillic or Arabic name never matches a Latin one) has a Dice coefficient on bigrams ≥ 0.85 with the
 *             buyer's name or one of its aliases, and the country of the contact's calling code is the buyer's ISO
 *             (unknown country or a buyer without ISO: no candidate). A person confirms it (TG_CONTACT_LINK → manual)
 *             or dismisses it (TG_CONTACT_DISMISS → dismissed).
 * A phone in two or more buyers' phones links nothing (counted in RelinkReport.ambiguous); a customer whose numbers and
 * Telegram contact name different buyers is not linked either. No customer is created here (telegramCustomerForBuyer
 * creates one when staff write to a buyer, BUYER_TG_DRAFT).
 *
 * The ERP renames a buyer (a new code, the old one kept in its aliases): a person's link of a customer (manual row) or
 * of a contact (match manual) naming a code the mirror no longer has moves to the one buyer that lists that code as an
 * alias - still manual, `by` and `at` unchanged (the person's decision, re-addressed; RelinkReport.moved). With no such
 * buyer, or two, the row stays as the person left it; customers.json shows its code with buyer_in_erp false.
 *
 * Cost: a handful of statements per run (four reads, at most three batched writes, two more when a renamed code is
 * followed) under one advisory lock, so the cloud-sync pass can run it every 5 minutes and the ERP import (Part A) and
 * the contacts sync (Part B) after each run. Nothing here logs; names, numbers and ids stay in the CRM DB.
 */
import { BUYER_FORM_WORDS } from "../messages/aliases.js";
import type { Db, Queryable } from "../storage/db.js";
import { CrmRepository } from "../storage/repository.js";
import { TelegramRepository } from "../storage/telegram.js";
import { lockTgUser, newTgCustomerId, tgCustomerName } from "../telegram/customers.js";

export interface RelinkReport {
  /** Links added or changed by phone (WhatsApp) and by Telegram contact. */
  linked: { phone: number; tg_contact: number };
  /** Contacts newly matched to a buyer by phone, username or name (candidates). */
  contacts: { phone: number; username: number; name: number };
  /** Phones that belong to more than one buyer (nothing linked for them). */
  ambiguous: number;
  /** A person's links (customer rows and contacts) moved from a code the ERP renamed to the buyer that lists it as an alias. */
  moved: number;
}

export type LinkHow = "phone" | "tg_contact" | "manual";
export type ContactMatch = "phone" | "username" | "name" | "manual" | "dismissed";

/** crm_buyer_links.by of the automatic links. */
export const LINK_ACTOR = "crm:auto";
/** A name candidate needs at least this similarity (Dice on bigrams of the normalised names). */
export const NAME_MATCH_MIN = 0.85;
/** Contact matches that link the contact's Telegram customer to the buyer (a name match is only a candidate). */
export const LINKING_MATCHES: readonly ContactMatch[] = ["phone", "username", "manual"];

/** A link request the domain refuses (the Korean message is shown to staff). */
export class BuyerLinkError extends Error {
  override name = "BuyerLinkError";
}

// ------------------------------------------------------------------ calling codes

const NANP = ["US", "CA", "DO", "JM", "TT", "BS", "BB", "AG", "DM", "GD", "KN", "LC", "VC", "PR", "VI", "GU", "AS", "MP", "BM", "KY", "TC", "VG", "AI", "MS", "SX"];

/**
 * E.164 calling code → the countries (ISO 3166-1 alpha-2) that share it: the shared plans +1 (NANP) and +7 (Kazakhstan
 * and Russia) name several. The export markets and their neighbours; the longest matching prefix wins.
 */
const CALLING_CODES: Readonly<Record<string, readonly string[]>> = {
  "1": NANP, "7": ["KZ", "RU"],
  // CIS, Caucasus, Mongolia
  "992": ["TJ"], "993": ["TM"], "994": ["AZ"], "995": ["GE"], "996": ["KG"], "998": ["UZ"], "374": ["AM"], "375": ["BY"], "380": ["UA"],
  "373": ["MD"], "976": ["MN"],
  // Middle East
  "971": ["AE"], "966": ["SA"], "968": ["OM"], "974": ["QA"], "965": ["KW"], "973": ["BH"], "962": ["JO"], "964": ["IQ"], "961": ["LB"],
  "963": ["SY"], "967": ["YE"], "970": ["PS"], "972": ["IL"], "90": ["TR"], "98": ["IR"], "93": ["AF"],
  // Africa
  "20": ["EG"], "211": ["SS"], "212": ["MA", "EH"], "213": ["DZ"], "216": ["TN"], "218": ["LY"], "220": ["GM"], "221": ["SN"], "222": ["MR"],
  "223": ["ML"], "224": ["GN"], "225": ["CI"], "226": ["BF"], "227": ["NE"], "228": ["TG"], "229": ["BJ"], "230": ["MU"], "231": ["LR"],
  "232": ["SL"], "233": ["GH"], "234": ["NG"], "235": ["TD"], "236": ["CF"], "237": ["CM"], "238": ["CV"], "240": ["GQ"], "241": ["GA"],
  "242": ["CG"], "243": ["CD"], "244": ["AO"], "245": ["GW"], "248": ["SC"], "249": ["SD"], "250": ["RW"], "251": ["ET"], "252": ["SO"],
  "253": ["DJ"], "254": ["KE"], "255": ["TZ"], "256": ["UG"], "257": ["BI"], "258": ["MZ"], "260": ["ZM"], "261": ["MG"], "262": ["RE", "YT"],
  "263": ["ZW"], "264": ["NA"], "265": ["MW"], "266": ["LS"], "267": ["BW"], "268": ["SZ"], "269": ["KM"], "27": ["ZA"], "291": ["ER"],
  // South, South-East and East Asia, Oceania
  "92": ["PK"], "91": ["IN"], "880": ["BD"], "94": ["LK"], "95": ["MM"], "977": ["NP"], "975": ["BT"], "960": ["MV"], "855": ["KH"],
  "856": ["LA"], "84": ["VN"], "66": ["TH"], "63": ["PH"], "62": ["ID"], "60": ["MY"], "65": ["SG"], "673": ["BN"], "670": ["TL"],
  "82": ["KR"], "850": ["KP"], "86": ["CN"], "852": ["HK"], "853": ["MO"], "886": ["TW"], "81": ["JP"], "61": ["AU"], "64": ["NZ"],
  "675": ["PG"], "679": ["FJ"],
  // Latin America
  "52": ["MX"], "501": ["BZ"], "502": ["GT"], "503": ["SV"], "504": ["HN"], "505": ["NI"], "506": ["CR"], "507": ["PA"], "509": ["HT"],
  "53": ["CU"], "57": ["CO"], "51": ["PE"], "593": ["EC"], "591": ["BO"], "595": ["PY"], "56": ["CL"], "54": ["AR"], "598": ["UY"],
  "55": ["BR"], "58": ["VE"], "592": ["GY"], "597": ["SR"],
  // Europe
  "30": ["GR"], "31": ["NL"], "32": ["BE"], "33": ["FR"], "34": ["ES"], "36": ["HU"], "39": ["IT", "VA"], "40": ["RO"], "41": ["CH"],
  "43": ["AT"], "44": ["GB"], "45": ["DK"], "46": ["SE"], "47": ["NO"], "48": ["PL"], "49": ["DE"], "351": ["PT"], "352": ["LU"],
  "353": ["IE"], "354": ["IS"], "355": ["AL"], "356": ["MT"], "357": ["CY"], "358": ["FI"], "359": ["BG"], "370": ["LT"], "371": ["LV"],
  "372": ["EE"], "381": ["RS"], "382": ["ME"], "383": ["XK"], "385": ["HR"], "386": ["SI"], "387": ["BA"], "389": ["MK"], "420": ["CZ"],
  "421": ["SK"],
};

const digitsOf = (v: string | null | undefined): string => (v ?? "").replace(/\D/gu, "");

/** The calling code of an international number (digits, with or without "+"): the longest prefix the table has; null when unknown. */
export function callingCode(phone: string | null | undefined): string | null {
  const d = digitsOf(phone);
  if (d.length < 7 || d.startsWith("0")) return null;
  for (let n = 3; n >= 1; n -= 1) if (CALLING_CODES[d.slice(0, n)]) return d.slice(0, n);
  return null;
}

/** The countries of an international number's calling code (digits, with or without "+"); [] when unknown. */
export function callingCountries(phone: string | null | undefined): string[] {
  const code = callingCode(phone);
  return code ? [...CALLING_CODES[code]!] : [];
}

/**
 * A number shown without its middle, for people nobody has linked to a buyer yet (Q91: the whole number only for
 * buyers and linked customers): "+971 … 0002" (calling code, last four digits), "… 0002" when the code is unknown;
 * null without a number.
 */
export function phoneHint(phone: string | null | undefined): string | null {
  const d = digitsOf(phone);
  if (d.length < 4) return null;
  const code = callingCode(d);
  return `${code ? `+${code} ` : ""}… ${d.slice(-4)}`;
}

// ------------------------------------------------------------------ names and usernames

/** Latin letters NFKD does not take apart (Turkish dotless i, Azerbaijani schwa, sharp s, …), lower case. */
const FOLD: Readonly<Record<string, string>> = { ı: "i", ə: "e", ß: "ss", ø: "o", đ: "d", ł: "l", ħ: "h", æ: "ae", œ: "oe", þ: "th" };
const FOLD_RE = /[ıəßøđłħæœþ]/gu;
/** Modifier letters written as apostrophes inside a word (Uzbek oʻ / gʻ, ʼ): no letter of the name. */
const MODIFIER_APOSTROPHES = /[\u02b9-\u02bf]/gu;

/** Case and diacritics folded: NFKD without its marks (ё → е, й → и, ş → s), lower case, ı → i, ə → e, ß → ss, ø → o …. */
const fold = (s: string): string =>
  s.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase().replace(FOLD_RE, (c) => FOLD[c] ?? c).replace(MODIFIER_APOSTROPHES, "");

let formWords: ReadonlySet<string> | null = null;
/** BUYER_FORM_WORDS folded as names are ("трейд" → "треид"). */
const folded = (): ReadonlySet<string> => (formWords ??= new Set([...BUYER_FORM_WORDS].map(fold)));

/**
 * A name as the matching compares it: letters and digits only, case- and diacritic-folded (NFKD, and ı → i, ə → e,
 * ß → ss, ø → o …), without legal-form and trade words (messages/aliases.ts BUYER_FORM_WORDS: "LLC", "TRADING",
 * "MOTORS", "ТОО"; all of them when nothing else is left), words sorted: "Tëst  BUYER-1" → "1 buyer test", "ALI
 * HASSAN TRADING LLC" → "ali hassan". Scripts are not transliterated ("Алексей" is not "Aleksei").
 */
export function normalizeName(s: string | null | undefined): string {
  const words = fold(s ?? "").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const named = words.filter((w) => !folded().has(w));
  return (named.length ? named : words).sort().join(" ");
}

type Bigrams = { grams: Map<string, number>; n: number; text: string };

function bigrams(normalized: string): Bigrams {
  const grams = new Map<string, number>();
  const cs = [...normalized];
  for (let i = 0; i + 1 < cs.length; i += 1) {
    const g = cs[i]! + cs[i + 1]!;
    grams.set(g, (grams.get(g) ?? 0) + 1);
  }
  return { grams, n: Math.max(0, cs.length - 1), text: normalized };
}

function dice(a: Bigrams, b: Bigrams): number {
  if (!a.text || !b.text) return 0;
  if (a.text === b.text) return 1;
  if (!a.n || !b.n) return 0;
  let both = 0;
  for (const [g, k] of a.grams) both += Math.min(k, b.grams.get(g) ?? 0);
  return (2 * both) / (a.n + b.n);
}

/** Dice coefficient on the bigrams of the two normalised names (0 ~ 1). */
export function nameSimilarity(a: string | null | undefined, b: string | null | undefined): number {
  return dice(bigrams(normalizeName(a)), bigrams(normalizeName(b)));
}

/** A buyer name or alias written as a code ("KZ.TEST BUYER") without its country prefix. */
const withoutIso = (s: string): string => s.replace(/^[A-Z]{2}\.(?=\S)/u, "");

/** t.me paths that are no username. */
const NOT_USERNAMES = new Set(["joinchat", "addstickers", "addemoji", "addlist", "addtheme", "share", "proxy", "socks", "setlanguage", "confirmphone", "contact", "login", "invoice", "boost"]);

/** A link: a scheme ("https://…") or a host with a path ("t.me/…", "instagram.com/@…"), up to the next space. */
const LINK_RE = /[a-z][a-z0-9+.-]*:\/\/\S*|(?<![\p{L}\p{N}_@.-])(?:[a-z0-9-]+\.)+[a-z]{2,}\/\S*/giu;

/**
 * Telegram usernames (lower case, without "@") written in a buyer's messenger field as @name or t.me/name. Not a
 * handle that goes on with a dot ("Instagram @johnny.store" - Telegram names have none; a full stop after a name is
 * fine), an @ inside a link (another site's "instagram.com/@name", a query string "t.me/john?start=@ref") or an
 * e-mail address.
 */
export function messengerUsernames(messenger: string | null | undefined): string[] {
  const s = messenger ?? "";
  const out = new Set<string>();
  for (const m of s.replace(LINK_RE, " ").matchAll(/(?<![A-Za-z0-9_@.])@([A-Za-z][A-Za-z0-9_]{3,31})(?![A-Za-z0-9_]|\.[A-Za-z0-9_])/gu)) out.add(m[1]!.toLowerCase());
  // t.me paths of the links without their query strings and fragments
  const paths = s.replace(LINK_RE, (link) => link.replace(/[?#].*$/u, ""));
  for (const m of paths.matchAll(/(?<![A-Za-z0-9_])(?:t|telegram)\.me\/(?:s\/)?@?([A-Za-z][A-Za-z0-9_]{3,31})(?![A-Za-z0-9_])/giu)) out.add(m[1]!.toLowerCase());
  return [...out].filter((u) => !NOT_USERNAMES.has(u));
}

// ------------------------------------------------------------------ contact matching

/** An ERP buyer as the matching reads it. */
export interface MatchBuyer {
  code: string;
  iso: string | null;
  name: string;
  messenger: string | null;
  phones: readonly string[];
  aliases: readonly string[];
}

/** A Telegram contact as the matching reads it. */
export interface MatchContact {
  user_id: string;
  phone_e164: string | null;
  first_name: string | null;
  last_name: string | null;
  username: string | null;
}

export interface ContactMatchResult {
  buyer_code: string | null;
  match: "phone" | "username" | "name" | null;
  /** The name similarity of a name candidate (null otherwise). */
  score: number | null;
  /** The contact's phone is in two or more buyers' phones (no phone match). */
  ambiguous_phone: boolean;
}

/** The buyers indexed for matching: by phone digits, by messenger username, by country (with their names' bigrams). */
export class BuyerIndex {
  readonly byPhone = new Map<string, Set<string>>();
  readonly byUsername = new Map<string, Set<string>>();
  readonly byIso = new Map<string, Array<{ code: string; names: Bigrams[] }>>();

  constructor(buyers: readonly MatchBuyer[]) {
    const add = (m: Map<string, Set<string>>, k: string, code: string) => {
      const s = m.get(k) ?? new Set<string>();
      s.add(code);
      m.set(k, s);
    };
    for (const b of buyers) {
      for (const p of b.phones) if (digitsOf(p)) add(this.byPhone, digitsOf(p), b.code);
      for (const u of messengerUsernames(b.messenger)) add(this.byUsername, u, b.code);
      if (!b.iso) continue;
      const names = [...new Set([b.name, ...b.aliases].filter((x) => typeof x === "string").map((x) => normalizeName(withoutIso(x))).filter(Boolean))].map(bigrams);
      if (!names.length) continue;
      const list = this.byIso.get(b.iso) ?? [];
      list.push({ code: b.code, names });
      this.byIso.set(b.iso, list);
    }
  }

  /** The buyers whose phones hold these digits. */
  phoneBuyers(phone: string | null | undefined): Set<string> {
    return this.byPhone.get(digitsOf(phone)) ?? new Set();
  }

  /** The automatic match of one contact: phone, then username, then a name candidate. */
  match(c: MatchContact): ContactMatchResult {
    const byPhone = c.phone_e164 ? this.phoneBuyers(c.phone_e164) : new Set<string>();
    if (byPhone.size === 1) return { buyer_code: [...byPhone][0]!, match: "phone", score: null, ambiguous_phone: false };
    const ambiguous_phone = byPhone.size > 1;
    const user = (c.username ?? "").trim().replace(/^@/u, "").toLowerCase();
    const byUser = user ? this.byUsername.get(user) : undefined;
    if (byUser && byUser.size === 1) return { buyer_code: [...byUser][0]!, match: "username", score: null, ambiguous_phone };
    const name = bigrams(normalizeName([c.first_name, c.last_name].filter(Boolean).join(" ")));
    let best: { code: string; score: number } | null = null;
    if (name.text) {
      for (const iso of callingCountries(c.phone_e164)) {
        for (const b of this.byIso.get(iso) ?? []) {
          const score = Math.max(...b.names.map((n) => dice(name, n)));
          if (score >= NAME_MATCH_MIN && (!best || score > best.score || (score === best.score && b.code < best.code))) best = { code: b.code, score };
        }
      }
    }
    if (best) return { buyer_code: best.code, match: "name", score: Math.round(best.score * 1000) / 1000, ambiguous_phone };
    return { buyer_code: null, match: null, score: null, ambiguous_phone };
  }
}

// ------------------------------------------------------------------ the lock and the transaction

const isDb = (q: Queryable): q is Db => typeof (q as Partial<Db>).transaction === "function";

/** Serialise relinks and the screen's link changes for the rest of the caller's transaction. */
export async function lockBuyerLinks(tx: Queryable): Promise<void> {
  await tx.query("SELECT pg_advisory_xact_lock(hashtext('crm_buyer_links'))");
}

/**
 * `fn` under the link lock: in the caller's transaction when `q` is one (the ERP import, the contacts sync), else in a
 * new one that waits at most 10 s for a lock - the cloud-sync pass gives up (and tries on its next interval) rather
 * than hang behind an import or a contacts sync holding the lock.
 */
async function underLock<T>(q: Queryable, fn: (tx: Queryable) => Promise<T>): Promise<T> {
  if (!isDb(q)) {
    await lockBuyerLinks(q);
    return fn(q);
  }
  return q.transaction(async (tx) => {
    await tx.query("SET LOCAL lock_timeout = '10s'");
    await lockBuyerLinks(tx);
    return fn(tx);
  });
}

// ------------------------------------------------------------------ relink

const textList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** Re-apply the automatic links; manual links and unlinks are never changed (only re-addressed when the ERP renames a buyer). */
export async function relinkBuyers(q: Queryable, now: Date): Promise<RelinkReport> {
  return underLock(q, (tx) => relinkIn(tx, now));
}

/**
 * A code the mirror no longer has → the current buyer that lists it among its aliases (the ERP renamed the buyer and
 * kept the old code); a code two or more buyers list maps to none (null).
 */
function renamedCodes(buyers: ReadonlyArray<{ code: string; aliases: unknown }>, codes: ReadonlySet<string>): Map<string, string | null> {
  const to = new Map<string, string | null>();
  for (const b of buyers) {
    for (const old of new Set(textList(b.aliases).map((a) => a.trim()))) {
      if (!old || codes.has(old)) continue;
      to.set(old, to.has(old) && to.get(old) !== b.code ? null : b.code);
    }
  }
  return to;
}

async function relinkIn(tx: Queryable, now: Date): Promise<RelinkReport> {
  const at = now.toISOString();
  const report: RelinkReport = { linked: { phone: 0, tg_contact: 0 }, contacts: { phone: 0, username: 0, name: 0 }, ambiguous: 0, moved: 0 };
  const { rows: buyerRows } = await tx.query<{ code: string; iso: string | null; name: string; messenger: string | null; phones: unknown; aliases: unknown }>(
    "SELECT code, iso, name, messenger, phones, aliases FROM crm_erp_buyers",
  );
  const index = new BuyerIndex(buyerRows.map((b) => ({ code: b.code, iso: b.iso, name: b.name, messenger: b.messenger, phones: textList(b.phones), aliases: textList(b.aliases) })));
  const codes = new Set(buyerRows.map((b) => b.code));
  const ambiguous = new Set<string>();
  const { rows: links } = await tx.query<{ customer_id: string; buyer_code: string | null; how: LinkHow }>("SELECT customer_id, buyer_code, how FROM crm_buyer_links");
  const { rows: contacts } = await tx.query<MatchContact & { buyer_code: string | null; match: ContactMatch | null; score: number | null }>(
    "SELECT user_id, phone_e164, first_name, last_name, username, buyer_code, match, score FROM crm_tg_account_contacts",
  );

  // 0. a person's links naming a code the ERP renamed: to the buyer that lists the old code as an alias (still manual,
  //    `by` and `at` as the person left them - a manual row's `by` is the person, never crm:auto); unmappable rows stay
  const renamed = renamedCodes(buyerRows, codes);
  const newCode = (code: string | null): string | null => (code !== null && !codes.has(code) ? (renamed.get(code) ?? null) : null);
  const movedLinks = links.flatMap((l) => {
    const to = l.how === "manual" ? newCode(l.buyer_code) : null;
    return to ? [{ row: l, to }] : [];
  });
  if (movedLinks.length) {
    await tx.query(
      `UPDATE crm_buyer_links l SET buyer_code = u.code FROM unnest($1::text[], $2::text[], $3::text[]) AS u(customer_id, old, code)
        WHERE l.customer_id = u.customer_id AND l.how = 'manual' AND l.buyer_code = u.old`,
      [movedLinks.map((m) => m.row.customer_id), movedLinks.map((m) => m.row.buyer_code), movedLinks.map((m) => m.to)],
    );
    for (const m of movedLinks) m.row.buyer_code = m.to;
  }
  const movedContacts = contacts.flatMap((c) => {
    const to = c.match === "manual" ? newCode(c.buyer_code) : null;
    return to ? [{ row: c, to }] : [];
  });
  if (movedContacts.length) {
    await tx.query(
      `UPDATE crm_tg_account_contacts c SET buyer_code = u.code, updated_at = $4 FROM unnest($1::text[], $2::text[], $3::text[]) AS u(user_id, old, code)
        WHERE c.user_id = u.user_id AND c.match = 'manual' AND c.buyer_code = u.old`,
      [movedContacts.map((m) => m.row.user_id), movedContacts.map((m) => m.row.buyer_code), movedContacts.map((m) => m.to), at],
    );
    for (const m of movedContacts) m.row.buyer_code = m.to;
  }
  report.moved = movedLinks.length + movedContacts.length;

  // 1. contacts nobody decided on: phone, username, else a name candidate
  const changed: Array<{ user_id: string; code: string | null; match: string | null; score: number | null }> = [];
  /** Telegram user id → the buyer its customer is linked to (a person's link counts while the buyer is in the mirror). */
  const linkedContacts = new Map<string, string>();
  for (const c of contacts) {
    if (c.match === "manual" || c.match === "dismissed") {
      if (c.match === "manual" && c.buyer_code && codes.has(c.buyer_code)) linkedContacts.set(c.user_id, c.buyer_code);
      continue;
    }
    const m = index.match(c);
    if (m.ambiguous_phone) ambiguous.add(digitsOf(c.phone_e164));
    if (m.buyer_code && m.match !== "name") linkedContacts.set(c.user_id, m.buyer_code);
    const oldScore = c.score === null ? null : Math.round(Number(c.score) * 1000) / 1000;
    if (m.buyer_code === c.buyer_code && m.match === c.match && m.score === oldScore) continue;
    changed.push({ user_id: c.user_id, code: m.buyer_code, match: m.match, score: m.score });
    if (m.match && (m.buyer_code !== c.buyer_code || m.match !== c.match)) report.contacts[m.match] += 1;
  }
  if (changed.length) {
    await tx.query(
      `UPDATE crm_tg_account_contacts c SET buyer_code = u.code, match = u.match, score = u.score, updated_at = $5
         FROM unnest($1::text[], $2::text[], $3::text[], $4::real[]) AS u(user_id, code, match, score)
        WHERE c.user_id = u.user_id AND (c.match IS NULL OR c.match IN ('phone', 'username', 'name'))`,
      [changed.map((x) => x.user_id), changed.map((x) => x.code), changed.map((x) => x.match), changed.map((x) => x.score), at],
    );
  }

  // 2. customers: their numbers (wa_id, phone_e164) in a buyer's phones, their Telegram id a linked contact
  const { rows: ids } = await tx.query<{ customer_id: string; kind: string; value: string }>(
    `SELECT customer_id, kind, value FROM crm_customer_identities
      WHERE (kind IN ('wa_id', 'phone_e164') AND regexp_replace(value, '[^0-9]', '', 'g') = ANY($1::text[]))
         OR (kind = 'tg_user_id' AND value = ANY($2::text[]))`,
    [[...index.byPhone.keys()], [...linkedContacts.keys()]],
  );
  const evidence = new Map<string, { phone: Set<string>; tg: Set<string> }>();
  const of = (id: string) => {
    const e = evidence.get(id) ?? { phone: new Set<string>(), tg: new Set<string>() };
    evidence.set(id, e);
    return e;
  };
  for (const r of ids) {
    if (r.kind === "tg_user_id") {
      const code = linkedContacts.get(r.value);
      if (code) of(r.customer_id).tg.add(code);
      continue;
    }
    const buyers = index.phoneBuyers(r.value);
    if (buyers.size > 1) ambiguous.add(digitsOf(r.value));
    else if (buyers.size === 1) of(r.customer_id).phone.add([...buyers][0]!);
  }
  const desired = new Map<string, { code: string; how: "phone" | "tg_contact" }>();
  for (const [id, e] of evidence) {
    const codes = new Set([...e.phone, ...e.tg]);
    // numbers and the Telegram contact naming different buyers: no automatic link
    if (codes.size !== 1) continue;
    const code = [...codes][0]!;
    desired.set(id, { code, how: e.phone.has(code) ? "phone" : "tg_contact" });
  }

  // 3. write what changed; manual rows stay as they are
  const existing = new Map(links.map((l) => [l.customer_id, l]));
  const upserts: Array<{ customer_id: string; code: string; how: string }> = [];
  for (const [id, d] of desired) {
    const e = existing.get(id);
    if (e?.how === "manual") continue;
    if (e && e.buyer_code === d.code && e.how === d.how) continue;
    upserts.push({ customer_id: id, code: d.code, how: d.how });
    report.linked[d.how] += 1;
  }
  const stale = links.filter((l) => l.how !== "manual" && !desired.has(l.customer_id)).map((l) => l.customer_id);
  if (upserts.length) {
    await tx.query(
      `INSERT INTO crm_buyer_links (customer_id, buyer_code, how, by, at)
       SELECT u.customer_id, u.code, u.how, $4, $5 FROM unnest($1::text[], $2::text[], $3::text[]) AS u(customer_id, code, how)
         JOIN crm_customers c ON c.customer_id = u.customer_id
       ON CONFLICT (customer_id) DO UPDATE SET buyer_code = EXCLUDED.buyer_code, how = EXCLUDED.how, by = EXCLUDED.by, at = EXCLUDED.at
        WHERE crm_buyer_links.how <> 'manual'`,
      [upserts.map((u) => u.customer_id), upserts.map((u) => u.code), upserts.map((u) => u.how), LINK_ACTOR, at],
    );
  }
  if (stale.length) await tx.query("DELETE FROM crm_buyer_links WHERE how <> 'manual' AND customer_id = ANY($1::text[])", [stale]);
  report.ambiguous = ambiguous.size;
  return report;
}

/** One log line of a relink: counts only. */
export function relinkLine(r: RelinkReport): string {
  return `linked_phone=${r.linked.phone} linked_tg=${r.linked.tg_contact} contacts_phone=${r.contacts.phone} contacts_username=${r.contacts.username} candidates=${r.contacts.name} ambiguous=${r.ambiguous} moved=${r.moved ?? 0}`;
}

/** Something changed (a link, a contact match or a person's link following a renamed code). */
export const relinkChanged = (r: RelinkReport): boolean => r.linked.phone + r.linked.tg_contact + r.contacts.phone + r.contacts.username + r.contacts.name + (r.moved ?? 0) > 0;

// ------------------------------------------------------------------ the screen's link changes

/** A buyer code as the ERP writes it: 1-80 characters, not blank, no control characters. */
export function isBuyerCode(v: unknown): v is string {
  return typeof v === "string" && v.trim().length > 0 && [...v].length <= 80 && !/[\u0000-\u001f\u007f-\u009f]/u.test(v);
}

async function requireCustomer(tx: Queryable, customerId: string): Promise<{ channel: string }> {
  const { rows } = await tx.query<{ channel: string }>("SELECT channel FROM crm_customers WHERE customer_id = $1", [customerId]);
  if (!rows[0]) throw new BuyerLinkError("고객이 없습니다");
  return rows[0];
}

async function requireBuyer(tx: Queryable, code: string): Promise<void> {
  const { rows } = await tx.query("SELECT 1 FROM crm_erp_buyers WHERE code = $1", [code]);
  if (!rows.length) throw new BuyerLinkError("ERP 바이어가 없습니다");
}

const actor = (by: string): string => {
  const a = by.trim();
  if (!a || [...a].length > 80) throw new BuyerLinkError("담당자 계정 이름이 잘못되었습니다 (80자까지)");
  return a;
};

/** BUYER_LINK: the customer belongs to this buyer (a manual row: automatic linking never changes it). */
export async function linkCustomer(q: Queryable, customerId: string, buyerCode: string, by: string, now: Date): Promise<{ changed: boolean }> {
  const who = actor(by);
  return underLock(q, async (tx) => {
    await requireCustomer(tx, customerId);
    await requireBuyer(tx, buyerCode);
    const { rows } = await tx.query<{ buyer_code: string | null; how: string }>("SELECT buyer_code, how FROM crm_buyer_links WHERE customer_id = $1", [customerId]);
    if (rows[0]?.how === "manual" && rows[0].buyer_code === buyerCode) return { changed: false };
    await tx.query(
      `INSERT INTO crm_buyer_links (customer_id, buyer_code, how, by, at) VALUES ($1, $2, 'manual', $3, $4)
       ON CONFLICT (customer_id) DO UPDATE SET buyer_code = EXCLUDED.buyer_code, how = 'manual', by = EXCLUDED.by, at = EXCLUDED.at`,
      [customerId, buyerCode, who, now.toISOString()],
    );
    return { changed: true };
  });
}

/** BUYER_UNLINK: the customer belongs to no buyer (a manual row without a buyer: automatic linking stays off for it). */
export async function unlinkCustomer(q: Queryable, customerId: string, by: string, now: Date): Promise<{ changed: boolean }> {
  const who = actor(by);
  return underLock(q, async (tx) => {
    await requireCustomer(tx, customerId);
    const { rows } = await tx.query<{ buyer_code: string | null; how: string }>("SELECT buyer_code, how FROM crm_buyer_links WHERE customer_id = $1", [customerId]);
    if (rows[0]?.how === "manual" && rows[0].buyer_code === null) return { changed: false };
    await tx.query(
      `INSERT INTO crm_buyer_links (customer_id, buyer_code, how, by, at) VALUES ($1, NULL, 'manual', $2, $3)
       ON CONFLICT (customer_id) DO UPDATE SET buyer_code = NULL, how = 'manual', by = EXCLUDED.by, at = EXCLUDED.at`,
      [customerId, who, now.toISOString()],
    );
    return { changed: true };
  });
}

/** A Telegram user id as the contacts table keeps it (digits, no sign); null for anything else. */
export function tgUserIdText(v: unknown): string | null {
  const s = typeof v === "number" && Number.isSafeInteger(v) && v > 0 ? String(v) : typeof v === "string" ? v.trim() : "";
  return /^[1-9][0-9]{0,19}$/u.test(s) ? s : null;
}

async function requireContact(tx: Queryable, userId: string): Promise<void> {
  const { rows } = await tx.query("SELECT 1 FROM crm_tg_account_contacts WHERE user_id = $1", [userId]);
  if (!rows.length) throw new BuyerLinkError("Telegram 연락처가 없습니다");
}

/**
 * TG_CONTACT_LINK: a person confirms a candidate or links any stored contact to a buyer (match manual - automatic
 * matching never changes it); the contact's CRM customer is linked (tg_contact) in the same transaction.
 */
export async function confirmTgContact(q: Queryable, userId: string, buyerCode: string, now: Date): Promise<RelinkReport> {
  return underLock(q, async (tx) => {
    await requireContact(tx, userId);
    await requireBuyer(tx, buyerCode);
    await tx.query("UPDATE crm_tg_account_contacts SET buyer_code = $2, match = 'manual', score = NULL, updated_at = $3 WHERE user_id = $1", [userId, buyerCode, now.toISOString()]);
    return relinkIn(tx, now);
  });
}

/** TG_CONTACT_DISMISS: the contact is no buyer (match dismissed - never matched again automatically); its tg_contact link goes. */
export async function dismissTgContact(q: Queryable, userId: string, now: Date): Promise<RelinkReport> {
  return underLock(q, async (tx) => {
    await requireContact(tx, userId);
    await tx.query("UPDATE crm_tg_account_contacts SET buyer_code = NULL, match = 'dismissed', score = NULL, updated_at = $2 WHERE user_id = $1", [userId, now.toISOString()]);
    return relinkIn(tx, now);
  });
}

/** BUYER_TG_DRAFT for a buyer whose only matched contacts are customers a person put with another buyer or with none. */
export const TG_CONTACT_DECIDED_ELSEWHERE =
  "이 바이어의 Telegram 연락처는 담당자가 다른 바이어에 연결했거나 바이어 연결을 해제한 고객입니다 — 그 고객의 바이어 연결을 확인하세요";

/**
 * The buyer's Telegram customer for a message written to the buyer (BUYER_TG_DRAFT): a Telegram customer linked to
 * the buyer (the one that is the buyer's matched contact first, then the one who wrote last), else the CRM customer of
 * the buyer's matched contact (phone, username or a person's link), else a new customer made from that contact - "CTG-"
 * + random id, the contact's name, identity tg_user_id, its Telegram profile (names and username, for masking) - linked
 * tg_contact. A matched contact whose CRM customer a person linked to another buyer or unlinked (a manual row naming
 * another buyer or none) is passed over: a person's decision about a customer wins. A buyer without a usable matched
 * contact or a linked Telegram customer is refused.
 */
export async function telegramCustomerForBuyer(db: Db, buyerCode: string, who: { by: string; now: Date }): Promise<{ customer_id: string; created: boolean }> {
  const by = actor(who.by);
  const at = who.now.toISOString();
  return db.transaction(async (tx) => {
    await tx.query("SET LOCAL lock_timeout = '10s'");
    await lockBuyerLinks(tx);
    await requireBuyer(tx, buyerCode);
    const { rows: contacts } = await tx.query<{ user_id: string; first_name: string | null; last_name: string | null; username: string | null; elsewhere: boolean }>(
      `SELECT c.user_id, c.first_name, c.last_name, c.username,
              EXISTS (SELECT 1 FROM crm_customer_identities i JOIN crm_buyer_links l ON l.customer_id = i.customer_id
                       WHERE i.kind = 'tg_user_id' AND i.value = c.user_id AND l.how = 'manual' AND l.buyer_code IS DISTINCT FROM $1) AS elsewhere
         FROM crm_tg_account_contacts c
        WHERE c.buyer_code = $1 AND c.match IN ('phone', 'username', 'manual')
        ORDER BY c.match = 'manual' DESC, c.match = 'phone' DESC, c.seen_at DESC, c.user_id`,
      [buyerCode],
    );
    const contact = contacts.find((c) => !c.elsewhere) ?? null;
    const { rows: linked } = await tx.query<{ customer_id: string }>(
      `SELECT l.customer_id FROM crm_buyer_links l JOIN crm_customers c ON c.customer_id = l.customer_id
         LEFT JOIN crm_tg_contacts t ON t.customer_id = l.customer_id
        WHERE l.buyer_code = $1 AND lower(trim(c.channel)) = 'telegram'
        ORDER BY (t.tg_user_id::text = $2) DESC NULLS LAST, t.last_inbound_at DESC NULLS LAST, l.customer_id LIMIT 1`,
      [buyerCode, contact?.user_id ?? null],
    );
    if (linked[0]) return { customer_id: linked[0].customer_id, created: false };
    if (!contact && contacts.length) throw new BuyerLinkError(TG_CONTACT_DECIDED_ELSEWHERE);
    if (!contact) throw new BuyerLinkError("이 바이어와 이어진 Telegram 연락처가 없습니다 — Telegram 연락처를 바이어에 연결하거나 [Telegram 에서 열기]로 대화를 시작하세요");
    await lockTgUser(tx, contact.user_id);
    const crm = new CrmRepository(db);
    const tg = new TelegramRepository(db);
    let customerId = await tg.messages.findIdentity("tg_user_id", contact.user_id, tx);
    let created = false;
    if (!customerId) {
      const customer = await crm.upsertCustomer(
        { customer_id: newTgCustomerId(), name: tgCustomerName({ user_id: contact.user_id, first_name: contact.first_name, last_name: contact.last_name }), channel: "telegram", phone: null, country: null, created_at: at },
        tx,
      );
      customerId = customer.customer_id;
      created = true;
      await tg.messages.linkIdentity("tg_user_id", contact.user_id, customerId, at, tx);
      await tg.upsertTgContact({ customer_id: customerId, tg_user_id: contact.user_id, username: contact.username, first_name: contact.first_name, last_name: contact.last_name }, tx);
      await tg.repointTgUsername(customerId, contact.username, at, tx);
    }
    // the customer's own link: tg_contact as relinkBuyers would set it; a manual row (link or unlink) stays
    await tx.query(
      `INSERT INTO crm_buyer_links (customer_id, buyer_code, how, by, at) VALUES ($1, $2, 'tg_contact', $3, $4)
       ON CONFLICT (customer_id) DO UPDATE SET buyer_code = EXCLUDED.buyer_code, how = 'tg_contact', by = EXCLUDED.by, at = EXCLUDED.at
        WHERE crm_buyer_links.how <> 'manual'`,
      [customerId, buyerCode, by, at],
    );
    return { customer_id: customerId, created };
  });
}
