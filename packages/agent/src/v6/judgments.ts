/**
 * 외판·골격 판정 (AAA_SEARCH_CONTRACT §4): the evidence of a lot (a position record, a coarse list label or nothing) as one
 * interval and a few tri-state flags, and the user's accident keys on them.
 *
 *   counted   every position of the codebook parts P01-P19 (an unknown side "P02.?" once); bumpers, lamps,
 *             glass, mirrors and the cargo bed never count; one position = one 판
 *   classes   교환 = REPLACED, WELD_CUT, NEED_REPLACE · 판금·용접 = SHEET_WELD, NEED_REPAIR, DAMAGE · 도장 = PAINT;
 *             the other types (REFIT, NEED_ADJUST, NEED_PAINT, CORROSION, SCRATCH, DENT, GLASS_*) are only noted
 *             for the approver. The current-state types count with their class (D5, as the AAA grade ladder does)
 *   judgment  N ∈ [n_min, n_max] 판정 판수 · exch · frame_es (교환 / 판금·용접 on rank 2/A/B/C) · frame_paint (도장
 *             there) · special (flood, fire, total loss) - each true, false or null (unknown)
 *
 * Nothing unknown is passed or dropped: a key the evidence cannot decide is UNKNOWN, kept for the approver.
 * Predicates read repair types, never site letters (the same letter means different things per site).
 */
import { REPAIR_TYPES, type AccidentFilter, type AccidentJudgment, type AccidentKey } from "@crm/contracts";
import type { Check } from "./requirements.js";

export type PanelRank = "1" | "2" | "A" | "B" | "C";
export type JudgmentClass = "EXCH" | "SHEET" | "PAINT";

/** Codebook `panel_parts`: part -> rank and Korean name. */
export const PANEL_PARTS: Readonly<Record<string, { rank: PanelRank; ko: string }>> = {
  P01: { rank: "1", ko: "후드" },
  P02: { rank: "1", ko: "프론트펜더" },
  P03: { rank: "1", ko: "도어" },
  P04: { rank: "1", ko: "트렁크리드" },
  P05: { rank: "1", ko: "라디에이터서포트" },
  P06: { rank: "2", ko: "쿼터패널" },
  P07: { rank: "2", ko: "루프" },
  P08: { rank: "2", ko: "사이드실" },
  P09: { rank: "A", ko: "프론트패널" },
  P10: { rank: "A", ko: "크로스멤버" },
  P11: { rank: "A", ko: "인사이드패널" },
  P17: { rank: "A", ko: "트렁크플로어" },
  P18: { rank: "A", ko: "리어패널" },
  P12: { rank: "B", ko: "사이드멤버" },
  P13: { rank: "B", ko: "휠하우스" },
  P14: { rank: "B", ko: "필러" },
  P19: { rank: "B", ko: "패키지트레이" },
  P15: { rank: "C", ko: "대시패널" },
  P16: { rank: "C", ko: "플로어패널" },
};

/** Repair type -> the user's judgment class; types not listed are noted only. */
export const JUDGMENT_TYPES: Readonly<Record<string, JudgmentClass>> = {
  REPLACED: "EXCH",
  WELD_CUT: "EXCH",
  NEED_REPLACE: "EXCH",
  SHEET_WELD: "SHEET",
  NEED_REPAIR: "SHEET",
  DAMAGE: "SHEET",
  PAINT: "PAINT",
};
export const CLASS_KO: Readonly<Record<JudgmentClass, string>> = { EXCH: "교환", SHEET: "판금·용접", PAINT: "도장" };
/** A codebook repair type (a type outside the codebook is neither counted nor noted). */
const isRepairType = (t: string): t is (typeof REPAIR_TYPES)[number] => (REPAIR_TYPES as readonly string[]).includes(t);
const STRENGTH: Readonly<Record<JudgmentClass, number>> = { EXCH: 3, SHEET: 2, PAINT: 1 };

/** Parts whose first position segment is front / rear (앞 / 뒤); P14's is the pillar. */
const LONG_PARTS: ReadonlySet<string> = new Set(["P03", "P10", "P11", "P12", "P13"]);

