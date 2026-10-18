# CRM · ERP 병합 검토 — 재고관리대장(ERP 대용 로컬 HTML) 연동

| 항목 | 내용 |
| --- | --- |
| 문서 | CRM_ERP_MERGE_REVIEW 1.0 (2026-10-18) — PRD §3 R13 · D25 · D28 의 다음, 확인 사항 Q128~Q143 |
| 요청(원문 그대로) | "재고관리 대장(ERP 대용 local HTML) 연동>CRM-ERP 병합 검토" |
| 기준 | CRM 저장소 키트 0.12.2(PRD v1.33 — g9-crm VM 에 설치된 판은 미확인, Q129 ⑧) · AUTOMOTIVE-ERP 저장소(커밋 1개 `ac52b77`, 2026-10-05) — 재고관리대장 G9 **v132**(2026-09-24 빌드. 사용자가 올린 HTML 은 저장소의 `legacy/app/재고관리대장_G9_132.html` 과 같은 파일, sha256 `6b84889f…`) · AAA `CLAUDE.md` — 로컬 checkout v7.11.20 · 운영 브랜치 v7.12.6(§4 는 같음 — `FILE_PHOTO_DM_REVIEW.md` 머리 '기준' 행) |
| 근거 문서 | ERP: `CLAUDE.md` · 규정집 `docs/spec`(00-개요 · 01-화면UI · 02-업무규칙 · 03-데이터) · 전환 설계 `docs/design`(10 · 11 · 12장 · `schema.sql` · `types.ts`) · `docs/review/TS-Rust-클라우드-웹앱-전환-검토.md` · `docs/{PRD,ARCHITECTURE,HANDOVER,RUNBOOK,CHANGELOG}.md` · `legacy/tools/patches` · `legacy/tests`. CRM: PRD v1.33 · `packages/agent/src/erp/*` · `buyers/link.ts` · `storage/migrations.ts` · `cloud/README.md` 19장 · `docs/{ERP_INTERFACE,BUYER_LINK_REVIEW,FILE_PHOTO_DM_REVIEW,VM_COMMANDS}.md` |
| 등급 | 내부 매입 검토용 — 외부 공유 금지 |
| 데이터 | ERP HTML · 원장은 열지 않음 — 함수 이름 · 저장 키 · JSON 최상위 키 · 버전 문자열만 `grep -o` 로 봄. 실제 바이어 · 차량 · 금액 · 계좌 · 연락처 · Drive id 는 이 문서에 없음. 예시는 모두 합성(`K00042` · `C0123` · `JP.SAMPLE`) |
| 상태 | 검토만 — 만든 것 없음. 세 안(A 다리 · B 클라우드 ERP 로 합치기 · C 공유 계약)을 두 심사가 채점(C 8 · 8, A 6.5 · 7, B 3.5 · 4.5). 키트 번호는 결정 뒤(0.13.0 계약서 발송 · 0.14.0 사진 앨범은 그대로) |

---

## 0. 요약

| 질문 | 검토 결과 | 권장 |
| --- | --- | --- |
| 합칠까? | 지금은 **합치지 않는 것이 맞음**. ERP 는 운영자 PC 브라우저 안의 단일 HTML(서버 없음 · 네트워크 호출 없음 · 고객 · 계약을 받는 통로 없음)이고, 클라우드 전환은 결정(2026-09-22)만 있고 코드는 0. 합치기(안 B)는 1인 약 7개월 · 회계 원장을 웹훅 받는 VM 에 둠 · 기존 결정 10건 넘게 뒤집음 | **안 C(공유 계약)를 안 A(다리)의 크기로 시작**: 두 시스템을 따로 두고 공용 ID 규칙과 버전 붙은 데이터 계약을 정함. 1차는 CRM 만 고치고, ERP 는 v133 패치 1개(①~⑥, 약 7~11일 — ①~③ 만이면 작음) |
| 지금 연동 | CRM 이 Drive 의 **일 마감 원장**(`재고관리대장_원장_마감_YYYYMMDD.json`)을 30분마다 **읽기만**(drive.readonly). 바이어 · 계약 · 판매자 계좌만 남기고 나머지는 메모리에서 버림. CRM → ERP 길은 없음 | 읽는 길은 그대로(Q88). 지금 연결의 틈(1.3)을 CRM 쪽에서 먼저 메움 |
| 겹치는 것 | 바이어 마스터 · 연락처(ERP 주소록 업데이트 ↔ CRM Telegram 맞춤) · 계약 목록 · 대차 · 계약서 PDF · 판매자 계좌 · 기한 이벤트(R-14) ↔ 거래 단계 제안 · 재고 추천 · 'CRM' 이라는 이름(세 곳) | 칸마다 주인은 하나, 반대쪽은 **제안만**(2장). 바이어 · 계약 · 돈 · 차량 = ERP, 대화 · 동의 · 거래 1~6단계 · 발송 = CRM |
| 바뀌는 키 | 바이어 코드는 바뀌고 병합됨 · 계약서 번호는 다시 매기고 지워짐 · 차량 · 고객 id 는 최대값+1 이라 다시 쓰일 수 있음 | 바이어 = K id + 지문(createdAt 날짜 · 처음 본 code) · 계약 = v133 `ctDoc.uid`(그 전에는 대표 차량 + `ctDoc.createdAt` 지문, 재고 복귀 보관 계약은 `ctArch.id`) · 차량 = C id + VIS |
| 클라우드 ERP 뒤 | 같은 계약을 API · MCP 로 주고받음 — CRM 은 어댑터 하나만 바꿈 | 안 B 의 좋은 원칙(읽기 뷰 · DB 역할 경계 · 키 파일 없는 Drive 인증 · id 시퀀스 · 역그림자 병행)은 그때 씀. DB 는 CRM 과 분리가 기본(Q142) |

순서(4장): **지금** 소유자 확인(Q129) · 결정 · 규정집 초안 → **CRM 거울 보강**(계약서 발송 0.13.0 이 쓰는 VIS · 파일 위치 · 계약 지문은 그 판에, 키 · 신선도는 새 판 — 번호는 결정 뒤) → **ERP v133**(`ctDoc.uid` · 빌드 번호 · id 재사용 막기 · [CRM 제안] 붙여넣기 창(Q133 이 다) 가 아닐 때) · 판매자 SWIFT) → **CRM 제안 묶음**(Q133 결정 뒤에만) → 제안 왕복 2주 → **클라우드 ERP 착수 때** 어댑터 교체, 안 B 다시 검토.

## 1. 지금 두 시스템

### 1.1 무엇을 어디에

| 항목 | ERP — 재고관리대장 G9 v132 | CRM — g9-crm(저장소 키트 0.12.2 · PRD v1.33. VM 에 설치된 판은 미확인) | 근거 |
| --- | --- | --- | --- |
| 형태 | 서버 없는 단일 HTML(약 1.43 MB · vanilla JS · 일반 `<script>` 3개 + JSON 블록 1개 · 고유 `function` 이름 684개 · 모듈 없음 · 전역 `let state`) | TypeScript(Node 22) 서비스 + PostgreSQL 16 · pgvector + RabbitMQ(MQ VM) + Apps Script 화면 | ERP `CLAUDE.md` §1 · HTML 식별자 grep / CRM `cloud/README.md` 436-481 |
| 어디서 | 운영자 PC 의 로컬 서버(`start_ledger.bat`, localhost:8080). 원장은 그 origin 에 묶임 | GCP VM g9-crm(Debian 12 · e2-medium · asia-northeast3 · 외부 IP 없음) | ERP `HANDOVER.md` §1 · §5-2 · `RUNBOOK.md` §1 / CRM `cloud/README.md` |
| 저장 | localStorage `g9-ledger-v1`(변경 즉시) · IndexedDB `g9-ledger-db`/`kv`(원장 미러 `state` + 폴더 핸들) · JSON 자동 저장 파일(1초 뒤) · 클라우드 JSON 폴더의 `재고관리대장_원장.json`(1.5초 뒤, `settings.cloudAuto` 기본 켬) · 일 마감 사본. 여기서 '클라우드'는 PC 의 Drive 동기화 폴더(File System Access API)이고 Drive API 가 아님 | CRM 전용 PostgreSQL 인스턴스 | ERP 03-데이터 D-1.1 · 02-업무규칙 R-23.1~R-23.5 / CRM PRD §3 D5 |
| JSON 모양 | `{app:'g9-ledger', version:2, exportedAt, state}` — state 최상위 키 version · vehicles · vouchers · customers · vendors · history(≤3,000) · dispatch · closing · pl · settings · meta · savedAt. 앱 빌드 번호(v132)는 페이로드에 없음 | — | 03-데이터 D-1.2 · D-8.1 · `jsonAutoPayload` grep |
| 원본인 것 | 차량 · 매입 · 공정 · 전표 · 원가(FOB) · 손익 · 바이어 · 거래처 · 계약서(P/I → 정식 n차 → 종결) · 입금 · 말소 · 출고 · 판매자 정보 | 채널 고객(CWA- · CTG-) · 식별자 · 메시지 · 동의/수신 거부 · 문의 · AAA 검색 · 거래 14단계 · 메모 · 발송 승인 · 정형 문구 · STUDIO 시안 · 회사 Telegram 연락처 맞춤 | ERP 00-개요 §4 / CRM `storage/migrations.ts`(CREATE TABLE 목록) |
| 바깥과 | 앱은 네트워크를 부르지 않음. fetch 6건 · XMLHttpRequest 2건은 모두 경매장 사이트에서 도는 북마클릿(`SCRAPERS`) 문자열 안. CDN 라이브러리 로드뿐이고 postMessage · WebSocket · setInterval 은 없음 → **밖에서 밀어 넣을 통로가 없음** | WhatsApp · Telegram 웹훅(Cloud Run 중계 W2′) · 회사 Telegram 계정 세션(MTProto) · AAA(MQ X2/X3 · X5 HTTP) · Drive 읽기 | HTML 식별자 grep(`fetch(` · `XMLHttpRequest` 위치) / CRM PRD Q53 · D25 |
| 들어오는 길 | 부분 반영 길은 둘 — 낙찰 자료(R-17, D-8.6 행을 미리 보기에서 체크)와 주소록 업데이트(내장 `PENDING_CONTACTS` → `openContactUpdate(data)`: 연락처 갱신 + 새 고객(K id) 등록). 복원 · 클라우드 다운로드는 원장 **전체 교체**. 외부 파일 · 붙여넣기로 고객 · 계약을 넣는 길은 없음 | — | 02-업무규칙 R-23.6 · R-17 · 01-화면UI UI-crm-1 · UI-crm-6 · UI-M-29 · 03-데이터 D-2.14 · HTML 식별자 grep(`openContactUpdate` 안 `nextId('K',…)` · `createdAt:TODAY` · `state.customers.push`) |
| 바꾸는 법 | 규정집 먼저 → `legacy/tools/patch_template.py` 를 `patches/patchNNN.py` 로 복사(직전 → 새 버전, `rep(old,new,n)` 은 정확히 n회) → check_syntax → serve.sh → pw 시험 + 회귀(알려진 실패 pw15 4건) | 키트 tgz → bootstrap · 마이그레이션 | ERP `CLAUDE.md` §2 |
| 전환 계획 | 2026-09-22 결정 6건(클라우드 VM · Rust API 전체 · Drive 서비스 계정 · 서버 PDF · 직원 계정 + 역할 3종 · 오프라인 없음). **코드는 없음**(`apps/*` · `crates/rules` 는 README 만, 0단계 산출물도 없음). 1인 기준 약 4~5개월 | — | 전환 검토 §7 · §6 · `HANDOVER.md` §1 · §4 #6 |

### 1.2 지금의 연결 — ERP → CRM 읽기 전용 거울

