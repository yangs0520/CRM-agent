# AAA 작업 지시 — 출품 창 · 예측 낙찰가 (4판)

| 항목 | 내용 |
| --- | --- |
| 문서 | AAA_LISTING_TASK 4판 (2026-10-26, CRM 키트 0.12.9) — AUTO AUCTION ANALYSIS(이하 AAA) 세션에 넘길 출품 창 · 예측 낙찰가 작업. 1판 · 2판(2026-10-12, 출품 상태 · 회차 인식 · 출품 창 · 예측 낙찰가 — `LIVE_LISTINGS_REVIEW.md` §5)은 저장소 밖 지시문이었고, 3판(2026-10-25, 키트 0.12.8 — 30일 · 진행 중은 조회만)을 이 판이 바꿈 |
| 요청 (원문) | ① "인쿼리 탐색>임의\|고객 요청 * AAA 날짜 미입력시>경매 진행 중 또는 경매 진행 예정(출품 확정 분) 전체 대상 조회" (2026-10-25) · 소유자 답(2026-10-26) "Q168: 경매 진행 중인 차=조회 가능&&고객 제시 가능" · "Q169: 진행 예정 범위=요청 시점 현재 확인 가능한 모든 출품 차량(대상:경매 예정 또는 경매 진행 \| 제외:경매 종료)" · "회차 마감=경매 종료 전 유찰 차량>제시 가능" |
| 계약 | `AAA_SEARCH_CONTRACT.md` 1.3 §8(출품 상태 · 회차 · 출품 창) — 1.3 은 `horizon_days: null`(제한 없음)을 더하고, 진행 중 출품의 제시(Q168)를 적음 |
| 확인한 코드 | AAA 참조 v7.12.18(`f5aca77`, 읽기만) — `encoder/g9_encoder/search_request.py` · `mq_worker.py` · `collector/src/archive.ts` |
| 등급 | 내부 매입 검토용 — 외부 공유 금지 |

## 0. CRM 쪽 (키트 0.12.9 — 끝남)

- 날짜 없는 검색(임의 검색 · 대화의 [탐색] · 실제 문의의 시험 실행)의 X2:

  ```json
  "listing": { "states": ["upcoming", "in_auction", "passed"], "horizon_days": null, "passed_until": "round_close", "dedupe_vis": true }
  ```

  - `horizon_days: null` = **날 제한 없음** — 요청 시점에 확인할 수 있는 모든 예정 출품(Q169). 0.12.8 의 30일 · 설정 `listing_horizon_days` 는 없어짐.
  - **진행 중(`in_auction`) 출품도 제시** — 경매 전과 같은 예측 낙찰가 × 가산(Q168, Q67 을 바꿈). 회차가 마감되면 결과 미확인으로 빠짐.
  - **유찰(`passed`)은 회차 마감(= 경매 종료)까지 희망가로 제시**(Q68 그대로). 마감 뒤에는 빠짐.
- MQ 가 답하지 못할 때의 `norm/` 대신 경로는 오늘 이후 대시보드 날짜를 **모두** 읽음(날 제한 없음, 계약 §8.6). 날짜를 고른 임의 검색은 그날 그대로.

## 1. 지금 AAA 가 하는 것 (v7.12.18)

| # | 사실 | 근거 | 영향 |
| --- | --- | --- | --- |
| A1 | `filters.listing` 을 읽지 않음 — 원장 전체(지난 회차 포함)에서 T 상위 k(10 × 3 = 30) | `search_request.py:89-108`(`load_lots` · `top_by_t`), `:304`(빔), 스키마 사본 `encoder/tests/contracts/SearchRequest.schema.json` 에 `listing` 없음(모르는 칸은 받고 무시) | CRM 이 검색 시각으로 지난 · 진행 중 출품을 걸러 내므로 예정 출품이 적게 남음(k 를 지난 회차가 차지) |
| A2 | `estimate_manwon` 이 늘 null | `search_request.py:228-231` `_price` | MQ 로는 예정 출품이 모두 "적용 가격 없음" — 하나도 제시 못 함 |
| A3 | 목록을 오늘 + 7일까지만 보관 · 정규화 | `collector/src/archive.ts:89-107`(`fwd = 7`) | 날 제한 없이 보내도(0.12.9) 8일째부터는 없음 — "요청 시점에 확인 가능한 모든 출품"(Q169)에 못 미침 |
| A4 | X3 · X5 에 `listing_state` · `round_state` 없음 | 계약 §8.1 · §8.2 | CRM 은 X5 경매일과 18:00 으로 판정(동작은 함) |

