/**
 * Personal-data redaction applied before inquiry text leaves the CRM (PRD FR-2.1, Q3).
 * Ported from the earlier Python implementation; its regex semantics come from ./pyre.ts:
 *
 *   \d, \w, \b, \s             -> Unicode classes identical to CPython's
 *   (?i:word) scoped flags     -> explicit classes incl. İ ı ſ K (Node 22 has no RegExp modifiers)
 *   (?m)^                      -> start or after "\n" only
 *   (?P<name>)                 -> (?<name>)
 *
 * Free-standing personal names without a label are not detected by redactPii; the customer's
 * own known names are masked by maskNameWords, the one name rule of the CRM (screens, the
 * labelling export, the Claude parser's copy). The CRM keeps the original text, only the
 * outgoing copy is redacted. Stock numbers (재고번호 = VIS, Q34) are a CRM rule beyond the
 * Python port.
 */
import { MAKE_ALIASES, MODEL_ALIASES } from "./parser/aliases.js";
import { ci, D, escapeRegExp, LINE_START, S, S_CHARS, W } from "./pyre.js";

/** Python `\bword\b` for an ASCII word under (?i:). */
const word = (w: string) => `(?<!${W})${ci(w)}(?!${W})`;
const SEP = `[${S_CHARS}.\\-]`; // Python [\s.-]

const PLATE_SYLLABLES = "가나다라마바사아자거너더러머버서어저고노도로모보소오조구누두루무부수우주배하허호";
const PLATE_REGIONS = "서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주";

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/gu;
const RRN = new RegExp(String.raw`(?<!${D})${D}{6}${S}?-${S}?[1-8]${D}{6}(?!${D})`, "gu");
const CARD = new RegExp(String.raw`(?<!${D})(?:${D}{4}[ \-]){3}${D}{4}(?!${D})`, "gu");
// whole pattern IGNORECASE in Python: [A-Za-z] there also matches İ and ı, which JavaScript's i flag does not
const VIN = new RegExp(
  String.raw`(?<![A-Za-z0-9\u0130\u0131])(?=[A-HJ-NPR-Z0-9]*[A-HJ-NPR-Z])(?=[A-HJ-NPR-Z0-9]*${D})[A-HJ-NPR-Z0-9]{17}(?![A-Za-z0-9\u0130\u0131])`,
  "giu",
);
/**
 * A stock number (재고번호 = VIS, VIN positions 10-17, PRD §3 D15 Q34) a customer quotes back, in any case and with a
 * space or hyphen after the first two characters (normalizeVis takes all of these as the VIS): after a label
 * ("재고번호 PA123456", "stock no. pa-123456"), or alone in the shape of a Korean VIS - model-year and plant codes with
 * a letter, then a 6-digit serial ("PA123456", "r5123456", "PA-123456"). Alone and split by a space it must be upper
 * case with a model-year code first and no short word ("PA 123456"; not "km 150000", "MAX KM 150000" or "AT 120000");
 * "km150000" is a mileage, never a stock number,
 * and an all-digit VIS is caught only after a label - unlabelled it reads like a price ("15000000").
 */
