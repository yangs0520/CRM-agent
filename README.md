# CRM-agent

> **이 저장소는 동결되었습니다 (2026-11-29).** CRM 의 본 줄기는 `yangs0520/AUTO-Manager` 의 `services/crm` 입니다 — 2026-11-06 에 이 저장소의 `6d2c01f`(키트 0.12.12)를 가져갔고, 키트 `0.12.13` 부터는 그쪽에서 번호를 매깁니다(`services/crm/ORIGIN_MANIFEST.json`). **여기서 키트를 만들어 배포하지 마세요**: 운영은 그쪽 키트(0.12.14 이후 — 매입 차량 카탈로그 · ERP API 원본 · 마이그레이션 `031_erp_api_source` · `032_catalogue`)로 돌고 있어, 이 저장소의 키트는 그 기능을 지우고 마이그레이션 번호가 겹칩니다(여기의 `031_kakao_inbox` ≠ 그쪽의 `031`). `6d2c01f` 뒤에 여기 들어온 것(카카오톡 받기 전용 수신기 · Hosting 중계 규칙 · `wa connect` 허가 확인 재시도 · 2채널 분할 화면)은 AUTO-Manager 의 키트 `0.12.17` 로 옮겼습니다(수신함 마이그레이션은 그쪽에서 `033_kakao_inbox`).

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
| `packages/agent` (`@crm/agent`) | METHOD 1~4 · 벡터북 · VECTOR GRAPH(`src/v6`, `src/graph`), 시험 콘솔(`src/trial`) · 시험 웹 페이지(`browser/`), 발송 승인, 제시 가격·견적 통화·제약·고객 메시지·개인정보 제거·문의 파서(구조 조건 포함)·관리 화면·PostgreSQL 저장·CLI `crm`, WhatsApp 수신(`src/whatsapp`) · 메시지 로그와 분류(`src/messages`), 검색 품질 평가(`src/eval`), AAA MQ 검색(`src/mq`) · X5(`src/x5`), 버킷 다리 · 화면 자료(`src/cloud`), Telegram(`src/telegram`), ERP 거울(`src/erp`) · 바이어 연결(`src/buyers`), 웹 게시 인계(`src/web`) · 웹 시안 — MQ `/studio` · CRM 승인(`src/studio`, 관리 화면 `src/admin/web-drafts.ts`), 정형 문구 · 발송 관문(`src/messages/templates.ts` · `gates.ts`) |

## METHOD 정의 ↔ 구현

| METHOD | 정의 | 구현 | 핵심 |
| --- | --- | --- | --- |
| **1. PROFILING** | CRM 고객 profiling | `v6/profiling.ts` · `v6/customer-block.ts` · `v6/clustering.ts` | 문의 T ×1.0 · 구매 lot ×2.5 · 반응 lot × 점수 × 학습률(최근성 감쇠)의 블록별 평균 = 고객 선호(v6 576, `release_id`). 고객 블록 `cb1`(국가·채널·언어·등급·예산대·RFM, 576 밖). [가중 선호 ⊕ 고객 블록]에 구면 k-means(시드 고정, silhouette 로 k 선택) |
| (분석) | AUTO AUCTION ANALYSIS | `v6/vehicle-clusters.ts` | 차량 군집 = v6 D 노드(모델·플랫폼). 내용 주소 id 라 재분석해도 같음 |
| **2. MATCHING** | 차량 군집 ↔ 고객 profiling cluster | `v6/matching.ts` | 가중 공간 centroid cosine + λ·학습 보정 |
| **3. TARGETING & SEARCHING** | 문의 → 검색 → 고객 클러스터로 전송 | `v6/targeting.ts` · `v6/channels.ts` · `v6/groups.ts` · `v6/judgments.ts` · `message.ts` | 개인정보를 지운 문의 → 탐색 모드(`spec` · `model` · `class` · `anything`) → 질의 T(모드에 따라 문의 문장 · lot 문장 꼴 · 고객 선호 · 없음) → X2(`mode`, 적용 가격 = 예산 ÷ 가산 비율, 연식, 주행, 변속기 하나면 `exclude_codes`; 4.2 키 `scope`(세대 포함)·`seats`·`options_required`·`color4`·`accident` 필터와 선호 색상 · C 값 `c_block`·선호 옵션 `o_block` — 있으면 `search` 프로필, `v6/requirements.ts`) → X3(9종 `details` · 그룹 정보 `group`) → 제시 가격·제약·4.2 키를 X3 값으로 다시 판정(불일치는 제외, 모르면 "미확인: …" 사유로 남김; 캡·구동·특장은 "not checked") → 선호·affinity·boost(·그룹 선호) 재정렬, T 모드만 검색 점수 기준 → 같은 클러스터 유사 고객 → 채널 정책(등록 어댑터, 24시간 창) → 차종·세대 > 하위군으로 묶은 문구 → CRM 승인 → outbox. 한국어·영어가 아니면 영업 담당자에게 |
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

## AUTO AUCTION ANALYSIS 정규화 분류 · 탐색 모드 (PRD §3 D14)

사용자 정의: AUTO AUCTION ANALYSIS 정규화 분류 = **차종·세대 > 하위군 > 클러스터**, CRM 역할 = 고객 키워드 > 벡터북 분류 기준 임베딩 > T 블록 인코딩 > AUTO AUCTION ANALYSIS 반환 결과 [그룹 정보] > 고객 결과 출력. AUTO AUCTION ANALYSIS 쪽 계약 전문(한국어, AAA 담당용): [docs/AAA_SEARCH_CONTRACT.md](docs/AAA_SEARCH_CONTRACT.md).

| 사용자 용어 | AAA 표 (AAA 코드의 이름) | X3 `group` |
| --- | --- | --- |
| 차종·세대 | `crm.vehicle_node` — 키 `제조사\|차종\|세대\|연료\|변속`, 이름 `차종 › 세대 · 연료 변속` | `node {key, label}` |
| 하위군 | `crm.vehicle_cluster` (AAA 코드의 "클러스터") — 차급별 구분자 `drive=4WD&seats=7인승&cc=2.2` | `sub {key, label, values}` |
| 클러스터 | `crm.cluster_group` (AAA 코드의 "클러스터 그룹") — 차종·세대 조건 + 세부 조건, 겹칠 수 있음 | `clusters [{id, name, customer_label}]` (이름은 내부용) |

- X3 결과에 `group` 이 없으면 CRM 이 수집기 규칙(`v6/groups.ts`)으로 차종·세대 · 하위군을 다시 계산하고(`crm-recompute`) 클러스터는 비웁니다. AAA 의 행 id 는 쓰지 않고 키로만 잇습니다.
- **탐색 모드**(`v6/targeting.ts` `searchMode`, 첫 일치) — X2 `mode`:

| 모드 | 언제 | 어떻게 |
| --- | --- | --- |
| `spec` | 양식의 제원, 또는 차종 + 점값 제원 4개 이상 | lot 문장 꼴 T(`{연식}년식 {제조사} {차량명}. {차종}, {연료}, {변속기}, 배기량 {cc}cc, {인승}인승.`) + N 원값 + 부드러운 연료 · 변속 · 색상, 범위 안 T 기준 |
| `model` | 제조사 · 차종 · 세대 · 모델 코드 | 문의 문장 T, 범위 안 T 기준(요청 4 · 5 그대로) |
| `class` | 차급(SUV · 세단 · 경차 · 화물 · 승합 · 쿠페) 그리고/또는 C 값만 | **C 블록 정규화 값만** — T · T 기준 없음, 국산 · 수입 · 연료 · 변속 · SUV 크기는 부드러운 C, 차종·세대 노드마다 첫 바퀴 2대까지 돌려 고름, 결과마다 C 값 여섯 칸(모닝 예: 국산 대중 · 승용 · 경차 · 가솔린 · 자동 · 유채색) |
| `anything` | 아무거나 · any car · 추천, 또는 차량 낱말 없음 | case 1 고객 데이터(선호 벡터 또는 그룹 선호)가 있으면 선호 T + 그룹 선호 가점(`group_pref_lambda`), case 2 없으면 문의 id 로 고정한 무작위(차종·세대별 1대씩, AAA 순서 그대로). 그룹 선호만 있으면(선호 벡터 없음) 무작위 후보를 그룹 선호로 정렬("고객 그룹 선호 기반"). 차급 없이 C 값과 쓴 아무거나("디젤 아무거나")는 그 연료 · 국산/수입으로 후보를 좁힘 |

- **처리 4.1**(AAA 계약 · 시험 대역): A0 하드 필터 → 1차 W > D > I 하향 빔(VIN 이 없는 차는 제조사 > 차종 > 세대 G 사슬) + 사다리 → 2차 C 노드 유사도 → 모드별 가중합. 운영 AAA 는 아직 문자열 검색뿐이라 CRM 이 X3 에서 모든 키를 다시 판정합니다.
- **그룹 선호**(METHOD 1, `v6/profiling.ts`): 구매 · 반응 lot 과 문의가 말한 세대 · 차종으로 차종·세대 노드 · 하위군 · 클러스터 · 차종 가중치를 만들어 둡니다(문자열 키라 인코더 릴리스가 바뀌어도 남음). lot 에는 맞는 가장 구체적인 단계(클러스터 > 하위군 > 차종·세대 > 차종)의 가중치가 붙습니다 — 좋아한 차종이 거절한 세대를 가리지 않음.

## 탐색 키 4.2 · 구조 조건 (요청 3, PRD §3 D13 · D14 · D15)

문의의 키를 따로 읽어 검색에 씁니다(`parser/conditions.ts` · `parser/rules.ts` · `parser/generations.ts` · `v6/requirements.ts` · `v6/judgments.ts`). **하드 조건은 X2 필터, 부드러운 선호는 부분 점수**이고, 원문은 T 에 남습니다. X3 은 4.2 키의 값과 그룹 정보만 돌려주고(그 밖은 반환하지 않음 — 차량 식별키 `vis` 와 내부 `lot_key` · `price` 만 더함), CRM 은 그 값으로 다시 판정합니다.

| 키 | 문의에서 | X2 | CRM 판정 (X3) | 실제 회차 자료 (KOLON 1395회, 1,361대) |
| --- | --- | --- | --- | --- |
| 차종·세대 · 제조사 · 차급 | 별칭 · 모델 코드 · 세대 코드("쏘렌토 MQ4", "그랜저IG") · 서수 · 세대 · 페이스리프트 이름 · 차체 · "경차" | `filters.scope`(+ `generations`) | `group.node.key` 줄기 · `details` · `c_profile`(없으면 X5 C 원핫) | ≈100 % (차종·세대 노드 1,361대 모두 — 이 회차가 수집기 사전의 출처라 상한) |
| 연식 · 주행 · 가격 | 숫자 표 | `year_min/max` · `mileage_max_km` · `applied_price_*`(± 허용) | `details` · 제시 가격 | 연식 99.6 %, 주행 100 %, 예측가 0 |
| 색상군 | 흰색·진주 · 검정 · 회색·은색 · 유채색, "만 / only" · "말고 / no" | 선호 `c_block.color4`, "만"이면 `filters.color4`, "말고"면 `exclude_codes.color4` | `details.color` | **0 %** |
| 옵션 | 코드북 O 코드(썬루프 = 썬루프 또는 파노라마), "필수 / must" | 선호 `o_block`, 필수면 `filters.options_required` | `options` — 관측된 옵션만, 추정 옵션은 아님 | **0 %** |
| 승차인원 | "7인승" · "9 seater" · "7 мест" | `filters.seats` | `details.seats`(제원) → 하위군 인승 → 미확인 | **8.6 %** |
| 외판·골격 판정 | 아래 표 | `filters.accident` | 판정 `accident` | 목록 표시 87.8 %, 부위별 기록 **0 %** |
| 차량 제원 9종 | 양식 · 점값 4개 이상 → `spec` 모드, 배기량 · 최초등록 · 국산 / 수입 | `spec` · `n_block` · `c_block` | 모든 결과의 `details` | — |

**외판·골격 판정 키**(사용자 정의 · 결정 — 판정 값 = 교환 · 판금·용접 · 도장, 위치 P01–P19 한 곳 = 1판, 랭크 1 · 2 · A · B · C). 골격 사고(Q31, 자동차관리법 기준) = **2랭크(쿼터패널 · 루프 · 사이드실) 교환** 또는 **A · B · C 랭크의 판금·용접 · 교환** — 2랭크의 도장 · 판금과 어느 위치의 도장도 골격 사고가 아닙니다. 외판 도장 판수(Q32) = **외판 13곳**(P01 후드 · P02 프론트펜더 · P03 도어 · P04 트렁크리드 · P06 쿼터패널 · P07 루프 · P08 사이드실 — P05 라디에이터서포트 제외) 중 도장 또는 판금·용접이 있는 위치 수, 표기 "외판 n판 도장". 교환만 있는 위치는 세지 않습니다.

| 문의 | 키 | 뜻 |
| --- | --- | --- |
| 무사고 · 완전무사고 | `no_judgment` | 판정 값 전무(19 부위 어디에도 교환 · 판금·용접 · 도장 없음) |
| 외판 n판 · 외판 n판 도장 · 도장 n판 이하 / 이내 / 미만 | `paint_max {n, op}` | 외판 도장 판수 ≤ n (미만은 n−1) |
| 도장 이력 없음 · 무도장 | `paint_max {n: 0}` | 외판 0판 도장 — 교환만 있는 차는 통과(무사고가 아님) |
| 무사고 도장 n판 | `paint_max {n, strict}` | 외판 n판 도장 이하 + 교환 · 골격 사고 없음 |
| 골격 · 차대 · 프레임 사고 있음 | `frame_accident` | 골격 사고 있음 |
| 골격 · 차대 사고 없음 · 골격 판금 · 수리 · 용접 없는 · 단순교환 OK · 법정 무사고 | `frame_clean` | 골격 사고 없음(법정 무사고) |
| 골격 무사고 도장 n판 · 골격 무사고 무도장 · 외판 n판 도장 + 단순교환 OK | `paint_max {n, frame_clean}` | 두 키 모두 |
| 외판 교환 n판 · 교환 외판 n판 | — (키 아님) | 외판 도장 판수는 교환을 세지 않음 — 추천마다 승인자에게 "not checked: 외판 교환 n판"("도장 2판 교환 1판" = 도장 2판 + 교환 1판) |
| 차 전체의 교환 없는 · 판금 없는 | — (키 아님) | 승인자에게 "not checked: 교환 없음 / 판금 없음" |
| 사고 무관 · 침수 | `any` · `flood_free` | — |

