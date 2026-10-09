import numpy as np

from crm_agent.clustering import assign, choose_k, fit_clusters, kmeans, silhouette_score


def _blobs(seed=0, n=30):
    rng = np.random.default_rng(seed)
    a = rng.normal(loc=[5, 0, 0], scale=0.3, size=(n, 3))
    b = rng.normal(loc=[0, 5, 0], scale=0.3, size=(n, 3))
    c = rng.normal(loc=[0, 0, 5], scale=0.3, size=(n, 3))
    return np.vstack([a, b, c])


def test_kmeans_separates_blobs():
    X = _blobs()
    res = kmeans(X, 3, seed=1)
    assert res.k == 3
    labels = res.labels
    # every blob maps to a single cluster id
    assert len(set(labels[:30])) == 1 and len(set(labels[30:60])) == 1 and len(set(labels[60:])) == 1
    assert len({labels[0], labels[30], labels[60]}) == 3


def test_choose_k_finds_three():
    X = _blobs()
    k, scores = choose_k(X, 2, 8, seed=1)
    assert k == 3
    assert scores[3] == max(scores.values())


def test_choose_k_avoids_singletons():
    X = _blobs(n=4)  # 12 points -> k capped at 4, singletons disallowed
    k, _ = choose_k(X, 2, 8, seed=0, min_cluster_size=2)
    res = kmeans(X, k, seed=0)
    assert np.bincount(res.labels).min() >= 2


def test_assign_and_silhouette():
    X = _blobs()
    res = fit_clusters(X, None, k_min=2, k_max=6, seed=3)
    labels, sims = assign(X, res.centroids)
    assert labels.shape == (90,) and np.all(sims > 0.9)
    assert res.silhouette is not None and 0.8 < res.silhouette <= 1.0
    assert silhouette_score(X, np.zeros(90, dtype=int)) is None


def test_edge_cases():
    empty = kmeans(np.zeros((0, 3)), 3)
    assert empty.k == 0 and empty.labels.size == 0
    one = kmeans(np.ones((1, 3)), 3)
    assert one.k == 1 and one.labels.tolist() == [0]
    labels, sims = assign(np.ones((2, 3)), np.zeros((0, 3)))
    assert labels.size == 2
