import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildCustomerInquiryMarks, buildMarks, sanitizeCloudTrackEventForCustomer } from "../src/cloud/marks.js";
import type { Db } from "../src/storage/db.js";
import { MarkRepository } from "../src/storage/marks.js";
import { CrmRepository } from "../src/storage/repository.js";
import { MarkFlow, MarkInputError } from "../src/studio/marks.js";
import {
  canonicalizeJson,
  computeEntryHash,
  computeStateFingerprint,
  computeViewFingerprint,
  CrmMarkLedgerAdapter,
  CrmMarkLedgerClient,
  CrmMarkLedgerReplica,
  deriveHex32,
  formatRfc3339Utc,
  InMemoryLedgerFabric,
  kvEntryKey,
  MarkLedgerError,
  parseMarkTransportMode,
  resolveMarkTransportModeFromEnv,
  sanitizeTrackPayloadForCustomerOutbound,
  sha256Hex,
  toFabricEnvelope,
  type EntryHashPreimage,
  type FabricEnvelope,
} from "../src/studio/marks-ledger.js";
import { openTestDb, resetTestDb } from "./helpers/db.js";

let db: Db;
beforeAll(async () => {
  db = await openTestDb();
});
beforeEach(async () => resetTestDb(db));
afterAll(async () => db?.close());

const INQ = "INQ_261105-001";
const INQ2 = "INQ_261105-002";
const CUST = "CWA-0a1b2c3d4e";
const LOT_GLOVIS = "glovis|1136|1100||0101";
const LOT_KCAR = "kcar|E1001|ANSEONG||7";
const EPOCH = "20261105-p43";
const R = (n: number) => n.toString(16).padStart(32, "0");

function makeMrkEnvelope(params: {
  seq: number;
  oid: string;
  kind: "aaa.mark" | "aaa.track_event";
  syncRev: number;
  op?: "create" | "update";
  change: string;
  fullState: Record<string, unknown>;
  view: Record<string, unknown>;
  atIso?: string;
}): FabricEnvelope {
  const at = new Date(params.atIso ?? "2026-11-05T04:00:00Z");
  const atMicros = Math.round(at.getTime() * 1000);
  const entryId = deriveHex32(`entry|${params.oid}|${params.syncRev}`);
  const fp = computeStateFingerprint(params.oid, params.syncRev, params.fullState);
  const vfp = computeViewFingerprint(params.oid, params.syncRev, params.view);
  const preimage: EntryHashPreimage = {
    schema_ver: 1,
    entry_id: entryId,
    ledger: "MRK",
    epoch: EPOCH,
    vm: "aaa",
    oid: params.oid,
    sync_rev: params.syncRev,
    op: params.op ?? (params.syncRev === 1 ? "create" : "update"),
    change: params.change,
    method: params.kind === "aaa.mark" ? "aaa.Mark.request" : "aaa.Mark.subscribe_track",
    cause: [],
    actor: "vm:aaa",
    lease_fencing: null,
    policy_set_version: null,
    refs: {},
    view: params.view,
    fingerprint: fp,
    view_fingerprint: vfp,
    at_micros: atMicros,
  };
  return {
    entry_id: entryId,
    ledger: "MRK",
    seq: params.seq,
    epoch: EPOCH,
    vm: "aaa",
    oid: params.oid,
    kind: params.kind,
    sync_rev: params.syncRev,
    op: preimage.op,
    change: params.change,
    view: params.view,
    view_fingerprint: vfp,
    entry_hash: computeEntryHash(preimage),
    at_micros: atMicros,
  };
}

function makeReqDecisionEnvelope(params: {
  seq: number;
  reqId: string;
  requestOid: string;
  reqKind: "aaa.mark.set" | "aaa.mark.clear";
  input: Record<string, unknown>;
  state: "done" | "rejected" | "expired";
  reasonCode: string;
  resultOid?: string | null;
  causeEntryId: string;
  atIso?: string;
}): FabricEnvelope {
  const oid = `arch.request:${params.reqId}`;
  const decisionOid = `aaa.req_decision:${params.reqId}`;
  const at = new Date(params.atIso ?? "2026-11-05T04:00:05Z");
  const atMicros = Math.round(at.getTime() * 1000);
  const dec: Record<string, unknown> = {
    oid: decisionOid,
    state: params.state,
    reason_code: params.reasonCode,
    ...(params.resultOid ? { result_oid: params.resultOid } : {}),
  };
  const fullState: Record<string, unknown> = {
    request_oid: params.requestOid,
    kind: params.reqKind,
    from_vm: "crm",
    to_vm: "aaa",
    target_kind: "aaa.mark",
    input: params.input,
    idem: params.reqId,
    decision: dec,
  };
  const view: Record<string, unknown> = {
    request_oid: params.requestOid,
    kind: params.reqKind,
    from_vm: "crm",
    to_vm: "aaa",
    target_kind: "aaa.mark",
    input: params.input,
    idem: params.reqId,
    "decision.oid": decisionOid,
    "decision.state": params.state,
    "decision.reason_code": params.reasonCode,
    ...(params.resultOid ? { "decision.result_oid": params.resultOid } : {}),
  };
  const entryId = deriveHex32(`entry|${oid}|2`);
  const fp = computeStateFingerprint(oid, 2, fullState);
  const vfp = computeViewFingerprint(oid, 2, view);
  const change = params.state === "rejected" ? "rejected" : "decided";
  const preimage: EntryHashPreimage = {
    schema_ver: 1,
    entry_id: entryId,
    ledger: "REQ",
    epoch: EPOCH,
    vm: "aaa",
    oid,
    sync_rev: 2,
    op: "update",
    change,
    method: "arch.Request.decide",
    cause: [params.causeEntryId],
    actor: "vm:aaa",
    lease_fencing: null,
    policy_set_version: null,
    refs: {},
    view,
    fingerprint: fp,
    view_fingerprint: vfp,
    at_micros: atMicros,
  };
  return {
    entry_id: entryId,
    ledger: "REQ",
    seq: params.seq,
    epoch: EPOCH,
    vm: "aaa",
    oid,
    kind: "arch.request",
    sync_rev: 2,
    op: "update",
    change,
    view,
    view_fingerprint: vfp,
    entry_hash: computeEntryHash(preimage),
    at_micros: atMicros,
  };
}

