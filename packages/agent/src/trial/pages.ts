/**
 * Trial console screens (시험 콘솔), server-rendered: no scripts (CSP default-src 'none'),
 * every dynamic value escaped. Internal-only: they show internal prices and scores, so each
 * page carries the "내부 매입 검토용 — 외부 공유 금지" footer.
 */
import type { AgentConfig, Outcome } from "@crm/contracts";
import { esc } from "../admin/page.js";
import { SCHEMA_VERSION } from "../graph/schema.js";
import { fmtFixed, fmtInt, fmtMoney } from "../money.js";
import { quotePrice } from "../pricing.js";
import type { NotOfferedReason } from "../lot-price.js";
import type { FeedbackChanges, FeedbackReport } from "../v6/feedback.js";
import { inquiryConditions } from "../v6/requirements.js";
import type { AgentState } from "../v6/state.js";
import type { BookCallResult, Evidence, VectorBook } from "../v6/vectorbook.js";
import { ISSUE_LABELS, type TrialLot } from "./aaa-files.js";
import { codesText, conditionsText, hitDecisionText, hitScoreText, keysText, modeText, pickGroups, processSummary, QUEUE_LABELS, scopeText, thresholdText } from "./hits.js";
import { BASIS_LABELS, MAX_INQUIRY_CHARS, REASON_LABELS, RESULT_FILTERS, type InquiryRun, type LotDecision, type LotFilter, type Overview } from "./console.js";
import { STANDIN_LABEL, STANDIN_T_LABEL } from "./standin.js";
import type { TrialWorld } from "./world.js";

export const TABS: ReadonlyArray<readonly [string, string]> = [
  ["/", "개요"],
  ["/lots", "출품 차량"],
  ["/inquiry", "문의 시험"],
  ["/customers", "고객·매칭"],
  ["/feedback", "피드백"],
  ["/book", "벡터북"],
  ["/graph", "그래프"],
  ["/settings", "설정"],
];

export const OUTCOME_LABELS: Readonly<Record<Outcome, string>> = {
  sent: "보냄",
  opened: "열람",
  replied: "회신",
  quoted: "견적 요청",
  purchased: "구매",
  ignored: "무응답",
  rejected: "거절",
};

/** Shared with the trial web page (scripts/build-trial-page.mjs). */
export const TRIAL_CSS = `
:root { --bg:#f6f7f9; --card:#ffffff; --text:#1d2330; --muted:#5d6675; --line:#dde1e7; --accent:#2557d6; --on-accent:#ffffff; --ok:#1d7a46; --err:#b42318; --warn:#8a5a00; --chip:#eef1f6; }
@media (prefers-color-scheme: dark) {
  :root { --bg:#14171c; --card:#1d2129; --text:#e6e9ef; --muted:#9aa3b2; --line:#2e3440; --accent:#7aa2ff; --on-accent:#0b1020; --ok:#5fd394; --err:#ff8a7a; --warn:#f2c46b; --chip:#272c36; }
}
* { box-sizing:border-box; }
body { margin:0; background:var(--bg); color:var(--text); font:14px/1.5 system-ui, -apple-system, "Segoe UI", "Noto Sans KR", sans-serif; }
header { background:var(--card); border-bottom:1px solid var(--line); }
.top { max-width:1280px; margin:0 auto; padding:12px 16px 0; }
.top h1 { font-size:18px; margin:0; display:flex; flex-wrap:wrap; gap:8px; align-items:baseline; }
.badge { font-size:12px; font-weight:600; padding:2px 8px; border-radius:999px; border:1px solid var(--warn); color:var(--warn); }
.data { font-size:12.5px; color:var(--muted); margin-top:2px; word-break:break-all; }
nav { display:flex; gap:2px; overflow-x:auto; margin-top:8px; }
nav a { padding:8px 12px; color:var(--muted); text-decoration:none; border-bottom:2px solid transparent; white-space:nowrap; }
nav a.on { color:var(--text); border-bottom-color:var(--accent); font-weight:600; }
main { max-width:1280px; margin:0 auto; padding:16px 16px 32px; }
h2 { font-size:16px; margin:0 0 10px; }
h3 { font-size:14px; margin:14px 0 6px; }
a { color:var(--accent); }
.muted { color:var(--muted); }
.card { background:var(--card); border:1px solid var(--line); border-radius:10px; padding:16px; margin-top:14px; }
.tiles { display:grid; grid-template-columns:repeat(auto-fit, minmax(170px, 1fr)); gap:10px; }
.tile { background:var(--card); border:1px solid var(--line); border-radius:10px; padding:10px 12px; }
.tile .k { font-size:12px; color:var(--muted); }
.tile .v { font-size:22px; font-weight:700; font-variant-numeric:tabular-nums; }
.tile .s { font-size:12px; color:var(--muted); }
.table-wrap { overflow-x:auto; }
table { width:100%; border-collapse:collapse; }
th, td { text-align:left; padding:6px 8px; border-bottom:1px solid var(--line); vertical-align:top; }
th { font-size:12px; color:var(--muted); font-weight:600; white-space:nowrap; }
td.r, th.r { text-align:right; font-variant-numeric:tabular-nums; white-space:nowrap; }
.nowrap { white-space:nowrap; }
.mono { font-family:ui-monospace, Consolas, monospace; font-size:12px; word-break:break-all; }
.chip { display:inline-block; padding:1px 7px; margin:1px 2px 1px 0; border-radius:9px; background:var(--chip); font-size:12px; }
.chip.w { color:var(--err); }
.kv { display:grid; grid-template-columns:140px 1fr; gap:4px 12px; }
.kv b { color:var(--muted); font-weight:600; }
form.inline { display:flex; flex-wrap:wrap; gap:8px; align-items:end; }
form.stack { display:grid; gap:10px; max-width:760px; }
label { display:grid; gap:3px; font-size:12.5px; font-weight:600; }
input, select, textarea { font:inherit; padding:7px 9px; border:1px solid var(--line); border-radius:7px; background:var(--bg); color:var(--text); }
textarea { min-height:110px; width:100%; }
button { font:inherit; font-weight:600; padding:8px 14px; border:0; border-radius:7px; background:var(--accent); color:var(--on-accent); cursor:pointer; }
.check span { display:flex; gap:6px; align-items:center; font-weight:400; }
.check input { width:auto; }
button.sec { background:var(--chip); color:var(--text); border:1px solid var(--line); }
.banner { padding:9px 12px; border-radius:8px; margin-top:14px; border:1px solid currentColor; }
.ok { color:var(--ok); } .err { color:var(--err); } .warn { color:var(--warn); }
pre { white-space:pre-wrap; background:var(--bg); border:1px solid var(--line); border-radius:8px; padding:10px; font-size:13px; }
.pager { display:flex; gap:10px; align-items:center; margin-top:10px; }
footer { max-width:1280px; margin:0 auto; padding:0 16px 24px; font-size:12px; color:var(--muted); }
.row4 { display:grid; grid-template-columns:repeat(auto-fit, minmax(120px, 1fr)); gap:8px; }
.row4 input, .row4 select, form.stack select { width:100%; min-width:0; }
form.stack button { justify-self:start; }
.grid2 { display:grid; grid-template-columns:repeat(auto-fit, minmax(320px, 1fr)); gap:14px; }
@media (max-width:640px) { .kv { grid-template-columns:110px 1fr; } }`;

// ------------------------------------------------------------------ formatting

