from datetime import timedelta

import numpy as np

from crm_agent.models import AgentConfig, Purchase
from crm_agent.profiling import ProfilingEngine, recency_decay
from tests.conftest import NOW, make_customer, make_inquiry, make_vehicle


def test_recency_decay():
    assert recency_decay(0, 90) == 1.0
    assert abs(recency_decay(90, 90) - 0.5) < 1e-9
    assert recency_decay(1000, 0) == 1.0


def test_profiles_from_sample(space, sample):
    eng = ProfilingEngine(space, AgentConfig())
    vehicles_by_id = {v.vehicle_id: v for v in sample["vehicles"]}
    profiles = eng.build_profiles(sample["customers"], sample["inquiries"], sample["purchases"], vehicles_by_id, sample["feedback"], now=NOW)
    assert set(profiles) == {c.customer_id for c in sample["customers"]}
    cold = [p for p in profiles.values() if not p.has_history]
    assert {p.customer_id for p in cold} == {"C022"}  # C021 has one pending inquiry, C022 nothing
    hot = profiles["C001"]
    assert hot.n_inquiries == 5 and hot.n_purchases >= 1 and 0 < hot.engagement_score <= 1
    assert "suv" in hot.top_body_types and set(hot.top_makes) <= {"hyundai", "kia"}
    assert all(0 <= p.monetary_score <= 1 for p in profiles.values())


def test_purchases_dominate_profile(space):
    eng = ProfilingEngine(space, AgentConfig(purchase_weight=2.5, inquiry_weight=1.0))
    cust = make_customer("C1")
    suv = make_vehicle("V1")
    sedan = make_vehicle("V2", make="kia", model="k5", body_type="sedan", fuel="gasoline", price=9_000_000)
    inquiry = make_inquiry("Q1", "C1", makes=["kia"], body_types=["sedan"], fuels=["gasoline"], budget_max=10_000_000, created_at=NOW - timedelta(days=5))
    purchase = Purchase(purchase_id="P1", customer_id="C1", vehicle_id="V1", price=suv.price, purchased_at=NOW - timedelta(days=5))
    profiles = eng.build_profiles([cust], [inquiry], [purchase], {"V1": suv, "V2": sedan}, now=NOW)
    p = np.asarray(profiles["C1"].vector)
    sv, sd = space.transform_vehicle(suv), space.transform_vehicle(sedan)
    cos = lambda a, b: float(a @ b / (np.linalg.norm(a) * np.linalg.norm(b)))
    assert cos(p, sv) > cos(p, sd)
    assert profiles["C1"].conversion_rate == 1.0


def test_cluster_profiles(space, sample):
    eng = ProfilingEngine(space, AgentConfig())
    vehicles_by_id = {v.vehicle_id: v for v in sample["vehicles"]}
    profiles = eng.build_profiles(sample["customers"], sample["inquiries"], sample["purchases"], vehicles_by_id, sample["feedback"], now=NOW)
    cs = eng.cluster_profiles(profiles, now=NOW)
    assert cs.kind == "customer" and 2 <= cs.k <= 7
    members = [m for c in cs.clusters for m in c.member_ids]
    assert sorted(members) == sorted(p.customer_id for p in profiles.values() if p.has_history)
    assert all(c.label and c.size >= 1 for c in cs.clusters)
    assert profiles["C022"].cluster_id is None and profiles["C022"].segment_label == "cold-start"
    # CIS SUV dealers cluster together
    cid = {profiles[c].cluster_id for c in ("C001", "C002", "C003")}
    assert len(cid) == 1
    assert eng.assign_profile(profiles["C001"], cs) == profiles["C001"].cluster_id


def test_empty_history_cluster_set(space):
    eng = ProfilingEngine(space)
    profiles = eng.build_profiles([make_customer("C9")], [], [], {}, now=NOW)
    cs = eng.cluster_profiles(profiles, now=NOW)
    assert cs.k == 0 and cs.clusters == []
