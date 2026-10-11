/**
 * Structured conditions of an inquiry (R3, encoding-design §6 with the verify-encoding corrections): colour
 * groups, options, seats and the accident policy. Read from the lower-cased text the rule parser reads
 * (contact details blanked, positions in code points) - never from the copy with the model stop phrases
 * blanked, where 그레이 is gone because it holds 레이 (Ray). Each reader sets its field only when the text
 * names it, so an inquiry without such words keeps its shape (the parser goldens compare whole inquiries).
 *
 * Need words decide how hard a wish is: "만 / only / только / 필수 / must" make a colour or an option a filter
 * (`must`), "말고 / except / no / кроме" exclude a colour, "없어도 / not necessary / не обязательно" drop an
 * option; anything else is a preference (`prefer`). A requirement the customer waives ("7인승 아니어도 됩니다",
 * "무사고 아니어도 됨") is no requirement - for the accident it is the explicit `any`.
 */
import type { AccidentPolicy, AccidentWish, ColorGroup, ColorWish, Inquiry, OptionWish, SeatsWish } from "@crm/contracts";
import { escapeRegExp } from "../pyre.js";
import { COLOR_ALIASES, COLOR_FINISHES, COLOR_STOP_PHRASES, OPTION_ALIASES, OPTION_CODES } from "./aliases.js";

