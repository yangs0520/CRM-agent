"""Pydantic data models shared by every METHOD of the CRM agent.

Domain: a used-vehicle exporter sources cars from auto auctions and sells them
to overseas dealers (customers).  Customers send *inquiries*; the agent profiles
customers, clusters auction vehicles, matches the two cluster sets, searches
vehicles for a new inquiry and sends the result back to the customer cluster.
Every outcome is recorded as *feedback* that tunes the next cycle.
"""

from __future__ import annotations

from datetime import date, datetime
from typing import Any, Literal

from pydantic import BaseModel, Field

Outcome = Literal["sent", "opened", "replied", "quoted", "purchased", "rejected", "ignored"]

# Allowed range of the offer markup (제시용 가산 비율); the admin screen enforces the same bounds.
OFFER_MARKUP_MIN = 1.0
OFFER_MARKUP_MAX = 3.0

# Score each outcome contributes to the feedback loop (range -1 .. +1).
OUTCOME_SCORES: dict[str, float] = {
    "sent": 0.0,
    "opened": 0.1,
    "replied": 0.4,
    "quoted": 0.6,
    "purchased": 1.0,
    "ignored": -0.2,
    "rejected": -0.6,
}


# --------------------------------------------------------------------------- #
# Source records
# --------------------------------------------------------------------------- #
class Customer(BaseModel):
    customer_id: str
    name: str
    company: str | None = None
    country: str | None = None
    email: str | None = None
    phone: str | None = None
    channel: str = "email"  # preferred outbound channel
    language: str = "en"
    tier: str | None = None  # sales-assigned tier, e.g. "A", "B", "C"
    created_at: datetime | None = None
    notes: str | None = None


class Vehicle(BaseModel):
    """One auction lot (or stock unit) from the auto auction analysis feed."""

    vehicle_id: str
    make: str
    model: str
    year: int
    mileage_km: float
    price: float  # 예측 낙찰가 (expected hammer price) - internal; the applied price before the auction
    currency: str = "KRW"
    start_price: float | None = None  # 시작가 - internal only, never sent to customers
    hammer_price: float | None = None  # 낙찰가 - internal only; the applied price when we won the lot
    reserve_price: float | None = None  # 희망가 (seller's asking price) - the applied price after a no-sale
    transaction_price: float | None = None  # 실거래가 - 매입가 for stock we bought outside an auction, 판매가 once sold
    # 경매 전 | 자사 낙찰 | 유찰 | 타인 낙찰 | 자사 매입 (bought outside an auction) | 판매 완료.
    # Lots won by someone else and lots already sold are never offered.
    auction_result: Literal["upcoming", "won", "passed", "sold_other", "purchased", "sold"] = "upcoming"
    fuel: str | None = None  # gasoline | diesel | hybrid | electric | lpg
    transmission: str | None = None  # auto | manual
    body_type: str | None = None  # sedan | suv | van | truck | hatchback | coupe
    displacement_cc: float | None = None
    color: str | None = None
    drive: str | None = None  # 2wd | 4wd
    grade: str | None = None  # auction grade
    auction_house: str | None = None
    lot_no: str | None = None
    auction_date: date | None = None
    status: Literal["available", "reserved", "sold", "withdrawn"] = "available"
    tags: list[str] = Field(default_factory=list)
    cluster_id: int | None = None  # assigned by the auction analysis

    def label(self) -> str:
        return f"{self.year} {self.make} {self.model}"


class Inquiry(BaseModel):
    """A customer's request. Lists express multiple acceptable values; None = no preference."""

    inquiry_id: str
    customer_id: str
    created_at: datetime
    makes: list[str] = Field(default_factory=list)
    models: list[str] = Field(default_factory=list)
    year_min: int | None = None
    year_max: int | None = None
    budget_min: float | None = None
    budget_max: float | None = None
    currency: str = "KRW"
    mileage_max: float | None = None
    fuels: list[str] = Field(default_factory=list)
    transmissions: list[str] = Field(default_factory=list)
    body_types: list[str] = Field(default_factory=list)
    quantity: int = 1
    destination_country: str | None = None
    text: str | None = None  # original free text, if any
    source: str = "manual"  # email | whatsapp | web | phone | manual | llm
    status: Literal["new", "processed", "closed"] = "new"


class Purchase(BaseModel):
    purchase_id: str
    customer_id: str
    vehicle_id: str
    price: float
    purchased_at: datetime


class FeedbackEvent(BaseModel):
    """Outcome of a dispatch (or any interaction) used by METHOD 4."""

    event_id: str
    customer_id: str
    outcome: Outcome
    vehicle_id: str | None = None
    inquiry_id: str | None = None
    dispatch_id: str | None = None
    score: float | None = None  # explicit override in [-1, 1]; defaults from OUTCOME_SCORES
    note: str | None = None
    created_at: datetime

    def effective_score(self) -> float:
        if self.score is not None:
            return max(-1.0, min(1.0, float(self.score)))
        return OUTCOME_SCORES[self.outcome]


