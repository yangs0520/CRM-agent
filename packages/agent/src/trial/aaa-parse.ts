/**
 * AUTO AUCTION ANALYSIS encoder outputs for the trial console (시험 콘솔) — parsing and mapping.
 * Pure (no file system), so the trial web page runs the same code in the browser.
 *
 *   dashboard_<D>.json               listing, prices, result, estimate, C codes, 12-hex node ids (required)
 *   lot_norm_<D>_<cb>.jsonl.gz       lot400 (T ⊕ N ⊕ S) and the 32-hex node chain (optional)
 *   nodes_<D>_<cb>.jsonl.gz          node prefix vectors; O = 176 values (optional, with lot_norm)
 *
 * Collector files (출품리스트_*, g9live_*, archive) carry plate numbers and full VINs and are never
 * read. Fields that are site tokens or VIN fragments (ext_lot_id, node keys, vin10, OCR fields) are
 * dropped by the schemas; the kept VIN is positions 1-11 only.
 */
import { LotPrice, VIS_RE, type AccidentJudgment, type ColorGroup, type VehicleDetails } from "@crm/contracts";
import { isMissingChainNode } from "@crm/encoding";
import { z } from "zod";
import { normalizeResult, type NormalizedResult } from "../listing.js";
import { judgmentFromCoarse, judgmentFromPos, judgmentNone, type JudgmentSource } from "../v6/judgments.js";
import { parseLotKey, SITES } from "../v6/lots.js";
import type { ListingT, NodePathT } from "../v6/ports.js";
import type { LotEvidence } from "../v6/requirements.js";

export { parseLotKey, SITES };

export const AAA_FILE_PATTERNS = {
  dashboard: /^dashboard_(\d{4}-\d{2}-\d{2})\.json$/,
  lotNorm: /^lot_norm_(\d{4}-\d{2}-\d{2})_(\d+\.\d+\.\d+)\.jsonl\.gz$/,
  nodes: /^nodes_(\d{4}-\d{2}-\d{2})_(\d+\.\d+\.\d+)\.jsonl\.gz$/,
} as const;

/** Collector outputs that hold plate numbers or full VINs - listed as ignored, never opened. */
export const COLLECTOR_FILE = /^(출품리스트_|g9live_|archive|crm_?state|state_)|\.live\.js$/;

export type TrialIssueCode =
  | "NO_YEAR"
  | "NO_MAKER"
  | "NO_MODEL"
  | "KM_ZERO"
  | "START_ZERO"
  | "DUPLICATE_PROVISIONAL_ROUND"
  | "BAD_ROW"
  | "MISSING_CHAIN"
  | "ANOMALY"
  | "NO_REAL_VECTOR";

export const ISSUE_LABELS: Readonly<Record<TrialIssueCode, string>> = {
  NO_YEAR: "연식 없음 (CRM 검색 제외)",
  NO_MAKER: "제조사 없음 (CRM 검색 제외)",
  NO_MODEL: "차종 없음 (CRM 검색 제외)",
  KM_ZERO: "주행 0 → 미상으로 읽음",
  START_ZERO: "시작가 0 → 미상으로 읽음",
  DUPLICATE_PROVISIONAL_ROUND: "임시 회차 중복 (제외)",
  BAD_ROW: "형식 오류 (제외)",
  MISSING_CHAIN: "VIN 없음 (결측 사슬 — 차량 군집 제외)",
  ANOMALY: "데이터 이상값",
  NO_REAL_VECTOR: "벡터 파일에 없음 (시험 대체 벡터)",
};

export interface TrialIssue {
  lot_key: string;
  code: TrialIssueCode;
  detail?: string;
}

export { normalizeResult, type NormalizedResult };

export interface TrialEstimate {
  pred_manwon: number | null;
  /** |pred - hammer| / hammer, only when the lot has a hammer price. */
  ape: number | null;
  k: number | null;
  /** First node stage with enough comparables: I, D, W or all. */
  stage: string | null;
  ratio_median: number | null;
  comps: Array<{ name: string | null; year: number | null; km: number | null; start: number | null; hammer: number | null; score: number | null; date: string | null }>;
}

