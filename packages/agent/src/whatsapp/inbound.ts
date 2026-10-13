/**
 * `crm wa-worker`, inbound part (whatsapp-design §7, impl-decisions R1, R7, R8). Sending stays off.
 *
 * Inbox rows written by the webhook are claimed under a lease and read field by field; each
 * messages[] / statuses[] / message_echoes[] / history element is parsed on its own (a malformed one
 * is counted and skipped) and applied in its own transaction:
 *
 * - user message (field "messages"): customer lookup / registration (./customers.ts), the message log
 *   row (idempotent by wamid), classification (rules + the newest learned model), the 24 h window
 *   (every live user message, F2), opt-out keywords and our opt-in / opt-out buttons as consent
 *   records, and the inquiry draft;
 * - status: once per (wamid, status) into crm_wa_status_events, then the outbound row moves forward by
 *   rank (failed never overrides delivered or read);
 * - echo (coexistence, staff wrote from the phone app): logged as direction "echo"; never the window;
 * - history (coexistence onboarding): logged with the original time, source "history", already
 *   handled; never the window, never an inquiry;
 * - smb_app_state_sync (coexistence): the Business app's contacts into crm_wa_address_book by number
 *   (digits), the newest change by Meta's timestamp wins, so deliveries out of order are harmless; the
 *   name stands in for a missing profile name when the number's customer is created, and names a
 *   customer still called "WhatsApp user". Names are never logged;
 * - account_update: the event name (only when it looks like one, A-Z 0-9 _) into
 *   crm_wa_onboarding_events, once per body; nothing else of the notice is kept.
 * With the account (option `account`, WA_WABA_ID + WA_PHONE_NUMBER_ID) entries of another WABA and
 * changes of another phone number are skipped (counted foreign_entries): bodies the webhook stored in
 * pending mode - Meta's dashboard samples with entry id "0" among them - are never applied. A partner
 * account_update that names our WABA in waba_info counts as ours (its entry id can be a business
 * portfolio id). Without the account nothing is filtered (local runs; the VM starts the worker only
 * once the ids exist).
 * Events older than 7 days + 1 hour (Meta's retry horizon) when the webhook stored them are recorded as
 * stale and not applied - except a consent withdrawal, which counts however late it comes; events more
 * than 5 minutes in the future are flagged. A message whose timestamp is no time is skipped as malformed.
 *
 * Inquiries (§7.4): a customer's live texts wait in a draft until 90 s pass without a new one, or
 * 10 min after the first. The joined text (original, CRM DB only) goes through the inquiry parser
 * (rules, or Claude on a redacted copy when enabled); a draft with an inquiry label - or with only
 * greetings / unknown texts - whose parse names vehicle constraints becomes an inquiry, written in one
 * transaction with its claim-check outbox message (crm.inquiry, inquiry_id only; PRD X1). Draft texts
 * sent before the customer withdrew all consent ("… Sorento", then STOP) are closed without an inquiry.
 *
 * Logs carry ids and counts only.
 */
import { WaAccountUpdateValue, WaContact, WaMessage, WaMetadata, WaStateSyncItem, WaStatus, WaWebhook, waTime, type Inquiry } from "@crm/contracts";
import type { ClassifyInput } from "../messages/classify.js";
import { attachmentType, logMessage, messageLanguage, MessageClassifier } from "../messages/log.js";
import type { ParseOptions } from "../parser/rules.js";
import { InquiryParser } from "../parser/index.js";
import type { Db } from "../storage/db.js";
import { MessageRepository, type MediaMeta, type StoredMessage } from "../storage/messages.js";
import { CrmRepository } from "../storage/repository.js";
import { META_ID_RE, WaOnboardingRepository } from "../storage/wa-onboarding.js";
import type { WaAccount } from "./config.js";
import { applyAddressBookChange, linkNewKey, resolveWaCustomer, waDigits, type WaParty } from "./customers.js";

export interface InquiryParserLike {
  parse(text: string, customerId: string, opts?: ParseOptions): Promise<Inquiry>;
}

export interface InboundOptions {
  /** Clock (tests use a fixed one). */
  now?: () => Date;
  parser?: InquiryParserLike;
  log?: (line: string) => void;
  debounceSeconds?: number;
  draftMaxSeconds?: number;
  /** Older events are recorded, not applied (Meta retries for 7 days). */
  staleSeconds?: number;
  futureSeconds?: number;
  batchSize?: number;
  leaseSeconds?: number;
  learnedThreshold?: number;
  /** The connected account: entries of any other are skipped. Unset or null: nothing is filtered. */
  account?: WaAccount | null;
}

