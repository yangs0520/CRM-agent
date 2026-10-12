# AUTO AUCTION ANALYSIS X5 출품 조회 — VPC 내부 HTTP `POST /x5/lots`

| 항목 | 내용 |
| --- | --- |
| 문서 | AAA_X5_HTTP 1.0 (2026-10-11, AAA 구현 전) — CRM 이 AUTO AUCTION ANALYSIS(이하 AAA)에서 출품(lot)의 벡터 · 노드 경로 · 가격 · 목록 칸을 읽는 X5 의 전송 사양. CRM 쪽 클라이언트(키트 0.5.0)와 짝 |
| 대상 | AAA 인코더 담당(파이썬, 수집기 VM `g9-collector`) |
| 근거 | 사용자 결정 "권장 순서 수용>1.2.3 순차 진행 요청" 의 3번(PRD §3 D18), PRD §3 R6(X5 = 읽기 전용 조회 — v1.2 의 PostGraphile 안을 이 HTTP 로 바꿈) · D15(VIS = VIN 10~17 허용) |
| CRM 구현 | `packages/agent/src/x5/client.ts`(`HttpLotSource` · `metadataIdTokenProvider` · `crm x5-check`) · `cloud/mq-backend.ts`(MQ 검색에서 X5 사용) · `cloud/bootstrap.sh`(`AAA_VM` 옵션) — 시험 `packages/agent/test/x5.test.ts` |
| 계약 | `packages/contracts/src/messages.ts` `LotLookupRequest` · `LotLookupItem` · `LotLookupResponse` (JSON 스키마 `packages/contracts/schemas/LotLookup*.schema.json`) |
| 등급 | 내부 매입 검토용 — 외부 공유 금지 |
| 표기 | `AAA:` = auto_auction_analysis 저장소. 아래 값은 모두 만든 값 |

---

## 1. 한눈에

```
[CRM VM g9-crm · 태그 g9-crm · 서비스 계정 g9-crm-vm]                     [AAA VM g9-collector · 태그 g9-aaa]
  ① 메타데이터 서버: …/service-accounts/default/identity?audience=g9-aaa-x5&format=full → Google 서명 ID 토큰(1시간)
  ② POST http://g9-collector.asia-northeast3-a.c.<프로젝트>.internal:8095/x5/lots ──────▶ X5 서비스(내부 IP:8095)
     Authorization: Bearer <ID 토큰> · 본문 LotLookupRequest                            ③ 토큰 검증(서명 · aud · exp · email)
  ◀──────────────────────────────────────────────── 200 LotLookupResponse ────────── ④ norm.lot6 · node6 · lot_norm 읽기만
방화벽 g9-allow-x5: tcp:8095 ← 태그 g9-crm → 태그 g9-aaa (우선순위 800) · VPC 밖에서는 닿지 않음
```

- **공유 비밀이 없습니다.** CRM VM 의 서비스 계정이 메타데이터 서버에서 받는 Google 서명 ID 토큰이 곧 신원이고, AAA 는 Google 공개 키로 서명을 확인한 뒤 `email` 이 CRM VM 서비스 계정인지 봅니다.
- CRM 이 X5 를 쓰는 곳: MQ 검색(X2 → X3) 결과의 lot 벡터(고객 선호 재정렬) · 경매일(문의·검색 화면), 그리고 앞으로 벡터북 · 비슷한 출품 · 승인 카드(`LotSource` 인터페이스 뒤 — 지금 운영에서 도는 것은 MQ 시험 실행뿐). X5 가 실패해도 검색은 X5 없이 계속합니다.

## 2. 엔드포인트