/** One auction lot as the trial uses it - sanitized (no site ids, no VIN beyond position 11). */
export interface TrialLot {
  lot_key: string;
  source: string;
  /** Screen label, e.g. 글로비스(오토벨). */
  site: string;
  /** The collector's `co` value (K Car | 글로비스 | KOLON), used as Listing.auction_house. */
  co: string;
  auction_date: string;
  round: string | null;
  venue: string | null;
  venue_code: string | null;
  lane: string | null;
  entry_no: string | null;
  name: string;
  maker: string | null;
  family: string | null;
  gen: string | null;
  trim: string | null;
  year: number | null;
  /** km; a posted 0 is read as unknown. */
  km: number | null;
  fuel_code: string | null;
  fuel_label: string | null;
  transmission_label: string | null;
  body_label: string | null;
  cc: number | null;
  seats: number | null;
  /** Prices in 만원 (start 0 is read as unknown). */
  start_manwon: number | null;
  hammer_manwon: number | null;
  hope_manwon: number | null;
  result: NormalizedResult | null;
  result_raw: string | null;
  price_status_raw: string | null;
  /** e.g. 후상담 (상담체결) or 금액 비공개. */
  result_note: string | null;
  estimate: TrialEstimate | null;
  /** Accident grade 0-9 (VECTORBOOK v6), null = unknown. */
  grade: number | null;
  grade_coarse: boolean | null;
  legal: boolean | null;
  frame_now: boolean | null;
  status_badge: string | null;
  flags: string[];
  anomalies: string[];
  /** Blocks the encoder found (V C O T N S). */
  blocks: string[];
  /** Option codes and their labels (observed and spec-imputed alike - `o` does not tell them apart). */
  options: Array<{ code: string; label: string }>;
  /** Position record: position code -> repair types (detail inspection only), null without one. */
  pos: Record<string, string[]> | null;
  /** History values the encoder standardised (TL_* total loss / flood / fire, HX_REPAINT …). */
  hist: Record<string, boolean | number>;
  /** Part-slot severities with labels. */
  parts: Array<{ code: string; label: string; value: number | null }>;
  /** C field -> code(s), the input of the stand-in C block. */
  c: Record<string, string[]>;
  /** N feature -> raw value. */
  n: Record<string, number>;
  nodes: NodePathT | null;
  missing_chain: boolean;
  /** VIN positions 1-11 (detail page only). */
  vin11: string | null;
  vector_source: "v6" | "standin";
  issues: TrialIssueCode[];
}

export interface AaaFileInfo {
  name: string;
  kind: "dashboard" | "lot_norm" | "nodes";
  bytes: number;
  rows: number;
}

/** A lot_norm or nodes file, from disk or a browser file picker. */
export interface VectorFileSource {
  /** Codebook version in the file name. */
  version: string;
  name: string;
  bytes: number;
  /** Its JSONL rows (unreadable lines as null). */
  rows: () => AsyncIterable<unknown>;
}

/** Numeric codebook-version order ("10.0.0" after "6.0.0"). */
export function compareVersions(a: string, b: string): number {
  const x = a.split(".").map(Number);
  const y = b.split(".").map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
}

/**
 * The lot_norm / nodes pair to read: the dashboard's codebook version when both files exist for it,
 * else the newest version that has both. Every other file is reported, never silently dropped.
 */
export function pickVectorFiles<T extends { version: string }>(lotNorms: readonly T[], nodesFiles: readonly T[], codebook: string | null): { lotNorm: T | null; nodes: T | null; version: string | null; skipped: T[] } {
  const both = lotNorms.map((f) => f.version).filter((v) => nodesFiles.some((f) => f.version === v)).sort(compareVersions);
  const version = codebook && both.includes(codebook) ? codebook : both.at(-1) ?? null;
  const newest = (fs: readonly T[]) => [...fs].sort((a, b) => compareVersions(a.version, b.version)).at(-1) ?? null;
  const lotNorm = version ? lotNorms.find((f) => f.version === version)! : newest(lotNorms);
  const nodes = version ? nodesFiles.find((f) => f.version === version)! : newest(nodesFiles);
  const skipped = [...lotNorms, ...nodesFiles].filter((f) => f !== lotNorm && f !== nodes);
  return { lotNorm, nodes, version, skipped };
}

export interface RealVector {
  o176: Float32Array;
  lot400: Float32Array;
  blocks_present: Record<string, boolean>;
}

export interface AaaDay {
  date: string;
  dashboard_version: number;
  codebook_version: string | null;
  encoder_version: string | null;
  generated_at: string | null;
  files: AaaFileInfo[];
  lots: TrialLot[];
  /** Real v6 parts of the 576 vector by lot_key (lot_norm + nodes present). */
  real: Map<string, RealVector>;
  /** Which node ids `TrialLot.nodes` carries: full 32-hex (lot_norm) or the dashboard's 12-hex prefixes. */
  node_ids: "full" | "dashboard" | "none";
  /** The encoder's day summary (estimate quality etc.), display only. */
  summary: Record<string, unknown>;
  issues: TrialIssue[];
  warnings: string[];
  /** Lot text sentences from lot_norm (no VIN or plate), used only for the stand-in T. */
  text_keys: Map<string, string>;
  /**
   * Kit 0.12.10: the VIS (VIN 10-17, AAA lot_norm `vis` since enc-2.3.0) by lot_key - the search results' vehicle id (Q34),
   * kept apart from the lots, which carry VIN 1-11 (`vin11`): nothing the CRM shows or stores holds both. Absent from
   * days built before 0.12.10 and from files without it.
   */
  vis?: Map<string, string>;
}

