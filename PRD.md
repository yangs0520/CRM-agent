# PRD — 언어 입력 기반 AUTO AUCTION ANALYSIS 검색 연동 (T 블록 · VECTORBOOK v6)

| 항목 | 내용 |
| --- | --- |
| 문서 | PRD v0.2 (검토 요청) |
| 작성일 | 2026-10-10 |
| 대상 | 고객 · CRM-agent (`yangs0520/CRM-agent`) · AUTO AUCTION ANALYSIS (G9AUTO 수집기·인코더, 중고차 벡터북 v6) |
| 기준 규격 | 중고차 벡터북 v6.0.0 (2026-10-04) — `used_car_vector_codebook_v6.json` (layout_sha256 `7de872234ea9b830…`), `VECTORBOOK_v6.md` |
| 등급 | 내부 매입 검토용 — 외부 공유 금지 (VECTORBOOK v6 등급 승계) |
| 확정 조건 | §12 확인 사항에 답을 받은 뒤 v1.0 으로 확정 |

**변경 이력**

| 버전 | 내용 |
| --- | --- |
| v0.1 | 초안: T 블록 의미 계층 확인, 6단계 파이프라인, 데이터 계약, 수용 기준 |
| v0.2 | 사용자 정의 반영 — 프로세스 [실행 주체 \| 메서드] 6단계, 임베딩 실행 주체 = CRM(§3 D1), 데이터 전송 정의(§3 D2), 문의 파싱 범주 코드 → T 치환 검토 결과(§3 R1) |

## 1. 요약과 프로세스 정의

고객이 보낸 **문자열**을 CRM 이 VECTORBOOK v6 의 **T 블록**(차량 정체성 문장 임베딩, 256차원) 벡터로 바꿔 AUTO AUCTION ANALYSIS 에 검색을 요청하고, AUTO AUCTION ANALYSIS 가 돌려준 벡터 유사도 탐색 결과를 CRM 이 고객에게 전송하는 기능을 정의합니다.

**프로세스 정의** — 표기: 프로세스[실행 주체 | 메서드]

```
고객 | 문자열 입력
  > CRM | EMBEDDING · T block VECTOR 치환
  > CRM | T block 벡터 값 검색 요청
  > AUTO AUCTION ANALYSIS | T block 벡터 유사도 탐색
  > AUTO AUCTION ANALYSIS | 벡터 유사도 탐색 값 반환
  > CRM | 반환 정보 고객 전송
```

| 단계 | 실행 주체 | 메서드 | 입력 | 출력 | 데이터 전송 (§3 D2) |
| --- | --- | --- | --- | --- | --- |
| P1 | 고객 | 문자열 입력 | 문의 문자열 | — | **X1** 고객 → CRM: 문자열 |
| P2 | CRM | EMBEDDING · T block VECTOR 치환 | 정제·청킹한 문자열 | 576 질의 벡터의 T 칸(176–431) | 없음 (CRM 내부) |
| P3 | CRM | T block 벡터 값 검색 요청 | T 벡터 · 필터 | SearchRequest | **X2** CRM → AUTO AUCTION ANALYSIS: T 벡터 값 |
| P4 | AUTO AUCTION ANALYSIS | T block 벡터 유사도 탐색 | SearchRequest | 상위 k lot · 경로 | 없음 (AUTO AUCTION ANALYSIS 내부) |
| P5 | AUTO AUCTION ANALYSIS | 벡터 유사도 탐색 값 반환 | 탐색 결과 | SearchResponse | **X3** AUTO AUCTION ANALYSIS → CRM: 탐색 값 |
| P6 | CRM | 반환 정보 고객 전송 | SearchResponse | 고객 메시지 | **X4** CRM → 고객: 반환 정보 |

## 2. T 블록 의미 계층 — 확인 결과

### 2.1 정의

VECTORBOOK v6 에서 **T 는 Text(텍스트) 블록**입니다. 차 한 대의 정체성·제원 문장을 임베딩한 256차원 벡터이고, 576차원 논리 벡터(블록 순서 V·C·O·T·N·S)의 **176–431 칸**을 차지합니다(규격 §0·§2·§3, `vector.blocks[T]`, `vector.text_block`).

이전 커밋에서 CRM-agent 는 출처 문서가 없어 "T블록"을 CRM 입력을 옮긴 질의(Target) 블록으로 가정했습니다. v6 기준으로 이 가정은 틀렸으며, 이 PRD 부터 T 는 v6 의 Text 블록만을 뜻합니다(§10 조치 참고).

### 2.2 의미 계층 (원천 필드 → 점수)

| 층 | 이름 | 내용 | 규격 근거 |
| --- | --- | --- | --- |
| T-0 | 원천 필드 | 연식 · 제조사 · 모델 · 세부모델 · 엔진·사양 · 등급 · 차종 · 연료 · 변속기 · 구동 · 배기량 · 인승 · 차체 구성 · 영문·수출명(별칭 사전, append-only) | §3, `text_block.serialization_template` |
| T-1 | 정체성 문장 | `{연식}년식 {제조사} {모델} {세부모델} {엔진·사양} {등급}. {차종}, {연료}, {변속기}, {구동}, 배기량 {배기량}cc, {인승}인승{, 차체 구성}. 영문·수출명: {별칭}.` — 값이 없는 구는 통째로 생략. 문장 정규형 `text_key` 는 임베딩 캐시 키(6.0 에서 노드 키 아님) | §3, `graph.layers[6]` |
| T-2 | 임베딩 | `Snowflake/snowflake-arctic-embed-l-v2.0` 공식 int8 ONNX, CLS 풀링, 원본 1,024차원. 문서(lot 문장) 접두 `""`, 질의 접두 `"query: "`. **자체 VM 에서만 실행** — 외부 임베딩 API 금지 | §3, `text_block.model` |
| T-3 | T 블록 벡터 | 앞 256차원 절단(MRL) → L2 정규화 → 576 벡터의 176–431 칸. 물리 저장은 lot 400(T⊕N⊕S) halfvec 안 | §2, `vector.assembly`, `quantization` |
| T-4 | 그래프 연결 | **T 는 그래프 노드가 아님**(6.0: 그래프 = V/C/O, 벡터 = T/N/S). lot(층 6) 은 부모 `node_o` 를 가리키고, W·D·I·C·O 노드에는 구성원 T 평균인 `node_stat.t_centroid`(256) 로만 올라감 — D 노드의 t_centroid 가 "이 VDS 의 이름" | §10, `graph.layers`, `graph.creation_order[7]` |
| T-5 | 점수 기여 | 점수 = Σ w_b²·cos_b ÷ Σ w_b² (두 차 모두 있는 블록만). T 가중치: `search` 1.0(점유 47.6%) · `value` 0.5(7.4%) · `condition` 0.2(1.5%) · `buyer_text` 1.0(100%) | §2, `vector.weight_profiles`, `vector.scoring` |

