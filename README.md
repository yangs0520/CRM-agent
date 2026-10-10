# CRM-agent

중고차 수출(오토옥션 소싱) 비즈니스를 위한 CRM 에이전트입니다. 고객을 프로파일링하고, AUTO AUCTION ANALYSIS 의 차량 군집과 매칭하고, 고객 문의(INQUIRY)로 차량을 검색해 전송하며, 결과를 피드백 루프로 학습합니다. 제품 요구사항: [PRD.md](PRD.md).

- **구현:** TypeScript(Node 22) 하나입니다. 처음의 Python 구현은 PRD Q21·Q23 결정으로 지웠습니다.
- **입력:** METHOD 1~4 는 VECTORBOOK v6 입력(PRD §3 R6)을 씁니다. 차량은 v6 lot 벡터·노드를 그대로 쓰고, 차량 군집은 v6 D 노드입니다. 고객은 차량 벡터 집계에 고객 블록을 더합니다.
- **연동 기준 버전:** AUTO AUCTION ANALYSIS **코드북 6.0.0 · 인코더 enc-2.1.0** → 첫 벡터 릴리스 `vr-6.0.0-e1`(PRD §3 D7).

```
                 ┌──────────────────────────── FEEDBACK LOOP (METHOD 4) ─────────────────────────────┐
                 │  outcome → score ∈ [-1, 1] → 선호 벡터 이동 · 고객 클러스터 × D 노드 affinity · lot boost │
                 ▼                                                                                    │
 CRM 고객 기록 ──► METHOD 1 PROFILING ──► 고객 선호(v6 576, release_id) ⊕ 고객 블록 ──► 고객 클러스터 ─┐│
 (문의·구매·피드백)     ▲ 문의 T (임베더 사이드카)                                               ▼│
 AUTO AUCTION ANALYSIS ── X5 (lot 벡터·노드) ──► 차량 군집 = v6 D 노드 ──────────────► METHOD 2 MATCHING │
                                                                                                      │
 고객 INQUIRY ──► 파싱(규칙 · Claude) ──► 질의 T ──X2──► AUTO AUCTION ANALYSIS ──X3──► 제시 가격 · 제약 ──┘
                                        (개인정보 제거)                        ↓ 선호·affinity·boost 재정렬
                                                                      METHOD 3 전송 → 채널 정책 → CRM 승인 → outbox
```

## 구성

| 패키지 | 내용 |
| --- | --- |
| `packages/contracts` (`@crm/contracts`) | 도메인 레코드·설정·전송 계약(X2·X3·X4·X5·매니페스트) zod 스키마, 연동 기준값(`AAA_BASELINE` 등), JSON Schema(`packages/contracts/schemas/`) |
| `packages/encoding` (`@crm/encoding`) | v6 576 배치·가중치 프로필·가중합 점수·가중 공간·블록별 평균·float32 코덱, 인코딩 코어 인터페이스와 임베더 사이드카 클라이언트, 버전 관측(`observeRelease`) |
| `packages/agent` (`@crm/agent`) | METHOD 1~4 · 벡터북 · VECTOR GRAPH(`src/v6`, `src/graph`), 시험 콘솔(`src/trial`) · 시험 웹 페이지(`browser/`), 발송 승인, 제시 가격·견적 통화·제약·고객 메시지·개인정보 제거·문의 파서·관리 화면·PostgreSQL 저장·CLI `crm` |

## METHOD 정의 ↔ 구현

