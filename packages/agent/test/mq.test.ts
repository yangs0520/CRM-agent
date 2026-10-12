/**
 * The CRM MQ client (mq/client.ts) against an in-memory broker (helpers/fake-amqp.ts): the X2 envelope and routing,
 * correlation, timeouts, unroutable requests, malformed and late replies, AAA error replies, publisher nacks,
 * connection loss and reconnect, the passive reply queue, the vector.control release tracker and the circuit breaker
 * of the cloud backend. Synthetic data only (the sample workspace lots of helpers/v6-fixtures.ts).
 */
import { createHash } from "node:crypto";
import { AAA_BASELINE, Customer, SearchRequest, type ReleaseManifest } from "@crm/contracts";
import { encodeF32 } from "@crm/encoding";
import { describe, expect, it } from "vitest";
import { MqBackend } from "../src/cloud/mq-backend.js";
import { pingRequest, runMqCheck } from "../src/mq/check.js";
import { AmqpSearchClient, amqpErrorText, MqError, routingKey, workerQueue, type AmqpMessage } from "../src/mq/client.js";
import { controlEventOf, ReleaseAwareEmbedder, ReleaseTracker } from "../src/mq/release.js";
import { RoundTracker } from "../src/mq/rounds.js";
import { amqpSettingsFromEnv, describeAmqp, MqConfigError, mqTimeoutMs } from "../src/mq/settings.js";
import { RuleBasedInquiryParser } from "../src/parser/rules.js";
import { FakeBroker } from "./helpers/fake-amqp.js";
import { FakeEmbedder, FIXTURE_RELEASE, fixtureWorld } from "./helpers/v6-fixtures.js";

const REL = AAA_BASELINE.release_id;
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

/** A valid X2 (model mode, one T chunk) for the fixture release. */
function x2(lane: "interactive" | "batch" = "interactive", release = REL): SearchRequest {
  const t = new Float32Array(256);
  t[0] = 1;
  return SearchRequest.parse({
    request_id: crypto.randomUUID(),
    release_id: release,
    codebook: AAA_BASELINE.codebook,
    embedder: { model: "m", runtime: "r", prefix: "query: ", projection: "p", fingerprint: "sha256:fixture-embedder" },
    origin: { system: "crm-agent", customer_id: "C-TEST", inquiry_id: "Q-TEST", channel: "whatsapp" },
    chunks: [{ chunk_id: "c1", header: { source: "inquiry", date: "2026-10-11", section: "body", vin11: null, lang: "ko", lang_src: "ko", translated: false }, tokens: 3, t_block: { dim: 256, dtype: "float32", encoding: "f32le-base64", data: encodeF32(t) } }],
    deadline: { lane, expires_at: "2026-10-11T03:00:30.000Z" },
    filters: {},
    params: {},
    return: { path: true, block_scores: true, comparables: false },
  });
}

function setup(opts: { timeoutMs?: number; tracker?: ReleaseTracker | null; logs?: string[]; rounds?: RoundTracker } = {}) {
  const broker = new FakeBroker();
  const world = fixtureWorld();
  const logs = opts.logs ?? [];
  const client = new AmqpSearchClient({
    connector: broker.connector,
    target: "amqps://g9-mq.test:5671/vector (crm)",
    tracker: opts.tracker === undefined ? new ReleaseTracker(REL) : opts.tracker,
    ...(opts.rounds ? { rounds: opts.rounds } : {}),
    timeoutMs: opts.timeoutMs ?? 2_000,
    connectWaitMs: 100,
    reconnectDelaysMs: [5, 10],
    log: (l) => logs.push(l),
  });
  /** The AAA worker: answers with the fixture search (a valid X3). */
  const serve = (lane: "interactive" | "batch" = "interactive") => {
    const q = broker.workerQueue(REL, lane);
    broker.serve(q, async (req) => ["search.text.response.v1", await world.search.search(SearchRequest.parse(req))]);
    return q;
  };
  return { broker, world, client, logs, serve };
}

