/** Admin screen markup (ported from the earlier Python implementation). */
import { OFFER_MARKUP_MAX, OFFER_MARKUP_MIN, type AgentConfig } from "@crm/contracts";
import { fmtFixed, fmtInt, fmtMoney } from "../money.js";
import { markUp } from "../pricing.js";
import type { AdminLogEntry } from "../storage/settings.js";

const EXAMPLE_KRW = 20_000_000;

/** 차량 상태 -> 적용 가격 (PRD D4); null = never offered. */
export const OFFER_RULES: ReadonlyArray<readonly [string, string | null]> = [
  ["자사 낙찰", "낙찰가"],
  ["경매 전", "예측 낙찰가"],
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

const CSS = `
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
input { font:inherit; padding:9px 10px; border:1px solid var(--line); border-radius:8px; background:var(--bg); color:var(--text); width:100%; }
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
code { font-size:13px; }`;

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
  back?: { href: string; label: string };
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
      .filter((e) => e.setting === "offer_markup")
      .map(
        (e) =>
          `<tr><td class="nowrap">${esc(String(e.at ?? "").slice(0, 16).replace("T", " "))}</td>` +
          `<td class="nowrap">${ratio(e.old)} → <strong>${ratio(e.new)}</strong></td>` +
          `<td>${esc(e.actor || "-")}</td><td>${esc(e.note || "")}</td></tr>`,
      )
      .join("\n") || '<tr><td colspan="4" class="muted">변경 이력이 없습니다</td></tr>';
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
<style>${CSS}</style>
</head>
<body>
<main>
<h1>CRM 관리 — 제시 가격</h1>
${p.back ? `<p><a href="${esc(p.back.href)}">← ${esc(p.back.label)}</a></p>\n` : ""}<p class="muted">저장소 <code>${esc(p.location)}</code></p>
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
<section class="card" aria-labelledby="rules-h">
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
    <thead><tr><th>시각 (UTC)</th><th>값</th><th>변경자</th><th>메모</th></tr></thead>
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
