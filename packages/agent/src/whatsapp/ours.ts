/**
 * Which webhook entries belong to the connected WhatsApp Business account - one rule for the webhook (webhook-server.ts),
 * the worker (inbound.ts) and the sync gate's "a webhook of this account arrived" (storage/wa-onboarding.ts).
 *
 * An entry is ours when its id is the WABA id, or - partner notices may carry the business portfolio's id instead - when
 * it has changes and every one is an account_update naming the WABA in value.waba_info.waba_id. The phone number check
 * (value.metadata.phone_number_id) is separate: it applies to message changes only. The worker applies the rule change by
 * change (an account_update change under the portfolio's id is ours even next to foreign changes); the webhook stores an
 * entry only when the whole entry is ours.
 */
export interface EntryLike {
  id?: unknown;
  changes?: unknown;
}

export function accountNoticeFor(changes: unknown, wabaId: string): boolean {
  if (!Array.isArray(changes) || changes.length === 0) return false;
  return changes.every((c) => {
    const ch = c as { field?: unknown; value?: { waba_info?: { waba_id?: unknown } | null } | null } | null;
    return !!ch && ch.field === "account_update" && ch.value?.waba_info?.waba_id === wabaId;
  });
}

export function entryIsOurs(entry: EntryLike | null | undefined, wabaId: string): boolean {
  if (!entry) return false;
  return entry.id === wabaId || accountNoticeFor(entry.changes, wabaId);
}