const man = (x: number | null | undefined): string => (x === null || x === undefined ? "—" : `${fmtInt(x)}만`);
const won = (x: number | null | undefined): string => (x === null || x === undefined ? "—" : fmtMoney(x, "KRW"));
const km = (x: number | null | undefined): string => (x === null || x === undefined ? "—" : fmtInt(x));
const num = (x: number | null | undefined, d = 3): string => (x === null || x === undefined || !Number.isFinite(x) ? "—" : fmtFixed(x, d));
const short = (id: string | null | undefined): string => (id ? id.slice(0, 12) : "—");
const lotHref = (key: string): string => `/lot?key=${encodeURIComponent(key)}`;
const placeOf = (l: TrialLot): string => [l.round ? `${l.round}회` : null, l.lane, l.entry_no].filter(Boolean).join(" ");

export function decisionText(d: LotDecision): string {
  if (d.offer_price !== null) return `${won(d.offer_price)} (${BASIS_LABELS[d.auction_result!]} × 가산)`;
  return d.reason ? REASON_LABELS[d.reason] : "—";
}

function resultText(l: TrialLot): string {
  if (!l.result) return "경매 전";
  if (l.result === "낙찰") return l.hammer_manwon !== null ? `낙찰 ${man(l.hammer_manwon)}` : `낙찰 · ${l.result_note ?? "금액 비공개"}`;
  if (l.result === "유찰") return l.hope_manwon !== null ? `유찰 · 희망 ${man(l.hope_manwon)}` : "유찰 · 희망가 없음";
  return l.result + (l.result_note ? ` (${l.result_note})` : "");
}

function vectorText(w: TrialWorld): string {
  if (w.vector_source === "v6") return "v6 실제 V·C·O·N·S + 시험 T";
  if (w.vector_source === "mixed") return "일부 v6 실제 + 나머지 시험 대체";
  return STANDIN_LABEL;
}

const select = (name: string, options: ReadonlyArray<readonly [string, string]>, current: string | undefined, all?: string): string =>
  `<select name="${esc(name)}">${all !== undefined ? `<option value="">${esc(all)}</option>` : ""}${options
    .map(([v, label]) => `<option value="${esc(v)}"${v === current ? " selected" : ""}>${esc(label)}</option>`)
    .join("")}</select>`;

const tiles = (items: ReadonlyArray<readonly [string, string, string]>): string =>
  `<div class="tiles">${items.map(([k, v, s]) => `<div class="tile"><div class="k">${esc(k)}</div><div class="v">${esc(v)}</div><div class="s">${esc(s)}</div></div>`).join("")}</div>`;

const banner = (b: { kind: "ok" | "err" | "warn"; text: string } | null | undefined): string =>
  b ? `<p class="banner ${b.kind}" role="${b.kind === "err" ? "alert" : "status"}">${esc(b.text)}</p>` : "";

export interface ShellInput {
  world: TrialWorld;
  tab: string;
  title: string;
  body: string;
  banner?: { kind: "ok" | "err" | "warn"; text: string } | null;
}

export function shell(p: ShellInput): string {
  const w = p.world;
  const nav = TABS.map(([href, label]) => `<a href="${href}"${href === p.tab ? ' class="on" aria-current="page"' : ""}>${esc(label)}</a>`).join("");
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(p.title)} — CRM 시험 콘솔</title>
<style>${TRIAL_CSS}</style>
</head>
<body>
<header><div class="top">
<h1>CRM 시험 콘솔 <span class="badge">시험버전 · 발송하지 않음</span></h1>
<div class="data">AUTO AUCTION ANALYSIS 경매일 <b>${esc(w.day.date)}</b> · 코드북 ${esc(w.day.codebook_version ?? "?")} · 인코더 ${esc(w.day.encoder_version ?? "?")} · 벡터: ${esc(vectorText(w))} · 릴리스 <span class="mono">${esc(w.release.release_id)}</span></div>
<nav aria-label="화면">${nav}</nav>
</div></header>
<main>
${banner(p.banner)}
${p.body}
</main>
<footer>내부 매입 검토용 — 외부 공유 금지 · 시험버전: 발송하지 않습니다 · ${esc(STANDIN_T_LABEL)}${w.vector_source !== "v6" ? ` · ${esc(STANDIN_LABEL)}` : ""}</footer>
</body>
</html>
`;
}

// ------------------------------------------------------------------ 개요

export function overviewBody(w: TrialWorld, o: Overview): string {
  const est = (w.day.summary.estimate ?? {}) as { n?: number; mdape?: number | null; within10?: number | null };
  const files = w.day.files.map((f) => `<tr><td class="mono">${esc(f.name)}</td><td>${esc(f.kind)}</td><td class="r">${fmtInt(f.bytes)}</td><td class="r">${fmtInt(f.rows)}</td></tr>`).join("");
  const list = (rows: Array<[string, number]>, label: (k: string) => string) =>
    rows.length ? `<table><tbody>${rows.map(([k, n]) => `<tr><td>${esc(label(k))}</td><td class="r">${fmtInt(n)}</td></tr>`).join("")}</tbody></table>` : '<p class="muted">없음</p>';
  return `
${tiles([
  ["출품", `${fmtInt(o.total)}대`, o.by_site.map(([s, n]) => `${s} ${n}`).join(" · ")],
  ["CRM 검색 대상", `${fmtInt(o.searchable)}대`, "연식·제조사·차종이 있는 출품"],
  ["제시 가능", `${fmtInt(o.offerable)}대`, `가산 비율 ${fmtFixed(o.markup, 2)} 기준`],
  ["실제 v6 벡터", `${fmtInt(o.real_vectors)}대`, w.day.files.some((f) => f.kind === "lot_norm") ? "lot_norm + nodes" : "벡터 파일 없음 → 시험 대체"],
  ["VIN 없음", `${fmtInt(o.missing_chain)}대`, "결측 사슬 — 차량 군집 제외"],
  ["인코더 예측 오차", est.mdape !== null && est.mdape !== undefined ? `${fmtFixed(est.mdape * 100, 1)}%` : "—", `MdAPE · n=${est.n ?? 0}`],
])}
<div class="grid2">
<section class="card"><h2>결과별</h2>${list(o.by_result, (k) => k)}</section>
<section class="card"><h2>제시하지 않는 이유</h2>${list(o.by_reason, (k) => REASON_LABELS[k as NotOfferedReason] ?? k)}
<p class="muted">수집기에 자사 낙찰 여부·실거래가 종류 칸이 아직 없어 낙찰 차는 제시하지 않습니다 (PRD §3 D8).</p></section>
<section class="card"><h2>데이터 점검</h2>${list(o.by_issue, (k) => ISSUE_LABELS[k as keyof typeof ISSUE_LABELS] ?? k)}</section>
</div>
<section class="card"><h2>읽은 파일</h2>
<div class="table-wrap"><table><thead><tr><th>파일</th><th>종류</th><th class="r">바이트</th><th class="r">행</th></tr></thead><tbody>${files}</tbody></table></div>
<p class="muted">폴더 <span class="mono">${esc(w.dir)}</span> · 경매일 ${w.dates.map((d) => esc(d)).join(", ")} (다른 날짜: <span class="mono">crm trial --date YYYY-MM-DD</span>)</p>
${w.ignored.length ? `<h3>읽지 않은 파일</h3><ul>${w.ignored.map((n) => `<li class="mono">${esc(n)}</li>`).join("")}</ul>` : ""}
${w.day.warnings.length ? `<h3>주의</h3><ul>${w.day.warnings.map((x) => `<li class="warn">${esc(x)}</li>`).join("")}</ul>` : ""}
</section>
<section class="card"><h2>시험 순서</h2>
<ol>
<li><a href="/customers">고객·매칭</a>에서 시험 고객을 추가합니다 (또는 <span class="mono">crm --pglite &lt;dir&gt; import-workspace data/sample</span>).</li>
<li><a href="/inquiry">문의 시험</a>에 고객별 문의를 넣어 METHOD 3 결과를 봅니다 — 발송하지 않습니다. 저장한 문의는 고객 이력이 됩니다.</li>
<li><a href="/customers">고객·매칭</a>에서 프로파일링(METHOD 1)과 차량 군집·매칭(METHOD 2)을 실행합니다.</li>
<li><a href="/feedback">피드백</a>에 반응을 기록해 METHOD 4 변화를 봅니다.</li>
<li><a href="/book">벡터북</a>과 <a href="/graph">그래프</a>를 만듭니다.</li>
</ol></section>`;
}

// ------------------------------------------------------------------ 출품 차량

export function lotsBody(f: LotFilter, v: { rows: Array<{ lot: TrialLot; decision: LotDecision }>; total: number; page: number; pages: number; makers: string[]; sites: string[] }): string {
  const decisions: Array<[string, string]> = [["offer", "제시 가능"], ...(Object.entries(REASON_LABELS) as Array<[string, string]>)];
  const rows = v.rows
    .map(({ lot: l, decision: d }) => {
      const est = l.estimate?.pred_manwon ?? null;
      return `<tr>