export const DEBOUNCE_SECONDS = 90;
export const DRAFT_MAX_SECONDS = 600;
export const STALE_SECONDS = (7 * 24 + 1) * 3600;
export const FUTURE_SECONDS = 300;

export type InboundCounts = Record<
  | "messages"
  | "statuses"
  | "echoes"
  | "history"
  | "duplicates"
  | "stale"
  | "future"
  | "malformed"
  | "customers_created"
  | "identity_conflicts"
  | "consents"
  | "ignored_fields"
  | "errors"
  | "foreign_entries"
  | "account_updates"
  | "contacts_synced",
  number
>;

export interface RunReport extends InboundCounts {
  inbox_rows: number;
  failed_rows: number;
  parked_rows: number;
  inquiries: number;
  drafts_closed: number;
  model_version: number | null;
}

const zero = (): InboundCounts => ({
  messages: 0, statuses: 0, echoes: 0, history: 0, duplicates: 0, stale: 0, future: 0, malformed: 0,
  customers_created: 0, identity_conflicts: 0, consents: 0, ignored_fields: 0, errors: 0,
  foreign_entries: 0, account_updates: 0, contacts_synced: 0,
});

/** An account_update event name as Meta writes them (PARTNER_REMOVED, ACCOUNT_DELETED …); anything else is not kept. */
const EVENT_RE = /^[A-Z0-9_]{1,64}$/u;

interface Content {
  type: string;
  text: string | null;
  media: MediaMeta[] | null;
  data: Record<string, unknown>;
  classify: ClassifyInput | null;
  /** Our own opaque id of a tapped button (interactive reply or template quick reply). */
  payload: string | null;
  /** Text that may be part of an inquiry. */
  draftable: boolean;
  /** Needs no action from staff (reactions, system notices). */
  done: boolean;
}

const MEDIA_TYPES = ["image", "video", "audio", "document", "sticker"] as const;
type MediaType = (typeof MEDIA_TYPES)[number];

/** What the log keeps of a message: text or caption, media metadata, and the type's details (no bytes). */
export function contentOf(m: WaMessage): Content {
  const base: Content = { type: m.type, text: null, media: null, data: {}, classify: null, payload: null, draftable: false, done: false };
  if (m.errors?.length) base.data.errors = m.errors.map((e) => ({ code: e.code, title: e.title ?? null }));
  if (m.context?.forwarded) base.data.forwarded = true;
  if (m.type === "text" && m.text) {
    return { ...base, text: m.text.body, classify: { text: m.text.body }, draftable: !!m.text.body.trim() };
  }
  if ((MEDIA_TYPES as readonly string[]).includes(m.type)) {
    const media = m[m.type as MediaType];
    const caption = media?.caption?.trim() ? media.caption : null;
    return {
      ...base,
      text: caption,
      media: [{ kind: m.type, id: media?.id ?? null, mime_type: media?.mime_type ?? null, sha256: media?.sha256 ?? null, filename: media?.filename ?? null }],
      classify: { text: caption, attachments: [{ type: attachmentType(m.type), filename: media?.filename ?? null }] },
      draftable: !!caption,
    };
  }
  if (m.type === "interactive" && m.interactive) {
    const r = m.interactive.button_reply ?? m.interactive.list_reply;
    return { ...base, text: r?.title ?? null, payload: r?.id ?? null, data: { ...base.data, interactive: { type: m.interactive.type, id: r?.id ?? null } } };
  }
  if (m.type === "button" && m.button) {
    return { ...base, text: m.button.text ?? null, payload: m.button.payload ?? null, data: { ...base.data, button: { payload: m.button.payload ?? null } } };
  }
  if (m.type === "location" && m.location) return { ...base, data: { ...base.data, location: m.location } };
  if (m.type === "contacts" && m.contacts) {
    // third-party data: kept minimal and never turned into a customer
    const contacts = m.contacts.map((c) => ({ name: c.name?.formatted_name ?? null, phones: (c.phones ?? []).map((p) => p.wa_id ?? p.phone ?? null).filter(Boolean) }));
    return { ...base, data: { ...base.data, shared_contacts: contacts } };
  }
  if (m.type === "reaction" && m.reaction) return { ...base, data: { ...base.data, reaction: m.reaction }, done: true };
  if (m.type === "system" && m.system) return { ...base, text: m.system.body ?? null, data: { ...base.data, system: { type: m.system.type ?? null } }, done: true };
  return base;
}

