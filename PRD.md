# PRD — 언어 입력 기반 AUTO AUCTION ANALYSIS 검색 연동 (T 블록 · VECTORBOOK v6)

| 항목 | 내용 |
| --- | --- |
| 문서 | PRD v0.1 (초안, 검토 요청) |
| 작성일 | 2026-10-10 |
| 대상 | CRM-agent (`yangs0520/CRM-agent`) ↔ AUTO AUCTION ANALYSIS (G9AUTO 수집기·인코더, 중고차 벡터북 v6) |
| 기준 규격 | 중고차 벡터북 v6.0.0 (2026-10-04) — `used_car_vector_codebook_v6.json` (layout_sha256 `7de872234ea9b830…`), `VECTORBOOK_v6.md` |
| 등급 | 내부 매입 검토용 — 외부 공유 금지 (VECTORBOOK v6 등급 승계) |
| 확정 조건 | §11 확인 사항에 답을 받은 뒤 v1.0 으로 확정 |

## 1. 요약

해외 바이어 문의·영업 메모·문서 같은 **언어 입력**을 VECTORBOOK v6 의 **T 블록**(차량 정체성 문장 임베딩, 256차원)으로 바꿔 AUTO AUCTION ANALYSIS 의 텍스트 입력 검색(Graph RAG, 규격 §10.4b)을 호출하고, 그 결과를 CRM-agent 의 METHOD 3(타게팅·전송)과 METHOD 4(피드백)로 돌려주는 기능을 정의합니다.

```
① 언어 입력 값 ──▶ ② 임베딩 ──▶ ③ T block VECTOR 치환 ──▶ ④ 검색 메서드 호출 ──▶ ⑤ 데이터 전송 ──▶ ⑥ 결과 값 반환
  바이어 문의·메모·문서    arctic-embed-l-v2.0      576 질의 벡터의          t_centroid(I→D→W)       응답 페이로드        상위 k lot + 경로
  PII 제거 · 의미 청킹     int8 ONNX · "query: "    T 칸(176–431)에 치환     → C → O → lot            (내부망 전송)        → CRM METHOD 3·4
                           CLS · 앞 256(MRL) · L2   나머지 블록은 결측       576 가중합 · RRF
```

## 2. T 블록 의미 계층 — 확인 결과

### 2.1 정의

VECTORBOOK v6 에서 **T 는 Text(텍스트) 블록**입니다. 차 한 대의 정체성·제원 문장을 임베딩한 256차원 벡터이고, 576차원 논리 벡터(블록 순서 V·C·O·T·N·S)의 **176–431 칸**을 차지합니다(규격 §0·§2·§3, `vector.blocks[T]`, `vector.text_block`).

이전 커밋에서 CRM-agent 는 출처 문서가 없어 "T블록"을 CRM 입력을 옮긴 질의(Target) 블록으로 가정했습니다. v6 기준으로 이 가정은 틀렸으며, 이 PRD 부터 T 는 v6 의 Text 블록만을 뜻합니다(§9 조치 참고).

### 2.2 의미 계층 (원천 필드 → 점수)

| 층 | 이름 | 내용 | 규격 근거 |
| --- | --- | --- | --- |
| T-0 | 원천 필드 | 연식 · 제조사 · 모델 · 세부모델 · 엔진·사양 · 등급 · 차종 · 연료 · 변속기 · 구동 · 배기량 · 인승 · 차체 구성 · 영문·수출명(별칭 사전, append-only) | §3, `text_block.serialization_template` |
| T-1 | 정체성 문장 | `{연식}년식 {제조사} {모델} {세부모델} {엔진·사양} {등급}. {차종}, {연료}, {변속기}, {구동}, 배기량 {배기량}cc, {인승}인승{, 차체 구성}. 영문·수출명: {별칭}.` — 값이 없는 구는 통째로 생략. 문장 정규형 `text_key` 는 임베딩 캐시 키(6.0 에서 노드 키 아님) | §3, `graph.layers[6]` |
| T-2 | 임베딩 | `Snowflake/snowflake-arctic-embed-l-v2.0` 공식 int8 ONNX, CLS 풀링, 원본 1,024차원. 문서(lot 문장) 접두 `""`, 질의 접두 `"query: "`. **자체 GCP VM 에서만 실행** — 외부 임베딩 API 금지 | §3, `text_block.model` |
| T-3 | T 블록 벡터 | 앞 256차원 절단(MRL) → L2 정규화 → 576 벡터의 176–431 칸. 물리 저장은 lot 400(T⊕N⊕S) halfvec 안 | §2, `vector.assembly`, `quantization` |
| T-4 | 그래프 연결 | **T 는 그래프 노드가 아님**(6.0: 그래프 = V/C/O, 벡터 = T/N/S). lot(층 6) 은 부모 `node_o` 를 가리키고, W·D·I·C·O 노드에는 구성원 T 평균인 `node_stat.t_centroid`(256) 로만 올라감 — D 노드의 t_centroid 가 "이 VDS 의 이름" | §10, `graph.layers`, `graph.creation_order[7]` |
| T-5 | 점수 기여 | 점수 = Σ w_b²·cos_b ÷ Σ w_b² (두 차 모두 있는 블록만). T 가중치: `search` 1.0(점유 47.6%) · `value` 0.5(7.4%) · `condition` 0.2(1.5%) · `buyer_text` 1.0(100%) | §2, `vector.weight_profiles`, `vector.scoring` |

