# G9 CRM 화면 시안 의뢰서

내부 매입 검토용 — 외부 공유 금지. 이 문서의 이름 · 번호 · 금액은 모두 가짜입니다.

## 1. 누가 무엇에 쓰나

- **G9** 는 한국 중고차 수출 회사입니다. 국내 경매에서 차를 사서 해외 바이어(중앙아시아 · 중동 · 아프리카)에게 팝니다.
- **G9 CRM** 은 담당자 2~3명과 승인자가 쓰는 **내부 화면**입니다. 고객은 이 화면을 보지 않습니다. 주로 휴대폰, 사무실에서는 PC 로 씁니다.
- 하는 일: 바이어의 WhatsApp 메시지를 받아 기록 · 분류 → 문의를 읽고 경매 출품을 검색 → 제시할 차를 **승인한 뒤** 보냄 → 거래를 계약 · 송금 · 선적 · 서류까지 따라감.
- 담당자는 휴대폰 **WhatsApp Business 앱**으로도 계속 답장합니다(공존 연결). 그 답장도 CRM 대화에 남습니다.

## 2. 지금 화면

Google Apps Script 웹 앱 한 장. 휴대폰 우선 · 위에 탭 4개(문의·검색 · 발송 승인 · 메시지 로그 · 요약) · 카드 · 칩 · 상태 표시 · 밝게/어둡게. 색 · 글꼴 · 크기는 `02_design_tokens.json`. Claude 가 만든 새 화면 시안은 그림 `05` ~ `11`.

## 3. 만들 화면 (우선순위 순)

| # | 화면 | 핵심 |
| --- | --- | --- |
| 1 | **대화 (WhatsApp Web 형)** | PC: 왼쪽 메뉴 띠 · 대화 목록 · 대화창 · 오른쪽 고객 · 거래 정보(접기). 휴대폰: 대화 목록 · 대화 두 장 |
| 2 | **고객 로그** | 고객 한 명의 모든 기록(메시지 · 문의 · 검색 · 승인 · 거래 단계 · 메모)을 시간순으로, 종류별 걸러 보기 |
| 3 | **거래 진행** | 14단계(영업 1–3 · 계약 4–8 · 결제 9–11 · 출고·서류 12–14), 고객별 · 단계별(보드) 보기, 거래 상세(금액 · 단계별 기록 · 할 일 단추) |
| 4 | (선택) 지금 탭 4개 | 같은 디자인 체계로 다듬은 안 |

화면마다 들어갈 것과 상태는 `03_screens.md`.

## 4. 꼭 지킬 규칙

1. 화면 글은 **한국어**. 고객 메시지 원문은 영어 · 러시아어 등 그대로.
2. **WhatsApp 의 로고 · 초록색 · 배경 무늬 · 아이콘은 쓰지 않습니다.** 배치와 쓰임새만 비슷하게. 제품 이름은 "G9 CRM", 색은 `02_design_tokens.json`.
3. CRM 에서 쓴 글은 바로 보내지 않고 **[승인 요청] → 승인 뒤 발송**. 대화창에 "승인 대기" 말풍선(점선)으로 보임.
4. **24시간 창**: 고객이 마지막으로 보낸 때부터 24시간 안이면 자유 메시지, 밖이면 승인된 템플릿만 — 대화 머리와 입력창 위에 늘 표시.
5. 오른쪽 말풍선은 두 종류: **CRM**(보냄 · 전달 · 읽음 표시) / **휴대폰 앱**(담당자가 Business 앱으로 보낸 것, 상태 표시 없음).
6. 고객 메시지 아래: 자동 **분류 칩**(문의 · 파일 요청 · 서류 요청 · 송금 · 기타)과 **처리 상태**(미처리 · 처리 중 · 완료). 송금 · 서류 메시지에는 **거래 단계 제안**(단계 반영 · 처리 완료 · 분류 고치기). 단계는 담당자가 확정합니다.
7. 시스템 줄(문의 생성 · 경매 검색 · 발송 승인 · 거래 단계 변경)은 대화 가운데에 작은 줄로.
8. 금액 · 경매 정보는 **내부 값**입니다. 모든 화면에 빨간 글씨 "내부 매입 검토용 — 외부 공유 금지".
9. **접근성**: 글자 대비 4.5:1 이상, 누르는 곳 44px 이상, 아이콘만 있는 단추에는 이름(aria-label), 색만으로 구분하지 말고 밝기 · 글자도 다르게. 이모지 쓰지 않음.
10. **밝게 · 어둡게** 둘 다(토큰에 있음). 휴대폰 너비에서 가로로 넘치지 않게.
11. 데이터는 `04_sample_data.json` 의 가짜 값만.

