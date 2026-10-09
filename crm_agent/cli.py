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


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="crm-agent", description="CRM agent: profiling, matching, targeting & searching, feedback loop")
    p.add_argument("-w", "--workspace", default=str(DEFAULT_WORKSPACE), help="workspace directory (default: data/workspace)")
    p.add_argument("--json", action="store_true", help="machine-readable output")
    p.add_argument("--llm", action="store_true", help="parse free-text inquiries with Claude (needs anthropic + ANTHROPIC_API_KEY)")
    sub = p.add_subparsers(dest="command", required=True)

    s = sub.add_parser("init", help="create a workspace (optionally with the bundled sample dataset)")
    s.add_argument("--sample", action="store_true")
    s.add_argument("--force", action="store_true")
    s.set_defaults(func=cmd_init, needs_agent=False)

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