/** Our button ids (opaque, no personal data) that change consent (whatsapp-design §7.3). */
export function consentFromPayload(payload: string | null): { purpose: "marketing" | "all"; status: "granted" | "revoked" } | null {
  if (!payload) return null;
  const p = payload.trim().toLowerCase();
  if (p === "optin_marketing_yes") return { purpose: "marketing", status: "granted" };
  if (p === "optout_marketing" || p.startsWith("optout_marketing:")) return { purpose: "marketing", status: "revoked" };
  if (p === "optout" || p.startsWith("optout:")) return { purpose: "all", status: "revoked" };
  return null;
}

const hasVehicleConstraints = (q: Inquiry): boolean =>
  q.makes.length > 0 || q.models.length > 0 || q.body_types.length > 0 || q.fuels.length > 0 || q.transmissions.length > 0 ||
  q.year_min !== null || q.year_max !== null || q.budget_min !== null || q.budget_max !== null || q.mileage_max !== null;

const isInquiryLabel = (l: string) => l.startsWith("inquiry.");
const isPlainOther = (l: string) => l === "other.unknown" || l === "other.greeting" || l === "other.thanks";

export class WhatsAppInbound {
  readonly messages: MessageRepository;
  readonly crm: CrmRepository;
  readonly onboarding: WaOnboardingRepository;
  readonly classifier: MessageClassifier;
  readonly account: WaAccount | null;
  private readonly now: () => Date;
  private readonly parser: InquiryParserLike;
  private readonly log: (line: string) => void;
  private readonly o: Required<Pick<InboundOptions, "debounceSeconds" | "draftMaxSeconds" | "staleSeconds" | "futureSeconds" | "batchSize" | "leaseSeconds">>;

  constructor(
    readonly db: Db,
    opts: InboundOptions = {},
  ) {
    this.messages = new MessageRepository(db);
    this.crm = new CrmRepository(db);
    this.onboarding = new WaOnboardingRepository(db);
    this.account = opts.account ?? null;
    this.classifier = new MessageClassifier(this.messages, opts.learnedThreshold);
    this.now = opts.now ?? (() => new Date());
    this.parser = opts.parser ?? new InquiryParser();
    this.log = opts.log ?? ((line: string) => console.log(line));
    this.o = {
      debounceSeconds: opts.debounceSeconds ?? DEBOUNCE_SECONDS,
      draftMaxSeconds: opts.draftMaxSeconds ?? DRAFT_MAX_SECONDS,
      staleSeconds: opts.staleSeconds ?? STALE_SECONDS,
      futureSeconds: opts.futureSeconds ?? FUTURE_SECONDS,
      batchSize: opts.batchSize ?? 20,
      leaseSeconds: opts.leaseSeconds ?? 300,
    };
  }

  /** Everything due now: inbox rows until none is left, then the drafts whose quiet period ended. */
  async runOnce(): Promise<RunReport> {
    const modelVersion = await this.classifier.load();
    if (this.classifier.modelError) this.log(`wa-worker model unreadable (${this.classifier.modelError}); rules only`);
    const report: RunReport = { ...zero(), inbox_rows: 0, failed_rows: 0, parked_rows: 0, inquiries: 0, drafts_closed: 0, model_version: modelVersion };
    for (;;) {
      const rows = await this.messages.claimInbox(this.o.batchSize, this.o.leaseSeconds);
      if (!rows.length) break;
      for (const row of rows) {
        report.inbox_rows += 1;
        try {
          const counts = await this.processRaw(row.raw, row.received_at);
          await this.messages.finishInbox(row.id, counts);
          for (const k of Object.keys(counts) as Array<keyof InboundCounts>) report[k] += counts[k];
          this.log(`wa-worker inbox=${row.id} ${fmt(counts)}`);
        } catch (err) {
          // the error class only: driver messages can quote values
          const { parked } = await this.messages.failInbox(row.id, (err as Error).name || "Error");
          report.failed_rows += 1;
          if (parked) report.parked_rows += 1;
          this.log(`wa-worker inbox=${row.id} failed attempt=${row.attempts} error=${(err as Error).name}${parked ? " parked" : ""}`);
        }
      }
    }
    const flushed = await this.flushDrafts();
    report.inquiries = flushed.inquiries;
    report.drafts_closed = flushed.closed;
    return report;
  }