<td class="nowrap">${esc(l.site)}</td>
<td class="nowrap">${esc(placeOf(l))}</td>
<td><a href="${esc(lotHref(l.lot_key))}">${esc(l.name)}</a>${l.issues.length ? ` <span class="chip w" title="${esc(l.issues.map((i) => ISSUE_LABELS[i]).join(", "))}">점검 ${l.issues.length}</span>` : ""}</td>
<td class="r">${esc(l.year ?? "—")}</td>
<td class="r">${km(l.km)}</td>
<td class="r">${man(l.start_manwon)}</td>
<td class="nowrap">${esc(resultText(l))}</td>
<td class="r">${man(est)}</td>
<td class="r">${esc(l.grade ?? "?")}</td>
<td>${esc(decisionText(d))}${d.searchable ? "" : ' <span class="chip w">검색 제외</span>'}</td>
<td>${l.vector_source === "v6" ? "v6" : "대체"}</td>
</tr>`;
    })
    .join("\n");
  const qs = (page: number) => {
    const u = new URLSearchParams();
    for (const [k, x] of Object.entries({ site: f.site, result: f.result, decision: f.decision, maker: f.maker, q: f.q })) if (x) u.set(k, x);
    u.set("page", String(page));
    return `/lots?${u.toString()}`;
  };
  return `<section class="card">
<form class="inline" method="get" action="/lots">
<label>회사 ${select("site", v.sites.map((s) => [s, s] as const), f.site, "전체")}</label>
<label>결과 ${select("result", RESULT_FILTERS.map((r) => [r, r] as const), f.result, "전체")}</label>
<label>CRM 판정 ${select("decision", decisions, f.decision, "전체")}</label>
<label>제조사 ${select("maker", v.makers.map((m) => [m, m] as const), f.maker, "전체")}</label>
<label>검색어 <input name="q" value="${esc(f.q ?? "")}" maxlength="80" placeholder="차량명·출품번호"></label>
<button type="submit">적용</button> <a href="/lots">초기화</a>
</form>
<p class="muted">${fmtInt(v.total)}대 · ${v.page}/${v.pages}쪽 · 가격 단위 만원(제시 가격은 원) · 시작가는 분석·고객 안내에 쓰지 않습니다</p>
<div class="table-wrap"><table>
<thead><tr><th>회사</th><th>출품</th><th>차량</th><th class="r">연식</th><th class="r">주행(km)</th><th class="r">시작가</th><th>결과</th><th class="r">예측 시세</th><th class="r">사고 등급</th><th>CRM 판정 (제시 가격)</th><th>벡터</th></tr></thead>
<tbody>${rows || '<tr><td colspan="11" class="muted">조건에 맞는 출품이 없습니다</td></tr>'}</tbody>
</table></div>
<div class="pager">${v.page > 1 ? `<a href="${esc(qs(v.page - 1))}">← 이전</a>` : ""}${v.page < v.pages ? `<a href="${esc(qs(v.page + 1))}">다음 →</a>` : ""}</div>
</section>`;
}

// ------------------------------------------------------------------ 차량 상세

export interface LotView {
  lot: TrialLot;
  /** Kit 0.12.10: its VIS from AAA's lot_norm (null without one). With a VIS the page hides VIN 1-11 - never both. */
  vis?: string | null;
  decision: LotDecision;
  markup: number;
  norms: Array<{ block: string; norm: number }>;
  similar: Array<{ lot: TrialLot; score: number; decision: LotDecision }>;
  clusterSize: number | null;
}

export function lotBody(v: LotView): string {
  const l = v.lot;
  const d = v.decision;
  const kv = (rows: Array<[string, string]>) => `<div class="kv">${rows.map(([k, x]) => `<b>${esc(k)}</b><span>${x}</span>`).join("")}</div>`;
  const nodes = l.nodes
    ? (["w", "d", "i", "c", "o"] as const).map((k) => `<span class="chip mono" title="${esc(l.nodes![k])}">${k.toUpperCase()} ${esc(short(l.nodes![k]))}</span>`).join("")
    : "—";
  const comps = (l.estimate?.comps ?? [])
    .map((c) => `<tr><td>${esc(c.name ?? "")}</td><td class="r">${esc(c.year ?? "")}</td><td class="r">${km(c.km)}</td><td class="r">${man(c.start)}</td><td class="r">${man(c.hammer)}</td><td class="r">${num(c.score)}</td><td class="nowrap">${esc(c.date ?? "")}</td></tr>`)
    .join("");
  const similar = v.similar
    .map((s) => `<tr><td><a href="${esc(lotHref(s.lot.lot_key))}">${esc(s.lot.name)}</a></td><td>${esc(s.lot.site)}</td><td class="r">${esc(s.lot.year ?? "")}</td><td class="r">${km(s.lot.km)}</td><td>${esc(resultText(s.lot))}</td><td>${esc(decisionText(s.decision))}</td><td class="r">${num(s.score)}</td></tr>`)
    .join("");
  return `<p><a href="/lots">← 출품 차량</a></p>
