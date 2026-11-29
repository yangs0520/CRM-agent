#!/usr/bin/env bash
# G9 CRM 가상 머신 설치 — Google Cloud 가상 머신(g9-crm, Debian 12)에서 root로 실행
#   bootstrap.sh 가 자동으로 부릅니다. 다시 실행해도 됩니다(DB·자격 증명·설정은 그대로 두고 코드만 바꿈).
# 설치 위치: /srv/g9-crm/app (코드, root 소유 · 읽기 전용) · 서비스 계정 g9crm(로그인 없음) · g9crm-tg(로그인 · 홈 · 그룹 없음 —
#   회사 Telegram 세션을 다루는 1회용 명령만: sudo g9crm cred set|clear tg-user 의 로그인 · 계정 확인 · 로그아웃)
# 서비스: g9-crm-admin(관리 화면 127.0.0.1:8765) · g9-crm-sync(버킷 ↔ Apps Script 화면)
#         g9-crm-wa-webhook 은 sudo g9crm cred set wa-hook(앱 시크릿 · 확인 토큰) 뒤에 켜짐 — 계정 ID 전에는 '확인 전용'
#         g9-crm-wa-worker 는 sudo g9crm wa connect 가 계정 ID 를 저장한 뒤에 켜짐
#         g9-crm-tg-webhook(127.0.0.1:8793) · g9-crm-tg-worker 는 sudo g9crm cred set telegram(CRM 에 쓸 봇의 토큰) 뒤에 켜짐 — 받기만
#         g9-crm-tg-user(회사 Telegram 계정 MTProto — 연락처 · 승인한 메시지 발송)는 sudo g9crm cred set tg-user 뒤에 켜짐
#         g9-crm-web-posts(웹 게시 인계)는 웹 함수 주소 · CRM_WEBHOOK_SECRET 을 넣은 뒤(sudo g9crm cred set web) sudo g9crm
#           web-posts on 일 때만 켜짐 — cred set web 만으로는(STUDIO 사진 페이지 승인) 꺼진 채, 다시 실행해도 그 설정 그대로
#           (스위치 줄이 없는 web.env: 지난 설치가 0.11.x — PR #2 — 면 켜진 그대로 CRM_WEB_POSTS_HANDOFF=on, 그 밖 —
#           웹 갈래 0.6.2~0.7.1 의 cred set web — 은 off 를 더함; crm web-posts 는 스위치가 on 이 아니면 돌지 않음)
#         g9-crm-studio(웹 시안 — MQ /studio)는 MQ 접속 정보가 들어올 때(bootstrap 의 g9crm cred import-mq) 켜짐
#         g9-crm-stage(키트 0.12.6 — 메시지 단계: Claude 가 새 대화 메시지의 거래 단계를 읽음, 제안만)는 회사 Claude 키가
#           있을 때(sudo g9crm cred set anthropic) 켜짐 — 읽기 끔 · 하루 상한은 /etc/g9-crm/stage.env(sudo g9crm stages off · max)
# 설정 파일 중 /etc/g9-crm/erp.env(ERP 마감 원장 Google Drive 폴더 — sudo g9crm erp drive) · tg-send.env(Telegram 발송 —
#   sudo g9crm tg send on|off) · studio-pages.env(고객 사진 페이지 — sudo g9crm studio pages on|off, 없으면 꺼짐) ·
#   stage.env(메시지 단계 — sudo g9crm stages on|off|max, 없으면 켜짐 · 하루 1,500건) · erp-auto.env(ERP 거래 단계 자동 이동 —
#   sudo g9crm erp auto on|off, 없으면 켜짐 · 키트 0.12.9) · auto-search.env(새 문의 자동 탐색 — sudo g9crm search auto on|off,
#   없으면 켜짐 · 키트 0.12.10) · send-delay.env(Telegram 승인 뒤 보내기 전 취소 창 — sudo g9crm tg send delay <초>, 없으면 30초 ·
#   키트 0.12.11)는 다시 실행해도 그대로 둠(crm.env 만 새로 씀)
# 웹훅 공개(bootstrap 의 WEBHOOK_MODE — WhatsApp · Telegram 같은 주소): cloudrun = Cloud Run 전달 → caddy 내부 포트 8791 ·
#   domain = caddy HTTPS 443. 경로는 /webhooks/whatsapp · /webhooks/telegram · /connect/<1회용> · /privacy 만(그 밖은 404).
#   꺼짐이면 caddy 를 끔. 공개 주소가 바뀌면(domain ↔ cloudrun · 중계를 새로 만듦) Telegram 웹훅을 새 주소로 다시 등록 —
#   등록될 때까지 전 주소를 /srv/g9-crm/.tg-webhook-prev 에 두고 다음 실행 때 다시 시도.
# 전용 주소(키트 0.12.7 — bootstrap 의 WEB_MODE=firebase → 메타데이터 g9-crm-web · g9-crm-web-project · g9-crm-web-site): g9-crm-sync 가
#   웹 API(CRM_WEB_PORT=8794 — 내부 IP, 방화벽이 Cloud Run 중계 g9-crm-api 만 들임)를 함께 엶. Firebase ID 토큰 확인(공개 키만 — 비밀 없음) ·
#   계정 · 역할은 crm_web_users(sudo g9crm web user …). 꺼짐(WEB_MODE=off)이면 CRM_WEB_PORT 를 비워 닫음.
# 비밀 값은 /srv/g9-crm/.creds/*.env (root 만 읽음) — 화면·로그에 나오지 않음.
#   db.env(계정 crm) · ingest-db.env(계정 crm_wa_ingest: 수신함 INSERT 만 — 웹훅 전용) · wa-hook.env · wa-ids.env · wa-token.env
#   0.7.0 의 wa.env(값 5개)는 이 셋으로 나눈 뒤 지움.
#   tg-ingest-db.env(계정 crm_tg_ingest: Telegram 수신함 INSERT 만 — Telegram 웹훅 전용) · tg-hook.env(웹훅 비밀 값) ·
#   tg-token.env(봇 토큰) · tg-user.env(회사 Telegram 계정 세션 — g9-crm-tg-user 만 읽음)
#   mq.env(MQ 접속 — /vector · /crm · /studio) · web.env(웹 함수 주소 · CRM_WEBHOOK_SECRET — 웹 시안 승인 · 웹 게시 인계,
#   CRM_WEB_POSTS_HANDOFF=on|off — web-posts 켬 · 끔) · studio-key.env(키트 0.12.11 — STUDIO 승인키: sudo g9crm cred set studio-key,
#   g9-crm-studio 만 읽음 · 전용 주소의 [사진 페이지 승인])
# 정형 문구(키트 0.12.0): 마이그레이션 뒤 crm templates seed — 없는 유형만 v1 초안(승인 대기)으로 넣음, 있는 것은 그대로
#   (승인은 사람이: sudo g9crm templates approve <Txx|all>)
#
# Local testing (not for production): paths can be overridden through the environment (CRM_ROOT, ETC_DIR, BIN_DIR,
# UNIT_DIR, NODE_PREFIX, CADDY_DIR), G9_SKIP_APT=1 skips packages, PSQL_ADMIN replaces `runuser -u postgres -- psql` and
# PG_HOST / PG_PORT the local server, RUN_AS the account that runs `crm` (TG_RUN_AS the one of the Telegram session
# commands), TG_USER_LOCK_WAIT how long install_units waits for a running `g9crm cred set|clear tg-user`;
# CRM_BUCKET / CRM_CLOUD_APPROVERS / WEBHOOK_HOST / WEBHOOK_MODE / CRM_PUBLIC_URL / CRM_AAA_NORM_BUCKET / CRM_X5_URL /
# CRM_WEB_MODE / CRM_WEB_PROJECT / CRM_WEB_SITE replace the metadata server.
# Source the file with G9_CRM_LIB=1 to get the functions only.
set -euo pipefail

