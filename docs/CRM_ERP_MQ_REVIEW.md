# CRM ↔ Automotive ERP MQ 자료 공유 검토 — 'ERP 쪽 일은 AUTOMOTIVE-ERP 에서 · 통로는 추후 MQ'

| 항목 | 내용 |
| --- | --- |
| 문서 | CRM_ERP_MQ_REVIEW 1.0 (2026-10-18) — PRD §3 R16(R15 병합 검토의 다음), 확인 사항 Q144~Q157 |
| 요청(원문 그대로) | "Automotive ERP에 해당 사항 진행 예정>추후 Automotive ERP와 MQ 통한 자료 공유 진행 검토" |
| 기준 | CRM 저장소 키트 0.12.2(PRD v1.34 · `docs/CRM_ERP_MERGE_REVIEW.md` 1.0 — g9-crm · g9-mq VM 에 설치된 판은 미확인) · AUTOMOTIVE-ERP 저장소(커밋 `ac52b77` 하나 — 재고관리대장 G9 **v132**, 클라우드 전환 코드 0줄) · AAA 운영 브랜치 v7.12.6(`aaa-prod`, `d7f89f4`) · 로컬 checkout v7.11.20 · STUDIO 키트(`catalogue-studio-work/web/studio/cloud`). 실제 브로커 시험은 이 개발 환경의 RabbitMQ 3.12.1 — 운영 MQ VM 의 판은 미확인(설치 스크립트 주석상 Debian 12 패키지 3.10 계열) |
| 근거 문서 | CRM: `cloud/{setup_mq_vm.sh, rabbitmq/definitions.json, g9mq, g9crm, bootstrap.sh}` · `cloud/README.md`(1장 · 15장 · 21장 · §12) · `packages/agent/src/{mq,studio}/*` · `packages/contracts/src/{messages,erp}.ts` · `storage/{migrations,web-drafts,repository}.ts` · `test/{mq-live.test.ts, helpers/fake-amqp.ts}` · `docs/{AAA_MQ_WORKER,AAA_SEARCH_CONTRACT,ERP_INTERFACE,CRM_ERP_MERGE_REVIEW}.md` · PRD(§3 R3 · D5 · D16 · D18 · D25 · D27 · R15 · §12 · AC-14 · AC-62). ERP: `CLAUDE.md` · `docs/{PRD,ARCHITECTURE,HANDOVER,RUNBOOK}.md` · `docs/review/TS-Rust-클라우드-웹앱-전환-검토.md` · `docs/design`(10 · 11 · 12장 · `schema.sql` · `types.ts`) · `docs/spec`(R-01.3 · R-05 · R-13 · R-14 · R-15 · R-21 · R-22 · R-23 · D-3 · D-9). AAA: `aaa-prod` `encoder/g9_encoder/mq_worker.py` · `collector/src/crm/{studio_data,mq_cred}.ts` · `db/migrations/V001`. STUDIO: `bootstrap_studio.sh` |
| 등급 | 내부 매입 검토용 — 외부 공유 금지 |
| 데이터 | ERP 앱 HTML 은 열지 않음(식별자 개수만 `grep -o`) · `docs/design/instances.sample.json` · `normalized_preview.json` 은 열지 않음. MQ 비밀번호 · 인증서 · `/srv` · `/etc` 의 값은 보지 않음 — 위치만 적음. 실제 바이어 · 차량 · 금액 · 계좌 · 연락처 · Drive id · IP 주소는 이 문서에 없음. 예시는 모두 합성(`K00042` · `C0123` · `ct-0000example`) |
| 상태 | 검토만 — 만든 것 없음. 두 설계(A 상태를 싣는 사건 · B 얇은 알림 + 끌어오기)를 두 심사가 채점(**B 7.5 · 8**, A 6 · 5.5) — 권장은 B 뼈대에 A 의 장치를 붙인 것(4장). 키트 번호는 결정 뒤(0.13.0 계약서 발송 · 0.14.0 사진 앨범은 그대로) |

---

## 0. 요약

| 질문 | 검토 결과 | 권장 |
| --- | --- | --- |
| 소유자 방향은 무엇을 정하나 | 병합 검토의 ERP 쪽 일(규정집 초안 · v133 · 클라우드 ERP 설계 정비)은 **AUTOMOTIVE-ERP 프로젝트**에서, CRM 쪽 일(거울 보강 · 제안 묶음 · 어댑터 교체)은 이 저장소에서. 두 시스템 사이 통로는 **나중에 MQ** | 7장의 '넘길 글'을 ERP 세션에 그대로 붙여 넣음. Q134 는 HTML 단계 통로(복사 · 붙여넣기)만 남음. Q142 통로: 소유자 방향은 MQ 이나, 이 검토의 권장은 같은 계약을 HTTPS 폴링으로 시작하고 `/erp` 는 Q147 조건이 생길 때(기본값대로면 붙이지 않음) — **소유자 원문과 다른 권장**. MQ 는 클라우드 ERP 를 g9auto VPC 안에 둘 때만 닿음(Q142 가) — g9auto 를 가진 계정이 ERP 결정 #1 의 개인 계정과 다르면 결정 #1 을 바꿈(Q144 ④) — 따로 확인) |
| 지금 MQ 를 쓸 수 있나 | **아니요.** ERP 는 운영자 PC 브라우저 안의 단일 HTML(v132 — 데이터를 주고받는 네트워크 호출 · WebSocket · setInterval 0건). 브라우저는 AMQP(TCP 5671)를 못 씀. MQ VM 은 외부 IP 가 없고 5671 을 서울 서브넷에만 엶. ERP 쪽에 메시지를 낼 상시 프로그램이 없음 | **HTML 단계(v132 · v133)에는 MQ 를 쓰지 않음(H0).** 운반은 지금처럼 Drive 일 마감 파일(ERP → CRM) · 복사 · 붙여넣기(CRM → ERP). 그 대신 계약과 CRM 의 받는 코드를 **지금 MQ 모양으로** 만들어 두고, 클라우드 ERP 때 출처만 바꿈 |
| 클라우드 ERP 뒤 MQ 모양 | 두 설계: A 는 바뀐 집합체의 상태 전체 · 스냅숏 · 제안을 모두 MQ 에 · B 는 MQ 에 id · 종류 · 판 · 순번만 싣고 값은 VPC 안 읽기 API 로 끌어옴 | **B 뼈대 + A 장치(4장).** `/erp` 에는 4 KiB 얇은 알림 `g9-erp-events/1`(바이어 코드 · 이름 · 금액 · 계약서 번호 · VIS 없음 — AC-14 를 `/erp` 까지), 값은 `g9-erp/1` 읽기 API(마감본 · 지금 값 구분), 제안은 `g9-crm-proposals/1` 을 INSERT 전용 수신함(HTTPS)으로. 기준 기록은 브로커가 아니라 ERP 변경 목록(`/changes`, 30일) — 감시 · 백업 없는 MQ VM 을 잃어도 잃는 것은 지연뿐. epoch · 자식 변경 때 계약 판 올리기 · 맞춤 스냅숏의 개수 · digest 검사 · 마감본/실시간 층 분리 · ID 토큰 인증은 A 에서 |
| 언제 MQ 를 붙이나 | 계약은 MQ 든 HTTPS 폴링이든 같음. 하루 사건은 수십 건 수준(추정) | 클라우드 ERP 첫 판은 같은 계약을 **HTTPS 폴링(`GET /changes`, 1~5분)** 으로 시작, `/erp` 는 두 번째 소비자가 생기거나 1분 안 반영이 필요할 때 붙임(Q147). 계약 · 받는 코드 · 거울은 그대로이고 출처 하나가 바뀜 — 소유자 원문('추후 MQ')보다 MQ 를 늦추는 권장이라 Q147 에서 확인 |
| 지금 할 일 | ERP: PRD §0 결정 줄 · 규정집 초안(D-10 · D-8.7 · R-21.4 …) · v133(MQ 코드 없음). CRM: 계약 문서 · zod · 받는 코어(마감본 둘의 차이 → 같은 알림 모양) — 병합 검토 단계 2 에 1~2일 더함(추정) | MQ VM · `setup_mq_vm.sh` · 방화벽은 지금 건드리지 않음 |

결정 전에는 아무것도 만들지 않습니다. 확인 사항은 Q144~Q157(8장)이고, 병합 검토의 Q128~Q143 은 다시 묻지 않고 가리킵니다.

## 1. 소유자 방향

### 1.1 원문과 읽은 뜻

원문: "Automotive ERP에 해당 사항 진행 예정>추후 Automotive ERP와 MQ 통한 자료 공유 진행 검토"

| 부분 | 읽은 뜻 | 이 문서 |
| --- | --- | --- |
| "Automotive ERP에 해당 사항 진행 예정" | 병합 검토(1.0)가 ERP 쪽에 둔 일 — 단계 0 의 규정집 초안 · 단계 3 의 v133 패치(Q132 ①~⑧) · 4.3 의 클라우드 ERP 설계 정비 — 은 AUTOMOTIVE-ERP 프로젝트(그 저장소 · 그 세션 · 그 규칙)에서 함 | 7장 — ERP 세션에 붙여 넣을 넘길 글 |
| (말하지 않은 것) | CRM 쪽 일 — 병합 검토 단계 1(0.13.0 거울 보강) · 단계 2(키 · 신선도 · 어댑터) · 단계 5(제안 묶음) · 단계 6(클라우드 때 어댑터 교체) — 은 이 저장소에 남음 | 5장 |
| ">추후 … MQ 통한 자료 공유 진행 검토" | 두 시스템이 자료를 나누는 통로를 나중에 MQ 로 — 그 검토 | 2~6장 |

### 1.2 병합 검토 질문에 미치는 것

| 질문 | 소유자 방향 뒤 | 그대로 열린 것 |
| --- | --- | --- |
| Q128 병합 방향 | 직접 답하지 않음. 다만 '두 프로젝트를 따로 두고 자료를 나눈다'는 뜻이라 다) 안 B(클라우드 ERP 로 합치기)와 맞지 않고 가) 안 C(공유 계약)와 맞음 | Q128 에 답할 때 소유자 방향을 함께 적음 |
| Q132 v133 범위 | 하는 곳이 ERP 프로젝트로 정해짐 | 범위 ①~⑧ 자체 — 7장 목록은 병합 검토의 기본값(①~⑥, ⑦ · ⑧ 조건부) |
| Q134 제안 통로 | 클라우드 ERP 뒤의 통로는 이 검토로 넘어옴 → Q134 는 **HTML 단계 통로**만 다룸(기본 가) 복사 · 붙여넣기 그대로) | 클라우드 뒤 통로는 Q150 |
| Q141 클라우드 ERP 시점 · 언어 | 진행은 ERP 프로젝트에서 — 시점 · Rust 유지는 그 프로젝트가 정함 | 열림 |
| Q142 둘 곳 · DB · 직원 접속 · 통로 | 통로('VPC 안 HTTPS 또는 MQ vhost `/erp`'): 소유자 방향은 MQ 이나, 이 검토의 권장은 같은 계약을 HTTPS 폴링으로 시작하고 `/erp` 는 Q147 조건이 생길 때(기본값대로면 붙이지 않음) — 소유자 원문과 다른 권장. MQ 는 가)(CRM 의 GCP 프로젝트 VPC 안)에서만 닿음(2.2 · 6.2) → MQ 를 고르면 가) 를 함께 고르는 셈. 가) 가 ERP 결정 #1(호스팅: 개인 계정 클라우드 VM 1대 · Docker Compose — HANDOVER §3 '바꾸지 않는다')을 바꾸는지는 Q144 ④ 에 따름(g9auto 를 가진 계정이 그 개인 계정과 다를 때만 바꿈). 직원 접속을 Q142 기본값(공개 443 없는 길)으로 하면 ERP `ARCHITECTURE.md` §5 · PRD §5 를 바꿈 — 소유자 확인이 따로 필요 | 둘 곳(가 · 다) · DB · 직원 접속. 다) 이면 MQ 대신 같은 계약을 HTTPS 폴링으로(6.2) |
| Q129 · Q130 · Q131 · Q133 · Q135~Q140 · Q143 | 바뀌지 않음. Q130(K id) · Q131(`contract_uid`)은 이 계약의 키 | 열림 |

## 2. 지금 MQ

### 2.1 작업 지시의 전제와 다른 것

| 전제 | 코드가 말하는 것 | 근거 |
| --- | --- | --- |
| 수집기 VM · STUDIO VM 은 다른 프로젝트에 있고 한 줄 명령으로 접속 정보를 받음 | 한 줄 명령은 맞음. 그러나 둘 다 CRM VM · MQ VM 과 **같은 GCP 프로젝트 g9auto · 같은 default VPC · 서울 서브넷**에 있음. STUDIO 키트가 다루는 다른 프로젝트는 Firebase 웹 프로젝트(`WEB_PROJECT` — Firebase Hosting 관리자 + Service Usage 소비자, 쓰임은 미리보기 채널 배포지만 이 역할로 운영 채널에도 올릴 수 있음)뿐이고, 수집기 프로젝트와 같으면 거절 | `bootstrap_studio.sh` 4-23 · 38-42 · 84-88행 |
| AAA 는 outbox 에서 발행함(선례) | `auc.outbox_event`(event_id · topic · payload · published_at) 표는 V001 에 있지만 aaa-prod v7.12.6 의 수집기 · 인코더 코드가 쓰지 않음. 탐색 답 · `vector.control` · STUDIO `data.ready` 는 confirm 채널로 **바로** 발행하고, 상태(`release.activated`)는 시작 때 · 10분마다 다시 보냄. `vector.control` 의 `auction.round.*` 발행 코드는 aaa-prod 에서 못 찾음(CRM 은 받을 준비가 돼 있음). AAA 설계 문서는 작업 큐를 'Postgres job/outbox — 별도 브로커 없음'으로 적음 | `V001__base_schema.sql` 266-272행 · aaa-prod `git grep outbox`(수집기 · 인코더 0건) · `mq_worker.py` 7 · 52-59행 · AAA `docs/ARCHITECTURE.md` 33행 |
| (CRM 쪽 같은 빈칸) | 범용 `crm_outbox`(교환기 `crm.inquiry` · `crm.dispatch`, `FOR UPDATE SKIP LOCKED`, 1시간 상한 지수 대기)는 쌓이기만 함 — 꺼내 보내는 relay 가 없고(`claimOutbox` 는 시험에서만 부름) 두 교환기는 `definitions.json` 에 없음. `/crm` vhost 에는 토폴로지가 없음 | `migrations.ts` 99-112 · `repository.ts` 358-389 · `test/storage.test.ts` 390-395 |

그래서 `/erp` 가 따를 선례는 셋입니다 — CRM `erp-feed/0.1` 아웃박스(커밋 때 쌓고 커서로 읽음 · SHARE 잠금으로 건너뛰지 않음), `/studio` 줄의 '보낼 함'(`request_sent_at` · 30초마다 다시 보내기), AAA 의 '직접 발행 + 10분마다 상태 다시 보내기'.

### 2.2 MQ VM `g9-mq` — 오늘

| 무엇 | 지금 | 근거 |
| --- | --- | --- |
| 기계 | e2-small · Debian 12 · pd-balanced 10GB · 태그 `g9-mq` · 외부 IP 없음 · Shielded VM · 서비스 계정 `g9-mq-vm`(로그 · 지표 쓰기만, 버킷 권한 없음) · 서울 asia-northeast3-a · default 서브넷 · 나가는 연결은 Cloud Router `g9-router` + Cloud NAT `g9-nat` | `bootstrap.sh` 49-54 · 172-177 · 246-256 · 302-319행 · README 1장 |
| 브로커 | RabbitMQ(AMQP 0-9-1), Debian 패키지. 단일 노드 · classic 큐(quorum · `x-queue-type` 없음) · durable | `setup_mq_vm.sh` 135행 주석 · `definitions.json` |
| 리스너 | TLS 5671 하나(TLS 1.2 · 1.3). 평문 5672 · 관리 플러그인(15672) 꺼짐(`enabled_plugins '[].'` — Debian 12 의 3.10 이 관리 HTTP 를 지정 주소를 무시하고 모든 주소에 열었던 일, 키트 0.5.1). epmd · Erlang 분산 포트는 루프백에만. 설치 끝 `check_listeners` 가 15672 · 평문 · HTTP 리스너를 보면 멈춤 | `setup_mq_vm.sh` 70-76 · 112-144행 |
| TLS | 자체 CA(RSA-3072 · 10년, CA 키 root 0600) · 서버 인증서(RSA-2048 · 825일, 이름 = `g9-mq` · `g9-mq.<영역>.c.<프로젝트>.internal` · 내부 IP). 자동 갱신 없음 — bootstrap 을 다시 돌릴 때 30일 안 만료 · 이름 불일치면 다시 발급. 만료일은 `g9mq status` 에 | `setup_mq_vm.sh` 24-25 · 78-110행 |
| 인증 | 클라이언트 인증서 없음(`verify_peer` + `fail_if_no_peer_cert=false`) — 비밀번호. 클라이언트는 MQ CA 하나만 믿고 서버 이름을 확인 | `setup_mq_vm.sh` 112-128행 · `mq/client.ts` 106-122행 |
| vhost | `/vector`(crm · aaa — 검색 X2/X3 · `vector.control`) · `/crm`(crm 만 · 권한 전부 · 선언된 것 없음) · `/studio`(crm · aaa · studio — 계약 `g9-studio/1`) | `setup_mq_vm.sh` 5-9 · 170-188행 |
| 계정 | `MQ_USERS="crm aaa studio"` · guest 삭제 · 사용자 태그 없음 | `setup_mq_vm.sh` 23 · 165행 |
| 비밀번호 | 무작위 32바이트(base64url), MQ VM 의 root 0600 파일(`/srv/g9-mq/creds/<계정>.pass`). `rabbitmqctl` 에는 표준 입력으로만. 다시 설치해도 그대로 | `setup_mq_vm.sh` 147-166행 |
| 넘겨주기 | `sudo g9mq cred export <계정>` 이 JSON{user · password · vhost · vhosts · host · port · ca_pem}을 표준 출력으로만 → 받는 VM 의 `cred import-mq` 표준 입력으로 SSH 파이프. 화면 · 파일에 남지 않음. crm 은 bootstrap 이 자동, aaa · studio 는 Cloud Shell 한 줄(Q118). 교체는 `g9mq cred rotate <계정>` 뒤 같은 한 줄 | `g9mq` 3-9 · 36-61행 · README 15장 · 21장 |
| `/studio` 권한 | 셋 다 configure `'^$'`(아무것도 선언 못 함) · write `'^studio\.flow$'` · read 자기 큐만. topic 권한(studio.flow 쓰기)으로 계정마다 보낼 routing key 를 제한 — crm `draft.request\|draft.released` · aaa `data.ready` · studio 나머지 다섯 | `setup_mq_vm.sh` 184-203행 |
| 토폴로지 | `definitions.json` 을 `import_definitions` 로. `/vector`: `aaa.search`(direct) · `vector.control`(topic) · `dlx.vector`, 큐 `crm.search.reply`(→ `.dlq`) · `crm.search.reply.dlq` · `aaa.search.dlq`. `/studio`: `studio.flow`(topic) · `dlx.studio`, 큐 `studio.in` · `aaa.studio` · `crm.studio`(각각 → `<큐>.dlq`) — 바인딩 = 메시지 종류 | `definitions.json` |
| TTL · DLQ | `/studio` 의 `.dlq` 셋에만 정책 `studio-dlq`{7일 · 1000건 · drop-head}(설치마다 다시). `/vector` DLQ 는 기한 · 상한 없음(Q49). 메시지 TTL 은 X2 의 메시지별 expiration(기본 20초)뿐 | `setup_mq_vm.sh` 218-224행 |
| 방화벽 | `g9-allow-iap-ssh`(22 ← IAP 대역, 800) · `g9-allow-amqps`(5671 ← 서울 default 서브넷 범위 → `g9-mq`, 800) · `g9-deny-ingress`(전부, 900 — default VPC 의 `default-allow-*` 65534 보다 앞) · STUDIO 키트의 `g9-allow-studio-amqps`(5671 ← 출발 태그 `g9-studio`) | `bootstrap.sh` 257-295행 · `bootstrap_studio.sh` 143-145행 |
| 주소 | `g9-mq.<영역>.c.<프로젝트>.internal`(VPC 내부 DNS) — **다른 프로젝트 · 계정의 VM 은 지금 구조로 닿을 수 없음**(외부 IP 없음 · 서브넷 범위만 허용 · 인증서 이름이 이 VPC 것뿐) | 위 행들 |
| 운영 명령 | MQ VM `sudo g9mq status`(리스너 · vhost · 계정 · 권한 · `/studio` topic 권한 · 큐 대기 · 소비자 · 정책 · 인증서 만료 · 주소 · 키트 판 — vhost 목록 `/vector /crm /studio` 가 스크립트에 박힘) · `cred export\|rotate` · `log`. CRM VM `sudo g9crm status` 의 [MQ 검색](`/run/g9-crm-sync/status.json`, 10초마다) · [STUDIO](`/run/g9-crm-studio/status.json`, 10분 넘게 안 바뀌면 '오래됨') · `mq-check`(종료 코드 0/1) · `studio-sync` · `log studio` | `g9mq` 20-33행 · `g9crm` 202-272행 |
| 감시 · 백업 | Ops Agent · 가동 확인 · 경보 없음(Q50) · MQ VM 디스크 스냅숏 일정 없음(Q51 은 CRM DB 몫만 다룸). 브로커는 durable 메시지를 담는 저장소인데도 그럼 | PRD §12 Q50 · Q51 · `bootstrap.sh` |
| 비용 | MQ VM 한 달 약 US$14~18 — vhost 하나 더하는 기반 비용은 거의 0, 비용은 개발 · 운영 몫 | README 2장 |

