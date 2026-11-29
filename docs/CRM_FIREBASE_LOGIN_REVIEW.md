# CRM 화면 전용 주소 · Google 로그인 검토 — ERP · STUDIO 와 같은 Firebase 방식

| 항목 | 내용 |
| --- | --- |
| 문서 | CRM_FIREBASE_LOGIN_REVIEW 1.0 (2026-10-25) — PRD §3 R17, 확인 사항 Q159~Q164 |
| 요청(원문 그대로) | "erp, studio와 동일한 방식으로 firebase URL 로그인 방식 검토" |
| 기준 | CRM 키트 0.12.5(`c9249b6`) · AUTOMOTIVE-ERP 키트 v0.3.0(가지 `claude/practical-hypatia-y6qjh2` — `2224fd6` 토큰 확인 · `df50770` 화면 로그인 · `910ff12` 키트 · `b71076b` 돌아오는 주소 안내) · Catalogue-STUDIO(가지 `claude/eager-hamilton-7e1mkv`, `16bd6a6`) |
| 근거 | CRM: `cloud/apps_script/{Code.gs, Index.html}` · `cloud/bootstrap.sh`(중계 `g9-crm-wa-relay` · 방화벽) · `packages/agent/src/cloud/bridge.ts`(`checkRequest`) · `packages/agent/src/cli.ts`(`cloud-sync`). ERP: `docs/review/전용URL-접속-검토.md` §8(G안) · `deploy/gcp/README.md` 6-4 · `deploy/gcp/web_firebase.sh` · `apps/ledger-api/src/auth.rs`. STUDIO: `web/admin/src/components/App.tsx` · `web/functions/src/{core,members}.ts` · `web/shared/src/model.ts` |
| 등급 | 내부 매입 검토용 — 외부 공유 금지 |
| 데이터 | 실제 고객 · 메시지 · 계정 목록 · 버킷 내용 · 배포 주소는 보지 않음. 이 문서의 주소 · 계정은 ERP 문서에 이미 적힌 것과 예시뿐 |
| 상태 | **구현됨 — 키트 0.12.7(2026-10-25, PRD §3 D33).** Q159~Q164 는 권장 기본값으로 결정. 이 문서와 다른 점: 웹 API 포트 8794(8792 는 `wa-connect`) · 중계의 출발 태그 `g9-crm-web-run`(`g9-crm-web` 은 웹훅 도메인 방식의 VM 대상 태그) · 설치 승인자는 계정 표에 넣지 않고 `APPROVERS` 로. 운영 안내는 `cloud/README.md` 23장. (이 아래는 검토 당시 그대로) |

---

## 0. 결론

**권장 — G안(ERP 키트 v0.3.0 과 같은 구성): `https://g9-crm.web.app` + Google 로그인 + 등록 계정만, 자료는 `/api` 만 Cloud Run 을 거쳐 CRM VM 으로.**

- **주소 하나**로 PC · 휴대폰에서 연다(홈 화면에 추가). 이름이 이미 쓰였으면 `g9auto-crm.web.app`.
- **같은 Firebase 프로젝트 `g9auto`** 를 쓴다. ERP 키트 v0.3.0 첫 배포(2026-10-25)로 이 프로젝트에 Firebase · Google 로그인이 켜졌다(ERP 문서 기준 — CRM 키트가 다시 확인). CRM 은 Hosting 사이트 하나와 Cloud Run 중계 하나만 더한다.
- **로그인은 STUDIO 관리 화면 · ERP 와 같다.** Firebase Authentication 의 Google 로그인을 쓴다. 팝업으로 열고, 팝업이 막히면 전체 화면 이동으로 바꾼다.
- **들어오는 계정은 CRM 이 정한다.** 지금처럼 운영자 계정 하나(`CRM_CLOUD_APPROVERS`)로 시작한다. 직원 역할은 Q160 에서 정한다.
  - VM 은 요청마다 토큰을 확인한다. 서명, 프로젝트(`g9auto`), 만료, 확인된 이메일, Google 로그인인지를 본다.
  - 이 확인은 DB 를 읽기 전에 한다.
- **CRM VM 은 지금처럼 외부 IP 가 없다.** 중계(태그 `g9-crm-web`)에서 오는 포트 하나만 더 연다.
- **요청이 빨라진다.** 지금은 VM 의 다음 회차(최대 30초)를 기다린다. 새 길에서는 곧바로 처리한다.
- **화면은 그대로 쓴다.** `Index.html` 의 서버 호출은 `call()` 한 곳이고 함수는 6개다. 같은 파일이 Apps Script 와 전용 주소 두 길에서 돈다.
- **비용은 0원 근처다**(ERP 와 같은 무료 구간). IAP 터널 · VM 관리 화면(127.0.0.1:8765)은 관리용 예비 길로 그대로 둔다.

