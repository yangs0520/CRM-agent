import json
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import pytest

from crm_agent.agent import CRMAgent
from crm_agent.cli import main
from crm_agent.graph import SCHEMA, VectorGraph, ddl_statements, load_graph, render_markdown, render_mermaid
from crm_agent.graph.neo4j import DELETE_QUERY
from crm_agent.graph.render import reference_files
from crm_agent.graph.schema import METHODS
from tests.conftest import NOW, fixed_now, make_inquiry

REPO_ROOT = Path(__file__).resolve().parents[1]


def _cycled(agent):
    agent.run_cycle(save=False)
    return agent


class Clock:
    def __init__(self, start):
        self.now = start

    def __call__(self):
        return self.now


# --------------------------------------------------------------------------- #
# schema definition
# --------------------------------------------------------------------------- #
def test_schema_is_self_consistent():
    assert SCHEMA.check() == []
    assert SCHEMA.labels == [
        "EmbeddingSpace", "Customer", "CustomerProfile", "CustomerCluster", "Vehicle",
        "VehicleCluster", "Inquiry", "Search", "Dispatch", "Feedback",
    ]
    assert {n.vector.index_name for n in SCHEMA.vector_nodes()} == {
        "customer_profile_embedding", "customer_cluster_embedding", "vehicle_embedding",
        "vehicle_cluster_embedding", "inquiry_embedding", "search_embedding",
    }


def test_schema_covers_every_method_definition():
    by = SCHEMA.by_method()
    assert set(by) == set(METHODS)
    # METHOD 1: customer -> profile -> customer cluster
    assert SCHEMA.edge("HAS_PROFILE", "Customer", "CustomerProfile") and SCHEMA.edge("IN_CLUSTER", "CustomerProfile", "CustomerCluster")
    # AUTO AUCTION ANALYSIS: vehicle -> vehicle cluster
    assert SCHEMA.edge("IN_CLUSTER", "Vehicle", "VehicleCluster")
    # METHOD 2: vehicle cluster x customer cluster
    assert by["METHOD_2"]["edges"] == ["(CustomerCluster)-[:MATCHES]->(VehicleCluster)"]
    # METHOD 3: inquiry -> vectorized search -> vehicle clusters / vehicles -> dispatch -> customer cluster & customers
    for sig in [("MADE", "Customer", "Inquiry"), ("HAS_SEARCH", "Inquiry", "Search"), ("HIT", "Search", "VehicleCluster"),
                ("RANKED", "Search", "Vehicle"), ("PRODUCED", "Search", "Dispatch"), ("TO_SEGMENT", "Dispatch", "CustomerCluster"),
                ("SENT_TO", "Dispatch", "Customer")]:
        assert SCHEMA.edge(*sig), sig
    # METHOD 4: feedback is linked to customer, vehicle, dispatch, inquiry and has learned properties
    assert {e.type for e in SCHEMA.edges if e.method == "METHOD_4"} == {"GAVE", "ABOUT", "RESPONDS_TO", "FOR_INQUIRY"}
    learned = SCHEMA.learned_elements()
    for item in ("MATCHES.learned_adjustment", "Vehicle.feedback_boost", "EmbeddingSpace.weights", "CustomerProfile.embedding"):
        assert item in learned


def test_schema_dict_carries_dimensions():
    d = SCHEMA.to_dict(dim=54, space_id="fs-x")
    assert d["embedding_space"] == {"property": "embedding", "space_property": "space_id", "similarity": "cosine", "dimensions": 54, "space_id": "fs-x"}
    assert len(d["nodes"]) == 10 and len(d["edges"]) == len(SCHEMA.edges)


