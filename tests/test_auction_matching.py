from crm_agent.auction import AuctionAnalyzer
from crm_agent.matching import MatchingEngine, affinity_key
from crm_agent.models import AgentConfig
from crm_agent.profiling import ProfilingEngine
from tests.conftest import NOW, make_vehicle


def test_auction_analysis_assigns_clusters(space, sample):
    an = AuctionAnalyzer(space, AgentConfig())
    cs = an.analyze(sample["vehicles"], now=NOW)
    sellable = [v for v in sample["vehicles"] if v.status in ("available", "reserved")]
    assert cs.kind == "vehicle" and cs.n_items == len(sellable) and 2 <= cs.k <= 8
    assert all(v.cluster_id is not None for v in sellable)
    assert all(v.cluster_id is None for v in sample["vehicles"] if v.status == "sold")
    total = sum(c.size for c in cs.clusters)
    assert total == len(sellable)
    for c in cs.clusters:
        assert c.summary["price_median"] > 0 and c.summary["top_models"]
    summary = AuctionAnalyzer.market_summary(sample["vehicles"])
    assert summary["count"] == len(sellable) and "hyundai" in summary["by_make"]


def test_assign_new_vehicle(space, sample):
    an = AuctionAnalyzer(space, AgentConfig())
    cs = an.analyze(sample["vehicles"], now=NOW)
    new = make_vehicle("VNEW", make="kia", model="sorento", year=2020)
    out = an.assign_new([new], cs)
    assert len(out) == 1 and new.cluster_id is not None
    info = cs.get(new.cluster_id)
    assert "VNEW" in info.member_ids and info.summary["size"] == len(info.member_ids)
    assert "suv" in info.summary["top_body_types"] or "suv" in info.label


def test_matching_matrix(space, sample):
    cfg = AgentConfig()
    prof = ProfilingEngine(space, cfg)
    vehicles_by_id = {v.vehicle_id: v for v in sample["vehicles"]}
    profiles = prof.build_profiles(sample["customers"], sample["inquiries"], sample["purchases"], vehicles_by_id, sample["feedback"], now=NOW)
    cc = prof.cluster_profiles(profiles, now=NOW)
    vc = AuctionAnalyzer(space, cfg).analyze(sample["vehicles"], now=NOW)
    report = MatchingEngine(cfg).match(cc, vc, {}, now=NOW)
    assert len(report.matches) == cc.k * vc.k
    assert all(-1.0 <= m.base_similarity <= 1.0 for m in report.matches)
    assert set(report.top_vehicle_clusters) == {c.cluster_id for c in cc.clusters}
    for ccid, ranked in report.top_vehicle_clusters.items():
        scores = [report.score(ccid, v) for v in ranked]
        assert scores == sorted(scores, reverse=True)
    # the SUV dealer cluster's best vehicle cluster is an SUV cluster
    suv_cc = profiles["C001"].cluster_id
    best_vc = vc.get(report.top_vehicle_clusters[suv_cc][0])
    assert "suv" in best_vc.summary["top_body_types"]

    # learned adjustment changes the ranking
    worst = report.top_vehicle_clusters[suv_cc][-1]
    adjusted = MatchingEngine(cfg).match(cc, vc, {affinity_key(suv_cc, worst): 1.0}, now=NOW)
    assert adjusted.score(suv_cc, worst) > report.score(suv_cc, worst)
    assert adjusted.score(suv_cc, worst) == report.score(suv_cc, worst) + cfg.affinity_lambda


def test_rank_customer_clusters(space, sample):
    prof = ProfilingEngine(space)
    vehicles_by_id = {v.vehicle_id: v for v in sample["vehicles"]}
    profiles = prof.build_profiles(sample["customers"], sample["inquiries"], sample["purchases"], vehicles_by_id, now=NOW)
    cc = prof.cluster_profiles(profiles, now=NOW)
    ranked = MatchingEngine.rank_customer_clusters(space.transform_vehicle(make_vehicle()), cc)
    assert ranked[0][0] == profiles["C001"].cluster_id
    assert all(ranked[i][1] >= ranked[i + 1][1] for i in range(len(ranked) - 1))
