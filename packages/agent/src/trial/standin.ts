/**
 * Stand-in vectors for the trial console. NOT the VECTORBOOK v6 encoder.
 *
 * The query side needs a T embedding, and the enc-2.1.0 text model (arctic-embed) is not
 * available to the trial. So lots and queries share one hashed T: canonical alias tokens
 * (Korean and English fold together; model ×3, make ×2), word tokens and model years, each labelled
 * with its kind and FNV-hashed with two seeds into two of 256 signed buckets, so a model and a year
 * that share one bucket by chance still share only half of their weight. Without lot_norm / nodes
 * files every other block is hashed from the dashboard fields too (V from VIN 1-11, C codes, options,
 * N values, part severities).
 */
import { createHash } from "node:crypto";
import type { SidecarRelease } from "@crm/contracts";
import { BLOCKS, type EmbedderClient } from "@crm/encoding";
import { BODY_ALIASES, FUEL_ALIASES, MAKE_ALIASES, MODEL_ALIASES, TRANS_ALIASES } from "../parser/aliases.js";
import { matchAliases } from "../parser/rules.js";
import type { TrialLot } from "./aaa-files.js";

export const STANDIN_LABEL = "시험 대체 벡터 — VECTORBOOK v6 / enc-2.1.0 아님";
export const STANDIN_T_LABEL = "T(문장) 블록은 시험용 해시 — arctic-embed 아님";
export const STANDIN_FINGERPRINT = "sha256:" + createHash("sha256").update("crm-trial-standin-t/2").digest("hex");

const SPELLINGS = new Set([MAKE_ALIASES, MODEL_ALIASES, FUEL_ALIASES, BODY_ALIASES, TRANS_ALIASES].flatMap((t) => t.map(([alias]) => alias.toLowerCase())));
/** Inquiry filler words and greetings that say nothing about the vehicle. */
const STOP = new Set([
  "년식", "이상", "이하", "정도", "만원", "예산", "주행", "구매", "원합니다", "찾습니다",
  "please", "need", "want", "budget", "year", "years", "km", "under", "over", "looking", "for", "the", "and", "with", "from",
  "good", "hello", "hi", "take", "by", "god", "we", "cars", "maximum", "per", "clean", "units",
]);

const FNV_SEED = 0x811c9dc5;
/** Second seed of the stand-in T; a new seed moves every trial rank, so it goes with a new STANDIN_FINGERPRINT. */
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
  [MODEL_ALIASES, 3],
  [MAKE_ALIASES, 2],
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

/** The trial tokens labelled by kind ("a:sorento", "w:mq4", "y:2019"), so a word never hashes like an alias or a year. */
function tokenKinds(text: string): string[] {
  const { canon, words, years } = tokenParts(text);
  return [...canon.map((c) => `a:${c}`), ...words.map((w) => `w:${w}`), ...years.map((y) => `y:${y}`)];
}

/** Each token into two signed buckets (two FNV seeds), L2-normalised. */
function hashTokens2(tokens: readonly string[], dim: number): Float64Array {
  const v = new Float64Array(dim);
  for (const t of tokens) {
    for (const seed of [FNV_SEED, FNV_SEED_2]) {
      const h = fnv(t, seed);
      v[h % dim] = (v[h % dim] ?? 0) + ((h >>> 16) & 1 ? 1 : -1);
    }
  }
  return unit(v);
}

export function standinT(text: string): Float64Array {
  return hashTokens2(tokenKinds(text), 256);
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
