/**
 * G9 CRM — 클라우드판 Apps Script 웹 앱 (문의·검색 · 발송 승인 · 메시지 로그)
 *
 * CRM 가상 머신(g9-crm)이 비공개 CRM 버킷에 올리는 파일을 읽습니다. 경매 데이터 버킷(g9-g9auto-data)과는 다른 버킷입니다.
 *   state/summary.json     요약(승인 대기 · 오늘 메시지 · 미처리 · 분류별 수) — VM 이 30초마다 확인, 바뀔 때만 올림
 *   state/messages.json    메시지 로그(최근 14일 · 최대 2,000건) — 개인정보를 지운 사본만(원문은 VM DB 밖으로 안 나감)
 *   state/approvals.json   발송 승인 대기(고객에게 그대로 나갈 메시지 + 내부 확인 표) · 최근 결정 20건
 *   state/inquiries.json   문의·검색: 최근 14일 문의(최대 300건) + 문의 시험 20건 — 입력 값(해석한 조건) · AAA 반환 값(검색 결과)
 *   state/tests/<id>.json  문의 시험 결과 하나(getTest) — VM 이 마지막 20건만 남김
 * 화면의 [검색]·[승인]·[반려]·[처리 상태]·[분류 저장] → submitRequest 가 requests/<id>.json 에 요청만 올림
 *   → VM(crm cloud-sync)이 관리 화면과 같은 경로로 처리하고 requests/<id>.done.json(결과)을 올림 → 화면은 requestResult 로 읽음
 *   버킷에 쓸 수 있는 계정은 CRM VM 서비스 계정 · 승인자 · 프로젝트 소유자뿐(bootstrap 이 정함) — 이것이 접근 통제
 *   요청의 actor 는 이 화면이 적는 기록. VM 은 그 계정이 CRM_CLOUD_APPROVERS(설치 때 Cloud Shell 계정)에 있을 때만 처리
 * 승인해도 발송은 VM 설정(WA_SEND_ENABLED=false)을 따릅니다 — 처음에는 아무것도 보내지 않습니다.
 * 화면: 기본 = CRM 화면 · ?diag = 진단(버킷 연결 · 상태 파일 시각 · 버전 · 배포 주소)
 * 배포: 배포 → 새 배포 → 유형 웹 앱 → 실행 사용자 "나" · 액세스 권한 "나만"
 * 내부 매입 검토용 — 외부 공유 금지
 */
var BUCKET = 'g9-crm-data-PROJECT';  // ← 설치 때 안내된 버킷 이름으로 바꾸세요
var GS_VERSION = 'crm-0.6.0';        // 이 Code.gs 의 버전 — 화면 '요약'과 ?diag 에서 확인
var API = 'https://storage.googleapis.com/storage/v1/b/';
var UPLOAD = 'https://storage.googleapis.com/upload/storage/v1/b/';
var STATE_FILES = { summary: 'state/summary.json', messages: 'state/messages.json', approvals: 'state/approvals.json', inquiries: 'state/inquiries.json' };
var TESTS_PREFIX = 'state/tests/';
/** 화면 요청 종류(계약 schema_version 1 — VM packages/agent/src/cloud/bridge.ts 와 같게) */
var REQUEST_KINDS = ['DISPATCH_APPROVE', 'DISPATCH_REJECT', 'MESSAGE_RELABEL', 'MESSAGE_STATE', 'INQUIRY_TEST'];
/** 메시지 분류 코드(packages/agent/src/messages/taxonomy.ts MESSAGE_LABELS 와 같게) */
var MESSAGE_LABELS = ['inquiry.stock', 'inquiry.price', 'file.photo', 'file.video', 'doc.contract', 'doc.registration', 'doc.deregistration',
  'doc.export_declaration', 'fund.transfer', 'other.greeting', 'other.thanks', 'other.opt_out', 'other.unknown'];
var MESSAGE_STATES = ['open', 'doing', 'done'];
var REQUEST_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
var MAX_REQUEST_BYTES = 16 * 1024;   // VM 은 16 KiB 넘는 요청을 처리하지 않음
var MAX_NOTE_CHARS = 200;            // 메모 — VM 이 결정 · 분류 기록에 남기는 길이(넘으면 VM 도 거절)
var MAX_INQUIRY_CHARS = 2000;        // 문의 시험 — VM 이 받는 문의 길이(글자 수)

