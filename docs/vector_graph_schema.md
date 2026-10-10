# VECTOR GRAPH schema v2.1.0

> 자동 생성 문서입니다. 정의는 `packages/agent/src/graph/schema.ts`, 재생성은 `npm run graph-schema`.

METHOD 정의(PROFILING → MATCHING → TARGETING & SEARCHING → FEEDBACK LOOP)를 v6 입력(PRD §3 R6) 위의 property graph 로 표현한 스키마입니다.
벡터는 모두 한 v6 벡터 릴리스(`VectorRelease`, 현재 기준 `vr-6.0.0-e1` = 코드북 6.0.0 · 인코더 enc-2.1.0)에 속하며,
576 차원(v6 배치 V·C·O·T·N·S) 또는 질의 쪽 256 차원(T 블록)입니다. 차량 군집은 v6 D 노드이고, METHOD 4 의 학습 결과(⟳)는 노드·관계 속성으로 남습니다.

## 다이어그램

```mermaid
flowchart LR
  subgraph METHOD_1["METHOD 1 · PROFILING"]
    Customer["Customer<br/>key: customer_id"]
    CustomerProfile["CustomerProfile<br/>key: customer_id<br/>◆ embedding [576]"]
    CustomerCluster["CustomerCluster<br/>key: cluster_key<br/>◆ embedding [576]"]
  end
  subgraph AUCTION["AUTO AUCTION ANALYSIS"]
    Lot["Lot<br/>key: lot_key<br/>◆ embedding [576]<br/>◆ t_embedding [256]"]
    VehicleCluster["VehicleCluster<br/>key: node_id<br/>◆ embedding [576]"]
  end
  subgraph METHOD_3["METHOD 3 · TARGETING & SEARCHING"]
    Inquiry["Inquiry<br/>key: inquiry_id"]
    Search["Search<br/>key: search_id<br/>◆ t_embedding [256]"]
    Dispatch["Dispatch<br/>key: dispatch_id"]
  end
  subgraph METHOD_4["METHOD 4 · FEEDBACK LOOP"]
    Feedback["Feedback<br/>key: event_id"]
  end
  subgraph VECTORIZATION["VECTORIZATION · v6 벡터 릴리스"]
    VectorRelease["VectorRelease<br/>key: release_id"]
  end
  Customer -->|"HAS_PROFILE"| CustomerProfile
  CustomerProfile -->|"IN_CLUSTER"| CustomerCluster
  Customer -->|"PURCHASED"| Lot
  CustomerProfile -->|"SIMILAR_TO"| CustomerProfile
  Lot -->|"IN_CLUSTER"| VehicleCluster
  Lot -->|"SIMILAR_TO"| Lot
  CustomerCluster ==>|"MATCHES · METHOD 2"| VehicleCluster
  Customer -->|"MADE"| Inquiry
  Inquiry -->|"HAS_SEARCH"| Search
  Search -->|"FOR_SEGMENT"| CustomerCluster
  Search -->|"HIT"| VehicleCluster
  Search -->|"RANKED"| Lot
  Search -->|"PRODUCED"| Dispatch
  Dispatch -->|"TO_SEGMENT"| CustomerCluster
  Dispatch -->|"SENT_TO"| Customer
  Dispatch -->|"OFFERS"| Lot
  Customer -.->|"GAVE"| Feedback
  Feedback -.->|"ABOUT"| Lot
  Feedback -.->|"RESPONDS_TO"| Dispatch
  Feedback -.->|"FOR_INQUIRY"| Inquiry
```

실선은 METHOD 1·3 과 AUTO AUCTION ANALYSIS, 굵은 선은 METHOD 2 MATCHING, 점선은 METHOD 4 FEEDBACK LOOP 관계입니다.

## METHOD ↔ 그래프 요소