## 5. 받고 싶은 결과

1. 화면별 **그림**: PC 1440 × 900, 휴대폰 390 × 844.
2. 화면별 **단일 HTML 파일**: 인라인 CSS · 바닐라 JS, 외부 라이브러리 · 웹 글꼴 없이(Apps Script 로 옮기기 쉽게). `02_design_tokens.json` 을 CSS 변수로, 밝게 · 어둡게(`prefers-color-scheme`).
3. **부품 목록**(이름 · 상태 · 크기)과 그림 05 ~ 11 에서 바꾼 점 · 이유.

## 6. 붙여넣을 요청문 (한국어)

```
첨부한 자료(00_목록 제외: 01_brief.md, 02_design_tokens.json, 03_screens.md, 04_sample_data.json, 그림 05~11)로 "G9 CRM" 의 화면 시안을 만들어 주세요.

- 우선순위: ① 대화(WhatsApp Web 형: PC 3칸 + 휴대폰 목록 · 대화) ② 고객 로그 ③ 거래 진행(14단계).
- 01_brief.md 의 "꼭 지킬 규칙" 11가지를 모두 지켜 주세요. 특히 WhatsApp 로고 · 초록색 · 배경 무늬는 쓰지 말고 배치만 비슷하게, 색은 02_design_tokens.json 그대로.
- CRM 에서 쓴 글은 [승인 요청] 뒤 발송, 24시간 창 표시, 분류 칩 · 미처리 · 거래 단계 제안을 넣어 주세요.
- 결과: 화면별 그림(PC 1440×900, 휴대폰 390×844), 화면별 단일 HTML(인라인 CSS · 바닐라 JS · 외부 라이브러리 없이, 밝게/어둡게), 부품 목록과 그림 05~11 대비 바꾼 점.
- 데이터는 04_sample_data.json 의 가짜 값만 쓰고, 화면 글은 한국어로.
먼저 화면 1(대화) PC 와 휴대폰부터 보여 주세요.
```

## 7. Paste-in prompt (English)

```
Using the attached files (01_brief.md, 02_design_tokens.json, 03_screens.md, 04_sample_data.json and images 05–11), design UI mockups for "G9 CRM", an internal CRM for a Korean used-car exporter.

- Priority: (1) Chat, laid out like WhatsApp Web (PC: icon rail, chat list, conversation, collapsible customer/deal panel; phone: list and conversation), (2) Customer log, (3) Deal progress (14 stages).
- Follow all 11 rules in 01_brief.md section 4. Do not use WhatsApp's logo, green colors, chat wallpaper or icons — keep only the layout pattern. Use the colors in 02_design_tokens.json.
- Messages written in the CRM are sent only after approval ([승인 요청]); always show the 24-hour window; show label chips, the unhandled state and the deal-stage suggestion under customer messages.
- Deliver: an image per screen (PC 1440×900, phone 390×844), a single self-contained HTML file per screen (inline CSS, vanilla JS, no external libraries or web fonts, light and dark via prefers-color-scheme), and a component list with what you changed versus images 05–11 and why.
- Use only the fake data in 04_sample_data.json. All UI text in Korean.
Start with screen 1 (Chat) on PC and phone.
```