### 2.3 이미 있는 계약 셋 — `/erp` 가 고를 모양

| 계약 | 정의 위치 | 판 표시 | 모르는 칸 | 크기 | 멱등 · 실패 |
| --- | --- | --- | --- | --- | --- |
| X2/X3 검색(`/vector`) | zod(`packages/contracts/src/messages.ts` — MqEnvelope · SearchRequest · SearchResponse · SearchError) + JSON 스키마 — 양쪽이 한 정의 | AMQP 헤더 `schema_version "2"` · `payload_sha256` · `expires_at` · type 의 `.v1` | 계약대로 검사 | 256 KiB | correlation_id = message_id = request_id. AAA 는 request_id 별 답을 24시간 보관해 재전달에 같은 답. 형식 오류 → DLQ, 늦은 · 모르는 답은 ack 하고 버림 |
| `g9-studio/1`(`/studio`) | `packages/agent/src/studio/contract.ts` — zod 패키지 밖, **세 저장소에 손으로 복사** | 본문 `kind` | **무시**(호환) | 262,144바이트 | 봉투 {kind · type · requestId(32 hex) · siteId · from · at}, routing key = type = properties.type, correlation_id = requestId, app_id = from = `FROM_OF[type]`. 계약 위반 → 바로 DLQ, 처리 오류 → 1 · 5 · 15초 세 번 더 → DLQ. DB 줄 FOR UPDATE → applied/duplicate/stale/unknown. 승인키 · 비밀 · 차량번호 · VIN 전체 · 고객 정보 없음 |
| `erp-feed/0.1`(MQ 아님) | `packages/contracts/src/erp.ts` | 본문 `schema` | **거절**(strictObject — 유출 방지) | — | `crm_erp_outbox`(커밋 때 지연 트리거 · 변경 뒤 스냅숏 · event_id UNIQUE), VM CLI `crm erp feed\|ack --upto` 로만 읽음 · 읽는 쪽 없음. 적어도 한 번 · id 오름차순 · SHARE 잠금으로 커밋 중인 낮은 번호를 기다림(최대 10초). 고객은 customer_id 만. ERP_INTERFACE §7 방식 B(밀어주기 worker)가 MQ 로 옮기기 가장 쉬운 자리 |

CRM 클라이언트 공통(`mq/client.ts` · `studio/client.ts` 두 파일): amqplib 2.0.1 · amqps 만 · 하트비트 30초 · 연결 10초 · 재연결 1/2/5/10/30초 · mandatory(되돌아오면 `NO_ROUTE`) · persistent · 로그에 본문 · 비밀번호 없음. `studio/client.ts` 만: 선언하지 않고 passive 확인만(`TOPOLOGY_MISSING`) · 발행은 confirm(10초) · topic 권한 밖이면 채널 403 → `ACCESS_REFUSED`. (`mq/client.ts`(`/vector`)는 배타 큐 `crm.control.<uuid>` 를 만들어 `vector.control` 에 묶고, 한 번 실행하는 명령(`mq-check` · `cloud-sync --once`)은 `crm.search.reply.<uuid>` 도 만듦 · 공용 응답 큐는 passive 확인 — 없으면 `REPLY_QUEUE_MISSING` · 10초 확인 타이머는 없음(nack 이면 `NACKED`, 나머지는 20초 검색 제한 시간이 받침) · prefetch 16.) `/studio` 받기는 수동 ack · prefetch 4 · 도착 순서대로 하나씩(Promise 사슬), 채널이 닫히면 브로커 재전달에 맡김, DLQ 는 다시 읽지 않음. 다시 보내기는 줄의 `request_sent_at` · `released_sent_at` 이 null 이면 '보낼 것' — 30초 주기 · 60초 넘게 안 건드린 줄 · 한 번에 20줄 · 첫 오류에서 멈춤(`studio/flow.ts` 233-253 `resendUnsent` · `web-drafts.ts` 277-286 `unsent` · 주기 `crm studio events --interval 30`).

R3 원칙(PRD §3 R3): 적어도 한 번 + 받는 쪽 멱등 · publisher confirm · 처리와 답 발행 확인 뒤 ack · 일시 오류는 지연 재시도(1 · 5 · 30초, 미구현) 뒤 DLQ · 외부 IP 없음 · 최소 권한 · 본문을 로그에 남기지 않음 · **X1 · X4 대기열에는 id 만(claim-check)** · 브로커 디스크도 데이터 저장소(TTL · DLQ 보관 · 디스크 암호화). AC-14: 브로커에 남는 메시지(대기열 · DLQ)에 고객 원문 · 연락처 · 차량번호가 없음.

### 2.4 `/erp` 가 다시 쓰는 것 · 고칠 곳

다시 쓰는 것: MQ VM 자체 · TLS 5671 · 자체 CA 와 서버 인증서(이름이 이미 VPC 내부 이름) · 계정 비밀번호 방식 · `cred export` → `cred import-mq` 한 줄 · `/studio` 의 권한 모양(configure `'^$'` · 자기 큐만 읽기 · topic 쓰기 권한) · DLQ 정책 방식 · CRM 클라이언트의 passive 확인 · confirm 발행 · 하나씩 받기 · 다시 보내기 · 실제 브로커 시험 틀(`mq-live.test.ts` + `setup_mq_vm.sh` 시험 모드) · 메모리 브로커(`fake-amqp.ts` 의 topology 옵션).

고칠 곳(모두 스크립트에 박혀 있음):

| 파일 | 고칠 것 |
| --- | --- |
| `cloud/setup_mq_vm.sh` | `MQ_USERS` 에 erp · `apply_accounts` 에 `ensure_vhost /erp` · `apply_erp_permissions`(`apply_studio_permissions` 본뜸) + topic 권한 · `/erp` 정책 함수 · 다른 vhost 에서 권한 빼기(erp ↔ /vector · /crm · /studio, aaa · studio ↔ /erp) · 주석 |
| `cloud/rabbitmq/definitions.json` | `/erp` 교환기 · 큐 · 바인딩 |
| `cloud/g9mq` | `check_user` 의 계정 목록 · `cred export` 의 vhost 매핑(crm 에 `/erp` 추가, erp 는 `["/erp"]`) · `status` 의 vhost 반복 · `/erp` topic 권한 · 정책 표시 · `rotate` 안내 |
| `cloud/g9crm` | `cred import-mq` 의 새 키 `CRM_ERP_AMQP_URL`(1305-1306행 근처 — `studio/settings.ts` 53-85행의 URL 파생 본보기) · `status` 의 [ERP 알림] 줄 |
| `cloud/bootstrap.sh` | ERP VM 이 있을 때의 방화벽 · 한 줄 명령 출력 |
| 시험 | `test/helpers/fake-amqp.ts` 의 topology `'erp'` · `test/mq-live.test.ts` 의 `/erp` 시험 |
| README | 새 장 — **23장**(22장은 이미 '정형 문구 · 사진 페이지') |

### 2.5 문서가 코드보다 뒤처진 곳 — `/erp` 전에 고칠 것

| 문서 | 적힌 것 | 실제 |
| --- | --- | --- |
| `cloud/README.md` §12 | 관리 플러그인 '켜져 있음' · AAA worker '없음' | 키트 0.5.1 부터 플러그인 꺼짐 · aaa-prod 에 `mq_worker.py` 있음 |
| PRD §3 D16 MQ 행 | 관리 플러그인을 루프백의 15672 에만 | 0.5.1 부터 꺼짐 |
| PRD §3 R3 | 비밀번호를 Secret Manager 에 | VM root 0600 파일(Q45 기본값) |
| `docs/AAA_MQ_WORKER.md` §2.1 · PRD §3 D18 'aaa 접속 정보' 행 | 수집기 저장 위치 `/srv/g9/.creds/mq.env` | aaa-prod v7.12.2+ 는 `/etc/g9/mq.env`(root 0600) · `/etc/g9/mq-ca.pem`(`collector/src/crm/mq_cred.ts` 7-15행) |
| AAA 저장소 `encoder/tests/mq/cloud/setup_mq_vm.sh` | 시험용 사본 | 옛 판(`MQ_USERS='crm aaa'` · `MGMT_PORT`) — 사본이 갈라진 실례. ERP 쪽 시험 사본은 CRM 키트 판을 적어 둠(5.2) |

## 3. 언제 MQ 가 되나

### 3.1 HTML 단계 — 사실

| 사실 | 근거 |
| --- | --- |
| 운영 ERP 는 운영자 PC 에서 `start_ledger.bat` 로 띄운 로컬 서버(localhost:8080)를 Chrome · Edge 로 여는 단일 HTML | ERP `RUNBOOK.md` §1 · `HANDOVER.md` §1 |
| 저장: localStorage `g9-ledger-v1` + IndexedDB 미러 · 변경 1초 뒤 JSON 자동 저장 · 1.5초 뒤 클라우드 JSON 폴더의 실시간 사본(`settings.cloudAuto` 기본 켬). '클라우드'는 File System Access API 로 연결한 PC 의 Drive 동기화 폴더 | R-23.1 · R-23.4 · R-23.5 |
| 페이로드 `{app:'g9-ledger', version:2, exportedAt, state}` — `state.settings` 도 들어감. 앱 설정에 넣은 값은 JSON 자동 저장 → Drive → CRM 서비스 계정이 읽는 파일까지 감 | R-23.4 · 병합 검토 §1.1 |
| origin 이 바뀌면 브라우저 원장이 보이지 않고 앱이 SEED 로 시작 | R-23.2 |
| v132 식별자 개수: WebSocket 0 · EventSource 0 · BroadcastChannel 0 · postMessage 0 · setInterval 0 · `new Worker` 0 · `fetch(` 6 · XMLHttpRequest 2(모두 경매장에서 도는 북마클릿 문자열 안) · `showDirectoryPicker` 3 · `queryPermission` 4 · `requestPermission` 3 | 식별자 `grep -o`(내용은 열지 않음) · 병합 검토 §1.1 '바깥과' |
| ERP 에 쓰는 일은 늘 운영자가 미리 보고 체크해서(R-01.3 — 판매 칸은 계약서 · 전표로만). CRM 의 자동은 '제안'까지 | 병합 검토 §2 · §5.1 |
| CRM 은 Drive 의 일 마감 사본만 drive.readonly 로 30분(기본, 5~1440)마다 읽고 메모리에서만 다룸. CRM → ERP 길은 없음 | 병합 검토 §1.2 · `erp/sync.ts` |

정리: ERP 쪽 끝은 **브라우저 탭과 사람**뿐입니다. MQ 가 주는 것(상시 발행자의 outbox · 브로커 버퍼 · 여러 소비자 · 재전달 · DLQ)은 양쪽 끝이 늘 켜져 있는 프로그램일 때만 생깁니다.

### 3.2 HTML 단계의 길과 판정

| 길 | 모양 | 비용(추정) | 판정 · 까닭 |
| --- | --- | --- | --- |
| **H0** 계약만 MQ 모양 | 운반은 그대로(Drive 일 마감 파일 · 복사 · 붙여넣기). 계약 셋을 MQ 봉투 모양으로 지금 고정, CRM 안의 어댑터가 마감본 둘의 차이로 같은 알림을 만들어 같은 받는 코드에 넣음 | 계약 문서 · zod 1~2일 + 받는 코어 1~2일(병합 검토 단계 2 위에). ERP 는 v133 에서 이미 계획한 것 밖에 없음 | **권장.** 새 위험 없음 · 클라우드 ERP 때 출처만 바뀜 |
| H1 CRM 이 대신 발행 | CRM VM 이 마감 파일을 읽어 ERP 대신 `/erp` 에 발행 | 4~6일(vhost · 계정 · `definitions.json` · `MQ_USERS` · `check_user` · 발행기 · AC-62 꼴 시험) | 하지 않음. 받을 쪽이 없음(CRM 이 이미 같은 파일을 직접 읽음 — 자기에게 보내는 꼴) · ERP 가 주인인 자료를 CRM 이름으로 내보내 출처가 흐려짐 · 바이어 이름 · 전화 · 판매자 계좌가 브로커 디스크 · DLQ 에 남으면 AC-14 위반. AAA · STUDIO 가 ERP 자료를 원한다는 기록은 못 찾음 — 두 번째 소비자가 생기면 다시 봄(Q157) |
| H2 PC 상주 중계 | 실시간 사본 · 자동 저장 파일을 감시해 허용 칸만 MQ 로, 제안은 앱이 여는 폴더에 .json 으로 떨어뜨리거나 로컬 서버를 대신해 같은 origin 으로 받음 | 2~3주 | 하지 않음. Windows 상주 프로그램의 설치 · 갱신 · 감시 · MQ 비밀번호가 PC 에(ERP `CLAUDE.md` §2-8 '비밀은 VM 비밀 저장소'와 어긋남) · PC → MQ 길이 없음(IAP TCP 전달이면 새 방화벽(IAP 대역 → 5671) · PC 의 gcloud 로그인 · IAM 역할 · TLS 서버 이름 지정, 아니면 VPN · 공개 노출) · 운영자 PC 에 gcloud 가 있다고 볼 수 없음(PC 설치 스크립트는 gcloud 가 없으면 `-Manual` 로 바뀜 — README v0.8.2) · 앱의 첫 데이터 네트워크 호출이 되는 ERP 패치 · PC 가 꺼지면 멈춤 · 반쯤 쓰인 파일 · 폴더 권한 풀림 · origin 이 바뀌면 SEED 로 시작(R-23.2). 얻는 것은 Q136 기본값(마감본만) 아래에서 몇 분 |
| H3 브라우저가 직접(Web-STOMP · Web-MQTT over WSS) | 브라우저 플러그인 리스너 | — | **거절.** `enabled_plugins '[].'` 이고 설치가 HTTP 리스너를 보면 멈춤 · 외부 IP 와 브라우저가 믿는 인증서, 또는 Cloud Run WebSocket 중계가 필요 — R3(보안) · D16(MQ VM 외부 IP 없음)의 '공개 IP 없는 MQ' 를 뒤집음 · 비밀번호가 브라우저 안에 — 같은 페이지 스크립트 · 확장이 읽고, `state.settings` 에 두면 자동 저장 → Drive → CRM 서비스 계정까지 감(R-23.4) · 탭이 열려 있을 때만 흐름 |
| H4 Apps Script | — | — | MQ 운반으로는 쓰지 않음. HTTP 만 되고 VPC 안 MQ 에 닿지 못함 · CRM 화면은 '나만 열림'(`USER_DEPLOYING` · `MYSELF`) · doGet 만 · doPost 수신은 R11/Q53 에서 이미 불가(요청 헤더가 없어 서명 확인 불가 · 302 · 같은 계정 할당량 공유 · 소유자 권한으로 버킷에 씀). ERP HTML 이 Apps Script 를 부르면 앱의 첫 외부 데이터 호출. 맡을 자리는 Q134 의 사람 통로([복사] · 파일 받기)뿐 |

### 3.3 MQ 가 값을 하는 때

세 조건이 모두 맞을 때입니다.

1. **ERP 가 상시 서버** — 클라우드 ERP(TS + Rust 전환, 2026-09-22 결정, 코드 0). 설계에 이미 트랜잭션 outbox(`ledger.outbox`)와 도메인 사건(11장 §5 — 공통 페이로드 · 집합체 단위 순서 · 멱등 소비)이 있음.
2. **같은 VPC** — Q142 가)(g9auto · default VPC · 서울 서브넷). 그러면 새로 공개하는 것이 없음: 5671 은 기존 `g9-allow-amqps` 로 닿고, 접속 정보는 지금과 같은 한 줄.
3. **MQ 만 주는 것이 필요** — 두 번째 소비자(fan-out) 또는 1분 안 반영. 하루 수십 건(추정)의 사건이라면 1~5분 폴링도 거의 같은 결과입니다.