| METHOD | 정의 | 구현 | 핵심 |
| --- | --- | --- | --- |
| **1. PROFILING** | CRM 고객 profiling | `v6/profiling.ts` · `v6/customer-block.ts` · `v6/clustering.ts` | 문의 T ×1.0 · 구매 lot ×2.5 · 반응 lot × 점수 × 학습률(최근성 감쇠)의 블록별 평균 = 고객 선호(v6 576, `release_id`). 고객 블록 `cb1`(국가·채널·언어·등급·예산대·RFM, 576 밖). [가중 선호 ⊕ 고객 블록]에 구면 k-means(시드 고정, silhouette 로 k 선택) |
| (분석) | AUTO AUCTION ANALYSIS | `v6/vehicle-clusters.ts` | 차량 군집 = v6 D 노드(모델·플랫폼). 내용 주소 id 라 재분석해도 같음 |
| **2. MATCHING** | 차량 군집 ↔ 고객 profiling cluster | `v6/matching.ts` | 가중 공간 centroid cosine + λ·학습 보정 |
| **3. TARGETING & SEARCHING** | 문의 → 검색 → 고객 클러스터로 전송 | `v6/targeting.ts` · `v6/channels.ts` | 개인정보를 지운 문의 → 질의 T → X2(적용 가격 = 예산 ÷ 가산 비율, 연식, 주행, 변속기 하나면 `exclude_codes`; R3 조건 `seats`·`options_required`·`color4`·`accident` 필터와 선호 색상 `c_block`·선호 옵션 `o_block` — 있으면 `search` 프로필, `v6/requirements.ts`) → X3 → 제시 가격·제약·R3 조건을 X3 `facts` 로 다시 판정(불일치는 제외, 모르면 "미확인: …" 사유로 남김; 캡·구동·특장은 "not checked") → 선호·affinity·boost 재정렬 → 같은 클러스터 유사 고객 → 채널 정책(등록 어댑터, 24시간 창) → 채널별 전송 + outbox. 한국어·영어가 아니면 영업 담당자에게 |
| **4. FEEDBACK LOOP** | 결과 → 갱신·재클러스터링·지표 | `v6/feedback.ts` | 선호 이동, 고객 클러스터 × D 노드 affinity(EMA), lot boost, 재프로파일링 조건(인코더 릴리스 변경 포함), 리포트 |
| 조율 | | `v6/agent.ts` (`CRMAgent`) | PostgreSQL 위에서 `profile · analyze · match · target · feedback · report · runCycle` |

AUTO AUCTION ANALYSIS 와 임베더는 인터페이스로 연결됩니다(`v6/ports.ts`):

| 인터페이스 | 연결 대상 |
| --- | --- |
| `LotSource` | X5 — PostGraphile 읽기 전용 |
| `SearchClient` | X2 → X3 — RabbitMQ RPC |
| `EmbedderClient` | enc-2.1.0 임베더 사이드카(별도 프로세스) |

enc-2.1.0 에는 아직 RabbitMQ 소비자와 X5 가 없습니다(PRD §3 D8 Q22 ①). 그래서 실제 클라이언트는 인코더 쪽 작업이 끝난 뒤 붙이고, 지금은 시험용 대역(`packages/agent/test/helpers/v6-fixtures.ts`)으로 시험합니다. 대역은 v6 인코더가 아니라 v6 블록 배치에 맞춘 해시 특징입니다.

## 주요 메서드 (벡터북)

```
주요 메서드 1  CLUSTER VECTORIZATION > AUTO AUCTION ANALYSIS > 근거 데이터 호출
               buildBook()  →  K 블록(D 노드) + L 블록(lot)  →  evidence(block_id)
주요 메서드 2  CRM 입력 > Q 블록 변환 > 유사도 블록 그룹 또는 CLUSTER 호출
               toQBlock()  →  Q 블록  →  callBook(q, { mode: "auto" | "group" | "cluster" })
```

블록 이름은 v6 블록과 겹치지 않게 K·L·Q 로 정했습니다(PRD §10).

| 블록 | 무엇 | 벡터 | 근거 데이터 |
| --- | --- | --- | --- |
| K (`K-D:kia/sportage`) | 차량 군집 = v6 D 노드 | 멤버 lot 의 블록별 평균 | 군집 요약(연식·주행·제시 가격 중앙값), 멤버, 대표 lot, 릴리스·인코더 출처 |
| L (`L-<lot_key>`) | lot | v6 576 벡터 | listing, 가격 상태와 제시 가격 근거, 노드 경로, 소속 K 블록 |
| Q (`Q-…`) | CRM 입력(문의 · 자유 텍스트 · 고객 선호) | 질의 T (+ 같은 릴리스의 고객 선호) | 원본 입력, 선호 사용 여부, 고객 클러스터 |

호출 방식은 셋입니다. 유사도는 두 벡터에 모두 있는 블록에 대한 576 가중 점수입니다.
- **group:** 제시 가격이 있고 문의를 만족하는 L 블록을 K 블록별로 묶어 돌려줍니다.
- **cluster:** K 블록을 유사도 + 학습 affinity 순으로 돌려줍니다.
- **auto:** 상위 그룹이 충분히 크면 group 을, 아니면 cluster 를 쓰고 이유를 남깁니다.

