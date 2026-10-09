"""Dependency-free spherical k-means (cosine geometry) with k-means++ seeding.

Used for both customer-profile clusters (METHOD 1) and vehicle clusters
(AUTO AUCTION ANALYSIS).  Only numpy is required.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np


def l2_normalize(X: np.ndarray, axis: int = -1) -> np.ndarray:
    X = np.asarray(X, dtype=float)
    norm = np.linalg.norm(X, axis=axis, keepdims=True)
    return np.divide(X, norm, out=np.zeros_like(X), where=norm > 0)


def cosine_similarity(a: np.ndarray, B: np.ndarray) -> np.ndarray:
    """Cosine similarity between vector *a* and every row of *B*."""
    a = np.asarray(a, dtype=float).ravel()
    B = np.atleast_2d(np.asarray(B, dtype=float))
    na = np.linalg.norm(a)
    nb = np.linalg.norm(B, axis=1)
    if na == 0:
        return np.zeros(B.shape[0])
    dots = B @ a
    return np.divide(dots, na * nb, out=np.zeros_like(dots), where=nb > 0)


def cosine_matrix(A: np.ndarray, B: np.ndarray) -> np.ndarray:
    A = l2_normalize(np.atleast_2d(A))
    B = l2_normalize(np.atleast_2d(B))
    return A @ B.T


@dataclass
class KMeansResult:
    centroids: np.ndarray
    labels: np.ndarray
    inertia: float
    k: int
    n_iter: int
    silhouette: float | None = None
    k_scores: dict[int, float] = field(default_factory=dict)


def _kmeans_pp_init(X: np.ndarray, k: int, rng: np.random.Generator) -> np.ndarray:
    n = X.shape[0]
    centroids = np.empty((k, X.shape[1]))
    first = rng.integers(n)
    centroids[0] = X[first]
    d2 = np.sum((X - centroids[0]) ** 2, axis=1)
    for i in range(1, k):
        total = d2.sum()
        if total <= 0:
            idx = rng.integers(n)
        else:
            idx = rng.choice(n, p=d2 / total)
        centroids[i] = X[idx]
        d2 = np.minimum(d2, np.sum((X - centroids[i]) ** 2, axis=1))
    return centroids


def _single_run(X: np.ndarray, k: int, rng: np.random.Generator, max_iter: int, tol: float) -> tuple[np.ndarray, np.ndarray, float, int]:
    centroids = _kmeans_pp_init(X, k, rng)
    labels = np.zeros(X.shape[0], dtype=int)
    n_iter = 0
    for n_iter in range(1, max_iter + 1):
        sims = X @ centroids.T  # X and centroids are unit vectors -> cosine
        new_labels = np.argmax(sims, axis=1)
        new_centroids = centroids.copy()
        for j in range(k):
            members = X[new_labels == j]
            if members.shape[0] == 0:
                # re-seed an empty cluster with the point farthest from its centroid
                worst = int(np.argmin(np.max(sims, axis=1)))
                new_centroids[j] = X[worst]
                new_labels[worst] = j
            else:
                new_centroids[j] = members.mean(axis=0)
        new_centroids = l2_normalize(new_centroids)
        shift = float(np.max(np.linalg.norm(new_centroids - centroids, axis=1)))
        centroids, labels = new_centroids, new_labels
        if shift < tol:
            break
    sims = X @ centroids.T
    inertia = float(np.sum(1.0 - sims[np.arange(X.shape[0]), labels]))
    return centroids, labels, inertia, n_iter


def kmeans(
    X: np.ndarray,
    k: int,
    *,
    n_init: int = 5,
    max_iter: int = 100,
    seed: int = 0,
    tol: float = 1e-6,
) -> KMeansResult:
    """Spherical k-means on the rows of X. Rows are L2-normalised internally."""
    X = np.atleast_2d(np.asarray(X, dtype=float))
    n = X.shape[0]
    if n == 0:
        return KMeansResult(np.zeros((0, X.shape[1] if X.ndim == 2 else 0)), np.zeros(0, dtype=int), 0.0, 0, 0)
    k = int(max(1, min(k, n)))
    Xn = l2_normalize(X)
    rng = np.random.default_rng(seed)
    best: tuple[np.ndarray, np.ndarray, float, int] | None = None
    for _ in range(max(1, n_init)):
        run = _single_run(Xn, k, rng, max_iter, tol)
        if best is None or run[2] < best[2]:
            best = run
    assert best is not None
    centroids, labels, inertia, n_iter = best
    return KMeansResult(centroids=centroids, labels=labels, inertia=inertia, k=k, n_iter=n_iter)


def assign(X: np.ndarray, centroids: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Nearest centroid (cosine) for each row. Returns (labels, similarities)."""
    X = np.atleast_2d(np.asarray(X, dtype=float))
    C = np.atleast_2d(np.asarray(centroids, dtype=float))
    if X.shape[0] == 0 or C.shape[0] == 0:
        return np.zeros(X.shape[0], dtype=int), np.zeros(X.shape[0])
    sims = l2_normalize(X) @ l2_normalize(C).T
    labels = np.argmax(sims, axis=1)
    return labels, sims[np.arange(X.shape[0]), labels]