const VIS_CHARS = "A-HJ-NPR-Za-hj-npr-z0-9";
const VIS_SPLIT = `[${S_CHARS}-]*`;
const STOCK_LABELLED = new RegExp(
  String.raw`(?<label>재고${S}?번호(?:[은는이가]|이에요|입니다)?|(?<!${W})(?:${ci("stock")}${S}*(?:(?:${ci("no")}|${ci("number")}|${ci("id")})(?!${W})\.?|#)|${ci("vis")}(?!${W})))${S}*[:：#]?${S}*(?<![A-Za-z0-9])[${VIS_CHARS}]{2}${VIS_SPLIT}[${VIS_CHARS}]{6}(?![A-Za-z0-9])`,
  "gu",
);
const VIS_YEAR = "A-HJ-NPR-TV-Y1-9"; // VIN position 10: no I, O, Q, U, Z or 0
/** Upper-case words that may stand before a 6-digit number in a shouted message ("MAX KM 150000", "AT 120000"). */
const SPLIT_WORDS = "(?:KM|AT|AS|BY|BE|MY|WE|ME|HE)[ \\t]";
const STOCK_BARE = new RegExp(
  String.raw`(?<![A-Za-z0-9])(?:(?![Kk][Mm])(?:[A-HJ-NPR-Za-hj-npr-z][${VIS_CHARS}]|[0-9][A-HJ-NPR-Za-hj-npr-z])-?|(?!${SPLIT_WORDS})[${VIS_YEAR}][A-HJ-NPR-Z0-9][ \t])[0-9]{6}(?![A-Za-z0-9])`,
  "gu",
);
const PLATE = new RegExp(String.raw`(?<!${D})(?:(?:${PLATE_REGIONS})${S}?${D}{1,2}|${D}{2,3})${S}?[${PLATE_SYLLABLES}]${S}?${D}{4}(?!${D})`, "gu");
/** A model year written after the number ("010-1234-5678 2020년식", "tel ... 2019 Sorento") is not a digit group of it. */
const NOT_YEAR_GROUP = String.raw`(?!${S}\(?(?:19|20)${D}{2}\)?(?:년|${S}+\p{L}))`;
/**
 * A complete Korean, international or CIS number ("010 1234 2019", "+82 10 1234 2019", "8 701 555 20 14"):
 * every group it needs is redacted, even one that reads like a year; only a group past the first two of an
 * international number may still be a model year ("+82 10 1234 5678 2019 Sorento").
 */
const PHONE_COMPLETE =
  String.raw`(?:0${D}{1,2}${SEP}?${D}{3,4}${SEP}?${D}{4}|\+${D}{1,3}${SEP}?\(?${D}{1,4}\)?(?:${SEP}?${D}{2,4}){2}(?:${NOT_YEAR_GROUP}${SEP}?${D}{2,4}){0,2}|` +
  String.raw`[78]${SEP}?(?:\(${D}{3}\)|${D}{3})${SEP}?${D}{3}${SEP}?${D}{2}${SEP}?${D}{2})(?!${D})`;
/** Any other shape after a label, with the year rule on every group. */
const PHONE_NUMBER = String.raw`(?:${PHONE_COMPLETE}|\+?\(?${D}{1,4}\)?(?:${NOT_YEAR_GROUP}${SEP}?\(?${D}{2,5}\)?){1,5}(?!${D}))`;
/** A Cyrillic literal in either case (pyre's ci covers ASCII letters only). */
const ciCyrillic = (w: string) => [...w].map((ch) => `[${ch.toUpperCase()}${ch}]`).join("");
const PHONE_LABELS = [
  // no "wa": it is a Swahili word ("mwaka wa 2015"), and "WA 8701…" is a CIS / international number anyway
  ...["tel", "phone", "mobile", "cell", "whatsapp", "viber", "telegram", "kakaotalk", "kakao"].map(ci),
  ...["тел", "телефон", "моб", "сот", "звоните", "ватсап", "вотсап", "вайбер", "телеграм"].map(ciCyrillic),
].join("|");
const PHONE_LABELLED = new RegExp(
  String.raw`(?<label>(?<!${W})(?:${PHONE_LABELS})(?!${W})|전화(?:번호)?|연락처|핸드폰|휴대폰|카카오톡|카톡)${S}*\.?${S}*[:：]?${S}*${PHONE_NUMBER}`,
  "gu",
);
const PHONE_INTL = new RegExp(String.raw`(?<![\p{L}\p{N}_+])\+${D}{1,3}${SEP}?\(?${D}{1,4}\)?(?:${SEP}?${D}{2,4}){2,4}(?!${D})`, "gu");
const PHONE_KR = new RegExp(String.raw`(?<![${D},.])0${D}{1,2}${SEP}?${D}{3,4}${SEP}?${D}{4}(?![${D},])`, "gu");
/**
 * Kazakh / Russian numbers without "+": trunk 7 or 8, a 3-digit code (in brackets or not), then
 * 3-2-2 digits ("8 (701) 123-45-67", "87012345678"). Uzbek and Kyrgyz local numbers have no such
 * shape and are caught only after a label.
 */
