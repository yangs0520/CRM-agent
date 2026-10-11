/**
 * 차종·세대 scope of an inquiry (AAA_SEARCH_CONTRACT §2.3): the generations a text names, read against the generation
 * table (./generation-table.ts) and resolved to the collector's `제조사|차종|세대` stems.
 *
 *   bare model                     the whole family - no generation entry (unchanged)
 *   code next to the family        "쏘렌토 MQ4", "그랜저IG", "IG 그랜저", "5시리즈 G30" -> every phase of that generation;
 *                                  a two-letter code (IG, DM, AD …) or a code the table lists as short only right next
 *                                  to the family name, glued or upper-case ("싼타페 가격 DM 주세요" is no generation)
 *   code alone                     only with a digit, 3+ characters, unique in the table, no model name and no other
 *                                  maker named (MQ4, GN7, W213, F10); "IG" alone never, "마쯔다 MX5" never (it stays an
 *                                  unresolved name)
 *   code that is a model name      "7시리즈 G70" (the 7 Series code, not the Genesis G70): only right next to its
 *                                  family, and the model name it spells is then no model of the inquiry (codeSpans)
 *   ordinal                        "4세대 쏘렌토", "5시리즈 7세대", "4th gen Sorento" -> that generation
 *   generation name                "올 뉴 쏘렌토", "그랜드 스타렉스", "Sorento R" -> the whole generation
 *   facelift / variant name        "쏘나타 디 엣지", "싼타페 더 프라임", "모닝 어반", "포터 II 일렉트릭" -> that phase only
 *   ambiguous name                 "더 뉴 쏘렌토", "더 뉴 K5", "올 뉴 모닝" -> the candidate whose years the inquiry year
 *                                  falls in; no year, or several or none of them -> the union, marked ambiguous (the
 *                                  approver is told "세대 모호"); never one picked silently
 *   신형 / 최신형 / 구형             relative: a soft preference (generationPref), never a scope
 *   unknown generation             an ordinal the family's table entry lacks ("1세대 카니발") or a code in the family's
 *                                  code style the table lacks ("카니발 KA5"): listed as unresolved, never dropped
 *                                  silently (the scope would widen to the whole family)
 *
 * The table holds public names and approximate years only; a test keeps it free of counts.
 */
import type { GenerationScope } from "@crm/contracts";
import { escapeRegExp } from "../pyre.js";
import { MAKE_ALIASES, MODEL_ALIASES } from "./aliases.js";
import { GENERATION_TABLE } from "./generation-table.js";

export interface GenerationTablePhase {
  id: string;
  years: readonly [number | null, number | null];
  /** Public marketing names, Korean and English. */
  ko: readonly string[];
  en: readonly string[];
  /** The 세대 strings the collector writes for the phase (several per fuel). */
  lot: readonly string[];
}
export interface GenerationTableEntry {
  code: string;
  alt: readonly string[];
  ordinal: number;
  /** CRM canonical models (MODEL_ALIASES) of the generation. */
  families: readonly string[];
  name_ko: string;
  name_en: string;
  years: readonly [number, number | null];
  phases: readonly GenerationTablePhase[];
}
export interface GenerationTableFamily {
  maker: string;
  /** The collector's 차종 (family) name. */
  family: string;
  family_en: string;
  /** CRM canonicals naming the collector family as a whole. */
  names: readonly string[];
  /** Codes that never resolve without the family name next to them. */
  short: readonly string[];
  generations: readonly GenerationTableEntry[];
}

interface Target {
  fam: GenerationTableFamily;
  gen: GenerationTableEntry;
  /** null = the whole generation. */
  phase: GenerationTablePhase | null;
}
interface Reading {
  targets: Target[];
  /** The words read, as the inquiry wrote them (lower case). */
  term: string;
}
interface Span {
  start: number;
  end: number;
  canon: string;
}

const isAscii = (s: string): boolean => /^[\x00-\x7F]*$/.test(s);
/** Compact comparison key: NFKC, lower case, no spaces or symbols (the collector's nkey). */
const nk = (s: string): string =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s()[\]{}<>·.,\-_/+'"`~!@#$%^&*=:;|\\?]/g, "");
/** Roman numerals and digits of a line name read the same (포터 II = 포터2, 봉고 III = 봉고3). */
const ROMAN = (s: string): string => s.replace(/iii|ⅲ/g, "3").replace(/ii|ⅱ/g, "2");
const stripParen = (s: string): string => s.replace(/\s*\([^)]*\)\s*/g, " ").trim();

