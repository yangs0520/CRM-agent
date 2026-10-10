"""METHOD 3 - TARGETING & SEARCHING.

    customer profiling cluster + vehicle INQUIRY  --VECTORIZATION-->  query vector
    query vector  --SEARCH over AUTO AUCTION ANALYSIS-->  vehicle clusters -> ranked vehicles
    ranked vehicles  --DISPATCH-->  the customer profiling cluster (output information transmission)

The query is the inquiry vector blended with the customer's profile vector, so a
sparse inquiry ("any SUV under 20M") is completed by what the customer usually
asks for.  Hard constraints (budget, year, mileage, make, body type, fuel) are
enforced with a small tolerance; everything else is similarity + learned boosts.
"""

from __future__ import annotations

import json
import math
from datetime import datetime
from pathlib import Path
from typing import Any, Callable, Protocol

import numpy as np

from .clustering import cosine_similarity, l2_normalize
from .matching import affinity_key
from .models import (
    AgentConfig,
    ClusterHit,
    ClusterSet,
    Customer,
    CustomerProfile,
    Dispatch,
    Inquiry,
    ScoredVehicle,
    TargetingResult,
    Vehicle,
)
from .utils import fmt_km, fmt_money, new_id
from .vectorize import FeatureSpace, normalize_category, tokenize


# --------------------------------------------------------------------------- #
# Dispatchers: how the output information reaches the customer cluster
# --------------------------------------------------------------------------- #
class Dispatcher(Protocol):
    def send(self, dispatch: Dispatch, recipients: list[Customer]) -> None: ...


class NullDispatcher:
    def send(self, dispatch: Dispatch, recipients: list[Customer]) -> None:  # noqa: D401
        return None


class OutboxDispatcher:
    """Appends every dispatch to a JSONL outbox; an external mailer / messenger drains it."""

    def __init__(self, path: Path | str) -> None:
        self.path = Path(path)

    def send(self, dispatch: Dispatch, recipients: list[Customer]) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        record: dict[str, Any] = dispatch.model_dump(mode="json")
        record["recipients"] = [
            {"customer_id": c.customer_id, "name": c.name, "email": c.email, "phone": c.phone, "channel": c.channel, "language": c.language}
            for c in recipients
        ]
        with self.path.open("a", encoding="utf-8") as fh:
            fh.write(json.dumps(record, ensure_ascii=False) + "\n")


class CallableDispatcher:
    def __init__(self, fn: Callable[[Dispatch, list[Customer]], None]) -> None:
        self.fn = fn

    def send(self, dispatch: Dispatch, recipients: list[Customer]) -> None:
        self.fn(dispatch, recipients)


# --------------------------------------------------------------------------- #
# Message rendering
# --------------------------------------------------------------------------- #
def applied_price(v: Vehicle) -> float | None:
    """적용 가격 - what an offer is based on, by auction result (PRD D4).

    자사 낙찰 -> 낙찰가, 경매 전 -> 예측 낙찰가, 유찰 -> 희망가, 자사 매입 -> 매입가
    (매입 실거래가). Lots won by someone else and lots already sold (판매 실거래가) are
    never offered, so they have none.
    """
    if v.auction_result == "won":
        return v.hammer_price
    if v.auction_result == "upcoming":
        return v.price
    if v.auction_result == "passed":
        return v.reserve_price
    if v.auction_result == "purchased":
        return v.transaction_price
    return None


def offer_price(v: Vehicle, cfg: AgentConfig) -> float | None:
    """제시 가격 = 적용 가격 × 제시용 가산 비율, rounded up to the currency unit (so the markup never drops).

    The only price a customer ever sees and the price budgets are matched against.
    None means the lot is not an offer target.
    """
    base = applied_price(v)
    return None if base is None else mark_up(base, v.currency, cfg)


def mark_up(amount: float, currency: str, cfg: AgentConfig) -> float:
    """``amount`` × offer markup, rounded up to the currency's unit (KRW: 10,000)."""
    step = cfg.offer_price_round.get(currency.upper(), 1.0)
    return math.ceil(amount * cfg.offer_markup / step - 1e-9) * step


