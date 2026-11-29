# 카카오톡 웹훅 연동 검토 — 메신저 KAKAO TALK

| 항목 | 내용 |
| --- | --- |
| 문서 | KAKAO_REVIEW 1.0 (2026-10-26) — PRD §3 R19, 확인 사항 Q186~Q188 |
| 요청(원문 그대로) | "2. 메신저 KAKAO TALK 웹훅 연동>검토 요청" |
| 기준 | CRM 키트 0.12.8(`ab9d147`) — 받기 방식은 WhatsApp(Cloud API 웹훅, D21~D23) · Telegram(Business 봇 + 회사 계정 MTProto, D24 · D25)과 같은 틀로 비교 |
| 출처 | 카카오 비즈니스 가이드(kakaobusiness.gitbook.io) · developers.kakao.com · talksafety.kakao.com · 채널톡 문서(docs.channel.io · developers.channel.io). `business.kakao.com` 과 `www.kakao.com` 은 이 환경에서 연결이 끊겨 요금 · 약관 원문은 읽지 못함(§6) |
| 등급 | 내부 매입 검토용 — 외부 공유 금지 |
| 상태 | **검토 — 결정 전에는 만들지 않음.** 단, 검토 중 찾은 개인정보 가리기 빈틈(§4)은 키트 0.12.9 에서 고침 |

---

## 0. 결론

| # | 내용 |
| --- | --- |
| 1 | CRM 의 지금 틀(고객 글 받기 → 고객 등록 → 메시지 로그 · 분류 → 승인된 글만 발송)에 맞는 공식 길은 **상담톡(공식 딜러사 API)** 하나다. 직원은 딜러사 상담 화면에서 답하고, CRM 은 웹훅으로 양쪽 글을 그대로 받아 적고, 발송은 승인된 초안만. Telegram Business(D24)와 같은 모양이다. |
| 2 | **카카오 i 오픈빌더 챗봇 + 스킬 서버**도 고객 글을 받을 수 있다. 다만 고객 글마다 봇이 **5초 안에** 자동 답을 해야 하고(콜백은 한 번 · 길어야 수 분), 나중에 먼저 보내는 것은 **이벤트 API(건당 15원, 채널 친구에게만)** 뿐이며, 직원이 사람으로서 그 대화방에 API 로 끼어들 수 없다. 문의 접수용이지 대화 채널은 아니다. |
| 3 | 알림톡 · 브랜드 메시지는 **보내기만** 한다(받는 웹훅 없음). 카카오 로그인 · 카카오톡 메시지 API 는 서비스가 사용자에게 보낼 수 없다. PC 카카오톡 매크로는 카카오 운영 정책 위반이라 회사 카카오 계정이 **영구 제한**될 수 있다. |
| 4 | 해외 고객 도달은 약하다. 카카오는 국내 이용자 수만 공개하고, G9 수출 시장(아프리카 · 중앙아시아 · 중동)의 카카오 이용 자료는 찾지 못했다. CRM 의 시장 조사에서도 그 시장은 WhatsApp 이 주력(`docs/TELEGRAM_CHANNEL_REVIEW.md`). 소유자는 Q86 에서 "점유율은 개발 기준이 아니다"라고 답했으니, 판단 기준은 **누가 실제로 카카오로 연락하는가**다(Q186). |
| 5 | **권장: 지금은 만들지 않고, 카카오로 연락하는 상대(국내 딜러 · 포워더 · 국내 거주 바이어 등)를 먼저 확인.** 필요하면 상담톡(채널톡 등 웹훅이 공개된 딜러사)을 **받기 전용 키트**로 먼저 — 발송은 꺼 둔 채(Telegram 0.9.0 과 같은 순서). |
| 6 | **검토 중 찾은 결함(카카오 연동과 무관): 개인정보 가리기가 카카오 ID · 카카오 링크를 가리지 않았다.** WhatsApp · Telegram 고객이 "카톡 아이디 …"를 적으면 그대로 Claude 로 갈 수 있었다 → 키트 0.12.9 에서 고침(§4). |

---

## 1. 다섯 가지 길

### (a) 카카오 i 오픈빌더 챗봇 + 스킬 서버 (+ 이벤트 API)

- **받기:** 카카오가 스킬 서버 주소로 JSON 을 POST. 스킬 응답 시간 제한은 **5초 고정**, 주소는 공개 IP · 공개 도메인이어야 함. 카카오는 요청에 서명하지 않고, 스킬에 고정 사용자 헤더(예: API 키)를 둘 수 있을 뿐. 모든 자유 글을 받으려면 폴백 블록에 스킬을 건다.
  출처: https://kakaobusiness.gitbook.io/main/tool/chatbot/skill_guide/make_skill · https://kakaobusiness.gitbook.io/main/tool/chatbot/main_notions/block
