#!/usr/bin/env bash
# G9 CRM 가상 머신 설치 — Google Cloud 가상 머신(g9-crm, Debian 12)에서 root로 실행
#   bootstrap.sh 가 자동으로 부릅니다. 다시 실행해도 됩니다(DB·자격 증명·설정은 그대로 두고 코드만 바꿈).
# 설치 위치: /srv/g9-crm/app (코드, root 소유 · 읽기 전용) · 서비스 계정 g9crm(로그인 없음)
# 서비스: g9-crm-admin(관리 화면 127.0.0.1:8765) · g9-crm-sync(버킷 ↔ Apps Script 화면)
#         g9-crm-wa-webhook · g9-crm-wa-worker 는 WhatsApp 자격 증명을 넣을 때(sudo g9crm cred set wa) 켜짐
#         g9-crm-web-posts(웹 게시 인계)는 웹 함수 주소 · CRM_WEBHOOK_SECRET 을 넣을 때(sudo g9crm cred set web) 켜짐
#         g9-crm-studio(웹 시안 — MQ /studio)는 MQ 접속 정보가 들어올 때(bootstrap 의 g9crm cred import-mq) 켜짐
# 비밀 값은 /srv/g9-crm/.creds/*.env (root 만 읽음) — 화면·로그에 나오지 않음.
#
# Local testing (not for production): paths can be overridden through the environment (CRM_ROOT, ETC_DIR, BIN_DIR,
# UNIT_DIR, NODE_PREFIX), G9_SKIP_APT=1 skips packages, PSQL_ADMIN replaces `runuser -u postgres -- psql` and
# PG_HOST / PG_PORT the local server, RUN_AS the account that runs `crm`; CRM_BUCKET / CRM_CLOUD_APPROVERS / WEBHOOK_HOST /
# CRM_AAA_NORM_BUCKET / CRM_X5_URL replace the metadata server.
# Source the file with G9_CRM_LIB=1 to get the functions only.
set -euo pipefail

KIT="${KIT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
CRM_ROOT="${CRM_ROOT:-/srv/g9-crm}"
ETC_DIR="${ETC_DIR:-/etc/g9-crm}"
BIN_DIR="${BIN_DIR:-/usr/local/bin}"
UNIT_DIR="${UNIT_DIR:-/etc/systemd/system}"
NODE_PREFIX="${NODE_PREFIX:-/opt}"
PG_HOST="${PG_HOST:-127.0.0.1}"
PG_PORT="${PG_PORT:-5432}"
PG_MAJOR=16
CREDS="$CRM_ROOT/.creds"
APP="$CRM_ROOT/app"
RUN_AS="${RUN_AS:-g9crm}"
UNITS="g9-crm-admin g9-crm-sync g9-crm-wa-webhook g9-crm-wa-worker g9-crm-web-posts g9-crm-studio"
# PGDG archive signing key (https://www.postgresql.org/download/linux/debian/)
PGDG_FPR=B97B0AFCAA1A47F044F244A07FCC7D46ACCC4CF8

say() { echo "== $*"; }
die() { echo "!! $*" >&2; exit 1; }
meta() { curl -fs --max-time 3 -H 'Metadata-Flavor: Google' "http://metadata.google.internal/computeMetadata/v1/instance/attributes/$1" 2>/dev/null || true; }
psql_admin() { if [ -n "${PSQL_ADMIN:-}" ]; then $PSQL_ADMIN "$@"; else runuser -u postgres -- psql -p "$PG_PORT" "$@"; fi; }

