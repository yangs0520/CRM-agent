#!/usr/bin/env bash
# G9 MQ 가상 머신 설치 — Google Cloud 가상 머신(g9-mq, Debian 12)에서 root로 실행
#   bootstrap.sh 가 자동으로 부릅니다. 다시 실행해도 됩니다(인증서·계정 비밀번호·큐는 그대로 두고 설정만 다시 맞춤).
# RabbitMQ(AMQP 0-9-1)를 TLS 5671 로만 엽니다. 평문 5672 는 닫힘. 관리 플러그인(HTTP 15672)은 켜지 않음 — 점검은 rabbitmqctl 로.
#   vhost /vector  CRM + AUTO AUCTION ANALYSIS 공용(검색 요청·답)
#   vhost /crm     CRM 전용(AAA 계정은 접근 못 함)
#   vhost /studio  웹 시안 주고받기(계약 g9-studio/1, 키트 0.11.0): CRM(crm) · 수집기(aaa) · STUDIO VM(studio) —
#                  교환기 studio.flow(topic) · 큐 studio.in · aaa.studio · crm.studio(+ .dlq, dlx.studio). 셋 다 선언 권한 없음,
#                  자기 큐만 읽고 studio.flow 에 자기 몫의 routing key 만 씀(topic 권한). 키트 0.12.3: 사진 정보
#                  photos.info(crm → aaa.studio) · photos.ready(aaa → crm.studio), 다음 키트용 photos.extract ·
#                  photos.extracted 도 묶음과 권한만 미리 둠. 키트 0.12.5: AAA 인쿼리 마킹 · 고객별 추적
#                  mark.set · mark.clear · mark.list(crm → aaa.studio) · mark.result · mark.state · track.event(aaa → crm.studio)
# 계정 비밀번호는 /srv/g9-mq/creds/<계정>.pass (root 만 읽음). CRM 으로는 bootstrap 이 g9mq cred export → g9crm cred import-mq 로 옮김.
# aaa · studio 는 Cloud Shell 한 줄로(g9mq cred export aaa → 수집기 g9 cred import-mq · studio → STUDIO VM, cloud/README.md 웹 시안 장).
#
# Local testing (not for production): every path and port below can be overridden through the environment,
# G9_SKIP_APT=1 skips package installation, G9_NO_SYSTEMD=1 starts RabbitMQ with `rabbitmq-server -detached`,
# ZONE / PROJECT / INTERNAL_IP replace the metadata server. Source the file with G9_MQ_LIB=1 to get the functions only.
set -euo pipefail

KIT="${KIT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
MQ_ROOT="${MQ_ROOT:-/srv/g9-mq}"
RMQ_ETC="${RMQ_ETC:-/etc/rabbitmq}"
BIN_DIR="${BIN_DIR:-/usr/local/bin}"
AMQPS_PORT="${AMQPS_PORT:-5671}"
MQ_USERS="crm aaa studio"
CERT_DAYS=825
RENEW_SECONDS=$((30 * 86400))

say() { echo "== $*"; }
die() { echo "!! $*" >&2; exit 1; }

# GCE metadata (instance or project path); empty when not on GCE.
meta() { curl -fs --max-time 3 -H 'Metadata-Flavor: Google' "http://metadata.google.internal/computeMetadata/v1/$1" 2>/dev/null || true; }

read_identity() {
  ZONE="${ZONE:-$(meta instance/zone | sed 's#.*/##')}"
  PROJECT="${PROJECT:-$(meta project/project-id)}"
  INTERNAL_IP="${INTERNAL_IP:-$(meta instance/network-interfaces/0/ip)}"
  if [ -z "$ZONE" ] || [ -z "$PROJECT" ] || [ -z "$INTERNAL_IP" ]; then die "메타데이터 서버에서 영역·프로젝트·내부 IP를 읽지 못했습니다"; fi
  MQ_FQDN="g9-mq.${ZONE}.c.${PROJECT}.internal"
}

