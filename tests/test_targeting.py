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
# Offer price (PRD D4 / Q5 / Q14 / Q15): applied price × offer markup; budgets match the offer price
# --------------------------------------------------------------------------- #
def test_offer_price_by_auction_result():
    import pytest
    from pydantic import ValidationError

    from crm_agent.targeting import applied_price, offer_price
    from tests.conftest import make_vehicle

    cfg = AgentConfig()
    # 경매 전: 예측 낙찰가 × 1.25
    assert offer_price(make_vehicle(price=20_000_000), cfg) == 25_000_000
    # 자사 낙찰: 낙찰가 × 1.25, rounded up to 10,000 KRW so the markup never drops below 25%
    won = make_vehicle(price=17_000_000, hammer_price=18_370_000, auction_result="won")
    assert applied_price(won) == 18_370_000 and offer_price(won, cfg) == 22_970_000
    assert offer_price(make_vehicle(auction_result="won"), cfg) is None  # hammer price missing
    # 유찰: 희망가 × 1.25
    assert offer_price(make_vehicle(price=17_000_000, reserve_price=16_000_000, auction_result="passed"), cfg) == 20_000_000
    assert offer_price(make_vehicle(auction_result="passed"), cfg) is None  # no asking price
    # 타인 낙찰: never offered, whatever its hammer price
    assert offer_price(make_vehicle(hammer_price=18_000_000, auction_result="sold_other"), cfg) is None
    # 자사 매입 (bought outside an auction): 매입가 × 1.25 / 판매 완료: never offered (Q16)
    assert offer_price(make_vehicle(price=19_000_000, transaction_price=17_600_000, auction_result="purchased"), cfg) == 22_000_000
    assert offer_price(make_vehicle(auction_result="purchased"), cfg) is None
    assert offer_price(make_vehicle(price=19_000_000, transaction_price=21_000_000, auction_result="sold"), cfg) is None
    assert offer_price(make_vehicle(price=10_001, currency="USD"), cfg) == 12_502
    assert offer_price(make_vehicle(price=20_000_000), AgentConfig(offer_markup=1.3)) == 26_000_000
    for bad in (0.9, 3.5):
        with pytest.raises(ValidationError):
            AgentConfig(offer_markup=bad)


def test_message_shows_only_offer_prices():
    from crm_agent.models import ScoredVehicle
    from crm_agent.targeting import render_message
    from tests.conftest import make_customer, make_vehicle

    won = make_vehicle("V1", price=15_800_000, start_price=14_000_000, hammer_price=16_000_000, auction_result="won")
    upcoming = make_vehicle("V2", price=17_300_000, start_price=15_000_000)
    passed = make_vehicle("V3", price=16_400_000, start_price=13_000_000, reserve_price=15_000_000, auction_result="passed")
    lots = (won, upcoming, passed)
    picks = [ScoredVehicle(vehicle_id=v.vehicle_id, cluster_id=None, label=v.label(), price=v.price, similarity=0.9, score=0.9) for v in lots]
    by_id = {v.vehicle_id: v for v in lots}
    q = make_inquiry("QP1", "C1")

    _, body = render_message(q, make_customer("C1", language="en"), picks, by_id, AgentConfig())
    assert "price ₩2,000만" in body  # 16,000,000 × 1.25 (won)
    assert "price ₩2,163만" in body  # 17,300,000 × 1.25 = 21,625,000 -> 21,630,000 (upcoming)
    assert "price ₩1,875만" in body  # 15,000,000 × 1.25 (passed)
    for hidden in ("₩1,580만", "₩1,400만", "₩1,600만", "₩1,730만", "₩1,640만", "₩1,300만", "₩1,500만"):
        assert hidden not in body  # working, start, hammer, estimate and asking prices

    _, body_ko = render_message(q, make_customer("C1", language="ko"), picks, by_id, AgentConfig())
    assert "가격 ₩2,000만" in body_ko and "가격 ₩1,875만" in body_ko and "₩1,600만" not in body_ko


def test_budget_is_matched_against_the_offer_price(agent):
    from crm_agent.targeting import check_constraints
    from tests.conftest import make_vehicle

    space, cfg = agent._ensure_space(), agent.config
    q = make_inquiry("QB1", "C1", budget_max=25_000_000)  # tolerance 10% -> offer price up to 27,500,000
    assert check_constraints(q, make_vehicle(price=20_000_000), cfg, space) is not None  # offer 25,000,000
    assert check_constraints(q, make_vehicle(price=24_000_000), cfg, space) is None  # offer 30,000,000
    assert check_constraints(q, make_vehicle(price=15_000_000, hammer_price=15_000_000, auction_result="sold_other"), cfg, space) is None
    assert check_constraints(make_inquiry("QB2", "C1"), make_vehicle(auction_result="passed"), cfg, space) is None
    reasons = check_constraints(q, make_vehicle(price=20_000_000), cfg, space)
    assert any("offer price ₩2,500만 within budget" in r for r in reasons)


def test_lots_won_by_others_are_never_offered(agent):
    _ready(agent)
    q = make_inquiry("QP3", "C001", body_types=["suv"])
    first = agent.target(q, dispatch=False).vehicles
    assert first
    taken = agent.vehicles_by_id[first[0].vehicle_id]
    taken.auction_result = "sold_other"
    taken.hammer_price = taken.price
    again = agent.target(make_inquiry("QP4", "C001", body_types=["suv"]), dispatch=False)
    assert taken.vehicle_id not in [sv.vehicle_id for sv in again.vehicles]
    engine = TargetingEngine(agent._ensure_space(), agent.config)
    relaxed = engine.search_relaxed(np.asarray(again.query_vector), agent.vehicles, again.cluster_hits, limit=50)
    assert taken.vehicle_id not in [sv.vehicle_id for sv in relaxed]


def test_dispatched_message_carries_offer_prices_only(agent):
    from crm_agent.targeting import offer_price
    from crm_agent.utils import fmt_money

    _ready(agent)
    q = make_inquiry("QP2", "C001", body_types=["suv"], budget_max=30_000_000)
    r = agent.target(q)
    assert r.dispatch is not None
    lines = [line for line in r.dispatch.message.splitlines() if line[:1].isdigit()]
    assert len(lines) == len(r.dispatch.vehicle_ids)
    for line, vid in zip(lines, r.dispatch.vehicle_ids):
        v = agent.vehicles_by_id[vid]
        offer = offer_price(v, agent.config)
        assert offer is not None and offer <= 30_000_000 * (1 + agent.config.budget_tolerance)
        assert f"price {fmt_money(offer, v.currency)}" in line
        assert fmt_money(v.price, v.currency) not in line  # the estimate itself is never shown
    assert [sv.offer_price for sv in r.vehicles] == [offer_price(agent.vehicles_by_id[sv.vehicle_id], agent.config) for sv in r.vehicles]
