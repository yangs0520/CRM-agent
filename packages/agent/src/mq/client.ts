/**
 * X2 → X3 over RabbitMQ (PRD §3 R3 · D18): `AmqpSearchClient implements SearchClient`.
 *
 *   publish  exchange aaa.search (direct), routing key search.text.<release_id> (interactive lane; the batch lane adds
 *            `.batch`), persistent, mandatory, publisher-confirmed; correlation_id = message_id = request_id,
 *            reply_to = crm.search.reply, expiration = the timeout, headers = the §8.0 envelope (schema_version "2")
 *   consume  crm.search.reply (the long-running g9-crm-sync only) - declared PASSIVELY (it is created by the MQ install: crm may not write to its dead-letter
 *            exchange dlx.vector, PRD §3 D16 note 11), manual ack, prefetch; a reply is matched by correlation_id and
 *            validated with the X3 contract; unknown or late replies are acked and logged by id only; a malformed
 *            reply is nacked without requeue (→ dlx.vector → crm.search.reply.dlq)
 *   control  vector.control (topic) through an exclusive crm.control.<random> queue: manifest.published · space.ready ·
 *            release.activated → ReleaseTracker (the active release); auction.round.* → RoundTracker (경매 개시 · 종료,
 *            AAA_SEARCH_CONTRACT 1.2 §8.4)
 *
 * One connection with a confirm channel (searches) and a plain channel (control). On connection loss every pending
 * search fails at once (DISCONNECTED) and the client reconnects with backoff; a search while disconnected waits a
 * few seconds for the connection, then fails (NOT_CONNECTED). Message bodies, URLs with passwords and customer data
 * are never logged - log lines carry event names, counts, request ids and error classes.
 */
