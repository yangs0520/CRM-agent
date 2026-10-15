/**
 * The company Telegram account's contact list into crm_tg_account_contacts (kit 0.10.0, spec §3.4.1): the list is
 * fetched into memory (TgUserApi.contacts) and only the contacts the CRM has a reason to keep are written - those that
 *
 *   (a) match an ERP buyer by phone (the contact's number among crm_erp_buyers.phones - one buyer's or several's),
 *   (b) match by the Telegram username written in a buyer's messenger field ("@name", "t.me/name"),
 *   (c) are already CRM customers (a crm_customer_identities row of kind tg_user_id),
 *   (d) were decided on by a person before (match manual or dismissed - kept even when they leave the list, marked
 *       in_contacts false), or
 *   (e) are name candidates (similarity ≥ 0.85 to a buyer's name or alias within the contact's calling-code country).
 *
 * The tests are buyers/link.ts's (BuyerIndex - the same rule relinkBuyers matches with). Unmatched personal contacts
 * are never written, and none of their values (not even the user id) is sent to the database: the identities and the
 * decided rows are read whole and compared in memory. One transaction: upsert the kept contacts, delete earlier rows
 * that no longer qualify (not manual / dismissed), call relinkBuyers - which sets match, buyer_code and score - and
 * delete again the name-only contacts it did not keep as candidates, so no contact that is not a candidate by the
 * linking rule is ever committed. The columns match / buyer_code / score belong to relinkBuyers and the screen: the
 * sync never writes them. Names, numbers, usernames and ids stay in the database; the report has counts only.
 */
import { BuyerIndex, lockBuyerLinks, relinkBuyers, type MatchBuyer, type RelinkReport } from "../../buyers/link.js";
import type { Db, Queryable } from "../../storage/db.js";
import { TG_ACCESS_HASH_RE, TG_USER_ID_RE, TG_USERNAME_RE, type TgUserContact } from "./api.js";

export type Relink = (q: Queryable, now: Date) => Promise<RelinkReport>;

export interface ContactsSyncReport {
  /** Contacts in the account's list. */
  fetched: number;
  /** Rows written now (kept contacts of the list). */
  stored: number;
  /** Rows of earlier syncs that no longer qualify, deleted. */
  deleted: number;
  /** Name-only contacts relinkBuyers did not keep as candidates (never committed). */
  dropped: number;
  /** Why contacts were kept (one contact can count under several). */
  phone: number;
  username: number;
  customer: number;
  decided: number;
  name: number;
  relink: RelinkReport;
}

/** At most 128 characters, one line; null when empty. */
const cut = (v: string | null | undefined): string | null => {
  const s = (v ?? "").replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ").replace(/\s+/gu, " ").trim();
  return s ? Array.from(s).slice(0, 128).join("") : null;
};

/** A contact in the shape the table takes; null when its user id is not one. */
function cleanContact(c: TgUserContact): TgUserContact | null {
  if (!TG_USER_ID_RE.test(c.user_id)) return null;
  return {
    user_id: c.user_id,
    access_hash: c.access_hash && TG_ACCESS_HASH_RE.test(c.access_hash) ? c.access_hash : null,
    phone_e164: c.phone_e164 && /^[1-9][0-9]{6,14}$/u.test(c.phone_e164) ? c.phone_e164 : null,
    first_name: cut(c.first_name),
    last_name: cut(c.last_name),
    username: c.username && TG_USERNAME_RE.test(c.username) ? c.username : null,
    mutual: c.mutual === true,
  };
}

/** The ERP buyers as the storage rules read them. */
async function loadBuyers(q: Queryable): Promise<MatchBuyer[]> {
  const { rows } = await q.query<{ code: string; iso: string | null; name: string; aliases: unknown; phones: unknown; messenger: string | null }>(
    "SELECT code, iso, name, aliases, phones, messenger FROM crm_erp_buyers",
  );
  return rows.map((r) => ({
    code: r.code,
    iso: r.iso,
    name: r.name,
    aliases: Array.isArray(r.aliases) ? r.aliases.filter((a): a is string => typeof a === "string") : [],
    phones: Array.isArray(r.phones) ? r.phones.filter((p): p is string => typeof p === "string") : [],
    messenger: r.messenger,
  }));
}

