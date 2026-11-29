/**
 * Stand-in vectors for the trial console. NOT the VECTORBOOK v6 encoder.
 *
 * The query side needs a T embedding, and the enc-2.1.0 text model (arctic-embed) is not
 * available to the trial. So lots and queries share one T of 256 buckets: every canonical alias name
 * (Korean and English fold together; model ×3, make ×2) and every model year 1990-2035 has a bucket of
 * its own, so no model, make, fuel or year can add to or cancel another by chance; the remaining
 * buckets hold the other word tokens, FNV-hashed with two seeds into two signed buckets each. Without
 * lot_norm / nodes files every other block is hashed from the dashboard fields too (V from VIN 1-11,
 * C codes, options, N values, part severities).
 */
import { createHash } from "node:crypto";
import type { SidecarRelease } from "@crm/contracts";
import { BLOCKS, type EmbedderClient } from "@crm/encoding";
import { BODY_ALIASES, FUEL_ALIASES, TRANS_ALIASES } from "../parser/aliases.js";
import { matchAliases } from "../parser/rules.js";
import { STANDIN_MAKE_ALIASES, STANDIN_MODEL_ALIASES } from "./standin-vocab.js";
import type { TrialLot } from "./aaa-files.js";

export const STANDIN_LABEL = "시험 대체 벡터 — VECTORBOOK v6 / enc-2.1.0 아님";
export const STANDIN_T_LABEL = "T(문장) 블록은 시험용 해시 — arctic-embed 아님";
export const STANDIN_FINGERPRINT = "sha256:" + createHash("sha256").update("crm-trial-standin-t/3").digest("hex");

const SPELLINGS = new Set([STANDIN_MAKE_ALIASES, STANDIN_MODEL_ALIASES, FUEL_ALIASES, BODY_ALIASES, TRANS_ALIASES].flatMap((t) => t.map(([alias]) => alias.toLowerCase())));
/**
 * Inquiry filler words and greetings that say nothing about the vehicle, and the label words nearly every
 * lot carries (자동(토크컨버터), 중형): those rank nothing, and a query word hashed onto one of them would
 * move every lot at once.
 */
const STOP = new Set([
  "년식", "이상", "이하", "정도", "만원", "예산", "주행", "구매", "원합니다", "찾습니다",
  "please", "need", "want", "budget", "year", "years", "km", "under", "over", "looking", "for", "the", "and", "with", "from",
  "good", "hello", "hi", "take", "by", "god", "we", "cars", "maximum", "per", "clean", "units",
  "토크컨버터", "중형",
]);

const FNV_SEED = 0x811c9dc5;
/** Second seed of the stand-in T word buckets; a new seed moves every trial rank, so it goes with a new STANDIN_FINGERPRINT. */
const FNV_SEED_2 = 0x050c5d1f;
const fnv = (s: string, seed = FNV_SEED): number => {
  let h = seed;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h;
};

function unit(v: Float64Array): Float64Array {
  let n = 0;
  for (const x of v) n += x * x;
  if (n) for (let i = 0; i < v.length; i++) v[i] = v[i]! / Math.sqrt(n);
  return v;
}

/** Tokens into `dim` signed buckets, L2-normalised (all zero when there are no tokens). */
export function hashTokens(tokens: readonly string[], dim: number): Float64Array {
  const v = new Float64Array(dim);
  for (const t of tokens) {
    const h = fnv(t);
    v[h % dim] = (v[h % dim] ?? 0) + ((h >>> 16) & 1 ? 1 : -1);
  }
  return unit(v);
}

/** Weighted features into `dim` buckets by name, L2-normalised. */
function hashWeighted(items: ReadonlyArray<readonly [string, number]>, dim: number): Float64Array {
  const v = new Float64Array(dim);
  for (const [name, value] of items) {
    const h = fnv(name);
    v[h % dim] = (v[h % dim] ?? 0) + ((h >>> 16) & 1 ? value : -value);
  }
  return unit(v);
}

/** Model years 19xx/20xx that are not money or distance ("2000만원" and "2000~3000만원" are budgets). */
const UNIT = "(?:만|천|원|km|킬로|cc|달러|usd|krw)";
const YEAR = new RegExp(String.raw`(?<![\d.,])((?:19|20)\d{2})(?![\d.,])(?!\s*${UNIT})(?!\s*(?:~|-|–|에서|to)\s*\d[\d.,]*\s*${UNIT})`, "gu");

/** How often a canonical token counts: the model says most about the vehicle, then the make. */
const WEIGHTS: ReadonlyArray<readonly [ReadonlyArray<readonly [string, string]>, number]> = [
  [STANDIN_MODEL_ALIASES, 3],
  [STANDIN_MAKE_ALIASES, 2],
  [FUEL_ALIASES, 1],
  [BODY_ALIASES, 1],
  [TRANS_ALIASES, 1],
];

