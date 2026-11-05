import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../src/storage/db.js";
import {
  InMemoryLedgerFabric,
  MarkLedgerError,
  computeEntryHash,
  computeStateFingerprint,
  computeViewFingerprint,
  deriveHex32,
  formatRfc3339Utc,
  type FabricEnvelope,
} from "../src/studio/marks-ledger.js";
import { crmSegmentLedgerFromEnv } from "../src/studio/nats-fabric.js";
import {
  CrmSegmentClusterLedgerAdapter,
  CrmSegmentSealer,
  convertLegacyCustomerGroup,
  draftSegmentFromCustomerCluster,
  parseSegmentTransportMode,
  resolveSegmentTransportModeFromEnv,
  type CustomerClusterSummary,
  type LegacyCustomerGroupRecord,
  type SegmentSpec,
} from "../src/studio/segments-clusters-ledger.js";
import { openTestDb, resetTestDb } from "./helpers/db.js";

let db: Db;
beforeAll(async () => {
  db = await openTestDb();
});
beforeEach(async () => resetTestDb(db));
afterAll(async () => db?.close());

const CRM_EPOCH = "crm-2026-11-v1";
const AAA_EPOCH = "aaa-2026-11-v1";
const T0 = new Date("2026-11-05T19:00:00.000Z");
const T1 = new Date("2026-11-05T19:05:00.000Z");

function makeNrmClusterEnvelope(params: {
  epoch?: string;
  clusterId: string;
  syncRev: number;
  seq?: number;
  op?: "create" | "update" | "tombstone";
  nodeD?: string;
  nodeC?: string;
  ratioMedian?: number | null;
  matches?: Array<{ segment_oid: string; score: number; verdict: "MATCH" | "NEAR"; matched_lots: number }>;
  feedback?: Array<{ segment_oid: string; cycle_week: string; node_key: string; marked: number; bought: number }>;
  at?: Date;
}): FabricEnvelope {
  const epoch = params.epoch ?? AAA_EPOCH;
  const oid = `aaa.vehicle_cluster:${params.clusterId}`;
  const op = params.op ?? "create";
  const at = params.at ?? T1;
  const atMicros = Math.round(at.getTime() * 1000);
  const entryId = deriveHex32(`NRM|${epoch}|${oid}|${params.syncRev}|${op}|${atMicros}`);

  if (op === "tombstone") {
    const entryHash = computeEntryHash({
      schema_ver: 1,
      entry_id: entryId,
      ledger: "NRM",
      epoch,
      vm: "aaa",
      oid,
      sync_rev: params.syncRev,
      op: "tombstone",
      change: "cluster_deleted",
      method: null,
      cause: [],
      actor: "vm:aaa",
      lease_fencing: null,
      policy_set_version: null,
      refs: {},
      view: null,
      fingerprint: null,
      view_fingerprint: null,
      at_micros: atMicros,
    });
    return {
      entry_id: entryId,
      ledger: "NRM",
      seq: params.seq ?? 1,
      epoch,
      vm: "aaa",
      oid,
      kind: "aaa.vehicle_cluster",
      sync_rev: params.syncRev,
      op: "tombstone",
      change: "cluster_deleted",
      view: null,
      view_fingerprint: null,
      entry_hash: entryHash,
      at_micros: atMicros,
    };
  }

  const fullState = {
    cluster_id: params.clusterId,
    node: {
      d: params.nodeD ?? "HYUNDAI|AVANTE|CN7_G16|SMART",
      c: params.nodeC ?? "아반떼 CN7 1.6 가솔린 스마트",
    },
    node_stat: {
      ratio_median: params.ratioMedian === undefined ? 0.935 : params.ratioMedian,
    },
    segment_match: {
      matches: params.matches ?? [],
      feedback: params.feedback ?? [],
    },
  };
  const view = {
    cluster_id: fullState.cluster_id,
    "node.d": fullState.node.d,
    "node.c": fullState.node.c,
    "node_stat.ratio_median": fullState.node_stat.ratio_median,
    "segment_match.matches": fullState.segment_match.matches,
    "segment_match.feedback": fullState.segment_match.feedback,
  };
  const fp = computeStateFingerprint(oid, params.syncRev, fullState);
  const vfp = computeViewFingerprint(oid, params.syncRev, view);
  const entryHash = computeEntryHash({
    schema_ver: 1,
    entry_id: entryId,
    ledger: "NRM",
    epoch,
    vm: "aaa",
    oid,
    sync_rev: params.syncRev,
    op,
    change: "cluster_published",
    method: null,
    cause: [],
    actor: "vm:aaa",
    lease_fencing: null,
    policy_set_version: null,
    refs: {},
    view,
    fingerprint: fp,
    view_fingerprint: vfp,
    at_micros: atMicros,
  });

  return {
    entry_id: entryId,
    ledger: "NRM",
    seq: params.seq ?? 1,
    epoch,
    vm: "aaa",
    oid,
    kind: "aaa.vehicle_cluster",
    sync_rev: params.syncRev,
    op,
    change: "cluster_published",
    view,
    view_fingerprint: vfp,
    entry_hash: entryHash,
    at_micros: atMicros,
  };
}