| 안 | 한 줄 | 판정 |
| --- | --- | --- |
| **G. ERP 방식** — Hosting + Google 로그인 + Cloud Run 중계 + VM API | ERP · STUDIO 와 같은 로그인. 요청이 곧바로 처리되고 직원을 더할 수 있음 | **◎ 권장** |
| S. STUDIO 함수 방식 — Hosting + Google 로그인 + Cloud Run 앱이 버킷을 읽고 씀 | VM 에 새 입구가 없음. 대신 요청은 여전히 최대 30초이고, 버킷을 읽고 쓰는 공개 서비스가 하나 생김 | ○ 대안(3장) |
| A. 지금 그대로 — Apps Script 웹 앱 | 바꿀 것 없음. 운영자 한 사람만 쓰고, 계정이 여럿 로그인된 브라우저에서는 불편함 | △ 전환 기간의 예비 길 |

결정 전에는 만들지 않는다. 확인 사항은 Q159~Q164 이다(6장).

## 1. 지금 CRM 화면 — 구조와 한계

```
[운영자 브라우저] https://script.google.com/macros/s/…/exec   (실행 사용자 「나」 · 액세스 「나만」)
   │ google.script.run — getState · submitRequest · requestResult · getTest · getThumbs · getThumbPack
   ▼
[Apps Script Code.gs]  운영자의 OAuth 토큰으로 CRM 버킷을 읽고 씀(UrlFetchApp → GCS JSON API)
   │ 읽기: state/*.json 11종(메타데이터 11회 + 바뀐 파일만 본문) · state/tests/ · state/thumbs/ · thumbs/
   │ 쓰기: requests/<id>.json(actor = 이 화면이 적는 운영자 이메일)
   ▼
[CRM 버킷]  ◀── g9-crm-sync(crm cloud-sync, 30초마다): 상태 파일을 바뀔 때만 올림 · requests/ 를 처리하고 <id>.done.json
               요청의 actor 가 CRM_CLOUD_APPROVERS 에 있어야 처리(checkRequest — 종류 · 칸을 모두 다시 검사)
```

| 한계 | 내용 | 근거 |
| --- | --- | --- |
| 한 사람만 | 「나만」이라 배포한 운영자 계정만 연다. 직원에게 열려면 「Google 계정이 있는 모든 사용자」와 사용자별 확인이 필요하다. 그런데 개인 계정 Apps Script 는 「나」로 실행하면 다른 사용자의 이메일을 확실히 알 수 없다. 「사용자」로 실행하면 직원마다 버킷 권한과 범위 승인이 필요하다 | `Code.gs` 머리 주석 · ERP 검토 §6-2 와 같은 판단 |
| 요청이 느림 | [승인] 등은 버킷에 파일을 쓰고 VM 의 다음 회차(30초)를 기다린다. 화면은 5초마다 결과를 읽는다. 버튼을 누르고 결과가 오기까지 몇 초에서 30초 넘게 걸린다 | `cli.ts` `--interval 30` · `Index.html` `POLL_MS` 5000 |
| 계정이 여럿인 브라우저 | 휴대폰 · PC 에 업무 계정과 개인 계정이 함께 로그인돼 있으면 Apps Script 웹 앱이 다른 계정으로 열리거나 권한 오류가 난다(Apps Script 의 알려진 제약). 지금은 운영자 계정 창에서 열어야 한다 | Apps Script 동작 |
| 할당량(추정) | 보이는 탭 하나가 30초마다 상태를 읽는다. 한 번에 메타데이터 11회와 바뀐 본문을 받으므로 시간당 약 1,320회 이상이다. 개인 계정의 하루 UrlFetch 한도는 20,000회라 화면을 15시간 남짓 열어 두면 닿을 수 있다(숨은 탭은 읽지 않음). 아직 닿았다는 보고는 없다 | `Code.gs` `getState` · `Index.html` `REFRESH_MS` · Apps Script 할당량 표 |
| 주소 | `script.google.com/macros/s/<긴 id>/exec` — 새 배포를 만들면 바뀐다(배포 관리로 판만 올려야 함) | `?diag` 안내 문구 |

좋은 점도 있다. 로그인 안 한 요청이 Google 경계에서 막혀 VM 에 오지 않는다. 또 VM 이 멈춰도 마지막 상태 파일을 볼 수 있다. G안에서도 이 두 가지를 어떻게 다루는지 4-6 · 4-9 에 적었다.

## 2. ERP · STUDIO 는 어떻게 하나