install_packages() {
  [ "${G9_SKIP_APT:-0}" = 1 ] && return 0
  say "패키지 설치 (rabbitmq-server · openssl · jq)"
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  apt-get install -y -qq rabbitmq-server openssl jq curl ca-certificates >/dev/null
}

rmq_stop() {
  if [ "${G9_NO_SYSTEMD:-0}" = 1 ]; then rabbitmqctl -q stop >/dev/null 2>&1 || true; return 0; fi
  systemctl stop rabbitmq-server 2>/dev/null || true
}

rmq_start() {
  if [ "${G9_NO_SYSTEMD:-0}" = 1 ]; then
    ERL_EPMD_ADDRESS=127.0.0.1 rabbitmq-server -detached
  else
    systemctl daemon-reload
    systemctl restart epmd.socket 2>/dev/null || true
    systemctl enable rabbitmq-server >/dev/null 2>&1
    systemctl start rabbitmq-server
  fi
  local _
  for _ in $(seq 1 60); do rabbitmqctl -q await_startup >/dev/null 2>&1 && return 0; sleep 2; done
  die "RabbitMQ 가 시작되지 않았습니다 — journalctl -u rabbitmq-server -n 80"
}

# The server certificate still names this VM (the internal IP or the zone can change when the VM is recreated).
# Only AMQPS may listen beyond loopback; the HTTP API (15672) must not exist at all.
check_listeners() {
  local l
  l="$(rabbitmq-diagnostics -q listeners 2>/dev/null || true)"
  if printf '%s\n' "$l" | grep -q 'port: 15672\|protocol: http'; then die "HTTP 관리 리스너가 열려 있습니다 — $RMQ_ETC/enabled_plugins 확인"; fi
  if printf '%s\n' "$l" | grep -q 'protocol: amqp,'; then die "평문 AMQP 리스너가 열려 있습니다 — $RMQ_ETC/rabbitmq.conf 확인"; fi
  printf '%s\n' "$l" | grep -q "port: ${AMQPS_PORT}, protocol: amqp/ssl" || die "TLS ${AMQPS_PORT} 리스너가 없습니다"
}

san_ok() {
  local san; san="$(openssl x509 -noout -ext subjectAltName -in "$1" 2>/dev/null | tail -n +2 | tr -d ' \n')"
  case ",$san," in *",IPAddress:${INTERNAL_IP},"*) ;; *) return 1 ;; esac
  case ",$san," in *",DNS:${MQ_FQDN},"*) return 0 ;; *) return 1 ;; esac
}

# Our own CA (key root-only) and a server certificate for g9-mq, its zonal DNS name and the internal IP.
ensure_tls() {
  local d="$MQ_ROOT/tls" renew=0
  install -d -m 750 -o root -g "${RMQ_GROUP:-rabbitmq}" "$d"
  if [ ! -s "$d/ca.key" ] || [ ! -s "$d/ca.pem" ] || ! openssl x509 -checkend "$RENEW_SECONDS" -noout -in "$d/ca.pem" >/dev/null; then
    say "MQ 인증 기관(CA) 만들기 (10년)"
    ( umask 077; openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -out "$d/ca.key" 2>/dev/null )
    openssl req -x509 -new -key "$d/ca.key" -sha256 -days 3650 -subj "/O=G9/CN=G9 MQ CA" \
      -addext "basicConstraints=critical,CA:TRUE,pathlen:0" -addext "keyUsage=critical,keyCertSign,cRLSign" -out "$d/ca.pem"
    renew=1
  fi
  chmod 600 "$d/ca.key"; chown root:root "$d/ca.key"; chmod 644 "$d/ca.pem"
  if [ "$renew" = 1 ] || [ ! -s "$d/server.pem" ] || [ ! -s "$d/server.key" ] \
     || ! openssl x509 -checkend "$RENEW_SECONDS" -noout -in "$d/server.pem" >/dev/null \
     || ! openssl verify -CAfile "$d/ca.pem" "$d/server.pem" >/dev/null 2>&1 || ! san_ok "$d/server.pem"; then
    say "서버 인증서 만들기 (g9-mq · $MQ_FQDN · $INTERNAL_IP)"
    local ext; ext="$(mktemp)"
    printf 'basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:g9-mq,DNS:%s,IP:%s\n' "$MQ_FQDN" "$INTERNAL_IP" > "$ext"
    ( umask 077; openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out "$d/server.key.new" 2>/dev/null )
    openssl req -new -key "$d/server.key.new" -subj "/O=G9/CN=g9-mq" -out "$d/server.csr" 2>/dev/null
    openssl x509 -req -in "$d/server.csr" -CA "$d/ca.pem" -CAkey "$d/ca.key" -CAcreateserial -sha256 -days "$CERT_DAYS" \
      -extfile "$ext" -out "$d/server.pem.new" 2>/dev/null
    rm -f "$ext" "$d/server.csr"
    mv -f "$d/server.key.new" "$d/server.key"; mv -f "$d/server.pem.new" "$d/server.pem"
  fi
  chown root:"${RMQ_GROUP:-rabbitmq}" "$d/server.key"; chmod 640 "$d/server.key"; chmod 644 "$d/server.pem"
}

