/** Admin screen markup (ported from the earlier Python implementation). */
import {
  FX_EDITABLE,
  FX_RATE_MAX,
  FX_RATE_MIN,
  OFFER_MARKUP_MAX,
  OFFER_MARKUP_MIN,
  SCORE_ABS_MAX,
  SCORE_ABS_MIN,
  SCORE_REL_MAX,
  SCORE_REL_MIN,
  type AgentConfig,
  type ScoreThreshold,
} from "@crm/contracts";
import { fmtFixed, fmtInt, fmtMoney } from "../money.js";
import { markUp, quotePrice } from "../pricing.js";
import type { AdminLogEntry } from "../storage/settings.js";

const EXAMPLE_KRW = 20_000_000;

/** 차량 상태 -> 적용 가격 (PRD D4); null = never offered. 경매 진행 중: kit 0.12.9 (Q168) offers it like 경매 전. */
export const OFFER_RULES: ReadonlyArray<readonly [string, string | null]> = [
  ["자사 낙찰", "낙찰가"],
  ["경매 전", "예측 낙찰가"],
  ["경매 진행 중", "예측 낙찰가"],
  ["유찰", "희망가"],
  ["자사 매입", "매입가 (매입 실거래가)"],
  ["타인 낙찰", null],
  ["판매 완료", null],
];

/** Python html.escape(quote=True). */
export function esc(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#x27;");
}

function ratio(value: unknown): string {
  const x = typeof value === "number" ? value : Number.NaN;
  return Number.isNaN(x) ? "-" : fmtFixed(x, 2);
}

/** "보정 전" (not calibrated) for an absolute threshold that is not set. */
export const UNCALIBRATED = "보정 전";

const shortScope = (scope: string): string => (scope === "default" ? "기본값" : scope.length > 20 ? `${scope.slice(0, 20)}…` : scope);

/** A threshold value with 2 or 3 decimals (thresholds are kept to 0.001): 0.40, 0.325. */
const score = (x: number): string => fmtFixed(x, 3).replace(/(\.\d\d)0$/, "$1");

/** A logged threshold row: "절대 0.40 · 상대 0.55". */
function thresholdValue(value: unknown): string {
  if (!value || typeof value !== "object") return "-";
  const v = value as Partial<ScoreThreshold>;
  return `절대 ${typeof v.abs === "number" ? score(v.abs) : UNCALIBRATED} · 상대 ${typeof v.rel === "number" ? score(v.rel) : "-"}`;
}

export const ADMIN_CSS = `
:root { --bg:#f6f7f9; --card:#ffffff; --text:#1d2330; --muted:#5d6675; --line:#dde1e7; --accent:#2557d6; --on-accent:#ffffff; --ok:#1d7a46; --err:#b42318; }
@media (prefers-color-scheme: dark) {
  :root { --bg:#14171c; --card:#1d2129; --text:#e6e9ef; --muted:#9aa3b2; --line:#2e3440; --accent:#7aa2ff; --on-accent:#0b1020; --ok:#5fd394; --err:#ff8a7a; }
}
* { box-sizing:border-box; }
body { margin:0; background:var(--bg); color:var(--text); font:15px/1.55 system-ui, -apple-system, "Segoe UI", "Noto Sans KR", sans-serif; }
main { max-width:760px; margin:0 auto; padding:24px 16px 48px; }
h1 { font-size:22px; margin:0 0 4px; }
h2 { font-size:16px; margin:0 0 12px; }
.muted { color:var(--muted); }
.card { background:var(--card); border:1px solid var(--line); border-radius:10px; padding:18px; margin-top:16px; }
.now { font-size:34px; font-weight:700; letter-spacing:-0.5px; }
.now small { display:block; font-size:14px; font-weight:400; color:var(--muted); letter-spacing:0; }
form { display:grid; gap:12px; margin-top:12px; }
label { display:grid; gap:4px; font-weight:600; }
input, select { font:inherit; padding:9px 10px; border:1px solid var(--line); border-radius:8px; background:var(--bg); color:var(--text); width:100%; }
input:focus { outline:2px solid var(--accent); outline-offset:1px; }
.row { display:grid; grid-template-columns:repeat(auto-fit, minmax(180px, 1fr)); gap:12px; }
button { font:inherit; font-weight:600; padding:10px 16px; border:0; border-radius:8px; background:var(--accent); color:var(--on-accent); cursor:pointer; justify-self:start; }
table { width:100%; border-collapse:collapse; }
th, td { text-align:left; padding:8px 6px; border-bottom:1px solid var(--line); vertical-align:top; }
th { font-size:13px; color:var(--muted); font-weight:600; }
.table-wrap { overflow-x:auto; }
.log table { min-width:520px; }
.nowrap { white-space:nowrap; }
code { word-break:break-all; }
.banner { padding:10px 12px; border-radius:8px; margin:16px 0 0; border:1px solid currentColor; }
.ok { color:var(--ok); } .err { color:var(--err); }
code { font-size:13px; }
nav.admin { display:flex; flex-wrap:wrap; gap:2px; margin:8px 0 0; border-bottom:1px solid var(--line); }
nav.admin a { padding:6px 10px; color:var(--muted); text-decoration:none; border-bottom:2px solid transparent; white-space:nowrap; }
nav.admin a.on { color:var(--text); border-bottom-color:var(--accent); font-weight:600; }`;

