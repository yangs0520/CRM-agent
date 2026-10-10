# PRD — 언어 입력 기반 AUTO AUCTION ANALYSIS 검색 연동 (T 블록 · VECTORBOOK v6)

| 항목 | 내용 |
| --- | --- |
| 문서 | PRD v0.5 (검토 요청) |
| 작성일 | 2026-10-10 |
| 대상 | 고객 · CRM-agent (`yangs0520/CRM-agent`) · AUTO AUCTION ANALYSIS (G9AUTO 수집기·인코더, 중고차 벡터북 v6) |
| 기준 규격 | 중고차 벡터북 v6.0.0 (2026-10-04) — `used_car_vector_codebook_v6.json` (layout_sha256 `7de872234ea9b830…`), `VECTORBOOK_v6.md` |
| 등급 | 내부 매입 검토용 — 외부 공유 금지 (VECTORBOOK v6 등급 승계) |
| 확정 조건 | §12 의 남은 확인 사항(Q13~Q15)에 답을 받은 뒤 v1.0 으로 확정. Q1~Q12 는 결정됨(§3 D3) |

**변경 이력**

| 버전 | 내용 |
| --- | --- |
| v0.1 | 초안: T 블록 의미 계층 확인, 6단계 파이프라인, 데이터 계약, 수용 기준 |
| v0.2 | 사용자 정의 반영 — 프로세스 [실행 주체 \| 메서드] 6단계, 임베딩 실행 주체 = CRM(§3 D1), 데이터 전송 정의(§3 D2), 문의 파싱 범주 코드 → T 치환 검토 결과(§3 R1) |
| v0.3 | 추가 검토 반영 — 같은 모델에서도 벡터가 달라지는 위험과 벡터북·토크나이저 통합 버전 관리(§3 R2), 데이터 전송 방법·프로토콜 = VM 인스턴스 MQ(§3 R3), C 블록 필드 목록과 후보 생성 규칙 규격(부록 C). 코드북 호환 판정을 MAJOR·space·임베더 기준으로 바꿈(FR-4.1, AC-3) |
| v0.4 | 검토·결정 반영 — 요청 단위 임베더 지문 거부 삭제(§3 R4, 버전 확인은 배포·기동 시점으로), CRM 인코더 TypeScript 단일 구현(§3 R5), `graph.edges[parent]` 6.0 원칙 설명(§2.6), Q1~Q11 결정 기록(§3 D3): 서명 매니페스트, Claude 파싱 현재 계정 한정, 고객 전송에서 시작가·낙찰가 제외, 영어·한국어 우선 + 기타 언어 번역, 브로커 전용 VM, 배치 1, 같은 기종 |
| v0.5 | Q12 결정(번역기 = Claude 현재 계정, 별도 번역기는 추후 버전에서 결정), Q13 설명(§3 R4), Q5 고객 가격 규칙 = 낙찰가 × 1.25(1만원 단위 올림, 시작가·낙찰가 미전송), Q3 계정 고정·개인정보 제거를 CRM-agent 에 구현(§10). 새 확인 사항 Q14(낙찰가가 없는 차의 고객 가격)·Q15(예산 비교 기준) |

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

전송 방법(§3 R3): X2·X3 은 VM 인스턴스에 둔 MQ(RabbitMQ)의 요청·응답, X1·X4 는 채널 프로토콜(이메일·WhatsApp·웹) + CRM 내부 대기열입니다. 양쪽 벡터가 같은 공간이라는 보장은 벡터 릴리스 매니페스트로 관리합니다(§3 R2).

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
| 만드는 주체 | AUTO AUCTION ANALYSIS 인코더 — 공용 TypeScript 임베더 이미지(§3 R5) | CRM (§3 D1) — 같은 이미지를 사이드카로 |
| 입력 | 정규화된 매물 정보로 만든 정체성 문장 1개 | 고객 문자열(자유 문장, 여러 문단 가능) |
| 청킹 | 없음 | 차 1대 문장은 청킹 없이, 긴 입력은 의미 청킹(FR-2.4) |
| 접두 | `""` | `"query: "` |
| 언어 | 한국어 정체성 문장 + 영문·수출명 별칭 | 영어·한국어는 그대로, 그 밖의 언어는 영어로 번역 후(Q7, P3) |
| 저장 | lot6.vec(400) 의 T 칸, node_stat.t_centroid 집계 | 저장하지 않음(CRM 요청 단위 캐시만) |
| 비교 대상 | — | 먼저 node_stat.t_centroid(I → D → W), 그다음 lot 의 576 가중합 |

### 2.4 T 가 담지 않는 것

- 가격(판매가·시작가·낙찰가·잔가율), 주행거리·사고·성능점검·특이사항(N·S 블록 몫), 지역·판매자·경매장, 차량번호·VIN, 옵션(O 블록 몫), **범주 코드(C 블록 몫, §3 R1)**.
- 특이사항·점검자 의견은 T 에 넣지 않고 별도 "특이사항 벡터"(같은 모델, 256차원, 검색 전용)로 둡니다. 문장 안에서는 결함 유무가 구분되지 않기 때문입니다(측정 유사도 0.97).

### 2.5 규격 안의 불일치 — 6.0 기준으로 확정 (Q1)

6.0 기준이 맞다고 확정했습니다(§3 D3 Q1). 사전에 남은 아래 5.0 문구는 벡터북 담당에게 설명 수정(PATCH, 6.0.1)으로 고쳐 달라고 요청합니다. 블록 배치와 코드가 바뀌지 않으므로 공간은 그대로입니다.

| 위치 | 남아 있는 5.0 문구 | 6.0 원칙 |
| --- | --- | --- |
| `graph.node_vector_rule`, MD §10.2 | 접두 T 256 → T⊕V 320 → T⊕V⊕C 392 …, "C 노드 벡터에 T 임베딩이 들어감" | 접두 12·48·64·136·176 = W·D·I·C·O, T 는 어느 노드 벡터에도 없음 |
| `graph.node_id` | "층 = 블록 문자(T/V/C/O), T 의 부모 id = 빈 문자열" | 층 W·D·I·C·O, W 의 부모 = 빈 문자열 |
| `graph.edges[parent]` | node_v → node_t · node_c → node_v | node_d → node_w · node_i → node_d · node_c → node_i · node_o → node_c · lot → node_o (§2.6) |

### 2.6 `graph.edges[parent]` — 6.0 원칙 설명

**요약.** 6.0 의 parent 간선은 "하위 노드 → 상위 노드" 외래키입니다. VIN 구조(WMI > VDS > VIS) 아래에 범주(C) · 옵션(O) · 차(lot)를 차례로 매단 **나무(트리)** 이고, T 는 이 사슬에 없습니다.

```
node_w  (WMI 1~3자리, 부모 없음)                      노드 벡터 V[WMI]      12
  └─ node_d  (VDS 4~8자리)          parent = node_w   노드 벡터 V[WMI⊕VDS]  48
       └─ node_i  (VIS 10·11자리)    parent = node_d   노드 벡터 V           64
            └─ node_c  (C 10개 필드 코드 조합)  parent = node_i   V⊕C      136
                 └─ node_o  (옵션 코드 집합)     parent = node_c   V⊕C⊕O    176
                      └─ lot  (T⊕N⊕S 400)        parent = node_o
node_stat.t_centroid(256) = 그 노드 아래 lot 들의 T 평균 — 간선이 아니라 노드 속성
```

| 원칙 | 내용 | 규격 근거 |
| --- | --- | --- |
| ① 뜻의 의존 | VDS 는 같은 WMI 안에서만 뜻이 있습니다(ISO 3779 — 부호는 제작사가 정함). 그래서 D 는 W 아래, VIS 는 VDS 아래입니다. C 는 V 좌표(I 노드) 기준으로 인식하므로(12:22 ⑤) 같은 코드 조합이라도 다른 I 아래면 다른 C 노드입니다. O 는 C 아래의 잎입니다 | `graph.layers`, `graph.principle` |
| ② 내용 주소 id | id = sha256("{층}\|{부모 id}\|{그 층 노드 키}") 앞 32 hex. 부모 id 가 id 에 들어가므로 parent 간선이 곧 노드의 정체성이고, 노드마다 부모는 정확히 하나입니다(나무). W 의 부모 id 는 빈 문자열 | `changes_from_v5_2`, `graph.node_id` |
| ③ 접두 포함 | 노드 벡터는 그래프 블록의 접두입니다: W 12 ⊂ D 48 ⊂ I 64 ⊂ C 136 ⊂ O 176. 자식 벡터가 부모 벡터를 앞부분에 그대로 품으므로 parent 간선은 "접두 포함 관계"이기도 합니다 | `graph.layers`(prefix), MD §2 |
| ④ 576 조립 | lot 은 부모 node_o 하나를 기록합니다(lot6 의 `o_id`, 조상 `w_id`~`c_id` 는 빠른 조회용 열). 576 = node_o 접두 176 ⊕ lot 400 을 읽을 때 조립하므로, lot → node_o 간선이 없으면 576 벡터를 만들 수 없습니다 | `graph.storage_modes`, `graph.tables` |
| ⑤ 탐색 | 후보 사다리는 parent 를 따라 올라가며 넓힙니다(lot → O → C → 같은 I → D → W → 전체). Graph RAG 는 t_centroid 로 찾은 I·D·W 에서 parent 를 거꾸로 따라 내려갑니다(→ C → O → lot). 별도 그래프 DB 없이 Postgres 표 + 재귀 CTE 로 구현합니다 | `graph.query`, `graph.retrieval_text_input`, `graph.principle` |
| ⑥ T 는 사슬 밖 | T 는 lot 의 벡터 속성입니다. 노드에는 구성원 T 평균(t_centroid)으로만 올라가며, 이것은 parent 간선이 아니라 집계(`node_stat`)입니다 | `graph.layers[6]`, `graph.creation_order` 7 |
| ⑦ VIN 없음 | VIN 이 없거나 가려지면 W·D·I 결측 노드 사슬 하나(블록 0) 아래에 C·O·lot 이 매달립니다. 사다리 1~3 은 건너뜁니다 | `graph.creation_order` 1, `graph.query.fallback` |

**5.0 문구와의 차이.** "node_v → node_t · node_c → node_v" 는 5.x 계층(T > V > C > O)에서 T 노드가 뿌리였을 때의 표기입니다. 6.0 에서는 T 가 노드에서 빠져 node_t 가 없고, V 는 W·D·I 세 층으로 나뉘어 node_v 도 없습니다. 같은 parent 목록에 있던 node_o → node_c · lot → node_o 는 6.0 에서도 그대로입니다. 다른 간선 종류(similar — 같은 층 이웃, comparable — lot ↔ 낙찰 lot 비교 사례)도 바뀌지 않습니다.

**이 연동에서의 뜻.** X3 의 `path`(w·d·i·c·o)는 이 parent 사슬을 펼친 값이고, `ladder`(I·D·W·전체)는 사슬의 어느 높이에서 후보가 묶였는지입니다. CRM 은 두 값을 내부 근거로만 쓰고 고객에게 보내지 않습니다(§8.3).

## 3. 결정 사항과 검토 결과

### D1. 임베딩 실행 주체 = CRM (사용자 정의, v0.2 확정)

**v0.1 에서 공용 임베딩 서비스를 권장했던 이유.** 위험은 하나였습니다. 질의 T 와 lot T 가 다른 배포본에서 만들어지면 같은 공간이라는 보장이 깨질 수 있습니다.

- 같은 모델이라도 ONNX 파일·토크나이저·onnxruntime 버전·풀링·MRL 절단·정규화 중 하나만 달라도 벡터가 달라집니다. 규격도 int8 ONNX 에 배치·패딩에 따른 미세 차이가 있다고 적고 있습니다(`graph.node_id`).
- 규격은 임베딩 모델이 바뀌면 lot 전량 재계산을 요구합니다(`governance.reindex_trigger`). CRM 만 먼저 올리면 오류 없이 검색 품질만 조용히 떨어집니다.
- 모델 파일이 약 570MB 이고, 같은 문장은 한 번만 임베딩한다는 규격 원칙(캐시)을 한곳에서 지키기 쉽습니다.

**CRM 직접 임베딩의 장점.** 고객 문자열은 AUTO AUCTION ANALYSIS 로 가지 않고 T 벡터 값만 전송됩니다(외부 전송은 Q3 의 Claude 파싱만 예외). AUTO AUCTION ANALYSIS 는 고객 원문을 보지 않아 정보 경계가 단순해집니다. 검색 API 도 벡터 전용으로 유지됩니다.

**결정.** 사용자 정의대로 CRM 이 EMBEDDING 과 T 치환을 실행합니다. v0.1 의 위험은 아래 안전장치로 막습니다(FR-2.5~2.8, AC-1·AC-11).

1. CRM 임베더는 인코더와 같은 모델 파일·토크나이저·런타임 버전을 SHA256 으로 고정합니다.
2. ~~임베더 지문이 자기 인코더 지문과 다르면 검색하지 않음(`409 EMBEDDER_MISMATCH`)~~ — v0.4 에서 삭제(§3 R4). 지문은 요청에 실어 관측·경보에만 쓰고, 확인은 배포·기동 시점의 서명 검증과 자가 시험으로 합니다.
3. 인코더가 만든 기준 문장·기준 벡터 세트(골든 세트)로 CRM 임베더를 배포 전 검증합니다.
4. 모델을 올릴 때는 인코더 재색인과 CRM 임베더 교체를 같은 release 로 묶고 새 공간을 병행 운영한 뒤 전환합니다.

v0.3 에서 이 안전장치를 §3 R2(벡터 릴리스 매니페스트·같은 임베더 이미지·기동 시 자가 시험·새 공간 병행 운영)로 구체화했고, v0.4 에서 요청 단위 거부를 없애고(§3 R4) 임베더를 TypeScript 단일 구현으로 정했습니다(§3 R5).

### D2. 데이터 전송의 정의 (사용자 정의, v0.2 확정)

**데이터 전송 = 다른 객체(고객 | CRM | AUTO AUCTION ANALYSIS)에 데이터 값을 전송하는 것.** 같은 객체 안의 처리(P2, P4)는 데이터 전송이 아닙니다. 이 프로세스의 데이터 전송은 4개입니다.

| 전송 | 보내는 객체 → 받는 객체 | 데이터 값 | 방법 (§3 R3) | 계약 |
| --- | --- | --- | --- | --- |
| X1 | 고객 → CRM | 문의 문자열 (+ 채널·시각) | 채널 프로토콜 → CRM 원장 → 수신 대기열(`inquiry_id` 만) | §8.1 |
| X2 | CRM → AUTO AUCTION ANALYSIS | T 블록 벡터 값 · C 코드 · 필터 · 버전 지문 (고객 원문 없음) | MQ 요청(AMQP over TLS) | §8.0 · §8.2 |
| X3 | AUTO AUCTION ANALYSIS → CRM | 벡터 유사도 탐색 값 (상위 k lot · 점수 · 경로 · 가격 상태) | MQ 응답(`correlation_id` = `request_id`) | §8.0 · §8.3 |
| X4 | CRM → 고객 | 반환 정보 중 고객 전송 가능 필드만 | outbox → 발송 대기열(`dispatch_id` 만) → 채널 프로토콜 | §8.4 |