| 무엇 | 지금 | 근거 |
| --- | --- | --- |
| 읽는 파일 | 이름이 정확히 `재고관리대장_원장_마감_YYYYMMDD.json` 인 것 중 날짜가 가장 늦은 것(내일(KST)보다 늦은 날짜는 오타로 보고 건너뜀). 같은 폴더의 실시간 사본 `재고관리대장_원장.json` 은 읽지 않음(Q88 — 공유가 폴더 단위라 서비스 계정은 읽을 수 있음) | `erp/drive.ts:34, 216-240` |
| 마감 사본이 생기는 때 | ERP 일 마감(`runDayClose`)에서 'JSON 업로드' 옵션이 켜져 있고, 폴더가 연결돼 있고, 클라우드 JSON 폴더 쓰기 권한이 **이미 허용돼 있을 때만**. 일 마감은 권한을 묻지 않음(`cloudJsonUpload({quiet:true,force:true,copy:…})` → `cloudPerm(false)`) — 권한이 없으면 사본은 만들어지지 않고 결과 표 · 마감 이력(`entry.cloud.json`)에 '실패: …'로만 남음. 실시간 사본과 같은 함수(`jsonAutoPayload`)로 쓰고, 이름의 날짜는 실행일이 아니라 마감일. 순서는 JSON 원장(실시간 + 마감 사본) → 계약서 클라우드 업로드(R-15.2a ③) — 그래서 마감 사본의 `ctDoc.drive` 에는 그 마감에서 올린 계약서(새 차수 파일 · 완료 폴더로 옮긴 final · terminated · 옛 표기 RENAME · DELETE, R-13.9 3 · 4)가 빠짐 | 02-업무규칙 R-15.2a · R-13.9 · 03-데이터 D-2.7b · `patch112.py` 64 · 67 · 70-71 · 184-187행 · `patch130.py` · HTML 식별자 grep(`runDayClose` 5000행 · `opts.cloud` 5002행 → `opts.drive` 5003행 · `markUploaded` 4702행) |
| 주기 | 시작 때 · `ERP_DRIVE_INTERVAL_MIN`(기본 30, 5~1440)분마다 · 화면 [지금 불러오기] · `sudo g9crm erp import`. 같은 Drive id · md5 면 건너뜀 | `erp/sync.ts` 머리 주석 · 167행 |
| 인증 | 키 파일 없음 — VM 메타데이터 토큰 → IAM Credentials → 전용 계정 g9-crm-drive 의 drive.readonly 15분 토큰. 폴더는 그 계정에 '뷰어'로 공유(폴더는 회사 Workspace, GCP 프로젝트는 gmail 계정 소유 — 외부 공유 제한이면 관리자가 허용) | `erp/drive.ts` 1-32 · `cloud/README.md` 19장 |
| 남기는 것 | 바이어(코드 · ISO · 이름 · 전화 · 메신저 · 이메일 · 별칭 · legacy + '+'/'00' 이 붙은 번호만 E.164 `phones`) · 계약(차량 한 대에 한 줄 — 계약서 번호 · 계약일 · 차종 · 연식 · VIN 끝 6 · KRW/USD · 받은 금액 · 최근 입금일 · 진행/완납/종결 · final/terminated · 완납/입고/출고일 · 문서 P/I \| 정식 NN차 · 통화) · 판매자(이름 · 은행 · 계좌 · 예금주 · SWIFT) | `erp/ledger.ts` 84-113, 310-330, 388-404, 496-608 |
| 버리는 것 | 원가 · 이익 · 전표 금액 · 계정 · 방법 · 거래처 · 차량번호 · 매입 담당 · 메모 · 계약서 파일 · VIN 전체 · 판매자의 나머지 설정 · history · pl · closing · dispatch. 원장 파일은 메모리에서만 다룸 | `erp/ledger.ts` 19-25 · PRD Q90 |
| 반영 | 한 트랜잭션에서 통째로 교체 + `crm_erp_imports` 기록 + 바이어 연결 다시 계산. 바이어 목록(`state.customers`)이 없거나 0명이면 늘 거절. 직전 거울(20명 이상)의 절반 미만이면 거절하고 `sudo g9crm erp import --force` 만 통과(화면 [지금 불러오기]는 통과 못 함) | `erp/buyers.ts` 14-25, 180, 285-296 · `erp/ledger.ts` 466, 634 · `erp/sync.ts` 17-19, 191-193 |
| 바이어 ↔ 고객 | `crm_buyer_links`(고객 하나에 바이어 하나) — phone · tg_contact · manual(손 연결은 자동 계산이 덮지 않음). 키는 **바이어 코드** | `buyers/link.ts` 1-35 · `migrations.ts` 654-661 |
| 화면 | 대화 탭 [바이어](ERP 바이어 전체 · 정렬 6가지) · 바이어 칸(정보 · 계약 내역 · 대차 합계 — 행 단위 원장 없음 — 'ERP 마감 <날짜> 기준') · 거래의 ERP 계약 후보 ≤5 · 단계 7 · 10 · 13 **제안만** · 정형 문구 T03~T09(거울 값) · T04(판매자 계좌) | PRD §3 D25 · `cloud/customers.ts` 366-426 · `messages/templates.ts` 78-92 |
| 관문 | 초안 · 승인 · 발송 직전 세 번 — 바이어 연결이 초안 때와 같은지 · ERP 값 지문 · 계좌 검사(ERP 판매자 계좌가 아니면 거절) · 계좌가 든 초안의 확인 체크 | PRD §3 D28 · `messages/gates.ts` 16-35 |
| CRM → ERP | **없음**(drive.readonly). 거래 변경 피드 erp-feed/0.1(`crm_erp_outbox`, 고객은 customer_id 만)은 VM CLI(`crm erp feed\|ack\|link`)로만 읽고, 읽는 쪽이 없음. PRD 가 말하는 `ERP_FEED_ENABLED` 는 코드에 없음 | `docs/ERP_INTERFACE.md` §1 · §2 · `erp/feed.ts` 1-22 · PRD.md 1905행 |

### 1.3 지금 연결의 틈

| # | 틈 | 까닭 | 근거 |
| --- | --- | --- | --- |
| 1 | 하루 늦음 — 오늘 만든 P/I · 새 차수 · 당일 입금은 다음 마감 저장 전까지 안 보임. 마감이 오래돼도 날짜만 보이고 경고 · 막음은 없음 | 마감 사본만 읽음 | PRD Q100 · `Index.html` 2035, 3249 |
| 2 | P/I 만 있는 계약은 거래에 걸 수 없음 | 거울은 계약완료 · 판매완료 + contractDate 인 차량만 읽음 — 입금 전 P/I(미판매 + 잠긴 `ctDoc` PI, ERP 의 'P/I 발행 재고')는 거울에 아예 없음(계약완료가 되는 것은 정식 계약서 저장 R-13.1 또는 기성금 입금 R-12.6 때뿐). 거울에 있는 번호 없는 P/I 줄은 입금이 들어와 계약완료가 된 P/I 뿐이고, 후보 · 연결은 `contract_no IS NOT NULL` 줄만. ERP 는 정식 계약서가 없으면 '미작성'이고 시험 원장의 P/I 줄은 번호가 비어 있음 | `erp/ledger.ts` 28-29, 546 · `cloud/customers.ts` 380, 390 · ERP 02-업무규칙 R-12.6 · R-13.1 · R-13.10 · 01-화면UI UI-crm-5 |
| 3 | 파기 계약에는 지금 어떤 제안도 없음(판매 불가 파기 포함 — 단계 제안은 7 · 10 · 13 뿐이고 terminated 면 건너뜀) · 재고 복귀 파기는 거울에서 빠져, 걸린 거래가 `erp_ref` 를 쥔 채 ERP 칸을 잃고 같은 바이어의 다른 계약 후보가 다시 떠 엉뚱한 계약에 걸 수 있음 | 거울은 미판매 차량을 재고로 보고, 보관 계약 `ctArch` 를 읽지 않음 · '취소' 제안은 두 파기 모두에 새로 만드는 기능 | `erp/ledger.ts` 머리 주석 · `cloud/customers.ts` 366-374, 384, 412-418, 423 · ERP R-05.16 |
| 4 | 키가 흔들림 | 바이어 코드는 바뀜(R-21.1 '전파' — 옛 코드를 aliases 에 남기는지는 규정집에 없음, 병합만 별칭) · 계약서 번호는 다시 매기고 미판매가 되면 지움(R-13.5) · 차량 · 고객 id 는 `nextId` 최대값+1(D-3) | ERP 03-데이터 D-3 · 02-업무규칙 R-21.1 · R-13.5 |
| 5 | 판매자 SWIFT 가 늘 비어 있음 · 판매자 정보 자체가 없을 수 있음 | v132 에 SWIFT 칸이 없음(앱 · 규정집 모두 0건). `settings.seller` 는 '판매자 정보' 창을 저장했을 때만 생기고, 앱은 기본값과 합쳐 씀 | ERP 03-데이터 D-7.1 · HTML grep · CRM PRD Q127 |
| 6 | 최근 입금일과 '전표 합계 > 받은 금액' 경고가 ERP 와 어긋날 수 있음 | CRM 은 '입금 && !cut' 전표로 세고, ERP 기성금은 '입금 && recv=true'. **받은 금액 · 미수 자체는 ERP 의 `received` 를 그대로 씀** — 다른 곳은 이 두 곳뿐 | `erp/ledger.ts` 476, 584-591 · ERP R-08.4 · 03-데이터 · PRD Q97 |
| 7 | 단계 14(서류) 제안 불가 · 단계 8 제안도 1차에서 빠짐 | 단계 14: 말소 · 수출신고 상태를 들이지 않음 · 단계 8: Q94 1차 범위 밖(근거인 `doc` 칸 'P/I' \| '정식 NN차'는 이미 거울에 있어 Q90 변경 없이 더할 수 있음) | `docs/BUYER_LINK_REVIEW.md` §10 Q94 행 · PRD §3 D25 Q94 · `erp/ledger.ts` 338-346 · `cloud/customers.ts` 409-418 |
| 8 | CRM 서비스 계정이 원가 · 전표 · 이력이 든 원장 **전체**를 내려받음(메모리에서 버리긴 함) | ERP 에 축소 내보내기가 없음 | `erp/sync.ts` 23-24 |
| 9 | 어느 빌드가 쓴 파일인지 알 수 없음 | 페이로드에는 스키마 버전 2 만 있음 | HTML grep(`APP_VER` 등 0건) |

### 1.4 ERP 의 'CRM' 메뉴

| 무엇 | 내용 | 근거 |
| --- | --- | --- |
| 자리 | 화면 9개 중 하나 — 뷰 `crm` · 레일 표기 'CRM' · 부제 '고객 · 거래처 · 계약'. 규정집의 규칙 이름도 R-21 'CRM 코드' | ERP 00-개요 §2.1 · §2.2 · 02-업무규칙 R-21 |
| 도구 | 주소록 업데이트(`#crmContacts` — 앱에 박힌 상수 `PENDING_CONTACTS`(74행, 행 키 code · contact · phone · email · alts · orig · score · status · note)를 `contactKey` 로 고객과 맞춰 연락처 갱신 + 새 고객(K id) 등록까지 — 함수 안에 `nextId('K',…)` · `createdAt:TODAY` · `state.customers.push`, 기록 `meta.contactsApplied`) · 계약서 클라우드 업로드(`#crmUpload`) · 엑셀 내보내기(`#crmExport` → `CRM_고객_…`) · 고객 등록 | 01-화면UI UI-crm-1~6 · UI-M-29 · HTML 식별자 grep |
| 탭 | 고객(바이어) 표(전화 · 이메일 · 메신저 · 거래 대수 · 계약 진행 · 매출액 · 매출이익 · 미수금 · 최근 거래 · 주요 모델) · 거래처 · 계약 관리 | 01-화면UI §3.6 |
| 고객 상세 | 계약 내역 · '＋ 계약서 작성 (재고 차량)' · 바이어 대차(`buyerLedgerTable`/`buyerLedgerRows` — 차변 청구 · 대변 입금 · 잔액, 엑셀 `대차_…`) | HTML 식별자 grep(`renderCustomerContracts` → `buyerLedgerTable`, `buyerLedgerExport` → `대차_`). 규정집 D-8.5 는 `대차_…` 를 '회계 원장' 내보내기로 적고 UI-crm-3 에는 대차가 없음 — 실제 HTML 과 어긋남(5.4 · 단계 0) |
| 계약 종결 | 계약서 관리 창(UI-M-37)의 「종결」(완결 — 판매완료 + 잔액 0 + 모든 차 차고지 밖 출고 · 파기 — 완납 미이행) 또는 이벤트 관리 › 불일치 경고 「종결 미처리」(`ctOpen`) 정리(완결만 — `ctCloseApply(final, …, quiet)`. risky 가 아니어서 「전체 일괄 정리」 한 번에 여러 계약이 함께 종결). 사람이 누름 — 자동 종결 없음 | 00-개요 §4 · 02-업무규칙 R-05.1 · R-05.2 · R-05.5 · R-24.1 · R-24.3 |
| 바이어 자동 등록 | 미판매 차량에 기성금이 들어와 계약완료가 되고 매출처가 고객 목록에 없으면 자동 등록. 불일치 경고 customerUnknown · payerMismatch · payerEmpty · countryMismatch | 02-업무규칙 R-12.6 · R-12.8 · R-24.1 |
| 시험 | 주소록 · 대차에는 회귀 테스트가 0건 | `legacy/tests` grep |

정리: ERP 의 'CRM' 은 **고객 · 계약 원장 관리**(누가 · 무엇을 · 얼마에 계약했나)이고, CRM 에이전트는 **대화 · 거래 진행 · 발송**(누구와 · 어디까지 이야기했나)입니다. 겹치는 것은 바이어 마스터와 연락처뿐이고, ERP 전환 PRD 도 'CRM Agent 의 DM · 마케팅(별도 프로젝트)' 을 범위 밖으로 둡니다(ERP `docs/PRD.md` §3). 'CRM' 이라는 이름은 AAA 수집기의 `crm.*`(마킹 · 추적 엔진)까지 세 곳에서 다른 뜻으로 쓰입니다(AAA `CLAUDE.md` §2 — Q140).