KIT="${KIT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
CRM_ROOT="${CRM_ROOT:-/srv/g9-crm}"
ETC_DIR="${ETC_DIR:-/etc/g9-crm}"
BIN_DIR="${BIN_DIR:-/usr/local/bin}"
UNIT_DIR="${UNIT_DIR:-/etc/systemd/system}"
NODE_PREFIX="${NODE_PREFIX:-/opt}"
CADDY_DIR="${CADDY_DIR:-/etc/caddy}"
PG_HOST="${PG_HOST:-127.0.0.1}"
PG_PORT="${PG_PORT:-5432}"
PG_MAJOR=16
CREDS="$CRM_ROOT/.creds"
APP="$CRM_ROOT/app"
RUN_AS="${RUN_AS:-g9crm}"
# `g9crm cred set|clear tg-user` runs crm tg-user-login / -whoami / -logout as this account (the company Telegram
# account's session and api hash in their environment): not g9crm, whose processes could read /proc/<pid>/environ
TG_RUN_AS="${TG_RUN_AS:-g9crm-tg}"
# The lock g9crm holds while `cred set|clear tg-user` runs (it refuses a second run at once); install_units waits for
# it this many seconds before turning g9-crm-tg-user on or off, then leaves the unit to that command
TG_USER_LOCK_WAIT="${TG_USER_LOCK_WAIT:-120}"
UNITS="g9-crm-admin g9-crm-sync g9-crm-wa-webhook g9-crm-wa-worker g9-crm-tg-webhook g9-crm-tg-worker g9-crm-tg-user g9-crm-web-posts g9-crm-studio g9-crm-stage g9-crm-kakao-webhook"
# A change of public address the Telegram webhook has not followed yet (root 0600): the address before the change, empty
# when there was none. remember_public_url writes it, retarget_tg_webhook removes it once tg-setwebhook succeeded (g9crm
# also does after its own `tg webhook` succeeded or `tg webhook off`).
TG_PREV_MARK="$CRM_ROOT/.tg-webhook-prev"
# PGDG archive signing key (https://www.postgresql.org/download/linux/debian/)
PGDG_FPR=B97B0AFCAA1A47F044F244A07FCC7D46ACCC4CF8

say() { echo "== $*"; }
die() { echo "!! $*" >&2; exit 1; }
# A VM metadata attribute; empty when bootstrap did not set it (404). Any other failure stops the setup: an empty value
# would quietly turn settings off (the webhook among them).
meta() {
  local out rc=0
  out="$(curl -fs --max-time 3 --retry 3 --retry-delay 1 -H 'Metadata-Flavor: Google' "http://metadata.google.internal/computeMetadata/v1/instance/attributes/$1" 2>/dev/null)" || rc=$?
  case "$rc" in
    0) printf '%s' "$out" ;;
    22) ;;
    *) die "메타데이터 서버에서 $1 을 읽지 못했습니다(curl $rc) — 잠시 뒤 bootstrap 을 다시 실행하세요" ;;
  esac
}
psql_admin() { if [ -n "${PSQL_ADMIN:-}" ]; then $PSQL_ADMIN "$@"; else runuser -u postgres -- psql -p "$PG_PORT" "$@"; fi; }