/** A link of the admin screen's navigation (제시 가격 · 발송 승인 · 메시지 로그) with an optional count. */
export interface NavLink {
  href: string;
  label: string;
  count?: number | null;
  current?: boolean;
}

/** The navigation bar; empty when there is nothing to navigate to. */
export function adminNav(links: readonly NavLink[] | null | undefined): string {
  if (!links || links.length < 2) return "";
  const item = (l: NavLink) =>
    `<a href="${esc(l.href)}"${l.current ? ' class="on" aria-current="page"' : ""}>${esc(l.label)}${typeof l.count === "number" ? ` <span class="muted">(${fmtInt(l.count)})</span>` : ""}</a>`;
  return `<nav class="admin" aria-label="관리 화면">${links.map(item).join("")}</nav>`;
}

export interface PageInput {
  cfg: AgentConfig;
  log: AdminLogEntry[];
  location: string;
  csrf: string;
  message?: string | null;
  error?: string | null;
  draft?: string | null;
  /** Form action (default /settings/offer-markup); the trial console mounts the page elsewhere. */
  action?: string;
  /** FX form action (default /settings/fx-rate). */
  fxAction?: string;
  back?: { href: string; label: string };
  /** Link to the dispatch approval queue and how many plans wait there. */
  approvals?: { href: string; pending: number } | null;
  /**
   * Search-score threshold (R5) of the active embedder fingerprint; `scope` is the row the form writes
   * (the fingerprint, or "default" while the active one is unknown) and `own` whether that row exists.
   */
  threshold?: { scope: string; fingerprint: string | null; value: ScoreThreshold; own: boolean } | null;
  /** Threshold form action (default /settings/score-threshold). */
  thresholdAction?: string;
  thresholdDraft?: { abs: string; rel: string } | null;
  /** Navigation to the other admin pages (발송 승인, 메시지 로그). */
  nav?: readonly NavLink[] | null;
}

const SETTING_LABELS: Readonly<Record<string, string>> = { offer_markup: "가산 비율", "fx_rate.USD": "환율 USD", "fx_rate.EUR": "환율 EUR", score_threshold: "검색 점수 기준" };

function thresholdSection(p: PageInput): string {
  const t = p.threshold;
  if (!t) return "";
  const v = t.value;
  const draft = p.thresholdDraft ?? { abs: v.abs === null ? "" : score(v.abs), rel: score(v.rel) };
  const which = t.fingerprint
    ? `활성 임베더 지문 <code>${esc(t.fingerprint)}</code> — ${t.own ? "이 지문의 값" : "아직 이 지문의 값이 없어 기본값 적용 중 (저장하면 이 지문의 값이 생깁니다)"}`
    : "활성 임베더 지문을 아직 모릅니다(저장된 검색 없음) — 지문별 값이 없는 모든 임베더에 쓰는 기본값을 바꿉니다";
  return `<section class="card" aria-labelledby="thr-h">
  <h2 id="thr-h">검색 점수 기준 (threshold)</h2>
  <p class="muted">${which}</p>
  <div class="now">${esc(thresholdValue(v))}<small>검색 점수 ≥ 절대 기준이고 ≥ 상대 기준 × 같은 문의의 요청 범위 안 1위 점수인 차량만 추천합니다</small></div>
  <form method="post" action="${esc(p.thresholdAction ?? "/settings/score-threshold")}">
    <input type="hidden" name="csrf" value="${esc(p.csrf)}">
    <input type="hidden" name="scope" value="${esc(t.scope)}">
    <div class="row">
      <label>절대 기준 (${fmtFixed(SCORE_ABS_MIN, 2)} ~ ${fmtFixed(SCORE_ABS_MAX, 2)}, 비우면 ${UNCALIBRATED})
        <input name="abs" type="number" inputmode="decimal" step="0.001" min="${SCORE_ABS_MIN}" max="${SCORE_ABS_MAX}" value="${esc(draft.abs)}" placeholder="${UNCALIBRATED}">
      </label>
      <label>상대 기준 (${fmtFixed(SCORE_REL_MIN, 2)} ~ ${fmtFixed(SCORE_REL_MAX, 2)})
        <input name="rel" type="number" inputmode="decimal" step="0.001" min="${SCORE_REL_MIN}" max="${SCORE_REL_MAX}" value="${esc(draft.rel)}" required>
      </label>
      <label>변경자
        <input name="actor" maxlength="80" autocomplete="name">
      </label>
    </div>
    <label>메모
      <input name="note" maxlength="200" placeholder="보정 근거 (예: 평가 세트·정밀도)">
    </label>
    <button type="submit">기준 저장</button>
  </form>
  <p class="muted">검색 점수는 AUTO AUCTION ANALYSIS 검색의 유사도(X3)입니다 — CRM 최종 점수가 아닙니다. 임베더 지문마다 점수 척도가 달라 기준도 지문별로 둡니다. 기준 미만 차량과 요청 차종 범위 밖 차량은 추천하지 않고, 남는 차량이 없으면 아무것도 보내지 않고 영업 담당자에게 넘깁니다 (FR-6.4).</p>
</section>
`;
}