// ------------------------------------------------------------------ schemas (unknown keys are stripped)

const nstr = z.string().nullable().optional();
const nnum = z.number().nullable().optional();
const nbool = z.boolean().nullable().optional();

const DashLot = z.object({
  lot_key: z.string().min(3).max(300),
  source: z.string().max(40),
  venue: nstr,
  vin11: nstr,
  name: nstr,
  maker: nstr,
  family: nstr,
  year: z.number().int().nullable().optional(),
  km: nnum,
  nm: z.object({ fam: nstr, gen: nstr, trim: nstr }).nullable().optional(),
  cc: nnum,
  seats: nnum,
  o: z.array(z.string()).nullable().optional(),
  pos: z.record(z.string(), z.union([z.array(z.string()), z.string()])).nullable().optional(),
  hist: z.record(z.string(), z.unknown()).nullable().optional(),
  start: nnum,
  hammer: nnum,
  hope: nnum,
  result: nstr,
  price_status: nstr,
  anomalies: z.array(z.string()).nullable().optional(),
  grade: z.number().int().nullable().optional(),
  legal: nbool,
  frame_now: nbool,
  grade_coarse: nbool,
  status_badge: nstr,
  flags: z.array(z.string()).nullable().optional(),
  blocks: z.array(z.string()).nullable().optional(),
  parts: z.union([z.record(z.string(), z.number().nullable()), z.array(z.string())]).nullable().optional(),
  c: z.record(z.string(), z.union([z.string(), z.array(z.string()), z.null()])).nullable().optional(),
  n: z.record(z.string(), z.number().nullable()).nullable().optional(),
  nodes: z.record(z.string(), z.object({ id: z.string(), size: nnum })).nullable().optional(),
  estimate: z
    .object({
      pred_manwon: nnum,
      ape: nnum,
      k: nnum,
      stage: nstr,
      ratio_median: nnum,
      comps: z
        .array(z.object({ name: nstr, year: nnum, km: nnum, start: nnum, hammer: nnum, score: nnum, date: nstr }))
        .nullable()
        .optional(),
    })
    .nullable()
    .optional(),
});
type DashLot = z.infer<typeof DashLot>;

const DashboardFile = z.object({
  date: z.iso.date(),
  v: z.number(),
  codebook_version: nstr,
  encoder_version: nstr,
  generated_at: nstr,
  summary: z.record(z.string(), z.unknown()).nullable().optional(),
  dict: z
    .object({
      c: z.record(z.string(), z.string()).optional(),
      o: z.record(z.string(), z.string()).optional(),
      parts: z.record(z.string(), z.string()).optional(),
    })
    .nullable()
    .optional(),
  lots: z.array(z.unknown()),
});

const NodeIds = z.object({ W: z.string(), D: z.string(), I: z.string(), C: z.string(), O: z.string() });
const LotNormRow = z.object({
  lot_key: z.string(),
  codebook_version: nstr,
  node_ids: NodeIds.nullable().optional(),
  lot400: z.array(z.number()).length(400).nullable().optional(),
  blocks_present: z.record(z.string(), z.boolean()).nullable().optional(),
  text_key: nstr,
  hope_manwon: nnum,
  /** Kit 0.12.10: AAA enc-2.3.0 (collector v7.12.0) - VIN 10-17, null without a VIN (never the plate). */
  vis: nstr,
});
const NodeRow = z.object({ layer: z.enum(["W", "D", "I", "C", "O"]), id: z.string(), vec: z.array(z.number()), codebook_version: nstr });

// ------------------------------------------------------------------ mapping

const PROVISIONAL_ROUND = /^D\d{8}$/;
const stripPart = (label: string): string => label.replace(/^부위 \d+[A-Za-z]?\. /, "").replace(/\(\d랭크\)$/, "");
const posInt = (x: number | null | undefined): number | null => (typeof x === "number" && Number.isFinite(x) && x > 0 ? x : null);

