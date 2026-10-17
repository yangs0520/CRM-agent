# WhatsApp Business 계정 · 웹훅 진행 방안 검토

| 항목 | 내용 |
| --- | --- |
| 문서 | WHATSAPP_ONBOARDING_REVIEW 1.3 (2026-10-14) — 1.3: 3번에 유효한 OAuth 리디렉션 URI · HTTPS 적용을 더함(사용자가 개발자 계정 가입 뒤 첨부한 Meta 문서 *Facebook Login for the Web with the JavaScript SDK* 와 Embedded Signup 구현 안내를 맞춰 봄, 키트 0.8.1). 1.2 (2026-10-13): 키트 0.8.0 으로 만듦(명령 이름 · 순서를 실제대로, PRD §3 D23). 1.1: 1.0(2026-10-12, 사용자 요청 "Whatsapp buisness 계정과 webhook 진행 방안 검토")에 §7 을 더하고 §0 · §4 · §5 를 고침. 1.1 의 요청(원문 그대로): "whatsApp business계정 가입 완료>URL확인 요청: https://web.whatsapp.com/" · "APP script URL 사용 검토" |
| 근거 | 사용자 결정 PRD §3 D12(개인용 → Business 앱 → 공존, 과거 대화 가져오기, Meta 정책 따름), Q28(2026-10-13 P1 진행 결정) · Q29 · Q53, 키트 0.7.0 의 받기 전용 웹훅, Meta 개발자 문서(2026-10 검색으로 확인 — 이 작업 환경에서는 developers.facebook.com 을 직접 열 수 없어 검색 결과의 Meta 페이지 요약으로 확인). 1.1 은 조사 4건 · 검증 3건(2026-10-13)을 더함. 검증 때는 검색 한도가 끝나 날짜가 붙은 Meta · Google 사실 일부를 다시 확인하지 못했고, 그런 곳에는 '재확인 못 함' 을 적음 |
| 등급 | 내부 매입 검토용 — 외부 공유 금지 |

## 0. 결론

| # | 결론 |
| --- | --- |
| 1 | **번호 연결은 공존(Coexistence) 그대로.** +82 번호도 이제 공존이 됩니다(Meta 변경 기록 — 한국 · 일본 · 호주 · EU 등 추가, 2026-04-15 나이지리아 · 남아공까지). D12 결정을 바꿀 이유가 없습니다 |
| 2 | **연결 방법은 G9 자체 Meta 앱의 Embedded Signup v4(P1) — 2026-10-13 사용자 결정으로 진행.** 자기 사업용 직접 개발자는 App Review · 고급 접근이 필요 없고, 앱이 개발 모드일 때는 앱 역할(관리자)이 있는 사람에게 권한이 보입니다. Meta 의 공존 안내는 Tech Provider 를 전제로 적혀 있어 첫 시도에서 막힐 수 있습니다. 막히면 Tech Provider 정식 등록(P2) 또는 공존을 지원하는 파트너(P3) — 그때 사용자 결정 |
| 3 | **웹훅 주소(2026-10-13 고침): Apps Script URL 은 쓰지 않습니다(§7.2).** 서명(`X-Hub-Signature-256`)을 확인할 수 없기 때문입니다. **W2′ 로 결정(2026-10-13 사용자: 도메인 없음 → W2, 키트 0.8.0)** — Cloud Run `*.run.app` 이 받은 요청을 그대로 CRM VM 의 내부 IP 로 넘깁니다. 도메인 · 공개 IP 가 필요 없고, 서명 확인은 지금 수신기가 그대로 합니다. G9 에 이미 도메인이 있으면 W1(도메인 + CRM VM)도 됩니다 |
| 4 | **2026-10 에 바뀐 것 4가지:** Embedded Signup v2 · v3 는 **2026-10-15 종료**(v4 만), 2026-10-01 요금 개편(서비스 메시지도 번호당 월 1,000건을 넘으면 과금 · 24시간 창 안 유틸리티도 과금), 결제 수단이 없으면 서비스 메시지 전달 중단, Tech Provider 의 접근 확인(Access Verification) 폐지 |
| 5 | **CRM 쪽 일(키트 0.8.0 으로 만듦, §7.5):** W2′ 배포 · 방화벽, 웹훅 '확인 전용' 시작(앱 시크릿 · 확인 토큰만), 공존 연결 페이지(ES v4) · 코드 교환 · `subscribed_apps`, 연락처 · 이력 동기화 명령(웹훅이 실제로 온 뒤에만 실행), `smb_app_state_sync` · `account_update` 처리, `/privacy` 페이지, 웹훅 전용 DB 역할 `crm_wa_ingest` · 비밀 파일 나누기. 발송기는 그대로 꺼 둠 |
| 6 | **진행 순서 고침(2026-10-13, §7.4):** 1.0 의 순서대로 하면 과거 대화(한 번만 받을 수 있음)를 잃을 수 있었습니다. `cred set wa` 의 번호 ID · WABA ID · 토큰은 연결한 뒤에야 생기고, 이력 동기화는 웹훅이 받을 준비가 된 뒤에 불러야 합니다. §5 를 고친 순서로 바꿨습니다 |
| 7 | **https://web.whatsapp.com/ 은 연결 · 웹훅을 설정하는 곳이 아닙니다(§7.1).** 휴대폰 앱의 '연결된 기기' 화면입니다. 직원이 PC 에서 읽고 답하는 데는 계속 쓰고, 공존 연결 뒤에 다시 연결합니다 |

