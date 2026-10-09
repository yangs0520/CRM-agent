"""METHOD 4 - FEEDBACK LOOP management.

Every outcome (opened / replied / quoted / purchased / rejected / ignored) is
turned into a score in [-1, 1] and applied online to four things:

1. the customer's profile vector  (moves toward / away from the vehicle),
2. the customer-cluster x vehicle-cluster affinity  (EMA, used by MATCHING),
3. a per-vehicle boost  (demotes lots that keep getting rejected),
4. the feature-group weights of the shared vector space  (groups where the
   profile and the vehicle agreed get stronger on a win, weaker on a loss).

The loop also keeps counters and decides when a full re-profiling /
re-analysis (re-clustering) is due, and produces a metrics report.
"""

from __future__ import annotations

from collections import Counter, defaultdict
from datetime import datetime
from typing import Any

import numpy as np

from .clustering import cosine_similarity, l2_normalize
from .matching import affinity_key
from .models import AgentConfig, AgentState, Customer, FeedbackEvent, FeedbackReport, Vehicle
from .utils import ensure_aware
from .vectorize import FeatureSpace

POSITIVE_OUTCOMES = {"replied", "quoted", "purchased"}


class FeedbackLoop:
    def __init__(self, space: FeatureSpace, config: AgentConfig | None = None) -> None:
        self.space = space
        self.config = config or AgentConfig()

    # ------------------------------------------------------------- online
    def apply(
        self,
        event: FeedbackEvent,
        *,
        state: AgentState,
        vehicles_by_id: dict[str, Vehicle],
        customers_by_id: dict[str, Customer] | None = None,
    ) -> dict[str, Any]:
        cfg = self.config
        changes: dict[str, Any] = {"event_id": event.event_id, "outcome": event.outcome}
        score = event.effective_score()
        profile = state.profiles.get(event.customer_id)
        vehicle = vehicles_by_id.get(event.vehicle_id) if event.vehicle_id else None
        vvec = self.space.transform_vehicle(vehicle) if vehicle is not None else None
        p_before = np.asarray(profile.vector, dtype=float) if profile is not None else None

        # 1. profile vector -------------------------------------------------
        if profile is not None and vvec is not None and score != 0.0:
            vn = l2_normalize(vvec)
            if p_before is None or np.linalg.norm(p_before) == 0:
                p_new = vn * max(score, 0.0)
            else:
                p_new = p_before + cfg.feedback_lr * score * vn * np.linalg.norm(p_before)
            shift = 0.0
            if p_before is not None and np.linalg.norm(p_before) > 0 and np.linalg.norm(p_new) > 0:
                shift = float(1.0 - cosine_similarity(p_before, p_new[None, :])[0])
            profile.vector = p_new.tolist()
            profile.has_history = bool(np.linalg.norm(p_new) > 0)
            if profile.has_history and profile.segment_label == "cold-start":
                profile.segment_label = None
            if state.customer_clusters and state.customer_clusters.clusters and profile.has_history:
                C = np.vstack([np.asarray(c.centroid) for c in state.customer_clusters.clusters])
                idx = int(np.argmax(cosine_similarity(p_new, C)))
                new_cc = state.customer_clusters.clusters[idx].cluster_id
                if new_cc != profile.cluster_id:
                    changes["cluster_move"] = {"from": profile.cluster_id, "to": new_cc}
                    _move_member(state, profile.customer_id, profile.cluster_id, new_cc)
                    profile.cluster_id = new_cc
                    profile.segment_label = state.customer_clusters.clusters[idx].label
            changes["profile_shift"] = round(shift, 4)
        if profile is not None:
            profile.last_active = _later(profile.last_active, event.created_at)
            profile.updated_at = event.created_at
            if event.outcome == "purchased":
                profile.n_purchases += 1
                if vehicle is not None:
                    profile.total_spend += float(vehicle.price)
                if profile.n_inquiries:
                    profile.conversion_rate = min(1.0, profile.n_purchases / profile.n_inquiries)

        # 2. cluster affinity ------------------------------------------------
        cc = profile.cluster_id if profile is not None else None
        vc = vehicle.cluster_id if vehicle is not None else None
        if cc is not None and vc is not None:
            key = affinity_key(cc, vc)
            old = float(state.affinity_adjust.get(key, 0.0))
            new = (1.0 - cfg.affinity_beta) * old + cfg.affinity_beta * score
            state.affinity_adjust[key] = float(np.clip(new, -1.0, 1.0))
            changes["affinity"] = {"key": key, "from": round(old, 4), "to": round(state.affinity_adjust[key], 4)}

        # 3. vehicle boost ---------------------------------------------------
        if vehicle is not None:
            old_b = float(state.vehicle_boost.get(vehicle.vehicle_id, 0.0))
            new_b = float(np.clip((1.0 - cfg.affinity_beta) * old_b + cfg.affinity_beta * score * 0.5, -0.5, 0.5))
            state.vehicle_boost[vehicle.vehicle_id] = new_b
            changes["vehicle_boost"] = {"vehicle_id": vehicle.vehicle_id, "from": round(old_b, 4), "to": round(new_b, 4)}
            if event.outcome == "purchased" and vehicle.status == "available":
                vehicle.status = "sold"
                changes["vehicle_status"] = "sold"

        # 4. feature-group weights --------------------------------------------
        if p_before is not None and np.linalg.norm(p_before) > 0 and vvec is not None and score != 0.0 and cfg.weight_eta > 0:
            agreement = self.space.group_agreement(p_before, vvec)
            old_w = dict(self.space.weights)
            for g, a in agreement.items():
                w = old_w.get(g, 1.0) * (1.0 + cfg.weight_eta * score * a)
                self.space.weights[g] = float(np.clip(w, cfg.weight_min, cfg.weight_max))
            if any(abs(self.space.weights[g] - old_w[g]) > 1e-12 for g in old_w):
                self._reweight_state(state, old_w)
                state.feature_space = self.space.to_dict()
                changes["weights"] = {g: round(self.space.weights[g], 4) for g in old_w if abs(self.space.weights[g] - old_w[g]) > 1e-6}

        # 5. counters ----------------------------------------------------------
        state.counters["feedback_total"] = state.counters.get("feedback_total", 0) + 1
        state.counters["feedback_since_recluster"] = state.counters.get("feedback_since_recluster", 0) + 1
        state.updated_at = event.created_at
        return changes

    def _reweight_state(self, state: AgentState, old_weights: dict[str, float]) -> None:
        """Keep stored vectors consistent with the new weights until the next re-clustering."""
        for p in state.profiles.values():
            if p.has_history:
                p.vector = self.space.reweight(np.asarray(p.vector, dtype=float), old_weights).tolist()
        for cs in (state.customer_clusters, state.vehicle_clusters):
            if cs is None:
                continue
            for c in cs.clusters:
                c.centroid = l2_normalize(self.space.reweight(np.asarray(c.centroid, dtype=float), old_weights)).tolist()

    # ------------------------------------------------------------- batch
    def needs_recluster(self, state: AgentState) -> tuple[bool, list[str]]:
        cfg = self.config
        reasons: list[str] = []
        nv = state.counters.get("new_vehicles_since_cluster", 0)
        if nv >= cfg.recluster_new_vehicle_threshold:
            reasons.append(f"{nv} new vehicles since last auction analysis (threshold {cfg.recluster_new_vehicle_threshold})")
        nf = state.counters.get("feedback_since_recluster", 0)
        if nf >= cfg.recluster_feedback_threshold:
            reasons.append(f"{nf} feedback events since last profiling (threshold {cfg.recluster_feedback_threshold})")
        if state.weights_at_cluster:
            drift = max(
                abs(self.space.weights.get(g, 1.0) - w) / max(abs(w), 1e-9) for g, w in state.weights_at_cluster.items()
            )
            if drift >= 0.2:
                reasons.append(f"feature weights drifted {drift:.0%} since last clustering")
        if state.customer_clusters is None or state.vehicle_clusters is None:
            reasons.append("no clusters yet")
        return bool(reasons), reasons

    def report(
        self,
        events: list[FeedbackEvent],
        *,
        state: AgentState,
        vehicles_by_id: dict[str, Vehicle],
        now: datetime,
    ) -> FeedbackReport:
        n = len(events)
        counts = Counter(e.outcome for e in events)
        positives = sum(1 for e in events if e.effective_score() > 0)
        replies = sum(1 for e in events if e.outcome in POSITIVE_OUTCOMES)
        purchases = counts.get("purchased", 0)

        by_cc: dict[int, list[float]] = defaultdict(list)
        by_vc: dict[int, list[float]] = defaultdict(list)
        for e in events:
            s = e.effective_score()
            p = state.profiles.get(e.customer_id)
            if p is not None and p.cluster_id is not None:
                by_cc[p.cluster_id].append(s)
            v = vehicles_by_id.get(e.vehicle_id) if e.vehicle_id else None
            if v is not None and v.cluster_id is not None:
                by_vc[v.cluster_id].append(s)

        def agg(scores: list[float]) -> dict[str, float]:
            arr = np.asarray(scores, dtype=float)
            return {
                "events": float(len(arr)),
                "positive_rate": float((arr > 0).mean()) if len(arr) else 0.0,
                "mean_score": float(arr.mean()) if len(arr) else 0.0,
            }

        precision = self._precision_at_k(events, state)
        needs, reasons = self.needs_recluster(state)
        recs = self._recommendations(state, by_cc, by_vc)
        return FeedbackReport(
            created_at=now,
            n_events=n,
            outcome_counts=dict(counts),
            positive_rate=positives / n if n else 0.0,
            reply_rate=replies / n if n else 0.0,
            conversion_rate=purchases / n if n else 0.0,
            precision_at_k=precision,
            by_customer_cluster={k: agg(v) for k, v in sorted(by_cc.items())},
            by_vehicle_cluster={k: agg(v) for k, v in sorted(by_vc.items())},
            feature_weights={g: round(w, 4) for g, w in self.space.weights.items()},
            needs_recluster=needs,
            recluster_reasons=reasons,
            recommendations=recs,
        )

    @staticmethod
    def _precision_at_k(events: list[FeedbackEvent], state: AgentState) -> float | None:
        if not state.dispatches:
            return None
        positive_pairs = {(e.customer_id, e.vehicle_id) for e in events if e.vehicle_id and e.effective_score() > 0}
        total = hits = 0
        for d in state.dispatches:
            for r in d.recipient_ids:
                for vid in d.vehicle_ids:
                    total += 1
                    if (r, vid) in positive_pairs:
                        hits += 1
        return hits / total if total else None

    def _recommendations(self, state: AgentState, by_cc: dict[int, list[float]], by_vc: dict[int, list[float]]) -> list[str]:
        recs: list[str] = []
        for key, adj in sorted(state.affinity_adjust.items(), key=lambda kv: kv[1]):
            cc, vc = key.split(":")
            if adj <= -0.3:
                recs.append(f"suppress vehicle cluster {vc} for customer cluster {cc} (learned affinity {adj:+.2f})")
            elif adj >= 0.3:
                recs.append(f"promote vehicle cluster {vc} to customer cluster {cc} (learned affinity {adj:+.2f})")
        for cc, scores in by_cc.items():
            arr = np.asarray(scores)
            if len(arr) >= 5 and (arr > 0).mean() < 0.2:
                recs.append(f"customer cluster {cc}: low positive rate ({(arr > 0).mean():.0%}) - revisit profile or messaging")
        for vid, b in state.vehicle_boost.items():
            if b <= -0.3:
                recs.append(f"vehicle {vid} repeatedly rejected (boost {b:+.2f}) - deprioritise or re-price")
        return recs


def _move_member(state: AgentState, customer_id: str, old_cc: int | None, new_cc: int) -> None:
    if state.customer_clusters is None:
        return
    by_id = state.customer_clusters.by_id()
    if old_cc is not None and old_cc in by_id and customer_id in by_id[old_cc].member_ids:
        by_id[old_cc].member_ids.remove(customer_id)
        by_id[old_cc].summary["size"] = len(by_id[old_cc].member_ids)
    if new_cc in by_id and customer_id not in by_id[new_cc].member_ids:
        by_id[new_cc].member_ids.append(customer_id)
        by_id[new_cc].summary["size"] = len(by_id[new_cc].member_ids)


def _later(a: datetime | None, b: datetime | None) -> datetime | None:
    a, b = ensure_aware(a), ensure_aware(b)
    if a is None:
        return b
    if b is None:
        return a
    return max(a, b)


__all__ = ["FeedbackLoop", "POSITIVE_OUTCOMES"]