Q142 가 다)(다른 계정 · 프로젝트의 클라우드)이면 MQ VM 에 닿으려고 VPC 피어링 · VPN · 공개 노출이 필요하고, 설계에 이미 있는 HTTPS/MCP 가 더 쌉니다 — 같은 계약을 HTTPS 폴링으로 돌립니다(6.2).

### 3.4 권장

- HTML 단계(v132 · v133)에는 MQ 를 쓰지 않습니다(H0, Q145).
- 계약 셋은 지금 MQ 봉투 모양으로 고정하고(4장), CRM 의 받는 코드를 그 모양으로 만듭니다(`ErpChangeSource` — 구현 둘: 지금 `html-close-diff`, 나중 `erp-api`(+ `mq`)).
- 클라우드 ERP 첫 판은 같은 계약을 HTTPS 폴링으로, `/erp` 는 3.3 의 세 번째 조건이 생길 때 붙입니다(Q147).
- `/erp` 에는 개인정보 · 금액을 싣지 않습니다(AC-14 를 `/erp` 까지 — Q149).

## 4. 계약 초안 — g9-erp/1 묶음

### 4.1 이름 셋 — 병합 검토의 이름을 그 뜻대로

| 이름 | 무엇 | 운반 | 병합 검토(§4.1 188-190행)와 |
| --- | --- | --- | --- |
| `g9-erp-events/1` | **얇은 알림 봉투** — 무엇이 바뀌었나(종류 · 키 · 판 · 순번 · 사건 이름)만 | 지금: CRM 안에서 만듦(마감본 차이). 클라우드: `/erp` 교환기 `erp.flow`, 또는 같은 칸의 `GET /erp/v1/changes` | 같은 이름 · 같은 방향(ERP → CRM) · 사건 이름은 ERP 설계 11장 §1.3 · §5 를 따름 |
| `g9-erp/1` | **끌어오는 본문** — 허용 목록 안의 바이어 · 계약 · 판매자 · 달력 값 | 지금: Drive 일 마감 파일을 CRM 어댑터 `html-close` 가 이 모양으로. 클라우드: ERP 읽기 API · MCP(VPC 안 HTTPS) | 같은 이름 · 스냅숏 칸은 그대로(`source`{kind · app_build · closing_date · exported_at} 포함) — 머리에 epoch · sync_rev · basis · as_of 를 더함(칸 추가, 4.5). (선택) stock 은 Q143 · Q157 뒤 |
| `g9-crm-proposals/1` | **제안** — 새 바이어 · 연락처 갱신(Q133 가)), 나) 일 때만 거래 ↔ 계약 연결 · P/I 요청 | 지금: 복사 · 붙여넣기 → v133 [CRM 제안] 창(Q134). 클라우드: ERP 제안 수신함 POST(INSERT 전용) | 같은 이름 |

설계 A 는 셋을 kind 하나 `g9-erp/1` 로 묶자고 했지만, `g9-erp/1` 은 병합 검토가 이미 '스냅숏' 으로 정한 이름이라 뜻이 바뀝니다 — 두 심사 모두 고칠 점으로 짚었고 이 문서는 셋을 그대로 둡니다(Q148).

### 4.2 토폴로지 — vhost `/erp`(클라우드 ERP · Q142 가) · Q147 조건 뒤)

| 종류 | 이름 | 설정 |
| --- | --- | --- |
| 브로커 | 기존 `g9-mq` | 새 VM · 새 브로커 없음 |
| vhost | `/erp` | `/vector` · `/crm` · `/studio` 는 그대로 |
| 교환기 | `erp.flow` | topic · durable · routing key = 메시지 종류 |
| 교환기 | `dlx.erp` | direct |
| 큐 | `crm.erp` | classic · durable · `x-dead-letter-exchange dlx.erp` · 죽은 편지 키 `crm.erp.dlq`. 바인딩: `customer.changed` · `contract.changed` · `vehicle.changed` · `seller.changed` · `calendar.changed` · `day.closed` · `proposal.decided` · `feed.mark` |
| 큐 | `crm.erp.dlq` | 정책 `erp-dlq` |
| (나중) 큐 | `erp.in` · `erp.in.dlq` | `deal.changed` 를 열 때만(Q154) |
| 정책 | `erp-dlq` | `^(crm\.erp\|erp\.in)\.dlq$` → {message-ttl 604800000(7일) · max-length 1000 · overflow drop-head} — `studio-dlq` 와 같은 값, 설치마다 다시 |
| 정책 | `erp-main` | `^(crm\.erp\|erp\.in)$` → {max-length 10000 · overflow reject-publish}. 큐가 차면 발행 확인이 nack → ERP 중계가 outbox 줄을 남겨 두고 다시 보냄(조용히 버리지 않음). 메시지 TTL 없음. **classic 큐의 reject-publish 를 이 저장소에서 시험한 적은 없음** — 실제 브로커 시험에 넣음(5.2) |

| 계정 | `/erp` configure · write · read | topic 권한(`erp.flow` 쓰기 · 읽기) | 다른 vhost |
| --- | --- | --- | --- |
| `erp`(새 — 클라우드 ERP 의 중계 worker 하나) | `'^$'` · `'^erp\.flow$'` · `'^$'`(읽을 큐 없음 — `erp.in` 이 생기면 `'^erp\.in$'`) | `'^((customer\|contract\|vehicle\|seller\|calendar)\.changed\|day\.closed\|proposal\.decided\|feed\.mark)$'` · `'.*'` | `/vector` · `/crm` · `/studio` 에서 `clear_permissions` |
| `crm`(기존 + `/erp`) | `'^$'` · `'^$'` · `'^crm\.erp$'` — 1단계에 CRM 은 `/erp` 에 보낼 것이 없음 | 없음(`deal.changed` 를 열 때 write `'^erp\.flow$'` + topic `'^deal\.changed$'` 를 **그때** 더함 — 미리 주지 않음) | 그대로 |
| `aaa` · `studio` | 권한 없음(`clear_permissions -p /erp`) | — | 그대로 |

- 아무도 선언하지 않습니다(configure `'^$'`) — 토폴로지는 `definitions.json`, 클라이언트는 passive 확인만(`/studio` 와 같음).
- `g9mq cred export`: erp → `vhosts ["/erp"]`, crm → `["/vector","/crm","/studio","/erp"]`.
- 한 번 실행하는 명령(`g9crm erp-mq check`)은 `crm.erp` 를 **소비하지 않습니다** — configure `'^$'` 라 `/vector` 의 `mq-check` 처럼 배타 응답 큐를 만들 수 없고, 공용 큐를 읽으면 서비스의 메시지를 빼앗기 때문. TLS · 로그인 · passive 확인만 하고 결과는 서비스의 `status.json` 으로 봅니다.

### 4.3 봉투 `g9-erp-events/1`

합성 예시:

```json
{"kind":"g9-erp-events/1","type":"contract.changed","id":"9f2c0e5a7b1d4c3e8a6f0b2d4e6a8c01","from":"erp","at":"2026-11-02T01:02:03.456Z","epoch":"e-3f9a1c2b","seq":"5123-1042","aggregate":{"kind":"contract","id":"ct-0000example"},"sync_rev":7,"change":"payment","cause":["ContractPaymentRecorded"],"refs":{}}
```

| 칸 | 형식 | 뜻 |
| --- | --- | --- |
| `kind` | `'g9-erp-events/1'` | 판 |
| `type` | 4.4 의 종류 | routing key = type = `properties.type` |
| `id` | `^[0-9a-f]{32}$` | 논리 메시지 하나에 하나 — 다시 보내도 같음. AMQP `message_id` 와 같음. 추적용(로그 · DLQ · 받은 기록) |
| `from` | `'erp'` \| `'crm'` | 종류마다 고정(`FROM_OF`) = `app_id` |
| `at` | UTC `Z` | 보낸 시각 |
| `epoch` | `^[a-z0-9-]{4,40}$` | **ERP DB 설치 id**(A 에서) — 새로 설치하거나 백업에서 복원하면 바뀜. HTML 단계는 `'html-close'` |
| `seq` | `^[0-9]{1,20}-[0-9]{1,20}$` | **커밋 순서 키** `<xid8>-<event_id>`(재생 커서) — 비교는 (xid8, event_id) 쌍 순서(4.6 '건너뛰기 막기'). outbox 번호(event_id) 하나만으로는 커서가 되지 않음. HTML 단계는 xid 자리 0: `0-<마감 파일 exportedAt 밀리초>` |
| `aggregate` | {kind, id} | kind: buyer \| contract \| vehicle \| seller \| calendar \| day \| proposal \| feed. id: buyer = K id `^K[0-9]{4,}$`(ERP 표기 K0001/K00001 통일 전이라 4자리 이상) · contract = `contract_uid` `^[0-9a-z][0-9a-z_-]{7,63}$` — v133 `ctDoc.uid` 는 처음부터 이 꼴로 찍음(7장 B ①). HTML 단계에서 이 꼴이 아닌 계약 키는 CRM 어댑터가 정규형으로 바꿔 실음: 재고 복귀 보관 계약 `ctArch.id`('A…' — 대문자로 시작, ERP D-2.1 · D-3) → `arch-` + SHA-256(ctArch.id) 앞 24 hex · v133 전 지문(대표 vid + `ctDoc.createdAt`) → `fp-` + SHA-256(vid + '\|' + createdAt) 앞 24 hex. 원래 키 ↔ 정규형 짝은 CRM 거울 줄에만 · vehicle = vid `^C[0-9]{4,}$` — HTML 단계의 (vid, VIS) 쌍 비교는 `html-close-diff` 안에서만 하고 봉투에는 vid 만 실음(VIS 는 CRM 안 `crm_erp_pending` · 거울 줄에만 — 봉투 · `/erp` 계약 밖, 4.7) · seller `'g9'` · calendar `YYYY` · day `YYYY-MM-DD` · proposal 32 hex · feed `'erp'` |
| `sync_rev` | 정수 0 ~ 2^53−1 | 집합체 **동기화 판** — 같은 epoch 안에서 커지기만(내려가지 않음). **0 은 `feed.mark` 만**. ERP 의 `rev`(계약 차수 — R-13.4 재산정 · 갱신 이력 삭제(`revLogRenumber`)로 내려갈 수 있음, CRM 거울은 `ctDoc.rev` 를 '정식 NN차'로 읽음)와 다른 칸이라 이름을 `rev` 로 쓰지 않음. 이 문서의 '판'은 모두 `sync_rev` |
| `change` | 종류별 열거값 | 4.4 |
| `cause` | 토큰 배열(≤ 8, 각 `^[A-Z][A-Za-z]{2,40}$`) | 사건 이름 = ERP 설계 11장에 지금 있는 이름(CustomerRegistered · ContractIssued · ContractPaymentRecorded …) + 4.4 에서 새로 정하는 이름(ContractClosed · LicenseRecorded · SellerUpdated · HolidaysUpdated …). 자유 글이 아닌 고정 모양 토큰 — 받는 쪽은 모르는 이름을 'other' 로 둠 |
| `refs` | id 만 | `merged_into`(K id) · `replaced_by`(contract_uid) · `buyer_id`(K id) · `contract_uid`(vehicle 알림의 계약). id 밖의 값(이름 · 코드 · 금액 · 날짜)은 넣지 않음 |

| AMQP 속성 | 값 |
| --- | --- |
| routing key · `type` | 메시지 종류 |
| `message_id` | `id` |
| `correlation_id` | `aggregate.id`(proposal.decided 는 proposal_id) |
| `app_id` | `from` |
| `content_type` · `delivery_mode` · `timestamp` | `application/json` · 2(persistent) · 보낸 시각 |
| 헤더 | 쓰지 않음 — 판은 본문 `kind` 로 |
| 발행 | mandatory + publisher confirm(10초). 되돌아오면 `NO_ROUTE`, topic 권한 밖이면 403 → `ACCESS_REFUSED`(`/studio` 와 같음) |

**받는 쪽 검사**(`parseCrmInbound` 를 본뜬 `parseErpInbound`): 크기 **4,096바이트 이하**(크기 상한 자체가 유출을 막는 장치 — `g9-studio/1` 의 262,144 보다 훨씬 작게) · content_type · JSON 객체 · kind · CRM 이 받는 종류 · routingKey = type = properties.type · id 형식 · message_id = id · `from = FROM_OF[type] = app_id` · at · epoch · seq 형식 · aggregate.kind 가 type 과 맞는지 · id 정규식 · sync_rev 범위 · change 열거값 · refs 키와 형식 · **모르는 칸이 있으면 계약 위반**(strict — 얇은 통로에서 모르는 칸은 곧 새는 값일 수 있음. `erp-feed/0.1` 과 같고 `g9-studio/1` 과 다름). 위반은 한 줄 로그(id · 종류 · 코드만) + nack(requeue=false) → `crm.erp.dlq`.

**기준은 하나**: ERP 가 주인인 자료라 기준은 ERP 규정집 D-10(ERP `CLAUDE.md` §1 '단일 진실 원천' · §2-1 규정집 우선). 바꾸는 순서 = D-10(ERP 규정집) → CRM `packages/contracts/src/erp-events.ts`(zod) · `export-schemas.ts` 의 JSON 스키마 → ERP 계약 시험. 두 저장소의 계약 시험이 같은 합성 예시로 서로 맞는지 확인해, `g9-studio/1` 처럼 손으로 복사한 사본이 말없이 갈라지지 않게 합니다. CRM JSON 스키마로 Rust 타입을 만들어 ERP 코드의 기준으로 둘지는 소유자 결정(Q155).

### 4.4 메시지

| type | 방향 | 언제 | 칸(봉투 밖) | 키 |
| --- | --- | --- | --- | --- |
| `customer.changed` | ERP → CRM(`crm.erp`) | 바이어 등록 · 수정 · 코드 변경 · 병합 · 삭제가 커밋된 뒤. CRM 은 `GET /erp/v1/buyers/{K id}` 로 끌어와 거울을 고침 · merged 면 '연결 옮기기' 제안 · deleted 면 '연결 확인 필요' | change `registered\|edited\|renamed\|merged\|deleted` · refs.merged_into. 바이어 코드 · 옛 코드 · 이름 · 연락처는 **싣지 않음**(코드 = ISO2.영문 이름, R-21.1) | K id(Q130). ERP 설계의 aggregate id 는 지금 customer_code(바뀌는 키) — customer_id 로 바꿔야 함 |
| `contract.changed` | ERP → CRM | 발행 · 차수 갱신 · P/I → 정식 전환 · 입금 반영 · 번호 재채번(R-13.5) · 다중 P/I 대체(R-13.10) · 종결(완결 · 파기 · 재고 복귀) · 종결 취소 — **그리고 그 계약의 차량이 바뀔 때**(출고 · 면장 · 말소 · 입금 전표 · 포함 차량 변경 — 계약 sync_rev 를 같은 트랜잭션에서 올림). CRM 은 계약을 끌어와 단계 제안 7 · 10 · 13 · 14 와 두 파기의 '취소' 제안(스스로 단계를 바꾸지 않음 — Q73) | change `issued\|revised\|converted\|payment\|renumbered\|replaced\|closed\|reopened\|vehicle` · refs.replaced_by. 계약서 번호 · 금액 · close_kind · 바이어 키는 본문에만 | `contract_uid`(Q131 — v133 `ctDoc.uid` 를 이어받음). 계약서 번호 · 전표 번호는 키가 아님 |
| `vehicle.changed` | ERP → CRM | 출고(OutboundCompleted) · 말소(DeregRecorded) · 자동 상태 전이(StatusAutoChanged, R-12.8) | change `outbound\|dereg\|license\|status` · refs.contract_uid(있으면). VIS · VIN · 차량번호는 싣지 않음 | vid(클라우드 ERP 는 시퀀스 — 다시 쓰지 않음) |
| `seller.changed` | ERP → CRM | 판매자 설정(은행 · 계좌 · 예금주 · SWIFT) 저장 뒤. CRM 은 `GET /erp/v1/seller?basis=live` 를 실시간 층에 — T04 관문은 4.6 '마감본 · 실시간 층' 규칙 | change `edited`. 계좌 끝 4자리도 싣지 않음 | `'g9'` |
| `calendar.changed` | ERP → CRM | 공휴일 목록 변경 · 해 바뀜 | change `edited` | 연도 — '마감 오래됨'(마감일 뒤 영업일 2일, R-22.2) 계산용 |
| `day.closed` | ERP → CRM | 일 마감 4단계 실행 끝(DayClosed) · 최근 마감 취소(DayCloseUndone, R-15 — 최근 1건만). CRM 은 `GET /erp/v1/snapshot?basis=closing` 전체를 받아 맞춤(4.6) | change `closed\|undone`. 마감 요약(sum)의 금액 · 대수는 싣지 않음 | 마감 날짜(Asia/Seoul) · sync_rev = 그 날짜의 마감 · 취소 횟수 |
| `proposal.decided` | ERP → CRM | 운영자(관리자 · 사무 역할)가 제안을 반영 · 일부 반영 · 거절했거나 만료(14일) | change `applied\|partial\|rejected\|expired` · refs.buyer_id(새 바이어가 생겼을 때). 거절 사유 글 · 승인자 계정은 싣지 않음(`GET /erp/v1/proposals/{id}` 는 사유 코드와 역할만) | proposal_id(CRM 이 만듦) · correlation_id = proposal_id |
| `feed.mark` | ERP → CRM | 중계 시작 때 · 10분마다(AAA 의 `release.activated` 10분과 같은 방식) — 심장 박동 겸 빈 곳 메우기 신호 | change `mark` · sync_rev 0 · seq = 발행이 확인된 가장 큰 커서((xid8, event_id) 쌍) | `'erp'` 하나 — 늘 최신만 뜻 있음 |
| `POST /erp/v1/proposals`(MQ 아님) | CRM → ERP(VPC 안 HTTPS) | 담당자가 제안을 승인한 뒤(Q133 결정 뒤에만). CRM 의 `crm_erp_proposals` 줄의 `sent_at` 이 null 이면 '보낼 것' — 30초마다 다시 보냄. 결과는 `proposal.decided` 로 | `g9-crm-proposals/1`(4.5). 이름 · 전화가 들어가므로 브로커에 싣지 않음 | proposal_id — 같은 id 는 `duplicate` 와 같은 답 |
| `deal.changed`(나중 · 선택) | CRM → ERP(`erp.in`) | ERP 가 거래 피드를 받기로 정한 뒤에만(Q154 · Q79 ③) | change `create\|stage\|edit` · seq = `0-<crm_erp_outbox id>`(CRM 쪽은 SHARE 잠금으로 번호 순서 = 커밋 순서). 본문은 소유자 결정(CRM 내부 읽기 엔드포인트를 새로 열거나 erp-feed 항목을 그대로 — 4.8) | deal_id(`D-####`) + event_id |

