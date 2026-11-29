/**
 * The 탐색 대상 of an inquiry (kit 0.12.8, owner 2026-10-25 ② - "인쿼리 > 임베딩 > 인코딩 > 탐색 대상 차량 차종·세대 | 차종·세대
 * 하위군 > 정보 출력"): the vehicle the inquiry asks for in the words of AAA's classification (정의 1: 차종·세대 > 하위군),
 * read from the parsed inquiry alone - it exists at 1 인쿼리, before any search.
 *
 *   차종·세대  each requested generation (Inquiry.generations - the generation table's maker, 차종 and name with its
 *             code: '기아 쏘렌토 › 4세대 쏘렌토 (MQ4)', one phase by its own name, '(세대 모호)' when the name fits several),
 *             then each other named model as '<제조사> <차종> › 전 세대' (the table's names, else the alias table's Korean
 *             spelling), or by the generation words the table cannot resolve ('기아 카니발 › 1세대 카니발 (세대 미확인)' - the
 *             search does not widen to every generation either); with the fuel and transmission the inquiry names, as
 *             AAA's node label has them ('· 디젤 A/T').
 *             A make alone is '<제조사> 전 차종', a class alone '차급 SUV', nothing named '차종 지정 없음'.
 *   하위군     the subgroup keys the inquiry names, in AAA's words (v6/groups.ts DISC_SHORT · discLabel): 차체 해치백,
 *             구동 4WD / 2WD (the unchecked terms - the X3 details carry no drive), 인승 '7인승', 배기량 '2.2'
 *             (ccLabel), 적재함 더블캡 · 탑차 · 윙바디 · 덤프 · 냉동·냉장탑.
 *
 * The label is '<차종·세대> | <하위군>' (no ' | …' when the inquiry names no 하위군) - the same 차종·세대 › 하위군 order
 * as the AAA group of a hit ('기아 쏘렌토 › 신형쏘렌토(MQ4) · 디젤 A/T › 4WD · 7인승'). Internal: the screen and the
 * deal's snapshot only, never a customer text.
 */
import type { Inquiry } from "@crm/contracts";
import { MAKE_ALIASES, MODEL_ALIASES } from "../parser/aliases.js";
import { GENERATION_TABLE } from "../parser/generation-table.js";
import type { GenerationTableEntry, GenerationTableFamily } from "../parser/generations.js";
import { ccLabel, normMaker } from "./groups.js";
import { canonicalMakes, canonicalModels } from "./lots.js";
import { uncheckedTerms, withSpec } from "./targeting.js";

export interface InquiryTarget {
  /** '<차종·세대> | <하위군>', or the 차종·세대 alone. */
  label: string;
  /** 차종·세대: '기아 쏘렌토 › 4세대 쏘렌토 (MQ4) · 디젤'. */
  node: string;
  /** The 하위군 the inquiry names ('4WD · 7인승 · 2.2'); null = none. */
  sub: string | null;
}

/** The deal's copy of the label (crm_deals.target) is at most this long. */
export const MAX_TARGET_CHARS = 160;
/** The 차종·세대 of an inquiry that names no vehicle (the screen does not make a deal title of it - Index.html TARGET_NONE). */
export const TARGET_NONE = "차종 지정 없음";

const HANGUL = /[가-힣]/u;
const FUEL_KO: Readonly<Record<string, string>> = { diesel: "디젤", gasoline: "가솔린", hybrid: "하이브리드", electric: "전기", lpg: "LPG", hydrogen: "수소" };
const TRANS_KO: Readonly<Record<string, string>> = { auto: "A/T", manual: "M/T" };
const CLASS_KO: Readonly<Record<string, string>> = { suv: "SUV", sedan: "세단", hatchback: "해치백", light: "경차", truck: "화물", van: "승합", coupe: "쿠페" };
/** uncheckedTerms labels that are a 하위군 value: 구동 and 적재함. */
const DRIVE: Readonly<Record<string, string>> = { "4WD": "4WD", AWD: "4WD", "2WD": "2WD" };
const CARGO: Readonly<Record<string, string>> = { "double cab": "더블캡", "box body": "탑차", "wing body": "윙바디", "dump body": "덤프", refrigerated: "냉동·냉장탑" };