read_settings() {
  BUCKET="${CRM_BUCKET:-$(meta g9-crm-bucket)}"
  APPROVERS="${CRM_CLOUD_APPROVERS:-$(meta g9-crm-approvers)}"
  WEBHOOK_HOST="${WEBHOOK_HOST:-$(meta g9-crm-webhook-host)}"
  # Webhook exposure (bootstrap WEBHOOK_MODE, set on every run): cloudrun = the Cloud Run relay W2′ → caddy
  # http://:8791 · domain = WEBHOOK_HOST with caddy on 443 (W1) · empty = off. PUBLIC_URL is the origin Meta, Telegram
  # and the connect page use (https://…, no path, no trailing slash): the run.app URL or https://<WEBHOOK_HOST>.
  WEBHOOK_MODE="${WEBHOOK_MODE:-$(meta g9-crm-webhook-mode)}"
  PUBLIC_URL="${CRM_PUBLIC_URL:-$(meta g9-crm-public-url)}"
  # AUTO AUCTION ANALYSIS bucket whose norm/ the 문의·검색 screen searches (시험 대역); empty = AAA 연결 전.
  # Set by bootstrap on every run (AAA_NORM_BUCKET): a run without it turns the search back off.
  AAA_NORM_BUCKET="${CRM_AAA_NORM_BUCKET:-$(meta g9-crm-aaa-norm-bucket)}"
  # X5 lot lookup on the AAA VM (bootstrap AAA_VM): http://<vm>.<zone>.c.<project>.internal:<port>; empty = X5 off
  X5_URL="${CRM_X5_URL:-$(meta g9-crm-x5-url)}"
  # the dedicated screen (kit 0.12.7, bootstrap WEB_MODE): firebase = the web API beside the bucket bridge (port 8794)
  # for Firebase ID tokens of WEB_PROJECT; empty or off = closed. WEB_SITE is the Hosting site (status lines only).
  WEB_MODE="${CRM_WEB_MODE:-$(meta g9-crm-web)}"
  WEB_PROJECT="${CRM_WEB_PROJECT:-$(meta g9-crm-web-project)}"
  WEB_SITE="${CRM_WEB_SITE:-$(meta g9-crm-web-site)}"
  # approvers: e-mail addresses separated by spaces or commas -> one comma-separated value
  APPROVERS="$(printf '%s' "$APPROVERS" | tr ' ;' ',,' | tr -s ',' | sed 's/^,//; s/,$//' | tr '[:upper:]' '[:lower:]')"
  [[ -z "$BUCKET" || "$BUCKET" =~ ^[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]$ ]] || die "버킷 이름이 이상합니다: $BUCKET"
  [[ -z "$APPROVERS" || "$APPROVERS" =~ ^[a-z0-9._%+@,-]+$ ]] || die "승인자 목록이 이상합니다"
  [[ -z "$WEBHOOK_HOST" || "$WEBHOOK_HOST" =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$ ]] || die "웹훅 도메인이 이상합니다: $WEBHOOK_HOST"
  [[ -z "$AAA_NORM_BUCKET" || "$AAA_NORM_BUCKET" =~ ^[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]$ ]] || die "AAA 버킷 이름이 이상합니다: $AAA_NORM_BUCKET"
  [[ -z "$AAA_NORM_BUCKET" || "$AAA_NORM_BUCKET" != "$BUCKET" ]] || die "AAA 버킷이 CRM 버킷과 같습니다: $AAA_NORM_BUCKET"
  [[ -z "$X5_URL" || "$X5_URL" =~ ^http://[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?:[0-9]{2,5}$ ]] || die "X5 주소가 이상합니다: $X5_URL"
  [ "$WEBHOOK_MODE" != off ] || WEBHOOK_MODE=""
  case "$WEB_MODE" in
    ""|off) WEB_MODE=""; WEB_PORT="" ;;
    firebase)
      WEB_PORT=8794
      [[ "$WEB_PROJECT" =~ ^[a-z][a-z0-9-]{4,28}[a-z0-9]$ ]] || die "전용 주소가 켜졌는데 Firebase 프로젝트(g9-crm-web-project)가 없거나 이상합니다 — bootstrap 을 다시 실행하세요" ;;
    *) die "전용 주소 방식이 이상합니다: $WEB_MODE (firebase · 빈 값)" ;;
  esac
  [[ -z "$WEB_SITE" || "$WEB_SITE" =~ ^[a-z0-9][a-z0-9-]{4,61}[a-z0-9]$ ]] || die "전용 주소 사이트 이름이 이상합니다: $WEB_SITE"
  [ -n "$WEB_MODE" ] || { WEB_PROJECT=""; WEB_SITE=""; }
  if [ -n "$WEBHOOK_HOST" ]; then
    case "$WEBHOOK_MODE" in
      ""|domain) WEBHOOK_MODE=domain ;;
      *) die "웹훅 도메인($WEBHOOK_HOST)과 웹훅 방식 '$WEBHOOK_MODE' 를 함께 쓸 수 없습니다 — bootstrap 을 다시 실행하세요" ;;
    esac
  fi
  case "$WEBHOOK_MODE" in
    "") PUBLIC_URL="" ;;
    cloudrun) [ -n "$PUBLIC_URL" ] || die "웹훅 방식이 cloudrun 인데 공개 주소(g9-crm-public-url)가 없습니다 — bootstrap 을 다시 실행하세요" ;;
    domain)
      [ -n "$WEBHOOK_HOST" ] || die "웹훅 방식이 domain 인데 웹훅 도메인(g9-crm-webhook-host)이 없습니다 — bootstrap 을 다시 실행하세요"
      [ -n "$PUBLIC_URL" ] || PUBLIC_URL="https://$WEBHOOK_HOST"
      [ "$PUBLIC_URL" = "https://$WEBHOOK_HOST" ] || die "공개 주소($PUBLIC_URL)가 웹훅 도메인($WEBHOOK_HOST)과 다릅니다 — bootstrap 을 다시 실행하세요" ;;
    *) die "웹훅 방식이 이상합니다: $WEBHOOK_MODE (cloudrun · domain · 빈 값)" ;;
  esac
  [[ -z "$PUBLIC_URL" || "$PUBLIC_URL" =~ ^https://[a-z0-9.-]+(:[0-9]{2,5})?$ ]] || die "공개 주소가 이상합니다: $PUBLIC_URL (https://<이름> — 경로 · 끝의 / 없이)"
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
  if [ -n "$WEBHOOK_MODE" ]; then apt-get install -y -qq caddy >/dev/null; fi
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

# root:root for a credentials file (setup always runs as root; the script tests may not)
as_root_owned() { if [ "$(id -u)" -eq 0 ]; then chown root:root "$1"; fi; }

# The password kept in a credentials file (a 48-hex value written by this script), or a new one.
db_password() {  # file var role
  local pw=""
  [ -s "$CREDS/$1" ] && pw="$(sed -n "s#^$2=postgresql://$3:\\([0-9a-f]\\{32,\\}\\)@.*#\\1#p" "$CREDS/$1" | head -1)"
  [ -n "$pw" ] || pw="$(openssl rand -hex 24)"
  printf '%s' "$pw"
}

# One KEY=VALUE line into a root-only 0600 file (written next to it, then renamed).
write_db_env() {  # file line
  ( umask 077; printf '%s\n' "$2" > "$CREDS/$1.new" )
  chmod 600 "$CREDS/$1.new"; as_root_owned "$CREDS/$1.new"; mv -f "$CREDS/$1.new" "$CREDS/$1"
}

# Role crm (no superuser) owning database crm, and the roles crm_wa_ingest / crm_tg_ingest for the two public webhooks
# (no rights until grant_ingest); their passwords are kept in db.env / ingest-db.env / tg-ingest-db.env only (sent to
# psql through stdin).
ensure_database() {
  say "DB crm · 계정 crm · crm_wa_ingest · crm_tg_ingest (비밀번호는 $CREDS/db.env · ingest-db.env · tg-ingest-db.env 에만)"
  install -d -m 700 -o root -g root "$CREDS"
  local pw ipw tpw kpw
  pw="$(db_password db.env CRM_DATABASE_URL crm)"
  ipw="$(db_password ingest-db.env CRM_WA_INGEST_DATABASE_URL crm_wa_ingest)"
  tpw="$(db_password tg-ingest-db.env CRM_TG_INGEST_DATABASE_URL crm_tg_ingest)"
  kpw="$(db_password kakao-ingest-db.env CRM_KAKAO_INGEST_DATABASE_URL crm_kakao_ingest)"
  psql_admin -X -q -v ON_ERROR_STOP=1 -d postgres >/dev/null <<SQL
SET log_statement = 'none';
SET log_min_error_statement = panic;
SET client_min_messages = warning;
SELECT 'CREATE ROLE crm LOGIN' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'crm') \gexec
ALTER ROLE crm WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD '${pw}';
SELECT 'CREATE ROLE crm_wa_ingest LOGIN' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'crm_wa_ingest') \gexec
ALTER ROLE crm_wa_ingest WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 16 PASSWORD '${ipw}';
SELECT 'CREATE ROLE crm_tg_ingest LOGIN' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'crm_tg_ingest') \gexec
ALTER ROLE crm_tg_ingest WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 16 PASSWORD '${tpw}';
SELECT 'CREATE ROLE crm_kakao_ingest LOGIN' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'crm_kakao_ingest') \gexec
ALTER ROLE crm_kakao_ingest WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 16 PASSWORD '${kpw}';
SELECT 'CREATE DATABASE crm OWNER crm ENCODING ''UTF8'' TEMPLATE template0' WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'crm') \gexec
REVOKE ALL ON DATABASE crm FROM PUBLIC;
SQL
  # pgvector is not a trusted extension: the superuser creates it once, the migration's IF NOT EXISTS is then a no-op
  printf 'SET client_min_messages = warning;\nCREATE EXTENSION IF NOT EXISTS vector;\n' | psql_admin -X -q -v ON_ERROR_STOP=1 -d crm >/dev/null
  write_db_env db.env "CRM_DATABASE_URL=postgresql://crm:$pw@$PG_HOST:$PG_PORT/crm"
  write_db_env ingest-db.env "CRM_WA_INGEST_DATABASE_URL=postgresql://crm_wa_ingest:$ipw@$PG_HOST:$PG_PORT/crm"
  write_db_env tg-ingest-db.env "CRM_TG_INGEST_DATABASE_URL=postgresql://crm_tg_ingest:$tpw@$PG_HOST:$PG_PORT/crm"
  write_db_env kakao-ingest-db.env "CRM_KAKAO_INGEST_DATABASE_URL=postgresql://crm_kakao_ingest:$kpw@$PG_HOST:$PG_PORT/crm"
}