### 2.3 문서 쪽 T 와 질의 쪽 T

| 구분 | 문서 쪽 T (경매 lot) | 질의 쪽 T (이 PRD 의 언어 입력) |
| --- | --- | --- |
| 입력 | 정규화된 매물 정보로 만든 정체성 문장 1개 | 바이어 문의·메모·문서(자유 문장, 여러 문단 가능) |
| 청킹 | 없음 | 차 1대 문장은 청킹 없이, 긴 입력은 의미 청킹(§6 FR-1.4) |
| 접두 | `""` | `"query: "` |
| 저장 | lot6.vec(400) 의 T 칸, node_stat.t_centroid 집계 | 저장하지 않음(요청 단위 캐시만) |
| 비교 대상 | — | 먼저 node_stat.t_centroid(I → D → W), 그다음 lot 의 576 가중합 |

### 2.4 T 가 담지 않는 것

- 가격(판매가·시작가·낙찰가·잔가율), 주행거리·사고·성능점검·특이사항(N·S 블록 몫), 지역·판매자·경매장, 차량번호·VIN, 옵션(O 블록 몫).
- 특이사항·점검자 의견은 T 에 넣지 않고 별도 "특이사항 벡터"(같은 모델, 256차원, 검색 전용)로 둡니다. 문장 안에서는 결함 유무가 구분되지 않기 때문입니다(측정 유사도 0.97).

### 2.5 규격 안의 불일치 (확인 필요)

6.0 원칙과 다른 5.0 문구가 사전에 남아 있습니다. 이 PRD 는 6.0 원칙(`changes_from_v5_2`, §2 "접두 = 노드 벡터(6.0)", `graph.layers`)을 따릅니다.

| 위치 | 남아 있는 5.0 문구 | 6.0 원칙 |
| --- | --- | --- |
| `graph.node_vector_rule`, MD §10.2 | 접두 T 256 → T⊕V 320 → T⊕V⊕C 392 …, "C 노드 벡터에 T 임베딩이 들어감" | 접두 12·48·64·136·176 = W·D·I·C·O, T 는 어느 노드 벡터에도 없음 |
| `graph.node_id` | "층 = 블록 문자(T/V/C/O), T 의 부모 id = 빈 문자열" | 층 W·D·I·C·O, W 의 부모 = 빈 문자열 |
| `graph.edges[parent]` | node_v → node_t · node_c → node_v | node_d → node_w · node_i → node_d · node_c → node_i · node_o → node_c · lot → node_o |

## 3. 배경과 문제

- **CRM-agent 현재**: 고객 프로파일링(METHOD 1~4)을 위해 자체 54차원 특징 공간(md5 해싱 텍스트 포함)과 샘플 경매 데이터로 동작합니다. 이 공간은 v6 576 공간과 비교할 수 없습니다.
- **AUTO AUCTION ANALYSIS v6**: 텍스트 입력 검색(Graph RAG)이 규격으로 정의되어 있으나 상태는 "6.0 사전 규격 — 구현은 enc-2.x `search` 명령"입니다(§10.4b).
- **문제**: 바이어 문의는 CRM 으로 들어오는데, 실제 경매 lot 과 맞추는 검색은 v6 공간에서만 정확합니다. 두 시스템을 잇는 입력·출력 규약과 T 블록 정의가 없습니다.

