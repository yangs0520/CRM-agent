/**
 * The one-time WhatsApp coexistence connect page (PRD §3 D23, kit 0.8.0): Embedded Signup v4 with
 * `featureType: whatsapp_business_app_onboarding`, served by `crm wa-connect` (connect.ts) at /connect/<link>.
 *
 * Flow in the browser: the Facebook JS SDK loads (FB.init with the app id and the Graph version) → [연결 시작] →
 * FB.login with the ES configuration (response_type code) → Meta's popup posts a `WA_EMBEDDED_SIGNUP` session message
 * (FINISH… with waba_id / phone_number_id, CANCEL with the step, ERROR with Meta's text) and the login callback gets a
 * code that lives 30 seconds → the page POSTs {code, waba_id?, phone_number_id?, event?} to the finish path at once
 * (waiting at most 1.5 s for the session message) and shows the VM's answer. A failure can be retried with a new login.
 *
 * Rules: no external resource but the SDK (connect.facebook.net); one inline script and one inline style, both with the
 * response's CSP nonce; the settings travel as JSON in <script type="application/json"> with `<`, `>`, `&`, U+2028/2029
 * escaped and are read with textContent; every DOM update uses textContent (Meta's error text and the verified name are
 * never parsed as HTML); session messages are accepted only from https origins whose hostname is facebook.com or ends with
 * .facebook.com. The page never sees the access token or the app secret.
 */

export const FB_SDK_URL = "https://connect.facebook.net/en_US/sdk.js";
export const CONNECT_PAGE_TITLE = "G9 CRM — WhatsApp Business 앱 연결";
/** How long the page waits for Meta's session message after the login callback gave a code. */
export const SESSION_WAIT_MS = 1500;
/** The SDK is reported missing after this long. */
export const SDK_WAIT_MS = 15_000;

const NONCE_RE = /^[A-Za-z0-9+/_-]{16,64}={0,2}$/u;

export interface ConnectPageInput {
  appId: string;
  configId: string;
  /** FB.init version, the Graph version of the exchange (v24.0). */
  graphVersion: string;
  /** Same-origin path of the finish POST (/connect/<link>/finish). */
  finishPath: string;
  /** The response's CSP nonce. */
  nonce: string;
  /** "2026-10-13 16:05 KST" - when the link stops working. */
  deadline?: string;
}

/** The page's Content-Security-Policy (only the SDK host and the nonce'd inline script and style). */
export function connectCsp(nonce: string): string {
  if (!NONCE_RE.test(nonce)) throw new Error("bad CSP nonce");
  return [
    "default-src 'none'",
    `script-src 'nonce-${nonce}' https://connect.facebook.net`,
    `style-src 'nonce-${nonce}'`,
    "img-src 'self' data: https://*.facebook.com https://*.fbcdn.net",
    "connect-src 'self' https://*.facebook.com https://connect.facebook.net",
    "frame-src https://*.facebook.com",
    "form-action 'none'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
  ].join("; ");
}

/** JSON that can sit inside a <script> element: nothing in a value can close the element or open a comment. */
export function scriptJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</gu, "\\u003c")
    .replace(/>/gu, "\\u003e")
    .replace(/&/gu, "\\u0026")
    .replace(/\u2028/gu, "\\u2028")
    .replace(/\u2029/gu, "\\u2029");
}

