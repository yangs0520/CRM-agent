#!/usr/bin/env node
// G9 CRM 전용 주소(키트 0.12.7, PRD R17 G안 — https://g9-crm.web.app) Firebase Hosting 배포 — Firebase CLI 없이 Hosting REST API 로
// (AUTOMOTIVE ERP deploy/firebase/deploy_hosting.mjs 와 같은 방식 — 로그인 · 할당량 프로젝트 문제를 피함). web_firebase.sh 가 부름.
//   node cloud/web/deploy_hosting.mjs ensure-site --project g9auto --site g9-crm
//        → 사이트가 있으면 그대로, 없으면 만듦(이름이 이미 쓰였으면 <프로젝트>-crm). 마지막 줄 = 쓸 사이트 ID
//   node cloud/web/deploy_hosting.mjs deploy --project g9auto --site g9-crm --dist cloud/web/dist \
//        --run-service g9-crm-api --region asia-northeast3 [--dry-run]
//        → 새 버전(설정: /api/** → Cloud Run · 나머지 → /index.html · 보안 머리글) → 파일 올리기(gzip · sha256, 바뀐 것만) → 확정 → 공개
// 인증: G9_ACCESS_TOKEN 이 있으면 그것, 없으면 `gcloud auth print-access-token`(Cloud Shell 로그인 계정). 모든 호출에 x-goog-user-project = 프로젝트.
//   토큰은 찍지 않는다(오류에는 방법 · 경로 · 상태 코드 · Google 의 오류 문구만).
// 시험: G9_HOSTING_API 로 API 주소를 바꾼다(packages/agent/test/web-firebase.test.ts).
// 시험 전용 가짜 Google 로그인(표식 g9-fake-google)이 든 빌드는 올리지 않는다.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const API = (process.env.G9_HOSTING_API ?? 'https://firebasehosting.googleapis.com').replace(/\/+$/, '');
const FAKE_MARKER = 'g9-fake-google';
const POPULATE_BATCH = 1000;

const die = (msg, code = 1) => {
  console.error(`!! ${msg}`);
  process.exit(code);
};
const say = (msg) => console.log(`== ${msg}`);

export function parseArgs(argv) {
  const [cmd, ...rest] = argv;
  const o = { cmd, dryRun: false };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--dry-run') o.dryRun = true;
    else if (a.startsWith('--') && i + 1 < rest.length) o[a.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = rest[++i];
    else die(`모르는 인자: ${a}`, 2);
  }
  return o;
}

const PROJECT_RE = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const SITE_RE = /^[a-z0-9][a-z0-9-]{4,61}[a-z0-9]$/;
const REGION_RE = /^[a-z]+-[a-z]+[0-9]$/;
const SERVICE_RE = /^[a-z]([-a-z0-9]{0,61}[a-z0-9])?$/;