`CRMAgent.bookCall()` 은 릴리스가 바뀌었거나, 재분석했거나, 빠진 lot 이 있어 벡터북이 낡았으면 먼저 다시 만듭니다.

## VECTOR GRAPH

METHOD 1~4 를 한 v6 릴리스의 벡터를 가진 property graph 로 표현합니다. 스키마 문서는 [docs/vector_graph_schema.md](docs/vector_graph_schema.md)이고, DDL 은 `schema/vector_graph.cypher`, JSON 은 `schema/vector_graph.schema.json` 입니다(`npm run graph-schema` 로 생성, 시험이 코드와 일치를 확인).

- **노드:** `VectorRelease` · `Customer` · `CustomerProfile`(576 선호) · `CustomerCluster` · `Lot`(576 + T 256) · `VehicleCluster`(D 노드) · `Inquiry` · `Search`(질의 T) · `Dispatch` · `Feedback`
- **관계:** 21종
- **벡터 인덱스:** 6개
- **릴리스 규칙:** 다른 릴리스의 벡터가 섞이면 `validate()` 가 오류를 냅니다.
- **만들기 · 적재:** `CRMAgent.graph()` 로 만들고, `writeJsonl()` 로 내보내거나 `pushToNeo4j()`(선택 의존성 `neo4j-driver`)로 적재합니다.

## 제시 가격 · 관리 화면 (PRD §3 D4)

| 차량 상태 | 적용 가격 | 제시 가격 |
| --- | --- | --- |
| 자사 낙찰 | 낙찰가 | × 가산 비율 |
| 경매 전 | 예측 낙찰가 | × 가산 비율 |
| 유찰 | 희망가(`hope_manwon`) | × 가산 비율 |
| 자사 매입 | 매입가 | × 가산 비율 |
| 타인 낙찰 · 판매 완료 | — | 제시하지 않음 |

- 가산 비율은 기본 1.25(1.00~3.00)이고, 원화 제시 가격은 1만원 단위로 올립니다. 문의 예산은 제시 가격과 비교합니다.
- 고객 메시지에는 제시 가격만 나갑니다.
- 현재 수집기(enc-2.1.0)에는 자사 낙찰 여부·실거래가 종류 칸이 없습니다. 그래서 그 칸이 생길 때까지 AUTO AUCTION ANALYSIS 결과의 낙찰 차·실거래가 차는 제시하지 않습니다(`classifyLotPrice`, PRD §3 D8).
- `crm admin` 이 관리 화면(루프백 전용, Host 검사·CSRF·CSP)을 띄웁니다. 가산 비율 · USD/EUR 환율 · 검색 점수 기준 변경은 `crm_admin_log` 에 남고 다음 검색부터 적용됩니다. 위쪽 메뉴에서 발송 승인 · 메시지 로그로 갑니다. 화면: `docs/admin_screen.png`.

## 차종 범위 · 검색 점수 기준 (요청 4·5)

- **차종 범위.** 문의의 차종(`MODEL_ALIASES` 정식 이름, 앞뒤 일부 일치는 쓰지 않음) · 제조사 · 차급(SUV · 세단 · 경차 · 화물 · 승합 · 쿠페)이 범위입니다. X2 `filters.scope` 로 보내고, X3 결과마다 CRM 이 다시 확인합니다. 차급은 X3 `facts.c`, 없으면 X5 576 벡터의 C 원핫 자리에서 읽고, 둘 다 없으면 범위 밖입니다. 범위 밖 차량은 완화 결과를 포함해 어디에도 추천하지 않습니다(`MODEL_SCOPE`). 완화는 범위 안에서 연식(±1 더) · 주행 · 가격 허용 오차(2배)만 넓힙니다. 별칭 표가 모르는 차종 이름은 `MODEL_UNRESOLVED` — 자동 추천·발송 없이 영업 담당자에게 넘깁니다.
- **검색 점수 기준.** CRM 최종 점수가 아니라 X3 유사도(`search_score`)에 겁니다: 점수 ≥ 절대 기준이고 ≥ 상대 기준 × 같은 문의의 범위 안 1위 점수인 차량만 남고, 나머지는 `BELOW_THRESHOLD` 입니다. 기준은 임베더 지문별(`score_thresholds`)이고, 운영 지문은 보정 전(절대 기준 없음, 상대 0.55)으로 시작합니다. 시험 T 지문은 0.40 · 0.55 입니다. 관리 화면에서 활성 지문(가장 최근 검색의 지문)의 값을 바꿉니다.
- **남는 차량이 없으면** 아무것도 보내지 않고 영업 담당자에게 넘깁니다(FR-6.4): `NO_RESULTS`(범위 안 결과 없음) · `BELOW_THRESHOLD` · `NO_MATCH`(조건에 맞는 차량 없음, 완화 결과는 내부 확인용).