/** '앞도어(좌)', '프론트펜더(우)', 'A필러(좌)', '사이드멤버(위치 미상)' - the position for the approver. */
export function positionLabel(code: string): string {
  const [part = "", ...segs] = code.split(".");
  const ko = PANEL_PARTS[part]?.ko ?? part;
  let prefix = "";
  let rest = segs;
  if (part === "P14" && /^[ABC]$/.test(segs[0] ?? "")) {
    prefix = segs[0]!;
    rest = segs.slice(1);
  } else if (LONG_PARTS.has(part) && (segs[0] === "F" || segs[0] === "R")) {
    prefix = segs[0] === "F" ? "앞" : "뒤";
    rest = segs.slice(1);
  }
  const side = rest.map((s) => (s === "L" ? "(좌)" : s === "R" ? "(우)" : "(위치 미상)")).join("");
  return `${prefix}${ko}${side}`;
}

/** Where the evidence comes from; the site decides what its form records. */
export interface JudgmentSource {
  /** Site id (kcar / glovis / kolon): K Car's form has no paint symbol. */
  site: string;
  /** The record holds a symbol the encoder could not read (`unknown_symbol` / `grade_masked_unknown_symbol`): no upper bound. */
  unknownSymbol?: boolean;
  /** Only part of the form was read (GLOVIS opinion text, a K Car parsed list): what is listed counts, absence says nothing. */
  partial?: boolean;
  /** History: flood / fire / total loss (true, false or unknown), whole-car repaint, flood alone. */
  special?: boolean | null;
  repaintAll?: boolean | null;
  flood?: boolean | null;
  /** The detail-page badge (GLOVIS 무사고 / 단순교환 / 사고) for the conflict flag. */
  badge?: string | null;
}

/** Sites whose form records paint (KOLON P, GLOVIS pp); K Car records exchange and 판금 only. */
const PAINT_SITES: ReadonlySet<string> = new Set(["kolon", "glovis"]);
const FRAME_RANKS: ReadonlySet<PanelRank> = new Set(["2", "A", "B", "C"]);

/** Whole-car repaint paints every outer panel but P05: at least 13 판. */
const REPAINT_ALL_PANELS = 13;

function withHistory(j: Omit<AccidentJudgment, "special" | "repaint_all" | "flood">, s: JudgmentSource): AccidentJudgment {
  const repaint = s.repaintAll ?? null;
  const nMin = repaint ? Math.max(j.n_min, REPAINT_ALL_PANELS) : j.n_min;
  return {
    ...j,
    n_min: nMin,
    n_max: j.n_max === null ? null : Math.max(j.n_max, nMin),
    special: s.special ?? null,
    repaint_all: repaint,
    flood: s.flood ?? null,
  };
}

/**
 * The judgment of a position record (position code -> repair types), AAA_SEARCH_CONTRACT §4.5:
 *   complete (KOLON detail, GLOVIS OCR)   exch, frame_es, frame_paint exact; n_max = n_min
 *   … with an unread symbol               what is seen is true, the rest unknown; no upper bound
 *   K Car detail (no paint symbol)        exch, frame_es exact; frame_paint unknown; no upper bound
 *   partial (opinion text, parsed list)   what is listed is true, the rest unknown; no upper bound
 * An empty record of a complete form is a clean detail (0판).
 */
export function judgmentFromPos(pos: Readonly<Record<string, readonly string[]>>, s: JudgmentSource): AccidentJudgment {
  const judged: AccidentJudgment["judged"] = [];
  const noted: AccidentJudgment["noted"] = [];
  for (const [code, types] of Object.entries(pos).sort(([a], [b]) => a.localeCompare(b))) {
    const part = code.split(".")[0]!;
    const info = PANEL_PARTS[part];
    if (!info) continue; // accessories (X_*) and the cargo bed never count
    let cls: JudgmentClass | null = null;
    for (const t of types) {
      const c = Object.hasOwn(JUDGMENT_TYPES, t) ? JUDGMENT_TYPES[t]! : null;
      if (c && (cls === null || STRENGTH[c] > STRENGTH[cls])) cls = c;
      if (!c && isRepairType(t)) noted.push({ pos: code, part: positionLabel(code), type: t });
    }
    if (cls) judged.push({ pos: code, part: positionLabel(code), rank: info.rank, class: cls });
  }
  const paintRecorded = PAINT_SITES.has(s.site);
  const exact = !s.partial && !s.unknownSymbol;
  const hasExch = judged.some((x) => x.class === "EXCH");
  const hasFrameEs = judged.some((x) => FRAME_RANKS.has(x.rank) && x.class !== "PAINT");
  const hasFramePaint = Object.entries(pos).some(([code, types]) => FRAME_RANKS.has(PANEL_PARTS[code.split(".")[0]!]?.rank ?? "1") && types.includes("PAINT"));
  const seen = (has: boolean, decided: boolean): boolean | null => (has ? true : decided ? false : null);
  return withHistory(
    {
      evidence: s.partial ? "partial" : "detail",
      n_min: judged.length,
      n_max: exact && paintRecorded ? judged.length : null,
      exch: seen(hasExch, exact),
      frame_es: seen(hasFrameEs, exact),
      frame_paint: seen(hasFramePaint, exact && paintRecorded),
      judged,
      noted,
      ...(conflicted(s.badge, hasExch, hasFrameEs, exact) ? { conflict: true } : {}),
    },
    s,
  );
}