## 4. 목표와 비목표

**목표**

- G1. CRM 에 들어온 언어 입력을 v6 T 블록 질의로 바꿔 AUTO AUCTION ANALYSIS 검색을 호출한다.
- G2. 검색 결과(상위 k lot, 경로, 점수 근거)를 CRM 이 METHOD 3 전송과 METHOD 4 피드백에 쓸 수 있는 형태로 돌려받는다.
- G3. T 벡터는 경매 lot 의 T 와 같은 모델·런타임·정규화로 만들어 같은 공간에서 비교된다.
- G4. 개인정보·내부 정보가 외부로 나가지 않는다(외부 임베딩 API 금지, 고객 전송에 내부 평가값 미포함).
- G5. 코드북 버전·layout_sha256 이 다르면 검색하지 않는다(재현성).

**비목표**

- VECTORBOOK v6 사전·블록 배치·가중치 적합(`fit_weights`) 변경.
- 수집기·인코더 내부 구현(RAW 원장 → 정규화 원장), VIN 해석 학습.
- CRM 쪽 고객 프로파일링(METHOD 1)과 고객 클러스터 매칭(METHOD 2) 방식 변경.
- 시세 추정 모형(시작가 × 이웃 비율) 변경.

## 5. 사용자와 시나리오

| 사용자 | 필요 |
| --- | --- |
| 해외 딜러·바이어 (CRM 고객) | 자기 말로 쓴 문의에 맞는 경매 차량을 받는다 |
| 영업 담당자 | 문의·메모·사양서를 넣으면 근거(경로·비교 블록)와 함께 후보 lot 을 본다 |
| CRM-agent 운영자 | 검색 품질·지연·실패를 모니터링하고 코드북 버전 변경에 대응한다 |

| 시나리오 | 입력 예 | 흐름 |
| --- | --- | --- |
| S1 단문 문의 | "Sorento diesel 2019+ under 100,000 km, budget 2500만원, 3 units Almaty" | 청킹 없음 → T 1개 → 검색 → 상위 10 → METHOD 3 전송 |
| S2 한국어 문의 | "쏘렌토 디젤 2019년식 이상 주행 10만km 이하 예산 2500만원 3대" | S1 과 같음, 구조 파싱 결과는 필터로 |
| S3 긴 문서 | 바이어 이메일 스레드·사양 요청서(여러 차종) | 의미 청킹 → 청크마다 T → 청크별 검색 → RRF 융합 |
| S4 영업 메모 | "카자흐 바이어 C002, 팰리세이드급 SUV 선호, 사고 이력 없는 차만" | T 검색 + buyer_preferences 필터(침수·사고) |
| S5 VIN 언급 | 문서에 VIN 이 있음 | 청크 머리말에 VIN 1~11 자리만, 12~17 자리·차량번호 제거 |

## 6. 기능 요구사항

우선순위: P0 = 첫 출시 필수, P1 = 첫 출시 목표, P2 = 후속.

### ① 언어 입력 값 — CRM-agent

| ID | 요구사항 | 우선 | 근거 |
| --- | --- | --- | --- |
| FR-1.1 | 입력 채널: CRM 문의(inquiry), 자유 텍스트(이메일·WhatsApp·웹), 영업 메모, 문서(텍스트 추출본)를 받는다 | P0 | §10.4b input |
| FR-1.2 | 개인정보 제거: 차량번호·소유자 정보·연락처를 질의 텍스트와 머리말에서 지운다. VIN 은 1~11 자리만 남기고 12~17 자리는 지운다 | P0 | §10.4b chunking, 부록 끝 문구 |
| FR-1.3 | 차 1대를 말하는 단문(512 토큰 이하, 문단 1개)은 청킹하지 않는다 | P0 | §10.4b input |
| FR-1.4 | 긴 입력은 구조(절·표·서식 칸) 우선 의미 청킹 → 인접 청크 임베딩 코사인 하위 25% 를 경계 보조로 → 512 토큰 상한 · 오버랩 10~15%(64~77 토큰, 문장 경계) · 최소 64 토큰(짧으면 앞 청크에 붙임) | P1 | §10.4b chunking |
| FR-1.5 | 각 청크 앞에 문맥 머리말(출처·날짜·VIN 1~11·절 이름)을 붙인다 | P1 | §10.4b chunking |
| FR-1.6 | 구조 파싱(현행 규칙 파서)으로 예산·연식·주행·수량·목적지·연료·차종을 뽑아 **필터**로 넘긴다. 예산은 만원 단위로 환산(KRW ÷ 10,000, USD 는 환율 설정으로 KRW 환산 후) | P1 | `filters.filter_first_rule`, 부록 A `price` |
| FR-1.7 | 외부 LLM 파싱(Claude)은 기본 꺼짐을 유지하고, 켤 때는 §11 Q5 승인 후에만 쓴다 | P0 | §3 자체 VM 원칙 |

