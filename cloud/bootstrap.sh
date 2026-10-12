#!/usr/bin/env bash
# G9 CRM 클라우드 — Cloud Shell에서 한 번 실행: 서비스 계정 · 버킷 · 네트워크 · 가상 머신 2대(CRM · MQ) 만들기 → 설치
#   tar xzf g9-crm-kit-v0.6.3.tgz && bash g9-crm-kit/cloud/bootstrap.sh
# 다시 실행하면 있는 것은 그대로 두고 코드만 새로 설치합니다(MQ VM 은 vhost · 계정 · 권한 · 토폴로지를 다시 맞춤 — 0.6.3 부터
# 웹 시안용 vhost /studio · 계정 studio 가 더해짐. 기존 vhost · 계정 · 비밀번호 · 큐 · 메시지는 그대로).
# 기본값 바꾸기(선택): CRM_MACHINE=e2-standard-2 · MQ_MACHINE=e2-small · BUCKET=<이름> · APPROVERS="a@gmail.com b@gmail.com"
#   WEBHOOK_HOST=<도메인>  WhatsApp 웹훅을 열 때만(고정 외부 IP · HTTPS 443 만). 없으면 외부에 아무것도 열지 않습니다.
#   AAA_NORM_BUCKET=<AUTO AUCTION ANALYSIS 버킷, 예: g9-g9auto-data>  문의·검색 화면의 시험 대역 검색을 켤 때만.
#     CRM 서비스 계정에 그 버킷의 norm/ 아래 파일 읽기 · 목록만 IAM 조건으로 줍니다(다른 경로 · 다른 권한 · 다른 바인딩은 그대로).
#     다시 실행할 때 이 변수를 빼면 VM 은 'AAA 연결 전'으로 돌아갑니다(APPROVERS 처럼 매번 붙이세요). 준 읽기 권한은 남습니다 —
#     빼려면 cloud/README.md '문의·검색 (AAA 시험 대역)'의 remove-iam-policy-binding 명령.
#   AAA_VM=<AUTO AUCTION ANALYSIS 가상 머신, 예: g9-collector>  X5(출품 조회 POST /x5/lots)를 켤 때만. X5_PORT=8095(기본).
#     그 VM 에는 네트워크 태그 g9-aaa 하나만 더하고(다른 설정 · 서비스 계정 · 디스크는 그대로), 방화벽 g9-allow-x5
#     (우선순위 800, tcp:<포트> ← 태그 g9-crm → 태그 g9-aaa)를 없을 때만 만들고, CRM VM 에 CRM_X5_URL 을 줍니다.
#     다시 실행할 때 빼면 CRM 은 X5 를 끕니다(태그 · 방화벽 규칙은 남음 — 빼는 명령은 cloud/README.md 'X5 출품 조회').
# 버킷 권한은 이 명령이 정합니다(다시 실행하면 되돌림): CRM 서비스 계정 · 승인자 계정 · 프로젝트 소유자(관리)만.
#   프로젝트 편집자 · 뷰어(기본 Compute 서비스 계정을 쓰는 다른 VM 포함)는 버킷을 읽거나 쓰지 못합니다.
# AUTO AUCTION ANALYSIS 가상 머신(g9-collector)은 AAA_VM 을 줄 때만 태그 g9-aaa 를 더하고, 그 버킷에는 AAA_NORM_BUCKET 을 줄 때만
# norm/ 읽기 바인딩 하나를 더합니다.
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
CRM_SA_NAME=g9-crm-vm; MQ_SA_NAME=g9-mq-vm
CRM_SA="$CRM_SA_NAME@$PROJECT.iam.gserviceaccount.com"; MQ_SA="$MQ_SA_NAME@$PROJECT.iam.gserviceaccount.com"
WEBHOOK_HOST="$(printf '%s' "${WEBHOOK_HOST:-}" | tr '[:upper:]' '[:lower:]')"
APPROVERS="${APPROVERS:-$(gcloud config get-value account 2>/dev/null || true)}"
APPROVERS="$(printf '%s' "$APPROVERS" | tr ',;' '  ' | tr '[:upper:]' '[:lower:]' | xargs)"
AAA_NORM_BUCKET="$(printf '%s' "${AAA_NORM_BUCKET:-}" | tr '[:upper:]' '[:lower:]' | sed 's#^gs://##; s#/.*$##')"
AAA_VM="$(printf '%s' "${AAA_VM:-}" | tr '[:upper:]' '[:lower:]')"; X5_PORT="${X5_PORT:-8095}"; AAA_ZONE="${AAA_ZONE:-asia-northeast3-a}"
[[ "$BUCKET" =~ ^[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]$ ]] || die "버킷 이름이 이상합니다: $BUCKET (BUCKET=<이름> 으로 정하세요)"
[[ "$APPROVERS" =~ ^[a-z0-9._%+-]+@[a-z0-9.-]+(\ [a-z0-9._%+-]+@[a-z0-9.-]+)*$ ]] || die "승인자 Google 계정을 알 수 없습니다. APPROVERS=\"나@gmail.com\" 을 붙여 다시 실행하세요."
[[ -z "$WEBHOOK_HOST" || "$WEBHOOK_HOST" =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$ ]] || die "WEBHOOK_HOST 는 도메인 이름이어야 합니다(예: wa.example.com)"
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

