/**
 * The CRM's client of the MQ VM's vhost /studio (contract g9-studio/1 A, PRD §3 D27): it publishes draft.request and
 * draft.released to the topic exchange studio.flow and, in the `crm studio events` service, consumes crm.studio.
 *
 *   connect  amqps with the MQ CA (mq/client.ts amqpConnector), account crm, vhost /studio. The client declares
 *            nothing: studio.flow and crm.studio are checked PASSIVELY (the CRM kit's MQ install declares them; crm has
 *            configure '^$' on /studio)
 *   publish  confirm channel, mandatory, persistent, application/json, message_id = random 32 hex, correlation_id =
 *            requestId, type = routing key, app_id crm, timestamp. A returned (unroutable) message, a broker nack, a
 *            closed channel or no confirm within 10 s is an error for the caller (the row stays "to be sent again").
 *            A type kit 0.12.3 added (photos.info) that an MQ VM set up by an older kit neither lets crm write nor binds
 *            to a queue says so: MQ_VM_OLD (bootstrap.sh with the 0.12.3 kit); kit 0.12.5's marks (mark.set · mark.clear ·
 *            mark.list) likewise: MQ_VM_OLD_0125 (bootstrap.sh with the 0.12.5 kit)
 *   consume  manual ack, prefetch 4, one message at a time in arrival order. A message that is not the contract, or
 *            whose handler still throws after three more tries (1, 5, 15 s - a database restart), is logged in one line
 *            (type and reason or error class - never the body) and nacked without requeue -> dlx.studio ->
 *            crm.studio.dlq. Duplicates are the handler's business (idempotent)
 *
 * On connection loss pending publishes fail at once (DISCONNECTED) and the client reconnects with backoff (1, 2, 5,
 * 10, 30 s). Passwords, bodies and URLs with credentials are never logged.
 */
import { MqError, amqpErrorText, type AmqpChannel, type AmqpConnection, type AmqpConnector, type AmqpMessage, type MqState } from "../mq/client.js";
import { CRM_STUDIO_DLQ, CRM_STUDIO_QUEUE, newStudioMessageId, parseCrmInbound, STUDIO_REQUEST_ID_RE, STUDIO_EXCHANGE, STUDIO_PREFETCH, type CrmInbound, type StudioType } from "./contract.js";

export const PUBLISH_TIMEOUT_MS = 10_000;
/**
 * A handler that throws is tried again after these waits before its message is dead-lettered (about 7 minutes in all -
 * a database restart outlasts 21 s, and the collector sends a track.event once: crm.studio.dlq is never read again).
 * Deliveries are handled one by one, so the others wait meanwhile: the prefetched four failing in a row (about 27
 * minutes) stay under RabbitMQ's 30-minute consumer timeout.
 */
export const HANDLER_RETRY_DELAYS_MS: readonly number[] = [1_000, 5_000, 15_000, 30_000, 60_000, 120_000, 180_000];

export interface StudioMqStatus {
  state: MqState;
  /** amqps://host:port/studio (user) - no password. */
  target: string;
  since: string | null;
  /** Whether crm.studio is consumed (the events service) or the client only publishes (the admin screen). */
  consuming: boolean;
  last_error: string | null;
  last_event_at: string | null;
  published: number;
  returned: number;
  received: number;
  invalid: number;
  handler_errors: number;
  reconnects: number;
}

export interface StudioMqClientOptions {
  connector: AmqpConnector;
  /** For status and errors: describeAmqp(settings). */
  target?: string;
  /** Consume crm.studio and hand each valid message here (the events service); without it the client only publishes. */
  onEvent?: (event: CrmInbound) => Promise<void>;
  /** How long a publish waits for a (re)connection before NOT_CONNECTED (default 5 s). */
  connectWaitMs?: number;
  reconnectDelaysMs?: readonly number[];
  /** Reconnect after a lost connection (default true; one-shot CLI commands use one attempt). */
  reconnect?: boolean;
  publishTimeoutMs?: number;
  /** Waits before each new attempt of a handler that threw (default HANDLER_RETRY_DELAYS_MS; [] = dead-letter at once). */
  handlerRetryDelaysMs?: readonly number[];
  log?: (line: string) => void;
  now?: () => number;
}

interface PendingPublish {
  resolve: () => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
  returned: boolean;
  type: StudioType;
}