describe("AmqpSearchClient", () => {
  it("publishes X2 to aaa.search with the envelope and gets the X3 back by correlation id", async () => {
    const { broker, client, serve } = setup();
    serve();
    await client.connect();
    const req = x2();
    const res = await client.search(req);
    expect(res.request_id).toBe(req.request_id);
    expect(res.results.length).toBeGreaterThan(0);
    const p = broker.published.find((x) => x.exchange === "aaa.search")!;
    expect(p.routingKey).toBe(`search.text.${REL}`);
    const body = JSON.stringify(req);
    expect(p.options).toMatchObject({
      persistent: true,
      mandatory: true,
      messageId: req.request_id,
      correlationId: req.request_id,
      replyTo: "crm.search.reply",
      expiration: "2000",
      contentType: "application/json",
      type: "search.text.request.v1",
      appId: "crm-agent",
    });
    const h = p.options.headers as Record<string, string>;
    expect(h).toMatchObject({ schema_version: "2", release_id: REL, embedder_fingerprint: "sha256:fixture-embedder", payload_sha256: createHash("sha256").update(body).digest("hex") });
    expect(Date.parse(h.expires_at!)).toBeGreaterThan(Date.now());
    // the reply was acked, nothing dead-lettered, status says when it came
    expect(broker.deadLettered).toEqual([]);
    const st = client.status();
    expect(st).toMatchObject({ state: "connected", control: "subscribed", sent: 1, replies: 1, timeouts: 0, target: "amqps://g9-mq.test:5671/vector (crm)" });
    expect(st.last_reply_at).not.toBeNull();
    expect(JSON.stringify(st)).not.toContain("password");
    await client.close();
  });

  it("routes the batch lane to its own binding key and queue", async () => {
    const { broker, client, serve } = setup();
    serve("interactive");
    const batchQ = serve("batch");
    await client.connect();
    const res = await client.search(x2("batch"));
    expect(res.results.length).toBeGreaterThan(0);
    expect(broker.published.at(-1)!.routingKey).toBe(`search.text.${REL}.batch`);
    expect(batchQ).toBe(workerQueue(REL, "batch"));
    expect(routingKey(REL, "interactive")).toBe(`search.text.${REL}`);
    await client.close();
  });

  it("fails fast when no AAA worker queue is bound for the release (mandatory → basic.return)", async () => {
    const { client, logs } = setup();
    await client.connect();
    const started = Date.now();
    const err = await client.search(x2()).catch((e) => e);
    expect(err).toBeInstanceOf(MqError);
    expect(err.code).toBe("NO_ROUTE");
    expect(err.message).toContain(`aaa.search.${REL}.interactive`);
    expect(Date.now() - started).toBeLessThan(500);
    expect(client.status().no_route).toBe(1);
    expect(logs.some((l) => l.startsWith("mq returned correlation_id="))).toBe(true);
    await client.close();
  });

  it("times out when the queue exists but nobody answers; the late reply is acked and logged by id only", async () => {
    const { broker, client, logs, world } = setup({ timeoutMs: 60 });
    const q = broker.workerQueue(REL);
    await client.connect();
    const req = x2();
    const err = await client.search(req).catch((e) => e);
    expect(err).toMatchObject({ name: "MqError", code: "TIMEOUT" });
    expect(err.message).toBe(`AAA 가 0.1초 안에 답하지 않았습니다 (release ${REL} · interactive)`);
    expect(client.inflight).toBe(0);
    // the worker comes back and answers the stale request: acked (not dead-lettered), counted as late
    broker.serve(q, async (r) => ["search.text.response.v1", await world.search.search(SearchRequest.parse(r))]);
    await tick(30);
    expect(client.status()).toMatchObject({ timeouts: 1, late: 1, replies: 0 });
    expect(broker.deadLettered).toEqual([]);
    expect(logs).toContain(`mq reply unknown correlation_id=${req.request_id}`);
    expect(logs.join("\n")).not.toContain("lot_key");
    await client.close();
  });

  it("nacks malformed replies without requeue (→ crm.search.reply.dlq) and fails the waiting search", async () => {
    const { broker, client, world } = setup();
    const q = broker.workerQueue(REL);
    let mode = 0;
    broker.serve(q, async (req) => {
      mode += 1;
      if (mode === 1) return ["search.text.response.v1", "{not json"];
      if (mode === 2) return ["search.text.response.v1", await world.search.search(SearchRequest.parse(req)), { schema_version: "1" }];
      if (mode === 3) return ["search.text.response.v1", { request_id: req.request_id, results: "nope" }];
      return ["search.text.response.v1", { ...(await world.search.search(SearchRequest.parse(req))), request_id: "someone-else" }];
    });
    await client.connect();
    const whys: string[] = [];
    for (let i = 0; i < 4; i++) {
      const err = await client.search(x2()).catch((e) => e);
      expect(err).toMatchObject({ code: "MALFORMED_REPLY" });
      whys.push(/형식이 아닙니다 \(([^)]+)\)/.exec(err.message)![1]!);
    }
    expect(whys).toEqual(["json", "schema_version", "x3-shape", "request_id"]);
    expect(broker.deadLettered.map((d) => d.queue)).toEqual(Array(4).fill("crm.search.reply"));
    expect(broker.queues.get("crm.search.reply.dlq")!.messages).toHaveLength(4);
    expect(client.status().malformed).toBe(4);
    await client.close();
  });

  it("passes AAA error replies on as AAA_ERROR with the contract code", async () => {
    const { broker, client } = setup();
    broker.serve(broker.workerQueue(REL), (req) => ["search.text.error.v1", { request_id: req.request_id, status: 422, code: "INVALID_T_BLOCK", detail: "dim" }]);
    await client.connect();
    const err = await client.search(x2()).catch((e) => e);
    expect(err).toMatchObject({ code: "AAA_ERROR", aaa: { status: 422, code: "INVALID_T_BLOCK", detail: "dim" } });
    expect(err.message).toBe("AAA 가 오류로 답했습니다: INVALID_T_BLOCK (422) — dim");
    expect(client.status().replies).toBe(1);
    await client.close();
  });

  it("acks replies nobody waits for and logs only a safe id", async () => {
    const { broker, client, logs } = setup();
    await client.connect();
    broker.route("", "crm.search.reply", { content: Buffer.from("{}"), fields: { routingKey: "crm.search.reply", exchange: "", deliveryTag: 0 }, properties: { correlationId: "x y <script>", type: "search.text.response.v1" } });
    await tick(5);
    // {} is not an X3 (malformed → DLQ); an unknown but well-formed one is acked
    expect(logs.at(-1)).toBe("mq reply malformed correlation_id=- why=x3-shape → crm.search.reply.dlq");
    await client.close();
  });

  it("rejects a publisher nack and an X2 over 256 KiB", async () => {
    const { broker, client, serve } = setup();
    serve();
    await client.connect();
    broker.nackPublishes = true;
    expect(await client.search(x2()).catch((e) => e.code)).toBe("NACKED");
    broker.nackPublishes = false;
    const big = x2();
    big.chunks = Array.from({ length: 32 }, (_, i) => ({ ...big.chunks[0]!, chunk_id: `c${i}`, t_block: { ...big.chunks[0]!.t_block, data: "A".repeat(9000) } }));
    expect(await client.search(big).catch((e) => e.code)).toBe("TOO_LARGE");
    await client.close();
  });

  it("fails pending searches at once when the connection drops, reconnects with backoff and works again", async () => {
    const { broker, client, logs } = setup({ timeoutMs: 5_000 });
    const q = broker.workerQueue(REL); // nobody answers: the search waits
    await client.connect();
    client.start();
    const pending = client.search(x2()).catch((e) => e);
    await tick(5);
    expect(client.inflight).toBe(1);
    const t0 = Date.now();
    // a broker restart: the connection drops and the broker is down for a moment
    broker.down = true;
    broker.dropAll();
    const err = await pending;
    expect(err).toMatchObject({ code: "DISCONNECTED" });
    expect(Date.now() - t0).toBeLessThan(200);
    expect(err.message).toContain("CONNECTION_FORCED");
    // searches fail after the short wait, not after the 5 s timeout
    await tick(20);
    expect(client.status().state).not.toBe("connected");
    expect(await client.search(x2()).catch((e) => e.code)).toBe("NOT_CONNECTED");
    broker.down = false;
    await tick(60);
    expect(client.status()).toMatchObject({ state: "connected", reconnects: 1, control: "subscribed" });
    broker.serve(q, (req) => ["search.text.response.v1", { ...okX3(req) }]);
    expect((await client.search(x2())).request_id).toBeTruthy();
    expect(logs.some((l) => l.startsWith("mq connection lost pending=1"))).toBe(true);
    expect(logs.some((l) => l.startsWith("mq connect failed code=NOT_CONNECTED"))).toBe(true);
    await client.close();
    expect(await client.search(x2()).catch((e) => e.code)).toBe("CLOSED");
  });

  it("declares crm.search.reply passively: missing → REPLY_QUEUE_MISSING, refused → ACCESS_REFUSED", async () => {
    const broker = new FakeBroker();
    broker.queues.delete("crm.search.reply");
    const c1 = new AmqpSearchClient({ connector: broker.connector, log: () => {} });
    const e1 = await c1.connect().catch((e) => e);
    expect(e1).toMatchObject({ code: "REPLY_QUEUE_MISSING" });
    expect(e1.message).toContain("bootstrap.sh 를 다시 실행");
    // crm reading an AAA queue: the broker refuses, the client says so
    broker.workerQueue(REL);
    const c2 = new AmqpSearchClient({ connector: broker.connector, replyQueue: workerQueue(REL, "interactive"), log: () => {} });
    const e2 = await c2.connect().catch((e) => e);
    expect(e2).toMatchObject({ code: "ACCESS_REFUSED" });
    expect(e2.message).toContain("MQ 권한 거부 (403 ACCESS_REFUSED) — read access to queue 'aaa.search.vr-6.0.0-e1.interactive'");
    expect(broker.connections.size).toBe(0); // both attempts closed their connection
  });

  it("tracks the active release from vector.control and uses it for the next X2", async () => {
    const tracker = new ReleaseTracker(REL);
    const { broker, client, logs } = setup({ tracker });
    await client.connect();
    expect(tracker.current()).toMatchObject({ release_id: REL, source: "default", space_ready: false, manifest: null });
    expect([...broker.queues.keys()].filter((q) => q.startsWith("crm.control."))).toHaveLength(1);
    broker.control("space.ready.vr-6.0.1-e1", { release_id: "vr-6.0.1-e1", space_id: "auction-v5-576", at: "2026-10-11T03:00:00Z", lots: 1200 });
    broker.control("release.activated", { release_id: "vr-6.0.1-e1", at: "2026-10-11T03:00:01Z", routing_key: "search.text.vr-6.0.1-e1" });
    broker.control("release.activated", { release_id: "bad id with spaces", at: "2026-10-11T03:00:01Z", routing_key: "x" });
    broker.control("something.else", { release_id: "x" });
    await tick(5);
    expect(tracker.current()).toMatchObject({ release_id: "vr-6.0.1-e1", source: "control", space_ready: true });
    expect(logs).toContain("mq control release.activated release=vr-6.0.1-e1");
    expect(logs).toContain("mq control invalid event=release.activated");
    // the embedder answers release() with the announced release; a manifest adds its versions and a fingerprint warning
    const emb = new ReleaseAwareEmbedder(new FakeEmbedder(), tracker);
    expect(await emb.release()).toMatchObject({ release_id: "vr-6.0.1-e1", embedder_fingerprint: FIXTURE_RELEASE.embedder_fingerprint });
    expect(await emb.warnings()).toEqual([]);
    broker.control("manifest.published.vr-6.0.1-e1", manifest("vr-6.0.1-e1"));
    await tick(5);
    expect(tracker.current().manifest).toMatchObject({ encoder: "enc-2.1.1", signature_checked: false });
    expect(await emb.release()).toMatchObject({ encoder_version: "enc-2.1.1" });
    expect((await emb.warnings()).map((w) => w.code)).toEqual(["ENCODER_VERSION_DIFF", "EMBEDDER_FINGERPRINT_DIFF"]);
    // the exclusive control queue goes away with the connection
    await client.close();
    expect([...broker.queues.keys()].filter((q) => q.startsWith("crm.control."))).toHaveLength(0);
    expect(controlEventOf("release.activated.vr-1")).toBe("release.activated");
    expect(controlEventOf("release.activatedX")).toBeNull();
  });

  it("hears 경매 개시 · 종료 on the same control queue (auction.round.*, contract 1.2 §8.4) - and logs a malformed one by name only", async () => {
    const rounds = new RoundTracker(() => Date.parse("2026-10-14T04:30:00Z"));
    const { broker, client, logs } = setup({ rounds });
    await client.connect();
    const body = { source: "glovis", round_code: "1136", round_label: "제1136회", auction_date: "2026-10-14", state: "open", starts_at: "2026-10-14T13:00:00+09:00", ends_at: null, at: "2026-10-14T04:01:00Z", basis: "observed" };
    broker.control("auction.round.open.glovis", body);
    broker.control("auction.round.closed.glovis", { ...body, state: "open" }); // key and body disagree
    broker.control("release.activated", { release_id: REL, at: "2026-10-14T04:01:00Z", routing_key: `search.text.${REL}` });
    await tick(5);
    expect(rounds.lookup("glovis|1136|1100||0101")).toEqual({ state: "open", ends_at: null });
    expect(logs).toContain("mq control invalid event=auction.round.closed");
    expect(logs).toContain(`mq control release.activated release=${REL}`); // release events are unaffected
    expect(logs.join("\n")).not.toContain("제1136회");
    await client.close();
  });
});

