# VECTOR GRAPH schema v1.0.0

> 자동 생성 문서입니다. 정의는 `crm_agent/graph/schema.py`, 재생성은 `python scripts/export_graph_schema.py`.

METHOD 정의(PROFILING → MATCHING → TARGETING & SEARCHING → FEEDBACK LOOP)를 하나의 property graph 로 표현한 스키마입니다.
고객 프로파일, 고객·차량 클러스터 centroid, 차량, 문의, 검색 query 는 모두 같은 벡터 공간(`EmbeddingSpace`)의 좌표를
`embedding` 속성(◆)으로 가집니다. 그래서 라벨별 cosine 벡터 인덱스 하나로 METHOD 3 의 검색과
METHOD 2 의 매칭을 그래프 순회와 함께 수행할 수 있고, METHOD 4 의 학습 결과(⟳)는 노드·관계 속성으로 남습니다.

## 다이어그램

```mermaid
flowchart LR
  subgraph METHOD_1["METHOD 1 · PROFILING"]
    Customer["Customer<br/>key: customer_id"]
    CustomerProfile["CustomerProfile<br/>key: customer_id<br/>◆ embedding"]
    CustomerCluster["CustomerCluster<br/>key: cluster_key<br/>◆ embedding"]
  end
  subgraph AUCTION["AUTO AUCTION ANALYSIS"]
    Vehicle["Vehicle<br/>key: vehicle_id<br/>◆ embedding"]
    VehicleCluster["VehicleCluster<br/>key: cluster_key<br/>◆ embedding"]
  end
  subgraph METHOD_3["METHOD 3 · TARGETING & SEARCHING"]
    Inquiry["Inquiry<br/>key: inquiry_id<br/>◆ embedding"]
    Search["Search<br/>key: search_id<br/>◆ embedding"]
    Dispatch["Dispatch<br/>key: dispatch_id"]
  end
  subgraph METHOD_4["METHOD 4 · FEEDBACK LOOP"]
    Feedback["Feedback<br/>key: event_id"]
  end
  subgraph VECTORIZATION["VECTORIZATION · 공유 벡터 공간"]
    EmbeddingSpace["EmbeddingSpace<br/>key: space_id"]
  end
  Customer -->|"HAS_PROFILE"| CustomerProfile
  CustomerProfile -->|"IN_CLUSTER"| CustomerCluster
  Customer -->|"PURCHASED"| Vehicle
  CustomerProfile -->|"SIMILAR_TO"| CustomerProfile
  Vehicle -->|"IN_CLUSTER"| VehicleCluster
  Vehicle -->|"SIMILAR_TO"| Vehicle
  CustomerCluster ==>|"MATCHES · METHOD 2"| VehicleCluster
  Customer -->|"MADE"| Inquiry
  Inquiry -->|"HAS_SEARCH"| Search
  Search -->|"FOR_SEGMENT"| CustomerCluster
  Search -->|"HIT"| VehicleCluster
  Search -->|"RANKED"| Vehicle
  Search -->|"PRODUCED"| Dispatch
  Dispatch -->|"TO_SEGMENT"| CustomerCluster
  Dispatch -->|"SENT_TO"| Customer
  Dispatch -->|"OFFERS"| Vehicle
  Customer -.->|"GAVE"| Feedback
  Feedback -.->|"ABOUT"| Vehicle
  Feedback -.->|"RESPONDS_TO"| Dispatch
  Feedback -.->|"FOR_INQUIRY"| Inquiry
```

실선은 METHOD 1·3 과 AUTO AUCTION ANALYSIS, 굵은 선은 METHOD 2 MATCHING, 점선은 METHOD 4 FEEDBACK LOOP 관계입니다.

## METHOD ↔ 그래프 요소