| METHOD | 노드 | 관계 |
| --- | --- | --- |
| METHOD 1 · PROFILING | `Customer`, `CustomerProfile`, `CustomerCluster` | `(Customer)-[:HAS_PROFILE]->(CustomerProfile)`<br/>`(CustomerProfile)-[:IN_CLUSTER]->(CustomerCluster)`<br/>`(Customer)-[:PURCHASED]->(Lot)`<br/>`(CustomerProfile)-[:SIMILAR_TO]->(CustomerProfile)` |
| AUTO AUCTION ANALYSIS | `Lot`, `VehicleCluster` | `(Lot)-[:IN_CLUSTER]->(VehicleCluster)`<br/>`(Lot)-[:SIMILAR_TO]->(Lot)` |
| METHOD 2 · MATCHING | — | `(CustomerCluster)-[:MATCHES]->(VehicleCluster)` |
| METHOD 3 · TARGETING & SEARCHING | `Inquiry`, `Search`, `Dispatch` | `(Customer)-[:MADE]->(Inquiry)`<br/>`(Inquiry)-[:HAS_SEARCH]->(Search)`<br/>`(Search)-[:FOR_SEGMENT]->(CustomerCluster)`<br/>`(Search)-[:HIT]->(VehicleCluster)`<br/>`(Search)-[:RANKED]->(Lot)`<br/>`(Search)-[:PRODUCED]->(Dispatch)`<br/>`(Dispatch)-[:TO_SEGMENT]->(CustomerCluster)`<br/>`(Dispatch)-[:SENT_TO]->(Customer)`<br/>`(Dispatch)-[:OFFERS]->(Lot)` |
| METHOD 4 · FEEDBACK LOOP | `Feedback` | `(Customer)-[:GAVE]->(Feedback)`<br/>`(Feedback)-[:ABOUT]->(Lot)`<br/>`(Feedback)-[:RESPONDS_TO]->(Dispatch)`<br/>`(Feedback)-[:FOR_INQUIRY]->(Inquiry)` |
| VECTORIZATION · v6 벡터 릴리스 | `VectorRelease` | — |

METHOD 4 FEEDBACK LOOP 가 온라인으로 갱신하는 요소(⟳): `CustomerProfile.embedding`, `CustomerProfile.n_inputs`, `CustomerProfile.n_purchases`, `CustomerProfile.conversion_rate`, `CustomerProfile.last_active`, `Lot.status`, `Lot.feedback_boost`, `MATCHES.learned_adjustment`, `MATCHES.score`.

## 벡터 규칙

- 모든 벡터 노드는 `release_id` 를 가지며, 그래프 안에서는 `VectorRelease` 하나의 릴리스만 허용합니다. 다른 릴리스의 벡터가 있으면 `validate()` 가 오류로 막습니다(PRD §3 R4 — 릴리스를 섞지 않음).
- 576 벡터는 블록별로 길이가 다르므로, 에이전트 안의 유사도는 공통 블록에 대한 가중 점수 Σw²·cos ÷ Σw² 입니다. Neo4j 벡터 인덱스는 전체 cosine 이라, 정밀한 순위는 에이전트에서 다시 계산하세요.
- T 블록 검색은 256 차원 인덱스(`lot_t_embedding` · `search_t_embedding`)로 합니다 — AUTO AUCTION ANALYSIS 의 `buyer_text` 프로필과 같은 기준입니다.
- 클러스터 키(`CC0` …)는 재클러스터링 때 다시 매겨지지만, 차량 군집 `node_id` 는 v6 D 노드의 내용 주소라 그대로입니다.
- 문의 원문과 연락처는 개인정보라 그래프에 넣지 않습니다(PRD FR-2.1).
- Neo4j 벡터 인덱스 점수와 `vector.similarity.cosine()` 은 (1 + cos) / 2 로 정규화된 값입니다. 에이전트의 cosine 임계값 t 는 (1 + t) / 2 로 환산하세요.

## 벡터 인덱스

| 라벨 | 속성 | 인덱스 | 차원 | 유사도 | 필수 | 계산 |
| --- | --- | --- | --- | --- | --- | --- |
| `CustomerProfile` | `embedding` | `customer_profile_embedding` | 576 | cosine | 아니오 | `buildProfiles -> applyFeedback` |
| `CustomerCluster` | `embedding` | `customer_cluster_embedding` | 576 | cosine | 예 | `clusterProfiles` |
| `Lot` | `embedding` | `lot_embedding` | 576 | cosine | 아니오 | `X5 (AUTO AUCTION ANALYSIS encoder)` |
| `Lot` | `t_embedding` | `lot_t_embedding` | 256 | cosine | 아니오 | `T block of the lot vector` |
| `VehicleCluster` | `embedding` | `vehicle_cluster_embedding` | 576 | cosine | 예 | `buildVehicleClusters` |
| `Search` | `t_embedding` | `search_t_embedding` | 256 | cosine | 아니오 | `embedder sidecar (query side)` |

