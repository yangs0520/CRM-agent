"""CRMAgent - orchestrates the four METHODs over a JSON workspace.

    METHOD 1  profile()          CRM customer profiling + customer clusters
    (analysis) analyze_auction() auto auction analysis -> vehicle clusters
    METHOD 2  match()            vehicle cluster x customer cluster affinity
    METHOD 3  target()           inquiry -> vector -> search clusters/vehicles -> dispatch to customer cluster
    METHOD 4  feedback()/report() outcome -> profile / affinity / boosts / weights; re-cluster trigger
    run_cycle()                  1 -> analysis -> 2 (when due) -> 3 for pending inquiries -> 4 report
"""

from __future__ import annotations

from datetime import datetime
from pathlib import Path
from typing import Any, Callable

from .auction import AuctionAnalyzer
from .feedback import FeedbackLoop
from .llm import InquiryParser
from .matching import MatchingEngine
from .models import (
    AgentConfig,
    AgentState,
    ClusterSet,
    Customer,
    CustomerProfile,
    FeedbackEvent,
    FeedbackReport,
    Inquiry,
    MatchReport,
    Purchase,
    TargetingResult,
    Vehicle,
)
from .profiling import ProfilingEngine
from .storage import ADMIN_SETTINGS, Workspace
from .targeting import Dispatcher, OutboxDispatcher, TargetingEngine
from .utils import new_id, utcnow
from .vectorbook import Block, BookCallResult, CallMode, Evidence, VectorBook, VectorBookEngine, same_clustering, staleness
from .vectorize import FeatureSpace

MAX_STORED_RESULTS = 500