| METHOD | 노드 | 관계 |
| --- | --- | --- |
| METHOD 1 · PROFILING | `Customer`, `CustomerProfile`, `CustomerCluster` | `(Customer)-[:HAS_PROFILE]->(CustomerProfile)`<br/>`(CustomerProfile)-[:IN_CLUSTER]->(CustomerCluster)`<br/>`(Customer)-[:PURCHASED]->(Vehicle)`<br/>`(CustomerProfile)-[:SIMILAR_TO]->(CustomerProfile)` |
| AUTO AUCTION ANALYSIS | `Vehicle`, `VehicleCluster` | `(Vehicle)-[:IN_CLUSTER]->(VehicleCluster)`<br/>`(Vehicle)-[:SIMILAR_TO]->(Vehicle)` |
| METHOD 2 · MATCHING | — | `(CustomerCluster)-[:MATCHES]->(VehicleCluster)` |
| METHOD 3 · TARGETING & SEARCHING | `Inquiry`, `Search`, `Dispatch` | `(Customer)-[:MADE]->(Inquiry)`<br/>`(Inquiry)-[:HAS_SEARCH]->(Search)`<br/>`(Search)-[:FOR_SEGMENT]->(CustomerCluster)`<br/>`(Search)-[:HIT]->(VehicleCluster)`<br/>`(Search)-[:RANKED]->(Vehicle)`<br/>`(Search)-[:PRODUCED]->(Dispatch)`<br/>`(Dispatch)-[:TO_SEGMENT]->(CustomerCluster)`<br/>`(Dispatch)-[:SENT_TO]->(Customer)`<br/>`(Dispatch)-[:OFFERS]->(Vehicle)` |
| METHOD 4 · FEEDBACK LOOP | `Feedback` | `(Customer)-[:GAVE]->(Feedback)`<br/>`(Feedback)-[:ABOUT]->(Vehicle)`<br/>`(Feedback)-[:RESPONDS_TO]->(Dispatch)`<br/>`(Feedback)-[:FOR_INQUIRY]->(Inquiry)` |
| VECTORIZATION · 공유 벡터 공간 | `EmbeddingSpace` | — |

METHOD 4 FEEDBACK LOOP 가 온라인으로 갱신하는 요소(⟳): `EmbeddingSpace.weights`, `CustomerProfile.embedding`, `CustomerProfile.n_purchases`, `CustomerProfile.conversion_rate`, `CustomerProfile.total_spend`, `CustomerProfile.last_active`, `Vehicle.status`, `Vehicle.feedback_boost`, `MATCHES.learned_adjustment`, `MATCHES.score`.

## 벡터 규칙

- 차원은 `EmbeddingSpace.dim` 입니다. 이 문서는 `data/sample` 로 학습한 공간 기준으로 dim = **54**, space_id = `fs-64694e712dd3` 입니다. 어휘(브랜드·연료·차종 수)가 바뀌면 차원이 바뀌므로 벡터 인덱스를 다시 만들어야 합니다.
- 모든 벡터 노드는 `space_id` 를 가집니다. 현재 `EmbeddingSpace.space_id` 와 다르면 stale 이며, 피드백으로 가중치가 바뀌기 전의 `Search` 가 대표적입니다.
- 클러스터 키(`CC0`, `VC3` …)는 재클러스터링 때 다시 매겨집니다. 내보내기는 스냅샷이며, 현재 클러스터 생성 시각 이전의 `Search`·`Dispatch` 에는 `FOR_SEGMENT`·`HIT`·`TO_SEGMENT` 를 만들지 않습니다.
- `MATCHES` 는 내보낼 때 현재 centroid 와 학습된 affinity 로 다시 계산합니다.
- Neo4j 속성은 원시값과 배열만 허용하므로 dict 는 `*_json` 문자열로 저장합니다.
- Neo4j 벡터 인덱스 점수와 `vector.similarity.cosine()` 은 (1 + cos) / 2 로 정규화된 값입니다. 에이전트 내부 cosine 임계값 t 는 (1 + t) / 2 로 환산하세요. 예: `broadcast_min_similarity` 0.5 → 0.75.

## 벡터 인덱스

| 라벨 | 속성 | 인덱스 | 유사도 | 필수 | 계산 |
| --- | --- | --- | --- | --- | --- |
| `CustomerProfile` | `embedding` | `customer_profile_embedding` | cosine | 아니오 | `ProfilingEngine.build_profiles → FeedbackLoop.apply` |
| `CustomerCluster` | `embedding` | `customer_cluster_embedding` | cosine | 예 | `ProfilingEngine.cluster_profiles` |
| `Vehicle` | `embedding` | `vehicle_embedding` | cosine | 예 | `FeatureSpace.transform_vehicle` |
| `VehicleCluster` | `embedding` | `vehicle_cluster_embedding` | cosine | 예 | `AuctionAnalyzer.analyze` |
| `Inquiry` | `embedding` | `inquiry_embedding` | cosine | 아니오 | `FeatureSpace.transform_inquiry` |
| `Search` | `embedding` | `search_embedding` | cosine | 아니오 | `TargetingEngine.build_query` |

## 노드

### EmbeddingSpace

*VECTORIZATION · 공유 벡터 공간* · key `space_id`

차량·문의·프로파일·클러스터·검색 벡터가 공유하는 좌표계(FeatureSpace). 모든 ◆embedding 은 이 공간의 좌표이고 노드의 space_id 로 연결됩니다.

