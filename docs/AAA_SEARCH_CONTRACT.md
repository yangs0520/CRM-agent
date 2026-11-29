# AUTO AUCTION ANALYSIS 탐색 계약 — 처리 순서 4.1 · 요청 키 4.2 · 반환 · 판정 정의

| 항목 | 내용 |
| --- | --- |
| 문서 | AAA_SEARCH_CONTRACT 1.3 (2026-10-26, CRM 키트 0.12.9 — 1.2 는 2026-10-12, AAA 합의 전) — CRM-agent 가 AUTO AUCTION ANALYSIS(이하 AAA)에 요청하는 탐색 계약. PRD v1.8 §8.10 계약 제안을 대신함 |
| 1.2 변경 | 사용자 결정 Q67 · Q68 · Q69 와 검토 요청 "AAA 경매 개시 \| 경매 종료 상태 인식 > 상태 인식 정보 > CRM 전송"(PRD v1.15 §3 D19). **출품 상태** `price.listing_state` · `state_at`, **회차 상태** `price.round_state` · `round_ends_at`, X5 `listing.starts_at` · `ends_at`, X2 **출품 창** `filters.listing`, vector.control **회차 알림** `auction.round.<state>.<source>`, 예측 낙찰가 `price.estimate_manwon` 채움(§8). 모두 선택 칸 — 없으면 1.1 그대로 |
| 1.3 변경 (CRM 키트 0.12.9) | 소유자 답(2026-10-26, 원문 그대로) "Q168: 경매 진행 중인 차=조회 가능&&고객 제시 가능" · "Q169: 진행 예정 범위=요청 시점 현재 확인 가능한 모든 출품 차량(대상:경매 예정 또는 경매 진행 \| 제외:경매 종료)" · "회차 마감=경매 종료 전 유찰 차량>제시 가능". **`filters.listing.horizon_days` 가 null 을 받음 = 날 제한 없음**(수이면 0~30 그대로), CRM 은 날짜 없는 검색에 `horizon_days: null` 을 보냄(§8.3). **진행 중(`in_auction`) 출품을 제시** — 경매 전과 같은 예측 낙찰가 × 가산(§8.1 · §8.6, PRD Q67 → Q168). 유찰은 회차 마감까지 희망가(Q68 그대로). 1.2 worker 는 `listing` 을 읽지 않으므로(지금 AAA) 바뀌는 동작은 없음 — AAA 할 일은 `docs/AAA_LISTING_TASK.md` 4판 |
| 1.2 보완 (CRM 키트 0.12.8) | 사용자 요청 ①(2026-10-25) "인쿼리 탐색>임의\|고객 요청 * AAA 날짜 미입력시>경매 진행 중 또는 경매 진행 예정(출품 확정 분) 전체 대상 조회": CRM 이 X2 `filters.listing` 에 **`in_auction` 도 보내고 `horizon_days` 30**(계약 최대치 = 출품 확정 전체)을 보냄(§8.3). 진행 중 출품은 조회만 — 제시는 Q67 그대로 안 함. `norm/` 대신 경로는 오늘 이후 모든 날짜(§8.6). 계약 칸은 그대로(스키마 1.2 가 이미 받음) |
| 1.1 변경 | 사용자 결정 Q31 · Q32 · Q34(PRD v1.10 §3 D15). **골격 사고** = 2랭크 교환 또는 A · B · C 랭크의 판금·용접 · 교환(자동차관리법 기준) — `accident.frame_es` → `frame`(새 뜻), `frame_paint` · X2 `frame_counts_paint` 삭제(§4.3 · §4.4). **외판 n판 도장** = 외판 13곳의 도장 · 판금·용접 위치 수 — `accident.outer_min` · `outer_max` 신설, `paint_max` 가 이 값을 읽음, 도장 이력 없음 = 외판 0판 도장(§4.1 · §4.3 · §4.4). 위치마다 분류 집합 `judged[].classes`. **차량 식별키 VIS** = VIN 10~17자리 — X3 결과 `vis`(§3.1), `lot_key` 는 내부 출품 참조. 목록 표시 표(§4.5), §5 항목 6 · 7 · 8 · 10, §6, §7 갱신. 0.1 에서 이름만 바뀐 칸은 아직 운영 X3 에 없으므로 봉투 `schema_version` 은 `"2"` 그대로 |
| 대상 | AAA 수집기 · 인코더 담당 |
| 근거 | 사용자 정의(차종·세대 > 하위군 > 클러스터, CRM 역할, 요청 3 · 4.1 · 4.2 — 원문은 PRD §3 D14), 사용자 결정 Q31 · Q32 · Q34(원문은 PRD §3 D15), CRM-agent PRD v1.10 §3 D14 · D15 · FR-4.10 · FR-5.6 · FR-6.13 ~ FR-6.17 |
| CRM 구현 | 이 계약의 CRM 쪽(X2 만들기, X3 다시 판정, 그룹 재계산, 판정, 묶음 고객 출력)과 시험 대역(`TrialSearchClient`)은 구현되어 있습니다. AAA 가 받아들이기 전까지 운영 X3 에는 이 칸들이 없고, CRM 은 차종·세대 · 하위군을 스스로 다시 계산하며 나머지 키는 "미확인"으로 승인자에게 보냅니다 |
| 등급 | 내부 매입 검토용 — 외부 공유 금지 |
| 표기 | `AAA:` = auto_auction_analysis 저장소, `CRM:` = CRM-agent `packages/`. 아래 JSON 예시는 모두 만든 값입니다(실제 출품 아님) |

---

## 0. 사용자 정의와 용어

### 0.1 사용자 정의 (원문 요지 — 원문 그대로는 PRD §3 D14)

- **AAA 정규화 분류자** = 차종·세대 > 하위군 > 클러스터(색상 · 옵션 · 사고 등).
- **CRM 역할** = 고객 입력 키워드 > 벡터북 분류 기준을 적용한 임베딩 > T 블록 인코딩 > AAA 반환 결과 **[그룹 정보 (차종·세대 | 하위군 | 클러스터)]** > 고객 결과 출력.
- **4.1 탐색 처리 순서** = 문자열 > 임베딩 > 인코딩 > 전송 > T 블록 > **V 벡터 차원(W > D > I) 1차 분류** > **2차 C 블록 유사도 탐색**.
- **4.2 탐색 요청 참조 키** = 차종·세대 범위 · 승차인원(제원 | 하위군) · 옵션(O 블록 키) · 색상(C 블록 색상군) · 사고(외판·골격 판정 키: 무사고 · 외판 n판 도장 이하/미만 · 도장 이력 없음 · 차대·골격 사고 있음/없음) · 차량 제원 9종(제조사 | 차량명 | 최초등록일·연식 | 주행 | 색상 | 연료 | 배기량 | 변속 | 인승). **이 밖의 정보는 반환하지 않습니다.**
- **요청 3** = 차종만 말한 문의(SUV, 경차)는 C 블록 정규화 값을 참조. "아무거나"는 고객 데이터가 있으면 선호도 가중치로, 없으면 무작위로 추천.
- **사용자 결정 (1.1, 원문 그대로는 PRD §3 D15).** Q31 — 자동차관리법 기준: 2랭크의 도장(P) · 판금(W)은 골격 사고가 아님. 골격 사고 = 2랭크 교환(X), 2랭크 미만(A · B · C 랭크)의 판금·용접(W) · 교환(X). Q32 — 도장 n판은 외판 부위 한정, 도장(P) · 판금(W)을 셈, 표기 "외판 n판 도장"(도막 측정기 검수와 같은 셈). Q34 — 차량 식별키 = VIS, 외부 식별자 · 재고관리 번호로 씀, 내부 가격은 그대로.

### 0.2 용어 대응 — 사용자 용어로 쓰고 AAA 표를 함께 적습니다

AAA 코드의 "클러스터"는 사용자의 **하위군**이고, 사용자의 **클러스터**는 AAA 의 "클러스터 그룹"입니다(v7.11.17 은 화면 이름만 바꿈). 이 계약은 사용자 용어를 씁니다.

| 사용자 용어 | AAA 표 · 키 | 계약 필드 |
| --- | --- | --- |
| 차종·세대 | `crm.vehicle_node.node_key` = `제조사\|차종\|세대\|연료\|변속` (`AAA:collector/src/vehicle/model.ts:158-160`), 이름 `차종 › 세대 · 연료 변속` (`model.ts:162-165`), 표 `AAA:db/migrations/V100__crm_schema.sql:292-306` | `group.node {key, label}` — 범위는 키의 앞 세 부분(`제조사\|차종\|세대`, 이하 "줄기")으로 맞춤 |
| 하위군 | `crm.vehicle_cluster.disc_key` (`AAA:collector/src/crm/disc.ts:106`, 예 `drive=4WD&seats=7인승&cc=2.2`, 모르는 값 `k=`) | `group.sub {key, label, values}` |
| 클러스터 | `crm.cluster_group` + `crm.cluster_group_lot` (`AAA:db/migrations/V111__crm_cluster_group.sql:6-37`) | `group.clusters [{id, name, customer_label}]` |

- CRM 은 `node_id` · `vehicle_cluster.cluster_id`(재구성 때 바뀜, `AAA:collector/src/crm/clusters_db.ts:157-181`)를 쓰지 않고 `node.key`, `(node.key, sub.key)`, 클러스터 `group_id` 로만 잇습니다.
- **W > D > I 는 VIN 사슬이지 차종·세대가 아닙니다**(`AAA:vectorbook/VECTORBOOK_v6.md:28-29`). VIN 없는 차는 모두 하나의 결측 사슬에 들어가므로(2026-10-01 KOLON 회차: 1,361대 중 VIN 0대 → W · D · I 노드 각 1개, 집계만), 1차 분류에는 §1.2 의 **G 사슬**(제조사 > 차종 > 세대)이 함께 필요합니다.

---

## 1. 처리 순서 (4.1)

### 1.1 공통 흐름

| 단계 | 하는 일 | 현재 AAA |
| --- | --- | --- |
| A0 하드 필터 | 순위 전에: 범위(제조사 · 차종 · **세대** · 차급), 연식, 적용 가격, 주행, `exclude_codes`, 인승, 필수 옵션, 색상, 사고 판정(§4), 기본 하드 제외(전손 · 침수 · 화재 = 등급 9, VIN 이상, 타인 낙찰 · 판매 완료). **실패는 빼고, 모름은 남겨 `checks` 에 `unknown`** | 없음 — `search()` 는 문자열만 받음 (`AAA:encoder/g9_encoder/search.py:40`) |
| A1 1차 분류 | W > D > I 하향 빔 (§1.2) | 한 풀에서 I · D · W 중심 상위 20 (`search.py:55-63`), lot 은 I → D → W 로 모음 (`search.py:64-73`) |
| A2 2차 | 남은 I 노드 아래 C 노드를 C 유사도로, 다음 O (§1.3) | 없음 — T 코사인만 (`search.py:79-81`), O 노드 벡터는 읽고 안 씀 (`search.py:76`) |
| A3 최종 점수 | Σ w_b²·s_b ÷ Σ w_b², 모드별 프로필 (§1.3) | 프로필 가중치를 읽고 안 씀 (`search.py:50`) |
| A4 반환 | 그룹 정보 + 4.2 키 값만 (§3) | 그룹 정보 없음, 4.2 밖 필드(시작가 · 낙찰가 · 사고 등급)를 돌려줌 (`search.py:85`) |

### 1.2 1차 분류 — V 차원 W > D > I