## 2. 겹치는 자료와 주인

원칙: 한 칸의 주인은 한 쪽뿐이고, 반대쪽은 그 칸에 대해 **제안**만 합니다. ERP 에 쓰는 일은 늘 운영자가 ERP 화면에서 미리 보고 체크해서 합니다(R-01.3 — 판매 칸은 계약서 · 전표로만 바뀜). CRM 의 자동은 '제안'까지입니다(Q73 · Q94).

| 자료 | ERP 칸 | CRM 칸 | 주인(제안) | 방향 | 키(제안) |
| --- | --- | --- | --- | --- | --- |
| 바이어 · 고객 | `customers[]` {id `K00001` · code `ISO2.NAME` · iso · name · phone · email · messenger · memo · aliases[] · legacy · createdAt}(D-2.4) | 거울 `crm_erp_buyers`(code PK · iso · name · phone · messenger · email · aliases ≤50 · legacy · phones[]) · 채널 고객 `crm_customers` · 연결 `crm_buyer_links` | 바이어 = **ERP** · 채널 고객 = **CRM** | ERP → CRM 거울. CRM → ERP 는 '새 바이어' **제안**만(Q133) — ERP 운영자가 고객 등록 창에서 저장하고, 이름 형식 · 코드 중복 검사(R-21.1)는 ERP 가 함 | 지금 바이어 코드 → **K id + 지문**(createdAt 날짜 · 처음 본 code — 4.1. id 는 다시 쓰일 수 있음). 코드는 표시 · 별칭 · v133 ③ 전에는 보조 키 |
| 연락처 | phone · email · messenger(각 한 줄) · 내장 주소록 `PENDING_CONTACTS` | `phones[]`(E.164) · `crm_customer_identities`(WhatsApp 번호 · Telegram 사용자 id) · `crm_tg_account_contacts` · `crm_wa_address_book` | 바이어 연락처 칸 = **ERP**(계약서에 찍히는 값) · 채널 식별자 = **CRM** | ERP → CRM 거울. CRM 이 찾은 새 번호 · @username 은 '연락처 갱신' 제안 — `PENDING_CONTACTS` 행 모양으로 만들어 ERP 의 `openContactUpdate(data)` 에 넘김(Q133 — 이 경로는 새 고객도 등록하므로 행의 status 처리로 뜻하지 않은 새 고객이 생기는지 먼저 확인, 7장) | K id + E.164 번호 또는 @username |
| 계약 · P/I | 대표 차량의 `ctDoc`(type PI\|FINAL · piDate/finalDate · rev · revLog ≤120 · drive · createdAt · vehicles[{vid, price}]) · 포함 차량 `ctRef` · 계약서 번호 `G9_yymmdd-NN` · `ctClose`{kind final\|terminated} · `ctArch[]`(재고 복귀 보관 — id `A…` · customer · createdAt 등, 대표 차량에만 최근 20건)(D-2.1 · D-2.6) | `crm_erp_contracts`(erp_vid PK · buyer_code · contract_no · contract_date · model · year · vin_tail · amount_krw/usd · received_krw · last_paid_date · status · close_kind · doc · currency) · `crm_deals.erp_ref`(UNIQUE) | **ERP** | ERP → CRM(+ 보관 계약 `restocked` · 입금 전 P/I · 계약 지문 · 파일 위치 힌트). CRM 은 거래 연결과 단계 제안만. 'P/I 작성 요청'은 제안(Q133 나) | 지금 contract_no → **contract_uid**: v133 `ctDoc.uid`(Q131) · 그 전에는 대표 vid + `ctDoc.createdAt` 지문 · 보관 계약은 `ctArch.id`. 계약서 번호는 표시 + 지난 번호 |
| 입금 · 대차 | `vouchers`(CR/DR+yymmdd-NN, 배분 `.N` · recv · cut · termCut) · 차량 `received`(= recv=true 입금 합, `rebuild()` 가 매번 다시 계산) · 고객 상세 대차(청구 · 입금 · 잔액) | `received_krw`(ERP `received` 그대로) · `last_paid_date` · 미수(진행 계약만 금액 − 받은 금액, USD 만이면 모름) · 바이어 칸 대차 합계 | **ERP** | ERP → CRM 합계 · 최근 입금일만(Q90). 전표 금액 · 계정 · 방법은 안 감 | erp_vid · contract_uid — **전표 번호는 키로 쓰지 않음**(일자 · 종류를 바꾸면 다시 매기고 일괄 재부여도 있음 — R-12.9, 빈 번호는 다시 씀 — R-12.1) |
| 차량 · 재고 | `vehicles[]`(id C0001 · VIN 11자 이상 · 유일 · 상태 · 입고 · 출고 · 말소일 · 원가 전표) | 계약 차량만: erp_vid · model · year · vin_tail(끝 6) · 입고/출고일 | **ERP** | ERP → CRM 계약 차량만 + VIS(VIN 끝 8 — 0.13.0 계약서 파일 이름 맞춤) + 말소일(단계 14 제안). 미판매 재고 목록은 Q143 | C id + VIS(id 는 다시 쓰일 수 있음). VIN 전체는 안 감 |
| 문서 파일 | 계약서 PDF `CONTRACT_{모델}_{VIN8}_{ISO.이름(국적)}_{차수\|final\|terminated}.pdf` — 진행 중 폴더 · 완료 폴더 › `{YYYY}년{M}월`. 정식 · 검증 통과만 올림, 기록 `ctDoc.drive`(name · root · mf 등). P/I PDF 는 올리지 않음(R-13.6~R-13.9) | 0.13.0 계획: Drive 에서 찾아 고정 사본 → 미리 보기 승인 → 발송. 지금 거울에는 파일 칸 없음 | **ERP**(Drive 폴더) | ERP → CRM: `ctDoc.drive` 의 name · root · mf 는 **힌트로만** — 마감 사본은 계약서 업로드 전에 쓰여(R-15.2a ③) 그 마감에서 올리거나 옮기거나 지운 파일이 빠짐. 0.13.0 은 발송 전에 `contractKeyPrefix`(`{구분}_{모델}_{VIN8}`)와 현재 규칙의 기대 제목(차수 · final · terminated)으로 진행 중 폴더 · 완료 폴더(월 폴더 포함)를 다시 확인(또는 v133 에서 순서를 바꿈 — Q132 ⑧) | `{구분}_{모델}_{VIN8}` + contract_uid |
| 메시지 · 동의 | 없음 | `crm_messages` · `crm_consents`(marketing/service/all × granted/revoked) · `crm_dispatches` · `crm_templates` · STUDIO `crm_web_*` | **CRM 만** | 안 감(ERP PRD 는 DM · 마케팅을 범위 밖으로 둠) | CRM id |
| 거래 진행 단계 | 계약 상태는 저장하지 않는 파생값(진행 · 완납 · 종결, R-04) · 기한 이벤트 payDue · recvAged · contractValid(R-14) | `crm_deals` 14단계(1~6 은 CRM 이 원본) · `crm_deal_events` · erp-feed/0.1 | 단계 1~6 = **CRM** · 7 · 10 · 13 · 14 의 근거 = **ERP** | ERP → CRM: 입금 · 완납 · 출고 · 말소 · 파기를 근거로 **제안만**(Q94 1차 그대로). CRM → ERP: erp-feed/0.1 을 읽기 전용 목록으로(선택, Q133) | 거래 `D-####` ↔ contract_uid |
| 판매자 계좌 | `settings.seller`(name · bank · account · beneficiary 등 — SWIFT 없음, 저장했을 때만 있음) · 기본값 `SELLER_DEF` | `crm_erp_seller`(name · bank · account · beneficiary · swift · account_digits · changed_at · previous_last4) — T04 · 계좌 검사 | **ERP** | ERP → CRM 거울(그대로). SWIFT 는 Q138 | 한 줄 |

그 밖에 겹치는 것:

| 자료 | 지금 | 제안 |
| --- | --- | --- |
| 낙찰 · 출품 | 원본은 AAA 수집기(`auc.*`). ERP 는 북마클릿 · 내장 `PENDING_IMPORTS` 로 가져오고 전환 뒤 MCP 로 읽을 계획(ERP 설계의 출처 키 `bid_id` = `{auction_house}:{round}:{exhibit_no}` — 10장 §2.1 · 12장 §3.1 · `schema.sql`. AAA · CRM 코드에는 이 키가 없음). CRM 은 MQ X2/X3 · X5 로 받음 | 합치지 않음. AAA 출품 키 ↔ `bid_id` 대응표가 필요(AAA 와 정함) + VIS. 전환 검토 §3 · §7 과 설계 10 · 12장은 북마클릿 유지로 적었으나, HANDOVER §4 #5 · ARCHITECTURE §1 · PRD §7 은 이미 g9-collector 를 MCP 로 읽는 것으로 고쳐 둠 — 남은 일은 설계 문서 문구 정리와 bidbook-api 위치(PRD §7) |
| 재고 추천 · 벡터 | ERP 설계: 코드북 v1.0.0 · 384차원 · `recommend_stock` · 외부 임베딩 API 대안. CRM: AAA v6 공간 · vector(576) | 한 공간(AAA v6)으로 · 추천은 CRM 쪽(Q143) |
| 직원 · 승인자 | CRM 화면 행위자 `apps-script:<계정>` · ERP 전환 계획은 직원 계정 + 역할 3종(argon2, Google OIDC 가능 — `sso_subject`) | 공용 신원 = Google 계정. 제안 · 사건의 actor 칸에 계정 |

## 3. 안 비교

### 3.1 세 안

- **A 다리** — ERP 를 원본으로 그대로 둡니다. ERP → CRM 은 CRM 만 고쳐서 같은 폴더의 실시간 사본도 5분마다 읽고 허용 목록을 넓힙니다. CRM → ERP 는 운영자가 CRM 화면의 'ERP 보낼 것'을 복사해 ERP v133 의 새 [CRM 제안] 창에 붙여넣고 체크해 반영합니다. ERP 고침은 `patch133.py` 하나.
- **B 클라우드 ERP 로 합치기** — ERP 전환(Rust ledger-api · `crates/rules` WASM)과 지금 CRM(TS)을 g9-crm 의 PostgreSQL 하나에 모듈로 둡니다. ledger 스키마(쓰기는 ledger 역할만) + `crm_*` 표 + 읽기 뷰 `crm_v` + 요청 수신함(INSERT 만) + outbox 사건. HTML 은 그림자 대조(HTML 오라클) → 역그림자 2주 → 전환일 순서로 옮깁니다.
- **C 공유 계약** — 두 시스템을 그대로 두고, 공용 ID 규칙 하나와 버전 붙은 계약 셋(`g9-erp/1` 스냅숏 · `g9-erp-events/1` 사건 · `g9-crm-proposals/1` 제안), 통로 둘(X8 ERP → CRM · X9 CRM → ERP — PRD 의 X1~X7 다음 번호)을 정합니다. 지금은 Drive 파일과 ERP 가져오기 창으로, 클라우드 ERP 뒤에는 API · MCP 로 같은 계약을 주고받습니다.

### 3.2 비교