# Each webhook's role may insert raw bodies into its own inbox and read back the new row's id, nothing else (no other
# table - the other webhook's inbox included -, no SELECT of raw or of the dedupe key, no UPDATE / DELETE):
# crm_wa_ingest → crm_wa_inbox, crm_tg_ingest → crm_tg_inbox. Run by the superuser on database crm after every
# migration, one transaction per role; the REVOKEs undo anything granted before. The SQL is the text between the
# marker lines (the tests run exactly that text on a PostgreSQL 16 server).
grant_ingest() {
  say "웹훅 DB 계정 권한 (crm_wa_ingest · crm_tg_ingest: 각자의 수신함 INSERT · id 읽기만)"
  sed '/^#/d' <<'SQL' | psql_admin -X -q -v ON_ERROR_STOP=1 -d crm >/dev/null
# BEGIN ingest-grants
BEGIN;
SET LOCAL client_min_messages = warning;
GRANT CONNECT ON DATABASE crm TO crm_wa_ingest;
GRANT USAGE ON SCHEMA public TO crm_wa_ingest;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM crm_wa_ingest;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM crm_wa_ingest;
GRANT INSERT ON TABLE crm_wa_inbox TO crm_wa_ingest;
GRANT SELECT (id) ON TABLE crm_wa_inbox TO crm_wa_ingest;
GRANT USAGE ON SEQUENCE crm_wa_inbox_id_seq TO crm_wa_ingest;
COMMIT;
# END ingest-grants
SQL
  # Telegram (migration 010_telegram): the insert has no conflict target, so SELECT (id) is all it needs - update_id,
  # the dedupe key, stays unreadable like raw
  sed '/^#/d' <<'SQL' | psql_admin -X -q -v ON_ERROR_STOP=1 -d crm >/dev/null
# BEGIN tg-ingest-grants
BEGIN;
SET LOCAL client_min_messages = warning;
GRANT CONNECT ON DATABASE crm TO crm_tg_ingest;
GRANT USAGE ON SCHEMA public TO crm_tg_ingest;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM crm_tg_ingest;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM crm_tg_ingest;
GRANT INSERT ON TABLE crm_tg_inbox TO crm_tg_ingest;
GRANT SELECT (id) ON TABLE crm_tg_inbox TO crm_tg_ingest;
GRANT USAGE ON SEQUENCE crm_tg_inbox_id_seq TO crm_tg_ingest;
COMMIT;
# END tg-ingest-grants
SQL
  # KakaoTalk (migration 031_kakao_inbox): the same shape - event_key, the dedupe key, stays unreadable like raw
  sed '/^#/d' <<'SQL' | psql_admin -X -q -v ON_ERROR_STOP=1 -d crm >/dev/null
# BEGIN kakao-ingest-grants
BEGIN;
SET LOCAL client_min_messages = warning;
GRANT CONNECT ON DATABASE crm TO crm_kakao_ingest;
GRANT USAGE ON SCHEMA public TO crm_kakao_ingest;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM crm_kakao_ingest;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM crm_kakao_ingest;
GRANT INSERT ON TABLE crm_kakao_inbox TO crm_kakao_ingest;
GRANT SELECT (id) ON TABLE crm_kakao_inbox TO crm_kakao_ingest;
GRANT USAGE ON SEQUENCE crm_kakao_inbox_id_seq TO crm_kakao_ingest;
COMMIT;
# END kakao-ingest-grants
SQL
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
  # run by every account of the CRM (the Telegram session commands' own included): readable, written by root only
  chmod -R go-w,a+rX "$dir.new"
  rm -rf "$tmp" "$dir"; mv "$dir.new" "$dir"
  ln -sfn "$dir" "$NODE_PREFIX/node"
}