| 항목 | 값 |
| --- | --- |
| 주소 | `POST /x5/lots` — AAA VM **내부 IP** 의 8095(설정 `X5_PORT`)에서만 듣기(`0.0.0.0` 아님: 메타데이터 `instance/network-interfaces/0/ip`). HTTP/1.1, 평문(VPC 안 · 아래 §5) |
| 요청 | `content-type: application/json`, 본문 `LotLookupRequest {release_id, lot_keys[1..500], include{vector, nodes, price}}`, 64 KiB 이하 |
| 응답 200 | `content-type: application/json` · `cache-control: no-store`, 본문 `LotLookupResponse {release_id, items[], missing[]}` — `items` 는 요청한 키 중 있는 것만(순서 무관), `missing` 은 나머지 |
| 다른 응답 | 400 본문 · 스키마 오류(키 501개 이상 포함) · 401 토큰 없음 · 서명 · `aud` · `exp` 실패 · 403 서명은 맞지만 허용 계정 아님 · 404 경로가 다르거나 모르는 release · 405 POST 아님 · 413 본문 64 KiB 초과 · 429 속도 제한(`Retry-After: 1`) · 503 DB · 원장 준비 안 됨. 오류 본문은 `{"error": "<코드>"}` 한 줄(CRM 은 읽지 않음) |
| 시간 | 서버 처리 4초 안(CRM 제한 5초, `CRM_X5_TIMEOUT_SECONDS`) |

CRM 의 재시도: 5xx · 연결 실패는 한 번, 401 은 새 토큰으로 한 번. 403 · 다른 4xx · 시간 초과는 다시 하지 않습니다.

## 3. 인증 — Google 서명 ID 토큰

CRM 쪽(구현됨): `GET http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity?audience=g9-aaa-x5&format=full` (헤더 `Metadata-Flavor: Google`) → JWT 를 `exp` 5분 전까지 메모리에 두고 `Authorization: Bearer <JWT>` 로 보냄. 토큰은 로그 · 오류 · 파일에 남기지 않습니다.

AAA 쪽(만들 것) — 요청마다:

| 확인 | 기준 |
| --- | --- |
| 서명 | Google 공개 키(`https://www.googleapis.com/oauth2/v1/certs`)로 RS256 서명 확인. `google-auth` 의 `google.oauth2.id_token.verify_oauth2_token(token, Request(), audience="g9-aaa-x5")` 가 서명 · `aud` · `exp` · `iat` · `iss`(`accounts.google.com` / `https://accounts.google.com`)를 함께 봄 |
| `aud` | `g9-aaa-x5` 와 같음 |
| `exp` | 지나지 않음(허용 오차 30초 이내) |
| `email` | 허용 목록과 같음 — 기본 `g9-crm-vm@<프로젝트>.iam.gserviceaccount.com` (설정 `AAA_X5_ALLOWED`, 쉼표로 여럿). 틀리면 403 |
| `email_verified` | `true` (`format=full` 이라 토큰에 들어 있음). 아니면 403 |

- 공유 비밀 · API 키 · mTLS 인증서가 없습니다. CRM VM 의 서비스 계정 키 파일도 없습니다(메타데이터 서버가 VM 안에서만 발급).
- 공개 키는 `google-auth` 가 응답 헤더대로 캐시합니다. 검증을 통과한 토큰은 SHA-256 → `exp` 로 최대 100개까지 메모리에 두어 같은 토큰을 매번 다시 검증하지 않아도 됩니다(토큰 원문은 저장하지 않음).
- 패키지: `google-auth>=2.29` · `requests>=2.31` 을 `encoder/requirements.txt` 에. AAA VM 은 이미 바깥으로 나갈 수 있으므로 공개 키를 받아 옴.
- 로그: 요청마다 `email` · 상태 코드 · 키 수 · 찾은 수 · 처리 ms 한 줄. **토큰 · 본문 · 결과는 남기지 않음.**

## 4. 응답 내용 — 무엇을 돌려주고 무엇을 돌려주지 않는가

`LotLookupItem`(계약 그대로):

