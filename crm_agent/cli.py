"""Command line interface: ``crm-agent <command> [options]``."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

from pydantic import BaseModel

from .agent import CRMAgent
from .models import AgentConfig, Customer, FeedbackEvent, Inquiry, Purchase, Vehicle
from .utils import fmt_money

DEFAULT_WORKSPACE = Path("data/workspace")


def _jsonable(obj: Any) -> Any:
    if isinstance(obj, BaseModel):
        return obj.model_dump(mode="json")
    if isinstance(obj, dict):
        return {str(k): _jsonable(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [_jsonable(x) for x in obj]
    return obj


def _dump(obj: Any) -> str:
    return json.dumps(_jsonable(obj), ensure_ascii=False, indent=2, default=str)


def _load_json_list(path: str, model: type[BaseModel]) -> list:
    raw = json.loads(Path(path).read_text(encoding="utf-8"))
    return [model.model_validate(x) for x in raw]


def cmd_init(args: argparse.Namespace) -> int:
    ws = Path(args.workspace)
    if args.sample:
        from .sample_data import write_sample

        counts = write_sample(ws)
        print(f"sample workspace written to {ws}: {counts}")
    else:
        from .storage import Workspace

        Workspace(ws).init(AgentConfig(), overwrite=args.force)
        print(f"empty workspace initialised at {ws}")
    return 0


def cmd_llm_pin(args: argparse.Namespace) -> int:
    """Print (and with --save store) the fingerprint of the company account key; the key itself is never written."""
    import os

    from .llm import key_fingerprint
    from .storage import Workspace

    workspace = Workspace(Path(args.workspace))
    config = workspace.load_config()
    env = args.env or config.llm_api_key_env
    key = os.environ.get(env)
    if not key:
        print(f"{env} is not set", file=sys.stderr)
        return 2
    fingerprint = key_fingerprint(key)
    print(fingerprint)
    if args.save:
        config.llm_api_key_env = env
        config.llm_api_key_sha256 = fingerprint
        workspace.save_config(config)
        print(f"pinned in {workspace.path('config')}", file=sys.stderr)
    return 0


def cmd_admin(args: argparse.Namespace) -> int:
    """관리 화면: offer markup (제시용 가산 비율) settings on http://<host>:<port>."""
    from .admin import make_server
    from .storage import Workspace

    try:
        server = make_server(Workspace(Path(args.workspace)), host=args.host, port=args.port)
    except ValueError as exc:
        print(str(exc), file=sys.stderr)
        return 2
    host, port = server.server_address[:2]
    print(f"admin screen on http://{host}:{port}  (Ctrl+C to stop)")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


def cmd_status(agent: CRMAgent, args: argparse.Namespace) -> int:
    print(_dump(agent.status()))
    return 0


def cmd_profile(agent: CRMAgent, args: argparse.Namespace) -> int:
    cs = agent.profile(k=args.k)
    agent.save()
    if args.json:
        print(_dump(cs))
        return 0
    q = f"{cs.quality:.3f}" if cs.quality is not None else "n/a"
    print(f"[METHOD 1 PROFILING] {cs.n_items} profiled customers -> {cs.k} clusters (silhouette {q})")
    for c in cs.clusters:
        s = c.summary
        print(f"  CC{c.cluster_id:<2} n={c.size:<3} {c.label}")
        print(f"       countries={s.get('countries')} makes={s.get('top_makes')} body={s.get('top_body_types')} conv={s.get('conversion_rate')} avg_budget={fmt_money(s.get('avg_budget'))}")
    cold = [p.customer_id for p in agent.state.profiles.values() if not p.has_history]
    if cold:
        print(f"  cold-start (no history): {cold}")
    return 0


def cmd_analyze(agent: CRMAgent, args: argparse.Namespace) -> int:
    cs = agent.analyze_auction(k=args.k)
    agent.save()
    if args.json:
        print(_dump({"clusters": cs, "market": agent.market_summary()}))
        return 0
    q = f"{cs.quality:.3f}" if cs.quality is not None else "n/a"
    print(f"[AUCTION ANALYSIS] {cs.n_items} sellable lots -> {cs.k} clusters (silhouette {q})")
    for c in cs.clusters:
        s = c.summary
        print(f"  VC{c.cluster_id:<2} n={c.size:<3} {c.label}")
        print(f"       models={s.get('top_models')} price={fmt_money(s.get('price_min'))}~{fmt_money(s.get('price_max'))} years={s.get('year_min')}-{s.get('year_max')} mileage≈{s.get('mileage_mean'):,.0f} km")
    return 0


