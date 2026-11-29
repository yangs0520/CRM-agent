#!/usr/bin/env bash
# G9 CRM 전용 주소(키트 0.12.7, PRD R17 G안): Firebase Hosting(https://g9-crm.web.app) + Google 로그인 + Cloud Run 중계 → CRM VM 웹 API
#   (AUTOMOTIVE ERP deploy/gcp/web_firebase.sh 와 같은 방식 · CRM 이름). bootstrap.sh 가 WEB_MODE=firebase 일 때 설치 뒤 부른다. 혼자서(Cloud Shell):
#     bash g9-crm-kit/cloud/web_firebase.sh [--project g9auto] [--zone asia-northeast3-a] [--vm g9-crm] [--site g9-crm] [--dry-run]
#     bash g9-crm-kit/cloud/web_firebase.sh --preflight   # ① 만(Firebase · Google 로그인 제공자 켜졌는지)
#     bash g9-crm-kit/cloud/web_firebase.sh --check       # ⑦ 만(주소 · 응답 · 돌아오는 주소 확인)
#   먼저(처음 한 번 · 운영자): Firebase · Google 로그인은 ERP 가 g9auto 에 이미 켰다(Firebase 콘솔 › Authentication › Google 사용).
#   그리고 한 번(API 가 없어 콘솔에서만): Google 로그인 OAuth 클라이언트(「Web client (auto created by Google Service)」)의
#     승인된 리디렉션 URI 에 https://<사이트>.web.app/__/auth/handler 추가 — 없으면 Google 화면이 「Error 400: redirect_uri_mismatch」.
#     ⑦ 이 등록됐는지 보고, 안 됐으면 정확한 주소 · 콘솔 링크를 찍는다(화면이 자기 주소에서 로그인 — Safari · Chrome 의 제3자 저장소 차단 회피)
#   하는 일(다시 실행해도 안전 — 있는 것은 그대로, 중계 · 화면은 새로 배포):
#     ① 확인    API(run · firebase · firebasehosting · identitytoolkit) · Firebase 가 켜졌는지 · Google 로그인 제공자(아니면 콘솔 안내 후 멈춤)
#     ② 계정    Cloud Run 서비스 계정 g9-crm-web(권한 없음 — 넘기기만, 키 파일 없음)
#     ③ 방화벽  g9-crm-allow-web-run: tcp:8794 ← 출발 태그 g9-crm-web-run(Cloud Run Direct VPC egress) → 대상 태그 g9-crm(800 — 차단 규칙 900 앞)
#     ④ 중계    Cloud Run g9-crm-api(서울 · caddy · /api/v1/* 만 VM 내부 IP:8794 로 · 쿠키 지움 · 본문 64 KiB · 그 밖 404 · 공개 호출(Hosting 이 부름) · min 0)
#               이미지: RELAY_IMAGE=<이미지> 또는 돌고 있는 이미지(처음 docker.io/library/caddy:2.11.2-alpine) · 다시 배포가 실패하면 돌고 있는 판을 두고 계속
#     ⑤ 사이트  Hosting 사이트(기본 g9-crm, 이름이 전역에서 쓰였으면 <프로젝트>-crm) → VM 메타데이터 g9-crm-web-site ·
#               Authentication 승인 도메인에 <사이트>.web.app · <사이트>.firebaseapp.com
#     ⑥ 화면    키트에 든 화면(cloud/web/dist — 키트를 만들 때 빌드, 여기서는 빌드 안 함) → Hosting 배포(REST — cloud/web/deploy_hosting.mjs, 바뀐 파일만)
#     ⑦ 확인    화면 200 · /__/firebase/init.json 200 · /api/v1/me 401(로그인 전 — 정상: Hosting → Cloud Run g9-crm-api → g9-crm 웹 API 까지 닿음) ·
#               Google 로그인 돌아오는 주소(리디렉션 URI) 등록 여부(accounts.google.com 응답으로 추정 — 안 됐으면 콘솔 안내)
#   VM 쪽(g9-crm-sync 의 웹 API — CRM_WEB_PORT · CRM_WEB_PROJECT)은 bootstrap 이 메타데이터 g9-crm-web=firebase 로 설치할 때 맞춘다.
# 비밀 값이 없다 — 접근 토큰은 Cloud Shell 로그인 계정(gcloud)의 것을 그때그때 받고 찍지 않는다. Firebase 웹 API 키는 비밀이 아니다(Hosting 이 공개).
set -euo pipefail
export CLOUDSDK_CORE_DISABLE_PROMPTS=1
KIT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
say() { echo; echo "== $*"; }
die() { echo "!! $*" >&2; exit 1; }
usage() { awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "$0"; }