function token() {
  if (process.env.G9_ACCESS_TOKEN) return process.env.G9_ACCESS_TOKEN.trim();
  try {
    return execFileSync('gcloud', ['auth', 'print-access-token'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch {
    die('gcloud 접근 토큰을 받지 못했습니다 — Cloud Shell 에서 실행하세요(gcloud auth login)');
  }
  return '';
}

async function call(tok, project, method, url, body, { allow = [] } = {}) {
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${tok}`,
      'x-goog-user-project': project,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = null;
  }
  if (!res.ok && !allow.includes(res.status)) {
    const msg = json?.error?.message ?? text.slice(0, 300);
    throw new Error(`${method} ${url.replace(API, '')} → ${res.status}: ${msg}`);
  }
  return { status: res.status, json };
}

/** dist 아래 파일 목록 → [{path:'/index.html', abs, gz, hash}] */
export function collectFiles(dist) {
  const root = resolve(dist);
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir).sort()) {
      const abs = join(dir, name);
      const st = statSync(abs);
      if (st.isDirectory()) walk(abs);
      else if (st.isFile()) {
        const raw = readFileSync(abs);
        const gz = gzipSync(raw, { level: 9 });
        out.push({ path: `/${relative(root, abs).split(sep).join('/')}`, abs, raw, gz, hash: createHash('sha256').update(gz).digest('hex') });
      }
    }
  };
  walk(root);
  return out;
}

/** 버전 설정 — 화면 경로는 index.html, /api 는 Cloud Run 중계, 보안 머리글. CSP 는 index.html 의 meta(build_web.mjs WEB_CSP — /__/auth/* 에는 걸지 않음) */
export function versionConfig(service, region) {
  return {
    rewrites: [
      { glob: '/api/**', run: { serviceId: service, region } },
      { glob: '/webhooks/**', run: { serviceId: 'g9-crm-wa-relay', region } },
      { glob: '/connect/**', run: { serviceId: 'g9-crm-wa-relay', region } },
      { glob: '/privacy', run: { serviceId: 'g9-crm-wa-relay', region } },
      { glob: '**', path: '/index.html' },
    ],
    headers: [
      {
        glob: '**',
        headers: {
          'Cache-Control': 'no-cache',
          'X-Content-Type-Options': 'nosniff',
          // 같은 출처 /__/auth/iframe(Firebase 로그인)을 품어야 해서 DENY 가 아니라 SAMEORIGIN
          'X-Frame-Options': 'SAMEORIGIN',
          'Referrer-Policy': 'no-referrer',
          // Google 로그인 팝업과 이어져야 해서 same-origin 이 아니라 same-origin-allow-popups
          'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
          'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
          'X-Robots-Tag': 'noindex, nofollow',
        },
      },
      // 빌드 산출물(이름에 해시) — 1년 캐시(위 no-cache 를 덮음)
      { glob: '/assets/**', headers: { 'Cache-Control': 'public, max-age=31536000, immutable' } },
    ],
  };
}

export async function ensureSite({ project, site }) {
  if (!PROJECT_RE.test(project ?? '')) die(`프로젝트 ID 가 이상합니다: ${project}`, 2);
  const tok = token();
  for (const id of [site, `${project}-crm`]) {
    if (!SITE_RE.test(id ?? '')) continue;
    const got = await call(tok, project, 'GET', `${API}/v1beta1/projects/${project}/sites/${id}`, undefined, { allow: [403, 404] });
    if (got.status === 200) {
      console.log(`   사이트 ${id} 있음 — https://${id}.web.app`);
      return id;
    }
    const made = await call(tok, project, 'POST', `${API}/v1beta1/projects/${project}/sites?siteId=${encodeURIComponent(id)}`, {}, { allow: [400, 403, 409] });
    if (made.status === 200) {
      console.log(`   사이트 ${id} 만듦 — https://${id}.web.app`);
      return id;
    }
    console.log(`   사이트 이름 ${id} 를 쓸 수 없습니다(${made.status} ${made.json?.error?.message ?? ''}) — 다음 이름으로`);
  }
  die(`Hosting 사이트를 만들지 못했습니다 — Firebase 콘솔 › Hosting 에서 사이트를 하나 만든 뒤 --site <ID> 로 주세요`);
  return null;
}

export async function deploy({ project, site, dist, runService, region, dryRun }) {
  if (!PROJECT_RE.test(project ?? '')) die(`프로젝트 ID 가 이상합니다: ${project}`, 2);
  if (!SITE_RE.test(site ?? '')) die(`사이트 ID 가 이상합니다: ${site}`, 2);
  if (!SERVICE_RE.test(runService ?? '')) die(`Cloud Run 서비스 이름이 이상합니다: ${runService}`, 2);
  if (!REGION_RE.test(region ?? '')) die(`리전이 이상합니다: ${region}`, 2);
  if (!dist || !existsSync(join(dist, 'index.html'))) die(`화면 파일이 없습니다(${dist}/index.html) — 키트의 cloud/web/dist 가 있는지 확인하세요(개발 환경: node cloud/web/build_web.mjs)`);
  const files = collectFiles(dist);
  const fake = files.filter((f) => f.raw.includes(FAKE_MARKER));
  if (fake.length) die(`시험 전용 가짜 Google 로그인이 든 화면입니다(${fake.map((f) => f.path).join(', ')}) — node cloud/web/build_web.mjs 로 다시 만드세요`);
  const bytes = files.reduce((a, f) => a + f.raw.length, 0);
  say(`Hosting 배포 — 사이트 ${site} · 파일 ${files.length}개(${(bytes / 1024).toFixed(0)} KiB) · /api/** → Cloud Run ${runService}(${region})`);
  const config = versionConfig(runService, region);
  if (dryRun) {
    console.log(`+ POST ${API}/v1beta1/sites/${site}/versions  (rewrites ${config.rewrites.length} · headers ${config.headers.length})`);
    console.log(`+ populateFiles · 올리기(바뀐 파일만) · 확정(FINALIZED) · 공개(releases)`);
    return null;
  }
  const tok = token();
  const { json: version } = await call(tok, project, 'POST', `${API}/v1beta1/sites/${site}/versions`, {
    config,
    labels: { 'deployment-tool': 'g9-crm-kit' },
  });
  const vname = version?.name;
  if (!vname || !/^(projects\/[^/]+\/)?sites\/[^/]+\/versions\/[^/]+$/.test(vname)) die(`버전 이름을 받지 못했습니다: ${JSON.stringify(version).slice(0, 200)}`);
  let uploaded = 0;
  for (let i = 0; i < files.length; i += POPULATE_BATCH) {
    const batch = files.slice(i, i + POPULATE_BATCH);
    const { json: pop } = await call(tok, project, 'POST', `${API}/v1beta1/${vname}:populateFiles`, {
      files: Object.fromEntries(batch.map((f) => [f.path, f.hash])),
    });
    const need = new Set(pop?.uploadRequiredHashes ?? []);
    if (need.size && !pop?.uploadUrl) die('올릴 주소(uploadUrl)를 받지 못했습니다');
    for (const f of batch) {
      if (!need.has(f.hash)) continue;
      need.delete(f.hash);
      const res = await fetch(`${pop.uploadUrl}/${f.hash}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tok}`, 'x-goog-user-project': project, 'Content-Type': 'application/octet-stream' },
        body: f.gz,
      });
      if (!res.ok) die(`${f.path} 올리기 실패 → ${res.status}: ${(await res.text()).slice(0, 200)}`);
      uploaded += 1;
    }
  }
  await call(tok, project, 'PATCH', `${API}/v1beta1/${vname}?update_mask=status`, { status: 'FINALIZED' });
  const { json: rel } = await call(tok, project, 'POST', `${API}/v1beta1/sites/${site}/releases?versionName=${encodeURIComponent(vname)}`, {
    message: 'G9 CRM 키트 배포',
  });
  console.log(`   버전 ${vname.split('/').pop()} · 올림 ${uploaded}개(나머지는 이미 있음) · 공개 ${rel?.name ?? '?'}`);
  console.log(`   https://${site}.web.app`);
  return { version: vname, uploaded, release: rel?.name ?? null };
}

// fileURLToPath, not URL.pathname: a kit unpacked under a path with spaces or Korean is percent-encoded there
const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const o = parseArgs(process.argv.slice(2));
  try {
    if (o.cmd === 'ensure-site') {
      const id = await ensureSite(o);
      console.log(id);
    } else if (o.cmd === 'deploy') {
      await deploy(o);
    } else {
      die('사용: deploy_hosting.mjs ensure-site --project P --site S | deploy --project P --site S --dist DIR --run-service SVC --region R [--dry-run]', 2);
    }
  } catch (e) {
    die(e instanceof Error ? e.message : String(e));
  }
}