### 2.3 문서 쪽 T 와 질의 쪽 T

| 구분 | 문서 쪽 T (경매 lot) | 질의 쪽 T (이 PRD 의 문자열 입력) |
| --- | --- | --- |
| 만드는 주체 | AUTO AUCTION ANALYSIS 인코더 | CRM (§3 D1) |
| 입력 | 정규화된 매물 정보로 만든 정체성 문장 1개 | 고객 문자열(자유 문장, 여러 문단 가능) |
| 청킹 | 없음 | 차 1대 문장은 청킹 없이, 긴 입력은 의미 청킹(FR-2.4) |
| 접두 | `""` | `"query: "` |
| 저장 | lot6.vec(400) 의 T 칸, node_stat.t_centroid 집계 | 저장하지 않음(CRM 요청 단위 캐시만) |
| 비교 대상 | — | 먼저 node_stat.t_centroid(I → D → W), 그다음 lot 의 576 가중합 |

### 2.4 T 가 담지 않는 것

- 가격(판매가·시작가·낙찰가·잔가율), 주행거리·사고·성능점검·특이사항(N·S 블록 몫), 지역·판매자·경매장, 차량번호·VIN, 옵션(O 블록 몫), **범주 코드(C 블록 몫, §3 R1)**.
- 특이사항·점검자 의견은 T 에 넣지 않고 별도 "특이사항 벡터"(같은 모델, 256차원, 검색 전용)로 둡니다. 문장 안에서는 결함 유무가 구분되지 않기 때문입니다(측정 유사도 0.97).

### 2.5 규격 안의 불일치 (확인 필요)

6.0 원칙과 다른 5.0 문구가 사전에 남아 있습니다. 이 PRD 는 6.0 원칙(`changes_from_v5_2`, §2 "접두 = 노드 벡터(6.0)", `graph.layers`)을 따릅니다.

| 위치 | 남아 있는 5.0 문구 | 6.0 원칙 |
| --- | --- | --- |
| `graph.node_vector_rule`, MD §10.2 | 접두 T 256 → T⊕V 320 → T⊕V⊕C 392 …, "C 노드 벡터에 T 임베딩이 들어감" | 접두 12·48·64·136·176 = W·D·I·C·O, T 는 어느 노드 벡터에도 없음 |
| `graph.node_id` | "층 = 블록 문자(T/V/C/O), T 의 부모 id = 빈 문자열" | 층 W·D·I·C·O, W 의 부모 = 빈 문자열 |
| `graph.edges[parent]` | node_v → node_t · node_c → node_v | node_d → node_w · node_i → node_d · node_c → node_i · node_o → node_c · lot → node_o |

## 3. 결정 사항과 검토 결과

### D1. 임베딩 실행 주체 = CRM (사용자 정의, v0.2 확정)

**v0.1 에서 공용 임베딩 서비스를 권장했던 이유.** 위험은 하나였습니다. 질의 T 와 lot T 가 다른 배포본에서 만들어지면 같은 공간이라는 보장이 깨질 수 있습니다.

- 같은 모델이라도 ONNX 파일·토크나이저·onnxruntime 버전·풀링·MRL 절단·정규화 중 하나만 달라도 벡터가 달라집니다. 규격도 int8 ONNX 에 배치·패딩에 따른 미세 차이가 있다고 적고 있습니다(`graph.node_id`).
- 규격은 임베딩 모델이 바뀌면 lot 전량 재계산을 요구합니다(`governance.reindex_trigger`). CRM 만 먼저 올리면 오류 없이 검색 품질만 조용히 떨어집니다.
- 모델 파일이 약 570MB 이고, 같은 문장은 한 번만 임베딩한다는 규격 원칙(캐시)을 한곳에서 지키기 쉽습니다.

**CRM 직접 임베딩의 장점.** 고객 문자열이 CRM 밖으로 나가지 않고 T 벡터 값만 전송됩니다. AUTO AUCTION ANALYSIS 는 고객 원문을 보지 않아 정보 경계가 단순해집니다. 검색 API 도 벡터 전용으로 유지됩니다.

**결정.** 사용자 정의대로 CRM 이 EMBEDDING 과 T 치환을 실행합니다. v0.1 의 위험은 아래 안전장치로 막습니다(FR-2.5~2.8, AC-1·AC-10).

1. CRM 임베더는 인코더와 같은 모델 파일·토크나이저·런타임 버전을 SHA256 으로 고정합니다.
2. 임베더 지문(`embedder_fingerprint`)을 모든 검색 요청에 넣고, AUTO AUCTION ANALYSIS 는 자기 인코더 지문과 다르면 검색하지 않습니다(`409 EMBEDDER_MISMATCH`).
3. 인코더가 만든 기준 문장·기준 벡터 세트(골든 세트)로 CRM 임베더를 배포 전 검증합니다.
4. 모델을 올릴 때는 인코더 재색인과 CRM 임베더 교체를 같은 버전으로 묶어 함께 배포합니다.

### D2. 데이터 전송의 정의 (사용자 정의, v0.2 확정)