## 2. 4판 할 일 (순서대로)

1. **`filters.listing` 구현(계약 §8.3)** — 순위 **전에** SQL 에서: `states` 의 상태만(`upcoming` 은 회차 `scheduled` 이고, `horizon_days` 가 수이면 경매일 ≤ 오늘 + `horizon_days` KST · **null 이면 날 제한 없음**, `in_auction` 은 회차 `open` · 결과 전, `passed` 는 회차가 `closed` 되기 전까지), 낙찰 · 상담체결 · 취소 · 출품취소 · 미확인은 늘 뺌, 상태는 수집기 DB(`auc.auction_result` 최신 판 · `lot_current.status` · `auction_event`)에서 60초 안의 값. `dedupe_vis`: VIS 마다 1대(예정 가까운 날 > 진행 중 > 유찰 최근), VIS 없는 차는 묶지 않음. 칸이 없는 X2 는 지금과 같게.
2. **창 안에서 순위** — W > D > I 빔과 T 상위 k 를 창 · 범위 · 기본 하드 제외를 지난 출품 안에서만(계약 §1.2 "범위 안", 검토 G6). 지난 회차가 k 를 차지하지 않게.
3. **`estimate_manwon` 채움** — X3 `price` · X5 `price` 에 출품 리스트(대시보드)와 같은 예측 시세(만원). 이것이 없으면 예정 출품과 **진행 중 출품**(0.12.9 부터 제시 대상)은 제시되지 않음.
4. **`listing_state` · `state_at` · `round_state` · `round_ends_at`** 를 X3 · X5 에(계약 §8.1 · §8.2) — CRM 은 이미 읽음. **1 과 같은 판에 내기:** CRM 이 진행 중 출품을 '진행 중'으로 보이고(0.12.9 부터 제시 — 승인 전에 낙찰 여부 확인 안내), 회차 마감 뒤의 출품을 가르는 근거가 이 칸이므로, 없으면 CRM 은 X5 경매일 · 18:00 판정으로만 가림.
5. **7일 넘는 목록 (4판부터 필요)** — 소유자 답 Q169 "요청 시점 현재 확인 가능한 모든 출품 차량": `archive.ts` 의 앞쪽 창(`fwd = 7`)을 공개된 모든 회차로 넓히거나, 검색 때 예정 출품을 `auc.*` 에서 바로 읽음. CRM 은 날 제한 없이 보내므로 AAA 가 가진 만큼 나옴.
6. 스키마 사본 `encoder/tests/contracts/SearchRequest.schema.json` 에 `listing` 을 더하고(CRM `packages/contracts/schemas/ListingFilter.schema.json` — `horizon_days` 는 수 또는 null), 아래 시험을 `encoder/tests/` 에.

## 3. 수용 시험 (계약 §8.7 에 더해)

1. `states` 에 `in_auction` 이 있는 X2: 오늘 회차가 개시된 결과 없는 출품이 `in_auction` 으로 나옴(없으면 빠짐).
2. `horizon_days: null`: 목록이 보관된 모든 앞날의 예정 출품이 나오고(수이면 오늘 + 그 날수 안), 지난 회차 출품은 하나도 없음.
3. 결과 30대가 모두 창 안의 출품 — 같은 X2 를 `listing` 없이 보내면 지금(v7.12.18)과 같은 결과.
4. 예측 시세가 있는 예정 출품의 `estimate_manwon` 이 출품 리스트 값과 같음.
5. 같은 VIS 의 오늘 유찰 출품과 3일 뒤 예정 출품 → 예정 출품만.

## 4. 바꾸지 않는 것

- 사진은 탐색 계약에 넣지 않음(D14 4.2 "이 밖의 정보는 반환하지 않습니다"). CRM 은 결과 차마다 X5 `GET /x5/thumbs`(lot_key)로 장수 · 보관 · 추출만 묻습니다(키트 0.12.8, 요청 ⑥) — AAA 쪽 할 일 없음.
- X3 에 경매장 · 출품번호 · 경매일 · 차량번호 · 전체 VIN · `ext_lot_id` 없음(계약 §3.1 그대로).

내부 매입 검토용 — 외부 공유 금지