def render_message(
    inquiry: Inquiry,
    customer: Customer,
    picks: list[ScoredVehicle],
    vehicles_by_id: dict[str, Vehicle],
    cfg: AgentConfig | None = None,
) -> tuple[str, str]:
    cfg = cfg or AgentConfig()
    ko = (customer.language or "en").lower().startswith("ko")
    lines: list[str] = []
    for i, sv in enumerate(picks, 1):
        v = vehicles_by_id.get(sv.vehicle_id)
        if v is None:
            continue
        bits = [f"{v.year} {v.make.title()} {v.model.title()}", fmt_km(v.mileage_km)]
        if v.fuel:
            bits.append(v.fuel)
        if v.transmission:
            bits.append(v.transmission)
        price = offer_price(v, cfg)
        if price is not None:
            bits.append(("가격 " if ko else "price ") + fmt_money(price, v.currency))
        else:  # not an offer target; the search never picks such lots
            bits.append("가격 별도 안내" if ko else "price on request")
        if v.auction_house or v.lot_no:
            lot = " ".join(x for x in [v.auction_house, f"lot {v.lot_no}" if v.lot_no else None] if x)
            if v.auction_date:
                lot += f" ({v.auction_date.isoformat()})"
            bits.append(lot)
        lines.append(f"{i}. " + " · ".join(bits))
    n = len(lines)
    if ko:
        subject = f"[문의 {inquiry.inquiry_id}] 조건에 맞는 경매 차량 {n}대 안내"
        body = (
            f"{customer.name} 님, 안녕하세요.\n\n"
            f"문의하신 조건으로 경매 분석 결과를 검색한 매칭 차량 {n}대를 안내드립니다.\n\n"
            + "\n".join(lines)
            + "\n\n관심 있는 차량 번호를 회신해 주시면 상세 견적을 보내드리겠습니다.\n감사합니다."
        )
    else:
        subject = f"[Inquiry {inquiry.inquiry_id}] {n} auction vehicles matching your request"
        body = (
            f"Dear {customer.name},\n\n"
            f"Based on your inquiry we searched the latest auction analysis and found {n} matching vehicles:\n\n"
            + "\n".join(lines)
            + "\n\nReply with the numbers you are interested in and we will send a detailed quotation.\nBest regards"
        )
    return subject, body


# --------------------------------------------------------------------------- #
# Hard constraints (shared with the Vector Book)
# --------------------------------------------------------------------------- #
def check_constraints(q: Inquiry, v: Vehicle, cfg: AgentConfig, space: FeatureSpace) -> list[str] | None:
    """Hard constraints of an inquiry against one vehicle, with the configured tolerances.

    Returns the list of reasons the vehicle qualifies, or None when it violates a constraint.
    Lots without an offer price (won by someone else, or no applied price) never qualify.
    Budgets are matched against the offer price (PRD Q15), converted to the vehicle's
    currency. Shared by METHOD 3 and the Vector Book.
    """
    reasons: list[str] = []
    price = offer_price(v, cfg)
    if price is None:
        return None
    bmax = space.convert(q.budget_max, q.currency, v.currency)
    bmin = space.convert(q.budget_min, q.currency, v.currency)
    if bmax is not None and price > bmax * (1 + cfg.budget_tolerance):
        return None
    if bmin is not None and price < bmin * (1 - cfg.budget_tolerance):
        return None
    if bmax is not None and price > bmax:
        reasons.append(f"offer price {fmt_money(price, v.currency)} is {price / bmax - 1:.0%} over budget (within tolerance)")
    elif bmin is not None and price < bmin:
        reasons.append(f"offer price {fmt_money(price, v.currency)} is {1 - price / bmin:.0%} under the minimum (within tolerance)")
    elif bmax is not None or bmin is not None:
        reasons.append(f"offer price {fmt_money(price, v.currency)} within budget")
    if q.year_min is not None and v.year < q.year_min - cfg.year_tolerance:
        return None
    if q.year_max is not None and v.year > q.year_max + cfg.year_tolerance:
        return None
    if (q.year_min is not None and v.year < q.year_min) or (q.year_max is not None and v.year > q.year_max):
        reasons.append(f"year {v.year} is 1 year outside the requested range (within tolerance)")
    elif q.year_min is not None or q.year_max is not None:
        reasons.append(f"year {v.year} in requested range")
    if q.mileage_max is not None:
        if v.mileage_km > q.mileage_max * (1 + cfg.mileage_tolerance):
            return None
        if v.mileage_km > q.mileage_max:
            reasons.append(f"mileage {fmt_km(v.mileage_km)} is {v.mileage_km / q.mileage_max - 1:.0%} over {fmt_km(q.mileage_max)} (within tolerance)")
        else:
            reasons.append(f"mileage {fmt_km(v.mileage_km)} ≤ {fmt_km(q.mileage_max)}")
    if q.makes:
        if normalize_category(v.make) not in {normalize_category(m) for m in q.makes}:
            return None
        reasons.append(f"make {v.make}")
    if q.body_types:
        if normalize_category(v.body_type) not in {normalize_category(b) for b in q.body_types}:
            return None
        reasons.append(f"body {v.body_type}")
    if q.fuels:
        if normalize_category(v.fuel) not in {normalize_category(f) for f in q.fuels}:
            return None
        reasons.append(f"fuel {v.fuel}")
    return reasons