## 1. 지금 CRM 에 있는 것 · 없는 것

| 항목 | 상태 |
| --- | --- |
| 받기 웹훅 서버(`crm wa-webhook`) | **있음, 꺼짐.** 서명(`X-Hub-Signature-256`, 앱 시크릿 교체 지원) · 확인 토큰 · WABA · 전화번호 ID 확인 → 수신함 → worker(고객 등록 · 메시지 로그 · 분류 · 24시간 창 · 수신 거부 · 문의 묶음). `WEBHOOK_HOST` 를 주면 고정 IP · 443 · caddy 로 열림(cloud/README 10장) |
| 공존 웹훅 필드 | `messages` · `smb_message_echoes`(담당자 휴대폰 답장 → `echo`) · `history`(과거 대화 → 출처 `history`) · `user_id_update`(BSUID) 처리. **`smb_app_state_sync`(Business 앱 연락처) · `account_update`(연결 해제 등)는 아직 무시** |
| 기록 · 연락처 동기화 호출 | **없음.** 공존 연결 직후 CRM 이 `POST /<전화번호 ID>/smb_app_data` 를 `sync_type` `smb_app_state_sync` · `history` 로 불러야 이력이 웹훅으로 옴. `history` 는 한 번만 가능(다시 하려면 연결 해제 후 재연결) |
| 공존 연결 페이지(Embedded Signup v4) | **없음** |
| 과거 대화 파일 가져오기 | 있음(`crm messages import-export`, D12) — 공존 이력 전에도 씀 |
| 발송기 | 없음(`WA_SEND_ENABLED=false`). 발송은 승인 뒤만(Q24) |

## 2. 2026-10 에 확인한 Meta 사실

| 사실 | G9 에 미치는 영향 |
| --- | --- |
| 공존 지원 국가에 한국 추가(변경 기록). 2026-04-15 나이지리아 · 남아공 추가로 제외 국가가 사실상 없어짐(제3자 자료: 2025-11 한국 등 지원, 2026-05 전 국가) | +82 번호를 Business 앱에 둔 채 Cloud API 를 붙일 수 있음 — Q28 의 "+82 가능 여부" 의문 해소 |
| 공존은 Embedded Signup(`featureType: whatsapp_business_app_onboarding`)으로 연결. 기존 Business 앱 계정이 Cloud API 와 함께 쓰는 계정으로 바뀌어 공유됨. 필요한 웹훅: `account_update` · `history` · `smb_app_state_sync` · `smb_message_echoes` | CRM 이 네 필드를 받아야 함(둘은 이미 처리) |
| 이력 동기화: `smb_app_data` `sync_type: history` — **한 번만**, 단계별로 옴(0~1일 · 1~90일 · 90~180일). 공유를 거절하면 `history` 웹훅에 오류 2593109 | 연결 직후 한 번 부르는 명령이 필요. 최대 180일 이력이 메시지 로그로 들어옴(문의 · METHOD 3 은 만들지 않음, D12) |
| Embedded Signup **v2 · v3 는 2026-10-15 종료**(공개 미리보기 포함), v4 는 2025-10-08 부터 | 만들 연결 페이지는 v4 로만 |
| 직접 개발자(자기 사업용)는 고급 접근 · App Review 불필요. 앱이 **개발 모드**이면 관리자 · 개발자 · 테스터 역할이 있는 사람에게 권한이 연결 화면에 보이고, 공개 모드에서는 App Review 를 통과한 권한만 보임 | P1: 개발 모드에서 G9 관리자가 자기 번호를 연결 → 그 뒤 공개 전환. Meta 가 공존 연결을 Tech Provider 에게만 허용하면 첫 시도에서 오류로 드러남 |
| Tech Provider: 비즈니스 인증 + App Review(앱에서 보낸 메시지가 WhatsApp 에 도착하는 영상 · 템플릿을 만드는 영상) — `whatsapp_business_messaging` · `whatsapp_business_management` 고급 접근. **접근 확인은 더 이상 필요 없음** | P2 는 발송 기능이 있어야 영상을 찍을 수 있음 → 발송기와 함께 |
| 일부 웹훅은 앱이 개발 모드면 오지 않음 — 운영 전 공개(Live) 전환 | 공개 전환에 앱 기본 설정(개인정보처리방침 URL · 아이콘 · 분류)이 필요 → 웹훅과 같은 주소에 `/privacy`(키트 0.8.0) |
| **요금(2026-10-01 부터):** 서비스 메시지(24시간 창 안 자유 답장)는 번호당 월 1,000건 무료, 1,001건째부터 그 나라 유틸리티 요금(대량 할인 없음). 창 안에서 보낸 유틸리티 템플릿도 건당 과금. 무료 진입 창(광고 클릭 등)은 그대로 무료. 요금은 분기 첫날에만 바뀜 | 받기는 무료, 휴대폰 앱 답장(echo)은 API 과금이 아님. G9 규모의 CRM 발송은 대부분 무료 한도 안 — 마케팅 템플릿(창 밖 제안)은 수신자 국가별 건당 |
| 결제 수단(Billing Hub)이 2026-09-30 까지 없으면 직접 연동 업체 · 파트너는 2026-10-01 부터 **서비스 메시지 전달이 중단** | 연결 직후 결제 수단 등록을 순서에 넣음 |
| 웹훅 실패 시 Meta 는 최대 7일 다시 보냄(중복 가능) | 이미 대비됨(수신함 해시 · wamid 유일, D12) |