- **하향 빔**: `cos(q_T, node_stat.t_centroid)` 로 W 상위 4 → 그 자식 D 상위 12 → 그 자식 I 상위 **20 이상**. 층마다 범위로 가지치기(노드 구성원의 차종·세대 줄기 분포 `gen_hist` 를 새 색인으로 둠). I 빔 20 이상은 벡터북 측정 근거입니다 — B ≤ 10 은 유의하게 나쁘고 B ≥ 20 은 전체 탐색과 같음 (`AAA:vectorbook/VECTORBOOK_v6.md:836-845`).
- **G 사슬 (VIN 없는 차)**: W′ = 제조사, D′ = 제조사|차종, I′ = 제조사|차종|세대 (`lot_norm.identity` maker/family/detail, `AAA:encoder/g9_encoder/engine.py:82`), 각자의 T 중심. 탐색 때 만드는 색인이라 코드북 · 노드 id 는 바뀌지 않습니다. (대안: 결측 사슬을 코드북에서 차종·세대로 키잉 — 그 차들의 노드 id 가 바뀜. 사용자 결정 대기.) 현재 규격은 VIN 없는 차를 사다리 밖 전체 탐색으로 보냅니다 (`VECTORBOOK_v6.md:834`).
- **사다리**: A0 를 통과한 lot 이 남은 I 노드 아래에 max(kmin, k) 보다 적으면 남은 D → W → 범위 전체로 넓히고 `ladder` = I | D | W | all 로 적습니다. 그리고 규격의 HNSW 경로처럼 **범위 안 lot T 상위 k 를 늘 합칩니다**("②를 항상 합치므로 결과는 전체 kNN과 같고", `VECTORBOOK_v6.md:832`) — 빔이 더 나은 차를 가리지 않고, 모델 문의의 순위는 전체 탐색과 같게 유지됩니다. 1차 분류는 경로 · 사다리 · 후보 집합 설명을 정합니다.
- `class` 모드는 T 를 쓰지 않으므로 1차는 차종·세대(I / I′)로 **묶기만** 합니다. `anything` 무작위는 1차 = 차종·세대 노드 섞기.

### 1.3 2차 — C 블록 유사도, 다음 O, 최종 점수

- 남은 I 노드 아래 C 노드(`node_c` 부모 = `node_i`, `VECTORBOOK_v6.md:799`). C 노드 점수 `s_C = Σ_f w_f²·m_f ÷ Σ_f w_f²` — 요청 `c_block` 의 칸마다 노드 코드가 요청 목록 안이면 1, 밖이면 0, 노드가 그 칸을 모르면 0.5(`unknown_credit`). 칸 가중치는 코드북 값(제조사 티어 1.2 · 종별 0.8 · 차종 1.0 · 연료 1.0 · 변속기 0.6 · 구동 0.8 · 차체 구성 0.8 · 생애주기 1.0 · 색상군 0.5 · 용도 1.0). CRM 의 lot 단위 같은 식: `CRM:agent/src/v6/requirements.ts:265-277`.
- 다음 O: 요청 옵션 묶음마다 코드북 가격 영향 i² 가중(관측 옵션만 1, 없으면 0, 목록 없음 · 추정 옵션은 0.5) — `CRM:agent/src/v6/requirements.ts:280-291` 과 같은 식.
- **최종 점수** = Σ_b w_b²·s_b ÷ Σ_b w_b² (질의와 lot 에 모두 있는 블록만, `VECTORBOOK_v6.md:166-167`). 프로필: `model` · `spec` = `search`(T 1.0 · C 0.6 · O 0.3 · N 0.5), `class` = T 를 뺀 C(+O), `anything` 선호 = `search`. 동점은 `lot_key`.

### 1.4 모드 (X2 `mode`)

CRM 이 모드를 정하는 규칙은 §2.1 입니다.

| 모드 | CRM 이 보내는 것 | AAA 처리 | 순위 · 반환 |
| --- | --- | --- | --- |
| `model` — 제조사 · 차종 · 세대 · 모델 코드를 말함 | 질의 T(`query: ` 쪽), 범위(세대 포함), 필터, 부드러운 C · O | A0 → 1차 빔(범위 안) → 2차 → `search` | 점수 순 |
| `class` — 차급 · C 값만 말함 (SUV, 경차, "국산 경차 자동") | T 없음(`chunks: []`), `scope.classes`, 그 밖에 말한 C 값은 `c_block` | A0(차급 = §2.8 표) → 차종·세대로 묶기 → C 유사도 | s_C 내림차순 → 차종·세대 노드 돌아가며(첫 바퀴 노드당 2대) → 최신 연식 → 낮은 주행 → `lot_key`. `c_profile` 반환 |
| `anything` 선호 — "아무거나" + 고객 데이터 있음 | 고객 선호 T(청크 1개), 필터 | A0 → 1차 빔(선호 T) → 2차 → `search` | 점수 순 (CRM 이 고객 그룹 선호 가중을 더함) |
| `anything` 무작위 — "아무거나" + 고객 데이터 없음 | T 없음, `anything {basis:"random", seed, per_group:1}` | A0 → 제시 가능한 차만 → 차종·세대 노드를 `seed` 로 섞어 노드당 1대씩 k 대까지 | 뽑은 순서 그대로 (같은 seed = 같은 결과) |
| `spec` — 차량 제원 9종을 입력 | lot 문장 꼴 T(§2.7), `c_block`(연료 · 변속 · 색상군), `n_block` 원값, `spec`, 범위 | A0 → 1차 빔(범위 안) → 2차 → T · C · N `search` | 점수 순, 결과마다 9종 반환 |

**요청 3 의 모닝 예**는 경차 lot 하나의 C 값입니다: 제조사 티어 국산 대중 `MT_KOR_MASS` | 종별 승용 `VK_PASS` | 차종(크기·형태) 경차 `BT_LIGHT` | 연료 가솔린 `FU_GAS` | 변속기 자동(토크컨버터) `TR_AT` | 색상군 유채색·기타 `CG_CHROMATIC`. 색상은 차 한 대의 값이므로 "경차" 문의는 `body_type` 만 보내고, 색상은 고객이 말했을 때만 `c_block.color4` 로 보냅니다.

---

## 2. 요청 X2 — 4.2 키

`MqEnvelope.headers.schema_version` = `"2"` (`CRM:contracts/src/messages.ts:35`). 정본 스키마는 `CRM:contracts/src/messages.ts` (zod) 와 내보낸 JSON 스키마(`CRM:contracts/schemas/` — `SearchRequest` · `SearchResponse` · `ModelScope` · `GenerationScope` · `AccidentFilter` · `VehicleDetails` · `GroupInfo` · `AccidentJudgment` …)입니다.

### 2.1 탐색 모드 — CRM 이 정하는 방법

CRM 은 문의마다 아래 순서로 첫 번째로 맞는 모드를 정해 `mode` 로 보냅니다(`CRM:agent/src/v6/targeting.ts` `searchMode`). AAA 는 모드를 다시 정하지 않고 받은 대로 처리합니다(§1.4).

| 순서 | 모드 | 조건 | `chunks` | T 기준 (CRM) |
| --- | --- | --- | --- | --- |
| 1 | `spec` | 양식으로 받은 제원(`Inquiry.spec`), 또는 차종을 말하고 나머지 제원 중 4개 이상을 점값으로 줌(연식 · 최초등록, "이하"가 없는 주행, 색상, 연료, 배기량, 변속, 인승) — 문턱 4 는 기본값 | 1개 (lot 문장 꼴) | 범위 안 |
| 2 | `model` | 제조사 · 차종 · 세대 · 모델 코드를 말함("현대 아무거나"도 제조사 범위) | 1개 (문의 문장) | 범위 안 |
| 3 | `class` | 차급(SUV · 세단 · 경차 · 화물 · 승합 · 쿠페) 그리고/또는 C 값(국산 · 수입, 연료, 변속, 색상)만 — "SUV 아무거나"도 여기 | 0개 | 없음 — 차급 필터가 관문 |
| 4 | `anything` | 아무거나 · any car · 추천, 또는 차량 낱말이 없음(예산 · 연식 · 주행 · 인승 · 옵션 · 사고만). 차급 없이 C 값과 함께 쓴 아무거나("디젤 아무거나", "국산 아무거나")도 여기 — 그 C 값은 후보를 좁힘(§2.9) | 선호 1개 / 무작위 0개 | 없음 |

`chunks` 는 `model` · `spec` · `anything`(선호)에서 1개 이상, `class` · `anything`(무작위)에서 0개여야 합니다(스키마가 검사). `blocks_present` 는 실제로 보낸 블록만입니다 — `class` 는 T 가 없고(`["C"]` 등), 무작위는 빈 목록일 수 있습니다.

### 2.2 4.2 키 → 필드

| 4.2 키 | X2 필드 | AAA 판정 근거 | 모름일 때 |
| --- | --- | --- | --- |
| model scope > 차종·세대 | `filters.scope { families[], makers[], classes[], generations[] }` — `generations[i] = { family, stems: ["기아\|쏘렌토\|신형쏘렌토(MQ4)", …], codes: ["MQ4"], years: [2020, null], term, ambiguous }` (§2.3) | lot 의 차종·세대 줄기(`nkey` 정규화 — NFKC · 소문자 · 공백과 기호 제거, `AAA:collector/src/vehicle/model.ts:15-17`)가 `stems` 안 | 세대가 빈 lot(세대 미상)은 연식이 `years` ±1 안이면 `unknown`(남김), 밖이면 범위 밖 |
| 승차인원·인승 | `filters.seats { values[] \| min \| max }` (§2.4) | 제원 인승(`identity.seats` — 상세 인승 칸 또는 이름의 `N인승`, `AAA:collector/src/vehicle/codebook.ts:201-204`), 없으면 하위군 `seats` 값 | `unknown` |
| options | `filters.options_required[] { any_of: [OP_…] }`(필수), `o_block.groups[]`(선호) (§2.5) | **관측** 옵션(`o_final.present`)만 있음으로 셈 | 옵션 목록 없음 · 추정 옵션 → `unknown` |
| colour | `filters.color4 { any_of: [CG_…] }`(단독), `exclude_codes.color4`(제외), `c_block.fields.color4`(선호) (§2.5) | `lot_norm.c.color4` (`AAA:encoder/g9_encoder/engine.py:86`) | `unknown` |
| accident grade (외판·골격 판정) | `filters.accident { policy, n?, op?: "le"\|"lt", strict?, frame_clean?, flood_free?, on_unknown }` — policy ∈ `any` · `no_judgment` · `paint_max` · `frame_accident` · `frame_clean` (§2.6) | §4 | §4 술어의 `unknown` |
| vehicle details (입력) | `mode: "spec"`, `spec { maker, name, first_registration, year, km, color4, color_raw, fuel, cc, transmission, seats }`, `n_block.values { year, age_months, km, cc, seats }` (§2.7) | 범위 · T · C · N | — |
| 차급만 (요청 3) | `mode: "class"`, `scope.classes[]`, 그 밖 C 값 `c_block` (§2.8) | §2.8 | 차급 코드가 없으면 범위 밖 |
| 아무거나 (요청 3) | `mode: "anything"`, `anything { basis: "preference" \| "random", seed?, per_group }` (§2.9) | §1.4 | — |

모든 필터의 `on_unknown` 은 `review`(남기고 `checks` 에 `unknown`, 기본) 또는 `exclude`(뺌)이고, 범위는 늘 `exclude` 입니다. 그대로 있는 필드: `applied_price_min/max_manwon` · `year_min/max` · `mileage_max_km` · `exclude_codes`(변속기 등) · `hard_exclude` · `buyer_preferences` · `params.k` · `kmin` · `beam_b`.