| 항목 | STUDIO(웹 플랫폼) | ERP(키트 v0.3.0 · 결정 #32 · G안) |
| --- | --- | --- |
| 프로젝트 | 웹 전용 Firebase 프로젝트 `g9autotraders-web`. 원장이 있는 `g9auto` 와 일부러 나눔 | **`g9auto`** 에 Firebase 를 더함(새 프로젝트 아님). Hosting → Cloud Run 연결은 같은 프로젝트 안에서만 되고, VM 이 여기 있음 |
| 화면 | Hosting 사이트 3개(공개 · 관리 `g9autotraders-admin.web.app` · 고객 페이지) | Hosting `g9-erp.web.app`(화면 앱 정적 파일 · 보안 머리글 · CSP) |
| 로그인 | Firebase Auth Google — 팝업(`select_account`), 막히면 전체 화면 이동 | 같음. 자기 주소에서 로그인(`/__/auth/handler`) — 돌아오는 주소를 OAuth 클라이언트에 등록 |
| 회원 · 역할 | Firestore `members/{이메일}` — owner · editor · approver · viewer. 배포 값 `OWNER_EMAILS` 가 첫 소유자 | ERP DB `core.app_user`(이메일 · 역할 admin · office · field · 활성) — `erp user add … --no-password` |
| 자료 · 쓰기 | 브라우저는 Firestore 읽기만(규칙). 쓰기는 Cloud Functions(callable)가 신원(`email_verified`) · 역할 · 입력을 다시 확인하고 감사 기록(`audit`)을 남김 | `/api/v1/*` + `Authorization: Bearer <ID 토큰>` → Hosting rewrite → Cloud Run `g9-erp-api`(caddy — `/api/v1/*` 만, 쿠키 지움, 비밀번호 로그인 403, 그 밖 404) → Direct VPC egress(태그 `g9-erp-web`) → VM :80 → ledger-api |
| 토큰 확인 | Functions 가 자동(callable) + `email_verified` | RS256 · JWKS(kid, 모르는 kid 면 다시 받음 · max-age 60초~24시간) · iss `https://securetoken.google.com/g9auto` · aud `g9auto` · exp/iat 여유 60초 · `email_verified` · `firebase.sign_in_provider = google.com` → 활성 직원 · 역할을 **요청마다** DB 에서 |
| 예비 길 | — | IAP 터널 + 비밀번호 로그인(관리용) |
| 설치 | Cloud Shell 웹 설치 키트(`deploy_web.sh`) | `erp upgrade --web firebase` — Firebase CLI 없이 REST 로 Hosting 배포(`deploy_hosting.mjs`) |

ERP 첫 배포(2026-10-25)에서 확인된 것: 화면이 자기 주소에서 로그인하므로 OAuth 클라이언트 「Web client (auto created by Google Service)」에 `https://<사이트>.web.app/__/auth/handler` 를 **콘솔에서** 등록해야 한다. 빠지면 Google 화면이 `Error 400: redirect_uri_mismatch` 를 보인다. API 로는 등록할 수 없다. CRM 도 같은 일을 한 번 해야 한다(4-8 ①).

## 3. 방안 비교

| 항목 | A. 지금(Apps Script) | **G. ERP 방식(권장)** | S. STUDIO 함수 방식 |
| --- | --- | --- | --- |
| 주소 | `script.google.com/macros/s/…/exec` | **`g9-crm.web.app`** | `g9-crm.web.app` |
| 로그인 | 브라우저의 Google 로그인(배포 계정만) | Firebase Auth Google(ERP · STUDIO 와 같음) | 같음 |
| 계정 목록 | `CRM_CLOUD_APPROVERS` | CRM DB 의 웹 사용자 표(처음 값 = `CRM_CLOUD_APPROVERS`) | 같은 표, 또는 Firestore(STUDIO 처럼) |
| 자료 길 | Apps Script → 버킷 상태 파일 | Hosting → Cloud Run(caddy) → **CRM VM API**(지금 만드는 상태 JSON 그대로) | Hosting → **Cloud Run 앱(Code.gs 를 옮긴 것)** → 버킷 상태 파일 |
| 요청 반영 | VM 다음 회차(최대 30초) + 5초 폴링 | **곧바로**(1~2초) | 최대 30초(지금과 같음) |
| VM 변경 | 없음 | 리스너 하나 · 토큰 확인 · 사용자 표 · 방화벽 규칙 하나 | 없음 |
| 새 공개 면 | 없음 | `/api/v1/*`(토큰 없으면 DB 전에 401) | Cloud Run 앱(토큰 없으면 401) — 이 앱이 **버킷 읽기 · 쓰기 권한**을 가짐 |
| 새로 빌드하는 것 | 없음 | 화면 정적 파일(키트를 만들 때) | 화면 + Node 앱 이미지(Cloud Build · Artifact Registry) |
| 직원 여러 명 | 어려움 | 명령 한 줄 | 명령 한 줄 |
| VM 이 멈추면 | 마지막 상태가 보임 | 화면에 「VM 응답 없음」(Apps Script 를 예비로 두면 거기서 마지막 상태) | 마지막 상태가 보임 |
| 월 비용 | 0원 | ≈0원 | ≈0원 |

**G 를 권장하는 이유.**
1. 소유자 원문이 「ERP · STUDIO 와 동일한 방식」이다. G 는 ERP 와 구성 · 이름 · 설치 순서 · 운영자 할 일이 같고, 로그인 화면은 STUDIO 와 같다.
2. 요청이 곧바로 처리된다. 승인 · 마킹 · 사진 요청이 30초씩 기다리지 않는다.
3. 공개 서비스(Cloud Run)는 권한 없는 중계(caddy)뿐이다. 버킷 · DB 권한은 VM 에만 있다.
   - S 는 공개 Cloud Run 앱이 고객 메시지 사본이 든 버킷을 읽고 쓰는 권한을 가진다. 그 앱에 결함이 있으면 노출 범위가 버킷 전체다.
   - G 의 중계에는 아무 권한이 없다.
4. 0.12.5 에서 두 프로세스가 보내는 차례를 맞추느라 문의별 잠금을 넣었다. G 는 요청을 지금의 처리 프로세스(`g9-crm-sync`) 안에서 차례로 처리해, 새 경쟁을 만들지 않는다(4-3).

**S 가 나은 경우.** VM 에 들어오는 길을 하나도 더하고 싶지 않을 때다. CRM VM 은 이미 WhatsApp · Telegram 중계(`g9-allow-wa-relay`, tcp:8791 ← 서울 서브넷)를 받고 있다. G 가 더하는 규칙은 그보다 좁다(출발 태그 하나 · 포트 하나).

## 4. 권장 G안 상세

### 4-1. 구성

```
[운영자 · 직원 PC · 휴대폰 브라우저]
   │ https://g9-crm.web.app          (Firebase Hosting — CRM 화면 정적 파일 · Google 인증서 · 보안 머리글 · CSP)
   │   └ 로그인: Firebase Authentication(Google — 팝업, 막히면 이동) → ID 토큰(1시간, SDK 가 자동 갱신)
   │ /api/v1/** 요청마다 Authorization: Bearer <ID 토큰> · 식별자는 모두 POST 본문에(주소에 싣지 않음)
   ▼ Hosting rewrite(/api/** → Cloud Run, asia-northeast3)
[Cloud Run g9-crm-api · 서울]  caddy:2.11.2-alpine 중계 — /api/v1/* 만(그 밖 404) · 쿠키 지움 · 본문 64 KiB · 60초 ·
   │                             gen2 · min 0 · max 3 · 서비스 계정 g9-crm-web(권한 없음) · 공개 호출(Hosting 이 부르므로)
   │ Direct VPC egress(private-ranges-only) · 네트워크 태그 g9-crm-web
   ▼ 방화벽 g9-crm-allow-web-run: tcp:8792 ← 출발 태그 g9-crm-web → 대상 태그 g9-crm (800 — 차단 규칙 g9-deny-ingress 900 앞)
[CRM VM g9-crm :8792 — g9-crm-sync 의 웹 API 리스너(내부 IP · /api/v1/* 만 · 그 밖 404)]
   ① 토큰 확인(DB 전에): RS256 · Google JWKS · iss/aud g9auto · exp/iat 60초 · email_verified · sign_in_provider google.com
   ② 이메일 → 웹 사용자 표(활성 · 역할) — 없거나 꺼졌으면 403 「등록되지 않은 Google 계정입니다」
   ③ Apps Script 와 같은 6가지 일 — 상태 JSON 은 지금 버킷에 올리는 것과 같은 것, 요청은 같은 검사(checkRequest) · 같은 처리
```

- 화면 정적 파일에는 자료가 없다. 고객 · 메시지 · 바이어는 모두 `/api` 로만 온다.
- 이름은 ERP 와 짝을 맞췄다. 사이트 `g9-crm`, 중계 `g9-crm-api`, 태그 `g9-crm-web`, 방화벽 `g9-crm-allow-web-run`.
- `8792` 는 예시다. 지금 중계가 쓰는 8791 과 겹치지 않는 포트를 구현 때 정한다.

### 4-2. ERP · STUDIO 와 다른 점

| 다른 점 | 이유 |
| --- | --- |
| Firebase 프로젝트는 ERP 와 **같은 `g9auto`**(STUDIO 의 `g9autotraders-web` 아님) | VM · 버킷 · 중계가 `g9auto` 에 있다. CRM 은 고객 개인정보를 다루므로 공개 웹 프로젝트와 섞지 않는다(STUDIO 의 분리 원칙). Firebase · Google 로그인은 ERP 가 이미 켰다 |
| Firebase 로그인 사용자는 ERP 와 함께 쓰지만, **들어오는 계정은 따로 정함** | 같은 프로젝트라 ERP 사이트에서 받은 토큰도 서명 · 대상이 맞는다. 문을 정하는 것은 각 시스템의 계정 목록이다. ERP 직원으로 등록됐다고 CRM 에 들어오지 않고, 그 반대도 같다 |
| 사이트는 ERP 와 **따로**(`g9-crm.web.app`) — ERP 사이트의 `/crm` 아님 | 출처(origin)가 다르면 한쪽 화면의 결함이 다른 쪽 로그인 상태를 읽지 못한다. 로그인은 각 사이트에서 한 번씩(Google 계정 고르기 한 번) |
| 자료는 Firestore 가 아니라 **VM 의 지금 상태 JSON** | 상태 파일 11종은 이미 개인정보를 줄인 사본이다(메시지 원문은 VM DB 밖으로 안 나가고, 전체 번호는 ERP 바이어와 거기 이어진 고객만 — Q91). 화면도 이미 이 모양을 읽는다. 새 사본 · 새 저장소를 만들지 않는다 |
| 요청 처리는 **지금 프로세스 안에서** | 웹 요청도 버킷의 `requests/<id>.json` 과 같은 모양으로 지금의 처리 순서에 넣고, 바로 한 회차를 돌린다. 두 화면(Apps Script · 전용 주소)의 요청이 한 줄로 처리된다 |
| 요청의 `actor` 는 **토큰이 증명한 이메일** | 지금은 Apps Script 가 적은 값을 믿는다(버킷에 쓸 수 있는 계정이 정해져 있어서). 새 길에서는 VM 이 확인한 신원을 적는다. 전용 주소로 온 요청에는 `via: "web"` 를 남긴다 |
| 비밀번호 길 없음 | CRM 에는 원래 웹 비밀번호 로그인이 없다. 예비 길은 Apps Script 화면(병행 기간)과 IAP 터널의 VM 관리 화면이다 |

### 4-3. VM 에서 바뀌는 것

| 곳 | 바꿀 것 |
| --- | --- |
| `crm cloud-sync` | `--web <포트>`(키트가 켬)일 때 VM 내부 IP 에 웹 API 리스너를 연다(방화벽이 출발 태그 `g9-crm-web` 만 들이고, 다른 VM 은 차단 규칙 900 에 막힘). 같은 프로세스라 요청 처리 · 상태 파일 만들기와 차례가 섞이지 않는다 |
| 웹 API | 모두 `POST` + JSON 본문. 식별자(VIS · 작업 번호 · 요청 번호)를 주소에 싣지 않는다. 모든 응답에 `Cache-Control: no-store` 를 붙여 Hosting CDN 에 남지 않게 한다 |
| ↳ `state` | `getState(have)` 와 같은 답. `files`(판 · 시각 · 크기) · `unchanged` · 바뀐 파일 본문. 판은 VM 이 마지막으로 만든 본문의 해시로 한다 |
| ↳ `requests` | `submitRequest` 와 같은 검사 → `requests/<id>.json` 을 쓰고 회차를 곧바로 깨움 → `{id}`. 요청 하나가 회차 하나를 기다리게 하지 않는다. 문의 시험은 최대 120초인데 Hosting → Cloud Run 은 60초에 끊기므로, 답은 늘 `{id}` 이고 결과는 따로 읽는다 |
| ↳ `result` · `test` · `thumbs` · `thumb-pack` | `requestResult` · `getTest` · `getThumbs` · `getThumbPack` 과 같다. VM 이 지금 버킷에 쓰는 같은 파일을 읽어 그대로 돌려준다(새 저장소 없음) |
| ↳ `me` | 로그인 확인 — `{email, role}` |
| 토큰 확인 | ERP `auth.rs` 의 규칙을 TypeScript 로 옮긴다. `node:crypto` 만 쓰고 새 패키지는 없다. JWKS 는 `securetoken@system.gserviceaccount.com` 공개키를 캐시(max-age)한다. 토큰 실패가 이어지면 늦춰 답한다. 토큰 · 이메일 전체는 로그에 남기지 않는다(종류 · 결과 코드만) |
| 웹 사용자 표 | 마이그레이션(번호는 구현 때): `crm_web_users(email, role, active, created_at, updated_at)`. 처음에는 `CRM_CLOUD_APPROVERS` 계정을 `approver` 로 넣는다. 역할은 요청마다 읽으므로, 끄면 다음 요청부터 막힌다 |
| `g9crm` | `sudo g9crm web` — 주소 · 상태 · ⑦ 확인. `sudo g9crm web user list` · `add <Google 이메일> <역할>` · `off <이메일>`. `sudo g9crm status` 에 「웹: 켬 — g9-crm.web.app」 한 줄 |
| 웹훅 caddy | 그대로 둔다(8791). 웹 API 는 caddy 를 거치지 않아, 웹훅을 꺼도(`WEBHOOK_MODE=off` — caddy 꺼짐) 전용 주소는 돈다 |

### 4-4. 화면에서 바뀌는 것

| 곳 | 바꿀 것 |
| --- | --- |
| `call()` | `google.script.run` 이 있으면 지금처럼 쓰고, 없으면 `fetch('/api/v1/…', {Authorization: Bearer})` 로 보낸다. 함수 6개의 이름 · 인자 · 답은 그대로다. 같은 `Index.html` 이 두 길에서 돈다 |
| 로그인 | 「Google 계정으로 로그인」 단추(STUDIO 관리 화면과 같은 동작 — `select_account`, 팝업이 막히면 이동). 토큰은 자동으로 갱신한다. [로그아웃] 을 둔다. 401 이면 로그인 화면으로 가고, 403 이면 「등록되지 않은 Google 계정입니다」(자료는 한 줄도 오지 않음)를 보인다 |
| Firebase SDK | 인증 모듈만 키트를 만들 때 한 파일로 묶는다(같은 출처). 외부 CDN 스크립트를 쓰지 않는다. Cloud Shell 에서는 빌드하지 않는다(ERP 와 다른 점 — Node 판 문제가 없음) |
| CSP · 머리글 | 인라인 스크립트를 키트를 만들 때 파일로 떼어 `script-src 'self' https://apis.google.com` 로 둔다. `connect-src` 는 같은 출처와 Google 로그인 API 둘(`identitytoolkit.googleapis.com` · `securetoken.googleapis.com`)이다. 썸네일은 `img-src data:` 로 연다. Hosting 머리글은 ERP 와 같다(`X-Frame-Options SAMEORIGIN` · `Cross-Origin-Opener-Policy same-origin-allow-popups` · `nosniff` · `Referrer-Policy no-referrer`) |
| 표시 | 화면 아래 「내부 매입 검토용 — 외부 공유 금지」는 그대로 둔다. 요약에 접속 길(Apps Script · 전용 주소)과 로그인 계정을 보인다 |

### 4-5. 계정 · 역할 (Q160)

| 역할 | 할 수 있는 것 | 비고 |
| --- | --- | --- |
| `approver` | 모든 화면 · 모든 요청. 발송 [승인] · [반려]도 할 수 있다 | 지금 `CRM_CLOUD_APPROVERS` 와 같다 — **처음에는 운영자 계정 하나** |
| `staff` | 모든 화면과 요청. 단, 발송 승인 · 반려는 못 한다(만든 초안은 승인 대기에 올라감) | 직원을 더할 때 |
| `viewer` | 보기만 한다(요청 없음) | 필요할 때 |

- 어느 역할이든 화면에 보이는 개인정보(고객 이름 · 대화 · ERP 바이어의 전체 번호 — Q91)를 본다. 가린 화면이 필요하면 상태 파일을 따로 만들어야 하는데, 이 검토에는 넣지 않았다.
- 역할을 강제하는 곳은 VM 이다(요청 종류 → 역할). 화면은 단추를 숨기기만 한다.
- STUDIO 의 owner(회원 관리)에 해당하는 것은 `sudo g9crm web user …` 명령이다(VM 관리자만).

### 4-6. 보안

- **로그인 전 요청도 VM 까지 온다**(ERP 와 같은 약점). 다음으로 줄인다.
  - ① 토큰 확인을 맨 앞에 둔다. 실패하면 DB 조회 없이 401 · 403 으로 답한다.
  - ② 중계는 `/api/v1/*` 만 넘긴다. 경로 변형(`..` · `%2f` · 대소문자)은 시험으로 막는다.
  - ③ Cloud Run 은 최대 3 인스턴스로 두고, 토큰 실패가 이어지면 늦춰 답한다.
  - ④ 나중에 Firebase App Check 를 더할 수 있다.
- **Apps Script 보다 넓어진다.** 지금은 로그인 안 한 요청이 Google 경계에서 끝난다. G 는 Google 로그인이라는 문은 같지만, 그 문을 VM 의 코드가 지킨다. 이 차이를 받아들이는 것이 Q159 의 실질이다.
- **같은 프로젝트의 토큰.** ERP 사이트에서 받은 토큰도 CRM API 의 서명 · 대상 확인을 통과한다. 그래서 CRM 의 계정 목록이 문이다. 두 사이트 모두 외부 스크립트를 싣지 않아 토큰이 샐 길을 줄인다(CSP).
- **CDN 캐시 금지.** 개인정보가 든 답은 모두 `no-store` 로 보낸다. Hosting 은 Cloud Run 으로 넘길 때 `__session` 이외의 쿠키를 지우고, CRM 은 쿠키를 쓰지 않는다.
- **로그.** 식별자는 주소에 싣지 않는다. 그래서 Cloud Run 요청 로그에는 `/api/v1/state` 같은 경로 · 상태 코드만 남는다.
  - 토큰 · 이메일 · VIS · 출품 키 · 메시지는 VM 로그에도 남기지 않는다(지금 규칙 그대로).
  - 감사 기록(누가 승인했나)은 지금처럼 DB 의 결정 기록에 남는다.
- **경매장 사진.** 썸네일은 지금처럼 로그인한 화면에서 보기만 한다. 공개 주소 · 캐시 · 내려받기 링크는 만들지 않는다.
- **발송은 그대로다.** 승인해도 VM 설정(`WA_SEND_ENABLED` · `TG_SEND_ENABLED`)을 따른다. 승인 관문(24시간 창 · 동의 · 계좌 확인)은 바뀌지 않는다.
- **승인 때 다시 로그인(Q164).** 휴대폰을 잃었을 때 열린 화면으로 승인되는 것을 막고 싶으면 쓴다. 승인 · 반려에만 「최근 n분 안 로그인」(토큰의 `auth_time`)을 요구할 수 있다. 기본은 ERP 와 같이 하지 않는다(Google 계정 2단계 인증에 맡김).
- **운영자가 하는 것.** OAuth 클라이언트에 돌아오는 주소를 등록하고, 계정을 더한다. 비밀은 없다. Firebase 웹 설정의 API 키는 공개 값이다.

### 4-7. 비용

**0원 근처**(ERP 와 같은 어림).
- Hosting: 저장 10 GB 와 하루 전송 360 MB 가 무료다.
  - 화면은 약 0.5 MB 이고, 처음 받은 뒤 캐시된다.
  - 상태는 바뀐 파일만 압축해 받는다.
- Cloud Run: min 0 이라 요청이 있을 때만 돈다. 월 무료 사용량 안이다.
- Firebase Auth 의 Google 로그인은 무료 범위다.
- Direct VPC egress 는 같은 리전 안이고 커넥터가 없다.
- 하루 전송이 360 MB 를 넘는 경우(큰 메시지 로그가 30초마다 바뀌는 경우 등)는 넘은 만큼 GB 당 약 US$0.15 이다.

### 4-8. 운영자 할 일 (처음 한 번 · 약 10분)

0. ERP 키트 v0.3.0 을 설치했다면 Firebase 추가와 Google 로그인 켜기는 이미 끝났다. 아니면 ERP `deploy/gcp/README.md` 6-4 의 1 · 2 를 먼저 한다. 키트가 확인하고, 안 돼 있으면 자원을 만들기 전에 멈춘다.
1. Google Cloud 콘솔 › API 및 서비스 › 사용자 인증 정보 › **「Web client (auto created by Google Service)」** › 승인된 리디렉션 URI › 추가 → `https://g9-crm.web.app/__/auth/handler` › 저장.
   - 반영에 5분에서 몇 시간 걸린다.
   - 사이트 이름이 쓰였으면 키트가 찍는 실제 주소로 등록한다.
2. Cloud Shell: 키트를 올리고 `WEB_MODE=firebase` 를 붙여 bootstrap 을 실행한다. 처음의 `APPROVERS=` 도 같이 붙인다.
   - 끝에 `WEB_URL=https://g9-crm.web.app` 과 확인 결과가 찍힌다: 화면 200 · `/api/v1/me` 401(로그인 전 — 정상) · 돌아오는 주소 등록 여부.
   - 설정은 VM 메타데이터에 기억해, 다음 bootstrap 도 켠 채로 맞춘다(`WEBHOOK_MODE` 와 같은 방식).
3. (직원이 생기면) VM 에서 `sudo g9crm web user add <Google 이메일> staff`.
4. 휴대폰 · PC 에서 주소를 열고 → Google 로그인(운영자 계정) → 홈 화면에 추가한다.

### 4-9. 한계 · 위험

- **VM 이 멈추면 전용 주소는 비어 보인다.** 지금 Apps Script 는 마지막 상태 파일을 보였다. 병행 기간에는 Apps Script 가 예비 길이다. 버킷 상태 파일도 계속 올린다(Q161).
- **첫 요청이 늦다.** 쉬던 Cloud Run 은 첫 요청이 1~2초 늦다(min 0). 거슬리면 min 1(월 몇 천 원)로 바꾼다.
- **Google 계정이 필요하다.** 직원마다 Gmail 또는 업무 Workspace 계정이 있어야 한다. 퇴사하면 `web user off` 한다.
- **돌아오는 주소 등록.** 빠지면 `redirect_uri_mismatch` 가 난다. 키트의 확인 ⑦ 이 등록 여부를 보고, 콘솔 주소와 정확한 URI 를 찍는다(ERP 와 같은 안내).
- **실제 Google 로그인은 운영자의 첫 배포에서 확인한다.** 이 저장소의 시험은 가짜 JWKS · 가짜 토큰 · 가짜 Hosting 으로 한다(ERP 와 같음).

## 5. 만들면 — 키트 범위 · 시험 (결정 뒤)

| 곳 | 내용 |
| --- | --- |
| `cloud/bootstrap.sh` · 새 `cloud/web_firebase.sh` | `WEB_MODE=firebase` 일 때 ERP `web_firebase.sh` 의 ①~⑦ 을 CRM 이름으로 한다. ① API · Firebase · Google 로그인 확인 ② 서비스 계정 `g9-crm-web`(권한 없음) ③ 방화벽 `g9-crm-allow-web-run` ④ Cloud Run `g9-crm-api` ⑤ Hosting 사이트 · 승인 도메인 ⑥ 화면 배포(REST — 키트에 든 빌드 결과, 바뀐 파일만) ⑦ 확인. 멱등이고 `--dry-run` 이 있다. `WEB_MODE=off` 는 VM 쪽을 끄고, 자원을 지우는 명령을 안내한다 |
| `packages/agent` | 웹 API 리스너 · 토큰 확인 · 웹 사용자 표 · 역할 검사(요청 종류 → 역할) · `cloud-sync --web` |
| `cloud/apps_script/Index.html` | `call()` 두 길 · 로그인 화면 · 403 안내 · 요약의 접속 길 표시. Apps Script `Code.gs` 는 판 번호만 바뀐다 |
| `cloud/make_kit.sh` | 화면 정적 파일 묶기(인라인 스크립트 분리 · Firebase 인증 모듈 · CSP · Hosting 머리글) |
| 문서 | `cloud/README.md` 새 절 · `docs/VM_COMMANDS.md` · PRD(결정 D 번호) · README |
| 시험 | ① 토큰 확인 단위 시험: 가짜 키로 서명한 토큰으로 발급자 · 대상 · 만료 · 미래 iat · 이메일 미확인 · 다른 로그인 수단 · 모르는 kid · 미등록 · 꺼진 계정 ② API 시험: 함수 6개가 Apps Script 와 같은 답, `no-store`, 식별자를 주소에서 거절 ③ 역할 시험 ④ Playwright: 가짜 로그인 → 화면 → 요청 → 결과, 403 안내 ⑤ 키트 미리 보기(가짜 gcloud · 가짜 Hosting API) ⑥ 중계 caddy 경로 시험(`/api/v1` 밖 · 경로 변형 404) |

크기는 ERP v0.3.0 과 비슷하다(2~3일 어림). 화면 쪽 변경이 작은 것은 `call()` 한 곳이기 때문이다.

## 6. 결정 요청

| 번호 | 질문 | 선택지 | 기본값(권장) |
| --- | --- | --- | --- |
| **Q159** | CRM 화면 접속 방식 | 가) **G — ERP 방식**(Hosting `g9-crm.web.app` + Google 로그인 + VM API) · 나) S — STUDIO 함수 방식(Cloud Run 앱이 버킷을 읽고 씀, VM 그대로) · 다) 지금 그대로(Apps Script) | **가) G** |
| **Q160** | 들어올 계정 · 역할 | 처음 계정 · 역할(`approver` · `staff` · `viewer`)을 이번에 모두 만들지 | **운영자 계정 하나(`approver` — 지금 `CRM_CLOUD_APPROVERS` 의 계정)로 시작** — 역할 셋은 표에 두고 직원은 `web user add` 로 |
| **Q161** | Apps Script 화면을 언제 그만 쓸지 | 가) 함께 운영 → 2주 동안 문제가 없으면 운영자가 Apps Script 배포를 보관(버킷 상태 파일은 계속 — 예비) · 나) 바로 그만 씀 · 다) 계속 함께 | **가)** |
| **Q162** | 사이트 이름 · 도메인 | 이름 · 맞춤 도메인(Hosting 맞춤 도메인은 무료 — DNS 레코드만, 예 `crm.g9autotraders.com`) | **`g9-crm.web.app`**(쓰였으면 `g9auto-crm.web.app`) · 도메인은 나중 |
| **Q163** | 키트 순서 · 번호 | 가) 지금 0.12.6 · 나) 계약서 PDF(0.13.0, Q123) 뒤 | **가) 0.12.6** — 0.13.0 계약서 · 0.14.0 사진 앨범 번호는 그대로 |
| **Q164** | 발송 승인 때 다시 로그인 | 가) 하지 않음(ERP 와 같음 — Google 계정 2단계 인증에 맡김) · 나) 승인 · 반려에만 최근 n분 안 로그인 요구 | **가)** |