| | A 다리 | B 클라우드 ERP 로 합치기 | C 공유 계약 |
| --- | --- | --- | --- |
| 소유자 일 | 0단계 확인 30분 · 하루 두 번 복사 · 붙여넣기(5~10분) · v133 교체 · 병행 1~2주 | 결정 14건 · 그림자 기간 동안 매 영업일 일 마감 + JSON 업로드 · 역그림자 2주(새 화면에만 입력) · 전환일 | 결정 · 병행 2주(하루 30분 정도) · 제안 적용 |
| 위험 | 미마감 값이 정형 문구 · 관문에 들어갈 수 있음 · 5분마다 원장 전체 내려받기 · 폴더 권한이 풀리면 실시간 사본 · 마감 사본 · 반영 기록이 알림 없이 멈춤(머리글 경고만) · P/I 키(erp_vid + VIN 끝 6)는 여전히 흔들림 · 서비스 계정은 지금도 같은 폴더의 실시간 사본을 읽을 수 있음(공유가 폴더 단위) | 회계 원장(원가 · VIN 전체 · 차량번호 · 계좌)이 웹훅 받는 VM · DB 에 · 직원 접속용 443(지금은 외부 IP 없음, Q53 W2′) · 키 이관 실수 · 두 언어 · 두 배포 방식 · HTML 오라클이 실데이터를 VM 에 | 제안 왕복이 운영자 손에 달림 · 파생 계약 키가 깨질 수 있음(3.3 에서 고침) · 축소 파일 전까지 원장 전체 내려받기 계속 · 계약 버전을 양쪽이 같이 올려야 함 |
| 크기 | CRM 6~8일 · ERP 규정집 반나절 + 패치 2~3일 | 1인 약 7개월(ERP 단독 4~5개월 + 병합 · 대조 약 2개월) | 문서 2~3일 · CRM 13~18일 · ERP 8~10일 · 병행 2주 · 클라우드 때 CRM 3~5일 |
| HTML 앱에서 바뀌는 것 | patch133: CRM 탭 [CRM 제안] 도구 · 붙여넣기/파일 창 · `meta.crmApplied` · 이력 | 전환 뒤 운영 중단(되돌리기용으로 얼림) · 선택 v133(빌드 번호 · SWIFT · id) | v133: `ctDoc.uid` · `app_build` · id 재사용 막기 · 축소 공유 파일 · [CRM 제안 가져오기] · 선택 SWIFT |
| CRM 에서 바뀌는 것 | 실시간 사본 5분 · 허용 목록(K id · ctArch 요약 · 말소일 · piDate/finalDate/rev · drive · `meta.crmApplied`) · 'ERP 보낼 것' 칸 | 거울 → 같은 DB 읽기 뷰 · 규칙 WASM · K id · contract_uid · 요청 수신함 · 사건 연동 · Drive 읽기 끔 | 키(K id · contract_uid · VIS) · restocked · 어댑터 분리 · 사건 표 · 제안 표 · zod 계약 · 마감 오래됨 경고 |
| 되돌리기 | 쉬움 — CRM 키트를 되돌리고 ERP 는 v132 로(같은 origin · JSON 백업) | 어려움 — 새로 만들 v2 JSON 내보내기가 HTML 에 필요한 것(history · closing · settings · ctArch · revLog)을 다 담아야 함, 전환 뒤 2주 | 쉬움 — 계약에 버전 · 어댑터 분리, ERP 는 v132 로 |
| 기존 결정과 충돌 | Q88(실시간 사본) · Q89 · Q90 · Q94 (+ 열린 Q79 ① · ④ 에 답함) | D5 · Q53 · Q88 · Q89 · Q90 · Q94 · ERP #1 · #2 · #5 · #8 · ERP `CLAUDE.md` §2-7 | Q89(뜻 다시 확인) · Q88 · Q90 · ERP 설계의 고객 PK · ERP #1(Q142 가 일 때) · ERP #5(Q143 가 일 때) (+ 열린 Q79 ① · ④ 에 답함) |
| 심사 점수 | 6.5 · 7 | 3.5 · 4.5 | **8 · 8** |

### 3.3 심사

두 심사(운영 위험 관점 · 무결성 · 보안 · 전달 관점) 모두 **C** 를 골랐습니다.

- C: 칸마다 원본이 하나이고, 1~3단계가 CRM 만 고치는 일이라 ERP 일 마감 · 계약 · 입금 업무가 그대로이며, 되돌리기가 CRM 키트 하나로 됩니다. 축소 공유 파일을 쓰고 원래 폴더 공유를 끊으면(Q132 ⑥) CRM 서비스 계정이 원가 · 전표 · 이력을 내려받지 않아 Q90 의 정신에 가장 잘 맞고, 클라우드 ERP 뒤에도 어댑터 하나만 바뀝니다. 다만 계약 세 개와 스냅숏 차이로 사건을 만드는 구조는 1인 운영에 무겁고, v133 이 8~10일로 큽니다.
- A: ERP 고침이 가장 작고(이미 있는 `openContactUpdate(data)` · `meta.contactsApplied` 방식 재사용), 0단계 소유자 확인 목록이 바로 쓸 만합니다. 그러나 실시간 사본 5분 읽기가 운영 위험을 키우고(미마감 값 · 원장 전체 내려받기가 6배 · 폴더 권한), 계약 고정 키가 없습니다.
- B: 설계는 가장 깔끔하지만(규칙 한 벌 · 실시간 뷰 · 고정 키 · DB 역할 경계) 작은 수출 회사의 운영 위험으로는 가장 나쁩니다. 지금 병합 검토의 답이 아니라 **ERP 전환을 시작할 때 다시 볼 장기 안**입니다.
- 권장(두 심사 공통): C 의 구조를 A 의 크기 · 순서로 시작 — 4장.

심사가 짚은 사실 오류와 고칠 점 — 이 문서의 권장에 반영한 곳:

| # | 짚은 것 | 안 | 반영 |
| --- | --- | --- | --- |
| 1 | CRM 의 받은 금액 · 미수는 이미 ERP `received`(recv=true 합)를 씀. 어긋나는 것은 최근 입금일과 overPaid 경고의 필터뿐 — '받은 금액을 recv 로 다시 센다' · '규칙 한 벌이면 Q97 이 사라진다'는 과장 | C · B | 4.2 단계 2: 필터 두 곳만 recv 로. Q97 은 그대로 열린 질문(PRD §12) |
| 2 | 파생 키 '{대표 C id}:{ctArch 개수+1}' 은 깨짐 — ctArch 는 대표 차량에만 최근 20건 · 복원 때 항목 삭제 · 포함 차량을 바꾸면 대표 차량이 바뀜 · 판매 불가 파기(terminated)는 ctArch 를 만들지 않음 | C | 보관 계약 = `ctArch.id`(이미 있는 고정 id) · 진행 계약 = 대표 vid + `ctDoc.createdAt` 지문(대표가 바뀌면 '연결 확인 필요') · v133 뒤 `ctDoc.uid` |
| 3 | 고객 id K00001 도 `nextId`(최대값+1) — '고정 키'가 아님 | A · B | K id + 지문(createdAt 은 날짜뿐이라 처음 본 code 를 함께). 재사용 금지는 D-3 를 먼저 고친 뒤(v133 ③) |
| 4 | erp-feed/0.1 의 ack 는 커서(`ack({upto})`) — 제안 하나씩 ack 하면 아직 안 본 사건까지 확인됨 | A | ack 는 묶음을 만들 때 커서로. 반영 여부는 제안 표(id · 상태)로 따로 |
| 5 | `openCustomerForm(id)` 는 기존 고객 id 를 받음 — '미리 채워 열기'는 인자를 바꾸고 모든 호출부를 정확한 횟수로 rep 해야 함 | A | v133 ④ 범위 · R-21 · UI-M-24 개정 · pw 시험에 넣음. 이미 있는 주소록 업데이트 경로(`openContactUpdate` — 새 고객 등록 포함)와 비교 |
| 6 | 'savedAt 이 늦은 쪽을 거울로' 하면 늘 실시간 사본을 고르게 되어 정형 문구 · ERP 값 지문 관문이 미마감 값으로 돎(Q88 변경) | A | 실시간 사본은(쓴다면) 화면 참고용 '미마감'만 · T03~T09 와 관문은 마감본만(Q136) |
| 7 | ERP 는 시작할 때 폴더 핸들을 `cloudPerm(false)` 로 복원하고, 권한이 없으면 알림 없이 자동 업로드를 건너뜀(머리글 상태 `#cloudState` 와 기초 정보의 클라우드 줄에 '권한 확인 필요' 경고만 남음) → 운영자가 클라우드 설정에서 권한을 다시 허용하기 전까지('폴더 권한 확인 · 점검' 또는 '지금 업로드'처럼 묻는 동작 — `cloudPerm(true)`) 실시간 사본 · 마감 사본 · 반영 기록이 멈춤. 일 마감도 권한을 묻지 않음 | A · C | CRM 이 `exportedAt` · `savedAt` 으로 오래됨을 판정해 경고 · 운영 안내에 '머리글 경고가 보이면 권한 확인'과 마감 전 '폴더 권한 확인 · 점검'을 넣음 |
| 8 | 축소 공유 파일은 폴더 핸들이 하나 더 생김 — 일 마감 4단계 안의 업로드 옵션 체크로만. 옮긴 뒤에는 원래 폴더 공유를 끊고, 그 파일이 없는 날은 직전 거울을 두고 '마감 오래됨' 경고만(전체 마감 원장으로 돌아가는 길을 남기면 서비스 계정의 원장 전체 읽기 권한이 남아 Q90 이점이 부분적) | C | Q132 ⑥ |
| 9 | HTML 오라클을 운영 VM 에 두면 SEED · `PENDING_*` 실데이터와 원장 전체가 VM 디스크에 — Q90 · 데이터 보호 규칙 위반 | B | 합성 사본은 ERP 저장소 쪽에서 만들고(SEED · `PENDING_*` · `SELLER_DEF` · `DRIVE_DEF2.owner` 를 모두 바꿈) CRM 저장소의 vitest 에서만(4.2 단계 2 — CRM 저장소에는 CI 가 없음) |
| 10 | 서비스 계정에는 Drive 저장 용량이 없어 업무 계정 '내 드라이브' 폴더로 올리는 일이 막힐 수 있음(기억 — 확인 필요) — Workspace 공유 드라이브가 필요할 수 있음 | B · A · C 의 'Drive 보낼 함' | 첫 통로는 복사 · 붙여넣기(Q134) |
| 11 | 회계 원장 VM 에 443 을 열면 Q53 W2′(외부 IP · 도메인 없음)를 뒤집음 — B 의 충돌 목록에 없었음 | B | Q142 에서 따로 · 기본은 VM · DB 분리, 직원 접속은 공개 443 없는 길 |
| 12 | 제안에 이름 · 전화 · @username 이 들어감 → 열린 Q79 ④(ERP 로 보낼 값의 범위)에 답하는 일 — 지금 피드는 ④ 가 정해지기 전이라 개인정보를 뺐음(ERP_INTERFACE §6). 결정 전에는 만들지 않음 | A · C | Q133 · 5.2 |
| 13 | R-21.1 은 코드를 바꿀 때 옛 코드를 aliases 에 남기는지 적지 않음 — 손 연결이 코드 변경을 따라간다고 가정하면 안 됨 | 공통 | 규정집 확인 · 고침을 단계 0 에 · 키를 K id 로 |
| 14 | 'D-9 외부 연동 계약'은 03-데이터의 기존 D-9(마이그레이션 플래그)와 번호가 겹침 | C | D-8.7(CRM 제안 JSON) · D-10(외부 연동 계약) |
| 15 | 규정집 머리 버전이 어긋남 — 02-업무규칙 v126 · spec/README 기준 코드 v130 · 00-개요 v132 | 공통 | 새 R 번호를 넣기 전에 맞춤(단계 0) |
| 16 | A 의 순서가 ERP 규칙 '규정집 먼저'와 거꾸로(제안 형식을 CRM 이 먼저 냄) | A | 규정집 초안을 단계 0 에 |
| 17 | A 의 ctArch 요약(no · date · why · vids)만으로는 어느 바이어 계약인지 모름 → customer · createdAt 도 필요. 허용 목록 확장은 Q90 변경 | A | 2장 · Q137 |
| 18 | 운영자 대조 보고를 CRM Telegram 으로 보내면 발송 관문과 충돌하고 금액이 밖으로 나감 | B | 쓰지 않음 |
| 19 | 역할 이름 `g9_crm` 은 AAA 수집기 DB 의 CRM 계정 이름과 같음 | B | 다른 이름(4.3) |
| 20 | v133 이 저장한 원장을 v132 에서 다시 여는 왕복 시험이 없으면, 새 meta 키 · `ctDoc.uid` 때문에 데이터 보호 잠금(R-23.2)에 걸려 되돌리지 못할 수 있음 | (심사 추가) | v133 시험에 넣음(4.2 단계 3) |

## 4. 권장

### 4.1 모양 — 공용 ID · 계약 셋 · 통로

시스템은 둘 그대로이고 주인은 2장대로입니다. 둘 사이에는 세 가지만 둡니다.

**공용 ID**

