/**
 * ARCHITECTOR PN-18 (`P4-3B`) — Zero-dependency NATS JetStream + KV TLS fabric (`node:net` · `node:tls`).
 *
 * Connects to the G9 R=3 internal NATS cluster (`10.178.0.{2,4,6}:4222`) using Ed25519 Root CA verification and
 * systemd `LoadCredential` (`$CREDENTIALS_DIRECTORY/nats.env` + `nats-ca.crt`) or explicit `NATS_*` environment
 * variables. Implements `LedgerFabric` (`publishEnvelope` + `snapshotKvBucket`) wire-compatible with Rust
 * `architector_ledger::NatsJetStreamFabric` (`LEDGER_REQ` · `LEDGER_MRK` · `LED_REQ` · `LED_MRK`).
 *
 * Credentials never leave `NatsSettings`; `describeNats` and all error messages expose only host, port, and user.
 */
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { connect as connectTcp, isIP, type Socket } from "node:net";
import { join } from "node:path";
import { checkServerIdentity, connect as connectTls, type TLSSocket } from "node:tls";
import type { Db } from "../storage/db.js";
import {
  CrmMarkLedgerAdapter,
  kvBucketName,
  kvEntryKey,
  ledgerStreamSubject,
  resolveMarkTransportModeFromEnv,
  type FabricEnvelope,
  type LedgerCode,
  type LedgerFabric,
} from "./marks-ledger.js";
import {
  CrmSegmentClusterLedgerAdapter,
  resolveSegmentTransportModeFromEnv,
} from "./segments-clusters-ledger.js";

export interface NatsEndpoint {
  host: string;
  port: number;
}

export interface NatsSettings {
  endpoints: NatsEndpoint[];
  username: string;
  password: string;
  ca: Buffer;
  connectTimeoutMs: number;
  requestTimeoutMs: number;
}

export class NatsFabricError extends Error {
  constructor(
    readonly code: "config" | "connect" | "protocol" | "permission" | "jetstream" | "timeout",
    message: string,
  ) {
    super(message);
    this.name = "NatsFabricError";
  }
}

export const DEFAULT_NATS_CONNECT_TIMEOUT_MS = 5_000;
export const DEFAULT_NATS_REQUEST_TIMEOUT_MS = 5_000;

/** Parse systemd/shell `KEY=VALUE` lines without shell evaluation. */
export function parseNatsEnvText(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const m = /^([A-Z_][A-Z0-9_]*)=(.*)$/.exec(line);
    if (!m) continue;
    let val = m[2]!.trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    out[m[1]!] = val;
  }
  return out;
}

/**
 * Resolve NATS TLS client settings from `$CREDENTIALS_DIRECTORY/nats.env` (+ `nats-ca.crt`), `CRM_NATS_ENV_FILE`,
 * or `NATS_URL` / `NATS_USER` / `NATS_PASSWORD` / `NATS_CA_FILE`. Returns `null` when NATS is not configured.
 */
