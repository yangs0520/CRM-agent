# WhatsApp Business 계정 · 웹훅 진행 방안 검토

| 항목 | 내용 |
| --- | --- |
| 문서 | WHATSAPP_ONBOARDING_REVIEW 1.0 (2026-10-12) — 사용자 요청 "Whatsapp buisness 계정과 webhook 진행 방안 검토" |
| 근거 | 사용자 결정 PRD §3 D12(개인용 → Business 앱 → 공존, 과거 대화 가져오기, Meta 정책 따름), 열린 질문 Q28 · Q29 · Q53, 키트 0.6.1 의 받기 전용 웹훅, Meta 개발자 문서(2026-10 검색으로 확인 — 이 작업 환경에서는 developers.facebook.com 을 직접 열 수 없어 검색 결과의 Meta 페이지 요약으로 확인) |
| 등급 | 내부 매입 검토용 — 외부 공유 금지 |

## 0. 결론

| # | 결론 |
| --- | --- |
| 1 | **번호 연결은 공존(Coexistence) 그대로.** +82 번호도 이제 공존이 됩니다(Meta 변경 기록 — 한국 · 일본 · 호주 · EU 등 추가, 2026-04-15 나이지리아 · 남아공까지). D12 결정을 바꿀 이유가 없습니다 |
| 2 | **연결 방법은 G9 자체 Meta 앱의 Embedded Signup v4 를 먼저 시도(P1).** 자기 사업용 직접 개발자는 App Review · 고급 접근이 필요 없고, 앱이 개발 모드일 때는 앱 역할(관리자)이 있는 사람에게 권한이 보입니다. 안 되면 Tech Provider 정식 등록(P2) 또는 공존을 지원하는 파트너(P3) — 그때 사용자 결정 |
| 3 | **웹훅 주소는 도메인 하나를 정해 CRM VM 에 엽니다(W1, 키트에 이미 있음).** 같은 도메인에 공존 연결 페이지와 개인정보처리방침을 둡니다(앱 공개 전환에 필요) |
| 4 | **2026-10 에 바뀐 것 4가지:** Embedded Signup v2 · v3 는 **2026-10-15 종료**(v4 만), 2026-10-01 요금 개편(서비스 메시지도 번호당 월 1,000건을 넘으면 과금 · 24시간 창 안 유틸리티도 과금), 결제 수단이 없으면 서비스 메시지 전달 중단, Tech Provider 의 접근 확인(Access Verification) 폐지 |
| 5 | **CRM 쪽 남은 일(키트 0.7.0 후보):** 공존 연결 페이지(ES v4) · 코드 교환 · 앱 구독, 기록 · 연락처 동기화 호출(`smb_app_data`, 한 번만), 웹훅 필드 `smb_app_state_sync` · `account_update` 처리, `/privacy` 정적 페이지, 문서의 구독 필드 목록 고침. 발송기는 그대로 꺼 둠 |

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
| 일부 웹훅은 앱이 개발 모드면 오지 않음 — 운영 전 공개(Live) 전환 | 공개 전환에 앱 기본 설정(개인정보처리방침 URL · 아이콘 · 분류)이 필요 → 같은 도메인에 `/privacy` |
| **요금(2026-10-01 부터):** 서비스 메시지(24시간 창 안 자유 답장)는 번호당 월 1,000건 무료, 1,001건째부터 그 나라 유틸리티 요금(대량 할인 없음). 창 안에서 보낸 유틸리티 템플릿도 건당 과금. 무료 진입 창(광고 클릭 등)은 그대로 무료. 요금은 분기 첫날에만 바뀜 | 받기는 무료, 휴대폰 앱 답장(echo)은 API 과금이 아님. G9 규모의 CRM 발송은 대부분 무료 한도 안 — 마케팅 템플릿(창 밖 제안)은 수신자 국가별 건당 |
| 결제 수단(Billing Hub)이 2026-09-30 까지 없으면 직접 연동 업체 · 파트너는 2026-10-01 부터 **서비스 메시지 전달이 중단** | 연결 직후 결제 수단 등록을 순서에 넣음 |
| 웹훅 실패 시 Meta 는 최대 7일 다시 보냄(중복 가능) | 이미 대비됨(수신함 해시 · wamid 유일, D12) |