function doGet(e) {
  var p = (e && e.parameter) || {};
  if (p.diag !== undefined) return diagPage_();
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('G9 CRM')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover');
}

/* ── 버킷(GCS JSON API) ───────────────────────────── */
/** BUCKET 을 안 바꿨거나 버킷 이름 형식이 아니면 바로 알림(버킷에 묻기 전) */
function bucketCheck_() {
  if (/PROJECT/.test(BUCKET)) throw new Error('Code.gs 맨 위 BUCKET 을 설치 때 나온 버킷 이름(예: g9-crm-data-g9auto)으로 바꾸고 저장 → 배포 관리 → 새 버전으로 배포하세요');
  if (!/^[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]$/.test(BUCKET)) throw new Error('BUCKET 이름 형식이 아닙니다: ' + BUCKET);
}
/** 버킷 응답 코드 → 할 일 */
function bucketHint_(code) {
  if (code === 400) return 'BUCKET 이름을 확인하세요';
  if (code === 401) return '다시 로그인하거나 getState 를 한 번 실행해 권한을 승인하세요';
  if (code === 403) return '이 계정에 버킷 권한이 없습니다 — 배포 계정을 APPROVERS 로 bootstrap 을 다시 실행하세요';
  if (code === 404) return 'BUCKET 이름이 맞는지 · 설치가 끝났는지 확인하세요';
  return '잠시 뒤 다시 시도하세요';
}
function headers_() { return { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }; }
function objBase_(name) { return API + encodeURIComponent(BUCKET) + '/o/' + encodeURIComponent(name); }
function objUrl_(name) { return objBase_(name) + '?alt=media'; }
function metaUrl_(name) { return objBase_(name) + '?fields=' + encodeURIComponent('name,generation,updated,size'); }

function gcsText_(name) {
  var r = UrlFetchApp.fetch(objUrl_(name), { headers: headers_(), muteHttpExceptions: true });
  if (r.getResponseCode() === 404) return null;
  if (r.getResponseCode() !== 200) throw new Error('버킷 읽기 오류 ' + r.getResponseCode() + ' — ' + r.getContentText().slice(0, 180));
  return r.getContentText('UTF-8');
}

function gcsList_(prefix, limit) {
  var out = [], token = '';
  do {
    var url = API + encodeURIComponent(BUCKET) + '/o?prefix=' + encodeURIComponent(prefix) +
      '&fields=' + encodeURIComponent('items(name,updated,size),nextPageToken') + (limit ? '&maxResults=' + Math.min(limit, 1000) : '') + (token ? '&pageToken=' + encodeURIComponent(token) : '');
    var r = UrlFetchApp.fetch(url, { headers: headers_(), muteHttpExceptions: true });
    if (r.getResponseCode() !== 200) throw new Error('버킷 목록 오류 ' + r.getResponseCode() + ' — ' + r.getContentText().slice(0, 180));
    var j = JSON.parse(r.getContentText());
    (j.items || []).forEach(function (it) { out.push(it); });
    token = j.nextPageToken || '';
  } while (token && (!limit || out.length < limit));
  return out;
}

/** 새 파일만 씀(같은 이름이 있으면 실패 — ifGenerationMatch=0) */
function gcsCreateJson_(name, value) {
  var body = JSON.stringify(value);
  var r = UrlFetchApp.fetch(UPLOAD + encodeURIComponent(BUCKET) + '/o?uploadType=media&ifGenerationMatch=0&name=' + encodeURIComponent(name),
    { method: 'post', contentType: 'application/json; charset=utf-8', payload: body, headers: headers_(), muteHttpExceptions: true });
  var code = r.getResponseCode();
  if (code === 412) throw new Error('같은 요청 번호가 이미 있습니다 — 다시 눌러 주세요');
  if (code !== 200) throw new Error('요청을 버킷에 쓰지 못했습니다(' + code + ') — ' + bucketHint_(code));
}

function account_() {
  try { return String(Session.getEffectiveUser().getEmail() || ''); } catch (e) { return ''; }
}