import { createHash, randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { MqEnvelope, SearchError, SearchResponse, type SearchRequest } from "@crm/contracts";
import type { SearchClient } from "../v6/ports.js";
import { CONTROL_EVENTS, RELEASE_ID_RE, type ActiveRelease, type ReleaseTracker } from "./release.js";
import { ROUND_EVENT, type RoundTracker } from "./rounds.js";
import type { AmqpSettings } from "./settings.js";
import type { z } from "zod";

export const SEARCH_EXCHANGE = "aaa.search";
export const REPLY_QUEUE = "crm.search.reply";
export const REPLY_DLQ = "crm.search.reply.dlq";
export const CONTROL_EXCHANGE = "vector.control";
export const CONTROL_QUEUE_PREFIX = "crm.control.";
/** R3: one X2 stays under 256 KiB (32 T chunks are < 100 KB). */
export const MAX_X2_BYTES = 256 * 1024;
export const DEFAULT_TIMEOUT_MS = 20_000;
export const DEFAULT_PREFETCH = 16;

export type Lane = "interactive" | "batch";
export const LANES: readonly Lane[] = ["interactive", "batch"];

/** Binding key of a release's lane: the manifest's routing key for interactive, `.batch` added for the batch lane. */
export const routingKey = (releaseId: string, lane: Lane): string => (lane === "batch" ? `search.text.${releaseId}.batch` : `search.text.${releaseId}`);
/** The AAA worker's queue of a release's lane (declared by AAA, never by the CRM). */
export const workerQueue = (releaseId: string, lane: Lane): string => `aaa.search.${releaseId}.${lane}`;

export type MqErrorCode =
  | "NOT_CONNECTED"
  | "DISCONNECTED"
  | "TIMEOUT"
  | "NO_ROUTE"
  | "NACKED"
  | "MALFORMED_REPLY"
  | "AAA_ERROR"
  | "ACCESS_REFUSED"
  | "REPLY_QUEUE_MISSING"
  | "TOPOLOGY_MISSING"
  | "TOO_LARGE"
  | "CLOSED"
  /** Kit 0.12.10 (cloud/mq-backend.ts): AAA answered a search over the 출품 창 without 출품 상태 - a collector before §8. */
  | "NO_LISTING_WINDOW";

/** A failed search or connection, with a Korean message for the screen and the operator (no secret, no body). */
export class MqError extends Error {
  override name = "MqError";
  constructor(
    readonly code: MqErrorCode,
    message: string,
    /** AAA_ERROR: the X3 error reply. */
    readonly aaa?: { status: number; code: string; detail?: string },
  ) {
    super(message);
  }
}

// ------------------------------------------------------------------ transport (amqplib's shape, faked in tests)

export interface AmqpMessage {
  content: Buffer;
  fields: { routingKey: string; exchange: string; deliveryTag: number; replyCode?: number; replyText?: string };
  properties: { correlationId?: string; messageId?: string; type?: string; contentType?: string; replyTo?: string; appId?: string; headers?: Record<string, unknown> };
}

export interface AmqpChannel {
  checkQueue(queue: string): Promise<unknown>;
  /** Passive exchange check (the /studio client: studio.flow is declared by the MQ install, never by a client). */
  checkExchange(exchange: string): Promise<unknown>;
  assertQueue(queue: string, options?: Record<string, unknown>): Promise<{ queue: string }>;
  bindQueue(queue: string, source: string, pattern: string): Promise<unknown>;
  prefetch(count: number): Promise<unknown>;
  consume(queue: string, onMessage: (msg: AmqpMessage | null) => void, options?: Record<string, unknown>): Promise<{ consumerTag: string }>;
  publish(exchange: string, routingKey: string, content: Buffer, options?: Record<string, unknown>, callback?: (err: unknown) => void): boolean;
  ack(msg: AmqpMessage): void;
  nack(msg: AmqpMessage, allUpTo?: boolean, requeue?: boolean): void;
  on(event: string, listener: (...args: any[]) => void): unknown;
  close(): Promise<void>;
}

export interface AmqpConnection {
  createConfirmChannel(): Promise<AmqpChannel>;
  createChannel(): Promise<AmqpChannel>;
  on(event: string, listener: (...args: any[]) => void): unknown;
  close(): Promise<void>;
}

export type AmqpConnector = () => Promise<AmqpConnection>;

/** The real connector: amqplib over TLS with the MQ CA only, the URL host as server name, heartbeat, connect timeout. */
export function amqpConnector(s: AmqpSettings): AmqpConnector {
  return async () => {
    const { connect } = await import("amqplib");
    const model = await connect(
      { protocol: "amqps", hostname: s.hostname, port: s.port, username: s.username, password: s.password, vhost: s.vhost, heartbeat: s.heartbeatSeconds },
      {
        ca: [s.ca],
        ...(s.servername ? { servername: s.servername } : {}),
        minVersion: "TLSv1.2",
        timeout: s.connectTimeoutMs,
        clientProperties: { connection_name: `crm-agent@${hostname()}` },
      },
    );
    return model as unknown as AmqpConnection;
  };
}

/** A broker or socket error in Korean (the AMQP reply code and text, the socket error code - never a URL). */
export function amqpErrorText(err: unknown): string {
  const e = err as { code?: unknown; message?: unknown; name?: unknown } | null;
  const msg = typeof e?.message === "string" ? e.message : String(err);
  const code = typeof e?.code === "number" || typeof e?.code === "string" ? String(e.code) : "";
  // amqplib: "Channel closed by server: 403 (ACCESS-REFUSED) with message \"ACCESS_REFUSED - read access to queue 'x' …\""
  const brokerText = /with message "([^"]{1,300})"/.exec(msg)?.[1];
  if (code === "403" || /ACCESS[-_]REFUSED/.test(msg)) {
    if (/Login was refused|authentication/i.test(msg)) return "MQ 로그인 거부 (403) — 계정 · 비밀번호가 MQ 와 다릅니다 (Cloud Shell 에서 bootstrap.sh 를 다시 실행하면 옮겨짐)";
    return `MQ 권한 거부 (403 ACCESS_REFUSED)${brokerText ? ` — ${brokerText.replace(/^ACCESS_REFUSED - /, "")}` : ""}`;
  }
  if (code === "404" || /NOT[-_]FOUND/.test(msg)) return `MQ 에 없는 대상 (404 NOT_FOUND)${brokerText ? ` — ${brokerText.replace(/^NOT_FOUND - /, "")}` : ""}`;
  if (/certificate|altnames|self[- ]signed|UNABLE_TO_VERIFY|CERT_|ERR_TLS|SSL/i.test(`${code} ${msg}`)) return `MQ TLS 인증서 확인 실패 (${code || "TLS"}) — CRM_AMQP_CA 와 주소의 호스트 이름을 확인하세요`;
  if (code === "ECONNREFUSED") return "MQ 에 연결하지 못했습니다 (연결 거부 — 브로커가 꺼져 있거나 5671 이 닫힘)";
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") return "MQ 호스트 이름을 찾지 못했습니다 (내부 DNS)";
  if (code === "ETIMEDOUT" || /ETIMEDOUT|timed? ?out/i.test(msg)) return "MQ 연결 시간 초과 — 방화벽 g9-allow-amqps 와 MQ VM 상태를 확인하세요";
  if (code === "ECONNRESET" || /closed|ECONNRESET|socket hang up/i.test(msg)) return `MQ 연결이 끊겼습니다 (${brokerText ?? (code || "closed")})`;
  return `MQ 오류 (${code || (typeof e?.name === "string" ? e.name : "Error")})`;
}