write_config() {
  say "RabbitMQ 설정 (TLS 5671 만 · 평문 5672 닫음 · 관리 플러그인 끔)"
  install -d -m 755 "$RMQ_ETC"
  cat > "$RMQ_ETC/rabbitmq.conf" <<EOF
# G9 MQ — written by setup_mq_vm.sh (changes are overwritten on the next install)
listeners.tcp = none
listeners.ssl.default = ${AMQPS_PORT}
ssl_options.cacertfile = ${MQ_ROOT}/tls/ca.pem
ssl_options.certfile = ${MQ_ROOT}/tls/server.pem
ssl_options.keyfile = ${MQ_ROOT}/tls/server.key
ssl_options.verify = verify_peer
ssl_options.fail_if_no_peer_cert = false
ssl_options.versions.1 = tlsv1.3
ssl_options.versions.2 = tlsv1.2
ssl_options.honor_cipher_order = true
loopback_users.guest = true
EOF
  # Erlang distribution and epmd stay on the loopback interface (the CLI tools talk to rabbit@localhost).
  cat > "$RMQ_ETC/rabbitmq-env.conf" <<'EOF'
# G9 MQ — written by setup_mq_vm.sh
NODENAME=rabbit@localhost
SERVER_ADDITIONAL_ERL_ARGS="-kernel inet_dist_use_interface {127,0,0,1}"
EOF
  # No management plugin: Debian 12's RabbitMQ 3.10 ignored management.tcp.ip and listened on [::]:15672, and nobody
  # can log into it anyway (no tagged user). Topology goes in with rabbitmqctl import_definitions; g9mq uses rabbitmqctl.
  echo "[]." > "$RMQ_ETC/enabled_plugins"
  chmod 644 "$RMQ_ETC/rabbitmq.conf" "$RMQ_ETC/rabbitmq-env.conf" "$RMQ_ETC/enabled_plugins"
  if [ "${G9_NO_SYSTEMD:-0}" != 1 ]; then
    install -d -m 755 /etc/systemd/system/epmd.socket.d
    printf '[Socket]\nListenStream=\nListenStream=127.0.0.1:4369\nBindIPv6Only=default\n' > /etc/systemd/system/epmd.socket.d/g9-loopback.conf
    install -d -m 755 /etc/systemd/system/rabbitmq-server.service.d
    printf '[Service]\nEnvironment=ERL_EPMD_ADDRESS=127.0.0.1\n' > /etc/systemd/system/rabbitmq-server.service.d/g9-loopback.conf
  fi
}

new_password() { openssl rand -base64 32 | tr '+/' '-_' | tr -d '=\n'; }

user_exists() { rabbitmqctl -q -s list_users 2>/dev/null | awk '{print $1}' | grep -qx "$1"; }