| 칸 | 만드는 법 (`AAA:` 원장) |
| --- | --- |
| `lot_key` · `release_id` | 요청 그대로(요청한 release 의 lot 만) |
| `vector` | `{dim: 576, encoding: "f32le-base64", data}` = `norm.node6(o_id).vec`(176) ⊕ `norm.lot6.vec`(400) — `AAA:encoder/g9_encoder/search.py:76` 의 결합과 같음. DB 는 `halfvec` 이므로 float32 로 넓혀(값 그대로) 리틀 엔디언 바이트를 base64. 없으면 `null` |
| `blocks_present` | `lot6.mask576` 에서 값이 있는 블록(V · C · O · T · N · S) |
| `path` | `{w, d, i, c, o}` = `lot6.w_id … o_id` (`include.nodes` 가 false 면 null) |
| `price` | `LotPrice`(내부 전용, §8.7) — `lot_norm` 의 낙찰가 · 희망가 · 시작가 · 예측가 · 결과(`include.price` 가 false 면 null) |
| `listing` | 연식 · 제조사 · 차종 · 세대 · 등급 · 연료 · 주행 · 경매장 · 출품번호 · 경매일 (승인자 확인용 내부 칸). 1.2: `starts_at` · `ends_at` — 회차의 경매 개시 · 종료(공지 또는 인식, 모르면 null), `price` 에 `listing_state` · `state_at` · `round_state` · `round_ends_at` · 예측 낙찰가(`AAA_SEARCH_CONTRACT.md` §8) |

**넣지 않는 것:** 차량번호, 전체 VIN(17자리) · VIN 1~9 · `vin11` · `vin10`, `ext_lot_id`(글로비스 gn 토큰), KOLON `carRegFileUrl` · `carRegFileId` · 사용자 id · `carNo`, 사진 주소, 판매자 · 고객 정보, 이상값 원문, 성능점검 원문. VIS(VIN 10~17, PRD §3 D15)는 허용되지만 `LotLookupItem` 에 아직 칸이 없습니다 — 필요해지면 `vis`(대문자 8자 또는 null) 칸을 계약에 더하고 같은 규칙으로 채움(PRD Q61).

## 5. 네트워크 · 설치

| 쪽 | 내용 |
| --- | --- |
| CRM 설치(구현됨) | Cloud Shell 에서 `AAA_VM=g9-collector bash g9-crm-kit/cloud/bootstrap.sh` (`X5_PORT` 기본 8095, `AAA_ZONE` 기본 asia-northeast3-a). ① 바꾸기 전에 AAA VM 이 있는지 확인(없으면 아무것도 바꾸지 않고 끝) ② 방화벽 `g9-allow-x5`(우선순위 800, 들어옴, `tcp:8095` ← 출발 태그 `g9-crm` → 대상 태그 `g9-aaa`) 없을 때만 만듦 ③ **AAA VM 에 바꾸는 것은 네트워크 태그 `g9-aaa` 하나**(재시작 없음, 이미 있으면 그대로 — 화면에 되돌리는 명령 표시) ④ CRM VM 메타데이터 `g9-crm-x5-url` → `/etc/g9-crm/crm.env` `CRM_X5_URL=http://g9-collector.asia-northeast3-a.c.<프로젝트>.internal:8095` |
| 다시 실행 | `AAA_VM` 을 빼고 실행하면 `CRM_X5_URL` 이 비어 X5 가 꺼짐(태그 · 방화벽 규칙은 남음). `AAA_NORM_BUCKET` 처럼 매번 붙임 |
| AAA 서비스(만들 것) | `g9-aaa-x5.service`(User=g9, `EnvironmentFile=/etc/default/g9`, `ExecStart=/srv/g9/encoder/venv/bin/python -m g9_encoder serve-x5`, `Restart=always`, `ProtectSystem=strict`). 표준 라이브러리 `http.server.ThreadingHTTPServer` 로 충분(동시 4개 제한, 연결마다 읽기 시간 10초) |
| DB 계정 | 읽기 전용 새 계정 `g9_x5`(제안): `norm.lot6` · `norm.node6` · `norm.lot_norm` · `norm.codebook_version` SELECT 만. 인코더 계정 `g9_enc`(norm 쓰기)를 쓰지 않음 |
| 평문 HTTP 인 이유 | 같은 VPC 안 · 같은 서울 서브넷의 VM 사이이고 Google 은 VM 간 트래픽을 물리 경계를 넘을 때 암호화함. 토큰은 1시간짜리 · 대상 `g9-aaa-x5` 전용이라 다른 서비스에 쓸 수 없음. 그래도 `default-allow-internal`(10.128.0.0/9 모든 포트)이 있으면 VPC 안 다른 VM 도 8095 에 닿으므로 **토큰 검증이 실제 문**입니다. TLS 가 필요해지면 MQ CA 처럼 자체 CA 로 `https://` (CRM 은 이미 https 를 받음, PRD Q60) |

