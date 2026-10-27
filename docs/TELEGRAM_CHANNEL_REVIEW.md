# Telegram(웹 버전 · 웹훅) 채널 검토

| 항목 | 내용 |
| --- | --- |
| 문서 | TELEGRAM_CHANNEL_REVIEW 1.2 (2026-10-15) — PRD §3 R12 · D24. 1.1: 사용자 답(Q81~Q86 결정)과 검토 2건 — CRM 앱 응대 · 24시간 제약(10장), 키트 0.9.0 수신. 1.2: 키트 0.9.1 연결 고침(10.5) · 발송기는 0.9.2 |
| 요청(원문 그대로) | "whatapp이 아닌 telegram web 버전과  webhook 진행 검토 요청" |
| 배경 | 2026-10-14 실제 WhatsApp 공존 연결(`sudo g9crm wa connect`)에서 Meta 가 막음 — "파트너 앱에 온보딩에 필요한 고급 WhatsApp Business 관리 및 메시지 권한이 부족합니다. 앱 검수 절차를 통해 이 권한을 요청하세요."(#2655111). 우리 Meta 앱에 `whatsapp_business_management` · `whatsapp_business_messaging` 고급 액세스가 없음 → 앱 검수 · 비즈니스 인증(P2) 또는 파트너(P3) 없이는 공존 불가(cloud/README 10장 7번에 적어 둔 경우) |
| 방법 | 5관점(Bot API · Telegram Business · 시장 · CRM 코드 · 보안) 조사 뒤, 사실마다 독립 확인 — 127건 중 확인 90 · 정정 3 · 확인 불가 7(나머지는 조사자가 처음부터 '미확인'으로 표시). core.telegram.org · telegram.org 는 이 환경에서 직접 열리지 않아 공식 문구는 공식 문서를 그대로 옮긴 라이브러리(@grammyjs/types 5.0.0 · python-telegram-bot · aiogram)와 Bot API 서버 소스로 확인 |
| 기준 | Bot API 10.3(2026-08-24 — 2026-10-14 현재 최신) |

내부 매입 검토용 — 외부 공유 금지.

## 0. 결론

| # | 결론 |
| --- | --- |
| 1 | **Telegram Web 자체에는 API 가 없습니다.** 공식 길은 Bot API 하나입니다(Telegram Web 화면 긁기 · 직원 계정으로 로그인하는 MTProto '사용자 봇'은 계정 탈취 · 영구 차단 위험이라 쓰지 않음). |
| 2 | **"직원은 Telegram Web 에서 응대 + CRM 은 웹훅으로 모든 대화를 받음"은 Telegram Business '챗봇 연결'로 됩니다** — WhatsApp 공존에 해당하는 길입니다. 회사 Telegram 계정에 CRM 봇을 연결하면 그 계정의 1:1 대화에서 **받은 메시지와 직원이 Web 에서 보낸 메시지가 모두** 봇으로 옵니다(`business_message`). Meta 같은 앱 검수 · 비즈니스 인증이 없고, Bot API 10.0(2026-05-08)부터 챗봇 연결에 Premium 이 필요 없다고 나옵니다(공식 원문은 직접 열지 못함 — 연결 화면에서 확인 필요). |
| 3 | 제약: 연결 **전** 대화 이력은 받을 수 없음(WhatsApp 공존의 180일 동기화 같은 것이 없음) · 1:1 대화만(그룹 · 채널 제외) · 봇이 대신 보내는 것은 **고객이 24시간 안에 메시지를 보낸 대화만** · 직원이 한 계정을 같이 쓰면 직원별 구분 없음 · 받지 못한 업데이트는 24시간 뒤 사라짐 · 파일은 20MB 까지. |
| 4 | **수신은 웹훅으로 됩니다** — 지금 있는 Cloud Run 중계(`https://g9-crm-wa-relay-….run.app`)를 그대로 쓰고 VM caddy 에 `/webhooks/telegram` 한 경로만 더함(Cloud Run 재배포 없음). 인증은 HMAC 서명이 아니라 `X-Telegram-Bot-Api-Secret-Token` 헤더 하나. 대안인 롱 폴링(getUpdates)은 들어오는 경로가 아예 필요 없어 더 단순합니다(3장). |
| 5 | **시장으로는 WhatsApp 을 '대신'하기보다 '옆에' 두는 쪽이 맞습니다.** 한국 중고차 수출 상위국 키르기스스탄(WhatsApp 약 90%) · 카자흐스탄(WhatsApp 83% · Telegram 62.5%) · 중동 · 아프리카 · 남미는 WhatsApp 우세이고, Telegram 우세는 우즈베키스탄(70%)과 러시아(둘 다 차단 · 제한 보도)입니다(4장 — 일부 수치는 2차 자료). |
| 6 | CRM 쪽은 수신함 → worker → 공통 메시지 로그 → 분류 → 문의 → 승인 흐름을 그대로 다시 씁니다. 새로 만들 것은 웹훅 수신기 · Update 해석 · 고객 식별(텔레그램 user id) · 발송기, 고칠 것은 식별자 종류 · 채널별 발송 정책 · 초안 정리의 WhatsApp 고정값 · 화면 표기(5장). 키트 0.9.0(수신) → 0.9.1(발송) 제안. |
| 7 | 보안: **새 봇 · 새 토큰 필수**(경매 분석 시스템의 알림 봇은 getUpdates 로 돌고 있어 같은 토큰이면 그쪽 수신이 멈추고, 오토벨 세션 링크가 CRM 으로 흘러들 수 있음). 토큰은 VM 에서만(`sudo g9crm cred set telegram` — 새 종류), 봇 권한은 처음엔 '받기만'(6장). |

**권장:** ① WhatsApp 은 보류하지 말고 앱 검수(P2)를 계속 → ② Telegram 은 **회사 전용 Telegram 계정 + Business 챗봇 연결 + 웹훅(지금 중계)**으로 **추가 채널**(수신만 먼저, 발송은 승인 게이트 뒤) → ③ 실제 바이어가 쓰는 메신저 분포를 보고 비중을 정함. 결정할 것은 8장.

## 1. 무엇이 되고 무엇이 안 되나

| 방법 | 공식 | 직원이 Telegram Web 에서 대화 | CRM 이 받음 | 판단 |
| --- | --- | --- | --- | --- |
| Telegram Web 화면을 읽거나 자동 조작 | ✗ | ○ | 불안정 | 쓰지 않음 — API 가 없고 약관 · 안정성 문제 |
| MTProto 사용자 봇(Telethon · TDLib 로 직원 계정에 로그인) | API 는 공식이지만 '봇'이 아님 | ○ | ○ | 쓰지 않음 — 세션 파일 = 계정 전체 권한, 비공식 클라이언트 로그인 계정은 감시 · 스팸 판정 시 영구 차단 |
| **(A) G9 봇에 직접**(고객이 @G9…bot 에 씀) | ○ Bot API | ✗ — 봇 대화는 사람 계정에 안 보임(봇 토큰으로 공식 클라이언트 로그인 불가) | ○ | 직원은 CRM 화면에서 응대 |
| **(B) Telegram Business 챗봇 연결**(고객이 회사 Telegram 계정에 씀) | ○ Bot API 7.2+ (`business_*` 업데이트) | ○ | ○ — 받은 · 보낸 · 고친 · 지운 메시지 | **요청에 맞는 길** |

## 2. 두 운영 형태 비교

| | (A) G9 봇 직접 | (B) Business 챗봇 연결 |
| --- | --- | --- |
| 고객이 대화하는 상대 | 봇 계정 @G9…bot | 회사 Telegram 계정(사람 계정) |
| 직원 응대 | CRM 화면(Apps Script) | **Telegram Web**(web.telegram.org) · 휴대폰 앱 그대로 |
| CRM 이 받는 것 | 고객이 봇에 보낸 것 | 그 계정 1:1 대화의 받은 메시지 + **직원이 보낸 메시지**(`message.from.id` = 연결 계정이면 직원) + 수정 · 삭제 |
| 시작 | 고객이 먼저 /start 하거나 t.me/<봇>?start=… 링크 · QR(봇은 먼저 말을 걸 수 없음 — 403) | 고객이 회사 계정에 메시지(평소처럼) |
| 발송 시간 제한 | 없음 — 고객이 봇을 시작한 뒤에는 차단 전까지 언제든(템플릿 없음) | 봇이 대신 보내는 것은 **고객이 24시간 안에 보낸 대화만**(`rights.can_reply`). 그 뒤에는 직원이 Web 에서 직접 보냄(그 메시지도 CRM 에 들어옴) |
| 과거 대화 | 해당 없음 | 연결 전 이력은 Bot API 로 못 받음. Telegram Desktop 대화 내보내기(JSON)로 1회 가져오는 방법은 미확인 |
| 범위 | 봇 대화 | 1:1 대화만(그룹 · 채널 · 비밀 대화 · 자동 삭제 메시지 제외). 대상: '모든 1:1 대화(제외 목록)' 또는 '선택한 대화'(연락처 · 비연락처 · 새 대화 · 기존 대화 단위로 고름) |
| 비용 | 무료 | 챗봇 연결은 Premium 불필요(10.0, 2026-05-08 — 공식 원문 미확인). 인사 · 부재 자동 메시지 · 빠른 답장 같은 다른 Business 기능만 Premium |
| 직원 여러 명 | CRM 화면에서 담당자 지정 | 한 계정을 여러 Web 세션에서 같이 쓰면 보낸 사람이 모두 같은 계정 — 직원별 구분은 CRM 에서 따로. 직원마다 계정을 두고 같은 봇을 각각 연결하는 방법도 있음(고객이 직원별 계정과 대화) |
| 주의 | — | 그 계정의 1:1 대화를 봇이 다 읽으므로 **개인 계정이 아니라 회사 전용 계정**(새 번호)이어야 함 · 계정 하나에 봇은 하나만 · 다른 사람도 이 봇을 자기 계정에 연결할 수 있으므로 CRM 은 허용한 계정의 user id 만 받음 · '다른 세션 모두 종료'를 누르면 연결이 풀릴 수 있음 · 연결 설정 화면은 Web K(web.telegram.org/k)나 앱에서(Web A 에는 메뉴가 없음 — GitHub 소스 기준) |

봇 권한(BusinessBotRights)은 연결할 때 사용자가 고릅니다. 처음에는 **아무 권한도 주지 않고 받기만**(권한이 없어도 범위 안 대화는 받음 — 휴대폰 앱에 잠겨 켜진 항목이 있으면 그대로 둠), 승인 발송을 켤 때만 '답장'(`can_reply`)을 줍니다. 대화 범위는 **'모든 1:1 대화'(제외 목록)** — 개인 대화만 '제외'에 넣고 '선택한 대화만'은 쓰지 않습니다(0.12.11 — '선택한 대화만'은 연락처 · 새 대화 같은 종류 단위의 포함 목록이라 기존 바이어 대화가 소리 없이 빠지고, Telegram 은 봇에게 범위 밖 대화를 알리지 않음). '읽음 표시' · '받은 메시지 삭제' · 프로필 · 선물 · Stars 권한은 주지 않습니다(CRM 이 고객 메시지를 읽음 처리하거나 지우면 안 됨).

## 3. 수신: 웹훅 대 롱 폴링

| | 웹훅(`setWebhook`) — 요청하신 방식 | 롱 폴링(`getUpdates`) |
| --- | --- | --- |
| 들어오는 경로 | 지금 Cloud Run 중계 → VM caddy 에 `/webhooks/telegram` 추가(본문 상한 1 MiB 정도). Cloud Run 은 경로를 가리지 않으므로 재배포 없음 | 없음 — VM 이 Cloud NAT 로 api.telegram.org 에 바깥 접속만 |
| 인증 | `secret_token`(64자 무작위, VM 에만) → 요청마다 `X-Telegram-Bot-Api-Secret-Token` 헤더 → 고정 시간 비교. 본문 HMAC 서명은 없음(TLS 에 의존) | 필요 없음 |
| 봇 토큰을 가진 프로세스 | 발송기 · `g9crm tg` 명령만 — **수신기는 토큰 없이 동작**(지금 WhatsApp 설계와 같은 원칙) | 수신 프로세스가 토큰을 가짐 |
| 확인할 것 | run.app 인증서로 Telegram 이 실제 보내는지 — 실사례는 여럿, 공식 문구는 미확인 → 설치 순서에 `getWebhookInfo` 의 `last_error_message` 확인을 넣음 | 수신 프로세스를 하나만(둘이면 409) · offset 을 저장 |
| 공통 | 받지 못한 업데이트는 24시간 뒤 사라짐 → `g9crm status` 에 대기 건수 · 마지막 오류를 보임 · `update_id` 로 중복 제거 · 받을 종류를 명시(`message`, `edited_message`, `my_chat_member`, `business_connection`, `business_message`, `edited_business_message`, `deleted_business_messages`) · 먼저 저장하고 바로 200 | |

**권장: 웹훅**(요청하신 방식이고, 중계가 이미 돌고 있으며, 수신기가 토큰을 갖지 않음). run.app 에서 받지 못하면 같은 수신 코드로 롱 폴링으로 바꿉니다.

## 4. 시장 — 대신인가, 옆인가

| 시장 | WhatsApp | Telegram | 출처 · 비고 |
| --- | --- | --- | --- |
| 키르기스스탄(2025년 1~10월 수출액 1위 26.2억$) | 가장 자주 쓰는 메신저 약 90% | 약 6.7% | Voxdash 2022 · Central Asia Barometer 2023 |
| 러시아(9.1억$) | 2026-02-12 전면 차단(VPN) | 2026-02 감속 → 2026-04 전국 차단 보도, 현재 상태 미확인. 월 이용자 Telegram 7,569만 · WhatsApp 6,351만 · 국산 MAX 8,626만(2026-06) | Mediascope · Meduza · OSW. 2,000cc 초과 승용차 수출 금지 등 제재도 걸림 |
| 카자흐스탄(6.6억$) | 인구의 83.4% | 인구의 62.5%(월 1,250만+) | Kursiv 2025 · AstanaHub 2026 |
| 우즈베키스탄 | 가장 자주 18% | **선호 70%** | Central Asia Barometer 2023 |
| UAE · 이라크 · 요르단 · 튀르키예 | 74~90%대 | 소수 | Meltwater · Ipsos · TÜİK 등(UAE 수치는 출처마다 다름) |
| 나이지리아 · 가나 · 칠레 · 페루 | 89~95% | 나이지리아 설치율 27% | Orange/KPMG · DataReportal |
| 리비아(대수 1위) · 몽골 · 이집트 | 미확인 | 미확인 | Messenger 광고 도달만 확인 |

- 금액 상위국 중 Telegram 이 앞서는 곳은 러시아뿐이고, 그 러시아는 두 메신저 모두 차단 · 제한 상태입니다. 카자흐 · 우즈벡 등 러시아어권 바이어에게는 Telegram 이 **보조 채널**로 의미가 있습니다.
- G9 의 지금 바이어 대화는 G9 번호의 WhatsApp 에 있습니다(PRD §3 D12). Telegram 으로 '바꾸면' 고객에게 채널을 옮겨 달라고 해야 합니다.
- 저장소의 고객 22곳은 시험용 가짜 데이터라 실제 분포를 알 수 없습니다 — **실제 바이어의 메신저 분포를 알려 주시면** 판단이 확실해집니다(8장 Q86).
- 수출 순위 일부(UAE · 튀르키예 금액, 대수 순위)는 원문을 확인하지 못했습니다.

## 5. CRM 코드에 주는 영향

**그대로 쓰는 것:** 공통 메시지 로그 `crm_messages`(`UNIQUE(channel, external_id)`), 분류기 · 개인정보 가리기(이미 `telegram @아이디` · t.me 링크를 가림), 문의 묶음 · 승인 대기 · 발송 승인, 수신 거부 키워드(`/stop` · `стоп` 은 수신 거부로 분류됨), 비밀 파일 · DB 역할 방식, Cloud Run 중계.

**새로 만들 것**

| 무엇 | 내용 |
| --- | --- |
| 웹훅 수신기 `g9-crm-tg-webhook`(127.0.0.1:8793) | secret 헤더 확인 → 수신함 `crm_tg_inbox`(전용 DB 역할 `crm_tg_ingest`, INSERT 만) → 200. 봇 토큰 없음 |
| Update 해석 · worker | `message` · `business_message` · 수정 · 삭제 · `business_connection`(허용한 계정 user id 만) · `my_chat_member`(차단 = 수신 거부). 사진 묶음(`media_group_id`), 문서 · 음성(MIME 확인) · 위치 · 연락처(본인 연락처는 `contact.user_id == from.id` 일 때만) |
| 고객 식별 | `tg_user_id`(숫자, 고정) · `tg_username`(바뀔 수 있음) · 이름 · `language_code`. 전화번호는 고객이 연락처를 공유할 때만 → WhatsApp 고객과 자동 병합하지 않고 '병합 후보'로만 |
| 파일 받기 | getFile 로 20MB 까지 — **다운로드 주소에 봇 토큰이 들어가므로** 로그 · DB · 화면에 주소를 남기지 않고 받자마자 G9 저장소로 |
| 발송기(지금 어느 채널에도 없음 — Telegram 이 처음) | 승인된 `dispatch.telegram` 만, `TG_SEND_ENABLED=false` 기본, 보내기 직전에 동의 · 차단 · (B 면) 24시간을 다시 확인, 4,096자 상한, 429 의 `retry_after` 준수 |
| 명령 | `sudo g9crm cred set telegram`(봇 토큰 · secret, 화면에 안 보임) · `sudo g9crm tg webhook`(setWebhook · getWebhookInfo) · `sudo g9crm tg status` · 허용 계정 등록 |

**고칠 것**

| 위치 | 이유 |
| --- | --- |
| `crm_customer_identities.kind` CHECK(migrations.ts:187)와 `IdentityKind` | `tg_user_id` · `tg_username` 추가 — 마이그레이션 010 |
| `WhatsAppInbound.flushDrafts`(inbound.ts:616 · 637 · 643 · 651) | 모든 채널의 초안을 처리하면서 출처 · routing key · 동의 채널을 `whatsapp` 으로 고정 → 채널별로 |
| 발송 정책(`channelDecision` · `crm_wa_contacts` · 전역 `channel_window_hours`) | 채널별 정책: (A) 창 없음(단 고객이 먼저 시작), (B) 24시간 |
| 화면 [승인 요청](bridge.ts:923-927)과 Index.html | WhatsApp 창 · '번호 끝 4자리' 가정 → 채널별 표기 |
| 개인정보처리방침(privacy-page.ts) | 지금 WhatsApp 만 설명 → Telegram 절 추가, @BotFather 에도 같은 주소 등록 |

**규모 · 키트:** 새 파일 약 15개(코드 약 2,000~2,600줄) · 바꿀 파일 약 15개 · 새 시험 약 60~70건. **0.9.0 = 수신(웹훅 · 해석 · 고객 · 화면 표기), `TG_SEND_ENABLED=true` 는 거절** → **0.9.1 = 발송기**(켜는 시점은 사용자가).

## 6. 보안 · 개인정보

| 항목 | 정함 |
| --- | --- |
| 봇 | **새로 만듦**(@BotFather /newbot, Business Mode 켬). 경매 분석 시스템의 알림 봇과 토큰을 같이 쓰지 않음 — 같은 토큰에 웹훅을 걸면 그쪽 getUpdates 가 멈추고(이미 409 충돌 이력 있음), 오토벨 세션 링크(`gn=`)가 CRM 으로 들어올 수 있음 |
| 봇 소유 계정 | 회사 전용 번호의 Telegram 계정 · 2단계 인증 · 복구 수단을 회사가 관리. 같은 계정을 (B) 의 상담 계정으로 써도 됨 |
| 토큰 | 봇의 모든 권한 = 비밀. VM 에서만 입력(채팅 · 메모 · 파일에 붙여넣지 않음), 주소 · 로그에 남기지 않음. 유출 의심 시 @BotFather /revoke → 다시 입력 → setWebhook 다시(secret 도 교체) |
| 웹훅 | 주소에 토큰을 넣지 않음(인터넷 예제 중 그런 것이 있음) · secret 64자 · 고정 시간 비교 · 받을 종류 명시 · 본문 상한 · `update_id` 중복 제거 · 전용 DB 역할 |
| 봇 권한(B) | 처음엔 없음(받기만 — 잠겨 켜진 항목은 그대로) → 발송을 켤 때 '답장'만. 읽음 · 삭제 · 프로필 · 선물 · Stars 는 주지 않음. 권한 변경 · 연결 해제(`business_connection`)는 `g9crm status` 와 알림으로 |
| 남는 곳 | Telegram 일반 대화는 종단 간 암호화가 아니고 Telegram 서버(한국 밖)에 고객이 지울 때까지 남음 — WhatsApp 이 Meta 에 남는 것과 같은 성격(WhatsApp Cloud API 는 최대 30일이라는 업체 안내가 있으나 Meta 원문은 미확인). 봇은 48시간이 지난 메시지는 못 지움 |
| 개인정보처리방침 | /privacy 에 Telegram 절 추가 · @BotFather 에 등록(Telegram 봇 개발자 약관이 요구). 개인정보 보호법 제28조의8 국외 이전 공개 항목(이전 항목 · 국가 · 시기 · 방법 · 받는 자 · 목적 · 보유 기간 · 거부 방법)이 필요한지는 법률 확인(Q29) — 지금 페이지는 Meta 에 대해서도 이 항목이 없음 |
| 남용 | 공개 봇에는 누구나 말을 걸 수 있음 → 그룹 추가 끔 · 1:1 만 · 대화별 속도 제한 · 차단 목록. 발송은 지금처럼 승인 뒤 |
| 가용성 | 러시아는 두 메신저 모두 차단 보도 → 러시아 바이어용 대체 채널(이메일 등)을 정해야 함. 카자흐는 2026-08 장애 보고만, 공식 차단 없음 |
| 사칭 | 봇 사용자명과 공식 링크를 명함 · 견적서 · 기존 WhatsApp 대화에 게시해 비슷한 이름의 사칭 봇을 막음 |

## 7. WhatsApp 과 나란히

| | WhatsApp 공존(지금 막힘) | Telegram (B) Business 연결 |
| --- | --- | --- |
| 시작 조건 | 앱 검수(고급 액세스) + 비즈니스 인증 — 며칠~2주 | 봇 만들기 + 연결(심사 없음) |
| 직원 화면 | 휴대폰 Business 앱 + 브라우저 WhatsApp Web | 휴대폰 앱 + 브라우저 Telegram Web |
| CRM 미러 | 받은 · 보낸(에코) 메시지 | 받은 · 보낸 · 수정 · 삭제 |
| 과거 대화 | 최대 180일 1회 동기화 | 없음(내보내기 파일 가져오기는 미확인) |
| 발송 창 | 24시간 + 그 밖은 승인된 템플릿(유료) | 봇 대신 발송은 24시간만, 그 밖은 직원이 직접 |
| 비용 | 대화당 요금(지역별) | 무료(챗봇 연결) |
| 고객 식별 | 전화번호(wa_id) | 텔레그램 user id(전화번호 없음) |
| 시장 | 주요 수출국 대부분 | 우즈벡 · 러시아어권 보조 |

## 8. 결정할 것

**1.1(2026-10-15): Q81~Q86 모두 결정 — 10장.**

| # | 질문 | 권장 |
| --- | --- | --- |
| Q81 | WhatsApp: 앱 검수(P2 — 비즈니스 인증 + 고급 액세스 요청)를 계속할까요, 보류할까요? | 계속 — 주요 수출국이 WhatsApp 우세. 그동안 Business 앱 대화는 내보내기 가져오기로 쌓음 |
| Q82 | Telegram 을 WhatsApp **대신**으로 할까요, **추가 채널**로 할까요? | 추가 |
| Q83 | 운영 형태: (A) G9 봇 직접 · (B) Business 챗봇 연결(직원 Telegram Web) · 둘 다? | (B) — 요청하신 'Telegram Web + 웹훅' |
| Q84 | 계정: 회사 전용 번호로 새 Telegram 계정을 만들어 봇 소유와 상담 계정으로 쓸까요? 직원이 그 계정을 같이 쓸까요, 직원마다 계정을 둘까요? 봇 사용자명(…bot, 나중에 바꾸기 어려움)은? | 회사 전용 계정 하나 · 2단계 인증 |
| Q85 | 수신 웹훅(지금 중계) · 롱 폴링 중 무엇으로? 발송기는 0.9.0 에 수신만 넣고 0.9.1 에? | 웹훅 · 수신 먼저 |
| Q86 | 실제 바이어가 쓰는 메신저(국가별 대략 비율 — WhatsApp · Telegram · 카카오톡 · 이메일)는? 러시아 최종 바이어와 메신저로 직접 거래하나요? | — |
| (Q29) | 개인정보처리방침에 Telegram 절 · 국외 이전 항목을 넣는 것은 법률 확인과 함께 | — |

**코드 없이 먼저 해 볼 수 있는 것(선택):** 회사 전용 계정을 만든 뒤 휴대폰 앱이나 Web K 의 설정 › Telegram Business › 챗봇(Chatbots · Chat automation) 메뉴가 **Premium 없이** 열리는지 확인 — 2026-05 변경(Premium 불필요)을 실제로 확인하는 가장 빠른 방법입니다. 봇 토큰은 아직 어디에도 붙여넣지 마세요(키트 0.9.0 의 `sudo g9crm cred set telegram` 으로만).

## 9. 확인하지 못한 것

- 챗봇 연결의 Premium 불필요(Bot API 10.0 변경 기록 · connected-business-bots 문서 — 검색 요약과 업체 안내로만, 같은 문서의 `PREMIUM_ACCOUNT_REQUIRED` 오류 항목은 남아 있음).
- run.app 인증서로 Telegram 웹훅이 실제로 오는지(실사례는 여럿, 공식 문구 없음).
- 봇이 대신 보낸 메시지가 `business_message` 로 다시 돌아오는지.
- Web A 에 챗봇 연결 메뉴가 없는 것은 GitHub 소스 기준(실제 배포판은 확인 안 함).
- Telegram Desktop 대화 내보내기(JSON)를 CRM 으로 가져오는 방법.
- 러시아 Telegram 차단의 2026-10 현재 상태, 리비아 · 몽골 · 이집트 메신저 점유율, 수출 순위의 일부 수치.

## 10. 사용자 답과 결정 (1.1, 2026-10-15)

사용자 답(원문 그대로, 회사 번호는 가림): "1. 진행 예정>현재 단계: 메타 비지니스 인증 절차 진행 중" · "2. 추가: 권장 수용" · "3. 회사 계정에 봇 연결>웹훅>CRM어플 응대: 검토 요청(현재 WhatsApp 방식 동일)" · "4. 현재 메타 등록번호 +82 10…5991 동일 적용, 기존 봇 사용>봇 이름: g9yangs" · "5. 웹훅(현재 WhatsApp 메서드 인스턴스 적용), 받기 먼저" · "6. 고려대상 아님. 참조 사항. 실제 연락처 상 바이어와 통신용 * 국가별 메신저 사용 현황은 현재 개발에서 고려 대상은 아님." · "7. 검토요청: Telegram으로 갈 때 제약: 24시간 안에 메시지를 보낸 대화뿐 * 보완방안: 고객 입력 메세지.데이터>웹훅>CRM앱>GCP저장소 * 참고사항: Telegram Business 계정 연간 구독 신청 완료"

| # | 결정 | 반영 |
| --- | --- | --- |
| Q81 | WhatsApp 공존은 P2 계속 — 지금 Meta 비즈니스 인증 단계 | 인증 → 앱 검수(고급 액세스) → `sudo g9crm wa connect` 다시 |
| Q82 | Telegram 은 **추가** 채널 | 공통 메시지 로그 · 고객 · 문의 · 승인, 채널 값 `telegram` |
| Q83 | (B) 회사 계정에 봇 연결 → 웹훅 → CRM 앱 응대 | 10.1 검토 — WhatsApp 공존과 같은 구조 |
| Q84 | Meta 등록 번호와 같은 회사 번호의 Telegram 계정 · 기존 봇 "g9yangs" | 10.3 — 경매 분석 알림 봇이면 쓰지 않음(다른 프로그램이 쓰지 않는 봇 — 없으면 새 봇) |
| Q85 | 웹훅 = 지금 WhatsApp 중계 그대로 · 받기 먼저 | 키트 0.9.0 (10.4) |
| Q86 | 메신저 분포는 개발 고려 대상 아님(참고 — 실제 연락처 바이어와 통신용) | 4장은 참고로만 |

### 10.1 검토 ③ — "회사 계정에 봇 연결 > 웹훅 > CRM 앱 응대"는 WhatsApp 방식과 같은가

같은 구조입니다.

| 단계 | WhatsApp 공존(P2 뒤) | Telegram (B) — 키트 0.9.0 |
| --- | --- | --- |
| 고객이 쓰는 곳 | 회사 WhatsApp 번호 | 회사 Telegram 계정(같은 회사 번호) |
| 직원이 답하는 곳 | 휴대폰 Business 앱 · 브라우저 WhatsApp Web | 휴대폰 Telegram 앱 · Telegram Web |
| CRM 이 받는 길 | Meta 웹훅 → Cloud Run 중계 → VM `/webhooks/whatsapp` | 연결한 봇의 웹훅 → **같은** Cloud Run 중계 → VM `/webhooks/telegram` |
| CRM 에 남는 것 | 받은 메시지 · 직원 답장(에코) · (최대 180일 이력 1회) | 받은 메시지 · 직원 답장 · 수정(이전 판 10개까지) · 삭제 표시 · 첨부(20MB 이하, CRM 버킷) — 연결 **전** 이력은 없음 |
| CRM 앱(화면) | 대화 · 고객 로그 · 문의 · 승인 | 같음 + Telegram 표시 · '수정됨' · '삭제됨' · 회사 쪽 답장 'Telegram (직원)' · 'Telegram (자동 · 예약)' · 'Telegram (봇)' · 고객 계정이 자동으로 보낸 메시지의 '자동 응답'(완료로 저장 — 문의 아님) |
| 고객 식별 | 전화번호(wa_id) | Telegram user id(전화번호 없음 — 고객이 연락처를 공유할 때만, WhatsApp 고객과는 '병합 후보'만) |
| CRM 에서 보내기 | 승인 뒤(지금 `WA_SEND_ENABLED=false`) · 24시간 밖은 유료 템플릿 | 0.9.0 은 없음(`TG_SEND_ENABLED=false`, 화면의 보내기 칸 꺼짐) → 0.9.2: 승인한 초안을 봇이 회사 계정 이름으로(24시간 안 · 답장 권한), 24시간 밖은 직원이 Telegram Web 에서 |
| 시작 조건 | 비즈니스 인증 + 앱 검수 | 봇 Business Mode + 회사 계정 설정 › Telegram Business › 챗봇에서 연결 + `sudo g9crm tg allow <사용자 ID>` |

다른 점 하나 더: 공개 봇은 **누구나 자기 Business 계정에 연결할 수 있습니다.** 그래서 CRM 은 `sudo g9crm tg allow <사용자 ID>` 로 허용한 회사 계정의 대화만 기록하고(ID 없이 `tg allow` 는 아무것도 허용하지 않고 기다리는 계정과 그 명령만 보여 줌), 아직 허용하지 않은 계정에서 온 메시지는 보류했다가(7일) 허용하면 처리합니다. 허용한 계정의 메시지는 연결 상태와 상관없이 바로 처리하고, 처음 보는 연결을 Telegram 에 묻다 일시 장애가 나면 그 업데이트는 버리지 않고 미뤘다가 다시 합니다(7일까지). 거부한 계정의 메시지는 본문을 남기지 않습니다.

### 10.2 검토 ⑦ — 24시간 제약과 "고객 입력 메시지 · 데이터 > 웹훅 > CRM 앱 > GCP 저장소"

| 질문 | 답 |
| --- | --- |
| 24시간 제약은 어디에 걸리나 | **봇이 회사 계정 이름으로 보내는 것**(BusinessBotRights `can_reply` — 고객이 지난 24시간 안에 메시지를 보낸 대화)에만. **받기에는 없음** — 연결한 1:1 대화의 고객 메시지와 직원 답장은 언제 보내든 모두 웹훅으로 옴 |
| 제안하신 보완은 | 그대로 키트 0.9.0 의 수신 구조입니다: 고객 메시지 → 웹훅(지금 중계) → VM 수신함 → 작업 → **GCP VM 의 CRM 데이터베이스(PostgreSQL)** → CRM 앱. 첨부(사진 · 문서 · 음성 · 영상, 20MB 이하)는 받자마자 **CRM 버킷(Google Cloud 서울) `media/telegram/`** 에 저장 — Telegram 의 파일 주소에는 봇 토큰이 들어 있어 VM 이 받아 옮기고 주소는 어디에도 남기지 않음. Bot API · 버킷의 일시 장애는 7일까지 다시 받고(파일 자체 오류는 5번), 받지 못한 것은 원인이 풀린 뒤 `sudo g9crm tg media-retry` |
| 그래도 남는 제약 1 — 24시간이 지난 대화에 보내기 | 직원이 Telegram Web · 앱에서 직접 보냄(계정 주인은 언제든 보낼 수 있고, 그 메시지도 CRM 에 미러) · 고객이 다시 쓰면 24시간이 다시 열림 · 0.9.2 에서 창 밖 초안은 '복사 → Telegram Web 붙여넣기'로 안내. (A) 봇 직접 대화는 창이 없지만 고객이 먼저 봇을 시작해야 함 |
| 남는 제약 2 — **또 하나의 24시간** | Telegram 은 전달하지 못한 웹훅 업데이트를 **24시간만** 보관. VM · 중계가 하루 넘게 멈추면 그 사이 메시지는 CRM 에 들어오지 않음(Telegram 앱에는 그대로 남음) → `sudo g9crm status` 의 `[Telegram 연결]` 줄(웹훅 대기 · 마지막 오류)과 수신 시각으로 확인. 같은 이유로 연결은 웹훅을 건 **뒤에** 함 |
| 남는 제약 3 — 큰 파일 | 클라우드 Bot API 로는 20MB 까지만 받음 → 넘는 파일은 CRM 에 '20MB 넘음'으로만 남음(`sudo g9crm status` · `tg status`), 원본은 직원이 Telegram 에서 저장(필요하면 나중에 VM 에 자체 Bot API 서버) |
| 남는 제약 4 — 범위 | 연결 전 이력 · 그룹 · 채널 · 비밀 대화는 대상 아님. 챗봇 설정: 대화 범위: '모든 1:1 대화'(제외 목록) — 개인 대화만 '제외'에 추가. '선택한 대화만'은 쓰지 않음. 권한: 모두 끔(잠겨 켜진 항목은 그대로). (0.12.11 — 범위 밖 고객 대화는 회사 계정 세션이 30분마다 대화 목록으로 세어 `!! Business 봇이 받지 못한 고객 대화 n개` 로 알림) |
| Telegram Business 연간 구독 | 챗봇 연결 메뉴를 쓰는 데 도움(Bot API 10.0 부터 챗봇 연결 자체는 Premium 불필요라는 안내 — 공식 원문 미확인). 회사 계정의 인사 · 부재 · 예약 메시지는 Telegram 이 보내며 CRM 에는 회사 쪽 답장 'Telegram (자동 · 예약)'으로 남음(고객 계정이 자동으로 보낸 것은 '자동 응답' 표시 — 완료로 저장, 문의가 되지 않음) |

### 10.3 기존 봇 "g9yangs" — 쓰기 전에 확인

경매 분석 시스템(VM g9-collector)은 `sudo g9 cred set telegram` 으로 등록한 봇으로 "[G9 클라우드] …" 알림을 보내고, 오토벨 앱 [출품리스트] 주소를 **getUpdates(롱 폴링)** 로 받습니다(그쪽 v7.11.3 부터 받기 켬).

| 경우 | 판단 |
| --- | --- |
| "g9yangs" 가 그 알림 봇(휴대폰에서 "[G9 클라우드]" 알림이 오는 대화방의 봇) | **CRM 에 쓰지 않음** — 같은 토큰에 웹훅을 걸면 그쪽 getUpdates 가 409 로 멈춰 오토벨 주소를 못 받고, 그 대화(오토벨 진입 주소)가 CRM 으로 들어올 수 있음. 다른 프로그램이 쓰지 않는 봇을 쓰거나, 없으면 @BotFather 에서 하나 더(/newbot, 사용자명은 `…bot` 으로 끝남) |
| 다른 프로그램이 쓰지 않는 봇 | 그대로 써도 됨 — @BotFather › 봇 › Bot Settings › Business Mode 켜기 |

- 봇의 '이름'(표시 이름)과 '사용자명'(@…bot)은 다릅니다. `sudo g9crm cred set telegram` 은 토큰을 받은 뒤 **저장하기 전에** 그 토큰의 봇(`@사용자명` · 표시 이름 · Business Mode · 웹훅 상태)을 보여 주고, 웹훅이 없는 봇이면 "getUpdates 로 이 봇을 쓰는 프로그램(경매 분석 알림 봇 등)이 있으면 멈춘다"고 경고한 뒤 'yes' 를 입력해야 저장합니다.
- 토큰은 채팅 · 메모에 붙여넣지 말고 VM 의 `sudo g9crm cred set telegram` 에서만 입력합니다(화면에 보이지 않음).

### 10.4 키트 0.9.0 (수신) — 설치 뒤 순서

1. 키트 설치(지금처럼 `WEBHOOK_MODE` 유지 — Cloud Run 중계 그대로).
2. 봇 준비(10.3) — Business Mode 켜기.
3. VM: `sudo g9crm cred set telegram` → 토큰 입력(화면에 안 보임) → 저장하기 전에 나오는 봇(`@사용자명` · 표시 이름 · Business Mode · 웹훅 상태)이 2번의 봇인지 확인 → 'yes' → 웹훅 비밀은 VM 이 만들고 바로 웹훅 등록(`tg webhook`).
4. 회사 계정 휴대폰 앱: 설정 › Telegram Business › 챗봇 → 봇 사용자명 → 대화 범위: '모든 1:1 대화'(제외 목록) — 개인 대화만 '제외'에 추가. '선택한 대화만'은 쓰지 않음. 권한: 모두 끔(잠겨 켜진 항목은 그대로). (받기만 — 답장 권한은 0.9.2 에서).
5. VM: `sudo g9crm tg status` → 대기 중인 계정이 회사 계정(@사용자명 · 이름)인지 확인 → 그 줄에 적힌 `sudo g9crm tg allow <사용자 ID>`(ID 없이 `tg allow` 만 치면 대기 목록만 보여 줌 — 모르는 계정은 `sudo g9crm tg deny <사용자 ID>`).
6. 다른 Telegram 계정에서 회사 계정으로 시험 메시지 → CRM 화면 대화 탭에 Telegram 표시로 나오는지.
7. `sudo g9crm privacy` 다시 실행 → /privacy 에 Telegram 절(고친 메시지는 이전 판 최근 10개까지 · 지운 메시지도 삭제 표시와 함께 보관, AI 서비스에는 고객 이름과 알아볼 수 있는 연락처(이메일 · 메신저 아이디 · '+' 와 국가 번호로 쓰거나 앞에 'tel' 을 붙인 전화번호 등)를 가린 뒤 보냄 — 알아보지 못한 연락처(숫자만 쓴 전화번호 등)는 쓴 그대로 갈 수 있음).

- 나중에 공개 주소가 바뀌면(도메인 ↔ Cloud Run 중계 · 중계를 다시 만듦) 설치가 웹훅을 새 주소로 다시 등록합니다 — 이 CRM 의 전 주소에 걸린 웹훅만 바꾸고, 못 하면 `!!` 줄을 보이고 성공할 때까지 다음 설치마다 다시 시도합니다.
- 지운 메시지는 삭제가 그 메시지보다 먼저 처리돼도(미뤘다가 다시 하는 업데이트) '삭제됨'으로 기록되고 문의가 되지 않습니다.
- 문의 해석에 Claude 를 쓰면 고객의 알려진 이름(Telegram 이름 · @사용자 이름 포함)을 가린 사본만 보냅니다 — 이름 가운데 차량 제조사 · 차종 낱말("Kia Motors Tashkent" 의 "Kia")은 문의를 읽는 데 필요해 그대로 둡니다.

### 10.5 키트 0.9.1 — VM 에서 Telegram 에 닿지 못하던 것

0.9.0 을 설치한 뒤 `sudo g9crm cred set telegram` 이 "봇 확인(getMe) 실패: Telegram Bot API 에 닿지 못했습니다(getMe · TypeError)" 로 멈췄습니다. 원인은 네트워크가 아니라 Node.js 22 의 연결 방식입니다: 이름에 IPv4 · IPv6 주소가 함께 오면 주소마다 250ms 만 시도하고 다음으로 넘어가는데(autoSelectFamily), VM 에는 IPv6 경로가 없어 IPv6 시도는 바로 실패하고, 유럽의 api.telegram.org 는 서울에서 TCP 연결에 250ms 넘게 걸릴 수 있어 IPv4 시도까지 끊깁니다. 키트 0.9.1 은 모든 `crm` 프로세스가 IPv4 를 먼저 쓰고 주소마다 5초까지 기다리게 했고, 실패하면 원인 코드(예: `ETIMEDOUT/ENETUNREACH`)를 보이며, 토큰을 쓰는 명령은 응답 없는 호출을 1.5초 · 3초 뒤 두 번 더 합니다. Telegram 발송기는 0.9.2 입니다(PRD §3 D24 보충, v1.26).

## 출처

- Bot API: https://core.telegram.org/bots/api · https://core.telegram.org/bots/api-changelog · https://core.telegram.org/bots/webhooks · https://core.telegram.org/bots/faq · https://core.telegram.org/api/bots/connected-business-bots · https://core.telegram.org/api/business — 직접 열지 못해 @grammyjs/types 5.0.0(2026-08-25), python-telegram-bot(2026-10-11 커밋), aiogram 3.31.0, tdlib/telegram-bot-api `Client.cpp`, tdlib/td `td_api.tl`, morethanwords/tweb(Web K) · Ajaxy/telegram-tt(Web A) 소스로 확인
- Telegram Business: https://telegram.org/blog/telegram-business · https://sendpulse.com/knowledge-base/chatbot/telegram/telegram-business
- 약관 · 개인정보: https://telegram.org/tos/bot-developers · https://core.telegram.org/api/terms · https://core.telegram.org/techfaq · https://developers.facebook.com/documentation/business-messaging/whatsapp/data-privacy-and-security
- 시장: https://24.kg/english/355450_Kyrgyzstan_becomes_largest_buyer_of_used_cars_from_South_Korea · https://ca-barometer.org/en/publications/which-messaging-apps-are-popular-in-uzbekistan-kyrgyzstan-and-kazakhstan · https://kz.kursiv.media/en/2025-04-10/engk-yeri-digital-habits-why-kazakhstan-loves-whatsapp-and-uzbekistan-prefers-telegram/ · https://astanahub.com/en/blog/kakie-telegram-kanaly-populiarny-v-tsentralnoi-azii · https://3dnews.ru/1145503/max-oboshyol-telegram-po-mesyachnoy-auditorii-no-eyo-prirost-pochti-ostanovilsya · https://abc17news.com/money/cnn-business-consumer/2026/02/12/russia-says-it-has-blocked-whatsapp-amid-wider-clampdown-on-social-media/ · https://meduza.io/en/news/2026/02/10/russia-s-federal-censorship-agency-reportedly-begins-slowing-telegram-nationwide · https://intaj.net/wp-content/uploads/2025/09/Spotlight-Iraq-Views-on-Tech-Digital-Trends-EN.pdf · https://brandspurng.com/2026/09/26/whatsapp-installed-on-95-of-nigerian-smartphones-study-finds/ · https://digitalbusiness.kz/2025-08-20/v-mintsifri-viskazalis-o-natsionalnom-messendzhere-i-zaprete-whatsapp-i-telegram/
- Cloud Run 웹훅 사례: https://medium.com/@alexander.tyutin/running-a-production-ready-webhook-telegram-bot-on-google-cloud-run-a-security-first-approach-57b589ff8e48
- 저장소: `cloud/caddy/Caddyfile.relay.tmpl` · `cloud/bootstrap.sh`(중계 · Cloud NAT) · `packages/agent/src/storage/migrations.ts:187` · `packages/agent/src/whatsapp/inbound.ts:616-651` · `packages/agent/src/whatsapp/privacy-page.ts` · 경매 분석 `collector/src/telegram.ts:13,111,128`