`cause` 에 쓰는 사건 이름(ERP 설계 11장 정비 대상 — 7장): CustomerRegistered · CustomerUpdated · CustomerCodeRenamed · CustomerMerged · CustomerDeleted · ContractIssued · ContractRevised · ContractConverted · ContractPaymentRecorded · ContractRenumbered · ContractReplaced · ContractClosed(완결 · 파기 · 재고 복귀 — 종류는 본문의 close_kind) · ContractCloseUndone · OutboundCompleted · LicenseRecorded · DeregRecorded · StatusAutoChanged · SellerUpdated · HolidaysUpdated · DayClosed · DayCloseUndone. 11장(§1.2~§1.4 · §5)에는 ContractClosed · ContractCloseUndone · ContractRenumbered · ContractReplaced · CustomerUpdated · CustomerDeleted · LicenseRecorded(면장은 공정 단계 `license`(D-5.4)의 StageCompleted 뿐) · SellerUpdated · HolidaysUpdated 가 없고, ContractPaymentRecorded 와 Customer* 셋은 §1.3 에만 있고 §5 표에 없음. ClosingModRecorded · `set_mod_reason` 은 v125 의 익일 마감 분류(`closing.late`, R-15.4 · R-15.5)로 바뀌기 전 기준이라 낡음.

### 4.5 끌어오는 본문 `g9-erp/1` · 제안 `g9-crm-proposals/1`(HTTPS)

응답 모양: `{schema:'g9-erp/1', source:{kind:'html-close'|'html-live'|'erp-api', app_build, closing_date|null, exported_at}, epoch, sync_rev, basis:'closing'|'live', as_of, data:{…}}` — 병합 검토 §4.1 188행의 `source` 는 그대로 두고 epoch · sync_rev · basis · as_of 를 더함(칸 추가 — 아래 '본문은 칸 추가를 허용'). `data` 의 칸은 병합 검토 §4.1 188행의 허용 목록 = 지금 `crm_erp_buyers` · `crm_erp_contracts` · `crm_erp_seller` 의 칸(+ K id · contract_uid · replaced_uids · prev_nos · rep_vid · VIS · restocked · close{date · reason} · 말소일 · payment_days · file_hint(힌트로만)).

| 엔드포인트 | 돌려주는 것 |
| --- | --- |
| `GET /erp/v1/buyers/{K id}` | code · iso · name · phone · email · messenger · aliases · legacy · fp(created_on · first_code) |
| `GET /erp/v1/contracts/{contract_uid}` (+ `?ids=` 묶음) | contract_no · prev_nos · replaced_uids · rep_vid · vehicles[vid · vis · model · year · 금액 · received · last_paid_date · paid_date · in/out_date · shipped · 말소일] · buyer_id · doc · 날짜 · currency · payment_days · status · close{kind final\|terminated\|restocked · date · reason} · file_hint(name · mf — 힌트로만) |
| `GET /erp/v1/vehicles/{vid}` | 계약 차량 칸 |
| `GET /erp/v1/seller` | name · bank · account(전체 — T04 본문 전용) · beneficiary · swift\|null |
| `GET /erp/v1/calendar?year=` | tz `Asia/Seoul` · holidays[] |
| `GET /erp/v1/snapshot?basis=closing\|live[&date=]` | 줄 단위 흘림(NDJSON): 머리 {source · epoch · basis · as_of · **high_water**(그 시점 커서 — 4.3 `seq` 의 (xid8, event_id) 쌍)} → 항목 {kind · key · sync_rev · data} → 꼬리 {counts · **digest**(정렬한 `kind:key:sync_rev` 줄의 SHA-256)} |
| `GET /erp/v1/changes?after=<seq>&limit=500` | 알림과 같은 칸의 목록(+ epoch). 커서 = 4.3 `seq`(커밋 순서 키 (xid8, event_id)) — `xid8 < pg_snapshot_xmin(pg_current_snapshot())` 인 줄만 `ORDER BY xid8, event_id` 로(4.6 '건너뛰기 막기'). 커서가 보존 기간(30일)보다 오래됐거나 epoch 가 다르거나 커서가 ERP 최대 커서보다 앞서면 **410** → CRM 은 전체 스냅숏 뒤 커서를 새로 잡음 |
| `POST /erp/v1/proposals` | 본문 `g9-crm-proposals/1` → `{proposal_id, status:'received'\|'duplicate'}` |
| `GET /erp/v1/proposals/{id}` | 상태 · 결과(K id) · 사유 코드(duplicate · invalid_name · not_found · operator · expired · other — 짧은 코드만) |

- 모든 단건 GET 에 `basis=closing|live`. closing 은 그 일 마감 때 ERP 가 남긴 CRM 투영 뷰의 마감본(지금의 마감 사본과 같은 뜻), live 는 커밋된 지금 값.
- 원가 · 이익 · 전표 금액 · 메모 · 차량번호 · VIN 전체는 뷰에 아예 없습니다. CRM 은 허용 목록에 든 칸만 저장하고 모르는 칸은 버림(`erp/ledger.ts` 방식). 저장 전에 모든 문자열 칸을 차량번호 모양 · VIN 전체 모양(`PLATE_LIKE` · `FULL_VIN_I`, `studio/contract.ts` 64-71행)으로 훑어 걸리면 거절 — ERP 뷰에 칸이 실수로 더해져도 한 번 더 막힘.
- 본문은 칸 추가를 허용(ERP 설계의 schema_version 원칙 — 추가는 허용, 삭제 · 의미 변경은 새 판). 삭제 · 의미 변경은 `/erp/v2` + `g9-erp/2`.
- 병합 검토 §4.3 X8 의 MCP(`erp.snapshot` · `erp.events(after)`)는 CRM 이 받는 통로. Claude 용 MCP 에는 **축소 뷰만** — 계좌는 끝 4자리, 바이어 연락처(phone · email · messenger)는 빼고, 접속 직원 권한 적용. CRM 투영 뷰 전체(계좌 전체 · 연락처)는 CRM 서비스 계정의 읽기 API 전용(4.7 · CRM FR-2.14 외부 LLM 전 개인정보 제거 · AAA `CLAUDE.md` §4 — 고객 식별 정보는 외부 LLM 에 보내지 않음).

`g9-crm-proposals/1`: `{schema, proposal_id(32 hex), pkind: buyer.new|buyer.contact(Q133 나) 일 때 deal.link|pi.request), target{buyer_id?|buyer_code?|contract_uid?|deal_id?}, values(PENDING_CONTACTS 행 모양: code · contact · phone · email · alts · orig · score · status · note — 새 바이어 이름은 R-21.1 형식), basis{how: phone|tg_contact|manual}, approver(직원 Google 계정 — ERP 는 불투명 id 로 바꿔 저장, 로그에 남기지 않음), expires_at(기본 14일)}`. 판매 칸(R-01.3) · 금액 · 전표 · 종결 칸은 스키마에 아예 없고 strict 로 거절. 메시지 본문 · 동의 · 메모 · 담당자 · Telegram/WhatsApp id 없음. HTML 단계에는 **같은 JSON** 을 [복사] → v133 [CRM 제안] 창에 붙여 넣고, 결과는 `meta.crmApplied[{proposal_id, result, at, reason}]` 로 다음 마감 파일에 실려 와 CRM 이 `proposal.decided` 를 안에서 만듦.

### 4.6 전달 규칙

| 무엇 | 규칙 |
| --- | --- |
| 보장 | 적어도 한 번 + 받는 쪽 멱등(R3 · `/vector` · `/studio` 와 같음) |
| ERP 발행 | 원장 트랜잭션 안에서 `ledger.outbox` 에 집합체 · cause · sync_rev 를 적음 → 커밋 뒤 worker 의 중계가 계약 허용 목록의 종류만 꺼냄 · 같은 집합체의 여러 줄은 알림 하나(최대 sync_rev · cause 합침) · confirm 을 받은 뒤 그 소비자의 커서를 올림. `delivered_at` 칸 하나(소비자 하나 모양) 대신 소비자별 커서 표 `ledger.outbox_cursor(consumer, last_xid, last_event_id)`(커서는 (xid8, event_id) 쌍 — '건너뛰기 막기') — 내부 worker · 다른 원장 · CRM 중계(또는 CRM 폴링)가 각자. `NO_ROUTE` · `NACKED` · `ACCESS_REFUSED` 면 1시간 상한 지수 대기로 다시(`crm_outbox` 의 `next_attempt_at` 규칙) |
| 건너뛰기 막기 | bigserial 은 커밋 순서와 번호 순서가 다를 수 있음 → 커서는 **커밋 순서 키 (xid8, event_id)**: outbox 에 xid8 칸(`pg_current_xact_id()`)을 두고, `/changes` 는 **커밋 가시성 워터마크** 아래(`xid8 < pg_snapshot_xmin(pg_current_snapshot())`)인 줄만 `ORDER BY xid8, event_id` 로 돌려주며 `after` 는 그 쌍. 번호(event_id) 하나를 커서로 두면 워터마크로 걸러도 건너뜀이 남음 — 예: 먼저 시작한 T1(xid 9)이 나중에 101번을, 뒤에 시작한 T2(xid 15)가 100번을 넣고 T1 만 커밋 → xmin 15 라 101번만 나가 커서가 101 이 되고, T2 가 커밋된 뒤 100번은 커서 아래라 영영 빠짐. 쌍 커서면 (15, 100) 이 (9, 101) 뒤라 다음에 나감. CRM `erp-feed` 의 표 SHARE 잠금(최대 10초 기다림)은 CRM 규모에서만 검증 — ERP 원장 쓰기 · 일 마감을 CRM 읽기 때문에 멈추지 않게 |
| CRM 받기 | `crm.erp` 수동 ack · prefetch 4 · 도착 순서대로 하나씩. 검사 통과하면 한 트랜잭션에서 받은 기록 `crm_erp_inbox`(id · type · key · 결과 · 시각, 30일) + 끌어올 것 `crm_erp_pending`(kind · id · 본 sync_rev · epoch · 시각)에 적고 **그 뒤 ack**. 뒤에서 도는 끌어오기가 차단기 · 늘어나는 간격으로 다시 함 — ERP API 가 멈춰도 알림을 DLQ 로 보내지 않음(알림은 신호일 뿐) |
| 멱등 | 결과 넷(이름은 `/studio` 와 같음 — `/studio` 는 requestId 줄을 FOR UPDATE 로 잠그고 줄 상태로 판정하고 message_id 는 발행마다 새 무작위 값이라 id 로 거르지 않음. 여기서는 id(`crm_erp_inbox`) · epoch · sync_rev 로 판정): applied(같은 epoch · 저장 sync_rev 보다 큼 → 끌어옴) · duplicate(같은 id 를 이미 봄 — `crm_erp_inbox`) · stale(sync_rev ≤ 저장 sync_rev → ack 만) · unknown(받지 않는 종류 — 바인딩이 막으므로 없어야 함). 끌어온 본문도 sync_rev 가 저장된 것보다 클 때만 거울을 바꿈 — 같은 알림이 여러 번 와도 한 번과 같음 |
| epoch | 알림 · `/changes` · 스냅숏의 epoch 가 저장된 것과 다르면 반영하지 않고 ack → 커서 · sync_rev 기록을 버리고 `snapshot?basis=closing`(+ live) 전체 → 커서를 새로 잡음. ERP 백업 복원(pgBackRest · 월 1회 복구 리허설)으로 sync_rev · seq 가 되감겨도 새 변경을 stale 로 버리지 않음 |
| 순서 | 집합체마다 sync_rev(ERP 설계 11장 §5 '순서 보장은 집합체 단위, 소비는 멱등'). 전체 순서는 필요 없음 — 끌어오면 늘 최신. 소비자를 늘려도 그대로. 계약 본문이 모르는 buyer_id 를 가리키면 그 바이어를 바로 끌어옴 |
| 판(sync_rev) 규칙 | ERP 의 customer · contract · setting · calendar 에 `sync_rev` 칸(bigint, 같은 트랜잭션 +1, 내려가지 않음). 기존 `contract.rev`(차수 — R-13.4, 재산정 · 이력 삭제로 내려갈 수 있음)는 그대로 두고 동기화 판으로 다시 쓰지 않음. contract_vehicle · 입금 전표 · 출고 · 면장 · 말소처럼 **자식이 바뀌면 그 계약의 sync_rev 도 올림** — 차량 알림 뒤 계약을 끌어와도 stale 로 버려지지 않게. HTML 단계: sync_rev = 마감 파일 `exportedAt`(밀리초, 정수) — 허용 칸 해시가 바뀐 집합체에만 붙임(해시는 바뀜 판정에만) |
| 맞춤(스냅숏) | 때: `day.closed` 뒤(basis=closing) · CRM 시작 · epoch 바뀜 · 410. 꼬리의 개수 · digest 가 맞을 때만 한 트랜잭션으로 반영. 지금의 지킴이 그대로 — 바이어 0명이거나 20명 이상 거울의 절반 미만이면 거절(`--force` 만 통과, `sync.ts` 16-19행). 스냅숏에 없는 집합체는 바로 지우지 않고 gone 표시 → 30일 뒤 정리 — 단 **seq 가 머리의 high_water 보다 늦게 바뀐 집합체는 gone 에서 뺌**(스냅숏 뒤 생긴 바이어 · 계약이 지워진 것으로 보이지 않게) |
| 마감본 · 실시간 층(Q136 · Q152) | basis=closing 으로 받은 것만 지금의 거울 표(`crm_erp_buyers` · `crm_erp_contracts` · `crm_erp_seller`)를 채우고, 정형 문구 T03~T09 와 발송 관문(계약 지문 v2 · 판매자 지문 v1 · 바이어 이름)은 이 표만 씀. 사이사이 끌어온 live 값은 새 '실시간 층' 표에 — 화면 표시와 단계 제안에만(담당자가 확정). T04(계좌)는 판매자 실시간 sync_rev 가 마감본 sync_rev 보다 앞서거나 그 판매자 · 계약 · 바이어에 끌어오지 못한 알림이 남아 있으면 막음 |
| 빈 곳 메우기 | CRM 시작 때 `GET /changes?after=<저장 커서>` 를 끝까지 · `feed.mark` 의 seq 가 커서보다 앞서면 같은 방법. seq 는 허용 종류만 발행하므로 연속되지 않음 — 빈 번호로 누락을 판단하지 않음. `feed.mark` 가 30분 넘게 없으면 [ERP 알림] 경고 |
| 다시 보내기(CRM → ERP) | `crm_erp_proposals` 의 `sent_at` 이 null 인 줄을 30초마다(60초 넘게 안 건드린 줄 · 한 번에 20줄 · 첫 오류에서 멈춤 — `/studio` 의 `request_sent_at` 방식). ERP 는 proposal_id 로 거름 · 이미 정한 제안이면 그 답을 다시 |
| 보관 | ERP outbox(변경 목록) 30일 — 백업 WAL 30일과 같음 · `crm.erp` TTL 없음(CRM 이 하루 멈춰도 쌓였다 처리) · 10000건 넘으면 reject-publish(ERP outbox 가 보관) · DLQ 7일 · 1000건 · drop-head · CRM 받은 기록 30일 · gone 30일 · 제안 만료 14일(Q153). DLQ 는 다시 읽지 않음 — 빠진 상태는 다음 맞춤이 덮고, 제안은 CRM 표가 원본이라 다시 보냄 |
| 계약 바꾸기 | 봉투는 strict → 칸 하나를 더해도 `g9-erp-events/2`. 옮기는 동안 중계가 두 판을 함께 보내고, **받는 쪽을 먼저 배포**한 뒤 CRM 이 `/2` 를 받을 줄 알게 되면 중계가 `/1` 발행을 멈춤(바인딩은 메시지 종류(routing key = type) 단위이고 판은 본문 `kind` 에만 있으므로 바인딩은 그대로 — 지우면 두 판이 함께 끊김). 두 판을 함께 보내는 동안의 같은 `id` · sync_rev 중복은 duplicate/stale 로 걸러짐. 새 종류는 네 곳을 함께 — 두 저장소의 계약 · `definitions.json` 바인딩 · erp 계정 topic 권한 · 실제 브로커 시험(빠뜨리면 mandatory 때문에 `NO_ROUTE` 로 보내는 쪽이 앎). 본문 `g9-erp/1` 은 칸 추가 허용 |
| 크기 · 양 | 알림 ≤ 4 KiB · 본문은 HTTPS(스트리밍). 하루 사건은 직원 몇 명의 계약 · 입금 · 출고 · 마감 수십 건 수준(추정) — prefetch 4 하나면 충분. 마감 때 몰리는 ContractClosed(「종결 미처리」 일괄 정리 — 병합 검토 189행)는 `?ids=` 묶음 조회와 속도 제한으로 |
| 스테이징 | ERP 스테이징(같은 VM 의 두 번째 Compose)에는 `/erp` 접속 정보 · CRM 토큰 audience 를 주지 않음 — 필요하면 `/erp-stg` vhost · 계정을 따로. 복구 리허설이 운영 CRM 에 epoch 바뀜 신호를 보내지 않게 |

### 4.7 절대 넘지 않는 것

| 길 | 없는 것 |
| --- | --- |
| MQ `/erp`(큐 · DLQ) | 바이어 코드(영문 이름이 들어 있음) · 옛 코드 · 이름 · 전화 · 이메일 · 메신저 · 계약서 번호 · 금액 · 계좌(끝 4자리 포함) · VIS · VIN · 차량번호 · 파일 이름 · 직원 계정 · 자유 글 — id · 종류 · 시각 · 판 · 순번 · 사건 이름 토큰만(AC-14 확장, 새 AC-68 제안 — 5.2) |
| ERP → CRM 본문(HTTPS) | 원가 · 이익 · FOB · 손익 · 전표 금액 · 계정 · 방법 · 전표 번호 · 거래처 · 차량번호 · 매입 담당 · 메모 · VIN 전체 · 판매자 주소 · 사업자번호 · 대표 · 도장 · 로고 · history · closing sum · pl · dispatch · ctArch 의 vins · html · doc · 금액 · 계약서 HTML · 파일(병합 검토 §5.3). 판매자 계좌 전체는 CRM DB 에만 — 로그 · 상태 · 화면은 끝 4자리 |
| CRM → ERP(제안) | 메시지 본문 · 첨부 · 동의 · 수신 거부 기록 · 메모 · 담당자 · 다음 할 일 · Telegram 세션 · WhatsApp 번호 id · Telegram 사용자 id · AAA 문의 · 검색 · 고객 벡터 · STUDIO 시안. Q133 결정 전에는 이름 · 전화 · 이메일도 없음 |
| 어느 쪽도 바깥으로 | 경매 데이터는 외부 서드파티 API 로 보내지 않음(AAA `CLAUDE.md` §4) — `/erp` 에 경매 데이터 없음 · 비밀번호 · 토큰 · 서비스 계정 키는 저장소 밖(ERP `CLAUDE.md` §2-8) |
| 쓰기 경계 | MQ 로 오는 것은 ERP 원장을 직접 바꾸지 않음 — 수신함에만, 반영은 운영자 체크(R-01.3 · ERP 쓰기 MCP 도구는 직원 권한만 — 설계 11장 §4.3). ERP 에서 오는 것도 CRM 거래를 바꾸지 않음 — 제안만(ERP_INTERFACE §8 · Q73) |

