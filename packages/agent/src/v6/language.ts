/**
 * Which language an inquiry is in, by script (PRD FR-2.20, Q7): Korean and English are
 * searched and dispatched; other languages go to a sales representative until the
 * translation feature exists (planned only - Q20.1).
 */
export type InquiryLanguage = "ko" | "en" | "ru" | "ar" | "other";

export function detectLanguage(text: string): InquiryLanguage {
  // letters only: Arabic-Indic digits and separators are Script=Arabic but say nothing about the language
  const count = (re: RegExp) => (text.match(re) ?? []).length;
  const hangul = count(/(?=\p{L})\p{Script=Hangul}/gu);
  const latin = count(/(?=\p{L})\p{Script=Latin}/gu);
  const cyrillic = count(/(?=\p{L})\p{Script=Cyrillic}/gu);
  const arabic = count(/(?=\p{L})\p{Script=Arabic}/gu);
  const max = Math.max(hangul, latin, cyrillic, arabic);
  if (max === 0) return "other";
  if (hangul === max) return "ko";
  if (cyrillic === max) return "ru";
  if (arabic === max) return "ar";
  return "en";
}

export const AUTO_LANGUAGES: ReadonlySet<InquiryLanguage> = new Set(["ko", "en"]);
