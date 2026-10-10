/**
 * Spherical k-means (cosine geometry) with k-means++ seeding, silhouette-based choice
 * of k and singleton avoidance - the algorithm of the earlier implementation, with a
 * seeded PRNG so runs are reproducible (PRD §3 R7: assignments are compared by quality,
 * not bit for bit).
 */

export type Row = Float64Array;

/** mulberry32 - small, fast, seedable. */
export function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function l2(v: ArrayLike<number>): Float64Array {
  let s = 0;
  for (let i = 0; i < v.length; i++) s += (v[i] ?? 0) ** 2;
  const out = new Float64Array(v.length);
  if (s === 0) return out;
  const n = Math.sqrt(s);
  for (let i = 0; i < v.length; i++) out[i] = (v[i] ?? 0) / n;
  return out;
}

export function dot(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += (a[i] ?? 0) * (b[i] ?? 0);
  return s;
}

const dist2 = (a: Row, b: Row): number => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += ((a[i] ?? 0) - (b[i] ?? 0)) ** 2;
  return s;
};

export interface KMeansResult {
  centroids: Row[];
  labels: number[];
  inertia: number;
  k: number;
  silhouette: number | null;
  kScores: Record<number, number>;
}

function seedCentroids(X: Row[], k: number, rand: () => number): Row[] {
  const n = X.length;
  const centroids: Row[] = [Float64Array.from(X[Math.floor(rand() * n)]!)];
  const d2 = X.map((x) => dist2(x, centroids[0]!));
  while (centroids.length < k) {
    const total = d2.reduce((a, b) => a + b, 0);
    let idx: number;
    if (total <= 0) idx = Math.floor(rand() * n);
    else {
      let r = rand() * total;
      idx = 0;
      while (idx < n - 1 && r >= d2[idx]!) r -= d2[idx++]!;
    }
    const c = Float64Array.from(X[idx]!);
    centroids.push(c);
    X.forEach((x, i) => (d2[i] = Math.min(d2[i]!, dist2(x, c))));
  }
  return centroids;
}

function singleRun(X: Row[], k: number, rand: () => number, maxIter: number, tol: number): { centroids: Row[]; labels: number[]; inertia: number } {
  let centroids = seedCentroids(X, k, rand);
  let labels = new Array<number>(X.length).fill(0);
  for (let iter = 0; iter < maxIter; iter++) {
    const sims = X.map((x) => centroids.map((c) => dot(x, c)));
    const next = sims.map((row) => row.indexOf(Math.max(...row)));
    const nextCentroids: Row[] = [];
    for (let j = 0; j < k; j++) {
      const members = X.filter((_, i) => next[i] === j);
      if (!members.length) {
        // re-seed an empty cluster with the point farthest from its centroid
        let worst = 0;
        let worstSim = Infinity;
        sims.forEach((row, i) => {
          const m = Math.max(...row);
          if (m < worstSim) [worstSim, worst] = [m, i];
        });
        nextCentroids.push(Float64Array.from(X[worst]!));
        next[worst] = j;
      } else {
        const mean = new Float64Array(X[0]!.length);
        for (const m of members) for (let d = 0; d < mean.length; d++) mean[d] = (mean[d] ?? 0) + (m[d] ?? 0) / members.length;
        nextCentroids.push(l2(mean));
      }
    }
    const shift = Math.max(...nextCentroids.map((c, j) => Math.sqrt(dist2(c, centroids[j]!))));
    centroids = nextCentroids;
    labels = next;
    if (shift < tol) break;
  }
  const inertia = X.reduce((s, x, i) => s + (1 - dot(x, centroids[labels[i]!]!)), 0);
  return { centroids, labels, inertia };
}

