#!/usr/bin/env bash
# G9 CRM 클라우드 — Cloud Shell에서 한 번 실행: 서비스 계정 · 버킷 · 네트워크 · 가상 머신 2대(CRM · MQ) 만들기 → 설치
#   rm -rf g9-crm-kit && tar xzf g9-crm-kit-v<버전>.tgz && bash g9-crm-kit/cloud/bootstrap.sh
# 다시 실행하면 있는 것은 그대로 두고 코드만 새로 설치합니다(MQ VM 은 vhost · 계정 · 권한 · 토폴로지를 다시 맞춤 — 0.11.0 부터
# 웹 시안용 vhost /studio · 계정 studio 가 더해짐. 기존 vhost · 계정 · 비밀번호 · 큐 · 메시지는 그대로).
# 기본값 바꾸기(선택): CRM_MACHINE=e2-standard-2 · MQ_MACHINE=e2-small · BUCKET=<이름> · APPROVERS="a@gmail.com b@gmail.com"
#   웹훅 공개(Meta → /webhooks/whatsapp · Telegram → /webhooks/telegram · 연결 페이지 /connect/<1회용> · /privacy 만,
#   그 밖은 404 — Telegram 은 같은 주소 · 같은 중계를 씀):
#     WEBHOOK_MODE=cloudrun  Cloud Run 전달 서비스 g9-crm-wa-relay(서울, 공개 run.app 주소 · 비밀 없음 · 저장 없음)가 요청을
#                            바꾸지 않고 Direct VPC egress 로 CRM VM 내부 IP:8791(caddy)에 넘김. VM 에 외부 IP · 도메인 없음.
#                            서비스 계정 g9-crm-relay(권한 없음) · 방화벽 g9-allow-wa-relay(tcp:8791 ← 서울 서브넷만) ·
#                            그 서비스의 요청 · 출력 로그는 남기지 않음(_Default 싱크 제외 — 주소에 확인 토큰 · 1회용 링크가 실림).
#                            RELAY_IMAGE=<이미지> 로 caddy 이미지를 바꿀 수 있음(기본 Docker Hub caddy:2.11.2-alpine).
#     WEBHOOK_HOST=<도메인>  도메인 방식(W1): 고정 외부 IP · HTTPS 443 · caddy 자동 인증서 → DNS A 레코드. cloudrun 과 함께 쓰지 않음.
#     WEBHOOK_MODE=off       끔(Cloud Run 전달 서비스를 지우고 VM 의 caddy 를 끔).
#     둘 다 없으면 지금 설정 유지: 전달 서비스가 있으면(또는 지난 실행이 VM 에 cloudrun 으로 적었으면) cloudrun,
#     VM 에 웹훅 도메인이 있으면 그 도메인, 아니면 끔.
#   AAA_NORM_BUCKET=<AUTO AUCTION ANALYSIS 버킷, 예: g9-g9auto-data>  문의·검색 화면의 시험 대역 검색을 켤 때만.
#     CRM 서비스 계정에 그 버킷의 norm/ 아래 파일 읽기 · 목록만 IAM 조건으로 줍니다(다른 경로 · 다른 권한 · 다른 바인딩은 그대로).
#     다시 실행할 때 이 변수를 빼면 VM 은 'AAA 연결 전'으로 돌아갑니다(APPROVERS 처럼 매번 붙이세요). 준 읽기 권한은 남습니다 —
#     빼려면 cloud/README.md '문의·검색 (AAA 시험 대역)'의 remove-iam-policy-binding 명령.
#   AAA_VM=<AUTO AUCTION ANALYSIS 가상 머신, 예: g9-collector>  X5(출품 조회 POST /x5/lots)를 켤 때만. X5_PORT=8095(기본).
#     그 VM 에는 네트워크 태그 g9-aaa 하나만 더하고(다른 설정 · 서비스 계정 · 디스크는 그대로), 방화벽 g9-allow-x5
#     (우선순위 800, tcp:<포트> ← 태그 g9-crm → 태그 g9-aaa)를 없을 때만 만들고, CRM VM 에 CRM_X5_URL 을 줍니다.
#     다시 실행할 때 빼면 CRM 은 X5 를 끕니다(태그 · 방화벽 규칙은 남음 — 빼는 명령은 cloud/README.md 'X5 출품 조회').
#   WEB_MODE=firebase  전용 주소(키트 0.12.7, PRD R17 G안): https://g9-crm.web.app — Firebase Hosting + Google 로그인 + Cloud Run 중계
#                      g9-crm-api(서울 · /api/v1/* 만) → Direct VPC egress(태그 g9-crm-web-run) → 방화벽 g9-crm-allow-web-run tcp:8794 →
#                      CRM VM 웹 API(g9-crm-sync 안 — Firebase ID 토큰 · 계정 표 crm_web_users). Apps Script 화면은 그대로(병행).
#                      Firebase · Google 로그인 제공자는 같은 프로젝트에 켜져 있어야 함(ERP 가 켬 — 아니면 자원을 만들기 전에 안내하고 멈춤).
#                      WEB_SITE=<사이트 ID>(기본 g9-crm, 이미 쓰였으면 <프로젝트>-crm). 처음에는 APPROVERS 계정이 승인자로 들어옴 —
#                      직원은 CRM VM 에서 sudo g9crm web user add <Google 이메일> staff. 운영자 할 일(한 번 · 콘솔): Google 로그인 OAuth
#                      클라이언트에 https://<사이트>.web.app/__/auth/handler 등록(끝의 확인이 등록 여부를 알려 줌 — cloud/README.md 전용 주소 장)
#     WEB_MODE=off       전용 주소 끔(VM 웹 API 닫음 — Cloud Run · 방화벽 · Hosting 은 남기고 지우는 명령을 안내).
#     없으면 지금 설정 유지(지난 실행이 VM 에 firebase 로 적었으면 firebase).
# 버킷 권한은 이 명령이 정합니다(다시 실행하면 되돌림): CRM 서비스 계정 · 승인자 계정 · 프로젝트 소유자(관리)만.
#   프로젝트 편집자 · 뷰어(기본 Compute 서비스 계정을 쓰는 다른 VM 포함)는 버킷을 읽거나 쓰지 못합니다.
# AUTO AUCTION ANALYSIS 가상 머신(g9-collector)은 AAA_VM 을 줄 때만 태그 g9-aaa 를 더하고, 그 버킷에는 AAA_NORM_BUCKET 을 줄 때만
# norm/ 읽기 바인딩 하나를 더합니다.
# ERP 마감 원장(Google Drive): 권한 없는 서비스 계정 g9-crm-drive 를 만들고, CRM VM 계정이 그 계정의 Drive 읽기 토큰만
#   만들 수 있게 합니다(그 계정 하나에 roles/iam.serviceAccountTokenCreator — 프로젝트 전체 아님). ERP 원장 폴더는 요약의
#   'ERP 원장 폴더 공유 대상(뷰어)' 주소에 공유합니다.
set -euo pipefail
export CLOUDSDK_CORE_DISABLE_PROMPTS=1          # 질문 없이 기본값으로 (휴대폰에서 멈추지 않게)
KIT="$(cd "$(dirname "$0")/.." && pwd)"
say() { echo; echo "== $*"; }
die() { echo "!! $*" >&2; exit 1; }
command -v jq >/dev/null || die "jq 가 없습니다(Cloud Shell 에는 있음) — Cloud Shell 에서 실행하세요"
TMPD="$(mktemp -d)"; trap 'rm -rf "$TMPD"' EXIT

KITVER="$(cat "$KIT/cloud/VERSION" 2>/dev/null || true)"
[ -n "$KITVER" ] || die "키트 폴더가 아닙니다(cloud/VERSION 없음). g9-crm-kit-v<버전>.tgz 를 풀어 그 폴더의 cloud/bootstrap.sh 를 실행하세요."
PROJECT="${PROJECT:-$(gcloud config get-value project 2>/dev/null || true)}"
if [ -z "$PROJECT" ]; then
  echo "먼저 프로젝트를 고르세요:  gcloud config set project g9auto"
  echo "내 프로젝트:"; gcloud projects list --format='value(projectId)' || true
  exit 1