# --------------------------------------------------------------------------- #
# building from the agent
# --------------------------------------------------------------------------- #
def test_build_graph_from_agent_validates(agent):
    _cycled(agent)
    g = agent.vector_graph()
    rep = g.validate()
    assert rep.ok, rep.errors
    assert rep.warnings == [] and g.notes == []
    st = g.stats()
    cc, vc = agent.state.customer_clusters, agent.state.vehicle_clusters
    assert st["nodes"]["EmbeddingSpace"] == 1
    assert st["nodes"]["Customer"] == len(agent.customers) == st["nodes"]["CustomerProfile"]
    assert st["nodes"]["Vehicle"] == len(agent.vehicles) == st["embeddings"]["Vehicle"]
    assert st["nodes"]["Inquiry"] == len(agent.inquiries)
    assert st["nodes"]["Feedback"] == len(agent.feedback_events)
    assert st["nodes"]["CustomerCluster"] == cc.k and st["nodes"]["VehicleCluster"] == vc.k
    assert st["nodes"]["Search"] == len(agent.state.results) and st["nodes"]["Dispatch"] == len(agent.state.dispatches)
    assert st["edges"]["CustomerCluster-MATCHES->VehicleCluster"] == cc.k * vc.k
    assert st["edges"]["CustomerProfile-IN_CLUSTER->CustomerCluster"] == sum(1 for p in agent.state.profiles.values() if p.cluster_id is not None)
    assert st["edges"]["Customer-PURCHASED->Vehicle"] == len(agent.purchases)
    assert g.dim == agent.space.dim and g.space.key == agent.space.fingerprint()
    assert all(len(n.embedding) == g.dim for n in g.nodes() if n.embedding is not None)
    cold = g.node("CustomerProfile", "C022")
    assert cold is not None and cold.embedding is None and cold.properties["has_history"] is False
    assert not g.out_edges("CustomerProfile", "C022", "IN_CLUSTER")


def test_graph_vector_search_matches_method3_and_method1(agent):
    _cycled(agent)
    assert agent.state.affinity_adjust == {}  # no learned bonus yet -> pure similarity ranking
    g = agent.vector_graph(similar_k=0)
    for r in agent.state.results:
        hits = g.vector_search("VehicleCluster", r.query_vector, k=len(r.cluster_hits))
        assert [n.key for n, _ in hits] == [f"VC{h.cluster_id}" for h in r.cluster_hits]
        assert np.allclose([s for _, s in hits], [h.similarity for h in r.cluster_hits])
    profiled = [p for p in agent.state.profiles.values() if p.has_history]
    agree = sum(g.vector_search("CustomerCluster", p.vector, k=1)[0][0].key == f"CC{p.cluster_id}" for p in profiled)
    assert agree / len(profiled) >= 0.9


def test_method3_search_and_dispatch_edges(agent):
    _cycled(agent)
    g = agent.vector_graph(similar_k=0)
    r = next(r for r in agent.state.results if r.dispatch is not None)
    assert r.search_id and r.search_id.startswith("S-") and r.space_id == agent.space.fingerprint()
    s = g.node("Search", r.search_id)
    assert s is not None and s.embedding is not None and s.properties["n_results"] == len(r.vehicles)
    assert [n.key for n in g.neighbors("Search", r.search_id, "HAS_SEARCH", direction="in")] == [r.inquiry_id]
    hits = sorted(g.out_edges("Search", r.search_id, "HIT"), key=lambda e: e.properties["rank"])
    assert [e.target_key for e in hits] == [f"VC{h.cluster_id}" for h in r.cluster_hits]
    ranked = sorted(g.out_edges("Search", r.search_id, "RANKED"), key=lambda e: e.properties["rank"])
    assert [e.target_key for e in ranked] == [sv.vehicle_id for sv in r.vehicles]
    assert ranked[0].properties["reasons"] == r.vehicles[0].reasons
    assert [e.target_key for e in g.out_edges("Search", r.search_id, "FOR_SEGMENT")] == [f"CC{r.customer_cluster_id}"]
    d = r.dispatch
    assert [n.key for n in g.neighbors("Search", r.search_id, "PRODUCED")] == [d.dispatch_id]
    sent = sorted(g.out_edges("Dispatch", d.dispatch_id, "SENT_TO"), key=lambda e: e.properties["position"])
    assert [e.target_key for e in sent] == d.recipient_ids
    assert sent[0].properties["is_originator"] and not any(e.properties["is_originator"] for e in sent[1:])
    assert [e.target_key for e in sorted(g.out_edges("Dispatch", d.dispatch_id, "OFFERS"), key=lambda e: e.properties["rank"])] == d.vehicle_ids
    assert [e.target_key for e in g.out_edges("Dispatch", d.dispatch_id, "TO_SEGMENT")] == [f"CC{d.customer_cluster_id}"]


