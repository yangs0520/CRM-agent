#!/usr/bin/env python3
"""G9 CRM dedicated screen relay (kit 0.12.7): the caddy configuration of Cloud Run g9-crm-api, as the env-vars file line
web_firebase.sh deploys (G9_CADDY_JSON: '<json>').

    python3 cloud/web/relay_caddy.py <CRM VM internal IP> <web API port>

/api/v1/* only goes on to the VM's web API (request body at most 64 KiB, Cookie removed - the CRM uses none and Hosting
passes only __session anyway; idle connections kept 30 s, under the VM's 65 s); everything else is answered 404 here. The VM checks the exact route again (no query,
no encoded or nested path). No access log of its own: Cloud Run's request log holds the path and the status only -
identifiers ride in the POST body.
"""
import ipaddress
import json
import sys

MAX_BODY = 64 * 1024
IDLE = "30s"
JSON_H = {"Content-Type": ["application/json; charset=utf-8"], "Cache-Control": ["no-store"]}


def config(ip: str, port: int) -> dict:
    addr = ipaddress.ip_address(ip)
    if not addr.is_private:
        raise ValueError("the CRM VM's internal address must be a private address")
    if not 1024 <= port <= 65535:
        raise ValueError("port out of range")
    not_found = json.dumps({"error": {"code": "route_not_found", "message": "그런 경로가 없습니다"}}, ensure_ascii=False)
    return {
        "admin": {"disabled": True},
        "apps": {"http": {"servers": {"relay": {
            "listen": [":8080"],
            "automatic_https": {"disable": True},
            "routes": [
                {"match": [{"path": ["/api/v1/*"]}], "terminal": True, "handle": [
                    {"handler": "request_body", "max_size": MAX_BODY},
                    {"handler": "reverse_proxy", "upstreams": [{"dial": f"{addr}:{port}"}],
                     "headers": {"request": {"delete": ["Cookie"]}},
                     # idle connections to the VM end here first (the VM's side keeps them 65 s): a POST is
                     # never sent on one the VM already closed
                     # (the pool size and probe as caddy's defaults - caddy before 2.11 drops them once keep_alive is given)
                     "transport": {"protocol": "http", "keep_alive": {
                         "idle_timeout": IDLE, "max_idle_conns_per_host": 32, "probe_interval": "30s"}}}]},
                {"handle": [{"handler": "static_response", "status_code": 404, "body": not_found, "headers": JSON_H}]},
            ],
        }}}},
    }


def main(argv: list) -> int:
    if len(argv) != 3:
        print("usage: relay_caddy.py <ip> <port>", file=sys.stderr)
        return 2
    try:
        cfg = config(argv[1], int(argv[2]))
    except ValueError as e:
        print(f"!! {e}", file=sys.stderr)
        return 2
    print("G9_CADDY_JSON: '" + json.dumps(cfg, ensure_ascii=False).replace("'", "''") + "'")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