/** A detail record against the lot's badge: the badge's exchange or frame claim that the complete record refutes. */
function conflicted(badge: string | null | undefined, exch: boolean, frame: boolean, exact: boolean): boolean {
  if (!badge || !exact) return false;
  const b = badge.replace(/\s/g, "");
  if (b === "사고") return !frame;
  if (b === "단순교환") return !exch;
  return false;
}

/**
 * The judgment of a coarse list label or badge (AAA_SEARCH_CONTRACT §4.5): the AAA coarse level (0 무사고, 2 외판 교환 또는 판금,
 * 3 단순교환, 5 골격, 9 special) read with what each site's label can say.
 *   KOLON 무사고        no exchange and no frame 판금 (AAA coarse bound); paint unknown
 *   K Car NONE_LISTED   no exchange; the list never shows 판금
 *   GLOVIS badge 무사고  looks at frame exchanges only: nothing else is known
 *   단순교환 (any site)  an exchange; frame unknown · 골격 (any site) a frame judgment; exchange unknown
 */
export function judgmentFromCoarse(level: number, s: JudgmentSource): AccidentJudgment {
  const base = { evidence: "coarse" as const, n_max: null, frame_paint: null, judged: [], noted: [] };
  const special = level >= 9 ? true : s.special ?? null;
  const src = { ...s, special };
  if (level >= 5 && level < 9) return withHistory({ ...base, n_min: 1, exch: null, frame_es: true }, src);
  if (level >= 2 && level < 5) return withHistory({ ...base, n_min: 1, exch: true, frame_es: null }, src);
  if (level === 0) {
    if (s.site === "glovis") return withHistory({ ...base, n_min: 0, exch: null, frame_es: null }, src);
    if (s.site === "kcar") return withHistory({ ...base, n_min: 0, exch: false, frame_es: null }, src);
    return withHistory({ ...base, n_min: 0, exch: false, frame_es: false }, src);
  }
  return withHistory({ ...base, evidence: level >= 9 ? "coarse" : "none", n_min: 0, exch: null, frame_es: null }, src);
}

/** No accident record at all. */
export function judgmentNone(s: Pick<JudgmentSource, "special" | "repaintAll" | "flood"> = {}): AccidentJudgment {
  return withHistory({ evidence: "none", n_min: 0, n_max: null, exch: null, frame_es: null, frame_paint: null, judged: [], noted: [] }, { site: "", ...s });
}

// ------------------------------------------------------------------ keys

const or3 = (a: boolean | null, b: boolean | null): boolean | null => (a === true || b === true ? true : a === false && b === false ? false : null);

/** The frame flag of the frame keys: 교환 / 판금·용접 on rank 2/A/B/C, and 도장 there unless `countsPaint` is false. */
export function frameFlag(j: Pick<AccidentJudgment, "frame_es" | "frame_paint">, countsPaint = true): boolean | null {
  return countsPaint ? or3(j.frame_es, j.frame_paint) : j.frame_es;
}

export type AccidentKeyFilter = Pick<AccidentFilter, "policy" | "n" | "op" | "strict" | "frame_clean" | "frame_counts_paint">;

/**
 * One accident key on a judgment (AAA_SEARCH_CONTRACT §4.4):
 *   no_judgment / paint_max 0   PASS n_max = 0 · FAIL n_min ≥ 1, an exchange, a frame judgment or special
 *   paint_max n (op lt: n-1)    PASS n_max ≤ n · FAIL n_min > n or special; `strict` also FAILs an exchange or
 *                               a frame 교환·판금 and PASSes only when both are known absent; `frame_clean`
 *                               ("골격 무사고 도장 n판") also needs the frame_clean key to pass (the worse of both)
 *   frame_accident              PASS frame · FAIL no frame · UNKNOWN frame unknown
 *   frame_clean                 PASS no frame and not special · FAIL frame or special
 *   any                         PASS (special lots are hard-excluded anyway)
 */