/** The first Korean spelling an alias table gives a canonical name. */
const koreanAlias = (table: ReadonlyArray<readonly [string, string]>, canon: string): string | null => table.find(([alias, c]) => c === canon && HANGUL.test(alias))?.[0] ?? null;

/** A canonical model the generation table does not hold: its Korean spelling, else the name itself (K5, G70, Camry). */
function modelName(canon: string): string {
  const ko = koreanAlias(MODEL_ALIASES, canon);
  if (ko) return ko;
  return /\d/u.test(canon) ? canon.toUpperCase() : canon.replace(/(^|[\s-])(\p{Ll})/gu, (_m, sep: string, ch: string) => sep + ch.toUpperCase());
}

const makerName = (canon: string): string => normMaker(koreanAlias(MAKE_ALIASES, canon) ?? canon) || canon;

/** The table family a canonical model names as a whole, or whose generations it is. */
const tableFamily = (canon: string): GenerationTableFamily | null =>
  GENERATION_TABLE.find((f) => f.names.includes(canon)) ?? GENERATION_TABLE.find((f) => f.generations.some((g) => g.families.includes(canon))) ?? null;

const familyTitle = (canon: string): string => {
  const f = tableFamily(canon);
  return f ? `${f.maker} ${f.family}` : modelName(canon);
};

/** A generation (or one phase of it) by its name and code: '4세대 쏘렌토 (MQ4)', '더 뉴 쏘렌토 (MQ4)', '그랜저 IG'. */
function generationName(fam: GenerationTableFamily, e: GenerationTableEntry, stems: ReadonlySet<string>): string {
  const stemOf = (s: string) => `${fam.maker}|${fam.family}|${s}`;
  const withCode = (name: string) => (new RegExp(`(^|[^A-Za-z0-9])${e.code}([^A-Za-z0-9]|$)`, "iu").test(name) ? name : `${name} (${e.code})`);
  const all = e.phases.flatMap((p) => p.lot.map(stemOf));
  const mine = all.filter((s) => stems.has(s));
  if (mine.length && mine.length < all.length) {
    const phase = e.phases.find((p) => p.lot.length === mine.length && p.lot.every((s) => stems.has(stemOf(s))));
    const name = phase?.ko.find((k) => k.replace(/\s/gu, "") !== fam.family.replace(/\s/gu, ""));
    if (name) return withCode(name);
  }
  return withCode(e.name_ko);
}

/** 차종·세대 of each requested generation, by family. */
function generationNodes(q: Pick<Inquiry, "generations">): Array<{ family: string; text: string }> {
  const out: Array<{ family: string; text: string }> = [];
  for (const g of q.generations ?? []) {
    const stems = new Set(g.stems);
    const hits: Array<{ fam: GenerationTableFamily; e: GenerationTableEntry }> = [];
    for (const fam of GENERATION_TABLE) {
      for (const e of fam.generations) if (e.families.includes(g.family) && g.codes.includes(e.code)) hits.push({ fam, e });
    }
    if (!hits.length) {
      out.push({ family: g.family, text: `${familyTitle(g.family)} › ${g.term}` });
      continue;
    }
    const fam = hits[0]!.fam;
    const names = hits.map((h) => generationName(h.fam, h.e, stems));
    out.push({ family: g.family, text: `${fam.maker} ${fam.family} › ${names.join(" / ")}${g.ambiguous ? " (세대 모호)" : ""}` });
  }
  return out;
}