# Passwords go through stdin, never on the command line.
ensure_user() {
  local u="$1" f="$MQ_ROOT/creds/$1.pass" pw
  install -d -m 700 -o root -g root "$MQ_ROOT/creds"
  if [ -s "$f" ]; then pw="$(cat "$f")"; else pw="$(new_password)"; ( umask 077; printf '%s\n' "$pw" > "$f" ); fi
  chmod 600 "$f"
  if user_exists "$u"; then
    if [ ! -f "$MQ_ROOT/creds/.$u.synced" ] || [ "$f" -nt "$MQ_ROOT/creds/.$u.synced" ]; then
      printf '%s\n' "$pw" | rabbitmqctl -q change_password "$u" >/dev/null
    fi
  else
    printf '%s\n' "$pw" | rabbitmqctl -q add_user "$u" >/dev/null
  fi
  touch "$MQ_ROOT/creds/.$u.synced"
  rabbitmqctl -q set_user_tags "$u" >/dev/null
}

ensure_vhost() { rabbitmqctl -q -s list_vhosts 2>/dev/null | grep -qx "$1" || rabbitmqctl -q add_vhost "$1" >/dev/null; }

apply_accounts() {
  say "vhost · 계정 · 권한"
  ensure_vhost /vector
  ensure_vhost /crm
  ensure_vhost /studio
  local u; for u in $MQ_USERS; do ensure_user "$u"; done
  rabbitmqctl -q delete_user guest >/dev/null 2>&1 || true
  # configure / write / read
  # crm has no write on dlx.vector, and RabbitMQ needs that for a queue.declare carrying x-dead-letter-exchange=dlx.vector:
  # crm.search.reply (declared here, from definitions.json) must be declared PASSIVELY by the CRM client (PRD §3 D16 · Q48).
  rabbitmqctl -q set_permissions -p /vector crm '^crm\..*' '^(aaa\.search|crm\..*)$' '^(crm\..*|vector\.control)$' >/dev/null
  rabbitmqctl -q set_permissions -p /vector aaa '^(aaa\..*|dlx\.vector|vector\.control)$' '^(aaa\..*|dlx\.vector|vector\.control|amq\.default)$' '^(aaa\..*|dlx\.vector)$' >/dev/null
  rabbitmqctl -q set_permissions -p /crm crm '.*' '.*' '.*' >/dev/null
  rabbitmqctl -q clear_permissions -p /crm aaa >/dev/null 2>&1 || true
  # studio (the STUDIO VM, kit 0.11.0) only ever enters /studio
  rabbitmqctl -q clear_permissions -p /vector studio >/dev/null 2>&1 || true
  rabbitmqctl -q clear_permissions -p /crm studio >/dev/null 2>&1 || true
  apply_studio_permissions
}

# /studio (contract g9-studio/1 A): nobody declares anything (configure '^$' - the topology comes from definitions.json,
# clients check it passively), each account reads its own queue and writes only to studio.flow, and the topic
# permission limits the routing keys each may publish (read '.*': the accounts bind nothing). Kit 0.12.3: crm also
# photos.info and photos.extract (kit 0.12.4 sends it), aaa also photos.ready and photos.extracted - an MQ VM
# set up before 0.12.3 refuses the CRM's photos.info (the screen says to run bootstrap.sh with the 0.12.3 kit).
# Kit 0.12.5 (collector v7.12.21): crm also mark.set · mark.clear · mark.list, aaa also mark.result · mark.state ·
# track.event - an MQ VM set up before 0.12.5 refuses the CRM's marks (the screen says to run bootstrap.sh with 0.12.5).
STUDIO_TOPIC_WRITE_crm='^(draft\.request|draft\.released|photos\.info|photos\.extract|mark\.set|mark\.clear|mark\.list)$'
STUDIO_TOPIC_WRITE_aaa='^(data\.ready|photos\.ready|photos\.extracted|mark\.result|mark\.state|track\.event)$'
STUDIO_TOPIC_WRITE_studio='^(draft\.started|data\.request|data\.received|draft\.ready|draft\.failed)$'
apply_studio_permissions() {
  rabbitmqctl -q set_permissions -p /studio crm '^$' '^studio\.flow$' '^crm\.studio$' >/dev/null
  rabbitmqctl -q set_permissions -p /studio aaa '^$' '^studio\.flow$' '^aaa\.studio$' >/dev/null
  rabbitmqctl -q set_permissions -p /studio studio '^$' '^studio\.flow$' '^studio\.in$' >/dev/null
  rabbitmqctl -q set_topic_permissions -p /studio crm studio.flow "$STUDIO_TOPIC_WRITE_crm" '.*' >/dev/null
  rabbitmqctl -q set_topic_permissions -p /studio aaa studio.flow "$STUDIO_TOPIC_WRITE_aaa" '.*' >/dev/null
  rabbitmqctl -q set_topic_permissions -p /studio studio studio.flow "$STUDIO_TOPIC_WRITE_studio" '.*' >/dev/null
}