| 대상 | 키 | 까닭 |
| --- | --- | --- |
| 바이어 | `buyer_id` = ERP 고객 id(`K00042` 꼴) + 지문(createdAt 날짜 · 처음 본 code 또는 iso + name 해시) — 또는 v133 ③ 에서 고객에 uid. 계약 → buyer_id 는 코드 · aliases 로 풀고, 못 풀면 '연결 확인 필요'(`ctArch.customer` 의 옛 코드 포함). v133 ③ 전에는 바이어 code 를 보조 키로 함께 둠 | 바이어 코드는 바뀌고 병합됨(R-21.1 — '전파'는 차량 매출처만 고쳐 보관 계약은 옛 코드로 남을 수 있음) · id 는 최대값+1(D-3) · 고객 `createdAt` 은 날짜뿐(D-2.4)이라 같은 날 지우고(`deleteCustomer`) 다시 등록하면 (K id, createdAt)이 같음 · ERP 계약은 바이어를 코드로만 가리킴(`customer` · `ctArch.customer`, D-2.1) |
| 계약 | `contract_uid` = v133 `ctDoc.uid`(처음 만들 때 한 번 찍고 안 바꿈). 그 전에는 대표 vid + `ctDoc.createdAt` 지문 · 재고 복귀 보관 계약은 `ctArch.id`. 다중 P/I 로 대체된 P/I 는 `replaced_uids`(옛 uid → 새 contract_uid)로 따라감 | 계약서 번호는 다시 매기고 지워짐(R-13.5) · P/I 는 번호가 없을 수 있음 · 자기 P/I 를 가진 대표 차량이 다른 P/I 에 포함되면 그 P/I 는 `ctDocPrev[]`(최근 3개, replacedAt · replacedBy)로 옮겨지고 문서에서 지워짐(R-13.10 · D-2.1) — v133 은 옛 uid 를 `ctDocPrev` 에 남기고, CRM 은 '연결 옮기기' 제안(연결 확인 필요) |
| 차량 | `vid`(`C0123` 꼴) + VIS(VIN 끝 8) | VIS 는 ERP 계약서 파일 이름(R-13.6) · AAA 사진 폴더 · STUDIO 가 이미 씀. VIN 전체는 안 감(Q90) |
| 거래 | CRM `D-####` | erp-feed/0.1 이 이미 냄(ERP_INTERFACE §3.2) |
| 낙찰 | ERP 설계의 `bid_id` = `{auction_house}:{round}:{exhibit_no}` + VIS(AAA 출품 키와의 대응은 AAA 와 정해야 함 — 지금 AAA 에는 이 키가 없음) | ERP 10장 §2.1 · 12장 §3.1 · `schema.sql` |
| 전표 | 시스템 사이 키로 쓰지 않음 | 일자 · 종류를 바꾸면 다시 매기고 일괄 재부여도 있음(R-12.9) · 빈 번호는 다시 씀(R-12.1) |
| 직원 | Google 계정 | CRM `apps-script:<계정>` · ERP 전환 OIDC `sso_subject` |

**계약 셋**(CRM `packages/contracts` 에 zod · JSON 스키마, ERP 규정집에는 같은 표를 D-10 으로 먼저)

| 계약 | 방향 | 담는 것 | 지금 누가 만드나 | 클라우드 ERP 뒤 |
| --- | --- | --- | --- | --- |
| `g9-erp/1` 스냅숏 | ERP → CRM | `source`{kind html-close\|html-live\|erp-api · app_build · closing_date · exported_at} · buyers · contracts(contract_uid · replaced_uids · contract_no · prev_nos · rep_vid · vehicles[vid · vis · model · year] · buyer_id · doc · 날짜 · 통화 · 금액 · received · last_paid_date · status · close_kind final\|terminated\|restocked) · seller(swift \| null) · (선택) stock. 원가 · 이익 · 전표 금액 · 메모 · 차량번호 없음 | CRM 안의 어댑터 `html-close`(원장 전체 → 이 모양). v133 축소 파일을 켜면 ERP 가 직접 | ERP 읽기 API · MCP |
| `g9-erp-events/1` 사건 | ERP → CRM | ERP 설계 11장 §1.3 · §5 의 이름을 따르고 ContractClosed(final\|terminated\|restocked)는 v125~v132 종결 · 보관 모델을 위한 새 이름 — CustomerRegistered · CustomerCodeRenamed · CustomerMerged · ContractIssued · ContractRevised · ContractConverted · ContractPaymentRecorded · ContractClosed · OutboundCompleted · DeregRecorded · DayClosed. ContractClosed 는 한 마감에 여러 건이 한꺼번에 올 수 있음(불일치 경고 「종결 미처리」 일괄 정리) | CRM 이 직전 · 새 스냅숏의 차이로 | ERP outbox(설계 §5 보강 뒤 — 4.3) |
| `g9-crm-proposals/1` 제안 | CRM → ERP | 기본: 새 바이어 · 연락처 갱신(`PENDING_CONTACTS` 행 모양 — Q133 가)). 거래 ↔ 계약 연결 · P/I 작성 요청은 Q133 나) 일 때만 — 제안마다 id · 근거(맞춘 방법) · 승인한 사람. 판매 칸 · 금액 · 전표 · 종결은 넣을 수 없음 | CRM 화면 → 운영자 복사 · 붙여넣기 → ERP v133 창 | ERP proposals 대기열(관리자 · 사무 승인) |

반영 결과는 ERP 가 `state.meta.crmApplied`(A 의 이름 — C 의 `applied_proposals` 와 같은 것, 이름은 하나로)에 남기고, 다음 스냅숏으로 돌아와 CRM 이 제안을 '반영 \| 거절'로 닫습니다. 새 바이어는 거울에 들어오는 순간 지금의 전화 · @username 자동 연결(`buyers/link.ts`)로 CRM 고객과 이어집니다.

### 4.2 단계

| 단계 | 언제 | 내용 | 쪽 | 크기(추정) |
| --- | --- | --- | --- | --- |
| 0 확인 · 결정 · 규정집 초안 | 지금(코드 없음) | 소유자 확인(Q129) · Q128~Q143 결정. CRM `docs/ERP_SHARED_CONTRACT.md`(공용 ID · 계약 셋 — 예시는 합성). ERP 규정집 초안: 머리 버전 맞춤 · R-21.1 별칭 확인 · D-3 id 재사용 금지 · D-8.5 · UI-crm-3 의 대차 위치를 실제 HTML(고객 상세)에 맞춤 · D-8.7 'CRM 제안 JSON' · D-10 '외부 연동 계약' · R-21.4 'CRM 제안 반영'(판매 칸에는 쓰지 않음 · R-21.1 검사 · `meta.crmApplied` · 이력 문구) · UI-crm 도구 [CRM 제안] · UI-M-24 미리 채우기 · 00-개요 §6 · README | 소유자 · 문서 | 결정 반나절 · 문서 2~3일 |
| 1 거울 보강 — 계약서 발송 몫 | 키트 0.13.0(계약서 발송)에 함께(Q139) | 0.13.0 이 어차피 필요한 VIS · `ctDoc.drive`(name · root · mf — **힌트로만**: 마감 사본은 계약서 업로드 전에 쓰이므로(R-15.2a ③) 발송 전에 `contractKeyPrefix` · 기대 제목으로 진행 중 · 완료(월) 폴더를 다시 확인) · 계약 지문(대표 vid + `ctDoc.createdAt`)을 같은 마이그레이션에 | CRM | 0.13.0 안 +1~2일 |
| 2 거울 보강 — 키 · 신선도 | 새 판(번호는 결정 뒤) — ERP 고침 없음 | 바이어 키를 K id + 지문(createdAt 날짜 · 처음 본 code)으로 옮김 — 옮길 곳을 모두 한 트랜잭션에서: `crm_buyer_links` · `crm_tg_account_contacts.buyer_code`(사람이 정한 manual · dismissed 포함) · `crm_erp_buyers.code` · `crm_erp_contracts.buyer_code` · 발송 기록 `data.buyer_code`(승인 · 발송 때 바이어 관문이 지금 연결과 비교) · 바이어 단위 수신 거부 검사(`buyerWithdrawn` · `buyerProposalWithdrawn`) · `templateFingerprint`(줄마다 buyer_code — 지문 v 올림). 지금 코드로 한 번 맞추고 애매한 건 화면에서 사람이 · 계약 → buyer_id 는 코드 · aliases 로 풀고 못 풀면 '연결 확인 필요'(`ctArch.customer` 옛 코드 포함) · 거래 연결을 계약 지문으로(번호가 바뀐 거래 따라가기 · 번호 없는 P/I 줄 연결 · 정식 전환 때 번호가 생겨도 연결 유지) · 입금 전 P/I — 미판매 차량 중 `ctDoc.type=PI` 인 대표 · 포함 차량을 P/I 줄로 들임(Q137) · 보관 계약 `restocked` 줄(ctArch 의 id · date · why · no · customer · createdAt · vids 만 — vins · html · doc · 금액은 버림. 지금 `crm_erp_contracts` 는 PK erp_vid · close_kind CHECK final/terminated · status CHECK 진행/완납/종결이고 파서는 같은 vid 의 두 번째 줄을 버리므로, 별도 표(보관 계약 id PK + vids[] + buyer 키) 또는 PK 를 (contract_uid, erp_vid)로 바꾸며 CHECK · `ErpCloseKind` 를 고치는 마이그레이션 — Q137) · 두 파기(terminated · restocked) 모두에 그 거래 '취소' 제안(지금은 어떤 파기에도 제안 없음 — 새 기능) + '걸린 계약 없음' 경고 · 말소일 → 단계 14 제안 · 최근 입금일 · overPaid 필터를 recv 로 · 마감 오래됨 경고(기본: 마감일 뒤 영업일 2일, R-22.2 공휴일 포함 — 화면과 T03~T09 승인 카드. 경고만인지 막음인지는 Q136) · id 재사용 감지 · 어댑터 분리(`html-close` → `g9-erp/1`) · 사건 표 · zod 계약(모르는 칸 거절). (선택) R-14 기한 payDue · contractValid 로 독촉 초안 '제안'. 시험: 합성 원장(ERP SEED 와 VIN 이 겹치지 않게) + HTML 오라클 대조(page.evaluate 로 `adoptState(합성 state)` 를 부른 뒤 `calc` · `collectEvents` 결과를 읽는 새 틀 — 브라우저 실행 틀은 모든 pw 공통, `collectEvents` 사용 예는 pw16 · pw37 · pw42 · pw44 · pw48. 합성 사본은 ERP 저장소 쪽(소유자)에서 만들고 바꿀 상수를 모두 적음: SEED · PENDING_IMPORTS · PENDING_CONTACTS · SELLER_DEF(계좌 · 전화 · 사업자번호 · 대표 · 주소) · DRIVE_DEF2.owner — 식별자 grep 으로 원본 값이 0건인지 확인한 뒤에만 CRM 시험에 넣음. 돌리는 곳은 CRM 저장소의 vitest(합성 사본만) — CRM 저장소에는 CI 가 없음(CI 를 새로 둘지는 이 단계에서 정함)) | CRM | 7~10일 |
| 3 ERP v133 | 단계 0 규정집 뒤 | `patch_template.py` → `patch133.py`(SRC 132 → DST 133, rep 정확 n회): ① `ctDoc.uid`(P/I 대체 때 `ctDocPrev` 항목에 원래 uid 를 남기고 replacedBy 로 새 대표를 가리킴 — R-13.10) ② 페이로드 `app_build` ③ id 재사용 막기(meta 에 최고 번호) ④ (Q133 이 다) 가 아닐 때) [CRM 제안] 붙여넣기 · .json 파일 창(`openImportPaste` 꼴) — 연락처 갱신 · 새 바이어(Q133 가)): 이미 있는 주소록 업데이트 경로(`openContactUpdate(data)` — 연락처 갱신 + 새 고객 등록)로 할지, `openCustomerForm` 인자를 바꿔 미리 채울지(저장은 운영자) 비교 — 그 전에 주소록 경로가 R-21.1 이름 형식 · 중복 검사를 거치는지 확인. 거래 연결 · P/I 요청 읽기 전용 목록은 Q133 나) 일 때만. `meta.crmApplied` · 이력 ⑤ 판매자 SWIFT 칸(Q138) ⑥ 일 마감 업로드 옵션 안 '축소 공유 파일' 체크(Q132). 실제 빌드: `patch133.py` 를 실제 v132 에 적용해 v133 을 만들고(SEED · PENDING 블록은 건드리지 않음 · 앵커는 데이터 블록 밖) check_syntax → serve.sh 133 → run-regression(pw15 4건 외 통과)은 그 빌드로 ERP 저장소 안에서만. 합성 사본: 같은 rep 를 적용한 합성 SEED 사본(단계 2 의 상수 목록)은 새 pw · **v133 ↔ v132 왕복** · 오라클에만(기존 회귀는 실제 SEED · PENDING_IMPORTS 값에 묶여 있음 — 예 pw17). 새 pw 는 `run-regression.sh` 의 ALL 에 넣음 → 00-개요 §6 · `docs/CHANGELOG.md` · README · RUNBOOK 부록 배포 기록 | ERP | 5~8일(⑥ 포함 +2~3일) |
| 4 교체 · 병행 | v133 뒤 | JSON 백업 → 같은 origin 에서 v133(되돌리기는 RUNBOOK §2-5 — 이전 HTML, 이관이 돈 판이면 마감 JSON 으로 복원). 2주 동안: Q97 · Q127 의 답 참조 · 키를 옮긴 결과(옮긴 수 · 애매한 수) · 일 마감 4단계에 영향 없음 → 계약 지문을 `ctDoc.uid` 로 바꿈(제안 왕복은 단계 5 뒤) | 소유자 · CRM | 2주 · 하루 30분 |
| 5 CRM 제안 묶음 | Q133 결정 뒤에만 | `crm_erp_proposals`(id · 종류 · 근거 · 승인자 · 상태 보냄/반영/거절) · 화면 'ERP 로 보낼 것 n건 · 가장 오래된 날짜' · [복사] · 이름 형식(R-21.1)과 거울 안 중복을 미리 검사 · erp-feed 는 묶음을 만들 때 커서 ack · `meta.crmApplied` 로 닫음 · 동의 · 메시지 · 메모 · 담당자는 넣지 않음. v133 전에는 운영자가 목록을 보고 ERP 에 손으로. 묶음이 생긴 뒤 제안 왕복 2주(Q135) | CRM | 5~7일 + 왕복 2주 |
| 6 클라우드 ERP 착수 | Q141 | 4.3 | 양쪽 | CRM 3~5일(ERP 는 전환 일정 안) |