## 3. 번호 연결 경로

| | P1 G9 자체 앱 · ES v4 (진행) | P2 G9 가 Tech Provider | P3 공존 지원 파트너(BSP) | P4 새 번호(공존 없음) |
| --- | --- | --- | --- | --- |
| 방법 | G9 Meta 앱(개발 모드)에서 관리자가 연결 페이지로 자기 Business 앱 번호를 연결 → 공개 전환 | 비즈니스 인증 + App Review(영상 2개) 뒤 같은 연결 | 파트너의 연결 화면으로 연결, 웹훅은 파트너를 거쳐 오거나 G9 앱으로 | 다른 번호를 Cloud API 에 바로 등록, 지금 번호는 휴대폰 앱에만 |
| 필요 | 비즈니스 포트폴리오, 앱, Facebook Login for Business 구성(설정 ID), 공개 HTTPS 주소(W2′ 의 run.app 또는 도메인) | P1 + App Review(발송 · 템플릿 기능 필요) | 파트너 계약 · 월 수수료 | 새 번호, 고객에게 새 번호 안내 |
| 기간 | 며칠(비즈니스 인증 · 키트 0.8.0 이 길이를 정함) | 몇 주(App Review) | 며칠 | 며칠 |
| 데이터 경로 | Meta → G9 (공식 API만) | Meta → G9 | Meta → 파트너 → G9 (제3자가 메시지를 봄) | Meta → G9 |
| 위험 | Meta 가 공존 연결을 Tech Provider 에게만 허용하면 실패 → P2 · P3 | 시간 | 원칙("Meta 는 공식 API 만", D12) · 비용 · 웹훅 서명 방식이 달라 CRM 수정 필요 | 대화가 둘로 나뉨, D12 결정과 다름 |
| 권장 | **진행(2026-10-13 사용자 결정)** | P1 실패 시(발송기와 함께) | P1 실패 · 급할 때 | 권장하지 않음 |

## 4. 웹훅 주소

2026-10-13 고침: W2′ 를 더해 기본값으로 바꿨습니다. Apps Script(W3)와 그 밖의 방안은 §7.2 · §7.3 에 있습니다.

| | **W2′ Cloud Run 통과 전달 (결정 · 0.8.0)** | W1 도메인 + CRM VM | W2 Cloud Run 수신 → 버킷 → VM |
| --- | --- | --- | --- |
| 만드는 법 | Cloud Run(서울)에 작은 전달 컨테이너를 올립니다. 받은 요청을 Direct VPC egress 로 CRM VM 내부 IP 의 caddy(새 내부 포트)에 넘기고, caddy 가 127.0.0.1:8790 수신기로 넘깁니다. 방화벽은 Cloud Run 쪽에서 오는 그 포트만 엽니다. 키트 0.8.0 | 키트에 있음: `WEBHOOK_HOST=<도메인> bash bootstrap.sh` → 고정 IP · 443 · caddy · 자동 인증서 → DNS A 레코드 | Cloud Run 에 새 수신기(서명 확인) → 비공개 버킷에 본문 저장 → VM 이 가져감(새로 만들어야 함) |
| 공개 주소 | `https://<서비스>-<프로젝트 번호>.asia-northeast3.run.app`(Google 관리 인증서) | `https://<도메인>` | run.app |
| 서명 확인 | 지금 수신기 그대로(본문과 `X-Hub-Signature-256` 을 바꾸지 않고 넘김) | 지금 수신기 그대로 | Cloud Run 에서 새로(앱 시크릿을 Secret Manager 에도 둠) |
| CRM VM 의 공개 IP | **없음**(지금처럼 Cloud NAT 로 나가기만) | 있음 — 443 이 인터넷에 열림 | 없음 |
| 원문 경로 | Cloud Run 은 저장하지 않고 넘기기만 → VM DB | VM DB | 버킷을 거침 — 직원 요청 버킷과 나눠야 함 |
| 비용(대략) | 약 0원(Cloud Run 무료 한도 안) | 연 약 8만 원(도메인 약 US$10.5 + 고정 IP 약 US$44) | 월 0 ~ 약 3,000원(버킷 조회 포함) |
| 코드 | S ~ M(전달 컨테이너 · 배포 명령 · 내부 포트 · 방화벽) | 수신기는 그대로. 연결 페이지 · `/privacy` 경로는 0.8.0 | M ~ L |
| 먼저 확인할 것 | Meta 'Verify and save' 가 run.app 주소를 받는지(§5 의 5번이 그 시험 — 안 되면 W1). 프로젝트 조직 정책이 공개 호출(allUsers)을 막으면 W1 | A 레코드는 'DNS only'(Cloudflare 의 주황 구름 끄기), DNS 가 퍼진 뒤 `sudo systemctl restart caddy` | — |
| 권장 | **결정(2026-10-13)** | G9 에 이미 도메인이 있을 때(하위 도메인 `wa.<회사 도메인>` 은 구입 불필요) | 권하지 않음 |