const PHONE_CIS = new RegExp(
  String.raw`(?<![${D},.])[78]${SEP}?(?:\(${D}{3}\)|${D}{3})${SEP}?${D}{3}${SEP}?${D}{2}${SEP}?${D}{2}(?!${D})`,
  "gu",
);
/**
 * Messenger contacts: a profile link (t.me/…, instagram.com/…, wa.me/…, a KakaoTalk open chat or channel link
 * open.kakao.com/… · pf.kakao.com/…), an "@handle" (ASCII, with a letter; e-mail addresses are gone by then), or a
 * handle after a messenger label - with a colon, or without one when it has a dot, an underscore or a digit
 * ("insta: ivan.petrov", "telegram ivan_p77", "카톡 아이디 kimdealer77"; kit 0.12.9 added KakaoTalk).
 * Short labels (tg, ig) are left out: TG and IG are also Grandeur generations.
 */
const HANDLE_LINK = new RegExp(
  String.raw`(?<![\p{L}\p{N}.])(?:${ci("https://")}|${ci("http://")})?(?:${ci("www.")})?(?:${["t.me", "telegram.me", "wa.me", "instagram.com", "instagr.am", "facebook.com", "fb.com", "m.me", "vk.com", "tiktok.com", "open.kakao.com", "pf.kakao.com", "qr.kakao.com"].map(ci).join("|")})\/[^\s,;!?)\]]+`,
  "gu",
);
const HANDLE_TOKEN = String.raw`(?=[0-9_.]*[A-Za-z])[A-Za-z0-9_](?:[A-Za-z0-9_.]*[A-Za-z0-9_])?`;
const HANDLE_AT = new RegExp(String.raw`(?<![\p{L}\p{N}_.@])@${HANDLE_TOKEN}`, "gu");
const HANDLE_LABELS = [
  ...["telegram", "instagram", "insta", "facebook", "tiktok", "skype", "wechat", "snapchat", "kakaotalk", "kakao"].map(ci),
  ...["телеграмм", "телеграм", "телега", "инстаграм", "инста"].map(ciCyrillic),
  "카카오톡",
  "카톡",
].join("|");
/** "kakao id: …", "카톡 아이디 …", "telegram ID …": the word for an ID after a messenger label belongs to the label. */
const HANDLE_ID_WORD = String.raw`(?:${S}*(?:${ci("id")}|아이디))?`;
const HANDLE_LABELLED = new RegExp(
  String.raw`(?<label>(?<!${W})(?:${HANDLE_LABELS})${HANDLE_ID_WORD}(?!${W}))(?:${S}*[:：]${S}*${HANDLE_TOKEN}|${S}+(?=[A-Za-z0-9_]*(?:[0-9_]|\.[A-Za-z0-9_]))${HANDLE_TOKEN})`,
  "gu",
);

/** One Hangul name (2-5 syllables) or up to three capitalised Latin words - case-sensitive on purpose. */
const NAME_VALUE = String.raw`(?:[가-힣]{2,5}|[A-Z][A-Za-z.'\-]*(?:[ \t]+[A-Z][A-Za-z.'\-]*){0,2})`;
const OWNER_LABELLED = new RegExp(String.raw`(?<label>소유자|차주|명의자|성명|${word("owner")})${S}*[:：]${S}*${NAME_VALUE}`, "gu");
const NAME_LABELLED = new RegExp(
  String.raw`(?<pre>${LINE_START}[ \t]*|[,;(][ \t]*)(?<label>${ci("name")}|${ci("contact person")}|이름)${S}*[:：]${S}*${NAME_VALUE}`,
  "gu",
);