**데이터 전송 = 다른 객체(고객 | CRM | AUTO AUCTION ANALYSIS)에 데이터 값을 전송하는 것.** 같은 객체 안의 처리(P2, P4)는 데이터 전송이 아닙니다. 이 프로세스의 데이터 전송은 4개입니다.

| 전송 | 보내는 객체 → 받는 객체 | 데이터 값 | 계약 |
| --- | --- | --- | --- |
| X1 | 고객 → CRM | 문의 문자열 (+ 채널·시각) | §8.1 |
| X2 | CRM → AUTO AUCTION ANALYSIS | T 블록 벡터 값 · 필터 · 버전 지문 (고객 원문 없음) | §8.2 |
| X3 | AUTO AUCTION ANALYSIS → CRM | 벡터 유사도 탐색 값 (상위 k lot · 점수 · 경로 · 가격 상태) | §8.3 |
| X4 | CRM → 고객 | 반환 정보 중 고객 전송 가능 필드만 | §8.4 |

### R1. 검토 결과 — "문의에서 파싱한 범주 코드 > T block VECTOR 치환"

**결론: 범주 코드를 T 칸(176–431)에 직접 넣는 것은 권장하지 않습니다.** 범주 코드는 C 칸(64–135)에 치환하고, T 칸에는 문자열 임베딩만 둡니다.

**T 칸에 넣지 않는 이유**

1. T 칸의 256개 값은 문장 임베딩 좌표입니다. 범주 코드 값을 섞으면 lot 의 T 와 코사인을 비교하는 의미가 사라집니다.
2. 코드북 배치는 범주 코드 자리를 C 블록(64–135, 11개 필드)으로 정해 두었습니다. T 칸에 코드를 쓰면 layout 지문으로 보장하는 같은 공간 계약을 어깁니다.
3. 가중치 프로필은 T 와 C 의 몫을 따로 정합니다. 코드를 T 에 섞으면 몫을 조정할 수 없고 같은 정보가 두 번 반영됩니다.

**권장 방식 — 파싱 결과를 세 갈래로 나눔**

| 파싱 결과 | 치환 위치 | 예 | 효과 |
| --- | --- | --- | --- |
| 범주 코드 | **C 칸(64–135)**, `search` 프로필 | 쏘렌토 디젤 → `BT_SUV_M`, `FU_DSL` | T 와 C 만 있을 때 C 몫 26.5%(`search` w² 기준). Graph RAG 2단계에서 t_centroid 로 찾은 V 노드 아래 C 노드를 고를 때 직접 쓰임 |
| 수치 조건 | **필터**(벡터 아님) | 예산 2,500만원 · 2019년 이상 · 10만km 이하 | 벡터 검색 전에 후보를 거름(`filters.filter_first_rule`) |
| 문자열 자체 | **T 칸(176–431)** | 원문, `"query: "` 접두 | 정체성·뉘앙스·별칭(영문 수출명) 매칭 |

**C 칸 치환의 조건 (확인 필요)**

- 문의는 보통 11개 C 필드 중 일부(차체·연료·변속기)만 줍니다. 빈 필드는 0 + 마스크로 두고, 여러 값을 허용하면(쏘렌토 또는 싼타페) 같은 필드 안에서 나눠 표시합니다. AUTO AUCTION ANALYSIS 가 부분 C 질의 채점을 지원하는지 확인해야 합니다.
- HNSW 후보 생성은 lot 400(T·N·S) 에서 하므로 C 는 후보 생성에는 쓰이지 않고 최종 576 채점과 Graph RAG 의 C 노드 선택에 쓰입니다. 후보 수가 너무 적으면 C 가 맞는 lot 을 놓칠 수 있어 후보 수를 넉넉히 둡니다(규격 운영 예: 후보 200대).
- 코드 매핑은 코드북 정규화 규칙(수집기와 같은 코드표, `governance.codebook_role`)을 따라야 하므로 CRM 파서의 출력값을 코드북 코드로 바꾸는 표가 필요합니다.

**보조 실험 — 직렬화 T.** 파싱한 필드를 v6 정체성 문장 틀(T-1)에 채워 임베딩하면 lot 문장과 같은 모양의 T 를 얻습니다. 다국어 문의를 한국어 틀로 정규화하는 효과가 있지만, 파싱 오류가 그대로 전파되고 원문 뉘앙스를 잃습니다. 원문 T 를 대체하지 않고 비교 실험(§11 P2)으로만 둡니다.

**측정 계획.** 해외 바이어 문의 24개 평가 세트로 네 가지를 비교합니다: ① T 만(`buyer_text`) ② T + C(`search`) ③ 직렬화 T ④ ①과 ③의 RRF. 상위 10 차종 정확도가 0.96 이상이면서 가장 높은 안을 채택합니다(AC-4).

## 4. 배경과 문제

- **CRM-agent 현재**: 고객 프로파일링(METHOD 1~4)을 위해 자체 54차원 특징 공간(md5 해싱 텍스트 포함)과 샘플 경매 데이터로 동작합니다. 이 공간은 v6 576 공간과 비교할 수 없습니다.
- **AUTO AUCTION ANALYSIS v6**: 텍스트 입력 검색(Graph RAG)이 규격으로 정의되어 있으나 상태는 "6.0 사전 규격 — 구현은 enc-2.x `search` 명령"입니다(§10.4b).
- **문제**: 바이어 문의는 CRM 으로 들어오는데, 실제 경매 lot 과 맞추는 검색은 v6 공간에서만 정확합니다. 두 시스템을 잇는 전송 규약과 T 블록 정의가 없습니다.

## 5. 목표와 비목표

**목표**

- G1. 고객 문자열을 CRM 이 v6 T 블록 벡터로 바꿔 AUTO AUCTION ANALYSIS 에 검색을 요청한다.
- G2. 벡터 유사도 탐색 값을 CRM 이 받아 고객 전송(METHOD 3)과 피드백(METHOD 4)에 쓴다.
- G3. CRM 의 질의 T 는 인코더의 lot T 와 같은 모델·런타임·정규화로 만들어 같은 공간에서 비교된다(§3 D1).
- G4. 고객 원문은 CRM 밖으로 나가지 않고, 고객에게는 내부 평가값이 전송되지 않는다.
- G5. 코드북 버전·layout_sha256·임베더 지문이 다르면 검색하지 않는다(재현성).

