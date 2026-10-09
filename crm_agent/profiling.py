"""METHOD 1 - PROFILING: build customer profiles and cluster them.

A profile is (a) a vector in the shared feature space - the recency-weighted
mean of the customer's inquiry vectors, purchased-vehicle vectors and
feedback-weighted vehicle vectors - and (b) behavioural statistics
(RFM-style scores, conversion, favourite makes / body types / fuels).
Profiles with history are clustered with spherical k-means; each cluster gets
a human-readable label used downstream by MATCHING and TARGETING.
"""

from __future__ import annotations

from collections import defaultdict
from datetime import datetime

import numpy as np

from .clustering import fit_clusters, l2_normalize
from .models import (
    AgentConfig,
    ClusterInfo,
    ClusterSet,
    Customer,
    CustomerProfile,
    FeedbackEvent,
    Inquiry,
    Purchase,
    Vehicle,
)
from .utils import days_between, ensure_aware, top_values
from .vectorize import FeatureSpace


def recency_decay(age_days: float, half_life_days: float) -> float:
    if half_life_days <= 0:
        return 1.0
    return float(0.5 ** (age_days / half_life_days))


def value_tier(score: float) -> str:
    if score >= 0.66:
        return "high-value"
    if score >= 0.33:
        return "mid-value"
    return "entry"


def make_label(desc: dict, extra: str | None = None) -> str:
    """Compose a compact label from a centroid description (see FeatureSpace.describe_centroid)."""
    parts: list[str] = []
    cat = " ".join(x for x in [*(desc.get("body_type") or [])[:1], *(desc.get("fuel") or [])[:1]] if x)
    if cat:
        parts.append(cat)
    makes = desc.get("make") or []
    if makes:
        parts.append(",".join(makes[:2]))
    year = desc.get("year")
    if isinstance(year, (int, float)) and year:
        parts.append(f"~{int(round(year))}")
    if extra:
        parts.append(extra)
    return " | ".join(parts) if parts else "mixed"


