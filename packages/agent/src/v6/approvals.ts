/**
 * Dispatch approval (PRD Q24): METHOD 3 plans wait until a person approves them in the CRM.
 * Approval enqueues the claim-check outbox message (dispatch_id only) in the same transaction;
 * after that the auction-lot information and photos may go out through the channel adapter.
 * Rejection enqueues nothing. Used by the agent and by the admin screen's approval queue.
 */
import { CrmRepository, type DispatchRow } from "../storage/repository.js";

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
    await this.repo.decideDispatch(dispatchId, "approved", { ...decider(who), at: this.now() }, { message_id: dispatchId, exchange: "crm.dispatch", routing_key: `dispatch.${channel}`, payload: { dispatch_id: dispatchId } });
  }

  async reject(dispatchId: string, who: Decider): Promise<void> {
    await this.repo.decideDispatch(dispatchId, "rejected", { ...decider(who), at: this.now() });
  }
}
