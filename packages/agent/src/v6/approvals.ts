/**
 * Dispatch approval (PRD Q24): METHOD 3 plans wait until a person approves them in the CRM.
 * Approval enqueues the claim-check outbox message (dispatch_id only) in the same transaction;
 * after that the auction-lot information and photos may go out through the channel adapter.
 * Rejection enqueues nothing. Used by the agent and by the admin screen's approval queue. A plan whose
 * recipient withdrew consent after it was made (crm_consents, targeting.ts consentBlocks) cannot be approved.
 */
import { CrmRepository, type DispatchRow } from "../storage/repository.js";
import { consentBlocks } from "./targeting.js";

/** The recipient withdrew consent since the plan was made: reject it instead. */
export class ConsentWithdrawnError extends Error {
  override name = "ConsentWithdrawnError";
}

export interface Decider {
  by: string;
  note?: string | null;
}

/** A named person (1-80 characters) and an optional note (≤ 200). */
function decider(who: Decider): { by: string; note: string | null } {
  const by = who.by.trim();
  if (!by || by.length > 80) throw new RangeError("an approver name (1-80 characters) is required");
  return { by, note: who.note?.trim().slice(0, 200) || null };
}

export class DispatchApprovals {
  constructor(
    readonly repo: CrmRepository,
    private readonly now: () => string = () => new Date().toISOString(),
  ) {}

  /** Plans waiting for a decision, oldest first. */
  pending(): Promise<DispatchRow[]> {
    return this.repo.listDispatches("pending_approval");
  }

  async approve(dispatchId: string, who: Decider): Promise<void> {
    const row = (await this.repo.listDispatches()).find((d) => d.dispatch_id === dispatchId);
    const channel = typeof row?.channel === "string" ? row.channel : "unknown";
    const inquiry = typeof row?.inquiry_id === "string" ? await this.repo.getInquiry(row.inquiry_id) : null;
    if (row?.status === "pending_approval" && inquiry) {
      const withdrawals = await this.repo.consentWithdrawals();
      const recipients = Array.isArray(row.recipient_ids) ? row.recipient_ids.map(String) : [];
      if (recipients.some((id) => consentBlocks(withdrawals.get(id), id, inquiry))) {
        throw new ConsentWithdrawnError("받는 사람이 수신을 거부했습니다 — 승인할 수 없습니다. 반려하세요");
      }
    }
    await this.repo.decideDispatch(dispatchId, "approved", { ...decider(who), at: this.now() }, { message_id: dispatchId, exchange: "crm.dispatch", routing_key: `dispatch.${channel}`, payload: { dispatch_id: dispatchId } });
  }

  async reject(dispatchId: string, who: Decider): Promise<void> {
    await this.repo.decideDispatch(dispatchId, "rejected", { ...decider(who), at: this.now() });
  }
}