## 발송 승인 · 견적 통화 (PRD §3 D11, Q24)

- **발송 승인.** 경매 출품 차량 정보·사진은 CRM 에서 사람이 승인한 뒤에만 나갑니다. METHOD 3 은 발송 계획을 `pending_approval` 로 저장할 뿐 outbox 에 넣지 않습니다. 관리 화면의 **발송 승인**(`/approvals`)에서 고객에게 갈 문구를 보고 승인자 이름과 함께 승인하면, 같은 트랜잭션에서 outbox 메시지(`dispatch_id`)가 생깁니다. 반려하면 아무것도 보내지 않습니다. 코드에서는 `agent.pendingDispatches()` · `approveDispatch(id, { by })` · `rejectDispatch(id, { by })` 를 씁니다. 사진은 승인 뒤 채널 어댑터가 붙이고, 차량번호는 가립니다(어댑터는 다음 작업).
- **견적 통화.** 원화가 기본입니다. 고객 `quote_currency`(KRW · USD · EUR)를 정하거나, 비어 있으면 문의 통화가 USD · EUR 일 때 그 통화로 견적합니다. 원화 제시 가격 ÷ 환율을 10 단위로 올리고 원화를 함께 적습니다: `€26,950 (₩3,988만)`. 발송 계획은 받는 사람마다 하나이고, 그 사람의 이름·언어·견적 통화로 씁니다. 다른 고객의 이름이나 문의 번호는 들어가지 않습니다(군집의 비슷한 고객에게는 문의 번호 없는 안내문). 기본 환율(USD 1,350 · EUR 1,480)은 예시이니 운영 전에 관리 화면에서 실제 값으로 바꾸세요.

## 시험 콘솔 (시험버전, PRD §3 D10)

AUTO AUCTION ANALYSIS 수집기가 모은 실제 경매 데이터로 METHOD 1~4 · 벡터북 · VECTOR GRAPH 를 돌려 보는 내부 화면입니다. 실제 X2/X3/X5 클라이언트가 생기기 전까지 쓰는 시험버전이고, **아무것도 보내지 않습니다**.

**입력.** 인코더가 경매일마다 버킷 `gs://g9-g9auto-data/norm/` 에 올리는 파일을 로컬 폴더에 복사해 둡니다. VM 안에서는 `/srv/g9/encoder_data/norm` 을 그대로 가리켜도 됩니다.

| 파일 | 필요 | 내용 |
| --- | --- | --- |
| `dashboard_<날짜>.json` | 필수 | 출품·가격(만원)·결과·예측 시세·C 코드·노드 id |
| `lot_norm_<날짜>_6.0.0.jsonl.gz` | 선택 | lot400(T ⊕ N ⊕ S)·32자리 노드 사슬 |
| `nodes_<날짜>_6.0.0.jsonl.gz` | 선택 (lot_norm 과 함께) | 노드 접두 벡터(O 176) — 실제 v6 V·C·O·N·S |

```bash
gcloud storage cp "gs://g9-g9auto-data/norm/dashboard_2026-10-06.json" "gs://g9-g9auto-data/norm/*_2026-10-06_6.0.0.jsonl.gz" ./aaa-norm/
node packages/agent/dist/cli.js --pglite ./crm-db-trial trial --data ./aaa-norm   # http://127.0.0.1:8766 (--date 로 날짜 선택)
```