fi
REGION=asia-northeast3; ZONE=asia-northeast3-a
CRM_VM=g9-crm; MQ_VM=g9-mq
CRM_MACHINE="${CRM_MACHINE:-e2-medium}"; MQ_MACHINE="${MQ_MACHINE:-e2-small}"
BUCKET="${BUCKET:-g9-crm-data-$PROJECT}"; BUCKET="${BUCKET:0:63}"; BUCKET="${BUCKET%%[-_.]}"
CRM_SA_NAME=g9-crm-vm; MQ_SA_NAME=g9-mq-vm; DRIVE_SA_NAME=g9-crm-drive
CRM_SA="$CRM_SA_NAME@$PROJECT.iam.gserviceaccount.com"; MQ_SA="$MQ_SA_NAME@$PROJECT.iam.gserviceaccount.com"
DRIVE_SA="$DRIVE_SA_NAME@$PROJECT.iam.gserviceaccount.com"
WEBHOOK_HOST="$(printf '%s' "${WEBHOOK_HOST:-}" | tr '[:upper:]' '[:lower:]')"
WEBHOOK_MODE="$(printf '%s' "${WEBHOOK_MODE:-}" | tr '[:upper:]' '[:lower:]')"
RELAY_SVC=g9-crm-wa-relay; RELAY_SA_NAME=g9-crm-relay; RELAY_SA="$RELAY_SA_NAME@$PROJECT.iam.gserviceaccount.com"
RELAY_PORT=8791; RELAY_IMAGE_GIVEN="${RELAY_IMAGE:-}"; RELAY_IMAGE="${RELAY_IMAGE:-docker.io/library/caddy:2.11.2-alpine}"
APPROVERS="${APPROVERS:-$(gcloud config get-value account 2>/dev/null || true)}"
APPROVERS="$(printf '%s' "$APPROVERS" | tr ',;' '  ' | tr '[:upper:]' '[:lower:]' | xargs)"
AAA_NORM_BUCKET="$(printf '%s' "${AAA_NORM_BUCKET:-}" | tr '[:upper:]' '[:lower:]' | sed 's#^gs://##; s#/.*$##')"
AAA_VM="$(printf '%s' "${AAA_VM:-}" | tr '[:upper:]' '[:lower:]')"; X5_PORT="${X5_PORT:-8095}"; AAA_ZONE="${AAA_ZONE:-asia-northeast3-a}"
WEB_MODE="$(printf '%s' "${WEB_MODE:-}" | tr '[:upper:]' '[:lower:]')"; WEB_SITE="$(printf '%s' "${WEB_SITE:-}" | tr '[:upper:]' '[:lower:]')"
case "$WEB_MODE" in ""|firebase|off) ;; *) die "WEB_MODE 는 firebase 또는 off 입니다(전용 주소 — Google 로그인)" ;; esac
[[ -z "$WEB_SITE" || "$WEB_SITE" =~ ^[a-z0-9][a-z0-9-]{4,61}[a-z0-9]$ ]] || die "WEB_SITE 는 Hosting 사이트 ID 입니다(소문자 · 숫자 · -, 6~63자): $WEB_SITE"
[[ "$BUCKET" =~ ^[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]$ ]] || die "버킷 이름이 이상합니다: $BUCKET (BUCKET=<이름> 으로 정하세요)"
[[ "$APPROVERS" =~ ^[a-z0-9._%+-]+@[a-z0-9.-]+(\ [a-z0-9._%+-]+@[a-z0-9.-]+)*$ ]] || die "승인자 Google 계정을 알 수 없습니다. APPROVERS=\"나@gmail.com\" 을 붙여 다시 실행하세요."
[[ -z "$WEBHOOK_HOST" || "$WEBHOOK_HOST" =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$ ]] || die "WEBHOOK_HOST 는 도메인 이름이어야 합니다(예: wa.example.com)"
case "$WEBHOOK_MODE" in ""|cloudrun|off|domain) ;; *) die "WEBHOOK_MODE 는 cloudrun 또는 off 입니다(도메인 방식은 WEBHOOK_HOST=<도메인>)" ;; esac
if [ -n "$WEBHOOK_HOST" ]; then
  case "$WEBHOOK_MODE" in
    ""|domain) WEBHOOK_MODE=domain ;;
    *) die "WEBHOOK_HOST(도메인 방식)와 WEBHOOK_MODE=$WEBHOOK_MODE 는 함께 쓰지 않습니다 — 하나만 붙이세요" ;;
  esac
elif [ "$WEBHOOK_MODE" = domain ]; then
  die "도메인 방식은 WEBHOOK_HOST=<도메인> 을 붙여 실행하세요"
fi
[[ "$RELAY_IMAGE" =~ ^[a-z0-9.-]+(:[0-9]{1,5})?/[a-z0-9._/-]+(:[A-Za-z0-9._-]{1,128})?(@sha256:[0-9a-f]{64})?$ ]] || die "RELAY_IMAGE 가 컨테이너 이미지 이름이 아닙니다: $RELAY_IMAGE"
[[ -z "$AAA_NORM_BUCKET" || "$AAA_NORM_BUCKET" =~ ^[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]$ ]] || die "AAA_NORM_BUCKET 은 버킷 이름이어야 합니다(예: g9-g9auto-data)"
[ "$AAA_NORM_BUCKET" != "$BUCKET" ] || die "AAA_NORM_BUCKET 은 AUTO AUCTION ANALYSIS 버킷입니다 — CRM 버킷($BUCKET)과 같을 수 없습니다"
[[ -z "$AAA_VM" || "$AAA_VM" =~ ^[a-z]([-a-z0-9]{0,61}[a-z0-9])?$ ]] || die "AAA_VM 은 가상 머신 이름이어야 합니다(예: g9-collector)"
case "$AAA_VM" in g9-crm|g9-mq) die "AAA_VM 은 AUTO AUCTION ANALYSIS 가상 머신입니다 — $AAA_VM 이 아님" ;; esac
if ! [[ "$X5_PORT" =~ ^[0-9]{4,5}$ ]] || [ "$X5_PORT" -lt 1024 ] || [ "$X5_PORT" -gt 65535 ]; then die "X5_PORT 는 1024~65535 입니다: $X5_PORT"; fi
[[ "$AAA_ZONE" =~ ^[a-z]+-[a-z]+[0-9]-[a-z]$ ]] || die "AAA_ZONE 이 영역 이름이 아닙니다: $AAA_ZONE"
X5_URL=""; [ -z "$AAA_VM" ] || X5_URL="http://$AAA_VM.$AAA_ZONE.c.$PROJECT.internal:$X5_PORT"
G=(--project "$PROJECT")
GZ=(--project "$PROJECT" --zone "$ZONE")
GR=(--project "$PROJECT" --region "$REGION")

# WhatsApp webhook mode: nothing given = keep what exists — the relay service (or the mode the last run recorded on the
# VM, so a failed look-up never turns the webhook off) → cloudrun; the VM's webhook domain → domain; else off
RELAY_JSON="$(gcloud run services describe "$RELAY_SVC" "${GR[@]}" --format=json 2>/dev/null || true)"
RELAY_FOUND="$(printf '%s' "$RELAY_JSON" | jq -r '.metadata.name // empty' 2>/dev/null || true)"
RELAY_URL_NOW="$(printf '%s' "$RELAY_JSON" | jq -r '.status.url // empty' 2>/dev/null || true)"
[[ "$RELAY_URL_NOW" =~ ^https://[a-z0-9.-]+\.run\.app$ ]] || RELAY_URL_NOW=""
# "running" = a revision became ready; a service whose revisions all failed (a first deploy that hit the Docker Hub limit)
# still reports a URL, so the URL alone proves nothing
RELAY_READY="$(printf '%s' "$RELAY_JSON" | jq -r '.status.latestReadyRevisionName // empty' 2>/dev/null || true)"
RELAY_CREATED="$(printf '%s' "$RELAY_JSON" | jq -r '.status.latestCreatedRevisionName // empty' 2>/dev/null || true)"
[ -n "$RELAY_READY" ] || RELAY_URL_NOW=""
# a kept relay is redeployed with the image it serves (unless RELAY_IMAGE is given), not the kit's default - only when the
# newest revision is the ready one: after a failed deploy the template holds the image that failed
if [ -n "$RELAY_FOUND" ] && [ -z "$RELAY_IMAGE_GIVEN" ] && [ -n "$RELAY_READY" ] && [ "$RELAY_READY" = "$RELAY_CREATED" ]; then
  RELAY_IMAGE_NOW="$(printf '%s' "$RELAY_JSON" | jq -r '.spec.template.spec.containers[0].image // empty' 2>/dev/null || true)"
  if [[ "$RELAY_IMAGE_NOW" =~ ^[a-z0-9.-]+(:[0-9]{1,5})?/[a-z0-9._/-]+(:[A-Za-z0-9._-]{1,128})?(@sha256:[0-9a-f]{64})?$ ]]; then RELAY_IMAGE="$RELAY_IMAGE_NOW"; fi
fi
# what the last run recorded on the CRM VM (empty on a first install)
OLD_META="$(gcloud compute instances describe "$CRM_VM" "${GZ[@]}" --format=json 2>/dev/null || true)"
old_meta() { printf '%s' "$OLD_META" | jq -r --arg k "$1" '.metadata.items[]? | select(.key == $k) | .value' 2>/dev/null || true; }
WEBHOOK_KEPT=""
if [ -z "$WEBHOOK_MODE" ]; then
  OLD_HOST="$(old_meta g9-crm-webhook-host)"
  if [ -n "$RELAY_FOUND" ] || [ "$(old_meta g9-crm-webhook-mode)" = cloudrun ]; then
    WEBHOOK_MODE=cloudrun; WEBHOOK_KEPT=1
  elif [[ "$OLD_HOST" =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$ ]]; then
    WEBHOOK_HOST="$OLD_HOST"; WEBHOOK_MODE=domain; WEBHOOK_KEPT=1
  else
    WEBHOOK_MODE=off
  fi
fi
case "$WEBHOOK_MODE" in
  cloudrun) WEBHOOK_LABEL="Cloud Run 전달(W2′) — $RELAY_SVC → $CRM_VM 내부 IP:$RELAY_PORT, VM 외부 IP 없음" ;;
  domain) WEBHOOK_LABEL="도메인(W1) — https://$WEBHOOK_HOST (고정 외부 IP · HTTPS 443)" ;;
  *) WEBHOOK_LABEL="끔 — 외부 공개 없음" ;;
esac
[ -z "$WEBHOOK_KEPT" ] || WEBHOOK_LABEL="$WEBHOOK_LABEL · 지금 설정 유지"
# the dedicated screen (kit 0.12.7): nothing given = keep what the last run recorded on the VM (g9-crm-web)
WEB_OLD="$(old_meta g9-crm-web)"; WEB_KEPT=""
if [ -z "$WEB_MODE" ]; then
  if [ "$WEB_OLD" = firebase ]; then WEB_MODE=firebase; WEB_KEPT=1; else WEB_MODE=off; fi