read_settings() {
  BUCKET="${CRM_BUCKET:-$(meta g9-crm-bucket)}"
  APPROVERS="${CRM_CLOUD_APPROVERS:-$(meta g9-crm-approvers)}"
  WEBHOOK_HOST="${WEBHOOK_HOST:-$(meta g9-crm-webhook-host)}"
  # AUTO AUCTION ANALYSIS bucket whose norm/ the 문의·검색 screen searches (시험 대역); empty = AAA 연결 전.
  # Set by bootstrap on every run (AAA_NORM_BUCKET): a run without it turns the search back off.
  AAA_NORM_BUCKET="${CRM_AAA_NORM_BUCKET:-$(meta g9-crm-aaa-norm-bucket)}"
  # X5 lot lookup on the AAA VM (bootstrap AAA_VM): http://<vm>.<zone>.c.<project>.internal:<port>; empty = X5 off
  X5_URL="${CRM_X5_URL:-$(meta g9-crm-x5-url)}"
  # approvers: e-mail addresses separated by spaces or commas -> one comma-separated value
  APPROVERS="$(printf '%s' "$APPROVERS" | tr ' ;' ',,' | tr -s ',' | sed 's/^,//; s/,$//' | tr '[:upper:]' '[:lower:]')"
  [[ -z "$BUCKET" || "$BUCKET" =~ ^[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]$ ]] || die "버킷 이름이 이상합니다: $BUCKET"
  [[ -z "$APPROVERS" || "$APPROVERS" =~ ^[a-z0-9._%+@,-]+$ ]] || die "승인자 목록이 이상합니다"
  [[ -z "$WEBHOOK_HOST" || "$WEBHOOK_HOST" =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$ ]] || die "웹훅 도메인이 이상합니다: $WEBHOOK_HOST"
  [[ -z "$AAA_NORM_BUCKET" || "$AAA_NORM_BUCKET" =~ ^[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]$ ]] || die "AAA 버킷 이름이 이상합니다: $AAA_NORM_BUCKET"
  [[ -z "$AAA_NORM_BUCKET" || "$AAA_NORM_BUCKET" != "$BUCKET" ]] || die "AAA 버킷이 CRM 버킷과 같습니다: $AAA_NORM_BUCKET"
  [[ -z "$X5_URL" || "$X5_URL" =~ ^http://[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?:[0-9]{2,5}$ ]] || die "X5 주소가 이상합니다: $X5_URL"
}

install_packages() {
  [ "${G9_SKIP_APT:-0}" = 1 ] && return 0
  export DEBIAN_FRONTEND=noninteractive
  say "패키지 설치 (PostgreSQL $PG_MAJOR · pgvector · jq · openssl)"
  apt-get update -qq
  apt-get install -y -qq ca-certificates curl gnupg jq openssl xz-utils >/dev/null
  local kr=/usr/share/keyrings/pgdg.gpg tmp
  if [ ! -s "$kr" ]; then
    tmp="$(mktemp)"
    curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc -o "$tmp"
    gpg --show-keys --with-colons "$tmp" 2>/dev/null | grep -q "^fpr:::::::::${PGDG_FPR}:" || { rm -f "$tmp"; die "PostgreSQL 저장소 서명 키 지문이 다릅니다 — 중단"; }
    gpg --dearmor < "$tmp" > "$kr"; rm -f "$tmp"; chmod 644 "$kr"
  fi
  local codename
  # shellcheck disable=SC1091
  codename="$(. /etc/os-release && echo "$VERSION_CODENAME")"
  echo "deb [signed-by=$kr] https://apt.postgresql.org/pub/repos/apt ${codename}-pgdg main" > /etc/apt/sources.list.d/pgdg.list
  apt-get update -qq
  apt-get install -y -qq "postgresql-$PG_MAJOR" "postgresql-$PG_MAJOR-pgvector" >/dev/null
  if [ -n "$WEBHOOK_HOST" ]; then apt-get install -y -qq caddy >/dev/null; fi
}

configure_postgres() {
  [ "${G9_SKIP_APT:-0}" = 1 ] && return 0
  local conf="/etc/postgresql/$PG_MAJOR/main/conf.d/g9-crm.conf"
  printf "# G9 CRM — written by setup_crm_vm.sh\nlisten_addresses = 'localhost'\nport = %s\npassword_encryption = 'scram-sha-256'\n" "$PG_PORT" > "$conf"
  systemctl enable "postgresql@$PG_MAJOR-main" >/dev/null 2>&1 || true
  systemctl restart "postgresql@$PG_MAJOR-main"
  local _; for _ in $(seq 1 30); do runuser -u postgres -- pg_isready -q -p "$PG_PORT" && return 0; sleep 1; done
  die "PostgreSQL 이 시작되지 않았습니다 — journalctl -u postgresql@$PG_MAJOR-main -n 50"
}

# Role crm (no superuser) owning database crm; its password is kept in db.env only (sent to psql through stdin).
ensure_database() {
  say "DB crm · 계정 crm (비밀번호는 $CREDS/db.env 에만)"
  install -d -m 700 -o root -g root "$CREDS"
  local pw=""
  [ -s "$CREDS/db.env" ] && pw="$(sed -n 's#^CRM_DATABASE_URL=postgresql://crm:\([0-9a-f]\{32,\}\)@.*#\1#p' "$CREDS/db.env" | head -1)"
  [ -n "$pw" ] || pw="$(openssl rand -hex 24)"
  psql_admin -X -q -v ON_ERROR_STOP=1 -d postgres >/dev/null <<SQL
SET log_statement = 'none';
SET log_min_error_statement = panic;
SET client_min_messages = warning;
SELECT 'CREATE ROLE crm LOGIN' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'crm') \gexec
ALTER ROLE crm WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD '${pw}';
SELECT 'CREATE DATABASE crm OWNER crm ENCODING ''UTF8'' TEMPLATE template0' WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'crm') \gexec
REVOKE ALL ON DATABASE crm FROM PUBLIC;
SQL
  # pgvector is not a trusted extension: the superuser creates it once, the migration's IF NOT EXISTS is then a no-op
  printf 'SET client_min_messages = warning;\nCREATE EXTENSION IF NOT EXISTS vector;\n' | psql_admin -X -q -v ON_ERROR_STOP=1 -d crm >/dev/null
  ( umask 077; printf 'CRM_DATABASE_URL=postgresql://crm:%s@%s:%s/crm\n' "$pw" "$PG_HOST" "$PG_PORT" > "$CREDS/db.env.new" )
  mv -f "$CREDS/db.env.new" "$CREDS/db.env"; chmod 600 "$CREDS/db.env"; chown root:root "$CREDS/db.env"
}