<div class="grid2">
<section class="card"><h2>${esc(l.name)}</h2>
${kv([
  ["회사·출품", esc(`${l.site} ${l.venue ?? ""} ${placeOf(l)}`)],
  ["VIS (차량 식별키)", v.vis ? `<span class="mono">${esc(v.vis)}</span>` : `<span class="mono">—</span> <span class="muted">시험 자료에 VIN 10~17자리가 없음</span>`],
  ["lot_key", `<span class="mono">${esc(l.lot_key)}</span>`],
  // VIN 1-11 with the VIS would be the whole VIN: only one of them is shown
  ["VIN (1~11)", v.vis ? `<span class="muted">VIS 가 있어 보이지 않음</span>` : `<span class="mono">${esc(l.vin11 ?? "없음")}</span>`],
  ["제조사·차종", esc([l.maker, l.family, l.gen, l.trim].filter(Boolean).join(" · ") || "—")],
  ["연식·주행", esc(`${l.year ?? "연식 미상"} · ${l.km !== null ? `${fmtInt(l.km)} km` : "주행 미상"}`)],
  ["연료·변속·차종", esc([l.fuel_label, l.transmission_label, l.body_label].filter(Boolean).join(" · ") || "—")],
  ["배기량·인승", esc(`${l.cc ? `${fmtInt(l.cc)}cc` : "—"} · ${l.seats ? `${l.seats}인승` : "—"}`)],
  ["점검", l.issues.length ? l.issues.map((i) => `<span class="chip w">${esc(ISSUE_LABELS[i])}</span>`).join("") : "없음"],
])}
</section>
<section class="card"><h2>가격·결과 (만원, 내부)</h2>
${kv([
  ["시작가", esc(man(l.start_manwon))],
  ["결과", esc(resultText(l))],
  ["가격 상태(원문)", esc(l.price_status_raw ?? "—")],
  ["희망가", esc(man(l.hope_manwon))],
  ["예측 시세", esc(l.estimate ? `${man(l.estimate.pred_manwon)} · 단계 ${l.estimate.stage ?? "—"} · k=${l.estimate.k ?? "—"}${l.estimate.ape !== null ? ` · 오차 ${fmtFixed(l.estimate.ape * 100, 1)}%` : ""}` : "없음")],
])}
<h3>CRM 판정</h3>
${kv([
  ["적용 가격", esc(d.applied_price !== null ? `${won(d.applied_price)} (${BASIS_LABELS[d.auction_result!]})` : "—")],
  ["가산 비율", esc(fmtFixed(v.markup, 2))],
  ["제시 가격", d.offer_price !== null ? `<b>${esc(won(d.offer_price))}</b>` : esc(d.reason ? REASON_LABELS[d.reason] : "—")],
  ["METHOD 3 검색", esc(d.searchable ? "대상" : "제외 (연식·제조사·차종 중 없음)")],
])}
</section>
<section class="card"><h2>사고·상태</h2>
${kv([
  ["사고 등급", esc(l.grade === null ? "미상" : `${l.grade}${l.grade_coarse ? " (목록 구분)" : ""}`)],
  ["법정 사고", esc(l.legal === null ? "—" : l.legal ? "있음" : "없음")],
  ["현재 골격 손상", esc(l.frame_now === null ? "—" : l.frame_now ? "있음" : "없음")],
  ["오토벨 배지", esc(l.status_badge ?? "—")],
  ["플래그", l.flags.map((x) => `<span class="chip">${esc(x)}</span>`).join("") || "—"],
  ["이상값", l.anomalies.map((x) => `<span class="chip w">${esc(x)}</span>`).join("") || "—"],
  ["옵션", l.options.map((o) => `<span class="chip" title="${esc(o.code)}">${esc(o.label)}</span>`).join("") || "—"],
  ["수리 부위", l.parts.map((p) => `<span class="chip" title="${esc(p.code)}">${esc(p.label)}${p.value !== null ? ` ${fmtFixed(p.value, 2)}` : ""}</span>`).join("") || "—"],
])}
</section>
<section class="card"><h2>노드·벡터</h2>
${kv([
  ["노드 W·D·I·C·O", nodes],
  ["차량 군집 (D)", esc(l.missing_chain ? "VIN 없음 — 결측 사슬, 군집 제외" : v.clusterSize !== null ? `같은 D 노드 ${v.clusterSize}대` : "—")],
  ["인코더 블록", esc(l.blocks.join(" · ") || "—")],
  ["벡터", esc(l.vector_source === "v6" ? "v6 실제 V·C·O·N·S + 시험 T" : STANDIN_LABEL)],
])}
${v.norms.length ? `<table><thead><tr><th>블록</th><th class="r">크기(L2)</th></tr></thead><tbody>${v.norms.map((n) => `<tr><td>${esc(n.block)}</td><td class="r">${num(n.norm)}</td></tr>`).join("")}</tbody></table>` : '<p class="muted">검색 대상이 아닌 출품이라 CRM 벡터를 만들지 않았습니다.</p>'}
</section>
</div>
<section class="card"><h2>인코더 비교 사례 (예측 시세 근거)</h2>
${comps ? `<div class="table-wrap"><table><thead><tr><th>차량</th><th class="r">연식</th><th class="r">주행</th><th class="r">시작가</th><th class="r">낙찰가</th><th class="r">점수</th><th>경매일</th></tr></thead><tbody>${comps}</tbody></table></div>` : '<p class="muted">없음</p>'}
</section>
<section class="card"><h2>비슷한 출품 (같은 날, value 가중치)</h2>
${similar ? `<div class="table-wrap"><table><thead><tr><th>차량</th><th>회사</th><th class="r">연식</th><th class="r">주행</th><th>결과</th><th>CRM 판정</th><th class="r">점수</th></tr></thead><tbody>${similar}</tbody></table></div>` : '<p class="muted">검색 대상이 아닌 출품입니다</p>'}
<p><a href="/feedback?lot=${esc(encodeURIComponent(l.lot_key))}">이 차량에 고객 반응 기록 (METHOD 4)</a></p>
</section>`;
}

// ------------------------------------------------------------------ 문의 시험

type CustomerRow = { customer: { customer_id: string; country: string | null; language: string; channel: string; tier: string | null; quote_currency: string | null }; inquiries: number; cluster_id: number | null };

const customerOptions = (customers: readonly CustomerRow[]): Array<[string, string]> =>
  customers.map((c) => [c.customer.customer_id, `${c.customer.customer_id} · ${c.customer.country ?? "?"} · ${c.customer.language} · ${c.customer.channel} · ${c.customer.quote_currency ?? "견적 통화: 문의 기준"}`]);

export function inquiryBody(p: { csrf: string; cfg?: AgentConfig; customers: readonly CustomerRow[]; customerId?: string; text?: string; save?: boolean; run?: InquiryRun | null; byKey: ReadonlyMap<string, TrialLot> }): string {
  const form = `<section class="card"><h2>문의 시험 (METHOD 3, 발송 안 함)</h2>
