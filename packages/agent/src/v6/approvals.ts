/**
 * Dispatch approval (PRD Q24): METHOD 3 plans wait until a person approves them in the CRM.
 * Approval enqueues the claim-check outbox message (dispatch_id only) in the same transaction;
 * after that the auction-lot information and photos may go out through the channel adapter.
 * Rejection enqueues nothing. Used by the agent and by the admin screen's approval queue. A plan whose
 * recipient withdrew consent after it was made (crm_consents, targeting.ts consentBlocks) cannot be approved.
 * Any other dispatch without an inquiry (a web release hand-off, web/handoff.ts) is checked on its own channel: the
 * recipient's newest marketing / all consent record must not be a withdrawal, and for a web release (an ad nobody
 * asked for) it must be a grant with no marketing / all withdrawal on any channel at or after it (PRD §3 D26), and no
 * customer linked to the recipient's ERP buyer may have withdrawn from offers (buyerProposalWithdrawn - kit 0.12.0).
 *
 * A message drafted on the Apps Script screen (kind draft, cloud/bridge.ts) follows the opt-out rule of the draft
 * itself (withdrawnCustomers, below) - the same function decides when the draft is written, when it is approved and
 * when the tg-user sender is about to send it: whatever the dispatch's times, a customer whose newest consent record
 * is a withdrawal and who has written nothing since is not written to. A draft to an ERP buyer (data.buyer_code, the
 * screen's BUYER_TG_DRAFT) is refused as well when any customer linked to that buyer - on any channel - is withdrawn
 * so (buyerWithdrawn): a buyer is one person.
 *
 * Telegram (kit 0.10.0, PRD Q92 · Q95): approved Telegram messages are sent from the company account by the tg-user
 * service (MTProto) - only while TG_SEND_ENABLED is true on the VM. Then approving a Telegram dispatch also puts it in
 * the send queue (send_state queued, next_send_at = the approval time + the cancel window, kit 0.12.11) in the same
 * transaction; while it is false the approval is refused (SendUnavailableError) and the dispatch waits, or is rejected.
 *
 * Kit 0.12.0 (messages/gates.ts): a draft also passes the draft gates again at approval - the recipient still linked
 * to the draft's buyer (data.buyer_code, none counts: a link made, moved or removed since refuses it, so the buyer-wide
 * opt-out above is that of the buyer linked now), no invisible character, no account number but G9's seller account,
 * no STUDIO address outside a page link, G9's seller settings and a type's ERP values unchanged (fingerprints), its
 * ERP rows still the buyer's, a STUDIO page link still valid for the customer - and a proposal (a T11 page link) the
 * marketing rule (proposalWithdrawn, buyer-wide too). A draft
 * that carries G9's account is approved only with `confirmAccount` (the screen's "입금 계좌 = G9 계좌 확인" and the
 * admin page's checkbox); refusals are DraftGateError.
 *
 * A plan that carries a KOLON lot is approved like any other since kit 0.12.4 (owner 2026-10-19: "1:1 제시도 KOLON
 * 포함"); until 0.12.3 it was refused (KolonLotError, PRD §3 D27 ⑧).
 *
 * Kit 0.12.11 (owner 2026-10-26, PRD R18 A plan, Q178 가): every Telegram approval - the screens' [승인], the dedicated
 * address's [보내기] and the admin page's 승인 — 보내기 - waits `sendDelaySeconds` (CRM_SEND_DELAY_SECONDS, 30 by default
 * on the VM) before the tg-user sender may take it: next_send_at = the approval + n s. Until then `cancel` (the screens'
 * [보내기 취소], DISPATCH_CANCEL) ends it - send_state failed, send_error SEND_CANCELLED, who in data.send_cancelled_by;
 * a send the sender took (sending · sent) cannot be cancelled: the company account's message cannot be taken back.
 * A cancelled send is no offer: the AAA marking, the METHOD 4 report and the deal moves leave it out (notCancelledSql).
 * Kit 0.12.11 review (L3 · L4): only inside the window (cancelWindowEnd) - once it is over the offer counts as sent
 * (notCancelledSql with a time), so a later cancel is refused (SEND_CANCEL_WINDOW_OVER - `tg send off` stops sending);
 * so is one of a send the sender tried before (an attempt counted: it may have gone - SEND_CANCEL_TRIED).
 */
