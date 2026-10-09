"""AUTO AUCTION ANALYSIS: cluster the auction vehicle feed and summarise each cluster.

Vehicle clusters are the search index used by MATCHING (METHOD 2) and
TARGETING & SEARCHING (METHOD 3).  New lots can be assigned to existing
clusters incrementally; a full re-analysis is triggered by the feedback loop.
"""

from __future__ import annotations

from collections import Counter
from datetime import datetime

import numpy as np

from .clustering import assign, fit_clusters
from .models import AgentConfig, ClusterInfo, ClusterSet, Vehicle
from .profiling import make_label
from .utils import top_values
from .vectorize import FeatureSpace


class AuctionAnalyzer:
    def __init__(self, space: FeatureSpace, config: AgentConfig | None = None) -> None:
        self.space = space
        self.config = config or AgentConfig()

    @staticmethod
    def sellable(vehicles: list[Vehicle]) -> list[Vehicle]:
        return [v for v in vehicles if v.status in ("available", "reserved")]

    def analyze(self, vehicles: list[Vehicle], *, k: int | None = None, now: datetime) -> ClusterSet:
        cfg = self.config
        pool = self.sellable(vehicles)
        for v in vehicles:
            if v not in pool:
                v.cluster_id = None
        if not pool:
            return ClusterSet(kind="vehicle", clusters=[], k=0, n_items=0, quality=None, created_at=now)
        X = self.space.transform_vehicles(pool)
        res = fit_clusters(X, k if k is not None else cfg.vehicle_k, k_min=cfg.k_min, k_max=cfg.k_max, seed=cfg.seed)
        clusters: list[ClusterInfo] = []
        for j in range(res.k):
            members = [pool[i] for i in range(len(pool)) if res.labels[i] == j]
            for v in members:
                v.cluster_id = j
            clusters.append(self._describe(j, members, res.centroids[j]))
        return ClusterSet(kind="vehicle", clusters=clusters, k=res.k, n_items=len(pool), quality=res.silhouette, created_at=now)

    def _describe(self, cluster_id: int, members: list[Vehicle], centroid: np.ndarray) -> ClusterInfo:
        prices = np.array([v.price for v in members], dtype=float)
        years = np.array([v.year for v in members], dtype=float)
        miles = np.array([v.mileage_km for v in members], dtype=float)
        desc = self.space.describe_centroid(centroid)
        # member counts are more faithful than centroid decoding for the label
        desc["make"] = top_values([v.make for v in members])
        desc["body_type"] = top_values([v.body_type for v in members])
        desc["fuel"] = top_values([v.fuel for v in members])
        desc["year"] = float(np.median(years)) if len(years) else None
        price_med = float(np.median(prices)) if len(prices) else 0.0
        label = make_label(desc, _price_band(price_med, members[0].currency if members else "KRW"))
        summary = {
            "size": len(members),
            "price_median": price_med,
            "price_min": float(prices.min()) if len(prices) else None,
            "price_max": float(prices.max()) if len(prices) else None,
            "year_median": float(np.median(years)) if len(years) else None,
            "year_min": int(years.min()) if len(years) else None,
            "year_max": int(years.max()) if len(years) else None,
            "mileage_mean": float(miles.mean()) if len(miles) else None,
            "top_makes": desc["make"],
            "top_models": top_values([f"{v.make} {v.model}" for v in members]),
            "top_body_types": desc["body_type"],
            "top_fuels": desc["fuel"],
            "transmissions": dict(Counter((v.transmission or "unknown") for v in members)),
            "auction_houses": top_values([v.auction_house for v in members]),
        }
        return ClusterInfo(cluster_id=cluster_id, kind="vehicle", centroid=centroid.tolist(), member_ids=[v.vehicle_id for v in members], label=label, summary=summary)

    def assign_new(self, vehicles: list[Vehicle], clusters: ClusterSet) -> list[tuple[Vehicle, int, float]]:
        """Attach new sellable vehicles to their nearest existing cluster (no re-fit)."""
        pool = [v for v in self.sellable(vehicles) if v.cluster_id is None]
        if not pool or not clusters.clusters:
            return []
        C = np.vstack([np.asarray(c.centroid) for c in clusters.clusters])
        labels, sims = assign(self.space.transform_vehicles(pool), C)
        by_id = clusters.by_id()
        out: list[tuple[Vehicle, int, float]] = []
        for v, lbl, sim in zip(pool, labels, sims):
            cid = clusters.clusters[int(lbl)].cluster_id
            v.cluster_id = cid
            info = by_id[cid]
            if v.vehicle_id not in info.member_ids:
                info.member_ids.append(v.vehicle_id)
                info.summary["size"] = len(info.member_ids)
            out.append((v, cid, float(sim)))
        return out

    @staticmethod
    def market_summary(vehicles: list[Vehicle]) -> dict:
        pool = AuctionAnalyzer.sellable(vehicles)
        if not pool:
            return {"count": 0}
        prices = np.array([v.price for v in pool], dtype=float)
        by_body: dict[str, dict] = {}
        for body, group in _group_by(pool, lambda v: v.body_type or "unknown").items():
            p = np.array([v.price for v in group], dtype=float)
            by_body[body] = {"count": len(group), "price_median": float(np.median(p)), "year_median": float(np.median([v.year for v in group]))}
        return {
            "count": len(pool),
            "price_median": float(np.median(prices)),
            "price_p25": float(np.percentile(prices, 25)),
            "price_p75": float(np.percentile(prices, 75)),
            "by_make": dict(Counter(v.make.lower() for v in pool).most_common()),
            "by_body_type": by_body,
            "by_fuel": dict(Counter((v.fuel or "unknown") for v in pool)),
        }


def _price_band(price: float, currency: str) -> str:
    if currency.upper() == "KRW":
        return f"₩{price / 1_000_000:.0f}M"
    if currency.upper() == "USD":
        return f"${price / 1_000:.0f}k"
    return f"{price:,.0f} {currency}"


def _group_by(items, key):
    out: dict = {}
    for it in items:
        out.setdefault(key(it), []).append(it)
    return out


__all__ = ["AuctionAnalyzer"]