그동안 계약 · 입금 · 종결 · 일 마감은 지금처럼 ERP 에서만 합니다. 키트 0.13.0(계약서 발송) · 0.14.0(사진 앨범)의 번호와 범위는 바꾸지 않고, 단계 1 만 0.13.0 에 붙일지 묻습니다(Q139).

### 4.3 클라우드 ERP 착수 때 가져갈 것

- 계약 셋은 그대로: X8 은 ERP 읽기 API · MCP(`erp.snapshot` · `erp.events(after)` · 설계의 `contract_status` 등)가 `g9-erp/1` 모양으로 돌려줌. X9 는 ERP proposals 대기열. 전송은 MQ VM 의 vhost `/erp`(X2 · X3 · X7 과 같은 방식) 또는 VPC 안 HTTPS. CRM 은 어댑터 `html-close` → `erp-api` 만 바꿈.
- 읽기 면(안 B 에서): CRM 전용 읽기 뷰(칸 이름 · 허용 목록 = 지금 `crm_erp_buyers` · `crm_erp_contracts` · `crm_erp_seller`) + DB 역할 경계(CRM 은 뷰만 SELECT · 요청 수신함은 INSERT 만). 역할 이름은 AAA 의 `g9_crm` 과 다르게. DB 는 CRM 과 분리가 기본(Q142).
- Drive: 키 파일 마운트 대신 IAM Credentials 짧은 토큰(지금 g9-crm-drive 방식). 계약서 파일은 `ledger.file`(drive_file_id · hash · name — 차수는 이름에서 읽거나, seq 열 추가를 설계 정비에 넣음)에서 고름. 서비스 계정 업로드는 공유 드라이브 여부를 먼저 확인.
- id: 차량 · 고객 id 를 시퀀스로(다시 쓰지 않음).
- 규칙 한 벌: `crates/rules` WASM(또는 TS 모듈) — CRM 이 R-04 · R-09 · R-14 를 따로 복제하지 않게.
- 병행: 역그림자 — 새 화면에만 입력하고 매일 밤 v2 JSON 을 HTML 로 계산해 자금일보 · 재고 · 손익을 대조, 차이 0건이 전환 조건(ERP PRD §1). v2 JSON 복원 경로는 전환 뒤 2주.
- 벡터 · 추천: AAA v6 공간(CRM vector(576)) 하나로(Q143).
- 설계 정비: `schema.sql` 에 v124~v132 칸(ctClose · ctArch · termCut · acctPrev 등) · contract_uid · customer_id 외부 키 · proposals 대기열(11장 §4.3 MCP 쓰기 도구에는 고객 등록 · 연락처 갱신이 없음) · 10장 contract_file ↔ `ledger.file` 정리 · 고객 id 표기(K0001/K00001) 통일 · 11장 §2 예시의 실제 SEED 값 익명화 · ExportKeySet · `set_export_key` · `cancel_export_key` · export-key REST 를 ContractClosed · 종결/종결 취소로 바꿈(v125 에서 '수출 완료 입력' 삭제) · ContractClosed · 고객 이벤트(CustomerRegistered 등)를 11장 §5 표에 더함 · `ledger.file` 에 차수(seq) 열 · `bid_id` ↔ AAA 출품 키 대응 · 10 · 12장의 '북마클릿 → 낙찰북' 문구를 g9-collector MCP 로. ERP PRD · ARCHITECTURE 에 CRM 거울(g9-crm-drive · `crm_erp_*`)과 이 계약을 적음(지금은 언급 없음).
- 안 B 는 이때 다시 검토.

## 5. 규칙 · 보안

### 5.1 ERP 쪽 — 규정집이 먼저

- 규칙을 바꾸는 일은 `02-업무규칙.md` 의 R-xx 먼저, 필드는 `03-데이터.md` 필드표(이름 · 형 · 의미 · 기본값 · 마이그레이션), 화면 문구는 `01-화면UI.md`, 버전이 오르면 00-개요의 기준 버전 · §6 · README(ERP `CLAUDE.md` §2-1). 이 검토가 쓸 빈 번호: R-21.4(R-21 'CRM 코드'는 21.3 까지) · D-8.7(D-8 은 8.6 까지) · D-10(D-9 는 마이그레이션 플래그). 그 전에 규정집 머리 버전을 맞춤.
- 앱 HTML 을 직접 고치지 않음 — `patch_template.py` → `patches/patchNNN.py`, `rep(old,new,n)` 은 정확히 n회. patch94~132 는 `/home/claude/…` 절대 경로이고 이전 HTML 이 저장소에 없어 다시 돌릴 수 없음 — 이력으로만 봄(`HANDOVER.md` §6).
- 내장 `SEED` · `PENDING_IMPORTS`(· `PENDING_CONTACTS`)는 데이터 — 패치가 건드리지 않음(ERP `CLAUDE.md` §2-4). [CRM 제안] 창은 상수를 고치지 않고 붙여넣기 · 파일 입력으로. 시험 픽스처는 SEED 와 VIN 이 겹치지 않게.
- 판매 칸(status · contractDate · salesKrw · salesUsd · askPrice · askCur · received · paidDate · country · customer)은 계약서 · 전표로만 바뀜(R-01.3) → 제안은 이 칸을 바꿀 수 없음.
- 운영자가 정한 방식은 그대로: 일 마감 4단계(확인 → 업로드 내역 → 최종 질의 → 실행) · 종결은 계약서 관리의 「종결」로만(규정집으로는 불일치 경고 「종결 미처리」 정리도 완결을 기록 — R-24.1 · R-24.3) · 말소 취소 불가 · HTML 안 원장 저장 기능 삭제(브라우저 저장 + HTML 다운로드 + JSON 자동 저장 + 클라우드 JSON 만)(ERP `CLAUDE.md` §2-6). 축소 공유 파일은 4단계 안 업로드 옵션의 체크로만.
- 교체: JSON 백업 → 같은 origin. origin 이 바뀌면 브라우저 원장이 보이지 않고 앱이 SEED 로 시작함(R-23.2). v133 ↔ v132 왕복 시험.
- 원가는 FOB 만(CFR 금지, R-08) — 원가는 CRM 으로 아예 가지 않음.

### 5.2 CRM 쪽

- Q89 'ERP 원본' — CRM 은 ERP 에 쓰지 않음. 제안 길을 열면 '읽기 전용'의 뜻을 '쓰지 않고 제안만'으로 다시 확인받음(Q128 · Q133).
- Q90 허용 목록 — 넓힐 때마다(K id · createdAt · VIS · ctArch 요약 · 말소일 · `ctDoc.drive` · 계약 지문) 결정 기록. 원장 파일은 메모리에서만, 디스크 · 버킷에 쓰지 않음. drive.readonly · 키 파일 없음 · 토큰은 로그 · DB · 오류에 안 남김.
- 판매자 계좌는 DB 에 전체(T04 본문용) · 상태 · 로그 · 화면은 끝 4자리만.
- 발송: 승인한 초안만 · 관문 세 번(바이어 연결 · ERP 값 지문 · 계좌 검사 + 확인 체크) · 동의 · 수신 거부 그대로. **정형 문구 값과 관문은 마감본만** — 실시간 사본은 쓰더라도 화면 참고용(Q136).
- 사건(`g9-erp-events/1`)은 제안의 근거일 뿐 — 거래를 스스로 바꾸지 않음(Q73 · Q94).
- 저장소 · 시험 · 문서에 실데이터 없음: 합성 원장 · 합성 예시. ERP 설계 11장 §2 예시에는 실제 SEED 값이 들어 있어 CRM 저장소로 옮기지 않음(옮기려면 익명화). ERP HTML 은 SEED · `PENDING_*` 밖에도 `SELLER_DEF`(계좌 · 전화 · 사업자번호 · 대표 · 주소) · `DRIVE_DEF2.owner` 에 실데이터가 있음 — 합성 사본에서 모두 바꿈(4.2 단계 2).
- 제안 글 · 파일에는 '내부 매입 검토용 — 외부 공유 금지' 표기 · 반영 뒤 사용자가 지움(파일로 받으면 PC 내려받기 폴더에 남음).

### 5.3 두 시스템 사이에서 움직이지 않는 것

| 방향 | 절대 가지 않는 것 |
| --- | --- |
| ERP → CRM | 원가 · 이익 · FOB · 손익 · 전표 금액 · 계정 · 방법 · 전표 번호 · 거래처 · 차량번호 · 매입 담당 · 메모 · VIN 전체 · 판매자의 주소 · 사업자번호 · 대표 · 도장 · 로고 · history · closing · pl · dispatch · ctArch 의 vins · html · doc · 금액 |
| CRM → ERP | 메시지 본문 · 첨부 · 동의/수신 거부 기록 · 메모 · 담당자 · 다음 할 일 · Telegram 세션 · WhatsApp 번호 id · Telegram 사용자 id · AAA 문의 · 검색 · 고객 벡터 · STUDIO 시안 |
| 어느 쪽도 바깥으로 | 경매 데이터는 외부 서드파티 API 로 보내지 않음(임베딩은 자체 VM — AAA `CLAUDE.md` §4) · 비밀번호 · 토큰 · 서비스 계정 키는 저장소 밖(VM 비밀 저장소 — ERP `CLAUDE.md` §2-8) |

### 5.4 위험 · 대책

| 위험 | 대책 | 남는 것 |
| --- | --- | --- |
| 제안이 쌓임(운영자 손에 달림) | CRM 화면에 '보낼 것 n건 · 가장 오래된 날짜' · 일 마감 4단계 창 밖의 체크리스트 | 빠뜨리면 새 바이어가 ERP 에 늦게 들어감 |
| 키를 옮기다 거래 연결이 끊기거나 엉뚱한 계약에 붙음 · 사람의 연락처 결정이 끊기거나 승인한 초안이 '바이어 연결이 바뀜' · 'ERP 값 지문 바뀜'으로 막힘 | 지금 코드로 한 번 맞추고 애매한 건 사람이 · 옮길 곳(`crm_buyer_links` · `crm_tg_account_contacts` · `crm_erp_buyers/contracts` · 발송 기록 `data.buyer_code` · 지문 v)을 한 트랜잭션에서 · 판을 올리는 날 승인 대기 · 승인됨 초안을 다시 만듦 · 옮긴 수 · 애매한 수를 `erp status` 에 · 지문이 안 맞으면 '연결 확인 필요' | v133 전에 대표 차량이 바뀐 계약은 손으로 |
| 차량 · 고객 id 재사용 | 차량 (id, VIS) · 고객 (K id, createdAt 날짜, 처음 본 code) 지문으로 감지 · 바이어 code 를 보조 키로 | v133 전에는 감지만, 막지 못함 · 고객은 같은 날 재사용(지우고 다시 등록)을 감지하지 못할 수 있음(createdAt 이 날짜뿐) |
| 마감이 오래됨 · 폴더 권한 풀림 | 마감 오래됨 경고(마감일 뒤 영업일 2일 — 경고만인지 막음인지는 Q136) · `exportedAt` · `savedAt` 으로 판정 · 운영 안내(머리글 '권한 확인 필요' 경고 · 마감 전 '폴더 권한 확인 · 점검' · 마감 결과의 JSON 원장 칸) | 운영자가 권한을 다시 허용해야 다시 돎 — 일 마감은 권한을 묻지 않아 마감 사본도 같이 멈춤 |
| 원장 전체를 내려받음 | 메모리에서만 · 축소 공유 파일(v133 ⑥) + 원래 폴더 공유 끊기 | 축소 파일이 없는 날은 직전 거울 + '마감 오래됨' 경고(전체로 돌아가는 길을 남기면 서비스 계정의 원장 전체 읽기 권한이 남음) |
| 제안에 개인정보 | Q133 결정 전에는 안 만듦 · 복사 · 붙여넣기(파일을 안 남김) · 내부용 표기 | ERP 에 연락처가 들어감(같은 회사 내부 시스템이라는 전제) |
| 입금 필터를 recv 로 바꾸면 최근 입금일 · 문구 값이 바뀌어 ERP 값 지문이 달라짐 → 이미 승인한 초안이 막힐 수 있음 | 판을 올리는 날 승인 대기 초안을 확인하고 다시 만듦 | — |
| 규정집과 실제 HTML 의 어긋남(머리 버전 셋 · 대차 위치 — D-8.5 · UI-crm-3 과 달리 HTML 은 고객 상세 · 주소록 · 대차 시험 0건 · 함수 684개) | HTML 오라클(합성 사본, CRM vitest) · pw 시험 · 단계 0 규정집 초안 | 화면 동작(잠금 · 경고)은 오라클이 보지 못함 |
| v133 교체 실패 | JSON 백업 · 같은 origin(RUNBOOK §1 · §2 — 같은 서버 폴더에서 HTML 만 바꿈) · 왕복 시험 · 되돌리기는 RUNBOOK §2-5(이전 HTML, 이관이 돈 판이면 마감 JSON 복원) | `start_ledger.bat` 의 실제 내용(대상 파일 이름)만 미확인 |
| Rust 전환과 겹침 | 계약 셋을 전환 API 계약으로 그대로 씀 | 전환 설계에 proposals 대기열을 더해야 함 |
| 'CRM' 이름이 세 곳 — 직원이 어느 화면이 원본인지 헷갈림 | 문서에서는 'ERP 고객 · 계약 메뉴' · 'CRM(에이전트)' · 'AAA 마킹 엔진'으로 구분 | Q140 |

