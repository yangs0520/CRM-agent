/**
 * The names a customer may be called by in a text, for personal-data masking (redactForLabeling): the stored name, the
 * WhatsApp profile name (crm_wa_contacts), the Telegram first name, last name and username (crm_tg_contacts) and - kit
 * 0.10.0 - the name and aliases of the ERP buyer the customer is linked to (crm_buyer_links → crm_erp_buyers).
 * Shared by the cloud bridge (messages.json, approvals.json), inquiries.json, the labelling export and training
 * (messages/dataset.ts), the admin screen's Claude relabel and the Claude inquiry parser's copy (messages/drafts.ts).
 *
 * Placeholders the workers give a customer without a name ("WhatsApp user", "Telegram …1234") are never listed:
 * masking them would hide the words "WhatsApp", "Telegram" and "user" in every text of that customer. Of a buyer's
 * name only the words that can name someone are kept: no code country prefix ("KZ."), legal forms and trade words
 * ("LLC", "TRADING", "AUTO") or words the inquiry parser reads (destinations, fuels, transmissions, bodies) - masking
 * those would hide what the customer asks for ("auto", "Almaty").
 */
import { BODY_ALIASES, COUNTRY_ALIASES, FUEL_ALIASES, TRANS_ALIASES } from "../parser/aliases.js";
import type { Queryable } from "../storage/db.js";
import { UNNAMED_CUSTOMER } from "../whatsapp/customers.js";

/** "Telegram" or "Telegram …1234": the name a Telegram customer gets when the profile has no usable name. */
const TELEGRAM_PLACEHOLDER = /^Telegram(?:\s*…\s*\d{1,4})?$/u;

/** A worker's placeholder for an unnamed customer (not a name to mask). */
export function isPlaceholderName(name: string): boolean {
  const n = name.trim();
  return n === UNNAMED_CUSTOMER || TELEGRAM_PLACEHOLDER.test(n);
}

/** The given names without empty values, placeholders and repeats, in order. */
export function maskNames(...xs: Array<string | null | undefined>): string[] {
  const out: string[] = [];
  for (const x of xs) {
    const n = (x ?? "").trim();
    if (n && !isPlaceholderName(n) && !out.includes(n)) out.push(n);
  }
  return out;
}

/** Words of a buyer's name that name no one: legal forms and trade words (lower case). */
const BUYER_FORM_WORDS = new Set([
  "llc", "ltd", "limited", "inc", "corp", "corporation", "co", "company", "gmbh", "sarl", "sa", "sas", "srl", "bv", "nv", "ag", "fze", "fzco", "fzc", "fz",
  "llp", "plc", "jsc", "pjsc", "ojsc", "ooo", "too", "ip", "ооо", "тоо", "ип", "ао", "зао", "оао", "est", "establishment", "trading", "trade", "traders",
  "auto", "autos", "motor", "motors", "car", "cars", "group", "export", "import", "international", "intl", "general", "global", "service", "services",
  "center", "centre", "enterprise", "enterprises", "holding", "holdings", "industries", "partners", "logistics", "shipping",
]);
let parserWords: ReadonlySet<string> | null = null;
/** The single words of the destinations, fuels, transmissions and bodies the inquiry parser reads. */
function readWords(): ReadonlySet<string> {
  parserWords ??= new Set([...COUNTRY_ALIASES, ...TRANS_ALIASES, ...FUEL_ALIASES, ...BODY_ALIASES].flatMap(([alias]) => alias.toLowerCase().split(/[\s.,'"()/-]+/u)).filter(Boolean));
  return parserWords;
}

/**
 * A linked ERP buyer's name or alias as a name to mask: without a code's country prefix ("KZ.TEST BUYER"), legal forms,
 * trade words and words the parser reads; null when nothing is left ("AUTO TRADING LLC").
 */
export function buyerMaskName(s: string | null | undefined): string | null {
  const words = (s ?? "").trim().replace(/^[A-Z]{2}\.(?=\S)/u, "").split(/[\s.,'"()-]+/u).filter(Boolean);
  const kept = words.filter((w) => !BUYER_FORM_WORDS.has(w.toLowerCase()) && !readWords().has(w.toLowerCase()));
  return kept.length ? kept.join(" ") : null;
}

/**
 * customer id → its names (maskNames order: stored name, WhatsApp profile name, Telegram first name, last name,
 * username without "@", then the linked ERP buyer's name and aliases - buyerMaskName) for `ids`, or for every customer
 * when `ids` is null. Customers without a name are absent.
 */
export async function customerAliases(db: Queryable, ids: readonly string[] | null): Promise<Map<string, string[]>> {
  if (ids !== null && !ids.length) return new Map();
  const { rows } = await db.query<{
    customer_id: string; name: string | null; profile_name: string | null; first_name: string | null; last_name: string | null; username: string | null;
    buyer_name: string | null; buyer_aliases: unknown;
  }>(
    `SELECT c.customer_id, c.data->>'name' AS name, w.profile_name, t.first_name, t.last_name, t.username, b.name AS buyer_name, b.aliases AS buyer_aliases
       FROM crm_customers c
       LEFT JOIN crm_wa_contacts w ON w.customer_id = c.customer_id
       LEFT JOIN crm_tg_contacts t ON t.customer_id = c.customer_id
       LEFT JOIN crm_buyer_links l ON l.customer_id = c.customer_id
       LEFT JOIN crm_erp_buyers b ON b.code = l.buyer_code
      WHERE $1::text[] IS NULL OR c.customer_id = ANY($1::text[])`,
    [ids === null ? null : [...ids]],
  );
  const out = new Map<string, string[]>();
  for (const r of rows) {
    const aliases = Array.isArray(r.buyer_aliases) ? r.buyer_aliases.filter((x): x is string => typeof x === "string") : [];
    const buyer = r.buyer_name === null ? [] : [r.buyer_name, ...aliases].map(buyerMaskName);
    const names = maskNames(r.name, r.profile_name, r.first_name, r.last_name, r.username?.replace(/^@/u, ""), ...buyer);
    if (names.length) out.set(r.customer_id, names);
  }
  return out;
}

/** The last four digits of a Telegram user id, as the screens show a Telegram customer ("TG …1234"); null without one. */
export function tgTail(userId: string | number | null | undefined): string | null {
  const d = String(userId ?? "").replace(/\D/gu, "");
  return d.length >= 4 ? d.slice(-4) : null;
}

/** customer id → the last four digits of its Telegram user id, for the Telegram customers among `ids`. */
export async function telegramIdTails(db: Queryable, ids: readonly string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const { rows } = await db.query<{ customer_id: string; tg_user_id: string }>(
    "SELECT customer_id, tg_user_id::text AS tg_user_id FROM crm_tg_contacts WHERE customer_id = ANY($1::text[])",
    [[...ids]],
  );
  const out = new Map<string, string>();
  for (const r of rows) {
    const tail = tgTail(r.tg_user_id);
    if (tail) out.set(r.customer_id, tail);
  }
  return out;
}
