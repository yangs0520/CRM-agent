# VM 별 명령어 집합 (CRM 키트 v0.12.13 · 경매 분석 키트 v7.12.21 기준)

내부 매입 검토용 — 외부 공유 금지. 프로젝트 `g9auto`, 영역 `asia-northeast3-a`(서울).

| VM | 하는 일 | 접속 | 명령 모음 |
| --- | --- | --- | --- |
| **g9-crm** | CRM · PostgreSQL · 관리 화면 · 버킷 동기화(Apps Script 화면) · MQ/X5 클라이언트 · WhatsApp · Telegram 수신 · ERP 일 마감 원장 읽기 · 회사 Telegram 계정 세션(연락처 · 승인한 메시지 발송) · 정형 문구(키트 0.12.0) · STUDIO 사진 페이지(웹 시안) 요청 · 승인 · 웹 게시 인계 | IAP 만 (외부 IP 없음) | `sudo g9crm …` |
| **g9-mq** | RabbitMQ 전용 (TLS 5671 — vhost `/vector` · `/crm` · `/studio`) | IAP 만 (외부 IP 없음) | `sudo g9mq …` |
| **g9-collector** | 경매 분석: 수집기 · 인코더 · 마킹 CRM · 출품 리스트 · STUDIO 자료(사진 · 정규화 값) | 일반 SSH | `sudo g9 …` |
| **g9-studio** | STUDIO(Catalogue-STUDIO): 웹 시안(사진 페이지) 만들기 · 배포 — CRM 이 MQ `/studio` 로 요청, 승인은 CRM 관리 화면에서 승인키로(CRM 키트 0.12.11 부터 고객 사진 페이지는 전용 주소 [사진 페이지 승인]으로도 — CRM VM 에 보관한 STUDIO 승인키) | IAP 만 | `sudo g9studio …` (STUDIO 저장소의 명령 — 아래 4) |

- 비밀번호 · 토큰은 명령이 화면에 안 보이게 묻습니다. 채팅 · 메모 · 파일에 붙여넣지 마세요.
- `cred export` 처럼 비밀이 나오는 명령은 **다른 명령으로 바로 넘길 때만** 씁니다(아래 0.4).
- **Telegram 봇 명령이 둘입니다.** `sudo g9crm cred set telegram`(g9-crm — CRM 이 회사 계정의 대화를 받는 봇, 웹훅) 과 `sudo g9 cred set telegram`(g9-collector — 경매 분석의 알림 봇, getUpdates 로 오토벨 주소를 받음)은 **다른 명령 · 다른 봇**입니다. 같은 봇(토큰)을 CRM 에 넣으면 경매 분석 쪽 받기가 멈춥니다 — `sudo g9crm cred set telegram` 은 저장하기 전에 그 토큰의 봇(@사용자명 · 표시 이름 · Business Mode · 웹훅 상태)을 보여 주고, 웹훅이 없는 봇(getUpdates 로 쓰일 수 있음)이면 경고한 뒤 `yes` 를 받습니다.

---

## 0. Cloud Shell (설치 · 접속 · VM 사이 연결)

