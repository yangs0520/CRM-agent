/**
 * 외판·골격 판정 (AAA_SEARCH_CONTRACT §4): the evidence of a lot (a position record, a coarse list label or nothing) as two
 * intervals and a few tri-state flags, and the user's accident keys on them.
 *
 *   counted   every position of the codebook parts P01-P19 (an unknown side "P02.?" once); bumpers, lamps,
 *             glass, mirrors and the cargo bed never count; one position = one 판
 *   classes   교환 = REPLACED, WELD_CUT, NEED_REPLACE · 판금·용접 = SHEET_WELD, NEED_REPAIR, DAMAGE · 도장 = PAINT;
 *             the other types (REFIT, NEED_ADJUST, NEED_PAINT, CORROSION, SCRATCH, DENT, GLASS_*) are only noted
 *             for the approver. The current-state types count with their class (D5, as the AAA grade ladder does)
 *   judgment  N ∈ [n_min, n_max] 판정 판수 (any class, every part) · 외판 도장 판수 ∈ [outer_min, outer_max] (outer
 *             positions with 도장 or 판금·용접, Q32) · exch · frame (골격 사고 per the law, Q31: 교환 on rank 2,
 *             판금·용접 or 교환 on rank A/B/C - 도장 never) · special (flood, fire, total loss) - each true, false or
 *             null (unknown)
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

/**
 * 외판 (Q32): the outer panels a paint gauge measures - rank 1 but P05 라디에이터서포트 (no gauge reads it and no site
 * records it) and rank 2; 13 positions with their sides.
 */
export const OUTER_PARTS: ReadonlySet<string> = new Set(["P01", "P02", "P03", "P04", "P06", "P07", "P08"]);

/** Whole-car repaint paints every outer panel: at least 13 판. */
const REPAINT_ALL_PANELS = 13;

type Judged = AccidentJudgment["judged"][number];
/** Every judgment class of a position, strongest first (a sender without `classes` gives the strongest only). */
export const judgedClasses = (x: Pick<Judged, "class" | "classes">): readonly JudgmentClass[] => x.classes ?? [x.class];

/**
 * 골격 사고 per the law (Q31, 자동차관리법 별지 제82호서식): 교환 on a rank 2 position (쿼터패널, 루프, 사이드실), or 판금·용접
 * or 교환 on a rank A/B/C position. 도장 is never one, 판금 on rank 2 neither.
 */
export function isFrameAccident(rank: PanelRank, classes: readonly JudgmentClass[]): boolean {
  if (rank === "2") return classes.includes("EXCH");
  if (rank === "1") return false;
  return classes.includes("EXCH") || classes.includes("SHEET");
}
const isFrameJudged = (x: Judged): boolean => isFrameAccident(x.rank, judgedClasses(x));

/** An outer position counted in 외판 n판 도장: 도장 or 판금·용접 there (an exchange alone does not count; once per position). */
const isOuterPainted = (x: Judged): boolean => OUTER_PARTS.has(x.pos.split(".")[0]!) && judgedClasses(x).some((c) => c !== "EXCH");

function withHistory(j: Omit<AccidentJudgment, "special" | "repaint_all" | "flood">, s: JudgmentSource): AccidentJudgment {
  const repaint = s.repaintAll ?? null;
  const atLeast = (n: number): number => (repaint ? Math.max(n, REPAINT_ALL_PANELS) : n);
  const nMin = atLeast(j.n_min);
  const outerMin = atLeast(j.outer_min);
  return {
    ...j,
    n_min: nMin,
    n_max: j.n_max === null ? null : Math.max(j.n_max, nMin),
    outer_min: outerMin,
    outer_max: j.outer_max === null ? null : Math.max(j.outer_max, outerMin),
    special: s.special ?? null,
    repaint_all: repaint,
    flood: s.flood ?? null,
  };
}

/**
 * The judgment of a position record (position code -> repair types), AAA_SEARCH_CONTRACT §4.5:
 *   complete (KOLON detail, GLOVIS OCR)   exch, frame exact; n_max = n_min, outer_max = outer_min
 *   … with an unread symbol               what is seen is true, the rest unknown; no upper bounds
 *   K Car detail (no paint symbol)        exch, frame exact (both read 교환 and 판금 only); no upper bounds
 *   partial (opinion text, parsed list)   what is listed is true, the rest unknown; no upper bounds
 * An empty record of a complete form is a clean detail (0판).
 */