  /**
   * Apply one webhook body; returns counts (also stored on the inbox row). Event ages are measured from
   * `receivedAt`, when the webhook stored the body (the worker's clock if that is earlier), so a body the
   * worker reaches late - after an outage, or a parked row retried - is judged as when it arrived.
   */
  async processRaw(raw: Buffer, receivedAt?: string): Promise<InboundCounts> {
    const counts = zero();
    const now = this.now().getTime();
    const got = receivedAt ? Date.parse(receivedAt) : Number.NaN;
    const ref = Number.isFinite(got) ? Math.min(got, now) : now;
    let body: unknown;
    try {
      body = JSON.parse(raw.toString("utf8"));
    } catch {
      counts.malformed += 1;
      return counts;
    }
    const env = WaWebhook.safeParse(body);
    if (!env.success) {
      counts.malformed += 1;
      return counts;
    }
    for (const entry of env.data.entry) {
      const changes = entry.changes ?? [];
      if (!changes.length && this.account && entry.id !== this.account.wabaId) counts.foreign_entries += 1;
      for (const change of changes) {
        const v = change.value;
        if (!this.isOurs(entry.id, change.field, v)) {
          counts.foreign_entries += 1;
          continue;
        }
        const meta = WaMetadata.safeParse(v["metadata"] ?? {});
        const metadata = meta.success ? meta.data : {};
        switch (change.field) {
          case "messages": {
            const contacts = each(v["contacts"], WaContact, counts);
            for (const m of each(v["messages"], WaMessage, counts)) await this.userMessage(m, contacts, ref, counts);
            for (const s of each(v["statuses"], WaStatus, counts)) await this.status(s, ref, counts);
            if (Array.isArray(v["errors"])) counts.errors += v["errors"].length;
            break;
          }
          case "smb_message_echoes":
            for (const m of each(v["message_echoes"], WaMessage, counts)) await this.echo(m, ref, counts);
            break;
          case "history":
            // read by hand down to the message, so one malformed message never drops its chunk (WaHistoryChunk documents the shape)
            for (const chunk of records(v["history"])) {
              if (Array.isArray(chunk["errors"])) counts.errors += chunk["errors"].length;
              for (const thread of records(chunk["threads"])) {
                const ids = { id: str(thread["id"]), user_id: str(thread["user_id"]) };
                for (const m of Array.isArray(thread["messages"]) ? thread["messages"] : []) await this.historyMessage(m, ids, metadata.display_phone_number ?? null, counts);
              }
            }
            break;
          case "user_id_update":
            await this.userIdUpdate(v, counts);
            break;
          case "smb_app_state_sync":
            for (const item of each(v["state_sync"], WaStateSyncItem, counts)) await this.stateSync(item, ref, counts);
            break;
          case "account_update":
            await this.accountUpdate(entry.id, v, ref, counts);
            break;
          default:
            counts.ignored_fields += 1;
        }
      }
    }
    return counts;
  }

  /**
   * Whether a change belongs to the connected account: its entry is our WABA (or, for an account_update,
   * waba_info names it) and its metadata.phone_number_id, when present, is our number. True without an account.
   */
  private isOurs(entryId: string, field: string, v: Record<string, unknown>): boolean {
    const a = this.account;
    if (!a) return true;
    const meta = v["metadata"] as { phone_number_id?: unknown } | undefined;
    if (meta && typeof meta === "object" && meta.phone_number_id !== undefined && meta.phone_number_id !== a.phoneNumberId) return false;
    if (entryId === a.wabaId) return true;
    if (field !== "account_update") return false;
    const info = v["waba_info"] as { waba_id?: unknown } | undefined;
    return !!info && typeof info === "object" && info.waba_id === a.wabaId;
  }

  /** Seconds between the event time and `ref` (when the body was received). */
  private ageSeconds(at: string, ref: number): number {
    return (ref - Date.parse(at)) / 1000;
  }

  /** The event time, or null (counted as malformed) when the timestamp is no time - one message, never its delivery. */
  private timeOf(ts: WaMessage["timestamp"], counts: InboundCounts): string | null {
    try {
      return waTime(ts);
    } catch {
      counts.malformed += 1;
      return null;
    }
  }