# --------------------------------------------------------------------------- #
# METHOD 1 - profiling
# --------------------------------------------------------------------------- #
class CustomerProfile(BaseModel):
    customer_id: str
    vector: list[float]
    has_history: bool = False
    n_inquiries: int = 0
    n_purchases: int = 0
    conversion_rate: float = 0.0
    avg_budget: float | None = None
    total_spend: float = 0.0
    last_active: datetime | None = None
    recency_score: float = 0.0  # 0..1, 1 = active today
    frequency_score: float = 0.0  # 0..1
    monetary_score: float = 0.0  # 0..1
    engagement_score: float = 0.0  # 0..1 blend of the three
    top_makes: list[str] = Field(default_factory=list)
    top_body_types: list[str] = Field(default_factory=list)
    top_fuels: list[str] = Field(default_factory=list)
    country: str | None = None
    cluster_id: int | None = None
    segment_label: str | None = None
    updated_at: datetime | None = None


# --------------------------------------------------------------------------- #
# Clusters (customers and vehicles share the same shape)
# --------------------------------------------------------------------------- #
class ClusterInfo(BaseModel):
    cluster_id: int
    kind: Literal["customer", "vehicle"]
    centroid: list[float]
    member_ids: list[str]
    label: str
    summary: dict[str, Any] = Field(default_factory=dict)

    @property
    def size(self) -> int:
        return len(self.member_ids)


class ClusterSet(BaseModel):
    kind: Literal["customer", "vehicle"]
    clusters: list[ClusterInfo]
    k: int
    n_items: int
    quality: float | None = None  # silhouette (cosine), None when undefined
    created_at: datetime

    def by_id(self) -> dict[int, ClusterInfo]:
        return {c.cluster_id: c for c in self.clusters}

    def get(self, cluster_id: int | None) -> ClusterInfo | None:
        if cluster_id is None:
            return None
        return self.by_id().get(cluster_id)


# --------------------------------------------------------------------------- #
# METHOD 2 - matching
# --------------------------------------------------------------------------- #
class ClusterMatch(BaseModel):
    customer_cluster_id: int
    vehicle_cluster_id: int
    base_similarity: float
    learned_adjustment: float = 0.0
    score: float


class MatchReport(BaseModel):
    created_at: datetime
    matches: list[ClusterMatch]
    top_vehicle_clusters: dict[int, list[int]]  # customer cluster -> ranked vehicle clusters
    top_customer_clusters: dict[int, list[int]]  # vehicle cluster -> ranked customer clusters

    def score(self, customer_cluster_id: int | None, vehicle_cluster_id: int | None) -> float | None:
        if customer_cluster_id is None or vehicle_cluster_id is None:
            return None
        for m in self.matches:
            if m.customer_cluster_id == customer_cluster_id and m.vehicle_cluster_id == vehicle_cluster_id:
                return m.score
        return None


# --------------------------------------------------------------------------- #
# METHOD 3 - targeting & searching
# --------------------------------------------------------------------------- #
class ClusterHit(BaseModel):
    cluster_id: int
    label: str
    similarity: float
    affinity_bonus: float = 0.0
    score: float


class ScoredVehicle(BaseModel):
    vehicle_id: str
    cluster_id: int | None
    label: str
    price: float  # internal working price
    offer_price: float | None = None  # 제시 가격 - the only price a customer sees
    similarity: float
    boost: float = 0.0
    score: float
    reasons: list[str] = Field(default_factory=list)


class Dispatch(BaseModel):
    """The 'output information transmission' to the customer profiling cluster."""

    dispatch_id: str
    inquiry_id: str | None
    customer_cluster_id: int | None
    recipient_ids: list[str]
    vehicle_ids: list[str]
    channel: str
    subject: str
    message: str
    created_at: datetime


class TargetingResult(BaseModel):
    search_id: str | None = None  # None only for results stored before search ids existed
    space_id: str | None = None  # FeatureSpace.fingerprint() at search time
    inquiry_id: str
    customer_id: str
    customer_cluster_id: int | None
    query_vector: list[float]
    cluster_hits: list[ClusterHit]
    vehicles: list[ScoredVehicle]
    dispatch: Dispatch | None = None
    relaxed: bool = False  # True when no vehicle met every hard constraint and similarity-only picks are shown
    created_at: datetime