say "프로젝트 $PROJECT · 서울 $ZONE · CRM $CRM_VM($CRM_MACHINE) · MQ $MQ_VM($MQ_MACHINE) · 버킷 $BUCKET · 키트 v$KITVER"
echo "   승인자(Apps Script 화면에서 승인할 수 있는 계정): $APPROVERS"
echo "   WhatsApp 웹훅: ${WEBHOOK_HOST:-끔 — 외부 IP 없음}"
if [ -n "$AAA_NORM_BUCKET" ]; then echo "   AAA 시험 대역 검색: gs://$AAA_NORM_BUCKET/norm/ 읽기만"; else echo "   AAA 시험 대역 검색: 끔 — AAA 연결 전(문의 해석과 X2 요청만)"; fi
if [ -n "$AAA_VM" ]; then echo "   X5 출품 조회: $X5_URL (AAA VM 에는 네트워크 태그 g9-aaa 만 더함)"; else echo "   X5 출품 조회: 끔"; fi

say "API 켜기 (처음 1~2분)"
if ! gcloud services enable compute.googleapis.com storage.googleapis.com iam.googleapis.com logging.googleapis.com \
     monitoring.googleapis.com iap.googleapis.com "${G[@]}"; then
  die "API를 켜지 못했습니다. 이 프로젝트에 결제 계정이 연결되어 있는지 확인하세요: https://console.cloud.google.com/billing/linkedaccount?project=$PROJECT"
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
for sa in "$CRM_SA" "$MQ_SA"; do
  bind_project "$sa" roles/logging.logWriter
  bind_project "$sa" roles/monitoring.metricWriter
done

say "버킷 (비공개, 서울 — 경매 데이터 버킷과 따로)"
if ! gcloud storage buckets describe "gs://$BUCKET" "${G[@]}" >/dev/null 2>&1; then
  gcloud storage buckets create "gs://$BUCKET" "${G[@]}" --location "$REGION" --uniform-bucket-level-access --public-access-prevention \
    --soft-delete-duration=0