[Cloud Shell](https://shell.cloud.google.com) 은 프로젝트 소유자 계정으로 엽니다. 처음 한 번 `gcloud config set project g9auto`.

### 0.1 접속

```bash
gcloud compute ssh g9-crm       --zone asia-northeast3-a --tunnel-through-iap   # CRM VM
gcloud compute ssh g9-mq        --zone asia-northeast3-a --tunnel-through-iap   # MQ VM
gcloud compute ssh g9-collector --zone asia-northeast3-a                        # 경매 분석 VM
```

명령 하나만 실행하고 나올 때: 끝에 `--command 'sudo g9crm status'` 처럼 붙입니다.

### 0.2 CRM 키트 설치 · 업데이트 (g9-crm + g9-mq 함께)

```bash
rm -rf g9-crm-kit && tar xzf g9-crm-kit-v0.12.13.tgz && \
  WEB_MODE=firebase APPROVERS="ariranginternational@gmail.com" WEBHOOK_MODE=cloudrun AAA_NORM_BUCKET=g9-g9auto-data AAA_VM=g9-collector bash g9-crm-kit/cloud/bootstrap.sh
```

| 변수 (명령 앞에 붙임) | 뜻 | 빼면 |
| --- | --- | --- |
| `AAA_NORM_BUCKET=g9-g9auto-data` | 경매 분석 `norm/` 만 읽기 → 문의·검색 시험 대역 | 그 검색 꺼짐(권한은 남음, 0.5) |
| `AAA_VM=g9-collector` | X5 출품 조회 연결(그 VM 에 태그 `g9-aaa` + 방화벽 `g9-allow-x5`) | X5 꺼짐 |
| `APPROVERS="a@gmail.com b@gmail.com"` | Apps Script 승인 계정 · 전용 주소의 승인자(표 없이) | Cloud Shell 계정 |
| `WEB_MODE=firebase` | (키트 0.12.7) 전용 주소 https://g9-crm.web.app — Google 로그인 · Cloud Run `g9-crm-api` → CRM VM 웹 API :8794(cloud/README 23장). 만들기 전에 Firebase · Google 로그인 제공자 확인 · 끝에 `WEB_URL` · `WEB_RESULT` 와 운영자 할 일. `WEB_MODE=off` 는 VM 쪽을 닫음 · `WEB_SITE=<ID>` 로 사이트 이름 | 지난 설정 유지(VM 메타데이터 `g9-crm-web`) |
| `WEBHOOK_MODE=cloudrun` | WhatsApp · Telegram 웹훅을 Cloud Run 중계로 공개(도메인 없이 — VM 에 외부 IP 없음, 같은 주소 · 같은 중계, cloud/README 10장 · 18장) | 지난 설정 유지(`off` 로 끔 — Telegram 웹훅을 등록했으면 먼저 `sudo g9crm tg webhook off`) |
| `RELAY_IMAGE=이미지` | Cloud Run 중계의 caddy 이미지 바꾸기(Docker Hub 내려받기 한도 때) | 돌고 있는 이미지 |
| `WEBHOOK_HOST=도메인` | WhatsApp 웹훅을 도메인으로 공개(고정 IP · 443) — `cloudrun` 과 함께 쓰지 않음 | 지난 설정 유지 |
| `CRM_MACHINE` · `MQ_MACHINE` · `BUCKET` · `PROJECT` | 기종 · 버킷 · 프로젝트 바꾸기(새로 만들 때만) | 기본값 |

- PC 의 PowerShell 에서 같은 설치: `cd $HOME\Downloads`(키트와 스크립트를 둔 폴더) → `powershell -NoProfile -ExecutionPolicy Bypass -File .\g9crm-install.ps1 -ExpectedSha256 <앞 8자>` (키트와 따로 받는 파일 — 0.8.0 이상 0.13.0 미만 키트 중 가장 높은 판(0.12.x, 없으면 0.11.x · 0.10.x · 0.9.x · 0.8.x)을 고름 — 사용자 VM 에서 멈추는 0.11.0 · 0.12.0 은 고르지도 `-Kit` 로 받지도 않음, Cloud Shell 에 올리고 위 명령을 백그라운드로 실행, `-Watch` 이어 보기(30분 안에) · `-Manual` 붙여넣기용 한 줄, 끝의 '다음' 안내에 Telegram 4번은 0.9 키트부터 · ERP 5번 · 회사 계정 6번은 0.10 부터 · 0.11 은 7번(웹 게시 인계 · 웹 시안) · 0.12 부터 정형 문구 7번 · 웹 함수(STUDIO 승인) 8번 · Apps Script `crm-0.12.11`(0.12.10 키트는 `crm-0.12.10`, 0.12.9 키트는 `crm-0.12.9`, 0.12.8 키트는 `crm-0.12.8`, 0.12.7 키트는 `crm-0.12.7`, 0.12.6 키트는 `crm-0.12.6`, 0.12.5 키트는 `crm-0.12.5`, 0.12.4 키트는 `crm-0.12.4`, 0.12.3 키트는 `crm-0.12.3`, 0.12.2 키트는 `crm-0.12.2`, 0.12.0 · 0.12.1 키트는 `crm-0.12.0`), cloud/README 3장). PowerShell 에서 gcloud 는 `gcloud.cmd` 로. **전용 주소를 처음 켜는 것(`WEB_MODE=firebase`)은 PowerShell 설치가 넘기지 못합니다** — 처음 한 번은 Cloud Shell 에서 위 명령으로(그 뒤 PowerShell 설치는 VM 에 적힌 설정대로 켠 채 유지).
- 끝 줄 `== 완료 — v0.12.13 crm-ok mq-ok` 이면 성공(0.10.0 부터: 그 위에 `ERP 원장 폴더 공유 대상(뷰어): g9-crm-drive@<프로젝트>.iam.gserviceaccount.com` — ERP 마감 원장 폴더를 이 주소에 '뷰어'로 공유 · 0.12.0: `STUDIO 사진 페이지(웹 시안 — MQ /studio): …` · `정형 문구(키트 0.12.0): v1 초안(ko · en)이 승인 대기로 들어갑니다 — …` · web.env 가 없으면 `웹 함수 연결(선택 — …): … sudo g9crm cred set web` 줄)(웹훅을 켜 두었으면 `Telegram 웹훅: <중계 주소>/webhooks/telegram (같은 중계 — 재배포 없음)` 과 Telegram 순서 ①~⑤). 다시 실행해도 있는 것(VM · DB · 비밀번호 · 인증서 · 정형 문구)은 그대로입니다.
- 공개 주소가 바뀌면(`WEBHOOK_MODE` · `WEBHOOK_HOST` 를 바꿈 · 중계를 다시 만듦) Telegram 을 켜 둔 CRM VM 에서 설치가 Telegram 웹훅을 새 주소로 다시 등록합니다. 못 하면 `!! Telegram 웹훅을 새 주소로 다시 등록하지 못했습니다 — sudo g9crm tg webhook (전 주소가 남아 있으면 --force)` — 성공할 때까지 다음 실행마다 다시 시도(cloud/README 3장 '다시 실행'). Telegram 을 켜 둔 채 `WEBHOOK_MODE=off` 면 `tg webhook off` 를 할 때까지 `!! 웹훅 경로가 꺼졌습니다 — …`.
- 0.8.x → 0.9.0: Apps Script 가 `crm-0.9.0` 으로 바뀌어 `Code.gs` · `Index.html` 을 다시 붙여넣습니다(아래 5). Cloud Run 중계는 다시 배포하지 않습니다.
- 0.9.x → 0.10.0: bootstrap 이 API 2개(Drive · IAM Credentials) · 권한 없는 서비스 계정 `g9-crm-drive` · CRM VM 계정에 그 계정 하나의 '서비스 계정 토큰 생성자'를 더함(프로젝트 전체 권한 아님). Apps Script 는 `crm-0.10.0` — 두 파일을 다시 붙여넣습니다.
- 0.12.12 → 0.12.13: 마이그레이션 `031_kakao_inbox` · DB 계정 `crm_kakao_ingest` · 서비스 `g9-crm-kakao-webhook`(꺼진 채 — `sudo g9crm cred set kakao` 뒤에 켜짐, 받기만) · 명령 `cred set kakao` · `log kakao-webhook`. `Code.gs` 그대로, `Index.html` 바뀜(2채널 분할 화면)
- 0.12.11 → 0.12.12: DB · Apps Script · 명령 · 비밀 그대로 — 날짜 없는 탐색에서 경매 분석의 0대 답(출품 상태가 실린 답을 받기 전)도 `norm/` 으로, `status` 의 [MQ 검색]에 '출품 창' 줄(그 시각까지 날짜 없는 검색은 norm/).
- 0.12.10 → 0.12.11: DB 에 `027_studio_approve` · `028_message_previews`(`applied: 027_studio_approve, 028_message_previews` — 전용 주소 [사진 페이지 승인]의 요청 · 배포 뒤 링크 초안 칸, 고객이 보낸 그림의 화면 사본). 버킷 수명 규칙에 `previews/` 14일(이 실행이 맞춤). 새 명령 `sudo g9crm tg send delay [<초>]`(승인한 Telegram 메시지의 보내기 전 취소 창 — 기본 30초, `/etc/g9-crm/send-delay.env` — 동기화 · 관리 화면이 읽음) · `sudo g9crm cred set|clear studio-key`(STUDIO 승인키를 VM 에 보관 — 전용 주소의 [사진 페이지 승인], `g9-crm-studio` 만 읽음) · `sudo g9crm studio pages link [on|off]`(배포 뒤 T11 링크 초안 — 기본 켬). `g9-crm-studio` 가 자기 임시 계정(`DynamicUser`)으로 돎. 전용 주소 화면 · 로그인 모듈을 다시 배포(`WEB_MODE=firebase` 도 같이). Apps Script `crm-0.12.11` — `Code.gs` · `Index.html` 을 다시 붙여넣기. 설치 뒤 한 번: `sudo g9crm cred set studio-key`([사진 페이지 승인]을 쓸 때) · 휴대폰 챗봇 대화 범위 '모든 1:1 대화'(제외 목록) → `sudo g9crm tg status` 끝의 [수신 점검]
- 0.12.9 → 0.12.10: DB 에 `026_auto_search`(`applied: 026_auto_search` — 새 문의 자동 탐색의 기록). 새 명령 `sudo g9crm search auto [on|off]`(새 문의 자동 탐색 — 기본 켬, `/etc/g9-crm/auto-search.env`). 동기화 서비스가 그 파일을 읽음(`g9-crm-sync.service` 의 `EnvironmentFile=-/etc/g9-crm/auto-search.env`). Apps Script `crm-0.12.10` — `Code.gs` · `Index.html` 을 다시 붙여넣기
- 0.12.8 → 0.12.9: DB 에 `024_inquiry_no_underscore` · `025_erp_pi_docs`(`applied: 024_inquiry_no_underscore, 025_erp_pi_docs` — 탐색번호 INQ_ · 기존 번호도, ERP 미러에 입금 전 P/I(견적)). 새 명령 `sudo g9crm erp auto [on|off]`(ERP 문서에 이어진 진행 거래의 자동 이동 — 기본 켬). 설정 `listing_horizon_days` 는 없어짐(날짜 없는 탐색은 날 제한 없음). Apps Script `crm-0.12.9` 다시 붙여넣기. 전용 주소는 켠 채(`WEB_MODE=firebase` 도 같이 붙이면 안전).
- 0.12.7 → 0.12.8: DB 에 `022_inquiry_no` · `023_listing_horizon`(`applied: 022_inquiry_no, 023_listing_horizon` — 탐색번호 INQ-YYMMDD-NNN · 기존 문의에도 번호, 거래의 문의 · 탐색 대상 · 저장된 출품 창 7일 → 30일). 새 명령 없음. Apps Script `crm-0.12.8` 다시 붙여넣기. 전용 주소는 켠 채(`WEB_MODE=firebase` 도 같이 붙이면 안전).
- 0.12.6 → 0.12.7: DB 에 `021_web_users`(`applied: 021_web_users` — 전용 주소 계정 표). `WEB_MODE=firebase` 를 붙이면 그 실행이 Firebase 확인 → VM 메타데이터 → 설치 → 서비스 계정 `g9-crm-web` · 방화벽 `g9-crm-allow-web-run` · Cloud Run `g9-crm-api` · Hosting 사이트 `g9-crm` · 화면 배포 · 확인(`WEB_URL=…` · `WEB_RESULT=ok|redirect-uri-needed`). 운영자 할 일은 콘솔에서 한 번 — OAuth 클라이언트에 `https://g9-crm.web.app/__/auth/handler`(cloud/README 23장). Apps Script 가 `crm-0.12.7` 로 바뀌어 `Code.gs` · `Index.html` 을 다시 붙여넣습니다(아래 5 — 같은 화면이 전용 주소에서도 돎).
- 0.12.5 → 0.12.6: DB 에 `019_stages13` · `020_message_stages`(`applied: 019_stages13, 020_message_stages`) — **거래 단계가 14 → 13**(인쿼리 1~3 · 계약 4~9 · 물류 10~13: 옛 10 완납 확인 · 11 계약 완료 → 9 대금 완납, 옛 12~14 → 11~13, 10 입고 새로 — 번호가 바뀐 거래마다 기록에 '단계 표 14 → 13: …' 한 줄, ERP 피드 `erp-feed/0.2`), 메시지 단계 · 임의 검색 이력 · 보기용 썸네일 작업 표. **새 서비스 `g9-crm-stage`** — 회사 Claude 키(`cred set anthropic`)가 있으면 설치가 켬(없으면 꺼 둠 — 키를 넣으면 `cred set anthropic` 이 다시 시작): 새 대화 메시지마다 거래 단계를 읽어 화면에 **제안**(거래는 움직이지 않음), 하루 1,500번 상한(`stages max` — 과금되는 호출을 셈). 지난 메시지는 `sudo g9crm stages backfill`(건수 · 어림 비용을 보고 yes). MQ VM · 새 비밀 없음. Apps Script 가 `crm-0.12.6`(13단계 · 메시지 단계 칩 · 대화의 인쿼리 단계 줄 [탐색] · [차량 제시] · [사진 보기] · 문의·검색은 확인용 · 임의 검색 이력)으로 바뀌어 두 파일을 다시 붙여넣습니다(아래 5).
- 0.12.4 → 0.12.5: DB 에 `018_marks`(`applied: 018_marks` — 수집기 마킹 요청 · 마킹 · 추적 소식). **MQ VM 도 바뀜** — `/studio` 에 `mark.set` · `mark.clear` · `mark.list`(→ `aaa.studio`) · `mark.result` · `mark.state` · `track.event`(→ `crm.studio`) 바인딩과 topic 쓰기 권한(이 실행이 더함 — 옛 판이면 화면 AAA 추적에 'MQ VM 설정이 옛 판입니다 — Cloud Shell 에서 0.12.5 키트로 bootstrap.sh 를 다시 실행하세요'). 새 서비스 · 새 비밀 없음 — 화면의 추적 요청은 `g9-crm-sync` 가 바로 보내고, `g9-crm-studio` 가 30초마다 승인된 차량 제시를 자동 마킹 · 거래가 끝난 고객의 추적 끝 · 못 보낸 요청(1분 뒤)과 답 없는 요청(30분 뒤, 그 뒤 6시간마다 2일까지)을 다시 보내고 답 · 추적 소식을 받음, 상태 파일 `state/marks.json`. Apps Script 가 `crm-0.12.5`(문의·검색의 AAA 추적 요청 · 대화 탭 고객 정보의 AAA 추적 · 이전 회차 사진 고르기)로 바뀌어 두 파일을 다시 붙여넣습니다(아래 5). 수집기 VM 은 수집기 키트 **v7.12.21** 이 먼저(`sudo g9 status` — 옛 수집기는 `mark.*` 에 답하지 않아 화면에 '수집기 답이 없습니다').
- 0.12.3 · 0.12.2 · 0.12.1 → 0.12.4: DB 에 `016_photo_thumbs` · `017_customer_pages`(`applied: 016_photo_thumbs, 017_customer_pages` — 썸네일 작업 · 고른 사진 저장 · 고객 페이지 칸; 0.12.2 이하면 `015_photo_info` 도). **`AAA_VM=g9-collector` 를 꼭 붙임** — 썸네일이 X5 로 옴(`sudo g9crm x5-check`). MQ VM 은 바뀌지 않음(0.12.3 을 거쳤으면). `g9-crm-studio` 가 `web.env` · `studio-pages.env` 를 더 읽음(고객 페이지 삭제). Apps Script 가 `crm-0.12.4`(썸네일 보기 · 고르기 · 고객 페이지 칸)로 바뀌어 두 파일을 다시 붙여넣습니다(아래 5). 수집기 VM 은 수집기 키트 v7.12.18 이 먼저(`sudo g9 status` · `sudo g9 encode x5 status`).
- 0.12.2 · 0.12.1 → 0.12.3: DB 에 `015_photo_info`(`applied: 015_photo_info` — 사진 정보 확인의 요청 · 답, 24시간 뒤 지움) · MQ VM 의 `/studio` 에 `photos.*` 바인딩 4개와 topic 쓰기 권한(이 실행이 더함 — 옛 판이면 화면 [사진 페이지 요청]에 'MQ VM 설정이 옛 판입니다') — Apps Script 가 `crm-0.12.3`([사진 페이지 요청]의 사진 정보 확인)으로 바뀌어 `Code.gs` · `Index.html` 을 다시 붙여넣습니다(아래 5).
- 0.12.1 → 0.12.2: DB 변경 없음(`schema is up to date`) — Apps Script 가 `crm-0.12.2`(사진 페이지 진행 표시)로 바뀌어 `Code.gs` · `Index.html` 을 다시 붙여넣습니다(아래 5).
- 0.10.x · 0.11.x → 0.12.5(0.12.0 키트는 쓰지 않음 — 0.8.0 전에 STUDIO 시안 브랜치 키트를 거친 사용자 VM 의 DB 에서 멈춤): (0.10.x 에서만) MQ VM 에 vhost `/studio` · 계정 `studio` · 교환기 `studio.flow` · 큐 `studio.in` · `aaa.studio` · `crm.studio`(+ `.dlq`)가 더해지고(bootstrap 이 맞춤 — 있던 vhost · 계정 · 비밀번호 · 큐 · 메시지는 그대로) CRM VM 은 MQ 접속 정보에 `/studio` 가 함께 들어가 `g9-crm-studio` 가 켜짐. DB 는 0.11.x 이면 `014_templates` · `015_photo_info` · `016_photo_thumbs` · `017_customer_pages` · `018_marks`, 0.10.x 면 `012_web_posts` · `013_web_drafts` · `014_templates` · `015_photo_info` · `016_photo_thumbs` · `017_customer_pages` · `018_marks` — 웹 표가 옛 이름 `007_web_posts` · `008_web_drafts` 로 적힌 DB(사용자 VM)는 설치 로그에 `renamed: 007_web_posts → 012_web_posts, 008_web_drafts → 013_web_drafts …` 뒤 `applied: 014_templates, 015_photo_info, 016_photo_thumbs, 017_customer_pages, 018_marks`(0.11.1 을 거쳤으면 `applied: 014_templates, …, 018_marks`, 0.12.x 를 거쳤으면 015 · 016 · 017 · 018 중 없는 것만: 확인 `sudo -u postgres psql -d crm -Atc "select version from crm_schema_migrations order by 1"` 에 `012_web_posts` · `013_web_drafts` · `014_templates` · `015_photo_info` · `016_photo_thumbs` · `017_customer_pages` · `018_marks` 가 있고 `007_web_posts` 가 없으면 됨). 0.12.1 부터 마이그레이션은 새 코드를 제자리에 놓기 전에 그 코드로 돌림 — 멈추면 코드 · 서비스는 옛 그대로. 마이그레이션 뒤 **정형 문구 v1 초안(T01~T11 · ko · en)이 승인 대기**로 들어감(없는 유형만 — 다시 실행해도 그대로). 설치 뒤 `sudo g9crm templates` 로 읽고 `sudo g9crm templates approve all`(승인하는 사람 이름을 물음). STUDIO 사진 페이지 승인을 쓰려면 `sudo g9crm cred set web`(웹 게시 인계는 쓸 때만 그 뒤 `sudo g9crm web-posts on` — 기본 꺼짐; 지난 설치가 0.11.x 면 켜져 있던 인계를 설치가 켜진 채 둠 — 설치 로그 `웹 게시 인계: 키트 0.11.x 에서 켜져 있던 그대로 켜 둡니다 …`, 0.11.x 는 `web.env` 가 있으면 늘 켰으므로 그 파일이 웹 갈래 키트 0.6.2~0.7.1 의 것이어도 그렇고, 서비스를 `systemctl` 로 꺼 두었어도 켜짐 — 쓰지 않으면 설치 뒤 `sudo g9crm status` 의 `[웹 게시 인계]` 를 보고 `sudo g9crm web-posts off`; 0.10.x 에서 바로 올리는데 웹 갈래 키트의 `web.env` 가 있으면 `웹 게시 인계: web.env 가 키트 0.11 전(…)의 것이라 꺼 둡니다 …` — 쓸 때만 `web-posts on`). 고객 사진 페이지(화면 [사진 페이지 요청]의 ② [요청])는 **꺼진 채**로 설치됨 — STUDIO 0.3.0(0.3.1) · 웹 설치 키트 0.1.10 · 수집기 v7.12.18 설치 뒤에만 `sudo g9crm studio pages on`(① 사진 정보 확인 · ② 썸네일 · 고른 사진 저장 · AAA 추적은 꺼져 있어도 됨). Apps Script 는 `crm-0.12.5` — 두 파일을 다시 붙여넣습니다. 수집기 · STUDIO VM 의 `/studio` 접속 정보는 0.4 의 한 줄씩(0.11.0 에서 이미 했으면 그대로).
- **다시 실행할 때는 처음과 같은 변수를 붙이세요** (승인자 · 검색 설정을 실행할 때마다 다시 씀). 웹훅은 변수가 없으면 지난 설정 그대로.

### 0.3 설치 로그

```bash
gcloud compute ssh g9-crm --zone asia-northeast3-a --tunnel-through-iap --command 'sudo journalctl -u g9-crm-setup -n 80 -o cat'
gcloud compute ssh g9-mq  --zone asia-northeast3-a --tunnel-through-iap --command 'sudo journalctl -u g9-mq-setup -n 80 -o cat'
```

### 0.4 MQ 계정을 경매 분석 VM · STUDIO VM 으로 옮기기

```bash
# 경매 분석(수집기) — /vector(검색 worker) · /studio(STUDIO 자료): 경매 분석 키트 v7.12.2 부터
gcloud compute ssh g9-mq --zone asia-northeast3-a --tunnel-through-iap --quiet --command 'sudo g9mq cred export aaa' 2>/dev/null \
 | gcloud compute ssh g9-collector --zone asia-northeast3-a --quiet --command 'sudo g9 cred import-mq'
# STUDIO VM — /studio 만 (STUDIO 키트의 bootstrap_studio.sh 를 실행했다면 이미 옮겨짐)
gcloud compute ssh g9-mq --zone asia-northeast3-a --tunnel-through-iap --quiet --command 'sudo g9mq cred export studio' 2>/dev/null \
 | gcloud compute ssh g9-studio --zone asia-northeast3-a --tunnel-through-iap --quiet --command 'sudo g9studio cred import-mq'
```

CRM 쪽 계정(`crm` — `/vector` · `/crm` · `/studio`)은 bootstrap 이 자동으로 옮깁니다(값은 화면 · 파일에 남지 않음). bootstrap 요약에도 위 두 줄이 그대로 나옵니다.

### 0.5 경매 분석 버킷 `norm/` 읽기 권한 빼기

```bash
gcloud storage buckets remove-iam-policy-binding gs://g9-g9auto-data \
  --member serviceAccount:g9-crm-vm@g9auto.iam.gserviceaccount.com --role roles/storage.objectViewer --all
```

### 0.6 관리 화면 (gcloud 가 깔린 PC 에서)

```bash
gcloud compute ssh g9-crm --zone asia-northeast3-a --tunnel-through-iap -- -L 8765:127.0.0.1:8765
```

→ 그 PC 의 브라우저 `http://localhost:8765`. Cloud Shell 의 '웹 미리보기'로는 열리지 않습니다(관리 화면이 다른 주소 이름을 거절).

---

## 1. g9-crm — `sudo g9crm <명령>`

| 명령 | 하는 일 |
| --- | --- |
| `status` | 서비스 · 버킷 · 승인자 · **AAA 검색**(MQ 연결 · release · 마지막 답 / norm/) · **경매 회차**(AAA 의 경매 개시 · 종료 알림, 키트 0.6.0) · **X5** · **`[웹 게시 인계]`**(켜짐 — 함수 주소 · 승인 방식 / 꺼짐 — `web-posts on` 전이면 그 명령, web.env 가 없으면 `cred set web` 부터, 키트 0.12.0) · **`[STUDIO]`**(웹 시안: MQ `/studio` 상태 · 받음 · 형식 오류 · 처리 오류 · 보냄 / 요청 중 · 승인 대기 · 실패 · 배포됨 · 승인 안 됨 · 대체됨 · 최근 오류 — `g9-crm-studio` 의 상태 파일, 10분 넘게 오래되면 그렇다고 · web.env 가 없으면 `승인 꺼짐` · 첫 줄 끝에 `· 고객 사진 페이지 켜짐/꺼짐`(`studio pages`, 꺼져 있으면 그 이유 한 줄), 키트 0.12.0 · 키트 0.12.11: `STUDIO 승인키: 등록됨 (날짜) · 이메일 앞 2자*** \| 없음 \| 막힘 — 키가 맞지 않음` · 고객 페이지 켜짐이면 `배포 뒤 링크 초안: 자동 \| 꺼짐`) · `[발송]`(`WA_SEND_ENABLED` · `TG_SEND_ENABLED` · 다음 줄 Telegram 취소 창 — 키트 0.12.11) · **WhatsApp 웹훅 · 연결** · **Telegram 웹훅 · 연결**(`[Telegram 웹훅]` · `[Telegram 연결]`, 키트 0.9.0 · 키트 0.12.11: `마지막 수신 …` · `!! 허용된 Telegram 회사 계정 연결이 없습니다` · `!! 꺼진 연결 n`) · **`[Telegram 계정(MTProto)]`**(연결 · 계정 · 연락처 맞춤 · 발송 켜짐/꺼짐 · 오늘 보냄 · 보낼 차례 · 오류 · 키트 0.12.11: `!! Business 봇이 받지 못한 고객 대화 n개`) · **ERP 접속 포인트**(키트 0.8.0) · **`[ERP 원장]`**(마지막 불러오기 — 파일 · 마감 날짜 · 바이어 · 계약 건수 · 오류, 키트 0.10.0 · **판매자 계좌 `…1234`**(끝 4자리만, 바뀐 뒤 7일은 `· 바뀜 <시각>`, 키트 0.12.0) — 최대 4줄) · **`[정형 문구]`**(`사용 중 N종 · 승인 대기 M종`(사용 중지한 유형이 있으면 `· 사용 중지 K종`) — 승인 대기가 있으면 읽기 · 승인 명령, 사용 중지가 있으면 다시 쓰는 명령, 키트 0.12.0) · 자격 증명 · 마지막 동기화 |
| `log [admin\|sync\|wa-webhook\|wa-worker\|tg-webhook\|tg-worker\|tg-user\|web-posts\|studio\|stage\|caddy]` | 로그 실시간 보기 (Ctrl+C 로 끝, 이름 없으면 CRM 전부) |
| `restart` | 켜져 있는 서비스 다시 시작 |
| `cred status` | 자격 증명 있음/없음 (값은 안 보임 — 키트 0.12.11 부터 `studio-key` 도) |
| `cred set anthropic` | 회사 Claude API 키 입력(안 보임) → 키 지문 고정 → (키트 0.12.6) 메시지 단계 서비스 `g9-crm-stage` 켬 · 다시 시작 |
| `cred set wa-hook` | WhatsApp 앱 시크릿 · 웹훅 확인 토큰(안 보임) → 웹훅 '연결 전' 모드로 켬 |
| `cred set wa` | (손으로 받은 값이 있을 때만) 앱 시크릿 · 확인 토큰 · 전화번호 ID · WABA ID · 접근 토큰 → 웹훅 · 수신 서비스 켬 |
| `wa app <앱 ID> <설정 ID>` | Meta 개발자 앱 ID · Embedded Signup 설정 ID 저장(공개 값) |
| `wa connect` | 1회용 연결 주소 → PC 브라우저에서 WhatsApp Business 앱 연결 → 계정 ID · 토큰 저장 · 앱 구독 · 서비스 다시 시작 (이때부터 24시간 안에 `wa sync`) |
| `wa status` | 연결 · 앱 구독 · 동기화 · 마지막 웹훅 + Meta 확인(번호 끝 4자리 · 플랫폼 · 구독 앱) |
| `wa subscribe` | 앱 구독(subscribed_apps) 다시 |
| `wa sync [contacts\|history\|both]` | 연락처 → 과거 대화 동기화 요청(연결 뒤 24시간 안 · 이 계정의 웹훅이 온 뒤 · 종류마다 한 번) |
| `cred set telegram` | (키트 0.9.0) CRM 에 쓸 Telegram 봇 토큰 입력(안 보임) → **저장하기 전에** 그 봇을 보임(`봇 @사용자명 (표시 이름 …) · Business Mode 켜짐\|꺼짐 · 웹훅: 없음\|이 CRM 주소\|다른 주소(<호스트>)` — 웹훅이 없는 봇이면 getUpdates 로 그 봇을 쓰는 프로그램이 멈춘다는 경고) → `yes`(경매 분석 알림 봇은 안 됨 — 다른 프로그램이 쓰지 않는 봇이면 있던 봇도 됨) → 웹훅 비밀 값 새로 만듦 → Telegram 웹훅 · 수신 서비스 켬 → 웹훅 등록(`tg webhook`). 토큰이 맞지 않거나 `yes` 가 아니면 아무것도 저장하지 않음. 0.9.1: Telegram 에 닿지 못하면 원인 코드(예: `ETIMEDOUT/ENETUNREACH`)와 토큰 없는 확인 명령(`curl -sI https://api.telegram.org` — 첫 줄 302 면 닿음)을 보이고, 응답 없는 호출은 1.5초 · 3초 뒤 두 번 더 |
| `tg webhook [--force]` | Telegram 에 웹훅 등록(`<공개 주소>/webhooks/telegram` · 비밀 값 · Business 업데이트만) → `봇 @…` · 등록 결과 · 다음 할 일. 다른 웹훅이 걸린 봇이면 멈춤(다른 프로그램의 봇이 아닌지 확인한 뒤 `--force`) |
| `tg webhook off` | 웹훅 등록 지움(deleteWebhook — 아직 전달 안 된 업데이트는 Telegram 이 24시간 보관) |
| `tg status` | 회사 계정(허용 · 허용 대기 · 거부 · 연결 · 권한 — 허용 대기 계정은 그 줄에 허용 · 거부 명령) · 수신함 · 첨부 + Telegram 확인(봇 · Business Mode · 웹훅 · 마지막 전달 오류) · (키트 0.12.11) 끝에 `[수신 점검]` — 메시지가 안 들어오는 까닭 14가지를 차례대로 ✓ · !!(고치는 명령) · -(확인 못 함), 회사 계정 세션이 30분마다 세는 `!! Business 봇이 받지 못한 고객 대화 n개` |
| `tg allow <사용자 ID>` | 연결한 회사 Telegram 계정 허용(사용자 ID 는 `tg status` 에 나옴) → 그때부터 그 계정의 1:1 대화 기록(보류분 포함). ID 없이 `tg allow` 는 아무것도 허용하지 않고 허용 대기 계정과 그 `tg allow <ID>` · `tg deny <ID>` 명령만 보임(종료 코드 2) |
| `tg deny <사용자 ID>` | 그 계정 거부 → 보류분을 지우고 앞으로 오는 것도 본문 없이 끝냄 |
| `tg media-retry` | 받지 못한 첨부('첨부 받기 실패')를 다시 받을 차례로 돌림 → 작업이 곧 다시 받음(일시 장애는 7일까지 저절로 다시 받고, 파일 자체 오류는 5번 — 그 뒤 실패로 남은 것을 원인이 풀린 뒤에) |
| `erp drive <폴더 URL 또는 ID>` | (키트 0.10.0) ERP 일 마감 원장이 있는 Google Drive 폴더 지정: drive.google.com 의 폴더 주소(`…/drive/folders/<ID>`) 또는 ID(PC 의 `G:\` 경로는 안 됨) → `crm erp-drive check` 로 그 폴더 이름과 최신 마감 원장(`재고관리대장_원장_마감_YYYYMMDD.json` · 크기 · 수정 시각)을 보이고 → `yes` → `/etc/g9-crm/erp.env` 저장 · 동기화 다시 시작(첫 불러오기는 1분 안). 공유가 안 됐으면 공유할 주소(`g9-crm-drive@…`)와 함께 멈춤 — 바꾼 것 없음 |
| `erp drive` · `erp drive off` | 지금 폴더와 공유할 주소(뷰어) 보기 · 자동 읽기 끄기(erp.env 지움 — 이미 들인 자료는 그대로) |
| `erp import [--force] [<JSON 경로>]` | 지금 한 번 불러오기 — 경로가 없으면 Drive 폴더의 최신 마감 원장(바뀐 것이 없으면 `바뀐 것 없음`, `--force` 는 그래도 다시), 경로를 주면 VM 의 그 JSON(원본은 원가 · 이익까지 든 파일 — 끝나면 지우라고 안내). 바이어 수가 반 넘게 줄어든 원장은 거절(그래도 들이려면 `--force`) |
| `erp auto [on\|off]` | (키트 0.12.9) ERP 거래 단계 자동 이동 — 켜짐(기본, 파일 없음 = 켬): ERP 문서에 이어진 **진행** 거래를 동기화마다 ERP 사실(P/I · 입금 · 정식 계약 · 완납 · 입고 · 선적 대기 · 출고 · 말소)대로 앞으로만 옮기고(작업자 `crm:erp`, 화면 'ERP 연동 (자동)'), 그 문의에서 제시한 차와 VIN 끝 6자리가 맞는 문서가 하나면 저절로 연결(종결 · 파기 · 문의보다 앞선 문서는 빼고, 같은 문서를 찾는 다른 거래가 있으면 잇지 않음) · 견적번호로 잡은 문서에 계약번호가 생기면 따라감. 보류 · 취소 · 완료 거래는 손으로만. `off` 는 0.12.8 처럼 제안 · [단계 반영]만(이미 옮겨진 단계는 그대로). `/etc/g9-crm/erp-auto.env` 에 쓰고 동기화 다시 시작. 인자 없으면 지금 상태 — `status` 의 `[ERP 원장]` 아래에도 |
| `search auto [on\|off]` | (키트 0.12.10) 새 문의 자동 탐색 — 켜짐(기본, 파일 없음 = 켬): 고객 문의(최근 3일 · 저장한 검색 없음)가 들어오면 다음 동기화에서 그 고객 + 조건식으로 AAA 검색(MQ, 못 하면 norm/)을 돌려 그 문의의 검색으로 저장(actor `crm:auto` · 한 번에 2건 · 새것부터 · 실패하면 10분 뒤 다시, 모두 3번 · 수신 거부 고객은 건너뜀). **보내는 것 없음** — 대화의 문의 띠에 추천이 뜨고 사람이 골라 [차량 제시] → 발송 승인 → AAA 추적. 인자 없이 지금 상태, `on` · `off` 는 `/etc/g9-crm/auto-search.env` 에 쓰고 동기화를 다시 시작(끄면 이미 저장한 검색 · 추천은 그대로) |
| `cred set tg-user` | (키트 0.10.0) 회사 Telegram 계정의 세션(MTProto) 만들기: 먼저 안내(회사 계정 전체에 닿는 로그인 · 하는 일 · 끊는 법) → my.telegram.org 에서 회사 계정으로 만든 api_id(숫자) · api_hash(화면에 안 보임) · 회사 계정 전화번호(+국가번호) → 로그인 코드(보통 회사 계정의 Telegram 앱으로, 아니면 SMS · 전화 · 이메일 — 화면 안내대로) · 2단계 비밀번호(쓰면 — 안 보임 · 저장 안 함) → `계정: <이름> @<사용자명> · 사용자 ID …1234` → `이 계정(…)이 회사 Telegram 계정입니까? 직원 개인 계정이면 안 됩니다 (yes 입력)` → `yes` 일 때만 저장 · `g9-crm-tg-user` 켬. 아니면 방금 만든 세션을 로그아웃하고 지움. 이미 세션이 있으면 새 세션을 확인한 뒤에 옛 세션을 로그아웃하고 바꿈(그때까지 옛 세션 그대로). 다른 창에서 `cred set\|clear tg-user` 가 돌고 있으면 거절. 로그인 · 확인 · 로그아웃은 전용 계정 `g9crm-tg` 로 실행. 발송은 꺼진 채(`tg send on` 전까지) |
| `cred clear tg-user` | 세션 끊기: 서비스 멈춤 → 로그아웃(Telegram 에서 이 VM 의 세션 종료) → 파일 지움 → 발송 꺼짐. 휴대폰 Telegram › 설정 › 기기에서 'G9 CRM (VM)' 을 종료해도 됨 |
| `tg send [on\|off]` | 승인한 Telegram 메시지를 회사 계정으로 보내기 켜기 · 끄기(`/etc/g9-crm/tg-send.env`, 세션이 있어야 on) — 동기화 · 관리 화면 · `g9-crm-tg-user` 다시 시작, 보낼 차례 줄을 보임. 끄면 승인했지만 아직 안 보낸 것은 남았다가 다시 켜면 나감 — 승인 뒤 72시간이 지난 것은 보내지 않음(`TG_SEND_MAX_AGE_HOURS`). 인자 없이는 지금 상태. 켜면 안내에 "승인자가 전용 주소에서 [보내기]한" 것도 포함, 인자 없이는 취소 창 값도 보임(키트 0.12.11) |
| `tg send delay [<초>]` | (키트 0.12.11) 승인한 Telegram 메시지가 나가기 전의 취소 창 — 그동안 전용 주소 화면 · 관리 화면의 [보내기 취소]로 멈춤(화면 문구의 초도 이 값 — 다음 동기화부터, 0 이면 [보내기 취소] 없음). 0~600초(`/etc/g9-crm/send-delay.env` 의 `CRM_SEND_DELAY_SECONDS`, 없으면 30, 0 = 곧바로) → 동기화 · 관리 화면 다시 시작(이미 보낼 차례인 것은 제 시각 그대로). 인자 없이는 지금 값, 그 밖은 사용법(종료 코드 2) |
| `tg contacts` | 연락처 다시 읽기를 요청(서비스가 다음 패스에 — 6시간마다 저절로도 읽음) |
| `tg user` | 회사 Telegram 계정 세션의 상태(연결 · 계정 · 연락처 맞춤 건수 · 발송 · 오늘 보냄 · 보낼 차례 · 24시간 실패 · 멈춤 · 오류) — DB 에서 읽음(세션을 열지 않음) |
| `privacy` | 회사 이름 · 연락 이메일 → 개인정보처리방침 `<공개 주소>/privacy` (Telegram 절 포함 — 고친 메시지의 이전 판 10개 · 지운 메시지도 표시와 함께 보관, AI 서비스에는 고객 이름과 알아볼 수 있는 연락처를 가려서 — 알아보지 못한 연락처는 그대로 갈 수 있다고. 같은 주소가 봇의 방침) |
| `erp feed [--after N] [--limit N]` · `erp ack --upto N` · `erp link <D-0001> <ERP 번호>` · `erp unlink <D-0001>` · `erp status` | ERP 접속 포인트 — 거래 변경 피드(JSON 줄) · 확인 · 연결 키 (`docs/ERP_INTERFACE.md`) |
| `stages` | (키트 0.12.6) 메시지 단계 — Claude(낮은 노력)가 대화 메시지마다 거래 단계 0(해당 없음) · 1~13 을 읽어 화면에 제안(거래는 움직이지 않음): 읽기 켜짐/꺼짐 · 오늘 실시간 호출 수(과금 — 거절 · 답 없음 포함) / 하루 상한 · 일괄 받음 · Claude · 담당자 · Claude 와 다름 · 기다림 · 실패 · 진행 중 일괄 |
| `stages on\|off` | 새 메시지 읽기 켬 · 끔(`/etc/g9-crm/stage.env` `CRM_STAGE_CLASSIFY` — 없으면 켜짐). 끄면 이미 보낸 일괄은 그대로 받아 옴 |
| `stages max [<건수>]` | 하루(KST) 실시간 호출 상한(`CRM_STAGE_DAILY_MAX` — 기본 1,500, 0 = 없음; 과금되는 호출을 셈 — 읽음 · 거절 · 답 없음 · 형식 밖 답, 다시 시작해도 그대로) — 없으면 지금 값. 넘으면 다음 날까지 기다림(지난 것은 backfill 로) |
| `stages backfill [<일수>]` | 지난 메시지(기본 90일, 한 번에 10,000건까지 — 최근 48시간은 실시간 읽기 몫)를 Message Batches(반값)로: 먼저 건수 · 어림 비용을 보이고 `yes` 를 받음 → `g9-crm-stage` 가 5분마다 확인해 결과를 받아 옴(보통 1시간 안, 최대 24시간). 일괄 요청 번호는 메시지 번호의 해시(CRM 번호를 보내지 않음). Anthropic 에 없다는 답이 24시간 이어지거나 29일이 지나면 실패로 닫고 그 메시지를 풀어 줌 |
| `stages cancel <일괄>` | (키트 0.12.6) 보낸 일괄 그만두기(번호는 `sudo g9crm stages` · `crm stages status --brief`): `yes` 를 받고 → Anthropic 에서 아직 처리 중이면 취소 → 닫고 그 메시지를 풀어 줌. 키 오류(401 · 403) · 429 · 5xx · 연결 오류면 아무것도 바꾸지 않음. Anthropic 이 모르는 일괄(404 — 다른 워크스페이스의 키?)은 24시간 동안 닫지 않음(키를 확인; 그 뒤에는 닫음 — `g9-crm-stage` 도 같은 때 실패로 닫음) |
| `stages export [<일수>] [--manual-only]` | 분류 학습 자료(JSONL — 가린 글 · 가명 번호 · Claude 의 단계 · 담당자의 단계, 고객 이름 · 전화 · CRM 번호 없음)를 `/srv/g9-crm/exports/message-stages-<시각>.jsonl` 에 root 0600 으로(기본 365일 · `--manual-only`: 담당자가 정한 것만). 저장소 · 채팅에 올리지 않음 |
| `templates` · `templates list [--all]` | (키트 0.12.0) 정형 문구(T01 인사 ~ T11 차량 사진 페이지 안내): 첫 줄 `정형 문구: 사용 중 N종 · 승인 대기 M종`(사용 중지한 유형이 있으면 `· 사용 중지 K종`, 다음 줄에 그 유형과 다시 쓰는 명령), 그 아래 유형 · 판 · 목적(답장 · 서비스 · 차량 제안) · 상태 · ko / en 문구 · 변수 — 승인하기 전에 읽음. `--all` 은 지난 판도. DB 만 읽음 |
| `templates seed` | v1 초안을 승인 대기로 넣기 — 없는 유형만(있는 것은 승인 · 지난 판 · 승인 대기 그대로). 설치가 마이그레이션 뒤에 자동으로 함 |
| `templates approve <Txx\|all>` | 승인: 유형(`T01` 처럼 — 소문자도 됨, `all` 은 승인 대기인 모든 유형)을 먼저 확인 → **승인하는 사람 이름**을 물음(화면에 보임 · 승인 기록에 남음, 빈 줄 · Ctrl+C 면 그만 — 바꾼 것 없음) → `crm templates approve <유형> --by=<이름>`: 승인 대기 → 사용 중, 그 유형의 이전 판은 지난 판. 사용 중지한 유형은 `approve <Txx>` 로 그 마지막 판을 다시 씀(`all` 에는 들지 않음 — 하나씩). 사용 중인 것만 화면의 [정형 문구]에 나옴(보내기는 지금처럼 발송 승인을 거침) |
| `templates retire <Txx>` | 그 유형을 그만 씀(결정하는 사람 이름을 물음 — `--by=`) → **`templates approve <Txx>` 로 다시 쓸 때까지** 화면의 [정형 문구]에서 빠짐(`seed` 로는 돌아오지 않음). 이미 만든 초안의 문구는 그대로 |
| `cred set web` | (키트 0.11.0 — 웹 게시 인계 · STUDIO 승인; 0.12.0 부터 인계는 `web-posts on` 으로 따로) 웹 플랫폼(Firebase 함수) 주소 · `CRM_WEBHOOK_SECRET`(웹 쪽 Secret Manager 와 같은 값) 입력(둘 다 화면에 안 보임 — 파이프로: `{ echo <함수 주소>; gcloud secrets versions access latest --secret CRM_WEBHOOK_SECRET --project <p>; } \| sudo g9crm cred set web`) → `web.env`(root 0600, 손으로 둔 `CRM_WEB_POSTS_MAX_RECIPIENTS` 와 `web-posts` 설정은 그대로) → 관리 화면 다시 시작(웹 시안 승인 `crmApproveDraft` 를 이 값으로). **웹 게시 인계는 켜지 않음** — 쓸 때만 `web-posts on`. 형식이 틀리면 아무것도 저장하지 않음. 발송은 꺼진 채 |
| `cred set studio-key` | (키트 0.12.11 — 소유자 결정 2026-10-26 "VM 보관 + 로그인 토큰") STUDIO 승인키를 VM 에 보관: STUDIO 멤버 이메일(웹 관리 화면의 승인자 · 소유자 — 전용 주소에 로그인하는 Google 계정과 같아야 함) → 승인키(화면에 안 보임, 두 번, 8자 이상) → `/srv/g9-crm/.creds/studio-key.env`(root 0600, 키는 base64 · 등록 시각) → `g9-crm-studio` 다시 시작. 전용 주소의 [사진 페이지 승인](승인자 · Google 로그인 30분 안 · 번호판 · VIN 라벨 확인 · 요청한 계정 = 이 이메일)이 이 키로 고객 페이지를 배포. 키가 STUDIO 에서 한 번 거절되면 다시 등록할 때까지 자동 승인을 모두 멈춤. `g9-crm-studio` 만 읽음(웹 API · 관리 화면은 안 읽음). 형식이 틀리면 아무것도 저장하지 않음(종료 코드 2) |
| `cred clear studio-key` | (키트 0.12.11) `studio-key.env` 지움 → `g9-crm-studio` 다시 시작 — 전용 주소의 [사진 페이지 승인]은 다시 등록할 때까지 멈춤(관리 화면 '웹 시안'의 승인키 입력은 그대로) |
| `web-posts [on\|off]` | (키트 0.12.0) 웹 게시 인계(웹이 승인키로 공개한 WhatsApp 게시 → CRM 발송 승인 대기열 · 결과 알림) 켬 · 끔 — 없으면 지금 상태. web.env 의 `CRM_WEB_POSTS_HANDOFF`(기본 off — `cred set web` 만으로는 꺼진 채) → `g9-crm-web-posts` 켬 · 멈춤, 설치를 다시 해도 그대로. WhatsApp 발송이 꺼져 있는 동안 인계된 게시는 보낼 수 없는 승인 대기로만 쌓이므로 웹 게시를 CRM 에서 받을 때만 켬 |
| `web-approval [crm\|web-key]` | 웹 게시 인계의 승인 방식 보기 · 바꾸기 — `crm`(기본: 사람이 CRM 화면에서 승인) · `web-key`(웹 승인키 승인을 발송 승인으로 봄 — 수신 동의는 다시 확인). 새로 받는 게시부터 |
| `web-sync` | 웹 게시 인계 한 번(게시 받아 오기 → 발송 계획 → 결과 알리기) — 건수만 출력(`crm web-posts --once`, web.env · DB). `web-posts on` 일 때만 |
| `studio` | 웹 시안(STUDIO 사진 페이지) 목록 — 요청 번호 · 상태 · 사유 · 사진 폴더/재고번호 · 미리보기/운영 주소 (DB 만) |
| `studio pages [on\|off]` | (키트 0.12.0 · 0.12.3 · 0.12.4) **고객 사진 페이지** 켜기 · 끄기 — 화면 발송 승인 카드 [사진 페이지 요청]의 ② [요청](`STUDIO_REQUEST`)과 관리 화면 '웹 시안'에서 고객에게 요청된 시안의 승인(`/etc/g9-crm/studio-pages.env` 의 `STUDIO_CUSTOMER_PAGES`, 설치가 그대로 둠). **기본은 꺼짐** — STUDIO 0.3.0(0.3.1) · 웹 설치 키트 0.1.10 · 수집기 v7.12.18 설치 뒤에만 켬(2026-10-19 결정): 그 전의 STUDIO(`g9-studio/1`)는 공개 홍보 사이트(g9-promo) 하나에 배포해, 고객 페이지를 승인하면 ① 공개 홍보 사이트의 재고 부분이 바뀌고 ② 켜 둔 채널(Facebook · Instagram)에 자동 게시되며 ③ 앞서 보낸 사진 페이지 링크의 내용도 바뀌고(주소가 하나) ④ 경매장 사진(K Car · 오토벨 · KOLON)은 STUDIO 0.3.0 · 수집기 새 판부터 ⑤ STUDIO 0.3.0 은 번호판 확인이 없는 고객 시안 승인을 거절 — 0.12.4 의 승인 양식에 그 체크 · 고객 전용 주소 · 거래 종료 삭제가 있음 — `on` 은 이것들을 보여 주고 `yes` 를 받음. 꺼져 있어도 [사진 페이지 요청]은 열려 ① 사진 정보 · ② 썸네일 · 고른 사진 저장(0.12.4)은 되고 ③ [요청]만 이유와 함께 꺼지며 VM 도 거절, 관리 화면은 고객 시안 대신 그 이유를 보임. 관리 화면 · CLI 의 웹 시안(고객 없음)과 이미 배포한 페이지의 [링크 보내기](T11)는 그대로. 동기화 · 관리 화면 다시 시작. 인자 없이는 지금 상태 |
| `studio pages keep [<일수>]` | (키트 0.12.4) 고객 페이지 삭제까지 날수 — 고객의 거래가 끝나고(완료 · 취소, 진행 중인 거래 없음) 며칠 뒤 `g9-crm-studio` 가 STUDIO `crmRemovePage` 로 지울지(1~365, 기본 15 — 2026-10-19 결정 "페이지는 거래 종료시 삭제 (기본 값=+15일 \| 설정 가능)"). `/etc/g9-crm/studio-pages.env` 의 `STUDIO_PAGE_KEEP_DAYS`; studio · 관리 화면 다시 시작. 인자 없이는 지금 값. **STUDIO 웹 관리 화면 설정의 보관 일수(기본 15 — 승인 시각부터, 매일 03:30 KST 만료)와 같게 두세요** — 두 쪽이 따로 세고 먼저 닿는 쪽이 내리며 뒤의 호출은 `already` 로 끝나 오류는 없지만, 다르면 짧은 쪽이 이깁니다 |
| `studio pages link [on\|off]` | (키트 0.12.11) 배포 뒤 링크 초안 — 켜짐(기본): 고객 사진 페이지가 배포되면 다음 동기화에서 그 고객의 T11 [링크 보내기] 초안을 발송 승인에 올림(actor `crm:auto` · 페이지마다 한 번 · 관문 그대로 · **보내지는 않음**). 못 만들면 이유가 고객 정보 사진 페이지 줄에. `/etc/g9-crm/studio-pages.env` 의 `CRM_AUTO_LINK`, on · off 는 동기화를 다시 시작. 인자 없이 지금 상태 |
| `studio-sync` | 웹 시안 한 번 — MQ `/studio` 연결 · `crm.studio` 에 쌓인 알림 받기 · 못 보낸 요청 다시 보내기(0.12.5 부터 AAA 마킹도 — 못 보낸 · 답 없는 요청, 승인된 차량 제시의 자동 마킹, 거래가 끝난 고객의 추적 끝. 세 서비스에 `CRM_STUDIO_ENABLED=0` 을 넣어 보내기를 꺼 두었으면 이 명령은 쓰지 마세요 — 그 설정은 유닛에만 있어 이 명령에는 닿지 않음), 건수만(`crm studio events --once`, mq.env · web.env(키트 0.12.4 — 거래 끝 페이지 내림) · DB — STUDIO 승인키는 읽지 않아 [사진 페이지 승인]은 처리하지 않음). 요청은 화면 발송 승인 카드의 **[사진 페이지 요청]**(VIS — 0.12.3 부터 KOLON 도; 0.12.4 부터 1:1 차량 제시 · 폴더 요청도 KOLON 포함) 또는 관리 화면 '웹 시안', 승인은 **관리 화면 '웹 시안'에서 승인키로**(키는 웹 함수로 한 번만 가고 MQ · 파일 · 로그에 남지 않음) · 키트 0.12.11 부터 고객 사진 페이지는 전용 주소 [사진 페이지 승인]으로도(`g9-crm-studio` 가 VM 에 보관한 키로) |
| `cred import-mq` | MQ 접속 정보 JSON(`g9mq cred export crm`)을 표준 입력으로 받아 저장 — `crm` 계정만 받음 · `/vector` · `/crm` · `/studio` 주소(`CRM_AMQP_URL` · `CRM_AMQP_URL_CRM` · `CRM_STUDIO_AMQP_URL`) · CA → `g9-crm-sync` 다시 시작 · `g9-crm-studio` 켬 · 관리 화면 다시 시작. 목록에 `/studio` 가 없으면(옛 MQ VM) 주의 줄 (bootstrap 이 씀 — 손으로 쓸 일 없음) |
| `mq-check [--release R]` | AAA 검색 MQ 왕복 한 번 → "worker 가 N ms 에 답함" / "worker 없음" |
| `x5-check ['<lot_key>' …]` | X5 출품 조회 한 번 (키 없이는 시험 키 — "없음"이 정상) |
| `web` | (키트 0.12.7) 전용 주소 https://g9-crm.web.app: 켜짐 · 이 VM 의 웹 API(:8794 — 로그인 전 401 이 정상) · 인터넷 쪽 주소의 응답(Hosting → Cloud Run → 이 VM) · 계정 목록. 돌아오는 주소(OAuth 리디렉션 URI) 확인은 Cloud Shell 의 `bash g9-crm-kit/cloud/web_firebase.sh --check` |
| `web user list` | 전용 주소 계정 · 역할 · 켜짐 — `APPROVERS` 계정은 표 없이 '설치 승인자(APPROVERS)' |
| `web user add <Google 이메일> <approver\|staff\|viewer>` | 더하기 · 역할 바꾸기 · 다시 켜기(다음 요청부터) — 승인자 = 모든 요청 · 직원 = 발송 승인 · 반려(키트 0.12.11: [보내기] · [보내기 취소] · [사진 페이지 승인]도) 빼고 · 보기 전용 = 요청 없음(키트 0.12.11: 고객이 보낸 사진도 못 봄) |
| `web user off <Google 이메일>` | 끄기 — 퇴사 · 휴대폰 분실(다음 요청부터 「사용 중지된 계정입니다」). 설치 승인자도 전용 주소만 끌 수 있음(Apps Script 는 버킷 권한 — bootstrap 의 `APPROVERS`) |
| `sync` | 버킷 동기화 한 번 (요청 처리 → 상태 파일 올리기; 서비스와 겹쳐도 요청은 한 번만 적용) |
| `migrate` | DB 마이그레이션 |
| `version` | 키트 · CRM 버전 |

### 서비스 (systemd)

| 유닛 | 내용 | 켜짐 |
| --- | --- | --- |
| `g9-crm-admin` | 관리 화면 127.0.0.1:8765 — 0.11.0: '웹 시안' 페이지(STUDIO 사진 페이지 요청 · 승인키 승인 — mq.env · web.env 를 읽음, 없으면 보기만) · 0.12.0: 계좌가 든 초안은 승인 때 계좌 확인 체크 · 고객 시안은 `confirm_public` 체크 | 설치 때 |
| `g9-crm-sync` | `crm cloud-sync` — 버킷 ↔ DB, 30초마다, MQ/X5 상태 파일 · ERP 일 마감 원장 읽기(`erp.env` 가 있으면 30분마다 · 화면의 [지금 불러오기] — 0.12.0: 판매자 계좌 `settings.seller` 도) · 바이어 연결 다시(5분마다) · `state/buyers.json` · 0.12.0: 화면 요청 `TEMPLATE_DRAFT`(정형 문구 초안 — ERP 값을 VM 이 다시 읽음) · `STUDIO_REQUEST`(사진 페이지 요청 — `studio pages on` 일 때만, mq.env 의 `/studio` 로 보냄, 없으면 거절) · `state/templates.json` · `state/web_pages.json` · 키트 0.12.11: [보내기](`send_now` — 초안 + 승인) · `DISPATCH_CANCEL` · `STUDIO_APPROVE`(요청 기록만 — 키 없음) · 배포 뒤 링크 초안 · `summary.json telegram_receive` · Telegram 취소 창(`send-delay.env`) | 설치 때 |
| `g9-crm-web-posts` | (키트 0.11.0) `crm web-posts --interval 60` — 웹 게시 인계: 웹이 승인키로 공개한 WhatsApp 게시(`postOutbox`) → CRM 발송 승인 대기열 → 결과 알림(`postResult`), 서명 `x-g9-signature` · 아무것도 보내지 않음(WhatsApp 발송은 꺼진 채) | `cred set web` 뒤 `web-posts on` 일 때만(0.12.0 — web.env 의 `CRM_WEB_POSTS_HANDOFF=on`, 설치를 다시 해도 그대로; 스위치 줄이 없는 web.env 는 지난 설치가 0.11.x 면 켜진 채, 그 밖은 꺼 둠 — 0.12.1) |
| `g9-crm-studio` | (키트 0.11.0) `crm studio events --interval 30` — MQ `/studio` 의 `crm.studio` 받기(시작 · 자료 받음 · 시안 준비 · 실패) → `crm_web_drafts`, 확인 못 받은 `draft.request` · `draft.released` 다시 보내기, 상태 파일 `/run/g9-crm-studio/status.json` · (키트 0.12.4) 거래 끝 고객 페이지 내림(`web.env` — `crmRemovePage`). 키트 0.12.5: **AAA 마킹** — 승인된 차량 제시의 차(문의한 고객 본인에게 간 것 · 설치 뒤 승인분) · 화면 [AAA 추적 시작]을 `mark.set`, 거래가 모두 끝난 고객 · [추적 끝]을 `mark.clear`, [추적 새로 고침]을 `mark.list` 로 수집기에 보내고(고객 id · 문의 id · 출품 키만 — 이름 · 연락처 없음; 화면 요청은 `g9-crm-sync` 가 먼저 보내고 이 서비스는 다시 보내기만) 답 `mark.result` · `mark.state` 와 추적 소식 `track.event` 를 받음(못 보낸 것은 1분 뒤, 답이 없거나 수집기 처리 오류면 30분 뒤, 그 뒤 6시간마다 2일까지 — 추적 끝은 나중의 추적 시작 뒤에 가지 않음; MQ VM 이 거절하면 10분 쉼; 처리 오류가 난 알림은 약 7분 동안 다시 해 본 뒤에야 DLQ 로(그동안 다른 알림은 기다림); `CRM_STUDIO_ENABLED=0` 이면 받기만). 키트 0.12.11: 전용 주소의 [사진 페이지 승인](5초마다 — VM 에 보관한 STUDIO 승인키 `studio-key.env` 로 `crmApproveDraft`, 이 서비스만 읽음) · 자기 임시 계정(`DynamicUser`)으로 실행 | MQ 접속 정보가 들어올 때(bootstrap 의 `cred import-mq`) |
| `g9-crm-stage` | (키트 0.12.6) `crm stages run --interval 20` — 메시지 단계: 48시간 안의 새 대화 메시지를 Claude 로 읽음(가린 글 — 그 메시지와 같은 고객의 앞 메시지 8개(14일 안, 600자씩)만, 고객 이름 · 번호 · CRM 번호 · 첨부 · 경매 원장 없음; 429 · 5xx · 연결 오류는 10분 뒤 · 5번까지 — 거절 · 답 없음 · 형식 밖 · 잘린 답은 과금 호출로 세고 다시 묻지 않음, backfill 도 다시 보내지 않음), backfill 일괄 결과 받기, 상태 `/run/g9-crm-stage/status.json` | 회사 Claude 키(`cred set anthropic`)가 있을 때 |
| `g9-crm-wa-webhook` | WhatsApp 웹훅 127.0.0.1:8790 (`/webhooks/whatsapp`) — 자기 uid · 수신함에 넣기만 | `cred set wa-hook` 뒤 |
| `g9-crm-wa-worker` | WhatsApp 수신 → 고객 · 메시지 로그 · 분류 · 문의 (연결된 계정 것만) | `wa connect` 뒤 |
| `g9-crm-tg-webhook` | Telegram 웹훅 127.0.0.1:8793 (`/webhooks/telegram`) — 자기 uid · 비밀 헤더 확인 · 수신함에 넣기만 · 봇 토큰 없음 | `cred set telegram` 뒤 |
| `g9-crm-tg-worker` | Telegram 수신 → 허용한 회사 계정만 → 고객 · 메시지 로그 · 분류 · 문의 · 첨부(20MB 이하 → 버킷 `media/telegram/`), 상태 파일 · 키트 0.12.11: 고객이 보낸 그림의 화면 사본(`previews/`, 600 KB 이하 — 14일 지난 것은 1시간마다 지움) | `cred set telegram` 뒤 (기록은 `tg allow <사용자 ID>` 뒤) |
| `g9-crm-tg-user` | (키트 0.10.0) 회사 Telegram 계정 세션 `crm tg-user --interval 5` — 자기 uid(`DynamicUser`) · 연락처(6시간마다 · `tg contacts`)를 바이어와 맞춰 맞은 것만 저장 · `TG_SEND_ENABLED=true` 일 때 승인한 Telegram 발송을 보냄(3초 간격 · 하루 100건) · 상태 `crm_tg_account_status` · 키트 0.12.11: 승인 뒤 취소 창이 지난 발송만 집음 · 봇이 그 계정에 연결 · 허용된 동안 30분마다 대화 목록으로 받지 못한 고객 대화를 셈(건수만) | `cred set tg-user` 의 `yes` 뒤(세션 파일이 있을 때만) |
| `caddy` | 웹훅 공개 경로 4개(`/webhooks/whatsapp` · `/webhooks/telegram` · `/connect/` · `/privacy`) — Cloud Run 중계면 VPC 안 :8791, 도메인이면 443 | 웹훅을 켤 때 |

```bash
sudo systemctl status g9-crm-sync        # 한 서비스 상태
sudo systemctl restart g9-crm-sync       # 한 서비스 다시 시작
sudo journalctl -u g9-crm-sync -n 100    # 지난 로그 100줄
```

### 파일 위치

| 위치 | 내용 |
| --- | --- |
| `/srv/g9-crm/app` | 설치된 코드 |
| `/etc/g9-crm/crm.env` | 비밀 아닌 설정 (버킷 · 승인자 · AAA 검색 · X5 주소 · 웹훅 방식 · 공개 주소 · 발송 꺼짐 `WA_SEND_ENABLED=false` · `TG_SEND_ENABLED=false`) |
| `/etc/g9-crm/wa-app.env` | Meta 앱 ID · Embedded Signup 설정 ID (공개 값) |
| `/etc/g9-crm/erp.env` | (키트 0.10.0) `ERP_DRIVE_FOLDER` — ERP 마감 원장 폴더 ID(`erp drive` 가 씀, 비밀 아님 0644, 설치가 그대로 둠). 손으로 `ERP_DRIVE_INTERVAL_MIN`(5~1440분, 기본 30)도 둘 수 있음 |
| `/etc/g9-crm/erp-auto.env` | (키트 0.12.9) `CRM_ERP_AUTO_STAGE=on\|off` — `erp auto` 가 씀(0644, 설치가 그대로 둠). 없으면 켬, `off`(대소문자 · 앞뒤 빈칸 무시)면 제안만 |
| `/etc/g9-crm/auto-search.env` | (키트 0.12.10) `CRM_AUTO_SEARCH=on\|off` — `search auto` 가 씀(0644, 설치가 그대로 둠). 없으면 켬, `off`(대소문자 · 앞뒤 빈칸 무시)면 새 문의를 저절로 검색하지 않음([탐색] 은 그대로) |
| `/etc/g9-crm/stage.env` | (키트 0.12.6) `CRM_STAGE_CLASSIFY=on\|off` · `CRM_STAGE_DAILY_MAX` — `stages on\|off` · `stages max` 가 씀(0644 root, 설치가 그대로 둠) — `g9-crm-stage` 가 읽음 |
| `/srv/g9-crm/exports/` | (키트 0.12.6) `stages export` 의 학습 자료(root 0700 폴더 · 파일 0600) |
| `/etc/g9-crm/tg-send.env` | (키트 0.10.0) `TG_SEND_ENABLED` — `tg send on\|off` 가 씀(crm.env 의 값보다 우선, 설치가 그대로 둠) |
| `/etc/g9-crm/send-delay.env` | (키트 0.12.11) `CRM_SEND_DELAY_SECONDS` — `tg send delay <초>` 가 씀(없으면 30초, 0644, 설치가 그대로 둠) — 동기화 · 관리 화면이 읽음 |
| `/etc/g9-crm/studio-pages.env` | (키트 0.12.0) `STUDIO_CUSTOMER_PAGES=true\|false` — `studio pages on\|off` 가 씀(0644 root, 없으면 꺼짐, 설치가 그대로 둠) — 동기화(`g9-crm-sync`) · 관리 화면(`g9-crm-admin`) · `sync` 가 읽음. (키트 0.12.4) `STUDIO_PAGE_KEEP_DAYS` — `studio pages keep`. (키트 0.12.11) `CRM_AUTO_LINK` — `studio pages link on\|off`(배포 뒤 링크 초안, 없으면 켬 — 동기화가 읽음) |
| `/srv/g9-crm/.creds/` | 비밀 (db · ingest-db · anthropic · wa-hook · wa-ids · wa-token · tg-ingest-db · tg-hook · tg-token · tg-user · mq · web · studio-key) — root 만 읽음(설치가 실행마다 0600 · root 로 맞춤) |
| `/srv/g9-crm/.creds/mq.env` | MQ 접속 — `CRM_AMQP_URL`(/vector) · `CRM_AMQP_URL_CRM`(/crm) · `CRM_STUDIO_AMQP_URL`(/studio, 키트 0.11.0) · `CRM_AMQP_CA`. `cred import-mq` 가 씀 — 동기화 · `g9-crm-studio` · 관리 화면 · `mq-check` · `studio-sync` 가 읽음 |
| `/srv/g9-crm/.creds/web.env` | (키트 0.11.0) `CRM_WEB_FUNCTIONS_URL` · `CRM_WEBHOOK_SECRET` · `CRM_WEB_POSTS_APPROVAL`(crm \| web-key) · `CRM_WEB_POSTS_HANDOFF`(on \| off — 웹 게시 인계 켬 · 끔, 0.12.0) — `cred set web` · `web-approval` · `web-posts` 가 씀, `g9-crm-web-posts` · 관리 화면(웹 시안 승인) · `g9-crm-studio`(키트 0.12.4 — 거래 끝 페이지 내림 · 0.12.11 — [사진 페이지 승인]의 `crmApproveDraft`) · `web-sync` · `studio-sync` 가 읽음(`status` 는 주소 · 방식만 보임 — 비밀 값은 안 읽음). 손으로 `CRM_WEB_POSTS_MAX_RECIPIENTS` 를 둘 수 있음 |
| `/srv/g9-crm/.creds/studio-key.env` | (키트 0.12.11) `STUDIO_APPROVER_EMAIL` · `STUDIO_APPROVAL_KEY_B64` · `STUDIO_KEY_SET_AT` — `cred set studio-key` 가 씀(root 0600), `g9-crm-studio` 만 읽음(자기 uid — 동기화 · 관리 화면 · `crm` 명령은 안 읽음, `status` 는 등록 날짜 · 가린 이메일만) |
| `/srv/g9-crm/.creds/tg-ingest-db.env` | Telegram 웹훅의 DB 계정 `crm_tg_ingest`(수신함에 넣기만) — 설치가 만듦, Telegram 웹훅만 읽음 |
| `/srv/g9-crm/.creds/tg-hook.env` | Telegram 웹훅 비밀 값(16진수 64자) — `cred set telegram` 이 만듦, Telegram 웹훅 · `tg webhook` 만 읽음 |
| `/srv/g9-crm/.creds/tg-user.env` | (키트 0.10.0) 회사 Telegram 계정 세션 — `TG_USER_API_ID` · `TG_USER_API_HASH` · `TG_USER_SESSION`. `cred set tg-user` 의 `yes` 뒤에만 생김(그 전에는 실행마다 다른 `tg-user.pending.*` — 확인용, 아니면 로그아웃하고 지움. 남아 있으면 `status` 에 `!!`). `g9-crm-tg-user` 와 로그인 · 로그아웃 · 계정 확인 명령만 읽음 |
| `/srv/g9-crm/.creds/tg-token.env` | Telegram 봇 토큰 — `cred set telegram` 에서 입력(저장 전 봇 확인은 그 실행의 환경으로만), `g9-crm-tg-worker` · `tg webhook [off]` · `tg status` 만 읽음(웹훅 · `status` 는 안 읽음) |
| `/srv/g9-crm/.tg-webhook-prev` | 공개 주소가 바뀌었는데 Telegram 웹훅을 아직 새 주소로 옮기지 못했을 때만 있음(전 공개 주소, root 0600) — 설치가 다시 등록에 성공하거나 `tg webhook`(성공) · `tg webhook off` 하면 지워짐 |
| `/srv/g9-crm/public/privacy.html` | 개인정보처리방침 (`sudo g9crm privacy`) |
| `/etc/g9-crm/mq-ca.pem` | MQ CA 인증서 |
| `/run/g9-crm-sync/status.json` | MQ · X5 연결 상태 (`status` 가 읽음) |
| `/run/g9-crm-tg-worker/status.json` | Telegram 봇 · 웹훅 · 회사 계정 · 수신함 · 첨부 건수 (작업이 패스마다 씀, 토큰 · 고객 정보 없음 — `status` 의 `[Telegram 연결]` 이 읽음; 키트 0.12.11: 마지막 수신 · 사본 수, `tg status` 의 [수신 점검] · 동기화(`summary.json telegram_receive`)도 읽음) |
| `/run/g9-crm-stage/status.json` | (키트 0.12.6) 메시지 단계 건수 · 오늘 실시간 읽음 · 오늘 과금 호출 수(상한이 세는 수) · 오늘 일괄 받음 · 진행 중 일괄 · 마지막 오류 종류 (`g9-crm-stage` 가 씀, 글 · 고객 정보 없음 — `status` 의 `[메시지 단계]` 가 읽음) |
| `/run/g9-crm-studio/status.json` | (키트 0.11.0) MQ `/studio` 상태 · 웹 시안 상태별 건수(0.12.5 부터 AAA 추적 건수 — 수집기 답 기다림 · 추적 중 · 받은 소식, MQ VM 이 거절해 쉬는 동안 그 까닭) (`g9-crm-studio` 가 30초마다 씀, 비밀번호 · 요청 내용 없음 — `status` 의 `[STUDIO]` 가 읽음; 키트 0.12.11: STUDIO 승인키 상태 — 등록됨 · 없음 · 막힘, 키 · 이메일 없음) |
| DB `crm_templates` · `crm_erp_seller` · `crm_web_drafts` · `crm_web_draft_links` · `crm_web_posts` | (키트 0.12.0 — `crm_web_drafts` · `crm_web_posts` 는 0.11.0) 정형 문구(판 · 상태 · 승인한 사람) · ERP 판매자 계좌(마감 원장의 `settings.seller` — 화면 · 로그 · 상태에는 끝 4자리만) · 웹 시안 · 그 시안을 받을 고객 · 웹 게시 인계 |

### CRM 명령 직접 (보통은 `g9crm` 으로 충분)

`g9crm` 이 환경 파일을 읽어 아래를 대신 실행합니다. 개발 · 점검용입니다.

| 명령 | 하는 일 |
| --- | --- |
| `crm migrate` | DB 마이그레이션 — 옛 이름 `007_web_posts` · `008_web_drafts` 가 적힌 DB 면 먼저 `012` · `013` 으로 바꿔 적고 `renamed: …` 한 줄(키트 0.11.1 · 0.12.1), 그 뒤 `applied: …` 또는 `schema is up to date`. 실패하면 `마이그레이션 <판> 적용 실패: …` |
| `crm admin [--host H] [--port P]` | 관리 화면 (루프백만) |
| `crm cloud-sync [--bucket B] [--interval S] [--once]` | 버킷 동기화 |
| `crm mq-check [--release R] [--lane interactive\|batch] [--timeout S]` | MQ 왕복 시험 |
| `crm x5-check [lot_key …]` | X5 조회 시험 |
| `crm wa-webhook [--port P]` · `crm wa-worker [--once]` | WhatsApp 수신 |
| `crm wa-connect --result-fd N` · `crm wa-subscribe` · `crm wa-sync [--type …]` · `crm wa-status [--remote] [--brief]` | WhatsApp 번호 연결 · 확인 (보통은 `sudo g9crm wa …`) |
| `crm tg-webhook [--port P]` · `crm tg-worker [--once] [--interval S]` | Telegram 수신 (웹훅 127.0.0.1:8793 — 봇 토큰을 읽지 않음 · 작업 — `--once` 는 JSON 보고 한 줄) |
| `crm tg-botinfo` · `crm tg-setwebhook [--force] [--previous-url URL]` · `crm tg-unsetwebhook` · `crm tg-status [--remote] [--brief]` · `crm tg-allow [--user ID]` · `crm tg-deny --user ID` · `crm tg-media-retry` | Telegram 토큰의 봇 확인(`TG_BOT_TOKEN`, DB 없음 — `cred set telegram` 이 저장 전에 씀) · 웹훅 등록(`--previous-url` = 이 CRM 의 전 웹훅 주소 — 거기 걸린 웹훅만 `--force` 없이 바꿈, 설치가 주소가 바뀌었을 때 씀) · 지우기 · 확인 · 회사 계정 허용(`--user` 없이는 허용 대기 목록만, 종료 코드 2) · 거부 · 실패한 첨부 다시 받기 (보통은 `sudo g9crm tg …`). `TG_SEND_ENABLED` 가 false 가 아니면 토큰을 쓰는 명령은 거절(종료 코드 2) |
| `crm privacy-page --company=… --contact=…` | 개인정보처리방침 HTML (표준 출력) |
| `crm erp feed\|ack\|link\|unlink\|status` | ERP 접속 포인트 |
| `crm erp-drive check --folder <ID 또는 URL>` · `crm erp-drive account` · `crm erp-import [--file <경로>] [--force]` · `crm erp-buyers-status [--brief]` | (키트 0.10.0) ERP 마감 원장 폴더 확인(Drive, DB 없음 — 첫 줄 `폴더: …`) · 공유할 서비스 계정 주소 · 지금 불러오기 · 마지막 불러오기들 (보통은 `sudo g9crm erp …`) |
| `crm tg-user-login --result-fd 3` · `crm tg-user-whoami` · `crm tg-user-logout` · `crm tg-user [--once] [--interval S]` · `crm tg-user-status [--brief]` · `crm tg-contacts-sync` | (키트 0.10.0) 회사 Telegram 계정 세션 — 로그인(세션은 3번 파일 기술자로만) · 계정 확인 · 로그아웃 · 서비스 · 상태(DB) · 연락처 다시 읽기 요청(DB). 한 세션은 한 프로세스만 — 서비스가 도는 동안 로그인 · 계정 확인 · 로그아웃 · `--once` 를 직접 실행하지 않음(보통은 `sudo g9crm cred set\|clear tg-user` · `tg user` · `tg contacts`) |
| `crm templates seed` · `crm templates list [--all]` · `crm templates approve <T01\|all> --by NAME` · `crm templates retire <Txx> --by NAME` | (키트 0.12.0) 정형 문구 — v1 넣기(없는 유형만) · 목록(첫 줄 `정형 문구: 사용 중 N종 · 승인 대기 M종`) · 승인(승인 대기 → 사용 중, 이전 판은 지난 판) · 사용 중지. DB 만 (보통은 `sudo g9crm templates …` — 이름을 물어 `--by` 로 넘김) |
| `crm web-posts [--site S] [--interval S] [--once]` | (키트 0.11.0) 웹 게시 인계 — `CRM_WEB_FUNCTIONS_URL` · `CRM_WEBHOOK_SECRET` · `CRM_WEB_POSTS_APPROVAL` (보통은 서비스 `g9-crm-web-posts` · `sudo g9crm web-sync`). 0.12.1 부터 `CRM_WEB_POSTS_HANDOFF=on` 이 아니면 DB · 웹에 닿기 전에 exit 2 |
| `crm studio request (--photo-prefix P \| --stock-ids A,B) [--reason …] [--by NAME]` · `crm studio events [--interval S] [--once]` · `crm studio status [--limit N]` | (키트 0.11.0) 웹 시안(STUDIO 사진 페이지) — 요청(참조 값만: 회차 사진 폴더 또는 VIS — 0.12.4 부터 KOLON 폴더도) · MQ `/studio` 알림 받기 · 목록. 승인은 관리 화면에서만 (보통은 화면 · 관리 화면 · `sudo g9crm studio` · `studio-sync`) |
| `crm messages import-export …` · `export-for-labeling` · `import-labels` · `train` | 대화 내보내기 가져오기 · 분류 학습 데이터 |
| `crm eval-search …` | 검색 품질 측정 (집계만) |
| `crm llm-pin [--env NAME] [--save]` | Claude 키 지문 확인 · 고정 |
| `crm version` | 버전 |

---

## 2. g9-mq — `sudo g9mq <명령>`

| 명령 | 하는 일 |
| --- | --- |
| `status` | 서비스 · 리스너(TLS 5671 + 127.0.0.1 clustering 만; **15672 가 보이면 0.5.1 로 bootstrap 다시 실행**) · vhost(`/vector` · `/crm` · `/studio`) · 계정(`crm` · `aaa` · `studio`) · 권한(`/studio` 는 topic 권한 — 각자 자기 몫의 routing key 만 씀) · **큐 대기 건수 · 소비자 수** · `/studio` 정책(`.dlq` 7일 · 1000건) · 인증서 만료일 |
| `cred export <crm\|aaa\|studio>` | 접속 정보 JSON(계정 · 비밀번호 · vhost · vhosts · 주소 · 포트 · CA)을 표준 출력으로 — **다른 VM 으로 바로 넘길 때만** (0.4). crm: `/vector` · `/crm` · `/studio` · aaa: `/vector` · `/studio` · studio: `/studio` 만 |
| `cred rotate <crm\|aaa\|studio>` | 비밀번호 새로 만들기 → crm 은 bootstrap 다시 실행, aaa · studio 는 0.4 의 그 줄 다시 실행 |
| `log` | RabbitMQ 로그 실시간 보기 (Ctrl+C 로 끝) |

```bash
sudo systemctl status rabbitmq-server
sudo journalctl -u rabbitmq-server -n 100
```

`status` 의 `[큐 /vector]` 에서 볼 것:

| 보이는 것 | 뜻 |
| --- | --- |
| `crm.search.reply` · `crm.search.reply.dlq` · `aaa.search.dlq` | 설치 때 만든 큐 (정상) |
| `aaa.search.vr-6.0.0-e1.interactive` + 소비자 ≥ 1 | AAA worker 가 붙음 → `g9crm mq-check` 성공해야 함 |
| 위 큐 없음 | AAA worker 가 아직 안 떴거나 접속 정보 없음 |
| `aaa.search.<다른 이름>.…` | AAA 와 CRM 의 release 이름이 다름 |
| `*.dlq` 대기 건수가 늘어남 | 형식이 틀린 메시지 — 로그 확인 |
| `[큐 /studio]` 의 `studio.in` · `aaa.studio` · `crm.studio`(+ `.dlq`) | 키트 0.11.0 의 웹 시안 큐 — 소비자: `studio.in` 은 STUDIO VM, `aaa.studio` 는 수집기 `g9-studio-data`, `crm.studio` 는 CRM `g9-crm-studio`. 0.12.3 부터 `photos.*`, 0.12.5 부터 `mark.set` · `mark.clear` · `mark.list`(→ `aaa.studio`) · `mark.result` · `mark.state` · `track.event`(→ `crm.studio`) 도 이 두 큐로 |

---

## 3. g9-collector (경매 분석) — `sudo g9 <명령>`

경매 분석 저장소의 명령입니다(키트 v7.12.9 기준 — 이 목록과 코드 비교는 v7.12.6 의 `cloud/g9` · `cloud/README.md` 에서 읽음; v7.12.21 의 `studio marks` 만 그 저장소 `docs/AAA_MARK_TRACK.md` 에서 더함). CRM 쪽에서는 바꾸지 않습니다.

### 3.1 운영

| 명령 | 하는 일 |
| --- | --- |
| `status` · `log` · `restart` | 서비스 · 자격 증명 · 최근 실행 / 수집 로그 / 예약 실행기 다시 시작 |
| `cred set kcar\|kolon\|glovis\|telegram` | 자격 증명 등록 (값은 안 남음). `telegram` 은 경매 분석의 **알림 봇**(getUpdates — 오토벨 주소 받기) — CRM 의 `sudo g9crm cred set telegram` 과 다른 명령이고, 이 봇을 CRM 에 쓰지 않음 |
| `schedule plan` | 수집 일정 다시 계산해 보기 |
| `report daily [--since]` | 일자별 출품 리스트 다시 만들기 |
| `photos run` | 사진 추출 요청 처리 · 썸네일 보관 |
| `archive [--date 날짜]` | 경매 데이터 보관 (버킷 `archive/`) |
| `anomaly scan [--since D]` | 이상값 다시 판정 |

### 3.2 수집 작업 (`job`)

| 명령 | 하는 일 |
| --- | --- |
| `job kcar\|glovis\|kolon CHECK` | 접속 · 세션 점검 |
| `job <site> LISTING` | 출품 목록 수집 |
| `job kcar SCHEDULE` | K Car 공개 회차 · 목록 탐색 |
| `job glovis NEXTINFO` | 오토벨 다음 회차 공지 → 일정 확정 |
| `job glovis ENTRY` | 오토벨 앱 [출품리스트] 주소로 세션 생성 (입력은 안 보임) |
| `job glovis PROBE` · `KEEPALIVE --quiet` | 오토벨 자동 진입 탐색 / 조용한 세션 유지 |
| `job system EOD` | 마감 작업 |

### 3.3 마킹 · 추적 (경매 분석의 CRM)

| 명령 | 하는 일 |
| --- | --- |
| `crm status` | 조건식 · 고객군 · 차량 클러스터 · 보낼 알림 |
| `crm run [--full]` · `crm refit` · `crm requests` · `crm alerts` | 한 번 실행 (평소엔 1분마다 자동) |
| `crm disc [show\|set <json>\|reset]` | 하위군 구분자 |
| `crm cgroups [list\|recommend\|accept\|dismiss\|delete\|clear]` | 클러스터 그룹 |

### 3.4 벡터북 인코더 (`encode`)

| 명령 | 하는 일 |
| --- | --- |
| `encode check` · `encode status` | 인코더 점검 · DB 버전 · 실행 기록 |
| `encode run [날짜 …]` | archive → 정규화 원장 + `norm/` 대시보드 (평소 23:20 · 08:40 자동) — **CRM 의 norm/ 검색이 읽는 파일** |
| `encode fetch-model` | 임베딩 모델(arctic-embed int8) 받기 |
| `encode reencode <날짜 …>` · `encode activate <버전>` | 새 코드북으로 다시 인코딩 · 활성 버전 전환 |
| `encode backfill` · `encode queue` · `encode help` | 남은 날짜 전부 · 대기열 · 명령 목록 |
| `vectors run` | 구조 벡터(코드북 v1) 남은 것 만들기 |

### 3.5 CRM 연결용 (`AAA_TASK_PROMPT_MQ_X5.md` · STUDIO 자료)

| 명령 / 서비스 | 하는 일 |
| --- | --- |
| `g9 cred import-mq` | (v7.12.2) MQ aaa 계정 · CA 받기 (0.4 의 받는 쪽) — `/vector`(검색 worker) · `/studio`(STUDIO 자료) 를 한 번에, 값은 표시하지 않음 |
| MQ 검색 worker | `aaa.search.<release>.interactive` · `.batch` 소비 → X3 응답 |
| X5 서버 `:8095 POST /x5/lots` | CRM VM 의 Google ID 토큰 확인 후 출품 조회 |
| `g9 studio status\|check\|log\|restart` · 서비스 `g9-studio-data` | STUDIO 자료 주고받기(MQ `/studio` · `aaa.studio`: `data.request` → `data.ready` — 사진 · 정규화 값, KOLON 은 거절) — 상태 · MQ 연결 확인(소비 안 함) · 로그 · 다시 시작 |
| `g9 studio once --prefix photos/<경매일>/<회사_회차>/ \| --stock VIS[,VIS…]` | 자료 한 번 만들어 검사만(MQ 로 보내지 않음, 셈만) |
| `g9 studio marks --inquiry <문의 id> \| --customer <고객 id>` | (v7.12.21) CRM 인쿼리 마킹 목록 — 활성 먼저(MQ 로 보내지 않음). `g9 studio status` 의 '인쿼리 마킹 n(해제 · 목록) · 추적 전달 n통/n건 · 마킹 만료 n' |

---

## 4. g9-studio (STUDIO) — `sudo g9studio <명령>`

Catalogue-STUDIO 저장소의 명령입니다(`web/studio/cloud/g9studio`). CRM 쪽에서는 바꾸지 않습니다. CRM 이 MQ `/studio` 로 웹 시안(사진 페이지)을 요청하면 STUDIO 가 수집기에서 자료를 받아 시안을 만들고, CRM 관리 화면 '웹 시안'의 승인키 승인으로 배포합니다.

| 명령 | 하는 일 |
| --- | --- |
| `status` | 서비스 · MQ 연결 · 기다리는 요청 · 빌드 중 · 처리 건수 · 접속 정보가 있는지(값은 표시 안 함) |
| `log [줄 수]` · `build-log <요청 번호>` | 작업기 로그(요청 번호 끝 8자리 · 건수 · 코드만) · 그 요청의 빌드 출력 끝 80줄 |
| `restart` · `once` | 작업기 다시 시작(빌드 중이면 그 요청을 한 번 더) · 서비스 대신 한 번(서비스가 돌고 있으면 쓰지 않음) |
| `check` | MQ(TLS 로그인 · `studio.flow` · `studio.in`) · GCS(`photos/` 읽기) · 웹 함수 · 빌드 도구 |
| `cred import-mq` · `cred set ci` · `cred status` | MQ studio 계정 받기(0.4) · `CI_WEBHOOK_SECRET`(표준 입력 한 줄) · 접속 정보 있음/없음 |
| `version` | 키트 · 작업기 · Node 버전 · 설치한 커밋 |

---

## 5. Apps Script 화면 · 전용 주소

| 주소 | 하는 일 |
| --- | --- |
| `https://g9-crm.web.app` | (키트 0.12.7 — `WEB_MODE=firebase`) 같은 CRM 화면을 Google 로그인으로 — 휴대폰 홈 화면에 추가. 승인자(`APPROVERS`) · 직원 · 보기 전용(`sudo g9crm web user …`). 요약 탭 '접속' 에 길 · 역할. 키트 0.12.11: 승인자의 [보내기](초안 + 승인 한 번 · 30초 취소 창) · [사진 페이지 승인](VM 에 보관한 STUDIO 승인키 · 30분 안 로그인) |
| `…/exec` | CRM 화면 (대화 — [대화 \| 바이어] · 고객 로그 · 거래 진행 · 발송 승인 · 문의·검색 · 메시지 로그 · 요약 — WhatsApp · Telegram 채널 표시, 바이어 칸(바이어 정보 · 계약 내역 · 대차 내역)) · 0.12.0: 입력란의 **[정형 문구]**(사용 중인 유형 · ko/en · ERP 계약 행 · 미리 보기 → 승인 요청) · **[최초 연락]** 표시 · 발송 승인 카드의 **[사진 페이지 요청]**(**기본 꺼짐** — VM 의 `studio pages on` 뒤에만, 꺼져 있으면 이유와 함께 꺼진 단추 · 사진 페이지는 모두 공개 홍보 사이트 g9-promo 의 같은 주소 — 승인하면 공개 사이트와 **이미 보낸 사진 페이지 링크**까지 새 페이지를 보여 줌) · 고객의 **사진 페이지** 칸(상태 · 배포됨이면 [링크 보내기]) · 계좌가 든 초안의 '입금 계좌 = G9 계좌 확인' 체크 · 0.12.2: 차량 제시 승인 카드와 고객의 사진 페이지 칸에 **진행**(관리 화면 '웹 시안'과 같은 상태 말 · 단계와 시각 · 실패 단계와 코드 · STUDIO 차례 동안 '마지막 소식 n분 전', 한계를 넘으면 '소식 없음 n분') · 0.12.3: [사진 페이지 요청]을 열면 수집기 사진 정보(차마다 경매장 사진 · 추출됨 · G9 촬영 · 페이지에 들어갈 사진, 넣을 수 없는 까닭, '수집기 자료에 없음' — 고객 사진 페이지가 꺼져 있어도) · 0.12.4: 차마다 [썸네일 ▾](수집기 X5 → CRM 버킷 24시간, 소유자 화면만) · 사진 고르기(차당 한 출품 24장, 누른 순서 = 페이지 순서) · [고른 사진 저장](수집기 원본 저장) · 고객 칸 '사진 페이지'에 고객 페이지 주소 · 보관 · 삭제 예정 · 0.12.5: 문의·검색에서 문의를 펼치면 저장된 검색 결과(VIS 가 있는 차)마다 체크 → **[AAA 추적 시작 (n대)]** · **[추적 끝]** · **[추적 새로 고침]** · 차마다 추적 상태('추적 중' · '추적 요청 중' · '추적 끝 — 14일 재출품 없음' · '추적 끝') · 대화 탭 **고객 정보의 'AAA 추적'**(문의별 차 · 경매 소식 — 재출품 · 시작가 변경 · 결과 · 다른 경매장 동시 출품 · 14일 재출품 없음, 낙찰가는 내부 확인용 · **[추적 끝]**) — 차량 제시를 승인하면 그 차들은 자동으로 추적, 고객의 거래가 모두 끝나면 자동으로 끝 · [썸네일 ▾]에서 **이전 회차** 출품의 사진도 고르기(차당 한 출품) · 0.12.6: 거래 **13단계**(인쿼리 1~3 · 계약 4~9 · 물류 10~13) · 거래 상세의 'ERP 가 보여 주는 단계'(제안만) · 메시지마다 **단계 칩**(Claude 가 읽은 단계 · 확신 · 근거 — 눌러서 고침 = 학습 자료, 거래는 그대로) · 대화의 **인쿼리 단계 줄**(1 인쿼리 → 2 탐색 → 3 제시 · 검색 결과 체크 · [탐색](검색 저장) · [차량 제시 (n대)](승인 대기로) · [사진 보기](수집기 썸네일, 내부 확인용) · AAA 추적) · 문의·검색은 **확인용**(고객별 묶음 · 단계 · 제시) + **임의 검색**과 그 이력(90일 · 200건 — 다시 열기 · 사진 보기) · 0.12.11: 말풍선의 첨부 칩 · 고객이 보낸 그림의 [사진 보기](승인자 · 직원) · 보낼 차례 발송의 [보내기 취소](승인자) · 요약의 'Telegram 받기' |
| `…/exec?diag` | 버킷 연결 · 상태 파일 시각(0.10.0 부터 `buyers.json`, 0.12.0 부터 `templates.json` · `web_pages.json`, 0.12.3 부터 `photo_info.json`, 0.12.4 부터 `photo_picks.json`, 0.12.5 부터 `marks.json` 포함) · `crm-0.12.11` · 처리 대기 요청 |

갱신: `Code.gs` · `Index.html` 붙여넣기 → `BUCKET` 다시 넣기 → **배포 관리 → 연필 → 버전: 새 버전 → 배포** (주소 유지). 키트 0.9.0 에서 `GS_VERSION` 이 `crm-0.9.0`, 0.10.0 에서 `crm-0.10.0`, 0.12.0 에서 `crm-0.12.0`, 0.12.2 에서 `crm-0.12.2`, 0.12.3 에서 `crm-0.12.3`, 0.12.4 에서 `crm-0.12.4`, 0.12.5 에서 `crm-0.12.5`, 0.12.6 에서 `crm-0.12.6`, 0.12.7 ~ 0.12.11 에서 `crm-0.12.7` ~ `crm-0.12.11` 으로(0.11.x 는 `crm-0.10.0`, 0.12.1 은 `crm-0.12.0` 그대로) 바뀌어 그 전 판에서 올 때 두 파일을 다시 붙여넣습니다.

---

## 6. 상황별 바로 찾기

| 상황 | 어디서 | 명령 |
| --- | --- | --- |
| 전체 상태 한눈에 | g9-crm | `sudo g9crm status` |
| 화면에 새 내용이 안 뜸 | g9-crm | `sudo g9crm sync` → `sudo g9crm log sync` |
| 승인 요청이 "처리 대기"로 남음 | g9-crm | `sudo g9crm log sync` (승인자 계정 · 오류 확인) |
| "AAA worker 없음" | g9-mq → g9-crm | `sudo g9mq status` 의 큐 · 소비자 → `sudo g9crm mq-check` |
| AAA 반환 값이 시험 대역만 나옴 | g9-crm | `status` 의 `[AAA 검색]` 줄 — MQ 실패면 norm/ 으로 대신함 · 키트 0.12.12: '출품 창' 줄이 있으면 그 시각까지 날짜 없는 검색은 norm/(경매 분석이 출품 창 §8 전 — 0대 답 포함) |
| 날짜 없는 검색이 '검색 결과가 없습니다.' | g9-crm | `sudo journalctl -u g9-crm-sync --since today --no-pager \| grep "mq search"` — 0.12.11 까지는 경매 분석의 0대 답을 그대로 받음(0.12.12 로 올림). norm/ 읽기는 `gcloud storage ls 'gs://g9-g9auto-data/norm/dashboard_*' \| tail`(`gsutil ls …/norm/` 은 조건부 권한 때문에 403) |
| 0.12.8 까지 저장된 검색의 출품이 "제외 — 경매 진행 중 — 0.12.8 까지 제시 안 함(Q67) …" · 유찰 차가 "경매 종료 뒤" | g9-crm | 정상 — 0.12.9 부터 진행 중 출품은 예측 낙찰가로 제시(Q168), 그 전 검색은 그때 이유 그대로. 유찰은 회차 마감(= 경매 종료)까지 희망가(Q68). `status` 의 `[경매 회차]` — AAA 알림이 없으면 경매일 · 시각, 종료를 모르면 18:00 으로 판단 |
| 검색 결과의 사진 줄이 "X5 꺼짐 — 사진 확인 안 함" | g9-crm | `CRM_X5_URL` 없음 또는 `CRM_THUMBS=off` — `status` 의 `[X5 출품 조회]`, Cloud Shell 에서 `AAA_VM=g9-collector` 를 붙여 bootstrap 다시 실행 |
| 사진 줄이 "수집기 판이 낮음 — 사진 조회 안 됨" | g9-collector | 수집기 v7.12.18 전 — 수집기 VM `sudo g9 encode x5 status` |
| norm/ 날짜가 오래됨 | g9-collector | `sudo g9 encode status` → `sudo g9 encode run` |
| X5 연결 확인 | g9-crm | `sudo g9crm x5-check '<lot_key>'` |
| Claude 키 등록 · 교체 | g9-crm | `sudo g9crm cred set anthropic` (켜져 있는 Telegram 작업도 다시 시작) |
| WhatsApp 켜기 · 번호 연결 | Cloud Shell → g9-crm | 0.2 에 `WEBHOOK_MODE=cloudrun` → `sudo g9crm cred set wa-hook` → `wa app` → `privacy` → Meta 확인 및 저장 → `wa connect` → 시험 메시지 → `wa sync` (cloud/README 10장) |
| WhatsApp 연결 상태 | g9-crm | `sudo g9crm wa status` |
| Telegram 켜기 · 회사 계정 연결 | Cloud Shell → 휴대폰 → g9-crm | 0.2(0.9.0 키트) → 봇 Business Mode(@BotFather) → `sudo g9crm cred set telegram`(저장 전에 나오는 봇이 맞는지 보고 `yes`) → 회사 계정 앱 › 설정 › Telegram Business › 챗봇(대화 범위 '모든 1:1 대화'(제외 목록) — 개인 대화만 '제외'에 추가 · '선택한 대화만'은 쓰지 않음 · 권한 모두 끔(잠겨 켜진 항목은 그대로)) → `sudo g9crm tg status` → 회사 계정 줄의 `sudo g9crm tg allow <사용자 ID>` → 시험 메시지 → `sudo g9crm privacy` (cloud/README 18장) |
| Telegram 메시지가 CRM 에 안 옴 | g9-crm | `sudo g9crm status` 의 `[Telegram 연결]`(마지막 수신 · `!!` 줄) → `sudo g9crm tg status` 끝의 `[수신 점검]` — 첫 `!!` 줄의 명령부터 → `!! Business 봇이 받지 못한 고객 대화 n개` 면 휴대폰 챗봇 설정의 대화 범위('모든 1:1 대화' · 개인 대화만 제외) → `sudo g9crm log tg-worker` · `log tg-webhook` |
| 고객이 보낸 사진이 화면에서 안 보임 | g9-crm | (키트 0.12.11) 말풍선의 [사진 보기](승인자 · 직원 — 보기 전용 계정은 안 보임). 칩만 있으면 사본이 없음: '받는 중' = 아직 받는 중 · '20MB 넘음' = Telegram 에서 보기 · '실패' = `sudo g9crm tg media-retry`. 14일 지난 사본은 지워짐 — 원본은 Telegram · 버킷 `media/telegram/`. 로그: `sudo g9crm log tg-worker` 의 `preview failed error=…` |
| Telegram 웹훅 오류 · 웹훅 없음 | g9-crm | `sudo g9crm tg status` → `sudo g9crm tg webhook`(다른 웹훅이 걸린 봇이면 멈춤 — 확인 뒤 `--force`) → `sudo g9crm log tg-webhook` · `log caddy` |
| 공개 주소를 바꾼 뒤(도메인 ↔ 중계 · 중계를 다시 만듦) · 설치에 `!! Telegram 웹훅을 새 주소로 다시 등록하지 못했습니다` | Cloud Shell → g9-crm | 설치가 웹훅을 새 주소로 다시 등록(실패하면 다음 실행마다 다시) — 바로 하려면 `sudo g9crm tg webhook`(이 CRM 의 전 주소가 남아 멈추면 확인 뒤 `--force`). 새 도메인이면 DNS 가 퍼진 뒤에 |
| Telegram 첨부를 받지 못함(`첨부 받기 실패 F`) | g9-crm | 일시 장애는 7일까지 저절로 다시 받음. 실패로 남은 것은 원인이 풀린 뒤 `sudo g9crm tg media-retry` → `sudo g9crm tg status` 의 `[Telegram 첨부]` |
| 모르는 Telegram 계정이 '허용 대기' | g9-crm | `sudo g9crm tg status` 로 사용자 ID 확인 → `sudo g9crm tg deny <사용자 ID>` |
| Telegram 끄기 | g9-crm | `sudo g9crm tg webhook off` (서비스까지는 cloud/README 18장 '끄기') — `WEBHOOK_MODE=off` 전에 먼저 |
| ERP 원장 자동 읽기 켜기 | Google Drive → g9-crm | 마감 원장 폴더 › 공유 › `g9-crm-drive@<프로젝트>.iam.gserviceaccount.com`(bootstrap 요약 · `sudo g9crm erp drive`)을 '뷰어'로 → `sudo g9crm erp drive <폴더 URL>` → `yes` → `sudo g9crm status` 의 `[ERP 원장]` (cloud/README 19장) |
| 화면의 바이어 · 계약이 ERP 와 다름 | g9-crm | `sudo g9crm status` 의 `[ERP 원장]`(마감 날짜 · 오류) → `sudo g9crm erp import`(지금) → 그래도 다르면 ERP 에서 그날 마감 원장이 폴더에 올라갔는지 |
| ERP 원장 폴더를 읽지 못함(`!! … 공유 …`) | Google Drive → g9-crm | 폴더 공유 대상이 `g9-crm-drive@…` 인지(뷰어) → `sudo g9crm erp drive <폴더 URL>` 다시. 공유가 막히면(회사 Workspace 의 외부 공유 제한 — 이 GCP 프로젝트는 gmail 계정 소유) Workspace 관리자에게 이 주소와의 공유를 허용해 달라고 함. `토큰을 만들 권한이 없습니다` 면 Cloud Shell 에서 bootstrap 다시 |
| 회사 Telegram 계정 세션 만들기 · 바꾸기 | my.telegram.org → g9-crm | 회사 계정 번호로 my.telegram.org › API development tools → api_id · api_hash → `sudo g9crm cred set tg-user` → `sudo g9crm tg user` → 보낼 준비가 되면 `sudo g9crm tg send on` (cloud/README 19장) |
| 승인한 Telegram 메시지를 멈추기 | 전용 주소 화면 · g9-crm 관리 화면 | (키트 0.12.11) 승인 뒤 30초 안에 전용 주소 화면(대화 말풍선 · 발송 승인의 최근 결정 — 웹 API 가 그 자리에서 처리)이나 관리 화면 `/approvals` 최근 결정의 [보내기 취소](승인자만) — Apps Script 화면에는 없음(그 요청은 다음 동기화 때 읽혀 대개 늦음). 창이 지난 것 · 발송기가 이미 시도한 것은 취소 못 함 — 그때 모든 Telegram 발송을 멈추려면 `sudo g9crm tg send off`. 보낸 글은 CRM 이 지울 수 없음. 창 바꾸기: `sudo g9crm tg send delay <초>` |
| CRM 에서 Telegram 으로 보내기가 안 됨 | g9-crm | `sudo g9crm tg user`(연결 · 발송 켜짐 · 보낼 차례 · 멈춤 · 오류) → 꺼짐이면 `sudo g9crm tg send on` · '다시 로그인' 이면 `sudo g9crm cred set tg-user` · `PEER_FLOOD` 면 24시간 기다림 → `sudo g9crm log tg-user` |
| 회사 Telegram 세션 끊기 | g9-crm (또는 휴대폰) | `sudo g9crm cred clear tg-user` (또는 휴대폰 Telegram › 설정 › 기기 › 'G9 CRM (VM)' 종료 뒤 `cred clear tg-user`) |
| ERP 피드 보기 | g9-crm | `sudo g9crm erp status` · `sudo g9crm erp feed` |
| 정형 문구 승인(설치 뒤 처음 · 새 판이 들어온 뒤) | g9-crm | `sudo g9crm status` 의 `[정형 문구]` → `sudo g9crm templates`(ko · en 문구 · 변수 읽기) → `sudo g9crm templates approve all`(또는 유형 하나 `approve T04`) — 승인하는 사람 이름을 물음 → 화면의 [정형 문구]에 나옴 |
| 정형 문구 하나를 그만 쓰기 · 다시 쓰기 | g9-crm | `sudo g9crm templates retire <Txx>`(이름을 물음) — 다시 쓸 때까지 화면에서 빠짐, 이미 만든 초안은 그대로. 다시 쓰기: `sudo g9crm templates approve <Txx>`(그 마지막 판 — `approve all` · `seed` 로는 돌아오지 않음) |
| 화면의 [정형 문구]가 비어 있음 | g9-crm | `status` 의 `[정형 문구]` 가 `사용 중 0종 · 승인 대기 M종` 이면 승인 전 → 위 승인. `사용 중지 K종` 이 있으면 그만 쓴 유형 → `sudo g9crm templates approve <Txx>` 로 하나씩 다시. `정형 문구가 없습니다` 면 `sudo g9crm templates seed` · `확인 실패` 면 `sudo g9crm templates`(crm 오류가 나옴 — DB · 마이그레이션) |
| 송금 안내(T04) 초안이 거절됨 · 계좌가 다르다고 나옴 | g9-crm | `status` 의 `[ERP 원장]` 의 `판매자 계좌 …1234`(끝 4자리 · `바뀜` 표시) — 계좌는 ERP 원장의 판매자 설정(`settings.seller`)에서만 옴. `판매자 계좌 없음` 이면 ERP 에서 판매자 설정을 넣고 마감 원장을 다시 올린 뒤 `sudo g9crm erp import` |
| STUDIO 사진 페이지가 안 만들어짐 · '요청됨'에 머묾 | g9-crm → g9-mq → g9-studio | `sudo g9crm status` 의 `[STUDIO]`(MQ 상태 · 최근 오류) → `sudo g9crm studio`(그 요청의 상태 · 사유) → `sudo g9mq status` 의 `[큐 /studio]`(소비자 — STUDIO VM · 수집기) → `sudo g9studio status` · 수집기 `sudo g9 studio status` |
| 사진 페이지 요청이 'MQ(/studio) 접속 정보가 없습니다'로 거절됨 | Cloud Shell → g9-crm | 0.2 다시 실행(MQ VM 에 `/studio` · CRM 에 접속 정보) → `sudo g9crm status` 의 `[STUDIO]` |
| [사진 페이지 요청]의 ② [요청]이 꺼져 있음 · '고객 사진 페이지 요청이 꺼져 있습니다'로 거절됨 · 관리 화면에 고객 시안 승인 칸이 없음 | g9-crm | 키트 0.12.0 의 기본(꺼짐) — 그 전의 STUDIO 는 공개 홍보 사이트를 덮어쓰고 자동 게시. 0.12.3 부터 ① 사진 정보는 꺼져 있어도 됨. STUDIO 0.3.0(0.3.1) · 웹 설치 키트 0.1.10 · 수집기 v7.12.18 설치 뒤(요청마다 주소 · 자동 게시 없음 · 경매장 사진 · 번호판 확인) `sudo g9crm studio pages on`(한계를 보고 `yes`) → `sudo g9crm status` 의 `[STUDIO]` 첫 줄 `고객 사진 페이지 켜짐` |
| [사진 페이지 요청] ①이 '수집기 답이 없습니다' | g9-crm · 수집기 | 지금 수집기는 `photos.info` 를 아직 받지 않음(수집기 새 판부터) — ② 는 사진 정보 없이 요청할 수 있음. 'MQ VM 설정이 옛 판입니다'면 Cloud Shell 에서 0.12.3 키트로 bootstrap 다시 |
| [썸네일 ▾] 이 '수집기가 아직 썸네일 · 고른 사진 저장을 받지 않습니다' | 수집기 | 수집기 VM 이 v7.12.17 이하 — 수집기 키트 v7.12.18 설치(`sudo g9 status` · `sudo g9 encode x5 status`) |
| '썸네일을 볼 수 없습니다 — 이 VM 에 X5 연결(CRM_X5_URL)이 없거나 …' | g9-crm | 설치 때 `AAA_VM=g9-collector` 가 빠짐 — 붙여서 Cloud Shell bootstrap 다시, `sudo g9crm x5-check` |
| AAA 추적이 '추적 요청 중'에 머묾 · '수집기 답이 없습니다 — 수집기 v7.12.21 이상인지 확인하세요' | 수집기 | 수집기 VM 이 v7.12.20 이하(옛 수집기는 `mark.*` 를 버림) — 수집기 키트 v7.12.21 설치 뒤 `sudo g9 status` · `sudo g9 studio status` 의 '인쿼리 마킹'. CRM 은 답 없는 요청을 30분 뒤, 그 뒤 6시간마다 2일까지 다시 보냄 — 바로 하려면 그 차들을 다시 체크해 [AAA 추적 시작] |
| AAA 추적 요청이 'MQ VM 설정이 옛 판입니다 — Cloud Shell 에서 0.12.5 키트로 bootstrap.sh 를 다시 실행하세요' · `[STUDIO]` 아래 'AAA 추적 보내기 쉼(10분마다 다시)' | Cloud Shell → g9-mq | MQ VM 의 `/studio` 에 `mark.*` · `track.event` 권한 · 바인딩이 없음 — 0.2 를 0.12.5 키트로 다시(요청은 남아 있다가 다시 감 — 거절된 뒤 `g9-crm-studio` 는 10분마다) · `sudo g9mq status` 의 `[topic 권한 /studio]`(crm 에 `mark\.set|mark\.clear|mark\.list` 가 있어야) · `[키트]` |
| 문의·검색 결과에 체크 칸이 없음 · '추적은 저장된 검색 결과에서만 — 이 결과는 미리 보기입니다' | g9-crm | 아직 검색이 저장되지 않은 문의의 미리 보기(MQ · 시험 대역) — VM 은 출품을 저장된 검색(없으면 그 차의 저장된 최근 출품 — 미리 보기의 출품과 다를 수 있음)에서 찾음. 문의가 검색되면 그 결과로 체크 |
| AAA 추적 요청에 '더 나중의 요청이 먼저 가서 보내지 않았습니다 (추적 끝 · 추적 시작의 차례)' | g9-crm | 같은 문의의 [추적 끝]과 [AAA 추적 시작](또는 자동 마킹 · 거래 종료 추적 끝)이 거의 동시에 — 나중 것만 감(추적 끝이 나중의 추적 시작을 지우지 않게 문의마다 잠가서 차례를 지킴). 다시 하려면 그 단추를 다시 |
| AAA 추적 칸에 '수집기에 없는 출품' · '식별 불가' | 수집기 | 수집기가 그 출품을 모르거나(재배정 · 취소) VIN · 차량번호가 없어 추적할 수 없음 — 다른 차로 |
| 관리 화면 고객 시안 승인 '번호판 · VIN 라벨 확인 체크가 필요합니다' | g9-crm 관리 화면 | 미리보기에서 번호판 · VIN 라벨을 확인하고 체크(가림은 선택 — 2026-10-19 결정) |
| 사진 페이지 승인(배포) | g9-crm 관리 화면 | 0.6 터널 → `http://localhost:8765` 의 '웹 시안' → 승인자 이메일 · 승인키(웹 플랫폼에서 정한 것 — 저장 안 됨). '승인 꺼짐'이면 `sudo g9crm cred set web`. 고객에게 요청된 시안(고객 사진 페이지)은 `sudo g9crm studio pages on` 일 때만 승인 칸이 나옴(기본 꺼짐 — 그 이유를 보임). **주의:** STUDIO(`g9-studio/1`)는 사이트 하나(공개 홍보 사이트 g9-promo)에만 배포하고 사진 페이지 주소는 모두 그 사이트 첫 주소 — 승인하면 공개 사이트와 **앞서 다른 고객에게 보낸 사진 페이지 링크**까지 다음 배포까지 이 페이지를 보여 주고, 웹에서 켜 둔 채널(Facebook · Instagram)에 자동 게시됨(관리 화면의 확인 체크). 보낸 링크는 CRM 이 바꿀 수 없음 — 요청마다 주소가 따로인 배포는 STUDIO 쪽 일. 키트 0.12.11: 전용 주소의 승인자는 고객 정보 '사진 페이지' 줄의 [사진 페이지 승인]으로도(먼저 소유자가 `sudo g9crm cred set studio-key` 한 번) |
| 전용 주소 [사진 페이지 승인]이 안 됨 · 'STUDIO 승인키: 막힘' | g9-crm | (키트 0.12.11) `sudo g9crm status` 의 `[STUDIO]` 의 STUDIO 승인키 줄 → '없음'이면 `sudo g9crm cred set studio-key` · '막힘'이면 STUDIO 에서 키를 확인하고 다시 등록 · '다른 계정의 것'이면 등록한 이메일의 Google 계정으로 로그인 → `sudo g9crm log studio` 의 `studio approve …` 줄 |
| 배포 뒤 링크 초안이 안 생김 · '자동 링크 초안 없음 — …' | g9-crm | (키트 0.12.11) 그 줄의 까닭 — T11 사용 중(`sudo g9crm templates approve T11`) · Telegram 발송(`sudo g9crm tg send on`) · 스위치(`sudo g9crm studio pages link on`); 그 페이지는 [링크 보내기]로 손으로 · `sudo g9crm log sync` 의 `cloud-sync auto link page=…` |
| 웹 게시 인계 켜기 · 끄기 · 확인 | g9-crm | `sudo g9crm cred set web`(STUDIO 승인만 — 인계는 꺼진 채) → 웹 게시를 CRM 에서 받을 때만 `sudo g9crm web-posts on` → `sudo g9crm web-sync`(건수) · `sudo g9crm log web-posts` — `outbox=HTTP 401` 이면 웹 쪽 비밀 값 끝의 줄바꿈. 끄기: `sudo g9crm web-posts off`(설치를 다시 해도 꺼진 채) |
| MQ 비밀번호 교체 | g9-mq | `sudo g9mq cred rotate crm` → 0.2 다시 실행 (aaa · studio 는 0.4 의 그 줄) |
| 새 키트로 업데이트 | Cloud Shell | 0.2 (같은 변수로) → Apps Script 새 버전 |