## 노드

### VectorRelease

*VECTORIZATION · v6 벡터 릴리스* · key `release_id`

모든 벡터가 속한 v6 벡터 릴리스(코드북 · 인코더 · 임베더 묶음, PRD §3 R2). 벡터 노드는 release_id 로 이어지며, 다른 릴리스의 벡터는 섞지 않습니다.

| 속성 | 타입 | 플래그 | 설명 |
| --- | --- | --- | --- |
| `release_id` | string | 필수 | 예 vr-6.0.0-e1 |
| `codebook_version` | string | 필수 | 예 6.0.0 |
| `layout_sha256` | string | 필수 | 576 배치 해시 |
| `space_id` | string | 필수 | 규격 공간 id |
| `encoder_version` | string | 필수 | 예 enc-2.1.0 |
| `embedder_fingerprint` | string |  | 임베더 절의 sha256 |
| `dim` | integer | 필수 | 벡터 차원 576 |
| `blocks` | string[] | 필수 | 블록 순서 V C O T N S |
| `block_offsets` | integer[] | 필수 | 블록 시작 오프셋 |
| `block_dims` | integer[] | 필수 | 블록 차원 |
| `weight_profile` | string | 필수 | 가중 공간에 쓴 가중치 프로필 |
| `weights` | float[] | 필수 | 그 프로필의 블록 가중치(V C O T N S 순) |
| `updated_at` | datetime |  |  |

### Customer

*METHOD 1 · PROFILING* · key `customer_id`

CRM 고객(해외 딜러). METHOD 1 의 입력이자 METHOD 3 전송의 수신자.

| 속성 | 타입 | 플래그 | 설명 |
| --- | --- | --- | --- |
| `customer_id` | string | 필수 |  |
| `name` | string | 필수 |  |
| `company` | string |  |  |
| `country` | string | 인덱스 | ISO 국가 코드 |
| `channel` | string | 필수, 인덱스 | 채널 키 = 등록된 채널 어댑터(PRD FR-1.5) |
| `language` | string | 필수 | 메시지 언어 |
| `tier` | string |  | 영업 등급 |
| `created_at` | datetime |  |  |

### CustomerProfile

*METHOD 1 · PROFILING* · key `customer_id`

METHOD 1 결과: 문의 T · 구매 lot · 반응 lot 벡터의 블록별 가중 평균(v6 배치) + RFM + 고객 블록(cb1, 576 밖).

◆ **`embedding`** `float[576]` · cosine · index `customer_profile_embedding` · 선택 · ⟳ METHOD 4 가 갱신 — 계산: `buildProfiles -> applyFeedback`. 이력이 없으면 없음. 피드백마다 lot 방향으로 이동

| 속성 | 타입 | 플래그 | 설명 |
| --- | --- | --- | --- |
| `customer_id` | string | 필수 |  |
| `release_id` | string |  | 벡터가 속한 v6 벡터 릴리스(VectorRelease.release_id) |
| `has_history` | boolean | 필수 |  |
| `n_inputs` | integer | 필수, ⟳ 학습 | 선호 벡터를 만든 입력 수 |
| `n_inquiries` | integer | 필수 |  |
| `n_purchases` | integer | 필수, ⟳ 학습 |  |
| `conversion_rate` | float | 필수, ⟳ 학습 | 구매 수 / 문의 수 |
| `avg_budget` | float |  | 원화 |
| `total_spend` | float | 필수 |  |
| `last_active` | datetime | ⟳ 학습 |  |
| `recency_score` | float | 필수 | 0..1 |
| `frequency_score` | float | 필수 | 0..1 |
| `monetary_score` | float | 필수 | 0..1 |
| `engagement_score` | float | 필수, 인덱스 | 0.4·R + 0.3·F + 0.3·M |
| `top_makes` | string[] |  |  |
| `top_body_types` | string[] |  |  |
| `top_fuels` | string[] |  |  |
| `customer_block` | float[] | 필수 | 고객 블록 값(576 배치 밖) |
| `customer_block_version` | string | 필수 | 예 cb1 |
| `segment_label` | string |  | 고객 클러스터 라벨 또는 cold-start |