### ② 임베딩

| ID | 요구사항 | 우선 | 근거 |
| --- | --- | --- | --- |
| FR-2.1 | 모델 `Snowflake/snowflake-arctic-embed-l-v2.0` 공식 int8 ONNX(`onnx/model_int8.onnx`), CLS(sentence_embedding) 출력을 쓴다 | P0 | §3 |
| FR-2.2 | 질의 텍스트에는 `"query: "` 접두를 붙인다(lot 문장은 접두 없음) | P0 | `text_block.model.query_prefix` |
| FR-2.3 | 1,024차원 중 앞 256차원을 잘라(MRL) L2 정규화한다 | P0 | `text_block.projection` |
| FR-2.4 | 임베딩은 자체 GCP VM 안에서만 실행한다. 외부 임베딩 API 호출은 금지하고 egress 정책으로 막는다 | P0 | §3 |
| FR-2.5 | lot 인코딩과 같은 모델 파일·리비전을 쓴다. 권장 배치: AUTO AUCTION ANALYSIS VM 의 단일 임베딩 서비스를 CRM 이 내부망으로 호출(모델 일치 보장). CRM 측 사이드카는 §11 Q2 결정 시에만 | P0 | 거버넌스 reindex_trigger |
| FR-2.6 | 같은 정규화 텍스트는 다시 임베딩하지 않는다(텍스트 해시 → 벡터 캐시, 모델 리비전을 키에 포함) | P1 | §10.1 "같은 문장은 임베딩 1회" |

### ③ T block VECTOR 치환

| ID | 요구사항 | 우선 | 근거 |
| --- | --- | --- | --- |
| FR-3.1 | 질의마다 576 논리 질의 벡터를 V·C·O·T·N·S 순서로 정의하고 **T 칸(176–431)에 청크 임베딩을 치환**한다 | P0 | §2, `vector.assembly` |
| FR-3.2 | 값이 없는 블록(V·C·O·N·S)은 0 벡터 + 블록 결측 비트로 둔다. 점수는 "두 차 모두 있는 블록"만으로 계산되므로 T 만 있는 질의의 점수 = cos_T | P0 | `vector.missing_policy`, `vector.scoring` |
| FR-3.3 | 기본 프로필은 `buyer_text`(T 1.0) 이다. 구조 파싱 결과를 코드북 C 코드(BT_·FU_·TR_·DR_ …)로 바꿀 수 있으면 `search` 프로필로 C 블록을 함께 채우는 안은 §11 Q4 결정 후 | P0 / P2 | `vector.weight_profiles` |
| FR-3.4 | 블록 가중치는 클라이언트가 곱하지 않는다. 프로필 이름만 보내고 서버가 `weights.active`(또는 프로필 사전값) 를 적용해 응답에 출처를 밝힌다 | P0 | `weights.policy` |
| FR-3.5 | 치환 전 검증: 차원 256, 유한값, L2 노름 1 ± 1e-3, 모델 리비전 기록 | P0 | — |

### ④ AUTO AUCTION ANALYSIS 검색 메서드 호출

