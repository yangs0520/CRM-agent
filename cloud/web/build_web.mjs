#!/usr/bin/env node
// G9 CRM dedicated screen (kit 0.12.7, PRD R17 G안 — https://g9-crm.web.app): the Firebase Hosting files, built from the
// Apps Script screen's own page (cloud/apps_script/Index.html — one page for both paths) at kit build time:
//   node cloud/web/build_web.mjs [출력 폴더]      (기본 cloud/web/dist — make_kit.sh 가 키트에 넣음, Cloud Shell 에서는 빌드 안 함)
//   index.html      the page's markup + CSP (meta) — no inline script or style
//   assets/app-<해시>.css · app-<해시>.js   the page's <style> and <script>, as they are
//   assets/auth-<해시>.js   auth-entry.js bundled with @firebase/app + @firebase/auth (esbuild, IIFE, minified, licences kept)
//   manifest.webmanifest · robots.txt   home screen (standalone) · no indexing
// The CSP: scripts from this origin (+ apis.google.com, which Firebase's sign-in loads), connections to this origin and
// Google's sign-in APIs, frames from this origin (/__/auth/iframe) and accounts.google.com, images from this origin and
// data: (the logo, thumbnails), no inline script, no inline style element (style attributes are set through the CSSOM).
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../..');
export const INDEX_HTML = join(ROOT, 'cloud/apps_script/Index.html');

export const WEB_CSP = [
  "default-src 'none'",
  "script-src 'self' https://apis.google.com",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com",
  "frame-src 'self' https://accounts.google.com",
  "manifest-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const hash8 = (text) => createHash('sha256').update(text).digest('hex').slice(0, 10);

/** The page split into markup, style and script (Index.html has one <style> in <head> and one <script> at the end of <body>). */
export function splitIndex(html) {
  const style = /<style>\n?([\s\S]*?)<\/style>/u.exec(html);
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/gu)];
  const body = /<body>([\s\S]*?)<script>/u.exec(html);
  if (!style || scripts.length !== 1 || !body) throw new Error('Index.html 의 모양이 예상과 다릅니다(<style> 하나 · 끝의 <script> 하나)');
  if (/\son[a-z]+\s*=/iu.test(body[1]) || /\sstyle\s*=/iu.test(body[1])) throw new Error('Index.html 본문에 인라인 이벤트 · style 속성이 있습니다 — CSP 가 막습니다');
  return { css: style[1], js: scripts[0][1], body: body[1].trim() };
}

/** Bundle auth-entry.js with the Firebase SDK (esbuild from the repository's node_modules). */
export async function bundleAuth() {
  const { build } = await import('esbuild');
  const out = await build({
    entryPoints: [join(HERE, 'auth-entry.js')],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: ['es2020'],
    minify: true,
    legalComments: 'eof',
    write: false,
    logLevel: 'silent',
  });
  return out.outputFiles[0].text;
}

/**
 * Write the site into `out`. `authJs` replaces the bundled sign-in (tests: a fake provider — deploy_hosting.mjs refuses
 * a build that carries the fake's marker).
 */
export async function buildWeb({ out = join(HERE, 'dist'), authJs = null, indexHtml = readFileSync(INDEX_HTML, 'utf8') } = {}) {
  const { css, js, body } = splitIndex(indexHtml);
  const auth = authJs ?? (await bundleAuth());
  const files = {
    [`assets/app-${hash8(css)}.css`]: css,
    [`assets/auth-${hash8(auth)}.js`]: auth,
    [`assets/app-${hash8(js)}.js`]: js,
  };
  const [cssName, authName, jsName] = Object.keys(files);
  const index = `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="${WEB_CSP}">
<meta name="referrer" content="no-referrer">
<meta name="robots" content="noindex, nofollow">
<meta name="color-scheme" content="light dark">
<meta name="theme-color" content="#1d5bb8">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="G9 CRM">
<meta name="description" content="G9 CRM — 내부 매입 검토용 — 외부 공유 금지">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="icon" href="data:,">
<link rel="stylesheet" href="/${cssName}">
<title>G9 CRM</title>
</head>
<body>
${body}
<script src="/${authName}"></script>
<script src="/${jsName}"></script>
</body>
</html>
`;
  rmSync(out, { recursive: true, force: true });
  mkdirSync(join(out, 'assets'), { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(out, name), text);
  writeFileSync(join(out, 'index.html'), index);
  writeFileSync(join(out, 'manifest.webmanifest'), `${JSON.stringify({ name: 'G9 CRM', short_name: 'G9 CRM', lang: 'ko', start_url: '/', scope: '/', display: 'standalone', background_color: '#f6f7f9', theme_color: '#1d5bb8' }, null, 2)}\n`);
  writeFileSync(join(out, 'robots.txt'), 'User-agent: *\nDisallow: /\n');
  return { out, files: ['index.html', ...Object.keys(files), 'manifest.webmanifest', 'robots.txt'] };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    const r = await buildWeb({ out: process.argv[2] ? resolve(process.argv[2]) : undefined });
    const size = r.files.reduce((a, f) => a + readFileSync(join(r.out, f)).length, 0);
    console.log(`   전용 주소 화면: ${r.files.length}개 파일 · ${(size / 1024).toFixed(0)} KiB → ${r.out}`);
  } catch (e) {
    console.error(`!! 전용 주소 화면을 만들지 못했습니다: ${e instanceof Error ? e.message : e}`);
    process.exit(1);
  }
}
