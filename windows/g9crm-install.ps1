<#
.SYNOPSIS
  G9 CRM 키트 0.8.x 를 PC 의 PowerShell 에서 설치 — WhatsApp 웹훅 Cloud Run 중계(WEBHOOK_MODE=cloudrun).

.DESCRIPTION
  내부 매입 검토용 — 외부 공유 금지.

  키트(g9-crm-kit-v0.8.*.tgz)의 SHA-256 을 확인한 뒤 사용자의 Cloud Shell 에 올리고(gcloud cloud-shell scp),
  Cloud Shell 에서 cloud/bootstrap.sh 를 WEBHOOK_MODE=cloudrun 으로 실행합니다(gcloud cloud-shell ssh).
  cloud/README.md 3장 · 9장의 Cloud Shell 명령과 같은 일을 합니다:
    rm -rf g9-crm-kit && tar xzf g9-crm-kit-v<버전>.tgz && WEBHOOK_MODE=cloudrun AAA_NORM_BUCKET=g9-g9auto-data AAA_VM=g9-collector bash g9-crm-kit/cloud/bootstrap.sh
  설치는 Cloud Shell 안에서 백그라운드로 돌아 PC 연결이 끊겨도 계속되고(로그 ~/g9crm-install.log), -Watch 로 이어 봅니다.
  비밀번호 · 토큰은 묻지도 저장하지도 않습니다. gcloud 로그인은 사용자가 직접(gcloud auth login, 브라우저).

  gcloud 가 없거나 자동 연결이 안 되면 -Manual: 키트 확인 → Cloud Shell 명령을 클립보드에 복사 → Cloud Shell 과
  키트 폴더를 엶 → Cloud Shell 메뉴 ⋮ → 업로드로 키트를 올리고 붙여넣기.

.PARAMETER Kit
  키트 파일 경로. 없으면 이 스크립트 폴더 · 현재 폴더 · 다운로드 · 다운로드\G9-cloud 에서 가장 높은 0.8.x 를 고릅니다.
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
  powershell -ExecutionPolicy Bypass -File .\g9crm-install.ps1 -ExpectedSha256 025c83d7
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\g9crm-install.ps1 -Watch
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\g9crm-install.ps1 -Manual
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

$KitNameRe = '^g9-crm-kit-v(0\.8\.\d{1,3})\.tgz$'
$Runner = 'g9crm-install-run.sh'
$CloudShellUrl = 'https://shell.cloud.google.com/?show=terminal'

function Write-Step([string]$Text) { Write-Host ''; Write-Host "== $Text" -ForegroundColor Cyan }
function Write-Bad([string]$Text) { Write-Host "!! $Text" -ForegroundColor Red }
function Write-Note([string]$Text) { Write-Host "   $Text" }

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

# --- the kit ---------------------------------------------------------------------------------------------------------
function Find-Kit {
  if ($Kit) {
    if (-not (Test-Path -LiteralPath $Kit -PathType Leaf)) { throw "키트 파일이 없습니다: $Kit" }
    $item = Get-Item -LiteralPath $Kit
    if ($item.Name -notmatch $KitNameRe) { throw "키트 파일 이름이 g9-crm-kit-v0.8.<번호>.tgz 가 아닙니다: $($item.Name)" }
    return $item
  }
  $downloads = Join-Path $HOME 'Downloads'
  $dirs = @($PSScriptRoot, (Get-Location).Path, $downloads, (Join-Path $downloads 'G9-cloud')) |
    Where-Object { $_ -and (Test-Path -LiteralPath $_ -PathType Container) } | Select-Object -Unique
  $found = @(foreach ($d in $dirs) { Get-ChildItem -LiteralPath $d -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -match $KitNameRe } })
  if ($found.Count -eq 0) {
    throw ("키트(g9-crm-kit-v0.8.*.tgz)를 찾지 못했습니다 — 찾은 곳: " + ($dirs -join ', ') + ". -Kit <경로> 로 정하세요")
  }
  return $found |
    Sort-Object @{ Expression = { [version]($_.Name -replace $KitNameRe, '$1') }; Descending = $true }, @{ Expression = { $_.LastWriteTime }; Descending = $true } |
    Select-Object -First 1
}

function Get-Sha256([string]$Path) { return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant() }