| ID | 요구사항 | 우선 | 근거 |
| --- | --- | --- | --- |
| FR-4.1 | 검색 메서드 = 인코더 enc-2.x `search`(텍스트 입력 Graph RAG). 호출 형태는 내부 HTTP JSON 엔드포인트 `POST /v6/search/text` 를 제안한다(§11 Q6) | P0 | §10.4b status |
| FR-4.2 | 요청에 코드북 버전·layout_sha256·공간 ID 를 넣고, 서버 값과 다르면 서버는 검색하지 않고 `409 CODEBOOK_MISMATCH` 를 돌려준다 | P0 | 거버넌스 version_rule |
| FR-4.3 | 필터는 벡터 검색 전에 적용한다: 가격·연식·지역 같은 선택도 높은 조건, `hard_exclude`(전손 침수 유, VIN 불량), 요청한 `buyer_preferences` | P0 | `filters` |
| FR-4.4 | Graph RAG: ① 청크 T ↔ node_stat.t_centroid(I → D → W) 코사인 상위 노드 ② 그 노드 아래 C 노드(V 좌표에 대응하는 C 우선) → O → lot 수집(kmin 5 사다리) ③ 전체 HNSW(lot 400) 상위 B 와 합쳐 576 가중합으로 정확 채점 → 상위 k | P0 | §10.4, §10.4b |
| FR-4.5 | 기본값 k = 10, kmin = 5, B = 20. B ≥ 20 이면 전체 kNN 과 같은 결과(동일성 게이트), B ≤ 10 은 유의하게 나쁨 | P0 | §10.4, §15.6 |
| FR-4.6 | 청크가 여럿이면 청크별 결과를 역순위 융합(RRF)으로 합친다. RRF 상수는 응답에 기록한다(제안 60) | P1 | §10.4b graph_rag 4 |
| FR-4.7 | 서버는 t_centroid 가 없는 노드(구성원 0)는 건너뛰고 전체 HNSW 로 내려간다. VIN 없는 lot 은 사다리 1~3 을 건너뛴다 | P0 | `graph.query.fallback` |

### ⑤ 데이터 전송

| ID | 요구사항 | 우선 | 근거 |
| --- | --- | --- | --- |
| FR-5.1 | 전송 구간은 같은 VPC 내부망, TLS, 서비스 계정 토큰 인증으로 한정한다 | P0 | §3 자체 VM 원칙 |
| FR-5.2 | 요청은 원문 텍스트 대신 T 벡터·청크 메타데이터·필터를 보낸다. 임베딩 서비스로 가는 구간에만 정제된 청크 텍스트가 오간다 | P0 | FR-1.2 |
| FR-5.3 | `request_id` 로 멱등 처리, 타임아웃 후 1회 재시도(같은 `request_id`), 응답 크기 상한(제안 1 MB) | P1 | — |
| FR-5.4 | 응답 필드를 **내부 전용**과 **고객 전송 가능**으로 나눈다(§7.2). 예측 시세·점수·경로·비교 사례는 내부 전용 | P0 | 등급 "외부 공유 금지" |

### ⑥ AUTO AUCTION ANALYSIS 결과 값 반환과 CRM 사용

| ID | 요구사항 | 우선 | 근거 |
| --- | --- | --- | --- |
| FR-6.1 | 결과마다 lot_key · 순위 · 점수 · 블록별 cos · 사용 블록 · 경로(W → D → I → C → O 노드 id) · 사다리 단계(같은 I/D/W/전체) · 매칭 청크 · 매물 표시 정보 · 가격 상태를 돌려준다 | P0 | `graph.query.explanation` |
| FR-6.2 | 가격 상태는 `낙찰가 \| 실거래가 \| 거래 가격 없음` 중 하나로, 추정값을 실제 가격처럼 쓰지 않는다 | P0 | §12 actual_price |
| FR-6.3 | CRM 은 결과를 METHOD 3 에 넘겨 고객 클러스터 전송을 만들고, 메시지에는 고객 전송 가능 필드만 쓴다 | P0 | FR-5.4 |
| FR-6.4 | CRM 은 METHOD 4 피드백 이벤트에 `lot_key` 를 기록한다. 이 신호(문의 반응)는 v6 가중치 적합(실제 가격 잔차 전용)에 넣지 않는다 | P0 | `weights.policy`, §12.1 |
| FR-6.5 | 결과가 0건이면 이유(필터로 0건 · 유사도 미달 · 코드북 불일치)를 돌려주고, CRM 은 기존처럼 완화 검색(relaxed)을 내부 표시용으로만 쓴다 | P1 | — |
| FR-6.6 | CRM 은 요청·응답 요약(지연, 후보 수, 사다리 단계 비율, 결과 수)을 기록해 METHOD 4 보고서에 붙인다 | P1 | §10.5 evaluation |

## 7. 데이터 계약 (초안)

### 7.1 SearchRequest

