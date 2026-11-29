<#
.SYNOPSIS
  G9 CRM 키트 0.12.x 를 PC 의 PowerShell 에서 설치 — WhatsApp · Telegram 웹훅 Cloud Run 중계(WEBHOOK_MODE=cloudrun).

.DESCRIPTION
  내부 매입 검토용 — 외부 공유 금지.

  키트(g9-crm-kit-v0.12.*.tgz — 0.11.* · 0.10.* · 0.9.* · 0.8.* 도 됨)의 SHA-256 을 확인한 뒤 사용자의 Cloud Shell 에 올리고(gcloud cloud-shell scp),
  Cloud Shell 에서 cloud/bootstrap.sh 를 WEBHOOK_MODE=cloudrun 으로 실행합니다(gcloud cloud-shell ssh).
  cloud/README.md 3장 · 9장의 Cloud Shell 명령과 같은 일을 합니다:
    rm -rf g9-crm-kit && tar xzf g9-crm-kit-v<버전>.tgz && WEBHOOK_MODE=cloudrun AAA_NORM_BUCKET=g9-g9auto-data AAA_VM=g9-collector bash g9-crm-kit/cloud/bootstrap.sh
  설치는 Cloud Shell 안에서 백그라운드로 돌아(로그 ~/g9crm-install.log) PC 창을 닫아도 계속되고(보통 10~20분),
  -Watch 로 이어 봅니다. 성공 여부는 Cloud Shell 쪽 실행 파일이 마지막에 알리는 결과 줄로 정합니다(gcloud 의 종료 코드는
  Cloud Shell 쪽 실패를 다 전하지 않음). 비밀번호 · 토큰은 묻지도 저장하지도 않습니다(gcloud 로그인은 사용자가 직접:
  gcloud.cmd auth login).

  gcloud 가 없거나 자동 연결이 안 되면 -Manual: 키트 확인 → Cloud Shell 명령을 클립보드에 복사 → Cloud Shell 과
  키트 폴더를 엶 → Cloud Shell 메뉴 ⋮ → 업로드로 키트를 올리고 붙여넣기.

.PARAMETER Kit
  키트 파일 경로. 없으면 이 스크립트 폴더 · 현재 폴더 · 다운로드 · 다운로드\G9-cloud 에서 가장 높은 판(0.12.x, 없으면 0.11.x · 0.10.x ·
  0.9.x · 0.8.x — 글자가 아니라 판 번호로 비교: 0.10.0 > 0.9.10)을 고릅니다. 0.11.0 · 0.12.0 은 고르지도 받지도 않습니다(사용자 VM 의
  DB 마이그레이션에서 멈추는 판 — 0.11.1 · 0.12.1 로).
.PARAMETER ExpectedSha256
  받은 키트의 SHA-256(앞 8자 이상). 다르면 멈춥니다.
.PARAMETER Project
  GCP 프로젝트(기본 g9auto).
.PARAMETER WebhookMode
  cloudrun(기본) = Cloud Run 중계를 만들거나 그대로 다시 배포 · keep = 지난 설정 유지(WEBHOOK_MODE 없이).
.PARAMETER Approvers
  승인자 Google 계정(쉼표로 여럿). 없으면 bootstrap 기본값(Cloud Shell 계정). 처음 설치 때 APPROVERS 를 붙였다면 같게.
.PARAMETER AaaNormBucket
  AUTO AUCTION ANALYSIS 버킷(기본 g9-g9auto-data — 문의·검색 시험 대역). none 이면 붙이지 않음.
.PARAMETER AaaVm
  AUTO AUCTION ANALYSIS 가상 머신(기본 g9-collector — X5 출품 조회). none 이면 붙이지 않음.
.PARAMETER Manual
  자동 연결 없이: Cloud Shell 명령을 클립보드에 복사하고 Cloud Shell · 키트 폴더를 엶.
.PARAMETER Watch
  Cloud Shell 에서 돌고 있는(또는 끝난) 설치의 로그와 결과를 이어 봄.
.PARAMETER Yes
  확인 질문 없이 진행.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File .\g9crm-install.ps1 -ExpectedSha256 025c83d7