function Test-KitHash([string]$Sha) {
  if (-not $ExpectedSha256) {
    Write-Note '받은 SHA-256 과 위 값의 앞 8자를 비교하세요(-ExpectedSha256 <앞 8자> 로 주면 자동으로 확인).'
    return
  }
  if (-not $Sha.StartsWith($ExpectedSha256.ToLowerInvariant())) {
    throw "SHA-256 이 다릅니다 — 받은 값 $ExpectedSha256 · 이 파일 $($Sha.Substring(0, 16))… 키트를 다시 받으세요"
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
$RunnerTemplate = @'
#!/usr/bin/env bash
# g9crm-install-run.sh — PC 의 g9crm-install.ps1 이 만들어 Cloud Shell 홈에 올린 파일(비밀 값 없음).
#   bash g9crm-install-run.sh run     키트 확인(SHA-256 · 버전) → 풀기 → bootstrap 을 백그라운드로 → 로그 보기
#                                     (이미 돌고 있으면 새로 시작하지 않고 그 로그를 이어 봄)
#   bash g9crm-install-run.sh watch   돌고 있는(또는 끝난) 설치의 로그 · 결과
# 로그 ~/g9crm-install.log · 결과 코드 ~/g9crm-install.rc. 내부 매입 검토용 — 외부 공유 금지.
set -uo pipefail
cd "$HOME" || exit 1
KIT_FILE='__KIT_FILE__'
KIT_SHA='__KIT_SHA__'
KIT_VER='__KIT_VER__'
SELF="$HOME/g9crm-install-run.sh"
LOG="$HOME/g9crm-install.log"; PIDF="$HOME/g9crm-install.pid"; RCF="$HOME/g9crm-install.rc"

alive() {
  local pid
  pid="$(cat "$PIDF" 2>/dev/null)" || return 1
  [[ "$pid" =~ ^[0-9]+$ ]] && kill -0 "$pid" 2>/dev/null && grep -qa g9crm-install-run "/proc/$pid/cmdline" 2>/dev/null
}

inner() {
__ENV__
  echo "== $(TZ=Asia/Seoul date '+%Y-%m-%d %H:%M KST') g9crm-install: v$KIT_VER — WEBHOOK_MODE=${WEBHOOK_MODE:-(지난 설정 유지)} 프로젝트 $PROJECT"
  bash "$HOME/g9-crm-kit/cloud/bootstrap.sh"
  local rc=$?
  echo "$rc" > "$RCF"
  return "$rc"
}

summary() {
  grep -E '^== 완료|^WhatsApp 웹훅:|Meta 콜백 URL|개인정보처리방침 URL|앱 도메인|^다음: ' "$LOG" | tail -n 8
}

result() {
  local rc=""
  rc="$(cat "$RCF" 2>/dev/null)" || rc=""
  echo
  if [ "$rc" = 0 ]; then
    echo "== 설치 결과: 성공 (v$KIT_VER)"
    summary
    return 0
  elif [ -n "$rc" ]; then
    echo "!! 설치 결과: 실패(코드 $rc) — 위 로그의 '!!' 줄을 보세요. 같은 명령을 다시 실행하면 있는 것은 두고 이어서 합니다(cloud/README.md 3장 '실패했을 때')"
    return 1
  fi
  echo "!! 설치가 결과 없이 멈췄습니다(Cloud Shell 이 다시 시작됐을 수 있음) — 같은 명령을 다시 실행하세요"
  return 1
}

follow() {
  if alive; then
    echo "== 설치가 Cloud Shell 에서 돌고 있습니다(~/g9crm-install.log) — 이 창을 닫거나 연결이 끊겨도 계속됩니다"
    tail -n +1 --pid="$(cat "$PIDF")" -f "$LOG"
  elif [ -f "$LOG" ]; then
    tail -n 60 "$LOG"
  else
    echo "!! Cloud Shell 에 설치 기록이 없습니다 — 먼저 g9crm-install.ps1 로 설치를 시작하세요"
    return 2
  fi
  result
}

start() {
  if alive; then
    echo "== 이미 설치가 돌고 있습니다 — 새로 시작하지 않고 그 로그를 이어 봅니다"
    follow
    return $?
  fi
  [ -f "$KIT_FILE" ] || { echo "!! Cloud Shell 홈에 $KIT_FILE 이 없습니다 — 다시 올리세요"; return 3; }
  printf '%s  %s\n' "$KIT_SHA" "$KIT_FILE" | sha256sum -c --status || { echo "!! Cloud Shell 의 $KIT_FILE SHA-256 이 PC 의 값과 다릅니다 — 다시 올리세요"; return 3; }
  rm -rf g9-crm-kit && tar xzf "$KIT_FILE" || { echo "!! 키트를 풀지 못했습니다: $KIT_FILE"; return 4; }
  local ver
  ver="$(cat g9-crm-kit/cloud/VERSION 2>/dev/null)" || ver=""
  [ "$ver" = "$KIT_VER" ] || { echo "!! 키트 안의 버전(${ver:-없음})이 파일 이름(v$KIT_VER)과 다릅니다"; return 4; }
  echo "== 키트 확인: $KIT_FILE · SHA-256 ${KIT_SHA:0:16}… · v$ver"
  rm -f "$RCF"; : > "$LOG"
  setsid nohup bash "$SELF" inner >> "$LOG" 2>&1 < /dev/null &
  echo "$!" > "$PIDF"
  sleep 1
  follow
}

case "${1:-run}" in
  run) start ;;
  watch) follow ;;
  inner) inner ;;
  *) echo "사용: bash g9crm-install-run.sh run|watch"; exit 2 ;;