### 4.8 두 설계와 심사

| | A 상태를 싣는 사건 | B 얇은 알림 + 끌어오기 |
| --- | --- | --- |
| 브로커에 싣는 것 | 바뀐 집합체의 허용 칸 전체(바이어 이름 · 코드 · aliases · 계약서 번호 · 금액 · 파일 힌트) · 스냅숏 조각(200 KiB) · 제안 본문. 연락처 · 계좌 전체만 빼고 `contacts_rev` · 끝 4자리 | id · 종류 · 판 · 순번만(4 KiB strict) |
| 값 가져오기 | MQ 가 주 — 연락처 · 계좌만 VPC 안 HTTPS(claim-check) | 늘 VPC 안 읽기 API |
| 제안 | `proposal.submit` 를 MQ 로 | INSERT 전용 수신함(HTTPS) · 결과만 알림 |
| 기준 기록 | 브로커 + 매일 스냅숏 | ERP 변경 목록(`/changes`, 30일) |
| MQ VM 을 잃으면 | 다음 스냅숏까지 단계 제안 · 제안 답이 멈춤 | 다시 설치한 뒤 `/changes` 로 메움 — 지연뿐 |
| Q142 다) 이면 | 설계를 접고 HTTPS/MCP 로 | 같은 계약을 HTTPS 폴링으로 |
| ERP 일(추정) | 8~12일 | 10~14일(폴링) + `/erp` 중계 3~4일 — 5.1 |
| 심사 점수 | 6 · 5.5 | **7.5 · 8** |

두 심사(운영 위험 관점 · 보안 · 데이터 최소화 관점) 모두 **B 를 뼈대로, A 의 장치를 접붙이기**를 골랐습니다. 이 문서의 4장이 그 조합입니다.

- B: 브로커 · DLQ 에 이름 · 금액 · 계약서 번호 · 파일명 · 직원 계정이 남지 않음 · 기준 기록이 감시 · 백업 없는 MQ VM 이 아니라 ERP 에 있음 · `feed.mark` 가 심장 박동과 빈 곳 메우기를 겸함 · 병합 검토의 세 이름 · '칸마다 주인 하나, 반대쪽은 제안만' · DB 역할 경계(검토서 211행)와 맞음 · Q142 다) 여도 계약이 그대로.
- A: epoch 로 복원 뒤 되감기를 막고 · 자식 변경 때 계약 판을 올리며 · 스냅숏 개수 · digest 와 '절반 미만 거절' 지킴이 · gone 표시 · 실시간 층과 마감본 표 분리(Q136) · X5 와 같은 ID 토큰 인증(공유 비밀 없음) · 스테이징 격리 · ERP 공수 추정이 좋음. 그러나 상태 전체를 실어 R3 '큐에는 id 만' 과 데이터 최소화를 어기고, 스냅숏을 MQ 로 보내 reject-publish 때 조각을 잃을 수 있음.

심사가 짚은 고칠 점 — 반영한 곳:

| # | 짚은 것 | 안 | 반영 |
| --- | --- | --- | --- |
| 1 | epoch 가 없어 ERP 복원 뒤 sync_rev · seq 가 되감기면 CRM 이 새 변경을 stale 로 버리고 커서가 앞서 있어 메우기도 안 됨 — 조용한 누락 | B | 4.3 `epoch` · 4.6 'epoch' · 410 에 '커서가 최대 번호보다 앞섬' 포함 |
| 2 | 차량 알림은 차량 sync_rev 만 올려, 계약을 끌어와도 stale 로 버려지고 단계 13 · 14 제안이 안 나옴 | B | 4.6 '판 규칙' — 자식 변경 때 계약 sync_rev · `contract.changed`(change `vehicle`) |
| 3 | HTML 단계 sync_rev 를 '(마감 날짜, 허용 칸 해시)'로 — 크기 비교 불가 | B | sync_rev = `exportedAt`(ms), 해시는 바뀜 판정에만 |
| 4 | `feed.mark` 의 sync_rev 0 이 자기 검사 범위(1~) 밖 → 자기 메시지가 DLQ 로 | B | sync_rev 0 ~ 2^53−1, 0 은 feed.mark 만 |
| 5 | HTML 단계 차량 키 vid 하나 — v132 의 id 는 최대값+1 이라 다시 쓰일 수 있음 | B | HTML 단계(CRM 안에서 만드는 알림 — 브로커를 거치지 않음)는 `html-close-diff` 안에서 (vid, VIS) 쌍으로 비교하고 봉투에는 vid 만(VIS 는 CRM 안 `crm_erp_pending` · 거울 줄에만 — 4.3), 클라우드는 시퀀스 vid |
| 6 | `seller.changed` 로 끌어온 지금 값이 관문(마감본만)과 섞임 | B | 4.6 '마감본 · 실시간 층' · T04 막음 규칙 |
| 7 | 끌어오기 인증을 고정 서비스 토큰 + ERP CA 로 — 장기 비밀이 늚 | B | Google 서명 ID 토큰(X5 방식) — Q151 |
| 8 | '5671 을 출발 태그 g9-erp 로 좁힘'은 안 됨 — 허용 규칙은 합쳐 적용되고 서브넷 범위 `g9-allow-amqps` 가 남아 있음(A 의 `g9-allow-erp-amqps` 도 같음) | B · A | 6.2 — 좁히려면 `g9-allow-amqps` 의 출발을 서브넷 범위 대신 태그 또는 출발 서비스 계정으로 바꾸는 Q46 전체 결정(Q46 기본값은 서비스 계정) |
| 9 | 스냅숏 뒤 생긴 집합체가 `end` 전에 오면 gone 으로 표시됨 | A | high_water 보다 늦게 바뀐 집합체는 gone 에서 뺌(4.6) |
| 10 | 스냅숏을 MQ 로 보내며 큐에 reject-publish — 작성기 재시도 · 조각 보관이 없음 | A | 스냅숏은 HTTPS 스트리밍(4.5) |
| 11 | claim-check 가 실패하면 거울에 옛 계좌가 남고 판매자 지문은 거울끼리 비교해 T04 가 옛 계좌로 나갈 수 있음 | A | `crm_erp_pending` + 관문 막음(4.6) |
| 12 | kind 하나 `g9-erp/1` 로 묶어 병합 검토가 정한 이름의 뜻이 바뀜 | A | 세 이름 유지(4.1 · Q148) |
| 13 | 직원 화면을 공개 443 그대로 — Q142 기본값('직원 접속은 공개 443 없는 길')과 병합 검토 §3.3 #11 과 어긋남 | A | 6.2 — Q142 기본값대로 |
| 14 | ERP VM 에 허용 규칙만 있고 차단 규칙이 없음 — `default-allow-internal`(내부 대역 모든 포트)이 남아 있으면 수집기 · STUDIO VM 이 ERP API · DB 포트에 닿음 | A | `g9-deny-erp-ingress`(900) · IAP 전용 SSH(6.2) |
| 15 | 바이어 이름 · 코드 · 계약서 번호 · 금액 · `file_hint.name`(파일명 규칙에 VIN8 · 바이어 코드) · 직원 계정이 TTL 없는 큐 · 7일 DLQ · 매일 스냅숏에 남음 — AC-14 글자는 지켜도 R3 '큐에는 id 만'과 어긋남 | A | 얇은 알림(4.3 · 4.7) |
| 16 | 제안의 새 바이어 이름 · 승인자 계정이 브로커에 7일 · 기본값(연락처 안 실음) 아래서 연락처 갱신 제안은 MQ 로 못 보냄 | A | 제안은 INSERT 전용 수신함(4.5 · Q150) |
| 17 | crm 에 `deal.state` topic 권한을 미리 줌 — A 스스로 '켜지 않음'으로 둔 선택 항목과 최소 권한에 어긋남 | A | 켤 때 더함(4.2) |
| 18 | `g9crm erp-mq check` 는 configure `'^$'` 아래에서 배타 응답 큐를 못 만듦 | A | passive 확인 + status.json(4.2) |
| 19 | 'PRD §0 에 먼저 적는 것이 규칙(ERP `CLAUDE.md` §2-1)'의 출처가 틀림 — §2-1 은 규정집 우선, 'PRD §0 먼저'는 ERP `ARCHITECTURE.md` 머리 3행 | A | 7장 · Q155 에 바른 출처 |
| 20 | README '22장 ERP MQ' — 22장은 이미 '정형 문구 · 사진 페이지' | A(이 문서 확인) | 23장(2.4) |
| 21 | 두 안이 Q144~Q151 · AC-68 을 서로 다른 뜻으로 씀 | 공통 | Q144~Q157 한 벌(8장) · AC-68 · AC-69(5.2) |
| 22 | ERP 규칙 충돌(결정 #1 · '낙찰북은 MCP 로만' 범위 · 서비스 토큰 '읽기 전용'에 제안 INSERT)을 소유자 결정으로만 적고 순서를 강제하지 않음 | 공통 | 7장 첫 항목 · Q155 — MQ 키트는 그 결정 뒤로 |
| 23 | 운영 MQ VM 판(3.10 계열인지) · 키트 판 · `/studio` 존재를 확인하지 않고 3.12.1 시험 결과로 가정 | 공통 | Q144 ① · ② · 5.2 '운영 판에서도 시험' |
| 24 | `/changes` 의 표 전체 SHARE 잠금은 ERP 원장 쓰기를 멈춤 | 공통 | 커밋 가시성 워터마크 + (xid8, event_id) 쌍 커서(4.6) |
| 25 | `/erp` 를 만들 때 MQ 운영 공백(인증서 자동 갱신 없음 · 스냅숏 없음 · 5671 범위)을 같이 닫아야 | 공통 | Q156 |

## 5. 단계

### 5.1 순서

| 단계 | 언제 | 내용 | 쪽 | 크기(추정) |
| --- | --- | --- | --- | --- |
| 0 결정 · 문서 | 지금(코드 없음) | 소유자: Q144~Q157 + 병합 검토 Q128~Q143. ERP 프로젝트: PRD §0 결정 줄(Q155) · 규정집 초안(D-10 '외부 연동 계약' · D-8.7 'CRM 제안 JSON' · R-21.4 'CRM 제안 반영' 외 — 7장) | 소유자 · ERP | 결정 반나절 · ERP 문서 1~2일 |
| 1 계약 | 지금 | CRM `docs/ERP_SHARED_CONTRACT.md`(병합 검토 단계 0 에서 만들기로 한 문서 — 아직 없음, 이 단계에서 새로 만듦)에 4장의 세 계약 · 봉투 · 종류 · `FROM_OF` · 허용 목록 · 멱등 · 합성 예시만. `packages/contracts/src/erp-events.ts`(봉투 strict · 4,096바이트 · id 정규식) · `g9-erp/1` 본문(허용 목록 · 모르는 칸 버림) · `g9-crm-proposals/1` + `export-schemas.ts` 로 JSON 스키마. 같은 글을 ERP 저장소에도(7장) | CRM | 1~2일 |
| 2 받는 코어 — HTML 단계 | 병합 검토 단계 2 판(번호는 결정 뒤) | `ErpChangeSource` 인터페이스 · 구현 `html-close-diff`(직전 · 새 마감본 차이 → 같은 알림 모양, sync_rev = `exportedAt`, epoch `'html-close'`, 차량 키 vid + VIS — (vid, VIS) 비교는 어댑터 안, 봉투에는 vid 만 · 계약 키는 `ctDoc.uid` 또는 정규형 `arch-` · `fp-`(4.3)) · 마이그레이션(거울 줄마다 epoch · sync_rev · gone_at · 실시간 층 표 · `crm_erp_inbox` · `crm_erp_pending`) · 관문 막음(끌어오지 못한 알림) · 단계 제안이 알림을 따름. MQ · ERP 는 건드리지 않음 | CRM | 병합 검토 단계 2(7~10일) + 1~2일 |
| 3 v133 | 단계 0 규정집 뒤 | 병합 검토 단계 3 그대로(①~⑥ — 7장). **MQ 코드 없음.** [CRM 제안] 창이 `g9-crm-proposals/1` JSON 을 검사 · `meta.crmApplied[{proposal_id, result, at, reason}]` | ERP | 7~11일(병합 검토 — 5~8일, ⑥ 포함 +2~3일) |
| 4 교체 · 제안 왕복 | v133 뒤 | 병합 검토 단계 4 · 5 그대로 — 같은 origin · 2주 병행 · CRM 제안 묶음(Q133 결정 뒤에만) · 제안은 [복사] → 붙여넣기 → `meta.crmApplied` → 다음 마감 파일 → CRM 안에서 `proposal.decided` | 소유자 · CRM | 2주 · 하루 30분 + CRM 제안 묶음 5~7일(Q133 결정 뒤에만) + 왕복 2주 |
| 5 클라우드 ERP 의 CRM 면 | Q141 · Q142 결정 · ERP 전환 일정 안 | ERP 설계 정비(7장 D) · CRM 투영 뷰(마감본 포함) · 읽기 API + ID 토큰 검사(3~4일) · `/changes` + 소비자별 쌍 커서 + 워터마크 + 30일 보존(2~3일) · 스냅숏 흘림 + digest(2~3일) · 제안 수신함 + 승인 화면(3~4일) | ERP | 10~14일(추정 — 설계 A 의 8~12일보다 큼) |
| 6 CRM 출처 교체(폴링) | 단계 5 뒤 | `ErpChangeSource` 를 `erp-api`(`GET /changes` 1~5분 · 시작 때 끝까지 · 410/epoch → 전체 스냅숏 · `day.closed` 전체 맞춤) · 제안을 복사 · 붙여넣기에서 POST 로 · `g9crm status` [ERP 알림] · 설정 `ERP_SOURCE=html-close\|erp-api` | CRM | 3~5일(병합 검토 단계 6) |
| 7 병행 · 끊기 | 단계 6 뒤 | 2주 동안 `html-close-diff` 를 원본으로 두고 `erp-api` 를 그림자로 받아 매일 거울 digest 비교 — 차이 0건이면 `ERP_SOURCE=erp-api`. Drive 마감 파일 읽기는 2주 더 대신 길(맞춤 보조)로 두고 끔. ERP 의 역그림자 대조 기간과 겹치게 | 소유자 · CRM | 2주 + 2주 |
| 8 `/erp` 붙이기 | Q147 조건이 생길 때(두 번째 소비자 · 1분 안 반영) — Q142 가) 일 때만 | MQ 키트: `setup_mq_vm.sh` · `definitions.json` · `g9mq` · `g9crm cred import-mq`(`CRM_ERP_AMQP_URL`) · bootstrap(ERP VM 방화벽 · 한 줄 명령 출력) · `fake-amqp` topology `'erp'` · `mq-live` `/erp` 시험 · README 23장(1~2일). CRM `ErpMqClient`(`StudioMqClient` 본뜸 — passive · 하나씩 받기 · 검사 · pending 에 적고 ack) + systemd(`g9-crm-sync` 에 더하거나 새 `g9-crm-erp`)(2~3일). ERP 중계 worker(Rust AMQP — confirm · mandatory · 사설 CA · SNI · `feed.mark`)(3~4일). 폴링은 맞춤 보조로 남김 | CRM · ERP | CRM 3~5일 · ERP 3~4일 |
| 9 나중 | 소유자 결정 뒤 | `deal.changed` · `erp.in`(Q154) · 다른 소비자 큐(Q157) | 양쪽 | — |

키트 번호는 결정 뒤입니다. 0.13.0(계약서 발송) · 0.14.0(사진 앨범)의 번호와 범위는 바꾸지 않습니다. 그동안 계약 · 입금 · 종결 · 일 마감은 지금처럼 ERP 에서만 합니다.

### 5.2 시험

| 시험 | 어디 | 내용 |
| --- | --- | --- |
| 계약 | CRM vitest | 봉투 strict · 4,096바이트 · `FROM_OF` · id · epoch · seq · sync_rev 범위(0 은 feed.mark 만) · cause 토큰 · refs · 본문 허용 목록 · `PLATE_LIKE` · `FULL_VIN_I` 거절 · 제안 strict(판매 칸 · 금액 · 전표 · 종결 거절). 합성 값만 |
| 받는 코어 | CRM vitest | 합성 마감 파일 둘 → 알림(ERP SEED 와 VIN 이 겹치지 않는 합성 원장 — 병합 검토 단계 2 의 합성 사본 규칙) · applied/duplicate/stale/unknown · epoch 바뀜 → 전체 스냅숏 · gone 과 high_water · 지킴이(0명 · 절반 미만) · 관문 막음(끌어오지 못한 알림 · 판매자 실시간 sync_rev) · 자식 변경 뒤 계약 sync_rev |
| 메모리 브로커 | CRM vitest | `fake-amqp.ts` 에 topology `'erp'`(crm 읽기 · topic 쓰기 없음 → 발행 403) |
| 실제 브로커 — 새 **AC-68**(번호 제안) | `mq-live.test.ts`(`setup_mq_vm.sh` 시험 모드 — `MQ_ROOT` 임시 · `G9_SKIP_APT=1` · `G9_NO_SYSTEMD=1` · `INTERNAL_IP` 루프백, `g9mq cred export` 로 계정 받음 · root 와 rabbitmq-server 필요 · `CRM_TEST_MQ=0` 이면 건너뜀) | `/erp` 권한 · topic 권한이 계약과 같음 · crm 이 `contract.changed` 를 보내면 403 · erp 가 `deal.changed` 를 보내면 403(열기 전) · erp 는 `/vector` · `/crm` · `/studio` 에 못 들어감 · aaa · studio 는 `/erp` 에 못 들어감 · `export erp` 는 `/erp` 만 · `export crm` 에 `/erp` · 합성 ERP 대역(중계 + 읽기 API) → `crm.erp` → CRM 소비 → 끌어오기 → 거울 · 계약 위반 → `crm.erp.dlq` · 4 KiB 넘으면 거절 · 10000건에서 reject-publish nack · 큐 · DLQ 의 모든 메시지에 이름 · 코드 · 금액 · 계좌 · VIS · 차량번호가 없음(훑기) |
| 받는 쪽 규칙 — 새 **AC-69**(번호 제안) | CRM vitest + 시험 대역 | 폴링 경로: `/changes` 커서 · 410 · epoch 바뀜 · 워터마크(동시 커밋에서 건너뛰지 않음 — ERP 쪽 시험) · 마감본/실시간 층 · T03~T09 는 마감본만 |
| 운영 판 | 같은 키트로 만든 시험 VM(Q119 — 판 올리기는 새 VM · 스냅숏) | 운영 MQ VM 의 RabbitMQ 판(3.10 계열이면)에서 AC-68 을 다시 — classic 큐 reject-publish · topic 권한 동작을 3.12.1 결과로 가정하지 않음 |
| ERP 쪽 | ERP 저장소(전환 CI) | Rust 타입의 계약 시험(CRM 과 같은 합성 예시 — CRM JSON 스키마를 기준으로 쓸지는 Q155) · `/changes` 워터마크 + 쌍 커서(동시 커밋 순서 뒤바뀜 — 먼저 시작해 나중 번호를 받은 트랜잭션이 먼저 커밋돼도 건너뛰지 않음) · ID 토큰 검사 · `/erp` 를 붙일 때 같은 `setup_mq_vm.sh` 시험 모드 브로커로 Rust AMQP 클라이언트의 사설 CA · SNI · confirm · mandatory 되돌림(이 저장소들에서 확인된 것은 amqplib · pika 뿐) — 시험 사본에는 CRM 키트 판을 적음(AAA 사본이 낡은 일을 되풀이하지 않게) |
| ERP v133 | ERP 저장소 | `check_syntax` → `serve.sh 133` → 관련 pw + 새 pw → `run-regression`(알려진 실패 pw15 4건 외 통과) · v133 ↔ v132 왕복 · 합성 SEED 사본 |