**비목표**

- VECTORBOOK v6 사전·블록 배치·가중치 적합(`fit_weights`) 변경.
- 수집기·인코더 내부 구현(RAW 원장 → 정규화 원장), VIN 해석 학습.
- CRM 쪽 고객 프로파일링(METHOD 1)과 고객 클러스터 매칭(METHOD 2) 방식 변경.
- 시세 추정 모형(시작가 × 이웃 비율) 변경.

## 6. 사용자와 시나리오

| 사용자 | 필요 |
| --- | --- |
| 해외 딜러·바이어 (고객) | 자기 말로 쓴 문의에 맞는 경매 차량을 받는다 |
| 영업 담당자 | 문의·메모·사양서를 넣으면 근거(경로·비교 블록)와 함께 후보 lot 을 본다 |
| CRM-agent 운영자 | 검색 품질·지연·실패를 모니터링하고 코드북·임베더 버전 변경에 대응한다 |

| 시나리오 | 입력 예 | 흐름 |
| --- | --- | --- |
| S1 단문 문의 | "Sorento diesel 2019+ under 100,000 km, budget 2500만원, 3 units Almaty" | 청킹 없음 → T 1개 → 검색 → 상위 10 → 고객 전송 |
| S2 한국어 문의 | "쏘렌토 디젤 2019년식 이상 주행 10만km 이하 예산 2500만원 3대" | S1 과 같음, 수치 조건은 필터로 |
| S3 긴 문서 | 바이어 이메일 스레드·사양 요청서(여러 차종) | 의미 청킹 → 청크마다 T → 청크별 검색 → RRF 융합 |
| S4 영업 메모 | "카자흐 바이어 C002, 팰리세이드급 SUV 선호, 사고 이력 없는 차만" | T 검색 + buyer_preferences 필터(침수·사고) |
| S5 VIN 언급 | 문서에 VIN 이 있음 | 청크 머리말에 VIN 1~11 자리만, 12~17 자리·차량번호 제거 |

## 7. 기능 요구사항 — 프로세스 단계별

우선순위: P0 = 첫 출시 필수, P1 = 첫 출시 목표, P2 = 후속.

### P1 · 고객 | 문자열 입력 (전송 X1)

| ID | 요구사항 | 우선 | 근거 |
| --- | --- | --- | --- |
| FR-1.1 | 입력 채널: 이메일·WhatsApp·웹 폼·CRM 문의 등록·영업 메모·문서(텍스트 추출본)를 받는다 | P0 | §10.4b input |
| FR-1.2 | X1 으로 받은 문자열은 원문 그대로 CRM 원장에 보관하고, 검색 경로에는 정제본만 쓴다 | P0 | — |
| FR-1.3 | 수신 즉시 고객·채널·수신 시각·문의 id 를 붙인다 | P0 | — |

### P2 · CRM | EMBEDDING · T block VECTOR 치환

| ID | 요구사항 | 우선 | 근거 |
| --- | --- | --- | --- |
| FR-2.1 | 개인정보 제거: 차량번호·소유자 정보·연락처를 지운다. VIN 은 1~11 자리만 남기고 12~17 자리는 지운다 | P0 | §10.4b chunking |
| FR-2.2 | 차 1대를 말하는 단문(512 토큰 이하, 문단 1개)은 청킹하지 않는다 | P0 | §10.4b input |
| FR-2.3 | 각 청크 앞에 문맥 머리말(출처·날짜·VIN 1~11·절 이름)을 붙인다 | P1 | §10.4b chunking |
| FR-2.4 | 긴 입력은 구조(절·표·서식 칸) 우선 의미 청킹 → 인접 청크 임베딩 코사인 하위 25% 를 경계 보조로 → 512 토큰 상한 · 오버랩 10~15%(64~77 토큰, 문장 경계) · 최소 64 토큰(짧으면 앞 청크에 붙임) | P1 | §10.4b chunking |
| FR-2.5 | **CRM 이 임베딩을 실행한다.** 모델 `Snowflake/snowflake-arctic-embed-l-v2.0` 공식 int8 ONNX(`onnx/model_int8.onnx`), CLS(sentence_embedding) 출력, 질의 접두 `"query: "`, 1,024차원 중 앞 256차원(MRL) → L2 정규화 | P0 | §3, `text_block` |
| FR-2.6 | CRM 임베더는 회사 자체 VM 에서만 실행하고 외부 임베딩 API 호출은 egress 정책으로 막는다 | P0 | §3 |
| FR-2.7 | 임베더 지문 = SHA256(ONNX 모델 파일 · 토크나이저 파일 · onnxruntime 버전 · 접두 · 풀링 · MRL 차원 · 정규화). 인코더와 같은 값을 쓰고 모든 X2 에 넣는다 | P0 | §3 D1 |
| FR-2.8 | 배포 전 골든 세트(인코더가 만든 기준 문장·기준 T 벡터)로 검증하고, 기준을 못 넘으면 배포하지 않는다(AC-1) | P0 | §3 D1 |
| FR-2.9 | 576 질의 벡터를 V·C·O·T·N·S 순서로 정의하고 **T 칸(176–431)에 청크 임베딩을 치환**한다. 값이 없는 블록은 0 벡터 + 블록 결측 비트로 둔다 | P0 | §2, `vector.assembly`, `missing_policy` |
| FR-2.10 | 치환 전 검증: 차원 256, 유한값, L2 노름 1 ± 1e-3 | P0 | — |
| FR-2.11 | 같은 정규화 텍스트는 다시 임베딩하지 않는다(텍스트 해시 + 임베더 지문 → 벡터 캐시) | P1 | §10.1 "같은 문장은 임베딩 1회" |
| FR-2.12 | 문의를 구조 파싱(현행 규칙 파서)해 **수치 조건은 필터**로 만든다. 예산은 만원 단위로 환산(KRW ÷ 10,000, USD 는 환율 설정으로 KRW 환산 후) | P1 | `filters.filter_first_rule` |
| FR-2.13 | 파싱한 **범주 코드는 T 칸이 아니라 C 칸(64–135)에 치환**하고 프로필을 `search` 로 바꾼다. 코드북 코드 매핑 표와 §3 R1 측정 결과가 나온 뒤에 켠다 | P2 | §3 R1 |
| FR-2.14 | 외부 LLM 파싱(Claude)은 기본 꺼짐을 유지하고, 켤 때는 §12 Q3 승인 후에만 쓴다 | P0 | §3 자체 VM 원칙 |

