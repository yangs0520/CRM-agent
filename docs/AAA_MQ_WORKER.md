# AUTO AUCTION ANALYSIS 탐색 worker — RabbitMQ 로 받는 X2 · 돌려주는 X3

| 항목 | 내용 |
| --- | --- |
| 문서 | AAA_MQ_WORKER 1.0 (2026-10-11, AAA 구현 전) — AUTO AUCTION ANALYSIS(이하 AAA) 쪽 탐색 worker 사양. CRM 쪽 클라이언트(키트 0.5.0)와 짝 |
| 대상 | AAA 인코더 담당(파이썬 `encoder/g9_encoder`, 수집기 VM `g9-collector`) |
| 근거 | 사용자 결정 "권장 순서 수용>1.2.3 순차 진행 요청"(PRD §3 D18), PRD §3 R3(전송 · 토폴로지 · 전달 규칙) · D16(MQ VM · 계정 · 권한) · `docs/AAA_SEARCH_CONTRACT.md` §5 항목 1~6(X2 소비자 · 반환) |
| CRM 구현 | `packages/agent/src/mq/client.ts`(`AmqpSearchClient`) · `mq/release.ts`(제어 메시지) · `mq/check.ts`(`crm mq-check`) · `cloud/mq-backend.ts`(차단기 · norm/ 대신) — 실제 브로커 시험 `packages/agent/test/mq-live.test.ts` |
| 계약 | `packages/contracts/src/messages.ts` — `SearchRequest`(X2) · `SearchResponse`(X3, 봉투 `schema_version "2"`) · `SearchError` · `MqEnvelope` · `ReleaseManifest` · `SpaceReadyEvent` · `ReleaseActivatedEvent`. JSON 스키마는 `packages/contracts/schemas/*.schema.json` |
| 등급 | 내부 매입 검토용 — 외부 공유 금지 |
| 표기 | `AAA:` = auto_auction_analysis 저장소, `CRM:` = CRM-agent 저장소. 아래 값은 모두 만든 값(실제 출품 · 비밀번호 아님) |

---

## 1. 한눈에

```
[CRM VM g9-crm]                    [MQ VM g9-mq — RabbitMQ · TLS 5671 · vhost /vector]                 [AAA VM g9-collector]

crm ── publish (mandatory, confirm) ─▶ exchange aaa.search (direct)
        routing key search.text.<R>          ├─▶ queue aaa.search.<R>.interactive ──▶ 탐색 worker (aaa 계정, 이 문서)
        routing key search.text.<R>.batch    └─▶ queue aaa.search.<R>.batch ────────▶ 탐색 worker
crm ◀── consume (수동 ack) ── queue crm.search.reply ◀── 기본 교환기("") routing key = reply_to ── 탐색 worker
crm ◀── 구독 ── exchange vector.control (topic) ◀── release.activated · space.ready · manifest.published ── AAA
              죽은 편지: dlx.vector ─▶ aaa.search.dlq (AAA 가 버린 요청) · crm.search.reply.dlq (CRM 이 버린 답)
```

- AAA 가 만들 것은 **탐색 worker 하나**(systemd `g9-aaa-search`, 파이썬, `pika`)입니다. 활성 release `<R>` 의 큐 두 개를 선언 · 소비하고, X2 를 계약 §5 항목 1 의 `search_request(req)` 로 탐색해 X3 을 `reply_to` 로 돌려줍니다.
- CRM 은 X2 를 보낸 뒤 **20초**(설정 `CRM_MQ_TIMEOUT_SECONDS`)까지 기다립니다. 답이 없거나 큐가 없으면(라우팅 불가) 그 검색은 AAA `norm/` 일자 파일 시험 대역으로 대신하고, 60초(실패가 이어지면 10분까지 두 배씩) 동안 MQ 를 쉽니다(차단기). 지금은 문의·검색 화면의 시험 실행만 이 길을 씁니다 — 저장 · 발송 없음.

## 2. 접속