```json
{
  "request_id": "b2f6c0a4-6a43-4d6e-9d0f-2d5a7d1e9c11",
  "codebook": { "version": "6.0.0", "layout_sha256": "7de872234ea9b8307dad1cd0d2493cc6b3709be4a6435e2d0049f30b35e20e82", "space_id": "auction-v5-576" },
  "origin": { "system": "crm-agent", "customer_id": "C002", "inquiry_id": "Q0066", "channel": "email", "received_at": "2026-10-10T09:00:00Z" },
  "profile": "buyer_text",
  "chunks": [
    {
      "chunk_id": "c1",
      "header": { "source": "email", "date": "2026-10-10", "section": "body", "vin11": null },
      "tokens": 41,
      "t_block": {
        "dim": 256, "dtype": "float32", "values": [0.0123, -0.0456, "…"],
        "model": "Snowflake/snowflake-arctic-embed-l-v2.0", "runtime": "onnx-int8", "prefix": "query: ", "projection": "mrl-256-l2"
      }
    }
  ],
  "blocks_present": ["T"],
  "filters": {
    "price_max_manwon": 2500, "year_min": 2018, "mileage_max_km": 100000,
    "fuel": ["FU_DSL"], "buyer_preferences": ["침수 이력 없음"], "hard_exclude": "default"
  },
  "params": { "k": 10, "kmin": 5, "beam_b": 20, "rrf_k": 60 },
  "return": { "path": true, "block_scores": true, "comparables": false }
}
```

- `t_block.values` 는 576 질의 벡터의 176–431 칸에 그대로 치환됩니다(FR-3.1). 나머지 블록은 `blocks_present` 에 없으면 결측입니다.
- 가중치는 보내지 않습니다(FR-3.4).

### 7.2 SearchResponse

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
| `price.start_price_manwon` | 경매장 공개 정보일 때만 고객 전송 가능(§11 Q7) |
| `score` · `block_cos` · `path` · `ladder` · `t_centroid_cos` · `price.estimate_manwon` · `flags` · `diagnostics` · `weights` | 내부 전용 |

### 7.3 오류

| 코드 | 상황 | CRM 동작 |
| --- | --- | --- |
| `400 INVALID_T_BLOCK` | 차원·노름·유한값 검증 실패 | 재임베딩 후 1회 재시도, 실패 시 운영 알림 |
| `409 CODEBOOK_MISMATCH` | 코드북 버전·layout_sha256 불일치 | 검색 중단, 운영 알림(재배포 필요) |
| `422 EMPTY_AFTER_FILTER` | 필터로 후보 0건 | FR-6.5 |
| `503 EMBEDDER_UNAVAILABLE` · `504 TIMEOUT` | 임베딩·검색 서비스 장애 | 같은 `request_id` 로 1회 재시도, 이후 대기열 |

## 8. 비기능 요구사항

| 영역 | 요구사항 |
| --- | --- |
| 보안·개인정보 | 외부 임베딩 API 금지(egress 차단), 차량번호·소유자 정보 미전송, VIN 은 1~11 자리만, 로그에 원문 텍스트 저장 금지(해시만), 등급 "내부 매입 검토용" 문서·필드 외부 노출 금지 |
| 재현성 | 요청·응답에 코드북 버전·layout_sha256·공간 ID·모델 리비전·가중치 출처를 남긴다. 임베딩 모델·T 투영 방식이 바뀌면 lot 전량 재계산 대상이므로 버전을 함께 올린다(거버넌스 reindex_trigger) |
| 정합성 | 같은 입력 → 같은 순위(RRF 포함 결정적). 질의 T 와 lot T 는 같은 모델 파일·런타임 |
| 성능(제안 — 측정 후 확정) | 단문 질의 종단 p95 ≤ 2초, 10청크 문서 ≤ 10초, 임베딩 캐시 적중 시 임베딩 생략 |
| 가용성 | 검색 장애 시 CRM 은 문의를 대기열에 두고 복구 후 재처리. CRM 자체 검색(샘플 공간)은 내부 참고용으로만 |
| 관측 | 요청 수·실패율·지연·결과 0건 비율·사다리 단계 비율·코드북 불일치 횟수를 대시보드로 |

## 9. CRM-agent 영향과 현재 구현과의 차이 (PR #1 기준)