describe("029_marks_ledger schema & constraints", () => {
  it("accepts VIS: and LOT:glovis|... vehicle_keys, blocks P:<plate>, and enforces both legacy and ledger event uniqueness", async () => {
    await db.query(
      `INSERT INTO crm_mark_requests (
          request_id, kind, source, inquiry_id, customer_id, requested_by, created_at,
          request_oid, transport, decision_state, decision_reason
       ) VALUES ($1, 'set', 'screen', $2, $3, 'kim', now(), $4, 'ledger', 'done', 'OK')`,
      [R(1), INQ, CUST, `crm.mark_set:${R(1)}`],
    );
    await expect(
      db.query(
        `INSERT INTO crm_mark_requests (request_id, kind, source, inquiry_id, customer_id, requested_by, created_at, transport)
         VALUES ($1, 'set', 'screen', $2, $3, 'kim', now(), 'grpc')`,
        [R(2), INQ, CUST],
      ),
    ).rejects.toThrow();

    // glovis lot_key contains 's' and empty lane — verifies POSIX [^|[:space:]] check
    await db.query(
      `INSERT INTO crm_marks (
          inquiry_id, lot_key, customer_id, status, source, request_id, created_at, updated_at,
          mark_oid, vehicle_key, vehicle_key_prev, ledger_sync_rev
       ) VALUES ($1, $2, $3, 'marked', 'screen', $4, now(), now(), 'aaa.mark:MK-0123456789abcdef', $5, $6, 2)`,
      [INQ, LOT_GLOVIS, CUST, R(1), "VIS:AB123456", `LOT:${LOT_GLOVIS}`],
    );
    await expect(
      db.query(
        `INSERT INTO crm_marks (
            inquiry_id, lot_key, customer_id, status, source, request_id, created_at, updated_at, vehicle_key
         ) VALUES ($1, $2, $3, 'requested', 'screen', $4, now(), now(), 'P:12GA3456')`,
        [INQ, LOT_KCAR, CUST, R(1)],
      ),
    ).rejects.toThrow();

    // Ledger track events allow mark_id IS NULL and deduplicate per (event_id, inquiry_id)
    const insertLedgerEvent = (inq: string) =>
      db.query(
        `INSERT INTO crm_track_events (
            inquiry_id, customer_id, mark_id, kind, at, lot_key, data, request_id, received_at, event_id, mark_oid
         ) VALUES ($1, $2, NULL, 'RELIST', '2026-11-05T04:00:00Z', $3, '{}', $4, now(), 'EV-1001', 'aaa.mark:MK-0123456789abcdef')
         ON CONFLICT (event_id, inquiry_id) WHERE event_id IS NOT NULL DO NOTHING RETURNING id`,
        [inq, CUST, LOT_GLOVIS, R(9)],
      );
    expect((await insertLedgerEvent(INQ)).rows).toHaveLength(1);
    expect((await insertLedgerEvent(INQ)).rows).toHaveLength(0);
    expect((await insertLedgerEvent(INQ2)).rows).toHaveLength(1);
  });
});

describe("CrmMarkLedgerClient & canonical digest parity", () => {
  it("produces deterministic RFC 8785 JSON, KV keys, and SHA-256 digests matching Rust architector-ledger", () => {
    expect(parseMarkTransportMode(undefined)).toBe("mq");
    expect(parseMarkTransportMode(" DUAL ")).toBe("dual");
    expect(parseMarkTransportMode("ledger")).toBe("ledger");
    expect(() => parseMarkTransportMode("http")).toThrow(MarkLedgerError);

    expect(canonicalizeJson({ b: 1, a: -0, c: [true, null, "x"] })).toBe('{"a":0,"b":1,"c":[true,null,"x"]}');
    expect(formatRfc3339Utc(new Date("2026-11-05T04:00:00.000Z"))).toBe("2026-11-05T04:00:00+00:00");
    expect(kvEntryKey("aaa.mark:MK-abcdef0123456789")).toBe("aaa.mark.TUstYWJjZGVmMDEyMzQ1Njc4OQ");

    const client = new CrmMarkLedgerClient(EPOCH);
    const orderAt = new Date("2026-11-05T04:00:00Z");
    const at = new Date("2026-11-05T04:00:01Z");
    const entry = client.proposeMarkSet(
      {
        reqId: R(1),
        inquiryRef: INQ,
        customerOid: `crm.customer:${CUST}`,
        country: "KZ",
        by: "user:kim",
        orderAt,
        vehicles: [
          { lot_key: LOT_GLOVIS, vis: null },
          { lot_key: LOT_KCAR, vis: "AB123456" },
          { lot_key: LOT_GLOVIS, vis: null }, // duplicate lot_key deduplicated
        ],
      },
      "user:kim",
      at,
    );

    expect(entry.oid).toBe(`arch.request:${R(1)}`);
    expect(entry.entry_id).toBe(sha256Hex(`entry|arch.request:${R(1)}|1`).slice(0, 32));
    expect(entry.view?.request_oid).toBe(`crm.mark_set:${R(1)}`);
    expect((entry.view?.input as { vehicles: unknown[] }).vehicles).toEqual([
      { vehicle_key: `LOT:${LOT_GLOVIS}`, lot_key: LOT_GLOVIS },
      { vehicle_key: "VIS:AB123456", lot_key: LOT_KCAR },
    ]);

    // Verify replica accepts envelope with exact view_fingerprint check
    const replica = new CrmMarkLedgerReplica();
    const env = toFabricEnvelope(entry, 1);
    expect(replica.ingestEnvelope(env)).toEqual({ status: "applied" });
    expect(() => replica.ingestEnvelope({ ...env, sync_rev: 2, view_fingerprint: "0".repeat(64) })).toThrow(/view_fingerprint mismatch/);
  });

  it("enforces D-045 P3 boundaries (blocks P:<plate>, 17-char VIN, Korean plate, >200 batch) and strips hammer_manwon outbound", () => {
    const client = new CrmMarkLedgerClient(EPOCH);
    const now = new Date("2026-11-05T04:00:00Z");

    expect(() =>
      client.proposeMarkSet(
        {
          inquiryRef: INQ,
          customerOid: `crm.customer:${CUST}`,
          by: "kim",
          orderAt: now,
          vehicles: [{ vehicle_key: "P:12가3456", lot_key: LOT_KCAR }],
        },
        "user:kim",
        now,
      ),
    ).toThrow(MarkLedgerError);

    expect(() =>
      client.proposeMarkSet(
        {
          inquiryRef: INQ,
          customerOid: `crm.customer:${CUST}`,
          label: "KMHXX00XXXX000001",
          by: "kim",
          orderAt: now,
          vehicles: [{ lot_key: LOT_KCAR, vis: "AB123456" }],
        },
        "user:kim",
        now,
      ),
    ).toThrow(MarkLedgerError);

    expect(() =>
      client.proposeMarkSet(
        {
          inquiryRef: INQ,
          customerOid: `crm.customer:${CUST}`,
          by: "kim",
          orderAt: now,
          vehicles: Array.from({ length: 201 }, (_, i) => ({ lot_key: `kcar|E1001|ANSEONG||${i + 1}`, vis: null })),
        },
        "user:kim",
        now,
      ),
    ).toThrow(/1\.\.=200/);

    const sanitized = sanitizeTrackPayloadForCustomerOutbound({
      lot: { maker: "기아", name: "쏘렌토", start_manwon: 2100 },
      result: { status: "낙찰", hammer_manwon: 2250, hammer_krw: 22_500_000, reason: null },
      plate: "12가3456",
    });
    expect(sanitized).toEqual({
      lot: { maker: "기아", name: "쏘렌토", start_manwon: 2100 },
      result: { status: "낙찰", reason: null },
    });

    const cloudEv = sanitizeCloudTrackEventForCustomer({
      kind: "RESULT",
      at: "2026-11-05T04:00:00Z",
      vis: "AB123456",
      house: "오토벨",
      lot: null,
      history: null,
      price: null,
      result: { status: "낙찰", hammer_manwon: 2250, reason: null },
      other: null,
      expired: null,
    });
    expect(cloudEv.result).toEqual({ status: "낙찰", hammer_manwon: null, reason: null });
  });
});