| 항목 | 값 |
| --- | --- |
| 주소 | `amqps://aaa:<비밀번호>@g9-mq.asia-northeast3-a.c.<프로젝트>.internal:5671/%2Fvector` — 평문 5672 는 없음. TLS 1.2 · 1.3 |
| 서버 확인 | MQ VM 자체 CA(`g9mq cred export` 의 `ca_pem`)만 믿고, 서버 이름 = 위 호스트 이름(인증서 SAN: `g9-mq` · `g9-mq.<영역>.c.<프로젝트>.internal` · 내부 IP). 시스템 CA 로는 연결되지 않음 |
| 계정 | `aaa` — 권한(configure / write / read): `^(aaa\..*\|dlx\.vector\|vector\.control)$` / `^(aaa\..*\|dlx\.vector\|vector\.control\|amq\.default)$` / `^(aaa\..*\|dlx\.vector)$`. `/crm` vhost 는 접근 불가(고객 원문 경계). `crm.*` 큐는 읽지도 만들지도 못함 |
| 하트비트 | 30초. `blocked_connection_timeout` 60초. 연결 이름 `aaa-search@<호스트>` |
| 재연결 | 연결이 끊기면 1 · 2 · 5 · 10 · 30초 간격으로 다시(그 뒤 30초마다). 다시 붙으면 큐를 다시 선언(같은 인자라 그대로 통과) |

### 2.1 접속 정보 옮기기 (한 번, 비밀번호를 바꿀 때마다)

MQ VM 의 `sudo g9mq cred export aaa` 표준 출력(JSON: 계정 · 비밀번호 · vhost · 주소 · 포트 · CA)을 AAA VM 의 **새 명령** `sudo g9 cred import-mq` 표준 입력으로 바로 넘깁니다. Cloud Shell 화면 · 파일에 값이 남지 않습니다. Cloud Shell 에서 한 줄:

```bash
gcloud compute ssh g9-mq --zone asia-northeast3-a --tunnel-through-iap --quiet --command 'sudo g9mq cred export aaa' 2>/dev/null | gcloud compute ssh g9-collector --zone asia-northeast3-a --quiet --command 'sudo g9 cred import-mq'
```

AAA 쪽 `g9 cred import-mq`(제안 — `CRM:cloud/g9crm` 의 `cred import-mq` 와 같은 검사):

| 단계 | 내용 |
| --- | --- |
| 입력 | 표준 입력 64 KiB 까지, `jq -e` 로 `user`(문자열 · `aaa`) · `password`(`^[A-Za-z0-9_-]{20,128}$`) · `host`(`^[a-z0-9.-]{1,253}$`) · `port`(숫자) · `ca_pem`(문자열, `openssl x509 -noout` 통과) 확인. 틀리면 저장하지 않고 끝(값은 출력하지 않음) |
| 저장 | CA → `/etc/g9/mq-ca.pem`(root, 0644) · 비밀 → `/srv/g9/.creds/mq.env`(root:root 0600, 임시 파일 → `mv`): `AAA_AMQP_URL=amqps://aaa:<pw>@<host>:<port>/%2Fvector` · `AAA_AMQP_CA=/etc/g9/mq-ca.pem` |
| 이어서 | `systemctl is-enabled --quiet g9-aaa-search && systemctl restart g9-aaa-search`. 출력은 `MQ 접속 정보를 저장했습니다: amqps://<host>:<port> (/vector, 계정 aaa — 비밀번호는 표시하지 않음)` 한 줄 |
| `g9 status` | `[MQ 탐색 worker]` 줄 — 서비스 상태 · 활성 release · 마지막 요청 시각 · 처리 건수 · 오류 건수(값 · 본문 없음) |
| 비밀번호 교체 | MQ VM 에서 `sudo g9mq cred rotate aaa` → 위 한 줄을 다시 실행 |

systemd 는 `EnvironmentFile=` 을 root 로 읽은 뒤 `User=g9` 로 내려가므로 `mq.env` 는 root 전용으로 둡니다.