/* ── 화면이 부르는 함수(google.script.run) ───────────────────────────── */
/**
 * CRM 상태 — 화면이 30초마다 부름. 바뀐 파일만 보냄
 * @param {Object=} have  화면이 가진 파일의 버킷 세대 { summary: '…', messages: '…', approvals: '…', inquiries: '…' }
 * @return {{summary:Object, messages:Object, approvals:Object, inquiries:Object, account:string, gs_version:string, bucket:string,
 *           files:Object, unchanged:string[], errors:Object, now:string}}
 *   summary·messages·approvals·inquiries: 파일 내용(없으면 null) · unchanged 에 든 이름은 null 로 보냄 — 화면은 가진 것을 그대로 둠
 *   (화면이 가진 것과 같은 세대이거나, 이번에 내용을 읽지 못함: 읽는 사이에 VM 이 새로 올렸거나 일시 오류 → 다음 갱신 때 다시)
 */
function getState(have) {
  bucketCheck_();
  have = have || {};
  var keys = Object.keys(STATE_FILES);
  var out = { summary: null, messages: null, approvals: null, inquiries: null, account: account_(), gs_version: GS_VERSION, bucket: BUCKET,
    files: {}, unchanged: [], errors: {}, now: new Date().toISOString() };
  var metas = UrlFetchApp.fetchAll(keys.map(function (k) { return { url: metaUrl_(STATE_FILES[k]), headers: headers_(), muteHttpExceptions: true }; }));
  var need = [];
  keys.forEach(function (k, i) {
    var r = metas[i], code = r.getResponseCode();
    if (code === 404) { out.files[k] = null; return; }
    if (code !== 200) throw new Error('버킷 읽기 오류 ' + code + ' — ' + r.getContentText().slice(0, 180) + ' (BUCKET 이름 · 권한 확인: ?diag)');
    var m = JSON.parse(r.getContentText());
    out.files[k] = { generation: String(m.generation || ''), updated: String(m.updated || ''), size: Number(m.size || 0) };
    if (have[k] && String(have[k]) === out.files[k].generation) out.unchanged.push(k);
    else need.push(k);
  });
  if (keys.every(function (k) { return out.files[k] === null; })) {
    // GCS answers 404 for a missing bucket too: tell "no state files yet" apart from a wrong BUCKET
    try { gcsList_('state/', 1); } catch (e) { throw new Error(String(e && e.message || e) + ' (BUCKET 이름 · 권한 확인: ?diag)'); }
  }
  if (need.length) {
    var got = UrlFetchApp.fetchAll(need.map(function (k) {
      return { url: objUrl_(STATE_FILES[k]) + '&generation=' + encodeURIComponent(out.files[k].generation), headers: headers_(), muteHttpExceptions: true };
    }));
    need.forEach(function (k, i) {
      var code = got[i].getResponseCode();
      // not read this time: the screen keeps what it shows (404 = the VM wrote a new generation in between → next refresh)
      if (code !== 200) { out.unchanged.push(k); if (code !== 404) out.errors[k] = '읽기 오류 ' + code; return; }
      try { out[k] = JSON.parse(got[i].getContentText('UTF-8')); }
      catch (e) { out.unchanged.push(k); out.errors[k] = '파일 형식 오류'; }
    });
  }
  return out;
}

/**
 * 요청 올리기 — VM 이 처리(30초 안팎)
 * @param {{kind:string, dispatch_id?:string, message_id?:string, labels?:string[], state?:string, note?:string, text?:string, date?:string}} req
 *   INQUIRY_TEST: text(문의, 2,000자까지) · date(AAA 날짜 YYYY-MM-DD, 비우면 가장 최근) — 검색만, 발송 없음
 * @return {string} 요청 번호(requestResult 로 결과 확인)
 */
