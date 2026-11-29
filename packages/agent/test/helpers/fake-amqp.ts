/**
 * An in-memory stand-in for the RabbitMQ the CRM talks to (mq/client.ts transport interfaces): direct and topic
 * exchanges, the default exchange, queues with bindings, mandatory returns, publisher confirms, manual ack, nack
 * without requeue to a dead-letter list, consumer delivery on the next tick, connection loss and a broker that is
 * down. Enough for the client's state machine; the real broker is exercised by mq-live.test.ts.
 *
 * `new FakeBroker({ topology: "studio" })` is the MQ VM's vhost /studio instead (contract g9-studio/1 A, as
 * cloud/rabbitmq/definitions.json declares it): topic exchange studio.flow with the three consumer queues, dead letters
 * through dlx.studio to <queue>.dlq, the crm account's read permission (crm.studio only) and topic write permission
 * (draft.request · draft.released · photos.info · photos.extract · kit 0.12.5's mark.set · mark.clear · mark.list - any
 * other routing key closes the channel with 403, as RabbitMQ does).
 */
import type { AmqpChannel, AmqpConnection, AmqpConnector, AmqpMessage } from "../../src/mq/client.js";

type Listener = (...args: any[]) => void;

class Emitter {
  private readonly listeners = new Map<string, Listener[]>();
  on(event: string, l: Listener): this {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), l]);
    return this;
  }
  emit(event: string, ...args: unknown[]): void {
    for (const l of this.listeners.get(event) ?? []) l(...args);
  }
}

interface Queue {
  name: string;
  messages: AmqpMessage[];
  consumers: Array<{ ch: FakeChannel; fn: (m: AmqpMessage | null) => void; noAck: boolean }>;
  exclusive: FakeConnection | null;
}

/** contract g9-studio/1 A: who reads which messages on /studio. */
export const STUDIO_BINDINGS: ReadonlyArray<[string, string]> = [
  ["draft.request", "studio.in"],
  ["data.ready", "studio.in"],
  ["draft.released", "studio.in"],
  ["data.request", "aaa.studio"],
  ["data.received", "aaa.studio"],
  ["photos.info", "aaa.studio"],
  ["photos.extract", "aaa.studio"],
  ["mark.set", "aaa.studio"],
  ["mark.clear", "aaa.studio"],
  ["mark.list", "aaa.studio"],
  ["draft.started", "crm.studio"],
  ["data.received", "crm.studio"],
  ["draft.ready", "crm.studio"],
  ["draft.failed", "crm.studio"],
  ["photos.ready", "crm.studio"],
  ["photos.extracted", "crm.studio"],
  ["mark.result", "crm.studio"],
  ["mark.state", "crm.studio"],
  ["track.event", "crm.studio"],
];

export class FakeBroker {
  readonly queues = new Map<string, Queue>();
  /** exchange -> [routing pattern, queue] */
  readonly bindings = new Map<string, Array<[string, string]>>([
    ["aaa.search", []],
    ["vector.control", []],
    ["dlx.vector", [["crm.search.reply.dlq", "crm.search.reply.dlq"]]],
  ]);
  readonly topics = new Set(["vector.control"]);
  /** queue -> [dead-letter exchange, routing key] */
  readonly deadLetter = new Map<string, [string, string]>([["crm.search.reply", ["dlx.vector", "crm.search.reply.dlq"]]]);
  /** exchange -> the routing keys the client's account may publish (topic permission); others close the channel (403). */
  readonly topicWrite = new Map<string, RegExp>();
  readonly vhost: string;
  readonly connections = new Set<FakeConnection>();
  /** Messages nacked without requeue (dead-lettered), by queue. */
  readonly deadLettered: Array<{ queue: string; msg: AmqpMessage }> = [];
  readonly published: Array<{ exchange: string; routingKey: string; options: Record<string, unknown>; body: unknown }> = [];
  down = false;
  /** Confirm every publish with a nack. */
  nackPublishes = false;
  /** Refuse consuming these queues (403). */
  readonly refused = new Set<string>();
  connects = 0;
  private tag = 0;