| 속성 | 타입 | 플래그 | 설명 |
| --- | --- | --- | --- |
| `space_id` | string | 필수 | FeatureSpace.fingerprint(): 레이아웃·어휘·통계·가중치 해시 |
| `dim` | integer | 필수 | 벡터 차원 = vector index 의 vector.dimensions |
| `groups` | string[] | 필수 | feature group 순서 |
| `group_start` | integer[] | 필수 | group 별 시작 오프셋 |
| `group_end` | integer[] | 필수 | group 별 끝 오프셋 (exclusive) |
| `weights` | float[] | 필수, ⟳ 학습 | group 가중치 |
| `base_currency` | string | 필수 | 가격 차원의 기준 통화 |
| `text_dims` | integer | 필수 | 텍스트 해싱 차원 수 |
| `vocab_json` | string | 필수 | 범주형 어휘 (JSON) |
| `numeric_stats_json` | string | 필수 | 수치형 scaling 통계 p5/median/p95 (JSON) |
| `updated_at` | datetime |  | 에이전트 상태 갱신 시각 |

### Customer

*METHOD 1 · PROFILING* · key `customer_id`

CRM 고객(해외 딜러). METHOD 1 의 입력이자 METHOD 3 DISPATCH 의 수신자.

| 속성 | 타입 | 플래그 | 설명 |
| --- | --- | --- | --- |
| `customer_id` | string | 필수 |  |
| `name` | string | 필수 |  |
| `company` | string |  |  |
| `country` | string | 인덱스 | ISO 국가 코드 |
| `email` | string |  |  |
| `phone` | string |  |  |
| `channel` | string | 필수 | 선호 발송 채널 (email, whatsapp …) |
| `language` | string | 필수 | 메시지 언어 (ko, en …) |
| `tier` | string |  | 영업 등급 |
| `created_at` | datetime |  |  |
| `notes` | string |  |  |

### CustomerProfile

*METHOD 1 · PROFILING* · key `customer_id`

METHOD 1 PROFILING 결과: 문의·구매·피드백 벡터의 최근성 가중 평균 + RFM 지표.

◆ **`embedding`** `float[54]` · cosine · index `customer_profile_embedding` · 선택 · ⟳ METHOD 4 가 갱신 — 계산: `ProfilingEngine.build_profiles → FeedbackLoop.apply`. 이력이 없는 cold-start 고객은 embedding 이 없습니다. 피드백마다 차량 방향으로 이동합니다.

| 속성 | 타입 | 플래그 | 설명 |
| --- | --- | --- | --- |
| `customer_id` | string | 필수 |  |
| `space_id` | string |  | embedding 이 계산된 EmbeddingSpace.space_id |
| `has_history` | boolean | 필수 | 문의·구매·피드백 이력 존재 여부 |
| `n_inquiries` | integer | 필수 |  |
| `n_purchases` | integer | 필수, ⟳ 학습 |  |
| `conversion_rate` | float | 필수, ⟳ 학습 | 구매 수 / 문의 수 |
| `avg_budget` | float |  |  |
| `total_spend` | float | 필수, ⟳ 학습 |  |
| `last_active` | datetime | ⟳ 학습 |  |
| `recency_score` | float | 필수 | 0..1 |
| `frequency_score` | float | 필수 | 0..1 |
| `monetary_score` | float | 필수 | 0..1 |
| `engagement_score` | float | 필수, 인덱스 | 0.4·R + 0.3·F + 0.3·M |
| `top_makes` | string[] |  |  |
| `top_body_types` | string[] |  |  |
| `top_fuels` | string[] |  |  |
| `country` | string |  |  |
| `segment_label` | string |  | 소속 고객 클러스터 라벨 또는 cold-start |
| `updated_at` | datetime |  |  |

### CustomerCluster

*METHOD 1 · PROFILING* · key `cluster_key`

고객 profiling cluster (spherical k-means). embedding = 단위 centroid.

◆ **`embedding`** `float[54]` · cosine · index `customer_cluster_embedding` · 필수 — 계산: `ProfilingEngine.cluster_profiles`. L2 정규화된 centroid

