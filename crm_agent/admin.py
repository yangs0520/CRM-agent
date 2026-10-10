"""Admin screen (관리 화면): set the offer markup (제시용 가산 비율) of a workspace.

    crm-agent -w <workspace> admin            # then open http://127.0.0.1:8765

Standard library only. The server binds to the loopback interface and refuses any
other address - reach it from another machine through an SSH tunnel or an
authenticating reverse proxy. Requests must carry a loopback Host header (against
DNS rebinding) and every form post a per-process CSRF token. Each change is
appended to the workspace's ``admin_log.jsonl``; agents pick the new value up
before their next search (``CRMAgent.sync_admin_settings``).
"""

from __future__ import annotations

import html
import ipaddress
import json
import math
import secrets
import threading
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any
from urllib.parse import parse_qs, urlparse

from pydantic import ValidationError

from .models import OFFER_MARKUP_MAX, OFFER_MARKUP_MIN, AgentConfig
from .storage import Workspace
from .targeting import mark_up
from .utils import fmt_money, utcnow

DEFAULT_PORT = 8765
_MAX_FORM_BYTES = 4096
_EXAMPLE_KRW = 20_000_000.0
_WRITE_LOCK = threading.Lock()  # one settings write at a time (read-modify-write of config.json)

# 차량 상태 -> 적용 가격 (PRD D4); None = never offered
OFFER_RULES: list[tuple[str, str | None]] = [
    ("자사 낙찰", "낙찰가"),
    ("경매 전", "예측 낙찰가"),
    ("유찰", "희망가"),
    ("자사 매입", "매입가 (매입 실거래가)"),
    ("타인 낙찰", None),
    ("판매 완료", None),
]


def set_offer_markup(ws: Workspace, value: Any, *, actor: str | None = None, note: str | None = None) -> dict[str, Any]:
    """Validate and store a new offer markup; returns the audit entry. Raises ValueError when invalid."""
    try:
        markup = round(float(value), 4)
    except (TypeError, ValueError):
        raise ValueError("가산 비율은 숫자여야 합니다") from None
    if not math.isfinite(markup) or not OFFER_MARKUP_MIN <= markup <= OFFER_MARKUP_MAX:
        raise ValueError(f"가산 비율은 {OFFER_MARKUP_MIN:.2f} ~ {OFFER_MARKUP_MAX:.2f} 사이여야 합니다")
    with _WRITE_LOCK:
        current = ws.load_config()
        try:
            updated = AgentConfig.model_validate({**current.model_dump(), "offer_markup": markup})
        except ValidationError as exc:  # pragma: no cover - same bounds as above
            raise ValueError(str(exc)) from None
        ws.save_config(updated)
    entry = {
        "at": utcnow().isoformat(timespec="seconds"),
        "setting": "offer_markup",
        "old": current.offer_markup,
        "new": markup,
        "actor": (actor or "").strip()[:80] or None,
        "note": (note or "").strip()[:200] or None,
    }
    ws.append_admin_log(entry)
    return entry


def _is_loopback(host: str) -> bool:
    if host == "localhost":
        return True
    try:
        return ipaddress.ip_address(host.strip("[]")).is_loopback
    except ValueError:
        return False


def _host_header_ok(value: str | None) -> bool:
    """The Host header must name a loopback host (blocks DNS-rebinding pages from reaching the screen)."""
    if not value:
        return False
    if value.startswith("["):  # [::1]:8765
        host = value[1:].split("]", 1)[0]
    else:
        host = value.rsplit(":", 1)[0] if value.count(":") == 1 else value
    return _is_loopback(host)


def _esc(value: Any) -> str:
    return html.escape("" if value is None else str(value), quote=True)


def _ratio(value: Any) -> str:
    try:
        return f"{float(value):.2f}"
    except (TypeError, ValueError):
        return "-"


