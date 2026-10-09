"""Build a ``VectorGraph`` snapshot of the CRM agent's state, following ``SCHEMA``.

Rules that keep the snapshot internally consistent:

* every embedding is expressed in the *current* FeatureSpace (vehicles and
  inquiries are re-encoded; profiles and centroids are already re-weighted by
  the feedback loop) and tagged with its ``space_id``; Search vectors are
  historical and keep the space id they were computed in;
* cluster keys (CC0, VC3 ...) are renumbered by every re-clustering, so a
  Search / Dispatch is linked to clusters (FOR_SEGMENT, HIT, TO_SEGMENT) only
  when it happened after the current cluster set was created;
* METHOD 2 MATCHES edges are recomputed from the current centroids and the
  current learned affinity, so they always reflect METHOD 4's latest updates;
* references to records that do not exist are skipped and listed in
  ``graph.notes`` instead of producing dangling edges.
"""

from __future__ import annotations

import json
from datetime import datetime
from typing import TYPE_CHECKING, Any

import numpy as np

from ..clustering import cosine_similarity, l2_normalize
from ..matching import MatchingEngine
from ..models import (
    AgentConfig,
    AgentState,
    ClusterSet,
    Customer,
    Dispatch,
    FeedbackEvent,
    Inquiry,
    Purchase,
    TargetingResult,
    Vehicle,
)
from ..utils import ensure_aware, utcnow
from ..vectorize import FeatureSpace
from .schema import SCHEMA, GraphSchema
from .store import NodeRef, VectorGraph

if TYPE_CHECKING:  # pragma: no cover
    from ..agent import CRMAgent