| 속성 | 타입 | 플래그 | 설명 |
| --- | --- | --- | --- |
| `cluster_key` | string | 필수 | 'CC{cluster_id}' — 현재 클러스터링 내에서 유일 |
| `cluster_id` | integer | 필수 | 클러스터 번호 (재클러스터링 시 다시 매김) |
| `name` | string | 필수 | 사람이 읽는 라벨 |
| `space_id` | string |  | embedding 이 계산된 EmbeddingSpace.space_id |
| `size` | integer | 필수 | 멤버 수 |
| `quality` | float |  | 클러스터 집합의 silhouette (cosine) |
| `created_at` | datetime | 필수 | 클러스터링 실행 시각 (generation) |
| `avg_engagement` | float |  |  |
| `avg_monetary` | float |  |  |
| `avg_budget` | float |  |  |
| `conversion_rate` | float |  |  |
| `countries` | string[] |  |  |
| `top_makes` | string[] |  |  |
| `top_body_types` | string[] |  |  |
| `top_fuels` | string[] |  |  |
| `summary_json` | string |  | 전체 요약 (JSON) |

### Vehicle

*AUTO AUCTION ANALYSIS* · key `vehicle_id`

오토옥션 출품 차량(lot). embedding = VECTORIZATION(FeatureSpace.transform_vehicle).

◆ **`embedding`** `float[54]` · cosine · index `vehicle_embedding` · 필수 — 계산: `FeatureSpace.transform_vehicle`.

| 속성 | 타입 | 플래그 | 설명 |
| --- | --- | --- | --- |
| `vehicle_id` | string | 필수 |  |
| `space_id` | string |  | embedding 이 계산된 EmbeddingSpace.space_id |
| `make` | string | 필수, 인덱스 |  |
| `model` | string | 필수 |  |
| `year` | integer | 필수 |  |
| `mileage_km` | float | 필수 |  |
| `price` | float | 필수, 인덱스 | 예상가/낙찰가 |
| `currency` | string | 필수 |  |
| `fuel` | string | 인덱스 |  |
| `transmission` | string |  |  |
| `body_type` | string | 인덱스 |  |
| `displacement_cc` | float |  |  |
| `color` | string |  |  |
| `drive` | string |  |  |
| `grade` | string |  | 경매 평가 등급 |
| `auction_house` | string |  |  |
| `lot_no` | string |  |  |
| `auction_date` | date |  |  |
| `status` | string | 필수, 인덱스, ⟳ 학습 | available | reserved | sold | withdrawn |
| `tags` | string[] |  |  |
| `feedback_boost` | float | 필수, ⟳ 학습 | 차량별 학습 가산점 [-0.5, 0.5] |

### VehicleCluster

*AUTO AUCTION ANALYSIS* · key `cluster_key`

AUTO AUCTION ANALYSIS 차량 cluster. embedding = 단위 centroid.

◆ **`embedding`** `float[54]` · cosine · index `vehicle_cluster_embedding` · 필수 — 계산: `AuctionAnalyzer.analyze`. L2 정규화된 centroid

| 속성 | 타입 | 플래그 | 설명 |
| --- | --- | --- | --- |
| `cluster_key` | string | 필수 | 'VC{cluster_id}' — 현재 클러스터링 내에서 유일 |
| `cluster_id` | integer | 필수 | 클러스터 번호 (재클러스터링 시 다시 매김) |
| `name` | string | 필수 | 사람이 읽는 라벨 |
| `space_id` | string |  | embedding 이 계산된 EmbeddingSpace.space_id |
| `size` | integer | 필수 | 멤버 수 |
| `quality` | float |  | 클러스터 집합의 silhouette (cosine) |
| `created_at` | datetime | 필수 | 클러스터링 실행 시각 (generation) |
| `price_median` | float |  |  |
| `price_min` | float |  |  |
| `price_max` | float |  |  |
| `year_median` | float |  |  |
| `year_min` | integer |  |  |
| `year_max` | integer |  |  |
| `mileage_mean` | float |  |  |
| `top_makes` | string[] |  |  |
| `top_models` | string[] |  |  |
| `top_body_types` | string[] |  |  |
| `top_fuels` | string[] |  |  |
| `auction_houses` | string[] |  |  |
| `summary_json` | string |  | 전체 요약 (JSON) |

### Inquiry

*METHOD 3 · TARGETING & SEARCHING* · key `inquiry_id`

고객 INQUIRY 입력 정보. embedding = VECTORIZATION(FeatureSpace.transform_inquiry).

◆ **`embedding`** `float[54]` · cosine · index `inquiry_embedding` · 선택 — 계산: `FeatureSpace.transform_inquiry`. 조건이 하나도 없는 문의는 embedding 이 없습니다.

| 속성 | 타입 | 플래그 | 설명 |
| --- | --- | --- | --- |
| `inquiry_id` | string | 필수 |  |
| `customer_id` | string | 필수 |  |
| `space_id` | string |  | embedding 이 계산된 EmbeddingSpace.space_id |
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
| `transmissions` | string[] |  |  |
| `body_types` | string[] |  |  |
| `quantity` | integer | 필수 |  |
| `destination_country` | string |  |  |
| `text` | string |  | 원문 |
| `source` | string | 필수 | email | whatsapp | web | rules | llm … |
| `status` | string | 필수, 인덱스 | new | processed | closed |

