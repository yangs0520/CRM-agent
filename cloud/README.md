# G9 CRM 클라우드 — 설치 · 운영 안내 (키트 v0.7.1)

내부 매입 검토용 — 외부 공유 금지.

요청(2026-10-11): ① GCP 에 VM 인스턴스 만들기 ② Apps Script URL 만들기. 답: VM 은 **CRM VM + MQ VM 둘 다**, Apps Script 는 **CRM 화면**(휴대폰 · PC 에서 메시지 로그와 발송 승인). 근거와 결정 표: `PRD.md` §3 D16.

이 키트는 사용자가 직접 실행합니다. 키트를 만든 세션은 GCP 자격 증명이 없어 아무것도 만들지 않았고, Apps Script 도 배포하지 않았습니다. 웹 앱 URL 은 아래 4장대로 배포하면 나옵니다.

| 반영 | 내용 |
| --- | --- |
| ① VM 인스턴스 | `bootstrap.sh` 한 번으로 서비스 계정 2개 · 버킷 · Cloud NAT · 방화벽 · VM 2대(`g9-crm` · `g9-mq`)를 만들고 설치까지 합니다 |
| ② Apps Script URL | `cloud/apps_script/` 의 파일 3개를 script.google.com 에 붙여넣고 웹 앱으로 배포 → `…/exec` 주소 |

### v0.7.1 — v0.7.0(새 디자인 · 거래 진행)과 v0.6.2 · v0.6.3(웹 게시 인계 · 웹 시안)을 합침 (2026-10-12)

두 갈래에서 따로 나온 키트를 하나로 합친 판입니다. 기능은 아래 v0.7.0 · v0.6.3 · v0.6.2 절 그대로이고 새 기능은 없습니다. 근거: `PRD.md` §3 D22(v1.19) · D26(v1.30) · D27(v1.31).

| 지금 설치된 판 | 할 일 (자세히는 9장 "업데이트") |
| --- | --- |
| v0.7.0 | 이 키트로 `bootstrap.sh` 다시 실행 → 마이그레이션 `012_web_posts` · `013_web_drafts`, MQ `/studio`, 서비스 `g9-crm-web-posts` · `g9-crm-studio` 가 더해짐. Apps Script 는 그대로(`crm-0.7.0`) |
| v0.6.3 · v0.6.2 | 이 키트로 `bootstrap.sh` 다시 실행 → 마이그레이션 `007_deals` 가 더해짐. Apps Script 는 새 판(`crm-0.7.0`)으로 다시 붙여넣기 |
| v0.6.1 이하 · 처음 | 이 키트로 `bootstrap.sh`(2장) |

- **마이그레이션 번호:** `007_deals`(v0.7.0)와 `012_web_posts`(v0.6.2)는 두 갈래에서 같은 번호로 나왔습니다. 둘 다 이름 그대로 둡니다 — 적용 기록이 이름 전체로 남으므로 어느 판에서 올리든 없는 것만 적용됩니다(시험: v0.6.3 DB → `007_deals`, v0.7.0 DB → `012_web_posts` · `013_web_drafts`).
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
| ⑦ 8단계 | `draft.request` → `draft.started` → `data.request` → `data.ready` → `data.received` → `draft.ready` → (`crmApproveDraft`) → `draft.released`. 새 서비스 `g9-crm-studio` 가 STUDIO 알림을 받아 시안 상태를 옮기고, 못 보낸 요청 · 배포 알림을 다시 보냄(18장) |
| ⑧ K Car · 오토벨만 | KOLON 회차 폴더(KOLON · 코오롱 · 오토허브)와 K Car · 오토벨로 알아볼 수 없는 회차 폴더는 CRM 이 요청 단계에서 거절(약관 제14조). 수집기 · 웹 계약도 거절. 1:1 발송도 같음: METHOD 3 발송 계획에 KOLON 출품을 넣지 않고(추천이 KOLON 뿐이면 영업 담당자 `KOLON_ONLY`), KOLON 출품이 든 계획은 승인할 수 없음 |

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
  │  g9-crm-wa-*   WhatsApp 웹훅 · 수신 (자격 증명을 넣을 때 켬)                   │
  │                         └──────── amqps 5671 (같은 서브넷만) ────────┘          │
  │ g9-collector (AUTO AUCTION ANALYSIS, 이미 있음)                                │
  │   ├ 버킷 g9-g9auto-data/norm/ ── (AAA_NORM_BUCKET 을 줄 때만) g9-crm 이 읽기만 │
  │   ├ 탐색 worker ── amqps 5671 → g9-mq (aaa 계정, AAA 쪽이 만듦)                 │
  │   └ X5 :8095 ◀── http · ID 토큰 ── g9-crm (AAA_VM 을 줄 때만, 태그 g9-aaa)     │
  │ g9-studio (STUDIO VM, Catalogue-STUDIO 키트) ── amqps 5671 /studio (studio 계정) │
  └──── 나가는 연결: Cloud NAT g9-nat (apt · nodejs.org · Claude API · Meta · G9 웹 함수) ┘
```

| 종류 | 이름 | 설정 |
| --- | --- | --- |
| API | compute · storage · iam · logging · monitoring · iap | 이미 켜져 있으면 그대로 |
| 서비스 계정 | `g9-crm-vm@<프로젝트>.iam.gserviceaccount.com` | 프로젝트: `roles/logging.logWriter` · `roles/monitoring.metricWriter`. CRM 버킷에만 `roles/storage.objectAdmin`(`AAA_NORM_BUCKET` 을 주면 AAA 버킷 `norm/` 읽기도). 기본 Compute 계정은 쓰지 않음 |
| 서비스 계정 | `g9-mq-vm@<프로젝트>.iam.gserviceaccount.com` | `roles/logging.logWriter` · `roles/monitoring.metricWriter` 만 |
| 버킷 | `gs://g9-crm-data-<프로젝트>` (`BUCKET=` 로 바꿈) | 서울(asia-northeast3) · 균일 버킷 수준 접근 · 공개 접근 방지 · 소프트 삭제 끔 · `requests/` 30일 뒤 삭제. 경매 데이터 버킷 `g9-g9auto-data` 와 따로 — 고객 데이터가 경매 데이터와 섞이지 않음 |
| 버킷 권한 | (실행할 때마다 이 목록으로 되돌림) | `g9-crm-vm` = `roles/storage.objectAdmin` · 승인자 계정 = `roles/storage.objectUser` · 프로젝트 소유자 = 관리(`legacyBucketOwner` · `legacyObjectOwner`). 기본 정책의 프로젝트 **편집자 · 뷰어** 권한은 뺌 — 수집기 VM(기본 Compute 서비스 계정, 프로젝트 편집자)은 이 버킷을 읽지도 쓰지도 못함 |
| Cloud Router · NAT | `g9-router` · `g9-nat` (asia-northeast3) | 외부 IP 없는 VM 의 나가는 연결. default 서브넷에만 적용 |
| 방화벽 | `g9-allow-iap-ssh` (우선순위 800) | 들어옴 tcp:22 ← 35.235.240.0/20(IAP) → 태그 `g9-crm`, `g9-mq` |
| 방화벽 | `g9-allow-amqps` (800) | 들어옴 tcp:5671 ← 서울 default 서브넷 범위 → 태그 `g9-mq` |
| 방화벽 | `g9-deny-ingress` (900, 차단) | 들어옴 전부 ← 0.0.0.0/0 → 태그 `g9-crm`, `g9-mq`. default VPC 의 `default-allow-ssh`(0.0.0.0/0) · `default-allow-internal`(10.128.0.0/9, 모든 포트) · icmp · rdp(우선순위 65534)보다 앞서서, 위 허용 규칙만 닿게 함 |
| VM | `g9-crm` | e2-medium(`CRM_MACHINE=`) · Debian 12 · pd-balanced 20GB · 태그 `g9-crm` · 외부 IP 없음 · 보안 부팅 · vTPM · 무결성 모니터링 · 서비스 계정 `g9-crm-vm` |
| VM | `g9-mq` | e2-small(`MQ_MACHINE=`) · Debian 12 · pd-balanced 10GB · 태그 `g9-mq` · 외부 IP 없음 · 서비스 계정 `g9-mq-vm` |
| (선택) AAA 읽기 | AAA 버킷(`AAA_NORM_BUCKET=`, 예 `g9-g9auto-data`)에 바인딩 하나: `g9-crm-vm` = `roles/storage.objectViewer` + IAM 조건 `g9-crm-aaa-norm-read` | `AAA_NORM_BUCKET` 을 줄 때만. `norm/` 아래 객체 읽기와 `norm/` 으로 시작하는 목록만(14장). 그 버킷의 다른 바인딩은 바꾸지도 지우지도 않음. 균일한 버킷 수준 액세스가 꺼진 버킷이면 아무것도 바꾸지 않고 멈춤 |
| (선택) X5 | 방화벽 `g9-allow-x5`(800, tcp:8095 ← 태그 `g9-crm` → 태그 `g9-aaa`) · AAA VM 에 태그 `g9-aaa` · CRM VM 메타데이터 `g9-crm-x5-url` | `AAA_VM=<AAA VM>` 을 줄 때만(`X5_PORT` 기본 8095 · `AAA_ZONE` 기본 asia-northeast3-a). 바꾸기 전에 AAA VM 이 있는지 보고, 없으면 아무것도 바꾸지 않고 멈춤. AAA VM 의 다른 설정 · 서비스 계정 · 디스크는 그대로(16장) |
| (선택) 웹훅 | 고정 IP `g9-crm-ip` · 방화벽 `g9-allow-https`(800, tcp:443 ← 0.0.0.0/0 → 태그 `g9-crm-web`) | `WEBHOOK_HOST=<도메인>` 을 줄 때만. 없으면 외부에 아무것도 열지 않음(10장). 외부 IP 에서 닿는 것은 443 뿐(SSH 22 는 `g9-deny-ingress` 가 막음) |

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
| `/studio` (웹 시안, v0.6.3) | `crm` | `^$` · `^studio\.flow$` · `^crm\.studio$` — topic 쓰기 `^(draft\.request\|draft\.released)$` |
| `/studio` | `aaa` | `^$` · `^studio\.flow$` · `^aaa\.studio$` — topic 쓰기 `^data\.ready$` |
| `/studio` | `studio`(STUDIO VM) | `^$` · `^studio\.flow$` · `^studio\.in$` — topic 쓰기 `^(draft\.started\|data\.request\|data\.received\|draft\.ready\|draft\.failed)$`. `/vector` · `/crm` 권한 없음 |