### P3 · CRM | T block 벡터 값 검색 요청 (전송 X2)

| ID | 요구사항 | 우선 | 근거 |
| --- | --- | --- | --- |
| FR-3.1 | X2 는 T 벡터 값·청크 메타데이터·필터·버전 지문만 보낸다. **고객 원문 문자열은 보내지 않는다** | P0 | §3 D1·D2 |
| FR-3.2 | 요청에 코드북 버전·layout_sha256·공간 ID·임베더 지문을 넣는다 | P0 | 거버넌스 version_rule, §3 D1 |
| FR-3.3 | 블록 가중치는 CRM 이 곱하지 않는다. 프로필 이름만 보내고(`buyer_text` 기본) 서버가 `weights.active` 또는 프로필 사전값을 적용한다 | P0 | `weights.policy` |
| FR-3.4 | 전송 구간은 같은 VPC 내부망, TLS, 서비스 계정 토큰 인증으로 한정한다 | P0 | §3 자체 VM 원칙 |
| FR-3.5 | `request_id` 로 멱등 처리, 타임아웃 후 1회 재시도(같은 `request_id`) | P1 | — |
| FR-3.6 | 검색 메서드 노출 형태는 내부 HTTP JSON `POST /v6/search/text` 를 제안한다(§12 Q4) | P0 | §10.4b status |

### P4 · AUTO AUCTION ANALYSIS | T block 벡터 유사도 탐색

| ID | 요구사항 | 우선 | 근거 |
| --- | --- | --- | --- |
| FR-4.1 | 코드북 버전·layout_sha256 이 다르면 `409 CODEBOOK_MISMATCH`, 임베더 지문이 다르면 `409 EMBEDDER_MISMATCH` 로 탐색하지 않는다 | P0 | §3 D1, 거버넌스 |
| FR-4.2 | 필터는 벡터 탐색 전에 적용한다: 가격·연식·지역 같은 선택도 높은 조건, `hard_exclude`(전손 침수 유, VIN 불량), 요청한 `buyer_preferences` | P0 | `filters` |
| FR-4.3 | Graph RAG: ① 청크 T ↔ node_stat.t_centroid(I → D → W) 코사인 상위 노드 ② 그 노드 아래 C 노드(V 좌표에 대응하는 C 우선) → O → lot 수집(kmin 5 사다리) ③ 전체 HNSW(lot 400) 상위 B 와 합쳐 576 가중합으로 정확 채점 → 상위 k | P0 | §10.4, §10.4b |
| FR-4.4 | 기본값 k = 10, kmin = 5, B = 20. B ≥ 20 이면 전체 kNN 과 같은 결과(동일성 게이트), B ≤ 10 은 유의하게 나쁨. C 칸이 있는 질의는 후보 수를 넉넉히(규격 운영 예 200) | P0 | §10.4, §15.6, `vector.scoring` |
| FR-4.5 | 청크가 여럿이면 청크별 결과를 역순위 융합(RRF)으로 합친다. RRF 상수는 응답에 기록한다(제안 60) | P1 | §10.4b graph_rag 4 |
| FR-4.6 | t_centroid 가 없는 노드(구성원 0)는 건너뛰고 전체 HNSW 로 내려간다. VIN 없는 lot 은 사다리 1~3 을 건너뛴다 | P0 | `graph.query.fallback` |

### P5 · AUTO AUCTION ANALYSIS | 벡터 유사도 탐색 값 반환 (전송 X3)

| ID | 요구사항 | 우선 | 근거 |
| --- | --- | --- | --- |
| FR-5.1 | 결과마다 lot_key · 순위 · 점수 · 블록별 cos · 사용 블록 · 경로(W → D → I → C → O 노드 id) · 사다리 단계(같은 I/D/W/전체) · 매칭 청크 · 매물 표시 정보 · 가격 상태를 돌려준다 | P0 | `graph.query.explanation` |
| FR-5.2 | 가격 상태는 `낙찰가 \| 실거래가 \| 거래 가격 없음` 중 하나로, 추정값을 실제 가격처럼 쓰지 않는다 | P0 | §12 actual_price |
| FR-5.3 | 응답 필드를 **내부 전용**과 **고객 전송 가능**으로 표시한다(§8.3). 예측 시세·점수·경로·비교 사례는 내부 전용 | P0 | 등급 "외부 공유 금지" |
| FR-5.4 | 결과가 0건이면 이유(필터로 0건 · 유사도 미달 · 버전 불일치)를 돌려준다 | P1 | — |
| FR-5.5 | 응답에 적용한 가중치 출처(prior · active)와 지연 시간을 넣는다 | P1 | `weights` |

### P6 · CRM | 반환 정보 고객 전송 (전송 X4)

| ID | 요구사항 | 우선 | 근거 |
| --- | --- | --- | --- |
| FR-6.1 | CRM 은 X3 결과를 METHOD 3 에 넘겨 고객 클러스터 전송을 만든다. 메시지에는 **고객 전송 가능 필드만** 쓴다(§8.4) | P0 | FR-5.3 |
| FR-6.2 | 전송 기록(dispatch)에 lot_key 목록과 X2 의 `request_id` 를 남긴다 | P0 | — |
| FR-6.3 | METHOD 4 피드백 이벤트에 `lot_key` 를 기록한다. 이 신호(문의 반응)는 v6 가중치 적합(실제 가격 잔차 전용)에 넣지 않는다 | P0 | `weights.policy`, §12.1 |
| FR-6.4 | 결과 0건이면 고객에게 보내지 않고 영업 담당자에게 알린다. CRM 완화 검색 결과는 내부 표시용으로만 쓴다 | P1 | — |
| FR-6.5 | CRM 은 X2·X3 요약(지연, 후보 수, 사다리 단계 비율, 결과 수)을 METHOD 4 보고서에 붙인다 | P1 | §10.5 evaluation |

