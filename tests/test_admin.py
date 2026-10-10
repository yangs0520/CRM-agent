import http.client
import json
import re
import threading
from urllib.parse import urlencode

import pytest

from crm_agent.admin import _host_header_ok, make_server, set_offer_markup
from crm_agent.agent import CRMAgent
from crm_agent.storage import Workspace
from crm_agent.targeting import offer_price
from tests.conftest import fixed_now, make_vehicle


@pytest.fixture
def server(sample_ws):
    srv = make_server(Workspace(sample_ws), port=0)
    thread = threading.Thread(target=srv.serve_forever, daemon=True)
    thread.start()
    yield srv
    srv.shutdown()
    srv.server_close()


def _request(srv, method, path, body=None, host=None):
    port = srv.server_address[1]
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    headers = {"Host": host or f"127.0.0.1:{port}"}
    if body is not None:
        headers["Content-Type"] = "application/x-www-form-urlencoded"
    conn.request(method, path, body=body, headers=headers)
    resp = conn.getresponse()
    data = resp.read().decode("utf-8")
    conn.close()
    return resp, data


def _csrf(page):
    return re.search(r'name="csrf" value="([^"]+)"', page).group(1)


def test_set_offer_markup_validates_and_logs(sample_ws):
    ws = Workspace(sample_ws)
    entry = set_offer_markup(ws, "1.3", actor="ops", note="Q4 pricing")
    assert ws.load_config().offer_markup == 1.3
    assert entry["old"] == 1.25 and entry["new"] == 1.3 and entry["actor"] == "ops"
    for bad in ("0.99", "3.01", "abc", "nan", "inf", ""):
        with pytest.raises(ValueError):
            set_offer_markup(ws, bad)
    assert ws.load_config().offer_markup == 1.3
    log = ws.read_admin_log()
    assert len(log) == 1 and log[0]["new"] == 1.3


def test_screen_binds_to_loopback_only(sample_ws):
    for host in ("0.0.0.0", "10.0.0.5", "example.com"):
        with pytest.raises(ValueError, match="loopback"):
            make_server(Workspace(sample_ws), host=host, port=0)
    assert _host_header_ok("127.0.0.1:8765") and _host_header_ok("localhost:8765") and _host_header_ok("[::1]:8765")
    assert not _host_header_ok("evil.example:8765") and not _host_header_ok(None)


def test_screen_shows_and_changes_the_markup(server, sample_ws):
    resp, page = _request(server, "GET", "/")
    assert resp.status == 200 and "제시용 가산 비율" in page and 'value="1.25"' in page
    assert "default-src 'none'" in resp.getheader("Content-Security-Policy")
    assert "자사 낙찰" in page and "예측 낙찰가" in page and "희망가" in page and "₩2,500만" in page
    assert "자사 매입" in page and "매입가 × 1.25" in page and "판매 완료" in page

    # no CSRF token -> refused, nothing changes
    resp, _ = _request(server, "POST", "/settings/offer-markup", urlencode({"offer_markup": "1.4"}))
    assert resp.status == 403 and Workspace(sample_ws).load_config().offer_markup == 1.25

    token = _csrf(page)
    resp, _ = _request(server, "POST", "/settings/offer-markup", urlencode({"csrf": token, "offer_markup": "1.30", "actor": "kim", "note": "test"}))
    assert resp.status == 303 and resp.getheader("Location") == "/?saved=1"
    assert Workspace(sample_ws).load_config().offer_markup == 1.3

    resp, page = _request(server, "GET", "/?saved=1")
    assert "저장했습니다" in page and 'value="1.30"' in page and "kim" in page and "1.25 → <strong>1.30</strong>" in page

    resp, page = _request(server, "POST", "/settings/offer-markup", urlencode({"csrf": token, "offer_markup": "0.5"}))
    assert resp.status == 400 and "1.00 ~ 3.00" in page and Workspace(sample_ws).load_config().offer_markup == 1.3

    resp, body = _request(server, "GET", "/api/settings")
    assert resp.status == 200 and json.loads(body)["offer_markup"] == 1.3


def test_screen_rejects_foreign_host_headers(server):
    resp, _ = _request(server, "GET", "/", host="attacker.example")
    assert resp.status == 400
    resp, _ = _request(server, "POST", "/settings/offer-markup", "csrf=x&offer_markup=2", host="attacker.example")
    assert resp.status == 400


def test_running_agent_picks_up_and_never_reverts_the_markup(sample_ws):
    agent = CRMAgent(sample_ws, now_fn=fixed_now)
    assert agent.config.offer_markup == 1.25
    set_offer_markup(Workspace(sample_ws), 1.4)  # changed on the admin screen while the agent runs
    agent.save()  # must not write the stale 1.25 back
    assert Workspace(sample_ws).load_config().offer_markup == 1.4
    assert agent.config.offer_markup == 1.4
    set_offer_markup(Workspace(sample_ws), 1.5)
    agent.profile()
    agent.analyze_auction()  # engines sync admin settings before running
    assert agent.config.offer_markup == 1.5
    assert offer_price(make_vehicle(price=20_000_000), agent.config) == 30_000_000
