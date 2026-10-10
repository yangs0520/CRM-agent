#!/usr/bin/env node
/**
 * Builds the CRM trial web page (시험 페이지): one self-contained HTML file that runs the CRM's
 * inquiry test in the browser - no server, no network.
 *
 *   npm run build && npm run trial-page        # -> packages/agent/dist/crm-trial.html
 *
 * The page embeds the made-up fixture day (test/fixtures/aaa/norm, never real auction data).
 * Real encoder files are opened in the page itself and stay in that browser. The CSP allows
 * only the page's own inline script and style (by hash) and no connections.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const pkg = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const root = resolve(pkg, "../..");

/** The shared code, from source, with node:crypto swapped for the Web Crypto shim; other Node built-ins fail the build. */
const browserOnly = {
  name: "crm-browser",
  setup(b) {
    const map = {
      "node:crypto": join(pkg, "browser", "node-crypto.ts"),
      "@crm/contracts": join(root, "packages", "contracts", "src", "index.ts"),
      "@crm/encoding": join(root, "packages", "encoding", "src", "index.ts"),
    };
    b.onResolve({ filter: /^(node:crypto|@crm\/contracts|@crm\/encoding)$/ }, (a) => ({ path: map[a.path] }));
    b.onResolve({ filter: /^(node:|fs$|path$|os$|zlib$|http$|crypto$|pg$|@anthropic-ai\/|@electric-sql\/)/ }, (a) => ({
      errors: [{ text: `${a.path} is not available in the trial web page (imported by ${a.importer})` }],
    }));
  },
};

/** The page script: browser/trial-page.ts and the CRM code it uses, minified. */
export async function bundleTrialPage() {
  const bundle = await build({
    entryPoints: [join(pkg, "browser", "trial-page.ts")],
    bundle: true,
    format: "iife",
    platform: "browser",
    target: ["es2022", "chrome111", "firefox113", "safari16.4"],
    minify: true,
    legalComments: "none",
    charset: "utf8",
    write: false,
    plugins: [browserOnly],
    logLevel: "silent",
  });
  const script = bundle.outputFiles[0].text;
  if (/<\/script/i.test(script) || /<!--/.test(script)) throw new Error("bundle contains </script or <!-- - cannot inline it");
  return script;
}

/** The made-up fixture day (test/fixtures/aaa/norm, the format of gs://g9-g9auto-data/norm/) as the page's JSON. */
export function fixtureJson() {
  const norm = join(pkg, "test", "fixtures", "aaa", "norm");
  const names = readdirSync(norm).sort();
  const dash = names.find((n) => /^dashboard_\d{4}-\d{2}-\d{2}\.json$/.test(n));
  const vectors = names.flatMap((n) => {
    const m = /^(lot_norm|nodes)_(\d{4}-\d{2}-\d{2})_(\d+\.\d+\.\d+)\.jsonl\.gz$/.exec(n);
    return m ? [{ kind: m[1], name: n, version: m[3], b64: readFileSync(join(norm, n)).toString("base64") }] : [];
  });
  const fixture = { date: /\d{4}-\d{2}-\d{2}/.exec(dash)[0], dashboard: { name: dash, text: readFileSync(join(norm, dash), "utf8") }, vectors };
  // JSON inside <script type="application/json">: escape "<" so no "</script>" can close it.
  return JSON.stringify(fixture).replace(/</g, "\\u003c");
}

const PAGE_CSS = `
nav button { padding:8px 12px; color:var(--muted); background:none; border:0; border-bottom:2px solid transparent; border-radius:0; font-weight:400; white-space:nowrap; }
nav button.on { color:var(--text); border-bottom-color:var(--accent); font-weight:600; }
.bar { display:flex; flex-wrap:wrap; gap:8px; align-items:center; margin-top:6px; font-size:12.5px; }
.bar input[type=file] { max-width:100%; font-size:12.5px; }
.row { display:flex; flex-wrap:wrap; gap:8px; align-items:end; margin:8px 0; }
.row label { min-width:140px; }
button.small { padding:4px 9px; font-size:12px; font-weight:400; }
button.link { background:none; border:0; padding:0; color:var(--accent); font-weight:400; text-align:left; text-decoration:underline; }
tr.click { cursor:pointer; }
tr.click:hover td { background:var(--chip); }
tr.detail td { background:var(--bg); }
.plan { border-top:1px solid var(--line); padding-top:10px; margin-top:10px; }
.history li { margin:3px 0; }
details { margin-top:10px; }
summary { cursor:pointer; color:var(--muted); }
#notes ul { margin:4px 0; }
.chip.lc { background:none; border:1px solid var(--c, var(--line)); color:var(--c, var(--text)); white-space:nowrap; }
.c-inq { --c:#2557d6; } .c-file { --c:#7a3fc4; } .c-doc { --c:#0f7b72; } .c-fund { --c:#b05a00; } .c-other { --c:var(--muted); }
@media (prefers-color-scheme: dark) { .c-inq { --c:#7aa2ff; } .c-file { --c:#c09cff; } .c-doc { --c:#5fd3c4; } .c-fund { --c:#ffb066; } }
.msgtext { white-space:pre-wrap; overflow-wrap:anywhere; margin:10px 0; padding:8px 10px; border:1px solid var(--line); border-radius:10px; background:var(--bg); }
.msgtext mark, td.ev mark { background:none; color:var(--text); font-weight:700; text-decoration:underline; }
td.ev { font-size:12.5px; color:var(--muted); }`;

