/**
 * How a `crm` process opens outbound connections: IPv4 addresses first, and each address gets 5 s to connect before
 * Node gives up on it for the next one (kit 0.9.1).
 *
 * Node (20 and later) connects to a name with both A and AAAA records by trying the addresses in turn
 * ("autoSelectFamily") and gives each attempt only 250 ms by default. The CRM VM has no IPv6 route, so an IPv6
 * attempt fails at once; a far server - api.telegram.org answers from Europe - can need more than 250 ms for the TCP
 * handshake, so the IPv4 attempt was given up as well and fetch threw "fetch failed" (AggregateError: ETIMEDOUT and
 * ENETUNREACH). `sudo g9crm cred set telegram` showed it as "getMe · TypeError" (kit 0.9.0). 5 s covers a slow
 * handshake and two lost SYNs (sent again after 1 s and 3 s). A longer value set from outside (NODE_OPTIONS
 * --network-family-autoselection-attempt-timeout) is kept. main() in cli.ts applies this before any command, so every
 * command and service does.
 */
import { getDefaultResultOrder, setDefaultResultOrder } from "node:dns";
import { getDefaultAutoSelectFamilyAttemptTimeout, setDefaultAutoSelectFamilyAttemptTimeout } from "node:net";

export const CONNECT_ATTEMPT_MS = 5_000;

/** IPv4 first and at least CONNECT_ATTEMPT_MS per address; returns what is now in effect. */
export function preferIpv4Connections(): { order: string; attemptMs: number } {
  setDefaultResultOrder("ipv4first");
  if (getDefaultAutoSelectFamilyAttemptTimeout() < CONNECT_ATTEMPT_MS) setDefaultAutoSelectFamilyAttemptTimeout(CONNECT_ATTEMPT_MS);
  return { order: getDefaultResultOrder(), attemptMs: getDefaultAutoSelectFamilyAttemptTimeout() };
}