| 항목 | 현재 | 요구 | 조치 |
| --- | --- | --- | --- |
| T 블록 의미 | `crm_agent/vectorbook.py` 의 T = CRM 입력 질의 블록(54차원 자체 공간) | T = v6 Text 블록(256차원, 576 의 176–431) | README 정정(이 커밋). 코드에서는 CRM 내부 블록 이름을 v6 와 겹치지 않게 바꾼다(예: C → K 클러스터, A → L lot, T → Q 질의) |
| C 블록 이름 | CRM 벡터북 C = 차량 클러스터 블록 | v6 C = 범주 72차원 | 위와 같음 |
| 텍스트 임베딩 | md5 해싱 bag-of-words(`vectorize.py`) | arctic-embed-l-v2.0 int8 · MRL 256 | 경매 검색은 v6 검색 호출로 대체. CRM 고객 프로파일링 공간은 유지 |
| AUTO AUCTION ANALYSIS | `crm_agent/auction.py` = 샘플 데이터 위 로컬 클러스터링 | v6 인코더·검색이 기준 | `AuctionAnalysisClient`(신규) 로 v6 `search` 호출, 로컬 분석은 오프라인·테스트용 대역으로 |
| 하드 제약 | `check_constraints()` 가 CRM 쪽에서 거름 | v6 필터를 벡터 검색 전에(filter_first_rule) | 파서 결과 → 요청 `filters` 로 변환(만원 단위), CRM 쪽 재검사는 표시용 |
| 외부 LLM 파서 | 선택 기능(`use_llm`, 기본 꺼짐) | 승인 전 사용 금지 | 기본값 유지, §11 Q5 |
| METHOD 3 전송 | 메시지에 가격·연식·주행·경매장 표시 | 고객 전송 가능 필드만 | 메시지 렌더러가 `listing` 만 읽도록 |
| METHOD 4 피드백 | CRM 차량 id 기준 | `lot_key` 기준, v6 가중치 적합에는 미반영 | 피드백 이벤트에 `lot_key` 추가 |

## 10. 단계별 일정

| 단계 | 범위 | 완료 조건 |
| --- | --- | --- |
| P0 계약 | §7 스키마 확정, 목 서버, 계약 시험, 코드북 지문 검사 | §11 Q1·Q2·Q3·Q6 답변, 계약 시험 통과 |
| P1 단문 검색 | FR-1.1~1.3 · 2.x · 3.x · 4.1~4.5 · 5.x · 6.1~6.4 (`buyer_text`, 청킹 없음) | AC-1~AC-6 통과 |
| P2 필터·구조 결합 | FR-1.6 필터, (선택) C 코드 + `search` 프로필 | AC-7 통과, 필터 적용 전후 결과 0건 비율 보고 |
| P3 문서 검색 | FR-1.4·1.5 청킹, FR-4.6 RRF | AC-8 통과 |
| P4 운영 | 캐시·대시보드·지연 목표 확정, CRM 내부 블록 이름 변경 | 2주 운영 지표 보고 |

## 11. 확인이 필요한 것

| # | 질문 | 이 PRD 의 가정 |
| --- | --- | --- |
| Q1 | §2.5 의 5.0 문구(node_vector_rule · node_id · parent 간선 · MD §10.2)를 6.0 기준으로 고치는 것이 맞는지 | 6.0 이 맞음(T 는 노드 아님, 접두 12·48·64·136·176) |
| Q2 | 임베딩 실행 위치: AUTO AUCTION ANALYSIS VM 의 단일 임베딩 서비스(권장) vs CRM 측 사이드카 | 단일 서비스 |
| Q3 | "데이터 전송" 단계의 뜻: 검색 결과를 CRM 으로 전송하는 구간인지, 고객에게 출력 정보를 전송하는 구간인지 | 검색 결과 → CRM 구간. 고객 전송은 그 뒤 METHOD 3 |
| Q4 | 질의를 T 만(`buyer_text`)으로 할지, 파싱된 C 코드를 더해 `search` 프로필로 할지 | 첫 출시는 T 만 |
| Q5 | 고객 문의 원문을 외부 LLM(Claude)으로 파싱해도 되는지 | 승인 전 금지(규칙 파서만) |
| Q6 | enc-2.x `search` 의 노출 형태: HTTP JSON · CLI · SQL 함수(PostGraphile) 중 무엇인지 | 내부 HTTP JSON |
| Q7 | 고객에게 보낼 수 있는 필드 범위(시작가 포함 여부) | `listing` 만, 시작가는 공개 정보일 때만 |
| Q8 | 러시아어·아랍어 등 다른 언어 문의의 품질 기준과 평가 세트 | 한국어·영어 세트로 시작, 다른 언어는 P3 에서 측정 |

