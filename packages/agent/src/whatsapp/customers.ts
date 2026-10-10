/**
 * Customer lookup and registration from WhatsApp identities (whatsapp-design §7.1).
 *
 * 1. Keys of the event: wa_id (the number as digits; absent for some username users since 2026) and
 *    the BSUID (business-scoped user id). Looked up by BSUID, then by wa_id.
 * 2. Found by one key only → the other key is linked to the same customer. Both found on DIFFERENT
 *    customers → nothing is merged: the pair becomes a merge candidate for a person, and the message
 *    goes to the BSUID's customer.
 * 3. Not found → an existing customer whose stored phone has the same digits is linked when there is
 *    exactly one; otherwise a customer is created: "CWA-" + random id, the WhatsApp profile name (or
 *    "WhatsApp user"), "+" + wa_id, the country from the calling code (BSUID prefix as fallback) and
 *    the language of the first text (v6/language.ts).
 * Keys are locked per value for the transaction, so concurrent deliveries create one customer.
 * Numbers, BSUIDs and names stay in the CRM DB; nothing here logs them.
 */
import { randomBytes } from "node:crypto";
import type { CrmRepository } from "../storage/repository.js";
import type { Queryable } from "../storage/db.js";
import type { IdentityKind, MessageRepository } from "../storage/messages.js";
import { detectLanguage } from "../v6/language.js";
import { countryFromBsuid, countryFromNumber } from "./calling-codes.js";

export const UNNAMED_CUSTOMER = "WhatsApp user";

export interface WaParty {
  wa_id: string | null;
  bsuid: string | null;
  parent_bsuid?: string | null;
  username?: string | null;
  profile_name?: string | null;
}

export interface ResolvedCustomer {
  customer_id: string;
  created: boolean;
  /** Linked to an existing customer through its stored phone number. */
  linked_by_phone: boolean;
  /** wa_id and BSUID pointed at different customers (merge candidate recorded). */
  conflict: boolean;
}

export const newWaCustomerId = (): string => `CWA-${randomBytes(5).toString("hex")}`;

/** wa_id as digits only (Meta sends digits; a chat export or a typed number may carry "+", spaces or dashes). */
export const waDigits = (v: string | null | undefined): string | null => {
  const d = (v ?? "").replace(/\D/gu, "");
  return d.length >= 6 && d.length <= 15 ? d : null;
};

export async function resolveWaCustomer(
  tx: Queryable,
  crm: CrmRepository,
  repo: MessageRepository,
  party: WaParty,
  ctx: { at: string; firstText?: string | null; evidence: string | null; create: boolean },
): Promise<ResolvedCustomer | null> {
  const waId = waDigits(party.wa_id);
  const bsuid = party.bsuid?.trim() || null;
  if (!waId && !bsuid) return null;
  const keys: Array<[IdentityKind, string]> = [];
  if (bsuid) keys.push(["wa_bsuid", bsuid]);
  if (waId) keys.push(["wa_id", waId]);
  for (const k of keys.map(([kind, value]) => `${kind}:${value}`).sort()) await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [k]);

  const byBsuid = bsuid ? await repo.findIdentity("wa_bsuid", bsuid, tx) : null;
  const byWaId = waId ? await repo.findIdentity("wa_id", waId, tx) : null;
  let customerId = byBsuid ?? byWaId;
  let created = false;
  let linkedByPhone = false;
  let conflict = false;

  if (byBsuid && byWaId && byBsuid !== byWaId) {
    conflict = true;
    await repo.addMergeCandidate(byBsuid, byWaId, "wa_id_vs_bsuid", ctx.evidence, tx);
  }
  if (!customerId && waId) {
    const matches = await repo.customersByPhoneDigits(waId, tx);
    if (matches.length === 1) {
      customerId = matches[0]!;
      linkedByPhone = true;
    }
  }
  if (!customerId) {
    if (!ctx.create) return null;
    const lang = ctx.firstText ? detectLanguage(ctx.firstText) : "other";
    const customer = await crm.upsertCustomer(
      {
        customer_id: newWaCustomerId(),
        name: party.profile_name?.trim() || UNNAMED_CUSTOMER,
        channel: "whatsapp",
        phone: waId ? `+${waId}` : null,
        country: countryFromNumber(waId) ?? countryFromBsuid(bsuid),
        ...(lang === "other" ? {} : { language: lang }),
        created_at: ctx.at,
      },
      tx,
    );
    customerId = customer.customer_id;
    created = true;
  }

  // link what is not linked yet; a key that already belongs to someone else stays where it is
  if (!conflict) {
    for (const [kind, value] of keys) {
      const owner = await repo.linkIdentity(kind, value, customerId, ctx.at, tx);
      if (owner !== customerId) {
        conflict = true;
        await repo.addMergeCandidate(customerId, owner, kind === "wa_id" ? "wa_id_vs_bsuid" : "bsuid_vs_wa_id", ctx.evidence, tx);
      }
    }
  }
  const parent = party.parent_bsuid?.trim();
  if (parent) await repo.linkIdentity("wa_parent_bsuid", parent, customerId, ctx.at, tx);
  const username = party.username?.trim();
  if (username) await repo.linkIdentity("wa_username", username, customerId, ctx.at, tx);

  // a customer created without a profile name gets it when one arrives
  const name = party.profile_name?.trim();
  if (!created && name) {
    await tx.query(
      `UPDATE crm_customers SET data = jsonb_set(data, '{name}', to_jsonb($2::text)), updated_at = now() WHERE customer_id = $1 AND data->>'name' = $3`,
      [customerId, name, UNNAMED_CUSTOMER],
    );
  }
  return { customer_id: customerId, created, linked_by_phone: linkedByPhone, conflict };
}

/** Link a new key (number change, BSUID rotation) to the customer; a key owned by another customer becomes a merge candidate. */
export async function linkNewKey(tx: Queryable, repo: MessageRepository, customerId: string, kind: IdentityKind, value: string, at: string, evidence: string | null): Promise<boolean> {
  const v = kind === "wa_id" ? waDigits(value) : value.trim();
  if (!v) return false;
  const owner = await repo.linkIdentity(kind, v, customerId, at, tx);
  if (owner !== customerId) {
    await repo.addMergeCandidate(customerId, owner, `${kind}_changed`, evidence, tx);
    return false;
  }
  return true;
}
