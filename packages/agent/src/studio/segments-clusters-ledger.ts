/**
 * ARCHITECTOR PN-19 (`P4-4`) — CRM Customer Segment (`CUS` `crm.segment` 12-field `views.aaa`) Publisher &
 * AAA Vehicle Cluster (`NRM` `aaa.vehicle_cluster` 6-field `views.crm`) Local Replica (`D-045` · `Q-CRM-001` Q5).
 *
 * Replaces legacy RabbitMQ `/studio` `cgroup.*` (`GROUP_SAVE` / `GROUP_DELETE`) and `clusters.pull` / `clusters.push`
 * RPCs with pure shared-ledger replication:
 * - `CRM_SEGMENT_TRANSPORT=legacy` (default): Zero NATS `CUS` / `NRM` calls; safe default while `PN-18` completes its
 *   48-hour shadow observation window.
 * - `CRM_SEGMENT_TRANSPORT=dual`: Persists CRM segments locally, publishes `CUS` `crm.segment` envelopes, and syncs
 *   `LED_NRM` `aaa.vehicle_cluster` replica alongside legacy transport.
 * - `CRM_SEGMENT_TRANSPORT=ledger`: Authoritative `CUS` `crm.segment` publishing + zero-RPC Studio reads from CRM's
 *   local `crm_vehicle_cluster_replica` / `LED_NRM` snapshot.
 *
 * Asymmetric NATS ACL compliance (`permissions.generated.conf`):
 * - `vm-crm` ONLY publishes to `CUS` (`ledger.CUS.crm.segment.*` + `$KV.LED_CUS.crm.segment.*`) — never subscribes `$KV.LED_CUS.>`.
 * - `vm-crm` ONLY subscribes/snapshots `NRM` (`$KV.LED_NRM.aaa.vehicle_cluster.>`) — never publishes to `NRM`.
 */
import type { Db } from "../storage/db.js";
import { COUNTRY_RE } from "./contract.js";
import {
  MarkLedgerError,
  computeEntryHash,
  computeStateFingerprint,
  computeViewFingerprint,
  deriveHex32,
  formatRfc3339Utc,
  toFabricEnvelope,
  validateOid,
  validateRequestInputNoP3,
  type EntryHashPreimage,
  type FabricEnvelope,
  type LedgerFabric,
  type LedgerOp,
  type SealedLedgerEntry,
} from "./marks-ledger.js";

export type SegmentTransportMode = "legacy" | "dual" | "ledger";

export const SEGMENT_ID_RE = /^SG-[0-9A-Za-z_-]{1,77}$/;
export const VEHICLE_CLUSTER_ID_RE = /^VC-[0-9A-Za-z_-]{1,77}$/;
export const SEGMENT_PREFS_MAX = 200;

export const SEGMENT_PREF_KINDS = ["NODE", "SUB", "CLUSTER", "FAMILY", "MAKER", "RULE", "LIKE", "CGROUP"] as const;
export type SegmentPrefKind = (typeof SEGMENT_PREF_KINDS)[number];

const CRM_SEGMENT_VIEW_PATHS = [
  "segment.segment_id",
  "segment.name",
  "segment.countries",
  "segment.price_min_man",
  "segment.price_max_man",
  "segment.threshold",
  "segment.notify",
  "segment.note",
  "segment.version",
  "segment.active",
  "segment.baseline_at",
  "segment.prefs",
] as const;

export interface SegmentPref {
  kind: SegmentPrefKind;
  ref: string;
  weight: number;
}

export interface SegmentSpec {
  segment_id: string;
  name: string;
  countries: string[];
  price_min_man: number | null;
  price_max_man: number | null;
  threshold: number;
  notify: boolean;
  note: string;
  version: number;
  active: boolean;
  baseline_at: string | null;
  prefs: SegmentPref[];
}

export interface LegacyGroupPrefRecord {
  kind: string;
  target: string;
  weight: number;
}

export interface LegacyCustomerGroupRecord {
  group_id: number;
  name: string;
  countries: string[];
  price_min_man: number | null;
  price_max_man: number | null;
  threshold: number;
  notify: boolean;
  note: string;
  version: number;
  active: boolean;
  baseline_at: string | null;
  prefs: LegacyGroupPrefRecord[];
}

/**
 * Aggregated PII-free summary of a CRM internal spherical k-means customer cluster (`v6/clustering.ts`).
 * Per `Q-CRM-001` Q5, internal customer clusters NEVER auto-publish to `CUS`; `draftSegmentFromCustomerCluster`
 * produces an in-memory editable `SegmentSpec` draft that only enters `CUS` when an operator explicitly saves it.
 */
export interface CustomerClusterSummary {
  cluster_index: number;
  label: string;
  dominant_countries: string[];
  dominant_makers: string[];
  dominant_models: string[];
  price_p25_man: number | null;
  price_p75_man: number | null;
  member_count: number;
}

export type SegmentMatchVerdict = "MATCH" | "NEAR";

export interface ClusterSegmentMatchItem {
  segment_oid: string;
  score: number;
  verdict: SegmentMatchVerdict;
  matched_lots: number;
}

export interface ClusterSegmentFeedbackItem {
  segment_oid: string;
  cycle_week: string;
  node_key: string;
  marked: number;
  bought: number;
}

export interface VehicleClusterSpec {
  cluster_id: string;
  node_d: string;
  node_c: string;
  ratio_median: number | null;
  matches: ClusterSegmentMatchItem[];
  feedback: ClusterSegmentFeedbackItem[];
}

export type ClusterReplicaApplyOutcome =
  | { status: "applied" }
  | { status: "evicted" }
  | { status: "dropped_stale"; current_rev: number; incoming_rev: number }
  | { status: "epoch_reinitialized"; previous_epoch: string };

/** Parse `CRM_SEGMENT_TRANSPORT` strictly (`legacy` | `dual` | `ledger`, default `"legacy"`). */
export function parseSegmentTransportMode(raw: string | undefined | null): SegmentTransportMode {
  const norm = (raw ?? "").trim().toLowerCase();
  if (!norm || norm === "legacy") return "legacy";
  if (norm === "dual") return "dual";
  if (norm === "ledger") return "ledger";
  throw new MarkLedgerError("validation", `Unsupported CRM_SEGMENT_TRANSPORT="${raw}" (expected legacy | dual | ledger)`);
}

/** Lenient startup resolver for `CRM_SEGMENT_TRANSPORT`, falling back safely to `"legacy"`. */
export function resolveSegmentTransportModeFromEnv(
  raw: string | undefined = process.env.CRM_SEGMENT_TRANSPORT,
  log?: (line: string) => void,
): SegmentTransportMode {
  try {
    return parseSegmentTransportMode(raw);
  } catch {
    log?.(`studio segment-transport invalid CRM_SEGMENT_TRANSPORT=${JSON.stringify((raw ?? "").slice(0, 32))}; falling back to legacy`);
    return "legacy";
  }
}

