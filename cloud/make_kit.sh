#!/usr/bin/env bash
# CRM 클라우드 설치 묶음 만들기 (개발 환경에서): bash cloud/make_kit.sh [출력.tgz | 출력 폴더]
#   → g9-crm-kit-v<버전>.tgz (맨 위 폴더 g9-crm-kit/) — Cloud Shell 에 올려 tar xzf … && bash g9-crm-kit/cloud/bootstrap.sh
# 넣는 것: package.json · package-lock.json · packages/{contracts,encoding,agent}/{package.json,dist} · cloud/ ·
#   cloud/web/dist(키트 0.12.7 전용 주소 화면 — Index.html + Firebase 로그인 모듈을 여기서 빌드, Cloud Shell 에서는 빌드 안 함)
# 넣지 않는 것: node_modules · 시험 · 시험 자료 · PRD/문서 · .git · *.env · .creds · 키 파일. 비밀 값처럼 보이는 파일이 있으면 중단.
set -euo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
VER="$(tr -d ' \n' < "$REPO/cloud/VERSION")"
NODEV="$(tr -d ' \n' < "$REPO/cloud/NODE_VERSION")"
OUT="${1:-$REPO/g9-crm-kit-v$VER.tgz}"
[ ! -d "$OUT" ] || OUT="${OUT%/}/g9-crm-kit-v$VER.tgz"   # a folder: the kit goes inside it under its usual name
die() { echo "!! $*" >&2; exit 1; }

# versions in step: cloud/VERSION = the three packages = KIT_VERSION in packages/agent/src/version.ts
for p in contracts encoding agent; do
  pv="$(node -p "require('$REPO/packages/$p/package.json').version")"
  [ "$pv" = "$VER" ] || die "packages/$p/package.json 버전 $pv ≠ cloud/VERSION $VER"
done
grep -q "KIT_VERSION = \"$VER\"" "$REPO/packages/agent/src/version.ts" || die "packages/agent/src/version.ts KIT_VERSION ≠ $VER"
[[ "$NODEV" =~ ^22\.[0-9]+\.[0-9]+$ ]] || die "cloud/NODE_VERSION 이 Node 22 가 아닙니다: $NODEV"

echo "== 빌드"
( cd "$REPO" && npm run build --silent )

STAGE="$(mktemp -d)"; trap 'rm -rf "$STAGE"' EXIT
K="$STAGE/g9-crm-kit"
mkdir -p "$K/packages"
cp "$REPO/package.json" "$REPO/package-lock.json" "$K/"
for p in contracts encoding agent; do
  src="$REPO/packages/$p"; dst="$K/packages/$p"
  mkdir -p "$dst/dist"
  cp "$src/package.json" "$dst/"
  # compiled JavaScript (no .d.ts / source maps) only for sources that still exist (tsc -b never deletes outputs of removed files)
  ( cd "$src/dist" && find . -type f \( -name '*.js' -o -name '*.html' -o -name '*.json' \) ! -name '*.tsbuildinfo' ) | while read -r f; do
    rel="${f#./}"; base="${rel%.js}"
    case "$rel" in
      *.js) [ -f "$src/src/$base.ts" ] || [ -f "$src/src/$base.tsx" ] || { echo "   (오래된 빌드 파일 제외: packages/$p/dist/$rel)"; continue; } ;;
    esac
    mkdir -p "$dst/dist/$(dirname "$rel")"; cp "$src/dist/$rel" "$dst/dist/$rel"
  done
done
mkdir -p "$K/cloud"
( cd "$REPO/cloud" && tar cf - --exclude=make_kit.sh --exclude='*.tgz' --exclude='*.env' --exclude='.creds' --exclude='*.key' --exclude='*.pass' --exclude='*.pem' --exclude=./web/dist . ) | ( cd "$K/cloud" && tar xf - )
chmod 755 "$K/cloud/bootstrap.sh" "$K/cloud/setup_crm_vm.sh" "$K/cloud/setup_mq_vm.sh" "$K/cloud/g9crm" "$K/cloud/g9mq" "$K/cloud/web_firebase.sh"
# the dedicated screen's files (kit 0.12.7): the same Index.html, its style and script as files (CSP without inline) and the
# Firebase sign-in bundled from this repository's node_modules - web_firebase.sh deploys them as they are
echo "== 전용 주소 화면 (cloud/web/dist)"
node "$REPO/cloud/web/build_web.mjs" "$K/cloud/web/dist" || die "전용 주소 화면을 만들지 못했습니다(npm ci 로 @firebase/app · @firebase/auth 를 받았는지)"
! grep -rlq g9-fake-google "$K/cloud/web/dist" || die "전용 주소 화면에 시험용 가짜 로그인이 들어 있습니다"