.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File .\g9crm-install.ps1 -Watch
.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File .\g9crm-install.ps1 -Manual
#>
[Diagnostics.CodeAnalysis.SuppressMessageAttribute('PSAvoidUsingWriteHost', '', Justification = 'interactive installer output')]
[Diagnostics.CodeAnalysis.SuppressMessageAttribute('PSReviewUnusedParameter', '', Justification = 'script parameters are read inside the functions')]
[CmdletBinding()]
param(
  [string]$Kit,
  [string]$ExpectedSha256,
  [string]$Project = 'g9auto',
  [ValidateSet('cloudrun', 'keep')][string]$WebhookMode = 'cloudrun',
  [string[]]$Approvers,
  [AllowEmptyString()][string]$AaaNormBucket = 'g9-g9auto-data',
  [AllowEmptyString()][string]$AaaVm = 'g9-collector',
  [switch]$Manual,
  [switch]$Watch,
  [switch]$Yes
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'
# the options this run was given, for the "run again" hints (a function's own $PSBoundParameters is a different one)
$SelfArgs = @{}
foreach ($k in $PSBoundParameters.Keys) { $SelfArgs[$k] = $PSBoundParameters[$k] }
$approverList = @()

$KitNameRe = '^g9-crm-kit-v(0\.\d{1,3}\.\d{1,3})\.tgz$'
# the kits this script installs: 0.8.0 up to (not including) 0.13.0, compared as versions (0.10.0 > 0.9.10), not as text
$KitMin = [version]'0.8.0'
$KitBelow = [version]'0.13.0'
# kits that stop at the DB migration on the owner's VM (its DB recorded the web tables as 007_web_posts · 008_web_drafts
# before 0.8.0 - cloud/README.md v0.11.1 · v0.12.1): never picked, refused with -Kit, each with the kit that replaces it
$KitWithdrawn = @{ '0.11.0' = '0.11.1'; '0.12.0' = '0.12.1' }
$Runner = 'g9crm-install-run.sh'
$CloudShellUrl = 'https://shell.cloud.google.com/?show=terminal'

function Write-Step([string]$Text) { Write-Host ''; Write-Host "== $Text" -ForegroundColor Cyan }
function Write-Bad([string]$Text) { Write-Host "!! $Text" -ForegroundColor Red }
function Write-Note([string]$Text) { Write-Host "   $Text" }

# a PowerShell single-quoted literal: no $ expansion when the user pastes it
function ConvertTo-PsLiteral([string]$Text) { return "'" + $Text.Replace("'", "''") + "'" }

# how to run this script again, from any folder, with the options this run was given (not -Watch · -Manual · -Yes)
function Get-SelfCommand([string]$Extra) {
  $path = $PSCommandPath
  if (-not $path) { $path = '.\g9crm-install.ps1' }
  $cmd = 'powershell -NoProfile -ExecutionPolicy Bypass -File ' + (ConvertTo-PsLiteral $path)
  if ($SelfArgs.ContainsKey('Kit')) {
    $k = $Kit
    try { $k = (Get-Item -LiteralPath $Kit).FullName } catch { $k = $Kit }
    $cmd += ' -Kit ' + (ConvertTo-PsLiteral $k)
  }
  if ($SelfArgs.ContainsKey('ExpectedSha256')) { $cmd += " -ExpectedSha256 $ExpectedSha256" }
  if ($SelfArgs.ContainsKey('Project')) { $cmd += " -Project $Project" }
  if ($SelfArgs.ContainsKey('WebhookMode')) { $cmd += " -WebhookMode $WebhookMode" }
  if ($SelfArgs.ContainsKey('Approvers') -and $script:approverList -and $script:approverList.Count -gt 0) { $cmd += ' -Approvers ' + ($script:approverList -join ',') }
  if ($SelfArgs.ContainsKey('AaaNormBucket')) { if ($AaaNormBucket) { $cmd += " -AaaNormBucket $AaaNormBucket" } else { $cmd += ' -AaaNormBucket none' } }
  if ($SelfArgs.ContainsKey('AaaVm')) { if ($AaaVm) { $cmd += " -AaaVm $AaaVm" } else { $cmd += ' -AaaVm none' } }
  if ($Extra) { $cmd += " $Extra" }
  return $cmd
}

# --- input checks (the same shapes bootstrap.sh accepts) --------------------------------------------------------------
function Test-Argument {
  if ($Project -notmatch '^[a-z][a-z0-9-]{4,28}[a-z0-9]$') { throw "프로젝트 ID 가 이상합니다: $Project" }
  if ($AaaNormBucket -and $AaaNormBucket -notmatch '^[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]$') { throw "AaaNormBucket 은 버킷 이름이어야 합니다(예: g9-g9auto-data): $AaaNormBucket" }
  if ($AaaVm -and $AaaVm -notmatch '^[a-z]([-a-z0-9]{0,61}[a-z0-9])?$') { throw "AaaVm 은 가상 머신 이름이어야 합니다(예: g9-collector): $AaaVm" }
  if ($AaaVm -eq 'g9-crm' -or $AaaVm -eq 'g9-mq') { throw "AaaVm 은 AUTO AUCTION ANALYSIS 가상 머신입니다 — $AaaVm 이 아님" }
  if ($ExpectedSha256 -and $ExpectedSha256 -notmatch '^[0-9a-fA-F]{8,64}$') { throw 'ExpectedSha256 은 16진수 8~64자입니다(예: 025c83d7)' }
}

# -Approvers a@x.com,b@y.com arrives as one string under powershell -File: split on comma, semicolon and space
function Get-ApproverList {
  $list = @()
  foreach ($a in @($Approvers)) {
    if (-not $a) { continue }
    foreach ($p in ($a -split '[,; ]+')) {
      $e = $p.Trim().ToLowerInvariant()
      if (-not $e) { continue }
      if ($e -notmatch '^[a-z0-9._%+-]+@[a-z0-9.-]+$') { throw "승인자 계정이 이메일 주소가 아닙니다: $p" }
      $list += $e
    }
  }
  return , $list
}

# Y/N, also the 2-set Hangul keys for y / yes / n / no; three unclear answers count as no
function Read-YesNo([string]$Prompt) {
  for ($i = 0; $i -lt 3; $i++) {
    $a = "$(Read-Host $Prompt)".Trim().ToLowerInvariant()
    if ($a -match '^(y|yes|ㅛ|ㅛㄷㄴ|예|네)$') { return $true }
    if ($a -match '^(n|no|ㅜ|ㅜㅐ|아니오|아니요)$') { return $false }
    Write-Note 'Y(예) 또는 N(아니오)로 답하세요.'
  }
  return $false
}

# --- the kit ---------------------------------------------------------------------------------------------------------
# the version in a kit file name ([version]), or $null when it is not g9-crm-kit-v<version>.tgz of a kit this installs
function Get-KitVersion([string]$Name) {
  if ($Name -notmatch $KitNameRe) { return $null }
  $v = [version]$Matches[1]
  if ($v -lt $KitMin -or $v -ge $KitBelow) { return $null }
  return $v
}

# the kit that replaces a withdrawn one ($KitWithdrawn), or $null
function Get-KitReplacement([version]$Version) { return $KitWithdrawn[$Version.ToString()] }

function Get-WithdrawnText([version]$Version) {
  return "키트 $Version 은 쓰지 않습니다 — 사용자 VM 의 DB(웹 표가 0.8.0 전의 이름 007_web_posts · 008_web_drafts 로 적힘)에서 DB 마이그레이션이 멈춥니다. 키트 $(Get-KitReplacement $Version) 이상으로 하세요(cloud/README.md v0.12.1)"
}

function Find-Kit {
  if ($Kit) {
    if (-not (Test-Path -LiteralPath $Kit -PathType Leaf)) { throw "키트 파일이 없습니다: $Kit" }
    $item = Get-Item -LiteralPath $Kit
    $v = Get-KitVersion $item.Name
    if (-not $v) { throw "키트 파일 이름이 g9-crm-kit-v0.12.<번호>.tgz(또는 0.11.<번호> · 0.10.<번호> · 0.9.<번호> · 0.8.<번호>) 가 아닙니다: $($item.Name) — 브라우저가 '… (1).tgz' 로 저장했으면 이름을 바꾸세요" }
    if (Get-KitReplacement $v) { throw (Get-WithdrawnText $v) }
    return $item
  }
  $downloads = Join-Path $HOME 'Downloads'
  $dirs = @($PSScriptRoot, (Get-Location).Path, $downloads, (Join-Path $downloads 'G9-cloud')) |
    Where-Object { $_ -and (Test-Path -LiteralPath $_ -PathType Container) } | Select-Object -Unique
  $all = @(foreach ($d in $dirs) { Get-ChildItem -LiteralPath $d -File -ErrorAction SilentlyContinue | Where-Object { Get-KitVersion $_.Name } })
  $withdrawn = @($all | Where-Object { Get-KitReplacement (Get-KitVersion $_.Name) })
  $found = @($all | Where-Object { -not (Get-KitReplacement (Get-KitVersion $_.Name)) })
  if ($withdrawn.Count -gt 0) {
    Write-Note ('쓰지 않는 키트(사용자 VM 에서 DB 마이그레이션이 멈추는 판 — 0.11.0 은 0.11.1, 0.12.0 은 0.12.1 로): ' + (($withdrawn | ForEach-Object { $_.FullName }) -join ', '))
  }
  if ($found.Count -eq 0) {
    if ($withdrawn.Count -gt 0) { throw ((Get-WithdrawnText (Get-KitVersion $withdrawn[0].Name)) + ' — 그 키트를 받아 이 폴더에 두거나 -Kit <경로> 로 정하세요') }
    throw ("키트(g9-crm-kit-v0.12.*.tgz)를 찾지 못했습니다 — 찾은 곳: " + ($dirs -join ', ') + ". -Kit <경로> 로 정하세요")
  }
  $sorted = @($found |
      Sort-Object @{ Expression = { Get-KitVersion $_.Name }; Descending = $true }, @{ Expression = { $_.LastWriteTime }; Descending = $true })
  if ($sorted.Count -gt 1) { Write-Note ('다른 키트(쓰지 않음): ' + (($sorted | Select-Object -Skip 1 | ForEach-Object { $_.FullName }) -join ', ')) }
  return $sorted[0]
}

function Get-Sha256([string]$Path) { return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant() }

function Test-KitHash($KitItem, [string]$Sha) {
  if (-not $ExpectedSha256) {
    Write-Note '받은 SHA-256 과 위 값의 앞 8자를 비교하세요(-ExpectedSha256 <앞 8자> 로 주면 자동으로 확인).'
    return
  }
  if (-not $Sha.StartsWith($ExpectedSha256.ToLowerInvariant())) {
    throw ("SHA-256 이 다릅니다 — 받은 값 $ExpectedSha256 · 이 파일 $($Sha.Substring(0, 16))…. 이 파일($($KitItem.FullName))을 지우고 " +
      "키트를 다시 받으세요 — 새 파일 이름이 '… (1).tgz' 이면 $($KitItem.Name) 로 바꾸세요")
  }
  Write-Note "SHA-256 일치($($ExpectedSha256.ToLowerInvariant()))"
}

# --- what Cloud Shell runs -------------------------------------------------------------------------------------------
# one line per variable bootstrap.sh reads; values are already checked against narrow patterns (no quotes possible)
function Get-EnvLine([string[]]$ApproverList) {
  $lines = @("export PROJECT='$Project' CLOUDSDK_CORE_PROJECT='$Project'", 'unset WEBHOOK_HOST')
  if ($WebhookMode -eq 'cloudrun') { $lines += "export WEBHOOK_MODE='cloudrun'" } else { $lines += 'unset WEBHOOK_MODE' }
  if ($ApproverList.Count -gt 0) { $lines += "export APPROVERS='$($ApproverList -join ' ')'" } else { $lines += 'unset APPROVERS' }
  if ($AaaNormBucket) { $lines += "export AAA_NORM_BUCKET='$AaaNormBucket'" } else { $lines += 'unset AAA_NORM_BUCKET' }
  if ($AaaVm) { $lines += "export AAA_VM='$AaaVm'" } else { $lines += 'unset AAA_VM' }
  return $lines
}

# The Cloud Shell side (bash). __KIT_FILE__ · __KIT_SHA__ · __KIT_VER__ · __ENV__ are filled in by Get-RunnerText.
# Its last line on run/watch is "G9CRM-RESULT <0|1> [WARN=<n>]" — the PC decides success from that line alone, because
# gcloud cloud-shell ssh does not pass the remote exit code on (on Windows only 1 comes through, via plink).
$RunnerTemplate = @'
#!/usr/bin/env bash
# g9crm-install-run.sh — PC 의 g9crm-install.ps1 이 만들어 Cloud Shell 홈에 올린 파일(비밀 값 없음).
#   bash g9crm-install-run.sh run     키트 확인(SHA-256 · 버전) → 풀기 → bootstrap 을 백그라운드로 → 로그 보기
#                                     (이미 돌고 있으면 새로 시작하지 않고 그 로그를 이어 봄)
#   bash g9crm-install-run.sh watch   돌고 있는(또는 끝난) 설치의 로그 · 결과
# 로그 ~/g9crm-install.log · 결과 코드 ~/g9crm-install.rc · 시작한 설치 ~/g9crm-install.started. 마지막 줄
# "G9CRM-RESULT 0|1 [WARN=n]" 을 PC 가 읽음. 내부 매입 검토용 — 외부 공유 금지.
set -uo pipefail
cd "$HOME" || exit 1
KIT_FILE='__KIT_FILE__'
KIT_SHA='__KIT_SHA__'
KIT_VER='__KIT_VER__'
SELF="$HOME/g9crm-install-run.sh"
LOG="$HOME/g9crm-install.log"; PIDF="$HOME/g9crm-install.pid"; RCF="$HOME/g9crm-install.rc"; STARTF="$HOME/g9crm-install.started"
WARN=0

# this file's own hash: the same kit and the same values give the same file
fingerprint() { sha256sum "$SELF" | cut -c1-64; }

# the pid of the background install, only if it is exactly "bash $SELF inner" (never this process)
running_pid() {
  local pid
  pid="$(cat "$PIDF" 2>/dev/null)" || return 1
  [[ "$pid" =~ ^[0-9]+$ ]] && [ "$pid" != "$$" ] && kill -0 "$pid" 2>/dev/null || return 1
  [ "$(tr '\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null)" = "bash $SELF inner " ] || return 1
  echo "$pid"
}

inner() {
__ENV__
  echo "== $(TZ=Asia/Seoul date '+%Y-%m-%d %H:%M KST') g9crm-install: v$KIT_VER — WEBHOOK_MODE=${WEBHOOK_MODE:-(지난 설정 유지)} 프로젝트 $PROJECT"
  bash "$HOME/g9-crm-kit/cloud/bootstrap.sh"
  local rc=$?
  echo "$rc" > "$RCF"
  return "$rc"
}

again() {
  if [ "$1" = watch ]; then
    echo "   → 설치 명령을 다시 실행하세요(-Watch 없이, 처음과 같은 옵션) — 있는 것은 그대로 두고 이어서 합니다. Cloud Shell 에서는: bash g9crm-install-run.sh run"
  else
    echo "   → 같은 설치 명령을 다시 실행하면 있는 것은 그대로 두고 이어서 합니다(cloud/README.md 3장 '실패했을 때')"
  fi
}

# 0 = installed as this file asks; 1 = not (failed, stopped, not finished cleanly, or a different install's result)
result() {
  local mode="$1" rc started ver
  rc="$(cat "$RCF" 2>/dev/null)" || rc=""
  started="$(cat "$STARTF" 2>/dev/null)" || started=""
  ver="${started#* }"; [ -n "$started" ] || ver="$KIT_VER"
  echo
  if [ -n "$started" ] && [ "${started%% *}" != "$(fingerprint)" ]; then
    echo "!! 위는 앞서 시작한 설치(v$ver)의 결과입니다 — 이번에 올린 키트 · 설정(v$KIT_VER)은 아직 적용되지 않았습니다"
    again "$mode"
    return 1
  fi
  if [ -z "$rc" ]; then
    echo "!! 설치가 결과 없이 멈췄습니다(Cloud Shell 이 다시 시작됐을 수 있음)"
    again "$mode"
    return 1
  fi
  if [ "$rc" != 0 ]; then
    echo "!! 설치 결과: 실패(코드 $rc) — 위 로그의 '!!' 줄을 보세요"
    again "$mode"
    return 1
  fi
  if ! grep -qF "== 완료 — v$ver crm-ok mq-ok" "$LOG"; then
    echo "!! 설치는 끝났지만 완료 줄이 'v$ver crm-ok mq-ok' 가 아닙니다:"
    grep -E '^== 완료|^!! ' "$LOG" | tail -n 8
    again "$mode"
    return 1
  fi
  WARN="$(grep -c '^!! ' "$LOG")"
  if [ "$WARN" -gt 0 ]; then
    echo "== 설치 결과: 성공 (v$ver) — 경고 ${WARN}건(아래 !! 줄을 먼저 확인)"
    grep '^!! ' "$LOG" | tail -n 8
  else
    echo "== 설치 결과: 성공 (v$ver)"
  fi
  grep -E '^== 완료|^ERP 원장 폴더|^WhatsApp 웹훅:|Meta 콜백 URL|개인정보처리방침 URL|앱 도메인|^Telegram 웹훅:|^다음: ' "$LOG" | tail -n 14
  return 0
}

follow() {
  local mode="$1" pid
  if pid="$(running_pid)"; then
    echo "== 설치가 Cloud Shell 에서 돌고 있습니다(~/g9crm-install.log) — PC 창을 닫아도 계속됩니다(보통 10~20분, 30분 안에 -Watch 로 결과 확인)"
    tail -n +1 --pid="$pid" -f "$LOG"
  elif [ -f "$LOG" ]; then
    if [ "$mode" = run ]; then cat "$LOG"; else tail -n 60 "$LOG"; fi
  else
    echo "!! Cloud Shell 에 설치 기록이 없습니다 — 먼저 설치 명령(g9crm-install.ps1, -Watch 없이)을 실행하세요"
    return 1
  fi
  result "$mode"
}

start() {
  local ver
  if running_pid > /dev/null; then
    echo "== 이미 설치가 돌고 있습니다 — 새로 시작하지 않고 그 로그를 이어 봅니다"
    follow run
    return $?
  fi
  [ -f "$KIT_FILE" ] || { echo "!! Cloud Shell 홈에 $KIT_FILE 이 없습니다 — 다시 올리세요"; return 1; }
  printf '%s  %s\n' "$KIT_SHA" "$KIT_FILE" | sha256sum -c --status || { echo "!! Cloud Shell 의 $KIT_FILE SHA-256 이 PC 의 값과 다릅니다 — 다시 올리세요"; return 1; }
  rm -rf g9-crm-kit && tar xzf "$KIT_FILE" || { echo "!! 키트를 풀지 못했습니다: $KIT_FILE (Cloud Shell 홈의 남은 공간: df -h ~)"; return 1; }
  ver="$(cat g9-crm-kit/cloud/VERSION 2>/dev/null)" || ver=""
  [ "$ver" = "$KIT_VER" ] || { echo "!! 키트 안의 버전(${ver:-없음})이 파일 이름(v$KIT_VER)과 다릅니다"; return 1; }
  echo "== 키트 확인: $KIT_FILE · SHA-256 ${KIT_SHA:0:16}… · v$ver"
  rm -f "$RCF"; : > "$LOG"
  echo "$(fingerprint) $KIT_VER" > "$STARTF"
  setsid nohup bash "$SELF" inner >> "$LOG" 2>&1 < /dev/null &
  echo "$!" > "$PIDF"
  sleep 1
  follow run
}

main() {
  local rc
  case "${1:-run}" in
    run) start; rc=$? ;;
    watch) follow watch; rc=$? ;;
    inner) inner; return $? ;;
    *) echo "사용: bash g9crm-install-run.sh run|watch"; return 2 ;;
  esac
  [ "$rc" = 0 ] || rc=1
  if [ "$WARN" -gt 0 ]; then echo "G9CRM-RESULT $rc WARN=$WARN"; else echo "G9CRM-RESULT $rc"; fi
  return "$rc"
}