export function judgmentFromPos(pos: Readonly<Record<string, readonly string[]>>, s: JudgmentSource): AccidentJudgment {
  const judged: AccidentJudgment["judged"] = [];
  const noted: AccidentJudgment["noted"] = [];
  for (const [code, types] of Object.entries(pos).sort(([a], [b]) => a.localeCompare(b))) {
    const part = code.split(".")[0]!;
    const info = PANEL_PARTS[part];
    if (!info) continue; // accessories (X_*) and the cargo bed never count
    const classes = new Set<JudgmentClass>();
    for (const t of types) {
      const c = Object.hasOwn(JUDGMENT_TYPES, t) ? JUDGMENT_TYPES[t]! : null;
      if (c) classes.add(c);
      else if (isRepairType(t)) noted.push({ pos: code, part: positionLabel(code), type: t });
    }
    const sorted = [...classes].sort((a, b) => STRENGTH[b] - STRENGTH[a]);
    if (sorted.length) judged.push({ pos: code, part: positionLabel(code), rank: info.rank, class: sorted[0]!, ...(sorted.length > 1 ? { classes: sorted } : {}) });
  }
  const exact = !s.partial && !s.unknownSymbol;
  const bounded = exact && PAINT_SITES.has(s.site);
  const hasExch = judged.some((x) => x.class === "EXCH");
  const hasFrame = judged.some(isFrameJudged);
  const outer = judged.filter(isOuterPainted).length;
  const seen = (has: boolean, decided: boolean): boolean | null => (has ? true : decided ? false : null);
  return withHistory(
    {
      evidence: s.partial ? "partial" : "detail",
      n_min: judged.length,
      n_max: bounded ? judged.length : null,
      outer_min: outer,
      outer_max: bounded ? outer : null,
      exch: seen(hasExch, exact),
      frame: seen(hasFrame, exact),
      judged,
      noted,
      ...(conflicted(s.badge, hasExch, hasFrame, exact) ? { conflict: true } : {}),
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
 * 3 단순교환, 5 골격, 9 special) read with what each site's label can say; a label never bounds the counts.
 *   KOLON 무사고        no exchange and no frame 판금: no 골격 사고 either (Q31); paint unknown
 *   K Car NONE_LISTED   no exchange; the list never shows 판금, so 골격 사고 unknown
 *   GLOVIS badge 무사고  looks at frame exchanges only: nothing else is known
 *   외판 교환 또는 판금    a 판정; it can be 판금 only, so the exchange is unknown - except KOLON, whose only label at
 *                      this level is 단순교환 (the 2026-10-01 dashboard sends it as 2, the codebook says 3): an exchange
 *   단순교환 (any site)  an exchange; frame unknown · 골격 (any site) a 골격 사고 (the site's 골격 label); exchange unknown
 */
export function judgmentFromCoarse(level: number, s: JudgmentSource): AccidentJudgment {
  const base = { evidence: "coarse" as const, n_max: null, outer_min: 0, outer_max: null, judged: [], noted: [] };
  const special = level >= 9 ? true : s.special ?? null;
  const src = { ...s, special };
  if (level >= 5 && level < 9) return withHistory({ ...base, n_min: 1, exch: null, frame: true }, src);
  if (level >= 3 && level < 5) return withHistory({ ...base, n_min: 1, exch: true, frame: null }, src);
  if (level === 2) return withHistory({ ...base, n_min: 1, exch: s.site === "kolon" ? true : null, frame: null }, src);
  if (level === 0) {
    if (s.site === "glovis") return withHistory({ ...base, n_min: 0, exch: null, frame: null }, src);
    if (s.site === "kcar") return withHistory({ ...base, n_min: 0, exch: false, frame: null }, src);
    return withHistory({ ...base, n_min: 0, exch: false, frame: false }, src);
  }
  return withHistory({ ...base, evidence: level >= 9 ? "coarse" : "none", n_min: 0, exch: null, frame: null }, src);
}

/** No accident record at all. */
export function judgmentNone(s: Pick<JudgmentSource, "special" | "repaintAll" | "flood"> = {}): AccidentJudgment {
  return withHistory({ evidence: "none", n_min: 0, n_max: null, outer_min: 0, outer_max: null, exch: null, frame: null, judged: [], noted: [] }, { site: "", ...s });
}

// ------------------------------------------------------------------ keys

export type AccidentKeyFilter = Pick<AccidentFilter, "policy" | "n" | "op" | "strict" | "frame_clean">;

/**
 * One accident key on a judgment (AAA_SEARCH_CONTRACT §4.4):
 *   no_judgment                 PASS n_max = 0 · FAIL n_min ≥ 1, an exchange, a 골격 사고 or special
 *   paint_max n (op lt: n-1)    외판 n판 도장: PASS outer_max ≤ n · FAIL outer_min > n or special; `strict` also FAILs
 *                               an exchange or a 골격 사고 and PASSes only when both are known absent; `frame_clean`
 *                               ("골격 무사고 도장 n판") also needs the frame_clean key to pass (the worse of both).
 *                               n 0 = 도장 이력 없음 (외판 0판 도장): an exchange alone passes it
 *   frame_accident              PASS 골격 사고 · FAIL none · UNKNOWN unknown
 *   frame_clean                 PASS no 골격 사고 and not special · FAIL 골격 사고 or special
 *   any                         PASS (special lots are hard-excluded anyway)
 */
export function checkAccidentKey(f: AccidentKeyFilter, j: AccidentJudgment | null | undefined): Check {
  const special = j?.special === true;
  if (f.policy === "any") return special ? "fail" : "pass";
  if (!j) return "unknown";
  const clean = (): Check => (j.frame === true || special ? "fail" : j.frame === false ? "pass" : "unknown");
  switch (f.policy) {
    case "no_judgment":
      return j.n_min >= 1 || j.exch === true || j.frame === true || special ? "fail" : j.n_max === 0 ? "pass" : "unknown";
    case "paint_max": {
      const max = (f.n ?? 0) - (f.op === "lt" ? 1 : 0);
      if (max < 0) return f.frame_clean ? clean() : "pass"; // "0판 미만" is not a filter
      const frameKey: Check = f.frame_clean ? clean() : "pass";
      if (j.outer_min > max || special || frameKey === "fail") return "fail";
      if (f.strict && (j.exch === true || j.frame === true)) return "fail";
      const strictOk = !f.strict || (j.exch === false && j.frame === false);
      return j.outer_max !== null && j.outer_max <= max && strictOk && frameKey === "pass" ? "pass" : "unknown";
    }
    case "frame_accident":
      return j.frame === null ? "unknown" : j.frame ? "pass" : "fail";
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

/** The key in the user's wording ("무사고 — 판정 값 전무", "외판 2판 도장 미만", "차대·골격 사고 없음"). */
export function accidentKeyKo(f: Pick<AccidentFilter, "policy" | "n" | "op" | "strict" | "frame_clean">): string {
  switch (f.policy) {
    case "no_judgment":
      return "무사고 — 판정 값 전무";
    case "paint_max": {
      const count = !f.n && f.op !== "lt" ? "도장 이력 없음 — 외판 0판 도장" : `외판 ${f.n ?? 0}판 도장 ${f.op === "lt" ? "미만" : "이하"}`;
      return `${f.strict ? "무사고 " : ""}${count}${f.frame_clean ? " · 차대·골격 사고 없음" : ""}`;
    }
    case "frame_accident":
      return "차대·골격 사고 있음";
    case "frame_clean":
      return "차대·골격 사고 없음";
    case "any":
      return "사고 무관";
  }
}

const listed = (xs: readonly Judged[], classes: (x: Judged) => readonly JudgmentClass[] = judgedClasses): string =>
  xs.map((x) => `${x.part} ${classes(x).map((c) => CLASS_KO[c]).join("·")}`).join(", ");

/**
 * The returned value of a key for the approver (AAA_SEARCH_CONTRACT §4.6): 판정 값 없음 · 판정 N판 (N판 이상 without an upper bound)
 * for 무사고 · 외판 N판 도장 (이상) with the counted outer positions for paint_max · the 골격 사고 positions, or 골격 사고 아님
 * with the other 판정, for the frame keys. Ignored types, the grade and site letters are never shown here.
 */
export function judgmentText(j: AccidentJudgment, policy: AccidentKey): string {
  const basis = j.evidence === "coarse" ? " (목록 표기 기준)" : j.evidence === "none" ? " (기록 없음)" : "";
  const flag = j.conflict ? " · 판정 불일치" : "";
  switch (policy) {
    case "frame_accident":
    case "frame_clean": {
      const frame = j.judged.filter(isFrameJudged);
      if (frame.length) return `골격 사고 ${listed(frame)}${basis}${flag}`;
      if (j.frame === true) return `골격 사고 있음 (부위 미상)${basis}${flag}`;
      if (j.frame === null) return `골격 사고 미확인${basis}${flag}`;
      return `${j.judged.length ? `골격 사고 아님 — ${listed(j.judged)}` : "판정 없음"}${basis}${flag}`;
    }
    case "paint_max": {
      if (j.outer_max === 0) return `외판 0판 도장${basis}${flag}`;
      const counted = j.judged.filter(isOuterPainted);
      const n = j.outer_max !== null ? `${j.outer_max}판 도장` : `${j.outer_min}판 도장 이상`;
      const list = listed(counted, (x) => judgedClasses(x).filter((c) => c !== "EXCH"));
      return `외판 ${n}${counted.length ? `: ${list}` : ""}${basis}${flag}`;
    }
    default: {
      if (j.n_max === 0) return `판정 값 없음${basis}${flag}`;
      const n = j.n_max !== null ? `${j.n_max}판` : `${j.n_min}판 이상`;
      return `판정 ${n}${j.judged.length ? `: ${listed(j.judged)}` : ""}${basis}${flag}`;
    }
  }
}