- **읽는 파일.** 위 세 가지 이름만 엽니다. 차량번호·전체 VIN 이 든 수집기 파일(`출품리스트_*`, `g9live_*`, `archive`)은 이름만 "읽지 않음"으로 보여 줍니다. `ext_lot_id`(오토벨 토큰)·노드 key·`vin10` 은 읽는 순간 버립니다. VIN 은 1~11자리만 상세 화면에 보입니다.
- **가격·결과.** 결과는 `result` 로 판단합니다(낙찰·상담체결 → 낙찰, 유찰, 취소·출품취소 → 취소, 비어 있으면 경매 전). 낙찰 차는 자사 낙찰 여부 칸이 생길 때까지 제시하지 않습니다(PRD §3 D8). 유찰은 희망가, 경매 전은 인코더 예측 시세에 가산 비율을 곱합니다. 시작가는 쓰지 않습니다. 주행·시작가 0 은 미상으로 읽습니다.
- **벡터.** 질의 쪽 arctic-embed 가 없으므로 lot 과 질의 모두 **시험 T**(별칭 정규화 토큰 해시)를 씁니다. lot_norm·nodes 가 있으면 V·C·O·N·S 는 실제 v6 값이고, 없으면 모든 블록이 시험 대체 벡터입니다. 모든 화면 아래에 표시합니다.
- **차량 군집.** VIN 이 없는 출품은 같은 W·D·I 사슬(결측 사슬)을 공유하므로 D 노드 군집에서 뺍니다(`isMissingChainNode`). KOLON 임시 회차(`D<yyyymmdd>`) 중복은 실제 회차만 남깁니다.
- **화면.** 개요 · 출품 차량(필터·제시 판정) · 차량 상세(예측 근거·비슷한 출품) · 문의 시험(METHOD 3 dry run, 메시지 미리보기는 고객 ID로) · 고객·매칭(시험 고객 추가, METHOD 1·2) · 피드백(METHOD 4) · 벡터북 · 그래프 · 설정(가산 비율 · 검색 점수 기준). 관리 화면과 같은 보안(루프백·Host 검사·CSRF·스크립트 없는 CSP)입니다. 시험 상태는 `--pglite` 폴더에만 쌓이고, `CRM_DATABASE_URL` 은 쓰지 않습니다.
- 화면(만든 자료 기준): `docs/trial_lots.png`, `docs/trial_inquiry.png`.

### 시험 웹 페이지 (PRD §3 D11)

서버 없이 브라우저로 여는 HTML 파일 하나입니다. 문의 문자열을 직접 넣어 METHOD 3(파싱 → 개인정보 제거 → 검색 → 제시 가격 · 견적 통화 → 발송 계획 "승인 대기")을 시험합니다.

```bash
npm run build && npm run trial-page     # → packages/agent/dist/crm-trial.html
```

- 기본 자료는 만든 시료(`packages/agent/test/fixtures/aaa`)를 페이지 안에 넣은 것입니다. 상단 **인코더 파일 열기**에서 `dashboard_<날짜>.json`(필수)과 `lot_norm` · `nodes` 를 함께 고르면 실제 수집 데이터로 바뀝니다. 파일은 그 브라우저 안에서만 읽고 올리지 않으며, 수집기 파일은 읽지 않습니다.
- 탭: 문의 시험(언어 · 채널 · 견적 통화 · 국가, 예시 문장, 이전 시험) · 메시지 분류 시험(규칙 분류기로 유형 · 근거 · 신뢰도, 첨부 종류 선택; 저장 · DB · 학습 모델 없음) · 출품 차량(필터 · 상세 · 비슷한 출품) · 설정(가산 비율 · USD/EUR 환율, 그 페이지 안에서만) · 도움말.
- 아무 데도 연결하지 않습니다(CSP `connect-src 'none'`, 스크립트 · 스타일은 해시로만 허용). 승인 · 반려 버튼은 흐름만 보여 줍니다.
- 실제 데이터를 연 화면은 내부 매입 검토용 — 외부 공유 금지입니다. 화면(만든 자료 기준): `docs/trial_page.png`.

## 문의 파싱 · 개인정보

**규칙 파서 (기본, 네트워크 없음).** 한국어·영어에서 다음 값을 뽑습니다:
- 브랜드·모델·연료·차종·변속기
- 연식 · 예산(만원·억·$·k·million) · 주행거리(만km·k km) · 수량 · 목적지

