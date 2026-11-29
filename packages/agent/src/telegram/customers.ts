/**
 * Customer lookup and registration from Telegram (kit 0.9.0, docs/TELEGRAM_CHANNEL_REVIEW.md §5). In a Business-mode
 * private chat the chat IS the customer: chat.id is their user id and the chat's names and username are theirs.
 *
 * 1. The key is the user id (tg_user_id, digits, never changes), locked per value for the transaction
 *    (pg_advisory_xact_lock(hashtext('tg_user_id:<id>'))), so concurrent deliveries create one customer and every write
 *    of one chat's messages runs one at a time. Customers are looked up by this key ONLY.
 * 2. Not found → a customer is created: "CTG-" + random id, the name from the first and last name (Telegram always has a
 *    first name; an empty one gives "Telegram …<last 4 digits>", never a placeholder that would mask words in texts),
 *    channel telegram, no phone, no country, the language from the app's language_code (ko, ru, ar) else from the first
 *    text (never a bot command: "/start" reads as English) else the default. A customer first seen through a staff
 *    reply, or through a message their account sent by itself (away, greeting, scheduled), takes the language of their
 *    own first message.
 * 3. The username (lower case, without "@") is never shown: it is used only to mask the customer's names in texts
 *    (messages/aliases.ts) and is re-pointed to whoever holds it now - usernames are given up and taken by others, so it
 *    is never resolved or merged on. The profile (names, username, language_code, the business account) goes to
 *    crm_tg_contacts.
 * 4. A contact card the customer shared of themselves gives a phone_e164 identity (+digits) and a merge candidate
 *    ("tg_contact_phone") with every other customer whose phone has the same digits - never an automatic link, never
 *    crm_customers.data.phone.
 * Ids, usernames, names and numbers stay in the CRM DB; nothing here logs them.
 */
import { randomBytes } from "node:crypto";
import type { Queryable } from "../storage/db.js";
import type { MessageRepository } from "../storage/messages.js";
import type { CrmRepository } from "../storage/repository.js";
import { tgIdText, type TelegramRepository, type TgIdInput } from "../storage/telegram.js";
import { detectLanguage } from "../v6/language.js";

export const newTgCustomerId = (): string => `CTG-${randomBytes(5).toString("hex")}`;

/** The customer as a Business chat shows them (chat), and the language of their app when the message is their own. */
export interface TgParty {
  user_id: TgIdInput;
  first_name?: string | null;
  last_name?: string | null;
  username?: string | null;
  /** from.language_code of the customer's own message; null for a staff reply. */
  language_code?: string | null;
}

export interface ResolvedTgCustomer {
  customer_id: string;
  created: boolean;
}

export interface TgCustomerContext {
  /** The message time (created_at of a new customer, identity first/last seen). */
  at: string;
  /** The customer's own first text for the language (null for a staff reply or a bot command). */
  firstText?: string | null;
  evidence: string | null;
  create: boolean;
  /** The business account the chat is with. */
  ownerUserId?: TgIdInput | null;
}

/** Customer languages the CRM tells apart (v6/language.ts); a language_code maps only onto these. */
const CODE_LANGUAGES: Readonly<Record<string, "ko" | "ru" | "ar">> = { ko: "ko", ru: "ru", ar: "ar" };

/** ko / ru / ar from an app language code ("ru-RU" → ru); null for anything else (an English app proves little). */
export function languageFromCode(code: string | null | undefined): "ko" | "ru" | "ar" | null {
  const primary = (code ?? "").trim().toLowerCase().split(/[-_]/u)[0] ?? "";
  return CODE_LANGUAGES[primary] ?? null;
}

const clean = (v: string | null | undefined): string => (v ?? "").replace(/[\u0000-\u001f\u007f-\u009f]/gu, " ").replace(/\s+/gu, " ").trim();

/** "Telegram …0101": the name of a customer whose profile has no name (the last 4 digits of the user id). */
export const unnamedTgCustomer = (userId: string): string => `Telegram …${userId.slice(-4)}`;

/** First and last name as Telegram shows them (at most 200 characters); empty → the "Telegram …<last 4>" name. */
export function tgCustomerName(party: Pick<TgParty, "user_id" | "first_name" | "last_name">): string {
  const name = Array.from([clean(party.first_name), clean(party.last_name)].filter(Boolean).join(" ")).slice(0, 200).join("").trim();
  return name || unnamedTgCustomer(tgIdText(party.user_id));
}