def cmd_match(agent: CRMAgent, args: argparse.Namespace) -> int:
    report = agent.match()
    agent.save()
    if args.json:
        print(_dump(report))
        return 0
    cc = agent.state.customer_clusters.by_id() if agent.state.customer_clusters else {}
    vc = agent.state.vehicle_clusters.by_id() if agent.state.vehicle_clusters else {}
    print(f"[METHOD 2 MATCHING] {len(cc)} customer clusters x {len(vc)} vehicle clusters")
    for ccid, ranked in report.top_vehicle_clusters.items():
        top = ranked[: args.top]
        scores = {m.vehicle_cluster_id: m.score for m in report.matches if m.customer_cluster_id == ccid}
        print(f"  CC{ccid} {cc[ccid].label}")
        for vcid in top:
            print(f"      -> VC{vcid} {vc[vcid].label}  score={scores[vcid]:+.3f}")
    return 0


def _print_result(agent: CRMAgent, r, verbose: bool = True) -> None:
    tag = " (relaxed - no lot met every constraint; not dispatched)" if r.relaxed and r.dispatch is None else ""
    print(f"[METHOD 3 TARGETING] inquiry {r.inquiry_id} from {r.customer_id} -> customer cluster {r.customer_cluster_id}{tag}")
    print("  vehicle clusters searched: " + ", ".join(f"VC{h.cluster_id} ({h.score:+.2f})" for h in r.cluster_hits))
    for i, sv in enumerate(r.vehicles, 1):
        print(f"  {i:>2}. {sv.vehicle_id} {sv.label} {fmt_money(sv.price)} score={sv.score:.3f}")
        if verbose:
            print(f"       {'; '.join(sv.reasons)}")
    if r.dispatch:
        print(f"  dispatched {r.dispatch.dispatch_id} via {r.dispatch.channel} to {r.dispatch.recipient_ids}")
        if verbose:
            print("  --- message ---")
            print("  " + r.dispatch.message.replace("\n", "\n  "))
    elif not r.vehicles:
        print("  no vehicles found")


def cmd_target(agent: CRMAgent, args: argparse.Namespace) -> int:
    results = []
    if args.pending:
        results = agent.target_pending(dispatch=not args.no_dispatch)
    elif args.inquiry_id:
        results = [agent.target(args.inquiry_id, dispatch=not args.no_dispatch)]
    elif args.text and args.customer:
        inquiry = agent.parse_inquiry(args.text, args.customer, source="cli")
        results = [agent.target(inquiry, dispatch=not args.no_dispatch)]
    else:
        print("target needs --pending, --inquiry-id ID, or --customer ID --text '...'", file=sys.stderr)
        return 2
    agent.save()
    if args.json:
        print(_dump([r for r in results]))
        return 0
    if not results:
        print("no pending inquiries")
    for r in results:
        _print_result(agent, r, verbose=not args.quiet)
    return 0


def cmd_feedback(agent: CRMAgent, args: argparse.Namespace) -> int:
    changes = agent.feedback(
        customer_id=args.customer,
        outcome=args.outcome,
        vehicle_id=args.vehicle,
        inquiry_id=args.inquiry,
        dispatch_id=args.dispatch,
        score=args.score,
        note=args.note,
    )
    agent.save()
    print(_dump(changes))
    return 0


def cmd_report(agent: CRMAgent, args: argparse.Namespace) -> int:
    rep = agent.report()
    if args.json:
        print(_dump(rep))
        return 0
    pk = f"{rep.precision_at_k:.3f}" if rep.precision_at_k is not None else "n/a"
    print(f"[METHOD 4 FEEDBACK LOOP] {rep.n_events} events {rep.outcome_counts}")
    print(f"  positive rate {rep.positive_rate:.1%} | reply rate {rep.reply_rate:.1%} | conversion {rep.conversion_rate:.1%} | dispatch precision {pk}")
    print(f"  feature weights: {rep.feature_weights}")
    print(f"  needs re-clustering: {rep.needs_recluster} {rep.recluster_reasons}")
    for cc, m in rep.by_customer_cluster.items():
        print(f"  CC{cc}: events={m['events']:.0f} positive={m['positive_rate']:.1%} mean={m['mean_score']:+.2f}")
    for vc, m in rep.by_vehicle_cluster.items():
        print(f"  VC{vc}: events={m['events']:.0f} positive={m['positive_rate']:.1%} mean={m['mean_score']:+.2f}")
    for rec in rep.recommendations:
        print(f"  * {rec}")
    return 0