esac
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

function Show-AfterFailure {
  Write-Note 'Cloud Shell 연결이 끊긴 것이면 설치는 Cloud Shell 에서 계속됩니다 — 이어 보기:'
  Write-Note '  powershell -ExecutionPolicy Bypass -File .\g9crm-install.ps1 -Watch'
  Write-Note '설치가 실패한 것이면 위 로그의 !! 줄을 보고 같은 명령으로 다시 실행하세요(있는 것은 그대로 두고 이어서 함).'
  Write-Note '자동 연결(gcloud cloud-shell)이 안 되면: powershell -ExecutionPolicy Bypass -File .\g9crm-install.ps1 -Manual'
}

function Show-Next {
  Write-Step '다음 (cloud/README.md 10장 순서)'
  Write-Note '1. 위 Meta 콜백 URL · 앱 도메인(run.app 주소)을 적어 둡니다.'
  Write-Note '2. Meta 개발자 앱: Facebook 로그인(비즈니스) › 설정 — 유효한 OAuth 리디렉션 URI https://<중계 주소>/ · JavaScript SDK 허용 도메인 https://<중계 주소> → 구성(WhatsApp Embedded Signup)'
  Write-Note '3. CRM VM 에서: sudo g9crm cred set wa-hook → sudo g9crm wa app <앱 ID> <설정 ID> → sudo g9crm privacy'
  Write-Note '   (접속: gcloud compute ssh g9-crm --zone asia-northeast3-a --tunnel-through-iap)'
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
  Show-Next
  return 0
}

function Invoke-Watch([string]$Gcloud) {
  Write-Step 'Cloud Shell 의 설치 로그 이어 보기'
  $rc = Invoke-GcloudShown $Gcloud @('cloud-shell', 'ssh', '--authorize-session', "--command=bash $Runner watch")
  if ($rc -eq 0) { Show-Next } else { Show-AfterFailure }
  return $rc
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
          Write-Note '처음이면 SSH 키 만들기 · 호스트 키 저장 질문에 답했는지 확인하세요. 안 되면 -Manual 로.'
          return $rc
        }
      }
    } finally { Pop-Location }

    Write-Step 'Cloud Shell 에서 설치 시작 — 10~20분 (설치는 Cloud Shell 안에서 돌아 이 창을 닫아도 계속됨)'
    $rc = Invoke-GcloudShown $Gcloud @('cloud-shell', 'ssh', '--authorize-session', "--command=bash $Runner run")
    if ($rc -eq 0) { Show-Next } else { Show-AfterFailure }
    return $rc
  } finally {
    Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue
  }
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
  $approverList = Get-ApproverList

  $gcloud = $null
  if (-not $Manual) {
    $gcloud = Find-Gcloud
    if (-not $gcloud) {
      Write-Bad 'gcloud(Google Cloud SDK)가 이 PC 에 없습니다 — 수동 방식(-Manual)으로 진행합니다.'
      Write-Note '자동 방식을 쓰려면 SDK 설치(https://cloud.google.com/sdk/docs/install) → 새 PowerShell 에서 gcloud auth login'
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
    Test-KitHash $sha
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
        throw 'gcloud 에 로그인되어 있지 않습니다 — 먼저 PowerShell 에서 gcloud auth login (브라우저에서 프로젝트 소유자 계정으로 승인) 후 다시 실행하세요'
      }
      Write-Note "gcloud 계정: $account (Cloud Shell 도 이 계정의 것)"
      $go = $true
      if (-not $Yes) { $go = (Read-Host '진행할까요? (Y/N)') -match '^(y|yes|예|네)$' }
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