fi
WEB_SITE_OLD="$(old_meta g9-crm-web-site)"
[[ "$WEB_SITE_OLD" =~ ^[a-z0-9][a-z0-9-]{4,61}[a-z0-9]$ ]] || WEB_SITE_OLD=""
[ -n "$WEB_SITE" ] || WEB_SITE="${WEB_SITE_OLD:-g9-crm}"
# the site goes to the VM with the rest (its setup writes CRM_WEB_SITE before web_firebase.sh runs); off keeps the old one
case "$WEB_MODE" in
  firebase) WEB_LABEL="켬 — https://$WEB_SITE.web.app (Firebase Hosting · Google 로그인 · Cloud Run g9-crm-api → $CRM_VM 웹 API :8794)${WEB_KEPT:+ · 지금 설정 유지}"; META_WEB=firebase; META_WEB_SITE="$WEB_SITE" ;;
  *) WEB_LABEL="끔 — Apps Script 화면만"; META_WEB=""; META_WEB_SITE="$WEB_SITE_OLD" ;;
esac
# an empty site is left out (a failed read of the old metadata never wipes the recorded one)
SITE_MD=""; [ -z "$META_WEB_SITE" ] || SITE_MD="|g9-crm-web-site=$META_WEB_SITE"

say "프로젝트 $PROJECT · 서울 $ZONE · CRM $CRM_VM($CRM_MACHINE) · MQ $MQ_VM($MQ_MACHINE) · 버킷 $BUCKET · 키트 v$KITVER"
echo "   승인자(Apps Script 화면에서 승인할 수 있는 계정): $APPROVERS"
echo "   WhatsApp 웹훅: $WEBHOOK_LABEL"
if [ -n "$AAA_NORM_BUCKET" ]; then echo "   AAA 시험 대역 검색: gs://$AAA_NORM_BUCKET/norm/ 읽기만"; else echo "   AAA 시험 대역 검색: 끔 — AAA 연결 전(문의 해석과 X2 요청만)"; fi
if [ -n "$AAA_VM" ]; then echo "   X5 출품 조회: $X5_URL (AAA VM 에는 네트워크 태그 g9-aaa 만 더함)"; else echo "   X5 출품 조회: 끔"; fi
echo "   전용 주소(Google 로그인): $WEB_LABEL"

say "API 켜기 (처음 1~2분)"
# iamcredentials + drive: the VM reads the ERP day-close ledger with a short-lived drive.readonly token of g9-crm-drive
APIS=(compute.googleapis.com storage.googleapis.com iam.googleapis.com iamcredentials.googleapis.com drive.googleapis.com logging.googleapis.com monitoring.googleapis.com iap.googleapis.com)
[ "$WEBHOOK_MODE" != cloudrun ] || APIS+=(run.googleapis.com)
[ "$WEB_MODE" != firebase ] || APIS+=(firebase.googleapis.com firebasehosting.googleapis.com identitytoolkit.googleapis.com)
[ "$WEB_MODE" != firebase ] || [ "$WEBHOOK_MODE" = cloudrun ] || APIS+=(run.googleapis.com)
if ! gcloud services enable "${APIS[@]}" "${G[@]}"; then
  die "API를 켜지 못했습니다. 이 프로젝트에 결제 계정이 연결되어 있는지 확인하세요: https://console.cloud.google.com/billing/linkedaccount?project=$PROJECT"
fi
if [ "$WEB_MODE" = firebase ]; then
  # before anything is created: Firebase on this project and its Google sign-in provider (the ERP turned both on);
  # without them the script says what to do in the console and stops here
  say "전용 주소 확인 (Firebase · Google 로그인 제공자 — 바꾸기 전에)"
  bash "$KIT/cloud/web_firebase.sh" --project "$PROJECT" --zone "$ZONE" --vm "$CRM_VM" --preflight || exit 1
fi

if [ -n "$AAA_NORM_BUCKET" ]; then
  say "AUTO AUCTION ANALYSIS 버킷 확인 (gs://$AAA_NORM_BUCKET — 바꾸기 전에)"
  # IAM conditions on Cloud Storage work only with uniform bucket-level access; without it nothing is changed
  UBLA="$(gcloud storage buckets describe "gs://$AAA_NORM_BUCKET" --raw --format=json "${G[@]}" 2>/dev/null | jq -r '.iamConfiguration.uniformBucketLevelAccess.enabled // false' || true)"
  [ -n "$UBLA" ] || die "버킷 gs://$AAA_NORM_BUCKET 을 읽지 못했습니다 — 이름과 권한(그 버킷의 소유자 계정으로 실행)을 확인하세요. 아무것도 바꾸지 않았습니다"
  [ "$UBLA" = true ] || die "gs://$AAA_NORM_BUCKET 은 '균일한 버킷 수준 액세스'가 꺼져 있어 norm/ 만 읽게 할 수 없습니다(IAM 조건은 균일 액세스에서만 동작). 버킷을 바꾸지 않았습니다 — 콘솔에서 켜거나 AAA_NORM_BUCKET 없이 실행하세요"
  echo "   균일한 버킷 수준 액세스: 켜짐 — norm/ 만 읽는 조건부 권한을 줄 수 있음"
fi

if [ -n "$AAA_VM" ]; then
  say "AUTO AUCTION ANALYSIS 가상 머신 확인 ($AAA_VM · $AAA_ZONE — 바꾸기 전에)"
  AAA_TAGS="$(gcloud compute instances describe "$AAA_VM" --project "$PROJECT" --zone "$AAA_ZONE" --format='value(tags.items)' 2>/dev/null || echo '!missing')"
  [ "$AAA_TAGS" != '!missing' ] || die "가상 머신 $AAA_VM($AAA_ZONE)을 찾지 못했습니다 — 이름 · 영역(AAA_ZONE)을 확인하세요. 아무것도 바꾸지 않았습니다"
  echo "   있음 · 지금 태그: ${AAA_TAGS:-없음}"
fi

say "서비스 계정 (기본 계정 대신 전용 · 최소 권한)"
ensure_sa() {  # name display
  local email="$1@$PROJECT.iam.gserviceaccount.com" i
  gcloud iam service-accounts describe "$email" "${G[@]}" >/dev/null 2>&1 \
    || gcloud iam service-accounts create "$1" --display-name "$2" "${G[@]}" >/dev/null
  for i in $(seq 1 12); do gcloud iam service-accounts describe "$email" "${G[@]}" >/dev/null 2>&1 && return 0; sleep 5; done
  die "서비스 계정 $email 이 보이지 않습니다 — 잠시 뒤 다시 실행하세요"
}
bind_project() {  # email role  (retries while a new account propagates)
  local i
  for i in $(seq 1 8); do
    gcloud projects add-iam-policy-binding "$PROJECT" --member "serviceAccount:$1" --role "$2" --condition=None >/dev/null 2>&1 && return 0
    sleep 10
  done
  die "권한 $2 를 $1 에 주지 못했습니다(프로젝트 소유자 계정으로 실행하세요)"
}
ensure_sa "$CRM_SA_NAME" "G9 CRM VM"
ensure_sa "$MQ_SA_NAME" "G9 MQ VM"
# the relay's identity on Cloud Run: no role at all (it only passes requests on; nothing to read or write)
[ "$WEBHOOK_MODE" != cloudrun ] || ensure_sa "$RELAY_SA_NAME" "G9 CRM WhatsApp relay (Cloud Run, no roles)"
for sa in "$CRM_SA" "$MQ_SA"; do
  bind_project "$sa" roles/logging.logWriter
  bind_project "$sa" roles/monitoring.metricWriter
done
# The ERP day-close ledger reader: no role at all — the ERP's Google Drive folder is shared with it (Viewer) and the CRM
# VM mints its short-lived drive.readonly tokens through IAM Credentials (Google refuses a token an account mints for
# itself, hence an account of its own). The only binding is on this one account: the CRM VM's account as its token
# creator — never project-wide, never on the VM's own account. add-iam-policy-binding keeps a binding already there.
ensure_sa "$DRIVE_SA_NAME" "G9 CRM ERP Drive reader"
for i in $(seq 1 8); do
  if gcloud iam service-accounts add-iam-policy-binding "$DRIVE_SA" --member "serviceAccount:$CRM_SA" \
       --role roles/iam.serviceAccountTokenCreator --condition=None "${G[@]}" >/dev/null 2>&1; then break; fi
  [ "$i" = 8 ] && die "$CRM_SA 에 $DRIVE_SA 의 토큰 만들기 권한을 주지 못했습니다(프로젝트 소유자 계정으로 실행하세요)"; sleep 10
done
echo "   ERP 원장 읽기 계정 $DRIVE_SA (권한 없음) — 토큰은 $CRM_SA 만 만듦(그 계정 하나에만 roles/iam.serviceAccountTokenCreator)"

say "버킷 (비공개, 서울 — 경매 데이터 버킷과 따로)"
if ! gcloud storage buckets describe "gs://$BUCKET" "${G[@]}" >/dev/null 2>&1; then
  gcloud storage buckets create "gs://$BUCKET" "${G[@]}" --location "$REGION" --uniform-bucket-level-access --public-access-prevention \
    --soft-delete-duration=0