def cmd_cycle(agent: CRMAgent, args: argparse.Namespace) -> int:
    summary = agent.run_cycle(dispatch=not args.no_dispatch, force_recluster=args.force_recluster)
    print(_dump(summary))
    return 0


def cmd_recommend(agent: CRMAgent, args: argparse.Namespace) -> int:
    recs = agent.recommend_customers(args.vehicle, top=args.top)
    agent.save()
    print(_dump(recs))
    return 0


def cmd_import(agent: CRMAgent, args: argparse.Namespace) -> int:
    out: dict[str, int] = {}
    if args.customers:
        out["customers_added"] = agent.add_customers(_load_json_list(args.customers, Customer))
    if args.vehicles:
        out["vehicles_added"] = agent.add_vehicles(_load_json_list(args.vehicles, Vehicle))
    if args.inquiries:
        items = _load_json_list(args.inquiries, Inquiry)
        for q in items:
            agent.add_inquiry(q)
        out["inquiries_added"] = len(items)
    if args.purchases:
        items = _load_json_list(args.purchases, Purchase)
        for p in items:
            agent.add_purchase(p)
        out["purchases_added"] = len(items)
    if args.feedback:
        items = _load_json_list(args.feedback, FeedbackEvent)
        for e in items:
            agent.feedback(e)
        out["feedback_applied"] = len(items)
    agent.save()
    print(_dump(out))
    return 0


# --------------------------------------------------------------------------- #
# VECTOR GRAPH
# --------------------------------------------------------------------------- #
def _graph(agent: CRMAgent, args: argparse.Namespace):
    if agent.state.customer_clusters is None or agent.state.vehicle_clusters is None:
        print("note: no clusters yet - run `crm-agent cycle` (or profile + analyze) for a complete graph", file=sys.stderr)
    return agent.vector_graph(similar_k=args.similar_k)


def cmd_graph_schema(agent: CRMAgent, args: argparse.Namespace) -> int:
    from .graph.neo4j import render_ddl
    from .graph.render import render_markdown, render_mermaid, render_schema_json
    from .graph.schema import SCHEMA

    space = agent._ensure_space()
    dim, sid = space.dim, space.fingerprint()
    src = str(agent.ws.root)
    text = {
        "json": lambda: render_schema_json(SCHEMA, dim=dim, space_id=sid),
        "cypher": lambda: render_ddl(SCHEMA, dim=dim, space_id=sid, source=src),
        "mermaid": lambda: render_mermaid(SCHEMA) + "\n",
        "markdown": lambda: render_markdown(SCHEMA, dim=dim, space_id=sid, source=src),
    }[args.format]()
    if args.out:
        Path(args.out).parent.mkdir(parents=True, exist_ok=True)
        Path(args.out).write_text(text, encoding="utf-8")
        print(f"wrote {args.out}")
    else:
        sys.stdout.write(text)
    return 0


def cmd_graph_export(agent: CRMAgent, args: argparse.Namespace) -> int:
    from .graph.neo4j import render_ddl
    from .graph.render import render_schema_json

    g = _graph(agent, args)
    out = Path(args.out)
    g.write_jsonl(out, precision=args.precision)
    dim = g.dim or agent._ensure_space().dim
    sid = g.space.key if g.space else None
    (out / "schema.json").write_text(render_schema_json(g.schema, dim=dim, space_id=sid), encoding="utf-8")
    (out / "schema.cypher").write_text(render_ddl(g.schema, dim=dim, space_id=sid, source=str(agent.ws.root)), encoding="utf-8")
    report = g.validate()
    summary = {"stats": g.stats(), "valid": report.ok, "errors": report.errors, "warnings": report.warnings, "notes": g.notes}
    (out / "summary.json").write_text(_dump(summary) + "\n", encoding="utf-8")
    print(_dump({"out": str(out), "files": sorted(p.name for p in out.iterdir()), "nodes": g.stats()["n_nodes"], "edges": g.stats()["n_edges"],
                 "dim": dim, "space_id": sid, "valid": report.ok, "errors": len(report.errors), "warnings": report.warnings}))
    return 0 if report.ok else 1


