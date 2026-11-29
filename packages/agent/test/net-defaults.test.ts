/**
 * net-defaults.ts (kit 0.9.1): IPv4 first and 5 s per address for every `crm` process. The last test rebuilds what
 * `sudo g9crm cred set telegram` met on the VM in kit 0.9.0 with real sockets: a name with an IPv4 address whose TCP
 * handshake takes longer than 250 ms and an IPv6 address that fails at once. With Node's defaults fetch gives up
 * ("fetch failed", ETIMEDOUT on the IPv4 attempt); with preferIpv4Connections() the same request is answered.
 */
import { spawn, type ChildProcess } from "node:child_process";
import dns from "node:dns";
import { getDefaultAutoSelectFamilyAttemptTimeout, setDefaultAutoSelectFamilyAttemptTimeout } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { main } from "../src/cli.js";
import { CONNECT_ATTEMPT_MS, preferIpv4Connections } from "../src/net-defaults.js";
import { networkCauseCodes } from "../src/telegram/bot-api.js";

let saved: { order: ReturnType<typeof dns.getDefaultResultOrder>; attemptMs: number };
beforeEach(() => {
  saved = { order: dns.getDefaultResultOrder(), attemptMs: getDefaultAutoSelectFamilyAttemptTimeout() };
});
afterEach(() => {
  dns.setDefaultResultOrder(saved.order);
  setDefaultAutoSelectFamilyAttemptTimeout(saved.attemptMs);
});

/** Node's own defaults (what kit 0.9.0 ran with). */
function nodeDefaults(): void {
  dns.setDefaultResultOrder("verbatim");
  setDefaultAutoSelectFamilyAttemptTimeout(250);
}

describe("preferIpv4Connections", () => {
  it("puts IPv4 first and gives each address 5 s; a longer value set from outside stays", () => {
    nodeDefaults();
    expect(preferIpv4Connections()).toEqual({ order: "ipv4first", attemptMs: CONNECT_ATTEMPT_MS });
    expect(CONNECT_ATTEMPT_MS).toBe(5_000);
    expect(dns.getDefaultResultOrder()).toBe("ipv4first");
    expect(getDefaultAutoSelectFamilyAttemptTimeout()).toBe(5_000);
    setDefaultAutoSelectFamilyAttemptTimeout(8_000);
    expect(preferIpv4Connections()).toEqual({ order: "ipv4first", attemptMs: 8_000 });
  });

  it("is applied by main() before any command, so every crm command and service has it", async () => {
    nodeDefaults();
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      expect(await main(["version"], {})).toBe(0);
    } finally {
      log.mockRestore();
    }
    expect(dns.getDefaultResultOrder()).toBe("ipv4first");
    expect(getDefaultAutoSelectFamilyAttemptTimeout()).toBe(5_000);
  });
});

/**
 * A server on 127.0.0.1 whose TCP handshake takes about a second: it listens with a backlog of 1, fills its accept
 * queue with two connections of its own and then blocks its event loop for 600 ms, so the kernel drops the client's
 * first SYN and only the SYN sent again after 1 s gets through. It answers every request with {"ok":true}.
 */
const SLOW_SERVER = `
const net = require("node:net");
const srv = net.createServer((s) => {
  s.on("error", () => {});
  s.once("data", () => s.end('HTTP/1.1 200 OK\\r\\nContent-Type: application/json\\r\\nContent-Length: 11\\r\\nConnection: close\\r\\n\\r\\n{"ok":true}'));
});
srv.listen({ host: "127.0.0.1", port: 0, backlog: 1 }, () => {
  const port = srv.address().port;
  const fillers = [net.connect(port, "127.0.0.1"), net.connect(port, "127.0.0.1")];
  for (const f of fillers) f.on("error", () => {});
  queueMicrotask(() => {
    process.stdout.write(port + "\\n");
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 600);
    for (const f of fillers) f.destroy();
  });
});
setTimeout(() => process.exit(0), 15000);
`;

async function slowServer(): Promise<{ port: number; child: ChildProcess }> {
  const child = spawn(process.execPath, ["-e", SLOW_SERVER], { stdio: ["ignore", "pipe", "inherit"] });
  const port = await new Promise<number>((resolve, reject) => {
    child.once("error", reject);
    child.stdout!.once("data", (d: Buffer) => resolve(Number(String(d).trim())));
  });
  return { port, child };
}

/** POST to http://slow.test:<port>/ where slow.test has two addresses: 127.0.0.1 (slow) and ::1 (nothing listens). */
async function postToSlowHost(port: number): Promise<{ status: number } | { error: unknown }> {
  const real = dns.lookup;
  const fake = ((host: string, opts: unknown, cb: unknown) => {
    const callback = (typeof opts === "function" ? opts : cb) as (...a: unknown[]) => void;
    const options = (typeof opts === "object" && opts ? opts : {}) as { all?: boolean };
    if (host !== "slow.test") return (real as (...a: unknown[]) => void)(host, opts, cb);
    const all = [
      { address: "127.0.0.1", family: 4 },
      { address: "::1", family: 6 },
    ];
    return options.all ? callback(null, all) : callback(null, "127.0.0.1", 4);
  }) as typeof dns.lookup;
  dns.lookup = fake;
  try {
    const res = await fetch(`http://slow.test:${port}/bot/getMe`, { method: "POST", body: "{}" });
    await res.text();
    return { status: res.status };
  } catch (error) {
    return { error };
  } finally {
    dns.lookup = real;
  }
}

describe.runIf(process.platform === "linux")("the kit 0.9.0 failure with real sockets (Linux)", () => {
  it("Node's 250 ms per address gives up on a slow IPv4 handshake; preferIpv4Connections() waits for it", async () => {
    nodeDefaults();
    const before = await slowServer();
    const failed = await postToSlowHost(before.port).finally(() => before.child.kill());
    expect("error" in failed).toBe(true);
    const err = (failed as { error: Error }).error;
    expect(err).toBeInstanceOf(TypeError);
    expect(networkCauseCodes(err)).toMatch(/^ETIMEDOUT(\/[A-Z0-9_]+)?$/u);

    preferIpv4Connections();
    const after = await slowServer();
    const t0 = Date.now();
    const answered = await postToSlowHost(after.port).finally(() => after.child.kill());
    expect(answered).toEqual({ status: 200 });
    // the handshake really was slow: only the SYN sent again after about a second got through
    expect(Date.now() - t0).toBeGreaterThanOrEqual(400);
  }, 30_000);
});