  private async userMessage(m: WaMessage, contacts: WaContact[], ref: number, counts: InboundCounts): Promise<void> {
    const at = this.timeOf(m.timestamp, counts);
    if (!at) return;
    const age = this.ageSeconds(at, ref);
    const stale = age > this.o.staleSeconds;
    const future = -age > this.o.futureSeconds;
    const contact =
      contacts.find((c) => (c.wa_id && c.wa_id === m.from) || (c.user_id && c.user_id === m.from_user_id)) ?? (contacts.length === 1 ? contacts[0] : undefined);
    const party: WaParty = {
      wa_id: contact?.wa_id ?? m.from ?? null,
      bsuid: contact?.user_id ?? m.from_user_id ?? null,
      parent_bsuid: contact?.parent_user_id ?? m.from_parent_user_id ?? null,
      username: contact?.username ?? contact?.profile?.username ?? null,
      profile_name: contact?.profile?.name ?? null,
    };
    const c = contentOf(m);
    await this.db.transaction(async (tx) => {
      const customer = await resolveWaCustomer(tx, this.crm, this.messages, party, { at, firstText: c.text, evidence: m.id, create: true });
      const classified = c.classify ? this.classifier.classify(c.classify) : null;
      const optOut = classified?.labels.some((h) => h.label === "other.opt_out") ?? false;
      const r = await logMessage(tx, this.messages, this.classifier, {
        message: {
          channel: "whatsapp",
          external_id: m.id,
          direction: "in",
          source: "live",
          customer_id: customer?.customer_id ?? null,
          type: c.type,
          sent_at: at,
          text: c.text,
          media: c.media,
          context_id: m.context?.id ?? null,
          lang: messageLanguage(c.text),
          state: stale || c.done ? "done" : "open",
          draft: !stale && !!customer && c.draftable && !optOut,
          data: { ...c.data, ...(stale ? { stale: true } : {}), ...(future ? { future: true } : {}), ...(customer?.created ? { new_customer: true } : {}) },
        },
        classify: c.classify,
        classified,
        // a withdrawal counts however late it comes (history keeps old opt-outs too)
        consents: true,
        recordedBy: "wa-worker",
      });
      if (!r.id) {
        counts.duplicates += 1;
        return;
      }
      counts.messages += 1;
      if (customer?.created) counts.customers_created += 1;
      if (customer?.conflict) counts.identity_conflicts += 1;
      counts.consents += r.revoked;
      // our buttons: a withdrawal always, a grant only while the event is fresh
      const consent = customer ? consentFromPayload(c.payload) : null;
      if (customer && consent && (consent.status === "revoked" || !stale)) {
        const added = await this.messages.addConsent(
          { customer_id: customer.customer_id, channel: "whatsapp", ...consent, method: "wa_button", evidence: r.id, recorded_by: "wa-worker", at },
          tx,
        );
        if (added) counts.consents += 1;
      }
      if (stale) {
        counts.stale += 1;
        return;
      }
      if (future) counts.future += 1;
      if (!customer) return;
      // any live user message opens or refreshes the window (a call does too, but the CRM does not see calls)
      if (c.type !== "system") {
        const now = this.now().toISOString();
        await this.messages.touchWindow(customer.customer_id, Date.parse(at) > Date.parse(now) ? now : at, party.profile_name ?? null, tx);
      }
      // number change / BSUID rotation: the new key joins the same customer (whatsapp-design flag 3)
      if (m.type === "system" && m.system) {
        const s = m.system;
        if (s.type === "user_changed_number" && (s.new_wa_id ?? s.wa_id)) await linkNewKey(tx, this.messages, customer.customer_id, "wa_id", (s.new_wa_id ?? s.wa_id)!, at, r.id);
        if (s.type === "user_changed_user_id" && (s.new_user_id ?? s.user_id)) await linkNewKey(tx, this.messages, customer.customer_id, "wa_bsuid", (s.new_user_id ?? s.user_id)!, at, r.id);
      }
    });
  }

  private async status(s: WaStatus, ref: number, counts: InboundCounts): Promise<void> {
    const at = this.timeOf(s.timestamp, counts);
    if (!at) return;
    const stale = this.ageSeconds(at, ref) > this.o.staleSeconds;
    // error codes and titles only: `message` and error_data.details can echo numbers; no recipient id
    const data = {
      ...(s.errors?.length ? { errors: s.errors.map((e) => ({ code: e.code, title: e.title ?? null })) } : {}),
      ...(s.pricing ? { pricing: s.pricing } : {}),
      ...(s.biz_opaque_callback_data ? { callback: s.biz_opaque_callback_data } : {}),
    };
    await this.db.transaction(async (tx) => {
      const added = await this.messages.addStatusEvent(s.id, s.status, at, stale, data, tx);
      if (!added) {
        counts.duplicates += 1;
        return;
      }
      counts.statuses += 1;
      if (stale) {
        counts.stale += 1;
        return;
      }
      await this.messages.applyStatus(s.id, s.status, at, tx);
    });
  }