  constructor(opts: { topology?: "vector" | "studio" } = {}) {
    this.vhost = opts.topology === "studio" ? "/studio" : "/vector";
    if (opts.topology === "studio") {
      this.bindings.clear();
      this.deadLetter.clear();
      this.topics.clear();
      this.topics.add("studio.flow");
      this.bindings.set("studio.flow", STUDIO_BINDINGS.map(([k, q]) => [k, q]));
      this.bindings.set("dlx.studio", []);
      for (const q of ["studio.in", "aaa.studio", "crm.studio"]) {
        this.declare(q);
        this.declare(`${q}.dlq`);
        this.bind(`${q}.dlq`, "dlx.studio", `${q}.dlq`);
        this.deadLetter.set(q, ["dlx.studio", `${q}.dlq`]);
      }
      // the crm account: reads crm.studio only, publishes draft.request · draft.released · photos.info · photos.extract ·
      // mark.set · mark.clear · mark.list only
      this.refused.add("studio.in");
      this.refused.add("aaa.studio");
      this.topicWrite.set("studio.flow", /^(draft\.request|draft\.released|photos\.info|photos\.extract|mark\.set|mark\.clear|mark\.list)$/);
      return;
    }
    this.declare("crm.search.reply");
    this.declare("crm.search.reply.dlq");
    this.declare("aaa.search.dlq");
  }

  /** A message as another party (STUDIO, the collector) publishes it - no permission check, mandatory ignored. */
  publishAs(exchange: string, routingKey: string, body: unknown, properties: AmqpMessage["properties"] & { appId?: string } = {}): string[] {
    const content = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === "string" ? body : JSON.stringify(body));
    return this.route(exchange, routingKey, { content, fields: { routingKey, exchange, deliveryTag: 0 }, properties: { contentType: "application/json", type: routingKey, ...properties } as AmqpMessage["properties"] });
  }

  /** Messages waiting in a queue (not delivered), parsed (a body that is not JSON as its text). */
  waiting(queue: string): unknown[] {
    return (this.queues.get(queue)?.messages ?? []).map((m) => {
      const text = m.content.toString("utf8");
      try {
        return JSON.parse(text);
      } catch {
        return text;
      }
    });
  }

  declare(name: string, exclusive: FakeConnection | null = null): Queue {
    let q = this.queues.get(name);
    if (!q) {
      q = { name, messages: [], consumers: [], exclusive };
      this.queues.set(name, q);
    }
    return q;
  }

  bind(queue: string, exchange: string, pattern: string): void {
    this.bindings.set(exchange, [...(this.bindings.get(exchange) ?? []), [pattern, queue]]);
  }

  /** The AAA side: a worker queue for a release's lane, bound as docs/AAA_MQ_WORKER.md says. */
  workerQueue(release: string, lane: "interactive" | "batch" = "interactive"): string {
    const name = `aaa.search.${release}.${lane}`;
    this.declare(name);
    this.bind(name, "aaa.search", lane === "batch" ? `search.text.${release}.batch` : `search.text.${release}`);
    return name;
  }

  connector: AmqpConnector = async () => {
    this.connects += 1;
    await Promise.resolve();
    if (this.down) throw Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:5671"), { code: "ECONNREFUSED" });
    const c = new FakeConnection(this);
    this.connections.add(c);
    return c;
  };

  /** Every connection drops (a broker restart). */
  dropAll(): void {
    for (const c of [...this.connections]) c.drop(Object.assign(new Error("Connection closed: 320 (CONNECTION-FORCED) with message \"CONNECTION_FORCED - broker forced connection closure\""), { code: 320 }));
  }

  private matches(exchange: string, pattern: string, key: string): boolean {
    if (!this.topics.has(exchange)) return pattern === key;
    const m = (p: string[], k: string[]): boolean => {
      if (!p.length) return !k.length;
      if (p[0] === "#") return m(p.slice(1), k) || (k.length > 0 && m(p, k.slice(1)));
      return k.length > 0 && (p[0] === "*" || p[0] === k[0]) && m(p.slice(1), k.slice(1));
    };
    return m(pattern.split("."), key.split("."));
  }

  /** Routes a message; returns the queues it reached. */
  route(exchange: string, routingKey: string, msg: AmqpMessage): string[] {
    const targets = exchange === "" ? (this.queues.has(routingKey) ? [routingKey] : []) : (this.bindings.get(exchange) ?? []).filter(([p]) => this.matches(exchange, p, routingKey)).map(([, q]) => q);
    for (const name of new Set(targets)) this.enqueue(name, { ...msg, fields: { ...msg.fields, routingKey, exchange } });
    return targets;
  }

  enqueue(name: string, msg: AmqpMessage): void {
    const q = this.queues.get(name)!;
    q.messages.push(msg);
    this.drain(q);
  }

  drain(q: Queue): void {
    queueMicrotask(() => {
      while (q.messages.length && q.consumers.length) {
        const m = q.messages.shift()!;
        const c = q.consumers[0]!;
        const delivered = { ...m, fields: { ...m.fields, deliveryTag: ++this.tag } };
        c.ch.unacked.set(delivered.fields.deliveryTag, { queue: q.name, msg: delivered });
        if (c.noAck) c.ch.unacked.delete(delivered.fields.deliveryTag);
        c.fn(delivered);
      }
    });
  }

  /** A fake AAA worker on a queue: `answer` turns the X2 (parsed JSON) into [type, body] or null for no reply. */
  serve(queue: string, answer: (req: any, msg: AmqpMessage) => [string, unknown, Record<string, unknown>?] | null | Promise<[string, unknown, Record<string, unknown>?] | null>): void {
    const q = this.queues.get(queue)!;
    const ch = new FakeChannel(new FakeConnection(this), false);
    q.consumers.push({
      ch,
      noAck: true,
      fn: (m) => {
        if (!m) return;
        void Promise.resolve(answer(JSON.parse(m.content.toString("utf8")), m)).then((r) => {
          if (!r) return;
          const [type, body, headers] = r;
          this.route("", m.properties.replyTo!, {
            content: Buffer.from(typeof body === "string" ? body : JSON.stringify(body)),
            fields: { routingKey: m.properties.replyTo!, exchange: "", deliveryTag: 0 },
            properties: { correlationId: m.properties.correlationId!, type, contentType: "application/json", headers: { schema_version: "2", ...(headers ?? {}) } },
          });
        });
      },
    });
    this.drain(q);
  }

  /** Publishes a vector.control event as AAA would. */
  control(routingKey: string, body: unknown): void {
    this.route("vector.control", routingKey, { content: Buffer.from(JSON.stringify(body)), fields: { routingKey, exchange: "vector.control", deliveryTag: 0 }, properties: { contentType: "application/json" } });
  }
}