class ProfilingEngine:
    def __init__(self, space: FeatureSpace, config: AgentConfig | None = None) -> None:
        self.space = space
        self.config = config or AgentConfig()

    # ------------------------------------------------------------ profiles
    def build_profiles(
        self,
        customers: list[Customer],
        inquiries: list[Inquiry],
        purchases: list[Purchase],
        vehicles_by_id: dict[str, Vehicle],
        feedback: list[FeedbackEvent] | None = None,
        *,
        now: datetime,
    ) -> dict[str, CustomerProfile]:
        cfg = self.config
        now = ensure_aware(now) or now
        inq_by_c: dict[str, list[Inquiry]] = defaultdict(list)
        pur_by_c: dict[str, list[Purchase]] = defaultdict(list)
        fb_by_c: dict[str, list[FeedbackEvent]] = defaultdict(list)
        for q in inquiries:
            inq_by_c[q.customer_id].append(q)
        for p in purchases:
            pur_by_c[p.customer_id].append(p)
        for e in feedback or []:
            fb_by_c[e.customer_id].append(e)

        vehicle_vec_cache: dict[str, np.ndarray] = {}

        def vvec(vid: str | None) -> np.ndarray | None:
            if vid is None or vid not in vehicles_by_id:
                return None
            if vid not in vehicle_vec_cache:
                vehicle_vec_cache[vid] = self.space.transform_vehicle(vehicles_by_id[vid])
            return vehicle_vec_cache[vid]

        profiles: dict[str, CustomerProfile] = {}
        spends: dict[str, float] = {}
        for c in customers:
            weighted: list[tuple[float, np.ndarray]] = []
            last_active: datetime | None = None
            budgets: list[float] = []
            makes: list[str] = []
            bodies: list[str] = []
            fuels: list[str] = []
            total_spend = 0.0

            for q in inq_by_c.get(c.customer_id, []):
                age = days_between(now, q.created_at)
                w = cfg.inquiry_weight * recency_decay(age, cfg.recency_half_life_days)
                weighted.append((w, self.space.transform_inquiry(q)))
                last_active = _later(last_active, q.created_at)
                mid = _budget_mid(q)
                if mid is not None:
                    budgets.append(mid)
                makes.extend(q.makes)
                bodies.extend(q.body_types)
                fuels.extend(q.fuels)

            for p in pur_by_c.get(c.customer_id, []):
                age = days_between(now, p.purchased_at)
                w = cfg.purchase_weight * recency_decay(age, cfg.recency_half_life_days)
                vec = vvec(p.vehicle_id)
                if vec is not None:
                    weighted.append((w, vec))
                    v = vehicles_by_id[p.vehicle_id]
                    makes.append(v.make)
                    if v.body_type:
                        bodies.append(v.body_type)
                    if v.fuel:
                        fuels.append(v.fuel)
                total_spend += float(p.price)
                budgets.append(float(p.price))
                last_active = _later(last_active, p.purchased_at)

            for e in fb_by_c.get(c.customer_id, []):
                score = e.effective_score()
                vec = vvec(e.vehicle_id)
                if vec is None or score == 0.0:
                    last_active = _later(last_active, e.created_at)
                    continue
                age = days_between(now, e.created_at)
                w = cfg.feedback_lr * score * recency_decay(age, cfg.recency_half_life_days)
                weighted.append((w, vec))
                last_active = _later(last_active, e.created_at)

            n_inq = len(inq_by_c.get(c.customer_id, []))
            n_pur = len(pur_by_c.get(c.customer_id, []))
            vector = _weighted_mean(weighted, self.space.dim)
            has_history = bool(np.linalg.norm(vector) > 0)
            recency = recency_decay(days_between(now, last_active), cfg.recency_half_life_days) if last_active else 0.0
            frequency = float(1.0 - np.exp(-(n_inq + 2 * n_pur) / 5.0))
            spends[c.customer_id] = total_spend
            profiles[c.customer_id] = CustomerProfile(
                customer_id=c.customer_id,
                vector=vector.tolist(),
                has_history=has_history,
                n_inquiries=n_inq,
                n_purchases=n_pur,
                conversion_rate=min(1.0, n_pur / n_inq) if n_inq else (1.0 if n_pur else 0.0),
                avg_budget=float(np.mean(budgets)) if budgets else None,
                total_spend=total_spend,
                last_active=last_active,
                recency_score=recency,
                frequency_score=frequency,
                top_makes=top_values(makes),
                top_body_types=top_values(bodies),
                top_fuels=top_values(fuels),
                country=c.country,
                segment_label=None if has_history else "cold-start",
                updated_at=now,
            )

        max_spend = max(spends.values(), default=0.0)
        for cid, prof in profiles.items():
            monetary = float(np.log1p(spends[cid]) / np.log1p(max_spend)) if max_spend > 0 else 0.0
            prof.monetary_score = monetary
            prof.engagement_score = 0.4 * prof.recency_score + 0.3 * prof.frequency_score + 0.3 * monetary
        return profiles

    # ------------------------------------------------------------ clusters
    def cluster_profiles(
        self,
        profiles: dict[str, CustomerProfile],
        *,
        k: int | None = None,
        now: datetime,
    ) -> ClusterSet:
        cfg = self.config
        ids = [cid for cid, p in profiles.items() if p.has_history]
        for cid, p in profiles.items():
            if not p.has_history:
                p.cluster_id = None
                p.segment_label = "cold-start"
        if not ids:
            return ClusterSet(kind="customer", clusters=[], k=0, n_items=0, quality=None, created_at=now)

        X = np.vstack([np.asarray(profiles[cid].vector, dtype=float) for cid in ids])
        res = fit_clusters(X, k if k is not None else cfg.customer_k, k_min=cfg.k_min, k_max=cfg.k_max, seed=cfg.seed)
        clusters: list[ClusterInfo] = []
        for j in range(res.k):
            members = [ids[i] for i in range(len(ids)) if res.labels[i] == j]
            member_profiles = [profiles[m] for m in members]
            desc = self.space.describe_centroid(res.centroids[j])
            avg_monetary = float(np.mean([p.monetary_score for p in member_profiles])) if member_profiles else 0.0
            avg_engagement = float(np.mean([p.engagement_score for p in member_profiles])) if member_profiles else 0.0
            budgets = [p.avg_budget for p in member_profiles if p.avg_budget is not None]
            label = make_label(desc, value_tier(avg_monetary))
            summary = {
                "size": len(members),
                "avg_engagement": round(avg_engagement, 3),
                "avg_monetary": round(avg_monetary, 3),
                "avg_budget": float(np.mean(budgets)) if budgets else None,
                "conversion_rate": round(float(np.mean([p.conversion_rate for p in member_profiles])), 3)
                if member_profiles
                else 0.0,
                "countries": top_values([p.country for p in member_profiles]),
                "top_makes": top_values([m for p in member_profiles for m in p.top_makes]),
                "top_body_types": top_values([b for p in member_profiles for b in p.top_body_types]),
                "top_fuels": top_values([f for p in member_profiles for f in p.top_fuels]),
                "centroid_desc": desc,
            }
            clusters.append(
                ClusterInfo(cluster_id=j, kind="customer", centroid=res.centroids[j].tolist(), member_ids=members, label=label, summary=summary)
            )
            for m in members:
                profiles[m].cluster_id = j
                profiles[m].segment_label = label
        return ClusterSet(kind="customer", clusters=clusters, k=res.k, n_items=len(ids), quality=res.silhouette, created_at=now)

    def assign_profile(self, profile: CustomerProfile, clusters: ClusterSet) -> int | None:
        """Nearest customer cluster for a (possibly new) profile; None for cold-start or empty set."""
        if not profile.has_history or not clusters.clusters:
            return None
        C = np.vstack([np.asarray(c.centroid) for c in clusters.clusters])
        sims = l2_normalize(C) @ l2_normalize(np.asarray(profile.vector, dtype=float))
        return int(clusters.clusters[int(np.argmax(sims))].cluster_id)


def _budget_mid(q: Inquiry) -> float | None:
    if q.budget_min is not None and q.budget_max is not None:
        return (float(q.budget_min) + float(q.budget_max)) / 2.0
    if q.budget_max is not None:
        return float(q.budget_max) * 0.85
    if q.budget_min is not None:
        return float(q.budget_min) * 1.15
    return None


def _later(a: datetime | None, b: datetime | None) -> datetime | None:
    a, b = ensure_aware(a), ensure_aware(b)
    if a is None:
        return b
    if b is None:
        return a
    return max(a, b)


def _weighted_mean(items: list[tuple[float, np.ndarray]], dim: int) -> np.ndarray:
    if not items:
        return np.zeros(dim)
    total = sum(abs(w) for w, _ in items)
    if total <= 0:
        return np.zeros(dim)
    acc = np.zeros(dim)
    for w, v in items:
        acc += w * v
    return acc / total


__all__ = ["ProfilingEngine", "make_label", "recency_decay", "value_tier"]