def cmd_graph_validate(agent: CRMAgent, args: argparse.Namespace) -> int:
    g = _graph(agent, args)
    report = g.validate()
    if args.json:
        print(_dump({"valid": report.ok, "errors": report.errors, "warnings": report.warnings, "notes": g.notes}))
    else:
        st = g.stats()
        print(f"[VECTOR GRAPH] {st['n_nodes']} nodes, {st['n_edges']} edges, dim={st['dim']} space={st['space_id']}")
        print(f"  valid: {report.ok} ({len(report.errors)} errors, {len(report.warnings)} warnings, {len(g.notes)} skipped references)")
        for e in report.errors[:50]:
            print(f"  ERROR {e}")
        for w in report.warnings:
            print(f"  warn  {w}")
        for n in g.notes[:20]:
            print(f"  note  {n}")
    return 0 if report.ok else 1


def cmd_graph_stats(agent: CRMAgent, args: argparse.Namespace) -> int:
    print(_dump(_graph(agent, args).stats()))
    return 0


def cmd_graph_push(agent: CRMAgent, args: argparse.Namespace) -> int:
    import os

    from .graph.neo4j import push_to_neo4j

    password = args.password or os.environ.get("NEO4J_PASSWORD")
    if not password:
        print("graph push needs --password or NEO4J_PASSWORD", file=sys.stderr)
        return 2
    g = _graph(agent, args)
    report = g.validate()
    if not report.ok:
        print(f"refusing to push an invalid graph ({len(report.errors)} errors) - run `crm-agent graph validate`", file=sys.stderr)
        return 1
    try:
        counts = push_to_neo4j(g, args.uri, args.user, password, database=args.database, replace=args.replace, batch_size=args.batch_size)
    except ImportError:
        print('graph push needs the Neo4j driver: pip install -e ".[graph]"', file=sys.stderr)
        return 2
    except Exception as exc:  # connection / auth / Cypher errors from the driver
        print(f"graph push failed: {type(exc).__name__}: {exc}", file=sys.stderr)
        return 1
    print(_dump(counts))
    return 0


# --------------------------------------------------------------------------- #
# 주요 메서드: Vector Book
# --------------------------------------------------------------------------- #
def cmd_book_build(agent: CRMAgent, args: argparse.Namespace) -> int:
    book = agent.cluster_vectorize(reanalyze=args.reanalyze, k=args.k)
    agent.save()
    if args.json:
        print(_dump({"book_id": book.book_id, "blocks": book.counts(), "dim": book.dim, "space_id": book.space_id, "analysis": book.analysis}))
        return 0
    n = book.counts()
    print(f"[주요 메서드 1] CLUSTER VECTORIZATION > AUTO AUCTION ANALYSIS > vector book {book.book_id}")
    print(f"  {n['C']} C blocks (clusters), {n['A']} A blocks (lots), dim={book.dim}, space={book.space_id}")
    for c in book.c_blocks():
        reps = ", ".join(r["vehicle_id"] for r in c.evidence.get("representatives", []))
        print(f"  {c.block_id}  {len(c.member_ids):>3} lots  {c.label}  (closest to centroid: {reps})")
    print("  call evidence with: crm-agent book evidence <block_id>")
    return 0


def cmd_book_status(agent: CRMAgent, args: argparse.Namespace) -> int:
    book = agent.vectorbook
    if book is None:
        print(_dump({"vectorbook": None, "hint": "crm-agent book build"}))
        return 0
    print(_dump({"book_id": book.book_id, "created_at": book.created_at, "blocks": book.counts(), "dim": book.dim,
                 "space_id": book.space_id, "analysis": book.analysis, "stale": agent.vectorbook_staleness()}))
    return 0


