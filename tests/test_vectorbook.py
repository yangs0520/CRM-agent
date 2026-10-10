import json
from datetime import timedelta

import numpy as np
import pytest

from crm_agent.agent import CRMAgent
from crm_agent.cli import main
from crm_agent.models import AgentConfig
from crm_agent.targeting import TargetingEngine, check_constraints
from crm_agent.vectorbook import VectorBook
from tests.conftest import NOW, fixed_now, make_inquiry, make_vehicle

# budgets are matched against the offer price (estimate × 1.25), so 3200만원 covers estimates up to ~2560만원
SORENTO_TEXT = "Sorento or Santa Fe diesel 2018 or newer under 100,000 km, budget 3200만원, 3 units"


class Clock:
    def __init__(self, start):
        self.now = start

    def __call__(self):
        return self.now


def _ready(agent):
    agent.profile()
    agent.cluster_vectorize()
    return agent


# --------------------------------------------------------------------------- #
# 주요 메서드 1: CLUSTER VECTORIZATION > AUTO AUCTION ANALYSIS > 벡터북 근거 데이터 호출
# --------------------------------------------------------------------------- #
def test_cluster_vectorize_builds_c_and_a_blocks(agent):
    assert agent.state.vehicle_clusters is None
    book = agent.cluster_vectorize()  # runs the auction analysis when it is missing
    vc = agent.state.vehicle_clusters
    assert vc is not None and book.counts() == {"C": vc.k, "A": vc.n_items, "T": 0}
    assert book.space_id == agent.space.fingerprint() and book.dim == agent.space.dim
    assert agent.vectorbook_staleness() == []
    for c in vc.clusters:
        cb = book.blocks[f"C-{c.cluster_id:02d}"]
        assert np.allclose(cb.vector, c.centroid) and sorted(cb.member_ids) == sorted(f"A-{m}" for m in c.member_ids)
        sims = [book.blocks[m].evidence["centroid_similarity"] for m in cb.member_ids]
        assert sims == sorted(sims, reverse=True)  # members ordered closest-first
    for ab in book.a_blocks():
        v = agent.vehicles_by_id[ab.block_id[2:]]
        assert np.allclose(ab.vector, agent.space.transform_vehicle(v)) and ab.cluster_block_id == f"C-{v.cluster_id:02d}"
        assert ab.evidence["vehicle"]["vehicle_id"] == v.vehicle_id


def test_reanalyze_and_persistence(agent, sample_ws):
    _ready(agent)
    first = agent.vectorbook.book_id
    agent.cluster_vectorize(reanalyze=True, k=4)
    assert agent.vectorbook.book_id != first and agent.vectorbook.counts()["C"] == 4
    agent.save()
    reloaded = CRMAgent(sample_ws, now_fn=fixed_now).vectorbook
    assert isinstance(reloaded, VectorBook) and reloaded.book_id == agent.vectorbook.book_id
    assert reloaded.counts() == agent.vectorbook.counts()


def test_call_evidence_for_cluster_and_lot_blocks(agent):
    _ready(agent)
    book = agent.vectorbook
    cb = max(book.c_blocks(), key=lambda b: len(b.member_ids))
    ev = agent.call_evidence(cb.block_id)
    assert ev.kind == "C" and ev.book_id == book.book_id and ev.provenance["source"] == "AUTO AUCTION ANALYSIS"
    assert [r["vehicle_id"] for r in ev.records] == [m[2:] for m in cb.member_ids]
    assert ev.summary["size"] == len(cb.member_ids) and ev.summary["price_min"] <= ev.summary["price_median"] <= ev.summary["price_max"]
    assert len(ev.related) == min(3, len(cb.member_ids)) and ev.related[0]["block_id"] == cb.member_ids[0]
    assert ev.live == {"status_counts": {"available": len(cb.member_ids)}, "available": len(cb.member_ids), "members": len(cb.member_ids)}
    # a lot sells after the book was built: live evidence shows it, snapshot evidence keeps the record as built
    vid = cb.member_ids[0][2:]
    agent.feedback(customer_id="C001", vehicle_id=vid, outcome="purchased")
    live = agent.call_evidence(cb.block_id)
    assert live.live["status_counts"]["sold"] == 1 and live.records[0]["live_status"] == "sold"
    snap = agent.call_evidence(cb.block_id, live=False)
    assert snap.live is None and snap.records[0]["status"] == "available" and "live_status" not in snap.records[0]
    lot = agent.call_evidence(f"A-{vid}")
    assert lot.kind == "A" and lot.live["status"] == "sold" and lot.related == [{"block_id": cb.block_id, "label": cb.label}]
    assert lot.records[0]["vehicle_id"] == vid and lot.summary["cluster_block_id"] == cb.block_id