### R1. 검토 결과 — "문의에서 파싱한 범주 코드 > T block VECTOR 치환"

**결론: 범주 코드를 T 칸(176–431)에 직접 넣는 것은 권장하지 않습니다.** 범주 코드는 C 칸(64–135)에 치환하고, T 칸에는 문자열 임베딩만 둡니다.

**T 칸에 넣지 않는 이유**

1. T 칸의 256개 값은 문장 임베딩 좌표입니다. 범주 코드 값을 섞으면 lot 의 T 와 코사인을 비교하는 의미가 사라집니다.
2. 코드북 배치는 범주 코드 자리를 C 블록(64–135, 11개 필드 중 10개 사용 — 부록 C.1)으로 정해 두었습니다. T 칸에 코드를 쓰면 layout 지문으로 보장하는 같은 공간 계약을 어깁니다.
3. 가중치 프로필은 T 와 C 의 몫을 따로 정합니다. 코드를 T 에 섞으면 몫을 조정할 수 없고 같은 정보가 두 번 반영됩니다.

**권장 방식 — 파싱 결과를 세 갈래로 나눔**

| 파싱 결과 | 치환 위치 | 예 | 효과 |
| --- | --- | --- | --- |
| 범주 코드 | **C 칸(64–135)**, `search` 프로필 — 필드·코드는 부록 C.1, 치환 규칙은 부록 C.2 | 쏘렌토 디젤 → `BT_SUV_M`, `FU_DSL` | T 와 C 만 있을 때 C 몫 26.5%(`search` w² 기준). Graph RAG 2단계에서 t_centroid 로 찾은 V 노드 아래 C 노드를 고를 때 직접 쓰임 |
| 수치 조건 | **필터**(벡터 아님) | 예산 2,500만원 · 2019년 이상 · 10만km 이하 | 벡터 검색 전에 후보를 거름(`filters.filter_first_rule`) |
| 문자열 자체 | **T 칸(176–431)** | 원문, `"query: "` 접두 | 정체성·뉘앙스·별칭(영문 수출명) 매칭 |

**C 칸 치환의 조건 (Q6 수용)**

- 문의는 보통 사용하는 10개 C 필드 중 일부(차체·연료·변속기)만 줍니다. 빈 필드는 보내지 않고(= 0 + 마스크), 한 필드에 여러 값을 허용하면(SUV 중형 또는 대형) 같은 필드 안에서 나눠 표시합니다. 부정 조건(렌터카 제외)은 C 칸이 아니라 필터입니다(부록 C.2).
- 규격의 "두 차 모두 있는 블록" 규칙은 블록 단위라, 질의가 C 필드 2개만 주면 완전히 맞아도 cos_C 가 약 0.50 에 그치고 C 필드가 비어 있는 lot 이 오히려 유리해집니다(부록 C.4). AUTO AUCTION ANALYSIS 에 질의 필드 단위의 부분 C 채점을 요청하고, P2 에서 구현합니다(FR-4.8, Q4 결정).
- HNSW 후보 생성은 lot 400(T·N·S) 에서 하므로 C 는 후보 생성에는 쓰이지 않고 최종 576 채점과 Graph RAG 의 C 노드 선택에 쓰입니다. 후보 수가 너무 적으면 C 가 맞는 lot 을 놓칠 수 있어 후보 수를 넉넉히 둡니다(규격 운영 예: 후보 200대, 부록 C.3·C.4).
- 코드 매핑은 코드북 정규화 규칙(수집기와 같은 코드표, `governance.codebook_role`)을 따라야 하므로 CRM 파서의 출력값을 코드북 코드로 바꾸는 표가 필요합니다. CRM 은 코드만 보내고 칸 값(= 필드 가중치)은 AUTO AUCTION ANALYSIS 가 만듭니다(§3 R2 M6).

**보조 실험 — 직렬화 T.** 파싱한 필드를 v6 정체성 문장 틀(T-1)에 채워 임베딩하면 lot 문장과 같은 모양의 T 를 얻습니다. 다국어 문의를 한국어 틀로 정규화하는 효과가 있지만, 파싱 오류가 그대로 전파되고 원문 뉘앙스를 잃습니다. 원문 T 를 대체하지 않고 비교 실험(§11 P2)으로만 둡니다.

**측정 계획.** 해외 바이어 문의 24개 평가 세트로 네 가지를 비교합니다: ① T 만(`buyer_text`) ② T + C(`search`) ③ 직렬화 T ④ ①과 ③의 RRF. 상위 10 차종 정확도가 0.96 이상이면서 가장 높은 안을 채택합니다(AC-4).

### R2. 검토 결과 — 같은 모델에서도 벡터가 달라지는 위험과 통합 버전 관리

**결론.** 모델 이름이 아니라 **벡터를 만드는 데 들어가는 모든 것**을 한 묶음으로 버전 관리해야 합니다. 벡터북(코드북) · 임베더(모델 파일·토크나이저·런타임·전처리·후처리) · 골든 세트를 하나의 **벡터 릴리스 매니페스트**로 묶습니다. CRM 과 AUTO AUCTION ANALYSIS 는 같은 저장소에서 서명된 같은 매니페스트를 받아 배포·기동할 때와 주기적으로 확인합니다(요청마다 거부하지 않음, §3 R4). 가장 큰 위험인 구현 차이는 **TypeScript 로 만든 같은 임베더 이미지**를 양쪽이 각자 실행하는 방식으로 없앱니다(§3 R5).

**같은 모델에서 벡터가 달라지는 원인**

| # | 원인 | 이 연동에서의 예 | 영향 |
| --- | --- | --- | --- |
| V1 | 모델 파일 | 같은 모델 이름이라도 int8 변환본·fp32 원본·다른 양자화 실행본 | 큼 — 공간 자체가 다름 |
| V2 | 토크나이저 파일·구현 | 토크나이저 파일 버전, 특수 토큰, 최대 길이·자르기 설정. 인코더는 TypeScript 이식으로 계획되어 있어(MD §17 1항, v7.6 구현) 임베딩까지 TypeScript 런타임에서 돌면 CRM(Python)과 토크나이저 구현이 달라지고, 전각 문자·결합 문자·이모지 같은 드문 입력에서 토큰이 갈릴 수 있음 | 중~큼 — 일부 입력만 조용히 틀어짐. v0.4: TypeScript 단일 구현으로 해소(§3 R5) |
| V3 | 텍스트 전처리 | 유니코드 정규화(NFC/NFKC), 공백·전각 문자 처리, 질의 접두 `"query: "` 의 공백 한 칸 | 중 |
| V4 | 런타임·하드웨어 | onnxruntime 버전, 실행 공급자(CPU/GPU), 그래프 최적화 수준, 스레드 수(덧셈 순서), **CPU 명령어 집합** — int8 행렬곱은 AVX2 와 AVX-512 VNNI 에서 다른 커널을 써 결과가 다를 수 있음(onnxruntime 양자화 문서는 VNNI 없는 x86 에서 u8s8 포화 문제를 경고) | 작음~중 — 같은 이미지라도 VM 기종이 다르면 생김 |
| V5 | 배치·패딩 | 규격이 직접 적은 "배치·패딩에 따른 int8 ONNX 미세 차이"(`graph.node_id`). 동적 양자화라면 활성값 스케일을 배치 전체(패딩 포함)에서 계산하므로, 같은 문장도 함께 들어간 문장에 따라 값이 바뀜 | 작음 — 그러나 결정성이 깨짐 |
| V6 | 후처리·직렬화 | 풀링(CLS 대 평균), MRL 절단과 L2 순서(자른 뒤 정규화), 저장 정밀도(lot 은 halfvec, 질의는 float32), 전송할 때 JSON 소수 자릿수 | 순서 오류는 큼, 정밀도는 작음 |
| V7 | 벡터북(코드북) | 블록 배치 변경(MAJOR), C 코드 추가·가중치·scale 보정(MINOR — MINOR 여도 layout_sha256 은 바뀜, MD §0 "4.1에서 바뀐 것" 1항) | MAJOR 는 큼, MINOR 는 요청 방식에 따라 0(M6) |

**위험 감소 방안**

- **M1 벡터 릴리스 매니페스트(단일 진실 원천).** 파일 하나가 다음을 고정합니다(예: §8.6).
  - `codebook`: version · layout_sha256 · space_id · 코드북 JSON 파일 sha256
  - `embedder`: 모델 파일 sha256 · 토크나이저 파일 전체 sha256 · TypeScript 패키지 버전과 lockfile sha256 · Node.js 버전 · onnxruntime-node 버전 · 토크나이저 라이브러리와 버전 · 실행 공급자 · 그래프 최적화 수준 · 스레드 수 · 최대 토큰 길이 · 유니코드 정규화(NFC) · 접두(문서 `""`, 질의 `"query: "`) · 풀링(CLS) · 투영(앞 256 → L2) · 정본 추론 모드(배치 1, 패딩 없음) · VM 기종 · 임베더 이미지 digest
  - `embedder_fingerprint` = sha256(`embedder` 절의 정규 JSON)
  - `golden_set`: id · sha256 · 문장 수 · 합격 기준
  - `release_id` = `vr-{코드북 버전}-e{임베더 개정}` (예 `vr-6.0.0-e1`)
  - `signature`: 인코더 쪽 서명 키로 매니페스트 전체(서명 칸 제외)를 서명(Q2). 이미지·모델·토크나이저는 서명된 매니페스트 안의 digest·sha256 으로 묶이므로 따로 서명하지 않아도 됩니다
- **M2 같은 저장소·불변 배포·서명 확인(Q2).** 인코더가 매니페스트·모델·토크나이저·골든 세트를 사내 저장소(버전 고정·덮어쓰기 금지 버킷 또는 레지스트리)에 한 번 올리고 매니페스트에 서명합니다. CRM 은 고정해 둔 인코더 공개키로 서명을 확인하고, 파일 sha256 과 이미지 digest 를 확인한 뒤에만 업데이트합니다. 하나라도 실패하면 업데이트하지 않고 현재 release 를 유지합니다. 각자 외부 모델 허브에서 내려받지 않습니다.
- **M3 같은 임베더 이미지 — TypeScript 단일 구현(Q9, §3 R5).** 임베더를 TypeScript 로 한 번 구현해 컨테이너 이미지 하나(같은 digest)로 만들고, CRM 과 인코더가 각자 자기 VM 에서 사이드카로 실행합니다. CRM 이 임베딩을 실행한다는 D1 은 그대로이고(고객 원문은 CRM VM 안의 임베더로만 감), V2·V3·V6 의 구현 차이가 사라집니다.
- **M4 VM 기종 고정 + 기동 시 자가 시험.** 양쪽 VM 의 CPU 세대·명령어 집합을 고정합니다. 임베더는 기동할 때 골든 세트 일부(제안 32문장)를 임베딩해 기준 벡터와 비교하고, 기준에 못 미치면 서비스를 시작하지 않습니다(fail closed). 정적 지문이 잡지 못하는 V4·V5 를 실제 하드웨어에서 잡습니다. 실패하면 직전 정상 release 로 자동으로 되돌리고, 6시간마다(제안) 다시 시험합니다(Q11, FR-2.15, AC-11).
- **M5 정본 추론 모드 — 배치 1(Q10).** 같은 공간에 들어가는 T(lot 문장과 질의)는 배치 1·패딩 없음으로 만듭니다. 같은 문장은 한 번만 임베딩(캐시)하므로 인코더 부담이 작습니다(FR-2.16).
- **M6 요청 경로에서는 버전으로 거부하지 않음(v0.4, §3 R4).**
  - 공간은 `release_id` 로 고릅니다. 요청은 그 release 의 큐로 가고 그 release 공간에서만 탐색됩니다.
  - 요청의 `embedder_fingerprint`·코드북 version·layout_sha256 은 서버가 release 매니페스트와 비교만 합니다. 다르면 탐색은 그대로 하고 `warnings` 와 경보를 남깁니다.
  - CRM 은 T 값과 C **코드**만 보내고 C 칸 값(= 필드 가중치)은 AUTO AUCTION ANALYSIS 가 자기 코드북으로 만듭니다. 코드는 append-only 라 뜻이 바뀌지 않습니다. 서버가 모르는 코드는 빼고 탐색하며 `warnings` 에 적습니다.
  - v0.2 의 "layout_sha256 이 다르면 409", v0.3 의 "임베더 지문·MAJOR 가 다르면 409" 는 모두 삭제했습니다.
- **M7 업그레이드 = 새 공간 병행 운영.** 임베더가 바뀌거나 코드북 MAJOR 가 바뀌면(`governance.reindex_trigger`) 새 `release_id` 로 아래 순서를 밟습니다. 요청에 실린 `release_id` 로 서버가 공간을 고르므로 두 시스템을 같은 순간에 배포할 필요가 없습니다.
  1. 매니페스트 N+1 을 저장소에 발행하고 `vector.control` 로 알림(§3 R3)
  2. 인코더가 새 공간(예 `auction-v6-576-e2`)에 lot 전량 재계산, 기존 공간 N 은 계속 서비스
  3. CRM 이 임베더 N 과 N+1 을 함께 띄움
  4. 그림자 비교: 평가 세트(AC-4)와 실제 요청 일부를 N·N+1 로 함께 검색해 차이를 보고
  5. 전환: CRM 기본 `release_id` 를 N+1 로
  6. N 은 되돌림 기간(제안 7일) 뒤 폐기
- **M8 관측.** 관측 전용 버전 차이 횟수(`warnings`), 자동 복구·자동 되돌림 횟수, 서명 검증 실패 횟수, 기동·주기 자가 시험 결과, 골든 코사인 최솟값, release 별 요청 비율을 대시보드에 둡니다.

| 원인 | 막는 장치 | 잡는 시점 |
| --- | --- | --- |
| V1 모델 파일 | M1 · M2 (서명 · sha256) | 업데이트 · 기동 |
| V2 토크나이저 | M3 (TypeScript 단일 구현 · 같은 이미지) · M1 · 골든 세트 | 빌드 · 기동 |
| V3 전처리 | M3 · 골든 세트 | 빌드 · 기동 |
| V4 런타임·하드웨어 | M4 (기종 고정 · 기동·주기 자가 시험) | 기동 · 6시간마다 |
| V5 배치·패딩 | M5 · 골든 허용 오차 | 배포 전 |
| V6 후처리·직렬화 | M3 · base64 float32 전송(§3 R3) | 빌드 · 계약 시험 |
| V7 벡터북 | M6 (release 라우팅 · 관측 비교) · M7 (병행 운영) | 업그레이드 · 요청마다 관측 |

### R3. 검토 결과 — 데이터 전송 방법과 프로토콜 (VM 인스턴스 Message Queue)