/** A name as a pattern on the lower-cased text: spaces optional between Korean parts, 디/더 올뉴 alike, II = 2. */
function namePattern(name: string): RegExp {
  const tokens = name.toLowerCase().split(/\s+/).filter(Boolean);
  const body = tokens
    .map((t, i) => {
      if (i === 0 && (t === "디" || t === "더") && tokens[1] === "올") return "(?:디|더)";
      if (t === "ii" || t === "ⅱ") return "(?:ii|ⅱ|2)";
      if (t === "iii" || t === "ⅲ") return "(?:iii|ⅲ|3)";
      return escapeRegExp(t);
    })
    .join(isAscii(name) ? String.raw`[\s-]+` : String.raw`\s*`);
  // a Latin letter or digit at either end never continues a word ("K9" not in "K900"); a Hangul end may be glued
  const before = /^[a-z0-9]/i.test(name) ? "(?<![a-z0-9])" : "";
  const after = /[a-z0-9ⅱⅲ]$/i.test(name) ? "(?![a-z0-9])" : "";
  return new RegExp(`${before}${body}${after}`, "gu");
}

const aliasPattern = (alias: string): RegExp =>
  isAscii(alias) ? new RegExp(`(?<![a-z0-9])${escapeRegExp(alias)}(?![a-z0-9])`, "gu") : /^[a-z0-9]/u.test(alias) ? new RegExp(`(?<![a-z0-9])${escapeRegExp(alias)}`, "gu") : new RegExp(escapeRegExp(alias), "gu");

interface Index {
  /** Canonical -> the table families it names (as a whole or through one of their generations). */
  byCanon: Map<string, GenerationTableFamily[]>;
  /** Code (lower case, alt codes too) -> its pattern and the generations carrying it. */
  codes: Map<string, { re: RegExp; targets: Target[] }>;
  /** Marketing names, longest first, with what each names. */
  names: Array<{ re: RegExp; targets: Target[] }>;
  /** Every model alias, longest first (family spans in the text). */
  aliases: Array<{ re: RegExp; canon: string }>;
  aliasKeys: Set<string>;
  /** Every make alias, longest first, with its canonical make. */
  makes: Array<{ re: RegExp; canon: string }>;
}

let index: Index | null = null;

function buildIndex(): Index {
  const byCanon = new Map<string, GenerationTableFamily[]>();
  const codeTargets = new Map<string, Target[]>();
  const names = new Map<string, { name: string; targets: Target[] }>();
  const aliasKeys = new Set([...MODEL_ALIASES, ...MAKE_ALIASES].map(([a]) => nk(a)));
  const add = <K, V>(m: Map<K, V[]>, k: K, v: V) => m.set(k, [...(m.get(k) ?? []).filter((x) => x !== v), v]);
  for (const fam of GENERATION_TABLE) {
    for (const c of fam.names) add(byCanon, c, fam);
    const famKeys = new Set([nk(fam.family), ...fam.family_en.split("/").map((x) => nk(stripParen(x))), ...MODEL_ALIASES.filter(([, c]) => fam.names.includes(c)).map(([a]) => nk(a))]);
    for (const gen of fam.generations) {
      for (const c of gen.families) add(byCanon, c, fam);
      for (const code of [gen.code, ...gen.alt]) add(codeTargets, code.toLowerCase(), { fam, gen, phase: null });
      const genCodes = [gen.code, ...gen.alt].map((c) => c.toLowerCase());
      const genKeys = new Set([...famKeys, ...MODEL_ALIASES.filter(([, c]) => gen.families.includes(c)).map(([a]) => nk(a))]);
      const genNames = new Set([nk(stripParen(gen.name_ko)), nk(stripParen(gen.name_en))]);
      for (const phase of gen.phases) {
        for (const name of [...phase.ko, ...phase.en]) {
          const key = ROMAN(nk(name));
          if (!usableName(name, key, genKeys, genCodes, aliasKeys)) continue;
          // a phase name that is also the generation's own name ("올 뉴 쏘렌토", "그랜드 스타렉스") names the generation
          const target: Target = { fam, gen, phase: genNames.has(nk(name)) ? null : phase };
          const e = names.get(key) ?? { name, targets: [] };
          if (!e.targets.some((t) => t.gen === target.gen && t.phase === target.phase)) e.targets.push(target);
          names.set(key, e);
        }
      }
    }
  }
  const aliases = MODEL_ALIASES.map((a, i) => [a, i] as const)
    .sort((x, y) => y[0][0].length - x[0][0].length || x[1] - y[1])
    .map(([[alias, canon]]) => ({ re: aliasPattern(alias), canon }));
  const sortedNames = [...names.values()].sort((a, b) => b.name.length - a.name.length).map((e) => ({ re: namePattern(e.name), targets: e.targets }));
  const codes = new Map([...codeTargets].map(([code, targets]) => [code, { re: new RegExp(`(?<![a-z0-9])${escapeRegExp(code)}(?![a-z0-9])`, "gu"), targets }] as const));
  const makes = [...MAKE_ALIASES].sort((x, y) => y[0].length - x[0].length).map(([alias, canon]) => ({ re: aliasPattern(alias), canon }));
  return { byCanon, codes, names: sortedNames, aliases, aliasKeys, makes };
}