- **웹훅에 오는 것:** 글(`userRequest.utterance`) · `lang` · `timezone` · 봇마다 다른 `botUserKey`(최대 70자) · 채널 단위 `plusfriendUserKey` · `isFriend`(채널 추가했을 때만) · 앱 키를 설정했을 때만 `appUserId`. **이름 · 전화번호 · 프로필은 없음.**
  출처: https://kakaobusiness.gitbook.io/main/tool/chatbot/skill_guide/answer_json_format
- **늦은 답(콜백):** `useCallback: true` 로 답하고 1회용 `callbackUrl` 로 나중에 POST. 같은 쪽 안에서 유효 시간이 5분 · 1분으로 엇갈려 적혀 있음.
  출처: https://kakaobusiness.gitbook.io/main/tool/chatbot/skill_guide/ai_chatbot_callback_guide
- **먼저 보내기(이벤트 API):** `POST https://bot-api.kakao.com/v2/bots/{botId}/talk`(`Authorization: KakaoAK {REST API 키}`), 한 번에 100명, **채널 친구만**(차단 · 비친구는 실패), **건당 15원(VAT 별도, 성공분만)**, 비즈니스 인증 채널 + 비즈니스 인증 앱(카카오 로그인 활성화) 필요. 광고성 글은 "(광고)" 표기 · 수신 거부 방법 · 08:00~20:50 · 친구에게만 — 고객이 요청한 1회성 정보는 예외.
  출처: https://kakaobusiness.gitbook.io/main/tool/chatbot/main_notions/event-api · https://kakaobusiness.gitbook.io/main/tool/chatbot/main_notions/wallet
- **사람에게 넘기기:** '상담 연결' 플러그인이 채널 관리자센터 1:1 채팅이나 상담톡으로 넘김. 관리자센터 1:1 채팅의 공개 API · 웹훅은 찾지 못함 → 넘긴 뒤의 대화는 CRM 이 못 봄(문서가 없다는 데서 추정). 1:1 채팅 내용은 카카오 서버에 3년 보관.
  출처: https://kakaobusiness.gitbook.io/main/tool/chatbot/main_notions/plugin · https://kakaobusiness.gitbook.io/main/channel/run/chat
- **G9 판정:** 받기는 되지만 고객 글마다 봇 자동 답이 나가고, 직원이 사람으로 대화하면서 CRM 이 계속 받아 적는 모양은 안 된다.

### (b) 상담톡 — 공식 딜러사 API

- **무엇:** 사용자와 회사 상담원의 양방향 대화를 딜러사 상담 화면 · 시스템으로. 카카오는 API 와 접속만 주고 상담 시스템은 딜러사 몫.
- **조건:** 홈 공개 ON 인 비즈니스 채널 + 공식 딜러사 계약(딜러사 목록에 채널코퍼레이션 · 인포뱅크 · 루나소프트 · 스펙트라 등).
- **대화 규칙:** **사용자가 먼저 시작**해야 하고 상담원이 먼저 쓸 수 없음. 사용자가 나가거나 일정 시간(길이 미공개) 조용하면 세션이 끝나고, 사용자가 다시 쓸 때까지 상담원은 못 씀.
- **식별:** `user_key` 만. 프로필 이름 · 사진 없음.
- **개인정보 의무:** 딜러사와 처리 위탁 계약, 개인정보 처리방침에 딜러사 · 카카오 기재, 첫 자동 메시지에 보관 안내 필수.
- **전환 비용:** 상담톡을 켜면 관리자센터 채팅 메뉴가 꺼지고 그동안의 채팅 · 메모를 볼 수 없게 됨(먼저 백업). 챗봇 글은 상담톡에서 안 보임.
- **글 형식:** 글 1,000자 · 파일 · 동영상 300MB · 사진 5MB.
  출처: https://kakaobusiness.gitbook.io/main/ad/cstalk
