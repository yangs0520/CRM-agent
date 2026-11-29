# [기술 검토 및 제안 캐시] CRM ⇄ AAA 국가별 추천 클러스터 · 차량 정규화 리스트 생성 및 인쿼리 → 고객군 조건식 입력 파이프라인

- **문서 ID**: `CRM_AAA_CLUSTER_LIST_AND_INQUIRY_SEGMENT_PIPELINE_REVIEW_2026-11-28`
- **저장 시각**: `2026-11-28T15:23:00Z` (`2026-11-29 00:23 KST`)
- **검토 대상 저장소**:
  - **CRM**: [CRM-agent](file:///home/ariranginternational/CRM-agent) / [g9-crm-kit](file:///home/ariranginternational/g9-crm-kit) (`v0.12.12`, 브랜치 `claude/bold-shannon-mgwymm`)
  - **AAA**: [AUTO_AUCTION_ANALYSIS](file:///home/ariranginternational/AUTO_AUCTION_ANALYSIS) (`v7.12.40`, 코드북 `6.1.0` / `enc-2.9.1`, 브랜치 `claude/cloud-session-continue-o05qla`)
  - **ARCHITECTOR**: [AUTO-Manager](file:///home/ariranginternational/AUTO-Manager) ([CUS.yaml](file:///home/ariranginternational/AUTO-Manager/architector/registry/ledgers/CUS.yaml), [NRM.yaml](file:///home/ariranginternational/AUTO-Manager/architector/registry/ledgers/NRM.yaml), [aaa.x5.yaml](file:///home/ariranginternational/AUTO-Manager/architector/registry/channels/aaa.x5.yaml))
- **문서 상태**: **결정 완료 (2026-11-29 소유자 — Part 4 참조, Part 1 · 2 의 10건 모두 확정). 구현 대기**
- **보안 등급**: 내부 매입·아키텍처 검토용 (`B-3` P3 기밀 경계 준수 — 17자리 원문 VIN · 차량번호 `P:` · 원문 PII 배제)

---

# Part 1. CRM > AAA 국가별 추천 클러스터 목록 반환 > 차량 정규화 데이터 리스트 생성

## 1.0 검토 요약 (Executive Summary)

1. **현행 단절 원인**:
   - **AAA(`g9-collector`)** 에는 이미 수출신고필증(면장) ⑬ 목적국 정본(**515대 · 28개 목적국 · 140개 `W>D` VDS 노드**)과 국가별 통관규제([facts.ts](file:///home/ariranginternational/AUTO_AUCTION_ANALYSIS/collector/src/crm/facts.ts#L557-L978))를 반영한 **168개 국가별 추천 클러스터(`crm.cluster_group` `#955 ~ #1122`)** 및 **576D 차량 정규화 원장(`norm.lot_norm` · `norm.lot6` · `norm/dashboard_<날짜>.json`)** 이 구축되어 있음.
   - 반면 **CRM(`g9-crm`)** 은 현재 ① 자유 텍스트 인쿼리 기반 단건 검색(`X2 → X3`)만 수행하고, ② NATS `NRM`(`aaa.vehicle_cluster`)으로는 하위군 구분자(`crm.vehicle_cluster` 3,256개)만 복제받으며, ③ GCS `norm/` 폴백([aaa-norm.ts](file:///home/ariranginternational/CRM-agent/packages/agent/src/cloud/aaa-norm.ts#L1-L33))에서도 `crm/state_<날짜>.json`을 차단([aaa-parse.ts](file:///home/ariranginternational/CRM-agent/packages/agent/src/trial/aaa-parse.ts#L31))하고 있어 **AAA의 국가별 추천 클러스터 목록을 반환받거나 그로부터 차량 정규화 데이터 리스트를 생성하는 경로가 비어 있음.**
2. **권장 아키텍처 (이중 경로 — 실시간 + 무상태 폴백)**:
   - **1순위 (VPC 실시간 조회)**: 이미 `g9-crm-vm` ↔ `g9-collector` 간 OIDC 인증(`aud=g9-aaa-x5`)과 방화벽(`tcp:8095`)이 개통된 **X5 HTTP 서비스([x5_server.py](file:///home/ariranginternational/AUTO_AUCTION_ANALYSIS/encoder/g9_encoder/x5_server.py#L1-L35))** 에 읽기 전용 엔드포인트 2종(`GET /x5/country-clusters`, `POST /x5/cluster-lots`)을 추가.
   - **2순위 (GCS `norm/` 스냅숏 폴백)**: AAA가 일별 대시보드 생성 시 P3(17자리 VIN·차량번호)가 제거된 **`norm/country_clusters.json`** 을 함께 발행하여, X5 일시 장애 시에도 CRM의 `AaaNormBackend`([aaa-norm.ts](file:///home/ariranginternational/CRM-agent/packages/agent/src/cloud/aaa-norm.ts#L104))가 `norm/dashboard_<날짜>.json` 과 조인해 동일한 정규화 리스트를 즉시 생성.

---

## 1.1 현행 코드 기준 4대 단절 구간 진단

| # | 구간 | 현행 코드 동작 및 한계 | 근거 파일 |
| :---: | :--- | :--- | :--- |
| **G1** | **NATS `NRM` 복제 대상 불일치** | `PN-19`의 `buildPublishableVehicleClustersFromDb`는 `crm.vehicle_cluster`(차종·세대 내 `4WD·7인승·2.2` 구분자 하위군 3,256개)만 `VC-<id>`로 발행하며, **국가별 추천 클러스터(`crm.cluster_group` `#955~#1122`, 168개) 및 조건식(`cond`)·국가 코드(`country_iso`)는 발행하지 않음** | [segment_cluster_ledger.ts](file:///home/ariranginternational/AUTO_AUCTION_ANALYSIS/collector/src/crm/segment_cluster_ledger.ts#L1146-L1231)<br>[segments-clusters-ledger.ts](file:///home/ariranginternational/CRM-agent/packages/agent/src/studio/segments-clusters-ledger.ts#L1193-L1214) |
| **G2** | **X3 · X5 · `norm/` 어디에서도 클러스터 목록 미반환** | • MQ 검색([search_request.py](file:///home/ariranginternational/AUTO_AUCTION_ANALYSIS/encoder/g9_encoder/search_request.py#L4))은 `group: null`을 반환하여 `SearchResult.group.clusters`가 항상 빈 배열(`[]`)<br>• X5([x5_server.py](file:///home/ariranginternational/AUTO_AUCTION_ANALYSIS/encoder/g9_encoder/x5_server.py#L18-L21))는 이미 알고 있는 `lot_key[]` 단건 조회(`/x5/lots`)와 썸네일만 지원<br>• `aaa-parse.ts`는 `COLLECTOR_FILE` 정규식으로 `crm/state_<날짜>.json` 열람을 차단 | [search_request.py](file:///home/ariranginternational/AUTO_AUCTION_ANALYSIS/encoder/g9_encoder/search_request.py#L257-L380)<br>[x5_server.py](file:///home/ariranginternational/AUTO_AUCTION_ANALYSIS/encoder/g9_encoder/x5_server.py#L206-L235)<br>[aaa-parse.ts](file:///home/ariranginternational/CRM-agent/packages/agent/src/trial/aaa-parse.ts#L24-L32) |
| **G3** | **클러스터 → 차량 정규화 리스트 생성기 부재** | CRM의 탐색 엔진([inquiries.ts](file:///home/ariranginternational/CRM-agent/packages/agent/src/cloud/inquiries.ts#L134-L169), [targeting.ts](file:///home/ariranginternational/CRM-agent/packages/agent/src/v6/targeting.ts))은 고객 자연어 문의(`Inquiry`)가 있어야만 동작하며, **특정 국가(`country_iso`) 또는 추천 클러스터(`group_id` / `W>D`)를 입력받아 활성 출품(3사 예정·진행·유찰 + 헤이딜러)의 정규화 차량 리스트를 생성하는 기능이 없음** | [inquiries.ts](file:///home/ariranginternational/CRM-agent/packages/agent/src/cloud/inquiries.ts#L78-L169)<br>[bridge.ts](file:///home/ariranginternational/CRM-agent/packages/agent/src/cloud/bridge.ts#L249-L297) |
| **G4** | **CRM UI 및 바이어·고객 연동 부재** | CRM 웹 화면([Index.html](file:///home/ariranginternational/g9-crm-kit/cloud/apps_script/Index.html#L732-L738))의 `대화`(고객·바이어 국적 보유) 및 `문의·검색` 탭에서 해당 고객 국적의 **AAA 국가별 추천 클러스터를 선택해 정규화 매물 리스트를 띄우고 `[차량 제시]` · `[마킹]` · `[사진 보기]`로 바로 넘기는 UI/액션이 없음** | [Index.html](file:///home/ariranginternational/g9-crm-kit/cloud/apps_script/Index.html#L2560-L2610)<br>[screen-request.ts](file:///home/ariranginternational/CRM-agent/packages/agent/src/cloud/screen-request.ts#L20-L25) |

---

## 1.2 엔드투엔드 목표 흐름도

```mermaid
flowchart LR
    subgraph CRM["CRM (g9-crm · g9auto-crm.web.app)"]
        C1["1. 국가/바이어 선택<br/>(권역 › 국가 ISO · 전체/단일국)"]
        C2["2. 국가별 추천 클러스터 선택<br/>(클러스터 1~N개 또는 국가 전체)"]
        C3["3. 차량 정규화 데이터 리스트 생성<br/>(제원9종 + W>D>I>C + O_pref + 사고 + H2/제시가)"]
        C4["4. CRM 후속 실행<br/>(차량 제시 · 마킹 · 썸네일/시안 · CSV/JSON)"]
    end

    subgraph AAA["AAA (g9-collector · X5 :8095 & gs://g9-g9auto-data/norm/)"]
        A1["국가별 추천 클러스터 엔진<br/>• crm.cluster_group (#955~#1122)<br/>• 면장 515대 W>D (28개국·140노드)<br/>• COUNTRY_REGULATION_SPECS 통관규제"]
        A2["정규화 원장 & 실시간 출품 창<br/>• norm.lot_norm / norm.lot6 (576D)<br/>• 3사(upcoming/in_auction/passed)<br/>• 헤이딜러(heydealer_listings)"]
    end

    C1 -->|"① 클러스터 목록 요청<br/>GET /x5/country-clusters?country=SN"| A1
    A1 -->|"② 국가별 추천 클러스터 목록 반환<br/>([권역 > 국가 > 대수 순] + 활성 매칭 대수)"| C2
    C2 -->|"③ 선택 클러스터 매물 요청<br/>POST /x5/cluster-lots"| A2
    A2 -->|"④ 통관규제 통과 + 정규화 차량 데이터 반환"| C3
    C3 --> C4
```

---

## 1.3 단계별 상세 설계 명세

### 1.3.1 [1단계] AAA 국가별 추천 클러스터 목록 반환 (`CountryClusterList`)

- **기본 분할 단위**: [cgroups.ts](file:///home/ariranginternational/AUTO_AUCTION_ANALYSIS/collector/src/crm/cgroups.ts#L860-L959) 및 [facts.ts](file:///home/ariranginternational/AUTO_AUCTION_ANALYSIS/collector/src/crm/facts.ts#L94-L193)에 확정된 원칙에 따라 **개별 ISO 3166-1 alpha-2 국가코드(`country_iso`) × `[차종·세대 > W > D (> I > C)]` 세분 노드**를 기본 단위로 함 (다국가 묶음 클러스터 금지).
- **근거 데이터 정합성**: 2026-11-28 확정 반영된 **수출신고필증(면장) 확인 515대(`28개 목적국 · 140개 W+D VDS 노드`, 신고번호 없는 54대 제외)** 및 `crm.cluster_group`(`ACTIVE` `#955~#1122` + `SUGGESTED`) 결합.
- **정렬 순서**: [권역.국가.xlsx](file:///home/ariranginternational/%EA%B6%8C%EC%97%AD.%EA%B5%AD%EA%B0%80.xlsx) 마스터 기준 **`[1차: 권역 순서(EXPORT_REGION_ORDER) ➔ 2차: 권역 내 국가 가나다순(excelRow) ➔ 3차: 실수출 대수(support) 내림차순 ➔ 4차: 활성 출품 매칭 대수(live_matched_lots) 내림차순]`** 고정.

#### 클러스터 항목 반환 스키마 (`CountryClusterItem`)

| 필드 | 타입 | 설명 및 예시 |
| :--- | :--- | :--- |
| `cluster_id` | `string` | `CG-1082` (`crm.cluster_group.group_id`) 또는 미등록 시 `WD-SN-KNME5C2M` |
| `group_id` | `number \| null` | AAA `crm.cluster_group.group_id` (예: `1082`) |
| `status` | `'ACTIVE' \| 'SUGGESTED'` | 등록 활성 클러스터 또는 자동 추천 클러스터 |
| `region` / `region_order` | `string` / `number` | 수출 권역명 (예: `'아프리카(사하라이남)'`, `8`) |
| `country_iso` / `country_name` | `string` | 단일 목적국 ISO 2자리 및 한글명 (예: `'SN'`, `'세네갈'`) |
| `name` / `desc` | `string` | 클러스터 표준명 및 조건 한글 요약 |
| `hierarchy` | `object` | `{ maker, family, gen, model_gen_key, w_node, d_node, i_nodes, c_node, wdic_key, node_level }` |
| `regulation` | `object` | `{ reg_basis, max_age_years, max_age_months, year_min, age_strict, shipping_lead_days, excluded_fuels, ignore_accident_grade, clearance_ym, min_allowed_year, min_allowed_ym, rule_summary }` |
| `pref_options` | `string[]` | 해당 국가·클러스터 선호 핵심 옵션 코드(`O_pref` 12종 중 해당 슬롯) |
| `export_stats` | `object` | `{ export_count, hammer_p10_manwon, hammer_p50_manwon, hammer_p90_manwon, avg_fob_usd }` (면장 확인 실적) |
| `live_counts` | `object` | `{ total, upcoming, in_auction, passed, heydealer, hist_24w }` (현재 출품 창 내 통관규제 통과 매물 수) |

### 1.3.2 [2단계] 차량 정규화 데이터 리스트 생성 (`NormalizedVehicleRow`)

| 분류 | 정규화 필드 | 데이터 원천 및 생성 규칙 |
| :--- | :--- | :--- |
| **① 식별 · 출품 상태** | `vis` (8자), `lot_key`, `source` (`kcar`\|`glovis`\|`kolon`\|`heydealer`), `auction_house`, `venue`, `round`, `entry_no`, `auction_date`, `listing_state` (`upcoming`\|`in_auction`\|`passed`), `round_ends_at` | `norm.lot_norm.vis`, `lot_key`, 실시간 `listing_state` (헤이딜러는 `end_at` 마감 시각 포함) |
| **② 계층 분류 (`W>D>I>C` & 클러스터)** | `matched_clusters` (`[{cluster_id, name, country_iso, tier}]`), `node` (`{key, label}`), `sub` (`{key, label, values}`), `wdic` (`{model_gen, w_node, d_node, i_node, c_node, path_ids}`) | `extractWdicNodes` + `crm.vehicle_node` + `crm.vehicle_cluster`(하위군) + 매칭된 국가별 추천 클러스터 |
| **③ 제원 9종 (`VehicleDetails`)** | `maker`, `name: {family, gen, trim}`, `year` (표기연식), `vis_year` (VIN 10번째 연식), `first_registration` (`YYYY-MM`), `km`, `color: {raw, group4}`, `fuel: {code, label}`, `cc`, `transmission: {code, label}`, `seats` | CRM `VehicleDetails` 스키마 100% 호환 ([messages.ts](file:///home/ariranginternational/CRM-agent/packages/contracts/src/messages.ts#L394-L412)) — 즉시 `PROPOSAL_DRAFT` 제시문에 투입 가능 |
| **④ 선호 옵션 (`O_pref` 12종 & 전체 38종)** | `options: { coverage, present, pref_present, pref_labels_ko, opt_tier }` | 코드북 38종 중 장착 코드(`present`) + 수출 핵심 선호 12종(`pref_present`) + 등급(`풀선호(선루프포함)` / `핵심선호` / `기본/하위`) |
| **⑤ 사고 · 상태 정규화 (`S` 블록 & 플래그)** | `accident: { cls, grade, frame, outer_paint_min, outer_paint_max, exch, special, evidence, judged }`, `inspection_summary` (`이상 없음`\|`이상 있음`), `flags: [{code, ko}]` | 사고 4분류(`NONE`·`SIMPLE`·`ACCIDENT`·`FRAME`), 등급(`0~8`), 부위 판정(`AccidentJudgment` 호환), 정규화 플래그 한글 의미(`dict.flags`) |
| **⑥ 가격 · H2 예측 · CRM 제시가** | `price: { start_manwon, hope_manwon, estimate_ratio_manwon, h2_est_manwon, ci80_manwon, ci90_manwon, confidence_score, confidence_level, internal_price_krw, internal_price_basis, offer_price, offer_currency }` | AAA `estimate` + 5요소 H2 예측 낙찰가·신뢰도([similar.ts](file:///home/ariranginternational/AUTO_AUCTION_ANALYSIS/collector/src/mybids/similar.ts)) + CRM `offerPriceForLot`([lot-price.ts](file:///home/ariranginternational/CRM-agent/packages/agent/src/lot-price.ts)) 자동 산출 *(내부 가격은 승인 카드 전용, 고객 송출 금지)* |
| **⑦ 수출국 통관 판정** | `clearance: { country_iso, clearance_ym, age_months_at_clearance, alignment, status: 'PASS'\|'BORDERLINE', reasons }` | `evaluateCountryRegulation` 실시간 판정 결과 (`KAKJA` 각자 · `VIS_LOW` 연식 강등 주의 표시) |

---

## 1.4 Part 1 결정 대기 항목 (`Part 1: Q1 ~ Q5`)

| # | 결정 항목 | 권장안 (기본값) | 대안 / 선택지 |
| :---: | :--- | :--- | :--- |
| **P1-Q1** | **CRM ⇄ AAA 클러스터·정규화 리스트 연동 통로** | **안 A (X5 HTTP `:8095`에 `/x5/country-clusters` · `/x5/cluster-lots` 추가 + GCS `norm/country_clusters.json` 자동 폴백)** | • 안 B: NATS `NRM` 원장 스키마 확장<br>• 안 C: RabbitMQ `X2 → X3` 확장 |
| **P1-Q2** | **반환할 국가별 추천 클러스터 범위** | **운영 등록 활성 클러스터(`ACTIVE` `#955~#1122`, 27개국 168개) + 면장 확인 515대 기반 `W>D` 클러스터(28개국 140노드) 통합 반환** *(옵션으로 `SUGGESTED` 자동 추천 포함 가능)* | • `crm.cluster_group` `ACTIVE` 168개만 반환<br>• `ACTIVE` + `SUGGESTED` 모두 기본 반환 |
| **P1-Q3** | **차량 정규화 데이터 리스트의 대상 출품 범위** | **3사 경매장 활성 출품 창(`upcoming` 예정 + `in_auction` 진행 중 + 당일 마감 전 `passed` 유찰, `dedupe_vis=true`) 기본 + 헤이딜러 실시간 출품(`include_heydealer` 토글, 기본 포함)** | • 3사 경매장만 기본 포함 (헤이딜러 제외)<br>• 최근 $N$일 과거 경매 이력도 기본 포함 |
| **P1-Q4** | **정규화 데이터 리스트의 가격·신뢰도 표기 기준** | **5요소 H2 예측 낙찰가(`h2_est_manwon`) + 신뢰구간(`CI80`) + 신뢰등급(`HIGH/MEDIUM/LOW`) + CRM 제시가(`offer_price`, 고객 통화 환산) 병기** *(내부 낙찰/예측가는 CRM 내부 화면 전용, 고객 메시지에는 `offer_price`만 송출)* | • 기존 ratio 예측가(`estimate_manwon`)만 표기 |
| **P1-Q5** | **CRM 웹 화면(`https://g9auto-crm.web.app`) 배치 위치** | **`문의·검색` 탭 내 `[AAA 국가별 추천 클러스터]` 전용 뷰 + `대화` 탭(고객/바이어 국적 클릭 시 해당 국가 클러스터·정규화 리스트 바로 열기) 양방향 연결** | • `문의·검색` 탭에만 배치<br>• 상단 독립 탭(`클러스터`)으로 신설 |

---

# Part 2. CRM 인쿼리 > AAA 고객군 조건식 입력: 파이프라인 메서드 설계

## 2.0 현행 아키텍처 진단 요약 (4대 구조적 단절)

| 구분 | 현행 구현 상태 | 진단 및 문제점 |
| :--- | :--- | :--- |
| **1. 인쿼리 ➔ 세그먼트/조건식 변환 메서드 부재** | • CRM [`segments-clusters-ledger.ts`](file:///home/ariranginternational/CRM-agent/packages/agent/src/studio/segments-clusters-ledger.ts#L397-L427)에는 내부 구면 k-평균 클러스터 요약본을 변환하는 `draftSegmentFromCustomerCluster()`만 존재함 (`MAKER`·`FAMILY` 2종만 생성).<br>• 인쿼리 파서([`inquiries.ts`](file:///home/ariranginternational/CRM-agent/packages/agent/src/cloud/inquiries.ts#L81-L165), [`requirements.ts`](file:///home/ariranginternational/CRM-agent/packages/agent/src/v6/requirements.ts#L50-L246))가 추출한 14개 구조화 조건을 `SegmentSpec`이나 AAA `Cond` AST로 컴파일하는 메서드가 없음. | 고객 인쿼리가 들어와도 AAA 고객군(`CUS` `crm.segment`)이나 감시 조건식(`crm.watch_rule` / `crm.cluster_group`)으로 자동/반자동 등록할 수 없음. |
| **2. `CUS` `crm.segment` 12필드 스키마와 인쿼리 세부 조건 간 표현력 격차** | • `PN-19` 정본 원장인 `CUS` `crm.segment`([`segments-clusters-ledger.ts`](file:///home/ariranginternational/CRM-agent/packages/agent/src/studio/segments-clusters-ledger.ts#L98-L119))는 `countries`, `price_min_man`, `price_max_man`, `threshold`, `prefs[{ kind, ref, weight }]`만 보유함.<br>• 반면 인쿼리([`domain.ts`](file:///home/ariranginternational/CRM-agent/packages/contracts/src/domain.ts#L244-L308))는 **연식(`year_min/max`), 최초등록(`first_registration`), 주행거리(`mileage_max`), 색상(`colors`/`colors_excluded`), 사고(`accident`), 필수/선호 옵션(`options`), 인승·배기량(`seats`/`displacement_cc`)**을 포함함. | `SegmentSpec` 단독으로는 `NODE`(`제조사\|차종\|세대\|연료\|변속`)와 가격 범위까지만 필터링 가능하며, **연식·주행거리·색상·사고·옵션·통관규제 조건은 반드시 AAA `Cond` 조건식(`RULE` 또는 `CGROUP` 또는 인라인 `Cond`)과 결합**되어야 평가 가능함. |
| **3. `PN-19` 컷오버에 따른 AAA 레거시 `GROUP_SAVE` 쓰기 동결(Write-Freeze)** | • AAA [`requests.ts`](file:///home/ariranginternational/AUTO_AUCTION_ANALYSIS/collector/src/crm/requests.ts#L131-L134)에서 `AAA_SEGMENT_TRANSPORT === 'ledger'`(현행 운영 기본값)일 때 `crm/requests/<id>.json`을 통한 `GROUP_SAVE` / `GROUP_DELETE`는 **쓰기 차단**됨.<br>• 반면 `RULE_SAVE`(`crm.watch_rule`)와 `CGROUP_SAVE`(`crm.cluster_group`)는 여전히 [`requests.ts`](file:///home/ariranginternational/AUTO_AUCTION_ANALYSIS/collector/src/crm/requests.ts#L67-L129) 및 [`cgroups.ts`](file:///home/ariranginternational/AUTO_AUCTION_ANALYSIS/collector/src/crm/cgroups.ts#L817-L942)에서 로컬 DB 테이블에 직접 기록됨. | 고객군(`crm.segment`)은 **NATS `CUS` 원장(`CrmSegmentClusterLedgerAdapter.upsertSegment`)**으로만 써야 하고, 세부 조건식(`RULE` / `CGROUP`)은 원장 객체가 아니어서 **전송 경로가 이원화**되어 있음. |
| **4. AAA 세그먼트 평가기(`evaluateCollectorRowAgainstSegment`)의 가격·통관규제 판정 결함** | • AAA [`segment_cluster_ledger.ts`](file:///home/ariranginternational/AUTO_AUCTION_ANALYSIS/collector/src/crm/segment_cluster_ledger.ts#L619-L625) 및 [`engine.ts`](file:///home/ariranginternational/AUTO_AUCTION_ANALYSIS/collector/src/crm/engine.ts#L148-L154)에서 세그먼트의 `price_min_man / price_max_man`을 경매 **시작가(`d.pr`)**와 비교함 (H2 예측 낙찰가 `d._h2p` 미사용).<br>• 또한 `seg.countries`가 지정되어 있어도 `evaluateCollectorRowAgainstSegment()` 내부에서 국가별 통관규제(`evaluateCountryRegulation(c, d)`)를 강제하지 않음. | 인쿼리 예산(낙찰예상가+가산율 역산)으로 `price_max_man`을 넣어도 시작가가 낮으면 고가 차량이 오매칭되거나, 시작가가 없는 출품차량이 `UNKNOWN(PRICE?)`으로 빠지며, 통관 불가 연식 차량이 고객군에 매칭되는 문제가 발생함. |

---

## 2.1 `CRM Inquiry` ➔ `AAA 고객군(SegmentSpec) + 조건식(Cond)` 파라미터 1:1 매핑 명세

| # | 도메인 축 | CRM `Inquiry` / `Customer` 입력 | AAA 조건식 (`Cond`: `crm.watch_rule` / `crm.cluster_group`) | AAA 고객군 (`CUS` `crm.segment` `SegmentSpec`) |
| :-: | :--- | :--- | :--- | :--- |
| **1** | **목적국 · 통관규제** | `inquiry.destination_country ?? customer.country`<br>(ISO-2 또는 국가명 ➔ ISO-2 정규화) | • `{ field: 'country', op: '=', val: '<ISO2>' }`<br>• [`cgroups.ts:392`](file:///home/ariranginternational/AUTO_AUCTION_ANALYSIS/collector/src/crm/cgroups.ts#L392-L447) `evaluateCountryRegulation()`이 국가별 `vis_yr_min/max`, `reg_yr_min/max`, `reg_ym_min/max`, `disallow_fuels`, `disallow_body` 자동 집행 | • `countries: ['<ISO2>']` |
| **2** | **차종 · 세대 · 연료 · 변속 (계층 1단계)** | • `inquiry.generations[].stems` (`제조사\|차종\|세대`)<br>• `inquiry.models[]`, `inquiry.makes[]`<br>• `inquiry.fuels[]` (`가솔린`, `디젤`, `LPG`, `하이브리드`, `전기`)<br>• `inquiry.transmissions[]` (`자동`, `수동`) | • 세대 확정 시: `{ field: 'model_gen', op: 'in', val: stems }`<br>• 연료·변속까지 결합 시: `{ field: 'node', op: 'in', val: ['제조사\|차종\|세대\|연료\|변속'] }`<br>• 차종만 확정 시: `{ field: 'fam', op: 'in', val: models }`<br>• 제조사만 확정 시: `{ field: 'mk', op: 'in', val: makes }`<br>• 유종/변속 개별 조건: `{ field: 'fu', op: 'in', val: fuels }`, `{ field: 'ms', op: '=', val: ms }` | • 세대+연료+변속 확정 시: `prefs.push({ kind: 'NODE', ref: '제조사\|차종\|세대\|연료\|변속', weight: 1.0 })`<br>• 세대(`stems`) 확정 시: `prefs.push({ kind: 'SUB', ref: '제조사\|차종\|세대', weight: 0.95 })`<br>• 차종 확정 시: `prefs.push({ kind: 'FAMILY', ref: '제조사\|차종', weight: 0.85 })`<br>• 제조사 확정 시: `prefs.push({ kind: 'MAKER', ref: '제조사', weight: 0.7 })` |
| **3** | **하위군 (계층 2단계: `disc_key`)** | • `inquiry.seats` (`values` / `min` / `max`, 예: 9인승 ➔ `S9`)<br>• `inquiry.displacement_cc` (예: 2000cc ➔ `C2.0`)<br>• 구동/바디 (`4WD`/`2WD`, `HATCH`/`SEDAN`, `CARGO`/`VAN`) | • [`facts.ts:1163`](file:///home/ariranginternational/AUTO_AUCTION_ANALYSIS/collector/src/crm/facts.ts#L1163-L1200) `extractSubGroup(d, nodeKey)` 규칙에 따른 `disc_key` 매핑:<br>  `{ field: 'sub', op: 'in', val: subKeys }` 및 `crm.cluster_group.sub_keys` | • `prefs` 내 `CGROUP` 참조 시 `ref: '<group_id>:<sub_key>'` 형태로 하위군 스코프 지정 가능 |
| **4** | **모델연도(`yr`) · 최초등록(`reg_ym`)** | • `inquiry.year_min`, `inquiry.year_max`<br>• `inquiry.first_registration` (`YYYY-MM`) | • 둘 다 존재 시: `{ field: 'yr', op: 'between', val: [year_min, year_max] }` (통관규제 국가의 경우 `vis_yr` 병행)<br>• 한쪽만 존재 시: `{ field: 'yr', op: '>=' \| '<=', val: yr }`<br>• 최초등록 지정 시: `{ field: 'reg_ym', op: '>=', val: Number(first_registration.replace('-', '')) }` | `SegmentSpec`에는 연식 필드가 없으므로 **연결된 `RULE` / `CGROUP` 또는 인라인 `Cond` 조건식**에서 판정 |
| **5** | **예산 · 가격 (`h2p`)** | • `inquiry.budget_min`, `inquiry.budget_max`, `inquiry.currency`<br>• [`requirements.ts:144`](file:///home/ariranginternational/CRM-agent/packages/agent/src/v6/requirements.ts#L144-L162) `priceCeilingKrw()`: 통화 환산 후 가산율(`markup_rate`, 기본 10%)을 역산(`budgetKrw / (1 + markupRate)`)하여 만원 단위로 변환 | • `{ field: 'h2p', op: 'between' \| '<=' \| '>=', val: priceMan }` (H2 예측 낙찰가 기준, 만원 단위) | • `price_min_man: Math.floor(minKrw / 10000)`<br>• `price_max_man: Math.ceil(maxKrw / 10000)`<br>*(※ AAA 평가기에서 `d._h2p ?? d.pr`를 참조하도록 보정 필수)* |
| **6** | **주행거리 (`km`)** | • `inquiry.mileage_max` (km 단위, 예: `100000`) | • `{ field: 'km', op: '<=', val: inquiry.mileage_max }` | 연결된 `RULE` / `CGROUP` / 인라인 `Cond` 조건식에서 판정 |
| **7** | **색상 (`color`)** | • `inquiry.colors[]` (`{ group: 'CG_WHITE'\|'CG_BLACK'\|'CG_GRAYSILVER'\|'CG_CHROMATIC', need: 'must'\|'prefer' }`)<br>• `inquiry.colors_excluded[]` | • [`cgroups.ts:288`](file:///home/ariranginternational/AUTO_AUCTION_ANALYSIS/collector/src/crm/cgroups.ts#L288-L320) `normColorGroup()` 4대 색상군 매핑 (`CG_WHITE`➔`'흰색'`, `CG_BLACK`➔`'검정'`, `CG_GRAYSILVER`➔`'회색/은색'`, `CG_CHROMATIC`➔`'유채색'`):<br>  - `must` 색상: `{ field: 'color', op: 'in', val: mustColors }`<br>  - `colors_excluded`: `{ field: 'color', op: 'nin', val: excludedColors }` | 연결된 `RULE` / `CGROUP` / 인라인 `Cond` 조건식에서 판정 |
| **8** | **사고 · 외판 · 골격 (`acls`, `panel`, `frameacc`, `paint`)** | • `inquiry.accident` (`policy`: `no_judgment` \| `frame_clean` \| `paint_max` \| `frame_accident` \| `any`, `n`, `op`, `strict`, `frame_clean`) | • 국가별 `ignore_accident_grade === true`(나이지리아·가나·캄보디아·미얀마·리비아·시리아·알제리 외 18개국)가 아닐 때:<br>  - `no_judgment`: `{ field: 'acls', op: '=', val: '무사고' }`<br>  - `frame_clean`: `{ field: 'frameacc', op: '=', val: 0 }`<br>  - `frame_accident`: `{ field: 'frameacc', op: '=', val: 1 }`<br>  - `paint_max`: `{ field: 'paint', op: op === 'lt' ? '<' : '<=', val: n }` (+ `strict`이면 `{ field: 'panel', op: '=', val: 0 }`, `{ field: 'frameacc', op: '=', val: 0 }` 추가) | 연결된 `RULE` / `CGROUP` / 인라인 `Cond` 조건식에서 판정 |
| **9** | **수출국 선호 핵심 옵션 (`pref_opt`)** | • `inquiry.options[]` (`{ any_of: ['OP_SUNROOF', ...], need: 'must'\|'prefer' }`) | • [`cgroups.ts:74`](file:///home/ariranginternational/AUTO_AUCTION_ANALYSIS/collector/src/crm/cgroups.ts#L74-L87) `PREF_OPT_CODES` 12종(`SUNROOF`, `SMART_KEY`, `LEATHER_SEAT`, `VENT_SEAT`, `HEAT_SEAT`, `AVM_CAM`, `REAR_CAM`, `LED_LAMP`, `NAVI`, `POWER_TRUNK`, `HUD`, `ADAS`) 매핑:<br>  - `OP_SUNROOF`/`OP_PANORAMA_SUNROOF` ➔ `'SUNROOF'` 등 변환 후 `{ field: 'pref_opt', op: 'has', val: mappedOptCodes }` | 연결된 `RULE` / `CGROUP` / 인라인 `Cond` 조건식에서 판정 |

---

## 2.2 엔드투엔드 파이프라인 아키텍처 및 핵심 메서드 설계

```mermaid
flowchart LR
  subgraph CRM["CRM-agent (Authoritative Segment Writer)"]
    INQ["1. 인쿼리 파싱<br/>RuleBasedInquiryParser<br/>(Inquiry + Customer)"]
    COMP["2. 조건식·고객군 컴파일러<br/>compileInquiryToAaaSegmentAndRule()"]
    CUS["3. NATS CUS 원장 발행<br/>CrmSegmentClusterLedgerAdapter<br/>.upsertSegment(spec)"]
    REQ["3-B. 조건식(WatchRule) 동기화<br/>RULE_SAVE 또는 Segment note/prefs"]
    INQ --> COMP
    COMP --> CUS
    COMP --> REQ
  end

  subgraph AAA["AUTO_AUCTION_ANALYSIS (Collector & Evaluator)"]
    SYNC["4. 원장 복제<br/>AaaSegmentClusterAdapter<br/>.syncSegmentsFromFabric()"]
    REPL[("crm.segment_replica<br/>+ crm.watch_rule")]
    ENG["5. 1분 주기 경매장 평가<br/>engine.ts: runEngine()<br/>evaluateCollectorRowAgainstSegment()"]
    MATCH[("crm.segment_match<br/>crm.mark (origin='SEGMENT')<br/>crm.track_event")]
    VC["6. NRM 역방향 피드백<br/>aaa.vehicle_cluster<br/>segment_match.matches"]
    SYNC --> REPL --> ENG --> MATCH --> VC
  end

  CUS ==>|"JetStream LEDGER_CUS<br/>$KV.LED_CUS.crm.segment.*"| SYNC
  REQ -.->|"crm/requests/ 또는<br/>Segment 내장 Cond"| REPL
  VC ==>|"JetStream LEDGER_NRM"| CRM
```

### Step 1. [CRM] 인쿼리 ➔ AAA 조건식(`Cond`) & 고객군(`SegmentSpec`) 컴파일 메서드

- **위치**: [`CRM-agent/packages/agent/src/studio/segments-clusters-ledger.ts`](file:///home/ariranginternational/CRM-agent/packages/agent/src/studio/segments-clusters-ledger.ts) (또는 `packages/agent/src/v6/inquiry-to-segment.ts`)
- **핵심 메서드**:
  1. `buildAaaWatchRuleFromInquiry(inquiry, customer, opts)`:
     - `c1`, `c2`, ... 슬롯 번호를 증가시키며 §2.1 매핑 표에 따라 `Cond` 객체를 생성하고 `comb` 논리식을 조립.
     - 복수 차종은 `(c1 OR c2) AND c3 AND ...` 형태로 그룹핑, 연식·주행거리·색상·사고·옵션·국가는 `AND` 결합.
     - `validateRequestInputNoP3` 검증으로 17자리 VIN, 차량번호(`P:`), 고객 실명·전화번호·이메일 원천 차단.
  2. `draftSegmentFromInquiry(inquiry, customer, opts)`:
     ```ts
     export interface InquirySegmentDraftOptions {
       segmentId?: string;                 // 기본: `SG-INQ-${sanitizeId(inquiry.inquiry_id)}` 또는 `SG-CUST-${sanitizeId(customer.customer_id)}`
       linkedRuleIds?: number[];           // 연결할 AAA watch_rule ID (`kind: 'RULE'`)
       linkedClusterGroupIds?: string[];   // 연결할 국가별 추천 클러스터 ID (`kind: 'CGROUP'`, 예: ['1012', '1015'])
       linkedVehicleClusterIds?: string[]; // 연결할 하위군 클러스터 ID (`kind: 'CLUSTER'`, 예: ['VC-1012'])
       markupRate?: number;                // 기본 0.10 (10%)
       fxRates?: FxRates;
       threshold?: number;                 // 기본 0.7
       notify?: boolean;                   // 기본 true
       existingVersion?: number;           // 업데이트 시 기존 version + 1
     }

     export function draftSegmentFromInquiry(
       inquiry: Inquiry,
       customer: Pick<Customer, "customer_id" | "country" | "tier"> | null,
       opts?: InquirySegmentDraftOptions,
     ): {
       segment: SegmentSpec;
       watchRule: {
         name: string;
         conds: Record<string, { field: string; op: string; val: unknown }>;
         comb: string;
         sub_keys: string[] | null;
       };
     }
     ```

### Step 2. [CRM ➔ AAA] 조건식(`Cond`) + 고객군(`SegmentSpec`) 전송 통로 비교

| 비교 항목 | **설계안 A (권장): `CUS` `crm.segment` 단일 원장 직결 방식**<br>*(Segment `prefs` 확장 또는 `note` 내 정규화 `Cond` JSON 임베딩)* | **설계안 B: 하이브리드 (`RULE_SAVE` 브리지 + `CUS` `crm.segment` 원장)** |
| :--- | :--- | :--- |
| **동작 방식** | 1. CRM이 `CrmSegmentClusterLedgerAdapter.upsertSegment(spec)` **단 1회 호출**로 NATS `CUS` 원장에 발행.<br>2. 인쿼리의 세부 `Cond` AST(`yr`, `km`, `color`, `acls`, `pref_opt` 등)는:<br>   - **(A-1)** `prefs` 내에 `{ kind: 'RULE', ref: 'COND:<canonical_json>', weight: 1.0 }` 형태로 인라인 표현하거나,<br>   - **(A-2)** `segment.note`에 `[AAA_COND]{"conds":...,"comb":...}` 블록으로 수납.<br>3. AAA `syncSegmentsFromFabric()`이 복제 시 인라인 `Cond`를 파싱하여 `evaluateCollectorRowAgainstSegment()`에서 `evalRule()`과 동일한 3값(`MATCH\|UNKNOWN\|NO_MATCH`)으로 즉시 평가. | 1. CRM이 먼저 `crm/requests/<id>.json` (`type: 'RULE_SAVE'`)를 보내 AAA `crm.watch_rule` 테이블에 조건식을 생성하고 `rule_id`를 발급받음.<br>2. 발급받은 `rule_id`를 `SegmentSpec.prefs = [{ kind: 'RULE', ref: String(rule_id), weight: 1.0 }]`에 넣어 NATS `CUS` 원장으로 발행. |
| **장점** | • **NATS 단일 트랜잭션 (Zero Round-Trip)**: 파일 브리지(`crm/requests/`) 왕복 대기 없이 NATS JetStream 발행 즉시 AAA에 복제·평가됨.<br>• **`PN-19` 원장 불변성 완벽 준수**: `CUS` `crm.segment` 봉인 해시(`entry_hash` / `view_fingerprint`) 안에 고객군과 세부 조건식이 함께 봉인되어 감사 추적성 100% 보장.<br>• Rust/TS 스키마의 12필드 계약(`CRM_SEGMENT_VIEW_PATHS`)을 깨지 않고 하위 호환 유지. | • AAA의 기존 `crm.watch_rule` 테이블과 `evaluateRules()`를 수정 없이 그대로 활용 가능. |
| **단점** | • AAA `evaluateCollectorRowAgainstSegment()`에 인라인 `Cond` 평가 훅(약 25줄) 추가 필요. | • `crm/requests/` 비동기 파일 폴링(최대 1분 지연) 후 `rule_id`를 받아야 `CUS` 세그먼트를 생성할 수 있는 **2단계 비동기 결합(Two-phase coupling)** 발생. |

### Step 3. [AAA] 수집기 엔진([`engine.ts`](file:///home/ariranginternational/AUTO_AUCTION_ANALYSIS/collector/src/crm/engine.ts) & [`segment_cluster_ledger.ts`](file:///home/ariranginternational/AUTO_AUCTION_ANALYSIS/collector/src/crm/segment_cluster_ledger.ts#L577-L628)) 평가 메서드 3대 보정

1. **가격 판정 기준을 시작가(`d.pr`)에서 H2 예측 낙찰가(`d._h2p ?? d.pr`) 우선으로 변경**:
   - [`segment_cluster_ledger.ts:619`](file:///home/ariranginternational/AUTO_AUCTION_ANALYSIS/collector/src/crm/segment_cluster_ledger.ts#L619): `const pr = Number(d._h2p) || Number(d.pr) || 0;`
2. **`seg.countries` 지정 시 국가별 통관규제(`evaluateCountryRegulation`) 자동 강제**:
   - `seg.countries.length > 0`이면 [`cgroups.ts:392`](file:///home/ariranginternational/AUTO_AUCTION_ANALYSIS/collector/src/crm/cgroups.ts#L392-L447)의 `evaluateCountryRegulation(country, d)`를 호출하여 통관 불가(`'F'`) 시 `{ score: 0, verdict: 'NO_MATCH', reasons: ['COUNTRY_REG'] }` 반환.
3. **인쿼리 세부 조건식(`Cond`: 연식·주행·색상·사고·선호옵션) 3값 평가 결합**:
   - 연결된 `RULE` / `CGROUP` 또는 인라인 `Cond`를 [`cgroups.ts:520`](file:///home/ariranginternational/AUTO_AUCTION_ANALYSIS/collector/src/crm/cgroups.ts#L520-L535) `evalCGroupRule(conds, comb, d)`로 평가하여 `MATCH | UNKNOWN | NO_MATCH` 3값 판정 및 `crm.segment_match` · `crm.mark(origin='SEGMENT')` · `crm.track_event` 자동 생성.

---

## 2.3 Part 2 결정 대기 항목 (`Part 2: Q1 ~ Q5`)

| # | 결정 항목 | 권장안 (기본값) | 대안 / 선택지 |
| :---: | :--- | :--- | :--- |
| **P2-Q1** | **고객군 ID(`SG-*`) 생성 단위** | **안 1 (둘 다 지원하되 기본은 인쿼리 단위 `SG-INQ-<inquiry_id>`, 종료 시 `active: false` / Tombstone · 장기 바이어는 `SG-CUST-<customer_id>` 지원)** | • 안 2: 고객 단위 `SG-CUST-<customer_id>` 단일 유지 (신규 인쿼리 시 덮어쓰기/누적) |
| **P2-Q2** | **세부 조건식(`Cond`: 연식·주행·색상·사고·옵션) 전송 방식** | **안 A (NATS `CUS` `crm.segment` 단일 원장 직결 — `SegmentSpec`에 정규화 `Cond` JSON 임베딩 후 AAA `evaluateCollectorRowAgainstSegment()`에서 즉시 평가)** | • 안 B: 하이브리드 (`crm/requests/` `RULE_SAVE` 선행 후 `rule_id`를 `SegmentSpec.prefs`에 연결) |
| **P2-Q3** | **국가별 추천 클러스터(`CGROUP` `#955~#1122`) 자동 연결 여부** | **예 (인쿼리의 목적국·차종·세대에 부합하는 국가별 추천 클러스터가 있으면 `prefs`에 `{ kind: 'CGROUP', ref: '<group_id>', weight: 0.9 }` 자동 포함)** | • 아니오 (운영자가 UI에서 명시적으로 선택한 클러스터만 포함) |
| **P2-Q4** | **AAA 세그먼트 가격 평가 기준 보정** | **동의 (`evaluateCollectorRowAgainstSegment`에서 시작가 `d.pr` 대신 H2 예측 낙찰가 `d._h2p ?? d.pr` 우선 비교)** | • 기존대로 경매 시작가(`d.pr`)만 비교 |
| **P2-Q5** | **인쿼리 ➔ 고객군 등록 트리거 시점** | **안 1 (Studio/화면 검토 후 원클릭 승인 `SEGMENT_UPSERT_FROM_INQUIRY` 기본 + 자동화 플래그 `autoPublish: true` 옵션 지원)** | • 안 2: 모든 신규 인쿼리 파싱 즉시 `CUS` 원장에 자동 발행 |

---

# Part 3. 국가별 추천 클러스터 필터 메서드 (소유자 확정 2026-11-28)

## 3.0 확정 사항

1. **필터 순서**: 아래 §3.1 권장 순서를 수용한다.
2. **T 벡터(576차원 중 256차원, 텍스트 임베딩)는 탐색 조건에서 제외한다** (불필요 판단). 세부 벡터 비교는 O · N · S 블록만 쓴다.
3. **가격 단계는 추정값이 아니라 실측 데이터를 쓴다.**
   - 판매가격 = 수출 신고서(수출신고필증) 금액
   - FOB 원가 = ERP 판매 데이터
   - 신뢰도 = 빈도값(같은 조건의 실측 대수)을 반영해 측정

## 3.1 확정 순서

| 순서 | 단계 | 처리 방식 | 현행 근거 코드 |
| :---: | :--- | :--- | :--- |
| 1 | 국가별 규제 [연식 · 사고] | 탈락 | `evaluateCountryRegulation` (`collector/src/crm/facts.ts:1005`) |
| 2 | 차종·세대 + 연료 | 탈락 | 조건 항목 `model_gen` · `fu` (`collector/src/crm/rules.ts`) |
| 3 | VIN 노드 사다리 I → D → W | 범위 확장 (탈락 아님) | `mybids/similar.ts` 사다리 |
| 4 | 하위군 · C 일치 | 가점, 불일치는 표시 | `crm.vehicle_cluster` · `c_node` |
| 5 | 수출 차량 벡터 유사도 + 세부 벡터 O · N · S (**T 제외**) | 가중 점수 | 125차원 코사인 (`sites/heydealer/report.ts:1237`) |
| 6 | 판매가격(수출 신고서 금액) − FOB 원가(ERP 판매 데이터) | 정렬 + 빈도 기반 신뢰도 | 미구현 |

## 3.2 가격 단계 실측 데이터 현황 (`g9_export_clusters_2026.json` 515대 기준)

| 항목 | 보유 대수 | 비고 |
| :--- | :---: | :--- |
| 수출 신고번호 | 515 / 515 | |
| 수출 신고서 금액 (`fob_krw`) | 246 / 515 | 헤이딜러 매입분 246대에만 있음. 글로비스 118 · 케이카 80 · 오토허브 71대는 금액 없음 |
| 수출 신고서 금액 (`fob_usd`) | 219 / 515 | 헤이딜러 매입분 중 219대 |
| 낙찰가 (`bid_krw`) | 459 / 515 | ERP 판매 데이터의 FOB 원가는 이 파일에 없음 |

금액이 있는 246대의 빈도 분포:

| 같은 조건의 실측 대수 | 국가 × W × D 조합 수 (대수) | 국가 × 차종 조합 수 (대수) |
| :---: | :---: | :---: |
| 1대 | 59 (59) | 40 (40) |
| 2대 | 18 (36) | 10 (20) |
| 3~4대 | 11 (36) | 7 (22) |
| 5~9대 | 4 (27) | 8 (52) |
| 10대 이상 | 4 (88) | 5 (112) |

## 3.3 구현 전 선결 과제

1. 경매 3사 매입분 269대의 수출 신고서 금액을 수출신고필증에서 추출해 채운다.
2. ERP 판매 데이터에서 차량별 FOB 원가를 가져오는 경로와 항목(원가 구성)을 정한다.
3. 빈도 기반 신뢰도 등급 기준(대수 구간, 집계 단위)을 정한다. 국가 × W × D 단위는 96개 조합 중 59개가 1대뿐이라, 표본이 부족하면 국가 × 차종으로 넓히는 규칙이 필요하다.
4. 국가 규제 표를 한 벌로 합친다 (`facts.ts`와 `mybids/similar.ts`가 각자 보유, 11-28 정정 일부가 `similar.ts`에 미반영).

## 3.4 추가 확인 결과 (2026-11-28)

**경매 3사 매입분 269대의 신고서 금액** — 워크스페이스 루트의 `G9_2025_2026_통합원장_수출면장_VIN_목적국_수출금액.json`(354대, 2026-11-27 생성)에 269대 전부가 있고, 신고번호와 목적국이 515대 파일과 모두 일치한다.

| 출처 | 대수 | 원화 금액 | 달러 금액 | 비고 |
| :--- | :---: | :---: | :---: | :--- |
| 수출신고필증 PDF 추출 | 115 | 115 | 115 | 신고서에서 직접 읽은 금액 |
| 원장-면장 매핑 | 154 | 153 | 18 | 원화 금액이 ERP 원장 계약금액과 전부 동일 (신고서 금액이 아니라 계약금액일 수 있음) |

**FOB 원가** — ERP에 정의와 값이 모두 있다.

- 정의: 13개 원가 항목 합 − 원가 차감 (`AUTOMOTIVE-ERP/crates/rules/src/calc.rs:15`). 항목은 차량매입가 · 낙찰수수료 · 딜러 수수료 · 입고탁송 · 유류비 · 말소비 · 상품화비 · 상품화탁송 · 정비비용 · 판금·도색비용 · 입항탁송 · 면허비용 · 기타 원가. 해상운임만 FOB 밖.
- 공유 원장: `erp.vehicle`의 `money.fob_cost_krw`로 등록되어 있으나 열람 허용이 `erp`뿐이다. AAA가 읽는 `erp.vehicle.view.aaa`에는 VIS 8자리만 열려 있어, AAA에서 쓰려면 등록부의 열람 허용 변경이 필요하다.
- 값 (ERP 원장 마감본 2026-11-10 기준, 402대): 515대 중 322대가 원장에 있고 322대 모두 매입가 전표가 있다. 미일치 193대는 헤이딜러 147 · 오토허브 18 · 글로비스 17 · 케이카 11대.

## 3.5 신뢰도 등급용 노드 단위 실측 (515대, 2026-11-28)

**소유자 결정 (2026-11-28)**

- 신뢰도 등급의 집계 단위는 [차종·세대 > 하위군 > W > D > S] 노드로 한다.
- 원장-면장 매핑분 154대의 판매가격은 계약금액을 적용한다 (153대 계약금액 확인, 1대 금액 없음).
- AAA의 FOB 원가 열람을 허용한다 (등록부 2곳 수정, 생성 파일 재생성 · 배포는 미완).

**515대의 항목별 보유 현황**

| 항목 | 보유 대수 | 출처 |
| :--- | :---: | :--- |
| 차종·세대, W, D | 515 | 515대 파일 |
| 하위군 | 460 | 내 낙찰 기록(`auc.my_bid`) + 수집기 하위군 판정 코드, 운영 구분자 설정 적용 |
| S (사고 4분류) | 171 | 경매 3사 정규화 기록. 헤이딜러 246대는 사고 정보 없음 |
| 판매가격 | 514 | 신고서 금액 361 + 계약금액 153 |
| FOB 원가 | 322 | ERP 원장 마감본 2026-11-10 |
| 판매가격 + FOB 원가 | 321 | |

**국가 × 노드 단위 빈도** (칸: 노드 수(대수))

| 단계 | 대상 대수 | 노드 수 | 1대 | 2대 | 3~4대 | 5~9대 | 10대 이상 | 5대 이상 노드에 속한 대수 |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| 차종·세대 | 515 | 201 | 140 (140) | 19 (38) | 26 (87) | 8 (54) | 8 (196) | 49% |
| + 하위군 | 460 | 186 | 125 (125) | 26 (52) | 19 (63) | 11 (72) | 5 (148) | 48% |
| + W | 460 | 186 | 125 (125) | 26 (52) | 19 (63) | 11 (72) | 5 (148) | 48% |
| + D | 460 | 210 | 144 (144) | 31 (62) | 20 (67) | 10 (65) | 5 (122) | 41% |
| + S | 171 | 135 | 115 (115) | 15 (30) | 3 (10) | 2 (16) | 0 (0) | 9% |

**국가 무관 노드 단위 빈도**

| 단계 | 대상 대수 | 노드 수 | 1대 | 2대 | 3~4대 | 5~9대 | 10대 이상 | 5대 이상 노드에 속한 대수 |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| 차종·세대 | 515 | 128 | 69 (69) | 19 (38) | 15 (53) | 14 (97) | 11 (258) | 69% |
| + 하위군 | 460 | 121 | 56 (56) | 23 (46) | 21 (73) | 13 (90) | 8 (195) | 62% |
| + W | 460 | 122 | 58 (58) | 22 (44) | 21 (73) | 13 (90) | 8 (195) | 62% |
| + D | 460 | 154 | 78 (78) | 30 (60) | 25 (86) | 16 (101) | 5 (135) | 51% |
| + S | 171 | 123 | 96 (96) | 18 (36) | 7 (22) | 2 (17) | 0 (0) | 10% |

**헤이딜러 매입분 원가 반영 (소유자 결정 2026-11-28)**

- 헤이딜러 매입 246대의 FOB 원가는 헤이딜러 원가 = 낙찰가 + 낙찰 수수료 + 운송비용(탁송비 + 유류비)로 한다. 출처는 루트의 `헤이딜러_2026년_낙찰내역_전체_328대.json` (`bid_krw` · `fee_krw` · `trans_fee_krw` · `fuel_fee_krw`, 합이 `total_krw`와 246대 모두 일치).
- 구성요소 보유: 낙찰가 246 · 수수료 245 · 탁송비 225 · 유류비 92대. 원가 중앙값 약 236만 원.
- 반영 후 FOB 원가 보유는 322대 → 469대 (헤이딜러 246 + ERP 223), 판매가격과 둘 다 있는 차량은 468대. 원가가 없는 46대는 오토허브 18 · 글로비스 17 · 케이카 11대.
- 기준 차이: 헤이딜러 원가는 낙찰가에 부가세가 포함된 금액이고 말소비 · 면허비가 없다. ERP FOB 원가 근사치는 매입가를 공급가(부가세 제외)로 계산했다. 두 원가가 모두 있는 99대에서 ERP 쪽이 중앙값 약 15만 원 낮다.

## 3.6 변경 결정 (소유자 2026-11-28, 위 내용보다 우선)

1. **FOB 원가 반영 취소.** 가격 단계는 차량 판매 가격(수출 신고서 금액, 원장-면장 매핑분은 계약금액)만 쓴다. §3.0의 「FOB 원가 = ERP 판매 데이터」, §3.1 6단계의 「− FOB 원가」, §3.5의 AAA FOB 원가 열람 허용과 헤이딜러 원가 반영은 적용하지 않는다. `AUTO-Manager` 등록부 변경은 되돌렸고 PR #73은 병합 없이 닫았다.
2. **신규 클러스터 52개 등록.** 수출신고 확인 515대 기준으로 기존 168개에 없는 국가 × W × D 조합 52개(실수출 79대)를 운영 `crm.cluster_group`에 `ACTIVE`로 등록했다 (`#1309 ~ #1360`, `created_by = dest-country-515`). 활성 클러스터는 168 → 220개.
   - 조건 형식은 기존 168개와 같다: `country` · `model_gen` · `w_node` · `d_node` · `fam` · `fu` · `vis_yr >=` (세네갈은 `reg_yr` · `reg_ym` 포함). 연식 하한은 같은 국가의 기존 클러스터 값을 그대로 썼고, 기존 클러스터가 없는 바하마는 하한이 없다.
   - `model_gen`은 수집기의 `extractWdicNodes`로 최근 60일 출품에서 계산했다. 최근 출품이 없는 3개(`GM` C4 피카소 `3AAHX`, `SN` C4 칵투스 `0BBHY`, `LR` 이스케이프 `CU0GX`)는 차종명으로 추정했다.
   - 기존 168개의 실수출 대수(313대 기준)는 갱신하지 않았다.
3. **신규 클러스터 출품 탐색 결과**: 루트의 `AAA_신규클러스터_출품차량_탐색결과_2026-11-28.csv` (규제 통과 252건, 판매가격 중앙값 내림차순).
4. **클러스터 재산정 실행 (2026-11-29 02:35 KST).** 수집기의 재맞춤 신호(`crm.watermark` `refit`)로 요청했고 약 40초 만에 끝났다. 하위군 재맞춤 범위는 최근 180일 출품 65,253대(노드 1,158 · 군집 2,645). 활성 하위군은 3,256 → 3,436개, 차종·세대 노드는 1,663 → 1,703개. 신규 52개 중 34개 클러스터에 출품 181대(일치 247건, 경매일 12-01 ~ 12-02)가 배정됐고, 사전 탐색 결과(252건 · 34개)와 거의 같다.

## 3.7 추가 결정 (소유자 2026-11-29)

1. **신뢰도 등급 구간 확정.** 집계 단위는 국가 × [차종·세대 > 하위군 > W > D] 노드이고, S(사고)는 표본이 부족해 등급 단위에서 뺀다(가감 표시로만 사용).

   | 등급 | 같은 노드의 판매가격 실측 대수 |
   | :---: | :---: |
   | 높음 | 10대 이상 |
   | 보통 | 5 ~ 9대 |
   | 낮음 | 2 ~ 4대 |
   | 참고 | 1대 |

   대수가 부족하면 하위군 → 차종·세대 순으로 올려 집계한다.
2. **기존 클러스터 168개의 실수출 대수 갱신.** 수출신고 확인 515대 기준으로 54개를 고쳤다(증가 36 · 감소 9 · 0대 9, 나머지 114개는 그대로). 168개의 대수 합은 313 → 436대이고, 신규 52개(79대)와 합쳐 활성 220개의 합이 515대와 일치한다. 이름 끝의 「N대」와 메모도 함께 고쳤다. 같은 국가 · W · D 를 쓰는 `#1095`(3008) · `#1096`(5008)은 차종으로 나눠 2대 · 1대. 0대가 된 9개(`#999` `#1022` `#1040` `#1080` `#1098` `#1105` `#1111` `#1112` `#1118`)는 `ACTIVE` 로 남겨 두었다.
3. **과테말라 · 코스타리카의 판매가격.** 수출 신고 금액은 실제 금액이 맞다(소유자 확인). 다른 나라보다 원가 대비 차이가 크게 보인 것은 정비 비용 · 상품화 비용 추가분이 원가에 계상되지 않았기 때문이다.
4. **클러스터 추천 마킹(운영 반영 2026-11-29).** `crm.mark` 출처 `CGROUP`(마이그레이션 V116): 헤이딜러는 접속할 때마다 마감 임박 차를 관심 등록하고 다음 접속에 선택가를 확인(시범 상한 동시 3대), 경매장 3사는 등록 클러스터의 확정 구성원인 예정 출품을 마킹(관심 등록 없음). 마킹 수명: 낙찰 · 출품 취소 · 철회 · 만료 · 실패면 경매 종료 뒤 내리고 유찰만 유지. 상세는 `AUTO_AUCTION_ANALYSIS/cloud/README.md`.

---

# Part 4. 결정 기록 (소유자 2026-11-29, 위 권장안 표보다 우선)

## 4.1 Part 1

| # | 결정 | 메모 |
| :---: | :--- | :--- |
| P1-Q1 | **(가) 권장안 수용 — 클러스터 목록 · 차량 리스트 모두 X5**(사유 설명 뒤 확정) | 아래 §4.3. RabbitMQ 확장(안 C)은 제외 |
| P1-Q2 | 권장 수용 | 범위는 그 뒤 운영 상태로 읽는다: 등록 활성 클러스터 211개(11-29 0대 9개 삭제 뒤, 실수출 합 515대). 신규 52개(`#1309~#1360`)가 이미 515대 기반 W>D 조합을 등록했으므로 「미등록 W>D 노드」 통합분은 따로 없다 |
| P1-Q3 | 권장 수용 + **유찰은 마킹된 차량의 재출품으로 한정** | 유찰(`passed`) 차량은 마킹이 있고 재출품된 경우에만 리스트에 넣는다. 예정 · 진행 중 출품과 헤이딜러 기본 포함은 권장안 그대로 |
| P1-Q4 | **RATIO · H2 두 예측가 중 예측 오차가 낮은 쪽의 예측가를 반환** | 권장안(H2 고정)을 바꿈. 어느 쪽 오차가 낮은지의 판정 단위(전체 · 경매장 · 비교 단계)는 구현 때 정해 확인받는다. 헤이딜러는 RATIO 가 없어 H2. 고객 메시지에는 CRM 제시가만 나가는 것은 그대로 |
| P1-Q5 | 권장 수용 | 「문의·검색」 탭 전용 뷰 + 「대화」 탭 국적 클릭 연결 |

## 4.2 Part 2

P2-Q1 ~ P2-Q5 모두 권장 수용: 인쿼리 단위 `SG-INQ-<inquiry_id>` 기본(+ 고객 단위 지원) · NATS `CUS` `crm.segment` 단일 원장 직결 · 국가별 추천 클러스터 자동 연결 · 가격 평가는 예측 낙찰가 우선(P1-Q4 결정에 따라 RATIO · H2 중 오차 낮은 쪽) · 화면 검토 뒤 원클릭 승인 기본(+ `autoPublish` 옵션).

## 4.3 P1-Q1 — X5 를 권장한 사유

1. **X5 는 MQ 가 아니다.** 등록부 `channels/aaa.x5.yaml` 의 전송은 `https`(VPC 안 8095, 서비스 계정 ID 토큰)이고 RabbitMQ 를 거치지 않는다. RabbitMQ 폐기(`vector.search` 가 `legacy_transport: rabbitmq` → NATS `rpc.aaa.vector.search` 로 이전 중)와 무관하게 남는 통로다. 안 C(RabbitMQ `X2 → X3` 확장)는 폐기 예정이므로 제외한다.
2. **요청의 성격이 조회다.** 「이 국가 · 이 클러스터의 지금 출품」은 매개변수(국가 · 클러스터 · 헤이딜러 포함 여부)를 받아 그 시각의 출품 창과 통관 규제 판정을 계산해 돌려주는 요청-응답이다. NATS 원장(`NRM` · `CUS`)은 개체의 최신 상태를 복제하는 길이라, 분 단위로 바뀌는 출품 리스트를 원장에 싣는 것은 맞지 않는다.
3. **크기.** 정규화 차량 리스트는 한 번에 수백 행이다. X5 채널 한도는 262,144바이트이고, NATS 요청 원장(`req.stream`)은 4,096바이트다.
4. **이미 열려 있다.** 방화벽 · 인증 · CRM 쪽 호출 코드 · AAA 쪽 읽기 계정(`g9_x5`)이 운영 중이라 끝점 2개 추가로 끝난다.

**NATS 로 갈 수 있는 부분:** 클러스터 목록(211개, 작고 자주 안 바뀜)은 `NRM` 원장에 싣는 것이 구조상 맞다(지금 `NRM` 은 하위군만 발행 — §1.1 G1). 출품 리스트까지 NATS 로 통일하려면 `vector.search` 처럼 NATS rpc 주제(`rpc.aaa.cluster.lots` 등)를 새로 등록해야 하고 응답 크기 한도를 따로 정해야 한다.

**선택지:** (가) 목록 · 리스트 모두 X5 — 권장, 가장 빠름 (나) 목록은 NATS `NRM`, 리스트는 X5 (다) 둘 다 NATS(rpc 주제 신설). → **소유자 확정: (가)**