def render_page(ws: Workspace, csrf: str, *, message: str | None = None, error: str | None = None, draft: str | None = None) -> str:
    cfg = ws.load_config()
    markup = cfg.offer_markup
    example = fmt_money(mark_up(_EXAMPLE_KRW, "KRW", cfg), "KRW")
    def rule_row(state: str, basis: str | None) -> str:
        offer = "—" if basis is None else f"{basis.split(' (')[0]} × {markup:.2f}"
        return f'<tr><td class="nowrap">{_esc(state)}</td><td>{_esc(basis or "제시하지 않음")}</td><td>{_esc(offer)}</td></tr>'

    rows = "\n".join(rule_row(state, basis) for state, basis in OFFER_RULES)
    log_rows = "\n".join(
        f"<tr><td class=\"nowrap\">{_esc(str(e.get('at') or '')[:16].replace('T', ' '))}</td>"
        f"<td class=\"nowrap\">{_ratio(e.get('old'))} → <strong>{_ratio(e.get('new'))}</strong></td>"
        f"<td>{_esc(e.get('actor') or '-')}</td><td>{_esc(e.get('note') or '')}</td></tr>"
        for e in ws.read_admin_log(20)
        if e.get("setting") == "offer_markup"
    ) or '<tr><td colspan="4" class="muted">변경 이력이 없습니다</td></tr>'
    banner = ""
    if message:
        banner = f'<p class="banner ok" role="status">{_esc(message)}</p>'
    if error:
        banner = f'<p class="banner err" role="alert">{_esc(error)}</p>'
    value = draft if draft is not None else f"{markup:.2f}"
    return f"""<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>CRM 관리 — 제시 가격</title>
<style>
:root {{ --bg:#f6f7f9; --card:#ffffff; --text:#1d2330; --muted:#5d6675; --line:#dde1e7; --accent:#2557d6; --on-accent:#ffffff; --ok:#1d7a46; --err:#b42318; }}
@media (prefers-color-scheme: dark) {{
  :root {{ --bg:#14171c; --card:#1d2129; --text:#e6e9ef; --muted:#9aa3b2; --line:#2e3440; --accent:#7aa2ff; --on-accent:#0b1020; --ok:#5fd394; --err:#ff8a7a; }}
}}
* {{ box-sizing:border-box; }}
body {{ margin:0; background:var(--bg); color:var(--text); font:15px/1.55 system-ui, -apple-system, "Segoe UI", "Noto Sans KR", sans-serif; }}
main {{ max-width:760px; margin:0 auto; padding:24px 16px 48px; }}
h1 {{ font-size:22px; margin:0 0 4px; }}
h2 {{ font-size:16px; margin:0 0 12px; }}
.muted {{ color:var(--muted); }}
.card {{ background:var(--card); border:1px solid var(--line); border-radius:10px; padding:18px; margin-top:16px; }}
.now {{ font-size:34px; font-weight:700; letter-spacing:-0.5px; }}
.now small {{ display:block; font-size:14px; font-weight:400; color:var(--muted); letter-spacing:0; }}
form {{ display:grid; gap:12px; margin-top:12px; }}
label {{ display:grid; gap:4px; font-weight:600; }}
input {{ font:inherit; padding:9px 10px; border:1px solid var(--line); border-radius:8px; background:var(--bg); color:var(--text); width:100%; }}
input:focus {{ outline:2px solid var(--accent); outline-offset:1px; }}
.row {{ display:grid; grid-template-columns:repeat(auto-fit, minmax(180px, 1fr)); gap:12px; }}
button {{ font:inherit; font-weight:600; padding:10px 16px; border:0; border-radius:8px; background:var(--accent); color:var(--on-accent); cursor:pointer; justify-self:start; }}
table {{ width:100%; border-collapse:collapse; }}
th, td {{ text-align:left; padding:8px 6px; border-bottom:1px solid var(--line); vertical-align:top; }}
th {{ font-size:13px; color:var(--muted); font-weight:600; }}
.table-wrap {{ overflow-x:auto; }}
.log table {{ min-width:520px; }}
.nowrap {{ white-space:nowrap; }}
code {{ word-break:break-all; }}
.banner {{ padding:10px 12px; border-radius:8px; margin:16px 0 0; border:1px solid currentColor; }}
.ok {{ color:var(--ok); }} .err {{ color:var(--err); }}
code {{ font-size:13px; }}
</style>
</head>
<body>
<main>
<h1>CRM 관리 — 제시 가격</h1>
<p class="muted">워크스페이스 <code>{_esc(ws.root)}</code></p>
{banner}
<section class="card" aria-labelledby="markup-h">
  <h2 id="markup-h">제시용 가산 비율</h2>
  <div class="now">{markup:.2f}<small>적용 가격의 {(markup - 1) * 100:.0f}% 가산 · 예: {_esc(fmt_money(_EXAMPLE_KRW, "KRW"))} → {_esc(example)}</small></div>
  <form method="post" action="/settings/offer-markup">
    <input type="hidden" name="csrf" value="{_esc(csrf)}">
    <div class="row">
      <label>새 가산 비율 ({OFFER_MARKUP_MIN:.2f} ~ {OFFER_MARKUP_MAX:.2f})
        <input name="offer_markup" type="number" inputmode="decimal" step="0.01" min="{OFFER_MARKUP_MIN:.2f}" max="{OFFER_MARKUP_MAX:.2f}" value="{_esc(value)}" required>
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
{rows}
    </tbody>
  </table></div>
  <p class="muted">문의 예산은 제시 가격과 비교합니다. 시작가·낙찰가 원값은 고객에게 보내지 않습니다.</p>
</section>
<section class="card" aria-labelledby="log-h">
  <h2 id="log-h">변경 이력</h2>
  <div class="table-wrap log"><table>
    <thead><tr><th>시각 (UTC)</th><th>값</th><th>변경자</th><th>메모</th></tr></thead>
    <tbody>
{log_rows}
    </tbody>
  </table></div>
</section>
</main>
</body>
</html>
"""