def test_method4_feedback_edges_and_learned_properties(agent):
    _cycled(agent)
    r = next(r for r in agent.state.results if r.dispatch is not None)
    vid = r.vehicles[0].vehicle_id
    agent.feedback(event_id="FX1", customer_id=r.customer_id, vehicle_id=vid, outcome="purchased", dispatch_id=r.dispatch.dispatch_id, inquiry_id=r.inquiry_id)
    g = agent.vector_graph(similar_k=0)
    rep = g.validate()
    assert rep.ok, rep.errors
    # the purchase changed the feature weights -> earlier Search vectors are flagged stale, not wrong
    assert any("Search" in w and "stale" in w for w in rep.warnings)
    f = g.node("Feedback", "FX1")
    assert f.properties["score"] == 1.0 and f.properties["outcome"] == "purchased"
    assert [n.key for n in g.neighbors("Feedback", "FX1", "GAVE", direction="in")] == [r.customer_id]
    assert [n.key for n in g.neighbors("Feedback", "FX1", "ABOUT")] == [vid]
    assert [n.key for n in g.neighbors("Feedback", "FX1", "RESPONDS_TO")] == [r.dispatch.dispatch_id]
    assert [n.key for n in g.neighbors("Feedback", "FX1", "FOR_INQUIRY")] == [r.inquiry_id]
    # learned state is visible in the graph
    cc = agent.state.profiles[r.customer_id].cluster_id
    vc = agent.vehicles_by_id[vid].cluster_id
    adj = agent.state.affinity_adjust[f"{cc}:{vc}"]
    m = next(e for e in g.out_edges("CustomerCluster", f"CC{cc}", "MATCHES") if e.target_key == f"VC{vc}")
    assert m.properties["learned_adjustment"] == pytest.approx(adj)
    assert m.properties["score"] == pytest.approx(m.properties["base_similarity"] + agent.config.affinity_lambda * adj)
    v = g.node("Vehicle", vid)
    assert v.properties["feedback_boost"] == pytest.approx(agent.state.vehicle_boost[vid]) and v.properties["status"] == "sold"
    space = g.space.properties
    assert space["weights"] == [agent.space.weights[name] for name in space["groups"]]


def test_stale_cluster_references_are_not_linked(sample_ws):
    clock = Clock(NOW)
    agent = CRMAgent(sample_ws, now_fn=clock)
    agent.run_cycle(save=False)
    old = [r.search_id for r in agent.state.results]
    old_dispatches = [d.dispatch_id for d in agent.state.dispatches]
    assert old_dispatches
    clock.now = NOW + timedelta(hours=1)
    agent.profile()
    agent.analyze_auction()  # renumbers clusters -> old searches must not point at them
    clock.now = NOW + timedelta(hours=2)
    fresh = agent.target(make_inquiry("QG1", "C001", body_types=["suv"], created_at=clock.now))
    g = agent.vector_graph(similar_k=0)
    assert g.validate().ok
    for sid in old:
        assert not g.out_edges("Search", sid, "HIT") and not g.out_edges("Search", sid, "FOR_SEGMENT")
        assert g.node("Search", sid) is not None
    assert len(g.out_edges("Search", fresh.search_id, "HIT")) == len(fresh.cluster_hits)
    assert g.out_edges("Search", fresh.search_id, "FOR_SEGMENT")
    for did in old_dispatches:
        assert g.node("Dispatch", did) is not None and not g.out_edges("Dispatch", did, "TO_SEGMENT")
    assert g.out_edges("Dispatch", fresh.dispatch.dispatch_id, "TO_SEGMENT")