PROJECT="${PROJECT:-}" ZONE="${ZONE:-asia-northeast3-a}" VM="${VM:-g9-crm}" SITE="${WEB_SITE:-g9-crm}"
RELAY="${WEB_RELAY:-g9-crm-api}" WEB_SA_NAME="${WEB_SA_NAME:-g9-crm-web}" WEB_TAG="${WEB_TAG:-g9-crm-web-run}" VM_TAG="${TAG:-g9-crm}"
# the VM's web API port (crm cloud-sync --web — CRM_WEB_PORT; 8791 = webhook caddy, 8792 = wa-connect, 8793 = tg-webhook)
WEB_PORT=8794 FW_RULE=g9-crm-allow-web-run
RELAY_IMAGE_GIVEN="${RELAY_IMAGE:-}" RELAY_IMAGE="${RELAY_IMAGE:-docker.io/library/caddy:2.11.2-alpine}" NETWORK="${NETWORK:-default}"
IMAGE_RE='^[a-z0-9.-]+(:[0-9]{1,5})?/[a-z0-9._/-]+(:[A-Za-z0-9._-]{1,128})?(@sha256:[0-9a-f]{64})?$'
MODE=all DRY=0 SITE_GIVEN=0
[ -z "${WEB_SITE:-}" ] || SITE_GIVEN=1
while [ $# -gt 0 ]; do
  case "$1" in
    --project) PROJECT="${2:?}"; shift 2 ;;
    --zone) ZONE="${2:?}"; shift 2 ;;
    --vm) VM="${2:?}"; shift 2 ;;
    --site) SITE="${2:?}"; SITE_GIVEN=1; shift 2 ;;
    --dry-run) DRY=1; shift ;;
    --preflight) MODE=preflight; shift ;;
    --check) MODE=check; shift ;;
    -h|--help) usage; exit 0 ;;
    *) die "모르는 인자: $1 (--help)" ;;
  esac
done
command -v gcloud >/dev/null || die "gcloud 가 없습니다 — Google Cloud Shell 에서 실행하세요"
command -v python3 >/dev/null || die "python3 가 없습니다"
[ -n "$PROJECT" ] || PROJECT="$(gcloud config get-value project 2>/dev/null || true)"
if [ -z "$PROJECT" ] || [ "$PROJECT" = "(unset)" ]; then
  if [ "$DRY" = 1 ]; then PROJECT=PROJECT_ID; else die "프로젝트를 먼저 고르세요: gcloud config set project g9auto"; fi