## 5. 진행 순서 (2026-10-13 고침)

1.0 의 순서(`cred set wa` → 연결 → 동기화 → 마지막에 콜백 URL · 필드 구독)는 쓰지 않습니다. 고친 이유는 §7.4 에 있습니다. 아래는 P1 · W2′ 기준입니다. W1 이면 3번만 달라집니다.

| # | 할 일 | 어디서 | 누가 | 확인 |
| --- | --- | --- | --- | --- |
| 0 | 휴대폰: 중요한 대화를 **대화 내보내기**로 백업 → 같은 휴대폰에서 **WhatsApp Business 앱**(2.24.17 이상)으로 번호 옮기기. **2026-10-13 사용자: 가입 완료.** 이제 Business 앱을 평소대로 1:1 대화에 씁니다(파트너 안내 약 7일 — Meta 공식 기준은 아님). 번호를 지웠다 다시 등록하지 않습니다(활동 기록이 처음부터) | 휴대폰 | 사용자 | Business 앱에서 기존 대화가 보임 |
| 1 | Meta **비즈니스 포트폴리오** 만들기 → **비즈니스 인증**(사업자등록증 · 주소. 확인은 전화 · SMS · WhatsApp · 이메일(회사 도메인 주소) · 도메인 중 하나). 연결 · 받기의 선행 조건은 아니라서 나머지와 **함께** 진행 | https://business.facebook.com | 사용자 | 설정에 "인증됨"(며칠 걸릴 수 있음) |
| 2 | **CRM 키트 0.8.0** 설치: `WEBHOOK_MODE=cloudrun` 을 붙여 bootstrap(cloud/README 9 · 10장) | Cloud Shell | 사용자 | `== 완료 — v0.8.0 crm-ok mq-ok` · `Meta 콜백 URL: https://g9-crm-wa-relay-….run.app/webhooks/whatsapp` |
| 3 | Meta **개발자 앱** 만들기: 유형 Business, WhatsApp 사용 사례, 포트폴리오 연결 → Facebook 로그인(비즈니스) › 설정: 클라이언트 OAuth 로그인 · 웹 OAuth 로그인 · HTTPS 적용 · **JavaScript SDK로 로그인 '예'**, **유효한 OAuth 리디렉션 URI** `https://<주소>/` · **JavaScript SDK 허용 도메인** `https://<주소>`(2번에서 나온 run.app 주소 — 1.3: 둘 다 있어야 Meta 가 연결 결과를 돌려줌) → 구성 만들기: **WhatsApp Embedded Signup**(권한 `whatsapp_business_management` · `whatsapp_business_messaging` · `business_management`) | https://developers.facebook.com/apps | 사용자 | 앱 ID · 앱 시크릿(기본 설정) · 설정 ID(구성) |
| 4 | VM: `sudo g9crm cred set wa-hook`(3번의 앱 시크릿 · 직접 정한 확인 토큰 2개만) → 수신기가 '연결 전' 모드로 켜짐 → `sudo g9crm wa app <앱 ID> <설정 ID>` → `sudo g9crm privacy`(회사 이름 · 연락 이메일 → `/privacy`) → 개발자 앱 기본 설정에 개인정보처리방침 `https://<주소>/privacy` · 앱 도메인 · 아이콘 · 분류. **W1** 이면 그 전에 도메인 → A 레코드(DNS only) → DNS 가 퍼지면 `sudo systemctl restart caddy` | VM · 개발자 앱 | 사용자 | `cred set wa-hook` 전에는 `https://<주소>/webhooks/whatsapp` 이 502(수신기 꺼짐)가 정상, 그 뒤 맨 GET 이 403 |
| 5 | 같은 앱 › WhatsApp › 구성: 콜백 URL `https://<주소>/webhooks/whatsapp` · 확인 토큰 → **Verify and save** → 필드 구독 `messages` · `smb_message_echoes` · `history` · `smb_app_state_sync` · `account_update` · `user_id_update` | https://developers.facebook.com/apps | 사용자 | 'Verify and save' 성공 — W2′ 의 run.app 수락 시험이기도 함(안 되면 W1) |
| 6 | 앱을 **개발 모드**로 둔 채 `sudo g9crm wa connect` 가 보여 주는 1회용 주소를 PC 브라우저에서 엶 → "기존 WhatsApp Business 앱 연결" → Business 앱에 온 Facebook Business 메시지에서 연결 · **이력 공유 동의** → 코드 입력(또는 QR) | 연결 페이지 · 휴대폰 | 사용자 | 연결 완료 화면. **이때부터 24시간** 안에 9번까지. 권한 · 자격 오류면 P2 · P3 결정(Q28) |
| 7 | 코드 교환(자동): 연결 페이지가 받은 WABA ID · 전화번호 ID · 코드를 VM 이 받아 비즈니스 토큰으로 바꾸고 저장 → 수신기 · worker 를 '전체' 모드로 다시 시작 → `POST /<WABA ID>/subscribed_apps` | CRM | CRM | `sudo g9crm wa status` — 번호 · WABA · 앱 구독 OK. 값은 화면 · 로그에 안 나옴 |
| 8 | 웹훅 도착 확인: 다른 휴대폰에서 G9 번호로 메시지 1건 → 메시지 로그에 실시간으로. 안 오면 앱을 **공개(Live)** 로 바꾸고 다시(개발 모드에서 안 오는 웹훅이 있다는 보고 — 재확인 못 함) | 휴대폰 · 화면 | 사용자 | 메시지 로그에 그 메시지 |
| 9 | 연락처 · 이력 동기화(한 번만): `sudo g9crm wa sync` — 연락처 → 이력. 웹훅이 한 건도 오지 않았으면 명령이 실행을 거부함 | VM | 사용자(명령 한 줄) | 메시지 로그에 출처 `history`(최대 180일, 단계별로 옴) |
| 10 | WhatsApp Manager → **결제 수단 등록(Q71)** · 번호 · 표시 이름 확인 | https://business.facebook.com/wa/manage/home/ | 사용자 | 결제 수단 "활성" |
| 11 | PC 의 **WhatsApp Web 다시 연결**(공존 연결 순간 연결된 기기가 모두 풀림). Windows 용 WhatsApp 앱은 공존을 지원하지 않으므로 브라우저로 | https://web.whatsapp.com/ | 사용자 | 직원 답장이 메시지 로그에 담당자 답장(`echo`)으로 |
| 12 | 앱 **공개(Live)** 전환(8번에서 안 했으면) | https://developers.facebook.com/apps | 사용자 | 앱 모드 "Live" |
| 13 | (나중) 템플릿 승인 · 발송기 · 승인 흐름 — 정보통신망법 제50조 확인(Q29) 뒤 | — | 사용자 · Claude | — |