## 3. 큐 선언 (AAA 가 함 — CRM 은 하지 않음)

worker 는 시작할 때와 다시 연결할 때마다, **활성 release `<R>`** 마다(병행 운영 R2 M7 동안에는 둘 다):

| 큐 | 인자 | 바인딩 (exchange `aaa.search`, direct) |
| --- | --- | --- |
| `aaa.search.<R>.interactive` | `durable: true` · `x-dead-letter-exchange: dlx.vector` · `x-dead-letter-routing-key: aaa.search.dlq` | `search.text.<R>` |
| `aaa.search.<R>.batch` | 같음 | `search.text.<R>.batch` |

- **라우팅 키를 나누는 이유.** PRD §3 R3 그림은 키 하나(`search.text.<R>`)가 두 큐로 가는 것처럼 그렸지만, direct 교환기에서 두 큐를 같은 키로 묶으면 **모든 요청이 두 큐에 하나씩 복사**되어 두 번 탐색됩니다. 그래서 대화형은 매니페스트의 `routing.routing_key` 그대로(`search.text.<R>`), batch 는 `.batch` 를 붙입니다(`CRM:packages/agent/src/mq/client.ts` `routingKey`).
- release id 는 라우팅 키 · 큐 이름에 들어가므로 `^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$` (예 `vr-6.0.0-e1`).
- 큐가 없으면 CRM 의 발행이 즉시 돌아옵니다(`mandatory` → basic.return) — CRM 은 이를 "AAA worker 없음"으로 보고하고 기다리지 않습니다. 큐는 있는데 소비자가 없으면 CRM 은 20초 뒤 시간 초과.
- 메시지 TTL 은 CRM 이 메시지마다 `expiration`(= CRM 제한 시간, 밀리초 문자열)으로 겁니다. 큐에서 기한이 지난 요청은 `aaa.search.dlq` 로 갑니다(죽은 편지 이유 `expired`). DLQ 보관 기간 · 길이 상한은 아직 없음(PRD Q49) — 정책은 MQ VM 에서 `rabbitmqctl set_policy` 로 붙이는 안.
- 은퇴한 release 의 큐는 비었을 때 지웁니다(`queue_delete(if_empty=True)`).
- 우선순위 큐(`x-max-priority`)는 쓰지 않습니다 — 대화형 · batch 는 큐로 나눕니다(R3 규칙 7).

## 4. 소비 규칙

| 규칙 | 내용 |
| --- | --- |
| 채널 · prefetch | 대화형 큐: 채널 하나, `basic_qos(prefetch_count=8)`(R3 규칙 3). batch 큐: 다른 채널, `prefetch_count=1` — 대화형이 먼저 |
| 수동 ack | **답을 발행하고 그 발행이 확인된 뒤** `basic_ack`(답 채널은 `confirm_delivery()`). worker 가 죽으면 브로커가 요청을 다시 보내고(`redelivered`), CRM 은 같은 `request_id` 의 두 번째 답을 "늦은 답"으로 ack 하고 버림 |
| 멱등 | `request_id` 별 답을 24시간 보관해 다시 온 요청에는 저장한 답을 그대로(재계산 없음, R3 규칙 1) |
| 마감 | 봉투 헤더 `expires_at`(CRM 이 넣음 = 보낸 시각 + 제한 시간)이 지났으면 탐색하지 않고 `EXPIRED`(408)로 답하고 ack |
| 확인 | `content_type == application/json`, 헤더 `schema_version == "2"`, `payload_sha256` = 본문 바이트의 SHA-256(16진수), 본문이 `SearchRequest`(JSON 스키마 `SearchRequest.schema.json`), `release_id` = 받은 큐의 `<R>` |
| 답 경로 | 기본 교환기(`""`)로 routing key = 요청의 `reply_to`(`crm.search.reply`) — `aaa` 의 write 권한 `amq.default` |
| 답 속성 | `correlation_id` = 요청의 `correlation_id`(= `request_id`) · `message_id` = 새 UUID · `content_type` `application/json` · `delivery_mode` 2(지속) · `type` `search.text.response.v1`(성공) / `search.text.error.v1`(오류) · `app_id` `aaa-search` · 헤더 `schema_version: "2"` · `release_id` · `embedder_fingerprint`(그 release 의 lot 벡터를 만든 임베더) · `payload_sha256` |
| 답 본문 | 성공 = `SearchResponse`(계약 §3: `details` 9칸 · `group` · `checks` · `price` · `vis` · `lot_key`, `diagnostics.process` 는 요청 `return.process_trace` 일 때). 오류 = `SearchError {request_id, status, code, detail?}` |
| 크기 | 답 256 KiB 이하(R3). 넘으면 `results` 를 `params.k` 까지 줄임 |
| 로그 | `request_id` · release · 차선 · 처리 ms · 결과 수 · 오류 코드만. **본문(T 값 · 필터) · 결과 lot 은 로그에 남기지 않음** |