import { buyerProposalWithdrawn, ACCOUNT_CONFIRM_REQUIRED, BUYER_PROPOSAL_WITHDRAWN, draftGates, DraftGateError, isProposalDraft, PROPOSAL_WITHDRAWN, proposalWithdrawn } from "../messages/gates.js";
import type { Queryable } from "../storage/db.js";
import { cancelWindowEnd, CrmRepository, DispatchStateError, notCancelledSql, SEND_CANCELLED, type DispatchRow, type OutboxMessage, type SendWindowColumns } from "../storage/repository.js";
import { tgSendEnabledFromEnv } from "../telegram/config.js";
import { consentBlocks } from "./targeting.js";

/** data.source of the dispatches the web release hand-off plans (web/handoff.ts). */
export const WEB_RELEASE_SOURCE = "web-release";

/** Why a Telegram draft or approval is refused while TG_SEND_ENABLED is false (the screens show it as is). */
export const TG_SEND_REFUSED = "Telegram 발송이 꺼져 있습니다 — VM 에서 sudo g9crm tg send on";
/** Why a draft to an ERP buyer is refused: a customer linked to the buyer (on any channel) withdrew consent. */
export const BUYER_WITHDRAWN = "이 바이어(다른 채널의 고객)가 수신을 거부했습니다 — 보내지 않습니다";
export { cancelWindowEnd, notCancelledSql, SEND_CANCELLED };
/**
 * The decision note of a [보내기] (kit 0.12.11, cloud/bridge.ts sendNow - the dedicated address's approver made the draft
 * and approved it in one press): the admin page and the screens show it.
 */
export const SEND_NOW_NOTE = "바로 보내기 — 전용 주소 로그인";
/** Why a cancel is refused: the sender took it (sending) or it went (sent). */
export const SEND_CANCEL_TOO_LATE = "이미 보내는 중이거나 보냈습니다 — 취소할 수 없습니다";
/** Why a cancel is refused: not an approved Telegram send waiting for the sender (WhatsApp, still pending, failed, rejected). */
export const SEND_CANCEL_NOTHING = "보낼 차례인 Telegram 발송이 아닙니다 — 취소할 것이 없습니다";
/**
 * Kit 0.12.11 review (L3): the sender tried it already (an attempt counted - a NETWORK failure whose answer was lost, a
 * claim left over by a crash): the message may be with the customer, so "보내지 않습니다" would not be true.
 */
export const SEND_CANCEL_TRIED = "발송기가 이미 보내기를 시도했습니다 — 고객에게 갔을 수 있어 취소할 수 없습니다";
/**
 * Kit 0.12.11 review (L4): the cancel window is over (now >= next_send_at, or the sender took it and Telegram put it back
 * for later) - the offer already counts as sent (AAA marking, deal moves); only switching sending off stops it now.
 */
export const SEND_CANCEL_WINDOW_OVER = "취소 창이 지났습니다 — 보내기를 멈추려면 VM 에서 sudo g9crm tg send off (모든 Telegram 발송이 멈춤)";

/** Why an approval is refused: the recipient withdrew consent; and the same for a draft to an ERP buyer. */
const RECIPIENT_WITHDRAWN = "받는 사람이 수신을 거부했습니다 — 승인할 수 없습니다. 반려하세요";
const BUYER_WITHDRAWN_APPROVAL = "이 바이어(다른 채널의 고객)가 수신을 거부했습니다 — 승인할 수 없습니다. 반려하세요";
/** Why a web release ad is refused: a customer linked to the recipient's ERP buyer withdrew from offers (any channel). */
export const BUYER_AD_WITHDRAWN = "이 바이어(다른 채널의 고객)가 광고 수신을 거부했습니다 — 승인할 수 없습니다. 반려하세요";