# one line, read whole before it runs: a newer upload of this file mid-install cannot change what runs after main
main "$@"; exit $?
'@

function Get-RunnerText([string]$KitName, [string]$Sha, [string]$Ver, [string[]]$EnvLines) {
  $envText = ($EnvLines | ForEach-Object { '  ' + $_ }) -join "`n"
  $t = $RunnerTemplate.Replace('__KIT_FILE__', $KitName).Replace('__KIT_SHA__', $Sha).Replace('__KIT_VER__', $Ver).Replace('__ENV__', $envText)
  return ($t -replace "`r`n", "`n")
}

# the same as one line for the Cloud Shell terminal (-Manual)
function Get-ManualCommand([string]$KitName, [string]$Sha, [string[]]$EnvLines) {
  $vars = @($EnvLines | Where-Object { $_ -like 'export *' } | ForEach-Object { $_.Substring(7) })
  return "echo '$Sha  $KitName' | sha256sum -c && rm -rf g9-crm-kit && tar xzf $KitName && " + ($vars -join ' ') + ' bash g9-crm-kit/cloud/bootstrap.sh'
}

# --- gcloud ----------------------------------------------------------------------------------------------------------
function Find-Gcloud {
  # gcloud.cmd (not gcloud.ps1, which the execution policy may block)
  $c = Get-Command gcloud -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($c) { return $c.Source }
  return $null
}