## 6. 원칙 확인

| 원칙 | 이 방안 |
| --- | --- |
| Meta 는 공식 API 만 | P1 · P2 는 Meta → G9 직접. P3 은 예외(사용자 결정 필요). 비공식 WhatsApp Web 자동화 도구는 쓰지 않음(§7.1) |
| 비밀 값 | 앱 시크릿 · 토큰 · 확인 토큰은 VM root 파일(`cred set wa-hook` · 코드 교환), 화면 · 로그 · 저장소에 없음. 연결 페이지는 앱 ID · 설정 ID(공개 값)만 담고, 코드 교환은 1회용 주소로만. W2′ 의 Cloud Run 에는 비밀 값이 없음 |
| 고객 원문 | Cloud Run(W2′)은 저장하지 않고 넘기기만, 원문은 VM DB 에만. 버킷 · Apps Script 를 거치지 않음 |
| 과거 대화 | CRM DB 와 비공개 작업 공간에만, 저장소에 넣지 않음(D12) |
| 발송 | 꺼 둔 채로 받기만 — 발송은 승인 뒤만(Q24) |

## 7. 2026-10-13 추가 검토

사용자 답(원문 그대로): Q28 "whatsApp business계정 가입 완료>URL확인 요청: https://web.whatsapp.com/" · Q53 "APP script URL 사용 검토" · Q71~Q76 "확인>ERP연동 예정" · Q78 "확인".

### 7.1 https://web.whatsapp.com/ 은 무엇인가

| 항목 | 내용 | 확인 정도 |
| --- | --- | --- |
| 정체 | WhatsApp Web — 휴대폰 계정에 붙는 '연결된 기기'(휴대폰 + 최대 4대, QR 이나 코드로 연결). 휴대폰을 14일 넘게 쓰지 않으면 로그아웃 | 높음 |
| 연결 · 웹훅 설정 | 여기서 하지 않음. 번호 연결은 Embedded Signup(개발자 앱 · 연결 페이지), 웹훅은 개발자 앱의 WhatsApp › 구성에서 | 높음 |
| CRM 이 쓸 수 있나 | 없음. 공식 API 가 없고, 프로그램으로 쓰는 공식 길은 Cloud API + 웹훅뿐 | 높음 |
| 비공식 도구(whatsapp-web.js · Baileys 등) | WhatsApp 약관이 비공식 클라이언트 · 자동화를 금지 — 계정 정지 위험이 공존으로 연결할 바로 그 번호에 걸림. **쓰지 않음** | 높음 ~ 중간 |
| 공존 연결 뒤 | 연결하는 순간 연결된 기기가 모두 풀림 → 브라우저의 WhatsApp Web 은 다시 연결. **Windows 용 WhatsApp 앱 · WearOS 는 미지원** — 거기서 보낸 답장은 웹훅으로 오지 않아 CRM 에 남지 않음 | 중간(Meta 페이지 요약 · 재확인 못 함) |
| 공존 뒤 제한 | 사라지는 메시지 · 한 번 보기 · 실시간 위치 꺼짐, 브로드캐스트 목록 읽기 전용, 그룹은 동기화 안 됨, 처리량 초당 20건, Business 앱을 약 13 ~ 14일마다 열어야 연결 유지 | 중간(파트너 자료 · 재확인 못 함) |
| "가입 완료" 의 위치 | 휴대폰의 Business 앱 가입 = §5 의 0번 끝. Meta 쪽(비즈니스 포트폴리오 · 개발자 앱)은 따로 만들어야 함(§5 의 1 · 4번). WABA ID · 전화번호 ID 는 연결(6번)할 때 Meta 가 돌려주므로 미리 찾을 필요 없음 | 높음(저장소 · Meta 페이지 요약) |