## 6. 보안 · 운영

### 6.1 접속 정보 — `/studio` 와 같은 한 줄

- MQ 비밀번호: 무작위 32바이트(base64url) · MQ VM 의 `/srv/g9-mq/creds/erp.pass`(root 0600) · `rabbitmqctl` 에는 표준 입력으로만. 값은 어디에도 출력하지 않습니다.
- ERP VM 으로 넘기기 — Cloud Shell 한 줄(README 21장의 studio 줄과 같은 모양, 값은 화면 · 파일에 남지 않음):

```bash
gcloud compute ssh g9-mq --zone asia-northeast3-a --tunnel-through-iap --quiet --command 'sudo g9mq cred export erp' 2>/dev/null | gcloud compute ssh g9-erp --zone asia-northeast3-a --tunnel-through-iap --quiet --command 'sudo <ERP 명령> cred import-mq'
```

- ERP 쪽 `cred import-mq` 는 `g9crm cred import-mq` 와 같은 검사: 64 KiB 상한 · jq 칸 · 형식 검사(user 는 erp 만 · 비밀번호 모양 · host · port) · CA 는 openssl 로 확인. 저장 방식: ERP 가 정한 비밀 방식은 `.env`(VM 에만) + 저장소에는 sops + age 로 암호화한 `.env.enc`(ERP `ARCHITECTURE.md` §4 · PRD §5 '보안'). MQ 비밀번호를 그 밖의 root 0600 파일 + 중계 컨테이너 Docker secret(읽기 전용 마운트)으로 두는 것은 §4 와 다른 제안(전환 검토 §2-2 '비밀 · 설정' 에서 고르지 않은 대안)이라 ERP 결정(PRD §0 결정 줄)이 필요 — 정하기 전에는 §4 대로 `.env` · `.env.enc` 에.
- CRM 쪽: bootstrap 을 다시 돌리면 `/srv/g9-crm/.creds/mq.env`(root 0600)에 `CRM_ERP_AMQP_URL`(`/erp`)이 더해짐.
- 교체: `sudo g9mq cred rotate erp` 뒤 같은 한 줄. crm 은 bootstrap 다시.
- 키트의 비밀 검사(`make_kit.sh`)는 비밀번호가 든 MQ 주소 · 저장한 `cred export` JSON 을 이미 거절(README 1203행).
- 읽기 API · 제안 POST: CRM VM 서비스 계정의 Google 서명 ID 토큰(메타데이터 서버, audience 예 `g9-erp-crm`) — ERP 는 서명 · aud · iss · exp · email · email_verified 를 검사(X5 와 같은 방식, PRD §3 D18 'X5 인증' · `docs/AAA_X5_HTTP.md` §3). 스코프 `erp.read` · `proposals.insert` 는 ERP 쪽에서 그 서비스 계정 email 에 묶음. 공유 비밀 없음 — 돌릴 비밀이 하나 줄어듦. TLS 는 Q151.
- DB 역할: CRM 투영 뷰는 SELECT 만 · 제안 수신함은 INSERT 만. 역할 이름은 AAA 의 `g9_crm` 과 다르게(병합 검토 §4.3).

### 6.2 망

**Q142 가) — 같은 프로젝트 g9auto · default VPC · 서울 서브넷**

| 규칙 | 내용 |
| --- | --- |
| ERP VM | 가칭 `g9-erp` · 태그 `g9-erp` · 외부 IP 없음 · 나가는 연결은 기존 Cloud NAT `g9-nat` · Shielded VM · 전용 서비스 계정 |
| MQ 로 | 기존 `g9-allow-amqps`(5671 ← 서울 서브넷 범위)로 이미 닿음 — 새 규칙 없이. 주소 `amqps://g9-mq.<영역>.c.g9auto.internal:5671/%2Ferp` 은 서버 인증서 이름 안 |
| 좁히기 | 출발 태그 규칙(`g9-allow-erp-amqps`)을 더해도 **좁혀지지 않음** — 방화벽은 vhost 를 모르고 허용 규칙은 합쳐 적용됨. 좁히려면 `g9-allow-amqps` 의 출발을 서브넷 범위 대신 태그(`g9-crm` · `g9-aaa` · `g9-studio` · `g9-erp`) 또는 출발 서비스 계정으로 바꿔야 하고(Q46 기본값은 서비스 계정), 수집기 VM 에는 `g9-aaa` 태그(지금은 X5 를 켤 때만) 또는 기본 Compute 계정 대신 전용 서비스 계정이 필요 — Q46 전체의 결정(이 검토는 바꾸지 않음 — Q156) |
| ERP 읽기 API 로 | `g9-allow-crm-erp-api`(tcp:<API 포트> ← 출발 태그 `g9-crm` → 태그 `g9-erp`, 800) |
| 차단 | `g9-allow-erp-iap-ssh`(22 ← IAP 대역 → `g9-erp`, 800) · `g9-deny-erp-ingress`(전부 → `g9-erp`, 900) — `default-allow-internal`(내부 대역 모든 포트, 65534)보다 앞서서 수집기 · STUDIO VM 이 ERP 포트에 닿지 못하게(STUDIO 키트의 `g9-deny-studio-ingress` 본보기) |
| 직원 접속 | Q142 기본값대로 공개 443 없는 길(IAP 등). 회계 원장 VM 에 443 을 열면 Q53 W2′(외부 IP · 도메인 없음)를 뒤집음 — 병합 검토 §3.3 #11. 다만 이 길과 위 IAP 전용 SSH 는 ERP 자체 설계를 바꿈: `ARCHITECTURE.md` §5 네트워크('외부 443만(Caddy 자동 TLS), SSH 22 키 + 허용 IP') · PRD §5 보안('외부 노출 443만(Caddy)') · PRD §1 '어디서나' · 스테이징 `stg.` 서브도메인(ARCHITECTURE §6) — ERP PRD §0 결정 줄이 필요(7장 A-1 · Q155) |

**Q142 다) — 다른 계정 · 프로젝트의 클라우드**

지금 구조로는 MQ 에 닿을 수 없습니다(외부 IP 없음 · 5671 은 서울 서브넷만 · 인증서 이름은 이 VPC 의 이름 · IP 뿐).

| 길 | 판정 |
| --- | --- |
| VPC 피어링 | 자동 모드 default VPC 끼리는 서브넷 범위가 겹쳐 맞지 않을 수 있음(일반 GCP 제약 — 이 저장소에서 확인한 것 아님) · 인증서 이름 · 방화벽 다시 |
| 공유 VPC | 조직(Organization)이 있어야 함(일반 GCP 제약 — 확인 필요). g9auto 프로젝트는 개인 gmail 계정 소유(병합 검토 §1.2 '인증') |
| VPN | 양쪽 게이트웨이 · 비용 · 운영 — 1인 운영에 무거움 |
| MQ 공개 노출 | 하지 않음 — R3(보안) · D16(MQ VM 외부 IP 없음)의 '공개 IP 없는 MQ' 를 뒤집음 |
| **HTTPS 폴링** | 권장. CRM 은 나가는 호출만 함(Cloud NAT) — ERP 의 공개 443(Caddy — ERP `ARCHITECTURE.md` §5 · PRD §5 그대로)에서 `GET /erp/v1/changes` · 본문 · `POST /erp/v1/proposals` 를 Google 서명 ID 토큰으로(어디서든 Google 공개 키로 검증 가능). 계약 · 받는 코드 · 거울은 그대로이고 `/erp` 만 없음 |

### 6.3 감시 줄

| 어디 | 보이는 것 · 경고 |
| --- | --- |
| `sudo g9crm status` [ERP 알림](새) | 출처(`html-close` \| `erp-api` \| `mq`) · epoch · 마지막 알림 시각 · 마지막 `feed.mark` · 끌어올 것 n건 · 가장 오래된 것 · DLQ n건 · 마지막 마감 스냅숏 날짜 · '맞추기 n건'(맞춤 차이) · 제안 보냄/반영/거절/만료 수. 경고: `feed.mark` 30분 넘게 없음 · 끌어올 것이 10분 넘게 남음 · 마감 오래됨(마감일 뒤 영업일 2일) · epoch 바뀜 · 맞추기 차이가 이틀 이어짐 |
| `sudo g9mq status` | vhost 반복에 `/erp` · `/erp` 권한 · topic 권한 · 큐 대기 · 소비자 · 정책(`erp-dlq` · `erp-main`) — 지금은 vhost 목록이 박혀 있어 고쳐야 함 |
| 인증서 | 서버 인증서(825일)는 bootstrap 을 다시 돌릴 때만 갱신 — 만료 30일 전 경고를 `g9crm status` 와 알림으로(Q156 ①). 만료되면 알림이 조용히 멈추고 폴링 맞춤이 받쳐 주지만 지연이 생김 |
| 로그 | id · 종류 · 키 · 수 · 결과 코드만. 본문 · 이름 · 금액 · 비밀번호 · 토큰 없음(지금 클라이언트 규칙). ERP 는 끌어오기마다 접근 기록(누가 · 어느 키 · 언제)만, 값은 남기지 않음 |
| DLQ | 사람이 볼 명령은 개수만 |
| (일회성) | `g9crm erp-mq check`(종료 코드 0/1) — passive · 로그인 · TLS 만, 큐를 읽지 않음 |

### 6.4 소유자가 할 일

| 언제 | 할 일 | 시간 |
| --- | --- | --- |
| 지금 | 8장 Q144~Q157 답 · 병합 검토 Q128~Q143 답. Q144 ① · ② 는 MQ VM 에서 `sudo g9mq status` · `sudo rabbitmq-diagnostics -q server_version` 을 보고 **판 · 날짜 · 개수만** 알려 주기(주소 · 비밀번호 · 큐 내용은 보내지 않음) | 반나절 + 15분 |
| 지금 | 7장 '넘길 글'을 AUTOMOTIVE-ERP 세션에 붙여 넣기 | 5분 |
| v133 뒤 | 병합 검토 단계 4 · 5(JSON 백업 → 같은 origin 교체 · 2주 병행 · 제안 왕복) | 2주 · 하루 30분 |
| 클라우드 ERP 착수 | Q141 · Q142 확정을 ERP PRD §0 에 · ERP VM 을 만들 곳 결정 | — |
| 출처 교체 | CRM 새 키트 bootstrap · `g9crm status` [ERP 알림] 매일 확인 2주 · 차이 0건이면 `ERP_SOURCE=erp-api` | 2주 · 하루 10분 |
| `/erp` 붙일 때 | CRM 키트 bootstrap(MQ VM · 방화벽) → 6.1 한 줄 → `g9mq status` 에 `/erp` · `g9crm status` [ERP 알림] 이 `mq` 인지 확인 | 15분 |

## 7. AUTOMOTIVE-ERP 쪽에 넘길 것

아래 '넘길 글'을 AUTOMOTIVE-ERP 세션에 그대로 붙여 넣습니다. 그 세션은 ERP 저장소의 `CLAUDE.md`(한국어 · 규정집 우선 · `patchNNN.py` · SEED 그대로)를 따릅니다.

---

**넘길 글 — CRM 연동(병합 검토 · MQ 검토)에서 ERP 가 할 일** (내부 매입 검토용 — 외부 공유 금지)

배경: CRM 에이전트(별도 프로젝트, GCP g9auto)는 지금 Drive 의 일 마감 원장 `재고관리대장_원장_마감_YYYYMMDD.json` 을 30분마다 읽기만 합니다(바이어 · 계약 · 판매자 계좌만 남김). 소유자 방향(원문): ERP 쪽 일은 이 저장소에서 · 두 시스템의 MQ 자료 공유는 나중에 검토. CRM 병합 검토의 권장(소유자 확인 전 — 병합 방향 · 제안 범위 · 통로): 합치지 않음 · 칸마다 주인 하나(바이어 · 계약 · 돈 · 차량 = ERP, 대화 · 동의 · 거래 1~6단계 · 발송 = CRM) · 반대쪽은 제안만 · 클라우드 ERP 첫 판은 HTTPS 폴링, MQ 는 조건부. 권장은 결정이 아니므로 A.1 처럼 소유자가 정한 뒤에만 PRD §0 결정 줄 · 규정집에 적습니다. 근거: CRM 저장소 `docs/CRM_ERP_MERGE_REVIEW.md` 1.0 · `docs/CRM_ERP_MQ_REVIEW.md` 1.0 — 이 저장소에서 읽을 수 없으므로 D-10 초안에 필요한 표는 아래 C′ 에 붙였습니다.

**A. 먼저 — 결정 기록과 규정집(코드 전에)**

1. `docs/PRD.md` §0 에 결정 줄을 먼저 적으세요(`docs/ARCHITECTURE.md` 머리 '결정이 바뀌면 PRD §0 에 먼저'). 소유자가 정한 뒤에만:
   - 클라우드 ERP 를 둘 곳 — CRM 과 같은 GCP 프로젝트(g9auto) VPC 안이면: ① g9auto 를 가진 계정이 결정 #1 의 개인 계정과 다를 때만 결정 #1 · HANDOVER §3 '바꾸지 않는다' 목록을 고칩니다(같으면 #1 안 — VM 1대 · Docker Compose 그대로). ② 직원 접속을 공개 443 없는 길(IAP 등)로 하고 SSH 를 IAP 전용으로 하면 `ARCHITECTURE.md` §5 네트워크('외부 443만(Caddy 자동 TLS), SSH 22 키 + 허용 IP') · PRD §5 보안('외부 노출 443만(Caddy)') · 스테이징 `stg.` 서브도메인을 고치는 결정 줄이 필요합니다.
   - 결정 #3 '경영관리는 낙찰북을 MCP 로만 읽는다'는 낙찰북에만 적용 — CRM 연동은 읽기 API · 제안 수신함 · (나중) MQ 알림(Claude 용 MCP 에는 축소 뷰만 — 계좌는 끝 4자리, 바이어 연락처(phone · email · messenger)는 빼고, 접속 직원 권한 적용. CRM 투영 뷰 전체는 CRM 서비스 계정의 읽기 API 전용).
   - 서비스 간 토큰 '읽기 전용' 원칙에 CRM 의 제안 INSERT 스코프(`proposals.insert`)를 더함 — 반영은 늘 직원(관리자 · 사무)이 미리 보고 체크.
   - (D.11 에서 AAA v6 공간으로 바꾸기로 하면) 결정 #5(코드북 v1.0.0 채택)와 HANDOVER §3 을 바꾸는 결정 줄.
   - (B ⑦ 을 하기로 하면) HANDOVER §3 'Drive 업로드: 정식 계약서(FINAL)만' 을 바꾸는 결정 줄 — 잠긴 P/I 도 올릴지.
   - (C) CRM 이 내보내는 JSON 스키마를 ERP 코드(Rust 타입)의 기준으로 둘지 — 정하기 전에는 규정집 D-10 이 기준.
   - (D.9) MQ 비밀번호를 `.env` · `.env.enc`(ARCHITECTURE §4) 밖의 Docker secret 으로 둘지.
2. 규정집 머리 버전을 먼저 맞추세요(02-업무규칙 v126 · spec/README 기준 코드 v130 · 00-개요 v132).
3. 규정집 초안(규칙은 `02-업무규칙.md` R-xx 먼저, 필드는 `03-데이터.md` 필드표 — 이름 · 형 · 의미 · 기본값 · 마이그레이션, 화면 문구는 `01-화면UI.md`):
   - R-21.1: 바이어 코드만 바꿀 때 옛 코드를 aliases 에 남기는지 적기.
   - D-3: 차량 · 고객 id 재사용 금지(meta 에 최고 번호).
   - D-8.5 · UI-crm-3: 바이어 대차의 실제 위치(고객 상세)로 고치기.
   - **D-8.7 'CRM 제안 JSON'**(`g9-crm-proposals/1` — 아래 C).
   - **D-10 '외부 연동 계약'**(새 절 — 지금 D-9 는 마이그레이션 플래그): 공용 키 · 세 계약 · 절대 넘지 않는 것 표.
   - **R-21.4 'CRM 제안 반영'**(새 — R-21 은 21.3 까지): 판매 칸(R-01.3)에는 쓰지 않음 · R-21.1 형식 · 중복 검사 · `meta.crmApplied` · 이력 문구.
   - UI-crm 도구 [CRM 제안] · UI-M-24 미리 채우기 · 00-개요 §6 · README.

**B. v133 — `legacy/tools/patches/patch133.py`(SRC 132 → DST 133)**

`patch_template.py` 를 복사해서, `rep(old, new, n)` 은 정확히 n회 일치할 때만(앵커를 유일하게 · 데이터 블록 밖). 범위는 소유자 답(CRM 병합 검토 Q132 — v133 에 넣을 범위 ①~⑧) — 기본값:

| # | 내용 |
| --- | --- |
| ① | `ctDoc.uid` — 계약을 처음 만들 때 한 번 찍고 바꾸지 않음. 형식은 소문자 · 숫자 · `_` · `-` 8~64자(`^[0-9a-z][0-9a-z_-]{7,63}$`, 예 `ct-` + base36) — 기존 `uid(prefix)` 의 대문자 접두는 쓰지 않고, `arch-` · `fp-` 는 CRM 의 HTML 단계 정규형 몫이라 쓰지 않음(C′ 봉투). 다중 P/I 대체(R-13.10) 때 `ctDocPrev` 항목에 원래 uid 를 남기고 replacedBy 로 새 대표를 가리킴 |
| ② | JSON 페이로드에 `app_build`(지금은 빌드 번호가 페이로드에 없음) |
| ③ | id 재사용 막기(meta 에 최고 번호 — D-3 먼저) |
| ④ | [CRM 제안] 붙여넣기 · .json 파일 창(`openImportPaste` 꼴) — 연락처 갱신 · 새 바이어. 이미 있는 주소록 경로(`openContactUpdate(data)` — 연락처 갱신 + 새 고객 등록)로 할지 `openCustomerForm` 인자를 바꿔 미리 채울지 비교(그 전에 주소록 경로가 R-21.1 형식 · 중복 검사를 거치는지, 행 status 처리로 뜻하지 않은 새 고객이 생기는지 확인). 창이 `schema`(= `g9-crm-proposals/1`) · `proposal_id`(32 hex) · `pkind` 허용 목록 · `expires_at` 을 검사. 결과 `meta.crmApplied[{proposal_id, result, at, reason}]` · 이력. CRM 제안 범위(Q133 — CRM → ERP 제안 길을 열지 · 범위: 가) 연락처 갱신 + 새 바이어 · 나) 가) + 거래 ↔ 계약 연결 · P/I 요청 · 다) 열지 않음)가 '열지 않음'이면 넣지 않음 |
| ⑤ | 판매자 정보에 SWIFT 칸(D-7.1) |
| ⑥ | 일 마감 4단계 안 업로드 옵션의 '축소 공유 파일' 체크(별도 폴더 · CRM 허용 칸만 — C′ 의 칸 이름) |
| ⑦ | (소유자 결정 필요 — HANDOVER §3 "Drive 업로드: 정식 계약서(FINAL)만" 을 바꾸는 일: 잠긴 P/I 도 올릴지(CRM Q123). 정해지면 PRD §0 결정 줄 → R-13.7 먼저) P/I 도 Drive 에 |
| ⑧ | (선택) 계약서 업로드 뒤 마감 사본 다시 쓰기(R-15.2a ③ 순서) |

- **MQ 코드는 v133 에 넣지 않습니다**(브라우저는 AMQP 를 못 쓰고 MQ VM 은 외부에 열려 있지 않음).
- 순서: `python3 legacy/tools/check_syntax.py …_133.html` → `bash legacy/tools/serve.sh 133` → 관련 pw + 새 pw(`run-regression.sh` 의 ALL 에 넣음) → `bash legacy/tests/run-regression.sh`(알려진 실패 pw15 4건 외 통과) → **v133 ↔ v132 왕복 시험**(v133 이 저장한 원장을 v132 에서 다시 열 수 있어야 — R-23.2 잠금) → 00-개요 §6 · `docs/CHANGELOG.md` · README · RUNBOOK 부록.
- 교체는 JSON 백업 → 같은 origin(localhost:8080)에서 HTML 만 바꿈(origin 이 바뀌면 SEED 로 시작 — R-23.2).

**C. 계약 문서 — 두 저장소에 같은 글**

- CRM 저장소의 `docs/ERP_SHARED_CONTRACT.md` 와 JSON 스키마는 **아직 없습니다** — CRM 이 단계 1 에서 만들어 보내 주면 같은 글을 이 저장소(예 `docs/integration/ERP_SHARED_CONTRACT.md`)에 그대로 둡니다. 그 전에는 아래 C′ 로 규정집 D-10 초안만 씁니다.
- ERP 쪽 기준은 규정집 D-10(규정집이 단일 진실 원천 — `CLAUDE.md` §1 · §2-1). 변경 순서 = D-10(ERP 규정집) → CRM zod · JSON 스키마 → ERP 계약 시험. 판이 바뀌면 두 곳을 같은 날 고치고, 두 저장소의 계약 시험이 같은 합성 예시로 서로 맞는지 확인합니다. CRM JSON 스키마로 Rust 타입을 만들어 ERP 코드의 기준으로 둘지는 소유자 결정(A.1).
- 공용 키: 바이어 = K id + 지문(createdAt 날짜 · 처음 본 code) · 계약 = `contract_uid`(v133 `ctDoc.uid`, 재고 복귀 보관 계약은 `ctArch.id`, 대체된 P/I 는 `replaced_uids`) · 차량 = vid + VIS(VIN 끝 8) · 거래 = CRM `D-####` · 직원 = Google 계정. 전표 번호 · 계약서 번호는 시스템 사이 키로 쓰지 않음(R-12.9 · R-13.5). 바이어 코드는 v133 ③ 전까지 보조 키(계약 → buyer_id 풀이 — ERP 계약은 바이어를 코드로만 가리킴(`customer` · `ctArch.customer`, D-2.1) · 제안 대상 `target.buyer_code`)이고 주 키는 K id + 지문(코드는 바뀌고 병합됨 — R-21.1).
- 세 계약: `g9-erp/1`(ERP → CRM 값 — 허용 목록) · `g9-erp-events/1`(ERP → CRM 얇은 알림 — id · 종류 · 판 · 순번 · 사건 이름만, 4 KiB) · `g9-crm-proposals/1`(CRM → ERP 제안 — 판매 칸 · 금액 · 전표 · 종결 없음).

**C′. D-10 초안 자료(CRM MQ 검토 4.3 · 4.4 · 4.5 · 4.7 에서 옮김 — 예시는 모두 합성)**

- 봉투 `g9-erp-events/1`(4 KiB 이하 · strict — 모르는 칸은 계약 위반): `kind`('g9-erp-events/1') · `type`(아래 종류 = routing key = AMQP `type`) · `id`(32 hex — 다시 보내도 같음 = `message_id`) · `from`('erp' \| 'crm', 종류마다 고정 = `app_id`) · `at`(UTC `Z`) · `epoch`(`^[a-z0-9-]{4,40}$` — DB 설치 id, 새 설치 · 복원 때 바뀜) · `seq`(커밋 순서 키 `<xid8>-<event_id>`) · `aggregate{kind, id}`(buyer = K id `^K[0-9]{4,}$` · contract = `contract_uid` `^[0-9a-z][0-9a-z_-]{7,63}$`(HTML 단계에서 이 꼴이 아닌 키는 CRM 이 정규형으로: `ctArch.id` → `arch-` + SHA-256 앞 24 hex, v133 전 지문(대표 vid + `ctDoc.createdAt`) → `fp-` + SHA-256 앞 24 hex) · vehicle = vid `^C[0-9]{4,}$`(VIS 는 봉투에 싣지 않음) · seller `'g9'` · calendar `YYYY` · day `YYYY-MM-DD` · proposal 32 hex · feed `'erp'`) · `sync_rev`(정수 0 ~ 2^53−1, 내려가지 않음, 0 은 feed.mark 만 — 계약 차수 `rev` 와 다른 칸) · `change`(종류별 열거값) · `cause`(사건 이름 토큰 ≤ 8) · `refs`(id 만 — `merged_into` · `replaced_by` · `buyer_id` · `contract_uid`).
- 종류(type — change): `customer.changed`(registered \| edited \| renamed \| merged \| deleted) · `contract.changed`(issued \| revised \| converted \| payment \| renumbered \| replaced \| closed \| reopened \| vehicle — 자식(계약 차량 · 입금 전표 · 출고 · 면장 · 말소)이 바뀌어도 계약 sync_rev 를 올리고 이 알림) · `vehicle.changed`(outbound \| dereg \| license \| status) · `seller.changed`(edited) · `calendar.changed`(edited) · `day.closed`(closed \| undone) · `proposal.decided`(applied \| partial \| rejected \| expired) · `feed.mark`(mark — 중계 시작 때 · 10분마다). (나중 · 선택) `deal.changed`(CRM → ERP).
- 끌어오는 본문 `g9-erp/1`(VPC 안 HTTPS · 모든 GET 에 `basis=closing|live` · 칸 추가 허용, 삭제 · 의미 변경은 새 판): 머리 `source{kind, app_build, closing_date, exported_at}` · epoch · sync_rev · basis · as_of. 바이어: code · iso · name · phone · email · messenger · aliases · legacy · fp(created_on · first_code). 계약: contract_uid · contract_no · prev_nos · replaced_uids · rep_vid · vehicles[vid · vis · model · year · 금액 · received · last_paid_date · paid_date · in/out_date · shipped · 말소일] · buyer_id · doc · 날짜 · currency · payment_days · status · close{kind final \| terminated \| restocked · date · reason} · file_hint(name · mf — 힌트로만). 판매자: name · bank · account · beneficiary · swift \| null. 달력: tz · holidays[].
- 제안 `g9-crm-proposals/1`: `{schema, proposal_id(32 hex), pkind, target{buyer_id?|buyer_code?|contract_uid?|deal_id?}, values(PENDING_CONTACTS 행 모양), basis{how}, approver(직원 Google 계정 — ERP 는 불투명 id 로 바꿔 저장), expires_at(기본 14일)}` — 판매 칸(R-01.3) · 금액 · 전표 · 종결 칸은 없고 strict 로 거절.
- 절대 넘지 않는 것: MQ(큐 · DLQ)에는 바이어 코드 · 옛 코드 · 이름 · 전화 · 이메일 · 메신저 · 계약서 번호 · 금액 · 계좌(끝 4자리 포함) · VIS · VIN · 차량번호 · 파일 이름 · 직원 계정 · 자유 글이 없음 / ERP → CRM 본문에는 원가 · 이익 · FOB · 손익 · 전표 금액 · 계정 · 전표 번호 · 거래처 · 차량번호 · 매입 담당 · 메모 · VIN 전체 · 판매자 주소 · 사업자번호 · 대표 · 도장 · 로고 · history · closing sum · pl · ctArch 의 vins · html · doc · 금액 · 계약서 HTML · 파일이 없음(판매자 계좌 전체는 CRM DB 에만) / CRM → ERP 제안에는 메시지 본문 · 첨부 · 동의 · 메모 · 담당자 · 메신저 id 가 없음 / 어느 쪽에서 온 것도 상대 원장을 직접 바꾸지 않음(수신함 → 운영자 체크).
- 지금 CRM 거울의 칸 이름(D.6 투영 뷰 · B ⑥ 축소 공유 파일의 허용 칸): `crm_erp_buyers`(code · iso · name · phone · messenger · email · phones · aliases · legacy) · `crm_erp_contracts`(erp_vid · buyer_code · contract_no · contract_date · model · year · vin_tail(VIN 끝 6자 이하) · amount_krw · amount_usd · received_krw · last_paid_date · status · close_kind · paid_date · in_date · out_date · shipped · doc · currency) · `crm_erp_seller`(name · bank · account · beneficiary · swift) + 위 본문에서 더한 칸.

**D. 클라우드 ERP 설계 정비(`docs/design` · `ARCHITECTURE.md`) — 전환을 시작할 때**

1. 11장 §5 사건 표: CustomerRegistered · CustomerUpdated · CustomerCodeRenamed · CustomerMerged · CustomerDeleted · ContractPaymentRecorded(지금 §1.3 에만 있음) · ContractClosed(final \| terminated \| restocked) · ContractCloseUndone · ContractRenumbered · ContractReplaced · LicenseRecorded(또는 공정 단계 `license` 의 StageCompleted 를 이 이름으로 옮긴다고 적음) · SellerUpdated · HolidaysUpdated 를 더하고, ClosingModRecorded · `set_mod_reason` 을 익일 마감 분류(`closing.late`, R-15.4 · R-15.5 — 사유 입력 · 빨강 알림은 v125 에서 삭제)에 맞는 사건으로 바꾸고(HistoryLogged → judge_closing 이 남기는 결과는 잃지 않게), ExportKeySet · `set_export_key` · `cancel_export_key` 를 종결 · 종결 취소로 바꾸기. v124~v132 칸(ctClose · ctArch · termCut · acctPrev 등)을 `schema.sql` · `types.ts` 에.
2. 봉투 하나로: `types.ts` DomainEvent(data · version · 문자열 id)와 `schema.sql` outbox(payload · bigserial · version 없음)를 맞추기.
3. 집합체 id 를 바뀌지 않는 키로: contract → `contract_uid`, customer → customer_id(K id, 표기 K0001/K00001 통일), vehicle → 시퀀스 vid(다시 쓰지 않음).
4. 판 · epoch: customer · contract · setting · calendar 에 `sync_rev`(bigint, 같은 트랜잭션 +1, 내려가지 않음 — 봉투 칸도 `sync_rev`). 기존 `contract.rev`(차수 — R-13.4 `revRuleCalc` · `revLogRenumber` 로 내려갈 수 있음)는 그 뜻 그대로 두고 동기화 판으로 쓰지 않음. contract_vehicle · 입금 전표 · 출고 · 면장 · 말소가 바뀌면 그 계약의 sync_rev 도 올림. DB 설치 id(epoch) — 새로 설치 · 복원하면 바뀜.
5. outbox: `delivered_at` 하나 대신 소비자별 커서 표 `ledger.outbox_cursor(consumer, last_xid, last_event_id)`(커서는 (xid8, event_id) 쌍 — D.7) · 시도 수 · 다음 시도 시각(1시간 상한 지수 대기) · 마지막 오류 · 30일 보존(WAL 30일과 같게).
6. CRM 투영 뷰(허용 목록 하나 — CRM 의 `crm_erp_buyers` · `crm_erp_contracts` · `crm_erp_seller` 칸 이름, C′ 끝 목록)와 그 **마감본**(일 마감 실행 때 남김). 원가 · 이익 · FOB · 전표 · 거래처 · 차량번호 · VIN 전체 · 메모 · 판매자 주소 · 사업자번호 · 대표 · 도장 · 로고 칸은 뷰에 없음.
7. 읽기 API(`ledger-api`): `GET /erp/v1/{buyers,contracts,vehicles}/{id}` · `/seller` · `/calendar` · `/snapshot?basis=closing|live`(줄 단위 흘림 · high_water · 개수 · digest) · `/changes?after=`(커서는 커밋 순서 키 (xid8, event_id) — outbox 에 xid8 칸, `xid8 < pg_snapshot_xmin(pg_current_snapshot())` 인 줄만 `ORDER BY xid8, event_id` 로, `after` 는 그 쌍. event_id 하나를 커서로 두면 먼저 시작해 나중 번호를 받은 트랜잭션 때문에 건너뜀이 생김 — 동시 커밋 시험 필수. 보존 밖 · epoch 다름 · 커서가 앞섬이면 410). 인증은 CRM VM 서비스 계정의 Google 서명 ID 토큰(aud · iss · exp · email 검사), 공유 비밀 없음.
8. 제안 수신함: 표 하나(proposal_id PK) · DB 역할은 INSERT 만(이름은 AAA 의 `g9_crm` 과 다르게) · 관리자 · 사무 승인 화면 · 결과는 outbox 로. 11장 §4.3 MCP 쓰기 도구에는 고객 등록 · 연락처 갱신이 없음 — 더함.
9. (나중, MQ 를 붙일 때) worker 컨테이너 안 얇은 중계: Rust AMQP 클라이언트(예 lapin — 미정)로 confirm · mandatory · persistent · MQ 자체 CA 하나만 믿고 서버 이름 확인(SNI), 나가는 연결은 5671 하나, `feed.mark` 10분. 실제 브로커 시험은 CRM 키트의 `setup_mq_vm.sh` 시험 모드 사본으로(사본에 CRM 키트 판을 적기). MQ 비밀번호는 ERP 비밀 방식(`.env`(VM) + sops 암호화 `.env.enc` — ARCHITECTURE §4)을 따름 — 그 밖의 Docker secret 으로 두려면 ERP 설계 변경으로 PRD §0 결정 줄에 먼저(A.1).
10. 스테이징 Compose 에는 MQ 접속 정보 · CRM 토큰 audience 를 주지 않음. ARCHITECTURE §1 · §4 · §5 에 CRM 거울(Drive 읽기 전용 서비스 계정 · `crm_erp_*`)과 이 계약을 적기(지금은 언급 없음).
11. 벡터(CRM Q143 — 벡터 · 추천을 ERP 코드북 v1.0.0 대신 AAA v6 공간으로 바꿀지): 코드북 v1.0.0(384차원) · 외부 임베딩 API 대안을 AAA v6 공간으로 바꿀지는 소유자 결정 — 바꾸면 결정 #5 · HANDOVER §3 을 바꾸는 일이라 PRD §0 결정 줄 먼저(A.1). 경매 데이터는 외부 서드파티 API 로 보내지 않음.

**E. 하지 말 것**

- 앱 HTML(`legacy/app/재고관리대장_G9_NNN.html`)을 직접 고치지 않음 — `patches/patchNNN.py` 로만.
- 내장 `SEED` · `PENDING_IMPORTS` · `PENDING_CONTACTS` 는 데이터 — 패치가 건드리지 않음. [CRM 제안] 창은 상수를 고치지 않고 붙여넣기 · 파일 입력으로.
- 실데이터(바이어 · 차량 · 금액 · 계좌 · 연락처 · Drive id)를 저장소 · 시험 · 문서 · 커밋 메시지에 넣지 않음. 시험 픽스처는 합성, SEED 와 VIN 이 겹치지 않게. `SELLER_DEF` · `DRIVE_DEF2.owner` 에도 실데이터가 있음 — 합성 사본에서 모두 바꿈. 설계 11장 §2 예시의 실제 값은 익명화.
- 비밀 · `.env` 커밋 금지(`.env.enc` 만) · MQ 비밀번호를 HTML 앱 · 브라우저 · `state.settings` 에 두지 않음.
- 운영자가 정한 방식은 그대로: 일 마감 4단계 · 종결은 계약서 관리의 「종결」로만 · 말소 취소 불가 · 원가는 FOB 만 · P/I 는 계약서가 아님 · Drive 에는 FINAL 만(B ⑦ 을 소유자가 정한 경우 제외) · HTML 안 원장 저장 기능 삭제 · 파기 손익 규칙(v131 · v132).
- CRM 이 ERP 판매 칸(status · contractDate · salesKrw · salesUsd · askPrice · askCur · received · paidDate · country · customer)을 바꾸는 길을 만들지 않음 — 제안은 늘 운영자 체크로.
- v133 에 MQ · 네트워크 호출을 넣지 않음.

**F. 끝나면 CRM 쪽에 알려 줄 것**: v133 빌드 날짜 · `app_build` 값 · `ctDoc.uid` 형식 · `meta.crmApplied` 모양 · D-10 판 · (클라우드 때) 읽기 API 주소 형식 · audience 이름 · epoch 형식.

---

## 8. 결정할 것