fi
REGION="${ZONE%-*}"
[[ "$PROJECT" =~ ^[a-z][a-z0-9-]{4,28}[a-z0-9]$ || "$PROJECT" = PROJECT_ID ]] || die "프로젝트 ID 가 이상합니다: $PROJECT"
[[ "$ZONE" =~ ^[a-z]+-[a-z]+[0-9]-[a-z]$ ]] || die "영역(ZONE)이 이상합니다: $ZONE"
[[ "$VM" =~ ^[a-z]([-a-z0-9]{0,61}[a-z0-9])?$ ]] || die "VM 이름이 이상합니다: $VM"
[[ "$SITE" =~ ^[a-z0-9][a-z0-9-]{4,61}[a-z0-9]$ ]] || die "사이트 ID 가 이상합니다(소문자 · 숫자 · -, 6~63자): $SITE"
WEB_SA="$WEB_SA_NAME@$PROJECT.iam.gserviceaccount.com"
G=(--project "$PROJECT")
GZ=(--project "$PROJECT" --zone "$ZONE")
GR=(--project "$PROJECT" --region "$REGION")
TMPD="$(mktemp -d)"; trap 'rm -rf "$TMPD"' EXIT
ACCOUNT="$(gcloud config get-value account 2>/dev/null || true)"
[ "$DRY" = 1 ] || [ -n "$ACCOUNT" ] || die "gcloud 로그인 계정이 없습니다 — Cloud Shell 에서 실행하세요"
can_read() { [ "$DRY" = 0 ] || [ -n "$ACCOUNT" ]; }
q() { can_read || return 1; gcloud "$@" 2>/dev/null; }
shq() { case "$1" in ''|*[!A-Za-z0-9_./:=@,+%-]*) local s=${1//\'/\'\\\'\'}; printf "'%s'" "$s" ;; *) printf '%s' "$1" ;; esac; }
run() { local a; if [ "$DRY" = 1 ]; then printf '+'; for a in "$@"; do printf ' %s' "$(shq "$a")"; done; printf '\n'; else "$@"; fi; }

TOKEN=""
token() { [ -n "$TOKEN" ] || TOKEN="$(gcloud auth print-access-token 2>/dev/null)" || die "gcloud 접근 토큰을 받지 못했습니다"; }
# api 방법 주소 [본문 파일] → $TMPD/resp, 상태 코드를 찍음. 토큰은 명령 줄에 싣지 않는다(curl -K 설정 파일)
api() {
  token
  ( umask 077; printf 'header = "Authorization: Bearer %s"\nheader = "x-goog-user-project: %s"\n' "$TOKEN" "$PROJECT" > "$TMPD/curl.cfg" )
  local body=()
  [ -z "${3:-}" ] || body=(-H 'Content-Type: application/json' --data-binary "@$3")
  curl -sS -K "$TMPD/curl.cfg" -X "$1" -o "$TMPD/resp" -w '%{http_code}' "${body[@]}" "$2" || echo 000
}
jget() { python3 -c 'import json,sys
d=json.load(open(sys.argv[1]))
for k in sys.argv[2].split("."):
    d = d.get(k) if isinstance(d, dict) else None
print("" if d is None else (json.dumps(d) if isinstance(d,(list,dict)) else d))' "$TMPD/resp" "$1" 2>/dev/null || true; }

CONSOLE_FB="https://console.firebase.google.com/?pli=1"
preflight() {
  say "① 확인 — API · Firebase · Google 로그인 제공자 ($PROJECT)"
  run gcloud services enable run.googleapis.com firebase.googleapis.com firebasehosting.googleapis.com identitytoolkit.googleapis.com "${G[@]}" \
    || die "API 를 켜지 못했습니다(프로젝트 소유자 · 결제 계정 확인)"
  if [ "$DRY" = 1 ]; then echo "   (미리 보기 — Firebase · Google 로그인 제공자 확인은 실제 실행 때)"; return 0; fi
  local code
  code="$(api GET "https://firebase.googleapis.com/v1beta1/projects/$PROJECT")"
  if [ "$code" != 200 ]; then
    echo "!! 이 프로젝트에 Firebase 가 아직 없습니다(응답 $code). 콘솔에서 한 번:" >&2
    echo "   $CONSOLE_FB → 프로젝트 추가 → 「기존 Google Cloud 프로젝트에 Firebase 추가」 → $PROJECT → 애널리틱스 끔 → 완료" >&2
    die "Firebase 를 켠 뒤 같은 명령을 다시 실행하세요"
  fi
  echo "   Firebase 켜짐"
  code="$(api GET "https://identitytoolkit.googleapis.com/admin/v2/projects/$PROJECT/defaultSupportedIdpConfigs/google.com")"
  if [ "$code" != 200 ] || [ "$(jget enabled)" != True ]; then
    echo "!! Google 로그인 제공자가 꺼져 있습니다(응답 $code). 콘솔에서 한 번:" >&2
    echo "   https://console.firebase.google.com/project/$PROJECT/authentication/providers → 시작하기 → 로그인 방법 → Google → 사용 → 지원 이메일(운영자) → 저장" >&2
    die "Google 로그인을 켠 뒤 같은 명령을 다시 실행하세요"
  fi
  GOOGLE_CLIENT_ID="$(jget clientId)"
  echo "   Google 로그인 제공자 켜짐${GOOGLE_CLIENT_ID:+ — OAuth 클라이언트 ${GOOGLE_CLIENT_ID%%-*}-…}"
}

# Google 로그인 돌아오는 주소(https://<사이트>.web.app/__/auth/handler)가 OAuth 클라이언트에 등록됐는지 — 등록 API 가 없어 콘솔에서 한다.
# 확인은 추정: 로그인 시작 주소를 열어(토큰 · 비밀 없음 — 클라이언트 ID 는 공개 값) Google 이 오류 화면(authError = redirect_uri_mismatch)으로 보내는지 본다
REDIRECT_STATE=unknown
redirect_check() {
  local site="$1" uri loc err
  uri="https://$site.web.app/__/auth/handler"
  if [ -z "${GOOGLE_CLIENT_ID:-}" ]; then
    if [ -n "$ACCOUNT" ] && [ "$(api GET "https://identitytoolkit.googleapis.com/admin/v2/projects/$PROJECT/defaultSupportedIdpConfigs/google.com")" = 200 ]; then
      GOOGLE_CLIENT_ID="$(jget clientId)"
    fi
  fi
  if ! [[ "${GOOGLE_CLIENT_ID:-}" =~ ^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$ ]]; then
    echo "   Google 로그인 돌아오는 주소: 확인 못 함(OAuth 클라이언트 ID 를 읽지 못함) — 로그인 때 redirect_uri_mismatch 가 나오면 아래 등록"
    redirect_help "$uri"; return 0
  fi
  loc="$(curl -sS -o /dev/null -w '%{redirect_url}' -G "https://accounts.google.com/o/oauth2/v2/auth" \
    --data-urlencode "client_id=$GOOGLE_CLIENT_ID" --data-urlencode "redirect_uri=$uri" \
    --data-urlencode response_type=code --data-urlencode scope=openid || true)"
  if [ -z "$loc" ]; then
    echo "   Google 로그인 돌아오는 주소: 확인 못 함(accounts.google.com 응답 없음)"; return 0
  fi
  if [[ "$loc" != *"/signin/oauth/error"* ]]; then
    REDIRECT_STATE=ok; echo "   Google 로그인 돌아오는 주소 등록됨 — $uri"; return 0
  fi
  err="$(python3 -c 'import base64,sys,urllib.parse as u
q=u.parse_qs(u.urlparse(sys.argv[1]).query).get("authError",[""])[0]
try: print(base64.urlsafe_b64decode(q+"="*(-len(q)%4)).decode("utf-8","replace"))
except Exception: print("")' "$loc" 2>/dev/null || true)"
  if [[ "$err" == *redirect_uri_mismatch* ]]; then
    REDIRECT_STATE=missing
    echo "!! Google 로그인 돌아오는 주소가 등록되지 않았습니다(또는 등록 뒤 반영 대기 — 5분~몇 시간) → 로그인 때 「Error 400: redirect_uri_mismatch」"
    redirect_help "$uri"
  else
    echo "   Google 로그인 돌아오는 주소: 확인 못 함(Google 오류 $(printf '%s' "$err" | tr -c '[:alnum:]_' ' ' | tr -s ' ' | cut -c1-60))"
  fi
}
redirect_help() {
  local link="https://console.cloud.google.com/auth/clients?project=$PROJECT"
  [ -z "${GOOGLE_CLIENT_ID:-}" ] || link="https://console.cloud.google.com/apis/credentials/oauthclient/$GOOGLE_CLIENT_ID?project=$PROJECT"
  echo "   콘솔에서 한 번(API 없음): $link"
  echo "     → OAuth 클라이언트 「Web client (auto created by Google Service)」 › 승인된 리디렉션 URI › URI 추가:"
  echo "        $1"
  echo "     → 저장 → 5분쯤 뒤 새 탭에서 다시 로그인(확인: bash g9-crm-kit/cloud/web_firebase.sh --check)"
}

check() {
  local site="$1" code ok=1
  say "⑦ 확인 — https://$site.web.app"
  if [ "$DRY" = 1 ]; then echo "+ curl https://$site.web.app/ · /__/firebase/init.json · POST /api/v1/me"; return 0; fi
  code="$(curl -sS -o /dev/null -w '%{http_code}' "https://$site.web.app/" || echo 000)"
  echo "   화면 $code$([ "$code" = 200 ] || echo ' — 200 이 아님')"; [ "$code" = 200 ] || ok=0
  code="$(curl -sS -o "$TMPD/init.json" -w '%{http_code}' "https://$site.web.app/__/firebase/init.json" || echo 000)"
  if [ "$code" = 200 ] && grep -q "\"projectId\": *\"$PROJECT\"" "$TMPD/init.json"; then echo "   Google 로그인 설정(/__/firebase/init.json) 200 · 프로젝트 $PROJECT"; else echo "   /__/firebase/init.json $code — Google 로그인을 켤 수 없음"; ok=0; fi
  code="$(curl -sS -o "$TMPD/me.json" -w '%{http_code}' -X POST -H 'Content-Type: application/json' --data '{}' "https://$site.web.app/api/v1/me" || echo 000)"
  case "$code" in
    401) echo "   /api/v1/me 401(로그인 전 — 정상: Hosting → Cloud Run $RELAY → $VM 웹 API 까지 닿음)" ;;
    502|503|504) echo "   /api/v1/me $code — Cloud Run 이 $VM:$WEB_PORT 에 닿지 못함(방화벽 $FW_RULE · VM 의 웹 API: sudo g9crm web)"; ok=0 ;;
    *) echo "   /api/v1/me $code — 401 이어야 합니다($(head -c 160 "$TMPD/me.json" 2>/dev/null | tr -cd '[:print:]'))"; ok=0 ;;
  esac
  redirect_check "$site"
  [ "$REDIRECT_STATE" != missing ] || ok=0
  [ "$ok" = 1 ] && echo "   전용 주소 정상 — https://$site.web.app" || echo "!! 전용 주소 확인에 실패한 항목이 있습니다(위)"
  [ "$ok" = 1 ]
}