- **딜러사 웹훅 예 — 채널톡(공식 딜러사 목록에 있음):**
  - 고객은 카카오톡에, 직원은 채널톡에서 답함. 연동하면 카카오 관리자센터 1:1 목록이 사라짐. 고객은 동의 요청에 응하기 전까지 익명(닉네임 · 전화번호는 동의 뒤 개인정보 칸에만, 카카오 정책상 상담 끝나면 지워야 함).
    출처: https://docs.channel.io/help/ko/articles/카카오톡-연동하기-04f5721d
  - 요금(SaaS 판): 상담톡 고객 1명 · 1일(04:00~다음 날 03:59) 80원, 알림톡 7원, 브랜드 메시지 15~20원. 2026-10-16 부터 AI 판: 상담톡 크레딧 80원 · 수시 100원(같은 쪽).
  - 웹훅: JSON `Message` 를 POST, `personType` 이 user · manager · bot — **고객 글과 직원 답 모두** 받아 적을 수 있음.
    출처: https://developers.channel.io/en/articles/Webhook-events-7bd9b8e2
- **G9 판정:** 지금 틀에 가장 가깝다.

### (c) 알림톡 · 브랜드 메시지

- **알림톡:** 카카오가 미리 승인한 정보성 템플릿, 전화번호로(채널 친구가 아니어도), 딜러사 계약, 요금은 딜러사마다. **받는 길 없음.** 출처: https://kakaobusiness.gitbook.io/main/ad/infotalk
- **브랜드 메시지:** 채널 친구 + 마케팅 동의자에게 광고성 글, "(광고)" · 08:00~20:50 · 딜러사. 출처: https://kakaobusiness.gitbook.io/main/ad/brandmessage
- 친구톡은 2025-12-31 종료 · 브랜드 메시지로 대체(2차 출처만: https://inside.ampm.co.kr/insight/59098 · https://blog.bizgo.io/howto/alimtalk-friendtalk-difference/).
- **G9 판정:** 나중에 국내 번호 알림용으로는 가능. 받기에는 못 씀.

### (d) 카카오 로그인 · 카카오톡 메시지 API

- 카카오 문서: "두 제품 모두 사용자간 메시지 전송만 지원하며, 서비스가 사용자에게 메시지를 발송할 수 없습니다". 친구 메시지는 검수 필요 · 보내는 사람당 하루 100건 · 쌍당 20건.
  출처: https://developers.kakao.com/docs/ko/kakaotalk-message/common
- **G9 판정:** 못 씀.

### (e) 비공식 PC 카카오톡 매크로

- 카카오 운영 정책: 승인되지 않은 프로그램으로 카카오톡 프로토콜 · API 를 부르거나 그 위에 봇 · 매크로를 만들면 그 사용자의 카카오톡 서비스 전체를 일시 · **영구 제한**할 수 있음. Telegram 의 MTProto 와 달리 카카오에는 공식 사용자 계정 API 가 없다. CRM 은 Telegram 에서도 화면 긁기를 버렸다(`docs/TELEGRAM_CHANNEL_REVIEW.md`).
  출처: https://talksafety.kakao.com/policy/stability/abnormalusage
- **G9 판정:** 쓰지 않음.

### (a) · (b) · (c) 공통 조건

- **비즈니스 인증 채널:** 법인은 사업자등록증 + 대표자 휴대폰 본인 확인, 직원이 신청하면 사업자등록증 + 본인 카카오 인증서. 인증 전에는 사용자에게 '인증되지 않은 비즈니스' 경고.
  출처: https://kakaobusiness.gitbook.io/main/channel/start

### 해외 고객

- 카카오톡은 국내 점유율 약 90%, 18개 언어 · 130여 나라에서 쓸 수 있음(https://en.wikipedia.org/wiki/KakaoTalk). 카카오는 국내 MAU 만 공개(2024년 2분기 4,893만, https://www.kakaocorp.com/page/detail/11175). G9 수출 시장 수치는 찾지 못함 → 카카오는 **국내 쪽 상대**에게 주로 의미가 있다고 추정.

---

## 2. CRM 에 붙인다면 (상담톡 기준)

| CRM 부분 | 지금 | 카카오에 필요한 것 |
| --- | --- | --- |
| 메시지 로그 | `crm_messages.channel` 은 자유 글자, `UNIQUE(channel, external_id)` | `channel='kakao'` — 표는 그대로 |
| 고객 신원 | 신원 종류 CHECK 가 wa_* · tg_* 만, 고객 번호 앞자리 `CWA-` · `CTG-` | 마이그레이션으로 `kakao_user_key`(상담톡) 또는 `kakao_bot_user_key` · `kakao_pf_user_key`(챗봇) 추가, 앞자리 `CKK-` 같은 새 접두어와 관리 화면의 접두어 검사 |
| 받는 곳 | Telegram 수신기: 비밀값만 들고 토큰은 모름, SHA-256 비교(`timingSafeEqual`), 본문 · id 를 로그에 안 남김. 중계(Caddy) 경로, URL 에 비밀이 실릴 수 있어 접속 로그 끔. 포트 8790~8794 사용 중 | `/webhooks/kakao` → 127.0.0.1:8795. (a)는 고정 사용자 헤더를 같은 방식으로 검사, (b)는 채널톡 웹훅 인증이 문서에 없어 비밀 URL 경로. 먼저 저장하고 5초 안에 응답(Telegram 수신기와 같음). (a)는 응답이 SkillResponse 2.0 = 고객에게 보이는 자동 답 |
| 승인 뒤 발송 | `routing_key: dispatch.${channel}` · 초안 관문(`messages/gates.ts`) | 카카오 발송기 — 기본 꺼짐(예: `KAKAO_SEND_ENABLED`), 보내기 직전 동의 · 관문 다시 확인. (b)는 세션이 열려 있을 때만, (a)는 이벤트 API · 친구만 · 광고 규칙(차량 제시는 고객 요청에 대한 1회성 답이 아니면 광고로 볼 가능성). 경매장 사진은 어떤 길로도 안 나감(AUTO AUCTION ANALYSIS 규칙) |
| 비밀값 | 토큰은 사람이 VM 에서만 넣고 로그에 없음 | 카카오 REST API 키(`KakaoAK`) · 딜러사 키는 `sudo g9crm cred set kakao` 로만. 챗봇 `callbackUrl` 은 콜백 토큰을 담으니 절대 로그에 안 남김(Telegram 파일 URL 과 같은 규칙) |
| 외부 LLM 사본 | Claude 로는 `redactForLabeling` 결과만 | §4 의 가리기 보완이 먼저(0.12.9 에서 고침) |
| ERP 바이어 | 바이어 레코드의 `messenger` 는 자유 글자 한 칸, ERP 규정 · 설계에 카카오 언급 없음 | 카카오 ID 는 `messenger` 로. (a) · (b)의 사용자 키는 전화번호가 없어 자동으로 바이어와 잇지 못함 → 손으로 잇거나, (b)의 동의 전화번호로(상담 끝나면 지워야 함) |

---

## 3. 비용 · 위험

- **돈:** 상담톡(채널톡 SaaS) 고객 1명 · 1일 80원 + 딜러사 요금제(미확인). 챗봇 받기는 무료로 보이나 먼저 보내기는 건당 15원.
- **계약 · 개인정보:** 딜러사 처리 위탁 계약 · 개인정보 처리방침 갱신 · 첫 메시지 보관 안내(외국 고객에게 어느 언어인지 미확인).
- **잃는 것:** 상담톡을 켜면 카카오 관리자센터 1:1 기록 · 메모를 못 봄 → 먼저 백업.
- **운영:** 상담톡은 고객이 먼저 써야 하고 세션이 끝나면 못 씀 — WhatsApp 24시간 창과 비슷한 제약.

---

## 4. 검토 중 찾은 가리기 빈틈 — 키트 0.12.9 에서 고침

- **어디:** `packages/agent/src/privacy.ts` — 전화 라벨에 kakao · 카톡 없음, 프로필 링크에 `open.kakao.com` · `pf.kakao.com` 없음, 메신저 라벨에 kakao · kakaotalk · 카톡 · 카카오톡 없음.
- **0.12.8 에서 그대로 통과하던 예:** "my kakao id: kimdealer77", "카톡 아이디 kimdealer77", "kakaotalk: kim_dealer", "open.kakao.com/o/…", "pf.kakao.com/_…".
- **0.12.9:** 위 라벨 · 링크(`open.kakao.com` · `pf.kakao.com` · `qr.kakao.com`)를 더하고, 메신저 라벨 뒤의 "id · ID · 아이디"를 라벨의 일부로 봄 → "카톡 아이디: [HANDLE]", "카톡: [PHONE]". "카톡으로 사진 주세요" 같은 낱말은 그대로(`packages/agent/test/privacy.test.ts`).

---

## 5. 권장 순서

1. **Q186 — 카카오로 연락하는 상대가 누구인지 먼저.** 국내 딜러 · 포워더 · 국내 거주 바이어 등. 이 검토는 만들기 요청이 아니다.
2. **필요하면 (b) 상담톡 — 웹훅이 공개된 딜러사(확인된 곳은 채널톡).** 직원은 딜러사 화면에서 답(지금 Telegram Web 쓰듯), CRM 은 양방향을 받아 적고 고객 등록 · 메시지 로그 · 분류 · 문의 묶기. 첫 키트는 **받기만**, 발송은 꺼짐. 승인된 초안은 세션이 열려 있을 때만 딜러사 API 로(Q187).
3. **더 싼 길 (a):** 문의 접수만 하는 챗봇 — 받기 무료 · 자동 접수 답, 늦은 답은 이벤트 API 15원 · 채널 친구만.
4. **(c)** 는 나중에 국내 번호 알림용. **(d) · (e)** 는 쓰지 않음.
5. 비용 · 위탁 계약 · 관리자센터 기록 포기를 받아들일지(Q188).

| 확인 사항 | 선택지 | 기본값 |
| --- | --- | --- |
| Q186 카카오로 연락하는 상대 · 만들지 여부 | 가) 국내 상대가 있음 → (b) 받기 전용 키트 · 나) 해외 바이어도 카카오 → (b) + 발송 · 다) 지금은 안 만듦 | 다) — 상대 확인 전까지 |
| Q187 길 | 가) 상담톡(채널톡 등 웹훅 공개 딜러사) · 나) 오픈빌더 챗봇(접수 전용) · 다) 둘 다 | 가) |
| Q188 비용 · 개인정보 · 기록 | 가) 고객 1명 1일 80원 + 위탁 계약 + 관리자센터 1:1 기록 백업 뒤 포기 수용 · 나) 수용 안 함 | 결정 전에는 만들지 않음 |

