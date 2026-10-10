import json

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


# --------------------------------------------------------------------------- #
# Customer-facing price (PRD Q5): hammer price × 1.25, start / hammer prices never sent
# --------------------------------------------------------------------------- #
def test_customer_price_is_hammer_times_markup_rounded_up():
    from crm_agent.targeting import customer_price
    from tests.conftest import make_vehicle

    cfg = AgentConfig()
    assert customer_price(make_vehicle(hammer_price=20_000_000), cfg) == 25_000_000
    # 18,370,000 × 1.25 = 22,962,500 -> rounded up to the next 10,000 KRW so the margin never drops below 25%
    assert customer_price(make_vehicle(hammer_price=18_370_000), cfg) == 22_970_000
    assert customer_price(make_vehicle(hammer_price=10_001, currency="USD"), cfg) == 12_502
    assert customer_price(make_vehicle(price=15_800_000, start_price=14_000_000), cfg) is None
    assert customer_price(make_vehicle(hammer_price=20_000_000), AgentConfig(customer_price_markup=1.3)) == 26_000_000


def test_message_shows_only_marked_up_hammer_price():
    from crm_agent.targeting import render_message
    from crm_agent.models import ScoredVehicle
    from tests.conftest import make_customer, make_vehicle

    sold = make_vehicle("V1", price=15_800_000, start_price=14_000_000, hammer_price=16_000_000)
    upcoming = make_vehicle("V2", price=17_300_000, start_price=15_000_000)
    picks = [ScoredVehicle(vehicle_id=v.vehicle_id, cluster_id=None, label=v.label(), price=v.price, similarity=0.9, score=0.9) for v in (sold, upcoming)]
    by_id = {v.vehicle_id: v for v in (sold, upcoming)}
    q = make_inquiry("QP1", "C1")

    _, body = render_message(q, make_customer("C1", language="en"), picks, by_id, AgentConfig())
    assert "price ₩2,000만" in body  # 16,000,000 × 1.25
    assert "price after the auction" in body
    for hidden in ("₩1,580만", "₩1,400만", "₩1,600만", "₩1,730만", "₩1,500만"):  # working, start and hammer prices
        assert hidden not in body

    _, body_ko = render_message(q, make_customer("C1", language="ko"), picks, by_id, AgentConfig())
    assert "가격 ₩2,000만" in body_ko and "가격 낙찰 후 안내" in body_ko and "₩1,600만" not in body_ko


def test_dispatched_message_never_carries_internal_prices(agent):
    _ready(agent)
    q = make_inquiry("QP2", "C001", body_types=["suv"], budget_max=30_000_000)
    r = agent.target(q)
    assert r.dispatch is not None
    # the sample lots are upcoming (no hammer price yet), so no amount may appear at all
    assert all(agent.vehicles_by_id[vid].hammer_price is None for vid in r.dispatch.vehicle_ids)
    assert "₩" not in r.dispatch.message and "price after the auction" in r.dispatch.message
    outbox = agent.ws.read_outbox()[-1]
    assert "₩" not in json.dumps(outbox, ensure_ascii=False)