### 4.1 오류 답과 독(poison) 메시지

| 경우 | 처리 | CRM 이 보는 것 |
| --- | --- | --- |
| 본문이 JSON 이 아니거나 `correlation_id` · `reply_to` 가 없음 | `basic_nack(requeue=False)` → `dlx.vector` → `aaa.search.dlq` | 20초 시간 초과 → norm/ 대신 |
| JSON 이지만 계약 위반(스키마 · `schema_version` · `payload_sha256` · 큐와 다른 release) | `INVALID_REQUEST` 400 오류 답 + ack | 곧바로 오류 → 그 검색만 norm/ 대신 |
| T 블록을 풀 수 없음(dim ≠ 256 · base64 · NaN) | `INVALID_T_BLOCK` 422 + ack | 같음 |
| 마감 지남 | `EXPIRED` 408 + ack | 같음 |
| 이 worker 가 그 release 를 싣지 않음 | `NO_ROUTE` 404 + ack | 같음 |
| 일시 장애(DB · 모델 · 메모리) | `UNAVAILABLE` 503 + ack | CRM 이 MQ 를 쉼(차단기) — 응답 없음과 같게 다룸 |
| 같은 요청이 처리 중 worker 를 두 번 죽임(`redelivered` 인데 다시 예외) | `basic_nack(requeue=False)` → `aaa.search.dlq` | 시간 초과 |
| 필터 뒤 0대 | 오류가 아니라 `results: []` 인 정상 X3(CRM 이 FR-6.4 "결과 없음"으로 처리). `EMPTY_AFTER_FILTER` 는 쓰지 않음 |

`INVALID_REQUEST` 는 이번에 계약 `ErrorCode` 에 더했습니다(PRD §3 D18). 지연 재시도 큐(1 · 5 · 30초, R3 규칙 5)는 다음 단계(PRD Q49) — 대화형은 CRM 이 대신 경로를 가지므로 지금은 바로 답합니다.

## 5. 기존 탐색과의 대응 (계약 §5 항목 1)

지금 탐색은 명령줄뿐입니다: `AAA:encoder/g9_encoder/search.py:91-101` `cmd_search` → `search(text, …)`(`search.py:40-89`)가 **문자열을 받아 스스로 임베딩**합니다. MQ worker 는 그 옆에 `search_request(req: dict) -> dict` 를 두고 X2 를 받습니다.