${p.customers.length ? "" : '<p class="warn">고객이 없습니다 — <a href="/customers">고객·매칭</a>에서 시험 고객을 먼저 추가하세요.</p>'}
<form class="stack" method="post" action="/inquiry">
<input type="hidden" name="csrf" value="${esc(p.csrf)}">
<label>고객 ${select("customer_id", customerOptions(p.customers), p.customerId)}</label>
<label>문의 (한국어·영어, ${MAX_INQUIRY_CHARS}자까지)<textarea name="text" maxlength="${MAX_INQUIRY_CHARS}" required placeholder="예: 쏘렌토 디젤 2020년식 이상, 예산 4000만원, 주행 8만km 이하">${esc(p.text ?? "")}</textarea></label>
<label class="check"><span><input type="checkbox" name="save" value="1"${p.save === false ? "" : " checked"}> 이 문의를 고객 이력으로 저장 (시험 DB — METHOD 1 프로파일링에 쓰임, 발송 없음)</span></label>
<button type="submit">검색</button>
</form>
<p class="muted">규칙 파서로 조건을 읽고, 시험 T 로 이 날짜의 출품을 검색합니다. 개인정보를 지운 문장만 벡터로 만듭니다. 결과는 저장하지 않고 아무에게도 보내지 않습니다.</p>
</section>`;
  const r = p.run;
  if (!r) return form;
  const q = r.inquiry;
  const res = r.result;
  const quoted = (krw: number): string => {
    if (r.currency === "KRW" || !p.cfg) return won(krw);
    return `${fmtMoney(quotePrice(krw, r.currency, p.cfg), r.currency)} (${won(krw)})`;
  };
  // picks grouped 차종·세대 > 하위군 as the customer message numbers them, with the clusters as chips (names internal)
  const PICK_COLS = 12;
  const picks = pickGroups(res)
    .map((g) => {
      const head = `<tr><td colspan="${PICK_COLS}"><b>■ ${esc(g.title)}</b>${g.group.group?.source === "crm-recompute" ? ' <span class="muted">(CRM 재계산)</span>' : ""}</td></tr>`;
      return (
        head +
        g.subs
          .map(
            (s) =>
              (s.label ? `<tr><td></td><td colspan="${PICK_COLS - 1}" class="muted">▸ 하위군 ${esc(s.label)}</td></tr>` : "") +
              s.picks
                .map(({ n, rank, lot: x }) => {
                  const l = p.byKey.get(x.lot_key);
                  const clusters = (x.group?.clusters ?? []).map((c) => `<span class="chip" title="클러스터 ${esc(c.id)}">${esc(c.name || `#${c.id}`)}${c.customer_label ? ` (고객 표시: ${esc(c.customer_label)})` : ""}</span>`).join("") || "—";
                  return `<tr><td class="r">${n}</td><td class="r">${rank}</td><td class="mono">${esc(x.vis ?? "—")}</td><td><a href="${esc(lotHref(x.lot_key))}">${esc(l?.name ?? x.label)}</a><div class="muted">${esc(l ? `${l.site} ${placeOf(l)} · ${l.year ?? ""} · ${km(l.km)} km · ${resultText(l)}` : x.lot_key)}</div></td><td>${clusters}</td><td class="r"><b>${esc(quoted(x.offer_price))}</b></td><td class="r">${num(x.search_score)}</td><td class="r">${num(x.profile_similarity)}</td><td class="r">${num(x.affinity_bonus)}</td><td class="r">${num(x.boost)}</td><td class="r">${num(x.score)}</td><td>${x.judgment ? `<span class="chip">판정 ${esc(x.judgment)}</span>` : ""}${x.reasons.map((t) => `<span class="chip">${esc(t)}</span>`).join("")}</td></tr>`;
                })
                .join(""),
          )
          .join("")
      );
    })
    .join("");
  const hits = r.hits
    .map((x) => {
      const l = p.byKey.get(x.lot_key);
      const cls = x.decision.kind === "pick" ? ' class="ok"' : "";
      const node = x.node ? `${esc(x.node)}${x.group_source === "crm-recompute" ? ' <span class="muted">(CRM 재계산)</span>' : ""}` : "—";
      const sub = `${esc(x.sub ?? "—")}${x.clusters.length ? `<div>${x.clusters.map((c) => `<span class="chip">${esc(c)}</span>`).join("")}</div>` : ""}`;
      return `<tr><td class="r">${x.rank}</td><td class="mono">${esc(x.vis ?? "—")}</td><td><a href="${esc(lotHref(x.lot_key))}">${esc(l?.name ?? x.lot_key)}</a><div class="muted">${esc(l ? `${l.site} ${placeOf(l)}` : "")}</div></td><td>${node}</td><td>${sub}</td><td class="r">${esc(l?.year ?? "—")}</td><td class="r">${km(l?.km)}</td><td>${esc(l?.fuel_label ?? "—")}</td><td>${esc(x.judgment ?? "—")}</td><td>${esc(l ? resultText(l) : "—")}</td><td class="r">${man(l?.estimate?.pred_manwon)}</td><td class="r">${esc(hitScoreText(x, num))}</td><td${cls}>${esc(hitDecisionText(x.decision, REASON_LABELS))}</td></tr>`;
    })
    .join("");
  const proc = r.process;
  const process = proc
    ? `<section class="card"><h2>4.1 탐색 단계</h2>
${processSummary(proc, { threshold: res.threshold }).map((t) => `<p>${esc(t)}</p>`).join("\n")}
<h3>1차 분류 — ${esc(proc.chain === "G" ? "제조사 > 차종 > 세대" : "W > D > I")} (남긴 노드 ${proc.stage1.length}개)</h3>
${proc.stage1.length ? `<div class="table-wrap"><table><thead><tr><th>층</th><th>노드</th><th class="r">T cos</th><th class="r">차량</th></tr></thead><tbody>${proc.stage1.map((x) => `<tr><td>${esc(x.layer)}</td><td title="${esc(x.node)}">${esc(x.label ?? short(x.node))}</td><td class="r">${num(x.cos)}</td><td class="r">${x.n}</td></tr>`).join("")}</tbody></table></div>` : '<p class="muted">없음</p>'}
<h3>2차 — C 블록 유사도 (C 노드 ${proc.stage2.length}개)</h3>
${proc.stage2.length ? `<div class="table-wrap"><table><thead><tr><th>C 값</th><th class="r">s_C</th><th class="r">차량</th></tr></thead><tbody>${proc.stage2.map((x) => `<tr><td title="${esc(x.c_node)}">${esc(codesText(x.codes) || short(x.c_node))}</td><td class="r">${num(x.s_c)}</td><td class="r">${x.n}</td></tr>`).join("")}</tbody></table></div>` : '<p class="muted">없음</p>'}
<p class="muted">시험 T 는 해시 값이라 1차 cos 는 참고용입니다. VIN 이 없는 출품(KOLON 날짜)은 제조사 &gt; 차종 &gt; 세대 사슬(G)이 1차 분류를 맡습니다. 내부 확인용 — 고객에게 보내지 않습니다.</p>
</section>`
    : "";
  const routes = r.routes.map((x) => `<tr><td class="mono">${esc(x.customer_id)}</td><td>${esc(x.channel ?? "—")}</td><td>${esc(x.currency ?? "—")}</td><td>${esc(x.queued ? QUEUE_LABELS[x.queued as keyof typeof QUEUE_LABELS] ?? x.queued : "승인 대기 — CRM 에서 승인해야 보냄 (시험이라 저장·발송 안 함)")}</td></tr>`).join("");
  const f = r.filters;
  return `${form}