export function natsSettingsFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  read: (path: string) => Buffer = (p) => readFileSync(p),
): NatsSettings | null {
  let fileVars: Record<string, string> = {};
  const credDir = (env.CREDENTIALS_DIRECTORY ?? "").trim();
  const envFile = (env.CRM_NATS_ENV_FILE ?? "").trim() || (credDir ? join(credDir, "nats.env") : "");
  if (envFile) {
    try {
      fileVars = parseNatsEnvText(read(envFile).toString("utf8"));
    } catch {
      if (env.CRM_NATS_ENV_FILE) {
        throw new NatsFabricError("config", `NATS 설정 파일을 읽지 못했습니다: ${envFile}`);
      }
    }
  }

  const pick = (key: string): string => (env[key] ?? fileVars[key] ?? "").trim();
  const rawUrls = pick("NATS_URL");
  if (!rawUrls) return null;

  const seen = new Set<string>();
  const endpoints: NatsEndpoint[] = [];
  for (const part of rawUrls.split(",")) {
    const token = part.trim();
    if (!token) continue;
    if (!token.startsWith("tls://")) {
      throw new NatsFabricError("config", "NATS_URL 은 tls:// 주소만 허용됩니다 (평문 연결 금지)");
    }
    let parsed: URL;
    try {
      parsed = new URL(`https://${token.slice("tls://".length)}`);
    } catch {
      throw new NatsFabricError("config", "NATS_URL 주소 형식이 잘못되었습니다");
    }
    const host = parsed.hostname.replace(/^\[|\]$/g, "");
    const port = parsed.port ? Number(parsed.port) : 4222;
    if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
      throw new NatsFabricError("config", "NATS_URL 호스트 · 포트 값이 잘못되었습니다");
    }
    const key = `${host}:${port}`;
    if (!seen.has(key)) {
      seen.add(key);
      endpoints.push({ host, port });
    }
  }
  if (!endpoints.length) return null;

  const username = pick("NATS_USER");
  const password = pick("NATS_PASSWORD");
  if (!username || !password) {
    throw new NatsFabricError("config", `NATS 계정 · 비밀번호가 없습니다 (tls://${endpoints[0]!.host}:${endpoints[0]!.port})`);
  }

  const credCa = credDir ? join(credDir, "nats-ca.crt") : "";
  const caPath = pick("NATS_CA_FILE") && (!credCa || !existsSync(credCa)) ? pick("NATS_CA_FILE") : credCa || pick("NATS_CA_FILE");
  if (!caPath) {
    throw new NatsFabricError("config", "NATS_CA_FILE (NATS 내부 CA 인증서 경로)가 없습니다");
  }
  let ca: Buffer;
  try {
    ca = read(caPath);
  } catch {
    throw new NatsFabricError("config", `NATS CA 인증서를 읽지 못했습니다: ${caPath}`);
  }
  if (!ca.toString("utf8").includes("-----BEGIN CERTIFICATE-----")) {
    throw new NatsFabricError("config", `NATS CA 인증서 형식이 아닙니다: ${caPath}`);
  }

  return {
    endpoints,
    username,
    password,
    ca,
    connectTimeoutMs: DEFAULT_NATS_CONNECT_TIMEOUT_MS,
    requestTimeoutMs: DEFAULT_NATS_REQUEST_TIMEOUT_MS,
  };
}

/** Safe log description (`"tls://10.178.0.4:4222 (+2 peers, vm-crm)"`); never includes password. */
export function describeNats(s: Pick<NatsSettings, "endpoints" | "username">): string {
  const first = s.endpoints[0];
  if (!first) return `tls://unconfigured (${s.username})`;
  const peers = s.endpoints.length > 1 ? ` (+${s.endpoints.length - 1} peers, ${s.username})` : ` (${s.username})`;
  return `tls://${first.host}:${first.port}${peers}`;
}

interface ParsedFrame {
  subject: string;
  sid: string;
  replyTo: string | null;
  status: number | null;
  headers: Record<string, string>;
  body: Buffer;
}

function parseNatsHeaders(raw: Buffer): { status: number | null; headers: Record<string, string> } {
  const text = raw.toString("utf8");
  const lines = text.split("\r\n");
  const first = lines[0] ?? "";
  const statusMatch = /^NATS\/1\.0(?:\s+(\d{3}))?/.exec(first);
  const status = statusMatch?.[1] ? Number(statusMatch[1]) : null;
  const headers: Record<string, string> = {};
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (!line) continue;
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    headers[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim();
  }
  return { status, headers };
}

function findCrlf(buf: Buffer, offset = 0): number {
  for (let i = offset; i + 1 < buf.length; i += 1) {
    if (buf[i] === 0x0d && buf[i + 1] === 0x0a) return i;
  }
  return -1;
}

/**
 * Multiplexed TLS NATS JetStream + KV client implementing `LedgerFabric` using only Node 22 standard library modules.
 */
export class NatsTlsLedgerFabric implements LedgerFabric {
  private tlsSock: TLSSocket | null = null;
  private connecting: Promise<TLSSocket> | null = null;
  private closed = false;
  private nextSid = 1;
  private inFlight = 0;
  private rxBuf: Buffer = Buffer.alloc(0);
  private readonly subs = new Map<string, (frame: ParsedFrame) => void>();
  private readonly pendingErrRejectors = new Set<(err: Error) => void>();
  private readonly log: (line: string) => void;

  constructor(
    readonly settings: NatsSettings,
    opts?: { log?: (line: string) => void },
  ) {
    this.log = opts?.log ?? (() => undefined);
  }

  private updateRefState(): void {
    if (!this.tlsSock) return;
    if (this.inFlight > 0) this.tlsSock.ref();
    else this.tlsSock.unref();
  }