| 단계 | 지금 (`search.py`) | X2 소비자 |
| --- | --- | --- |
| 입력 | 문자열 → `chunk_text` → `Embedder.embed('query: ' + 청크)` (`search.py:47-49`) | **임베딩하지 않음**(PRD §3 D1: 임베딩 주체 = CRM). `req.chunks[i].t_block` 을 f32le-base64 로 풀어 256 차원 질의 T. `class` · 무작위 `anything` 은 청크 없음 |
| 활성 코드북 | `norm.codebook_version WHERE active` (`search.py:53`) | 같음 + `req.codebook.version` 과 다르면 `warnings: [{code: CODEBOOK_VERSION_DIFF}]`(거절 아님, R4) |
| 1차 노드 | `node_stat.t_centroid` 코사인 상위 20 (`search.py:55-63`) | 계약 §1.2(W > D > I 하향 빔, A0 하드 필터 먼저). 처음 판은 지금 방식 그대로 + A0 필터만 더해도 됨 |
| lot 모으기 | I → D → W 로 `lot6` (`search.py:64-73`) | 같음, `filters`(범위 · 세대 · 연식 · 적용 가격 · 주행 · 제외 코드 · 인승 · 옵션 · 색상 · 사고 · **출품 창 `listing`**)로 거름 — 모름은 남기고 `checks` 에 `unknown`. `listing`(계약 §8.3)은 순위 **전에** 수집기 DB 상태로: CRM 키트 0.12.9 부터 `states: [upcoming, in_auction, passed]` · `horizon_days: null`(날 제한 없음, 0.12.8 은 30) · `dedupe_vis` 를 보냄(진행 중 출품도 돌려줌 — 0.12.9 부터 CRM 이 예측 낙찰가로 제시, Q168). 7.12.18 worker 는 이 칸을 무시함(`docs/AAA_LISTING_TASK.md`) |
| 채점 | T 코사인만 (`search.py:76-81`) | 처음 판은 T(모드 `model` · `spec` · 선호 `anything`), `class` 는 C 유사도, 무작위는 `anything.seed` 로 섞음. 2차(C → O → 프로필 가중합)는 계약 §5 항목 4 |
| 청크 융합 | RRF k=60 (`search.py:84-86`) | `params.rrf_k` |
| 반환 | `identity` · 시작가 · 낙찰가 · 사고 (`search.py:85`, `89`) | 계약 §3.1 의 칸만 — `details` 9칸 · `group` · `checks` · `price`(내부) · `vis`(VIN 10~17, 대문자 8자 또는 null) · `lot_key`. 경매장 · 출품번호 · 경매일 · 차량번호 · 전체 VIN · `ext_lot_id` 는 넣지 않음 |
| 진단 | `detail`(청크별 노드) | `return.process_trace` 일 때 `diagnostics.process`(계약 §3.3) |

`crm mq-check` 가 보내는 확인 요청은 `origin.channel = "mq-check"`, `mode: anything`(무작위, `seed: "mq-check"`), `params.k = 1`, 청크 없음 — 다른 요청처럼 답하면 됩니다(계약에 시험 표시 칸은 없음).

## 6. vector.control 발행

| routing key | 본문 (계약) | 언제 |
| --- | --- | --- |
| `manifest.published.<R>` | `ReleaseManifest`(서명 포함, §8.6) | release 를 만들 때 |
| `space.ready.<R>` | `SpaceReadyEvent {release_id, space_id, at, lots?}` | 그 release 의 lot 벡터 · 노드가 탐색 가능해졌을 때 |
| `release.activated.<R>` | `ReleaseActivatedEvent {release_id, at, routing_key: "search.text.<R>", previous_release_id?}` | 활성으로 바꿀 때(`g9 encode activate`), **worker 시작 때, 그리고 10분마다** |
| `auction.round.<state>.<source>` (1.2) | `AuctionRoundEvent {source, round_code, round_label?, auction_date, state: scheduled \| open \| closed, starts_at, ends_at, at, basis: observed \| announced \| default}` — 출품 · 가격 · 식별자 없음 | 회차의 경매 개시(`open`) · 경매 종료(`closed`)를 인식할 때, 그리고 그날 회차들을 **10분마다**(`AAA_SEARCH_CONTRACT.md` §8.2 · §8.4) |

