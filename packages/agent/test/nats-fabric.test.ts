import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createTcpServer, type Server as TcpServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TLSSocket } from "node:tls";
import { afterEach, describe, expect, it } from "vitest";
import { CrmRepository } from "../src/storage/repository.js";
import { WebDraftFlow, type StudioPublisher } from "../src/studio/flow.js";
import { openTestDb } from "./helpers/db.js";
import {
  CrmMarkLedgerClient,
  computeEntryHash,
  computeStateFingerprint,
  computeViewFingerprint,
  deriveHex32,
  toFabricEnvelope,
  type FabricEnvelope,
} from "../src/studio/marks-ledger.js";
import {
  NatsFabricError,
  NatsTlsLedgerFabric,
  crmMarkLedgerFromEnv,
  describeNats,
  natsSettingsFromEnv,
} from "../src/studio/nats-fabric.js";

function generateEphemeralPki(dir: string): { caPem: Buffer; serverCert: Buffer; serverKey: Buffer; caPath: string } {
  const caKeyPath = join(dir, "ca.k");
  const caPath = join(dir, "ca.crt");
  const srvKeyPath = join(dir, "srv.k");
  const srvCsrPath = join(dir, "srv.csr");
  const srvExtPath = join(dir, "srv.ext");
  const srvCertPath = join(dir, "srv.crt");

  execFileSync("openssl", ["genpkey", "-algorithm", "ED25519", "-out", caKeyPath]);
  execFileSync("openssl", [
    "req",
    "-x509",
    "-new",
    "-key",
    caKeyPath,
    "-sha256",
    "-days",
    "2",
    "-subj",
    "/O=G9-TEST/CN=g9-test-ca",
    "-out",
    caPath,
  ]);
  execFileSync("openssl", ["genpkey", "-algorithm", "ED25519", "-out", srvKeyPath]);
  execFileSync("openssl", ["req", "-new", "-key", srvKeyPath, "-subj", "/O=G9-TEST/CN=127.0.0.1", "-out", srvCsrPath]);
  writeFileSync(
    srvExtPath,
    "basicConstraints = CA:FALSE\nkeyUsage = critical, digitalSignature\nextendedKeyUsage = serverAuth\nsubjectAltName = IP:127.0.0.1,DNS:localhost\n",
  );
  execFileSync("openssl", [
    "x509",
    "-req",
    "-in",
    srvCsrPath,
    "-CA",
    caPath,
    "-CAkey",
    caKeyPath,
    "-CAcreateserial",
    "-days",
    "2",
    "-extfile",
    srvExtPath,
    "-out",
    srvCertPath,
  ]);

  return {
    caPem: readFileSync(caPath),
    serverCert: readFileSync(srvCertPath),
    serverKey: readFileSync(srvKeyPath),
    caPath,
  };
}

interface StoredMsg {
  seq: number;
  subject: string;
  headers: Record<string, string>;
  body: Buffer;
}

class MiniNatsTlsJetStreamServer {
  readonly publishedStreams: Array<{ subject: string; headers: Record<string, string>; body: Buffer }> = [];
  readonly kvStreams = new Map<string, Map<string, StoredMsg>>([
    ["KV_LED_REQ", new Map()],
    ["KV_LED_MRK", new Map()],
  ]);
  failNextConsumerCreate = false;
  private nextSeq = 1;
  private server: TcpServer | null = null;
  private readonly sockets = new Set<Socket>();

  constructor(
    private readonly pki: { serverCert: Buffer; serverKey: Buffer },
    private readonly expectedUser: string,
    private readonly expectedPass: string,
  ) {}

  async listen(): Promise<number> {
    this.server = createTcpServer((raw) => {
      raw.setNoDelay(true);
      this.sockets.add(raw);
      raw.once("close", () => this.sockets.delete(raw));
      raw.write(
        `${JSON.stringify({ server_id: "TEST", version: "2.15.2", tls_required: true, headers: true, max_payload: 1048576 }).replace(/^/, "INFO ")}\r\n`,
      );
      const tlsSock = new TLSSocket(raw, {
        isServer: true,
        cert: this.pki.serverCert,
        key: this.pki.serverKey,
      });
      this.handleClient(tlsSock);
    });
    await new Promise<void>((resolve) => this.server!.listen(0, "127.0.0.1", () => resolve()));
    const addr = this.server.address();
    return typeof addr === "object" && addr ? addr.port : 0;
  }