# Node.js from nodejs.org, the version pinned by the kit, checked against SHASUMS256.txt (and the kit's own copy).
install_node() {
  local v arch url dir sum pinned tmp
  v="$(tr -d ' \n' < "$KIT/cloud/NODE_VERSION")"
  [[ "$v" =~ ^22\.[0-9]+\.[0-9]+$ ]] || die "cloud/NODE_VERSION 이 이상합니다: $v"
  case "$(uname -m)" in x86_64) arch=x64 ;; aarch64) arch=arm64 ;; *) die "지원하지 않는 CPU: $(uname -m)" ;; esac
  dir="$NODE_PREFIX/node-v$v-linux-$arch"
  if [ -x "$dir/bin/node" ] && [ "$("$dir/bin/node" -v)" = "v$v" ]; then ln -sfn "$dir" "$NODE_PREFIX/node"; return 0; fi
  say "Node.js $v 설치 (nodejs.org · SHA-256 확인)"
  tmp="$(mktemp -d)"
  url="https://nodejs.org/dist/v$v"
  curl -fsSL "$url/SHASUMS256.txt" -o "$tmp/SHASUMS256.txt"
  curl -fsSL "$url/node-v$v-linux-$arch.tar.xz" -o "$tmp/node.tar.xz"
  sum="$(awk -v f="node-v$v-linux-$arch.tar.xz" '$2 == f {print $1}' "$tmp/SHASUMS256.txt")"
  if [ -z "$sum" ] || [ "$(sha256sum "$tmp/node.tar.xz" | cut -d' ' -f1)" != "$sum" ]; then rm -rf "$tmp"; die "Node.js 내려받기 확인 실패(SHA-256) — 중단"; fi
  if [ -s "$KIT/cloud/NODE_SHA256" ]; then
    pinned="$(awk -v f="node-v$v-linux-$arch.tar.xz" '$2 == f {print $1}' "$KIT/cloud/NODE_SHA256")"
    [ -z "$pinned" ] || [ "$pinned" = "$sum" ] || { rm -rf "$tmp"; die "Node.js SHA-256 이 키트에 기록된 값과 다릅니다 — 중단"; }
  fi
  rm -rf "$dir.new"; mkdir -p "$dir.new"
  tar xJf "$tmp/node.tar.xz" -C "$dir.new" --strip-components=1 --no-same-owner
  rm -rf "$tmp" "$dir"; mv "$dir.new" "$dir"
  ln -sfn "$dir" "$NODE_PREFIX/node"
}