### CustomerCluster

*METHOD 1 · PROFILING* · key `cluster_key`

고객 profiling cluster (구면 k-means, [가중 선호 ⊕ 고객 블록]). embedding = 가중 공간 centroid.

◆ **`embedding`** `float[576]` · cosine · index `customer_cluster_embedding` · 필수 — 계산: `clusterProfiles`.

| 속성 | 타입 | 플래그 | 설명 |
| --- | --- | --- | --- |
| `cluster_key` | string | 필수 | 'CC{cluster_id}' — 현재 클러스터링 안에서 유일 |
| `cluster_id` | integer | 필수 |  |
| `release_id` | string |  | 벡터가 속한 v6 벡터 릴리스(VectorRelease.release_id) |
| `name` | string | 필수 | 라벨 |
| `size` | integer | 필수 |  |
| `quality` | float |  | silhouette (cosine) |
| `avg_engagement` | float |  |  |
| `avg_budget` | float |  |  |
| `countries` | string[] |  |  |
| `top_makes` | string[] |  |  |
| `summary_json` | string |  | 전체 요약(JSON) |

### Lot

*AUTO AUCTION ANALYSIS* · key `lot_key`

AUTO AUCTION ANALYSIS 의 v6 lot (X5). embedding = 576 lot 벡터, t_embedding = 그 T 블록(256).

◆ **`embedding`** `float[576]` · cosine · index `lot_embedding` · 선택 — 계산: `X5 (AUTO AUCTION ANALYSIS encoder)`. X5 에 벡터가 없으면 없음

◆ **`t_embedding`** `float[256]` · cosine · index `lot_t_embedding` · 선택 — 계산: `T block of the lot vector`.

| 속성 | 타입 | 플래그 | 설명 |
| --- | --- | --- | --- |
| `lot_key` | string | 필수 |  |
| `release_id` | string |  | 벡터가 속한 v6 벡터 릴리스(VectorRelease.release_id) |
| `maker` | string | 필수, 인덱스 | 정규화한 제조사 |
| `model` | string | 필수 | 정규화한 모델 |
| `year` | integer | 필수 |  |
| `mileage_km` | float |  |  |
| `fuel` | string | 인덱스 |  |
| `auction_house` | string |  |  |
| `lot_no` | string |  |  |
| `auction_date` | date |  |  |
| `node_w` | string |  | v6 W 노드 |
| `node_d` | string | 인덱스 | v6 D 노드(차량 군집) |
| `node_i` | string |  |  |
| `node_c` | string |  |  |
| `price_status` | string |  | 낙찰가 | 실거래가 | 거래 가격 없음 |
| `auction_result` | string |  | 차량 상태(PRD §3 D4), 판정 불가면 없음 |
| `offer_price` | float |  | 제시 가격(원화, 그래프를 만든 시점의 가산 비율) |
| `status` | string | 필수, 인덱스, ⟳ 학습 | available | reserved | sold | withdrawn |
| `feedback_boost` | float | 필수, ⟳ 학습 | lot 별 학습 가산점 [-0.5, 0.5] |

### VehicleCluster

*AUTO AUCTION ANALYSIS* · key `node_id`

차량 군집 = v6 그래프 D 노드(모델·플랫폼). 내용 주소라 릴리스가 바뀌어도 같은 id. embedding = 멤버 lot 의 가중 공간 평균.

◆ **`embedding`** `float[576]` · cosine · index `vehicle_cluster_embedding` · 필수 — 계산: `buildVehicleClusters`.

| 속성 | 타입 | 플래그 | 설명 |
| --- | --- | --- | --- |
| `node_id` | string | 필수 | v6 D 노드 id |
| `release_id` | string |  | 벡터가 속한 v6 벡터 릴리스(VectorRelease.release_id) |
| `name` | string | 필수 | 라벨 |
| `size` | integer | 필수 |  |
| `year_min` | integer |  |  |
| `year_max` | integer |  |  |
| `year_median` | float |  |  |
| `mileage_median` | float |  |  |
| `offerable` | integer | 필수 | 제시 가능한 멤버 수 |
| `offer_price_median` | float |  |  |
| `analyzed_at` | datetime |  |  |