# runs gcloud with its output on the screen; returns the exit code
function Invoke-GcloudShown([string]$Gcloud, [string[]]$GcloudArgs) {
  $eap = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    & $Gcloud @GcloudArgs | Out-Host
    return [int]$LASTEXITCODE
  } finally { $ErrorActionPreference = $eap }
}

# runs gcloud quietly; returns its standard output lines
function Get-GcloudOutput([string]$Gcloud, [string[]]$GcloudArgs) {
  $eap = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $out = & $Gcloud @GcloudArgs 2>$null
    if ($LASTEXITCODE -ne 0) { return @() }
    return @($out | ForEach-Object { "$_".Trim() } | Where-Object { $_ })
  } finally { $ErrorActionPreference = $eap }
}

# runs the Cloud Shell runner (run | watch), shows its output, and returns its verdict line as
# @{ Code = 0|1|-1 (-1: no verdict — connection dropped or the runner missing); Warn = n; Ver = the kit version of
# the result line '== 설치 결과: 성공 (v…)' ('' when there is none) }
function Invoke-Runner([string]$Gcloud, [string]$Mode) {
  $verdict = @{ Code = -1; Warn = 0; Ver = '' }
  $eap = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    & $Gcloud cloud-shell ssh --authorize-session "--command=bash $Runner $Mode" | ForEach-Object {
      $line = "$_"
      if ($line -match '^G9CRM-RESULT ([01])(?: WARN=(\d+))?\s*$') {
        $verdict.Code = [int]$Matches[1]
        if ($Matches.Count -gt 2 -and $Matches[2]) { $verdict.Warn = [int]$Matches[2] }
      } else {
        if ($line -match '^== 설치 결과: 성공 \(v(0\.\d{1,3}\.\d{1,3})\)') { $verdict.Ver = $Matches[1] }
        Write-Host $line
      }
    }
  } finally { $ErrorActionPreference = $eap }
  return $verdict
}