if [ "$MODE" = preflight ]; then preflight; exit 0; fi
# 사이트를 직접 주지 않았으면 VM 에 기억된 사이트(⑤가 적음 — 대체 이름 · --web-site 로 만든 것)를 쓴다
if [ "$SITE_GIVEN" = 0 ]; then
  S="$(q compute instances describe "$VM" "${GZ[@]}" --format='value(metadata.items.g9-crm-web-site)' || true)"
  if [[ "$S" =~ ^[a-z0-9][a-z0-9-]{4,61}[a-z0-9]$ ]]; then SITE="$S"; fi
fi
if [ "$MODE" = check ]; then check "$SITE"; exit $?; fi

preflight

say "② Cloud Run 서비스 계정 $WEB_SA (권한 없음 — 넘기기만)"
if q iam service-accounts describe "$WEB_SA" "${G[@]}" --format='value(email)' >/dev/null; then echo "   있음"
else
  run gcloud iam service-accounts create "$WEB_SA_NAME" --display-name "G9 CRM 전용 주소 중계 (Cloud Run, 권한 없음)" "${G[@]}" --format=none
  if [ "$DRY" = 0 ]; then for _ in $(seq 1 12); do q iam service-accounts describe "$WEB_SA" "${G[@]}" --format='value(email)' >/dev/null && break; sleep 5; done; fi