---

## 6. 확인하지 못한 것

- 상담톡 세션이 조용해서 끝나는 시간.
- 채널톡 웹훅의 인증 방식(서명 · 비밀값).
- 채널톡 Open API 의 사용자 대화 발송 호출(옛 쪽은 폐기, api-doc.channel.io 는 읽지 못함)과 요금제 가격.
- 카카오가 `*.run.app` 스킬 주소를 받는지, 이벤트 API 의 "스킬 서버 IP 가 앱 설정과 같아야 함"이 VM 의 Cloud NAT 나가는 주소에 뜻하는 것.
- 스킬이 빈 답을 할 수 있는지, 사진 · 파일이 스킬에 오는지.
- 알림톡 · 브랜드 메시지를 해외(+국가 번호) 번호로 보낼 수 있는지.
- 아프리카 · 중앙아시아 · 중동의 카카오 이용률 · 해외 MAU.
- 친구톡 종료일(2차 출처만), 콜백 유효 시간(공식 쪽에 5분 · 1분이 함께).
- 외국 고객에게 상담톡 필수 안내를 어느 언어로 하는지.

---

## 7. 받기 전용 수신기 (2026-11-29 추가)

소유자 요청 "현재 CRM telegram && whatsapp 방식 검토 > Kakaotalk webhook 실행 요청"에 따라, Telegram 수신기(`telegram/webhook-server.ts`)와 같은 틀의 **수신기만** 만들었다. 워커 · 고객 등록 · 화면 · 발송은 없다(Q186~Q188 과 딜러사가 정해진 뒤).