function Show-AfterFailure([string]$Mode, [int]$Code) {
  Write-Host ''
  if ($Code -lt 0 -and $Mode -eq 'run') {
    Write-Bad 'Cloud Shell 에서 결과를 받지 못했습니다 — 연결이 끊긴 것이면 설치는 Cloud Shell 에서 계속됩니다.'
    Write-Note ('이어 보기(30분 안에): ' + (Get-SelfCommand '-Watch'))
  } elseif ($Code -lt 0) {
    Write-Bad 'Cloud Shell 에서 결과를 받지 못했습니다 — 연결이 끊겼거나, 위에 No such file 이 보이면 이 Cloud Shell 에는 이 스크립트로 시작한 설치가 없습니다.'
    Write-Note ('다시 이어 보기: ' + (Get-SelfCommand '-Watch'))
    Write-Note ('설치가 없으면 설치 명령(-Watch 없이, 처음과 같은 옵션 — 기본값이었다면 이대로): ' + (Get-SelfCommand ''))
  } elseif ($Mode -eq 'watch') {
    Write-Bad '설치가 끝나지 않았거나 실패했습니다 — 위 로그의 !! 줄을 보고 설치 명령을 다시 실행하세요(있는 것은 그대로 두고 이어서 함).'
    Write-Note ('-Watch 없이, 처음과 같은 옵션으로(기본값이었다면 이대로): ' + (Get-SelfCommand ''))
  } else {
    Write-Bad '설치가 끝나지 않았거나 실패했습니다 — 위 로그의 !! 줄을 보고 같은 설치 명령을 다시 실행하세요(있는 것은 그대로 두고 이어서 함).'
    Write-Note (Get-SelfCommand '')
  }
  if ($Code -ge 0) {
    Write-Note ("로그에 나온 gcloud 명령은 이 PowerShell 에서 gcloud.cmd 로 입력합니다. 예: gcloud.cmd compute ssh g9-crm --project $Project --zone asia-northeast3-a --tunnel-through-iap --command 'sudo journalctl -u g9-crm-setup -n 80 -o cat'  (MQ 는 g9-mq · g9-mq-setup)")
  }
  Write-Note ('자동 연결(gcloud cloud-shell)이 안 되면: ' + (Get-SelfCommand '-Manual'))
}