def test_call_evidence_errors(agent):
    with pytest.raises(RuntimeError):
        agent.call_evidence("C-00")
    _ready(agent)
    with pytest.raises(KeyError):
        agent.call_evidence("C-99")


# --------------------------------------------------------------------------- #
# 주요 메서드 2: CRM 입력 데이터 > 벡터북 T블록 변환 > 유사도 블록 그룹 또는 CLUSTER 호출
# --------------------------------------------------------------------------- #
def test_t_block_from_inquiry_matches_method3_query(agent):
    _ready(agent)
    q = next(q for q in agent.inquiries if q.status == "new" and q.customer_id == "C002")
    t = agent.to_t_block(inquiry_id=q.inquiry_id)
    expected = TargetingEngine(agent.space, agent.config).build_query(q, agent.state.profiles["C002"])
    assert t.kind == "T" and np.allclose(t.vector, expected)
    assert t.evidence["source"] == "inquiry" and t.evidence["profile_used"] and t.evidence["inquiry"]["inquiry_id"] == q.inquiry_id
    assert agent.vectorbook.t_blocks[-1].block_id == t.block_id
    ev = agent.call_evidence(t.block_id)
    assert ev.kind == "T" and ev.records[0]["inquiry_id"] == q.inquiry_id and ev.summary["customer_id"] == "C002"


def test_t_block_from_text_record_and_profile(agent):
    _ready(agent)
    n_inquiries = len(agent.inquiries)
    t = agent.to_t_block(text=SORENTO_TEXT, customer_id="C002")
    assert t.evidence["source"] == "text" and t.evidence["inquiry"]["models"] == ["sorento", "santa fe"]
    assert len(agent.inquiries) == n_inquiries  # CRM inquiries untouched unless register=True
    agent.to_t_block(text=SORENTO_TEXT, customer_id="C002", register=True)
    assert len(agent.inquiries) == n_inquiries + 1
    r = agent.to_t_block(record={"customer_id": "C011", "body_types": ["truck"], "budget_max": 9_000_000})
    assert r.evidence["source"] == "record" and r.evidence["inquiry"]["body_types"] == ["truck"]
    p = agent.to_t_block(customer_id="C010")
    profile = np.asarray(agent.state.profiles["C010"].vector)
    assert p.evidence["source"] == "profile" and p.evidence["inquiry"] is None
    assert np.allclose(p.vector, profile / np.linalg.norm(profile))
    with pytest.raises(ValueError):
        agent.to_t_block(customer_id="C022")  # cold-start customer, nothing to vectorize
    with pytest.raises(ValueError):
        agent.to_t_block(inquiry=make_inquiry("QE", "C022"))  # empty inquiry and no profile
    with pytest.raises(ValueError):
        agent.to_t_block(text="kia")  # free text without a customer
    with pytest.raises(ValueError):
        agent.to_t_block()


def test_group_call_threshold_constraints_and_live_status(agent):
    _ready(agent)
    cfg = agent.config
    res = agent.crm_call(mode="group", text=SORENTO_TEXT, customer_id="C002")
    assert res.mode_used == "group" and res.groups and not res.clusters
    t = agent.vectorbook.block(res.t_block_id)
    q = make_inquiry(**{k: v for k, v in t.evidence["inquiry"].items() if k not in ("created_at",)}, created_at=NOW)
    seen = []
    for g in res.groups:
        assert g.size == len(g.hits) and g.best_similarity == max(h.similarity for h in g.hits)
        for h in g.hits:
            assert h.similarity >= cfg.book_group_min_similarity and h.status == "available"
            assert agent.vectorbook.blocks[h.block_id].cluster_block_id == g.cluster_block_id
            assert check_constraints(q, agent.vehicles_by_id[h.vehicle_id], cfg, agent.space) is not None
            seen.append(h.vehicle_id)
    best = [(g.best_similarity, g.mean_similarity) for g in res.groups]
    assert best == sorted(best, reverse=True)
    # sell the best hit: the next call must not offer it again
    sold = res.groups[0].hits[0].vehicle_id
    agent.feedback(customer_id="C002", vehicle_id=sold, outcome="purchased")
    again = agent.crm_call(mode="group", text=SORENTO_TEXT, customer_id="C002")
    assert sold not in [h.vehicle_id for g in again.groups for h in g.hits]