def cmd_book_blocks(agent: CRMAgent, args: argparse.Namespace) -> int:
    book = agent.vectorbook
    if book is None:
        print("no vector book yet - run `crm-agent book build`", file=sys.stderr)
        return 2
    blocks = [*book.blocks.values(), *book.t_blocks]
    if args.kind:
        blocks = [b for b in blocks if b.kind == args.kind]
    rows = [{"block_id": b.block_id, "kind": b.kind, "label": b.label, "cluster_block_id": b.cluster_block_id,
             "members": len(b.member_ids) if b.kind == "C" else None} for b in blocks[: args.limit]]
    if args.json:
        print(_dump(rows))
    else:
        for r in rows:
            extra = f"  members={r['members']}" if r["members"] is not None else (f"  in {r['cluster_block_id']}" if r["cluster_block_id"] else "")
            print(f"  {r['block_id']:<28} {r['kind']}  {r['label']}{extra}")
    return 0


def cmd_book_evidence(agent: CRMAgent, args: argparse.Namespace) -> int:
    try:
        ev = agent.call_evidence(args.block_id, live=not args.snapshot)
    except (KeyError, RuntimeError) as exc:
        print(str(exc).strip("'\""), file=sys.stderr)
        return 2
    if args.json:
        print(_dump(ev))
        return 0
    print(f"[근거 데이터] {ev.block_id} ({ev.kind}) {ev.label}")
    print(f"  provenance: {json.dumps(_jsonable(ev.provenance), ensure_ascii=False, default=str)}")
    if ev.kind == "C":
        s = ev.summary
        print(f"  {s.get('size')} lots, price {fmt_money(s.get('price_min'))}~{fmt_money(s.get('price_max'))} (median {fmt_money(s.get('price_median'))}), years {s.get('year_min')}-{s.get('year_max')}")
        print(f"  models: {s.get('top_models')}")
        if ev.live:
            print(f"  live: {ev.live['available']}/{ev.live['members']} available {ev.live['status_counts']}")
        print("  closest to centroid: " + ", ".join(f"{r['vehicle_id']} ({r['similarity']:.3f})" for r in ev.related))
    elif ev.kind == "A":
        print(f"  cluster {ev.summary['cluster_block_id']} · centroid similarity {ev.summary['centroid_similarity']:.3f}" + (f" · live status {ev.live['status']}" if ev.live else ""))
    else:
        print(f"  source {ev.summary.get('source')} · customer {ev.summary.get('customer_id')} · profile blended: {ev.summary.get('profile_used')}")
    for r in ev.records[: args.limit]:
        if ev.kind in ("C", "A"):
            live = f" [{r['live_status']}]" if "live_status" in r else ""
            print(f"    {r['vehicle_id']} {r['year']} {r['make']} {r['model']} {fmt_money(r['price'], r.get('currency', 'KRW'))} {r['mileage_km']:,.0f} km · {r.get('auction_house') or '-'} lot {r.get('lot_no') or '-'}{live}")
        else:
            print("    " + _dump(r).replace("\n", "\n    "))
    return 0