미리 만드는 것(`/vector`): 교환기 `aaa.search`(direct) · `vector.control`(topic) · `dlx.vector`(direct), 큐 `crm.search.reply`(죽은 편지 → `dlx.vector`) · `crm.search.reply.dlq` · `aaa.search.dlq`. 출시본별 큐 `aaa.search.<release_id>.*` 는 AUTO AUCTION ANALYSIS 탐색 worker 가 나중에 만듭니다.

미리 만드는 것(`/studio`, v0.6.3 — 계약 `g9-studio/1`): 교환기 `studio.flow`(topic) · `dlx.studio`(direct), 큐 `studio.in`(`draft.request` · `data.ready` · `draft.released`) · `aaa.studio`(`data.request` · `data.received`) · `crm.studio`(`draft.started` · `data.received` · `draft.ready` · `draft.failed`) — 셋 다 죽은 편지 → `dlx.studio` → `<큐>.dlq`. 세 계정 모두 선언 권한이 없어(`configure '^$'`) 클라이언트는 passive 로 확인만 하고, topic 권한 때문에 자기 몫이 아닌 종류를 보내면 브로커가 채널을 닫습니다(403).

| CRM 서비스 | 하는 일 | 켜짐 |
| --- | --- | --- |
| `g9-crm-admin` | 관리 화면 `crm admin --host 127.0.0.1 --port 8765` — v0.6.3 부터 `mq.env` · `web.env` 도 읽음(웹 시안 요청 · 승인) | 설치 때 |
| `g9-crm-sync` | 버킷 다리 `crm cloud-sync --interval 30` | 설치 때 |
| `g9-crm-wa-webhook` | WhatsApp 웹훅 `crm wa-webhook --host 127.0.0.1 --port 8790` | `sudo g9crm cred set wa` 뒤 |
| `g9-crm-wa-worker` | 수신함 → 고객 · 메시지 로그 · 문의 `crm wa-worker --interval 5` | `sudo g9crm cred set wa` 뒤 |
| `g9-crm-web-posts` | 웹 게시 인계 `crm web-posts --interval 60` — 웹 플랫폼의 WhatsApp 게시 → 발송 승인 대기(17장) | `sudo g9crm cred set web` 뒤 |
| `g9-crm-studio` | 웹 시안 `crm studio events --interval 30` — MQ `/studio` 의 `crm.studio`(STUDIO 알림) → 시안 상태, 못 보낸 `draft.request` · `draft.released` 다시 보내기(18장) | MQ 접속 정보가 들어올 때(bootstrap) |

모든 서비스는 로그인 없는 계정 `g9crm` 으로 돌고, 시스템을 읽기 전용으로 봅니다(`ProtectSystem=strict` · `ProtectHome` · `PrivateTmp` · `NoNewPrivileges` 등). 발송은 `WA_SEND_ENABLED=false` — 아무것도 보내지 않습니다.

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
| (선택) 웹훅 고정 IP 사용 중 | + 약 US$4 |

Apps Script 는 Google 계정 무료 한도 안에서 돌아갑니다. 화면이 열려 있을 때만 30초마다 버킷을 읽습니다(창을 내리면 멈춤).

## 3. 설치 (Cloud Shell)