## 8. 데이터 계약 (초안)

### 8.1 X1 · 고객 → CRM

| 필드 | 내용 |
| --- | --- |
| `channel` | email · whatsapp · web · memo · document |
| `customer_ref` | 고객 식별자(CRM 이 매칭) |
| `text` | 문의 문자열 원문 |
| `received_at` | 수신 시각(UTC) |
| `attachments` | 문서의 텍스트 추출본(선택) |

### 8.2 X2 · CRM → AUTO AUCTION ANALYSIS (SearchRequest)

```json
{
  "request_id": "b2f6c0a4-6a43-4d6e-9d0f-2d5a7d1e9c11",
  "codebook": { "version": "6.0.0", "layout_sha256": "7de872234ea9b8307dad1cd0d2493cc6b3709be4a6435e2d0049f30b35e20e82", "space_id": "auction-v5-576" },
  "embedder": { "model": "Snowflake/snowflake-arctic-embed-l-v2.0", "runtime": "onnx-int8", "prefix": "query: ", "projection": "mrl-256-l2", "fingerprint": "sha256:…" },
  "origin": { "system": "crm-agent", "customer_id": "C002", "inquiry_id": "Q0066", "channel": "email" },
  "profile": "buyer_text",
  "chunks": [
    {
      "chunk_id": "c1",
      "header": { "source": "email", "date": "2026-10-10", "section": "body", "vin11": null },
      "tokens": 41,
      "t_block": { "dim": 256, "dtype": "float32", "values": [0.0123, -0.0456] }
    }
  ],
  "c_block": null,
  "blocks_present": ["T"],
  "filters": {
    "price_max_manwon": 2500, "year_min": 2018, "mileage_max_km": 100000,
    "buyer_preferences": ["침수 이력 없음"], "hard_exclude": "default"
  },
  "params": { "k": 10, "kmin": 5, "beam_b": 20, "rrf_k": 60 },
  "return": { "path": true, "block_scores": true, "comparables": false }
}
```

- `t_block.values` 는 실제로 256개 값이며, 576 질의 벡터의 176–431 칸에 그대로 치환됩니다. 고객 원문은 들어가지 않습니다(FR-3.1).
- `c_block` 은 FR-2.13 을 켤 때만 `{ "codes": ["BT_SUV_M", "FU_DSL"] }` 처럼 코드북 코드로 보내고 `blocks_present` 에 `C` 를 더합니다.
- 가중치는 보내지 않습니다(FR-3.3).

### 8.3 X3 · AUTO AUCTION ANALYSIS → CRM (SearchResponse)

```json
{
  "request_id": "b2f6c0a4-6a43-4d6e-9d0f-2d5a7d1e9c11",
  "codebook": { "version": "6.0.0", "layout_sha256": "7de872234ea9b830…", "space_id": "auction-v5-576" },
  "weights": { "profile": "buyer_text", "source": "prior", "values": { "T": 1.0, "V": 0.0, "C": 0.0, "O": 0.0, "N": 0.0, "S": 0.0 } },
  "results": [
    {
      "rank": 1, "lot_key": "glovis:2026-10-12:5744",
      "score": 0.812, "rrf_score": 0.0164, "block_cos": { "T": 0.812 }, "blocks_used": ["T"],
      "path": { "w": "…", "d": "…", "i": "…", "c": "…", "o": "…" }, "ladder": "D",
      "matched_chunks": ["c1"], "t_centroid_cos": { "I": 0.77, "D": 0.84, "W": 0.61 },
      "listing": { "year": 2021, "maker": "기아", "model": "모하비", "fuel": "FU_DSL", "mileage_km": 97300, "auction_house": "glovis", "lot_no": "5744", "auction_date": "2026-10-12" },
      "price": { "status": "거래 가격 없음", "start_price_manwon": 2330, "estimate_manwon": 2410 },
      "flags": ["is_imputed"]
    }
  ],
  "diagnostics": { "chunks": 1, "candidates": 176, "ladder_share": { "I": 0.13, "D": 0.25, "W": 0.57, "all": 0.05 }, "filters_applied": ["price_max", "year_min", "mileage_max", "hard_exclude"], "latency_ms": { "graph": 0, "hnsw": 0, "rescore": 0 } }
}
```

| 필드 | 공개 범위 |
| --- | --- |
| `listing` (연식·제조사·모델·연료·주행·경매장·출품번호·경매일) | 고객 전송 가능 |
| `price.start_price_manwon` | 경매장 공개 정보일 때만 고객 전송 가능(§12 Q5) |
| `score` · `block_cos` · `path` · `ladder` · `t_centroid_cos` · `price.estimate_manwon` · `flags` · `diagnostics` · `weights` | 내부 전용 |

### 8.4 X4 · CRM → 고객

| 필드 | 내용 |
| --- | --- |
| 수신자 | 문의 고객 + 같은 고객 profiling cluster 의 유사 멤버(METHOD 3 규칙) |
| 채널 · 언어 | 고객 선호 채널·언어 |
| 차량 목록 | 결과별 `listing` 필드만, 순위 순 |
| 금지 | 내부 전용 필드 전부(점수·경로·예측 시세·플래그·가중치) |

### 8.5 오류

