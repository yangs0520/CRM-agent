/**
 * X2 → X3 against a real RabbitMQ (the MQ VM's setup, run locally): cloud/setup_mq_vm.sh in its test mode creates a
 * CA and server certificate in a temporary directory, writes /etc/rabbitmq (TLS 5671 only), starts the broker
 * (`rabbitmq-server -detached`, node rabbit@localhost), the crm / aaa accounts with the production permissions and
 * the shared topology from cloud/rabbitmq/definitions.json. A tiny AAA worker (amqplib, account aaa) declares
 * aaa.search.<release>.interactive as docs/AAA_MQ_WORKER.md says and answers with a synthetic X3.
 *
 * Checks: round trip and correlation under concurrency, timeout, unroutable (no worker queue), malformed reply →
 * crm.search.reply.dlq, reconnect after a broker restart, crm refused on aaa.* queues, vector.control release,
 * TLS name check, a wrong password, and `crm mq-check`.
 *
 * The same broker then carries vhost /studio (contract g9-studio/1, PRD §3 D27): the accounts crm · aaa · studio with
 * their permissions and topic permissions as set by the script (each refused outside its share), and the whole chain
 * with a stand-in STUDIO worker (account studio) and a stand-in collector (account aaa) - CRM request -> draft.started ->
 * data.request -> data.ready -> data.received -> draft.ready -> CRM approval (crmApproveDraft on a loopback web double)
 * -> draft.released in studio.in - plus a malformed event dead-lettered to crm.studio.dlq and `crm studio request` /
 * `crm studio events --once`. The broker is stopped afterwards.
 *
 * Skipped without rabbitmq-server / rabbitmqctl, without root (the setup script and the broker's files need it), or
 * with CRM_TEST_MQ=0.
 */
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { connect, type Channel, type ChannelModel } from "amqplib";
import { AAA_BASELINE, SearchRequest } from "@crm/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { main } from "../src/cli.js";
import { AmqpSearchClient, amqpConnector, MqError, workerQueue } from "../src/mq/client.js";
import { ReleaseTracker } from "../src/mq/release.js";
import { RoundTracker } from "../src/mq/rounds.js";
import { amqpSettingsFromEnv, type AmqpSettings } from "../src/mq/settings.js";
import { migrate, openPglite, WebDraftRepository, type Db } from "../src/storage/index.js";
import { ApproveClient } from "../src/studio/approve.js";
import { StudioMqClient } from "../src/studio/client.js";
import { WebDraftFlow } from "../src/studio/flow.js";
import { studioAmqpSettingsFromEnv } from "../src/studio/settings.js";
import { Secret } from "../src/whatsapp/config.js";
import { fixtureWorld } from "./helpers/v6-fixtures.js";
import { startWebMock } from "./helpers/web-mock.js";

