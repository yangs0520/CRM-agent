import numpy as np

from crm_agent.models import Customer


def _cos(a, b):
    a, b = np.asarray(a, float), np.asarray(b, float)
    return float(a @ b / (np.linalg.norm(a) * np.linalg.norm(b)))


def _ready(agent):
    agent.profile()
    agent.analyze_auction()
    agent.match()
    return agent


def test_purchase_moves_profile_toward_vehicle(agent):
    _ready(agent)
    sedan_buyer = "C006"
    suv = next(v for v in agent.vehicles if v.body_type == "suv" and v.status == "available")
    vvec = agent.space.transform_vehicle(suv)
    before = _cos(agent.state.profiles[sedan_buyer].vector, vvec)
    changes = agent.feedback(customer_id=sedan_buyer, vehicle_id=suv.vehicle_id, outcome="purchased")
    after = _cos(agent.state.profiles[sedan_buyer].vector, agent.space.transform_vehicle(suv))
    assert after > before
    assert changes["profile_shift"] > 0 and changes["vehicle_status"] == "sold"
    assert agent.state.profiles[sedan_buyer].n_purchases >= 1
    assert agent.vehicles_by_id[suv.vehicle_id].status == "sold"


def test_rejection_updates_affinity_and_boost(agent):
    _ready(agent)
    cust = "C001"
    cc = agent.state.profiles[cust].cluster_id
    v = next(v for v in agent.vehicles if v.status == "available")
    changes = agent.feedback(customer_id=cust, vehicle_id=v.vehicle_id, outcome="rejected")
    key = f"{cc}:{v.cluster_id}"
    assert changes["affinity"]["key"] == key and agent.state.affinity_adjust[key] < 0
    assert agent.state.vehicle_boost[v.vehicle_id] < 0
    # the learned affinity now lowers that pair in MATCHING
    before = [m for m in agent.state.match_report.matches if m.customer_cluster_id == cc and m.vehicle_cluster_id == v.cluster_id][0].score
    after = agent.match().score(cc, v.cluster_id)
    assert after < before


def test_weights_stay_bounded_and_state_consistent(agent):
    _ready(agent)
    cfg = agent.config
    vehicles = [v for v in agent.vehicles if v.status == "available"][:40]
    for i, v in enumerate(vehicles):
        agent.feedback(customer_id="C001", vehicle_id=v.vehicle_id, outcome="purchased" if i % 3 else "rejected")
    for w in agent.space.weights.values():
        assert cfg.weight_min <= w <= cfg.weight_max
    assert agent.state.feature_space["weights"] == agent.space.weights
    for c in agent.state.vehicle_clusters.clusters:
        assert abs(np.linalg.norm(c.centroid) - 1.0) < 1e-6
    assert agent.state.counters["feedback_since_recluster"] == len(vehicles)


def test_report_metrics(agent):
    _ready(agent)
    rep = agent.report()
    assert rep.n_events == len(agent.feedback_events) and sum(rep.outcome_counts.values()) == rep.n_events
    assert 0 <= rep.positive_rate <= 1 and rep.precision_at_k is None  # no dispatch yet
    pending = [q for q in agent.inquiries if q.status == "new"][0]
    r = agent.target(pending)
    assert r.dispatch is not None
    agent.feedback(customer_id=pending.customer_id, vehicle_id=r.vehicles[0].vehicle_id, outcome="quoted", dispatch_id=r.dispatch.dispatch_id)
    rep2 = agent.report()
    assert rep2.precision_at_k is not None and rep2.precision_at_k > 0
    assert rep2.by_customer_cluster and rep2.by_vehicle_cluster
    assert rep2.feature_weights.keys() == agent.space.weights.keys()


def test_recluster_triggers(agent):
    _ready(agent)
    from crm_agent.feedback import FeedbackLoop

    loop = FeedbackLoop(agent.space, agent.config)
    assert loop.needs_recluster(agent.state) == (False, [])
    agent.state.counters["new_vehicles_since_cluster"] = agent.config.recluster_new_vehicle_threshold
    needs, reasons = loop.needs_recluster(agent.state)
    assert needs and "new vehicles" in reasons[0]
    agent.state.counters["new_vehicles_since_cluster"] = 0
    agent.space.weights["price"] = agent.state.weights_at_cluster["price"] * 1.5
    needs, reasons = loop.needs_recluster(agent.state)
    assert needs and "drifted" in reasons[0]
    summary = agent.run_cycle(dispatch=False, save=False)
    assert summary["reclustered"] and agent.state.counters["feedback_since_recluster"] == 0


def test_feedback_for_customer_added_after_profiling(agent):
    _ready(agent)
    agent.add_customers([Customer(customer_id="CNEW", name="Late Joiner", country="PE")])
    v = next(v for v in agent.vehicles if v.status == "available" and v.body_type == "van")
    changes = agent.feedback(customer_id="CNEW", vehicle_id=v.vehicle_id, outcome="replied")
    p = agent.state.profiles["CNEW"]
    assert p.has_history and p.cluster_id is not None and "profile_shift" in changes
    # rejected-only history never creates a positive profile
    agent.add_customers([Customer(customer_id="CNEG", name="Negative", country="PE")])
    agent.feedback(customer_id="CNEG", vehicle_id=v.vehicle_id, outcome="rejected")
    assert not agent.state.profiles["CNEG"].has_history


def test_explicit_score_override(agent):
    _ready(agent)
    v = next(v for v in agent.vehicles if v.status == "available")
    changes = agent.feedback(customer_id="C001", vehicle_id=v.vehicle_id, outcome="opened", score=0.9)
    assert changes["vehicle_boost"]["to"] > 0.1