**다음에 열 주소(순서대로).** ① https://business.facebook.com — 비즈니스 포트폴리오 · 비즈니스 인증 ② https://developers.facebook.com/apps — 개발자 앱 · 기본 설정 · Embedded Signup 구성(키트 0.8.0 의 웹훅 주소가 생긴 뒤) ③ https://business.facebook.com/wa/manage/home/ — 연결 뒤 번호 · 결제 수단 ④ https://web.whatsapp.com/ — 연결 뒤 PC 다시 연결.

### 7.2 Apps Script URL 을 웹훅으로 — 판정: 쓰지 않음

| 항목 | 판정 | 근거 | 확인 정도 |
| --- | --- | --- | --- |
| 서명 확인(`X-Hub-Signature-256`) | **불가** | `doPost(e)` 의 이벤트 객체에 요청 헤더가 없음(2017년부터 열린 기능 요청). 지금 수신기는 서명이 없거나 틀린 본문을 401 로 거부함. Apps Script 로는 URL 안 비밀값뿐 — 주소가 새면 누구나 가짜 고객 메시지 · 가짜 수신 거부 · 고객 등록을 넣을 수 있음 | 높음 |
| 응답 코드 | 문제 | 텍스트 응답은 `script.googleusercontent.com` 으로 302. Meta 가 200 이 아니면 실패로 보고 최대 7일 다시 보냄(중복). 401 · 503 같은 코드를 정할 수 없어, 버킷 저장이 실패해도 200 이 나가면 그 이벤트는 사라짐 | 중간 — 'Verify and save' 실시험 전에는 모름 |
| 확인 요청(GET `hub.challenge`) | 불확실 | Meta 는 "200 + challenge 원문" 만 받음. 302 를 따라가는지 문서에 없음. Zoom · Smartsheet · Glide · Pipedrive · Stripe 는 302 를 거부 | 낮음 |
| 배포 · 권한 | 별도 프로젝트 필요 | 웹훅은 '모든 사용자(익명)' 배포여야 함. 지금 CRM 화면은 `access: MYSELF` 이고 `doGet` 이 직원 화면 · 고객 상태를 줌 → 같은 프로젝트는 불가. 익명 요청도 소유자 권한(비공개 버킷 쓰기)으로 실행됨. VM 은 `requests/<id>.json` 의 `actor` 를 승인자 목록으로만 확인하므로, 버킷에 쓸 수 있는 공개 구성 요소는 승인 요청을 위조할 수 있음 | 높음(저장소) |
| 할당량 | 경매 화면과 공유 | 할당량은 계정 단위(URL Fetch 하루 20,000 · 동시 실행 30 · 실행 6분, 개인 계정). 경매 웹 앱 2개(출품 리스트 · 경매 실시간)가 같은 계정(ariranginternational@gmail.com)에서 10초마다 버킷을 읽음 → 이력 동기화 때 몰리는 요청이 경매일의 경매 화면을 멈출 수 있음 | 높음(저장소), 수치는 재확인 못 함 |
| 지연 · SLA | 없음 | Google 은 웹 앱 지연 수치 · SLA 를 공개하지 않음 | 중간 |
| 개인정보 | 원칙과 다름 | 원문(번호 · 이름 · 대화, 이력 최대 180일)이 개인 Google 계정 실행 환경과 버킷을 거침. 지금 원칙은 "원문은 VM DB 밖으로 안 나감" | 높음(저장소) |
| 연결 페이지 · 방침 URL | 해결 안 됨 | ES 페이지는 허용 도메인에 등록한 HTTPS 주소에서 돌아야 함. Apps Script 페이지는 googleusercontent 샌드박스 iframe 이라 되는지 모름 | 추정 |

결론: **받기만은 될 수도 있지만, 서명을 확인할 수 없어 운영 웹훅으로 쓰지 않습니다.** 시험해 보더라도 경매 화면과 다른 Google 계정의 별도 프로젝트에서만 합니다. 도메인 없이 가는 길은 W2′(§4)입니다.

### 7.3 방안 비교 (요약)