<section class="card"><h2>읽은 조건</h2>
<div class="kv">
<b>제조사</b><span>${esc(q.makes.join(", ") || "—")}</span>
<b>차종</b><span>${esc(q.models.join(", ") || "—")}</span>
<b>연식</b><span>${esc(q.year_min || q.year_max ? `${q.year_min ?? ""} ~ ${q.year_max ?? ""}` : "—")}</span>
<b>예산</b><span>${esc(q.budget_min !== null || q.budget_max !== null ? `${q.budget_min !== null ? won(q.budget_min) : ""} ~ ${q.budget_max !== null ? won(q.budget_max) : ""} (${q.currency})` : "—")}</span>
<b>주행</b><span>${esc(q.mileage_max !== null ? `${fmtInt(q.mileage_max)} km 이하` : "—")}</span>
<b>연료·차체·변속</b><span>${esc([...q.fuels, ...q.body_types, ...q.transmissions].join(", ") || "—")}</span>
<b>색상·옵션·인승·사고</b><span>${esc(conditionsText(inquiryConditions(q)))}</span>
<b>검색 방식</b><span>${esc(modeText(res))}</span>
<b>차종·세대 키</b><span>${esc(keysText(q))}</span>
<b>차종 범위</b><span>${esc(scopeText(res.scope))}</span>
<b>검색 점수 기준</b><span>${esc(thresholdText(res.threshold, (x) => fmtFixed(x, 3)))}</span>
<b>언어</b><span>${esc(res.language)}${res.handoff ? " — 한국어·영어가 아니라 영업 담당자에게 넘김" : ""}</span>
<b>견적 통화</b><span>${esc(r.currency === "KRW" ? "KRW (기본)" : `${r.currency} — 원화 제시 가격을 환산, 원화를 함께 표시`)}</span>
<b>X2 필터</b><span>${esc(`적용 가격 ${f.applied_price_min_manwon != null ? `${fmtInt(Math.round(f.applied_price_min_manwon))}만` : ""} ~ ${f.applied_price_max_manwon != null ? `${fmtInt(Math.round(f.applied_price_max_manwon))}만` : ""} · 연식 ${f.year_min ?? ""} ~ ${f.year_max ?? ""} · 주행 ${f.mileage_max_km != null ? `${fmtInt(Math.round(f.mileage_max_km))} km 이하` : "—"}`)}</span>
</div>
${res.warnings.length ? `<h3>버전 관측 (경고만)</h3><ul>${res.warnings.map((x) => `<li class="warn">${esc(x.code)} — ${esc(x.detail)}</li>`).join("")}</ul>` : ""}
</section>
${process}
<section class="card"><h2>추천 ${res.lots.length}대 — 차종·세대 &gt; 하위군${res.relaxed ? " (조건을 모두 만족하는 차가 없어 완화한 결과 — 내부 확인용)" : ""}</h2>
${picks ? `<div class="table-wrap"><table><thead><tr><th class="r">#</th><th class="r">순위</th><th>VIS</th><th>차량</th><th>클러스터</th><th class="r">제시 가격</th><th class="r">검색</th><th class="r">선호</th><th class="r">학습 보정</th><th class="r">반응 가점</th><th class="r">점수</th><th>근거</th></tr></thead><tbody>${picks}</tbody></table></div><p class="muted"># = 고객 메시지의 번호(차종·세대 &gt; 하위군 순서), 순위 = CRM 점수 순위, VIS = 차량 식별키(VIN 10~17자리, 없으면 —). 클러스터 이름은 내부용 — 고객 메시지에는 주인이 정한 고객 표시만 나갑니다.</p>` : '<p class="muted">추천할 출품이 없습니다 — 영업 담당자에게 알리고 아무것도 보내지 않습니다 (FR-6.4).</p>'}
</section>
<section class="card"><h2>검색 결과 ${r.hits.length}대 — 가격 판정 전 (X3 순서)</h2>
<p class="muted">검색이 돌려준 출품 전부와 CRM 판정입니다(제외 ${res.excluded.length}대). 예측 시세가 없는 경매 전 차량도 여기서 검색 결과를 확인할 수 있습니다. 내부 확인용 — 고객에게 보내지 않습니다.</p>
${hits ? `<div class="table-wrap"><table><thead><tr><th class="r">순위</th><th>VIS</th><th>차량</th><th>차종·세대</th><th>하위군</th><th class="r">연식</th><th class="r">주행(km)</th><th>연료</th><th>판정</th><th>결과</th><th class="r">예측 시세</th><th class="r">검색 점수</th><th>CRM 판정</th></tr></thead><tbody>${hits}</tbody></table></div>` : '<p class="muted">검색 결과가 없습니다 — X2 필터(연식·주행·가격)를 통과한 출품이 없습니다.</p>'}
</section>
<section class="card"><h2>받는 사람 (미리보기 — 발송하지 않음)</h2>
<p class="muted">경매 출품 차량 정보·사진은 CRM 관리 화면의 발송 승인에서 사람이 승인한 뒤에만 보냅니다(PRD Q24).</p>
${routes ? `<div class="table-wrap"><table><thead><tr><th>고객</th><th>채널</th><th>견적 통화</th><th>처리</th></tr></thead><tbody>${routes}</tbody></table></div>` : '<p class="muted">없음</p>'}
${r.preview ? `<h3>고객 메시지 미리보기 — 승인 전, 발송하지 않음 (이름 자리에 고객 ID)</h3><pre>${esc(r.preview.subject)}\n\n${esc(r.preview.body)}</pre><p class="muted">고객 메시지는 차종·세대 &gt; 하위군으로 묶어 차량 제원 9개와 제시 가격만 보냅니다. 경매장·출품번호·경매일·시작가·낙찰가·희망가·점수·클러스터 이름은 들어가지 않습니다.</p>` : ""}
</section>`;
}

// ------------------------------------------------------------------ 고객·매칭

export function customersBody(p: {
  csrf: string;
  cfg: AgentConfig;
  customers: readonly CustomerRow[];
  state: AgentState;
  missingChain: number;
  byKey: ReadonlyMap<string, TrialLot>;
}): string {
  const s = p.state;
  const channels = [...new Set([...p.cfg.channels, "email"])].map((c) => [c, p.cfg.channels.includes(c) ? c : `${c} (어댑터 없음)`] as const);
  const rows = p.customers
    .map((c) => `<tr><td class="mono">${esc(c.customer.customer_id)}</td><td>${esc(c.customer.country ?? "—")}</td><td>${esc(c.customer.language)}</td><td>${esc(c.customer.channel)}</td><td>${esc(c.customer.tier ?? "—")}</td><td>${esc(c.customer.quote_currency ?? "문의 기준")}</td><td class="r">${c.inquiries}</td><td class="r">${esc(c.cluster_id ?? "—")}</td></tr>`)
    .join("");
  const cc = s.customer_clusters
    .map((c) => {
      const top = (s.match?.top_nodes?.[c.cluster_id] ?? []).slice(0, 3).map((n) => s.vehicle_clusters.find((v) => v.node_id === n)?.label ?? short(n));
      return `<tr><td class="r">${c.cluster_id}</td><td>${esc(c.label)}</td><td class="r">${c.member_ids.length}</td><td class="mono">${esc(c.member_ids.slice(0, 8).join(", "))}${c.member_ids.length > 8 ? " …" : ""}</td><td>${esc(top.join(" · ") || "—")}</td></tr>`;
    })
    .join("");
  const vc = s.vehicle_clusters
    .slice(0, 50)
    .map((v) => `<tr><td class="mono" title="${esc(v.node_id)}">${esc(short(v.node_id))}</td><td>${esc(v.label)}</td><td class="r">${v.summary.size}</td><td class="r">${v.summary.year_min}~${v.summary.year_max}</td><td class="r">${km(v.summary.mileage_median)}</td><td class="r">${v.summary.offerable}</td><td class="r">${won(v.summary.offer_price_median)}</td><td>${v.member_lot_keys.slice(0, 3).map((k) => `<a href="${esc(lotHref(k))}">${esc(p.byKey.get(k)?.name ?? k)}</a>`).join(", ")}</td></tr>`)
    .join("");
  const matches = (s.match?.matches ?? [])
    .slice()
    .sort((a, b) => b.score - a.score)
    .slice(0, 20)
    .map((m) => `<tr><td class="r">${m.customer_cluster_id}</td><td>${esc(s.vehicle_clusters.find((v) => v.node_id === m.node_id)?.label ?? short(m.node_id))}</td><td class="r">${num(m.base_similarity)}</td><td class="r">${num(m.learned_adjustment)}</td><td class="r">${num(m.score)}</td></tr>`)
    .join("");
  return `<div class="grid2">
