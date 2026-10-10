/**
 * The 576 weighted score and the weighted space (PRD §3 R6).
 *
 *   score(a, b) = Σ_b w_b² · cos_b(a, b) ÷ Σ_b w_b²   over blocks present in both vectors
 *
 * Production calls the encoding core's own score function so CRM and AUTO AUCTION
 * ANALYSIS rank identically; `referenceScore` implements the codebook formula for
 * tests and for the parity check against the core (EncodingCore.score).
 */
import type { BlockId } from "@crm/contracts";
import { BLOCKS, TOTAL_DIM, type WeightProfile } from "./layout.js";

export type Vector576 = Float32Array | Float64Array | readonly number[];

function blockNorm(v: Vector576, offset: number, dim: number): number {
  let s = 0;
  for (let i = offset; i < offset + dim; i++) {
    const x = v[i] ?? 0;
    s += x * x;
  }
  return Math.sqrt(s);
}

/** Blocks with any non-zero value - a missing block is stored as zeros plus a missing bit. */
export function presentBlocks(v: Vector576): BlockId[] {
  assertDim(v);
  return BLOCKS.filter((b) => blockNorm(v, b.offset, b.dim) > 0).map((b) => b.id);
}

export function referenceScore(a: Vector576, b: Vector576, weights: WeightProfile): number {
  assertDim(a);
  assertDim(b);
  let num = 0;
  let den = 0;
  for (const spec of BLOCKS) {
    const w2 = weights[spec.id] ** 2;
    if (w2 === 0) continue;
    const na = blockNorm(a, spec.offset, spec.dim);
    const nb = blockNorm(b, spec.offset, spec.dim);
    if (na === 0 || nb === 0) continue; // only blocks both vectors have
    let dot = 0;
    for (let i = spec.offset; i < spec.offset + spec.dim; i++) dot += (a[i] ?? 0) * (b[i] ?? 0);
    num += w2 * (dot / (na * nb));
    den += w2;
  }
  return den === 0 ? 0 : num / den;
}

/**
 * Weighted space for k-means: each present block scaled to unit length × w_b, then the whole
 * vector to unit length. When two vectors have the same blocks, their plain cosine here equals
 * `referenceScore`; with different block sets the exact score is recomputed at ranking time.
 */
export function toWeightedSpace(v: Vector576, weights: WeightProfile): Float64Array {
  assertDim(v);
  const out = new Float64Array(TOTAL_DIM);
  for (const spec of BLOCKS) {
    const w = weights[spec.id];
    const n = blockNorm(v, spec.offset, spec.dim);
    if (w === 0 || n === 0) continue;
    for (let i = spec.offset; i < spec.offset + spec.dim; i++) out[i] = ((v[i] ?? 0) / n) * w;
  }
  return normalize(out);
}

/** Weighted mean of vectors (customer preference = mean of the lots a customer engaged with). */
export function weightedMean(vectors: readonly Vector576[], weights: readonly number[]): Float64Array {
  if (vectors.length !== weights.length) throw new Error("vectors and weights differ in length");
  const out = new Float64Array(TOTAL_DIM);
  vectors.forEach((v, k) => {
    assertDim(v);
    const w = weights[k] ?? 0;
    for (let i = 0; i < TOTAL_DIM; i++) out[i] = (out[i] ?? 0) + w * (v[i] ?? 0);
  });
  return normalize(out);
}

export function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  return na === 0 || nb === 0 ? 0 : dot / Math.sqrt(na * nb);
}

export function normalize(v: Float64Array): Float64Array {
  let s = 0;
  for (const x of v) s += x * x;
  if (s === 0) return v;
  const n = Math.sqrt(s);
  for (let i = 0; i < v.length; i++) v[i] = (v[i] ?? 0) / n;
  return v;
}

function assertDim(v: Vector576): void {
  if (v.length !== TOTAL_DIM) throw new Error(`expected a ${TOTAL_DIM}-dim vector, got ${v.length}`);
}

/** Cosine of one block of two vectors (0 when either block is absent). */
export function blockCos(a: Vector576, b: Vector576, id: BlockId): number {
  const spec = BLOCKS.find((s) => s.id === id)!;
  const na = blockNorm(a, spec.offset, spec.dim);
  const nb = blockNorm(b, spec.offset, spec.dim);
  if (na === 0 || nb === 0) return 0;
  let dot = 0;
  for (let i = spec.offset; i < spec.offset + spec.dim; i++) dot += (a[i] ?? 0) * (b[i] ?? 0);
  return dot / (na * nb);
}

/**
 * Block-wise weighted mean in the v6 layout: each block is the weighted sum of the unit
 * block vectors of the inputs that have that block, scaled back to unit length. Blocks
 * nobody has stay zero (absent). Inputs may carry only some blocks (an inquiry has T
 * only), and block scales never leak into each other. Negative weights pull away.
 */
export function blockwiseMean(vectors: readonly Vector576[], weights: readonly number[]): Float64Array {
  if (vectors.length !== weights.length) throw new Error("vectors and weights differ in length");
  const out = new Float64Array(TOTAL_DIM);
  for (const spec of BLOCKS) {
    let used = false;
    vectors.forEach((v, k) => {
      assertDim(v);
      const w = weights[k] ?? 0;
      const n = blockNorm(v, spec.offset, spec.dim);
      if (w === 0 || n === 0) return;
      used = true;
      for (let i = spec.offset; i < spec.offset + spec.dim; i++) out[i] = (out[i] ?? 0) + (w * (v[i] ?? 0)) / n;
    });
    if (!used) continue;
    const n = blockNorm(out, spec.offset, spec.dim);
    for (let i = spec.offset; i < spec.offset + spec.dim; i++) out[i] = n > 1e-12 ? (out[i] ?? 0) / n : 0;
  }
  return out;
}

/** A v6 vector holding only the T block (e.g. a query embedding). */
export function tOnly(t: ArrayLike<number>): Float64Array {
  const spec = BLOCKS.find((s) => s.id === "T")!;
  if (t.length !== spec.dim) throw new Error(`T block must have ${spec.dim} dims, got ${t.length}`);
  const out = new Float64Array(TOTAL_DIM);
  for (let i = 0; i < spec.dim; i++) out[spec.offset + i] = t[i] ?? 0;
  return out;
}
