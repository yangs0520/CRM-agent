/**
 * Personal-data redaction applied before inquiry text leaves the CRM (PRD FR-2.1, Q3).
 * Ported from the earlier Python implementation; its regex semantics come from ./pyre.ts:
 *
 *   \d, \w, \b, \s             -> Unicode classes identical to CPython's
 *   (?i:word) scoped flags     -> explicit classes incl. İ ı ſ K (Node 22 has no RegExp modifiers)
 *   (?m)^                      -> start or after "\n" only
 *   (?P<name>)                 -> (?<name>)
 *
 * Free-standing personal names without a label are not detected; the CRM keeps the
 * original text, only the outgoing copy is redacted.
 */
import { ci, D, LINE_START, S, S_CHARS, W } from "./pyre.js";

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
const PLATE = new RegExp(String.raw`(?<!${D})(?:(?:${PLATE_REGIONS})${S}?${D}{1,2}|${D}{2,3})${S}?[${PLATE_SYLLABLES}]${S}?${D}{4}(?!${D})`, "gu");
const PHONE_NUMBER = String.raw`\+?\(?${D}{1,4}\)?(?:${SEP}?${D}{2,5}){1,5}(?!${D})`;
const PHONE_LABELS = ["tel", "phone", "mobile", "cell", "whatsapp", "viber", "telegram"].map(ci).join("|");
const PHONE_LABELLED = new RegExp(
  String.raw`(?<label>(?<!${W})(?:${PHONE_LABELS})(?!${W})|전화(?:번호)?|연락처|핸드폰|휴대폰)${S}*[:：]?${S}*${PHONE_NUMBER}`,
  "gu",
);
const PHONE_INTL = new RegExp(String.raw`(?<![\p{L}\p{N}_+])\+${D}{1,3}${SEP}?\(?${D}{1,4}\)?(?:${SEP}?${D}{2,4}){2,4}(?!${D})`, "gu");
const PHONE_KR = new RegExp(String.raw`(?<![${D},.])0${D}{1,2}${SEP}?${D}{3,4}${SEP}?${D}{4}(?![${D},])`, "gu");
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
  s = sub("plate", PLATE, () => "[PLATE]", s);
  s = sub("phone", PHONE_LABELLED, (_m, g) => `${g.label}: [PHONE]`, s);
  s = sub("phone", PHONE_INTL, () => "[PHONE]", s);
  s = sub("phone", PHONE_KR, () => "[PHONE]", s);
  s = sub("name", OWNER_LABELLED, (_m, g) => `${g.label}: [NAME]`, s);
  s = sub("name", NAME_LABELLED, (_m, g) => `${g.pre}${g.label}: [NAME]`, s);
  return { text: s, counts };
}
