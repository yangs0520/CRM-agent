import numpy as np

from crm_agent.models import AgentConfig, Customer
from crm_agent.targeting import TargetingEngine
from tests.conftest import make_inquiry


def _ready(agent):
    agent.profile()
    agent.analyze_auction()
    agent.match()
    return agent


def test_hard_constraints_respected(agent):
    _ready(agent)
    q = make_inquiry("QT1", "C001", makes=["kia"], body_types=["suv"], fuels=["diesel"], year_min=2018, mileage_max=100_000, budget_max=25_000_000)
    r = agent.target(q, dispatch=False)
    cfg = agent.config
    assert r.vehicles and not r.relaxed
    by_id = agent.vehicles_by_id
    for sv in r.vehicles:
        v = by_id[sv.vehicle_id]
        assert v.make == "kia" and v.body_type == "suv" and v.fuel == "diesel"
        assert v.year >= 2018 - cfg.year_tolerance
        assert v.mileage_km <= 100_000 * (1 + cfg.mileage_tolerance)
        assert v.price <= 25_000_000 * (1 + cfg.budget_tolerance)
        assert v.status == "available"
    scores = [sv.score for sv in r.vehicles]
    assert scores == sorted(scores, reverse=True)
    assert r.customer_cluster_id == agent.state.profiles["C001"].cluster_id


def test_usd_budget_is_converted(agent):
    _ready(agent)
    q = make_inquiry("QT2", "C006", budget_max=10_000, currency="USD", body_types=["sedan"])
    r = agent.target(q, dispatch=False)
    assert r.vehicles and not r.relaxed
    limit = 10_000 * agent.config.fx_rates["USD"] * (1 + agent.config.budget_tolerance)
    assert all(sv.price <= limit for sv in r.vehicles)


def test_dry_run_creates_no_dispatch(agent):
    _ready(agent)
    q = make_inquiry("QT9", "C001", body_types=["suv"])
    r = agent.target(q, dispatch=False)
    assert r.vehicles and r.dispatch is None
    assert agent.state.dispatches == [] and agent.ws.read_outbox() == []


def test_relaxed_fallback_when_nothing_matches(agent):
    _ready(agent)
    q = make_inquiry("QT3", "C001", budget_max=1.0, year_min=2035)
    r = agent.target(q, dispatch=True)
    assert r.relaxed and 1 <= len(r.vehicles) <= 3
    assert r.dispatch is None  # relaxed picks are not sent by default
    assert all("relaxed" in sv.reasons[0] for sv in r.vehicles)


def test_dispatch_goes_to_customer_cluster(agent):
    _ready(agent)
    pending = [q for q in agent.inquiries if q.status == "new" and q.customer_id == "C002"][0]
    r = agent.target(pending)
    assert r.dispatch is not None
    d = r.dispatch
    assert d.recipient_ids[0] == "C002" and d.inquiry_id == pending.inquiry_id
    cluster = agent.state.customer_clusters.get(r.customer_cluster_id)
    assert set(d.recipient_ids) <= set(cluster.member_ids) | {"C002"}
    assert len(d.recipient_ids) <= agent.config.max_broadcast_recipients
    assert d.vehicle_ids == [sv.vehicle_id for sv in r.vehicles]
    assert r.vehicles[0].label.split()[-1] in d.message.lower()
    # outbox received the transmission with resolved recipients
    lines = agent.ws.read_outbox()
    assert len(lines) == 1 and lines[0]["dispatch_id"] == d.dispatch_id
    assert [x["customer_id"] for x in lines[0]["recipients"]] == d.recipient_ids
    assert pending.status == "processed"
    assert agent.state.dispatches[-1].dispatch_id == d.dispatch_id


def test_korean_customer_gets_korean_message(agent):
    _ready(agent)
    q = make_inquiry("QT4", "C020", body_types=["suv"], fuels=["diesel"], budget_max=30_000_000)
    r = agent.target(q)
    assert r.dispatch is not None and "안내" in r.dispatch.subject and "감사합니다" in r.dispatch.message


def test_no_broadcast_option(sample_ws):
    from crm_agent.agent import CRMAgent
    from tests.conftest import fixed_now

    agent = CRMAgent(sample_ws, config=AgentConfig(broadcast_to_cluster=False), now_fn=fixed_now)
    _ready(agent)
    q = make_inquiry("QT5", "C001", body_types=["suv"])
    r = agent.target(q)
    assert r.dispatch is not None and r.dispatch.recipient_ids == ["C001"]


def test_query_blends_profile(agent):
    _ready(agent)
    eng = TargetingEngine(agent.space, agent.config)
    q = make_inquiry("QT6", "C001", body_types=["suv"])
    raw = agent.space.transform_inquiry(q)
    blended = eng.build_query(q, agent.state.profiles["C001"])
    assert not np.allclose(raw / np.linalg.norm(raw), blended / np.linalg.norm(blended))
    cold = eng.build_query(q, agent.state.profiles["C022"])
    assert np.allclose(cold, raw)
    # an empty inquiry from a profiled customer falls back to the profile itself
    empty = eng.build_query(make_inquiry("QT7", "C001"), agent.state.profiles["C001"])
    assert np.linalg.norm(empty) > 0


def test_unknown_customer_cold_start(agent):
    _ready(agent)
    agent.add_customers([Customer(customer_id="CX", name="Brand New", country="NG")])
    q = make_inquiry("QT8", "CX", body_types=["truck"], fuels=["diesel"], budget_max=12_000_000)
    r = agent.target(q)
    assert r.vehicles and r.customer_cluster_id is not None  # nearest customer cluster by query
    assert r.dispatch is not None and r.dispatch.recipient_ids[0] == "CX"