**결론.** 객체 사이 전송 X2·X3 은 **VM 인스턴스에 설치한 MQ — RabbitMQ(AMQP 0-9-1 over TLS)** 로 하고 요청·응답(RPC) 패턴을 씁니다. 요청 큐와 응답 큐를 두고 `correlation_id` = `request_id` 로 짝을 맞춥니다. 고객과의 전송 X1·X4 는 채널 프로토콜(이메일·WhatsApp·웹)을 그대로 쓰고, CRM 안에서는 MQ 대기열(수신·발송)로 받아 처리합니다. 대안 1순위는 NATS JetStream 입니다.

**선택지 비교**

| 기준 | RabbitMQ (VM) | NATS JetStream (VM) | Redis Streams (VM) | PostgreSQL 대기열 | GCP Pub/Sub | 동기 HTTP·gRPC |
| --- | --- | --- | --- | --- | --- | --- |
| VM 인스턴스 설치 | 예 | 예 | 예 | AUTO AUCTION ANALYSIS DB 재사용 | 아니오(관리형) | 해당 없음 |
| 요청·응답 | `reply_to`·`correlation_id` 표준 | 기본 기능 | 직접 구현 | 직접 구현 | 직접 구현 | 기본 |
| 지속성·재전달 | durable·quorum queue, 수동 ack | JetStream ack | consumer group, AOF 설정에 좌우 | 트랜잭션 | 관리형 | 없음(재시도만) |
| DLQ·지연 재시도 | DLX·TTL 기본 | max_deliver + 별도 처리 | 직접 구현 | 직접 구현 | 기본 | 없음 |
| release 별 라우팅 | routing key, 못 보내면 즉시 반환(mandatory) | subject | 키 이름 | 열 값 | 속성 필터 | URL |
| 장애 동안 요청 보관 | 예 | 예 | 설정에 좌우 | 예 | 예 | 아니오 |
| 클라이언트(CRM Python · 인코더 TypeScript) | aio-pika · amqplib | nats.py · nats.js | redis-py · ioredis | psycopg · pg | 공식 SDK | 기본 |
| 운영 부담 | 중 | 낮음 | 낮음 | 낮음, 그러나 CRM 이 AUTO AUCTION ANALYSIS DB 에 직접 씀(결합) | 매우 낮음 | 낮음 |
| 판단 | **권장** | 대안 | 지속성·DLQ 부족 | 시스템 결합 | "VM 인스턴스" 요구와 다름 | 장애 동안 버퍼 없음 |

**동기 HTTP 대신 MQ 를 쓰는 이유**

- §9 가용성 요구("탐색 장애 때 문의를 대기열에 두고 복구 후 재처리")를 브로커가 그대로 맡습니다.
- 임베딩·검색 요청이 몰려도 소비자 수와 prefetch 로 흡수하고, CRM 과 AUTO AUCTION ANALYSIS 의 배포 시점이 서로 묶이지 않습니다.
- `release_id` 를 라우팅 키로 써서 R2 M7 병행 운영이 큐 단위로 나뉩니다. 모르는 release 로 보낸 요청은 "라우팅 불가"로 즉시 돌아오고, CRM 이 활성 release 로 다시 임베딩해 자동으로 다시 보냅니다(FR-3.8, §3 R4).
- 비용은 브로커 1홉(같은 VPC 안 수 ms 수준, P0 에서 측정)과 브로커 운영입니다.
- 결정(Q8): 공통 인프라가 MQ 브로커 전용 VM 을 새로 만들어 운영합니다. 그 VM 에는 브로커만 둡니다. 인코더 파이프라인의 기존 대기열(규격 결정 2026-10-04 11:41: 수집 → RAW 원장 → 대기열 → 인코더)과는 분리합니다.

**토폴로지 (RabbitMQ)**

```
[CRM VM]          [MQ VM — 공통 인프라 전용 · RabbitMQ · VPC 내부 · TLS 5671]                [AUTO AUCTION ANALYSIS VM]

vhost /vector  (CRM·AUTO AUCTION ANALYSIS 공용)
  CRM ── publish ──▶ exchange aaa.search (direct), routing key = search.text.<release_id>
                       ├─▶ queue aaa.search.<release_id>.interactive ─────────────▶ 탐색 worker
                       └─▶ queue aaa.search.<release_id>.batch ───────────────────▶ 탐색 worker
  CRM ◀── consume ── queue crm.search.reply (durable) ◀── publish (reply_to) ───── 탐색 worker
  CRM ◀── subscribe ─ exchange vector.control (topic): manifest.published · space.ready · release.activated ◀── 인코더
                     dead-letter: dlx.vector ─▶ aaa.search.dlq · crm.search.reply.dlq

vhost /crm  (CRM 전용 — AUTO AUCTION ANALYSIS 계정 접근 불가)
  채널 어댑터 ─▶ queue crm.inquiry.in   (inquiry_id 만)  ─▶ P2 worker
  outbox relay ─▶ queue crm.dispatch.out (dispatch_id 만) ─▶ 채널 발송 worker ─▶ 이메일 · WhatsApp
```

**전송별 방법**

| 전송 | 방법 | 프로토콜 | 대기열 메시지 | 보증 |
| --- | --- | --- | --- | --- |
| X1 고객 → CRM | 채널 어댑터 → CRM 원장 저장 → 수신 대기열 | 이메일(수신 웹훅·IMAP) · WhatsApp Business 웹훅(HTTPS, 서명 검증) · 웹 폼(HTTPS) → AMQP(vhost `/crm`) | `inquiry_id` 만. 원문은 CRM DB 에만(claim-check) | 적어도 한 번 + `inquiry_id` 멱등 |
| X2 CRM → AUTO AUCTION ANALYSIS | RPC 요청 | AMQP 0-9-1 over TLS(vhost `/vector`) | SearchRequest(§8.2) — T 값 · C 코드 · 필터 · 버전 | publisher confirm + mandatory, 적어도 한 번 |
| X3 AUTO AUCTION ANALYSIS → CRM | RPC 응답 | AMQP(`reply_to` = `crm.search.reply`) | SearchResponse(§8.3) | 수동 ack, `request_id` 로 중복 제거 |
| X4 CRM → 고객 | 트랜잭션 outbox → 발송 대기열 → 채널 발송 | AMQP(vhost `/crm`) → SMTP · WhatsApp Cloud API(HTTPS) | `dispatch_id` 만. 본문은 CRM DB 에만 | 적어도 한 번 + `dispatch_id` 멱등(같은 고객에게 두 번 보내지 않음) |

**전달 규칙**

1. 적어도 한 번 전달하고 받는 쪽이 멱등 처리합니다. AUTO AUCTION ANALYSIS 는 `request_id` 별 응답을 24시간 보관해 중복 요청에는 저장된 응답을 다시 보냅니다(재계산 없음). CRM 은 첫 응답만 쓰고 나머지는 버립니다.
2. CRM 은 publisher confirm 을 켜고 확인을 받을 때까지 outbox 의 요청 기록을 "전송 중"으로 둡니다. 브로커 장애 뒤에는 outbox 에서 다시 발행합니다.
3. 소비자는 처리를 끝내고 응답 발행 확인까지 받은 뒤 ack 합니다. prefetch 는 worker 당 8(제안)입니다.
4. 마감 시각 `expires_at` 을 봉투에 넣고 메시지 TTL 도 같게 둡니다. 대화형 요청은 10초(제안)입니다. 마감이 지난 요청은 탐색하지 않고 `EXPIRED` 로 답합니다. CRM 은 같은 `request_id` 로 batch 큐에 다시 넣고, 결과가 나오면 X4 로 늦게 보냅니다.
5. 일시 오류는 지연 재시도 큐(1초·5초·30초)로 3회까지 다시 시도하고 그 뒤에는 DLQ 로 보냅니다. 형식 오류(400)는 다시 시도하지 않습니다. 버전 차이는 오류가 아닙니다(§3 R4).
6. 요청마다 독립이라 순서 보장은 필요 없습니다.
7. 대화형(영업 화면이 기다림)과 batch(재처리·야간 매칭)는 큐를 나눕니다.

**보안**

- 브로커는 외부 IP 없이 같은 VPC 안에 두고, 방화벽은 CRM·AUTO AUCTION ANALYSIS VM 의 서비스 계정·네트워크 태그만 허용합니다. TLS 1.2 이상(5671)만 엽니다.
- 계정은 최소 권한입니다. CRM 계정은 `aaa.search` 발행 · `crm.search.reply` 소비 · `vector.control` 구독 + `/crm` 전체, AUTO AUCTION ANALYSIS 계정은 `aaa.search.*` 소비 · 응답 발행 · `vector.control` 발행만 합니다. AUTO AUCTION ANALYSIS 계정은 `/crm` 에 접근할 수 없어 고객 원문 경계가 유지됩니다.
- 비밀번호·인증서는 비밀 관리 서비스(Secret Manager)에 둡니다. 브로커 로그와 추적에는 본문을 남기지 않습니다.
- 브로커 디스크도 데이터 저장소입니다. 메시지 TTL 과 DLQ 보관 기간(제안 7일)을 두고 디스크 암호화를 켭니다.
- X2 본문에는 고객 원문·차량번호·소유자 정보·VIN 12~17 자리가 없습니다(FR-3.1). X1·X4 대기열에는 id 만 있습니다. 따라서 브로커에 남는 메시지에 고객 원문은 없습니다(AC-14).

**크기·정밀도·가용성**

- T 1개는 float32 256개 = 1,024바이트, base64 로 1,368바이트입니다. 32청크 요청도 100KB 미만이라 메시지 상한을 256KB 로 둡니다. 넘으면 CRM 이 청크를 나눠 여러 요청으로 보내고 RRF 로 합칩니다.
- `t_block` 은 float32 little-endian 바이트를 base64 로 보내 값이 비트 단위로 같게 합니다(R2 V6, AC-15). JSON 숫자 배열은 디버그용으로만 허용합니다.
- P0~P3 은 브로커 VM 1대(영속 디스크·스냅샷)와 CRM outbox 로 운영합니다. 브로커가 멈춰도 요청을 잃지 않습니다. P4 에서 서로 다른 영역의 3대 클러스터와 quorum queue 로 올립니다.

### R4. 검토 결과 — "임베더 지문이 자기 인코더 지문과 다르면 검색하지 않는다" (삭제, v0.4)

**결론: 삭제합니다.** 요청마다 `409 EMBEDDER_MISMATCH` 로 거부하는 기능을 없애고, 지문 확인은 **배포·기동 시점**으로 옮깁니다. 같은 이유로 요청 단위 `409 CODEBOOK_MISMATCH` 도 없애고, 서버가 모르는 C 코드는 오류 대신 경고로 바꿉니다(§12 Q13 확인). 이제 요청 경로에서는 버전 때문에 실패하는 응답이 나오지 않습니다.

**오류율 판단 — 거부가 생기는 경우**

| 경우 | 실제 품질 문제인가 | v0.3 동작 | v0.4 동작 |
| --- | --- | --- | --- |
| 지문 계산 차이 — 같은 임베더인데 두 시스템이 지문을 만드는 방식(키 순서·숫자 표기·런타임 버전 읽기)이 다름 | 아님 — 거짓 거부 | 요청마다 409 | 지문은 서명된 매니페스트에 적힌 값을 그대로 씀(각자 계산하지 않음) — 차이가 생길 수 없음 |
| release 전환 중 — CRM 은 N+1, 서버 일부는 아직 N | 아님 — 전환 타이밍 | 409 또는 `NO_ROUTE` | release 라우팅으로 각자 자기 공간에서 탐색. 큐가 없으면 CRM 이 활성 release 로 다시 임베딩해 자동 재발행(FR-3.8) |
| 설정 오류 — CRM 이 매니페스트와 다른 임베더로 기동 | 예 | 모든 요청 409 → 검색 전면 실패 | 기동 자가 시험에서 멈추고 직전 정상 release 로 자동 되돌림 — 검색은 계속됨(FR-2.15) |
| 실행 중 변질 — 같은 이미지라 거의 없음 | 예(드묾) | 모든 요청 409 | 주기 자가 시험이 잡아 경보 + 직전 정상 release 로 되돌림 |

요청 단위 거부는 거짓 거부와 전환 타이밍에서 품질 문제 없이 실패만 늘리고, 진짜 문제(설정 오류)에서도 해결이 아니라 "검색 전면 실패"를 만듭니다. Q2·Q9·Q10·Q11 결정(서명 매니페스트, 공용 TypeScript 이미지, 배치 1, 같은 기종)으로 지문이 달라질 경로는 배포·기동 단계에만 남습니다. 확인도 그 단계에서 하는 것이 맞습니다.

**대체하는 장치 — 모두 요청 경로 밖**

1. **서명 검증** — 인코더가 서명한 매니페스트·골든 세트만 받습니다(Q2). 검증에 실패하면 업데이트하지 않고 현재 release 를 유지합니다(FR-2.19).
2. **기동 자가 시험** — 실패하면 그 release 로 서비스를 시작하지 않고 직전 정상 release 이미지로 자동으로 되돌립니다(FR-2.15).
3. **주기 자가 시험** — 6시간마다(제안) 골든 문장 32개를 다시 시험하고, 하루 1회 종단 검증 질의(골든 질의 10개의 상위 10 결과를 기준과 비교)를 돌립니다. 실패하면 경보를 울리고 되돌립니다.
4. **release 라우팅** — 요청은 `release_id` 큐로 가고 그 release 공간에서만 탐색됩니다(§3 R3).
5. **관측 전용 비교** — 서버는 요청의 `embedder_fingerprint`·코드북 값을 release 매니페스트와 비교합니다. 다르면 탐색은 그대로 하고 `warnings` 와 경보만 남깁니다(FR-4.1).

**남는 위험.** 경보가 울리기 전까지(최대 주기 시험 간격) 품질 저하가 조용히 있을 수 있습니다. 같은 이미지·같은 기종·서명으로 발생 경로 자체를 막고, 주기 시험 간격은 운영 지표를 보고 조정합니다.

**Q13 설명 — 코드북 거부(`409 CODEBOOK_MISMATCH`)와 모르는 코드 거부(`422 UNKNOWN_CODE`)도 함께 없앤 이유**

| 항목 | 코드북 거부 | 모르는 코드 거부 |
| --- | --- | --- |
| 막으려던 것 | CRM 이 다른 블록 배치(코드북 MAJOR)를 전제로 만든 요청이 다른 공간에서 탐색되는 것 | 서버 코드북에 없는 C 코드 때문에 C 칸이 잘못 만들어지는 것 |
| v0.4 구조에서 그 위험이 있나 | 없음. 탐색 공간은 요청의 `release_id` 큐가 정하고, 그 큐의 서버는 그 release 코드북만 씁니다. CRM 은 C 칸 값이 아니라 코드만 보내므로 칸 배치를 CRM 이 정하지 않습니다 | 없음. C 칸은 서버가 자기 코드북으로 만듭니다. 모르는 코드는 들어갈 칸이 없을 뿐, 잘못된 칸이 생기지 않습니다 |
| 그런데도 거부가 생기는 경우 | 요청에 적힌 코드북 값이 오래된 경우(CRM 설정 갱신 지연). 탐색 자체는 맞습니다 | CRM 매핑 표에 오타가 있거나 코드북보다 먼저 코드를 넣은 경우. 코드북 우선(append-only) 정책이라 드뭅니다 |
| 거부하면 | 맞는 탐색인데 실패 → 고객이 답을 못 받음 | 코드 하나 때문에 T 와 나머지 코드까지 버려짐 → 고객이 답을 못 받음 |
| 경고로 바꾸면 | 탐색 성공 + `CODEBOOK_VERSION_DIFF` 경고 → 매니페스트 업데이트 점검 | 그 코드만 빼고 탐색(T·나머지 코드는 그대로) + `UNKNOWN_CODE` 경고 → 매핑 표 점검 |
| 남는 위험 | 없음 — 공간은 release 가 보장 | 빠진 코드만큼 결과가 덜 구체적일 수 있음 — 경고 건수로 감시 |