### 2.3 범위 · 세대 규칙 (CRM 이 `generations` 를 만드는 방법)

- 차종 이름만 = 그 차종의 모든 세대(`generations` 없음). 차종 + 세대 코드("쏘렌토 MQ4", "그랜저IG", "IG 그랜저", "5시리즈 G30") = 그 세대의 모든 페이스리프트 · 연료. 코드 단독은 3자 이상 · 표에서 유일할 때만(MQ4 · GN7 · CN7 · DN8 · NX4 …); 두 글자 코드(IG · DM · AD · SL · CM · TM …)는 차종 옆에서만 읽고 혼자 쓰지 않음. 서수("4세대 쏘렌토")는 그 세대.
- 고유한 페이스리프트 이름("쏘나타 디 엣지")은 그 단계만, 모호한 이름("더 뉴 쏘렌토", "더 뉴 K5", "더 뉴 아반떼", "올 뉴 모닝", G70 …)은 문의 연식으로, 연식이 없거나 어느 기간에도 들지 않으면 후보 합집합 + `ambiguous: true`(CRM 승인자 표시 "세대 모호"). 하나를 몰래 고르지 않습니다.
- 신형 · 구형 · 최신형은 범위가 아니라 부드러운 선호(CRM 쪽 동점 정리).
- `stems` 는 수집기가 쓰는 세대 문자열 그대로입니다(예 MQ4 = `기아|쏘렌토|신형쏘렌토(MQ4)` · `신형쏘렌토 하이브리드(MQ4)` · `더 뉴쏘렌토(MQ4)` · `더 뉴쏘렌토 하이브리드(MQ4)`). 표는 CRM 이 갖습니다(`CRM:agent/src/parser/generation-table.ts`, `gen-table-0.1-draft` — 41개 차종 · 102개 세대, 공개 이름과 대략 연식만; 연식은 모호한 이름을 정할 때만 씀). AAA 가 노드에 공개 세대 코드(`gen_code`)를 실어 주면 CRM 은 코드로 맞추도록 바꿉니다(§5 항목 9).
- 모델 이름이기도 한 코드("7시리즈 G70" — G70 은 제네시스 G70 이름이기도 함)는 그 차종 바로 옆에서만 세대로 읽고, 그때 그 낱말은 모델(제네시스 G70)이 아닙니다. 코드 단독은 표의 제조사가 아닌 다른 제조사를 말했으면 읽지 않습니다("마쯔다 MX5" ≠ 싼타페 MX5 — 확인 안 된 이름으로 남음).
- 하위 차종의 세대는 함께 말한 상위 차종을 그 세대의 차종으로 좁힙니다("렉스턴 Q200" = 렉스턴 스포츠 · 칸, G4 렉스턴 아님; "X시리즈 G05" = X5).
- 표가 풀지 못하는 세대 낱말(표에 없는 서수 "1세대 카니발", 그 차종 코드 꼴인데 표에 없는 코드 "카니발 KA5")은 차종 전체로 넓히지 않고 CRM 이 `Inquiry.generations_unresolved` 로 남겨 영업 담당자에게 넘깁니다(MODEL_UNRESOLVED, X2 를 보내도 추천 없음).
- CRM 은 X3 에서 같은 규칙으로 다시 확인합니다(`group.node.key` 의 줄기, 없으면 `details.name.gen` 과 차종). 줄기가 요청 세대에 없으면 표로 그 세대 문자열의 세대를 찾습니다: 다른 단계 · 세대의 문자열이면 범위 밖, 세대만 알려 주는 문자열(코드 자체, 괄호 속 코드 "…(DL3)", 서수 "7시리즈(7세대)")이면 세대 전체 요청은 통과 · 단계 요청은 `unknown`. 표가 모르는 세대 문자열(표는 하루치 경매로 만들었음)은 세대 미상처럼 연식이 기간 ±1 안이면 `unknown`, 밖이면 범위 밖이고, 이렇게 연식만으로 정한 경우에는 AAA 의 `checks.generation = "pass"` 가 결정합니다(AAA 가 `gen_code` 로 세대를 알았음).

### 2.4 승차인원 · 인승 (차량 제원 | 하위군)

- 값 = 제원 인승 → 없으면 하위군 `seats` 값(`"9인승"` → 9) → 없으면 모름. X3 `details.seats` 와 `details.seats_source`(`spec` \| `subgroup`)로 돌려주세요.
- 인승으로 차급을 정하지 않습니다(11인승 이상도 승합으로 강제하지 않음 — CRM 기본값).
- 참고: 지금 하위군의 인승 값도 같은 `seatsOf` 에서 오므로(`AAA:collector/src/crm/disc.ts:71,91-93`), 대체 값은 AAA 가 제원 사전으로 인승을 채우거나 하위군이 인코더가 버린 이름 표기를 갖고 있을 때만 정보를 더합니다.

### 2.5 옵션 · 색상

- **옵션 (O 블록 키):** 스마트키 `OP_SMART_KEY`, 썬루프 `OP_SUNROOF` 또는 `OP_PANORAMA`, 파노라마 `OP_PANORAMA`, 내비 `OP_NAVI`. 필수 묶음은 묶음 안 코드 하나면 만족. 관측 옵션에 있음 → 통과, 옵션 목록이 있는데 없음 → 실패, 추정 옵션 · 목록 없음 → `unknown`. 선호 `o_block` 은 묶음마다 코드북 가격 영향 가중(§1.3).
- **색상 (C 블록 색상군):** `color4` = `CG_WHITE`(흰색·진주) · `CG_BLACK`(검정) · `CG_GRAYSILVER`(회색·은색) · `CG_CHROMATIC`(유채색·기타). 원 색상 이름은 색조를 위해 `details.color.raw` 로 함께 돌려주세요(§5 항목 6).

### 2.6 사고 키 → `filters.accident`

| 사용자 키 | `policy` | `n` · `op` |
| --- | --- | --- |
| 무사고 → 판정 값 전무 (판금·용접 · 교환 · 도장 없음) | `no_judgment` | — |
| 외판 n판 도장 이하 (도장 n판 이하) | `paint_max` | `n`, `op: "le"` |
| 외판 n판 도장 미만 | `paint_max` | `n`, `op: "lt"` (= n−1 이하, n ≥ 1 — "0판 미만"은 필터가 아님) |
| 도장 이력 없음 → 외판 0판 도장 | `paint_max` | `n: 0` |
| 차대·골격 사고 있음 (2랭크 교환, A · B · C 랭크 판금·용접 · 교환) | `frame_accident` | — |
| 차대·골격 사고 없음 (법정 무사고) | `frame_clean` | — |
| "무사고 도장 n판"(거래 관용구) | `paint_max` | `n`, `strict: true` |
| 차대·골격 사고 없음과 함께 말한 판수("골격 무사고 도장 2판", "골격 무사고 무도장") | `paint_max` | `n`, `frame_clean: true` (두 키 모두 통과해야 함) |
| (사고 무관) | `any` | — (`flood_free` 만 필터가 될 수 있음) |

1.1 에서 `frame_counts_paint` 를 없앴습니다(도장은 어디서도 골격 사고가 아님 — Q31). 예전 보낸 쪽이 넣어도 버립니다. 모든 키에 기본 하드 제외(침수 전손 · VIN 불량 · 등급 9)가 그대로 붙습니다. 원문 목록 밖의 문구("외판 n판", "외판 n판 도장", "도장 외판 n판" → `paint_max`, "완전무사고" → `no_judgment`, "단순교환 OK", "법정 무사고", "골격 무사고", "골격 판금 · 수리 · 용접 없는" → `frame_clean`; 판수와 함께 말한 "단순교환 OK"는 `paint_max` + `frame_clean: true`)는 CRM 이 키로 바꿔 보냅니다. **"외판 교환 n판"("교환 외판 n판")은 키가 아닙니다** — 외판 도장 판수는 교환을 세지 않으므로 CRM 은 X2 에 싣지 않고 승인자에게 확인 불가 요구로 넘깁니다("도장 2판 교환 1판"은 `paint_max 2` + 교환 1판 표시). 차 전체의 "교환 없는" · "판금 없는"도 키가 없어 승인자 표시만 됩니다. 골격 사고를 빼 달라는 문구("골격 사고 있는 차 제외", "프레임 손상 있는 차량은 안됩니다", "no frame-damaged cars")는 사고 있음이 아니라 `frame_clean` 입니다.

### 2.7 차량 제원 9종 입력 (`spec` 모드)

- `spec` 은 고객이 준 9종 원값입니다: 제조사 · 차량명 · 최초등록(`YYYY-MM`) · 연식 · 주행 · 색상군(`color4`)과 원 이름 · 연료(`FU_*`) · 배기량(cc) · 변속(`TR_*`) · 인승.
- T: lot 문장 꼴 `{연식}년식 {제조사} {차량명}. {차종}, {연료}, {변속기}, 배기량 {cc}cc, {인승}인승.` (`AAA:vectorbook/vectorbook_records.py:44-54` 의 순서)을 CRM 이 기본으로 질의 쪽(`query: `)에서 임베딩합니다(`t_side: "query"`). 문서 쪽(`"document"`)은 운영 임베더로 비교 측정한 뒤 정합니다(§6).
- N: `n_block.values` 에 원값(연식 · 개월 수 · 주행 · 배기량 · 인승) — AAA 가 코드북 변환(`AAA:vectorbook/VECTORBOOK_v6.md:286-304`)을 적용합니다. 연식은 `year_min/max` ± 허용, 주행은 `mileage_max_km` = km × (1 + 허용)으로도 보냅니다.
- C: 제원의 연료 묶음 · 변속 묶음 · 색상군을 부드러운 `c_block` 으로. 인승은 `filters.seats`.
- 점수: `search` 프로필(T 1.0 · C 0.6 · O 0.3 · N 0.5). 결과마다 9종 `details` 를 돌려주면 CRM 승인자 화면이 요청 제원과 나란히 보입니다.

### 2.8 차급 → C 코드 (요청 3, `scope.classes`)

| 차급 | C 규칙 |
| --- | --- |
| 경차 `light` | `body_type` = BT_LIGHT |
| SUV `suv` | `body_type` ∈ {BT_SUV_S, BT_SUV_M, BT_SUV_L} |
| 세단 `sedan` | `body_type` ∈ {BT_SUB, BT_COMPACT, BT_MID, BT_LARGE_S, BT_LARGE} (해치백 포함 — 크기 등급) |
| 화물 `truck` | `vehicle_kind` = VK_TRUCK 또는 `body_type` = BT_TRUCK 또는 `body_config` = BC_VAN |
| 승합 `van` | `vehicle_kind` = VK_VAN 또는 (`body_type` = BT_RV 이고 화물 아님) |
| 쿠페 `coupe` | `body_type` = BT_SPORT |

CRM 의 같은 표: `CRM:agent/src/v6/lots.ts` `CLASS_RULES`. 한 lot 이 두 차급일 수 있습니다(레이 밴 = 경차 · 화물). 차급과 함께 말한 그 밖의 C 값은 하드가 아니라 `c_block`(부드러운 C)입니다: 국산 → `manufacturer_tier` ∈ {MT_KOR_MASS, MT_KOR_PREM}, 수입 → {MT_EU_PREM, MT_EU_MASS, MT_JP, MT_US, MT_EV, MT_EXOTIC} (`AAA:vectorbook/used_car_vector_codebook_v6.json:694-731`; MT_EV 를 수입에 넣는 것은 CRM 기본값), 가솔린 → FU_GAS, 자동 → TR_AT, 색상 → color4, 소형 · 중형 · 대형 SUV → BT_SUV_S · M · L. CRM 도 이 C 값으로 lot 을 빼지 않습니다(연료 · 변속도 제약이 아님): 맞지 않는 결과는 승인자에게 "선호 C 불일치: …" 로 표시되고, 차급 모드의 순서는 s_C 수준마다 CRM 점수 → 차종·세대 노드 돌리기입니다(덜 비슷한 차가 더 비슷한 차보다 앞서지 않음). 결과마다 C 정규화 값 6칸과 `body_config`(화물 규칙이 읽음)를 `c_profile` 로 돌려주세요(§3.1) — 사용자의 모닝 예(§1.4)가 6칸의 값입니다.