/**
 * The customers among `ids` who may not be written to now: their newest consent record of purpose all or service
 * (the consent customers.json shows) is a withdrawal, and they have written nothing after its time - the newest
 * customer message (last_inbound_at of crm_tg_contacts / crm_wa_contacts) is not later, or there is none. No dispatch
 * time takes part: an opt-out typed before a draft but recorded after it (worker lag, a webhook delivered again) still
 * counts; a message written after the opt-out is a conversation the customer started again.
 */
export async function withdrawnCustomers(q: Queryable, ids: readonly string[]): Promise<Set<string>> {
  const wanted = [...new Set(ids.filter((id) => typeof id === "string" && id))];
  if (!wanted.length) return new Set();
  const { rows } = await q.query<{ customer_id: string }>(
    `SELECT c.id AS customer_id
       FROM unnest($1::text[]) AS c(id)
       JOIN LATERAL (SELECT k.status, k.at FROM crm_consents k WHERE k.customer_id = c.id AND k.purpose IN ('all', 'service')
                      ORDER BY k.at DESC, k.id DESC LIMIT 1) newest ON true
       LEFT JOIN crm_tg_contacts t ON t.customer_id = c.id
       LEFT JOIN crm_wa_contacts w ON w.customer_id = c.id
      WHERE newest.status = 'revoked'
        AND (greatest(t.last_inbound_at, w.last_inbound_at) IS NULL OR greatest(t.last_inbound_at, w.last_inbound_at) <= newest.at)`,
    [wanted],
  );
  return new Set(rows.map((r) => r.customer_id));
}

/** Whether a customer now linked to the ERP buyer (crm_buyer_links, any channel) may not be written to (above). */
export async function buyerWithdrawn(q: Queryable, buyerCode: string): Promise<boolean> {
  const { rows } = await q.query<{ customer_id: string }>("SELECT customer_id FROM crm_buyer_links WHERE buyer_code = $1", [buyerCode]);
  return (await withdrawnCustomers(q, rows.map((r) => r.customer_id))).size > 0;
}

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

/**
 * A cancel that cannot be done (kit 0.12.11): SEND_CANCEL_TOO_LATE, SEND_CANCEL_NOTHING, SEND_CANCEL_TRIED,
 * SEND_CANCEL_WINDOW_OVER or no such dispatch.
 */
export class SendCancelError extends Error {
  override name = "SendCancelError";
}

export interface Decider {
  by: string;
  note?: string | null;
  /** The approver confirmed that the account in the draft is G9's (required when it carries one; kit 0.12.0). */
  confirmAccount?: boolean;
}

export interface DispatchApprovalOptions {
  /** TG_SEND_ENABLED: Telegram dispatches may be approved (and are queued for the tg-user sender). Default false. */
  telegramSend?: boolean;
  /**
   * Kit 0.12.11: the cancel window of a Telegram approval in seconds (CRM_SEND_DELAY_SECONDS - the VM's services pass
   * 30 unless it is set): next_send_at = the approval + this. Default 0 (sent on the sender's next pass).
   */
  sendDelaySeconds?: number;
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
  /** Seconds between a Telegram approval and the time the sender may take it (the cancel window). */
  readonly sendDelaySeconds: number;

  constructor(
    readonly repo: CrmRepository,
    /** The clock (ISO) - the admin page's account card counts the seller account's recent change by it too. */
    readonly now: () => string = () => new Date().toISOString(),
    opts: DispatchApprovalOptions = {},
  ) {
    this.telegramSend = opts.telegramSend === true;
    const delay = opts.sendDelaySeconds ?? 0;
    this.sendDelaySeconds = Number.isInteger(delay) && delay > 0 ? delay : 0;
  }

  /** Plans waiting for a decision, oldest first. */
  pending(): Promise<DispatchRow[]> {
    return this.repo.listDispatches("pending_approval");
  }