def silhouette_score(X: np.ndarray, labels: np.ndarray, *, sample_size: int = 500, seed: int = 0) -> float | None:
    """Mean silhouette with cosine distance. None when fewer than 2 clusters."""
    X = np.atleast_2d(np.asarray(X, dtype=float))
    labels = np.asarray(labels)
    uniq = np.unique(labels)
    if len(uniq) < 2 or X.shape[0] <= len(uniq):
        return None
    rng = np.random.default_rng(seed)
    if X.shape[0] > sample_size:
        idx = rng.choice(X.shape[0], sample_size, replace=False)
        X, labels = X[idx], labels[idx]
        uniq = np.unique(labels)
        if len(uniq) < 2:
            return None
    D = 1.0 - cosine_matrix(X, X)
    n = X.shape[0]
    s = np.zeros(n)
    for i in range(n):
        own = labels == labels[i]
        own_others = own.copy()
        own_others[i] = False
        if own_others.sum() == 0:
            s[i] = 0.0
            continue
        a = D[i, own_others].mean()
        b = np.inf
        for c in uniq:
            if c == labels[i]:
                continue
            mask = labels == c
            if mask.any():
                b = min(b, D[i, mask].mean())
        s[i] = 0.0 if not np.isfinite(b) else (b - a) / max(a, b, 1e-12)
    return float(np.mean(s))


def choose_k(
    X: np.ndarray,
    k_min: int = 2,
    k_max: int = 8,
    *,
    seed: int = 0,
    n_init: int = 3,
    min_cluster_size: int = 2,
) -> tuple[int, dict[int, float]]:
    """Pick k by silhouette over [k_min, k_max].

    k is bounded so that each cluster can hold ~3 rows, and candidate k values
    that leave a cluster smaller than *min_cluster_size* are only used when no
    other candidate exists (prevents singleton 'clusters').
    """
    X = np.atleast_2d(np.asarray(X, dtype=float))
    n = X.shape[0]
    if n < 2:
        return max(1, n), {}
    k_max = max(1, min(k_max, n - 1, max(2, n // 3)))
    k_min = max(1, min(k_min, k_max))
    scores: dict[int, float] = {}
    valid: dict[int, bool] = {}
    for k in range(k_min, k_max + 1):
        if k < 2:
            continue
        res = kmeans(X, k, n_init=n_init, seed=seed)
        s = silhouette_score(X, res.labels, seed=seed)
        if s is not None:
            scores[k] = s
            valid[k] = int(np.bincount(res.labels, minlength=k).min()) >= min_cluster_size
    if not scores:
        return k_min, scores
    pool = [k for k in scores if valid.get(k)] or list(scores)
    best_k = max(pool, key=lambda kk: (scores[kk], -kk))
    return best_k, scores


def fit_clusters(
    X: np.ndarray,
    k: int | None,
    *,
    k_min: int = 2,
    k_max: int = 8,
    seed: int = 0,
    n_init: int = 5,
    min_cluster_size: int = 2,
) -> KMeansResult:
    """kmeans with automatic k when *k* is None; attaches silhouette + per-k scores."""
    X = np.atleast_2d(np.asarray(X, dtype=float))
    k_scores: dict[int, float] = {}
    if k is None:
        k, k_scores = choose_k(X, k_min, k_max, seed=seed, min_cluster_size=min_cluster_size)
    res = kmeans(X, k, n_init=n_init, seed=seed)
    res.silhouette = silhouette_score(X, res.labels, seed=seed)
    res.k_scores = k_scores
    return res


__all__ = [
    "KMeansResult",
    "assign",
    "choose_k",
    "cosine_matrix",
    "cosine_similarity",
    "fit_clusters",
    "kmeans",
    "l2_normalize",
    "silhouette_score",
]