### 2.9 아무거나 (요청 3)

- **고객 데이터 있음** = CRM 에 그 고객의 선호 벡터가 있거나 그룹 선호가 비어 있지 않음. CRM 은 `anything.basis: "preference"` 와 청크 1개(고객 선호 T)를 보냅니다. AAA 는 `model` 과 같이 처리합니다(범위가 없으면 필터만). CRM 은 결과에 선호 유사도와 **그룹 선호 가점**을 더합니다: 구매 lot ×2.5 · 반응 lot × 피드백 점수 × 학습률 · 문의가 말한 세대 · 차종 ×1.0 을 최근성으로 감쇠하고 최댓값 1 로 정규화한 차종·세대 노드(줄기) · 하위군(`줄기|disc_key`) · 클러스터(`id`) · 차종 가중치 중 lot 이 맞는 **가장 구체적인 단계**(클러스터 > 하위군 > 차종·세대 > 차종)의 값(그 단계 안에서는 가장 큰 값, AAA `groupScore` `AAA:collector/src/crm/engine.ts:102-122` 처럼) × 0.3 — 좋아한 차종이 거절한 차종·세대를 가리지 않습니다. 결과의 `group` 이 꼭 필요합니다. 같은 가점이 `class` 모드에도 붙습니다.
- **고객 데이터가 그룹 선호뿐**(선호 벡터가 아직 없거나 인코더 릴리스가 바뀌어 버려짐)이면 쓸 선호 T 가 없으므로 CRM 은 무작위 요청(아래)을 보내고 받은 후보를 그룹 선호로 정렬합니다. 승인자에게는 "고객 그룹 선호 기반(선호 벡터 없음)"으로 보이고 "고객 데이터 없음"으로는 보이지 않습니다.
- 차급 없이 C 값과 함께 쓴 아무거나("디젤 아무거나", "국산 아무거나")는 그 연료 · 국산/수입으로 후보를 좁힙니다: `exclude_codes.fuel_type` · `exclude_codes.manufacturer_tier` 에 나머지 코드를 실어 보내고(뽑기 전에 빼 주세요), CRM 도 X3 에서 연료(제약)와 티어(C 코드, 모르면 "미확인")를 다시 확인합니다.
- **고객 데이터 없음** = `anything { basis: "random", seed: <문의 id>, per_group: 1 }`, 청크 없음. AAA 는 A0 를 통과하고 제시 가능한 차만 남긴 뒤, 차종·세대 노드를 `seed` 로 섞어 노드마다 `per_group` 대씩 돌아가며 k 대까지 뽑습니다(균등이 아니라 노드별 층화 — CRM 기본값). 같은 `seed` 는 같은 결과여야 합니다(승인자 · 감사 재현). CRM 은 순서를 바꾸지 않습니다.

### 2.10 X2 예시 (만든 값)

```json
{
  "request_id": "req-0001", "mode": "model", "profile": "search",
  "chunks": [{ "chunk_id": "c1", "header": { "source": "inquiry", "date": "2026-10-11", "section": "body", "vin11": null, "lang": "ko", "lang_src": "ko", "translated": false },
               "tokens": 12, "t_block": { "dim": 256, "dtype": "float32", "encoding": "f32le-base64", "data": "…" } }],
  "c_block": { "fields": { "fuel_type": ["FU_DSL"] }, "unknown_credit": 0.5 },
  "blocks_present": ["T", "C"],
  "filters": {
    "year_min": 2020, "mileage_max_km": 57500, "applied_price_max_manwon": 3520,
    "scope": { "families": ["sorento"], "makers": ["kia"], "classes": [],
               "generations": [{ "family": "sorento", "stems": ["기아|쏘렌토|신형쏘렌토(MQ4)", "기아|쏘렌토|신형쏘렌토 하이브리드(MQ4)", "기아|쏘렌토|더 뉴쏘렌토(MQ4)", "기아|쏘렌토|더 뉴쏘렌토 하이브리드(MQ4)"],
                                 "codes": ["MQ4"], "years": [2020, null], "term": "쏘렌토 MQ4", "ambiguous": false }],
               "on_unknown": "exclude" },
    "seats": { "values": [7], "on_unknown": "review" },
    "accident": { "policy": "frame_clean", "on_unknown": "review" }
  },
  "params": { "k": 30, "kmin": 5, "beam_b": 20 },
  "return": { "path": true, "block_scores": true, "comparables": false, "process_trace": true }
}
```

`class` 경차 요청(만든 값)은 `"mode": "class", "chunks": [], "blocks_present": ["C"], "c_block": { "fields": { "transmission": ["TR_AT"] } }, "filters": { "scope": { "classes": ["light"], … } }` 처럼, 무작위 아무거나는 `"mode": "anything", "chunks": [], "blocks_present": [], "anything": { "basis": "random", "seed": "Q0042", "per_group": 1 }` 처럼 옵니다.

---

## 3. 응답 X3 — 4.2 키 + 그룹 정보만

### 3.1 결과 한 건

| 필드 | 내용 | 고객에게 |
| --- | --- | --- |
| `details` | **차량 제원 9종**: `maker` · `name {family, gen, trim}` · `first_registration`(YYYY-MM[-DD], 없으면 null) · `year` · `km` · `color {raw, group4}` · `fuel {code, label}` · `cc` · `transmission {code, label}` · `seats` + `seats_source`(`spec` \| `subgroup`). 모르는 값은 null(“없음”으로 쓰지 않음) | 보임 |
| `group` | **그룹 정보** §3.2 | 차종·세대 · 하위군 이름만 (클러스터는 `customer_label` 이 있을 때만) |
| `options` | 요청한 O 코드에 대해서만 `{coverage, present, imputed}` | 승인자만 |
| `accident` | 요청에 사고 키가 있을 때 판정 값 §4.5 | 승인자만 |
| `c_profile` | `class` 모드 · 차급 범위일 때 C 정규화 값 6칸(티어 · 종별 · 차종 · 연료 · 변속 · 색상군)과 `body_config`(화물 규칙 `BC_VAN`) — 코드북 코드만, 그 밖의 칸은 CRM 이 버림 | 차급 이름만 |
| `checks` | 요청 키별 `pass` \| `unknown` (`scope` · `generation` · `seats` · `options_required` · `color4` · `exclude_codes.color4` · `accident`). 실패는 돌려주지 않음 | 아니요 |
| `lot_key` | 출품 식별 `<source>\|<round>\|<venue>\|<lane>\|<entry>` — **4.2 목록 밖, 내부 전용**. 1.1: 내부 출품 참조(가격 · X5 경매일 · VIN 없는 lot 의 조인) — 차량 식별키는 `vis` | 아니요 |
| `vis` | **차량 식별키 VIS** (1.1, Q34) = VIN 10~17자리 8글자 — 대문자, I · O · Q 없음(`^[A-HJ-NPR-Z0-9]{8}$`). VIN 이 없으면 null. 차량번호를 넣지 마세요: 형식이 틀린 값(소문자 · 차량번호 · 전체 VIN)이 하나라도 있으면 CRM 은 응답 전체를 거부합니다 | 자사 재고(낙찰 · 매입)만 "재고번호"로. 경매 전 · 유찰 출품은 아니요 |
| `price` | `LotPrice`(낙찰가 · 희망가 · 예측가 …, `CRM:contracts/src/messages.ts`) — **4.2 목록 밖, 내부 전용** (CRM 제시 가격 규칙이 필요). 1.2: `listing_state` · `state_at` · `round_state` · `round_ends_at`(§8), `estimate_manwon` 은 출품 리스트의 예측 시세 | 아니요 (제시 가격만) |
| 탐색 메타 | `rank` · `score` · `block_cos`(R5 기준은 `block_cos.T`) · `blocks_used` · `path` · `ladder` · `t_centroid_cos` · `matched_chunks` — 차 정보가 아니라 일치 정보 | 아니요 |

**돌려주지 않는 것**(4.2 밖): 경매장 · 출품번호 · 경매일 칸(승인자는 `lot_key` 와 X5 로 봄), 시작가 · 낙찰가를 결과 본문에(가격은 `price` 에만), 사고 등급 숫자 · `legal` · 사이트 원 기호 · 평가점, `flags` · `anomalies`, 전체 VIN · 차량번호(VIS 는 `vis` 칸으로만), 성능점검 항목, 이력, S 슬롯, 부위 심각도, 이전 출품 요약, 가격 분포, 고객군, 마킹.

### 3.2 그룹 정보 `group`

```ts
group: {
  node: { key: "제조사|차종|세대|연료|변속",   // crm.vehicle_node.node_key; 세대 '' = 세대 미상
          label: "차종 › 세대 · 연료 변속" },  // nodeLabel
  sub: { key: "drive=4WD&seats=7인승&cc=2.2", // crm.vehicle_cluster.disc_key (노드 안에서 유일)
         label: "4WD · 7인승 · 2.2",           // 노드 안에서 값이 갈리는 구분자만, 없으면 '단일'
         values: { drive: "4WD", seats: "7인승", cc: "2.2" } } | null,   // '' = 미상
  clusters: [{ id: 17, name: "…(내부)", customer_label: null }],     // ACTIVE · verdict MATCH 만
  source: "aaa"
}
disc_config: { cats: {...}, ccStep: 0.1 }       // 응답마다 한 번 (= state.disc, AAA:collector/src/crm/state.ts:26)
```

- 채우는 곳: `crm.lot_cluster` → `vehicle_node`(키 · 이름) · `vehicle_cluster`(disc_key · label) · `cluster_group_lot` ⋈ `cluster_group`(활성 · MATCH). `auc.lot_id` → `lot_key` 조인은 AAA 쪽에서 합니다. 인코더 계정(`g9_enc`, auc 읽기 · norm 쓰기 — `AAA:CLAUDE.md` §3)에 crm 표 읽기 권한이 필요하거나, 탐색을 CRM 계정으로 돌립니다.
- 하위군 `label` 과 클러스터 `sub_label` 이 다르게 만들어집니다(`AAA:collector/src/crm/clusters_db.ts:77-84` 대 `AAA:collector/src/crm/cgroups.ts:131-138`). 계약에는 `vehicle_cluster.label` 하나만 실어 주세요.
- 클러스터 `name` 은 내부용입니다 — 자동 제안 이름에 고객군 이름과 낙찰가 구간이 들어갈 수 있습니다(`AAA:collector/src/crm/cgroups.ts:288,295`). 고객 문구에 보일 이름이 필요하면 소유자가 정한 `customer_label` 칸을 새로 두세요.
- `crm/state_<date>.json` 은 `lot_id` 로 키잉되고 가격 분포 · 이전 출품 · 고객군을 담으므로(`AAA:collector/src/crm/state.ts:5-29`) CRM 은 읽지 않습니다(`CRM:agent/src/trial/aaa-parse.ts:30`). 위 필드 밖의 상태 파일 내용은 X3 에 넣지 마세요.
- 같은 `group` 을 대시보드 lot 마다 `grp` 로도 실어 주세요(`AAA:encoder/g9_encoder/dashboard.py:56-62`). `group` 이 없으면 CRM 은 차종·세대 · 하위군을 스스로 다시 계산하고(`source: "crm-recompute"`) 클러스터는 비웁니다.