# --------------------------------------------------------------------------- #
# Engine
# --------------------------------------------------------------------------- #
class TargetingEngine:
    def __init__(self, space: FeatureSpace, config: AgentConfig | None = None) -> None:
        self.space = space
        self.config = config or AgentConfig()

    # --- step 1: VECTORIZATION ------------------------------------------------
    def build_query(self, inquiry: Inquiry, profile: CustomerProfile | None) -> np.ndarray:
        q = self.space.transform_inquiry(inquiry)
        blend = float(self.config.profile_blend)
        if profile is None or not profile.has_history or blend <= 0:
            return q
        p = np.asarray(profile.vector, dtype=float)
        if np.linalg.norm(p) == 0:
            return q
        if np.linalg.norm(q) == 0:
            return l2_normalize(p)
        return (1.0 - blend) * l2_normalize(q) + blend * l2_normalize(p)

    # --- step 2: SEARCH vehicle clusters ---------------------------------------
    def search_clusters(
        self,
        query: np.ndarray,
        vehicle_clusters: ClusterSet,
        *,
        customer_cluster_id: int | None = None,
        affinity_adjust: dict[str, float] | None = None,
    ) -> list[ClusterHit]:
        if not vehicle_clusters.clusters:
            return []
        C = np.vstack([np.asarray(c.centroid) for c in vehicle_clusters.clusters])
        sims = cosine_similarity(query, C)
        hits: list[ClusterHit] = []
        for c, s in zip(vehicle_clusters.clusters, sims):
            bonus = 0.0
            if customer_cluster_id is not None and affinity_adjust:
                bonus = self.config.affinity_lambda * float(affinity_adjust.get(affinity_key(customer_cluster_id, c.cluster_id), 0.0))
            hits.append(ClusterHit(cluster_id=c.cluster_id, label=c.label, similarity=float(s), affinity_bonus=bonus, score=float(s) + bonus))
        hits.sort(key=lambda h: -h.score)
        return hits[: max(1, self.config.top_clusters)]

    # --- step 3: SEARCH vehicles inside the clusters ---------------------------
    def search_vehicles(
        self,
        query: np.ndarray,
        inquiry: Inquiry,
        vehicles: list[Vehicle],
        cluster_hits: list[ClusterHit],
        *,
        vehicle_boost: dict[str, float] | None = None,
        limit: int | None = None,
    ) -> list[ScoredVehicle]:
        cfg = self.config
        limit = limit or cfg.top_vehicles
        boosts = vehicle_boost or {}
        hit_score = {h.cluster_id: h.score for h in cluster_hits}
        in_hits = [v for v in vehicles if v.status == "available" and v.cluster_id in hit_score]
        others = [v for v in vehicles if v.status == "available" and v.cluster_id not in hit_score]

        scored: list[ScoredVehicle] = []
        for v in in_hits:
            sv = self._score(query, inquiry, v, hit_score.get(v.cluster_id, 0.0), boosts.get(v.vehicle_id, 0.0))
            if sv is not None:
                scored.append(sv)
        if len(scored) < limit:
            for v in others:
                sv = self._score(query, inquiry, v, 0.0, boosts.get(v.vehicle_id, 0.0))
                if sv is not None:
                    sv.reasons.append("outside matched clusters")
                    sv.score -= 0.05
                    scored.append(sv)
        scored.sort(key=lambda s: -s.score)
        return scored[:limit]

    def search_relaxed(
        self,
        query: np.ndarray,
        vehicles: list[Vehicle],
        cluster_hits: list[ClusterHit],
        *,
        vehicle_boost: dict[str, float] | None = None,
        limit: int = 3,
    ) -> list[ScoredVehicle]:
        """Similarity-only fallback used when no vehicle satisfies every hard constraint."""
        boosts = vehicle_boost or {}
        hit_score = {h.cluster_id: h.score for h in cluster_hits}
        out: list[ScoredVehicle] = []
        for v in vehicles:
            price = offer_price(v, self.config)
            if v.status != "available" or price is None:  # lots won by someone else are never offered
                continue
            sim = float(cosine_similarity(query, self.space.transform_vehicle(v))[0])
            boost = float(boosts.get(v.vehicle_id, 0.0))
            out.append(
                ScoredVehicle(
                    vehicle_id=v.vehicle_id,
                    cluster_id=v.cluster_id,
                    label=v.label(),
                    price=v.price,
                    offer_price=price,
                    similarity=sim,
                    boost=boost,
                    score=sim + boost + 0.1 * hit_score.get(v.cluster_id, 0.0),
                    reasons=["relaxed search: no lot met every hard constraint"],
                )
            )
        out.sort(key=lambda s: -s.score)
        return out[:limit]

    def _score(self, query: np.ndarray, q: Inquiry, v: Vehicle, cluster_score: float, boost: float) -> ScoredVehicle | None:
        cfg = self.config
        reasons = check_constraints(q, v, cfg, self.space)
        if reasons is None:
            return None
        # ---- soft signals
        sim = float(cosine_similarity(query, self.space.transform_vehicle(v))[0])
        score = sim + float(boost) + 0.1 * cluster_score
        if q.transmissions and normalize_category(v.transmission) in {normalize_category(t) for t in q.transmissions}:
            score += 0.05
            reasons.append(f"transmission {v.transmission}")
        if q.models:
            vtoks = set(tokenize(v.model))
            if any(set(tokenize(m)) & vtoks for m in q.models):
                score += 0.15
                reasons.append(f"model match {v.model}")
        if boost:
            reasons.append(f"feedback boost {boost:+.2f}")
        return ScoredVehicle(
            vehicle_id=v.vehicle_id,
            cluster_id=v.cluster_id,
            label=v.label(),
            price=v.price,
            offer_price=offer_price(v, cfg),
            similarity=sim,
            boost=float(boost),
            score=score,
            reasons=reasons,
        )

    # --- step 4: who receives the output ---------------------------------------
    def resolve_customer_cluster(self, query: np.ndarray, profile: CustomerProfile | None, customer_clusters: ClusterSet | None) -> int | None:
        if profile is not None and profile.cluster_id is not None:
            return profile.cluster_id
        if customer_clusters is None or not customer_clusters.clusters:
            return None
        C = np.vstack([np.asarray(c.centroid) for c in customer_clusters.clusters])
        sims = cosine_similarity(query, C)
        return int(customer_clusters.clusters[int(np.argmax(sims))].cluster_id)

    def select_recipients(
        self,
        inquiry: Inquiry,
        query: np.ndarray,
        customer_cluster_id: int | None,
        profiles: dict[str, CustomerProfile],
        customer_clusters: ClusterSet | None,
    ) -> list[str]:
        cfg = self.config
        recipients = [inquiry.customer_id]
        if not cfg.broadcast_to_cluster or customer_cluster_id is None or customer_clusters is None:
            return recipients
        info = customer_clusters.get(customer_cluster_id)
        if info is None:
            return recipients
        scored: list[tuple[float, str]] = []
        for cid in info.member_ids:
            if cid == inquiry.customer_id:
                continue
            p = profiles.get(cid)
            if p is None or not p.has_history:
                continue
            s = float(cosine_similarity(query, np.asarray(p.vector, dtype=float)[None, :])[0])
            if s >= cfg.broadcast_min_similarity:
                scored.append((s, cid))
        scored.sort(key=lambda t: -t[0])
        recipients.extend(cid for _, cid in scored[: max(0, cfg.max_broadcast_recipients - 1)])
        return recipients

    # --- full METHOD 3 ----------------------------------------------------------
    def target(
        self,
        inquiry: Inquiry,
        *,
        customers_by_id: dict[str, Customer],
        profiles: dict[str, CustomerProfile],
        customer_clusters: ClusterSet | None,
        vehicle_clusters: ClusterSet,
        vehicles: list[Vehicle],
        affinity_adjust: dict[str, float] | None = None,
        vehicle_boost: dict[str, float] | None = None,
        dispatcher: Dispatcher | None = None,
        build_dispatch: bool = True,
        now: datetime,
    ) -> TargetingResult:
        """Run METHOD 3. ``build_dispatch=False`` is a dry run: search only, no Dispatch record."""
        profile = profiles.get(inquiry.customer_id)
        query = self.build_query(inquiry, profile)
        cc_id = self.resolve_customer_cluster(query, profile, customer_clusters)
        hits = self.search_clusters(query, vehicle_clusters, customer_cluster_id=cc_id, affinity_adjust=affinity_adjust)
        picks = self.search_vehicles(query, inquiry, vehicles, hits, vehicle_boost=vehicle_boost)
        relaxed = False
        if not picks:
            picks = self.search_relaxed(query, vehicles, hits, vehicle_boost=vehicle_boost)
            relaxed = bool(picks)

        dispatch: Dispatch | None = None
        if picks and build_dispatch and (not relaxed or self.config.dispatch_relaxed):
            recipient_ids = self.select_recipients(inquiry, query, cc_id, profiles, customer_clusters)
            originator = customers_by_id.get(inquiry.customer_id) or Customer(customer_id=inquiry.customer_id, name=inquiry.customer_id)
            vehicles_by_id = {v.vehicle_id: v for v in vehicles}
            subject, body = render_message(inquiry, originator, picks, vehicles_by_id, self.config)
            dispatch = Dispatch(
                dispatch_id=new_id("D"),
                inquiry_id=inquiry.inquiry_id,
                customer_cluster_id=cc_id,
                recipient_ids=recipient_ids,
                vehicle_ids=[p.vehicle_id for p in picks],
                channel=originator.channel,
                subject=subject,
                message=body,
                created_at=now,
            )
            if dispatcher is not None:
                recipients = [customers_by_id[r] for r in recipient_ids if r in customers_by_id] or [originator]
                dispatcher.send(dispatch, recipients)

        return TargetingResult(
            search_id=new_id("S"),
            space_id=self.space.fingerprint(),
            inquiry_id=inquiry.inquiry_id,
            customer_id=inquiry.customer_id,
            customer_cluster_id=cc_id,
            query_vector=query.tolist(),
            cluster_hits=hits,
            vehicles=picks,
            dispatch=dispatch,
            relaxed=relaxed,
            created_at=now,
        )


__all__ = ["check_constraints", "CallableDispatcher", "Dispatcher", "NullDispatcher", "OutboxDispatcher", "TargetingEngine", "applied_price", "mark_up", "offer_price", "render_message"]