/** Serialise every write of one Telegram user's chat (and its customer) for the rest of the caller's transaction. */
export async function lockTgUser(tx: Queryable, userId: TgIdInput): Promise<void> {
  await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`tg_user_id:${tgIdText(userId)}`]);
}

/** The customer of a Telegram user (created when `create`); null when the id is not a user id or nothing is created. */
export async function resolveTgCustomer(
  tx: Queryable,
  crm: CrmRepository,
  messages: MessageRepository,
  tg: TelegramRepository,
  party: TgParty,
  ctx: TgCustomerContext,
): Promise<ResolvedTgCustomer | null> {
  let userId: string;
  try {
    userId = tgIdText(party.user_id);
  } catch {
    return null;
  }
  // user ids are positive (negative ids are groups and channels)
  if (userId.startsWith("-") || userId === "0") return null;
  await lockTgUser(tx, userId);

  const firstText = ctx.firstText?.trim() ? ctx.firstText : null;
  const detected = firstText ? detectLanguage(firstText) : "other";
  const language = languageFromCode(party.language_code) ?? (detected === "other" ? null : detected);

  let customerId = await messages.findIdentity("tg_user_id", userId, tx);
  let created = false;
  if (!customerId) {
    if (!ctx.create) return null;
    const customer = await crm.upsertCustomer(
      {
        customer_id: newTgCustomerId(),
        name: tgCustomerName(party),
        channel: "telegram",
        phone: null,
        country: null,
        ...(language ? { language } : {}),
        created_at: ctx.at,
      },
      tx,
    );
    customerId = customer.customer_id;
    created = true;
    await messages.linkIdentity("tg_user_id", userId, customerId, ctx.at, tx);
  } else {
    // a name arriving for a customer created without one
    const name = tgCustomerName(party);
    if (name !== unnamedTgCustomer(userId)) {
      await tx.query(
        `UPDATE crm_customers SET data = jsonb_set(data, '{name}', to_jsonb($2::text)), updated_at = now() WHERE customer_id = $1 AND data->>'name' = $3`,
        [customerId, name, unnamedTgCustomer(userId)],
      );
    }
    // a customer first seen through a staff reply - or through a message their account sent by itself - has no
    // language then: their own first message names it - only while the language is still the default and no message
    // of theirs is logged yet (a staff reply and an automatic message pass no language; data.automatic ones don't count)
    if (language && language !== "en") {
      await tx.query(
        `UPDATE crm_customers SET data = jsonb_set(data, '{language}', to_jsonb($2::text)), updated_at = now()
          WHERE customer_id = $1 AND coalesce(data->>'language', 'en') = 'en'
            AND NOT EXISTS (SELECT 1 FROM crm_messages m WHERE m.customer_id = $1 AND m.direction = 'in' AND NOT (m.data @> '{"automatic": true}'::jsonb))`,
        [customerId, language],
      );
    }
    await messages.linkIdentity("tg_user_id", userId, customerId, ctx.at, tx);
  }
  await tg.repointTgUsername(customerId, party.username, ctx.at, tx);
  await tg.upsertTgContact(
    {
      customer_id: customerId,
      tg_user_id: userId,
      username: party.username ?? null,
      first_name: party.first_name ?? null,
      last_name: party.last_name ?? null,
      language_code: party.language_code ?? null,
      owner_user_id: ctx.ownerUserId ?? null,
    },
    tx,
  );
  return { customer_id: customerId, created };
}

/** Phone digits as a phone_e164 value ("+79001234567"); null unless 6-15 digits. */
export function phoneE164(phone: string | null | undefined): string | null {
  const d = (phone ?? "").replace(/\D/gu, "");
  return d.length >= 6 && d.length <= 15 ? `+${d}` : null;
}

/**
 * The customer shared their own contact card: the number becomes their phone_e164 identity, and every other customer
 * whose stored phone (or phone identity) has the same digits a merge candidate ("tg_contact_phone") for a person to
 * decide - never a link, never crm_customers.data.phone. Returns how many other customers have the number.
 */
export async function linkTgContactPhone(tx: Queryable, messages: MessageRepository, customerId: string, phone: string, at: string, evidence: string | null): Promise<number> {
  const value = phoneE164(phone);
  if (!value) return 0;
  const others = new Set<string>();
  const owner = await messages.linkIdentity("phone_e164", value, customerId, at, tx);
  if (owner !== customerId) others.add(owner);
  for (const id of await messages.customersByPhoneDigits(value.slice(1), tx)) if (id !== customerId) others.add(id);
  for (const other of [...others].sort()) await messages.addMergeCandidate(customerId, other, "tg_contact_phone", evidence, tx);
  return others.size;
}
