/**
 * Inquiry drafts, per message channel (whatsapp-design §7.4; kit 0.9.0 docs/TELEGRAM_CHANNEL_REVIEW.md §5). Shared by
 * the WhatsApp worker (channel "whatsapp", log prefix wa-worker) and the Telegram worker ("telegram", tg-worker); each
 * flushes its own channel only, so a customer who writes on both gets one inquiry per channel.
 *
 * A customer's live texts wait in a draft until 90 s pass without a new one, or 10 min after the first. The joined text
 * (original, CRM DB only) goes through the inquiry parser (rules, or Claude on a redacted copy when enabled - the
 * customer's names, from messages/aliases.ts, are passed so that copy has them masked too, the words of a name that
 * name a car excepted: privacy.ts maskNameWords); a draft
 * with an inquiry label - or with only greetings / unknown texts - whose parse names vehicle constraints becomes an
 * inquiry (source = the channel), written in one transaction with its claim-check outbox message (exchange crm.inquiry,
 * routing key inquiry.<channel>, inquiry_id only; PRD X1). Draft texts sent before the customer withdrew all consent on
 * the channel ("… Sorento", then STOP) are closed without an inquiry. Other drafts stay conversation items for sales.
 *
 * Logs carry ids and counts only.
 */
import type { Inquiry } from "@crm/contracts";
import type { ParseOptions } from "../parser/rules.js";
import type { Db } from "../storage/db.js";
import type { MessageRepository, StoredMessage } from "../storage/messages.js";
import type { CrmRepository } from "../storage/repository.js";
import { customerAliases } from "./aliases.js";

export interface InquiryParserLike {
  parse(text: string, customerId: string, opts?: ParseOptions): Promise<Inquiry>;
}

export const DEBOUNCE_SECONDS = 90;
export const DRAFT_MAX_SECONDS = 600;

/** A channel name as it goes into the outbox routing key ("inquiry.whatsapp", "inquiry.telegram"). */
const CHANNEL_RE = /^[a-z][a-z0-9_]{0,31}$/u;

export interface DraftFlusherOptions {
  db: Db;
  messages: MessageRepository;
  crm: CrmRepository;
  parser: InquiryParserLike;
  log: (line: string) => void;
  /** Clock (tests use a fixed one). */
  now: () => Date;
  debounceSeconds?: number;
  draftMaxSeconds?: number;
  /** The message channel whose drafts are closed; also the inquiry source, the consent channel and the routing key's tail. */
  channel: string;
  /** Log prefix ("wa-worker", "tg-worker"). */
  logPrefix: string;
}

export const hasVehicleConstraints = (q: Inquiry): boolean =>
  q.makes.length > 0 || q.models.length > 0 || q.body_types.length > 0 || q.fuels.length > 0 || q.transmissions.length > 0 ||
  q.year_min !== null || q.year_max !== null || q.budget_min !== null || q.budget_max !== null || q.mileage_max !== null;

const isInquiryLabel = (l: string) => l.startsWith("inquiry.");
const isPlainOther = (l: string) => l === "other.unknown" || l === "other.greeting" || l === "other.thanks";

export class DraftFlusher {
  readonly channel: string;
  private readonly debounceSeconds: number;
  private readonly draftMaxSeconds: number;

  constructor(private readonly o: DraftFlusherOptions) {
    if (!CHANNEL_RE.test(o.channel)) throw new RangeError("draft channel must be lower-case letters, digits or _");
    this.channel = o.channel;
    this.debounceSeconds = o.debounceSeconds ?? DEBOUNCE_SECONDS;
    this.draftMaxSeconds = o.draftMaxSeconds ?? DRAFT_MAX_SECONDS;
  }

  /**
   * Close the drafts of this channel whose quiet period ended: an inquiry (plus its outbox message, same transaction)
   * when the joined text asks for vehicles, otherwise the texts stay conversation items for sales.
   */
  async flush(): Promise<{ inquiries: number; closed: number }> {
    const { db, messages, crm, parser, log, logPrefix } = this.o;
    const channel = this.channel;
    const now = this.o.now().getTime();
    let inquiries = 0;
    let closed = 0;
    for (const customerId of await messages.draftCustomers(channel)) {
      const drafts = await db.transaction((tx) => messages.draftMessages(customerId, channel, tx));
      // texts sent up to the customer's newest withdrawal of all consent on this channel are no request any more
      const revoked = await messages.revokedAllAt(customerId, channel);
      const withdrawn = revoked ? drafts.filter((m) => Date.parse(m.sent_at) <= Date.parse(revoked)).map((m) => m.message_id) : [];
      if (withdrawn.length) {
        await db.transaction((tx) => messages.closeDraft(withdrawn, null, tx));
        closed += 1;
        log(`${logPrefix} draft customer=${customerId} closed after opt-out messages=${withdrawn.length}`);
      }
      const rows = drafts.filter((m) => !withdrawn.includes(m.message_id));
      // the customer's names (stored, WhatsApp profile, Telegram names and username), looked up once when a parse needs them
      let names: string[] | null = null;
      // an older group is always ready: the next group started more than `debounce` after its last text
      for (const group of groupDrafts(rows, this.debounceSeconds, this.draftMaxSeconds)) {
        const first = Date.parse(group[0]!.sent_at);
        const last = Date.parse(group.at(-1)!.sent_at);
        const ready = now - last >= this.debounceSeconds * 1000 || now - first >= this.draftMaxSeconds * 1000;
        if (!ready) continue;
        const labels = group.flatMap((m) => m.labels.map((h) => h.label));
        const asks = labels.some(isInquiryLabel) || labels.every(isPlainOther);
        // parsed outside the transaction (a Claude parser may be slow); the rows are re-checked inside
        let inquiry: Inquiry | null = null;
        if (asks) {
          let parsed: Inquiry;
          try {
            names ??= (await customerAliases(db, [customerId])).get(customerId) ?? [];
            parsed = await parser.parse(group.map((m) => m.text ?? "").join("\n"), customerId, { now: group.at(-1)!.sent_at, overrides: { source: channel }, names });
          } catch (err) {
            // the draft stays and is tried again on the next pass
            log(`${logPrefix} draft customer=${customerId} parse failed error=${(err as Error).name}`);
            continue;
          }
          if (hasVehicleConstraints(parsed)) inquiry = { ...parsed, source: channel, status: "new" };
        }
        const ids = group.map((m) => m.message_id);
        const wrote = await db.transaction(async (tx) => {
          const still = new Set((await messages.draftMessages(customerId, channel, tx)).map((m) => m.message_id));
          if (!ids.every((id) => still.has(id))) return false;
          if (inquiry) {
            await crm.upsertInquiry(inquiry, tx);
            await crm.enqueue({ message_id: inquiry.inquiry_id, exchange: "crm.inquiry", routing_key: `inquiry.${channel}`, payload: { inquiry_id: inquiry.inquiry_id } }, tx);
          }
          await messages.closeDraft(ids, inquiry?.inquiry_id ?? null, tx);
          return true;
        });
        if (!wrote) continue;
        closed += 1;
        if (inquiry) {
          inquiries += 1;
          log(`${logPrefix} inquiry=${inquiry.inquiry_id} customer=${customerId} messages=${ids.length}`);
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