  /** Staff wrote from the WhatsApp Business app (coexistence): logged, never the window. */
  private async echo(m: WaMessage, ref: number, counts: InboundCounts): Promise<void> {
    const at = this.timeOf(m.timestamp, counts);
    if (!at) return;
    const stale = this.ageSeconds(at, ref) > this.o.staleSeconds;
    const c = contentOf(m);
    await this.db.transaction(async (tx) => {
      const customer = await resolveWaCustomer(tx, this.crm, this.messages, { wa_id: m.to ?? null, bsuid: m.to_user_id ?? null }, { at, evidence: m.id, create: true });
      const r = await logMessage(tx, this.messages, this.classifier, {
        message: {
          channel: "whatsapp", external_id: m.id, direction: "echo", source: "live", customer_id: customer?.customer_id ?? null,
          type: c.type, sent_at: at, text: c.text, media: c.media, context_id: m.context?.id ?? null, lang: messageLanguage(c.text),
          state: "done", data: { ...c.data, ...(stale ? { stale: true } : {}), ...(customer?.created ? { new_customer: true } : {}) },
        },
        classify: null,
        consents: false,
        recordedBy: "wa-worker",
      });
      if (!r.id) counts.duplicates += 1;
      else {
        counts.echoes += 1;
        if (stale) counts.stale += 1;
        if (customer?.created) counts.customers_created += 1;
        if (customer?.conflict) counts.identity_conflicts += 1;
      }
    });
  }

  /** Coexistence history: original time, already handled; never the window, never an inquiry. */
  private async historyMessage(raw: unknown, thread: { id: string | null; user_id: string | null }, businessNumber: string | null, counts: InboundCounts): Promise<void> {
    const parsed = WaMessage.safeParse(raw);
    if (!parsed.success) {
      counts.malformed += 1;
      return;
    }
    const m = parsed.data;
    const at = this.timeOf(m.timestamp, counts);
    if (!at) return;
    const business = waDigits(businessNumber);
    const fromBusiness = !!business && waDigits(m.from) === business;
    const c = contentOf(m);
    const party: WaParty = {
      wa_id: thread.id ?? (fromBusiness ? m.to : m.from) ?? null,
      bsuid: thread.user_id ?? (fromBusiness ? m.to_user_id : m.from_user_id) ?? null,
    };
    await this.db.transaction(async (tx) => {
      const customer = await resolveWaCustomer(tx, this.crm, this.messages, party, { at, firstText: fromBusiness ? null : c.text, evidence: m.id, create: true });
      const r = await logMessage(tx, this.messages, this.classifier, {
        message: {
          channel: "whatsapp", external_id: m.id, direction: fromBusiness ? "echo" : "in", source: "history", customer_id: customer?.customer_id ?? null,
          type: c.type, sent_at: at, text: c.text, media: c.media, context_id: m.context?.id ?? null, lang: messageLanguage(c.text),
          state: "done", data: { ...c.data, ...(m.history_context?.status ? { history_status: m.history_context.status } : {}) },
        },
        classify: fromBusiness ? null : c.classify,
        // an opt-out in the past still counts: consent withdrawals are kept from history too
        consents: !fromBusiness,
        recordedBy: "wa-history",
      });
      if (!r.id) counts.duplicates += 1;
      else {
        counts.history += 1;
        counts.consents += r.revoked;
        if (customer?.created) counts.customers_created += 1;
        if (customer?.conflict) counts.identity_conflicts += 1;
      }
    });
  }

  /**
   * One contact of the Business app's address book (field smb_app_state_sync): "add" (also a change) or
   * "remove" by number, applied when Meta's timestamp is not older than the stored change. A time more
   * than `futureSeconds` ahead is taken as the receipt time, so a wrong clock cannot block later changes.
   */
  private async stateSync(item: WaStateSyncItem, ref: number, counts: InboundCounts): Promise<void> {
    if (item.type !== "contact" || (item.action !== "add" && item.action !== "remove")) {
      counts.ignored_fields += 1;
      return;
    }
    const digits = waDigits(item.contact?.phone_number);
    if (!digits || item.metadata?.timestamp === undefined) {
      counts.malformed += 1;
      return;
    }
    const at = this.timeOf(item.metadata.timestamp, counts);
    if (!at) return;
    const when = -this.ageSeconds(at, ref) > this.o.futureSeconds ? new Date(ref).toISOString() : at;
    const action = item.action;
    const r = await this.db.transaction((tx) =>
      applyAddressBookChange(tx, this.messages, { digits, action, full_name: item.contact?.full_name, first_name: item.contact?.first_name, at: when }),
    );
    if (r.applied) counts.contacts_synced += 1;
  }

