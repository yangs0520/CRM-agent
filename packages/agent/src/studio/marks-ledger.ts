/**
 * ARCHITECTOR P4-3 CRM Shared Memory Ledger Adapter (`D-042` · `D-045` · `Q-CRM-001` Q1~Q4).
 *
 * Bridges CRM inquiry marking & tracking (`studio/marks.ts` · `storage/marks.ts` · `cloud/marks.ts`) onto the
 * shared ledger fabric (`REQ` `arch.request` + `MRK` `aaa.mark` · `aaa.track_event`) with byte-for-byte wire,
 * canonical JSON, KV key, and SHA-256 digest parity with Rust `architector-ledger::mark_flow`.
 *
 * Transport modes (`CRM_MARK_TRANSPORT`, default `"mq"`):
 * - `"mq"`:     Legacy RabbitMQ `/studio` RPCs only (zero runtime change until switched).
 * - `"dual"`:   MQ primary + shadow `REQ` proposal sealing & `LED_MRK` / `LED_REQ` local replica verification.
 * - `"ledger"`: Pure ledger cutover — proposes `crm.mark_set:<req_id>` / `crm.mark_clear:<req_id>` onto `REQ`
 *               and serves `state/marks.json` / inquiry mark state from local `LED_MRK` + `LED_REQ` replica &
 *               `029_marks_ledger` PG columns with zero RPCs to AAA (`mark.list` becomes a local sync no-op).
 */
import { createHash } from "node:crypto";
import { VIS_RE } from "@crm/contracts";
import type { Db, Queryable } from "../storage/db.js";
import type { MarkDecisionState, MarkEnded, MarkRequestKind, MarkRequestSource, MarkRowStatus, MarkSource, MarkTransportMode, TrackEventData } from "../storage/marks.js";
import { COUNTRY_RE, FULL_VIN_I, isMarkLotKey, MARK_REF_RE, MARK_SET_MAX, PLATE_LIKE, siteOfLotKey, STUDIO_REQUEST_ID_RE, TRACK_KINDS, type PhotoSite, type TrackKind } from "./contract.js";

export type LedgerCode = "REQ" | "MRK" | "CUS" | "NRM";
export type VmCode = "core" | "edge" | "erp" | "aaa" | "crm" | "studio";
export type LedgerOp = "create" | "update" | "delete" | "handoff" | "snapshot" | "tombstone";

export const STUDIO_MARK_CARS_LIMIT = 50;
export const STUDIO_MARK_EVENTS_LIMIT = 10;
export const STUDIO_MARK_REQUESTS_LIMIT = 5;

const FORBIDDEN_P3_KEYS = new Set(["vin", "vin_enc", "plate", "phone", "email", "wa_id", "bsuid", "won_krw", "fob_cost_krw"]);
const OUTBOUND_STRIP_KEYS = new Set(["hammer_manwon", "hammer_krw", "vin", "vin_enc", "plate", "lot_key"]);

const ARCH_REQUEST_VIEW_PATHS = [
  "request_oid",
  "kind",
  "from_vm",
  "to_vm",
  "target_kind",
  "target_oid",
  "input",
  "expires_at",
  "idem",
  "decision.oid",
  "decision.state",
  "decision.reason_code",
  "decision.result_oid",
] as const;

export class MarkLedgerError extends Error {
  constructor(
    readonly code: "validation" | "forbidden_p3" | "fingerprint_mismatch" | "canonical_json",
    message: string,
  ) {
    super(message);
    this.name = "MarkLedgerError";
  }
}

/** Parse `CRM_MARK_TRANSPORT` env/config value; defaults safely to `"mq"`. */
export function parseMarkTransportMode(raw: string | undefined | null): MarkTransportMode {
  const norm = (raw ?? "").trim().toLowerCase();
  if (!norm || norm === "mq") return "mq";
  if (norm === "dual") return "dual";
  if (norm === "ledger") return "ledger";
  throw new MarkLedgerError("validation", `Unsupported CRM_MARK_TRANSPORT="${raw}" (expected mq | dual | ledger)`);
}

/** Parse `CRM_MARK_TRANSPORT` leniently for service startup, logging and falling back to `"mq"` on unrecognized values. */
export function resolveMarkTransportModeFromEnv(
  raw: string | undefined = process.env.CRM_MARK_TRANSPORT,
  log?: (line: string) => void,
): MarkTransportMode {
  try {
    return parseMarkTransportMode(raw);
  } catch {
    log?.(`studio mark-transport invalid CRM_MARK_TRANSPORT=${JSON.stringify((raw ?? "").slice(0, 32))}; falling back to mq`);
    return "mq";
  }
}

/** Lowercase 64-char SHA-256 hex digest. */
export function sha256Hex(input: string | Uint8Array): string {
  return createHash("sha256").update(input).digest("hex");
}

/** Deterministic 32-char lowercase hex ID (`architector_ledger::derive_hex32`). */
export function deriveHex32(seed: string): string {
  return sha256Hex(seed).slice(0, 32);
}

/** Format UTC timestamp identically to Rust `chrono::DateTime<Utc>::to_rfc3339()`. */
export function formatRfc3339Utc(d: Date): string {
  const iso = d.toISOString();
  return iso.endsWith(".000Z") ? `${iso.slice(0, -5)}+00:00` : `${iso.slice(0, -1)}+00:00`;
}