fi
# 보관 기간(매번 다시 맞춤): 화면 요청·결과(requests/) 30일 — 상태 파일(state/)은 VM 이 계속 덮어씀.
# 소프트 삭제(기본 7일 복구 사본) 끔: 덮어쓴 상태 파일 · 지운 요청이 고객 이름 · 본문을 담은 채 남지 않게.
echo '{"rule":[{"action":{"type":"Delete"},"condition":{"age":30,"matchesPrefix":["requests/"]}}]}' > "$TMPD/lifecycle.json"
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
# at 65534) — so only IAP SSH, AMQPS from the Seoul subnet and, with WEBHOOK_HOST, HTTPS 443 reach them.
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
[ -z "$WEBHOOK_HOST" ] || ensure_fw g9-allow-https allow tcp:443 0.0.0.0/0 g9-crm-web 800   # 웹훅(선택)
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
  [ -z "$WEBHOOK_HOST" ] || die "웹훅을 열기 전에 차단 규칙이 있어야 합니다(외부 IP 에 SSH 가 열림)"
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
# metadata values go through gcloud's alternate delimiter (^|^) so commas and spaces are kept as they are
ensure_vm "$MQ_VM" "$MQ_MACHINE" 10GB g9-mq "$MQ_SA" ""
ensure_vm "$CRM_VM" "$CRM_MACHINE" 20GB g9-crm "$CRM_SA" "^|^g9-crm-bucket=$BUCKET|g9-crm-approvers=$APPROVERS|g9-crm-webhook-host=$WEBHOOK_HOST|g9-crm-aaa-norm-bucket=$AAA_NORM_BUCKET|g9-crm-x5-url=$X5_URL"
if [ -n "$AAA_VM" ]; then
  say "AUTO AUCTION ANALYSIS 가상 머신에 바꾸는 것 하나: 네트워크 태그 g9-aaa ($AAA_VM)"
  case " $AAA_TAGS " in
    *" g9-aaa "*|*";g9-aaa;"*|*" g9-aaa;"*|*";g9-aaa "*) echo "   이미 있음 — 바꾸지 않음" ;;
    *) gcloud compute instances add-tags "$AAA_VM" --project "$PROJECT" --zone "$AAA_ZONE" --tags g9-aaa >/dev/null
       echo "   태그 g9-aaa 를 더했습니다(재시작 없음 · 다른 태그 · 설정은 그대로). 되돌리기: gcloud compute instances remove-tags $AAA_VM --zone $AAA_ZONE --tags g9-aaa" ;;
  esac
fi

WEB_IP=""
if [ -n "$WEBHOOK_HOST" ]; then
  say "WhatsApp 웹훅 공개 (고정 IP · HTTPS 443 · /webhooks/whatsapp 만)"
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
    sudo systemd-run --quiet --unit $unit --collect -p TimeoutStartSec=3600 bash /var/lib/g9-kit/$dir/g9-crm-kit/cloud/$script"
  gcloud compute ssh "$vm" "${GZ[@]}" --tunnel-through-iap --quiet --command \
    "sudo bash -c 'journalctl -u $unit -f -n 50 -o cat --no-pager & J=\$!; sleep 3; while systemctl is-active --quiet $unit; do sleep 5; done; sleep 2; kill \$J 2>/dev/null; true'" || true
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
echo "   생긴 뒤 Cloud Shell 에서 한 줄씩 넘기세요(값은 화면 · 파일에 남지 않음 — cloud/README.md 18장):"
echo "   gcloud compute ssh $MQ_VM --zone $ZONE --tunnel-through-iap --quiet --command 'sudo g9mq cred export aaa' 2>/dev/null | gcloud compute ssh ${AAA_VM:-g9-collector} --zone $AAA_ZONE --quiet --command 'sudo g9 cred import-mq'"
echo "   gcloud compute ssh $MQ_VM --zone $ZONE --tunnel-through-iap --quiet --command 'sudo g9mq cred export studio' 2>/dev/null | gcloud compute ssh g9-studio --zone $ZONE --tunnel-through-iap --quiet --command 'sudo g9studio cred import-mq'"
echo "   (STUDIO 키트의 bootstrap_studio.sh 를 Cloud Shell 에서 실행했다면 studio 접속 정보는 이미 옮겨졌습니다)"

