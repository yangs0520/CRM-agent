/**
 * Customer block (PRD §3 R6): customer attributes kept outside the 576 layout, so the
 * v6 layout contract never changes. Version `cb1`, 45 values:
 * country (28) · channel (5) · language (5) · tier (4) · budget band · recency · frequency · monetary.
 */
export const CUSTOMER_BLOCK_VERSION = "cb1";

/**
 * The cb1 country vocabulary, fixed: destinations the parser learns later (COUNTRY_ALIASES) count as
 * "other" here, so stored cb1 blocks keep their size and meaning.
 */
const COUNTRIES = [
  "RU", "KZ", "KG", "UZ", "TJ", "MN", "GE", "UA", "AE", "JO", "EG", "LY", "IQ", "SY", "YE",
  "CL", "PE", "PY", "DO", "PH", "VN", "KH", "MM", "NG", "GH", "KE", "TZ", "other",
];
const CHANNELS = ["whatsapp", "messenger", "instagram", "webform", "other"];
const LANGUAGES = ["en", "ko", "ru", "ar", "other"];
const TIERS = ["A", "B", "C", "other"];

export const CUSTOMER_BLOCK_DIM = COUNTRIES.length + CHANNELS.length + LANGUAGES.length + TIERS.length + 4;

export interface CustomerBlockInput {
  country: string | null;
  channel: string | null;
  language: string | null;
  tier: string | null;
  /** KRW. */
  avg_budget: number | null;
  recency_score: number;
  frequency_score: number;
  monetary_score: number;
}

function oneHot(vocab: readonly string[], value: string | null, normalise: (s: string) => string = (s) => s): number[] {
  const v = value ? normalise(value) : "other";
  const idx = vocab.indexOf(v) >= 0 ? vocab.indexOf(v) : vocab.length - 1;
  return vocab.map((_, i) => (i === idx ? 1 : 0));
}

/** Budget band on a log scale: 100만원 -> 0, 10억원 -> 1. */
export function budgetBand(krw: number | null): number {
  if (!krw || krw <= 0) return 0;
  return Math.min(1, Math.max(0, (Math.log10(krw) - 6) / 3));
}

export function customerBlock(c: CustomerBlockInput): number[] {
  return [
    ...oneHot(COUNTRIES, c.country, (s) => s.toUpperCase()),
    ...oneHot(CHANNELS, c.channel, (s) => s.toLowerCase()),
    ...oneHot(LANGUAGES, c.language, (s) => s.toLowerCase().slice(0, 2)),
    ...oneHot(TIERS, c.tier, (s) => s.toUpperCase()),
    budgetBand(c.avg_budget),
    c.recency_score,
    c.frequency_score,
    c.monetary_score,
  ];
}