# --------------------------------------------------------------------------- #
# METHOD 4 - feedback loop
# --------------------------------------------------------------------------- #
class FeedbackReport(BaseModel):
    created_at: datetime
    n_events: int
    outcome_counts: dict[str, int]
    positive_rate: float  # share of events with score > 0
    reply_rate: float  # replied+quoted+purchased / all
    conversion_rate: float  # purchased / all
    precision_at_k: float | None  # dispatched vehicles that drew a positive outcome
    by_customer_cluster: dict[int, dict[str, float]]
    by_vehicle_cluster: dict[int, dict[str, float]]
    feature_weights: dict[str, float]
    needs_recluster: bool
    recluster_reasons: list[str]
    recommendations: list[str]


# --------------------------------------------------------------------------- #
# Configuration & persisted state
# --------------------------------------------------------------------------- #
class AgentConfig(BaseModel):
    # clustering
    customer_k: int | None = None  # None -> choose automatically in [k_min, k_max]
    vehicle_k: int | None = None
    k_min: int = 2
    k_max: int = 8
    seed: int = 42
    text_dims: int = 32
    # profiling (METHOD 1)
    recency_half_life_days: float = 90.0
    inquiry_weight: float = 1.0
    purchase_weight: float = 2.5
    # matching (METHOD 2)
    affinity_lambda: float = 0.5  # weight of learned adjustment in the match score
    # targeting (METHOD 3)
    profile_blend: float = 0.3  # share of the customer profile vector in the query
    top_clusters: int = 3
    top_vehicles: int = 10
    budget_tolerance: float = 0.10
    year_tolerance: int = 1
    mileage_tolerance: float = 0.15
    broadcast_to_cluster: bool = True
    broadcast_min_similarity: float = 0.5
    max_broadcast_recipients: int = 20
    dispatch_relaxed: bool = False  # send relaxed (constraint-free) picks to the customer?
    # 제시 가격 = 적용 가격 × 제시용 가산 비율 (set on the admin screen; start / hammer prices are never sent)
    offer_markup: float = Field(default=1.25, ge=OFFER_MARKUP_MIN, le=OFFER_MARKUP_MAX)
    offer_price_round: dict[str, float] = Field(default_factory=lambda: {"KRW": 10_000.0})  # round the offer price up to this unit
    # feedback (METHOD 4)
    feedback_lr: float = 0.2
    affinity_beta: float = 0.3
    weight_eta: float = 0.05
    weight_min: float = 0.2
    weight_max: float = 3.0
    recluster_new_vehicle_threshold: int = 50
    recluster_feedback_threshold: int = 100
    # Vector Book (주요 메서드 1·2)
    book_group_min_similarity: float = 0.6  # raw cosine a lot block needs to join a similarity block group
    book_group_min_blocks: int = 2  # auto mode: top group needs this many lot blocks, else cluster call
    book_group_max_blocks: int = 20  # lot blocks considered for grouping
    book_representatives: int = 3  # lots closest to the centroid kept as C block evidence
    book_max_t_blocks: int = 1000  # converted CRM inputs kept in the book
    # LLM inquiry parsing
    use_llm: bool = False
    llm_model: str = "claude-opus-5-5"
    llm_api_key_env: str = "ANTHROPIC_API_KEY"  # where the company account key is read from
    llm_api_key_sha256: str | None = None  # pinned key fingerprint (`crm-agent llm-pin`); Claude parsing stays off without it
    currency: str = "KRW"
    # units of KRW per 1 unit of currency (inquiry budgets are converted to the vehicle currency)
    fx_rates: dict[str, float] = Field(default_factory=lambda: {"KRW": 1.0, "USD": 1350.0, "EUR": 1480.0, "JPY": 9.0, "AED": 367.0, "RUB": 14.0, "CNY": 190.0})


class AgentState(BaseModel):
    feature_space: dict[str, Any] | None = None
    profiles: dict[str, CustomerProfile] = Field(default_factory=dict)
    customer_clusters: ClusterSet | None = None
    vehicle_clusters: ClusterSet | None = None
    match_report: MatchReport | None = None
    affinity_adjust: dict[str, float] = Field(default_factory=dict)  # "cc:vc" -> EMA score
    vehicle_boost: dict[str, float] = Field(default_factory=dict)  # vehicle_id -> boost
    dispatches: list[Dispatch] = Field(default_factory=list)
    results: list[TargetingResult] = Field(default_factory=list)
    counters: dict[str, int] = Field(default_factory=dict)
    weights_at_cluster: dict[str, float] = Field(default_factory=dict)
    updated_at: datetime | None = None


__all__ = [
    "AgentConfig",
    "AgentState",
    "ClusterHit",
    "ClusterInfo",
    "ClusterMatch",
    "ClusterSet",
    "Customer",
    "CustomerProfile",
    "Dispatch",
    "FeedbackEvent",
    "FeedbackReport",
    "Inquiry",
    "MatchReport",
    "OUTCOME_SCORES",
    "Outcome",
    "Purchase",
    "ScoredVehicle",
    "TargetingResult",
    "Vehicle",
]