# a step only for a kit of that version or later ('' = the version is not known: shown) — Telegram's commands (cred set
# telegram, tg …) came with kit 0.9.0, the ERP ledger and the company Telegram account (erp drive, cred set tg-user) with
# 0.10.0, the web release hand-off and the web drafts over MQ /studio (cred set web, studio) with 0.11.0 (PR #2: cred set
# web turns the hand-off on), the boilerplate texts, the STUDIO page approval and the hand-off's own switch (templates,
# cred set web, web-posts on) with 0.12.0; compared as versions (0.10.0 > 0.9.10)
function Test-KitAtLeast([string]$Ver, [string]$Min) {
  if (-not $Ver) { return $true }
  try { return ([version]$Ver -ge [version]$Min) } catch { return $true }
}

function Show-Next([int]$Warn, [string]$Ver) {
  if ($Warn -gt 0) { Write-Bad "경고 $($Warn)건 — 위 !! 줄을 먼저 확인하세요(MQ 접속 정보 · 중계 응답이면 같은 설치 명령을 다시 실행)." }
  Write-Step '다음 (cloud/README.md 10장 순서)'
  Write-Note '1. 위 Meta 콜백 URL · 앱 도메인(run.app 주소)을 적어 둡니다.'
  Write-Note '2. Meta 개발자 앱: Facebook 로그인(비즈니스) › 설정 — 유효한 OAuth 리디렉션 URI https://<중계 주소>/ · JavaScript SDK 허용 도메인 https://<중계 주소> → 구성(WhatsApp Embedded Signup)'
  Write-Note '3. CRM VM 에서: sudo g9crm cred set wa-hook → sudo g9crm wa app <앱 ID> <설정 ID> → sudo g9crm privacy'
  if (Test-KitAtLeast $Ver '0.9.0') {
    Write-Note '4. Telegram(WhatsApp 과 따로 — 받기만): 경매 분석 알림 봇이 아닌 봇(없으면 @BotFather 에서 새로 — Business Mode 켬) → CRM VM 에서 sudo g9crm cred set telegram(저장 전에 그 봇을 보여 주고 yes 를 받음)'
    Write-Note '   → 회사 Telegram 계정 앱 › 설정 › Telegram Business › 챗봇에 그 봇 연결 → sudo g9crm tg status → sudo g9crm tg allow <사용자 ID>'
    Write-Note '     대화 범위: ''모든 1:1 대화''(제외 목록) — 개인 대화만 ''제외''에 추가. ''선택한 대화만''은 쓰지 않음. 권한: 모두 끔(잠겨 켜진 항목은 그대로).'
  }
  if (Test-KitAtLeast $Ver '0.10.0') {
    Write-Note "5. ERP 마감 원장(Google Drive): 원장 폴더를 위 'ERP 원장 폴더 공유 대상(뷰어)' 주소에 뷰어로 공유 → CRM VM 에서 sudo g9crm erp drive <폴더 URL>"
    Write-Note '6. (선택) Telegram 회사 계정 — 연락처를 바이어와 잇기 · 승인한 메시지 발송: CRM VM 에서 sudo g9crm cred set tg-user → sudo g9crm tg send on'
  }
  if (Test-KitAtLeast $Ver '0.12.0') {
    Write-Note '7. 정형 문구(v1 초안 · 승인 대기): CRM VM 에서 sudo g9crm templates 로 문구를 읽고 → sudo g9crm templates approve all(승인하는 사람 이름을 물음)'
    Write-Note '8. (선택) 웹 시안(MQ /studio) · STUDIO 사진 페이지 승인: 위 로그 끝의 한 줄 명령 2개(수집기 aaa · STUDIO VM studio)를 Cloud Shell 에서 각각 실행 → 웹 플랫폼이 배포된 뒤 CRM VM 에서 sudo g9crm cred set web(웹 함수 주소 · CRM_WEBHOOK_SECRET) → sudo g9crm status 의 [STUDIO] — 웹 게시 인계는 쓸 때만 따로 sudo g9crm web-posts on'
    # 0.12.1 changed no Apps Script file; 0.12.2 did (the STUDIO page progress on the approval and customer cards),
    # 0.12.3 did (the photo info step of [사진 페이지 요청]), 0.12.4 did (thumbnails · picks, customer page fields) and
    # 0.12.5 did (AAA 추적 on the inquiries and the customer card, older-round picks) and 0.12.6 did (13 stages, message
    # stages, the chat's inquiry strip, 임의 검색 history, search photos)
    # 0.12.7 did (the same page at the dedicated address https://g9-crm.web.app - Google sign-in) and 0.12.8 did
    # (inquiry numbers on the new-deal dialog, the deals tab's three groups and four classes, the search scope and photo lines)
    # 0.12.9 did (INQ_ numbers, no deal numbers on screen, new deals from an inquiry only, the customer's ERP documents and
    # the open deals that follow them, the approval card's auction note), 0.12.10 did (the automatic search of new
    # inquiries and its recommendations on the chat's inquiry strip, the tracked cars' newest event, norm/ searches) and
    # 0.12.11 did ([보내기] and [보내기 취소], the cancel window on sends, [사진 페이지 승인] on the dedicated address,
    # customer photos in the conversation, the Telegram receive panel); 0.12.12 changed no Apps Script file
    if (Test-KitAtLeast $Ver '0.12.11') { Write-Note '   Apps Script 화면은 crm-0.12.11 — Code.gs · Index.html 을 다시 붙여넣고 새 버전으로 배포' }
    elseif (Test-KitAtLeast $Ver '0.12.10') { Write-Note '   Apps Script 화면은 crm-0.12.10 — Code.gs · Index.html 을 다시 붙여넣고 새 버전으로 배포' }
    elseif (Test-KitAtLeast $Ver '0.12.9') { Write-Note '   Apps Script 화면은 crm-0.12.9 — Code.gs · Index.html 을 다시 붙여넣고 새 버전으로 배포' }
    elseif (Test-KitAtLeast $Ver '0.12.8') { Write-Note '   Apps Script 화면은 crm-0.12.8 — Code.gs · Index.html 을 다시 붙여넣고 새 버전으로 배포' }
    elseif (Test-KitAtLeast $Ver '0.12.7') { Write-Note '   Apps Script 화면은 crm-0.12.7 — Code.gs · Index.html 을 다시 붙여넣고 새 버전으로 배포' }
    elseif (Test-KitAtLeast $Ver '0.12.6') { Write-Note '   Apps Script 화면은 crm-0.12.6 — Code.gs · Index.html 을 다시 붙여넣고 새 버전으로 배포' }
    elseif (Test-KitAtLeast $Ver '0.12.5') { Write-Note '   Apps Script 화면은 crm-0.12.5 — Code.gs · Index.html 을 다시 붙여넣고 새 버전으로 배포' }
    elseif (Test-KitAtLeast $Ver '0.12.4') { Write-Note '   Apps Script 화면은 crm-0.12.4 — Code.gs · Index.html 을 다시 붙여넣고 새 버전으로 배포' }
    elseif (Test-KitAtLeast $Ver '0.12.3') { Write-Note '   Apps Script 화면은 crm-0.12.3 — Code.gs · Index.html 을 다시 붙여넣고 새 버전으로 배포' }
    elseif (Test-KitAtLeast $Ver '0.12.2') { Write-Note '   Apps Script 화면은 crm-0.12.2 — Code.gs · Index.html 을 다시 붙여넣고 새 버전으로 배포' }
    else { Write-Note '   Apps Script 화면은 crm-0.12.0 — Code.gs · Index.html 을 다시 붙여넣고 새 버전으로 배포' }
  } elseif (Test-KitAtLeast $Ver '0.11.0') {
    Write-Note '7. 웹 게시 인계 · 웹 시안(MQ /studio): 위 로그 끝의 한 줄 명령 2개(수집기 aaa · STUDIO VM studio)를 Cloud Shell 에서 각각 실행 → 웹 플랫폼이 배포된 뒤 CRM VM 에서 sudo g9crm cred set web → sudo g9crm status 의 [웹 게시 인계] · [웹 시안] → 관리 화면 웹 시안'
  }
  Write-Note "   (CRM VM 접속: gcloud.cmd compute ssh g9-crm --project $Project --zone asia-northeast3-a --tunnel-through-iap)"
  Write-Note '위 로그에 나온 gcloud 명령(관리 화면 터널 등)을 이 PowerShell 에 입력할 때는 gcloud 대신 gcloud.cmd 로 씁니다.'
}