| 선택지 | 내용 | 평가 |
| --- | --- | --- |
| A | 둘 다 경고(v0.4 현재) | 요청 경로 실패 0. 품질 영향은 경고로 보임 |
| B | 둘 다 거부 유지(v0.3) | 품질 이득 없이 실패만 늘어남 |
| **C (권장)** | 운영은 A. 계약 시험·배포 전 검증에서만 요청에 `strict: true` 를 붙여 두 경우를 거부 | 매핑 표 오류를 운영 전에 잡고, 운영 고객 요청은 실패시키지 않음 |

### R5. 검토 결과 — CRM 인코더를 같은 언어(TypeScript)로 컴파일 · 토크나이저 구현 동일화 (v0.4)

**결론: 수용합니다.** 임베더(텍스트 정규화 → 토크나이저 → ONNX 추론 → CLS → 앞 256 → L2)를 **TypeScript 패키지 하나**로 만들고, 인코더와 CRM 이 같은 빌드 산출물(같은 이미지 digest)을 실행합니다. Q9 의 공용 이미지가 이 TypeScript 이미지입니다. 토크나이저 구현이 하나뿐이므로 R2 의 V2(토크나이저 구현 차이)가 구조적으로 사라집니다.

| 항목 | 내용 |
| --- | --- |
| 범위 | CRM 쪽 "인코더" = T 블록 임베더입니다. CRM-agent 의 나머지(프로파일링·매칭·타기팅·피드백, Python)는 그대로 두고 임베더를 로컬 사이드카로 부릅니다(전체 TypeScript 이식은 비목표, §5) |
| 패키지 | `vector-embedder`(TypeScript, 인코더 쪽이 관리·발행) — NFC 정규화 → 토크나이저 → onnxruntime-node(int8 ONNX, CPU) → CLS → 앞 256 → L2 |
| 빌드 | Node.js LTS 버전 고정, `package-lock.json` + `npm ci`, `tsc` 컴파일 산출물을 컨테이너 이미지로 만들고 이미지 digest 를 매니페스트에 넣습니다(§8.6) |
| 실행 | 인코더 VM 과 CRM VM 이 같은 이미지를 각자 로컬 사이드카로 띄웁니다. 인코더 프로세스와 CRM-agent(Python)는 로컬 소켓으로 호출합니다. 고객 원문은 CRM VM 밖으로 나가지 않습니다 |
| 토크나이저 라이브러리 | P0 에서 후보(예: transformers.js 토크나이저, Rust 코어 HF tokenizers 의 Node 바인딩)를 같은 기준으로 비교해 하나로 고정합니다. 기준: 규격 측정에 쓴 Python 참조(HF tokenizers)와 골든 세트·퍼즈 문장 1만 개에서 토큰 id 100% 일치(AC-18) |
| 기존 lot T | Python 참조 임베더로 만든 lot T 가 이미 있다면, TypeScript 임베더는 새 임베더이므로 전량 재계산(`governance.reindex_trigger`)한 뒤 첫 release `vr-6.0.0-e1` 로 시작합니다 |

- 토크나이저가 Python 참조와 일부 입력에서 달라도 CRM 과 인코더는 같은 TypeScript 구현을 쓰므로 두 시스템 사이 공간은 어긋나지 않습니다. 100% 기준은 규격 측정값(바이어 질의 0.971, 별칭 0.96)과 비교할 수 있게 하려는 것입니다. AC-4 는 TypeScript 임베더로 다시 잽니다.

### D3. 확인 사항 결정 (사용자 결정, v0.4)

| # | 결정 | 반영 |
| --- | --- | --- |
| Q1 | 6.0 기준이 맞음 | §2.5 확정, §2.6 설명. 규격 5.0 문구 수정은 PATCH(6.0.1)로 벡터북 담당에 요청 |
| Q2 | 인코더가 벡터 매니페스트·골든 세트를 발행하고 서명 → CRM 이 서명을 확인한 뒤 업데이트 | §3 R2 M1·M2, FR-2.19, §8.6 `signature`, AC-16 |
| Q3 | Claude 파싱 가능 — 회사의 현재 계정으로 한정. 계정 고정·개인정보 제거를 CRM-agent 에 구현(v0.5) | FR-2.14, G4, §9 보안, AC-17, §10(구현) |
| Q4 | 검색은 MQ 소비자로 노출, 부분 C 채점은 P2 에서 구현 | FR-3.6, FR-4.8, §11 P2 |
| Q5 | 고객 전송 = 시작가·낙찰가를 뺀 차량 정보. 고객에게 보내는 가격은 **낙찰가 × 1.25**(25% 가산)만 (v0.5) | §8.3·§8.4, FR-5.3, FR-6.1, FR-6.7, AC-9, §10(구현) |
| Q6 | R1 권고 수용 | FR-2.13(P2), 부록 C.2 |
| Q7 | 지금은 영어·한국어만. 아랍어·러시아어 등은 번역기로 영어로 옮긴 뒤 임베딩(예정) | FR-2.20, §11 P3, S6, Q12 |
| Q8 | 공통 인프라가 MQ 브로커 전용 VM 을 만들어 운영 | §3 R3, §9 |
| Q9 | 공용 이미지 — TypeScript 단일 구현(R5) | §3 R2 M3, R5, FR-2.18 |
| Q10 | 배치 1 | §3 R2 M5, FR-2.16 |
| Q11 | 같은 기종 고정 | §3 R2 M4, §8.6 `host` |
| Q12 | 번역기 = Q3 의 Claude 현재 계정(제안 수용). 별도 번역기는 추후 버전 업데이트에서 결정 | FR-2.20 |

## 4. 배경과 문제

- **CRM-agent 현재**: 고객 프로파일링(METHOD 1~4)을 위해 자체 54차원 특징 공간(md5 해싱 텍스트 포함)과 샘플 경매 데이터로 동작합니다. 이 공간은 v6 576 공간과 비교할 수 없습니다.
- **AUTO AUCTION ANALYSIS v6**: 텍스트 입력 검색(Graph RAG)이 규격으로 정의되어 있으나 상태는 "6.0 사전 규격 — 구현은 enc-2.x `search` 명령"입니다(§10.4b).
- **문제**: 바이어 문의는 CRM 으로 들어오는데, 실제 경매 lot 과 맞추는 검색은 v6 공간에서만 정확합니다. 두 시스템을 잇는 전송 규약과 T 블록 정의가 없습니다.

## 5. 목표와 비목표

**목표**

- G1. 고객 문자열을 CRM 이 v6 T 블록 벡터로 바꿔 AUTO AUCTION ANALYSIS 에 검색을 요청한다.
- G2. 벡터 유사도 탐색 값을 CRM 이 받아 고객 전송(METHOD 3)과 피드백(METHOD 4)에 쓴다.
- G3. CRM 의 질의 T 는 인코더의 lot T 와 같은 서명된 release 의 같은 TypeScript 임베더 이미지로 만들어 같은 공간에서 비교된다(§3 D1·R2·R5).
- G4. 고객 원문은 AUTO AUCTION ANALYSIS 와 MQ 로 가지 않는다. 외부로 나가는 것은 Q3 승인 범위(회사 현재 계정의 Claude 파싱·번역 호출, 개인정보 제거 후)뿐이다. 고객에게는 내부 평가값과 가격(시작가·낙찰가)이 전송되지 않는다.
- G5. 버전 확인은 배포·기동 시점(서명 검증·자가 시험)에 하고, 요청 경로에서는 버전 때문에 실패하지 않는다. 요청·응답에는 release 와 버전 값을 남겨 재현할 수 있게 한다(§3 R4).

**비목표**

- VECTORBOOK v6 사전·블록 배치·가중치 적합(`fit_weights`) 변경.
- 수집기·인코더 내부 구현(RAW 원장 → 정규화 원장), VIN 해석 학습.
- CRM 쪽 고객 프로파일링(METHOD 1)과 고객 클러스터 매칭(METHOD 2) 방식 변경.
- 시세 추정 모형(시작가 × 이웃 비율) 변경.
- CRM-agent 전체의 TypeScript 이식. TypeScript 로 만드는 것은 T 블록 임베더뿐이다(§3 R5).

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
| S6 러시아어 문의 (P3) | "Нужен Sorento дизель 2019+, пробег до 100 000 км" | 언어 판별 → 영어로 번역 → S1 과 같음. P3 전에는 자동 전송하지 않고 영업 담당자에게 넘김(FR-2.20) |

## 7. 기능 요구사항 — 프로세스 단계별

우선순위: P0 = 첫 출시 필수, P1 = 첫 출시 목표, P2 = 후속.

### P1 · 고객 | 문자열 입력 (전송 X1)

| ID | 요구사항 | 우선 | 근거 |
| --- | --- | --- | --- |
| FR-1.1 | 입력 채널: 이메일·WhatsApp·웹 폼·CRM 문의 등록·영업 메모·문서(텍스트 추출본)를 받는다 | P0 | §10.4b input |
| FR-1.2 | X1 으로 받은 문자열은 원문 그대로 CRM 원장에 보관하고, 검색 경로에는 정제본만 쓴다 | P0 | — |
| FR-1.3 | 수신 즉시 고객·채널·수신 시각·문의 id 를 붙인다 | P0 | — |
| FR-1.4 | 채널 어댑터는 원문을 CRM 원장에 저장한 뒤 수신 대기열(`crm.inquiry.in`, vhost `/crm`)에 `inquiry_id` 만 넣는다(claim-check). `inquiry_id` 로 멱등 처리한다 | P0 | §3 R3 |

### P2 · CRM | EMBEDDING · T block VECTOR 치환

| ID | 요구사항 | 우선 | 근거 |
| --- | --- | --- | --- |
| FR-2.1 | 개인정보 제거: 차량번호·소유자 정보·연락처를 지운다. VIN 은 1~11 자리만 남기고 12~17 자리는 지운다 | P0 | §10.4b chunking |
| FR-2.2 | 차 1대를 말하는 단문(512 토큰 이하, 문단 1개)은 청킹하지 않는다 | P0 | §10.4b input |
| FR-2.3 | 각 청크 앞에 문맥 머리말(출처·날짜·VIN 1~11·절 이름)을 붙인다 | P1 | §10.4b chunking |
| FR-2.4 | 긴 입력은 구조(절·표·서식 칸) 우선 의미 청킹 → 인접 청크 임베딩 코사인 하위 25% 를 경계 보조로 → 512 토큰 상한 · 오버랩 10~15%(64~77 토큰, 문장 경계) · 최소 64 토큰(짧으면 앞 청크에 붙임) | P1 | §10.4b chunking |
| FR-2.5 | **CRM 이 임베딩을 실행한다**(공용 TypeScript 임베더 사이드카, FR-2.18). 모델 `Snowflake/snowflake-arctic-embed-l-v2.0` 공식 int8 ONNX(`onnx/model_int8.onnx`), CLS(sentence_embedding) 출력, 질의 접두 `"query: "`, 1,024차원 중 앞 256차원(MRL) → L2 정규화 | P0 | §3, `text_block` |
| FR-2.6 | CRM 임베더는 회사 자체 VM 에서만 실행하고 외부 임베딩 API 호출은 egress 정책으로 막는다 | P0 | §3 |
| FR-2.7 | 임베더 지문 = sha256(벡터 릴리스 매니페스트 `embedder` 절의 정규 JSON) — 항목은 §3 R2 M1. 지문은 서명된 매니페스트에 적힌 값을 그대로 쓰고 각자 계산하지 않는다. 모든 X2 에 `release_id` 와 지문을 넣되, 지문은 관측·경보용이며 요청 거부에 쓰지 않는다 | P0 | §3 D1·R2·R4 |
| FR-2.8 | 배포 전 골든 세트(인코더가 만든 기준 문장·기준 T 벡터)로 검증하고, 기준을 못 넘으면 배포하지 않는다(AC-1) | P0 | §3 D1 |
| FR-2.9 | 576 질의 벡터를 V·C·O·T·N·S 순서로 정의하고 **T 칸(176–431)에 청크 임베딩을 치환**한다. 값이 없는 블록은 0 벡터 + 블록 결측 비트로 둔다 | P0 | §2, `vector.assembly`, `missing_policy` |
| FR-2.10 | 치환 전 검증: 차원 256, 유한값, L2 노름 1 ± 1e-3 | P0 | — |
| FR-2.11 | 같은 정규화 텍스트는 다시 임베딩하지 않는다(텍스트 해시 + 임베더 지문 → 벡터 캐시) | P1 | §10.1 "같은 문장은 임베딩 1회" |
| FR-2.12 | 문의를 구조 파싱(현행 규칙 파서)해 **수치 조건은 필터**로 만든다. 예산은 만원 단위로 환산(KRW ÷ 10,000, USD 는 환율 설정으로 KRW 환산 후) | P1 | `filters.filter_first_rule` |
| FR-2.13 | 파싱한 **범주 코드는 T 칸이 아니라 C 칸(64–135)에 치환**하고 프로필을 `search` 로 바꾼다. 코드북 코드 매핑 표와 §3 R1 측정 결과가 나온 뒤에 켠다 | P2 | §3 R1 |
| FR-2.14 | 외부 LLM 파싱은 **Claude 만, 회사의 현재 계정 API 키 하나로만** 쓴다(Q3). 키는 Secret Manager 에 두고 CRM 파서만 읽는다. 설정된 키가 그 계정 것이 아니면 LLM 파서를 켜지 않고 규칙 파서만 쓴다. 보내기 전에 FR-2.1 개인정보 제거를 먼저 한다. 실패·거부 시 규칙 파서로 돌아간다. 임베딩은 계속 자체 VM 에서만 한다. 구현: 키 SHA-256 지문 고정(`llm_api_key_sha256`, `crm-agent llm-pin --save`), `crm_agent/privacy.py` 개인정보 제거 | P1 | Q3, §3 자체 VM 원칙 |
| FR-2.15 | 임베더는 기동할 때 매니페스트의 모든 파일 sha256 을 확인하고 골든 세트 일부(제안 32문장)를 임베딩해 기준 벡터와 비교한다. 하나라도 못 넘으면 그 release 로 서비스를 시작하지 않고 직전 정상 release 이미지로 자동으로 되돌린다. 6시간마다(제안) 같은 시험을, 하루 1회 종단 검증 질의를 돌리고 실패하면 경보 + 되돌림 | P0 | §3 R2 M4, R4 |
| FR-2.16 | 정본 추론 모드: 유니코드 NFC 정규화, 배치 1(Q10), 패딩 없음. 인코더와 같은 임베더 이미지(digest 고정)를 같은 VM 기종(Q11)에서 쓴다 | P0 | §3 R2 M3·M5 |
| FR-2.17 | 블록 칸 번호(T 176–431, C 64–135)는 코드에 박지 않고 매니페스트가 가리키는 코드북 JSON 의 `vector.blocks` 에서 읽는다 | P1 | §3 R2 M1 |
| FR-2.18 | 임베더는 TypeScript 패키지 `vector-embedder` 하나로 구현하고(Node.js LTS·onnxruntime-node·토크나이저 라이브러리 버전 고정, `npm ci`), 그 이미지를 CRM VM 에 사이드카로 띄운다. CRM-agent(Python)는 로컬 소켓으로만 호출한다. 토크나이저 라이브러리는 P0 비교(AC-18)로 고정한다 | P0 | §3 R5, Q9 |
| FR-2.19 | 업데이트 절차(Q2): `manifest.published` 알림 → 매니페스트·서명 내려받기 → 고정된 인코더 공개키로 서명 확인 → 파일 sha256·이미지 digest 확인 → 이미지 받기 → 기동 자가 시험 → 준비 완료 → `release.activated` 에 전환. 어느 단계든 실패하면 업데이트하지 않고 현재 release 를 유지하고 경보를 울린다 | P0 | §3 R2 M2, Q2 |
| FR-2.20 | 언어 판별(Q7): 한국어·영어는 그대로 처리한다. 그 밖의 언어(아랍어·러시아어 등)는 번역기로 영어로 옮긴 뒤 FR-2.1~2.13 을 적용한다(P3). 원문과 번역문을 CRM 원장에 함께 보관하고, X2 청크 머리말에 `lang_src`·`translated` 를 적는다. P3 전에는 그런 문의를 자동 전송하지 않고 영업 담당자에게 넘긴다(P1). 번역기는 Claude 현재 계정(Q12, FR-2.14 의 계정 고정·개인정보 제거 그대로 적용)이며, 별도 번역기는 추후 버전에서 정한다 | P1 · P3 | Q7, Q12 |