fi
# 보관 기간(매번 다시 맞춤): 화면 요청·결과(requests/) 30일 — 상태 파일(state/)은 VM 이 계속 덮어씀.
# 키트 0.12.11: 고객 사진의 화면 사본(previews/ — [사진 보기]) 14일(VM 도 1시간마다 지움). 원본(media/telegram/)은 그대로.
# 소프트 삭제(기본 7일 복구 사본) 끔: 덮어쓴 상태 파일 · 지운 요청이 고객 이름 · 본문을 담은 채 남지 않게.
echo '{"rule":[{"action":{"type":"Delete"},"condition":{"age":30,"matchesPrefix":["requests/"]}},{"action":{"type":"Delete"},"condition":{"age":14,"matchesPrefix":["previews/"]}}]}' > "$TMPD/lifecycle.json"
gcloud storage buckets update "gs://$BUCKET" --lifecycle-file="$TMPD/lifecycle.json" --soft-delete-duration=0 "${G[@]}" >/dev/null
# 버킷 권한(매번 이 목록으로 되돌림). 기본 정책의 projectEditor · projectViewer 편의 권한을 뺀다 — 그대로 두면
# 프로젝트 편집자(기본 Compute 서비스 계정을 쓰는 수집기 VM 포함)가 상태 파일을 읽고 요청 파일을 쓸 수 있다.
#   projectOwner  관리(소유자 = 사람 계정)        serviceAccount g9-crm-vm  objectAdmin(VM 다리)
#   user 승인자   objectUser(Apps Script 웹 앱이 배포한 계정으로 상태 파일을 읽고 요청을 씀)
read -r -a APPROVER_LIST <<< "$APPROVERS"
APPROVER_MEMBERS="$(printf '%s\n' "${APPROVER_LIST[@]}" | jq -R 'select(length > 0) | "user:" + .' | jq -cs .)"
for i in $(seq 1 8); do
  if gcloud storage buckets get-iam-policy "gs://$BUCKET" --format=json "${G[@]}" > "$TMPD/policy.json" 2>/dev/null \
     && jq --arg owner "projectOwner:$PROJECT" --arg sa "serviceAccount:$CRM_SA" --argjson approvers "$APPROVER_MEMBERS" '
          .bindings = [
            {role: "roles/storage.legacyBucketOwner", members: [$owner]},
            {role: "roles/storage.legacyObjectOwner", members: [$owner]},
            {role: "roles/storage.objectAdmin", members: [$sa]},
            {role: "roles/storage.objectUser", members: $approvers}
          ] | .version = 1' "$TMPD/policy.json" > "$TMPD/policy.new.json" \
     && gcloud storage buckets set-iam-policy "gs://$BUCKET" "$TMPD/policy.new.json" "${G[@]}" >/dev/null 2>&1; then
    break
  fi
  [ "$i" = 8 ] && die "버킷 권한을 정하지 못했습니다(프로젝트 소유자 계정으로 실행하세요)"; sleep 10
done
LEFT="$(gcloud storage buckets get-iam-policy "gs://$BUCKET" --format=json "${G[@]}" | jq -r '[.bindings[]?.members[]? | select(test("^project(Editor|Viewer):|^allUsers$|^allAuthenticatedUsers$"))] | length')"
[ "$LEFT" = 0 ] || die "버킷 권한에 프로젝트 편집자 · 뷰어 · 공개 항목이 남아 있습니다 — 콘솔에서 확인하세요"
echo "   버킷 권한: CRM 서비스 계정 · 승인자($APPROVERS) · 프로젝트 소유자(관리)만 — 소프트 삭제 꺼짐"
# project-level storage roles reach every bucket; say so (the script never changes project IAM beyond its own accounts)
WIDE="$(gcloud projects get-iam-policy "$PROJECT" --format=json 2>/dev/null | jq -r --arg sa "serviceAccount:$CRM_SA" '
  [.bindings[]? | select(.role | test("^roles/storage\\.(admin|objectAdmin|objectUser|objectViewer|objectCreator|legacy)")) | .members[] | select(. != $sa)] | unique | join(" ")' || true)"
[ -z "$WIDE" ] || echo "!! 프로젝트 수준 저장소 권한이 있어 이 버킷에도 닿습니다: $WIDE — 필요 없으면 IAM 콘솔에서 빼세요"

if [ -n "$AAA_NORM_BUCKET" ]; then
  say "AUTO AUCTION ANALYSIS 버킷 읽기 (gs://$AAA_NORM_BUCKET/norm/ 만 — 문의·검색 시험 대역)"
  # roles/storage.objectViewer for the CRM VM account, only for objects under norm/ (get) and for listings whose prefix
  # starts with norm/ (list: the attribute is the request's prefix parameter; a list without a prefix is refused).
  # add-iam-policy-binding adds this one binding; the bucket's other bindings stay as they are.
  jq -n --arg b "$AAA_NORM_BUCKET" '{
      title: "g9-crm-aaa-norm-read",
      description: "G9 CRM VM: read and list norm/ only (cloud/bootstrap.sh)",
      expression: ("resource.name.startsWith(\"projects/_/buckets/" + $b + "/objects/norm/\") || api.getAttribute(\"storage.googleapis.com/objectListPrefix\", \"\").startsWith(\"norm/\")")
    }' > "$TMPD/aaa-condition.json"
  for i in $(seq 1 8); do
    if gcloud storage buckets add-iam-policy-binding "gs://$AAA_NORM_BUCKET" --member "serviceAccount:$CRM_SA" --role roles/storage.objectViewer \
         --condition-from-file="$TMPD/aaa-condition.json" "${G[@]}" >/dev/null 2>&1; then break; fi
    [ "$i" = 8 ] && die "gs://$AAA_NORM_BUCKET 에 읽기 권한을 주지 못했습니다(그 버킷의 소유자 계정으로 실행하세요)"; sleep 10
  done
  echo "   읽기 권한: $CRM_SA → gs://$AAA_NORM_BUCKET/norm/ 만 (조건부 objectViewer — 다른 경로 · 다른 바인딩은 그대로)"
fi

say "네트워크 (Cloud NAT · 방화벽 — 있는 규칙은 바꾸지 않음)"
SUBNET_LINE="$(gcloud compute networks subnets list "${G[@]}" --network default --regions "$REGION" --format='value(name,ipCidrRange)' 2>/dev/null | head -1)"
[ -n "$SUBNET_LINE" ] || die "default 네트워크에 $REGION 서브넷이 없습니다 — 콘솔 VPC 네트워크에서 확인하세요"
SUBNET="$(echo "$SUBNET_LINE" | awk '{print $1}')"; SUBNET_RANGE="$(echo "$SUBNET_LINE" | awk '{print $2}')"
echo "   서브넷 $SUBNET ($SUBNET_RANGE)"
gcloud compute routers describe g9-router "${GR[@]}" >/dev/null 2>&1 \
  || gcloud compute routers create g9-router "${GR[@]}" --network default >/dev/null
gcloud compute routers nats describe g9-nat --router g9-router "${GR[@]}" >/dev/null 2>&1 \
  || gcloud compute routers nats create g9-nat --router g9-router "${GR[@]}" \
       --auto-allocate-nat-external-ips --nat-custom-subnet-ip-ranges "$SUBNET" >/dev/null
# Ingress to the two VMs: the allow rules below at priority 800, then g9-deny-ingress (everything else, priority 900)
# ahead of the default network's rules (default-allow-ssh 0.0.0.0/0, default-allow-internal 10.128.0.0/9, icmp, rdp
# at 65534) — so only IAP SSH, AMQPS from the Seoul subnet and, by webhook mode, the relay port 8791 from the Seoul
# subnet (cloudrun: Direct VPC egress takes its addresses from that subnet) or HTTPS 443 (domain) reach them.
FW_DENY_OK=1
ensure_fw() {  # name action rules sources tags priority
  local pri
  if pri="$(gcloud compute firewall-rules describe "$1" "${G[@]}" --format='value(priority)' 2>/dev/null)"; then
    echo "   방화벽 $1 있음(그대로 둠, 우선순위 $pri)"
    if [ "$2" = allow ] && [ "${pri:-1000}" -ge 900 ]; then
      FW_DENY_OK=0
      echo "!! $1 의 우선순위가 $pri 라 차단 규칙 g9-deny-ingress(900)에 가립니다. 아래 명령으로 800 으로 바꾼 뒤 다시 실행하세요:"
      echo "   gcloud compute firewall-rules update $1 --priority 800"
    fi
    return 0
  fi
  gcloud compute firewall-rules create "$1" "${G[@]}" --network default --direction INGRESS --action "${2^^}" \
    --rules "$3" --source-ranges "$4" --target-tags "$5" --priority "$6" >/dev/null
  echo "   방화벽 $1 만듦 ($2 $3 ← $4 → $5, 우선순위 $6)"
}
ensure_fw g9-allow-iap-ssh allow tcp:22 35.235.240.0/20 g9-crm,g9-mq 800      # SSH 는 IAP 터널로만
ensure_fw g9-allow-amqps allow tcp:5671 "$SUBNET_RANGE" g9-mq 800             # MQ 는 서울 서브넷 안에서 TLS 로만
[ "$WEBHOOK_MODE" != domain ] || ensure_fw g9-allow-https allow tcp:443 0.0.0.0/0 g9-crm-web 800   # 웹훅(도메인 방식)
[ "$WEBHOOK_MODE" != cloudrun ] || ensure_fw g9-allow-wa-relay allow "tcp:$RELAY_PORT" "$SUBNET_RANGE" g9-crm 800   # 웹훅(Cloud Run 전달)
if [ -n "$AAA_VM" ]; then
  # X5: CRM VM (tag g9-crm) → AAA VM (tag g9-aaa) on the X5 port only, inside the VPC; created once, never changed
  if pri="$(gcloud compute firewall-rules describe g9-allow-x5 "${G[@]}" --format='value(priority)' 2>/dev/null)"; then
    echo "   방화벽 g9-allow-x5 있음(그대로 둠, 우선순위 $pri — 포트가 바뀌었으면 cloud/README.md 'X5 출품 조회' 참고)"
  else
    gcloud compute firewall-rules create g9-allow-x5 "${G[@]}" --network default --direction INGRESS --action ALLOW \
      --rules "tcp:$X5_PORT" --source-tags g9-crm --target-tags g9-aaa --priority 800 >/dev/null
    echo "   방화벽 g9-allow-x5 만듦 (allow tcp:$X5_PORT ← 태그 g9-crm → 태그 g9-aaa, 우선순위 800)"
  fi