/** The 차종·세대 part (without fuel and transmission). */
function nodeOf(q: Inquiry): string {
  const gens = generationNodes(q);
  const genFamilies = new Set(gens.map((g) => g.family));
  // the models the inquiry names (not the children a family name covers), less those a generation already gives; a
  // generation word the table cannot resolve ("1세대 카니발") is no 전 세대 - the search does not widen to it either
  const models = canonicalModels(q.models).names.filter((m) => !genFamilies.has(m) && !gens.some((g) => tableFamily(g.family) !== null && tableFamily(g.family) === tableFamily(m)));
  const unknownGen = new Map<string, string[]>();
  for (const term of q.generations_unresolved ?? []) {
    for (const m of canonicalModels([term]).names) unknownGen.set(m, [...(unknownGen.get(m) ?? []), term]);
  }
  const parts = [...gens.map((g) => g.text), ...models.map((m) => `${familyTitle(m)} › ${unknownGen.has(m) ? `${unknownGen.get(m)!.join(" / ")} (세대 미확인)` : "전 세대"}`)];
  if (parts.length) return [...new Set(parts)].join(" / ");
  if (q.spec?.name) return [q.spec.maker, q.spec.name].filter(Boolean).join(" ");
  const makes = canonicalMakes(q.makes).names;
  if (makes.length) return `${makes.map(makerName).join(" · ")} 전 차종`;
  const classes = [...new Set(q.body_types.map((b) => CLASS_KO[b.trim().toLowerCase()]).filter((x): x is string => !!x))];
  if (uncheckedTerms(q.text).includes("light car") && !classes.includes("경차")) classes.push("경차");
  if (classes.length) return `차급 ${classes.join(" · ")}`;
  const unresolved = [...(q.models_unresolved ?? []), ...(q.generations_unresolved ?? [])];
  if (unresolved.length) return `확인 안 된 이름 ${unresolved.join(", ")}`;
  return TARGET_NONE;
}

/** The 하위군 values the inquiry names, in AAA's key order (차체 · 구동 · 인승 · 배기량 · 적재함). */
function subOf(q: Inquiry): string | null {
  const terms = uncheckedTerms(q.text);
  const hatch = q.body_types.some((b) => b.trim().toLowerCase() === "hatchback") ? "해치백" : null;
  const drive = [...new Set(terms.map((t) => DRIVE[t]).filter((x): x is string => !!x))].join("/") || null;
  const s = q.seats;
  const seatsN = s ? [s.values?.length ? `${s.values.join("/")}인승` : null, s.min !== undefined ? `${s.min}인승 이상` : null, s.max !== undefined ? `${s.max}인승 이하` : null].filter(Boolean).join(", ") : "";
  const seats = seatsN || null;
  const cc = ccLabel(q.displacement_cc ?? null) || null;
  const cargo = [...new Set(terms.map((t) => CARGO[t]).filter((x): x is string => !!x))].join(" ") || null;
  const parts = [hatch, drive, seats, cc, cargo].filter((x): x is string => !!x);
  return parts.length ? parts.join(" · ") : null;
}

/** The 탐색 대상 of a parsed inquiry (a form's 9 details read as targeting reads them - withSpec). */
export function inquiryTarget(inquiry: Inquiry): InquiryTarget {
  const q = withSpec(inquiry);
  const fuels = [...new Set(q.fuels.map((f) => FUEL_KO[f.trim().toLowerCase()]).filter((x): x is string => !!x))];
  const trans = [...new Set(q.transmissions.map((t) => TRANS_KO[t.trim().toLowerCase()]).filter((x): x is string => !!x))];
  const ft = [fuels.join("/"), trans.join("/")].filter(Boolean).join(" ");
  const node = `${nodeOf(q)}${ft ? ` · ${ft}` : ""}`;
  const sub = subOf(q);
  return { label: sub ? `${node} | ${sub}` : node, node, sub };
}

/** The label cut to the deal's column (crm_deals.target, 160 characters) - '…' where it was cut. */
export function targetSnapshot(label: string): string {
  const chars = Array.from(label.trim());
  return chars.length <= MAX_TARGET_CHARS ? chars.join("") : `${chars.slice(0, MAX_TARGET_CHARS - 1).join("")}…`;
}
