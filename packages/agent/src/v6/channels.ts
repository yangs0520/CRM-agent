/**
 * Channel policy before a dispatch (PRD FR-1.5, FR-6.10). A channel is any registered
 * adapter key; free-form messages go out only inside the window after the customer's
 * last message. Everyone else goes to the sales queue - message templates and opt-in
 * records are not modelled yet, so outside the window nothing is sent automatically.
 */
import type { AgentConfig, Customer } from "@crm/contracts";

export type QueueReason = "CHANNEL_NOT_REGISTERED" | "OUTSIDE_WINDOW" | "UNKNOWN_CUSTOMER";

export interface ChannelDecision {
  customer_id: string;
  channel: string | null;
  eligible: boolean;
  reason: QueueReason | null;
}

export function channelDecision(
  customer: Customer | undefined,
  lastInbound: string | null | undefined,
  now: string,
  cfg: Pick<AgentConfig, "channels" | "channel_window_hours">,
): ChannelDecision {
  if (!customer) return { customer_id: "?", channel: null, eligible: false, reason: "UNKNOWN_CUSTOMER" };
  const channel = customer.channel.trim().toLowerCase();
  if (!cfg.channels.map((c) => c.toLowerCase()).includes(channel)) {
    return { customer_id: customer.customer_id, channel, eligible: false, reason: "CHANNEL_NOT_REGISTERED" };
  }
  const age = lastInbound ? (Date.parse(now) - Date.parse(lastInbound)) / 3_600_000 : Infinity;
  if (!(age >= 0 && age <= cfg.channel_window_hours)) {
    return { customer_id: customer.customer_id, channel, eligible: false, reason: "OUTSIDE_WINDOW" };
  }
  return { customer_id: customer.customer_id, channel, eligible: true, reason: null };
}