### Inquiry

*METHOD 3 · TARGETING & SEARCHING* · key `inquiry_id`

고객 문의. 원문은 개인정보가 있어 그래프에 넣지 않습니다(FR-2.1).

| 속성 | 타입 | 플래그 | 설명 |
| --- | --- | --- | --- |
| `inquiry_id` | string | 필수 |  |
| `customer_id` | string | 필수 |  |
| `created_at` | datetime | 필수 |  |
| `makes` | string[] |  |  |
| `models` | string[] |  |  |
| `year_min` | integer |  |  |
| `year_max` | integer |  |  |
| `budget_min` | float |  |  |
| `budget_max` | float |  |  |
| `currency` | string | 필수 |  |
| `mileage_max` | float |  |  |
| `fuels` | string[] |  |  |
| `body_types` | string[] |  |  |
| `quantity` | integer | 필수 |  |
| `destination_country` | string |  |  |
| `source` | string | 필수 |  |
| `status` | string | 필수, 인덱스 | new | processed | closed |

### Search

*METHOD 3 · TARGETING & SEARCHING* · key `search_id`

METHOD 3 실행 1회 (X2 → X3). t_embedding = X2 로 보낸 질의 T.

◆ **`t_embedding`** `float[256]` · cosine · index `search_t_embedding` · 선택 — 계산: `embedder sidecar (query side)`.

| 속성 | 타입 | 플래그 | 설명 |
| --- | --- | --- | --- |
| `search_id` | string | 필수 |  |
| `request_id` | string | 필수 | X2 request_id |
| `inquiry_id` | string | 필수 |  |
| `customer_id` | string | 필수 |  |
| `release_id` | string |  | 벡터가 속한 v6 벡터 릴리스(VectorRelease.release_id) — 검색 당시 릴리스 |
| `created_at` | datetime | 필수 |  |
| `language` | string | 필수 |  |
| `handoff` | string |  | LANGUAGE = 영업 담당자에게 |
| `relaxed` | boolean | 필수 |  |
| `n_results` | integer | 필수 |  |
| `n_excluded` | integer | 필수 |  |
| `warnings` | string[] |  | 버전 차이 경고 코드 |

### Dispatch

*METHOD 3 · TARGETING & SEARCHING* · key `dispatch_id`

출력 정보 전송(채널·견적 통화별 하나). 사람이 CRM 에서 승인해야 outbox 에 들어갑니다(Q24). 본문은 CRM DB 에만 있고 outbox 메시지는 dispatch_id 만 싣습니다.

| 속성 | 타입 | 플래그 | 설명 |
| --- | --- | --- | --- |
| `dispatch_id` | string | 필수 |  |
| `inquiry_id` | string |  |  |
| `status` | string | 필수 | pending_approval | approved | rejected (승인 전에는 보내지 않음) |
| `channel` | string | 필수 |  |
| `currency` | string |  | 견적 통화: KRW(기본) · USD · EUR |
| `subject` | string | 필수 |  |
| `created_at` | datetime | 필수 |  |
| `n_recipients` | integer | 필수 |  |
| `n_lots` | integer | 필수 |  |

### Feedback

*METHOD 4 · FEEDBACK LOOP* · key `event_id`

결과 이벤트. 점수가 선호 · affinity · lot boost 를 갱신합니다.

| 속성 | 타입 | 플래그 | 설명 |
| --- | --- | --- | --- |
| `event_id` | string | 필수 |  |
| `customer_id` | string | 필수 |  |
| `outcome` | string | 필수, 인덱스 | sent | opened | replied | quoted | purchased | rejected | ignored |
| `score` | float | 필수 | 유효 점수 [-1, 1] |
| `lot_key` | string |  |  |
| `dispatch_id` | string |  |  |
| `inquiry_id` | string |  |  |
| `created_at` | datetime | 필수 |  |

## 관계