export function validateSegmentId(segmentId: string): void {
  if (!SEGMENT_ID_RE.test(segmentId)) {
    throw new MarkLedgerError("validation", `Invalid segment_id "${segmentId}" (expected ^SG-[0-9A-Za-z_-]{1,77}$)`);
  }
}

export function validateVehicleClusterId(clusterId: string): void {
  if (!VEHICLE_CLUSTER_ID_RE.test(clusterId)) {
    throw new MarkLedgerError("validation", `Invalid cluster_id "${clusterId}" (expected ^VC-[0-9A-Za-z_-]{1,77}$)`);
  }
}

export function legacyGroupIdToSegmentId(groupId: number): string {
  if (!Number.isInteger(groupId) || groupId <= 0) {
    throw new MarkLedgerError("validation", `Legacy group_id must be positive integer, got ${groupId}`);
  }
  return `SG-${groupId}`;
}

export function numericClusterIdToVcId(clusterId: number): string {
  if (!Number.isInteger(clusterId) || clusterId <= 0) {
    throw new MarkLedgerError("validation", `Numeric cluster_id must be positive integer, got ${clusterId}`);
  }
  return `VC-${clusterId}`;
}

function normalizePrincipal(actor: string): string {
  const t = actor.trim();
  if (/^(user|sa|vm|agent|system):[!-~]{1,120}$/.test(t)) return t;
  const safe = t.replace(/[^!-~]/g, "_").replace(/:/g, "_").slice(0, 80) || "crm";
  return `user:${safe}`;
}

function normalizeBaselineIso(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined || raw.trim() === "") return null;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    throw new MarkLedgerError("validation", `Invalid baseline_at timestamp "${raw}"`);
  }
  return formatRfc3339Utc(parsed);
}

function normalizeFiniteNumber(field: string, n: number): number {
  if (!Number.isFinite(n)) {
    throw new MarkLedgerError("validation", `${field} must be a finite number`);
  }
  return Object.is(n, -0) || n === 0 ? 0 : n;
}

function validateEmbeddedTextNoP3(location: string, text: string): void {
  validateRequestInputNoP3(text, location);
  // Also scan embedded 17-char VIN tokens inside free-text sentences (parity with Rust `validate_text_no_p3`)
  const tokens = text.split(/[^A-Za-z0-9:]+/);
  for (const tok of tokens) {
    if (!tok || tok.includes(":")) continue;
    if (
      tok.length === 17 &&
      /^[A-HJ-NPR-Z0-9]{17}$/i.test(tok) &&
      /[0-9]/.test(tok) &&
      /[A-Za-z]/.test(tok)
    ) {
      throw new MarkLedgerError("forbidden_p3", `Forbidden embedded 17-char VIN at ${location}`);
    }
  }
}

export function validateSegmentSpec(spec: SegmentSpec): void {
  validateSegmentId(spec.segment_id);
  const name = spec.name.trim();
  if (!name || [...name].length > 120) {
    throw new MarkLedgerError("validation", "segment.name must be 1..=120 characters");
  }
  validateEmbeddedTextNoP3("$.segment.name", name);
  validateEmbeddedTextNoP3("$.segment.note", spec.note);

  if (spec.countries.length > 64) {
    throw new MarkLedgerError("validation", "segment.countries exceeds max 64 codes");
  }
  for (const c of spec.countries) {
    if (!COUNTRY_RE.test(c)) {
      throw new MarkLedgerError("validation", `Invalid ISO-2 country code "${c}"`);
    }
  }
  if (spec.price_min_man !== null && (!Number.isInteger(spec.price_min_man) || spec.price_min_man < 0)) {
    throw new MarkLedgerError("validation", `Invalid price_min_man ${spec.price_min_man}`);
  }
  if (spec.price_max_man !== null && (!Number.isInteger(spec.price_max_man) || spec.price_max_man < 0)) {
    throw new MarkLedgerError("validation", `Invalid price_max_man ${spec.price_max_man}`);
  }
  if (spec.price_min_man !== null && spec.price_max_man !== null && spec.price_min_man > spec.price_max_man) {
    throw new MarkLedgerError("validation", `price_min_man (${spec.price_min_man}) > price_max_man (${spec.price_max_man})`);
  }
  if (!Number.isFinite(spec.threshold) || spec.threshold <= 0 || spec.threshold > 1) {
    throw new MarkLedgerError("validation", `threshold must be in (0, 1], got ${spec.threshold}`);
  }
  if ([...spec.note].length > 500) {
    throw new MarkLedgerError("validation", "segment.note exceeds max 500 characters");
  }
  if (!Number.isInteger(spec.version) || spec.version < 1) {
    throw new MarkLedgerError("validation", `segment.version must be integer >= 1, got ${spec.version}`);
  }
  if (spec.baseline_at !== null) {
    normalizeBaselineIso(spec.baseline_at);
  }
  if (spec.prefs.length > SEGMENT_PREFS_MAX) {
    throw new MarkLedgerError("validation", `segment.prefs exceeds max ${SEGMENT_PREFS_MAX}`);
  }
  for (const pref of spec.prefs) {
    if (!(SEGMENT_PREF_KINDS as readonly string[]).includes(pref.kind)) {
      throw new MarkLedgerError("validation", `Unsupported segment pref kind "${pref.kind}"`);
    }
    const ref = pref.ref.trim();
    if (!ref || ref.length > 160) {
      throw new MarkLedgerError("validation", "prefs.ref must be 1..=160 chars");
    }
    validateEmbeddedTextNoP3("$.segment.prefs.ref", ref);
    if (!Number.isFinite(pref.weight) || pref.weight === 0 || pref.weight < -10 || pref.weight > 10) {
      throw new MarkLedgerError("validation", `prefs.weight must be non-zero in [-10, 10], got ${pref.weight}`);
    }
  }
}

