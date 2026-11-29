/**
 * Text form of an EvalReport for the terminal (`crm eval-search`; `--json` prints the report itself).
 * Aggregates and set ids only - the report carries no lot key and no inquiry text.
 */
import type { EvalReport } from "./harness.js";
import type { Estimate, GateOutcome } from "./metrics.js";

const f3 = (x: number | null | undefined): string => (x === null || x === undefined || !Number.isFinite(x) ? "-" : x.toFixed(3));
const pct = (x: number | null | undefined): string => (x === null || x === undefined || !Number.isFinite(x) ? "-" : `${(x * 100).toFixed(1)} %`);
const ci = (c: [number, number] | null): string => (c ? ` [${f3(c[0])}, ${f3(c[1])}]` : "");
const est = (e: Estimate, as: (x: number | null) => string = f3): string => `${as(e.value)}${e.ci ? ` [${as(e.ci[0])}, ${as(e.ci[1])}]` : ""}  n=${e.n}`;
const gateText = (o: GateOutcome): string =>
  `abs ${o.abs === null ? "none" : f3(o.abs)} · rel ${f3(o.rel)}: precision ${f3(o.precision)} · recall ${f3(o.recall)} · kept ${o.kept} · false-recommend ${pct(o.false_recommend)} · false-empty ${pct(o.false_empty)}`;

export function formatEvalReport(r: EvalReport): string {
  const out: string[] = [];
  const line = (s = "") => out.push(s);
  line(`eval-search · ${r.world.release_id} · ${r.world.date} · lots ${r.world.lots} (searchable ${r.world.searchable}, eligible ${r.world.eligible})`);
  line(`embedder ${r.world.embedder_fingerprint.slice(0, 19)}…${r.world.standin ? "  시험 T(stand-in) — 운영 인코더 수치가 아님" : ""}`);
  line(
    `set: ${r.set.inquiries} inquiries (gold ${r.set.gold} · silver ${r.set.silver} · gold+silver ${r.set.gold_silver}) · ${r.set.pairs} pairs · ` +
      `k ${r.config.k} · X3 k ${r.config.k_x3} · bootstrap B=${r.config.resamples} seed ${r.config.seed} (95 %, by inquiry)`,
  );
  line();
  line("retrieval (X3 hits)");
  line(`  nDCG@${r.config.k}        ${est(r.retrieval.ndcg)}`);
  line(`  Recall@${r.config.k}      ${est(r.retrieval.recall_k)}`);
  line(`  Recall@${r.config.k_x3}      ${est(r.retrieval.recall_x3)}`);
  line(`  MRR            ${est(r.retrieval.mrr)}`);
  line(`  P@${r.config.k}           ${est(r.retrieval.p_k)}`);
  line(`  ROC-AUC        pooled ${f3(r.retrieval.auc_pooled)} · within inquiry ${f3(r.retrieval.auc_within.mean)} (n=${r.retrieval.auc_within.n})`);
  line();
  line(`picks (${r.picks.total})`);
  line(`  wrong-model rate     ${est(r.picks.wrong_model_rate, pct)}   gate: 0 (request 4)`);
  line(`  below grade 3        ${est(r.picks.inexact_rate, pct)}`);
  line(`  empty-result rate    ${est(r.picks.empty_rate, pct)}`);
  const reasons = Object.entries(r.picks.empty_by_reason).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  if (reasons.length) line(`    by reason          ${reasons.map(([k, n]) => `${k} ${n}`).join(" · ")}`);
  line(`  false-recommend      ${est(r.picks.false_recommend, pct)}   (no relevant lot, something picked)`);
  line(`  false-empty          ${est(r.picks.false_empty, pct)}   (relevant lots exist, nothing picked)`);
  line();
  const g = r.threshold.configured;
  line(`search-score threshold (X3 similarity; gate = ${r.config.gate.scope === "fingerprint" ? "this fingerprint's row" : "default row"}, abs ${g.abs === null ? "보정 전" : f3(g.abs)} · rel ${f3(g.rel)})`);
  line(`  configured   precision ${f3(g.precision)}${ci(g.precision_ci)} (Wilson${ci(g.precision_wilson)}) · recall ${f3(g.recall)}${ci(g.recall_ci)}`);
  line(`               kept ${g.kept} · positives ${g.positives} · false-recommend ${pct(g.false_recommend)} · false-empty ${pct(g.false_empty)}`);
  line(`  suggested    ${r.threshold.suggested ? gateText(r.threshold.suggested) : "none meets the target"}`);
  line(`               (largest recall at precision ≥ ${f3(r.config.min_precision)} on every stricter abs, false-recommend ≤ ${pct(r.config.max_false_recommend)}; this set only)`);
  for (const o of r.threshold.sweep_top.slice(1)) line(`  other rel    ${gateText(o)}`);
  if (r.consistency.length) {
    line();
    line("consistency (paired queries vs their base)");
    for (const c of r.consistency) {
      line(
        `  ${c.variant.padEnd(12)} n=${c.pairs}  Jaccard@${r.config.k} ${f3(c.jaccard_mean)} (min ${f3(c.jaccard_min)}) · τ-b ${f3(c.tau_mean)} (min ${f3(c.tau_min)}) · ` +
          `top-1 family same ${pct(c.top1_family_same)} · |Δ top-1| ${f3(c.delta_top1_mean)} (max ${f3(c.delta_top1_max)})`,
      );
    }
  }
  line();
  line("strata (n < 30 = insufficient, monitor only)");
  for (const s of r.strata) {
    line(
      `  ${`${s.by}=${s.value}`.padEnd(26)} n=${String(s.n).padEnd(4)}${s.insufficient ? "*" : " "} nDCG ${f3(s.ndcg)} · Recall@${r.config.k_x3} ${f3(s.recall_x3)} · ` +
        `wrong-model ${pct(s.wrong_model_rate)} · empty ${pct(s.empty_rate)} · gate P ${f3(s.gate_precision)} R ${f3(s.gate_recall)}`,
    );
  }
  line();
  const c = r.coverage;
  const fields = Object.entries(c.unknown_fields).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  line(
    `coverage: graded hits ${c.judged_hits} · grade depends on an unknown field ${c.uncertain_hits}${fields.length ? ` (${fields.map(([k, n]) => `${k} ${n}`).join(", ")})` : ""} · ` +
      `unjudged gold hits ${c.unjudged_hits} · judged lots not in this snapshot ${c.missing_judged_keys} · inquiries without an intent scope ${c.no_intent_scope}`,
  );
  line("내부 매입 검토용 — 외부 공유 금지 (집계값과 세트 id 만, lot 식별자 · 문의 원문 없음)");
  return out.join("\n");
}