숫자는 두 단계로 읽습니다(PRD §3 D8):
- **표 구분:** 금액·주행거리·수량을 먼저 읽고, 연식은 그 밖에서만 읽습니다. 그래서 "2000만원" 은 연식이 아니고, "2000-3000만원" 은 둘 다 금액입니다.
- **구분자 필터:** 숫자 사이의 ٬ ， ' 와 줄바꿈 없는 공백은 쉼표로 바꿔 읽습니다. 그래서 "150٬000 km" 는 150,000 km 입니다.

**Claude 파서 (선택).** `use_llm` 을 켜면 Claude(`claude-opus-5-5`) 구조화 출력(`beta.messages.parse`)을 씁니다.
- 거절되면 서버측 `fallbacks` 를 적용하고, 그래도 실패하면 규칙 파서로 돌아갑니다.
- **계정 고정 (Q3).** `crm llm-pin --save` 가 키의 SHA-256 지문만 저장하고, 키 자체는 저장하지 않습니다. 지문이 없거나 키가 다르면 켜지지 않습니다. `ANTHROPIC_AUTH_TOKEN` 이 있거나 다른 엔드포인트를 가리켜도 마찬가지입니다.
- **개인정보 제거 (FR-2.1).** Claude 로 보내는 사본과 검색용 질의 T 는 `redactPii()` 를 거칩니다. 이메일·전화·주민/외국인등록번호·카드·차량번호·라벨이 붙은 이름과 VIN 12~17 자리를 지웁니다. 원문은 CRM 데이터베이스에만 남습니다.

## WhatsApp 수신 · 메시지 로그 (요청 1·7·8)

받기만 합니다. 발송 코드는 없고 `WA_SEND_ENABLED` 는 false 여야 합니다.
- **웹훅 `crm wa-webhook`** — 관리 화면과 다른 프로세스, 127.0.0.1 에만 열고 TLS 프록시 뒤에 둡니다. GET 구독 확인, `X-Hub-Signature-256` 을 받은 원본 바이트로 확인(고정 시간 비교, 이전 시크릿으로 교체 기간 지원), 크기 상한 3.5 MiB, `application/json`, WABA · 전화번호 ID 확인 뒤 `crm_wa_inbox` 에 한 줄 넣고 200. DB 오류는 503(Meta 가 7일 동안 다시 보냄). 로그에는 본문 · 질의 문자열 · 번호 · 이름이 없습니다.
- **worker `crm wa-worker`** (`--once` = cron · 시험용) — 수신함을 읽어 고객을 찾거나 등록하고(wa_id · BSUID, 둘이 다른 고객이면 합치지 않고 확인 대상으로), 메시지 로그에 넣고(wamid 로 한 번만), 분류하고(키워드 규칙 + 학습 모델), 24시간 창을 갱신합니다(고객이 보낸 모든 메시지, echo · 이력 제외). 같은 고객의 글은 90초(최대 10분) 동안 모아 차량 조건이 있으면 문의 1건 + outbox(`inquiry_id` 만)로 만듭니다. 수신 거부 키워드는 `crm_consents` 에 남고, 7일 1시간보다 오래된 이벤트는 기록만 하고 적용하지 않습니다.
- **과거 대화** — 공존 `history` 웹훅과 WhatsApp "대화 내보내기" 파일(`crm messages import-export`)은 원래 시각으로 기록하고 문의를 만들지 않습니다.
- **메시지 로그 화면** (`crm admin` → `/messages`, 초안 `docs/ui-drafts/message-log.html`) — 유형별 미처리 타일, GET 필터(분류 · 파일 대상 · 처리 상태 · 채널 · 방향 · 분류 출처 · 기간 · 고객/번호 끝 4자리/단어), 최신순 목록(번호는 `…1234`, 미리보기는 개인정보를 가린 사본, `dir="auto"`). 고객 대화 화면(`/messages/thread`)에만 원문이 보이고, 고객 카드(웹훅에서 추출한 이름 · 국가 · 언어, 번호는 `+998 ••• 0001`, 24시간 창, 수신 동의, 겹치는 식별자) · in/out/echo 말풍선 · 분류 근거 표가 있습니다. 분류 고치기(여러 개, 파일 대상 · 부위, 처리 상태, 담당자 필수, 메모)는 출처 `manual` 로 저장되고 `crm_message_label_log` 에 한 줄 남습니다(담당자가 붙인 수신 거부는 동의 철회로 기록). `Claude 재분류` 버튼은 `use_llm` 과 고정 키 지문이 설정된 경우에만 보이고, 개인정보를 지운 사본만 고정 계정으로 보냅니다. 관리 화면과 같은 보안(루프백 · Host 검사 · CSRF · 스크립트 없는 CSP · 이스케이프). 화면(만든 자료): `docs/message_log.png`.
- **분류 학습** — `export-for-labeling`(개인정보 지운 JSONL) → Claude 세션 · 담당자가 분류 → `import-labels` → `train`(모델은 CRM DB 에만). 환경 변수: `WA_APP_SECRET(_FILE)`, `WA_APP_SECRET_PREVIOUS(_FILE)`, `WA_WEBHOOK_VERIFY_TOKEN(_FILE)`, `WA_WABA_ID`, `WA_PHONE_NUMBER_ID`, `WA_WEBHOOK_PORT`, `WA_WEBHOOK_MAX_BYTES`, `CRM_WA_INGEST_DATABASE_URL`, `WA_INBOX_RETENTION_DAYS`.

