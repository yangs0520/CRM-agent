"""METHOD 2 - MATCHING: customer-profile clusters x auction-vehicle clusters.

The affinity between a customer cluster and a vehicle cluster is the cosine
similarity of their centroids (both live in the shared feature space) plus a
learned adjustment maintained by the feedback loop (EMA of outcome scores).
"""

from __future__ import annotations

from datetime import datetime

import numpy as np

from .clustering import cosine_matrix, cosine_similarity
from .models import AgentConfig, ClusterMatch, ClusterSet, MatchReport


def affinity_key(customer_cluster_id: int, vehicle_cluster_id: int) -> str:
    return f"{customer_cluster_id}:{vehicle_cluster_id}"


class MatchingEngine:
    def __init__(self, config: AgentConfig | None = None) -> None:
        self.config = config or AgentConfig()

    def match(
        self,
        customer_clusters: ClusterSet,
        vehicle_clusters: ClusterSet,
        affinity_adjust: dict[str, float] | None = None,
        *,
        now: datetime,
    ) -> MatchReport:
        adjust = affinity_adjust or {}
        cc = customer_clusters.clusters
        vc = vehicle_clusters.clusters
        if not cc or not vc:
            return MatchReport(created_at=now, matches=[], top_vehicle_clusters={}, top_customer_clusters={})
        base = cosine_matrix(np.vstack([c.centroid for c in cc]), np.vstack([v.centroid for v in vc]))
        matches: list[ClusterMatch] = []
        for i, c in enumerate(cc):
            for j, v in enumerate(vc):
                adj = float(adjust.get(affinity_key(c.cluster_id, v.cluster_id), 0.0))
                score = float(base[i, j]) + self.config.affinity_lambda * adj
                matches.append(
                    ClusterMatch(
                        customer_cluster_id=c.cluster_id,
                        vehicle_cluster_id=v.cluster_id,
                        base_similarity=float(base[i, j]),
                        learned_adjustment=adj,
                        score=score,
                    )
                )
        top_v: dict[int, list[int]] = {}
        for c in cc:
            row = [m for m in matches if m.customer_cluster_id == c.cluster_id]
            row.sort(key=lambda m: -m.score)
            top_v[c.cluster_id] = [m.vehicle_cluster_id for m in row]
        top_c: dict[int, list[int]] = {}
        for v in vc:
            col = [m for m in matches if m.vehicle_cluster_id == v.cluster_id]
            col.sort(key=lambda m: -m.score)
            top_c[v.cluster_id] = [m.customer_cluster_id for m in col]
        return MatchReport(created_at=now, matches=matches, top_vehicle_clusters=top_v, top_customer_clusters=top_c)

    @staticmethod
    def rank_customer_clusters(vector: np.ndarray, customer_clusters: ClusterSet, affinity_adjust: dict[str, float] | None = None, vehicle_cluster_id: int | None = None, affinity_lambda: float = 0.5) -> list[tuple[int, float]]:
        """Rank customer clusters for a single vehicle (or any) vector - proactive targeting."""
        cc = customer_clusters.clusters
        if not cc:
            return []
        sims = cosine_similarity(vector, np.vstack([c.centroid for c in cc]))
        out: list[tuple[int, float]] = []
        for c, s in zip(cc, sims):
            adj = 0.0
            if affinity_adjust and vehicle_cluster_id is not None:
                adj = float(affinity_adjust.get(affinity_key(c.cluster_id, vehicle_cluster_id), 0.0))
            out.append((c.cluster_id, float(s) + affinity_lambda * adj))
        out.sort(key=lambda t: -t[1])
        return out


__all__ = ["MatchingEngine", "affinity_key"]