export function renderPage(p: PageInput): string {
  const markup = p.cfg.offer_markup;
  const m2 = fmtFixed(markup, 2);
  const example = fmtMoney(markUp(EXAMPLE_KRW, "KRW", p.cfg), "KRW");
  const rows = OFFER_RULES.map(([state, basis]) => {
    const offer = basis === null ? "—" : `${basis.split(" (")[0]} × ${m2}`;
    return `<tr><td class="nowrap">${esc(state)}</td><td>${esc(basis ?? "제시하지 않음")}</td><td>${esc(offer)}</td></tr>`;
  }).join("\n");
  const logRows =
    p.log
      .filter((e) => e.setting in SETTING_LABELS)
      .map(
        (e) =>
          `<tr><td class="nowrap">${esc(String(e.at ?? "").slice(0, 16).replace("T", " "))}</td>` +
          (e.setting === "score_threshold"
            ? `<td class="nowrap">${esc(SETTING_LABELS[e.setting])} (${esc(shortScope((e.new as { scope?: string }).scope ?? "default"))})</td>` +
              `<td class="nowrap">${esc(thresholdValue(e.old))} → <strong>${esc(thresholdValue(e.new))}</strong></td>`
            : `<td class="nowrap">${esc(SETTING_LABELS[e.setting])}</td>` + `<td class="nowrap">${ratio(e.old)} → <strong>${ratio(e.new)}</strong></td>`) +
          `<td>${esc(e.actor || "-")}</td><td>${esc(e.note || "")}</td></tr>`,
      )
      .join("\n") || '<tr><td colspan="5" class="muted">변경 이력이 없습니다</td></tr>';
  const fxRows = FX_EDITABLE.map((cur) => {
    const rate = p.cfg.fx_rates[cur];
    const quote = rate ? fmtMoney(quotePrice(markUp(EXAMPLE_KRW, "KRW", p.cfg), cur, p.cfg), cur) : "—";
    return `<tr><td class="nowrap">${esc(cur)}</td><td class="nowrap">${rate ? `${esc(fmtFixed(rate, 2))} 원` : "—"}</td><td>${esc(quote)}</td></tr>`;
  }).join("\n");
  let banner = "";
  if (p.message) banner = `<p class="banner ok" role="status">${esc(p.message)}</p>`;
  if (p.error) banner = `<p class="banner err" role="alert">${esc(p.error)}</p>`;
  const value = p.draft ?? m2;
  const lo = fmtFixed(OFFER_MARKUP_MIN, 2);
  const hi = fmtFixed(OFFER_MARKUP_MAX, 2);
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>CRM 관리 — 제시 가격</title>
<style>${ADMIN_CSS}</style>
</head>
<body>
<main>
<h1>CRM 관리 — 제시 가격</h1>
${adminNav(p.nav)}${p.back ? `<p><a href="${esc(p.back.href)}">← ${esc(p.back.label)}</a></p>\n` : ""}<p class="muted">저장소 <code>${esc(p.location)}</code></p>
${banner}
<section class="card" aria-labelledby="markup-h">
  <h2 id="markup-h">제시용 가산 비율</h2>
  <div class="now">${m2}<small>적용 가격의 ${fmtInt((markup - 1) * 100)}% 가산 · 예: ${esc(fmtMoney(EXAMPLE_KRW, "KRW"))} → ${esc(example)}</small></div>
  <form method="post" action="${esc(p.action ?? "/settings/offer-markup")}">
    <input type="hidden" name="csrf" value="${esc(p.csrf)}">
    <div class="row">
      <label>새 가산 비율 (${lo} ~ ${hi})
        <input name="offer_markup" type="number" inputmode="decimal" step="0.01" min="${lo}" max="${hi}" value="${esc(value)}" required>
      </label>
      <label>변경자
        <input name="actor" maxlength="80" autocomplete="name">
      </label>
    </div>
    <label>메모
      <input name="note" maxlength="200" placeholder="변경 사유">
    </label>
    <button type="submit">저장</button>
  </form>
  <p class="muted">기본값 1.25. 저장하면 다음 검색·전송부터 적용됩니다. 제시 가격은 원화 1만원 단위로 올립니다.</p>
</section>
${p.approvals ? `<section class="card" aria-labelledby="appr-h"><h2 id="appr-h">발송 승인</h2><p><a href="${esc(p.approvals.href)}">승인 대기 ${fmtInt(p.approvals.pending)}건 보기</a> — 경매 출품 차량 정보·사진은 CRM 에서 승인한 뒤에만 보냅니다.</p></section>` : ""}
<section class="card" aria-labelledby="fx-h">
  <h2 id="fx-h">견적 통화 · 환율</h2>
  <p class="muted">제시 가격은 원화가 기본입니다. 고객이 USD · EUR 견적을 고르면(또는 그 통화로 문의하면) 원화 제시 가격을 아래 환율로 바꿔 ${esc(FX_EDITABLE.map((c) => `${c} ${fmtInt(p.cfg.quote_price_round[c] ?? 1)}`).join(" · "))} 단위로 올리고, 원화 가격을 함께 적습니다.</p>
  <div class="table-wrap"><table>
    <thead><tr><th>통화</th><th>1 단위 = 원</th><th>예: ${esc(fmtMoney(EXAMPLE_KRW, "KRW"))} 적용 가격의 제시 가격</th></tr></thead>
    <tbody>
${fxRows}
    </tbody>
  </table></div>
  <form method="post" action="${esc(p.fxAction ?? "/settings/fx-rate")}">
    <input type="hidden" name="csrf" value="${esc(p.csrf)}">
    <div class="row">
      <label>통화
        <select name="currency">${FX_EDITABLE.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join("")}</select>
      </label>
      <label>1 단위 = 원 (${fmtInt(FX_RATE_MIN)} ~ ${fmtInt(FX_RATE_MAX)})
        <input name="rate" type="number" inputmode="decimal" step="0.01" min="${FX_RATE_MIN}" max="${FX_RATE_MAX}" required>
      </label>
      <label>변경자
        <input name="actor" maxlength="80" autocomplete="name">
      </label>
    </div>
    <label>메모
      <input name="note" maxlength="200" placeholder="환율 기준 (예: 2026-10-10 매매기준율)">
    </label>
    <button type="submit">환율 저장</button>
  </form>
</section>
${thresholdSection(p)}<section class="card" aria-labelledby="rules-h">
  <h2 id="rules-h">제시 가격 = 적용 가격 × 가산 비율</h2>
  <div class="table-wrap"><table>
    <thead><tr><th>차량 상태</th><th>적용 가격</th><th>제시 가격</th></tr></thead>
    <tbody>
${rows}
    </tbody>
  </table></div>
  <p class="muted">문의 예산은 제시 가격과 비교합니다. 시작가·낙찰가 원값은 고객에게 보내지 않습니다.</p>
  <p class="muted">현재 수집기(인코더 enc-2.1.0)에는 자사 낙찰 여부·실거래가 종류 칸이 없어, AUTO AUCTION ANALYSIS 결과의 낙찰 차와 실거래가 차는 그 칸이 추가될 때까지 제시하지 않습니다.</p>
</section>
<section class="card" aria-labelledby="log-h">
  <h2 id="log-h">변경 이력</h2>
  <div class="table-wrap log"><table>
    <thead><tr><th>시각 (UTC)</th><th>설정</th><th>값</th><th>변경자</th><th>메모</th></tr></thead>
    <tbody>
${logRows}
    </tbody>
  </table></div>
</section>
<p class="muted">내부 매입 검토용 — 외부 공유 금지</p>
</main>
</body>
</html>
`;
}
