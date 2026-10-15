/**
 * Dispatch approval (PRD Q24): METHOD 3 plans wait until a person approves them in the CRM.
 * Approval enqueues the claim-check outbox message (dispatch_id only) in the same transaction;
 * after that the auction-lot information and photos may go out through the channel adapter.
 * Rejection enqueues nothing. Used by the agent and by the admin screen's approval queue. A plan whose
 * recipient withdrew consent after it was made (crm_consents, targeting.ts consentBlocks) cannot be approved; the same
 * holds for a message drafted on the Apps Script screen (kind draft, cloud/bridge.ts).
 *
 * Telegram (kit 0.10.0, PRD Q92 · Q95): approved Telegram messages are sent from the company account by the tg-user
 * service (MTProto) - only while TG_SEND_ENABLED is true on the VM. Then approving a Telegram dispatch also puts it in
 * the send queue (send_state queued, next_send_at = the approval time) in the same transaction; while it is false the
 * approval is refused (SendUnavailableError) and the dispatch waits, or is rejected.
 */
import { CrmRepository, DispatchStateError, type DispatchRow, type OutboxMessage } from "../storage/repository.js";
import { tgSendEnabledFromEnv } from "../telegram/config.js";
import { consentBlocks } from "./targeting.js";

/** Why a Telegram draft or approval is refused while TG_SEND_ENABLED is false (the screens show it as is). */
export const TG_SEND_REFUSED = "Telegram 발송이 꺼져 있습니다 — VM 에서 sudo g9crm tg send on";

/**
 * TG_SEND_ENABLED: true | 1 = approved Telegram messages are sent from the company account (`sudo g9crm tg send on`);
 * false | 0 | unset = not. Anything else stops the command (ConfigError, the variable's name only). One parser for
 * every command: the tg-user sender, the worker and the screens read the same value the same way.
 */
export const telegramSendFromEnv: (env: Readonly<Record<string, string | undefined>>) => boolean = tgSendEnabledFromEnv;

/** The recipient withdrew consent since the plan was made: reject it instead. */
export class ConsentWithdrawnError extends Error {
  override name = "ConsentWithdrawnError";
}

/** The dispatch's channel cannot send on this VM (Telegram while TG_SEND_ENABLED is false): reject it, or turn sending on. */
export class SendUnavailableError extends Error {
  override name = "SendUnavailableError";
}

export interface Decider {
  by: string;
  note?: string | null;
}

export interface DispatchApprovalOptions {
  /** TG_SEND_ENABLED: Telegram dispatches may be approved (and are queued for the tg-user sender). Default false. */
  telegramSend?: boolean;
}

/** A named person (1-80 characters) and an optional note (≤ 200). */
function decider(who: Decider): { by: string; note: string | null } {
  const by = who.by.trim();
  if (!by || by.length > 80) throw new RangeError("an approver name (1-80 characters) is required");
  return { by, note: who.note?.trim().slice(0, 200) || null };
}

const isTelegram = (row: DispatchRow | undefined): boolean => typeof row?.channel === "string" && row.channel.trim().toLowerCase() === "telegram";

export class DispatchApprovals {
  /** Telegram dispatches can be approved and sent on this VM (TG_SEND_ENABLED). */
  readonly telegramSend: boolean;

  constructor(
    readonly repo: CrmRepository,
    private readonly now: () => string = () => new Date().toISOString(),
    opts: DispatchApprovalOptions = {},
  ) {
    this.telegramSend = opts.telegramSend === true;
  }

  /** Plans waiting for a decision, oldest first. */
  pending(): Promise<DispatchRow[]> {
    return this.repo.listDispatches("pending_approval");
  }

  async approve(dispatchId: string, who: Decider): Promise<void> {
    const row = (await this.repo.listDispatches()).find((d) => d.dispatch_id === dispatchId);
    const channel = typeof row?.channel === "string" ? row.channel : "unknown";
    // a Telegram dispatch approved while sending is off would wait for a sender that does not run
    if (row?.status === "pending_approval" && isTelegram(row) && !this.telegramSend) throw new SendUnavailableError(TG_SEND_REFUSED);
    const stored = typeof row?.inquiry_id === "string" ? await this.repo.getInquiry(row.inquiry_id) : null;
    // a message drafted on the screen (kind draft) has no inquiry: an opt-out after it was written blocks it the same way
    const firstRecipient = Array.isArray(row?.recipient_ids) ? row.recipient_ids.map(String)[0] : undefined;
    const inquiry = stored ?? (row?.kind === "draft" && firstRecipient && typeof row.created_at === "string" ? { customer_id: firstRecipient, created_at: row.created_at } : null);
    if (row?.status === "pending_approval" && inquiry) {
      const withdrawals = await this.repo.consentWithdrawals();
      const recipients = Array.isArray(row.recipient_ids) ? row.recipient_ids.map(String) : [];
      if (recipients.some((id) => consentBlocks(withdrawals.get(id), id, inquiry))) {
        throw new ConsentWithdrawnError("받는 사람이 수신을 거부했습니다 — 승인할 수 없습니다. 반려하세요");
      }
    }
    const decision = { ...decider(who), at: this.now() };
    const message: OutboxMessage = { message_id: dispatchId, exchange: "crm.dispatch", routing_key: `dispatch.${channel}`, payload: { dispatch_id: dispatchId } };
    if (row?.status === "pending_approval" && isTelegram(row)) return this.approveTelegram(dispatchId, decision, message);
    await this.repo.decideDispatch(dispatchId, "approved", decision, message);
  }

  async reject(dispatchId: string, who: Decider): Promise<void> {
    await this.repo.decideDispatch(dispatchId, "rejected", { ...decider(who), at: this.now() });
  }

  /**
   * The approval of a Telegram dispatch (sending on): what CrmRepository.decideDispatch does - the row locked, still
   * pending, approved, its outbox message enqueued - and, in the same transaction, the send queue: send_state queued,
   * next_send_at = the approval time (the tg-user sender picks it up on its next pass).
   */
  private async approveTelegram(id: string, who: { by: string; note: string | null; at: string }, message: OutboxMessage): Promise<void> {
    await this.repo.db.transaction(async (tx) => {
      const { rows } = await tx.query<{ status: string }>("SELECT status FROM crm_dispatches WHERE dispatch_id = $1 FOR UPDATE", [id]);
      if (!rows[0]) throw new DispatchStateError(`dispatch ${id} not found`);
      if (rows[0].status !== "pending_approval") throw new DispatchStateError(`dispatch ${id} is already ${rows[0].status}`);
      await tx.query(
        `UPDATE crm_dispatches SET status = 'approved', decided_by = $2, decided_at = $3, decision_note = $4,
                send_state = 'queued', next_send_at = $3, send_error = NULL WHERE dispatch_id = $1`,
        [id, who.by, who.at, who.note],
      );
      await this.repo.enqueue(message, tx);
    });
  }
}