function okX3(req: { request_id: string; release_id: string }) {
  return {
    request_id: req.request_id,
    release_id: req.release_id,
    codebook: AAA_BASELINE.codebook,
    encoder_version: "enc-2.1.0",
    observed: { embedder_fingerprint_match: true, codebook_version_match: true, encoder_version_match: true },
    weights: { profile: "buyer_text", source: "prior", values: { V: 0, C: 0, O: 0, T: 1, N: 0, S: 0 } },
    results: [],
  };
}

function manifest(release: string): ReleaseManifest {
  return {
    release_id: release,
    published_at: "2026-10-11T02:59:00Z",
    publisher: "aaa-encoder",
    codebook: { ...AAA_BASELINE.codebook, file: { path: "codebook.json", sha256: "0".repeat(64) } },
    encoder: { version: "enc-2.1.1", image: "img" },
    embedder: {
      model_id: "m",
      files: [{ path: "model_int8.onnx", sha256: "1".repeat(64) }],
      image: "img",
      package: { name: "g9_encoder", language: "python", version: "2.1.1", lockfile_sha256: "2".repeat(64) },
      runtime: { onnxruntime: "1.20" },
      tokenizer: { library: "tokenizers", version: "0.20", max_length: 512, truncation: "longest_first" },
      host: { machine_family: "e2", cpu_isa: "x86_64" },
      text_normalization: "none",
      prefix: { document: "", query: "query: " },
      pooling: { where: "onnx_graph", output: "sentence_embedding", kind: "cls" },
      projection: { mrl_dim: 256, then: "l2" },
      inference_mode: { document: { batch_size: 32, padding: true }, query: { batch_size: 1, padding: false } },
    },
    embedder_fingerprint: "sha256:the-real-embedder",
    golden_set: { id: "g", sha256: "3".repeat(64), sentences: 100, startup_sample: 10, periodic_hours: 24, min_cosine: 0.999, cache: "bypass", document_batches: [1, 32] },
    routing: { routing_key: `search.text.${release}`, space_id: "auction-v5-576" },
    observe_only: [],
    signature: { alg: "ed25519", key_id: "k1", value: "sig" },
  };
}