class GraphBuilder:
    def __init__(
        self,
        *,
        space: FeatureSpace,
        state: AgentState,
        customers: list[Customer],
        vehicles: list[Vehicle],
        inquiries: list[Inquiry],
        purchases: list[Purchase],
        feedback: list[FeedbackEvent],
        config: AgentConfig | None = None,
        schema: GraphSchema = SCHEMA,
        similar_k: int = 5,
    ) -> None:
        self.space = space
        self.state = state
        self.customers = customers
        self.vehicles = vehicles
        self.inquiries = inquiries
        self.purchases = purchases
        self.feedback = feedback
        self.config = config or AgentConfig()
        self.schema = schema
        self.similar_k = max(0, int(similar_k))
        self.space_id = space.fingerprint()
        self.cc_keys: dict[int, str] = {}
        self.vc_keys: dict[int, str] = {}
        self.g = VectorGraph(schema)

    @classmethod
    def from_agent(cls, agent: "CRMAgent", **kwargs: Any) -> "GraphBuilder":
        space = agent._ensure_space()
        return cls(
            space=space,
            state=agent.state,
            customers=agent.customers,
            vehicles=agent.vehicles,
            inquiries=agent.inquiries,
            purchases=agent.purchases,
            feedback=agent.feedback_events,
            config=agent.config,
            **kwargs,
        )

    # ------------------------------------------------------------------ build
    def build(self) -> VectorGraph:
        self._embedding_space()
        self._customers()
        self._vehicles()
        self._clusters(self.state.customer_clusters, "CustomerCluster", "CC", self.cc_keys)
        self._clusters(self.state.vehicle_clusters, "VehicleCluster", "VC", self.vc_keys)
        self._profiles()
        self._vehicle_membership()
        self._inquiries()
        self._purchases()
        self._matches()
        self._searches()
        self._feedback()
        if self.similar_k:
            self._knn("Vehicle")
            self._knn("CustomerProfile")
        return self.g

    # ---------------------------------------------------------------- helpers
    def _node(self, label: str, key: str, props: dict[str, Any], embedding: np.ndarray | list[float] | None = None) -> bool:
        if self.g.has_node(label, key):
            self.g.notes.append(f"duplicate {label}:{key} skipped")
            return False
        emb = None
        if embedding is not None:
            arr = np.asarray(embedding, dtype=float)
            if arr.size and np.linalg.norm(arr) > 0:
                emb = arr.tolist()
        self.g.add_node(label, key, props, emb)
        return True

    def _edge(self, type_: str, source: NodeRef, target: NodeRef, props: dict[str, Any] | None = None) -> bool:
        missing = [f"{lbl}:{key}" for lbl, key in (source, target) if not self.g.has_node(lbl, key)]
        if missing:
            self.g.notes.append(f"{type_} {source[0]}:{source[1]} -> {target[0]}:{target[1]} skipped (missing {', '.join(missing)})")
            return False
        self.g.add_edge(type_, source, target, props)
        return True

    def _fresh(self, when: datetime | None, clusters: ClusterSet | None) -> bool:
        """True when a record happened after the current cluster set was created."""
        if when is None or clusters is None:
            return False
        a, b = ensure_aware(when), ensure_aware(clusters.created_at)
        return a is not None and b is not None and a >= b

    # ------------------------------------------------------------- VECTORIZATION
    def _embedding_space(self) -> None:
        layout = self.space.layout()
        groups = [g for g, _, _ in layout]
        self._node(
            "EmbeddingSpace",
            self.space_id,
            {
                "space_id": self.space_id,
                "dim": int(self.space.dim),
                "groups": groups,
                "group_start": [int(a) for _, a, _ in layout],
                "group_end": [int(b) for _, _, b in layout],
                "weights": [float(self.space.weights.get(g, 1.0)) for g in groups],
                "base_currency": self.space.base_currency,
                "text_dims": int(self.space.text_dims),
                "vocab_json": json.dumps(self.space.vocab, ensure_ascii=False, sort_keys=True),
                "numeric_stats_json": json.dumps({k: list(v) for k, v in self.space.numeric_stats.items()}, sort_keys=True),
                "updated_at": ensure_aware(self.state.updated_at),
            },
        )

    # ------------------------------------------------------------------ METHOD 1
    def _customers(self) -> None:
        for c in self.customers:
            self._node(
                "Customer",
                c.customer_id,
                {
                    "customer_id": c.customer_id,
                    "name": c.name,
                    "company": c.company,
                    "country": c.country,
                    "email": c.email,
                    "phone": c.phone,
                    "channel": c.channel,
                    "language": c.language,
                    "tier": c.tier,
                    "created_at": ensure_aware(c.created_at),
                    "notes": c.notes,
                },
            )

    def _clusters(self, cs: ClusterSet | None, label: str, prefix: str, keys: dict[int, str]) -> None:
        if cs is None:
            return
        for c in cs.clusters:
            key = f"{prefix}{c.cluster_id}"
            s = c.summary
            props: dict[str, Any] = {
                "cluster_key": key,
                "cluster_id": int(c.cluster_id),
                "name": c.label,
                "space_id": self.space_id,
                "size": int(len(c.member_ids)),
                "quality": _f(cs.quality),
                "created_at": ensure_aware(cs.created_at),
                "top_makes": _strs(s.get("top_makes")),
                "top_body_types": _strs(s.get("top_body_types")),
                "top_fuels": _strs(s.get("top_fuels")),
                "summary_json": json.dumps(s, ensure_ascii=False, sort_keys=True, default=str),
            }
            if label == "CustomerCluster":
                props.update(
                    avg_engagement=_f(s.get("avg_engagement")),
                    avg_monetary=_f(s.get("avg_monetary")),
                    avg_budget=_f(s.get("avg_budget")),
                    conversion_rate=_f(s.get("conversion_rate")),
                    countries=_strs(s.get("countries")),
                )
            else:
                props.update(
                    price_median=_f(s.get("price_median")),
                    price_min=_f(s.get("price_min")),
                    price_max=_f(s.get("price_max")),
                    year_median=_f(s.get("year_median")),
                    year_min=_i(s.get("year_min")),
                    year_max=_i(s.get("year_max")),
                    mileage_mean=_f(s.get("mileage_mean")),
                    top_models=_strs(s.get("top_models")),
                    auction_houses=_strs(s.get("auction_houses")),
                )
            if self._node(label, key, props, c.centroid):
                keys[c.cluster_id] = key

    def _profiles(self) -> None:
        cc = self.state.customer_clusters
        centroids = {c.cluster_id: np.asarray(c.centroid, dtype=float) for c in cc.clusters} if cc else {}
        for cid, p in self.state.profiles.items():
            vec = np.asarray(p.vector, dtype=float)
            has_vec = p.has_history and vec.size > 0 and np.linalg.norm(vec) > 0
            self._node(
                "CustomerProfile",
                cid,
                {
                    "customer_id": cid,
                    "space_id": self.space_id if has_vec else None,
                    "has_history": bool(p.has_history),
                    "n_inquiries": int(p.n_inquiries),
                    "n_purchases": int(p.n_purchases),
                    "conversion_rate": float(p.conversion_rate),
                    "avg_budget": _f(p.avg_budget),
                    "total_spend": float(p.total_spend),
                    "last_active": ensure_aware(p.last_active),
                    "recency_score": float(p.recency_score),
                    "frequency_score": float(p.frequency_score),
                    "monetary_score": float(p.monetary_score),
                    "engagement_score": float(p.engagement_score),
                    "top_makes": list(p.top_makes),
                    "top_body_types": list(p.top_body_types),
                    "top_fuels": list(p.top_fuels),
                    "country": p.country,
                    "segment_label": p.segment_label,
                    "updated_at": ensure_aware(p.updated_at),
                },
                vec if has_vec else None,
            )
            self._edge("HAS_PROFILE", ("Customer", cid), ("CustomerProfile", cid))
            if has_vec and p.cluster_id in self.cc_keys:
                sim = float(cosine_similarity(vec, centroids[p.cluster_id][None, :])[0])
                self._edge("IN_CLUSTER", ("CustomerProfile", cid), ("CustomerCluster", self.cc_keys[p.cluster_id]), {"similarity": sim})

    def _purchases(self) -> None:
        for p in self.purchases:
            self._edge(
                "PURCHASED",
                ("Customer", p.customer_id),
                ("Vehicle", p.vehicle_id),
                {"purchase_id": p.purchase_id, "price": float(p.price), "purchased_at": ensure_aware(p.purchased_at)},
            )

    # ---------------------------------------------------- AUTO AUCTION ANALYSIS
    def _vehicles(self) -> None:
        boosts = self.state.vehicle_boost
        for v in self.vehicles:
            self._node(
                "Vehicle",
                v.vehicle_id,
                {
                    "vehicle_id": v.vehicle_id,
                    "space_id": self.space_id,
                    "make": v.make,
                    "model": v.model,
                    "year": int(v.year),
                    "mileage_km": float(v.mileage_km),
                    "price": float(v.price),
                    "currency": v.currency,
                    "fuel": v.fuel,
                    "transmission": v.transmission,
                    "body_type": v.body_type,
                    "displacement_cc": _f(v.displacement_cc),
                    "color": v.color,
                    "drive": v.drive,
                    "grade": v.grade,
                    "auction_house": v.auction_house,
                    "lot_no": v.lot_no,
                    "auction_date": v.auction_date,
                    "status": v.status,
                    "tags": list(v.tags),
                    "feedback_boost": float(boosts.get(v.vehicle_id, 0.0)),
                },
                self.space.transform_vehicle(v),
            )

    def _vehicle_membership(self) -> None:
        vc = self.state.vehicle_clusters
        if vc is None:
            return
        centroids = {c.cluster_id: np.asarray(c.centroid, dtype=float) for c in vc.clusters}
        for v in self.vehicles:
            if v.cluster_id not in self.vc_keys:
                continue
            node = self.g.node("Vehicle", v.vehicle_id)
            if node is None or node.embedding is None:
                continue
            sim = float(cosine_similarity(np.asarray(node.embedding), centroids[v.cluster_id][None, :])[0])
            self._edge("IN_CLUSTER", ("Vehicle", v.vehicle_id), ("VehicleCluster", self.vc_keys[v.cluster_id]), {"similarity": sim})

    # ------------------------------------------------------------------ METHOD 2
    def _matches(self) -> None:
        cc, vc = self.state.customer_clusters, self.state.vehicle_clusters
        if cc is None or vc is None or not cc.clusters or not vc.clusters:
            return
        report = MatchingEngine(self.config).match(cc, vc, self.state.affinity_adjust, now=self.state.updated_at or utcnow())
        rank: dict[tuple[int, int], int] = {}
        for c_id, ranked in report.top_vehicle_clusters.items():
            for i, v_id in enumerate(ranked, 1):
                rank[(c_id, v_id)] = i
        for m in report.matches:
            if m.customer_cluster_id not in self.cc_keys or m.vehicle_cluster_id not in self.vc_keys:
                continue
            self._edge(
                "MATCHES",
                ("CustomerCluster", self.cc_keys[m.customer_cluster_id]),
                ("VehicleCluster", self.vc_keys[m.vehicle_cluster_id]),
                {
                    "base_similarity": float(m.base_similarity),
                    "learned_adjustment": float(m.learned_adjustment),
                    "score": float(m.score),
                    "rank": rank[(m.customer_cluster_id, m.vehicle_cluster_id)],
                },
            )

    # ------------------------------------------------------------------ METHOD 3
    def _inquiries(self) -> None:
        for q in self.inquiries:
            vec = self.space.transform_inquiry(q)
            has_vec = bool(np.linalg.norm(vec) > 0)
            self._node(
                "Inquiry",
                q.inquiry_id,
                {
                    "inquiry_id": q.inquiry_id,
                    "customer_id": q.customer_id,
                    "space_id": self.space_id if has_vec else None,
                    "created_at": ensure_aware(q.created_at),
                    "makes": list(q.makes),
                    "models": list(q.models),
                    "year_min": _i(q.year_min),
                    "year_max": _i(q.year_max),
                    "budget_min": _f(q.budget_min),
                    "budget_max": _f(q.budget_max),
                    "currency": q.currency,
                    "mileage_max": _f(q.mileage_max),
                    "fuels": list(q.fuels),
                    "transmissions": list(q.transmissions),
                    "body_types": list(q.body_types),
                    "quantity": int(q.quantity),
                    "destination_country": q.destination_country,
                    "text": q.text,
                    "source": q.source,
                    "status": q.status,
                },
                vec if has_vec else None,
            )
            self._edge("MADE", ("Customer", q.customer_id), ("Inquiry", q.inquiry_id))

    def _searches(self) -> None:
        cc, vc = self.state.customer_clusters, self.state.vehicle_clusters
        seen_dispatches: set[str] = set()
        for idx, r in enumerate(self.state.results):
            sid = r.search_id or _legacy_search_id(idx, r)
            if not self._node(
                "Search",
                sid,
                {
                    "search_id": sid,
                    "inquiry_id": r.inquiry_id,
                    "customer_id": r.customer_id,
                    "space_id": r.space_id if np.linalg.norm(r.query_vector) > 0 else None,
                    "created_at": ensure_aware(r.created_at),
                    "relaxed": bool(r.relaxed),
                    "n_cluster_hits": len(r.cluster_hits),
                    "n_results": len(r.vehicles),
                },
                r.query_vector,
            ):
                continue
            ref = ("Search", sid)
            self._edge("HAS_SEARCH", ("Inquiry", r.inquiry_id), ref)
            if self._fresh(r.created_at, cc) and r.customer_cluster_id in self.cc_keys:
                self._edge("FOR_SEGMENT", ref, ("CustomerCluster", self.cc_keys[r.customer_cluster_id]))
            if self._fresh(r.created_at, vc):
                for rank, h in enumerate(r.cluster_hits, 1):
                    if h.cluster_id in self.vc_keys:
                        self._edge(
                            "HIT",
                            ref,
                            ("VehicleCluster", self.vc_keys[h.cluster_id]),
                            {"rank": rank, "similarity": float(h.similarity), "affinity_bonus": float(h.affinity_bonus), "score": float(h.score)},
                        )
            for rank, sv in enumerate(r.vehicles, 1):
                self._edge(
                    "RANKED",
                    ref,
                    ("Vehicle", sv.vehicle_id),
                    {
                        "rank": rank,
                        "score": float(sv.score),
                        "similarity": float(sv.similarity),
                        "boost": float(sv.boost),
                        "reasons": list(sv.reasons),
                        "relaxed": bool(r.relaxed),
                    },
                )
            if r.dispatch is not None and self._dispatch(r.dispatch):
                seen_dispatches.add(r.dispatch.dispatch_id)
                self._edge("PRODUCED", ref, ("Dispatch", r.dispatch.dispatch_id))
        # dispatches whose search result was trimmed from state.results
        for d in self.state.dispatches:
            if d.dispatch_id not in seen_dispatches and not self.g.has_node("Dispatch", d.dispatch_id):
                self._dispatch(d)

    def _dispatch(self, d: Dispatch) -> bool:
        if not self._node(
            "Dispatch",
            d.dispatch_id,
            {
                "dispatch_id": d.dispatch_id,
                "inquiry_id": d.inquiry_id,
                "channel": d.channel,
                "subject": d.subject,
                "message": d.message,
                "created_at": ensure_aware(d.created_at),
                "n_recipients": len(d.recipient_ids),
                "n_vehicles": len(d.vehicle_ids),
            },
        ):
            return False
        ref = ("Dispatch", d.dispatch_id)
        if self._fresh(d.created_at, self.state.customer_clusters) and d.customer_cluster_id in self.cc_keys:
            self._edge("TO_SEGMENT", ref, ("CustomerCluster", self.cc_keys[d.customer_cluster_id]))
        originator = d.recipient_ids[0] if d.recipient_ids else None
        for pos, rid in enumerate(d.recipient_ids, 1):
            self._edge("SENT_TO", ref, ("Customer", rid), {"position": pos, "is_originator": rid == originator})
        for rank, vid in enumerate(d.vehicle_ids, 1):
            self._edge("OFFERS", ref, ("Vehicle", vid), {"rank": rank})
        return True

    # ------------------------------------------------------------------ METHOD 4
    def _feedback(self) -> None:
        for e in self.feedback:
            if not self._node(
                "Feedback",
                e.event_id,
                {
                    "event_id": e.event_id,
                    "customer_id": e.customer_id,
                    "outcome": e.outcome,
                    "score": float(e.effective_score()),
                    "explicit_score": _f(e.score),
                    "vehicle_id": e.vehicle_id,
                    "dispatch_id": e.dispatch_id,
                    "inquiry_id": e.inquiry_id,
                    "note": e.note,
                    "created_at": ensure_aware(e.created_at),
                },
            ):
                continue
            ref = ("Feedback", e.event_id)
            self._edge("GAVE", ("Customer", e.customer_id), ref)
            if e.vehicle_id:
                self._edge("ABOUT", ref, ("Vehicle", e.vehicle_id))
            if e.dispatch_id:
                self._edge("RESPONDS_TO", ref, ("Dispatch", e.dispatch_id))
            if e.inquiry_id:
                self._edge("FOR_INQUIRY", ref, ("Inquiry", e.inquiry_id))

    # ------------------------------------------------------------- kNN edges
    def _knn(self, label: str, block: int = 512) -> None:
        nodes = [n for n in self.g.nodes(label) if n.embedding is not None]
        n = len(nodes)
        k = min(self.similar_k, n - 1)
        if k <= 0:
            return
        X = l2_normalize(np.asarray([nd.embedding for nd in nodes], dtype=float))
        for start in range(0, n, block):
            S = X[start : start + block] @ X.T
            rows = np.arange(S.shape[0])
            S[rows, start + rows] = -np.inf  # no self loops
            top = np.argpartition(-S, kth=k - 1, axis=1)[:, :k]
            for i, cand in enumerate(top):
                order = cand[np.argsort(-S[i, cand], kind="stable")]
                for rank, j in enumerate(order, 1):
                    self.g.add_edge(
                        "SIMILAR_TO",
                        nodes[start + i].ref,
                        nodes[j].ref,
                        {"similarity": float(S[i, j]), "rank": rank},
                    )


def build_vector_graph(agent: "CRMAgent", *, similar_k: int = 5, schema: GraphSchema = SCHEMA) -> VectorGraph:
    return GraphBuilder.from_agent(agent, similar_k=similar_k, schema=schema).build()


def _legacy_search_id(idx: int, r: TargetingResult) -> str:
    return f"S-legacy-{idx:05d}-{r.inquiry_id}"


def _f(x: Any) -> float | None:
    return None if x is None else float(x)


def _i(x: Any) -> int | None:
    return None if x is None else int(x)


def _strs(x: Any) -> list[str] | None:
    return None if x is None else [str(v) for v in x]


__all__ = ["GraphBuilder", "build_vector_graph"]