fi

say "③ 방화벽 $FW_RULE (tcp:$WEB_PORT ← 태그 $WEB_TAG → 태그 $VM_TAG)"
if have="$(q compute firewall-rules describe "$FW_RULE" "${G[@]}" --format='value(priority)')"; then
  echo "   있음(그대로, 우선순위 $have)"
  [ "${have:-1000}" -lt 900 ] || echo "!! 우선순위 $have 는 차단 규칙 g9-deny-ingress(900)에 가립니다 — gcloud compute firewall-rules update $FW_RULE --priority 800"
else
  run gcloud compute firewall-rules create "$FW_RULE" "${G[@]}" --network "$NETWORK" --direction INGRESS --priority 800 --action ALLOW \
    --rules "tcp:$WEB_PORT" --source-tags "$WEB_TAG" --target-tags "$VM_TAG" --description "G9 CRM: 전용 주소 — Cloud Run 중계(태그 $WEB_TAG)만 웹 API 로 (web_firebase.sh)" --format=none
fi

say "④ 중계 Cloud Run $RELAY ($REGION · /api/v1/* → $VM 내부 IP:$WEB_PORT)"
VM_LINE="$(q compute instances describe "$VM" "${GZ[@]}" --format='value(networkInterfaces[0].networkIP,networkInterfaces[0].subnetwork.basename())' || true)"
if [ -z "$VM_LINE" ]; then
  if [ "$DRY" = 1 ]; then VM_LINE="10.0.0.2 default"; else die "VM $VM($ZONE)을 찾지 못했습니다 — bootstrap.sh 로 먼저 만드세요"; fi