export class FakeConnection extends Emitter implements AmqpConnection {
  closed = false;
  readonly channels: FakeChannel[] = [];
  constructor(readonly broker: FakeBroker) {
    super();
  }
  async createConfirmChannel(): Promise<AmqpChannel> {
    const c = new FakeChannel(this, true);
    this.channels.push(c);
    return c;
  }
  async createChannel(): Promise<AmqpChannel> {
    const c = new FakeChannel(this, false);
    this.channels.push(c);
    return c;
  }
  drop(err: Error): void {
    if (this.closed) return;
    this.closed = true;
    this.broker.connections.delete(this);
    for (const ch of this.channels) ch.closeLocal();
    for (const [name, q] of this.broker.queues) if (q.exclusive === this) this.broker.queues.delete(name);
    this.emit("error", err);
    this.emit("close", err);
  }
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.broker.connections.delete(this);
    for (const ch of this.channels) ch.closeLocal();
    for (const [name, q] of this.broker.queues) if (q.exclusive === this) this.broker.queues.delete(name);
    this.emit("close");
  }
}

export class FakeChannel extends Emitter implements AmqpChannel {
  readonly unacked = new Map<number, { queue: string; msg: AmqpMessage }>();
  readonly acked: AmqpMessage[] = [];
  closed = false;
  prefetchCount = 0;
  constructor(
    readonly conn: FakeConnection,
    readonly confirm: boolean,
  ) {
    super();
  }
  private fail(code: number, text: string): never {
    const err = Object.assign(new Error(`Channel closed by server: ${code} (${code === 404 ? "NOT-FOUND" : "ACCESS-REFUSED"}) with message "${text}"`), { code });
    queueMicrotask(() => {
      this.emit("error", err);
      this.closeLocal();
    });
    throw err;
  }
  closeLocal(): void {
    if (this.closed) return;
    this.closed = true;
    for (const q of this.conn.broker.queues.values()) q.consumers = q.consumers.filter((c) => c.ch !== this);
    // unacked deliveries go back to their queue
    for (const { queue, msg } of this.unacked.values()) this.conn.broker.queues.get(queue)?.messages.unshift(msg);
    this.unacked.clear();
    this.emit("close");
  }
  async checkQueue(queue: string): Promise<unknown> {
    if (!this.conn.broker.queues.has(queue)) this.fail(404, `NOT_FOUND - no queue '${queue}' in vhost '${this.conn.broker.vhost}'`);
    return { queue, messageCount: 0, consumerCount: 0 };
  }
  async checkExchange(exchange: string): Promise<unknown> {
    if (!this.conn.broker.bindings.has(exchange)) this.fail(404, `NOT_FOUND - no exchange '${exchange}' in vhost '${this.conn.broker.vhost}'`);
    return {};
  }
  async assertQueue(queue: string, options: Record<string, unknown> = {}): Promise<{ queue: string }> {
    if (!queue.startsWith("crm.")) this.fail(403, `ACCESS_REFUSED - access to queue '${queue}' in vhost '/vector' refused for user 'crm'`);
    this.conn.broker.declare(queue, options.exclusive ? this.conn : null);
    return { queue };
  }
  async bindQueue(queue: string, source: string, pattern: string): Promise<unknown> {
    this.conn.broker.bind(queue, source, pattern);
    return {};
  }
  async prefetch(count: number): Promise<unknown> {
    this.prefetchCount = count;
    return {};
  }
  async consume(queue: string, fn: (msg: AmqpMessage | null) => void, options: Record<string, unknown> = {}): Promise<{ consumerTag: string }> {
    if (this.conn.broker.refused.has(queue) || queue.startsWith("aaa.")) this.fail(403, `ACCESS_REFUSED - read access to queue '${queue}' in vhost '${this.conn.broker.vhost}' refused for user 'crm'`);
    const q = this.conn.broker.queues.get(queue);
    if (!q) this.fail(404, `NOT_FOUND - no queue '${queue}' in vhost '${this.conn.broker.vhost}'`);
    q.consumers.push({ ch: this, fn, noAck: !!options.noAck });
    this.conn.broker.drain(q);
    return { consumerTag: `ctag-${queue}` };
  }
  publish(exchange: string, routingKey: string, content: Buffer, options: Record<string, unknown> = {}, cb?: (err: unknown) => void): boolean {
    if (this.closed) throw new Error("Channel closed");
    const broker = this.conn.broker;
    const allowed = broker.topicWrite.get(exchange);
    if (allowed && !allowed.test(routingKey)) {
      // RabbitMQ: the topic permission check closes the channel; the pending confirm fails
      const err = Object.assign(new Error(`Channel closed by server: 403 (ACCESS-REFUSED) with message "ACCESS_REFUSED - write access to topic '${routingKey}' in exchange '${exchange}' in vhost '${broker.vhost}' refused for user 'crm'"`), { code: 403 });
      queueMicrotask(() => {
        this.emit("error", err);
        cb?.(new Error("channel closed"));
        this.closeLocal();
      });
      return true;
    }
    broker.published.push({ exchange, routingKey, options, body: JSON.parse(content.toString("utf8")) });
    const msg: AmqpMessage = {
      content,
      fields: { routingKey, exchange, deliveryTag: 0 },
      properties: {
        correlationId: options.correlationId as string,
        messageId: options.messageId as string,
        replyTo: options.replyTo as string,
        type: options.type as string,
        contentType: options.contentType as string,
        headers: options.headers as Record<string, unknown>,
        ...(options.appId ? { appId: options.appId as string } : {}),
      } as AmqpMessage["properties"],
    };
    queueMicrotask(() => {
      const reached = broker.route(exchange, routingKey, msg);
      if (!reached.length && options.mandatory) this.emit("return", { ...msg, fields: { ...msg.fields, replyCode: 312, replyText: "NO_ROUTE" } });
      if (cb) cb(broker.nackPublishes ? new Error("message nacked") : null);
    });
    return true;
  }
  ack(msg: AmqpMessage): void {
    if (this.closed) throw new Error("Channel closed");
    this.unacked.delete(msg.fields.deliveryTag);
    this.acked.push(msg);
  }
  nack(msg: AmqpMessage, _allUpTo?: boolean, requeue = true): void {
    if (this.closed) throw new Error("Channel closed");
    const u = this.unacked.get(msg.fields.deliveryTag);
    this.unacked.delete(msg.fields.deliveryTag);
    if (!u) return;
    if (requeue) this.conn.broker.enqueue(u.queue, msg);
    else {
      this.conn.broker.deadLettered.push({ queue: u.queue, msg });
      // crm.search.reply dead-letters to dlx.vector → crm.search.reply.dlq, the /studio queues to dlx.studio → <queue>.dlq
      // (definitions.json)
      const dl = this.conn.broker.deadLetter.get(u.queue);
      if (dl) this.conn.broker.route(dl[0], dl[1], msg);
    }
  }
  async close(): Promise<void> {
    this.closeLocal();
  }
}