def test_cluster_call_ranks_like_method3(agent):
    _ready(agent)
    q = next(q for q in agent.inquiries if q.status == "new" and q.customer_id == "C010")
    res = agent.crm_call(mode="cluster", inquiry_id=q.inquiry_id, top=3)
    assert res.mode_used == "cluster" and len(res.clusters) == 3 and not res.groups
    eng = TargetingEngine(agent.space, agent.config)
    hits = eng.search_clusters(eng.build_query(q, agent.state.profiles["C010"]), agent.state.vehicle_clusters)
    assert [c.block_id for c in res.clusters] == [f"C-{h.cluster_id:02d}" for h in hits]
    assert np.allclose([c.similarity for c in res.clusters], [h.similarity for h in hits])
    for c in res.clusters:
        assert 0 <= c.eligible <= c.size == len(agent.vectorbook.blocks[c.block_id].member_ids)


def test_auto_mode_picks_group_or_falls_back_to_cluster(sample_ws):
    agent = _ready(CRMAgent(sample_ws, now_fn=fixed_now))
    strong = agent.crm_call(text=SORENTO_TEXT, customer_id="C002")
    assert strong.mode_requested == "auto" and strong.mode_used == "group" and "strong" in strong.reason
    impossible = agent.crm_call(record={"customer_id": "C015", "makes": ["genesis"], "mileage_max": 1000})
    assert impossible.mode_used == "cluster" and "fell back" in impossible.reason and impossible.clusters
    assert all(c.eligible == 0 for c in impossible.clusters)
    strict = _ready(CRMAgent(sample_ws, config=AgentConfig(book_group_min_blocks=100), now_fn=fixed_now))
    res = strict.crm_call(text=SORENTO_TEXT, customer_id="C002")
    assert res.mode_used == "cluster" and "need ≥ 100" in res.reason


def test_learned_affinity_reaches_cluster_call(agent):
    _ready(agent)
    cc = agent.state.profiles["C010"].cluster_id
    target = agent.vectorbook.c_blocks()[0]
    agent.state.affinity_adjust[f"{cc}:{target.evidence['cluster_id']}"] = 1.0
    res = agent.crm_call(mode="cluster", customer_id="C010", top=len(agent.vectorbook.c_blocks()))
    hit = next(c for c in res.clusters if c.block_id == target.block_id)
    assert hit.affinity_bonus == pytest.approx(agent.config.affinity_lambda) and hit.score == pytest.approx(hit.similarity + hit.affinity_bonus)


def test_staleness_and_rebuild(sample_ws):
    clock = Clock(NOW)
    agent = _ready(CRMAgent(sample_ws, now_fn=clock))
    assert agent.vectorbook_staleness() == []
    v = next(v for v in agent.vehicles if v.status == "available")
    agent.feedback(customer_id="C001", vehicle_id=v.vehicle_id, outcome="purchased")  # re-weights the live space
    agent.add_vehicles([make_vehicle("VNEW", make="kia", model="sorento", year=2021)])
    reasons = agent.vectorbook_staleness()
    assert any("embedding space changed" in r for r in reasons) and any("1 available lot" in r for r in reasons)
    res = agent.crm_call(text=SORENTO_TEXT, customer_id="C002")
    assert res.stale and set(reasons) <= set(res.warnings)
    assert res.groups or res.clusters  # a stale book still answers in its own consistent space
    old = agent.vectorbook.book_id
    fresh = agent.crm_call(text=SORENTO_TEXT, customer_id="C002", rebuild_if_stale=True)
    assert agent.vectorbook.book_id != old and not fresh.stale and "A-VNEW" in agent.vectorbook.blocks
    clock.now = NOW + timedelta(hours=1)
    agent.analyze_auction()
    assert any("re-run" in r for r in agent.vectorbook_staleness())
    summary = agent.run_cycle(dispatch=False, save=False)
    assert summary["vectorbook_rebuilt"] and agent.vectorbook_staleness() == []