## 6. 결정할 것

| # | 질문 | 선택지 | 기본값 | 까닭 |
| --- | --- | --- | --- | --- |
| Q128 | 병합 방향 | 가) C 공유 계약 — A 의 크기로 시작(4장) · 나) A 다리만 · 다) B 클라우드 ERP 로 합치기 · 라) 지금 그대로(마감 원장 거울만) | 가) | 두 심사 모두 최고 점수 · ERP 를 바꾸지 않고 CRM 부터 · 되돌리기 쉬움 · 클라우드 ERP 뒤에도 어댑터만 바꿈. Q89 '읽기 전용'은 '쓰지 않고 제안만'으로 읽음 |
| Q129 | 확인해 주실 것(사실) | ① g9-crm-drive 에 공유한 폴더가 ERP '클라우드 JSON 폴더' 자체인지 — 하위 · 복사 폴더가 아닌지(Drive 웹에서. ERP 는 실시간 사본과 마감 사본을 같은 폴더에 씀 — R-15.2a ③ · D-1.1) ② `cloudAuto` 가 켜져 있나 · 일 마감 때 'JSON 업로드'를 매일 켜나 · 최근 마감 결과의 JSON 원장 칸이 '완료'인지 ③ (열린 Q127 로 — 여기서 다시 묻지 않음) ④ 원장 JSON 파일 크기(MB) ⑤ `start_ledger.bat` 의 대상 파일 이름(주소 · origin 은 RUNBOOK §1 · §2) ⑥ 같은 원장을 다른 PC · 브라우저에서도 여나 ⑦ (열린 Q97 로 — 여기서 다시 묻지 않음) ⑧ g9-crm VM 에 설치된 판(`sudo g9crm version` 또는 `status` 의 `[키트]` 줄 · `.kit_version`) — 0.12.x 전이면 판매자 계좌 거울 · 정형 문구 관문이 없음 | ① · ② · ④ · ⑤ · ⑥ · ⑧ 의 답 전에는 실시간 사본 읽기 · 축소 파일 · v133 교체를 하지 않음(Q127 · Q97 은 그 질문의 기본값대로) | 공유 범위 · 신선도 · 원장 파일 내려받기 상한 64 MiB · 120초(`ERP_DRIVE_MAX_BYTES` — 넘으면 불러오기 실패) · 5분 주기면 전송량 6배 · origin · 덮어쓰기 경합 · 설치 판이 모두 여기에 달림 |
| Q130 | 공용 바이어 키 | 가) ERP 고객 id(K id) + 지문(createdAt 날짜 · 처음 본 code)으로 키를 옮김 — 옮길 곳: `crm_buyer_links` · `crm_tg_account_contacts` · `crm_erp_buyers/contracts` · 발송 기록 `data.buyer_code` · 지문 v 올림(한 트랜잭션) · 나) 바이어 코드 유지 | 가) | 코드는 바뀌고 병합되며, 코드를 바꿀 때 옛 코드가 별칭으로 남는지 규정집에 없음 · 지금도 별칭이 남는 이름 변경은 손 연결이 따라감(`buyers/link.ts`) — 별칭 없이 바뀌거나 병합될 때만 끊김 · K id 도 최대값+1 이고 createdAt 은 날짜뿐이라 지문이 필요 |
| Q131 | 계약 고정 키 | 가) v133 에서 `ctDoc.uid` 를 처음 만들 때 한 번 찍음 — 그 전에는 대표 vid + `ctDoc.createdAt` 지문, 보관 계약은 `ctArch.id` · 나) 계약서 번호 유지(P/I 연결 불가 · 번호가 바뀌면 끊김 그대로) | 가) | 계약서 번호는 다시 매기고 지워짐(R-13.5) · 입금된 P/I 거래를 걸 수 있게 됨(입금 전 P/I 는 Q137 의 P/I 줄을 들일 때만) · 다중 P/I(R-13.10)로 합쳐진 P/I 는 `replaced_uids` 로 따라감 |
| Q132 | ERP v133 범위 | ① `ctDoc.uid`(다중 P/I 대체 때 옛 uid 보관) ② 페이로드 `app_build` ③ id 재사용 막기 ④ [CRM 제안] 창 ⑤ 판매자 SWIFT ⑥ 축소 공유 파일(일 마감 업로드 옵션 안 체크 · 별도 폴더) ⑦ P/I 도 Drive 에(Q123 — R-13.7 변경) ⑧ 계약서 업로드 뒤 마감 사본 다시 쓰기(R-15.2a ③ 순서 — 마감 사본의 `ctDoc.drive` 를 그 마감 것으로) · 또는 v133 을 하지 않음 | ①~⑥(④ 는 Q133 이 다) 이면 넣지 않음) · ⑦ 은 Q123 이 가) 이면 v133 에 함께(규정집 R-13.7 먼저), 아니면 뺌 · ⑧ 은 선택 | ①~③ 은 작고 키 문제를 뿌리에서 풂 · ④ 는 이미 있는 함수를 씀 · ⑥ 을 켜면 CRM 은 그 폴더만 보고(원래 폴더 공유는 끊음), 파일이 없는 날은 직전 거울을 두고 '마감 오래됨' 경고만 — 전체 원장으로 돌아가는 길을 남기면 Q90 이점은 부분적 · ⑦ 은 계약서 규칙 변경(R-13.7)이라 규정집 먼저 — Q123 기본값 가) 를 실을 ERP 판이 v133 뿐 |
| Q133 | CRM → ERP 제안 길을 열지 · 범위(열린 Q79 ④ — ERP 로 보낼 값의 범위 — 에 답하는 일. 지금 피드는 ④ 가 정해지기 전이라 개인정보를 뺐음(ERP_INTERFACE §6) — ERP 가 같은 회사의 로컬 앱으로 확인됐으니 Q79 ① · ④ 를 함께 닫음. 이름 · 전화 · @username 이 ERP 로 감) | 가) 연락처 갱신 + 새 바이어 · 나) 가) + 거래 ↔ 계약 연결 · P/I 작성 요청 · 진행 목록 · 다) 열지 않음 — CRM 화면에 목록만, 운영자가 보고 ERP 에 손으로 | v133 전에는 다), v133 뒤 가) | ERP 는 같은 회사의 내부 시스템이고 운영자가 미리 보고 체크해서만 반영함 · P/I 는 ERP 계약서 창에서 만드는 일이라 요청 목록의 실익은 써 본 뒤 |
| Q134 | 제안 전달 통로 | 가) 복사 · 붙여넣기 · 나) 파일 받기(.json — PC 에 남음) · 다) Drive '보낼 함'(g9-crm-drive 쓰기 권한 + 서비스 계정 저장 용량 → Workspace 공유 드라이브, ERP 가 시작 때 읽는 패치가 하나 더) | 가)(나)는 Apps Script 에서 막히지 않을 때 보조) | Drive 쓰기 권한을 새로 주지 않음 · 흔적이 가장 적음 |
| Q135 | ERP 내장 주소록 업데이트(`PENDING_CONTACTS`) | 가) CRM 연락처 제안으로 대체(상수는 새 빌드로만 바뀌고 만드는 절차가 저장소에 없음) · 나) 둘 다 둠. 그리고 상수의 출처 · 갱신 방식을 알려 주세요 | 나) — 단계 5 뒤 제안 왕복을 2주 써 본 뒤 가) | 운영자가 정한 방식이라 바꾸려면 결정이 필요 · 상수의 출처를 모름 |
| Q136 | 신선도 | 가) 마감 원장만(Q88) + 마감 오래됨 경고(마감일 뒤 영업일 2일 — R-22.2 공휴일 포함) · 나) 실시간 사본도 화면 참고용 '미마감'으로(정형 문구 · 관문은 마감본만) · 다) 낮에 마감 저장을 한 번 더. 그리고 그 경고가 T03~T09 에서 '경고만(승인 카드에 표시) · 막지 않음'인지 '막음'인지 | 가) · 경고만 — Q129 ① · ④ 확인 뒤 나) | 실시간 사본은 반쯤 쓰인 파일 · 마감 전 값 · 원장 전체를 자주 내려받음 · 폴더 권한이 풀리면 알림 없이 멈춤(머리글 경고만 — 일 마감은 권한을 묻지 않아 마감 사본도 같음) · ERP 는 마감일을 건너뛸 수 있어(R-15.1) 달력 2일이면 주말 · 연휴 뒤 늘 걸리고, 막는 쪽이면 월요일 오전 T03~T09 가 멈춤 |
| Q137 | 재고 복귀 파기 · 입금 전 P/I · 말소일 · 파일 위치를 거울에(Q90 확장) | 가) 들임 — ctArch(id · date · why · no · customer · createdAt · vids — vins · html · doc · 금액은 뺌) → '파기(재고 복귀)'(저장 모양: 별도 표 — 보관 계약 id PK + vids[] + buyer 키 — 또는 `crm_erp_contracts` PK 를 (contract_uid, erp_vid)로 바꾸며 close_kind · status CHECK · `ErpCloseKind` 를 고치는 마이그레이션) + 두 파기 모두 그 거래에 '취소' 제안 · 미판매 차량 중 `ctDoc.type=PI` 인 대표 · 포함 차량을 P/I 줄로 · 말소일 → 단계 14 제안 · `ctDoc.drive`(name · root · mf — 힌트, 발송 전 폴더 다시 확인) · 나) 지금 그대로 | 가) | 거울에서 계약이 사라지는 틈 · 지금 표는 차량 한 대에 한 줄(PK erp_vid)이라 보관 계약 줄이 그 차량의 지금 계약 · 다른 보관 계약과 겹침 · 입금 전 P/I(Q100 당일 P/I)는 거울에 없음 · 단계 14 제안 불가 · 0.13.0 의 파일 찾기 |
| Q138 | 판매자 SWIFT(Q127 과 함께) | 가) ERP 판매자 정보에 SWIFT 칸(v133 · D-7.1) · 나) CRM T04 에서 SWIFT 줄을 뺌 | 가) | v132 에 칸이 없어 거울 값이 늘 비어 있음 |
| Q139 | CRM 거울 보강을 어느 판에 | 가) 계약서 발송에 꼭 필요한 것(VIS · `ctDoc.drive` · 계약 지문)은 0.13.0 에, 나머지(키 · restocked · 신선도 · 어댑터)는 새 판 · 나) 모두 0.14.0(사진 앨범) 뒤 새 판 · 다) 모두 0.13.0 에 | 가) — 새 판 번호는 결정 뒤 | 0.13.0 이 VIS 를 어차피 더함 · 0.13.0 · 0.14.0 의 번호와 범위는 그대로 |
| Q140 | 'CRM' 이라는 이름(세 곳) | 가) ERP 메뉴를 '고객 · 계약'으로(v133 화면 문구 · 규정집 01 · R-05.1 · ERP `CLAUDE.md` §2-6 '종결은 CRM › 계약서 관리'도 고침) · 나) ERP 는 그대로 두고 문서에서만 'ERP 고객 · 계약 메뉴' · 'CRM(에이전트)' · 'AAA 마킹 엔진'으로 구분 | 나) — 클라우드 ERP 때 가) | 운영자가 정한 운영 규칙의 문구이고 기능은 같음 · v133 을 작게 |
| Q141 | 클라우드 ERP 전환(2026-09-22 결정) | 가) 그대로(Rust) — 시점을 알려 주시면 v133 을 거기에 맞춤(곧 시작이면 ①~③ 만) · 나) 언어를 CRM 과 같은 TS 로 · 다) 미룸 — C 로 운영 | 가) · 시점이 정해지지 않았으면 C 로 운영 | 결정 기록은 Rust · 코드는 아직 0 · 계약 셋은 어느 쪽이든 그대로 씀 |
| Q142 | 클라우드 ERP 를 둘 곳 · DB · 직원 접속 | 가) CRM GCP 프로젝트의 VPC 안 별도 VM · 별도 DB — 통로는 VPC 안 HTTPS 또는 MQ vhost `/erp` · 나) g9-crm VM · 같은 PostgreSQL(안 B) · 다) ERP 결정 #1 대로 다른 계정의 클라우드. 직원 접속: 공개 443 · IAP 등 공개하지 않는 길 | 가) · 직원 접속은 공개 443 없는 길 | 회계 원장을 웹훅 받는 VM 과 떼어 놓음 · Q53 W2′ · D5 그대로 · 같은 프로젝트라 IAM Credentials · MQ 를 함께 씀 · 가) 는 ERP 결정 #1(호스팅: 개인 계정의 클라우드 VM 1대 · Docker Compose — HANDOVER §3 '바꾸지 않는다')을 바꿈 — 소유자 결정 필요 |
| Q143 | 벡터 · 추천 | 가) ERP 설계의 코드북 v1.0.0(384차원) · 외부 임베딩 API 안을 버리고 AAA v6 공간(CRM vector(576))으로 · `recommend_stock` 은 CRM 쪽 · 미판매 재고 목록(원가 제외)은 클라우드 ERP 때 들임 · 나) 가) + 재고 목록을 지금 거울에 · 다) ERP 설계대로 따로 | 가)(소유자 확인 뒤) | 같은 차를 두 벡터 공간에 두면 결과가 다름 · 경매 데이터는 외부 API 로 보내지 않음(AAA §4) · 가) 는 ERP 결정 #5(코드북 v1.0.0 채택 — HANDOVER §3 '바꾸지 않는다', 12장 '임베딩 모델은 바꾸지 않는다')를 바꾸는 결정 — 기본값을 고르기 전에 소유자 확인 필요 |