### Search

*METHOD 3 · TARGETING & SEARCHING* · key `search_id`

METHOD 3 실행 1회. embedding = 문의 벡터와 고객 프로파일을 혼합한 query 벡터.

◆ **`embedding`** `float[54]` · cosine · index `search_embedding` · 선택 — 계산: `TargetingEngine.build_query`. 검색 당시 공간의 좌표 — space_id 가 현재와 다르면 stale 입니다.

| 속성 | 타입 | 플래그 | 설명 |
| --- | --- | --- | --- |
| `search_id` | string | 필수 |  |
| `inquiry_id` | string | 필수 |  |
| `customer_id` | string | 필수 |  |
| `space_id` | string |  | embedding 이 계산된 EmbeddingSpace.space_id — 검색 당시 공간; 현재 EmbeddingSpace 와 다르면 stale |
| `created_at` | datetime | 필수 |  |
| `relaxed` | boolean | 필수 | 하드 제약을 모두 만족한 차량이 없어 유사도만으로 고른 결과 |
| `n_cluster_hits` | integer | 필수 |  |
| `n_results` | integer | 필수 |  |

### Dispatch

*METHOD 3 · TARGETING & SEARCHING* · key `dispatch_id`

출력 정보 전송: 문의 고객 + 같은 고객 profiling cluster 의 유사 멤버에게 보낸 메시지.

| 속성 | 타입 | 플래그 | 설명 |
| --- | --- | --- | --- |
| `dispatch_id` | string | 필수 |  |
| `inquiry_id` | string |  |  |
| `channel` | string | 필수 |  |
| `subject` | string | 필수 |  |
| `message` | string | 필수 |  |
| `created_at` | datetime | 필수 |  |
| `n_recipients` | integer | 필수 |  |
| `n_vehicles` | integer | 필수 |  |

### Feedback

*METHOD 4 · FEEDBACK LOOP* · key `event_id`

결과 이벤트. score 가 프로파일·affinity·차량 boost·가중치를 갱신합니다.

| 속성 | 타입 | 플래그 | 설명 |
| --- | --- | --- | --- |
| `event_id` | string | 필수 |  |
| `customer_id` | string | 필수 |  |
| `outcome` | string | 필수, 인덱스 | sent | opened | replied | quoted | purchased | rejected | ignored |
| `score` | float | 필수 | 유효 점수 [-1, 1] |
| `explicit_score` | float |  | 수동 지정 점수 (있을 때만) |
| `vehicle_id` | string |  |  |
| `dispatch_id` | string |  |  |
| `inquiry_id` | string |  |  |
| `note` | string |  |  |
| `created_at` | datetime | 필수 |  |

## 관계