def test_legacy_results_get_deterministic_search_ids(agent):
    _cycled(agent)
    for r in agent.state.results:
        r.search_id = None
    k1 = sorted(n.key for n in agent.vector_graph(similar_k=0).nodes("Search"))
    k2 = sorted(n.key for n in agent.vector_graph(similar_k=0).nodes("Search"))
    assert k1 == k2 and all(k.startswith("S-legacy-") for k in k1) and len(k1) == len(agent.state.results)


def test_knn_similar_to_edges(agent):
    _cycled(agent)
    g = agent.vector_graph(similar_k=3)
    assert g.validate().ok
    for v in g.nodes("Vehicle"):
        out = sorted(g.out_edges("Vehicle", v.key, "SIMILAR_TO"), key=lambda e: e.properties["rank"])
        assert [e.properties["rank"] for e in out] == [1, 2, 3]
        sims = [e.properties["similarity"] for e in out]
        assert sims == sorted(sims, reverse=True) and all(e.target_key != v.key for e in out)
    with_vec = [p for p in g.nodes("CustomerProfile") if p.embedding is not None]
    assert len(g.edges_of("SIMILAR_TO", "CustomerProfile", "CustomerProfile")) == 3 * len(with_vec)
    assert not agent.vector_graph(similar_k=0).edges_of("SIMILAR_TO")


# --------------------------------------------------------------------------- #
# validator
# --------------------------------------------------------------------------- #
def test_validator_catches_schema_violations(agent):
    _cycled(agent)
    g = agent.vector_graph(similar_k=0)
    assert g.validate().ok
    g.add_node("Dealer", "X1", {"id": "X1"})
    g.node("Vehicle", "V0001").embedding = [1.0, 0.0]
    g.add_edge("MADE", ("Customer", "C001"), ("Inquiry", "Q-missing"))
    g.add_edge("HAS_PROFILE", ("Customer", "C001"), ("CustomerProfile", "C002"))
    g.node("Customer", "C003").properties["tier"] = {"level": "A"}
    del g.node("Vehicle", "V0002").properties["price"]
    g.add_node("Feedback", "FBAD", {"event_id": "FBAD", "customer_id": "C001", "outcome": "opened", "score": 0.1, "created_at": NOW}, embedding=[1.0])
    errors = "\n".join(g.validate().errors)
    for needle in [
        "Dealer:X1: label not in schema",
        "Vehicle:V0001: embedding has 2 dims",
        "Inquiry:Q-missing" and "target node missing",
        "(Customer)-[:HAS_PROFILE]->(CustomerProfile) is 1:1 but Customer:C001 has 2",
        "Customer:C003: property 'tier' should be string, got dict",
        "Vehicle:V0002: missing required property 'price'",
        "Feedback:FBAD: label has no vector in the schema",
    ]:
        assert needle in errors, needle


def test_jsonl_roundtrip(agent, tmp_path):
    _cycled(agent)
    g = agent.vector_graph(similar_k=2)
    paths = g.write_jsonl(tmp_path / "g")
    assert paths["nodes"].exists() and paths["edges"].exists()
    back = VectorGraph.read_jsonl(tmp_path / "g")
    assert back.stats() == g.stats()
    assert back.validate().ok
    c = back.node("Customer", "C001")
    assert isinstance(c.properties["created_at"], datetime)
    assert isinstance(back.node("Vehicle", "V0001").properties["auction_date"], type(g.node("Vehicle", "V0001").properties["auction_date"]))
    assert np.allclose(back.node("Vehicle", "V0001").embedding, g.node("Vehicle", "V0001").embedding, atol=1e-6)