## 3. 번호 연결 경로

| | P1 G9 자체 앱 · ES v4 (권장, 먼저) | P2 G9 가 Tech Provider | P3 공존 지원 파트너(BSP) | P4 새 번호(공존 없음) |
| --- | --- | --- | --- | --- |
| 방법 | G9 Meta 앱(개발 모드)에서 관리자가 연결 페이지로 자기 Business 앱 번호를 연결 → 공개 전환 | 비즈니스 인증 + App Review(영상 2개) 뒤 같은 연결 | 파트너의 연결 화면으로 연결, 웹훅은 파트너를 거쳐 오거나 G9 앱으로 | 다른 번호를 Cloud API 에 바로 등록, 지금 번호는 휴대폰 앱에만 |
| 필요 | 비즈니스 포트폴리오, 앱, Facebook Login for Business 구성(설정 ID), 도메인 | P1 + App Review(발송 · 템플릿 기능 필요) | 파트너 계약 · 월 수수료 | 새 번호, 고객에게 새 번호 안내 |
| 기간 | 며칠(비즈니스 인증 · 도메인이 길이를 정함) | 몇 주(App Review) | 며칠 | 며칠 |
| 데이터 경로 | Meta → G9 (공식 API만) | Meta → G9 | Meta → 파트너 → G9 (제3자가 메시지를 봄) | Meta → G9 |
| 위험 | Meta 가 공존 연결을 Tech Provider 에게만 허용하면 실패 → P2 · P3 | 시간 | 원칙("Meta 는 공식 API 만", D12) · 비용 · 웹훅 서명 방식이 달라 CRM 수정 필요 | 대화가 둘로 나뉨, D12 결정과 다름 |
| 권장 | **먼저** | P1 실패 시(발송기와 함께) | P1 실패 · 급할 때 | 권장하지 않음 |

## 4. 웹훅 주소(도메인)

| | W1 도메인 + CRM VM (권장) | W2 Cloud Run(`*.run.app`) |
| --- | --- | --- |
| 만드는 법 | 키트에 있음: `WEBHOOK_HOST=<도메인> bash bootstrap.sh` → 고정 IP · 443 · caddy · 자동 인증서 → DNS A 레코드 | 웹훅 서버 컨테이너를 Cloud Run 에 올리고 VPC 로 CRM DB 에 연결(새로 만들어야 함) |
| 비용 | 도메인 연 수만 원 이하 + 고정 IP 월 약 US$4 | 거의 0(호출 수 적음) + 이미지 저장소 |
| 함께 쓰는 곳 | 같은 도메인에 공존 연결 페이지 · `/privacy` · (나중) 비즈니스 인증의 도메인 확인 | 연결 페이지 · 개인정보처리방침은 따로 필요 |
| 권장 | **이것** — 이미 만들어져 시험됨 | 도메인을 끝내 두지 않을 때만 |

## 5. 진행 순서 (권장)