/** Build canonical nested `crm.segment` full state JSON matching Rust `SegmentSpec::to_full_state_value`. */
export function buildSegmentFullState(spec: SegmentSpec): Record<string, unknown> {
  validateSegmentSpec(spec);
  const countries = [...new Set(spec.countries)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const prefs = spec.prefs.map((p) => ({
    kind: p.kind,
    ref: p.ref.trim(),
    weight: normalizeFiniteNumber("prefs.weight", p.weight),
  }));
  const state = {
    segment: {
      segment_id: spec.segment_id,
      name: spec.name.trim(),
      countries,
      price_min_man: spec.price_min_man,
      price_max_man: spec.price_max_man,
      threshold: normalizeFiniteNumber("segment.threshold", spec.threshold),
      notify: Boolean(spec.notify),
      note: spec.note,
      version: spec.version,
      active: Boolean(spec.active),
      baseline_at: normalizeBaselineIso(spec.baseline_at),
      prefs,
    },
  };
  validateRequestInputNoP3(state);
  return state;
}

function getNestedField(obj: Record<string, unknown>, path: string): unknown {
  if (Object.prototype.hasOwnProperty.call(obj, path)) return obj[path];
  let cur: unknown = obj;
  for (const seg of path.split(".")) {
    if (typeof cur !== "object" || cur === null || Array.isArray(cur)) return undefined;
    cur = (cur as Record<string, unknown>)[seg];
  }
  return cur;
}

function projectCrmSegmentViewForAaa(oid: string, syncRev: number, fullState: Record<string, unknown>): {
  view: Record<string, unknown>;
  fingerprint: string;
  view_fingerprint: string;
} {
  const view: Record<string, unknown> = {};
  for (const p of CRM_SEGMENT_VIEW_PATHS) {
    const v = getNestedField(fullState, p);
    if (v !== undefined) view[p] = v;
  }
  return {
    view,
    fingerprint: computeStateFingerprint(oid, syncRev, fullState),
    view_fingerprint: computeViewFingerprint(oid, syncRev, view),
  };
}

/** Convert a legacy AAA `crm.customer_group` record into an authoritative CRM `SegmentSpec` (`SG-<group_id>`). */
export function convertLegacyCustomerGroup(legacy: LegacyCustomerGroupRecord): SegmentSpec {
  const segment_id = legacyGroupIdToSegmentId(legacy.group_id);
  const countries: string[] = [];
  for (const rawC of legacy.countries) {
    const up = rawC.trim().toUpperCase();
    if (up) {
      if (!COUNTRY_RE.test(up)) throw new MarkLedgerError("validation", `Invalid country "${rawC}" in legacy group ${legacy.group_id}`);
      countries.push(up);
    }
  }
  const prefs: SegmentPref[] = legacy.prefs.map((lp) => {
    const kind = lp.kind.trim() as SegmentPrefKind;
    if (!(SEGMENT_PREF_KINDS as readonly string[]).includes(kind)) {
      throw new MarkLedgerError("validation", `Unsupported legacy pref kind "${lp.kind}"`);
    }
    const rawTarget = lp.target.trim();
    const ref =
      kind === "CLUSTER" && !rawTarget.startsWith("VC-") && /^[0-9]+$/.test(rawTarget)
        ? numericClusterIdToVcId(Number(rawTarget))
        : rawTarget;
    return { kind, ref, weight: lp.weight };
  });

  const spec: SegmentSpec = {
    segment_id,
    name: legacy.name.trim(),
    countries: [...new Set(countries)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
    price_min_man: legacy.price_min_man,
    price_max_man: legacy.price_max_man,
    threshold: Math.min(1, Math.max(0.01, legacy.threshold)),
    notify: Boolean(legacy.notify),
    note: legacy.note ?? "",
    version: Math.max(1, Math.trunc(legacy.version || 1)),
    active: Boolean(legacy.active),
    baseline_at: normalizeBaselineIso(legacy.baseline_at),
    prefs,
  };
  validateSegmentSpec(spec);
  return spec;
}

/**
 * One-shot Studio draft helper from CRM's internal spherical k-means cluster summary (`Q-CRM-001` Q5).
 * Produces an editable `SegmentSpec` in memory with ZERO network/ledger side effects.
 */
export function draftSegmentFromCustomerCluster(summary: CustomerClusterSummary, draftSegmentId: string): SegmentSpec {
  validateSegmentId(draftSegmentId);
  const countries = summary.dominant_countries
    .map((c) => c.trim().toUpperCase())
    .filter((c) => COUNTRY_RE.test(c));
  const prefs: SegmentPref[] = [];
  for (const maker of summary.dominant_makers.slice(0, 5)) {
    const m = maker.trim();
    if (m) prefs.push({ kind: "MAKER", ref: m, weight: 1 });
  }
  for (const model of summary.dominant_models.slice(0, 5)) {
    const m = model.trim();
    if (m) prefs.push({ kind: "FAMILY", ref: m, weight: 1.5 });
  }
  const spec: SegmentSpec = {
    segment_id: draftSegmentId,
    name: summary.label.trim() || `Cluster ${summary.cluster_index} Draft`,
    countries: [...new Set(countries)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
    price_min_man: summary.price_p25_man === null ? null : Math.max(0, Math.trunc(summary.price_p25_man)),
    price_max_man: summary.price_p75_man === null ? null : Math.max(0, Math.trunc(summary.price_p75_man)),
    threshold: 0.7,
    notify: false,
    note: `Drafted from internal k-means cluster #${summary.cluster_index} (n=${summary.member_count})`,
    version: 1,
    active: true,
    baseline_at: null,
    prefs,
  };
  validateSegmentSpec(spec);
  return spec;
}

/** Parse projected 6-field `aaa.vehicle_cluster.view.crm` JSON into `VehicleClusterSpec`. */
export function parseVehicleClusterProjectedView(view: Record<string, unknown>): VehicleClusterSpec {
  const cluster_id = typeof view["cluster_id"] === "string" ? view["cluster_id"] : "";
  validateVehicleClusterId(cluster_id);
  const node_d = typeof view["node.d"] === "string" ? view["node.d"].trim() : "";
  const node_c = typeof view["node.c"] === "string" ? view["node.c"].trim() : "";
  if (!node_d || node_d.length > 200) throw new MarkLedgerError("validation", "Invalid node.d in aaa.vehicle_cluster view");
  if (!node_c || node_c.length > 200) throw new MarkLedgerError("validation", "Invalid node.c in aaa.vehicle_cluster view");
  validateEmbeddedTextNoP3("$.node.d", node_d);
  validateEmbeddedTextNoP3("$.node.c", node_c);

  const rawRatio = view["node_stat.ratio_median"];
  let ratio_median: number | null = null;
  if (rawRatio !== null && rawRatio !== undefined) {
    if (typeof rawRatio !== "number" || !Number.isFinite(rawRatio) || rawRatio < 0) {
      throw new MarkLedgerError("validation", "Invalid node_stat.ratio_median in aaa.vehicle_cluster view");
    }
    ratio_median = rawRatio;
  }

  const rawMatches = view["segment_match.matches"];
  if (!Array.isArray(rawMatches)) {
    throw new MarkLedgerError("validation", "Missing array segment_match.matches in aaa.vehicle_cluster view");
  }
  const matches: ClusterSegmentMatchItem[] = rawMatches.map((item) => {
    if (typeof item !== "object" || item === null) throw new MarkLedgerError("validation", "Invalid match item");
    const rec = item as Record<string, unknown>;
    const segment_oid = typeof rec.segment_oid === "string" ? rec.segment_oid : "";
    const { kind, localId } = validateOid(segment_oid);
    if (kind !== "crm.segment") throw new MarkLedgerError("validation", `Expected crm.segment:<id>, got "${segment_oid}"`);
    validateSegmentId(localId);
    const score = typeof rec.score === "number" ? rec.score : Number.NaN;
    if (!Number.isFinite(score) || score < 0 || score > 1) throw new MarkLedgerError("validation", "Invalid match score");
    const verdict = rec.verdict;
    if (verdict !== "MATCH" && verdict !== "NEAR") throw new MarkLedgerError("validation", "Invalid match verdict");
    const matched_lots = typeof rec.matched_lots === "number" ? rec.matched_lots : Number.NaN;
    if (!Number.isInteger(matched_lots) || matched_lots < 0) throw new MarkLedgerError("validation", "Invalid matched_lots");
    return { segment_oid, score, verdict, matched_lots };
  });

  const rawFeedback = view["segment_match.feedback"];
  if (!Array.isArray(rawFeedback)) {
    throw new MarkLedgerError("validation", "Missing array segment_match.feedback in aaa.vehicle_cluster view");
  }
  const feedback: ClusterSegmentFeedbackItem[] = rawFeedback.map((item) => {
    if (typeof item !== "object" || item === null) throw new MarkLedgerError("validation", "Invalid feedback item");
    const rec = item as Record<string, unknown>;
    const segment_oid = typeof rec.segment_oid === "string" ? rec.segment_oid : "";
    const { kind, localId } = validateOid(segment_oid);
    if (kind !== "crm.segment") throw new MarkLedgerError("validation", `Expected crm.segment:<id>, got "${segment_oid}"`);
    validateSegmentId(localId);
    const cycle_week = typeof rec.cycle_week === "string" ? rec.cycle_week : "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cycle_week)) throw new MarkLedgerError("validation", `Invalid cycle_week "${cycle_week}"`);
    const node_key = typeof rec.node_key === "string" ? rec.node_key.trim() : "";
    if (!node_key || node_key.length > 160) throw new MarkLedgerError("validation", "Invalid feedback node_key");
    const marked = typeof rec.marked === "number" ? rec.marked : Number.NaN;
    const bought = typeof rec.bought === "number" ? rec.bought : Number.NaN;
    if (!Number.isInteger(marked) || marked < 0 || !Number.isInteger(bought) || bought < 0) {
      throw new MarkLedgerError("validation", "Invalid feedback marked/bought counts");
    }
    return { segment_oid, cycle_week, node_key, marked, bought };
  });

  return { cluster_id, node_d, node_c, ratio_median, matches, feedback };
}

/** Deterministic sealer for `CUS` `crm.segment` entries (byte-for-byte parity with Rust `CrmSegmentClient`). */
export class CrmSegmentSealer {
  constructor(readonly epoch: string) {
    if (!epoch || epoch.length > 80 || !/^[A-Za-z0-9_.:-]+$/.test(epoch)) {
      throw new MarkLedgerError("validation", `Invalid ARCH_EPOCH "${epoch}"`);
    }
  }

  sealSegmentUpsert(
    spec: SegmentSpec,
    syncRev: number,
    op: Exclude<LedgerOp, "delete" | "tombstone">,
    change: string,
    actor: string,
    at: Date,
  ): SealedLedgerEntry {
    if (!Number.isInteger(syncRev) || syncRev < 1) {
      throw new MarkLedgerError("validation", `segment sync_rev must be integer >= 1, got ${syncRev}`);
    }
    if (!/^[a-z][a-z0-9_]{1,62}$/.test(change)) {
      throw new MarkLedgerError("validation", `Invalid change slug "${change}"`);
    }
    const principal = normalizePrincipal(actor);
    const oid = `crm.segment:${spec.segment_id}`;
    const fullState = buildSegmentFullState(spec);
    const proj = projectCrmSegmentViewForAaa(oid, syncRev, fullState);
    const atMicros = Math.round(at.getTime() * 1000);
    const entryId = deriveHex32(`CUS|${this.epoch}|${oid}|${syncRev}|${op}|${atMicros}`);

    const preimage: EntryHashPreimage = {
      schema_ver: 1,
      entry_id: entryId,
      ledger: "CUS",
      epoch: this.epoch,
      vm: "crm",
      oid,
      sync_rev: syncRev,
      op,
      change,
      method: null,
      cause: [],
      actor: principal,
      lease_fencing: null,
      policy_set_version: null,
      refs: {},
      view: proj.view,
      fingerprint: proj.fingerprint,
      view_fingerprint: proj.view_fingerprint,
      at_micros: atMicros,
    };

    return {
      entry_id: entryId,
      ledger: "CUS",
      epoch: this.epoch,
      vm: "crm",
      oid,
      kind: "crm.segment",
      sync_rev: syncRev,
      op,
      change,
      method: null,
      cause: [],
      actor: principal,
      lease_fencing: null,
      policy_set_version: null,
      refs: {},
      view: proj.view,
      fingerprint: proj.fingerprint,
      view_fingerprint: proj.view_fingerprint,
      entry_hash: computeEntryHash(preimage),
      schema_ver: 1,
      at: formatRfc3339Utc(at),
      at_micros: atMicros,
    };
  }

  sealSegmentTombstone(segmentId: string, syncRev: number, actor: string, at: Date): SealedLedgerEntry {
    validateSegmentId(segmentId);
    if (!Number.isInteger(syncRev) || syncRev < 1) {
      throw new MarkLedgerError("validation", `tombstone sync_rev must be integer >= 1, got ${syncRev}`);
    }
    const principal = normalizePrincipal(actor);
    const oid = `crm.segment:${segmentId}`;
    const atMicros = Math.round(at.getTime() * 1000);
    const entryId = deriveHex32(`CUS|${this.epoch}|${oid}|${syncRev}|tombstone|${atMicros}`);

    const preimage: EntryHashPreimage = {
      schema_ver: 1,
      entry_id: entryId,
      ledger: "CUS",
      epoch: this.epoch,
      vm: "crm",
      oid,
      sync_rev: syncRev,
      op: "tombstone",
      change: "segment_deleted",
      method: null,
      cause: [],
      actor: principal,
      lease_fencing: null,
      policy_set_version: null,
      refs: {},
      view: null,
      fingerprint: null,
      view_fingerprint: null,
      at_micros: atMicros,
    };

    return {
      entry_id: entryId,
      ledger: "CUS",
      epoch: this.epoch,
      vm: "crm",
      oid,
      kind: "crm.segment",
      sync_rev: syncRev,
      op: "tombstone",
      change: "segment_deleted",
      method: null,
      cause: [],
      actor: principal,
      lease_fencing: null,
      policy_set_version: null,
      refs: {},
      view: null,
      fingerprint: null,
      view_fingerprint: null,
      entry_hash: computeEntryHash(preimage),
      schema_ver: 1,
      at: formatRfc3339Utc(at),
      at_micros: atMicros,
    };
  }
}

interface CachedClusterRecord {
  spec: VehicleClusterSpec;
  source_epoch: string;
  sync_rev: number;
  seq: number;
  view_fingerprint: string;
  entry_hash: string;
}

/** In-memory `NRM` `aaa.vehicle_cluster` replica verifying `view_fingerprint`, monotonic `sync_rev`, and epoch resets. */
export class CrmVehicleClusterReplicaMemory {
  private sourceEpoch: string | null = null;
  private readonly byClusterId = new Map<string, CachedClusterRecord>();

  applyEnvelope(env: FabricEnvelope): { outcome: ClusterReplicaApplyOutcome; record?: CachedClusterRecord } {
    if (env.ledger !== "NRM" || env.vm !== "aaa" || env.kind !== "aaa.vehicle_cluster") {
      throw new MarkLedgerError("validation", `Expected NRM/aaa/aaa.vehicle_cluster envelope, got ${env.ledger}/${env.vm}/${env.kind}`);
    }
    const prefix = "aaa.vehicle_cluster:";
    if (!env.oid.startsWith(prefix)) {
      throw new MarkLedgerError("validation", `Invalid aaa.vehicle_cluster oid "${env.oid}"`);
    }
    const clusterId = env.oid.slice(prefix.length);
    validateVehicleClusterId(clusterId);

    // Validate payload & view_fingerprint BEFORE mutating epoch or cache state
    let parsedSpec: VehicleClusterSpec | null = null;
    let verifiedFp = "";
    if (env.op !== "delete" && env.op !== "tombstone") {
      if (!env.view || typeof env.view !== "object") {
        throw new MarkLedgerError("validation", `Missing view on ${env.oid}`);
      }
      if (!env.view_fingerprint) {
        throw new MarkLedgerError("validation", `Missing view_fingerprint on ${env.oid}`);
      }
      const computedFp = computeViewFingerprint(env.oid, env.sync_rev, env.view);
      if (computedFp !== env.view_fingerprint) {
        throw new MarkLedgerError(
          "fingerprint_mismatch",
          `view_fingerprint mismatch on ${env.oid}: expected ${env.view_fingerprint}, computed ${computedFp}`,
        );
      }
      parsedSpec = parseVehicleClusterProjectedView(env.view);
      if (parsedSpec.cluster_id !== clusterId) {
        throw new MarkLedgerError("validation", `cluster_id mismatch in view (${parsedSpec.cluster_id} vs ${clusterId})`);
      }
      verifiedFp = computedFp;
    }

    let prevEpoch: string | null = null;
    if (this.sourceEpoch !== null && this.sourceEpoch !== env.epoch) {
      prevEpoch = this.sourceEpoch;
      this.byClusterId.clear();
    }
    this.sourceEpoch = env.epoch;

    const existing = this.byClusterId.get(clusterId);
    if (existing && env.sync_rev <= existing.sync_rev) {
      return {
        outcome: { status: "dropped_stale", current_rev: existing.sync_rev, incoming_rev: env.sync_rev },
      };
    }

    if (env.op === "delete" || env.op === "tombstone") {
      this.byClusterId.delete(clusterId);
      return {
        outcome: prevEpoch !== null ? { status: "epoch_reinitialized", previous_epoch: prevEpoch } : { status: "evicted" },
      };
    }

    const record: CachedClusterRecord = {
      spec: parsedSpec!,
      source_epoch: env.epoch,
      sync_rev: env.sync_rev,
      seq: env.seq,
      view_fingerprint: verifiedFp,
      entry_hash: env.entry_hash,
    };
    this.byClusterId.set(clusterId, record);
    return {
      outcome: prevEpoch !== null ? { status: "epoch_reinitialized", previous_epoch: prevEpoch } : { status: "applied" },
      record,
    };
  }

  list(): VehicleClusterSpec[] {
    return [...this.byClusterId.values()]
      .map((r) => structuredClone(r.spec))
      .sort((a, b) => (a.cluster_id < b.cluster_id ? -1 : a.cluster_id > b.cluster_id ? 1 : 0));
  }

  get(clusterId: string): VehicleClusterSpec | null {
    const rec = this.byClusterId.get(clusterId);
    return rec ? structuredClone(rec.spec) : null;
  }

  /** Evict cached clusters whose `oid` was removed (`KV-Operation: DEL` / `PURGE`) from `LED_NRM`. */
  evictMissingOids(presentOids: ReadonlySet<string>): number {
    let evicted = 0;
    for (const clusterId of [...this.byClusterId.keys()]) {
      if (!presentOids.has(`aaa.vehicle_cluster:${clusterId}`)) {
        this.byClusterId.delete(clusterId);
        evicted += 1;
      }
    }
    return evicted;
  }

  clustersMatchingSegment(segmentId: string): Array<{ cluster: VehicleClusterSpec; match: ClusterSegmentMatchItem }> {
    validateSegmentId(segmentId);
    const targetOid = `crm.segment:${segmentId}`;
    const hits: Array<{ cluster: VehicleClusterSpec; match: ClusterSegmentMatchItem }> = [];
    for (const cluster of this.list()) {
      const m = cluster.matches.find((item) => item.segment_oid === targetOid);
      if (m) hits.push({ cluster, match: m });
    }
    return hits.sort((a, b) => b.match.score - a.match.score || a.cluster.cluster_id.localeCompare(b.cluster.cluster_id));
  }
}

export interface CrmSegmentClusterLedgerOptions {
  epoch: string;
  transport: SegmentTransportMode;
  fabric?: LedgerFabric | null;
  useArchPgOutbox?: boolean;
  log?: (line: string) => void;
}

/**
 * Full CRM PostgreSQL (`030_segments_vehicle_clusters`) + NATS `CUS` / `NRM` adapter for `PN-19` (`P4-4`).
 * - Publishes `crm.segment` to `CUS` (never subscribing `$KV.LED_CUS.>`).
 * - Snapshots `LED_NRM` with `keyPrefix = "aaa.vehicle_cluster"` (`$KV.LED_NRM.aaa.vehicle_cluster.>`).
 */
export class CrmSegmentClusterLedgerAdapter {
  readonly sealer: CrmSegmentSealer;
  readonly clusterReplica = new CrmVehicleClusterReplicaMemory();
  readonly transport: SegmentTransportMode;
  private readonly fabric: LedgerFabric | null;
  private readonly useArchPgOutbox: boolean;
  private readonly log: (line: string) => void;
  private nextLocalSeq = 1;

  constructor(
    private readonly db: Db,
    opts: CrmSegmentClusterLedgerOptions,
  ) {
    this.sealer = new CrmSegmentSealer(opts.epoch);
    this.transport = opts.transport;
    this.fabric = opts.fabric ?? null;
    this.useArchPgOutbox = Boolean(opts.useArchPgOutbox);
    this.log = opts.log ?? (() => undefined);
  }

  /** Save or update an authoritative `crm.segment` in PostgreSQL and publish to `CUS` when `dual` or `ledger` is active. */
  async upsertSegment(
    spec: SegmentSpec,
    actor: string,
    opts?: { at?: Date; legacyGroupId?: number | null; change?: string },
  ): Promise<{ spec: SegmentSpec; sync_rev: number; published: boolean; envelope: FabricEnvelope | null }> {
    validateSegmentSpec(spec);
    const at = opts?.at ?? new Date();
    const countries = [...new Set(spec.countries)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const normalizedSpec: SegmentSpec = {
      ...spec,
      name: spec.name.trim(),
      countries,
      baseline_at: normalizeBaselineIso(spec.baseline_at),
      prefs: spec.prefs.map((p) => ({ kind: p.kind, ref: p.ref.trim(), weight: normalizeFiniteNumber("prefs.weight", p.weight) })),
    };

    const { syncRev, op } = await this.db.transaction(async (tx) => {
      const existing = await tx.query<{ sync_rev: string; tombstoned: boolean }>(
        "SELECT sync_rev::text AS sync_rev, tombstoned FROM crm_segments WHERE segment_id = $1 FOR UPDATE",
        [normalizedSpec.segment_id],
      );
      const prevRev = existing.rows.length ? Number(existing.rows[0]!.sync_rev) : 0;
      const nextRev = prevRev + 1;
      const ledgerOp: Exclude<LedgerOp, "delete" | "tombstone"> = prevRev === 0 || existing.rows[0]?.tombstoned ? "create" : "update";
      const changeSlug = opts?.change ?? (ledgerOp === "create" ? "segment_created" : "segment_updated");
      const sealed = this.sealer.sealSegmentUpsert(normalizedSpec, nextRev, ledgerOp, changeSlug, actor, at);

      await tx.query(
        `INSERT INTO crm_segments (
           segment_id, name, countries, price_min_man, price_max_man, threshold, notify, note,
           version, active, baseline_at, legacy_group_id, sync_rev, tombstoned, ledger_epoch,
           entry_hash, view_fingerprint, published_at, updated_by, created_at, updated_at
         ) VALUES (
           $1, $2, $3::text[], $4, $5, $6, $7, $8,
           $9, $10, $11::timestamptz, $12, $13, false, $14,
           $15, $16, NULL, $17, $18::timestamptz, $18::timestamptz
         )
         ON CONFLICT (segment_id) DO UPDATE SET
           name = EXCLUDED.name,
           countries = EXCLUDED.countries,
           price_min_man = EXCLUDED.price_min_man,
           price_max_man = EXCLUDED.price_max_man,
           threshold = EXCLUDED.threshold,
           notify = EXCLUDED.notify,
           note = EXCLUDED.note,
           version = EXCLUDED.version,
           active = EXCLUDED.active,
           baseline_at = EXCLUDED.baseline_at,
           legacy_group_id = COALESCE(EXCLUDED.legacy_group_id, crm_segments.legacy_group_id),
           sync_rev = EXCLUDED.sync_rev,
           tombstoned = false,
           ledger_epoch = EXCLUDED.ledger_epoch,
           entry_hash = EXCLUDED.entry_hash,
           view_fingerprint = EXCLUDED.view_fingerprint,
           published_at = NULL,
           updated_by = EXCLUDED.updated_by,
           updated_at = EXCLUDED.updated_at`,
        [
          normalizedSpec.segment_id,
          normalizedSpec.name,
          normalizedSpec.countries,
          normalizedSpec.price_min_man,
          normalizedSpec.price_max_man,
          normalizedSpec.threshold,
          normalizedSpec.notify,
          normalizedSpec.note,
          normalizedSpec.version,
          normalizedSpec.active,
          normalizedSpec.baseline_at,
          opts?.legacyGroupId ?? null,
          nextRev,
          this.sealer.epoch,
          sealed.entry_hash,
          sealed.view_fingerprint,
          actor.slice(0, 120),
          at.toISOString(),
        ],
      );

      await tx.query("DELETE FROM crm_segment_prefs WHERE segment_id = $1", [normalizedSpec.segment_id]);
      for (let idx = 0; idx < normalizedSpec.prefs.length; idx += 1) {
        const pref = normalizedSpec.prefs[idx]!;
        await tx.query(
          "INSERT INTO crm_segment_prefs (segment_id, ord, kind, ref, weight) VALUES ($1, $2, $3, $4, $5)",
          [normalizedSpec.segment_id, idx, pref.kind, pref.ref, pref.weight],
        );
      }

      if (this.useArchPgOutbox && this.transport !== "legacy") {
        await this.appendArchLedgerOutboxRow(tx, sealed);
      }

      return { syncRev: nextRev, op: ledgerOp };
    });

    if (this.transport === "legacy" || !this.fabric) {
      return { spec: normalizedSpec, sync_rev: syncRev, published: false, envelope: null };
    }

    const changeSlug = opts?.change ?? (op === "create" ? "segment_created" : "segment_updated");
    const sealed = this.sealer.sealSegmentUpsert(normalizedSpec, syncRev, op, changeSlug, actor, at);
    const env = toFabricEnvelope(sealed, this.nextLocalSeq++);
    try {
      await this.fabric.publishEnvelope(env);
      await this.db.query("UPDATE crm_segments SET published_at = $2::timestamptz WHERE segment_id = $1 AND sync_rev = $3", [
        normalizedSpec.segment_id,
        new Date().toISOString(),
        syncRev,
      ]);
      return { spec: normalizedSpec, sync_rev: syncRev, published: true, envelope: env };
    } catch (err) {
      this.log(`studio segment-ledger publish failed oid=${sealed.oid} rev=${syncRev}: ${(err as Error).message}`);
      if (this.transport === "ledger") throw err;
      return { spec: normalizedSpec, sync_rev: syncRev, published: false, envelope: env };
    }
  }

  /** Tombstone a segment in PostgreSQL and publish `tombstone` to `CUS` so AAA evicts it from `ReplicaStore`. */
  async deleteSegment(segmentId: string, actor: string, at: Date = new Date()): Promise<{ sync_rev: number; published: boolean }> {
    validateSegmentId(segmentId);
    const { syncRev, sealed } = await this.db.transaction(async (tx) => {
      const existing = await tx.query<{ sync_rev: string }>(
        "SELECT sync_rev::text AS sync_rev FROM crm_segments WHERE segment_id = $1 FOR UPDATE",
        [segmentId],
      );
      if (!existing.rows.length) {
        throw new MarkLedgerError("validation", `Segment "${segmentId}" does not exist`);
      }
      const nextRev = Number(existing.rows[0]!.sync_rev) + 1;
      const tomb = this.sealer.sealSegmentTombstone(segmentId, nextRev, actor, at);
      await tx.query(
        `UPDATE crm_segments
            SET active = false,
                tombstoned = true,
                sync_rev = $2,
                ledger_epoch = $3,
                entry_hash = $4,
                view_fingerprint = NULL,
                published_at = NULL,
                updated_by = $5,
                updated_at = $6::timestamptz
          WHERE segment_id = $1`,
        [segmentId, nextRev, this.sealer.epoch, tomb.entry_hash, actor.slice(0, 120), at.toISOString()],
      );
      if (this.useArchPgOutbox && this.transport !== "legacy") {
        await this.appendArchLedgerOutboxRow(tx, tomb);
      }
      return { syncRev: nextRev, sealed: tomb };
    });

    if (this.transport === "legacy" || !this.fabric) {
      return { sync_rev: syncRev, published: false };
    }
    const env = toFabricEnvelope(sealed, this.nextLocalSeq++);
    try {
      await this.fabric.publishEnvelope(env);
      await this.db.query("UPDATE crm_segments SET published_at = $2::timestamptz WHERE segment_id = $1 AND sync_rev = $3", [
        segmentId,
        new Date().toISOString(),
        syncRev,
      ]);
      return { sync_rev: syncRev, published: true };
    } catch (err) {
      this.log(`studio segment-ledger tombstone publish failed oid=${sealed.oid}: ${(err as Error).message}`);
      if (this.transport === "ledger") throw err;
      return { sync_rev: syncRev, published: false };
    }
  }

  /**
   * Idempotent one-shot migration of AAA `crm.customer_group` + `crm.group_pref` snapshot into CRM's
   * authoritative `crm_segments` (`SG-<group_id>`). Skips groups already imported unless `overwrite` is true.
   */
  async importLegacyCustomerGroups(
    legacyGroups: readonly LegacyCustomerGroupRecord[],
    actor = "system:crm-migrator",
    opts?: { at?: Date; overwrite?: boolean },
  ): Promise<{ imported: number; skipped: number; published: number }> {
    let imported = 0;
    let skipped = 0;
    let published = 0;
    const at = opts?.at ?? new Date();

    for (const lg of legacyGroups) {
      const spec = convertLegacyCustomerGroup(lg);
      if (!opts?.overwrite) {
        const exists = await this.db.query(
          "SELECT 1 FROM crm_segments WHERE segment_id = $1 OR legacy_group_id = $2",
          [spec.segment_id, lg.group_id],
        );
        if (exists.rows.length) {
          skipped += 1;
          continue;
        }
      }
      const res = await this.upsertSegment(spec, actor, {
        at,
        legacyGroupId: lg.group_id,
        change: "legacy_group_import",
      });
      imported += 1;
      if (res.published) published += 1;
    }

    return { imported, skipped, published };
  }

  /** Retry publishing any local `crm_segments` mutations whose `published_at` is still `NULL`. */
  async publishPendingSegments(limit = 100): Promise<number> {
    if (this.transport === "legacy" || !this.fabric) return 0;
    const { rows } = await this.db.query<{
      segment_id: string;
      sync_rev: string;
      tombstoned: boolean;
      updated_by: string;
      updated_at: string;
    }>(
      `SELECT segment_id, sync_rev::text AS sync_rev, tombstoned, updated_by, updated_at::text AS updated_at
         FROM crm_segments
        WHERE published_at IS NULL AND sync_rev >= 1
        ORDER BY updated_at ASC
        LIMIT $1`,
      [limit],
    );

    let count = 0;
    for (const row of rows) {
      const syncRev = Number(row.sync_rev);
      const at = new Date(row.updated_at);
      let sealed: SealedLedgerEntry;
      if (row.tombstoned) {
        sealed = this.sealer.sealSegmentTombstone(row.segment_id, syncRev, row.updated_by, at);
      } else {
        const spec = await this.getSegment(row.segment_id);
        if (!spec) continue;
        const op: Exclude<LedgerOp, "delete" | "tombstone"> = syncRev === 1 ? "create" : "update";
        sealed = this.sealer.sealSegmentUpsert(spec, syncRev, op, op === "create" ? "segment_created" : "segment_updated", row.updated_by, at);
      }
      const env = toFabricEnvelope(sealed, this.nextLocalSeq++);
      await this.fabric.publishEnvelope(env);
      await this.db.query("UPDATE crm_segments SET published_at = $2::timestamptz WHERE segment_id = $1 AND sync_rev = $3", [
        row.segment_id,
        new Date().toISOString(),
        syncRev,
      ]);
      count += 1;
    }
    return count;
  }

  /**
   * Snapshot `LED_NRM` (`$KV.LED_NRM.aaa.vehicle_cluster.>`) and reconcile into `clusterReplica` + PostgreSQL
   * `crm_vehicle_cluster_replica`. Zero RPCs to AAA.
   */
  async syncVehicleClustersFromFabric(): Promise<number> {
    if (this.transport === "legacy" || !this.fabric) return 0;
    const items = await this.fabric.snapshotKvBucket("NRM", "aaa.vehicle_cluster");
    let applied = 0;
    const presentOids = new Set<string>();
    const presentClusterIds: string[] = [];

    for (const env of items) {
      if (env.kind !== "aaa.vehicle_cluster") continue;
      if (env.op !== "delete" && env.op !== "tombstone") {
        presentOids.add(env.oid);
        if (env.oid.startsWith("aaa.vehicle_cluster:")) {
          presentClusterIds.push(env.oid.slice("aaa.vehicle_cluster:".length));
        }
      }
      let res: ReturnType<CrmVehicleClusterReplicaMemory["applyEnvelope"]>;
      try {
        res = this.clusterReplica.applyEnvelope(env);
      } catch (err) {
        this.log(`studio cluster-replica quarantined invalid envelope oid=${env.oid}: ${(err as Error).message}`);
        continue;
      }

      if (res.outcome.status === "epoch_reinitialized") {
        await this.db.query("DELETE FROM crm_vehicle_cluster_replica WHERE source_epoch = $1", [res.outcome.previous_epoch]);
      }

      if (res.outcome.status === "evicted") {
        const clusterId = env.oid.slice("aaa.vehicle_cluster:".length);
        await this.db.query("DELETE FROM crm_vehicle_cluster_replica WHERE cluster_id = $1", [clusterId]);
      } else if ((res.outcome.status === "applied" || res.outcome.status === "epoch_reinitialized") && res.record) {
        const rec = res.record;
        await this.db.query(
          `INSERT INTO crm_vehicle_cluster_replica (
             cluster_id, source_epoch, sync_rev, seq, node_d, node_c, ratio_median,
             matches, feedback, view_fingerprint, entry_hash, synced_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10, $11, now())
           ON CONFLICT (cluster_id) DO UPDATE SET
             source_epoch = EXCLUDED.source_epoch,
             sync_rev = EXCLUDED.sync_rev,
             seq = EXCLUDED.seq,
             node_d = EXCLUDED.node_d,
             node_c = EXCLUDED.node_c,
             ratio_median = EXCLUDED.ratio_median,
             matches = EXCLUDED.matches,
             feedback = EXCLUDED.feedback,
             view_fingerprint = EXCLUDED.view_fingerprint,
             entry_hash = EXCLUDED.entry_hash,
             synced_at = now()
           WHERE crm_vehicle_cluster_replica.source_epoch <> EXCLUDED.source_epoch
              OR crm_vehicle_cluster_replica.sync_rev < EXCLUDED.sync_rev`,
          [
            rec.spec.cluster_id,
            rec.source_epoch,
            rec.sync_rev,
            rec.seq,
            rec.spec.node_d,
            rec.spec.node_c,
            rec.spec.ratio_median,
            JSON.stringify(rec.spec.matches),
            JSON.stringify(rec.spec.feedback),
            rec.view_fingerprint,
            rec.entry_hash,
          ],
        );
        applied += 1;
      }
    }

    // Reconcile clusters removed via NATS KV `KV-Operation: DEL` / `PURGE` (omitted from `snapshotKvBucket`)
    this.clusterReplica.evictMissingOids(presentOids);
    await this.db.query(
      "DELETE FROM crm_vehicle_cluster_replica WHERE NOT (cluster_id = ANY($1::text[]))",
      [presentClusterIds],
    );

    return applied;
  }

  /** Periodic pass for `g9-crm-studio` (`crm studio events`): flushes pending `CUS` segments + refreshes `NRM` clusters. */
  async runPass(): Promise<{ published_segments: number; synced_clusters: number }> {
    if (this.transport === "legacy" || !this.fabric) {
      return { published_segments: 0, synced_clusters: 0 };
    }
    const published_segments = await this.publishPendingSegments();
    const synced_clusters = await this.syncVehicleClustersFromFabric();
    return { published_segments, synced_clusters };
  }

  async getSegment(segmentId: string): Promise<SegmentSpec | null> {
    validateSegmentId(segmentId);
    const segRows = await this.db.query<{
      segment_id: string;
      name: string;
      countries: string[];
      price_min_man: number | null;
      price_max_man: number | null;
      threshold: number;
      notify: boolean;
      note: string;
      version: number;
      active: boolean;
      baseline_at: Date | string | null;
      tombstoned: boolean;
    }>(
      `SELECT segment_id, name, countries, price_min_man, price_max_man, threshold, notify, note,
              version, active, baseline_at, tombstoned
         FROM crm_segments
        WHERE segment_id = $1`,
      [segmentId],
    );
    if (!segRows.rows.length || segRows.rows[0]!.tombstoned) return null;
    const r = segRows.rows[0]!;
    const prefRows = await this.db.query<{ kind: SegmentPrefKind; ref: string; weight: number }>(
      "SELECT kind, ref, weight FROM crm_segment_prefs WHERE segment_id = $1 ORDER BY ord ASC",
      [segmentId],
    );
    const baselineIso =
      r.baseline_at === null
        ? null
        : r.baseline_at instanceof Date
          ? formatRfc3339Utc(r.baseline_at)
          : formatRfc3339Utc(new Date(r.baseline_at));
    return {
      segment_id: r.segment_id,
      name: r.name,
      countries: r.countries ?? [],
      price_min_man: r.price_min_man,
      price_max_man: r.price_max_man,
      threshold: Number(r.threshold),
      notify: Boolean(r.notify),
      note: r.note,
      version: Number(r.version),
      active: Boolean(r.active),
      baseline_at: baselineIso,
      prefs: prefRows.rows.map((p) => ({ kind: p.kind, ref: p.ref, weight: Number(p.weight) })),
    };
  }

  async listSegments(opts?: { activeOnly?: boolean }): Promise<SegmentSpec[]> {
    const { rows } = await this.db.query<{ segment_id: string }>(
      `SELECT segment_id
         FROM crm_segments
        WHERE NOT tombstoned ${opts?.activeOnly ? "AND active" : ""}
        ORDER BY segment_id ASC`,
    );
    const out: SegmentSpec[] = [];
    for (const r of rows) {
      const seg = await this.getSegment(r.segment_id);
      if (seg) out.push(seg);
    }
    return out;
  }

  async listReplicatedVehicleClusters(): Promise<VehicleClusterSpec[]> {
    const { rows } = await this.db.query<{
      cluster_id: string;
      node_d: string;
      node_c: string;
      ratio_median: number | null;
      matches: ClusterSegmentMatchItem[];
      feedback: ClusterSegmentFeedbackItem[];
    }>(
      `SELECT cluster_id, node_d, node_c, ratio_median, matches, feedback
         FROM crm_vehicle_cluster_replica
        ORDER BY cluster_id ASC`,
    );
    return rows.map((r) => ({
      cluster_id: r.cluster_id,
      node_d: r.node_d,
      node_c: r.node_c,
      ratio_median: r.ratio_median === null ? null : Number(r.ratio_median),
      matches: Array.isArray(r.matches) ? r.matches : [],
      feedback: Array.isArray(r.feedback) ? r.feedback : [],
    }));
  }

  async queryClustersMatchingSegment(segmentId: string): Promise<Array<{ cluster: VehicleClusterSpec; match: ClusterSegmentMatchItem }>> {
    validateSegmentId(segmentId);
    const targetOid = `crm.segment:${segmentId}`;
    const clusters = await this.listReplicatedVehicleClusters();
    const hits: Array<{ cluster: VehicleClusterSpec; match: ClusterSegmentMatchItem }> = [];
    for (const cluster of clusters) {
      const m = cluster.matches.find((item) => item.segment_oid === targetOid);
      if (m) hits.push({ cluster, match: m });
    }
    return hits.sort((a, b) => b.match.score - a.match.score || a.cluster.cluster_id.localeCompare(b.cluster.cluster_id));
  }

  private async appendArchLedgerOutboxRow(
    tx: { query: Db["query"] },
    sealed: SealedLedgerEntry,
  ): Promise<void> {
    await tx.query(
      `INSERT INTO arch.ledger_entry (
         entry_id, ledger, epoch, vm, oid, sync_rev, op, change, method, cause,
         actor, lease_fencing, policy_set_version, refs, view, fingerprint,
         view_fingerprint, entry_hash, schema_ver, at
       ) VALUES (
         $1, $2::arch.ledger_code, $3, $4::arch.vm_code, $5, $6, $7::arch.ledger_op, $8, $9, $10::text[],
         $11, $12, $13, $14::jsonb, $15::jsonb, $16,
         $17, $18, $19, $20::timestamptz
       )
       ON CONFLICT (entry_id) DO NOTHING`,
      [
        sealed.entry_id,
        sealed.ledger,
        sealed.epoch,
        sealed.vm,
        sealed.oid,
        sealed.sync_rev,
        sealed.op,
        sealed.change,
        sealed.method,
        sealed.cause,
        sealed.actor,
        sealed.lease_fencing,
        sealed.policy_set_version,
        JSON.stringify(sealed.refs),
        sealed.view ? JSON.stringify(sealed.view) : null,
        sealed.fingerprint,
        sealed.view_fingerprint,
        sealed.entry_hash,
        sealed.schema_ver,
        sealed.at,
      ],
    );
  }
}