| 항목 | 내용 |
| --- | --- |
| 명령 · 서비스 | `crm kakao-webhook` · `g9-crm-kakao-webhook`(127.0.0.1:8795, 자기 uid) · caddy `/webhooks/kakao` |
| 비밀 값 | `sudo g9crm cred set kakao` 가 만들고 한 번 보여 줌 — 보내는 쪽이 `X-Kakao-Webhook-Secret` 헤더 **또는** 주소의 `?token=` 중 한 곳에만 실어 보냄(SHA-256 · `timingSafeEqual`). 딜러사의 실제 인증 방식은 미확인(§6)이라 둘 다 받음 |
| 저장 | 마이그레이션 `031_kakao_inbox` — `crm_kakao_inbox` 에 본문 원본. 중복 키는 본문 바이트의 SHA-256(이벤트 형식이 정해지지 않았으므로). DB 계정 `crm_kakao_ingest` 는 넣기 · 번호 읽기만 |
| 응답 | 언제나 text/plain — 오픈빌더 스킬 서버((a))로는 쓸 수 없음(스킬은 고객에게 보이는 JSON 답이 필요) |
| 로그 | 방법 · 상태 · 바이트 수 · 수신함 번호뿐 — 본문 · 비밀 값 · 주소의 물음표 뒤 · 사용자 키 없음 |
| 남은 일 | 딜러사 결정 → 이벤트 형식에 맞춘 워커(`crm_kakao_inbox` → 고객 `CKK-` · 메시지 로그 `channel='kakao'` · 분류 · 문의) → 화면 → 발송 |