  async close(): Promise<void> {
    this.closed = true;
    const sock = this.tlsSock;
    this.tlsSock = null;
    this.subs.clear();
    for (const rej of this.pendingErrRejectors) {
      rej(new NatsFabricError("connect", "NATS connection closed"));
    }
    this.pendingErrRejectors.clear();
    if (sock && !sock.destroyed) {
      await new Promise<void>((resolve) => {
        sock.once("close", () => resolve());
        sock.end();
        setTimeout(() => {
          sock.destroy();
          resolve();
        }, 200).unref();
      });
    }
  }

  private async ensureSocket(): Promise<TLSSocket> {
    if (this.closed) throw new NatsFabricError("connect", "NATS fabric is closed");
    if (this.tlsSock && !this.tlsSock.destroyed && this.tlsSock.writable) {
      return this.tlsSock;
    }
    if (this.connecting) return this.connecting;

    const p = this.connectAnyEndpoint().finally(() => {
      if (this.connecting === p) this.connecting = null;
    });
    this.connecting = p;
    return p;
  }

  private async connectAnyEndpoint(): Promise<TLSSocket> {
    let lastErr: Error | null = null;
    for (const ep of this.settings.endpoints) {
      try {
        const { sock, initialRxBuf } = await this.connectSingleEndpoint(ep);
        this.tlsSock = sock;
        this.rxBuf = initialRxBuf;
        this.attachWireParser(sock);
        this.updateRefState();
        return sock;
      } catch (err) {
        lastErr = err instanceof Error ? err : new Error(String(err));
      }
    }
    throw new NatsFabricError(
      "connect",
      `NATS R=3 연결 실패 (${describeNats(this.settings)}): ${lastErr?.message ?? "unreachable"}`,
    );
  }

