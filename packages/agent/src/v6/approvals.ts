/**
 * Dispatch approval (PRD Q24): METHOD 3 plans wait until a person approves them in the CRM.
 * Approval enqueues the claim-check outbox message (dispatch_id only) in the same transaction;
 * after that the auction-lot information and photos may go out through the channel adapter.
 * Rejection enqueues nothing. Used by the agent and by the admin screen's approval queue. A plan whose
 * recipient withdrew consent after it was made (crm_consents, targeting.ts consentBlocks) cannot be approved; the same
 * holds for a message drafted on the Apps Script screen (kind draft, cloud/bridge.ts).
 * Any other dispatch without an inquiry (a web release hand-off, web/handoff.ts) is checked on its own channel: the
 * recipient's newest marketing / all consent record must not be a withdrawal, and for a web release (an ad nobody
 * asked for) it must be a grant with no marketing / all withdrawal on any channel at or after it (PRD §3 D23).
 * A plan that carries a KOLON lot cannot be approved: KOLON photos and listings never go out (PRD §3 D24; METHOD 3 no
 * longer puts them in a plan, this stops plans stored before that).
 */
import { CrmRepository, type DispatchRow } from "../storage/repository.js";
import { isKolonLot } from "./lots.js";
import { consentBlocks } from "./targeting.js";

/** data.source of the dispatches the web release hand-off plans (web/handoff.ts). */
export const WEB_RELEASE_SOURCE = "web-release";

/** The recipient withdrew consent since the plan was made: reject it instead. */
export class ConsentWithdrawnError extends Error {
  override name = "ConsentWithdrawnError";
}

/**
 * The plan carries a KOLON lot: reject it instead. A ConsentWithdrawnError for its callers (the admin screen, the
 * Apps Script bridge and the web hand-off show or act on it the same way: no approval, a reason in Korean).
 */
export class KolonLotError extends ConsentWithdrawnError {
  override name = "KolonLotError";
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
    const row = await this.repo.getDispatch(dispatchId);
    const channel = typeof row?.channel === "string" ? row.channel : "unknown";
    const stored = typeof row?.inquiry_id === "string" ? await this.repo.getInquiry(row.inquiry_id) : null;
    const recipients = Array.isArray(row?.recipient_ids) ? row.recipient_ids.map(String) : [];
    // a message drafted on the screen (kind draft) has no inquiry: an opt-out after it was written blocks it the same way
    const firstRecipient = recipients[0];
    const inquiry = stored ?? (row?.kind === "draft" && firstRecipient && typeof row.created_at === "string" ? { customer_id: firstRecipient, created_at: row.created_at } : null);
    if (row?.status === "pending_approval" && Array.isArray(row.lot_keys) && row.lot_keys.some((k) => isKolonLot(String(k)))) {
      throw new KolonLotError("KOLON 출품이 든 발송입니다 — KOLON 사진 · 출품 정보는 밖으로 내보내지 않습니다(약관 제14조). 승인할 수 없습니다. 반려하세요");
    }
    if (row?.status === "pending_approval" && inquiry) {
      const withdrawals = await this.repo.consentWithdrawals();
      if (recipients.some((id) => consentBlocks(withdrawals.get(id), id, inquiry))) {
        throw new ConsentWithdrawnError("받는 사람이 수신을 거부했습니다 — 승인할 수 없습니다. 반려하세요");
      }
    } else if (row?.status === "pending_approval") {
      // no inquiry behind it (inquiry_id null, or one that does not resolve) and not a screen draft: nobody asked, so
      // the recipient's own newest marketing / all record on the dispatch's channel decides
      const consents = await this.repo.newestMarketingConsents(recipients, channel);
      if (recipients.some((id) => consents.get(id)?.status === "revoked")) {
        throw new ConsentWithdrawnError("받는 사람이 수신을 거부했습니다 — 승인할 수 없습니다. 반려하세요");
      }
      if (row.source === WEB_RELEASE_SOURCE && recipients.some((id) => consents.get(id)?.status !== "granted")) {
        throw new ConsentWithdrawnError("받는 사람의 광고 수신 동의 기록이 없습니다 — 승인할 수 없습니다. 반려하세요");
      }
      // a web release is an ad nobody asked for: a withdrawal on any channel at or after the grant stops it too
      // (the same rule as the hand-off audience, storage/web-posts.ts)
      if (row.source === WEB_RELEASE_SOURCE) {
        const withdrawn = await this.repo.latestWithdrawals(recipients);
        if (recipients.some((id) => withdrawn.has(id) && Date.parse(withdrawn.get(id)!) >= Date.parse(consents.get(id)!.at))) {
          throw new ConsentWithdrawnError("받는 사람이 다른 채널에서 수신을 거부했습니다 — 승인할 수 없습니다. 반려하세요");
        }
      }
    }
    await this.repo.decideDispatch(dispatchId, "approved", { ...decider(who), at: this.now() }, { message_id: dispatchId, exchange: "crm.dispatch", routing_key: `dispatch.${channel}`, payload: { dispatch_id: dispatchId } });
  }

  async reject(dispatchId: string, who: Decider): Promise<void> {
    await this.repo.decideDispatch(dispatchId, "rejected", { ...decider(who), at: this.now() });
  }
}