def make_server(ws: Workspace, host: str = "127.0.0.1", port: int = DEFAULT_PORT) -> ThreadingHTTPServer:
    if not _is_loopback(host):
        raise ValueError(f"the admin screen only binds to loopback addresses, not {host!r} - use an SSH tunnel or an authenticating proxy")
    if not ws.exists():
        raise ValueError(f"workspace {ws.root} not found")
    csrf = secrets.token_urlsafe(24)

    class Handler(BaseHTTPRequestHandler):
        server_version = "crm-agent-admin"

        def log_message(self, fmt: str, *args: Any) -> None:  # keep the console quiet
            return None

        def _host_ok(self) -> bool:
            return _host_header_ok(self.headers.get("Host"))

        def _send(self, status: HTTPStatus, body: str, content_type: str = "text/html; charset=utf-8", extra: dict[str, str] | None = None) -> None:
            data = body.encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'")
            for k, v in (extra or {}).items():
                self.send_header(k, v)
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self) -> None:  # noqa: N802
            if not self._host_ok():
                return self._send(HTTPStatus.BAD_REQUEST, "bad host", "text/plain; charset=utf-8")
            url = urlparse(self.path)
            if url.path == "/":
                saved = parse_qs(url.query).get("saved") == ["1"]
                return self._send(HTTPStatus.OK, render_page(ws, csrf, message="저장했습니다" if saved else None))
            if url.path == "/api/settings":
                cfg = ws.load_config()
                body = {"offer_markup": cfg.offer_markup, "min": OFFER_MARKUP_MIN, "max": OFFER_MARKUP_MAX, "applied_price": dict(OFFER_RULES)}
                return self._send(HTTPStatus.OK, json.dumps(body, ensure_ascii=False), "application/json; charset=utf-8")
            return self._send(HTTPStatus.NOT_FOUND, "not found", "text/plain; charset=utf-8")

        def do_POST(self) -> None:  # noqa: N802
            if not self._host_ok():
                return self._send(HTTPStatus.BAD_REQUEST, "bad host", "text/plain; charset=utf-8")
            if urlparse(self.path).path != "/settings/offer-markup":
                return self._send(HTTPStatus.NOT_FOUND, "not found", "text/plain; charset=utf-8")
            length = int(self.headers.get("Content-Length") or 0)
            if length <= 0 or length > _MAX_FORM_BYTES:
                return self._send(HTTPStatus.BAD_REQUEST, render_page(ws, csrf, error="잘못된 요청입니다"))
            form = parse_qs(self.rfile.read(length).decode("utf-8", "replace"))

            def field(name: str) -> str:
                return (form.get(name) or [""])[0]

            if not secrets.compare_digest(field("csrf"), csrf):
                return self._send(HTTPStatus.FORBIDDEN, render_page(ws, csrf, error="화면을 새로 고친 뒤 다시 저장해 주세요"))
            try:
                set_offer_markup(ws, field("offer_markup"), actor=field("actor"), note=field("note"))
            except ValueError as exc:
                return self._send(HTTPStatus.BAD_REQUEST, render_page(ws, csrf, error=str(exc), draft=field("offer_markup")))
            return self._send(HTTPStatus.SEE_OTHER, "", "text/plain; charset=utf-8", {"Location": "/?saved=1"})

    return ThreadingHTTPServer((host, port), Handler)


__all__ = ["DEFAULT_PORT", "OFFER_RULES", "make_server", "render_page", "set_offer_markup"]