ensure_service_user() {
  id g9crm >/dev/null 2>&1 || useradd --system --home-dir "$CRM_ROOT" --no-create-home --shell /usr/sbin/nologin g9crm
  install -d -m 755 -o root -g root "$CRM_ROOT"
}

# Code: prebuilt dist + package-lock from the kit, production dependencies only; root-owned so the services cannot change it.
install_app() {
  say "코드 설치 (npm ci --omit=dev)"
  local new="$APP.new" p
  rm -rf "$new"; mkdir -p "$new"
  cp "$KIT/package.json" "$KIT/package-lock.json" "$new/"
  for p in contracts encoding agent; do
    mkdir -p "$new/packages/$p"
    cp "$KIT/packages/$p/package.json" "$new/packages/$p/"
    cp -r "$KIT/packages/$p/dist" "$new/packages/$p/dist"
  done
  ( cd "$new" && PATH="$NODE_PREFIX/node/bin:$PATH" HOME=/root npm_config_cache="$CRM_ROOT/.npm-cache" \
      npm ci --omit=dev --ignore-scripts --no-audit --no-fund --update-notifier=false --loglevel=error >/dev/null )
  chown -R root:root "$new"; chmod -R go-w "$new"
  rm -rf "$APP.old"
  [ -d "$APP" ] && mv "$APP" "$APP.old"
  mv "$new" "$APP"
  rm -rf "$APP.old"
}

write_env() {
  install -d -m 755 -o root -g root "$ETC_DIR"
  local old_approvers=""
  [ -f "$ETC_DIR/crm.env" ] && old_approvers="$(sed -n 's/^CRM_CLOUD_APPROVERS=//p' "$ETC_DIR/crm.env")"
  [ -n "$APPROVERS" ] || APPROVERS="$old_approvers"
  cat > "$ETC_DIR/crm.env.new" <<EOF
# G9 CRM — non-secret settings, written by setup_crm_vm.sh (secrets: $CREDS/*.env)
CRM_BUCKET=${BUCKET}
CRM_CLOUD_APPROVERS=${APPROVERS}
CRM_AAA_NORM_BUCKET=${AAA_NORM_BUCKET}
CRM_X5_URL=${X5_URL}
WA_SEND_ENABLED=false
TZ=Asia/Seoul
NODE_ENV=production
EOF
  chmod 644 "$ETC_DIR/crm.env.new"; mv -f "$ETC_DIR/crm.env.new" "$ETC_DIR/crm.env"
}

run_crm_as_service_user() {
  local f line k v
  (
    for f in "$ETC_DIR/crm.env" "$CREDS/db.env"; do
      [ -r "$f" ] || continue
      while IFS= read -r line || [ -n "$line" ]; do
        case "$line" in ''|'#'*) continue ;; esac
        k="${line%%=*}"; v="${line#*=}"
        [[ "$k" =~ ^[A-Z_][A-Z0-9_]*$ ]] && export "$k=$v"
      done < "$f"
    done
    exec runuser -u "$RUN_AS" -- "$NODE_PREFIX/node/bin/node" "$APP/packages/agent/dist/cli.js" "$@"
  )
}