apply_topology() {
  say "공용 토폴로지 (/vector: aaa.search · vector.control · dlx.vector · crm.search.reply · /studio: studio.flow · dlx.studio · studio.in · aaa.studio · crm.studio)"
  local f="$KIT/cloud/rabbitmq/definitions.json" t
  [ -s "$f" ] || die "토폴로지 파일이 없습니다: $f"
  # Debian's rabbitmqctl re-runs itself as the rabbitmq user (su rabbitmq), which cannot enter the root-only kit
  # directory bootstrap unpacks into (/var/lib/g9-kit, 700): hand it a readable copy (no secrets in the file).
  t="$(mktemp /tmp/g9-mq-definitions.XXXXXX.json)"
  install -m 644 "$f" "$t"
  if ! rabbitmqctl -q import_definitions "$t" >/dev/null; then rm -f "$t"; die "토폴로지를 넣지 못했습니다 (rabbitmqctl import_definitions)"; fi
  rm -f "$t"
  apply_studio_dlq_policy
}

# /studio dead letters are the messages that failed the contract or their handler (free text, photo object names,
# vehicle data): kept 7 days and at most 1000 per queue, oldest dropped first. A policy, not queue arguments, so it can
# be changed later without deleting the queues; re-applied on every install.
STUDIO_DLQ_POLICY='{"message-ttl":604800000,"max-length":1000,"overflow":"drop-head"}'
apply_studio_dlq_policy() {
  rabbitmqctl -q set_policy -p /studio --apply-to queues studio-dlq '^(studio\.in|aaa\.studio|crm\.studio)\.dlq$' "$STUDIO_DLQ_POLICY" >/dev/null
}

install_tools() {
  install -m 755 "$KIT/cloud/g9mq" "$BIN_DIR/g9mq"
  printf 'MQ_FQDN=%s\nMQ_IP=%s\nAMQPS_PORT=%s\n' "$MQ_FQDN" "$INTERNAL_IP" "$AMQPS_PORT" > "$MQ_ROOT/host.env"
  chmod 644 "$MQ_ROOT/host.env"
}

main() {
  [ "$(id -u)" -eq 0 ] || die "root 로 실행하세요 (sudo)"
  say "G9 MQ 설치 — 키트 $(cat "$KIT/cloud/VERSION" 2>/dev/null || echo ?)"
  [ "${G9_NO_SYSTEMD:-0}" = 1 ] || timedatectl set-timezone Asia/Seoul || true
  read_identity
  rm -f "$MQ_ROOT/.setup_ok"
  install -d -m 755 "$MQ_ROOT"
  install_packages
  rmq_stop                    # the Debian package starts a node named rabbit@<host>; ours is rabbit@localhost
  ensure_tls
  write_config
  rmq_start
  check_listeners
  apply_accounts
  apply_topology
  install_tools
  cp "$KIT/cloud/VERSION" "$MQ_ROOT/.kit_version"
  touch "$MQ_ROOT/.setup_ok"
  say "설치 완료 — MQ $(cat "$MQ_ROOT/.kit_version") · amqps://$MQ_FQDN:$AMQPS_PORT · 확인: sudo g9mq status"
}

if [ "${G9_MQ_LIB:-0}" != 1 ]; then main "$@"; fi
