"""Vector Book (벡터북): the block store behind the agent's two main methods (주요 메서드).

주요 메서드 1 · CLUSTER VECTORIZATION > AUTO AUCTION ANALYSIS > 벡터북 근거 데이터 호출
    ``VectorBookEngine.build`` registers the auto-auction analysis as blocks:

        C block   one per vehicle cluster   vector = unit centroid
        A block   one per clustered lot     vector = FeatureSpace.transform_vehicle

    Every block carries its 근거 데이터 (evidence): a C block keeps the cluster
    statistics, its member lots, the lots closest to the centroid and the
    provenance of the analysis run; an A block keeps the lot snapshot.
    ``VectorBookEngine.evidence`` returns it, merged with live lot status on request.

주요 메서드 2 · CRM 입력 데이터 > 벡터북 T블록 변환 > 유사도 블록 그룹 또는 CLUSTER 호출
    ``VectorBookEngine.to_t_block`` turns CRM input (an inquiry, free text, a raw
    record, or just a customer's profile) into a T block: a query block expressed
    in the book's own vector space, with the CRM input kept as its evidence.
    ``VectorBookEngine.call`` then answers with

        mode="group"    a similarity block group: A blocks above a similarity threshold
                        that are available and satisfy the inquiry's hard constraints,
                        grouped under their C block
        mode="cluster"  the closest C blocks (cluster call)
        mode="auto"     the group when its top group is strong enough, else the cluster call

The book stores its FeatureSpace, so T blocks are always comparable with the
blocks they are matched against, even after the feedback loop re-weights the
live space; ``staleness`` reports when the book should be rebuilt.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

import numpy as np
from pydantic import BaseModel, Field, PrivateAttr

from .clustering import cosine_similarity, l2_normalize
from .matching import affinity_key
from .models import AgentConfig, ClusterSet, CustomerProfile, Inquiry, Vehicle
from .targeting import TargetingEngine, check_constraints
from .utils import ensure_aware, fmt_money, new_id
from .vectorize import FeatureSpace

BlockKind = Literal["C", "A", "T"]
CallMode = Literal["auto", "group", "cluster"]
TSource = Literal["inquiry", "text", "record", "profile"]


# --------------------------------------------------------------------------- #
# Book and blocks
# --------------------------------------------------------------------------- #
class Block(BaseModel):
    block_id: str
    kind: BlockKind
    label: str
    vector: list[float]
    cluster_block_id: str | None = None  # A block: owning C block
    member_ids: list[str] = Field(default_factory=list)  # C block: member A block ids, closest to the centroid first
    evidence: dict[str, Any] = Field(default_factory=dict)  # 근거 데이터
    created_at: datetime


class VectorBook(BaseModel):
    book_id: str
    created_at: datetime
    space: dict[str, Any]  # FeatureSpace.to_dict() the blocks were computed in
    space_id: str
    dim: int
    analysis: dict[str, Any]  # k, quality, n_items, clustered_at of the auction analysis run
    blocks: dict[str, Block] = Field(default_factory=dict)  # C and A blocks
    t_blocks: list[Block] = Field(default_factory=list)  # converted CRM inputs, newest last
    _fs: FeatureSpace | None = PrivateAttr(default=None)

    def feature_space(self) -> FeatureSpace:
        if self._fs is None:
            self._fs = FeatureSpace.from_dict(self.space)
        return self._fs

    def c_blocks(self) -> list[Block]:
        return [b for b in self.blocks.values() if b.kind == "C"]

    def a_blocks(self) -> list[Block]:
        return [b for b in self.blocks.values() if b.kind == "A"]

    def block(self, block_id: str) -> Block:
        if block_id in self.blocks:
            return self.blocks[block_id]
        for t in reversed(self.t_blocks):
            if t.block_id == block_id:
                return t
        raise KeyError(f"block {block_id!r} is not in vector book {self.book_id}")

    def counts(self) -> dict[str, int]:
        return {"C": len(self.c_blocks()), "A": len(self.a_blocks()), "T": len(self.t_blocks)}


# --------------------------------------------------------------------------- #
# Results
# --------------------------------------------------------------------------- #
class Evidence(BaseModel):
    """근거 데이터 of one block."""

    block_id: str
    kind: BlockKind
    label: str
    book_id: str
    provenance: dict[str, Any]
    summary: dict[str, Any] = Field(default_factory=dict)
    records: list[dict[str, Any]] = Field(default_factory=list)  # lot snapshots or the CRM input
    related: list[dict[str, Any]] = Field(default_factory=list)  # representatives / owning cluster
    live: dict[str, Any] | None = None  # current lot status, when requested


class BlockHit(BaseModel):
    block_id: str
    vehicle_id: str
    label: str
    price: float
    currency: str
    status: str
    similarity: float
    reasons: list[str] = Field(default_factory=list)


class BlockGroup(BaseModel):
    """유사도 블록 그룹: similar A blocks that share a C block."""

    cluster_block_id: str
    label: str
    centroid_similarity: float
    best_similarity: float
    mean_similarity: float
    size: int
    hits: list[BlockHit]


class ClusterCall(BaseModel):
    """CLUSTER 호출: one C block ranked against the T block."""

    block_id: str
    label: str
    similarity: float
    affinity_bonus: float = 0.0
    score: float
    size: int
    eligible: int  # members that are available and satisfy the inquiry's hard constraints
    price_min: float | None = None
    price_median: float | None = None
    price_max: float | None = None
    year_min: int | None = None
    year_max: int | None = None


class BookCallResult(BaseModel):
    book_id: str
    t_block_id: str
    mode_requested: CallMode
    mode_used: Literal["group", "cluster"]
    reason: str
    groups: list[BlockGroup] = Field(default_factory=list)
    clusters: list[ClusterCall] = Field(default_factory=list)
    stale: bool = False
    warnings: list[str] = Field(default_factory=list)
    created_at: datetime


# --------------------------------------------------------------------------- #
# Engine
# --------------------------------------------------------------------------- #
class VectorBookEngine:
    def __init__(self, config: AgentConfig | None = None) -> None:
        self.config = config or AgentConfig()

    # ===================================================== 주요 메서드 1
    def build(self, space: FeatureSpace, clusters: ClusterSet, vehicles_by_id: dict[str, Vehicle], *, now: datetime) -> VectorBook:
        """CLUSTER VECTORIZATION > AUTO AUCTION ANALYSIS: register clusters and lots as C/A blocks."""
        space_id = space.fingerprint()
        book_id = new_id("VB")
        clustered_at = ensure_aware(clusters.created_at)
        provenance = {
            "source": "AUTO AUCTION ANALYSIS",
            "book_id": book_id,
            "space_id": space_id,
            "clustered_at": clustered_at.isoformat() if clustered_at else None,
            "k": clusters.k,
            "quality": clusters.quality,
        }
        book = VectorBook(
            book_id=book_id,
            created_at=now,
            space=space.to_dict(),
            space_id=space_id,
            dim=space.dim,
            analysis={"k": clusters.k, "quality": clusters.quality, "n_items": clusters.n_items, "clustered_at": provenance["clustered_at"]},
        )
        a_blocks: list[Block] = []
        for c in clusters.clusters:
            cid = f"C-{c.cluster_id:02d}"
            centroid = l2_normalize(np.asarray(c.centroid, dtype=float))
            members: list[tuple[float, Block]] = []
            for vid in c.member_ids:
                v = vehicles_by_id.get(vid)
                if v is None:
                    continue
                vec = space.transform_vehicle(v)
                sim = float(cosine_similarity(vec, centroid[None, :])[0])
                members.append(
                    (
                        sim,
                        Block(
                            block_id=f"A-{vid}",
                            kind="A",
                            label=v.label(),
                            vector=vec.tolist(),
                            cluster_block_id=cid,
                            evidence={"type": "lot", "vehicle": v.model_dump(mode="json"), "centroid_similarity": sim, "provenance": provenance},
                            created_at=now,
                        ),
                    )
                )
            members.sort(key=lambda t: -t[0])
            reps = [
                {"block_id": b.block_id, "vehicle_id": b.block_id[2:], "label": b.label, "similarity": s}
                for s, b in members[: max(0, self.config.book_representatives)]
            ]
            book.blocks[cid] = Block(
                block_id=cid,
                kind="C",
                label=c.label,
                vector=centroid.tolist(),
                member_ids=[b.block_id for _, b in members],
                evidence={"type": "cluster", "cluster_id": c.cluster_id, "summary": dict(c.summary), "representatives": reps, "provenance": provenance},
                created_at=now,
            )
            a_blocks.extend(b for _, b in members)
        for b in a_blocks:
            book.blocks[b.block_id] = b
        return book

    def evidence(self, book: VectorBook, block_id: str, *, vehicles_by_id: dict[str, Vehicle] | None = None) -> Evidence:
        """벡터북 근거 데이터 호출. With ``vehicles_by_id`` each lot also reports its live status."""
        b = book.block(block_id)
        ev = b.evidence
        if b.kind == "C":
            records = [dict(book.blocks[m].evidence["vehicle"]) for m in b.member_ids if m in book.blocks]
            live = None
            if vehicles_by_id is not None:
                live = _live_counts(records, vehicles_by_id)
                for r in records:
                    cur = vehicles_by_id.get(r["vehicle_id"])
                    r["live_status"] = cur.status if cur is not None else "missing"
            return Evidence(
                block_id=b.block_id,
                kind="C",
                label=b.label,
                book_id=book.book_id,
                provenance=ev["provenance"],
                summary={"cluster_id": ev["cluster_id"], **ev["summary"]},
                records=records,
                related=list(ev["representatives"]),
                live=live,
            )
        if b.kind == "A":
            record = dict(ev["vehicle"])
            live = None
            if vehicles_by_id is not None:
                cur = vehicles_by_id.get(record["vehicle_id"])
                live = {"status": cur.status if cur is not None else "missing", "price": cur.price if cur is not None else None}
                record["live_status"] = live["status"]
            owner = book.blocks.get(b.cluster_block_id or "")
            return Evidence(
                block_id=b.block_id,
                kind="A",
                label=b.label,
                book_id=book.book_id,
                provenance=ev["provenance"],
                summary={"cluster_block_id": b.cluster_block_id, "centroid_similarity": ev["centroid_similarity"]},
                records=[record],
                related=[{"block_id": owner.block_id, "label": owner.label}] if owner else [],
                live=live,
            )
        records = [ev["inquiry"]] if ev.get("inquiry") else ([ev["record"]] if ev.get("record") else [])
        return Evidence(
            block_id=b.block_id,
            kind="T",
            label=b.label,
            book_id=book.book_id,
            provenance=ev["provenance"],
            summary={k: ev.get(k) for k in ("source", "customer_id", "text", "profile_used", "profile_blend", "customer_cluster_id", "segment_label", "notes")},
            records=records,
        )

    # ===================================================== 주요 메서드 2
    def to_t_block(
        self,
        book: VectorBook,
        *,
        source: TSource,
        customer_id: str,
        inquiry: Inquiry | None = None,
        text: str | None = None,
        record: dict[str, Any] | None = None,
        profile: CustomerProfile | None = None,
        current_space: FeatureSpace | None = None,
        now: datetime,
    ) -> Block:
        """CRM 입력 데이터 > 벡터북 T블록 변환 (in the book's own vector space)."""
        space = book.feature_space()
        notes: list[str] = []
        prof = self._profile_in_book_space(book, profile, current_space, notes)
        if inquiry is not None:
            vec = TargetingEngine(space, self.config).build_query(inquiry, prof)
        elif prof is not None:
            vec = l2_normalize(np.asarray(prof.vector, dtype=float))
        else:
            raise ValueError("CRM input has nothing to vectorize: no inquiry and no customer profile")
        if not np.any(vec):
            raise ValueError("T block would be a zero vector: the inquiry has no usable fields and the customer has no profile")
        tid = new_id("T")
        evidence = {
            "type": "crm_input",
            "source": source,
            "customer_id": customer_id,
            "inquiry": inquiry.model_dump(mode="json") if inquiry is not None else None,
            "text": text,
            "record": record,
            "profile_used": prof is not None,
            "profile_blend": self.config.profile_blend if (prof is not None and inquiry is not None) else (1.0 if prof is not None else 0.0),
            "customer_cluster_id": profile.cluster_id if profile is not None else None,
            "segment_label": profile.segment_label if profile is not None else None,
            "notes": notes,
            "provenance": {"source": "CRM", "book_id": book.book_id, "space_id": book.space_id, "converted_at": ensure_aware(now).isoformat()},
        }
        return Block(block_id=tid, kind="T", label=_t_label(source, customer_id, inquiry), vector=vec.tolist(), evidence=evidence, created_at=now)

    def _profile_in_book_space(
        self, book: VectorBook, profile: CustomerProfile | None, current_space: FeatureSpace | None, notes: list[str]
    ) -> CustomerProfile | None:
        if profile is None or not profile.has_history:
            return None
        vec = np.asarray(profile.vector, dtype=float)
        if vec.size != book.dim or not np.any(vec):
            notes.append("profile vector does not fit the book's space; profile not blended")
            return None
        if current_space is not None:
            space = book.feature_space()
            if current_space.layout() != space.layout() or current_space.vocab != space.vocab:
                notes.append("live feature layout differs from the book; profile not blended - rebuild the book")
                return None
            vec = space.reweight(vec, current_space.weights)  # live weights -> the book's weights
        return profile.model_copy(update={"vector": vec.tolist()})

    def call(
        self,
        book: VectorBook,
        t: Block,
        *,
        mode: CallMode = "auto",
        top: int = 3,
        vehicles_by_id: dict[str, Vehicle] | None = None,
        affinity_adjust: dict[str, float] | None = None,
        customer_cluster_id: int | None = None,
        now: datetime,
    ) -> BookCallResult:
        """AUTO AUCTION ANALYSIS 유사도 블록 그룹 또는 CLUSTER 호출."""
        if t.kind != "T":
            raise ValueError(f"{t.block_id} is a {t.kind} block; call() takes a T block")
        cfg = self.config
        inquiry = Inquiry.model_validate(t.evidence["inquiry"]) if t.evidence.get("inquiry") else None
        tvec = np.asarray(t.vector, dtype=float)
        base = {"book_id": book.book_id, "t_block_id": t.block_id, "mode_requested": mode, "created_at": now}
        if mode == "cluster":
            clusters = self._cluster_call(book, tvec, inquiry, top, vehicles_by_id, affinity_adjust, customer_cluster_id)
            return BookCallResult(**base, mode_used="cluster", reason="cluster call requested: C blocks ranked by centroid similarity", clusters=clusters)
        groups, n_hits = self._group_call(book, tvec, inquiry, top, vehicles_by_id)
        if mode == "group":
            reason = (
                f"{n_hits} lot block(s) with similarity ≥ {cfg.book_group_min_similarity:.2f} grouped under {len(groups)} cluster block(s)"
                if groups
                else f"no available lot block reached similarity {cfg.book_group_min_similarity:.2f} while meeting the inquiry's constraints"
            )
            return BookCallResult(**base, mode_used="group", reason=reason, groups=groups)
        if groups and groups[0].size >= cfg.book_group_min_blocks:
            reason = f"similarity block group is strong: top group {groups[0].cluster_block_id} has {groups[0].size} lot block(s) (≥ {cfg.book_group_min_blocks})"
            return BookCallResult(**base, mode_used="group", reason=reason, groups=groups)
        clusters = self._cluster_call(book, tvec, inquiry, top, vehicles_by_id, affinity_adjust, customer_cluster_id)
        weak = f"top group has {groups[0].size} lot block(s)" if groups else "no lot block passed the similarity threshold and constraints"
        reason = f"similarity block group too weak ({weak}, need ≥ {cfg.book_group_min_blocks}); fell back to cluster call"
        return BookCallResult(**base, mode_used="cluster", reason=reason, clusters=clusters)

    # ------------------------------------------------------------- internals
    def _eligible(self, block: Block, inquiry: Inquiry | None, vehicles_by_id: dict[str, Vehicle] | None, space: FeatureSpace) -> tuple[Vehicle, list[str]] | None:
        snap = Vehicle.model_validate(block.evidence["vehicle"])
        v = vehicles_by_id.get(snap.vehicle_id, snap) if vehicles_by_id is not None else snap
        if v.status != "available":
            return None
        reasons = check_constraints(inquiry, v, self.config, space) if inquiry is not None else []
        if reasons is None:
            return None
        return v, reasons

    def _group_call(
        self, book: VectorBook, tvec: np.ndarray, inquiry: Inquiry | None, top: int, vehicles_by_id: dict[str, Vehicle] | None
    ) -> tuple[list[BlockGroup], int]:
        cfg = self.config
        space = book.feature_space()
        a_blocks = book.a_blocks()
        if not a_blocks:
            return [], 0
        sims = cosine_similarity(tvec, np.asarray([b.vector for b in a_blocks], dtype=float))
        cands: list[tuple[float, Block, Vehicle, list[str]]] = []
        for b, s in zip(a_blocks, sims):
            if s < cfg.book_group_min_similarity:
                continue
            ok = self._eligible(b, inquiry, vehicles_by_id, space)
            if ok is not None:
                cands.append((float(s), b, ok[0], ok[1]))
        cands.sort(key=lambda c: -c[0])
        cands = cands[: max(1, cfg.book_group_max_blocks)]
        by_cluster: dict[str, list[BlockHit]] = {}
        for s, b, v, reasons in cands:
            by_cluster.setdefault(b.cluster_block_id or "", []).append(
                BlockHit(block_id=b.block_id, vehicle_id=v.vehicle_id, label=v.label(), price=v.price, currency=v.currency, status=v.status, similarity=s, reasons=reasons)
            )
        groups: list[BlockGroup] = []
        for cid, hits in by_cluster.items():
            cb = book.blocks.get(cid)
            csim = float(cosine_similarity(tvec, np.asarray(cb.vector)[None, :])[0]) if cb is not None else 0.0
            sims_g = [h.similarity for h in hits]
            groups.append(
                BlockGroup(
                    cluster_block_id=cid,
                    label=cb.label if cb is not None else "unclustered",
                    centroid_similarity=csim,
                    best_similarity=max(sims_g),
                    mean_similarity=float(np.mean(sims_g)),
                    size=len(hits),
                    hits=hits,
                )
            )
        groups.sort(key=lambda g: (-g.best_similarity, -g.mean_similarity))
        return groups[: max(1, top)], len(cands)

    def _cluster_call(
        self,
        book: VectorBook,
        tvec: np.ndarray,
        inquiry: Inquiry | None,
        top: int,
        vehicles_by_id: dict[str, Vehicle] | None,
        affinity_adjust: dict[str, float] | None,
        customer_cluster_id: int | None,
    ) -> list[ClusterCall]:
        cfg = self.config
        space = book.feature_space()
        c_blocks = book.c_blocks()
        if not c_blocks:
            return []
        sims = cosine_similarity(tvec, np.asarray([b.vector for b in c_blocks], dtype=float))
        out: list[ClusterCall] = []
        for b, s in zip(c_blocks, sims):
            bonus = 0.0
            if affinity_adjust and customer_cluster_id is not None:
                bonus = cfg.affinity_lambda * float(affinity_adjust.get(affinity_key(customer_cluster_id, b.evidence["cluster_id"]), 0.0))
            eligible = sum(1 for m in b.member_ids if m in book.blocks and self._eligible(book.blocks[m], inquiry, vehicles_by_id, space) is not None)
            summ = b.evidence.get("summary", {})
            out.append(
                ClusterCall(
                    block_id=b.block_id,
                    label=b.label,
                    similarity=float(s),
                    affinity_bonus=bonus,
                    score=float(s) + bonus,
                    size=len(b.member_ids),
                    eligible=eligible,
                    price_min=summ.get("price_min"),
                    price_median=summ.get("price_median"),
                    price_max=summ.get("price_max"),
                    year_min=summ.get("year_min"),
                    year_max=summ.get("year_max"),
                )
            )
        out.sort(key=lambda c: -c.score)
        return out[: max(1, top)]


# --------------------------------------------------------------------------- #
# Staleness
# --------------------------------------------------------------------------- #
def same_clustering(book: VectorBook, vehicle_clusters: ClusterSet | None) -> bool:
    """True when the book was built from this exact auction analysis run (cluster ids line up)."""
    if vehicle_clusters is None:
        return False
    live = ensure_aware(vehicle_clusters.created_at)
    return (live.isoformat() if live else None) == book.analysis.get("clustered_at")


def staleness(book: VectorBook, *, current_space: FeatureSpace | None, vehicle_clusters: ClusterSet | None, vehicles: list[Vehicle]) -> list[str]:
    """Reasons the book no longer mirrors the agent's live state (empty list = fresh)."""
    reasons: list[str] = []
    if current_space is not None and current_space.fingerprint() != book.space_id:
        reasons.append("embedding space changed since the book was built (feedback re-weighted the features)")
    if vehicle_clusters is None:
        reasons.append("no live auction analysis")
    elif not same_clustering(book, vehicle_clusters):
        reasons.append("auction analysis was re-run since the book was built")
    missing = [v.vehicle_id for v in vehicles if v.status == "available" and f"A-{v.vehicle_id}" not in book.blocks]
    if missing:
        reasons.append(f"{len(missing)} available lot(s) are not in the book")
    return reasons


def _live_counts(records: list[dict[str, Any]], vehicles_by_id: dict[str, Vehicle]) -> dict[str, Any]:
    counts: dict[str, int] = {}
    for r in records:
        cur = vehicles_by_id.get(r["vehicle_id"])
        status = cur.status if cur is not None else "missing"
        counts[status] = counts.get(status, 0) + 1
    return {"status_counts": counts, "available": counts.get("available", 0), "members": len(records)}


def _t_label(source: str, customer_id: str, q: Inquiry | None) -> str:
    if q is None:
        return f"profile of {customer_id}"
    parts = [*q.makes, *q.models, *q.body_types, *q.fuels]
    if q.year_min or q.year_max:
        parts.append(f"{q.year_min or ''}-{q.year_max or ''}")
    if q.budget_max is not None:
        parts.append(f"≤{fmt_money(q.budget_max, q.currency)}")
    desc = " ".join(str(p) for p in parts) or "open request"
    return f"{source} {customer_id}: {desc}"


__all__ = [
    "Block",
    "BlockGroup",
    "BlockHit",
    "BookCallResult",
    "ClusterCall",
    "Evidence",
    "VectorBook",
    "VectorBookEngine",
    "same_clustering",
    "staleness",
]