### 3.3 응답 수준 `diagnostics.process` (요청 `return.process_trace` 일 때)

`{ mode, chain: "V"|"G"|"mixed", stage1: [{layer, node, label, cos, n}], stage2: [{c_node, codes, s_c, n}], ladder, candidates }` — 4.1 의 각 단계를 승인자 · 시험 화면에 보이기 위한 것입니다.

CRM 이 읽는 다른 응답 칸 두 개(PRD v1.16 §3 R9, CRM 키트 0.6.1):

- `observed.embedder_fingerprint_match` — 질의 T 를 만든 임베더(X2 `embedder.fingerprint`)가 출품 T 의 임베더와 같은지. **CRM 은 이 값이 true 일 때만 T 유사도 기준(R5)을 겁니다**(Q70). 다른 임베더의 T(지금 CRM 의 시험용 해시 T, Q63)와의 코사인은 ≈ 0 이라 기준을 걸면 범위 안 출품이 모두 빠집니다. 늘 정직하게 채워 주세요.
- `diagnostics.excluded: { hard, filter }` — A0 에서 뺀 수(하드 제외 · 범위 · 세대 · 연식 · 가격 · 주행 · 코드 · 인승 · 옵션 · 색상 · 사고). CRM 화면 4.1 줄이 "1차로 읽은 출품 (candidates + hard + filter)대 → 하드 제외 · 범위·필터 제외 → 후보" 로 보입니다. 결과가 없을 때 `ladder` 는 `"all"` 기본값이므로 CRM 은 후보 0대면 사다리를 "—" 로 둡니다.

### 3.4 X3 결과 예시 (만든 값)

```json
{
  "rank": 1, "lot_key": "glovis|R1234|V01||0457", "vis": "MU000457", "score": 0.81,
  "block_cos": { "T": 0.84, "C": 1.0 }, "blocks_used": ["T", "C"], "ladder": "I",
  "path": { "w": "…", "d": "…", "i": "…", "c": "…", "o": "…" }, "matched_chunks": ["c1"],
  "details": { "maker": "기아", "name": { "family": "쏘렌토", "gen": "신형쏘렌토(MQ4)", "trim": "2.2 시그니처" },
               "first_registration": "2021-03", "year": 2021, "km": 52000,
               "color": { "raw": "스노우화이트펄", "group4": "CG_WHITE" }, "fuel": { "code": "FU_DSL", "label": "디젤" },
               "cc": 2151, "transmission": { "code": "TR_AT", "label": "자동(토크컨버터)" }, "seats": 7, "seats_source": "spec" },
  "group": { "node": { "key": "기아|쏘렌토|신형쏘렌토(MQ4)|디젤|A/T", "label": "쏘렌토 › 신형쏘렌토(MQ4) · 디젤 A/T" },
             "sub": { "key": "drive=4WD&seats=7인승&cc=2.2", "label": "4WD · 2.2", "values": { "drive": "4WD", "seats": "7인승", "cc": "2.2" } },
             "clusters": [], "source": "aaa" },
  "accident": { "evidence": "detail", "n_min": 2, "n_max": 2, "outer_min": 2, "outer_max": 2, "exch": true, "frame": false, "special": false,
                "repaint_all": false, "flood": false,
                "judged": [{ "pos": "P03.R.L", "part": "뒤도어(좌)", "rank": "1", "class": "PAINT" },
                           { "pos": "P02.R", "part": "프론트펜더(우)", "rank": "1", "class": "EXCH", "classes": ["EXCH", "PAINT"] }], "noted": [] },
  "checks": { "scope": "pass", "generation": "pass", "seats": "pass", "accident": "pass" },
  "price": { "status": "거래 가격 없음", "result": null, "won_by_us": null, "hammer_manwon": null, "hope_manwon": null,
             "transaction_manwon": null, "transaction_kind": null, "start_price_manwon": 2980, "estimate_manwon": 3080 }
}
```

---

## 4. 판정 정의 — 외판·골격 판정 키

### 4.1 세는 위치

코드북 `panel_parts` P01–P19 의 모든 위치(확장 · 옆 미상 `P02.?` 포함). 한 위치 = 1판. 범퍼 · 램프 · 유리 · 미러(`X_*`)와 화물 적재함은 세지 않습니다.

| 랭크 | 부위 |
| --- | --- |
| 1 (볼트 체결 외판) | P01 후드 · P02 프론트펜더 · P03 도어 · P04 트렁크리드 · P05 라디에이터서포트 |
| 2 (용접 외판) | P06 쿼터패널 · P07 루프 · P08 사이드실 |
| A | P09 프론트패널 · P10 크로스멤버 · P11 인사이드패널 · P17 트렁크플로어 · P18 리어패널 |
| B | P12 사이드멤버 · P13 휠하우스 · P14 필러 · P19 패키지트레이 |
| C | P15 대시패널 · P16 플로어패널 |

사이트 양식이 아예 적지 않는 위치(P05 는 세 사이트 모두, P10 은 KOLON · 글로비스)는 통과를 막지 않습니다(가정 A1 — 그렇지 않으면 어떤 차도 무사고를 통과할 수 없음).

**외판** (1.1, Q32 — 외판 도장 판수의 대상) = 랭크 1 중 P05 를 뺀 P01 후드 · P02 프론트펜더 · P03 도어 · P04 트렁크리드와 랭크 2 P06 쿼터패널 · P07 루프 · P08 사이드실, 옆을 나누면 13곳입니다. P05 라디에이터서포트는 도막 측정기가 재지 않고 세 사이트 모두 적지 않아 뺍니다(CRM 기본값, PRD Q42). 판정 판수 N(무사고)은 그대로 P01–P19 전체를 셉니다.

### 4.2 판정 분류 (사용자의 세 낱말)

| 분류 | 수리 유형 (코드북 15종) | KOLON `kolon_v1` | K Car `kcar_v1` | 글로비스 `glovis_v1` |
| --- | --- | --- | --- | --- |
| **교환** EXCH | REPLACED · WELD_CUT · (현재) NEED_REPLACE | XX · X(교환 필요) | X | xx · X(교환 필요) |
| **판금·용접** SHEET | SHEET_WELD · (현재) NEED_REPAIR · DAMAGE | W · R(수리 필요) | W | w · f |
| **도장** PAINT | PAINT | P | — (도장 기호 없음) | pp |
| 세지 않음 (승인자에게만 표시) | REFIT · NEED_ADJUST · NEED_PAINT · CORROSION · SCRATCH · DENT · GLASS_* | M | A · C · * | m · P(도장 필요) · A · C |

같은 글자라도 사이트마다 뜻이 다르므로(A = K Car 조정 / 글로비스 상처, X = K Car 교환 / KOLON · 글로비스 교환 필요, P = KOLON 도장 / 글로비스 도장 필요) **원 글자가 아니라 수리 유형(`pos`)으로** 판정합니다. 한 위치에 여러 유형이 있으면(교환 + 도장) 분류를 모두 봅니다 — 골격 사고와 외판 도장 판수는 위치마다 **분류 집합**을 읽습니다(1.1).

### 4.3 lot 마다 계산하는 값

- `N ∈ [n_min, n_max]` = 판정 판수(P01–P19 에서 어떤 분류든 판정이 있는 위치 수). 무사고가 읽습니다. 전체 재도장(KOLON 색상변경 · 글로비스 원색/이색 전체 · 전체도색)은 `n_min = max(n_min, 13)`. 모든 위치 · 분류가 다 기록됐을 때만 `n_max = n_min`, 아니면 null.
- **외판 도장 판수** `[outer_min, outer_max]` (1.1, Q32) = 외판 13곳(§4.1) 중 도장 또는 판금·용접이 있는 위치 수. 교환만 있는 위치는 세지 않고, 교환과 도장 · 판금이 함께 있으면 1판. `paint_max` 가 읽습니다. 완전 기록이고 도장을 적는 양식(KOLON · 글로비스)이면 `outer_max = outer_min`, 아니면 null(K Car 상세는 판금은 적지만 도장은 적지 않음). 전체 재도장은 `outer_min = max(outer_min, 13)`.
- `exch` = 어디든 교환 판정.
- **`frame`** (1.1, Q31) = 골격 사고(자동차관리법 기준): **2랭크 위치의 교환**, 또는 **A · B · C 랭크 위치의 판금·용접 · 교환**. 2랭크의 도장 · 판금과 어느 위치의 도장도 골격 사고가 아닙니다. 위치마다 분류 집합을 봅니다.
- `special` = 침수 · 화재 · 전손 이력 있음(등급 9).
- 모두 참 · 거짓 · 모름(null) 3상태입니다.

0.1 의 `frame_es`(2 · A · B · C 랭크의 교환 · 판금) · `frame_paint`(그 랭크의 도장) · CRM 설정 `accident_frame_counts_paint` 는 1.1 에서 없앴습니다. AAA `legal_accident`(`AAA:vectorbook/vectorbook_v6_ref.py:400-401`)는 과거 이력 유형으로 같은 정의이고, 등급 사다리도 5 = 2랭크 교환 · 6~8 = A · B · C 랭크 · 2랭크 판금 = 4 라서 등급 ≥ 5 가 같은 경계입니다. CRM 은 현재 상태 유형(교환 필요 · 수리 필요 · 손상)도 그 분류로 셉니다(PRD Q38).

### 4.4 술어

`m` = n (`op: lt` 이면 n−1).

| 키 | PASS | FAIL | UNKNOWN |
| --- | --- | --- | --- |
| `no_judgment` 무사고 | `n_max = 0` · special 아님 | `n_min ≥ 1` · exch · frame · special 중 하나 | 그 밖 |
| `paint_max` n 외판 n판 도장 (`op: le` / `lt`) | `outer_max ≤ m` · special 아님 | `outer_min > m` · special | 그 밖 ("0판 미만"은 필터 아님) |
| `paint_max` n `strict` ("무사고 도장 n판") | 위 PASS 이고 `exch = false` · `frame = false` | 위 FAIL 또는 exch · frame 참 | 그 밖 |
| `paint_max` n `frame_clean` ("골격 무사고 도장 n판") | 위 PASS 이고 `frame_clean` PASS | 위 FAIL 또는 `frame_clean` FAIL | 그 밖 |
| `paint_max` 0 도장 이력 없음 (외판 0판 도장) | `outer_max = 0` · special 아님 | `outer_min ≥ 1` · special | 그 밖 |
| `frame_accident` 차대·골격 사고 있음 | frame = 참 | frame = 거짓 | frame = 모름 |
| `frame_clean` 차대·골격 사고 없음 | frame = 거짓 · special 아님 | frame = 참 · special | frame = 모름 |

- `paint_max` 는 1.1 에서 판정 판수 N 이 아니라 **외판 도장 판수**를 셉니다(Q32). 도장 이력 없음은 더 이상 무사고가 아닙니다 — 교환만 있는 차, 골격 위치만 도장한 차는 통과하고 무사고는 실패합니다.
- 등급 9(침수 · 화재 · 전손)는 무사고 · 외판 도장 · 사고 없음을 모두 실패시키고, `TL_FLOOD_TOTAL` 은 모든 탐색의 하드 제외로 남습니다.
- `flood_free` 는 "침수 이력 없음" 선호를 그대로 더합니다.