function submitRequest(req) {
  bucketCheck_();
  req = req || {};
  var kind = String(req.kind || '');
  if (REQUEST_KINDS.indexOf(kind) < 0) throw new Error('알 수 없는 요청: ' + kind.slice(0, 30));
  var actor = account_();
  if (!/^[^@\s]+@[^@\s]+$/.test(actor)) throw new Error('계정 이메일을 읽지 못했습니다 — appsscript.json 의 userinfo.email 권한을 승인하세요');
  var o = { schema_version: 1, id: Utilities.getUuid().replace(/-/g, ''), kind: kind };
  if (kind === 'INQUIRY_TEST') {
    var text = String(req.text == null ? '' : req.text).trim();
    if (!text) throw new Error('문의 내용을 입력하세요');
    if (Array.from(text).length > MAX_INQUIRY_CHARS) throw new Error('문의는 ' + MAX_INQUIRY_CHARS + '자까지입니다');
    o.text = text;
    var date = String(req.date == null ? '' : req.date).trim();
    if (date) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(Date.parse(date + 'T00:00:00Z')) || new Date(date + 'T00:00:00Z').toISOString().slice(0, 10) !== date) throw new Error('날짜는 YYYY-MM-DD 로 적으세요');
      o.date = date;
    }
    o.actor = actor;
    o.at = new Date().toISOString();
    o.gs_version = GS_VERSION;
    if (Utilities.newBlob(JSON.stringify(o)).getBytes().length > MAX_REQUEST_BYTES) throw new Error('요청이 너무 큽니다');
    gcsCreateJson_('requests/' + o.id + '.json', o);
    return o.id;
  }
  if (kind === 'DISPATCH_APPROVE' || kind === 'DISPATCH_REJECT') {
    o.dispatch_id = refId_(req.dispatch_id, '발송');
  } else {
    o.message_id = refId_(req.message_id, '메시지');
    if (kind === 'MESSAGE_RELABEL') {
      if (!Array.isArray(req.labels) || !req.labels.length) throw new Error('분류를 하나 이상 고르세요');
      var labels = [];
      req.labels.forEach(function (l) {
        l = String(l);
        if (MESSAGE_LABELS.indexOf(l) < 0) throw new Error('알 수 없는 분류: ' + l.slice(0, 40));
        if (labels.indexOf(l) < 0) labels.push(l);
      });
      o.labels = labels;
    } else {
      var st = String(req.state || '');
      if (MESSAGE_STATES.indexOf(st) < 0) throw new Error('처리 상태를 고르세요');
      o.state = st;
    }
  }
  var note = String(req.note == null ? '' : req.note).trim();
  if (note.length > MAX_NOTE_CHARS) throw new Error('메모는 ' + MAX_NOTE_CHARS + '자까지입니다');
  if (note) o.note = note;
  o.actor = actor;
  o.at = new Date().toISOString();
  o.gs_version = GS_VERSION;
  if (Utilities.newBlob(JSON.stringify(o)).getBytes().length > MAX_REQUEST_BYTES) throw new Error('요청이 너무 큽니다');
  gcsCreateJson_('requests/' + o.id + '.json', o);
  return o.id;
}

function refId_(v, what) {
  var s = String(v == null ? '' : v);
  if (!s || s.length > 200 || /[\x00-\x1f\x7f]/.test(s)) throw new Error(what + ' 번호가 올바르지 않습니다');
  return s;
}

/**
 * 요청 결과 — VM 이 처리했으면 {schema_version, id, ok, error?, result?, at}, 아직이면 null
 *   문의 시험(INQUIRY_TEST)이면 result = 'state/tests/<id>.json' → getTest(id) 로 읽음
 * @param {string} id  submitRequest 가 돌려준 번호
 */
function requestResult(id) {
  bucketCheck_();
  id = String(id || '');
  if (!REQUEST_ID_RE.test(id)) throw new Error('요청 번호 오류');
  var t = gcsText_('requests/' + id + '.done.json');
  return t === null ? null : JSON.parse(t);
}

/**
 * 문의 시험 결과 — state/tests/<id>.json ({schema_version, generated_at, id, inquiry}), 없으면(VM 이 20건 넘어 지웠거나 아직) null
 * @param {string} id  submitRequest 가 돌려준 번호
 */
function getTest(id) {
  bucketCheck_();
  id = String(id || '');
  if (!REQUEST_ID_RE.test(id)) throw new Error('요청 번호 오류');
  var t = gcsText_(TESTS_PREFIX + id + '.json');
  return t === null ? null : JSON.parse(t);
}