describe("CrmMarkLedgerAdapter & MarkFlow transport modes (mq | dual | ledger)", () => {
  it("runs zero-RPC ledger cutover: set -> LOT->VIS promotion -> track_event (RESULT + EXPIRED) -> Q2-7 requested protection -> buildMarks", async () => {
    const crm = new CrmRepository(db);
    await crm.upsertCustomer({ customer_id: CUST, name: "Almaty Buyer", country: "KZ", phone: "+77010001111", channel: "whatsapp" });
    await crm.upsertInquiry({ inquiry_id: INQ, customer_id: CUST, created_at: "2026-11-05T03:50:00Z", text: "Sorento", source: "whatsapp" });

    const fabric = new InMemoryLedgerFabric();
    let clockMs = Date.parse("2026-11-05T04:00:00Z");
    const now = () => new Date(clockMs);
    const logs: string[] = [];
    const adapter = new CrmMarkLedgerAdapter(db, { epoch: EPOCH, transport: "ledger", fabric, now });
    const flow = new MarkFlow(db, { publisher: null, ledger: adapter, transport: "ledger", now, log: (l) => logs.push(l) });

    expect(flow.canRequest).toBe(true);
    const setRes = await flow.set({
      requestId: R(10),
      source: "screen",
      screenRequest: "scr-10",
      inquiryId: INQ,
      customerId: CUST,
      country: "KZ",
      vehicles: [{ lot_key: LOT_GLOVIS, vis: null }],
      by: "kim",
    });
    expect(setRes.sent).toBe(true);
    expect(setRes.row.request_oid).toBe(`crm.mark_set:${R(10)}`);
    expect(setRes.row.transport).toBe("ledger");
    expect(fabric.streamLog).toHaveLength(1);

    // AAA creates mark MK-glovis0000000001 as LOT:glovis|1136|1100||0101 and decides arch.request
    const markId = "MK-glovis0000000001";
    const markOid = `aaa.mark:${markId}`;
    await fabric.publishEnvelope(
      makeMrkEnvelope({
        seq: 2,
        oid: markOid,
        kind: "aaa.mark",
        syncRev: 1,
        change: "marked",
        fullState: {
          mark_id: markId,
          target: "VEHICLE",
          origin: `crm.mark_set:${R(10)}`,
          active: true,
          inquiry_ref: INQ,
          lot_key: LOT_GLOVIS,
          since: "2026-11-05T04:00:02+00:00",
          vehicle_key: `LOT:${LOT_GLOVIS}`,
          customer_oid: `crm.customer:${CUST}`,
        },
        view: {
          mark_id: markId,
          target: "VEHICLE",
          origin: `crm.mark_set:${R(10)}`,
          active: true,
          inquiry_ref: INQ,
          lot_key: LOT_GLOVIS,
          since: "2026-11-05T04:00:02+00:00",
          vehicle_key: `LOT:${LOT_GLOVIS}`,
          customer_oid: `crm.customer:${CUST}`,
        },
      }),
    );
    await fabric.publishEnvelope(
      makeReqDecisionEnvelope({
        seq: 3,
        reqId: R(10),
        requestOid: `crm.mark_set:${R(10)}`,
        reqKind: "aaa.mark.set",
        input: { inquiry_ref: INQ, customer_oid: `crm.customer:${CUST}`, order_at: "2026-11-05T04:00:00+00:00" },
        state: "done",
        reasonCode: "OK",
        resultOid: markOid,
        causeEntryId: fabric.streamLog[0]!.envelope.entry_id,
      }),
    );

    // Zero-RPC list syncs local replica + PG without any MQ publisher!
    clockMs += 5_000;
    const listRes = await flow.list({ requestId: R(11), screenRequest: "scr-11", inquiryId: INQ, customerId: CUST, by: "kim" });
    expect(listRes.sent).toBe(true);
    expect(listRes.row.decision_state).toBe("done");

    // Promote LOT:... -> VIS:GL113601 (preserves vehicle_key_prev) + emit RESULT event with hammer_manwon
    await adapter.applyEnvelopeToDb(
      makeMrkEnvelope({
        seq: 4,
        oid: markOid,
        kind: "aaa.mark",
        syncRev: 2,
        change: "promoted_vis",
        fullState: {
          mark_id: markId,
          target: "VEHICLE",
          origin: `crm.mark_set:${R(10)}`,
          active: true,
          inquiry_ref: INQ,
          lot_key: LOT_GLOVIS,
          since: "2026-11-05T04:00:02+00:00",
          vehicle_key: "VIS:GL113601",
          vehicle_key_prev: `LOT:${LOT_GLOVIS}`,
          customer_oid: `crm.customer:${CUST}`,
        },
        view: {
          mark_id: markId,
          target: "VEHICLE",
          origin: `crm.mark_set:${R(10)}`,
          active: true,
          inquiry_ref: INQ,
          lot_key: LOT_GLOVIS,
          since: "2026-11-05T04:00:02+00:00",
          vehicle_key: "VIS:GL113601",
          vehicle_key_prev: `LOT:${LOT_GLOVIS}`,
          customer_oid: `crm.customer:${CUST}`,
        },
      }),
    );

    const trackView = {
      event_id: "EV-RES-1",
      mark_oid: markOid,
      "track.inquiry_ref": INQ,
      "track.kind": "RESULT",
      "track.at": "2026-11-05T04:10:00+00:00",
      "track.lot_key": LOT_GLOVIS,
      "track.payload": {
        vis: "GL113601",
        result: { status: "낙찰", hammer_manwon: 2480, reason: null },
      },
    };
    await adapter.applyEnvelopeToDb(
      makeMrkEnvelope({
        seq: 5,
        oid: `aaa.track_event:TE-EV-RES-1-${deriveHex32(INQ).slice(0, 8)}`,
        kind: "aaa.track_event",
        syncRev: 1,
        change: "track_emitted",
        fullState: {
          event_id: "EV-RES-1",
          mark_oid: markOid,
          track: {
            inquiry_ref: INQ,
            kind: "RESULT",
            at: "2026-11-05T04:10:00+00:00",
            lot_key: LOT_GLOVIS,
            payload: trackView["track.payload"],
          },
        },
        view: trackView,
      }),
    );

    // Verify buildMarks links event via mark_oid (when mark_id is NULL) and never exposes raw lot_key
    const marksFile = await buildMarks(db, new Date("2026-11-05T04:15:00Z"), { available: true });
    const inqSnap = marksFile.inquiries.find((x) => x.inquiry_id === INQ)!;
    expect(inqSnap.active).toBe(1);
    expect(inqSnap.cars[0]).toMatchObject({
      vis: "GL113601",
      house: "오토벨",
      status: "marked",
      active: true,
    });
    expect(inqSnap.cars[0]!.events).toHaveLength(1);
    expect(inqSnap.cars[0]!.events[0]!.kind).toBe("RESULT");
    expect(inqSnap.cars[0]!.events[0]!.result?.hammer_manwon).toBe(2480);
    expect(JSON.stringify(marksFile)).not.toContain(LOT_GLOVIS);

    // Q-CRM-001 Q2-7: if car expires, then user submits a newer set (status='requested'), an older/stale inactive
    // mark projection from R(10) MUST NOT overwrite the newer pending `requested` row!
    await adapter.applyEnvelopeToDb(
      makeMrkEnvelope({
        seq: 6,
        oid: `aaa.track_event:TE-EV-EXP-1-${deriveHex32(INQ).slice(0, 8)}`,
        kind: "aaa.track_event",
        syncRev: 1,
        change: "track_emitted",
        fullState: {
          event_id: "EV-EXP-1",
          mark_oid: markOid,
          track: {
            inquiry_ref: INQ,
            kind: "EXPIRED",
            at: "2026-11-19T04:00:00+00:00",
            lot_key: LOT_GLOVIS,
            payload: { expired: { days: 14, last_date: "2026-11-05" } },
          },
        },
        view: {
          event_id: "EV-EXP-1",
          mark_oid: markOid,
          "track.inquiry_ref": INQ,
          "track.kind": "EXPIRED",
          "track.at": "2026-11-19T04:00:00+00:00",
          "track.lot_key": LOT_GLOVIS,
          "track.payload": { expired: { days: 14, last_date: "2026-11-05" } },
        },
      }),
    );

    clockMs = Date.parse("2026-11-20T00:00:00Z");
    await flow.set({
      requestId: R(12),
      source: "screen",
      screenRequest: "scr-12",
      inquiryId: INQ,
      customerId: CUST,
      country: "KZ",
      vehicles: [{ lot_key: LOT_GLOVIS, vis: "GL113601" }],
      by: "kim",
    });

    // Stale inactive mark update from older origin R(10) arrives with sync_rev=3
    await adapter.applyEnvelopeToDb(
      makeMrkEnvelope({
        seq: 7,
        oid: markOid,
        kind: "aaa.mark",
        syncRev: 3,
        change: "expired",
        fullState: {
          mark_id: markId,
          target: "VEHICLE",
          origin: `crm.mark_set:${R(10)}`,
          active: false,
          ended: "expired",
          until: "2026-11-19T04:00:00+00:00",
          inquiry_ref: INQ,
          lot_key: LOT_GLOVIS,
          since: "2026-11-05T04:00:02+00:00",
          vehicle_key: "VIS:GL113601",
          customer_oid: `crm.customer:${CUST}`,
        },
        view: {
          mark_id: markId,
          target: "VEHICLE",
          origin: `crm.mark_set:${R(10)}`,
          active: false,
          ended: "expired",
          until: "2026-11-19T04:00:00+00:00",
          inquiry_ref: INQ,
          lot_key: LOT_GLOVIS,
          since: "2026-11-05T04:00:02+00:00",
          vehicle_key: "VIS:GL113601",
          customer_oid: `crm.customer:${CUST}`,
        },
      }),
    );

    const repo = new MarkRepository(db);
    const carAfter = (await repo.marksOf([INQ])).find((m) => m.lot_key === LOT_GLOVIS)!;
    expect(carAfter.status).toBe("requested");
    expect(carAfter.active).toBe(false);
    expect(carAfter.ended).toBeNull();
    expect(adapter.replica.buildStudioMarksSnapshot(INQ).requested_count).toBe(1);

    // Re-mark regression (Claude review Blocker #1): newly minted MK-<id> from R(12) arrives at sync_rev=1
    // and MUST cleanly overwrite the row even though the older mark MK-glovis001 had sync_rev=3!
    const newMarkId = "MK-glovis002-r12";
    await adapter.applyEnvelopeToDb(
      makeMrkEnvelope({
        seq: 8,
        oid: `aaa.mark:${newMarkId}`,
        kind: "aaa.mark",
        syncRev: 1,
        change: "marked",
        fullState: {
          mark_id: newMarkId,
          target: "VEHICLE",
          origin: `crm.mark_set:${R(12)}`,
          active: true,
          inquiry_ref: INQ,
          lot_key: LOT_GLOVIS,
          since: "2026-11-20T00:00:02+00:00",
          vehicle_key: "VIS:GL113601",
          customer_oid: `crm.customer:${CUST}`,
        },
        view: {
          mark_id: newMarkId,
          target: "VEHICLE",
          origin: `crm.mark_set:${R(12)}`,
          active: true,
          inquiry_ref: INQ,
          lot_key: LOT_GLOVIS,
          since: "2026-11-20T00:00:02+00:00",
          vehicle_key: "VIS:GL113601",
          customer_oid: `crm.customer:${CUST}`,
        },
      }),
    );
    const carAfterRemark = (await repo.marksOf([INQ])).find((m) => m.lot_key === LOT_GLOVIS)!;
    expect(carAfterRemark.active).toBe(true);
    expect(carAfterRemark.status).toBe("marked");
    expect(carAfterRemark.mark_oid).toBe(`aaa.mark:${newMarkId}`);
    expect(carAfterRemark.ledger_sync_rev).toBe(1);

    // Customer outbound sanitization (D-045 Q2-5): hammer_manwon is preserved in operator Studio snapshot
    // (`inqSnap` above) and stripped in customer-outbound payloads.
    const outboundEvents = adapter.replica.buildCustomerOutboundEvents(INQ);
    const resOutbound = outboundEvents.find((e) => e.event_id === "EV-RES-1")!;
    expect(JSON.stringify(resOutbound)).not.toContain("hammer_manwon");
    expect(JSON.stringify(resOutbound)).not.toContain("hammer_krw");

    // Legacy MQ MarkRepository.addEvents continues to work identically after 029_marks_ledger (crm_track_events_once intact)
    const legacyAdded = await repo.addEvents(
      {
        inquiryId: INQ,
        customerRef: CUST,
        events: [
          {
            markId: 777,
            kind: "PRICE_CHANGE",
            at: "2026-11-20T01:00:00Z",
            lotKey: LOT_KCAR,
            vis: "AB123456",
            lot: null,
            history: null,
            price: { old_manwon: 2100, new_manwon: 1990 },
            result: null,
            other: null,
            expired: null,
          },
        ],
      },
      R(19),
      "2026-11-20T01:00:01Z",
    );
    expect(legacyAdded.added).toBe(1);
    const legacyDup = await repo.addEvents(
      {
        inquiryId: INQ,
        customerRef: CUST,
        events: [
          {
            markId: 777,
            kind: "PRICE_CHANGE",
            at: "2026-11-20T01:00:00Z",
            lotKey: LOT_KCAR,
            vis: "AB123456",
            lot: null,
            history: null,
            price: { old_manwon: 2100, new_manwon: 1990 },
            result: null,
            other: null,
            expired: null,
          },
        ],
      },
      R(19),
      "2026-11-20T01:00:02Z",
    );
    expect(legacyDup.added).toBe(0);

    // Log lines never leak inquiry_id, customer_id, VIS, or lot_key
    for (const secret of [INQ, CUST, "GL113601", LOT_GLOVIS]) {
      expect(logs.join("\n")).not.toContain(secret);
    }
  });

  it("supports dual shadow mode without mutating primary MQ PG state or failing when shadow fabric errors", async () => {
    const published: string[] = [];
    const publisher = {
      publish: async (type: string, requestId: string) => {
        published.push(`${type}:${requestId}`);
      },
    };
    const brokenFabric = {
      publishEnvelope: async () => {
        throw new Error("nats-offline");
      },
      snapshotKvBucket: async () => [],
    };
    const logs: string[] = [];
    const adapter = new CrmMarkLedgerAdapter(db, { epoch: EPOCH, transport: "dual", fabric: brokenFabric });
    const flow = new MarkFlow(db, { publisher, ledger: adapter, transport: "dual", log: (l) => logs.push(l) });

    const res = await flow.set({
      requestId: R(20),
      source: "screen",
      screenRequest: "scr-20",
      inquiryId: INQ,
      customerId: CUST,
      country: "KZ",
      vehicles: [{ lot_key: LOT_KCAR, vis: "AB123456" }],
      by: "kim",
    });
    expect(res.sent).toBe(true);
    expect(published).toEqual([`mark.set:${R(20)}`]);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(logs.some((l) => l.includes("dual-ledger-warn"))).toBe(true);

    // Verify dual-mode applyEnvelopeToDb updates in-memory shadow replica ONLY and leaves primary MQ PG rows untouched
    await adapter.applyEnvelopeToDb(
      makeMrkEnvelope({
        seq: 1,
        oid: "aaa.mark:MK-dualshadow1",
        kind: "aaa.mark",
        syncRev: 1,
        change: "marked",
        fullState: {
          mark_id: "MK-dualshadow1",
          target: "VEHICLE",
          origin: `crm.mark_set:${R(20)}`,
          active: true,
          inquiry_ref: INQ,
          lot_key: LOT_KCAR,
          since: "2026-11-05T04:00:02+00:00",
          vehicle_key: "VIS:AB123456",
          customer_oid: `crm.customer:${CUST}`,
        },
        view: {
          mark_id: "MK-dualshadow1",
          target: "VEHICLE",
          origin: `crm.mark_set:${R(20)}`,
          active: true,
          inquiry_ref: INQ,
          lot_key: LOT_KCAR,
          since: "2026-11-05T04:00:02+00:00",
          vehicle_key: "VIS:AB123456",
          customer_oid: `crm.customer:${CUST}`,
        },
      }),
    );
    expect(adapter.replica.buildStudioMarksSnapshot(INQ).active_count).toBe(1);
    const repo = new MarkRepository(db);
    const primaryCar = (await repo.marksOf([INQ])).find((m) => m.lot_key === LOT_KCAR)!;
    // Primary PG row stays 'requested' / active=false until MQ mark.result arrives!
    expect(primaryCar.status).toBe("requested");
    expect(primaryCar.active).toBe(false);
    expect(primaryCar.mark_oid).toBeNull();

    // In default mq mode with publisher=null, MarkFlow throws MarkInputError
    const mqOffFlow = new MarkFlow(db, { publisher: null });
    await expect(
      mqOffFlow.clear({ requestId: R(21), source: "screen", inquiryId: INQ, customerId: CUST, by: "kim" }),
    ).rejects.toBeInstanceOf(MarkInputError);
  });

  it("enforces ledger delivery durability (publish failure keeps sent_at NULL for resend retry), transport match, epoch purge, and buildCustomerInquiryMarks sanitization", async () => {
    const crm = new CrmRepository(db);
    await crm.upsertCustomer({ customer_id: CUST, name: "Almaty Buyer", country: "KZ", phone: "+77010001111", channel: "whatsapp" });
    await crm.upsertInquiry({ inquiry_id: INQ, customer_id: CUST, created_at: "2026-11-05T03:50:00Z", text: "Sorento", source: "whatsapp" });

    // 1. Reject ledger mode with neither fabric nor useArchPgOutbox
    expect(() => new CrmMarkLedgerAdapter(db, { epoch: EPOCH, transport: "ledger" })).toThrow(MarkLedgerError);

    // 2. Reject mismatched MarkFlow.transport vs CrmMarkLedgerAdapter.transport
    const dualAdapter = new CrmMarkLedgerAdapter(db, { epoch: EPOCH, transport: "dual", fabric: new InMemoryLedgerFabric() });
    expect(() => new MarkFlow(db, { publisher: null, ledger: dualAdapter, transport: "ledger" })).toThrow(RangeError);

    // 3. Failed publish in direct-fabric ledger mode leaves sent_at NULL so resend() retries and delivers
    let failPublish = true;
    const flakyInner = new InMemoryLedgerFabric();
    const flakyFabric = {
      publishEnvelope: async (env: FabricEnvelope) => {
        if (failPublish) throw new Error("transient-nats-disconnect");
        await flakyInner.publishEnvelope(env);
      },
      snapshotKvBucket: (ledger: "REQ" | "MRK") => flakyInner.snapshotKvBucket(ledger),
    };
    let clockMs = Date.parse("2026-11-05T04:00:00Z");
    const now = () => new Date(clockMs);
    const logs: string[] = [];
    const adapter = new CrmMarkLedgerAdapter(db, { epoch: EPOCH, transport: "ledger", fabric: flakyFabric, now, log: (l) => logs.push(l) });
    const flow = new MarkFlow(db, { publisher: null, ledger: adapter, transport: "ledger", now, log: (l) => logs.push(l) });

    const r1 = await flow.set({
      requestId: R(30),
      source: "dispatch",
      dispatchId: "disp-30",
      inquiryId: INQ,
      customerId: CUST,
      country: "KZ",
      vehicles: [{ lot_key: LOT_KCAR, vis: "AB123456" }],
      by: "dispatch-approval",
    });
    expect(r1.sent).toBe(false);
    expect(r1.row.sent_at).toBeNull();
    expect(r1.row.send_error).toContain("transient-nats-disconnect");
    expect(flakyInner.streamLog).toHaveLength(0);

    // 61s later, fabric recovers -> resend() picks up unsent row and delivers!
    failPublish = false;
    clockMs += 61_000;
    const resent = await flow.resend();
    expect(resent).toEqual({ resent: 1, errors: 0 });
    expect(flakyInner.streamLog).toHaveLength(1);
    const afterRetry = await flow.marks.getRequest(R(30));
    expect(afterRetry?.sent_at).not.toBeNull();

    // 4. Epoch reinitialization purges old-epoch marks & events cleanly, and rejected P3 envelope never poisons byOid
    const badP3Env: FabricEnvelope = {
      ...makeMrkEnvelope({
        seq: 10,
        oid: "aaa.mark:MK-badp3",
        kind: "aaa.mark",
        syncRev: 1,
        change: "marked",
        fullState: { mark_id: "MK-badp3", active: true, inquiry_ref: INQ, lot_key: LOT_KCAR, vehicle_key: "P:12가3456", customer_oid: `crm.customer:${CUST}` },
        view: { mark_id: "MK-badp3", active: true, inquiry_ref: INQ, lot_key: LOT_KCAR, vehicle_key: "P:12가3456", customer_oid: `crm.customer:${CUST}` },
      }),
    };
    await flakyInner.publishEnvelope(badP3Env);
    await adapter.syncFromFabric(now().toISOString());
    expect(adapter.quarantinedCount).toBe(1);
    expect(adapter.replica.getRecord("aaa.mark:MK-badp3")).toBeNull();

    // Apply valid mark + RESULT event with hammer_manwon, then verify buildCustomerInquiryMarks strips hammer_manwon
    await adapter.applyEnvelopeToDb(
      makeMrkEnvelope({
        seq: 11,
        oid: "aaa.mark:MK-epoch1",
        kind: "aaa.mark",
        syncRev: 1,
        change: "marked",
        fullState: { mark_id: "MK-epoch1", origin: `crm.mark_set:${R(30)}`, active: true, inquiry_ref: INQ, lot_key: LOT_KCAR, since: "2026-11-05T04:01:02+00:00", vehicle_key: "VIS:AB123456", customer_oid: `crm.customer:${CUST}` },
        view: { mark_id: "MK-epoch1", origin: `crm.mark_set:${R(30)}`, active: true, inquiry_ref: INQ, lot_key: LOT_KCAR, since: "2026-11-05T04:01:02+00:00", vehicle_key: "VIS:AB123456", customer_oid: `crm.customer:${CUST}` },
      }),
    );
    await adapter.applyEnvelopeToDb(
      makeMrkEnvelope({
        seq: 12,
        oid: "aaa.track_event:TE-EV1-epoch1",
        kind: "aaa.track_event",
        syncRev: 1,
        change: "track_emitted",
        fullState: { event_id: "EV1", mark_oid: "aaa.mark:MK-epoch1", track: { inquiry_ref: INQ, kind: "RESULT", at: "2026-11-05T04:02:00+00:00", lot_key: LOT_KCAR, payload: { vis: "AB123456", result: { status: "낙찰", hammer_manwon: 2780 } } } },
        view: { event_id: "EV1", mark_oid: "aaa.mark:MK-epoch1", "track.inquiry_ref": INQ, "track.kind": "RESULT", "track.at": "2026-11-05T04:02:00+00:00", "track.lot_key": LOT_KCAR, "track.payload": { vis: "AB123456", result: { status: "낙찰", hammer_manwon: 2780 } } },
      }),
    );
    const operatorView = await buildMarks(db, now(), { available: true });
    expect(operatorView.inquiries[0]?.cars[0]?.source).toBe("dispatch");
    expect(operatorView.inquiries[0]?.cars[0]?.events[0]?.result?.hammer_manwon).toBe(2780);
    const customerView = await buildCustomerInquiryMarks(db, INQ, now());
    expect(customerView?.cars[0]?.events[0]?.result).toEqual({ status: "낙찰", hammer_manwon: null, reason: null });

    // Epoch reinit on MRK clears old-epoch marks & events in replica
    const newEpochEnv: FabricEnvelope = {
      ...makeMrkEnvelope({
        seq: 1,
        oid: "aaa.mark:MK-epoch2",
        kind: "aaa.mark",
        syncRev: 1,
        change: "marked",
        fullState: { mark_id: "MK-epoch2", origin: `crm.mark_set:${R(30)}`, active: true, inquiry_ref: INQ, lot_key: LOT_GLOVIS, since: "2026-11-05T04:05:00+00:00", vehicle_key: `LOT:${LOT_GLOVIS}`, customer_oid: `crm.customer:${CUST}` },
        view: { mark_id: "MK-epoch2", origin: `crm.mark_set:${R(30)}`, active: true, inquiry_ref: INQ, lot_key: LOT_GLOVIS, since: "2026-11-05T04:05:00+00:00", vehicle_key: `LOT:${LOT_GLOVIS}`, customer_oid: `crm.customer:${CUST}` },
      }),
      epoch: "ep-20261105-reinit2",
    };
    const reinitOut = adapter.replica.ingestEnvelope(newEpochEnv);
    expect(reinitOut).toEqual({ status: "epoch_reinitialized", previous_epoch: EPOCH });
    const snapAfterReinit = adapter.replica.buildStudioMarksSnapshot(INQ);
    expect(snapAfterReinit.cars.map((c) => c.mark_id)).toEqual(["MK-epoch2"]);
    expect(snapAfterReinit.events).toHaveLength(0);

    // 5. Forged/tampered envelope carrying a new epoch MUST NOT wipe existing replica state before failing validation!
    const forgedEpochTampered: FabricEnvelope = {
      ...newEpochEnv,
      epoch: "ep-forged-9999",
      view_fingerprint: "f".repeat(64),
    };
    expect(() => adapter.replica.ingestEnvelope(forgedEpochTampered)).toThrow(MarkLedgerError);
    expect(adapter.replica.buildStudioMarksSnapshot(INQ).cars.map((c) => c.mark_id)).toEqual(["MK-epoch2"]);
  });

  it("recovers from transient PG write failure on syncFromFabric without losing envelopes, keeps deterministic entry_hash on resend, and groups legacy mark_id events with migrated mark_oid", async () => {
    const crm = new CrmRepository(db);
    await crm.upsertCustomer({ customer_id: CUST, name: "Tashkent Buyer", country: "UZ", phone: "+998901112233", channel: "whatsapp" });
    await crm.upsertInquiry({ inquiry_id: INQ, customer_id: CUST, created_at: "2026-11-05T03:50:00Z", text: "Carnival", source: "whatsapp" });

    // 1. Unrecognized CRM_MARK_TRANSPORT falls back safely to 'mq' without crashing MarkFlow startup
    const warnLines: string[] = [];
    expect(resolveMarkTransportModeFromEnv("mqq-typo", (l) => warnLines.push(l))).toBe("mq");
    expect(warnLines.some((l) => l.includes("falling back to mq"))).toBe(true);

    // 2. Direct-fabric retry produces byte-identical at_micros, expires_at, and entry_hash from row.created_at
    const attemptedEnvs: FabricEnvelope[] = [];
    let failFirst = true;
    const retryInner = new InMemoryLedgerFabric();
    const retryFabric = {
      publishEnvelope: async (env: FabricEnvelope) => {
        attemptedEnvs.push(structuredClone(env));
        if (failFirst) {
          failFirst = false;
          throw new Error("first-publish-timeout");
        }
        await retryInner.publishEnvelope(env);
      },
      snapshotKvBucket: (ledger: "REQ" | "MRK") => retryInner.snapshotKvBucket(ledger),
    };
    let clockMs = Date.parse("2026-11-05T04:00:00Z");
    const now = () => new Date(clockMs);
    const retryAdapter = new CrmMarkLedgerAdapter(db, { epoch: EPOCH, transport: "ledger", fabric: retryFabric, now });
    const retryFlow = new MarkFlow(db, { publisher: null, ledger: retryAdapter, transport: "ledger", now, log: () => undefined });

    const firstTry = await retryFlow.set({
      requestId: R(40),
      source: "screen",
      screenRequest: "scr-40",
      inquiryId: INQ,
      customerId: CUST,
      country: "UZ",
      vehicles: [{ lot_key: LOT_KCAR, vis: "AB123456" }],
      by: "kim",
    });
    expect(firstTry.sent).toBe(false);
    clockMs += 90_000;
    const secondTry = await retryFlow.resend();
    expect(secondTry).toEqual({ resent: 1, errors: 0 });
    expect(attemptedEnvs).toHaveLength(2);
    expect(attemptedEnvs[1]!.at_micros).toBe(attemptedEnvs[0]!.at_micros);
    expect(attemptedEnvs[1]!.entry_hash).toBe(attemptedEnvs[0]!.entry_hash);

    // 3. Transient PG failure during syncFromFabric does NOT advance replica byOid or seenEventDeliveries;
    //    subsequent syncFromFabric retries and applies both aaa.mark (even cold-synced origin) and aaa.track_event!
    const coldOriginReqId = R(41);
    const coldMarkEnv = makeMrkEnvelope({
      seq: 20,
      oid: "aaa.mark:MK-cold41",
      kind: "aaa.mark",
      syncRev: 1,
      change: "marked",
      fullState: { mark_id: "MK-cold41", origin: `crm.mark_set:${coldOriginReqId}`, active: true, inquiry_ref: INQ, lot_key: LOT_GLOVIS, since: "2026-11-05T04:03:00+00:00", vehicle_key: "VIS:CD987654", customer_oid: `crm.customer:${CUST}` },
      view: { mark_id: "MK-cold41", origin: `crm.mark_set:${coldOriginReqId}`, active: true, inquiry_ref: INQ, lot_key: LOT_GLOVIS, since: "2026-11-05T04:03:00+00:00", vehicle_key: "VIS:CD987654", customer_oid: `crm.customer:${CUST}` },
    });
    const coldTrackEnv = makeMrkEnvelope({
      seq: 21,
      oid: "aaa.track_event:TE-EV41",
      kind: "aaa.track_event",
      syncRev: 1,
      change: "track_emitted",
      fullState: { event_id: "EV-41", mark_oid: "aaa.mark:MK-cold41", track: { inquiry_ref: INQ, kind: "PRICE_CHANGE", at: "2026-11-05T04:04:00+00:00", lot_key: LOT_GLOVIS, payload: { vis: "CD987654", price: { old_manwon: 2200, new_manwon: 2050 } } } },
      view: { event_id: "EV-41", mark_oid: "aaa.mark:MK-cold41", "track.inquiry_ref": INQ, "track.kind": "PRICE_CHANGE", "track.at": "2026-11-05T04:04:00+00:00", "track.lot_key": LOT_GLOVIS, "track.payload": { vis: "CD987654", price: { old_manwon: 2200, new_manwon: 2050 } } },
    });
    // Also publish an aaa.mark missing origin -> quarantined without sentinel '0'.repeat(32)
    const missingOriginEnv = makeMrkEnvelope({
      seq: 22,
      oid: "aaa.mark:MK-no-origin",
      kind: "aaa.mark",
      syncRev: 1,
      change: "marked",
      fullState: { mark_id: "MK-no-origin", active: true, inquiry_ref: INQ, lot_key: LOT_KCAR, vehicle_key: "VIS:AB123456", customer_oid: `crm.customer:${CUST}` },
      view: { mark_id: "MK-no-origin", active: true, inquiry_ref: INQ, lot_key: LOT_KCAR, vehicle_key: "VIS:AB123456", customer_oid: `crm.customer:${CUST}` },
    });
    await retryInner.publishEnvelope(coldMarkEnv);
    await retryInner.publishEnvelope(coldTrackEnv);
    await retryInner.publishEnvelope(missingOriginEnv);

    let injectPgFailure = true;
    const flakyDb: Db = {
      ...db,
      query: (sql, params) => db.query(sql, params),
      exec: (sql) => db.exec(sql),
      close: () => db.close(),
      transaction: async (fn) => {
        if (injectPgFailure) throw new Error("transient-pg-deadlock");
        return db.transaction(fn);
      },
    };
    const pgSafeAdapter = new CrmMarkLedgerAdapter(flakyDb, { epoch: EPOCH, transport: "ledger", fabric: retryFabric, now, log: () => undefined });

    await expect(pgSafeAdapter.syncFromFabric(now().toISOString())).rejects.toThrow("transient-pg-deadlock");
    expect(pgSafeAdapter.replica.getRecord("aaa.mark:MK-cold41")).toBeNull();
    expect(pgSafeAdapter.quarantinedCount).toBe(1); // MK-no-origin quarantined cleanly

    // Recover PG -> retry syncFromFabric applies MK-cold41 + TE-EV41 to both PG and replica!
    injectPgFailure = false;
    const syncedCount = await pgSafeAdapter.syncFromFabric(now().toISOString());
    expect(syncedCount).toBeGreaterThanOrEqual(2);
    expect(pgSafeAdapter.replica.getRecord("aaa.mark:MK-cold41")?.sync_rev).toBe(1);
    const repo = new MarkRepository(db);
    const glovisRow = (await repo.marksOf([INQ])).find((m) => m.lot_key === LOT_GLOVIS)!;
    expect(glovisRow.mark_oid).toBe("aaa.mark:MK-cold41");
    expect(glovisRow.active).toBe(true);
    expect((await repo.eventsOf([INQ], 10)).some((e) => e.event_id === "EV-41")).toBe(true);

    // 4. Legacy MQ mark_id events (mark_oid = NULL) stay grouped with migrated mark_oid row in buildMarks()
    await db.query("UPDATE crm_marks SET mark_id = 777 WHERE inquiry_id = $1 AND lot_key = $2", [INQ, LOT_GLOVIS]);
    await db.query(
      `INSERT INTO crm_track_events (inquiry_id, customer_id, mark_id, kind, at, lot_key, vis, data, request_id, received_at, event_id, mark_oid)
       VALUES ($1, $2, 777, 'RELIST', '2026-11-05T04:02:00Z', $3, 'CD987654', '{}'::jsonb, $4, $5, NULL, NULL)`,
      [INQ, CUST, LOT_GLOVIS, R(42), now().toISOString()],
    );
    const grouped = await buildMarks(db, now(), { available: true });
    const inqCars = grouped.inquiries.find((q) => q.inquiry_id === INQ)!.cars.filter((c) => c.vis === "CD987654");
    expect(inqCars).toHaveLength(1);
    expect(inqCars[0]!.events.map((e) => e.kind)).toEqual(["PRICE_CHANGE", "RELIST"]);
  });
});