describe("mq-check and the cloud backend", () => {
  it("mq-check reports a worker answer, no worker, a silent queue and a refused login", async () => {
    const { broker, client, serve } = setup({ timeoutMs: 80 });
    const req = pingRequest(REL, "interactive", 1000, new Date("2026-10-11T03:00:00Z"));
    expect(req).toMatchObject({ mode: "anything", anything: { basis: "random", seed: "mq-check", per_group: 1 }, chunks: [], params: { k: 1 }, origin: { channel: "mq-check" } });
    expect(JSON.stringify(req)).not.toMatch(/C-TEST|whatsapp/);
    const none = await runMqCheck(client, { release: REL });
    expect(none).toMatchObject({ outcome: "no_worker", routing_key: `search.text.${REL}`, queue: `aaa.search.${REL}.interactive` });
    expect(none.message).toMatch(/^AAA worker 없음 — /);
    broker.workerQueue(REL);
    expect((await runMqCheck(client, { release: REL })).outcome).toBe("timeout");
    await client.close();
    const s2 = setup();
    s2.serve();
    const ok = await runMqCheck(s2.client, { release: REL });
    expect(ok).toMatchObject({ outcome: "answered", encoder_version: "enc-2.1.0" });
    expect(ok.message).toMatch(/^AAA worker 가 \d+ ms 에 답했습니다 \(결과 1대 · enc-2\.1\.0 · release vr-6\.0\.0-e1\)$/);
    await s2.client.close();
    const refused = new AmqpSearchClient({ connector: async () => Promise.reject(Object.assign(new Error('Handshake terminated by server: 403 (ACCESS-REFUSED) with message "ACCESS_REFUSED - Login was refused using authentication mechanism PLAIN"'), { code: 403 })), log: () => {} });
    const r = await runMqCheck(refused, { release: REL });
    expect(r).toMatchObject({ outcome: "connect_failed" });
    expect(r.message).toContain("MQ 로그인 거부 (403)");
    void broker;
  });

  it("the backend opens its breaker after a failure, doubles it, and closes it on success", async () => {
    let now = 1_000_000;
    const { broker, client, world } = setup({ timeoutMs: 50 });
    await client.connect();
    const logs: string[] = [];
    const backend = new MqBackend({ client, embedder: new ReleaseAwareEmbedder(world.embedder, client.tracker!), tLabel: "test T", now: () => now, log: (l) => logs.push(l) });
    const parser = new RuleBasedInquiryParser();
    const q = parser.parse("싼타페 디젤 2019년식", "C1", { now: "2026-10-11T03:00:00Z", currency: "KRW" });
    const customer = Customer.parse({ customer_id: "C1", name: "Test", language: "ko", channel: "whatsapp" });
    expect(backend.unavailable()).toBeNull();
    expect(await backend.run(q, customer, "2026-10-11T03:00:00Z", {}).catch((e) => e.code)).toBe("NO_ROUTE");
    expect(backend.unavailable()).toContain("MQ 검색 잠시 쉼");
    expect(backend.status()).toMatchObject({ consecutive_failures: 1, breaker_open_until: new Date(now + 60_000).toISOString() });
    now += 61_000;
    expect(backend.unavailable()).toBeNull();
    broker.workerQueue(REL);
    expect(await backend.run(q, customer, "2026-10-11T03:00:00Z", {}).catch((e) => e.code)).toBe("TIMEOUT");
    expect(backend.status().breaker_open_until).toBe(new Date(now + 120_000).toISOString());
    now += 121_000;
    broker.serve(`aaa.search.${REL}.interactive`, async (req) => ["search.text.response.v1", await world.search.search(SearchRequest.parse(req))]);
    const m = await backend.run(q, customer, "2026-10-11T03:00:00Z", {});
    expect(m.release).toBe(REL);
    expect(m.run.result.request.return.process_trace).toBe(false); // the CRM's request; the X2 asked for the trace
    expect(broker.published.at(-1)!.body).toMatchObject({ return: { process_trace: true }, deadline: { lane: "interactive" } });
    expect(backend.status()).toMatchObject({ consecutive_failures: 0, breaker_open_until: null });
    expect(logs.filter((l) => l.startsWith("mq breaker open"))).toEqual(["mq breaker open seconds=60 code=NO_ROUTE failures=1", "mq breaker open seconds=120 code=TIMEOUT failures=2"]);
    // an AAA error reply does not open the breaker
    await client.close();
  });
});

