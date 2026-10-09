import json

from crm_agent.agent import CRMAgent
from crm_agent.cli import main
from crm_agent.models import AgentConfig
from tests.conftest import fixed_now, make_vehicle


def test_run_cycle_end_to_end_and_reload(agent, sample_ws):
    summary = agent.run_cycle()
    pending_before = 6
    assert summary["reclustered"] is True  # first cycle has no clusters yet
    assert summary["inquiries_processed"] == pending_before
    assert summary["dispatches"] >= 3 and summary["vehicles_sent"] > 0
    assert summary["customer_clusters"] >= 2 and summary["vehicle_clusters"] >= 2
    assert all(q.status == "processed" for q in agent.inquiries)

    reloaded = CRMAgent(sample_ws, now_fn=fixed_now)
    st = reloaded.status()
    assert st["profiles"] == len(agent.customers) and st["matched"] is True
    assert st["dispatches"] == summary["dispatches"] and st["inquiries_pending"] == 0
    assert reloaded.state.customer_clusters.k == agent.state.customer_clusters.k
    assert reloaded.space.weights == agent.space.weights
    assert len(reloaded.ws.read_outbox()) == summary["dispatches"]

    # second cycle: nothing pending, no re-clustering
    again = reloaded.run_cycle()
    assert again["reclustered"] is False and again["inquiries_processed"] == 0


def test_incremental_vehicles_and_recluster_threshold(sample_ws):
    agent = CRMAgent(sample_ws, config=AgentConfig(recluster_new_vehicle_threshold=1), now_fn=fixed_now)
    agent.run_cycle()
    added = agent.add_vehicles([make_vehicle("VNEW1", make="kia", model="sorento")])
    assert added == 1 and agent.vehicles_by_id["VNEW1"].cluster_id is not None
    assert agent.state.counters["new_vehicles_since_cluster"] == 1
    summary = agent.run_cycle()
    assert summary["reclustered"] and any("new vehicles" in r for r in summary["recluster_reasons"])
    assert agent.state.counters["new_vehicles_since_cluster"] == 0
    # re-adding the same id updates in place
    assert agent.add_vehicles([make_vehicle("VNEW1", price=1)]) == 0 and agent.vehicles_by_id["VNEW1"].price == 1


def test_parse_inquiry_then_target_and_recommend(agent):
    agent.run_cycle()
    q = agent.parse_inquiry("Kia Sorento diesel 2019 or newer under 100,000 km budget 2500만원 2 units Kazakhstan", "C002", source="whatsapp")
    assert q.source == "whatsapp" and q.models == ["sorento"] and q.budget_max == 25_000_000
    r = agent.target(q)
    assert r.vehicles
    assert all(agent.vehicles_by_id[sv.vehicle_id].make == "kia" for sv in r.vehicles)
    recs = agent.recommend_customers(r.vehicles[0].vehicle_id, top=2)
    assert len(recs) == 2 and recs[0]["score"] >= recs[1]["score"]
    assert "C002" in recs[0]["member_ids"] or "C001" in recs[0]["member_ids"]


def test_cli_full_flow(tmp_path, capsys):
    ws = tmp_path / "cli-ws"
    assert main(["-w", str(ws), "init", "--sample"]) == 0
    assert main(["-w", str(ws), "profile"]) == 0
    assert "[METHOD 1 PROFILING]" in capsys.readouterr().out
    assert main(["-w", str(ws), "analyze"]) == 0
    assert "[AUCTION ANALYSIS]" in capsys.readouterr().out
    assert main(["-w", str(ws), "match", "--top", "2"]) == 0
    assert "[METHOD 2 MATCHING]" in capsys.readouterr().out
    assert main(["-w", str(ws), "target", "--pending", "--quiet"]) == 0
    out = capsys.readouterr().out
    assert "[METHOD 3 TARGETING]" in out and "dispatched" in out
    assert main(["-w", str(ws), "--json", "target", "--customer", "C001", "--text", "Santa Fe diesel 2019 under 100,000 km 2500만원"]) == 0
    result = json.loads(capsys.readouterr().out)
    assert result[0]["vehicles"] and result[0]["customer_id"] == "C001"
    vid = result[0]["vehicles"][0]["vehicle_id"]
    assert main(["-w", str(ws), "feedback", "--customer", "C001", "--vehicle", vid, "--outcome", "purchased"]) == 0
    assert json.loads(capsys.readouterr().out)["vehicle_status"] == "sold"
    assert main(["-w", str(ws), "report"]) == 0
    assert "[METHOD 4 FEEDBACK LOOP]" in capsys.readouterr().out
    assert main(["-w", str(ws), "recommend", "--vehicle", "V0001"]) == 0
    assert json.loads(capsys.readouterr().out)[0]["label"]
    assert main(["-w", str(ws), "cycle"]) == 0
    assert "inquiries_processed" in capsys.readouterr().out
    assert main(["-w", str(ws), "status"]) == 0
    status = json.loads(capsys.readouterr().out)
    assert status["inquiries_pending"] == 0 and status["dispatches"] >= 4
    assert main(["-w", str(tmp_path / "missing"), "status"]) == 2
    assert main(["-w", str(ws), "target"]) == 2