ensure_service_user() {
  id g9crm >/dev/null 2>&1 || useradd --system --home-dir "$CRM_ROOT" --no-create-home --shell /usr/sbin/nologin g9crm
  # The account of the Telegram session commands (TG_RUN_AS): no home, no login shell, no password, its own group and
  # no other - a supplementary group could open what that group reads (g9crm's: erp import's private copies). It reads
  # the code and node (world-readable) and nothing in $CREDS (root 0700); it needs no database.
  id "$TG_RUN_AS" >/dev/null 2>&1 || useradd --system --home-dir /nonexistent --no-create-home --shell /usr/sbin/nologin --user-group "$TG_RUN_AS"
  if [ "$(id -G "$TG_RUN_AS")" != "$(id -g "$TG_RUN_AS")" ]; then usermod -G "" "$TG_RUN_AS"; fi
  install -d -m 755 -o root -g root "$CRM_ROOT"
}

# bufferutil and utf-8-validate (dependencies of the websocket package GramJS loads) ship prebuilt native binaries for
# several platforms. Without them each loads its own JavaScript (fallback.js) - so the process that holds the company
# Telegram account's session runs no native code from the registry. Wherever npm put them in the tree.
drop_native_prebuilds() {  # dir
  find "$1" -type d \( -path '*/node_modules/bufferutil/prebuilds' -o -path '*/node_modules/utf-8-validate/prebuilds' \) -prune -exec rm -rf -- {} +
}

# Code: prebuilt dist + package-lock from the kit, production dependencies only; root-owned so the services cannot change
# it, and readable by every account that runs it (the services, g9crm and the Telegram session commands). Built next to
# the running code ($APP.new): the database migration runs from there (migrate_staged) before swap_app puts it in place.
stage_app() {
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
  drop_native_prebuilds "$new"
  chown -R root:root "$new"; chmod -R go-w,a+rX "$new"
}

# `crm migrate` from the staged code (kit 0.12.1 review). Until it has succeeded the code in $APP stays the one that
# matches the database: a migration that stops (as 0.11.0's and 0.12.0's did on a VM that had run the web line's kits)
# leaves the services, their restarts and every g9crm command on the old code - not on new code that stops at its own
# migrate() - and no service restarting meanwhile (Restart=on-failure) runs the new migrations before this, so the setup
# log shows its `renamed:` / `applied:` lines. Kit 0.12.6: the screen requests' service (g9-crm-sync) is stopped first -
# a pass of the old code after a migration that changes what numbers mean (019_stages13: 14 stages to 13) would write
# the old screen's numbers into the new table. install_units starts it on the new code; a migration that stops leaves
# it stopped (said so) - the old code must not run on a database it no longer matches.
migrate_staged() {
  local APP="$APP.new" stopped=0
  if [ "${G9_NO_SYSTEMD:-0}" != 1 ] && command -v systemctl >/dev/null 2>&1 && systemctl is-active --quiet g9-crm-sync; then
    systemctl stop g9-crm-sync
    stopped=1
  fi
  if ! run_crm_as_service_user migrate; then
    [ "$stopped" = 1 ] && echo "!! g9-crm-sync(화면 요청)를 멈춰 두었습니다 — 위 오류를 해결한 뒤 설치를 다시 실행하세요(그때 다시 켬)" >&2
    return 1
  fi
}

# The staged code in place of the running one; the services keep their processes (g9-crm-sync stopped above) until
# install_units restarts them.
swap_app() {
  rm -rf "$APP.old"
  [ -d "$APP" ] && mv "$APP" "$APP.old"
  mv "$APP.new" "$APP"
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
CRM_WEBHOOK_MODE=${WEBHOOK_MODE}
CRM_PUBLIC_URL=${PUBLIC_URL}
CRM_WEB_PORT=${WEB_PORT}
CRM_WEB_PROJECT=${WEB_PROJECT}
CRM_WEB_SITE=${WEB_SITE}
WA_SEND_ENABLED=false
TG_SEND_ENABLED=false
TZ=Asia/Seoul
NODE_ENV=production
EOF
  chmod 644 "$ETC_DIR/crm.env.new"; mv -f "$ETC_DIR/crm.env.new" "$ETC_DIR/crm.env"
}