function toTrialLot(d: DashLot, date: string, dict: { c: Record<string, string>; o: Record<string, string>; parts: Record<string, string> }): TrialLot {
  const key = parseLotKey(d.lot_key);
  const site = SITES[d.source] ?? { label: d.source, co: d.source };
  const { result, note } = normalizeResult(d.result);
  const issues: TrialIssueCode[] = [];
  const km = typeof d.km === "number" ? (d.km > 0 ? d.km : null) : null;
  if (d.km === 0) issues.push("KM_ZERO");
  if (d.start === 0) issues.push("START_ZERO");
  if (d.year === null || d.year === undefined) issues.push("NO_YEAR");
  if (!d.maker) issues.push("NO_MAKER");
  const family = d.family ?? d.nm?.fam ?? null;
  if (!family) issues.push("NO_MODEL");
  const anomalies = d.anomalies ?? [];
  if (anomalies.length) issues.push("ANOMALY");
  const c: Record<string, string[]> = {};
  for (const [field, v] of Object.entries(d.c ?? {})) {
    const codes = (Array.isArray(v) ? v : [v]).filter((x): x is string => typeof x === "string" && x.length > 0);
    if (codes.length) c[field] = codes;
  }
  const label = (field: string): string | null => {
    const code = c[field]?.[0];
    return code ? dict.c[code] ?? code : null;
  };
  const n: Record<string, number> = {};
  for (const [feat, v] of Object.entries(d.n ?? {})) if (typeof v === "number" && Number.isFinite(v)) n[feat] = v;
  const pos: Record<string, string[]> = {};
  for (const [code, v] of Object.entries(d.pos ?? {})) {
    const types = (Array.isArray(v) ? v : [v]).filter((t) => typeof t === "string" && t.length > 0);
    if (types.length) pos[code] = types;
  }
  const hist: Record<string, boolean | number> = {};
  for (const [code, v] of Object.entries(d.hist ?? {})) if (typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v))) hist[code] = v;
  const parts = Array.isArray(d.parts)
    ? d.parts.map((code) => ({ code, label: stripPart(dict.parts[code] ?? code), value: null }))
    : Object.entries(d.parts ?? {}).map(([code, value]) => ({ code, label: stripPart(dict.parts[code] ?? code), value: value ?? null }));
  const nodes = d.nodes && ["W", "D", "I", "C", "O"].every((l) => d.nodes![l]?.id)
    ? { w: d.nodes.W!.id, d: d.nodes.D!.id, i: d.nodes.I!.id, c: d.nodes.C!.id, o: d.nodes.O!.id }
    : null;
  const missing = nodes ? isMissingChainNode(nodes.d) : !d.vin11;
  if (missing) issues.push("MISSING_CHAIN");
  const sold = result === "낙찰";
  const e = d.estimate;
  return {
    lot_key: d.lot_key,
    source: d.source,
    site: site.label,
    co: site.co,
    auction_date: date,
    round: key.round,
    venue: d.venue ?? key.venue_code,
    venue_code: key.venue_code,
    lane: key.lane,
    entry_no: key.entry_no,
    name: d.name || [d.maker, family].filter(Boolean).join(" ") || d.lot_key,
    maker: d.maker ?? null,
    family,
    gen: d.nm?.gen ?? null,
    trim: d.nm?.trim ?? null,
    year: d.year ?? null,
    km,
    fuel_code: c.fuel_type?.[0] ?? null,
    fuel_label: label("fuel_type"),
    transmission_label: label("transmission"),
    body_label: label("body_type"),
    cc: posInt(d.cc),
    seats: posInt(d.seats),
    start_manwon: posInt(d.start),
    hammer_manwon: sold ? posInt(d.hammer) : null,
    hope_manwon: posInt(d.hope),
    result,
    result_raw: d.result ?? null,
    price_status_raw: d.price_status ?? null,
    result_note: note ?? (sold && posInt(d.hammer) === null ? "금액 비공개" : null),
    estimate: e
      ? {
          pred_manwon: posInt(e.pred_manwon),
          ape: e.ape ?? null,
          k: e.k ?? null,
          stage: e.stage ?? null,
          ratio_median: e.ratio_median ?? null,
          comps: (e.comps ?? []).map((x) => ({ name: x.name ?? null, year: x.year ?? null, km: x.km ?? null, start: x.start ?? null, hammer: x.hammer ?? null, score: x.score ?? null, date: x.date ?? null })),
        }
      : null,
    grade: d.grade ?? null,
    grade_coarse: d.grade_coarse ?? null,
    legal: d.legal ?? null,
    frame_now: d.frame_now ?? null,
    status_badge: d.status_badge ?? null,
    flags: [...(d.flags ?? [])].sort(),
    anomalies,
    blocks: d.blocks ?? [],
    options: (d.o ?? []).map((code) => ({ code, label: dict.o[code] ?? code })),
    pos: d.pos ? pos : null,
    hist,
    parts,
    c,
    n,
    nodes,
    missing_chain: missing,
    vin11: d.vin11 && /^[A-HJ-NPR-Z0-9]{11}$/.test(d.vin11) ? d.vin11 : null,
    vector_source: "standin",
    issues,
  };
}