fi
if [ "$FW_DENY_OK" = 1 ]; then
  ensure_fw g9-deny-ingress deny all 0.0.0.0/0 g9-crm,g9-mq 900               # 그 밖은 모두 막음(default-allow-* 보다 앞)
else
  echo "!! 차단 규칙 g9-deny-ingress 를 만들지 않았습니다 — 위 규칙의 우선순위를 고친 뒤 다시 실행하세요"
  [ "$WEBHOOK_MODE" != domain ] || die "웹훅을 열기 전에 차단 규칙이 있어야 합니다(외부 IP 에 SSH 가 열림)"
fi

say "가상 머신 (Debian 12 · 외부 IP 없음 · 전용 서비스 계정)"
ensure_vm() {  # name machine disk tag sa metadata
  if gcloud compute instances describe "$1" "${GZ[@]}" >/dev/null 2>&1; then
    echo "   $1 있음"
    [ -z "$6" ] || gcloud compute instances add-metadata "$1" "${GZ[@]}" --metadata "$6" >/dev/null
    return 0
  fi
  local md=(); [ -z "$6" ] || md=(--metadata "$6")
  gcloud compute instances create "$1" "${GZ[@]}" --machine-type "$2" \
    --image-family debian-12 --image-project debian-cloud --boot-disk-size "$3" --boot-disk-type pd-balanced \
    --subnet "$SUBNET" --no-address --tags "$4" \
    --service-account "$5" --scopes https://www.googleapis.com/auth/cloud-platform \
    "${md[@]}" --shielded-secure-boot --shielded-vtpm --shielded-integrity-monitoring >/dev/null
  echo "   $1 만듦"
}
# metadata values go through gcloud's alternate delimiter (^|^) so commas and spaces are kept as they are.
# g9-crm-public-url: the origin Meta and the connect page use — for cloudrun the run.app URL, set again after the deploy.
case "$WEBHOOK_MODE" in
  cloudrun) META_MODE=cloudrun; PUBLIC_URL="$RELAY_URL_NOW" ;;
  domain) META_MODE=domain; PUBLIC_URL="https://$WEBHOOK_HOST" ;;
  *) META_MODE=""; PUBLIC_URL="" ;;
esac
ensure_vm "$MQ_VM" "$MQ_MACHINE" 10GB g9-mq "$MQ_SA" ""
ensure_vm "$CRM_VM" "$CRM_MACHINE" 20GB g9-crm "$CRM_SA" "^|^g9-crm-bucket=$BUCKET|g9-crm-approvers=$APPROVERS|g9-crm-webhook-host=$WEBHOOK_HOST|g9-crm-webhook-mode=$META_MODE|g9-crm-public-url=$PUBLIC_URL|g9-crm-aaa-norm-bucket=$AAA_NORM_BUCKET|g9-crm-x5-url=$X5_URL|g9-crm-web=$META_WEB|g9-crm-web-project=$PROJECT$SITE_MD"
if [ -n "$AAA_VM" ]; then
  say "AUTO AUCTION ANALYSIS 가상 머신에 바꾸는 것 하나: 네트워크 태그 g9-aaa ($AAA_VM)"
  case " $AAA_TAGS " in
    *" g9-aaa "*|*";g9-aaa;"*|*" g9-aaa;"*|*";g9-aaa "*) echo "   이미 있음 — 바꾸지 않음" ;;
    *) gcloud compute instances add-tags "$AAA_VM" --project "$PROJECT" --zone "$AAA_ZONE" --tags g9-aaa >/dev/null
       echo "   태그 g9-aaa 를 더했습니다(재시작 없음 · 다른 태그 · 설정은 그대로). 되돌리기: gcloud compute instances remove-tags $AAA_VM --zone $AAA_ZONE --tags g9-aaa" ;;
  esac
fi

# Cloud Run request and container logs carry each request URL: the handshake query holds the verify token and
# /connect/<link> the one-time link. An exclusion on the _Default sink keeps them out of Cloud Logging (the platform's
# own system log - start-up failures - stays). Not fatal: the command to do it by hand is printed.
relay_logs_off() {
  local name=g9-crm-wa-relay-logs filter n
  filter="resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"$RELAY_SVC\" AND (log_id(\"run.googleapis.com/requests\") OR log_id(\"run.googleapis.com/stdout\") OR log_id(\"run.googleapis.com/stderr\"))"
  n="$(gcloud logging sinks describe _Default "${G[@]}" --format=json 2>/dev/null | jq -r --arg n "$name" '[.exclusions[]? | select(.name == $n)] | length' 2>/dev/null || true)"
  if [ "$n" = 1 ]; then echo "   로그 제외 $name 있음(그대로 둠)"; return 0; fi
  if [ "$n" = 0 ] && gcloud logging sinks update _Default "${G[@]}" --add-exclusion="name=$name,filter=$filter" >/dev/null 2>&1; then
    echo "   로그 제외 $name 만듦 — $RELAY_SVC 의 요청 · 출력 로그를 남기지 않음(주소에 확인 토큰 · 1회용 링크)"
  else
    echo "!! 로그 제외를 만들지 못했습니다 — Cloud Logging 에 전달 서비스의 요청 주소가 남을 수 있습니다. 직접:"
    echo "   gcloud logging sinks update _Default --add-exclusion='name=$name,filter=$filter'"
  fi
}