/** The Hyundai group's premium make files lots under either name (targeting GENESIS_MODELS): one maker here. */
const makeGroup = (canon: string): string => (canon === "genesis" ? "hyundai" : canon);

/** The canonical make of a table family's maker ("현대" -> hyundai, "KG모빌리티" -> kgm). */
function tableMake(fam: GenerationTableFamily): string {
  const low = fam.maker.toLowerCase();
  return makeGroup(MAKE_ALIASES.find(([alias]) => alias === low)?.[1] ?? low);
}

/** The makes a text names (canonical, Genesis read as Hyundai), longest alias first. */
function namedMakes(text: string, ix: Index): Set<string> {
  const out = new Set<string>();
  let rest = text;
  for (const { re, canon } of ix.makes) {
    rest = rest.replace(re, (m: string) => {
      out.add(makeGroup(canon));
      return " ".repeat(m.length);
    });
  }
  return out;
}

/**
 * Whether a marketing name can name a generation or phase on its own: not the family name or a model or make alias
 * ("쏘렌토", "ix35", "렉스턴 스포츠", "Genesis"), not the line name with its number (포터2, Bongo III), not a family +
 * code or an ordinal (the code and ordinal rules read those), not a relative 신형 name, and no English name that opens
 * with an everyday word ("The New Sorento", "the K9" read as plain English; 더 뉴 / 더 K9 in Korean do count).
 */
function usableName(name: string, key: string, famKeys: ReadonlySet<string>, codes: readonly string[], aliasKeys: ReadonlySet<string>): boolean {
  if (famKeys.has(key) || famKeys.has(nk(name)) || aliasKeys.has(nk(name))) return false;
  if (/^신형|최신형/.test(name) || /\d\s*세대|\d(?:st|nd|rd|th)\s+gen/i.test(name)) return false;
  if (isAscii(name) && /^(?:the|new|all)\s/i.test(name)) return false;
  for (const f of famKeys) {
    if (!f || !key.includes(f)) continue;
    const rest = key.replace(f, "");
    if (/^[0-9]$/.test(rest) || codes.includes(rest)) return false;
  }
  return true;
}

const tableIndex = (): Index => (index ??= buildIndex());

/** The model-alias spans of a text, longest alias first with its matches blanked (레이 never inside 트레일블레이저). */
function aliasSpans(text: string, ix: Index): Span[] {
  const spans: Span[] = [];
  let rest = text;
  for (const { re, canon } of ix.aliases) {
    rest = rest.replace(re, (m: string, offset: number) => {
      spans.push({ start: offset, end: offset + m.length, canon });
      return " ".repeat(m.length);
    });
  }
  return spans.sort((a, b) => a.start - b.start);
}

const blank = (text: string, start: number, end: number): string => text.slice(0, start) + " ".repeat(end - start) + text.slice(end);

/** The gap between two spans when only spaces, hyphens or brackets sit between them (or they overlap); null otherwise. */
function gap(text: string, a: { start: number; end: number }, b: { start: number; end: number }, max: number): number | null {
  if (a.start < b.end && b.start < a.end) return 0;
  const [first, second] = a.end <= b.start ? [a, b] : [b, a];
  const between = text.slice(first.end, second.start);
  return between.length <= max && /^[\s\-()[\]]*$/u.test(between) ? between.length : null;
}

const familyOf = (t: Target, canon: string): boolean => t.gen.families.includes(canon) || t.fam.names.includes(canon);