## 저장소 (PostgreSQL)

`crm migrate` 가 CRM 전용 PostgreSQL(+ pgvector) 스키마를 만듭니다.

| 마이그레이션 | 표 |
| --- | --- |
| `001_init` — 설정·이력 | `crm_settings`, `crm_admin_log` |
| `001_init` — 원장 | `crm_customers`, `crm_lots`, `crm_inquiries`, `crm_purchases`, `crm_feedback` |
| `001_init` — 전송 | `crm_dispatches`, `crm_outbox`(트랜잭션 outbox, 재시도 백오프) |
| `001_init` — 고객 벡터 | `crm_customer_vectors`(`vector(576)` + `release_id`), `crm_customer_blocks` |
| `002_methods` | `crm_agent_state`(클러스터·매칭·affinity·boost·벡터북), `crm_searches`, 구매·피드백의 `lot_key` |
| `003_dispatch_approval` | `crm_dispatches.status`(승인 대기 · 승인 · 반려) · 승인자 · 시각 · 메모 |
| `004_whatsapp` | `crm_customer_identities`(wa_id · BSUID), `crm_customer_merge_candidates`, `crm_wa_inbox`(웹훅 원문), `crm_messages`(채널 공통 메시지 로그: 방향 in·out·echo, 출처 live·history·import, 분류 · 처리 상태), `crm_message_label_log`, `crm_wa_status_events`, `crm_wa_contacts`(24시간 창), `crm_consents`, `crm_classifier_models` |

고객 벡터는 릴리스별로 저장하고 섞지 않습니다. 인코더 릴리스가 바뀌면 다음 사이클이 새 공간에서 다시 계산합니다.

## 설치 · 빌드 · 시험

```bash
npm ci
npm run build          # tsc -b (contracts → encoding → agent)
npm test               # vitest — 단위 시험, PGlite(프로세스 내 PostgreSQL + pgvector) 위의 저장·에이전트 시험, 골든 비교
npm run schemas        # JSON Schema 다시 생성
npm run graph-schema   # VECTOR GRAPH 참조 파일 다시 생성
npm run trial-page     # 시험 웹 페이지 packages/agent/dist/crm-trial.html (build 뒤)
```

골든 파일(`packages/agent/test/golden/`)은 결정적 모듈(개인정보 제거·파서·제시 가격·금액 형식·제약·`str.title()`·메시지)의 기대 출력입니다. 의도한 변경은 그 폴더의 README 에 적습니다.

## CLI

```bash
# 데이터베이스: 운영은 CRM_DATABASE_URL=postgresql://..., 로컬은 --pglite <dir>
node packages/agent/dist/cli.js --pglite ./crm-db migrate
node packages/agent/dist/cli.js --pglite ./crm-db import-workspace data/sample   # JSON 워크스페이스(샘플)를 옮김
node packages/agent/dist/cli.js --pglite ./crm-db llm-pin --save                 # ANTHROPIC_API_KEY 의 지문만 저장
node packages/agent/dist/cli.js --pglite ./crm-db admin                          # 관리 화면 http://127.0.0.1:8765
node packages/agent/dist/cli.js --pglite ./crm-db-trial trial --data ./aaa-norm   # 시험 콘솔 http://127.0.0.1:8766 (발송 없음)
node packages/agent/dist/cli.js wa-webhook                                       # WhatsApp 웹훅 127.0.0.1:8790 (WA_* 환경 변수)
node packages/agent/dist/cli.js wa-worker [--once]                               # 수신함 → 고객 · 메시지 로그 · 문의
node packages/agent/dist/cli.js --pglite ./crm-db messages import-export --file chat.txt --me "G9 Sales" --customer-phone +15550100001
node packages/agent/dist/cli.js --pglite ./crm-db messages export-for-labeling --out ./private/unlabelled.jsonl
node packages/agent/dist/cli.js --pglite ./crm-db messages import-labels --file ./private/labels.jsonl --source claude-session
node packages/agent/dist/cli.js --pglite ./crm-db messages train --apply
```