/** KOLON lists the same lot under a provisional round (D<yyyymmdd>) until the round is known: keep the real one. */
function dropProvisionalDuplicates(lots: TrialLot[]): { kept: TrialLot[]; dropped: TrialLot[] } {
  const place = (l: TrialLot) => (l.lane !== null || l.entry_no !== null ? `${l.source}|${l.auction_date}|${l.venue_code}|${l.lane}|${l.entry_no}` : null);
  const real = new Set(lots.filter((l) => l.round && !PROVISIONAL_ROUND.test(l.round)).map(place).filter((p): p is string => p !== null));
  const kept: TrialLot[] = [];
  const dropped: TrialLot[] = [];
  for (const l of lots) {
    const p = place(l);
    if (l.round && PROVISIONAL_ROUND.test(l.round) && p && real.has(p)) dropped.push(l);
    else kept.push(l);
  }
  return { kept, dropped };
}

/**
 * One auction day from its files: sanitized lots, real vector parts when lot_norm + nodes exist,
 * issues and warnings. Pure - the files come from disk (`loadAaaDay`) or a browser file picker.
 */
export async function buildAaaDay(input: { date: string; dashboard: { name: string; text: string }; lotNorms: readonly VectorFileSource[]; nodesFiles: readonly VectorFileSource[] }): Promise<AaaDay> {
  const day = { date: input.date };
  const files: AaaFileInfo[] = [];
  const warnings: string[] = [];
  const issues: TrialIssue[] = [];
  const raw = input.dashboard.text;
  const file = DashboardFile.parse(JSON.parse(raw));
  if (file.v < 3) throw new Error(`dashboard_${day.date}.json is version ${file.v}; the trial reads version 3 (VECTORBOOK v6) or later`);
  if (file.date !== day.date) warnings.push(`대시보드 안의 날짜 ${file.date} 가 파일 이름 ${day.date} 와 다릅니다`);
  const dict = { c: file.dict?.c ?? {}, o: file.dict?.o ?? {}, parts: file.dict?.parts ?? {} };
  files.push({ name: input.dashboard.name, kind: "dashboard", bytes: new TextEncoder().encode(raw).length, rows: file.lots.length });

  const parsed: TrialLot[] = [];
  const seen = new Set<string>();
  file.lots.forEach((x, i) => {
    const r = DashLot.safeParse(x);
    const key = typeof (x as { lot_key?: unknown })?.lot_key === "string" ? String((x as { lot_key: string }).lot_key).slice(0, 300) : `#${i}`;
    if (!r.success) {
      issues.push({ lot_key: key, code: "BAD_ROW", detail: r.error.issues[0]?.path.join(".") ?? "" });
      return;
    }
    if (seen.has(r.data.lot_key)) {
      issues.push({ lot_key: key, code: "BAD_ROW", detail: "lot_key 중복" });
      return;
    }
    seen.add(r.data.lot_key);
    parsed.push(toTrialLot(r.data, day.date, dict));
  });
  const { kept: lots, dropped } = dropProvisionalDuplicates(parsed);
  for (const l of dropped) issues.push({ lot_key: l.lot_key, code: "DUPLICATE_PROVISIONAL_ROUND", detail: `회차 ${l.round}` });

  // lot_norm: full node chain, lot400, hope; nodes: O prefix vectors - one codebook version, the dashboard's if present
  const picked = pickVectorFiles(input.lotNorms, input.nodesFiles, file.codebook_version ?? null);
  for (const f of picked.skipped) warnings.push(`${f.name} — 다른 코드북 버전이라 읽지 않음`);
  if (picked.version && file.codebook_version && picked.version !== file.codebook_version) warnings.push(`대시보드 코드북 ${file.codebook_version} 의 lot_norm·nodes 가 없어 ${picked.version} 파일을 씁니다`);
  const norm = new Map<string, z.infer<typeof LotNormRow>>();
  const textKeys = new Map<string, string>();
  if (picked.lotNorm) {
    let rows = 0;
    for await (const row of picked.lotNorm.rows()) {
      rows += 1;
      const r = LotNormRow.safeParse(row);
      if (r.success) norm.set(r.data.lot_key, r.data);
    }
    files.push({ name: picked.lotNorm.name, kind: "lot_norm", bytes: picked.lotNorm.bytes, rows });
    if (rows > 0 && norm.size === 0) warnings.push(`${picked.lotNorm.name} 의 행을 하나도 읽지 못했습니다 (v6 형식 아님?) — 시험 대체 벡터를 씁니다`);
  }
  const oVec = new Map<string, Float32Array>();
  if (picked.nodes) {
    const wanted = new Set([...norm.values()].map((r) => r.node_ids?.O).filter((x): x is string => !!x));
    let rows = 0;
    for await (const row of picked.nodes.rows()) {
      rows += 1;
      const r = NodeRow.safeParse(row);
      if (r.success && r.data.layer === "O" && wanted.has(r.data.id) && r.data.vec.length === 176) oVec.set(r.data.id, Float32Array.from(r.data.vec));
    }
    files.push({ name: picked.nodes.name, kind: "nodes", bytes: picked.nodes.bytes, rows });
  }
  if (picked.lotNorm && !picked.nodes) warnings.push("nodes 파일이 없어 lot_norm 의 실제 벡터를 쓸 수 없습니다 (O 접두 벡터 필요) — 시험 대체 벡터를 씁니다");
  if (!picked.lotNorm && picked.nodes) warnings.push("lot_norm 파일이 없어 nodes 파일을 쓰지 않습니다 — 시험 대체 벡터를 씁니다");

  const fullIds = norm.size > 0 && lots.every((l) => norm.get(l.lot_key)?.node_ids);
  if (norm.size > 0 && !fullIds) warnings.push("lot_norm 이 일부 출품만 담고 있어 노드 id 는 대시보드의 12자리 접두를 씁니다");
  const real = new Map<string, RealVector>();
  const visKeys = new Map<string, string>();
  for (const l of lots) {
    const r = norm.get(l.lot_key);
    if (r?.text_key) textKeys.set(l.lot_key, r.text_key);
    if (r?.vis && VIS_RE.test(r.vis)) visKeys.set(l.lot_key, r.vis);
    if (r?.hope_manwon && l.hope_manwon === null) l.hope_manwon = posInt(r.hope_manwon);
    if (fullIds) {
      const ids = r!.node_ids!;
      l.nodes = { w: ids.W.toLowerCase(), d: ids.D.toLowerCase(), i: ids.I.toLowerCase(), c: ids.C.toLowerCase(), o: ids.O.toLowerCase() };
      l.missing_chain = isMissingChainNode(l.nodes.d);
    }
    const o = r?.node_ids ? oVec.get(r.node_ids.O) : undefined;
    if (r?.lot400 && o) {
      real.set(l.lot_key, { o176: o, lot400: Float32Array.from(r.lot400), blocks_present: r.blocks_present ?? {} });
      l.vector_source = "v6";
    } else if (picked.lotNorm && picked.nodes) {
      l.issues.push("NO_REAL_VECTOR");
    }
    for (const code of l.issues) issues.push({ lot_key: l.lot_key, code });
  }
  const cbs = new Set([...norm.values()].map((r) => r.codebook_version).filter(Boolean));
  if (file.codebook_version && cbs.size && !cbs.has(file.codebook_version)) warnings.push(`lot_norm 코드북 ${[...cbs].join(", ")} 와 대시보드 코드북 ${file.codebook_version} 이 다릅니다`);

  return {
    date: day.date,
    dashboard_version: file.v,
    codebook_version: file.codebook_version ?? null,
    encoder_version: file.encoder_version ?? null,
    generated_at: file.generated_at ?? null,
    files,
    lots,
    real,
    node_ids: fullIds ? "full" : lots.some((l) => l.nodes) ? "dashboard" : "none",
    summary: file.summary ?? {},
    issues,
    warnings,
    text_keys: textKeys,
    vis: visKeys,
  };
}