export interface GenerationReadingOptions {
  /** The text in its original casing, position for position (a two-letter code with a space before it must be upper case). */
  cased?: string | null;
  year_min?: number | null;
  year_max?: number | null;
}

/**
 * The generations a lower-cased text names (see the module comment), as `ModelScope.generations`: one entry per
 * reading and CRM family, with the stems of the generation (or phase), its codes, approximate years, the words read
 * and whether an ambiguous name stayed unresolved. Empty when the text names none.
 */
export function readGenerations(low: string, opts: GenerationReadingOptions = {}): GenerationScope[] {
  return readGenerationsDetailed(low, opts).generations;
}

export interface GenerationReading {
  generations: GenerationScope[];
  /** Generation words the table cannot resolve ("1세대 카니발", "카니발 ka5"), as written (lower case). */
  unresolved: string[];
  /** Where a code that is also a model name was read as a generation of another family ("7시리즈 G70"). */
  codeSpans: Array<{ start: number; end: number }>;
}

/** readGenerations with the unresolved generation words and the code spans that are no model names. */
export function readGenerationsDetailed(low: string, opts: GenerationReadingOptions = {}): GenerationReading {
  const ix = tableIndex();
  const spans = aliasSpans(low, ix).filter((s) => ix.byCanon.has(s.canon));
  const named = new Set(spans.map((s) => s.canon));
  const makes = namedMakes(low, ix);
  const readings: Reading[] = [];
  const unresolved: string[] = [];
  const codeSpans: Array<{ start: number; end: number }> = [];
  let rest = low;
  // names first, longest first ("더 뉴 스포티지 R" before "더 뉴 스포티지" before "뉴 스포티지")
  for (const { re, targets } of ix.names) {
    for (const m of rest.matchAll(re)) readings.push({ targets, term: low.slice(m.index, m.index + m[0].length).trim() });
    rest = rest.replace(re, (m: string) => " ".repeat(m.length));
  }
  // codes next to their family, or alone when distinctive
  for (const [code, { re, targets: all }] of ix.codes) {
    for (const m of rest.matchAll(re)) {
      const at = { start: m.index, end: m.index + m[0].length };
      const upper = !!opts.cased && opts.cased.length === low.length && /^[A-Z0-9]+$/.test(opts.cased.slice(at.start, at.end));
      // a code that is also a model name ("G70") counts only right next to its family, like a short code
      const model = ix.aliasKeys.has(code);
      const hits = all.filter((t) =>
        spans.some((s) => {
          if (!familyOf(t, s.canon)) return false;
          const short = code.length < 3 || t.fam.short.some((c) => c.toLowerCase() === code);
          if (!short && !model) return true;
          const g = gap(low, s, at, 2);
          return g !== null && (g === 0 || upper || !short);
        }),
      );
      // alone: no model of the code's family named, and no maker other than the table's ("마쯔다 MX5" is no Santa Fe)
      const alone =
        !hits.length &&
        !all.some((t) => t.gen.families.some((c) => named.has(c))) &&
        all.length === 1 &&
        code.length >= 3 &&
        /\d/.test(code) &&
        !all[0]!.fam.short.some((c) => c.toLowerCase() === code) &&
        !model &&
        (!makes.size || makes.has(tableMake(all[0]!.fam)));
      const targets = hits.length ? hits : alone ? all : [];
      if (!targets.length) continue;
      readings.push({ targets, term: low.slice(at.start, at.end) });
      if (model) codeSpans.push(at);
      rest = blank(rest, at.start, at.end);
    }
  }
  // a code in the code style of a named family the table lacks ("카니발 KA5": KA4 is the table's): unresolved
  for (const m of rest.matchAll(/(?<![a-z0-9])([a-z]{1,3})(\d{1,3})(?![a-z0-9])/gu)) {
    const at = { start: m.index, end: m.index + m[0].length };
    if (ix.aliasKeys.has(m[0])) continue;
    const near = spans.filter((s) => gap(low, s, at, 2) !== null);
    const styled = near.some((s) =>
      (ix.byCanon.get(s.canon) ?? []).some((fam) =>
        fam.generations.some((gen) => (gen.families.includes(s.canon) || fam.names.includes(s.canon)) && [gen.code, ...gen.alt].some((c) => codeStyle(c) === codeStyle(m[0]))),
      ),
    );
    if (styled) unresolved.push(termWith(low, at, near));
  }
  // ordinals next to their family: "4세대 쏘렌토", "5시리즈(7세대)", "4th gen Sorento"
  for (const m of rest.matchAll(/(?<![\p{Nd}.,])(\d{1,2})\s*세대|(?<![a-z0-9])(\d{1,2})(?:st|nd|rd|th)[\s-]*gen(?:eration)?(?![a-z])/gu)) {
    const n = Number(m[1] ?? m[2]);
    const at = { start: m.index, end: m.index + m[0].length };
    const near = spans.filter((s) => gap(low, s, at, 3) !== null);
    const targets = near.flatMap((s) => (ix.byCanon.get(s.canon) ?? []).flatMap((fam) => fam.generations.filter((gen) => gen.ordinal === n && (gen.families.includes(s.canon) || fam.names.includes(s.canon))).map((gen) => ({ fam, gen, phase: null }))));
    if (targets.length) readings.push({ targets: dedupe(targets), term: low.slice(at.start, at.end) });
    else if (near.length) unresolved.push(termWith(low, at, near)); // "1세대 카니발": an ordinal the table lacks
  }
  return { generations: scopes(consolidate(readings.map((r) => byYear(r, opts)))), unresolved: [...new Set(unresolved)], codeSpans };
}