/** A requirement the customer waives right after naming it: "무사고 아니어도 됩니다", "4WD 필요 없어요", "accident-free not required". */
export const WAIVED_AFTER_RE =
  /^\s*(?:차량?)?\s*(?:이|가|은|는|도)?\s*(?:아니어도|아니여도|아니라도|아녀도|필요\s*없|상관\s*없|무관|(?:(?:is|are)\s+not|(?:is|are)n['’]t|not)\s+(?:required|needed|necessary|important|a\s+must)|(?:is\s+)?optional)/u;
/** ... or right before it: "no need for 4WD", "we don't need accident-free". */
export const WAIVED_BEFORE_RE = /(?:no\s+need\s+(?:for\s+)?|(?:do|does)(?:\s+not|n['’]t)\s+(?:need|have\s+to\s+be)\s+|not\s+necessarily\s+)$/u;

const waived = (text: string, start: number, end: number): boolean => WAIVED_AFTER_RE.test(text.slice(end)) || WAIVED_BEFORE_RE.test(text.slice(0, start));

type Aliases = ReadonlyArray<readonly [string, string]>;
interface Hit {
  canon: string;
  start: number;
  end: number;
}

const isAscii = (s: string): boolean => /^[\x00-\x7F]*$/.test(s);
const CYRILLIC_RE = /\p{Script=Cyrillic}/u;

/** ASCII aliases as whole words, Cyrillic ones as whole words (their endings are listed), Korean ones anywhere; a space may be any run of spaces. */
function wordPattern(alias: string): RegExp {
  const body = escapeRegExp(alias).replace(/ /g, isAscii(alias) || CYRILLIC_RE.test(alias) ? String.raw`\s+` : String.raw`\s*`);
  if (isAscii(alias)) return new RegExp(`(?<![a-z0-9])${body}(?![a-z0-9])`, "gu");
  if (CYRILLIC_RE.test(alias)) return new RegExp(`(?<!\\p{Script=Cyrillic})${body}(?!\\p{Script=Cyrillic})`, "gu");
  return new RegExp(body, "gu");
}

/** Every alias occurrence, longer aliases first with their matches blanked (블랙 inside 오로라블랙펄 once, 파노라마 썬루프 never also 썬루프). */
function findHits(text: string, aliases: Aliases): Hit[] {
  const hits: Hit[] = [];
  let rest = text;
  const ordered = aliases.map((a, i) => [a, i] as const).sort((x, y) => y[0][0].length - x[0][0].length || x[1] - y[1]);
  for (const [[alias, canon]] of ordered) {
    rest = rest.replace(wordPattern(alias), (m: string, offset: number) => {
      hits.push({ canon, start: offset, end: offset + m.length });
      return " ".repeat(m.length);
    });
  }
  return hits.sort((a, b) => a.start - b.start);
}

const blank = (text: string, re: RegExp): string => text.replace(re, (m) => " ".repeat(m.length));

/** Words joining the items of one list ("흰색이나 검정색", "sunroof, navi", "white or black"); a noun like 색상 may sit before the joiner. */
const JOIN_RE = /^\s*(?:색상|색|컬러|칼라)?\s*(?:,|\/|·|\+|&|및|and|or|또는|이나|나|이랑|랑|하고|과|와|или|и)?\s*$/u;
const OR_JOIN_RE = /(?:^|[\s,])(?:or|또는|или)(?=\s|$)|^\s*(?:색상|색|컬러|칼라)?\s*(?:이나|나)\s*$/u;

interface Group {
  hits: Hit[];
  start: number;
  end: number;
  /** Items joined by "or": one requirement, any of them. */
  or: boolean;
}

/** Hits next to each other with only a list joiner between them form one group. */
function groupHits(text: string, hits: readonly Hit[]): Group[] {
  const out: Group[] = [];
  for (const h of hits) {
    const last = out.at(-1);
    const gap = last ? text.slice(last.end, h.start) : null;
    if (last && gap !== null && JOIN_RE.test(gap)) {
      last.hits.push(h);
      last.end = h.end;
      last.or ||= OR_JOIN_RE.test(gap);
    } else {
      out.push({ hits: [h], start: h.start, end: h.end, or: false });
    }
  }
  return out;
}

/** The clause after `end` (to a sentence break, a comma or `limit` units, never into the next group). */
function after(text: string, end: number, stop: number, limit: number): string {
  const s = text.slice(end, Math.min(stop, end + limit));
  const b = s.search(/[.!?;\n,]/u);
  return b >= 0 ? s.slice(0, b) : s;
}

/** The clause before `start` (from a sentence break, a comma or `limit` units back, never into the previous group). */
function before(text: string, start: number, from: number, limit: number): string {
  const s = text.slice(Math.max(from, start - limit), start);
  const b = Math.max(...[".", "!", "?", ";", "\n", ","].map((c) => s.lastIndexOf(c)));
  return s.slice(b + 1);
}

// ------------------------------------------------------------------ colour (§6.1)

const COLOR_STOP_RE = new RegExp(COLOR_STOP_PHRASES.join("|"), "gu");
const COLOR_NOUN = String.raw`(?:색상|색깔|색|컬러|칼라|colou?r|цвет\p{L}*)?`;
const COLOR_MUST_AFTER = new RegExp(
  String.raw`^\s*${COLOR_NOUN}\s*(?:으로|로)?\s*(?:만(?!\s*(?:원(?![하해한할함했합])|아니))|only(?![a-z])|(?:이|가|은|는)?\s*(?:필수|must(?![a-z])|required|mandatory))`,
  "u",
);
const COLOR_MUST_BEFORE = /(?:(?<![a-z])only|только|반드시|꼭|무조건|must\s+be|has\s+to\s+be|strictly)\s*(?:in\s+|в\s+)?$/u;
const COLOR_NOT_AFTER = new RegExp(
  String.raw`^\s*${COLOR_NOUN}\s*(?:은|는|이|가|도)?\s*(?:말고|빼고|제외|아닌|싫|안\s*(?:됨|돼|되|됩|받)|불가|노노|x(?![a-z])|(?:is\s+|are\s+)?not\s+(?:ok|okay|wanted|acceptable|accepted|allowed)|(?:is\s+|are\s+)?(?:excluded|unacceptable))`,
  "u",
);
const COLOR_NOT_BEFORE = /(?:(?<![a-z])(?:no|not|except|excluding|without|anything\s+but|any\s+colou?r\s+(?:but|except)|but\s+not)\s+(?:in\s+)?|(?<!\p{Script=Cyrillic})(?:кроме|не)\s+)$/u;
const FINISH_ALIASES: Aliases = COLOR_FINISHES.map((f) => [f, "CG_WHITE"] as const);

/** Colour groups the buyer wants (`must` with "만 / only", else `prefer`) and the ones they exclude ("말고", "no red"). */
export function readColors(low: string): { colors?: ColorWish[]; colors_excluded?: ColorGroup[] } {
  const text = blank(low, COLOR_STOP_RE);
  const hues = findHits(text, COLOR_ALIASES);
  // a finish next to a hue takes the hue (오로라블랙펄, 펄 블루, pearl white); alone it is white (진주색, 펄)
  const finishes = findHits(text, FINISH_ALIASES).filter(
    (f) => !hues.some((h) => /^[\s-]?$/u.test(h.end <= f.start ? text.slice(h.end, f.start) : text.slice(f.end, h.start))),
  );
  const hits = [...hues, ...finishes].sort((a, b) => a.start - b.start);
  if (!hits.length) return {};
  const wanted: ColorWish[] = [];
  const excluded = new Set<ColorGroup>();
  let must = false;
  const groups = groupHits(text, hits);
  groups.forEach((g, i) => {
    const next = groups[i + 1]?.start ?? text.length;
    const prev = groups[i - 1]?.end ?? 0;
    const tail = after(text, g.end, next, 24);
    const head = before(text, g.start, prev, 24);
    if (COLOR_NOT_AFTER.test(tail) || COLOR_NOT_BEFORE.test(head)) {
      for (const h of g.hits) excluded.add(h.canon as ColorGroup);
      return;
    }
    if (COLOR_MUST_AFTER.test(tail) || COLOR_MUST_BEFORE.test(head)) must = true;
    for (const h of g.hits) wanted.push({ group: h.canon as ColorGroup, need: "prefer", term: low.slice(h.start, h.end) });
  });
  // a group both wanted and excluded ("blue only, not red": both chromatic) keeps the wish: four groups
  // cannot tell the two hues apart, and excluding the group would remove the colour asked for
  for (const w of wanted) excluded.delete(w.group);
  // "only" makes the wanted groups the allowed set: all of them become a filter (any of)
  const colors = wanted
    .filter((w, i) => wanted.findIndex((x) => x.group === w.group) === i)
    .map((w) => ({ ...w, need: must ? ("must" as const) : w.need }));
  return { ...(colors.length ? { colors } : {}), ...(excluded.size ? { colors_excluded: [...excluded] } : {}) };
}

// ------------------------------------------------------------------ options (§6.2)

const OPT_MUST_AFTER = /필수|있어야|반드시|꼭|무조건|(?<![a-z])(?:must|required|mandatory|needed)(?![a-z])|обязательн/u;
/** A preference word before a must word in the same clause keeps the option a preference ("썬루프 있으면 좋고 꼭 …"). */
const OPT_PREFER_AFTER = /있으면\s*좋|선호|우대|가능하면|(?<![a-z])(?:prefer\w*|ideally|if\s+possible|nice\s+to\s+have)(?![a-z])|желательно/u;
const OPT_MUST_BEFORE =
  /(?:반드시|꼭|무조건|필수(?:\s*옵션)?\s*:?|(?<![a-z])(?:must(?:\s+have)?|needs?(?:\s+to\s+have)?|required\s*:?|mandatory\s*:?)|обязательно)\s*(?:a\s+|an\s+|with\s+|с\s+)?$/u;
const OPT_DROP_AFTER =
  /없어도|없는|없이|없음|상관\s*(?:없|x)|무관|필요\s*없|안\s*(?:중요|필요)|(?<![a-z])(?:not\s+(?:necessary|required|needed|important|a\s+must)|optional|doesn['’]?t\s+matter)(?![a-z])|не\s+обязательн|без\s+разницы|не\s+важн/u;
const OPT_DROP_BEFORE = /(?:(?<![a-z])(?:no\s+need\s+(?:for\s+)?|(?:do|does)(?:\s+not|n['’]t)\s+need\s+(?:a\s+|an\s+)?|not\s+necessarily\s+|without\s+|no\s+)|без\s+)$/u;

/** Option requirements: codes from OPTION_CODES, `must` with a need word, dropped when the customer does without. */
export function readOptions(low: string): { options?: OptionWish[] } {
  const hits = findHits(low, OPTION_ALIASES);
  if (!hits.length) return {};
  const out: OptionWish[] = [];
  const groups = groupHits(low, hits);
  groups.forEach((g, i) => {
    const next = groups[i + 1]?.start ?? low.length;
    const prev = groups[i - 1]?.end ?? 0;
    const tail = after(low, g.end, next, 24);
    const head = before(low, g.start, prev, 24);
    if (OPT_DROP_AFTER.test(tail) || OPT_DROP_BEFORE.test(head)) return;
    const must = OPT_MUST_AFTER.exec(tail);
    const prefer = OPT_PREFER_AFTER.exec(tail);
    const need = (must && (!prefer || must.index < prefer.index)) || OPT_MUST_BEFORE.test(head) ? "must" : "prefer";
    // "sunroof or panorama": one requirement, any of the codes; "sunroof and navi": one each
    const parts = g.or ? [g.hits] : g.hits.map((h) => [h]);
    for (const part of parts) {
      const any_of = [...new Set(part.flatMap((h) => OPTION_CODES[h.canon] ?? []))];
      const term = part.map((h) => low.slice(h.start, h.end)).join(" / ");
      const same = out.find((o) => o.any_of.join() === any_of.join());
      if (same) same.need = same.need === "must" || need === "must" ? "must" : "prefer";
      else if (any_of.length) out.push({ any_of, need, term });
    }
  });
  return out.length ? { options: out } : {};
}

// ------------------------------------------------------------------ seats (§6.3)

const SEAT_NUMBER_WORDS: Readonly<Record<string, number>> = {
  two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
};
const N = String.raw`(?<![\p{Nd}.,])(?<a>\d{1,2})`;
/** "9인승", "7~9인승", "7 또는 9인승", "승차정원 9명", "7-seater", "12 seats", "8 passengers", "15 pax", "seven seater", "12 мест", "7-ми местный". */
const SEAT_RES: readonly RegExp[] = [
  new RegExp(String.raw`${N}(?:\s*(?<join>[~\-–]|또는|이나|나|,|/)\s*(?<b>\d{1,2}))?\s*인승`, "gu"),
  new RegExp(String.raw`승차\s*정원\s*${N}\s*(?:명|인)`, "gu"),
  new RegExp(
    String.raw`${N}(?:\s*(?<join>-|~|to|or)\s*(?<b>\d{1,2}))?(?<plus>\+)?[\s-]*(?:seaters?|seats?|passengers?|pax)(?![a-z])(?![\s-]*rows?(?![a-z]))`,
    "gu",
  ),
  new RegExp(String.raw`(?<![a-z])(?<a>${Object.keys(SEAT_NUMBER_WORDS).join("|")})(?<plus>\+)?[\s-]*(?:seaters?|seats?|passengers?)(?![a-z])(?![\s-]*rows?(?![a-z]))`, "gu"),
  new RegExp(String.raw`${N}(?:\s*-?\s*(?:ти|х|ми|и))?[\s-]*мест(?:н(?:ый|ая|ое|ые|ого|ых))?(?!\p{L})`, "gu"),
];
const SEAT_MIN_AFTER = /^\s*(?:이상|or\s+more|and\s+(?:up|above|more)|plus(?![a-z])|и\s+более)/u;
const SEAT_MAX_AFTER = /^\s*(?:이하|이내|까지|or\s+(?:less|fewer)|и\s+менее)/u;
const SEAT_MIN_BEFORE = /(?:at\s+least|min(?:imum)?|от|не\s+менее)\s*$/u;
const SEAT_MAX_BEFORE = /(?:up\s+to|max(?:imum)?|at\s+most|до|не\s+более)\s*$/u;

const seatCount = (s: string): number | null => {
  const n = SEAT_NUMBER_WORDS[s] ?? Number(s);
  return Number.isInteger(n) && n >= 2 && n <= 45 ? n : null;
};

/** Seat counts: values, a range ("7~9인승" = 7, 8, 9) or a bound ("7인승 이상", "at least 7 seats"); 2-45 only. */
export function readSeats(low: string): { seats?: SeatsWish } {
  const values = new Set<number>();
  const mins: number[] = [];
  const maxs: number[] = [];
  const taken: Array<[number, number]> = [];
  for (const re of SEAT_RES) {
    for (const m of low.matchAll(re)) {
      const start = m.index;
      const end = start + m[0].length;
      if (taken.some(([a, b]) => start < b && a < end) || waived(low, start, end)) continue;
      taken.push([start, end]);
      const a = seatCount(m.groups!.a!);
      const b = m.groups!.b !== undefined ? seatCount(m.groups!.b) : null;
      if (a === null) continue;
      const join = m.groups?.join;
      if (b !== null && join && /^[~\-–]|^to$/u.test(join)) {
        for (let n = Math.min(a, b); n <= Math.max(a, b); n++) values.add(n);
        continue;
      }
      if (b !== null) {
        values.add(a);
        values.add(b);
        continue;
      }
      const rest = low.slice(end);
      const head = low.slice(0, start);
      if (m.groups?.plus || SEAT_MIN_AFTER.test(rest) || SEAT_MIN_BEFORE.test(head)) mins.push(a);
      else if (SEAT_MAX_AFTER.test(rest) || SEAT_MAX_BEFORE.test(head)) maxs.push(a);
      else values.add(a);
    }
  }
  if (!values.size && !mins.length && !maxs.length) return {};
  const seats: SeatsWish = {};
  if (values.size) seats.values = [...values].sort((x, y) => x - y);
  if (mins.length) seats.min = Math.min(...mins);
  if (maxs.length) seats.max = Math.max(...maxs);
  return { seats };
}

// ------------------------------------------------------------------ accident (§6.4, AAA_SEARCH_CONTRACT §4.4)

const EN_COUNT: Readonly<Record<string, number>> = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5 };
const COUNT = String.raw`(\d{1,2}|zero|one|two|three|four|five)`;
const PAN = String.raw`판(?!매)`; // 판매 is a sale
/** Words that make a phrase an explicit allowance ("단순교환 OK", "사고차도 괜찮아요"). */
const TOLERANT = String.raw`(?:포함|까지|가능|ok|오케이|괜찮|허용|상관\s*없|무관)`;
/** An allowance after a phrase, a 차량 / particle between them allowed ("단순교환 차량도 괜찮아요"). */
const ALLOWED = String.raw`(?:\s*(?:차량?)?\s*(?:도|은|는|이|가)?\s*${TOLERANT})?`;
const FRAME = String.raw`(?:골격|프레임|차대)`;
/** What a 골격 사고 is made of (Q31: 2랭크 교환, A·B·C 판금·용접 · 교환) or a word for it: "골격 판금 없는" = 차대·골격 사고 없음. */
const FRAME_REPAIR = String.raw`(?:손상|사고|수리|판금|용접|교환)`;
/**
 * A frame-damage phrase the buyer rules out: "골격 사고 있는 차 제외 / 말고 / 안됩니다", "no frame-damaged cars" -
 * the opposite of 차대·골격 사고 있음, so it reads as 차대·골격 사고 없음 (frame_clean).
 */
const FRAME_NOT_AFTER =
  /^\s*(?:차(?:량)?|매물|것)?\s*(?:은|는|이|가|도|을|를)?\s*(?:말고|빼고|빼\s*주|제외|싫|안\s*(?:됨|돼|되|됩|받)|불가|사절|노노|x(?![a-z])|(?:cars?\s+|vehicles?\s+)?(?:(?:is|are)\s+)?(?:excluded|unacceptable|not\s+(?:ok|okay|wanted|acceptable|accepted|allowed)))/u;
const FRAME_NOT_BEFORE = /(?<![a-z])(?:no|not|except|excluding|exclude|without|avoid)[\s-]+$/u;
/** "미만" / "less than" around a panel count: the key reads n - 1 (op lt). */
const LT_AFTER = /^\s*미만/u;
const LT_BEFORE = /(?<![a-z])(?:less|fewer)\s+than\s*$|(?<![a-z])under\s*$/u;

interface AccidentRule {
  policy: AccidentPolicy;
  re: RegExp;
  /** The count a phrase means when it captures none: 도장 이력 없음 = 0판. */
  n?: number;
  /** The phrase allows something (the most permissive allowance wins over strict phrases). */
  permissive?: (m: RegExpExecArray) => boolean;
}

/**
 * "외판 교환 n판", "교환 외판 2판", "교환 2판까지", "2 panels replaced": an exchange count is no accident key - 외판 n판
 * 도장 counts 도장 and 판금·용접 only (PRD §3 D15, Q32) and no key counts exchanges. The span is blanked so it is never
 * read as 외판 n판; the CRM cannot check it, so the approver sees it (v6/targeting.ts uncheckedTerms). "n판 교환" right
 * after a paint word is the paint count followed by an exchange word ("도장 2판 교환 1판" = 도장 2판 + 교환 1판).
 */
export const EXCHANGE_COUNT_RE = new RegExp(
  String.raw`(?:외판\s*)?(?:단순\s*)?교환\s*(\d{1,2})\s*${PAN}${ALLOWED}|(?<!무\s*)(?:단순\s*)?교환(?:된|한)?\s*외판\s*(\d{1,2})\s*${PAN}${ALLOWED}|` +
    String.raw`(?<!\d|(?:도장|도색|판금)\s*(?:외판\s*)?)(\d{1,2})\s*${PAN}\s*(?:단순\s*)?교환${ALLOWED}|` +
    String.raw`(?<![a-z])${COUNT}\s+(?:(?:outer\s+)?panels?\s+(?:replaced|exchanged)|(?:replaced|exchanged)\s+(?:outer\s+)?panels?)(?![a-z])`,
  "gu",
);
/** The approver's label of an EXCHANGE_COUNT_RE match ("외판 교환 2판"). */
export function exchangeCountLabel(m: RegExpExecArray): string {
  const raw = m.slice(1).find((x) => x !== undefined) ?? "";
  return `외판 교환 ${EN_COUNT[raw] ?? Number(raw)}판`;
}

/**
 * Accident phrases in matching order: an earlier rule's span is blanked for the later ones, so 완전무사고 is
 * never also 무사고, "사고 상관없음" never "사고 없음" and "차대 사고 없음" never 무사고.
 */
const ACCIDENT_RULES: readonly AccidentRule[] = [
  {
    policy: "any",
    re: new RegExp(
      String.raw`사고\s*(?:유무\s*|이력\s*)?(?:무관|상관\s*(?:없|x)|괜찮|ok|오케이|가능)|사고\s*차(?:량)?\s*(?:도|ok|괜찮|가능|무관|상관\s*없)|` +
        String.raw`(?<![a-z])(?:accident(?:ed)?\s+(?:car\s+|history\s+)?(?:ok|okay|fine|acceptable|(?:does\s*n['’]?t|does\s+not)\s+matter)|damaged\s+(?:ok|okay|fine))(?![a-z])|` +
        String.raw`бит(?:ые|ый|ая)\s+(?:подойд\p{L}*|можно)|можно\s+бит\p{L}*`,
      "gu",
    ),
    permissive: () => true,
  },
  {
    // 완전무사고 = 무사고 with no paint either: 판정 값 전무 (its own rule, so 무사고 inside it is not read again)
    policy: "no_judgment",
    re: /완전\s*무사고|완무(?![가-힣])/gu,
  },
  {
    // 도장 이력 없음 = 외판 0판 도장 (Q32: an exchange alone passes it); "도장·판금 없는" too - the count is 도장 and 판금
    policy: "paint_max",
    n: 0,
    re: new RegExp(
      String.raw`무\s*(?:도장|도색)|(?:판금\s*[·/,]?\s*)?(?:도장|도색)(?:\s*[·/,]?\s*판금)?\s*(?:이력\s*)?(?:없는|없음|없고|無|x(?![a-z]))|원래\s*색(?:상)?\s*그대로|` +
        String.raw`(?<![a-z])(?:no\s+(?:paint(?:work)?|repaint(?:s|ing)?)|original\s+paint|factory\s+paint|never\s+(?:been\s+)?(?:re)?painted)(?![a-z])|` +
        String.raw`родн(?:ая|ой|ую)\s+краск\p{L}*|не\s+крашен\p{L}*|без\s+(?:окрас|покрас)\p{L}*`,
      "gu",
    ),
  },
  {
    policy: "paint_max",
    re: new RegExp(
      String.raw`(?:도장|도색|판금)\s*(?:외판\s*)?(\d{1,2})\s*${PAN}|외판\s*(?:도장|도색|판금)\s*(\d{1,2})\s*${PAN}|` +
        String.raw`(?:외판\s*)?(\d{1,2})\s*${PAN}\s*(?:이하|이내|까지|미만)?\s*(?:도장|도색|판금)|` +
        String.raw`(?<![a-z])(?:(?:max(?:imum)?|up\s+to|no\s+more\s+than|at\s+most)\s+)?${COUNT}\s+(?:(?:painted|repainted)\s+(?:outer\s+)?panels?|(?:outer\s+)?panels?\s+(?:painted|repainted))(?![a-z])|` +
        String.raw`(\d{1,2})\s*(?:крашен|окраш)\p{L}*\s+(?:элемент|детал)\p{L}*|(?:окрас|покрас)\p{L}*\s+(\d{1,2})\s+(?:элемент|детал)\p{L}*`,
      "gu",
    ),
  },
  {
    // 외판 n판 = 외판 n판 도장 (Q32)
    policy: "paint_max",
    re: new RegExp(
      String.raw`외판\s*(\d{1,2})\s*${PAN}|(?<![a-z])(?:max(?:imum)?|up\s+to|no\s+more\s+than|at\s+most)\s+${COUNT}\s+(?:outer\s+)?panels?(?![a-z])`,
      "gu",
    ),
  },
  {
    // 차대·골격 사고 없음 (also 단순교환 OK and 법정 무사고, which allow no frame 판정 either)
    policy: "frame_clean",
    re: new RegExp(
      String.raw`단순\s*교환${ALLOWED}|${FRAME}\s*무사고|법정\s*무사고|${FRAME}\s*${FRAME_REPAIR}?\s*(?:이력\s*)?(?:없는|없음|없고|정상)|` +
        String.raw`(?<![a-z])(?:(?:no|without)\s+(?:frame|structural|chassis)\s+(?:damage|repairs?|accidents?)|(?:frame|structural|chassis)[\s-]+damage[\s-]*free|frame\s+(?:ok|okay|clean|intact)|(?:simple|panel)\s+replace(?:ment|d)?\s+(?:ok|okay|fine))(?![a-z])|` +
        String.raw`силовые\s+(?:элементы\s+)?не\s+(?:тронуты|повреждены)|без\s+(?:повреждени\p{L}*|ремонта)\s+(?:рамы|силовых)`,
      "gu",
    ),
    permissive: (m) => new RegExp(String.raw`${TOLERANT}|(?<![a-z])(?:ok|okay|fine)(?![a-z])`, "u").test(m[0]),
  },
  {
    // 차대·골격 사고 있음: the buyer asks for frame-damaged cars ("골격 사고 있어도 됨" is an allowance, not this;
    // "골격 사고 있는 차 제외" rules them out - readAccident reads that as frame_clean)
    policy: "frame_accident",
    re: new RegExp(
      String.raw`${FRAME}\s*${FRAME_REPAIR}\s*(?:이력\s*)?(?:있는|있음|있고|有)|사고\s*차(?:량)?\s*\(\s*${FRAME}\s*\)|` +
        String.raw`(?<![a-z])(?:frame[\s-]*damaged|with\s+(?:frame|structural)\s+damage)(?![a-z])`,
      "gu",
    ),
  },
  {
    policy: "no_judgment",
    re: new RegExp(
      String.raw`무사고(?:\s*무교환)?(?:\s*차(?:량)?)?|무교환|사고\s*(?:이력\s*)?(?:없는|없음|없고|無|x(?![a-z]))|` +
        String.raw`(?<![a-z])(?:(?:no|zero)\s+accidents?(?:\s+history)?|accident[\s-]*free|non[\s-]*accident|never\s+(?:been\s+)?(?:in\s+an?\s+)?accident|clean\s+(?:history|record))(?![a-z])|` +
        String.raw`без\s+(?:аварий|дтп)|не\s*бит(?:ый|ая|ые|ую|ого)|небит(?:ый|ая|ые|ую|ого)`,
      "gu",
    ),
  },
];

/** "침수 없는", "무침수", "침수차 제외 / 안됩니다", "no flood", "flood-free", "не утопленник": the codebook preference 침수 이력 없음. */
const FLOOD_FREE_RE =
  /침수\s*(?:이력|흔적)?\s*(?:없는|없음|없고|無|x(?![a-z]))|침수\s*(?:차량|차)?\s*(?:은|는|도)?\s*(?:제외|안\s*(?:됨|돼|되|됩)|불가|사절)|무침수|비침수|(?<![a-z])(?:no\s+flood(?:ing|ed)?(?:\s+(?:damage|history))?|flood[\s-]*free|never\s+flooded)(?![a-z])|не\s+утоплен\p{L}*|без\s+(?:утопления|затопления|подтопления)/u;

/**
 * Strict to permissive, for "the strictest wins": 무사고 (판정 값 전무) first, then a smaller panel count; 차대·골격
 * 사고 있음 asks for something rather than ruling it out, so it sits after the frame-clean key.
 */
const STRICTNESS: Readonly<Record<AccidentPolicy, number>> = {
  no_judgment: 0,
  paint_max: 1,
  frame_clean: 2,
  frame_accident: 3,
  any: 4,
};

interface Phrase {
  policy: AccidentPolicy;
  n?: number;
  op?: "lt";
  term: string;
  permissive: boolean;
}

/**
 * The accident key (AAA_SEARCH_CONTRACT §4.4 and the decision rule of encoding-design §6.4): an explicit allowance -
 * "사고 무관", "단순교환 OK", or a waived strict phrase ("무사고 아니어도 됨") - wins, the most permissive one (단순교환 OK
 * = 차대·골격 사고 없음 keeps a 외판 n판 도장 count next to it: paint_max n with `frame_clean`, never `strict`);
 * otherwise the strictest phrase wins, except that 무사고 next to a panel count is the trade phrase "무사고 도장 n판"
 * (paint_max n, `strict`: no exchange and no 골격 사고 either), and a panel count next to 차대·골격 사고 없음
 * ("골격 무사고 도장 2판") keeps both (paint_max n with `frame_clean`). Counts are 외판 n판 도장 (Q32); an exchange
 * count ("외판 교환 n판") is no key (EXCHANGE_COUNT_RE). A frame-damage phrase the buyer rules out
 * ("골격 사고 있는 차 제외", "no frame-damaged cars") is 차대·골격 사고 없음. "n판 미만" reads n - 1 (`op` lt; "0판
 * 미만" is no filter). Flood words add `flood_free`.
 */
export function readAccident(low: string): { accident?: AccidentWish } {
  const phrases: Phrase[] = [];
  let rest = blank(low, EXCHANGE_COUNT_RE);
  for (const rule of ACCIDENT_RULES) {
    for (const m of rest.matchAll(rule.re)) {
      const start = m.index;
      let end = start + m[0].length;
      const raw = m.slice(1).find((x) => x !== undefined);
      const n = raw === undefined ? rule.n : EN_COUNT[raw] ?? Number(raw);
      if (n !== undefined && !(Number.isInteger(n) && n >= 0 && n <= 14)) continue;
      let lt = false;
      if (rule.policy === "paint_max" && raw !== undefined) {
        const after = LT_AFTER.exec(low.slice(end));
        if (after) end += after[0].length;
        lt = !!after || /미만/u.test(m[0]) || LT_BEFORE.test(low.slice(0, start));
        if (lt && n === 0) continue; // "0판 미만" is not a filter: the text stays for the approver
      }
      const term = low.slice(start, end).trim();
      // "골격 사고 있는 차 제외" rules frame damage out: the frame-clean key, not frame-damaged cars only
      const negated = rule.policy === "frame_accident" && (FRAME_NOT_AFTER.test(low.slice(end)) || FRAME_NOT_BEFORE.test(low.slice(0, start)));
      if (rule.policy !== "any" && waived(low, start, end)) phrases.push({ policy: "any", term, permissive: true });
      else if (negated) phrases.push({ policy: "frame_clean", term, permissive: false });
      else
        phrases.push({
          policy: rule.policy,
          ...(n === undefined ? {} : { n }),
          ...(lt ? { op: "lt" as const } : {}),
          term,
          permissive: rule.permissive?.(m as RegExpExecArray) ?? false,
        });
    }
    rest = blank(rest, rule.re);
  }
  const flood = FLOOD_FREE_RE.exec(low);
  if (!phrases.length && !flood) return {};
  // a smaller effective count is stricter: "2판 미만" (≤ 1) before "2판 이하"
  const rank = (p: Phrase): number => STRICTNESS[p.policy] * 100 + (p.n ?? 0) * 2 - (p.op === "lt" ? 2 : 0);
  const allowances = phrases.filter((p) => p.permissive);
  const strictest = (ps: readonly Phrase[]): Phrase => ps.reduce((a, b) => (rank(b) < rank(a) ? b : a));
  // a panel count next to 차대·골격 사고 없음 ("골격 무사고 도장 2판", "골격 무사고 무도장"): both keys, the count with
  // frame_clean - 외판 0판 도장 does not rule out a 골격 사고 either (Q32)
  const withFrameClean = <P extends Phrase>(paint: P, frame: Phrase): P & { frame_clean: true } => ({
    ...paint,
    frame_clean: true,
    term: paint.term.includes(frame.term) ? paint.term : `${frame.term} ${paint.term}`,
  });
  let pick: (Phrase & { strict?: boolean; frame_clean?: boolean }) | undefined;
  if (allowances.length) {
    pick = allowances.reduce((a, b) => (rank(b) > rank(a) ? b : a));
    // 단순교환 OK is 차대·골격 사고 없음 (Q31), which a 외판 n판 도장 count fits (the count leaves exchanges out, Q32):
    // both keys; 무사고 next to the count gives no `strict`, since the buyer allows an exchange
    const counted = phrases.filter((p) => p.policy === "paint_max" && !p.permissive);
    if (pick.policy === "frame_clean" && counted.length) pick = withFrameClean(strictest(counted), pick);
  } else if (phrases.length) {
    pick = strictest(phrases);
    // 무사고 + 도장 / 외판 n판 = "무사고 도장 n판": the paint count with no exchange and no 골격 사고
    const counted = phrases.filter((p) => p.policy === "paint_max" && (p.n ?? 0) >= 1);
    if (pick.policy === "no_judgment" && counted.length) {
      const paint = strictest(counted);
      pick = { ...paint, strict: true, term: `${pick.term} ${paint.term}` };
    }
    const frame = phrases.find((p) => p.policy === "frame_clean");
    if (pick.policy === "paint_max" && frame) pick = withFrameClean(pick, frame);
  }
  const accident: AccidentWish = pick
    ? {
        policy: pick.policy,
        ...(pick.n === undefined ? {} : { n: pick.n }),
        ...(pick.op ? { op: pick.op } : {}),
        ...(pick.strict ? { strict: true } : {}),
        ...(pick.frame_clean ? { frame_clean: true } : {}),
        term: pick.term,
      }
    : { policy: "any", term: flood![0] };
  if (flood) {
    accident.flood_free = true;
    if (pick) accident.term = `${accident.term} · ${flood[0]}`;
  }
  return { accident };
}

/** All four readers on the parser's lower-cased text; only found fields are set. */
export function readConditions(low: string): Pick<Inquiry, "colors" | "colors_excluded" | "options" | "seats" | "accident"> {
  return { ...readColors(low), ...readOptions(low), ...readSeats(low), ...readAccident(low) };
}