## 7. 확인하지 못한 것

- 실제 VM(g9-crm)에서 ERP Drive 불러오기가 켜져 있는지, 지금 거울의 마감 날짜 · 건수 · 실패 여부 — 이 세션은 VM 에 닿지 못함. 운영 DB 의 `erp_ref` 가 걸린 거래 수 · 바이어 연결 수(phone · tg_contact · manual) · 애매한 번호 수도 모름. g9-crm VM 에 설치된 키트 판도 모름(저장소는 0.12.2 — 0.12.x 전이면 판매자 계좌 거울 · 정형 문구 관문이 없음, Q129 ⑧).
- 공유 폴더가 클라우드 JSON 폴더 자체인지(ERP 는 두 사본을 같은 폴더에 씀 — R-15.2a ③ · D-1.1. 그렇다면 서비스 계정은 실시간 사본도 읽을 수 있음) · `cloudAuto` 값 · 일 마감 때 JSON 업로드를 켜는 빈도 · 원장 JSON 크기(Q129).
- Drive for desktop 의 동기화 지연, `createWritable` 임시 파일(`.crswap`)이 동기화되는지 — CRM 이 반쯤 쓰인 파일을 읽을 수 있는지가 여기에 달림.
- 실제 원장에 `settings.seller` 가 있는지(Q127) · Q97(ERP 미수 ↔ CRM 미수) · recv=false 이면서 cut 도 아닌 입금 전표가 실제로 있는지.
- R-21.1 에서 바이어 코드만 바꿀 때(병합이 아닐 때) 옛 코드가 aliases 에 남는지 — 규정집에는 병합의 별칭만 있고 코드는 읽지 않음.
- `ctDoc` 가 P/I → 정식 전환 · 대표 차량이 바뀔 때 같은 객체(같은 `createdAt`)로 남는지 — 계약 지문의 전제. 대표 차량이 계약에서 빠지거나 바뀌는 경우의 처리도 규정집에서 확인하지 못함.
- R-13.10 다중 P/I: 자기 P/I 를 가진 대표 차량이 다른 P/I 에 포함되면 그 P/I 는 `ctDocPrev[]`(최근 3개)로 옮겨지고 문서에서 지워짐 — 거기 걸린 거래의 계약 키가 거울에서 사라지는 경우가 실제로 얼마나 있는지, v133 ① 의 옛 uid 보관(`replaced_uids`)으로 충분한지.
- 차량 · 고객 id 재사용(마지막 레코드를 지운 뒤 최대값+1)이 실제로 일어나는지.
- 일 마감을 취소하면 이미 올라간 마감 사본을 지우는지, 같은 날짜로 다시 마감하면 덮어쓰는지 — 규정집에 없음.
- 바이어 대차(`buyerLedgerRows`)의 청구 시점 · 산식, 파기 · 재고 복귀 건의 처리 — 규정집 · 시험 모두 없음.
- `PENDING_CONTACTS` · `PENDING_IMPORTS` 의 출처 · 생성 절차 · 갱신 방식, 주소록 매칭이 phone · messenger 중 어디를 쓰는지(값은 열지 않음) · `openContactUpdate` 의 status · alts · orig · score 처리(식별자만 확인) — 특히 연락처 제안 행의 status 처리로 새 고객이 생기는지(함수 안에 새 고객 등록이 있음), 이 경로가 R-21.1 이름 형식 · 중복 검사를 거치는지.
- 고객 `messenger` 칸에 실제로 무엇이 들어 있는지(형식 규칙 없음).
- `start_ledger.bat` 은 저장소에 없음 — RUNBOOK §1 · §2 절차상 같은 서버 폴더(localhost:8080)에서 HTML 만 바꾸므로 origin 은 유지(실제 bat 의 대상 파일 이름만 미확인).
- 같은 원장을 여러 기기 · 브라우저에서 여는지 — 그렇다면 시작 때 `savedAt` 비교와 자동 업로드 사이에 덮어쓰기 경합.
- `SCRAPERS` 북마클릿 · 수집 허브가 지금도 쓰이는지(AAA 로 대체됐는지) · 헤이딜러 매입분은 전환 뒤 누가 수집하는지.
- 클라우드 ERP: Rust 전면 전환을 지금도 유지하는지 · 착수 시점 · VM 을 둘 클라우드와 계정 · bidbook-api 위치(ERP PRD §7) · Google OIDC 가 확정인지(PRD #8 은 확정, 전환 검토는 대안) · 도메인 · 직원 계정 수 · 현장 기기.
- 서비스 계정의 Drive 저장 용량 · Workspace 외부 공유 제한이 서비스 계정 업로드 · '편집자' 공유를 막는지(기억 — 확인 필요).
- 코드 사실 가운데 일부는 심사 단계의 식별자 확인에만 기댐: `openCustomerForm(id)` 의 인자 · `cloudPerm(false)` 복원(`patch112.py` 64-71행에서 확인) · ctArch 상한 20건 · 복원 때 항목 삭제(`ctArchRestore`, 03-데이터 D-2.1).

## 출처

- ERP(읽기 전용 — 앱 HTML 은 `grep -o` 식별자만): `/home/user/automotive-erp/CLAUDE.md` §1 · §2 · `docs/spec/00-개요.md`(§2.1 · §2.2 · §4 · §6 · 머리 v132) · `docs/spec/README.md`(기준 코드 v130) · `docs/spec/01-화면UI.md`(§3.6 UI-crm-1~6 · UI-M-24 · UI-M-29 · UI-M-30 · UI-M-37 · UI-M-39) · `docs/spec/02-업무규칙.md`(머리 v126 · R-01.3 · R-04 · R-05.1 · R-05.2 · R-05.4 · R-05.11 · R-05.12 · R-05.14 · R-05.16 · R-06.3~R-06.6 · R-08 · R-09 · R-12.1 · R-12.2 · R-12.6 · R-12.8 · R-12.9 · R-13.2~R-13.10 · R-14 · R-15.1~R-15.5 · R-15.2a · R-15.8 · R-17 · R-21.1~R-21.3 · R-23.1~R-23.6 · R-24.1 · R-24.3 · R-05.5 · R-13.1 · R-22.2) · `docs/spec/03-데이터.md`(D-1.1 · D-1.2 · D-2.1(`ctClose` · `ctArch` 85-86행) · D-2.3 · D-2.4 · D-2.5 · D-2.6(`ctDoc` 필드 이름) · D-2.7 · D-2.7b · D-3 · D-7.1 · D-7.2 · D-7.4 · D-8.1~D-8.6 · D-9) · `docs/design/10-경영관리원장.md`(§2.1 · §4.1~§4.5) · `11-객체인스턴스·인터페이스.md`(§1.3 · §2 · §4.2 · §4.3 · §5 · §7) · `12-벡터코드북적용.md`(머리 · §5 · §6) · `schema.sql`(ledger 27 · bidbook 5 테이블, `ledger.customer` · `ledger.file` · `ledger.outbox` · `ledger.app_user`) · `docs/review/TS-Rust-클라우드-웹앱-전환-검토.md`(§1 · §2-1 · §2-2 · §3 · §4 · §6 · §7) · `docs/PRD.md`(§0 · §1 · §3 · §5 · §6 · §7) · `docs/ARCHITECTURE.md`(§1~§6) · `docs/HANDOVER.md`(§1 · §3 · §4 · §5-2 · §6) · `docs/RUNBOOK.md`(§1 · §2 · 부록 배포 기록) · `docs/CHANGELOG.md`(머리) · `legacy/tools/{patch_template.py, check_syntax.py, serve.sh}` · `legacy/tools/patches/{patch.py, patch99.py, patch111.py, patch112.py, patch123.py, patch125.py, patch130.py}` · `legacy/tests/{pw17,pw29,pw30,pw43}.mjs` · `legacy/tests/*.mjs` grep(`adoptState` 0건 · `collectEvents` → pw16 · pw37 · pw42 · pw44 · pw48) · `run-regression.sh`(ALL 목록) · `legacy/app/재고관리대장_G9_132.html`(식별자만 — `STORE_KEY` · `jsonAutoPayload` · `cloudSchedulePush` · `cloudPerm` · `openContactUpdate` · `openCustomerForm` · `buyerLedgerRows` · `PENDING_CONTACTS` 키 이름 · `SCRAPERS` · `fetch(` 위치 · swift 0건 · `APP_VER` 0건 · `runDayClose` 안 `opts.cloud` → `opts.drive` 순서 · `markUploaded` · `renderCustomerContracts` · `buyerLedgerExport` · `deleteCustomer` · `createdAt:TODAY` · `adoptState` · `collectEvents` · `const SELLER_DEF` · `const DRIVE_DEF2`). git: 커밋 `ac52b77` 하나.
- CRM: `PRD.md` v1.33(§3 D5 · R13 · D25(Q88~Q95) · D28 · 1905행 '2차(만들지 않음)' · §12 Q53 · Q97 · Q100 · Q123 · Q127 · X1~X7) · `packages/agent/src/erp/{drive.ts(1-41, 216-240), sync.ts(머리 · 167), ledger.ts(7-46, 84-113, 310-330, 361-404, 437-447, 470-488, 496-608), buyers.ts(9-25, 93-118, 151-180), feed.ts(1-22, 260-267)}` · `buyers/link.ts`(1-35, 65-67) · `storage/migrations.ts`(18, 119, 291-306, 443-493, 601-661, 796-811) · `storage/deals.ts`(13-46) · `cloud/customers.ts`(23-27, 366-426) · `cloud/bridge.ts`(1633-1652) · `cloud/buyers.ts`(1-47) · `messages/templates.ts`(78-92) · `messages/gates.ts`(16-35, 540-559) · `messages/templates.ts`(462-478) · `v6/approvals.ts`(15-25, 82, 165-195) · `telegram/user/sender.ts`(336, 370) · `cloud/VERSION` · `cloud/g9crm`(status `[키트]` · version) · `cloud/apps_script/Index.html`(2035, 3249) · `cloud/README.md`(19장 · 436-481) · `docs/ERP_INTERFACE.md`(§1~§7, §6 표) · `docs/BUYER_LINK_REVIEW.md`(§2 · §4.1 · §10) · `docs/FILE_PHOTO_DM_REVIEW.md`(11장 — 0.13.0 · 0.14.0 · ERP 계약서 파일 규칙) · `docs/VM_COMMANDS.md`(118-127, 174).
- AAA: `/home/user/auto_auction_analysis/CLAUDE.md`(§2 `collector/src/crm` · §3 DB 계정 `g9_crm` · §4 외부 API 금지) · `vectorbook/used_car_vector_codebook_v1.json` · `_v6.json`(meta.version).
- 심사: 세 설계안(다리 · 클라우드 ERP 합치기 · 공유 계약)과 두 심사(점수 · 짚은 점 · 접목할 것)는 이 검토 작업 안에서 만든 것 — 3.3 에 요약.