const isRefused = (err: unknown): boolean => {
  const e = err as { code?: unknown; message?: unknown } | null;
  return e?.code === 403 || (typeof e?.message === "string" && /ACCESS[-_]REFUSED/.test(e.message));
};
const isNotFound = (err: unknown): boolean => {
  const e = err as { code?: unknown; message?: unknown } | null;
  return e?.code === 404 || (typeof e?.message === "string" && /NOT[-_]FOUND/.test(e.message));
};
/** The types kit 0.12.3 added to what the crm account publishes (setup_mq_vm.sh topic permission, definitions.json bindings). */
const NEW_IN_0123: ReadonlySet<StudioType> = new Set<StudioType>(["photos.info", "photos.extract"]);
/** A publish of one of them refused (403) or returned (no queue): the MQ VM still has an older kit's settings. */
export const MQ_VM_OLD = "MQ VM 설정이 옛 판입니다 — Cloud Shell 에서 0.12.3 키트로 bootstrap.sh 를 다시 실행하세요";
/** The types kit 0.12.5 added (the marks - mark.set · mark.clear · mark.list to the collector's aaa.studio). */
const NEW_IN_0125: ReadonlySet<StudioType> = new Set<StudioType>(["mark.set", "mark.clear", "mark.list"]);
/** A publish of one of them refused (403) or returned (no queue): the MQ VM was set up by a kit before 0.12.5. */
export const MQ_VM_OLD_0125 = "MQ VM 설정이 옛 판입니다 — Cloud Shell 에서 0.12.5 키트로 bootstrap.sh 를 다시 실행하세요";

/** The first 12 hex digits of a request id for logs ("-" for anything else). */
export const shortRequestId = (id: unknown): string => (typeof id === "string" && STUDIO_REQUEST_ID_RE.test(id) ? id.slice(0, 12) : "-");

export class StudioMqClient {
  private state: MqState = "idle";
  private since: number | null = null;
  private conn: AmqpConnection | null = null;
  private ch: AmqpChannel | null = null;
  private looping = false;
  private closed = false;
  private wake: (() => void) | null = null;
  private chain: Promise<void> = Promise.resolve();
  private readonly pending = new Map<string, PendingPublish>();
  private readonly waiters = new Set<{ resolve: () => void; reject: (e: Error) => void }>();
  private readonly pauses = new Set<() => void>();
  /** Channels that closed: a handler retry on one of them stops (the broker redelivers its unacked messages). */
  private readonly deadChannels = new WeakSet<AmqpChannel>();
  private lastError: string | null = null;
  private lastEventAt: number | null = null;
  private counts = { published: 0, returned: 0, received: 0, invalid: 0, handler_errors: 0, reconnects: 0 };
  private readonly log: (line: string) => void;
  private readonly now: () => number;

  constructor(private readonly opts: StudioMqClientOptions) {
    this.log = opts.log ?? ((line) => console.error(line));
    this.now = opts.now ?? Date.now;
  }

  status(): StudioMqStatus {
    const iso = (t: number | null) => (t === null ? null : new Date(t).toISOString());
    return {
      state: this.state,
      target: this.opts.target ?? "amqps://(설정)/studio",
      since: iso(this.since),
      consuming: !!this.opts.onEvent,
      last_error: this.lastError,
      last_event_at: iso(this.lastEventAt),
      ...this.counts,
    };
  }

  /** Starts connecting in the background; reconnects for as long as the client is open. */
  start(): void {
    if (this.closed || this.looping || this.state === "connected") return;
    void this.loop();
  }