export interface Redaction {
  text: string;
  /** Count per kind - never the values. */
  counts: Record<string, number>;
}

export function redactPii(text: string): Redaction {
  const counts: Record<string, number> = {};
  const sub = (kind: string, pattern: RegExp, repl: (m: string, groups: Record<string, string>) => string, s: string): string => {
    let n = 0;
    const out = s.replace(pattern, (...args: unknown[]) => {
      n += 1;
      const last = args[args.length - 1];
      const groups = (typeof last === "object" && last !== null ? last : {}) as Record<string, string>;
      return repl(args[0] as string, groups);
    });
    if (n) counts[kind] = (counts[kind] ?? 0) + n;
    return out;
  };
  let s = text;
  s = sub("email", EMAIL, () => "[EMAIL]", s);
  s = sub("id_number", RRN, () => "[ID]", s);
  s = sub("card", CARD, () => "[CARD]", s);
  s = sub("vin_12_17", VIN, (m) => m.slice(0, 11).toUpperCase() + "******", s);
  s = sub("stock_no", STOCK_LABELLED, (_m, g) => `${g.label}: [STOCK]`, s);
  s = sub("stock_no", STOCK_BARE, () => "[STOCK]", s);
  s = sub("plate", PLATE, () => "[PLATE]", s);
  s = sub("phone", PHONE_LABELLED, (_m, g) => `${g.label}: [PHONE]`, s);
  s = sub("phone", PHONE_INTL, () => "[PHONE]", s);
  s = sub("phone", PHONE_KR, () => "[PHONE]", s);
  s = sub("phone", PHONE_CIS, () => "[PHONE]", s);
  s = sub("handle", HANDLE_LINK, () => "[HANDLE]", s);
  s = sub("handle", HANDLE_AT, () => "[HANDLE]", s);
  s = sub("handle", HANDLE_LABELLED, (_m, g) => `${g.label}: [HANDLE]`, s);
  s = sub("name", OWNER_LABELLED, (_m, g) => `${g.label}: [NAME]`, s);
  s = sub("name", NAME_LABELLED, (_m, g) => `${g.pre}${g.label}: [NAME]`, s);
  return { text: s, counts };
}

/**
 * `text` with e-mail addresses and phone numbers blanked, one space per UTF-16 unit, so the rule
 * parser never reads a year, an amount or a qualifier ("+") out of them. Labelled numbers and card
 * numbers are left alone: those patterns also take a year written right after them.
 */
export function blankPii(text: string): string {
  let s = text;
  for (const pattern of [EMAIL, PHONE_INTL, PHONE_KR, PHONE_CIS]) s = s.replace(pattern, (m) => " ".repeat(m.length));
  return s;
}

// ------------------------------------------------------------------ the customer's own names

