# G9 CRM 클라우드 — 설치 · 운영 안내 (키트 v0.12.7)

내부 매입 검토용 — 외부 공유 금지.

요청(2026-10-11): ① GCP 에 VM 인스턴스 만들기 ② Apps Script URL 만들기. 답: VM 은 **CRM VM + MQ VM 둘 다**, Apps Script 는 **CRM 화면**(휴대폰 · PC 에서 메시지 로그와 발송 승인). 근거와 결정 표: `PRD.md` §3 D16.

이 키트는 사용자가 직접 실행합니다. 키트를 만든 세션은 GCP 자격 증명이 없어 아무것도 만들지 않았고, Apps Script 도 배포하지 않았습니다. 웹 앱 URL 은 아래 4장대로 배포하면 나옵니다.

| 반영 | 내용 |
| --- | --- |
| ① VM 인스턴스 | `bootstrap.sh` 한 번으로 서비스 계정 2개 · 버킷 · Cloud NAT · 방화벽 · VM 2대(`g9-crm` · `g9-mq`)를 만들고 설치까지 합니다 |
| ② Apps Script URL | `cloud/apps_script/` 의 파일 3개를 script.google.com 에 붙여넣고 웹 앱으로 배포 → `…/exec` 주소 |

### v0.12.7 — 전용 주소 https://g9-crm.web.app (Google 로그인 · Firebase Hosting · Cloud Run 중계 → CRM VM) (2026-10-25 — 0.12.6 위에)

요청(원문 그대로 — PRD §3 D33): "URL 관련 운영자 할일 설명 요청 / 실행 방안&실행 코드 생성 요청 / Cloud Shell 에서 WEB_MODE=firebase 를 붙여 bootstrap 을 실행합니다(APPROVERS= 도 같이)." 검토 문서 `docs/CRM_FIREBASE_LOGIN_REVIEW.md`(R17)의 **G안**을 구현했습니다. 열린 질문 Q159~Q164 는 권장 기본값으로 정했습니다(아래 표 — 바꾸려면 말씀만).

| 요청 | 반영 |
| --- | --- |
| ① URL 관련 운영자 할 일 | **23장 '전용 주소'** — 처음 한 번 콘솔에서 하는 것은 **하나**(Google 로그인 OAuth 클라이언트에 `https://g9-crm.web.app/__/auth/handler` 등록 — API 가 없음), 그다음 설치 명령 · 휴대폰 홈 화면 · 직원 등록(`sudo g9crm web user add`) · 끄기 · 화면에 나오는 문구별 할 일 |
| ② 실행 방안 · 실행 코드 | **VM** — `crm cloud-sync` 안에 웹 API(:8794, `cloud/web-api.ts`): Firebase ID 토큰 확인(`cloud/web-auth.ts` — ERP `auth.rs` 규칙, `node:crypto` 만) → 계정 · 역할(`crm_web_users`, 요청마다) → Apps Script 의 함수 6개와 같은 답. 요청은 Code.gs 와 같은 검사(`cloud/screen-request.ts` — 시험이 Code.gs 와 96가지 입력으로 대조) 뒤 버킷 `requests/` 에 `via: "web"` · 토큰이 증명한 계정으로 쓰고 회차를 곧바로 깨움(버킷 다리가 늘 하던 대로 다시 검사 · 처리). **화면** — 같은 `Index.html` 이 두 길에서 돎(`google.script.run` 이 없으면 `/api/v1/…`): 로그인 화면 · 로그아웃 · 역할 표시(직원은 [승인] · [반려] 없음). **Cloud Shell** — `cloud/web_firebase.sh`(① 확인 ~ ⑦ 확인) · `cloud/web/deploy_hosting.mjs`(Firebase CLI 없이 REST, 바뀐 파일만) · `cloud/web/relay_caddy.py`(중계 설정). 화면 파일 · 로그인 모듈은 키트를 만들 때 빌드(`cloud/web/build_web.mjs` — Cloud Shell 에서는 빌드 안 함) |
| ③ `WEB_MODE=firebase` + `APPROVERS=` | bootstrap 이 **만들기 전에** Firebase · Google 로그인 제공자를 확인(없으면 콘솔 안내 후 멈춤 — 아무것도 안 만듦) → VM 메타데이터 `g9-crm-web=firebase` · `g9-crm-web-project` → VM 설치(웹 API 켬) → 서비스 계정 `g9-crm-web`(권한 없음) · 방화벽 `g9-crm-allow-web-run`(tcp:8794 ← 태그 `g9-crm-web-run`) · Cloud Run `g9-crm-api` · 사이트 `g9-crm` · 승인 도메인 · 화면 배포 · 확인 → 끝 요약에 운영자 할 일. **`APPROVERS` 계정이 처음부터 승인자**. 다음 실행은 `WEB_MODE` 를 빼도 켠 채(메타데이터 — `WEBHOOK_MODE` 와 같은 방식) |

| 정한 값 (Q159~Q164 — 권장 기본값, PRD D33) | |
| --- | --- |
| Q159 길 | **가 — G안**(Firebase Hosting + Cloud Run 중계 + VM 웹 API) |
| Q160 계정 · 역할 | 운영자 계정 하나(`APPROVERS`)로 시작 · 역할 `approver`(모든 요청) · `staff`(발송 승인 · 반려 빼고) · `viewer`(보기만) |
| Q161 Apps Script | **가 — 병행**(그대로 씀 · 같은 `Index.html`) |
| Q162 주소 | `g9-crm.web.app`(이름이 이미 쓰였으면 `g9auto-crm.web.app` — 끝의 `WEB_URL` 이 실제 주소) |
| Q163 판 | 키트 **0.12.7** |
| Q164 승인 때 다시 로그인 | **가 — 안 함**(Google 계정 2단계 인증에 맡김, ERP 와 같음) |

| 검토 문서와 다른 점 | 이유 |
| --- | --- |
| 웹 API 포트 **8794**(문서의 예시 8792) | 8792 는 WhatsApp 연결 페이지(`wa-connect`), 8793 은 Telegram 웹훅이 이미 씀 |
| 중계의 출발 태그 **`g9-crm-web-run`**(문서 `g9-crm-web`) | `g9-crm-web` 은 웹훅 도메인 방식(W1)에서 CRM VM 이 HTTPS 를 받는 태그(`g9-allow-https` 의 대상) — 섞지 않음 |
| 계정 표에 설치 승인자를 넣지 않음(문서: 처음에 넣음) | `APPROVERS` 가 곧 승인자(표 없이) — 승인자는 한 곳(bootstrap)에서 정하고, 표는 직원 · 보기 전용 · 끄기만 |

**출시 전 검토(2관점 — 웹 API · 로그인 / 설치 스크립트 · 화면, 각 지적은 독립 2검증).** 지적 14건: 12건 확인 → 고침 · 1건(끊긴 요청의 본문 읽기가 끝나지 않던 것 — 로그 한 줄이 빠지는 정도)은 의견이 갈렸지만 작아 고침 · 1건 남김. 검증 중 1건 더 찾아 고침. 큰 것: ① 잘못된 토큰이 1분에 20번을 넘으면 **로그인한 사용자의 요청까지** 최대 3초 늦어지던 것 — 그 401 답만 늦춤(한 번에 8개까지) ② 로그인 뒤 VM 이 잠깐 답하지 못하면(네트워크 · 502) 로그인 화면이 **멈춘 채**(단추 꺼짐 · 문구 없음)이던 것 — 까닭과 [다시 시도] ③ 로그인 화면의 단추 둘이 늘 함께 보이던 것(검증 중 발견 — `hidden` 이 CSS 에 가려짐) ④ 키 교체 · 첫 기동 때 동시에 온 요청 하나가 '다시 로그인'(401) · 503 을 받던 것 — 받는 중인 키를 기다림 ⑤ 버킷 쓰기의 답만 끊겨 다시 보낸 요청이 '같은 요청 번호'(409)로 거절돼 두 번 눌리던 것 — 쓰인 것이 같으면 그 요청으로 ⑥ 다시 설치 때 중계를 늘 Docker Hub 기본 이미지로 다시 배포하고, 실패하면 새 화면 배포까지 멈추던 것 — 돌고 있는 이미지 · 판으로 계속 ⑦ 처음 설치 뒤 VM 의 `CRM_WEB_SITE` 가 비어 `sudo g9crm web` 이 인터넷 쪽 확인을 건너뛰던 것 ⑧ 실패 로그가 404 · 405 · 403 마다 한 줄씩 쌓이고 `sudo g9crm status` 의 '[마지막 동기화]' 가 웹 API 줄을 보이던 것 — 같은 실패는 1분에 5줄, 상태는 동기화 줄만 ⑨ 중계(caddy)가 VM 이 이미 닫은 연결로 보내 가끔 502 이던 것 — 중계가 30초에 먼저 닫음 ⑩ 23장 '끄기' 명령이 다른 설정(`APPROVERS` · `AAA_*`)을 빼 그 설정까지 바꾸던 것 — 같은 줄로. **고친 것을 다시 검토(3관점 · 각 지적 독립 검증)** — 4건 더 고침: 키를 다시 받는 동안 이미 가진 키의 요청까지 기다리던 것 · 빠진 로그 줄 수가 하나 많던 것 · 메타데이터를 읽지 못한 채 끄면 기록된 사이트 이름이 지워지던 것 · 사이트 이름이 이미 쓰여 `<프로젝트>-crm` 이 됐을 때 VM 설정(`CRM_WEB_SITE`)이 처음 이름으로 남던 것(bootstrap 이 바꿈). caddy 2.11 미만에서 연결 풀이 줄던 것은 배포 이미지(2.11.2)에서는 생기지 않지만 기본값을 적어 둠. 남긴 1건: VM 메타데이터를 처음에 읽지 못하는 순간적 오류에서 `WEB_MODE` 를 끔으로 읽을 수 있음(제안된 수정 — 중계 서비스가 있으면 켬으로 — 은 일부러 끈 것을 되살려 틀림; 머리글 · 요약에 '끔' 이 보임).

**설치** (Cloud Shell — 이 키트만; 수집기 · MQ VM 은 그대로):

```bash
rm -rf g9-crm-kit && tar xzf g9-crm-kit-v0.12.7.tgz && WEB_MODE=firebase APPROVERS="ariranginternational@gmail.com" WEBHOOK_MODE=cloudrun AAA_NORM_BUCKET=g9-g9auto-data AAA_VM=g9-collector bash g9-crm-kit/cloud/bootstrap.sh
```

끝에 `== 완료 — v0.12.7 crm-ok mq-ok`, 설치 로그의 `DB 마이그레이션` 아래 `applied: 021_web_users`, 그 위 `== 전용 주소 …` 의 ①~⑦ 과 `WEB_URL=https://g9-crm.web.app` · `WEB_RESULT=ok`(또는 `redirect-uri-needed` — 23장 운영자 할 일 2번), 맨 끝 요약의 `전용 주소: …` 와 운영자 할 일 3줄. 그 뒤 Apps Script: `Code.gs`(`crm-0.12.7`) · `Index.html` 을 붙여넣고 새 버전으로 배포(같은 화면이 두 길에서 돎 — Apps Script 에서는 지금과 같음).

### v0.12.6 — 대화 단계 값(Claude · 제안만) · 거래 13단계 · ERP 단계 사실 · 대화의 인쿼리 진행 · 문의·검색 확인용 · 임의 검색 이력 · 검색 사진 (2026-10-25 — 0.12.5 위에; 설치는 0.12.7 키트로 — 위 절)

요청(원문 그대로 — PRD §3 D32): "1. 대화 내역 별 단계 속성 값 부여 기능 / * Claude APi 적용 대화 내역 별 단계 속성 값 자동 분류>분류 모델 사전 학습 데이터 생성 / * 계약 | 물류 단계>ERP 데이터 연동 / ｢인쿼리｣（인쿼리>탐색>제시） ｢계약｣（계약 요청>견적 전송>송금>입금 확인>계약 체결>대금 완납） ｢물류｣（입고>선적 대기>출고>서류） / 2. 대화 내역>인쿼리 단계 진행 / 3. 기존 문의.검색 창은 각 대화 인쿼리.탐색 단계 내역 확인용 변경 / 4. 기존 문의.검색 창에서 임의 검색 가능>임의 검색 시>임의 검색 이력 내역 생성 / 5. 현재 문의.검색 실행시>실행 결과값 AAA 사진 이미지 연동 확인 불가". 이 세션에서 받은 답(원문): "Opus 5.5 · 낮은 노력 (Recommended)" · "모두 제안>분류 학습 데이터 축적 후>ERP 한정 자동 진행 예정" · "완납 확인 · 계약 완료 → 대금 완납 (Recommended)" · "한 번에 0.12.6 (Recommended)".

| 요청 | 반영 |
| --- | --- |
| ① 단계 값 · Claude 자동 분류 | 새 서비스 **`g9-crm-stage`** — 대화 메시지(받은 · 보낸 · 휴대폰에서 보낸 것, 48시간 안)마다 거래 단계 **0(해당 없음) · 1~13** · 확신 · 근거(그 메시지에서 그대로 따온 말)를 Claude(Opus 5.5 · 낮은 노력, 서버 쪽 대체 모델 켬 — 실시간 호출만; 지난 메시지 일괄에는 API 가 받지 않음)가 읽음. 보내는 것은 **가린 글**과 같은 고객의 앞 메시지 8개(14일 안)뿐 — 고객 이름 · 번호 · CRM 번호 · 첨부 · 경매 원장 없음. 하루 1,500번 상한(`sudo g9crm stages max` — 과금되는 호출을 셈: 거절 · 답 없음도 세고 그런 메시지는 다시 묻지 않음(backfill 도); 429 · 5xx · 연결 오류는 10분 뒤 5번까지). 회사 Claude 키(`sudo g9crm cred set anthropic`)가 있으면 설치가 켬 |
| ① 학습 자료 | 화면에서 단계 칩을 눌러 고친 값(`MESSAGE_STAGE`)이 Claude 의 값 옆에 따로 남음(라벨). 지난 메시지는 `sudo g9crm stages backfill [<일수>]`(Message Batches — 반값, 최근 48시간은 실시간 몫, 건수 · 어림 비용을 보고 yes; 그만두기 `sudo g9crm stages cancel <일괄>`). 학습 자료 `sudo g9crm stages export` → VM `/srv/g9-crm/exports/` JSONL(가린 글 · 가명 번호, root 0600) |
| ① 13단계 | ｢인쿼리｣ 1 인쿼리 · 2 탐색 · 3 제시 / ｢계약｣ 4 계약 요청 · 5 견적 전송 · 6 송금 · 7 입금 확인 · 8 계약 체결 · 9 대금 완납 / ｢물류｣ 10 입고 · 11 선적 대기 · 12 출고 · 13 서류. 옛 10 완납 확인 · 11 계약 완료 → 9, 옛 12~14 → 11~13 — 설치(`019_stages13`)가 진행 중인 거래 · 기록을 한 번에 바꾸고 번호가 바뀐 거래마다 기록 한 줄('단계 표 14 → 13: …'). ERP 피드는 `erp-feed/0.2`(`docs/ERP_INTERFACE.md` 0.2) |
| ① 계약 · 물류 ↔ ERP | 거래 상세 **'ERP 가 보여 주는 단계 (제안만 — 담당자가 반영)'** — 이어진 ERP 계약 줄의 5 P/I · 7 입금 · 8 정식 계약서 · 9 완납 · 10 입고 · 11 선적 대기 · 12 출고 · 13 말소(또는 계약 완결)와 그 날짜. 거래보다 위의 첫 사실이 [단계 반영] 제안(물류는 완납 뒤) |
| (모두 제안) | 메시지 단계 · ERP 사실 어느 것도 거래를 바꾸지 않음 — 담당자의 [단계 반영]만. 지금 있는 자동 이동(검색 저장 → 2 탐색 · 차량 제시 승인 → 3 제시)은 그대로. ERP 한정 자동 진행은 학습 자료가 쌓인 뒤(PRD Q165) |
| ② 대화 › 인쿼리 진행 | 대화에서 문의마다 **인쿼리 단계 줄** — 1 인쿼리 → 2 탐색 → 3 제시 · 검색 결과(10대까지)와 체크 · **[탐색 (검색 저장)]**(`INQUIRY_SEARCH` — AAA MQ 검색을 그 문의의 검색으로 저장) · **[차량 제시 (n대)]**(`PROPOSAL_DRAFT` — 저장한 검색의 추천 차 1~20대 → 발송 승인 대기) · AAA 추적(0.12.5 의 체크 · 단추가 여기로) · [사진 보기] · [문의·검색에서 보기] |
| ③ 문의·검색 = 확인용 | 실제 문의는 고객별 묶음 · 단계 · 제시 · 저장한 검색을 **읽기만** — 고칠 것은 [대화 열기]로 |
| ④ 임의 검색 · 이력 | 시험 칸이 **'임의 검색'** — 검색할 때마다(실패도) **임의 검색 이력**(90일 · 200건: 누가 · 언제 · 가린 글 · 건수 · 실패 까닭) → 눌러 결과 다시 열기 |
| ⑤ 검색 결과 사진 | 인쿼리 단계 줄 · 문의·검색 · 임의 검색 결과의 **[사진 보기]**(`SEARCH_THUMBS` — 체크한 차, 없으면 보이는 첫 10대) → 수집기 썸네일(0.12.4 의 X5 · 버킷 24시간)을 고객 없이 '보기용'으로 받아 차마다 보임(하루 120건). **내부 확인용** — 경매장 사진은 이 길로 고객에게 가지 않음 |
| DB · 서비스 | 마이그레이션 `019_stages13` · `020_message_stages`(`crm_message_stages` · `crm_stage_batches` · `crm_adhoc_searches` · 썸네일 작업의 보기용 칸). 새 유닛 `g9-crm-stage`(`/etc/g9-crm/stage.env` — `stages on\|off` · `stages max`). MQ VM · 수집기 변경 없음 |
| Apps Script | `Code.gs`(`GS_VERSION = 'crm-0.12.6'` · 요청 종류 `MESSAGE_STAGE` · `INQUIRY_SEARCH` · `PROPOSAL_DRAFT` · `SEARCH_THUMBS`) · `Index.html` 다시 붙여넣기 |

**설치** (Cloud Shell — 이 키트만; 수집기 · MQ VM 은 그대로):

```bash
rm -rf g9-crm-kit && tar xzf g9-crm-kit-v0.12.6.tgz && WEBHOOK_MODE=cloudrun AAA_NORM_BUCKET=g9-g9auto-data AAA_VM=g9-collector bash g9-crm-kit/cloud/bootstrap.sh
```

끝에 `== 완료 — v0.12.6 crm-ok mq-ok`, 설치 로그의 `DB 마이그레이션` 아래 `applied: 019_stages13, 020_message_stages`(0.12.4 이하면 `018_marks` 등도). 그 뒤 Apps Script: `Code.gs`(`crm-0.12.6`) · `Index.html` 을 붙여넣고 `BUCKET` 줄은 지금 값 그대로 → 새 버전 배포. 확인: CRM VM `sudo g9crm status` 의 `[메시지 단계]`(회사 Claude 키가 없으면 '꺼짐 — 회사 Claude 키 없음 (sudo g9crm cred set anthropic)') · 화면 요약 탭 '메시지 단계 (Claude · 제안만)' · 거래 진행의 13단계. 지난 메시지 단계는 원할 때 `sudo g9crm stages backfill`(PRD Q166).

| 화면 | 원인 · 할 일 |
| --- | --- |
| 메시지에 '단계 —' 만 | 아직 읽지 않음(새 메시지는 보통 1분 안) — `sudo g9crm stages` 의 기다림 · 실패 · 오늘 / 상한, `sudo g9crm log stage`. 지난 메시지는 backfill |
| [탐색]이 'AAA 검색(MQ)이 연결되어 있지 않습니다 — …' | [탐색]은 AAA MQ 검색만 저장(시험 대역 결과는 저장하지 않음) — `sudo g9crm status` 의 AAA 검색 · `sudo g9crm mq-check` |
| [차량 제시 (0대)]가 꺼짐 | 먼저 [탐색]으로 검색 저장 → CRM 판단이 '추천'인 차를 체크 |
| 거래 단계 · 새 거래가 '화면이 옛 판(14단계)입니다 — 새로 고침하세요 (Apps Script crm-0.12.6)' | 화면이 아직 `crm-0.12.6` 이 아님(설치 뒤 Apps Script 를 붙여넣기 전, 또는 열어 둔 옛 탭) — 옛 14단계 번호가 새 번호로 잘못 들어가지 않게 거절함. Code.gs · Index.html 붙여넣고 새 버전 배포 → 화면 새로 고침 |
| [사진 보기]가 '썸네일 …' 실패 | 수집기 X5(`AAA_VM=g9-collector`)와 썸네일 보관(24시간) — 0.12.4 절의 썸네일 안내와 같음 |

### v0.12.5 — AAA 인쿼리 마킹 · 고객별 추적, 이전 회차 사진 고르기 (2026-10-24 — 0.12.4 위에; 설치는 0.12.7 키트로 — 위 절)

요청: 수집기 세션이 만든 "CRM 고객 인쿼리 → AAA 검색 → 선택 차량 마킹 → AAA 고객별 추적"(수집기 키트 **v7.12.21**, 계약 그 저장소 `docs/AAA_MARK_TRACK.md`)의 CRM 쪽. 이 세션에서 받은 답(원문): "0.12.5 로 지금 만듦 (Recommended)" · 마킹 대상 "차량 제시 승인 때 자동 + 검색 결과에서 직접 (Recommended)" · 추적 끝 "거래 종료 때 자동 + [추적 끝] 단추 (Recommended)" (PRD §3 D31).

| 반영 | 내용 |
| --- | --- |
| 자동 마킹 | 고객 문의에서 나온 **차량 제시가 승인되면** 그 차들을 수집기에 마킹(MQ `/studio` `mark.set` — 고객 id · 문의 id 만, 이름 · 연락처 없음). 이 키트 설치 뒤 승인한 것부터 · 문의한 고객 본인에게 간 제시만 |
| 직접 마킹 | 문의·검색 탭에서 문의를 펼치면 저장된 검색 결과(VIS 가 있는 차)마다 체크 → **[AAA 추적 시작 (n대)]**(아직 검색되지 않은 문의의 미리 보기 결과는 체크 없음 — VM 이 출품을 저장된 검색에서 찾음, 없으면 그 차의 저장된 최근 출품이라 미리 보기의 출품과 다를 수 있음). 차마다 '추적 중' · '추적 요청 중' · '추적 끝 — 14일 재출품 없음' · '추적 끝' · '추적 해제' · '수집기에 없는 출품' · '식별 불가' · '거절됨' |
| 추적 소식 | 수집기가 1분마다 보내는 `track.event` — 재출품(다른 경매장 · 다음 회차도) · 시작가 변경 · 결과(낙찰가 — **내부 확인용, 고객에게 보내지 않음**) · 다른 경매장 동시 출품 · 14일 재출품 없음(자동 끝) → 대화 탭 **고객 정보의 'AAA 추적'** 에 차마다 최근 10건 |
| 추적 끝 | 그 고객의 거래가 모두 끝나면(완료 · 취소, 진행 중인 거래 없음) 그 전에 마킹한 문의를 자동으로 끝냄(`mark.clear`) · 문의·검색과 고객 정보의 **[추적 끝]** 단추(늘 보냄 — 수집기가 추적 중인 것을 끝냄) · 수집기는 재출품 없이 14일이면 스스로 끝냄. 문의·검색의 **[추적 새로 고침]** = `mark.list` |
| 이전 회차 사진 | [사진 페이지 요청]의 썸네일에서 **이전 회차(출품 2~)** 사진도 고를 수 있음(차당 한 출품) — 수집기 v7.12.20 부터 페이지가 그 고름의 출품 폴더를 씀. 이전 회차 사진도 보관 기간이 지났으면 '고를 수 없습니다'. [원본 받기]는 최근 출품 그대로 |
| DB · 서비스 | 마이그레이션 `018_marks`(`crm_mark_requests` · `crm_marks` · `crm_track_events`). 화면 요청은 `g9-crm-sync` 가 바로 보내고, `g9-crm-studio` 가 30초마다 승인된 차량 제시의 자동 마킹 · 거래가 끝난 고객의 추적 끝 · 다시 보내기(못 보낸 것은 1분 뒤, 답이 없거나 수집기 처리 오류면 30분 뒤, 그 뒤 6시간마다 2일까지)와 답 · 소식 받기. 추적 끝이 나중의 추적 시작을 지우지 않게 문의마다 잠가서 차례를 지킴(거의 동시면 나중 것만 — '더 나중의 요청이 먼저 가서 보내지 않았습니다'). MQ VM 이 거절하면(옛 판) 10분 쉬었다 다시. 상태 파일 `state/marks.json`(출품 키 없음). **MQ VM 도 바뀜**(`mark.*` · `track.event` 바인딩과 권한 — bootstrap 이 맞춤) |
| Apps Script | `Code.gs`(`GS_VERSION = 'crm-0.12.5'` · 요청 종류 `MARK_SET` · `MARK_CLEAR` · `MARK_LIST` · 상태 파일 `marks.json`) · `Index.html` 다시 붙여넣기 |

**설치 순서** (수집기 → CRM): ① 수집기 VM 에 수집기 키트 **v7.12.21**(`g9-cloud-kit-v7.12.21.tgz` — 그 세션의 안내대로, 끝에 `v7.12.21 encoder-ok`) ② 이 키트(아래 — MQ VM 바인딩도 이때) ③ Apps Script. 수집기가 v7.12.20 이하면 마킹은 보내지지만 답이 없어 화면에 '수집기 답이 없습니다 — 수집기 v7.12.21 이상인지 확인하세요'(옛 수집기는 `mark.*` 를 버림 — 나머지는 그대로 됨).

```bash
rm -rf g9-crm-kit && tar xzf g9-crm-kit-v0.12.5.tgz && WEBHOOK_MODE=cloudrun AAA_NORM_BUCKET=g9-g9auto-data AAA_VM=g9-collector bash g9-crm-kit/cloud/bootstrap.sh
```

끝에 `== 완료 — v0.12.5 crm-ok mq-ok`, 설치 로그의 `DB 마이그레이션` 아래 `applied: 018_marks`(0.12.3 이면 `016_photo_thumbs, 017_customer_pages` 도, 0.12.2 이하면 `015_photo_info` 도). 그 뒤 Apps Script: `Code.gs`(`crm-0.12.5`) · `Index.html` 을 붙여넣고 `BUCKET` 줄은 지금 값 그대로 → 새 버전 배포. 확인: `…/exec?diag` 에 `crm-0.12.5` · `marks.json`, `sudo g9crm status` 의 `[STUDIO]` 아래 'AAA 추적 — 수집기 답 기다림 n대 · 추적 중 n대 · 받은 소식 n건'(MQ VM 이 거절해 쉬는 동안은 'AAA 추적 보내기 쉼(10분마다 다시) — 까닭' 한 줄 더), `sudo g9crm log studio` 에 `marks_requested= marks_active= track_events=`.

| 화면 | 원인 · 할 일 |
| --- | --- |
| 'MQ VM 설정이 옛 판입니다 — Cloud Shell 에서 0.12.5 키트로 bootstrap.sh 를 다시 실행하세요' | MQ VM 에 `mark.*` 바인딩 · 권한이 아직 없음 — 위 명령을 다시. 요청은 남아 있다가 MQ VM 이 맞춰지면 다시 감(거절된 뒤 `g9-crm-studio` 는 10분마다 — 거절이 MQ 연결을 끊어 웹 시안 · 사진 알림 받기까지 흔들지 않게) |
| '수집기 답이 없습니다 — 수집기 v7.12.21 이상인지 확인하세요' | 수집기 VM `sudo g9 status` 에 v7.12.21 · `sudo g9 studio status` 의 '인쿼리 마킹'. 수집기를 늦게 올려도 답 없는 요청은 6시간마다 다시 감(2일까지) — 바로 하려면 그 차들을 다시 체크해 [AAA 추적 시작] |
| 문의·검색 결과에 체크 칸이 없음('추적은 저장된 검색 결과에서만 — 이 결과는 미리 보기입니다') | 아직 검색이 저장되지 않은 문의의 미리 보기(MQ · 시험 대역) — 문의가 검색되면(차량 제시 카드가 생기면) 그 결과로 체크 |
| '수집기에 없는 출품' · '식별 불가 — VIN · 차량번호 없음' | 수집기가 그 출품을 모르거나(재배정 · 취소) VIN · 차량번호가 없어 추적할 수 없음 — 다른 차로 |

### v0.12.4 — 썸네일 보기 · 고르기 · 고른 사진 저장 · STUDIO 0.3.0 고객 페이지(번호판 확인 · 주소 · 거래 종료 삭제) · KOLON 전부 포함 (2026-10-19 — 0.12.3 위에; 설치는 0.12.7 키트로 — 위 절)

요청(원문): "생성 요청 · 수집기가 썸네일 내주는 기능 · 썸네일 보기.고르기 기능". 수집기 쪽은 수집기 세션이 만들었고(소유자 선택 "수집기 세션이 만듦") — 수집기 키트 **v7.12.18**(`g9-cloud-kit-v7.12.18.tgz`, 그 세션이 전달), 이 키트가 CRM 쪽입니다. 같은 날 답(원문): "1:1 제시도 KOLON 포함" · "확인 체크만, 가림은 선택". 다른 세션에서 소유자가 KOLON 사진 배포를 확인(PRD §3 D30 — Q124 닫음).

| 반영 | 내용 |
| --- | --- |
| ② 썸네일 | [사진 페이지 요청]에서 차마다 [썸네일 ▾] → VM 이 수집기 X5(`GET /x5/thumb`, VPC 안 8095 · VM 서비스 계정 ID 토큰)에서 그 차 사진(중간 화질)을 받아 CRM 버킷에 **24시간** 두고, **소유자 계정으로 배포한 화면에서만** 보임(메모리에만 · 내려받기 없음). 차당 48장, 한 번에 10대까지. 보관 사본이 지난 출품(경매 다음 날 뒤)은 추출 원본으로 보이고, 최근 출품에 보관 기간이 지났거나 없는 사진이 한 장이라도 있으면 **[원본 받기]** 로 수집기에 그 출품 사진 전부의 추출을 요청(수 분 — 일부만 추출된 출품은 '보관 기간이 지난 사진 n장') · 열린 차의 [썸네일 ▴] 은 닫기만, 닫힌 차는 받은 사진 그대로 다시 열림(최근 출품에 보일 사진이 하나도 없거나 고른 사진 없이 작업이 실패했을 때만 다시 요청) — 오토벨처럼 레인이 빈 출품 키도 받음 |
| ② 고르기 · 저장 | 차마다 **최근 출품(출품 1)** 에서 24장까지(이전 회차는 보기만 — 수집기가 페이지에 그 차의 최근 추출 폴더를 씀), 누른 순서 = 페이지 순서(첫 장 = 대표) → [고른 사진 저장] → 수집기가 원본을 저장(수 분, 25분까지) → '저장됨 — 추출 n/m장'. 고른 사진은 그 페이지 요청에만 쓰임(다른 고객의 고름과 섞이지 않음) |
| ③ 요청 | 저장한 고름이 있으면 그 사진으로 STUDIO 시안(없으면 0.12.3 그대로). 고객 사진 페이지가 켜져 있고 Telegram 고객일 때만 |
| 고객 페이지(STUDIO 0.3.0) | 고객 페이지는 페이지마다 주소라 여러 고객의 요청을 함께 받음(관리 화면 · CLI 공개 시안만 한 번에 하나). 관리 화면 '웹 시안'의 고객 시안 승인에 **'번호판 · VIN 라벨을 확인했습니다' 체크(필수)** — 가림은 선택. 승인하면 고객 전용 주소(…/p/<번호>/)로 올라가고(홍보 사이트 · 자동 게시와 무관), 고객 칸 '사진 페이지'에 주소 · 보관 기한 · 삭제 예정. **거래가 끝나면(완료 · 취소, 진행 중 거래 없음) + 15일 뒤 자동 삭제** — `sudo g9crm studio pages keep <일수>`(1~365)로 바꿈. STUDIO 가 바쁘면 3번 다시 보냄 |
| KOLON | 1:1 차량 제시(검색 결과 제안)와 사진 폴더 요청에도 KOLON 출품이 들어감. KOLON 낙찰가는 비공개라 낙찰된 KOLON 출품은 지금 가격 규칙대로 제안하지 않음 |
| 켜는 조건 | 고객 사진 페이지는 여전히 기본 끔 — STUDIO 0.3.0(0.3.1) · 웹 설치 키트 0.1.10 · 수집기 v7.12.18 설치 뒤 `sudo g9crm studio pages on`(CRM 몫은 이 키트로 끝) |
| DB · 서비스 | 마이그레이션 `016_photo_thumbs` · `017_customer_pages`. `g9-crm-studio` 가 `web.env`(승인 비밀 값 — 페이지 삭제 서명) · `studio-pages.env` 를 더 읽음. MQ VM 은 바뀌지 않음 |
| Apps Script | `Code.gs`(`GS_VERSION = 'crm-0.12.4'` · 요청 종류 `STUDIO_THUMBS` · `STUDIO_PICKS` · 함수 `getThumbs` · `getThumbPack` · 상태 파일 `photo_picks.json`) · `Index.html` 다시 붙여넣기 |

**설치 순서** (수집기 → CRM): ① 수집기 VM 에 수집기 키트 v7.12.18(그 세션의 안내대로 — 확인 `sudo g9 status` 에 v7.12.18 · `sudo g9 encode x5 status` 에 썸네일 수) ② 이 키트(아래) ③ Apps Script. 수집기가 v7.12.17 이면 썸네일 · 고른 사진 저장은 '수집기가 아직 … 받지 않습니다'로 끝나고 나머지는 됩니다.

```bash
rm -rf g9-crm-kit && tar xzf g9-crm-kit-v0.12.4.tgz && WEBHOOK_MODE=cloudrun AAA_NORM_BUCKET=g9-g9auto-data AAA_VM=g9-collector bash g9-crm-kit/cloud/bootstrap.sh
```

끝에 `== 완료 — v0.12.4 crm-ok mq-ok`, 설치 로그의 `DB 마이그레이션` 아래 `applied: 016_photo_thumbs, 017_customer_pages`(0.12.2 이하면 `015_photo_info` 도). **`AAA_VM=g9-collector` 를 꼭 붙이세요** — 썸네일이 그 X5 연결로 옵니다(`sudo g9crm x5-check`). 그 뒤 Apps Script: `Code.gs`(`crm-0.12.4`) · `Index.html` 을 붙여넣고 `BUCKET` 줄은 지금 값(`g9-crm-data-g9auto`) 그대로 → 저장 → **배포 관리 → 연필 → 버전: 새 버전 → 배포**(주소 그대로). 확인: `…/exec?diag` 에 `crm-0.12.4` · `photo_picks.json`.

### v0.12.3 — [사진 페이지 요청]의 사진 정보 확인 · 고객 사진 페이지에 경매장 사진(KOLON 포함) 결정 (2026-10-19 결정 — 0.12.2 위에; 설치는 0.12.7 키트로 — 위 절)

요청: Catalogue-STUDIO 검토서 "CRM 앱 사진 정보 확인 › 시안 생성 요청"(그 저장소 `805e0cc`)의 Q1~Q7 에 대한 소유자 답(2026-10-19)을 그 세션이 전했고, 경매장 사진 정책이 바뀌어 이 세션에서 다시 확인함(PRD §3 D29). 원문: "맞음-결정대로" · "고객 사진 페이지에 경매장 사진도 넣음(K Car.오토벨.KOLON 모두 포함)" · "기본값: 승인자가 번호판.VIN 라벨지>가림 선택 가능>가림 선택시>승인자 확인 승인 후 진행," · "전용 사이트 주소>현재 firebase hosting page 이용" · "페이지는 거래 종료시 삭제 (기본 값=+15일 | 설정 가능)" · "1단계 먼저". 이 판은 그 1단계 — 사진 정보 확인입니다.

| 반영 | 내용 |
| --- | --- |
| ① 사진 정보 | 차량 제시 카드의 [사진 페이지 요청]을 열면 카드의 VIS 전부로 수집기에 사진 정보를 묻고(화면 요청 `STUDIO_PHOTOS` → MQ `/studio` 의 `photos.info` → 수집기 답 `photos.ready` → `state/photo_info.json`), 차마다 '경매장 사진 N장 · 추출됨 M장 (날짜) · G9 촬영 K장 · 페이지에 들어갈 사진 U장' · '넣을 수 없음 — 까닭' · '수집기 자료에 없음'을 보입니다. 사진이 있는 차가 기본 체크. 고객 사진 페이지가 꺼져 있어도 됩니다(정보만 — 고객에게 가는 것 없음). 사진 주소 · 차량번호 · VIN 전체는 오가지 않습니다 |
| ② 요청 | 지금의 [요청](`STUDIO_REQUEST`) 그대로 — 고객 사진 페이지가 켜져 있을 때만(켜는 때: STUDIO 0.3.0 · 웹 설치 키트 0.1.10 · 수집기 새 판 · CRM 다음 키트 설치 뒤 — STUDIO 0.3.0 은 번호판 확인이 없는 고객 시안 승인을 거절하고, 그 확인과 거래 종료 삭제는 CRM 다음 키트). 고객 요청이면 STUDIO 에 `audience: customer` 를 함께 보냄(STUDIO 0.2.x 는 무시). 답이 오기 전에 바꾼 체크는 답이 와도 그대로 |
| KOLON | CRM 이 KOLON 차를 거절하지 않음(결정). 사진이 실제로 들어가는 것은 STUDIO 0.3.0 · 수집기 새 판부터이고, 지금 수집기 · STUDIO 는 KOLON 을 거절합니다. **2026-09-27 KOLON 수집 승인의 조건('외부 배포 안 함')과 부딪힐 수 있어 소유자 확인 필요**(PRD Q124). 1:1 차량 제시의 KOLON 제외는 그대로 |
| 기다리는 시간 | VM 이 요청을 30초마다 처리하고, 그 회차의 요청을 모두 처리한 뒤 사진 정보 요청들의 수집기 답을 함께 8초까지 기다려(요청마다가 아님 — 서비스를 멈추면 바로 그만) 같은 회차에 올립니다. 화면은 3초마다 다시 읽고 90초가 지나면 '수집기 답이 없습니다 — 사진 정보 없이 요청할 수 있습니다' |
| MQ VM | `/studio` 바인딩 4개(`photos.info` · `photos.extract` → aaa.studio, `photos.ready` · `photos.extracted` → crm.studio — STUDIO 의 studio.in 에는 묶지 않음)와 topic 쓰기 권한(crm 에 `photos.info` · `photos.extract`, aaa 에 `photos.ready` · `photos.extracted`)을 더함 — 이 키트로 bootstrap 을 다시 실행하면 MQ VM 에 들어갑니다. MQ VM 이 옛 판이면 화면에 'MQ VM 설정이 옛 판입니다 — Cloud Shell 에서 0.12.3 키트로 bootstrap.sh 를 다시 실행하세요' |
| DB | 마이그레이션 `015_photo_info`(표 `crm_photo_info` — 요청 · 답, 24시간 뒤 지움) |
| Apps Script | `Code.gs`(`GS_VERSION = 'crm-0.12.3'` · 요청 종류 `STUDIO_PHOTOS` · 상태 파일 `photo_info.json`) · `Index.html` 다시 붙여넣기. VM 이 사진 정보를 물을 수 없으면 그 까닭(`photo_info.json` 의 `off` — 예: `CRM_STUDIO_ENABLED=0`)을 그대로 보임 |
| 다음 판 | 수집기 썸네일(중간 화질)을 CRM 에서 보고 사진 고르기(`photos.extract`) · 승인의 번호판 · VIN 라벨 확인 체크 · 페이지 주소 · 거래 종료 때 삭제(+15일) · 고객 사진 페이지 켜는 조건 — STUDIO 0.3.0 계약과 수집기 썸네일 사양이 나온 뒤 |

수집기가 `photos.ready` 를 보내기 전(AAA 세션의 새 판 전)에는 ① 이 90초 뒤 '수집기 답이 없습니다'로 끝납니다 — ② 는 지금처럼 쓸 수 있습니다.

**설치** (사용자 VM — 0.12.2 · 0.12.1 에서): 같은 명령을 0.12.3 키트로 한 번(처음에 붙인 `APPROVERS=` 도 같이). **MQ VM 에도 들어가야 하므로 Cloud Shell 의 bootstrap 으로** 합니다(PC 의 `g9crm-install.ps1` 도 같음).

```bash
rm -rf g9-crm-kit && tar xzf g9-crm-kit-v0.12.3.tgz && WEBHOOK_MODE=cloudrun AAA_NORM_BUCKET=g9-g9auto-data AAA_VM=g9-collector bash g9-crm-kit/cloud/bootstrap.sh
```

끝에 `== 완료 — v0.12.3 crm-ok mq-ok`, 설치 로그의 `DB 마이그레이션` 아래 `applied: 015_photo_info`. 그 뒤 Apps Script: `Code.gs`(`crm-0.12.3`) · `Index.html` 을 붙여넣고 `BUCKET` 줄은 지금 값(`g9-crm-data-g9auto`) 그대로 → 저장 → **배포 관리 → 연필 → 버전: 새 버전 → 배포**(주소 그대로). 확인: `…/exec?diag` 에 `crm-0.12.3` · `photo_info.json`. Apps Script 를 아직 `crm-0.12.2` 로 바꾸지 않았으면 이번 한 번으로 됩니다.

### v0.12.2 — STUDIO 사진 페이지 진행 상태를 CRM 화면에 (2026-10-18 결정 — 0.12.1 위에; 설치는 0.12.7 키트로 — 위 절)

요청: "CRM 사진 요청 > catalogue template 생성 진행 화면 없음". 소유자 결정(Catalogue-STUDIO 세션이 전하고 이 세션에서 확인): **(다) 둘 다** — STUDIO 웹 관리 화면(Catalogue-STUDIO 쪽: STUDIO 작업기 0.2.1 이 단계마다 보고하고 시안 탭에 '만드는 중' 패널)과 CRM 화면(이 키트: Apps Script 승인 카드 · 고객 정보) 모두에 진행 상태를 보입니다. 지금까지 CRM 쪽 진행은 IAP 터널로 VM 관리 화면 '웹 시안'을 열어야만 보였습니다.

| 반영 | 내용 |
| --- | --- |
| 승인 카드 | 차량 제시 카드 아래 '사진 페이지 — 이 차량 제시에서 요청': 그 카드의 [사진 페이지 요청]으로 만든 페이지마다(최근 것 위) 상태 — VM 관리 화면 '웹 시안'과 같은 말(`요청함 — STUDIO 시작 전` · `STUDIO 시작 — 수집기 자료 요청 중` · `자료 받음 — 시안 만드는 중` · `시안 준비 — 승인 대기` · `승인 · 배포 중` · `배포됨` · `시안 실패` · `승인 안 됨 — 다시 할 수 있음` · `대체됨 — 더 새 시안을 승인하세요`), 단계와 시각(`CRM 요청` · `STUDIO 시안 생성 시작` · `STUDIO 자료 수령 확인` · `STUDIO 시안 생성 완료` / `STUDIO 시안 실패` · `CRM 승인 · 배포`), 실패 단계 · 코드, 다음에 할 일, 배포된 페이지 [열기] |
| 소식 없음 n분 | STUDIO 차례(요청함 · STUDIO 시작 · 자료 받음)인 동안 `마지막 소식 n분 전 · STUDIO 한계 m분`, 한계를 넘으면 빨갛게 `소식 없음 n분 — STUDIO 한계 m분 넘음 · STUDIO VM · 수집기 · MQ 를 확인하세요 …`. 한계는 관리 화면과 같음: 시작 전 15분 · 자료 10분 + 진행 중인 다른 시안마다 30분 + 5분 · 빌드 35분. '진행 중인 다른 시안'은 두 화면 모두 STUDIO 시작 · 자료 받음 상태로 3시간 안에 움직인 것만 셈(그보다 오래 멈춘 시안은 STUDIO 의 차례 줄에서 빠진 것으로 봄 — 0.12.2 에서 관리 화면도 이렇게 바꿈). 화면이 30초마다 다시 셉니다(새 파일 없이도, 어느 탭에서나) |
| 고객 정보 › 사진 페이지 | 같은 진행 표시(단계 · 소식 없음 · 실패 · 다음 할 일) — 차량 제시를 승인 · 반려해 카드가 사라진 뒤에도 여기서 봄 |
| VM | `state/web_pages.json` 의 페이지마다 `updated_at`(마지막 변화) · `steps`(단계와 시각 — 최근 12개) · `quiet_after`(소식 없음 기준 시각, STUDIO 차례가 아니면 없음) · `dispatches`(요청한 차량 제시). DB · MQ 계약(g9-studio/1) 변경 없음 — 마이그레이션 없음 |
| Apps Script | `Code.gs`(`GS_VERSION = 'crm-0.12.2'` — 바뀐 것은 이 줄뿐) · `Index.html` 을 다시 붙여넣고 새 버전으로 배포 |

STUDIO 안의 세부 단계(사진 · 빌드 · 점검 · 올리기)는 STUDIO 웹 관리 화면에만 나옵니다 — CRM 계약(MQ 메시지)은 그대로라 CRM 화면의 단계는 MQ 로 오는 STUDIO 답(`draft.started` · `data.received` · `draft.ready` / `draft.failed`) 기준입니다. 고객 사진 페이지 요청은 여전히 기본 꺼짐(`sudo g9crm studio pages on` 은 STUDIO 쪽 변경 뒤 — PRD Q125)이라 켜기 전에는 승인 카드에 이 표시가 나오지 않습니다(요청한 페이지가 없음). 관리 화면 '웹 시안'에서 요청한 시안(고객 없음)은 CRM 화면에 나오지 않고 관리 화면에서만 봅니다.

**설치** (사용자 VM — 0.12.1 에서): 같은 명령을 0.12.2 키트로 한 번(처음에 붙인 `APPROVERS=` 도 같이).

```bash
rm -rf g9-crm-kit && tar xzf g9-crm-kit-v0.12.2.tgz && WEBHOOK_MODE=cloudrun AAA_NORM_BUCKET=g9-g9auto-data AAA_VM=g9-collector bash g9-crm-kit/cloud/bootstrap.sh
```

끝에 `== 완료 — v0.12.2 crm-ok mq-ok`, 설치 로그의 `DB 마이그레이션` 은 `schema is up to date`. 그 뒤 Apps Script: `Code.gs`(`crm-0.12.2`) · `Index.html` 을 붙여넣고 `BUCKET` 줄은 지금 값(`g9-crm-data-g9auto`) 그대로 → 저장 → **배포 관리 → 연필 → 버전: 새 버전 → 배포**(주소 그대로). 확인: `…/exec?diag` 에 `crm-0.12.2`. Apps Script 를 아직 `crm-0.12.0` 으로 바꾸지 않았으면 이번 한 번으로 됩니다. PC 의 `g9crm-install.ps1` 은 0.12.2 를 고르고 끝의 안내에 `Apps Script 화면은 crm-0.12.2` 를 적습니다.

### v0.12.1 — 0.11.1 의 옛 마이그레이션 이름 받아들이기를 0.12.0 위에 (2026-10-18 — **0.12.0 은 설치하지 않음**)

무슨 일: 사용자 VM(`g9-crm`)의 DB 는 0.8.0 전에 STUDIO 시안 브랜치 키트(0.6.3 또는 0.7.1)를 거쳐, 웹 표 두 개(`crm_web_posts` · `crm_web_drafts`)가 옛 이름 `007_web_posts` · `008_web_drafts` 로 적용 기록(`crm_schema_migrations`)에 있습니다. 0.11.0 은 그 표를 다시 만들다 `relation "crm_web_posts" already exists` 로 멈췄고, 다른 세션이 0.11.1(`00b139c` — 아래 v0.11.1 절)로 고쳤습니다. 0.12.0 은 "그 브랜치 키트는 설치된 VM 없음"(PRD Q106 의 기본값)을 믿고 이런 DB 를 아무것도 바꾸기 전에 멈추게 했으므로(`MigrationLineError`), 사용자 VM 에서는 `DB 마이그레이션` 에서 `이 DB 에는 이 키트가 올릴 수 없는 마이그레이션이 적용되어 있습니다: 007_web_posts, 008_web_drafts` 로 멈춥니다. 0.12.1 = 0.12.0 + 0.11.1 의 고침.

| 바뀐 것 | 반영 |
| --- | --- |
| 옛 이름 받아들이기 (0.11.1 그대로) | `crm migrate` 가 먼저 적용 기록의 `007_web_posts` → `012_web_posts`, `008_web_drafts` → `013_web_drafts` 로 고쳐 적고(새 이름이 이미 있으면 옛 줄만 지움) 설치 로그에 `renamed: …` 한 줄, 그 뒤 빠진 것만 적용 — 표는 다시 만들지 않음(0.6.2 · 0.6.3 · 0.7.1 — 웹 갈래의 그때 번호 0.5.0~0.5.2 포함 — 의 표 정의는 `012` · `013` 과 주석만 다름 — 대조함). 그래도 실패하는 마이그레이션은 이름과 함께(`마이그레이션 <판> 적용 실패: …`) |
| 0.12.0 의 멈춤 검사 | 이제 `012_templates`(배포하지 않은 개발판 kit011-i 의 이름 — 그 표 정의는 `014_templates` 와 다름)만 거절. 이름 바꾸기보다 먼저 봐서 그런 DB 는 아무것도 바뀌지 않음 |
| `014_templates` | 옛 키트가 만든 `crm_web_posts` 에서도 상태 검사(`crm_web_posts_state_check` — 이름이 같음)를 바꿔 `customer-page` 를 받음 — 0.6.3 · 0.7.1 의 실제 SQL 로 만든 표에서 확인 |
| 시험 (`storage.test.ts`) | 사용자 VM 모양(0.7.1 · 0.6.3 → 0.10.0, 웹 게시 · 준비된 시안이 든 DB) → 두 이름 바꿈 · `014_templates` 만 · 줄 그대로 · `customer-page` 받음 / 0.11.1 이 이미 바꾼 DB → `014_templates` 만 / `012_templates` 가 적힌 DB → 멈춤 · 아무것도 안 바뀜 / 옛 이름과 새 이름이 둘 다 → 옛 줄 지움 |
| 마이그레이션은 새 코드로, 바꿔 놓기 전에 (출시 전 검토) | 설치가 새 코드를 `/srv/g9-crm/app.new` 에 만들고 **그 코드로** `crm migrate` 를 돌린 뒤에만 `app` 과 바꿉니다. 마이그레이션이 멈추면 코드 · 서비스 · `g9crm` 은 DB 와 맞는 옛 코드 그대로입니다(0.11.0 · 0.12.0 은 새 코드를 먼저 놓고 멈춰, 다시 시작하는 서비스가 모두 그 오류로 멈췄음). 0.7.1 이 켜 둔 채 30초마다 다시 시작하던 서비스(`g9-crm-studio` · `g9-crm-web-posts`)가 설치보다 먼저 새 마이그레이션을 돌리는 일도 없어 설치 로그에 `renamed:` · `applied:` 가 나옵니다 |
| 웹 게시 인계 스위치 (출시 전 검토) | `crm web-posts` 는 `web.env` 의 `CRM_WEB_POSTS_HANDOFF=on` 이 아니면 DB · 웹에 닿기 전에 멈춤(exit 2). 스위치 줄이 없는 `web.env` 는 지난 설치(`.kit_version`)가 0.11.x 면 켜진 그대로 `on`, 그 밖 — 웹 갈래 0.6.2~0.7.1 의 `cred set web` 이 쓴 것(0.8.0~0.10.0 은 인계를 돌리지 않았고, 멈춘 0.11.0 · 0.12.0 은 `.kit_version` 을 0.10.0 으로 둠) — 은 `off` 를 더해 꺼 둠. 둘 다 설치 로그에 한 줄(아래) |
| 그 밖 (출시 전 검토) | 빈 DB 에 여러 프로세스가 한꺼번에 처음 돌 때 적용 기록 표(`crm_schema_migrations`)도 잠금 안에서 만듦(0.10.0 부터 있던 것 — 사용자 VM 과는 무관) · PC 의 `g9crm-install.ps1` 은 0.11.0 · 0.12.0 을 고르지도 `-Kit` 로 받지도 않음(대신 0.11.1 · 0.12.1) · DB 올리기 길(웹 갈래 0.7.1 · 0.6.3 · 0.6.2 → 0.8.0 ~ 0.10.0 → 멈춘 0.11.0 → 0.12.1, 0.11.1 을 먼저 거친 길도)을 PGlite · PostgreSQL 16 에서 돌려 표 · 열 · 제약 · 색인이 새로 설치한 DB 와 같음을 확인 |
| Apps Script | 바뀐 것 없음 — `GS_VERSION` 은 `crm-0.12.0` 그대로 |

**설치** (사용자 VM — 0.10.0 · 멈춘 0.11.0 · 0.11.1 · 멈춘 0.12.0 어느 상태에서든; **0.12.0 키트는 쓰지 않습니다**; 지금은 0.12.7 키트로 — 아래 명령의 키트 이름 · 끝 줄이 `v0.12.6`, Apps Script 는 `crm-0.12.6`): 같은 명령을 0.12.1 키트로 한 번(처음에 붙인 `APPROVERS=` 도 같이). 그 뒤는 아래 v0.12.0 절의 2~6(정형 문구 승인 · Apps Script `crm-0.12.0` — 지금은 `crm-0.12.6` — 붙여넣기 · …).

```bash
rm -rf g9-crm-kit && tar xzf g9-crm-kit-v0.12.1.tgz && WEBHOOK_MODE=cloudrun AAA_NORM_BUCKET=g9-g9auto-data AAA_VM=g9-collector bash g9-crm-kit/cloud/bootstrap.sh
```

끝에 `== 완료 — v0.12.1 crm-ok mq-ok`. 설치 로그(`sudo journalctl -u g9-crm-setup -n 40 -o cat`)의 `DB 마이그레이션` 아래: 0.11.1 을 거치지 않았으면 `renamed: 007_web_posts → 012_web_posts, 008_web_drafts → 013_web_drafts …` 다음 `applied: 014_templates`, 0.11.1 을 설치했으면 `applied: 014_templates` 만. `applied:` 대신 `schema is up to date` 여도 맞습니다(멈춘 0.12.0 이 남긴 서비스가 그 사이 `014_templates` 를 먼저 적용한 경우) — 확인: `sudo -u postgres psql -d crm -Atc "select version from crm_schema_migrations order by 1"` 에 `012_web_posts` · `013_web_drafts` · `014_templates` 가 있고 `007_web_posts` · `008_web_drafts` 가 없으면 됩니다. PC 의 `g9crm-install.ps1` 은 0.11.0 · 0.12.0 을 고르지도 받지도 않습니다(폴더에 같이 있으면 '쓰지 않는 키트' 로 알림).

**웹 게시 인계(설치 전에 볼 것).** 사용자 VM 은 0.8.0 전에 웹 갈래 키트(0.6.2 ~ 0.7.1)의 `sudo g9crm cred set web` 으로 `/srv/g9-crm/.creds/web.env` 를 썼을 수 있습니다(있는지: `sudo ls -l /srv/g9-crm/.creds/web.env`). 그 파일이 있으면 설치 로그에 한 줄이 나옵니다 — `웹 게시 인계: web.env 가 키트 0.11 전(…)의 것이라 꺼 둡니다 (켜기: sudo g9crm web-posts on)` 는 0.10.0 · 멈춘 0.11.0 에서 바로 올린 경우(꺼 둠), `웹 게시 인계: 키트 0.11.1 에서 켜져 있던 그대로 켜 둡니다 (끄기: sudo g9crm web-posts off)` 는 0.11.1 을 거친 경우입니다 — 0.11.1 은 `web.env` 가 있으면 인계를 늘 켜므로, 그 파일이 웹 갈래 키트의 것이어도 0.11.1 동안 웹이 공개한 WhatsApp 게시를 발송 승인 대기열로 받았고(보낸 것은 없음 — 발송 꺼짐) 0.12.1 도 켜진 채 둡니다. 설치 뒤 `sudo g9crm status` 의 `[웹 게시 인계]` 를 보고, 쓰지 않으면 `sudo g9crm web-posts off`(쓰려면 `on`).

**0.12.0 을 실행해 멈춘 VM.** DB 는 바뀌지 않았으니 0.12.1 을 같은 명령으로 실행하면 됩니다. 그때까지의 상태는 0.11.0 이 멈춘 VM 과 같습니다(아래 v0.11.1 절): 코드(`/srv/g9-crm/app`)는 0.12.0 으로 바뀌었지만 서비스 등록 · `.kit_version` 전에 멈춰 서비스는 옛 프로세스 그대로이고, bootstrap 끝 줄은 `crm-버전다름(…)` 이며, 0.12.1 을 설치할 때까지 새로 시작하는 crm 프로세스(다시 시작한 서비스 · DB 를 여는 `sudo g9crm` 명령)는 `이 DB 에는 이 키트가 올릴 수 없는 마이그레이션이 적용되어 있습니다: 007_web_posts, 008_web_drafts` 로 멈춥니다. 0.12.1 부터는 마이그레이션이 멈추면 코드를 바꾸지 않습니다(위 표).

### v0.12.0 — 정형 문구 · STUDIO 사진 페이지 링크 (2026-10-17 결정 — 아래 v0.11.0 위에; 설치는 0.12.7 키트로 — 위 절)

답(그대로, Q99~Q112 — Q107 · Q108 은 따로 쓴 답이 없어 기본값대로): Q99 "답을 받은 뒤 파일 찾기 규칙을 정함>Automotive-ERP | 재고관리대장 g9 참조>계약서 명 생성 규칙, 저장 위치 설명(현재 별도 Google cloud 특정 경로 폴더 저장)" · Q100 "PI 발송 가능" · Q101 "계약서 사본=현재 별도 Google Cloud 특정 경로 폴더 저장>향후 GCP전용 버킷 저장 예정" · Q102 "현재 Telegram Business 이용 중, 계약서 PDF | 사진 STUDIO 링크" · Q103 "현재 승인 담당1인 한정" · Q104 "인쿼리 입력 탐색 차량>사진전송 입력>AAA GCP버킷 저장>CRM 사진 저장 주소 참조>CRM 전송 승인>고객 정보 전송(사진+차량 정보-정규화 값)" · Q105 "한정 필요 없음, 허용 가능 범위 모든 대상" · Q106 "읽기 전용 연결 추천" · Q109 "ko·en" · Q110 "선택>넣을 수 있음." · Q111 "CRM고객 명단은 1회 이상 계약 거래 고객, 처음 연락 상대 아님. 처음 연락 상대 표식[최초 연락]>연락 회수 제한 없음" · Q112 "0.11.0 정형 문구·STUDIO 링크 → 0.12.0 계약서 → 0.13.0 사진 앨범". 근거와 결정 표: `PRD.md` v1.32 §3 D28(웹 게시 인계 · 웹 시안은 §3 D26 · D27 — 아래 v0.11.0), 검토: `docs/FILE_PHOTO_DM_REVIEW.md` 1.1. **판 번호:** Q112 의 세 판은 번호가 하나씩 밀립니다 — 0.11.0 은 웹 게시 인계 · 웹 시안을 0.10.0 에 합친 판(아래 v0.11.0 절)이 써서, 정형 문구 · STUDIO 링크가 이 0.12.0, 계약서가 0.13.0, 사진 앨범이 0.14.0 입니다.

| 요청 | 반영 |
| --- | --- |
| Q99 · Q100 · Q101 계약서 파일 | 이 판에는 계약서 발송이 없음(Q112 — 0.13.0). AUTOMOTIVE-ERP 규칙을 읽어 0.13.0 의 근거로 적음: 파일 `CONTRACT_{모델}_{VIN8}_{바이어}_{차수}.pdf` · 폴더는 ERP 앱에서 고른 진행 중 · 완료 폴더(앱 표시 '진행 중 계약서' · '완료된 계약서', 완료 폴더 안 달 폴더 형식은 ERP 설정 — 기본 `{YYYY}년{M}월`) · 진행 중 폴더에 같은 계약서의 낮은 차수가 남을 수 있음(0.13.0 은 가장 높은 `_NN` 을 고름) · ERP 는 **정식(FINAL)만** 올려 P/I PDF 는 폴더에 없음(PRD Q123) · CRM 은 오래 두는 사본을 만들지 않음 |
| Q102 사진 = STUDIO 링크 | 배포된 STUDIO 페이지 주소를 정형 문구 T11 로 1:1 승인 발송(회사 Telegram 계정 · 세션 호출 그대로) — 단 고객 사진 페이지는 **기본 꺼짐**(아래) |
| Q103 승인자 1명 | 계좌번호가 든 초안은 승인 때 **'입금 계좌 = G9 계좌 확인'** 체크가 있어야 승인(화면 · VM 관리 화면 둘 다) |
| Q104 문의 차량 → 사진 페이지 | 차량 제시 승인 카드의 **[사진 페이지 요청]**(VIS) → MQ `/studio` → STUDIO 시안 → VM 관리 화면 '웹 시안'에서 승인키로 배포 → 고객 칸 '사진 페이지' **[링크 보내기]**(T11). KOLON 만인 차는 거절(STUDIO · 수집기가 거절 — 약관 제14조), 1:1 발송도 KOLON 은 빠짐 — 0.11.0 그대로(PRD §3 D27 ⑧, 다시 묻기 PRD Q124) |
| Q105 받을 사람 | 광고 · 전체 수신 거부가 아닌 모든 고객(바이어에 이어진 다른 고객의 거부도 봄) — 기간 · 횟수 상한 없음 |
| Q106 STUDIO 읽기 전용 | 브랜치 `claude/web-posts-handoff` 의 웹 게시 인계 · 웹 시안은 0.11.0 이 새 마이그레이션 `012_web_posts` · `013_web_drafts` 로 합쳤고(아래 v0.11.0 절 · 20장 · 21장) 이 판은 그 위에 `014_templates` 하나를 더함. 오늘의 STUDIO 코드와 계약을 맞춤 — 새 배포는 **앞서 보낸 사진 페이지 주소의 내용을 바꿈**(사이트 주소 하나) |
| Q107 · Q108 · Q109 정형 문구 | T01~T11 ko · en v1 을 새로 씀 — **승인 대기**로 설치, 사용자가 읽고 `sudo g9crm templates approve all`. 화면 보내기 칸 **[정형 문구]** |
| Q110 금액 · 계좌 | T04 송금 안내에 계약 금액과 G9 계좌(ERP 마감 원장의 판매자 설정 `settings.seller` — 손으로 치지 않음). 모든 초안의 계좌번호 검사(G9 계좌 밖은 거절) |
| Q111 [최초 연락] | 받은 글 · 보낸 글이 없는 상대는 보내기 칸 · 승인 카드에 **[최초 연락]** — 막지 않음, 건수 제한 없음 |
| Q112 순서 | 번호가 하나씩 밀림: 이 판 = 0.12.0 → 0.13.0 계약서 → 0.14.0 사진 앨범 |

**고객 사진 페이지는 기본 꺼짐.** 출시 전 검토에서 오늘의 STUDIO 계약(`g9-studio/1`)은 대상이 **공개 홍보 사이트(g9-promo) 하나**임을 확인했습니다. 그래서 고객 페이지를 승인하면 ① 홍보 사이트의 재고 칸이 그 고객의 차량으로 바뀌고 ② 웹에서 켜 둔 채널(Facebook · Instagram)에 바로 자동 게시되며 ③ 주소가 하나라 앞서 다른 고객에게 보낸 링크도 새 페이지를 보이고 ④ VIS 요청에는 경매장(K Car · 오토벨) 사진이 들어가지 않습니다(G9 가 찍어 승인한 사진만). 그래서 이 판은 화면의 [사진 페이지 요청]과 고객에게 이어진 시안의 승인을 `sudo g9crm studio pages on` 전에는 끈 채로 냅니다(`/etc/g9-crm/studio-pages.env` 의 `STUDIO_CUSTOMER_PAGES=false`). STUDIO · AAA 세션이 ①~④ 를 고친 뒤 켜세요(PRD Q125). 끄는 동안에도 관리 화면 '웹 시안'의 사진 폴더 · VIS 요청(홍보 사이트 시안)과 이미 배포된 페이지의 T11 은 그대로입니다.

| 새 것 | 내용 |
| --- | --- |
| 정형 문구 | DB `014_templates`(`crm_templates`) · v1 11종(T01 인사 · T02 문의 접수 · T03 P/I · 계약 진행 · T04 송금 안내 · T05 입금 확인 · T06 완납 확인 · T07 출고 · 선적 대기 · T08 B/L · 선명 · ETA · T09 서류 준비 · 발송 · T10 감사 · T11 차량 사진 페이지 안내) — 설치가 승인 대기로 넣음(있으면 그대로). 화면이 유형 · ERP 계약 줄 · 언어를 고르면 VM 이 값을 다시 읽어 글을 만들고 보통의 발송 승인으로(22장) |
| 관문 | 초안 · 승인 · 발송 직전에: 수신 거부(차량 제안은 광고 거부도 · 바이어 단위) · 바이어 연결이 그대로인지 · 보이지 않는 글자 · **모든 초안의 계좌번호 검사**(ERP 판매자 계좌만 · 확인 체크) · ERP 값과 판매자 계좌가 바뀌었는지 · 사진 페이지 주소는 T11 에만 |
| ERP 판매자 계좌 | 마감 원장을 들일 때 `settings.seller`(이름 · 은행 · 계좌 · 예금주 · SWIFT)도 `crm_erp_seller` 에. 화면 · 상태 · 로그에는 끝 4자리만 — `sudo g9crm status` 의 `[ERP 원장]` 아래 `바이어 N · 계약 M — …` 줄 다음의 `판매자 계좌 …NNNN`(바뀐 지 7일 안이면 `· 바뀜 <시각>` — 판매자 줄을 쓴 불러오기 전에는 이 줄이 없음) |
| 사진 페이지 | 화면 요청 `STUDIO_REQUEST` · DB `crm_web_draft_links` · 상태 파일 `state/web_pages.json` · 관리 화면의 고객 시안 경고 · `confirm_public` 체크 · 사진 0장 거절 · 사이트마다 열린 요청 하나(고객 페이지 · 관리 화면 · CLI 통틀어 — 같은 고객만 자기 요청을 바꿈) · 스위치 `sudo g9crm studio pages [on\|off]`(기본 꺼짐) |
| 0.11.0 에서 바뀐 것 | 웹 게시 인계 `g9-crm-web-posts` 는 **기본 꺼짐** — `sudo g9crm web-posts on` 으로만(20장; 0.11.0 에서 `cred set web` 으로 켜 둔 VM 은 설치가 `web.env` 에 `CRM_WEB_POSTS_HANDOFF=on` 을 더해 켜진 채 둠) · 바이어에 이어진 다른 고객의 광고 · 전체 거부도 받는 사람에서 뺌 · 비밀 값 앞뒤 공백을 뗌 · 고객 사진 페이지 배포의 게시는 `customer-page`(광고 아님) · 상태 줄 `[웹 시안]` → `[STUDIO]` · DB 는 `014_templates` 하나(0.11.0 의 `012_web_posts` · `013_web_drafts` 는 그대로). KOLON 1:1 제외는 0.11.0 그대로 |
| 받은 첨부 | 회사 계정이 보낸 메시지(직원 앱 · CRM 발송)의 첨부는 내려받지 않고 정보만 — 직원이 보낸 계약서 PDF 가 버킷에 복사되던 것이 멈춤. 고객이 보낸 첨부는 그대로(보관 기간은 PRD Q126) |
| 명령 | `templates [list [--all] \| seed \| approve <Txx\|all> \| retire <Txx>]` · `web-posts [on\|off]` · `studio pages [on\|off]` · `cred set web` · `web-approval` · `web-sync` · `studio` · `studio-sync` · `log web-posts\|studio`. `status` 에 `[정형 문구]` · `[STUDIO]` · `[웹 게시 인계]` · `[ERP 원장]` 판매자 줄 |
| 화면(Apps Script `crm-0.12.0`) | [정형 문구](유형 · ko/en · ERP 줄 · 미리 보기 · 고치기) · [최초 연락] · 승인 카드(유형@판 · '고친 문구' · 'ERP 마감 <날짜> 기준' · 계좌 확인 체크 · 페이지 링크) · [사진 페이지 요청] · 고객 칸 '사진 페이지' · 발송 표시(유형 이름 · 직접 작성 · 차량 제시 · 웹 게시 안내). 새 상태 파일 `templates.json` · `web_pages.json` |
| 키트 | `make_kit.sh` 가 비밀번호가 든 MQ 주소 · `g9mq cred export` JSON · 승인키 모양도 거절. PC 설치 스크립트는 0.8.0 이상 0.13.0 미만 키트(0.12.x 면 7 · 8번 안내 — 정형 문구 승인 · 웹 함수 연결, 0.11.x 면 그 판의 7번) |

**출시 전 검토(6관점 — 보안 · 발송 관문 · 정형 문구와 ERP 값 · STUDIO 합치기 · 화면 · 운영).** 보고 38건 가운데 31건을 고침. 큰 것: ① 대시 · 빗금 · 보이지 않는 글자로 나눠 쓴 다른 계좌가 검사를 빠져나가던 것, T04 를 고쳐 계좌를 바꿔치기할 수 있던 것(T04 는 고칠 수 없게) ② 승인 · 발송 때 바이어 연결이 바뀐 것을 보지 않던 것 ③ 사진 페이지 주소를 직접 쓴 글로 보내 광고 거부를 건너뛰던 것 ④ ERP 판매자 계좌가 바뀐 것이 승인자에게 보이지 않던 것 ⑤ T11 의 '수신거부' 안내가 모든 메시지 거부로 읽히던 것('광고 수신거부'로) ⑥ EUR 계약을 원화 환산으로, 완납 계약 · 계약의 한 줄만으로 T04 를 안내하던 것 ⑦ 사용 중지한 유형을 되살릴 수 없던 것 ⑧ `cred set web` 만으로 웹 게시 인계가 켜지던 것. 나머지 7건은 STUDIO 계약이 대상 하나인 데서 오는 것 — 경고 · 확인 체크 · 한 번에 한 요청 · 사진 없는 페이지 거절로 줄이고, 고객 사진 페이지를 끈 채로 둠(위).

**설치 · 업데이트 순서** (0.11.x · 0.10.x 에서 — 9장 'v0.10.x · v0.11.x → v0.12.7' 와 22장; 키트는 0.12.7):

1. Cloud Shell: 지금과 같은 명령으로 0.12.7(처음에 붙인 `APPROVERS=` 도 같이) — 0.10.x 에서 올라오면 **MQ VM 의 vhost `/studio` 도 이 실행이 더하므로** STUDIO 를 아직 쓰지 않아도 다시 실행합니다.
   ```bash
   rm -rf g9-crm-kit && tar xzf g9-crm-kit-v0.12.7.tgz && WEBHOOK_MODE=cloudrun AAA_NORM_BUCKET=g9-g9auto-data AAA_VM=g9-collector bash g9-crm-kit/cloud/bootstrap.sh
   ```
   PC 에서는 `g9crm-install.ps1`(버전이 가장 높은 키트 — 0.12.7). 끝에 `== 완료 — v0.12.7 crm-ok mq-ok` 와 `STUDIO 사진 페이지(웹 시안 — MQ /studio): …` · `정형 문구(키트 0.12.0): v1 초안(ko · en)이 승인 대기로 들어갑니다 — …` 줄(web.env 가 없으면 `웹 함수 연결(선택 — …)` 줄도). DB 에 `014_templates` 가 더해집니다(0.10.x 에서 올라오면 `012_web_posts` · `013_web_drafts` 도 — 기존 자료는 그대로; 웹 표가 옛 이름으로 적힌 DB 는 이름만 바꿈 — 위 v0.12.1 절). 0.11.x 에서 웹 게시 인계를 켜 둔 VM(0.11.x 는 `web.env` 가 있으면 늘 켬)이면 설치 로그에 `웹 게시 인계: 키트 0.11.1 에서 켜져 있던 그대로 켜 둡니다 (끄기: sudo g9crm web-posts off)`(판 번호는 지난 설치) 가 나옵니다. **`web.env` 가 있는 0.11.x VM 은 인계 서비스를 `systemctl` 로 꺼 두었어도 켜집니다**(0.11.x 도 설치를 다시 하면 켰음) — 쓰지 않으면 설치 뒤 `sudo g9crm web-posts off`. 0.10.x 에서 올라오는데 `web.env` 가 있으면(웹 갈래 키트 0.6.2~0.7.1 의 것) 꺼 두고 그렇게 알립니다(위 v0.12.1 절).
2. CRM VM: `sudo g9crm templates` → v1 문구(ko · en)와 변수를 읽음 → `sudo g9crm templates approve all`(또는 `sudo g9crm templates approve T03` 처럼 유형마다) — 승인하는 사람 이름을 물음. 승인한 유형만 화면 [정형 문구]에 나옵니다. 고칠 문구가 있으면 승인하지 말고 알려 주세요(다음 판 v2).
3. Apps Script: `Code.gs`(`GS_VERSION = 'crm-0.12.7'` — 키트 0.12.7 부터; 0.12.6 은 `crm-0.12.6`, 0.12.5 는 `crm-0.12.5`, 0.12.4 는 `crm-0.12.4`, 0.12.3 은 `crm-0.12.3`, 0.12.2 는 `crm-0.12.2`, 0.12.0 · 0.12.1 은 `crm-0.12.0`) · `Index.html` 을 새 판으로 바꿔 붙여넣기 — **`Code.gs` 맨 위 `BUCKET` 줄은 지금 값 그대로**(`g9-crm-data-g9auto`) → 저장 → **배포 관리 → 연필 → 버전: 새 버전 → 배포**(주소 그대로). 확인: `…/exec?diag` 에 `crm-0.12.5` · `templates.json` · `web_pages.json`.
4. (STUDIO 를 쓸 때만) `sudo g9crm cred set web` — 웹 함수 주소 · `CRM_WEBHOOK_SECRET`(관리 화면 '웹 시안'의 승인키 승인에 씀). MQ `/studio` 접속 정보는 1번의 bootstrap 이 CRM VM 에 옮김(`cred import-mq` — 손으로 하지 않음), 수집기 · STUDIO VM 에는 21장의 Cloud Shell 한 줄씩(0.11.0 에서 이미 했으면 그대로). 웹 게시 인계까지 쓸 때만 그 뒤 `sudo g9crm web-posts on`(20장).
5. `sudo g9crm studio pages on` 은 **STUDIO 0.3.0(0.3.1) · 웹 설치 키트 0.1.10 · 수집기 v7.12.18 설치 뒤에만**(PRD Q125 · §3 D29) — 그때까지 화면 [사진 페이지 요청]의 ② [요청]이 까닭과 함께 꺼져 있는 것이 정상입니다(0.12.3 부터 ① 사진 정보 확인, 0.12.4 부터 썸네일 보기 · 고른 사진 저장은 꺼져 있어도 됨).
6. 첫 ERP 불러오기 뒤 `sudo g9crm status` 의 `[ERP 원장]` 아래 `바이어 N · 계약 M — …` 다음 줄이 `판매자 계좌 …NNNN` 인지 확인 — `판매자 계좌 없음` 이면 ERP 기초 정보 › 판매자 정보를 한 번 저장하고 다음 마감 저장(PRD Q127). 그때까지 T04 송금 안내는 거절됩니다.

### v0.11.1 — 0.11.0 설치 고침: 0.7.1 을 거친 VM 의 DB 에서 `relation "crm_web_posts" already exists` (2026-10-18)

보고(설치 로그 그대로): 0.9.1 → 0.10.0 은 정상, 0.11.0 은 `== DB 마이그레이션` 에서 `crm: relation "crm_web_posts" already exists` 로 멈춤.

| 원인 | 반영 |
| --- | --- |
| 이 VM 의 DB 는 0.8.0 전에 웹 시안 브랜치 키트(0.6.3 또는 0.7.1)를 거쳤고, 같은 표(`crm_web_posts` · `crm_web_drafts`)가 **옛 이름** `007_web_posts` · `008_web_drafts` 로 적용 기록(`crm_schema_migrations`)에 남아 있습니다. 0.11.0 은 그 이름을 모른 채 `012_web_posts` 를 새로 만들려다 멈췄습니다(v0.11.0 절의 "그 브랜치 키트는 설치된 VM 없음" 은 틀린 가정) | `crm migrate` 가 먼저 옛 이름 두 개를 지금 이름(`012_web_posts` · `013_web_drafts`)으로 바꿔 적습니다 — 표 정의(SQL)는 0.6.2 · 0.6.3 부터 지금까지 같아 다시 만들 것이 없습니다. 둘 다 적혀 있으면 옛 줄만 지웁니다. `renamed: 007_web_posts → 012_web_posts, …` 로 알리고, 적용에 실패하면 어느 마이그레이션인지(`마이그레이션 013_web_drafts 적용 실패: …`) 함께 보입니다 |
| 0.11.0 설치가 멈춘 VM 의 상태 | 코드(`/srv/g9-crm/app`)는 0.11.0 으로 바뀌었지만 서비스 등록 · `.kit_version` 전에 멈춰 서비스는 0.10.0 프로세스 그대로이고, bootstrap 끝 줄은 `crm-버전다름(0.10.0 …)` 입니다. MQ VM 은 CRM 보다 먼저 설치되므로 `/studio` 는 이미 더해졌을 수 있습니다(`sudo g9mq status` 의 `[vhost]` 줄) |

**설치 순서** (0.10.0 에서, 또는 멈춘 0.11.0 에서 — 0.11.0 키트는 쓰지 않습니다; **지금은 0.12.7** — 맨 위 v0.12.7 · v0.12.6 · v0.12.4 · v0.12.3 · v0.12.2 · v0.12.1 절, 0.11.1 이 이미 설치 중일 때만 이 절): 같은 명령으로 0.11.1 을 한 번. 그 뒤는 v0.11.0 절의 2~4(Apps Script 그대로 · `/studio` 한 줄 명령 2개 · `cred set web`).

```bash
rm -rf g9-crm-kit && tar xzf g9-crm-kit-v0.11.1.tgz && WEBHOOK_MODE=cloudrun AAA_NORM_BUCKET=g9-g9auto-data AAA_VM=g9-collector bash g9-crm-kit/cloud/bootstrap.sh
```

끝에 `== 완료 — v0.11.1 crm-ok mq-ok`. 설치 로그(`sudo journalctl -u g9-crm-setup -n 40 -o cat`)의 `DB 마이그레이션` 아래에 `renamed: 007_web_posts → 012_web_posts, 008_web_drafts → 013_web_drafts` 와 `schema is up to date` 가 나오면 맞습니다(0.6.2 만 거친 DB 면 `applied: 013_web_drafts` 도).

### v0.11.0 — v0.10.0(바이어 연동 · Telegram · WhatsApp 연결)과 v0.6.2 · v0.6.3 · v0.7.1(웹 게시 인계 · 웹 시안 — STUDIO 시안 브랜치)을 합침 (2026-10-17)

요청(그대로): "현재 CRM 0.10.0>CRM 0.7.1 설치 가능여부 확인". 답: **0.7.1 은 0.10.0 위에 설치하지 않습니다** — 0.7.1 에는 0.8.0 ~ 0.10.0 의 WhatsApp 번호 연결 · Telegram · 바이어 연동이 없어 그 기능 · 서비스 · 설정이 빠지고, 설치 기록(`.kit_version`)만 뒤로 갑니다. 두 갈래를 합친 **이 판 하나**로 올립니다. 기능은 아래 v0.10.0 ~ v0.8.0 절과 v0.7.1 · v0.6.3 · v0.6.2 절 그대로이고 새 기능은 없습니다. 근거: `PRD.md` v1.31(§3 D25 · R14 + D26 · D27).

| 지금 설치된 판 | 할 일 (자세히는 9장 "업데이트") |
| --- | --- |
| v0.10.0 (CRM VM · MQ VM — 지금) | 이 키트로 `bootstrap.sh` 다시 실행(지금과 같은 변수) → 마이그레이션 `012_web_posts` · `013_web_drafts`, MQ VM 에 vhost `/studio` · 계정 `studio`, 서비스 `g9-crm-studio`(MQ 접속 정보가 있으니 바로 켜짐) · `g9-crm-web-posts`(`sudo g9crm cred set web` 뒤)가 더해짐. Apps Script 는 그대로(`crm-0.10.0`) |
| v0.9.x 이하 | 이 키트로 `bootstrap.sh` → 빠진 마이그레이션을 차례로 모두 적용. Apps Script 는 `crm-0.10.0` 으로 다시 붙여넣기(9장 'v0.9.x → v0.10.0' 의 2~4 도) |
| v0.7.1 · v0.6.x (STUDIO 시안 브랜치 키트 — 이 VM 이 0.8.0 전에 거친 판, v0.11.1 절) | 이 키트로 `bootstrap.sh` → `008_wa_onboarding` ~ `011_buyers` 가 더해짐(`012` · `013` · `/studio` 는 그대로). Apps Script 는 `crm-0.10.0` 으로 |

- **마이그레이션 번호:** STUDIO 시안 브랜치의 `007_web_posts` · `008_web_drafts` 는 0.10.0 줄의 `007_deals` · `008_wa_onboarding` 과 번호가 겹쳐 **`012_web_posts` · `013_web_drafts`** 로 바꿨습니다(그 브랜치의 키트가 설치된 VM 이 없다고 보았으나 틀렸음 — v0.11.1 이 옛 이름을 알아봅니다). 적용 기록은 이름 전체로 남으므로 어느 판에서 올리든 없는 것만 더해집니다.
- **PRD 번호:** 그 브랜치의 D23 · D24 → **D26 · D27**, Q79~Q88 → **Q113~Q122**, v1.20 · v1.21 → **v1.30 · v1.31**. 0.10.0 줄의 D23 ~ D25 · R11 ~ R14 · Q79 ~ Q112 · v1.20 ~ v1.29 는 그대로.
- **STUDIO · 수집기의 MQ 접속 정보:** STUDIO VM 의 `g9mq cred export studio | … g9studio cred import-mq` 와 수집기의 `g9mq cred export aaa | … g9 cred import-mq` 는 **이 판을 MQ VM 에 설치한 뒤**에만 됩니다(0.10.0 의 `g9-mq` 에는 `/studio` 가 없어 "MQ 접속 정보 형식이 아닙니다" 로 끝남 — Catalogue-STUDIO `docs/INSTALL_2026-10-12.html` §4.7). bootstrap 끝에 그 한 줄 명령 2개가 나옵니다.
- 끝 줄: `== 완료 — v0.11.1 crm-ok mq-ok`.

**설치 · 업데이트 순서** (0.10.0 에서 — 9장 'v0.10.0 → v0.11.1' · 20장 · 21장; **지금은 0.12.7** — 맨 위 v0.12.7 · v0.12.6 · v0.12.4 · v0.12.3 · v0.12.2 · v0.12.1 · v0.12.0 절과 9장 'v0.10.x · v0.11.x → v0.12.6', 0.11.1 이 이미 설치 중일 때만 이 순서):

1. Cloud Shell: 지금과 같은 명령으로 0.11.1(처음에 붙인 `APPROVERS=` 도 같이)
   ```bash
   rm -rf g9-crm-kit && tar xzf g9-crm-kit-v0.11.1.tgz && WEBHOOK_MODE=cloudrun AAA_NORM_BUCKET=g9-g9auto-data AAA_VM=g9-collector bash g9-crm-kit/cloud/bootstrap.sh
   ```
   PC 에서는 `g9crm-install.ps1`(버전이 가장 높은 키트 — 0.11.1). 끝에 `== 완료 — v0.11.1 crm-ok mq-ok` 와 `MQ /studio` 의 한 줄 명령 2개.
2. Apps Script: 바꿀 것 없음(`crm-0.10.0` 그대로).
3. Cloud Shell: 끝에 나온 한 줄 명령 2개를 각각 실행 — 수집기 VM(`aaa`) · STUDIO VM(`studio`)에 `/studio` 접속 정보를 넣음(STUDIO VM 은 그 뒤 `sudo g9studio check`).
4. CRM VM: `sudo g9crm status` 의 `[웹 시안]` 줄(MQ `/studio` 연결) → 웹 플랫폼이 배포되어 있으면 `sudo g9crm cred set web`(웹 함수 주소 · `CRM_WEBHOOK_SECRET` — 20장) → `sudo g9crm web-sync` → 관리 화면 **웹 시안**(21장)에서 첫 요청.


### v0.10.0 — 바이어 연동: ERP 일 마감 원장(Google Drive) · 회사 Telegram 계정 세션(MTProto) · 대화 탭 '바이어' (2026-10-15 결정)

답(그대로, 드라이브 계정 주소는 가림): "Q.88>1차 Google Drive 'G:\…(회사 Workspace 계정)'에 있는 원장 파일 자동 읽기(일 마감 원장 업데이트|파일명: 재고관리대장_원장_마감_20261015)>2차 ERP 연결 시 자동 연동" · "Q89>ERP원본, CRM 읽기 전용" · "Q90>CRM 문서 4.3 표 인용" · "Q91> ERP 바이어와 연결된 고객만 전체 표시" · "Q92>MTProto" · "Q93>ERP바이어 전체(국가별/텍스트 차순 정렬(오름|내림)|계약 내역별(최신순|금액순|장기 재고)" · "Q94>1차 자동 제안만, 확정은 담당자>2치 ERP 연결 시: ERP 확정 거래.계약.입금.출고.서류 자동 연동" · "Q95>한번에" · "2차 ERP 연동 사항은 현재 확정 사항은 아니며, 추후 잠정 진행 예정". 근거와 결정 표: `PRD.md` §3 D25, 검토: `docs/BUYER_LINK_REVIEW.md` 1.1.

| 요청 | 반영 |
| --- | --- |
| Q88 일 마감 원장 자동 읽기(1차) | CRM VM 이 Google Drive 폴더의 `재고관리대장_원장_마감_YYYYMMDD.json` 가운데 **이름의 날짜가 가장 늦은 것**을 30분마다 확인해, 바뀌었으면 바이어 · 계약 · 대차만 뽑아 CRM 에 들입니다(원장 파일 자체는 VM 디스크 · 버킷에 남기지 않음). 폴더는 회사 Workspace 계정에 있고 CRM 은 다른 계정의 GCP 프로젝트라, 폴더를 CRM 전용 서비스 계정 **`g9-crm-drive@<프로젝트>.iam.gserviceaccount.com` 에 '뷰어'로 공유**합니다(키 파일 없음 — 그 폴더만 읽힘). PC 의 `G:\` 경로는 VM 이 볼 수 없어 drive.google.com 의 폴더 주소로 지정합니다. 2차(ERP 연결 시 자동 연동)는 만들지 않음 |
| Q89 ERP 원본 · CRM 읽기 전용 | 화면에 ERP 자료를 고치는 단추 없음. 불러오기가 실패하면 이전 것을 그대로 보임 |
| Q90 들이는 범위(검토 4.3 표) | 바이어(코드 · 국적 · 이름 · 전화 · 이메일 · 메신저 · 별칭) · 계약(계약서 번호 · 계약일 · 차종 · 연식 · VIN 끝 6자리 · 금액 · 받은 금액 · 상태 · 완납일 · 출고일 · 문서) · 대차(청구 · 입금 · 미수 합계 · 최근 입금일 · 계약별 미수). 들이지 않음: 매출이익 · 원가 · 전표 금액 · 거래처 · 차량번호 · 매입 담당 · 메모 · 계약서 파일 · VIN 전체 |
| Q91 연결된 고객만 전체 번호 | 화면 자료의 전체 번호 · Telegram 사용자 ID 는 ERP 바이어에 연결된 고객에게만. 나머지는 끝 4자리 그대로. Telegram 연락처 '확인' 후보도 끝 4자리 |
| Q92 MTProto | VM 이 회사 Telegram 계정에 기기 하나로 로그인(`sudo g9crm cred set tg-user`). ① 연락처(친구 목록)를 읽어 ERP 바이어와 맞춤 — 맞은 것만 저장 ② 화면에서 **승인한** 메시지를 회사 계정으로 보냄(`sudo g9crm tg send on` 뒤 · 24시간 제한 없음). 받기는 0.9.x 챗봇 그대로 |
| Q93 대화 탭 '바이어' | [대화 \| 바이어] 전환 — ERP 바이어 전체, 정렬 6가지(국가별 · 이름 ↑ · 이름 ↓ · 최근 계약 · 계약 금액 · 장기 재고), 검색. 고르면 이어진 고객들의 대화를 합쳐 보이고 오른쪽에 바이어 칸(바이어 정보 · 계약 내역 · 대차 내역) |
| Q94 제안만(1차) | 거래에 같은 바이어의 ERP 계약 후보 → [ERP 계약 연결], ERP 입금 · 완납 · 출고 → 단계 7 · 10 · 13 '제안' 줄(누르면 단계 창이 더할 금액 · 날짜를 채워 열림 — 저장은 담당자). 2차(확정 자동 연동)는 만들지 않음 |
| Q95 한 번에 | 키트 0.10.0 하나. 0.9.2 로 계획했던 봇 발송기는 만들지 않음 — Telegram 발송은 회사 계정 세션이 맡음 |

| 새 것 | 내용 |
| --- | --- |
| ERP 원장 읽기 | `g9-crm-sync` 가 `erp.env` 의 Drive 폴더를 30분마다(`ERP_DRIVE_INTERVAL_MIN`) 확인 — 같은 파일 · 같은 내용이면 건너뜀, 바뀌면 원장(64MB 까지)을 메모리로 받아 바이어 · 계약 · 대차만 한 번에 바꿔 넣음. 실패하면 이전 것 그대로 + `[ERP 원장]` 에 까닭. 바이어 수가 반 넘게 줄어든 원장은 들이지 않음(`erp import --force` 로만) |
| 회사 Telegram 계정 세션 | 서비스 `g9-crm-tg-user`(자기 uid): 연락처 6시간마다(`tg contacts` 로 바로) → 바이어 · 고객과 맞은 것만 저장 · `tg send on` 이면 승인한 Telegram 발송을 3초 간격 · 하루 100건까지 · 상태(`tg user`). 로그인 · 끊기는 `cred set tg-user` · `cred clear tg-user` |
| DB | 마이그레이션 `011_buyers`: `crm_erp_imports` · `crm_erp_buyers` · `crm_erp_contracts` · `crm_buyer_links` · `crm_tg_account_contacts` · `crm_tg_account_status`, `crm_dispatches` 에 발송 칸(보낼 차례 · 보내는 중 · 보냄 · 보내지 못함) |
| GCP | API 2개(Drive · IAM Credentials) · 서비스 계정 `g9-crm-drive`(역할 없음) · `g9-crm-vm` 에 그 계정 하나의 토큰 생성자 권한 — bootstrap 이 만듦(다시 실행해도 그대로) |
| 명령 | `erp drive [<폴더 URL 또는 ID> \| off]` · `erp import [--force] [<JSON 경로>]` · `cred set tg-user` · `cred clear tg-user` · `tg send [on\|off]` · `tg contacts` · `tg user` · `log tg-user`. `status` 에 `[ERP 원장]` · `[Telegram 계정(MTProto)]` |
| 화면(Apps Script `crm-0.10.0`) | 대화 탭 [대화 \| 바이어] · 바이어 칸 · 대화 시작 링크 · 바이어 연결 · Telegram 연락처 확인 · 거래의 ERP 계약 · 단계 제안 · 발송 상태(4장) |
| 개인정보처리방침 | Telegram 절에 '회사 계정의 연락처를 읽어 바이어와 맞은 것만(이름 · 번호 · 사용자 이름 · ID) 보관 · 담당자가 승인한 메시지를 회사 계정으로 보냄(자동 발송 없음)' — `sudo g9crm privacy` 를 다시 실행해야 올라감 |

**출시 전 검토(6관점 — 보안 · ERP 불러오기 · 발송 · 바이어 연결 · 화면 · 운영).** 보고 53건(겹친 것을 빼면 45건) 가운데 44건을 고치고 1건은 남김. 큰 것: ① 이미 보낸 Telegram 메시지가 '보내지 못함'으로 남을 수 있던 오류 분류(Telegram 이 중복 발송을 코드 500 으로 알림) — 보낸 것으로 기록 ② 수신 거부가 초안보다 늦게 기록되면 승인 · 발송이 통과되던 판정 — 고객이 그 뒤에 쓴 것이 없으면 막음, 바이어에 이어진 다른 채널의 거부도 막음 ③ 단계 제안을 연달아 따르면 입금액이 두 번 더해지던 것 — '더할 금액'만 채움 ④ ERP 날짜 형식에 따라 계약이 빠지던 것 · 깨진 이모지 하나로 불러오기가 계속 실패하던 것 ⑤ 로그인 · 계정 확인 명령의 세션을 같은 계정으로 도는 다른 서비스가 읽을 수 있던 것 — 전용 계정 `g9crm-tg` ⑥ `cred set tg-user` 를 두 창에서 함께 돌리면 확인하지 않은 세션이 들어갈 수 있던 것 — 잠금 ⑦ 연결이 끊긴 사이 GramJS 가 쥐고 있던 발송이 나중에 나가던 것 — 그 클라이언트를 버림 ⑧ 바이어 이름 · 별칭의 연도 · 색상 낱말이 가려지던 것. 남긴 1건: buyers.json 이 최대(바이어 2,000 · 계약 20,000 — 약 8MB)일 때 Telegram 상태가 바뀌면 화면이 다시 받음(실제 규모에서는 수백 KB).

**설치 · 업데이트 순서** (0.9.x 에서 — 9장 'v0.9.x → v0.10.0' 과 19장):

1. Cloud Shell: 지금과 같은 명령으로 0.10.0(처음에 붙인 `APPROVERS=` 도 같이)
   ```bash
   rm -rf g9-crm-kit && tar xzf g9-crm-kit-v0.10.0.tgz && WEBHOOK_MODE=cloudrun AAA_NORM_BUCKET=g9-g9auto-data AAA_VM=g9-collector bash g9-crm-kit/cloud/bootstrap.sh
   ```
   PC 에서는 `g9crm-install.ps1`(버전이 가장 높은 키트 — 0.10.0). 끝에 `== 완료 — v0.10.0 crm-ok mq-ok` 와 `ERP 원장 폴더 공유 대상(뷰어): g9-crm-drive@g9auto.iam.gserviceaccount.com`.
2. Apps Script: `Index.html` · `Code.gs`(`crm-0.10.0`) 다시 붙여넣기 → `BUCKET` → 새 버전 배포. `?diag` 에 `crm-0.10.0`.
3. Google Drive(웹): ERP 마감 원장 폴더 › 공유 › 1번의 `g9-crm-drive@…` 를 **뷰어**로.
4. CRM VM: `sudo g9crm erp drive <폴더 주소>` → 폴더 이름 · 최신 마감 원장 확인 → `yes` → 1분 안에 첫 불러오기(바로: `sudo g9crm erp import`) → `sudo g9crm status` 의 `[ERP 원장]` · 화면 대화 탭 [바이어]. ERP 화면의 바이어 · 계약 수와 한 바이어의 미수금을 비교해 주세요(PRD Q97).
5. https://my.telegram.org 에 **회사 Telegram 계정 번호로** 로그인 › API development tools → api_id · api_hash.
6. CRM VM: `sudo g9crm cred set tg-user` → 안내를 읽고 api_id · api_hash · 회사 번호 → 로그인 코드(보통 Telegram 앱으로) · 2단계 비밀번호 → `계정: …` 이 회사 계정이면 `yes`.
7. `sudo g9crm tg user`(연락처 맞춤 건수) · 화면 [바이어] 위 'Telegram 연락처 확인 n건'(이름이 비슷한 연락처 → [연결] · [아님]).
8. 보낼 준비가 되면 `sudo g9crm tg send on` — 그 뒤 화면에서 승인한 Telegram 메시지가 회사 계정으로 나감(3초 간격 · 하루 100건).
9. `sudo g9crm privacy` 다시 → `/privacy` 의 Telegram 절에 연락처 · 발송 문장.

### v0.9.1 — Telegram 연결 실패(getMe · TypeError) 고침 (2026-10-15 요청)

요청(CRM VM 화면 그대로):

```
봇 확인(getMe) 실패: Telegram Bot API 에 닿지 못했습니다(getMe · TypeError) — VM 에서 api.telegram.org 로 나가는 연결을 확인하세요
이 토큰의 봇을 확인하지 못했습니다(위 메시지) — 저장하지 않았습니다.
```

| 요청 | 반영 |
| --- | --- |
| `sudo g9crm cred set telegram` 이 봇 확인(getMe)에서 멈춤 | **원인:** VM 의 Node.js 22 는 주소가 둘(IPv4 · IPv6)인 이름에 연결할 때 주소마다 **250ms** 만 기다리고 다음 주소로 넘어갑니다. VM 에는 IPv6 경로가 없어 IPv6 시도는 바로 실패하고, 유럽에 있는 api.telegram.org 는 서울에서 TCP 연결에 250ms 넘게 걸릴 수 있어 IPv4 시도까지 중간에 끊겨 `fetch failed`(TypeError)가 났습니다. 네트워크(Cloud NAT · 방화벽) 문제가 아닙니다 — 설치 때 nodejs.org · apt 는 같은 길로 받았습니다. 경매 분석(g9-collector) 텔레그램 알림의 간헐적인 `연결 실패: fetch failed`(v7.11.11 에서 다시 시도로 덮음)도 같은 원인으로 보입니다. |
| 고친 것(0.9.1) | ① 모든 `crm` 명령 · 서비스가 IPv4 를 먼저 쓰고 주소마다 5초까지 기다림 ② 실패하면 원인 코드를 보임(예: `getMe · TypeError · ETIMEDOUT/ENETUNREACH` — 주소 · 토큰은 안 보임) ③ 토큰을 쓰는 명령(`cred set telegram` 의 봇 확인 · `tg webhook` · `tg webhook off` · `tg status`)은 응답 없는 호출을 1.5초 · 3초 뒤 두 번 더(그래도 안 되면 `… · 3번 시도`) — `g9-crm-tg-worker` 는 ①만(원래대로 미뤘다가 다시) ④ 안내에 토큰 없이 확인하는 명령 `curl -sI https://api.telegram.org`(첫 줄에 302 면 닿음). 시험: 실제 소켓으로 같은 상황(느린 IPv4 연결 + 닿지 않는 IPv6)을 만들어 0.9.0 설정은 실패, 0.9.1 은 응답 |
| 바뀌지 않은 것 | Apps Script(`crm-0.9.0`) 그대로 — 다시 붙여넣지 않습니다. `g9crm-install.ps1` 그대로. Telegram 발송기는 **0.9.2** 로(0.9.1 은 이 고침) — 화면의 'Telegram 발송은 0.9.1 부터' 문구는 발송 판에서 고침 |

**설치 · 업데이트 순서** (0.9.0 에서):

1. Cloud Shell: 지금과 같은 명령으로 0.9.1(처음에 붙인 `APPROVERS=` 도 같이)
   ```bash
   rm -rf g9-crm-kit && tar xzf g9-crm-kit-v0.9.1.tgz && WEBHOOK_MODE=cloudrun AAA_NORM_BUCKET=g9-g9auto-data AAA_VM=g9-collector bash g9-crm-kit/cloud/bootstrap.sh
   ```
   PC 에서는 `g9crm-install.ps1`(폴더에서 가장 높은 0.9.x 를 고름). 끝에 `== 완료 — v0.9.1 crm-ok mq-ok`.
2. CRM VM: `sudo g9crm cred set telegram` 다시 → 저장하기 전에 봇이 나옴(`봇 @… (표시 이름 …) · Business Mode … · 웹훅: …`) → 맞으면 `yes`. 그다음은 v0.9.0 순서 5~8 그대로(봇 준비 3번을 아직 안 했으면 먼저).
3. 그래도 `닿지 못했습니다(… · <코드>)` 가 나오면: VM 에서 `curl -sI https://api.telegram.org` 의 첫 줄과 그 코드를 알려 주세요(토큰은 붙여넣지 마세요).

### v0.9.0 — Telegram 수신: 회사 계정 챗봇 연결 · 지금 중계 웹훅 (2026-10-15 결정)

답(그대로, 회사 번호는 가림): "1. 진행 예정>현재 단계: 메타 비지니스 인증 절차 진행 중" · "2. 추가: 권장 수용" · "3. 회사 계정에 봇 연결>웹훅>CRM어플 응대: 검토 요청(현재 WhatsApp 방식 동일)" · "4. 현재 메타 등록번호 +82 10…5991 동일 적용, 기존 봇 사용>봇 이름: g9yangs" · "5. 웹훅(현재 WhatsApp 메서드 인스턴스 적용), 받기 먼저" · "6. 고려대상 아님. 참조 사항. 실제 연락처 상 바이어와 통신용 * 국가별 메신저 사용 현황은 현재 개발에서 고려 대상은 아님." · "7. 검토요청: Telegram으로 갈 때 제약: 24시간 안에 메시지를 보낸 대화뿐 * 보완방안: 고객 입력 메세지.데이터>웹훅>CRM앱>GCP저장소 * 참고사항: Telegram Business 계정 연간 구독 신청 완료". 근거와 결정 표: `PRD.md` §3 D24(Q81~Q86), 검토 2건(3 · 7): `docs/TELEGRAM_CHANNEL_REVIEW.md` 10장.

| 요청 | 반영 |
| --- | --- |
| 1 WhatsApp — 메타 비즈니스 인증 중 | P2 계속(Q81): 비즈니스 인증 → 앱 검수(고급 액세스) → `sudo g9crm wa connect` 다시. 0.8.x 의 WhatsApp 은 그대로 — 수신기는 '연결 전' 모드, 명령 · Cloud Run 중계 바뀐 것 없음 |
| 2 추가 채널 | Telegram 을 WhatsApp **옆에** 더함(Q82) — 같은 고객 · 메시지 로그 · 분류 · 문의 · 화면, 채널 값 `telegram` |
| 3 회사 계정에 봇 연결 > 웹훅 > CRM 앱 응대 | WhatsApp 공존과 같은 구조로 됨(Q83, 검토 10.1): 고객은 회사 Telegram 계정에 쓰고, 직원은 휴대폰 Telegram 앱 · Telegram Web 에서 답하고, 연결한 봇이 그 계정의 1:1 대화(받은 메시지 · 직원 답장 · 수정 · 삭제)를 웹훅으로 → CRM 화면. 다른 점: 연결 **전** 이력 없음 · 고객은 Telegram 사용자 ID 로 식별(번호 없음) · `sudo g9crm tg allow <사용자 ID>` 로 허용한 회사 계정만 기록(ID 는 `tg status` 에 나옴 — ID 없이 `tg allow` 는 허용 대기 목록만 보임) |
| 4 같은 회사 번호 · 기존 봇 "g9yangs" | 회사 번호 +82 10…5991 의 Telegram 계정에 봇을 연결(Q84). "g9yangs" 는 **경매 분석(g9-collector) 알림 봇이 아닐 때만** 씀 — `sudo g9 cred set telegram` 으로 넣은 그 봇은 getUpdates 로 받고 있어, 웹훅을 걸면 오토벨 주소 받기가 멈춤 → 그때는 다른 프로그램이 쓰지 않는 봇(없으면 @BotFather 에서 하나 더, 검토 10.3). `sudo g9crm cred set telegram` 은 토큰을 받으면 **저장하기 전에** 그 봇(`@사용자명` · 표시 이름 · Business Mode · 웹훅 상태)을 보이고 — 웹훅이 없는 봇이면 getUpdates 로 그 봇을 쓰는 프로그램(경매 분석 알림 봇 등)이 멈춘다고 경고 — `yes` 를 입력해야 저장 |
| 5 지금 중계 · 받기 먼저 | 같은 Cloud Run 중계 `g9-crm-wa-relay` → VM caddy :8791 → 새 경로 `/webhooks/telegram` → 127.0.0.1:8793(Q85). **Cloud Run 재배포 · 새 GCP 자원 없음.** 받기만 — `TG_SEND_ENABLED=false`, 보내는 코드 없음(발송은 0.9.1) |
| 6 메신저 분포 | 개발 고려 대상 아님(Q86) — 두 채널을 같이 받음 |
| 7 24시간 제약 · 보완 방안 | 24시간은 **봇이 회사 계정 이름으로 보낼 때만**(0.9.1) 걸리고 받기에는 없음(검토 10.2). 제안한 보완이 곧 0.9.0 의 수신 구조: 고객 메시지 → 웹훅 → VM 의 CRM PostgreSQL → CRM 화면, 첨부(20MB 이하) → CRM 버킷(서울) `media/telegram/`. 남는 제약: 전달 못 한 웹훅 업데이트는 Telegram 이 24시간만 보관 · 20MB 넘는 파일 · 연결 전 이력(18장 '알아 둘 것'). 연간 구독도 18장 |

| 새 것 | 내용 |
| --- | --- |
| 서비스 2개 | `g9-crm-tg-webhook`(127.0.0.1:8793 — 자기 uid, DB 계정 `crm_tg_ingest` 는 수신함에 넣기만, 봇 토큰 없음) · `g9-crm-tg-worker`(수신함 → 회사 계정 허용 확인 → 고객 `CTG-…` · 메시지 로그 · 분류 · 문의 초안 · 첨부 저장). 둘 다 `sudo g9crm cred set telegram` 뒤에 켜짐 |
| 경로 | caddy `/webhooks/telegram` → 127.0.0.1:8793(본문 1 MiB 까지) — 중계 · 도메인 방식 모두. 다른 경로는 그대로 |
| DB | 마이그레이션 `010_telegram`: `crm_tg_inbox`(웹훅 원본) · `crm_tg_connections`(챗봇 연결) · `crm_tg_owners`(허용 · 거부한 회사 계정) · `crm_tg_contacts`(Telegram 프로필) · `crm_tg_media`(첨부 받기) · `crm_tg_deleted`(메시지보다 먼저 온 삭제의 표시, 8일), 식별자 종류 `tg_user_id` · `tg_username`. 웹훅 DB 계정 `crm_tg_ingest` 와 `tg-ingest-db.env` 는 설치가 만듦 |
| 명령 | `sudo g9crm cred set telegram` · `tg webhook [--force\|off]` · `tg status` · `tg allow <사용자 ID>`(ID 없이는 허용 대기 목록만) · `tg deny <사용자 ID>` · `tg media-retry` · `log tg-webhook\|tg-worker`. `status` 에 `[Telegram 웹훅]` · `[Telegram 연결]`, `[발송]` 줄에 `WA_SEND_ENABLED` · `TG_SEND_ENABLED` 둘 다(7장 · 18장) |
| 화면(Apps Script `crm-0.9.0`) | 채널 표시(WhatsApp · Telegram) · Telegram 고객은 번호 대신 `TG …1234`(Telegram 사용자 ID 끝 4자리 — 사용자 이름은 버킷에 안 감) · 말풍선 '수정됨' · '삭제됨' · 회사 쪽 답장은 보낸 쪽대로 'Telegram (직원)' · 'Telegram (자동 · 예약)'(회사 계정의 부재 · 인사 · 예약 메시지) · 'Telegram (봇)' · 고객 계정이 자동으로 보낸 메시지에는 '자동 응답' 표시(완료로 저장 — 문의가 되지 않음) · Telegram 고객의 보내기 칸은 꺼짐("Telegram 발송은 0.9.1 부터 — Telegram Web 에서 답하세요") · 발송 승인 머리에 두 설정 `WA_SEND_ENABLED` · `TG_SEND_ENABLED`. Telegram 고객의 [승인 요청]과 Telegram 발송 승인은 VM 이 거절(6장). 관리 화면도 같게(이전 판 보기 · 'Telegram (직원 / 자동 · 예약 메시지 / 봇)' · '자동 응답' 표시 · 방향 걸러 보기 '회사 쪽 답장 (echo)') |
| 개인정보처리방침 | `/privacy` 에 '3. 받는 Telegram 정보'(사용자 ID · @사용자 이름 · 프로필 이름 · 언어, 1:1 대화와 수정 · 삭제 표시 — 고친 메시지는 고치기 전 내용을 최근 10개까지(바꾼 첨부 포함), 지운 메시지도 삭제 표시와 함께 보관, 첨부 20MB 이하, 번호는 연락처를 공유할 때만) · 처리자 Telegram(서버는 한국 밖) · AI 서비스에는 고객 이름(프로필 이름 · Telegram 이름 · 사용자 이름)과 알아볼 수 있는 연락처(이메일 · 메신저 아이디 · '+' 와 국가 번호로 쓰거나 앞에 'tel' 을 붙인 전화번호 등)를 가린 뒤 보냄 — 알아보지 못한 연락처(숫자만 쓴 전화번호 등)는 쓴 그대로 갈 수 있고, 이름 가운데 차량 제조사 · 차종 낱말은 그대로 둔다고 적음 · 웹훅 원본 30일 · Telegram 에서 `/stop`. `sudo g9crm privacy` 를 다시 실행해야 바뀐 페이지가 올라감 |

**설치 · 업데이트 순서** (0.8.x 에서):

1. Cloud Shell: 지금처럼 같은 `WEBHOOK_MODE` 로(Cloud Run 중계 그대로 — 처음에 붙인 `APPROVERS=` 도 같이)
   ```bash
   rm -rf g9-crm-kit && tar xzf g9-crm-kit-v0.9.0.tgz && WEBHOOK_MODE=cloudrun AAA_NORM_BUCKET=g9-g9auto-data AAA_VM=g9-collector bash g9-crm-kit/cloud/bootstrap.sh
   ```
   PC 에서는 `g9crm-install.ps1`(0.9.x 키트를 먼저 고름 — 끝의 '다음' 안내에 Telegram 4번은 0.9 키트일 때만 나옴). 끝에 `== 완료 — v0.9.0 crm-ok mq-ok` 와 `Telegram 웹훅: https://g9-crm-wa-relay-….run.app/webhooks/telegram (같은 중계 — 재배포 없음)` · Telegram 순서 ①~⑤ · `공개 주소가 바뀌면 설치가 웹훅을 다시 등록합니다 — 확인: sudo g9crm status 의 [Telegram 연결]`.
2. Apps Script: `GS_VERSION` 이 `crm-0.9.0` 으로 바뀜 → `Index.html` 과 `Code.gs` 를 다시 붙여넣기 → `BUCKET` 다시 → 새 버전 배포(4장 갱신). `?diag` 에 `crm-0.9.0`.
3. 봇: "g9yangs" 가 경매 분석 알림 봇("[G9 클라우드] …" 알림이 오는 대화방의 봇)이면 쓰지 않고 다른 프로그램이 쓰지 않는 봇(없으면 @BotFather `/newbot`), 아니면 "g9yangs" 그대로. 그다음 @BotFather › `/mybots` › 봇 › Bot Settings › **Business Mode 켜기**.
4. CRM VM: `sudo g9crm cred set telegram` → 봇 토큰(화면에 안 보임) → 저장하기 전에 그 봇이 나옴(`봇 @… (표시 이름 …) · Business Mode … · 웹훅: …` — 웹훅이 없는 봇이면 getUpdates 경고) → 3번의 봇이 맞으면 `yes` → 웹훅 비밀 값은 VM 이 만들고 바로 웹훅 등록(`웹훅 … — 등록됨(주소 일치)`).
5. 회사 Telegram 계정(휴대폰 앱) › 설정 › Telegram Business › 챗봇 → `@봇 사용자명` → 대화 범위 고르기 → **권한은 모두 끄기**(받기만).
6. CRM VM: `sudo g9crm tg status` → '허용 대기' 계정이 회사 계정인지(@사용자명 · 이름) 확인 → 그 줄의 `sudo g9crm tg allow <사용자 ID>`(모르는 계정은 `sudo g9crm tg deny <사용자 ID>`).
7. 다른 Telegram 계정에서 회사 계정으로 시험 메시지 → CRM 화면 대화 탭에 Telegram 표시 · `sudo g9crm status` 의 `[Telegram 연결]`.
8. `sudo g9crm privacy` 다시 → `/privacy` 에 Telegram 절.

- Cloud Run 은 다시 배포하지 않습니다 — 중계는 모든 경로 · 헤더를 바꾸지 않고 넘기므로 VM caddy 에 경로 하나만 더함.
- 웹훅을 끌 때(`WEBHOOK_MODE=off`)는 **먼저** `sudo g9crm tg webhook off` — 아니면 Telegram 이 닿지 않는 주소로 계속 보내다 24시간 뒤 버림.
- 지운 메시지(Q87 기본값): CRM 은 기록을 남기고 '삭제됨' 으로 표시(문의 초안이었으면 닫음). 삭제가 그 메시지보다 먼저 처리돼도(미룬 업데이트는 따로 다시 시도됨) 메시지는 '삭제됨' 으로 기록되고 문의가 되지 않습니다. `/privacy` 에도 그렇게 적혀 있습니다.
- 공개 주소가 바뀌면(도메인 ↔ Cloud Run 중계 · 중계를 새로 만듦) 설치가 Telegram 웹훅을 새 주소로 다시 등록합니다. 못 하면 `!! Telegram 웹훅을 새 주소로 다시 등록하지 못했습니다 — …` 줄이 나오고, 성공할 때까지 다음 설치 때마다 다시 시도합니다(18장).
- 허용한 회사 계정의 메시지는 연결 상태와 상관없이 바로 기록합니다 — 보류는 아직 허용하지 않은 계정의 것만(7일). Telegram 에 연결을 묻다 일시 장애가 나면 그 업데이트는 버리지 않고 미뤘다가 다시 하고(7일까지), 첨부도 일시 장애면 7일까지 다시 받습니다(파일 자체 오류는 5번 — 받지 못한 것은 `sudo g9crm tg media-retry`, 18장 '알아 둘 것').

### v0.8.2 — PC 의 PowerShell 에서 설치: `windows/g9crm-install.ps1` (2026-10-14 요청)

요청(그대로): "0.8.x를 WEBHOOK_MODE=cloudrun>powershell 설치 실행 프롬프트 생성 요청". 근거: `PRD.md` §3 D23 보충(v1.23).

| 무엇 | 반영 |
| --- | --- |
| PowerShell 설치 실행 | **`g9crm-install.ps1`**(키트와 따로 받는 파일): 키트 SHA-256 확인 → gcloud 로그인 · 프로젝트 확인 → Cloud Shell 에 올리기(`gcloud cloud-shell scp`) → Cloud Shell 에서 `WEBHOOK_MODE=cloudrun AAA_NORM_BUCKET=g9-g9auto-data AAA_VM=g9-collector bash g9-crm-kit/cloud/bootstrap.sh`(`gcloud cloud-shell ssh`). 3장 'PC 의 PowerShell 에서' |
| 0.8.x | 지정하지 않으면 스크립트 폴더 · 현재 폴더 · 다운로드 · 다운로드\G9-cloud 에서 가장 높은 `g9-crm-kit-v0.8.*.tgz` |
| 끊겨도 계속 | 설치는 Cloud Shell 안에서 백그라운드로(로그 `~/g9crm-install.log`) — PC 창을 닫거나 연결이 끊겨도 계속(보통 10~20분). 그때는 **30분 안에** `-Watch` 로 결과를 봄(Cloud Shell 의 gcloud 로그인은 PC 가 붙어 있는 동안만 연장됨). 이미 돌고 있으면 두 번째로 시작하지 않음 |
| gcloud 가 없으면 | `-Manual`(자동 전환): Cloud Shell 에 붙여넣을 한 줄(SHA-256 확인 포함)을 클립보드에 복사하고 Cloud Shell · 키트 폴더를 엶 |
| 성공 판정 | Cloud Shell 쪽 실행 파일이 마지막에 알리는 결과 줄로만 — `== 완료 — v… crm-ok mq-ok` 이고 bootstrap 이 0 으로 끝났을 때 '성공'(bootstrap 의 `!!` 줄은 경고로 세어 보임). gcloud 의 종료 코드는 Cloud Shell 쪽 실패를 다 전하지 않음(Windows 에서는 1 만 전함) |
| 비밀 값 | 묻지도 저장하지도 않음. gcloud 로그인은 사용자가 직접(`gcloud.cmd auth login`) |

키트 0.8.2 는 0.8.1 과 CRM 코드가 같고, 다른 것은 이 README 와 bootstrap 이 VM 설치 로그를 **이번 실행의 줄만** 보여 주는 것(전에는 같은 이름의 앞선 실행 — 실패한 실행의 `!!` 줄까지 — 이 섞여 보일 수 있었음)뿐입니다. 0.8.1 을 이미 설치했으면 다시 설치하지 않아도 됩니다.

### v0.8.1 — Meta 개발자 앱 설정 보충: 유효한 OAuth 리디렉션 URI (2026-10-14 요청)

요청(그대로): "https://developers.facebook.com/apps/ 현재 로그인 가입 상태" · "LLM용복사 첨부"(Meta 문서 *Facebook Login for the Web with the JavaScript SDK*). 근거: `PRD.md` §3 D23 보충(v1.22).

| 무엇 | 반영 |
| --- | --- |
| 개발자 계정 가입 · 로그인 | 10장 2번(Meta 개발자 앱 만들기)부터 진행. 앱 ID · 앱 시크릿 · 설정 ID 를 얻음 |
| 첨부 문서와 맞춰 봄 | 연결 페이지(`wa connect`)가 문서의 JavaScript SDK 부분(SDK 불러오기 · `FB.init` · `FB.login`)을 이미 함 — **코드를 따로 만들 필요 없음**. 다른 점: 일반 Facebook 로그인(`scope: public_profile,email` · `/me` · 로그인 버튼 · `FB.logout`)이 아니라 **Facebook 로그인(비즈니스)의 구성 ID**(`config_id`)로 WhatsApp Embedded Signup 을 엶 |
| 빠져 있던 설정 | **유효한 OAuth 리디렉션 URI** `https://<중계 주소의 호스트>/` — Meta 는 연결을 연 페이지의 도메인이 'JavaScript SDK 허용 도메인'과 '유효한 OAuth 리디렉션 URI' **둘 다**에 있어야 WABA ID · 번호 ID · 코드를 돌려줌. 10장 2번 · bootstrap 끝 안내 · 연결 페이지의 '창이 바로 닫혔다면' 안내에 넣음 |
| 개발 모드 로그인 | 앱이 개발 모드이면 앱 역할(관리자 · 개발자)이 있는 Facebook 계정만 로그인됨 — 앱을 만든 계정(= 비즈니스 포트폴리오 관리자)으로 연결(10장 7번) |
| Graph 버전 | 첨부 문서의 최신 v25.0 과 달리 키트는 v24.0(지원 기간 안 — 바꿀 것 없음) |

설치: 0.8.0 을 이미 설치했으면 다시 설치하지 않아도 됩니다(바뀐 것은 안내 문구뿐 — Meta 앱에 리디렉션 URI 만 넣으면 됨). 아직이면 9장 'v0.7.0 → v0.8.0' 절차(지금은 0.8.2 키트).

### v0.8.0 — WhatsApp 번호 연결(Cloud Run 중계 · 연결 페이지 · 동기화) · ERP 접속 포인트 (2026-10-13 결정)

답(그대로): "1. 키트 0.8.0을 만들까요?> 네" · "2. 없습니다.>W2 진행" · "3. Automotive ERP 진행 중에 있음. 구상 예정 임. ERP 접속 포인트만 형성>추후 구현에서 접속 포인트 사용 예정" · "4. 브라우저|앱 2가지 다 사용>브라우저 기반 연동 이용 예정". 근거와 결정 표: `PRD.md` §3 D23.

| 답 | 반영 |
| --- | --- |
| 키트 0.8.0 | 아래 전부 |
| 도메인 없음 → W2 | **Cloud Run 중계**(`WEBHOOK_MODE=cloudrun`): 공개 주소 `https://g9-crm-wa-relay-….run.app` 이 받은 요청을 **바꾸지 않고** CRM VM 내부 IP(8791)로 넘김 — VM 에 외부 IP · 도메인 없음, Cloud Run 에는 비밀 값 · 저장 없음, 서명 확인은 VM 수신기. 버킷을 거치는 방식(W2)은 원문이 버킷에 남아 쓰지 않음(10장) |
| ERP 접속 포인트만 | 거래가 바뀔 때마다(만들기 · 단계 · 수정 · 자동 이동) 한 줄씩 쌓이는 **변경 피드**와 연결 키 `erp_ref` · `sudo g9crm erp feed\|ack\|link\|status` · 계약 `erp-feed/0.1`(`docs/ERP_INTERFACE.md`). 아무것도 보내지 않고, 고객 이름 · 번호 · 메모 · 대화는 넣지 않음(17장) |
| 브라우저 · 앱 → 브라우저 | 연결 뒤 PC 는 **브라우저 WhatsApp Web** 만(Windows 앱은 공존 미지원 — 거기서 보낸 답장은 CRM 에 남지 않음) |

| 새 것 | 내용 |
| --- | --- |
| 번호 연결 | `sudo g9crm wa connect` 가 1회용 연결 페이지(Embedded Signup v4 · 공존)를 열고, PC 브라우저에서 연결이 끝나면 코드 → 토큰 교환 · 계정 확인 · 앱 구독 · 서비스 다시 시작까지 함(10장) |
| 웹훅 '연결 전' 모드 | `sudo g9crm cred set wa-hook`(앱 시크릿 · 확인 토큰 두 개)만으로 웹훅을 켜서 Meta '확인 및 저장'을 먼저 통과 — 연결 전에 온 서명된 본문은 보관만 하고, 수신 서비스는 연결된 계정 것만 처리(대시보드 '테스트' 예시는 건너뜀) |
| 동기화 | `sudo g9crm wa sync` — 연락처 → 과거 대화(최대 180일). 연결 뒤 24시간 안, 이 계정의 웹훅이 한 번이라도 온 뒤, 종류마다 한 번만(어기면 명령이 거절) |
| 연락처 · 연결 알림 | `smb_app_state_sync`(Business 앱 연락처 이름 — 고객이 이름 없이 오면 이 이름을 씀) · `account_update`(연결 · 해제 알림 — `wa status` 에 보임) |
| 개인정보처리방침 | `sudo g9crm privacy` → `<공개 주소>/privacy`(한국어 · 영어, Meta 앱 기본 설정에 넣을 주소) |
| 최소 권한 | 웹훅 프로세스는 DB 계정 `crm_wa_ingest`(수신함에 넣기만)와 앱 시크릿 · 확인 토큰만 가짐. 접근 토큰은 `wa subscribe` · `wa sync` · `wa status` 명령만 읽음. 자격 증명 파일을 `wa-hook` · `wa-ids` · `wa-token` 셋으로 나눔(0.7.0 의 `wa.env` 는 설치 때 자동으로 나눔) |
| 로그 | Cloud Run 중계의 요청 · 출력 로그는 남기지 않음(`_Default` 싱크 제외 `g9-crm-wa-relay-logs` — 주소에 확인 토큰 · 1회용 링크가 실림). VM 쪽 로그는 그대로 |

Apps Script 는 그대로(`crm-0.7.0`).
### v0.7.1 — v0.7.0(새 디자인 · 거래 진행)과 v0.6.2 · v0.6.3(웹 게시 인계 · 웹 시안)을 합침 (2026-10-12 — STUDIO 시안 브랜치, v0.11.0 에 합침; 사용자 VM 이 0.8.0 전에 거친 판 — v0.11.1 · v0.12.1 절)

두 갈래에서 따로 나온 키트를 하나로 합친 판입니다. 기능은 아래 v0.7.0 · v0.6.3 · v0.6.2 절 그대로이고 새 기능은 없습니다. 근거: `PRD.md` §3 D22(v1.19) · D26(v1.30) · D27(v1.31).

| 지금 설치된 판 | 할 일 (자세히는 9장 "업데이트") |
| --- | --- |
| v0.7.0 | 이 키트로 `bootstrap.sh` 다시 실행 → 마이그레이션 `007_web_posts` · `008_web_drafts`(그때 이름 — 0.11.0 의 `012_web_posts` · `013_web_drafts`), MQ `/studio`, 서비스 `g9-crm-web-posts` · `g9-crm-studio` 가 더해짐. Apps Script 는 그대로(`crm-0.7.0`) |
| v0.6.3 · v0.6.2 | 이 키트로 `bootstrap.sh` 다시 실행 → 마이그레이션 `007_deals` 가 더해짐. Apps Script 는 새 판(`crm-0.7.0`)으로 다시 붙여넣기 |
| v0.6.1 이하 · 처음 | 이 키트로 `bootstrap.sh`(2장) |

- **마이그레이션 번호(그때):** `007_deals`(v0.7.0)와 `007_web_posts`(v0.6.2 — 이 브랜치의 그때 이름)는 두 갈래에서 같은 번호 007 로 나왔고, 이 판은 둘 다 이름 그대로 두었습니다(시험: v0.6.3 DB → `007_deals`, v0.7.0 DB → `007_web_posts` · `008_web_drafts`). 사용자 VM 은 0.8.0 전에 이 판(또는 0.6.3)을 거쳤고 — 키트 0.11.0 이 두 마이그레이션을 `012_web_posts` · `013_web_drafts` 로 바꿔 0.10.0 에 합쳤으며(위 v0.11.0 절의 '마이그레이션 번호'), 0.11.1 · 0.12.1 이 옛 이름 줄을 새 이름으로 바꿔 적습니다(v0.11.1 · v0.12.1 절).
- **v0.6.3 위에 v0.7.0 을 설치하지 않습니다** — v0.7.0 에는 웹 게시 인계 · 웹 시안 코드가 없어 그 기능이 빠집니다. 둘 다 필요하면 이 v0.7.1.
- 끝 줄: `== 완료 — v0.7.1 crm-ok mq-ok`.

### v0.7.0 — 화면 새 디자인 · 대화 · 고객 로그 · 거래 진행의 컨트롤 (2026-10-12 요청)

요청(그대로): "UI 시안 생성 완료>첨부 완료 / 완료 디자인 적용>컨트롤 생성 요청" (GPT 시안 `G9-CRM-Elegance.html` · 묶음). 근거와 결정 표: `PRD.md` §3 D22.

| 요청 | 반영 |
| --- | --- |
| 완료 디자인 적용 | Apps Script 화면을 시안대로 바꿈: 왼쪽 메뉴 띠(휴대폰은 아래 탭 막대) · 위 막대의 G9 AUTO TRADERS 로고(보내 준 검정 · 흰색 원본을 잘라 줄인 PNG — 밝게는 검정, 어둡게는 흰색) · 중성색 + 파랑 한 가지 · 얇은 선. 밝게 / 어둡게 / 기기 설정 단추. 탭 7개: **대화**(첫 탭) · 고객 로그 · 거래 진행 · 발송 승인 · 문의·검색 · 메시지 로그 · 요약 |
| 컨트롤 — 대화 | 고객 목록(찾기 · 미처리 · 창 열림 · 거래 중) → 대화(받은 메시지 · CRM · 휴대폰 앱 · 승인 대기 · 승인됨 말풍선, 문의 · 거래 단계 줄) → 고객 · 거래 정보. [처리 완료] [처리 중] [분류 고치기] · **G9 어시스트**(분류가 알려 주는 거래 단계 → [단계 반영], 거래 없는 문의 → [새 거래]) · **[승인 요청]**(쓴 글 → 발송 승인 대기) · [메모 추가] · [새 거래] · [다음 단계] |
| 컨트롤 — 고객 로그 | 숫자 5개(누르면 그 화면) · 고객 목록 · 타임라인(전체 · 메시지 · 문의·검색 · 제시·승인 · 거래 단계 · 메모, 날짜별 최신순) · [대화 열기] |
| 컨트롤 — 거래 진행 | 4묶음(영업 1–3 · 계약 4–8 · 결제 9–11 · 출고·서류 12–14) · 상태(진행·보류 · 보류 · 완료·취소 · 전체) · 14단계 칩 · 고객별 / 단계별(보드) · [새 거래]. 거래 상세: 금액 4칸(제시가 · PI · 받은 금액 · 남은 금액) · 14단계와 시각 · 기록 · [다음 단계] [단계 고르기] [수정] [대화] |
| VM | 표 `crm_deals` · `crm_deal_events` · `crm_customer_notes`(마이그레이션 `007_deals`), 요청 5종 `DEAL_CREATE` · `DEAL_STAGE` · `DEAL_EDIT` · `CUSTOMER_NOTE` · `MESSAGE_DRAFT`, 상태 파일 `state/customers.json`. **탐색 · 제시는 자동**(Q73): 인쿼리 단계 거래는 그 고객의 경매 검색이 저장되면 2 탐색, 차량 제시 발송이 승인되면 3 제시(재고 · 가격) |

거래 규칙(Q72 ~ Q76 기본값): 거래 = PI 한 장(차 여러 대 가능) · 통화 기본 USD · 금액은 내부 값(고객 메시지에 안 들어감) · 7 입금 확인 · 10 완납 확인에서 확인한 입금액 · 입금일(받은 금액에 더함) · 3 제시는 재고 · 가격 따로, 14 서류는 수출신고필증 · 말소증마다 요청 · 전송 · 되돌리기는 메모(이유) 필수 · 기록은 지우지 않음 · 보류 · 취소 · 완료는 [수정]의 상태. 거래는 담당자가 만듭니다(문의에서 자동으로 만들지 않고 G9 어시스트가 제안).

[승인 요청]은 바로 보내지 않습니다: 발송 승인 대기(카드 '직접 작성')에 올라가고, 승인해도 발송은 꺼져 있습니다(`WA_SEND_ENABLED=false`). 고객의 마지막 WhatsApp 메시지에서 24시간이 지났거나(템플릿만 가능) 그 뒤 수신을 거부한 고객이면 VM 이 거절합니다. Apps Script 는 **새 판**(`crm-0.7.0`) — `Code.gs` 와 `Index.html` 을 바꿔 붙여넣어야 새 화면이 보입니다(9장).

### v0.6.3 — 웹 시안 주고받기 · MQ `/studio` (2026-10-12 결정)

결정(그대로, 검토서 "먼저 정해 주실 것"의 답 — 전문은 `PRD.md` §3 D27): ① "인용, STUDIO VM: serverless webpage 생성>CRM: 승인>배포" ② "두 저장소 규칙 통일 요청>CRM 승인 하에 정보 발송 가능" ③ "네>GCP 저장 경로:=g9-g9auto-data/photos/2026-10-06/글로비스_1135" ④ "수집기 저장>CRM 참조 값만 요청|승인" ⑤ "③ 검토 인용>CRM 관리 화면" · "CRM 승인.배포 권리 가짐" ⑥ "MQ VM RabbitMQ GCP 내에 MQ VM 구현 완료" ⑦ "CRM 요청>STUDIO 시안 생성 시작>COLLECOR 자료 요청>STUDIO 전송 데이터 수령 확인>STUDIO 시안 생성 완료>CRM 시안 정보 송부>CRM 승인.배포>MQ VM전송" ⑧ "K Car·오토벨>다시 게시=문제 없음".

| # | 반영 (이 키트 — CRM VM · MQ VM) |
| --- | --- |
| ① 경매장 사진 → 웹 | 경매장 사진(K Car · 오토벨)은 STUDIO VM(`g9-studio`, Catalogue-STUDIO 키트)이 만든 웹 시안에 들어갈 수 있고, **CRM 이 승인해야** 운영 페이지로 배포됩니다. 미리보기 채널(만료 주소)은 승인을 위한 것 |
| ② 규칙 통일 | 경매 출품 정보 · 낙찰가 기반 제시 가격 · 경매장 사진은 **CRM 승인을 거친 것만** 밖으로: CRM 1:1 발송(WhatsApp, `WA_SEND_ENABLED=false` 그대로)과 STUDIO 웹페이지. 낙찰가 · 시작가 원값 · 평가점은 어느 쪽으로도 나가지 않음. 번호판 가림은 웹 관리 화면 설정(기본 필수 — 가림 확인이 안 된 사진은 시안에서 빠지고 셈) |
| ③ 첫 경로 | 관리 화면 **웹 시안**에 사진 폴더 `photos/2026-10-06/글로비스_1135/` 를 넣어 요청 |
| ④ 참조 값만 | CRM 은 사진 폴더 접두어나 재고번호(VIS) 목록만 보냄. 자료 · 사진은 수집기가 STUDIO 에 직접. CRM VM 에 수집기 버킷 `photos/` 권한을 주지 않음 |
| ⑤ 승인키 = CRM 관리 화면 | 관리 화면(127.0.0.1:8765, IAP 터널)의 시안 화면에서 **승인자 이메일 + 승인키** → VM 이 웹 함수 `crmApproveDraft` 에 서명 HTTPS 로 **한 번** → 웹이 키를 확인(5회 잠금)하고 그 버전을 배포 · 자동 게시. 키는 MQ 를 지나지 않고 DB · 로그 · 버킷 · 화면 어디에도 남지 않음 |
| ⑥ MQ VM 그대로 | 있는 `g9-mq` 에 vhost **`/studio`** · 계정 **`studio`** 만 더함(bootstrap 다시 실행 — 기존 vhost · 계정 · 비밀번호 · 큐 · 메시지 그대로). 판 올리기는 따로(PRD Q119) |
| ⑦ 8단계 | `draft.request` → `draft.started` → `data.request` → `data.ready` → `data.received` → `draft.ready` → (`crmApproveDraft`) → `draft.released`. 새 서비스 `g9-crm-studio` 가 STUDIO 알림을 받아 시안 상태를 옮기고, 못 보낸 요청 · 배포 알림을 다시 보냄(21장) |
| ⑧ K Car · 오토벨만 | KOLON 회차 폴더(KOLON · 코오롱 · 오토허브)와 K Car · 오토벨로 알아볼 수 없는 회차 폴더는 CRM 이 요청 단계에서 거절(약관 제14조). 수집기 · 웹 계약도 거절. 1:1 발송도 같음: METHOD 3 발송 계획에 KOLON 출품을 넣지 않고(추천이 KOLON 뿐이면 영업 담당자 `KOLON_ONLY`), KOLON 출품이 든 계획은 승인할 수 없음 (**v0.12.4 부터 KOLON 도 — 폴더 요청 · 1:1 발송 모두, 2026-10-19 소유자 결정 PRD §3 D30**) |

Apps Script 는 바뀌지 않음(`crm-0.6.0` 그대로) — 웹 시안은 관리 화면에서만(Apps Script 요청으로는 승인할 수 없음).

### v0.6.2 — 웹 게시 인계 (2026-10-11 요청)

요청(그대로): "5. CRM 작업 진행 요청" — 이 판은 그중 WhatsApp 인계 받기(웹 플랫폼 쪽은 Catalogue-STUDIO `web/`). 앞서 소유자가 정한 것: "자동 게시 범위>게시 승인 대상 전체". 근거와 결정: `PRD.md` §3 D26.

| 반영 | 내용 |
| --- | --- |
| 웹 게시 받아 오기 | 새 서비스 `g9-crm-web-posts`(`crm web-posts --interval 60`)가 웹 플랫폼 함수 `postOutbox?site=g9-promo` 에서 "CRM 으로 넘김" 상태의 WhatsApp 게시(페이지 주소 · 제목 · 게시 문구)를 서명한 요청으로 받아 옵니다 |
| 발송 계획 | WhatsApp 광고 수신 동의(가장 최근 기록이 동의, 그 뒤 다른 채널에서 철회하지 않음)인 고객마다 발송 1건을 **승인 대기**로 만듭니다(게시 하나에 200명까지). 고객 문구: `[Ad] G9 AUTO TRADERS` · 페이지 제목 · 주소 · `Reply STOP to unsubscribe.` — 고객 언어(영 · 프 · 스 · 러, 그 밖은 영어), 가격 · 내부 정보 없음 |
| 승인 | 기본 **crm** — 사람이 관리 화면 · Apps Script **발송 승인** 탭에서 승인(지금까지와 같은 카드, 내부 확인에 "웹 게시 인계" 줄). 선택 **web-key** — 웹 승인키 승인을 발송 승인으로 봄(`sudo g9crm web-approval web-key`). 어느 쪽이든 승인할 때 수신 동의를 다시 보고, 승인은 outbox 적재까지 |
| 결과 알리기 | 웹 `postResult` 로 **건수만**: 받을 사람이 있으면 `accepted`(보낼 때 살아 있는 발송 수), 없거나 CRM 에서 모두 반려하면 `skipped`. **`sent` 는 보내지 않습니다** — 발송기가 없고 `WA_SEND_ENABLED=false` 그대로 |
| 설치 | `sudo g9crm cred set web`(웹 함수 주소 · `CRM_WEBHOOK_SECRET`, 화면에 안 보임) → 서비스 켬. 확인 `sudo g9crm web-sync` · `status` 의 `[웹 게시 인계]` 줄 |
| Apps Script | 바뀌지 않음(`GS_VERSION` 그대로) — 다시 붙여넣지 않아도 됩니다 |

### v0.6.1 — MQ 문의 시험 "검색 0대"의 원인 표시 · T 기준 (2026-10-12 시험 결과)

시험 결과(요지): AAA 검색(X2 → X3, MQ) · T 시험용 해시 · model · 연식 2021 ~ 2023 → "후보 0대 · 검색 0대 · 추천 0대 · 제외 0대 → 영업 담당자". 근거: `PRD.md` §3 R9.

| 확인 | 반영 |
| --- | --- |
| 0대의 원인 | AAA(7.12.1)가 1차 후보를 T 로 먼저 고르고(노드 빔 · T 상위 약 100대) 범위 · 연식은 그 뒤에 봄 — 시험용 해시 T 로는 범위 안 출품이 우연히만 듦. CRM 이 뺀 차는 0대. 고칠 곳은 AAA 지시문 v2 **6번 '범위 먼저'** 와 임베더 사이드카(Q63) |
| CRM 결함(고침) | T 기준(0.400)이 MQ 에서는 해시 T 와 AAA 출품 T 의 코사인(≈ 0)에 걸려, AAA 가 범위 안 출품을 돌려줘도 모두 "검색 점수 기준 미만"으로 빠졌을 것 → **AAA 가 같은 임베더의 T 라고 확인할 때만 T 기준**(Q70 기본값). 화면: "기준 미적용 — … 범위 · 필터 · 가격 상태로만 판정 (Q70)" |
| 화면 4.1 탐색 단계 | 후보 0대면 사다리 "—"(AAA 의 "범위 전체"는 결과 없을 때의 기본 표기), AAA 가 보낸 A0 제외 수("1차로 읽은 출품 N대 → 하드 제외 a · 범위·필터 제외 b → 후보 c대"), T 로 후보 0대면 이유 한 줄 |

Apps Script 는 그대로(`crm-0.6.0`). 그 전까지 MQ 의 차종 지정(model) 문의는 대부분 0대입니다 — 날짜를 골라 `norm/` 시험 대역으로 보거나, 차급 · 아무거나 요청으로 보세요.

### v0.6.0 — 출품 창 · 경매 개시 · 종료 (2026-10-12 결정)

결정 · 요청(그대로): "Q67. 권장 사항 수용: 유찰분 한정 희망가>후보군 입력" · "Q68. 경매일.경매 종료 시각(통상 ~18:00 이전)" · "검토요청: AAA 경매 개시 | 경매 종료 상태 인식>상태 인식 정보>CRM 전송" · "Q69 … 3사 동일 원칙 적용, 고객 제안 불가 사유 없음 · CRM 담당자 승인 책임 하에 외부 반출 허용". 근거와 결정 표: `PRD.md` §3 D19, 검토 `docs/LIVE_LISTINGS_REVIEW.md`, 계약 `docs/AAA_SEARCH_CONTRACT.md` §8.

| 요청 | 반영 |
| --- | --- |
| Q67 | 출품은 회차가 **개시되기 전까지만** 예측 낙찰가로 제시. 개시 뒤 결과 없는 출품은 "제외 — 경매 진행 중", 유찰되면 **희망가로 다시 후보** |
| Q68 | 유찰 차는 그 경매일 **경매 종료까지만**(AAA 가 알려 준 종료, 모르면 그날 18:00 KST). 그 뒤, 또는 경매일을 알 수 없으면 "제외 — 유찰 — 경매 종료 뒤…". **지난 회차 유찰 차는 이제 제시되지 않음** |
| Q69 | KOLON 도 같은 원칙 — CRM 에 KOLON 예외 없음(바꿀 것 없음). AAA 쪽 CLAUDE.md 의 KOLON 문장은 AAA 세션 지시문으로 |
| 검토 요청 | 세 사이트 모두 개시 · 종료 신호가 있지만 AAA 는 회차 상태를 기록 · 전송하지 않음 → 계약 1.2: X3 · X5 에 출품 상태 · 회차 상태, MQ `vector.control` 에 회차 알림 `auction.round.<state>.<source>`. CRM 은 이미 받을 준비가 됨(아래). AAA 쪽은 지시문 2판 |
| (확인) 키트 0.5.2 | `sudo g9crm mq-check` → "AAA worker 가 851 ms 에 답했습니다" — MQ 검색이 실제 VM 사이에서 끝까지 동작 |

화면: 문의·검색 탭 결과마다 상태("예정 D-1 · 13:00 개시" · "진행 중" · "유찰 · 17:55 경매 종료"), 탭 위 "경매 회차: …" 줄(AAA 알림 전에는 "AAA 알림 없음 — 경매일 · 시각으로 판단"), 읽은 조건 끝에 "출품 창: 예정(개시 전 · 7일 안) · 유찰(경매 종료까지) · 차 1대씩". VM: `sudo g9crm status` 에 `[경매 회차]`. AAA 가 상태를 보내기 전에는 X5 의 경매일과 18:00 으로 판정합니다. 예정 출품은 AAA 가 예측 낙찰가를 보내기 전까지 계속 "적용 가격 없음" 입니다.

### v0.5.0 — AAA 검색 MQ 연결 · X5 출품 조회 (2026-10-11 결정)

결정(그대로): "권장 순서 수용>1.2.3 순차 진행 요청". 근거와 결정 표: `PRD.md` §3 D18.

| 순서 | 반영 | 내용 |
| --- | --- | --- |
| ① norm/ 읽기 | 키트 v0.4.1 에서 끝남 | AAA 버킷 `norm/` 일자 파일을 CRM VM 이 읽기만 해서 검색(시험 대역) — 이제 MQ 가 답하지 못할 때의 **대신 경로** |
| ② MQ 검색(X2 → X3) | CRM 쪽 완료 · AAA 쪽 사양 전달 | CRM VM 의 `g9-crm-sync` 가 MQ 에 붙어(TLS · `crm` 계정) 문의·검색의 시험 실행을 **AAA 탐색 worker 에 MQ 로** 보냄. 순서: MQ → norm/ 시험 대역 → 연결 전. worker 가 없거나 20초 안에 답이 없으면 그 검색은 norm/ 으로 대신하고 MQ 를 60초(실패가 이어지면 10분까지) 쉼. `sudo g9crm mq-check` 로 왕복 확인(15장). AAA 쪽 worker 사양: `docs/AAA_MQ_WORKER.md` |
| ③ X5 출품 조회 | CRM 쪽 완료 · AAA 쪽 사양 전달 | `AAA_VM=g9-collector` 를 붙여 bootstrap 하면 CRM VM 이 VPC 안에서 AAA VM 의 `POST /x5/lots`(8095)를 부름 — 공유 비밀 없이 Google 서명 ID 토큰. AAA VM 에 바꾸는 것은 네트워크 태그 `g9-aaa` 하나. `sudo g9crm x5-check` 로 확인(16장). AAA 쪽 사양: `docs/AAA_X5_HTTP.md` |

지금은 **AAA 쪽 worker 와 X5 서비스가 아직 없어서** `mq-check` 는 "AAA worker 없음", `x5-check` 는 "연결하지 못했습니다" 가 정상입니다. 그동안 화면은 지금처럼 시험 대역(또는 연결 전)으로 답합니다. 고객에게 보내는 것은 없습니다(시험 실행 · `WA_SEND_ENABLED=false`).

### v0.4.1 — 문의·검색 탭 (2026-10-11 요청)

요청(그대로): "APP script 배포 완료>고객 인쿼리 입력 값 확인 창이 없음&&AAA 반환 값 확인 창도 없음". 근거와 결정: `PRD.md` §3 D17.

| 반영 | 내용 |
| --- | --- |
| 고객 인쿼리 입력 값 확인 창 | Apps Script 화면 첫 탭 **문의·검색**: 최근 14일 문의(최대 300건)와 문의 시험 20건. 누르면 **입력 값** — CRM 이 읽은 조건(검색 방식 · 차종 범위 · 차종·세대 키 · 연식 · 예산 · 주행 · 연료 · 승차인원 · 색상 · 옵션 · 사고 · 확인 안 된 이름 · CRM 이 확인할 수 없는 조건) |
| AAA 반환 값 확인 창 | 같은 곳의 **AAA 반환 값** — 검색 대역 · AAA 날짜 · 검색 점수 기준 · 4.1 탐색 단계 · 표(순위 · 차종·세대 › 하위군 · 차량 9종 · 점수/기준 · 확인 · CRM 판단 · 제시 가격) |
| 지금 AAA 연결이 없음 | AAA 의 MQ 검색(X2 → X3)은 아직 없습니다. 그동안 `AAA_NORM_BUCKET` 을 주면 AAA 버킷의 `norm/` 일자 파일(인코더 출력)로 VM 이 같은 검색을 **시험 대역**으로 돌립니다 — T 블록이 문장 임베딩이 아닌 시험용 해시라 화면에 "시험 대역 T(문장 임베딩 아님)" 이라고 적습니다. 주지 않으면 "AAA 연결 전 — 반환 값 없음" 과 보낼 X2 요청만 보입니다(14장) |
| 문의 시험 | 탭 위의 입력란에 문의를 넣고 [검색] → VM 이 해석 · 검색해 결과를 보여 줍니다. 고객에게 보내지 않고 CRM 고객 · 문의 기록에도 남기지 않습니다 |

---

## 1. 만들어지는 것

```
Meta(WhatsApp) · Telegram ──HTTPS──▶ Cloud Run g9-crm-wa-relay (*.run.app · 비밀 · 저장 없음, WEBHOOK_MODE=cloudrun 일 때만)
                                          │ Direct VPC egress → g9-crm 내부 IP:8791 (방화벽 g9-allow-wa-relay: 서울 서브넷만)
[휴대폰 · PC] ─ Apps Script 웹 앱 (나만 열림) ─┐  읽기: state/*.json   쓰기: requests/<id>.json
                                              ▼
                           gs://g9-crm-data-<프로젝트>  (CRM 전용 버킷 · 비공개 · 서울)
                                              ▲  30초마다: 요청 처리 → requests/<id>.done.json, 상태 파일 올리기
  ┌──────────────── default VPC · asia-northeast3-a · 외부 IP 없음 ────────────────┐
  │ g9-crm (e2-medium)                                    g9-mq (e2-small)         │
  │  PostgreSQL 16 + pgvector (localhost)                  RabbitMQ (TLS 5671 만)  │
  │  g9-crm-sync   버킷 ↔ DB (crm cloud-sync)              vhost /vector · /crm    │
  │  g9-crm-studio 웹 시안 알림 ↔ MQ /studio                · /studio(웹 시안)      │
  │  g9-crm-admin  관리 화면 127.0.0.1:8765 ── IAP SSH 터널로만                    │
  │  caddy :8791   /webhooks/whatsapp · /webhooks/telegram · /connect/<1회용> ·    │
  │                /privacy 만 (웹훅을 켤 때)                                      │
  │  g9-crm-wa-*   WhatsApp 웹훅(자기 uid · 수신함에 넣기만) · 수신(연결 뒤)       │
  │  g9-crm-tg-*   Telegram 웹훅(자기 uid · 수신함에 넣기만) · 수신(허용한 계정만) │
  │                         └──────── amqps 5671 (같은 서브넷만) ────────┘          │
  │ g9-collector (AUTO AUCTION ANALYSIS, 이미 있음)                                │
  │   ├ 버킷 g9-g9auto-data/norm/ ── (AAA_NORM_BUCKET 을 줄 때만) g9-crm 이 읽기만 │
  │   ├ 탐색 worker ── amqps 5671 → g9-mq (aaa 계정, AAA 쪽이 만듦)                 │
  │   └ X5 :8095 ◀── http · ID 토큰 ── g9-crm (AAA_VM 을 줄 때만, 태그 g9-aaa)     │
  │ g9-studio (STUDIO VM, Catalogue-STUDIO 키트) ── amqps 5671 /studio (studio 계정) │
  └─ 나가는 연결: Cloud NAT g9-nat (apt · nodejs.org · Claude · Meta · Telegram · G9 웹 함수) ┘
```

| 종류 | 이름 | 설정 |
| --- | --- | --- |
| API | compute · storage · iam · logging · monitoring · iap · drive · iamcredentials(v0.10.0 — ERP 원장 읽기) (+ `run` — 웹훅 Cloud Run 중계를 켤 때) | 이미 켜져 있으면 그대로 |
| 서비스 계정 | `g9-crm-vm@<프로젝트>.iam.gserviceaccount.com` | 프로젝트: `roles/logging.logWriter` · `roles/monitoring.metricWriter`. CRM 버킷에만 `roles/storage.objectAdmin`(`AAA_NORM_BUCKET` 을 주면 AAA 버킷 `norm/` 읽기도). 기본 Compute 계정은 쓰지 않음 |
| 서비스 계정 | `g9-mq-vm@<프로젝트>.iam.gserviceaccount.com` | `roles/logging.logWriter` · `roles/monitoring.metricWriter` 만 |
| 서비스 계정 | `g9-crm-drive@<프로젝트>.iam.gserviceaccount.com` (v0.10.0 — 'G9 CRM ERP Drive reader') | **역할 없음.** ERP 마감 원장 폴더를 이 주소에 '뷰어'로 공유하면 그 폴더만 읽힘. `g9-crm-vm` 에 이 계정 하나에 대한 `roles/iam.serviceAccountTokenCreator`(리소스 수준 — 프로젝트 전체 아님)를 줘서 VM 이 15분짜리 Drive 읽기 토큰(`drive.readonly`)을 받음. 키 파일 없음. Google 은 서비스 계정이 자기 자신의 토큰을 다시 만드는 것을 막아 VM 계정과 따로 둠 |
| 버킷 | `gs://g9-crm-data-<프로젝트>` (`BUCKET=` 로 바꿈) | 서울(asia-northeast3) · 균일 버킷 수준 접근 · 공개 접근 방지 · 소프트 삭제 끔 · `requests/` 30일 뒤 삭제 · Telegram 첨부 `media/telegram/`(v0.9.0)는 지우지 않음(대화 기록과 같게 보관). 경매 데이터 버킷 `g9-g9auto-data` 와 따로 — 고객 데이터가 경매 데이터와 섞이지 않음 |
| 버킷 권한 | (실행할 때마다 이 목록으로 되돌림) | `g9-crm-vm` = `roles/storage.objectAdmin` · 승인자 계정 = `roles/storage.objectUser` · 프로젝트 소유자 = 관리(`legacyBucketOwner` · `legacyObjectOwner`). 기본 정책의 프로젝트 **편집자 · 뷰어** 권한은 뺌 — 수집기 VM(기본 Compute 서비스 계정, 프로젝트 편집자)은 이 버킷을 읽지도 쓰지도 못함 |
| Cloud Router · NAT | `g9-router` · `g9-nat` (asia-northeast3) | 외부 IP 없는 VM 의 나가는 연결. default 서브넷에만 적용 |
| 방화벽 | `g9-allow-iap-ssh` (우선순위 800) | 들어옴 tcp:22 ← 35.235.240.0/20(IAP) → 태그 `g9-crm`, `g9-mq` |
| 방화벽 | `g9-allow-amqps` (800) | 들어옴 tcp:5671 ← 서울 default 서브넷 범위 → 태그 `g9-mq` |
| 방화벽 | `g9-deny-ingress` (900, 차단) | 들어옴 전부 ← 0.0.0.0/0 → 태그 `g9-crm`, `g9-mq`. default VPC 의 `default-allow-ssh`(0.0.0.0/0) · `default-allow-internal`(10.128.0.0/9, 모든 포트) · icmp · rdp(우선순위 65534)보다 앞서서, 위 허용 규칙만 닿게 함 |
| VM | `g9-crm` | e2-medium(`CRM_MACHINE=`) · Debian 12 · pd-balanced 20GB · 태그 `g9-crm` · 외부 IP 없음 · 보안 부팅 · vTPM · 무결성 모니터링 · 서비스 계정 `g9-crm-vm` |
| VM | `g9-mq` | e2-small(`MQ_MACHINE=`) · Debian 12 · pd-balanced 10GB · 태그 `g9-mq` · 외부 IP 없음 · 서비스 계정 `g9-mq-vm` |
| (선택) AAA 읽기 | AAA 버킷(`AAA_NORM_BUCKET=`, 예 `g9-g9auto-data`)에 바인딩 하나: `g9-crm-vm` = `roles/storage.objectViewer` + IAM 조건 `g9-crm-aaa-norm-read` | `AAA_NORM_BUCKET` 을 줄 때만. `norm/` 아래 객체 읽기와 `norm/` 으로 시작하는 목록만(14장). 그 버킷의 다른 바인딩은 바꾸지도 지우지도 않음. 균일한 버킷 수준 액세스가 꺼진 버킷이면 아무것도 바꾸지 않고 멈춤 |
| (선택) X5 | 방화벽 `g9-allow-x5`(800, tcp:8095 ← 태그 `g9-crm` → 태그 `g9-aaa`) · AAA VM 에 태그 `g9-aaa` · CRM VM 메타데이터 `g9-crm-x5-url` | `AAA_VM=<AAA VM>` 을 줄 때만(`X5_PORT` 기본 8095 · `AAA_ZONE` 기본 asia-northeast3-a). 바꾸기 전에 AAA VM 이 있는지 보고, 없으면 아무것도 바꾸지 않고 멈춤. AAA VM 의 다른 설정 · 서비스 계정 · 디스크는 그대로(16장) |
| (선택) 웹훅 — Cloud Run 중계 | Cloud Run 서비스 `g9-crm-wa-relay`(서울 · 공개 호출 · Direct VPC egress · 이미지 `caddy:2.11.2-alpine` — `RELAY_IMAGE=` 로 바꿈) · 서비스 계정 `g9-crm-relay`(권한 없음) · 방화벽 `g9-allow-wa-relay`(800, tcp:8791 ← 서울 default 서브넷 범위 → 태그 `g9-crm`) · 로그 제외 `g9-crm-wa-relay-logs`(`_Default` 싱크 — 그 서비스의 요청 · 출력 로그) | `WEBHOOK_MODE=cloudrun` 을 줄 때(한 번 켜면 다시 실행해도 유지, 끄기 `WEBHOOK_MODE=off`). CRM VM 에 외부 IP 를 붙이지 않음(10장). Telegram(v0.9.0)도 같은 서비스 · 같은 포트 — 바꾼 것은 VM caddy 의 경로 하나(18장) |
| (선택) 웹훅 — 도메인 | 고정 IP `g9-crm-ip` · 방화벽 `g9-allow-https`(800, tcp:443 ← 0.0.0.0/0 → 태그 `g9-crm-web`) | `WEBHOOK_HOST=<도메인>` 을 줄 때만. 외부 IP 에서 닿는 것은 443 뿐(SSH 22 는 `g9-deny-ingress` 가 막음) |

방화벽 규칙은 없을 때만 만듭니다. 같은 이름이 이미 있으면 바꾸지도 지우지도 않습니다. 이미 있는 `g9-allow-*` 규칙의 우선순위가 900 이상이면(이 키트의 이전 판으로 만든 경우) 차단 규칙에 가리므로, bootstrap 이 `gcloud compute firewall-rules update <이름> --priority 800` 을 보이고 차단 규칙을 만들지 않습니다 — 그 명령을 실행한 뒤 다시 실행하세요. 웹훅을 켤 때는 차단 규칙이 없으면 멈춥니다(외부 IP 에 SSH 가 열리지 않게).

### VM 안

| VM | 설치 | 위치 |
| --- | --- | --- |
| g9-mq | RabbitMQ(Debian 패키지) · 자체 CA · 서버 인증서(이름 `g9-mq`, `g9-mq.asia-northeast3-a.c.<프로젝트>.internal`, 내부 IP) | `/srv/g9-mq/tls`(CA 키는 root 만) · 계정 비밀번호 `/srv/g9-mq/creds/<계정>.pass`(0600) · 설정 `/etc/rabbitmq/rabbitmq.conf` · 명령 `sudo g9mq` |
| g9-crm | PostgreSQL 16(PGDG 저장소 · 서명 키 지문 확인) + pgvector · Node.js 22.23.3(nodejs.org, SHA-256 확인) · CRM 코드 | 코드 `/srv/g9-crm/app`(root 소유 · 읽기 전용) · 설정 `/etc/g9-crm/crm.env` · 비밀 `/srv/g9-crm/.creds/*.env`(root 0600) · 명령 `sudo g9crm` |

MQ 는 평문 5672 를 닫고 TLS 5671 만 엽니다(TLS 1.2 · 1.3). RabbitMQ 관리 플러그인(HTTP 15672)은 켜지 않습니다(키트 0.5.1 — Debian 12 의 3.10 이 127.0.0.1 설정을 무시하고 모든 주소에 열었음; 점검은 `g9mq status` 의 rabbitmqctl). Erlang 포트(epmd 4369 포함)는 127.0.0.1 에만 열리고, 설치가 끝날 때 리스너를 검사해 5671 밖의 것이 보이면 멈춥니다. `guest` 계정은 지웁니다.

| vhost | 계정 | configure · write · read |
| --- | --- | --- |
| `/vector` (CRM + AUTO AUCTION ANALYSIS) | `crm` | `^crm\..*` · `^(aaa\.search\|crm\..*)$` · `^(crm\..*\|vector\.control)$` |
| `/vector` | `aaa` | `^(aaa\..*\|dlx\.vector\|vector\.control)$` · `^(aaa\..*\|dlx\.vector\|vector\.control\|amq\.default)$` · `^(aaa\..*\|dlx\.vector)$` |
| `/crm` (CRM 전용) | `crm` | 전부. `aaa` 는 접근 못 함 |
| `/studio` (웹 시안, v0.11.0 · v0.12.3) | `crm` | `^$` · `^studio\.flow$` · `^crm\.studio$` — topic 쓰기 `^(draft\.request\|draft\.released\|photos\.info\|photos\.extract)$`(v0.12.3 에 `photos.*` 더함) |
| `/studio` | `aaa` | `^$` · `^studio\.flow$` · `^aaa\.studio$` — topic 쓰기 `^(data\.ready\|photos\.ready\|photos\.extracted)$`(v0.12.3 에 `photos.*` 더함) |
| `/studio` | `studio`(STUDIO VM) | `^$` · `^studio\.flow$` · `^studio\.in$` — topic 쓰기 `^(draft\.started\|data\.request\|data\.received\|draft\.ready\|draft\.failed)$`. `/vector` · `/crm` 권한 없음 |

미리 만드는 것(`/vector`): 교환기 `aaa.search`(direct) · `vector.control`(topic) · `dlx.vector`(direct), 큐 `crm.search.reply`(죽은 편지 → `dlx.vector`) · `crm.search.reply.dlq` · `aaa.search.dlq`. 출시본별 큐 `aaa.search.<release_id>.*` 는 AUTO AUCTION ANALYSIS 탐색 worker 가 나중에 만듭니다.

미리 만드는 것(`/studio`, v0.11.0 — 계약 `g9-studio/1`): 교환기 `studio.flow`(topic) · `dlx.studio`(direct), 큐 `studio.in`(`draft.request` · `data.ready` · `draft.released`) · `aaa.studio`(`data.request` · `data.received` · v0.12.3 `photos.info` · `photos.extract`) · `crm.studio`(`draft.started` · `data.received` · `draft.ready` · `draft.failed` · v0.12.3 `photos.ready` · `photos.extracted`) — 셋 다 죽은 편지 → `dlx.studio` → `<큐>.dlq`(정책 `studio-dlq` — 7일 · 1000건). 세 계정 모두 선언 권한이 없어(`configure '^$'`) 클라이언트는 passive 로 확인만 하고, topic 권한 때문에 자기 몫이 아닌 종류를 보내면 브로커가 채널을 닫습니다(403).

| CRM 서비스 | 하는 일 | 켜짐 |
| --- | --- | --- |
| `g9-crm-admin` | 관리 화면 `crm admin --host 127.0.0.1 --port 8765` | 설치 때 |
| `g9-crm-sync` | 버킷 다리 `crm cloud-sync --interval 30` | 설치 때 |
| `g9-crm-wa-webhook` | WhatsApp 웹훅 `crm wa-webhook --host 127.0.0.1 --port 8790` — **자기만의 uid**(`DynamicUser`), DB 계정 `crm_wa_ingest`(수신함에 넣기만) | `sudo g9crm cred set wa-hook` 뒤(연결 전에는 '연결 전' 모드) |
| `g9-crm-wa-worker` | 수신함 → 고객 · 메시지 로그 · 문의 `crm wa-worker --interval 5` — 연결된 계정 것만 | `sudo g9crm wa connect` 뒤 |
| `g9-crm-tg-webhook` | Telegram 웹훅 `crm tg-webhook --host 127.0.0.1 --port 8793` — **자기만의 uid**(`DynamicUser`), DB 계정 `crm_tg_ingest`(수신함에 넣기만), 봇 토큰 없음 | `sudo g9crm cred set telegram` 뒤(v0.9.0) |
| `g9-crm-tg-worker` | 수신함 → 회사 계정 허용 확인 → 고객 · 메시지 로그 · 문의 · 첨부 `crm tg-worker --interval 5` — 허용한 회사 계정 것만 | `sudo g9crm cred set telegram` 뒤(기록은 `tg allow <사용자 ID>` 뒤) |
| `g9-crm-tg-user` | 회사 Telegram 계정 세션(MTProto) `crm tg-user --interval 5` — **자기만의 uid**(`DynamicUser`), 연락처를 바이어와 맞춤(맞은 것만 저장) · `TG_SEND_ENABLED=true` 면 승인한 Telegram 발송을 보냄(v0.10.0, 19장) | `sudo g9crm cred set tg-user` 의 `yes` 뒤(세션 파일이 있을 때만) |
| `g9-crm-web-posts` | (v0.11.0) 웹 게시 인계 `crm web-posts --interval 60` — 웹이 공개한 WhatsApp 게시 → 발송 승인 대기열 → 결과 알림(건수만), 아무것도 보내지 않음(20장) | `sudo g9crm web-posts on` 뒤만(v0.12.0 — `web.env` 의 `CRM_WEB_POSTS_HANDOFF=on`, `cred set web` 만으로는 꺼진 채; 스위치 줄이 없는 `web.env` 는 지난 설치가 0.11.x 면 켜진 채, 그 밖은 꺼 둠 — v0.12.1. 명령도 스위치가 `on` 이 아니면 멈춤) |
| `g9-crm-studio` | (v0.11.0) 웹 시안 `crm studio events --interval 30` — MQ `/studio` 의 STUDIO 알림 → 시안 상태, 못 보낸 요청 · 배포 알림 다시 보내기(21장). 웹 비밀 값 없음 | MQ 접속 정보(`mq.env`)가 있을 때 — bootstrap 이 옮김 |

웹 게시 인계 · 웹 시안(v0.11.0, 합친 브랜치)은 20장 · 21장, 정형 문구 · 사진 페이지(v0.12.0)는 22장에 흐름이 있습니다. 관리 화면(`g9-crm-admin`)은 v0.11.0 부터 `mq.env` · `web.env` 도 읽습니다(웹 시안 요청 · 승인키 승인).

Telegram(v0.9.0)은 WhatsApp 과 같은 모양으로 흐릅니다(18장):

```
Telegram ─▶ Cloud Run g9-crm-wa-relay(같은 중계) ─▶ caddy :8791 /webhooks/telegram ─▶ 127.0.0.1:8793 g9-crm-tg-webhook
   비밀 헤더(X-Telegram-Bot-Api-Secret-Token) 확인 → Business 업데이트만 수신함 crm_tg_inbox 에 넣기
 ─▶ g9-crm-tg-worker(5초마다): 허용한 회사 계정 것만 → 고객 CTG-… · 메시지 로그 · 분류 · 문의 초안,
   첨부(20MB 이하) → 버킷 media/telegram/ · 허용 전 것은 보류 ─▶ g9-crm-sync ─▶ state/*.json ─▶ Apps Script 화면
```

바이어 연동(v0.10.0)은 이렇게 흐릅니다(19장):

```
ERP 일 마감 → Google Drive 폴더(회사 Workspace — g9-crm-drive 에 뷰어 공유) 재고관리대장_원장_마감_YYYYMMDD.json
 ─▶ g9-crm-sync(30분마다): 메타데이터 토큰 → IAM Credentials(g9-crm-drive 의 15분 읽기 토큰) → Drive 목록 · 내려받기(메모리)
    → 바이어 · 계약 · 대차만 DB 에(한 번에 바꿈 — 실패하면 이전 것 그대로) → 바이어 연결 다시 → state/buyers.json ─▶ 화면
g9-crm-tg-user(자기 uid · 회사 Telegram 계정 세션): 연락처(6시간마다) → 바이어 · 고객과 맞은 것만 저장
 → (tg send on 일 때) 승인한 Telegram 발송 → 회사 계정 이름으로 보냄 → 보냄 · 보내지 못함 ─▶ 화면
```

웹훅 둘(WhatsApp · Telegram)과 회사 Telegram 계정 세션(`g9-crm-tg-user`)은 실행할 때마다 새로 생기는 자기 uid 로, 나머지 서비스는 로그인 없는 계정 `g9crm` 으로 돌고(자기 uid 의 서비스는 다른 서비스의 환경 변수 · 비밀 값을 읽지 못하고 다른 서비스도 그 것을 읽지 못함), 모두 시스템을 읽기 전용으로 봅니다(`ProtectSystem=strict` · `ProtectHome` · `PrivateTmp` · `NoNewPrivileges` 등). 발송: WhatsApp 은 없음(`WA_SEND_ENABLED=false`). Telegram 은 `sudo g9crm tg send on` 전에는 없음(`TG_SEND_ENABLED=false`) — 켜면 담당자가 승인한 메시지만 회사 계정 세션이 보냄(v0.10.0).

## 2. 비용 (대략, 한 달)

서울 리전 정가 기준 어림값입니다. 정확한 값은 [Google Cloud 가격 계산기](https://cloud.google.com/products/calculator)로 확인하세요.

| 항목 | 한 달 |
| --- | --- |
| g9-crm e2-medium (24시간) | 약 US$28~35 |
| g9-mq e2-small (24시간) | 약 US$14~18 |
| 디스크 pd-balanced 30GB | 약 US$3~5 |
| Cloud NAT (VM 2대 + 처리량) | 약 US$2~4 |
| 버킷 · 로그 · IAP | 거의 0 (수 MB · 무료 한도 안) |
| **합계** | **약 US$45~65** |
| (선택) 웹훅 Cloud Run 중계 | 거의 0 (요청이 적어 무료 한도 안) |
| (선택) Telegram 수신 (v0.9.0) | 거의 0 (같은 중계 · 같은 VM — 첨부 파일만큼 버킷 용량) |
| (선택) 웹훅 도메인 방식의 고정 IP | + 약 US$4 (도메인 값 따로) |

Apps Script 는 Google 계정 무료 한도 안에서 돌아갑니다. 화면이 열려 있을 때만 30초마다 버킷을 읽습니다(창을 내리면 멈춤).

## 3. 설치 (Cloud Shell)

준비: 프로젝트 소유자 계정(ariranginternational@gmail.com)으로 [Cloud Shell](https://shell.cloud.google.com) 을 엽니다. 결제 계정이 연결되어 있어야 합니다.

1. 프로젝트 고르기 (처음 한 번)
   ```bash
   gcloud config set project g9auto
   ```
2. Cloud Shell 메뉴 **⋮ → 업로드** 로 `g9-crm-kit-v0.12.7.tgz` 를 올립니다.
3. 풀고 실행
   ```bash
   rm -rf g9-crm-kit && tar xzf g9-crm-kit-v0.12.7.tgz && bash g9-crm-kit/cloud/bootstrap.sh
   ```
4. 10~20분 걸립니다(MQ 3~5분, CRM 5~10분). 설치는 VM 안의 systemd 작업(`g9-mq-setup` · `g9-crm-setup`)으로 돌아서, Cloud Shell 이 끊겨도 계속됩니다. 같은 명령을 다시 실행하면 이어서 봅니다.
5. 끝에 이렇게 나오면 성공입니다(줄 순서는 bootstrap 그대로, 긴 줄은 `…` 로 줄임 — 그 위의 `== MQ /studio …` 한 줄 명령 2개는 21장).
   ```
   == 완료 — v0.12.7 crm-ok mq-ok
   버킷 이름: g9-crm-data-g9auto   (Apps Script 화면 Code.gs 의 BUCKET 에 넣을 값 …)
   ERP 원장 폴더 공유 대상(뷰어): g9-crm-drive@g9auto.iam.gserviceaccount.com
     ERP 마감 원장(재고관리대장_원장_마감_YYYYMMDD.json)이 있는 Google Drive 폴더를 위 주소에 '뷰어'로 공유 → CRM 가상 머신에서 sudo g9crm erp drive <폴더 URL>
   Telegram 회사 계정(선택 — 연락처를 바이어와 잇기 · 승인한 메시지 발송): CRM 가상 머신에서 sudo g9crm cred set tg-user → sudo g9crm tg send on
   문의·검색: AAA 시험 대역 — gs://g9-g9auto-data/norm/ 의 최근 날짜로 검색(문장 임베딩 아님 · 발송 없음)
   X5 출품 조회: http://g9-collector.asia-northeast3-a.c.g9auto.internal:8095 — AAA 쪽 X5 서비스(docs/AAA_X5_HTTP.md)가 생긴 뒤 CRM VM 에서 sudo g9crm x5-check
   AAA 검색(MQ): AAA 탐색 worker(docs/AAA_MQ_WORKER.md)가 생긴 뒤 CRM VM 에서 sudo g9crm mq-check — 그 전에는 위의 시험 대역(또는 연결 전)으로 답함
   STUDIO 사진 페이지(웹 시안 — MQ /studio): 화면 발송 승인 카드의 [사진 페이지 요청] · 관리 화면 '웹 시안'에서 요청, 승인은 관리 화면 '웹 시안'에서 승인키로 — 확인: CRM VM 에서 sudo g9crm status 의 [STUDIO] 줄 · sudo g9crm studio-sync
      고객 사진 페이지([사진 페이지 요청])는 꺼진 채입니다 — …
   정형 문구(키트 0.12.0): v1 초안(ko · en)이 승인 대기로 들어갑니다 — CRM VM 에서 sudo g9crm templates 로 읽고 sudo g9crm templates approve all …
   관리 화면(VM 안에서만 열림 — gcloud 가 깔린 PC 에서):
     gcloud compute ssh g9-crm --zone asia-northeast3-a --tunnel-through-iap -- -L 8765:127.0.0.1:8765
     → 그 PC 의 브라우저 http://localhost:8765  (…)
   웹 함수 연결(선택 — STUDIO 사진 페이지 승인 · 웹 게시 인계): CRM VM 에서 sudo g9crm cred set web …
   WhatsApp 웹훅: 꺼짐 — 켜려면 WEBHOOK_MODE=cloudrun 을 붙여 다시 실행(도메인이 있으면 WEBHOOK_HOST=<도메인>)
   Telegram 웹훅: 꺼짐 — WhatsApp 과 같은 공개 주소를 씀(WEBHOOK_MODE=cloudrun)
   다음: CRM 가상 머신에 접속해 자격 증명을 등록하세요 — 아직 없는 것: anthropic
   ```
   (`AAA_NORM_BUCKET` 없이 실행했으면 `문의·검색: AAA 연결 전 — …`, `AAA_VM` 없이 실행했으면 `X5 출품 조회: 끔 — …`. 웹훅을 켰으면 `WhatsApp 웹훅: 꺼짐 …` · `Telegram 웹훅: 꺼짐 …` 두 줄 대신 `WhatsApp 웹훅: <주소>` · `Telegram 웹훅: <주소>/webhooks/telegram …` 과 각자의 다음 순서(10장 · 18장). `web` 자격 증명이 있으면 `웹 함수 연결` 줄은 나오지 않음. WhatsApp · Telegram 자격 증명은 그 순서에서 넣으므로 '아직 없는 것'에 나오지 않음)

순서: API → (AAA 버킷 확인) → (AAA VM 확인) → 서비스 계정 · 권한 → 버킷 · 버킷 권한 → (AAA `norm/` 읽기 권한) → NAT · 방화벽(+ `g9-allow-x5`) → VM 2대 → (AAA VM 태그 `g9-aaa`) → MQ 설치 → CRM 설치 → MQ 접속 정보 옮기기 → 버전 확인.

**문의·검색 시험 대역 · X5 를 켜려면** (권장 — 14장 · 16장): 3번 명령 앞에 `AAA_NORM_BUCKET=g9-g9auto-data AAA_VM=g9-collector` 를 붙입니다.
```bash
rm -rf g9-crm-kit && tar xzf g9-crm-kit-v0.12.7.tgz && AAA_NORM_BUCKET=g9-g9auto-data AAA_VM=g9-collector bash g9-crm-kit/cloud/bootstrap.sh
```

### PC 의 PowerShell 에서 (선택, v0.8.2)

Cloud Shell 에 직접 올리고 붙여넣는 대신, Windows PC 의 PowerShell 에서 위 명령(`WEBHOOK_MODE=cloudrun AAA_NORM_BUCKET=g9-g9auto-data AAA_VM=g9-collector`)을 실행합니다. 스크립트는 키트와 따로 받는 `g9crm-install.ps1`(저장소 `windows/`)입니다.

준비(처음 한 번): [Google Cloud SDK](https://cloud.google.com/sdk/docs/install) 설치 → 새 PowerShell 에서 `gcloud.cmd auth login`(브라우저에서 프로젝트 소유자 계정으로 승인) → `gcloud.cmd config set project g9auto`. PowerShell 에서는 `gcloud` 대신 **`gcloud.cmd`** 로 씁니다(SDK 의 `gcloud.ps1` 은 실행 정책에 막힐 수 있음). SDK 가 없으면 스크립트가 아래 수동 방식으로 넘어갑니다.

```powershell
cd $HOME\Downloads                      # 키트와 g9crm-install.ps1 을 둔 폴더
powershell -NoProfile -ExecutionPolicy Bypass -File .\g9crm-install.ps1 -ExpectedSha256 <받은 키트 SHA-256 앞 8자>
```

| 단계 | 하는 일 |
| --- | --- |
| 키트 | 스크립트 폴더 · 현재 폴더 · 다운로드 · 다운로드\G9-cloud 에서 가장 높은 판의 `g9-crm-kit-v0.*.tgz` — 0.8.0 이상 0.13.0 미만, 글자가 아니라 판 번호로 비교(0.12.x › 0.11.x › 0.10.x › 0.9.x › 0.8.x), 또는 `-Kit <경로>` → SHA-256 을 보이고 `-ExpectedSha256` 과 비교 |
| 확인 | 프로젝트 · 웹훅 · 승인자 · AAA 값과 gcloud 계정을 보이고(그 계정으로 프로젝트에 실제로 닿는지 확인 — 로그인이 만료됐으면 여기서 멈춤) "진행할까요? (Y/N)" |
| 올리기 | `gcloud cloud-shell scp` 로 키트와 실행 파일(`g9crm-install-run.sh`, 비밀 값 없음)을 Cloud Shell 홈에 — 처음이면 Cloud Shell 을 켜느라 1~2분, SSH 키 만들기 · 호스트 키 저장 질문이 나오면 답함 |
| 설치 | `gcloud cloud-shell ssh --authorize-session` 으로 Cloud Shell 에서 키트 SHA-256 · 버전 확인 → 풀기 → bootstrap 을 **백그라운드로**(로그 `~/g9crm-install.log`) → 로그를 PC 창에 보여 줌. 끝에 `== 설치 결과: 성공 (v…)`(경고가 있으면 `— 경고 N건` 과 그 `!!` 줄) · Meta 콜백 URL · 앱 도메인 · `Telegram 웹훅:` 줄 → 다음 할 일(1~3 WhatsApp · Telegram 4번은 0.9 부터 · ERP 5 · 회사 계정 6 은 0.10 부터 · 0.11 은 7번 웹 게시 인계 · 웹 시안 · 0.12 부터 7 정형 문구 · 8 웹 함수(STUDIO 승인)). 실패면 `!! 설치 결과: …` 와 다시 실행할 명령 |

| 옵션 | 뜻 |
| --- | --- |
| `-Watch` | 돌고 있는(또는 끝난) 설치의 로그 · 결과를 다시 봄 — PC 창이 닫혔거나 연결이 끊겼을 때(설치는 Cloud Shell 에서 계속됨, 30분 안에). 설치를 다시 시작하지는 않음 — 실패했으면 `-Watch` 없이 다시 실행 |
| `-Manual` | gcloud 없이: Cloud Shell 에 붙여넣을 한 줄(SHA-256 확인 포함)을 클립보드에 복사하고 Cloud Shell · 키트 폴더를 엶 → ⋮ → 업로드 → 붙여넣기 |
| `-Approvers a@gmail.com,b@gmail.com` | 승인자(없으면 Cloud Shell 계정). 처음 설치 때 `APPROVERS=` 를 붙였다면 같게 |
| `-AaaNormBucket none` · `-AaaVm none` | 그 변수를 붙이지 않음(기본은 붙임) |
| `-WebhookMode keep` | `WEBHOOK_MODE` 없이(지난 설정 유지) |
| `-Project` · `-Kit` · `-Yes` | 프로젝트(기본 `g9auto`) · 키트 경로 · 확인 질문 없이 |

- 스크립트를 더블클릭하거나 `.\g9crm-install.ps1` 로 바로 실행하면 실행 정책 · '인터넷에서 받은 파일' 표시 때문에 막힐 수 있습니다 — 위처럼 `powershell -NoProfile -ExecutionPolicy Bypass -File …` 로 실행하세요(그 실행에만 적용, PC 설정은 그대로). 명령은 키트와 스크립트를 둔 폴더에서 실행합니다(스크립트가 알려 주는 다시 실행 명령은 전체 경로라 어느 폴더에서나 됨).
- 키트를 다시 받았는데 브라우저가 `g9-crm-kit-v0.12.7 (1).tgz` 로 저장했으면, 옛 파일을 지우고 새 파일 이름을 `g9-crm-kit-v0.12.7.tgz` 로 바꾸세요(스크립트는 그 이름만 찾음). 스크립트는 폴더에서 버전이 가장 높은 키트를 고릅니다(0.10.0 > 0.9.10 — 글자가 아니라 버전으로 비교).
- 설치 뒤 CRM VM 접속(10장): PowerShell 에서 `gcloud.cmd compute ssh g9-crm --project g9auto --zone asia-northeast3-a --tunnel-through-iap`.
- 자동 연결(`gcloud cloud-shell`)이 안 되면 `-Manual` 로 같은 설치를 브라우저 Cloud Shell 에서 합니다.
- 비밀번호 · 토큰은 묻지도 저장하지도 않습니다. Cloud Shell 에 남는 것은 키트 · `g9crm-install-run.sh` · 로그 · 결과 코드뿐입니다.

**버킷 권한.** 버킷에 닿는 것은 CRM VM 서비스 계정 · 승인자 계정 · 프로젝트 소유자뿐입니다. 프로젝트 수준에서 저장소 역할(`roles/storage.*`)을 받은 계정이 있으면 이 버킷에도 닿으므로 bootstrap 이 `!! 프로젝트 수준 저장소 권한이 …` 로 알립니다 — 필요 없는 것이면 IAM 콘솔에서 빼세요(bootstrap 은 프로젝트 IAM 을 바꾸지 않음).

**MQ 접속 정보 옮기기.** CRM 이 쓸 MQ 계정 · 비밀번호 · CA 인증서는 MQ VM 에서 CRM VM 으로 바로 넘어갑니다(`sudo g9mq cred export crm` 의 출력 → `sudo g9crm cred import-mq` 의 입력). Cloud Shell 화면에도 파일에도 남지 않습니다. 저장 위치: `/etc/g9-crm/mq-ca.pem` · `/srv/g9-crm/.creds/mq.env`(`CRM_AMQP_URL` = `/vector`, `CRM_AMQP_URL_CRM` = `/crm`, `CRM_STUDIO_AMQP_URL` = `/studio`(v0.6.3), `CRM_AMQP_CA`). v0.5.0 부터 `g9-crm-sync` 가 `/vector` 주소로 AAA 검색을, v0.6.3 부터 `g9-crm-studio` · 관리 화면이 `/studio` 주소로 웹 시안을 주고받습니다(15장 · 21장, 저장 뒤 세 서비스를 다시 시작). `/crm` 주소는 아직 쓰지 않습니다. `import-mq` 는 `crm` 계정 정보만 받습니다(`aaa` · `studio` 는 거절 — 그 VM 들로 따로).

**승인자.** Apps Script 화면에서 승인할 수 있는 Google 계정은 기본으로 **Cloud Shell 계정**(`gcloud config get-value account`)입니다. VM 메타데이터 `g9-crm-approvers` 를 거쳐 `/etc/g9-crm/crm.env` 의 `CRM_CLOUD_APPROVERS` 에 들어가고, 같은 계정에 버킷 `roles/storage.objectUser` 를 줍니다.

### 기본값 바꾸기 (선택)

명령 앞에 붙입니다. 예: `APPROVERS="a@gmail.com b@gmail.com" bash g9-crm-kit/cloud/bootstrap.sh`

| 변수 | 기본값 | 뜻 |
| --- | --- | --- |
| `CRM_MACHINE` | `e2-medium` | CRM VM 기종 (새로 만들 때만) |
| `MQ_MACHINE` | `e2-small` | MQ VM 기종 (새로 만들 때만) |
| `BUCKET` | `g9-crm-data-<프로젝트>` | 버킷 이름 (63자까지) |
| `APPROVERS` | Cloud Shell 계정 | 승인자 Google 계정, 공백 또는 쉼표로 여럿 |
| `WEBHOOK_MODE` | 지금 설정 유지 | `cloudrun` = WhatsApp · Telegram 웹훅을 Cloud Run 중계로(도메인 없이, 10장 · 18장) · `off` = 끔(Telegram 웹훅을 등록했으면 먼저 `sudo g9crm tg webhook off`). 없으면 지난 설정 그대로 |
| `RELAY_IMAGE` | 돌고 있는 이미지(처음 `docker.io/library/caddy:2.11.2-alpine`) | Cloud Run 중계의 caddy 이미지 — Docker Hub 내려받기 한도에 걸리면 Artifact Registry 등의 사본 |
| `WEBHOOK_HOST` | 없음 | WhatsApp 웹훅 도메인 방식(10장) — `WEBHOOK_MODE=cloudrun` 과 함께 쓰지 않음 |
| `AAA_NORM_BUCKET` | 없음 | AUTO AUCTION ANALYSIS 버킷(예 `g9-g9auto-data`) — 문의·검색 시험 대역 · MQ 대신 경로. `norm/` 읽기만 줌 (14장) |
| `AAA_VM` | 없음 | AUTO AUCTION ANALYSIS 가상 머신(예 `g9-collector`) — X5 출품 조회. 그 VM 에 태그 `g9-aaa` 만 더함 (16장) |
| `X5_PORT` · `AAA_ZONE` | `8095` · `asia-northeast3-a` | X5 포트 · AAA VM 영역 (`AAA_VM` 과 함께) |
| `PROJECT` | `gcloud config` 의 프로젝트 | 다른 프로젝트에 설치할 때 |

### 다시 실행

- 있는 것(서비스 계정 · 버킷 · 방화벽 · VM · DB · 비밀번호 · 인증서 · 자격 증명)은 그대로 두고 코드와 설정만 다시 설치합니다.
- **승인자 · AAA 버킷은 실행할 때마다 다시 씁니다.** 다른 계정으로 Cloud Shell 을 열었거나 시험 대역을 켜 둔 상태라면 `APPROVERS=` · `AAA_NORM_BUCKET=` 를 처음과 같게 붙이세요. 웹훅(v0.8.0)은 변수가 없으면 지난 설정(Cloud Run 중계 · 도메인 · 꺼짐)을 그대로 둡니다. `AAA_NORM_BUCKET` 없이 다시 실행하면 VM 은 "AAA 연결 전" 으로 돌아갑니다(AAA 버킷에 준 읽기 권한은 남음 — 빼는 명령은 14장).
- MQ 접속 정보를 옮기지 못했다는 줄이 나오면 다시 실행하면 됩니다.
- **Telegram 웹훅(v0.9.0).** 공개 주소가 바뀌면(`WEBHOOK_MODE` · `WEBHOOK_HOST` 를 바꿈 · 중계를 지우고 다시 만듦) Telegram 을 켜 둔 CRM VM 에서 설치가 웹훅을 새 주소로 다시 등록합니다(설치 로그에 `== Telegram 웹훅 다시 등록 (공개 주소가 바뀜: <전 주소> → <새 주소>)`). 이 CRM 의 전 주소에 걸린 웹훅만 바꾸고 다른 프로그램의 웹훅은 건드리지 않습니다. 등록하지 못하면(caddy 꺼짐 · 새 도메인의 DNS 가 아직 · 다른 웹훅이 걸림) `!! Telegram 웹훅을 새 주소로 다시 등록하지 못했습니다 — sudo g9crm tg webhook (전 주소가 남아 있으면 --force)` 줄이 나오고, 바뀐 주소를 기억해 두었다가(`/srv/g9-crm/.tg-webhook-prev` — 설치가 중간에 멈춰도 남음) 성공할 때까지 다음 실행마다 다시 등록합니다(CRM VM 의 `sudo g9crm tg webhook` 이 성공해도 끝남). Telegram 을 켜 둔 채 `WEBHOOK_MODE=off` 로 실행하면 `sudo g9crm tg webhook off` 를 할 때까지(또는 웹훅을 다시 켤 때까지) 실행마다 `!! 웹훅 경로가 꺼졌습니다 — Telegram 이 보낸 것은 24시간 뒤 사라집니다: sudo g9crm tg webhook off 또는 다시 켜기`.

### 실패했을 때

화면에 나온 명령으로 설치 로그를 봅니다.

```bash
gcloud compute ssh g9-crm --zone asia-northeast3-a --tunnel-through-iap --command 'sudo journalctl -u g9-crm-setup -n 80 -o cat'
gcloud compute ssh g9-mq  --zone asia-northeast3-a --tunnel-through-iap --command 'sudo journalctl -u g9-mq-setup -n 80 -o cat'
```

| 메시지 | 할 일 |
| --- | --- |
| API를 켜지 못했습니다 | 결제 계정 연결 확인(안내된 주소) |
| 권한 … 를 … 에 주지 못했습니다 | 프로젝트 소유자 계정으로 실행 |
| … 에 접속하지 못했습니다(IAP SSH) | 방화벽 `g9-allow-iap-ssh` · VM 상태 확인 뒤 다시 실행 |
| 승인자 Google 계정을 알 수 없습니다 | `APPROVERS="나@gmail.com"` 을 붙여 다시 실행 |
| crm-버전다름 · mq-버전다름 | 설치 로그 확인 뒤 다시 실행 |
| 버킷 gs://… 을 읽지 못했습니다 (AAA) | `AAA_NORM_BUCKET` 이름 확인 · 그 버킷의 소유자 계정으로 실행. 아무것도 바꾸지 않고 멈춘 것 |
| '균일한 버킷 수준 액세스'가 꺼져 있어 … | AAA 버킷 콘솔 → 권한 → 액세스 제어를 **균일**로 바꾼 뒤 다시 실행(그 버킷을 쓰는 수집기 쪽과 먼저 확인), 또는 `AAA_NORM_BUCKET` 없이 실행 |
| `!! Telegram 웹훅을 새 주소로 다시 등록하지 못했습니다 — …` | 공개 주소가 바뀌었는데 Telegram 웹훅을 옮기지 못함(위 '다시 실행'). CRM VM 에서 `sudo g9crm tg status`(웹훅 주소 · 마지막 오류) → `sudo g9crm tg webhook` — 봇에 다른 주소가 걸려 멈추면 이 CRM 의 전 주소인지 확인한 뒤 `--force`. 새 도메인이면 DNS 가 퍼진 뒤에. 그냥 두어도 다음 설치 때 다시 시도함 |
| `!! 웹훅 경로가 꺼졌습니다 — …` | `WEBHOOK_MODE=off` 로 caddy 를 껐는데 Telegram 웹훅은 아직 등록되어 있을 수 있음 — CRM VM 에서 `sudo g9crm tg webhook off`(그 뒤로 이 줄 없음), 또는 웹훅을 다시 켜서 실행 |

## 4. Apps Script 화면 배포 → 웹 앱 URL

파일: `g9-crm-kit/cloud/apps_script/` 의 `Code.gs` · `Index.html` · `appsscript.json` (Cloud Shell 편집기나 키트를 푼 PC 에서 열어 복사).

1. [script.google.com](https://script.google.com) → **새 프로젝트**. 이름은 `G9 CRM` 으로.
2. **프로젝트 설정**(톱니) → **"편집기에서 'appsscript.json' 매니페스트 파일 표시"** 켬.
3. 편집기로 돌아와 파일 3개를 붙여넣습니다.
   - `Code.gs` — 기본 파일 내용을 지우고 붙여넣기.
   - `Index.html` — **+ → HTML** 로 이름 `Index` 파일을 만들고 붙여넣기.
   - `appsscript.json` — 내용을 통째로 바꿈.
4. `Code.gs` 맨 위의 `BUCKET` 을 설치 끝에 나온 버킷 이름으로 바꿉니다.
   ```js
   var BUCKET = 'g9-crm-data-g9auto';  // ← 설치 때 안내된 버킷 이름으로 바꾸세요
   ```
5. 저장 → 함수 목록에서 `getState` 를 골라 **실행** → **권한 검토** → 계정 선택 → "Google에서 확인하지 않은 앱" 이면 **고급 → G9 CRM(으)로 이동(안전하지 않음)** → **허용**. 권한은 버킷 읽기·쓰기 · 외부 요청 · 내 이메일 세 가지입니다.
6. **배포 → 새 배포** → 유형 선택(톱니) **웹 앱** → 실행 사용자 **나** · 액세스 권한 **나만** → **배포**.
7. 나오는 **웹 앱 URL**(`https://script.google.com/macros/s/…/exec`)이 CRM 화면 주소입니다. 휴대폰 홈 화면에 추가해 두세요.
8. 확인: 주소 뒤에 `?diag` 를 붙여 엽니다(`…/exec?diag`). 버킷 **연결됨**, 상태 파일 5개(`summary` · `messages` · `approvals` · `inquiries` · `customers`)의 시각, `crm-0.9.0` 이 보이면 됩니다.

- **배포하는 Google 계정 = 승인자 계정이어야 합니다.** "실행 사용자 나 · 액세스 나만" 이라 요청의 `actor` 는 늘 배포한 계정입니다. Cloud Shell 과 다른 계정으로 배포했다면 `APPROVERS="그 계정"` 을 붙여 bootstrap 을 다시 실행하세요. 아니면 VM 이 모든 요청을 "승인 권한이 없는 계정입니다" 로 거절합니다.
- 버킷 권한은 `APPROVERS` 의 계정마다 bootstrap 이 줍니다(`roles/storage.objectUser`). 손으로 더한 버킷 권한은 bootstrap 을 다시 실행하면 지워지니, 계정을 바꿀 때는 `APPROVERS=` 로 다시 실행하세요.
- **갱신:** 새 `Code.gs` · `Index.html` 을 붙여넣고(`Code.gs` 맨 위 `BUCKET` 은 내 버킷 이름으로 다시) 저장 → **배포 관리 → 연필 → 버전: 새 버전 → 배포**. 새 배포를 만들면 주소가 바뀝니다. 지금 판은 `GS_VERSION = 'crm-0.12.6'`(키트 0.12.6 — 13단계 · 메시지 단계 칩 · 대화의 인쿼리 단계 줄([탐색] · [차량 제시] · [사진 보기] · AAA 추적) · 문의·검색 확인용 · 임의 검색 이력; 그 전 `crm-0.12.5` 는 키트 0.12.5 — 문의·검색의 AAA 추적 요청 · 추적 끝과 대화 탭 고객 정보의 AAA 추적(경매 소식), 이전 회차 사진 고르기; 그 전 `crm-0.12.4` 는 키트 0.12.4 의 썸네일 보기 · 고르기 · 저장과 고객 페이지 주소 · 삭제 표시, `crm-0.12.3` 은 키트 0.12.3 의 사진 정보 확인, `crm-0.12.2` 는 키트 0.12.2 의 사진 페이지 진행 표시, `crm-0.12.0` 은 키트 0.12.0 의 정형 문구 · 사진 페이지, 키트 0.12.1 은 Apps Script 를 바꾸지 않음)이라 0.12.4 이하에서 올 때 두 파일을 다시 붙여넣어야 합니다(v0.11.0 은 Apps Script 를 바꾸지 않아 `crm-0.10.0` 그대로였음). `appsscript.json` 은 0.12.0 까지 바뀌지 않았습니다.
- 상태 파일이 아직 없으면 VM 에서 `sudo g9crm sync` 로 한 번 올립니다.

### 화면

G9 AUTO TRADERS 디자인(v0.7.0): PC 는 왼쪽 메뉴 띠 · 위 막대, 휴대폰은 아래 탭 막대. 위 막대 오른쪽 단추로 밝게 / 어둡게 / 기기 설정(이 브라우저에만 저장).

| 탭 | 내용 |
| --- | --- |
| 대화 (첫 탭) | 왼쪽 고객 목록(얼굴 · 이름 + 끝 4자리 · 시각(미처리면 빨강) · 마지막 메시지 · 국가 · 거래 단계 · 24시간 창 · 미처리 수, 찾기 · 걸러 보기) → 가운데 대화(날짜 띠 · 받은 메시지(분류 · 상태) · CRM · 휴대폰 앱 · 승인 대기(점선) · 승인됨 · 문의 · 거래 단계 줄, 거래 막대) → 오른쪽 고객 · 거래 정보(동의 · 24시간 창 · 거래 카드 · 숫자 · 메모). 단추: [처리 완료] [처리 중] [분류 고치기] · G9 어시스트 [단계 반영] / [새 거래] · [승인 요청] · [메모 추가] · [새 거래] · [다음 단계] · [거래 상세]. 휴대폰은 목록 → 대화 두 장 |
| 고객 로그 | 숫자(고객 · 미처리 · 창 열림 · 승인 대기 · 진행 중 거래) · 고객 목록 · 고른 고객의 타임라인(날짜별 최신순, 전체 · 메시지 · 문의·검색 · 제시·승인 · 거래 단계 · 메모) · [대화 열기] |
| 거래 진행 | 4묶음 숫자 · 상태 · 14단계 칩 · 고객별(카드) / 단계별(보드) · [새 거래]. 카드를 누르면 거래 상세(금액 4칸 · 14단계 · 기록) — [다음 단계] · [단계 고르기](입금 확인 · 완납 확인은 입금액 · 입금일, 제시는 재고 · 가격, 서류는 수출신고필증 · 말소증 요청 · 전송, 되돌리기는 이유) · [수정](차량 · 상태 · 통화 · 제시가 · PI · 조건 · 다음 할 일) |
| 문의·검색 | **문의 시험**: 입력란(2,000자) · AAA 날짜(선택, 비우면 가장 최근) · [검색] → "VM 처리 대기" → 결과. **목록**: 최근 14일 문의 + 문의 시험 20건, 최신순(한국 시각 · 출처 · 이름 + 끝 4자리 · 가린 문의 첫 줄 · 검색 방식 · 검색/추천 대수). 누르면 **입력 값**(해석한 조건 표)과 **AAA 반환 값**(검색 대역 · 날짜 · 기준 · 4.1 단계 · 결과 표). 시험 대역이면 "시험 대역 T(문장 임베딩 아님)", 연결 전이면 "AAA 연결 전 — 반환 값 없음" 과 보낼 X2 요청 |
| 발송 승인 | 승인 대기 카드: 고객 이름 + 번호 끝 4자리 · '차량 제시 n대' / '직접 작성'(대화의 [승인 요청]) · 24시간 창 · 언어 · 문의(가린 사본) · **고객에게 그대로 나갈 메시지** · 내부 표(차종·세대 › 하위군 · 9종 · VIS · 제시 가격 · 내부 가격 · 확인 · 미확인) · 메모 · [승인] · [반려] · [대화]. 누르면 "VM 처리 대기" → 5초마다 결과 확인 |
| 메시지 로그 | 분류 칩(문의 · 파일 요청 · 서류 요청 · 송금 · 기타, 건수) · 상태 칩 · 최신순(한국 시각 · 방향 · 이름 + 끝 4자리 · 분류 · 상태). 누르면 가린 본문 · [미처리] [처리 중] [완료] · 분류 고치기(고객이 보낸 메시지만) |
| 요약 | 승인 대기 · 오늘 메시지 · 미처리(분류별) · 오늘 문의 · 문의 시험 · 진행 · 보류 중 거래 · 상태 파일 시각 · 버전 · AAA 검색 · 화면 밝기 |

**Telegram (v0.9.0, `crm-0.9.0`).** 고객 목록 · 대화 머리 · 메시지 로그 · 승인 카드에 채널(WhatsApp · Telegram)을 표시합니다. Telegram 고객은 번호가 없어 `TG …1234`(Telegram 사용자 ID 끝 4자리)로, 정보 칸에는 'Telegram — TG …1234 · Business 연결' 줄이 나옵니다(@사용자 이름은 버킷에 넣지 않음). 회사 Telegram 계정에서 나간 메시지는 보낸 쪽대로 'Telegram (직원)'(직원이 앱 · Telegram Web 에서) · 'Telegram (자동 · 예약)'(계정이 자동으로 보낸 부재 · 인사 · 예약 메시지) · 'Telegram (봇)'. 고객 계정이 자동으로 보낸 메시지(부재 · 인사 · 예약)에는 '자동 응답' 표시(고객 목록의 마지막 줄은 `자동 응답: …`) — 완료로 저장되어 미처리에 세지 않고, 문의 · G9 어시스트 제안도 만들지 않습니다. 고친 메시지는 '수정됨', 지운 메시지는 '삭제됨'(기록은 남김). Telegram 고객은 24시간 창 대신 'Telegram · 발송은 다음 판(0.9.1)' 이고 보내기 칸이 꺼져 있습니다("Telegram 발송은 0.9.1 부터 — Telegram Web 에서 답하세요" — 화면 `crm-0.9.0` 의 문구 그대로이고, 발송은 0.9.2 로 미뤄졌습니다: 0.9.1 은 연결 고침, 문구는 발송 판에서 고침). 발송 승인 탭 머리에는 두 설정(`WA_SEND_ENABLED` · `TG_SEND_ENABLED`)을 적고, Telegram 승인 카드에는 "Telegram 발송은 아직 없습니다 — 승인할 수 없으니 반려하세요".

**바이어 (v0.10.0, `crm-0.10.0`).** 대화 탭 왼쪽 위 **[대화 \| 바이어]** — 바이어 = ERP 일 마감 원장의 바이어 전체(`state/buyers.json`). 줄마다 코드 · 국가 · 이름과 WA · TG(연결 · 연락 가능) · 미수 n원(빨강) · 진행 n · 재고 구간(관심 · 장기 · 악성 + 일수). 검색(코드 · 이름 · 국가 · 전화 · 메신저)과 정렬 6가지(국가별 · 이름 ↑ · 이름 ↓ · 최근 계약 · 계약 금액 · 장기 재고 — 고른 정렬은 이 브라우저에 기억), 많으면 200명씩 [더 보기]. 바이어를 고르면 가운데에 이어진 고객들(WhatsApp · Telegram)의 대화를 시간순으로 합쳐 보이고, 머리에 **[Telegram 에서 열기]**(t.me/사용자이름, 없으면 t.me/+번호) · **[WhatsApp 에서 열기]**(wa.me/번호) — 새 탭. 보내기 칸은 Telegram 발송이 켜져 있고 바이어에 Telegram 이 있으면 승인 요청(`BUYER_TG_DRAFT` — 다른 초안처럼 발송 승인으로), 아니면 왜 안 되는지와 열기 단추. 오른쪽 **바이어 칸**: 바이어 정보 · 계약 내역 · 대차 내역(읽기 전용), 머리 줄 'ERP 마감 <날짜> 기준 · 불러온 시각' 과 [지금 불러오기](폴더를 지정했을 때). 대화 모드에서도 바이어에 이어진 고객이면 고객 칸 아래 같은 바이어 칸과 [연결 해제], 아니면 [바이어 연결](바이어 찾기 창). 바이어 모드 위 띠 'Telegram 연락처 확인 n건' → 이름이 비슷한 연락처를 [연결] · [아님]으로(번호는 끝 4자리). 거래 칸: 연결한 ERP 계약(번호 · 상태 · 미수) · [ERP 계약 연결](같은 바이어의 후보) · 'ERP: 입금 확인 — 단계 7 로?' 같은 제안 줄(누르면 단계 창이 더할 금액 · 날짜를 채워 열림 — 저장은 담당자). 발송 말풍선: 보낼 차례 · 보내는 중 · 보냄 hh:mm · 보내지 못함: 이유 — 보낸 메시지가 회사 계정 쪽에서 되돌아오면 그 메시지 하나로 보임('CRM'). 전체 번호 · Telegram ID 는 바이어에 연결된 고객만(Q91).

30초마다 새로 읽습니다. 읽는 사이에 VM 이 파일을 새로 올렸거나 읽기가 잠시 실패하면 보던 내용을 그대로 두고 다음 갱신 때 다시 읽습니다(쓰던 글은 그대로). 요청을 보내면 위 막대에 "VM 처리 대기 n건", 처리되면 아래에 짧은 알림. 메모는 200자까지(VM 이 기록에 남기는 길이), [승인 요청] 메시지는 1,000자까지입니다. 외부 스크립트 · 글꼴 · 그림 주소를 쓰지 않습니다(로고도 화면 파일 안에).

## 5. 자격 증명 등록 (CRM VM)

```bash
gcloud compute ssh g9-crm --zone asia-northeast3-a --tunnel-through-iap
sudo g9crm cred status            # db · ingest-db · anthropic · wa-hook · wa-ids · wa-token · tg-ingest-db · tg-hook · tg-token · tg-user · mq · web 있음/없음 (값은 표시하지 않음)
sudo g9crm cred set anthropic     # 회사 Claude API 키 (화면에 안 보임) → 키 지문 고정
sudo g9crm cred set wa-hook       # WhatsApp 앱 시크릿 · 웹훅 확인 토큰 (화면에 안 보임) → 웹훅 '연결 전' 모드로 켬
sudo g9crm wa connect             # 번호 연결 → 계정 ID · 접근 토큰은 연결이 저장 (10장)
sudo g9crm cred set telegram      # CRM 에 쓸 Telegram 봇 토큰 (화면에 안 보임) → 저장 전에 그 봇 확인 · yes → 웹훅 비밀 값 · Telegram 서비스 · 웹훅 등록 (18장)
sudo g9crm cred set tg-user       # 회사 Telegram 계정 세션(MTProto): api_id · api_hash(안 보임) · 회사 번호 → 앱으로 온 코드 · 2단계 비밀번호(안 보임) → 계정 확인 · yes (19장)
sudo g9crm cred set web           # (선택) 웹 함수 주소 · CRM_WEBHOOK_SECRET(안 보임) → 관리 화면 '웹 시안'의 승인키 승인 — v0.12.0 부터 웹 게시 인계는 web-posts on 으로 따로 (20장 · 21장)
```

| 항목 | 넣는 값 | 저장 | 그 뒤 |
| --- | --- | --- | --- |
| `db` | 설치가 만듦(DB `crm` · 계정 `crm` · 무작위 비밀번호) | `.creds/db.env` (`CRM_DATABASE_URL`) | — |
| `anthropic` | `sk-ant-…` 키 | `.creds/anthropic.env` | `crm llm-pin --env ANTHROPIC_API_KEY --save` 로 키 지문(SHA-256)을 DB 에 고정. 다른 키는 거부됨 |
| `ingest-db` | 설치가 만듦(계정 `crm_wa_ingest` — 수신함 `crm_wa_inbox` 에 넣기 · 번호 읽기만) | `.creds/ingest-db.env` (`CRM_WA_INGEST_DATABASE_URL`) | 웹훅만 씀 |
| `wa-hook` | 앱 시크릿 · 웹훅 확인 토큰(직접 정함, 16자 이상) — `cred set wa-hook` | `.creds/wa-hook.env` | `g9-crm-wa-webhook` 켬('연결 전' 모드). `wa connect` 도 앱 시크릿을 씀 |
| `wa-ids` | WABA ID · 전화번호 ID — `wa connect` 가 저장 | `.creds/wa-ids.env` | 웹훅이 그 계정 것만 받고 `g9-crm-wa-worker` 가 켜짐 |
| `wa-token` | 접근 토큰 — `wa connect` 가 저장 | `.creds/wa-token.env` | `wa subscribe` · `wa sync` · `wa status` 명령만 읽음(웹훅 · 수신 서비스는 읽지 않음). `WA_SEND_ENABLED=false` 그대로 |
| `tg-ingest-db` | 설치가 만듦(계정 `crm_tg_ingest` — Telegram 수신함 `crm_tg_inbox` 에 넣기 · 번호 읽기만, v0.9.0) | `.creds/tg-ingest-db.env` (`CRM_TG_INGEST_DATABASE_URL`) | Telegram 웹훅만 씀 |
| `tg-hook` | 웹훅 비밀 값(16진수 64자) — `cred set telegram` 이 새로 만듦(입력하지 않고 표시하지 않음) | `.creds/tg-hook.env` (`TG_WEBHOOK_SECRET`) | `g9-crm-tg-webhook` 이 헤더를 확인 · `tg webhook` 이 setWebhook 에 실음. `cred set telegram` 을 다시 하면 새 값 → 바로 다시 등록 |
| `tg-token` | 봇 토큰(@BotFather) — `cred set telegram` 에서 입력(화면에 안 보임). 저장하기 전에 그 토큰으로 봇을 확인(`crm tg-botinfo` — 토큰은 그 한 번의 실행 환경으로만, 파일 · 명령줄에 없음)하고 `yes` 를 받음. 확인이 안 되면(`토큰이 맞지 않습니다` 등) 저장하지 않음 | `.creds/tg-token.env` (`TG_BOT_TOKEN`) | `g9-crm-tg-worker` 와 `tg webhook` · `tg webhook off` · `tg status` 명령만 읽음 — 웹훅 · `status` 는 읽지 않음. `TG_SEND_ENABLED=false` 그대로 |
| `tg-user` | (v0.10.0) my.telegram.org 에서 **회사 계정으로** 만든 api_id(숫자) · api_hash(32자, 화면에 안 보임) · 회사 계정 전화번호 → 로그인 코드(보통 회사 계정이 로그인된 Telegram 앱으로, 아니면 SMS · 전화 · 로그인 이메일로 — 화면 안내대로) · 2단계 비밀번호(쓰면 — 안 보임 · 저장 안 함). 로그인 결과(세션)는 화면 · 명령줄 · 로그에 나오지 않고, `계정: <이름> @<사용자명> · 사용자 ID …1234` 를 보고 `yes` 해야 저장 — 아니면 그 세션을 로그아웃하고 지움. 이미 세션이 있으면 새 세션을 `yes` 한 뒤에야 옛 세션을 로그아웃하고 바꿈(그 전에 실패하면 옛 세션 그대로). 한 번에 하나만(`cred set` · `cred clear` 가 서로 기다리지 않고 거절) | `.creds/tg-user.env` (`TG_USER_API_ID` · `TG_USER_API_HASH` · `TG_USER_SESSION`) — 확인 전에는 실행마다 다른 `tg-user.pending.*`(root 0600, 끝나면 지움) | `g9-crm-tg-user`(자기 uid)가 읽음. 로그인 · 계정 확인 · 로그아웃은 전용 계정 `g9crm-tg`(DB 없음)로 실행 — 다른 서비스가 그 환경을 읽지 못함. 발송은 `tg send on` 전까지 꺼짐. 끊기: `cred clear tg-user` 또는 휴대폰 Telegram › 설정 › 기기 |
| `mq` | bootstrap 이 옮김(`/vector` · `/crm` · v0.11.0 `/studio` — `cred import-mq`, 손으로 하지 않음) | `.creds/mq.env` · `/etc/g9-crm/mq-ca.pem` | `g9-crm-sync`(AAA 검색 · 사진 페이지 요청) · `g9-crm-studio` · 관리 화면(웹 시안 요청) |
| `web` | (v0.11.0, 선택) 웹 플랫폼 함수 주소 · `CRM_WEBHOOK_SECRET`(웹 쪽 Secret Manager 와 같은 값, 화면에 안 보임) — `cred set web` | `.creds/web.env`(+ 승인 방식 · 웹 게시 인계 스위치) | 관리 화면 '웹 시안'의 승인키 승인(`crmApproveDraft`). 웹 게시 인계는 v0.12.0 부터 `web-posts on` 뒤에만(20장 — 32자 이상, 끝 줄바꿈 없이). 비밀 값은 화면에 띄우지 말고 파이프로: `{ echo <함수 주소>; gcloud secrets versions access latest --secret CRM_WEBHOOK_SECRET --project <웹 프로젝트>; } \| sudo g9crm cred set web` |

키 · 토큰은 채팅이나 문서에 붙여넣지 말고 이 명령으로만 넣으세요. 값은 root 만 읽는 파일에 있고 화면 · 로그에 나오지 않습니다. Telegram 봇 토큰도 같습니다 — 경매 분석 VM 의 `sudo g9 cred set telegram`(알림 봇)과는 다른 명령이고, 봇도 그 알림 봇이 아니어야 합니다(18장). 손으로 받은 WhatsApp 값 다섯 개가 있으면(다른 연결 방법) `sudo g9crm cred set wa` 로 한꺼번에 넣을 수 있습니다 — 위 세 파일로 나뉘어 저장됩니다. v0.7.0 에서 만든 `wa.env` 는 설치가 자동으로 나눕니다.

## 6. 승인 흐름

```
CRM(METHOD 3) ─ 발송 계획 ─▶ crm_dispatches (승인 대기)
     │  g9-crm-sync 30초마다
     ▼
state/approvals.json ──▶ Apps Script 화면 [승인] ──▶ requests/<id>.json
                                                       │  다음 동기화(30초 안팎)
                                                       ▼
   VM: 요청 번호를 DB 에 먼저 잡음(crm_cloud_requests) → 계정 확인(CRM_CLOUD_APPROVERS)
       → 관리 화면과 같은 승인 경로(수신 동의 확인)
       → 승인: 상태 approved + outbox 한 줄 (한 트랜잭션) · 반려: 아무것도 보내지 않음
       → requests/<id>.done.json {ok, error?} ──▶ 화면 카드에 결과
```

- 승인자 기록은 `apps-script:<계정>` 입니다. 관리 화면 승인과 같은 표에 남습니다.
- WhatsApp 은 승인해도 `WA_SEND_ENABLED=false` 라 고객에게 나가지 않습니다(발송기 없음). Telegram 은 v0.10.0 부터 `sudo g9crm tg send on` 이면 승인한 초안을 회사 계정 세션이 보냅니다(19장) — 꺼져 있으면 Telegram 고객의 [승인 요청] · 바이어 칸의 보내기 · Telegram 발송 승인을 VM 이 거절합니다(반려는 됨).
- **바이어 요청(v0.10.0)**: `BUYER_LINK` · `BUYER_UNLINK`(고객 ↔ 바이어 손 연결 · 해제) · `TG_CONTACT_LINK` · `TG_CONTACT_DISMISS`(Telegram 연락처 후보 [연결] · [아님]) · `BUYER_TG_DRAFT`(바이어의 Telegram 고객에게 초안 — 없으면 맞은 연락처로 고객 `CTG-…` 를 만듦, 발송 승인으로) · `ERP_SYNC`([지금 불러오기]) · `DEAL_ERP_LINK`([ERP 계약 연결]).
- **웹 게시 인계 발송**(20장)도 같은 카드로 나옵니다: 고객 문의 칸은 `—`, 고객에게 갈 메시지는 광고 문구 그대로, 내부 확인에 "웹 게시 인계 — 사이트 · 릴리스 · 게시", 페이지 주소, 승인 방식, 템플릿 필요. 승인 방식이 web-key 면 VM 이 `web-key:g9-promo/<릴리스>` 로 미리 승인해 카드가 나오지 않습니다(수신 동의를 철회한 고객 몫은 자동 반려). 화면 표시는 v0.12.0 부터 '웹 게시 안내'(차량 제시가 아님).
- **정형 문구 · 사진 페이지(v0.12.0)**: `TEMPLATE_DRAFT`([정형 문구] — VM 이 유형의 사용 중 판과 값의 출처에서 글을 만듦) → 발송 승인 대기(`draft-<요청 번호>`), `STUDIO_REQUEST`([사진 페이지 요청] — `sudo g9crm studio pages on` 일 때만) → MQ `/studio` 의 `draft.request` + 고객과 잇는 `crm_web_draft_links`. 초안을 만드는 요청은 모두 관문(보이지 않는 글자 · 계좌번호 · 차량 제안의 광고 수신 거부 · 페이지 링크)을 지나고, G9 계좌가 든 초안의 승인은 `DISPATCH_APPROVE` 에 `confirm_account`('입금 계좌 = G9 계좌 확인')가 있어야 합니다(22장).
- 메시지 상태(미처리 · 처리 중 · 완료)와 분류 고치기도 같은 길로 갑니다. 분류에 `other.opt_out`(수신 거부)을 더하면 관리 화면처럼 수신 동의 철회로 기록됩니다.
- **거래 · 메모 · [승인 요청](v0.7.0)** 도 같은 길입니다: `DEAL_CREATE` · `DEAL_STAGE` · `DEAL_EDIT` → `crm_deals` 와 `crm_deal_events`(누가 · 언제 · 무엇 · 근거 메시지), `CUSTOMER_NOTE` → `crm_customer_notes`, `MESSAGE_DRAFT` → 발송 승인 대기(`crm_dispatches`, `kind: draft`, 번호 `draft-<요청 번호>`). 근거 메시지를 붙인 단계 반영 · 새 거래는 그 메시지를 처리 완료로 바꿉니다. 같은 요청을 두 번 적용하지 않습니다(요청 번호를 거래 · 기록 · 메모에 남김).
- 요청 하나는 한 번만 처리됩니다. 결과 파일이 이미 있으면 다시 하지 않습니다. 처리 전에 요청 번호를 DB(`crm_cloud_requests`)에 잡아 두므로 서비스와 `sudo g9crm sync` 가 동시에 돌아도 한 번만 적용되고, 결과 파일을 올리지 못했으면 다음 번에 DB 에 남긴 결과를 다시 올립니다(요청을 다시 적용하지 않음).
- **누가 요청할 수 있나.** 버킷에 요청 파일을 쓸 수 있는 것은 위 버킷 권한의 계정뿐이고(1장), 그것이 실제 접근 통제입니다. 요청 안의 `actor` 는 Apps Script 가 적는 기록이며, VM 은 그 값이 `CRM_CLOUD_APPROVERS` 에 있을 때만 처리합니다 — 버킷에 쓸 수 있는 계정이 꾸며 쓸 수 있는 값이라 인증은 아닙니다.

| 거절 메시지 | 까닭 |
| --- | --- |
| 승인 권한이 없는 계정입니다 | 요청 계정이 `CRM_CLOUD_APPROVERS` 에 없음(대소문자 무시) |
| 이미 승인한 발송입니다 · 이미 반려한 발송입니다 | 관리 화면이나 다른 요청이 먼저 결정함 |
| 발송이 없습니다 · 메시지가 없습니다 | 번호가 DB 에 없음 |
| 고객 메시지만 분류합니다 | 받은 메시지(`in`)만 분류를 고침 |
| 거래가 없습니다 · 고객이 없습니다 · 근거 메시지가 없습니다 | 번호가 DB 에 없음 |
| 이미 N단계(…)입니다 · 바뀐 항목이 없습니다 | 같은 단계로 옮기거나 같은 값으로 수정함 |
| N단계(…)에서 M단계로 되돌리는 이유를 메모에 적으세요 | 되돌리기에는 이유가 필요함(Q76) |
| 완료된 거래입니다 · 취소된 거래입니다 — 상태를 진행 중으로 바꾼 뒤 옮기세요 | 끝난 거래는 [수정]에서 '진행 중'으로 바꾼 뒤 |
| 입금액은 입금 확인 · 완납 확인 단계에서만 0보다 크게 적습니다 | 입금액은 7 · 10 단계에서만 |
| 근거 메시지가 이 거래의 고객 메시지가 아닙니다 | 다른 고객의 메시지를 근거로 붙임 |
| 24시간 창이 닫혀 있습니다 — … (승인된 템플릿만) | 고객의 마지막 WhatsApp 메시지에서 24시간이 지남 — 자유 메시지 불가 |
| 수신을 거부한 고객입니다 — 메시지를 보낼 수 없습니다 | 고객의 마지막 메시지 뒤에 수신 거부(전체)가 기록됨 |
| Telegram 발송이 꺼져 있습니다 — VM 에서 sudo g9crm tg send on | Telegram 발송이 꺼진 동안 Telegram 고객의 [승인 요청] · 바이어 칸의 보내기 · Telegram 발송 승인 — [반려]는 됨 |
| 이 바이어(다른 채널의 고객)가 수신을 거부했습니다 — … | 바이어에 이어진 다른 고객(예: WhatsApp)이 수신을 거부한 뒤 쓴 글이 없음 — 바이어 칸의 보내기 · 그 승인 · 발송 모두 멈춤 |
| 이 바이어와 이어진 Telegram 연락처가 없습니다 — … | 바이어 칸의 보내기 — 맞은 연락처 · Telegram 고객이 없음([Telegram 에서 열기]로 대화를 시작하거나 연락처를 바이어에 연결) |
| ERP 원장 폴더가 설정되어 있지 않습니다 — VM 에서 sudo g9crm erp drive <폴더 URL 또는 ID> | [지금 불러오기] — 폴더 지정 전 |
| 이 거래의 고객은 ERP 바이어에 연결되어 있지 않습니다 — 먼저 [바이어 연결] · 이 거래 고객의 바이어 계약이 아닙니다 · 취소한 거래에는 ERP 계약을 연결하지 않습니다 · ERP 참조 …: 이미 거래 D-… 에 연결되어 있습니다 | [ERP 계약 연결] |
| ERP 바이어가 없습니다 · Telegram 연락처가 없습니다 · 바이어 코드는 1 ~ 80자입니다 (제어 문자 없이) | 바이어 · 연락처 요청의 값 |
| (수신 동의 철회 문구) | 고객이 수신을 거부함 — 승인 불가 |
| 요청 파일이 너무 큽니다 · 요청 형식이 잘못되었습니다 · 알 수 없는 요청 종류입니다 | 16 KiB 초과 · 형식 오류 · 열 종류 밖 |
| 문의 내용을 입력하세요 · 문의는 2000자까지입니다 · 날짜는 YYYY-MM-DD 로 적으세요 | 문의 시험의 입력 |
| <날짜> 의 AAA 데이터(norm/dashboard_<날짜>.json)가 없습니다 — 있는 날짜: … | 그 날짜의 AAA 파일이 버킷에 없음 |
| AAA 버킷 gs://…/norm/ 을 읽지 못했습니다 (HTTP 403) — … | VM 서비스 계정에 `norm/` 읽기 권한이 없음 → `AAA_NORM_BUCKET` 을 붙여 bootstrap 다시 실행 |
| AAA 데이터 버킷이 설정되지 않아 날짜를 고를 수 없습니다 | 시험 대역이 꺼진 VM — 날짜를 비우면 해석과 X2 요청만 |
| 시간 안에 끝나지 않았습니다 — 잠시 뒤 다시 검색하세요 | 처음 검색이 AAA 하루치를 내려받는 동안 2분을 넘김. 그 사이에도 VM 은 계속 받아 두므로 다시 누르면 빠름 |
| 처리하지 못했습니다 — VM 로그를 확인하세요 | 뜻밖의 오류가 3번 연달아 남 → `sudo g9crm log sync` |

### 버킷 파일 (형식 1)

| 파일 | 쓰는 쪽 | 내용 |
| --- | --- | --- |
| `state/summary.json` | VM | 승인 대기 · 오늘(한국 시각) 받은 메시지 · 미처리 · 분류별 미처리 · 키트 버전. 내용이 바뀔 때 + 10분마다(VM 이 살아 있다는 표시) |
| `state/messages.json` | VM | 최근 14일 · 최대 2,000건. 본문은 **가린 사본**(이메일 · 전화 · 카드 · 신분증 · 차량번호 · 계정 · 고객 이름 가림 — 이름 가운데 차량 제조사 · 차종과 같은 낱말은 문의를 읽는 데 필요해 그대로), 번호는 끝 4자리만. 원문은 DB 밖으로 나가지 않음 |
| `state/approvals.json` | VM | 승인 대기(고객에게 나갈 메시지 그대로 + 내부 표) · 최근 결정 20건 |
| `state/inquiries.json` | VM | 문의·검색: 최근 14일 문의(최대 300건) + 문의 시험 20건. 문의마다 가린 본문 · 이름 + 끝 4자리 · 입력 값 · AAA 반환 값(실제 문의는 결과 10대까지, 시험은 30대까지). 차량은 승인 카드에 나오는 것만(VIS · 차종·세대 › 하위군 · 9종 · 경매장 · 회차 · 출품번호 · 내부 가격) — 출품 키 · AAA 노드 키 · VIS 밖의 VIN · 차량번호 없음 |
| `state/customers.json` | VM | (v0.7.0) 대화 · 고객 로그 · 거래 진행: 최근 활동 고객 500명까지(14일 안 메시지 · 문의 · 메모, 진행 · 보류 중이거나 90일 안에 바뀐 거래, 승인 대기 발송) — 이름 + 끝 4자리 · 국가 · 언어 · 등록일 · 24시간 창(마지막 WhatsApp 메시지 시각) · 동의 · 메시지 수 / 거래(14단계 — 0.12.6 부터 13단계 · 상태 · 금액 — 내부 값; 0.12.6: ERP 단계 사실 `erp_facts`) · 거래 기록(거래당 60건) · 메모(고객당 20건) · CRM 이 쓴 메시지(고객당 20건, 고객에게 나갈 글 그대로) |
| `state/tests/<id>.json` | VM | 문의 시험(0.12.6 부터 '임의 검색') 결과 하나(`getTest`). 0.12.5 까지는 최근 20건, 0.12.6 부터 임의 검색 이력(90일 · 200건 — `inquiries.json` 의 `adhoc`)과 함께 지움 |
| `requests/<id>.json` | Apps Script | `DISPATCH_APPROVE` · `DISPATCH_REJECT` · `MESSAGE_RELABEL` · `MESSAGE_STATE` · `INQUIRY_TEST`(문의 2,000자까지 · 날짜 선택) · `DEAL_CREATE` · `DEAL_STAGE` · `DEAL_EDIT` · `CUSTOMER_NOTE` · `MESSAGE_DRAFT`(1,000자까지), 계정 · 시각 · 메모(200자까지, 넘으면 화면 · VM 모두 거절). 같은 이름이 있으면 쓰지 않음. `INQUIRY_TEST` 는 쓴 그대로의 문의가 들어 있어, VM 이 답을 올린 뒤 지움 |
| `requests/<id>.done.json` | VM | `ok` · `error`(한국어) · 시각, 문의 시험이면 `result`(= `state/tests/<id>.json`) |
| `media/telegram/<연>/<월>/<파일 ID>[.<확장자>]` | VM (`g9-crm-tg-worker`, v0.9.0) | Telegram 첨부(고객 · 직원, 20MB 이하) 원본 — 한 번만 씀. 형식은 허용 목록(그림 · 영상 · 음성 · PDF · zip · 텍스트 · Word `.doc`, 새 Office 문서는 `.docx` · `.xlsx` · `.pptx` 세 가지만)에 있을 때만 그대로 — 그림 · PDF 는 내용으로 확인, 그 밖의 형식(다른 Office 형식 · `+xml` 형식 포함)은 `application/octet-stream`. 화면은 읽지 않음(종류만 표시). 지우지 않음(대화 기록과 같게) |

Telegram 고객(v0.9.0)은 번호 대신 Telegram 사용자 ID 끝 4자리(`tg_last4`)와 채널(`channel`)이, 메시지에는 수정 · 삭제 표시(`edited` · `deleted`)와 보낸 쪽(`sender` — 회사 쪽 답장은 `staff` · `auto`(자동 · 예약) · `bot`, 고객 계정이 자동으로 보낸 메시지는 `auto`, 그 밖은 null)이 상태 파일에 들어갑니다. @사용자 이름은 넣지 않고, Telegram 이름과 @사용자 이름은 본문 가리기에만 씁니다.

상태 파일은 내용(만든 시각 제외)이 바뀔 때만 다시 올립니다. `requests/` 는 30일 뒤 자동으로 지워집니다. 버킷의 소프트 삭제(기본 7일 복구 사본)는 꺼 두어, 덮어쓴 상태 파일 · 지운 요청이 복구 사본으로 남지 않습니다. 동기화 로그는 건수만 남깁니다(이름 · 본문 · 번호 없음):
`cloud-sync requests=1 ok=1 rejected=0 deferred=0 uploaded=approvals,summary pending_approvals=0 messages=37 inquiries=12 customers=9 deals=4 auto_moves=0`

## 7. 일상 명령

Cloud Shell 에서 VM 에 들어가기: `gcloud compute ssh g9-crm --zone asia-northeast3-a --tunnel-through-iap` (MQ 는 `g9-mq`).

| CRM VM (`sudo g9crm …`) | 하는 일 |
| --- | --- |
| `status` | 서비스 · 버킷 · 승인자 · **MQ 검색**(연결 상태 · release · 마지막 답 · 쉼 · 최근 오류) · AAA norm/ · **X5**(주소 · 마지막 성공) · 발송 설정(`[발송]` — `WA_SEND_ENABLED` · `TG_SEND_ENABLED`) · **WhatsApp 웹훅 · 연결** · **Telegram 웹훅 · 연결**(`[Telegram 웹훅]` · `[Telegram 연결]`, 아래) · **ERP 접속 포인트** · **`[ERP 원장]` · `[Telegram 계정(MTProto)]`**(v0.10.0, 19장) · 자격 증명 · 마지막 동기화 · 키트 · Node · (v0.11.0) **`[웹 게시 인계]`**(v0.12.0: 켜짐 · 꺼짐 · web.env 없음 — 20장) · **`[STUDIO]`**(v0.12.0 — 0.11.0 의 `[웹 시안]`: 웹 시안 MQ · 상태별 건수 · 고객 사진 페이지 스위치, 21장) · (v0.12.0) **`[정형 문구]`**(사용 중 · 승인 대기 · 사용 중지) · `[ERP 원장]` 의 판매자 줄(`바이어 N · 계약 M` 줄 다음) — 계좌 끝 4자리 |
| `mq-check [--release R] [--lane batch]` | MQ 왕복 시험 한 번 → "AAA worker 가 N ms 에 답했습니다" / "AAA worker 없음" / "답이 없습니다"(15장) |
| `x5-check ['<lot_key>' …]` | X5 조회 한 번(키 없이는 시험 키 — "없음 1" 이 정상, 16장) |
| `log [admin\|sync\|wa-webhook\|wa-worker\|tg-webhook\|tg-worker\|tg-user\|web-posts\|studio\|caddy]` | 로그 실시간(Ctrl+C), 없으면 CRM 전부 |
| `restart` | 켜진 서비스 다시 시작 |
| `cred status` · `cred set anthropic` · `cred set wa-hook` · `cred set wa` · `cred set telegram` · `cred set tg-user` · `cred clear tg-user` · `cred set web` | 5장(`telegram` 은 18장, `tg-user` 는 19장, `web` 은 20장 · 21장) |
| `wa app <앱 ID> <설정 ID>` · `wa connect` · `wa status` · `wa subscribe` · `wa sync [contacts\|history\|both]` | WhatsApp 번호 연결 · 확인 · 동기화(10장) |
| `tg webhook [--force]` | Telegram 에 웹훅 등록(`<공개 주소>/webhooks/telegram` · 비밀 값 · Business 업데이트 4종만) → 봇 · 등록 결과 · 다음 할 일. 봇에 다른 웹훅이 걸려 있으면 멈춤 — 다른 프로그램의 봇이 아닌지 확인한 뒤에만 `--force`(18장) |
| `tg webhook off` | 웹훅 등록 지움(deleteWebhook — 아직 전달 안 된 업데이트는 Telegram 이 24시간 보관). 봇 토큰만 씀 |
| `tg status` | 회사 계정(허용 · 허용 대기 · 거부, 연결 켜짐/꺼짐, 권한 — 허용 대기 계정은 그 줄에 `허용: sudo g9crm tg allow <ID> · 거부: sudo g9crm tg deny <ID>`) · 수신함(대기 · 보류 · 처리 못 함 · 마지막 수신) · 첨부 + Telegram 확인(봇 · Business Mode · 웹훅 주소 · 아직 전달 안 된 업데이트 · 마지막 전달 오류) |
| `tg allow <사용자 ID>` | 연결한 회사 Telegram 계정 허용(사용자 ID 는 `tg status` 에 나옴) — 이때부터 그 계정의 1:1 대화를 기록, 보류분도 처리. ID 없이 `tg allow` 는 아무것도 허용하지 않음(한 계정만 기다려도): 허용 대기 계정마다 @사용자 이름 · 이름 · 사용자 ID 와 그 `tg allow <ID>` · `tg deny <ID>` 명령을 보이고 끝(종료 코드 2) |
| `tg deny <사용자 ID>` | 그 계정 거부 — 보류분을 지우고 앞으로 오는 것도 본문 없이 끝냄(이미 기록한 대화는 그대로) |
| `tg media-retry` | 받지 못한 첨부('첨부 받기 실패')를 다시 받을 차례로 돌림 — 작업이 곧 다시 받음(Telegram 의 파일 ID 는 그대로 유효). 긴 장애가 끝난 뒤에. `db.env` 만 씀 |
| `privacy` | 회사 이름 · 연락 이메일 → 개인정보처리방침 `<공개 주소>/privacy`(10장 — 같은 주소가 Telegram 봇의 방침도 됨) |
| `erp drive [<폴더 URL 또는 ID> \| off]` · `erp import [--force] [<JSON 경로>]` | ERP 일 마감 원장 폴더 지정 · 보기 · 끄기, 지금 불러오기(19장) |
| `tg send [on\|off]` · `tg contacts` · `tg user` | 승인한 Telegram 메시지를 회사 계정으로 보내기 켜기 · 끄기 · 연락처 다시 읽기 · 회사 계정 세션 상태(19장) |
| `templates` · `templates list [--all]` · `templates seed` · `templates approve <Txx\|all>` · `templates retire <Txx>` | (v0.12.0) 정형 문구 읽기 · v1 넣기(없는 유형만) · 승인(이름을 물음 — 승인 대기 → 사용 중, 사용 중지한 유형은 `approve <Txx>` 로 다시) · 사용 중지(22장) |
| `cred set web` · `web-posts [on\|off]` · `web-approval [crm\|web-key]` · `web-sync` | (v0.11.0 — `web-posts` 는 v0.12.0) 웹 함수 연결 · 웹 게시 인계 켜기 · 끄기(기본 꺼짐) · 승인 방식 · 한 번 돌리기(20장) |
| `studio` · `studio-sync` · `studio pages [on\|off]` | (v0.11.0 — `studio pages` 는 v0.12.0) 웹 시안 목록(DB 만) · 한 번(MQ `/studio` 알림 받기 · 못 보낸 것 다시) · 고객 사진 페이지 스위치(기본 꺼짐 — `on` 은 STUDIO 쪽 제약 넷을 보이고 `yes`)(21장 · 22장) |
| `stages` · `stages on\|off` · `stages max [<건수>]` · `stages backfill [<일수>]` · `stages cancel <일괄>` · `stages export [<일수>] [--manual-only]` | (v0.12.6) 메시지 단계(Claude · 제안만): 상태 · 읽기 켬/끔 · 하루 상한(과금 호출, 기본 1,500) · 지난 메시지 일괄(건수 · 어림 비용을 보고 yes) · 일괄 그만두기 · 학습 자료 JSONL(VM `exports/`, root 0600) — 맨 위 v0.12.6 절 |
| `erp feed\|ack\|link\|unlink\|status …` | ERP 접속 포인트(17장) |
| `cred import-mq` | bootstrap 전용(MQ 접속 정보를 표준 입력으로, `crm` 계정만) — 저장 뒤 `g9-crm-sync` · `g9-crm-studio` · `g9-crm-admin` 다시 시작 |
| `sync` | 버킷 동기화 한 번 |
| `migrate` | DB 마이그레이션 |
| `version` | 키트 · CRM 버전 |

`status` 의 발송 · Telegram 줄(v0.9.0 — 뜻과 `!!` 줄은 18장 '상태 보기'):

```
[발송] WA_SEND_ENABLED=false · TG_SEND_ENABLED=false (false = 아무것도 보내지 않음)
…
[Telegram 웹훅] Cloud Run 전달(W2′ — WhatsApp 과 같은 중계) · https://g9-crm-wa-relay-….run.app/webhooks/telegram
  수신기 켬(127.0.0.1:8793 — 비밀 헤더가 맞는 Business 업데이트만 보관) · 등록 확인: sudo g9crm tg status
[Telegram 연결] 봇 @<봇 사용자명> · 웹훅 정상(대기 0) · 회사 계정 허용 1 · 대기 0 · 보류 0 · 첨부 대기 0
```

`[Telegram 연결]` 은 작업(`g9-crm-tg-worker`)이 5초마다 쓰는 상태 파일을 읽습니다 — `status` 는 봇 토큰을 읽지 않고 Telegram 에 묻지도 않습니다. 등록 전에는 `[Telegram 연결] 작업 꺼짐 — sudo g9crm cred set telegram`.

| MQ VM (`sudo g9mq …`) | 하는 일 |
| --- | --- |
| `status` | 서비스 · 리스너(5671 과 127.0.0.1 clustering 만 — 15672 가 보이면 0.5.1 이상으로 bootstrap 다시 실행) · vhost · 계정 · 권한(`/studio` 는 topic 권한도) · 큐 대기 건수 · 인증서 만료일 |
| `cred export crm\|aaa\|studio` | 접속 정보 JSON 을 표준 출력으로 — bootstrap(crm) · AAA 담당의 한 줄 명령(aaa, 15장 · 21장) · STUDIO VM 의 한 줄 명령(studio, v0.11.0 — 21장)이 넘길 때만. 화면에 띄우거나 파일로 저장하지 마세요 |
| `cred rotate crm\|aaa\|studio` | 비밀번호 새로 만들기. `crm` 은 bootstrap 을 다시 실행하면 CRM 으로 옮겨짐, `aaa` · `studio` 는 한 줄 명령 다시 |
| `log` | RabbitMQ 로그 실시간 |

### 관리 화면 (VM 안에서만)

관리 화면은 VM 의 127.0.0.1:8765 에만 열립니다. **gcloud 가 깔린 PC** 에서 IAP SSH 터널로 엽니다([gcloud 설치](https://cloud.google.com/sdk/docs/install) 뒤 `gcloud auth login` · `gcloud config set project g9auto` — PowerShell 에서는 `gcloud.cmd …`).

```bash
gcloud compute ssh g9-crm --zone asia-northeast3-a --tunnel-through-iap -- -L 8765:127.0.0.1:8765
```

그 PC 의 브라우저에서 `http://localhost:8765`. 가산 비율 · 환율 · 발송 승인 · 메시지 로그(원문) · **웹 시안**(요청 · 상태 · 승인, 21장) 화면입니다. 터널 창을 닫으면 끊깁니다.

- Cloud Shell 의 **웹 미리보기로는 열리지 않습니다.** 웹 미리보기는 `8765-cs-….cloudshell.dev` 라는 주소 이름을 그대로 넘기는데, 관리 화면은 루프백 이름(`localhost` · `127.0.0.1`)이 아닌 요청을 `bad host`(400)로 거절합니다(다른 사이트가 관리 화면을 부르지 못하게 하는 장치). 휴대폰에서는 관리 화면 대신 Apps Script 화면을 쓰세요.

## 8. 보안 메모

- **WhatsApp 웹훅(v0.8.0).** Cloud Run 중계는 받은 요청을 바꾸지 않고 VM 내부 IP:8791 로 넘기기만 합니다 — 비밀 값 · 저장 없음, 요청 로그도 남기지 않음(`_Default` 싱크 제외). VM 의 caddy 는 `/webhooks/whatsapp` · `/connect/<1회용>` · `/privacy` 만 넘기고 나머지는 404, 요청 주소를 로그에 남기지 않습니다(확인 토큰 · 1회용 링크). 서명 확인은 VM 수신기가 하고, 수신기는 **자기만의 uid** 와 수신함에 넣기만 하는 DB 계정으로 돌며 접근 토큰을 갖지 않습니다. 연결 페이지는 `wa connect` 가 도는 동안만, 1회용 주소(32바이트 무작위)로 열리고, 받은 코드는 VM 에서 바로 토큰으로 바꿔 root 전용 파일에만 둡니다.
- **Telegram 웹훅(v0.9.0).** 같은 중계가 `X-Telegram-Bot-Api-Secret-Token` 헤더와 본문을 바꾸지 않고 넘기고, VM caddy 는 `/webhooks/telegram` 하나만 더 넘깁니다(본문 1 MiB 까지). 인터넷에 닿는 수신기 `g9-crm-tg-webhook` 은 **웹훅 비밀 값만** 갖고(봇 토큰 · `db.env` 없음), 자기 uid(`DynamicUser`) 와 수신함에 넣기만 하는 DB 계정 `crm_tg_ingest` 로 돕니다. 비밀 헤더는 **본문을 읽기 전에** 확인합니다(값이 정확히 하나 · 고정 시간 비교 — 틀리면 401, 본문을 읽지 않음). 그다음 Business 업데이트 4종(연결 · 메시지 · 수정 · 삭제)만 수신함에 넣고, 다른 것은 저장 없이 200. 답은 늘 `text/plain`(JSON 답은 Telegram 이 봇 명령으로 실행하므로 쓰지 않음).
- **Telegram 봇 토큰.** 토큰은 작업(`g9-crm-tg-worker`)과 `sudo g9crm tg webhook` · `tg webhook off` · `tg status` 명령만 읽습니다. `cred set telegram` 은 입력한 토큰을 저장하기 전에 봇 확인(`crm tg-botinfo` — getMe · getWebhookInfo)에만 그 한 번의 실행 환경으로 넘깁니다(파일 · 명령줄에 없음). `status` 는 작업의 상태 파일(토큰 · 고객 정보 없음)만 읽습니다. 토큰과 `api.telegram.org` 주소(토큰이 들어 있음 — 파일 주소도)는 로그 · 오류 · DB · 화면에 남기지 않고, 파일 주소는 받을 때 한 번만 씁니다. 웹훅 비밀 값은 `cred set telegram` 이 만들어 파일에만 둡니다(화면에 안 나옴).
- **허용한 회사 계정만.** 공개 봇은 누구나 자기 Business 계정에 연결할 수 있어, `sudo g9crm tg allow <사용자 ID>` 로 허용한 계정의 대화만 기록합니다 — ID 없이 `tg allow` 는 아무것도 허용하지 않고 기다리는 계정(@사용자 이름 · 이름 · 사용자 ID)만 보여, 사람이 보고 고릅니다. 아직 허용하지 않은 계정의 것은 보류했다가 7일 뒤 지우고(허용한 계정의 것은 연결 상태와 상관없이 보류하지 않음), 거부한 계정의 것은 본문을 비우고 끝냅니다. 처리하지 못하고 멈춘 업데이트도 허용한 계정의 것이 아니면 본문을 비웁니다. 그룹 · 채널은 기록하지 않습니다. 로그에는 행 번호 · 고객 번호(`CTG-…`) · 문의 번호 · 건수 · 오류 종류만 — Telegram 사용자 ID · @사용자 이름 · 이름 · 본문은 없습니다.
- **Telegram 첨부.** 20MB 이하 첨부는 CRM 버킷 `media/telegram/` 에 비공개로(버킷 권한 그대로 — 공개 주소 없음), 한 번만 씁니다. 경매 데이터 버킷에는 가지 않습니다. 저장 형식은 보낸 쪽이 적은 형식을 그대로 믿지 않습니다: 허용 목록의 구체적인 형식만(그림 · PDF 는 내용 확인, 새 Office 문서는 `.docx` · `.xlsx` · `.pptx` 세 가지만, `+xml` 같은 형식은 없음) 그대로 두고 그 밖은 `application/octet-stream`(브라우저가 문서로 열지 않음).
- **회사 Telegram 계정 세션(v0.10.0).** 이 세션은 회사 Telegram 계정 전체(모든 대화 · 연락처)에 닿는 로그인입니다. 그래서: 세션 · api_hash 는 `.creds/tg-user.env`(root 0600)에만 있고 화면 · 명령줄 · 로그 · DB · 버킷 · 키트에 나오지 않습니다(`make_kit.sh` 가 세션 문자열 · api_hash 모양을 찾으면 멈춤). 로그인 코드 · 2단계 비밀번호는 저장하지 않습니다. 세션을 쓰는 서비스 `g9-crm-tg-user` 는 실행할 때마다 새로 생기는 자기 uid 로 돌아 다른 서비스가 그 환경을 읽지 못합니다. 코드가 쓰는 Telegram 호출은 내 계정 · 연락처 목록 · 받는 사람 찾기(대화 목록) · 1:1 글 보내기 · 로그아웃뿐입니다 — 대화 기록 읽기 · 그룹 · 채널 · 읽음 표시 · 연락처 고치기 없음. 연락처는 메모리에서 맞춰 보고 바이어 · 고객에 맞은 것과 이름 후보만 저장합니다. 한 세션은 한 프로세스만 씁니다(둘이면 Telegram 이 둘 다 끊음). 남는 위험: VM 의 root(또는 VM 을 빼앗은 사람)는 세션으로 회사 계정을 쓸 수 있습니다 — 외부 IP 없음 · IAP SSH 만 · 프로젝트 소유자만. 끊기는 휴대폰 Telegram › 설정 › 기기 또는 `sudo g9crm cred clear tg-user`. Telegram 은 자동화된 사용자 계정을 감시합니다 — 승인한 메시지만 · 간격 · 하루 상한(PRD Q98). GramJS 는 보관(archived) 상태라 2.26.22 를 고정해 씁니다(PRD Q96).
- **ERP 원장(v0.10.0).** VM 은 역할 없는 서비스 계정 `g9-crm-drive` 의 15분짜리 `drive.readonly` 토큰으로 공유받은 폴더만 읽습니다(키 파일 없음 · 토큰은 메모리에만 · 로그 · 오류에 없음). 원장 파일은 메모리에서 바이어 · 계약 · 대차만 뽑고 버립니다 — 디스크 · 버킷에 남기지 않고, 원가 · 이익 · 전표 금액 · 거래처 · 차량번호 · 매입 담당 · 메모 · VIN 전체는 읽지도 저장하지도 않습니다(VIN 은 끝 6자리만). 화면 자료의 전체 번호 · Telegram ID 는 바이어에 연결된 고객만(Q91). `erp import <JSON>` 으로 VM 에 올린 원본은 원가까지 든 파일이라 끝나면 지우세요.
- **웹 시안(전송 X7).** CRM 이 MQ 로 보내는 것은 사유 · 참조 값(사진 폴더 접두어 · VIS) · 배포 결과(시안 id · 버전 · 운영 주소)뿐이고, 받는 것은 단계 · 수 · 미리보기 주소 · 실패 코드입니다. **승인키는 MQ 를 지나지 않습니다** — 관리 화면 → VM 메모리 → 웹 함수 `crmApproveDraft`(서명 HTTPS, 한 번) 뿐이고, DB · 로그 · 버킷 · 상태 파일 · 응답 화면에 남지 않습니다(시험으로 확인). 관리 화면에는 사람별 로그인이 없어, 승인의 증명은 웹이 확인하는 승인자 이메일 + 그 사람의 키입니다(5회 잠금) — 관리 화면에 닿는 것은 CRM VM 에 IAP SSH 할 수 있는 계정뿐. `crm` 계정은 `/studio` 에서 `crm.studio` 만 읽고 `draft.request` · `draft.released` 만 보낼 수 있습니다(실제 브로커로 시험). CRM VM 은 수집기 버킷 `photos/` 를 읽지 않습니다.
- **웹 함수 비밀 값(v0.11.0 · v0.12.0).** 시안 승인은 관리 화면에서만 — Apps Script 화면으로는 승인할 수 없습니다. `web.env`(함수 주소 · `CRM_WEBHOOK_SECRET`)는 root 0600 이고 웹 게시 인계 서비스 · 관리 화면만 읽습니다(`g9-crm-studio` 는 웹 비밀 값을 받지 않음).
- **정형 문구 · 계좌(v0.12.0).** G9 계좌는 ERP 마감 원장의 판매자 설정에서만 오고(손으로 치지 않음) 화면 자료 · 상태 · 로그에는 끝 4자리만. 모든 초안을 VM 이 초안 · 승인 · 발송 직전에 검사해 다른 계좌 · 보이지 않는 글자를 거절하고, G9 계좌가 든 글은 승인 때 확인 체크가 있어야 합니다. 회사 계정이 보낸 메시지의 첨부(echo)는 버킷에 복사하지 않습니다.
- **외부 IP 없음.** 두 VM 모두 외부 IP 가 없고(도메인 방식 웹훅을 켜면 CRM VM 만 443), 나가는 연결은 Cloud NAT 로만 합니다. 들어오는 것은 차단 규칙 `g9-deny-ingress`(우선순위 900)가 default VPC 규칙보다 먼저 막고, 그 앞의 허용 규칙(800)만 통과합니다: SSH 는 IAP 터널(35.235.240.0/20)로만, MQ 5671 은 서울 default 서브넷 범위에서만(다른 리전 default 서브넷 · `default-allow-internal` 로는 닿지 않음), 웹훅을 켜면 CRM VM 의 443 만. 차단 규칙을 만들지 못한 경우(위 1장 우선순위 안내)에는 `default-allow-internal` 때문에 5671 이 다른 리전 default 서브넷에서도 닿을 수 있습니다 — 그래도 TLS 와 계정 비밀번호가 필요합니다.
- **전용 서비스 계정 · 최소 권한.** 로그 · 지표 쓰기와 CRM 버킷 객체 권한뿐입니다(`AAA_NORM_BUCKET` 을 주면 AAA 버킷 `norm/` 읽기 · 목록이 더해짐). MQ VM 은 버킷 권한이 없습니다.
- **전용 버킷 · 좁은 버킷 권한.** 경매 데이터 버킷과 따로입니다(그 버킷의 `crm/` 은 수집기 마킹 엔진용). 비공개 · 공개 접근 방지 · 소프트 삭제 끔. 버킷 권한은 CRM VM 서비스 계정 · 승인자 · 프로젝트 소유자뿐이고 프로젝트 편집자 · 뷰어 편의 권한을 뺐습니다 — 수집기 VM 은 기본 Compute 서비스 계정(프로젝트 편집자)으로 돌지만 이 버킷의 상태 파일을 읽거나 요청 파일을 쓸 수 없습니다. 프로젝트 소유자는 사람 계정만 두세요.
- **가린 사본만 밖으로.** 버킷에는 가린 본문과 번호 끝 4자리만 갑니다. Claude 문의 해석기(`use_llm` 을 켰을 때)에도 개인정보 형식(이메일 · 메신저 아이디 · 카드 · 신분증 · 차량번호, 알아볼 수 있는 전화번호 — '+'와 국가 번호로 쓰거나 앞에 'tel' 을 붙인 번호 등)과 고객의 알려진 이름(저장한 이름 · WhatsApp 프로필 이름 · Telegram 이름과 @사용자 이름)을 가린 사본만 보냅니다 — 이름 가운데 차량 제조사 · 차종과 같은 낱말은 그대로('Kia Motors Tashkent' 의 'Kia'). 연도 · 금액을 읽어야 해서 긴 숫자는 남기므로, 알아보지 못한 연락처(표시 없이 숫자만 쓴 번호 — 예: 90 123 45 67, '00' 으로 시작하는 국제 번호, 'WhatsApp number' 처럼 모르는 표시가 붙은 번호, 바로 뒤에 쉼표가 붙은 한국 번호)는 쓴 그대로 갈 수 있습니다(`/privacy` 도 그렇게 적음). 발송 승인 카드의 메시지 본문은 고객에게 나갈 그대로입니다(VIN · 차량번호 없음, 자사 재고만 재고번호). 원문 · 전체 번호는 DB 와 관리 화면에만 있습니다.
- **나만 열리는 웹 앱.** 실행 사용자 나 · 액세스 나만. 요청을 쓸 수 있는 것은 버킷 권한이 있는 계정뿐이고, VM 은 요청에 적힌 계정이 `CRM_CLOUD_APPROVERS` 에 있는지 한 번 더 봅니다(기록된 값을 보는 것이라 인증이 아니라 실수 방지).
- **발송.** WhatsApp 은 없음(`WA_SEND_ENABLED=false`). Telegram 은 `sudo g9crm tg send on` 일 때만 담당자가 승인한 초안을 회사 계정 세션이 보냅니다(자동 발송 없음 · 보내기 직전에 수신 거부를 다시 확인 · 봇은 보내지 않음). 그 밖의 승인은 outbox 에 쌓기만 합니다.
- **웹 게시 인계(전송 X6).** 나가는 곳은 웹 함수 주소 하나(https, 서명 `x-g9-signature`)뿐이고, 보내는 것은 사이트 id · 게시 id · 결과(`accepted`/`skipped`) · 받을 사람 **수** · 짧은 메모입니다. 고객 번호 · 이름 · 동의 기록은 CRM DB 밖으로 나가지 않습니다. 받아 오는 것은 페이지 주소 · 제목 · 게시 문구뿐입니다. `CRM_WEBHOOK_SECRET` 은 `.creds/web.env`(root 0600)에만 있고 화면 · 로그 · 오류에 나오지 않습니다(`[secret]`).
- **비밀 값.** DB 비밀번호 · Claude 키 · WhatsApp 토큰 · Telegram 봇 토큰 · 웹훅 비밀 값 · 회사 Telegram 세션 · 웹 플랫폼의 웹훅 비밀 값(`CRM_WEBHOOK_SECRET`) · MQ 비밀번호는 VM 의 root 전용 파일(0600)에 있고, 화면 · 로그 · 버킷 · 키트에 나오지 않습니다. MQ 비밀번호는 명령줄이 아니라 표준 입력으로만 넘깁니다. `make_kit.sh` 는 비밀 값처럼 보이는 파일이 있으면 멈춥니다.
- **AUTO AUCTION ANALYSIS 경계.** 수집기 VM(`g9-collector`)은 건드리지 않습니다. 그 버킷에는 `AAA_NORM_BUCKET` 을 줄 때만 바인딩 하나(`norm/` 읽기 · 목록, IAM 조건)를 더하고, 다른 바인딩은 바꾸지 않습니다. CRM 은 `norm/` 의 인코더 출력 이름(`dashboard_<날짜>.json` · `lot_norm_<날짜>_<버전>.jsonl.gz` · `nodes_<날짜>_<버전>.jsonl.gz`)만 열고, 차량번호 · 전체 VIN 이 든 수집기 파일(`출품리스트_*` · `archive/` …)은 권한으로도 코드로도 열지 않습니다. 읽은 값 중 `ext_lot_id` · 노드 키 · `vin10` 은 버리고, 화면에는 승인 카드와 같은 항목만 나갑니다. MQ 의 `aaa` 계정은 `/crm` 에 들어갈 수 없습니다. `AAA_VM` 을 주면 그 VM 에 네트워크 태그 `g9-aaa` 하나만 더합니다(X5 방화벽 대상). CRM 은 경매 분석의 Telegram 알림 봇(`sudo g9 cred set telegram` — getUpdates 로 오토벨 주소를 받음)을 쓰지 않습니다 — 그 봇에 웹훅을 걸면 그쪽 받기가 멈춥니다(v0.9.0, 18장).
- **MQ 검색.** CRM 은 TLS(자체 CA 만 믿음 · 호스트 이름 확인)로 `crm` 계정만 씁니다. X2 에는 고객 원문 · 이름 · 번호가 없고(T 값 · C 코드 · 필터 · 버전), 브로커 로그와 CRM 로그에 본문을 남기지 않습니다(요청 번호 · 오류 종류만). `crm` 은 `aaa.*` 큐를 읽지 못합니다(실제 브로커에서 시험).
- **X5.** 공유 비밀 없음 — CRM VM 서비스 계정의 Google 서명 ID 토큰(대상 `g9-aaa-x5`, 1시간)을 AAA 가 확인. 토큰은 로그 · 파일에 남지 않습니다. VPC 안 평문 HTTP 이므로 AAA 쪽 토큰 검증이 실제 문입니다(`docs/AAA_X5_HTTP.md` §5).

## 9. 업데이트 (새 키트)

Cloud Shell 에 새 키트를 올리고 같은 명령을 실행합니다(승인자 · 웹훅 · AAA 버킷을 줬다면 같은 변수를 붙여서).

```bash
rm -rf g9-crm-kit && tar xzf g9-crm-kit-v<버전>.tgz && bash g9-crm-kit/cloud/bootstrap.sh
```

DB · 자격 증명 · MQ 비밀번호 · 인증서는 그대로이고, 새 코드로 `crm migrate` 를 돌린 뒤 코드를 바꾸고 서비스를 다시 시작합니다(0.12.1 부터 — 마이그레이션이 멈추면 코드는 그대로; 0.12.0 까지는 코드를 먼저 바꿈). Apps Script 는 `GS_VERSION` 이 바뀐 판에서만 다시 붙여넣습니다(4장 갱신).

**v0.12.6 → v0.12.7** (전용 주소 — 맨 위 v0.12.7 절 · 23장): 같은 명령에 `WEB_MODE=firebase` 를 붙여(처음 한 번 — 다음부터는 VM 메타데이터로 켠 채) `g9-crm-kit-v0.12.7.tgz` 로. DB 에 `021_web_users`. MQ VM 은 바뀌지 않음. 끝에 `WEB_URL=…` · `WEB_RESULT=ok`(또는 `redirect-uri-needed` — 23장 운영자 할 일 2번). Apps Script 다시 붙여넣기(`crm-0.12.7` — 화면이 전용 주소에서도 돎; Apps Script 에서는 그대로). 전용 주소를 쓰지 않으면 `WEB_MODE` 없이 — 그때는 Apps Script 만(0.12.6 과 같음).

**v0.12.5 → v0.12.6** (대화 단계 값 · 13단계 · 대화의 인쿼리 진행 · 임의 검색 이력 · 검색 사진 — 맨 위 v0.12.6 절): 같은 명령을 `g9-crm-kit-v0.12.7.tgz` 로(`AAA_VM=g9-collector` 도 같이). DB 에 `019_stages13`(거래 14 → 13단계 — 진행 중 거래의 번호가 바뀌고 기록에 한 줄) · `020_message_stages`. 회사 Claude 키가 있으면 새 서비스 `g9-crm-stage` 가 켜짐. MQ VM · 수집기는 그대로. Apps Script 다시 붙여넣기(`crm-0.12.6` — 4장 갱신).

**v0.12.4 → v0.12.5** (AAA 인쿼리 마킹 · 고객별 추적 · 이전 회차 사진 고르기 — 맨 위 v0.12.5 절): 수집기 v7.12.21 을 먼저, 그 뒤 같은 명령을 `g9-crm-kit-v0.12.5.tgz` 로(`AAA_VM=g9-collector` 도 같이). DB 에 `018_marks`. **MQ VM 도 바뀜**(`mark.*` · `track.event` 바인딩 · 권한 — 같은 실행이 맞춤). Apps Script 다시 붙여넣기(`crm-0.12.5` — 4장 갱신).

**v0.12.3 · v0.12.2 · v0.12.1 → v0.12.4** (썸네일 보기 · 고르기 · 고객 페이지 · KOLON — 맨 위 v0.12.4 절): 같은 명령을 `g9-crm-kit-v0.12.4.tgz` 로(`AAA_VM=g9-collector` 를 꼭 같이 — 썸네일이 X5 로 옴). DB 에 `016_photo_thumbs` · `017_customer_pages`(0.12.2 이하면 `015_photo_info` 도). MQ VM 은 바뀌지 않음(0.12.3 에서 이미 했으면). Apps Script 다시 붙여넣기(`crm-0.12.4` — 4장 갱신).

**v0.12.2 · v0.12.1 → v0.12.3** (사진 정보 확인 — 위 v0.12.3 절): 같은 명령을 `g9-crm-kit-v0.12.3.tgz` 로(MQ VM 의 `/studio` 바인딩 · 권한도 이때). DB 에 `015_photo_info` 가 더해집니다. Apps Script 다시 붙여넣기(`crm-0.12.3` — 4장 갱신).

**v0.12.1 → v0.12.2** (사진 페이지 진행 표시 — 위 v0.12.2 절): 같은 명령을 `g9-crm-kit-v0.12.2.tgz` 로. DB 는 바뀌지 않습니다(`schema is up to date`). Apps Script 다시 붙여넣기(`crm-0.12.2` — 4장 갱신).

**v0.12.0 → v0.12.1** (마이그레이션 이름 받아들이기 — 맨 위 v0.12.1 절): 같은 명령을 `g9-crm-kit-v0.12.1.tgz` 로. 0.12.0 이 끝까지 설치된 VM(웹 표가 새 이름으로 적힌 DB)에서는 DB 가 바뀌지 않습니다(`schema is up to date`). Apps Script 그대로(`crm-0.12.0`).

**v0.10.x · v0.11.x → v0.12.7** (정형 문구 · STUDIO 사진 페이지 링크 — 맨 위 v0.12.0 절의 순서와 같음; 0.12.0 키트는 쓰지 않음; 0.12.1 과 같고 사진 페이지 진행 표시(v0.12.2 절) · 사진 정보 확인(v0.12.3 절) · 썸네일 · 고객 페이지(v0.12.4 절) · AAA 추적(v0.12.6 절 — MQ VM 바인딩도)이 더해짐 — DB 에 `015_photo_info` · `016_photo_thumbs` · `017_customer_pages` · `018_marks` 도):
1. Cloud Shell: 키트 올리기 → 지금과 같은 명령(처음에 붙인 `APPROVERS=` 도 같이)
   ```bash
   rm -rf g9-crm-kit && tar xzf g9-crm-kit-v0.12.7.tgz && WEBHOOK_MODE=cloudrun AAA_NORM_BUCKET=g9-g9auto-data AAA_VM=g9-collector bash g9-crm-kit/cloud/bootstrap.sh
   ```
   PC 에서는 `g9crm-install.ps1`(0.8.0 이상 0.13.0 미만 키트 중 가장 높은 판). 0.10.x 에서 올라오면 bootstrap 이 MQ VM 에 vhost `/studio` · 계정 `studio` · 큐를 더하고(있던 vhost · 계정 · 비밀번호 · 큐 · 메시지는 그대로) CRM VM 의 MQ 접속 정보에 `/studio` 를 넣어 `g9-crm-studio` 를 켭니다 — STUDIO 를 아직 쓰지 않아도 이 실행이 필요합니다. 설치가 DB 에 `014_templates`(0.10.x 에서 올라오면 `012_web_posts` · `013_web_drafts` 도)를 더하고 정형 문구 v1 을 승인 대기로 넣습니다. 0.11.x 에서 켜져 있던 웹 게시 인계는 켜진 채(지난 설치가 0.11.x 면 설치가 `web.env` 에 `CRM_WEB_POSTS_HANDOFF=on` 을 더함 — 서비스를 `systemctl` 로 꺼 두었어도 `web.env` 가 있으면 켜짐, 쓰지 않으면 설치 뒤 `sudo g9crm web-posts off`); 0.10.x 에서 올라오는데 `web.env` 가 있으면(웹 갈래 0.6.2~0.7.1 의 것) `off` 를 더해 꺼 둠 — 맨 위 v0.12.1 절의 '웹 게시 인계'. 웹 표가 옛 이름(`007_web_posts` · `008_web_drafts`)으로 적힌 DB 면 그 앞에 `renamed: …` 한 줄(맨 위 v0.12.1 절). 끝에 `== 완료 — v0.12.7 crm-ok mq-ok` · `STUDIO 사진 페이지(웹 시안 — MQ /studio): …` · `정형 문구(키트 0.12.0): …`.
2. CRM VM: `sudo g9crm templates` 로 읽고 `sudo g9crm templates approve all`(또는 유형마다 — 승인하는 사람 이름을 물음).
3. Apps Script: `Index.html` 과 `Code.gs`(`GS_VERSION = 'crm-0.12.7'`)를 새 판으로 바꿔 붙여넣기 → `BUCKET` 줄은 지금 값(`g9-crm-data-g9auto`) 그대로 → 저장 → **배포 관리 → 연필 → 버전: 새 버전 → 배포**(주소 그대로). 확인: `…/exec?diag` 에 `crm-0.12.7` · `templates.json` · `web_pages.json`.
4. (STUDIO 를 쓸 때만) `sudo g9crm cred set web`, 수집기 · STUDIO VM 의 `/studio` 접속 정보는 21장의 한 줄씩(0.11.0 에서 이미 했으면 그대로). 웹 게시 인계는 쓸 때만 `sudo g9crm web-posts on`. `sudo g9crm studio pages on` 은 STUDIO 0.3.0(0.3.1) · 웹 설치 키트 0.1.10 · 수집기 v7.12.18 설치 뒤에만(PRD Q125 · §3 D29).
5. 확인: `sudo g9crm status` 의 `[정형 문구] 사용 중 11종 · 승인 대기 0종`(2번 뒤) · `[STUDIO] 웹 시안 MQ …` · `[웹 게시 인계] 꺼짐 — …`(켜기 전이면 정상) · `[ERP 원장]` 아래 `바이어 N · 계약 M — …` 다음 줄 `판매자 계좌 …NNNN`(없으면 PRD Q127).

**v0.10.0 → v0.11.1** (웹 게시 인계 · 웹 시안 · MQ `/studio` 더하기 — STUDIO 시안 브랜치 합침; 0.11.0 은 0.7.1 을 거친 DB 에서 멈추므로 0.11.1 로. **지금은 0.12.7** — 위 'v0.10.x · v0.11.x → v0.12.6'; 0.11.1 이 이미 설치 중일 때만 이 절):
1. Cloud Shell: 키트 올리기 → 지금과 같은 명령(처음에 붙인 `APPROVERS=` 도 같이)
   ```bash
   rm -rf g9-crm-kit && tar xzf g9-crm-kit-v0.11.1.tgz && WEBHOOK_MODE=cloudrun AAA_NORM_BUCKET=g9-g9auto-data AAA_VM=g9-collector bash g9-crm-kit/cloud/bootstrap.sh
   ```
   PC 에서는 `g9crm-install.ps1`(버전이 가장 높은 키트 — 0.11.1). 끝에 `== 완료 — v0.11.1 crm-ok mq-ok`. 마이그레이션 `012_web_posts` · `013_web_drafts` 가 더해지고, 있는 `g9-mq` 에 vhost `/studio` · 계정 `studio`(기존 vhost · 계정 · 비밀번호 · 큐 · 메시지는 그대로)가 더해지며, CRM 의 `mq.env` 에 `/studio` 주소가 들어가 `g9-crm-studio` 가 켜집니다.
2. Apps Script: 바꿀 것 없음(`crm-0.10.0` 그대로).
3. 끝에 나온 한 줄 명령 2개(수집기 `aaa` · STUDIO VM `studio` 의 `/studio` 접속 정보)를 Cloud Shell 에서 각각 실행 → STUDIO VM 에서 `sudo g9studio check`.
4. 웹 플랫폼이 배포되어 있으면 `sudo g9crm cred set web`(20장) → `sudo g9crm web-sync` · `sudo g9crm status`(`[웹 게시 인계]` · `[웹 시안]`) → 관리 화면 **웹 시안**(21장).

**v0.9.x → v0.10.0** (바이어 연동 — ERP 일 마감 원장 · 회사 Telegram 계정 세션 · 대화 탭 '바이어'):
1. Cloud Shell: 키트 올리기 → 지금과 같은 명령(처음에 붙인 `APPROVERS=` 도 같이)
   ```bash
   rm -rf g9-crm-kit && tar xzf g9-crm-kit-v0.10.0.tgz && WEBHOOK_MODE=cloudrun AAA_NORM_BUCKET=g9-g9auto-data AAA_VM=g9-collector bash g9-crm-kit/cloud/bootstrap.sh
   ```
   PC 에서는 `g9crm-install.ps1`(버전이 가장 높은 키트를 고름 — 0.10.0 > 0.9.x). bootstrap 이 Drive · IAM Credentials API 를 켜고, 역할 없는 서비스 계정 `g9-crm-drive` 와 `g9-crm-vm` 의 '서비스 계정 토큰 생성자' 권한(그 계정 하나에만 — 프로젝트 전체 아님)을 만듭니다(다시 실행해도 그대로). 끝에 `== 완료 — v0.10.0 crm-ok mq-ok` 와 `ERP 원장 폴더 공유 대상(뷰어): g9-crm-drive@g9auto.iam.gserviceaccount.com`. DB 에 `011_buyers` 가 더해집니다(기존 자료는 그대로).
2. Apps Script: `Index.html` 과 `Code.gs`(`GS_VERSION = 'crm-0.10.0'`)를 새 판으로 바꿔 붙여넣기 → `BUCKET` 을 `g9-crm-data-g9auto` 로 → 저장 → **배포 관리 → 연필 → 버전: 새 버전 → 배포**(주소 그대로). 확인: `…/exec?diag` 에 `crm-0.10.0` · `buyers.json`.
3. 그다음 19장 순서: ERP 마감 원장 폴더를 위 주소에 '뷰어'로 공유 → `sudo g9crm erp drive <폴더 URL>` → my.telegram.org 의 api_id · api_hash → `sudo g9crm cred set tg-user` → `sudo g9crm tg user` · 화면 '바이어' → 보낼 준비가 되면 `sudo g9crm tg send on` → `sudo g9crm privacy` 다시.
4. 설치 로그의 `npm warn deprecated telegram@2.26.22 …` 는 화면에 나오지 않지만, 나오더라도 정상입니다 — 보관(archived) 상태의 GramJS 를 일부러 그 판으로 고정해 씁니다(PRD Q96).

**v0.8.x → v0.9.0** (Telegram 수신 — Cloud Run 중계는 그대로, 재배포 없음):
1. Cloud Shell: 키트 올리기 → (지금 웹훅 설정 그대로 — Cloud Run 중계)
   ```bash
   rm -rf g9-crm-kit && tar xzf g9-crm-kit-v0.9.1.tgz && WEBHOOK_MODE=cloudrun AAA_NORM_BUCKET=g9-g9auto-data AAA_VM=g9-collector bash g9-crm-kit/cloud/bootstrap.sh
   ```
   (처음에 붙인 `APPROVERS=` 도 같이. PC 에서는 `g9crm-install.ps1` — 0.9.x 키트를 먼저 고름.) 끝에 `== 완료 — v0.9.1 crm-ok mq-ok` 와 `Telegram 웹훅: https://g9-crm-wa-relay-….run.app/webhooks/telegram (같은 중계 — 재배포 없음)`, Telegram 순서 ①~⑤. DB 에 Telegram 표가 생기고(`010_telegram`) 웹훅 DB 계정 `crm_tg_ingest` · `tg-ingest-db.env` 가 만들어집니다. WhatsApp 쪽은 바뀌지 않음.
2. Apps Script: `Index.html` 과 `Code.gs`(`GS_VERSION = 'crm-0.9.0'`)를 새 판으로 바꿔 붙여넣기 → `Code.gs` 맨 위 `BUCKET` 을 `g9-crm-data-g9auto` 로 → 저장 → **배포 관리 → 연필 → 버전: 새 버전 → 배포**(주소 그대로). `appsscript.json` 은 그대로.
3. 확인: `…/exec?diag` 에 `crm-0.9.0`. VM 에서 `sudo g9crm status` 의 `[발송] WA_SEND_ENABLED=false · TG_SEND_ENABLED=false` · `[Telegram 웹훅] … · 수신기 꺼짐 — sudo g9crm cred set telegram …` · `[Telegram 연결] 작업 꺼짐 — sudo g9crm cred set telegram`(등록 전이면 정상), `sudo g9crm cred status` 에 `tg-ingest-db 있음`.
4. 그다음 18장 순서(봇 Business Mode → `cred set telegram`(저장 전에 봇 확인 → `yes`) → 회사 계정에 챗봇 연결 → `tg status` → `tg allow <사용자 ID>` → 시험 메시지 → `privacy` 다시).

그보다 앞선 판에서 올 때는 아래 해당 절의 변수 · 확인을 보되 키트는 0.12.7 하나로 실행합니다(빠진 마이그레이션은 차례로 모두 적용). Apps Script 는 마지막 판(`crm-0.12.6`)만 붙여넣으면 됩니다.

**v0.8.0 · v0.8.1 → v0.8.2** (안내 문구 · README · 설치 로그 표시만 — 다시 설치하지 않아도 됨): 하려면 `rm -rf g9-crm-kit && tar xzf g9-crm-kit-v0.8.2.tgz && AAA_NORM_BUCKET=g9-g9auto-data AAA_VM=g9-collector bash g9-crm-kit/cloud/bootstrap.sh`(Cloud Run 중계는 그대로 둠) 또는 PC 에서 `g9crm-install.ps1`(3장). 끝에 `== 완료 — v0.8.2 crm-ok mq-ok`. DB · Apps Script 바뀜 없음.

**v0.7.0 → v0.8.0** (WhatsApp 번호 연결 · Cloud Run 중계 · ERP 접속 포인트 — 0.8.2 키트로, PC 에서는 `g9crm-install.ps1` 이 같은 명령을 실행):
1. Cloud Shell: 키트 올리기 → (도메인이 없으므로 Cloud Run 중계로)
   ```bash
   rm -rf g9-crm-kit && tar xzf g9-crm-kit-v0.8.2.tgz && WEBHOOK_MODE=cloudrun AAA_NORM_BUCKET=g9-g9auto-data AAA_VM=g9-collector bash g9-crm-kit/cloud/bootstrap.sh
   ```
   (처음에 붙인 `APPROVERS=` 도 같이.) 끝에 `== 완료 — v0.8.2 crm-ok mq-ok` 와 `WhatsApp 웹훅: Cloud Run 전달(W2′) — …`, `Meta 콜백 URL: https://g9-crm-wa-relay-….run.app/webhooks/whatsapp`, 다음 순서 7줄. DB 에 연결 기록 · 연락처 · ERP 피드 표가 생깁니다(`008_wa_onboarding` · `009_erp_access` — 이미 있는 거래는 피드에 한 줄씩).
2. Apps Script: 바꿀 것 없음(`crm-0.7.0` 그대로).
3. 그다음 10장 순서(2번 Meta 개발자 앱부터). 확인: `sudo g9crm status` 의 `[WhatsApp 웹훅]` · `[WhatsApp 연결] 연결 전 …` · `[ERP 접속 포인트] …`.
**v0.7.0 → v0.7.1 · v0.6.3 → v0.7.1** (STUDIO 시안 브랜치 안의 합침, 2026-10-12): 그 키트들은 v0.11.0 으로 다시 합쳤으므로 쓰지 않습니다. 그 판이 깔린 VM(사용자 VM 은 0.8.0 전에 거침)은 위 **v0.10.x · v0.11.x → v0.12.6** 와 같은 명령 — 옛 이름 `007_web_posts` · `008_web_drafts` 를 `012` · `013` 으로 바꿔 적고 빠진 마이그레이션(`008_wa_onboarding` ~ `011_buyers` · `014_templates`)을 더하며 Apps Script 는 `crm-0.12.5` 로.


**v0.6.1 → v0.7.0** (새 디자인 · 대화 · 고객 로그 · 거래 진행):
1. Cloud Shell: 키트 올리기 →
   ```bash
   rm -rf g9-crm-kit && tar xzf g9-crm-kit-v0.8.2.tgz && AAA_NORM_BUCKET=g9-g9auto-data AAA_VM=g9-collector bash g9-crm-kit/cloud/bootstrap.sh
   ```
   (처음에 붙인 `APPROVERS=` · `WEBHOOK_HOST=` 도 같이.) 끝에 `== 완료 — v0.7.0 crm-ok mq-ok`. DB 에 거래 · 메모 표가 생깁니다(`007_deals`, 기존 자료는 그대로).
2. Apps Script: `Index.html` 과 `Code.gs`(`GS_VERSION = 'crm-0.7.0'`)를 새 판으로 바꿔 붙여넣기 → `Code.gs` 맨 위 `BUCKET` 을 `g9-crm-data-g9auto` 로 → 저장 → **배포 관리 → 연필 → 버전: 새 버전 → 배포**(주소 그대로). `appsscript.json` 은 그대로.
3. 확인: `…/exec?diag` 에 `crm-0.7.0` · 상태 파일 5개(`state/customers.json` 포함). 화면이 **대화** 탭으로 열리고, 고객을 골라 오른쪽 [새 거래] → 거래 진행 탭에 카드. VM 에서 `sudo g9crm log sync` 끝에 `customers=… deals=…`.

**v0.6.2 → v0.6.3** (웹 시안 · MQ `/studio`):
1. Cloud Shell: 키트 올리기 → (처음에 붙인 변수를 같게)
   ```bash
   rm -rf g9-crm-kit && tar xzf g9-crm-kit-v0.6.3.tgz && AAA_NORM_BUCKET=g9-g9auto-data AAA_VM=g9-collector bash g9-crm-kit/cloud/bootstrap.sh
   ```
   MQ 설치가 **있는 `g9-mq` 위에** vhost `/studio` · 계정 `studio`(새 비밀번호 파일) · 권한 · topic 권한 · 교환기 · 큐를 더합니다(기존 `/vector` · `/crm` · 계정 · 비밀번호 · 인증서 · 큐 · 메시지는 그대로). CRM 설치가 마이그레이션 `008_web_drafts`(그때 이름 — 0.11.0 의 `013_web_drafts`)와 새 서비스 `g9-crm-studio` 를 넣고, MQ 접속 정보 옮기기가 `/studio` 주소를 더해 `g9-crm-studio` 를 켭니다. 끝에 `== 완료 — v0.6.3 crm-ok mq-ok` 와 `== MQ /studio (웹 시안 …)` 의 한 줄 명령 두 개가 나오면 됩니다.
2. 확인(MQ VM): `sudo g9mq status` 의 `[권한 /studio]`(crm · aaa · studio 세 줄) · `[topic 권한 /studio]` · `[큐 /studio]`(studio.in · aaa.studio · crm.studio + .dlq).
3. 확인(CRM VM): `sudo g9crm status` 의 `[웹 시안] MQ connected · …` → `sudo g9crm studio-sync` → `studio mq=connected received=0 …`.
4. **수집기에 `aaa` 접속 정보 넘기기**(수집기 키트 v7.12.2 이상 — `sudo g9 cred import-mq` 가 `/vector` · `/studio` 주소를 한 파일에 저장하고 탐색 worker · STUDIO 자료 서비스를 다시 시작), Cloud Shell 한 줄:
   ```bash
   gcloud compute ssh g9-mq --zone asia-northeast3-a --tunnel-through-iap --quiet --command 'sudo g9mq cred export aaa' 2>/dev/null | gcloud compute ssh g9-collector --zone asia-northeast3-a --quiet --command 'sudo g9 cred import-mq'
   ```
5. **STUDIO VM 에 `studio` 접속 정보 넘기기**(STUDIO VM `g9-studio` 와 그 키트를 설치한 뒤 — STUDIO 키트의 `bootstrap_studio.sh` 가 이미 옮겼으면 건너뜀), Cloud Shell 한 줄:
   ```bash
   gcloud compute ssh g9-mq --zone asia-northeast3-a --tunnel-through-iap --quiet --command 'sudo g9mq cred export studio' 2>/dev/null | gcloud compute ssh g9-studio --zone asia-northeast3-a --tunnel-through-iap --quiet --command 'sudo g9studio cred import-mq'
   ```
6. 웹 시안 승인을 쓰려면 `web` 자격 증명이 있어야 합니다(v0.6.2 의 `sudo g9crm cred set web` — 이미 했다면 그대로, 관리 화면이 같은 값을 씀). 웹 함수에 `crmApproveDraft` 가 배포되어 있어야 합니다(Catalogue-STUDIO `web/README.md` §1.1).
7. 관리 화면(7장 터널) → **웹 시안** → 사진 폴더 `photos/2026-10-06/글로비스_1135/` · 사유 · 요청자 → [시안 만들기 요청]. STUDIO · 수집기가 답하면 상태가 "시안 준비 — 승인 대기"가 되고 미리보기 링크가 나옵니다 → 확인 → 승인자 이메일 + 승인키 → [승인하고 배포].
8. Apps Script 는 그대로 둡니다(바뀐 파일 없음).

**v0.6.1 → v0.6.2** (웹 게시 인계):
1. Cloud Shell: 키트 올리기 →
   ```bash
   rm -rf g9-crm-kit && tar xzf g9-crm-kit-v0.6.2.tgz && AAA_NORM_BUCKET=g9-g9auto-data AAA_VM=g9-collector bash g9-crm-kit/cloud/bootstrap.sh
   ```
   (처음에 `APPROVERS=` · `WEBHOOK_HOST=` 를 붙였다면 그것도 같이.) 끝에 `== 완료 — v0.6.2 crm-ok mq-ok` · `아직 없는 것: … web` 이 나오면 됩니다. 마이그레이션 `007_web_posts`(그때 이름 — 0.11.0 의 `012_web_posts`)가 함께 돕니다. 새 서비스 `g9-crm-web-posts` 는 설치되지만 아직 꺼져 있습니다.
2. 웹 플랫폼 쪽(Catalogue-STUDIO `web/README.md` §4)에서 `CRM_WEBHOOK_SECRET` 을 Secret Manager 에 **끝 줄바꿈 없이** 만들고(`openssl rand -hex 32 | tr -d '\n' | npx firebase functions:secrets:set CRM_WEBHOOK_SECRET --data-file=- --project <p>` — 확인 `gcloud secrets versions access latest --secret CRM_WEBHOOK_SECRET --project <p> | wc -c` 가 `64`, `65` 면 줄바꿈이 들어간 것이니 다시 만들고 함수 재배포) 함수를 배포한 뒤, CRM VM 에서(비밀 값은 파이프로 — 화면 · 채팅에 붙이지 않음):
   ```bash
   gcloud compute ssh g9-crm --zone asia-northeast3-a --tunnel-through-iap
   { echo https://asia-northeast3-<웹 프로젝트>.cloudfunctions.net; gcloud secrets versions access latest --secret CRM_WEBHOOK_SECRET --project <웹 프로젝트>; } | sudo g9crm cred set web
   ```
   (VM 에 그 프로젝트의 비밀 읽기 권한이 없으면 소유자 PC 의 터미널에서 같은 파이프를 `gcloud compute ssh g9-crm … --command 'sudo g9crm cred set web'` 로 넘깁니다.) `g9-crm-web-posts` 가 켜집니다.
3. 확인: `sudo g9crm web-sync` → `web-posts site=g9-promo fetched=… outbox=ok`(`outbox=HTTP 401` 이면 비밀 값이 웹과 다름 — 대개 웹 쪽 값 끝의 줄바꿈, 20장). `sudo g9crm status` 의 `[웹 게시 인계] 켜짐 — … 승인 방식 crm`.
4. (선택) 웹 승인키 승인을 발송 승인으로 보려면 `sudo g9crm web-approval web-key` — 새로 받는 게시부터. 되돌리기 `sudo g9crm web-approval crm`.
5. Apps Script 는 그대로 둡니다(바뀐 파일 없음).

**v0.6.0 → v0.6.1** (T 기준 · 0대 이유 표시):
1. Cloud Shell: 키트 올리기 →
   ```bash
   rm -rf g9-crm-kit && tar xzf g9-crm-kit-v0.6.1.tgz && AAA_NORM_BUCKET=g9-g9auto-data AAA_VM=g9-collector bash g9-crm-kit/cloud/bootstrap.sh
   ```
   (처음에 붙인 `APPROVERS=` · `WEBHOOK_HOST=` 도 같이.) 끝에 `== 완료 — v0.6.1 crm-ok mq-ok`.
2. Apps Script: 바꿀 것 없음(`crm-0.6.0` 그대로).
3. 확인: 화면 문의·검색 탭에서 날짜를 비우고 같은 문의를 [검색] → 검색 점수 기준 "기준 미적용 — …", 4.1 탐색 단계에 "AAA A0 필터: …" 와 "후보 0대 이유: …".

**v0.5.2 → v0.6.0** (출품 창 · 경매 개시 · 종료):
1. Cloud Shell: 키트 올리기 →
   ```bash
   rm -rf g9-crm-kit && tar xzf g9-crm-kit-v0.6.0.tgz && AAA_NORM_BUCKET=g9-g9auto-data AAA_VM=g9-collector bash g9-crm-kit/cloud/bootstrap.sh
   ```
   (처음에 붙인 `APPROVERS=` · `WEBHOOK_HOST=` 도 같이.) 끝에 `== 완료 — v0.6.0 crm-ok mq-ok`.
2. Apps Script: `Index.html` 과 `Code.gs`(`GS_VERSION = 'crm-0.6.0'`) 를 새 판으로 바꿔 붙여넣기 → `Code.gs` 맨 위 `BUCKET` 을 `g9-crm-data-g9auto` 로 → 저장 → **배포 관리 → 연필 → 버전: 새 버전 → 배포**(주소 그대로).
3. 확인(CRM VM): `sudo g9crm status` 에 `[경매 회차] AAA 알림 없음 — …` (AAA 가 회차 알림을 보내기 시작하면 회차 목록) · 화면 문의·검색 탭에서 [검색] → 결과마다 상태, 읽은 조건 끝에 "출품 창: …".
4. AAA 쪽(담당 세션): 지시문 2판(출품 상태 · 예측 낙찰가 · 회차 개시 · 종료 인식과 알림 · 출품 창). MQ 권한은 바꿀 것 없음.

**v0.4.1 → v0.5.0** (AAA 검색 MQ · X5):
1. Cloud Shell: 키트 올리기 →
   ```bash
   rm -rf g9-crm-kit && tar xzf g9-crm-kit-v0.5.0.tgz && AAA_NORM_BUCKET=g9-g9auto-data AAA_VM=g9-collector bash g9-crm-kit/cloud/bootstrap.sh
   ```
   (처음에 `APPROVERS=` · `WEBHOOK_HOST=` 를 붙였다면 그것도 같이. X5 를 아직 켜지 않으려면 `AAA_VM=` 을 빼세요.) 끝에 `== 완료 — v0.5.0 crm-ok mq-ok`, `X5 출품 조회: http://g9-collector…:8095 — …` 가 나오면 됩니다. MQ 접속 정보는 이미 옮겨져 있고, 이번 판부터 `g9-crm-sync` 가 그것을 읽습니다.
2. Apps Script: `Index.html` 만 새 판으로(문의·검색 탭 위 'AAA 검색: MQ …' 줄) → `Code.gs` 도 `GS_VERSION = 'crm-0.5.2'` 판으로 바꿔 붙여넣기 → `BUCKET` 을 내 버킷 이름으로 → 저장 → **배포 관리 → 연필 → 버전: 새 버전 → 배포**(주소 그대로).
3. 확인(CRM VM): `sudo g9crm status` 의 `[MQ 검색] connected` 줄 → `sudo g9crm mq-check` (AAA worker 가 생기기 전에는 `AAA worker 없음 — …` 이 정상) → `sudo g9crm x5-check` (AAA X5 서비스가 생기기 전에는 `X5 에 연결하지 못했습니다 …` 가 정상).
4. AAA 쪽(담당 세션): `docs/AAA_MQ_WORKER.md` · `docs/AAA_X5_HTTP.md` 대로 worker 와 X5 서비스를 만든 뒤, Cloud Shell 에서 `aaa` 접속 정보를 넘기는 한 줄(15장)을 실행.

**v0.4.0 → v0.4.1** (문의·검색 탭):
1. Cloud Shell: 키트 올리기 →
   ```bash
   rm -rf g9-crm-kit && tar xzf g9-crm-kit-v0.4.1.tgz && AAA_NORM_BUCKET=g9-g9auto-data bash g9-crm-kit/cloud/bootstrap.sh
   ```
   (처음에 `APPROVERS=` · `WEBHOOK_HOST=` 를 붙였다면 그것도 같이.) 끝에 `== 완료 — v0.4.1 crm-ok mq-ok` 와 `문의·검색: AAA 시험 대역 — …` 이 나오면 됩니다. VM 에서 `sudo g9crm status` 의 `[AAA 검색]` 줄로도 확인.
2. Apps Script: `Code.gs` · `Index.html` 을 새 판으로 바꿔 붙여넣기 → `Code.gs` 맨 위 `BUCKET` 을 내 버킷 이름으로 → 저장 → **배포 관리 → 연필 → 버전: 새 버전 → 배포**(주소 그대로). `appsscript.json` 은 그대로.
3. 확인: `…/exec?diag` 에 `crm-0.4.1` · 상태 파일 4개(`state/inquiries.json` 포함). 화면 첫 탭 **문의·검색** 에서 `쏘렌토 디젤 2020년식 이상 예산 4000만원` 으로 [검색].

## 10. WhatsApp 웹훅 · 번호 연결 (v0.8.0)

번호 연결은 공존(Business 앱을 그대로 쓰면서 Cloud API 를 붙임) · G9 자체 Meta 앱의 Embedded Signup v4 입니다(PRD Q28 · §3 R11). 웹훅 주소는 두 가지 중 하나입니다.

| | **Cloud Run 중계 (기본, `WEBHOOK_MODE=cloudrun`)** | 도메인 (`WEBHOOK_HOST=<도메인>`) |
| --- | --- | --- |
| 공개 주소 | `https://g9-crm-wa-relay-….run.app` (Google 인증서) | `https://<도메인>` (caddy 자동 인증서) |
| CRM VM | 공개 IP 없음. Cloud Run 이 받은 요청을 **그대로** VPC 안으로 넘김(Direct VPC egress → VM 내부 IP:8791, 방화벽 `g9-allow-wa-relay` 는 서울 서브넷에서만) | 고정 IP · 443 공개 |
| 서명 확인 | VM 의 수신기(`X-Hub-Signature-256`) — Cloud Run 에는 비밀 값 · 저장 없음 | 같음 |
| 비용 | 거의 0 (Cloud Run 무료 한도 안) | 도메인 + 고정 IP 연 약 8만 원 |

Apps Script 웹 앱 URL 은 웹훅으로 쓰지 않습니다(요청 헤더를 못 읽어 서명을 확인할 수 없음 — PRD §3 R11).

공개 경로는 넷뿐이고 나머지는 404 입니다: `/webhooks/whatsapp`(웹훅) · `/webhooks/telegram`(Telegram 웹훅 — v0.9.0, 18장) · `/connect/<1회용>`(번호 연결 페이지 — `sudo g9crm wa connect` 가 도는 동안만) · `/privacy`(개인정보처리방침 — `sudo g9crm privacy` 뒤).

### 순서 (한 번만)

과거 대화 동기화는 **한 번만** 됩니다. 순서를 지키세요 — 웹훅이 받을 준비가 된 뒤에 동기화해야 이력이 들어옵니다.

| # | 할 일 | 어디서 | 확인 |
| --- | --- | --- | --- |
| 1 | Cloud Shell: `WEBHOOK_MODE=cloudrun` 을 붙여 bootstrap (아래 명령) | Cloud Shell | 끝에 `WhatsApp 웹훅: Cloud Run 전달(W2′) — …` 와 `Meta 콜백 URL: https://g9-crm-wa-relay-….run.app/webhooks/whatsapp` |
| 2 | Meta 개발자 앱 만들기(https://developers.facebook.com/apps): 유형 Business · WhatsApp 사용 사례 · 비즈니스 포트폴리오 연결 → **Facebook 로그인(비즈니스) › 설정**: 클라이언트 OAuth 로그인 · 웹 OAuth 로그인 · HTTPS 적용 · **JavaScript SDK로 로그인 '예'**, **유효한 OAuth 리디렉션 URI** `https://<중계 주소의 호스트>/` · **JavaScript SDK 허용 도메인** `https://<중계 주소의 호스트>`(둘 다 있어야 연결 결과가 옴) → **구성 만들기**: WhatsApp Embedded Signup(권한 `whatsapp_business_management` · `whatsapp_business_messaging` · `business_management`). Facebook 로그인 웹 문서의 예시 코드(로그인 버튼 · `scope: public_profile,email` · `/me`)는 만들지 않음 — 연결 페이지가 같은 SDK 로 함 | PC 브라우저 | 앱 ID · 앱 시크릿(기본 설정) · 설정 ID(구성) |
| 3 | `sudo g9crm cred set wa-hook` — 앱 시크릿 · 웹훅 확인 토큰(직접 정한 16자 이상) 두 개만 | CRM VM | 웹훅이 '연결 전' 모드로 켜짐. `curl -s -o /dev/null -w '%{http_code}\n' https://<중계 주소>/webhooks/whatsapp` → `403`(이 전에는 `502` 가 정상) |
| 4 | `sudo g9crm wa app <앱 ID> <설정 ID>` (공개 값) | CRM VM | `/etc/g9-crm/wa-app.env` |
| 5 | `sudo g9crm privacy` — 회사 이름 · 연락 이메일을 넣으면 개인정보처리방침 페이지를 올림 | CRM VM | 브라우저로 `https://<중계 주소>/privacy` |
| 6 | 개발자 앱 기본 설정의 개인정보처리방침 URL `https://<중계 주소>/privacy` · 앱 도메인 `<중계 주소의 호스트>` → WhatsApp › 구성: 콜백 URL `https://<중계 주소>/webhooks/whatsapp` + 확인 토큰 → **확인 및 저장** → 웹훅 필드 구독 `messages` · `smb_message_echoes` · `history` · `smb_app_state_sync` · `account_update` · `user_id_update` | PC 브라우저 | '확인 및 저장' 성공(Meta 가 run.app 주소를 받는지의 시험이기도 함 — 안 되면 도메인 방식) |
| 7 | `sudo g9crm wa connect` → 화면의 1회용 주소를 **PC 브라우저**(비즈니스 포트폴리오를 관리하는 Facebook 계정으로 로그인)에서 열기 → [연결 시작] → "기존 WhatsApp Business 앱 연결" → 휴대폰 Business 앱의 안내에서 연결 · **대화 기록 공유 동의** | CRM VM · PC · 휴대폰 | VM 화면에 `연결됨 — 번호 끝 1234 …`. 번호 ID · WABA ID · 토큰이 저장되고 웹훅 · 수신 서비스가 다시 시작. **이때부터 24시간 안에 10번까지**. 연결 창이 바로 닫히면 2번 설정(JavaScript SDK · 허용 도메인 · 리디렉션 URI · 구성)을 확인. 앱이 개발 모드이면 앱 역할(관리자 · 개발자)이 있는 Facebook 계정으로만 로그인됨 |
| 8 | 다른 휴대폰에서 G9 번호로 메시지 한 통 | 휴대폰 | 화면 대화 탭 · `sudo g9crm wa status` 의 '마지막 웹훅'. 안 오면 앱을 공개(Live)로 바꾼 뒤 다시 |
| 9 | `sudo g9crm wa status` | CRM VM | 연결 · 앱 구독 OK · 남은 시간 |
| 10 | `sudo g9crm wa sync` — 연락처 → 과거 대화(최대 180일, 몇 분에 걸쳐 세 번에 나뉘어 옴) | CRM VM | 메시지 로그에 출처 `history`. 웹훅이 한 번도 오지 않았거나 24시간이 지났으면 명령이 거절함 |
| 11 | WhatsApp Manager(https://business.facebook.com/wa/manage/home/) → **결제 수단 등록**(Q71) | PC 브라우저 | 결제 수단 "활성" |
| 12 | PC 의 WhatsApp Web 다시 연결(연결 순간 연결된 기기가 모두 풀림). Windows 용 WhatsApp 앱은 공존을 지원하지 않으므로 **브라우저**로(Q80) | https://web.whatsapp.com/ | 직원 답장이 메시지 로그에 '휴대폰 앱' 으로 |
| 13 | 앱 공개(Live) 전환(8번에서 안 했으면) | 개발자 앱 | 앱 모드 Live |

1번 명령(처음에 붙인 다른 변수도 같이):
```bash
rm -rf g9-crm-kit && tar xzf g9-crm-kit-v0.12.7.tgz && WEBHOOK_MODE=cloudrun AAA_NORM_BUCKET=g9-g9auto-data AAA_VM=g9-collector bash g9-crm-kit/cloud/bootstrap.sh
```
한 번 켠 뒤에는 `WEBHOOK_MODE` 없이 다시 실행해도 Cloud Run 중계를 그대로 둡니다(끄기는 `WEBHOOK_MODE=off`).

- **7번에서 권한 · 자격 오류**(Meta 가 공존 연결을 Tech Provider 에게만 허용하는 경우)가 나면 Tech Provider 등록(P2) 또는 파트너(P3)를 정합니다(Q28). 2026-10-14 실제 연결은 여기서 막혔습니다(#2655111 — 앱에 `whatsapp_business_management` · `whatsapp_business_messaging` 고급 액세스 없음) → P2 진행 중: 비즈니스 인증 → 앱 검수 → 7번부터 다시(Q81, `PRD.md` §3 R12 · D24). 연결 페이지는 30분 동안 열려 있고, 실패하면 같은 주소로 다시 시도할 수 있습니다(세 번 실패하면 명령을 다시 실행).
- 연결 페이지는 Facebook 의 JavaScript SDK(`connect.facebook.net`)만 불러옵니다. 주소는 1회용이며 연결이 끝나거나 명령을 끝내면 닫힙니다. 받은 코드는 VM 에서 바로 토큰으로 바꾸고(코드는 30초만 유효), 토큰은 root 전용 파일(`wa-token.env`)에만 둡니다 — 화면 · 로그 · DB 에 남지 않습니다.
- 손으로 받은 값(다른 연결 방법 · 시스템 사용자 토큰)이 있으면 `sudo g9crm cred set wa` 로 다섯 값을 한꺼번에 넣을 수도 있습니다.
- 발송은 여전히 꺼져 있습니다(`WA_SEND_ENABLED=false`). 받기만 합니다.

### 서비스 · 파일

| 무엇 | 언제 켜짐 | 쓰는 값 |
| --- | --- | --- |
| `g9-crm-wa-webhook` (127.0.0.1:8790) | `cred set wa-hook` 뒤. 연결 전에는 서명된 본문을 받아 두기만('연결 전' 모드), 연결 뒤에는 그 WABA · 번호의 것만 | `wa-hook.env`(앱 시크릿 · 확인 토큰) · `wa-ids.env` · **DB 계정 `crm_wa_ingest`**(수신함에 넣기만 — `ingest-db.env`). 접근 토큰 없음 |
| `g9-crm-wa-worker` | 연결 뒤(`wa-ids.env` 가 생기면) | `db.env` · `wa-ids.env` — 다른 계정의 본문(Meta 대시보드 '테스트' 예시 포함)은 건너뜀 |
| `crm wa-connect` (127.0.0.1:8792) | `sudo g9crm wa connect` 가 도는 동안만 | `wa-hook.env` · `wa-app.env` |
| caddy | 웹훅을 켜면 | 중계: `http://:8791`(VPC 안, 방화벽으로 서울 서브넷만) · 도메인: `https://<도메인>` |

### 끄기

- Cloud Run 중계: (Telegram 웹훅을 등록했으면 먼저 CRM VM 에서 `sudo g9crm tg webhook off` — 18장) → `WEBHOOK_MODE=off` 로 bootstrap 다시 실행(VM 의 caddy 를 끔 — WhatsApp · Telegram 함께) → Cloud Shell 에서 `gcloud run services delete g9-crm-wa-relay --region asia-northeast3` → `gcloud compute firewall-rules delete g9-allow-wa-relay`.
- 도메인: (Telegram 도 같음 — 먼저 `sudo g9crm tg webhook off`) → `sudo systemctl disable --now caddy`(VM) → Cloud Shell 에서
  `gcloud compute instances delete-access-config g9-crm --zone asia-northeast3-a --access-config-name external-nat` → `gcloud compute addresses delete g9-crm-ip --region asia-northeast3` → 방화벽 `g9-allow-https` 삭제. 도메인을 다시 쓰려면 매번 같은 `WEBHOOK_HOST` 를 붙이세요.
- 번호 연결 해제는 휴대폰 Business 앱의 연결 설정에서 합니다(메뉴 이름은 앱 판에 따라 다름). `account_update` 웹훅이 오면 `sudo g9crm wa status` 에 보입니다.

## 11. 전부 지우기 (사용자가 실행)

되돌릴 수 없습니다. **버킷과 DB 는 고객 기록입니다**(버킷에는 Telegram 첨부 `media/telegram/` 도 있음) — 필요하면 먼저 보관하세요(예: VM 에서 `sudo -u postgres pg_dump crm > crm.sql`, Cloud Shell 에서 `gcloud storage cp --recursive gs://g9-crm-data-<프로젝트>/media/telegram ./tg-media`).

**Telegram 을 켰으면 VM 을 지우기 전에**(봇 토큰은 VM 에만 있음): CRM VM 에서 `sudo g9crm tg webhook off` → 회사 Telegram 계정 앱 › 설정 › Telegram Business › 챗봇에서 봇 연결 끊기 → 봇을 더 쓰지 않으면 @BotFather 의 `/revoke`(토큰 무효 — 봇을 아예 지우려면 `/deletebot`).

```bash
P=$(gcloud config get-value project); Z=asia-northeast3-a; R=asia-northeast3
gcloud compute instances delete g9-crm g9-mq --zone $Z                       # 부팅 디스크도 함께 지워짐
gcloud compute addresses delete g9-crm-ip --region $R                        # 웹훅 도메인 방식을 켰을 때만
gcloud run services delete g9-crm-wa-relay --region $R                      # 웹훅 Cloud Run 중계를 켰을 때만
gcloud iam service-accounts delete g9-crm-relay@$P.iam.gserviceaccount.com  #   〃
gcloud logging sinks update _Default --remove-exclusions=g9-crm-wa-relay-logs  # 〃
gcloud compute firewall-rules delete g9-allow-iap-ssh g9-allow-amqps g9-deny-ingress   # 웹훅을 켰으면 g9-allow-wa-relay 또는 g9-allow-https 도
gcloud compute routers nats delete g9-nat --router g9-router --region $R
gcloud compute routers delete g9-router --region $R
gcloud storage rm --recursive gs://g9-crm-data-$P                           # 버킷과 그 안의 모든 파일(Telegram 첨부 media/telegram/ 포함)
gcloud storage buckets remove-iam-policy-binding gs://g9-g9auto-data --member serviceAccount:g9-crm-vm@$P.iam.gserviceaccount.com --role roles/storage.objectViewer --all   # AAA_NORM_BUCKET 을 줬을 때만
for sa in g9-crm-vm g9-mq-vm; do
  for role in roles/logging.logWriter roles/monitoring.metricWriter; do
    gcloud projects remove-iam-policy-binding $P --member serviceAccount:$sa@$P.iam.gserviceaccount.com --role $role --condition=None
  done
  gcloud iam service-accounts delete $sa@$P.iam.gserviceaccount.com
done
```

- 방화벽 · NAT 이름이 설치 전부터 있던 것이라면(설치 때 "있음(그대로 둠)") 지우지 마세요.
- 수집기 VM(`g9-collector`)과 경매 데이터 버킷은 이 목록에 없습니다. 경매 분석의 Telegram 알림 봇(`sudo g9 cred set telegram`)도 그대로 둡니다.
- Apps Script 는 script.google.com 에서 **배포 관리 → 보관처리**, 그다음 프로젝트를 휴지통으로.

## 12. 아직 안 된 것 · 알아 둘 것

| 항목 | 지금 | 다음 |
| --- | --- | --- |
| CRM ↔ MQ | **v0.5.0 연결됨** — `g9-crm-sync` 가 X2 를 보내고 X3 을 받음(실제 RabbitMQ 로 시험). AAA 탐색 worker 가 아직 없어 "AAA worker 없음" | AAA 쪽 worker(`docs/AAA_MQ_WORKER.md`) — 생기면 `mq-check` 가 "N ms 에 답함" |
| 문의·검색의 AAA 반환 값 | 순서: MQ 검색 → `norm/` **시험 대역**(T = 시험용 해시) → 연결 전. MQ 검색도 T 는 아직 시험용 해시(CRM VM 에 임베더 사이드카가 없음, PRD Q52 · Q63) — 범위 · 필터 · 9종 · 그룹은 AAA 의 실제 값. 실제 문의는 저장된 검색이 없으면 MQ(그날 · 그 release 한 번) 또는 norm/ 으로 한 번 검색(한 번에 20건씩) | 임베더 사이드카를 붙이면 `CRM_EMBEDDER_URL` 로 실제 질의 T |
| AUTO AUCTION ANALYSIS ↔ MQ | `aaa` 계정만 있음 | AAA 담당이 worker 를 만든 뒤 15장의 한 줄로 `aaa` 접속 정보를 수집기 VM 에 넘김(`sudo g9 cred import-mq` — AAA 쪽 새 명령) |
| X5 출품 조회 | **v0.5.0** CRM 클라이언트 · 방화벽 · 태그(`AAA_VM`) 준비. AAA X5 서비스 없음 | AAA 쪽 `POST /x5/lots`(`docs/AAA_X5_HTTP.md`) |
| CRM 큐 선언 · 죽은 편지 | `crm` 은 `dlx.vector` 에 쓸 수 없음 → 미리 만든 `crm.search.reply` 를 CRM 클라이언트가 **passive 로 확인**(없으면 "bootstrap.sh 를 다시 실행" 오류). 형식이 틀린 답은 `crm.search.reply.dlq` 로(실제 브로커로 시험). 제어 메시지는 배타 큐 `crm.control.<무작위>`(죽은 편지 없음) | — (PRD Q48 그대로) |
| DLQ 보관 기간 | 기한 없음 | 7일(PRD §3 R3 제안) 정책 |
| 비밀 값 위치 | VM 의 root 전용 파일(AUTO AUCTION ANALYSIS 와 같은 방식) | Secret Manager 로 옮길지(PRD §14.4) |
| 모니터링 | 지표 쓰기 권한만, Ops Agent 없음 | Cloud Monitoring 대시보드 · 경보(P4) |
| 3.5 MiB 넘는 웹훅 본문 | caddy 2.6 이 413 이 아니라 502 로 거절 | Meta 는 그보다 큰 본문을 보내지 않음 |
| 관리 화면 RabbitMQ | 플러그인은 켜져 있지만 로그인할 관리 계정 없음 | `sudo g9mq status` 사용 |
| WhatsApp 발송기 | 없음 — 승인한 발송(METHOD 3 · 웹 게시 인계 모두)은 outbox 에 쌓이기만 하고, 웹에는 `sent` 를 보고하지 않음(`WA_SEND_ENABLED=false`) | 발송기(보내는 순간의 창 · 템플릿 · 동의 다시 확인 · 같은 사용자 6초에 1건) — 그 뒤 `sent` · `failed` 보고(PRD Q115) |
| WhatsApp 마케팅 템플릿 | 없음 — 웹 게시 인계 발송은 모두 `requires_template: true`(24시간 창 밖의 광고는 승인된 템플릿으로만) | Meta 에서 광고 템플릿(언어별) 승인 받기 · 템플릿 이름 정하기(PRD Q115) |
| WhatsApp 결제 수단 | 미등록(사용자 · Meta) — 2026-10-01 부터 결제 수단이 없으면 메시지가 전달되지 않음 | 발송기 전에 WhatsApp Manager 에 결제 수단 등록(PRD Q28 · Q115) |
| 웹 게시 인계 받는 사람 규칙 · 승인 방식 | 기본값(WhatsApp 광고 수신 동의 고객 전부, 200명까지 · 사람 승인) | 사용자 확인(PRD Q113 · Q114) · 정보통신망법 제50조(Q29) |
| 웹 게시 인계 사이트 | `g9-promo` 하나(서비스는 `--site` 하나만 돔) | 사이트가 늘면 서비스 사본 또는 `--site` 여러 개 |
| 웹 시안 — 끝까지 확인 | **v0.11.0**(0.6.3 에서 만듦) CRM 쪽 완료 · MQ 토폴로지 · 권한은 실제 RabbitMQ 3.12 와 대역 STUDIO · 수집기 · 웹 함수 대역으로 확인. 실제 STUDIO VM(0.2.0) · 수집기 v7.12.9 · 웹 `crmApproveDraft` 와는 미확인 | 세 VM · 웹 함수를 설치한 뒤 21장 순서로 한 번 끝까지 |
| 응답 없이 끝난 승인 | 한 번만 보내므로(두 번째 키 시도 · 두 번째 배포가 없게) 응답이 없으면 그 자리에서는 배포 여부를 모름 → `approve_failed`. **같은 승인자가 다시 승인하면** 웹이 이미 한 배포를 그대로 알려 줌(200 `already`, 키 다시 확인, 두 번 배포 없음) → 배포됨 · `draft.released` | 닫힘(PRD Q121) — 웹 함수 배포가 이 판 이상이어야 함 |
| MQ VM 판 | Debian 12 · Debian 패키지 RabbitMQ 그대로(소유자 ⑥ "구현 완료") | 판 올리기는 새 VM · 스냅샷으로 따로(PRD Q119) |
| 화면의 [승인 요청] · 발송 | **v0.7.0** 쓴 글은 발송 승인 대기까지(24시간 창 · 수신 거부 확인). WhatsApp 발송기 없음(`WA_SEND_ENABLED=false`) · 템플릿 · 첨부 없음. **v0.10.0** Telegram 은 `tg send on` 이면 승인한 글을 회사 계정 세션이 보냄(19장) | WhatsApp 발송기와 승인된 템플릿(PRD Q28 · Q71) |
| 정형 문구 | **v0.12.0** v1 11종(ko · en) — 사용자가 승인하기 전에는 화면에 없음(22장) | 문구 고침은 v2 · ru · ar 는 결정 뒤 · 직원이 고친 글의 다른 계약 번호 · 날짜 검사 |
| 사진 페이지 | **v0.12.0** 요청 · 승인 · T11 링크가 있으나 고객 사진 페이지는 **기본 꺼짐** — STUDIO 계약의 대상이 공개 홍보 사이트 하나(승인하면 홍보 사이트 교체 · 자동 게시 · 앞서 보낸 링크가 바뀜 · 경매장 사진은 STUDIO 0.3.0 · 수집기 v7.12.18 부터). v0.12.3: 사진 정보 확인(꺼져 있어도). v0.12.4: 썸네일 보기 · 고른 사진 저장(꺼져 있어도) · 고객 페이지의 번호판 확인 · 주소 · 거래 종료 삭제 | STUDIO 0.3.0(0.3.1) · 웹 설치 키트 0.1.10 · 수집기 v7.12.18 설치 뒤 `sudo g9crm studio pages on`(PRD Q125 · D29) |
| 계약서 PDF · 사진 앨범 발송 | 없음 — 직원이 Telegram 앱에서(초안 요청의 첨부는 거절) | **v0.13.0** 계약서(ERP 클라우드 폴더의 정식 계약서 — P/I 는 PRD Q123) · **v0.14.0** 사진 앨범 |
| WhatsApp 번호 연결 | **v0.8.0** Cloud Run 중계 · 연결 페이지 · 동기화 · `/privacy` 가 있음. 2026-10-14 실제 연결: 중계 · `cred set wa-hook` · `wa app` · `privacy` · Meta 앱 설정까지 됨, 번호 연결은 Meta 가 막음(#2655111 — 고급 액세스 없음). 동기화는 아직 시험하지 못함(가짜 Graph 로 시험) | P2(Q81): 비즈니스 인증(진행 중) → 앱 검수 → `wa connect` 다시 |
| Telegram 발송 | **v0.10.0** 회사 Telegram 계정 세션(MTProto)이 승인한 초안만 보냄 — `sudo g9crm tg send on` 전에는 꺼짐, 24시간 제한 없음, 3초 간격 · 하루 100건(PRD Q98). 첨부 · 서식 없이 글만. 봇(챗봇)은 여전히 받기만 | 첨부 발송 · 직원별 계정(필요하면) |
| Telegram 봇 직접 대화 | 받지 않음 — 웹훅은 Business 업데이트 4종만 구독(`message` 없음). 고객이 봇에게 직접 쓴 글은 CRM 에 오지 않음(회사 계정으로 오는 대화만) | 필요하면 다음 판(검토의 (A) 방식) |
| Telegram 연결 전 이력 · 20MB 넘는 첨부 | 받을 수 없음(Telegram 이 주지 않음) — 20MB 넘는 첨부는 '20MB 넘음'으로만 남음 | 큰 파일이 필요하면 VM 에 자체 Bot API 서버 |
| Telegram 첨부 보기 | 버킷 `media/telegram/` 에 저장만 — 화면에는 종류(사진 · 문서 …)만 | 화면에서 열기 |
| 실제 Telegram 연결 | 가짜 Bot API 로만 시험 — 회사 계정 · 봇의 실제 챗봇 연결 · Cloud Run 중계를 거친 Telegram 전달은 아직 | 18장 순서대로 처음 연결할 때 확인 |
| 화면의 ERP 참조 표시 | **v0.10.0** 거래에 연결한 ERP 계약(번호 · 상태 · 미수)과 같은 바이어의 계약 후보 · 단계 제안이 보임 | — |
| ERP 연동 | **v0.8.0** 접속 포인트(변경 피드 · 연결 키). **v0.10.0** 1차: Google Drive 의 일 마감 원장을 읽는 읽기 전용 거울(바이어 · 계약 · 대차) · 계약 후보 · 단계 7 · 10 · 13 제안(19장) | 2차(ERP 연결 시 자동 연동 — 확정 아님, PRD Q88 · Q94) |
| 거래 | **v0.7.0** 담당자가 만들고 옮김, 탐색 · 제시만 자동. 문의에서 거래를 자동으로 만들지 않음(G9 어시스트가 제안) · 서류 · PI 파일 첨부 없음 | 파일 보관, ERP 연동(PRD Q79 — 문의 → 거래 자동 생성은 하지 않기로 결정, Q78) |

## 13. 키트 만들기 (개발 환경)

```bash
bash cloud/make_kit.sh            # → g9-crm-kit-v<cloud/VERSION>.tgz (뒤에 파일 이름이나 폴더를 주면 그곳에)
```

- 버전 확인: `cloud/VERSION` = `packages/*/package.json` = `packages/agent/src/version.ts` `KIT_VERSION`. 다르면 멈춥니다.
- 넣는 것: `package.json` · `package-lock.json` · `packages/{contracts,encoding,agent}/{package.json,dist}` · `cloud/`(스크립트 · systemd · caddy · rabbitmq · apps_script · 이 문서 · `VERSION` · `NODE_VERSION` · `NODE_SHA256`).
- 넣지 않는 것: `node_modules` · 시험 · 시험 자료 · PRD · 문서 · `.git` · `*.env` · `.creds` · 키 · 인증서. 개인 키 머리글 · `sk-ant-` · 값 있는 `WA_APP_SECRET=` · `WA_WEBHOOK_VERIFY_TOKEN=` · `WA_ACCESS_TOKEN=` · 비밀번호 든 DB 주소(`CRM_DATABASE_URL` · `CRM_WA_INGEST_DATABASE_URL` · `CRM_TG_INGEST_DATABASE_URL`)가 보이면 멈춥니다. v0.9.0 부터 Telegram 도: 숫자로 시작하는 값의 `TG_BOT_TOKEN=` · 값 있는 `TG_WEBHOOK_SECRET=` · @BotFather 가 주는 꼴의 봇 토큰(숫자 8~10자리 `:AA` 와 33자 — 어디에 있든). 웹 플랫폼의 비밀 값(값 있는 `CRM_WEBHOOK_SECRET=` · `INVENTORY_WEBHOOK_SECRET=`)도. 이 문서도 키트에 들어가 같은 검사를 받으므로 예시는 `TG_BOT_TOKEN=<토큰>` 처럼 씁니다.
- (v0.12.0) 비밀 검사에 더한 것: 비밀번호가 든 MQ 주소(`amqps://<계정>:<비밀번호>@` — `mq.env` 의 `CRM_AMQP_URL` · `CRM_STUDIO_AMQP_URL`) · 저장한 `g9mq cred export` JSON 의 `"password"` · 승인키(`"approvalKey"` · `…APPROVAL_KEY=<값>`). 걸리면 키트를 만들지 않습니다.
- `NODE_SHA256` 은 만들 때 nodejs.org 에서 받은 해시입니다. VM 은 내려받은 Node 를 nodejs.org 의 `SHASUMS256.txt` 와 이 값 둘 다로 확인합니다.
- PC 설치 스크립트 `windows/g9crm-install.ps1` 은 키트에 넣지 않고 따로 전달합니다(UTF-8 BOM · CRLF — `.gitattributes` 가 그대로 둠). 시험: `CRM_TEST_PWSH=<pwsh 경로> npx vitest run packages/agent/test/windows-install.test.ts`(pwsh 가 없으면 bash 쪽만). Windows PowerShell 5.1 호환은 PSScriptAnalyzer `PSUseCompatibleSyntax`(5.1) · `PSUseCompatibleCommands`(`win-48_x64_10.0.17763.0_5.1.17763.316_x64_4.0.30319.42000_framework`)로 확인.

## 14. 문의·검색 (AAA 시험 대역)

AUTO AUCTION ANALYSIS 의 인코더는 매일 정규화 결과를 자기 버킷의 `norm/` 에 올립니다. `AAA_NORM_BUCKET` 을 주면 CRM VM 이 그 파일로 문의를 검색해 **AAA 반환 값**을 채웁니다 — 실제 AAA 검색(X2 → X3)이 생기기 전까지의 대역입니다.

| 단계 | 하는 일 |
| --- | --- |
| 목록 | `norm/dashboard_` 로 시작하는 파일만 나열 → 가장 최근 날짜(문의 시험에서 날짜를 고르면 그 날짜). 목록은 5분 동안 다시 쓰고, 문의 시험은 늘 새로 봄 |
| 내려받기 | 그 날짜의 `dashboard_<날짜>.json` 과, 대시보드 코드북 버전에 맞는 `lot_norm_<날짜>_<버전>.jsonl.gz` · `nodes_<날짜>_<버전>.jsonl.gz` 한 쌍만(시험 콘솔과 같은 규칙). 파일 하나 128 MB 넘으면 읽지 않음 |
| 세계 만들기 | 시험 콘솔과 같은 코드(`trial/aaa-parse.ts` · `trial/world-core.ts`) — `ext_lot_id` · 노드 키 · `vin10` 은 읽을 때 버림. 날짜와 파일 세대(generation)가 같으면 메모리의 것을 다시 씀(AAA 가 다시 올리면 새로 만듦) |
| 검색 | 규칙 해석기 → 개인정보 가리기 → 차종 범위 · 기준 → 제시 가격 → **시험 실행**(발송 계획 · outbox · 저장된 검색 없음, CRM DB 의 고객 · 문의 표를 건드리지 않음). PGlite 없이 메모리에서만 — VM 은 운영 의존성만 깔려 있음(`npm ci --omit=dev`) |
| 표시 | "시험 대역 T(문장 임베딩 아님)" — T(문장) 블록은 시험용 해시. 결과 30대(실제 문의는 10대)까지 |

**권한.** bootstrap 이 AAA 버킷에 바인딩 하나를 더합니다(다른 바인딩은 그대로).

```
member     serviceAccount:g9-crm-vm@<프로젝트>.iam.gserviceaccount.com
role       roles/storage.objectViewer
condition  title g9-crm-aaa-norm-read
           resource.name.startsWith("projects/_/buckets/<버킷>/objects/norm/")
           || api.getAttribute("storage.googleapis.com/objectListPrefix", "").startsWith("norm/")
```

앞쪽은 `norm/` 아래 객체 읽기, 뒤쪽은 목록 요청의 `prefix` 가 `norm/` 으로 시작할 때만(접두어 없는 목록은 거절). IAM 조건은 **균일한 버킷 수준 액세스** 버킷에서만 동작해서, 꺼진 버킷이면 bootstrap 이 아무것도 바꾸지 않고 멈춥니다.

**끄기.** `AAA_NORM_BUCKET` 없이 bootstrap 을 다시 실행하면 VM 은 "AAA 연결 전" 으로 돌아갑니다. 읽기 권한까지 빼려면 Cloud Shell 에서:
```bash
P=$(gcloud config get-value project)
gcloud storage buckets remove-iam-policy-binding gs://g9-g9auto-data --member serviceAccount:g9-crm-vm@$P.iam.gserviceaccount.com --role roles/storage.objectViewer --all
```
(`--all` 은 이 계정의 `objectViewer` 바인딩을 조건과 상관없이 모두 뺌 — 이 키트가 준 것 하나뿐.)

## 15. AAA 검색 MQ (X2 → X3)

키트 v0.5.0 부터 `g9-crm-sync` 가 `/srv/g9-crm/.creds/mq.env`(`CRM_AMQP_URL` · `CRM_AMQP_CA`)를 읽어 MQ 에 붙습니다. 접속 정보는 bootstrap 이 MQ VM 에서 CRM VM 으로 이미 옮겼습니다(3장).

| 항목 | 내용 |
| --- | --- |
| 켜진 것 | 문의·검색 탭의 **문의 시험**과 **저장된 검색이 없는 실제 문의의 시험 실행**이 먼저 MQ 로 갑니다(AAA 반환 값의 검색 대역 `AAA 검색 (X2 → X3)`). 저장 · 발송 계획 · 고객 메시지는 없습니다 |
| 보내는 곳 | 교환기 `aaa.search`, 라우팅 키 `search.text.<release>`(대화형 · 문의) — batch 는 `search.text.<release>.batch`. release 는 AAA 가 `vector.control` 로 알린 값, 알림 전에는 `vr-6.0.0-e1`(설정 `CRM_RELEASE_ID`) |
| 답 | 상시 서비스 `g9-crm-sync` 는 `crm.search.reply` (passive 확인 · 수동 ack). 한 번 실행하는 명령(`g9crm mq-check` · `g9crm sync`)은 자기 전용 배타 큐 `crm.search.reply.<무작위>` — 같은 큐를 둘이 읽으면 서로의 답을 가져가 시간 초과가 남(키트 0.5.2, 2026-10-12 VM 에서 확인). 계약(X3 `schema_version "2"`)에 맞지 않는 답은 `crm.search.reply.dlq` 로 버림(전용 큐는 버리기만) |
| 기다리는 시간 | 20초(`CRM_MQ_TIMEOUT_SECONDS`). AAA worker 큐가 없으면 기다리지 않고 바로 "AAA worker 없음" |
| 대신 경로 | MQ 가 답하지 못하면 그 검색은 `norm/` 시험 대역(없으면 '연결 전')으로 — 화면 메모 `MQ 검색 실패 → 대신 표시: <이유> · …`. 그 뒤 60초 동안 MQ 를 쉬고(실패가 이어지면 120 · 240 … 600초), 한 번 성공하면 다시 MQ 먼저 |
| 연결 끊김 | 기다리던 검색은 곧바로 대신 경로로, 1 · 2 · 5 · 10 · 30초 간격으로 다시 연결(브로커 재시작 시험 통과) |
| T 블록 | CRM VM 에 임베더 사이드카가 아직 없어 **시험용 해시 T** 를 보냅니다(화면 메모에 표시). AAA 의 T 유사도 점수는 참고만 — 범위 · 필터 · 9종 · 그룹 · 판정은 AAA 의 실제 값. 이 T 에는 T 기준을 걸지 않습니다(Q70, 키트 0.6.1). AAA 7.12.1 은 1차 후보를 T 로 고르므로 차종 지정(model · spec) 문의는 대부분 **0대** — AAA 지시문 v2 6번 '범위 먼저' 뒤에 풀림(`PRD.md` §3 R9). `mq-check` 의 최소 X2 는 T 없는 무작위 1대라 이 영향이 없음 |
| 상태 | `sudo g9crm status` 의 `[MQ 검색]` 줄(서비스가 10초마다 `/run/g9-crm-sync/status.json` 에 씀) · Apps Script 문의·검색 탭 위 'AAA 검색: MQ …' 줄 · 동기화 로그 끝의 `mq=connected` |

**왕복 확인** (CRM VM): `sudo g9crm mq-check` → 접속(TLS · 로그인 · 전용 응답 큐 `crm.search.reply.<무작위>`) 뒤 최소 X2(무작위 1대, 고객 없음)를 보내고:

| 출력 | 뜻 |
| --- | --- |
| `AAA worker 가 123 ms 에 답했습니다 (결과 1대 · enc-2.1.0 · release vr-6.0.0-e1)` | 끝까지 됨 (종료 코드 0) |
| `AAA worker 가 … 오류로 답했습니다 — …` | worker 는 있음, AAA 쪽 오류 코드 (0) |
| `AAA worker 없음 — AAA 탐색 worker 큐가 없습니다 — release … 의 interactive 큐(aaa.search.….interactive)가 …` | AAA 가 그 release 의 큐를 아직 만들지 않음 (1) |
| `큐로는 보냈지만 답이 없습니다 — …` | 큐는 있는데 worker 가 멈춤 (1) |
| `MQ 로그인 거부 (403) — …` · `MQ TLS 인증서 확인 실패 …` · `MQ 에 연결하지 못했습니다 …` | 접속 정보 · CA · 방화벽 · MQ VM 확인 — Cloud Shell 에서 bootstrap 을 다시 실행하면 접속 정보를 다시 옮김 (1) |

**AAA 쪽에 `aaa` 접속 정보 넘기기** — AAA 담당이 `sudo g9 cred import-mq`(AAA 키트의 새 명령, `docs/AAA_MQ_WORKER.md` §2.1)를 설치한 뒤 Cloud Shell 에서 한 줄:

```bash
gcloud compute ssh g9-mq --zone asia-northeast3-a --tunnel-through-iap --quiet --command 'sudo g9mq cred export aaa' 2>/dev/null | gcloud compute ssh g9-collector --zone asia-northeast3-a --quiet --command 'sudo g9 cred import-mq'
```

값은 화면 · 파일에 남지 않습니다(MQ VM 표준 출력 → 수집기 VM 표준 입력). 비밀번호를 바꿀 때: MQ VM 에서 `sudo g9mq cred rotate aaa` → 위 한 줄 다시.

## 16. X5 출품 조회 (AAA_VM)

CRM 이 AAA 에서 출품의 벡터 · 노드 경로 · 가격 · 목록 칸을 읽는 길입니다(검색 결과의 경매일 · 고객 선호 재정렬, 앞으로 벡터북 · 비슷한 출품 · 승인 카드). VPC 안 HTTP 이고 공유 비밀이 없습니다.

| 단계 | 내용 |
| --- | --- |
| 켜기 | Cloud Shell: `AAA_VM=g9-collector bash g9-crm-kit/cloud/bootstrap.sh` (`X5_PORT=8095` 기본, AAA VM 이 다른 영역이면 `AAA_ZONE=`) |
| bootstrap 이 하는 일 | ① AAA VM 이 있는지 확인(없으면 아무것도 바꾸지 않고 멈춤) ② 방화벽 `g9-allow-x5`(800, tcp:8095 ← 태그 `g9-crm` → 태그 `g9-aaa`) 없을 때만 만듦 ③ **AAA VM 에 네트워크 태그 `g9-aaa` 하나 추가**(재시작 없음 · 이미 있으면 그대로 — 바꾼 것과 되돌리는 명령을 화면에 보임) ④ CRM VM 에 `CRM_X5_URL=http://g9-collector.asia-northeast3-a.c.<프로젝트>.internal:8095` |
| 인증 | CRM VM 이 메타데이터 서버에서 받는 Google 서명 ID 토큰(대상 `g9-aaa-x5`, `format=full`)을 `Authorization: Bearer` 로 — AAA 가 서명 · 대상 · 만료 · `email = g9-crm-vm@<프로젝트>.iam.gserviceaccount.com` 을 확인. 토큰은 만료 5분 전까지 메모리에만 |
| 요청 · 답 | `POST /x5/lots` · `LotLookupRequest`(키 500개까지, 넘으면 CRM 이 나눔) → `LotLookupResponse`. 5초 제한, 5xx · 연결 실패는 한 번 다시, 401 은 새 토큰으로 한 번. 답은 계약 · release · 요청한 키 · 576 차원으로 검사. X5 가 실패해도 검색은 X5 없이 계속(화면 메모 `X5 실패(…) — 없이 진행`) |
| 확인 | CRM VM: `sudo g9crm x5-check` → `X5 가 N ms 에 답했습니다 — 찾음 0 · 없음 1 (시험 키 — 없음이 정상)`. 실제 키: `sudo g9crm x5-check 'kcar\|R1004\|…'` (키에 `\|` 가 있으니 작은따옴표로) |
| 끄기 | `AAA_VM` 없이 bootstrap 을 다시 실행하면 `CRM_X5_URL` 이 비어 꺼짐. 태그 · 방화벽까지 빼려면 Cloud Shell 에서 `gcloud compute instances remove-tags g9-collector --zone asia-northeast3-a --tags g9-aaa` · `gcloud compute firewall-rules delete g9-allow-x5` |
| 포트를 바꿀 때 | 이미 있는 `g9-allow-x5` 는 바꾸지 않으므로 먼저 `gcloud compute firewall-rules delete g9-allow-x5` 뒤 `X5_PORT=<새 포트>` 로 다시 실행 |

## 17. ERP 접속 포인트 (v0.8.0)

Automotive ERP 는 아직 구상 중이라(PRD Q79), 이번 판은 ERP 가 나중에 붙을 **자리만** 만듭니다. 아무것도 보내지 않습니다. 자세한 형식: `docs/ERP_INTERFACE.md`(계약 `erp-feed/0.1`).

| 무엇 | 내용 |
| --- | --- |
| 변경 피드 | 거래가 바뀔 때마다(만들기 · 단계 · 수정 · 탐색 · 제시 자동 이동) 커밋 때 한 줄(`crm_erp_outbox`) — 그 순간의 거래 모습(단계 · 상태 · 통화 · 제시가 · PI 번호 · PI 금액 · 받은 금액 · 조건 · 제시 · 서류)과 바뀐 것(단계 · 입금액 · 입금일 · 바뀐 항목 이름) |
| 빼는 것 | 고객 이름 · 번호 · 이메일(고객은 `customer_id` 만) · 메모 글(있다는 표시만) · 대화 — Q79 ④ 가 정해질 때까지 |
| 연결 키 | `erp_ref`(ERP 쪽 번호) — `sudo g9crm erp link D-0001 <ERP 번호>`. 한 ERP 번호는 거래 하나에만. 거래 기록에 '수정'으로 남음 |
| 읽기 · 확인 | `sudo g9crm erp feed [--after N] [--limit N]` (JSON 한 줄씩, 확인 전 것) → ERP 가 받은 만큼 `sudo g9crm erp ack --upto N`. 같은 줄이 두 번 올 수 있으니 받는 쪽은 `id` 로 걸러야 함 |
| 상태 | `sudo g9crm erp status` — 확인 전 · 확인함 · ERP 참조가 있는 거래 수(`sudo g9crm status` 의 `[ERP 접속 포인트]`) |

ERP → CRM 방향(PI 번호 · 입금 확인을 ERP 에서 받아 오기)은 아직 없습니다. 생기더라도 거래 단계는 담당자가 확정합니다(Q73) — ERP 값은 G9 어시스트의 '제안'으로만 들어옵니다.

## 18. Telegram 수신 (v0.9.0)

회사 Telegram 계정(Meta 에 등록한 것과 같은 회사 번호)에 CRM 봇을 **Telegram Business 챗봇**으로 연결하면, 그 계정의 1:1 대화 — 고객 메시지 · 직원이 휴대폰 Telegram 앱이나 Telegram Web 에서 보낸 답장 · 수정 · 삭제 — 가 웹훅으로 CRM 에 옵니다. WhatsApp 공존과 같은 구조이고(`docs/TELEGRAM_CHANNEL_REVIEW.md` 10.1), 직원은 지금처럼 Telegram 에서 답합니다. **봇은 받기만 합니다** — 봇이 보내는 코드가 없습니다. CRM 에서 보내기는 v0.10.0 부터 회사 계정 세션이 맡습니다(19장 — `TG_SEND_ENABLED`). 근거: `PRD.md` §3 D24 · D25.

| | WhatsApp (10장) | Telegram (이 장) |
| --- | --- | --- |
| 공개 주소 | `<중계 주소>/webhooks/whatsapp` | `<중계 주소>/webhooks/telegram` — 같은 Cloud Run 중계 · 같은 VM caddy :8791 |
| 확인 | 서명 `X-Hub-Signature-256`(앱 시크릿) | 비밀 헤더 `X-Telegram-Bot-Api-Secret-Token`(VM 이 만든 값) |
| 수신기 · 작업 | `g9-crm-wa-webhook`(8790) · `g9-crm-wa-worker` | `g9-crm-tg-webhook`(8793) · `g9-crm-tg-worker` |
| 시작 조건 | 비즈니스 인증 · 앱 검수 → `wa connect` | 봇 Business Mode · 회사 계정에 챗봇 연결 · `sudo g9crm tg allow <사용자 ID>` |
| 이력 | 최대 180일 한 번(`wa sync`) | 없음 — 연결한 뒤의 대화만 |
| 고객 식별 | 전화번호(wa_id) | Telegram 사용자 ID(`CTG-…` 고객, 번호 없음) |

### 순서 (한 번만)

| # | 할 일 | 어디서 | 확인 |
| --- | --- | --- | --- |
| 1 | 0.9.0 키트로 bootstrap — 지금 웹훅 설정 그대로(Cloud Run 중계, 9장 'v0.8.x → v0.9.0') | Cloud Shell(또는 PC 의 `g9crm-install.ps1`) | 끝에 `Telegram 웹훅: https://g9-crm-wa-relay-….run.app/webhooks/telegram (같은 중계 — 재배포 없음)` 과 Telegram 순서 ①~⑤(② 끝의 `— 토큰 · 비밀 값 있음` 은 파일이 있다는 뜻일 뿐 — 등록 여부는 `sudo g9crm status` 의 `[Telegram 연결]`), `공개 주소가 바뀌면 설치가 웹훅을 다시 등록합니다 — …` |
| 2 | 봇 고르기: "g9yangs" 가 경매 분석(g9-collector)의 알림 봇 — 휴대폰에 "[G9 클라우드] …" 알림이 오는 대화방의 봇, `sudo g9 cred set telegram` 에 넣은 봇 — 이면 **쓰지 않고** 다른 프로그램이 쓰지 않는 봇을 씀(없으면 @BotFather `/newbot` — 사용자명은 `…bot` 으로 끝남). "g9yangs" 가 다른 프로그램이 쓰지 않는 봇이면 그대로. 그다음 @BotFather › `/mybots` › 봇 › Bot Settings › **Business Mode 켜기** | 휴대폰 Telegram | @BotFather 의 봇 정보(표시 이름과 @사용자명은 다름) |
| 3 | `sudo g9crm cred set telegram` — 봇 토큰 붙여넣기(화면에 안 보임) → **저장하기 전에** 그 토큰의 봇이 나옴: `봇 @<사용자명> (표시 이름 …) · Business Mode 켜짐\|꺼짐 · 웹훅: 없음\|이 CRM 주소\|다른 주소(<호스트>)` — 2번의 봇인지 확인(웹훅이 '없음' 이면 `웹훅이 없는 봇입니다 — getUpdates 로 이 봇을 쓰는 프로그램(…)이 있으면 …` 경고: 경매 분석 알림 봇이면 그만둠) → `이 봇(@…)을 CRM Telegram 수신에 씁니까? 경매 분석 알림 봇이면 안 됩니다 (yes 입력)` 에 `yes` → VM 이 웹훅 비밀 값을 만들고 서비스 2개를 켠 뒤 바로 웹훅 등록. 토큰이 맞지 않으면(`토큰이 맞지 않습니다 …`) · `yes` 가 아니면 아무것도 저장하지 않음 | CRM VM | `웹훅 https://…/webhooks/telegram — 등록됨(주소 일치)` · `다음: … → sudo g9crm tg status → sudo g9crm tg allow <사용자 ID>` |
| 4 | 회사 Telegram 계정 앱 › 설정 › Telegram Business › 챗봇 → `@봇 사용자명` → 대화 범위 고르기(개인 대화는 빼 둠) → **권한은 모두 끄기**(받기만 — CRM 의 발송은 봇이 아니라 회사 계정 세션이 함, 19장) | 회사 휴대폰 | 챗봇 연결됨 |
| 5 | `sudo g9crm tg status` → `[Telegram 회사 계정]` 의 '허용 대기' 가 회사 계정인지(@사용자명 · 이름 · 사용자 ID) 확인 → 그 줄에 적힌 `sudo g9crm tg allow <사용자 ID>`(모르는 계정은 `sudo g9crm tg deny <사용자 ID>`) | CRM VM | `허용했습니다: @… (…) · 사용자 ID … — 보류했던 업데이트 N건을 작업(tg-worker)이 곧 처리합니다` |
| 6 | 다른 Telegram 계정에서 회사 계정으로 시험 메시지 | 휴대폰 | CRM 화면 대화 탭에 Telegram 표시 · `sudo g9crm status` 의 `[Telegram 연결] … 회사 계정 허용 1` |
| 7 | `sudo g9crm privacy` 다시(회사 이름 · 연락 이메일) | CRM VM | `/privacy` 에 '3. 받는 Telegram 정보'(고친 메시지는 이전 판 최근 10개까지 · 지운 메시지도 삭제 표시와 함께 보관)와 '6. 함께 처리하는 곳' 의 AI 서비스 문장(고객 이름과 알아볼 수 있는 연락처는 가린 뒤 보냄 — 알아보지 못한 연락처는 그대로 갈 수 있음). 같은 주소를 봇 소개 · 명함에 써도 됨 |

- 연결(4번)은 웹훅을 건(3번) **뒤에** 합니다 — Telegram 은 전달하지 못한 업데이트를 24시간만 보관합니다.
- `cred set telegram` 이 웹훅을 바로 등록하지 못했으면(공개 주소 없음 · caddy 꺼짐 — 까닭이 화면에 나옴) 고친 뒤 `sudo g9crm tg webhook`. 새 비밀 값은 등록해야 맞습니다 — 그 전에 Telegram 이 보내는 것은 수신기가 거절합니다.
- 봇에 다른 웹훅이 이미 걸려 있으면 `tg webhook` 이 멈춥니다(`이 봇에는 이미 다른 웹훅(<호스트>)이 걸려 있습니다 …`). 다른 프로그램의 봇이 아닌지 확인한 뒤에만 `sudo g9crm tg webhook --force`.
- 경매 분석 알림 봇에 잘못 걸었으면 바로 `sudo g9crm tg webhook off`(그쪽 getUpdates 가 다시 됨) → 맞는 봇의 토큰으로 `sudo g9crm cred set telegram` 다시.
- `!! Business Mode 가 꺼져 있습니다 …` 가 나오면 2번의 Business Mode 를 켜세요(웹훅은 그대로 등록합니다).
- ID 없이 `sudo g9crm tg allow` 만 치면 아무것도 허용하지 않습니다(기다리는 계정이 하나여도) — 허용 대기 계정마다 `@사용자명 (이름) · 사용자 ID … · 연결 N(켜짐 N) — 허용: sudo g9crm tg allow <ID> · 모르는 계정이면 거부: sudo g9crm tg deny <ID>` 줄을 보이고 끝납니다. 공개 봇은 누구나 자기 계정에 연결할 수 있어, 회사 계정을 보고 고르게 한 것입니다.
- 공개 주소가 바뀌면(도메인 ↔ Cloud Run 중계 · 중계를 새로 만듦) 설치가 웹훅을 새 주소로 다시 등록합니다 — 이 CRM 의 전 주소에 걸린 웹훅만 바꾸고, 못 하면 `!! Telegram 웹훅을 새 주소로 다시 등록하지 못했습니다 — …` 줄과 함께 성공할 때까지 다음 설치마다 다시 시도합니다(3장 '다시 실행'). 바로 하려면 `sudo g9crm tg webhook`.

### 서비스 · 파일

| 무엇 | 언제 켜짐 | 쓰는 값 |
| --- | --- | --- |
| `g9-crm-tg-webhook` (127.0.0.1:8793) | `cred set telegram` 뒤(`tg-hook.env` · `tg-ingest-db.env` 가 있을 때) | `tg-hook.env`(웹훅 비밀 값) · **DB 계정 `crm_tg_ingest`**(수신함 `crm_tg_inbox` 에 넣기만 — `tg-ingest-db.env`). 자기 uid(`DynamicUser`), 봇 토큰 · `db.env` 없음 |
| `g9-crm-tg-worker` | `cred set telegram` 뒤(`tg-token.env` 가 있을 때) — 5초마다 | `tg-token.env`(봇 토큰) · `db.env` · `anthropic.env`(있으면 — 문의 해석) · `crm.env` 의 `CRM_BUCKET`(첨부). 상태 파일 `/run/g9-crm-tg-worker/status.json`(토큰 · 고객 정보 없음 — `status` 가 읽음) |
| `cred set telegram` 의 봇 확인(`crm tg-botinfo`) | 토큰을 입력한 뒤, 저장하기 전 | 입력한 토큰(그 한 번의 실행 환경으로만) · `crm.env` — DB 없음 |
| `tg webhook` · `tg webhook off` · `tg status` | 실행할 때 | `tg-token.env`(+ `tg webhook` 은 `tg-hook.env` · 공개 주소, `tg status` 는 `db.env`) |
| `tg allow <사용자 ID>` · `tg deny <사용자 ID>` · `tg media-retry` | 실행할 때 | `db.env` 만(Telegram 에 묻지 않음) |
| `/srv/g9-crm/.tg-webhook-prev` | 공개 주소가 바뀌었는데 웹훅을 아직 새 주소로 옮기지 못했을 때(root 0600) | 전 공개 주소 — 설치가 다시 등록에 성공하거나 `tg webhook`(성공) · `tg webhook off` 를 하면 지워짐 |
| caddy | 웹훅을 켜면(WhatsApp 과 함께) | `/webhooks/telegram` → 127.0.0.1:8793, 본문 1 MiB 까지 |
| 버킷 `media/telegram/<연>/<월>/` | 첨부가 오면 | 20MB 이하 첨부(고객 · 직원) — 한 번만 씀 · 비공개 |
| DB 표(`010_telegram`) | 설치 때 | `crm_tg_inbox` · `crm_tg_connections` · `crm_tg_owners` · `crm_tg_contacts` · `crm_tg_media` · `crm_tg_deleted` |

### 상태 보기

`sudo g9crm status` 의 Telegram 두 단락(7장의 예시). `[Telegram 연결]` 은 작업의 상태 파일로 만듭니다 — 봇은 1시간마다, 웹훅은 5분마다 작업이 Telegram 에 물어 둔 값이고, 파일이 10분 넘게 안 바뀌면 '오래됨' 으로 나옵니다.

| 보이는 것 | 뜻 · 할 일 |
| --- | --- |
| `[Telegram 웹훅] … · <주소>/webhooks/telegram` + `수신기 켬(…)` | 공개 주소와 수신기. `수신기 꺼짐 — sudo g9crm cred set telegram …` 은 등록 전, `… 웹훅 DB 계정(tg-ingest-db.env)이 없음 …` 은 0.9.0 설치가 덜 됨(bootstrap 다시) |
| `웹훅 정상(대기 N)` | Telegram 에 이 CRM 의 주소가 걸려 있음. 대기 = Telegram 이 아직 전달하지 못한 업데이트(24시간 보관) — 늘기만 하면 `sudo g9crm log tg-webhook` · `log caddy` |
| `웹훅 등록됨(대기 N)` + `!! 웹훅 오류(<시각>): …` | Telegram 의 마지막 전달 오류(그 뒤로 업데이트가 오지 않았을 때만 보임) — `sudo g9crm tg status` 로 자세히, 고친 뒤 `sudo g9crm tg webhook` |
| `웹훅 없음(등록 전 — sudo g9crm tg webhook)` · `웹훅이 다른 주소(…)` | 등록 전, 또는 같은 봇에 다른 주소가 걸림(다른 프로그램?) — `sudo g9crm tg status` |
| `봇 확인 전` · `웹훅 확인 전` | 작업이 아직 Telegram 에 묻지 못함(막 켜짐 — 실패가 이어지면 아래 `!!` 줄) |
| `회사 계정 허용 A · 대기 P` | 허용한 회사 계정 · 허용 결정을 기다리는 계정(연결이 켜진 것 — 누구인지는 `sudo g9crm tg status`) |
| `보류 H` | 아직 허용하지 않은 계정에서 온 업데이트(또는 Telegram 이 모른다고 답한 연결의 것) — 허용하면 처리, 7일 뒤 지움. 허용한 계정의 것은 연결이 꺼져 있어도 보류하지 않음 |
| `첨부 대기 M` · `첨부 받기 실패 F · 20MB 넘음 T — 다시 받기: sudo g9crm tg media-retry` | 받을 첨부(일시 장애로 다시 받을 차례를 기다리는 것 포함) · 받지 못한 것(파일 자체 오류 5번, 또는 일시 장애가 7일 넘게 이어짐 — 원인이 풀렸으면 `sudo g9crm tg media-retry`) · 20MB 넘어 받지 못한 것(원본은 Telegram 에서) |
| `!! 허용 대기 중인 Telegram 계정 N — sudo g9crm tg status 로 누구인지 확인 → sudo g9crm tg allow <사용자 ID> (모르는 계정은 tg deny <사용자 ID>)` | 회사 계정이면 그 사용자 ID 로 허용, 모르는 계정이면 `sudo g9crm tg deny <사용자 ID>` |
| `!! 봇 권한이 넓습니다 — 휴대폰 앱에서 권한을 끄세요` | 연결할 때 받기에 필요 없는 권한(삭제 · 프로필 · 선물 · 스타 …)을 줌 — 회사 계정 앱 › 설정 › Telegram Business › 챗봇 |
| `!! Business Mode 꺼짐 — @BotFather › Bot Settings › Business Mode` | 봇에서 켜야 회사 계정에 연결됨 |
| `!! 봇 토큰이 거절됩니다(AUTH) — …` | 토큰이 바뀌었거나 무효(`/revoke`) — 새 토큰으로 `sudo g9crm cred set telegram` |
| `!! Bot API 확인 실패(<종류>)` · `!! 처리하지 못한 업데이트 N` | `sudo g9crm log tg-worker`(오류 종류만 남음 — 본문 · 이름 없음). Bot API 일시 장애 동안 연결을 묻지 못한 업데이트는 '처리 못 함'이 아니라 미뤄 두었다가 다시 함(로그 `deferred … retry_in=…s`) — 7일 넘게 이어질 때만 '처리 못 함' |
| `[Telegram 연결] 작업 꺼짐` · `상태 파일 없음` · `상태 파일이 오래됨(…)` | `cred set telegram` 전 · 작업이 꺼졌거나 시작 중 · 작업이 멈춤 — `sudo g9crm log tg-worker` · `sudo g9crm restart` |

`sudo g9crm tg status` 는 더 자세히 보여 줍니다: `[Telegram 회사 계정]`(계정마다 @사용자명 · 이름 · 사용자 ID · 허용 / 허용 대기 / 거부 · 연결 켜짐 / 꺼짐 · 권한 — 허용 대기 계정은 줄 끝에 `허용: sudo g9crm tg allow <ID> · 거부: sudo g9crm tg deny <ID>`) · `[Telegram 수신함]`(대기 — Bot API 일시 장애로 미룬 것 포함 · 보류 · 처리 못 함 · 처리 · 마지막 수신) · `[Telegram 첨부]`(받을 것 · 저장 · 20MB 넘음 · 실패 · 건너뜀 — 실패가 있으면 `실패한 첨부 다시 받기: sudo g9crm tg media-retry`) · `[Telegram 확인]`(봇 · Business Mode · 웹훅 주소 · 아직 전달 안 된 업데이트 · 동시 연결 · 마지막 전달 오류). 이름 · 사용자 ID 가 나오는 것은 연결한 **회사 계정**뿐입니다(고객 것은 나오지 않음).

### 끄기

- 웹훅만: `sudo g9crm tg webhook off`(deleteWebhook — 아직 전달 안 된 업데이트는 Telegram 이 24시간 보관). 다시 켜기 `sudo g9crm tg webhook`.
- 회사 계정 쪽: 회사 Telegram 계정 앱 › 설정 › Telegram Business › 챗봇 → 연결 끊기(그 뒤로는 아무것도 오지 않음).
- 서비스까지: `sudo g9crm tg webhook off` → `sudo rm /srv/g9-crm/.creds/tg-token.env /srv/g9-crm/.creds/tg-hook.env` → `sudo systemctl disable --now g9-crm-tg-webhook g9-crm-tg-worker`(파일이 없으면 bootstrap 을 다시 해도 꺼진 채). 이미 기록한 대화 · 첨부는 그대로 남습니다.
- 봇을 더 쓰지 않으면 @BotFather 의 `/revoke`(토큰 무효).
- `WEBHOOK_MODE=off`(WhatsApp · Telegram 함께 끔) 전에는 먼저 `sudo g9crm tg webhook off`.

### 알아 둘 것

| 항목 | 내용 |
| --- | --- |
| 또 하나의 24시간 | Telegram 은 전달하지 못한 웹훅 업데이트를 **24시간만** 보관합니다. VM · 중계가 하루 넘게 멈추면 그 사이 메시지는 CRM 에 오지 않습니다(Telegram 앱에는 남음) — `[Telegram 연결]` 의 웹훅 대기 · `!! 웹훅 오류` 로 확인. 보낸 지 25시간 넘어 도착한 것은 기록만(문의 초안 없음, 수신 거부는 기록) |
| 20MB | 첨부는 20MB 까지만 받습니다(클라우드 Bot API 한도) — 넘으면 '20MB 넘음'으로만 남고 원본은 직원이 Telegram 에서 저장 |
| 첨부 받기 · 다시 받기 | 일시 장애(Bot API 나 버킷이 닿지 않음 · 과부하 · 요청 제한 · 자격 거절, Telegram 의 `… file is temporarily unavailable`(400), 전송이 끊김)는 횟수를 세지 않고 다시 받습니다(간격은 1시간까지 늘고 Telegram 이 기다리라고 한 시간을 지킴) — 7일이 지나도 안 되면 '실패'. 파일 자체 오류는 5번이면 '실패'. 실패한 것은 원인이 풀린 뒤 `sudo g9crm tg media-retry`(파일 ID 는 그대로 유효). 저장 형식은 허용 목록의 것만 그대로(새 Office 문서는 `.docx` · `.xlsx` · `.pptx` 세 가지만), 그 밖은 `application/octet-stream`(6장 버킷 파일) |
| 이력 · 범위 | 연결 **전** 대화는 받을 수 없습니다(WhatsApp 의 180일 동기화 같은 것이 없음). 그룹 · 채널 · 비밀 대화 · 회사 계정의 '저장한 메시지'는 기록하지 않음 |
| 허용 목록 | 공개 봇은 누구나 자기 Business 계정에 연결할 수 있어, `sudo g9crm tg allow <사용자 ID>` 로 허용한 회사 계정의 대화만 기록합니다(ID 없이는 허용 대기 목록만). 아직 허용하지 않은 계정에서 온 것만 **보류** → 허용하면 처리, 7일 뒤 지움. 허용한 계정의 메시지 · 수정 · 삭제는 저장된 연결 상태(켜짐 · 꺼짐)와 상관없이 바로 처리 — 보류하지 않음. 처음 보는 연결을 Telegram 에 묻다 일시 장애(연결 안 됨 · 과부하 · 요청 제한 · 토큰 거절)가 나면 그 업데이트는 버리지 않고 미뤘다가 다시(7일까지 — 그 뒤 '처리 못 함'). `tg deny` 한 계정은 보류분을 지우고 앞으로 오는 것도 본문 없이 끝냄(그 전에 기록한 대화는 그대로) — 나중에 허용해도 거부 동안의 대화는 없음 |
| 수정 · 삭제 | 수정은 새 글로 바꾸고 이전 판을 10개까지 둠('수정됨' — 관리 화면에서 이전 판 보기). 삭제는 기록을 남기고 '삭제됨'으로 표시(Q87 기본값 — 누가 지웠는지는 Telegram 이 알려 주지 않음), 문의 초안이었으면 닫음. 삭제가 그 메시지보다 먼저 처리돼도(미룬 업데이트는 저마다 따로 다시 시도됨) 그 메시지는 처음부터 '삭제됨'으로 기록되고 문의가 되지 않음(그래서 찾지 못한 메시지의 삭제는 표시로 8일 남겨 둠) |
| 회사 쪽 답장 | 직원이 휴대폰 앱 · Telegram Web 에서 보낸 답장('Telegram (직원)'), 회사 계정이 자동으로 보낸 부재 · 인사 · 예약 메시지('Telegram (자동 · 예약)' — 관리 화면 '자동 · 예약 메시지'), 봇이 보낸 것('Telegram (봇)')도 회사 쪽 답장(echo)으로 남고 첨부도 저장 — 분류 · 문의 · 마지막 수신 시각에는 쓰지 않음. 한 계정을 여럿이 쓰면 직원별 구분은 없음 |
| 고객의 자동 응답 | 고객이 Telegram Business 계정을 쓰면 그 계정이 자동으로 보낸 메시지(부재 · 인사 · 예약)도 옴 → '자동 응답' 표시. 분류는 하지만 완료로 저장(미처리에 세지 않음) · 문의 · G9 어시스트 제안이 되지 않음 · 고객 언어 판별에 쓰지 않음 |
| 고객 | Telegram 사용자 ID 로 찾고 처음이면 `CTG-…` 고객을 만듦(이름은 Telegram 프로필 이름, 언어는 앱 언어 설정(ko · ru · ar) 또는 첫 글). 전화번호는 고객이 자기 연락처를 공유할 때만 — 같은 번호의 다른 고객(WhatsApp 등)이 있으면 **병합 후보**로만(자동으로 합치지 않음). @사용자 이름은 화면에 보이지 않고 메시지 속 이름 가리기에만 씀(바뀔 수 있어 고객을 찾는 데 쓰지 않음) |
| 수신 거부 · 명령 | Telegram 에서 `/stop` · `STOP` · `стоп` 등 → 채널 `telegram` 의 수신 동의 철회로 기록. `/start` 같은 봇 명령은 분류만 하고 문의가 되지 않음 |
| 문의 | WhatsApp 과 같은 묶음 규칙(90초, 최대 10분)으로 채널마다 따로 — 출처 `telegram`, 한 고객이 두 채널로 쓰면 문의도 따로. Claude 해석기를 쓰면(`use_llm`) 고객의 알려진 이름(Telegram 이름 · @사용자 이름 포함)을 가린 사본만 보냄 — 이름 가운데 차량 제조사 · 차종 낱말은 그대로(8장 '가린 사본만 밖으로') |
| Telegram Business 구독 | 사용자 답 7 의 연간 구독은 회사 계정의 챗봇 연결 메뉴(설정 › Telegram Business)를 쓰는 데 도움이 됩니다(Bot API 10.0 부터 챗봇 연결 자체는 Premium 이 필요 없다는 안내 — 공식 원문은 확인하지 못함, 연결 화면에서 확인). 회사 계정의 인사 · 부재 · 예약 메시지는 Telegram 이 보내고 CRM 에는 회사 쪽 답장 'Telegram (자동 · 예약)'으로 남음 |
| 기본값 | 웹훅 원본(`crm_tg_inbox`) 30일 뒤 지움 · 보류 7일 · 일시 장애로 미룬 업데이트 · 첨부 7일 · 메시지보다 먼저 온 삭제 표시 8일 · 첨부 받기 켬. 메시지 로그 · 고객 기록 · 첨부는 지우지 않음 |
| Telegram 에 닿지 못할 때 | `… 닿지 못했습니다(getMe · TypeError · ETIMEDOUT/ENETUNREACH)` 처럼 원인 코드가 나옵니다(0.9.1 — 주소 · 토큰은 안 보임). 0.9.0 에서 코드 없이 `getMe · TypeError` 로 멈추던 것은 Node.js 의 주소당 250ms 대기 때문이었고 0.9.1 에서 고침(위 v0.9.1 절). 토큰 명령은 응답 없는 호출을 1.5초 · 3초 뒤 두 번 더 하고, 그래도 안 되면 `… · 3번 시도`. 확인: VM 에서 `curl -sI https://api.telegram.org` — 첫 줄에 302 면 닿음 |
| 발송 | 봇은 보내지 않습니다. v0.10.0 부터 승인한 초안은 회사 계정 세션(`g9-crm-tg-user`)이 보냄 — `sudo g9crm tg send on` 일 때만, 24시간 제한 없음(19장). 0.9.2 로 계획했던 봇 발송(24시간 안 · 챗봇 '답장' 권한)은 만들지 않았습니다. CRM 이 보낸 메시지는 챗봇으로 되돌아와 회사 쪽 답장으로 기록되고, 화면은 그것을 'CRM' 이 보낸 것으로 보임(같은 메시지 ID) |

## 19. ERP 원장 · 회사 Telegram 계정 (v0.10.0)

ERP(재고 관리 대장)의 **일 마감 원장**에서 바이어 · 계약 · 대차만 읽어 CRM 에 읽기 전용으로 두고, **회사 Telegram 계정의 세션**(MTProto — VM 이 그 계정에 기기 하나 'G9 CRM (VM)' 로 로그인)으로 연락처를 바이어와 맞추고 담당자가 승인한 메시지를 회사 계정으로 보냅니다. 화면은 대화 탭 [대화 \| 바이어] · 바이어 칸(4장). 근거: `PRD.md` §3 D25, `docs/BUYER_LINK_REVIEW.md` 1.1.

```
ERP(브라우저 앱) ─ 일 마감 → Google Drive 폴더(회사 Workspace) 재고관리대장_원장_마감_YYYYMMDD.json
   └─(폴더를 g9-crm-drive@<프로젝트> 에 '뷰어'로 공유)
g9-crm-sync(30분마다 · 화면의 [지금 불러오기]): 메타데이터 토큰 → IAM Credentials(g9-crm-drive 의 15분 읽기 토큰)
   → Drive 목록(이름의 날짜가 가장 늦은 것 — 내일보다 늦은 이름은 건너뜀) → 바뀌었으면 내려받기(메모리, 64MB 까지)
   → 바이어 · 계약 · 대차만 crm_erp_* 에(한 번에 바꿈 — 실패하면 이전 것 그대로) → 바이어 연결 다시 → state/buyers.json → 화면
g9-crm-tg-user(자기 uid · 5초마다 · 연락처는 6시간마다): 회사 Telegram 계정 세션
   → 연락처 중 바이어 · 고객과 맞은 것과 이름 후보만 crm_tg_account_contacts → 바이어 연결 다시
   → (tg send on 일 때) 승인한 Telegram 발송 → 회사 계정 이름으로 보냄 → 보냄 · 보내지 못함 → 화면
받기는 그대로: Business 챗봇 → g9-crm-tg-webhook → g9-crm-tg-worker (21장) — CRM 이 보낸 메시지가 되돌아오면 CRM 이 보낸 것으로 표시
```

### 순서 (한 번만)

| # | 할 일 | 어디서 | 확인 |
| --- | --- | --- | --- |
| 1 | 0.10.0 키트로 bootstrap(9장 'v0.9.x → v0.10.0') | Cloud Shell(또는 PC 의 `g9crm-install.ps1`) | 끝에 `ERP 원장 폴더 공유 대상(뷰어): g9-crm-drive@<프로젝트>.iam.gserviceaccount.com` |
| 2 | ERP 마감 원장 폴더 › 공유 › 1번의 주소를 **뷰어**로 추가(알림 보내기는 꺼도 됨) | Google Drive(웹, 회사 Workspace 계정) | 공유가 막히면 회사 Workspace 의 외부 공유 제한 — Workspace 관리자에게 이 주소와의 공유를 허용해 달라고 함(이 GCP 프로젝트는 gmail 계정 소유) |
| 3 | `sudo g9crm erp drive <폴더 주소>` — drive.google.com 에서 그 폴더를 열었을 때의 주소(`https://drive.google.com/drive/folders/<ID>`) 또는 ID. PC 의 `G:\…` 경로는 VM 이 볼 수 없음 | CRM VM | `폴더: <이름>` · `최신 마감 원장: 재고관리대장_원장_마감_YYYYMMDD.json (크기 · 수정 시각)` → `이 폴더(…)를 ERP 마감 원장 폴더로 씁니까? 30분마다 … (yes 입력)` 에 `yes` → `첫 불러오기는 1분 안에 돕니다`. 공유가 안 됐으면 공유할 주소와 함께 멈춤(바꾼 것 없음) |
| 4 | 첫 불러오기 확인 — 바로 하려면 `sudo g9crm erp import` | CRM VM · 화면 | `ERP 원장 불러옴: <파일> · 바이어 n · 계약 n` · `sudo g9crm status` 의 `[ERP 원장]` · 화면 대화 탭 [바이어]. **ERP 화면의 바이어 · 계약 수, 그리고 한 바이어의 미수금이 CRM 과 같은지** 한 번 비교(PRD Q97) |
| 5 | https://my.telegram.org 에 **회사 Telegram 계정 번호로** 로그인 › API development tools → 앱 하나 만들기(이름은 아무거나) → api_id(숫자) · api_hash(32자) | PC 브라우저 | 다른 사람(직원 개인) 계정으로 만든 값은 쓰지 않음 |
| 6 | `sudo g9crm cred set tg-user` — 안내를 읽고 → api_id → api_hash(안 보임) → 회사 계정 번호(+82 …) → 로그인 코드(보통 회사 계정이 로그인된 Telegram 앱으로, 아니면 SMS · 전화 · 이메일 — 화면 안내대로) → 2단계 비밀번호(쓰면, 안 보임) | CRM VM · 회사 휴대폰 | `계정: <이름> @<사용자명> · 사용자 ID …1234` → `이 계정(…)이 회사 Telegram 계정입니까? 직원 개인 계정이면 안 됩니다 (yes 입력)` 에 `yes` → `저장했습니다(tg-user.env — 값은 표시하지 않음). g9-crm-tg-user 켬`. 휴대폰 Telegram › 설정 › 기기에 'G9 CRM (VM)' 이 보임(새 기기 로그인 알림도 옴 — 정상) |
| 7 | `sudo g9crm tg user` → 연락처 맞춤 결과 · 화면 [바이어] 위 'Telegram 연락처 확인 n건'(이름이 비슷한 연락처 — [연결] · [아님]) | CRM VM · 화면 | `연락처 저장 n (전화 · 사용자 이름 · 고객 · 이름 후보 · 직접 연결 · 아님)` |
| 8 | 보낼 준비가 되면 `sudo g9crm tg send on` | CRM VM | `Telegram 발송을 켰습니다 …` — 그 뒤 화면에서 승인한 Telegram 메시지(고객 대화의 [승인 요청] · 바이어 칸의 보내기)가 회사 계정으로 나감 |
| 9 | `sudo g9crm privacy` 다시(회사 이름 · 연락 이메일) | CRM VM | `/privacy` 의 Telegram 절에 '회사 계정의 연락처를 읽어 바이어와 맞은 것만 보관 · 담당자가 승인한 메시지를 회사 계정으로 보냄(자동 발송 없음)' |

### 서비스 · 파일

| 무엇 | 언제 켜짐 | 쓰는 값 |
| --- | --- | --- |
| `g9-crm-sync` 의 ERP 읽기 | `/etc/g9-crm/erp.env` 가 있을 때 — 시작할 때 · 30분마다(`ERP_DRIVE_INTERVAL_MIN`, 5~1440) · 화면의 [지금 불러오기] | VM 서비스 계정의 메타데이터 토큰 → `g9-crm-drive` 의 15분짜리 `drive.readonly` 토큰(메모리에만). 원장 파일은 메모리에서 뽑고 버림 |
| `g9-crm-tg-user` | `cred set tg-user` 의 `yes` 뒤(세션 파일이 있을 때만 — 설치도 그 규칙) | `.creds/tg-user.env`(세션) · `db.env` · `tg-send.env`. 자기 uid(`DynamicUser`), 멈출 때 진행 중인 발송이 끝날 때까지 최대 120초 기다림. 한 데이터베이스에 하나만(둘째는 바로 끝남) |
| 로그인 · 계정 확인 · 로그아웃 | `cred set tg-user` · `cred clear tg-user` 안에서만 | 전용 계정 `g9crm-tg`(DB 없음 · 디스크에 쓰지 않음)로 실행 — 다른 서비스(계정 `g9crm`)가 그 환경을 읽지 못함 |
| `/etc/g9-crm/erp.env` | `erp drive` | `ERP_DRIVE_FOLDER`(비밀 아님 0644). 손으로 넣은 `ERP_DRIVE_INTERVAL_MIN`(5~1440) · `ERP_DRIVE_SA` 는 맞는 값일 때만 남김. 설치가 그대로 둠 |
| `/etc/g9-crm/tg-send.env` | `tg send on\|off` | `TG_SEND_ENABLED`(crm.env 보다 우선) — 손으로 `TG_SEND_MIN_GAP_SECONDS`(3) · `TG_SEND_DAILY_MAX`(100) · `TG_SEND_MAX_AGE_HOURS`(72)도 둘 수 있음. 설치가 그대로 둠 |
| `/srv/g9-crm/.creds/tg-user.env` | `cred set tg-user` 의 `yes` | `TG_USER_API_ID` · `TG_USER_API_HASH` · `TG_USER_SESSION`(root 0600) |
| DB 표(`011_buyers`) | 설치 때 | `crm_erp_imports`(불러오기 기록 — 파일 이름 · 마감 날짜 · 건수 · 경고 · 오류만) · `crm_erp_buyers` · `crm_erp_contracts` · `crm_buyer_links` · `crm_tg_account_contacts` · `crm_tg_account_status`, `crm_dispatches` 의 발송 칸 |
| 버킷 `state/buyers.json` | 바뀔 때 | 화면의 바이어 목록 · 칸(바이어 2,000 · 계약 20,000 까지 — 넘으면 최근 것만, 연결된 바이어는 늘 포함) |

### 상태 보기

`sudo g9crm status` 의 두 단락:

```
[ERP 원장] Google Drive 폴더 <ID> · 자동 읽기 (공유 대상 · 끄기: sudo g9crm erp drive)
  <거울의 바이어 · 계약 건수와 마감 날짜 · 마지막 불러오기(파일 · 시각 · 실패면 그 까닭) — 3줄까지>
[Telegram 계정(MTProto)] 세션 있음 · 발송 켜짐|꺼짐 (sudo g9crm tg send · tg user)
  연결됨 · <이름> @<사용자명> · …1234 · 연락처 저장 n (전화 n · 사용자 이름 n · 고객 n · 이름 후보 n · 직접 연결 n · 아님 n) · 동기화 <시각>
  발송 켜짐 · 오늘 보냄 n · 보낼 차례 n · 실패(24시간) n      (꺼져 있으면: 발송 꺼짐(sudo g9crm tg send on) · 보낼 차례 n)
```

| 보이는 것 | 뜻 · 할 일 |
| --- | --- |
| `[ERP 원장] 자동 읽기 꺼짐 — …` | 폴더 지정 전 — 2 · 3번 |
| 불러오기 실패 — `… 공유 …` · `폴더를 …` | 폴더를 `g9-crm-drive@…` 에 뷰어로 공유했는지(2번) → `sudo g9crm erp drive <폴더 주소>` 다시 |
| `… 토큰을 만들 권한이 없습니다 — Cloud Shell 에서 bootstrap 을 다시 실행하세요` | `g9-crm-vm` 의 토큰 생성자 권한이 없음 — bootstrap 다시 |
| `바뀐 것 없음` | 같은 파일 · 같은 내용 — 정상(ERP 에서 그날 마감 원장이 폴더에 올라갔는지) |
| `바이어 수가 n → m 으로 줄었습니다 — …` | 원장이 잘린 것 같아 들이지 않음(이전 것 그대로). 파일을 확인한 뒤 들이려면 `sudo g9crm erp import --force` |
| 경고 `날짜를 읽지 못한 계약 n건` · `옛 코드(별칭)로 적힌 계약 n건` · `전표 입금 합계가 받은 금액보다 큰 계약 n건` · `날짜가 미래인 파일 n개 무시` | 들이기는 했음. 건수만(이름 · 금액 없음) — ERP 쪽 자료를 확인할 때 참고 |
| `[Telegram 계정(MTProto)] 세션 없음 — …` | 6번 전 |
| `연결 안 됨` · `오류: … 다시 로그인` | 세션이 끝남(휴대폰에서 'G9 CRM (VM)' 을 종료했거나 Telegram 이 끊음) — `sudo g9crm cred set tg-user` 다시 |
| `멈춤 <시각> 까지(계정 제한)` | Telegram 이 이 계정의 발송을 제한(PEER_FLOOD) — 24시간 멈춘 뒤 다시. 너무 많이 · 처음 보는 상대에게 보내지 마세요 |
| `!! 상태가 … 갱신되지 않았습니다 — …` | 서비스가 멈춤 — `sudo g9crm log tg-user` · `sudo g9crm restart` |
| `!! 확인받지 못한 세션 파일이 남아 있습니다 — sudo g9crm cred clear tg-user` | `cred set tg-user` 가 강제로 끊긴 흔적 — 그 명령으로 정리(지금 세션도 로그아웃하므로 그 뒤 `cred set tg-user` 다시) |

`sudo g9crm tg user` 는 더 자세히(연결 · 계정 · 연락처 · 발송 · 오늘 보냄 · 보낼 차례 · 24시간 실패 · 멈춤 · 오류 · 상태 기록 시각) — DB 에서 읽고 세션을 열지 않습니다. 화면의 요약 탭에도 'ERP 바이어 · Telegram 계정' 칸이 있습니다.

### 끄기

- ERP 자동 읽기: `sudo g9crm erp drive off`(erp.env 지움 — 이미 들인 자료는 그대로 · 화면에 마지막 마감 날짜). 공유도 끊으려면 Drive 에서 `g9-crm-drive@…` 공유 해제.
- Telegram 발송만: `sudo g9crm tg send off` — 승인했지만 아직 안 보낸 것은 남았다가 다시 켜면 나감(승인 뒤 72시간이 지난 것은 보내지 않음).
- 회사 Telegram 세션: `sudo g9crm cred clear tg-user`(서비스 멈춤 → 로그아웃 → 파일 지움 → 발송 꺼짐). 또는 휴대폰 Telegram › 설정 › 기기 › 'G9 CRM (VM)' 종료 뒤 `cred clear tg-user`(파일 정리).

### 알아 둘 것

| 항목 | 내용 |
| --- | --- |
| 세션이 닿는 범위 | 회사 Telegram 계정 전체(모든 대화 · 연락처)에 닿는 로그인입니다. CRM 코드는 내 계정 · 연락처 목록 · 받는 사람 찾기(대화 목록) · 1:1 글 보내기 · 로그아웃만 씀 — 대화 기록 읽기 · 그룹 · 채널 · 읽음 표시 · 연락처 고치기 없음. 세션은 root 만 읽는 파일에만, 화면 · 로그에 나오지 않음(8장) |
| 연락처 | 메모리에서 바이어 · 고객과 맞춰 보고 **맞은 것만** 저장 — 전화가 한 바이어의 번호와 같음(확정) · 바이어 메신저 칸의 @사용자 이름(확정) · 이미 CRM 의 Telegram 고객 · 사람이 정한 것 · 이름이 비슷하고(0.85 이상) 국가 번호가 바이어 국적과 같음(후보 — 사람이 [연결] · [아님]). 맞지 않은 개인 연락처는 저장하지 않음 |
| 바이어 연결 | 고객 하나에 바이어 하나. 자동: WhatsApp 번호 = 바이어 번호, Telegram 고객 = 맞은 연락처. 한 번호가 바이어 둘에 맞으면 잇지 않음. 손으로 한 연결 · 해제는 자동이 덮지 않음(ERP 에서 바이어 코드가 바뀌면 별칭을 따라 옮김). 전체 번호 · Telegram ID 는 바이어에 연결된 고객의 화면 자료에만(Q91) |
| 발송 | 담당자가 승인한 초안만, 화면에 보인 글 그대로(서식 없음), 1:1 사용자에게만. 3초 간격 · 하루 100건(KST) · 승인 뒤 72시간까지. 보내기 직전에 수신 거부를 다시 봄 — 고객(또는 같은 바이어의 다른 채널 고객)이 거부한 뒤 쓴 글이 없으면 보내지 않음. Telegram 이 기다리라고 하면(FLOOD) 그만큼, 계정 제한(PEER_FLOOD)이면 24시간 멈춤. 같은 발송은 두 번 나가지 않음(Telegram 쪽 중복 번호) |
| 24시간 | 회사 계정 세션으로 보내므로 챗봇의 24시간 제한이 없음. 받기는 0.9.x 챗봇 그대로(18장) |
| 되돌아오는 메시지 | CRM 이 보낸 메시지는 챗봇으로 회사 쪽 답장처럼 되돌아옴 → 같은 계정 · 같은 메시지 번호면 'CRM' 이 보낸 것으로 하나만 보임(실제 계정으로는 아직 확인 전) |
| 원장 범위 | 바이어(코드 · 국적 · 이름 · 전화 · 이메일 · 메신저 · 별칭) · 계약(계약서 번호 · 계약일 · 차종 · 연식 · VIN 끝 6자리 · 금액 · 받은 금액 · 상태 · 완납일 · 출고일 · 문서) · 대차(청구 · 입금 · 미수 합계 · 최근 입금일 · 계약별 미수). 원가 · 이익 · 전표 금액 · 거래처 · 차량번호 · 매입 담당 · 메모 · 계약서 파일은 읽지 않음. 받은 금액은 ERP 차량의 '받은 금액' 그대로(PRD Q97) |
| GramJS | Telegram 연결 라이브러리 GramJS 는 2026-07 부터 보관(archived) 상태 — 2.26.22 를 고정해 씀(PRD Q96). 설치가 그 의존 패키지의 미리 만든 실행 파일(bufferutil · utf-8-validate)을 지우고 JavaScript 판을 씀 |
| 2차(만들지 않음) | ERP 연결 시 자동 연동 · ERP 확정 거래 · 계약 · 입금 · 출고 · 서류 자동 연동은 확정 사항이 아님(Q88 · Q94) — 지금은 제안만 |

## 20. 웹 게시 인계 (웹 플랫폼 → CRM 발송 게이트) (v0.6.2 → v0.11.0)

웹 플랫폼(Catalogue-STUDIO `web/`, Firebase)은 승인키로 공개한 릴리스를 Facebook · Instagram 에는 직접 올리지만, **WhatsApp 은 고객에게 가는 메시지라 직접 보내지 않고 CRM 에 넘깁니다**(상태 "CRM 으로 넘김"). CRM VM 의 `g9-crm-web-posts` 가 그것을 받아 CRM 의 발송 승인 · 수신 동의 관문을 거치게 합니다. 근거: `PRD.md` §3 D26 · 전송 X6.

**v0.12.0 부터 기본 꺼짐입니다.** `sudo g9crm cred set web`(웹 함수 주소 · 비밀 값)만으로는 켜지지 않고 — 그 값은 21장 STUDIO 사진 페이지의 승인키 승인에도 씀 — 이 장의 인계는 `sudo g9crm web-posts on` 을 해야 켜집니다(`web.env` 의 `CRM_WEB_POSTS_HANDOFF=on`, 설치를 다시 해도 그대로). 스위치 줄이 없는 `web.env` 는 지난 설치가 0.11.x 일 때만 설치가 `on` 을 더해 켜진 채 둡니다(0.11.x 는 `web.env` 가 있으면 늘 켰음) — 서비스를 `systemctl` 로 꺼 두었어도 켜지므로, 쓰지 않으면 설치 뒤 `sudo g9crm web-posts off`. 그 밖(웹 갈래 0.6.2~0.7.1 의 `cred set web` 이 쓴 것)은 `off` 를 더해 꺼 둡니다(v0.12.1). `crm web-posts` 는 이 줄이 `on` 이 아니면 DB · 웹에 닿기 전에 멈춥니다(v0.12.1). WhatsApp 발송이 꺼져 있는 동안(`WA_SEND_ENABLED=false`) 켜도 승인 대기열까지만 갑니다.

```
웹 플랫폼 (승인키 승인 → release → WhatsApp 게시 "CRM 으로 넘김")
   │  GET postOutbox?site=g9-promo   (서명 x-g9-signature · CRM_WEBHOOK_SECRET, 60초마다)
   ▼
g9-crm-web-posts ── crm_web_posts 에 한 줄(사이트 · 게시 · 릴리스 · 주소 · 제목 · 게시 문구)
   │  받을 사람 = WhatsApp 으로 닿는 고객(번호 또는 wa_id) 중 WhatsApp 광고 수신 동의가 가장 최근 기록인 사람, 200명까지
   ▼
crm_dispatches (승인 대기, 받는 사람마다 1건, 번호 = 사이트 · 게시 · 고객에서 만든 고정 값)
   │  crm: 관리 화면 · Apps Script 발송 승인 탭에서 사람이 승인    web-key: VM 이 web-key:<사이트>/<릴리스> 로 승인
   │  (둘 다 DispatchApprovals — 수신 동의 다시 확인 · outbox 한 트랜잭션, 철회한 고객은 승인 불가)
   ▼
crm_outbox (발송기 없음 — WA_SEND_ENABLED=false, 아무것도 나가지 않음)
   │  POST postResult (서명)  {siteId, postId, status, recipients, note}
   ▼
웹 관리 화면: accepted "CRM 접수 — 승인 대기"(받을 사람 수) · skipped(받을 사람 0 · CRM 에서 모두 반려)
```

| 상황 | 웹에 알리는 것 | 메모(예) |
| --- | --- | --- |
| 받을 사람이 있음 → 발송 계획 | `accepted` · 보낼 때 살아 있는 발송 수(web-key 로 그사이 자동 반려된 몫은 뺌) | `queued 3 WhatsApp dispatches (waiting for approval in the CRM)` (200명을 넘으면 `; capped at 200 of 350 consented customers`, 자동 반려가 있으면 `; 1 rejected in CRM`) |
| 받을 사람이 없음 | `skipped` · 0 | `no recipients: no WhatsApp customer with marketing consent` |
| 고객 사진 페이지(22장)의 배포에서 나온 게시 | `skipped` · 0 — 광고로 계획하지 않음(상태 `customer-page`) | `not broadcast by the CRM: the release of a customer's 1:1 page (CRM request)` |
| 주소가 https 가 아니거나 제목이 없음 | `skipped` · 0 | `rejected in CRM: the post has no https page address` |
| 그 뒤 CRM 에서 모두 반려(자동 반려 포함) | `skipped` · 0 | `rejected in CRM (all 3 dispatches)` |
| 하나라도 승인 | 더 알리지 않음(`accepted` 그대로) — 발송기가 생기면 `sent` · `failed` | — |
| 웹이 404 로 답함, `skipped` 에 409 로 답함 | 그 게시는 끝(다시 보내지 않음), CRM 의 발송은 사람이 결정(CRM 안의 게시 상태는 결정대로 바뀜) | — |
| `accepted` 에 409 로 답함 | 앞선 시도가 닿고 답만 잃은 것(시간 초과 · 끊김 · 기록 전 재시작)으로 보고 보낸 것으로 기록, 게시는 계속 지켜봄 — 뒤에 모두 반려되면 `skipped` | 기록 `web result: HTTP 409 not-waiting (assumed accepted)` |
| 웹에 닿지 않음 · 5xx | 다음 번(60초 뒤)에 다시. 웹이 아예 답하지 않으면 그 패스의 나머지 결과는 시도하지 않음 | — |

- **고객 문구**(받는 사람마다, 그 사람 언어 — 영 · 프 · 스 · 러, 그 밖은 영어): `[Ad] G9 AUTO TRADERS` / 페이지 제목 / 페이지 주소 / `Reply STOP to unsubscribe.` 가격 · 재고번호 · 내부 정보는 없습니다. 게시 문구(caption)는 승인 카드의 참고 줄에만 있고 고객 문구에는 넣지 않습니다. 고객이 STOP 이라고 답하면 수신 거부로 기록됩니다(`crm wa-worker`).
- **수신 동의 규칙.** WhatsApp 채널의 광고(`marketing`) · 전체(`all`) 기록 중 **가장 최근 것**이 동의여야 합니다. 같은 시각이면 철회가 이깁니다(광고 동의와 같은 때의 STOP 은 STOP). 예전 STOP 뒤에 고객이 광고 동의 단추를 다시 누르면 다시 받습니다. 다른 채널은 철회만 봅니다 — 그 WhatsApp 동의와 같거나 뒤에 Messenger · 이메일 등에서 광고 · 전체를 철회했으면(STOP) 빠집니다(그 뒤 같은 목적의 동의가 있으면 풀림). **바이어 단위(v0.12.0):** 바이어에 이어진 고객 가운데 하나라도 광고 · 전체 수신을 거부했으면(전체 거부는 그 뒤 쓴 글이 없을 때) 같은 바이어의 다른 고객도 빠지고, 이미 계획한 발송도 승인할 수 없습니다. 승인할 때 같은 규칙으로 다시 봅니다. 화면에는 '웹 게시 안내'로 보입니다.
- **설정**(`.creds/web.env`): `CRM_WEB_FUNCTIONS_URL` · `CRM_WEBHOOK_SECRET` · `CRM_WEB_POSTS_APPROVAL`(crm | web-key) · `CRM_WEB_POSTS_HANDOFF`(on | off — `web-posts on|off` 가 씀). 상태: `sudo g9crm status` 의 `[웹 게시 인계]`(켜짐 — 주소 · 방식 / 꺼짐 — `web-posts on` 전 / web.env 없음 — `cred set web` 부터). 받는 사람 상한은 `CRM_WEB_POSTS_MAX_RECIPIENTS`(기본 200, 1~10000 — 바꾸려면 같은 파일에 한 줄). 승인 방식은 `sudo g9crm web-approval` 로 바꿉니다(게시를 받을 때의 방식이 그 게시에 남음).
- **로그**(`sudo g9crm log web-posts`) 한 줄 = 건수만: `web-posts site=g9-promo fetched=1 invalid=0 new=1 dispatches=3 approved=0 auto_rejected=0 skipped=0 reported=1 report_errors=0 final=0 waiting=1 outbox=ok`.
- **`outbox=HTTP 401`(서명 거부):** 두 쪽의 `CRM_WEBHOOK_SECRET` 값이 다릅니다(v0.12.0 부터 CRM 도 웹 함수처럼 앞뒤 공백을 떼고 씀). `sudo g9crm cred set web` 직후라면 대개 웹 쪽 값 끝의 줄바꿈입니다 — CRM 은 줄바꿈을 떼고 저장하므로(`read` · systemd 환경 파일), 웹 쪽 Secret Manager 의 값도 줄바꿈 없이 64자여야 합니다(`gcloud secrets versions access latest --secret CRM_WEBHOOK_SECRET --project <웹 프로젝트> | wc -c` → `64`). 아니면 `openssl rand -hex 32 | tr -d '\n' | … secrets:set CRM_WEBHOOK_SECRET --data-file=-` 로 다시 만들고 웹 함수를 재배포한 뒤 `cred set web` 을 다시 합니다.
- **멈추기 · 재시작:** 서비스 중지(SIGTERM)는 지금 게시를 마치고 바로 끝납니다(다음 패스를 기다리지 않음).
- **끄기:** `sudo g9crm web-posts off`(서비스 멈춤 — bootstrap 을 다시 실행해도 꺼진 채, STUDIO 사진 페이지 승인은 그대로). 웹 쪽 게시는 "CRM 으로 넘김"에 머뭅니다. 웹 함수 연결까지 지우려면 이 순서로: `sudo g9crm web-posts off`(인계 서비스 멈춤 — web.env 가 있어야 됨, 이미 껐으면 건너뜀) → `sudo rm /srv/g9-crm/.creds/web.env` → `sudo systemctl restart g9-crm-admin`(관리 화면은 시작할 때 web.env 를 읽으므로 다시 시작해야 승인키 승인이 꺼짐 — `sudo g9crm restart` 도 됨). 파일만 지우면 돌고 있는 `g9-crm-web-posts` · 관리 화면은 읽어 둔 값으로 계속 돕니다.

## 21. 웹 시안 (MQ `/studio` · CRM 승인) (v0.6.3 → v0.11.0)

2026-10-12 결정 ①~⑧(위 v0.6.3 표, 근거 `PRD.md` §3 D27 · 계약 `g9-studio/1`). 경매장 사진(K Car · 오토벨 · v0.12.4 부터 KOLON)과 출품 정보가 웹으로 나가는 길은 이것 하나이고, 승인은 CRM 이 합니다. KOLON 은 v0.12.4 부터 이 길(화면 [사진 페이지 요청] · 회차 폴더 요청)과 1:1 발송 모두에 들어갑니다(2026-10-19 소유자 결정 — PRD §3 D30, Q124 닫음: 차량 판매 목적 배포는 허용; 수집기 v7.12.18 · STUDIO 0.3.1 도 KOLON 포함). 그 전 판(0.11.0~0.12.3)은 1:1 발송 · 회차 폴더에서 KOLON 을 뺐습니다.

요청은 두 곳에서 합니다: 관리 화면 '웹 시안'(사진 폴더 · VIS — 홍보 사이트 시안)과 v0.12.0 의 화면 [사진 페이지 요청](고객 사진 페이지 — **기본 꺼짐**, 22장). 승인은 어느 쪽이든 관리 화면에서 승인키로만.

```
CRM VM (관리 화면 · g9-crm-studio)        MQ VM g9-mq (/studio)             STUDIO VM g9-studio          수집기 VM g9-collector
 ① [시안 만들기 요청] 사진 폴더 | 재고번호 ── draft.request ──▶ studio.in ──▶ ② draft.started ─┐
                       crm.studio ◀──────────────────────────────────────────────────────────┘
                                                                         ③ data.request ──▶ aaa.studio ──▶ 재고 피드 /2 만들기
                                                   studio.in ◀── data.ready ◀────────────────────────────── (K Car · 오토벨만)
                       crm.studio · aaa.studio ◀── ④ data.received {ok, 차량 · 사진 · 못 받은 사진}
                                   STUDIO: 사진 받기(md5) → 빌드 · 점검 → 미리보기 채널 → 웹 등록
                       crm.studio ◀── ⑤⑥ draft.ready {미리보기 주소 · 만료 · 차량 · 사진 · 뺀 사진}  (실패: draft.failed {단계, 코드})
 ⑦ 미리보기 확인 → 승인자 이메일 + 승인키 ── 서명 HTTPS 한 번 ──▶ 웹 함수 crmApproveDraft(키 확인 · 그 버전 배포 · 자동 게시)
 ⑧ ── draft.released {운영 주소 · release} ──▶ studio.in
```

**관리 화면 → 웹 시안** (`http://localhost:8765/web-drafts`, 7장 터널):

| 단계 | 화면 |
| --- | --- |
| 요청 | 사진 폴더(`photos/<경매일>/<회사_회차>/`, 예 `photos/2026-10-06/글로비스_1135/` — 앞의 `g9-g9auto-data/` · `gs://` 는 떼고 끝 `/` 는 붙여 받음) **또는** 재고번호(VIS 8자리, 쉼표 · 띄어쓰기로 50개까지) · 사유(수동 · 재고 바뀜 · 가격 바뀜 · 일정) · 요청자. (v0.12.3 까지 KOLON 폴더도) 경매장을 알 수 없는 회차 폴더(수집기가 경매장을 알아보는 이름: 글로비스 · 오토벨 · 케이카 · KCar …) · 차량번호 · VIN 모양 · 없는 날짜는 거절(한국어 이유) |
| 고객 사진 페이지 (v0.12.0) | 화면에서 고객에게 이어 요청한 시안이면 상세 화면 위에 그 고객과 경고(공개 홍보 사이트 · 앞서 보낸 사진 페이지 링크가 이 페이지로 바뀌고 켜 둔 채널에 자동 게시됨)가 나오고, 승인 양식에 **확인 체크**(`confirm_public`)가 있어야 웹을 부름(없으면 400). 시안의 사진이 0장이면 승인 양식이 없음(409 — 보낼 수 없는 페이지). 고객 사진 페이지 스위치가 꺼져 있으면(22장) 이 승인도 꺼짐 |
| 상태 | 요청함 → STUDIO 시작 → 자료 받음 → **시안 준비 — 승인 대기** (또는 시안 실패: 단계 · 코드). STUDIO 의 한도(자료 기다리기 10분 · 시안은 하나씩 · 빌드 한 번 30분)를 넘겨 움직이지 않을 때만 "STUDIO 응답 없음": 요청함 15분 · STUDIO 시작 15분 + 진행 중인 다른 시안마다 30분(앞선 빌드를 기다림 — 상세 화면에 "진행 중인 다른 시안 n건") · 자료 받음(빌드 중) 35분 |
| 상세 | 진행(단계별 시각) · 받은 자료(차량 · 사진 · 못 받은 사진) · 미리보기 링크 · 만료 시각 · 시안의 차량 · 사진 · 뺀 사진(번호판 가림 미확인 · 없음) · 웹 시안 id · 버전 · 설정 판 |
| 승인 | 승인자 이메일(웹 관리 화면의 활성 멤버, 승인 또는 소유자 역할) + 승인키 → [승인하고 배포]. 한 번에 한 화면만(동시에 누르면 하나는 "승인하는 중"). 승인 · 배포 중에 관리 화면이 다시 시작되는 등으로 5분 넘게 끝나지 않은 시도는 목록에 "승인 끝나지 않음"으로 보이고 상세 화면에서 다시 승인할 수 있음(먼저 웹 관리 화면에서 배포 여부 확인 — 이미 배포되었으면 409 `not-review`) |
| 배포됨 | 운영 주소 · 승인자 · 시각 · release 이름 · MQ 배포 알림 보냄 여부 |
| 대체됨 | (v0.12.0: 사이트마다 열린 요청은 고객 사진 페이지 · 관리 화면 · CLI 요청을 통틀어 하나 — 고객 요청은 다른 고객이나 관리 화면 · CLI 의 열린 요청이 있으면, 관리 화면 · CLI 요청은 고객 요청이 열려 있으면 한국어 이유와 함께 거절되고 같은 고객의 새 요청만 자기 요청을 바꿈. 열림 = 만드는 중이고 마지막 단계에서 3시간 안, 또는 시안 준비 · 승인 중 · 승인 안 됨이고 미리보기 만료 전. 그래서 대체는 관리 화면 · CLI 요청끼리에서만 생김) 웹은 사이트마다 **가장 나중에 등록된 CRM 시안 하나만** 승인받습니다 — 같은 사이트에 CRM 요청이 둘 이상 진행되면 새 시안이 등록될 때 앞선 "검토 대기" 시안을 대체하고 그 미리보기를 지웁니다(알리는 MQ 메시지 없음). CRM 은 새 `draft.ready` 가 오면 그것보다 먼저 준비된 같은 사이트의 시안(승인 대기, 또는 틀린 키 · 잠김 · `stale` · `expired` · `version-mismatch` 로 승인 안 됨)을 곧바로 **대체됨**으로 바꾸고(알림 시각과 미리보기 만료 순서가 둘 다 맞을 때만), 승인하려던 시안에 웹이 409 `superseded` 로 답해도 대체됨이 됩니다. 대체됨에는 승인 양식이 없고 미리보기 주소는 링크가 아님 — 목록의 최신 시안을 승인 (v0.12.4: STUDIO 0.3.0 고객 페이지는 페이지마다 주소라 고객 요청끼리는 막지 않음 — 관리 화면 · CLI 공개 시안만, 고객에게 이어진 공개 행(STUDIO 0.3.0 전에 만든 것)이 열려 있으면 거절) |

| 승인 결과 | 화면 문구(요지) | 다시 |
| --- | --- | --- |
| 200 | 배포했고 `draft.released` 를 보냄(못 보냈으면 서비스가 다시). `already` 면 "앞서 보낸 승인으로 이미 배포됨" | — |
| 403 `not-approver` | 승인할 수 없는 계정 — 웹 멤버 · 역할 확인 | 다른 이메일로 |
| 403 `bad-key` | 승인키가 맞지 않거나 아직 정하지 않음 — 다섯 번 연속 틀리면 잠김(잠김 시각) | 맞는 키로 |
| 403 `locked` | 잠김 — 그 시각 뒤 또는 웹 관리 화면에서 키 다시 정하기 | 잠김이 풀린 뒤 |
| 409 `stale` · `expired` · `version-mismatch` | 시안을 만든 뒤 웹 문구 · 연락처 · 설정이 바뀜(재고 피드 /1 이 바뀐 것은 CRM 시안을 낡게 하지 않음) / 미리보기 기간 지남 / 버전이 다름 | **새 시안 요청** |
| 409 `not-review` | 이미 승인 · 반려되었거나 웹에 없는 시안 | 웹 관리 화면에서 확인 |
| 409 `superseded` | 같은 사이트의 더 새 CRM 요청 시안으로 대체됨(웹이 미리보기도 지움) — 줄은 **대체됨**(끝) | **최신 시안을 승인** |
| 401 | CRM 서명 거절 — `CRM_WEBHOOK_SECRET` 이 웹과 다름 | `sudo g9crm cred set web` |
| 응답 없음 | 배포되었을 수도 있음 — 줄은 "승인 안 됨"(`http-0`) | **같은 승인자가 다시 승인** — 웹이 이미 배포했으면 그 배포를 그대로 알려 주고(200 `already`, 두 번 배포 없음) 배포됨 · `draft.released`, 아니면 보통 승인 |

- **승인키**는 웹(scrypt · 5회 잠금)에서만 확인됩니다. CRM 은 그 한 번의 요청에만 쓰고 DB · 로그 · 버킷 · 상태 파일 · 응답 화면 어디에도 남기지 않습니다. **CRM 이 요청한 시안(경매장 사진이 든 시안)은 이 CRM 관리 화면에서만 승인합니다**(⑤ "CRM 승인.배포 권리 가짐") — 웹 관리 화면은 CRM 이 요청한 시안(`requestId` 가 있는 시안)의 승인을 거절하고(`approveDraft` — 확인 · 반려만 가능) 배포는 `crmApproveDraft` 로만 됩니다.
- **무엇이 MQ 로 가나.** CRM → `draft.request`(사유 · 참조 값), `draft.released`(시안 id · 버전 · 운영 주소 · release). CRM ← 단계 · 수 · 미리보기 주소 · 실패 코드. 승인키 · 승인자 이메일 · 고객 정보 · 가격은 MQ 에 없습니다.
- **같은 알림이 또 오면**(재전달) 아무것도 바꾸지 않고, 이미 더 간 시안에 늦게 온 알림도 상태는 그대로 둡니다(늦게 온 `data.received` 의 받은 자료 수와 빠진 진행 단계는 채움). 계약 밖 알림은 `crm.studio.dlq` 로(로그 `studio mq invalid type=… request=<앞 12자> why=…`). CRM 처리 중 오류(DB 재시작 등)는 1 · 5 · 15초 뒤 세 번 더 해 보고, 그래도 안 되면 `crm.studio.dlq` 로(로그 `studio mq handler error …`, `sudo g9crm status` 의 `handler_errors`). `/studio` 의 `.dlq` 큐 셋은 MQ VM 정책 `studio-dlq` 로 7일 · 1000건까지만 남고 오래된 것부터 버려집니다(`sudo g9mq status` 의 `[정책 /studio]`) — DLQ 의 알림은 다시 읽지 않으니, 시안이 멈췄으면 새 시안을 요청하세요.
- **상태**: `sudo g9crm status` 의 `[STUDIO]`(v0.12.0 — 예전 `[웹 시안]`): MQ `/studio` 상태 · 받음 · 형식 오류 · 보냄 · 상태별 건수 · 승인 꺼짐 여부 · 고객 사진 페이지 스위치. 상태 파일(`/run/g9-crm-studio/status.json`)이 10분 넘게 바뀌지 않으면 '오래됨'.
- **로그**(`sudo g9crm log studio`): 요청 번호 앞 12자 · 종류 · 결과(applied · duplicate · stale · unknown) · 대체(`studio superseded request=<앞 12자> by=<앞 12자>`) · 오류 코드 · 건수 줄 `studio mq=connected received=… invalid=… published=… resent=… requested=… ready=… failed=… released=… approve_failed=… superseded=…`. 키 · 이메일 · 폴더 이름 · 주소는 없음.
- **명령**: `sudo g9crm studio`(목록) · `sudo g9crm studio-sync`(한 번) · `sudo g9crm studio pages [on|off]`(고객 사진 페이지 스위치, 22장) · `crm studio request --photo-prefix … | --stock-ids …`(CLI, 관리 화면과 같은 검사 — 승인은 관리 화면에서만).
- **끄기**: `sudo systemctl disable --now g9-crm-studio` 는 STUDIO 알림 받기(상태 갱신)와 다시 보내기를 멈추고, 키트 0.12.5 부터는 AAA 추적의 자동 마킹(승인된 차량 제시) · 거래 종료 추적 끝 · 수집기 답과 추적 소식 받기도 멈춥니다 — 관리 화면(`g9-crm-admin` — 요청 · 배포 알림)과 동기화(`g9-crm-sync` — 화면의 [사진 페이지 요청] `STUDIO_REQUEST`, 고객 사진 페이지를 켰을 때 · 화면의 AAA 추적 요청)는 그대로 보냅니다. /studio 로 보내는 것을 모두 멈추려면 **세 서비스 모두에** 넣습니다: `sudo systemctl edit g9-crm-admin` · `sudo systemctl edit g9-crm-sync` · `sudo systemctl edit g9-crm-studio` 에서 각각 `[Service]` 아래 `Environment=CRM_STUDIO_ENABLED=0` → `sudo systemctl restart g9-crm-admin g9-crm-sync g9-crm-studio`(관리 화면에 "웹 시안 보내기가 꺼져 있습니다", 화면의 [사진 페이지 요청] · AAA 추적도 같은 문구로 거절; `g9-crm-studio` 는 받기만 — 로그 첫 줄 `sending off (CRM_STUDIO_ENABLED=0) - receive only`). 한 유닛의 `Environment=` 는 다른 유닛이나 셸에 닿지 않습니다 — 셸에서 `crm studio request` 를 쓰면 그 셸에도 `CRM_STUDIO_ENABLED=0` 이 있어야 거절됩니다. 다시 켜기: 세 유닛에서 그 줄을 지우고 다시 시작.

**다른 VM 에 접속 정보 넘기기** (Cloud Shell, 값은 화면 · 파일에 남지 않음 — bootstrap 끝에도 나옴):

```bash
# 수집기(aaa — /vector · /studio): 수집기 키트 v7.12.2 부터의 sudo g9 cred import-mq
gcloud compute ssh g9-mq --zone asia-northeast3-a --tunnel-through-iap --quiet --command 'sudo g9mq cred export aaa' 2>/dev/null | gcloud compute ssh g9-collector --zone asia-northeast3-a --quiet --command 'sudo g9 cred import-mq'
# STUDIO VM(studio — /studio 만): STUDIO 키트(Catalogue-STUDIO web/studio)의 sudo g9studio cred import-mq — bootstrap_studio.sh 가 이미 옮겼으면 건너뜀
gcloud compute ssh g9-mq --zone asia-northeast3-a --tunnel-through-iap --quiet --command 'sudo g9mq cred export studio' 2>/dev/null | gcloud compute ssh g9-studio --zone asia-northeast3-a --tunnel-through-iap --quiet --command 'sudo g9studio cred import-mq'
```

STUDIO VM 은 같은 서울 서브넷에 있어 방화벽 `g9-allow-amqps`(5671 ← 서브넷)로 MQ 에 닿습니다. STUDIO VM 의 서비스 계정(`g9-studio-vm`) · 수집기 버킷 `photos/` · `crm/render/` 읽기(IAM 조건) · Firebase Hosting 권한은 STUDIO 키트가 맡습니다 — 이 키트는 STUDIO VM 을 만들지도 바꾸지도 않습니다. 비밀번호를 바꿀 때: MQ VM 에서 `sudo g9mq cred rotate aaa|studio` → 위 한 줄 다시.

## 22. 정형 문구 · 사진 페이지 (v0.12.0)

**정형 문구** — 담당자가 유형을 고르면 VM 이 ERP 값 · G9 계좌를 직접 읽어 글을 만들고, 그 글이 지금의 발송 승인 → 회사 Telegram 계정 발송(19장)을 그대로 거칩니다. **사진 페이지** — 차량 제시의 VIS 로 STUDIO 페이지를 요청하고(21장의 웹 시안), 관리 화면에서 승인키로 배포한 페이지 주소를 정형 문구 T11 로 그 고객에게 보냅니다(고객 사진 페이지는 기본 꺼짐 — 아래). 근거: `PRD.md` §3 D28.

```
화면 [정형 문구] ─ 유형 · ko/en · ERP 계약 줄(erp_vid) · (T08) B/L · 선명 · ETA · (T11) 사진 페이지 ─▶ requests/<id>.json (TEMPLATE_DRAFT — 참조만)
g9-crm-sync(30초마다): 사용 중인 그 판인지 → 값을 다시 읽음(ERP 거울 · crm_erp_seller · 바이어 이름 · 배포된 페이지) → 글 → 관문
   → 초안 draft-<id>(승인 대기) → state/approvals.json → 화면 발송 승인(계좌가 든 글은 '입금 계좌 = G9 계좌 확인' 체크)
g9-crm-tg-user: 보내기 직전에 관문 다시 → 회사 Telegram 계정으로 보냄

화면 차량 제시 [사진 페이지 요청] ─ VIS ─▶ STUDIO_REQUEST ─▶ g9-crm-sync: 고객 확인 · CRM 출품 자료에 있는 VIS(v0.12.3 부터 KOLON 도 · v0.12.4 부터 고른 사진 묶음과 함께) → MQ /studio draft.request
   → (21장) STUDIO 시안 → 관리 화면 '웹 시안' 승인키 승인 → 배포 → state/web_pages.json → 고객 칸 '사진 페이지' [링크 보내기] = T11
   진행(v0.12.2): 그 차량 제시 승인 카드와 고객 칸 '사진 페이지'에 상태 · 단계와 시각 · '소식 없음 n분'(state/web_pages.json steps · quiet_after)
   사진 정보(v0.12.3): [사진 페이지 요청] ① STUDIO_PHOTOS ─▶ MQ /studio photos.info ─▶ 수집기 ─▶ photos.ready ─▶ g9-crm-studio(crm_photo_info) ─▶ state/photo_info.json ─▶ 차마다 사진 줄
   썸네일(v0.12.4): [썸네일 ▾] STUDIO_THUMBS ─▶ g9-crm-sync 썸네일 작업 ─▶ X5 GET /x5/thumb(수집기 VM 8095, ID 토큰) ─▶ CRM 버킷 thumbs/<작업>/<VIS>/<k>.json(24시간) · state/thumbs/<작업>.json ─▶ 화면(getThumbPack)
   고르기(v0.12.4): [고른 사진 저장] STUDIO_PICKS ─▶ MQ photos.extract{draftRequestId} ─▶ 수집기 원본 저장 ─▶ photos.extracted ─▶ state/photo_picks.json ─▶ ③ [요청] = STUDIO_REQUEST(picks_request) ─▶ draft.request(같은 요청 번호)
   고객 페이지(v0.12.4, STUDIO 0.3.0): 승인(번호판 · VIN 라벨 확인 체크 → plateChecked) ─▶ …/p/<번호>/ ─▶ 거래 종료 + 보관 일수 ─▶ g9-crm-studio crmRemovePage
```

### 순서 (한 번만)

| # | 할 일 | 어디서 | 확인 |
| --- | --- | --- | --- |
| 1 | 0.12.7 키트로 bootstrap(9장 'v0.10.x · v0.11.x → v0.12.7') — 0.10.x 에서 올라오면 MQ VM `/studio` 도 이때 | Cloud Shell(또는 PC 의 `g9crm-install.ps1`) | 끝에 `정형 문구(키트 0.12.0): v1 초안(ko · en)이 승인 대기로 들어갑니다 — …` · `sudo g9crm status` 의 `[정형 문구] 사용 중 0종 · 승인 대기 11종` |
| 2 | `sudo g9crm templates` — 유형마다 판 · 목적 · 상태 · ko / en 문구 · 변수(출처)를 읽음(`--all` 은 지난 판도) | CRM VM | 고칠 문구가 있으면 그 유형은 승인하지 말고 알려 주세요 — 다음 판에 v2 |
| 3 | `sudo g9crm templates approve all`(또는 `approve T03` 처럼 하나씩) → 승인하는 사람 이름 | CRM VM | `[정형 문구] 사용 중 11종 · 승인 대기 0종` · 화면 보내기 칸의 [정형 문구]에 승인한 유형이 보임 |
| 4 | Apps Script `Code.gs` · `Index.html`(`crm-0.12.7`) 다시 붙여넣기 — `BUCKET` 줄은 그대로 → 새 버전 배포 | script.google.com | `…/exec?diag` 에 `crm-0.12.7` · `templates.json` · `web_pages.json` |
| 5 | 첫 ERP 불러오기 뒤 `[ERP 원장]` 의 판매자 줄(`바이어 N · 계약 M — …` 다음 줄) | CRM VM | `판매자 계좌 …NNNN` 이면 T04 를 쓸 수 있음. `판매자 계좌 없음 …` 이면 ERP 기초 정보 › 판매자 정보를 한 번 저장하고 다음 마감 저장(PRD Q127) |
| 6 | (STUDIO 를 쓸 때) `sudo g9crm cred set web` — 관리 화면 승인키 승인에 쓰는 웹 함수 주소 · 비밀 값 | CRM VM | `[STUDIO]` 줄 · 관리 화면 '웹 시안'에 승인 양식 |
| 7 | (STUDIO 0.3.0(0.3.1) · 웹 설치 키트 0.1.10 · 수집기 v7.12.18 설치 뒤에만 — PRD Q125 · D29) `sudo g9crm studio pages on` → 그 전의 한계를 읽고 `yes` | CRM VM | 화면 [사진 페이지 요청]의 ② [요청]이 켜짐 · `[STUDIO]` 줄의 스위치 상태 |

### 서비스 · 파일

| 무엇 | 언제 | 쓰는 값 |
| --- | --- | --- |
| `crm templates seed` | 설치가 마이그레이션 뒤에 한 번(없는 유형만 — 다시 실행해도 그대로, 실패해도 설치는 계속 · `!!` 줄) | DB `crm_templates` |
| `g9-crm-sync` 의 `TEMPLATE_DRAFT` · `STUDIO_REQUEST` | 화면 요청이 올 때 | DB(ERP 거울 · `crm_erp_seller` · `crm_web_drafts` · `crm_web_draft_links`) · `mq.env`(사진 페이지 요청 — MQ `/studio` 에 보내기만) · `/etc/g9-crm/studio-pages.env` |
| `g9-crm-admin` | 설치 때 | 계좌가 든 초안의 승인에 확인 체크 · 판매자 계좌가 7일 안에 바뀌었으면 '최근 바뀜 <시각>(이전 …NNNN)' · '웹 시안'의 고객 시안 경고 · `confirm_public` 체크 · `studio-pages.env` |
| `/etc/g9-crm/studio-pages.env` | `studio pages on\|off` · `studio pages keep <일수>` | `STUDIO_CUSTOMER_PAGES=true\|false`(기본 false) · (v0.12.4) `STUDIO_PAGE_KEEP_DAYS`(1~365, 기본 15 — 거래 종료 뒤 고객 페이지 삭제까지) — 비밀 아님, root 0644. 설치가 그대로 둠. g9-crm-sync · g9-crm-admin · g9-crm-studio 가 읽음 |
| DB(`014_templates`) | 설치 때 | `crm_templates`(유형 · 판 · 상태 · 승인한 사람) · `crm_erp_seller`(ERP 판매자 설정 한 줄) · `crm_erp_contracts.currency` · `crm_web_draft_links` |
| 버킷 `state/templates.json` · `state/web_pages.json` | 바뀔 때 | 사용 중인 유형(문구 · 변수) · 판매자 은행과 계좌 끝 4자리 / 고객에게 이어진 최근 30일 사진 페이지(상태 · 수 · 보낼 수 있는지와 까닭 · `customer_pages` · v0.12.2 부터 단계와 시각 · 마지막 변화 · 소식 없음 기준 시각 · 요청한 차량 제시) — 승인키 · 승인자 이메일 · 미리보기 주소 · 전체 계좌번호 없음 |
| DB(`015_photo_info`) | 설치 때 | `crm_photo_info`(사진 정보 요청 · 수집기 답 — VIS · 장수 · 날짜 · 까닭 표시만; 24시간 뒤 g9-crm-studio 가 지움) |
| DB(`016_photo_thumbs`) | 설치 때 | (v0.12.4) `crm_thumb_jobs` · `crm_thumb_photos`(썸네일 작업 — 출품 키 · 사진 번호는 여기에만, 24시간 뒤 지움) · `crm_photo_picks`(고른 사진 저장 — 30일 뒤 지움) |
| DB(`017_customer_pages`) | 설치 때 | (v0.12.4) `crm_web_drafts` 의 고객 페이지 칸(audience · 페이지 번호 · 주소 · 미리보기 주소 · STUDIO 만료 · 삭제 예정 · 삭제됨 · 삭제 실패) |
| 버킷 `thumbs/<작업>/<VIS>/<k>.json` · `state/thumbs/<작업>.json` | 썸네일 작업 | (v0.12.4) 경매장 썸네일(중간 화질, base64 — 소유자 화면만 읽음) · 작업 진행(차 · 출품 · 장수 · 상태 — 출품 키 · 사진 주소 없음). 24시간 뒤 g9-crm-sync 가 지움 |
| 버킷 `state/photo_picks.json` | 바뀔 때 | (v0.12.4) 최근 7일 고른 사진 저장(최신 50건) — 차 · 고른 순서 · 추출 장수 · 실패 · 수집기 오류 표시. 출품 키 · 사진 번호 없음 |
| `g9-crm-studio` 의 고객 페이지 삭제 | 5분마다 | (v0.12.4) `web.env`(CRM_WEBHOOK_SECRET — `crmRemovePage` 서명) · `studio-pages.env` |
| 버킷 `state/photo_info.json` | 바뀔 때 | (v0.12.3) 최근 60분의 사진 정보 요청(최신 50건) · `available`(물을 수 있는지) · `off`(못 묻는 까닭) · 차마다 경매장 사진 · 추출 · G9 촬영 · 페이지에 들어갈 사진 수 · 넣을 수 없는 까닭(짧은 표시) · 수집기 자료에 없는 VIS — 사진 주소 · 파일 이름 · 차량번호 · VIN 전체 없음 |

### 상태 보기

```
[ERP 원장] Google Drive 폴더 … · 자동 읽기 (…)
  바이어 N · 계약 M — <원장 파일> · 불러온 시각 …
  판매자 계좌 …NNNN · 바뀜 <KST 시각>          (7일 안에 바뀌었을 때만 '· 바뀜'. 원장에 계좌가 없으면: 판매자 계좌 없음 — … · 판매자 줄을 쓴 불러오기가 아직 없으면 이 줄 없음)
[정형 문구] 사용 중 N종 · 승인 대기 M종
  승인 대기 문구 읽기: sudo g9crm templates → 승인: sudo g9crm templates approve <Txx|all> (화면에는 사용 중인 것만)
[STUDIO] 웹 시안 MQ … · 받음 … · 형식 오류 … · …
```

| 보이는 것 | 뜻 · 할 일 |
| --- | --- |
| `[정형 문구] 사용 중 0종 · 승인 대기 11종` | 설치 직후 — 2 · 3번 |
| `· 사용 중지 K종` | `templates retire` 한 유형 — `sudo g9crm templates approve <Txx>` 로 다시 씀(`all` · `seed` 로는 돌아오지 않음) |
| `정형 문구가 없습니다 — sudo g9crm templates seed` | v1 이 들어가지 않음(설치의 `!!` 줄) — 그 명령 |
| `[정형 문구] 확인 실패 — sudo g9crm templates` | DB · 마이그레이션 문제 — 그 명령이 crm 의 오류를 보여 줌 |
| 화면: 'ERP 판매자 계좌가 없습니다 — …' | 5번(PRD Q127) |
| 화면: '계좌번호가 ERP 판매자 계좌와 다릅니다 — 계좌는 정형 문구 T04 로만 넣으세요' | 직접 쓴 글에 다른 계좌가 있음 — 계좌는 T04 로만 |
| 화면: '계좌번호로 볼 수 있는 숫자가 있습니다 — …' | 계좌인지 모르는 긴 숫자 — 금액에는 통화(KRW · USD), 송장 · B/L 번호 앞에는 이름표, 전화번호는 입금 · 송금 같은 말과 떨어뜨려 |
| 화면: 'ERP 값이 바뀜 — 같은 유형으로 다시 만드세요' · 'ERP 판매자 계좌가 바뀌었습니다 — …' · '바이어 연결이 바뀌었습니다 — …' | 초안 뒤 ERP 마감 원장 · 판매자 계좌 · 바이어 연결이 바뀜 — 같은 유형으로 다시(판매자 계좌가 바뀐 것은 ERP 의 판매자 정보를 바꾼 사람에게 먼저 확인) |
| 화면: [사진 페이지 요청]의 ② [요청]이 꺼져 있고 그 까닭(공개 홍보 사이트를 덮어쓰고 자동 게시됨)이 보임 | 고객 사진 페이지 스위치가 꺼짐 — 정상(아래). ① 사진 정보는 꺼져 있어도 됨 |
| 화면: [사진 페이지 요청] ①이 '수집기 답이 없습니다 — 사진 정보 없이 요청할 수 있습니다' | 지금 수집기는 `photos.info` 에 답하지 않음(수집기 새 판부터) — 정상. 'MQ VM 설정이 옛 판입니다'면 Cloud Shell 에서 0.12.3 키트로 bootstrap 다시 |
| 화면: '사진이 한 장도 없는 페이지입니다 — …' | STUDIO 0.3.0 · 수집기 새 판 전에는 G9 가 찍어 승인한 사진만 들어감 — 산 차가 아니면 사진 없는 페이지. [사진 페이지 요청] ①의 사진 줄에서 사진이 있는 차를 고르세요 |
| 화면: '이 사이트에 더 새 배포가 있어 …' | 사이트 주소가 하나라 더 새 배포가 그 주소의 내용을 바꿈 — 새 사진 페이지로 다시 (STUDIO 0.3.0 고객 페이지는 페이지마다 주소라 해당 없음) |
| 화면: '수집기가 아직 썸네일 · 고른 사진 저장을 받지 않습니다 — 수집기 v7.12.18 설치 뒤 다시' | 수집기 VM 이 v7.12.17 이하 — 수집기 키트 v7.12.18 설치(수집기 VM `sudo g9 status` · `sudo g9 encode x5 status`) |
| 화면: '썸네일을 볼 수 없습니다 — 이 VM 에 X5 연결(CRM_X5_URL)이 없거나 …' | 설치 명령에 `AAA_VM=g9-collector` 가 없었음 — 붙여서 bootstrap 다시. `sudo g9crm x5-check` 로 확인 |
| 화면: 썸네일 '보관 기간이 지났습니다' · '보관 기간이 지난 사진 n장' · '준비 중' | 수집기 보관 사본은 경매 다음 날까지(D+2 삭제) — 그 차의 **[원본 받기]**(또는 출품 리스트에서 [사진 추출]) 하면 추출 원본으로 다시 보임; 경매 전이면 잠시 뒤 — 최근 출품에 보일 사진이 하나도 없는 차는 작업이 끝난 뒤(안내가 '이 작업이 끝난 뒤 닫고 …'이면 아직) 닫고 [썸네일 ▾], 사진이 일부 보이는 차는 그 버튼으로 다시 받지 않으므로(받은 사진 그대로 열림) 대화 상자를 다시 열고 [썸네일 ▾] |
| 화면: 썸네일 '한 번에 받을 수 있는 양을 넘었습니다' · '썸네일 답이 없습니다' | 작업 하나가 받는 양(120 MiB)을 앞의 차들이 다 씀 — 그 차를 닫고 [썸네일 ▾](새 작업) / VM 이 5분 안에 작업을 만들지 못했거나(동기화가 멈춤), 만든 작업이 35분 뒤에도 끝나지 않음(VM 은 30분에 끝냄 — 그 사이 화면은 계속 읽고 '받는 중'·'준비 중') — 보일 사진이 없는 차는 닫고 [썸네일 ▾](같은 작업의 그런 차와 함께 다시 요청), 사진이 보이는 차(남은 '받는 중' 포함)는 대화 상자를 다시 열기; 계속되면 `sudo g9crm status` 의 동기화 · `[X5 출품 조회]` 줄(출품 조회 기준)과 `sudo g9crm log sync` 의 `cloud-sync thumbs job=…` 줄(state=failed · 걸린 초) |
| 관리 화면: '번호판 · VIN 라벨 확인 체크가 필요합니다' | 고객 시안은 미리보기에서 번호판 · VIN 라벨을 확인하고 체크해야 승인(가림은 선택 — 2026-10-19 결정) |

### 고객 사진 페이지 스위치 (기본 꺼짐)

STUDIO 0.3.0 전의 계약 `g9-studio/1` 대상은 공개 홍보 사이트(g9-promo) 하나입니다. 그래서 고객 페이지를 승인하면 ① 홍보 사이트의 재고 칸이 그 고객의 차량으로 바뀌고 ② 웹에서 켜 둔 채널(Facebook · Instagram)에 바로 자동 게시되고 ③ 주소가 하나라 앞서 보낸 사진 페이지 링크도 새 페이지를 보이며(유효한 고객 페이지는 한 번에 하나) ④ 경매장 사진(K Car · 오토벨 · KOLON — 2026-10-19 결정)은 STUDIO 0.3.0 · 수집기 새 판부터 들어갑니다. ⑤ STUDIO 0.3.0 은 고객 시안 승인에 번호판 · VIN 라벨 확인을 요구하고 거래 종료 뒤 +15일에 페이지를 내리는데, 그 확인 체크 · 삭제 요청은 CRM 다음 키트에 들어갑니다. CRM 은 경고 · 확인 체크 · 한 번에 한 요청 · 사진 없는 페이지 거절 · 더 새 배포의 링크 거절까지 하지만 ①②④ 는 STUDIO · 웹 설치 키트 · 수집기, ⑤ 는 CRM 다음 키트가 풉니다(PRD Q125 · §3 D29).

- `sudo g9crm studio pages` — 지금 상태. `on` 은 위 한계를 보이고 `yes` 를 받음 · `off` 는 끔.
- 꺼져 있으면: 화면 [사진 페이지 요청]의 ③ [요청]이 까닭과 함께 꺼지고(① 사진 정보 확인 — v0.12.3 · ② 썸네일 보기 · 고른 사진 저장 — v0.12.4 는 됨), 요청이 와도 VM 이 거절하며, 고객에게 이어진 시안은 관리 화면에서 승인할 수 없음. 관리 화면 '웹 시안'의 사진 폴더 · VIS 요청(홍보 사이트 시안)과 이미 배포된 페이지의 [링크 보내기](T11 — 지금의 관문 그대로)는 그대로 — 단 끄기 전에 만든 고객 요청이 아직 열려 있으면 그것이 끝날 때까지 관리 화면 요청은 거절(사이트마다 열린 요청 하나 — 21장 '대체됨').
- 켜는 때: STUDIO 0.3.0(0.3.1) · 웹 설치 키트 0.1.10 · 수집기 v7.12.18 설치 뒤 — STUDIO 0.3.0(고객 페이지는 요청마다 주소 · 자동 게시 · 홍보 사이트 교체 없음 · 경매장 사진) · 웹 설치 키트 0.1.10(고객 페이지 사이트) · 수집기 v7.12.18(경매장 사진 · `photos.ready` 썸네일 · `photos.extract`) — CRM 몫(승인의 번호판 · VIN 라벨 확인 · 고객 페이지 주소 · 거래 종료 삭제)은 v0.12.4 로 끝. KOLON 사진도 포함(2026-10-19 소유자 결정 — PRD §3 D30, Q124 닫음).

### 끄기

- 정형 문구 하나: `sudo g9crm templates retire <Txx>`(이름을 물음) — 화면의 [정형 문구]에서 빠짐(이미 만든 초안은 그대로). 다시: `sudo g9crm templates approve <Txx>`.
- 고객 사진 페이지: `sudo g9crm studio pages off`.
- Telegram 발송 전체: `sudo g9crm tg send off`(19장).

### 알아 둘 것

| 항목 | 내용 |
| --- | --- |
| 값의 출처 | 화면이 보낸 값은 쓰지 않음 — 바이어 이름(ERP 바이어 이름, 없으면 고객 자신의 프로필 이름 — 회사가 저장한 연락처 이름은 안 씀) · ERP 계약 줄(그 바이어의 거울, 파기 줄 안 됨) · G9 계좌(ERP 판매자 설정) · 사진 페이지 · 직접 입력(B/L `^[A-Z]{4}[0-9]{6,12}$` · 선명 60자 · ETA 날짜). 화면 미리 보기는 같은 규칙으로 그린 것이고, 보낼 글은 승인 카드의 글(VM 이 만든 것) |
| 고친 문구 | 미리 보기를 고치면 '고친 문구'로 올라가고 같은 검사를 거침. VM 이 읽은 ERP 값(계약 번호 · 날짜 · 금액 …)이 빠지면 거절. T04(G9 계좌)는 고칠 수 없음 |
| T04 송금 안내 | 아직 받을 돈이 있는 진행 줄만 · 계약의 줄 전부 · 같은 통화(KRW · USD)일 때만 금액. 부분 입금이어도 잔액이 아니라 계약 금액(잔액은 원화만 있음) |
| [최초 연락] | 그 고객과 받은 · 보낸 메시지가 하나도 없음(직원 앱 echo 포함) — 표시만. T01 인사 · T02 문의 접수(받은 글에 답하는 문구)는 그 상대에게 쓸 수 없음 |
| 차량 제안 | T11 · 사진 페이지 링크는 광고 · 전체 수신 거부가 아닌 고객 모두(바이어 단위 거부 포함). T11 끝 줄의 수신 거부 방법은 '광고 수신거부' / "no more offers" — 맨 '수신거부' · STOP 은 모든 메시지 거부로 기록됨 |
| 계좌 검사 | 모든 초안(직접 작성 포함). 다른 계좌는 거절, G9 계좌는 승인 때 체크. 실제 대화로 잰 오탐률은 아직 모름 — 막히는 글은 알려 주세요 |
| 언어 | ko · en(PRD Q109). 기본은 고객 언어가 ko 면 ko, 아니면 en |
| WhatsApp | 정형 문구 · 사진 페이지는 Telegram 고객에게만(WhatsApp 발송기 전) |
| 첨부 | 초안 요청의 첨부는 0.13.0 전까지 거절. 계약서 PDF 는 0.13.0, 대화 안 사진 앨범은 0.14.0 |

## 23. 전용 주소 — https://g9-crm.web.app (Google 로그인, v0.12.7)

휴대폰 · PC 브라우저에서 **https://g9-crm.web.app** 을 열고 Google 계정으로 로그인하면 Apps Script 화면과 **같은 CRM 화면**이 나옵니다(같은 `Index.html`). Apps Script 화면은 그대로 씁니다(병행 — Q161). 설계 · 다른 안과의 비교: `docs/CRM_FIREBASE_LOGIN_REVIEW.md`(R17 G안) · PRD §3 D33.

```
브라우저 ── https://g9-crm.web.app ──▶ Firebase Hosting(화면 파일 · 보안 머리글 · CSP — 자료 없음)
   │  Google 로그인(Firebase Authentication — 팝업, 막히면 전체 화면 이동 · 이 주소에서 로그인)
   └─ POST /api/v1/<me|state|requests|result|test|thumbs|thumb-pack> + Authorization: Bearer <Firebase ID 토큰>
        ──▶ Cloud Run g9-crm-api(서울 · caddy 중계 · /api/v1/* 만 · 쿠키 지움 · 본문 64 KiB · min 0 · max 3)
        ── Direct VPC egress(태그 g9-crm-web-run) · 방화벽 g9-crm-allow-web-run tcp:8794 ──▶ CRM VM g9-crm :8794
             g9-crm-sync 안의 웹 API: 토큰 확인(서명 · 프로젝트 · 만료 · Google 로그인 · 이메일 확인) → 계정 · 역할(요청마다)
             → 상태 파일(버킷과 같은 내용) · 요청(버킷 requests/ 에 쓰고 곧바로 처리)
```

### 운영자 할 일 (처음 한 번)

| # | 할 일 | 어디서 | 확인 |
| --- | --- | --- | --- |
| 0 | (이미 됨) Firebase · Google 로그인 제공자 — ERP(g9-erp.web.app)가 `g9auto` 에 켬. 안 돼 있으면 1번이 자원을 만들기 전에 콘솔 주소를 찍고 멈춤 | Firebase 콘솔 › Authentication › 로그인 방법 › Google | 1번이 `Google 로그인 제공자 켜짐` |
| 1 | **Cloud Shell 에서 키트 0.12.7 로 bootstrap — `WEB_MODE=firebase` 와 처음의 `APPROVERS=` 를 같이**(아래 명령) | Cloud Shell | 끝에 `WEB_URL=https://g9-crm.web.app` · `WEB_RESULT=ok` · 요약의 `전용 주소: … 확인 정상` |
| 2 | **Google 로그인 돌아오는 주소 등록**(API 가 없어 콘솔에서만 — 1번의 ⑦ 이 등록 여부를 보고 `redirect-uri-needed` 면 정확한 주소 · 콘솔 링크를 찍음): Google Cloud 콘솔 https://console.cloud.google.com/auth/clients?project=g9auto (= API 및 서비스 › 사용자 인증 정보 › OAuth 2.0 클라이언트 ID) › **「Web client (auto created by Google Service)」** › **승인된 리디렉션 URI › URI 추가** → `https://g9-crm.web.app/__/auth/handler` › 저장. (ERP 의 `https://g9-erp.web.app/__/auth/handler` 옆에 하나 더 — 지우지 않음.) 사이트 이름이 `g9auto-crm` 으로 정해졌으면 그 주소로 | 콘솔 | 5분~몇 시간 뒤 `bash g9-crm-kit/cloud/web_firebase.sh --check` → `Google 로그인 돌아오는 주소 등록됨`. 빠지면 로그인 때 Google 화면이 「Error 400: redirect_uri_mismatch」 |
| 3 | 휴대폰 · PC 브라우저에서 https://g9-crm.web.app → 「Google 계정으로 로그인」(승인자 = `APPROVERS` 계정) → 휴대폰은 **홈 화면에 추가**(iPhone Safari 공유 › 홈 화면에 추가 · Android Chrome ⋮ › 홈 화면에 추가) | 휴대폰 · PC | 위쪽에 `승인자` 표시 · 요약 탭 '접속' = `전용 주소 g9-crm.web.app — Google 로그인 · 승인자` |
| 4 | (직원이 생기면) `sudo g9crm web user add <Google 이메일> staff` — 보기만이면 `viewer` | CRM VM | `sudo g9crm web user list` |

```bash
rm -rf g9-crm-kit && tar xzf g9-crm-kit-v0.12.7.tgz && WEB_MODE=firebase APPROVERS="ariranginternational@gmail.com" WEBHOOK_MODE=cloudrun AAA_NORM_BUCKET=g9-g9auto-data AAA_VM=g9-collector bash g9-crm-kit/cloud/bootstrap.sh
```

- `APPROVERS` 는 처음 설치 때 붙인 값과 같게(여러 명이면 공백으로 — `APPROVERS="a@gmail.com b@gmail.com"`). 이 계정은 버킷 권한(Apps Script)과 전용 주소의 승인자를 함께 정합니다.
- 다음 실행부터는 `WEB_MODE` 를 빼도 켠 채입니다(VM 메타데이터 `g9-crm-web=firebase`). 끄려면 `WEB_MODE=off`.
- 비밀 값은 없습니다. Firebase 웹 설정의 API 키(`/__/firebase/init.json`)는 공개 값이고, 접근 토큰은 Cloud Shell 계정의 것을 그때그때 받아 찍지 않습니다.

### 만들어지는 것 (`cloud/web_firebase.sh` — 다시 실행해도 안전, 있는 것은 그대로 · 중계 · 화면은 새로 배포)

| 단계 | 자원 |
| --- | --- |
| ① 확인 | API `run` · `firebase` · `firebasehosting` · `identitytoolkit` · Firebase 가 켜졌는지 · Google 로그인 제공자(REST — 토큰은 명령 줄에 싣지 않음) — bootstrap 이 VM 을 만들기 **전에** |
| VM | 메타데이터 `g9-crm-web=firebase` · `g9-crm-web-project=<프로젝트>` → 설치가 `/etc/g9-crm/crm.env` 에 `CRM_WEB_PORT=8794` · `CRM_WEB_PROJECT` · `CRM_WEB_SITE` → `g9-crm-sync` 가 웹 API 를 함께 엶. DB 에 `021_web_users`(`crm_web_users`) |
| ② 계정 | 서비스 계정 `g9-crm-web`(Cloud Run 실행용 — **권한 없음** · 키 파일 없음) |
| ③ 방화벽 | `g9-crm-allow-web-run` — tcp:8794 ← 출발 태그 `g9-crm-web-run`(Cloud Run Direct VPC egress) → 대상 태그 `g9-crm`, 우선순위 800(차단 규칙 `g9-deny-ingress` 900 앞). VM 에 외부 IP · 공개 포트는 여전히 없음 |
| ④ 중계 | Cloud Run `g9-crm-api`(서울 · `caddy:2.11.2-alpine` · gen2 · min 0 · max 3 · 60초) — `/api/v1/*` 만 VM 내부 IP:8794 로(쿠키 지움 · 본문 64 KiB · VM 쪽 연결은 30초 쉬면 닫음 — VM 의 65초보다 먼저), 그 밖 404. 공개 호출(Hosting 이 부르므로 — 데이터는 토큰 없이는 안 나감). 다시 실행하면 **돌고 있는 이미지**로 다시 배포(`RELAY_IMAGE=` 로 바꿈), 다시 배포가 실패하면 돌고 있는 판을 두고 ⑤~⑦ 을 계속 |
| ⑤ 사이트 | Hosting 사이트 `g9-crm`(이름이 전역에서 쓰였으면 `g9auto-crm` — 끝의 `WEB_URL` 이 실제 주소, VM 메타데이터 `g9-crm-web-site`) · Authentication 승인 도메인에 `<사이트>.web.app` · `<사이트>.firebaseapp.com` |
| ⑥ 화면 | 키트에 든 화면(`cloud/web/dist` — 키트를 만들 때 `Index.html` + Firebase 로그인 모듈로 빌드, Cloud Shell 에서는 빌드 안 함) → Hosting 배포(`cloud/web/deploy_hosting.mjs` — Firebase CLI 없이 REST, 바뀐 파일만). `/api/**` → Cloud Run `g9-crm-api` |
| ⑦ 확인 | 화면 200 · `/__/firebase/init.json` 200(프로젝트 일치) · `POST /api/v1/me` 401(로그인 전 — 정상: Hosting → Cloud Run → VM 웹 API 까지 닿음) · 돌아오는 주소 등록 여부(로그인 시작 주소에 대한 accounts.google.com 의 응답으로 추정 — 안 됐으면 `WEB_RESULT=redirect-uri-needed` 와 콘솔 안내) |

### 계정 · 역할 (Q160 — 요청마다 DB 에서 읽음, 끄면 다음 요청부터 막힘)

| 역할 | 할 수 있는 것 |
| --- | --- |
| 승인자 `approver` | 모든 화면 · 모든 요청 — 발송 [승인] · [반려] 포함. **`APPROVERS`(bootstrap) 계정은 표 없이 승인자** |
| 직원 `staff` | 모든 화면 · 요청, 발송 승인 · 반려만 빼고(만든 초안은 발송 승인에 올라감 — 화면에 [승인] · [반려] 가 안 보이고 VM 도 거절) |
| 보기 전용 `viewer` | 보기만(요청을 보내지 않음 — 화면 위에 '보기 전용 계정' 줄) |

```bash
sudo g9crm web                                   # 켜짐 · 이 VM 의 웹 API(401 이 정상) · 인터넷 쪽 주소 · 계정 목록
sudo g9crm web user list                         # 계정 · 역할 · 켜짐 (설치 승인자는 '설치 승인자(APPROVERS)')
sudo g9crm web user add <Google 이메일> staff     # 더하기 · 역할 바꾸기 · 다시 켜기 (approver · staff · viewer)
sudo g9crm web user off <Google 이메일>           # 끄기 — 퇴사 · 휴대폰 분실 (설치 승인자도 전용 주소만 끌 수 있음 — Apps Script 는 APPROVERS)
sudo g9crm status                                # [전용 주소] 켬 — https://g9-crm.web.app · 웹 API :8794 열림 · …
```

- 어느 역할이든 화면에 보이는 개인정보(고객 이름 · 대화 · ERP 바이어의 전체 번호 — Q91)는 봅니다. 등록되지 않은 Google 계정 · 끈 계정은 「등록되지 않은 Google 계정입니다」 · 「사용 중지된 계정입니다」로 막히고 자료는 한 줄도 나가지 않습니다.
- 같은 프로젝트(`g9auto`)라 ERP 사이트에서 로그인한 토큰도 서명은 맞지만, 들어오는 계정은 이 표가 정합니다(ERP 직원으로 등록됐다고 CRM 에 들어오지 않음).
- 승인해도 발송은 지금처럼 VM 설정(`WA_SEND_ENABLED` · `TG_SEND_ENABLED`)과 관문(24시간 창 · 동의 · 계좌 확인)을 따릅니다. 요청 기록의 `actor` 는 토큰이 증명한 계정, `via: "web"` 이 남습니다.

### 보안 메모

- 화면 파일(정적)은 누구나 받을 수 있지만 자료가 없습니다. 자료는 `/api` 뿐이고, VM 이 **토큰을 맨 먼저** 확인합니다(실패하면 DB 를 읽기 전에 401 · 403). 잘못된 토큰이 이어지면 그 401 답만 늦춥니다(최대 3초 · 한 번에 8개까지 — 로그인한 사용자는 기다리지 않음). 같은 실패(상태 · 이유)는 1분에 5줄과 '나머지는 세기만 함' 한 줄까지만 로그에 남기고, 빠진 개수는 그다음 같은 줄에 붙입니다.
- 모든 답에 `Cache-Control: no-store`(Hosting CDN 에 남지 않음). 식별자(요청 번호 · VIS · 작업 번호)는 주소가 아니라 POST 본문에 — Cloud Run 요청 로그에는 `/api/v1/state` 같은 경로 · 상태 코드만 남습니다. VM 로그에도 경로 · 상태 · 까닭 코드만(토큰 · 이메일 · 본문 없음).
- 화면은 외부 스크립트를 싣지 않습니다(로그인 모듈도 같은 출처 — 키트를 만들 때 묶음). CSP: 스크립트 = 같은 출처 + `apis.google.com`(Firebase 로그인), 연결 = 같은 출처 + Google 로그인 API, 인라인 스크립트 · 스타일 없음. 머리글: `X-Frame-Options SAMEORIGIN` · `Cross-Origin-Opener-Policy same-origin-allow-popups` · `nosniff` · `Referrer-Policy no-referrer` · `X-Robots-Tag noindex`.
- 실제 Google 계정 로그인은 운영자의 첫 배포에서 확인합니다(이 저장소의 시험은 가짜 Google 키 · 가짜 로그인 · 가짜 Hosting API).

### 화면에 나오는 것 → 할 일

| 화면 | 원인 · 할 일 |
| --- | --- |
| Google 화면 「Error 400: redirect_uri_mismatch」 | 운영자 할 일 2번(돌아오는 주소 등록)이 아직 — 등록 뒤 5분~몇 시간 |
| 「등록되지 않은 Google 계정입니다」 | 그 계정이 승인자(`APPROVERS`)도 아니고 표에도 없음 — `sudo g9crm web user add <이메일> staff`. 다른 계정으로 들어가려면 「다른 계정으로 — 로그아웃」 |
| 「사용 중지된 계정입니다」 | `web user off` 한 계정 — 다시 켜기: `sudo g9crm web user add <이메일> <역할>` |
| 「Firebase 설정(/__/firebase/init.json)을 읽지 못했습니다」 | 이 프로젝트에 Firebase 웹 앱이 없음 — `web_firebase.sh --check` 의 init.json 줄 · Firebase 콘솔 › 프로젝트 설정 › 내 앱(ERP 가 만든 웹 앱이 있으면 그대로) |
| 「불러오지 못했습니다 — 서버 오류(502)」 | Cloud Run 이 VM 에 닿지 못함 — `sudo g9crm web`(이 VM 의 웹 API 401 인지) · 방화벽 `g9-crm-allow-web-run` · `sudo g9crm log sync` |
| 「공개 키(JWKS)를 받지 못했습니다」 | VM 이 Google 의 공개 키를 받지 못함(인터넷 · Cloud NAT) — 잠시 뒤 다시, 이어지면 `sudo g9crm log sync` |

### 끄기 · 지우기

끄기는 설치 때와 **같은 줄**에 `WEB_MODE=off` 만 바꿔서(`APPROVERS` · `AAA_NORM_BUCKET` · `AAA_VM` 을 빼면 그 설정도 바뀝니다 — 3장 '다시 실행'):

```bash
rm -rf g9-crm-kit && tar xzf g9-crm-kit-v0.12.7.tgz && WEB_MODE=off APPROVERS="ariranginternational@gmail.com" WEBHOOK_MODE=cloudrun AAA_NORM_BUCKET=g9-g9auto-data AAA_VM=g9-collector bash g9-crm-kit/cloud/bootstrap.sh
# ↑ VM 웹 API 닫음(전용 주소의 /api 는 502 · Apps Script 화면은 그대로) — 아래는 자원까지 지울 때
gcloud run services delete g9-crm-api --region asia-northeast3
gcloud compute firewall-rules delete g9-crm-allow-web-run
# Hosting 사이트: Firebase 콘솔 › Hosting › g9-crm › 사이트 사용 중지 · 서비스 계정 g9-crm-web 은 권한이 없어 남겨도 됨
```

**월 비용 어림** — 0원 근처(ERP 와 같음): Hosting 무료 범위(화면 약 0.6 MB — 처음 받은 뒤 캐시, 상태는 바뀐 파일만 압축해 받음) · Cloud Run min 0(요청 있을 때만, 월 무료 사용량 안) · Firebase Auth Google 로그인 무료 범위 · Direct VPC egress(같은 리전 내부).