| 코드 | 상황 | CRM 동작 |
| --- | --- | --- |
| `400 INVALID_T_BLOCK` | 차원·노름·유한값 검증 실패 | 재임베딩 후 1회 재시도, 실패 시 운영 알림 |
| `409 CODEBOOK_MISMATCH` | 코드북 버전·layout_sha256 불일치 | 검색 중단, 운영 알림(재배포 필요) |
| `409 EMBEDDER_MISMATCH` | CRM 임베더 지문이 인코더와 다름 | 검색 중단, 운영 알림(임베더 교체 필요) |
| `422 EMPTY_AFTER_FILTER` | 필터로 후보 0건 | FR-6.4 |
| `503 UNAVAILABLE` · `504 TIMEOUT` | 탐색 서비스 장애 | 같은 `request_id` 로 1회 재시도, 이후 대기열 |

## 9. 비기능 요구사항

| 영역 | 요구사항 |
| --- | --- |
| 보안·개인정보 | 외부 임베딩 API 금지(egress 차단), 고객 원문은 CRM 밖으로 미전송, 차량번호·소유자 정보 미전송, VIN 은 1~11 자리만, 로그에 원문 저장 금지(해시만), 등급 "내부 매입 검토용" 필드의 고객 노출 금지 |
| 재현성 | 요청·응답에 코드북 버전·layout_sha256·공간 ID·임베더 지문·가중치 출처를 남긴다. 임베딩 모델·T 투영 방식이 바뀌면 lot 전량 재계산 대상이므로 인코더와 CRM 임베더를 같은 버전으로 함께 올린다(거버넌스 reindex_trigger) |
| 정합성 | 같은 입력 → 같은 순위(RRF 포함 결정적). 질의 T 와 lot T 는 같은 지문의 임베더 |
| 자원 | CRM 임베더는 모델 파일 약 570MB(규격 §3)를 싣는다. 실행 메모리·CPU 는 P0 에서 측정해 기록 |
| 성능(제안 — 측정 후 확정) | 단문 질의 종단 p95 ≤ 2초, 10청크 문서 ≤ 10초, 임베딩 캐시 적중 시 임베딩 생략 |
| 가용성 | 탐색 장애 시 CRM 은 문의를 대기열에 두고 복구 후 재처리. CRM 자체 검색(샘플 공간)은 내부 참고용으로만 |
| 관측 | 요청 수·실패율·지연·결과 0건 비율·사다리 단계 비율·버전 불일치 횟수를 대시보드로 |

## 10. CRM-agent 영향과 현재 구현과의 차이 (PR #1 기준)

| 항목 | 현재 | 요구 | 조치 |
| --- | --- | --- | --- |
| T 블록 의미 | `crm_agent/vectorbook.py` 의 T = CRM 입력 질의 블록(54차원 자체 공간) | T = v6 Text 블록(256차원, 576 의 176–431) | README 정정 완료. CRM 내부 블록 이름을 v6 와 겹치지 않게 바꾼다(예: C → K 클러스터, A → L lot, T → Q 질의) |
| C 블록 이름 | CRM 벡터북 C = 차량 클러스터 블록 | v6 C = 범주 72차원 | 위와 같음 |
| 텍스트 임베딩 | md5 해싱 bag-of-words(`vectorize.py`) | CRM 이 arctic-embed-l-v2.0 int8 · MRL 256 임베더 실행(§3 D1) | `crm_agent/embedding/`(신규) 임베더 + 지문 + 골든 세트 시험. 고객 프로파일링 공간은 유지 |
| AUTO AUCTION ANALYSIS | `crm_agent/auction.py` = 샘플 데이터 위 로컬 클러스터링 | v6 인코더·검색이 기준 | `AuctionAnalysisClient`(신규)로 X2·X3 처리, 로컬 분석은 오프라인·테스트용 대역 |
| 하드 제약 | `check_constraints()` 가 CRM 쪽에서 거름 | v6 필터를 벡터 탐색 전에(filter_first_rule) | 파서 결과 → X2 `filters`(만원 단위), CRM 쪽 재검사는 표시용 |
| 범주 코드 | 파서가 브랜드·차종·연료 문자열을 냄 | 코드북 코드(BT_·FU_·TR_·DR_·MT_)로 C 칸에(P2) | 파서 출력 → 코드북 코드 매핑 표 |
| 외부 LLM 파서 | 선택 기능(`use_llm`, 기본 꺼짐) | 승인 전 사용 금지 | 기본값 유지, §12 Q3 |
| METHOD 3 전송 | 메시지에 가격·연식·주행·경매장 표시 | X4 는 고객 전송 가능 필드만 | 메시지 렌더러가 `listing` 만 읽도록 |
| METHOD 4 피드백 | CRM 차량 id 기준 | `lot_key` 기준, v6 가중치 적합에는 미반영 | 피드백 이벤트에 `lot_key` 추가 |

## 11. 단계별 일정

| 단계 | 범위 | 완료 조건 |
| --- | --- | --- |
| P0 계약·임베더 | §8 스키마 확정, 목 서버, CRM 임베더 패키징, 임베더 지문, 골든 세트 | AC-1·AC-2·AC-3·AC-10 통과, §12 Q1·Q2·Q4 답변 |
| P1 단문 검색 | P1~P6 의 P0 요구사항(`buyer_text`, 청킹 없음) | AC-4~AC-6·AC-9 통과 |
| P2 필터·범주 코드 | FR-2.12 필터, FR-2.13 C 칸 치환, §3 R1 네 가지 비교 측정 | AC-7 통과, R1 채택안 결정 |
| P3 문서 검색 | FR-2.3·2.4 청킹, FR-4.5 RRF | AC-8 통과 |
| P4 운영 | 캐시·대시보드·지연 목표 확정, CRM 내부 블록 이름 변경 | 2주 운영 지표 보고 |

## 12. 확인이 필요한 것

v0.1 의 Q2(임베딩 실행 위치)와 Q3(데이터 전송의 뜻)은 §3 D1·D2 로 확정되어 빠졌습니다.