  async approve(dispatchId: string, who: Decider): Promise<void> {
    const row = await this.repo.getDispatch(dispatchId);
    const channel = typeof row?.channel === "string" ? row.channel : "unknown";
    // a Telegram dispatch approved while sending is off would wait for a sender that does not run
    if (row?.status === "pending_approval" && isTelegram(row) && !this.telegramSend) throw new SendUnavailableError(TG_SEND_REFUSED);
    const recipients = Array.isArray(row?.recipient_ids) ? row.recipient_ids.map(String) : [];
    // the inquiry behind a vehicle proposal (none for a screen draft, a web release or an inquiry id that does not resolve)
    const inquiry = row?.status === "pending_approval" && row.kind !== "draft" && typeof row.inquiry_id === "string" ? await this.repo.getInquiry(row.inquiry_id) : null;
    if (row?.status === "pending_approval" && row.kind === "draft") {
      // a message drafted on the screen: the draft's own opt-out rule, whatever the dispatch's times
      if ((await withdrawnCustomers(this.repo.db, recipients)).size) throw new ConsentWithdrawnError(RECIPIENT_WITHDRAWN);
      // to an ERP buyer: an opt-out of any customer linked to that buyer (another channel too) stops it
      if (typeof row.buyer_code === "string" && (await buyerWithdrawn(this.repo.db, row.buyer_code))) throw new ConsentWithdrawnError(BUYER_WITHDRAWN_APPROVAL);
      // a proposal (a STUDIO page link): a marketing withdrawal stops it too (Q105)
      if (isProposalDraft(row)) {
        if ((await proposalWithdrawn(this.repo.db, recipients)).size) throw new ConsentWithdrawnError(PROPOSAL_WITHDRAWN);
        if (typeof row.buyer_code === "string" && (await buyerProposalWithdrawn(this.repo.db, row.buyer_code))) throw new ConsentWithdrawnError(BUYER_PROPOSAL_WITHDRAWN);
      }
      // the draft gates as the database stands now: text, ERP values, page link; G9's account needs the approver's check
      const gates = await draftGates(this.repo.db, row, { now: new Date(this.now()) });
      if (gates.account_included && who.confirmAccount !== true) throw new DraftGateError(ACCOUNT_CONFIRM_REQUIRED);
    } else if (row?.status === "pending_approval" && inquiry) {
      // a vehicle proposal: the inquirer by an "all" withdrawal after the inquiry, any other recipient by any withdrawal
      const withdrawals = await this.repo.consentWithdrawals();
      if (recipients.some((id) => consentBlocks(withdrawals.get(id), id, inquiry))) throw new ConsentWithdrawnError(RECIPIENT_WITHDRAWN);
      // kit 0.12.10: an offer to an ERP buyer's customer (data.buyer_code - PROPOSAL_DRAFT): an opt-out of any customer
      // linked to that buyer since stops it, as it stops a draft
      if (typeof row.buyer_code === "string" && (await buyerWithdrawn(this.repo.db, row.buyer_code))) throw new ConsentWithdrawnError(BUYER_WITHDRAWN_APPROVAL);
    } else if (row?.status === "pending_approval") {
      // no inquiry behind it (inquiry_id null, or one that does not resolve) and not a screen draft: nobody asked, so
      // the recipient's own newest marketing / all record on the dispatch's channel decides
      const consents = await this.repo.newestMarketingConsents(recipients, channel);
      if (recipients.some((id) => consents.get(id)?.status === "revoked")) throw new ConsentWithdrawnError(RECIPIENT_WITHDRAWN);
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
        // a buyer is one person: an offers withdrawal of any customer linked to the recipient's ERP buyer (kit 0.12.0)
        const { rows: buyers } = await this.repo.db.query<{ buyer_code: string }>("SELECT DISTINCT buyer_code FROM crm_buyer_links WHERE customer_id = ANY($1::text[])", [recipients]);
        for (const b of buyers) if (await buyerProposalWithdrawn(this.repo.db, b.buyer_code)) throw new ConsentWithdrawnError(BUYER_AD_WITHDRAWN);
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
   * Kit 0.12.11 (DISPATCH_CANCEL - the dedicated address's [보내기 취소] (its web API, at once), the admin page's, a
   * request of the Apps Script screen): an approved Telegram send inside its cancel window ends here - the row locked,
   * send_state failed, send_error SEND_CANCELLED, who and when in data.send_cancelled_by · send_cancelled_at. "already"
   * when it was cancelled before (the same request again); a send the sender took (sending) or sent is refused
   * (SEND_CANCEL_TOO_LATE), anything else not waiting to be sent too (SEND_CANCEL_NOTHING). Kit 0.12.11 review: one the
   * sender tried before (SEND_CANCEL_TRIED - it may have gone) and one whose window is over (SEND_CANCEL_WINDOW_OVER -
   * now >= next_send_at, or put back by the sender: the offer counts as sent from then on) are refused as well.
   */
  async cancel(dispatchId: string, who: Pick<Decider, "by">): Promise<"cancelled" | "already"> {
    const { by } = decider({ by: who.by });
    const at = this.now();
    return this.repo.db.transaction(async (tx) => {
      const { rows } = await tx.query<SendWindowColumns>(
        "SELECT status, send_state, send_error, send_attempts, next_send_at FROM crm_dispatches WHERE dispatch_id = $1 FOR UPDATE",
        [dispatchId],
      );
      const r = rows[0];
      if (!r) throw new SendCancelError("발송이 없습니다");
      if (r.send_state === "failed" && r.send_error === SEND_CANCELLED) return "already";
      if (r.send_state === "sending" || r.send_state === "sent") throw new SendCancelError(SEND_CANCEL_TOO_LATE);
      if (r.status !== "approved" || r.send_state !== "queued") throw new SendCancelError(SEND_CANCEL_NOTHING);
      if (Number(r.send_attempts ?? 0) > 0) throw new SendCancelError(SEND_CANCEL_TRIED);
      const end = cancelWindowEnd(r);
      if (end === null || Date.parse(at) >= Date.parse(end)) throw new SendCancelError(SEND_CANCEL_WINDOW_OVER);
      await tx.query(
        `UPDATE crm_dispatches SET send_state = 'failed', send_error = $2,
                data = data || jsonb_build_object('send_cancelled_by', $3::text, 'send_cancelled_at', $4::text)
          WHERE dispatch_id = $1`,
        [dispatchId, SEND_CANCELLED, by, at],
      );
      return "cancelled";
    });
  }

  /**
   * The approval of a Telegram dispatch (sending on): what CrmRepository.decideDispatch does - the row locked, still
   * pending, approved, its outbox message enqueued - and, in the same transaction, the send queue: send_state queued,
   * next_send_at = the approval time + the cancel window (kit 0.12.11; the tg-user sender takes it on its first pass
   * after that).
   */
  private async approveTelegram(id: string, who: { by: string; note: string | null; at: string }, message: OutboxMessage): Promise<void> {
    const sendAt = new Date(Date.parse(who.at) + this.sendDelaySeconds * 1000).toISOString();
    await this.repo.db.transaction(async (tx) => {
      const { rows } = await tx.query<{ status: string }>("SELECT status FROM crm_dispatches WHERE dispatch_id = $1 FOR UPDATE", [id]);
      if (!rows[0]) throw new DispatchStateError(`dispatch ${id} not found`);
      if (rows[0].status !== "pending_approval") throw new DispatchStateError(`dispatch ${id} is already ${rows[0].status}`);
      await tx.query(
        `UPDATE crm_dispatches SET status = 'approved', decided_by = $2, decided_at = $3, decision_note = $4,
                send_state = 'queued', next_send_at = $5, send_error = NULL WHERE dispatch_id = $1`,
        [id, who.by, who.at, who.note, sendAt],
      );
      await this.repo.enqueue(message, tx);
    });
  }
}