  private connectSingleEndpoint(ep: NatsEndpoint): Promise<{ sock: TLSSocket; initialRxBuf: Buffer }> {
    return new Promise<{ sock: TLSSocket; initialRxBuf: Buffer }>((resolve, reject) => {
      let settled = false;
      let rawSock: Socket | null = null;
      let tlsSock: TLSSocket | null = null;

      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        tlsSock?.destroy();
        rawSock?.destroy();
        reject(err);
      };

      const timer = setTimeout(() => {
        fail(new NatsFabricError("timeout", `NATS TLS handshake timeout (${ep.host}:${ep.port})`));
      }, this.settings.connectTimeoutMs);
      timer.unref();

      rawSock = connectTcp({ host: ep.host, port: ep.port });
      rawSock.setNoDelay(true);
      rawSock.on("error", (err) => fail(new NatsFabricError("connect", `${ep.host}:${ep.port} ${err.message}`)));

      let infoBuf = Buffer.alloc(0);
      const onPlainData = (chunk: Buffer) => {
        infoBuf = Buffer.concat([infoBuf, chunk]);
        const crlf = findCrlf(infoBuf);
        if (crlf < 0) {
          if (infoBuf.length > 65_536) fail(new NatsFabricError("protocol", "Oversized NATS INFO banner"));
          return;
        }
        rawSock!.removeListener("data", onPlainData);
        const infoLine = infoBuf.subarray(0, crlf).toString("utf8");
        if (!infoLine.startsWith("INFO ")) {
          fail(new NatsFabricError("protocol", "Unexpected NATS greeting banner"));
          return;
        }

        tlsSock = connectTls({
          socket: rawSock!,
          ca: this.settings.ca,
          rejectUnauthorized: true,
          ...(isIP(ep.host) ? {} : { servername: ep.host }),
          checkServerIdentity: (_servername, cert) => checkServerIdentity(ep.host, cert),
        });
        tlsSock.on("error", (err) => fail(new NatsFabricError("connect", `TLS ${ep.host}:${ep.port} ${err.message}`)));
        tlsSock.once("secureConnect", () => {
          const connectCmd = JSON.stringify({
            verbose: false,
            pedantic: false,
            tls_required: true,
            user: this.settings.username,
            pass: this.settings.password,
            name: "g9-crm-ledger",
            lang: "node",
            version: "22.0.0",
            protocol: 1,
            headers: true,
            no_responders: true,
          });
          let hsBuf: Buffer = Buffer.alloc(0);
          const onHsData = (hsChunk: Buffer) => {
            hsBuf = hsBuf.length === 0 ? hsChunk : Buffer.concat([hsBuf, hsChunk]);
            while (hsBuf.length > 0) {
              const nl = findCrlf(hsBuf);
              if (nl < 0) {
                if (hsBuf.length > 65_536) {
                  fail(new NatsFabricError("protocol", "Oversized NATS handshake frame"));
                }
                return;
              }
              const line = hsBuf.subarray(0, nl).toString("utf8");
              hsBuf = hsBuf.subarray(nl + 2);
              if (line.startsWith("-ERR")) {
                tlsSock!.removeListener("data", onHsData);
                fail(new NatsFabricError("permission", `NATS auth/handshake error: ${line}`));
                return;
              }
              if (line === "PING") {
                tlsSock!.write("PONG\r\n");
                continue;
              }
              if (line.startsWith("INFO ") || line === "+OK") {
                continue;
              }
              if (line === "PONG") {
                tlsSock!.removeListener("data", onHsData);
                settled = true;
                clearTimeout(timer);
                resolve({ sock: tlsSock!, initialRxBuf: Buffer.from(hsBuf) });
                return;
              }
              tlsSock!.removeListener("data", onHsData);
              fail(new NatsFabricError("protocol", `Unexpected NATS handshake reply: ${line.slice(0, 40)}`));
              return;
            }
          };
          tlsSock!.on("data", onHsData);
          tlsSock!.write(`CONNECT ${connectCmd}\r\nPING\r\n`);
        });
      };

      rawSock.on("data", onPlainData);
    });
  }

  private attachWireParser(sock: TLSSocket): void {
    const drop = (why: Error) => {
      if (this.tlsSock === sock) {
        this.tlsSock = null;
      }
      for (const rej of this.pendingErrRejectors) rej(why);
      this.pendingErrRejectors.clear();
      this.subs.clear();
    };

    sock.on("error", (err) => drop(new NatsFabricError("connect", err.message)));
    sock.on("close", () => drop(new NatsFabricError("connect", "NATS socket closed")));
    sock.on("data", (chunk: Buffer) => {
      this.rxBuf = this.rxBuf.length === 0 ? chunk : Buffer.concat([this.rxBuf, chunk]);
      this.drainRxBuffer(sock);
    });
    if (this.rxBuf.length > 0) {
      this.drainRxBuffer(sock);
    }
  }

  private drainRxBuffer(sock: TLSSocket): void {
    while (this.rxBuf.length > 0) {
      const lineEnd = findCrlf(this.rxBuf);
      if (lineEnd < 0) return;
      const line = this.rxBuf.subarray(0, lineEnd).toString("utf8");

      if (line === "PING") {
        this.rxBuf = this.rxBuf.subarray(lineEnd + 2);
        if (!sock.destroyed) sock.write("PONG\r\n");
        continue;
      }
      if (line === "PONG" || line === "+OK" || line.startsWith("INFO ")) {
        this.rxBuf = this.rxBuf.subarray(lineEnd + 2);
        continue;
      }
      if (line.startsWith("-ERR")) {
        this.rxBuf = this.rxBuf.subarray(lineEnd + 2);
        const isPerm = /permissions? violation|authorization violation/i.test(line);
        const err = new NatsFabricError(isPerm ? "permission" : "protocol", line);
        this.log(`crm-nats-fabric server-err code=${err.code}`);
        for (const rej of this.pendingErrRejectors) rej(err);
        this.pendingErrRejectors.clear();
        continue;
      }
      if (line.startsWith("MSG ")) {
        const parts = line.slice(4).trim().split(/\s+/);
        const subject = parts[0] ?? "";
        const sid = parts[1] ?? "";
        const replyTo = parts.length === 4 ? (parts[2] ?? null) : null;
        const totalBytes = Number(parts[parts.length - 1]);
        if (!Number.isInteger(totalBytes) || totalBytes < 0) {
          sock.destroy();
          return;
        }
        const frameEnd = lineEnd + 2 + totalBytes + 2;
        if (this.rxBuf.length < frameEnd) return;
        const body = Buffer.from(this.rxBuf.subarray(lineEnd + 2, lineEnd + 2 + totalBytes));
        this.rxBuf = this.rxBuf.subarray(frameEnd);
        this.subs.get(sid)?.({ subject, sid, replyTo, status: null, headers: {}, body });
        continue;
      }
      if (line.startsWith("HMSG ")) {
        const parts = line.slice(5).trim().split(/\s+/);
        const subject = parts[0] ?? "";
        const sid = parts[1] ?? "";
        const replyTo = parts.length === 5 ? (parts[2] ?? null) : null;
        const hdrBytes = Number(parts[parts.length - 2]);
        const totalBytes = Number(parts[parts.length - 1]);
        if (!Number.isInteger(hdrBytes) || !Number.isInteger(totalBytes) || hdrBytes < 0 || totalBytes < hdrBytes) {
          sock.destroy();
          return;
        }
        const frameEnd = lineEnd + 2 + totalBytes + 2;
        if (this.rxBuf.length < frameEnd) return;
        const rawHdr = this.rxBuf.subarray(lineEnd + 2, lineEnd + 2 + hdrBytes);
        const body = Buffer.from(this.rxBuf.subarray(lineEnd + 2 + hdrBytes, lineEnd + 2 + totalBytes));
        this.rxBuf = this.rxBuf.subarray(frameEnd);
        const parsedHdr = parseNatsHeaders(rawHdr);
        this.subs.get(sid)?.({ subject, sid, replyTo, status: parsedHdr.status, headers: parsedHdr.headers, body });
        continue;
      }

      // Unknown framing line — reset socket cleanly so next operation reconnects
      this.rxBuf = Buffer.alloc(0);
      sock.destroy();
      return;
    }
  }

  private async requestRaw(
    subject: string,
    body: Buffer,
    headers?: Readonly<Record<string, string>>,
  ): Promise<ParsedFrame> {
    const sock = await this.ensureSocket();
    const sid = String(this.nextSid++);
    const inbox = `_INBOX.${randomBytes(12).toString("hex")}`;

    this.inFlight += 1;
    this.updateRefState();

    return new Promise<ParsedFrame>((resolve, reject) => {
      let done = false;
      const finish = (fn: () => void) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        this.subs.delete(sid);
        this.pendingErrRejectors.delete(onErr);
        this.inFlight = Math.max(0, this.inFlight - 1);
        this.updateRefState();
        fn();
      };

      const onErr = (err: Error) => finish(() => reject(err));
      const timer = setTimeout(() => {
        if (!sock.destroyed) sock.write(`UNSUB ${sid}\r\n`);
        finish(() => reject(new NatsFabricError("timeout", `NATS request timeout on ${subject}`)));
      }, this.settings.requestTimeoutMs);
      timer.unref();

      this.pendingErrRejectors.add(onErr);
      this.subs.set(sid, (frame) => {
        if (frame.status === 503) {
          finish(() => reject(new NatsFabricError("jetstream", `NATS 503 No Responders on ${subject}`)));
          return;
        }
        finish(() => resolve(frame));
      });

      const subWire = `SUB ${inbox} ${sid}\r\nUNSUB ${sid} 1\r\n`;
      if (headers && Object.keys(headers).length > 0) {
        const hdrLines = ["NATS/1.0", ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`), "", ""].join("\r\n");
        const hdrBuf = Buffer.from(hdrLines, "utf8");
        const totalLen = hdrBuf.length + body.length;
        const prefixBuf = Buffer.from(`${subWire}HPUB ${subject} ${inbox} ${hdrBuf.length} ${totalLen}\r\n`, "utf8");
        sock.write(Buffer.concat([prefixBuf, hdrBuf, body, Buffer.from("\r\n", "utf8")]));
      } else {
        const prefixBuf = Buffer.from(`${subWire}PUB ${subject} ${inbox} ${body.length}\r\n`, "utf8");
        sock.write(Buffer.concat([prefixBuf, body, Buffer.from("\r\n", "utf8")]));
      }
    });
  }

  private async publishJetStreamChecked(
    subject: string,
    body: Buffer,
    headers?: Readonly<Record<string, string>>,
  ): Promise<void> {
    const frame = await this.requestRaw(subject, body, headers);
    let ack: { stream?: string; error?: { code?: number; err_code?: number; description?: string } };
    try {
      ack = JSON.parse(frame.body.toString("utf8")) as typeof ack;
    } catch {
      throw new NatsFabricError("jetstream", `Invalid JetStream PubAck JSON on ${subject}`);
    }
    if (ack.error || !ack.stream) {
      throw new NatsFabricError(
        "jetstream",
        `JetStream PubAck rejected on ${subject}: ${ack.error?.description ?? "missing stream"}`,
      );
    }
  }

  async publishEnvelope(env: FabricEnvelope): Promise<void> {
    const streamSubj = ledgerStreamSubject(env.ledger, env.kind, env.op);
    const bytes = Buffer.from(JSON.stringify(env), "utf8");
    await this.publishJetStreamChecked(streamSubj, bytes, { "Nats-Msg-Id": env.entry_id });

    const kvSubj = `$KV.${kvBucketName(env.ledger)}.${kvEntryKey(env.oid)}`;
    if (env.op === "delete" || env.op === "tombstone") {
      await this.publishJetStreamChecked(kvSubj, Buffer.alloc(0), { "KV-Operation": "DEL" });
    } else {
      await this.publishJetStreamChecked(kvSubj, bytes);
    }
  }

  async snapshotKvBucket(ledger: LedgerCode, keyPrefix?: string): Promise<FabricEnvelope[]> {
    const streamName = `KV_${kvBucketName(ledger)}`;
    const cleanPrefix = (keyPrefix ?? "").replace(/^\.+|\.+$/g, "");
    const filterSubject = cleanPrefix ? `$KV.${kvBucketName(ledger)}.${cleanPrefix}.>` : `$KV.${kvBucketName(ledger)}.>`;
    const infoFrame = await this.requestRaw(`$JS.API.STREAM.INFO.${streamName}`, Buffer.from("{}", "utf8"));
    let info: {
      error?: { description?: string };
      state?: { messages?: number; last_seq?: number };
    };
    try {
      info = JSON.parse(infoFrame.body.toString("utf8")) as typeof info;
    } catch {
      throw new NatsFabricError("jetstream", `Invalid STREAM.INFO JSON for ${streamName}`);
    }
    if (info.error) {
      throw new NatsFabricError("jetstream", `STREAM.INFO ${streamName} error: ${info.error.description ?? "unknown"}`);
    }
    const messages = Number(info.state?.messages ?? 0);
    const lastSeq = Number(info.state?.last_seq ?? 0);
    if (messages <= 0 || lastSeq <= 0) return [];

    const sock = await this.ensureSocket();
    const deliverSid = String(this.nextSid++);
    const deliverInbox = `_INBOX.${randomBytes(12).toString("hex")}`;
    const byKey = new Map<string, FabricEnvelope>();
    let consumerName = "";
    let cleanupDone = (): void => undefined;

    this.inFlight += 1;
    this.updateRefState();

    try {
      let sawZeroPending = false;
      let notifyDone = (): void => undefined;

      const donePromise = new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          this.pendingErrRejectors.delete(onErr);
          reject(new NatsFabricError("timeout", `KV snapshot timeout on ${streamName}`));
        }, this.settings.requestTimeoutMs);
        timer.unref();

        const onErr = (err: Error) => {
          clearTimeout(timer);
          this.pendingErrRejectors.delete(onErr);
          reject(err);
        };
        this.pendingErrRejectors.add(onErr);

        cleanupDone = () => {
          clearTimeout(timer);
          this.pendingErrRejectors.delete(onErr);
        };

        notifyDone = () => {
          cleanupDone();
          resolve();
        };
      });
      donePromise.catch(() => undefined);

      this.subs.set(deliverSid, (frame) => {
        // Ignore JetStream idle heartbeat / flow-control status frames (100)
        if (frame.status === 100) {
          if (frame.replyTo && !sock.destroyed) sock.write(`PUB ${frame.replyTo} 0\r\n\r\n`);
          return;
        }
        const kvOp = (frame.headers["kv-operation"] ?? "").toUpperCase();
        if (kvOp === "DEL" || kvOp === "PURGE") {
          const prefix = `$KV.${kvBucketName(ledger)}.`;
          if (frame.subject.startsWith(prefix)) {
            byKey.delete(frame.subject.slice(prefix.length));
          }
        } else if (frame.body.length > 0) {
          try {
            const env = JSON.parse(frame.body.toString("utf8")) as FabricEnvelope;
            const k = kvEntryKey(env.oid);
            const cur = byKey.get(k);
            if (!cur || cur.epoch !== env.epoch || env.sync_rev > cur.sync_rev) {
              byKey.set(k, env);
            }
          } catch {
            // Malformed payload is ignored here; CrmMarkLedgerReplica quarantines invalid envelopes downstream
          }
        }

        if (frame.replyTo && frame.replyTo.startsWith("$JS.ACK.")) {
          const tokens = frame.replyTo.split(".");
          const pending = Number(tokens[tokens.length - 1]);
          if (Number.isInteger(pending) && pending === 0) {
            sawZeroPending = true;
            notifyDone();
          }
        }
      });

      sock.write(`SUB ${deliverInbox} ${deliverSid}\r\n`);

      const createPayload = Buffer.from(
        JSON.stringify({
          stream_name: streamName,
          config: {
            deliver_subject: deliverInbox,
            deliver_policy: "last_per_subject",
            filter_subject: filterSubject,
            ack_policy: "none",
            replay_policy: "instant",
            inactive_threshold: 5_000_000_000,
            mem_storage: true,
          },
        }),
        "utf8",
      );
      const createFrame = await this.requestRaw(`$JS.API.CONSUMER.CREATE.${streamName}`, createPayload);
      const created = JSON.parse(createFrame.body.toString("utf8")) as {
        name?: string;
        num_pending?: number;
        error?: { description?: string };
      };
      if (created.error) {
        throw new NatsFabricError(
          "jetstream",
          `CONSUMER.CREATE ${streamName} error: ${created.error.description ?? "unknown"}`,
        );
      }
      consumerName = String(created.name ?? "");
      if (Number(created.num_pending ?? 0) === 0 || sawZeroPending) {
        notifyDone();
      }
      await donePromise;
    } finally {
      cleanupDone();
      this.subs.delete(deliverSid);
      if (!sock.destroyed) sock.write(`UNSUB ${deliverSid}\r\n`);
      this.inFlight = Math.max(0, this.inFlight - 1);
      this.updateRefState();
      if (consumerName) {
        await this.requestRaw(`$JS.API.CONSUMER.DELETE.${streamName}.${consumerName}`, Buffer.from("{}", "utf8")).catch(
          () => undefined,
        );
      }
    }

    return [...byKey.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([, env]) => env);
  }
}

/**
 * Construct `CrmMarkLedgerAdapter` + `NatsTlsLedgerFabric` for `cli.ts` (`admin`, `cloud-sync`, `studio events`).
 * - `mq` (default): returns `null` with zero NATS/PG calls.
 * - `dual`: returns live NATS-backed shadow adapter (or logs warning and returns `null` so MQ primary continues safely).
 * - `ledger`: returns live NATS-backed authoritative adapter (or logs error and returns `null` so `MarkFlow` refuses cleanly).
 */
export async function crmMarkLedgerFromEnv(
  db: Db,
  env: NodeJS.ProcessEnv,
  opts?: { log?: (line: string) => void },
): Promise<{ adapter: CrmMarkLedgerAdapter | null; fabric: NatsTlsLedgerFabric | null; note: string | null }> {
  const log = opts?.log ?? ((line: string) => console.log(line));
  const mode = resolveMarkTransportModeFromEnv(env.CRM_MARK_TRANSPORT, log);
  if (mode === "mq") {
    return { adapter: null, fabric: null, note: null };
  }

  const epoch = (env.ARCH_EPOCH ?? "").trim();
  if (!epoch) {
    log(`studio mark-transport mode=${mode} missing ARCH_EPOCH; ${mode === "dual" ? "running MQ primary only" : "AAA mark requests off"}`);
    return { adapter: null, fabric: null, note: `원장 ${mode} 꺼짐(ARCH_EPOCH 없음)` };
  }

  let settings: NatsSettings | null = null;
  try {
    settings = natsSettingsFromEnv(env);
  } catch (err) {
    log(`studio mark-transport mode=${mode} nats-config-error=${(err as Error).message}`);
    return { adapter: null, fabric: null, note: `원장 ${mode} 꺼짐(NATS 설정 오류)` };
  }
  if (!settings) {
    log(`studio mark-transport mode=${mode} missing NATS credentials; ${mode === "dual" ? "running MQ primary only" : "AAA mark requests off"}`);
    return { adapter: null, fabric: null, note: `원장 ${mode} 꺼짐(NATS 접속 정보 없음)` };
  }

  let hasArchOutbox = false;
  if ((env.CRM_MARK_ARCH_OUTBOX ?? "").trim() !== "0") {
    try {
      const { rows } = await db.query<{ reg: string | null }>("SELECT to_regclass('arch.ledger_entry')::text AS reg");
      hasArchOutbox = Boolean(rows[0]?.reg);
    } catch {
      hasArchOutbox = false;
    }
  }

  try {
    const fabric = new NatsTlsLedgerFabric(settings, { log });
    const adapter = new CrmMarkLedgerAdapter(db, {
      epoch,
      transport: mode,
      fabric,
      useArchPgOutbox: hasArchOutbox,
      log,
    });
    return {
      adapter,
      fabric,
      note: `원장 ${mode}(${describeNats(settings)}${hasArchOutbox ? " · outbox" : ""})`,
    };
  } catch (err) {
    log(`studio mark-transport mode=${mode} init-error=${(err as Error).message}`);
    return { adapter: null, fabric: null, note: `원장 ${mode} 꺼짐(${(err as Error).name})` };
  }
}

/**
 * Construct `CrmSegmentClusterLedgerAdapter` for `PN-19` (`P4-4` `CUS` `crm.segment` <-> `NRM` `aaa.vehicle_cluster`).
 * - `legacy` (default): returns `null` with zero NATS/PG calls.
 * - `dual` / `ledger`: reuses `opts.sharedFabric` if provided or opens its own `NatsTlsLedgerFabric`.
 */
export async function crmSegmentLedgerFromEnv(
  db: Db,
  env: NodeJS.ProcessEnv,
  opts?: { log?: (line: string) => void; sharedFabric?: NatsTlsLedgerFabric | null },
): Promise<{ adapter: CrmSegmentClusterLedgerAdapter | null; fabric: NatsTlsLedgerFabric | null; ownsFabric: boolean; note: string | null }> {
  const log = opts?.log ?? ((line: string) => console.log(line));
  const mode = resolveSegmentTransportModeFromEnv(env.CRM_SEGMENT_TRANSPORT, log);
  if (mode === "legacy") {
    return { adapter: null, fabric: null, ownsFabric: false, note: null };
  }

  const epoch = (env.ARCH_EPOCH ?? "").trim();
  if (!epoch) {
    log(`studio segment-transport mode=${mode} missing ARCH_EPOCH; segment ledger off`);
    return { adapter: null, fabric: null, ownsFabric: false, note: `세그먼트 원장 ${mode} 꺼짐(ARCH_EPOCH 없음)` };
  }

  let fabric = opts?.sharedFabric ?? null;
  let ownsFabric = false;
  let targetDesc = "shared";

  if (!fabric) {
    let settings: NatsSettings | null = null;
    try {
      settings = natsSettingsFromEnv(env);
    } catch (err) {
      log(`studio segment-transport mode=${mode} nats-config-error=${(err as Error).message}`);
      return { adapter: null, fabric: null, ownsFabric: false, note: `세그먼트 원장 ${mode} 꺼짐(NATS 설정 오류)` };
    }
    if (!settings) {
      log(`studio segment-transport mode=${mode} missing NATS credentials; segment ledger off`);
      return { adapter: null, fabric: null, ownsFabric: false, note: `세그먼트 원장 ${mode} 꺼짐(NATS 접속 정보 없음)` };
    }
    fabric = new NatsTlsLedgerFabric(settings, { log });
    ownsFabric = true;
    targetDesc = describeNats(settings);
  }

  let hasArchOutbox = false;
  if ((env.CRM_SEGMENT_ARCH_OUTBOX ?? "").trim() !== "0") {
    try {
      const { rows } = await db.query<{ reg: string | null }>("SELECT to_regclass('arch.ledger_entry')::text AS reg");
      hasArchOutbox = Boolean(rows[0]?.reg);
    } catch {
      hasArchOutbox = false;
    }
  }

  try {
    const adapter = new CrmSegmentClusterLedgerAdapter(db, {
      epoch,
      transport: mode,
      fabric,
      useArchPgOutbox: hasArchOutbox,
      log,
    });
    return {
      adapter,
      fabric,
      ownsFabric,
      note: `세그먼트 원장 ${mode}(${targetDesc}${hasArchOutbox ? " · outbox" : ""})`,
    };
  } catch (err) {
    if (ownsFabric) await fabric.close().catch(() => undefined);
    log(`studio segment-transport mode=${mode} init-error=${(err as Error).message}`);
    return { adapter: null, fabric: null, ownsFabric: false, note: `세그먼트 원장 ${mode} 꺼짐(${(err as Error).name})` };
  }
}