describe("PN-19 (P4-4) CRM CUS crm.segment <-> NRM aaa.vehicle_cluster ledger adapter", () => {
  it("defaults CRM_SEGMENT_TRANSPORT safely to legacy with zero NATS initialization", async () => {
    expect(parseSegmentTransportMode(undefined)).toBe("legacy");
    expect(parseSegmentTransportMode("legacy")).toBe("legacy");
    expect(parseSegmentTransportMode("dual")).toBe("dual");
    expect(parseSegmentTransportMode("ledger")).toBe("ledger");
    expect(resolveSegmentTransportModeFromEnv("bogus")).toBe("legacy");

    const init = await crmSegmentLedgerFromEnv(db, { CRM_SEGMENT_TRANSPORT: "legacy" });
    expect(init).toEqual({ adapter: null, fabric: null, ownsFabric: false, note: null });
  });

  it("matches Rust architector-ledger SHA-256 & JCS parity vectors byte-for-byte on SG-7 and VC-101", () => {
    const legacy7: LegacyCustomerGroupRecord = {
      group_id: 7,
      name: "Jordan Avante / Cluster 101",
      countries: ["jo", "eg"],
      price_min_man: 600,
      price_max_man: 1800,
      threshold: 0.7,
      notify: true,
      note: "Imported from AAA crm.customer_group #7",
      version: 2,
      active: true,
      baseline_at: formatRfc3339Utc(T0),
      prefs: [
        { kind: "SUB", target: "HYUNDAI|AVANTE|CN7_G16", weight: 2.0 },
        { kind: "CLUSTER", target: "101", weight: 1.0 },
      ],
    };
    const spec7 = convertLegacyCustomerGroup(legacy7);
    expect(spec7.segment_id).toBe("SG-7");
    expect(spec7.prefs[1]?.ref).toBe("VC-101");

    const sealer = new CrmSegmentSealer(CRM_EPOCH);
    const sealed7 = sealer.sealSegmentUpsert(spec7, 1, "create", "legacy_group_import", "system:crm-migrator", T0);

    // Exact digests pinned in AUTO-Manager `p4_4_segment_cluster_e2e.rs`
    expect(sealed7.entry_id).toBe("a884faadbc57e59f1d033f303a0be27f");
    expect(sealed7.fingerprint).toBe("4b9f6724e67168d69b6acebf754fba573e2b2cf2ff5b4d91ddd9d6d66dff486b");
    expect(sealed7.view_fingerprint).toBe("e7f7b84e7ae4eaf5f10ddfff2c9073d6de513ee2d99c8591c677fc0f5d7f8ffa");
    expect(sealed7.entry_hash).toBe("4fcaf6cafc2c856b9060e44e5b3e0368189c235efe00582e1cc7bbd911416f25");
    expect(Object.keys(sealed7.view!)).toHaveLength(12);

    const vc101Env = makeNrmClusterEnvelope({
      clusterId: "VC-101",
      syncRev: 1,
      matches: [{ segment_oid: "crm.segment:SG-7", score: 1.0, verdict: "MATCH", matched_lots: 2 }],
      feedback: [
        {
          segment_oid: "crm.segment:SG-7",
          cycle_week: "2026-11-02",
          node_key: "HYUNDAI|AVANTE|CN7_G16|SMART",
          marked: 4,
          bought: 1,
        },
      ],
      at: T1,
    });
    expect(vc101Env.entry_id).toBe("103260357dffe0dd4f7275929f98d523");
    expect(vc101Env.view_fingerprint).toBe("b4eef2d3fd3cb4606ca8236742c5ac01b4904065fcce20e1f58eec5e0c9eae2b");
    expect(vc101Env.entry_hash).toBe("6ae165fdbb6dba002ca533d735e8d071848836224f33775c68ccd47ee8523630");
  });

  it("blocks P3 leaks (embedded 17-char VIN, Korean plate, P: prefix) and invalid IDs", () => {
    const sealer = new CrmSegmentSealer(CRM_EPOCH);
    const base: SegmentSpec = {
      segment_id: "SG-SAFE",
      name: "Middle East SUV",
      countries: ["AE"],
      price_min_man: 800,
      price_max_man: 2200,
      threshold: 0.75,
      notify: true,
      note: "Clean note",
      version: 1,
      active: true,
      baseline_at: null,
      prefs: [{ kind: "MAKER", ref: "HYUNDAI", weight: 1 }],
    };

    expect(() => sealer.sealSegmentUpsert({ ...base, segment_id: "BAD-1" }, 1, "create", "segment_created", "user:kim", T0)).toThrow(
      MarkLedgerError,
    );
    expect(() =>
      sealer.sealSegmentUpsert(
        { ...base, note: "Target VIN KMHXX00XXXX000001 only" },
        1,
        "create",
        "segment_created",
        "user:kim",
        T0,
      ),
    ).toThrow(/P3|VIN/i);
    expect(() =>
      sealer.sealSegmentUpsert({ ...base, note: "차량번호 12가3456 지정" }, 1, "create", "segment_created", "user:kim", T0),
    ).toThrow(MarkLedgerError);
    expect(() =>
      sealer.sealSegmentUpsert(
        { ...base, prefs: [{ kind: "LIKE", ref: "P:12가3456", weight: 1 }] },
        1,
        "create",
        "segment_created",
        "user:kim",
        T0,
      ),
    ).toThrow(MarkLedgerError);
  });

  it("keeps spherical k-means customer clusters decoupled until an operator explicitly saves a segment (Q-CRM-001 Q5)", async () => {
    const fabric = new InMemoryLedgerFabric();
    const adapter = new CrmSegmentClusterLedgerAdapter(db, {
      epoch: CRM_EPOCH,
      transport: "ledger",
      fabric,
    });

    const summary: CustomerClusterSummary = {
      cluster_index: 2,
      label: "Middle East Diesel SUV Buyers",
      dominant_countries: ["ae", "jo"],
      dominant_makers: ["HYUNDAI", "KIA"],
      dominant_models: ["SANTAFE", "SORENTO"],
      price_p25_man: 900,
      price_p75_man: 2400,
      member_count: 18,
    };

    const draft = draftSegmentFromCustomerCluster(summary, "SG-KMEANS-2");
    expect(draft.segment_id).toBe("SG-KMEANS-2");
    expect(draft.countries).toEqual(["AE", "JO"]);
    // Zero DB rows and zero CUS publications from drafting!
    expect(await adapter.listSegments()).toEqual([]);
    expect(await fabric.snapshotKvBucket("CUS")).toEqual([]);

    // Operator explicitly saves the drafted segment -> persisted + published to CUS
    const saved = await adapter.upsertSegment(draft, "user:kim", { at: T0 });
    expect(saved.published).toBe(true);
    expect(saved.sync_rev).toBe(1);
    expect((await fabric.snapshotKvBucket("CUS", "crm.segment")).map((e) => e.oid)).toEqual(["crm.segment:SG-KMEANS-2"]);
  });

  it("runs full importLegacyCustomerGroups -> CUS publish -> NRM replica sync -> zero-RPC Studio query -> tombstone", async () => {
    const fabric = new InMemoryLedgerFabric();
    const adapter = new CrmSegmentClusterLedgerAdapter(db, {
      epoch: CRM_EPOCH,
      transport: "ledger",
      fabric,
    });

    const legacyGroups: LegacyCustomerGroupRecord[] = [
      {
        group_id: 7,
        name: "Jordan Avante / Cluster 101",
        countries: ["jo", "eg"],
        price_min_man: 600,
        price_max_man: 1800,
        threshold: 0.7,
        notify: true,
        note: "Imported from AAA crm.customer_group #7",
        version: 2,
        active: true,
        baseline_at: formatRfc3339Utc(T0),
        prefs: [
          { kind: "SUB", target: "HYUNDAI|AVANTE|CN7_G16", weight: 2 },
          { kind: "CLUSTER", target: "101", weight: 1 },
        ],
      },
    ];

    const firstImport = await adapter.importLegacyCustomerGroups(legacyGroups, "system:crm-migrator", { at: T0 });
    expect(firstImport).toEqual({ imported: 1, skipped: 0, published: 1 });
    // Second run is idempotent
    const secondImport = await adapter.importLegacyCustomerGroups(legacyGroups, "system:crm-migrator", { at: T0 });
    expect(secondImport).toEqual({ imported: 0, skipped: 1, published: 0 });

    // Unrelated `NRM` `aaa.lot_norm` entry on `LED_NRM` must be ignored by `aaa.vehicle_cluster` prefix filter
    await fabric.publishEnvelope({
      entry_id: "0".repeat(32),
      ledger: "NRM",
      seq: 1,
      epoch: AAA_EPOCH,
      vm: "aaa",
      oid: "aaa.lot_norm:LN-9001",
      kind: "aaa.lot_norm",
      sync_rev: 1,
      op: "create",
      change: "lot_normalized",
      view: { lot_key: "glovis|1136|1100||0101" },
      view_fingerprint: "1".repeat(64),
      entry_hash: "2".repeat(64),
      at_micros: Math.round(T1.getTime() * 1000),
    });

    // AAA publishes `VC-101` onto `NRM`
    await fabric.publishEnvelope(
      makeNrmClusterEnvelope({
        clusterId: "VC-101",
        syncRev: 1,
        seq: 2,
        matches: [{ segment_oid: "crm.segment:SG-7", score: 0.92, verdict: "MATCH", matched_lots: 3 }],
        feedback: [
          {
            segment_oid: "crm.segment:SG-7",
            cycle_week: "2026-11-02",
            node_key: "HYUNDAI|AVANTE|CN7_G16|SMART",
            marked: 5,
            bought: 2,
          },
        ],
      }),
    );

    // Tampered `VC-999` envelope is quarantined without breaking valid clusters
    const badEnv = makeNrmClusterEnvelope({ clusterId: "VC-999", syncRev: 1, seq: 3 });
    badEnv.view = { ...badEnv.view, "node_stat.ratio_median": 99.9 };
    await fabric.publishEnvelope(badEnv);

    const synced = await adapter.syncVehicleClustersFromFabric();
    expect(synced).toBe(1);

    const hits = await adapter.queryClustersMatchingSegment("SG-7");
    expect(hits).toHaveLength(1);
    expect(hits[0]!.cluster.cluster_id).toBe("VC-101");
    expect(hits[0]!.match.score).toBe(0.92);
    expect(hits[0]!.cluster.feedback[0]!.bought).toBe(2);

    // Tombstoning VC-101 on LED_NRM (`KV-Operation: DEL` -> omitted from snapshotKvBucket) evicts from DB & memory
    await fabric.publishEnvelope(makeNrmClusterEnvelope({ clusterId: "VC-101", syncRev: 2, seq: 4, op: "tombstone" }));
    await adapter.syncVehicleClustersFromFabric();
    expect(await adapter.listReplicatedVehicleClusters()).toEqual([]);
    expect(adapter.clusterReplica.get("VC-101")).toBeNull();

    // Tombstoning SG-7 increments sync_rev to 2 and evicts from CUS KV bucket
    const deleted = await adapter.deleteSegment("SG-7", "user:kim", T1);
    expect(deleted).toEqual({ sync_rev: 2, published: true });
    expect(await adapter.getSegment("SG-7")).toBeNull();
    expect(await fabric.snapshotKvBucket("CUS", "crm.segment")).toEqual([]);
  });
});