const escText = (s: string): string => s.replace(/&/gu, "&amp;").replace(/</gu, "&lt;").replace(/>/gu, "&gt;").replace(/"/gu, "&quot;").replace(/'/gu, "&#x27;");

const STYLE = `
:root { color-scheme: light dark; --bg: #f6f7f9; --card: #ffffff; --ink: #1c2430; --muted: #5b6573; --line: #dde2e8;
  --accent: #1f7a4d; --accent-ink: #ffffff; --ok: #1f7a4d; --warn: #9a5b00; --err: #b3261e; }
@media (prefers-color-scheme: dark) {
  :root { --bg: #14181d; --card: #1d232a; --ink: #e8ecf1; --muted: #a3adba; --line: #2f3742; --accent: #3fae78;
    --accent-ink: #0d1a12; --ok: #5cc794; --warn: #e0a64a; --err: #f08a80; }
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--ink); font: 16px/1.6 system-ui, -apple-system, "Segoe UI", "Malgun Gothic", "Apple SD Gothic Neo", sans-serif;
  word-break: keep-all; overflow-wrap: break-word; }
main { max-width: 640px; margin: 32px auto; padding: 24px; background: var(--card); border: 1px solid var(--line); border-radius: 12px; }
.tag { margin: 0 0 4px; color: var(--muted); font-size: 13px; }
h1 { margin: 0 0 12px; font-size: 22px; line-height: 1.35; }
ol { padding-left: 22px; }
li { margin: 6px 0; }
.note { color: var(--muted); font-size: 14px; }
button { font: inherit; font-weight: 600; padding: 10px 22px; border: 0; border-radius: 8px; background: var(--accent); color: var(--accent-ink); cursor: pointer; }
button:disabled { opacity: .5; cursor: default; }
#status { min-height: 1.6em; margin: 16px 0 4px; font-weight: 600; }
#detail { margin: 0; color: var(--muted); font-size: 14px; }
.ok { color: var(--ok); } .warn { color: var(--warn); } .err { color: var(--err); }
@media (max-width: 480px) { main { margin: 0; border-radius: 0; border-left: 0; border-right: 0; padding: 20px 16px; } }
`;

// ES2017, no modules: runs as the page's one inline script, before the SDK tag.
const SCRIPT = `
(function () {
  "use strict";
  var cfg = JSON.parse(document.getElementById("cfg").textContent);
  var startBtn = document.getElementById("start");
  var statusEl = document.getElementById("status");
  var detailEl = document.getElementById("detail");
  var ID = /^[0-9]{5,25}$/;
  var FINISH_EVENTS = ["FINISH", "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING", "FINISH_ONLY_WABA"];
  var sdkReady = false, sdkFailed = false, busy = false, closed = false;
  var session = null, notice = null, waiters = [];

  function show(text, kind, detail) {
    statusEl.textContent = text;
    statusEl.className = kind || "";
    detailEl.textContent = detail || "";
  }
  function idOrNull(v) {
    var s = typeof v === "string" || typeof v === "number" ? String(v) : "";
    return ID.test(s) ? s : null;
  }
  function short(v, n) {
    return (typeof v === "string" ? v : "").replace(/[\\u0000-\\u001f\\u007f]/g, " ").trim().slice(0, n);
  }
  function fromFacebook(origin) {
    try {
      var u = new URL(origin);
      return u.protocol === "https:" && (u.hostname === "facebook.com" || /\\.facebook\\.com$/.test(u.hostname));
    } catch (e) {
      return false;
    }
  }
  function enable() {
    busy = false;
    startBtn.disabled = closed || !sdkReady;
  }

  window.addEventListener("message", function (ev) {
    if (!fromFacebook(ev.origin)) return;
    var d = ev.data;
    if (typeof d === "string") {
      try { d = JSON.parse(d); } catch (e) { return; }
    }
    if (!d || typeof d !== "object" || d.type !== "WA_EMBEDDED_SIGNUP") return;
    var data = d.data && typeof d.data === "object" ? d.data : {};
    if (FINISH_EVENTS.indexOf(d.event) >= 0) {
      session = { event: d.event, waba_id: idOrNull(data.waba_id), phone_number_id: idOrNull(data.phone_number_id) };
      waiters.splice(0).forEach(function (f) { f(); });
    } else if (d.event === "CANCEL") {
      var step = short(data.current_step, 80);
      notice = ["연결을 취소했습니다" + (step ? " (단계: " + step + ")" : "") + ".", "warn", "다시 [연결 시작]을 누르면 처음부터 진행합니다."];
      show(notice[0], notice[1], notice[2]);
    } else if (d.event === "ERROR") {
      notice = ["Meta 연결 화면에서 오류가 났습니다.", "err", short(data.error_message, 300) || "오류 내용 없음"];
      show(notice[0], notice[1], notice[2]);
    }
  });

  function waitSession(ms) {
    return new Promise(function (ok) {
      if (session) return ok();
      var t = setTimeout(ok, ms);
      waiters.push(function () { clearTimeout(t); ok(); });
    });
  }

  function finish(code) {
    var body = { code: code };
    if (session) {
      body.event = session.event;
      if (session.waba_id) body.waba_id = session.waba_id;
      if (session.phone_number_id) body.phone_number_id = session.phone_number_id;
    }
    return fetch(cfg.finishPath, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error"
    }).then(function (res) {
      return res.json().catch(function () { return { ok: false, message: "VM 응답을 읽지 못했습니다 (HTTP " + res.status + ")." }; });
    }).then(function (r) {
      if (r && r.ok === true) {
        closed = true;
        var last4 = typeof r.phone_last4 === "string" && /^[0-9]{4}$/.test(r.phone_last4) ? r.phone_last4 : null;
        var name = short(r.verified_name, 100);
        show("연결됨 — " + (last4 ? "번호 끝 " + last4 : "번호 확인됨") + (name ? " · " + name : ""), "ok",
          r.subscribed === true
            ? "VM 화면에 다음 할 일이 나옵니다. 이 창은 닫아도 됩니다."
            : "앱 구독(웹훅)은 실패했습니다 — VM 에서 sudo g9crm wa subscribe 를 실행하세요. 이 창은 닫아도 됩니다.");
        startBtn.hidden = true;
      } else {
        if (r && r.retry === false) closed = true;
        show(short(r && r.message, 400) || "연결하지 못했습니다.", "err",
          closed ? "이 주소는 닫혔습니다. VM 에서 sudo g9crm wa connect 를 다시 실행하세요." : "[연결 시작]을 다시 누르면 새로 시도합니다.");
      }
    }, function () {
      show("VM 에 닿지 못했습니다.", "err", "네트워크를 확인하고 [연결 시작]을 다시 누르세요.");
    }).then(enable);
  }

  function onLogin(response) {
    var code = response && response.authResponse && response.authResponse.code;
    if (typeof code !== "string" || !code) {
      if (notice) show(notice[0], notice[1], notice[2]);
      // no code and no word from Meta: usually the app's Facebook Login for Business settings
      else show("연결을 마치지 않았습니다.", "warn", "다시 [연결 시작]을 누르세요. 창이 바로 닫혔다면 Meta 개발자 앱의 Facebook 로그인(비즈니스) 설정을 확인하세요: JavaScript SDK로 로그인 '예' · JavaScript SDK 허용 도메인에 " + location.origin + " · 유효한 OAuth 리디렉션 URI 에 " + location.origin + "/ · WhatsApp Embedded Signup 구성. 앱이 개발 모드이면 앱 역할(관리자 · 개발자)이 있는 Facebook 계정으로만 로그인됩니다.");
      enable();
      return;
    }
    show("연결 정보를 VM 으로 보내는 중…", "");
    waitSession(${SESSION_WAIT_MS}).then(function () { return finish(code); });
  }

  startBtn.addEventListener("click", function () {
    if (!sdkReady || busy || closed) return;
    busy = true;
    startBtn.disabled = true;
    session = null;
    notice = null;
    show("Meta 연결 창에서 진행하세요…", "", "창이 안 보이면 팝업 차단을 풀고 다시 누르세요.");
    try {
      FB.login(function (response) { onLogin(response); }, {
        config_id: cfg.configId,
        response_type: "code",
        override_default_response_type: true,
        extras: { setup: {}, featureType: "whatsapp_business_app_onboarding", sessionInfoVersion: "3" }
      });
    } catch (e) {
      show("Meta 연결 창을 열지 못했습니다.", "err", short(e && e.message, 200));
      enable();
    }
  });

  function sdkFail(text) {
    if (sdkReady || sdkFailed) return;
    sdkFailed = true;
    show(text, "err", "광고 차단 · 추적 방지 기능을 끄거나 다른 브라우저(Chrome · Edge)로 새로고침하세요.");
  }
  document.addEventListener("error", function (ev) {
    if (ev.target && ev.target.id === "fb-sdk") sdkFail("Facebook SDK 를 불러오지 못했습니다.");
  }, true);
  setTimeout(function () { sdkFail("Facebook SDK 가 15초 안에 열리지 않았습니다."); }, ${SDK_WAIT_MS});

  window.fbAsyncInit = function () {
    try {
      FB.init({ appId: cfg.appId, autoLogAppEvents: true, xfbml: false, version: cfg.graphVersion });
    } catch (e) {
      sdkFail("Facebook SDK 를 시작하지 못했습니다.");
      return;
    }
    sdkReady = true;
    if (closed) return;
    show("준비됨 — [연결 시작]을 누르세요.", "");
    startBtn.disabled = false;
  };
})();
`;

/** The complete page (Korean). */
export function renderConnectPage(input: ConnectPageInput): string {
  const nonce = input.nonce;
  if (!NONCE_RE.test(nonce)) throw new Error("bad CSP nonce");
  const cfg = scriptJson({ appId: input.appId, configId: input.configId, graphVersion: input.graphVersion, finishPath: input.finishPath });
  const n = escText(nonce);
  const deadline = input.deadline ? ` · ${escText(input.deadline)} 까지` : "";
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta name="robots" content="noindex, nofollow">
<title>${escText(CONNECT_PAGE_TITLE)}</title>
<style nonce="${n}">${STYLE}</style>
</head>
<body>
<main>
<p class="tag">G9 CRM · 내부용 — 외부 공유 금지</p>
<h1>WhatsApp Business 앱 연결</h1>
<p>회사 휴대폰의 WhatsApp Business 앱 번호를 CRM(WhatsApp Cloud API)과 함께 쓰도록 연결합니다. 앱은 지금처럼 계속 쓸 수 있습니다.</p>
<ol>
<li>이 페이지는 <strong>PC 브라우저</strong>에서, 비즈니스 포트폴리오를 관리하는 Facebook 계정으로 로그인한 채 엽니다.</li>
<li><strong>연결 시작</strong>을 누르고 Meta 창에서 <strong>기존 WhatsApp Business 앱 연결</strong>을 고릅니다.</li>
<li>휴대폰의 WhatsApp Business 앱에 온 안내에서 연결을 확인하고 <strong>채팅 기록 공유</strong>에 동의합니다.</li>
<li>여기에 “연결됨”이 나오면 끝입니다. 다음 단계는 VM 화면에 나옵니다.</li>
</ol>
<p class="note">이 주소는 한 번만 쓰입니다${deadline}. 다른 사람에게 보내지 마세요.</p>
<button id="start" type="button" disabled>연결 시작</button>
<p id="status" role="status" aria-live="polite">Facebook SDK 를 불러오는 중…</p>
<p id="detail"></p>
</main>
<script type="application/json" id="cfg">${cfg}</script>
<script nonce="${n}">${SCRIPT}</script>
<script id="fb-sdk" async defer crossorigin="anonymous" src="${FB_SDK_URL}" nonce="${n}"></script>
</body>
</html>
`;
}