if [ "$WEBHOOK_MODE" = cloudrun ]; then
  say "WhatsApp 웹훅 전달 (Cloud Run $RELAY_SVC → $CRM_VM 내부 IP:$RELAY_PORT · 요청을 바꾸지 않음 · VM 외부 IP 없음)"
  CRM_IP="$(gcloud compute instances describe "$CRM_VM" "${GZ[@]}" --format='value(networkInterfaces[0].networkIP)')"
  # private-ranges-only egress sends RFC 1918 destinations into the VPC (everything else would go to the internet)
  [[ "$CRM_IP" =~ ^(10\.[0-9]{1,3}|172\.(1[6-9]|2[0-9]|3[01])|192\.168)\.[0-9]{1,3}\.[0-9]{1,3}$ ]] || die "$CRM_VM 의 내부 IP 를 알 수 없습니다: ${CRM_IP:-없음}"
  echo "   $CRM_VM 내부 IP $CRM_IP · 이미지 $RELAY_IMAGE"
  # gen2 (Direct VPC egress) needs at least 512 MiB; min 0 instances: no cost while idle
  if ! gcloud run deploy "$RELAY_SVC" --project "$PROJECT" --region "$REGION" --image "$RELAY_IMAGE" \
       --command caddy --args "reverse-proxy,--from,:8080,--to,http://$CRM_IP:$RELAY_PORT" --port 8080 \
       --allow-unauthenticated --ingress all --network default --subnet "$SUBNET" --vpc-egress private-ranges-only \
       --service-account "$RELAY_SA" --execution-environment gen2 --cpu 1 --memory 512Mi --concurrency 40 \
       --min-instances 0 --max-instances 3 --timeout 120 --quiet 2>&1 | tee "$TMPD/relay-deploy.log"; then
    echo "!! Cloud Run 배포 실패 — 흔한 원인:"
    HINT=""
    if grep -qiE 'allUsers|allowedPolicyMemberDomains|organization policy|constraints/' "$TMPD/relay-deploy.log"; then
      HINT=1; echo "   조직 정책이 공개 호출(allUsers)을 막습니다 → 도메인 방식(W1): WEBHOOK_HOST=<도메인> 을 붙여 다시 실행"
    fi
    if grep -qiE 'toomanyrequests|rate.?limit|pull|manifest|image.*not found' "$TMPD/relay-deploy.log"; then
      HINT=1; echo "   Docker Hub 에서 이미지를 받지 못했습니다(내려받기 한도 등) → RELAY_IMAGE=<Artifact Registry 등의 caddy 이미지> 를 붙여 다시 실행"
    fi
    if [ -z "$HINT" ]; then
      echo "   조직 정책이 공개 호출(allUsers)을 막음 → WEBHOOK_HOST=<도메인>(W1)"
      echo "   Docker Hub 내려받기 한도 → RELAY_IMAGE=<다른 저장소의 caddy 이미지>"
    fi
    # the service that already runs keeps serving: go on with it rather than stop the whole upgrade
    if [ -n "$RELAY_FOUND" ] && [ -n "$RELAY_URL_NOW" ]; then
      echo "!! 전달 서비스를 다시 배포하지 못했습니다 — 지금 돌고 있는 판($RELAY_URL_NOW)을 그대로 두고 설치를 계속합니다."
      echo "   $CRM_VM 의 내부 IP 가 바뀌었다면($CRM_IP) 원인을 고친 뒤 이 명령을 다시 실행하세요."
    else
      die "WhatsApp 웹훅 전달 서비스를 배포하지 못했습니다 — 위 메시지를 확인하세요(웹훅 없이 쓰려면 WEBHOOK_MODE=off)"
    fi
  fi
  PUBLIC_URL="$(gcloud run services describe "$RELAY_SVC" "${GR[@]}" --format='value(status.url)')"
  [[ "$PUBLIC_URL" =~ ^https://[a-z0-9.-]+\.run\.app$ ]] || die "Cloud Run 주소가 이상합니다: ${PUBLIC_URL:-없음}"
  # an organisation policy can drop the allUsers binding with only a warning: Meta would then get Google's 403
  INV="$(gcloud run services get-iam-policy "$RELAY_SVC" "${GR[@]}" --format=json 2>/dev/null | jq -r '[.bindings[]? | select(.role == "roles/run.invoker") | .members[]?] | index("allUsers") // empty' 2>/dev/null || true)"
  [ -n "$INV" ] || die "Cloud Run 공개 호출(allUsers → roles/run.invoker)이 없습니다 — 조직 정책이 막는 것으로 보입니다. 도메인 방식(W1): WEBHOOK_HOST=<도메인> 을 붙여 다시 실행"
  gcloud compute instances add-metadata "$CRM_VM" "${GZ[@]}" --metadata "^|^g9-crm-webhook-mode=cloudrun|g9-crm-public-url=$PUBLIC_URL" >/dev/null
  echo "   공개 주소 $PUBLIC_URL (Google 관리 인증서)"
  relay_logs_off
elif [ -n "$RELAY_FOUND" ]; then
  say "Cloud Run 전달 서비스 지움 ($RELAY_SVC — 웹훅 방식이 $WEBHOOK_MODE 로 바뀜)"
  if gcloud run services delete "$RELAY_SVC" "${GR[@]}" --quiet >/dev/null 2>&1; then echo "   지웠습니다(서비스 계정 · 방화벽 규칙 · 로그 제외는 남음 — 해가 없음)"
  else echo "!! 지우지 못했습니다 — 콘솔 Cloud Run 에서 $RELAY_SVC 를 확인하세요"; fi
fi
if [ "$WEBHOOK_MODE" != domain ]; then
  # an external IP left from the domain mode (W1) is no longer used: say how to take it off (never removed here)
  OLD_NAT="$(gcloud compute instances describe "$CRM_VM" "${GZ[@]}" --format='value(networkInterfaces[0].accessConfigs[0].natIP)' 2>/dev/null || true)"
  if [ -n "$OLD_NAT" ]; then
    echo "!! $CRM_VM 에 도메인 방식(W1)의 외부 IP $OLD_NAT 가 남아 있습니다(쓰지 않음). 빼려면:"
    echo "   gcloud compute instances delete-access-config $CRM_VM --zone $ZONE --access-config-name external-nat"
    echo "   gcloud compute instances remove-tags $CRM_VM --zone $ZONE --tags g9-crm-web   (고정 IP 반납: gcloud compute addresses delete g9-crm-ip --region $REGION)"
  fi
fi

WEB_IP=""
if [ "$WEBHOOK_MODE" = domain ]; then
  say "WhatsApp 웹훅 공개 (고정 IP · HTTPS 443 · /webhooks/whatsapp · /connect/ · /privacy 만)"
  gcloud compute addresses describe g9-crm-ip "${GR[@]}" >/dev/null 2>&1 || gcloud compute addresses create g9-crm-ip "${GR[@]}" >/dev/null
  WEB_IP="$(gcloud compute addresses describe g9-crm-ip "${GR[@]}" --format='value(address)')"
  CUR_IP="$(gcloud compute instances describe "$CRM_VM" "${GZ[@]}" --format='value(networkInterfaces[0].accessConfigs[0].natIP)')"
  if [ -z "$CUR_IP" ]; then
    gcloud compute instances add-access-config "$CRM_VM" "${GZ[@]}" --access-config-name external-nat --address "$WEB_IP" >/dev/null
  elif [ "$CUR_IP" != "$WEB_IP" ]; then
    die "$CRM_VM 에 다른 외부 IP($CUR_IP)가 붙어 있습니다 — 콘솔에서 확인하세요"
  fi
  gcloud compute instances add-tags "$CRM_VM" "${GZ[@]}" --tags g9-crm-web >/dev/null
fi

SSH_MQ=(gcloud compute ssh "$MQ_VM" "${GZ[@]}" --tunnel-through-iap --quiet --command)
SSH_CRM=(gcloud compute ssh "$CRM_VM" "${GZ[@]}" --tunnel-through-iap --quiet --command)
wait_ssh() {  # vm
  local i
  for i in $(seq 1 30); do
    gcloud compute ssh "$1" "${GZ[@]}" --tunnel-through-iap --quiet --command true >/dev/null 2>&1 && return 0
    sleep 10
  done
  die "$1 에 접속하지 못했습니다(IAP SSH). 방화벽 g9-allow-iap-ssh 와 가상 머신 상태를 확인하세요."
}
# copy a kit tarball, run the setup script in a transient systemd unit (survives a closed Cloud Shell), follow its journal
run_setup() {  # vm unit tarball dir script marker
  local vm="$1" unit="$2" tgz="$3" dir="$4" script="$5" marker="$6"
  gcloud compute scp "$tgz" "$vm:g9-kit-$unit.tgz" "${GZ[@]}" --tunnel-through-iap --quiet
  gcloud compute ssh "$vm" "${GZ[@]}" --tunnel-through-iap --quiet --command "set -e
    if systemctl is-active --quiet $unit; then echo '   이전 설치가 아직 진행 중 — 이어서 봅니다'; exit 0; fi
    sudo systemctl reset-failed $unit >/dev/null 2>&1 || true
    sudo install -d -m 700 /var/lib/g9-kit && sudo rm -rf /var/lib/g9-kit/$dir $marker && sudo mkdir -m 700 /var/lib/g9-kit/$dir
    sudo tar xzf ~/g9-kit-$unit.tgz -C /var/lib/g9-kit/$dir --no-same-owner && rm -f ~/g9-kit-$unit.tgz
    echo @\$(date +%s) | sudo tee /var/lib/g9-kit/$unit.since >/dev/null
    sudo systemd-run --quiet --unit $unit --collect -p TimeoutStartSec=3600 bash /var/lib/g9-kit/$dir/g9-crm-kit/cloud/$script"
  # only this run's lines (journalctl -u matches every earlier run of the unit name too, e.g. a failed one's '!!' line)
  gcloud compute ssh "$vm" "${GZ[@]}" --tunnel-through-iap --quiet --command \
    "sudo bash -c 'S=\$(cat /var/lib/g9-kit/$unit.since 2>/dev/null || echo -1h); journalctl -u $unit --since \"\$S\" -n all -f -o cat --no-pager & J=\$!; sleep 3; while systemctl is-active --quiet $unit; do sleep 5; done; sleep 2; kill \$J 2>/dev/null; true'" || true
  if ! gcloud compute ssh "$vm" "${GZ[@]}" --tunnel-through-iap --quiet --command "test -f $marker"; then
    echo "!! $vm 설치가 끝나지 않았거나 실패했습니다. 로그:"
    echo "   gcloud compute ssh $vm --zone $ZONE --tunnel-through-iap --command 'sudo journalctl -u $unit -n 80 -o cat'"
    echo "   이 명령을 다시 실행하면 이어서 설치합니다."
    exit 1
  fi
}

KB="$(basename "$KIT")"
tar czf "$TMPD/mq.tgz" -C "$(dirname "$KIT")" --transform "s,^$KB,g9-crm-kit," "$KB/cloud"
tar czf "$TMPD/crm.tgz" -C "$(dirname "$KIT")" --transform "s,^$KB,g9-crm-kit," "$KB"

say "MQ 설치 (RabbitMQ · TLS 5671 — 3~5분)"
wait_ssh "$MQ_VM"
run_setup "$MQ_VM" g9-mq-setup "$TMPD/mq.tgz" mq setup_mq_vm.sh /srv/g9-mq/.setup_ok

say "CRM 설치 (PostgreSQL 16 · Node.js 22 · CRM — 5~10분)"
wait_ssh "$CRM_VM"
run_setup "$CRM_VM" g9-crm-setup "$TMPD/crm.tgz" crm setup_crm_vm.sh /srv/g9-crm/.setup_ok

say "MQ 접속 정보 → CRM (화면·파일에 남기지 않고 가상 머신끼리 바로)"
# stdout of the export goes straight into the import's stdin; nothing is echoed or written in Cloud Shell
if "${SSH_MQ[@]}" 'sudo g9mq cred export crm' 2>/dev/null | "${SSH_CRM[@]}" 'sudo g9crm cred import-mq' >/dev/null; then
  echo "   옮김 (CA 인증서 /etc/g9-crm/mq-ca.pem · 접속 정보 /srv/g9-crm/.creds/mq.env)"
else
  echo "!! MQ 접속 정보를 옮기지 못했습니다 — 이 명령을 다시 실행하세요"
fi

say "MQ /studio (웹 시안 — 계약 g9-studio/1)"
echo "   CRM(crm) 접속 정보에는 /studio 가 함께 들어갔습니다. 수집기(aaa) · STUDIO VM(studio) 접속 정보는 각 VM 의 가져오기 명령이"
echo "   생긴 뒤 Cloud Shell 에서 한 줄씩 넘기세요(값은 화면 · 파일에 남지 않음 — cloud/README.md 웹 시안 장):"
echo "   gcloud compute ssh $MQ_VM --zone $ZONE --tunnel-through-iap --quiet --command 'sudo g9mq cred export aaa' 2>/dev/null | gcloud compute ssh ${AAA_VM:-g9-collector} --zone $AAA_ZONE --quiet --command 'sudo g9 cred import-mq'"
echo "   gcloud compute ssh $MQ_VM --zone $ZONE --tunnel-through-iap --quiet --command 'sudo g9mq cred export studio' 2>/dev/null | gcloud compute ssh g9-studio --zone $ZONE --tunnel-through-iap --quiet --command 'sudo g9studio cred import-mq'"
echo "   (STUDIO 키트의 bootstrap_studio.sh 를 Cloud Shell 에서 실행했다면 studio 접속 정보는 이미 옮겨졌습니다)"

WEB_URL="" WEB_RESULT=""
if [ "$WEB_MODE" = firebase ]; then
  say "전용 주소 (Firebase Hosting + Google 로그인 — 서비스 계정 · 방화벽 · Cloud Run 중계 · 사이트 · 화면 배포 · 확인)"
  if WEB_SITE="$WEB_SITE" bash "$KIT/cloud/web_firebase.sh" --project "$PROJECT" --zone "$ZONE" --vm "$CRM_VM" 2>&1 | tee "$TMPD/web.log"; then :; else
    echo "!! 전용 주소를 다 만들지 못했습니다(위) — 원인을 고친 뒤 이 명령을 다시 실행하거나 bash g9-crm-kit/cloud/web_firebase.sh 만 실행하세요"
  fi
  WEB_URL="$(sed -n 's/^WEB_URL=//p' "$TMPD/web.log" | tail -n 1)"; WEB_RESULT="$(sed -n 's/^WEB_RESULT=//p' "$TMPD/web.log" | tail -n 1)"
  # the asked site name was taken (another project's): the VM's settings (written at setup, before) get the one used
  WEB_SITE_NOW="$(sed -n 's/^WEB_SITE=//p' "$TMPD/web.log" | tail -n 1)"
  if [[ "$WEB_SITE_NOW" =~ ^[a-z0-9][a-z0-9-]{4,61}[a-z0-9]$ ]] && [ "$WEB_SITE_NOW" != "$WEB_SITE" ]; then
    echo "   사이트 이름 $WEB_SITE 은 다른 프로젝트가 써서 $WEB_SITE_NOW 로 — $CRM_VM 설정(CRM_WEB_SITE)도 바꿈"
    "${SSH_CRM[@]}" "sudo sed -i 's/^CRM_WEB_SITE=.*/CRM_WEB_SITE=$WEB_SITE_NOW/' /etc/g9-crm/crm.env" \
      || echo "!! $CRM_VM 의 CRM_WEB_SITE 를 바꾸지 못했습니다 — 다음 bootstrap 이 맞춥니다(sudo g9crm web 의 인터넷 쪽 확인만 다른 주소)"
    WEB_SITE="$WEB_SITE_NOW"
  fi
elif [ "$WEB_OLD" = firebase ]; then
  say "전용 주소 끔 ($CRM_VM 웹 API 닫음 — 자원은 남김)"
  echo "   화면 주소는 남아 있지만 자료는 오지 않습니다(중계가 VM 에 닿지 않음). 자원까지 지우려면(Cloud Shell):"
  echo "   gcloud run services delete g9-crm-api --region $REGION   ·   gcloud compute firewall-rules delete g9-crm-allow-web-run"
  echo "   Hosting 사이트는 Firebase 콘솔 › Hosting › $WEB_SITE › 사이트 사용 중지(다시 켤 때는 WEB_MODE=firebase 로 bootstrap)"
fi

V_CRM="$("${SSH_CRM[@]}" 'cat /srv/g9-crm/.kit_version 2>/dev/null; sudo g9crm version 2>/dev/null' 2>/dev/null | tr '\n' ' ' || true)"
V_MQ="$("${SSH_MQ[@]}" 'cat /srv/g9-mq/.kit_version 2>/dev/null' 2>/dev/null | tr -d '\n' || true)"
case "$V_CRM" in "$KITVER "*"crm $KITVER"*) OK_CRM=crm-ok ;; *) OK_CRM="crm-버전다름($V_CRM)" ;; esac
[ "$V_MQ" = "$KITVER" ] && OK_MQ=mq-ok || OK_MQ="mq-버전다름($V_MQ)"
say "완료 — v$KITVER $OK_CRM $OK_MQ"
[ "$OK_CRM" = crm-ok ] && [ "$OK_MQ" = mq-ok ] || echo "!! 설치된 버전이 키트와 다릅니다. 로그: gcloud compute ssh $CRM_VM --zone $ZONE --tunnel-through-iap --command 'sudo journalctl -u g9-crm-setup -n 80 -o cat'"
echo "버킷 이름: $BUCKET   (Apps Script 화면 Code.gs 의 BUCKET 에 넣을 값 — cloud/README.md 'Apps Script 배포')"
if [ "$WEB_MODE" = firebase ]; then
  W="${WEB_URL:-https://$WEB_SITE.web.app}"
  case "$WEB_RESULT" in
    ok) echo "전용 주소: $W — 확인 정상(화면 · Google 로그인 설정 · /api/v1/me 401 · 돌아오는 주소 등록)" ;;
    redirect-uri-needed) echo "!! 전용 주소: $W — Google 로그인 돌아오는 주소가 아직 등록되지 않았습니다(위 안내 — 콘솔에서 한 번)" ;;
    check-failed) echo "!! 전용 주소: $W — 확인에 실패한 항목이 있습니다(위) · 다시 확인: bash g9-crm-kit/cloud/web_firebase.sh --check" ;;
    *) echo "!! 전용 주소: $W — 다 만들지 못했습니다(위) · 원인을 고친 뒤 이 명령을 다시 실행하거나 bash g9-crm-kit/cloud/web_firebase.sh 만 실행" ;;
  esac
  echo "  운영자 할 일: ① (돌아오는 주소가 등록 안 됨이면) OAuth 클라이언트 「Web client (auto created by Google Service)」 › 승인된 리디렉션 URI 에"
  echo "                 ${W}/__/auth/handler 추가 → 저장(반영 5분~몇 시간)"
  echo "               ② 휴대폰 · PC 브라우저에서 $W → 「Google 계정으로 로그인」(승인자: $APPROVERS) → 홈 화면에 추가"
  echo "               ③ 직원이 생기면 CRM VM 에서 sudo g9crm web user add <Google 이메일> staff (보기만: viewer) · 끄기 sudo g9crm web user off <이메일>"
  echo "  Apps Script 화면은 그대로 씁니다(병행). 확인: CRM VM 에서 sudo g9crm web"
