/**
 * `crm messages import-export`: a WhatsApp "Export chat" text file into the message log
 * (impl-decisions R8, user decision 3). One file is one chat with one customer; `--me` (the G9
 * display name in the chat) decides direction - the customer's lines are "in", G9's are "echo"
 * (written on the phone app, not sent by the CRM). The customer comes from --customer-id, or from
 * the number in --customer-phone or in the participant's name (an unsaved contact), and is created
 * or linked like a WhatsApp sender (./customers.ts).
 *
 * Imported history is logged with its original timestamps as already handled (state done). It never
 * creates inquiries, never runs METHOD 3 and never moves the 24 h window; an opt-out keyword in it is
 * still recorded as a consent withdrawal. Re-importing the same or an overlapping export adds
 * nothing twice: a line's id is a hash of the customer, time, direction, content and its occurrence.
 */
import { createHash } from "node:crypto";
import { logMessage, messageLanguage, attachmentType, MessageClassifier } from "../messages/log.js";
import type { Db } from "../storage/db.js";
import { MessageRepository, type MediaMeta } from "../storage/messages.js";
import { CrmRepository } from "../storage/repository.js";
import { parseChatExport, type ChatExportWarningCode } from "./chat-export.js";
import { resolveWaCustomer, UNNAMED_CUSTOMER, waDigits } from "./customers.js";

export class ImportError extends Error {
  override name = "ImportError";
  constructor(
    readonly code: "ME_NOT_SET" | "ME_NOT_FOUND" | "GROUP_CHAT" | "NO_MESSAGES" | "NO_CUSTOMER_NUMBER" | "UNKNOWN_CUSTOMER",
    message: string,
  ) {
    super(message);
  }
}

export interface ImportOptions {
  /** The G9 display name in this chat (--me). */
  me: string;
  customerPhone?: string | null;
  customerId?: string | null;
  /** UTC offset of the exporting phone (default +09:00). */
  utcOffset?: string;
  classifier?: MessageClassifier;
}

export interface ChatImportReport {
  customer_id: string;
  customer_created: boolean;
  lines: number;
  inserted: number;
  duplicates: number;
  inbound: number;
  outbound: number;
  skipped_system: number;
  skipped_deleted: number;
  consents: number;
  /** Parser warning codes (never text). */
  warnings: ChatExportWarningCode[];
}

const CHUNK = 200;

export async function importChatExport(db: Db, file: string, opts: ImportOptions): Promise<ChatImportReport> {
  const chat = parseChatExport(file, { me: opts.me, ...(opts.utcOffset ? { utcOffset: opts.utcOffset } : {}) });
  const codes = chat.warnings.map((w) => w.code);
  if (codes.includes("ME_NOT_SET")) throw new ImportError("ME_NOT_SET", "--me is required: the G9 display name in the chat");
  if (codes.includes("ME_NOT_FOUND")) throw new ImportError("ME_NOT_FOUND", "--me matches no participant of this chat");
  if (codes.includes("GROUP_CHAT")) throw new ImportError("GROUP_CHAT", "a group chat has more than one customer; export one-to-one chats");
  if (codes.includes("NO_MESSAGES")) throw new ImportError("NO_MESSAGES", "no messages found (not a WhatsApp chat export?)");

  const repo = new MessageRepository(db);
  const crm = new CrmRepository(db);
  const classifier = opts.classifier ?? new MessageClassifier(repo);
  if (!opts.classifier) await classifier.load();

  const firstText = chat.messages.find((m) => m.direction === "in" && m.text)?.text ?? null;
  const firstAt = chat.messages[0]!.sent_at;
  let customerId: string;
  let created = false;
  if (opts.customerId) {
    if (!(await crm.getCustomer(opts.customerId))) throw new ImportError("UNKNOWN_CUSTOMER", "--customer-id names no customer");
    customerId = opts.customerId;
  } else {
    const waId = waDigits(opts.customerPhone ?? chat.customer?.phone ?? null);
    if (!waId) throw new ImportError("NO_CUSTOMER_NUMBER", "the customer's number is unknown: pass --customer-phone (or --customer-id)");
    const named = chat.customer && !chat.customer.phone ? chat.customer.name : null;
    const r = await db.transaction((tx) =>
      resolveWaCustomer(tx, crm, repo, { wa_id: waId, bsuid: null, profile_name: named ?? UNNAMED_CUSTOMER }, { at: new Date(firstAt).toISOString(), firstText, evidence: null, create: true }),
    );
    customerId = r!.customer_id;
    created = r!.created;
  }

  const report: ChatImportReport = {
    customer_id: customerId, customer_created: created, lines: chat.messages.length, inserted: 0, duplicates: 0, inbound: 0, outbound: 0,
    skipped_system: 0, skipped_deleted: 0, consents: 0, warnings: codes,
  };
  const seen = new Map<string, number>();
  const rows = chat.messages.filter((m) => {
    if (m.system) report.skipped_system += 1;
    else if (m.deleted) report.skipped_deleted += 1;
    return !m.system && !m.deleted && m.direction;
  });
  for (let i = 0; i < rows.length; i += CHUNK) {
    await db.transaction(async (tx) => {
      for (const m of rows.slice(i, i + CHUNK)) {
        const direction = m.direction === "in" ? "in" : "echo";
        const sentAt = new Date(m.sent_at).toISOString();
        const content = `${customerId}|${sentAt}|${direction}|${m.media?.kind ?? ""}|${m.media?.filename ?? ""}|${m.text}`;
        const occurrence = (seen.get(content) ?? 0) + 1;
        seen.set(content, occurrence);
        const externalId = "export:" + createHash("sha256").update(`${content}|${occurrence}`).digest("hex").slice(0, 40);
        const media: MediaMeta[] | null = m.media ? [{ kind: m.media.kind, filename: m.media.filename, omitted: m.media.omitted }] : null;
        const text = m.text.trim() ? m.text : null;
        const r = await logMessage(tx, repo, classifier, {
          message: {
            channel: "whatsapp", external_id: externalId, direction, source: "import", customer_id: customerId,
            type: m.media ? m.media.kind : "text", sent_at: sentAt, text, media, lang: messageLanguage(text), state: "done",
            data: { ...(m.edited ? { edited: true } : {}) },
          },
          classify: direction === "in" ? { text, attachments: m.media ? [{ type: attachmentType(m.media.kind), filename: m.media.filename }] : [] } : null,
          consents: direction === "in",
          recordedBy: "chat-import",
        });
        if (!r.id) {
          report.duplicates += 1;
          continue;
        }
        report.inserted += 1;
        report.consents += r.revoked;
        if (direction === "in") report.inbound += 1;
        else report.outbound += 1;
      }
    });
  }
  return report;
}