| 방안 | 서명 확인 | 공개 IP | 비용(연) | 코드 | 판정 |
| --- | --- | --- | --- | --- | --- |
| **W2′** Cloud Run 통과 전달 → VM 내부 IP | 됨(지금 수신기) | 없음 | 약 0원 | S ~ M | **결정 · 0.8.0** — run.app 수락은 §5 의 5번에서 확인 |
| W1 도메인 + CRM VM(caddy) | 됨(지금 수신기) | 있음(443) | 약 8만 원(대부분 고정 IP) | 수신기는 0 | 도메인이 이미 있을 때. 0.8.0 의 보강(§7.5 의 7 · 8)을 먼저 |
| W2 Cloud Run 수신 → 버킷 → VM | 됨(새 코드) | 없음 | 약 0 ~ 4만 원 | M ~ L | 권하지 않음 — 원문이 버킷을 거침 |
| W3 Apps Script 중계 | **불가** | 없음 | 0 | M | **쓰지 않음**(§7.2) |
| W1′ DuckDNS · sslip.io · IP 인증서 · 터널 · API Gateway | 됨 ~ 불가 | 있음 / 없음 | 0 ~ | S ~ M | 권하지 않음 — 남의 무료 DNS · 공유 인증서 한도(sslip.io 는 2026-02 에 여러 번 소진, 2026-03-05 한도 상향)에 기댐, IP 주소 콜백은 Meta 가 받는지 모름, 터널은 시험용, API Gateway 는 서명을 확인하지 못하고 뒤에 서버가 또 필요 |

비용 근거: .com 도메인 연 약 US$10.5, 쓰는 고정 IP 시간당 약 US$0.005(연 약 US$44), 환율 약 1,520원 — 모두 재확인 못 함. Cloud Run 은 하루 수백 건이면 무료 한도 안(서울은 Tier 2 요금).

### 7.4 순서를 고친 이유

| 1.0 순서 | 문제 | 고침 |
| --- | --- | --- |
| 연결 전에 `cred set wa`(값 5개) | 전화번호 ID · WABA ID · 토큰은 연결 · 코드 교환 뒤에야 생김. 틀린 ID 를 넣으면 수신기가 서명된 본문을 200 'ignored' 로 버림 → Meta 는 다시 보내지 않음 | 연결 전에는 앱 시크릿 · 확인 토큰만(`cred set wa-hook`), ID · 토큰은 코드 교환이 저장. ID 가 없을 때 온 서명된 본문은 버리지 않고 수신함에 둠(0.8.0) |
| 이력 동기화 뒤에 콜백 URL · 필드 구독 · 공개 전환 | 연락처(`smb_app_state_sync`) · 이력(`history`)은 웹훅으로만 옴. 받을 곳이 없을 때 동기화하면 이력(한 번만)을 잃음 — 다시 하려면 연결 해제 후 재연결 | 콜백 URL · 필드 구독 → 연결 → `subscribed_apps` → 실제 메시지 1건 도착 확인(필요하면 공개 전환) → 그다음 동기화. 동기화 명령은 웹훅이 온 적이 없으면 거부 |
| 도메인 설정 직후 "403 이면 정상" | 수신기는 비밀 값 파일이 있어야 켜짐 → 그 전에는 caddy 가 502 | 502 는 정상, `cred set wa-hook` 뒤 403 |
| 앱 구독 누락 | 연결된 WABA 에 앱을 구독(`POST /<WABA ID>/subscribed_apps`)해야 그 번호의 웹훅이 옴 | 코드 교환 단계에서 자동 |

### 7.5 키트 0.8.0 작업 (2026-10-13 만듦 — 모두 들어감)

| # | 작업 | 크기 |
| --- | --- | --- |
| 1 | W2′ 배포: 전달 컨테이너(본문 · 헤더를 바꾸지 않고 `/webhooks/whatsapp` · `/privacy` · `/connect/<1회용>` 만 넘김, 그 밖은 404), bootstrap 의 `WEBHOOK_MODE=cloudrun`(Cloud Run 서비스 · Direct VPC egress · 공개 호출), VM caddy 의 내부 포트, 방화벽(우선순위 800, Cloud Run 쪽에서만 그 포트) | M |
| 2 | 수신기 '확인 전용' 시작: `cred set wa-hook`(앱 시크릿 · 확인 토큰), ID 가 없을 때 온 서명된 본문은 수신함에 보관 | S |
| 3 | 공존 연결 페이지(ES v4, `featureType: whatsapp_business_app_onboarding`) · `wa app` · `wa connect`(1회용 주소 · 30분) · 코드 교환 → `wa-ids.env` · `wa-token.env` 저장 · 다시 시작 · `subscribed_apps` | M |
| 4 | `wa sync`(연락처 → 이력, 웹훅 도착 전 거부, 24시간 안내) · `wa status` | S |
| 5 | 웹훅 필드 `smb_app_state_sync`(Business 앱 연락처 → 고객) · `account_update`(연결 · 해제 상태) 처리 | S ~ M |
| 6 | `/privacy` 정적 페이지(G9 · 연락처 · 처리 목적 · 보관 · 삭제 요청 방법 — 사용자 확인 뒤 공개) | S |
| 7 | 웹훅 전용 DB 역할 `crm_wa_ingest`(수신함 INSERT · SELECT(id)만) 만들고 웹훅에만 그 접속 정보 | S |
| 8 | 비밀 파일 나누기: 웹훅은 앱 시크릿 · 확인 토큰 · ID 만, 액세스 토큰은 worker · 명령만. W1 이면 caddy 저장소 자동 보안 업데이트 · HTTP 인증 방식 끄기 | S |
| 9 | 시험(전달 · 확인 전용 · 코드 교환 모의 · 동기화 거부) · 문서(cloud/README 10장 다시 씀) | M |