준비: 프로젝트 소유자 계정(ariranginternational@gmail.com)으로 [Cloud Shell](https://shell.cloud.google.com) 을 엽니다. 결제 계정이 연결되어 있어야 합니다.

1. 프로젝트 고르기 (처음 한 번)
   ```bash
   gcloud config set project g9auto
   ```
2. Cloud Shell 메뉴 **⋮ → 업로드** 로 `g9-crm-kit-v0.7.1.tgz` 를 올립니다.
3. 풀고 실행
   ```bash
   rm -rf g9-crm-kit && tar xzf g9-crm-kit-v0.7.1.tgz && bash g9-crm-kit/cloud/bootstrap.sh
   ```
4. 10~20분 걸립니다(MQ 3~5분, CRM 5~10분). 설치는 VM 안의 systemd 작업(`g9-mq-setup` · `g9-crm-setup`)으로 돌아서, Cloud Shell 이 끊겨도 계속됩니다. 같은 명령을 다시 실행하면 이어서 봅니다.
5. 끝에 이렇게 나오면 성공입니다.
   ```
   == 완료 — v0.7.1 crm-ok mq-ok
   버킷 이름: g9-crm-data-g9auto   (Apps Script 화면 Code.gs 의 BUCKET 에 넣을 값 …)
   관리 화면(VM 안에서만 열림 — gcloud 가 깔린 PC 에서):
     gcloud compute ssh g9-crm --zone asia-northeast3-a --tunnel-through-iap -- -L 8765:127.0.0.1:8765
   문의·검색: AAA 시험 대역 — gs://g9-g9auto-data/norm/ 의 최근 날짜로 검색(문장 임베딩 아님 · 발송 없음)
   X5 출품 조회: http://g9-collector.asia-northeast3-a.c.g9auto.internal:8095 — AAA 쪽 X5 서비스(docs/AAA_X5_HTTP.md)가 생긴 뒤 CRM VM 에서 sudo g9crm x5-check
   AAA 검색(MQ): AAA 탐색 worker(docs/AAA_MQ_WORKER.md)가 생긴 뒤 CRM VM 에서 sudo g9crm mq-check — 그 전에는 위의 시험 대역(또는 연결 전)으로 답함
   웹 시안(MQ /studio): 관리 화면 '웹 시안'에서 요청 · 승인 — 확인: CRM VM 에서 sudo g9crm studio-sync · sudo g9crm status 의 [웹 시안] 줄
   다음: CRM 가상 머신에 접속해 자격 증명을 등록하세요 — 아직 없는 것: anthropic wa web
   ```
   (`AAA_NORM_BUCKET` 없이 실행했으면 `문의·검색: AAA 연결 전 — …`, `AAA_VM` 없이 실행했으면 `X5 출품 조회: 끔 — …`)

순서: API → (AAA 버킷 확인) → (AAA VM 확인) → 서비스 계정 · 권한 → 버킷 · 버킷 권한 → (AAA `norm/` 읽기 권한) → NAT · 방화벽(+ `g9-allow-x5`) → VM 2대 → (AAA VM 태그 `g9-aaa`) → MQ 설치 → CRM 설치 → MQ 접속 정보 옮기기 → 버전 확인.

**문의·검색 시험 대역 · X5 를 켜려면** (권장 — 14장 · 16장): 3번 명령 앞에 `AAA_NORM_BUCKET=g9-g9auto-data AAA_VM=g9-collector` 를 붙입니다.
```bash
rm -rf g9-crm-kit && tar xzf g9-crm-kit-v0.7.1.tgz && AAA_NORM_BUCKET=g9-g9auto-data AAA_VM=g9-collector bash g9-crm-kit/cloud/bootstrap.sh
```

**버킷 권한.** 버킷에 닿는 것은 CRM VM 서비스 계정 · 승인자 계정 · 프로젝트 소유자뿐입니다. 프로젝트 수준에서 저장소 역할(`roles/storage.*`)을 받은 계정이 있으면 이 버킷에도 닿으므로 bootstrap 이 `!! 프로젝트 수준 저장소 권한이 …` 로 알립니다 — 필요 없는 것이면 IAM 콘솔에서 빼세요(bootstrap 은 프로젝트 IAM 을 바꾸지 않음).

**MQ 접속 정보 옮기기.** CRM 이 쓸 MQ 계정 · 비밀번호 · CA 인증서는 MQ VM 에서 CRM VM 으로 바로 넘어갑니다(`sudo g9mq cred export crm` 의 출력 → `sudo g9crm cred import-mq` 의 입력). Cloud Shell 화면에도 파일에도 남지 않습니다. 저장 위치: `/etc/g9-crm/mq-ca.pem` · `/srv/g9-crm/.creds/mq.env`(`CRM_AMQP_URL` = `/vector`, `CRM_AMQP_URL_CRM` = `/crm`, `CRM_STUDIO_AMQP_URL` = `/studio`(v0.6.3), `CRM_AMQP_CA`). v0.5.0 부터 `g9-crm-sync` 가 `/vector` 주소로 AAA 검색을, v0.6.3 부터 `g9-crm-studio` · 관리 화면이 `/studio` 주소로 웹 시안을 주고받습니다(15장 · 18장, 저장 뒤 세 서비스를 다시 시작). `/crm` 주소는 아직 쓰지 않습니다. `import-mq` 는 `crm` 계정 정보만 받습니다(`aaa` · `studio` 는 거절 — 그 VM 들로 따로).

**승인자.** Apps Script 화면에서 승인할 수 있는 Google 계정은 기본으로 **Cloud Shell 계정**(`gcloud config get-value account`)입니다. VM 메타데이터 `g9-crm-approvers` 를 거쳐 `/etc/g9-crm/crm.env` 의 `CRM_CLOUD_APPROVERS` 에 들어가고, 같은 계정에 버킷 `roles/storage.objectUser` 를 줍니다.

### 기본값 바꾸기 (선택)

명령 앞에 붙입니다. 예: `APPROVERS="a@gmail.com b@gmail.com" bash g9-crm-kit/cloud/bootstrap.sh`

| 변수 | 기본값 | 뜻 |
| --- | --- | --- |
| `CRM_MACHINE` | `e2-medium` | CRM VM 기종 (새로 만들 때만) |
| `MQ_MACHINE` | `e2-small` | MQ VM 기종 (새로 만들 때만) |
| `BUCKET` | `g9-crm-data-<프로젝트>` | 버킷 이름 (63자까지) |
| `APPROVERS` | Cloud Shell 계정 | 승인자 Google 계정, 공백 또는 쉼표로 여럿 |
| `WEBHOOK_HOST` | 없음 | WhatsApp 웹훅 도메인 (10장) |
| `AAA_NORM_BUCKET` | 없음 | AUTO AUCTION ANALYSIS 버킷(예 `g9-g9auto-data`) — 문의·검색 시험 대역 · MQ 대신 경로. `norm/` 읽기만 줌 (14장) |
| `AAA_VM` | 없음 | AUTO AUCTION ANALYSIS 가상 머신(예 `g9-collector`) — X5 출품 조회. 그 VM 에 태그 `g9-aaa` 만 더함 (16장) |
| `X5_PORT` · `AAA_ZONE` | `8095` · `asia-northeast3-a` | X5 포트 · AAA VM 영역 (`AAA_VM` 과 함께) |
| `PROJECT` | `gcloud config` 의 프로젝트 | 다른 프로젝트에 설치할 때 |

### 다시 실행

- 있는 것(서비스 계정 · 버킷 · 방화벽 · VM · DB · 비밀번호 · 인증서 · 자격 증명)은 그대로 두고 코드와 설정만 다시 설치합니다.
- **승인자 · 웹훅 도메인 · AAA 버킷은 실행할 때마다 다시 씁니다.** 다른 계정으로 Cloud Shell 을 열었거나 웹훅 · 시험 대역을 켜 둔 상태라면 `APPROVERS=` · `WEBHOOK_HOST=` · `AAA_NORM_BUCKET=` 를 처음과 같게 붙이세요. `AAA_NORM_BUCKET` 없이 다시 실행하면 VM 은 "AAA 연결 전" 으로 돌아갑니다(AAA 버킷에 준 읽기 권한은 남음 — 빼는 명령은 14장).
- MQ 접속 정보를 옮기지 못했다는 줄이 나오면 다시 실행하면 됩니다.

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
8. 확인: 주소 뒤에 `?diag` 를 붙여 엽니다(`…/exec?diag`). 버킷 **연결됨**, 상태 파일 5개(`summary` · `messages` · `approvals` · `inquiries` · `customers`)의 시각, `crm-0.7.0` 이 보이면 됩니다.

- **배포하는 Google 계정 = 승인자 계정이어야 합니다.** "실행 사용자 나 · 액세스 나만" 이라 요청의 `actor` 는 늘 배포한 계정입니다. Cloud Shell 과 다른 계정으로 배포했다면 `APPROVERS="그 계정"` 을 붙여 bootstrap 을 다시 실행하세요. 아니면 VM 이 모든 요청을 "승인 권한이 없는 계정입니다" 로 거절합니다.
- 버킷 권한은 `APPROVERS` 의 계정마다 bootstrap 이 줍니다(`roles/storage.objectUser`). 손으로 더한 버킷 권한은 bootstrap 을 다시 실행하면 지워지니, 계정을 바꿀 때는 `APPROVERS=` 로 다시 실행하세요.
- **갱신:** 새 `Code.gs` · `Index.html` 을 붙여넣고(`Code.gs` 맨 위 `BUCKET` 은 내 버킷 이름으로 다시) 저장 → **배포 관리 → 연필 → 버전: 새 버전 → 배포**. 새 배포를 만들면 주소가 바뀝니다. `appsscript.json` 은 v0.5.0 에서도 바뀌지 않았고, v0.6.2 · v0.6.3 는 Apps Script 파일을 하나도 바꾸지 않았습니다(`crm-0.5.0` 그대로).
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

30초마다 새로 읽습니다. 읽는 사이에 VM 이 파일을 새로 올렸거나 읽기가 잠시 실패하면 보던 내용을 그대로 두고 다음 갱신 때 다시 읽습니다(쓰던 글은 그대로). 요청을 보내면 위 막대에 "VM 처리 대기 n건", 처리되면 아래에 짧은 알림. 메모는 200자까지(VM 이 기록에 남기는 길이), [승인 요청] 메시지는 1,000자까지입니다. 외부 스크립트 · 글꼴 · 그림 주소를 쓰지 않습니다(로고도 화면 파일 안에).

## 5. 자격 증명 등록 (CRM VM)

```bash
gcloud compute ssh g9-crm --zone asia-northeast3-a --tunnel-through-iap
sudo g9crm cred status            # db · anthropic · wa · mq 있음/없음 (값은 표시하지 않음)
sudo g9crm cred set anthropic     # 회사 Claude API 키 (화면에 안 보임) → 키 지문 고정
sudo g9crm cred set wa            # WhatsApp(Meta) 값 5개 (화면에 안 보임) → 웹훅 · 수신 서비스 켬
sudo g9crm cred set web           # 웹 플랫폼 함수 주소 · CRM_WEBHOOK_SECRET (화면에 안 보임) → 웹 게시 인계 서비스 켬 (15장)
```

| 항목 | 넣는 값 | 저장 | 그 뒤 |
| --- | --- | --- | --- |
| `db` | 설치가 만듦(DB `crm` · 계정 `crm` · 무작위 비밀번호) | `.creds/db.env` (`CRM_DATABASE_URL`) | — |
| `anthropic` | `sk-ant-…` 키 | `.creds/anthropic.env` | `crm llm-pin --env ANTHROPIC_API_KEY --save` 로 키 지문(SHA-256)을 DB 에 고정. 다른 키는 거부됨 |
| `wa` | 앱 시크릿 · 웹훅 확인 토큰(직접 정함, 16자 이상) · 전화번호 ID · WABA ID · 접근 토큰 | `.creds/wa.env` | `g9-crm-wa-webhook` · `g9-crm-wa-worker` 켬. `WA_SEND_ENABLED=false` 그대로 |
| `mq` | bootstrap 이 옮김(`g9mq cred export crm` → `g9crm cred import-mq`) | `.creds/mq.env`(`/vector` · `/crm` · `/studio` 주소 · CA 경로) · `/etc/g9-crm/mq-ca.pem` | `g9-crm-sync`(AAA 검색) · `g9-crm-studio`(웹 시안) · `g9-crm-admin`(시안 요청) 다시 시작 |
| `web` | 웹 함수 주소(`https://asia-northeast3-<프로젝트>.cloudfunctions.net`) · `CRM_WEBHOOK_SECRET`(웹 쪽 Secret Manager 와 같은 값, 32자 이상, 끝 줄바꿈 없이 — 15장) | `.creds/web.env`(+ 승인 방식 `CRM_WEB_POSTS_APPROVAL`, 기본 crm) | `g9-crm-web-posts` 켬 · `g9-crm-admin` 다시 시작(웹 시안 승인 `crmApproveDraft` 도 같은 주소 · 비밀 값). 비밀 값은 화면에 띄우지 말고 파이프로: `{ echo <함수 주소>; gcloud secrets versions access latest --secret CRM_WEBHOOK_SECRET --project <웹 프로젝트>; } \| sudo g9crm cred set web` |

키 · 토큰은 채팅이나 문서에 붙여넣지 말고 이 명령으로만 넣으세요. 값은 root 만 읽는 파일에 있고 화면 · 로그에 나오지 않습니다.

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
- 승인해도 `WA_SEND_ENABLED=false` 라 고객에게 나가지 않습니다. 발송기는 아직 없습니다.
- **웹 게시 인계 발송**(17장)도 같은 카드로 나옵니다: 고객 문의 칸은 `—`, 고객에게 갈 메시지는 광고 문구 그대로, 내부 확인에 "웹 게시 인계 — 사이트 · 릴리스 · 게시", 페이지 주소, 승인 방식, 템플릿 필요. 승인 방식이 web-key 면 VM 이 `web-key:g9-promo/<릴리스>` 로 미리 승인해 카드가 나오지 않습니다(수신 동의를 철회한 고객 몫은 자동 반려).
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
| `state/messages.json` | VM | 최근 14일 · 최대 2,000건. 본문은 **가린 사본**(이메일 · 전화 · 카드 · 신분증 · 차량번호 · 계정 · 고객 이름 가림), 번호는 끝 4자리만. 원문은 DB 밖으로 나가지 않음 |
| `state/approvals.json` | VM | 승인 대기(고객에게 나갈 메시지 그대로 + 내부 표) · 최근 결정 20건 |
| `state/inquiries.json` | VM | 문의·검색: 최근 14일 문의(최대 300건) + 문의 시험 20건. 문의마다 가린 본문 · 이름 + 끝 4자리 · 입력 값 · AAA 반환 값(실제 문의는 결과 10대까지, 시험은 30대까지). 차량은 승인 카드에 나오는 것만(VIS · 차종·세대 › 하위군 · 9종 · 경매장 · 회차 · 출품번호 · 내부 가격) — 출품 키 · AAA 노드 키 · VIS 밖의 VIN · 차량번호 없음 |
| `state/customers.json` | VM | (v0.7.0) 대화 · 고객 로그 · 거래 진행: 최근 활동 고객 500명까지(14일 안 메시지 · 문의 · 메모, 진행 · 보류 중이거나 90일 안에 바뀐 거래, 승인 대기 발송) — 이름 + 끝 4자리 · 국가 · 언어 · 등록일 · 24시간 창(마지막 WhatsApp 메시지 시각) · 동의 · 메시지 수 / 거래(14단계 · 상태 · 금액 — 내부 값) · 거래 기록(거래당 60건) · 메모(고객당 20건) · CRM 이 쓴 메시지(고객당 20건, 고객에게 나갈 글 그대로) |
| `state/tests/<id>.json` | VM | 문의 시험 결과 하나(`getTest`). VM 이 최근 20건만 남기고 지움 |
| `requests/<id>.json` | Apps Script | `DISPATCH_APPROVE` · `DISPATCH_REJECT` · `MESSAGE_RELABEL` · `MESSAGE_STATE` · `INQUIRY_TEST`(문의 2,000자까지 · 날짜 선택) · `DEAL_CREATE` · `DEAL_STAGE` · `DEAL_EDIT` · `CUSTOMER_NOTE` · `MESSAGE_DRAFT`(1,000자까지), 계정 · 시각 · 메모(200자까지, 넘으면 화면 · VM 모두 거절). 같은 이름이 있으면 쓰지 않음. `INQUIRY_TEST` 는 쓴 그대로의 문의가 들어 있어, VM 이 답을 올린 뒤 지움 |
| `requests/<id>.done.json` | VM | `ok` · `error`(한국어) · 시각, 문의 시험이면 `result`(= `state/tests/<id>.json`) |

상태 파일은 내용(만든 시각 제외)이 바뀔 때만 다시 올립니다. `requests/` 는 30일 뒤 자동으로 지워집니다. 버킷의 소프트 삭제(기본 7일 복구 사본)는 꺼 두어, 덮어쓴 상태 파일 · 지운 요청이 복구 사본으로 남지 않습니다. 동기화 로그는 건수만 남깁니다(이름 · 본문 · 번호 없음):
`cloud-sync requests=1 ok=1 rejected=0 deferred=0 uploaded=approvals,summary pending_approvals=0 messages=37 inquiries=12 customers=9 deals=4 auto_moves=0`

## 7. 일상 명령

Cloud Shell 에서 VM 에 들어가기: `gcloud compute ssh g9-crm --zone asia-northeast3-a --tunnel-through-iap` (MQ 는 `g9-mq`).

| CRM VM (`sudo g9crm …`) | 하는 일 |
| --- | --- |
| `status` | 서비스 · 버킷 · 승인자 · **MQ 검색**(연결 상태 · release · 마지막 답 · 쉼 · 최근 오류) · AAA norm/ · **X5**(주소 · 마지막 성공) · 웹 게시 인계(켜짐 · 승인 방식 / 꺼짐) · **웹 시안**(MQ `/studio` 상태 · 받음 · 형식 오류 · 상태별 건수 · 승인 가능 여부) · 발송 설정 · 자격 증명 · 마지막 동기화 · 키트 · Node |
| `mq-check [--release R] [--lane batch]` | MQ 왕복 시험 한 번 → "AAA worker 가 N ms 에 답했습니다" / "AAA worker 없음" / "답이 없습니다"(15장) |
| `x5-check ['<lot_key>' …]` | X5 조회 한 번(키 없이는 시험 키 — "없음 1" 이 정상, 16장) |
| `log [admin\|sync\|wa-webhook\|wa-worker\|web-posts\|studio]` | 로그 실시간(Ctrl+C), 없으면 전부 |
| `restart` | 켜진 서비스 다시 시작 |
| `cred status` · `cred set anthropic` · `cred set wa` · `cred set web` | 5장 |
| `web-approval [crm\|web-key]` | 웹 게시 인계의 승인 방식 보기 · 바꾸기(새로 받는 게시부터) — 17장 |
| `web-sync` | 웹 게시 인계 한 번(받아 오기 → 발송 계획 → 결과 알리기), 건수만 출력 |
| `studio` | 웹 시안 목록(요청 번호 · 상태 · 사유 · 사진 폴더/재고번호 · 미리보기/운영 주소) — 18장 |
| `studio-sync` | 웹 시안 한 번(MQ `/studio` 연결 → `crm.studio` 에 쌓인 알림 받기 → 못 보낸 요청 · 배포 알림 다시 보내기), 건수만 |
| `cred import-mq` | bootstrap 전용(MQ 접속 정보를 표준 입력으로, `crm` 계정만) — 저장 뒤 `g9-crm-sync` · `g9-crm-studio` · `g9-crm-admin` 다시 시작 |
| `sync` | 버킷 동기화 한 번 |
| `migrate` | DB 마이그레이션 |
| `version` | 키트 · CRM 버전 |

| MQ VM (`sudo g9mq …`) | 하는 일 |
| --- | --- |
| `status` | 서비스 · 리스너(5671 과 127.0.0.1 clustering 만 — 15672 가 보이면 0.5.1 이상으로 bootstrap 다시 실행) · vhost · 계정 · 권한(`/studio` 는 topic 권한도) · 큐 대기 건수 · 인증서 만료일 |
| `cred export crm\|aaa\|studio` | 접속 정보 JSON(`user` · `password` · `vhost` · `vhosts` · `host` · `port` · `ca_pem`)을 표준 출력으로 — bootstrap(crm) · 한 줄 명령(aaa → 수집기, studio → STUDIO VM)이 넘길 때만. 화면에 띄우거나 파일로 저장하지 마세요 |
| `cred rotate crm\|aaa\|studio` | 비밀번호 새로 만들기. `crm` 은 bootstrap 을 다시 실행하면 CRM 으로 옮겨짐, `aaa` · `studio` 는 한 줄 명령 다시 |
| `log` | RabbitMQ 로그 실시간 |

### 관리 화면 (VM 안에서만)

관리 화면은 VM 의 127.0.0.1:8765 에만 열립니다. **gcloud 가 깔린 PC** 에서 IAP SSH 터널로 엽니다([gcloud 설치](https://cloud.google.com/sdk/docs/install) 뒤 `gcloud auth login` · `gcloud config set project g9auto`).

```bash
gcloud compute ssh g9-crm --zone asia-northeast3-a --tunnel-through-iap -- -L 8765:127.0.0.1:8765
```

그 PC 의 브라우저에서 `http://localhost:8765`. 가산 비율 · 환율 · 발송 승인 · 메시지 로그(원문) · **웹 시안**(요청 · 상태 · 승인, 18장) 화면입니다. 터널 창을 닫으면 끊깁니다.

- Cloud Shell 의 **웹 미리보기로는 열리지 않습니다.** 웹 미리보기는 `8765-cs-….cloudshell.dev` 라는 주소 이름을 그대로 넘기는데, 관리 화면은 루프백 이름(`localhost` · `127.0.0.1`)이 아닌 요청을 `bad host`(400)로 거절합니다(다른 사이트가 관리 화면을 부르지 못하게 하는 장치). 휴대폰에서는 관리 화면 대신 Apps Script 화면을 쓰세요.

## 8. 보안 메모

- **외부 IP 없음.** 두 VM 모두 외부 IP 가 없고(웹훅을 켜면 CRM VM 만 443), 나가는 연결은 Cloud NAT 로만 합니다. 들어오는 것은 차단 규칙 `g9-deny-ingress`(우선순위 900)가 default VPC 규칙보다 먼저 막고, 그 앞의 허용 규칙(800)만 통과합니다: SSH 는 IAP 터널(35.235.240.0/20)로만, MQ 5671 은 서울 default 서브넷 범위에서만(다른 리전 default 서브넷 · `default-allow-internal` 로는 닿지 않음), 웹훅을 켜면 CRM VM 의 443 만. 차단 규칙을 만들지 못한 경우(위 1장 우선순위 안내)에는 `default-allow-internal` 때문에 5671 이 다른 리전 default 서브넷에서도 닿을 수 있습니다 — 그래도 TLS 와 계정 비밀번호가 필요합니다.
- **전용 서비스 계정 · 최소 권한.** 로그 · 지표 쓰기와 CRM 버킷 객체 권한뿐입니다(`AAA_NORM_BUCKET` 을 주면 AAA 버킷 `norm/` 읽기 · 목록이 더해짐). MQ VM 은 버킷 권한이 없습니다.
- **전용 버킷 · 좁은 버킷 권한.** 경매 데이터 버킷과 따로입니다(그 버킷의 `crm/` 은 수집기 마킹 엔진용). 비공개 · 공개 접근 방지 · 소프트 삭제 끔. 버킷 권한은 CRM VM 서비스 계정 · 승인자 · 프로젝트 소유자뿐이고 프로젝트 편집자 · 뷰어 편의 권한을 뺐습니다 — 수집기 VM 은 기본 Compute 서비스 계정(프로젝트 편집자)으로 돌지만 이 버킷의 상태 파일을 읽거나 요청 파일을 쓸 수 없습니다. 프로젝트 소유자는 사람 계정만 두세요.
- **가린 사본만 밖으로.** 버킷에는 가린 본문과 번호 끝 4자리만 갑니다. 발송 승인 카드의 메시지 본문은 고객에게 나갈 그대로입니다(VIN · 차량번호 없음, 자사 재고만 재고번호). 원문 · 전체 번호는 DB 와 관리 화면에만 있습니다.
- **나만 열리는 웹 앱.** 실행 사용자 나 · 액세스 나만. 요청을 쓸 수 있는 것은 버킷 권한이 있는 계정뿐이고, VM 은 요청에 적힌 계정이 `CRM_CLOUD_APPROVERS` 에 있는지 한 번 더 봅니다(기록된 값을 보는 것이라 인증이 아니라 실수 방지).
- **발송 꺼짐.** `WA_SEND_ENABLED=false`. 승인은 outbox 에 쌓기만 합니다.
- **웹 게시 인계(전송 X6).** 나가는 곳은 웹 함수 주소 하나(https, 서명 `x-g9-signature`)뿐이고, 보내는 것은 사이트 id · 게시 id · 결과(`accepted`/`skipped`) · 받을 사람 **수** · 짧은 메모입니다. 고객 번호 · 이름 · 동의 기록은 CRM DB 밖으로 나가지 않습니다. 받아 오는 것은 페이지 주소 · 제목 · 게시 문구뿐입니다. `CRM_WEBHOOK_SECRET` 은 `.creds/web.env`(root 0600)에만 있고 화면 · 로그 · 오류에 나오지 않습니다(`[secret]`).
- **비밀 값.** DB 비밀번호 · Claude 키 · WhatsApp 토큰 · MQ 비밀번호는 VM 의 root 전용 파일(0600)에 있고, 화면 · 로그 · 버킷 · 키트에 나오지 않습니다. MQ 비밀번호는 명령줄이 아니라 표준 입력으로만 넘깁니다. `make_kit.sh` 는 비밀 값처럼 보이는 파일이 있으면 멈춥니다.
- **AUTO AUCTION ANALYSIS 경계.** 수집기 VM(`g9-collector`)은 건드리지 않습니다. 그 버킷에는 `AAA_NORM_BUCKET` 을 줄 때만 바인딩 하나(`norm/` 읽기 · 목록, IAM 조건)를 더하고, 다른 바인딩은 바꾸지 않습니다. CRM 은 `norm/` 의 인코더 출력 이름(`dashboard_<날짜>.json` · `lot_norm_<날짜>_<버전>.jsonl.gz` · `nodes_<날짜>_<버전>.jsonl.gz`)만 열고, 차량번호 · 전체 VIN 이 든 수집기 파일(`출품리스트_*` · `archive/` …)은 권한으로도 코드로도 열지 않습니다. 읽은 값 중 `ext_lot_id` · 노드 키 · `vin10` 은 버리고, 화면에는 승인 카드와 같은 항목만 나갑니다. MQ 의 `aaa` 계정은 `/crm` 에 들어갈 수 없습니다. `AAA_VM` 을 주면 그 VM 에 네트워크 태그 `g9-aaa` 하나만 더합니다(X5 방화벽 대상).
- **MQ 검색.** CRM 은 TLS(자체 CA 만 믿음 · 호스트 이름 확인)로 `crm` 계정만 씁니다. X2 에는 고객 원문 · 이름 · 번호가 없고(T 값 · C 코드 · 필터 · 버전), 브로커 로그와 CRM 로그에 본문을 남기지 않습니다(요청 번호 · 오류 종류만). `crm` 은 `aaa.*` 큐를 읽지 못합니다(실제 브로커에서 시험).
- **웹 시안(전송 X7).** CRM 이 MQ 로 보내는 것은 사유 · 참조 값(사진 폴더 접두어 · VIS) · 배포 결과(시안 id · 버전 · 운영 주소)뿐이고, 받는 것은 단계 · 수 · 미리보기 주소 · 실패 코드입니다. **승인키는 MQ 를 지나지 않습니다** — 관리 화면 → VM 메모리 → 웹 함수 `crmApproveDraft`(서명 HTTPS, 한 번) 뿐이고, DB · 로그 · 버킷 · 상태 파일 · 응답 화면에 남지 않습니다(시험으로 확인). 관리 화면에는 사람별 로그인이 없어, 승인의 증명은 웹이 확인하는 승인자 이메일 + 그 사람의 키입니다(5회 잠금) — 관리 화면에 닿는 것은 CRM VM 에 IAP SSH 할 수 있는 계정뿐. `crm` 계정은 `/studio` 에서 `crm.studio` 만 읽고 `draft.request` · `draft.released` 만 보낼 수 있습니다(실제 브로커로 시험). CRM VM 은 수집기 버킷 `photos/` 를 읽지 않습니다.
- **X5.** 공유 비밀 없음 — CRM VM 서비스 계정의 Google 서명 ID 토큰(대상 `g9-aaa-x5`, 1시간)을 AAA 가 확인. 토큰은 로그 · 파일에 남지 않습니다. VPC 안 평문 HTTP 이므로 AAA 쪽 토큰 검증이 실제 문입니다(`docs/AAA_X5_HTTP.md` §5).

## 9. 업데이트 (새 키트)

Cloud Shell 에 새 키트를 올리고 같은 명령을 실행합니다(승인자 · 웹훅 · AAA 버킷을 줬다면 같은 변수를 붙여서).

```bash
rm -rf g9-crm-kit && tar xzf g9-crm-kit-v<버전>.tgz && bash g9-crm-kit/cloud/bootstrap.sh
```

DB · 자격 증명 · MQ 비밀번호 · 인증서는 그대로이고, 코드를 바꾼 뒤 `crm migrate` 와 서비스 재시작을 합니다. Apps Script 는 `GS_VERSION` 이 바뀐 판에서만 다시 붙여넣습니다(4장 갱신).

**v0.7.0 → v0.7.1** (웹 게시 인계 · 웹 시안 · MQ `/studio` 더하기):
1. Cloud Shell: 키트 올리기 → (처음에 붙인 변수를 같게)
   ```bash
   rm -rf g9-crm-kit && tar xzf g9-crm-kit-v0.7.1.tgz && AAA_NORM_BUCKET=g9-g9auto-data AAA_VM=g9-collector bash g9-crm-kit/cloud/bootstrap.sh
   ```
   끝에 `== 완료 — v0.7.1 crm-ok mq-ok`. 마이그레이션 `012_web_posts` · `013_web_drafts` 가 더해지고(`007_deals` 는 그대로), 있는 `g9-mq` 에 vhost `/studio` · 계정 `studio` 가 더해집니다.
2. 그 뒤는 아래 **v0.6.2 → v0.6.3** 의 2~7(확인 · 수집기 `aaa` · STUDIO `studio` 접속 정보 · 웹 시안)과 **v0.6.1 → v0.6.2** 의 2~4(`web` 자격 증명 · 확인 · 승인 방식).
3. Apps Script 는 그대로 둡니다(`crm-0.7.0`).

**v0.6.3 → v0.7.1** (새 디자인 · 대화 · 고객 로그 · 거래 진행 더하기):
1. Cloud Shell: 위와 같은 명령. 끝에 `== 완료 — v0.7.1 crm-ok mq-ok`. 마이그레이션 `007_deals` 가 더해집니다(`012_web_posts` · `013_web_drafts` · MQ `/studio` · 접속 정보 · `web` 자격 증명은 그대로).
2. Apps Script: 아래 **v0.6.1 → v0.7.0** 의 2~3(새 `Index.html` · `Code.gs` `crm-0.7.0` 붙여넣기 → 배포 관리 → 새 버전 → 확인).

**v0.6.1 → v0.7.0** (새 디자인 · 대화 · 고객 로그 · 거래 진행):
1. Cloud Shell: 키트 올리기 →
   ```bash
   rm -rf g9-crm-kit && tar xzf g9-crm-kit-v0.7.0.tgz && AAA_NORM_BUCKET=g9-g9auto-data AAA_VM=g9-collector bash g9-crm-kit/cloud/bootstrap.sh
   ```
   (처음에 붙인 `APPROVERS=` · `WEBHOOK_HOST=` 도 같이.) 끝에 `== 완료 — v0.7.0 crm-ok mq-ok`. DB 에 거래 · 메모 표가 생깁니다(`007_deals`, 기존 자료는 그대로).
2. Apps Script: `Index.html` 과 `Code.gs`(`GS_VERSION = 'crm-0.7.0'`)를 새 판으로 바꿔 붙여넣기 → `Code.gs` 맨 위 `BUCKET` 을 `g9-crm-data-g9auto` 로 → 저장 → **배포 관리 → 연필 → 버전: 새 버전 → 배포**(주소 그대로). `appsscript.json` 은 그대로.
3. 확인: `…/exec?diag` 에 `crm-0.7.0` · 상태 파일 5개(`state/customers.json` 포함). 화면이 **대화** 탭으로 열리고, 고객을 골라 오른쪽 [새 거래] → 거래 진행 탭에 카드. VM 에서 `sudo g9crm log sync` 끝에 `customers=… deals=…`.

**v0.6.2 → v0.6.3** (웹 시안 · MQ `/studio`):
1. Cloud Shell: 키트 올리기 → (처음에 붙인 변수를 같게)
   ```bash
   rm -rf g9-crm-kit && tar xzf g9-crm-kit-v0.6.3.tgz && AAA_NORM_BUCKET=g9-g9auto-data AAA_VM=g9-collector bash g9-crm-kit/cloud/bootstrap.sh
   ```
   MQ 설치가 **있는 `g9-mq` 위에** vhost `/studio` · 계정 `studio`(새 비밀번호 파일) · 권한 · topic 권한 · 교환기 · 큐를 더합니다(기존 `/vector` · `/crm` · 계정 · 비밀번호 · 인증서 · 큐 · 메시지는 그대로). CRM 설치가 마이그레이션 `013_web_drafts` 와 새 서비스 `g9-crm-studio` 를 넣고, MQ 접속 정보 옮기기가 `/studio` 주소를 더해 `g9-crm-studio` 를 켭니다. 끝에 `== 완료 — v0.6.3 crm-ok mq-ok` 와 `== MQ /studio (웹 시안 …)` 의 한 줄 명령 두 개가 나오면 됩니다.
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
   (처음에 `APPROVERS=` · `WEBHOOK_HOST=` 를 붙였다면 그것도 같이.) 끝에 `== 완료 — v0.6.2 crm-ok mq-ok` · `아직 없는 것: … web` 이 나오면 됩니다. 마이그레이션 `012_web_posts` 가 함께 돕니다. 새 서비스 `g9-crm-web-posts` 는 설치되지만 아직 꺼져 있습니다.
2. 웹 플랫폼 쪽(Catalogue-STUDIO `web/README.md` §4)에서 `CRM_WEBHOOK_SECRET` 을 Secret Manager 에 **끝 줄바꿈 없이** 만들고(`openssl rand -hex 32 | tr -d '\n' | npx firebase functions:secrets:set CRM_WEBHOOK_SECRET --data-file=- --project <p>` — 확인 `gcloud secrets versions access latest --secret CRM_WEBHOOK_SECRET --project <p> | wc -c` 가 `64`, `65` 면 줄바꿈이 들어간 것이니 다시 만들고 함수 재배포) 함수를 배포한 뒤, CRM VM 에서(비밀 값은 파이프로 — 화면 · 채팅에 붙이지 않음):
   ```bash
   gcloud compute ssh g9-crm --zone asia-northeast3-a --tunnel-through-iap
   { echo https://asia-northeast3-<웹 프로젝트>.cloudfunctions.net; gcloud secrets versions access latest --secret CRM_WEBHOOK_SECRET --project <웹 프로젝트>; } | sudo g9crm cred set web
   ```
   (VM 에 그 프로젝트의 비밀 읽기 권한이 없으면 소유자 PC 의 터미널에서 같은 파이프를 `gcloud compute ssh g9-crm … --command 'sudo g9crm cred set web'` 로 넘깁니다.) `g9-crm-web-posts` 가 켜집니다.
3. 확인: `sudo g9crm web-sync` → `web-posts site=g9-promo fetched=… outbox=ok`(`outbox=HTTP 401` 이면 비밀 값이 웹과 다름 — 대개 웹 쪽 값 끝의 줄바꿈, 17장). `sudo g9crm status` 의 `[웹 게시 인계] 켜짐 — … 승인 방식 crm`.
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

## 10. WhatsApp 웹훅 켜기 (나중에)

Meta 가 웹훅을 부르려면 공개 HTTPS 주소가 필요합니다. 도메인을 하나 정하고(예 `wa.example.com`) bootstrap 을 다시 실행합니다.

```bash
WEBHOOK_HOST=wa.example.com bash g9-crm-kit/cloud/bootstrap.sh
```

1. 고정 IP `g9-crm-ip` 를 만들어 g9-crm 에 붙이고, 방화벽 `g9-allow-https`(443, 우선순위 800) · 태그 `g9-crm-web` 을 더합니다. 외부 IP 로는 443 만 닿습니다 — `default-allow-ssh`(0.0.0.0/0 → 22) 같은 기본 규칙은 차단 규칙 `g9-deny-ingress` 가 먼저 막습니다(차단 규칙이 없으면 bootstrap 이 외부 IP 를 붙이기 전에 멈춤).
2. CRM VM 에 caddy 를 깔고 `https://<도메인>/webhooks/whatsapp` 만 127.0.0.1:8790 으로 넘깁니다. 다른 경로는 404, 본문은 3.5 MiB 까지. 인증서는 자동(443 TLS-ALPN)입니다.
3. 끝에 나오는 대로 DNS 를 설정합니다: `DNS A 레코드: wa.example.com -> <IP>`. DNS 가 퍼지면 caddy 가 인증서를 받습니다.
4. `sudo g9crm cred set wa` 로 값 5개를 넣습니다(아직이라면).
5. Meta 개발자 앱 → WhatsApp → 구성 → 콜백 URL `https://wa.example.com/webhooks/whatsapp`, 확인 토큰 = `cred set wa` 에 넣은 값 → 확인 및 저장 → 웹훅 필드 구독: `messages` · `smb_message_echoes` · `history` · `smb_app_state_sync` · `account_update` · `user_id_update`(공존 연결에 필요. 지금 CRM 은 `messages` · `smb_message_echoes` · `history` · `user_id_update` 를 처리하고, `smb_app_state_sync` · `account_update` 는 다음 키트에서). 일부 웹훅은 앱이 개발 모드면 오지 않으므로 운영 전에 앱을 공개(Live)로 바꿉니다.

번호 연결(공존) 경로와 순서, 2026-10 요금 · Embedded Signup v4 사실은 `docs/WHATSAPP_ONBOARDING_REVIEW.md` 를 보세요.

- 켠 뒤에는 bootstrap 을 다시 실행할 때마다 같은 `WEBHOOK_HOST` 를 붙이세요.
- 끄기: `sudo systemctl disable --now caddy`(VM) → Cloud Shell 에서
  `gcloud compute instances delete-access-config g9-crm --zone asia-northeast3-a --access-config-name external-nat` → `gcloud compute addresses delete g9-crm-ip --region asia-northeast3` → 방화벽 `g9-allow-https` 삭제.
- 발송은 여전히 꺼져 있습니다. 받기만 합니다.

## 11. 전부 지우기 (사용자가 실행)

되돌릴 수 없습니다. **버킷과 DB 는 고객 기록입니다** — 필요하면 먼저 보관하세요(예: VM 에서 `sudo -u postgres pg_dump crm > crm.sql`).

```bash
P=$(gcloud config get-value project); Z=asia-northeast3-a; R=asia-northeast3
gcloud compute instances delete g9-crm g9-mq --zone $Z                       # 부팅 디스크도 함께 지워짐
gcloud compute addresses delete g9-crm-ip --region $R                        # 웹훅을 켰을 때만
gcloud compute firewall-rules delete g9-allow-iap-ssh g9-allow-amqps g9-deny-ingress   # 웹훅을 켰으면 g9-allow-https 도
gcloud compute routers nats delete g9-nat --router g9-router --region $R
gcloud compute routers delete g9-router --region $R
gcloud storage rm --recursive gs://g9-crm-data-$P                           # 버킷과 그 안의 모든 파일
gcloud storage buckets remove-iam-policy-binding gs://g9-g9auto-data --member serviceAccount:g9-crm-vm@$P.iam.gserviceaccount.com --role roles/storage.objectViewer --all   # AAA_NORM_BUCKET 을 줬을 때만
for sa in g9-crm-vm g9-mq-vm; do
  for role in roles/logging.logWriter roles/monitoring.metricWriter; do
    gcloud projects remove-iam-policy-binding $P --member serviceAccount:$sa@$P.iam.gserviceaccount.com --role $role --condition=None
  done
  gcloud iam service-accounts delete $sa@$P.iam.gserviceaccount.com
done
```

- 방화벽 · NAT 이름이 설치 전부터 있던 것이라면(설치 때 "있음(그대로 둠)") 지우지 마세요.
- 수집기 VM(`g9-collector`)과 경매 데이터 버킷은 이 목록에 없습니다.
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
| 웹 시안 — 끝까지 확인 | **v0.6.3** CRM 쪽 완료 · MQ 토폴로지 · 권한은 실제 RabbitMQ 3.12 와 대역 STUDIO · 수집기 · 웹 함수 대역으로 확인. 실제 STUDIO VM · 수집기 v7.12.2 · 웹 `crmApproveDraft` 와는 미확인 | 세 VM · 웹 함수를 설치한 뒤 18장 순서로 한 번 끝까지 |
| 응답 없이 끝난 승인 | 한 번만 보내므로(두 번째 키 시도 · 두 번째 배포가 없게) 응답이 없으면 그 자리에서는 배포 여부를 모름 → `approve_failed`. **같은 승인자가 다시 승인하면** 웹이 이미 한 배포를 그대로 알려 줌(200 `already`, 키 다시 확인, 두 번 배포 없음) → 배포됨 · `draft.released` | 닫힘(PRD Q121) — 웹 함수 배포가 이 판 이상이어야 함 |
| MQ VM 판 | Debian 12 · Debian 패키지 RabbitMQ 그대로(소유자 ⑥ "구현 완료") | 판 올리기는 새 VM · 스냅샷으로 따로(PRD Q119) |
| 화면의 [승인 요청] · 발송 | **v0.7.0** 쓴 글은 발송 승인 대기까지(24시간 창 · 수신 거부 확인). 발송기 없음(`WA_SEND_ENABLED=false`) · 템플릿 · 첨부 없음 | WhatsApp 발송기와 승인된 템플릿(PRD Q28 · Q71) |
| 거래 | **v0.7.0** 담당자가 만들고 옮김, 탐색 · 제시만 자동. 문의에서 거래를 자동으로 만들지 않음(G9 어시스트가 제안) · 서류 · PI 파일 첨부 없음 | 문의 → 거래 자동 생성을 켤지(Q73), 파일 보관 |

## 13. 키트 만들기 (개발 환경)

```bash
bash cloud/make_kit.sh            # → g9-crm-kit-v<cloud/VERSION>.tgz (뒤에 파일 이름이나 폴더를 주면 그곳에)
```

- 버전 확인: `cloud/VERSION` = `packages/*/package.json` = `packages/agent/src/version.ts` `KIT_VERSION`. 다르면 멈춥니다.
- 넣는 것: `package.json` · `package-lock.json` · `packages/{contracts,encoding,agent}/{package.json,dist}` · `cloud/`(스크립트 · systemd · caddy · rabbitmq · apps_script · 이 문서 · `VERSION` · `NODE_VERSION` · `NODE_SHA256`).
- 넣지 않는 것: `node_modules` · 시험 · 시험 자료 · PRD · 문서 · `.git` · `*.env` · `.creds` · 키 · 인증서. 개인 키 머리글 · `sk-ant-` · 값 있는 `WA_APP_SECRET=` · `WA_ACCESS_TOKEN=` · `CRM_WEBHOOK_SECRET=` · `INVENTORY_WEBHOOK_SECRET=` · 비밀번호 든 DB 주소가 보이면 멈춥니다.
- `NODE_SHA256` 은 만들 때 nodejs.org 에서 받은 해시입니다. VM 은 내려받은 Node 를 nodejs.org 의 `SHASUMS256.txt` 와 이 값 둘 다로 확인합니다.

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

## 17. 웹 게시 인계 (웹 플랫폼 → CRM 발송 게이트)

웹 플랫폼(Catalogue-STUDIO `web/`, Firebase)은 승인키로 공개한 릴리스를 Facebook · Instagram 에는 직접 올리지만, **WhatsApp 은 고객에게 가는 메시지라 직접 보내지 않고 CRM 에 넘깁니다**(상태 "CRM 으로 넘김"). CRM VM 의 `g9-crm-web-posts` 가 그것을 받아 CRM 의 발송 승인 · 수신 동의 관문을 거치게 합니다. 근거: `PRD.md` §3 D26 · 전송 X6.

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
| 주소가 https 가 아니거나 제목이 없음 | `skipped` · 0 | `rejected in CRM: the post has no https page address` |
| 그 뒤 CRM 에서 모두 반려(자동 반려 포함) | `skipped` · 0 | `rejected in CRM (all 3 dispatches)` |
| 하나라도 승인 | 더 알리지 않음(`accepted` 그대로) — 발송기가 생기면 `sent` · `failed` | — |
| 웹이 404 로 답함, `skipped` 에 409 로 답함 | 그 게시는 끝(다시 보내지 않음), CRM 의 발송은 사람이 결정(CRM 안의 게시 상태는 결정대로 바뀜) | — |
| `accepted` 에 409 로 답함 | 앞선 시도가 닿고 답만 잃은 것(시간 초과 · 끊김 · 기록 전 재시작)으로 보고 보낸 것으로 기록, 게시는 계속 지켜봄 — 뒤에 모두 반려되면 `skipped` | 기록 `web result: HTTP 409 not-waiting (assumed accepted)` |
| 웹에 닿지 않음 · 5xx | 다음 번(60초 뒤)에 다시. 웹이 아예 답하지 않으면 그 패스의 나머지 결과는 시도하지 않음 | — |

- **고객 문구**(받는 사람마다, 그 사람 언어 — 영 · 프 · 스 · 러, 그 밖은 영어): `[Ad] G9 AUTO TRADERS` / 페이지 제목 / 페이지 주소 / `Reply STOP to unsubscribe.` 가격 · 재고번호 · 내부 정보는 없습니다. 게시 문구(caption)는 승인 카드의 참고 줄에만 있고 고객 문구에는 넣지 않습니다. 고객이 STOP 이라고 답하면 수신 거부로 기록됩니다(`crm wa-worker`).
- **수신 동의 규칙.** WhatsApp 채널의 광고(`marketing`) · 전체(`all`) 기록 중 **가장 최근 것**이 동의여야 합니다. 같은 시각이면 철회가 이깁니다(광고 동의와 같은 때의 STOP 은 STOP). 예전 STOP 뒤에 고객이 광고 동의 단추를 다시 누르면 다시 받습니다. 다른 채널은 철회만 봅니다 — 그 WhatsApp 동의와 같거나 뒤에 Messenger · 이메일 등에서 광고 · 전체를 철회했으면(STOP) 빠집니다(그 뒤 같은 목적의 동의가 있으면 풀림). 승인할 때 같은 규칙으로 다시 봅니다.
- **설정**(`.creds/web.env`): `CRM_WEB_FUNCTIONS_URL` · `CRM_WEBHOOK_SECRET` · `CRM_WEB_POSTS_APPROVAL`(crm | web-key). 받는 사람 상한은 `CRM_WEB_POSTS_MAX_RECIPIENTS`(기본 200, 1~10000 — 바꾸려면 같은 파일에 한 줄). 승인 방식은 `sudo g9crm web-approval` 로 바꿉니다(게시를 받을 때의 방식이 그 게시에 남음).
- **로그**(`sudo g9crm log web-posts`) 한 줄 = 건수만: `web-posts site=g9-promo fetched=1 invalid=0 new=1 dispatches=3 approved=0 auto_rejected=0 skipped=0 reported=1 report_errors=0 final=0 waiting=1 outbox=ok`.
- **`outbox=HTTP 401`(서명 거부):** 두 쪽의 `CRM_WEBHOOK_SECRET` 바이트가 다릅니다. `sudo g9crm cred set web` 직후라면 대개 웹 쪽 값 끝의 줄바꿈입니다 — CRM 은 줄바꿈을 떼고 저장하므로(`read` · systemd 환경 파일), 웹 쪽 Secret Manager 의 값도 줄바꿈 없이 64자여야 합니다(`gcloud secrets versions access latest --secret CRM_WEBHOOK_SECRET --project <웹 프로젝트> | wc -c` → `64`). 아니면 `openssl rand -hex 32 | tr -d '\n' | … secrets:set CRM_WEBHOOK_SECRET --data-file=-` 로 다시 만들고 웹 함수를 재배포한 뒤 `cred set web` 을 다시 합니다.
- **멈추기 · 재시작:** 서비스 중지(SIGTERM)는 지금 게시를 마치고 바로 끝납니다(다음 패스를 기다리지 않음).
- **끄기:** `sudo systemctl disable --now g9-crm-web-posts` 와 `sudo rm /srv/g9-crm/.creds/web.env`(bootstrap 을 다시 실행해도 꺼진 채). 웹 쪽 게시는 "CRM 으로 넘김"에 머뭅니다.

## 18. 웹 시안 (MQ `/studio` · CRM 승인)

2026-10-12 결정 ①~⑧(위 v0.6.3 표, 근거 `PRD.md` §3 D27 · 계약 `g9-studio/1`). 경매장 사진(K Car · 오토벨)과 출품 정보가 웹으로 나가는 길은 이것 하나이고, 승인은 CRM 이 합니다.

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
| 요청 | 사진 폴더(`photos/<경매일>/<회사_회차>/`, 예 `photos/2026-10-06/글로비스_1135/` — 앞의 `g9-g9auto-data/` · `gs://` 는 떼고 끝 `/` 는 붙여 받음) **또는** 재고번호(VIS 8자리, 쉼표 · 띄어쓰기로 50개까지) · 사유(수동 · 재고 바뀜 · 가격 바뀜 · 일정) · 요청자. KOLON 폴더 · K Car · 오토벨이 아닌 회차 폴더(수집기가 경매장을 알아보는 이름: 글로비스 · 오토벨 · 케이카 · KCar …) · 차량번호 · VIN 모양 · 없는 날짜는 거절(한국어 이유) |
| 상태 | 요청함 → STUDIO 시작 → 자료 받음 → **시안 준비 — 승인 대기** (또는 시안 실패: 단계 · 코드). STUDIO 의 한도(자료 기다리기 10분 · 시안은 하나씩 · 빌드 한 번 30분)를 넘겨 움직이지 않을 때만 "STUDIO 응답 없음": 요청함 15분 · STUDIO 시작 15분 + 진행 중인 다른 시안마다 30분(앞선 빌드를 기다림 — 상세 화면에 "진행 중인 다른 시안 n건") · 자료 받음(빌드 중) 35분 |
| 상세 | 진행(단계별 시각) · 받은 자료(차량 · 사진 · 못 받은 사진) · 미리보기 링크 · 만료 시각 · 시안의 차량 · 사진 · 뺀 사진(번호판 가림 미확인 · 없음) · 웹 시안 id · 버전 · 설정 판 |
| 승인 | 승인자 이메일(웹 관리 화면의 활성 멤버, 승인 또는 소유자 역할) + 승인키 → [승인하고 배포]. 한 번에 한 화면만(동시에 누르면 하나는 "승인하는 중"). 승인 · 배포 중에 관리 화면이 다시 시작되는 등으로 5분 넘게 끝나지 않은 시도는 목록에 "승인 끝나지 않음"으로 보이고 상세 화면에서 다시 승인할 수 있음(먼저 웹 관리 화면에서 배포 여부 확인 — 이미 배포되었으면 409 `not-review`) |
| 배포됨 | 운영 주소 · 승인자 · 시각 · release 이름 · MQ 배포 알림 보냄 여부 |
| 대체됨 | 웹은 사이트마다 **가장 나중에 등록된 CRM 시안 하나만** 승인받습니다 — 같은 사이트에 CRM 요청이 둘 이상 진행되면 새 시안이 등록될 때 앞선 "검토 대기" 시안을 대체하고 그 미리보기를 지웁니다(알리는 MQ 메시지 없음). CRM 은 새 `draft.ready` 가 오면 그것보다 먼저 준비된 같은 사이트의 시안(승인 대기, 또는 틀린 키 · 잠김 · `stale` · `expired` · `version-mismatch` 로 승인 안 됨)을 곧바로 **대체됨**으로 바꾸고(알림 시각과 미리보기 만료 순서가 둘 다 맞을 때만), 승인하려던 시안에 웹이 409 `superseded` 로 답해도 대체됨이 됩니다. 대체됨에는 승인 양식이 없고 미리보기 주소는 링크가 아님 — 목록의 최신 시안을 승인 |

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
- **로그**(`sudo g9crm log studio`): 요청 번호 앞 12자 · 종류 · 결과(applied · duplicate · stale · unknown) · 대체(`studio superseded request=<앞 12자> by=<앞 12자>`) · 오류 코드 · 건수 줄 `studio mq=connected received=… invalid=… published=… resent=… requested=… ready=… failed=… released=… approve_failed=… superseded=…`. 키 · 이메일 · 폴더 이름 · 주소는 없음.
- **명령**: `sudo g9crm studio`(목록) · `sudo g9crm studio-sync`(한 번) · `crm studio request --photo-prefix … | --stock-ids …`(CLI, 관리 화면과 같은 검사 — 승인은 관리 화면에서만).
- **끄기**: `sudo systemctl disable --now g9-crm-studio` 는 STUDIO 알림 받기(상태 갱신)와 다시 보내기만 멈춥니다 — 관리 화면은 그대로 `draft.request` · `draft.released` 를 보냅니다. 요청 · 배포 알림까지 멈추려면 `sudo systemctl edit g9-crm-admin` 으로 `[Service]` 아래 `Environment=CRM_STUDIO_ENABLED=0` 을 넣고 `sudo systemctl restart g9-crm-admin`(관리 화면에 "웹 시안 보내기가 꺼져 있습니다", `crm studio request` 도 거절). 다시 켜기: 그 줄을 지우고 다시 시작.

**다른 VM 에 접속 정보 넘기기** (Cloud Shell, 값은 화면 · 파일에 남지 않음 — bootstrap 끝에도 나옴):

```bash
# 수집기(aaa — /vector · /studio): 수집기 키트 v7.12.2 의 sudo g9 cred import-mq
gcloud compute ssh g9-mq --zone asia-northeast3-a --tunnel-through-iap --quiet --command 'sudo g9mq cred export aaa' 2>/dev/null | gcloud compute ssh g9-collector --zone asia-northeast3-a --quiet --command 'sudo g9 cred import-mq'
# STUDIO VM(studio — /studio 만): STUDIO 키트(Catalogue-STUDIO web/studio)의 sudo g9studio cred import-mq — bootstrap_studio.sh 가 이미 옮겼으면 건너뜀
gcloud compute ssh g9-mq --zone asia-northeast3-a --tunnel-through-iap --quiet --command 'sudo g9mq cred export studio' 2>/dev/null | gcloud compute ssh g9-studio --zone asia-northeast3-a --tunnel-through-iap --quiet --command 'sudo g9studio cred import-mq'
```

STUDIO VM 은 같은 서울 서브넷에 있어 방화벽 `g9-allow-amqps`(5671 ← 서브넷)로 MQ 에 닿습니다. STUDIO VM 의 서비스 계정(`g9-studio-vm`) · 수집기 버킷 `photos/` · `crm/render/` 읽기(IAM 조건) · Firebase Hosting 권한은 STUDIO 키트가 맡습니다 — 이 키트는 STUDIO VM 을 만들지도 바꾸지도 않습니다. 비밀번호를 바꿀 때: MQ VM 에서 `sudo g9mq cred rotate aaa|studio` → 위 한 줄 다시.