답(예: 「Q159 가 · Q160 기본 · Q161 가 · Q162 기본 · Q163 가 · Q164 가」)을 주시면 키트를 만들어 시험하고, 콘솔에서 돌아오는 주소를 등록하는 안내와 함께 올리는 명령을 드린다.

## 출처

- ERP: `docs/review/전용URL-접속-검토.md` §8(G안 · 개정 1) · `deploy/gcp/README.md` 6-4(처음 켜기 · 만들어지는 것 · 보안 · 비용 · 끄기) · `apps/ledger-api/src/auth.rs`(토큰 확인 규칙) — 가지 `claude/practical-hypatia-y6qjh2`, 2026-10-25 읽음
- STUDIO: `web/admin/src/components/App.tsx`(팝업 · `select_account` · 막히면 이동) · `web/functions/src/core.ts`(`email_verified` · `OWNER_EMAILS` · `audit`) · `web/functions/src/members.ts` · `web/shared/src/model.ts`(역할 4종) — 가지 `claude/eager-hamilton-7e1mkv` `16bd6a6`, 2026-10-25 읽음
- Firebase 문서 「Serve dynamic content and host microservices with Cloud Run」 — Hosting → Cloud Run rewrite, 지원 리전에 asia-northeast3, 요청 60초 제한: <https://firebase.google.com/docs/hosting/cloud-run>
- Firebase 문서 「Manage cache behavior」 — Cloud Run 으로 넘길 때 `__session` 쿠키만 전달, `Cache-Control` 에 따른 CDN 캐시: <https://firebase.google.com/docs/hosting/manage-cache>
- Firebase 문서 「Verify ID tokens」 — 발급자 · 대상 · 공개키 주소: <https://firebase.google.com/docs/auth/admin/verify-id-tokens>
- Apps Script 「Quotas for Google Services」 — 개인 계정 URL Fetch 하루 20,000회: <https://developers.google.com/apps-script/guides/services/quotas>
- CRM: `cloud/bootstrap.sh`(`g9-crm-wa-relay` — caddy · Direct VPC egress · min 0 · 방화벽 800/900) · `cloud/apps_script/Code.gs`(머리 주석 · 함수 6개) · `cloud/apps_script/Index.html`(`call()` · `REFRESH_MS` · `POLL_MS`) · `packages/agent/src/cloud/bridge.ts`(`checkRequest`)