install_units() {
  say "서비스 등록"
  local u
  for u in $UNITS; do install -m 644 "$KIT/cloud/systemd/$u.service" "$UNIT_DIR/$u.service"; done
  install -m 755 "$KIT/cloud/g9crm" "$BIN_DIR/g9crm"
  install -d -m 755 "$CRM_ROOT/cloud"
  cp "$KIT/cloud/VERSION" "$CRM_ROOT/cloud/VERSION"
  [ "${G9_NO_SYSTEMD:-0}" = 1 ] && return 0
  systemctl daemon-reload
  systemctl enable g9-crm-admin g9-crm-sync >/dev/null 2>&1
  systemctl restart g9-crm-admin g9-crm-sync
  if [ -s "$CREDS/wa.env" ]; then
    systemctl enable g9-crm-wa-webhook g9-crm-wa-worker >/dev/null 2>&1
    systemctl restart g9-crm-wa-webhook g9-crm-wa-worker
  else
    systemctl disable --now g9-crm-wa-webhook g9-crm-wa-worker >/dev/null 2>&1 || true
  fi
  # web release hand-off (PRD §3 D20): on once `g9crm cred set web` stored the functions address and the secret
  if [ -s "$CREDS/web.env" ]; then
    systemctl enable g9-crm-web-posts >/dev/null 2>&1
    systemctl restart g9-crm-web-posts
  else
    systemctl disable --now g9-crm-web-posts >/dev/null 2>&1 || true
  fi
  # web drafts over MQ /studio (PRD §3 D21): on once the MQ credentials are there (import-mq also turns it on)
  if [ -s "$CREDS/mq.env" ]; then
    systemctl enable g9-crm-studio >/dev/null 2>&1
    systemctl restart g9-crm-studio
  else
    systemctl disable --now g9-crm-studio >/dev/null 2>&1 || true
  fi
}

# Optional public webhook: only /webhooks/whatsapp for WEBHOOK_HOST, automatic HTTPS, body limit 3.5 MiB.
setup_caddy() {
  [ -n "$WEBHOOK_HOST" ] || return 0
  say "웹훅 HTTPS (caddy · https://$WEBHOOK_HOST/webhooks/whatsapp)"
  install -d -m 755 /etc/caddy
  sed "s/__WEBHOOK_HOST__/$WEBHOOK_HOST/g" "$KIT/cloud/caddy/Caddyfile.tmpl" > /etc/caddy/Caddyfile.new
  caddy validate --config /etc/caddy/Caddyfile.new --adapter caddyfile >/dev/null 2>&1 || { rm -f /etc/caddy/Caddyfile.new; die "Caddyfile 확인 실패"; }
  mv -f /etc/caddy/Caddyfile.new /etc/caddy/Caddyfile; chmod 644 /etc/caddy/Caddyfile
  [ "${G9_NO_SYSTEMD:-0}" = 1 ] && return 0
  systemctl enable caddy >/dev/null 2>&1
  systemctl reload-or-restart caddy
}

main() {
  [ "$(id -u)" -eq 0 ] || die "root 로 실행하세요 (sudo)"
  read_settings
  say "G9 CRM 설치 — 키트 $(cat "$KIT/cloud/VERSION") · 버킷 ${BUCKET:-없음} · 웹훅 ${WEBHOOK_HOST:-없음(외부 공개 없음)} · AAA norm/ ${AAA_NORM_BUCKET:-없음} · X5 ${X5_URL:-꺼짐}"
  rm -f "$CRM_ROOT/.setup_ok"
  [ "${G9_NO_SYSTEMD:-0}" = 1 ] || timedatectl set-timezone Asia/Seoul || true
  install_packages
  configure_postgres
  ensure_service_user
  ensure_database
  install_node
  install_app
  write_env
  say "DB 마이그레이션"
  run_crm_as_service_user migrate
  install_units
  setup_caddy
  cp "$KIT/cloud/VERSION" "$CRM_ROOT/.kit_version"
  touch "$CRM_ROOT/.setup_ok"
  say "설치 완료 — CRM $(run_crm_as_service_user version 2>/dev/null || echo ?) · 확인: sudo g9crm status"
}

if [ "${G9_CRM_LIB:-0}" != 1 ]; then main "$@"; fi