# crm <args> as the service user with only the given env files (KEY=VALUE lines, no shell expansion — the same reading
# as g9crm's crm_with), in a subshell so nothing leaks into the setup
run_crm_with() {  # file… -- args…
  local files=() f line k v
  while [ "$#" -gt 0 ] && [ "$1" != -- ]; do files+=("$1"); shift; done
  shift
  (
    for f in "${files[@]}"; do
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

run_crm_as_service_user() { run_crm_with "$ETC_DIR/crm.env" "$CREDS/db.env" -- "$@"; }

# The boilerplate types' v1 texts (정형 문구, kit 0.12.0 - Q108): `crm templates seed` puts in the types that are not
# there yet, waiting for a person's approval (`g9crm templates approve`); types already there - approved, retired or
# still waiting - are left as they are, so every run may do it. Right after the migrations. Its lines indented; a
# failure is a "!!" line (the PC installer counts those) and the setup goes on - nothing is sent from a template that
# is not approved, and `g9crm templates seed` does the same later.
seed_templates() {
  say "정형 문구 초안 (v1 · ko · en — 없는 유형만, 승인 대기)"
  if ! run_crm_as_service_user templates seed 2>&1 | sed 's/^/   /'; then
    echo "!! 정형 문구 초안을 넣지 못했습니다 — 설치가 끝난 뒤 sudo g9crm templates seed (위 메시지)"
  fi
}

# CRM_PUBLIC_URL as the last run wrote it into crm.env (empty: none yet, or the webhook was off), read after
# read_settings and before write_env replaces it. When it differs from this run's address while Telegram is set up
# (token and secret), the change is kept as pending in $TG_PREV_MARK (the address before it) until retarget_tg_webhook
# has registered the new one - crm.env alone would forget it: a run that stops after write_env (migrate, the units,
# caddy) or whose registration fails leaves the mark, and the next run registers again. A mark already there is kept:
# the webhook has not left that address yet.
remember_public_url() {
  local old=""
  if [ -r "$ETC_DIR/crm.env" ]; then
    old="$(sed -n 's/^CRM_PUBLIC_URL=//p' "$ETC_DIR/crm.env" | tail -n 1)"
    # only a value of the shape read_settings writes (it goes into a command line later)
    [[ -z "$old" || "$old" =~ ^https://[a-z0-9.-]+(:[0-9]{2,5})?$ ]] || old=""
  fi
  if [ -s "$CREDS/tg-token.env" ] && [ -s "$CREDS/tg-hook.env" ] && [ "$old" != "$PUBLIC_URL" ] && [ ! -e "$TG_PREV_MARK" ]; then
    ( umask 077; printf '%s\n' "$old" > "$TG_PREV_MARK.new" )
    chmod 600 "$TG_PREV_MARK.new"; as_root_owned "$TG_PREV_MARK.new"; mv -f "$TG_PREV_MARK.new" "$TG_PREV_MARK"
  fi
}

# A pending change of public address (domain ↔ cloudrun, a relay made again, the webhook turned on again) while Telegram
# is set up: register the webhook at the new address now — Telegram keeps posting to the old one and drops what it could
# not deliver after 24 hours. tg-setwebhook may replace a webhook still on the address before the change
# (--previous-url, from $TG_PREV_MARK) and nothing else: another program's webhook stays, and the "!!" line says what to
# do. The mark goes only when tg-setwebhook exits 0; caddy down or any failure keeps it, so the next run tries again.
# Its own lines are indented, except its "!!" lines (the PC installer counts those). Webhook mode off: the route is
# gone — said on every run while the webhook may still be on the address in the mark, until `tg webhook off`
# (deleteWebhook needs only the token) or the mode is on again (that address is then the one replaced); a mark naming
# no address (nothing registered since) waits silently for the mode to come on. Never stops the setup.
retarget_tg_webhook() {
  [ -e "$TG_PREV_MARK" ] || return 0
  [ -s "$CREDS/tg-token.env" ] && [ -s "$CREDS/tg-hook.env" ] || return 0
  local prev args=() ok=1
  prev="$(head -n 1 "$TG_PREV_MARK" 2>/dev/null || true)"
  # only a value of the shape remember_public_url writes (it goes into the command line)
  [[ -z "$prev" || "$prev" =~ ^https://[a-z0-9.-]+(:[0-9]{2,5})?$ ]] || prev=""
  if [ -z "$PUBLIC_URL" ]; then
    [ -z "$prev" ] || echo "!! 웹훅 경로가 꺼졌습니다 — Telegram 이 보낸 것은 24시간 뒤 사라집니다: sudo g9crm tg webhook off 또는 다시 켜기"
    return 0
  fi
  say "Telegram 웹훅 다시 등록 (공개 주소가 바뀜: ${prev:-없음} → $PUBLIC_URL)"
  [ -z "$prev" ] || args=(--previous-url "$prev/webhooks/telegram")
  if [ "${G9_NO_SYSTEMD:-0}" != 1 ] && ! systemctl is-active --quiet caddy 2>/dev/null; then
    echo "   caddy 가 꺼져 있어 등록하지 않았습니다(Telegram 이 웹훅에 닿지 못함) — sudo g9crm log caddy"; ok=0
  elif ! run_crm_with "$ETC_DIR/crm.env" "$CREDS/tg-token.env" "$CREDS/tg-hook.env" -- tg-setwebhook "${args[@]}" 2>&1 | sed -e '/^!! /!s/^/   /'; then
    ok=0
  fi
  if [ "$ok" = 1 ]; then rm -f "$TG_PREV_MARK"
  else echo "!! Telegram 웹훅을 새 주소로 다시 등록하지 못했습니다 — sudo g9crm tg webhook (전 주소가 남아 있으면 --force)"; fi
}

# A credentials file that only root reads: KEY=VALUE lines (values checked by the caller), written next to it, renamed.
write_secret_file() {  # file KEY=VALUE…
  local file="$1" kv; shift
  ( umask 077; : > "$file.new"; for kv in "$@"; do printf '%s\n' "$kv" >> "$file.new"; done )
  chmod 600 "$file.new"; as_root_owned "$file.new"; mv -f "$file.new" "$file"
}

# 0.7.0 kept the five WhatsApp values in one wa.env, read by the webhook and the worker alike. 0.8.0 splits them so
# each process gets only what it needs: wa-hook.env (app secret, verify token: webhook, wa-connect), wa-ids.env (WABA
# and phone number ids: webhook, worker, wa-* commands), wa-token.env (access token: wa-subscribe / wa-sync /
# wa-status only). A file that already exists is newer than wa.env and is kept; a value that does not have the shape
# `g9crm cred set` accepts is dropped. wa.env is removed afterwards. Values are never printed.
migrate_wa_creds() {
  local old="$CREDS/wa.env" line k v secret="" previous="" verify="" waba="" phone="" token="" made=""
  local token_re='^[A-Za-z0-9._|-]{20,1024}$'
  [ -f "$old" ] || return 0
  say "WhatsApp 자격 증명 나누기 (wa.env → wa-hook.env · wa-ids.env · wa-token.env)"
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in ''|'#'*) continue ;; esac
    k="${line%%=*}"; v="${line#*=}"
    case "$k" in
      WA_APP_SECRET) [[ "$v" =~ ^[A-Za-z0-9]{16,128}$ ]] && secret="$v" ;;
      WA_APP_SECRET_PREVIOUS) [[ "$v" =~ ^[A-Za-z0-9]{16,128}$ ]] && previous="$v" ;;
      WA_WEBHOOK_VERIFY_TOKEN) [[ "$v" =~ ^[A-Za-z0-9._~-]{16,128}$ ]] && verify="$v" ;;
      WA_WABA_ID) [[ "$v" =~ ^[0-9]{5,25}$ ]] && waba="$v" ;;
      WA_PHONE_NUMBER_ID) [[ "$v" =~ ^[0-9]{5,25}$ ]] && phone="$v" ;;
      WA_ACCESS_TOKEN) [[ "$v" =~ $token_re ]] && token="$v" ;;
    esac
  done < "$old"
  if [ -n "$secret" ] && [ -n "$verify" ] && [ ! -e "$CREDS/wa-hook.env" ]; then
    if [ -n "$previous" ]; then
      write_secret_file "$CREDS/wa-hook.env" "WA_APP_SECRET=$secret" "WA_WEBHOOK_VERIFY_TOKEN=$verify" "WA_APP_SECRET_PREVIOUS=$previous"
    else
      write_secret_file "$CREDS/wa-hook.env" "WA_APP_SECRET=$secret" "WA_WEBHOOK_VERIFY_TOKEN=$verify"
    fi
    made="$made wa-hook.env"
  fi
  if [ -n "$waba" ] && [ -n "$phone" ] && [ ! -e "$CREDS/wa-ids.env" ]; then
    write_secret_file "$CREDS/wa-ids.env" "WA_WABA_ID=$waba" "WA_PHONE_NUMBER_ID=$phone"
    made="$made wa-ids.env"
  fi
  if [ -n "$token" ] && [ ! -e "$CREDS/wa-token.env" ]; then
    write_secret_file "$CREDS/wa-token.env" "WA_ACCESS_TOKEN=$token"
    made="$made wa-token.env"
  fi
  unset secret previous verify token
  rm -f "$old"
  echo "   만듦:${made:- 없음(이미 있거나 값의 형식이 맞지 않음)} · wa.env 지움"
}