| 관계 | 카디널리티 | METHOD | 속성 | 설명 |
| --- | --- | --- | --- | --- |
| `(Customer)-[:HAS_PROFILE]->(CustomerProfile)` | 1:1 | METHOD 1 · PROFILING | — | 고객의 현재 프로파일 |
| `(CustomerProfile)-[:IN_CLUSTER]->(CustomerCluster)` | N:1 | METHOD 1 · PROFILING | `similarity`: float | 프로파일이 속한 고객 profiling cluster |
| `(Customer)-[:PURCHASED]->(Vehicle)` | N:M | METHOD 1 · PROFILING | `purchase_id`: string, `price`: float, `purchased_at`: datetime (병렬 관계 구분 키 `purchase_id`) | 구매 이력 (프로파일 벡터에 purchase_weight 로 반영) |
| `(CustomerProfile)-[:SIMILAR_TO]->(CustomerProfile)` | N:M | METHOD 1 · PROFILING | `similarity`: float, `rank`: integer | 프로파일 kNN (top-k 유사 고객) |
| `(Vehicle)-[:IN_CLUSTER]->(VehicleCluster)` | N:1 | AUTO AUCTION ANALYSIS | `similarity`: float | 차량이 속한 차량 cluster |
| `(Vehicle)-[:SIMILAR_TO]->(Vehicle)` | N:M | AUTO AUCTION ANALYSIS | `similarity`: float, `rank`: integer | 차량 kNN (대체 매물 추천) |
| `(CustomerCluster)-[:MATCHES]->(VehicleCluster)` | N:M | METHOD 2 · MATCHING | `base_similarity`: float, `learned_adjustment`⟳: float, `score`⟳: float, `rank`: integer | score = cos(centroid, centroid) + λ·learned_adjustment. rank 는 고객 클러스터 기준 순위 |
| `(Customer)-[:MADE]->(Inquiry)` | 1:N | METHOD 3 · TARGETING & SEARCHING | — | 고객이 보낸 문의 |
| `(Inquiry)-[:HAS_SEARCH]->(Search)` | 1:N | METHOD 3 · TARGETING & SEARCHING | — | 문의에 대한 TARGETING & SEARCHING 실행 |
| `(Search)-[:FOR_SEGMENT]->(CustomerCluster)` | N:1 | METHOD 3 · TARGETING & SEARCHING | — | 검색 대상 고객 profiling cluster (문의 고객의 클러스터 또는 query 최근접) |
| `(Search)-[:HIT]->(VehicleCluster)` | N:M | METHOD 3 · TARGETING & SEARCHING | `rank`: integer, `similarity`: float, `affinity_bonus`: float, `score`: float | query 벡터로 검색된 차량 cluster (top_clusters) |
| `(Search)-[:RANKED]->(Vehicle)` | N:M | METHOD 3 · TARGETING & SEARCHING | `rank`: integer, `score`: float, `similarity`: float, `boost`: float, `reasons`: string[], `relaxed`: boolean | 클러스터 내 차량 랭킹 결과 |
| `(Search)-[:PRODUCED]->(Dispatch)` | 1:1 | METHOD 3 · TARGETING & SEARCHING | — | 검색 결과로 만든 전송 |
| `(Dispatch)-[:TO_SEGMENT]->(CustomerCluster)` | N:1 | METHOD 3 · TARGETING & SEARCHING | — | 전송 대상 고객 profiling cluster |
| `(Dispatch)-[:SENT_TO]->(Customer)` | N:M | METHOD 3 · TARGETING & SEARCHING | `position`: integer, `is_originator`: boolean | 수신 고객 |
| `(Dispatch)-[:OFFERS]->(Vehicle)` | N:M | METHOD 3 · TARGETING & SEARCHING | `rank`: integer | 전송에 포함된 차량 |
| `(Customer)-[:GAVE]->(Feedback)` | 1:N | METHOD 4 · FEEDBACK LOOP | — | 피드백을 준 고객 |
| `(Feedback)-[:ABOUT]->(Vehicle)` | N:1 | METHOD 4 · FEEDBACK LOOP | — | 피드백 대상 차량 |
| `(Feedback)-[:RESPONDS_TO]->(Dispatch)` | N:1 | METHOD 4 · FEEDBACK LOOP | — | 피드백이 응답한 전송 |
| `(Feedback)-[:FOR_INQUIRY]->(Inquiry)` | N:1 | METHOD 4 · FEEDBACK LOOP | — | 피드백이 속한 문의 |

카디널리티 `N:1` 은 시작 노드당 관계 1개 이하, `1:N` 은 끝 노드당 1개 이하, `1:1` 은 둘 다를 뜻합니다. `VectorGraph.validate()` 가 검사합니다.

## Neo4j DDL

