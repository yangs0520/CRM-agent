# CRM-agent

중고차 수출(오토옥션 소싱) 비즈니스를 위한 CRM 에이전트. 제품 요구사항(VECTORBOOK v6 연동): [PRD.md](PRD.md).

> **TypeScript 가 기준입니다 (PRD v1.4, Q19 · Q21).** 운영 구현은 `packages/` 의 TypeScript 모노레포입니다 — 아래 [TypeScript](#typescript-운영-구현-전환-중) 절. `crm_agent/` 의 Python 코드는 **동결**되어 더 고치지 않으며, 아직 TypeScript 에 없는 모듈(METHOD 1~4 · 벡터북 · VECTOR GRAPH)을 옮긴 뒤 지웁니다(PRD Q23, §14.6).
고객을 프로파일링하고, 오토옥션 분석으로 만든 차량 클러스터와 매칭하고, 고객 문의(INQUIRY)를 벡터화해 차량을 검색·전송하며, 모든 결과를 피드백 루프로 학습합니다.

```
                 ┌──────────────────────────────── FEEDBACK LOOP (METHOD 4) ────────────────────────────────┐
                 │   outcome(opened/replied/quoted/purchased/rejected/ignored) → score ∈ [-1, 1]            │
                 ▼                                                                                          │
 CRM 고객 데이터 ──► METHOD 1 PROFILING ──► 고객 profile vector + RFM ──► 고객 profiling cluster ─┐          │
 (customers, inquiries,                                                                       │          │
  purchases, feedback)                                                                        ▼          │
                                                                                     METHOD 2 MATCHING   │
 AUTO AUCTION 차량 feed ──► AUTO AUCTION ANALYSIS ──► 차량 cluster (centroid, 가격대, 연식…) ──┘   affinity │
 (vehicles)                                                                                   matrix     │
                                                                                                         │
 고객 INQUIRY ──► VECTORIZATION ──► query vector ──► SEARCH 차량 cluster ──► 차량 ranking ──► DISPATCH ──┘
 (문의 텍스트/구조화)   (profile 혼합)      METHOD 3 TARGETING & SEARCHING        → 고객 profiling cluster 로 출력 정보 전송
```

## METHOD 정의 ↔ 구현

| METHOD | 정의 | 모듈 | 핵심 산출물 |
| --- | --- | --- | --- |
| **1. PROFILING** | CRM 고객 profiling | `crm_agent/profiling.py` | `CustomerProfile` (벡터 + RFM/전환율/선호 브랜드), 고객 `ClusterSet` |
| (분석) | AUTO AUCTION ANALYSIS | `crm_agent/auction.py` | 차량 `ClusterSet` (centroid, 가격 중위값, 연식, 대표 모델, 라벨) |
| **2. MATCHING** | 차량 cluster ↔ 고객 profiling cluster | `crm_agent/matching.py` | `MatchReport` (cosine affinity + 학습된 보정치) |
| **3. TARGETING & SEARCHING** | 문의 입력 → VECTORIZATION → 차량 cluster SEARCH → 고객 cluster 로 출력 전송 | `crm_agent/targeting.py` | `TargetingResult` (검색된 cluster, 차량 ranking, 사유), `Dispatch` (outbox) |
| **4. FEEDBACK LOOP 관리** | 결과 → profile / affinity / 가중치 갱신, 재클러스터링 트리거, 지표 | `crm_agent/feedback.py` | `FeedbackReport` (전환율, precision@k, 추천 액션) |
| 공통 | 벡터 공간 / 클러스터링 / 오케스트레이션 | `vectorize.py`, `clustering.py`, `agent.py` | `FeatureSpace`, spherical k-means, `CRMAgent` |
| **주요 메서드 1·2** | 벡터북: 클러스터 벡터화·근거 데이터 호출, CRM 입력 → T블록 → 유사도 블록 그룹 / CLUSTER 호출 | `crm_agent/vectorbook.py` | `VectorBook` (C·A·T 블록), `Evidence`, `BookCallResult` |
| **VECTOR GRAPH** | METHOD 1~4 를 하나의 벡터 그래프로 | `crm_agent/graph/` | 스키마(노드 10 · 관계 18 · 벡터 인덱스 6), 검증, JSONL 내보내기, Neo4j DDL·적재 |

## TypeScript 운영 구현 (전환 중)

Node 22 · TypeScript 7 (strict) · npm workspaces. 운영 저장소는 CRM 전용 PostgreSQL(+ pgvector) 입니다(PRD §3 D5).

연동 기준 버전: AUTO AUCTION ANALYSIS **코드북 6.0.0 · 인코더 enc-2.1.0** → 첫 벡터 릴리스 `vr-6.0.0-e1` (`AAA_BASELINE`, PRD §3 D7). 버전 차이는 거부하지 않고 경고로만 남깁니다(`observeRelease()`). enc-2.1.0 의 임베더(Python · onnxruntime CPU, 정규화 없음, 문서 배치 32)와 수집기 칸(희망가만 있음)은 `AAA_EMBEDDER_BASELINE` · `AAA_COLLECTOR_FIELDS` 에 적어 두었고, 자사 낙찰 여부·실거래가 종류 칸이 생길 때까지 AUTO AUCTION ANALYSIS 결과의 낙찰 차·실거래가 차는 제시하지 않습니다(`classifyLotPrice()`, PRD §3 D8).

| 패키지 | 내용 |
| --- | --- |
| `packages/contracts` (`@crm/contracts`) | 도메인 레코드·설정·전송 계약(X2·X3·X4·X5·매니페스트) zod 스키마, JSON Schema(`packages/contracts/schemas/`) |
| `packages/encoding` (`@crm/encoding`) | v6 576 배치·가중합 점수·가중 공간·float32 코덱, 인코딩 코어 인터페이스와 임베더 사이드카 클라이언트 |
| `packages/agent` (`@crm/agent`) | 제시 가격·제약 판정·고객 메시지·개인정보 제거·규칙/Claude 파서(계정 고정)·관리 화면·PostgreSQL 저장·CLI `crm` |

```bash
npm ci
npm run build          # tsc -b
npm test               # vitest — Python 골든 비교 포함

# 데이터베이스: 운영은 CRM_DATABASE_URL=postgresql://..., 로컬 체험은 --pglite <dir>
node packages/agent/dist/cli.js --pglite ./crm-db migrate
node packages/agent/dist/cli.js --pglite ./crm-db import-workspace data/sample   # Python 워크스페이스를 한 번 옮김
node packages/agent/dist/cli.js --pglite ./crm-db llm-pin --save                 # ANTHROPIC_API_KEY 의 SHA-256 지문만 저장
node packages/agent/dist/cli.js --pglite ./crm-db admin                          # 관리 화면 http://127.0.0.1:8765
```

**기대 출력(골든).** 정규식·반올림·문자열 위치·`str.title()` 은 Python 판에서 정한 동작을 `packages/agent/src/pyre.ts`·`text.ts`·`money.ts`·`pycase.ts` 가 그대로 지킵니다(PRD §3 R7 '반영 결과'). 골든(`packages/agent/test/golden/`)은 Python 판에서 한 번 내보낸 뒤 TypeScript 가 소유하며, 의도한 변경은 그 폴더 README 에 적습니다(PRD AC-22).

**문의 파서 (PRD §3 D8).** 금액·주행거리·수량을 먼저 읽고 연식은 그 밖에서만 읽습니다("2000만원" 은 연식이 아님). 숫자 사이의 ٬ ， ' 같은 구분자는 쉼표로 바꿔 읽습니다("150٬000 km" = 150,000 km).

**스키마.** `crm migrate` 가 `crm_settings`·`crm_admin_log`·`crm_customers`·`crm_lots`·`crm_inquiries`·`crm_purchases`·`crm_feedback`·`crm_dispatches`·`crm_outbox`·`crm_customer_vectors`(`vector(576)` + `release_id`)·`crm_customer_blocks` 를 만듭니다(PRD §14.2).

## 설치

Python 구현(동결, PRD Q21) — Python 3.10+ / 의존성은 `numpy`, `pydantic` 두 개뿐입니다 (LLM 파싱은 선택).

```bash
pip install -e .            # 핵심
pip install -e ".[llm]"     # + anthropic (자유 텍스트 문의를 Claude 로 구조화)
pip install -e ".[graph]"   # + neo4j 드라이버 (VECTOR GRAPH 를 Neo4j 로 적재)
pip install -e ".[dev]"     # + pytest
```

## 빠른 시작

```bash
# 1) 샘플 워크스페이스 생성 (해외 딜러 22곳, 경매 차량 80대, 문의 71건, 구매 31건, 피드백 52건)
crm-agent -w data/demo init --sample

# 2) METHOD 1 - 고객 프로파일링 + 고객 클러스터
crm-agent -w data/demo profile

# 3) AUTO AUCTION ANALYSIS - 차량 클러스터
crm-agent -w data/demo analyze

# 4) METHOD 2 - 클러스터 매칭
crm-agent -w data/demo match

# 5) METHOD 3 - 대기 중(status=new) 문의 처리: 벡터화 → 검색 → 고객 클러스터로 전송(outbox.jsonl)
crm-agent -w data/demo target --pending
#    자유 텍스트 문의도 바로 처리 (규칙 기반 파서; --llm 을 붙이면 Claude 구조화 출력 사용)
crm-agent -w data/demo target --customer C002 --text "Sorento diesel 2019 or newer under 100,000 km, budget 2500만원, 3 units Almaty"

# 6) METHOD 4 - 결과 피드백 및 리포트
crm-agent -w data/demo feedback --customer C002 --vehicle V0009 --outcome purchased
crm-agent -w data/demo report

# 전체 사이클(재클러스터링 필요 시 1→분석→2, 대기 문의 3, 리포트 4) 한 번에
crm-agent -w data/demo cycle
crm-agent -w data/demo status --json
```

파이썬에서 직접 사용:

```python
from crm_agent import CRMAgent

agent = CRMAgent("data/demo")
agent.profile()                       # METHOD 1
agent.analyze_auction()               # auto auction analysis
agent.match()                         # METHOD 2
inquiry = agent.parse_inquiry("Santa Fe diesel 2018+ under 100,000 km 2500만원", customer_id="C002")
result = agent.target(inquiry)        # METHOD 3  -> result.vehicles, result.dispatch
agent.feedback(customer_id="C002", vehicle_id=result.vehicles[0].vehicle_id, outcome="quoted")  # METHOD 4
print(agent.report().recommendations)
agent.save()
```

## 주요 메서드 (벡터북)

```
주요 메서드 1  CLUSTER VECTORIZATION > AUTO AUCTION ANALYSIS > 벡터북 근거 데이터 호출
               cluster_vectorize()  →  C 블록(차량 클러스터) + A 블록(경매 차량)  →  call_evidence(block_id)
주요 메서드 2  CRM 입력 데이터 > 벡터북 T블록 변환 > AUTO AUCTION ANALYSIS 유사도 블록 그룹 또는 CLUSTER 호출
               to_t_block(...)  →  T 블록  →  call_blocks(t, mode="auto" | "group" | "cluster")
               crm_call(...) 은 두 단계를 한 번에 실행합니다.
```

벡터북(`crm_agent/vectorbook.py`, 워크스페이스의 `vectorbook.json`)은 블록 단위 벡터 저장소입니다. 모든 블록은 벡터와 함께 근거 데이터를 가지며, 블록 ID 로 언제든 호출할 수 있습니다.

| 블록 | 만드는 곳 | 벡터 | 근거 데이터 |
| --- | --- | --- | --- |
| C (`C-02`) | AUTO AUCTION ANALYSIS 의 차량 클러스터 | 단위 centroid | 클러스터 통계(가격·연식·주행·모델), 멤버 차량, centroid 에 가장 가까운 대표 차량, 분석 실행 이력(provenance) |
| A (`A-V0009`) | 클러스터에 속한 경매 차량 | `FeatureSpace.transform_vehicle` | 차량 스냅샷, 소속 C 블록, centroid 유사도. 호출 시 현재 판매 상태를 함께 반환 |
| T (`T-…`) | CRM 입력: 문의 ID, 자유 텍스트, CRM 레코드(JSON), 또는 고객 ID 만(프로파일) | 문의 벡터 + 고객 프로파일 혼합 (METHOD 3 와 같은 query) | CRM 원본 입력, 파싱 결과, 프로파일 사용 여부·소속 고객 클러스터 |

> **T 블록 정정 (VECTORBOOK v6 기준)** — v6 에서 T 는 **Text 블록**입니다. 차량 정체성 문장을 `arctic-embed-l-v2.0` 으로 임베딩한 256차원 벡터이며 576차원 벡터(V·C·O·T·N·S)의 176–431 칸에 있고, 그래프 노드가 아니라 lot 의 벡터 속성입니다(노드에는 구성원 평균 `t_centroid` 만). 아래 구현의 T 블록은 출처 문서 없이 만든 CRM 쪽 임시 질의 블록이며, 언어 입력 → 임베딩 → T 치환 → AUTO AUCTION ANALYSIS 검색 → 결과 반환 연동 요구사항은 [PRD.md](PRD.md) 에 정리했습니다.

호출 방식 (주요 메서드 2):

* `group` 은 유사도 블록 그룹을 반환합니다. 유사도가 `book_group_min_similarity`(기본 0.6) 이상이고, 지금 판매 가능하며, 문의의 하드 제약(예산·연식·주행·브랜드·차종·연료)을 만족하는 A 블록을 소속 C 블록별로 묶습니다.
* `cluster` 는 centroid 유사도 순으로 C 블록을 반환합니다. METHOD 4 가 학습한 affinity 가산점과, 각 클러스터에서 조건을 만족하는 차량 수(`eligible`)를 함께 보여줍니다.
* `auto`(기본)는 상위 그룹의 A 블록이 `book_group_min_blocks`(기본 2) 개 이상이면 group 을, 아니면 cluster 호출로 대체하고 그 이유를 `reason` 에 남깁니다.

벡터북은 자신이 만들어진 FeatureSpace 를 함께 저장하므로 T 블록은 항상 같은 좌표계에서 비교됩니다. 피드백으로 가중치가 바뀌거나, 경매 분석을 다시 돌리거나, 벡터북에 없는 신규 차량이 생기면 결과에 stale 경고가 붙습니다. `--rebuild-if-stale` 또는 `crm-agent cycle` 이 벡터북을 다시 만듭니다.

```bash
crm-agent -w data/demo book build                       # 주요 메서드 1: 클러스터 벡터화 → 벡터북
crm-agent -w data/demo book evidence C-02               # 근거 데이터 호출 (--snapshot: 저장 당시 그대로)
crm-agent -w data/demo book call --customer C002 --text "쏘렌토 디젤 2019년식 이상 주행 10만km 이하 예산 2500만원"
crm-agent -w data/demo book call --record '{"customer_id": "C011", "body_types": ["truck"], "budget_max": 9000000}' --mode cluster
crm-agent -w data/demo book call --customer C010 --mode group      # 고객 프로파일만으로 T 블록
crm-agent -w data/demo book status                      # 블록 수와 stale 여부
```

```python
book = agent.cluster_vectorize()                         # 주요 메서드 1
evidence = agent.call_evidence("C-02")                   # 근거 데이터
result = agent.crm_call(text="Sorento diesel 2019+ 2500만원", customer_id="C002")   # 주요 메서드 2
result.mode_used, result.groups, result.clusters, result.reason
```

## 데이터 (워크스페이스 디렉터리)

| 파일 | 내용 |
| --- | --- |
| `customers.json` | 고객(해외 딜러): id, 국가, 연락 채널, 언어, 티어 |
| `vehicles.json` | 오토옥션 차량: 브랜드/모델/연식/주행/가격/연료/변속기/차종/배기량/경매장/출품번호/상태 |
| `inquiries.json` | 문의: 브랜드·모델 리스트, 연식·예산·주행 범위, 연료/차종, 수량, 목적지, 원문, `status` (`new`→`processed`) |
| `purchases.json` | 구매 이력 |
| `feedback.jsonl` | 피드백 이벤트 (`outcome`, 차량/문의/디스패치 참조) |
| `state.json` | 에이전트 상태: feature space(가중치·어휘·통계), 프로파일, 두 클러스터 집합, 매칭 리포트, 학습된 affinity/boost, 디스패치 로그 |
| `vectorbook.json` | 주요 메서드의 벡터북: 저장 당시 FeatureSpace, C·A 블록과 근거 데이터, 변환된 T 블록 |
| `outbox.jsonl` | METHOD 3 의 "출력 정보 전송" 결과 (수신 고객·채널·메시지). 메일/메신저 연동은 이 파일을 소비하거나 `Dispatcher` 를 교체 |
| `config.json` | `AgentConfig` |

샘플 데이터는 `data/sample/` 에 커밋되어 있고 `python scripts/generate_sample_data.py` 로 재생성합니다.

## 동작 상세

### VECTORIZATION – 하나의 공유 벡터 공간 (`vectorize.py`)
차량과 문의를 **같은** 벡터로 인코딩하므로 문의 → 차량 클러스터 검색, 고객 프로파일(문의·구매 벡터의 평균) → 차량 클러스터 매칭이 모두 cosine 유사도로 동작합니다.

* 수치형(연식, 주행거리, 가격, 배기량): 차량 분포의 중위값 기준 [-1, 1] 로 robust scaling → 0 = "모름/무관"
* 범주형(브랜드, 연료, 변속기, 차종): 차량은 one-hot, 문의는 multi-hot(복수 허용 시 1/n)
* 텍스트(모델명, 태그, 문의 원문): md5 해싱 bag-of-words
* 그룹별 가중치(`price 1.5`, `make 1.5`, `body_type 1.2` …) — 피드백 루프가 조정
* 통화: 문의 예산은 `fx_rates` 로 차량 통화(KRW)로 환산

### METHOD 1 PROFILING (`profiling.py`)
* 프로파일 벡터 = 최근성 감쇠(half-life 90일) 가중 평균 { 문의 벡터 ×1.0, 구매 차량 벡터 ×2.5, 피드백 차량 벡터 × score×lr }
* 행동 지표: 문의/구매 수, 전환율, 평균 예산, 총 구매액, RFM 점수(recency/frequency/monetary), engagement
* 이력 있는 고객을 spherical k-means 로 군집화 (k 자동 선택: silhouette, 단독 클러스터 방지), 라벨 예: `suv diesel | kia,hyundai | ~2019 | high-value`
* 이력 없는 고객은 `cold-start` (문의가 들어오면 METHOD 3 가 가장 가까운 고객 클러스터를 배정)

### AUTO AUCTION ANALYSIS (`auction.py`)
* 판매 가능(`available`/`reserved`) 차량을 군집화, 클러스터별 가격 min/median/max, 연식 범위, 평균 주행, 대표 모델, 경매장 요약
* 신규 출품 차량은 재클러스터링 없이 가장 가까운 클러스터에 즉시 배정(`add_vehicles`), 누적 건수가 임계치를 넘으면 재분석

### METHOD 2 MATCHING (`matching.py`)
* `score(cc, vc) = cos(centroid_cc, centroid_vc) + λ · learned_adjust[cc:vc]`
* 고객 클러스터별 차량 클러스터 랭킹, 차량 클러스터별 고객 클러스터 랭킹 → 신규 출품 차량의 선제 타게팅(`recommend --vehicle`)

### METHOD 3 TARGETING & SEARCHING (`targeting.py`)
1. 문의 벡터와 고객 프로파일 벡터를 혼합(`profile_blend` 0.3)해 query 생성 — 빈약한 문의를 고객의 평소 선호로 보완
2. 차량 클러스터 검색: cosine + 해당 고객 클러스터와의 학습 affinity 보너스 → 상위 `top_clusters`
3. 클러스터 내 차량 랭킹: 예산·연식·주행·브랜드·차종·연료는 허용오차를 둔 **하드 제약**, 모델명/변속기/피드백 boost 는 가산점, 각 차량에 선택 사유 기록
4. 모든 제약을 만족하는 차량이 없으면 `relaxed` 검색(유사도만)으로 후보 3대를 제시(기본적으로 전송은 하지 않음)
5. DISPATCH: 문의 고객 + 같은 고객 profiling cluster 의 유사 멤버(`broadcast_min_similarity`)에게 한국어/영어 메시지 생성 → `Dispatcher` (기본 `OutboxDispatcher` → `outbox.jsonl`)
   * 메시지의 가격은 **제시 가격 = 적용 가격 × 제시용 가산 비율**(`offer_markup`, 기본 1.25, 1만원 단위 올림)만 표시합니다. 적용 가격은 차량 상태(`auction_result`)로 정합니다: 자사 낙찰 = 낙찰가, 경매 전 = 예측 낙찰가(`price`), 유찰 = 희망가(`reserve_price`), 자사 매입(경매 밖) = 매입가(`transaction_price`). 타인 낙찰·판매 완료 차량은 제시하지 않습니다. 희망가와 자사 낙찰 여부는 수집기가 확인합니다. 예산도 제시 가격과 비교합니다. 시작가·낙찰가 원값은 보내지 않습니다(PRD D4).
   * 가산 비율은 관리 화면에서 바꿉니다: `crm-agent -w <ws> admin` → http://127.0.0.1:8765 ([화면](docs/admin_screen.png)). 1.00~3.00 만 허용하고, 변경자·메모와 함께 `admin_log.jsonl` 에 남습니다. 화면은 루프백 주소에만 열리며(다른 곳에서는 SSH 터널), 실행 중인 에이전트는 다음 검색 전에 새 값을 읽고 옛 값으로 덮어쓰지 않습니다.

### METHOD 4 FEEDBACK LOOP (`feedback.py`)
| 이벤트 → score | 갱신 대상 |
| --- | --- |
| purchased +1.0 / quoted +0.6 / replied +0.4 / opened +0.1 / sent 0 / ignored −0.2 / rejected −0.6 | ① 고객 프로파일 벡터(차량 방향으로 이동/이탈, 클러스터 재배정) ② 고객×차량 클러스터 affinity (EMA) ③ 차량별 boost (반복 거절 차량 강등) ④ 벡터 공간 가중치(일치한 feature 그룹 강화/약화, [0.2, 3.0] 범위) |

* 저장된 프로파일/centroid 는 가중치 변경 즉시 재가중되어 일관성 유지, 재클러스터링은 `needs_recluster()` 가 판단 (신규 차량 수, 피드백 수, 가중치 drift 20%)
* `report()`: outcome 분포, positive/reply/conversion rate, 디스패치 precision@k, 클러스터별 성과, 추천 액션("클러스터 5 를 고객 클러스터 1 에 promote" 등)

## VECTOR GRAPH schema

METHOD 정의를 하나의 property graph 로 옮긴 스키마입니다. 전체 명세(다이어그램, 속성표, Neo4j DDL, METHOD 별 Cypher 예시)는 [`docs/vector_graph_schema.md`](docs/vector_graph_schema.md) 에 있고, 정의 원본은 `crm_agent/graph/schema.py` 입니다.

```
METHOD 1  (Customer)-[:HAS_PROFILE]->(CustomerProfile◆)-[:IN_CLUSTER]->(CustomerCluster◆)
AUCTION   (Vehicle◆)-[:IN_CLUSTER]->(VehicleCluster◆),  (Vehicle)-[:SIMILAR_TO]->(Vehicle)
METHOD 2  (CustomerCluster)-[:MATCHES {base_similarity, learned_adjustment⟳, score⟳, rank}]->(VehicleCluster)
METHOD 3  (Customer)-[:MADE]->(Inquiry◆)-[:HAS_SEARCH]->(Search◆)-[:HIT]->(VehicleCluster)
          (Search)-[:RANKED]->(Vehicle),  (Search)-[:PRODUCED]->(Dispatch)-[:SENT_TO]->(Customer)
METHOD 4  (Customer)-[:GAVE]->(Feedback)-[:ABOUT]->(Vehicle),  (Feedback)-[:RESPONDS_TO]->(Dispatch)
◆ embedding: 같은 EmbeddingSpace 좌표, 라벨별 cosine 벡터 인덱스   ⟳ METHOD 4 가 갱신하는 속성
```

* 모든 벡터 노드는 `space_id` 로 `EmbeddingSpace`(차원·그룹 레이아웃·가중치)에 묶이며, 피드백으로 가중치가 바뀐 뒤의 과거 검색 벡터는 stale 경고로 표시됩니다.
* 재클러스터링으로 클러스터 번호가 바뀌므로, 현재 클러스터보다 오래된 검색·전송에는 클러스터 관계를 만들지 않습니다.
* `VectorGraph.validate()` 가 라벨·속성 타입·필수값·벡터 차원·카디널리티·끊어진 관계를 검사합니다.

```bash
crm-agent -w data/demo graph validate                       # 스키마 검증
crm-agent -w data/demo graph export --out data/demo/graph   # nodes.jsonl, edges.jsonl, schema.json, schema.cypher, summary.json
crm-agent -w data/demo graph schema --format cypher         # 워크스페이스 차원으로 Neo4j DDL
NEO4J_PASSWORD=... crm-agent -w data/demo graph push --uri neo4j://localhost:7687 --user neo4j --replace
```

`schema/vector_graph.schema.json`, `schema/vector_graph.cypher`, `docs/vector_graph_schema.md` 는 `python scripts/export_graph_schema.py` 로 생성되며, 테스트가 코드와의 일치를 확인합니다.

## LLM 문의 파싱 (선택)

기본 파서는 규칙 기반(한국어/영어 브랜드·모델·연료·차종·예산(만원/$)·주행(만km)·수량·목적지 추출)이며 네트워크가 필요 없습니다.
`anthropic` 을 설치하고 `--llm`(또는 `AgentConfig.use_llm=True`)을 켜면 `crm_agent/llm.py` 의 `ClaudeInquiryParser` 가 Claude(`claude-opus-5-5`) 구조화 출력(`beta.messages.parse`, `output_format=InquiryExtraction`)으로 문의를 구조화합니다. 안전 분류기 거절 시 서버측 `fallbacks="default"` 가 적용되고, 그래도 실패하면 규칙 기반 파서로 자동 폴백합니다.

**계정 고정 (PRD Q3).** Claude 파싱은 회사 현재 계정의 API 키 하나로만 동작합니다. `crm-agent -w <ws> llm-pin --save` 가 `ANTHROPIC_API_KEY`(또는 `llm_api_key_env` 로 지정한 변수)의 SHA-256 지문만 `llm_api_key_sha256` 에 저장하고, 키 자체는 저장하지 않습니다. 지문이 없거나 키가 다르거나, `ANTHROPIC_AUTH_TOKEN` 이 함께 설정되어 있거나, `ANTHROPIC_BASE_URL` 이 Anthropic API 가 아닌 곳을 가리키면 LLM 파서는 켜지지 않고 규칙 파서만 씁니다.

**개인정보 제거 (PRD FR-2.1).** Claude 로 보내기 전에 `crm_agent/privacy.py` 의 `redact_pii()` 가 이메일·전화번호·주민/외국인등록번호·카드번호·차량번호·라벨이 붙은 소유자·이름을 자리표시자로 바꾸고 VIN 은 1~11 자리만 남깁니다. 차종·연식·예산·주행·수량·목적지는 그대로 둡니다. CRM 원장의 `Inquiry.text` 는 원문을 유지합니다.

## 설정 (`AgentConfig`, `config.json`)

주요 항목: `customer_k` / `vehicle_k` (None = 자동), `k_min`/`k_max`, `recency_half_life_days`, `purchase_weight`, `profile_blend`, `top_clusters`, `top_vehicles`, `budget_tolerance`, `year_tolerance`, `mileage_tolerance`, `broadcast_to_cluster`, `broadcast_min_similarity`, `max_broadcast_recipients`, `dispatch_relaxed`, `feedback_lr`, `affinity_beta`, `affinity_lambda`, `weight_eta`, `recluster_new_vehicle_threshold`, `recluster_feedback_threshold`, `fx_rates`, `offer_markup`(제시용 가산 비율, 기본 1.25, 1.00~3.00 — 관리 화면에서 설정), `offer_price_round`(KRW 1만원 단위 올림), `use_llm`, `llm_model`, `llm_api_key_env`, `llm_api_key_sha256`, 그리고 벡터북용 `book_group_min_similarity`, `book_group_min_blocks`, `book_group_max_blocks`, `book_representatives`, `book_max_t_blocks`.

## 테스트

```bash
pip install -e ".[dev]"
pytest                 # Python 구현 (동결)
npm test               # TypeScript (골든 비교 포함)
```

## 로드맵
* METHOD 1~4 를 v6 벡터·노드 입력으로 TypeScript 재작성 (PRD §3 R6 · §14.6)
* 채널 어댑터(WhatsApp Business · Meta Business Suite · HTML 웹 폼, PRD FR-1.5)와 RabbitMQ outbox 발행 worker
* 경매장 실데이터 수집기(auction feed ingestion) 및 낙찰가 예측 모델
* 임베딩 모델 기반 텍스트 벡터화(현재 md5 해싱) 옵션
* 실제 Neo4j 인스턴스 대상 통합 테스트 (현재 DDL·질의는 Neo4j 공식 Cypher 파서로 구문 검사만 수행)