- **판정.** 실패하면 빼고, 모르면 남겨서 "미확인: …" 사유로 승인자에게 보입니다. 완화 대안으로 돌아올 수 있는 실패는 색상뿐입니다. 판정은 원 글자가 아니라 수리 유형으로 합니다(KOLON · 글로비스 상세는 정확히, K Car 상세는 도장을 모름, 목록 표시는 그 뜻만큼, 깨끗한 상세는 0판). 승인자 화면의 반환 값은 원문의 말("판정 값 없음" · "판정 N판" · "외판 N판 도장: 앞도어(좌) 도장, …" · "외판 0판 도장" · "골격 사고 쿼터패널(좌) 교환" · "골격 사고 아님 — …")입니다. 한 위치의 분류는 모두 봅니다(교환 + 도장 위치는 외판 1판).
- **기본값(바꿀 수 있음, PRD Q30~Q42).** KOLON 목록 골격판금 = 골격 사고(Q39), 외판 교환 n판은 승인자 표시만(Q41), P05 는 외판 밖(Q42), 현재 상태 유형(교환 필요 · 수리 필요)은 그 분류로, 양식이 적지 않는 위치는 통과를 막지 않음, 부분 점수에서 lot 이 모르는 칸은 0.5 점. 저장된 예전 정책 이름(`no_accident` · `no_paint` · `panels_max` · `exchange_max` · `legal_no_accident`)은 읽을 때 키로 바뀝니다(`exchange_max` 는 `any`, v1.8 의 완전무사고 `no_paint` 는 교환도 막았으므로 `no_judgment`). 예전 설정 `accident_frame_counts_paint` 와 X2 `frame_counts_paint` 는 없앴고, 남아 있어도 읽을 때 버립니다.
- **자료 주의.** 색상 · 옵션 · 판정 판수는 경매장 **상세 페이지**에만 있어 지금 목록 자료로는 거의 모두 "미확인"입니다(실제 회차 — 목록 표시만, 부위 기록 0대: 무사고 통과 0 · 모름 550 · 실패 811, 외판 n판 도장 · 도장 이력 없음 모두 모름 1,361, 차대·골격 사고 없음 통과 384 · 모름 382 · 실패 595 — PRD §3 D15). 수집기가 경매 전 차량의 상세 페이지와 깨끗한 상세 기록을 모아야 쓸모가 생깁니다(PRD Q26, 계약 §5). 운영 X3 에는 아직 4.2 값이 없어(PRD Q25) CRM 은 C 코드만 X5 벡터에서 읽고 나머지는 "미확인"으로 둡니다. 시험 콘솔의 X3 대역은 같은 규칙을 그대로 씁니다.

## 차종 범위 · 검색 점수 기준 (요청 4·5, PRD §3 D13 · D14)

- **차종 범위.** 문의의 차종(`MODEL_ALIASES` 정식 이름 또는 모델 코드 — 520d → 5 Series, C200 → C-Class, ES300h → ES — 정확 일치. 앞뒤 일부 일치는 크루즈~맥스크루즈 · CLS~LS 처럼 새므로 쓰지 않음) · 제조사 · 차급이 범위입니다. 가족 이름은 하위 차종을 말하지 않을 때만 '포함되는' 하위 차종을 덮습니다("아이오닉" = 5 · 6 포함 전부, "아이오닉 5" = 5만, "X시리즈" = X1~X7, "Rexton" = SUV 만 — 렉스턴 스포츠는 픽업, "Cherokee" ≠ 그랜드 체로키). lot 은 차종 이름, 공유 차종(X시리즈 · 체로키 · 렉스턴 …)이면 세대 · 트림 이름의 하위 차종입니다. 차급은 C 코드로 읽습니다: SUV = `BT_SUV_*`, 세단 = 크기 등급(해치백 포함), 경차 = `BT_LIGHT`, 화물 = `VK_TRUCK` · `BT_TRUCK` · `BC_VAN`, 승합 = `VK_VAN` 또는 화물이 아닌 `BT_RV`, 쿠페 = `BT_SPORT`. X2 `filters.scope` 로 보내고, X3 결과마다 CRM 이 다시 확인합니다. lot 차급은 X3 `c_profile`, 없으면 X5 576 벡터의 C 원핫 자리, 둘 다 없으면 범위 밖입니다. 범위 밖 차량은 완화 결과를 포함해 어디에도 추천하지 않습니다(`MODEL_SCOPE`). 완화는 범위 안에서 연식(±1 더) · 주행 · 가격 허용 오차(2배) · 색상만 넓히고, 대체 차종(투싼↔스포티지 등)은 더하지 않습니다. 별칭 표가 모르는 차종 이름은 `MODEL_UNRESOLVED` — 자동 추천·발송 없이 영업 담당자에게 넘깁니다. 파서는 제조사 뒤 두 단어 안의 풀지 못한 모델 이름(코드 꼴 · 대문자 단어 · 한글 단어, 연식 · 가격 · 연료 · 차체 · 색상 · 지명 · 불용어 제외, 문장 부호 · 줄바꿈에서 끊김)을 `models_unresolved` 로 남깁니다("BMW E90", "현대 갤로퍼" → 영업 담당자, "BMW 2019 under 20000" · "현대 디젤 자동" 은 해당 없음).
- **차종·세대 (v1.9).** 차종 옆 세대 코드("쏘렌토 MQ4", "그랜저IG", "IG 그랜저", "5시리즈 G30")는 그 세대의 모든 페이스리프트 · 연료만, 3자 이상의 유일한 코드는 혼자서도(MQ4 · GN7 · CN7 · DN8 …), 두 글자 코드(IG · DM · AD …)는 차종 옆에서만 읽습니다. 서수("4세대 쏘렌토") · 세대 이름 · 고유한 페이스리프트 이름("쏘나타 디 엣지" = 그 단계만)도 읽고, 모호한 이름("더 뉴 쏘렌토" · "더 뉴 K5" · "올 뉴 모닝" · G70 …)은 문의 연식으로 정하거나 후보 합집합 + "세대 모호" 표시로 둡니다 — 하나를 몰래 고르지 않습니다. 신형 · 구형은 범위가 아니라 부드러운 선호입니다. 세대 표(`parser/generation-table.ts`, 41 차종 · 102 세대, 공개 이름과 대략 연식만)가 세대를 수집기 세대 문자열 줄기(`제조사|차종|세대`)로 바꾸고, X2 `filters.scope.generations` 로 보냅니다. lot 은 그룹 정보의 차종·세대 키 줄기로 맞추고, 세대 미상 lot 은 세대 기간 ±1 안이면 미확인, 밖이면 범위 밖입니다(AAA 가 공개 세대 코드 `gen_code` 를 주면 코드로 바꿈 — PRD Q30).
- **검색 점수 기준.** CRM 최종 점수나 RRF 가 아니라 X3 유사도(T 코사인 `block_cos.T`, 없으면 `score`)에 겁니다: 유사도 ≥ 절대 기준이고 ≥ 상대 기준 × 같은 문의의 범위 안 1위 유사도인 차량만 남고, 나머지는 `BELOW_THRESHOLD` 입니다. 색상 · 옵션 선호가 섞인 `score` 를 쓰지 않으므로 선호를 말해도 기준이 움직이지 않습니다(시험 화면은 둘이 다르면 "점수 (T 유사도)"로 보입니다). 기준은 임베더 지문별(`score_thresholds`)이고, 운영 지문은 보정 전(절대 기준 없음, 상대 0.55)으로 시작합니다. 시험 T 지문은 0.40 · 0.55(대체 T 파일럿 값)입니다. 관리 화면에서 활성 지문(가장 최근 검색의 지문)의 값을 범위 검사 · 이력과 함께 바꿉니다. **v1.9:** 기준은 T 로 찾는 모드(`model` · `spec`)에만 겁니다. 차급만 말한 문의("SUV", "경차", "SUV 아무거나")는 `class` 모드라 T 가 없고, "아무거나"는 `anything` 모드라 기준이 없습니다 — 차급 필터와 하드 필터가 관문입니다(v1.8 에서는 같은 기준 + "class-only request" 표시라 자주 비워졌음).
- **운영 지문의 기준**은 실제 사이드카 · X3 와 gold 세트로 `crm eval-search` · 방법론 §10.4 절차로 정합니다(PRD Q27). 보정 집단은 `model` · `spec` 문의뿐이고, 보고서는 탐색 모드별 층을 따로 보입니다.
- **남는 차량이 없으면** 아무것도 보내지 않고 영업 담당자에게 넘깁니다(FR-6.4): `NO_RESULTS`(범위 안 결과 없음) · `BELOW_THRESHOLD` · `NO_MATCH`(조건에 맞는 차량 없음, 완화 결과는 내부 확인용) · `MODEL_UNRESOLVED`.

## 검색 품질 평가 (요청 2)

방법론: [docs/search_quality_methodology.md](docs/search_quality_methodology.md) — "임베딩이 일관되지 않다"를 따로 잴 수 있는 원인(점수 크기 · 동점 · 표기 변형 · 인코더 변경 · 운영 경로)으로 나누고, 시험 세트(gold · silver · 교란 · 결정성), 지표, 통계, 릴리스 게이트, 기준 보정 절차를 정합니다. 파일럿 수치는 대체 T 기준의 집계값입니다.

`crm eval-search` 는 라벨을 붙인 문의 세트를 시험 세계(시험 콘솔과 같은 파서 · 차종 범위 · 검색 점수 기준 · X3 대역)로 돌려 보고합니다. DB 를 쓰지 않고 아무것도 보내지 않습니다(`packages/agent/src/eval`).

```bash
node packages/agent/dist/cli.js eval-search --data ./aaa-norm --set ./private/eval-set.jsonl [--date 2026-10-06] [--json] [--bootstrap 2000] [--seed 1]
```

- **세트(JSONL, 한 줄에 문의 하나).** `{"id","text","lang","segment","intent":{…}}` 또는 `"grades":{"<lot_key>":0-3}`. `intent`(gold 구조 의도: 차종 · 제조사 · 차급 · 대체 차종 · 연식 · 주행 · 예산 · 연료 · 변속기 · 인승 · 단독 색상 · 필수 옵션 · 사고 조건)가 있으면 모든 lot 을 silver 규칙으로 채점합니다(3 정확 · 2 허용 · 1 대체 · 내부 · 0 틀림, 모르는 칸은 만족으로 읽고 표시). `pair` · `variant` 로 바꿔 쓴 문의를 묶으면 기준 줄과 비교합니다.
- **보고.** nDCG@10 · Recall@10/30 · MRR · P@10(문의 단위 부트스트랩 95 % 신뢰구간), ROC-AUC, 다른 차종 추천 비율(목표 0), 빈 결과 비율과 FR-6.4 사유, 잘못 추천 · 잘못 비움, 설정된 기준의 정밀도 · 재현율과 격자 훑기의 제안값(정밀도 ≥ 0.95 · 단조 포락선), 짝 질의의 Jaccard@10 · Kendall τ-b, 언어 · 부문 · 문의 종류별 층(30건 미만 표시), 모르는 칸 범위. 보고에는 집계와 세트 id 만 있고 lot 식별자 · 문의 원문은 없습니다.
- 실제 문의로 만든 세트와 실제 회차 출력은 저장소 밖(예: `./private/`)에 둡니다. 시험 T 위의 수치는 운영 인코더에 쓰지 않습니다.

## 고객 메시지 · 발송 승인 · 견적 통화 (PRD §3 D11 · D14 · D15, Q24 · Q34)

- **고객 메시지 (묶음 출력, PRD FR-6.16).** 추천을 차종·세대 > 하위군으로 묶고(■ 차종·세대 머리말, 그 노드에 하위군이 둘 이상 뽑혔을 때만 ▸ 하위군 줄), 번호는 메시지 전체에 한 번 매깁니다. 차 한 대 = 차량 제원 9종(제조사 · 차량명 · 연식/최초등록 · 주행 · 색상 · 연료 · 배기량 · 변속 · 인승, 모르는 칸은 생략) + 제시 가격. **경매장 · 출품번호 · 경매일 · 내부 가격 · 점수 · 클러스터 이름 · 미확인 사유는 넣지 않습니다** — 클러스터는 AAA 에 소유자가 정한 고객용 이름(`customer_label`)이 있을 때만. 차급 모드는 머리말에 차급("[경차] 기아 모닝 › …")을 붙이고, 영어 문구는 차종과 세대 코드("Kia Sorento MQ4 · Diesel A/T")와 번역한 하위군(4WD · 7 seats · 2.2L)을 씁니다. X4 `items` 도 9종 · 그룹 이름 · 제시 가격만입니다. G9 자사 재고(낙찰 · 매입)이고 VIS 를 알 때만 그 차 줄에 "재고번호 {VIS}"(영어 "stock no. {VIS}")를 더하고 X4 `items[].vis` 도 그때만 채웁니다 — 경매 전 · 유찰 출품의 VIS 는 보내지 않습니다(PRD Q40). 예(만든 차량):

  ```
  ■ 기아 쏘렌토 › 신형쏘렌토(MQ4) · 디젤 A/T
    ▸ 4WD
     1. 기아 쏘렌토 신형쏘렌토(MQ4) 2.2 4WD 시그니처 · 2021년식(최초등록 2021-03) · 52,000 km · 스노우화이트펄 · 디젤 · 2,151cc · 자동 · 7인승 · 가격 ₩3,850만
    ▸ 2WD
     2. 기아 쏘렌토 신형쏘렌토(MQ4) 2.2 2WD 노블레스 · 2020년식 · 61,000 km · 디젤 · 2,151cc · 자동 · 가격 ₩3,413만
  ```