METHOD 1~4 의 CLI 명령은 X5·RabbitMQ·임베더 사이드카에 실제로 연결할 수 있게 된 뒤 붙입니다. 그 전에는 `CRMAgent` 를 코드에서 씁니다:

```ts
import { CRMAgent, pgDb } from "@crm/agent";

const agent = new CRMAgent({ db: pgDb(process.env.CRM_DATABASE_URL!), lots, search, embedder }); // X5 · X2/X3 · 사이드카 클라이언트
const cycle = await agent.runCycle();        // 필요하면 METHOD 1 → 분석 → METHOD 2, 새 문의 METHOD 3, 리포트
await agent.feedback({ event_id: "F1", customer_id: "C002", outcome: "quoted", lot_key: "glovis:2026-10-12:5744", created_at: new Date().toISOString() });
const { result } = await agent.bookCall({ source: "text", customer_id: "C002", text: "쏘렌토 디젤 2019년식 이상" });
const graph = await agent.graph();           // VECTOR GRAPH
```

## 설정 (`AgentConfig`, `crm_settings`)

| 영역 | 주요 항목 |
| --- | --- |
| METHOD 1 | `customer_k`(없으면 자동), `k_min`/`k_max`, `seed`, `recency_half_life_days`, `inquiry_weight`, `purchase_weight`, `customer_block_weight`, `weight_profile` |
| METHOD 2 | `affinity_lambda` |
| METHOD 3 | `profile_blend`, `top_vehicles`, `search_k_factor`, `budget_tolerance`, `year_tolerance`, `mileage_tolerance`, `broadcast_to_cluster`, `broadcast_min_similarity`, `max_broadcast_recipients`, `dispatch_relaxed`, `score_thresholds`(관리 화면), `channels`, `channel_window_hours` |
| METHOD 4 | `feedback_lr`, `affinity_beta`, `recluster_new_lot_threshold`, `recluster_feedback_threshold` |
| 벡터북 | `book_group_min_similarity`, `book_group_min_blocks`, `book_group_max_blocks`, `book_representatives`, `book_max_q_blocks` |
| 가격 | `offer_markup`(관리 화면), `offer_price_round`, `currency`, `fx_rates` |
| 파싱 | `use_llm`, `llm_model`, `llm_api_key_env`, `llm_api_key_sha256` |

## 데이터

`data/sample/` 은 샘플 CRM 워크스페이스입니다(해외 딜러 22곳, 차량 80대, 문의 71건, 구매 31건, 피드백 52건). `crm import-workspace` 로 PostgreSQL 에 옮기고, 시험은 이를 v6 대역 lot 과 함께 씁니다.

`packages/agent/test/fixtures/aaa/` 는 AUTO AUCTION ANALYSIS 인코더(enc-2.1.0)에 **만든 행** 25개를 넣어 얻은 파일 형식 시료입니다(실제 경매 데이터 아님). 시험 콘솔 시험과 화면 캡처에 씁니다.

## 로드맵

- X5(PostGraphile) · X2/X3(RabbitMQ RPC) · 임베더 사이드카 실제 클라이언트, METHOD CLI — 인코더 쪽 MQ 소비자·X5 가 생긴 뒤(PRD §11 P0·P1)
- 채널 어댑터(WhatsApp Business · Meta Business Suite · HTML 웹 폼, PRD FR-1.5)와 outbox 발행 worker
- 수집기의 자사 낙찰 여부·실거래가 종류 칸(PRD Q22 ④)이 생기면 자사 낙찰·자사 매입 제시 자동 적용
- 범주 코드(C 칸) 치환(PRD P2), 문자열 번역(잠재 기능, Q20.1)