| 예 (만든 KOLON 상세) | 무사고 | 외판 2판 도장 이하 | 도장 이력 없음 | 골격 사고 있음 |
| --- | --- | --- | --- | --- |
| 앞도어 교환만 | FAIL | PASS | PASS | FAIL |
| 앞도어 교환 + 도장 | FAIL | PASS | FAIL | FAIL |
| 쿼터패널 도장 · 판금 | FAIL | PASS | FAIL | FAIL |
| 쿼터패널 교환 | FAIL | PASS | PASS | PASS |
| 사이드멤버 판금 | FAIL | PASS | PASS | PASS |
| A필러 도장 | FAIL | PASS | PASS | FAIL |

### 4.5 증거별 값

| 증거 | exch | frame | n_min | n_max | outer_min | outer_max |
| --- | --- | --- | --- | --- | --- | --- |
| KOLON 상세 · 글로비스 도면 판독, 완전 | 정확 | 정확 | 판정 위치 수 | = n_min | 외판 도장 · 판금 위치 수 | = outer_min |
| … 모르는 기호가 있음 (`unknown_symbol`) | 본 것만 참, 아니면 null | 같음 | 판정 위치 수 | null | 본 위치 수 | null |
| K Car 상세 (도장 기호 없음) | 정확 | 정확 (교환 · 판금을 적음) | X · W 위치 수 | null | 외판 W 위치 수 | null |
| 글로비스 의견 문장만 · K Car 목록 교환 부위 (부분) | 적힌 것만 참, 아니면 null | 같음 | 적힌 위치 수 | null | 적힌 외판 도장 · 판금 수 | null |
| 깨끗한 상세 (KOLON 외판골격 요약 = 이상 없음 · K Car 표시 없는 도면) | 거짓 | 거짓 | 0 | KOLON · 글로비스 0, K Car null | 0 | KOLON · 글로비스 0, K Car null |
| KOLON 목록 무사고 (거친 등급 0) | 거짓 | 거짓 (교환도 골격 판금도 없음) | 0 | null | 0 | null |
| 목록 단순교환 (거친 등급 3 — 코드북 `REPLACE`) | 참 | null | 1 | null | 0 | null |
| 목록 외판 교환 또는 판금 (거친 등급 2 — K Car `EXCHANGE_OR_PANEL`) | null (판금만일 수 있음) | null | 1 | null | 0 | null |
| 목록 골격 (거친 등급 5 — KOLON 골격판금, 코드북 `STRUCTURAL`) | null | 참 (사이트의 골격 표시 = 골격 사고로 가정, PRD Q39) | 1 | null | 0 | null |
| K Car 목록 NONE_LISTED | 거짓 | null (목록에 판금 없음) | 0 | null | 0 | null |
| 글로비스 배지 무사고 / 단순교환 / 사고 | null / 참 / null | null / null / 참 | 0 / 1 / 1 | null | 0 | null |
| 기록 없음 | null | null | 0 | null | 0 | null |

상세 기록이 목록 표시 · 배지보다 우선하고, 서로 다르면 검토 표시(`accident_declared_mismatch`, `AAA:vectorbook/vectorbook_v6_ref.py:927-929`)를 답니다. 글로비스 배지 "사고"는 완전한 상세 기록의 frame 이 거짓이면 불일치입니다(예: 쿼터패널 판금만). **주의:** 2026-10-01 KOLON 회차 대시보드는 KOLON 단순교환을 거친 등급 3 이 아니라 2 로 줍니다(216대). KOLON 표시는 무사고 · 단순교환 · 골격판금 셋뿐이라 CRM 은 KOLON 의 등급 2 를 단순교환(교환 참)으로 읽습니다. 코드북 `coarse_accident.REPLACE` 는 등급 3 이므로 대응을 맞춰 주세요(§5 항목 10).

### 4.6 X3 `accident` 와 반환 값

`{ evidence: "detail"|"partial"|"coarse"|"none", n_min, n_max, outer_min, outer_max, exch, frame, special, repaint_all, flood, judged: [{pos, part, rank, class, classes?}], noted: [{pos, part, type}], conflict? }` — `class` 는 그 위치의 가장 센 분류, `classes` 는 그 위치에서 본 분류 전부(센 순서, 하나뿐이면 생략 — 생략하면 `class` 하나로 읽음). 교환과 도장이 함께 있는 위치는 `classes` 가 있어야 외판 도장 판수에 들어갑니다. `noted.type` 은 코드북 수리 유형(`status_dictionary.repair_types`)만입니다. 0.1 모양(`frame_es` · `frame_paint`, `outer_*` 없음)은 CRM 이 거부합니다.

CRM 이 보이는 반환 값(승인자만):

| 키 | 반환 값 |
| --- | --- |
| 무사고 | "판정 값 없음" / "판정 N판: 앞도어(좌) 교환, …"(n_max 가 null 이면 "N판 이상") |
| 외판 n판 도장 | "외판 N판 도장: 앞도어(좌) 도장, 루프 판금·용접"(outer_max 가 null 이면 "외판 N판 도장 이상") — 센 위치는 외판 도장 · 판금 위치만 |
| 도장 이력 없음 | "외판 0판 도장" |
| 골격 사고 있음 · 없음 | "골격 사고 쿼터패널(좌) 교환" · "골격 사고 있음 (부위 미상)" · "골격 사고 미확인" · "골격 사고 아님 — 앞도어(좌) 교환·도장" · "판정 없음" |

목록 표시면 " (목록 표기 기준)", 기록이 없으면 " (기록 없음)", 불일치면 " · 판정 불일치"가 붙습니다. 등급 숫자 · `legal` · 원 기호 · 평가점은 돌려주지 않습니다.

---

## 5. AAA 쪽 변경 (우선순위)

1. **X2 소비자 + `mode`.** 문자열 CLI(`AAA:encoder/g9_encoder/search.py:91-101`) 옆에 `search_request(req)` — A0 필터(범위 · 세대 · 연식 · 적용 가격 · 주행 · 제외 코드 · 인승 · 옵션 · 색상 · 사고), 모름은 `unknown`.
2. **1차 하향 빔** W > D > I + `node_stat.gen_hist`(노드 구성원의 차종·세대 줄기 분포)로 범위 가지치기, I 빔 ≥ 20 (§1.2).
3. **G 사슬**(제조사 > 차종 > 세대)을 VIN 없는 차에 — 탐색 때 색인 (또는 코드북 규칙, 사용자 결정).
4. **2차** C 노드 유사도 → O → 프로필 가중합(`vb.weights(profile)` 사용, `search.py:50`).
5. **그룹 정보** §3.2: `lot_key` → `auc.lot_id` → `crm.lot_cluster` / `vehicle_node` / `vehicle_cluster` / `cluster_group_lot`. 인코더 계정의 crm 표 읽기 권한(또는 CRM 계정으로 탐색). 대시보드 `grp` · `disc_config`.
6. **반환을 4.2 키로 줄임** §3.1 — 차량 제원 9종을 위해:
   - `lot_norm` 에 **최초등록일**(canon 에 이미 있음 — `AAA:vectorbook/canon_archive.js:39`)과 **원 색상 이름** · 변속기 이름 · 연료 이름을 내보냄.
   - **목록 색상 · 배기량을 아카이브로**: `AAA:collector/src/archive.ts:22-28` 이 `color_group` · `normalized.displacement_cc` 를 고르지 않고, canon 은 상세 칸만 읽으며(`canon_archive.js:51`) K Car 상세 색상 키는 `연료/색상`이라(`AAA:collector/src/report_daily.ts:189,216`) K Car 색상이 `color4` 에 닿지 않음.
   - **색상 정규식**: `펄` 이 `블랙` 보다 먼저라 블랙펄 · 오로라블랙펄이 흰색이 됨(`AAA:collector/src/vehicle/codebook.ts:117`).
   - **옵션**: `lot_norm.o` 가 관측 · 추정 옵션을 섞음(`AAA:encoder/g9_encoder/engine.py:73`) — `o_final {present, absent, imputed}`(`AAA:vectorbook/vectorbook_v6_ref.py:806`)를 내보냄.
   - **VIS** (1.1, Q34): VIN 이 있는 lot 은 `vis` = VIN 10~17자리(대문자 8글자), 없으면 null — 차량번호 · 전체 VIN 을 넣지 않음. X3 결과마다 싣고, 같은 값을 대시보드 lot 에도 실어 주세요. CRM 의 X5 조회(`LotLookupItem`)에는 아직 `vis` 가 없습니다.
7. **판정 계산을 `pos` 로 (§4)**, `accident` 를 §4.6 형태로(1.1: `frame` · `outer_min` · `outer_max` · `judged[].classes`):
   - **깨끗한 상세 기록이 사라짐**: KOLON 은 표시가 없으면 `외판골격 요약 = '이상 없음'` 만 쓰고(`AAA:collector/src/sites/kolon/normalize.ts:183-195`), canon 은 `외판골격:` 키가 없으면 `panels: null`(`canon_archive.js:59`), `to_record` 는 빈 `panels` 를 버림(`AAA:vectorbook/vectorbook_records.py:91-94`). → 상세에 외판·골격 절이 있었으면 `panels: {}` 를 내보내고 `{}` 를 지키고, 글로비스는 기호 0개 판독도 완전으로 표시. `pos_state`(detail · partial · coarse · none)와 출처(ocr · opinion · kcar_dom · kolon_api · list)를 내보냄. 지금은 이 때문에 **KOLON · K Car 차는 상세가 완벽해도 무사고를 통과할 수 없습니다.**
   - **글로비스 의견 문장만 있는 기록**은 완전 기록이 아니라 부분입니다(도장을 빠뜨림, `vectorbook_v6_ref.py:891,896`; `VECTORBOOK_v6.md:440`).
   - **K Car 목록 교환 부위**(`JINDAN_EX_LIST`)를 위치로 파싱(지금은 코드 EXCHANGE_OR_PANEL 만, `AAA:collector/src/sites/kcar/normalize.ts:111,119`) — 목록 단계에서 교환 · 골격을 정확히.
   - **K Car 외관판수**: 수집하고(`AAA:collector/src/sites/detail_kv.ts:135`) canon 에도 있지만(`canon_archive.js:61`) `lot_norm` 에 없음. 뜻이 확인되지 않아(시험 자료에서 표시 위치 수와 맞지 않음) 도장 판수로 쓰지 않음. 정의를 확인해 외판 도장 판수(§4.3 — 외판의 도장 · 판금 위치 수)와 같은 셈이면 `outer_max` 를 닫는 데 쓰고, 0 이면 `n_max` 도 닫음.