/** A code's style: its letters and the number of its digits ("KA4" and "KA5" alike, "HG" and "HG300" not). */
const codeStyle = (code: string): string => code.toLowerCase().replace(/\d/g, "#");

/** The words of an unresolved generation with the family name next to it ("1세대 카니발", "카니발 ka5"). */
function termWith(low: string, at: { start: number; end: number }, near: readonly Span[]): string {
  const start = Math.min(at.start, ...near.map((s) => s.start));
  const end = Math.max(at.end, ...near.map((s) => s.end));
  return low.slice(start, end).replace(/\s+/g, " ").trim();
}

const dedupe = (ts: readonly Target[]): Target[] => ts.filter((t, i) => ts.findIndex((x) => x.gen === t.gen && x.phase === t.phase) === i);

const span = (t: Target): readonly [number | null, number | null] => (t.phase && (t.phase.years[0] !== null || t.phase.years[1] !== null) ? t.phase.years : t.gen.years);

/** An ambiguous reading narrowed to the candidates the inquiry year falls in, when that leaves exactly one. */
function byYear(r: Reading, o: GenerationReadingOptions): Reading & { ambiguous: boolean } {
  if (r.targets.length <= 1) return { ...r, ambiguous: false };
  const lo = o.year_min ?? null;
  const hi = o.year_max ?? null;
  if (lo === null && hi === null) return { ...r, ambiguous: true };
  const fits = r.targets.filter((t) => {
    const [s, e] = span(t);
    return (hi === null || s === null || s <= hi) && (lo === null || e === null || e >= lo);
  });
  return fits.length === 1 ? { ...r, targets: fits, ambiguous: false } : { ...r, ambiguous: true };
}

/**
 * Readings of one family together: an ambiguous name keeps only the candidates inside a generation the text names
 * otherwise ("MQ4 더 뉴 쏘렌토" -> the MQ4 facelift), and a whole generation gives way to a phase of it named as well.
 */
function consolidate(readings: Array<Reading & { ambiguous: boolean }>): Array<Reading & { ambiguous: boolean }> {
  const exact = new Set(readings.filter((r) => !r.ambiguous).flatMap((r) => r.targets.map((t) => t.gen)));
  const narrowed = readings.map((r) => {
    if (!r.ambiguous) return r;
    const inside = r.targets.filter((t) => exact.has(t.gen));
    return inside.length ? { ...r, targets: inside, ambiguous: dedupe(inside).length > 1 } : r;
  });
  const phased = new Set(narrowed.filter((r) => !r.ambiguous && r.targets.every((t) => t.phase)).flatMap((r) => r.targets.map((t) => t.gen)));
  return narrowed.filter((r) => r.ambiguous || !r.targets.every((t) => !t.phase && phased.has(t.gen)));
}