<section class="card"><h2>시험 고객 추가</h2>
<form class="stack" method="post" action="/customers/add">
<input type="hidden" name="csrf" value="${esc(p.csrf)}">
<div class="row4">
<label>국가 (ISO 2자리)<input name="country" maxlength="2" placeholder="AE"></label>
<label>언어 ${select("language", [["en", "en"], ["ko", "ko"], ["ru", "ru"], ["ar", "ar"], ["es", "es"]], "en")}</label>
<label>채널 ${select("channel", channels, "whatsapp")}</label>
<label>등급<input name="tier" maxlength="24" placeholder="gold"></label>
<label>견적 통화 ${select("quote_currency", [["", "문의 기준 (기본 KRW)"], ["KRW", "KRW"], ["USD", "USD"], ["EUR", "EUR"]], "")}</label>
</div>
<button type="submit">추가</button>
</form>
<p class="muted">이름·연락처는 받지 않습니다 (고객 ID가 이름 자리를 대신합니다).</p>
</section>
<section class="card"><h2>실행</h2>
<form class="inline" method="post" action="/actions/profile"><input type="hidden" name="csrf" value="${esc(p.csrf)}"><button type="submit">프로파일링 (METHOD 1)</button></form>
<p class="muted">문의 T · 구매 · 반응 차량의 블록별 평균으로 고객 선호를 만들고 고객 군집을 나눕니다. 마지막 실행 ${esc(s.profiled_at ?? "없음")}${s.silhouette !== null ? ` · silhouette ${num(s.silhouette)}` : ""}</p>
<form class="inline" method="post" action="/actions/match"><input type="hidden" name="csrf" value="${esc(p.csrf)}"><button type="submit">차량 군집·매칭 (METHOD 2)</button></form>
<p class="muted">이 날짜의 출품 전체로 D 노드 차량 군집을 만들고 고객 군집과 매칭합니다. 마지막 실행 ${esc(s.analyzed_at ?? "없음")} · VIN 없는 ${fmtInt(p.missingChain)}대는 군집에서 뺍니다.</p>
</section>
</div>
<section class="card"><h2>고객 ${p.customers.length}명</h2>
<div class="table-wrap"><table><thead><tr><th>고객 ID</th><th>국가</th><th>언어</th><th>채널</th><th>등급</th><th>견적 통화</th><th class="r">문의</th><th class="r">고객 군집</th></tr></thead><tbody>${rows || '<tr><td colspan="8" class="muted">없음</td></tr>'}</tbody></table></div>
</section>
<section class="card"><h2>고객 군집 ${s.customer_clusters.length}개</h2>
${cc ? `<div class="table-wrap"><table><thead><tr><th class="r">ID</th><th>요약</th><th class="r">인원</th><th>고객</th><th>잘 맞는 차량 군집</th></tr></thead><tbody>${cc}</tbody></table></div>` : '<p class="muted">프로파일링을 실행하세요</p>'}
</section>
<section class="card"><h2>차량 군집 (D 노드) ${s.vehicle_clusters.length}개</h2>
${vc ? `<div class="table-wrap"><table><thead><tr><th>D 노드</th><th>차량</th><th class="r">대수</th><th class="r">연식</th><th class="r">주행 중앙</th><th class="r">제시 가능</th><th class="r">제시 가격 중앙</th><th>예</th></tr></thead><tbody>${vc}</tbody></table></div>${s.vehicle_clusters.length > 50 ? '<p class="muted">상위 50개만 표시</p>' : ""}` : '<p class="muted">차량 군집·매칭을 실행하세요</p>'}
</section>
<section class="card"><h2>매칭 상위 20 (고객 군집 × 차량 군집)</h2>
${matches ? `<div class="table-wrap"><table><thead><tr><th class="r">고객 군집</th><th>차량 군집</th><th class="r">유사도</th><th class="r">학습 보정</th><th class="r">점수</th></tr></thead><tbody>${matches}</tbody></table></div>` : '<p class="muted">없음</p>'}
</section>`;
}

// ------------------------------------------------------------------ 피드백

export function feedbackBody(p: { csrf: string; customers: readonly CustomerRow[]; lotKey?: string; customerId?: string; changes?: FeedbackChanges | null; report: FeedbackReport; byKey: ReadonlyMap<string, TrialLot> }): string {
  const l = p.lotKey ? p.byKey.get(p.lotKey) : undefined;
  const c = p.changes;
  const change = c
    ? `<div class="kv">
<b>선호 이동</b><span>${esc(c.profile_shift !== undefined ? num(c.profile_shift) : "—")}</span>
<b>고객 군집</b><span>${esc(c.cluster_move ? `${c.cluster_move.from ?? "—"} → ${c.cluster_move.to}` : "—")}</span>
<b>학습 보정</b><span>${esc(c.affinity ? `${c.affinity.key}: ${num(c.affinity.from)} → ${num(c.affinity.to)}` : "—")}</span>
<b>차량 가점</b><span>${esc(c.lot_boost ? `${num(c.lot_boost.from)} → ${num(c.lot_boost.to)}` : "—")}</span>
</div>`
    : "";
  const rep = p.report;
  return `<section class="card"><h2>고객 반응 기록 (METHOD 4)</h2>
<form class="stack" method="post" action="/feedback">
<input type="hidden" name="csrf" value="${esc(p.csrf)}">
<label>고객 ${select("customer_id", customerOptions(p.customers), p.customerId)}</label>
<label>출품 lot_key<input name="lot_key" value="${esc(p.lotKey ?? "")}" maxlength="300" required placeholder="출품 차량 화면에서 고른 차량"></label>
${l ? `<p class="muted">${esc(`${l.site} ${placeOf(l)} ${l.name} (${l.year ?? "?"})`)}</p>` : ""}
<label>반응 ${select("outcome", Object.entries(OUTCOME_LABELS) as Array<[string, string]>, "replied")}</label>
<label>메모<input name="note" maxlength="200"></label>
<button type="submit">기록</button>
</form>
${c ? `<h3>반영 결과</h3>${change}` : ""}
</section>
<section class="card"><h2>METHOD 4 보고</h2>
<div class="kv">
<b>반응 수</b><span>${fmtInt(rep.n_events)} (${esc(Object.entries(rep.outcome_counts).map(([k, n]) => `${OUTCOME_LABELS[k as Outcome] ?? k} ${n}`).join(" · ") || "없음")})</span>
<b>긍정 비율</b><span>${esc(fmtFixed(rep.positive_rate * 100, 1))}%</span>
<b>회신·구매 비율</b><span>${esc(fmtFixed(rep.reply_rate * 100, 1))}% · ${esc(fmtFixed(rep.conversion_rate * 100, 1))}%</span>
<b>재프로파일링</b><span>${esc(rep.needs_recluster ? `필요 — ${rep.recluster_reasons.join("; ")}` : "필요 없음")}</span>
</div>
${rep.recommendations.length ? `<h3>권고</h3><ul>${rep.recommendations.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
</section>`;
}

// ------------------------------------------------------------------ 벡터북