```cypher
CREATE CONSTRAINT embedding_space_key IF NOT EXISTS FOR (n:EmbeddingSpace) REQUIRE n.space_id IS UNIQUE;
CREATE CONSTRAINT customer_key IF NOT EXISTS FOR (n:Customer) REQUIRE n.customer_id IS UNIQUE;
CREATE CONSTRAINT customer_profile_key IF NOT EXISTS FOR (n:CustomerProfile) REQUIRE n.customer_id IS UNIQUE;
CREATE CONSTRAINT customer_cluster_key IF NOT EXISTS FOR (n:CustomerCluster) REQUIRE n.cluster_key IS UNIQUE;
CREATE CONSTRAINT vehicle_key IF NOT EXISTS FOR (n:Vehicle) REQUIRE n.vehicle_id IS UNIQUE;
CREATE CONSTRAINT vehicle_cluster_key IF NOT EXISTS FOR (n:VehicleCluster) REQUIRE n.cluster_key IS UNIQUE;
CREATE CONSTRAINT inquiry_key IF NOT EXISTS FOR (n:Inquiry) REQUIRE n.inquiry_id IS UNIQUE;
CREATE CONSTRAINT search_key IF NOT EXISTS FOR (n:Search) REQUIRE n.search_id IS UNIQUE;
CREATE CONSTRAINT dispatch_key IF NOT EXISTS FOR (n:Dispatch) REQUIRE n.dispatch_id IS UNIQUE;
CREATE CONSTRAINT feedback_key IF NOT EXISTS FOR (n:Feedback) REQUIRE n.event_id IS UNIQUE;
CREATE INDEX customer_country IF NOT EXISTS FOR (n:Customer) ON (n.country);
CREATE INDEX customer_profile_engagement_score IF NOT EXISTS FOR (n:CustomerProfile) ON (n.engagement_score);
CREATE INDEX vehicle_make IF NOT EXISTS FOR (n:Vehicle) ON (n.make);
CREATE INDEX vehicle_price IF NOT EXISTS FOR (n:Vehicle) ON (n.price);
CREATE INDEX vehicle_fuel IF NOT EXISTS FOR (n:Vehicle) ON (n.fuel);
CREATE INDEX vehicle_body_type IF NOT EXISTS FOR (n:Vehicle) ON (n.body_type);
CREATE INDEX vehicle_status IF NOT EXISTS FOR (n:Vehicle) ON (n.status);
CREATE INDEX inquiry_status IF NOT EXISTS FOR (n:Inquiry) ON (n.status);
CREATE INDEX feedback_outcome IF NOT EXISTS FOR (n:Feedback) ON (n.outcome);
CREATE VECTOR INDEX customer_profile_embedding IF NOT EXISTS FOR (n:CustomerProfile) ON n.embedding OPTIONS {indexConfig: {`vector.dimensions`: 54, `vector.similarity_function`: 'cosine'}};
CREATE VECTOR INDEX customer_cluster_embedding IF NOT EXISTS FOR (n:CustomerCluster) ON n.embedding OPTIONS {indexConfig: {`vector.dimensions`: 54, `vector.similarity_function`: 'cosine'}};
CREATE VECTOR INDEX vehicle_embedding IF NOT EXISTS FOR (n:Vehicle) ON n.embedding OPTIONS {indexConfig: {`vector.dimensions`: 54, `vector.similarity_function`: 'cosine'}};
CREATE VECTOR INDEX vehicle_cluster_embedding IF NOT EXISTS FOR (n:VehicleCluster) ON n.embedding OPTIONS {indexConfig: {`vector.dimensions`: 54, `vector.similarity_function`: 'cosine'}};
CREATE VECTOR INDEX inquiry_embedding IF NOT EXISTS FOR (n:Inquiry) ON n.embedding OPTIONS {indexConfig: {`vector.dimensions`: 54, `vector.similarity_function`: 'cosine'}};
CREATE VECTOR INDEX search_embedding IF NOT EXISTS FOR (n:Search) ON n.embedding OPTIONS {indexConfig: {`vector.dimensions`: 54, `vector.similarity_function`: 'cosine'}};
```

## METHOD 별 질의 예시 (Cypher)

### METHOD 1 · PROFILING — 고객 profiling cluster 의 멤버와 프로파일

파라미터: `$cluster_key`

```cypher
MATCH (c:Customer)-[:HAS_PROFILE]->(p:CustomerProfile)-[:IN_CLUSTER]->(cc:CustomerCluster {cluster_key: $cluster_key})
RETURN c.customer_id, c.name, c.country, p.engagement_score, p.conversion_rate
ORDER BY p.engagement_score DESC
```

### METHOD 1 · PROFILING — 새 프로파일 벡터에 가장 가까운 고객 클러스터 (벡터 인덱스)

파라미터: `$embedding`

```cypher
CALL db.index.vector.queryNodes('customer_cluster_embedding', 1, $embedding)
YIELD node AS cc, score
RETURN cc.cluster_key, cc.name, score
```

### AUTO AUCTION ANALYSIS — 판매 가능한 유사 차량 (SIMILAR_TO kNN)

파라미터: `$vehicle_id`

```cypher
MATCH (v:Vehicle {vehicle_id: $vehicle_id})-[s:SIMILAR_TO]->(other:Vehicle)
WHERE other.status = 'available'
RETURN other.vehicle_id, other.make, other.model, other.year, other.price, s.similarity
ORDER BY s.rank
```

### METHOD 2 · MATCHING — 고객 클러스터에 가장 잘 맞는 차량 클러스터

파라미터: `$cluster_key`

```cypher
MATCH (cc:CustomerCluster {cluster_key: $cluster_key})-[m:MATCHES]->(vc:VehicleCluster)
RETURN vc.cluster_key, vc.name, m.base_similarity, m.learned_adjustment, m.score
ORDER BY m.score DESC
LIMIT 3
```

### METHOD 2 · MATCHING — 신규 출품 차량을 알릴 고객 클러스터 (역방향 매칭)

파라미터: `$vehicle_id`