def cmd_book_call(agent: CRMAgent, args: argparse.Namespace) -> int:
    record = json.loads(args.record) if args.record else None
    if not (args.inquiry_id or args.text or record or args.customer):
        print("book call needs --inquiry-id, --customer [--text], or --record", file=sys.stderr)
        return 2
    try:
        result = agent.crm_call(mode=args.mode, top=args.top, rebuild_if_stale=args.rebuild_if_stale,
                                inquiry_id=args.inquiry_id, text=args.text, record=record, customer_id=args.customer, register=args.register)
    except (KeyError, ValueError) as exc:
        print(f"book call failed: {exc}", file=sys.stderr)
        return 2
    agent.save()
    if args.json:
        print(_dump(result))
        return 0
    t = agent.vectorbook.block(result.t_block_id) if agent.vectorbook else None
    print(f"[주요 메서드 2] CRM input > T block {result.t_block_id}" + (f" ({t.label})" if t else ""))
    print(f"  {result.mode_used.upper()} ({result.mode_requested} requested): {result.reason}")
    for g in result.groups:
        print(f"  group {g.cluster_block_id} {g.label}  size={g.size} best={g.best_similarity:.3f} mean={g.mean_similarity:.3f}")
        for h in g.hits:
            print(f"    {h.block_id:<12} {h.label} {fmt_money(h.price, h.currency)} sim={h.similarity:.3f}")
    for c in result.clusters:
        bonus = f" (+{c.affinity_bonus:.2f} learned)" if c.affinity_bonus else ""
        print(f"  cluster {c.block_id} {c.label}  sim={c.similarity:.3f}{bonus}  eligible {c.eligible}/{c.size}  price {fmt_money(c.price_min)}~{fmt_money(c.price_max)}")
    for w in result.warnings:
        print(f"  warn {w}")
    print("  evidence: crm-agent book evidence <block_id>")
    return 0


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="crm-agent", description="CRM agent: profiling, matching, targeting & searching, feedback loop")
    p.add_argument("-w", "--workspace", default=str(DEFAULT_WORKSPACE), help="workspace directory (default: data/workspace)")
    p.add_argument("--json", action="store_true", help="machine-readable output")
    p.add_argument("--llm", action="store_true", help="parse free-text inquiries with Claude (needs anthropic and the pinned account key, see llm-pin)")
    sub = p.add_subparsers(dest="command", required=True)

    s = sub.add_parser("init", help="create a workspace (optionally with the bundled sample dataset)")
    s.add_argument("--sample", action="store_true")
    s.add_argument("--force", action="store_true")
    s.set_defaults(func=cmd_init, needs_agent=False)

    s = sub.add_parser("llm-pin", help="pin Claude parsing to the company account key (prints its SHA-256 fingerprint)")
    s.add_argument("--env", help="environment variable holding the key (default: config llm_api_key_env)")
    s.add_argument("--save", action="store_true", help="store the fingerprint in the workspace config")
    s.set_defaults(func=cmd_llm_pin, needs_agent=False)

    s = sub.add_parser("admin", help="관리 화면: set the offer markup (제시용 가산 비율) in a browser")
    s.add_argument("--host", default="127.0.0.1", help="loopback address to bind (default 127.0.0.1)")
    s.add_argument("--port", type=int, default=8765)
    s.set_defaults(func=cmd_admin, needs_agent=False)

    sub.add_parser("status", help="show workspace status").set_defaults(func=cmd_status)

    s = sub.add_parser("profile", help="METHOD 1: build customer profiles and clusters")
    s.add_argument("-k", type=int, default=None)
    s.set_defaults(func=cmd_profile)

    s = sub.add_parser("analyze", help="auto auction analysis: cluster the vehicle feed")
    s.add_argument("-k", type=int, default=None)
    s.set_defaults(func=cmd_analyze)

    s = sub.add_parser("match", help="METHOD 2: customer clusters x vehicle clusters")
    s.add_argument("--top", type=int, default=3)
    s.set_defaults(func=cmd_match)

    s = sub.add_parser("target", help="METHOD 3: inquiry -> vector -> search -> dispatch")
    s.add_argument("--pending", action="store_true", help="process every inquiry with status=new")
    s.add_argument("--inquiry-id")
    s.add_argument("--customer")
    s.add_argument("--text", help="free-text inquiry (parsed by rules, or Claude with --llm)")
    s.add_argument("--no-dispatch", action="store_true")
    s.add_argument("--quiet", action="store_true")
    s.set_defaults(func=cmd_target)

    s = sub.add_parser("feedback", help="METHOD 4: record an outcome")
    s.add_argument("--customer", required=True)
    s.add_argument("--outcome", required=True, choices=["sent", "opened", "replied", "quoted", "purchased", "rejected", "ignored"])
    s.add_argument("--vehicle")
    s.add_argument("--inquiry")
    s.add_argument("--dispatch")
    s.add_argument("--score", type=float)
    s.add_argument("--note")
    s.set_defaults(func=cmd_feedback)

    sub.add_parser("report", help="METHOD 4: feedback metrics and recommendations").set_defaults(func=cmd_report)

    s = sub.add_parser("cycle", help="run one full cycle (re-cluster when due, target pending inquiries, report)")
    s.add_argument("--force-recluster", action="store_true")
    s.add_argument("--no-dispatch", action="store_true")
    s.set_defaults(func=cmd_cycle)

    s = sub.add_parser("recommend", help="reverse matching: customer clusters for a vehicle")
    s.add_argument("--vehicle", required=True)
    s.add_argument("--top", type=int, default=3)
    s.set_defaults(func=cmd_recommend)

    s = sub.add_parser("import", help="import JSON records into the workspace")
    s.add_argument("--customers")
    s.add_argument("--vehicles")
    s.add_argument("--inquiries")
    s.add_argument("--purchases")
    s.add_argument("--feedback")
    s.set_defaults(func=cmd_import)

    g = sub.add_parser("graph", help="VECTOR GRAPH: schema, export, validate, stats, push to Neo4j")
    gsub = g.add_subparsers(dest="graph_command", required=True)

    def _graph_opts(sp: argparse.ArgumentParser) -> argparse.ArgumentParser:
        sp.add_argument("--similar-k", type=int, default=5, help="kNN SIMILAR_TO edges per vehicle / profile (0 = none)")
        return sp

    s = gsub.add_parser("schema", help="print the vector graph schema")
    s.add_argument("--format", choices=["json", "cypher", "mermaid", "markdown"], default="json")
    s.add_argument("--out")
    s.set_defaults(func=cmd_graph_schema)

    s = _graph_opts(gsub.add_parser("export", help="write nodes.jsonl, edges.jsonl, schema.json, schema.cypher, summary.json"))
    s.add_argument("--out", required=True)
    s.add_argument("--precision", type=int, default=6, help="decimal places for embeddings")
    s.set_defaults(func=cmd_graph_export)

    _graph_opts(gsub.add_parser("validate", help="build the graph and validate it against the schema")).set_defaults(func=cmd_graph_validate)
    _graph_opts(gsub.add_parser("stats", help="node / edge / embedding counts")).set_defaults(func=cmd_graph_stats)

    s = _graph_opts(gsub.add_parser("push", help="load the graph into Neo4j (pip install crm-agent[graph])"))
    s.add_argument("--uri", default="neo4j://localhost:7687")
    s.add_argument("--user", default="neo4j")
    s.add_argument("--password", help="defaults to $NEO4J_PASSWORD")
    s.add_argument("--database")
    s.add_argument("--replace", action="store_true", help="delete existing nodes of schema labels first (snapshot load)")
    s.add_argument("--batch-size", type=int, default=500)
    s.set_defaults(func=cmd_graph_push)

    b = sub.add_parser("book", help="주요 메서드: vector book (cluster vectorization, evidence, CRM T-block calls)")
    bsub = b.add_subparsers(dest="book_command", required=True)
    s = bsub.add_parser("build", help="주요 메서드 1: CLUSTER VECTORIZATION > AUTO AUCTION ANALYSIS > vector book")
    s.add_argument("--reanalyze", action="store_true", help="re-run the auction analysis first")
    s.add_argument("-k", type=int, default=None)
    s.set_defaults(func=cmd_book_build)
    bsub.add_parser("status", help="vector book summary and staleness").set_defaults(func=cmd_book_status)
    s = bsub.add_parser("blocks", help="list blocks")
    s.add_argument("--kind", choices=["C", "A", "T"])
    s.add_argument("--limit", type=int, default=200)
    s.set_defaults(func=cmd_book_blocks)
    s = bsub.add_parser("evidence", help="주요 메서드 1: call the evidence (근거 데이터) of a block")
    s.add_argument("block_id")
    s.add_argument("--snapshot", action="store_true", help="evidence as recorded, without live lot status")
    s.add_argument("--limit", type=int, default=20, help="records to print")
    s.set_defaults(func=cmd_book_evidence)
    s = bsub.add_parser("call", help="주요 메서드 2: CRM input > T block > similarity block group or cluster call")
    s.add_argument("--inquiry-id")
    s.add_argument("--customer")
    s.add_argument("--text", help="free-text CRM input (needs --customer)")
    s.add_argument("--record", help="raw CRM record as JSON, e.g. '{\"body_types\": [\"van\"], \"budget_max\": 15000000}'")
    s.add_argument("--mode", choices=["auto", "group", "cluster"], default="auto")
    s.add_argument("--top", type=int, default=3)
    s.add_argument("--register", action="store_true", help="also store text/record input as a new inquiry")
    s.add_argument("--rebuild-if-stale", action="store_true")
    s.set_defaults(func=cmd_book_call)
    return p


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if not getattr(args, "needs_agent", True):
        return int(args.func(args))
    ws = Path(args.workspace)
    if not (ws / "vehicles.json").exists():
        print(f"workspace {ws} not found - run `crm-agent -w {ws} init --sample` first", file=sys.stderr)
        return 2
    config = None
    if args.llm:
        from .storage import Workspace

        config = Workspace(ws).load_config()
        config.use_llm = True
    agent = CRMAgent(ws, config=config)
    return int(args.func(agent, args))


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