def test_profile_blend_after_weight_change(agent):
    _ready(agent)
    v = next(v for v in agent.vehicles if v.status == "available" and v.body_type == "van")
    agent.feedback(customer_id="C010", vehicle_id=v.vehicle_id, outcome="replied")
    assert agent.space.fingerprint() != agent.vectorbook.space_id
    t = agent.to_t_block(customer_id="C010")
    assert t.evidence["notes"] == [] and len(t.vector) == agent.vectorbook.dim
    book_space = agent.vectorbook.feature_space()
    expected = book_space.reweight(np.asarray(agent.state.profiles["C010"].vector), agent.space.weights)
    assert np.allclose(t.vector, expected / np.linalg.norm(expected))


def test_learned_affinity_ignored_after_reanalysis(sample_ws):
    clock = Clock(NOW)
    agent = _ready(CRMAgent(sample_ws, now_fn=clock))
    cc = agent.state.profiles["C010"].cluster_id
    for c in agent.vectorbook.c_blocks():
        agent.state.affinity_adjust[f"{cc}:{c.evidence['cluster_id']}"] = 1.0
    clock.now = NOW + timedelta(hours=1)
    agent.analyze_auction()  # cluster ids renumbered -> book ids no longer line up with the affinity keys
    res = agent.crm_call(mode="cluster", customer_id="C010")
    assert all(c.affinity_bonus == 0.0 for c in res.clusters) and res.stale


def test_workspace_reset_drops_the_book(agent, sample_ws):
    _ready(agent)
    agent.save()
    assert (sample_ws / "vectorbook.json").exists()
    from crm_agent.sample_data import write_sample

    write_sample(sample_ws)
    assert not (sample_ws / "vectorbook.json").exists()
    assert CRMAgent(sample_ws, now_fn=fixed_now).vectorbook is None


def test_t_blocks_are_capped(sample_ws):
    agent = _ready(CRMAgent(sample_ws, config=AgentConfig(book_max_t_blocks=3), now_fn=fixed_now))
    ids = [agent.to_t_block(customer_id="C001").block_id for _ in range(5)]
    assert [t.block_id for t in agent.vectorbook.t_blocks] == ids[-3:]
    assert len({*ids}) == 5


def test_book_cli(tmp_path, capsys):
    ws = tmp_path / "bws"
    assert main(["-w", str(ws), "init", "--sample"]) == 0
    assert main(["-w", str(ws), "book", "evidence", "C-00"]) == 2  # no book yet
    assert main(["-w", str(ws), "profile"]) == 0
    capsys.readouterr()
    assert main(["-w", str(ws), "book", "build"]) == 0
    assert "[주요 메서드 1]" in capsys.readouterr().out
    assert main(["-w", str(ws), "--json", "book", "status"]) == 0
    status = json.loads(capsys.readouterr().out)
    assert status["stale"] == [] and status["blocks"]["C"] >= 2
    assert main(["-w", str(ws), "book", "evidence", "C-00"]) == 0
    assert "[근거 데이터] C-00" in capsys.readouterr().out
    assert main(["-w", str(ws), "--json", "book", "call", "--customer", "C002", "--text", SORENTO_TEXT]) == 0
    result = json.loads(capsys.readouterr().out)
    assert result["mode_used"] in ("group", "cluster") and result["t_block_id"].startswith("T-")
    assert main(["-w", str(ws), "book", "call", "--record", '{"customer_id": "C011", "body_types": ["truck"]}', "--mode", "cluster"]) == 0
    assert "CLUSTER (cluster requested)" in capsys.readouterr().out
    assert main(["-w", str(ws), "--json", "book", "blocks", "--kind", "T"]) == 0
    assert len(json.loads(capsys.readouterr().out)) == 2
    assert main(["-w", str(ws), "book", "evidence", result["t_block_id"]]) == 0
    assert "source text" in capsys.readouterr().out
    assert main(["-w", str(ws), "book", "call"]) == 2
    assert main(["-w", str(ws), "book", "call", "--customer", "C022"]) == 2  # cold-start profile: nothing to vectorize