- 교환기 `vector.control`(topic, durable). 속성 `content_type: application/json`, 헤더 `schema_version: "2"`. 지속 메시지일 필요 없음.
- CRM 은 연결할 때마다 배타 큐 `crm.control.<무작위>` 를 만들어 `manifest.published.#` · `space.ready.#` · `release.activated.#` · `auction.round.#`(키트 0.6.0) 를 받습니다. 지난 메시지는 받지 못하므로 `release.activated` 를 **10분마다 다시** 보내 주세요 — 그 전까지 CRM 은 기본값(`CRM_RELEASE_ID`, 없으면 `vr-6.0.0-e1`)으로 보냅니다.
- 매니페스트 서명 확인은 CRM 에 아직 없습니다(PRD Q59). CRM 은 매니페스트의 버전 · 지문을 관측 경고(`observeRelease`)에만 씁니다.

## 7. 파이썬 클라이언트 — pika

`encoder/requirements.txt` 에 `pika>=1.3,<2` 를 더합니다(순수 파이썬, 의존성 없음). 뼈대(만든 예, 그대로 쓰지 말고 `g9_encoder/mq_worker.py` 로 정리):

```python
import hashlib, json, os, ssl, time, uuid, pika
from urllib.parse import urlparse, unquote

def params():
    u = urlparse(os.environ["AAA_AMQP_URL"])                 # amqps://aaa:…@g9-mq.<영역>.c.<프로젝트>.internal:5671/%2Fvector
    ctx = ssl.create_default_context(cafile=os.environ["AAA_AMQP_CA"])   # MQ CA 만
    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    return pika.ConnectionParameters(
        host=u.hostname, port=u.port or 5671, virtual_host=unquote(u.path[1:]) or "/",
        credentials=pika.PlainCredentials(unquote(u.username), unquote(u.password)),
        ssl_options=pika.SSLOptions(ctx, server_hostname=u.hostname),
        heartbeat=30, blocked_connection_timeout=60, connection_attempts=1,
        client_properties={"connection_name": f"aaa-search@{os.uname().nodename}"})

def declare(ch, rel):
    args = {"x-dead-letter-exchange": "dlx.vector", "x-dead-letter-routing-key": "aaa.search.dlq"}
    for lane, key in (("interactive", f"search.text.{rel}"), ("batch", f"search.text.{rel}.batch")):
        q = f"aaa.search.{rel}.{lane}"
        ch.queue_declare(q, durable=True, arguments=args)
        ch.queue_bind(q, "aaa.search", routing_key=key)

def reply(ch, props, kind, body, rel, fp):
    data = json.dumps(body, ensure_ascii=False).encode()
    ch.basic_publish("", props.reply_to, data, pika.BasicProperties(
        correlation_id=props.correlation_id, message_id=str(uuid.uuid4()), content_type="application/json",
        delivery_mode=2, type=kind, app_id="aaa-search",
        headers={"schema_version": "2", "release_id": rel, "embedder_fingerprint": fp,
                 "payload_sha256": hashlib.sha256(data).hexdigest()}), mandatory=False)
# 소비: ch.confirm_delivery(); ch.basic_qos(prefetch_count=8); ch.basic_consume(q, on_message)
# on_message: 확인(§4) → search_request(req) → reply(...) → ch.basic_ack(method.delivery_tag)
# 끊기면 1·2·5·10·30초 뒤 params() 로 다시 연결하고 declare() 부터
```

## 8. systemd (제안)

`AAA:encoder/g9-aaa-search.service` — 다른 인코더 단위와 같은 계정 · 환경:

```ini
[Unit]
Description=G9 AAA search worker (X2 -> X3 over RabbitMQ)
After=network-online.target postgresql.service
Wants=network-online.target
[Service]
User=g9
WorkingDirectory=/srv/g9/encoder
EnvironmentFile=/etc/default/g9
EnvironmentFile=-/srv/g9/.creds/mq.env
ExecStart=/srv/g9/encoder/venv/bin/python -m g9_encoder serve-search
Restart=always
RestartSec=5
NoNewPrivileges=yes
ProtectSystem=strict
ReadWritePaths=/srv/g9/encoder_data
[Install]
WantedBy=multi-user.target
```