const HELP = `
<section class="card">
<h2>이 페이지는</h2>
<p>CRM 의 문의 시험(METHOD 3)을 이 브라우저 안에서 실행합니다: 규칙 파서 → 개인정보 지움 → 검색(시험용 T 해시) → 제시 가격 → 조건 확인 → 발송 계획. 서버가 없고, 아무 데도 연결하지 않으며, 아무것도 보내거나 저장하지 않습니다.</p>
<h3>문의 직접 입력</h3>
<p>문의 시험 탭에 한국어나 영어로 문의를 적고 검색을 누르세요(Ctrl+Enter). 고객 언어·채널·견적 통화·국가는 시험 고객 T-PAGE 의 값입니다. 연락처·이메일 같은 개인정보는 검색 문장에서 지워집니다.</p>
<h3>메시지 분류 시험</h3>
<p>고객 메시지(어느 언어든)를 넣으면 CRM 의 키워드 규칙 분류기가 유형을 붙입니다: 문의(재고 · 가격), 파일 요청(사진 · 영상 × 엔진 · 외관 · 실내 · 특정 부위), 서류 요청(계약서 · 자동차등록증 · 말소증 · 수출신고필증), 송금(알림 · 증빙), 기타(인사 · 감사 · 수신 거부 · 미분류). 유형마다 근거(일치한 글자)와 신뢰도를 보여 줍니다. 저장하지 않고, 데이터베이스와 학습 모델은 쓰지 않습니다.</p>
<h3>가격</h3>
<p>원화(KRW)가 기본입니다. 제시 가격 = 적용 가격 × 가산 비율(경매 전 = 예측 낙찰가, 유찰 = 희망가). 견적 통화가 USD·EUR 이면 원화 제시 가격을 환율로 바꿔 10 단위로 올리고 원화를 함께 보여 줍니다. 시작가·낙찰가는 고객 문구에 넣지 않습니다.</p>
<h3>승인</h3>
<p>발송 계획은 모두 “승인 대기”로 만들어집니다. 실제 CRM 에서는 관리 화면의 발송 승인에서 사람이 승인해야 차량 정보·사진이 나갑니다. 이 페이지의 승인·반려 버튼은 흐름만 보여 줍니다.</p>
<h3>실제 수집 데이터로 보기</h3>
<p>상단의 “인코더 파일 열기”로 AUTO AUCTION ANALYSIS 인코더 출력(norm/)의 <code>dashboard_&lt;날짜&gt;.json</code>, <code>lot_norm_&lt;날짜&gt;_&lt;버전&gt;.jsonl.gz</code>, <code>nodes_&lt;날짜&gt;_&lt;버전&gt;.jsonl.gz</code> 를 함께 고르세요. 파일은 이 브라우저에서만 읽고 올리지 않습니다. 수집기 원본(출품리스트_*, g9live_*, archive) 은 차량번호·VIN 을 담고 있어 읽지 않습니다. 실제 데이터를 연 화면은 내부 매입 검토용 — 외부 공유 금지입니다.</p>
<h3>한계</h3>
<p>T(문장) 블록은 시험용 해시라 arctic-embed 검색과 순위가 다릅니다. 기본 시료는 만든 자료라 실제 경매 데이터가 아닙니다. 낙찰 차량은 자사 낙찰 여부 칸이 생길 때까지 제시하지 않습니다.</p>
</section>`;

const sha256 = (s) => `'sha256-${createHash("sha256").update(s, "utf8").digest("base64")}'`;

/** The page: inline script and style allowed by hash, nothing else (no connections, no external files). */
export function trialPageHtml({ script, trialCss, tLabel, fixture }) {
  const css = trialCss + PAGE_CSS;
  const csp = [
    "default-src 'none'",
    `script-src ${sha256(script)}`,
    `style-src ${sha256(css)}`,
    "img-src data:",
    "connect-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
  ].join("; ");
  const html = `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="referrer" content="no-referrer">
<title>CRM 시험 페이지</title>
<style>${css}</style>
</head>
<body>
<header><div class="top">
<h1>CRM 시험 페이지 <span class="badge">시험버전 · 발송하지 않음</span></h1>
<div class="data" id="data">불러오는 중…</div>
<div class="bar">
<label class="muted">인코더 파일 열기 (이 브라우저에서만 읽음) <input type="file" id="files" multiple accept=".json,.gz"></label>
<button type="button" class="sec small" id="reset">기본 시료로 돌아가기</button>
</div>
<div id="error-top"></div>
<div id="notes" class="data"></div>
<nav aria-label="화면"><button type="button" data-tab="inquiry">문의 시험</button><button type="button" data-tab="classify">메시지 분류 시험</button><button type="button" data-tab="lots">출품 차량</button><button type="button" data-tab="settings">설정</button><button type="button" data-tab="help">도움말</button></nav>
</div></header>
<main id="main"><noscript>이 페이지는 JavaScript 가 필요합니다.</noscript></main>
<footer>내부 매입 검토용 — 외부 공유 금지 · 시험버전: 발송하지 않습니다 · ${tLabel}</footer>
<template id="help-template">${HELP}</template>
<script type="application/json" id="fixture">${fixture}</script>
<script>${script}</script>
</body>
</html>
`;
  return { html, csp };
}

async function main() {
  const out = process.argv[2] ? resolve(process.argv[2]) : join(pkg, "dist", "crm-trial.html");
  const { TRIAL_CSS } = await import(pathToFileURL(join(pkg, "dist", "trial", "pages.js")).href);
  const { STANDIN_T_LABEL } = await import(pathToFileURL(join(pkg, "dist", "trial", "standin.js")).href);
  const script = await bundleTrialPage();
  const { html } = trialPageHtml({ script, trialCss: TRIAL_CSS, tLabel: STANDIN_T_LABEL, fixture: fixtureJson() });
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, html);
  console.log(`wrote ${out} (${Math.round(html.length / 1024)} KiB; script ${Math.round(script.length / 1024)} KiB)`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();