  /** One connection attempt, awaited; rejects with an MqError that says why. */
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
    for (const p of [...this.pauses]) p();
    this.failPending(new MqError("CLOSED", "MQ 클라이언트를 닫았습니다"));
    for (const w of this.waiters) w.reject(new MqError("CLOSED", "MQ 클라이언트를 닫았습니다"));
    this.waiters.clear();
    const conn = this.conn;
    this.conn = null;
    this.ch = null;
    this.setState("closed");
    await this.chain.catch(() => {});
    await conn?.close().catch(() => {});
  }

  /**
   * Publish one message to studio.flow with routing key = type and wait for the broker's confirm. Rejects with an
   * MqError: NO_ROUTE (returned - no queue bound), NACKED, DISCONNECTED, NOT_CONNECTED, TIMEOUT, ACCESS_REFUSED.
   */
  async publish(type: StudioType, requestId: string, body: Buffer): Promise<void> {
    if (!STUDIO_REQUEST_ID_RE.test(requestId)) throw new RangeError("requestId must be 32 lowercase hex digits");
    const ch = await this.channel();
    const messageId = newStudioMessageId();
    const now = this.now();
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => this.settle(messageId, new MqError("TIMEOUT", `MQ 가 ${type} 를 ${(this.opts.publishTimeoutMs ?? PUBLISH_TIMEOUT_MS) / 1000}초 안에 확인하지 않았습니다`)), this.opts.publishTimeoutMs ?? PUBLISH_TIMEOUT_MS);
      timer.unref?.();
      this.pending.set(messageId, { resolve, reject, timer, returned: false, type });
      try {
        ch.publish(
          STUDIO_EXCHANGE,
          type,
          body,
          { persistent: true, mandatory: true, contentType: "application/json", messageId, correlationId: requestId, type, appId: "crm", timestamp: Math.floor(now / 1000) },
          (err) => {
            const p = this.pending.get(messageId);
            if (!p) return;
            // a refused topic write closes the channel (403, reported on the channel's error event): say so
            if (err) this.settle(messageId, /403|ACCESS/.test(this.lastError ?? "") ? new MqError("ACCESS_REFUSED", `MQ 가 ${type} 를 거절했습니다 — ${this.lastError}`) : new MqError("NACKED", `MQ 가 ${type} 를 받지 않았습니다 (${this.lastError ?? "nack · 채널 닫힘"})`));
            else if (p.returned) this.settle(messageId, new MqError("NO_ROUTE", `${type} 를 받을 큐가 없습니다 (${STUDIO_EXCHANGE} 에 묶인 큐 없음 — MQ VM 에 /studio 토폴로지가 있는지 확인: bootstrap.sh 다시 실행)`));
            else {
              this.counts.published += 1;
              this.settle(messageId, null);
            }
          },
        );
      } catch (err) {
        this.settle(messageId, new MqError("DISCONNECTED", `${type} 를 보내지 못했습니다 — ${amqpErrorText(err)}`));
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
          if (attempt > 0 || this.counts.reconnects > 0) this.log(`studio mq connected after ${attempt} failed attempt(s)`);
          return;
        } catch (err) {
          const e = this.connectError(err);
          this.lastError = e.message;
          this.setState("disconnected");
          this.log(`studio mq connect failed code=${e.code}`);
          for (const w of this.waiters) w.reject(new MqError("NOT_CONNECTED", `MQ(/studio)에 연결되어 있지 않습니다 — ${e.message}`));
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
        this.deadChannels.add(ch);
        // a channel-level exception (a refused publish or consume, a deleted queue) closes the channel: start over
        if (this.ch === ch && this.conn === conn) {
          this.failPending(new MqError(/403|ACCESS/.test(this.lastError ?? "") ? "ACCESS_REFUSED" : "DISCONNECTED", `MQ(/studio) 채널이 닫혔습니다 — ${this.lastError ?? "닫힘"}`));
          void conn.close().catch(() => {});
        }
      });
      ch.on("return", (msg: AmqpMessage) => {
        this.counts.returned += 1;
        const id = msg.properties.messageId;
        const p = id ? this.pending.get(id) : undefined;
        if (p) p.returned = true;
        this.log(`studio mq returned type=${msg.fields.routingKey.slice(0, 20)} request=${shortRequestId(msg.properties.correlationId)} reply=${msg.fields.replyCode ?? "-"}`);
      });
      try {
        await ch.checkExchange(STUDIO_EXCHANGE);
      } catch (err) {
        if (isNotFound(err)) throw new MqError("TOPOLOGY_MISSING", `${STUDIO_EXCHANGE} 교환기가 없습니다 — MQ VM 에 /studio 토폴로지가 없음 (Cloud Shell 에서 bootstrap.sh 를 다시 실행)`);
        throw this.connectError(err);
      }
      if (this.opts.onEvent) {
        try {
          await ch.checkQueue(CRM_STUDIO_QUEUE);
        } catch (err) {
          if (isNotFound(err)) throw new MqError("TOPOLOGY_MISSING", `${CRM_STUDIO_QUEUE} 큐가 없습니다 — Cloud Shell 에서 bootstrap.sh 를 다시 실행해 MQ 설치를 맞추세요`);
          throw this.connectError(err);
        }
        await ch.prefetch(STUDIO_PREFETCH);
        try {
          await ch.consume(CRM_STUDIO_QUEUE, (msg) => this.deliver(ch, msg), { noAck: false });
        } catch (err) {
          throw isRefused(err) ? new MqError("ACCESS_REFUSED", `${CRM_STUDIO_QUEUE} 를 읽을 권한이 없습니다 — ${amqpErrorText(err)}`) : this.connectError(err);
        }
      }
      this.conn = conn;
      this.ch = ch;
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

  private lost(conn: AmqpConnection, err?: unknown): void {
    if (conn !== this.conn) return;
    this.conn = null;
    if (this.ch) this.deadChannels.add(this.ch);
    this.ch = null;
    if (this.closed) return;
    this.lastError = err ? amqpErrorText(err) : this.lastError ?? "MQ 연결이 닫혔습니다";
    this.counts.reconnects += 1;
    this.log(`studio mq connection lost pending=${this.pending.size}`);
    this.failPending(new MqError("DISCONNECTED", `MQ(/studio) 연결이 끊겼습니다 — ${this.lastError}`));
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
        reject(new MqError("NOT_CONNECTED", `MQ(/studio)에 연결되어 있지 않습니다${this.lastError ? ` — ${this.lastError}` : ""}`));
      }, ms);
      t.unref?.();
      this.waiters.add(w);
    });
  }

  private async channel(): Promise<AmqpChannel> {
    if (this.closed) throw new MqError("CLOSED", "MQ 클라이언트가 닫혔습니다");
    if (this.state === "connected" && this.ch) return this.ch;
    if (this.opts.reconnect === false && !this.looping) await this.connect();
    else {
      this.start();
      // the loop may be sleeping in its back-off (up to 30 s after a long outage): a publish tries to connect now
      this.wake?.();
      await this.waitConnected(this.opts.connectWaitMs ?? 5_000);
    }
    if (!this.ch) throw new MqError("NOT_CONNECTED", "MQ(/studio)에 연결되어 있지 않습니다");
    return this.ch;
  }

  private settle(messageId: string, err: Error | null): void {
    const p = this.pending.get(messageId);
    if (!p) return;
    this.pending.delete(messageId);
    clearTimeout(p.timer);
    // a 0.12.3 (0.12.5) type refused by the topic permission or returned for want of a binding: the MQ VM's settings are older
    const old = NEW_IN_0123.has(p.type) ? MQ_VM_OLD : NEW_IN_0125.has(p.type) ? MQ_VM_OLD_0125 : null;
    if (err instanceof MqError && old && (err.code === "ACCESS_REFUSED" || err.code === "NO_ROUTE")) {
      err = new MqError(err.code, `${old} (${p.type} ${err.code === "NO_ROUTE" ? "를 받을 큐 없음" : "쓰기 권한 없음"})`);
    }
    if (err) {
      this.log(`studio mq publish failed type=${p.type} code=${err instanceof MqError ? err.code : err.name}`);
      p.reject(err);
    } else p.resolve();
  }

  private failPending(err: MqError): void {
    for (const id of [...this.pending.keys()]) this.settle(id, err);
  }

  // ---------------------------------------------------------------- consuming

  private deliver(ch: AmqpChannel, msg: AmqpMessage | null): void {
    if (msg === null) {
      // the broker cancelled the consumer (crm.studio deleted): reconnect, which checks the queue again
      this.lastError = `${CRM_STUDIO_QUEUE} 소비가 브로커에서 취소되었습니다`;
      if (this.ch === ch) void this.conn?.close().catch(() => {});
      return;
    }
    // one message at a time, in arrival order (the state machine of a request sees its events in order)
    this.chain = this.chain.then(() => this.handle(ch, msg));
  }

  private async handle(ch: AmqpChannel, msg: AmqpMessage): Promise<void> {
    this.counts.received += 1;
    const parsed = parseCrmInbound(msg);
    const settle = (ok: boolean) => {
      try {
        if (ok) ch.ack(msg);
        else ch.nack(msg, false, false);
      } catch {
        // the channel closed under us: the broker redelivers the message to the next consumer
      }
    };
    if (!parsed.ok) {
      this.counts.invalid += 1;
      this.log(`studio mq invalid type=${msg.fields.routingKey.slice(0, 20)} request=${shortRequestId(msg.properties.correlationId)} why=${parsed.why} → ${CRM_STUDIO_DLQ}`);
      settle(false);
      return;
    }
    const retries = this.opts.handlerRetryDelaysMs ?? HANDLER_RETRY_DELAYS_MS;
    for (let attempt = 0; ; attempt++) {
      try {
        await this.opts.onEvent!(parsed);
        this.lastEventAt = this.now();
        settle(true);
        return;
      } catch (err) {
        const name = (err as Error).name || "Error";
        // a passing failure (the database restarting) is tried again in place, the message keeping its turn; nothing in
        // crm.studio.dlq is ever read again (the crm account reads crm.studio only), so a valid event is not given up
        // on the first error
        if (attempt < retries.length && !this.closed && !this.deadChannels.has(ch)) {
          this.log(`studio mq handler retry type=${parsed.type} request=${shortRequestId(parsed.env.requestId)} error=${name} attempt=${attempt + 1}/${retries.length}`);
          await this.pause(retries[attempt]!);
          // the channel went away meanwhile: the broker gives the unacked message to the next consumer
          if (this.closed || this.deadChannels.has(ch)) return;
          continue;
        }
        this.counts.handler_errors += 1;
        this.log(`studio mq handler error type=${parsed.type} request=${shortRequestId(parsed.env.requestId)} error=${name} → ${CRM_STUDIO_DLQ}`);
        settle(false);
        return;
      }
    }
  }

  /** A wait between handler attempts that close() cuts short. */
  private pause(ms: number): Promise<void> {
    return new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(t);
        this.pauses.delete(done);
        resolve();
      };
      const t = setTimeout(done, ms);
      t.unref?.();
      this.pauses.add(done);
    });
  }
}