# --- modes -----------------------------------------------------------------------------------------------------------
function Invoke-Manual($KitItem, [string]$Sha, [string[]]$EnvLines) {
  $cmd = Get-ManualCommand $KitItem.Name $Sha $EnvLines
  Write-Step 'Cloud Shell 에 붙여넣을 명령'
  Write-Host $cmd
  $copied = $false
  try { Set-Clipboard -Value $cmd; $copied = $true } catch { $copied = $false }
  if ($copied) { Write-Note '(클립보드에 복사함)' } else { Write-Note '(클립보드에 복사하지 못함 — 위 줄을 직접 복사하세요)' }
  Write-Step '순서'
  Write-Note "1. Cloud Shell 이 열리면(프로젝트 소유자 계정) 메뉴 ⋮ → 업로드 → $($KitItem.FullName)"
  Write-Note '2. 업로드가 끝나면 Cloud Shell 창에 붙여넣기(Ctrl+V 또는 마우스 오른쪽) → Enter. 10~20분, 끝에 "== 완료 — v… crm-ok mq-ok"'
  Write-Note '3. 첫 줄이 "OK" 가 아니면(SHA-256 다름) 키트를 다시 올리세요.'
  if ($env:OS -eq 'Windows_NT') {
    try { Start-Process ($CloudShellUrl + '&project=' + $Project) } catch { Write-Note "Cloud Shell: $CloudShellUrl" }
    try { Start-Process explorer.exe -ArgumentList ('/select,"' + $KitItem.FullName + '"') } catch { $null = $_ }
  } else {
    Write-Note "Cloud Shell: $CloudShellUrl&project=$Project"
  }
  Show-Next 0 ($KitItem.Name -replace $KitNameRe, '$1')
  return 0
}

function Invoke-Watch([string]$Gcloud) {
  Write-Step 'Cloud Shell 의 설치 로그 이어 보기'
  $v = Invoke-Runner $Gcloud 'watch'
  if ($v.Code -eq 0) { Show-Next $v.Warn $v.Ver; return 0 }
  Show-AfterFailure 'watch' $v.Code
  return 1
}