export function kmeans(rows: ArrayLike<number>[], k: number, opts: { nInit?: number; maxIter?: number; seed?: number; tol?: number } = {}): KMeansResult {
  const X = rows.map(l2);
  if (!X.length) return { centroids: [], labels: [], inertia: 0, k: 0, silhouette: null, kScores: {} };
  const kk = Math.max(1, Math.min(k, X.length));
  const rand = prng(opts.seed ?? 0);
  let best: ReturnType<typeof singleRun> | null = null;
  for (let r = 0; r < Math.max(1, opts.nInit ?? 5); r++) {
    const run = singleRun(X, kk, rand, opts.maxIter ?? 100, opts.tol ?? 1e-6);
    if (!best || run.inertia < best.inertia) best = run;
  }
  return { ...best!, k: kk, silhouette: null, kScores: {} };
}

/** Mean silhouette with cosine distance; null with fewer than two clusters. */
export function silhouette(rows: ArrayLike<number>[], labels: readonly number[]): number | null {
  const X = rows.map(l2);
  const uniq = [...new Set(labels)];
  if (uniq.length < 2 || X.length <= uniq.length) return null;
  const D = X.map((a) => X.map((b) => 1 - dot(a, b)));
  let total = 0;
  X.forEach((_, i) => {
    const own = labels.map((l, j) => l === labels[i] && j !== i);
    const nOwn = own.filter(Boolean).length;
    if (!nOwn) return; // s = 0
    const a = D[i]!.reduce((s, d, j) => s + (own[j] ? d : 0), 0) / nOwn;
    let b = Infinity;
    for (const c of uniq) {
      if (c === labels[i]) continue;
      const idx = labels.map((l, j) => (l === c ? j : -1)).filter((j) => j >= 0);
      if (idx.length) b = Math.min(b, idx.reduce((s, j) => s + D[i]![j]!, 0) / idx.length);
    }
    if (Number.isFinite(b)) total += (b - a) / Math.max(a, b, 1e-12);
  });
  return total / X.length;
}

/** k by silhouette over [kMin, kMax], avoiding clusters smaller than minClusterSize when possible. */
export function chooseK(rows: ArrayLike<number>[], kMin = 2, kMax = 8, opts: { seed?: number; minClusterSize?: number } = {}): { k: number; scores: Record<number, number> } {
  const n = rows.length;
  if (n < 2) return { k: Math.max(1, n), scores: {} };
  const hi = Math.max(1, Math.min(kMax, n - 1, Math.max(2, Math.floor(n / 3))));
  const lo = Math.max(1, Math.min(kMin, hi));
  const scores: Record<number, number> = {};
  const valid: Record<number, boolean> = {};
  for (let k = Math.max(2, lo); k <= hi; k++) {
    const res = kmeans(rows, k, { nInit: 3, seed: opts.seed });
    const s = silhouette(rows, res.labels);
    if (s === null) continue;
    scores[k] = s;
    const sizes = Array.from({ length: k }, (_, j) => res.labels.filter((l) => l === j).length);
    valid[k] = Math.min(...sizes) >= (opts.minClusterSize ?? 2);
  }
  const ks = Object.keys(scores).map(Number);
  if (!ks.length) return { k: lo, scores };
  const pool = ks.filter((k) => valid[k]).length ? ks.filter((k) => valid[k]) : ks;
  pool.sort((a, b) => scores[b]! - scores[a]! || a - b);
  return { k: pool[0]!, scores };
}

/** k-means with automatic k when `k` is null; attaches silhouette and per-k scores. */
export function fitClusters(rows: ArrayLike<number>[], k: number | null, opts: { kMin?: number; kMax?: number; seed?: number } = {}): KMeansResult {
  let scores: Record<number, number> = {};
  let kk = k;
  if (kk === null) ({ k: kk, scores } = chooseK(rows, opts.kMin ?? 2, opts.kMax ?? 8, { seed: opts.seed }));
  const res = kmeans(rows, kk, { seed: opts.seed });
  return { ...res, silhouette: silhouette(rows, res.labels), kScores: scores };
}

/** Nearest centroid (cosine) and its similarity. */
export function nearest(row: ArrayLike<number>, centroids: readonly Row[]): { index: number; similarity: number } {
  const x = l2(row);
  let index = -1;
  let similarity = -Infinity;
  centroids.forEach((c, j) => {
    const s = dot(x, l2(c));
    if (s > similarity) [similarity, index] = [s, j];
  });
  return { index, similarity: index < 0 ? 0 : similarity };
}