function tokenParts(text: string): { canon: string[]; words: string[]; years: string[] } {
  const low = text.normalize("NFC").toLowerCase();
  const canon = WEIGHTS.flatMap(([t, n]) => matchAliases(low, t).flatMap((c) => Array<string>(n).fill(c)));
  const words = (low.match(/\p{L}[\p{L}\p{N}]+/gu) ?? []).filter((w) => !SPELLINGS.has(w) && !STOP.has(w));
  const years = [...low.matchAll(YEAR)].map((m) => m[1]!);
  return { canon, words, years };
}

/** Canonical alias names (model ×3, make ×2) + other word tokens + model years. */
export function trialTokens(text: string): string[] {
  const { canon, words, years } = tokenParts(text);
  return [...canon, ...words, ...years];
}

/** Layout of the stand-in T: one bucket per canonical alias name, then one per model year, then the word buckets. */
const T_DIM = 256;
const CANON_BUCKET = new Map([...new Set(WEIGHTS.flatMap(([t]) => t.map(([, c]) => c)))].map((c, i) => [c, i] as const));
const FIRST_YEAR = 1990;
const LAST_YEAR = 2035;
const YEAR_BUCKET = CANON_BUCKET.size;
const WORD_BUCKET = YEAR_BUCKET + (LAST_YEAR - FIRST_YEAR + 1);
const WORD_BUCKETS = T_DIM - WORD_BUCKET;
if (WORD_BUCKETS < 64) throw new Error(`stand-in T: ${CANON_BUCKET.size} alias names leave only ${WORD_BUCKETS} word buckets`);

/**
 * Aliases and years add their count to their own bucket (model ×3 is 3); a word adds ±1/√2 to each of two
 * hashed word buckets, so it weighs as much as one year and a collision of two words costs half of it.
 */
export function standinT(text: string): Float64Array {
  const { canon, words, years } = tokenParts(text);
  const v = new Float64Array(T_DIM);
  const add = (i: number, x: number) => (v[i] = (v[i] ?? 0) + x);
  for (const c of canon) add(CANON_BUCKET.get(c)!, 1);
  for (const y of years.map(Number)) if (y >= FIRST_YEAR && y <= LAST_YEAR) add(YEAR_BUCKET + y - FIRST_YEAR, 1);
  for (const w of words) {
    for (const seed of [FNV_SEED, FNV_SEED_2]) {
      const h = fnv(w, seed);
      add(WORD_BUCKET + (h % WORD_BUCKETS), (h >>> 16) & 1 ? Math.SQRT1_2 : -Math.SQRT1_2);
    }
  }
  return unit(v);
}

/** The lot sentence the stand-in T is built from (no VIN, no prices). */
export function lotText(l: TrialLot): string {
  return [l.year, l.maker, l.family, l.gen, l.trim, l.fuel_label, l.body_label, l.transmission_label].filter((x) => x !== null && x !== "").join(" ");
}

function put(vec: Float32Array, block: string, values: ArrayLike<number>): void {
  const spec = BLOCKS.find((b) => b.id === block)!;
  for (let i = 0; i < spec.dim; i++) vec[spec.offset + i] = values[i] ?? 0;
}

/** All six blocks hashed from the dashboard fields (dashboard-only days). */
export function standinVector(l: TrialLot, t: ArrayLike<number>): Float32Array {
  const vec = new Float32Array(576);
  if (l.vin11) put(vec, "V", hashTokens([`wmi:${l.vin11.slice(0, 3)}`, `vds:${l.vin11.slice(3, 8)}`, `vis:${l.vin11.slice(9, 11)}`], 64));
  put(vec, "C", hashTokens(Object.entries(l.c).flatMap(([field, codes]) => codes.map((code) => `${field}=${code}`)), 72));
  put(vec, "O", hashTokens(l.options.map((o) => o.code), 40));
  put(vec, "T", t);
  put(vec, "N", hashWeighted(Object.entries(l.n), 16));
  put(vec, "S", hashWeighted(l.parts.map((p) => [p.code, p.value ?? 1] as const), 128));
  return vec;
}

/** Real v6 V/C/O/N/S (O node prefix ⊕ lot400) with the stand-in T in place of the arctic T. */
export function realWithStandinT(o176: ArrayLike<number>, lot400: ArrayLike<number>, t: ArrayLike<number>): Float32Array {
  const vec = new Float32Array(576);
  for (let i = 0; i < 176; i++) vec[i] = o176[i] ?? 0;
  for (let i = 0; i < 400; i++) vec[176 + i] = lot400[i] ?? 0;
  put(vec, "T", t);
  return vec;
}

/** Query-side embedder of the trial: the same hashed T as the lots, under the trial release. */
export class TrialEmbedder implements EmbedderClient {
  constructor(private readonly info: SidecarRelease) {}
  async embedQueries(texts: readonly string[]): Promise<Float32Array[]> {
    return texts.map((t) => Float32Array.from(standinT(t)));
  }
  async release(): Promise<SidecarRelease> {
    return this.info;
  }
}