  async close(): Promise<void> {
    for (const s of this.sockets) s.destroy();
    this.sockets.clear();
    if (this.server) {
      await new Promise<void>((resolve) => this.server!.close(() => resolve()));
      this.server = null;
    }
  }

  seedKv(streamName: "KV_LED_REQ" | "KV_LED_MRK", subject: string, env: FabricEnvelope): void {
    const map = this.kvStreams.get(streamName)!;
    map.set(subject, {
      seq: this.nextSeq++,
      subject,
      headers: {},
      body: Buffer.from(JSON.stringify(env), "utf8"),
    });
  }

  private handleClient(sock: TLSSocket): void {
    let authed = false;
    let handshakePingSeen = false;
    let splitPending = false;
    let buf: Buffer = Buffer.alloc(0);
    const subs = new Map<string, { subject: string; remaining: number | null }>();
    const bySubj = (target: string): string[] => {
      const sids: string[] = [];
      for (const [sid, sub] of subs.entries()) {
        if (sub.subject === target) {
          sids.push(sid);
          if (sub.remaining !== null) {
            sub.remaining -= 1;
            if (sub.remaining <= 0) subs.delete(sid);
          }
        }
      }
      return sids;
    };

    const sendMsg = (subject: string, replyTo: string | null, body: Buffer, headers?: Record<string, string>) => {
      for (const sid of bySubj(subject)) {
        if (headers && Object.keys(headers).length > 0) {
          const hdrBuf = Buffer.from(
            ["NATS/1.0", ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`), "", ""].join("\r\n"),
            "utf8",
          );
          const tot = hdrBuf.length + body.length;
          const pfx = Buffer.from(`HMSG ${subject} ${sid}${replyTo ? ` ${replyTo}` : ""} ${hdrBuf.length} ${tot}\r\n`, "utf8");
          sock.write(Buffer.concat([pfx, hdrBuf, body, Buffer.from("\r\n", "utf8")]));
        } else {
          const pfx = Buffer.from(`MSG ${subject} ${sid}${replyTo ? ` ${replyTo}` : ""} ${body.length}\r\n`, "utf8");
          sock.write(Buffer.concat([pfx, body, Buffer.from("\r\n", "utf8")]));
        }
      }
    };

    const findNl = (b: Buffer): number => {
      for (let i = 0; i + 1 < b.length; i += 1) {
        if (b[i] === 0x0d && b[i + 1] === 0x0a) return i;
      }
      return -1;
    };

    const drainBuf = () => {
      if (splitPending) return;
      while (buf.length > 0) {
        const nl = findNl(buf);
        if (nl < 0) return;
        const line = buf.subarray(0, nl).toString("utf8");

        if (line.startsWith("CONNECT ")) {
          buf = buf.subarray(nl + 2);
          const cfg = JSON.parse(line.slice(8)) as { user?: string; pass?: string };
          if (cfg.user !== this.expectedUser || cfg.pass !== this.expectedPass) {
            sock.write("-ERR 'Authorization Violation'\r\n");
            sock.end();
            return;
          }
          authed = true;
          continue;
        }
        if (!authed) {
          sock.write("-ERR 'Authentication Required'\r\n");
          sock.end();
          return;
        }
        if (line === "PING") {
          buf = buf.subarray(nl + 2);
          if (!handshakePingSeen) {
            handshakePingSeen = true;
            splitPending = true;
            // Exercise clustered nats-server v2.15.2 async INFO before PONG AND split-chunk async INFO after PONG
            sock.write(
              'INFO {"server_id":"PRE-PONG","ldm":false}\r\nPONG\r\nINFO {"server_id":"SPLIT-CLUSTER","connect_urls":["10.178.0.2:4222"',
            );
            setTimeout(() => {
              splitPending = false;
              if (!sock.destroyed) {
                sock.write(',"10.178.0.4:4222","10.178.0.6:4222"]}\r\n');
                drainBuf();
              }
            }, 5).unref();
            return;
          }
          sock.write("PONG\r\n");
          continue;
        }
        if (line.startsWith("SUB ")) {
          buf = buf.subarray(nl + 2);
          const [subject, sid] = line.slice(4).trim().split(/\s+/);
          if (subject && sid) subs.set(sid, { subject, remaining: null });
          continue;
        }
        if (line.startsWith("UNSUB ")) {
          buf = buf.subarray(nl + 2);
          const [sid, maxStr] = line.slice(6).trim().split(/\s+/);
          if (sid) {
            if (!maxStr) subs.delete(sid);
            else {
              const cur = subs.get(sid);
              if (cur) cur.remaining = Number(maxStr);
            }
          }
          continue;
        }
        if (line.startsWith("PUB ") || line.startsWith("HPUB ")) {
          const isH = line.startsWith("HPUB ");
          const parts = line.slice(isH ? 5 : 4).trim().split(/\s+/);
          const subject = parts[0]!;
          const replyTo = (isH ? parts.length === 4 : parts.length === 3) ? parts[1]! : null;
          const hdrLen = isH ? Number(parts[parts.length - 2]) : 0;
          const totLen = Number(parts[parts.length - 1]);
          const frameEnd = nl + 2 + totLen + 2;
          if (buf.length < frameEnd) return;
          const hdrRaw = isH ? buf.subarray(nl + 2, nl + 2 + hdrLen).toString("utf8") : "";
          const body = Buffer.from(buf.subarray(nl + 2 + hdrLen, nl + 2 + totLen));
          buf = buf.subarray(frameEnd);

          const headers: Record<string, string> = {};
          if (isH) {
            for (const hl of hdrRaw.split("\r\n").slice(1)) {
              const c = hl.indexOf(":");
              if (c > 0) headers[hl.slice(0, c).trim()] = hl.slice(c + 1).trim();
            }
          }
          this.routePublish(subject, replyTo, headers, body, sendMsg);
          continue;
        }
        buf = buf.subarray(nl + 2);
      }
    };

    sock.on("data", (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);
      drainBuf();
    });
  }

  private routePublish(
    subject: string,
    replyTo: string | null,
    headers: Record<string, string>,
    body: Buffer,
    sendMsg: (subject: string, replyTo: string | null, body: Buffer, headers?: Record<string, string>) => void,
  ): void {
    if (subject.startsWith("ledger.")) {
      this.publishedStreams.push({ subject, headers, body });
      const stream = subject.startsWith("ledger.REQ.") ? "LEDGER_REQ" : "LEDGER_MRK";
      if (replyTo) {
        sendMsg(replyTo, null, Buffer.from(JSON.stringify({ stream, seq: this.nextSeq++ }), "utf8"));
      }
      return;
    }
    if (subject.startsWith("$KV.LED_")) {
      const isReq = subject.startsWith("$KV.LED_REQ.");
      const stream = isReq ? "KV_LED_REQ" : "KV_LED_MRK";
      const map = this.kvStreams.get(stream)!;
      map.set(subject, { seq: this.nextSeq++, subject, headers, body });
      if (replyTo) {
        sendMsg(replyTo, null, Buffer.from(JSON.stringify({ stream, seq: this.nextSeq }), "utf8"));
      }
      return;
    }
    if (subject.startsWith("$JS.API.STREAM.INFO.")) {
      const stream = subject.slice("$JS.API.STREAM.INFO.".length);
      const map = this.kvStreams.get(stream);
      const msgs = map ? map.size : 0;
      const lastSeq = map && map.size > 0 ? Math.max(...[...map.values()].map((m) => m.seq)) : 0;
      if (replyTo) {
        sendMsg(
          replyTo,
          null,
          Buffer.from(JSON.stringify({ config: { name: stream }, state: { messages: msgs, last_seq: lastSeq } }), "utf8"),
        );
      }
      return;
    }
    if (subject.startsWith("$JS.API.CONSUMER.CREATE.")) {
      const stream = subject.slice("$JS.API.CONSUMER.CREATE.".length);
      if (this.failNextConsumerCreate) {
        this.failNextConsumerCreate = false;
        if (replyTo) {
          sendMsg(
            replyTo,
            null,
            Buffer.from(JSON.stringify({ error: { code: 503, description: "simulated raft election" } }), "utf8"),
          );
        }
        return;
      }
      const req = JSON.parse(body.toString("utf8")) as {
        config?: { deliver_subject?: string; deliver_policy?: string; filter_subject?: string };
      };
      if (req.config?.deliver_policy === "last_per_subject" && !req.config?.filter_subject) {
        if (replyTo) {
          sendMsg(
            replyTo,
            null,
            Buffer.from(
              JSON.stringify({
                error: {
                  code: 400,
                  err_code: 10105,
                  description: "consumer delivery policy is deliver last per subject, but optional filter subject is not set",
                },
              }),
              "utf8",
            ),
          );
        }
        return;
      }
      const deliverSubj = req.config?.deliver_subject ?? "";
      const entries = [...(this.kvStreams.get(stream)?.values() ?? [])];
      if (replyTo) {
        sendMsg(
          replyTo,
          null,
          Buffer.from(JSON.stringify({ stream_name: stream, name: "ephem-1", num_pending: entries.length }), "utf8"),
        );
      }
      entries.forEach((item, idx) => {
        const pending = entries.length - 1 - idx;
        // Domain-scoped JetStream ACK subject (`domain: "g9"`)
        const ackReply = `$JS.ACK.g9.G9.${stream}.ephem-1.1.${item.seq}.${idx + 1}.1700000000.${pending}`;
        sendMsg(deliverSubj, ackReply, item.body, item.headers);
      });
      return;
    }
    if (subject.startsWith("$JS.API.CONSUMER.DELETE.")) {
      if (replyTo) sendMsg(replyTo, null, Buffer.from(JSON.stringify({ success: true }), "utf8"));
    }
  }
}

describe("NatsTlsLedgerFabric & PN-18 dual shadow wiring", () => {
  const tempDirs: string[] = [];
  const servers: MiniNatsTlsJetStreamServer[] = [];

  afterEach(async () => {
    while (servers.length) {
      await servers.pop()!.close();
    }
    while (tempDirs.length) {
      rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it("parses CREDENTIALS_DIRECTORY nats.env + nats-ca.crt, deduplicates endpoints, refuses plaintext, and redacts credentials", () => {
    const dir = mkdtempSync(join(tmpdir(), "crm-nats-cfg-"));
    tempDirs.push(dir);
    const pki = generateEphemeralPki(dir);
    writeFileSync(join(dir, "nats-ca.crt"), pki.caPem);
    const secretToken = "sec-tok-9911";
    writeFileSync(
      join(dir, "nats.env"),
      [
        "# PN-18 credentials",
        'NATS_URL="tls://10.178.0.4:4222,tls://10.178.0.6:4222,tls://10.178.0.4:4222"',
        "NATS_USER=vm-crm",
        `NATS_PASSWORD=${secretToken}`,
        "NATS_CA_FILE=/nonexistent/because/cred/ca/wins",
      ].join("\n"),
    );

    const cfg = natsSettingsFromEnv({ CREDENTIALS_DIRECTORY: dir } as unknown as NodeJS.ProcessEnv)!;
    expect(cfg.endpoints).toEqual([
      { host: "10.178.0.4", port: 4222 },
      { host: "10.178.0.6", port: 4222 },
    ]);
    expect(cfg.username).toBe("vm-crm");
    expect(describeNats(cfg)).toBe("tls://10.178.0.4:4222 (+1 peers, vm-crm)");
    expect(describeNats(cfg)).not.toContain(secretToken);

    expect(() =>
      natsSettingsFromEnv({
        NATS_URL: "nats://10.178.0.4:4222",
        NATS_USER: "vm-crm",
        NATS_PASSWORD: "x",
        NATS_CA_FILE: pki.caPath,
      } as unknown as NodeJS.ProcessEnv),
    ).toThrow(NatsFabricError);
  });

  it("fails over across cluster endpoints, publishes stream+KV envelopes over TLS, handles KV DEL tombstones, and wires MarkFlow dual shadow", async () => {
    const dir = mkdtempSync(join(tmpdir(), "crm-nats-tls-"));
    tempDirs.push(dir);
    const pki = generateEphemeralPki(dir);

    const srv = new MiniNatsTlsJetStreamServer(pki, "vm-crm", "pass-crm");
    servers.push(srv);
    const livePort = await srv.listen();

    writeFileSync(join(dir, "nats-ca.crt"), pki.caPem);
    writeFileSync(
      join(dir, "nats.env"),
      [
        // First endpoint is closed port 1 -> fabric must fail over to livePort seamlessly
        `NATS_URL=tls://127.0.0.1:1,tls://127.0.0.1:${livePort}`,
        "NATS_USER=vm-crm",
        "NATS_PASSWORD=pass-crm",
      ].join("\n"),
    );

    const db = await openTestDb();
    try {
      const INQ = "INQ-PN18-1";
      const CUST = "CUST-PN18-1";
      const LOT = "glovis|2026-11-05|시화|A|101";
      const crm = new CrmRepository(db);
      await crm.upsertCustomer({ customer_id: CUST, name: "Almaty Buyer", country: "KZ", phone: "+77010001111", channel: "whatsapp" });
      await crm.upsertInquiry({ inquiry_id: INQ, customer_id: CUST, created_at: "2026-11-05T13:50:00Z", text: "싼타페 문의", source: "whatsapp" });

      const env = {
        CREDENTIALS_DIRECTORY: dir,
        CRM_MARK_TRANSPORT: "dual",
        ARCH_EPOCH: "g9-pn18-20261105",
      } as unknown as NodeJS.ProcessEnv;

      const wired = await crmMarkLedgerFromEnv(db, env);
      expect(wired.adapter).not.toBeNull();
      expect(wired.note).toContain("원장 dual(tls://127.0.0.1:1 (+1 peers, vm-crm))");

      // Seed an inbound AAA mark envelope (with multi-byte Korean text in view to exercise byte-accurate HMSG/MSG framing)
      const reqId = deriveHex32("pn18-req-1");
      const markId = deriveHex32(`mark|${INQ}|VIS:GL113601`);
      const markOid = `aaa.mark:${markId}`;
      const markView: Record<string, unknown> = {
        mark_id: markId,
        target: "VEHICLE",
        origin: `crm.mark_set:${reqId}`,
        active: true,
        inquiry_ref: INQ,
        lot_key: LOT,
        since: "2026-11-05T14:00:00+00:00",
        vehicle_key: "VIS:GL113601",
        customer_oid: `crm.customer:${CUST}`,
        label: "현대 싼타페 오토벨 시화",
      };
      const markFp = computeStateFingerprint(markOid, 1, markView);
      const markVfp = computeViewFingerprint(markOid, 1, markView);
      const markAtMicros = Date.parse("2026-11-05T14:00:00Z") * 1000;
      const markEntryId = deriveHex32("aaa-entry-1");
      const markEnv: FabricEnvelope = {
        entry_id: markEntryId,
        ledger: "MRK",
        seq: 1,
        epoch: "g9-pn18-20261105",
        vm: "aaa",
        oid: markOid,
        kind: "aaa.mark",
        sync_rev: 1,
        op: "create",
        change: "marked",
        view: markView,
        view_fingerprint: markVfp,
        entry_hash: computeEntryHash({
          schema_ver: 1,
          entry_id: markEntryId,
          ledger: "MRK",
          epoch: "g9-pn18-20261105",
          vm: "aaa",
          oid: markOid,
          sync_rev: 1,
          op: "create",
          change: "marked",
          method: "aaa.Mark.request",
          cause: [],
          actor: "vm:aaa",
          lease_fencing: null,
          policy_set_version: null,
          refs: {},
          view: markView,
          fingerprint: markFp,
          view_fingerprint: markVfp,
          at_micros: markAtMicros,
        }),
        at_micros: markAtMicros,
      };
      srv.seedKv("KV_LED_MRK", `$KV.LED_MRK.aaa.mark.${Buffer.from(markId).toString("base64url")}`, markEnv);

      const mqSent: string[] = [];
      const mqPub: StudioPublisher = {
        async publish(type) {
          mqSent.push(type);
        },
      };
      const flow = new WebDraftFlow(db, {
        publisher: mqPub,
        approver: null,
        marksLedger: wired.adapter,
      });

      const res = await flow.marks.set({
        requestId: reqId,
        source: "screen",
        screenRequest: "scr-pn18",
        inquiryId: INQ,
        customerId: CUST,
        country: "KZ",
        vehicles: [{ lot_key: LOT, vis: "GL113601" }],
        by: "operator",
      });
      expect(res.sent).toBe(true);
      expect(mqSent).toEqual(["mark.set"]);

      // Wait briefly for fire-and-forget dual shadow publish over TLS
      for (let i = 0; i < 30 && srv.publishedStreams.length === 0; i += 1) {
        await new Promise((r) => setTimeout(r, 20));
      }
      expect(srv.publishedStreams).toHaveLength(1);
      expect(srv.publishedStreams[0]!.subject).toBe("ledger.REQ.arch.request.create");
      expect(srv.publishedStreams[0]!.headers["Nats-Msg-Id"]).toHaveLength(32);

      // Periodic resend() triggers non-blocking fireShadowSyncDual() which pulls KV_LED_MRK + KV_LED_REQ into replica
      await flow.marks.resend();
      for (
        let i = 0;
        i < 40 &&
        (wired.adapter!.replica.buildStudioMarksSnapshot(INQ).active_count === 0 ||
          wired.adapter!.replica.buildStudioMarksSnapshot(INQ).requests.length === 0);
        i += 1
      ) {
        await new Promise((r) => setTimeout(r, 20));
      }
      const snap = wired.adapter!.replica.buildStudioMarksSnapshot(INQ);
      expect(snap.active_count).toBe(1);
      expect(snap.cars.some((c) => c.vehicle_key === "VIS:GL113601" && c.status === "active")).toBe(true);
      expect(snap.requests).toHaveLength(1);

      // Verify KV tombstone delete removes key cleanly from snapshotKvBucket
      const client = new CrmMarkLedgerClient("g9-pn18-20261105");
      const dummyEntry = client.proposeMarkClear(
        { reqId: deriveHex32("del-test"), inquiryRef: INQ, customerOid: `crm.customer:${CUST}`, by: "op", orderAt: new Date() },
        "op",
        new Date(),
      );
      const delEnv: FabricEnvelope = { ...toFabricEnvelope(dummyEntry, 99), op: "delete" };
      await (wired.fabric as NatsTlsLedgerFabric).publishEnvelope(delEnv);
      const reqSnap = await wired.fabric!.snapshotKvBucket("REQ");
      expect(reqSnap.find((e) => e.oid === dummyEntry.oid)).toBeUndefined();

      // Verify transient CONSUMER.CREATE failure cleans up donePromise timer without unhandledRejection
      let unhandled = 0;
      const onUnhandled = () => {
        unhandled += 1;
      };
      process.on("unhandledRejection", onUnhandled);
      const shortTimeoutFabric = new NatsTlsLedgerFabric({
        ...natsSettingsFromEnv(env)!,
        requestTimeoutMs: 80,
      });
      try {
        srv.failNextConsumerCreate = true;
        await expect(shortTimeoutFabric.snapshotKvBucket("MRK")).rejects.toThrow(/simulated raft election/);
        await new Promise((r) => setTimeout(r, 180));
        expect(unhandled).toBe(0);
      } finally {
        process.off("unhandledRejection", onUnhandled);
        await shortTimeoutFabric.close();
      }

      await wired.fabric?.close();
    } finally {
      await db.close();
    }
  });
});