| 관계 | 카디널리티 | METHOD | 속성 | 설명 |
| --- | --- | --- | --- | --- |
| `(Customer)-[:HAS_PROFILE]->(CustomerProfile)` | 1:1 | METHOD 1 · PROFILING | — | 고객의 현재 프로파일 |
| `(CustomerProfile)-[:IN_CLUSTER]->(CustomerCluster)` | N:1 | METHOD 1 · PROFILING | — | 프로파일이 속한 고객 profiling cluster |
| `(Customer)-[:PURCHASED]->(Lot)` | N:M | METHOD 1 · PROFILING | `purchase_id`: string, `price`: float, `purchased_at`: datetime (병렬 관계 구분 키 `purchase_id`) | 구매 이력(선호에 purchase_weight 로 반영) |
| `(CustomerProfile)-[:SIMILAR_TO]->(CustomerProfile)` | N:M | METHOD 1 · PROFILING | `similarity`: float, `rank`: integer | 프로파일 kNN(가중 점수) |
| `(Lot)-[:IN_CLUSTER]->(VehicleCluster)` | N:1 | AUTO AUCTION ANALYSIS | `similarity`: float | lot 이 속한 D 노드 |
| `(Lot)-[:SIMILAR_TO]->(Lot)` | N:M | AUTO AUCTION ANALYSIS | `similarity`: float, `rank`: integer | lot kNN(대체 매물) |
| `(CustomerCluster)-[:MATCHES]->(VehicleCluster)` | N:M | METHOD 2 · MATCHING | `base_similarity`: float, `learned_adjustment`⟳: float, `score`⟳: float, `rank`: integer | score = cos(centroid, centroid) + λ·learned_adjustment |
| `(Customer)-[:MADE]->(Inquiry)` | 1:N | METHOD 3 · TARGETING & SEARCHING | — | 고객이 보낸 문의 |
| `(Inquiry)-[:HAS_SEARCH]->(Search)` | 1:N | METHOD 3 · TARGETING & SEARCHING | — | 문의에 대한 METHOD 3 실행 |
| `(Search)-[:FOR_SEGMENT]->(CustomerCluster)` | N:1 | METHOD 3 · TARGETING & SEARCHING | — | 문의 고객의 고객 클러스터 |
| `(Search)-[:HIT]->(VehicleCluster)` | N:M | METHOD 3 · TARGETING & SEARCHING | `rank`: integer, `count`: integer, `best_score`: float | X3 결과가 속한 D 노드 |
| `(Search)-[:RANKED]->(Lot)` | N:M | METHOD 3 · TARGETING & SEARCHING | `rank`: integer, `score`: float, `search_score`: float, `profile_similarity`: float, `affinity_bonus`: float, `boost`: float, `offer_price`: float, `reasons`: string[], `relaxed`: boolean | CRM 최종 순위(제시 가격·제약 확인 뒤) |
| `(Search)-[:PRODUCED]->(Dispatch)` | 1:N | METHOD 3 · TARGETING & SEARCHING | — | 검색 결과로 만든 전송(채널별) |
| `(Dispatch)-[:TO_SEGMENT]->(CustomerCluster)` | N:1 | METHOD 3 · TARGETING & SEARCHING | — | 전송 대상 고객 클러스터 |
| `(Dispatch)-[:SENT_TO]->(Customer)` | N:M | METHOD 3 · TARGETING & SEARCHING | `position`: integer, `is_originator`: boolean | 수신 고객 |
| `(Dispatch)-[:OFFERS]->(Lot)` | N:M | METHOD 3 · TARGETING & SEARCHING | `rank`: integer | 전송에 담긴 lot |
| `(Customer)-[:GAVE]->(Feedback)` | 1:N | METHOD 4 · FEEDBACK LOOP | — | 피드백을 준 고객 |
| `(Feedback)-[:ABOUT]->(Lot)` | N:1 | METHOD 4 · FEEDBACK LOOP | — | 피드백 대상 lot |
| `(Feedback)-[:RESPONDS_TO]->(Dispatch)` | N:1 | METHOD 4 · FEEDBACK LOOP | — | 피드백이 응답한 전송 |
| `(Feedback)-[:FOR_INQUIRY]->(Inquiry)` | N:1 | METHOD 4 · FEEDBACK LOOP | — | 피드백이 속한 문의 |

카디널리티 `N:1` 은 시작 노드당 관계 1개 이하, `1:N` 은 끝 노드당 1개 이하, `1:1` 은 둘 다를 뜻합니다. `VectorGraph.validate()` 가 검사합니다.

