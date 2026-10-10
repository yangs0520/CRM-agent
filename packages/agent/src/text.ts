import { escapeRegExp } from "./pyre.js";

export { escapeRegExp };

export function normalizeCategory(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const v = String(value).trim().toLowerCase();
  return v || null;
}

const ND = /^\p{Nd}$/u;
const digitCache = new Map<number, number>();

/**
 * Value of a decimal digit (0-9). Unicode encodes every decimal digit set as ten
 * consecutive code points starting at zero, so the value is the offset within the run.
 */
export function digitValue(cp: number): number {
  let v = digitCache.get(cp);
  if (v === undefined) {
    let start = cp;
    while (start > 0 && ND.test(String.fromCodePoint(start - 1))) start -= 1;
    v = (cp - start) % 10;
    digitCache.set(cp, v);
  }
  return v;
}

/**
 * Map every decimal digit to ASCII, so Number() reads what Python's int() / float()
 * read (PRD §3 R7). One digit stays one character.
 */
export function normalizeDigits(text: string): string {
  return text.replace(/\p{Nd}/gu, (ch) => {
    const cp = ch.codePointAt(0)!;
    return cp < 0x80 ? ch : String(digitValue(cp));
  });
}

/**
 * One UTF-16 unit per code point, so string indices equal Python's. Astral decimal
 * digits become the full-width digit of the same value (still \d, still not ASCII);
 * every other astral character (emoji, ...) becomes U+E000, which no parser pattern matches.
 */
export function toCodePointUnits(text: string): string {
  return text.replace(/[\u{10000}-\u{10FFFF}]/gu, (ch) =>
    ND.test(ch) ? String.fromCharCode(0xff10 + digitValue(ch.codePointAt(0)!)) : "\ue000",
  );
}
