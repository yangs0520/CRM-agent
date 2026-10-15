/**
 * Buyer links (kit 0.10.0, docs/BUYER_LINK_REVIEW.md): which CRM customer belongs to which ERP buyer, set
 * automatically from phone numbers and the company Telegram account's contacts, or by staff on the screen.
 * Placeholder signature for the parallel build - Part C implements it.
 */
import type { Queryable } from "../storage/db.js";

export interface RelinkReport {
  /** Links added or changed by phone (WhatsApp) and by Telegram contact. */
  linked: { phone: number; tg_contact: number };
  /** Contacts newly matched to a buyer by phone, username or name (candidates). */
  contacts: { phone: number; username: number; name: number };
  /** Phones that belong to more than one buyer (nothing linked for them). */
  ambiguous: number;
}

/** Re-apply the automatic links; manual links and unlinks are never changed. */
export async function relinkBuyers(_q: Queryable, _now: Date): Promise<RelinkReport> {
  return { linked: { phone: 0, tg_contact: 0 }, contacts: { phone: 0, username: 0, name: 0 }, ambiguous: 0 };
}