V_CRM="$("${SSH_CRM[@]}" 'cat /srv/g9-crm/.kit_version 2>/dev/null; sudo g9crm version 2>/dev/null' 2>/dev/null | tr '\n' ' ' || true)"
V_MQ="$("${SSH_MQ[@]}" 'cat /srv/g9-mq/.kit_version 2>/dev/null' 2>/dev/null | tr -d '\n' || true)"
case "$V_CRM" in "$KITVER "*"crm $KITVER"*) OK_CRM=crm-ok ;; *) OK_CRM="crm-버전다름($V_CRM)" ;; esac
[ "$V_MQ" = "$KITVER" ] && OK_MQ=mq-ok || OK_MQ="mq-버전다름($V_MQ)"
say "완료 — v$KITVER $OK_CRM $OK_MQ"
[ "$OK_CRM" = crm-ok ] && [ "$OK_MQ" = mq-ok ] || echo "!! 설치된 버전이 키트와 다릅니다. 로그: gcloud compute ssh $CRM_VM --zone $ZONE --tunnel-through-iap --command 'sudo journalctl -u g9-crm-setup -n 80 -o cat'"
echo "버킷 이름: $BUCKET   (Apps Script 화면 Code.gs 의 BUCKET 에 넣을 값 — cloud/README.md 'Apps Script 배포')"
if [ -n "$AAA_NORM_BUCKET" ]; then echo "문의·검색: AAA 시험 대역 — gs://$AAA_NORM_BUCKET/norm/ 의 최근 날짜로 검색(문장 임베딩 아님 · 발송 없음)"
else echo "문의·검색: AAA 연결 전 — 문의 해석과 보낼 X2 요청만. 시험 대역을 켜려면 AAA_NORM_BUCKET=g9-g9auto-data 를 붙여 다시 실행"; fi
if [ -n "$AAA_VM" ]; then echo "X5 출품 조회: $X5_URL — AAA 쪽 X5 서비스(docs/AAA_X5_HTTP.md)가 생긴 뒤 CRM VM 에서 sudo g9crm x5-check"
else echo "X5 출품 조회: 끔 — 켜려면 AAA_VM=g9-collector 를 붙여 다시 실행"; fi
echo "AAA 검색(MQ): AAA 탐색 worker(docs/AAA_MQ_WORKER.md)가 생긴 뒤 CRM VM 에서 sudo g9crm mq-check — 그 전에는 위의 시험 대역(또는 연결 전)으로 답함"
echo "웹 시안(MQ /studio): 관리 화면 '웹 시안'에서 요청 · 승인 — 확인: CRM VM 에서 sudo g9crm studio-sync · sudo g9crm status 의 [웹 시안] 줄"
echo "관리 화면(VM 안에서만 열림 — gcloud 가 깔린 PC 에서):"
echo "  gcloud compute ssh $CRM_VM --zone $ZONE --tunnel-through-iap -- -L 8765:127.0.0.1:8765"
echo "  → 그 PC 의 브라우저 http://localhost:8765  (Cloud Shell '웹 미리보기'로는 열리지 않음 — 관리 화면이 다른 주소 이름을 거절)"
if [ -n "$WEBHOOK_HOST" ]; then
  echo "WhatsApp 웹훅: DNS A 레코드: $WEBHOOK_HOST -> $WEB_IP"
  echo "  Meta 콜백 URL: https://$WEBHOOK_HOST/webhooks/whatsapp  (확인 토큰 = sudo g9crm cred set wa 에 넣은 값)"
fi
MISSING="$("${SSH_CRM[@]}" 'sudo g9crm cred status' 2>/dev/null | awk '$2 == "없음" {print $1}' | tr '\n' ' ' || true)"
if [ -z "${MISSING// /}" ]; then echo "자격 증명: 모두 등록됨 — sudo g9crm status 로 확인"
else
  echo "다음: CRM 가상 머신에 접속해 자격 증명을 등록하세요 — 아직 없는 것: $MISSING"
  echo "  gcloud compute ssh $CRM_VM --zone $ZONE --tunnel-through-iap"
  for s in $MISSING; do case $s in
    anthropic) echo "  sudo g9crm cred set anthropic     회사 Claude API 키(문의 해석)" ;;
    wa) echo "  sudo g9crm cred set wa            WhatsApp(Meta) 값 5개 — 발송은 꺼진 채" ;;
    mq) echo "  (mq 는 이 명령을 다시 실행하면 옮겨짐)" ;;
    db) echo "  (db 가 없으면 설치가 잘못된 것 — 이 명령을 다시 실행하세요)" ;;
  esac; done
fi