# Node.js tarball hashes as seen from this machine (setup_crm_vm.sh checks the download against them and against nodejs.org)
if curl -fsSL --max-time 30 "https://nodejs.org/dist/v$NODEV/SHASUMS256.txt" -o "$STAGE/SHASUMS256.txt"; then
  grep -E " node-v$NODEV-linux-(x64|arm64)\.tar\.xz$" "$STAGE/SHASUMS256.txt" > "$K/cloud/NODE_SHA256" || die "SHASUMS256.txt 에 Node $NODEV 리눅스 파일이 없습니다"
  rm -f "$STAGE/SHASUMS256.txt"
else
  echo "   (nodejs.org 에 닿지 않음 — NODE_SHA256 없이 만듭니다. 가상 머신은 nodejs.org 의 SHASUMS256.txt 로만 확인)"
fi

# nothing that does not belong in a kit
bad="$(cd "$K" && find . \( -name node_modules -o -name .git -o -name test -o -name tests -o -name fixtures -o -name '*.env' -o -name '.creds' -o -name '*.key' -o -name '*.pem' -o -name '*.pass' -o -name '*.tsbuildinfo' -o -name 'PRD.md' -o -name 'docs' \) -print)"
[ -z "$bad" ] || die "키트에 넣으면 안 되는 파일: $bad"
# secret-looking values (a key, a token, a database password): the same patterns the credential files use
# (a Telegram bot token as @BotFather issues it: the bot id, a colon, "AA" and 33 more characters). The company
# Telegram account (tg-user.env): its session and api hash assigned, an api hash of 32 hex wherever it is assigned, and
# a bare GramJS session string (StringSession.save) - "1" and the base64 of DC id (1-5), address length (< 64), address,
# port and the 256-byte auth key: 1, A|B, A|Q|g|w, A, then 340 or more - starting at a boundary (so not inside a longer
# base64 run; a bare 32-hex value or a long base64 run of another shape is no alarm). The web platform's webhook
# secrets: CRM_WEBHOOK_SECRET of the web release hand-off and the web draft approval; INVENTORY_WEBHOOK_SECRET as the
# collector names it. Kit 0.12.0: an MQ address with its password (mq.env's CRM_AMQP_URL(_CRM) · CRM_STUDIO_AMQP_URL -
# amqps://<account>:<password>@…, g9mq's passwords are 43 characters of base64url) and the password of a saved
# `g9mq cred export` JSON; a STUDIO approval key - typed on the admin screen and never stored - saved anyway, as the
# crmApproveDraft body names it ("approvalKey": "…") or assigned to a variable named …APPROVAL_KEY.
SECRET_RE=(-e '-----BEGIN ([A-Z]+ )?PRIVATE KEY-----' -e 'sk-ant-[A-Za-z0-9_-]{16,}' -e 'WA_APP_SECRET(_PREVIOUS)?=[A-Za-z0-9]'
  -e 'WA_WEBHOOK_VERIFY_TOKEN=[A-Za-z0-9._~-]' -e 'WA_ACCESS_TOKEN=[A-Za-z0-9]'
  -e 'TG_BOT_TOKEN=[0-9]' -e 'TG_WEBHOOK_SECRET=[A-Za-z0-9_-]' -e '[0-9]{8,10}:AA[A-Za-z0-9_-]{33}'
  -e 'TG_USER_SESSION=[A-Za-z0-9+/_-]' -e 'TG_USER_API_HASH=[0-9A-Fa-f]'
  -e '[Aa][Pp][Ii]_?[Hh][Aa][Ss][Hh][^0-9A-Za-z]{1,4}[0-9A-Fa-f]{32}([^0-9A-Za-z]|$)'
  -e '(^|[^A-Za-z0-9+/_-])1[AB][AQgw]A[A-Za-z0-9+/_-]{340,}'
  -e '(CRM_DATABASE_URL|CRM_WA_INGEST_DATABASE_URL|CRM_TG_INGEST_DATABASE_URL)=postgres(ql)?://[^:]+:[A-Za-z0-9_-]{8,}@'
  -e 'CRM_WEBHOOK_SECRET=[A-Za-z0-9._~+/=-]' -e 'INVENTORY_WEBHOOK_SECRET=[A-Za-z0-9._~+/=-]'
  -e 'amqps?://[A-Za-z0-9._%-]{1,64}:[A-Za-z0-9_%-]{16,}@' -e '"password"[[:space:]]*:[[:space:]]*"[A-Za-z0-9_-]{16,}"'
  -e '"approvalKey"[[:space:]]*:[[:space:]]*"[^"]{4,}"' -e 'APPROVAL_KEY=[^[:space:]$<"]')
if grep -rIlE "${SECRET_RE[@]}" "$K" >/dev/null; then
  grep -rIlE "${SECRET_RE[@]}" "$K" | sed 's/^/   /' >&2
  die "비밀 값처럼 보이는 파일이 있습니다 — 중단"
fi

tar czf "$OUT" --owner=0 --group=0 -C "$STAGE" g9-crm-kit
echo "$OUT ($(du -h "$OUT" | cut -f1)) · sha256 $(sha256sum "$OUT" | cut -c1-16)…"
