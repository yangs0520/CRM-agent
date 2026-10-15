/**
 * The names a customer may be called by in a text, for personal-data masking (redactForLabeling): the stored name, the
 * WhatsApp profile name (crm_wa_contacts) and the Telegram first name, last name and username (crm_tg_contacts).
 * Shared by the cloud bridge (messages.json, approvals.json), inquiries.json, the labelling export and training
 * (messages/dataset.ts) and the admin screen's Claude relabel.
 *
 * Placeholders the workers give a customer without a name ("WhatsApp user", "Telegram …1234") are never listed:
 * masking them would hide the words "WhatsApp", "Telegram" and "user" in every text of that customer.
 */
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

/**
 * customer id → its names (maskNames order: stored name, WhatsApp profile name, Telegram first name, last name,
 * username without "@") for `ids`, or for every customer when `ids` is null. Customers without a name are absent.
 */
export async function customerAliases(db: Queryable, ids: readonly string[] | null): Promise<Map<string, string[]>> {
  if (ids !== null && !ids.length) return new Map();
  const { rows } = await db.query<{
    customer_id: string; name: string | null; profile_name: string | null; first_name: string | null; last_name: string | null; username: string | null;
  }>(
    `SELECT c.customer_id, c.data->>'name' AS name, w.profile_name, t.first_name, t.last_name, t.username
       FROM crm_customers c
       LEFT JOIN crm_wa_contacts w ON w.customer_id = c.customer_id
       LEFT JOIN crm_tg_contacts t ON t.customer_id = c.customer_id
      WHERE $1::text[] IS NULL OR c.customer_id = ANY($1::text[])`,
    [ids === null ? null : [...ids]],
  );
  const out = new Map<string, string[]>();
  for (const r of rows) {
    const names = maskNames(r.name, r.profile_name, r.first_name, r.last_name, r.username?.replace(/^@/u, ""));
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