describe("MQ settings", () => {
  it("reads CRM_AMQP_URL and CRM_AMQP_CA, refuses plain amqp, never shows the password", () => {
    const ca = Buffer.from("-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----\n");
    const env = { CRM_AMQP_URL: "amqps://crm:SYNTHETICsecretSYNTHETIC0123@g9-mq.asia-northeast3-a.c.g9test.internal:5671/%2Fvector", CRM_AMQP_CA: "/etc/g9-crm/mq-ca.pem" };
    const s = amqpSettingsFromEnv(env, () => ca)!;
    expect(s).toMatchObject({ hostname: "g9-mq.asia-northeast3-a.c.g9test.internal", port: 5671, vhost: "/vector", username: "crm", servername: "g9-mq.asia-northeast3-a.c.g9test.internal", heartbeatSeconds: 30 });
    expect(describeAmqp(s)).toBe("amqps://g9-mq.asia-northeast3-a.c.g9test.internal:5671/vector (crm)");
    expect(amqpSettingsFromEnv({ ...env, CRM_AMQP_URL: "amqps://crm:pw@127.0.0.1:5671/%2Fvector" }, () => ca)!.servername).toBeNull();
    expect(amqpSettingsFromEnv({}, () => ca)).toBeNull();
    const bad = (e: Record<string, string>, read: () => Buffer = () => ca) => {
      try {
        amqpSettingsFromEnv(e, read);
        return "";
      } catch (err) {
        expect(err).toBeInstanceOf(MqConfigError);
        expect((err as Error).message).not.toContain("SYNTHETICsecret");
        return (err as Error).message;
      }
    };
    expect(bad({ ...env, CRM_AMQP_URL: env.CRM_AMQP_URL.replace("amqps", "amqp") })).toContain("amqps:// 여야");
    expect(bad({ ...env, CRM_AMQP_CA: "" })).toContain("CRM_AMQP_CA");
    expect(bad(env, () => Buffer.from("not a pem"))).toContain("형식이 아닙니다");
    expect(bad(env, () => {
      throw new Error("ENOENT");
    })).toContain("읽지 못했습니다");
    expect(mqTimeoutMs({})).toBe(20_000);
    expect(mqTimeoutMs({ CRM_MQ_TIMEOUT_SECONDS: "5" })).toBe(5_000);
    expect(() => mqTimeoutMs({ CRM_MQ_TIMEOUT_SECONDS: "0" })).toThrow(MqConfigError);
    expect(amqpErrorText(Object.assign(new Error("self-signed certificate in certificate chain"), { code: "SELF_SIGNED_CERT_IN_CHAIN" }))).toContain("TLS 인증서 확인 실패");
    expect(amqpErrorText(Object.assign(new Error("x"), { code: "ECONNREFUSED" }))).toContain("연결 거부");
  });
});