### P3 · CRM | T block 벡터 값 검색 요청 (전송 X2)

| ID | 요구사항 | 우선 | 근거 |
| --- | --- | --- | --- |
| FR-3.1 | X2 는 T 벡터 값·청크 메타데이터·필터·버전 지문만 보낸다. **고객 원문 문자열은 보내지 않는다** | P0 | §3 D1·D2 |
| FR-3.2 | 요청에 `release_id`·코드북 버전·layout_sha256·공간 ID·임베더 지문을 넣는다. `release_id` 는 라우팅에, 나머지는 관측·재현에만 쓴다 | P0 | 거버넌스 version_rule, §3 R4 |
| FR-3.3 | 블록 가중치는 CRM 이 곱하지 않는다. 프로필 이름만 보내고(`buyer_text` 기본) 서버가 `weights.active` 또는 프로필 사전값을 적용한다 | P0 | `weights.policy` |
| FR-3.4 | X2·X3 은 같은 VPC 안 VM 인스턴스의 RabbitMQ(AMQP 0-9-1 over TLS, vhost `/vector`)로 보낸다. 서비스별 최소 권한 계정, 외부 IP 없음 | P0 | §3 R3 |
| FR-3.5 | 적어도 한 번 전달: publisher confirm·mandatory 를 켜고, 확인 전까지 CRM outbox 에 "전송 중"으로 둔다. 다시 보낼 때도 같은 `request_id` 를 쓴다 | P0 | §3 R3 전달 규칙 1·2 |
| FR-3.6 | 검색 메서드는 MQ RPC 로 부른다: 교환기 `aaa.search`, routing key `search.text.<release_id>`, `reply_to` = `crm.search.reply`. HTTP JSON 은 목 서버·디버그용으로만 둔다 | P0 | §3 R3, Q4 |
| FR-3.7 | 대화형과 batch 를 다른 큐로 보낸다. 대화형 마감(제안 10초)이 지나 `EXPIRED` 가 오면 같은 `request_id` 로 batch 큐에 다시 넣고 결과는 X4 로 늦게 보낸다 | P1 | §3 R3 전달 규칙 4·7 |
| FR-3.8 | 자동 복구: 발행이 `NO_ROUTE`(그 release 큐 없음)로 돌아오면 CRM 은 활성 release 를 확인하고, CRM 원장의 정제 문자열을 그 release 임베더로 다시 임베딩해 같은 `request_id` 로 한 번 다시 보낸다. 그래도 실패하면 batch 큐에 두고 운영 알림 | P0 | §3 R4 |

### P4 · AUTO AUCTION ANALYSIS | T block 벡터 유사도 탐색

| ID | 요구사항 | 우선 | 근거 |
| --- | --- | --- | --- |
| FR-4.1 | 버전으로 거부하지 않는다(§3 R2 M6·R4). 탐색 공간은 요청이 들어온 `release_id` 큐로 정해진다. 요청의 임베더 지문·코드북 version·layout_sha256 은 release 매니페스트와 비교만 하고, 다르면 탐색은 그대로 하고 `warnings` 와 경보를 남긴다. 모르는 C 코드는 빼고 탐색하며 `warnings` 에 적는다 | P0 | §3 R4, 거버넌스 version_rule |
| FR-4.2 | 필터는 벡터 탐색 전에 적용한다: 가격·연식·지역 같은 선택도 높은 조건, `hard_exclude`(전손 침수 유, VIN 불량), 요청한 `buyer_preferences` | P0 | `filters` |
| FR-4.3 | Graph RAG: ① 청크 T ↔ node_stat.t_centroid(I → D → W) 코사인 상위 노드 ② 그 노드 아래 C 노드(V 좌표에 대응하는 C 우선) → O → lot 수집(kmin 5 사다리) ③ 전체 HNSW(lot 400) 상위 B 와 합쳐 576 가중합으로 정확 채점 → 상위 k | P0 | §10.4, §10.4b |
| FR-4.4 | 기본값 k = 10, kmin = 5, B = 20. B ≥ 20 이면 전체 kNN 과 같은 결과(동일성 게이트), B ≤ 10 은 유의하게 나쁨. C 칸이 있는 질의는 후보 수를 넉넉히(규격 운영 예 200) | P0 | §10.4, §15.6, `vector.scoring` |
| FR-4.5 | 청크가 여럿이면 청크별 결과를 역순위 융합(RRF)으로 합친다. RRF 상수는 응답에 기록한다(제안 60) | P1 | §10.4b graph_rag 4 |
| FR-4.6 | t_centroid 가 없는 노드(구성원 0)는 건너뛰고 전체 HNSW 로 내려간다. VIN 없는 lot 은 사다리 1~3 을 건너뛴다 | P0 | `graph.query.fallback` |
| FR-4.7 | `request_id` 별 응답을 24시간 보관하고 중복 요청에는 저장된 응답을 다시 보낸다. 마감(`expires_at`)이 지난 요청은 탐색하지 않고 `EXPIRED` 로 답한다. 처리와 응답 발행 확인 뒤에 ack 한다 | P0 | §3 R3 전달 규칙 1·3·4 |
| FR-4.8 | 부분 C 채점: 질의가 준 C 필드의 칸만으로 lot 의 C 를 잘라 cos_C 를 계산한다(부록 C.4). 한 필드에 코드가 m 개면 각 칸 값은 w/√m | P2 | §3 R1, Q4 |

### P5 · AUTO AUCTION ANALYSIS | 벡터 유사도 탐색 값 반환 (전송 X3)

| ID | 요구사항 | 우선 | 근거 |
| --- | --- | --- | --- |
| FR-5.1 | 결과마다 lot_key · 순위 · 점수 · 블록별 cos · 사용 블록 · 경로(W → D → I → C → O 노드 id) · 사다리 단계(같은 I/D/W/전체) · 매칭 청크 · 매물 표시 정보 · 가격 상태를 돌려준다 | P0 | `graph.query.explanation` |
| FR-5.2 | 가격 상태는 `낙찰가 \| 실거래가 \| 거래 가격 없음` 중 하나로, 추정값을 실제 가격처럼 쓰지 않는다 | P0 | §12 actual_price |
| FR-5.3 | 응답 필드를 **내부 전용**과 **고객 전송 가능**으로 표시한다(§8.3). X3 의 가격 전부(시작가·낙찰가·실거래가·가격 상태·예측 시세)와 점수·경로·비교 사례는 내부 전용. 고객 가격은 CRM 이 FR-6.7 로 따로 계산한다 | P0 | 등급 "외부 공유 금지", Q5 |
| FR-5.4 | 결과가 0건이면 이유(필터로 0건 · 유사도 미달)를 돌려준다 | P1 | — |
| FR-5.5 | 응답에 적용한 가중치 출처(prior · active)와 지연 시간을 넣는다 | P1 | `weights` |

### P6 · CRM | 반환 정보 고객 전송 (전송 X4)

| ID | 요구사항 | 우선 | 근거 |
| --- | --- | --- | --- |
| FR-6.1 | CRM 은 X3 결과를 METHOD 3 에 넘겨 고객 클러스터 전송을 만든다. 메시지에는 **고객 전송 가능 필드만** 쓴다 — 시작가·낙찰가를 뺀 차량 정보와 FR-6.7 의 고객 가격(§8.4) | P0 | FR-5.3, Q5 |
| FR-6.2 | 전송 기록(dispatch)에 lot_key 목록과 X2 의 `request_id` 를 남긴다 | P0 | — |
| FR-6.3 | METHOD 4 피드백 이벤트에 `lot_key` 를 기록한다. 이 신호(문의 반응)는 v6 가중치 적합(실제 가격 잔차 전용)에 넣지 않는다 | P0 | `weights.policy`, §12.1 |
| FR-6.4 | 결과 0건이면 고객에게 보내지 않고 영업 담당자에게 알린다. CRM 완화 검색 결과는 내부 표시용으로만 쓴다 | P1 | — |
| FR-6.5 | CRM 은 X2·X3 요약(지연, 후보 수, 사다리 단계 비율, 결과 수)을 METHOD 4 보고서에 붙인다 | P1 | §10.5 evaluation |
| FR-6.6 | X4 는 트랜잭션 outbox(전송 기록과 같은 트랜잭션) → 발송 대기열(`crm.dispatch.out`, `dispatch_id` 만) → 채널 발송 worker 로 보낸다. `dispatch_id` 로 멱등 처리해 같은 고객에게 두 번 보내지 않는다 | P0 | §3 R3 |
| FR-6.7 | 고객 가격 = **낙찰가 × 1.25**(`customer_price_markup`), KRW 는 1만원 단위로 올림(가산율이 25% 아래로 내려가지 않게). 가격 상태가 `낙찰가` 일 때만 계산하고, 그 밖(경매 전 `거래 가격 없음`, `실거래가`)에는 "가격 낙찰 후 안내"로 쓴다(§12 Q14). 시작가·낙찰가 원값은 보내지 않는다 | P0 | Q5 |

## 8. 데이터 계약 (초안)

### 8.0 MQ 메시지 봉투 (X2 · X3 · 제어 메시지)

AMQP 메시지 속성과 헤더입니다. 본문은 §8.2·§8.3 의 JSON 입니다.