function scopes(readings: ReadonlyArray<Reading & { ambiguous: boolean }>): GenerationScope[] {
  const out: GenerationScope[] = [];
  for (const r of readings) {
    const families = [...new Set(r.targets.flatMap((t) => t.gen.families))];
    for (const family of families) {
      const mine = r.targets.filter((t) => t.gen.families.includes(family));
      const stems = [...new Set(mine.flatMap((t) => (t.phase ? [t.phase] : t.gen.phases).flatMap((p) => p.lot.map((s) => `${t.fam.maker}|${t.fam.family}|${s}`))))];
      const years = mine.map(span);
      const start = Math.min(...years.map((y, i) => y[0] ?? mine[i]!.gen.years[0]));
      const end = years.some((y) => y[1] === null) ? null : Math.max(...years.map((y) => y[1]!));
      const scope: GenerationScope = { family, stems, codes: [...new Set(mine.map((t) => t.gen.code))], years: [start, end], term: r.term, ambiguous: r.ambiguous && mine.length > 1 };
      if (!out.some((s) => s.family === scope.family && s.stems.join("\u0000") === scope.stems.join("\u0000") && s.codes.join() === scope.codes.join())) out.push(scope);
    }
  }
  return out;
}

/** 신형 / 최신형 / latest model -> newer, 구형 / older model -> older (first word wins); a soft tie-break, never a scope. */
export function generationPref(low: string): "newer" | "older" | undefined {
  const m = /최신형|신형|(?<![a-z])(?:latest|newest)\s+(?:model|generation|gen)(?![a-z])|구형|(?<![a-z])(?:older|old)\s+(?:model|generation|gen)(?![a-z])/u.exec(low);
  if (!m) return undefined;
  return /구형|old/u.test(m[0]) ? "older" : "newer";
}

/** The table generation of a lot (lotGeneration); `phase` = the 세대 string names one phase of it, `phase_id` which one. */
export interface LotGeneration {
  code: string;
  years: readonly [number, number | null];
  family: string;
  phase: boolean;
  phase_id: string | null;
}

/**
 * The table generation of a lot from its 차종·세대 stem (제조사|차종|세대): the phase whose collector 세대 string it is;
 * else the generation whose code the 세대 is or holds in brackets ("더 뉴K5 하이브리드(DL3)"), or whose ordinal it
 * holds ("7시리즈(7세대)") - unique within the CRM `family` (listingModel of the lot) when given. Null when the table
 * does not know it.
 */
export function lotGeneration(stem: string, family?: string | null): LotGeneration | null {
  const [maker = "", collectorFamily = "", gen = ""] = stem.split("|");
  const g = nk(gen);
  if (!g) return null;
  const fams = GENERATION_TABLE.filter((fam) => nk(fam.family) === nk(collectorFamily) && (!maker || nk(fam.maker) === nk(maker)));
  const gens = fams.flatMap((fam) => fam.generations.filter((e) => !family || e.families.includes(family)));
  const out = (e: GenerationTableEntry, phase: GenerationTablePhase | null): LotGeneration => ({ code: e.code, years: e.years, family: e.families[0]!, phase: !!phase, phase_id: phase?.id ?? null });
  for (const e of gens) {
    const phase = e.phases.find((p) => p.lot.some((s) => nk(s) === g));
    if (phase) return out(e, phase);
  }
  const codes = (e: GenerationTableEntry): string[] => [e.code, ...e.alt].map(nk);
  const byCode = gens.find((e) => codes(e).includes(g));
  if (byCode) return out(byCode, null);
  const bracketed = [...gen.matchAll(/\(([^)]*)\)/g)].map((m) => nk(m[1]!)).filter(Boolean);
  const inBrackets = gens.filter((e) => codes(e).some((c) => bracketed.includes(c)));
  if (inBrackets.length === 1) return out(inBrackets[0]!, null);
  const ord = /(\d{1,2})\s*세대/u.exec(gen);
  const byOrdinal = ord ? gens.filter((e) => e.ordinal === Number(ord[1])) : [];
  return byOrdinal.length === 1 ? out(byOrdinal[0]!, null) : null;
}

/**
 * The stems of a whole table generation (`제조사|차종|세대` of every phase and fuel), by its code and the CRM family;
 * null when the table does not hold it. A scope with all of them names the generation, fewer a phase of it.
 */
export function generationStems(family: string, code: string): string[] | null {
  const c = nk(code);
  for (const fam of GENERATION_TABLE) {
    for (const e of fam.generations) {
      if (e.families.includes(family) && [e.code, ...e.alt].some((x) => nk(x) === c)) return e.phases.flatMap((p) => p.lot.map((s) => `${fam.maker}|${fam.family}|${s}`));
    }
  }
  return null;
}