- **발송 승인.** 경매 출품 차량 정보·사진은 CRM 에서 사람이 승인한 뒤에만 나갑니다. METHOD 3 은 발송 계획을 `pending_approval` 로 저장할 뿐 outbox 에 넣지 않습니다. 관리 화면의 **발송 승인**(`/approvals`)에서 고객에게 갈 문구를 보고 승인자 이름과 함께 승인하면, 같은 트랜잭션에서 outbox 메시지(`dispatch_id`)가 생깁니다. 문구 옆의 **"내부 확인 — 고객에게 보내지 않음"** 표에는 메시지 번호마다 VIS(차량 식별키, 없으면 —) · 차종·세대 · 하위군 · 클러스터 내부 이름 · 경매장 · 회차 · 출품번호(출품 키에서) · 경매일 · 9종 · 판정 · 미확인과 검색 방식(모드), spec 모드면 요청 제원이 있습니다(저장된 검색 · lot 에서 읽음). 반려하면 아무것도 보내지 않습니다. 코드에서는 `agent.pendingDispatches()` · `approveDispatch(id, { by })` · `rejectDispatch(id, { by })` 를 씁니다. 사진은 승인 뒤 채널 어댑터가 붙이고, 차량번호는 가립니다(어댑터는 다음 작업). 키트 0.12.11: Telegram 승인은 취소 창(`CRM_SEND_DELAY_SECONDS`, 기본 30초) 뒤에 발송기가 집고, 그 안에 관리 화면 최근 결정 · 화면의 [보내기 취소]로 멈춥니다(`DispatchApprovals.cancel`). 전용 주소 승인자의 [보내기]는 초안과 승인을 한 요청으로 합니다(`send_now` · `shown_sha256` — PRD §3 D37).
- **차량 식별키 VIS (PRD §3 D15, Q34).** VIS = VIN 10~17자리 8글자(대문자, I · O · Q 없음 — `@crm/contracts` 의 `VIS_RE` · `normalizeVis`)이고, VIN 이 없으면 null 입니다(차량번호가 아님). X3 결과 `vis` → `Vehicle.vis` → `crm_lots.vis` 로 저장하고, 자사 재고(낙찰 · 매입)는 생성 열 `stock_no`(재고번호 = VIS)가 따라갑니다(`005_vis`, 저장소 `lotsByVis(vis, { stock })`). `lot_key` 는 내부 출품 참조로 남고 내부 가격도 그대로입니다. VIS 는 벡터 · X2 · Claude 본문 · 로그 · 문서 청크에 넣지 않습니다.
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
- **X3 대역 (처리 4.1).** 시험 검색은 모드마다 A0 필터 → 1차 W > D > I 빔(VIN 이 없는 출품은 제조사 > 차종 > 세대 G 사슬) · 사다리 → 2차 C 노드 → 가중합으로 돌고, 결과에 9종 · CRM 이 다시 계산한 그룹 정보(클러스터는 AAA DB 에만 있어 비어 있음) · 판정을 붙입니다. 시험 T 는 해시 값이라 1차 cos 는 참고용입니다.
- **화면.** 개요 · 출품 차량(필터·제시 판정) · 차량 상세(예측 근거·비슷한 출품) · 문의 시험(METHOD 3 dry run, 메시지 미리보기는 고객 ID로; 읽은 조건 카드에 탐색 모드와 4.2 키, **"4.1 탐색 단계"** 카드 — 사슬 V/G · 1차 노드와 T cos · 2차 C 노드와 s_C · 사다리 · spec 문장 · 무작위 시드, 추천은 차종·세대 > 하위군으로 묶고 클러스터 표지, 결과 표에 VIS / 차종·세대 / 하위군 / 판정 열 — 시험 자료에는 VIN 10~17자리가 없어 VIS 는 늘 —) · 고객·매칭(시험 고객 추가, METHOD 1·2) · 피드백(METHOD 4) · 벡터북 · 그래프 · 설정(가산 비율 · 검색 점수 기준). 관리 화면과 같은 보안(루프백·Host 검사·CSRF·스크립트 없는 CSP)입니다. 시험 상태는 `--pglite` 폴더에만 쌓이고, `CRM_DATABASE_URL` 은 쓰지 않습니다.
- 화면(만든 자료 기준): `docs/trial_lots.png`, `docs/trial_inquiry.png`.

### 시험 웹 페이지 (PRD §3 D11)

서버 없이 브라우저로 여는 HTML 파일 하나입니다. 문의 문자열을 직접 넣어 METHOD 3(파싱 → 개인정보 제거 → 검색 → 제시 가격 · 견적 통화 → 발송 계획 "승인 대기")을 시험합니다.

```bash
npm run build && npm run trial-page     # → packages/agent/dist/crm-trial.html
```

- 기본 자료는 만든 시료(`packages/agent/test/fixtures/aaa`)를 페이지 안에 넣은 것입니다. 상단 **인코더 파일 열기**에서 `dashboard_<날짜>.json`(필수)과 `lot_norm` · `nodes` 를 함께 고르면 실제 수집 데이터로 바뀝니다. 파일은 그 브라우저 안에서만 읽고 올리지 않으며, 수집기 파일은 읽지 않습니다.
- 탭: 문의 시험(언어 · 채널 · 견적 통화 · 국가, 예시 문장, 이전 시험; 시험 콘솔과 같은 탐색 모드 · 4.1 탐색 단계 · 묶은 추천) · 메시지 분류 시험(규칙 분류기로 유형 · 근거 · 신뢰도, 첨부 종류 선택; 저장 · DB · 학습 모델 없음) · 출품 차량(필터 · 상세 · 비슷한 출품) · 설정(가산 비율 · USD/EUR 환율, 그 페이지 안에서만) · 도움말.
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
- **개인정보 제거 (FR-2.1).** Claude 로 보내는 사본과 검색용 질의 T 는 `redactPii()` 를 거칩니다. 이메일·전화·주민/외국인등록번호·카드·차량번호·라벨이 붙은 이름과 VIN 12~17 자리를 지웁니다. 고객이 되보낸 재고번호(VIS — "재고번호" · "stock no." · "VIS" 라벨, 라벨 없는 꼴도)도 나가는 사본에서 지웁니다. 원문은 CRM 데이터베이스에만 남습니다.

## WhatsApp 수신 · 메시지 로그 (요청 1·7·8, PRD §3 D12)

**받기만 합니다.** 발송 코드는 없고 `WA_SEND_ENABLED` 는 false 여야 합니다(true 는 거부).

### 연결 순서 (사용자 결정)

1. **개인용 WhatsApp → WhatsApp Business 앱.** 같은 휴대폰에서 옮기면 대화가 유지됩니다.
2. **공존(Coexistence) 연결.** Business 앱을 계속 쓰면서 Cloud API 를 붙입니다. Meta 의 Embedded Signup(v4, `whatsapp_business_app_onboarding`)으로만 열리므로 파트너(Solution Partner · Tech Provider)를 거치거나 G9 가 Tech Provider 가 됩니다(PRD Q28). +82 번호가 되는지는 연결 화면에서만 확인됩니다. 담당자가 휴대폰으로 보낸 메시지는 `echo` 로 기록되고 24시간 창을 움직이지 않습니다. 처리량은 초당 20건으로 고정되고, 사라지는 메시지 · 방송 목록을 쓸 수 없으며 앱을 약 2주마다 열어야 합니다.
3. **Meta 쪽 준비.** 비즈니스 인증, Business 유형 Meta 앱 + WhatsApp 제품, 시스템 사용자 토큰(`whatsapp_business_messaging` · `whatsapp_business_management`), **결제 수단**(2026-10-01 부터 결제 수단이 없으면 서비스 메시지가 전달되지 않음 — 발송 전에 반드시), 앱의 WABA 구독, 콜백 URL `https://<공개 주소>/webhooks/whatsapp` 과 확인 토큰, 필드 `messages` · `smb_message_echoes` · `history` · `smb_app_state_sync` · `account_update`.
4. **TLS 프록시.** Meta 는 공개 HTTPS 로만 보내므로 Caddy(ACME 인증서) 또는 Google HTTPS 부하 분산기를 앞에 둡니다: TLS 1.2+, `GET|POST /webhooks/whatsapp` 만 `127.0.0.1:8790` 으로 넘기고 나머지는 404, 본문 상한 4 MiB, 접근 로그에 질의 문자열을 남기지 않습니다(구독 확인에 확인 토큰이 실림). 웹훅 프로세스는 127.0.0.1 에만 열고 관리 화면 경로가 없습니다.

### 환경 변수 (이름만 — 값은 Secret Manager 의 파일 등으로 주고, DB · 로그에 쓰지 않음)

| 변수 | 누가 | 기본 | 뜻 |
| --- | --- | --- | --- |
| `WA_APP_SECRET` / `WA_APP_SECRET_FILE` | 웹훅 | (필수) | `X-Hub-Signature-256` 의 HMAC 키(16자 이상) |
| `WA_APP_SECRET_PREVIOUS` / `_FILE` | 웹훅 | 없음 | 앱 시크릿 교체 중의 이전 값 — 7일 뒤 지움 |
| `WA_WEBHOOK_VERIFY_TOKEN` / `_FILE` | 웹훅 | (필수) | 구독 확인 토큰(우리가 정함, 16자 이상) |
| `WA_WABA_ID` · `WA_PHONE_NUMBER_ID` | 웹훅 | (필수) | `entry[].id` · `metadata.phone_number_id` 확인 — 다르면 저장 없이 200 |
| `WA_WEBHOOK_PORT` | 웹훅 | 8790 | 127.0.0.1 포트(TLS 프록시가 넘김) |
| `WA_WEBHOOK_MAX_BYTES` | 웹훅 | 3.5 MiB | 본문 상한(Meta: 최대 3 MB) |
| `CRM_WA_INGEST_DATABASE_URL` | 웹훅 | `CRM_DATABASE_URL` | `crm_wa_inbox` 에 쓰기(INSERT · id 조회 · 시퀀스)만 가진 DB 역할(`crm_wa_ingest`) |
| `CRM_DATABASE_URL` | worker | (필수) | CRM DB |
| `WA_INBOX_RETENTION_DAYS` | worker | 30 | 웹훅 원문 보관 기간 — 처리한 행, 그리고 멈춘 행도(지운 건수를 로그에) |
| `WA_SEND_ENABLED` | worker | false | 이 버전은 받기만 — true 면 시작하지 않음 |
| `WA_ACCESS_TOKEN(_FILE)` · `WA_GRAPH_API_VERSION`(v26.0) · `WA_GRAPH_BASE_URL` | worker | — | 발송기용으로 예약, 이 버전은 읽지 않음. 액세스 토큰은 웹훅 프로세스에 주지 않음 |

빠진 변수는 이름만 대고 멈춥니다(값은 출력하지 않음).

### 실행

```bash
node packages/agent/dist/cli.js migrate                                   # 004_whatsapp · 005_vis 포함
node packages/agent/dist/cli.js wa-webhook                                # 127.0.0.1:8790/webhooks/whatsapp (프록시 뒤)
node packages/agent/dist/cli.js wa-worker                                 # 5초마다 (--interval S), cron 이면 --once
```

- **웹훅** — GET 구독 확인, POST 는 `application/json` → 크기 상한(선언 · 누적) → 받은 원본 바이트로 서명 확인(고정 시간 비교, 교체 중 이전 시크릿) → JSON → WABA · 번호 확인 → `crm_wa_inbox` 한 줄 → 200. DB 오류는 503(Meta 가 7일 동안 다시 보냄). 로그에는 본문 · 질의 문자열 · 번호 · 이름이 없습니다.
- **worker** — 수신함을 임대로 가져가 고객을 찾거나 등록하고(wa_id · BSUID, 둘이 다른 고객이면 합치지 않고 확인 대상으로), 메시지 로그에 넣고(wamid 로 한 번만), 분류하고, 24시간 창을 갱신합니다(고객이 보낸 모든 메시지, echo · 이력 제외). 같은 고객의 글은 90초(최대 10분) 모아 차량 조건이 있으면 문의 1건 + outbox(`inquiry_id` 만)로 만듭니다. 수신 거부 키워드는 `crm_consents` 에 남고, 웹훅이 받은 시각으로 7일 1시간보다 오래된 이벤트는 기록만 합니다(수신 거부는 오래돼도 기록). 수신 거부 전에 보낸 글은 문의가 되지 않고, 문의 뒤 수신 거부한 고객에게는 발송 계획을 만들지 않으며(`OPTED_OUT`), 승인 대기 중 수신 거부하면 승인할 수 없습니다. 시각이 잘못된 메시지는 그 메시지만 건너뜁니다.
- **과거 대화** — 공존 `history` 웹훅과 WhatsApp "대화 내보내기" 파일(`crm messages import-export --file chat.txt --me "<G9 표시 이름>"`, Android · iOS · 여러 로캘)은 원래 시각 · 처리 완료로 기록하고 문의 · 창을 만들지 않습니다. 다시 가져와도 두 번 넣지 않습니다.

### 메시지 로그 화면

`crm admin` → **메시지 로그**(`/messages`, 승인된 초안 `docs/ui-drafts/message-log.html`). 화면(만든 자료): `docs/message_log.png`.
- 유형별 미처리 타일, GET 필터(분류 · 파일 대상 · 처리 상태 · 채널 · 방향 · 분류 출처 · 기간 · 고객/번호 끝 4자리/단어), 최신순 목록(번호는 `…1234`, 미리보기는 개인정보를 가린 사본, `dir="auto"`).
- 고객 대화(`/messages/thread`)에서만 원문이 보입니다: 웹훅에서 추출한 고객 카드(이름 · 국가 · 언어, 번호 `+998 ••• 0001`, 24시간 창, 수신 동의, 겹치는 식별자) · in/out/echo 말풍선 · 분류 근거 표.
- 분류 고치기(여러 개, 파일 대상 · 부위, 처리 상태, 담당자 필수, 메모)는 출처 `manual` 로 저장되고 `crm_message_label_log` 에 한 줄 남습니다(담당자가 붙인 수신 거부는 동의 철회로 기록). `Claude 재분류` 버튼은 `use_llm` 과 고정 키 지문이 설정된 경우에만 보이고 개인정보를 지운 사본만 고정 계정으로 보냅니다.
- 관리 화면과 같은 보안(루프백 · Host 검사 · CSRF · 스크립트 없는 CSP · 이스케이프).

### 분류와 학습 흐름

메시지마다 분류를 여러 개 붙이고, 분류마다 근거(원문 구간) · 신뢰도 · 출처(`rules` · `learned` · `claude-session` · `claude` · `manual`)를 둡니다.

| 묶음 | 분류 |
| --- | --- |
| 문의 | `inquiry.stock` · `inquiry.price`(차량 · 운송비) |
| 파일 요청 | `file.photo` · `file.video` × 엔진 · 외관 · 실내 · 특정 부위(앞 범퍼 등 22종) |
| 서류 요청 | `doc.contract` · `doc.registration`(자동차등록증) · `doc.deregistration`(말소증) · `doc.export_declaration`(수출신고필증) |
| 송금 | `fund.transfer`(알림 · 증빙 첨부) |
| 기타 | `other.greeting` · `other.thanks` · `other.opt_out`(전체 · 광고) · `other.unknown` |

분류기는 키워드 규칙이 먼저이고(6개 언어, 정밀도 우선), 학습 모델은 확률 기준 이상에서 분류를 더하고 `other.unknown` 을 채웁니다. 학습 데이터는 이렇게 만듭니다(파일은 저장소 밖에):

```bash
node packages/agent/dist/cli.js messages export-for-labeling --out ./private/unlabelled.jsonl     # 개인정보를 지운 JSONL (권한 600)
#   → 이 Claude 세션(또는 담당자)이 JSONL 에 분류를 붙임 — 원문은 세션으로 가지 않음
node packages/agent/dist/cli.js messages import-labels --file ./private/labels.jsonl --source claude-session   # 감사 행
node packages/agent/dist/cli.js messages train --apply                                                # 모델은 crm_classifier_models 에만
```