/**
 * Several auction days as one (kit 0.12.8 - owner ① "AAA 날짜 미입력시 > 경매 진행 중 또는 경매 진행 예정(출품 확정 분)
 * 전체"): the norm/ stand-in of a search without a date reads every day from `today` on, and each lot keeps its own
 * auction date, so the 출품 창 judges it on its day. A lot key in more than one day's file is kept once, in the order
 * the 출품 창's dedupe_vis keeps a car (AAA_SEARCH_CONTRACT §8.3): still to come on the nearest day, then today's with
 * no result, then a passed one, then any other (the newest). A car relisted under another lot key is one car by its VIS
 * (kit 0.12.10 - the lot_norm `vis`; the stand-in's 출품 창 keeps one per VIS, trial/world-core.ts). Node
 * ids are cut to the dashboard's 12-hex prefixes when not every day has its full lot_norm ids (one chain for one node).
 * The first day's versions name the world; a day on another codebook is said in the warnings.
 */
export function mergeAaaDays(days: readonly AaaDay[], today: string): AaaDay {
  if (!days.length) throw new Error("no day to merge");
  const ordered = [...days].sort((a, b) => a.date.localeCompare(b.date));
  const first = ordered[0]!;
  const rank = (l: TrialLot): [number, number] => {
    const ahead = Math.round((Date.parse(`${l.auction_date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
    // nearest day first among the lots to come; the newest copy first among the others
    if (l.result === null && ahead > 0) return [0, ahead];
    if (l.result === null && ahead === 0) return [1, 0];
    return [l.result === "유찰" ? 2 : 3, -ahead];
  };
  const kept = new Map<string, { lot: TrialLot; day: AaaDay }>();
  let dropped = 0;
  for (const day of ordered) {
    for (const lot of day.lots) {
      const had = kept.get(lot.lot_key);
      if (had) {
        dropped += 1;
        const [a, b] = [rank(lot), rank(had.lot)];
        if (a[0] > b[0] || (a[0] === b[0] && a[1] >= b[1])) continue;
      }
      kept.set(lot.lot_key, { lot, day });
    }
  }
  const full = ordered.every((d) => d.node_ids === "full");
  const cut = (n: NodePathT | null): NodePathT | null => (n && !full ? { w: n.w.slice(0, 12), d: n.d.slice(0, 12), i: n.i.slice(0, 12), c: n.c.slice(0, 12), o: n.o.slice(0, 12) } : n);
  const lots: TrialLot[] = [];
  const real = new Map<string, RealVector>();
  const textKeys = new Map<string, string>();
  const vis = new Map<string, string>();
  for (const { lot, day } of kept.values()) {
    lots.push(full ? lot : { ...lot, nodes: cut(lot.nodes) });
    const r = day.real.get(lot.lot_key);
    if (r) real.set(lot.lot_key, r);
    const t = day.text_keys.get(lot.lot_key);
    if (t) textKeys.set(lot.lot_key, t);
    const v = day.vis?.get(lot.lot_key);
    if (v) vis.set(lot.lot_key, v);
  }
  const warnings = ordered.flatMap((d) => d.warnings.map((w) => `${d.date}: ${w}`));
  const books = [...new Set(ordered.map((d) => d.codebook_version).filter((v): v is string => !!v))];
  if (books.length > 1) warnings.push(`날짜마다 코드북이 다릅니다 (${books.join(", ")}) — ${first.date} 의 ${first.codebook_version ?? "?"} 로 표시`);
  if (dropped) warnings.push(`여러 날짜 파일에 같은 출품 ${dropped}건 — 하나만 (가까운 예정 > 오늘 > 유찰)`);
  return {
    date: first.date,
    dashboard_version: Math.min(...ordered.map((d) => d.dashboard_version)),
    codebook_version: first.codebook_version,
    encoder_version: first.encoder_version,
    generated_at: ordered.map((d) => d.generated_at).filter((g): g is string => !!g).sort().at(-1) ?? null,
    files: ordered.flatMap((d) => d.files),
    lots,
    real,
    node_ids: full ? "full" : lots.some((l) => l.nodes) ? "dashboard" : "none",
    summary: first.summary,
    issues: ordered.flatMap((d) => d.issues),
    warnings,
    text_keys: textKeys,
    vis,
  };
}

// ------------------------------------------------------------------ CRM views of a trial lot

/**
 * X3 price fields for a trial lot. The collector has no own-win flag or transaction kind yet,
 * so sold lots stay `WON_BY_US_UNKNOWN` (PRD §3 D8); the raw `낙찰·금액 비공개` status is display-only.
 */
export function trialLotPrice(l: TrialLot): LotPrice {
  const estimateOk = l.result === null || l.result === "유찰" || l.result === "낙찰";
  return LotPrice.parse({
    status: l.result === "낙찰" ? "낙찰가" : "거래 가격 없음",
    result: l.result,
    won_by_us: null,
    hammer_manwon: l.result === "낙찰" ? l.hammer_manwon : null,
    hope_manwon: l.hope_manwon,
    transaction_manwon: null,
    transaction_kind: null,
    start_price_manwon: l.start_manwon,
    estimate_manwon: estimateOk && !l.anomalies.length ? l.estimate?.pred_manwon ?? null : null,
  });
}

const SPECIAL_HISTORY = ["TL_TOTAL", "TL_FLOOD_TOTAL", "TL_FLOOD_PART", "TL_FIRE"] as const;

/**
 * The 9 vehicle details of a trial lot as X3 returns them, or null without a maker or family. The dashboard does
 * not export the 최초등록일 or the raw colour name (AAA contract §5), so both stay null; seats come from the
 * detail field or the name token (`spec`).
 */
export function trialDetails(l: TrialLot): VehicleDetails | null {
  if (!l.maker || !l.family) return null;
  return {
    maker: l.maker,
    name: { family: l.family, gen: l.gen || null, trim: l.trim || null },
    first_registration: null,
    year: l.year,
    km: l.km,
    color: { raw: null, group4: (l.c.color4?.[0] as ColorGroup | undefined) ?? null },
    fuel: { code: l.fuel_code, label: l.fuel_label },
    cc: l.cc,
    transmission: { code: l.c.transmission?.[0] ?? null, label: l.transmission_label },
    seats: l.seats !== null && l.seats >= 2 && l.seats <= 45 ? l.seats : null,
    seats_source: l.seats !== null && l.seats >= 2 && l.seats <= 45 ? "spec" : null,
  };
}

/**
 * The 외판·골격 판정 of a trial lot (AAA_SEARCH_CONTRACT §4.5): its position record (KOLON and GLOVIS as complete
 * forms, K Car complete for exchange and 판금 only, an unread symbol leaves no upper bound), a clean detail (no
 * positions, grade 0, not coarse: what AAA writes for 외판골격 요약 = 이상 없음), a coarse list label, else none;
 * flood / fire / total loss and whole-car repaint from the history; a detail grade without positions as a partial
 * record.
 */
export function trialJudgment(l: TrialLot): AccidentJudgment {
  const yn = (code: string): boolean | null => (typeof l.hist[code] === "boolean" ? (l.hist[code] as boolean) : null);
  const tl = SPECIAL_HISTORY.map(yn);
  const floods = [yn("TL_FLOOD_TOTAL"), yn("TL_FLOOD_PART")];
  const source: JudgmentSource = {
    site: l.source,
    // an unread symbol leaves no upper bound whether or not it could raise the grade (AAA flags unknown_symbol for
    // every one, grade_masked_unknown_symbol only when the grade may be higher)
    unknownSymbol: l.flags.includes("unknown_symbol") || l.flags.includes("grade_masked_unknown_symbol"),
    special: l.grade === 9 || tl.includes(true) ? true : tl.every((x) => x === false) ? false : null,
    repaintAll: yn("HX_REPAINT"),
    flood: floods.includes(true) ? true : floods.every((x) => x === false) ? false : null,
    badge: l.status_badge,
  };
  if (l.pos) return judgmentFromPos(l.pos, source);
  if (l.grade === null) return judgmentNone(source);
  if (l.grade_coarse) return judgmentFromCoarse(l.grade, source);
  if (l.grade === 0) return judgmentFromPos({}, source);
  if (l.grade === 9) return judgmentFromCoarse(9, source);
  // a detail grade without its positions: what the grade ladder implies, nothing more (no upper bounds). The grade is
  // the worst position, so a read one also says what is absent: ≤ 2 no exchange, ≤ 4 no 골격 사고 (rank 2 판금 is
  // grade 4, Q31); an unread symbol leaves the grade a lower bound only
  const g = l.grade;
  const read = !source.unknownSymbol;
  return {
    ...judgmentNone(source),
    evidence: "partial",
    n_min: g >= 2 ? 1 : 0,
    exch: g === 3 || g === 5 ? true : g <= 2 && read ? false : null,
    frame: g >= 5 ? true : read ? false : null,
  };
}

/**
 * Everything the trial X3 stand-in knows of a lot for the 4.2 keys: details, C codes, the option list (the
 * dashboard `o` mixes observed and imputed options, so a lot flagged `is_imputed` reports its codes as imputed,
 * never counted as present) and the judgment. The group is added by the world (it needs the whole day).
 */
export function trialEvidence(l: TrialLot): (LotEvidence & { details: VehicleDetails; accident: AccidentJudgment }) | null {
  const details = trialDetails(l);
  if (!details) return null;
  const ev: LotEvidence & { details: VehicleDetails; accident: AccidentJudgment } = { details, c: structuredClone(l.c), accident: trialJudgment(l) };
  if (l.blocks.includes("O")) {
    const codes = l.options.map((o) => o.code);
    const imputed = l.flags.includes("is_imputed");
    ev.options = { coverage: true, present: imputed ? [] : codes, imputed: imputed ? codes : [] };
  }
  return ev;
}

/** Customer-visible listing, or null when the lot lacks a year, maker or model (not searchable). */
export function trialListing(l: TrialLot): ListingT | null {
  if (l.year === null || !l.maker || !l.family) return null;
  return {
    year: l.year,
    maker: l.maker,
    model: l.family,
    generation: l.gen,
    trim: l.trim,
    fuel: l.fuel_code,
    mileage_km: l.km,
    auction_house: l.co,
    lot_no: l.entry_no,
    auction_date: l.auction_date,
  };
}