## Neo4j DDL

```cypher
CREATE CONSTRAINT vector_release_key IF NOT EXISTS FOR (n:VectorRelease) REQUIRE n.release_id IS UNIQUE;
CREATE CONSTRAINT customer_key IF NOT EXISTS FOR (n:Customer) REQUIRE n.customer_id IS UNIQUE;
CREATE CONSTRAINT customer_profile_key IF NOT EXISTS FOR (n:CustomerProfile) REQUIRE n.customer_id IS UNIQUE;
CREATE CONSTRAINT customer_cluster_key IF NOT EXISTS FOR (n:CustomerCluster) REQUIRE n.cluster_key IS UNIQUE;
CREATE CONSTRAINT lot_key IF NOT EXISTS FOR (n:Lot) REQUIRE n.lot_key IS UNIQUE;
CREATE CONSTRAINT vehicle_cluster_key IF NOT EXISTS FOR (n:VehicleCluster) REQUIRE n.node_id IS UNIQUE;
CREATE CONSTRAINT inquiry_key IF NOT EXISTS FOR (n:Inquiry) REQUIRE n.inquiry_id IS UNIQUE;
CREATE CONSTRAINT search_key IF NOT EXISTS FOR (n:Search) REQUIRE n.search_id IS UNIQUE;
CREATE CONSTRAINT dispatch_key IF NOT EXISTS FOR (n:Dispatch) REQUIRE n.dispatch_id IS UNIQUE;
CREATE CONSTRAINT feedback_key IF NOT EXISTS FOR (n:Feedback) REQUIRE n.event_id IS UNIQUE;
CREATE INDEX customer_country IF NOT EXISTS FOR (n:Customer) ON (n.country);
CREATE INDEX customer_channel IF NOT EXISTS FOR (n:Customer) ON (n.channel);
CREATE INDEX customer_profile_engagement_score IF NOT EXISTS FOR (n:CustomerProfile) ON (n.engagement_score);
CREATE INDEX lot_maker IF NOT EXISTS FOR (n:Lot) ON (n.maker);
CREATE INDEX lot_fuel IF NOT EXISTS FOR (n:Lot) ON (n.fuel);
CREATE INDEX lot_node_d IF NOT EXISTS FOR (n:Lot) ON (n.node_d);
CREATE INDEX lot_status IF NOT EXISTS FOR (n:Lot) ON (n.status);
CREATE INDEX inquiry_status IF NOT EXISTS FOR (n:Inquiry) ON (n.status);
CREATE INDEX feedback_outcome IF NOT EXISTS FOR (n:Feedback) ON (n.outcome);
CREATE VECTOR INDEX customer_profile_embedding IF NOT EXISTS FOR (n:CustomerProfile) ON n.embedding OPTIONS {indexConfig: {`vector.dimensions`: 576, `vector.similarity_function`: 'cosine'}};
CREATE VECTOR INDEX customer_cluster_embedding IF NOT EXISTS FOR (n:CustomerCluster) ON n.embedding OPTIONS {indexConfig: {`vector.dimensions`: 576, `vector.similarity_function`: 'cosine'}};
CREATE VECTOR INDEX lot_embedding IF NOT EXISTS FOR (n:Lot) ON n.embedding OPTIONS {indexConfig: {`vector.dimensions`: 576, `vector.similarity_function`: 'cosine'}};
CREATE VECTOR INDEX lot_t_embedding IF NOT EXISTS FOR (n:Lot) ON n.t_embedding OPTIONS {indexConfig: {`vector.dimensions`: 256, `vector.similarity_function`: 'cosine'}};
CREATE VECTOR INDEX vehicle_cluster_embedding IF NOT EXISTS FOR (n:VehicleCluster) ON n.embedding OPTIONS {indexConfig: {`vector.dimensions`: 576, `vector.similarity_function`: 'cosine'}};
CREATE VECTOR INDEX search_t_embedding IF NOT EXISTS FOR (n:Search) ON n.t_embedding OPTIONS {indexConfig: {`vector.dimensions`: 256, `vector.similarity_function`: 'cosine'}};
```

## METHOD 별 질의 예시 (Cypher)

### METHOD 1 · PROFILING — 고객 profiling cluster 의 멤버와 프로파일