- 내보내기는 `redactPii` + 9자리 이상 숫자열 + 그 고객의 이름 단어를 지웁니다.
- 학습은 분류별 다항 나이브 베이즈(토큰 로그 오즈)이고, 3건 이상 · 고객 2명 이상에 나온 토큰만 씁니다. 숫자 · 이메일 · 자리표시 · 링크는 토큰이 아닙니다. 수신 거부는 학습하지 않습니다.
- `--apply` 는 규칙 · 학습으로 붙은 분류를 새 모델로 다시 매깁니다(담당자 · 세션 분류는 그대로).

### 사진 · 정책

- AUTO AUCTION ANALYSIS 가 모은 사진은 모두 G9 자체 사진으로 보고, 담당자 승인 뒤에만 보냅니다(차량번호 가림은 그대로). AUTO AUCTION ANALYSIS `CLAUDE.md` §4 의 "경매장 사진은 어떤 경로로도 외부로 안 나감" 문장은 그쪽 저장소에서 고쳐야 합니다(이 저장소는 그 저장소를 바꾸지 않음).
- 발송(다음 작업)은 Meta 정책을 따릅니다: 결제 수단 먼저, 24시간 창 밖은 승인된 템플릿 · 수신 동의, 같은 사용자에게 6초에 1건, 정보통신망법 제50조 적용 여부는 법률 확인(PRD Q29).
- 고객이 Telegram 으로 보낸 그림(0.12.11): 작업이 600 KB 이하 화면 사본(`previews/`, 14일)을 만들고, CRM 화면의 말풍선 [사진 보기]를 눌러야 보입니다(승인자 · 직원 — 보기 전용 계정 제외). 사본은 Claude 에 보내지 않고 로그에 남기지 않습니다. 원본(`media/telegram/`)은 그대로입니다(보관 기간 PRD Q126).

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
| `005_vis` | `crm_lots.vis`(VIS = VIN 10~17자리, 형식 검사 · 색인 — 재출품이 있어 유일하지 않음), 생성 열 `stock_no`(낙찰 · 매입이면 VIS = 재고번호) |
| `006_cloud_requests` | `crm_cloud_requests`(Apps Script 화면 요청 번호마다 한 줄 — 적용 전에 잡고 답과 함께 끝냄: 두 패스가 동시에 돌아도 · 답 파일을 못 올려도 한 번만 적용) |
| `007_deals` | `crm_deals` · `crm_deal_events`(거래 14단계 — 0.12.6 에서 13단계, `019_stages13`) · `crm_customer_notes` |
| `008_wa_onboarding` · `009_erp_access` | `crm_wa_onboarding_events` · `crm_wa_address_book`(WhatsApp 번호 연결 · 연락처), 거래 `erp_ref` · `crm_erp_outbox`(ERP 접속 포인트) |
| `010_telegram` | `crm_tg_inbox` · `crm_tg_connections` · `crm_tg_owners`(허용한 회사 계정) · `crm_tg_contacts` · `crm_tg_media`(첨부) · `crm_tg_deleted` |
| `011_buyers` | ERP 거울(`crm_erp_imports` · `crm_erp_buyers` · `crm_erp_contracts`) · `crm_buyer_links` · 회사 Telegram 계정 연락처 · 상태, `crm_dispatches` 의 발송 칸 |
| `012_web_posts` (v0.11.0) | `crm_web_posts`(웹 플랫폼이 넘긴 WhatsApp 게시마다 한 줄: 사이트 · 게시 · 릴리스 · 페이지 주소 · 제목 · 게시 문구, 승인 방식, 상태 `queued` · `approved` · `rejected` · `no-audience` · `invalid`, 받을 사람 수 · 발송 수, 웹에 알린 결과 `accepted` · `skipped` · 알린 시각 · 시도 · 오류(HTTP 상태만) · 끝남 — 받는 사람은 `crm_dispatches` 에만) — 상태 `customer-page`(고객 사진 페이지 배포의 게시, 광고 아님)는 v0.12.0 의 `014_templates` 가 더함 |
| `013_web_drafts` (v0.11.0) | `crm_web_drafts`(CRM 이 MQ `/studio` 로 요청한 웹 시안마다 한 줄: 요청 번호(= 메시지 correlation id) · 사유 · 참조 값(사진 폴더 접두어 또는 VIS) · 요청자, 상태 `requested` → `started` → `data_received` → `ready` \| `failed`, 승인 `approving` → `released` \| `approve_failed`, 대체됨 `superseded`, 웹 시안 id · 미리보기 주소 · 버전 · 설정 판 · 만료, 수 · 실패 단계 · 코드 · 웹의 거절 코드 · 승인자 이메일 · 운영 주소 · release, MQ 확인 시각 두 개 · 단계 기록 — 승인키 없음) |
| `014_templates` (v0.12.0) | `crm_templates`(정형 문구 — 유형 · 판 · 상태 `proposed` · `active` · `retired` · 목적 · ko/en 본문 · 변수, 유형마다 사용 중 하나) · `crm_erp_seller`(ERP 판매자 설정 한 줄 — 계좌는 비교용 숫자와 바뀐 시각 · 이전 끝 4자리) · `crm_erp_contracts.currency`(계약 문서 통화) · `crm_web_draft_links`(사진 페이지를 누구를 위해 요청했나) · `crm_web_posts.state` 의 CHECK 에 `customer-page` |
| `015_photo_info` ~ `018_marks` (v0.12.3 ~ v0.12.5) | 사진 정보 확인 요청 · 답 · 썸네일 작업 · 고른 사진 · 고객 페이지 칸 · AAA 마킹 요청 · 마킹 · 추적 소식 (`cloud/README.md` 각 판 절) |
| `019_stages13` (v0.12.6) | 거래 14 → 13단계(인쿼리 1~3 · 계약 4~9 · 물류 10~13): 거래 · 기록 · ERP 피드 줄(확인한 줄도 — 다시 읽어도 0.2 번호)의 번호를 바꾸고 번호가 바뀐 거래마다 기록 한 줄(`crm:migrate`), ERP 미러 계약에 말소일 `dereg_date` |
| `020_message_stages` (v0.12.6) | `crm_message_stages`(메시지마다 Claude 가 읽은 단계 · 담당자가 고친 단계 — 글 없음) · `crm_stage_batches`(지난 메시지 일괄) · `crm_message_stage_requests`(반영한 화면 요청 번호 — 같은 요청은 한 번만) · `crm_stage_calls`(하루 상한이 세는 과금 호출, 2일 보관) · `crm_adhoc_searches`(임의 검색 이력 90일) · `crm_thumb_jobs` 의 보기용 작업(`purpose = view` · `view_lots`) |
| `021_web_users` (v0.12.7) | `crm_web_users`(전용 주소 계정 — 이메일 · 역할 approver · staff · viewer · 켜짐; `APPROVERS` 계정은 행 없이 승인자) |
| `022_inquiry_no` (v0.12.8) | `crm_inquiries.inquiry_no`(탐색번호 INQ-YYMMDD-NNN — 한국 날짜 · 그날 순번, 기존 문의도 번호 · 새 문의는 INSERT 트리거) · `crm_deals.inquiry_id` · `target`(거래를 만든 문의 · 그때의 탐색 대상) |
| `023_listing_horizon` (v0.12.8) | 저장된 설정 `agent_config.listing_horizon_days` 가 옛 기본값 7 이면 30 으로(날짜 없는 탐색의 범위 — 다른 값은 그대로; v0.12.9 부터 이 설정은 없어져 저장된 값은 읽을 때 버림) |
| `024_inquiry_no_underscore` (v0.12.9) | 탐색번호 모양을 **INQ_YYMMDD-NNN** 으로(밑줄 — ERP 계약번호 G9_ 와 같은 모양): 저장된 번호 · 거래 만들기 기록의 사본을 그 자리에서 바꾸고 모양 검사 · 번호 트리거도(ERP 피드 줄 없음) |
| `025_erp_pi_docs` (v0.12.9) | ERP 미러에 입금 전 P/I(견적): `crm_erp_contracts` 상태 견적 · `pi_date`(P/I 발행일) · `final_date`(정식 계약일) · `pi_no`(견적번호 PI_ — ERP v133 부터) · `doc_vid`(번호 없는 P/I 문서의 대표 차량) |
| `026_auto_search` (v0.12.10) | `crm_auto_searches`(새 문의 자동 탐색 — 문의마다 한 줄: 저장 · 실패 · 건너뜀, 검색 번호 · 검색 길 · 추천 수 · 까닭 · 시도 횟수 · 다음 시도 시각; 문의가 지워지면 같이 지워짐) |
| `027_studio_approve` (v0.12.11) | `crm_web_drafts` 에 전용 주소 [사진 페이지 승인] 요청(요청한 주소 · 시각 · 번호판 확인 · 요청 번호 · 끝난 시각 · 안 된 까닭)과 배포 뒤 링크 초안(초안 번호 · 건너뛴 까닭 · 시각) 칸 9개 · 열린 요청 색인 — 이미 배포된 페이지는 '키트 0.12.11 전에 배포된 페이지'로 표시(설치 때 자동 초안 없음) |
| `028_message_previews` (v0.12.11) | `crm_message_previews`(고객이 보낸 그림의 화면 사본 — 메시지 · 첨부 번호 · 버킷 객체 이름 · 형식 · 크기 · 출처, 메시지가 지워지면 함께 지워짐) · `crm_tg_media` 의 사본 칸(`preview_file_id` · `preview_file_unique_id` · `preview_size` · `preview_w` · `preview_h`) |