install_units() {
  say "서비스 등록"
  local u
  for u in $UNITS; do install -m 644 "$KIT/cloud/systemd/$u.service" "$UNIT_DIR/$u.service"; done
  install -m 755 "$KIT/cloud/g9crm" "$BIN_DIR/g9crm"
  install -d -m 755 "$CRM_ROOT/cloud"
  cp "$KIT/cloud/VERSION" "$CRM_ROOT/cloud/VERSION"
  # every credential file stays root-only 0600, whatever wrote it (the Telegram account's session above all: systemd
  # loads it as root). The non-secret erp.env / erp-auto.env / auto-search.env / tg-send.env / send-delay.env / studio-pages.env / stage.env in $ETC_DIR are neither read nor
  # changed here.
  local f
  for f in "$CREDS"/*.env; do
    [ -f "$f" ] || continue
    chmod 600 "$f"; as_root_owned "$f"
  done
  [ "${G9_NO_SYSTEMD:-0}" = 1 ] && return 0
  systemctl daemon-reload
  systemctl enable g9-crm-admin g9-crm-sync >/dev/null 2>&1
  systemctl restart g9-crm-admin g9-crm-sync
  # the webhook needs its two secrets and the insert-only role; the worker the account ids (see the units)
  if [ -s "$CREDS/wa-hook.env" ] && [ -s "$CREDS/ingest-db.env" ]; then
    systemctl enable g9-crm-wa-webhook >/dev/null 2>&1
    systemctl restart g9-crm-wa-webhook
  else
    systemctl disable --now g9-crm-wa-webhook >/dev/null 2>&1 || true
  fi
  if [ -s "$CREDS/wa-ids.env" ]; then
    systemctl enable g9-crm-wa-worker >/dev/null 2>&1
    systemctl restart g9-crm-wa-worker
  else
    systemctl disable --now g9-crm-wa-worker >/dev/null 2>&1 || true
  fi
  # Telegram: the webhook needs its secret and the insert-only role, the worker the bot token (`g9crm cred set telegram`)
  if [ -s "$CREDS/tg-hook.env" ] && [ -s "$CREDS/tg-ingest-db.env" ]; then
    systemctl enable g9-crm-tg-webhook >/dev/null 2>&1
    systemctl restart g9-crm-tg-webhook
  else
    systemctl disable --now g9-crm-tg-webhook >/dev/null 2>&1 || true
  fi
  # KakaoTalk: receive only - the webhook needs its secret (`g9crm cred set kakao`) and the insert-only role
  if [ -s "$CREDS/kakao-hook.env" ] && [ -s "$CREDS/kakao-ingest-db.env" ]; then
    systemctl enable g9-crm-kakao-webhook >/dev/null 2>&1
    systemctl restart g9-crm-kakao-webhook
  else
    systemctl disable --now g9-crm-kakao-webhook >/dev/null 2>&1 || true
  fi
  if [ -s "$CREDS/tg-token.env" ]; then
    systemctl enable g9-crm-tg-worker >/dev/null 2>&1
    systemctl restart g9-crm-tg-worker
  else
    systemctl disable --now g9-crm-tg-worker >/dev/null 2>&1 || true
  fi
  # web release hand-off (PRD §3 D26): on only after `g9crm web-posts on` (CRM_WEB_POSTS_HANDOFF=on in web.env, kept
  # by every run); `cred set web` alone - the STUDIO page approval on the admin screen - leaves it off. A web.env with no
  # switch line is older than kit 0.12.0, and the line is added (the file otherwise as it is, root 0600): when the last
  # install was a 0.11.x (PR #2 - .kit_version), the hand-off ran there (`cred set web` and every 0.11.x install turned
  # it on whenever web.env existed), so it stays on; any other - the web line's kits 0.6.2-0.7.1 wrote it before 0.8.0,
  # and 0.8.0-0.10.0 never ran the hand-off (a stopped 0.11.0 or 0.12.0 left .kit_version as it was) - waits for a
  # person's `g9crm web-posts on` (kit 0.12.1 review). `crm web-posts` itself refuses without the switch on.
  if [ -s "$CREDS/web.env" ] && ! grep -q '^CRM_WEB_POSTS_HANDOFF=' "$CREDS/web.env"; then
    local before
    before="$(head -n 1 "$CRM_ROOT/.kit_version" 2>/dev/null | tr -cd '0-9.' || true)"
    if [ -n "$(tail -c1 "$CREDS/web.env")" ]; then echo >>"$CREDS/web.env"; fi
    case "$before" in
      0.11.*)
        echo 'CRM_WEB_POSTS_HANDOFF=on' >>"$CREDS/web.env"
        echo "웹 게시 인계: 키트 $before 에서 켜져 있던 그대로 켜 둡니다 (끄기: sudo g9crm web-posts off)" ;;
      *)
        echo 'CRM_WEB_POSTS_HANDOFF=off' >>"$CREDS/web.env"
        echo "웹 게시 인계: web.env 가 키트 0.11 전(웹 갈래 0.6.2~0.7.1 의 cred set web — 지난 설치 ${before:-기록 없음})의 것이라 꺼 둡니다 (켜기: sudo g9crm web-posts on)" ;;
    esac
  fi
  if [ -s "$CREDS/web.env" ] && grep -qx 'CRM_WEB_POSTS_HANDOFF=on' "$CREDS/web.env"; then
    systemctl enable g9-crm-web-posts >/dev/null 2>&1
    systemctl restart g9-crm-web-posts
  else
    systemctl disable --now g9-crm-web-posts >/dev/null 2>&1 || true
  fi
  # web drafts over MQ /studio (PRD §3 D27): on once the MQ credentials are there (import-mq also turns it on)
  if [ -s "$CREDS/mq.env" ]; then
    systemctl enable g9-crm-studio >/dev/null 2>&1
    systemctl restart g9-crm-studio
  else
    systemctl disable --now g9-crm-studio >/dev/null 2>&1 || true
  fi
  # message stages (kit 0.12.6): on once the company Claude key is there (cred set anthropic also turns it on); reading
  # paused or capped by stage.env, which the setup leaves as it is
  if [ -s "$CREDS/anthropic.env" ]; then
    systemctl enable g9-crm-stage >/dev/null 2>&1
    systemctl restart g9-crm-stage
  else
    systemctl disable --now g9-crm-stage >/dev/null 2>&1 || true
  fi
  # last: it may wait up to TG_USER_LOCK_WAIT seconds for a running `g9crm cred set|clear tg-user`
  tg_user_unit
}

# The company Telegram account (MTProto): on only with the session `g9crm cred set tg-user` saved after the account was
# confirmed; a restart stops the old process before the new one starts (never two with one session). Decided under
# g9crm's lock of `cred set|clear tg-user` ($CREDS/.tg-user.lock - they refuse to start while the setup holds it):
# never between their stop and their rename or deletion of tg-user.env (a session being replaced or logged out). One of
# them still running after TG_USER_LOCK_WAIT seconds sets the unit itself when it ends: left alone, and said so.
tg_user_unit() {
  local um
  um="$(umask)"; umask 077
  exec 9>>"$CREDS/.tg-user.lock"
  umask "$um"
  if ! flock -w "$TG_USER_LOCK_WAIT" 9; then
    echo "!! sudo g9crm cred set|clear tg-user 가 실행 중이라 g9-crm-tg-user 는 그대로 두었습니다 — 그 명령이 끝난 뒤 sudo g9crm restart"
  elif [ -s "$CREDS/tg-user.env" ]; then
    systemctl enable g9-crm-tg-user >/dev/null 2>&1
    systemctl restart g9-crm-tg-user
  else
    systemctl disable --now g9-crm-tg-user >/dev/null 2>&1 || true
  fi
  exec 9>&-
}

# The caddy configuration this script writes starts with this line (anything else in $CADDY_DIR/Caddyfile is left alone).
CADDY_MARK="# G9 CRM"

# Webhook routes through caddy (cloud/caddy/*.tmpl): /webhooks/whatsapp → 127.0.0.1:8790, /webhooks/telegram →
# 127.0.0.1:8793, /connect/* → 127.0.0.1:8792, /privacy → $CRM_ROOT/public/privacy.html, anything else 404. cloudrun:
# plain HTTP on :8791 for the Cloud Run relay (firewall: the Seoul subnet only); domain: automatic HTTPS on 443 for
# WEBHOOK_HOST; off: our caddy is stopped.
setup_caddy() {
  install -d -m 755 -o root -g root "$CRM_ROOT/public"
  local tmpl
  case "$WEBHOOK_MODE" in
    cloudrun) tmpl="$KIT/cloud/caddy/Caddyfile.relay.tmpl"; say "웹훅 전달 (Cloud Run → caddy :8791 · $PUBLIC_URL/webhooks/whatsapp · /webhooks/telegram)" ;;
    domain) tmpl="$KIT/cloud/caddy/Caddyfile.tmpl"; say "웹훅 HTTPS (caddy · $PUBLIC_URL/webhooks/whatsapp · /webhooks/telegram)" ;;
    *)
      if [ -f "$CADDY_DIR/Caddyfile" ] && head -n 1 "$CADDY_DIR/Caddyfile" | grep -q "^$CADDY_MARK"; then
        say "웹훅 꺼짐 — caddy 끔"
        [ "${G9_NO_SYSTEMD:-0}" = 1 ] || systemctl disable --now caddy >/dev/null 2>&1 || true
      fi
      return 0 ;;
  esac
  install -d -m 755 "$CADDY_DIR"
  sed "s/__WEBHOOK_HOST__/$WEBHOOK_HOST/g" "$tmpl" > "$CADDY_DIR/Caddyfile.new"
  caddy validate --config "$CADDY_DIR/Caddyfile.new" --adapter caddyfile >/dev/null 2>&1 || { rm -f "$CADDY_DIR/Caddyfile.new"; die "Caddyfile 확인 실패"; }
  chmod 644 "$CADDY_DIR/Caddyfile.new"; mv -f "$CADDY_DIR/Caddyfile.new" "$CADDY_DIR/Caddyfile"
  [ "${G9_NO_SYSTEMD:-0}" = 1 ] && return 0
  systemctl enable caddy >/dev/null 2>&1
  systemctl reload-or-restart caddy
}

main() {
  [ "$(id -u)" -eq 0 ] || die "root 로 실행하세요 (sudo)"
  read_settings
  say "G9 CRM 설치 — 키트 $(cat "$KIT/cloud/VERSION") · 버킷 ${BUCKET:-없음} · 웹훅 ${WEBHOOK_MODE:+$WEBHOOK_MODE $PUBLIC_URL}${WEBHOOK_MODE:-꺼짐(외부 공개 없음)} · AAA norm/ ${AAA_NORM_BUCKET:-없음} · X5 ${X5_URL:-꺼짐} · 전용 주소 ${WEB_MODE:+웹 API :$WEB_PORT (Firebase $WEB_PROJECT${WEB_SITE:+ · https://$WEB_SITE.web.app})}${WEB_MODE:-꺼짐}"
  rm -f "$CRM_ROOT/.setup_ok"
  [ "${G9_NO_SYSTEMD:-0}" = 1 ] || timedatectl set-timezone Asia/Seoul || true
  install_packages
  configure_postgres
  ensure_service_user
  ensure_database
  install_node
  stage_app
  remember_public_url
  write_env
  say "DB 마이그레이션"
  migrate_staged
  swap_app
  grant_ingest
  seed_templates
  migrate_wa_creds
  install_units
  setup_caddy
  retarget_tg_webhook
  cp "$KIT/cloud/VERSION" "$CRM_ROOT/.kit_version"
  touch "$CRM_ROOT/.setup_ok"
  say "설치 완료 — CRM $(run_crm_as_service_user version 2>/dev/null || echo ?) · 확인: sudo g9crm status"
}

if [ "${G9_CRM_LIB:-0}" != 1 ]; then main "$@"; fi