8. **클러스터 조건 `frameFacts` 를 사용자 정의 · 결정에 맞춤** (`AAA:collector/src/crm/facts.ts:55-82`, `rules.ts:48-50`):

   | 지금 | 바꿀 것 (1.1) |
   | --- | --- |
   | `FRAME_HIT = XX\|X\|W` (`facts.ts:69`) — 도장(KOLON P · 글로비스 pp)과 KOLON R(수리 필요)을 세지 않고, KOLON X(교환 필요)를 교환으로 셈 | `lot_norm.pos` 의 수리 유형을 §4.2 분류로, 위치마다 분류 집합으로 셈 |
   | `paint` = 골격 아닌 부위의 XX · X · W 수(이름은 "외판 수리 부위 수", 도장 수 아님, `facts.ts:78`) | **외판 도장 판수**(Q32) = 외판 13곳(§4.1)의 도장 · 판금·용접 위치 수 — 교환만은 세지 않음, 조건 이름 "외판 n판 도장". 판정 판수 N · `exch` · `frame` 은 §4.3 대로 |
   | `frame = '유'` 는 A · B · C 만, 2랭크는 외판으로 셈(`facts.ts:78`) | **법정 골격 사고**(Q31) = 2랭크 교환 또는 A · B · C 랭크의 판금·용접 · 교환 — 2랭크 판금 · 도장은 골격 사고가 아니고 외판 도장 판수에 셈. `legal_accident`(`vectorbook_v6_ref.py:400-401`)와 같은 정의 |
   | 골격 사실은 `외판골격:` 상세 키에서만(`AAA:collector/src/vehicle/features.ts:24`) — 글로비스(도면 판독은 인코더 안)는 골격 사실이 없음 | 세 사이트 모두 `lot_norm.pos` 에서 |
   | 랭크 정규식(`facts.ts:62-68`)이 사이트 부위 이름을 잘못 읽음: K Car `플러어패널` · `뒷 사이드맴버` · KOLON `시트백패널` 을 외판으로, K Car `뒷대쉬패널` 을 C 로, KOLON `리어팬더` · `스탭`(2랭크)과 K Car `앞팬더` · `앞문` · `뒷문` · `본네트`(1랭크)는 랭크 없음 | 정규식 대신 코드북 부위 표(이름 → 위치 → 랭크: kcar_parts · glovis_parts · KOLON `외판골격:<부위>`) |

   `accidentOf`(`AAA:collector/src/vehicle/codebook.ts:126-145`)도 같은 문제가 있습니다 — K Car `루프패널`(2랭크)을 골격으로 읽고 `프론트 패널` · `앞대쉬패널` · `플러어패널` · `뒷대쉬패널` · `뒷 사이드맴버` · `트렁크 플로어 패널` 을 놓칩니다(`codebook.ts:128`). 같은 부위 표로 고쳐 주세요.
9. **세대 코드**: 노드에 공개 세대 코드 `gen_code`(예 MQ4 · IG · GN7)를 실음 — 수집기 모델 사전과 함께 관리. CRM 은 지금 공개 이름 표(41개 차종 · 102개 세대)로 세대 문자열을 맞추고 있으며 `gen_code` 가 오면 코드로 바꿉니다.
10. **코드북 문구**: 구매 선호 "무사고·무교환: 등급 ≤ 2"(`AAA:vectorbook/used_car_vector_codebook_v6.json:12243`)는 사용자 무사고(판정 값 전무)보다 느슨합니다 — "무사고(판정 값 전무)"를 새로 두거나 다시 정의. CRM 은 이 이름을 무사고와 strict `paint_max`("무사고 도장 n판")에만 붙이고, 1.1 의 도장 이력 없음(외판 0판 도장 — 교환만 있는 차 통과)에는 붙이지 않습니다. "법정 무사고(단순수리 포함)"는 `frame_clean`(Q31 법정 정의)과 그 결합에 붙습니다. 외판 도장 판수(Q32)에 맞는 구매 선호 이름("외판 n판 도장 이하")이 필요하면 새로 두세요. 목록 표시 `REPLACE`(단순교환)는 등급 3 인데 2026-10-01 KOLON 회차 대시보드의 단순교환이 등급 2 로 옵니다 — 등급 3 으로 맞춰 주세요(CRM 은 KOLON 의 등급 2 를 단순교환으로 읽어 두었습니다). 목록 표시 `NONE_LISTED` 의 `zero_from 3`(`used_car_vector_codebook_v6.json:6538-6545`)은 K Car 목록이 판금을 보이지 않으므로(`AAA:docs/PANEL_FRAME_STANDARDS.md:96`) 골격 판금이 없다고 말할 수 없습니다 — 등급 1~8 을 모름으로. `EXCHANGE_OR_PANEL` 의 `zero_from 5` 도 같은 문제.

---

## 6. 확인이 필요한 것

| # | PRD | 질문 | CRM 기본값 |
| --- | --- | --- | --- |
| 1 | Q31 | 2랭크 위치의 도장도 "차대·골격 사고 있음"인가 | **결정(1.1)** — 아님. 골격 사고 = 2랭크 교환, A · B · C 판금·용접 · 교환(자동차관리법 기준). 설정 없앰 |
| 2 | Q32 | "도장 n판"은 판정 판수 N(교환 · 판금 포함)인가 | **결정(1.1)** — 아님. 외판 부위 한정 도장 · 판금 위치 수, 표기 "외판 n판 도장". "무사고 도장 n판"만 교환 · 골격 사고를 실패시킴 |
| 3 | Q38 | 교환 필요 · 수리 필요(현재 상태)를 교환 · 판금·용접으로 셈 | 예 (AAA 등급 사다리와 같음) |
| 4 | Q38 | 양식이 적지 않는 위치(P05 등)가 무사고 통과를 막지 않음 (A1) | 예 |
| 5 | — | KOLON 목록 "무사고"가 쿼터패널 판금을 배제하는가 — 상세가 있는 KOLON 차로 `accidentTag` × `외판골격` 교차 집계 요청 | 배제한다고 봄 (코드북 거친 경계) |
| 6 | Q36 | VIN 없는 차의 G 사슬: 탐색 때 색인인가, 코드북 노드인가 | 탐색 때 색인 |
| 7 | Q34 | X3 의 4.2 밖 추가: `lot_key` · 내부 `price` · 탐색 메타 | **결정(1.1)** — 차량 식별키 = VIS(`vis`, VIN 10~17자리), 외부 식별자 · 재고번호로 씀. 내부 가격 · `lot_key` · 탐색 메타는 내부 전용으로 둠 |
| 8 | Q35 | 클러스터를 고객 문구에 보이려면 소유자가 정한 `customer_label` 이 필요 | 지금은 승인자만 |
| 9 | Q33 | `spec` 모드 T: 질의 쪽인가 문서 쪽인가 | 질의 쪽, 문서 쪽은 측정 뒤 |
| 10 | Q30 | 세대 표를 CRM 이 가질까, AAA 가 `gen_code` 로 가질까 | 지금은 CRM 표, `gen_code` 가 오면 코드로 |
| 11 | Q39 | KOLON 목록 "골격판금" · 글로비스 배지 "사고" = 법정 골격 사고인가 — 상세가 있는 KOLON 차로 목록 표시 × `외판골격`(2랭크 판금만인 차가 있는지) 교차 집계 요청 | 골격 사고로 가정 |
| 12 | Q40 | VIS 를 고객 문구에 보이는 범위 | 자사 재고(낙찰 · 매입)의 재고번호만, 경매 전 · 유찰 출품은 보이지 않음 |
| 13 | Q41 | "외판 교환 n판" | 키 아님 — CRM 승인자 표시만 |
| 14 | Q42 | P05 라디에이터서포트를 외판 도장 판수에서 뺌 | 뺌 (외판 13곳) |

---

## 7. AAA 수용 시험 (제안)

1. **계약**: CRM 내보낸 JSON 스키마로 X2 · X3 를 검증 — X3 결과에 `details` 9칸 · `group` · `checks` · `price` · `vis`(대문자 8자 또는 null) 가 있고, 경매장 · 출품번호 · 경매일 · 사고 등급 숫자 · `flags` · 차량번호가 없음. `accident` 는 1.1 모양(`frame` · `outer_min` · `outer_max`, `frame_es` · `frame_paint` 없음).
2. **범위 · 세대**: "쏘렌토 MQ4" 요청에 MQ4 세대 문자열 밖의 lot 이 없음, 세대 미상 lot 은 연식 범위 ±1 안이면 `checks.generation = unknown`.
3. **1차 · 2차**: VIN 없는 날에 `diagnostics.process.chain = "G"`, I 빔 ≥ 20(또는 전부), `ladder` 가 늘 `all` 은 아님. 범위 안 상위 k 는 전체 탐색(같은 가중합)의 상위 k 와 같음.
4. **모드**: `class` 경차 요청은 결과마다 `c_profile.body_type = ["BT_LIGHT"]`, 첫 바퀴 노드당 2대 이하; `anything` 무작위는 같은 seed 에 같은 결과, 노드당 1대부터; `spec` 은 결과마다 9칸.
5. **판정**: §4.4 × §4.5 의 모든 칸을 만든 `pos` 기록으로 — 깨끗한 KOLON 상세 = 무사고 · 외판 0판 도장 PASS, K Car 상세 표시 없음 = 무사고 · 외판 도장 UNKNOWN · 골격 사고 없음 PASS(K Car 은 교환 · 판금을 적음), 쿼터패널 도장 · 판금 = 골격 사고 아님 · 외판 1판, 쿼터패널 교환 = 골격 사고 · 외판 0판, 앞도어 교환 + 도장 = 외판 1판(`classes`), 사이드멤버 판금 = 골격 사고, P05 판금 = 외판 0판, 글로비스 의견 문장만 = 부분.
6. **그룹 정보**: 같은 `lot_key` 의 `group.node.key` 가 `crm.vehicle_node.node_key` 와 같고, 클러스터는 ACTIVE · MATCH 만.
7. **VIS**: VIN 이 있는 lot 의 `vis` = 그 VIN 의 10~17자리, VIN 이 없는 lot 은 null, 차량번호 · 소문자 · 전체 VIN 이 든 결과 0건(2026-10-01 KOLON 회차처럼 VIN 0대인 날은 모두 null).
8. **출품 상태 · 회차 (1.2)**: §8.7.


## 8. 출품 상태 · 회차 개시 · 종료 (1.2)

사용자 결정(2026-10-12, 원문은 PRD §3 D19) — **Q67** "권장 사항 수용: 유찰분 한정 희망가 > 후보군 입력": 출품은 회차가 시작(경매 개시)되기 전까지만 경매 전(예측 낙찰가)으로 제시하고, 시작 뒤에는 유찰된 차만 희망가로 다시 후보에 넣는다. **Q68** "경매일.경매 종료 시각(통상 ~18:00 이전)": 유찰 차는 그 경매일의 경매 종료까지만 제시한다. **Q69** "3사 동일 원칙 적용, 고객 제안 불가 사유 없음 · CRM 담당자 승인 책임 하에 외부 반출 허용": KOLON 도 같은 규칙(약관 제14조 검토는 나중에). 검토 요청 "AAA 경매 개시 | 경매 종료 상태 인식 > 상태 인식 정보 > CRM 전송"의 답이 이 절입니다.

### 8.1 출품 상태 `price.listing_state` (X3 결과 · X5 항목)

검색할 때 수집기 DB(`auc.auction_result` 최신 판 · `auc.lot_current.status` · `auc.auction_event`)에서 읽습니다. `state_at` = 수집기가 그 상태를 마지막으로 본 때.

| 값 | 뜻 | CRM |
| --- | --- | --- |
| `upcoming` | 목록 공개, 회차 시작 전, 결과 없음 | 예측 낙찰가 × 가산 (회차가 `scheduled` 일 때만) |
| `in_auction` | 회차가 시작됐고 결과 전(사이트의 '진행' 표시가 없어도 회차가 열렸으면) | **예측 낙찰가 × 가산으로 제시**(1.3 · Q168 — 1.2 까지는 제시 안 함 `IN_AUCTION`). 회차가 마감되면 결과 미확인 `RESULT_UNKNOWN` |
| `passed` | 유찰(오토벨 '상담 접수' 포함) | 희망가 × 가산 — 회차가 `closed` 가 되면 `PASSED_CLOSED` |
| `sold` · `sold_negotiated` | 낙찰 · 상담체결(후상담 낙찰) | 제시 안 함(자사 낙찰이면 재고) |
| `cancelled` · `withdrawn` | 취소(목록에서 사라짐 포함) · 출품취소 | 제시 안 함 |
| `unknown` | 경매일이 지났는데 결과 없음 · 결과 UNKNOWN · 수집기 lot 과 이어지지 않는 키 | 제시 안 함 |