파라미터: `$cluster_key`

```cypher
MATCH (c:Customer)-[:HAS_PROFILE]->(p:CustomerProfile)-[:IN_CLUSTER]->(cc:CustomerCluster {cluster_key: $cluster_key})
RETURN c.customer_id, c.name, c.country, p.engagement_score, p.conversion_rate
ORDER BY p.engagement_score DESC
```

### METHOD 3 · TARGETING & SEARCHING — 질의 T 와 비슷한 제시 가능 lot (T 블록 벡터 인덱스)

파라미터: `$query_t`, `$k`

```cypher
CALL db.index.vector.queryNodes('lot_t_embedding', $k, $query_t)
YIELD node AS lot, score
WHERE lot.status = 'available' AND lot.offer_price IS NOT NULL
RETURN lot.lot_key, lot.maker, lot.model, lot.year, lot.offer_price, score
ORDER BY score DESC
```

### METHOD 2 · MATCHING — 고객 클러스터에 가장 잘 맞는 D 노드

파라미터: `$cluster_key`

```cypher
MATCH (cc:CustomerCluster {cluster_key: $cluster_key})-[m:MATCHES]->(vc:VehicleCluster)
RETURN vc.node_id, vc.name, m.base_similarity, m.learned_adjustment, m.score
ORDER BY m.score DESC
LIMIT 3
```

### METHOD 2 · MATCHING — 새 lot 을 알릴 고객 클러스터 (역방향 매칭)

파라미터: `$lot_key`

```cypher
MATCH (l:Lot {lot_key: $lot_key})-[:IN_CLUSTER]->(vc:VehicleCluster)<-[m:MATCHES]-(cc:CustomerCluster)
RETURN cc.cluster_key, cc.name, m.score
ORDER BY m.score DESC
```

### METHOD 3 · TARGETING & SEARCHING — 검색 1회의 순위와 사유

파라미터: `$search_id`

```cypher
MATCH (s:Search {search_id: $search_id})-[r:RANKED]->(l:Lot)
RETURN r.rank, l.lot_key, l.maker, l.model, r.offer_price, r.search_score, r.profile_similarity, r.affinity_bonus, r.boost, r.reasons
ORDER BY r.rank
```

### METHOD 4 · FEEDBACK LOOP — 피드백으로 본 고객 클러스터 × D 노드 성과

```cypher
MATCH (c:Customer)-[:GAVE]->(f:Feedback)-[:ABOUT]->(:Lot)-[:IN_CLUSTER]->(vc:VehicleCluster)
MATCH (c)-[:HAS_PROFILE]->(:CustomerProfile)-[:IN_CLUSTER]->(cc:CustomerCluster)
RETURN cc.cluster_key, vc.node_id, count(f) AS events, avg(f.score) AS mean_score
ORDER BY mean_score DESC
```

### METHOD 4 · FEEDBACK LOOP — 전송별 precision: 보낸 (고객, lot) 쌍 중 긍정 피드백 비율

```cypher
MATCH (d:Dispatch)-[:SENT_TO]->(c:Customer)
MATCH (d)-[:OFFERS]->(l:Lot)
OPTIONAL MATCH (c)-[:GAVE]->(f:Feedback)-[:ABOUT]->(l)
WITH d, c, l, max(f.score) AS best
RETURN d.dispatch_id, count(*) AS offered, sum(CASE WHEN best > 0 THEN 1 ELSE 0 END) AS positive
```

### VECTORIZATION · v6 벡터 릴리스 — 현재 릴리스가 아닌 벡터 (새 릴리스로 다시 계산할 대상)

```cypher
MATCH (r:VectorRelease)
MATCH (n)
WHERE n.release_id IS NOT NULL AND n.release_id <> r.release_id
RETURN labels(n) AS labels, count(*) AS other_release
```

## 만들기 · 검증 · 적재

그래프는 `CRMAgent.graph()` 가 PostgreSQL 의 CRM 기록, 에이전트 상태, X5 의 lot 벡터로 만듭니다(`buildVectorGraph`).
`validate()` 로 스키마를 검사하고, `writeJsonl()` 로 내보내거나 `pushToNeo4j()`(선택 의존성 `neo4j-driver`)로 적재합니다.