/* ── ?diag — 진단 화면(읽기만) ───────────────────────────── */
function diagPage_() {
  var esc = function (x) { return String(x == null ? '' : x).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var url = '', rows = [], err = '', reach = false, waiting = 0;
  try { url = ScriptApp.getService().getUrl() || ''; } catch (e) { url = ''; }
  try {
    bucketCheck_();
    gcsList_('state/', 1);
    reach = true;
    var st = getState();
    Object.keys(STATE_FILES).forEach(function (k) {
      var f = st.files[k], doc = st[k];
      rows.push([STATE_FILES[k], f ? f.updated : '없음', doc && doc.generated_at ? doc.generated_at : '', doc && doc.kit_version ? doc.kit_version : '', f ? f.size : '']);
    });
  } catch (e) { err = String(e && e.message || e); }
  if (reach) {
    try {
      var names = {}, ids = [];
      gcsList_('requests/', 2000).forEach(function (it) {
        var m = /^requests\/([A-Za-z0-9_-]+)(\.done)?\.json$/.exec(it.name);
        if (!m) return;
        if (m[2]) names[m[1]] = true; else ids.push(m[1]);
      });
      waiting = ids.filter(function (id) { return !names[id]; }).length;
    } catch (e) { err += (err ? ' / ' : '') + 'requests: ' + String(e && e.message || e); }
  }
  var html = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>G9 CRM 진단</title>'
    + '<style>body{font:13px/1.5 system-ui,sans-serif;padding:16px;color:#222;background:#fff}table{border-collapse:collapse;margin:8px 0 16px}td,th{border:1px solid #ddd;padding:4px 9px;text-align:left;word-break:break-all}th{background:#f3f5f8}code{background:#f3f5f8;padding:1px 5px;border-radius:3px;word-break:break-all}.ok{color:#0a7d3c}.bad{color:#b3261e}'
    + '@media (prefers-color-scheme: dark){body{background:#14181c;color:#e3e7eb}th,code{background:#232a31}td,th{border-color:#3a434c}.ok{color:#5fd08e}.bad{color:#ff8a80}}</style>'
    + '<h2>G9 CRM 웹 앱 진단</h2>'
    + '<p><b>앱 스크립트(Code.gs)</b>: <code>' + esc(GS_VERSION) + '</code> · 계정: <code>' + esc(account_()) + '</code></p>'
    + '<p><b>배포 주소</b>: <code>' + esc(url) + '</code></p>'
    + '<p><b>버킷</b>: <code>' + esc(BUCKET) + '</code> — ' + (reach ? '<span class="ok">연결됨</span>' : '<span class="bad">연결 안 됨</span>') + '</p>'
    + (BUCKET.indexOf('PROJECT') >= 0 ? '<p class="bad">Code.gs 의 BUCKET 을 설치 때 안내된 버킷 이름으로 바꾸고 새 버전으로 배포하세요.</p>' : '')
    + '<h3>상태 파일(VM 이 올림)</h3><table><tr><th>파일</th><th>올린 시각</th><th>만든 시각</th><th>키트</th><th>크기</th></tr>'
    + rows.map(function (r) { return '<tr><td>' + esc(r[0]) + '</td><td>' + esc(r[1]) + '</td><td>' + esc(r[2]) + '</td><td>' + esc(r[3]) + '</td><td>' + esc(r[4]) + '</td></tr>'; }).join('') + '</table>'
    + '<p>처리 대기 요청: <b>' + esc(waiting) + '</b>건' + (waiting ? ' — 오래 남아 있으면 VM 에서 <code>sudo g9crm status</code> · <code>sudo g9crm log sync</code> 로 확인' : '') + '</p>'
    + '<p>상태 파일이 없으면 VM 에서 <code>sudo g9crm sync</code> 로 한 번 올려 보세요. 배포는 하나만 쓰고, 갱신은 <b>배포 관리 → 연필 → 버전: 새 버전 → 배포</b>(새 배포를 만들면 주소가 바뀜).</p>'
    + (err ? '<p class="bad">오류: ' + esc(err) + '</p>' : '') + '<p style="color:#777">내부 매입 검토용 — 외부 공유 금지</p>';
  return HtmlService.createHtmlOutput(html).setTitle('G9 CRM 진단').setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}