| 속성 · 헤더 | 값 |
| --- | --- |
| `message_id` | UUID v7 — 발행할 때마다 새 값(다시 보낼 때도 새 값) |
| `correlation_id` | `request_id` — 요청과 응답을 짝짓는 값(다시 보낼 때도 같은 값) |
| `reply_to` | `crm.search.reply` |
| `type` | `search.text.request.v1` · `search.text.response.v1` · `search.text.error.v1` · `manifest.published.v1` · `space.ready.v1` · `release.activated.v1` |
| `content_type` · `content_encoding` | `application/json` · `utf-8` |
| `delivery_mode` | 2 (영속) |
| `expiration` | 마감까지 남은 ms (`expires_at` 과 같은 시각) |
| `app_id` | `crm-agent` · `aaa-search` |
| `headers.schema_version` | `1` |
| `headers.release_id` | `vr-6.0.0-e1` (routing key 에도 씀) |
| `headers.embedder_fingerprint` | `sha256:…` |
| `headers.expires_at` | RFC 3339 UTC |
| `headers.payload_sha256` | 본문 무결성 확인용 |
| `headers.traceparent` | W3C trace context |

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
  "release_id": "vr-6.0.0-e1",
  "codebook": { "version": "6.0.0", "layout_sha256": "7de872234ea9b8307dad1cd0d2493cc6b3709be4a6435e2d0049f30b35e20e82", "space_id": "auction-v5-576" },
  "embedder": { "model": "Snowflake/snowflake-arctic-embed-l-v2.0", "runtime": "onnx-int8", "prefix": "query: ", "projection": "mrl-256-l2", "fingerprint": "sha256:…" },
  "origin": { "system": "crm-agent", "customer_id": "C002", "inquiry_id": "Q0066", "channel": "email" },
  "profile": "buyer_text",
  "chunks": [
    {
      "chunk_id": "c1",
      "header": { "source": "email", "date": "2026-10-10", "section": "body", "vin11": null, "lang": "en", "lang_src": "en", "translated": false },
      "tokens": 41,
      "t_block": { "dim": 256, "dtype": "float32", "encoding": "f32le-base64", "data": "…1,368자…" }
    }
  ],
  "c_block": null,
  "blocks_present": ["T"],
  "deadline": { "lane": "interactive", "expires_at": "2026-10-10T07:15:10Z" },
  "filters": {
    "price_max_manwon": 2500, "year_min": 2018, "mileage_max_km": 100000,
    "buyer_preferences": ["침수 이력 없음"], "hard_exclude": "default"
  },
  "params": { "k": 10, "kmin": 5, "beam_b": 20, "rrf_k": 60 },
  "return": { "path": true, "block_scores": true, "comparables": false }
}
```

- `t_block.data` 는 float32 little-endian 256개(1,024바이트)의 base64 이며, 576 질의 벡터의 176–431 칸에 그대로 치환됩니다. 왕복 후 값이 비트 단위로 같아야 합니다(AC-15). 디버그 때만 `"encoding": "json"` 과 `"values": [...]` 를 허용합니다. 고객 원문은 들어가지 않습니다(FR-3.1).
- `c_block` 은 FR-2.13 을 켤 때만 보내고 `blocks_present` 에 `C` 를 더합니다. 필드별 코드 목록으로 보내고(질의에 없는 필드는 빼서 마스크), 칸 값은 서버가 만듭니다(§3 R2 M6, 부록 C.2):
  `{ "fields": { "body_type": ["BT_SUV_M"], "fuel_type": ["FU_DSL"] }, "source": { "body_type": "model_dict:쏘렌토", "fuel_type": "token:diesel" } }`
- 부정 조건은 `filters.exclude_codes` 로 보냅니다(예 `{ "usage4": ["UH_RENT"], "transmission": ["TR_MT"] }`). C 칸에는 넣지 않습니다.
- 가중치는 보내지 않습니다(FR-3.3).

### 8.3 X3 · AUTO AUCTION ANALYSIS → CRM (SearchResponse)

```json
{
  "request_id": "b2f6c0a4-6a43-4d6e-9d0f-2d5a7d1e9c11",
  "release_id": "vr-6.0.0-e1",
  "codebook": { "version": "6.0.0", "layout_sha256": "7de872234ea9b830…", "space_id": "auction-v5-576" },
  "warnings": [],
  "observed": { "embedder_fingerprint_match": true, "codebook_version_match": true },
  "weights": { "profile": "buyer_text", "source": "prior", "values": { "T": 1.0, "V": 0.0, "C": 0.0, "O": 0.0, "N": 0.0, "S": 0.0 } },
  "results": [
    {
      "rank": 1, "lot_key": "glovis:2026-10-12:5744",
      "score": 0.812, "rrf_score": 0.0164, "block_cos": { "T": 0.812 }, "blocks_used": ["T"],
      "path": { "w": "…", "d": "…", "i": "…", "c": "…", "o": "…" }, "ladder": "D",
      "matched_chunks": ["c1"], "t_centroid_cos": { "I": 0.77, "D": 0.84, "W": 0.61 },
      "listing": { "year": 2021, "maker": "기아", "model": "모하비", "fuel": "FU_DSL", "mileage_km": 97300, "auction_house": "glovis", "lot_no": "5744", "auction_date": "2026-10-12" },
      "price": { "status": "거래 가격 없음", "actual_price_manwon": null, "start_price_manwon": 2330, "estimate_manwon": 2410 },
      "flags": ["is_imputed"]
    }
  ],
  "diagnostics": { "chunks": 1, "candidates": 176, "ladder_share": { "I": 0.13, "D": 0.25, "W": 0.57, "all": 0.05 }, "filters_applied": ["price_max", "year_min", "mileage_max", "hard_exclude"], "latency_ms": { "graph": 0, "hnsw": 0, "rescore": 0 } }
}
```

| 필드 | 공개 범위 |
| --- | --- |
| `listing` (연식·제조사·모델·연료·주행·경매장·출품번호·경매일) — 시작가·낙찰가를 뺀 차량 정보 | 고객 전송 가능(Q5) |
| `price` 전부(시작가·낙찰가·실거래가·가격 상태·예측 시세) | 내부 전용(Q5). `status` 가 `낙찰가` 이면 CRM 이 `actual_price_manwon` × 1.25 로 고객 가격을 계산(FR-6.7) |
| `score` · `block_cos` · `path` · `ladder` · `t_centroid_cos` · `flags` · `diagnostics` · `weights` · `warnings` · `observed` | 내부 전용 |

### 8.4 X4 · CRM → 고객

| 필드 | 내용 |
| --- | --- |
| 수신자 | 문의 고객 + 같은 고객 profiling cluster 의 유사 멤버(METHOD 3 규칙) |
| 채널 · 언어 | 고객 선호 채널·언어 |
| 차량 목록 | 결과별 `listing` 필드 + 고객 가격(낙찰가 × 1.25, 1만원 단위 올림 — 낙찰 전이면 "가격 낙찰 후 안내"), 순위 순 |
| 금지 | 내부 전용 필드 전부 — 시작가·낙찰가 원값·실거래가·가격 상태·예측 시세, 점수·경로·플래그·가중치(Q5) |

### 8.5 오류

MQ 에서는 오류도 응답 큐로 옵니다(`type` = `search.text.error.v1`, 본문 `{ "request_id", "status", "code", "detail" }`). `status` 는 HTTP 와 같은 숫자를 씁니다. `NO_ROUTE` 는 브로커가 돌려주는 전송 단계 신호입니다. **버전 차이는 오류가 아닙니다** — 결과와 함께 `warnings` 로 옵니다(§3 R4).

| 코드 | 상황 | CRM 동작 |
| --- | --- | --- |
| `NO_ROUTE` (전송 단계) | 그 `release_id` 의 큐가 없음 — 브로커가 mandatory 메시지를 되돌림 | 자동 복구: 활성 release 로 다시 임베딩해 1회 재발행(FR-3.8), 실패 시 batch 큐 + 운영 알림 |
| `400 INVALID_T_BLOCK` | 차원·노름·유한값·base64 검증 실패 | 재임베딩 후 1회 재시도, 실패 시 운영 알림 |
| `408 EXPIRED` | 마감이 지나 탐색하지 않음 | 같은 `request_id` 로 batch 큐에 다시 넣음(FR-3.7) |
| `422 EMPTY_AFTER_FILTER` | 필터로 후보 0건 | FR-6.4 |
| `503 UNAVAILABLE` | 탐색 서비스 장애 | 지연 재시도 큐 3회 → DLQ, 운영 알림 |

| 경고 (`warnings`) | 상황 | CRM 동작 |
| --- | --- | --- |
| `EMBEDDER_FINGERPRINT_DIFF` | 요청 지문이 release 매니페스트와 다름 — 탐색은 그대로 함 | 운영 경보, CRM 임베더 자가 시험 즉시 실행 |
| `CODEBOOK_VERSION_DIFF` | 요청 코드북 version·layout_sha256 이 release 와 다름 | 기록, 매니페스트 업데이트 확인 |
| `UNKNOWN_CODE` | 서버 코드북에 없는 C 코드 — 빼고 탐색 | 매핑 표 점검 알림 |

v0.3 의 `409 CODEBOOK_MISMATCH` · `409 EMBEDDER_MISMATCH` · `422 UNKNOWN_CODE` 는 삭제했습니다(§3 R4).

### 8.6 벡터 릴리스 매니페스트 (예)

```json
{
  "release_id": "vr-6.0.0-e1",
  "published_at": "2026-10-10T00:00:00Z",
  "publisher": "aaa-encoder",
  "codebook": {
    "version": "6.0.0", "space_id": "auction-v5-576",
    "layout_sha256": "7de872234ea9b8307dad1cd0d2493cc6b3709be4a6435e2d0049f30b35e20e82",
    "file": { "path": "codebook/used_car_vector_codebook_v6.json", "sha256": "…" }
  },
  "embedder": {
    "model_id": "Snowflake/snowflake-arctic-embed-l-v2.0",
    "files": [
      { "path": "onnx/model_int8.onnx", "sha256": "…" },
      { "path": "tokenizer.json", "sha256": "…" },
      { "path": "tokenizer_config.json", "sha256": "…" },
      { "path": "special_tokens_map.json", "sha256": "…" }
    ],
    "image": "registry.internal/vector-embedder@sha256:…",
    "package": { "name": "vector-embedder", "language": "typescript", "version": "…", "lockfile_sha256": "…" },
    "runtime": { "node": "…(LTS 고정)", "onnxruntime_node": "…", "provider": "cpu", "graph_optimization": "all", "intra_op_threads": 1 },
    "tokenizer": { "library": "…(AC-18 로 선정)", "version": "…", "max_length": 512, "truncation": "right" },
    "host": { "machine_family": "…", "cpu_isa": "…" },
    "text_normalization": "NFC",
    "prefix": { "document": "", "query": "query: " },
    "pooling": "cls",
    "projection": { "mrl_dim": 256, "then": "l2" },
    "inference_mode": { "batch_size": 1, "padding": false }
  },
  "embedder_fingerprint": "sha256:…",
  "golden_set": { "id": "golden-6.0.0-e1", "sha256": "…", "sentences": 500, "startup_sample": 32, "periodic_hours": 6, "min_cosine": 0.999 },
  "routing": { "routing_key": "search.text.vr-6.0.0-e1", "space_id": "auction-v5-576" },
  "observe_only": ["embedder_fingerprint", "codebook.version", "codebook.layout_sha256"],
  "signature": { "alg": "ECDSA_P256_SHA256", "key_id": "…(인코더 서명 키)", "value": "base64:…" }
}
```

- 토크나이저 파일 목록은 모델 저장소의 실제 파일로 확정합니다. 값이 `…` 인 칸은 인코더 담당이 첫 발행 때 채웁니다(Q2).
- `signature.value` 는 `signature` 칸을 뺀 매니페스트 정규 JSON 에 대한 서명입니다. 알고리즘·키 보관 방식(예: 클라우드 KMS 비대칭 키)은 인코더 담당이 정하고, CRM 은 그 공개키를 설정에 고정해 둡니다.
- `observe_only` 칸은 요청과 비교만 하고 거부에 쓰지 않습니다(§3 R4).
- `max_length` 512 는 청크 상한(FR-2.4)에 맞춘 제안값이며, 인코더의 lot 문장 설정과 같아야 합니다.

## 9. 비기능 요구사항

| 영역 | 요구사항 |
| --- | --- |
| 보안·개인정보 | 외부 임베딩 API 금지(egress 차단). 고객 원문은 AUTO AUCTION ANALYSIS·MQ 로 미전송. 외부 egress 허용 목록은 Anthropic API(회사 현재 계정, Q3)뿐이고 보내기 전에 개인정보를 지움. 차량번호·소유자 정보 미전송, VIN 은 1~11 자리만, 로그에 원문 저장 금지(해시만), 등급 "내부 매입 검토용" 필드와 가격(시작가·낙찰가)의 고객 노출 금지(Q5). 매니페스트는 서명 확인 후에만 적용(Q2) |
| 재현성 | 요청·응답에 `release_id`·코드북 버전·layout_sha256·공간 ID·임베더 지문·가중치 출처를 남긴다. 임베딩 모델·T 투영 방식이 바뀌면 lot 전량 재계산 대상이므로 새 release 의 새 공간을 병행 운영한 뒤 전환한다(§3 R2 M7, 거버넌스 reindex_trigger) |
| 정합성 | 같은 입력 → 같은 순위(RRF 포함 결정적). 질의 T 와 lot T 는 같은 서명된 매니페스트·같은 TypeScript 이미지·배치 1·같은 VM 기종의 임베더(§3 R2·R5) |
| 자원 | CRM 임베더는 모델 파일 약 570MB(규격 §3)를 싣는다. 실행 메모리·CPU 는 P0 에서 측정해 기록 |
| 성능(제안 — 측정 후 확정) | 단문 질의 종단 p95 ≤ 2초, 10청크 문서 ≤ 10초, 임베딩 캐시 적중 시 임베딩 생략 |
| 가용성 | 탐색 장애 동안 요청은 MQ 큐와 CRM outbox 에 남고 복구 후 처리된다(유실 0, AC-12). 버전 차이는 요청을 실패시키지 않는다(§3 R4) — 임베더 문제는 기동·주기 자가 시험이 잡아 직전 정상 release 로 되돌린다. 브로커는 공통 인프라 전용 VM(Q8), P0~P3 1대 + 스냅샷, P4 3대 클러스터·quorum queue. CRM 자체 검색(샘플 공간)은 내부 참고용으로만 |
| 전송 | X2·X3 은 VPC 내부 공통 인프라 전용 RabbitMQ(TLS 5671, 최소 권한 계정), 메시지 상한 256KB, 브로커 메시지·DLQ 보관 7일(제안), 본문 로그 금지(§3 R3) |
| 관측 | 요청 수·실패율·지연·결과 0건 비율·사다리 단계 비율·`warnings` 종류별 횟수(지문·코드북 차이, 모르는 코드)·`NO_ROUTE` 자동 복구 횟수·자동 되돌림 횟수·기동·주기 자가 시험 결과·골든 코사인 최솟값·서명 검증 실패 횟수·release 별 요청 비율·큐 길이·DLQ 건수·`EXPIRED` 비율·Claude 파싱 호출·실패 수를 대시보드로 |

## 10. CRM-agent 영향과 현재 구현과의 차이 (PR #1 기준)

| 항목 | 현재 | 요구 | 조치 |
| --- | --- | --- | --- |
| T 블록 의미 | `crm_agent/vectorbook.py` 의 T = CRM 입력 질의 블록(54차원 자체 공간) | T = v6 Text 블록(256차원, 576 의 176–431) | README 정정 완료. CRM 내부 블록 이름을 v6 와 겹치지 않게 바꾼다(예: C → K 클러스터, A → L lot, T → Q 질의) |
| C 블록 이름 | CRM 벡터북 C = 차량 클러스터 블록 | v6 C = 범주 72차원 | 위와 같음 |
| 텍스트 임베딩 | md5 해싱 bag-of-words(`vectorize.py`) | CRM 이 공용 TypeScript 임베더(arctic-embed-l-v2.0 int8 · MRL 256) 실행(§3 D1·R5) | 임베더 자체는 인코더 쪽 TypeScript 패키지·이미지를 그대로 씀. CRM-agent 에는 사이드카 클라이언트(`crm_agent/embedding/`, 신규)만 추가. 고객 프로파일링 공간은 유지 |
| AUTO AUCTION ANALYSIS | `crm_agent/auction.py` = 샘플 데이터 위 로컬 클러스터링 | v6 인코더·검색이 기준 | `AuctionAnalysisClient`(신규)가 MQ RPC 로 X2·X3 처리(outbox·멱등·마감), 로컬 분석은 오프라인·테스트용 대역 |
| 버전 관리 | `FeatureSpace.fingerprint()` 는 CRM 내부 공간만 다룸 | 서명된 벡터 릴리스 매니페스트(§3 R2, Q2) | 매니페스트 서명 확인·sha256 확인·업데이트·자동 되돌림(`crm_agent/embedding/manifest.py`, 신규), `NO_ROUTE` 자동 복구 |
| 문의 수신 | CLI·함수 호출로 문의 등록 | 채널 어댑터 → 원장 → 수신 대기열(claim-check), 언어 판별(Q7) | 채널 어댑터와 `crm.inquiry.in` 소비자(신규), 한국어·영어 외 언어는 영업 담당자에게(P3 에 번역) |
| 하드 제약 | `check_constraints()` 가 CRM 쪽에서 거름 | v6 필터를 벡터 탐색 전에(filter_first_rule) | 파서 결과 → X2 `filters`(만원 단위), CRM 쪽 재검사는 표시용 |
| 범주 코드 | 파서가 브랜드·차종·연료 문자열을 냄 | 코드북 코드(BT_·FU_·TR_·DR_·MT_)로 C 칸에(P2) | 파서 출력 → 코드북 코드 매핑 표 |
| 외부 LLM 파서 | **v0.5 구현됨** — 키 지문 고정(`pinned_client`, `llm-pin`), 다른 인증 수단·다른 엔드포인트 거부, 전송 전 `redact_pii()` | Claude 사용 가능 — 회사 현재 계정 한정(Q3) | 운영에서는 키를 Secret Manager 에서 환경 변수로 주입하고 `llm-pin --save` 로 지문 고정 후 `use_llm` 켬 |
| METHOD 3 전송 | **가격 v0.5 구현됨** — `Vehicle.start_price`·`hammer_price` 추가, 메시지에는 `customer_price()` = 낙찰가 × 1.25(1만원 올림)만, 낙찰 전은 "가격 낙찰 후 안내". 디스패처는 아직 직접 호출 | X4 는 시작가·낙찰가를 뺀 차량 정보 + 고객 가격(Q5), outbox → 발송 대기열 | 디스패처를 outbox 기록 + `crm.dispatch.out` 발송으로. 예산 비교 기준은 §12 Q15 |
| METHOD 4 피드백 | CRM 차량 id 기준 | `lot_key` 기준, v6 가중치 적합에는 미반영 | 피드백 이벤트에 `lot_key` 추가 |

## 11. 단계별 일정

| 단계 | 범위 | 완료 조건 |
| --- | --- | --- |
| P0 계약·임베더·전송 | §8 스키마 확정, TypeScript 임베더 패키지·이미지와 토크나이저 선정(AC-18), 서명된 매니페스트 첫 발행·서명 확인 업데이트, 골든 세트, 기동·주기 자가 시험과 자동 되돌림, 공통 인프라 브로커 VM·토폴로지·계정, 목 소비자(AUTO AUCTION ANALYSIS 대역) | AC-1·AC-2·AC-3·AC-10·AC-11·AC-13·AC-15·AC-16·AC-18 통과, §12 Q13 답변 |
| P1 단문 검색 | P1~P6 의 P0 요구사항(`buyer_text`, 청킹 없음, 영어·한국어), outbox·멱등·마감, Claude 파싱(현재 계정 한정 — CRM-agent 구현 완료), 고객 가격 규칙(구현 완료) | AC-4~AC-6·AC-9·AC-12·AC-14·AC-17 통과, §12 Q14·Q15 답변 |
| P2 필터·범주 코드 | FR-2.12 필터, FR-2.13 C 칸 치환, FR-4.8 부분 C 채점, §3 R1 네 가지 비교 측정 | AC-7 통과, R1 채택안 결정 |
| P3 문서 검색·다국어 | FR-2.3·2.4 청킹, FR-4.5 RRF, FR-2.20 번역(아랍어·러시아어 등 → 영어) | AC-8·AC-19 통과 |
| P4 운영 | 캐시·대시보드·지연 목표 확정, CRM 내부 블록 이름 변경, 브로커 3대 클러스터, 첫 release 업그레이드 연습(§3 R2 M7) | 2주 운영 지표 보고, 병행 운영 전환·되돌림 시연 |

## 12. 확인이 필요한 것

Q1~Q12 는 결정되었습니다(§3 D3). 남은 질문은 셋입니다.

| # | 질문 | 이 PRD 의 가정 |
| --- | --- | --- |
| Q13 | §3 R4 에서 임베더 지문과 같은 이유로 요청 단위 `409 CODEBOOK_MISMATCH`·`422 UNKNOWN_CODE` 도 경고로 바꾼 것(설명: §3 R4 "Q13 설명") | 선택지 C — 운영은 경고, 계약 시험·배포 전 검증에서만 `strict: true` 로 거부 |
| Q14 | 낙찰가가 없는 차(경매 전 `거래 가격 없음`, `실거래가`만 있는 차)의 고객 가격 | "가격 낙찰 후 안내"로 쓰고 숫자는 보내지 않음(현재 구현). 대안: 예측 낙찰가 × 1.25 를 "예상가"로 표시 |
| Q15 | 문의 예산과 비교하는 가격 — 지금은 내부 기준가(가산 전)로 비교하므로, 예산 2,500만원 고객에게 고객 가격 3,000만원(= 2,400 × 1.25) 차가 갈 수 있음 | 고객 가격 기준(내부 기준가 × 1.25)으로 비교하는 것을 권장. 결정 전까지 현행 유지 |

## 13. 수용 기준

| ID | 기준 |
| --- | --- |
| AC-1 | 골든 세트의 모든 문장에서 CRM 임베더 T 와 인코더 기준 T 의 코사인 ≥ 0.999. 같은 이미지·같은 기종·배치 1·스레드 1 이므로 목표는 비트 단위 동일이며, 다르면 원인을 기록한다. 미달 시 그 release 를 적용하지 않음 |
| AC-2 | 모든 X2 의 T 블록이 256차원 · 유한값 · L2 노름 1 ± 1e-3 이고 176–431 칸에 치환된다(계약 시험) |
| AC-3 | 요청의 코드북 version·layout_sha256 을 바꿔 보내도 탐색은 성공하고 `CODEBOOK_VERSION_DIFF` 경고가 온다. 서버에 없는 C 코드를 넣으면 그 코드만 빠진 결과와 `UNKNOWN_CODE` 경고가 온다 |
| AC-4 | 해외 바이어 문의 24개 평가 세트(영어·한국어)에서 TypeScript 임베더로 잰 상위 10 차종 정확도 ≥ 0.96 (규격 측정값: 별칭 사전 적용 0.96, T 256 측정 0.971 — 이보다 낮아지면 실패) |
| AC-5 | 사다리 ∪ 전체 상위 B(20) 결과가 전체 kNN 결과와 같다(규격 §15.6 동일성 게이트를 T 질의에도 적용) |
| AC-6 | X2 요청·로그에 고객 원문·차량번호·소유자 정보·VIN 12~17 자리가 없고, 외부로 나가는 연결은 Anthropic API(Q3)뿐이며 외부 임베딩 API 연결은 0건(egress 시험) |
| AC-7 | 필터 적용 시 결과가 모두 필터를 만족하고(가격은 만원 단위), `hard_exclude` lot 이 결과에 없다. C 칸 치환 시 T 칸 값은 문자열 임베딩과 같다 |
| AC-8 | 여러 청크 입력에서 같은 입력 → 같은 RRF 순위, 청크별 매칭이 `matched_chunks` 로 추적된다 |
| AC-9 | X4 고객 메시지에 내부 전용 필드(§8.3)가 하나도 없다 — 시작가·낙찰가 원값·실거래가·가격 상태·예측 시세 포함. 가격은 낙찰가 × 1.25(1만원 올림)만 나오고 낙찰 전 차는 숫자 없이 안내 문구만 나온다(렌더러 시험 `tests/test_targeting.py`, Q5) |
| AC-10 | 요청의 임베더 지문을 바꿔 보내도 탐색은 성공하고 `EMBEDDER_FINGERPRINT_DIFF` 경고와 운영 경보가 남는다. 요청 경로에서 버전 때문에 실패한 응답이 0건이다(§3 R4) |
| AC-11 | 매니페스트와 다른 파일(토크나이저 파일 하나 교체, 접두 공백 제거, 다른 onnxruntime-node 버전)로 임베더를 띄우면 기동 자가 시험에서 멈추고, 직전 정상 release 로 자동으로 되돌아가 검색이 계속된다(고객 요청 실패 0) |
| AC-12 | 같은 요청을 두 번 발행해도 탐색 1회 · CRM 결과 1건 · X4 1회다. 브로커를 재시작하는 동안 보낸 요청은 outbox 재발행으로 모두 처리된다(유실 0) |
| AC-13 | 모르는 `release_id` 로 발행하면 `NO_ROUTE` 가 돌아오고, CRM 이 활성 release 로 다시 임베딩해 한 번 다시 보내 결과를 받는다. 병행 운영 중 release N 과 N+1 요청은 각자 자기 공간에서 탐색된다 |
| AC-14 | 브로커에 남는 메시지(대기열·DLQ)에 고객 원문·연락처·차량번호가 없다. AUTO AUCTION ANALYSIS 계정으로 vhost `/crm` 에 접근하면 거부된다 |
| AC-15 | `t_block` 을 보내고 받은 뒤 256개 값이 비트 단위로 같다(base64 float32 왕복 시험) |
| AC-16 | 서명이 틀리거나 모르는 키로 서명된 매니페스트, sha256 이 다른 파일·이미지는 업데이트되지 않고 현재 release 가 계속 서비스한다. 올바른 서명이면 기동 자가 시험을 거쳐 업데이트된다(Q2) |
| AC-17 | Claude 파싱은 회사 현재 계정의 키로만 호출된다 — 다른 키를 설정하면 LLM 파서가 켜지지 않고 규칙 파서로 동작한다. Claude 로 보내는 본문에 차량번호·소유자 정보·연락처·VIN 12~17 자리가 없다(Q3). 구현 시험: `tests/test_llm.py`, `tests/test_privacy.py` |
| AC-18 | 선정한 TypeScript 토크나이저가 골든 세트와 퍼즈 문장 1만 개에서 Python 참조(HF tokenizers)와 토큰 id 가 100% 같다. 못 미치면 불일치 목록을 기록하고 승인을 받는다(§3 R5) |
| AC-19 (P3) | 한국어·영어가 아닌 문의는 영어로 번역된 뒤 임베딩되고, 원문·번역문이 CRM 원장에 함께 남으며, X2 청크 머리말에 `lang_src`·`translated` 가 적힌다. 번역 경로의 정확도 기준은 P3 에서 정한다 |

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
| 벡터 릴리스 매니페스트 | 코드북·임베더·골든 세트를 한 묶음으로 고정한 파일. `release_id` 로 부름(§3 R2, §8.6) |
| 정본 추론 모드 | 같은 공간에 들어가는 T 를 만드는 고정 방식 — NFC 정규화, 배치 1, 패딩 없음 |
| MQ · 브로커 | 메시지 대기열과 그것을 운영하는 서버. 이 PRD 에서는 VM 인스턴스의 RabbitMQ(§3 R3) |
| correlation_id | 요청과 응답을 짝짓는 값 — `request_id` 와 같음 |
| claim-check | 대기열에는 id 만 넣고 본문은 원장에 두는 방식 — 고객 원문이 브로커에 남지 않음 |
| outbox | 보낼 메시지를 업무 기록과 같은 트랜잭션으로 DB 에 먼저 쓰고, 별도 relay 가 발행하는 방식 — 브로커 장애에도 유실 없음 |
| DLQ | 처리에 계속 실패한 메시지를 따로 모아 두는 큐(dead-letter queue) |
| 사이드카 | 같은 VM 에서 본 프로그램 옆에 띄우는 보조 프로세스. 여기서는 TypeScript 임베더(§3 R5) |
| 서명 검증 | 인코더가 서명한 매니페스트를 CRM 이 고정된 공개키로 확인한 뒤에만 적용하는 절차(Q2) |
| 자동 복구 | `NO_ROUTE` 때 CRM 이 활성 release 로 다시 임베딩해 한 번 다시 보내는 동작(FR-3.8) |
| 자동 되돌림 | 자가 시험에 실패한 release 대신 직전 정상 release 로 돌아가는 동작(FR-2.15) |
| parent 간선 | 하위 노드 → 상위 노드 외래키. 6.0 에서는 W ← D ← I ← C ← O ← lot 의 나무(§2.6) |

## 부록 B. 규격 근거 위치

| 주제 | VECTORBOOK_v6.md | used_car_vector_codebook_v6.json |
| --- | --- | --- |
| 블록 배치·가중치 프로필 | §0, §2 | `vector.blocks`, `vector.weight_profiles`, `weights` |
| T 텍스트 블록 | §3 | `vector.text_block` |
| C 범주 블록 | §4 | `vector.category_block_layout` |
| 그래프 층·노드 | §10.1, §10.2 | `graph.layers`, `graph.creation_order` |
| parent 간선·노드 id·표 | §10.2, §10.3 | `graph.edges`, `graph.node_id`, `graph.tables`, `graph.storage_modes`, `changes_from_v5_2` |
| 질의·후보 사다리 | §10.4, §10.4a | `graph.query` |
| 텍스트 입력 검색(Graph RAG) | §10.4b | `graph.retrieval_text_input` |
| 필터 | §13 | `filters` |
| 동일성 게이트 | §15.6 | `validation_2026_10_04.identity_gate` |
| 거버넌스·버전 | — | `governance` (`version_rule`, `reindex_trigger`, `codebook_role`) |
| 임베딩 잡음(배치·패딩) | §10.2 | `graph.node_id` |
| 인코더 구현(TypeScript)·기존 대기열 | §17 1항 | `governance.architecture_5_1`, `governance.decisions_log`(2026-10-04 11:41) |
| C 필드 목록 | §4 | `vector.category_block_layout` |
| 후보 생성·노드 빔 측정 | §10.4, §10.4a | `graph.query`, `vector.scoring` |

## 부록 C. C 블록 필드 목록과 후보 생성 규칙 규격 (§3 R1 인용 근거)

C.1 과 C.3 은 규격을 그대로 옮긴 것이고(`vector.category_block_layout`, `graph.query`, `graph.retrieval_text_input`, `vector.scoring`, MD §4·§10.4·§10.4a·§10.4b·§15.6), C.2 와 C.4 는 이 PRD 의 제안·해석입니다.

### C.1 C 블록 필드 목록 (규격)

576 칸 = C 블록 시작 64 + 블록 안 자리.

| # | 필드 | 한글 | 구역(뜻 순서) | 블록 안 자리 | 576 칸 | 칸 수 | 가중치 | 복수 | 상태 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `manufacturer_tier` | 제조사 티어 | WMI 1~3 | 0–7 | 64–71 | 8 | 1.2 | — | 사용 |
| 2 | `vehicle_kind` | 종별(자동차관리법 분류) | WMI 1~3 | 8–11 | 72–75 | 4 | 0.8 | — | 사용 |
| 3 | `body_type` | 차종(크기·형태) | VDS 4~8(·9) | 12–23 | 76–87 | 12 | 1.0 | — | 사용 |
| 4 | `fuel_type` | 연료·동력 | VDS 4~8(·9) | 24–35 | 88–99 | 12 | 1.0 | — | 사용 |
| 5 | `transmission` | 변속기 | VDS 4~8(·9) | 36–41 | 100–105 | 6 | 0.6 | — | 사용 |
| 6 | `drivetrain` | 구동방식 | VDS 4~8(·9) | 42–45 | 106–109 | 4 | 0.8 | — | 사용 |
| 7 | `body_config` | 차체 구성(복수 선택) | VDS 4~8(·9) | 46–53 | 110–117 | 8 | 0.8 | 예 | 사용 |
| 8 | `lifecycle` | 세대 위치 | VIS 10~17 | 54–57 | 118–121 | 4 | 1.0 | — | 사용 |
| 9 | `production_region` | 생산 지역 | VIS 10~17 | 58–63 | 122–127 | 6 | 0.0 | — | 미사용(5.1) — 예약·항상 마스크 |
| 10 | `color4` | 색상군 | 등록(VIN 아님) | 64–67 | 128–131 | 4 | 0.5 | — | 사용 |
| 11 | `usage4` | 용도 이력 | 등록(VIN 아님) | 68–71 | 132–135 | 4 | 1.0 | — | 사용 |

합계 72칸 = 576 벡터의 64–135.

| 필드 | 코드 (칸 순서) | 값 출처 (5.1~, 매물 정보·코드북 정규화) |
| --- | --- | --- |
| `manufacturer_tier` | `MT_KOR_MASS` 국산 대중 · `MT_KOR_PREM` 국산 프리미엄 · `MT_EU_PREM` 유럽 프리미엄 · `MT_EU_MASS` 유럽 대중 · `MT_JP` 일본 · `MT_US` 미국 · `MT_EV` 전기차 전용 · `MT_EXOTIC` 슈퍼카·초고가 | 매물 제조사 |
| `vehicle_kind` | `VK_PASS` 승용 · `VK_VAN` 승합 · `VK_TRUCK` 화물 · `VK_SPECIAL` 특수 | 특장 표시면 특수, 차종 BT_TRUCK이면 화물, 승차정원 11인 이상이면 승합, 나머지 승용 |
| `body_type` | `BT_LIGHT` 경차 · `BT_SUB` 소형 · `BT_COMPACT` 준중형 · `BT_MID` 중형 · `BT_LARGE_S` 준대형 · `BT_LARGE` 대형 · `BT_SUV_S` 소형 SUV · `BT_SUV_M` 중형 SUV · `BT_SUV_L` 대형 SUV · `BT_RV` RV/미니밴/승합 · `BT_SPORT` 스포츠/쿠페/컨버터블 · `BT_TRUCK` 화물/밴/특장 | 모델명 사전(v1 BODY 규칙) |
| `fuel_type` | `FU_GAS` 가솔린 · `FU_DSL` 디젤 · `FU_LPG` LPG · `FU_GAS_LPG` 가솔린+LPG(겸용) · `FU_MHEV` 마일드 하이브리드(48V) · `FU_HEV_G` 하이브리드(가솔린) · `FU_HEV_D` 하이브리드(디젤) · `FU_PHEV` 플러그인 하이브리드 · `FU_EV` 전기 · `FU_FCEV` 수소 · `FU_CNG` CNG · `FU_ETC` 기타/미상 | 매물 연료 |
| `transmission` | `TR_AT` 자동(토크컨버터) · `TR_MT` 수동 · `TR_CVT` 무단(CVT) · `TR_DCT` 듀얼클러치(DCT/DSG) · `TR_SAT` 세미오토 · `TR_RED` 감속기(전기차 1단) | 매물 변속기 |
| `drivetrain` | `DR_FF` 전륜(2WD) · `DR_FR` 후륜(2WD) · `DR_AWD` 상시 4WD/AWD · `DR_PT` 파트타임 4WD | 차명 토큰(4WD·AWD·xDrive·콰트로·4MATIC) |
| `body_config` | `BC_VAN` 밴·화물 개조(2·3·5·6인승 밴) · `BC_SUPERCAB` 슈퍼캡·킹캡 · `BC_DOUBLECAB` 더블캡 · `BC_LONG` 장축·초장축 · `BC_SPECIAL` 특장(탑·냉동·윙·덤프·크레인) · `BC_LWB` 리무진·롱휠베이스 · `BC_CAMPER` 캠핑카 · `BC_WELFARE` 복지·장애인 개조 | 차명·차종 토큰(밴·슈퍼캡·더블캡·초장축·탑차·냉동) |
| `lifecycle` | `LC_CUR` 현행 세대 · `LC_PREV` 직전 세대 · `LC_OLD` 2세대 이상 이전 · `LC_DISC` 단종 차종·철수 브랜드 | 세부모델명(세대 코드: MQ4·UM 등) |
| `production_region` | `PR_KR` 국내 · `PR_NA` 북미(미국·캐나다·멕시코) · `PR_EU` 유럽 · `PR_JP` 일본 · `PR_CN` 중국 · `PR_ETC` 기타 지역 | (5.1 미사용) 매물 origin 값이 있어도 쓰지 않음 |
| `color4` | `CG_WHITE` 흰색·진주 · `CG_BLACK` 검정 · `CG_GRAYSILVER` 회색·은색 · `CG_CHROMATIC` 유채색·기타 | 매물·원부 색상(v1 color_group 10칸 → 4칸, KAIWA 색상 감가: 무채색 기준·유채색 5%) |
| `usage4` | `UH_PRIVATE` 자가·리스 · `UH_RENT` 렌터카 · `UH_BIZ` 영업용 · `UH_GOV` 관용 | 원부 용도이력·매물 용도(v1 usage_history 6칸 → 4칸, 모름은 마스크) |


- 구역 합: WMI 1~3 12칸 · VDS 4~8(·9) 42칸 · VIS 10~17 10칸 · 등록(VIN 아님) 8칸 = 72칸. 구역 이름은 "VIN 구역이 뜻하는 정보" 순서일 뿐이고, 값은 VIN 이 아니라 매물 정보에서 옵니다(5.0~).
- 값을 쓰는 순서(5.1~): 매물 값(수집기 코드북 정규화) → 제원 사전(비어 있을 때). VIN 에서 읽는 값은 없습니다.
- **필드 안의 칸 값 = 그 필드의 가중치**(가격 영향). 한 필드에 코드 하나(one-hot × 가중치)이고, `body_config` 만 복수 선택입니다.
- `production_region` 6칸은 예약입니다(가중치 0, 항상 마스크, 배치 불변). 매물이 origin 값을 주어도 쓰지 않습니다. C 노드 키는 나머지 **10개 필드**의 코드 조합입니다(`graph.layers[4]`).
- 모르는 값은 0 + 마스크입니다(예: `usage4` 모름 = 마스크).
- v1·v2 코드 호환(`v1_map`): 색상 CL_WHITE→CG_WHITE, CL_BLACK→CG_BLACK, CL_GRAY·CL_SILVER→CG_GRAYSILVER, 나머지 색→CG_CHROMATIC / 용도 US_PRIVATE·US_LEASE→UH_PRIVATE, US_RENT→UH_RENT, US_BIZ→UH_BIZ, US_GOV→UH_GOV, US_UNKNOWN→마스크.
- 코드 정책: append-only. 새 코드는 벡터북에 먼저 추가한 뒤 수집기가 따릅니다(`governance.codebook_role`, `check_codebook_sync.js`).

### C.2 문의 → C 코드 치환 규칙 (CRM 쪽 제안)

1. **코드북 코드만 보냅니다.** CRM 파서 출력 → 코드북 코드 매핑 표(수집기와 같은 모델명 사전·토큰 규칙)를 거칩니다. 칸 값(= 필드 가중치)은 AUTO AUCTION ANALYSIS 가 만듭니다(§3 R2 M6).
2. **필드별 목록**으로 보냅니다(`c_block.fields`, §8.2). 문의에 없는 필드는 보내지 않습니다(= 마스크).
3. **확실한 값만** 코드로 바꿉니다. 모호하면 보내지 않고 T(문자열 임베딩)에 맡기거나, 대안이 분명할 때만 한 필드에 여러 코드를 보냅니다. 여러 코드면 각 칸 값은 w/√m(m = 코드 수)으로 필드 노름을 w 로 유지합니다(제안, FR-4.8).
4. **부정 조건은 필터**입니다(`filters.exclude_codes`). C 칸에는 "원하는 값"만 넣습니다.
5. `production_region` 은 보내지 않습니다(미사용). "국산만" 같은 요구는 `manufacturer_tier`(MT_KOR_MASS·MT_KOR_PREM) 코드나 필터로 바꿉니다.
6. 매핑 표에는 코드북 버전을 적습니다. 서버가 모르는 코드는 빼고 탐색하며 `UNKNOWN_CODE` 경고를 주므로, CRM 은 그 경고를 받으면 매핑 표를 점검합니다(§8.5).

| 문의 표현 (예) | 필드 | 보낼 값 | 비고 |
| --- | --- | --- | --- |
| 쏘렌토 · Sorento | `body_type` | `BT_SUV_M` | 모델명 사전(v1 BODY 규칙) — 수집기와 같은 표 |
| 팰리세이드급 · 대형 SUV | `body_type` | `BT_SUV_L` | |
| SUV 중형 또는 대형 | `body_type` | `BT_SUV_M` · `BT_SUV_L` | 복수, 각 칸 1.0/√2 |
| 기아 · 현대 | `manufacturer_tier` | `MT_KOR_MASS` | 제네시스는 `MT_KOR_PREM` |
| 디젤 · diesel | `fuel_type` | `FU_DSL` | |
| 하이브리드 | `fuel_type` | `FU_HEV_G` · `FU_HEV_D` | 가솔린·디젤 구분이 없을 때 복수 |
| 4WD · AWD | `drivetrain` | `DR_AWD` · `DR_PT` | 상시·파트타임 구분이 없을 때 복수 |
| 자동 · automatic | (필터) | `exclude_codes.transmission = [TR_MT]` | TR_AT·CVT·DCT 를 고를 수 없으므로 "수동 제외"로 |
| 흰색 | `color4` | `CG_WHITE` | |
| 신형 · 현행 | `lifecycle` | `LC_CUR` | |
| 11인승 승합 | `vehicle_kind` | `VK_VAN` | |
| 캠핑카 | `body_config` | `BC_CAMPER` | |
| 렌터카 이력 제외 | (필터) | `exclude_codes.usage4 = [UH_RENT]` | C 칸 아님 |

### C.3 후보 생성 규칙 (규격)

| 항목 | 규격 |
| --- | --- |
| 점수 | Σ w_b²·cos_b ÷ Σ w_b² — 두 차 모두 있는 블록만. 모든 층의 가중합이고 6.0 에서도 바뀌지 않음 |
| 관문식 | 쓰지 않음. 후보를 VIN → C → O → N 순으로 자르는 단계식은 9/29 측정 6.5~6.7%(4.1) · 6.0~6.1%(5.0·5.1) 대 가중합 5.1~5.3% |
| 후보 생성 (6.0) | ① 그래프 사다리 — V 좌표에 대응하는 C 노드부터: 같은 I 노드 아래 lot(실제 가격이 있는 차) → kmin(5) 미만이면 같은 D → 같은 W → ② 전체 HNSW(lot 400, 질의 = T·N·S 칸 × w²) 상위 B 후보를 합침 → 후보 전부를 576 가중합으로 정확 채점 → k = 10. ②를 항상 합치므로 결과는 전체 kNN 과 같고(게이트), ①은 설명·그래프 통계·HNSW 범위 축소(필터)에 씀 |
| 후보 사다리 | 1 `node_i` (같은 VIS 까지 같은 VIN 패턴 — 연식·공장까지 같은 차) → 2 `node_d` (같은 VDS — 같은 모델·플랫폼) → 3 `node_w` (같은 WMI — 같은 제작사) → 4 전체(HNSW lot 400 + 그래프 블록 내적 — VIN 없는 차는 여기서만). 각 단계에서 lot 수 ≥ kmin 이면 그 단계 집합 ∪ 전체 상위 B 를 후보로 |
| 대체 규칙 | VIN 없음·가림(W·D·I 결측 사슬)인 차는 사다리 1~3 을 건너뛰고 전체에서 후보 — T·N·S 가 정체성을 대신함. 질의에 VIN 이 있고 후보에 없으면 V 블록은 "두 차 모두 있는 블록" 규칙으로 점수에서 빠짐 |
| 운영 후보 수 | pgvector 내적(질의 벡터 = 블록마다 w_b²)으로 후보 200대, 또는 계층 후보 생성 상위 B ≥ 20 노드 아래 차 → 재정렬 |
| 설명 | 결과마다 경로(W → D → I → C → O 노드)와 비교 사례마다 "같은 I / 같은 D / 같은 W / 전체" 표시 — 표시용이며 점수 계산에 쓰지 않음 |
| 텍스트 입력 (Graph RAG, 6.0 사전 규격) | 1 청크 벡터 ↔ `node_stat.t_centroid`(I → D → W 순, 256) 코사인 상위 노드 — "이 문장이 가리키는 VIN 패턴 묶음" → 2 그 노드 아래 C 노드(V 좌표에 대응하는 C 우선) → O → lot 수집(사다리와 같은 kmin 규칙) → 3 lot 을 576 가중합(프로필 `search` 또는 `buyer_text`)으로 채점 → 상위 k + 경로 → 4 청크가 여럿이면 청크별 결과를 RRF 로 합침 |

**측정 근거 — 노드 빔 B (5.1 사전, full 576 = 5.20%)**

| 빔 B (노드 수) | 오차 중앙값 | 평균 후보 lot | full 대비 (95% 구간) |
| --- | --- | --- | --- |
| 5 | 6.44% | 6.0 | +1.24%p (+0.46 ~ +1.92) |
| 10 | 5.82% | 12.1 | +0.62%p (+0.07 ~ +1.12) — 유의하게 나쁨 |
| 20 | 5.23% | 24.0 | +0.02%p (−0.37 ~ +0.46) |
| 50 | 5.37% | 58.5 | +0.17%p (−0.09 ~ +0.47) |

**측정 근거 — 6.0 동일성 게이트 (2026-10-04, 실제 가격 880대, k = 10, kmin = 5, `value`)**

| 후보 | 오차 중앙값 | full 대비 | 평균 후보 | 단계 비율 W · D · I · 전체 |
| --- | --- | --- | --- | --- |
| 사다리 I → D → W → 전체 ∪ 전체 상위 20 (운영) | 5.20% | +0.00%p | 175.7 | 0.567 · 0.252 · 0.132 · 0.049 |
| 사다리 단계 집합만 (참고) | 5.69% | +0.48%p | 166.6 | 같음 |

### C.4 문자열(T + C) 질의에 적용할 때 (이 PRD 의 해석 — Q4 결정: 부분 C 채점은 P2 구현)

- **V 좌표가 없습니다.** 문자열 질의에는 VIN 이 없어 사다리 1~3 의 출발점이 없습니다. Graph RAG 1단계(t_centroid 로 I → D → W 노드를 찾음)가 V 좌표를 대신합니다.
- **C 코드가 쓰이는 곳.** 2단계에서 찾은 노드 아래 C 노드를 고를 때, 질의 C 코드(C.2)와 코드가 맞는 C 노드를 먼저 고릅니다. 그 뒤 O → lot 수집은 kmin 5 규칙 그대로입니다.
- **C 는 HNSW 후보 생성에 들어가지 않습니다.** HNSW 질의는 T·N·S 칸 × w² 인데 문자열 질의에는 N·S 가 없으므로 사실상 T × w_T² 입니다. C 는 ⓐ Graph RAG 의 C 노드 선택과 ⓑ 최종 576 채점에서만 작동합니다. 그래서 C 가 있는 질의는 후보 수를 넉넉히(규격 운영 예 200) 둡니다(FR-4.4).
- **부분 C 채점이 필요합니다.** "두 차 모두 있는 블록" 규칙은 블록 단위입니다. 질의가 `body_type`·`fuel_type` 두 필드만 주고 lot 이 10개 필드를 모두 가지면, 두 필드가 완전히 맞아도 cos_C = 2 ÷ (√2 × √7.97) ≈ **0.50** 입니다(사용 필드의 Σw² = 7.97). `color4`·`usage4` 가 비어 있는 lot 은 같은 조건에서 ≈ 0.55 로 오히려 높아집니다. 그래서 질의가 준 필드의 칸만으로 lot 의 C 를 잘라 코사인을 계산하면(완전히 맞으면 1.0) C 몫이 의도대로 반영되고 결측에 따른 치우침이 사라집니다(FR-4.8).
- **게이트는 다시 재야 합니다.** §15.6 동일성 게이트는 VIN 이 있는 lot 끼리 `value` 프로필로 잰 값입니다. 문자열 질의(`buyer_text`·`search`)에는 그대로 옮길 수 없으므로 AC-5 는 문자열 질의 평가 세트로 새로 측정합니다.

---
내부 매입 검토용 — 외부 공유 금지.