```cypher
MATCH (v:Vehicle {vehicle_id: $vehicle_id})
CALL db.index.vector.queryNodes('customer_cluster_embedding', 3, v.embedding)
YIELD node AS cc, score
RETURN cc.cluster_key, cc.name, score
```

### METHOD 3 · TARGETING & SEARCHING — 문의 query 벡터 → 차량 cluster 검색 → 제약 조건 내 차량 랭킹

파라미터: `$query`, `$segment`, `$top_clusters`, `$affinity_lambda`, `$budget_max`, `$year_min`, `$mileage_max`, `$top_vehicles`

```cypher
CALL db.index.vector.queryNodes('vehicle_cluster_embedding', $top_clusters, $query)
YIELD node AS vc, score AS cluster_sim
OPTIONAL MATCH (:CustomerCluster {cluster_key: $segment})-[m:MATCHES]->(vc)
WITH vc, cluster_sim + $affinity_lambda * coalesce(m.learned_adjustment, 0.0) AS cluster_score
MATCH (v:Vehicle)-[:IN_CLUSTER]->(vc)
WHERE v.status = 'available'
  AND ($budget_max IS NULL OR v.price <= $budget_max * 1.1)
  AND ($year_min IS NULL OR v.year >= $year_min - 1)
  AND ($mileage_max IS NULL OR v.mileage_km <= $mileage_max * 1.15)
WITH v, cluster_score, vector.similarity.cosine(v.embedding, $query) AS sim
RETURN v.vehicle_id, v.make, v.model, v.year, v.price,
       sim + v.feedback_boost + 0.1 * cluster_score AS score
ORDER BY score DESC
LIMIT $top_vehicles
```

### METHOD 3 · TARGETING & SEARCHING — 검색 결과를 받을 고객 profiling cluster 멤버 (query 와 유사한 순)

파라미터: `$search_id`, `$min_similarity`, `$max_recipients`

```cypher
MATCH (s:Search {search_id: $search_id})-[:FOR_SEGMENT]->(cc:CustomerCluster)
MATCH (c:Customer)-[:HAS_PROFILE]->(p:CustomerProfile)-[:IN_CLUSTER]->(cc)
WITH c, vector.similarity.cosine(p.embedding, s.embedding) AS sim
WHERE sim >= $min_similarity
RETURN c.customer_id, c.name, c.channel, sim
ORDER BY sim DESC
LIMIT $max_recipients
```

### METHOD 4 · FEEDBACK LOOP — 피드백으로 본 고객 클러스터 × 차량 클러스터 성과

```cypher
MATCH (c:Customer)-[:GAVE]->(f:Feedback)-[:ABOUT]->(v:Vehicle)-[:IN_CLUSTER]->(vc:VehicleCluster)
MATCH (c)-[:HAS_PROFILE]->(:CustomerProfile)-[:IN_CLUSTER]->(cc:CustomerCluster)
RETURN cc.cluster_key, vc.cluster_key, count(f) AS events, avg(f.score) AS mean_score
ORDER BY mean_score DESC
```

### METHOD 4 · FEEDBACK LOOP — 전송별 precision: 보낸 (고객, 차량) 쌍 중 긍정 피드백 비율

```cypher
MATCH (d:Dispatch)-[:SENT_TO]->(c:Customer)
MATCH (d)-[:OFFERS]->(v:Vehicle)
OPTIONAL MATCH (c)-[:GAVE]->(f:Feedback)-[:ABOUT]->(v)
WITH d, c, v, max(f.score) AS best
RETURN d.dispatch_id, count(*) AS offered, sum(CASE WHEN best > 0 THEN 1 ELSE 0 END) AS positive
```

### VECTORIZATION · 공유 벡터 공간 — 현재 EmbeddingSpace 와 다른 공간에서 계산된 벡터 (재계산 대상)

```cypher
MATCH (es:EmbeddingSpace)
MATCH (n)
WHERE n.space_id IS NOT NULL AND n.space_id <> es.space_id
RETURN labels(n) AS labels, count(*) AS stale
```

## 내보내기 · 검증 · 적재

```bash
crm-agent -w data/demo cycle                                   # 클러스터·매칭·검색 상태 만들기
crm-agent -w data/demo graph validate                          # 스키마 검증 (오류 시 exit 1)
crm-agent -w data/demo graph export --out data/demo/graph      # nodes.jsonl, edges.jsonl, schema.json, schema.cypher, summary.json
crm-agent -w data/demo graph schema --format cypher            # 워크스페이스 차원으로 DDL 생성
pip install -e ".[graph]"
NEO4J_PASSWORD=... crm-agent -w data/demo graph push --uri neo4j://localhost:7687 --user neo4j --replace
```