/** Store the contacts that qualify (see the module comment) and relink; one transaction. */
export async function syncTgContacts(db: Db, list: readonly TgUserContact[], now: Date, relink: Relink = relinkBuyers): Promise<ContactsSyncReport> {
  const byId = new Map<string, TgUserContact>();
  for (const c of list) {
    const clean = cleanContact(c);
    if (clean) byId.set(clean.user_id, clean);
  }
  const contacts = [...byId.values()];
  const at = now.toISOString();
  return db.transaction(async (tx) => {
    // the buyer-link lock first (relinkBuyers and the screen's link changes take it before touching contact rows): one
    // sync or link change at a time, and never a lock taken in the other order
    await lockBuyerLinks(tx);
    const index = new BuyerIndex(await loadBuyers(tx));
    // read whole and compared here: no contact's id goes into a statement unless the contact is kept
    const customers = new Set((await tx.query<{ value: string }>("SELECT value FROM crm_customer_identities WHERE kind = 'tg_user_id'")).rows.map((r) => r.value));
    const decidedRows = (await tx.query<{ user_id: string; in_contacts: boolean }>("SELECT user_id, in_contacts FROM crm_tg_account_contacts WHERE match IN ('manual', 'dismissed')")).rows;
    const decided = new Set(decidedRows.map((r) => r.user_id));
    const keep: TgUserContact[] = [];
    const nameOnly: string[] = [];
    const n = { phone: 0, username: 0, customer: 0, decided: 0, name: 0 };
    for (const c of contacts) {
      const phone = !!c.phone_e164 && index.phoneBuyers(c.phone_e164).size > 0;
      const username = !!c.username && index.byUsername.has(c.username.toLowerCase());
      const customer = customers.has(c.user_id);
      const wasDecided = decided.has(c.user_id);
      const name = !phone && !username && !customer && !wasDecided && index.match(c).match === "name";
      if (!phone && !username && !customer && !wasDecided && !name) continue;
      keep.push(c);
      if (phone) n.phone += 1;
      if (username) n.username += 1;
      if (customer) n.customer += 1;
      if (wasDecided) n.decided += 1;
      if (name) {
        n.name += 1;
        nameOnly.push(c.user_id);
      }
    }
    if (keep.length) {
      await tx.query(
        `INSERT INTO crm_tg_account_contacts AS c (user_id, access_hash, phone_e164, first_name, last_name, username, mutual, in_contacts, seen_at, updated_at)
         SELECT x.user_id, x.access_hash, x.phone_e164, x.first_name, x.last_name, x.username, coalesce(x.mutual, false), true, $2::timestamptz, $2::timestamptz
           FROM jsonb_to_recordset($1::jsonb)
             AS x(user_id text, access_hash text, phone_e164 text, first_name text, last_name text, username text, mutual boolean)
         ON CONFLICT (user_id) DO UPDATE SET
           access_hash = coalesce(EXCLUDED.access_hash, c.access_hash), phone_e164 = EXCLUDED.phone_e164, first_name = EXCLUDED.first_name,
           last_name = EXCLUDED.last_name, username = EXCLUDED.username, mutual = EXCLUDED.mutual, in_contacts = true, seen_at = EXCLUDED.seen_at,
           updated_at = CASE
             WHEN (c.access_hash, c.phone_e164, c.first_name, c.last_name, c.username, c.mutual, c.in_contacts)
                  IS DISTINCT FROM (coalesce(EXCLUDED.access_hash, c.access_hash), EXCLUDED.phone_e164, EXCLUDED.first_name, EXCLUDED.last_name,
                                    EXCLUDED.username, EXCLUDED.mutual, true)
             THEN EXCLUDED.updated_at ELSE c.updated_at END`,
        [JSON.stringify(keep), at],
      );
    }
    const kept = keep.map((c) => c.user_id);
    // a person's decision stays when the contact leaves the list
    const left = decidedRows.filter((r) => r.in_contacts && !byId.has(r.user_id)).map((r) => r.user_id);
    if (left.length) {
      await tx.query("UPDATE crm_tg_account_contacts SET in_contacts = false, updated_at = $2::timestamptz WHERE user_id = ANY($1::text[]) AND match IN ('manual', 'dismissed')", [
        left,
        at,
      ]);
    }
    const deleted = (
      await tx.query<{ user_id: string }>(
        "DELETE FROM crm_tg_account_contacts WHERE NOT (user_id = ANY($1::text[])) AND (match IS NULL OR match NOT IN ('manual', 'dismissed')) RETURNING user_id",
        [kept],
      )
    ).rows.length;
    const report = await relink(tx, now);
    // a name-only contact the linking rule did not keep as a candidate is no candidate: never committed
    const dropped = nameOnly.length
      ? (
          await tx.query<{ user_id: string }>(
            "DELETE FROM crm_tg_account_contacts WHERE user_id = ANY($1::text[]) AND match IS NULL AND buyer_code IS NULL RETURNING user_id",
            [nameOnly],
          )
        ).rows.length
      : 0;
    return { fetched: contacts.length, stored: keep.length, deleted, dropped, ...n, relink: report };
  });
}

export interface StoredContactCounts {
  stored: number;
  phone: number;
  username: number;
  customer: number;
  name_candidates: number;
  manual: number;
  dismissed: number;
}

/** The stored contacts by how they matched (the status row's `contacts`). */
export async function storedContactCounts(q: Queryable): Promise<StoredContactCounts> {
  const { rows } = await q.query<StoredContactCounts>(
    `SELECT count(*)::int AS stored,
            count(*) FILTER (WHERE c.match = 'phone')::int AS phone,
            count(*) FILTER (WHERE c.match = 'username')::int AS username,
            count(*) FILTER (WHERE EXISTS (SELECT 1 FROM crm_customer_identities i WHERE i.kind = 'tg_user_id' AND i.value = c.user_id))::int AS customer,
            count(*) FILTER (WHERE c.match = 'name')::int AS name_candidates,
            count(*) FILTER (WHERE c.match = 'manual')::int AS manual,
            count(*) FILTER (WHERE c.match = 'dismissed')::int AS dismissed
       FROM crm_tg_account_contacts c`,
  );
  return rows[0] ?? { stored: 0, phone: 0, username: 0, customer: 0, name_candidates: 0, manual: 0, dismissed: 0 };
}