  /**
   * An account notice (field "account_update"): the event name and the WABA (waba_info, else the entry id,
   * when they are Meta ids) as an onboarding event at the time the webhook stored it - once, however often
   * the body is processed. Ban, restriction and violation details and the business number are not kept.
   */
  private async accountUpdate(entryId: string, v: Record<string, unknown>, ref: number, counts: InboundCounts): Promise<void> {
    const parsed = WaAccountUpdateValue.safeParse(v);
    const value = parsed.success ? parsed.data : {};
    const event = value.event && EVENT_RE.test(value.event) ? value.event : null;
    // with the account, its own id (isOurs matched one of the two); without, waba_info first
    const ids = [value.waba_info?.waba_id, entryId].filter((id): id is string => !!id && META_ID_RE.test(id));
    const wabaId = this.account ? (ids.includes(this.account.wabaId) ? this.account.wabaId : null) : (ids[0] ?? null);
    const data = event ? { event } : {};
    const at = new Date(ref).toISOString();
    await this.db.transaction(async (tx) => {
      const { rows } = await tx.query(
        `SELECT 1 FROM crm_wa_onboarding_events
          WHERE kind = 'account_update' AND at = $1::timestamptz AND waba_id IS NOT DISTINCT FROM $2::text AND data = $3::jsonb LIMIT 1`,
        [at, wabaId, JSON.stringify(data)],
      );
      if (rows.length) {
        counts.duplicates += 1;
        return;
      }
      await this.onboarding.add({ kind: "account_update", at, waba_id: wabaId, data, actor: "meta:webhook" }, tx);
      counts.account_updates += 1;
      this.log(`wa-worker account_update event=${event ?? "unknown"}`);
    });
  }

  /**
   * BSUID rotation notice (field "user_id_update"). Meta's field names are not confirmed yet, so the
   * value is read leniently: objects with a previous id (previous_user_id / old_user_id), a new one
   * (new_user_id / user_id) and optionally wa_id; the new id joins the customer of the old one.
   */
  private async userIdUpdate(v: Record<string, unknown>, counts: InboundCounts): Promise<void> {
    const items: Array<Record<string, unknown>> = [v];
    for (const x of Object.values(v)) if (Array.isArray(x)) for (const y of x) if (y && typeof y === "object") items.push(y as Record<string, unknown>);
    const str = (o: Record<string, unknown>, ...keys: string[]) => {
      for (const k of keys) if (typeof o[k] === "string" && o[k]) return o[k] as string;
      return null;
    };
    for (const o of items) {
      const prev = str(o, "previous_user_id", "old_user_id");
      const next = str(o, "new_user_id", prev ? "user_id" : "");
      const wa = str(o, "wa_id");
      if (!next || (!prev && !wa)) continue;
      await this.db.transaction(async (tx) => {
        const owner = (prev ? await this.messages.findIdentity("wa_bsuid", prev, tx) : null) ?? (wa ? await this.messages.findIdentity("wa_id", waDigits(wa) ?? "", tx) : null);
        if (owner) await linkNewKey(tx, this.messages, owner, "wa_bsuid", next, this.now().toISOString(), null);
        else counts.ignored_fields += 1;
      });
    }
  }

  /**
   * Close the drafts whose quiet period ended: an inquiry (plus its outbox message, same transaction)
   * when the joined text asks for vehicles, otherwise the texts stay conversation items for sales.
   */
  async flushDrafts(): Promise<{ inquiries: number; closed: number }> {
    const now = this.now().getTime();
    let inquiries = 0;
    let closed = 0;
    for (const customerId of await this.messages.draftCustomers()) {
      const drafts = await this.db.transaction((tx) => this.messages.draftMessages(customerId, tx));
      // texts sent up to the customer's newest withdrawal of all consent are no request any more
      const revoked = await this.messages.revokedAllAt(customerId, "whatsapp");
      const withdrawn = revoked ? drafts.filter((m) => Date.parse(m.sent_at) <= Date.parse(revoked)).map((m) => m.message_id) : [];
      if (withdrawn.length) {
        await this.db.transaction((tx) => this.messages.closeDraft(withdrawn, null, tx));
        closed += 1;
        this.log(`wa-worker draft customer=${customerId} closed after opt-out messages=${withdrawn.length}`);
      }
      const rows = drafts.filter((m) => !withdrawn.includes(m.message_id));
      // an older group is always ready: the next group started more than `debounce` after its last text
      for (const group of groupDrafts(rows, this.o.debounceSeconds, this.o.draftMaxSeconds)) {
        const first = Date.parse(group[0]!.sent_at);
        const last = Date.parse(group.at(-1)!.sent_at);
        const ready = now - last >= this.o.debounceSeconds * 1000 || now - first >= this.o.draftMaxSeconds * 1000;
        if (!ready) continue;
        const labels = group.flatMap((m) => m.labels.map((h) => h.label));
        const asks = labels.some(isInquiryLabel) || labels.every(isPlainOther);
        // parsed outside the transaction (a Claude parser may be slow); the rows are re-checked inside
        let inquiry: Inquiry | null = null;
        if (asks) {
          let parsed: Inquiry;
          try {
            parsed = await this.parser.parse(group.map((m) => m.text ?? "").join("\n"), customerId, { now: group.at(-1)!.sent_at, overrides: { source: "whatsapp" } });
          } catch (err) {
            // the draft stays and is tried again on the next pass
            this.log(`wa-worker draft customer=${customerId} parse failed error=${(err as Error).name}`);
            continue;
          }
          if (hasVehicleConstraints(parsed)) inquiry = { ...parsed, source: "whatsapp", status: "new" };
        }
        const ids = group.map((m) => m.message_id);
        const wrote = await this.db.transaction(async (tx) => {
          const still = new Set((await this.messages.draftMessages(customerId, tx)).map((m) => m.message_id));
          if (!ids.every((id) => still.has(id))) return false;
          if (inquiry) {
            await this.crm.upsertInquiry(inquiry, tx);
            await this.crm.enqueue({ message_id: inquiry.inquiry_id, exchange: "crm.inquiry", routing_key: "inquiry.whatsapp", payload: { inquiry_id: inquiry.inquiry_id } }, tx);
          }
          await this.messages.closeDraft(ids, inquiry?.inquiry_id ?? null, tx);
          return true;
        });
        if (!wrote) continue;
        closed += 1;
        if (inquiry) {
          inquiries += 1;
          this.log(`wa-worker inquiry=${inquiry.inquiry_id} customer=${customerId} messages=${ids.length}`);
        }
      }
    }
    return { inquiries, closed };
  }
}