else
  echo "전용 주소(Google 로그인): 끔 — 켜려면 WEB_MODE=firebase 를 붙여 다시 실행(https://g9-crm.web.app)"
fi
echo "ERP 원장 폴더 공유 대상(뷰어): $DRIVE_SA"
echo "  ERP 마감 원장(재고관리대장_원장_마감_YYYYMMDD.json)이 있는 Google Drive 폴더를 위 주소에 '뷰어'로 공유 → CRM 가상 머신에서 sudo g9crm erp drive <폴더 URL>"
echo "Telegram 회사 계정(선택 — 연락처를 바이어와 잇기 · 승인한 메시지 발송): CRM 가상 머신에서 sudo g9crm cred set tg-user → sudo g9crm tg send on"
if [ -n "$AAA_NORM_BUCKET" ]; then echo "문의·검색: AAA 시험 대역 — gs://$AAA_NORM_BUCKET/norm/ 의 최근 날짜로 검색(문장 임베딩 아님 · 발송 없음)"
else echo "문의·검색: AAA 연결 전 — 문의 해석과 보낼 X2 요청만. 시험 대역을 켜려면 AAA_NORM_BUCKET=g9-g9auto-data 를 붙여 다시 실행"; fi
if [ -n "$AAA_VM" ]; then echo "X5 출품 조회: $X5_URL — AAA 쪽 X5 서비스(docs/AAA_X5_HTTP.md)가 생긴 뒤 CRM VM 에서 sudo g9crm x5-check"
else echo "X5 출품 조회: 끔 — 켜려면 AAA_VM=g9-collector 를 붙여 다시 실행"; fi
echo "AAA 검색(MQ): AAA 탐색 worker(docs/AAA_MQ_WORKER.md)가 생긴 뒤 CRM VM 에서 sudo g9crm mq-check — 그 전에는 위의 시험 대역(또는 연결 전)으로 답함"
echo "STUDIO 사진 페이지(웹 시안 — MQ /studio): 화면 발송 승인 카드의 [사진 페이지 요청] · 관리 화면 '웹 시안'에서 요청, 승인은 전용 주소 [사진 페이지 승인](CRM VM 에 STUDIO 승인키 한 번 등록 — sudo g9crm cred set studio-key) 또는 관리 화면 '웹 시안'에서 승인키로 — 확인: CRM VM 에서 sudo g9crm status 의 [STUDIO] 줄 · sudo g9crm studio-sync"
echo "   고객 사진 페이지 요청([사진 페이지 요청]의 [요청])은 꺼진 채입니다 — STUDIO 0.3.0 · 웹 설치 키트 0.1.10 · 수집기 v7.12.18 이 설치되기 전에는 공개 홍보 사이트를 덮어쓰고 자동 게시. 설치 뒤 CRM VM 에서 sudo g9crm studio pages on — 고객 전용 주소 · 승인 때 번호판 · VIN 라벨 확인 · 거래 종료 + 15일 뒤 삭제(sudo g9crm studio pages keep <일수>) (사진 정보 · 썸네일은 꺼져 있어도 됨)"
echo "정형 문구(키트 0.12.0): v1 초안(ko · en)이 승인 대기로 들어갑니다 — CRM VM 에서 sudo g9crm templates 로 읽고 sudo g9crm templates approve all (승인하는 사람 이름을 물음 — 승인한 것만 화면의 [정형 문구]에 나옴)"
echo "관리 화면(VM 안에서만 열림 — gcloud 가 깔린 PC 에서):"
echo "  gcloud compute ssh $CRM_VM --zone $ZONE --tunnel-through-iap -- -L 8765:127.0.0.1:8765"
echo "  → 그 PC 의 브라우저 http://localhost:8765  (Cloud Shell '웹 미리보기'로는 열리지 않음 — 관리 화면이 다른 주소 이름을 거절)"
CRED="$("${SSH_CRM[@]}" 'sudo g9crm cred status' 2>/dev/null || true)"
has_cred() { printf '%s\n' "$CRED" | awk -v k="$1" '$1 == k && $2 == "있음" {f = 1} END {exit !f}'; }
# the web platform's functions address and CRM_WEBHOOK_SECRET (web.env): optional - the STUDIO page approval on the admin
# screen (crmApproveDraft) and the web posts hand-off need it; never counted as missing below
if [ -n "$CRED" ] && ! has_cred web; then
  echo "웹 함수 연결(선택 — STUDIO 사진 페이지 승인 · 웹 게시 인계): CRM VM 에서 sudo g9crm cred set web (함수 주소 · CRM_WEBHOOK_SECRET — 화면에 안 보임 · 웹 게시 인계는 쓸 때만 그 뒤 sudo g9crm web-posts on)"
