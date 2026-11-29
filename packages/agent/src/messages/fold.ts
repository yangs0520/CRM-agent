/**
 * Text folding shared by the message classifier and the learned model (impl-decisions R6, R8).
 *
 * Keyword rules and tokens are written for the folded text: lower case; Latin, Cyrillic and Greek
 * accents removed ("vídeo" → "video", "перевёл" → "перевел", but й stays й); Arabic harakat and
 * tatweel dropped and letter variants unified (أ إ آ ٱ → ا, ة → ه, ى ئ → ي, ؤ → و, ک → ك, ی → ي);
 * full-width ASCII → ASCII; every space (NBSP, U+202F, tabs) → " "; bidi and zero-width marks
 * dropped; typographic apostrophes → "'". Hangul is kept as it is (NFD would split syllables).
 *
 * `map[i]` is the index in the original string of folded unit i (one extra entry at the end), so a
 * match in the folded text is a span of the original - evidence always quotes the customer's text.
 */
export interface Folded {
  text: string;
  /** Original index per folded UTF-16 unit, plus `map[text.length] = original.length`. */
  map: number[];
}

const ARABIC_MAP: Readonly<Record<string, string>> = {
  "أ": "ا", "إ": "ا", "آ": "ا", "ٱ": "ا", "ة": "ه", "ى": "ي", "ئ": "ي", "ؤ": "و", "ک": "ك", "ی": "ي",
};
const DROP = /[\u0640\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff\u00ad]/u;
const MARK = /\p{M}/u;
const SPACE = /\s/u;
const HANGUL = /\p{Script=Hangul}/u;
const APOSTROPHES = /[\u2018\u2019\u02bc\u0060\u00b4]/u;

function foldChar(ch: string): string {
  if (HANGUL.test(ch)) return ch;
  if (DROP.test(ch) || MARK.test(ch)) return "";
  if (SPACE.test(ch)) return " ";
  if (APOSTROPHES.test(ch)) return "'";
  const cp = ch.codePointAt(0)!;
  if (cp >= 0xff01 && cp <= 0xff5e) return String.fromCharCode(cp - 0xfee0).toLowerCase();
  const ar = ARABIC_MAP[ch];
  if (ar) return ar;
  if (ch === "й" || ch === "Й") return "й";
  return ch.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\p{M}/gu, "");
}

/**
 * A regex source with its letters folded as fold() folds text, so patterns can be written in plain
 * spelling ("хёндэ", "ابغى", "vídeo"). Only non-ASCII letters change; regex syntax is ASCII.
 */
export function foldPattern(source: string): string {
  return source.replace(/(?![\p{ASCII}])\p{L}/gu, (ch) => {
    const f = foldChar(ch);
    return f.length === 1 ? f : ch;
  });
}

export function fold(original: string): Folded {
  let text = "";
  const map: number[] = [];
  let i = 0;
  for (const ch of original) {
    const out = foldChar(ch);
    for (let k = 0; k < out.length; k += 1) map.push(i);
    text += out;
    i += ch.length;
  }
  map.push(original.length);
  return { text, map };
}

/** The original [start, end) of folded [start, end). */
export function originalSpan(f: Folded, start: number, end: number): [number, number] {
  return [f.map[start] ?? f.map[f.map.length - 1]!, f.map[end] ?? f.map[f.map.length - 1]!];
}