fi
CRM_IP="${VM_LINE%%[[:space:]]*}"; SUBNET="${VM_LINE##*[[:space:]]}"
[[ "$CRM_IP" =~ ^(10\.[0-9]{1,3}|172\.(1[6-9]|2[0-9]|3[01])|192\.168)\.[0-9]{1,3}\.[0-9]{1,3}$ ]] || die "$VM 의 내부 IP 를 알 수 없습니다: ${CRM_IP:-없음}"
[[ "$RELAY_IMAGE" =~ $IMAGE_RE ]] || die "RELAY_IMAGE 가 컨테이너 이미지 이름이 아닙니다: $RELAY_IMAGE"
# 돌고 있는 중계: 그 판(준비된 최신 판)과 이미지 — 다시 배포는 그 이미지로(RELAY_IMAGE 를 주지 않았으면 · 최신 판이 준비된
# 판일 때만: 실패한 배포 뒤의 템플릿에는 실패한 이미지가 있음), 다시 배포가 실패해도 그 판이 계속 답한다
RELAY_READY="" RELAY_CREATED="" RELAY_IMAGE_NOW=""
RUN_JSON="$(q run services describe "$RELAY" "${GR[@]}" --format=json || true)"
if [ -n "$RUN_JSON" ]; then
  { read -r RELAY_READY; read -r RELAY_CREATED; read -r RELAY_IMAGE_NOW; } < <(printf '%s' "$RUN_JSON" | python3 -c 'import json,sys
try:
    d = json.load(sys.stdin)
except ValueError:
    d = {}
st = d.get("status") or {}
cs = (((d.get("spec") or {}).get("template") or {}).get("spec") or {}).get("containers") or [{}]
print(st.get("latestReadyRevisionName") or "")
print(st.get("latestCreatedRevisionName") or "")
print((cs[0] or {}).get("image") or "")' 2>/dev/null || true) || true
fi
if [ -z "$RELAY_IMAGE_GIVEN" ] && [ -n "$RELAY_READY" ] && [ "$RELAY_READY" = "$RELAY_CREATED" ] && [[ "$RELAY_IMAGE_NOW" =~ $IMAGE_RE ]]; then
  RELAY_IMAGE="$RELAY_IMAGE_NOW"
fi
echo "   $VM 내부 IP $CRM_IP · 서브넷 $SUBNET · 이미지 $RELAY_IMAGE"
# caddy 설정(JSON 한 줄 — cloud/web/relay_caddy.py, 시험이 같은 파일을 씀): /api/v1/* 만 넘김(본문 64 KiB · 쿠키 지움), 그 밖 404
python3 "$KIT/cloud/web/relay_caddy.py" "$CRM_IP" "$WEB_PORT" > "$TMPD/relay-env.yaml" || die "중계 설정을 만들지 못했습니다"
run gcloud run deploy "$RELAY" "${GR[@]}" --image "$RELAY_IMAGE" \
  --command sh --args "^|^-c|printf '%s' \"\$G9_CADDY_JSON\" > /tmp/caddy.json && exec caddy run --config /tmp/caddy.json" \
  --env-vars-file "$TMPD/relay-env.yaml" --port 8080 \
  --allow-unauthenticated --ingress all --network "$NETWORK" --subnet "$SUBNET" --network-tags "$WEB_TAG" --vpc-egress private-ranges-only \
  --service-account "$WEB_SA" --execution-environment gen2 --cpu 1 --memory 512Mi --concurrency 40 \
  --min-instances 0 --max-instances 3 --timeout 60 --quiet \
  || if [ -n "$RELAY_READY" ]; then
       echo "!! 중계를 다시 배포하지 못했습니다 — 지금 돌고 있는 판($RELAY_READY)을 그대로 두고 계속합니다(화면 · 확인)." >&2
       echo "   $VM 의 내부 IP 가 바뀌었다면($CRM_IP) 위 오류(조직 정책 · 이미지 받기 — RELAY_IMAGE=<다른 저장소의 caddy 이미지> · 권한)를 고친 뒤 다시 실행하세요." >&2
     else
       die "Cloud Run 배포 실패 — 위 오류(조직 정책 · 이미지 받기 · 권한)를 확인한 뒤 다시 실행하세요"
     fi

say "⑤ Hosting 사이트 · 승인 도메인"
if [ "$DRY" = 1 ]; then
  run node "$KIT/cloud/web/deploy_hosting.mjs" ensure-site --project "$PROJECT" --site "$SITE"
else
  SITE="$(node "$KIT/cloud/web/deploy_hosting.mjs" ensure-site --project "$PROJECT" --site "$SITE" | tee /dev/stderr | tail -1)"
  [[ "$SITE" =~ ^[a-z0-9][a-z0-9-]{4,61}[a-z0-9]$ ]] || die "사이트 ID 를 정하지 못했습니다"
fi
run gcloud compute instances add-metadata "$VM" "${GZ[@]}" --metadata "g9-crm-web-site=$SITE" --format=none
# the site settled on (another name when the asked one is taken) - bootstrap gives it to the VM's settings too
echo "WEB_SITE=$SITE"
if [ "$DRY" = 1 ]; then
  echo "+ Authentication 승인 도메인에 $SITE.web.app · $SITE.firebaseapp.com 더하기(identitytoolkit admin v2 config)"
else
  code="$(api GET "https://identitytoolkit.googleapis.com/admin/v2/projects/$PROJECT/config")"
  [ "$code" = 200 ] || die "Authentication 설정을 읽지 못했습니다(응답 $code)"
  if python3 - "$TMPD/resp" "$SITE" > "$TMPD/domains.json" <<'PY'
import json, sys
d = json.load(open(sys.argv[1])); site = sys.argv[2]
cur = d.get("authorizedDomains") or []
want = [f"{site}.web.app", f"{site}.firebaseapp.com"]
new = cur + [w for w in want if w not in cur]
if new == cur:
    sys.exit(1)
json.dump({"authorizedDomains": new}, sys.stdout)
PY
  then
    code="$(api PATCH "https://identitytoolkit.googleapis.com/admin/v2/projects/$PROJECT/config?updateMask=authorizedDomains" "$TMPD/domains.json")"
    [ "$code" = 200 ] || die "승인 도메인을 더하지 못했습니다(응답 $code) — 콘솔 Authentication › 설정 › 승인된 도메인에 $SITE.web.app 을 더하세요"
    echo "   승인 도메인 더함: $SITE.web.app · $SITE.firebaseapp.com"
  else
    echo "   승인 도메인 있음"
  fi
fi

say "⑥ 화면 · Hosting 배포 (사이트 $SITE)"
node_ok() { command -v node >/dev/null && node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 18 ? 0 : 1)'; }
node_ok || [ "$DRY" = 1 ] || die "Node 18 이상이 필요합니다(지금 $(node -v 2>/dev/null || echo 없음)) — Cloud Shell 에서 실행하세요"
DIST="${WEB_DIST:-$KIT/cloud/web/dist}"
if [ ! -f "$DIST/index.html" ]; then
  # a kit always carries it (make_kit.sh builds it); a repository checkout builds it from its own node_modules
  if [ -d "$KIT/node_modules/@firebase/auth" ]; then
    run node "$KIT/cloud/web/build_web.mjs" "$DIST" || die "화면을 만들지 못했습니다"
  elif [ "$DRY" = 0 ]; then
    die "키트에 화면(cloud/web/dist)이 없습니다 — 키트를 다시 받으세요"
  fi
fi
echo "   Node $(node -v 2>/dev/null || echo '?') · 화면 $(find "$DIST" -type f 2>/dev/null | wc -l | tr -d ' ')개 파일"
run node "$KIT/cloud/web/deploy_hosting.mjs" deploy --project "$PROJECT" --site "$SITE" --dist "$DIST" \
  --run-service "$RELAY" --region "$REGION" || die "Hosting 배포 실패(위)"

if check "$SITE"; then RESULT=ok; elif [ "$REDIRECT_STATE" = missing ]; then RESULT=redirect-uri-needed; else RESULT=check-failed; fi
[ "$DRY" = 0 ] || RESULT=dry-run
echo
echo "WEB_URL=https://$SITE.web.app"
echo "WEB_RESULT=$RESULT"