class CRMAgent:
    def __init__(
        self,
        workspace: Workspace | Path | str,
        *,
        config: AgentConfig | None = None,
        dispatcher: Dispatcher | None = None,
        now_fn: Callable[[], datetime] = utcnow,
        llm_client: Any | None = None,
    ) -> None:
        self.ws = workspace if isinstance(workspace, Workspace) else Workspace(workspace)
        if not self.ws.exists():
            self.ws.init(config)
        self.config = config or self.ws.load_config()
        if config is not None:
            self.ws.save_config(config)
        self.now_fn = now_fn
        self.dispatcher: Dispatcher = dispatcher or OutboxDispatcher(self.ws.outbox_path)
        self.customers: list[Customer] = self.ws.load_customers()
        self.vehicles: list[Vehicle] = self.ws.load_vehicles()
        self.inquiries: list[Inquiry] = self.ws.load_inquiries()
        self.purchases: list[Purchase] = self.ws.load_purchases()
        self.feedback_events: list[FeedbackEvent] = self.ws.load_feedback()
        self.state: AgentState = self.ws.load_state()
        self.space: FeatureSpace | None = FeatureSpace.from_dict(self.state.feature_space) if self.state.feature_space else None
        self.parser = InquiryParser(
            use_llm=self.config.use_llm,
            model=self.config.llm_model,
            client=llm_client,
            api_key_sha256=self.config.llm_api_key_sha256,
            api_key_env=self.config.llm_api_key_env,
        )
        self._vectorbook: VectorBook | None = self.ws.load_vectorbook()

    # ------------------------------------------------------------------ utils
    @property
    def now(self) -> datetime:
        return self.now_fn()

    @property
    def customers_by_id(self) -> dict[str, Customer]:
        return {c.customer_id: c for c in self.customers}

    @property
    def vehicles_by_id(self) -> dict[str, Vehicle]:
        return {v.vehicle_id: v for v in self.vehicles}

    def save(self) -> None:
        if self.space is not None:
            self.state.feature_space = self.space.to_dict()
        self.state.updated_at = self.now
        self.ws.save_customers(self.customers)
        self.ws.save_vehicles(self.vehicles)
        self.ws.save_inquiries(self.inquiries)
        self.ws.save_purchases(self.purchases)
        self.ws.save_feedback(self.feedback_events)
        self.ws.save_state(self.state)
        self.ws.save_config(self.config, keep_admin_settings=True)  # never undo a newer admin-screen change
        self.sync_admin_settings()
        if self._vectorbook is not None:
            self.ws.save_vectorbook(self._vectorbook)

    def _ensure_space(self, *, refit: bool = False) -> FeatureSpace:
        if not self.vehicles:
            raise RuntimeError("no vehicles loaded - the feature space is fitted on the auction vehicle feed")
        if self.space is None or refit:
            weights = self.space.weights if self.space is not None else None
            self.space = FeatureSpace(weights=weights, text_dims=self.config.text_dims, fx_rates=self.config.fx_rates).fit(self.vehicles)
            self.state.feature_space = self.space.to_dict()
        return self.space

    def sync_admin_settings(self) -> None:
        """Pick up settings changed on the admin screen (e.g. the offer markup) since this agent loaded its config."""
        current = self.ws.load_config()
        for key in ADMIN_SETTINGS:
            setattr(self.config, key, getattr(current, key))

    def _engines(self) -> tuple[ProfilingEngine, AuctionAnalyzer, MatchingEngine, TargetingEngine, FeedbackLoop]:
        self.sync_admin_settings()
        space = self._ensure_space()
        return (
            ProfilingEngine(space, self.config),
            AuctionAnalyzer(space, self.config),
            MatchingEngine(self.config),
            TargetingEngine(space, self.config),
            FeedbackLoop(space, self.config),
        )

    # -------------------------------------------------------------- ingestion
    def add_customers(self, items: list[Customer]) -> int:
        known = self.customers_by_id
        added = 0
        for c in items:
            if c.customer_id in known:
                idx = next(i for i, x in enumerate(self.customers) if x.customer_id == c.customer_id)
                self.customers[idx] = c
            else:
                self.customers.append(c)
                added += 1
        return added

    def add_vehicles(self, items: list[Vehicle]) -> int:
        """Ingest auction lots; new sellable lots join the nearest existing vehicle cluster."""
        known = self.vehicles_by_id
        new: list[Vehicle] = []
        for v in items:
            if v.vehicle_id in known:
                idx = next(i for i, x in enumerate(self.vehicles) if x.vehicle_id == v.vehicle_id)
                v.cluster_id = self.vehicles[idx].cluster_id if v.cluster_id is None else v.cluster_id
                self.vehicles[idx] = v
            else:
                self.vehicles.append(v)
                new.append(v)
        if new and self.space is not None and self.state.vehicle_clusters is not None:
            AuctionAnalyzer(self.space, self.config).assign_new(new, self.state.vehicle_clusters)
        self.state.counters["new_vehicles_since_cluster"] = self.state.counters.get("new_vehicles_since_cluster", 0) + len(new)
        return len(new)

    def add_inquiry(self, inquiry: Inquiry) -> Inquiry:
        self.inquiries = [q for q in self.inquiries if q.inquiry_id != inquiry.inquiry_id]
        self.inquiries.append(inquiry)
        return inquiry

    def add_purchase(self, purchase: Purchase) -> Purchase:
        self.purchases = [p for p in self.purchases if p.purchase_id != purchase.purchase_id]
        self.purchases.append(purchase)
        v = self.vehicles_by_id.get(purchase.vehicle_id)
        if v is not None:
            v.status = "sold"
        return purchase

    def parse_inquiry(self, text: str, customer_id: str, *, source: str | None = None, **overrides: Any) -> Inquiry:
        """Free text -> Inquiry (Claude structured output when enabled, rule-based otherwise)."""
        inquiry = self.parser.parse(text, customer_id, now=self.now, currency=self.config.currency, **overrides)
        if source:
            inquiry.source = source
        return self.add_inquiry(inquiry)

    # -------------------------------------------------------------- METHOD 1
    def profile(self, *, k: int | None = None) -> ClusterSet:
        profiling, *_ = self._engines()
        now = self.now
        profiles = profiling.build_profiles(
            self.customers, self.inquiries, self.purchases, self.vehicles_by_id, self.feedback_events, now=now
        )
        clusters = profiling.cluster_profiles(profiles, k=k, now=now)
        self.state.profiles = profiles
        self.state.customer_clusters = clusters
        self.state.counters["feedback_since_recluster"] = 0
        self.state.weights_at_cluster = dict(self._ensure_space().weights)
        self.state.match_report = None
        return clusters

    # ----------------------------------------------------- auction analysis
    def analyze_auction(self, *, k: int | None = None) -> ClusterSet:
        _, analyzer, *_ = self._engines()
        clusters = analyzer.analyze(self.vehicles, k=k, now=self.now)
        self.state.vehicle_clusters = clusters
        self.state.counters["new_vehicles_since_cluster"] = 0
        self.state.match_report = None
        return clusters

    def market_summary(self) -> dict[str, Any]:
        return AuctionAnalyzer.market_summary(self.vehicles)

    # -------------------------------------------------------------- METHOD 2
    def match(self) -> MatchReport:
        if self.state.customer_clusters is None:
            self.profile()
        if self.state.vehicle_clusters is None:
            self.analyze_auction()
        *_, matcher, _, _ = self._engines()
        assert self.state.customer_clusters is not None and self.state.vehicle_clusters is not None
        report = matcher.match(self.state.customer_clusters, self.state.vehicle_clusters, self.state.affinity_adjust, now=self.now)
        self.state.match_report = report
        return report

    def recommend_customers(self, vehicle_id: str, *, top: int = 3) -> list[dict[str, Any]]:
        """Reverse MATCHING: which customer clusters (and members) should hear about this lot."""
        v = self.vehicles_by_id.get(vehicle_id)
        if v is None:
            raise KeyError(vehicle_id)
        if self.state.customer_clusters is None:
            self.profile()
        space = self._ensure_space()
        assert self.state.customer_clusters is not None
        ranked = MatchingEngine.rank_customer_clusters(
            space.transform_vehicle(v), self.state.customer_clusters, self.state.affinity_adjust, v.cluster_id, self.config.affinity_lambda
        )
        by_id = self.state.customer_clusters.by_id()
        return [
            {"customer_cluster_id": cc, "score": round(s, 4), "label": by_id[cc].label, "member_ids": list(by_id[cc].member_ids)}
            for cc, s in ranked[:top]
        ]

    # -------------------------------------------------------------- METHOD 3
    def target(self, inquiry: Inquiry | str, *, dispatch: bool = True) -> TargetingResult:
        if isinstance(inquiry, str):
            found = [q for q in self.inquiries if q.inquiry_id == inquiry]
            if not found:
                raise KeyError(inquiry)
            inquiry = found[0]
        elif inquiry not in self.inquiries:
            self.add_inquiry(inquiry)
        if self.state.vehicle_clusters is None:
            self.analyze_auction()
        if self.state.customer_clusters is None and self.customers:
            self.profile()
        *_, targeting, _ = self._engines()
        assert self.state.vehicle_clusters is not None
        result = targeting.target(
            inquiry,
            customers_by_id=self.customers_by_id,
            profiles=self.state.profiles,
            customer_clusters=self.state.customer_clusters,
            vehicle_clusters=self.state.vehicle_clusters,
            vehicles=self.vehicles,
            affinity_adjust=self.state.affinity_adjust,
            vehicle_boost=self.state.vehicle_boost,
            dispatcher=self.dispatcher if dispatch else None,
            build_dispatch=dispatch,
            now=self.now,
        )
        if result.dispatch is not None:
            self.state.dispatches.append(result.dispatch)
        self.state.results.append(result)
        if len(self.state.results) > MAX_STORED_RESULTS:
            self.state.results = self.state.results[-MAX_STORED_RESULTS:]
        inquiry.status = "processed"
        return result

    def target_pending(self, *, dispatch: bool = True) -> list[TargetingResult]:
        return [self.target(q, dispatch=dispatch) for q in list(self.inquiries) if q.status == "new"]

    # -------------------------------------------------------------- METHOD 4
    def feedback(self, event: FeedbackEvent | None = None, **kwargs: Any) -> dict[str, Any]:
        if event is None:
            kwargs.setdefault("event_id", new_id("F"))
            kwargs.setdefault("created_at", self.now)
            event = FeedbackEvent(**kwargs)
        if event.customer_id not in self.state.profiles and event.customer_id in self.customers_by_id:
            # customer not profiled yet (e.g. added after the last profiling run) -> empty profile
            self.state.profiles[event.customer_id] = CustomerProfile(customer_id=event.customer_id, vector=[0.0] * self._ensure_space().dim)
        self.feedback_events.append(event)
        *_, loop = self._engines()
        changes = loop.apply(event, state=self.state, vehicles_by_id=self.vehicles_by_id, customers_by_id=self.customers_by_id)
        return changes

    def report(self) -> FeedbackReport:
        *_, loop = self._engines()
        return loop.report(self.feedback_events, state=self.state, vehicles_by_id=self.vehicles_by_id, now=self.now)

    # ----------------------------------------------------------------- cycle
    def run_cycle(self, *, dispatch: bool = True, force_recluster: bool = False, save: bool = True) -> dict[str, Any]:
        *_, loop = self._engines()
        needs, reasons = loop.needs_recluster(self.state)
        reclustered = False
        if force_recluster or needs:
            self.profile()
            self.analyze_auction()
            reclustered = True
        if self.state.match_report is None:
            self.match()
        results = self.target_pending(dispatch=dispatch)
        report = self.report()
        book_rebuilt = False
        if self._vectorbook is not None and self.vectorbook_staleness():
            self.cluster_vectorize()
            book_rebuilt = True
        if save:
            self.save()
        return {
            "reclustered": reclustered,
            "vectorbook_rebuilt": book_rebuilt,
            "recluster_reasons": reasons if (force_recluster or needs) else [],
            "customer_clusters": self.state.customer_clusters.k if self.state.customer_clusters else 0,
            "vehicle_clusters": self.state.vehicle_clusters.k if self.state.vehicle_clusters else 0,
            "inquiries_processed": len(results),
            "dispatches": sum(1 for r in results if r.dispatch is not None),
            "vehicles_sent": sum(len(r.vehicles) for r in results),
            "feedback_events": report.n_events,
            "positive_rate": round(report.positive_rate, 3),
            "needs_recluster_next": report.needs_recluster,
            "recommendations": report.recommendations,
        }

    # ============================================ 주요 메서드 (main methods)
    @property
    def vectorbook(self) -> VectorBook | None:
        return self._vectorbook

    def vectorbook_staleness(self) -> list[str]:
        if self._vectorbook is None:
            return ["no vector book yet"]
        return staleness(self._vectorbook, current_space=self.space, vehicle_clusters=self.state.vehicle_clusters, vehicles=self.vehicles)

    def _book(self, *, build_if_missing: bool) -> VectorBook:
        if self._vectorbook is None:
            if not build_if_missing:
                raise RuntimeError("no vector book yet - run cluster_vectorize() (crm-agent book build) first")
            self.cluster_vectorize()
        assert self._vectorbook is not None
        return self._vectorbook

    def cluster_vectorize(self, *, reanalyze: bool = False, k: int | None = None) -> VectorBook:
        """주요 메서드 1: CLUSTER VECTORIZATION > AUTO AUCTION ANALYSIS > 벡터북 (근거 데이터 호출 가능).

        Uses the current auction analysis (runs it first when missing or when ``reanalyze``)
        and registers every vehicle cluster as a C block and every clustered lot as an A block.
        """
        if reanalyze or self.state.vehicle_clusters is None:
            self.analyze_auction(k=k)
        assert self.state.vehicle_clusters is not None
        self._vectorbook = VectorBookEngine(self.config).build(self._ensure_space(), self.state.vehicle_clusters, self.vehicles_by_id, now=self.now)
        return self._vectorbook

    def call_evidence(self, block_id: str, *, live: bool = True) -> Evidence:
        """주요 메서드 1: 벡터북 근거 데이터 호출 for a C, A or T block."""
        book = self._book(build_if_missing=False)
        return VectorBookEngine(self.config).evidence(book, block_id, vehicles_by_id=self.vehicles_by_id if live else None)

    def to_t_block(
        self,
        *,
        inquiry: Inquiry | None = None,
        inquiry_id: str | None = None,
        text: str | None = None,
        record: dict[str, Any] | None = None,
        customer_id: str | None = None,
        register: bool = False,
        persist: bool = True,
    ) -> Block:
        """주요 메서드 2 (step 1): CRM 입력 데이터 > 벡터북 T블록 변환.

        CRM input is one of: an ``Inquiry``, an ``inquiry_id``, free ``text`` (needs
        ``customer_id``), a raw ``record`` dict with inquiry fields, or only a
        ``customer_id`` (the customer's profile becomes the T block). ``register``
        also stores text/record input as a new inquiry; by default the CRM inquiry
        list is left untouched.
        """
        book = self._book(build_if_missing=True)
        source: str
        if inquiry_id is not None:
            found = [q for q in self.inquiries if q.inquiry_id == inquiry_id]
            if not found:
                raise KeyError(inquiry_id)
            inquiry, source = found[0], "inquiry"
        elif inquiry is not None:
            source = "inquiry"
        elif text is not None:
            if not customer_id:
                raise ValueError("free-text CRM input needs customer_id")
            inquiry, source = self.parser.parse(text, customer_id, now=self.now, currency=self.config.currency), "text"
        elif record is not None:
            data = dict(record)
            data.setdefault("customer_id", customer_id)
            data.setdefault("inquiry_id", new_id("Q"))
            data.setdefault("created_at", self.now)
            data.setdefault("currency", self.config.currency)
            data.setdefault("source", "record")
            if not data.get("customer_id"):
                raise ValueError("CRM record needs customer_id")
            inquiry, source = Inquiry.model_validate(data), "record"
        elif customer_id is not None:
            source = "profile"
        else:
            raise ValueError("no CRM input: pass inquiry, inquiry_id, text, record or customer_id")
        cid = inquiry.customer_id if inquiry is not None else customer_id
        assert cid is not None
        if register and inquiry is not None and source in ("text", "record"):
            self.add_inquiry(inquiry)
        t = VectorBookEngine(self.config).to_t_block(
            book,
            source=source,  # type: ignore[arg-type]
            customer_id=cid,
            inquiry=inquiry,
            text=text,
            record=record,
            profile=self.state.profiles.get(cid),
            current_space=self.space,
            now=self.now,
        )
        if persist:
            book.t_blocks.append(t)
            overflow = len(book.t_blocks) - max(0, self.config.book_max_t_blocks)
            if overflow > 0:
                del book.t_blocks[:overflow]
        return t

    def call_blocks(self, t_block: Block | str, *, mode: CallMode = "auto", top: int = 3) -> BookCallResult:
        """주요 메서드 2 (step 2): AUTO AUCTION ANALYSIS 유사도 블록 그룹 또는 CLUSTER 호출."""
        self.sync_admin_settings()  # group calls check budgets against the offer price
        book = self._book(build_if_missing=False)
        t = book.block(t_block) if isinstance(t_block, str) else t_block
        cid = t.evidence.get("customer_id")
        profile = self.state.profiles.get(cid) if cid else None
        # learned affinity is keyed by cluster ids, which only line up with the live analysis run
        affinity = self.state.affinity_adjust if same_clustering(book, self.state.vehicle_clusters) else None
        result = VectorBookEngine(self.config).call(
            book,
            t,
            mode=mode,
            top=top,
            vehicles_by_id=self.vehicles_by_id,
            affinity_adjust=affinity,
            customer_cluster_id=profile.cluster_id if profile is not None else None,
            now=self.now,
        )
        stale = self.vectorbook_staleness()
        result.stale = bool(stale)
        result.warnings.extend(stale + list(t.evidence.get("notes") or []))
        return result

    def crm_call(self, *, mode: CallMode = "auto", top: int = 3, rebuild_if_stale: bool = False, **crm_input: Any) -> BookCallResult:
        """주요 메서드 2 end to end: CRM input → T block → similarity block group or cluster call."""
        if self._vectorbook is None or (rebuild_if_stale and self.vectorbook_staleness()):
            self.cluster_vectorize()
        t = self.to_t_block(**crm_input)
        return self.call_blocks(t, mode=mode, top=top)

    # --------------------------------------------------------- VECTOR GRAPH
    def vector_graph(self, *, similar_k: int = 5):
        """Snapshot of every METHOD as a vector graph (see crm_agent/graph/schema.py)."""
        from .graph.builder import build_vector_graph

        return build_vector_graph(self, similar_k=similar_k)

    def status(self) -> dict[str, Any]:
        cc, vc = self.state.customer_clusters, self.state.vehicle_clusters
        return {
            "workspace": str(self.ws.root),
            "customers": len(self.customers),
            "vehicles": len(self.vehicles),
            "vehicles_available": sum(1 for v in self.vehicles if v.status == "available"),
            "inquiries": len(self.inquiries),
            "inquiries_pending": sum(1 for q in self.inquiries if q.status == "new"),
            "purchases": len(self.purchases),
            "feedback_events": len(self.feedback_events),
            "profiles": len(self.state.profiles),
            "customer_clusters": {"k": cc.k, "quality": cc.quality, "labels": [c.label for c in cc.clusters]} if cc else None,
            "vehicle_clusters": {"k": vc.k, "quality": vc.quality, "labels": [c.label for c in vc.clusters]} if vc else None,
            "matched": self.state.match_report is not None,
            "dispatches": len(self.state.dispatches),
            "feature_weights": dict(self.space.weights) if self.space else None,
            "vectorbook": (
                {"book_id": self._vectorbook.book_id, "blocks": self._vectorbook.counts(), "dim": self._vectorbook.dim, "stale": self.vectorbook_staleness()}
                if self._vectorbook is not None
                else None
            ),
            "counters": dict(self.state.counters),
            "updated_at": self.state.updated_at.isoformat() if self.state.updated_at else None,
        }


__all__ = ["CRMAgent"]