## 6. 크기 · 속도 제한

| 항목 | 값 |
| --- | --- |
| 요청 | 키 1~500개, 본문 64 KiB 이하(넘으면 400 · 413) |
| 응답 | lot 하나 약 3.5 KB(벡터 base64 3,072 B + 나머지) → 500개 약 1.8 MB. CRM 은 32 MiB 를 넘는 답을 받지 않음 |
| 속도 | 호출 계정(`email`)마다 초당 20건 · 순간 40건(토큰 버킷), 넘으면 429 `Retry-After: 1`. 동시 처리 4개 |
| CRM 묶음 | 키가 500개를 넘으면 CRM 이 500개씩 나눠 차례로 보냄 |

## 7. 모르는 release · 없는 키

- 요청 `release_id` 를 AAA 가 모르면(실은 적이 없거나 은퇴) 404 `{"error": "unknown_release"}`.
- 아는 release 인데 키가 없으면 200 으로 `missing` 에 둠(오류 아님). CRM 은 없는 키를 그냥 빼고 씁니다.
- `crm x5-check` 를 키 없이 부르면 CRM 은 시험 키 `x5-check|probe` 를 보내므로 200 · `missing: ["x5-check|probe"]` 가 정상입니다.

## 8. 시험 목록 (AAA 수용)

1. **왕복**: CRM VM 에서 `sudo g9crm x5-check` → `X5 가 N ms 에 답했습니다 — 찾음 0 · 없음 1 (시험 키 — 없음이 정상)`; 실제 키로 `sudo g9crm x5-check '<lot_key>'` → `찾음 1` · `벡터 576` · `경로 있음`.
2. **벡터**: 같은 lot 의 X5 벡터를 풀어(`decodeF32(data, 576)`) `search.py` 가 채점에 쓰는 576 과 비트 단위로 같음.
3. **인증**: 헤더 없음 · 다른 `aud` · 만료 토큰 · 서명 바꾼 토큰 → 401; 다른 서비스 계정(예 수집기 VM 의 기본 Compute 계정) 토큰 → 403.
4. **제한**: 키 501개 → 400; 65 KiB 본문 → 413; 초당 50건 → 429 와 `Retry-After`.
5. **개인정보**: 응답 전체에서 차량번호 형식(`\d{2,3}[가-힣]\d{4}`) · 17자리 VIN · `ext_lot_id` · `gn=` 가 0건.
6. **네트워크**: CRM VM 에서는 닿고, 태그 없는 다른 VM(또는 Cloud Shell)에서는 방화벽으로 막히거나(기본 규칙이 없는 경우) 토큰 없음 401.
7. **장애**: DB 가 멈추면 503 → CRM 은 한 번 다시 시도한 뒤 X5 없이 검색(화면 메모 "X5 실패 … — 없이 진행").
8. **성능**: 키 50개 p95 300 ms 이하(제안).

## 9. CRM 쪽 동작 요약 (참고)

- `CRM_X5_URL` 이 없으면 X5 는 꺼짐(지금까지와 같음 — X3 값만으로 순위).
- `CRM_X5_URL` 은 `https://…` 또는 VPC 안 `http://`(`*.internal` · 사설 IP)만 받음. 경로 · 계정 · 쿼리를 적으면 설정 오류.
- 답 검증: `LotLookupResponse` 스키마 · 요청과 같은 `release_id` · 요청한 키만 · 벡터 576 차원. 어긋나면 그 조회는 실패(검색은 X5 없이 계속).
- `sudo g9crm status` 의 `[X5 출품 조회]` 줄에 주소 · 마지막 성공 · 최근 오류.

내부 매입 검토용 — 외부 공유 금지