# --------------------------------------------------------------------------- #
# Neo4j mapping
# --------------------------------------------------------------------------- #
def test_cypher_ddl():
    ddl = ddl_statements(SCHEMA, dim=54)
    constraints = [s for s in ddl if s.startswith("CREATE CONSTRAINT")]
    vectors = [s for s in ddl if s.startswith("CREATE VECTOR INDEX")]
    assert len(constraints) == len(SCHEMA.nodes) and all("IS UNIQUE" in s for s in constraints)
    assert len(vectors) == len(SCHEMA.vector_nodes())
    assert all("`vector.dimensions`: 54" in s and "`vector.similarity_function`: 'cosine'" in s for s in vectors)
    names = [s.split()[2] if s.startswith("CREATE CONSTRAINT") or s.startswith("CREATE INDEX") else s.split()[3] for s in ddl]
    assert len(names) == len(set(names))
    with pytest.raises(ValueError):
        ddl_statements(SCHEMA, dim=0)


def test_example_queries_reference_only_schema_elements():
    props_by_label = {n.label: set(n.property_names) | ({n.vector.property} if n.vector else set()) for n in SCHEMA.nodes}
    props_by_type: dict[str, set[str]] = {}
    for e in SCHEMA.edges:
        props_by_type.setdefault(e.type, set()).update(p.name for p in e.properties)
    for q in SCHEMA.queries:
        text = q.cypher
        bound: dict[str, set[str]] = {}
        for alias, label in re.findall(r"\((\w*):(\w+)", text):
            assert label in props_by_label, (q.name, label)
            if alias:
                bound[alias] = props_by_label[label]
        for alias, type_ in re.findall(r"\[(\w*):(\w+)", text):
            assert type_ in props_by_type, (q.name, type_)
            if alias:
                bound[alias] = props_by_type[type_]
        for index, alias in re.findall(r"queryNodes\('(\w+)'.*?YIELD node AS (\w+)", text, flags=re.S):
            label = SCHEMA.index_label(index)
            assert label is not None, (q.name, index)
            bound[alias] = props_by_label[label]
        for alias, prop in re.findall(r"(?<![\w$.])(\w+)\.(\w+)", text):
            if alias in bound:
                assert prop in bound[alias], (q.name, f"{alias}.{prop}")
        for p in re.findall(r"\$(\w+)", text):
            assert p in q.params, (q.name, p)


class FakeSession:
    def __init__(self):
        self.calls = []

    def run(self, query, parameters=None):
        self.calls.append((query, parameters or {}))
        return None


def test_neo4j_loader_with_fake_session(agent):
    _cycled(agent)
    g = agent.vector_graph(similar_k=2)
    session = FakeSession()
    counts = load_graph(g, session, replace=True, batch_size=25)
    calls = session.calls
    assert calls[0] == (DELETE_QUERY, {"labels": SCHEMA.labels})
    ddl = ddl_statements(SCHEMA, dim=g.dim)
    assert [q for q, _ in calls[1 : 1 + len(ddl)]] == ddl
    upserts = calls[1 + len(ddl) :]
    assert counts["statements"] == len(calls) and counts["nodes"] == len(g.nodes()) and counts["edges"] == len(g.edges)
    node_rows = {label: 0 for label in SCHEMA.labels}
    edge_rows = 0
    for query, params in upserts:
        assert len(params["rows"]) <= 25
        if query.startswith("UNWIND $rows AS row\nMERGE (n:"):
            label = re.search(r"MERGE \(n:(\w+)", query).group(1)
            node_rows[label] += len(params["rows"])
            spec = SCHEMA.node(label)
            for row in params["rows"]:
                assert not any(isinstance(v, dict) for v in row["props"].values())
                if spec.vector and "embedding" in row["props"]:
                    assert len(row["props"]["embedding"]) == g.dim
        else:
            edge_rows += len(params["rows"])
    assert node_rows == {label: len(g.nodes(label)) for label in SCHEMA.labels}
    assert edge_rows == len(g.edges)
    purchased = next(q for q, _ in upserts if "PURCHASED" in q)
    assert "MERGE (a)-[r:PURCHASED {purchase_id: row.merge_value}]->(b)" in purchased
    vehicle_rows = [row for q, p in upserts if "MERGE (n:Vehicle " in q for row in p["rows"]]
    assert isinstance(vehicle_rows[0]["props"]["auction_date"], type(agent.vehicles[0].auction_date))