마이그레이션 이름은 키트 0.11.0(PR #2 — `012_web_posts` · `013_web_drafts`, SQL 도 그대로)과 같고 0.12.0 은 `014_templates` 하나를 더합니다. 적용 기록이 이름 전체로 남으므로 0.11.0 DB 는 `014` 만, 0.10.0 DB 는 `012`~`014` 를 적용합니다(`storage.test.ts` 가 두 경우를 확인). 0.8.0 전에 STUDIO 시안 브랜치 키트(0.6.2 · 0.6.3 · 0.7.1)를 거친 DB 는 같은 표가 옛 이름 `007_web_posts` · `008_web_drafts` 로 적혀 있어, 키트 0.11.1 · 0.12.1 의 `migrate()` 가 먼저 그 줄을 `012` · `013` 으로 바꿔 적습니다(`LEGACY_VERSIONS` — 표는 다시 만들지 않음, 사용자 VM 이 그 경우). 배포하지 않은 개발판의 `012_templates` 가 적힌 DB 만 아무것도 바꾸기 전에 멈춥니다(`MigrationLineError`). 고객 벡터는 릴리스별로 저장하고 섞지 않습니다. 인코더 릴리스가 바뀌면 다음 사이클이 새 공간에서 다시 계산합니다.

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

## 클라우드 설치 (PRD §3 D16)

GCP 에 CRM VM(`g9-crm`) · MQ VM(`g9-mq`)을 만들고, 휴대폰 · PC 용 CRM 화면(Apps Script 웹 앱)을 붙입니다. 설치는 사용자가 Cloud Shell 에서 키트로 합니다. 자세한 절차 · 비용 · 보안 · 지우기는 [cloud/README.md](cloud/README.md) 에 있습니다.

```bash
bash cloud/make_kit.sh                                  # 개발 환경: g9-crm-kit-v0.12.12.tgz 만들기(전용 주소 화면 cloud/web/dist 도 — npm ci 의 @firebase/* 로 빌드)
# Cloud Shell (키트 업로드 뒤):
rm -rf g9-crm-kit && tar xzf g9-crm-kit-v0.12.12.tgz && WEB_MODE=firebase APPROVERS="ariranginternational@gmail.com" WEBHOOK_MODE=cloudrun AAA_NORM_BUCKET=g9-g9auto-data AAA_VM=g9-collector bash g9-crm-kit/cloud/bootstrap.sh
# → 끝 줄 "v0.12.12 crm-ok mq-ok" · 전용 주소(WEB_URL · WEB_RESULT · 운영자 할 일) · MQ /studio 한 줄 명령 2개(aaa → 수집기, studio → STUDIO VM) · ERP 원장 폴더 공유 대상(g9-crm-drive@…) · STUDIO 사진 페이지(MQ /studio) · 정형 문구 v1 승인 대기 · 버킷 이름 · 문의·검색(AAA 시험 대역) · X5 주소 · WhatsApp 웹훅(Cloud Run 중계 주소 · 다음 순서) · Telegram 웹훅(같은 중계 · 순서 ①~⑤) · 관리 화면 터널 명령 · 빠진 자격 증명
```

PC 의 PowerShell 에서(`windows/g9crm-install.ps1` — 0.8.0 이상 0.13.0 미만 키트 중 가장 높은 판, Cloud Shell 에 올리고 같은 명령을 실행, gcloud 가 없으면 붙여넣을 한 줄을 클립보드로, 끝의 다음 할 일은 키트 판에 맞춰 — 0.11 은 웹 게시 인계 · 웹 시안 단계, 0.12 부터 정형 문구 승인 · 웹 함수 연결):
```powershell
cd $HOME\Downloads      # 키트와 g9crm-install.ps1 을 둔 폴더
powershell -NoProfile -ExecutionPolicy Bypass -File .\g9crm-install.ps1 -ExpectedSha256 <키트 SHA-256 앞 8자>   # 이어 보기: -Watch · 수동: -Manual
```

- **만드는 것:** 전용 서비스 계정 2개 · CRM 전용 버킷 `g9-crm-data-<프로젝트>`(권한은 CRM 서비스 계정 · 승인자 · 프로젝트 소유자만, 소프트 삭제 끔) · Cloud NAT · 방화벽(IAP SSH · 서브넷 안 AMQPS 허용 800, 그 밖 전부 차단 900) · VM 2대(외부 IP 없음). MQ 는 RabbitMQ TLS 5671 · vhost `/vector` · `/crm` · `/studio`(v0.11.0, 계정 crm · aaa · studio), CRM 은 PostgreSQL 16 + pgvector · Node 22 · systemd 서비스(`g9-crm-admin` · `g9-crm-sync` · `g9-crm-wa-webhook` · `g9-crm-wa-worker` · `g9-crm-tg-webhook` · `g9-crm-tg-worker` · `g9-crm-tg-user` · `g9-crm-web-posts` · `g9-crm-studio`).
- **전용 주소 (v0.12.7):** https://g9-crm.web.app — 같은 CRM 화면을 Google 로그인으로(Firebase Hosting · Cloud Run `g9-crm-api` → CRM VM 웹 API :8794 · 계정 표 `crm_web_users` · 역할 승인자 · 직원 · 보기 전용). `WEB_MODE=firebase` 로 bootstrap, 운영자 할 일은 콘솔 한 곳(OAuth 리디렉션 URI) — `cloud/README.md` 23장.
- **CRM 화면:** `cloud/apps_script/` 의 `Code.gs` · `Index.html` · `appsscript.json` 을 script.google.com 에 붙여넣고 `BUCKET` 을 바꾼 뒤 웹 앱(실행 사용자 나 · 액세스 나만)으로 배포 → `…/exec` 주소. G9 AUTO TRADERS 디자인(키트 0.7.0): 대화(첫 탭 — 고객 목록 · 대화 · 고객 · 거래 정보, [승인 요청]) · 고객 로그 · 거래 진행(13단계 — 0.12.6, 그 전 14단계) · 발송 승인 · 문의·검색 · 메시지 로그 · 요약 탭.
- **문의·검색 (v0.4.1, PRD §3 D17):** 문의마다 **입력 값**(CRM 이 읽은 조건)과 **AAA 반환 값**(검색 대역 · 기준 · 4.1 단계 · 결과 표 · CRM 판단 · 제시 가격), 그리고 화면에서 문의를 넣어 보는 **문의 시험**(`INQUIRY_TEST` → `state/tests/<id>.json`, 발송 · 저장 없음). AAA 의 MQ 검색이 생기기 전까지는 `AAA_NORM_BUCKET`(→ VM `CRM_AAA_NORM_BUCKET`)을 주면 AAA 버킷 `norm/` 일자 파일로 시험 대역 검색(시험 콘솔과 같은 코드, "시험 대역 T(문장 임베딩 아님)"), 주지 않으면 "AAA 연결 전 — 반환 값 없음" 과 보낼 X2 요청만. VM 서비스 계정은 IAM 조건으로 `norm/` 읽기 · 목록만 받습니다.
- **AAA 검색 MQ · X5 (v0.5.0, PRD §3 D18 — 사용자 결정 "권장 순서 수용>1.2.3 순차 진행 요청"):** `crm cloud-sync` 가 `CRM_AMQP_URL` · `CRM_AMQP_CA`(bootstrap 이 MQ VM 에서 옮김)로 RabbitMQ 에 붙어 문의·검색의 시험 실행을 **X2 → X3**(`AmqpSearchClient` — TLS · 자체 CA, publisher confirm · mandatory, `crm.search.reply` passive, 형식 오류 답 → DLQ, 끊기면 재연결, `vector.control` 로 활성 release)로 먼저 보내고, 답하지 못하면 `norm/` 시험 대역(없으면 연결 전)으로 대신합니다 — 차단기 60초~10분. `AAA_VM=g9-collector` 를 주면 AAA VM 에 태그 `g9-aaa` · 방화벽 `g9-allow-x5` 를 두고 **X5**(`HttpLotSource` — `POST /x5/lots`, 메타데이터 서버의 Google 서명 ID 토큰, 공유 비밀 없음)를 켭니다. 확인: `sudo g9crm mq-check` · `sudo g9crm x5-check`. AAA 쪽 사양: [docs/AAA_MQ_WORKER.md](docs/AAA_MQ_WORKER.md) · [docs/AAA_X5_HTTP.md](docs/AAA_X5_HTTP.md) — AAA 가 만들기 전까지 두 클라이언트는 **실제 RabbitMQ · HTTP 모의 서버로만 확인됨(AAA 와는 미확인)**.
- **버킷 다리:** `crm cloud-sync` 가 30초마다 화면의 요청(`requests/<id>.json`)을 관리 화면과 같은 경로로 처리하고(번호를 DB 에 먼저 잡아 한 번만 적용) 상태 파일(`state/summary.json` · `messages.json` · `approvals.json` · `inquiries.json`, 가린 사본만)을 올립니다. 발송은 꺼진 채(`WA_SEND_ENABLED=false` · `TG_SEND_ENABLED=false`)입니다.
- **WhatsApp 번호 연결 · ERP 접속 포인트 (v0.8.0, PRD §3 D23):** `WEBHOOK_MODE=cloudrun` 이면 Cloud Run `g9-crm-wa-relay`(`*.run.app`)가 요청을 바꾸지 않고 VM 내부 IP:8791(caddy)로 넘김 — VM 외부 IP · 도메인 없음. VM 에서 `cred set wa-hook` → `wa app` → `privacy` → Meta 확인 및 저장 → `wa connect`(1회용 Embedded Signup v4 페이지 · 코드 교환 · 앱 구독) → 시험 메시지 → `wa sync`(연락처 · 과거 대화, 24시간 안 · 한 번). 웹훅은 자기 uid · 수신함 전용 DB 계정. ERP 는 거래 변경 피드(`erp feed|ack|link|unlink|status`, 계약 `erp-feed/0.1`, [docs/ERP_INTERFACE.md](docs/ERP_INTERFACE.md))만 — 보내는 것 없음.
- **Telegram 수신 (v0.9.0, PRD §3 D24):** 회사 Telegram 계정(같은 회사 번호)에 CRM 봇을 Telegram Business 챗봇으로 연결 → 같은 Cloud Run 중계 → VM caddy `/webhooks/telegram` → `crm tg-webhook`(127.0.0.1:8793 · 비밀 헤더 확인 · 수신함 전용 DB 계정 · 봇 토큰 없음) → `crm tg-worker`(허용한 회사 계정만 — 연결 상태와 상관없이 처리, 아직 허용하지 않은 계정의 것만 7일 보류 · 연결 조회가 일시 장애면 미뤘다가 다시(7일까지) · 고객 `CTG-…` · 메시지 로그 · 수정 · 삭제 표시(삭제가 메시지보다 먼저 와도) · 회사 쪽 답장은 직원 / 자동 · 예약 / 봇 구분, 고객 계정의 자동 응답은 완료로(문의 아님) · 첨부 20MB 이하 → CRM 버킷 `media/telegram/`(일시 장애는 7일까지, 파일 오류는 5번 다시 받기 · `tg media-retry`) · 문의 — Claude 해석기에는 고객 이름을 가린 사본(차량 제조사 · 차종 낱말은 그대로)) — 받기만(`TG_SEND_ENABLED=false`) — 0.10.0 부터 발송은 회사 계정 세션(아래 '바이어 연동'). VM 에서 `cred set telegram`(저장 전에 그 봇을 보이고 `yes`) → 회사 계정 앱 › 설정 › Telegram Business › 챗봇(0.12.11: 대화 범위 '모든 1:1 대화'(제외 목록) — 개인 대화만 제외) → `tg status` → `tg allow <사용자 ID>`(ID 없이는 허용 대기 목록만). 공개 주소가 바뀌면 설치가 웹훅을 다시 등록(실패하면 `!!` 줄 · 다음 실행 때 다시). 문서: [cloud/README.md](cloud/README.md) 18장 · [docs/VM_COMMANDS.md](docs/VM_COMMANDS.md) · 결정 [docs/TELEGRAM_CHANNEL_REVIEW.md](docs/TELEGRAM_CHANNEL_REVIEW.md) 10장.
- **v0.9.1 — Telegram 연결 고침:** VM 에서 `cred set telegram` 이 `getMe · TypeError` 로 멈추던 것 — Node.js 가 주소(IPv4 · IPv6)마다 250ms 만 기다려, IPv6 경로가 없는 VM 에서 먼 api.telegram.org 연결이 끊김. 모든 `crm` 프로세스가 IPv4 먼저 · 주소당 5초(`packages/agent/src/net-defaults.ts`), 실패하면 원인 코드(`ETIMEDOUT/ENETUNREACH` 등), 토큰 명령은 응답 없는 호출을 1.5초 · 3초 뒤 두 번 더. Telegram 발송은 0.10.0(회사 계정 세션).
- **바이어 연동 검토 (PRD v1.27 §3 R13 — v1.28 에서 결정 · 0.10.0 으로 만듦):** 사용자의 ERP(재고 관리 대장 — 브라우저 단일 HTML 앱)의 바이어 정보 · 계약 · 대차를 CRM 에 읽기 전용으로 들이는 길(원장 JSON 에서 바이어 · 계약 · 대차만), Telegram 연락처(친구 목록)와 바이어 잇기(챗봇은 연락처를 못 읽음 → Telegram Desktop 연락처 내보내기 · 손 연결), 대화 탭 '바이어' 목록과 [Telegram · WhatsApp 에서 열기]. 확인 사항 Q88~Q95 — [docs/BUYER_LINK_REVIEW.md](docs/BUYER_LINK_REVIEW.md).
- **바이어 연동 (v0.10.0, PRD §3 D25):** ① ERP 일 마감 원장(`재고관리대장_원장_마감_YYYYMMDD.json`, Google Drive 폴더 — 권한 없는 전용 서비스 계정 `g9-crm-drive` 에 뷰어 공유, VM 이 IAM Credentials 로 15분 읽기 토큰)을 30분마다 읽어 바이어 · 계약 · 대차만 읽기 전용 거울로(`src/erp/` — 원장 파일은 메모리에서 뽑고 버림, 실패하면 이전 거울 그대로) ② 회사 Telegram 계정의 사용자 세션(MTProto, GramJS 2.26.22 고정 — `src/telegram/user/`): 연락처를 바이어와 맞춰 맞은 것만 저장 · 담당자가 승인한 메시지를 회사 계정으로 발송(`TG_SEND_ENABLED` — 간격 · 하루 상한 · FLOOD/PEER_FLOOD 멈춤) ③ 바이어 ↔ 고객 연결(전화 · Telegram 연락처 · 손 — `src/buyers/link.ts`), `state/buyers.json`, 전체 번호는 바이어에 연결된 고객만(Q91) ④ 화면: 대화 탭 [대화 | 바이어] · 정렬 6가지 · 바이어 칸(바이어 정보 · 계약 내역 · 대차 내역) · 대화 시작 링크 · 계약 후보 · 단계 7 · 10 · 13 제안. VM 에서 `erp drive <폴더 URL>` · `erp import` · `cred set tg-user` · `tg send on` · `tg user`. 문서: [cloud/README.md](cloud/README.md) 19장 · [docs/BUYER_LINK_REVIEW.md](docs/BUYER_LINK_REVIEW.md) 1.1.
- **발송 승인 — 승인 토큰 인증 · 자동 승인 발송 검토 (PRD v1.42 §3 R18 — `docs/SEND_APPROVAL_REVIEW.md`):** 사용자 요청 "검토: 발송승인>승인 토큰 인증>자동 승인 발송 (별도 수동 승인 방식 이용하지 않음)" — Telegram 은 지금도 승인 뒤 자동으로 나가고, 빠질 것은 승인자 자신의 글을 [승인 요청] 뒤 다시 [승인]하는 두 번째 누름. 권장 **A안**: 전용 주소에서 승인자 역할 계정의 [보내기] = 승인(승인 토큰 = Firebase ID 토큰 · 관문 그대로 · `decided_by web:<이메일>` · 30초 취소 창). 차량 제시 · Apps Script 화면 · 직원 초안은 두 단계 그대로, WhatsApp 밖(Q115), STUDIO 승인키는 Catalogue-STUDIO 와 함께 후속(D-a), 사람 없는 규칙 자동 승인(C)은 소유자 결정 뒤. 키트 0.12.11 에서 A안을 만듦(소유자 결정 2026-10-26 — PRD §3 D37): 전용 주소 승인자의 [보내기] · 30초 취소 창 · [보내기 취소], STUDIO 승인키는 D-a 대신 VM 보관 + 로그인 토큰(Q181 — 전용 주소 [사진 페이지 승인]).
- **CRM 화면 전용 주소 · Google 로그인 검토 (PRD v1.39 §3 R17 — `docs/CRM_FIREBASE_LOGIN_REVIEW.md`):** 사용자 요청 "erp, studio와 동일한 방식으로 firebase URL 로그인 방식 검토" — ERP 키트 v0.3.0 과 같은 **G안**을 권장: Firebase Hosting `g9-crm.web.app`(같은 프로젝트 `g9auto` — Firebase · Google 로그인은 ERP 가 켬) + Google 로그인 + 등록 계정, `/api/v1/*` 만 Cloud Run `g9-crm-api`(caddy · 권한 없음) → 방화벽 `g9-crm-allow-web-run`(태그 하나 · 포트 하나) → CRM VM `g9-crm-sync` 의 웹 API (토큰 확인을 DB 전에 · Apps Script 함수 6개와 같은 답 · 요청은 곧바로 처리). 화면은 `Index.html` 의 `call()` 이 두 길(Apps Script · 전용 주소)에서 돎. 대안 S(Cloud Run 앱이 버킷을 읽고 씀) · A(Apps Script 그대로). 만든 것 없음 — 확인 사항 Q159~Q164.
- **CRM ↔ Automotive ERP MQ 자료 공유 검토 (PRD v1.35 §3 R16 — `docs/CRM_ERP_MQ_REVIEW.md`):** 소유자 방향 — 병합 검토의 ERP 쪽 일은 AUTOMOTIVE-ERP 프로젝트에서, 통로는 나중에 MQ. HTML 단계에는 MQ 를 쓰지 않고 계약 · 받는 코어만 MQ 모양으로, 클라우드 ERP 뒤 얇은 알림 `g9-erp-events/1` + 읽기 API `g9-erp/1` + 제안 수신함(첫 판은 HTTPS 폴링, `/erp` 는 조건이 생길 때). ERP 세션에 넘길 글은 7장. 확인 사항 Q144~Q157 — 만든 것 없음.
- **CRM · ERP 병합 검토 (PRD v1.34 §3 R15 — `docs/CRM_ERP_MERGE_REVIEW.md`):** 재고관리대장(ERP 대용 로컬 HTML v132)과 CRM 을 합칠지 — 지금은 합치지 않고 안 C(공유 계약: 공용 ID 규칙 · 버전 붙은 데이터 계약 · 칸마다 주인 하나, 반대쪽은 제안만)를 안 A(다리)의 크기로 시작하기를 권장. 1차는 CRM 거울 보강만, ERP 는 v133 패치 1개, 클라우드 ERP 착수 때 어댑터 교체. 확인 사항 Q128~Q143 — 만든 것 없음.
- **파일 · 사진 · DM 전송 검토 (PRD v1.29 §3 R14 — v1.32 에서 결정, §3 D28):** ① ERP 계약서 PDF(ERP 클라우드 폴더의 `CONTRACT_{모델}_{VIN8}_{바이어}_{차수}.pdf` — 키트 0.13.0, P/I PDF 의 출처는 Q123) ② AAA \| STUDIO 사진 · 템플릿(사진은 STUDIO 페이지 링크 — 키트 0.12.0, 대화 안 사진 앨범은 0.14.0) ③ 정형 문구(키트 0.12.0). 확인 사항 Q99~Q112 → 결정, 새 질문 Q123~Q127 — [docs/FILE_PHOTO_DM_REVIEW.md](docs/FILE_PHOTO_DM_REVIEW.md) 1.1.
- **웹 게시 인계 · 웹 시안 (v0.11.0 = v0.10.0 + v0.6.2 · v0.6.3 · v0.7.1 합침, PRD §3 D26 · D27 — 아래 두 절; v0.11.1 은 0.6.3 · 0.7.1 을 거친 DB 의 옛 마이그레이션 이름 `007_web_posts` · `008_web_drafts` 를 `012` · `013` 으로 알아보는 설치 고침):** 웹 플랫폼이 승인키로 공개한 WhatsApp 게시 → CRM 발송 승인 대기(`g9-crm-web-posts`, 전송 X6), 웹 시안 요청 · 상태 · CRM 승인(MQ VM vhost `/studio`, `g9-crm-studio`, 관리 화면 **웹 시안**, 전송 X7). 마이그레이션 `012_web_posts` · `013_web_drafts`. Apps Script 는 0.11.0 에서 그대로(`crm-0.10.0`). v0.12.0: 웹 게시 인계는 기본 꺼짐(`sudo g9crm web-posts on` — 0.11.0 에서 켜 둔 VM 은 켜진 채) · 바이어 단위 광고 거부 · 고객 사진 페이지 배포의 게시는 광고로 보내지 않음 · 상태 줄 `[STUDIO]`(PRD §3 D28).
- **v0.12.12 — 날짜 없는 탐색: 경매 분석의 0대 답도 norm/ 으로 (2026-10-27, PRD §3 D38):** 소유자 확인 요청 "문의.검색>여전히 날짜 미입력 조회시>조회 안됨 메세지 확인" — 소유자 VM 에서 MQ 답 4건이 모두 0대(경매 분석 수집기는 T 로 후보를 먼저 고르고 범위는 뒤 — R9, CRM 의 T 는 시험용 해시)였고 0.12.10 은 빈 답을 그대로 받아 `norm/` 대신 경로에 닿지 못함. 출품 상태가 실린 답을 아직 받지 못한 동안 MQ 의 0대 답도 쓰지 않고(`norm/` 이 있을 때) 그 탐색은 `norm/` 으로 · 다음 정시까지 MQ 쉼, 받은 뒤에는 0대 답이 답. `sudo g9crm status` [MQ 검색]의 '출품 창' 줄 · 로그 `mq search empty-before-window`. DB · Apps Script(`crm-0.12.11`) 그대로 — [cloud/README.md](cloud/README.md) v0.12.12 절.
- **v0.12.11 — [보내기] 한 번 · 30초 취소 창 · STUDIO 승인키 VM 보관 + 로그인 토큰([사진 페이지 승인]) · 고객 메시지 수신 점검 · 고객 사진 보기 · 배포 뒤 링크 초안 자동 (2026-10-27, PRD §3 D37 · R21):** 소유자 요청 4건과 답 3건("VM 보관 + 로그인 토큰" · "[보내기] 한 번" · "눌러서 보기 · 14일") — ① [보내기] 한 번: 전용 주소의 승인자는 Telegram 글(직접 쓴 글 · 바이어 글 · 정형 문구 · 사진 페이지 링크)을 [보내기] 한 번으로 보냄(초안 + 같은 회차 승인, 화면 글의 지문이 VM 의 글과 같을 때만, 기록 `web:<이메일>` · 메모 '바로 보내기 — 전용 주소 로그인'); 모든 Telegram 승인은 30초 뒤에 나가고 그 안에 [보내기 취소](`DISPATCH_CANCEL` — 전용 주소는 웹 API 가 그 자리에서 · 관리 화면, Apps Script 화면에는 없음 · 창이 지난 것과 발송기가 시도한 것은 거절) — `sudo g9crm tg send delay <초>`(화면 문구도 이 초). 차량 제시 · Apps Script 화면 · 직원 글은 두 단계 그대로. ① [사진 페이지 승인]: STUDIO 승인키를 VM 에 한 번 보관(`sudo g9crm cred set studio-key` — root 0600, g9-crm-studio 만 읽음), 전용 주소의 승인자(등록한 STUDIO 계정)가 Google 로그인 30분 안 · 번호판 · VIN 라벨 확인으로 승인 → g9-crm-studio 가 배포(`027_studio_approve`). ④ 배포되면 T11 [링크 보내기] 초안이 발송 승인에 저절로(`crm:auto`, 페이지마다 한 번 — `sudo g9crm studio pages link on|off`). ② 수신 점검: `status` 의 마지막 수신 · 허용된 연결 없음 · 꺼진 연결, `tg status` 의 [수신 점검](14가지를 차례대로 ✓ · !! · -), 회사 계정 세션이 30분마다 세는 'Business 봇이 받지 못한 고객 대화'(챗봇 대화 범위 밖 — 건수만), 화면 요약 'Telegram 받기' 카드(`summary.json telegram_receive`); 챗봇 설정은 "대화 범위: '모든 1:1 대화'(제외 목록) — 개인 대화만 '제외'에 추가. '선택한 대화만'은 쓰지 않음. 권한: 모두 끔(잠겨 켜진 항목은 그대로)". ② 고객이 보낸 사진: 600 KB 이하 화면 사본(`previews/`, 14일 — `028_message_previews`)을 말풍선의 [사진 보기]로(승인자 · 직원). 검토만: 사진 카탈로그 참조 링크 · 승인 뒤 대화창 전송(R21 — [docs/CATALOG_LINK_REVIEW.md](docs/CATALOG_LINK_REVIEW.md), 권장 3-1 차량 제시마다 STUDIO 고객 페이지 · 다음 키트 4-2, 확인 사항 Q199~Q205). 새 확인 사항 Q206~Q209 는 권장 기본값. 출시 전 검토 3건(높음 없음)의 반영 — 누른 지 2분 넘은 [보내기] · 그 사이 바뀐 G9 계좌는 카드에 남김, 정형 문구의 ERP 줄 순서 · 바이어 이름을 VM 과 같게(`buyers.json text_name`), [사진 페이지 승인]은 누른 때부터 30분, 이미 링크 초안이 있으면 자동 초안 없음, '꺼진 연결' !! 는 허용한 회사 계정의 연결이 모두 꺼졌을 때만, 받지 못한 대화의 저장 연락처는 ERP 바이어 · 진행 거래 · 30일 안 문의 고객만, 화면 사본은 8000 px · 25 Mpx 이하 원본만 · 14일 넘은 메시지는 없음 · 일시 오류는 3번 다시 · 예전 그림은 회차 뒤 20건씩. Apps Script `crm-0.12.11`
- **v0.12.10 — Telegram 고객 대화 · 날짜 없는 탐색의 결과 · 새 문의 자동 탐색 → 추천 → 선택 → 마킹 → 추적 · 검색 결과의 사진 참조 (2026-10-26, PRD §3 D36):** 소유자 요청 4건 — ② 수집기가 출품 창(AAA 계약 §8)을 아직 못 쓰면(결과에 `listing_state` 없음) 그 시까지 날짜 없는 탐색은 `norm/` 대신 경로로, [탐색]도 `norm/` 결과를 저장, 시험 대역에 출품 창 ④ AAA `lot_norm.vis` 로 `norm/` 결과에 VIS — [사진 보기] · [차량 제시] · 추적 ③ 고객 문의마다 그 조건으로 AAA 검색을 저절로 저장(`crm:auto` · 최근 3일 · 한 번에 2건 · 실패 10분 뒤 3번까지 · `026_auto_search` · `sudo g9crm search auto [on|off]`) → 대화 띠의 추천 · 고르기 → [차량 제시] → 발송 승인 → 마킹(D31) → 추적(차마다 최근 사건), 거래 자동 이동은 그 거래의 문의 단위로. 확인 사항 Q193~Q198 은 권장 기본값. AAA 작업 지시 5판. Apps Script `crm-0.12.10`
- **v0.12.9 — 진행 중 출품 제시 · 날 제한 없는 탐색 · 탐색번호 INQ_ · 거래번호 삭제 · 새 거래는 문의에서만 · 보류 · 취소는 손으로만 · 고객별 ERP 거래 단계 연동 (2026-10-26, PRD §3 D35 · R19 · R20):** 소유자 답 Q168 · Q169 · Q171 · Q173 · 번호 체계와 추가 요청 3건 — ① 진행 중 출품도 예측 낙찰가로 제시(Q67 을 바꿈), 발송 승인 카드에 '경매 상태'(오늘 경매 · 결과 미확인 — 승인 전 확인) ② 날짜 없는 탐색은 날 제한 없음(X2 `horizon_days: null` — AAA 계약 1.3, 설정 `listing_horizon_days` 없앰), 유찰은 회차 마감까지 ③ 탐색번호 INQ_YYMMDD-NNN(`024_inquiry_no_underscore`) → 견적번호 PI_ · 계약번호 G9_ 는 ERP 번호 그대로 ④ 거래번호(D-0012)는 화면에서 사라짐 — 거래 이름은 번호 사슬, 새 거래는 문의에서만, 견적 번호 · 금액은 ERP 에서만 ⑤ 보류 · 취소 거래는 손으로만(취소도 손으로 옮길 수 있음) ⑥ 고객별 'ERP 거래' 목록 · ERP 단계 칩, 입금 전 P/I(견적)도 미러에(`025_erp_pi_docs`), ERP 문서에 이어진 진행 거래는 ERP 사실대로 앞으로만 자동 이동 · 하나만 맞는 문서는 자동 연결(`sudo g9crm erp auto off` 로 끔) ⑦ 카카오톡 ID · 링크 가리기(가리기 결함 고침). 검토만: 카카오톡 웹훅(R19 — [docs/KAKAO_REVIEW.md](docs/KAKAO_REVIEW.md)) · ERP 바이어 등록(R20 — [docs/ERP_BUYER_REGISTRATION_REVIEW.md](docs/ERP_BUYER_REGISTRATION_REVIEW.md)). ERP v133 요청: [docs/ERP_INTERFACE.md](docs/ERP_INTERFACE.md) §11, AAA 작업: [docs/AAA_LISTING_TASK.md](docs/AAA_LISTING_TASK.md) 4판. Apps Script `crm-0.12.9`.
- **v0.12.8 — 날짜 없는 탐색 · 탐색번호 · 거래 진행 3묶음 · 거래 현황 · 사진 참조 (2026-10-25, PRD §3 D34):** 사용자 수정 요청 6건 — ① 날짜 없는 검색(임의 검색 · 대화 [탐색] · 문의 시험 실행)은 경매 진행 중 · 진행 예정(출품 확정) 전체(X2 출품 창 진행 중 · 예정 30일 · 유찰, norm/ 대신 경로는 오늘 이후 모든 날짜, 진행 중은 조회만 — Q67) ② 탐색번호 INQ-YYMMDD-NNN(`022_inquiry_no`) · 탐색 대상 '차종·세대 \| 하위군' · [새 거래]의 문의 선택 · 기록 줄 "INQ-… 새 거래 — 1 인쿼리 '…' · D-…" ③ 거래 진행 3묶음 안 거래가 있는 단계만(개수) ④ 거래 현황 진행 · 보류 · 완료 · 취소(저장 값 그대로, `summary.json counts.deals_by_status`) ⑥ AAA 반환 값에는 계약상 사진 칸이 없음을 확인 — 검색 결과 차마다 X5 로 사진 장수 · 보관 · 추출 · 상태, [사진 보기]에 못 받은 이유. ⑤ 는 검토(아래). Apps Script `crm-0.12.8`.
- **v0.12.7 — 전용 주소 https://g9-crm.web.app · Google 로그인 (2026-10-25, PRD §3 D33):** 사용자 요청 "URL 관련 운영자 할일 설명 요청 / 실행 방안&실행 코드 생성 요청 / Cloud Shell 에서 WEB_MODE=firebase 를 붙여 bootstrap 을 실행합니다(APPROVERS= 도 같이)." — 검토 R17 의 G안을 구현, Q159~Q164 는 권장 기본값. VM `crm cloud-sync --web`(Firebase ID 토큰 · 역할 · Code.gs 와 같은 요청 검사 · 회차 깨움), 같은 `Index.html` 의 두 길(로그인 · 로그아웃 · 역할), `bootstrap.sh WEB_MODE=firebase|off` · `cloud/web_firebase.sh` · `cloud/web/deploy_hosting.mjs`, `sudo g9crm web` · `web user …`, 마이그레이션 `021_web_users`, Apps Script `crm-0.12.7`.
- **v0.12.6 — 대화 단계 값 · 13단계 · ERP 단계 사실 · 대화의 인쿼리 진행 · 임의 검색 이력 · 검색 사진 (2026-10-25, PRD §3 D32):** 사용자 요청 5건(대화 내역 별 단계 속성 값 · 인쿼리 단계 진행 · 문의·검색 확인용 · 임의 검색 이력 · 검색 결과 AAA 사진). 소유자 답: Claude Opus 5.5 · 낮은 노력, "모두 제안", 완납 확인 · 계약 완료 → 9 대금 완납, 한 번에 0.12.6. 새 서비스 `g9-crm-stage`(메시지마다 단계 0 · 1~13 — 가린 글만, 제안만; `sudo g9crm stages` · `backfill` · `export`), 요청 `MESSAGE_STAGE` · `INQUIRY_SEARCH` · `PROPOSAL_DRAFT` · `SEARCH_THUMBS`, 마이그레이션 `019_stages13` · `020_message_stages`, ERP 피드 `erp-feed/0.2`, Apps Script `crm-0.12.6`.
- **v0.12.5 — AAA 인쿼리 마킹 · 고객별 추적 · 이전 회차 사진 고르기 (2026-10-24, PRD §3 D31):** 수집기 세션이 만든 "CRM 고객 인쿼리 → AAA 검색 → 선택 차량 마킹 → AAA 고객별 추적"(수집기 v7.12.21, MQ `/studio` 계약 `mark.set` · `mark.clear` · `mark.list` → `mark.result` · `mark.state` · `track.event`)의 CRM 쪽. 소유자 답: "0.12.5 로 지금 만듦" · 마킹 대상 "차량 제시 승인 때 자동 + 검색 결과에서 직접" · 추적 끝 "거래 종료 때 자동 + [추적 끝] 단추". 승인된 차량 제시의 차(문의한 고객 본인에게 간 것)를 `g9-crm-studio` 가 수집기에 마킹(고객 id · 문의 id 만 — 이름 · 연락처 없음) · 문의·검색의 검색 결과 체크 → [AAA 추적 시작] (`MARK_SET`) · 고객의 거래가 모두 끝나면 자동 `mark.clear` · [추적 끝](`MARK_CLEAR`) · [추적 새로 고침](`MARK_LIST`) · 추적 소식(재출품 · 시작가 변경 · 결과 — 낙찰가는 내부 확인용 · 다른 경매장 동시 출품 · 14일 재출품 없음)을 대화 탭 고객 정보의 'AAA 추적'에. 마이그레이션 `018_marks`, 상태 파일 `state/marks.json`(출품 키 없음), MQ VM 바인딩 6개 · 권한, Apps Script `crm-0.12.5`. [썸네일 ▾]에서 이전 회차 출품의 사진도 고르기(수집기 v7.12.20 부터 페이지가 그 출품을 씀).
- **v0.12.4 — 썸네일 보기 · 고르기 · 고객 페이지 · KOLON (2026-10-19):** 소유자 요청 "생성 요청 · 수집기가 썸네일 내주는 기능 · 썸네일 보기.고르기 기능" — 수집기 쪽은 수집기 세션(v7.12.18), CRM 쪽은 이 판: [사진 페이지 요청]에서 차마다 썸네일(VM 이 수집기 X5 `GET /x5/thumb` 로 받아 CRM 버킷 `thumbs/` 에 24시간, 소유자 화면만 — `STUDIO_THUMBS` · Code.gs `getThumbs` · `getThumbPack`), 차당 한 출품 24장 고르기(순서 = 페이지 순서, 첫 장 대표) → [고른 사진 저장] = MQ `photos.extract {draftRequestId}` → `photos.extracted` → `state/photo_picks.json`, ③ [요청]은 그 고름의 요청 번호로(`picks_request` — 수집기가 그 요청에만 고른 사진을 실음). STUDIO 0.3.0 고객 페이지: 승인 때 '번호판 · VIN 라벨을 확인했습니다' 체크(`plateChecked`, 가림은 선택), 고객 전용 주소 · 만료, 거래 종료 + 15일(`sudo g9crm studio pages keep <일수>`)에 `g9-crm-studio` 가 `crmRemovePage`. 1:1 차량 제시 · 폴더 요청에 KOLON 포함(소유자 결정 — PRD Q124 닫음). 마이그레이션 `016_photo_thumbs` · `017_customer_pages`, Apps Script `crm-0.12.4` — PRD v1.37 §3 D30 · `cloud/README.md` v0.12.4 절.
- **v0.12.3 — 사진 정보 확인 (2026-10-19 결정):** 차량 제시 카드의 [사진 페이지 요청]을 열면 카드의 VIS 로 수집기에 사진 정보를 묻고(화면 요청 `STUDIO_PHOTOS` → MQ `/studio` `photos.info` → 수집기 `photos.ready` → `state/photo_info.json`) 차마다 경매장 사진 · 추출 · G9 촬영 · 페이지에 들어갈 사진 수, 넣을 수 없는 까닭, '수집기 자료에 없음'을 보임(고객 사진 페이지가 꺼져 있어도 — 정보만). 소유자 결정: 고객 사진 페이지에 경매장 사진(K Car · 오토벨 · KOLON) — 승인자가 번호판 · VIN 라벨 확인, 가림은 선택 · Firebase Hosting 주소 · 거래 종료 +15일 삭제(다음 판). CRM 은 KOLON 차의 사진 페이지 요청을 더는 거절하지 않음(1:1 차량 제시의 KOLON 제외는 그대로; 2026-09-27 KOLON 수집 승인 조건과의 충돌은 PRD Q124 에서 소유자 확인). 고객 요청이면 `draft.request` 에 `audience: customer`. 마이그레이션 `015_photo_info`, MQ `/studio` `photos.*` 바인딩 · 권한, Apps Script `crm-0.12.3` — PRD v1.36 D29 · `cloud/README.md` v0.12.3 절.
- **v0.12.2 — 사진 페이지 진행 표시 (2026-10-18 결정):** STUDIO 사진 페이지가 만들어지는 진행을 CRM 화면에도 — 차량 제시 승인 카드 아래 '사진 페이지 — 이 차량 제시에서 요청'과 고객 정보의 '사진 페이지'에 VM 관리 화면 '웹 시안'과 같은 상태 말 · 단계와 시각(CRM 요청 · STUDIO 시작 · 자료 수령 · 시안 완료/실패 · 승인 · 배포) · 실패 단계와 코드 · 다음 할 일 · STUDIO 차례 동안 '마지막 소식 n분 전', 한계(15분 · 10분 + 다른 시안마다 30분 + 5분 · 35분)를 넘으면 '소식 없음 n분'(30초마다 다시 셈). VM 은 `state/web_pages.json` 에 `updated_at` · `steps` · `quiet_after` · `dispatches` 를 더함(DB · MQ 계약 변경 없음), Apps Script `crm-0.12.2`. STUDIO 쪽 세부 단계는 STUDIO 웹 관리 화면(Catalogue-STUDIO 작업기 0.2.1).
- **v0.12.1 (0.12.0 대신 설치):** 0.12.0 + 0.11.1 의 고침 — 0.8.0 전에 STUDIO 시안 브랜치 키트(0.6.3 · 0.7.1)를 거친 DB(사용자 VM)의 옛 마이그레이션 이름 `007_web_posts` · `008_web_drafts` 를 `012` · `013` 으로 바꿔 적고 `014_templates` 만 적용(0.12.0 은 그런 DB 에서 멈춤). 멈춤 검사는 개발판 이름 `012_templates` 만. 출시 전 검토로: 마이그레이션은 새 코드를 제자리에 놓기 전에 그 코드로(멈추면 코드 · 서비스 그대로) · `crm web-posts` 는 `CRM_WEB_POSTS_HANDOFF=on` 없이는 돌지 않음 · 스위치 줄이 없는 `web.env` 는 지난 설치가 0.11.x 일 때만 켜진 채(웹 갈래 키트의 것은 꺼 둠) · 빈 DB 의 동시 첫 실행 · PC 설치 스크립트는 0.11.0 · 0.12.0 을 고르지 않음. Apps Script 그대로(`crm-0.12.0`). [cloud/README.md](cloud/README.md) 'v0.12.1'.
- **정형 문구 · 사진 페이지 (v0.12.0, PRD §3 D28):** 정형 문구 T01~T11(ko · en — 승인 대기로 설치, 사용자가 `sudo g9crm templates approve all`) · 화면 [정형 문구] → `TEMPLATE_DRAFT`(값은 VM 이 ERP 거울 · ERP 판매자 설정에서 다시 읽음) · 관문(모든 초안의 계좌 검사 — G9 계좌만 · 승인 때 확인 체크, 바이어 연결 · ERP 값 신선도, 차량 제안의 광고 거부) · [최초 연락] · [사진 페이지 요청](`STUDIO_REQUEST`, VIS) → T11 [링크 보내기]. 고객 사진 페이지는 STUDIO 쪽 변경 전까지 **기본 끔**(`sudo g9crm studio pages on|off`, Q125). 아래 '정형 문구 · 사진 페이지'.
- **VM 명령:** `sudo g9crm status | log | mq-check | x5-check | cred set anthropic | cred set wa-hook | cred set telegram | wa app|connect|status|subscribe|sync | tg webhook|status|allow <사용자 ID>|deny <사용자 ID>|media-retry | privacy | erp … | erp drive <폴더> | erp import | cred set tg-user | cred clear tg-user | tg send on|off | tg send delay [<초>] | tg contacts | tg user | templates [list|seed|approve <Txx|all>|retire <Txx>] | cred set web | cred set|clear studio-key | web-posts [on|off] | web-approval | web-sync | studio | studio-sync | studio pages [on|off] | studio pages link [on|off] | sync | version`, `sudo g9mq status | cred export aaa|studio`(명령 전체: [docs/VM_COMMANDS.md](docs/VM_COMMANDS.md)). 관리 화면은 VM 안 127.0.0.1:8765 — gcloud 가 깔린 PC 에서 `gcloud compute ssh g9-crm --zone asia-northeast3-a --tunnel-through-iap -- -L 8765:127.0.0.1:8765` 뒤 `http://localhost:8765`(Cloud Shell 웹 미리보기로는 열리지 않음).

## 웹 게시 인계 (요청 ⑤ "CRM 작업 진행 요청", PRD §3 D26 · 전송 X6)

G9 웹 플랫폼(Catalogue-STUDIO `web/`)이 승인키로 공개한 릴리스의 **WhatsApp 게시**는 웹이 직접 보내지 않고 CRM 발송 게이트로 넘어옵니다(`packages/agent/src/web`).

- **받아 오기.** `crm web-posts`(키트 서비스 `g9-crm-web-posts`, 60초마다)가 `GET <함수 주소>/postOutbox?site=g9-promo` 를 서명(`x-g9-signature: t=<초>,v1=<HMAC-SHA256(CRM_WEBHOOK_SECRET, "<t>.<METHOD> <경로?질의>.<본문>")>`, ±300초, `web/signature.ts`)해 부르고, 처음 보는 게시를 `crm_web_posts` 에 한 줄 남깁니다.
- **발송 계획.** 같은 트랜잭션에서 받는 사람마다 `crm_dispatches` 한 줄(승인 대기, `inquiry_id` 없음, `data.source = "web-release"`, 번호 = 사이트 · 게시 · 고객에서 만든 고정 값 — 다시 돌아도 늘지 않음). 받는 사람 = WhatsApp 으로 닿는 고객(번호 또는 wa_id · BSUID) 중 **WhatsApp 의 광고 · 전체 동의 기록 가운데 가장 최근 것이 동의**인 사람(같은 시각이면 철회가 이김, 그 동의와 같거나 뒤에 다른 채널에서 광고 · 전체를 철회했으면 뺌 — Messenger 의 STOP 도 STOP), `CRM_WEB_POSTS_MAX_RECIPIENTS`(기본 200)까지. 고객 문구 = `[Ad] G9 AUTO TRADERS` · 페이지 제목 · 주소 · `Reply STOP to unsubscribe.`(고객 언어 영 · 프 · 스 · 러, 그 밖은 영어 — 가격 · 내부 정보 없음, 제목(subject)도 `[Ad] <제목>` 처럼 고객 언어), `requires_template: true`.
- **승인.** `CRM_WEB_POSTS_APPROVAL=crm`(기본): 사람이 관리 화면 · Apps Script 발송 승인에서(카드에 고객 문구 그대로와 "웹 게시 인계" 내부 줄). `web-key`(소유자 결정 "자동 게시 범위>게시 승인 대상 전체"를 고를 때): `DispatchApprovals.approve` 를 `web-key:<사이트>/<릴리스>` 로 불러 수신 동의 재확인 · outbox 한 트랜잭션을 그대로 거치고, 철회한 고객 몫은 자동 반려. 문의 없는 발송의 승인은 이제 받는 사람의 그 채널 최신 광고 · 전체 기록이 철회면 막고, 웹 게시면 동의 기록이 있어야 하며 그 뒤 다른 채널의 철회도 없어야 합니다.
- **결과.** `POST <함수 주소>/postResult` 로 건수만: 받을 사람 있음 → `accepted`(보낼 때 살아 있는 발송 수), 없음 · 잘못된 게시 · 모두 반려 → `skipped`(0). **`sent` 는 보내지 않습니다**(발송기 없음, `WA_SEND_ENABLED=false`). 웹에 닿지 않으면 다음 번에 다시(웹이 답하지 않으면 그 패스의 나머지 결과도), 404 와 `skipped` 의 409 는 끝. `accepted` 의 409 는 앞선 시도가 닿고 답만 잃은 것으로 보고 계속 지켜봅니다(뒤에 모두 반려되면 `skipped`).
- **비밀 값.** `CRM_WEBHOOK_SECRET` 은 웹과 바이트까지 같아야 합니다 — 끝 줄바꿈 없이(웹 쪽은 `openssl rand -hex 32 | tr -d '\n' | … secrets:set CRM_WEBHOOK_SECRET --data-file=-`). `outbox=HTTP 401` 이면 대개 이것입니다.
- 운영(자격 증명 `sudo g9crm cred set web`, 승인 방식 `web-approval`, 한 번 돌리기 `web-sync`): [cloud/README.md](cloud/README.md) 20장.
- **v0.12.0 에서 바뀐 것.** 기본 꺼짐 — `sudo g9crm web-posts on` 으로 켬(`cred set web` 만으로는 켜지지 않음 — 그 값은 STUDIO 사진 페이지 승인에도 씀; 0.11.0 에서 켜 둔 VM 은 설치가 켜진 채 둠 — `web.env` 가 있으면 `systemctl` 로 꺼 두었어도 켜지므로 쓰지 않으면 `sudo g9crm web-posts off`) · 바이어에 이어진 다른 고객의 광고 · 전체 거부도 받는 사람에서 빼고 이미 계획한 발송도 승인하지 않음 · 비밀 값은 양쪽 모두 앞뒤 공백을 떼고 비교 · 고객 사진 페이지 배포의 게시는 광고로 계획하지 않음(`customer-page` → `skipped`) · 화면에는 '웹 게시 안내'. 운영: [cloud/README.md](cloud/README.md) 20장(PRD §3 D28).

## 웹 시안 (2026-10-12 결정 ①~⑧, PRD §3 D27 · 전송 X7)

경매장 사진(K Car · 오토벨)과 경매 출품 정보는 **CRM 승인을 거친 것만** 밖으로 나갑니다 — CRM 1:1 발송과 STUDIO 웹페이지 두 길뿐입니다. KOLON 은 v0.12.3 까지 어느 길로도 나가지 않았고(약관 제14조 해석), v0.12.4 부터 두 길 모두 포함(2026-10-19 소유자 결정 — 차량 판매 목적 배포는 무관, PRD §3 D30). 웹페이지의 길은 MQ VM 의 vhost `/studio`(계약 `g9-studio/1`, `packages/agent/src/studio`)입니다.

```
CRM 요청 (draft.request: 사유 + 사진 폴더 접두어 | VIS)  →  STUDIO 시안 생성 시작 (draft.started)  →  수집기 자료 요청 (data.request)
→ 수집기 (data.ready: 재고 피드 /2)  →  STUDIO 수령 확인 (data.received)  →  시안 생성 완료 · CRM 에 송부 (draft.ready: 미리보기 주소 · 수)
→ CRM 승인 · 배포 (관리 화면: 승인자 이메일 + 승인키 → 서명 HTTPS crmApproveDraft 한 번)  →  MQ 알림 (draft.released)
```

- **요청.** 관리 화면 **웹 시안**(`/web-drafts`) 또는 `crm studio request --photo-prefix photos/2026-10-06/글로비스_1135/ | --stock-ids A,B [--reason manual|stock|price|schedule]`. CRM 은 참조 값만 보내고 자료는 수집기가 STUDIO 에 직접 줍니다. 경매장을 알 수 없는 폴더 · 차량번호 · VIN 모양 · 없는 날짜는 거절(KOLON 폴더는 v0.12.4 부터 받음).
- **상태.** `crm studio events`(키트 서비스 `g9-crm-studio`)가 `crm.studio` 의 알림으로 `crm_web_drafts` 를 앞으로만 옮깁니다(같은 알림 · 늦은 알림 · 모르는 요청은 그대로 ack, 계약 밖은 `crm.studio.dlq`). 브로커가 확인하지 않은 `draft.request` · `draft.released` 는 1분 뒤부터 다시 보냅니다.
- **승인.** 상세 화면에서 미리보기를 본 뒤 승인자 이메일 + 승인키 → `POST <CRM_WEB_FUNCTIONS_URL>/crmApproveDraft`(`CRM_WEBHOOK_SECRET` 서명, 웹 시험 벡터 재현, 다시 시도 없음) → 200 이면 `released` + `draft.released`, 403 `not-approver` · `bad-key` · `locked` 와 409 `stale` · `expired` · `version-mismatch` · `not-review` 는 한국어 이유. 409 `superseded`(같은 사이트의 더 새 CRM 요청 시안이 웹에서 이 시안을 대체함 — 웹은 사이트마다 가장 나중에 등록된 CRM 시안만 승인받음)는 끝난 상태 **대체됨**이고, 같은 사이트의 새 `draft.ready` 가 오면 앞서 준비된 시안도 곧바로 대체됨으로 바뀝니다(승인 양식 없음 — 최신 시안을 승인). **승인키는 MQ · DB · 로그 · 버킷 · 응답 화면에 남지 않습니다.** Apps Script 화면으로는 승인할 수 없습니다. **v0.12.11(PRD §3 D37):** 고객 사진 페이지는 전용 주소의 [사진 페이지 승인]으로도 배포 — 소유자가 VM 에 한 번 보관한 승인키(`sudo g9crm cred set studio-key` → `/srv/g9-crm/.creds/studio-key.env` root 0600, g9-crm-studio 만 읽음)로 g9-crm-studio 가 같은 `crmApproveDraft` 를 부릅니다(승인자 Google 로그인 30분 안 · 번호판 확인 · 등록한 STUDIO 계정). 보관한 키도 MQ · DB · 로그 · 버킷 · 화면에는 없고, 공개 홍보 시안은 이 화면에서만 승인합니다.
- **MQ 권한.** `crm` 은 `/studio` 에서 `crm.studio` 만 읽고 `draft.request` · `draft.released` · (v0.12.3) `photos.info` · `photos.extract` 만 보낼 수 있습니다(topic 권한, 선언 권한 없음 — 실제 RabbitMQ 로 시험). 수집기(`aaa`)는 `data.ready` · (v0.12.3) `photos.ready` · `photos.extracted`. 접속 정보는 `CRM_STUDIO_AMQP_URL`(없으면 `CRM_AMQP_URL` 의 vhost 를 `/studio` 로).
- 운영(한 줄 명령 · 결과 표 · 끄기): [cloud/README.md](cloud/README.md) 21장.
- **v0.12.0 에서 바뀐 것.** 요청은 화면의 [사진 페이지 요청](고객 사진 페이지 — 아래, 기본 꺼짐)에서도 · 사이트마다 열린 요청은 고객 페이지 · 관리 화면 · CLI 를 통틀어 하나 · `sudo g9crm status` 의 줄 이름 `[STUDIO]` · KOLON 만인 차의 사진 페이지 요청도 거절.

## 정형 문구 · 사진 페이지 (v0.12.0, PRD §3 D28)

사용자 답 Q99~Q112(2026-10-17)로 만든 판입니다(웹 게시 인계 · 웹 시안을 합친 0.11.0 위에). 계약서 PDF 발송은 0.13.0, 대화 안 사진 앨범은 0.14.0 — Q112 의 판 번호가 하나씩 밀림(PRD §3 D28).

- **정형 문구.** VM 의 등록부(`crm_templates` — 유형 · 판 · 상태 · 목적 · ko/en 본문 · 변수, `messages/templates.ts`). v1 11종: T01 인사 · T02 문의 접수 · T10 감사(답장), T03 P/I · 계약 진행 · T04 송금 안내(G9 계좌) · T05 입금 확인 · T06 완납 확인 · T07 출고 · 선적 대기 · T08 B/L · 선명 · ETA · T09 서류 준비 · 발송(서비스), T11 차량 사진 페이지 안내(차량 제안). 설치는 **승인 대기**로 넣고, 사용자가 읽고 승인한 유형만 화면에 나옵니다(`sudo g9crm templates` → `templates approve all`).
- **초안.** 화면 [정형 문구] → `TEMPLATE_DRAFT`(유형 · 판 · 언어 · ERP 줄 `erp_vid` · 사진 페이지 · T08 직접 입력 — 참조만). VM 이 값을 다시 읽어(ERP 거울 · ERP 판매자 설정 `settings.seller` · 바이어 이름 또는 고객 자신의 프로필 이름 · 배포된 사진 페이지) 보통의 초안 발송으로 → 지금의 승인 · Telegram 발송기. 고친 글은 '고친 문구'(같은 검사), T04 는 고칠 수 없음.
- **관문**(초안 · 승인 · 발송 직전, `messages/gates.ts`): 목적별 수신 거부(차량 제안은 광고 거부도, 바이어 단위) · 바이어 연결이 그대로인지 · 보이지 않는 글자 · **모든 초안의 계좌 검사**(ERP 판매자 계좌만 · 승인 때 '입금 계좌 = G9 계좌 확인' 체크) · 쓴 ERP 값과 판매자 계좌의 신선도 · STUDIO 주소는 T11 에만 · 사진 페이지 링크(배포 14일 안 · 사이트의 가장 새 배포 · 사진 1장 이상 · 이 고객을 위해 요청한 페이지). [최초 연락]은 표시만.
- **사진 페이지.** 차량 제시 승인 카드의 [사진 페이지 요청] → (v0.12.3) ① 사진 정보 `STUDIO_PHOTOS` → 수집기 `photos.info`/`photos.ready` → `state/photo_info.json`(스위치와 무관) ② `STUDIO_REQUEST`(VIS 1~50, Telegram 고객만; v0.12.3 부터 KOLON 도 — 1:1 차량 제시의 KOLON 제외는 그대로) → 위 웹 시안 → 관리 화면 승인키 승인 → 고객 칸 '사진 페이지' [링크 보내기] = T11(v0.12.11: 승인은 전용 주소 [사진 페이지 승인]으로도, 배포되면 T11 초안이 발송 승인에 저절로 — `sudo g9crm studio pages link on|off`). STUDIO 0.3.0 전의 계약 대상이 공개 홍보 사이트 하나라(승인하면 홍보 사이트 교체 · 자동 게시 · 앞서 보낸 링크가 바뀜 · 경매장 사진은 STUDIO 0.3.0 · 수집기 새 판부터) **고객 사진 페이지는 기본 끔** — `STUDIO_CUSTOMER_PAGES`(`/etc/g9-crm/studio-pages.env`, `sudo g9crm studio pages on|off`). 켜는 때는 STUDIO 0.3.0 · 웹 설치 키트 0.1.10 · 수집기 새 판 · CRM 다음 키트(번호판 · VIN 라벨 확인 · 거래 종료 삭제) 설치 뒤(PRD Q125 · §3 D29).
- **그 밖.** 회사 계정이 보낸 첨부(echo)는 내려받지 않고 정보만 · 대화창 초안도 바이어 단위 수신 거부를 봄 · 초안 요청의 `attachments` 는 0.13.0 전까지 거절. 운영: [cloud/README.md](cloud/README.md) 22장.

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
node packages/agent/dist/cli.js wa-connect --result-fd 3 3>result.env            # 1회용 연결 페이지 127.0.0.1:8792 (WA_APP_ID · WA_ES_CONFIG_ID · WA_APP_SECRET · CRM_PUBLIC_URL)
node packages/agent/dist/cli.js --pglite ./crm-db wa-status [--remote] [--brief] # 연결 · 구독 · 동기화 · 마지막 웹훅
node packages/agent/dist/cli.js --pglite ./crm-db wa-sync [--type contacts|history|both]   # 연락처 → 과거 대화 (24시간 안 · 한 번)
node packages/agent/dist/cli.js privacy-page --company="G9" --contact="privacy@example.com"   # 개인정보처리방침 HTML
node packages/agent/dist/cli.js --pglite ./crm-db erp feed [--after N] [--limit N]           # ERP 피드 (JSON 줄) · erp ack --upto N · link · unlink · status
node packages/agent/dist/cli.js --pglite ./crm-db messages import-export --file chat.txt --me "G9 Sales" --customer-phone +15550100001
node packages/agent/dist/cli.js --pglite ./crm-db messages export-for-labeling --out ./private/unlabelled.jsonl
node packages/agent/dist/cli.js --pglite ./crm-db messages import-labels --file ./private/labels.jsonl --source claude-session
node packages/agent/dist/cli.js --pglite ./crm-db messages train --apply
node packages/agent/dist/cli.js eval-search --data ./aaa-norm --set ./private/eval-set.jsonl  # 검색 품질 보고 (DB 없음)
node packages/agent/dist/cli.js cloud-sync --bucket g9-crm-data-g9auto [--interval 30] [--once]   # 버킷 다리 (CRM VM, CRM_BUCKET · CRM_CLOUD_APPROVERS · CRM_AMQP_URL · CRM_AAA_NORM_BUCKET · CRM_X5_URL)
node packages/agent/dist/cli.js mq-check [--release vr-6.0.0-e1] [--lane interactive|batch] [--timeout 20]   # X2 → X3 왕복 한 번 (CRM_AMQP_URL · CRM_AMQP_CA)
node packages/agent/dist/cli.js x5-check [--release R] ['<lot_key>' …]           # X5 조회 한 번 (CRM_X5_URL, 메타데이터 ID 토큰)
node packages/agent/dist/cli.js web-posts [--site g9-promo] [--interval 60] [--once]   # 웹 게시 인계 (CRM_WEB_FUNCTIONS_URL · CRM_WEBHOOK_SECRET(_FILE) · CRM_WEB_POSTS_APPROVAL)
node packages/agent/dist/cli.js --pglite ./crm-db studio request --photo-prefix 'photos/2026-10-06/글로비스_1135/' --reason manual   # 웹 시안 요청 (CRM_STUDIO_AMQP_URL · CRM_AMQP_CA)
node packages/agent/dist/cli.js --pglite ./crm-db studio events [--interval 30] [--once]   # crm.studio → crm_web_drafts, 못 보낸 것 다시 보내기
node packages/agent/dist/cli.js --pglite ./crm-db studio status                  # 웹 시안 목록 (MQ 없음)
node packages/agent/dist/cli.js --pglite ./crm-db templates seed                 # 정형 문구 v1 을 승인 대기로 (없는 유형만) · list [--all] [--brief]
node packages/agent/dist/cli.js --pglite ./crm-db templates approve all --by "이름"   # 승인 대기 → 사용 중 (retire <Txx> --by 이름 · approve <Txx> 로 다시)
node packages/agent/dist/cli.js version                                          # 키트 버전 (cloud/VERSION 과 같음)
```

METHOD 1~4 의 CLI 명령은 AAA 쪽 MQ worker · X5 서비스와 임베더 사이드카가 생긴 뒤 붙입니다(클라이언트 `AmqpSearchClient` · `HttpLotSource` 는 키트 0.5.0 에 있음). 그 전에는 `CRMAgent` 를 코드에서 씁니다:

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
| METHOD 3 | `profile_blend`, `group_pref_lambda`(아무거나 · 차급 모드의 그룹 선호 가점), `top_vehicles`, `search_k_factor`, `budget_tolerance`, `year_tolerance`, `mileage_tolerance`, `broadcast_to_cluster`, `broadcast_min_similarity`, `max_broadcast_recipients`, `dispatch_relaxed`, `score_thresholds`(관리 화면), `channels`, `channel_window_hours` |
| METHOD 4 | `feedback_lr`, `affinity_beta`, `recluster_new_lot_threshold`, `recluster_feedback_threshold` |
| 벡터북 | `book_group_min_similarity`, `book_group_min_blocks`, `book_group_max_blocks`, `book_representatives`, `book_max_q_blocks` |
| 가격 | `offer_markup`(관리 화면), `offer_price_round`, `currency`, `fx_rates` |
| 파싱 | `use_llm`, `llm_model`, `llm_api_key_env`, `llm_api_key_sha256` |

## 데이터

`data/sample/` 은 샘플 CRM 워크스페이스입니다(해외 딜러 22곳, 차량 80대, 문의 71건, 구매 31건, 피드백 52건). `crm import-workspace` 로 PostgreSQL 에 옮기고, 시험은 이를 v6 대역 lot 과 함께 씁니다.

`packages/agent/test/fixtures/aaa/` 는 AUTO AUCTION ANALYSIS 인코더(enc-2.1.0)에 **만든 행** 25개를 넣어 얻은 파일 형식 시료입니다(실제 경매 데이터 아님). 시험 콘솔 시험과 화면 캡처에 씁니다.

## 로드맵

- X2/X3(RabbitMQ) · X5(VPC HTTP) 실제 클라이언트는 키트 0.5.0 에 있음 — AAA 쪽 worker · X5 서비스([docs/AAA_MQ_WORKER.md](docs/AAA_MQ_WORKER.md) · [docs/AAA_X5_HTTP.md](docs/AAA_X5_HTTP.md))가 생긴 뒤 AAA 와 확인. 임베더 사이드카(`CRM_EMBEDDER_URL`) · METHOD CLI · 운영 METHOD 3(저장 · 승인 카드)은 그 뒤(PRD §11 P0·P1, Q59~)
- 키트 0.13.0 계약서 PDF(ERP 클라우드 폴더의 정식 계약서 — 바이트 고정 · 미리 보기 승인 · 회사 Telegram 계정 발송, 세션 호출 5 → 7, PRD §3 D28 · Q123) → 0.14.0 대화 안 사진 앨범. 고객 사진 페이지 켜기는 STUDIO · 수집기 쪽 변경 뒤(Q125)
- WhatsApp 발송기(보내는 순간의 창 · 템플릿 · 동의 확인, 번호판 가린 사진 업로드), Meta Business Suite · HTML 웹 폼 어댑터(PRD FR-1.5), outbox 발행 worker — 그 뒤 웹 게시 인계가 `sent` · `failed` 를 보고(PRD Q115). 그 전에 사용자 · Meta: 광고 템플릿 승인 · 결제 수단
- AUTO AUCTION ANALYSIS 쪽 탐색 계약([docs/AAA_SEARCH_CONTRACT.md](docs/AAA_SEARCH_CONTRACT.md) — X2 소비자 · 처리 4.1 · 그룹 정보 · 9종 · 판정, PRD Q25), 공개 세대 코드 `gen_code`(Q30), 수집기 상세 자료(색상 · 옵션 · 외판 · 깨끗한 상세 기록, Q26), 운영 지문의 검색 점수 기준 보정(Q27), 열린 기본값 Q30 · Q33 · Q35~Q42, X3 `vis`(Q34 결정)
- 사용자 대기: 대화 내보내기 파일 업로드(요청 1 — `crm messages import-export` 로 가져옴), WhatsApp Business 계정(요청 2 — PRD §3 D12 경로)
- 수집기의 자사 낙찰 여부·실거래가 종류 칸(PRD Q22 ④)이 생기면 자사 낙찰·자사 매입 제시 자동 적용
- 범주 코드(C 칸) 치환(PRD P2), 문자열 번역(잠재 기능, Q20.1)
