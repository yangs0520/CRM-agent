# VM 별 명령어 집합 (CRM 키트 v0.8.2 · 경매 분석 키트 v7.12.1 기준)

내부 매입 검토용 — 외부 공유 금지. 프로젝트 `g9auto`, 영역 `asia-northeast3-a`(서울).

| VM | 하는 일 | 접속 | 명령 모음 |
| --- | --- | --- | --- |
| **g9-crm** | CRM · PostgreSQL · 관리 화면 · 버킷 동기화(Apps Script 화면) · MQ/X5 클라이언트 | IAP 만 (외부 IP 없음) | `sudo g9crm …` |
| **g9-mq** | RabbitMQ 전용 (TLS 5671) | IAP 만 (외부 IP 없음) | `sudo g9mq …` |
| **g9-collector** | 경매 분석: 수집기 · 인코더 · 마킹 CRM · 출품 리스트 | 일반 SSH | `sudo g9 …` |

- 비밀번호 · 토큰은 명령이 화면에 안 보이게 묻습니다. 채팅 · 메모 · 파일에 붙여넣지 마세요.
- `cred export` 처럼 비밀이 나오는 명령은 **다른 명령으로 바로 넘길 때만** 씁니다(아래 0.4).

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
rm -rf g9-crm-kit && tar xzf g9-crm-kit-v0.8.2.tgz && \
  WEBHOOK_MODE=cloudrun AAA_NORM_BUCKET=g9-g9auto-data AAA_VM=g9-collector bash g9-crm-kit/cloud/bootstrap.sh
```

| 변수 (명령 앞에 붙임) | 뜻 | 빼면 |
| --- | --- | --- |
| `AAA_NORM_BUCKET=g9-g9auto-data` | 경매 분석 `norm/` 만 읽기 → 문의·검색 시험 대역 | 그 검색 꺼짐(권한은 남음, 0.5) |
| `AAA_VM=g9-collector` | X5 출품 조회 연결(그 VM 에 태그 `g9-aaa` + 방화벽 `g9-allow-x5`) | X5 꺼짐 |
| `APPROVERS="a@gmail.com b@gmail.com"` | Apps Script 승인 계정 | Cloud Shell 계정 |
| `WEBHOOK_MODE=cloudrun` | WhatsApp 웹훅을 Cloud Run 중계로 공개(도메인 없이 — VM 에 외부 IP 없음, cloud/README 10장) | 지난 설정 유지(`off` 로 끔) |
| `RELAY_IMAGE=이미지` | Cloud Run 중계의 caddy 이미지 바꾸기(Docker Hub 내려받기 한도 때) | 돌고 있는 이미지 |
| `WEBHOOK_HOST=도메인` | WhatsApp 웹훅을 도메인으로 공개(고정 IP · 443) — `cloudrun` 과 함께 쓰지 않음 | 지난 설정 유지 |
| `CRM_MACHINE` · `MQ_MACHINE` · `BUCKET` · `PROJECT` | 기종 · 버킷 · 프로젝트 바꾸기(새로 만들 때만) | 기본값 |

- PC 의 PowerShell 에서 같은 설치: `cd $HOME\Downloads`(키트와 스크립트를 둔 폴더) → `powershell -NoProfile -ExecutionPolicy Bypass -File .\g9crm-install.ps1 -ExpectedSha256 <앞 8자>` (키트와 따로 받는 파일 — Cloud Shell 에 올리고 위 명령을 백그라운드로 실행, `-Watch` 이어 보기(30분 안에) · `-Manual` 붙여넣기용 한 줄, cloud/README 3장). PowerShell 에서 gcloud 는 `gcloud.cmd` 로.
- 끝 줄 `== 완료 — v0.8.2 crm-ok mq-ok` 이면 성공. 다시 실행해도 있는 것(VM · DB · 비밀번호 · 인증서)은 그대로입니다.
- **다시 실행할 때는 처음과 같은 변수를 붙이세요** (승인자 · 검색 설정을 실행할 때마다 다시 씀). 웹훅은 변수가 없으면 지난 설정 그대로.

### 0.3 설치 로그

```bash
gcloud compute ssh g9-crm --zone asia-northeast3-a --tunnel-through-iap --command 'sudo journalctl -u g9-crm-setup -n 80 -o cat'
gcloud compute ssh g9-mq  --zone asia-northeast3-a --tunnel-through-iap --command 'sudo journalctl -u g9-mq-setup -n 80 -o cat'
```

### 0.4 MQ 계정을 경매 분석 VM 으로 옮기기 (AAA worker 가 준비된 뒤)

```bash
gcloud compute ssh g9-mq --zone asia-northeast3-a --tunnel-through-iap --quiet --command 'sudo g9mq cred export aaa' 2>/dev/null \
 | gcloud compute ssh g9-collector --zone asia-northeast3-a --quiet --command 'sudo g9 cred import-mq'