### 8.2 회차 상태 `price.round_state` · `round_ends_at` — 경매 개시 · 종료 인식

회차 = `<source>|<round>`(lot key 앞 두 칸, `auction_event.external_event_id`). 값: `scheduled`(개시 전) · `open`(개시 ~ 종료) · `closed`(종료 — 그날 판매 끝, 후상담 포함). `round_ends_at` = 경매 종료(공지 또는 인식). 아래 신호 중 **먼저 온 것**으로 바꿉니다.

| 사이트 | 개시 신호 | 종료 신호 | 공지 시각 |
| --- | --- | --- | --- |
| K Car | 결과 목록 행의 `AUC_STAT_NM` 진행 · 경매중, 또는 그 회차의 첫 결과(`AAA:collector/src/sites/kcar/normalize.ts:66-77`) | 행의 `AUC_STAT_NM` 종료 · 마감은 **입찰 종료**(후상담은 그 뒤에도 — 상담 낙찰) → 공지 종료 시각 | `AUC_STRT_END_DATETIME` "시작 ~ 종료"(`normalize.ts:39-43`) → `auction_event.starts_at` · `ends_at` |
| 오토벨 | 카드 '경매 중 · 진행' 또는 첫 결과(`glovis/normalize.ts:36-44`) | 회차 종료 표시 없음 — 모든 출품에 결과가 생기면 입찰 종료, 후상담('상담 접수' → '상담 체결')은 그 뒤에도 → 공지 종료가 없으면 기본 18:00 | 목록 화면의 회차 시작(`glovis/list.ts:37`), 종료 없음. 수집 일정 기본값 18:30 은 수집 창이지 경매 종료가 아님 — `ends_at` 으로 보내지 않음 |
| KOLON | 공개 `auc/status` 회차 상태 이름(`aucNoStatusNm`) 진행, 출품 '진행' | `auc/status` 후상담 마감 `aftDeadLineDate`(= 경매 종료) 또는 상태 이름 종료(`kolon/api.ts:62-72`) | `aucStartPlanDate` → starts_at, `aftDeadLineDate` → ends_at |

- 개시: 관측 신호, 아니면 공지 시작 시각(없으면 사이트 기본 시작)이 지나면 `open`. 수집 작업이 돌지 않아도(세션 없음 등) 시각으로 엽니다.
- 종료: 관측 신호(KOLON), 아니면 공지 종료 시각, 아니면 그 경매일 **18:00 KST**(Q68 "통상 ~18:00 이전")가 지나면 `closed`.
- 실시간 작업 중 X3 · X5 의 상태는 수집기 DB 를 **60초 안에** 따릅니다(작업이 끝난 뒤의 원장 갱신을 기다리지 않음).

### 8.3 X2 출품 창 `filters.listing`

```json
"listing": { "states": ["upcoming", "in_auction", "passed"], "horizon_days": null, "passed_until": "round_close", "dedupe_vis": true }
```

순위 **전에** SQL 에서 거릅니다(창 · 기본 하드 제외 · 범위를 먼저 — 그 안에서 W > D > I 빔과 T 순위, §1.2 "범위 안"). `upcoming` 은 회차가 `scheduled` 이고, `horizon_days` 가 수이면 경매일 ≤ 오늘 + `horizon_days`(KST) · **null 이면 날 제한 없음**(1.3), `passed` 는 회차가 `closed` 가 되기 전까지, `in_auction` 은 `states` 에 있을 때만 — CRM 키트 0.12.8 부터 보냄, **0.12.9 부터 진행 중 출품도 제시**(Q168 — 경매 전과 같은 예측 낙찰가 × 가산). `horizon_days`: CRM 키트 0.12.9 부터 **null**(Q169 "요청 시점 현재 확인 가능한 모든 출품 차량" — 설정 `listing_horizon_days` 는 없어짐), 0.12.8 은 30, 0.6.0 ~ 0.12.7 은 7. 지금 AAA 는 목록을 오늘 + 7일까지만 보관하므로 그 밖은 비어 있음(더 멀리는 AAA 작업 — `docs/AAA_LISTING_TASK.md` 4판 5번). 낙찰 · 상담체결 · 취소 · 출품취소 · 미확인은 늘 뺍니다. `dedupe_vis`: VIS 마다 1대 — 예정(가까운 날) > 진행 중 > 유찰(최근), VIS 없는 차는 묶지 않음. 적용 가격 필터는 예정 · 진행 중 = 예측 낙찰가, 유찰 = 희망가(시작가는 쓰지 않음). 칸이 없으면 1.1 동작. 내보낸 `SearchRequest` 스키마는 모르는 필터 칸을 막지 않아, 1.1 worker 는 이 칸을 무시합니다.

### 8.4 회차 알림 — vector.control `auction.round.<state>.<source>`

AAA 가 회차의 개시(`open`) · 종료(`closed`)를 인식할 때와, 그날 회차들을 **10분마다** 다시(마지막 값을 남기지 않는 RabbitMQ 에서 새로 붙은 CRM 이 알도록 — `release.activated` 와 같은 방식) 보냅니다. 본문 `AuctionRoundEvent`:

```json
{ "source": "kolon", "round_code": "1396", "round_label": "1396회", "auction_date": "2026-10-14", "state": "closed",
  "starts_at": "2026-10-14T13:00:00+09:00", "ends_at": "2026-10-14T17:55:00+09:00", "at": "2026-10-14T08:55:02Z", "basis": "observed" }
```

`basis`: `observed`(사이트가 보여 줌) · `announced`(공지 시각이 지남) · `default`(공지 없이 기본 시각). `at` = 보낸 때(다시 보낼 때마다 새 값). 출품 · 가격 · VIN · 차량번호 · `ext_lot_id` 없음. 권한은 이미 있음(`aaa` 는 vector.control 쓰기, `crm` 은 제어 큐에 `auction.round.#` 묶기 — 실제 RabbitMQ 시험으로 확인). CRM 은 회차마다 마지막 상태를 두고(늦게 온 옛 알림은 버림), 지난 날짜는 지웁니다.

### 8.5 X5 항목

`price` 에 §8.1 · §8.2 칸, `listing` 에 `starts_at` · `ends_at`(회차의 공지 · 인식 개시 · 종료, 모르면 null)를 더합니다. 승인 직전 재확인(운영 METHOD 3, PRD Q66)이 이 값을 씁니다.

### 8.6 CRM 처리 (키트 0.6.0 — 구현됨)

`CRM:agent/src/listing.ts` · `lot-price.ts`. 실시간 검색(MQ, `norm/` 대신 경로)은 검색 시각으로 판정하고, 날짜를 고른 문의 시험과 시험 콘솔은 그날 그대로(창 없음) 봅니다. 키트 0.12.8(사용자 요청 ①) · 0.12.9(Q169): 날짜 없는 검색(임의 검색 · 대화의 [탐색] · 실제 문의의 시험 실행)의 `norm/` 대신 경로는 **오늘(KST) 이후의 대시보드 날짜를 모두**(0.12.9 부터 날 제한 없음, 0.12.8 은 오늘 + 30일) 읽어 한 세계로 합칩니다(`CRM:agent/src/cloud/aaa-norm.ts` `openLive`, `trial/aaa-parse.ts` `mergeAaaDays` — 지난 날짜는 읽지 않음, 0.12.7 까지는 가장 늦은 날짜 하루만). 같은 출품 키가 여러 날짜 파일에 있으면 한 번만(가까운 예정 > 오늘 결과 없음 > 유찰 > 그 밖은 최근). 대시보드에 VIS 가 없어(KOLON 은 VIN 없음, 나머지는 VIN 1~11자리뿐) 출품 키가 바뀐 재출품은 `norm/` 에서 묶지 못함 — MQ 는 AAA 의 `dedupe_vis`. 결과에는 범위 글 `aaa_scope`(예: "진행 중 · 예정 전체 (10-25 ~ 10-31)")가 붙고 이력의 AAA 날짜는 비움.

1. 회차 상태 = AAA 의 `round_state`(X3 · X5) → 회차 알림 → X5 의 경매일 · 시각: 지난 날 = 종료, 다음 날 = 개시 전, 경매일에는 공지 시작부터 개시(시작을 모르면 그날 처음부터 개시로 봄 — 경매일에 시작을 모르는 출품은 경매 전으로 제시하지 않음). 종료 시각(AAA `round_ends_at` → 알림 → X5 `ends_at` → 경매일 18:00 KST, 설정 `auction_close_fallback_kst`)이 지나면 무엇을 들었든 종료.
2. 결과 없음 + 개시 전 → 예측 낙찰가. 개시 뒤(진행 중) → **예측 낙찰가**(키트 0.12.9 · Q168 — 0.12.8 까지는 `IN_AUCTION` 제시 안 함, 그때 저장된 검색은 그 이유 그대로 보임). 종료 뒤 결과 없음 → `RESULT_UNKNOWN`.
3. 유찰 + 종료 전 → 희망가. 종료 뒤이거나 경매일을 알 수 없음(X5 실패 등) → `PASSED_CLOSED`.
4. 화면(문의·검색 탭)의 각 결과에 상태(예정 D-2 · 13:00 개시 / 진행 중 / 유찰 · 17:55 경매 종료 …), 탭 위에 회차 알림 줄, `sudo g9crm status` 에 `[경매 회차]`.

### 8.7 수용 시험 (1.2)

1. 오늘 + 3일 경매의 결과 없는 lot → `upcoming`, `round_state = scheduled`, `estimate_manwon` = 출품 리스트의 시세.
2. 실시간 작업 중 한 lot 에 SOLD 를 쓰면 60초 안에 X3 에서 빠지고 X5 는 `sold`.
3. 회차 공지 시작이 지나면(사이트 표시 전이라도) 결과 없는 lot 은 `in_auction` · 회차 `open`, `filters.listing.states` 에 `in_auction` 이 없으면 X3 에 없고 있으면(CRM 키트 0.12.8 부터의 X2) `in_auction` 으로 나옴(0.12.9 부터 CRM 이 제시). 유찰이 되면 `passed` 로 다시 나옴.
4. KOLON `aftDeadLineDate` 가 지나면 회차 `closed`, 그 회차 유찰 lot 이 X3 에서 빠짐. 공지 종료가 없는 오토벨은 18:00 에 `closed`(`basis: default`).
5. 회차가 바뀔 때마다 `auction.round.<state>.<source>` 1건, 그 뒤 10분마다 다시 — 본문에 출품 · 가격 · 식별자 없음.
6. KOLON 상담체결(금액 비공개) · 출품취소 · 결과 없는 지난 회차는 X3 에 없음, X5 는 각각 `sold_negotiated` · `withdrawn` · `unknown`.
7. 같은 VIS 의 10-08 유찰 lot 과 10-14 예정 lot → 예정 lot 만.
8. (1.3) `horizon_days: null` → 보관된 모든 앞날의 예정 lot, 수 → 오늘 + 그 날수 안만. 진행 중 lot 의 `estimate_manwon` 이 출품 리스트 값과 같음.
8. 무작위 T 로 출품 3대인 차종을 찾아도 3대 모두 후보(범위 먼저).
9. `filters.listing` 이 없는 X2 는 v7.12.1 과 같은 결과(표기 수정 빼고).

내부 매입 검토용 — 외부 공유 금지