| # | 질문 | 이 PRD 의 가정 |
| --- | --- | --- |
| Q1 | §2.5 의 5.0 문구(node_vector_rule · node_id · parent 간선 · MD §10.2)를 6.0 기준으로 고치는 것이 맞는지 | 6.0 이 맞음(T 는 노드 아님, 접두 12·48·64·136·176) |
| Q2 | 골든 세트(기준 문장·기준 T 벡터)를 인코더 쪽에서 만들어 줄 수 있는지, 모델 업그레이드 때 CRM 임베더와 함께 배포하는 절차를 누가 맡는지 | 인코더 담당이 골든 세트와 지문을 배포 산출물로 제공 |
| Q3 | 고객 문의 원문을 외부 LLM(Claude)으로 파싱해도 되는지 | 승인 전 금지(규칙 파서만) |
| Q4 | enc-2.x `search` 의 노출 형태: HTTP JSON · CLI · SQL 함수(PostGraphile) 중 무엇인지, 부분 C 질의 채점을 지원하는지 | 내부 HTTP JSON, 부분 C 는 P2 에서 확인 |
| Q5 | 고객에게 보낼 수 있는 필드 범위(시작가 포함 여부) | `listing` 만, 시작가는 공개 정보일 때만 |
| Q6 | §3 R1 권고(범주 코드는 C 칸, T 칸은 문자열 임베딩만)에 동의하는지 | 동의 전제로 FR-2.13 을 P2 에 둠 |
| Q7 | 러시아어·아랍어 등 다른 언어 문의의 품질 기준과 평가 세트 | 한국어·영어 세트로 시작, 다른 언어는 P3 에서 측정 |

## 13. 수용 기준

| ID | 기준 |
| --- | --- |
| AC-1 | 골든 세트의 모든 문장에서 CRM 임베더 T 와 인코더 기준 T 의 코사인 ≥ 0.999 (int8 ONNX 배치·패딩 잡음 허용, 제안값). 미달 시 배포 차단 |
| AC-2 | 모든 X2 의 T 블록이 256차원 · 유한값 · L2 노름 1 ± 1e-3 이고 176–431 칸에 치환된다(계약 시험) |
| AC-3 | 코드북 버전 또는 layout_sha256 이 다르면 결과 없이 `409 CODEBOOK_MISMATCH` |
| AC-4 | 해외 바이어 문의 24개 평가 세트에서 상위 10 차종 정확도 ≥ 0.96 (규격 측정값: 별칭 사전 적용 0.96, T 256 측정 0.971 — 이보다 낮아지면 실패) |
| AC-5 | 사다리 ∪ 전체 상위 B(20) 결과가 전체 kNN 결과와 같다(규격 §15.6 동일성 게이트를 T 질의에도 적용) |
| AC-6 | X2 요청·로그에 고객 원문·차량번호·소유자 정보·VIN 12~17 자리가 없고, 외부 임베딩 API 로 나가는 연결이 0건(egress 시험) |
| AC-7 | 필터 적용 시 결과가 모두 필터를 만족하고(가격은 만원 단위), `hard_exclude` lot 이 결과에 없다. C 칸 치환 시 T 칸 값은 문자열 임베딩과 같다 |
| AC-8 | 여러 청크 입력에서 같은 입력 → 같은 RRF 순위, 청크별 매칭이 `matched_chunks` 로 추적된다 |
| AC-9 | X4 고객 메시지에 내부 전용 필드(§8.3)가 하나도 없다(렌더러 시험) |
| AC-10 | CRM 임베더 지문이 인코더와 다르면 결과 없이 `409 EMBEDDER_MISMATCH` |

## 부록 A. 용어

| 용어 | 뜻 |
| --- | --- |
| AUTO AUCTION ANALYSIS | 이 PRD 에서는 G9AUTO 의 경매 데이터 분석 시스템(수집기 → 인코더 → 정규화 원장, VECTORBOOK v6 공간)을 뜻함. CRM-agent 의 `auction.py` 는 그 로컬 대역 |
| 데이터 전송 | 다른 객체(고객 \| CRM \| AUTO AUCTION ANALYSIS)에 데이터 값을 전송하는 것(§3 D2) |
| T 블록 | v6 Text 블록 — 차량 정체성 문장 임베딩 256차원(176–431) |
| 치환 | 576 질의 벡터의 해당 블록 칸(T: 176–431, C: 64–135)에 값을 넣는 것 |
| 임베더 지문 | CRM·인코더 임베딩 구성의 SHA256 — 같은 공간 보장용 |
| 골든 세트 | 인코더가 만든 기준 문장과 기준 T 벡터 묶음 — CRM 임베더 검증용 |
| t_centroid | 노드(W·D·I·C·O)에 속한 lot 들의 T 평균(256), `node_stat` 에 저장 |
| lot / lot 400 | 출품 차 한 대 / 그 차의 T⊕N⊕S 400차원 저장 벡터 |
| 노드 W·D·I·C·O | VIN WMI(1~3) · VDS(4~8) · VIS(10·11) · 범주 코드 조합 · 옵션 집합 단위의 그래프 노드 |
| 후보 사다리 | 같은 I → 같은 D → 같은 W → 전체 순으로 후보를 넓히는 순서(점수 규칙 아님) |
| 프로필 | 블록 가중치 묶음 — `search` · `value` · `condition` · `buyer_text` |
| RRF | 역순위 융합(Reciprocal Rank Fusion) — 청크별 순위를 합치는 방법 |

## 부록 B. 규격 근거 위치

| 주제 | VECTORBOOK_v6.md | used_car_vector_codebook_v6.json |
| --- | --- | --- |
| 블록 배치·가중치 프로필 | §0, §2 | `vector.blocks`, `vector.weight_profiles`, `weights` |
| T 텍스트 블록 | §3 | `vector.text_block` |
| C 범주 블록 | §4 | `vector.category_block_layout` |
| 그래프 층·노드 | §10.1, §10.2 | `graph.layers`, `graph.creation_order` |
| 질의·후보 사다리 | §10.4, §10.4a | `graph.query` |
| 텍스트 입력 검색(Graph RAG) | §10.4b | `graph.retrieval_text_input` |
| 필터 | §13 | `filters` |
| 동일성 게이트 | §15.6 | `validation_2026_10_04.identity_gate` |
| 거버넌스·버전 | — | `governance` |

---
내부 매입 검토용 — 외부 공유 금지.