const ROOT = join(import.meta.dirname, "../../..");
const has = (bin: string) => {
  try {
    execFileSync("sh", ["-c", `command -v ${bin}`], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
};
const why = process.env.CRM_TEST_MQ === "0" ? "CRM_TEST_MQ=0" : !has("rabbitmq-server") || !has("rabbitmqctl") ? "rabbitmq-server is not installed" : userInfo().uid !== 0 ? "needs root (setup_mq_vm.sh, broker files)" : null;
const REL = AAA_BASELINE.release_id;
const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe.skipIf(!!why)(`X2 → X3 on a real RabbitMQ${why ? ` (skipped: ${why})` : ""}`, () => {
  let dir = "";
  let crmPw = "";
  let aaaPw = "";
  let ca: Buffer;
  let crmEnv: Record<string, string>;
  let settings: AmqpSettings;
  const world = fixtureWorld();
  /** inquiry_id → how the worker answers it. */
  const behaviour = new Map<string, "silent" | "malformed">();
  let worker: { conn: ChannelModel; ch: Channel } | null = null;

  const ctl = (...args: string[]) => execFileSync("rabbitmqctl", ["-q", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const queueDepth = (name: string): number => {
    const line = ctl("-s", "list_queues", "-p", "/vector", "name", "messages").split("\n").find((l) => l.split(/\s+/)[0] === name);
    return line ? Number(line.split(/\s+/)[1]) : -1;
  };

  /** The AAA worker: declares and binds its interactive queue, answers each X2 by its origin.inquiry_id. */
  async function startWorker(): Promise<void> {
    const conn = await connect({ protocol: "amqps", hostname: "127.0.0.1", port: 5671, username: "aaa", password: aaaPw, vhost: "/vector", heartbeat: 30 }, { ca: [ca] });
    conn.on("error", () => {});
    const ch = await conn.createChannel();
    ch.on("error", () => {});
    const q = workerQueue(REL, "interactive");
    await ch.assertQueue(q, { durable: true, arguments: { "x-dead-letter-exchange": "dlx.vector", "x-dead-letter-routing-key": "aaa.search.dlq" } });
    await ch.bindQueue(q, "aaa.search", `search.text.${REL}`);
    await ch.prefetch(8);
    await ch.consume(q, async (m) => {
      if (!m) return;
      const req = SearchRequest.parse(JSON.parse(m.content.toString("utf8")));
      const how = behaviour.get(req.origin.inquiry_id);
      if (how !== "silent") {
        const body = how === "malformed" ? Buffer.from("{\"request_id\":\"" + req.request_id + "\"}") : Buffer.from(JSON.stringify(await world.search.search(req)));
        ch.sendToQueue(m.properties.replyTo, body, { correlationId: m.properties.correlationId, contentType: "application/json", type: "search.text.response.v1", persistent: true, headers: { schema_version: "2" } });
      }
      ch.ack(m);
    });
    worker = { conn, ch };
  }

  const x2 = (inquiry: string, release = REL) =>
    SearchRequest.parse({
      request_id: crypto.randomUUID(),
      release_id: release,
      codebook: AAA_BASELINE.codebook,
      embedder: { model: "m", runtime: "r", prefix: "query: ", projection: "p", fingerprint: "sha256:fixture-embedder" },
      origin: { system: "crm-agent", customer_id: "C-LIVE", inquiry_id: inquiry, channel: "test" },
      mode: "anything",
      anything: { basis: "random", seed: inquiry },
      deadline: { lane: "interactive", expires_at: new Date(Date.now() + 30_000).toISOString() },
      filters: {},
      params: { k: 3 },
      return: { path: false, block_scores: false, comparables: false },
    });

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "g9-mq-test-"));
    chmodSync(dir, 0o755);
    mkdirSync(join(dir, "bin"));
    execFileSync("bash", [join(ROOT, "cloud/setup_mq_vm.sh")], {
      env: { ...process.env, MQ_ROOT: dir, BIN_DIR: join(dir, "bin"), G9_SKIP_APT: "1", G9_NO_SYSTEMD: "1", ZONE: "asia-northeast3-a", PROJECT: "g9test", INTERNAL_IP: "127.0.0.1" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    // the credentials as `g9mq cred export` hands them over (passwords stay in this process)
    const exp = (u: string) => JSON.parse(execFileSync("bash", [join(ROOT, "cloud/g9mq"), "cred", "export", u], { env: { ...process.env, MQ_ROOT: dir }, encoding: "utf8" })) as { user: string; password: string; vhost: string; host: string; port: number; ca_pem: string };
    const crm = exp("crm");
    const aaa = exp("aaa");
    expect(crm).toMatchObject({ user: "crm", vhost: "/vector", host: "g9-mq.asia-northeast3-a.c.g9test.internal", port: 5671 });
    crmPw = crm.password;
    aaaPw = aaa.password;
    ca = Buffer.from(crm.ca_pem);
    writeFileSync(join(dir, "mq-ca.pem"), crm.ca_pem);
    crmEnv = { CRM_AMQP_URL: `amqps://crm:${crmPw}@127.0.0.1:5671/%2Fvector`, CRM_AMQP_CA: join(dir, "mq-ca.pem"), CRM_MQ_TIMEOUT_SECONDS: "3" };
    settings = amqpSettingsFromEnv(crmEnv)!;
    await startWorker();
  }, 240_000);

  afterAll(async () => {
    await worker?.conn.close().catch(() => {});
    try {
      ctl("stop");
    } catch {
      // already stopped
    }
    if (dir) rmSync(dir, { recursive: true, force: true });
  }, 60_000);

  it("round trip: concurrent searches each get their own X3; control announces the release", async () => {
    const tracker = new ReleaseTracker("vr-0.0.0-x");
    const client = new AmqpSearchClient({ connector: amqpConnector(settings), tracker, timeoutMs: 3_000, log: () => {} });
    await client.connect();
    const reqs = ["L1", "L2", "L3", "L4", "L5"].map((id) => x2(id));
    const res = await Promise.all(reqs.map((r) => client.search(r)));
    expect(res.map((r) => r.request_id)).toEqual(reqs.map((r) => r.request_id));
    expect(res.every((r) => r.results.length > 0 && r.release_id === REL)).toBe(true);
    expect(client.status()).toMatchObject({ state: "connected", control: "subscribed", sent: 5, replies: 5 });
    // AAA announces the active release on vector.control
    worker!.ch.publish("vector.control", `release.activated.${REL}`, Buffer.from(JSON.stringify({ release_id: REL, at: new Date().toISOString(), routing_key: `search.text.${REL}` })), { contentType: "application/json" });
    for (let i = 0; i < 50 && tracker.current().source !== "control"; i++) await tick(20);
    expect(tracker.current()).toMatchObject({ release_id: REL, source: "control" });
    await client.close();
  }, 30_000);

  it("AAA's 경매 개시 · 종료 reach the CRM on vector.control (auction.round.*) with the accounts' real permissions", async () => {
    const tracker = new ReleaseTracker(REL);
    const rounds = new RoundTracker();
    const client = new AmqpSearchClient({ connector: amqpConnector(settings), tracker, rounds, timeoutMs: 3_000, log: () => {} });
    await client.connect();
    const today = new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);
    const ev = { source: "kolon", round_code: "1396", round_label: "1396회", auction_date: today, state: "open", starts_at: null, ends_at: null, at: new Date().toISOString(), basis: "observed" };
    worker!.ch.publish("vector.control", "auction.round.open.kolon", Buffer.from(JSON.stringify(ev)), { contentType: "application/json" });
    for (let i = 0; i < 50 && !rounds.lookup("kolon|1396|ANSEONG|A|1004"); i++) await tick(20);
    expect(rounds.lookup("kolon|1396|ANSEONG|A|1004")).toEqual({ state: "open", ends_at: null });
    await client.close();
  }, 30_000);

  it("a one-off client (mq-check, cloud-sync --once) gets its replies while the service consumes crm.search.reply", async () => {
    // VM 2026-10-12: g9-crm-sync and `crm mq-check` both consumed crm.search.reply; the service took the check's reply
    const service = new AmqpSearchClient({ connector: amqpConnector(settings), timeoutMs: 3_000, log: () => {} });
    const check = new AmqpSearchClient({ connector: amqpConnector(settings), timeoutMs: 3_000, privateReply: true, log: () => {} });
    await service.connect();
    await check.connect();
    expect(check.replyQueue).toMatch(/^crm\.search\.reply\.[0-9a-f-]{36}$/);
    const reqs = ["P1", "P2", "P3", "P4"].map((id) => x2(id));
    const res = await Promise.all(reqs.map((r) => check.search(r)));
    expect(res.map((r) => r.request_id)).toEqual(reqs.map((r) => r.request_id));
    const mine = x2("S1");
    const own = await service.search(mine);
    expect(own.request_id).toBe(mine.request_id);
    expect(check.status()).toMatchObject({ sent: 4, replies: 4, timeouts: 0 });
    expect(service.status()).toMatchObject({ sent: 1, replies: 1, late: 0 });
    const q = check.replyQueue;
    await check.close();
    for (let i = 0; i < 50 && queueDepth(q) !== -1; i++) await tick(50);
    expect(queueDepth(q)).toBe(-1); // exclusive + auto-delete: gone with the connection
    await service.close();
  }, 30_000);

  it("timeout, no worker queue, and a malformed reply dead-lettered to crm.search.reply.dlq", async () => {
    const client = new AmqpSearchClient({ connector: amqpConnector(settings), timeoutMs: 1_500, log: () => {} });
    await client.connect();
    behaviour.set("SILENT", "silent");
    const t0 = Date.now();
    expect(await client.search(x2("SILENT")).catch((e) => e.code)).toBe("TIMEOUT");
    expect(Date.now() - t0).toBeGreaterThanOrEqual(1_400);
    const t1 = Date.now();
    const noRoute = await client.search(x2("NOROUTE", "vr-none-e1")).catch((e) => e);
    expect(noRoute).toMatchObject({ code: "NO_ROUTE" });
    expect(noRoute.message).toContain("aaa.search.vr-none-e1.interactive");
    expect(Date.now() - t1).toBeLessThan(1_000);
    const before = queueDepth("crm.search.reply.dlq");
    behaviour.set("BROKEN", "malformed");
    expect(await client.search(x2("BROKEN")).catch((e) => e.code)).toBe("MALFORMED_REPLY");
    for (let i = 0; i < 50 && queueDepth("crm.search.reply.dlq") === before; i++) await tick(50);
    expect(queueDepth("crm.search.reply.dlq")).toBe(before + 1);
    expect(queueDepth("crm.search.reply")).toBe(0);
    await client.close();
  }, 30_000);

  it("crm is refused on aaa.* queues, a wrong TLS name and a wrong password - each with a clear error", async () => {
    const refused = new AmqpSearchClient({ connector: amqpConnector(settings), replyQueue: workerQueue(REL, "interactive"), log: () => {} });
    const e1 = await refused.connect().catch((e) => e);
    expect(e1).toBeInstanceOf(MqError);
    expect(e1.code).toBe("ACCESS_REFUSED");
    expect(e1.message).toMatch(/MQ 권한 거부 \(403 ACCESS_REFUSED\) — .*access to queue 'aaa\.search\.vr-6\.0\.0-e1\.interactive' in vhost '\/vector' refused for user 'crm'/);
    await refused.close();
    // the certificate names g9-mq, its zonal name and the IP: another name fails the TLS check
    const okName = new AmqpSearchClient({ connector: amqpConnector({ ...settings, servername: "g9-mq.asia-northeast3-a.c.g9test.internal" }), log: () => {} });
    await okName.connect();
    await okName.close();
    const badName = new AmqpSearchClient({ connector: amqpConnector({ ...settings, servername: "evil.example" }), log: () => {} });
    expect((await badName.connect().catch((e) => e)).message).toContain("MQ TLS 인증서 확인 실패");
    const badPw = new AmqpSearchClient({ connector: amqpConnector({ ...settings, password: "x".repeat(43) }), log: () => {} });
    const e3 = await badPw.connect().catch((e) => e);
    expect(e3.message).toContain("MQ 로그인 거부 (403)");
    expect(e3.message).not.toContain(crmPw);
  }, 30_000);

  it("fails pending searches when the broker restarts and reconnects by itself", async () => {
    const logs: string[] = [];
    const client = new AmqpSearchClient({ connector: amqpConnector(settings), timeoutMs: 20_000, reconnectDelaysMs: [500, 1_000, 2_000], connectWaitMs: 1_000, log: (l) => logs.push(l) });
    await client.connect();
    client.start();
    behaviour.set("WAITING", "silent");
    const pending = client.search(x2("WAITING")).catch((e) => e);
    await tick(200);
    ctl("stop_app");
    const err = await pending;
    expect(err).toMatchObject({ code: "DISCONNECTED" });
    expect(await client.search(x2("DOWN")).catch((e) => e.code)).toBe("NOT_CONNECTED");
    ctl("start_app");
    ctl("await_startup");
    await worker!.conn.close().catch(() => {});
    await startWorker();
    for (let i = 0; i < 100 && client.status().state !== "connected"; i++) await tick(100);
    expect(client.status()).toMatchObject({ state: "connected", reconnects: 1 });
    const r = await client.search(x2("AFTER"));
    expect(r.results.length).toBeGreaterThan(0);
    expect(logs.some((l) => l.startsWith("mq connection lost pending=1"))).toBe(true);
    expect(logs.join("\n")).not.toContain(crmPw);
    await client.close();
  }, 90_000);

  it("crm mq-check: worker answered in N ms (exit 0), no worker for another release (exit 1)", async () => {
    const out: string[] = [];
    const log = console.log;
    console.log = (...a: unknown[]) => void out.push(a.join(" "));
    try {
      expect(await main(["mq-check"], crmEnv)).toBe(0);
      expect(out.at(-1)).toMatch(/^AAA worker 가 \d+ ms 에 답했습니다 \(결과 1대 · enc-2\.1\.0 · release vr-6\.0\.0-e1\)$/);
      expect(out[0]).toBe("MQ amqps://127.0.0.1:5671/vector (crm) · release vr-6.0.0-e1 · interactive");
      expect(await main(["mq-check", "--release", "vr-none-e1"], crmEnv)).toBe(1);
      expect(out.at(-1)).toMatch(/^AAA worker 없음 — AAA 탐색 worker 큐가 없습니다/);
      expect(out.join("\n")).not.toContain(crmPw);
    } finally {
      console.log = log;
    }
    expect(existsSync(join(dir, "creds/crm.pass"))).toBe(true);
    expect(readFileSync(join(dir, "creds/crm.pass"), "utf8").trim()).toBe(crmPw);
  }, 30_000);

  // ---------------------------------------------------------------- /studio (contract g9-studio/1)

  const GLOVIS = "photos/2026-10-06/\uAE00\uB85C\uBE44\uC2A4_1135/";
  const studioDepth = (name: string): number => {
    const line = ctl("-s", "list_queues", "-p", "/studio", "name", "messages").split("\n").find((l) => l.split(/\s+/)[0] === name);
    return line ? Number(line.split(/\s+/)[1]) : -1;
  };
  const exportOf = (u: string) => JSON.parse(execFileSync("bash", [join(ROOT, "cloud/g9mq"), "cred", "export", u], { env: { ...process.env, MQ_ROOT: dir }, encoding: "utf8" })) as { user: string; password: string; vhost: string; vhosts: string[] };
  const open = async (u: "crm" | "aaa" | "studio", vhost = "/studio") => {
    const conn = await connect({ protocol: "amqps", hostname: "127.0.0.1", port: 5671, username: u, password: exportOf(u).password, vhost, heartbeat: 30 }, { ca: [ca] });
    conn.on("error", () => {});
    return conn;
  };
  /** Publish as a party on its own confirm channel; resolves true when confirmed, false when the broker refused it. */
  const publishAs = async (conn: ChannelModel, type: string, body: Record<string, unknown>, appId: string): Promise<boolean> => {
    const ch = await conn.createConfirmChannel();
    ch.on("error", () => {});
    try {
      ch.publish("studio.flow", type, Buffer.from(JSON.stringify(body)), { persistent: true, mandatory: true, contentType: "application/json", messageId: crypto.randomUUID().replaceAll("-", ""), correlationId: String(body.requestId), type, appId, timestamp: Math.floor(Date.now() / 1000) });
      await ch.waitForConfirms();
      await ch.close();
      return true;
    } catch {
      return false;
    }
  };
  const env = (type: string, requestId: string, from: string, payload: Record<string, unknown>) => ({ kind: "g9-studio/1", type, requestId, siteId: "g9-promo", from, at: new Date().toISOString(), ...payload });

  it("/studio: the script's accounts, permissions and topic permissions; g9mq exports studio with /studio only", async () => {
    expect(exportOf("studio")).toMatchObject({ user: "studio", vhost: "/studio", vhosts: ["/studio"] });
    expect(exportOf("crm").vhosts).toEqual(["/vector", "/crm", "/studio"]);
    expect(exportOf("aaa").vhosts).toEqual(["/vector", "/studio"]);
    const perms = ctl("-s", "list_permissions", "-p", "/studio").trim().split("\n").map((l) => l.trim().split(/\s+/)).sort();
    expect(perms).toEqual([
      ["aaa", "^$", "^studio\\.flow$", "^aaa\\.studio$"],
      ["crm", "^$", "^studio\\.flow$", "^crm\\.studio$"],
      ["studio", "^$", "^studio\\.flow$", "^studio\\.in$"],
    ]);
    const topics = ctl("-s", "list_topic_permissions", "-p", "/studio").trim().split("\n").map((l) => l.trim().split(/\s+/)).sort();
    expect(topics).toEqual([
      ["aaa", "studio.flow", "^(data\\.ready|photos\\.ready|photos\\.extracted|mark\\.result|mark\\.state|track\\.event)$", ".*"],
      ["crm", "studio.flow", "^(draft\\.request|draft\\.released|photos\\.info|photos\\.extract|mark\\.set|mark\\.clear|mark\\.list)$", ".*"],
      ["studio", "studio.flow", "^(draft\\.started|data\\.request|data\\.received|draft\\.ready|draft\\.failed)$", ".*"],
    ]);
    // kit 0.12.3: the photo types' bindings - photos.info · photos.extract to the collector, photos.ready ·
    // photos.extracted to the CRM, none of them to STUDIO
    const bound = ctl("-s", "list_bindings", "-p", "/studio", "source_name", "destination_name", "routing_key")
      .trim()
      .split("\n")
      .map((l) => l.trim().split(/\s+/))
      .filter(([src]) => src === "studio.flow");
    const to = (key: string) => bound.filter(([, , k]) => k === key).map(([, q]) => q).sort();
    expect([to("photos.info"), to("photos.extract"), to("photos.ready"), to("photos.extracted")]).toEqual([["aaa.studio"], ["aaa.studio"], ["crm.studio"], ["crm.studio"]]);
    expect(bound.filter(([, q, k]) => q === "studio.in" && k!.startsWith("photos."))).toEqual([]);
    // kit 0.12.5: the marks - mark.set · mark.clear · mark.list to the collector, mark.result · mark.state · track.event to the CRM
    expect(["mark.set", "mark.clear", "mark.list", "mark.result", "mark.state", "track.event"].map(to)).toEqual([["aaa.studio"], ["aaa.studio"], ["aaa.studio"], ["crm.studio"], ["crm.studio"], ["crm.studio"]]);
    // the three dead-letter queues (and only they) are bounded by the policy studio-dlq: 7 days, 1000 messages, oldest dropped
    const policyOf = Object.fromEntries(ctl("-s", "list_queues", "-p", "/studio", "name", "policy").trim().split("\n").map((l) => l.trim().split(/\s+/)));
    for (const q of ["studio.in", "aaa.studio", "crm.studio"]) {
      expect(policyOf[`${q}.dlq`], q).toBe("studio-dlq");
      expect(policyOf[q] ?? "", q).toBe("");
    }
    const policy = ctl("-s", "list_policies", "-p", "/studio");
    for (const part of ['"message-ttl":604800000', '"max-length":1000', '"overflow":"drop-head"']) expect(policy).toContain(part);
    // studio has no business on /vector or /crm
    for (const v of ["/vector", "/crm"]) expect(ctl("-s", "list_permissions", "-p", v)).not.toMatch(/^studio\s/m);
    expect(await open("studio", "/vector").then(() => "connected", (e) => String(e.message))).toMatch(/ACCESS_REFUSED|access to vhost|ConnectionClose/);
    // each account is refused outside its share: crm reads only crm.studio, aaa only aaa.studio; nobody declares
    const crm = await open("crm");
    const refusedConsume = async (conn: ChannelModel, q: string) => {
      const ch = await conn.createChannel();
      ch.on("error", () => {});
      return ch.consume(q, () => {}).then(() => "consumed", (e) => String(e.message));
    };
    expect(await refusedConsume(crm, "studio.in")).toContain("read access to queue 'studio.in' in vhost '/studio' refused for user 'crm'");
    const ch = await crm.createChannel();
    ch.on("error", () => {});
    expect(await ch.assertQueue("crm.tmp", { durable: false }).then(() => "declared", (e) => String(e.message))).toContain("configure access to queue 'crm.tmp' in vhost '/studio' refused for user 'crm'");
    const aaa = await open("aaa");
    expect(await refusedConsume(aaa, "crm.studio")).toContain("refused for user 'aaa'");
    // topic permissions: a routing key outside the account's share is refused (the channel closes, the confirm fails)
    const studio = await open("studio");
    expect(await publishAs(studio, "draft.request", env("draft.request", "0".repeat(32), "crm", {}), "studio")).toBe(false);
    expect(await publishAs(aaa, "draft.ready", env("draft.ready", "0".repeat(32), "studio", {}), "aaa")).toBe(false);
    // kit 0.12.3: the collector may publish photos.ready, the CRM may not (it publishes photos.info)
    expect(await publishAs(aaa, "photos.ready", env("photos.ready", "0".repeat(32), "aaa", { vehicles: [], missing: [] }), "aaa")).toBe(true);
    expect(await publishAs(studio, "photos.ready", env("photos.ready", "0".repeat(32), "aaa", { vehicles: [], missing: [] }), "studio")).toBe(false);
    expect(await publishAs(aaa, "photos.info", env("photos.info", "0".repeat(32), "crm", { ref: { stockIds: ["AB123456"] } }), "aaa")).toBe(false);
    // kit 0.12.5: the collector may publish mark.result and track.event, not mark.set; STUDIO neither
    expect(await publishAs(aaa, "mark.result", env("mark.result", "0".repeat(32), "aaa", { cleared: 0 }), "aaa")).toBe(true);
    expect(await publishAs(aaa, "track.event", env("track.event", "0".repeat(32), "aaa", { inquiryId: "Q-1", customerRef: "C-1", events: [] }), "aaa")).toBe(true);
    expect(await publishAs(aaa, "mark.set", env("mark.set", "0".repeat(32), "crm", { inquiryId: "Q-1" }), "aaa")).toBe(false);
    expect(await publishAs(studio, "mark.state", env("mark.state", "0".repeat(32), "aaa", { vehicles: [] }), "studio")).toBe(false);
    const crmClient = new StudioMqClient({ connector: amqpConnector(studioAmqpSettingsFromEnv({ CRM_AMQP_URL: crmEnv.CRM_AMQP_URL, CRM_AMQP_CA: crmEnv.CRM_AMQP_CA })!), reconnect: false, log: () => {} });
    await crmClient.connect();
    const refused = await crmClient.publish("data.ready", "0".repeat(32), Buffer.from("{}")).catch((e) => e);
    expect(refused).toBeInstanceOf(MqError);
    expect(refused.code).toBe("ACCESS_REFUSED");
    expect(refused.message).toContain("write access to topic 'data.ready' in exchange 'studio.flow' in vhost '/studio' refused for user 'crm'");
    await crmClient.close();
    const crmPhotos = new StudioMqClient({ connector: amqpConnector(studioAmqpSettingsFromEnv({ CRM_AMQP_URL: crmEnv.CRM_AMQP_URL, CRM_AMQP_CA: crmEnv.CRM_AMQP_CA })!), reconnect: false, log: () => {} });
    await crmPhotos.connect();
    const notCrms = await crmPhotos.publish("photos.ready", "0".repeat(32), Buffer.from("{}")).catch((e) => e);
    expect(notCrms).toMatchObject({ code: "ACCESS_REFUSED" });
    expect(notCrms.message).toContain("write access to topic 'photos.ready' in exchange 'studio.flow' in vhost '/studio' refused for user 'crm'");
    await crmPhotos.close();
    const crmInfo = new StudioMqClient({ connector: amqpConnector(studioAmqpSettingsFromEnv({ CRM_AMQP_URL: crmEnv.CRM_AMQP_URL, CRM_AMQP_CA: crmEnv.CRM_AMQP_CA })!), reconnect: false, log: () => {} });
    await crmInfo.connect();
    const before = studioDepth("aaa.studio");
    await crmInfo.publish("photos.info", "0".repeat(32), Buffer.from("{}"));
    expect(studioDepth("aaa.studio")).toBe(before + 1);
    // kit 0.12.5: the CRM's marks reach the collector's queue
    for (const t of ["mark.set", "mark.clear", "mark.list"] as const) await crmInfo.publish(t, "0".repeat(32), Buffer.from("{}"));
    expect(studioDepth("aaa.studio")).toBe(before + 4);
    await crmInfo.close();
    // drain what this test put in the collector's and the CRM's queues (the next test starts from empty queues)
    ctl("purge_queue", "-p", "/studio", "aaa.studio");
    ctl("purge_queue", "-p", "/studio", "crm.studio");
    for (const c of [crm, aaa, studio]) await c.close().catch(() => {});
  }, 60_000);

  it("/studio: the whole chain - CRM request > STUDIO > collector > STUDIO > CRM approval > draft.released - and a malformed event to crm.studio.dlq", async () => {
    const pg: Db = await openPglite();
    await migrate(pg);
    const web = await startWebMock({ secret: "test-crm-webhook-secret-0123456789abcdef-not-real" });
    const released: Array<Record<string, unknown>> = [];
    /** request ids STUDIO has answered with draft.ready (confirmed). */
    const readySent = new Set<string>();
    const studio = await open("studio");
    const aaa = await open("aaa");
    try {
      // the stand-in collector: data.request -> data.ready (counts only; the feed is STUDIO's business)
      const ac = await aaa.createChannel();
      await ac.consume("aaa.studio", async (m) => {
        if (!m) return;
        const b = JSON.parse(m.content.toString("utf8"));
        if (b.type === "data.request") await publishAs(aaa, "data.ready", env("data.ready", b.requestId, "aaa", { feed: null, excluded: { kolon: 0, noVis: 0, noData: 0, unmapped: 0, other: 0 } }), "aaa");
        // kit 0.12.3: the photo info step - counts per vehicle, the VIS it does not know as missing
        if (b.type === "photos.info") {
          const [first, ...rest] = b.ref.stockIds as string[];
          const vehicles = [{ stockId: first, site: "kolon", lots: 1, auction: { sourcePhotos: 15, extracted: true, extractedPhotos: 12, extractedOn: "2026-10-18" }, g9: null, usable: { required: 6, notRequired: 12 }, excluded: null }];
          await publishAs(aaa, "photos.ready", env("photos.ready", b.requestId, "aaa", { vehicles, missing: rest }), "aaa");
        }
        // kit 0.12.4: the picks - what it saved, by lot and photo number
        if (b.type === "photos.extract") {
          const vehicles = (b.vehicles as Array<{ stockId: string; lot_key: string; seqs: number[] }>).map((v) => ({ ...v, total: v.seqs.length, extracted: v.seqs.length, failed: 0 }));
          await publishAs(aaa, "photos.extracted", env("photos.extracted", b.requestId, "aaa", { vehicles, missing: [] }), "aaa");
        }
        ac.ack(m);
      });
      // the stand-in STUDIO worker
      const sc = await studio.createChannel();
      await sc.consume("studio.in", async (m) => {
        if (!m) return;
        const b = JSON.parse(m.content.toString("utf8"));
        const id = b.requestId as string;
        if (b.type === "draft.request") {
          await publishAs(studio, "draft.started", env("draft.started", id, "studio", { stage: "started" }), "studio");
          await publishAs(studio, "data.request", env("data.request", id, "studio", { ref: b.ref }), "studio");
        } else if (b.type === "data.ready") {
          await publishAs(studio, "data.received", env("data.received", id, "studio", { ok: true, vehicles: 2, photos: 8, missing: 0 }), "studio");
          if (await publishAs(studio, "draft.ready", env("draft.ready", id, "studio", { draftId: "live1", previewUrl: "https://g9-web-test--c-live1.web.app", versionName: "sites/g9-web-test/versions/live1", expireTime: "2099-01-01T00:00:00.000Z", configVersion: 3, vehicles: 2, photos: 8, photosDropped: { plateMasking: 0, missing: 0 } }), "studio")) readySent.add(id);
        } else if (b.type === "draft.released") released.push(b);
        sc.ack(m);
      });
      // the CRM: a /studio client that consumes crm.studio into crm_web_drafts and publishes the CRM's two types
      const settings = studioAmqpSettingsFromEnv({ CRM_AMQP_URL: crmEnv.CRM_AMQP_URL, CRM_AMQP_CA: crmEnv.CRM_AMQP_CA })!;
      expect(settings.vhost).toBe("/studio");
      let flow: WebDraftFlow;
      const logs: string[] = [];
      const client = new StudioMqClient({ connector: amqpConnector(settings), onEvent: (e) => flow.handle(e).then(() => {}), log: (l) => logs.push(l) });
      flow = new WebDraftFlow(pg, { publisher: client, approver: new ApproveClient({ baseUrl: web.base, secret: new Secret("test-crm-webhook-secret-0123456789abcdef-not-real") }), log: (l) => logs.push(l) });
      await client.connect();
      const { row, sent } = await flow.request({ reason: "manual", ref: { photoPrefix: GLOVIS }, requestedBy: "live-test" });
      expect(sent).toBe(true);
      const repo = new WebDraftRepository(pg);
      for (let i = 0; i < 100 && (await repo.get(row.request_id))?.status !== "ready"; i++) await tick(50);
      const ready = (await repo.get(row.request_id))!;
      expect(ready).toMatchObject({ status: "ready", draft_id: "live1", counts: { received: { ok: true, vehicles: 2, photos: 8, missing: 0 }, vehicles: 2, photos: 8 } });
      expect(ready.events.map((e) => e.type)).toEqual(["draft.request", "draft.started", "data.received", "draft.ready"]);
      // the approval: the key goes to the web once; "MQ VM 전송" = draft.released in studio.in
      web.addDraft({ draftId: "live1", versionName: "sites/g9-web-test/versions/live1", configVersion: 3 });
      web.addApprover("approver@g9.test", "synthetic-live-approval-key");
      const out = await flow.approve(row.request_id, { approverEmail: "approver@g9.test", approvalKey: "synthetic-live-approval-key" });
      expect(out).toMatchObject({ ok: true, releasedSent: true, row: { status: "released", live_url: "https://g9-web-test.web.app" } });
      for (let i = 0; i < 100 && !released.length; i++) await tick(50);
      expect(released).toHaveLength(1);
      expect(released[0]).toMatchObject({ type: "draft.released", requestId: row.request_id, from: "crm", draftId: "live1", liveUrl: "https://g9-web-test.web.app" });
      expect(JSON.stringify(released)).not.toContain("synthetic-live-approval-key");
      // a malformed event from STUDIO is nacked by the CRM and lands in crm.studio.dlq
      const before = studioDepth("crm.studio.dlq");
      expect(await publishAs(studio, "draft.ready", env("draft.ready", row.request_id, "studio", { draftId: "live1", previewUrl: "http://not-https.example" }), "studio")).toBe(true);
      for (let i = 0; i < 30 && studioDepth("crm.studio.dlq") === before; i++) await tick(100);
      expect(studioDepth("crm.studio.dlq")).toBe(before + 1);
      expect(studioDepth("crm.studio")).toBe(0);
      expect(logs.some((l) => /^studio mq invalid type=draft\.ready request=[0-9a-f]{12} why=preview-url → crm\.studio\.dlq$/.test(l))).toBe(true);
      // kit 0.12.3: photos.info to the collector (aaa.studio), its photos.ready back through crm.studio into crm_photo_info
      await pg.query("INSERT INTO crm_customers (customer_id, channel, data) VALUES ('CTG-live1', 'telegram', '{}')");
      const pid = "c".repeat(32);
      const info = await flow.photosInfo({ requestId: pid, screenRequest: "req-live-0001", customerId: "CTG-live1", dispatchId: null, vis: ["KL123456", "ZZ999999"], requestedBy: "live-test" });
      expect(info).toMatchObject({ sent: true, error: null });
      const answered = await flow.waitPhotoInfo(pid, 5_000, 50);
      expect(answered).toMatchObject({ answer: { vehicles: [{ stockId: "KL123456", site: "kolon", auction: { extracted: true, extractedPhotos: 12 }, usable: { notRequired: 12 } }], missing: ["ZZ999999"] } });
      expect(answered!.answered_at).not.toBeNull();
      expect(logs.some((l) => /^studio photos\.ready request=c{12} applied vehicles=1 missing=1$/u.test(l))).toBe(true);
      // kit 0.12.4: photos.extract to the collector (aaa.studio), its photos.extracted back through crm.studio into crm_photo_picks
      const pickId = "d".repeat(32);
      const KO = "kolon|R1396|01|A|0001";
      const pick = await flow.photosExtract({ pickId, draftRequestId: "e".repeat(32), screenRequest: "req-live-0002", customerId: "CTG-live1", dispatchId: null, vehicles: [{ stockId: "KL123456", lot_key: KO, seqs: [3, 1], job: "f".repeat(32), idx: [2, 1] }], requestedBy: "live-test" });
      expect(pick).toMatchObject({ sent: true, error: null });
      for (let i = 0; i < 100 && !(await flow.picks.get(pickId))?.answered_at; i++) await tick(50);
      expect(await flow.picks.get(pickId)).toMatchObject({ answer: { vehicles: [{ stockId: "KL123456", lotKey: KO, total: 2, extracted: 2, failed: 0, seqs: [3, 1] }], missing: [], error: null } });
      expect(logs.some((l) => /^studio photos\.extracted request=d{12} applied vehicles=1 extracted=2 failed=0$/u.test(l))).toBe(true);
      await client.close();

      // the CLI: crm studio request (exit 0, confirmed) and crm studio events --once (takes what STUDIO answered)
      const dbDir = mkdtempSync(join(tmpdir(), "crm-studio-live-"));
      const out2: string[] = [];
      const log = console.log;
      console.log = (...a: unknown[]) => void out2.push(a.join(" "));
      try {
        const cliEnv = { CRM_STUDIO_AMQP_URL: crmEnv.CRM_AMQP_URL.replace("%2Fvector", "%2Fstudio"), CRM_AMQP_CA: crmEnv.CRM_AMQP_CA };
        expect(await main(["--pglite", join(dbDir, "db"), "studio", "request", "--stock-ids", "PA000001,PA000002", "--reason", "stock", "--by", "live-cli"], cliEnv)).toBe(0);
        expect(out2.at(-1)).toMatch(/^요청 [0-9a-f]{32} · 재고번호 PA000001 PA000002 \(2대\) · stock → draft\.request 보냄 \(amqps:\/\/127\.0\.0\.1:5671\/studio \(crm\)\)$/);
        // STUDIO and the collector answer the new request (draft.started · data.received · draft.ready wait in crm.studio for the CLI)
        const cliId = /^요청 ([0-9a-f]{32})/.exec(out2.at(-1)!)![1]!;
        for (let i = 0; i < 200 && !readySent.has(cliId); i++) await tick(25);
        expect(readySent.has(cliId)).toBe(true);
        expect(await main(["--pglite", join(dbDir, "db"), "studio", "events", "--once"], cliEnv)).toBe(0);
        expect(out2.at(-1)).toMatch(/^studio mq=connected received=3 invalid=0 handler_errors=0 published=0 resent=0 resend_errors=0 requested=0 ready=1 /);
        // kit 0.12.5: CRM_STUDIO_ENABLED=0 reaches the studio service too - it only receives (a mark request waiting stays
        // unsent); without it the pass sends it
        const listId = "c".repeat(32);
        const markDb = async <T>(fn: (d: Db) => Promise<T>): Promise<T> => {
          const d = await openPglite(join(dbDir, "db"));
          try {
            return await fn(d);
          } finally {
            await d.close();
          }
        };
        await markDb((d) =>
          d.query("INSERT INTO crm_mark_requests (request_id, kind, source, inquiry_id, customer_id, requested_by, created_at) VALUES ($1, 'list', 'screen', 'Q-live-0001', 'CTG-live1', 'live-cli', now() - interval '5 minutes')", [listId]),
        );
        const sentAt = () => markDb(async (d) => (await d.query<{ sent_at: Date | null }>("SELECT sent_at FROM crm_mark_requests WHERE request_id = $1", [listId])).rows[0]!.sent_at);
        expect(await main(["--pglite", join(dbDir, "db"), "studio", "events", "--once"], { ...cliEnv, CRM_STUDIO_ENABLED: "0" })).toBe(0);
        expect(out2.at(-1)).toMatch(/ published=0 /);
        expect(await sentAt()).toBeNull();
        expect(await main(["--pglite", join(dbDir, "db"), "studio", "events", "--once"], cliEnv)).toBe(0);
        expect(out2.at(-1)).toMatch(/ published=1 /);
        expect(await sentAt()).not.toBeNull();
        expect(out2.join("\n")).not.toContain(exportOf("crm").password);
      } finally {
        console.log = log;
        rmSync(dbDir, { recursive: true, force: true });
      }
    } finally {
      await studio.close().catch(() => {});
      await aaa.close().catch(() => {});
      await web.close();
      await pg.close();
    }
  }, 90_000);
});