const isRefused = (err: unknown): boolean => {
  const e = err as { code?: unknown; message?: unknown } | null;
  return e?.code === 403 || (typeof e?.message === "string" && /ACCESS[-_]REFUSED/.test(e.message));
};
const isNotFound = (err: unknown): boolean => {
  const e = err as { code?: unknown; message?: unknown } | null;
  return e?.code === 404 || (typeof e?.message === "string" && /NOT[-_]FOUND/.test(e.message));
};

/** A correlation id as logs may show it (request ids are UUIDs); anything else is "-". */
const shownId = (id: unknown): string => (typeof id === "string" && /^[A-Za-z0-9._:-]{1,80}$/.test(id) ? id : "-");

// ------------------------------------------------------------------ client

export type MqState = "idle" | "connecting" | "connected" | "disconnected" | "closed";

export interface MqStatus {
  state: MqState;
  /** amqps://host:port/vhost (user) - no password. */
  target: string;
  /** When the current state began (ISO). */
  since: string | null;
  release: ActiveRelease | null;
  control: "subscribed" | "off" | "error";
  last_reply_at: string | null;
  last_error: string | null;
  sent: number;
  replies: number;
  timeouts: number;
  no_route: number;
  malformed: number;
  late: number;
  reconnects: number;
}

export interface AmqpSearchClientOptions {
  connector: AmqpConnector;
  /** For status and errors: describeAmqp(settings). */
  target?: string;
  /** Active release from vector.control; without it the control queue is not declared. */
  tracker?: ReleaseTracker | null;
  /** Round states from vector.control `auction.round.*` (needs `tracker`: it rides on the same control queue). */
  rounds?: RoundTracker | null;
  /** Per search (default 20 s): the pending promise is rejected and the message expires after it. */
  timeoutMs?: number;
  prefetch?: number;
  /** How long a search waits for a (re)connection before NOT_CONNECTED (default 5 s). */
  connectWaitMs?: number;
  /** Waits between connection attempts (default 1, 2, 5, 10, 30 s, then 30 s). */
  reconnectDelaysMs?: readonly number[];
  /** Reconnect after a lost connection (default true; `crm mq-check` uses one attempt). */
  reconnect?: boolean;
  /** The reply queue (default crm.search.reply); tests point it elsewhere to see a refusal. */
  replyQueue?: string;
  /**
   * Use a private exclusive crm.search.reply.<uuid> per connection instead of the shared queue. One-off processes
   * (`crm mq-check`, `cloud-sync --once`) set it: two consumers on crm.search.reply take each other's replies, so the
   * one that sent the request times out (seen on the VM 2026-10-12 while g9-crm-sync was running).
   */
  privateReply?: boolean;
  log?: (line: string) => void;
  now?: () => number;
}

interface Pending {
  resolve: (r: SearchResponse) => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
  release: string;
  lane: Lane;
}

type Parsed = { kind: "ok"; value: SearchResponse } | { kind: "error"; value: z.infer<typeof SearchError> } | { kind: "malformed"; why: string };