/** How a name - and a vocabulary entry, to compare with one - is cut into words. */
const NAME_SPLIT = /[\s.,'"()-]+/u;
const nameWords = (s: string): string[] => s.split(NAME_SPLIT).filter(Boolean);

let vehicleTerms: { terms: ReadonlySet<string>; longest: number } | null = null;
/**
 * The car makes, models and aliases the inquiry parser knows (parser/aliases.ts MAKE_ALIASES and MODEL_ALIASES, every
 * spelling and its canonical name), lower case and cut into words as names are ("kia", "ray", "land rover",
 * "mercedes benz"); `longest` = the most words one has. Built on first use.
 */
function vehicleVocabulary(): { terms: ReadonlySet<string>; longest: number } {
  if (!vehicleTerms) {
    const terms = new Set([...MAKE_ALIASES, ...MODEL_ALIASES].flatMap(([alias, canon]) => [alias, canon]).map((v) => nameWords(v.toLowerCase()).join(" ")).filter(Boolean));
    vehicleTerms = { terms, longest: Math.max(1, ...[...terms].map((t) => t.split(" ").length)) };
  }
  return vehicleTerms;
}

/**
 * The words of a customer's names that masking replaces: 2+ characters, no "[…]" placeholder, longest first - without
 * the words that name a car. A name word, or a run of a name's consecutive words, that is a make, model or alias the
 * inquiry parser knows (case-insensitive, whole words: "Ray" of "Ray Kim", "Kia" of "Kia Motors Tashkent", "Land
 * Rover" of "Land Rover Center") stays: masking it would hide what the customer asks for ("Need Kia Ray 2019"). A word
 * that is only part of a longer name ("Khan" of the Rexton Sports Khan) is masked.
 */
export function nameWordsToMask(names: readonly string[]): string[] {
  const { terms, longest } = vehicleVocabulary();
  const words = new Set<string>();
  const cars = new Set<string>();
  for (const name of names) {
    const ws = nameWords(name);
    for (const [i, w] of ws.entries()) {
      words.add(w);
      for (let n = 1; n <= longest && i + n <= ws.length; n += 1) {
        const run = ws.slice(i, i + n);
        if (terms.has(run.join(" ").toLowerCase())) for (const x of run) cars.add(x.toLowerCase());
      }
    }
  }
  return [...words].filter((w) => w.length >= 2 && !/^\[/u.test(w) && !cars.has(w.toLowerCase())).sort((a, b) => b.length - a.length);
}

const HANGUL_WORD = /^\p{Script=Hangul}+$/u;
const CYRILLIC_WORD = /^\p{Script=Cyrillic}+$/u;
const ARABIC_WORD = /^\p{Script=Arabic}+$/u;

/**
 * Where a name word stands in text, with what its script attaches: Korean particles and endings after it
 * (김철수입니다, 철수야), a Russian case ending in place of a final vowel (Ивану, Марию), an Arabic conjunction,
 * preposition or article in front (ومحمد, بالحسن; kept in the output). Never inside another word's start.
 */
function namePattern(w: string): { re: RegExp; keepPrefix: boolean } {
  const START = String.raw`(?<![\p{L}\p{N}])`;
  const END = String.raw`(?![\p{L}\p{N}])`;
  if (HANGUL_WORD.test(w)) return { re: new RegExp(`${START}${escapeRegExp(w)}`, "gu"), keepPrefix: false };
  if (CYRILLIC_WORD.test(w)) {
    const stem = w.length >= 4 && /[аяйьоеыиу]$/iu.test(w) ? w.slice(0, -1) : w;
    return { re: new RegExp(`${START}${escapeRegExp(stem)}\\p{Script=Cyrillic}{0,3}${END}`, "giu"), keepPrefix: false };
  }
  if (ARABIC_WORD.test(w)) return { re: new RegExp(`${START}([وفبلك]?(?:ال)?)${escapeRegExp(w)}${END}`, "gu"), keepPrefix: true };
  return { re: new RegExp(`${START}${escapeRegExp(w)}${END}`, "giu"), keepPrefix: false };
}

/**
 * `text` with the words of the customer's names (nameWordsToMask: car words stay) replaced by [NAME], with the endings
 * each script attaches (namePattern). The one name rule of the CRM: the screens and the labelling export
 * (messages/dataset.ts redactForLabeling, after redactPii and the long-digit rule) and the copy the Claude inquiry
 * parser sends (parser/claude.ts, after redactPii) both mask with it. Returns the text and how many words were masked.
 */
export function maskNameWords(text: string, names: readonly string[]): { text: string; masked: number } {
  let s = text;
  let masked = 0;
  for (const w of nameWordsToMask(names)) {
    const { re, keepPrefix } = namePattern(w);
    s = s.replace(re, (_m, pre: unknown) => {
      masked += 1;
      return `${keepPrefix && typeof pre === "string" ? pre : ""}[NAME]`;
    });
  }
  return { text: s, masked };
}