`mq.env` 가 없으면 worker 는 "MQ 접속 정보 없음"을 한 번 적고 60초마다 다시 확인합니다(수집 · 인코딩에는 영향 없음). `sudo g9 encode search-worker status|restart` 를 `cloud/g9` 에 더하면 운영이 쉬움.

## 9. 시험 목록 (AAA 수용)

CRM 저장소의 `packages/agent/test/mq-live.test.ts` 와 같은 방식 — `cloud/setup_mq_vm.sh` 시험 모드(`MQ_ROOT=<임시> G9_SKIP_APT=1 G9_NO_SYSTEMD=1 ZONE=… PROJECT=… INTERNAL_IP=127.0.0.1`)로 로컬 RabbitMQ 를 띄우고 `g9mq cred export crm|aaa` 로 계정을 받습니다.

1. **왕복**: CRM 계정으로 X2 5건을 동시에 보내면 각자 자기 `correlation_id` 의 X3 이 오고, X3 이 `SearchResponse.schema.json` 을 통과. 또는 CRM VM 에서 `sudo g9crm mq-check` → `AAA worker 가 N ms 에 답했습니다`.
2. **차선**: `search.text.<R>.batch` 는 batch 큐로만, `search.text.<R>` 은 대화형 큐로만(한 요청이 두 번 탐색되지 않음).
3. **멱등**: 같은 `request_id` 를 두 번 보내면 탐색 1번, 같은 답 2번.
4. **마감**: `expires_at` 이 지난 요청 → `EXPIRED`; 큐에서 TTL 이 지난 요청 → `aaa.search.dlq`.
5. **계약 위반**: `schema_version "1"` · `payload_sha256` 불일치 · 스키마 위반 → `INVALID_REQUEST` 400; 깨진 JSON → `aaa.search.dlq`, worker 는 계속 돎.
6. **재연결**: `rabbitmqctl stop_app` / `start_app` 뒤 worker 가 스스로 다시 붙고 큐를 다시 선언, 그다음 요청에 답함.
7. **권한**: `aaa` 로 `crm.search.reply` 소비 · `/crm` vhost 접속 → 거부(403).
8. **제어**: worker 시작 직후 `release.activated.<R>` 1건, 10분 뒤 1건 더 — CRM `sudo g9crm status` 의 release 줄이 `(AAA 알림)` 으로 바뀜.
9. **개인정보**: worker 로그에 본문 · lot · 가격이 없고, X3 결과에 경매장 · 출품번호 · 경매일 · 차량번호 · 전체 VIN · `ext_lot_id` 가 0건(계약 §7 1 · 7).
10. **성능**: 대화형 p95 2초 이하(제안, 측정 뒤 PRD 에 기록).

## 10. CRM 쪽 동작 요약 (참고)

- X2 속성: `persistent` · `mandatory` · publisher confirm · `correlation_id = message_id = request_id` · `reply_to = crm.search.reply` · `expiration = 20000` · `type = search.text.request.v1` · 헤더 `schema_version "2"` · `release_id` · `embedder_fingerprint` · `expires_at` · `payload_sha256`.
- 답: `crm.search.reply` 를 passive 선언으로 확인(만들지 않음) · 수동 ack · prefetch 16. 형식이 틀린 답은 `nack(requeue=false)` → `crm.search.reply.dlq`. 모르는 · 늦은 답은 ack 하고 id 만 로그.
- 연결이 끊기면 기다리던 검색을 곧바로 실패로 돌리고(대신 경로로) 1 · 2 · 5 · 10 · 30초 간격으로 다시 연결.
- T: CRM VM 에 임베더 사이드카가 아직 없어(PRD Q52) 지금 X2 의 T 는 **시험용 해시**이고 `embedder.fingerprint` 도 그 값입니다. AAA 의 T 유사도는 사이드카가 붙기 전까지 참고만 — 범위 · 필터 · 그룹 · 판정 · 9칸은 실제 값으로 확인할 수 있습니다.

내부 매입 검토용 — 외부 공유 금지