function Invoke-Auto([string]$Gcloud, $KitItem, [string]$Sha, [string]$Ver, [string[]]$EnvLines) {
  $stage = Join-Path ([IO.Path]::GetTempPath()) ('g9crm-install-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
  New-Item -ItemType Directory -Path $stage | Out-Null
  try {
    # the uploaded copy is what Cloud Shell checks against $Sha
    $copy = Join-Path $stage $KitItem.Name
    Copy-Item -LiteralPath $KitItem.FullName -Destination $copy
    if ((Get-Sha256 $copy) -ne $Sha) { throw '키트를 임시 폴더로 복사하는 중 바뀌었습니다 — 다시 실행하세요' }
    $utf8 = New-Object System.Text.UTF8Encoding($false)
    [IO.File]::WriteAllText((Join-Path $stage $Runner), (Get-RunnerText $KitItem.Name $Sha $Ver $EnvLines), $utf8)

    Push-Location -LiteralPath $stage
    try {
      Write-Step "Cloud Shell 에 올리기: $($KitItem.Name) · $Runner (처음이면 Cloud Shell 을 켜느라 1~2분)"
      foreach ($f in @($KitItem.Name, $Runner)) {
        $rc = Invoke-GcloudShown $Gcloud @('cloud-shell', 'scp', "localhost:$f", "cloudshell:$f")
        if ($rc -ne 0) {
          Write-Bad "올리지 못했습니다(gcloud cloud-shell scp 코드 $rc): $f"
          Write-Note '처음이면 SSH 키 만들기 · 호스트 키 저장 질문에 답했는지, gcloud 로그인이 만료되지 않았는지(gcloud.cmd auth login) 확인하세요.'
          Write-Note ('안 되면: ' + (Get-SelfCommand '-Manual'))
          return 1
        }
      }
    } finally { Pop-Location }
  } finally {
    # nothing on the PC is needed once both files are in Cloud Shell (closing the window later skips finally blocks)
    Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue
  }

  Write-Step 'Cloud Shell 에서 설치 시작 — 보통 10~20분 (설치는 Cloud Shell 안에서 돌아 이 창을 닫아도 계속됨 — 그때는 30분 안에 -Watch 로 결과 확인)'
  $v = Invoke-Runner $Gcloud 'run'
  if ($v.Code -eq 0) { Show-Next $v.Warn $Ver; return 0 }
  Show-AfterFailure 'run' $v.Code
  return 1
}

# --- main ------------------------------------------------------------------------------------------------------------
$prevConsole = $null
try { $prevConsole = [Console]::OutputEncoding; [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch { $prevConsole = $null }
$exitCode = 1
try {
  Write-Host 'G9 CRM 키트 설치 (PC → Cloud Shell) — 내부 매입 검토용, 외부 공유 금지'
  # 'none' (or '') leaves a variable off; names are lower case as bootstrap.sh writes them
  $Project = $Project.Trim().ToLowerInvariant()
  $AaaNormBucket = $AaaNormBucket.Trim().ToLowerInvariant(); if ($AaaNormBucket -eq 'none') { $AaaNormBucket = '' }
  $AaaVm = $AaaVm.Trim().ToLowerInvariant(); if ($AaaVm -eq 'none') { $AaaVm = '' }
  Test-Argument
  $script:approverList = Get-ApproverList
  $approverList = $script:approverList

  $gcloud = $null
  if (-not $Manual) {
    $gcloud = Find-Gcloud
    if (-not $gcloud) {
      Write-Bad 'gcloud(Google Cloud SDK)가 이 PC 에 없습니다 — 수동 방식(-Manual)으로 진행합니다.'
      Write-Note '자동 방식을 쓰려면 SDK 설치(https://cloud.google.com/sdk/docs/install) → 새 PowerShell 에서 gcloud.cmd auth login'
      $Manual = $true
    }
  }

  if ($Watch) {
    if (-not $gcloud) { throw '-Watch 는 gcloud 가 있어야 합니다(또는 Cloud Shell 에서: bash g9crm-install-run.sh watch)' }
    $exitCode = Invoke-Watch $gcloud
  } else {
    $kitItem = Find-Kit
    $ver = $kitItem.Name -replace $KitNameRe, '$1'
    Write-Step "키트: $($kitItem.FullName)"
    $sha = Get-Sha256 $kitItem.FullName
    Write-Note "SHA-256 $sha (앞 8자 $($sha.Substring(0, 8)))"
    Test-KitHash $kitItem $sha
    $envLines = Get-EnvLine $approverList

    Write-Step '설치 내용'
    Write-Note "프로젝트 $Project · 키트 v$ver"
    if ($WebhookMode -eq 'cloudrun') { Write-Note 'WhatsApp 웹훅: WEBHOOK_MODE=cloudrun (Cloud Run 중계 g9-crm-wa-relay — 없으면 만들고, 있으면 다시 배포)' }
    else { Write-Note 'WhatsApp 웹훅: 지난 설정 유지(WEBHOOK_MODE 없음)' }
    if ($approverList.Count -gt 0) { Write-Note ('승인자: ' + ($approverList -join ', ')) }
    else { Write-Note '승인자: Cloud Shell 계정(기본) — 처음 설치 때 APPROVERS 를 붙였다면 -Approvers 로 같게' }
    if ($AaaNormBucket) { Write-Note "AAA_NORM_BUCKET=$AaaNormBucket (문의·검색 시험 대역)" } else { Write-Note 'AAA_NORM_BUCKET 없음 — AAA 연결 전' }
    if ($AaaVm) { Write-Note "AAA_VM=$AaaVm (X5 출품 조회)" } else { Write-Note 'AAA_VM 없음 — X5 끔' }

    if ($Manual) {
      $exitCode = Invoke-Manual $kitItem $sha $envLines
    } else {
      $account = @(Get-GcloudOutput $gcloud @('config', 'get-value', 'account')) | Select-Object -Last 1
      if (-not $account -or $account -notmatch '@') {
        throw 'gcloud 에 로그인되어 있지 않습니다 — 먼저 PowerShell 에서 gcloud.cmd auth login (브라우저에서 프로젝트 소유자 계정으로 승인) 후 다시 실행하세요'
      }
      # a real call: an expired or revoked login, or an account without the project, stops here
      $projectId = $null
      try { $projectId = ((Get-GcloudOutput $gcloud @('projects', 'describe', $Project, '--format=json', '--quiet')) -join "`n" | ConvertFrom-Json).projectId } catch { $projectId = $null }
      if ($projectId -ne $Project) {
        throw ("gcloud 계정 $account 로 프로젝트 $Project 에 닿지 못했습니다 — 로그인이 만료됐거나 다른 계정입니다. gcloud.cmd auth login (프로젝트 소유자 계정) 후 다시 실행하세요. " +
          "gcloud 의 오류: gcloud.cmd projects describe $Project · 안 되면: " + (Get-SelfCommand '-Manual'))
      }
      Write-Note "gcloud 계정: $account · 프로젝트 $Project 확인 (Cloud Shell 도 이 계정의 것)"
      $go = $true
      if (-not $Yes) { $go = Read-YesNo '진행할까요? (Y/N)' }
      if ($go) { $exitCode = Invoke-Auto $gcloud $kitItem $sha $ver $envLines }
      else { Write-Note '그만둠 — 아무것도 올리지 않았습니다.'; $exitCode = 0 }
    }
  }
} catch {
  Write-Bad $_.Exception.Message
  $exitCode = 1
} finally {
  if ($prevConsole) { try { [Console]::OutputEncoding = $prevConsole } catch { $prevConsole = $null } }
}
exit $exitCode