export function bookBody(p: { csrf: string; customers: readonly CustomerRow[]; book: VectorBook | null; stale: string[]; call?: { result: BookCallResult; rebuilt: string[] } | null; form?: { customer_id?: string; source?: string; mode?: string; text?: string }; byKey: ReadonlyMap<string, TrialLot> }): string {
  const b = p.book;
  const counts = b ? Object.values(b.blocks).reduce<Record<string, number>>((m, x) => ((m[x.kind] = (m[x.kind] ?? 0) + 1), m), {}) : {};
  const status = b
    ? `<div class="kv"><b>책</b><span class="mono">${esc(b.book_id)}</span><b>릴리스</b><span class="mono">${esc(b.release_id)}</span><b>블록</b><span>K ${counts.K ?? 0} · L ${counts.L ?? 0} · Q ${b.q_blocks.length}</span><b>만든 시각</b><span>${esc(b.created_at)}</span><b>상태</b><span>${esc(p.stale.length ? `다시 만들어야 함 — ${p.stale.join("; ")}` : "최신")}</span></div>`
    : '<p class="muted">아직 없습니다. 고객·매칭에서 차량 군집을 만든 뒤 [벡터북 만들기]를 누르세요.</p>';
  const r = p.call?.result;
  const groups = (r?.groups ?? [])
    .map((g) => `<tr><td><a href="/book/evidence?id=${esc(encodeURIComponent(g.cluster_block_id))}">${esc(g.label)}</a></td><td class="r">${num(g.centroid_similarity)}</td><td class="r">${num(g.best_similarity)}</td><td class="r">${g.size}</td><td>${g.hits.slice(0, 5).map((h) => `<a href="${esc(lotHref(h.lot_key))}">${esc(p.byKey.get(h.lot_key)?.name ?? h.label)}</a> ${esc(won(h.offer_price))} (${num(h.similarity)})`).join("<br>")}</td></tr>`)
    .join("");
  const clusters = (r?.clusters ?? [])
    .map((c) => `<tr><td><a href="/book/evidence?id=${esc(encodeURIComponent(c.block_id))}">${esc(c.label)}</a></td><td class="r">${num(c.similarity)}</td><td class="r">${num(c.affinity_bonus)}</td><td class="r">${num(c.score)}</td><td class="r">${c.size}</td><td class="r">${c.eligible}</td><td class="r">${won(c.offer_price_median)}</td></tr>`)
    .join("");
  const f = p.form ?? {};
  return `<section class="card"><h2>벡터북 (주요 메서드 1·2)</h2>
${status}
<form class="inline" method="post" action="/book/build"><input type="hidden" name="csrf" value="${esc(p.csrf)}"><button type="submit">벡터북 만들기</button></form>
</section>
<section class="card"><h2>블록 호출</h2>
<form class="stack" method="post" action="/book/call">
<input type="hidden" name="csrf" value="${esc(p.csrf)}">
<label>고객 ${select("customer_id", customerOptions(p.customers), f.customer_id)}</label>
<label>입력 ${select("source", [["inquiry", "문의 (규칙 파서로 읽음)"], ["text", "문장 (개인정보 지운 뒤 벡터화)"], ["profile", "고객 선호만"]], f.source ?? "inquiry")}</label>
<label>방식 ${select("mode", [["auto", "자동"], ["group", "블록 그룹"], ["cluster", "군집"]], f.mode ?? "auto")}</label>
<label>문의·문장<textarea name="text" maxlength="${MAX_INQUIRY_CHARS}">${esc(f.text ?? "")}</textarea></label>
<button type="submit">호출</button>
</form>
${r ? `<h3>결과 — ${esc(r.mode_used === "group" ? "블록 그룹" : "군집")} (${esc(r.reason)})</h3>${p.call!.rebuilt.length ? `<p class="muted">낡은 벡터북을 다시 만들었습니다: ${esc(p.call!.rebuilt.join("; "))}</p>` : ""}
${groups ? `<div class="table-wrap"><table><thead><tr><th>군집 (K)</th><th class="r">중심 유사도</th><th class="r">최고</th><th class="r">크기</th><th>차량 (L)</th></tr></thead><tbody>${groups}</tbody></table></div>` : ""}
${clusters ? `<div class="table-wrap"><table><thead><tr><th>군집 (K)</th><th class="r">유사도</th><th class="r">학습 보정</th><th class="r">점수</th><th class="r">크기</th><th class="r">제시 가능</th><th class="r">제시 가격 중앙</th></tr></thead><tbody>${clusters}</tbody></table></div>` : ""}
<p class="muted">Q 블록 <a href="/book/evidence?id=${esc(encodeURIComponent(r.q_block_id))}">${esc(r.q_block_id)}</a></p>` : ""}
</section>`;
}

export function evidenceBody(e: Evidence, byKey: ReadonlyMap<string, TrialLot>): string {
  const scalar = (x: unknown): string => (x === null || x === undefined ? "—" : typeof x === "object" ? JSON.stringify(x) : String(x));
  const summary = Object.entries(e.summary)
    .filter(([k]) => k !== "inquiry")
    .map(([k, x]) => `<b>${esc(k)}</b><span class="mono">${esc(scalar(x).slice(0, 600))}</span>`)
    .join("");
  const records = e.records
    .slice(0, 50)
    .map((r) => {
      const key = typeof r.lot_key === "string" ? r.lot_key : null;
      if (key) return `<li><a href="${esc(lotHref(key))}">${esc(byKey.get(key)?.name ?? key)}</a></li>`;
      // Q evidence: the parsed inquiry - conditions only, never the message text
      const pick = ["inquiry_id", "makes", "models", "year_min", "year_max", "budget_max", "currency", "fuels"].map((k) => `${k}=${scalar(r[k])}`).join(" · ");
      return `<li class="mono">${esc(pick)}</li>`;
    })
    .join("");
  return `<p><a href="/book">← 벡터북</a></p>
<section class="card"><h2>근거 데이터 — ${esc(e.kind)} ${esc(e.label)}</h2>
<div class="kv"><b>블록</b><span class="mono">${esc(e.block_id)}</span><b>책</b><span class="mono">${esc(e.book_id)}</span><b>출처</b><span class="mono">${esc(scalar(e.provenance))}</span>${summary}</div>
${records ? `<h3>기록</h3><ul>${records}</ul>` : ""}
${e.related.length ? `<h3>관련</h3><ul>${e.related.slice(0, 20).map((r) => `<li class="mono">${esc(scalar(r.block_id ?? r.lot_key ?? r.label))}</li>`).join("")}</ul>` : ""}
${e.live ? `<h3>현재 상태</h3><p class="mono">${esc(scalar(e.live))}</p>` : ""}
</section>`;
}

// ------------------------------------------------------------------ 그래프

export function graphBody(p: { stats: Record<string, unknown>; errors: string[]; warnings: string[]; knn: number }): string {
  const table = (o: unknown, head: string) => {
    const rows = Object.entries((o ?? {}) as Record<string, number>).sort((a, b) => b[1] - a[1]);
    return rows.length ? `<table><thead><tr><th>${esc(head)}</th><th class="r">수</th></tr></thead><tbody>${rows.map(([k, n]) => `<tr><td class="mono">${esc(k)}</td><td class="r">${fmtInt(n)}</td></tr>`).join("")}</tbody></table>` : '<p class="muted">없음</p>';
  };
  return `<section class="card"><h2>VECTOR GRAPH (스키마 v${esc(SCHEMA_VERSION)})</h2>
<form class="inline" method="get" action="/graph"><label>비슷한 차량 연결 k<input name="knn" type="number" min="0" max="20" value="${p.knn}"></label><button type="submit">다시 만들기</button></form>
<p>노드 ${fmtInt(Number(p.stats.n_nodes ?? 0))}개 · 관계 ${fmtInt(Number(p.stats.n_edges ?? 0))}개 · 릴리스 <span class="mono">${esc(String(p.stats.release_id ?? "—"))}</span></p>
<p class="${p.errors.length ? "err" : "ok"}">검증: ${p.errors.length ? `오류 ${p.errors.length}건` : "통과"}${p.warnings.length ? ` · 주의 ${p.warnings.length}건` : ""}</p>
${p.errors.length ? `<ul>${p.errors.slice(0, 50).map((x) => `<li class="err mono">${esc(x)}</li>`).join("")}</ul>` : ""}
${p.warnings.length ? `<ul>${p.warnings.slice(0, 50).map((x) => `<li class="warn mono">${esc(x)}</li>`).join("")}</ul>` : ""}
</section>
<div class="grid2">
<section class="card"><h2>노드</h2>${table(p.stats.nodes, "레이블")}</section>
<section class="card"><h2>관계</h2>${table(p.stats.edges, "관계")}</section>
<section class="card"><h2>벡터</h2>${table(p.stats.vectors, "속성")}</section>
</div>
<p class="muted">Neo4j 적재·JSONL 내보내기는 CRM 에이전트 코드(pushToNeo4j · writeJsonl)로 합니다. 이 화면은 개수와 검증만 보여 줍니다.</p>`;
}

export function messageBody(title: string, text: string): string {
  return `<section class="card"><h2>${esc(title)}</h2><p>${esc(text)}</p><p><a href="/">← 개요</a></p></section>`;
}