export class AmqpSearchClient implements SearchClient {
  private state: MqState = "idle";
  private since: number | null = null;
  private conn: AmqpConnection | null = null;
  private ch: AmqpChannel | null = null;
  private cc: AmqpChannel | null = null;
  private control: MqStatus["control"] = "off";
  private looping = false;
  private closed = false;
  private wake: (() => void) | null = null;
  private readonly pending = new Map<string, Pending>();
  private readonly waiters = new Set<{ resolve: () => void; reject: (e: Error) => void }>();
  private lastReplyAt: number | null = null;
  private lastError: string | null = null;
  private counts = { sent: 0, replies: 0, timeouts: 0, no_route: 0, malformed: 0, late: 0, reconnects: 0 };
  private readonly log: (line: string) => void;
  private readonly now: () => number;
  readonly timeoutMs: number;
  /** The queue replies come back to: the shared one when configured, else this connection's own exclusive queue. */
  replyQueue: string;

  constructor(private readonly opts: AmqpSearchClientOptions) {
    this.log = opts.log ?? ((line) => console.error(line));
    this.now = opts.now ?? Date.now;
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.replyQueue = opts.replyQueue ?? REPLY_QUEUE;
  }

  get tracker(): ReleaseTracker | null {
    return this.opts.tracker ?? null;
  }

  status(): MqStatus {
    const iso = (t: number | null) => (t === null ? null : new Date(t).toISOString());
    return {
      state: this.state,
      target: this.opts.target ?? "amqps://(설정)",
      since: iso(this.since),
      release: this.tracker?.current() ?? null,
      control: this.control,
      last_reply_at: iso(this.lastReplyAt),
      last_error: this.lastError,
      ...this.counts,
    };
  }

  /** Searches waiting for a reply (tests). */
  get inflight(): number {
    return this.pending.size;
  }

  /** Starts connecting in the background (the service); reconnects for as long as the client is open. */
  start(): void {
    if (this.closed || this.looping || this.state === "connected") return;
    void this.loop();
  }

  /**
   * One connection attempt, awaited (`crm mq-check`, startup checks): resolves once the reply queue is consumed,
   * rejects with an MqError that says why (login, TLS, refused reply queue, missing reply queue …).
   */
  async connect(): Promise<void> {
    if (this.closed) throw new MqError("CLOSED", "MQ 클라이언트가 닫혔습니다");
    if (this.state === "connected") return;
    if (this.looping) return this.waitConnected(this.opts.connectWaitMs ?? 5_000);
    this.setState("connecting");
    try {
      await this.open();
    } catch (err) {
      const e = this.connectError(err);
      this.lastError = e.message;
      this.setState("disconnected");
      throw e;
    }
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.wake?.();
    this.failPending(new MqError("CLOSED", "MQ 클라이언트를 닫았습니다 — 검색을 멈췄습니다"));
    for (const w of this.waiters) w.reject(new MqError("CLOSED", "MQ 클라이언트를 닫았습니다"));
    this.waiters.clear();
    const conn = this.conn;
    this.conn = null;
    this.ch = null;
    this.cc = null;
    this.setState("closed");
    await conn?.close().catch(() => {});
  }