```

`g9 cred import-mq` 는 경매 분석 쪽에서 worker 와 함께 만드는 명령입니다(`docs/AAA_MQ_WORKER.md`). CRM 쪽 계정은 bootstrap 이 자동으로 옮깁니다.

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
| `status` | 서비스 · 버킷 · 승인자 · **AAA 검색**(MQ 연결 · release · 마지막 답 / norm/) · **경매 회차**(AAA 의 경매 개시 · 종료 알림, 키트 0.6.0) · **X5** · **WhatsApp 웹훅 · 연결** · **ERP 접속 포인트**(키트 0.8.0) · 자격 증명 · 마지막 동기화 |
| `log [admin\|sync\|wa-webhook\|wa-worker\|caddy]` | 로그 실시간 보기 (Ctrl+C 로 끝, 이름 없으면 CRM 전부) |
| `restart` | 켜져 있는 서비스 다시 시작 |
| `cred status` | 자격 증명 있음/없음 (값은 안 보임) |
| `cred set anthropic` | 회사 Claude API 키 입력(안 보임) → 키 지문 고정 |
| `cred set wa-hook` | WhatsApp 앱 시크릿 · 웹훅 확인 토큰(안 보임) → 웹훅 '연결 전' 모드로 켬 |
| `cred set wa` | (손으로 받은 값이 있을 때만) 앱 시크릿 · 확인 토큰 · 전화번호 ID · WABA ID · 접근 토큰 → 웹훅 · 수신 서비스 켬 |
| `wa app <앱 ID> <설정 ID>` | Meta 개발자 앱 ID · Embedded Signup 설정 ID 저장(공개 값) |
| `wa connect` | 1회용 연결 주소 → PC 브라우저에서 WhatsApp Business 앱 연결 → 계정 ID · 토큰 저장 · 앱 구독 · 서비스 다시 시작 (이때부터 24시간 안에 `wa sync`) |
| `wa status` | 연결 · 앱 구독 · 동기화 · 마지막 웹훅 + Meta 확인(번호 끝 4자리 · 플랫폼 · 구독 앱) |
| `wa subscribe` | 앱 구독(subscribed_apps) 다시 |
| `wa sync [contacts\|history\|both]` | 연락처 → 과거 대화 동기화 요청(연결 뒤 24시간 안 · 이 계정의 웹훅이 온 뒤 · 종류마다 한 번) |
| `privacy` | 회사 이름 · 연락 이메일 → 개인정보처리방침 `<공개 주소>/privacy` |
| `erp feed [--after N] [--limit N]` · `erp ack --upto N` · `erp link <D-0001> <ERP 번호>` · `erp unlink <D-0001>` · `erp status` | ERP 접속 포인트 — 거래 변경 피드(JSON 줄) · 확인 · 연결 키 (`docs/ERP_INTERFACE.md`) |
| `cred import-mq` | MQ 접속 정보 JSON 을 표준 입력으로 받아 저장 (bootstrap 이 씀 — 손으로 쓸 일 없음) |
| `mq-check [--release R]` | AAA 검색 MQ 왕복 한 번 → "worker 가 N ms 에 답함" / "worker 없음" |
| `x5-check ['<lot_key>' …]` | X5 출품 조회 한 번 (키 없이는 시험 키 — "없음"이 정상) |
| `sync` | 버킷 동기화 한 번 (요청 처리 → 상태 파일 올리기; 서비스와 겹쳐도 요청은 한 번만 적용) |
| `migrate` | DB 마이그레이션 |
| `version` | 키트 · CRM 버전 |

### 서비스 (systemd)

| 유닛 | 내용 | 켜짐 |
| --- | --- | --- |
| `g9-crm-admin` | 관리 화면 127.0.0.1:8765 | 설치 때 |
| `g9-crm-sync` | `crm cloud-sync` — 버킷 ↔ DB, 30초마다, MQ/X5 상태 파일 | 설치 때 |
| `g9-crm-wa-webhook` | WhatsApp 웹훅 127.0.0.1:8790 (`/webhooks/whatsapp`) — 자기 uid · 수신함에 넣기만 | `cred set wa-hook` 뒤 |
| `g9-crm-wa-worker` | WhatsApp 수신 → 고객 · 메시지 로그 · 분류 · 문의 (연결된 계정 것만) | `wa connect` 뒤 |
| `caddy` | 웹훅 공개 경로 3개(`/webhooks/whatsapp` · `/connect/` · `/privacy`) — Cloud Run 중계면 VPC 안 :8791, 도메인이면 443 | 웹훅을 켤 때 |

```bash
sudo systemctl status g9-crm-sync        # 한 서비스 상태
sudo systemctl restart g9-crm-sync       # 한 서비스 다시 시작
sudo journalctl -u g9-crm-sync -n 100    # 지난 로그 100줄
```

### 파일 위치

| 위치 | 내용 |
| --- | --- |
| `/srv/g9-crm/app` | 설치된 코드 |
| `/etc/g9-crm/crm.env` | 비밀 아닌 설정 (버킷 · 승인자 · AAA 검색 · X5 주소 · 웹훅 방식 · 공개 주소 · 발송 꺼짐) |
| `/etc/g9-crm/wa-app.env` | Meta 앱 ID · Embedded Signup 설정 ID (공개 값) |
| `/srv/g9-crm/.creds/` | 비밀 (db · ingest-db · anthropic · wa-hook · wa-ids · wa-token · mq) — root 만 읽음 |
| `/srv/g9-crm/public/privacy.html` | 개인정보처리방침 (`sudo g9crm privacy`) |
| `/etc/g9-crm/mq-ca.pem` | MQ CA 인증서 |
| `/run/g9-crm-sync/status.json` | MQ · X5 연결 상태 (`status` 가 읽음) |

### CRM 명령 직접 (보통은 `g9crm` 으로 충분)

`g9crm` 이 환경 파일을 읽어 아래를 대신 실행합니다. 개발 · 점검용입니다.

| 명령 | 하는 일 |
| --- | --- |
| `crm migrate` | DB 마이그레이션 |
| `crm admin [--host H] [--port P]` | 관리 화면 (루프백만) |
| `crm cloud-sync [--bucket B] [--interval S] [--once]` | 버킷 동기화 |
| `crm mq-check [--release R] [--lane interactive\|batch] [--timeout S]` | MQ 왕복 시험 |
| `crm x5-check [lot_key …]` | X5 조회 시험 |
| `crm wa-webhook [--port P]` · `crm wa-worker [--once]` | WhatsApp 수신 |
| `crm wa-connect --result-fd N` · `crm wa-subscribe` · `crm wa-sync [--type …]` · `crm wa-status [--remote] [--brief]` | WhatsApp 번호 연결 · 확인 (보통은 `sudo g9crm wa …`) |
| `crm privacy-page --company=… --contact=…` | 개인정보처리방침 HTML (표준 출력) |
| `crm erp feed\|ack\|link\|unlink\|status` | ERP 접속 포인트 |
| `crm messages import-export …` · `export-for-labeling` · `import-labels` · `train` | 대화 내보내기 가져오기 · 분류 학습 데이터 |
| `crm eval-search …` | 검색 품질 측정 (집계만) |
| `crm llm-pin [--env NAME] [--save]` | Claude 키 지문 확인 · 고정 |
| `crm version` | 버전 |

---

## 2. g9-mq — `sudo g9mq <명령>`

| 명령 | 하는 일 |
| --- | --- |
| `status` | 서비스 · 리스너(TLS 5671 + 127.0.0.1 clustering 만; **15672 가 보이면 0.5.1 로 bootstrap 다시 실행**) · vhost · 계정 · 권한 · **큐 대기 건수 · 소비자 수** · 인증서 만료일 |
| `cred export <crm\|aaa>` | 접속 정보 JSON 을 표준 출력으로 — **다른 VM 으로 바로 넘길 때만** (0.4) |
| `cred rotate <crm\|aaa>` | 비밀번호 새로 만들기 → crm 은 bootstrap 다시 실행, aaa 는 0.4 다시 실행 |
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

---

## 3. g9-collector (경매 분석) — `sudo g9 <명령>`

경매 분석 저장소의 명령입니다(키트 v7.12.1, `cloud/g9` · `cloud/README.md`). CRM 쪽에서는 바꾸지 않습니다.

### 3.1 운영

| 명령 | 하는 일 |
| --- | --- |
| `status` · `log` · `restart` | 서비스 · 자격 증명 · 최근 실행 / 수집 로그 / 예약 실행기 다시 시작 |
| `cred set kcar\|kolon\|glovis\|telegram` | 자격 증명 등록 (값은 안 남음) |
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

### 3.5 CRM 연결용 (경매 분석 쪽에서 만들 예정 — `AAA_TASK_PROMPT_MQ_X5.md`)

| 명령 / 서비스 | 하는 일 |
| --- | --- |
| `g9 cred import-mq` | MQ aaa 계정 · CA 받기 (0.4 의 받는 쪽) |
| MQ 검색 worker | `aaa.search.<release>.interactive` · `.batch` 소비 → X3 응답 |
| X5 서버 `:8095 POST /x5/lots` | CRM VM 의 Google ID 토큰 확인 후 출품 조회 |

---

## 4. Apps Script 화면

| 주소 | 하는 일 |
| --- | --- |
| `…/exec` | CRM 화면 (문의·검색 · 발송 승인 · 메시지 로그 · 요약) |
| `…/exec?diag` | 버킷 연결 · 상태 파일 5개 시각 · `crm-0.7.0` · 처리 대기 요청 |

갱신: `Code.gs` · `Index.html` 붙여넣기 → `BUCKET` 다시 넣기 → **배포 관리 → 연필 → 버전: 새 버전 → 배포** (주소 유지).

---

## 5. 상황별 바로 찾기

| 상황 | 어디서 | 명령 |
| --- | --- | --- |
| 전체 상태 한눈에 | g9-crm | `sudo g9crm status` |
| 화면에 새 내용이 안 뜸 | g9-crm | `sudo g9crm sync` → `sudo g9crm log sync` |
| 승인 요청이 "처리 대기"로 남음 | g9-crm | `sudo g9crm log sync` (승인자 계정 · 오류 확인) |
| "AAA worker 없음" | g9-mq → g9-crm | `sudo g9mq status` 의 큐 · 소비자 → `sudo g9crm mq-check` |
| AAA 반환 값이 시험 대역만 나옴 | g9-crm | `status` 의 `[AAA 검색]` 줄 — MQ 실패면 norm/ 으로 대신함 |
| 경매 중인데 출품이 "제외 — 경매 진행 중" · 유찰 차가 "경매 종료 뒤" | g9-crm | 정상(Q67 · Q68 출품 창). `status` 의 `[경매 회차]` — AAA 알림이 없으면 경매일 · 시각, 종료를 모르면 18:00 으로 판단 |
| norm/ 날짜가 오래됨 | g9-collector | `sudo g9 encode status` → `sudo g9 encode run` |
| X5 연결 확인 | g9-crm | `sudo g9crm x5-check '<lot_key>'` |
| Claude 키 등록 · 교체 | g9-crm | `sudo g9crm cred set anthropic` |
| WhatsApp 켜기 · 번호 연결 | Cloud Shell → g9-crm | 0.2 에 `WEBHOOK_MODE=cloudrun` → `sudo g9crm cred set wa-hook` → `wa app` → `privacy` → Meta 확인 및 저장 → `wa connect` → 시험 메시지 → `wa sync` (cloud/README 10장) |
| WhatsApp 연결 상태 | g9-crm | `sudo g9crm wa status` |
| ERP 피드 보기 | g9-crm | `sudo g9crm erp status` · `sudo g9crm erp feed` |
| MQ 비밀번호 교체 | g9-mq | `sudo g9mq cred rotate crm` → 0.2 다시 실행 |
| 새 키트로 업데이트 | Cloud Shell | 0.2 (같은 변수로) → Apps Script 새 버전 |