fi
if [ "$WEBHOOK_MODE" = off ]; then
  echo "WhatsApp 웹훅: 꺼짐 — 켜려면 WEBHOOK_MODE=cloudrun 을 붙여 다시 실행(도메인이 있으면 WEBHOOK_HOST=<도메인>)"
  # the route is gone with caddy: a webhook still registered with Telegram only fails (undelivered updates are dropped
  # after 24 hours) — deleteWebhook needs only the token, not the public address
  if has_cred tg-token; then echo "Telegram 웹훅: 꺼짐 — 봇에 웹훅을 등록했었다면 CRM 가상 머신에서 sudo g9crm tg webhook off"
  else echo "Telegram 웹훅: 꺼짐 — WhatsApp 과 같은 공개 주소를 씀(WEBHOOK_MODE=cloudrun)"; fi
else
  echo "WhatsApp 웹훅: $WEBHOOK_LABEL"
  if [ "$WEBHOOK_MODE" = domain ]; then
    echo "  DNS A 레코드: $WEBHOOK_HOST -> $WEB_IP  ('DNS only' — 퍼진 뒤 VM 에서 sudo systemctl restart caddy)"
  elif command -v curl >/dev/null; then
    # end-to-end: run.app → Direct VPC egress → firewall → VM caddy (/privacy: 404 until `sudo g9crm privacy`, then 200)
    CODE="$(curl -s -o /dev/null -w '%{http_code}' --max-time 30 "$PUBLIC_URL/privacy" 2>/dev/null || true)"
    case "$CODE" in
      200|404) echo "  전달 확인: $PUBLIC_URL → $CRM_VM caddy 응답함 (/privacy $CODE)" ;;
      403) echo "!! $PUBLIC_URL 이 403 — 공개 호출이 막혀 있습니다(조직 정책?). 도메인 방식(W1): WEBHOOK_HOST=<도메인>" ;;
      502|503|504) echo "!! $PUBLIC_URL 이 $CODE — Cloud Run 이 $CRM_VM:$RELAY_PORT 에 닿지 못합니다(방화벽 g9-allow-wa-relay · VM 의 caddy: sudo g9crm log caddy)" ;;
      *) echo "!! $PUBLIC_URL/privacy 확인 실패(${CODE:-응답 없음}) — 잠시 뒤 브라우저로 열어 보세요(404 가 정상)" ;;
    esac
  fi
  echo "  Meta 콜백 URL:           $PUBLIC_URL/webhooks/whatsapp  (확인 토큰 = sudo g9crm cred set wa-hook 에 넣은 값)"
  echo "  개인정보처리방침 URL:    $PUBLIC_URL/privacy  (sudo g9crm privacy 뒤에 열림 — 그 전에는 404)"
  echo "  앱 도메인:               ${PUBLIC_URL#https://}   (JavaScript SDK 허용 도메인: $PUBLIC_URL · 유효한 OAuth 리디렉션 URI: $PUBLIC_URL/)"
  echo "  먼저 Meta 개발자 앱(https://developers.facebook.com/apps): 유형 Business · WhatsApp 사용 사례 · 비즈니스 포트폴리오 연결"
  echo "    → Facebook 로그인(비즈니스) › 설정: 클라이언트 OAuth 로그인 · 웹 OAuth 로그인 · HTTPS 적용 · JavaScript SDK로 로그인 '예',"
  echo "      유효한 OAuth 리디렉션 URI $PUBLIC_URL/ · JavaScript SDK 허용 도메인 $PUBLIC_URL (둘 다 있어야 연결 결과가 옴)"
  echo "    → 구성 만들기: WhatsApp Embedded Signup (whatsapp_business_management · whatsapp_business_messaging ·"
  echo "      business_management) → 앱 ID · 앱 시크릿 · 설정 ID 를 얻음. Facebook 로그인 예시 코드는 만들 필요 없음(연결 페이지가 함)"
  echo "  다음 순서 — CRM 가상 머신에서 (gcloud compute ssh $CRM_VM --zone $ZONE --tunnel-through-iap):"
  echo "    1. sudo g9crm cred set wa-hook          앱 시크릿 · 확인 토큰 → 수신기 '확인 전용'$(has_cred wa-hook && echo ' — 등록됨' || true)"
  echo "    2. sudo g9crm wa app <앱 ID> <설정 ID>   Meta 개발자 앱의 공개 값(앱 ID · Embedded Signup 설정 ID)"
  echo "    3. sudo g9crm privacy                   회사 이름 · 연락 이메일 → $PUBLIC_URL/privacy"
  echo "    4. Meta 앱 › WhatsApp › 구성: 콜백 URL · 확인 토큰 → Verify and save → 필드 구독 messages · smb_message_echoes ·"
  echo "       history · smb_app_state_sync · account_update · user_id_update"
  echo "    5. sudo g9crm wa connect                1회용 연결 주소 → PC 브라우저에서 Business 앱 연결 (이때부터 24시간)$(has_cred wa-ids && echo ' — 연결됨' || true)"
  echo "    6. 다른 휴대폰에서 G9 번호로 시험 메시지 → sudo g9crm wa status"
  echo "    7. sudo g9crm wa sync                   연락처 → 이력 (24시간 안에 한 번)"
  # Telegram (kit 0.9.0, receive only): the same public address — the relay passes every path on, so nothing to redeploy
  # for it. The credential files prove only that the token and the secret are there, not that the webhook is registered
  # at this address: the VM setup registers it again when the address changed; `sudo g9crm status` shows the truth.
  if [ "$WEBHOOK_MODE" = cloudrun ]; then TG_VIA="같은 중계 — 재배포 없음"; else TG_VIA="같은 도메인"; fi
  echo "Telegram 웹훅: $PUBLIC_URL/webhooks/telegram ($TG_VIA)"
  echo "  Telegram 순서(WhatsApp 과 따로 — 받기만, 회사 Telegram 계정의 1:1 대화):"
  echo "    ① 봇 준비: 경매 분석 알림 봇이 아닌 봇(없으면 @BotFather /newbot) → @BotFather › Bot Settings › Business Mode 켜기"
  echo "    ② sudo g9crm cred set telegram          봇 토큰(화면에 안 보임) → 그 봇 확인 · yes → 웹훅 비밀 값 · 웹훅 등록까지$(has_cred tg-token && has_cred tg-hook && echo ' — 토큰 · 비밀 값 있음' || true)"
  # kit 0.12.11: the chat scope - 'only selected chats' is an include list that silently leaves buyer chats out
  echo "    ③ 회사 Telegram 계정 앱 › 설정 › Telegram Business › 챗봇 → @봇 연결"
  echo "       대화 범위: '모든 1:1 대화'(제외 목록) — 개인 대화만 '제외'에 추가. '선택한 대화만'은 쓰지 않음. 권한: 모두 끔(잠겨 켜진 항목은 그대로)."
  echo "    ④ sudo g9crm tg status → sudo g9crm tg allow <사용자 ID>   연결한 회사 계정 허용(그때부터 기록)"
  echo "    ⑤ 다른 계정에서 시험 메시지 → CRM 화면 확인"
  echo "  공개 주소가 바뀌면 설치가 웹훅을 다시 등록합니다 — 확인: sudo g9crm status 의 [Telegram 연결]"
fi
# WhatsApp / Telegram credentials come later (steps above, the company account's session too), the web functions'
# (web.env) only when the web platform is used (the line above) and the STUDIO 승인키 (studio-key.env, kit 0.12.11) only for
# the dedicated address's [사진 페이지 승인]; the two webhook roles' URL files come with the install
MISSING="$(printf '%s\n' "$CRED" | awk '$2 == "없음" && $1 !~ /^((wa|tg)-(hook|ids|token)|tg-user|kakao-hook|web|studio-key)$/ {print $1}' | tr '\n' ' ')"
if [ -z "$CRED" ]; then echo "자격 증명: 확인하지 못했습니다 — CRM 가상 머신에서 sudo g9crm cred status"
elif [ -z "${MISSING// /}" ]; then echo "자격 증명: (WhatsApp · Telegram · 웹 함수 외) 모두 등록됨 — sudo g9crm status 로 확인"
else
  echo "다음: CRM 가상 머신에 접속해 자격 증명을 등록하세요 — 아직 없는 것: $MISSING"
  echo "  gcloud compute ssh $CRM_VM --zone $ZONE --tunnel-through-iap"
  for s in $MISSING; do case $s in
    anthropic) echo "  sudo g9crm cred set anthropic     회사 Claude API 키(문의 해석)" ;;
    mq) echo "  (mq 는 이 명령을 다시 실행하면 옮겨짐)" ;;
    db|ingest-db|tg-ingest-db|kakao-ingest-db) echo "  ($s 가 없으면 설치가 잘못된 것 — 이 명령을 다시 실행하세요)" ;;
  esac; done
fi