| # | 질문 | 선택지 | 기본값 | 까닭 |
| --- | --- | --- | --- | --- |
| Q144 | 확인해 주실 것(사실) | ① MQ VM `sudo g9mq status` 의 [키트] 판 · [vhost] 가 `/vector` · `/crm` · `/studio` 셋인지 · [인증서] 만료일 · [큐] 대기 · DLQ 건수 ② 운영 RabbitMQ 판(`sudo rabbitmq-diagnostics -q server_version`) — Q119 에 답할 때 함께 ③ 수집기 탐색 worker(`g9-aaa-search`)가 운영에서 도는지 ④ (Q142 의 사실 확인 — 가) · 다) 를 고를 때) 클라우드 ERP 를 둘 계정이 g9auto 프로젝트를 가진 계정과 같은지 · 다르면 어느 클라우드인지 — 판 · 날짜 · 개수만, 주소 · 비밀번호 · 큐 내용은 보내지 않음 | 답 전에는 `/erp` 키트를 만들지 않음 | 시험은 3.12.1 로만 했고 운영 판(3.10 계열?)의 reject-publish · topic 권한 동작은 미확인 · 감시가 없어 대기 · DLQ · 만료일은 직접 봐야 앎 · ④ 가 MQ 가능 여부를 정함 |
| Q145 | HTML 단계(v132 · v133)의 운반 | 가) MQ 안 씀 — 계약 모양 · CRM 받는 코어만 지금(H0) · 나) CRM VM 이 마감 파일을 읽어 `/erp` 에 대신 발행(H1) · 다) 운영자 PC 상주 중계(H2) · 라) 브라우저가 Web-STOMP/MQTT 로 직접(H3) | 가) | 브라우저 탭과 사람뿐인 끝에서 MQ 는 얻는 것이 없음 · 나) 는 받을 쪽이 CRM 자신 · 다) 는 2~3주 · PC 에 비밀번호 · 라) 는 '공개 IP 없는 MQ' 를 뒤집음(3.2) |
| Q146 | 클라우드 ERP 뒤 운반 모양 | 가) B 뼈대 + A 장치(4장 — 얇은 알림 · 끌어오기 · 제안 수신함 + epoch · 판 규칙 · 맞춤 검사 · 층 분리 · ID 토큰) · 나) A 상태를 싣는 사건 · 다) B 그대로 | 가) | 두 심사 모두 B 를 뼈대로, A 의 장치를 접붙이라고 함 · 브로커에 이름 · 금액이 남지 않고 기준 기록이 ERP 에 있음 |
| Q147 | `/erp` 를 언제 붙일까 | 가) 클라우드 ERP 첫 판부터 `/erp` 알림 + 끌어오기 · 나) 첫 판은 HTTPS 폴링(`GET /changes` 1~5분)만, 두 번째 소비자 · 1분 안 반영이 필요해지면 `/erp` · 다) MQ 안 씀 | 나) | 계약 · 받는 코드는 어느 쪽이든 같음 · 운영할 통로를 하나로 시작 · 하루 수십 건(추정)이면 폴링도 거의 같은 결과 · 소유자 원문('추후 MQ')보다 MQ 를 늦추는 권장 — 기본값대로면(Q157 '다른 소비자 없음') `/erp` 는 붙지 않음. 가) 를 고르면 단계 8 을 단계 5 · 6 과 함께(CRM 3~5일 · ERP 3~4일 더) |
| Q148 | 계약 이름 | 가) 병합 검토의 세 이름(`g9-erp-events/1` = 알림 봉투 · `g9-erp/1` = 끌어오는 본문 · `g9-crm-proposals/1` = 제안) · 나) kind 하나 `g9-erp/1`(설계 A) | 가) | 이미 문서로 정한 이름의 뜻을 바꾸지 않음 · 사본이 갈라지지 않게 |
| Q149 | `/erp` 에 싣는 값(AC-14 를 `/erp` 까지 — 새 AC-68) | 가) id · 종류 · 판 · 순번 · 사건 이름만(4 KiB strict) · 나) 상태 전체(연락처 · 계좌 전체만 뺌) · 다) 나) + 제안의 연락처 | 가) | 브로커 디스크 · DLQ(7일)도 데이터 저장소(R3) · 바이어 코드에 영문 이름이 들어 있음 · MQ VM 에 감시 · 백업 · 디스크 스냅숏이 없음 |
| Q150 | 클라우드 ERP 뒤 제안 통로(Q134 의 클라우드 몫) · 승인자 표기 | 가) ERP 제안 수신함 HTTPS POST(INSERT 전용) + 결과는 `proposal.decided` 알림 · 나) `/erp` 메시지에 제안 본문. 승인자: 본문의 approver 는 ERP 에서 불투명 id 로 바꿔 저장 · 결과 알림 · 로그에는 직원 역할만 | 가) | 이름 · 전화가 브로커에 7일 남지 않음 · 병합 검토 §4.3(요청 수신함은 INSERT 만)과 같음 · HTML 단계는 Q134 기본값(복사 · 붙여넣기) 그대로 |
| Q151 | 읽기 API · 제안 POST 의 인증 · TLS | 가) CRM VM 서비스 계정 ID 토큰(audience 예 `g9-erp-crm`) + VPC 안 HTTPS(ERP 내부 CA — CA 는 접속 정보 한 줄로) · 나) ID 토큰 + VPC 안 평문 http(X5 · Q60 처럼) · 다) 고정 서비스 토큰 | 가) | 공유 비밀 없음(X5 선례) · 이 길로 판매자 계좌 전체 · 바이어 연락처가 지나감 · `default-allow-internal` 이 있는 VPC 에서 ERP 차단 규칙과 함께 둘 겹 |
| Q152 | 클라우드 뒤 신선도(Q136 이어) | 가) T03~T09 · 관문은 `basis=closing` 만, 지금 값은 실시간 층(화면 · 단계 제안) — T04 는 판매자 실시간 sync_rev 가 마감본보다 앞서거나 끌어오지 못한 알림이 있으면 막음 · 나) 커밋된 지금 값도 관문에 | 가) · 2주 병행 뒤 다시 | Q136 의 근거(반쯤 쓰인 파일)는 클라우드에서 사라지지만, 마감 전 값으로 돈 문구가 나가는 위험은 남음 · 계좌는 틀리면 돈이 잘못 감 |
| Q153 | 보관 · 재생 기간 | ERP 변경 목록 30일 · 커서가 오래되면 410 → 전체 스냅숏 · `crm.erp` TTL 없음 · 10000건 넘으면 reject-publish · DLQ 7일 · 1000건 · CRM 받은 기록 30일 · gone 30일 뒤 정리 · 제안 만료 14일 | 그대로 | WAL 30일 · `studio-dlq` 와 같은 값 · 큐가 차도 조용히 버리지 않고 ERP outbox 가 보관 |
| Q154 | ERP 가 CRM 거래 피드(`erp-feed/0.1`)를 받을지 | 가) 열지 않음(Q79 ③ 뒤) · 나) `deal.changed` 알림 + CRM 내부 읽기 엔드포인트(CRM 에 VPC 로 열린 HTTP 가 새로 생김 — 지금 관리 화면은 루프백뿐) · 다) `erp-feed` 항목을 그대로 `/erp` 에(customer_id 뿐 · 금액 있음) | 가) | 지금 읽는 쪽이 없음 · 공격면을 늘리지 않음 |
| Q155 | ERP 쪽 결정의 순서 · 원칙 해석 | 가) ERP PRD §0 에 결정 줄(Q142 결과 — 가) 이고 g9auto 계정이 결정 #1 의 개인 계정과 다르면(Q144 ④) 결정 #1 수정 · 직원 접속을 공개 443 없는 길 · IAP SSH 로 하면 ARCHITECTURE §5 · PRD §5 수정 · Q143 가) 면 결정 #5 · HANDOVER §3 수정 · (v133 ⑦ 을 하면) HANDOVER §3 'Drive 에는 FINAL 만' 수정 · 결정 #3 'MCP 로만'은 낙찰북에만 · 서비스 토큰에 제안 INSERT 스코프 · CRM JSON 스키마를 ERP 코드의 기준으로 둘지(정하기 전에는 규정집 D-10) · MQ 비밀번호를 `.env.enc` 밖 Docker secret 으로 둘지)과 규정집 D-10 · D-8.7 · R-21.4 초안을 코드 · MQ 키트보다 먼저 · 나) 'MCP 로만'을 CRM 연동에도 — 같은 계약을 MCP(Streamable HTTP) 위로만, MQ 안 씀 | 가) | ERP 규칙: 결정이 바뀌면 PRD §0 먼저(`ARCHITECTURE.md` 머리) · 규칙은 규정집 먼저(`CLAUDE.md` §2-1) · '낙찰북은 MCP 로만'(§2-7)은 낙찰북을 두고 쓴 말 — 소유자 확인 필요 |
| Q156 | `/erp` 와 함께 닫을 MQ 운영 공백 | ① 인증서 만료 30일 전 경고(`g9crm status` · 알림) ② MQ VM 디스크 스냅숏 일정(Q51 의 MQ 몫). 5671 좁히기 · `/vector` DLQ 기한 · 비밀번호 저장은 Q46 · Q49 · Q45 그대로(이 검토는 바꾸지 않음 — 좁히기의 방법은 6.2: 출발 태그 또는 출발 서비스 계정, Q46 기본값은 서비스 계정) | ① · ② 는 `/erp` 키트에 | ERP 사건이 지나가면 MQ VM 이 업무 길이 됨 · 인증서가 만료되면 알림이 조용히 멈춤 · 태그 규칙을 더하는 것만으로는 좁혀지지 않음 |
| Q157 | ERP 자료의 다른 소비자 | STUDIO 웹 재고 피드 · AAA 매입 표시 등이 ERP 자료를 받을 계획이 있는지 | 없음 → 바인딩은 `crm.erp` 하나. 있으면 topic 으로 큐만 더하고 원가 · 희망 판매가 범위는 Q143 과 함께 | 두 번째 소비자가 Q147 의 '`/erp` 를 붙일 때'를 정함 · CRM · ERP 문서에서 그런 계획은 못 찾음(옛 AAA crm-agent PRD 의 '재고관리대장 차량 → 상품' 구상만) |

## 9. 확인하지 못한 것

- 운영 MQ VM(`g9-mq`)에 실제로 깔린 RabbitMQ · Erlang 판 — 스크립트 주석은 Debian 12 의 3.10 계열, 시험은 3.12.1 로만(Q144 ②). Web-STOMP · Web-MQTT 동작도 확인하지 않음(쓰지 않으므로).
- 운영 MQ VM 에 키트 0.11.0+ 가 설치돼 `/studio` · studio 계정이 실제로 있는지, aaa · studio 한 줄을 실제로 실행했는지, AAA 탐색 worker 가 운영에서 도는지(README §12 는 아직 '없음').
- 운영 브로커의 큐 대기 건수 · DLQ 내용 · 10GB 디스크 사용량 · 인증서 만료일 — 감시가 없어 `g9mq status` 를 직접 봐야 앎. 만료 전 다시 실행하는 절차 · 알림도 정해져 있지 않음.
- MQ VM 디스크 스냅숏 · 백업 정책이 없음 — 브로커가 durable 메시지 저장소인데도.
- 클라우드 ERP 를 둘 곳(Q142) · 착수 시점 · Rust 유지(Q141) · 클라우드 제공사 · 계정 — ERP 결정 #1 의 '개인 계정'이 g9auto 를 가진 계정과 같은지(Q144 ④). VPC 피어링(자동 모드 default VPC 끼리 범위 겹침) · 공유 VPC(조직 필요)의 제약은 일반 GCP 지식이고 이 저장소에서 확인한 것 아님.
- ERP VM 의 MQ 쪽 준비 — ERP 계획에는 MQ 사설 CA · 나가는 5671 · MQ 자격 증명 배포가 없음(들어오는 443 · Caddy 자동 TLS · SSH 22 허용 IP · `.env` + sops/age · Drive 서비스 계정 JSON 읽기 전용 마운트는 ERP `ARCHITECTURE.md` §4 · §5 에 있음).
- Rust AMQP 클라이언트(예 lapin)의 사설 CA · SNI · publisher confirm · mandatory 되돌림 — 이 저장소들에서 시험된 적 없음(확인된 것은 amqplib · pika).
- classic 큐에서 `overflow reject-publish` 가 발행 확인 nack 으로 돌아오는 동작 — 이 저장소에서 시험한 적 없음(5.2 에 넣음).
- `/changes` 의 커밋 가시성 워터마크(xid8 · `pg_snapshot_xmin`)는 설계 제안 — ERP 쪽에서 시험 필요. CRM `erp-feed` 의 SHARE 잠금 방식은 CRM 규모에서만 검증.
- 원장 JSON 크기(병합 검토 Q129 ④) — 스냅숏 · 맞춤 전송량 추정에 필요.
- R-14 기한 이벤트(payDue · recvAged · contractValid)는 저장하지 않는 파생값 — 독촉 제안을 쓰려면 `payment_days` 와 날짜를 본문에 싣는 것으로 충분한지(지금은 그렇게 둠), 매일 계산 결과를 따로 낼지.
- B/L 번호 · 선박명 · 항차 · 선박 ETD/ETA · 컨테이너 번호의 주인 — ERP 설계 · 규정집에 칸이 없음(약관의 vessel · vanning, 배차 eta_date, 면장 단계, 해상운임 참고값뿐). T08 은 손입력 그대로.
- R-21.1 에서 코드만 바꿀 때 옛 코드가 aliases 에 남는지 — `customer.changed`(renamed)에 옛 코드를 실을 필요는 없지만(본문에서 prev_codes) 규정집 확인이 필요.
- v132 의 K id · vid 재사용(최대값+1)이 실제로 일어나는지 · 같은 날 지우고 다시 등록한 고객을 지문(createdAt 날짜뿐)이 가려내지 못하는 경우.
- AAA 의 `auction.round.*` 발행이 aaa-prod 밖 다른 브랜치에 있는지, `auc.outbox_event` 를 쓸 계획(SQL 함수 · 스크립트 포함)이 있는지 — `collector/src` · `encoder/g9_encoder` 에서만 확인.
- `/crm` vhost 의 `crm.inquiry` · `crm.dispatch` 교환기와 `crm_outbox` relay 를 만들 계획 — 그대로 두면 outbox 줄이 계속 쌓임(이 검토 범위 밖).
- 실제 VM 상태(g9-crm 에 설치된 키트 판 · ERP Drive 불러오기가 켜져 있는지) — 이 세션은 VM 에 닿지 못함(병합 검토 Q129 ⑧).
- 크기 · 일수는 모두 문서를 바탕으로 한 추정이며 측정값이 아님.

## 출처

- CRM(읽기 전용): `cloud/setup_mq_vm.sh`(1-30 · 70-76 · 78-110 · 112-144 · 147-166 · 170-224행) · `cloud/rabbitmq/definitions.json` · `cloud/g9mq`(1-62행 — status · cred export · rotate · check_user) · `cloud/g9crm`(202-272 · 1291-1313행) · `cloud/bootstrap.sh`(49-54 · 172-177 · 246-319 · 459-472행) · `cloud/README.md`(1장 455-500행 · 2장 · 15장 · 21장 1586-1588행 · §12 1158-1179행 · 1203행 · 22장 머리) · `packages/agent/src/mq/{client.ts(29-45 · 106-122 · 196-203 · 310-365 · 379-528 · 575-641), settings.ts(30-90)}` · `packages/agent/src/studio/{contract.ts(1-71 · 181-199 · 298-383), client.ts(1-24 · 156-191 · 245-307 · 375-428), flow.ts(104-127 · 233-253), settings.ts(53-85)}` · `packages/agent/src/storage/{migrations.ts(98-112 · 443-493 · 601-661 · 741-771 · 796-811), web-drafts.ts(36-77 · 108-124 · 277-343), repository.ts(358-389)}` · `packages/agent/src/erp/{sync.ts, ledger.ts, drive.ts}` · `packages/contracts/src/{messages.ts(17-44 · 235-333 · 579-601), erp.ts(1-141), export-schemas.ts}` · `packages/agent/test/{mq-live.test.ts, helpers/fake-amqp.ts, mq.test.ts}` · `docs/AAA_MQ_WORKER.md`(§2.1 · §3 · §4 · §6) · `docs/AAA_X5_HTTP.md` §3 · `docs/ERP_INTERFACE.md`(§1 · §5 · §7 · §8) · `docs/CRM_ERP_MERGE_REVIEW.md` 1.0(§1~§6 — 특히 §4.1 188-192행 · §4.3 210-217행 · §5.3 · Q128~Q143) · `PRD.md` v1.34(§3 R3 287-364행 · D5 · D16 · D18 1460-1491행 · D25 · D27 · R11 · R15 2204-2216행 · §12 Q45~Q51 · Q60 · Q73 · Q79 · Q118 · Q119 · Q128~Q143 · §13 AC-14 · AC-62 · AC-67 · X1~X7 표).
- ERP(읽기 전용 — 앱 HTML 은 식별자 개수만 `grep -o`): `/home/user/automotive-erp/CLAUDE.md` §1 · §2 · `docs/PRD.md`(§0 #1~#11 · §3 · §5 · §7) · `docs/ARCHITECTURE.md`(머리 3행 · §1~§6) · `docs/HANDOVER.md`(§1 · §3 · §4) · `docs/RUNBOOK.md` §1 · §2 · `docs/review/TS-Rust-클라우드-웹앱-전환-검토.md`(§2-1 · §2-2 · §7) · `docs/design/10-경영관리원장.md`(§1 · §2.1 · §6) · `11-객체인스턴스·인터페이스.md`(§1.1~§1.5 · §4.2 · §4.3 · §5 235-248행) · `12-벡터코드북적용.md` · `schema.sql`(66-76 · 250-262 · 292-319행) · `types.ts`(DomainEvent · ContractTerms) · `docs/spec/02-업무규칙.md`(R-01.3 · R-05 · R-06 · R-12.8 · R-12.9 · R-13 · R-14 · R-15 · R-21.1~R-21.3 · R-22 · R-23) · `docs/spec/03-데이터.md`(D-2.4 · D-3 · D-7 · D-8 · D-9 머리) · `legacy/app/재고관리대장_G9_132.html`(식별자 개수만 — WebSocket · EventSource · BroadcastChannel · postMessage · setInterval · `new Worker` · `fetch(` · XMLHttpRequest · showDirectoryPicker · queryPermission · requestPermission). git: 커밋 `ac52b77` 하나.
- AAA: `aaa-prod`(v7.12.6 `d7f89f4`) `encoder/g9_encoder/mq_worker.py`(1-16 · 52-59행) · `collector/src/crm/{studio_data.ts(13-40), mq_cred.ts(7-15)}` · `cloud/g9` · `encoder/tests/mq/cloud/setup_mq_vm.sh`(옛 사본) · `/home/user/auto_auction_analysis/db/migrations/V001__base_schema.sql`(266-272행) · `docs/ARCHITECTURE.md` 33행 · `CLAUDE.md` §4.
- STUDIO: `/home/user/catalogue-studio-work/web/studio/cloud/bootstrap_studio.sh`(4-24 · 140-156행).
- 심사: 두 설계(A 상태를 싣는 사건 · B 얇은 알림 + 끌어오기)와 두 심사(점수 · 접목할 것 · 고칠 점)는 이 검토 작업 안에서 만든 것 — 4.8 에 요약.