# --------------------------------------------------------------------------- #
# renderings, reference files, CLI
# --------------------------------------------------------------------------- #
def test_mermaid_and_markdown_mention_every_element():
    mmd = render_mermaid()
    md = render_markdown(dim=54, space_id="fs-test")
    for label in SCHEMA.labels:
        assert f'{label}["' in mmd and f"### {label}" in md
    for e in SCHEMA.edges:
        assert f'|"{e.type}' in mmd and e.signature in md
    for q in SCHEMA.queries:
        assert q.cypher in md
    assert "dim = **54**" in md and "fs-test" in md


def test_committed_reference_files_are_up_to_date():
    for path, content in reference_files(REPO_ROOT).items():
        assert path.exists(), f"missing {path} - run python scripts/export_graph_schema.py"
        assert path.read_text(encoding="utf-8") == content, f"{path.name} is stale - run python scripts/export_graph_schema.py"


def test_cli_graph_commands(tmp_path, capsys):
    ws = tmp_path / "gws"
    assert main(["-w", str(ws), "init", "--sample"]) == 0
    assert main(["-w", str(ws), "cycle"]) == 0
    capsys.readouterr()
    assert main(["-w", str(ws), "graph", "schema", "--format", "cypher"]) == 0
    assert "CREATE VECTOR INDEX vehicle_embedding" in capsys.readouterr().out
    assert main(["-w", str(ws), "graph", "schema"]) == 0
    assert len(json.loads(capsys.readouterr().out)["nodes"]) == len(SCHEMA.nodes)
    assert main(["-w", str(ws), "graph", "schema", "--format", "mermaid"]) == 0
    assert capsys.readouterr().out.startswith("flowchart LR")
    md = tmp_path / "schema.md"
    assert main(["-w", str(ws), "graph", "schema", "--format", "markdown", "--out", str(md)]) == 0
    assert md.read_text(encoding="utf-8").startswith("# VECTOR GRAPH schema")
    capsys.readouterr()
    out = tmp_path / "export"
    assert main(["-w", str(ws), "graph", "export", "--out", str(out), "--similar-k", "2"]) == 0
    result = json.loads(capsys.readouterr().out)
    assert result["valid"] and set(result["files"]) == {"nodes.jsonl", "edges.jsonl", "schema.json", "schema.cypher", "summary.json"}
    assert VectorGraph.read_jsonl(out).validate().ok
    assert main(["-w", str(ws), "graph", "validate"]) == 0
    assert "valid: True" in capsys.readouterr().out
    assert main(["-w", str(ws), "graph", "stats"]) == 0
    assert json.loads(capsys.readouterr().out)["nodes"]["Customer"] == 22
    assert main(["-w", str(ws), "graph", "push"]) == 2  # no password


def test_feature_space_fingerprint(space):
    from crm_agent.vectorize import FeatureSpace

    fp = space.fingerprint()
    assert fp.startswith("fs-") and FeatureSpace.from_dict(space.to_dict()).fingerprint() == fp
    space.weights["price"] *= 1.1
    assert space.fingerprint() != fp


def test_graph_on_unprofiled_workspace_is_valid(sample_ws):
    agent = CRMAgent(sample_ws, now_fn=fixed_now)
    g = agent.vector_graph(similar_k=0)
    assert g.validate().ok
    assert not g.nodes("CustomerCluster") and not g.nodes("CustomerProfile") and not g.edges_of("MATCHES")
    assert len(g.nodes("Vehicle")) == len(agent.vehicles) and len(g.nodes("Feedback")) == len(agent.feedback_events)


def test_aware_timestamps_everywhere(agent):
    _cycled(agent)
    g = agent.vector_graph(similar_k=0)
    for n in g.nodes():
        for v in n.properties.values():
            if isinstance(v, datetime):
                assert v.tzinfo is not None and v.utcoffset() == timezone.utc.utcoffset(None)