export function checkAccidentKey(f: AccidentKeyFilter, j: AccidentJudgment | null | undefined): Check {
  const special = j?.special === true;
  if (f.policy === "any") return special ? "fail" : "pass";
  if (!j) return "unknown";
  const frame = frameFlag(j, f.frame_counts_paint ?? true);
  const none = (): Check => (j.n_min >= 1 || j.exch === true || frame === true || special ? "fail" : j.n_max === 0 ? "pass" : "unknown");
  const clean = (): Check => (frame === true || special ? "fail" : frame === false ? "pass" : "unknown");
  switch (f.policy) {
    case "no_judgment":
      return none();
    case "paint_max": {
      const max = (f.n ?? 0) - (f.op === "lt" ? 1 : 0);
      if (max < 0) return f.frame_clean ? clean() : "pass"; // "0판 미만" is not a filter
      if (max === 0) return none(); // 도장 이력 없음 = 0판 = 무사고 (no frame 판정 either)
      const frameKey: Check = f.frame_clean ? clean() : "pass";
      if (j.n_min > max || special || frameKey === "fail") return "fail";
      if (f.strict && (j.exch === true || j.frame_es === true)) return "fail";
      const strictOk = !f.strict || (j.exch === false && j.frame_es === false);
      return j.n_max !== null && j.n_max <= max && strictOk && frameKey === "pass" ? "pass" : "unknown";
    }
    case "frame_accident":
      return frame === null ? "unknown" : frame ? "pass" : "fail";
    case "frame_clean":
      return clean();
  }
}

/** 침수 이력 없음: a flood (or grade 9) fails, a recorded "no flood" passes, unknown history is unknown. */
export function checkFloodFree(j: AccidentJudgment | null | undefined): Check {
  if (!j) return "unknown";
  if (j.flood === true || j.special === true) return "fail";
  return j.flood === false ? "pass" : "unknown";
}

// ------------------------------------------------------------------ texts

/** The key in the user's wording ("무사고 — 판정 값 전무", "도장 2판 미만", "차대·골격 사고 없음"). */
export function accidentKeyKo(f: Pick<AccidentFilter, "policy" | "n" | "op" | "strict" | "frame_clean">): string {
  switch (f.policy) {
    case "no_judgment":
      return "무사고 — 판정 값 전무";
    case "paint_max":
      if (!f.n && f.op !== "lt") return "도장 이력 없음 — 0판";
      return `${f.strict ? "무사고 " : ""}도장 ${f.n ?? 0}판 ${f.op === "lt" ? "미만" : "이하"}${f.frame_clean ? " · 차대·골격 사고 없음" : ""}`;
    case "frame_accident":
      return "차대·골격 사고 있음";
    case "frame_clean":
      return "차대·골격 사고 없음";
    case "any":
      return "사고 무관";
  }
}

const listed = (xs: AccidentJudgment["judged"]): string => xs.map((x) => `${x.part} ${CLASS_KO[x.class]}`).join(", ");

/**
 * The returned value of a key for the approver (AAA_SEARCH_CONTRACT §4.6): 판정 값 없음 · 판정 N판 (N판 이상 without an upper bound) ·
 * 0판 · the judged frame positions · 1랭크 판정만. Ignored types, the grade and site letters are never shown here.
 */
export function judgmentText(j: AccidentJudgment, policy: AccidentKey, countsPaint = true): string {
  const n = j.n_max !== null ? `${j.n_max}판` : `${j.n_min}판 이상`;
  const basis = j.evidence === "coarse" ? " (목록 표기 기준)" : j.evidence === "none" ? " (기록 없음)" : "";
  const flag = j.conflict ? " · 판정 불일치" : "";
  const frameJudged = j.judged.filter((x) => FRAME_RANKS.has(x.rank) && (countsPaint || x.class !== "PAINT"));
  const frame = frameFlag(j, countsPaint);
  switch (policy) {
    case "frame_accident":
    case "frame_clean": {
      if (frameJudged.length) return `골격 판정 ${listed(frameJudged)}${basis}${flag}`;
      if (frame === true) return `골격 판정 있음 (부위 미상)${basis}${flag}`;
      if (frame === null) return `골격 판정 미확인${basis}${flag}`;
      const rank1 = j.judged.filter((x) => x.rank === "1");
      return `${rank1.length ? `1랭크 판정만: ${listed(rank1)}` : "판정 없음"}${basis}${flag}`;
    }
    default: {
      if (j.n_max === 0) return `${policy === "paint_max" ? "0판" : "판정 값 없음"}${basis}${flag}`;
      return `판정 ${n}${j.judged.length ? `: ${listed(j.judged)}` : ""}${basis}${flag}`;
    }
  }
}