/** RFC 8785-compatible canonical JSON matching `architector_ledger::canonicalize_json`. */
export function canonicalizeJson(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new MarkLedgerError("canonical_json", "Non-finite number in canonical JSON");
    if (Object.is(value, -0) || value === 0) return "0";
    return JSON.stringify(value);
  }
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalizeJson(item)).join(",")}]`;
  if (typeof value === "object" && value !== null) {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalizeJson(obj[k])}`).join(",")}}`;
  }
  throw new MarkLedgerError("canonical_json", `Unsupported JSON value type: ${typeof value}`);
}

export function computeStateFingerprint(oid: string, syncRev: number, fullState: Record<string, unknown>): string {
  return sha256Hex(`S|${oid}|${syncRev}|${canonicalizeJson(fullState)}`);
}

export function computeViewFingerprint(oid: string, syncRev: number, projectedView: Record<string, unknown>): string {
  return sha256Hex(`VP|${oid}|${syncRev}|${canonicalizeJson(projectedView)}`);
}

export interface EntryHashPreimage {
  schema_ver: number;
  entry_id: string;
  ledger: LedgerCode;
  epoch: string;
  vm: VmCode;
  oid: string;
  sync_rev: number;
  op: LedgerOp;
  change: string;
  method: string | null;
  cause: string[];
  actor: string;
  lease_fencing: number | null;
  policy_set_version: number | null;
  refs: Record<string, unknown>;
  view: Record<string, unknown> | null;
  fingerprint: string | null;
  view_fingerprint: string | null;
  at_micros: number;
}

export function computeEntryHash(preimage: EntryHashPreimage): string {
  return sha256Hex(`E|v1|${canonicalizeJson(preimage)}`);
}

export interface SealedLedgerEntry {
  entry_id: string;
  ledger: LedgerCode;
  epoch: string;
  vm: VmCode;
  oid: string;
  kind: string;
  sync_rev: number;
  op: LedgerOp;
  change: string;
  method: string | null;
  cause: string[];
  actor: string;
  lease_fencing: number | null;
  policy_set_version: number | null;
  refs: Record<string, unknown>;
  view: Record<string, unknown> | null;
  fingerprint: string | null;
  view_fingerprint: string | null;
  entry_hash: string;
  schema_ver: number;
  at: string;
  at_micros: number;
}

/** Wire envelope published on NATS JetStream (`ledger.<LEDGER>.<kind>.<op>`) and stored in KV (`LED_<LEDGER>`). */
export interface FabricEnvelope {
  entry_id: string;
  ledger: LedgerCode;
  seq: number;
  epoch: string;
  vm: VmCode;
  oid: string;
  kind: string;
  sync_rev: number;
  op: LedgerOp;
  change: string;
  view: Record<string, unknown> | null;
  view_fingerprint: string | null;
  entry_hash: string;
  at_micros: number;
}

export function toFabricEnvelope(entry: SealedLedgerEntry, seq: number): FabricEnvelope {
  return {
    entry_id: entry.entry_id,
    ledger: entry.ledger,
    seq,
    epoch: entry.epoch,
    vm: entry.vm,
    oid: entry.oid,
    kind: entry.kind,
    sync_rev: entry.sync_rev,
    op: entry.op,
    change: entry.change,
    view: entry.view,
    view_fingerprint: entry.view_fingerprint,
    entry_hash: entry.entry_hash,
    at_micros: entry.at_micros,
  };
}

export const ledgerStreamSubject = (ledger: LedgerCode, kind: string, op: LedgerOp): string => `ledger.${ledger}.${kind}.${op}`;
export const reqStreamSubject = (toVm: VmCode, reqKind: string, op: LedgerOp): string => `ledger.REQ.${toVm}.${reqKind}.${op}`;
export const kvBucketName = (ledger: LedgerCode): string => `LED_${ledger}`;

export function validateOid(oid: string): { kind: string; localId: string } {
  const idx = oid.indexOf(":");
  if (idx <= 0 || idx === oid.length - 1) throw new MarkLedgerError("validation", "Missing ':' in arch.oid");
  const kind = oid.slice(0, idx);
  const localId = oid.slice(idx + 1);
  const dot = kind.indexOf(".");
  if (dot <= 0) throw new MarkLedgerError("validation", "Invalid kind in arch.oid");
  const dom = kind.slice(0, dot);
  const obj = kind.slice(dot + 1);
  if (!["arch", "erp", "aaa", "crm", "studio"].includes(dom) || !/^[a-z][a-z0-9_]{1,40}$/.test(obj)) {
    throw new MarkLedgerError("validation", "Invalid object kind in arch.oid");
  }
  if (localId.length < 1 || localId.length > 160 || !/^[!-~]+$/.test(localId)) {
    throw new MarkLedgerError("validation", "Invalid local id in arch.oid");
  }
  return { kind, localId };
}

/** KV key per Stage 2 §7: `<kind>.<base64url_no_pad(local_id)>` (`architector_ledger::kv_entry_key`). */
export function kvEntryKey(oid: string): string {
  const { kind, localId } = validateOid(oid);
  const b64 = Buffer.from(localId, "utf8").toString("base64url");
  return `${kind}.${b64}`;
}

/** Derive Korean auction house label from a 5-segment `lot_key` without exposing `lot_key`. */
export function houseDisplayName(lotKey: string | null | undefined): string {
  const site = lotKey ? siteOfLotKey(lotKey) : null;
  const map: Readonly<Record<PhotoSite, string>> = { kcar: "K Car", glovis: "오토벨", kolon: "KOLON" };
  return site ? map[site] : "기타";
}

/** Validate shared `vehicle_key`: strictly `VIS:<vis8>` or `LOT:<5-part>`. Blocks `P:<plate>` and raw VIN17. */
export function validateVehicleKey(vk: string): void {
  if (vk.startsWith("P:") || vk.startsWith("p:")) {
    throw new MarkLedgerError("forbidden_p3", `License plate vehicle_key is forbidden on shared ledger: ${vk.slice(0, 2)}:***`);
  }
  if (vk.startsWith("VIS:")) {
    const vis = vk.slice(4);
    if (!VIS_RE.test(vis)) throw new MarkLedgerError("validation", `Invalid VIS:<vis8> vehicle_key`);
    return;
  }
  if (vk.startsWith("LOT:")) {
    const lot = vk.slice(4);
    if (!isMarkLotKey(lot)) throw new MarkLedgerError("validation", `Invalid LOT:<5-part> vehicle_key`);
    return;
  }
  throw new MarkLedgerError("validation", `vehicle_key must start with VIS: or LOT:`);
}

function looksLikeRawVin17(s: string): boolean {
  const t = s.trim();
  if (t.startsWith("VIS:") || t.startsWith("LOT:")) return false;
  return t.length === 17 && /^[A-HJ-NPR-Z0-9]{17}$/.test(t) && /[0-9]/.test(t) && /[A-Z]/.test(t);
}

/** Reject any P3 keys (`vin`, `plate`, `phone`, `email`, `wa_id`, `bsuid`, ...) or raw 17-char VIN / Korean plate strings. */
export function validateRequestInputNoP3(value: unknown, path = "$"): void {
  if (typeof value === "string") {
    if (looksLikeRawVin17(value) || FULL_VIN_I.test(value) || PLATE_LIKE.test(value) || value.startsWith("P:") || value.startsWith("p:")) {
      throw new MarkLedgerError("forbidden_p3", `Forbidden P3 pattern at ${path}`);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) validateRequestInputNoP3(value[i], `${path}[${i}]`);
    return;
  }
  if (typeof value === "object" && value !== null) {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (FORBIDDEN_P3_KEYS.has(k.toLowerCase())) {
        throw new MarkLedgerError("forbidden_p3", `Forbidden P3 field at ${path}.${k}`);
      }
      validateRequestInputNoP3(v, `${path}.${k}`);
    }
  }
}

/** Strip `hammer_manwon` / `hammer_krw` and internal identifiers before customer-outbound delivery (`D-045` Q2-5). */
export function sanitizeTrackPayloadForCustomerOutbound(payload: unknown): unknown {
  if (Array.isArray(payload)) return payload.map(sanitizeTrackPayloadForCustomerOutbound);
  if (typeof payload === "object" && payload !== null) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(payload as Record<string, unknown>)) {
      if (OUTBOUND_STRIP_KEYS.has(k)) continue;
      out[k] = sanitizeTrackPayloadForCustomerOutbound(v);
    }
    return out;
  }
  return payload;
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

function projectArchRequestView(oid: string, syncRev: number, fullState: Record<string, unknown>): {
  view: Record<string, unknown>;
  fingerprint: string;
  view_fingerprint: string;
} {
  const view: Record<string, unknown> = {};
  for (const p of ARCH_REQUEST_VIEW_PATHS) {
    const val = getNestedField(fullState, p);
    if (val !== undefined) view[p] = val;
  }
  return {
    view,
    fingerprint: computeStateFingerprint(oid, syncRev, fullState),
    view_fingerprint: computeViewFingerprint(oid, syncRev, view),
  };
}

function normalizePrincipal(actor: string): string {
  const t = actor.trim();
  if (/^(user|sa|vm|agent|system):[!-~]{1,120}$/.test(t)) return t;
  const safe = t.replace(/[^!-~]/g, "_").replace(/:/g, "_").slice(0, 80) || "crm";
  return `user:${safe}`;
}

export function toCustomerOid(customerIdOrOid: string): string {
  const t = customerIdOrOid.trim();
  const oid = t.startsWith("crm.customer:") ? t : `crm.customer:${t}`;
  const { kind } = validateOid(oid);
  if (kind !== "crm.customer") throw new MarkLedgerError("validation", `Expected crm.customer:<id>, got kind "${kind}"`);
  return oid;
}

const truncateBy40 = (by: string): string => [...by.trim()].slice(0, 40).join("").trim() || "crm";

export interface MarkSetProposalParams {
  reqId?: string | null;
  inquiryRef: string;
  customerOid: string;
  country?: string | null;
  label?: string | null;
  by: string;
  orderAt: Date;
  expiresAt?: Date | null;
  vehicles: ReadonlyArray<{ vehicle_key?: string; lot_key: string; vis?: string | null }>;
}

export interface MarkClearProposalParams {
  reqId?: string | null;
  inquiryRef: string;
  customerOid: string;
  by: string;
  orderAt: Date;
  expiresAt?: Date | null;
  vehicleKeys?: readonly string[] | null;
}

/** CRM proposal builder producing sealed `REQ` `arch.request` entries identical to Rust `CrmMarkClient`. */
export class CrmMarkLedgerClient {
  constructor(readonly epoch: string) {
    if (!/^[a-z0-9-]{4,40}$/.test(epoch)) throw new MarkLedgerError("validation", `Invalid arch.epoch "${epoch}"`);
  }

  proposeMarkSet(params: MarkSetProposalParams, actor: string, at: Date): SealedLedgerEntry {
    const normActor = normalizePrincipal(actor);
    if (!MARK_REF_RE.test(params.inquiryRef)) throw new MarkLedgerError("validation", `Invalid inquiry_ref`);
    const customerOid = toCustomerOid(params.customerOid);
    const country = params.country ? params.country.trim().toUpperCase() : null;
    if (country !== null && !COUNTRY_RE.test(country)) throw new MarkLedgerError("validation", `Invalid ISO country code "${country}"`);
    if (params.vehicles.length < 1 || params.vehicles.length > MARK_SET_MAX) {
      throw new MarkLedgerError("validation", `vehicles count must be in 1..=${MARK_SET_MAX}, got ${params.vehicles.length}`);
    }

    const seenLots = new Set<string>();
    const deduped: Array<{ vehicle_key: string; lot_key: string }> = [];
    for (const item of params.vehicles) {
      if (!isMarkLotKey(item.lot_key)) throw new MarkLedgerError("validation", `Invalid 5-part lot_key`);
      const vk = item.vehicle_key ?? (item.vis && VIS_RE.test(item.vis.trim().toUpperCase()) ? `VIS:${item.vis.trim().toUpperCase()}` : `LOT:${item.lot_key}`);
      validateVehicleKey(vk);
      if (!seenLots.has(item.lot_key)) {
        seenLots.add(item.lot_key);
        deduped.push({ vehicle_key: vk, lot_key: item.lot_key });
      }
    }

    const input: Record<string, unknown> = {
      inquiry_ref: params.inquiryRef,
      customer_oid: customerOid,
      by: truncateBy40(params.by),
      order_at: formatRfc3339Utc(params.orderAt),
      vehicles: deduped,
    };
    if (country !== null) input.country = country;
    if (params.label) input.label = params.label;
    validateRequestInputNoP3(input);

    const reqId = params.reqId
      ? (() => {
          if (!STUDIO_REQUEST_ID_RE.test(params.reqId)) throw new MarkLedgerError("validation", `reqId must be 32 lowercase hex chars`);
          return params.reqId;
        })()
      : deriveHex32(`crm.mark_set|${canonicalizeJson(input)}`);

    const oid = `arch.request:${reqId}`;
    const requestOid = `crm.mark_set:${reqId}`;
    const expiresAt = formatRfc3339Utc(params.expiresAt ?? new Date(at.getTime() + 15 * 60_000));

    const state: Record<string, unknown> = {
      request_oid: requestOid,
      kind: "aaa.mark.set",
      from_vm: "crm",
      to_vm: "aaa",
      target_kind: "aaa.mark",
      input,
      expires_at: expiresAt,
      idem: reqId,
    };
    const proj = projectArchRequestView(oid, 1, state);
    return this.sealReqEntry(oid, { customer: customerOid }, proj, normActor, at);
  }

  proposeMarkClear(params: MarkClearProposalParams, actor: string, at: Date): SealedLedgerEntry {
    const normActor = normalizePrincipal(actor);
    if (!MARK_REF_RE.test(params.inquiryRef)) throw new MarkLedgerError("validation", `Invalid inquiry_ref`);
    const customerOid = toCustomerOid(params.customerOid);

    const input: Record<string, unknown> = {
      inquiry_ref: params.inquiryRef,
      customer_oid: customerOid,
      by: truncateBy40(params.by),
      order_at: formatRfc3339Utc(params.orderAt),
    };
    if (params.vehicleKeys && params.vehicleKeys.length > 0) {
      for (const vk of params.vehicleKeys) validateVehicleKey(vk);
      input.vehicle_keys = [...params.vehicleKeys];
    }
    validateRequestInputNoP3(input);

    const reqId = params.reqId
      ? (() => {
          if (!STUDIO_REQUEST_ID_RE.test(params.reqId)) throw new MarkLedgerError("validation", `reqId must be 32 lowercase hex chars`);
          return params.reqId;
        })()
      : deriveHex32(`crm.mark_clear|${canonicalizeJson(input)}`);

    const oid = `arch.request:${reqId}`;
    const requestOid = `crm.mark_clear:${reqId}`;
    const expiresAt = formatRfc3339Utc(params.expiresAt ?? new Date(at.getTime() + 15 * 60_000));

    const state: Record<string, unknown> = {
      request_oid: requestOid,
      kind: "aaa.mark.clear",
      from_vm: "crm",
      to_vm: "aaa",
      target_kind: "aaa.mark",
      input,
      expires_at: expiresAt,
      idem: reqId,
    };
    const proj = projectArchRequestView(oid, 1, state);
    return this.sealReqEntry(oid, { customer: customerOid }, proj, normActor, at);
  }

  private sealReqEntry(
    oid: string,
    refs: Record<string, unknown>,
    proj: { view: Record<string, unknown>; fingerprint: string; view_fingerprint: string },
    actor: string,
    at: Date,
  ): SealedLedgerEntry {
    const entryId = deriveHex32(`entry|${oid}|1`);
    const atMicros = Math.round(at.getTime() * 1000);
    const preimage: EntryHashPreimage = {
      schema_ver: 1,
      entry_id: entryId,
      ledger: "REQ",
      epoch: this.epoch,
      vm: "crm",
      oid,
      sync_rev: 1,
      op: "create",
      change: "submitted",
      method: "arch.Request.submit",
      cause: [],
      actor,
      lease_fencing: null,
      policy_set_version: null,
      refs,
      view: proj.view,
      fingerprint: proj.fingerprint,
      view_fingerprint: proj.view_fingerprint,
      at_micros: atMicros,
    };
    return {
      entry_id: entryId,
      ledger: "REQ",
      epoch: this.epoch,
      vm: "crm",
      oid,
      kind: "arch.request",
      sync_rev: 1,
      op: "create",
      change: "submitted",
      method: "arch.Request.submit",
      cause: [],
      actor,
      lease_fencing: null,
      policy_set_version: null,
      refs,
      view: proj.view,
      fingerprint: proj.fingerprint,
      view_fingerprint: proj.view_fingerprint,
      entry_hash: computeEntryHash(preimage),
      schema_ver: 1,
      at: formatRfc3339Utc(at),
      at_micros: atMicros,
    };
  }
}

export interface LedgerFabric {
  publishEnvelope(env: FabricEnvelope): Promise<void>;
  snapshotKvBucket(ledger: LedgerCode, keyPrefix?: string): Promise<FabricEnvelope[]>;
}

/** Deterministic in-memory JetStream + KV fabric for shadow testing and local verification. */
export class InMemoryLedgerFabric implements LedgerFabric {
  readonly streamLog: Array<{ subject: string; envelope: FabricEnvelope }> = [];
  private readonly buckets = new Map<string, Map<string, FabricEnvelope>>();

  async publishEnvelope(env: FabricEnvelope): Promise<void> {
    const subject = ledgerStreamSubject(env.ledger, env.kind, env.op);
    this.streamLog.push({ subject, envelope: structuredClone(env) });
    const bucketName = kvBucketName(env.ledger);
    let bucket = this.buckets.get(bucketName);
    if (!bucket) {
      bucket = new Map();
      this.buckets.set(bucketName, bucket);
    }
    const key = kvEntryKey(env.oid);
    if (env.op === "delete" || env.op === "tombstone") {
      bucket.delete(key);
      return;
    }
    const cur = bucket.get(key);
    if (!cur || cur.epoch !== env.epoch || env.sync_rev > cur.sync_rev) {
      bucket.set(key, structuredClone(env));
    }
  }

  async snapshotKvBucket(ledger: LedgerCode, keyPrefix?: string): Promise<FabricEnvelope[]> {
    const bucket = this.buckets.get(kvBucketName(ledger));
    if (!bucket) return [];
    const cleanPrefix = (keyPrefix ?? "").replace(/^\.+|\.+$/g, "");
    const prefix = cleanPrefix ? `${cleanPrefix}.` : "";
    return [...bucket.entries()]
      .filter(([k]) => !prefix || k.startsWith(prefix))
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([, env]) => structuredClone(env));
  }
}

export interface StudioCarMarkRow {
  mark_id: string | null;
  vehicle_key: string;
  vehicle_key_prev?: string;
  house: string;
  status: string;
  since?: string;
  until?: string;
  last_event_kind?: string;
  last_event_at?: string;
}

export interface StudioTrackEventRow {
  event_id: string;
  mark_oid: string;
  kind: string;
  at: string;
  house: string;
  payload: Record<string, unknown>;
}

export interface StudioMarkRequestRow {
  request_oid: string;
  kind: string;
  state: string;
  reason_code?: string;
  order_at: string;
}

export interface StudioMarksSnapshot {
  inquiry_ref: string;
  active_count: number;
  requested_count: number;
  cars: StudioCarMarkRow[];
  events: StudioTrackEventRow[];
  requests: StudioMarkRequestRow[];
}

export type ReplicaApplyOutcome =
  | { status: "applied" }
  | { status: "evicted" }
  | { status: "dropped_stale"; current_rev: number; incoming_rev: number }
  | { status: "epoch_reinitialized"; previous_epoch: string };

interface ReplicaRecord {
  oid: string;
  kind: string;
  ledger: LedgerCode;
  source_vm: VmCode;
  source_epoch: string;
  sync_rev: number;
  seq: number;
  view: Record<string, unknown>;
  view_fingerprint: string;
}

interface PendingCarRow {
  request_oid: string;
  vehicle_key: string;
  lot_key: string;
  order_ms: number;
}

interface ReplicatedMarkCar {
  mark_id: string;
  inquiry_ref: string;
  customer_oid: string;
  vehicle_key: string;
  vehicle_key_prev: string | null;
  lot_key: string;
  active: boolean;
  since: string | null;
  until: string | null;
  ended: string | null;
  last_event_kind: string | null;
  last_event_at: string | null;
  sync_rev: number;
}

/**
 * Zero-RPC CRM mark & track replica (`LED_MRK` + `LED_REQ`), verifying `view_fingerprint` on every envelope
 * and enforcing `(event_id, inquiry_ref)` idempotency and `Q-CRM-001` Q2-7 `requested` row protection.
 */
export class CrmMarkLedgerReplica {
  private readonly epochs = new Map<string, string>();
  private readonly byOid = new Map<string, ReplicaRecord>();
  private readonly requestsByOid = new Map<string, { inquiryRef: string; row: StudioMarkRequestRow; orderMs: number; sourceVm: VmCode; sourceEpoch: string }>();
  private readonly pendingCarsByInquiry = new Map<string, Array<PendingCarRow & { sourceVm: VmCode; sourceEpoch: string }>>();
  private readonly marksById = new Map<string, ReplicatedMarkCar>();
  private readonly seenEventDeliveries = new Set<string>();
  private readonly eventsByInquiry = new Map<string, StudioTrackEventRow[]>();

  getRecord(oid: string): ReplicaRecord | null {
    return this.byOid.get(oid) ?? null;
  }

  recordLocalSubmission(entry: SealedLedgerEntry): void {
    if (!entry.view) return;
    const view = entry.view;
    const requestOid = String(getNestedField(view, "request_oid") ?? "");
    const kind = String(getNestedField(view, "kind") ?? "");
    const input = (getNestedField(view, "input") as Record<string, unknown> | undefined) ?? {};
    const inquiryRef = String(input.inquiry_ref ?? "");
    const orderAtStr = String(input.order_at ?? entry.at);
    const parsedMs = Date.parse(orderAtStr);
    const orderMs = Number.isNaN(parsedMs) ? Math.floor(entry.at_micros / 1000) : parsedMs;

    for (const item of this.requestsByOid.values()) {
      if (item.inquiryRef === inquiryRef && item.row.state === "pending" && item.orderMs < orderMs) {
        item.row.state = "superseded";
        item.row.reason_code = "SUPERSEDED";
      }
    }
    const existingPending = this.pendingCarsByInquiry.get(inquiryRef);
    if (existingPending) {
      this.pendingCarsByInquiry.set(
        inquiryRef,
        existingPending.filter((p) => p.order_ms >= orderMs),
      );
    }

    this.requestsByOid.set(requestOid, {
      inquiryRef,
      row: { request_oid: requestOid, kind, state: "pending", order_at: orderAtStr },
      orderMs,
      sourceVm: entry.vm,
      sourceEpoch: entry.epoch,
    });

    if (kind === "aaa.mark.set" && Array.isArray(input.vehicles)) {
      const list = this.pendingCarsByInquiry.get(inquiryRef) ?? [];
      for (const v of input.vehicles as Array<Record<string, unknown>>) {
        const vk = typeof v.vehicle_key === "string" ? v.vehicle_key : "";
        const lk = typeof v.lot_key === "string" ? v.lot_key : "";
        if (vk && lk) list.push({ request_oid: requestOid, vehicle_key: vk, lot_key: lk, order_ms: orderMs, sourceVm: entry.vm, sourceEpoch: entry.epoch });
      }
      this.pendingCarsByInquiry.set(inquiryRef, list);
    }
  }

  /**
   * Non-mutating preflight check verifying `oid`, `view_fingerprint`, P3/schema invariants, and staleness BEFORE any
   * epoch purge, replica mutation, or PostgreSQL projection runs.
   */
  previewEnvelope(env: FabricEnvelope): {
    willMutate: boolean;
    prevEpoch: string | null;
    epochChanged: boolean;
    computedFp: string | null;
    staleOutcome?: ReplicaApplyOutcome;
  } {
    validateOid(env.oid);
    if (!/^[a-z0-9-]{4,40}$/.test(env.epoch)) {
      throw new MarkLedgerError("validation", "Invalid envelope epoch");
    }
    const epochKey = `${env.ledger}:${env.vm}`;
    const prevEpoch = this.epochs.get(epochKey) ?? null;
    const epochChanged = prevEpoch !== null && prevEpoch !== env.epoch;

    if (!epochChanged) {
      const cur = this.byOid.get(env.oid);
      if (cur && env.sync_rev <= cur.sync_rev) {
        return {
          willMutate: false,
          prevEpoch,
          epochChanged: false,
          computedFp: null,
          staleOutcome: { status: "dropped_stale", current_rev: cur.sync_rev, incoming_rev: env.sync_rev },
        };
      }
    }

    if (env.op === "delete" || env.op === "tombstone") {
      return { willMutate: true, prevEpoch, epochChanged, computedFp: null };
    }

    const view = env.view ?? {};
    const computedFp = computeViewFingerprint(env.oid, env.sync_rev, view);
    if (env.view_fingerprint !== null && env.view_fingerprint !== computedFp) {
      throw new MarkLedgerError(
        "fingerprint_mismatch",
        `view_fingerprint mismatch on ${env.kind}@${env.sync_rev}`,
      );
    }

    if (env.view) {
      validateRequestInputNoP3(view);
      if (env.kind === "aaa.mark") {
        const markId = String(getNestedField(view, "mark_id") ?? "");
        const origin = String(getNestedField(view, "origin") ?? "");
        const vehicleKey = String(getNestedField(view, "vehicle_key") ?? "");
        if (markId) {
          if (!/^crm[.]mark_set:[0-9a-f]{32}$/.test(origin)) {
            throw new MarkLedgerError("validation", "aaa.mark origin must be crm.mark_set:<32hex>");
          }
          validateVehicleKey(vehicleKey);
          const prevRaw = getNestedField(view, "vehicle_key_prev");
          if (typeof prevRaw === "string" && prevRaw) validateVehicleKey(prevRaw);
        }
      }
    }

    return { willMutate: true, prevEpoch, epochChanged, computedFp };
  }

  ingestEnvelope(env: FabricEnvelope): ReplicaApplyOutcome {
    const preview = this.previewEnvelope(env);
    if (!preview.willMutate && preview.staleOutcome) {
      return preview.staleOutcome;
    }

    const epochKey = `${env.ledger}:${env.vm}`;
    if (preview.epochChanged && preview.prevEpoch !== null) {
      for (const [oid, rec] of this.byOid) {
        if (rec.ledger === env.ledger && rec.source_vm === env.vm) this.byOid.delete(oid);
      }
      if (env.ledger === "MRK" && env.vm === "aaa") {
        this.marksById.clear();
        this.eventsByInquiry.clear();
        this.seenEventDeliveries.clear();
      } else if (env.ledger === "REQ") {
        for (const [reqOid, reqItem] of this.requestsByOid) {
          if (reqItem.sourceVm === env.vm && reqItem.sourceEpoch === preview.prevEpoch) this.requestsByOid.delete(reqOid);
        }
        for (const [inq, list] of this.pendingCarsByInquiry) {
          const kept = list.filter((p) => !(p.sourceVm === env.vm && p.sourceEpoch === preview.prevEpoch));
          if (kept.length) this.pendingCarsByInquiry.set(inq, kept);
          else this.pendingCarsByInquiry.delete(inq);
        }
      }
    }
    this.epochs.set(epochKey, env.epoch);

    if (env.op === "delete" || env.op === "tombstone") {
      this.byOid.delete(env.oid);
      return preview.epochChanged && preview.prevEpoch !== null
        ? { status: "epoch_reinitialized", previous_epoch: preview.prevEpoch }
        : { status: "evicted" };
    }

    const view = env.view ?? {};
    if (env.view) {
      if (env.kind === "arch.request") this.reconcileRequestView(view, env.vm, env.epoch);
      else if (env.kind === "aaa.mark") this.reconcileMarkView(env.sync_rev, view);
      else if (env.kind === "aaa.track_event") this.reconcileTrackEventView(view);
    }

    this.byOid.set(env.oid, {
      oid: env.oid,
      kind: env.kind,
      ledger: env.ledger,
      source_vm: env.vm,
      source_epoch: env.epoch,
      sync_rev: env.sync_rev,
      seq: env.seq,
      view,
      view_fingerprint: env.view_fingerprint ?? preview.computedFp!,
    });

    return preview.epochChanged && preview.prevEpoch !== null
      ? { status: "epoch_reinitialized", previous_epoch: preview.prevEpoch }
      : { status: "applied" };
  }

  /** Sync `LED_MRK` before `LED_REQ` so terminal decisions only clear pending rows after created `aaa.mark` rows link. */
  async syncFromFabric(fabric: LedgerFabric): Promise<number> {
    let applied = 0;
    for (const env of await fabric.snapshotKvBucket("MRK")) {
      const out = this.ingestEnvelope(env);
      if (out.status === "applied" || out.status === "epoch_reinitialized") applied += 1;
    }
    for (const env of await fabric.snapshotKvBucket("REQ")) {
      const out = this.ingestEnvelope(env);
      if (out.status === "applied" || out.status === "epoch_reinitialized") applied += 1;
    }
    return applied;
  }

  private reconcileRequestView(view: Record<string, unknown>, sourceVm: VmCode, sourceEpoch: string): void {
    const requestOid = String(getNestedField(view, "request_oid") ?? "");
    if (!requestOid) return;
    const kind = String(getNestedField(view, "kind") ?? "");
    const input = (getNestedField(view, "input") as Record<string, unknown> | undefined) ?? {};
    const inquiryRef = String(input.inquiry_ref ?? "");
    const orderAtStr = String(input.order_at ?? "");
    const parsedMs = Date.parse(orderAtStr);
    const orderMs = Number.isNaN(parsedMs) ? Date.now() : parsedMs;
    const decisionState = getNestedField(view, "decision.state");
    const reasonCode = getNestedField(view, "decision.reason_code");
    const finalState = typeof decisionState === "string" && decisionState ? decisionState : "pending";

    const row: StudioMarkRequestRow = {
      request_oid: requestOid,
      kind,
      state: finalState,
      ...(typeof reasonCode === "string" && reasonCode ? { reason_code: reasonCode } : {}),
      order_at: orderAtStr,
    };
    this.requestsByOid.set(requestOid, { inquiryRef, row, orderMs, sourceVm, sourceEpoch });

    if (finalState === "done" || finalState === "rejected" || finalState === "expired") {
      const pending = this.pendingCarsByInquiry.get(inquiryRef);
      if (pending) {
        this.pendingCarsByInquiry.set(
          inquiryRef,
          pending.filter((p) => p.request_oid !== requestOid),
        );
      }
    }
  }

  private reconcileMarkView(syncRev: number, view: Record<string, unknown>): void {
    const markId = String(getNestedField(view, "mark_id") ?? "");
    if (!markId) return;
    const cur = this.marksById.get(markId);
    if (cur && syncRev <= cur.sync_rev) return;

    const origin = String(getNestedField(view, "origin") ?? "");
    const inquiryRef = String(getNestedField(view, "inquiry_ref") ?? "");
    const customerOid = String(getNestedField(view, "customer_oid") ?? "");
    const vehicleKey = String(getNestedField(view, "vehicle_key") ?? "");
    validateVehicleKey(vehicleKey);
    const prevRaw = getNestedField(view, "vehicle_key_prev");
    const vehicleKeyPrev = typeof prevRaw === "string" && prevRaw ? prevRaw : null;
    if (vehicleKeyPrev !== null) validateVehicleKey(vehicleKeyPrev);
    const lotKey = String(getNestedField(view, "lot_key") ?? "");
    const active = Boolean(getNestedField(view, "active"));
    const since = typeof getNestedField(view, "since") === "string" ? String(getNestedField(view, "since")) : null;
    const until = typeof getNestedField(view, "until") === "string" ? String(getNestedField(view, "until")) : null;
    const ended = typeof getNestedField(view, "ended") === "string" ? String(getNestedField(view, "ended")) : null;
    const lastEventKind = typeof getNestedField(view, "track.kind") === "string" ? String(getNestedField(view, "track.kind")) : null;
    const lastEventAt = typeof getNestedField(view, "track.at") === "string" ? String(getNestedField(view, "track.at")) : null;

    // Q-CRM-001 Q2-7: an inactive mark from an older origin MUST NOT clear a newer pending `requested` row.
    const pending = this.pendingCarsByInquiry.get(inquiryRef);
    if (pending) {
      this.pendingCarsByInquiry.set(
        inquiryRef,
        pending.filter((p) => {
          const sameCar = p.lot_key === lotKey || p.vehicle_key === vehicleKey || (vehicleKeyPrev !== null && vehicleKeyPrev === p.vehicle_key);
          if (!sameCar) return true;
          return !(active || p.request_oid === origin);
        }),
      );
    }

    this.marksById.set(markId, {
      mark_id: markId,
      inquiry_ref: inquiryRef,
      customer_oid: customerOid,
      vehicle_key: vehicleKey,
      vehicle_key_prev: vehicleKeyPrev,
      lot_key: lotKey,
      active,
      since,
      until,
      ended,
      last_event_kind: lastEventKind,
      last_event_at: lastEventAt,
      sync_rev: syncRev,
    });
  }

  private reconcileTrackEventView(view: Record<string, unknown>): void {
    const eventId = String(getNestedField(view, "event_id") ?? "");
    const inquiryRef = String(getNestedField(view, "track.inquiry_ref") ?? "");
    if (!eventId || !inquiryRef) return;
    const dedupKey = `${eventId}\u0000${inquiryRef}`;
    if (this.seenEventDeliveries.has(dedupKey)) return;
    this.seenEventDeliveries.add(dedupKey);

    const markOid = String(getNestedField(view, "mark_oid") ?? "");
    const kind = String(getNestedField(view, "track.kind") ?? "");
    const at = String(getNestedField(view, "track.at") ?? "");
    const lotKey = String(getNestedField(view, "track.lot_key") ?? "");
    const rawPayload = getNestedField(view, "track.payload");
    const payload = typeof rawPayload === "object" && rawPayload !== null && !Array.isArray(rawPayload) ? (rawPayload as Record<string, unknown>) : {};

    if (kind === "EXPIRED" && markOid.startsWith("aaa.mark:")) {
      const mid = markOid.slice("aaa.mark:".length);
      const car = this.marksById.get(mid);
      if (car && car.active) {
        car.active = false;
        car.ended = "expired";
        car.until = at;
      }
    }

    const list = this.eventsByInquiry.get(inquiryRef) ?? [];
    list.push({ event_id: eventId, mark_oid: markOid, kind, at, house: houseDisplayName(lotKey), payload });
    this.eventsByInquiry.set(inquiryRef, list);
  }

  buildStudioMarksSnapshot(inquiryRef: string): StudioMarksSnapshot {
    const pendingRows = this.pendingCarsByInquiry.get(inquiryRef) ?? [];
    const pendingVks = new Set(pendingRows.map((p) => p.vehicle_key));
    const pendingLots = new Set(pendingRows.map((p) => p.lot_key));

    const cars: StudioCarMarkRow[] = pendingRows.map((p) => ({
      mark_id: null,
      vehicle_key: p.vehicle_key,
      house: houseDisplayName(p.lot_key),
      status: "requested",
    }));

    const repMarks = [...this.marksById.values()]
      .filter((m) => m.inquiry_ref === inquiryRef)
      .sort((a, b) => Number(b.active) - Number(a.active) || (a.mark_id < b.mark_id ? -1 : a.mark_id > b.mark_id ? 1 : 0));

    for (const m of repMarks) {
      if (!m.active && (pendingVks.has(m.vehicle_key) || pendingLots.has(m.lot_key))) continue;
      cars.push({
        mark_id: m.mark_id,
        vehicle_key: m.vehicle_key,
        ...(m.vehicle_key_prev ? { vehicle_key_prev: m.vehicle_key_prev } : {}),
        house: houseDisplayName(m.lot_key),
        status: m.active ? "active" : m.ended ?? "unmarked",
        ...(m.since ? { since: m.since } : {}),
        ...(m.until ? { until: m.until } : {}),
        ...(m.last_event_kind ? { last_event_kind: m.last_event_kind } : {}),
        ...(m.last_event_at ? { last_event_at: m.last_event_at } : {}),
      });
    }

    const activeCount = cars.filter((c) => c.status === "active").length;
    const requestedCount = cars.filter((c) => c.status === "requested").length;

    const events = [...(this.eventsByInquiry.get(inquiryRef) ?? [])]
      .sort((a, b) => (b.at < a.at ? -1 : b.at > a.at ? 1 : b.event_id < a.event_id ? -1 : b.event_id > a.event_id ? 1 : 0))
      .slice(0, STUDIO_MARK_EVENTS_LIMIT);

    const requests = [...this.requestsByOid.values()]
      .filter((x) => x.inquiryRef === inquiryRef)
      .sort((a, b) => b.orderMs - a.orderMs)
      .slice(0, STUDIO_MARK_REQUESTS_LIMIT)
      .map((x) => ({ ...x.row }));

    return {
      inquiry_ref: inquiryRef,
      active_count: activeCount,
      requested_count: requestedCount,
      cars: cars.slice(0, STUDIO_MARK_CARS_LIMIT),
      events,
      requests,
    };
  }

  /**
   * Build customer-outbound safe track events for `inquiryRef` (`D-045` Q2-5).
   * Strips internal P2 pricing (`hammer_manwon`, `hammer_krw`) and internal `lot_key` / `mark_oid`.
   */
  buildCustomerOutboundEvents(inquiryRef: string): Array<{
    event_id: string;
    kind: string;
    at: string;
    house: string;
    payload: Record<string, unknown>;
  }> {
    return [...(this.eventsByInquiry.get(inquiryRef) ?? [])]
      .sort((a, b) => (b.at < a.at ? -1 : b.at > a.at ? 1 : b.event_id < a.event_id ? -1 : b.event_id > a.event_id ? 1 : 0))
      .slice(0, STUDIO_MARK_EVENTS_LIMIT)
      .map((e) => ({
        event_id: e.event_id,
        kind: e.kind,
        at: e.at,
        house: e.house,
        payload: sanitizeTrackPayloadForCustomerOutbound(e.payload) as Record<string, unknown>,
      }));
  }
}

function parseTrackPayloadToData(payload: Record<string, unknown>): TrackEventData {
  const lotRaw = typeof payload.lot === "object" && payload.lot !== null && !Array.isArray(payload.lot) ? (payload.lot as Record<string, unknown>) : null;
  const siteStr = lotRaw && typeof lotRaw.site === "string" ? lotRaw.site : null;
  const site: PhotoSite | null = siteStr === "kcar" || siteStr === "glovis" || siteStr === "kolon" ? siteStr : null;
  const priceRaw = typeof payload.price === "object" && payload.price !== null ? (payload.price as Record<string, unknown>) : null;
  const resRaw = typeof payload.result === "object" && payload.result !== null ? (payload.result as Record<string, unknown>) : null;
  const expRaw = typeof payload.expired === "object" && payload.expired !== null ? (payload.expired as Record<string, unknown>) : null;

  return {
    lot: lotRaw
      ? {
          date: String(lotRaw.date ?? ""),
          site,
          venue: String(lotRaw.venue ?? ""),
          lane: String(lotRaw.lane ?? ""),
          no: String(lotRaw.no ?? ""),
          maker: String(lotRaw.maker ?? ""),
          name: String(lotRaw.name ?? ""),
          year: typeof lotRaw.year === "number" ? lotRaw.year : null,
          km: typeof lotRaw.km === "number" ? lotRaw.km : null,
          start_manwon: typeof lotRaw.start_manwon === "number" ? lotRaw.start_manwon : null,
        }
      : null,
    history: typeof payload.history === "string" ? payload.history : null,
    price: priceRaw && typeof priceRaw.old_manwon === "number" && typeof priceRaw.new_manwon === "number"
      ? { old_manwon: priceRaw.old_manwon, new_manwon: priceRaw.new_manwon }
      : null,
    result: resRaw && typeof resRaw.status === "string"
      ? {
          status: resRaw.status,
          hammer_manwon: typeof resRaw.hammer_manwon === "number" ? resRaw.hammer_manwon : null,
          reason: typeof resRaw.reason === "string" ? resRaw.reason : null,
        }
      : null,
    other: typeof payload.other === "string" ? payload.other : null,
    expired: expRaw && typeof expRaw.days === "number" && typeof expRaw.last_date === "string"
      ? { days: expRaw.days, last_date: expRaw.last_date }
      : null,
  };
}

export interface CrmMarkLedgerAdapterOptions {
  epoch: string;
  transport?: MarkTransportMode;
  fabric?: LedgerFabric | null;
  /** When true, also appends sealed REQ entries to PostgreSQL `arch.ledger_entry` (`001_arch_core.sql`). */
  useArchPgOutbox?: boolean;
  now?: () => Date;
  log?: (line: string) => void;
}

/**
 * Full CRM domain adapter coordinating `CrmMarkLedgerClient`, `CrmMarkLedgerReplica`, `029_marks_ledger` PostgreSQL
 * columns (`crm_mark_requests`, `crm_marks`, `crm_track_events`), and optional `arch.ledger_entry` PG outbox + fabric.
 */
export class CrmMarkLedgerAdapter {
  readonly client: CrmMarkLedgerClient;
  readonly replica = new CrmMarkLedgerReplica();
  readonly transport: MarkTransportMode;
  quarantinedCount = 0;
  private readonly fabric: LedgerFabric | null;
  private readonly useArchPgOutbox: boolean;
  private readonly now: () => Date;
  private readonly log: (line: string) => void;
  private localSeq = 0;

  constructor(
    readonly db: Db,
    opts: CrmMarkLedgerAdapterOptions,
  ) {
    this.now = opts.now ?? (() => new Date());
    this.log = opts.log ?? (() => undefined);
    this.client = new CrmMarkLedgerClient(opts.epoch);
    this.transport = opts.transport ?? resolveMarkTransportModeFromEnv(process.env.CRM_MARK_TRANSPORT, this.log);
    this.fabric = opts.fabric ?? null;
    this.useArchPgOutbox = opts.useArchPgOutbox ?? false;
    if (this.transport === "ledger" && !this.fabric && !this.useArchPgOutbox) {
      throw new MarkLedgerError("validation", "CRM_MARK_TRANSPORT=ledger requires either a LedgerFabric or useArchPgOutbox=true");
    }
  }

  /** Record & publish a `set` or `clear` request onto `REQ` (`crm_mark_requests` + `crm_marks` + `arch.ledger_entry` / fabric). */
  async submitRequest(p: {
    requestId: string;
    kind: Exclude<MarkRequestKind, "list">;
    source: MarkRequestSource;
    inquiryId: string;
    customerId: string;
    country: string | null;
    vehicles: ReadonlyArray<{ lot_key: string; vis: string | null }>;
    by: string;
    orderAt: Date;
    at?: Date;
  }): Promise<{ entry: SealedLedgerEntry; envelope: FabricEnvelope }> {
    const at = p.at ?? this.now();
    const entry =
      p.kind === "set"
        ? this.client.proposeMarkSet(
            {
              reqId: p.requestId,
              inquiryRef: p.inquiryId,
              customerOid: toCustomerOid(p.customerId),
              country: p.country,
              by: p.by,
              orderAt: p.orderAt,
              vehicles: p.vehicles,
            },
            p.by,
            at,
          )
        : this.client.proposeMarkClear(
            {
              reqId: p.requestId,
              inquiryRef: p.inquiryId,
              customerOid: toCustomerOid(p.customerId),
              by: p.by,
              orderAt: p.orderAt,
            },
            p.by,
            at,
          );

    const requestOid = String(entry.view?.request_oid ?? `crm.mark_${p.kind}:${p.requestId}`);
    let seq = ++this.localSeq;

    // In `'dual'` mode, MQ owns the primary PG tables (`crm_mark_requests`, `crm_marks`, `crm_track_events`);
    // shadow execution records into in-memory `this.replica` (and optional `arch.ledger_entry` outbox) only.
    if (this.transport === "ledger") {
      if (this.useArchPgOutbox) {
        // Durable PG outbox path: commit `crm_mark_requests.sent_at` and `arch.ledger_entry` atomically in one transaction.
        await this.db.transaction(async (tx) => {
          seq = await this.appendArchOutboxEntry(tx, entry);
          await this.markRequestSentLedger(tx, p, requestOid, at);
        });
        this.replica.recordLocalSubmission(entry);
        const envelope = toFabricEnvelope(entry, seq);
        if (this.fabric) {
          try {
            await this.relayOutboxToFabric();
          } catch (err) {
            this.log(`crm-mark-ledger outbox-relay-warn error=${(err as Error).name || "Error"}`);
          }
        }
        return { entry, envelope };
      }

      // Direct fabric path (`useArchPgOutbox === false`): publish to `this.fabric` BEFORE setting `sent_at` so a failed
      // publish leaves `sent_at IS NULL` and `MarkFlow.resend()` (`marks.unsent()`) retries cleanly.
      const envelope = toFabricEnvelope(entry, seq);
      await this.fabric!.publishEnvelope(envelope);
      await this.db.transaction(async (tx) => {
        await this.markRequestSentLedger(tx, p, requestOid, at);
      });
      this.replica.recordLocalSubmission(entry);
      return { entry, envelope };
    }

    if (this.transport === "dual" && this.useArchPgOutbox) {
      await this.db.transaction(async (tx) => {
        seq = await this.appendArchOutboxEntry(tx, entry);
      });
    }

    this.replica.recordLocalSubmission(entry);
    const envelope = toFabricEnvelope(entry, seq);
    if (this.fabric) {
      if (this.useArchPgOutbox) {
        await this.relayOutboxToFabric();
      } else {
        await this.fabric.publishEnvelope(envelope);
      }
    }
    return { entry, envelope };
  }

  private async markRequestSentLedger(
    tx: Queryable,
    p: { requestId: string; kind: Exclude<MarkRequestKind, "list">; inquiryId: string; vehicles: ReadonlyArray<{ lot_key: string; vis: string | null }> },
    requestOid: string,
    at: Date,
  ): Promise<void> {
    await tx.query(
      `UPDATE crm_mark_requests
          SET request_oid = $2,
              transport = 'ledger',
              decision_state = coalesce(decision_state, 'pending'),
              sent_at = coalesce(sent_at, $3::timestamptz),
              send_error = NULL
        WHERE request_id = $1`,
      [p.requestId, requestOid, at.toISOString()],
    );

    if (p.kind === "set") {
      for (const v of p.vehicles) {
        const visUp = v.vis ? v.vis.trim().toUpperCase() : null;
        const vk = visUp && VIS_RE.test(visUp) ? `VIS:${visUp}` : `LOT:${v.lot_key}`;
        await tx.query(
          `UPDATE crm_marks SET vehicle_key = coalesce(vehicle_key, $3) WHERE inquiry_id = $1 AND lot_key = $2`,
          [p.inquiryId, v.lot_key, vk],
        );
      }
    }
  }

  /** Relay unpublished `arch.ledger_entry` rows from CRM's PG outbox to `LedgerFabric` in strict `seq` order. */
  async relayOutboxToFabric(limit = 100): Promise<number> {
    if (!this.fabric || !this.useArchPgOutbox) return 0;
    const { rows } = await this.db.query<{
      seq: string;
      entry_id: string;
      ledger: LedgerCode;
      epoch: string;
      vm: VmCode;
      oid: string;
      kind: string;
      sync_rev: number;
      op: LedgerOp;
      change: string;
      view: Record<string, unknown> | null;
      view_fingerprint: string | null;
      entry_hash: string;
      at_micros: string;
    }>(
      `SELECT seq::text AS seq, entry_id::text AS entry_id, ledger::text AS ledger, epoch::text AS epoch,
              vm::text AS vm, oid::text AS oid, kind, sync_rev::int AS sync_rev, op::text AS op, change,
              view, view_fingerprint::text AS view_fingerprint, entry_hash::text AS entry_hash,
              (extract(epoch FROM at) * 1000000)::bigint::text AS at_micros
         FROM arch.ledger_entry
        WHERE published_at IS NULL
        ORDER BY seq ASC
        LIMIT $1`,
      [limit],
    );
    let relayed = 0;
    for (const r of rows) {
      const env: FabricEnvelope = {
        entry_id: r.entry_id,
        ledger: r.ledger,
        seq: Number(r.seq),
        epoch: r.epoch,
        vm: r.vm,
        oid: r.oid,
        kind: r.kind,
        sync_rev: Number(r.sync_rev),
        op: r.op,
        change: r.change,
        view: r.view,
        view_fingerprint: r.view_fingerprint,
        entry_hash: r.entry_hash,
        at_micros: Number(r.at_micros),
      };
      try {
        await this.fabric.publishEnvelope(env);
        await this.db.query("UPDATE arch.ledger_entry SET published_at = now(), last_error = NULL WHERE entry_id = $1::text::arch.hex32", [env.entry_id]);
        relayed += 1;
      } catch (err) {
        const msg = (err instanceof Error ? err.name : "Error").slice(0, 80);
        await this.db.query(
          "UPDATE arch.ledger_entry SET publish_attempts = publish_attempts + 1, last_error = $2 WHERE entry_id = $1::text::arch.hex32",
          [env.entry_id, msg],
        );
        throw err;
      }
    }
    return relayed;
  }

  /**
   * Apply an incoming `LED_MRK` or `LED_REQ` envelope.
   * - `'dual'` mode: updates ONLY `this.replica` (zero mutation to MQ-owned primary PG tables).
   * - `'ledger'` mode: validates via `previewEnvelope`, commits `029_marks_ledger` PG projection FIRST, and ONLY then
   *   commits `this.replica.ingestEnvelope(env)` so transient PG errors never advance `byOid.sync_rev` or `seenEventDeliveries`.
   */
  async applyEnvelopeToDb(env: FabricEnvelope, receivedAt = this.now().toISOString()): Promise<ReplicaApplyOutcome> {
    const preview = this.replica.previewEnvelope(env);
    if (!preview.willMutate && preview.staleOutcome) return preview.staleOutcome;

    if (this.transport === "ledger" && env.view && env.op !== "delete" && env.op !== "tombstone") {
      if (env.kind === "arch.request") {
        await this.persistRequestDecision(env.view, receivedAt);
      } else if (env.kind === "aaa.mark") {
        await this.persistMarkProjection(env.sync_rev, env.view, receivedAt);
      } else if (env.kind === "aaa.track_event") {
        await this.persistTrackEventProjection(env.entry_id, env.view, receivedAt);
      }
    }

    return this.replica.ingestEnvelope(env);
  }

  /** Sync all current `LED_MRK` + `LED_REQ` KV envelopes into CRM replica (and PG in `'ledger'` mode; `0` RPCs to AAA). */
  async syncFromFabric(receivedAt = this.now().toISOString()): Promise<number> {
    if (!this.fabric) return 0;
    if (this.useArchPgOutbox) {
      await this.relayOutboxToFabric();
    }
    let applied = 0;
    let firstTransientError: unknown = null;
    for (const ledger of ["MRK", "REQ"] as const) {
      for (const env of await this.fabric.snapshotKvBucket(ledger)) {
        try {
          const out = await this.applyEnvelopeToDb(env, receivedAt);
          if (out.status === "applied" || out.status === "epoch_reinitialized") applied += 1;
        } catch (err) {
          if (err instanceof MarkLedgerError) {
            this.quarantinedCount += 1;
            this.log(`crm-mark-ledger quarantine ledger=${ledger} kind=${env.kind} rev=${env.sync_rev} code=${err.code}`);
            continue;
          }
          const errName = (err as Error).name || "Error";
          this.log(`crm-mark-ledger sync-db-error ledger=${ledger} kind=${env.kind} rev=${env.sync_rev} error=${errName}`);
          if (firstTransientError === null) firstTransientError = err;
        }
      }
    }
    if (firstTransientError !== null) throw firstTransientError;
    return applied;
  }

  private async persistRequestDecision(view: Record<string, unknown>, receivedAt: string): Promise<void> {
    const requestOid = String(getNestedField(view, "request_oid") ?? "");
    const decState = getNestedField(view, "decision.state");
    const reasonCode = getNestedField(view, "decision.reason_code");
    if (!requestOid || typeof decState !== "string") return;

    const reason = typeof reasonCode === "string" ? reasonCode.slice(0, 80) : null;
    const validStates = new Set<MarkDecisionState>(["pending", "accepted", "done", "rejected", "expired", "superseded"]);
    const state: MarkDecisionState =
      reason === "SUPERSEDED"
        ? "superseded"
        : validStates.has(decState as MarkDecisionState)
          ? (decState as MarkDecisionState)
          : "pending";
    const reqId = requestOid.includes(":") ? requestOid.split(":")[1]! : "";
    const isTerminal = state === "done" || state === "rejected" || state === "expired" || state === "superseded";
    const legacyErrToken = state === "rejected" && reason === "bad-ref" ? "bad-ref" : null;

    await this.db.transaction(async (tx) => {
      await tx.query(
        `UPDATE crm_mark_requests
            SET decision_state = $2,
                decision_reason = $3,
                answered_at = CASE WHEN $4 THEN coalesce(answered_at, $5::timestamptz) ELSE answered_at END,
                error = CASE WHEN $6::text IS NOT NULL THEN $6 ELSE error END
          WHERE request_oid = $1 OR request_id = $7`,
        [requestOid, state, reason, isTerminal, receivedAt, legacyErrToken, reqId],
      );

      // Lots still holding this `request_id` (not overwritten by a newer request) leave `'requested'` on terminal failure/supersession/expiry.
      if ((state === "rejected" || state === "superseded" || state === "expired") && reqId) {
        await tx.query(
          `UPDATE crm_marks SET status = 'refused', updated_at = $2
            WHERE request_id = $1 AND status = 'requested' AND NOT active`,
          [reqId, receivedAt],
        );
      } else if (state === "done" && reason === "NOTHING_MARKED" && reqId) {
        await tx.query(
          `UPDATE crm_marks SET status = 'unknown_lot', updated_at = $2
            WHERE request_id = $1 AND status = 'requested' AND NOT active`,
          [reqId, receivedAt],
        );
      }
    });
  }

  private async persistMarkProjection(syncRev: number, view: Record<string, unknown>, receivedAt: string): Promise<void> {
    const markId = String(getNestedField(view, "mark_id") ?? "");
    const inquiryRef = String(getNestedField(view, "inquiry_ref") ?? "");
    const lotKey = String(getNestedField(view, "lot_key") ?? "");
    const customerOid = String(getNestedField(view, "customer_oid") ?? "");
    const origin = String(getNestedField(view, "origin") ?? "");
    const vehicleKey = String(getNestedField(view, "vehicle_key") ?? "");
    if (!markId || !inquiryRef || !lotKey || !vehicleKey) return;

    const markOid = `aaa.mark:${markId}`;
    const rawCustomerId = customerOid.startsWith("crm.customer:") ? customerOid.slice("crm.customer:".length) : customerOid;
    const vis = vehicleKey.startsWith("VIS:") ? vehicleKey.slice(4) : null;
    const prevRaw = getNestedField(view, "vehicle_key_prev");
    const vehicleKeyPrev = typeof prevRaw === "string" && prevRaw ? prevRaw : null;
    const active = Boolean(getNestedField(view, "active"));
    const since = typeof getNestedField(view, "since") === "string" ? String(getNestedField(view, "since")) : null;
    const until = typeof getNestedField(view, "until") === "string" ? String(getNestedField(view, "until")) : null;
    const endedRaw = getNestedField(view, "ended");
    const ended: MarkEnded | null = endedRaw === "cleared" || endedRaw === "expired" || endedRaw === "unmarked" ? endedRaw : null;
    const status: MarkRowStatus = active ? "marked" : ended === "unmarked" ? "unmarked" : "marked";
    const originMatch = /^crm[.]mark_set:([0-9a-f]{32})$/.exec(origin);
    if (!originMatch) {
      throw new MarkLedgerError("validation", "aaa.mark origin must be crm.mark_set:<32hex>");
    }
    const reqId = originMatch[1]!;

    await this.db.transaction(async (tx) => {
      const reqMeta = await tx.query<{ source: string; customer_id: string }>(
        "SELECT source, customer_id FROM crm_mark_requests WHERE request_id = $1 LIMIT 1",
        [reqId],
      );
      const source: MarkSource = reqMeta.rows[0]?.source === "dispatch" ? "dispatch" : "screen";
      const customerId = rawCustomerId || reqMeta.rows[0]?.customer_id || "unknown";

      if (reqMeta.rows.length === 0) {
        const stubAt = since ?? receivedAt;
        await tx.query(
          `INSERT INTO crm_mark_requests (
              request_id, kind, source, inquiry_id, customer_id, vehicles, requested_by,
              created_at, sent_at, answered_at, request_oid, transport, decision_state
           ) VALUES ($1, 'set', 'screen', $2, $3, $4::jsonb, 'ledger-sync', $5::timestamptz, $5::timestamptz, $6::timestamptz, $7, 'ledger', 'done')
           ON CONFLICT (request_id) DO NOTHING`,
          [reqId, inquiryRef, customerId, JSON.stringify([{ lot_key: lotKey, vis }]), stubAt, receivedAt, origin],
        );
      }

      // Q-CRM-001 Q2-7 & re-mark across distinct `aaa.mark` aggregates:
      // 1) An older inactive mark (`NOT EXCLUDED.active`) from a different `request_id` MUST NOT overwrite a newer
      //    pending `requested` row (including its `mark_oid`, `vehicle_key`, or `ledger_sync_rev`).
      // 2) `ledger_sync_rev` monotonicity applies ONLY within the SAME `mark_oid`; a newly minted `MK-<id>` at `sync_rev = 1`
      //    (e.g. re-mark after clear/expiry) is allowed to replace an older inactive `mark_oid` at `sync_rev >= 2`.
      const q27KeepPending = "NOT EXCLUDED.active AND crm_marks.status = 'requested' AND NOT crm_marks.active AND crm_marks.request_id <> EXCLUDED.request_id";
      await tx.query(
        `INSERT INTO crm_marks (
            inquiry_id, lot_key, customer_id, vis, status, active, source, request_id,
            since, until, ended, created_at, updated_at, mark_oid, vehicle_key, vehicle_key_prev, ledger_sync_rev
         ) VALUES ($1, $2, $3, $4, $5, $6, $16, $7, $8, $9, $10, coalesce($8::timestamptz, $11::timestamptz), $11, $12, $13, $14, $15)
         ON CONFLICT (inquiry_id, lot_key) DO UPDATE SET
            vis = coalesce(EXCLUDED.vis, crm_marks.vis),
            status = CASE WHEN ${q27KeepPending} THEN crm_marks.status ELSE EXCLUDED.status END,
            active = CASE WHEN ${q27KeepPending} THEN crm_marks.active ELSE EXCLUDED.active END,
            request_id = CASE WHEN ${q27KeepPending} THEN crm_marks.request_id ELSE EXCLUDED.request_id END,
            since = CASE WHEN ${q27KeepPending} THEN crm_marks.since ELSE coalesce(EXCLUDED.since, crm_marks.since) END,
            until = CASE
              WHEN EXCLUDED.active THEN NULL
              WHEN ${q27KeepPending} THEN crm_marks.until
              ELSE EXCLUDED.until
            END,
            ended = CASE
              WHEN EXCLUDED.active THEN NULL
              WHEN ${q27KeepPending} THEN crm_marks.ended
              ELSE EXCLUDED.ended
            END,
            mark_oid = CASE WHEN ${q27KeepPending} THEN crm_marks.mark_oid ELSE EXCLUDED.mark_oid END,
            vehicle_key = CASE WHEN ${q27KeepPending} THEN crm_marks.vehicle_key ELSE EXCLUDED.vehicle_key END,
            vehicle_key_prev = CASE WHEN ${q27KeepPending} THEN crm_marks.vehicle_key_prev ELSE coalesce(EXCLUDED.vehicle_key_prev, crm_marks.vehicle_key_prev) END,
            ledger_sync_rev = CASE WHEN ${q27KeepPending} THEN crm_marks.ledger_sync_rev ELSE EXCLUDED.ledger_sync_rev END,
            updated_at = CASE WHEN ${q27KeepPending} THEN crm_marks.updated_at ELSE EXCLUDED.updated_at END
          WHERE
            (crm_marks.mark_oid IS NULL AND NOT (${q27KeepPending}))
            OR (crm_marks.mark_oid = EXCLUDED.mark_oid AND (crm_marks.ledger_sync_rev IS NULL OR EXCLUDED.ledger_sync_rev > crm_marks.ledger_sync_rev))
            OR (crm_marks.mark_oid <> EXCLUDED.mark_oid AND (EXCLUDED.active OR crm_marks.request_id = EXCLUDED.request_id))`,
        [inquiryRef, lotKey, customerId, vis, status, active, reqId, since, until, ended, receivedAt, markOid, vehicleKey, vehicleKeyPrev, syncRev, source],
      );
    });
  }

  private async persistTrackEventProjection(entryId: string, view: Record<string, unknown>, receivedAt: string): Promise<void> {
    const eventId = String(getNestedField(view, "event_id") ?? "");
    const markOid = String(getNestedField(view, "mark_oid") ?? "");
    const inquiryRef = String(getNestedField(view, "track.inquiry_ref") ?? "");
    const kindStr = String(getNestedField(view, "track.kind") ?? "");
    const at = String(getNestedField(view, "track.at") ?? "");
    const lotKeyRaw = getNestedField(view, "track.lot_key");
    const lotKey = typeof lotKeyRaw === "string" && lotKeyRaw ? lotKeyRaw : null;
    if (!eventId || !markOid || !inquiryRef || !(TRACK_KINDS as readonly string[]).includes(kindStr)) return;
    const kind = kindStr as TrackKind;
    const rawPayload = getNestedField(view, "track.payload");
    const payload = typeof rawPayload === "object" && rawPayload !== null && !Array.isArray(rawPayload) ? (rawPayload as Record<string, unknown>) : {};
    const data = parseTrackPayloadToData(payload);

    await this.db.transaction(async (tx) => {
      const markRow = await tx.query<{ customer_id: string; vis: string | null }>(
        "SELECT customer_id, vis FROM crm_marks WHERE inquiry_id = $1 AND mark_oid = $2 LIMIT 1",
        [inquiryRef, markOid],
      );
      let customerId = markRow.rows[0]?.customer_id ?? "";
      if (!customerId) {
        const reqRow = await tx.query<{ customer_id: string }>(
          "SELECT customer_id FROM crm_mark_requests WHERE inquiry_id = $1 ORDER BY created_at DESC LIMIT 1",
          [inquiryRef],
        );
        customerId = reqRow.rows[0]?.customer_id ?? "unknown";
      }
      const vis = (typeof payload.vis === "string" && VIS_RE.test(payload.vis) ? payload.vis : null) ?? markRow.rows[0]?.vis ?? null;

      const ins = await tx.query<{ id: string }>(
        `INSERT INTO crm_track_events (
            inquiry_id, customer_id, mark_id, kind, at, lot_key, vis, data, request_id, received_at, event_id, mark_oid
         ) VALUES ($1, $2, NULL, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11)
         ON CONFLICT (event_id, inquiry_id) WHERE event_id IS NOT NULL DO NOTHING
         RETURNING id::text AS id`,
        [inquiryRef, customerId, kind, at, lotKey, vis, JSON.stringify(data), entryId, receivedAt, eventId, markOid],
      );

      if (ins.rows.length > 0 && kind === "EXPIRED") {
        await tx.query(
          `UPDATE crm_marks SET active = false, until = $3, ended = 'expired', updated_at = $4
            WHERE inquiry_id = $1 AND mark_oid = $2 AND active`,
          [inquiryRef, markOid, at, receivedAt],
        );
      }
    });
  }

  private async appendArchOutboxEntry(tx: Queryable, entry: SealedLedgerEntry): Promise<number> {
    await tx.query(
      `INSERT INTO arch.aggregate_rev (oid, ledger, sync_rev)
       VALUES ($1::text::arch.oid, $2::text::arch.ledger_code, $3)
       ON CONFLICT (oid) DO UPDATE SET sync_rev = EXCLUDED.sync_rev, updated_at = now()
       WHERE arch.aggregate_rev.sync_rev < EXCLUDED.sync_rev`,
      [entry.oid, entry.ledger, entry.sync_rev],
    );
    const { rows } = await tx.query<{ seq: string }>(
      `INSERT INTO arch.ledger_entry (
          entry_id, ledger, epoch, vm, oid, sync_rev, op, change, method,
          cause, actor, lease_fencing, policy_set_version, refs, view,
          fingerprint, view_fingerprint, entry_hash, schema_ver, at
       ) VALUES (
          $1::text::arch.hex32, $2::text::arch.ledger_code, $3::text::arch.epoch, $4::text::arch.vm_code,
          $5::text::arch.oid, $6, $7::text::arch.ledger_op, $8, $9::text::arch.method_name,
          $10::text[], $11::text::arch.principal_ref, $12, $13, $14::jsonb, $15::jsonb,
          $16::text::arch.sha256, $17::text::arch.sha256, $18::text::arch.sha256, $19, $20::timestamptz
       ) ON CONFLICT DO NOTHING
       RETURNING seq::text AS seq`,
      [
        entry.entry_id,
        entry.ledger,
        entry.epoch,
        entry.vm,
        entry.oid,
        entry.sync_rev,
        entry.op,
        entry.change,
        entry.method,
        entry.cause,
        entry.actor,
        entry.lease_fencing,
        entry.policy_set_version,
        JSON.stringify(entry.refs),
        entry.view ? JSON.stringify(entry.view) : null,
        entry.fingerprint,
        entry.view_fingerprint,
        entry.entry_hash,
        entry.schema_ver,
        entry.at,
      ],
    );
    if (rows[0]?.seq) return Number(rows[0].seq);
    const existing = await tx.query<{ seq: string }>(
      "SELECT seq::text AS seq FROM arch.ledger_entry WHERE entry_id = $1::text::arch.hex32 LIMIT 1",
      [entry.entry_id],
    );
    return Number(existing.rows[0]?.seq ?? 1);
  }
}