  async search(request: SearchRequest): Promise<SearchResponse> {
    const release = request.release_id;
    const lane: Lane = request.deadline.lane;
    if (!RELEASE_ID_RE.test(release)) throw new MqError("NO_ROUTE", `release 이름이 라우팅 키가 될 수 없습니다: ${JSON.stringify(release).slice(0, 80)}`);
    const body = Buffer.from(JSON.stringify(request), "utf8");
    if (body.length > MAX_X2_BYTES) throw new MqError("TOO_LARGE", `X2 가 ${Math.round(body.length / 1024)} KiB 로 상한 256 KiB 를 넘습니다 — 청크를 나눠 보내야 합니다`);
    const id = request.request_id;
    if (this.pending.has(id)) throw new MqError("NACKED", `같은 request_id 가 이미 답을 기다리는 중입니다: ${shownId(id)}`);
    const ch = await this.channel();
    const now = this.now();
    const headers = {
      schema_version: "2" as const,
      release_id: release,
      embedder_fingerprint: request.embedder.fingerprint,
      expires_at: new Date(now + this.timeoutMs).toISOString(),
      payload_sha256: createHash("sha256").update(body).digest("hex"),
    };
    MqEnvelope.parse({ message_id: id, correlation_id: id, reply_to: this.replyQueue, type: "search.text.request.v1", content_type: "application/json", headers });
    return new Promise<SearchResponse>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.pending.delete(id)) return;
        this.counts.timeouts += 1;
        this.log(`mq timeout correlation_id=${shownId(id)} release=${release} lane=${lane}`);
        const secs = this.timeoutMs % 1000 === 0 ? String(this.timeoutMs / 1000) : (this.timeoutMs / 1000).toFixed(1);
        reject(new MqError("TIMEOUT", `AAA 가 ${secs}초 안에 답하지 않았습니다 (release ${release} · ${lane})`));
      }, this.timeoutMs);
      timer.unref?.();
      this.pending.set(id, { resolve, reject, timer, release, lane });
      this.counts.sent += 1;
      try {
        ch.publish(
          SEARCH_EXCHANGE,
          routingKey(release, lane),
          body,
          {
            persistent: true,
            mandatory: true,
            messageId: id,
            correlationId: id,
            replyTo: this.replyQueue,
            expiration: String(this.timeoutMs),
            contentType: "application/json",
            type: "search.text.request.v1",
            appId: "crm-agent",
            timestamp: Math.floor(now / 1000),
            headers,
          },
          (err) => {
            if (err) this.settle(id, new MqError("NACKED", "MQ 가 검색 요청을 받지 않았습니다 (publisher nack) — 브로커 상태를 확인하세요"));
          },
        );
      } catch (err) {
        this.settle(id, new MqError("DISCONNECTED", `검색 요청을 보내지 못했습니다 — ${amqpErrorText(err)}`));
      }
    });
  }

  // ---------------------------------------------------------------- connection

  private setState(s: MqState): void {
    if (this.state !== s) this.since = this.now();
    this.state = s;
  }

  private connectError(err: unknown): MqError {
    if (err instanceof MqError) return err;
    return new MqError(isRefused(err) ? "ACCESS_REFUSED" : "NOT_CONNECTED", amqpErrorText(err));
  }

  private async loop(): Promise<void> {
    if (this.looping) return;
    this.looping = true;
    const delays = this.opts.reconnectDelaysMs ?? [1_000, 2_000, 5_000, 10_000, 30_000];
    let attempt = 0;
    try {
      while (!this.closed) {
        this.setState("connecting");
        try {
          await this.open();
          if (attempt > 0 || this.counts.reconnects > 0) this.log(`mq connected after ${attempt} failed attempt(s)`);
          return;
        } catch (err) {
          const e = this.connectError(err);
          this.lastError = e.message;
          this.setState("disconnected");
          this.log(`mq connect failed code=${e.code}`);
          for (const w of this.waiters) w.reject(new MqError("NOT_CONNECTED", `MQ 에 연결되어 있지 않습니다 — ${e.message}`));
          this.waiters.clear();
        }
        const delay = delays[Math.min(attempt, delays.length - 1)] ?? 30_000;
        attempt += 1;
        await new Promise<void>((resolve) => {
          const t = setTimeout(() => {
            this.wake = null;
            resolve();
          }, delay);
          t.unref?.();
          this.wake = () => {
            clearTimeout(t);
            this.wake = null;
            resolve();
          };
        });
      }
    } finally {
      this.looping = false;
    }
  }

  private async open(): Promise<void> {
    const conn = await this.opts.connector();
    if (this.closed) {
      await conn.close().catch(() => {});
      throw new MqError("CLOSED", "MQ 클라이언트가 닫혔습니다");
    }
    conn.on("error", (err: unknown) => {
      this.lastError = amqpErrorText(err);
    });
    conn.on("close", (err?: unknown) => this.lost(conn, err));
    try {
      const ch = await conn.createConfirmChannel();
      ch.on("error", (err: unknown) => {
        this.lastError = amqpErrorText(err);
      });
      ch.on("close", () => {
        // a channel-level exception (refused publish, deleted queue) closes the channel: start over on a new connection
        if (this.ch === ch && this.conn === conn) void conn.close().catch(() => {});
      });
      ch.on("return", (msg: AmqpMessage) => this.returned(msg));
      try {
        if (!this.opts.privateReply) await ch.checkQueue(this.replyQueue);
        else {
          // one private reply queue per connection (no dead-lettering: crm may not write to dlx.vector)
          this.replyQueue = `${REPLY_QUEUE}.${randomUUID()}`;
          await ch.assertQueue(this.replyQueue, { exclusive: true, autoDelete: true, durable: false });
        }
      } catch (err) {
        if (isNotFound(err)) throw new MqError("REPLY_QUEUE_MISSING", `${this.replyQueue} 큐가 없습니다 — Cloud Shell 에서 bootstrap.sh 를 다시 실행해 MQ 설치를 맞추세요`);
        if (isRefused(err)) throw new MqError("ACCESS_REFUSED", `${this.replyQueue} 를 만들 권한이 없습니다 — ${amqpErrorText(err)}`);
        throw this.connectError(err);
      }
      await ch.prefetch(this.opts.prefetch ?? DEFAULT_PREFETCH);
      try {
        await ch.consume(this.replyQueue, (msg) => this.reply(ch, msg), { noAck: false });
      } catch (err) {
        throw isRefused(err) ? new MqError("ACCESS_REFUSED", `${this.replyQueue} 를 읽을 권한이 없습니다 — ${amqpErrorText(err)}`) : this.connectError(err);
      }
      this.conn = conn;
      this.ch = ch;
      await this.subscribeControl(conn);
    } catch (err) {
      this.conn = null;
      this.ch = null;
      await conn.close().catch(() => {});
      throw err;
    }
    this.lastError = null;
    this.setState("connected");
    for (const w of this.waiters) w.resolve();
    this.waiters.clear();
  }

  private async subscribeControl(conn: AmqpConnection): Promise<void> {
    const tracker = this.tracker;
    if (!tracker) return;
    try {
      const cc = await conn.createChannel();
      cc.on("error", (err: unknown) => {
        this.control = "error";
        this.log(`mq control error=${amqpErrorText(err).slice(0, 120)}`);
      });
      cc.on("close", () => {
        if (this.cc === cc) {
          this.cc = null;
          if (this.control === "subscribed") this.control = "off";
        }
      });
      const name = `${CONTROL_QUEUE_PREFIX}${randomUUID()}`;
      await cc.assertQueue(name, { exclusive: true, autoDelete: true, durable: false });
      for (const e of CONTROL_EVENTS) await cc.bindQueue(name, CONTROL_EXCHANGE, `${e}.#`);
      const rounds = this.opts.rounds ?? null;
      if (rounds) await cc.bindQueue(name, CONTROL_EXCHANGE, `${ROUND_EVENT}.#`);
      await cc.consume(
        name,
        (msg) => {
          if (!msg) return;
          const round = rounds?.handle(msg.fields.routingKey, msg.content) ?? null;
          if (round !== null) {
            if (round === "invalid") this.log(`mq control invalid event=${msg.fields.routingKey.split(".").slice(0, 3).join(".")}`);
            return;
          }
          const what = tracker.handle(msg.fields.routingKey, msg.content);
          if (what === "release.activated") this.log(`mq control release.activated release=${tracker.current().release_id}`);
          else if (what === "invalid") this.log(`mq control invalid event=${msg.fields.routingKey.split(".").slice(0, 2).join(".")}`);
        },
        { noAck: true },
      );
      this.cc = cc;
      this.control = "subscribed";
    } catch (err) {
      this.control = "error";
      this.log(`mq control subscribe failed: ${amqpErrorText(err).slice(0, 160)}`);
    }
  }

  private lost(conn: AmqpConnection, err?: unknown): void {
    if (conn !== this.conn) return;
    this.conn = null;
    this.ch = null;
    this.cc = null;
    this.control = "off";
    if (this.closed) return;
    this.lastError = err ? amqpErrorText(err) : "MQ 연결이 닫혔습니다";
    this.counts.reconnects += 1;
    this.log(`mq connection lost pending=${this.pending.size}`);
    this.failPending(new MqError("DISCONNECTED", `MQ 연결이 끊겨 검색을 멈췄습니다 — ${this.lastError}`));
    this.setState("disconnected");
    if (this.opts.reconnect !== false) void this.loop();
  }

  private waitConnected(ms: number): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const w = {
        resolve: () => {
          clearTimeout(t);
          resolve();
        },
        reject: (e: Error) => {
          clearTimeout(t);
          reject(e);
        },
      };
      const t = setTimeout(() => {
        this.waiters.delete(w);
        reject(new MqError("NOT_CONNECTED", `MQ 에 연결되어 있지 않습니다${this.lastError ? ` — ${this.lastError}` : ""}`));
      }, ms);
      t.unref?.();
      this.waiters.add(w);
    });
  }

  private async channel(): Promise<AmqpChannel> {
    if (this.closed) throw new MqError("CLOSED", "MQ 클라이언트가 닫혔습니다");
    if (this.state === "connected" && this.ch) return this.ch;
    this.start();
    await this.waitConnected(this.opts.connectWaitMs ?? 5_000);
    if (!this.ch) throw new MqError("NOT_CONNECTED", "MQ 에 연결되어 있지 않습니다");
    return this.ch;
  }

  // ---------------------------------------------------------------- replies

  private settle(id: string, result: SearchResponse | Error): void {
    const p = this.pending.get(id);
    if (!p) return;
    this.pending.delete(id);
    clearTimeout(p.timer);
    if (result instanceof Error) p.reject(result);
    else p.resolve(result);
  }

  private failPending(err: MqError): void {
    for (const id of [...this.pending.keys()]) this.settle(id, err);
  }

  private returned(msg: AmqpMessage): void {
    const id = msg.properties.correlationId ?? msg.properties.messageId;
    const p = id ? this.pending.get(id) : undefined;
    this.counts.no_route += 1;
    this.log(`mq returned correlation_id=${shownId(id)} reply=${msg.fields.replyCode ?? "-"}`);
    if (id && p) {
      this.settle(
        id,
        new MqError("NO_ROUTE", `AAA 탐색 worker 큐가 없습니다 — release ${p.release} 의 ${p.lane} 큐(${workerQueue(p.release, p.lane)})가 ${routingKey(p.release, p.lane)} 로 묶여 있지 않음`),
      );
    }
  }

  private parse(msg: AmqpMessage, id: string | undefined): Parsed {
    let json: unknown;
    try {
      json = JSON.parse(msg.content.toString("utf8"));
    } catch {
      return { kind: "malformed", why: "json" };
    }
    const version = msg.properties.headers?.schema_version;
    if (version !== undefined && version !== "2") return { kind: "malformed", why: "schema_version" };
    if (msg.properties.type === "search.text.error.v1") {
      const e = SearchError.safeParse(json);
      if (!e.success) return { kind: "malformed", why: "error-shape" };
      if (e.data.request_id !== id) return { kind: "malformed", why: "request_id" };
      return { kind: "error", value: e.data };
    }
    const r = SearchResponse.safeParse(json);
    if (!r.success) return { kind: "malformed", why: "x3-shape" };
    if (r.data.request_id !== id) return { kind: "malformed", why: "request_id" };
    return { kind: "ok", value: r.data };
  }

  private reply(ch: AmqpChannel, msg: AmqpMessage | null): void {
    if (msg === null) {
      // the broker cancelled the consumer (the reply queue was deleted): reconnect, which checks the queue again
      this.lastError = `${this.replyQueue} 소비가 브로커에서 취소되었습니다`;
      if (this.ch === ch) void this.conn?.close().catch(() => {});
      return;
    }
    const id = msg.properties.correlationId;
    const parsed = this.parse(msg, id);
    try {
      if (parsed.kind === "malformed") ch.nack(msg, false, false);
      else ch.ack(msg);
    } catch {
      // the channel closed under us: the broker redelivers the reply to the next consumer
    }
    if (parsed.kind === "malformed") {
      this.counts.malformed += 1;
      this.log(`mq reply malformed correlation_id=${shownId(id)} why=${parsed.why} → ${REPLY_DLQ}`);
      if (id && this.pending.has(id)) this.settle(id, new MqError("MALFORMED_REPLY", `AAA 답이 X3 계약(schema_version 2) 형식이 아닙니다 (${parsed.why}) — ${REPLY_DLQ} 로 보냈습니다`));
      return;
    }
    if (!id || !this.pending.has(id)) {
      this.counts.late += 1;
      this.log(`mq reply unknown correlation_id=${shownId(id)}`);
      return;
    }
    this.counts.replies += 1;
    this.lastReplyAt = this.now();
    if (parsed.kind === "error") {
      const e = parsed.value;
      this.settle(id, new MqError("AAA_ERROR", `AAA 가 오류로 답했습니다: ${e.code} (${e.status})${e.detail ? ` — ${e.detail.slice(0, 200)}` : ""}`, { status: e.status, code: e.code, ...(e.detail ? { detail: e.detail } : {}) }));
    } else this.settle(id, parsed.value);
  }
}