| # | 할 일 | 누가 | 확인 |
| --- | --- | --- | --- |
| 0 | 휴대폰 WhatsApp 의 중요한 대화를 **대화 내보내기**로 백업(옮기기 전) | 사용자 | 파일 보관 — 나중에 `crm messages import-export` 로 가져올 수 있음 |
| 1 | 같은 휴대폰에서 **WhatsApp Business 앱**으로 번호 옮기기(대화 유지), 앱 2.24.17 이상 | 사용자 | Business 앱에서 기존 대화가 보임 |
| 2 | Meta **비즈니스 포트폴리오** → **비즈니스 인증**(사업자등록증 · 주소 · 전화 또는 도메인 확인) | 사용자 | 포트폴리오 설정에 "인증됨" |
| 3 | **도메인** 정하기 → Cloud Shell `WEBHOOK_HOST=<도메인> bash g9-crm-kit/cloud/bootstrap.sh` → DNS A 레코드 | 사용자 (Q53) | `https://<도메인>/webhooks/whatsapp` 가 403(확인 토큰 없음)으로 답함 |
| 4 | **CRM 키트 0.7.0**: 공존 연결 페이지(ES v4, 관리자 1회용 주소) · 코드 교환 · 앱 구독, `smb_app_data` 동기화 명령, `smb_app_state_sync` · `account_update` 처리, `/privacy` | Claude (승인 시) | 시험 · 키트 |
| 5 | Meta **개발자 앱**(유형 Business, WhatsApp 사용 사례, 포트폴리오 연결) → 기본 설정(개인정보처리방침 `https://<도메인>/privacy` · 아이콘 · 분류) → Facebook Login for Business **구성**(WhatsApp Embedded Signup) | 사용자 | 앱 ID · 설정 ID |
| 6 | CRM VM `sudo g9crm cred set wa` — 앱 시크릿 · 확인 토큰 · WABA/번호 ID(연결 뒤) · 설정 ID | 사용자 | 값은 화면 · 로그에 안 나옴 |
| 7 | 앱이 **개발 모드**인 채로 `sudo g9crm wa connect-link`(0.7.0)가 준 1회용 주소를 열어 "WhatsApp Business 앱 연결" → Business 앱의 확인 · **이력 공유 동의** | 사용자 | 연결 완료 화면 · `account_update` |
| 8 | 연결 직후 연락처 · 이력 동기화(한 번만) → `history` 웹훅으로 최대 180일 → 메시지 로그 | CRM (명령 한 줄) | 문의·검색 탭 메시지 로그에 출처 `history` |
| 9 | 앱 **공개(Live) 전환** → 콜백 URL · 확인 토큰 → 필드 구독: `messages` · `smb_message_echoes` · `history` · `smb_app_state_sync` · `account_update` · `user_id_update` | 사용자 | 고객이 보낸 메시지가 메시지 로그에 실시간으로 |
| 10 | **Billing Hub 결제 수단** 등록 | 사용자 | 결제 수단 "활성" |
| 11 | (나중) 템플릿 승인 · 발송기 · 승인 흐름 — 정보통신망법 제50조 확인(Q29) 뒤 | 사용자 · Claude | — |

7번에서 권한 · 자격 오류가 나면 P2 또는 P3 를 사용자가 고릅니다(Q28).

## 6. 원칙 확인

| 원칙 | 이 방안 |
| --- | --- |
| Meta 는 공식 API 만 | P1 · P2 는 Meta → G9 직접. P3 은 예외(사용자 결정 필요) |
| 비밀 값 | 앱 시크릿 · 토큰 · 확인 토큰은 VM root 파일(`cred set wa`), 화면 · 로그 · 저장소에 없음. 연결 페이지는 앱 ID · 설정 ID(공개 값)만 담고, 코드 교환은 1회용 주소로만 |
| 과거 대화 | CRM DB 와 비공개 작업 공간에만, 저장소에 넣지 않음(D12) |
| 발송 | 꺼 둔 채로 받기만 — 발송은 승인 뒤만(Q24) |

## 출처

- [Onboard WhatsApp Business app users (Meta)](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users/)
- [WhatsApp changelog (Meta)](https://developers.facebook.com/documentation/business-messaging/whatsapp/changelog)
- [Embedded Signup overview · implementation (Meta)](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/overview/) · [implementation](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/implementation/)
- [Become a Tech Provider (Meta)](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/get-started-for-tech-providers)
- [Pricing on the WhatsApp Business Platform (Meta)](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing) · [Upcoming pricing updates — service and utility messages](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/non-template-messages)
- [WhatsApp webhooks (Meta)](https://developers.facebook.com/docs/whatsapp/cloud-api/guides/set-up-webhooks/)
- 제3자(국가 지원 시기): [ChakraHQ — Coexistence 2026](https://chakrahq.com/article/whatsapp-coexistence-live-eu-uk-europe-whatsapp-business-for-api-live/), [ChakraHQ — 설정 오류](https://chakrahq.com/article/issues-whatsapp-coexistence-onboarding-setup)