/** Split a customer's draft texts: a new group after a gap longer than `debounce`, or when the group is `max` old. */
export function groupDrafts(rows: readonly StoredMessage[], debounceSeconds: number, maxSeconds: number): StoredMessage[][] {
  const groups: StoredMessage[][] = [];
  for (const m of rows) {
    const g = groups.at(-1);
    const t = Date.parse(m.sent_at);
    if (g && t - Date.parse(g.at(-1)!.sent_at) <= debounceSeconds * 1000 && t - Date.parse(g[0]!.sent_at) <= maxSeconds * 1000) g.push(m);
    else groups.push([m]);
  }
  return groups;
}

/** Elements of a raw array that parse; the others are counted as malformed. */
function each<T>(value: unknown, schema: { safeParse(x: unknown): { success: true; data: T } | { success: false } }, counts: InboundCounts): T[] {
  if (!Array.isArray(value)) return [];
  const out: T[] = [];
  for (const x of value) {
    const r = schema.safeParse(x);
    if (r.success) out.push(r.data);
    else counts.malformed += 1;
  }
  return out;
}

const records = (v: unknown): Array<Record<string, unknown>> =>
  Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x)) : [];
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

const fmt = (counts: Record<string, number>): string =>
  Object.entries(counts)
    .filter(([, n]) => n)
    .map(([k, n]) => `${k}=${n}`)
    .join(" ") || "empty";

/** Run the worker until stopped: one pass every `intervalSeconds`. */
export async function runWorkerLoop(inbound: WhatsAppInbound, opts: { intervalSeconds: number; retentionDays: number; signal: AbortSignal; log?: (line: string) => void }): Promise<void> {
  const log = opts.log ?? ((line: string) => console.log(line));
  let lastPurge = 0;
  while (!opts.signal.aborted) {
    const r = await inbound.runOnce();
    if (r.inbox_rows || r.inquiries) log(`wa-worker pass rows=${r.inbox_rows} messages=${r.messages} statuses=${r.statuses} inquiries=${r.inquiries} failed=${r.failed_rows}`);
    if (Date.now() - lastPurge > 3600_000) {
      const purged = await inbound.messages.purgeInbox(opts.retentionDays);
      if (purged) log(`wa-worker purged inbox rows=${purged}`);
      // parked rows are never processed; past the retention they go too, with a line for a person to follow up
      const expired = await inbound.messages.expireParkedInbox(opts.retentionDays);
      if (expired) log(`wa-worker expired parked inbox rows=${expired} (never processed)`);
      // removed contacts: the nameless markers that kept late, older "add" deliveries out
      const markers = await inbound.messages.purgeAddressBookMarkers(opts.retentionDays);
      if (markers) log(`wa-worker purged removed contacts=${markers}`);
      lastPurge = Date.now();
    }
    await new Promise<void>((resolve) => {
      const t = setTimeout(resolve, opts.intervalSeconds * 1000);
      opts.signal.addEventListener("abort", () => (clearTimeout(t), resolve()), { once: true });
    });
  }
}