## 12. 수용 기준

| ID | 기준 |
| --- | --- |
| AC-1 | 같은 정규화 문장에 대해 CRM 경로로 만든 T 와 참조 인코더(`vectorbook_v6_ref.py`) 또는 lot 인코딩 경로의 T 가 코사인 ≥ 0.999 (int8 ONNX 배치·패딩 잡음 허용, 제안값) |
| AC-2 | 모든 요청의 T 블록이 256차원 · 유한값 · L2 노름 1 ± 1e-3 이고 176–431 칸에 치환된다(계약 시험) |
| AC-3 | 코드북 버전 또는 layout_sha256 이 다르면 결과 없이 `409 CODEBOOK_MISMATCH` |
| AC-4 | 해외 바이어 문의 24개 평가 세트에서 상위 10 차종 정확도 ≥ 0.96 (규격 측정값: 별칭 사전 적용 0.96, T 256 측정 0.971 — 이보다 낮아지면 실패) |
| AC-5 | 사다리 ∪ 전체 상위 B(20) 결과가 전체 kNN 결과와 같다(규격 §15.6 동일성 게이트를 T 질의에도 적용) |
| AC-6 | 요청·로그에 차량번호·소유자 정보·VIN 12~17 자리가 없고, 외부 임베딩 API 로 나가는 연결이 0건(egress 시험) |
| AC-7 | 필터 적용 시 결과가 모두 필터를 만족하고(가격은 만원 단위), `hard_exclude` lot 이 결과에 없다 |
| AC-8 | 여러 청크 입력에서 같은 입력 → 같은 RRF 순위, 청크별 매칭이 `matched_chunks` 로 추적된다 |
| AC-9 | METHOD 3 고객 메시지에 내부 전용 필드(§7.2)가 하나도 없다(렌더러 시험) |

## 부록 A. 용어

| 용어 | 뜻 |
| --- | --- |
| AUTO AUCTION ANALYSIS | 이 PRD 에서는 G9AUTO 의 경매 데이터 분석 시스템(수집기 → 인코더 → 정규화 원장, VECTORBOOK v6 공간)을 뜻함. CRM-agent 의 `auction.py` 는 그 로컬 대역 |
| T 블록 | v6 Text 블록 — 차량 정체성 문장 임베딩 256차원(176–431) |
| t_centroid | 노드(W·D·I·C·O)에 속한 lot 들의 T 평균(256), `node_stat` 에 저장 |
| lot / lot 400 | 출품 차 한 대 / 그 차의 T⊕N⊕S 400차원 저장 벡터 |
| 노드 W·D·I·C·O | VIN WMI(1~3) · VDS(4~8) · VIS(10·11) · 범주 코드 조합 · 옵션 집합 단위의 그래프 노드 |
| 후보 사다리 | 같은 I → 같은 D → 같은 W → 전체 순으로 후보를 넓히는 순서(점수 규칙 아님) |
| 프로필 | 블록 가중치 묶음 — `search` · `value` · `condition` · `buyer_text` |
| RRF | 역순위 융합(Reciprocal Rank Fusion) — 청크별 순위를 합치는 방법 |
| 치환 | 576 질의 벡터의 T 칸에 질의 임베딩을 넣는 것 |

## 부록 B. 규격 근거 위치

| 주제 | VECTORBOOK_v6.md | used_car_vector_codebook_v6.json |
| --- | --- | --- |
| 블록 배치·가중치 프로필 | §0, §2 | `vector.blocks`, `vector.weight_profiles`, `weights` |
| T 텍스트 블록 | §3 | `vector.text_block` |
| 그래프 층·노드 | §10.1, §10.2 | `graph.layers`, `graph.creation_order` |
| 질의·후보 사다리 | §10.4, §10.4a | `graph.query` |
| 텍스트 입력 검색(Graph RAG) | §10.4b | `graph.retrieval_text_input` |
| 필터 | §13 | `filters` |
| 동일성 게이트 | §15.6 | `validation_2026_10_04.identity_gate` |
| 거버넌스·버전 | — | `governance` |

---
내부 매입 검토용 — 외부 공유 금지.
