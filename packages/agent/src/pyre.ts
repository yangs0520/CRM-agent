/**
 * Python `re` semantics as JavaScript RegExp source fragments (PRD §3 R7).
 *
 * Python's str patterns are Unicode-aware where JavaScript's are not, and the two
 * disagree on whitespace and on case folding. Checked against CPython over every
 * assigned code point: D and W match exactly; S is CPython's whitespace set.
 * Patterns using these fragments need the `u` flag.
 */

/** Python \d - any decimal digit (Arabic-Indic, full-width, ...). */
export const D = String.raw`\p{Nd}`;
/** Python \w - letters, digits, numerics and "_". */
export const W = String.raw`[\p{L}\p{N}_]`;
/** Members of Python's \s, for use inside a character class. */
export const S_CHARS = String.raw`\t\n\v\f\r\x1c-\x20\x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000`;
/** Python \s - adds U+001C-001F and U+0085, has no U+FEFF (JavaScript's \s is the reverse). */
export const S = `[${S_CHARS}]`;
/** Python (?m)^ - start of text or after "\n" only (JavaScript's m flag also breaks on \r, U+2028, U+2029). */
export const LINE_START = String.raw`(?<![^\n])`;

/**
 * Characters Python's IGNORECASE treats as equal to an ASCII letter. JavaScript's
 * i flag knows ſ and the Kelvin sign but not the dotted / dotless i.
 */
const CASE_EXTRA: Readonly<Record<string, string>> = { i: "\u0130\u0131", k: "\u212a", s: "\u017f" };

/** One ASCII letter, case-insensitive the way Python matches it: `[Ii İı]`. */
export function ciChar(ch: string): string {
  const lo = ch.toLowerCase();
  return `[${ch.toUpperCase()}${lo}${CASE_EXTRA[lo] ?? ""}]`;
}

/** An ASCII literal matched as Python's (?i:...) would, without a global i flag. */
export function ci(literal: string): string {
  return [...literal].map((ch) => (/[a-z]/i.test(ch) ? ciChar(ch) : escapeRegExp(ch))).join("");
}

/** Python `[a-z]` under IGNORECASE, for text that is already lower-cased (İ cannot occur). */
export const LOWER_AZ_I = "a-z\u0131";

export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const STRIP = new RegExp(`^${S}+|${S}+$`, "gu");

/** Python str.strip() - same whitespace set as \s. */
export function pyStrip(s: string): string {
  return s.replace(STRIP, "");
}