### 7.6 ERP 연동 예정 — 거래 · PI · 결제에 주는 영향

Q71~Q76 · Q78 은 확정했고, Q72~Q76 · Q78 은 키트 0.7.0 에 이미 그 기본값대로 있어 코드 변경이 없습니다. ERP 는 아직 제품이 정해지지 않아 저장소 기준으로만 영향을 적었습니다(PRD Q79).

| 지금 CRM(0.7.0) | ERP 가 붙으면 정할 것 |
| --- | --- |
| 거래 = PI 한 장(Q72). `crm_deals` 에 통화 · 제시가 · PI 번호 · PI 금액 · 받은 금액, `crm_deal_events` 에 입금 금액 · 입금일 · 근거 메시지 | PI 를 어디서 발행할지(ERP 면 PI 번호 · 금액을 CRM 으로 받아 옴). 두 기록을 무엇으로 잇는지(거래 ID `D-####` 또는 PI 번호) |
| 입금은 담당자가 금액 · 날짜 · 근거와 함께 확정, 은행 자동 확인 없음(Q73 · Q74) | ERP 회계의 입금 확인을 CRM 단계 7 · 10 의 '제안'으로 받을지 '확정'으로 받을지 |
| 서류 요청 · 전송(Q75), 되돌리기는 사유 기록(Q76) | 서류 파일 · 상태를 어느 쪽이 맡을지, ERP 에서 취소 · 수정하면 CRM 기록을 어떻게 맞출지 |
| 결제 수단(Q71)은 Meta(WhatsApp) 요금용 | ERP 와 무관 — 연결 직후 사용자가 등록 |

### 7.7 확인하지 못한 것

- Meta 가 run.app 주소 · Apps Script 302 를 받는지 — 실시험(§5 의 5번).
- P1 이 Tech Provider 없이 되는지 — 첫 연결 시도(§5 의 6번).
- 개발 모드 앱에 운영 번호의 웹훅이 오는지 — §5 의 8번에서 확인.
- 허용 도메인에 `*.run.app` 주소를 넣을 수 있는지 — 안 되면 W1 도메인.
- 날짜가 붙은 사실(ES v2 · v3 종료 2026-10-15, 공존 뒤 제한, 2026-10-01 요금) — 1.0 의 2026-10-12 확인 뒤 다시 확인하지 못함.

## 출처

- [Onboard WhatsApp Business app users (Meta)](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users/)
- [WhatsApp changelog (Meta)](https://developers.facebook.com/documentation/business-messaging/whatsapp/changelog)
- [Embedded Signup overview · implementation (Meta)](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/overview/) · [implementation](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/implementation/)
- [Become a Tech Provider (Meta)](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/get-started-for-tech-providers)
- [Pricing on the WhatsApp Business Platform (Meta)](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing) · [Upcoming pricing updates — service and utility messages](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/non-template-messages)
- [WhatsApp webhooks (Meta)](https://developers.facebook.com/docs/whatsapp/cloud-api/guides/set-up-webhooks/)
- 제3자(국가 지원 시기): [ChakraHQ — Coexistence 2026](https://chakrahq.com/article/whatsapp-coexistence-live-eu-uk-europe-whatsapp-business-for-api-live/), [ChakraHQ — 설정 오류](https://chakrahq.com/article/issues-whatsapp-coexistence-onboarding-setup)
- 1.1 추가(2026-10-13): [WhatsApp Web · 연결된 기기 (WhatsApp)](https://faq.whatsapp.com/1217634902127718) · [Create a webhook endpoint (Meta)](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/create-webhook-endpoint) · [Webhooks overview (Meta)](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/overview/) · [App basic settings (Meta)](https://developers.facebook.com/docs/development/create-an-app/app-dashboard/basic-settings)
- Apps Script: [Web apps](https://developers.google.com/apps-script/guides/web) · [Content service](https://developers.google.com/apps-script/guides/content) · [Quotas](https://developers.google.com/apps-script/guides/services/quotas) · 302 사례 [Stripe](https://dev.to/takuyaauto/google-apps-script-answers-webhooks-with-a-302-why-stripe-retries-forever-and-how-to-fix-it-481e) · [Zoom](https://devforum.zoom.us/t/webhook-validation-using-google-apps-script/80760) · [Glide](https://community.glideapps.com/t/webhook-to-google-apps-script-failing-with-302-error-and-missing-data/86975)
- Cloud Run: [Direct VPC egress](https://docs.cloud.google.com/run/docs/configuring/connecting-vpc) · [공개(미인증) 호출](https://docs.cloud.google.com/run/docs/authenticating/public) · [요금](https://cloud.google.com/run/pricing) · [VPC 네트워크 요금](https://cloud.google.com/vpc/network-pricing)
