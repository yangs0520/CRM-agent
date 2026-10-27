# PRD — 언어 입력 기반 AUTO AUCTION ANALYSIS 검색 연동 (T 블록 · VECTORBOOK v6)

| 항목 | 내용 |
| --- | --- |
| 문서 | PRD v1.46 (v1.46(2026-10-27): 소유자 확인 요청 "문의.검색>여전히 날짜 미입력 조회시>조회 안됨" — AAA 수집기의 0대 답(시험용 해시 T 로 후보를 먼저 고르고 범위는 뒤 — R9)을 0.12.10 이 그대로 받아 norm/ 대신 경로에 닿지 못함: 출품 상태가 실린 답을 받기 전에는 0대 답도 norm/ 으로 · `status` 의 출품 창 줄 — §3 D38, 키트 0.12.12; v1.45(2026-10-27): 소유자 요청 4건 · 답 3건 — ① 발송 승인 키 수동 입력: 전용 주소 승인자의 [보내기] 한 번(검토 R18 A안 — Q175 ~ Q180 결정) · 모든 Telegram 승인의 30초 취소 창 · [보내기 취소] · STUDIO 승인키 VM 보관 + 로그인 토큰(전용 주소 [사진 페이지 승인] — Q181, D27 ⑤ · Q120 변경) ② 고객 메시지 수신 점검(`status` · `tg status` [수신 점검] · Business 봇이 받지 못한 고객 대화 · 화면 요약 'Telegram 받기') · 고객이 보낸 사진을 대화에서 [사진 보기](화면 사본 14일) ④ 배포 뒤 T11 링크 초안 자동(4-1) — §3 D37, 키트 0.12.11; §3 R21 — 요청 3 · 4 사진 카탈로그 참조 링크 검토(`docs/CATALOG_LINK_REVIEW.md` 1.0 — 권장 3-1: 차량 제시마다 STUDIO 고객 페이지 하나 · 기본 사진 자동 추출 · 미리보기 = 내부 카탈로그, 요청 4 는 0.12.11 의 [사진 페이지 승인] · [보내기] · 배포 뒤 T11 초안 자동, 다음 키트 4-2 [사진 페이지 승인 · 보내기] · og:image 는 STUDIO · 대화창 앨범은 하지 않음, 확인 사항 Q199~Q205), 0.12.11 구현의 기본값 Q206~Q209; v1.44(2026-10-26): 소유자 요청 4건 — Telegram 고객 대화 확인 · 날짜 없는 탐색의 결과(수집기가 출품 창을 아직 못 쓰면 norm/ 대신 경로 · [탐색]도 norm/ 저장) · 새 문의 자동 탐색 → 추천 → 선택 → 마킹 → 추적 · 검색 결과의 사진 참조(AAA lot_norm VIS) — §3 D36, 키트 0.12.10; v1.43(2026-10-26): 소유자 답 Q168 · Q169 · Q171 · Q173 · 번호 체계와 추가 요청 3건 — 진행 중 출품 제시 · 날짜 없는 탐색에 날 제한 없음(유찰은 회차 마감까지) · 탐색번호 INQ_ · 거래번호 삭제 · 새 거래는 문의에서만 · 보류 · 취소는 손으로만 · 고객별 ERP 거래 단계 연동(진행 거래 자동 이동) · 카카오톡 검토(R19) · ERP 바이어 등록 검토(R20) — §3 D35 · R19 · R20, 키트 0.12.9; v1.42(2026-10-25): 사용자 수정 요청 6건 "<수정 요청> 1. 인쿼리 탐색>임의|고객 요청 * AAA 날짜 미입력시>경매 진행 중 또는 경매 진행 예정(출품 확정 분) 전체 대상 조회 / 2. 출력 정보 추가: 새 거래 입력시>탐색번호 새 거래 - 1 인쿼리 '탐색 대상 차량 차종.세대|차종.세대 하위군' · 탐색번호 INQ-신청일자-순번 · … / 3. 거래 진행: 인쿼리|계약|물류| 3가지 카테고리 구분 … / 4. 거래 현황 클래스 |진행 | 보류 | 완료 | 취소 | / 5. 검토: 발송승인>승인 토큰 인증>자동 승인 발송 … / 6. 확인 요청: AAA 반환 값>출품 차량 사진 참조 정보 확인 불가"(원문 전체 §3 D34) — 키트 0.12.8: ① 날짜 없는 탐색 = 경매 진행 중 · 진행 예정(출품 확정) 전체(X2 출품 창 in_auction · 30일, norm/ 오늘 이후 모든 날짜, 진행 중은 조회만) ② 탐색번호 INQ-YYMMDD-NNN(마이그레이션 `022_inquiry_no`) · 탐색 대상 '차종·세대 | 하위군' · [새 거래]의 문의 선택(`DEAL_CREATE inquiry_id`) ③ 거래 진행 3묶음 안 활성 단계만(개수) ④ 거래 현황 진행 · 보류 · 완료 · 취소 ⑥ 검색 결과의 사진 참조(X5 — AAA 반환 값에는 계약상 사진 칸 없음), Q168~Q174 를 권장 기본값으로 결정; ⑤ 검토 R18(`docs/SEND_APPROVAL_REVIEW.md` 1.0 — 권장 A안, 만든 것 없음, 확인 사항 Q175~Q181). v1.41(2026-10-25): 사용자 요청 "URL 관련 운영자 할일 설명 요청 / 실행 방안&실행 코드 생성 요청 / Cloud Shell 에서 WEB_MODE=firebase 를 붙여 bootstrap 을 실행합니다(APPROVERS= 도 같이)."(원문 §3 D33) — 키트 0.12.7: 검토 R17 의 **G안** 구현(전용 주소 `g9-crm.web.app` · Google 로그인 · Cloud Run `g9-crm-api` → CRM VM 웹 API :8794 · 계정 표 `crm_web_users` · `bootstrap.sh WEB_MODE=firebase|off`), Q159~Q164 를 권장 기본값으로 닫음. v1.40(2026-10-25): 사용자 요청 5건 "대화 내역 별 단계 속성 값 부여 기능 …"(원문 §3 D32) — 키트 0.12.6: 거래 13단계(인쿼리 · 계약 · 물류) · 메시지 단계(Claude Opus 5.5 · 낮은 노력 — 모두 제안, 학습 자료) · ERP 단계 사실(제안) · 대화의 인쿼리 진행([탐색] · [차량 제시]) · 문의·검색 확인용 · 임의 검색 이력 · 검색 사진, 확인 사항 Q165~Q167. v1.39(2026-10-25): 사용자 요청 "erp, studio와 동일한 방식으로 firebase URL 로그인 방식 검토" — 검토 R17(`docs/CRM_FIREBASE_LOGIN_REVIEW.md` 1.0): CRM 화면을 ERP 키트 v0.3.0 과 같은 **G안**(Firebase Hosting `g9-crm.web.app` + Google 로그인 + 등록 계정, `/api` 만 Cloud Run 중계 → CRM VM, 같은 프로젝트 `g9auto`)으로 여는 것을 권장 — 만든 것 없음, 확인 사항 Q159~Q164(§3 R17). v1.38(2026-10-24): 수집기 세션이 만든 'CRM 고객 인쿼리 → AAA 검색 → 선택 차량 마킹 → AAA 고객별 추적'(수집기 v7.12.21, 그 저장소 `docs/AAA_MARK_TRACK.md` `6adc427`)의 CRM 쪽 — 소유자 답 "0.12.5 로 지금 만듦" · 마킹 대상 "차량 제시 승인 때 자동 + 검색 결과에서 직접" · 추적 끝 "거래 종료 때 자동 + [추적 끝] 단추"; 키트 **0.12.5 = 0.12.4 + AAA 인쿼리 마킹 · 고객별 추적**(MQ `/studio` `mark.set` · `mark.clear` · `mark.list` → `mark.result` · `mark.state` · `track.event` · 마이그레이션 `018_marks` · `state/marks.json` · 화면 요청 `MARK_SET` · `MARK_CLEAR` · `MARK_LIST` · 대화 탭 고객 정보의 'AAA 추적') **+ 이전 회차 사진 고르기**(수집기 v7.12.20), 새 확인 사항 Q158(§3 D31). v1.37(2026-10-19): 소유자 요청 "생성 요청 · 수집기가 썸네일 내주는 기능 · 썸네일 보기.고르기 기능" — 수집기 쪽은 수집기 세션(v7.12.18 · 0.5.54, 소유자 선택), CRM 쪽은 키트 **0.12.4 = 0.12.3 + 썸네일 보기 · 고르기(X5 `GET /x5/thumb` → CRM 버킷 24시간 → 소유자 화면) · 고른 사진 저장(MQ `photos.extract` → `photos.extracted`, `draftRequestId` 로 그 페이지 요청에만) · STUDIO 0.3.0 고객 페이지(승인 때 번호판 · VIN 라벨 확인 체크 · 페이지 주소 · 거래 종료 + 15일 삭제, `studio pages keep`) · 1:1 차량 제시 · 사진 폴더 요청에 KOLON 포함**, KOLON 소유자 확인으로 Q124 닫음 · Q125 의 CRM 몫 끝(§3 D30). v1.36(2026-10-19): 소유자 결정 — 고객 사진 페이지(Catalogue-STUDIO 검토 Q1~Q7 의 답을 그 세션이 전하고, 경매장 사진 정책 변경이라 이 세션에서 다시 물어 받은 원문): 경매장 사진(K Car · 오토벨 · **KOLON** 모두)을 고객 사진 페이지에 넣음 · 승인자가 번호판 · VIN 라벨 확인(가림은 고를 수 있음) · 주소는 지금 Firebase Hosting · 페이지는 거래 종료 때 삭제(기본 +15일 · 설정 가능) · '1단계 먼저' — 키트 **0.12.3 = 0.12.2 + 사진 정보 확인**(MQ `photos.info` → `photos.ready` → `state/photo_info.json` · [사진 페이지 요청] 2단계 · CRM 의 KOLON 거절 뺌 · 마이그레이션 `015_photo_info` · MQ 정의 `photos.*`), 고객 사진 페이지는 여전히 기본 끔 — KOLON 의 2026-09-27 수집 승인 조건('외부 배포 안 함')과의 충돌은 소유자 확인(§3 D29 · Q124). v1.35(2026-10-18): 소유자 방향(원문) "Automotive ERP에 해당 사항 진행 예정>추후 Automotive ERP와 MQ 통한 자료 공유 진행 검토" — 병합 검토의 ERP 쪽 일은 AUTOMOTIVE-ERP 프로젝트에서, 통로는 나중에 MQ — 와 검토 R16: HTML 단계(v132 · v133)에는 MQ 를 쓰지 않고(브라우저는 AMQP 불가 · MQ VM 은 외부 IP 없음) 계약과 CRM 받는 코어만 MQ 모양으로, 클라우드 ERP 뒤에는 얇은 알림 `g9-erp-events/1`(id · 종류 · 판 · 순번만) + VPC 안 읽기 API `g9-erp/1` + 제안 수신함 `g9-crm-proposals/1`, 첫 판은 같은 계약을 HTTPS 폴링으로 시작하고 `/erp` 는 조건이 생길 때(소유자 원문보다 늦추는 권장 — Q147) · AUTOMOTIVE-ERP 세션에 넘길 글(`docs/CRM_ERP_MQ_REVIEW.md` 1.0 7장) — 만든 것 없음, 확인 사항 Q144~Q157. v1.34(2026-10-18): 검토 R15 — CRM · ERP 병합(사용자 요청 "재고관리 대장(ERP 대용 local HTML) 연동>CRM-ERP 병합 검토"): 지금은 합치지 않고 **안 C(공유 계약 — 공용 ID 규칙 · 버전 붙은 데이터 계약 · 칸마다 주인 하나, 반대쪽은 제안만)를 안 A(다리)의 크기로 시작**하기를 권장, 1차는 CRM 만 · ERP 는 v133 패치 1개 · 클라우드 ERP 착수 때 어댑터 교체(`docs/CRM_ERP_MERGE_REVIEW.md` 1.0) — 만든 것 없음, 확인 사항 Q128~Q143. v1.33(2026-10-18): 소유자 결정 — STUDIO 사진 페이지 진행 상태를 CRM 화면에도(소유자 질문 'CRM 사진 요청 > catalogue template 생성 진행 화면 없음' → (다) 둘 다: STUDIO 웹 관리 화면 + CRM 화면, Catalogue-STUDIO 세션이 전하고 이 세션에서 확인) — 키트 **0.12.2 = 0.12.1 + 차량 제시 승인 카드 · 고객 정보 사진 페이지의 진행 표시**(VM 관리 화면 '웹 시안'과 같은 상태 말 · 단계와 시각 · 실패 단계와 코드 · 다음 할 일 · '소식 없음 n분'), `web_pages.json` 에 `updated_at` · `steps` · `quiet_after` · `dispatches`, DB · MQ 계약 그대로, Apps Script `crm-0.12.2`(§3 D28 '진행 표시' · FR-6.25 · AC-67). v1.32 보충(2026-10-18): 키트 **0.12.1 = 0.12.0 + 0.11.1 의 옛 마이그레이션 이름 받아들이기** — 사용자 VM 은 0.8.0 전에 STUDIO 시안 브랜치 키트를 거쳐 웹 표가 `007_web_posts` · `008_web_drafts` 로 적혀 있음, 0.12.0 은 설치하지 않음(§3 D28 '0.11.0 위에 올림' · Q106). v1.31 + 사용자 답 — Q99~Q112 결정과 키트 **0.12.0 = 0.11.0 + 정형 문구 · STUDIO 사진 페이지 링크**(§3 D28): 정형 문구 T01~T11 ko/en(승인 대기 → 사용자가 승인) · `TEMPLATE_DRAFT` · 관문(계좌는 ERP 판매자 계좌만 · 확인 체크 · 바이어 연결 · ERP 값 신선도 · 차량 제안의 광고 거부 · STUDIO 주소는 T11 에만) · [최초 연락] · STUDIO 사진 페이지 요청 · T11 [링크 보내기](고객 사진 페이지는 STUDIO 쪽 변경 전까지 기본 끔 — Q125), ERP 계약서 파일 규칙(AUTOMOTIVE-ERP R-13.5~R-13.9 — 키트 0.13.0 의 근거, P/I PDF 는 폴더에 없음 — Q123), 마이그레이션 `014_templates`(0.11.0 · 0.10.0 DB 모두 올림), 웹 게시 인계는 `web-posts on` 으로만 켬(0.11.0 에서 켜 둔 VM 은 켜진 채), KOLON 1:1 제외는 0.11.0 그대로(§3 D27 ⑧ — Q124 로 다시 물음), 새 확인 사항 Q123~Q127. 판 번호는 Q112 의 세 판에서 하나씩 밀림 — 계약서 0.13.0 · 사진 앨범 0.14.0. v1.31 = v1.29 + STUDIO 시안 브랜치(`claude/web-posts-handoff`)의 두 결정을 합침 — 키트 **0.11.0 = 0.10.0 + 웹 게시 인계(§3 D26, v1.30) + 웹 시안 주고받기(§3 D27, v1.31)**: CRM 요청 › STUDIO 시안 › 수집기 자료 › CRM 승인 · 배포 › MQ 알림, MQ VM vhost `/studio`, 경매장 사진 규칙 통일(K Car · 오토벨만, KOLON 제외), 전송 X6 · X7. 그 브랜치의 번호(D23 · D24 · Q79~Q88 · v1.20 · v1.21 · 마이그레이션 007 · 008)는 0.10.0 줄과 겹쳐 D26 · D27 · Q113~Q122 · v1.30 · v1.31 · `012_web_posts` · `013_web_drafts` 로 옮김; 0.10.0 줄의 번호는 그대로. v1.29 = v1.28 + 검토 R14 — 파일 · 사진 · DM 전송: 세 요청이 함께 쓰는 발송 층(첨부 · 정형 문구 참조 · 미리 보기 뒤 승인 · 회사 계정 세션 호출 5 → 7 · 9 는 사용자 결정), ① ERP 계약서(ERP Drive 에서 그 번호의 PDF 를 찾아 고정 사본 · 모든 줄 바이어 확인 · 회사 계정 발송, 1단계 정식 n차), ② AAA \| STUDIO 사진 · 템플릿(브랜치 D24 — STUDIO 결정, 이 PRD 의 D24 와 다름 — 합치기 · 배포된 STUDIO 페이지 링크 1:1 발송 · 대화 안 사진 앨범은 선택 · KOLON 은 Q104 — 기본 제외는 D19 · Q69 를 바꿈), ③ 정형 문구(VM 문구 등록부 · 지금 승인 관문 그대로 · ko/en 9종), WhatsApp 은 Q81 · Q71 뒤, 확인 사항 Q99~Q112 — 만든 것 없음) |
| 작성일 | 2026-10-17 (보충 2026-10-18 — 키트 0.12.1; v1.33 2026-10-18 — 키트 0.12.2; v1.34 2026-10-18 — 검토 R15; v1.35 2026-10-18 — 검토 R16; v1.36 2026-10-19 — 키트 0.12.3; v1.37 2026-10-19 — 키트 0.12.4; v1.38 2026-10-24 — 키트 0.12.5; v1.39 2026-10-25 — 검토 R17; v1.40 2026-10-25 — 키트 0.12.6; v1.41 2026-10-25 — 키트 0.12.7; v1.42 2026-10-25 — 키트 0.12.8 · 검토 R18; v1.43 2026-10-26 — 키트 0.12.9 · 검토 R19 · R20; v1.44 2026-10-26 — 키트 0.12.10; v1.45 2026-10-27 — 키트 0.12.11 · 검토 R21; v1.46 2026-10-27 — 키트 0.12.12) |
| 대상 | 고객 · CRM-agent (`yangs0520/CRM-agent`) · AUTO AUCTION ANALYSIS (G9AUTO 수집기·인코더, 중고차 벡터북 v6) |
| 기준 규격 | 중고차 벡터북 v6.0.0 (2026-10-04) — `used_car_vector_codebook_v6.json` (layout_sha256 `7de872234ea9b830…`), `VECTORBOOK_v6.md` |
| AUTO AUCTION ANALYSIS 현재 버전 | **코드북 6.0.0 · 인코더 enc-2.1.0** (2026-10-10 사용자 공유, §3 D7) — 첫 벡터 릴리스 `vr-6.0.0-e1` 의 기준 |
| 등급 | 내부 매입 검토용 — 외부 공유 금지 (VECTORBOOK v6 등급 승계) |
| 확정 | Q1~Q17 결정으로 v1.0 확정(§3 D3·D4). v1.1 은 연동 스택 결정(§3 D5)과 검토 2건(§3 R6·R7), v1.2 는 Q18~Q20 결정(§3 D6)과 TypeScript 즉시 전환(§14.2 · §14.6), v1.3 은 AUTO AUCTION ANALYSIS 현재 버전(§3 D7), v1.4 는 인코더 사실 확인 결과(Q22)·Q21 결정·문의 파서 보완(§3 D8), v1.5 는 Q23 결정과 그 구현(§3 D9). v1.6 은 시험 콘솔(§3 D10), v1.7 은 Q24 결정과 그 구현(§3 D11), v1.8 은 WhatsApp 사용자 결정과 수신 구현(§3 D12), 요청 2~5 의 검토와 구현(§3 D13), v1.9 는 사용자 정의 2건(AUTO AUCTION ANALYSIS 정규화 분류 · CRM 역할)과 요청 1~4 — 탐색 모드 · 처리 4.1 · 참조 키 4.2 · 외판·골격 판정 키 · 묶음 고객 출력(§3 D14), v1.10 은 Q31 · Q32 · Q34 결정과 그 구현(§3 D15), v1.11 은 클라우드 설치 요청(VM 인스턴스 · Apps Script URL)과 그 구현 — 설치 키트 · 버킷 다리 · CRM 화면(§3 D16), v1.12 는 문의 입력 값 · AAA 반환 값 확인 창 요청과 그 구현 — 문의·검색 탭 · 문의 시험 · AAA norm/ 시험 대역(§3 D17), v1.13 은 AAA 연결 순서 결정(1 norm/ → 2 MQ 검색 → 3 X5)과 그 구현 — MQ 클라이언트 · X5 HTTP 클라이언트 · AAA 쪽 사양 2건(§3 D18, AAA 와는 미확인), v1.14 는 실제 경매 출품(현재 진행 \| 예정) 반영 검토와 결과 표기 수정(§3 R8), v1.15 는 Q67 · Q68 · Q69 결정과 경매 개시 · 종료 인식 검토 · 그 구현 — 출품 창 · 회차 알림(§3 D19), v1.16 은 MQ 문의 시험 "검색 0대"의 검토와 수정(§3 R9), v1.17 은 WhatsApp 진행 방안 검토(§3 R10)와 고객별 로그 · 거래 진행 UI 시안(§3 D20), v1.18 은 WhatsApp Web 형 대화 화면 시안과 GPT 첨부 자료(§3 D21), v1.19 는 GPT 시안 적용과 그 컨트롤 — 거래 14단계 · 고객 메모 · 승인 요청 · 새 화면(§3 D22), v1.20 은 사용자 답 — Q28(P1 진행) · Q71~Q76 · Q78 결정, Q53 검토(Apps Script URL 은 웹훅으로 쓰지 않음, 기본값 W2′), WhatsApp 진행 순서 고침, ERP 연동 질문(§3 R11). v1.21 은 사용자 답 — Q53 · Q80 결정과 키트 0.8.0: WhatsApp 번호 연결(Cloud Run 중계 W2′ · 연결 페이지 · 동기화 · /privacy) · ERP 접속 포인트(§3 D23). v1.22 는 D23 보충 — Meta 앱 설정에 유효한 OAuth 리디렉션 URI(키트 0.8.1), v1.23 은 PC 의 PowerShell 설치 스크립트(키트 0.8.2), v1.24 는 공존 연결 실제 시험 결과와 Telegram 채널 검토(§3 R12), v1.25 는 사용자 답 — Q81~Q86 결정과 키트 0.9.0 Telegram 수신(§3 D24), v1.26 은 키트 0.9.1 Telegram 연결 고침(§3 D24 보충), v1.27 은 바이어 연동 검토(§3 R13). v1.28 은 사용자 답 — Q88~Q95 결정과 키트 0.10.0(§3 D25), v1.29 는 파일 · 사진 · DM 전송 검토(§3 R14 — 확인 사항 Q99~Q112), v1.30 은 요청 ⑤ 의 웹 게시 인계와 그 구현 — 받아 오기 · 발송 계획 · 승인 방식 · 결과 알리기 · 전송 X6(§3 D26), v1.31 은 2026-10-12 소유자 답 ①~⑧ 과 그 CRM 쪽 구현 — 규칙 통일 · MQ `/studio` · 웹 시안 요청 · 상태 · CRM 관리 화면 승인 · `draft.released` · 전송 X7(§3 D27), v1.32 는 사용자 답 — Q99~Q112 결정과 키트 0.12.0: 정형 문구 · STUDIO 사진 페이지 링크(고객 사진 페이지 기본 끔) · ERP 계약서 파일 규칙 · 0.11.0 위에 올림(§3 D28), v1.32 보충은 키트 0.12.1(0.11.1 의 옛 마이그레이션 이름 받아들이기 — 사용자 VM), v1.33 은 소유자 결정 — STUDIO 사진 페이지 진행 상태를 CRM 화면에도(키트 0.12.2, §3 D28 '진행 표시'), v1.34 는 CRM · ERP 병합 검토(§3 R15 — 확인 사항 Q128~Q143), v1.35 는 소유자 방향(ERP 쪽 일은 AUTOMOTIVE-ERP 에서 · 통로는 추후 MQ)과 MQ 자료 공유 검토(§3 R16 — 확인 사항 Q144~Q157), v1.36 은 소유자 결정 — 고객 사진 페이지의 경매장 사진(KOLON 포함) · 번호판 확인 · 주소 · 수명 · 사진 정보 확인과 키트 0.12.3(§3 D29). 열린 확인 사항 Q25~Q27 · Q29 · Q30 · Q33 · Q35~Q42 · Q44~Q52 · Q54~Q66 · Q70 · Q77 · Q79 · Q87 · Q96~Q98 · Q113~Q120 · Q122 · Q123~Q127 · Q128~Q143 · Q144~Q157(§12, Q99~Q112 는 v1.32 에 결정 · Q121 는 닫힘) |

**변경 이력**

| 버전 | 내용 |
| --- | --- |
| v0.1 | 초안: T 블록 의미 계층 확인, 6단계 파이프라인, 데이터 계약, 수용 기준 |
| v0.2 | 사용자 정의 반영 — 프로세스 [실행 주체 \| 메서드] 6단계, 임베딩 실행 주체 = CRM(§3 D1), 데이터 전송 정의(§3 D2), 문의 파싱 범주 코드 → T 치환 검토 결과(§3 R1) |
| v0.3 | 추가 검토 반영 — 같은 모델에서도 벡터가 달라지는 위험과 벡터북·토크나이저 통합 버전 관리(§3 R2), 데이터 전송 방법·프로토콜 = VM 인스턴스 MQ(§3 R3), C 블록 필드 목록과 후보 생성 규칙 규격(부록 C). 코드북 호환 판정을 MAJOR·space·임베더 기준으로 바꿈(FR-4.1, AC-3) |
| v0.4 | 검토·결정 반영 — 요청 단위 임베더 지문 거부 삭제(§3 R4, 버전 확인은 배포·기동 시점으로), CRM 인코더 TypeScript 단일 구현(§3 R5), `graph.edges[parent]` 6.0 원칙 설명(§2.6), Q1~Q11 결정 기록(§3 D3): 서명 매니페스트, Claude 파싱 현재 계정 한정, 고객 전송에서 시작가·낙찰가 제외, 영어·한국어 우선 + 기타 언어 번역, 브로커 전용 VM, 배치 1, 같은 기종 |
| v0.5 | Q12 결정(번역기 = Claude 현재 계정, 별도 번역기는 추후 버전에서 결정), Q13 설명(§3 R4), Q5 고객 가격 규칙 = 낙찰가 × 1.25(1만원 단위 올림, 시작가·낙찰가 미전송), Q3 계정 고정·개인정보 제거를 CRM-agent 에 구현(§10). 새 확인 사항 Q14(낙찰가가 없는 차의 고객 가격)·Q15(예산 비교 기준) |
| v0.6 | Q14·Q15 결정 — 제시 가격 규칙(§3 D4): 제시 가격 = 적용 가격 × 가산 비율(기본 1.25), 경매 전 = 예측 낙찰가, 유찰 = 희망가, 자사 낙찰 = 낙찰가, 타인 낙찰 제외, 예산은 제시 가격과 비교. 실거래가 설명, 관리 화면(가산 비율 설정, CRM-agent 구현). 새 확인 사항 Q16(실거래가만 있는 차)·Q17(희망가·자사 낙찰 원장 출처) |
| v1.0 | 확정 — Q13(시험에서도 경고만, 거부 없음), Q16(판매 실거래가 제외, 자사 매입은 매입가 기준), Q17(희망가·자사 낙찰 여부는 수집기 확인, §8.7). 기술 스택(§14) 추가 |
| v1.1 | 연동 스택 결정(§3 D5): G9AUTO 프로젝트 Compute Engine, 동일 인코딩 코어(토크나이저 포함), RabbitMQ, 규격대로 검색·저장, MCP 번역 + RabbitMQ, 채널 = WhatsApp Business · Meta Business Suite · HTML 웹 폼, CRM 운영 저장소 PostgreSQL, Cloud Monitoring. 검토: 인코더를 CRM 에 그대로 적용(§3 R6), 전체 TypeScript 전환 호환성(§3 R7). 번역 계약(§8.8), Meta 메시지 정책(FR-6.10). 확인 사항 Q18~Q20 |
| v1.2 | Q18~Q20 결정(§3 D6): R6 권장안 채택(차량 = v6 벡터·노드 그대로, 차량 군집 = v6 그래프 노드, X5 = PostGraphile 읽기 전용, CRM 고객 벡터에 `release_id`), 임베더는 별도 프로세스, **TypeScript 즉시 전환**(R7 주의 사항 반영 — §3 R7 '반영 결과'), 번역 구성은 잠재 기능(계획만, 현재 제작 대상 아님), 채널 정의 = MCP·MQ 로 연결 가능한 모든 통신 객체(현재 확정 3종, 이메일은 지금 선택하지 않음, FR-1.1·FR-1.5). 기술 스택 갱신(§14: TypeScript 운영 구현 · Python 기준 구현 · 이식 현황 §14.6), CRM PostgreSQL 스키마(§14.2), 수용 기준 AC-22·AC-23, 확인 사항 Q21 |
| v1.3 | AUTO AUCTION ANALYSIS 현재 버전 공유 반영(§3 D7): 코드북 6.0.0 · 인코더 enc-2.1.0. 첫 릴리스 `vr-6.0.0-e1` = 코드북 6.0.0 + enc-2.1.0 인코딩 코어. 인코더 버전을 버전 관리에 넣음 — 벡터가 달라지는 원인 V8(인코더 문서 쪽 처리) 신설, 매니페스트 `encoder`, X3 `encoder_version`, 경고 `ENCODER_VERSION_DIFF`(관측 전용, 거부 없음). 수용 기준 AC-24, 인코더 담당 확인 사항 Q22 |
| v1.4 | §3 D8 — 인코더 사실 확인 결과(Q22, enc-2.1.0 저장소 코드 기준) 반영: `search` 는 명령줄뿐(MQ 소비자는 인코더 쪽 P0), 임베더는 Python 3 · onnxruntime CPU · tokenizers, 정규화 없음, 풀링은 ONNX 그래프 안, lot 문장은 배치 32 · 패딩, 수집기에는 희망가만 있음. 매니페스트·정본 추론 모드·골든 절차(캐시 비움, 배치 1 대 32)·X3 `hope_manwon` 갱신, 자사 낙찰 여부·실거래가 종류 칸이 생길 때까지 X3 의 낙찰 차·실거래가 차는 제시하지 않음. **Q21 결정: Python 구현 불필요 → TypeScript 가 기준**(골든은 TypeScript 소유, 내보내기 스크립트 삭제). 문의 파서 보완: 숫자 표 구분(금액·주행·수량을 먼저 읽고 연식은 그 밖에서만), 숫자 구분자 필터(٬ ， ' 등 → 쉼표, 숫자 중간에서 읽지 않음, 0 값 무시). 수용 기준 AC-25 · AC-26, 확인 사항 Q23 |
| v1.5 | §3 D9 — Q23 결정: METHOD 1~4 · 벡터북 · VECTOR GRAPH 를 v6 입력(§3 R6)으로 TypeScript 에서 다시 작성(시험은 대역 데이터, 실제 연결은 인코더 쪽 MQ·X5 뒤). 고객 선호 = 문의 T · 구매 lot · 반응 lot 의 블록별 평균(릴리스 표시), 고객 블록 cb1, 차량 군집 = D 노드, METHOD 3 = X2→X3→제시 가격·제약·재정렬→채널 정책→outbox, METHOD 4 = 선호·affinity·lot boost(릴리스 변경 시 재프로파일링), 벡터북 K·L·Q 블록, VECTOR GRAPH 스키마 v2.0.0(릴리스 혼합 금지). **Python 구현 삭제.** §10 · §11 · §14 갱신, 수용 기준 AC-27~AC-29, §12 는 외부 의존 목록으로 |
| v1.6 | §3 D10 — 시험버전 UI(사용자 요청): `crm trial` 시험 콘솔이 AUTO AUCTION ANALYSIS 인코더 출력 파일(`norm/dashboard_<날짜>.json` 필수, `lot_norm`·`nodes` 선택)을 읽어 METHOD 1~4 · 벡터북 · VECTOR GRAPH 를 돌림. 파일 이름 허용 목록(차량번호·전체 VIN 이 든 수집기 파일은 열지 않음), `ext_lot_id`·노드 key·`vin10` 은 읽을 때 버림, 결과는 `result` 로 판단(상담체결 → 낙찰), 결측 VIN 사슬은 차량 군집에서 제외, KOLON 임시 회차 중복 제거, 질의·lot 공통 시험 T(arctic-embed 아님, 화면마다 표시), METHOD 3 은 dry run(발송·outbox·검색 저장 없음). 같이 고친 것: 문의 자체를 고객의 마지막 수신으로 계산(24시간 창), 벡터북 자유 문장은 개인정보를 지운 뒤 벡터화·보관, 제조사 별칭(KG모빌리티 등). AUTO AUCTION ANALYSIS 쪽에서 확인한 사실(웹 앱 배포 접근 설정, canon 결함 등). Q24 — AUTO AUCTION ANALYSIS CRM 문서(S2·S8)와 고객 발송 정책 충돌. 수용 기준 AC-30 |
| v1.7 | §3 D11 — Q24 결정(사용자): ① 경매 출품 차량 정보·사진은 **CRM 승인 뒤에만** 밖으로 보냄 — METHOD 3 발송 계획은 `pending_approval` 로 저장, 사람이 관리 화면 "발송 승인"에서 승인하면 그때 outbox 에 들어감(같은 트랜잭션), 반려하면 보내지 않음. 승인자 · 시각 · 메모를 남김(마이그레이션 `003_dispatch_approval`). METHOD 4 정밀도는 승인된 발송만 셈. ② **원화(KRW) 가격이 기본**, 고객별 견적 통화 USD · EUR 환산 가능 — 원화 제시 가격 ÷ 환율, 10 단위 올림, 원화 병기. 환율은 관리 화면에서 설정(이력). 발송 계획은 채널 × 견적 통화로 나눔. ③ 시험 콘솔용 **웹 페이지** — 서버 없이 브라우저 하나로 여는 HTML 파일(`npm run trial-page`), 문의 문자열을 직접 입력해 METHOD 3 을 시험. VECTOR GRAPH 스키마 2.1.0(Dispatch `status` · `currency`). 수용 기준 AC-31~AC-33 |
| v1.8 | §3 D12 — WhatsApp 사용자 결정: 개인용 WhatsApp → WhatsApp Business 앱 → 공존(Coexistence), 과거 대화 가져오기 허용 + 이 Claude 세션으로 분류한 학습 데이터(패턴 학습용, 분류기에 적용), AUTO AUCTION ANALYSIS 수집 사진 = G9 자체 사진(담당 승인 뒤 발송), Meta 정책을 따름. 수신 구현: `crm wa-webhook`(루프백, TLS 프록시 뒤, 원본 바이트 HMAC, 3.5 MiB, 수신함 한 줄 뒤 200) · `crm wa-worker`(고객 등록 · wa_id/BSUID · 메시지 로그 · 분류 · 24시간 창 · 문의 · 수신 거부), 대화 내보내기 가져오기, 분류 체계(문의 · 파일 요청 · 서류 요청 · 송금 · 기타, 다중 분류 · 근거 · 출처), 학습 데이터 도구(`export-for-labeling` → `import-labels` → `train`), 관리 화면 메시지 로그. 발송기는 만들지 않음(`WA_SEND_ENABLED=false`). 마이그레이션 `004_whatsapp`. §3 D13 — 요청 2(검색 품질 정량화 방법론 `docs/search_quality_methodology.md` · 평가 도구 `crm eval-search`), 요청 3(구조 인코딩 — 색상군 · 옵션 · 인승 · 사고 조건을 X2 필터와 부분 C · O 로, X3 `facts` 로 다시 판정), 요청 4(차종 범위 밖 차량은 어디에도 추천하지 않음, `MODEL_UNRESOLVED`), 요청 5(X3 유사도 기준 = 절대 ∧ 1위 대비 상대, 지문별, `BELOW_THRESHOLD`). 받는 사람별 발송 문구(F1). FR-1.6~1.8 · FR-2.21 · FR-4.10 · FR-5.6 · FR-6.13 · FR-6.14, §8.9 수신 계약 · §8.10 계약 제안(AUTO AUCTION ANALYSIS 합의 필요), 수용 기준 AC-34~AC-43, 확인 사항 Q25~Q29 |
| v1.9 | §3 D14 — 사용자 정의(원문 그대로 기록): AUTO AUCTION ANALYSIS 정규화 분류 = 차종·세대 > 하위군 > 클러스터, CRM 역할 = 키워드 > 벡터북 분류 기준 임베딩 > T 블록 인코딩 > AUTO AUCTION ANALYSIS 반환 [그룹 정보] > 고객 결과 출력. 요청 1(대화 내보내기 — 추후 업로드) · 2(WhatsApp Business — 예정)는 대기로 기록. 요청 3: 차급만 말한 문의는 `class` 모드(C 블록 정규화 값만, T 기준 없음, `c_profile`), "아무거나"는 `anything` 모드(고객 데이터 있음 → 선호 T + 그룹 선호 가점, 없음 → 문의 id 로 고정한 차종·세대별 무작위). 요청 4.1: 처리 순서 A0 하드 필터 → 1차 W > D > I 하향 빔(VIN 이 없는 차는 제조사 > 차종 > 세대 G 사슬) → 2차 C 노드 유사도 → 모드별 가중합, 시험 대역이 단계를 보고. 요청 4.2: 차종·세대 범위(세대 표 41 차종 · 102 세대, 모호한 이름은 연식 또는 합집합 + 표시), 인승(제원 → 하위군), 옵션 · 색상(관측값), 외판·골격 판정 키(`no_judgment` · `paint_max {n, op, strict}` · `frame_accident` · `frame_clean`, 설정 `accident_frame_counts_paint`), 차량 제원 9종(`spec` 모드 · 모든 결과의 `details`), 목록 밖은 반환하지 않음(내부 `lot_key` · `price` 만 — Q34). X2 `mode` · `scope.generations` · `spec` · `n_block` · `anything`, X3 `details` · `group` · `checks`(`listing` · `facts` · `flags` 없앰), X4 9종 + 그룹 이름, 봉투 `schema_version` "2". 고객 문구는 차종·세대 > 하위군 묶음(경매장 · 출품번호 · 경매일 없음), 승인 카드에 내부 표. FR-2.21 · FR-4.10 · FR-5.6 · FR-6.13 · FR-6.14 갱신, FR-6.15 · FR-6.16 신설, §8.2 · §8.3 · §8.4 · §8.10(→ `docs/AAA_SEARCH_CONTRACT.md`), 수용 기준 AC-44~AC-47, 확인 사항 Q30~Q38 |
| v1.9.1 | §3 D14 검토 결함 수정(실데이터 점검 · 적대적 검토): 골격 사고를 빼 달라는 문구("골격 사고 있는 차 제외", "no frame-damaged cars")는 `frame_clean`, 판수와 함께 말한 차대·골격 사고 없음("골격 무사고 도장 2판")은 `paint_max {n, frame_clean: true}`(두 키 모두 통과). 차종·세대: 표가 모르는 세대 문자열은 세대 미상처럼 연식으로(±1 안 = 미확인) 정하고 그때는 AAA `checks.generation` 통과가 결정, 괄호 속 코드 · 서수로 세대를 읽음, 모델 이름이기도 한 코드("7시리즈 G70")는 차종 옆에서만 읽고 그 모델(제네시스 G70)은 빼며, 다른 제조사 옆 코드 단독("마쯔다 MX5")은 읽지 않고, 하위 차종의 세대가 상위 차종을 좁히며("렉스턴 Q200"), 표가 풀지 못하는 세대 낱말("1세대 카니발", "카니발 KA5")은 `generations_unresolved` → MODEL_UNRESOLVED. 아무거나: 그룹 선호만 있는 고객은 "고객 그룹 선호 기반(선호 벡터 없음)"(`anything_basis: "group"`, AAA 무작위 후보를 그룹 선호로 정렬), 차급 없는 "디젤 아무거나" · "국산 아무거나"는 `anything` 모드에서 연료 · 티어로 후보를 좁힘(`exclude_codes`, CRM 재확인). 그룹 선호는 가장 구체적인 단계(클러스터 > 하위군 > 차종·세대 > 차종)의 가중치. 차급 모드: 함께 말한 연료 · 변속은 부드러운 C(제약 아님, "선호 C 불일치" 표시), 순서는 s_C 수준 안에서만 노드 돌리기, "국산경차" · "중고경차"도 경차, "수입 승합 · 화물 · 경차 · 쿠페"도 수입. 고객 문구: 같은 이름의 하위군은 한 줄, 영어 머리글이 겹치면 페이스리프트 표시, X4 하위군 이름은 본문에 찍힐 때만. 계약: X3 `c_profile` = C 6칸 + `body_config`(코드만, 그 밖 칸은 버림), `noted.type` = 코드북 수리 유형, 시험 대역은 하위군 인승을 채우고 `unknown_symbol` 을 상한 없음으로 읽음 |
| v1.10 | §3 D15 — Q31 · Q32 · Q34 사용자 결정(원문 그대로 기록)과 구현. **Q31:** 골격 사고 = 2랭크(쿼터패널 · 루프 · 사이드실) 교환 또는 A · B · C 랭크의 판금·용접 · 교환 — 2랭크의 도장 · 판금은 골격 사고가 아님(자동차관리법 기준). `AccidentJudgment.frame_es` → `frame`(새 뜻), `frame_paint` 삭제, 위치마다 분류 집합 `judged[].classes`, 설정 `accident_frame_counts_paint` · X2 `frame_counts_paint` 삭제(예전 키는 읽을 때 버림), KOLON 목록 무사고 = 골격 사고 없음. **Q32:** 도장 n판 = 외판(P01 · P02 · P03 · P04 · P06 · P07 · P08, 13곳 — P05 제외)의 도장 · 판금·용접 위치 수, 표기 "외판 n판 도장" — `outer_min` · `outer_max`, `paint_max` 가 이 값을 읽음, 교환만은 세지 않음, 도장 이력 없음 = 외판 0판 도장(무사고 술어 아님), 완전무사고 → `no_judgment`, 외판 n판 = 정확한 키, "외판 교환 n판"은 키가 아님(승인자 표시). **Q34:** 차량 식별키 = VIS(VIN 10~17자리) — X3 `vis`, `Vehicle.vis`, X4 `items[].vis`, 마이그레이션 `005_vis`(`crm_lots.vis` · 재고번호 `stock_no`), 승인 카드 · 시험 화면 VIS 열, 고객 문구는 자사 재고(낙찰 · 매입)만 "재고번호 {VIS}", `lot_key` 는 내부 출품 참조, 내부 가격 그대로. 실제 회차 다시 셈(목록 표시만). FR-2.21 · FR-5.6 · FR-6.16 갱신, FR-6.17 신설, §8.3 · §8.4 · §10 · §14.2, 계약 `docs/AAA_SEARCH_CONTRACT.md` 1.1, 수용 기준 AC-48 · AC-49, Q31 · Q32 · Q34 결정, 새 확인 사항 Q39~Q42 |
| v1.11 | §3 D16 — 사용자 요청(원문 그대로 기록) "1. GCP 상에 VM 인스턴스 생성 2. APP script URL 생성 요청"과 답 2개(VM = CRM VM + MQ VM 둘 다, Apps Script = CRM 화면). 이 세션은 GCP 자격 증명이 없어 **사용자가 실행하는 설치 키트** `g9-crm-kit-v0.4.0.tgz` 로 전달: `cloud/bootstrap.sh`(Cloud Shell — 전용 서비스 계정 2 · CRM 전용 버킷 · Cloud NAT · 방화벽 · VM `g9-crm` · `g9-mq`, 외부 IP 없음, IAP SSH), `setup_mq_vm.sh`(RabbitMQ TLS 5671 만 · 자체 CA · vhost `/vector` · `/crm` · 최소 권한 계정 `crm` · `aaa` · 공용 토폴로지, `g9mq`), `setup_crm_vm.sh`(PostgreSQL 16 + pgvector · Node 22 SHA-256 확인 · systemd 4개 · `g9crm`), MQ 접속 정보는 VM 끼리 파이프로. 버킷 다리 `crm cloud-sync`(`src/cloud/gcs.ts` · `bridge.ts` — 요청 처리 → 상태 파일 3개, 가린 사본만), Apps Script CRM 화면(`cloud/apps_script/` — 발송 승인 · 메시지 로그 · 요약, 웹 앱 URL 은 사용자가 배포), 선택 웹훅(`WEBHOOK_HOST` — caddy · `/webhooks/whatsapp`). 패키지 0.4.0, `crm version`. 운영 안내 `cloud/README.md`. FR-6.18 · FR-6.19, §10 · §14.1 · §14.4, 수용 기준 AC-50~AC-53, 새 확인 사항 Q44~Q54. 검토 반영(같은 판): 버킷 정책을 CRM 서비스 계정 · 승인자 · 프로젝트 소유자로 좁히고(편집자 · 뷰어 편의 권한 제거) 소프트 삭제 끔, 방화벽 차단 규칙 `g9-deny-ingress`(웹훅 외부 IP 에 SSH 가 열리지 않게), MQ 토폴로지 적재를 rabbitmq 계정이 읽을 수 있는 사본으로, 요청 잡기 표 `crm_cloud_requests`(마이그레이션 006 — 동시 실행 · 결과 재전송 때 한 번만 적용), 구분 기호가 여럿인 전화번호 가림, 메모 200자, 화면의 분류 체크 · 고객 메시지만 분류 · 읽기 실패 때 보던 것 유지, 관리 화면은 PC 의 IAP 터널로만(웹 미리보기 안 됨) |
| v1.12 | §3 D17 — 사용자 요청(원문 그대로 기록) "APP script 배포 완료>고객 인쿼리 입력 값 확인 창이 없음&&AAA 반환 값 확인 창도 없음". Apps Script 첫 탭 **문의·검색**: 최근 14일 문의(300건) + 문의 시험 20건, 문의마다 **입력 값**(시험 콘솔 읽은 조건 문구) · **AAA 반환 값**(대역 `mq` 저장된 검색 · `aaa-norm` 시험 대역 · `none` 연결 전, 기준 · 4.1 단계 · 결과 표 · CRM 판단 · 제시 가격). 새 요청 `INQUIRY_TEST`(→ `state/tests/<id>.json`, 20건, 요청 파일은 답 뒤 지움), 새 상태 파일 `state/inquiries.json`, 요약 `inquiries_today` · `tests`. AAA 연결 전 대역: `CRM_AAA_NORM_BUCKET` 이면 AAA 버킷 `norm/` 일자 파일로 시험 콘솔과 같은 세계 · 시험 실행(`src/cloud/aaa-norm.ts` · `inquiries.ts`, PGlite 없이 메모리, "시험 대역 T(문장 임베딩 아님)"). 설치 `AAA_NORM_BUCKET` — IAM 조건으로 `norm/` 읽기 · 목록만, 균일 액세스가 아니면 멈춤. `Code.gs` `crm-0.4.1`(`getTest`), 키트 0.4.1. FR-6.20 · FR-6.21, §10, 수용 기준 AC-54~AC-56, 새 확인 사항 Q55~Q58 |
| v1.13 | §3 D18 — 사용자 결정(원문 그대로 기록) "권장 순서 수용>1.2.3 순차 진행 요청": ① norm/ 읽기(키트 0.4.1, 끝남) ② AAA 탐색 worker + CRM MQ 클라이언트 → 실시간 검색 X2 → X3 을 RabbitMQ 로, norm/ 는 대신 경로 ③ X5 를 VPC 내부 HTTP 로. 구현(키트 0.5.0): `AmqpSearchClient`(amqplib 2.0.1 — TLS · 자체 CA, confirm · mandatory, `crm.search.reply` passive · 수동 ack, 형식 오류 → DLQ, 제한 시간 20초, 라우팅 불가 = "AAA worker 없음", 끊기면 실패 처리 · 재연결, `vector.control` → 기존 release 처리에 꽂음), 검색 대역 순서 mq → aaa-norm → none + 차단기(60초~10분), `crm mq-check` · `g9crm status` MQ 줄, `HttpLotSource`(`POST /x5/lots`, 메타데이터 ID 토큰 audience `g9-aaa-x5`, 재시도 · 검증), `crm x5-check`, bootstrap `AAA_VM`(태그 `g9-aaa` · 방화벽 `g9-allow-x5` · `CRM_X5_URL`). 계약: `SpaceReadyEvent` · `ReleaseActivatedEvent` · `ErrorCode.INVALID_REQUEST`. AAA 쪽 사양 `docs/AAA_MQ_WORKER.md` · `docs/AAA_X5_HTTP.md`. 실제 RabbitMQ 시험 5건 포함 696건. X5 = PostGraphile(Q18)을 HTTP 로 바꿈. 열린 기본값 Q59~Q66 |
| v1.14 | §3 R8 — 사용자 요청(원문 그대로 기록) "시험 버전 결과는 작동함. 실제 경매 출품 내역(현재 진행 \| 예정) 반영 검토 요청"의 검토. 지금: MQ 검색은 원장 전체(지난 회차 포함)에서 찾고 낙찰만 빼며, X3 예측 낙찰가가 늘 비어 예정 출품은 모두 "적용 가격 없음", 경매 중 결과는 실시간 작업이 끝난 뒤에야 원장으로. 제안(계약 1.2 초안): 출품 상태 `listing_state` · `state_at`, X2 `filters.listing`(예정 · 진행 중 · 최근 유찰 창, VIS 하나), 예측 낙찰가 저장 · 반환, 수집기 DB 를 1분 안에 따름, 후보는 창 · 범위를 먼저 SQL 로. 이번 구현: 결과 표기 — 상담체결 · 후상담 낙찰 → 낙찰, 출품취소 → 취소, 미확인 · 모르는 표기 → `RESULT_UNKNOWN`(제시 안 함). 699건. 열린 질문 Q67 ~ Q69 |
| v1.15 | §3 D19 — 사용자 결정(원문 그대로 기록) Q67 "권장 사항 수용: 유찰분 한정 희망가>후보군 입력" · Q68 "경매일.경매 종료 시각(통상 ~18:00 이전)" · Q69 "3사 동일 원칙 적용 … CRM 담당자 승인 책임 하에 외부 반출 허용" 과 검토 요청 "AAA 경매 개시 \| 경매 종료 상태 인식>상태 인식 정보>CRM 전송". 검토: 세 사이트 모두 개시 · 종료 신호가 있고(K Car `AUC_STAT_NM` · 시작~종료, 오토벨 카드 표시 · 회차 시작, KOLON `auc/status` 후상담 마감) 공지 시각은 이미 수집되지만 AAA 는 회차 상태를 기록 · 전송하지 않음. 계약 1.2(`docs/AAA_SEARCH_CONTRACT.md` §8): 출품 상태 · 회차 상태(X3 · X5 `price`), X5 `starts_at` · `ends_at`, X2 출품 창 `filters.listing`, vector.control 회차 알림 `auction.round.<state>.<source>`. 구현(키트 0.6.0): 판정(회차 개시 전만 경매 전, 개시 뒤 `IN_AUCTION`, 유찰은 경매 종료까지 · 그 뒤 `PASSED_CLOSED`, 종료를 모르면 18:00 KST), `RoundTracker`, 화면 상태 · 회차 줄, `g9crm status` `[경매 회차]`, Apps Script `crm-0.6.0`. 712건. Q67 ~ Q69 결정 |
| v1.16 | §3 R9 — 사용자 MQ 문의 시험 결과(model · 연식 2021 ~ 2023 · 출품 창, "후보 0대 · 검색 0대 · 추천 0대 · 제외 0대 → 영업 담당자")의 검토. 0대는 AAA 쪽: 7.12.1 은 1차 후보(노드 빔 · T 상위 k×5)를 원장 전체에서 T 로 먼저 고르고 범위 · 연식은 그 뒤에 봄 — 시험용 해시 T(Q63)로는 범위 안 출품이 우연히만 듦, "사다리 범위 전체"는 결과가 없을 때의 기본 표기. CRM 결함 1건: T 기준(시험용 해시 지문 행 0.400)이 MQ 에서 해시 T 와 AAA 출품 T 의 코사인(≈ 0)에 걸려, AAA 가 범위 안 출품을 돌려줘도 모두 빠졌을 것. 수정(키트 0.6.1): T 기준은 X3 `observed.embedder_fingerprint_match` 일 때만(Q70 기본값), 시험 세계는 그 값을 정직하게, 4.1 줄에 사다리 "—" · AAA A0 제외(`diagnostics.excluded`) · 후보 0대 이유. 714건. Q70 |
| v1.17 | 사용자 요청(원문 그대로 기록) "1. Whatsapp buisness 계정과 webhook 진행 방안 검토" · "2. CRM 추가 기능 UI 시안 생성 요청 — 고객별 로그 진행 현황 · 고객별 거래 진행 현황 (Inquiry > Searching > Proposal[stock\|price] > … > Documentation[Request\|Transmitted])". §3 R10 — 2026-10 Meta 문서 확인: +82 공존 지원, Embedded Signup v2 · v3 는 2026-10-15 종료(v4 만), 직접 개발자는 App Review 불필요 · 개발 모드에서 앱 역할자에게 권한 표시, Tech Provider 접근 확인 폐지, 2026-10-01 요금 개편(서비스 메시지 번호당 월 1,000건 무료 · 창 안 유틸리티 과금 · 결제 수단 없으면 서비스 메시지 중단). 권장: 공존 그대로, G9 자체 앱 ES v4 먼저(P1) → 안 되면 Tech Provider · 파트너, 웹훅은 도메인 + CRM VM(W1), 진행 순서 11단계(`docs/WHATSAPP_ONBOARDING_REVIEW.md`). §3 D20 — 거래 14단계(영업 · 계약 · 결제 · 출고·서류)와 기록 방식(자동 · 메시지 분류 제안 · 담당자 확정), 화면 시안 4장(Design 캔버스, 가짜 데이터), 데이터 초안. 코드 변경 없음. Q28 · Q53 기본값 갱신, Q71 ~ Q76 |
| v1.18 | §3 D21 — 사용자 요청(원문 그대로 기록) "1. https://web.whatsapp.com/ whatsapp 유사한 UI시안 생성 요청" · "2. GPT>UI시안 생성 요청 예정. GPT 첨부할 material 목록 생성 요청". ① 같은 Design 캔버스의 새 페이지 "대화 (WhatsApp형)": PC(메뉴 띠 · 대화 목록 · 대화창 · 고객 · 거래 정보)와 휴대폰 2장 — 배치만 비슷하게, WhatsApp 로고 · 색 · 배경 무늬는 쓰지 않음. ② `docs/ui-drafts/gpt-pack/` — 첨부 목록 · 의뢰서와 요청문 · 디자인 토큰 · 화면 명세 · 가짜 데이터, 보내지 말 것 목록. 코드 변경 없음. Q77 |
| v1.19 | §3 D22 — 사용자 요청(원문 그대로 기록) "UI 시안 생성 완료>첨부 완료 / 완료 디자인 적용>컨트롤 생성 요청"(GPT 시안 `G9-CRM-Elegance.html` · 묶음). ① Apps Script 화면을 시안 체계로 다시 만듦 — 메뉴 띠(휴대폰 아래 탭) · G9 AUTO TRADERS 로고(원본을 잘라 줄인 PNG) · 밝게/어둡게/기기 설정 · 탭 7개(대화 · 고객 로그 · 거래 진행 · 발송 승인 · 문의·검색 · 메시지 로그 · 요약). 시안 HTML 은 그대로 쓰지 않음(Q77). ② 컨트롤: 거래 14단계(`crm_deals` · `crm_deal_events`, 마이그레이션 `007_deals`) · 고객 메모(`crm_customer_notes`) · [승인 요청](쓴 글 → 발송 승인 대기, 24시간 창 · 수신 거부 확인) · 분류가 제안하는 거래 단계 · 탐색 · 제시 자동 이동(Q73). 요청 5종 `DEAL_CREATE` · `DEAL_STAGE` · `DEAL_EDIT` · `CUSTOMER_NOTE` · `MESSAGE_DRAFT`, 상태 파일 `state/customers.json`, Apps Script `crm-0.7.0`. Q72 ~ Q76 은 기본값으로 구현. Q78. 시험 725 |
| v1.20 | §3 R11 — 사용자 답(원문 그대로 기록) "Q28: …>whatsApp business계정 가입 완료>URL확인 요청: https://web.whatsapp.com/" · "Q53: …>APP script URL 사용 검토" · "Q71~Q76 기본값 …>확인>ERP연동 예정" · "새 기본값 Q78 …>확인". ① web.whatsapp.com 은 휴대폰 앱의 '연결된 기기' 화면 — 연결 · 웹훅 설정 곳이 아니고 CRM 이 쓸 공식 API 도 없음. Q28 = P1 결정. ② Apps Script URL 은 웹훅으로 쓰지 않음(요청 헤더를 못 읽어 `X-Hub-Signature-256` 확인 불가 · 302 · 상태 코드 지정 불가 · 경매 웹 앱과 할당량 공유 · 원문이 개인 계정 · 버킷을 거침). Q53 기본값을 W2′(Cloud Run `*.run.app` 통과 전달 → CRM VM 내부 IP, 도메인 · 공개 IP 없음)로. ③ 진행 순서 고침 — v1.17 순서로는 한 번뿐인 이력 동기화를 잃을 수 있었음(연결 전에는 없는 ID 를 `cred set wa` 에 요구, 콜백 · 필드 구독 · 앱 구독이 동기화 뒤). ④ Q71~Q76 · Q78 결정(키트 0.7.0 그대로, 코드 변경 없음), ERP 연동 Q79 · 공존 준비 확인 Q80 추가. 키트 0.8.0 후보 목록. `docs/WHATSAPP_ONBOARDING_REVIEW.md` 1.1(§7). 문서만 — 키트 0.7.0 그대로 |
| v1.21 | §3 D23 — 사용자 답(원문 그대로 기록) "1. 키트 0.8.0을 만들까요?> 네" · "2. 없습니다.>W2 진행" · "3. Automotive ERP 진행 중에 있음. 구상 예정 임. ERP 접속 포인트만 형성>추후 구현에서 접속 포인트 사용 예정" · "4. 브라우저\|앱 2가지 다 사용>브라우저 기반 연동 이용 예정". 키트 0.8.0: ① Cloud Run 중계(`WEBHOOK_MODE=cloudrun` — `*.run.app` 이 요청을 바꾸지 않고 VM 내부 IP:8791 로, VM 외부 IP 없음, 요청 로그 제외) ② 웹훅 '연결 전' 모드(`cred set wa-hook`) · 자기 uid · DB 계정 `crm_wa_ingest` · 비밀 파일 셋으로 나눔 ③ `wa connect`(1회용 Embedded Signup v4 페이지 · 코드 교환 · 계정 확인 · `subscribed_apps`) · `wa status` · `wa subscribe` · `wa sync`(24시간 · 웹훅 도착 뒤 · 종류마다 한 번) · `privacy` ④ 웹훅 `smb_app_state_sync`(연락처 이름) · `account_update` ⑤ ERP 접속 포인트(`crm_erp_outbox` · `erp_ref` · `erp feed\|ack\|link\|unlink\|status` · 계약 `erp-feed/0.1`, `docs/ERP_INTERFACE.md`). Q53 = W2′ 결정, Q80 = 브라우저 결정. 검토(5관점 · 반박 검증)에서 확인된 9건 중 8건, 고친 뒤 독립 확인에서 나온 5건 고침. 시험 857 |
| v1.22 | §3 D23 보충 — 사용자 알림(원문 그대로 기록) "https://developers.facebook.com/apps/ 현재 로그인 가입 상태" · "LLM용복사 첨부"(Meta 문서 *Facebook Login for the Web with the JavaScript SDK*). 첨부 문서와 Embedded Signup 구현 안내를 연결 페이지에 맞춰 봄: SDK 불러오기 · `FB.init` · `FB.login` 은 연결 페이지가 이미 함(일반 로그인의 `scope` · `/me` 대신 구성 ID). 빠져 있던 것 — **유효한 OAuth 리디렉션 URI**(Meta 는 연결을 연 페이지의 도메인이 JavaScript SDK 허용 도메인과 리디렉션 URI 둘 다에 있어야 결과를 돌려줌)를 cloud/README 10장 2번 · bootstrap 끝 안내 · 연결 페이지 안내에 넣고, 개발 모드에서는 앱 역할이 있는 계정만 로그인된다는 안내를 더함. 키트 0.8.1(안내 문구만 — 0.8.0 설치본은 다시 설치하지 않아도 됨) |
| v1.23 | §3 D23 보충 — 사용자 요청(원문 그대로 기록) "0.8.x를 WEBHOOK_MODE=cloudrun>powershell 설치 실행 프롬프트 생성 요청". `windows/g9crm-install.ps1`(키트와 따로 받는 PC 파일, Windows PowerShell 5.1 · 7): 키트 SHA-256 확인 → `gcloud cloud-shell scp` 로 Cloud Shell 홈에 키트와 실행 파일 → `gcloud cloud-shell ssh --authorize-session` 으로 `WEBHOOK_MODE=cloudrun AAA_NORM_BUCKET=g9-g9auto-data AAA_VM=g9-collector` bootstrap 을 Cloud Shell 안에서 백그라운드로(끊겨도 계속, `-Watch` 이어 보기, 두 번 시작 안 함) · gcloud 가 없으면 `-Manual`(붙여넣을 한 줄을 클립보드로). 비밀 값을 묻거나 저장하지 않음. 성공은 Cloud Shell 쪽 실행 파일의 결과 줄(`G9CRM-RESULT`)로만 판정 — `gcloud cloud-shell ssh` 는 원격 종료 코드를 버림(Windows 의 plink 경로에서는 1 만 전함). 검토(5관점 · 지적마다 반박 검증): 21건 중 확인 16 · 불확실 2 · 반박 3 → 확인 · 불확실 모두 반영. 고친 뒤 확인(2관점 · 반박 검증)에서 4건 더 고침 — `-Watch` 할 설치가 없을 때 설치 명령 안내, 앞선 실행의 journal 줄, 로그에 나온 gcloud 명령은 `gcloud.cmd` 로, 다시 실행 명령에 처음 옵션 그대로(경로는 작은따옴표) · 1건 반박(프로젝트 확인에 `--quiet` 만 반영). 키트 0.8.2 = 0.8.1 + cloud/README 3장 설명 + bootstrap 이 VM 설치 로그를 이번 실행의 줄만 따라감(`journalctl --since` — 앞선 실패한 실행의 `!!` 줄이 성공한 재실행의 경고로 세어지던 것, 고친 뒤 확인에서 나옴; CRM 코드는 같음). 시험: 실행 파일(bash)과 스크립트 전체(PowerShell 7 + Windows · OpenSSH 식 종료 코드의 가짜 gcloud), PSScriptAnalyzer 5.1 호환 규칙 0건 |
| v1.24 | §3 R12 — 사용자 요청(원문 그대로 기록) "whatapp이 아닌 telegram web 버전과  webhook 진행 검토 요청". 앞서 실제 공존 연결(`sudo g9crm wa connect`)에서 Meta 가 "파트너 앱에 온보딩에 필요한 고급 WhatsApp Business 관리 및 메시지 권한이 부족합니다"(#2655111)로 막음 — 앱 검수(고급 액세스) · 비즈니스 인증 없이는 공존 불가(Q28 P2/P3 경우). 그 전 단계는 실제로 끝남: 키트 0.8.x Cloud Run 중계 · `cred set wa-hook`(웹훅 403 정상) · `wa app` · `privacy` · Meta 앱 설정(JSSDK 허용 도메인은 경로 없이). Telegram 검토(5관점 · 사실마다 독립 확인, 127건 중 확인 90 · 정정 3 · 확인 불가 7): Telegram Web 은 API 없음 · 공식 길은 Bot API, '직원 Telegram Web + CRM 웹훅'은 Telegram Business 챗봇 연결(받은 · 보낸 · 수정 · 삭제 미러, 심사 없음, 연결 전 이력 없음, 봇 대신 발송은 24시간), 웹훅은 지금 중계에 경로 하나, 시장은 WhatsApp 우세국이 대부분이라 '대신'보다 '추가' 권장, 코드 영향 · 키트 0.9.0(수신) → 0.9.1(발송) 제안, 새 봇 · 새 토큰 필수. 확인 사항 Q81~Q86 |
| v1.25 | §3 D24 — 사용자 답(원문 그대로 기록, 회사 번호는 가림) 1~7: Q81 "진행 예정>현재 단계: 메타 비지니스 인증 절차 진행 중" → P2 계속 · Q82 "추가: 권장 수용" · Q83 "회사 계정에 봇 연결>웹훅>CRM어플 응대: 검토 요청(현재 WhatsApp 방식 동일)" → 같은 구조로 됨(검토 ③) · Q84 "현재 메타 등록번호 +82 10…5991 동일 적용, 기존 봇 사용>봇 이름: g9yangs" → 경매 분석 알림 봇이면 새 봇(확인 필요) · Q85 "웹훅(현재 WhatsApp 메서드 인스턴스 적용), 받기 먼저" · Q86 "고려대상 아님…" · 7 "검토요청: Telegram으로 갈 때 제약: 24시간 안에 메시지를 보낸 대화뿐 * 보완방안: 고객 입력 메세지.데이터>웹훅>CRM앱>GCP저장소 * 참고사항: Telegram Business 계정 연간 구독 신청 완료" → 24시간은 봇 대신 발송에만, 받기는 제한 없음 · 제안한 보완이 곧 0.9.0 수신 구조(메시지 → VM PostgreSQL, 첨부 20MB 이하 → CRM 버킷), 남는 것은 웹훅 미전달 24시간 보관 · 20MB 초과 · 창 밖 발송(검토 ⑦). 키트 0.9.0: Telegram 수신기 · 작업 · 마이그레이션 010 · `cred set telegram` · `tg webhook\|status\|allow\|deny` · 화면 · /privacy. 적대적 검토(보안 · Telegram API · 작업 · 운영 · 화면 5관점, 확인 21건 · 반박 2건) 뒤 두 번 고침 — 허용된 계정은 연결 상태로 보류하지 않음 · 보류 · 허용 경쟁 정리 · 일시 오류는 미루고 잃지 않음(연결 조회 · 첨부) · 첨부를 바꾼 수정 반영 · 자동(부재 · 인사 · 예약) 메시지 구분 · 이름 없이 `tg allow` 는 목록만 · `cred set telegram` 이 저장 전에 봇 표시 · 주소가 바뀌면 설치가 웹훅 다시 등록 · AI 해석기에 고객 이름 가림(차 이름 낱말은 그대로) · 승인 카드에 문의한 고객 이름도 가림 · /privacy 문구. 새 확인 사항 Q87(지운 메시지 — 기본값 남기고 표시) |
| v1.26 | §3 D24 보충 — 사용자 보고(VM 화면 그대로): "봇 확인(getMe) 실패: Telegram Bot API 에 닿지 못했습니다(getMe · TypeError) — VM 에서 api.telegram.org 로 나가는 연결을 확인하세요" → 원인: Node.js 22 의 주소 자동 선택(autoSelectFamily)이 주소마다 250ms 만 기다림 — VM 은 IPv6 경로가 없어 IPv6 시도는 바로 실패, 유럽의 api.telegram.org 는 TCP 연결에 250ms 넘게 걸릴 수 있어 IPv4 시도도 끊김(fetch failed · AggregateError ETIMEDOUT/ENETUNREACH). 키트 0.9.1: 모든 `crm` 프로세스 IPv4 먼저 · 주소당 5초(`net-defaults.ts`), Bot API 실패 메시지에 원인 코드, 토큰 명령은 응답 없는 호출을 1.5초 · 3초 뒤 다시(반복해도 안전한 호출만), 안내에 `curl -sI https://api.telegram.org`. 실제 소켓 재현 시험(느린 IPv4 + 닿지 않는 IPv6 — 0.9.0 설정 실패 · 0.9.1 응답). Telegram 발송기는 0.9.2 로(VM 문구 고침 — Apps Script `crm-0.9.0` 은 그대로, 화면의 '발송 0.9.1' 문구는 발송 판에서) |
| v1.27 | §3 R13 — 사용자 요청(원문 그대로) "1. 첨부 파일 확인 요청>CRM 바이어 탭>바이어 정보\|계약 내역\|대차 내역>정보 연동 검토" · "2. Telegram 친구 목록과 바이어 정보 연동>'고객을 고르세요' 탭에서 바이어 대화 기능 활성화" → 첨부 = Q79 의 ERP(브라우저 단일 HTML 앱 · 원장 JSON · 서버 없음). 권장: ERP 원본 · CRM 읽기 전용 거울(바이어 · 계약 · 대차만, 원가 · 이익 · 거래처 · 차량번호 제외), 바이어 ↔ 고객은 전화(WhatsApp) · 연락처 매칭과 손 연결(Telegram), 계약 ↔ 거래는 `erp_ref`, 단계 7~14 는 제안. Telegram 챗봇은 연락처 · 대화 목록을 읽지 못하고 먼저 말을 걸 수 없음 → Telegram Desktop 연락처 내보내기 JSON 매칭 + 대화 탭 '바이어' 목록 · [Telegram · WhatsApp 에서 열기]. 확인 사항 Q88~Q95, 만든 것 없음(`docs/BUYER_LINK_REVIEW.md` 1.0) |
| v1.28 | §3 D25 — 사용자 답(원문 그대로, 드라이브 계정 주소는 가림) Q88~Q95: 1차 Google Drive 일 마감 원장 자동 읽기(2차 ERP 연결은 확정 아님) · ERP 원본 · CRM 읽기 전용 · 4.3 표 · 연결된 고객만 전체 번호 · MTProto · 바이어 전체 + 정렬 6가지 · 1차 제안만 · 한 번에. 키트 0.10.0: ① VM 이 메타데이터 토큰 → IAM Credentials(역할 없는 `g9-crm-drive` 의 15분 `drive.readonly`) → Drive 로 최신 마감 원장(이름의 날짜)을 30분마다 읽어 바이어 · 계약 · 대차만 한 트랜잭션으로(원장 파일은 메모리에서 버림, 실패하면 이전 거울) — 서비스 계정이 자기 토큰을 다시 못 만드는 Google 규칙 때문에 VM 계정과 따로 ② 회사 Telegram 계정 세션(GramJS 2.26.22 고정 — StringSession 만, 호출 5종만): 연락처는 맞은 것만 저장, 승인한 초안을 회사 계정으로(간격 · 하루 상한 · 72시간 · FLOOD/PEER_FLOOD 멈춤 · 중복 번호) ③ 바이어 연결(전화 · 연락처 · 손 — 손이 이김) · `state/buyers.json` · Q91 ④ 화면: 대화 탭 [대화 \| 바이어] · 바이어 칸 · 대화 시작 링크 · 계약 후보 · 단계 7 · 10 · 13 제안 ⑤ 운영: `erp drive` · `erp import` · `cred set\|clear tg-user`(전용 계정 `g9crm-tg` · 잠금 · 확인 뒤 교체) · `tg send` · `tg user`. 6관점 적대적 검토(보안 · ERP · 발송 · 연결 · 화면 · 운영) — 보고 53건(겹침 빼면 45건), 44건 고침 · 1건 남김. 새 기본값 Q96(GramJS 보관 상태) · Q97(ERP 받은 금액) · Q98(발송 상한) |
| v1.29 | §3 R14 — 사용자 요청(원문 그대로) "* 현재 CRM 파일 \| 사진 \| DM 전송 기능 추가 검토" · "1. ERP 연동 계약서 전송" · "2. AAA \| STUDIO 연동 사진.템플릿 전송" · "3. DM 정형 문구 유형 선택>발송" → 권장: 공통 발송 모양(첨부 · 정형 문구 참조 · 미리 보기 뒤 승인), ① ERP Drive 계약서 PDF 고정 사본 · 회사 계정 발송(세션 호출 5 → 7, 사용자 결정), ② 브랜치 D24 합치기 · STUDIO 페이지 링크 1:1 발송(사진 앨범은 선택), ③ VM 문구 등록부 · ko/en 9종. 확인 사항 Q99~Q112, 만든 것 없음(`docs/FILE_PHOTO_DM_REVIEW.md` 1.0) |
| v1.30 | §3 D26 — 사용자 요청(원문 그대로 기록) "5. CRM 작업 진행 요청" 중 CRM 몫(웹 게시 인계)과 앞선 소유자 결정 "자동 게시 범위>게시 승인 대상 전체". 웹 플랫폼(Catalogue-STUDIO `web/`)이 승인키로 공개한 WhatsApp 게시를 `crm web-posts` 가 서명한 `GET postOutbox` 로 받아 `crm_web_posts`(마이그레이션 `012_web_posts`)에 남기고, 같은 트랜잭션에서 받는 사람(WhatsApp 으로 닿고 WhatsApp 광고 · 전체 기록 중 최신이 동의, 같은 시각이면 철회, 200명까지)마다 승인 대기 발송(고정 번호, 고객 문구 = 광고 표시 · G9 AUTO TRADERS · 제목 · 주소 · 수신 거부, 영 · 프 · 스 · 러)을 만듦. 승인 방식 `crm`(기본, 사람) · `web-key`(승인키 = 발송 승인, `DispatchApprovals` 를 `web-key:<사이트>/<릴리스>` 로 — 동의 재확인 · outbox 트랜잭션 그대로). 결과는 서명한 `POST postResult` 로 건수만 — `accepted`(수) · `skipped`(받는 사람 없음 · 잘못된 게시 · 모두 반려), `sent` 는 발송기 전에는 없음, 못 보낸 결과는 다음 패스에 · 404 와 `skipped` 의 409 는 끝(`accepted` 의 409 는 닿은 것으로 봄). 문의 없는 발송의 승인은 그 채널 최신 광고 · 전체 기록이 철회면 막고 웹 게시는 동의와 그 뒤 다른 채널 철회 없음을 요구. 새 전송 X6(§3 D2) · 외부 연결 허용 목록에 G9 웹 함수 주소(§9). 키트 0.6.2(→ 0.11.0 에 합침) — 서비스 `g9-crm-web-posts` · `g9crm cred set web` · `web-approval` · `web-sync`. FR-6.22, §10, 수용 기준 AC-61, 새 확인 사항 Q113~Q116 |
| v1.31 | §3 D27 — 2026-10-12 소유자 답(원문 그대로 기록) ①~⑧: ① 경매장 사진을 웹 시안 · 운영 페이지에(인용 — STUDIO VM 이 만들고 CRM 이 승인 · 배포) ② 두 저장소 규칙 통일 — 경매 출품 정보 · 낙찰가 기반 제시 가격 · 경매장 사진은 CRM 승인 아래에서 1:1 발송과 웹페이지로만(D11 결정 1 · D12 결정 4 를 웹까지) ③ O3 착수 · 첫 경로 `photos/2026-10-06/글로비스_1135/` ④ 수집기가 저장 · CRM 은 참조 값만 ⑤ 승인키는 CRM 관리 화면(CRM 이 승인 · 배포 권리) ⑥ MQ VM 은 있는 그대로 ⑦ 8단계 메서드 ⑧ K Car · 오토벨 다시 게시 문제 없음(KOLON 제외). 구현(키트 0.6.3 → 0.11.0 에 합침): MQ VM vhost `/studio`(교환기 `studio.flow` · `dlx.studio`, 큐 `studio.in` · `aaa.studio` · `crm.studio` + DLQ, 계정 `studio` 추가, 셋 다 선언 권한 없음 · 자기 큐만 읽기 · topic 권한으로 자기 몫 routing key 만), 계약 `g9-studio/1`, `crm_web_drafts`(마이그레이션 `013_web_drafts`), `StudioMqClient`(confirm · mandatory · passive · 수동 ack · DLQ), `crm studio request \| events \| status` · 서비스 `g9-crm-studio`, 관리 화면 **웹 시안**(요청 · 상태 · 미리보기 · 승인자 이메일 + 승인키 → 서명 HTTPS `crmApproveDraft` 한 번 → `draft.released`), 전송 X7. 승인키는 MQ · DB · 로그 · 버킷 어디에도 없음 |
| v1.32 | §3 D28 — 사용자 답(원문 그대로) Q99~Q112: ERP 계약서 파일은 AUTOMOTIVE-ERP 규칙(R-13.5~R-13.9 — `CONTRACT_{모델}_{VIN8}_{바이어}_{차수}.pdf` · `PI_{모델}_{VIN8}_{바이어}.pdf` · 진행 중 · 완료 폴더(ERP 앱에서 고른 폴더 — 앱 표시 '진행 중 계약서' · '완료된 계약서', 달 폴더 형식은 설정 · 기본 `{YYYY}년{M}월`) · 진행 중 폴더에 낮은 차수가 남을 수 있음 · 정식(FINAL)만 올림 → P/I PDF 는 폴더에 없음, Q123)이고 계약서 발송은 키트 0.13.0 · P/I 발송 가능 · 사본은 ERP 폴더(나중에 GCP 버킷) · 계약서 PDF 는 회사 Telegram 계정 · 사진은 STUDIO 링크 · 승인자 1명 · 문의 차량 → 사진 요청 → 수집기 → STUDIO 페이지 → CRM 승인 · 수신 거부가 아닌 모든 고객 · Catalogue-STUDIO 읽기 전용 · ko · en · 금액 · G9 계좌는 선택 변수 · [최초 연락] 표시만(건수 제한 없음) · 0.11.0 → 0.12.0 → 0.13.0(판 번호는 하나씩 밀림 — 0.11.0 은 PR #2 의 웹 합치기(v1.30 · v1.31)가 씀: 정형 문구 · STUDIO 링크 = 0.12.0, 계약서 = 0.13.0, 사진 앨범 = 0.14.0). 키트 0.12.0: 정형 문구 T01~T11 ko/en(승인 대기 — 사용자가 승인) · `TEMPLATE_DRAFT`(값은 VM 이 다시 읽음) · 관문(모든 초안의 계좌 검사 — ERP 판매자 계좌만 · 확인 체크, 바이어 연결 · ERP 값 · 판매자 계좌 신선도, 차량 제안의 광고 거부, STUDIO 주소는 T11 에만) · [최초 연락] · `STUDIO_REQUEST` · T11 [링크 보내기] · 고객 사진 페이지 스위치 기본 끔(STUDIO 계약의 대상이 공개 홍보 사이트 하나 — Q125) · 회사 계정 echo 첨부는 정보만 · `MESSAGE_DRAFT` 바이어 단위 거부 고침 · 출시 전 검토 38건. 키트 0.11.0(PR #2 `c5a3a49` — v1.30 · v1.31) 위에 올림: 마이그레이션 `014_templates` 하나(0.11.0 의 `012_web_posts` · `013_web_drafts` 는 SQL 까지 그대로 — 0.11.0 DB 는 014 만, 0.10.0 DB 는 012~014; 고객 사진 페이지 배포의 `crm_web_posts.state` `customer-page` 는 014 가 더함), 웹 게시 인계는 `sudo g9crm web-posts on` 으로만(0.11.0 의 `cred set web` 으로 켜 둔 VM 은 설치가 켜진 채 둠), KOLON 1:1 제외(`KolonLotError` · `KOLON_ONLY`)는 0.11.0 그대로 — Q124. 새 확인 사항 Q123~Q127. FR-6.24 · 6.25 · AC-64~66 |
| v1.32 보충 (키트 0.12.1, 2026-10-18) | 사용자 VM(`g9-crm`)에서 0.11.0 이 `relation "crm_web_posts" already exists` 로 멈춤 — 그 DB 는 0.8.0 전에 STUDIO 시안 브랜치 키트(0.6.3 또는 0.7.1)를 거쳐 웹 표가 옛 이름 `007_web_posts` · `008_web_drafts` 로 적혀 있음(Q106 의 기본값 '설치하지 않은 것으로 봄'이 틀림). 다른 세션의 키트 0.11.1(`00b139c` — `LEGACY_VERSIONS` · `renameLegacyMigrations()`: 옛 줄을 `012_web_posts` · `013_web_drafts` 로 바꿔 적음, 실패한 마이그레이션은 이름과 함께, `crm migrate` 가 `renamed: …` 를 찍음)를 0.12.0 위에 가져옴 = 키트 **0.12.1**. 0.12.0 의 멈춤 검사(`MigrationLineError`)는 배포하지 않은 개발판 이름 `012_templates` 만 남김(0.12.0 은 사용자 VM 에서 멈추므로 설치하지 않음). `014_templates` 는 옛 SQL 로 만든 `crm_web_posts` 에서도 `crm_web_posts_state_check` 를 바꿈(0.6.3 · 0.7.1 SQL 로 확인). Apps Script 바뀜 없음(`crm-0.12.0`). PRD 판 번호는 그대로 — §3 D28 '0.11.0 위에 올림' · Q106 · AC-66. **출시 전 검토(0.12.1):** DB 올리기 길은 문제 없음(웹 갈래 0.7.1 · 0.6.3 · 0.6.2 → 0.8.0 ~ 0.10.0 → 멈춘 0.11.0 → 지금 코드, PGlite · PostgreSQL 16 둘 다 — 표 · 제약 · 색인이 새로 설치한 DB 와 같음). 고친 것: 마이그레이션을 새 코드를 제자리에 놓기 **전에** 그 코드로 돌림(멈추면 코드 · 서비스 그대로) · `crm web-posts` 는 `CRM_WEB_POSTS_HANDOFF=on` 없이는 돌지 않음 · 스위치 줄이 없는 `web.env` 는 지난 설치가 0.11.x 일 때만 켜진 채(웹 갈래 0.6.2~0.7.1 의 것은 꺼 둠) · 빈 DB 의 동시 첫 실행(적용 기록 표를 잠금 안에서 만듦) · PC 설치 스크립트는 0.11.0 · 0.12.0 을 고르지도 받지도 않음(§3 D28 '0.12.1 출시 전 검토') |
| v1.33 (키트 0.12.2, 2026-10-18) | §3 D28 '진행 표시' — 소유자 질문(원문) "CRM 사진 요청 > catalogue template 생성 진행 화면 없음" 에 대한 소유자 결정 **(다) 둘 다**: STUDIO 웹 관리 화면(Catalogue-STUDIO — STUDIO 작업기 0.2.1 이 단계마다 보고, 시안 탭의 '만드는 중' 패널; CRM 계약 g9-studio/1 은 그대로)과 CRM 화면(이 판). Catalogue-STUDIO 세션이 전한 결정을 이 세션에서 사용자에게 물어 '0.12.2 로 진행'을 받음. 키트 **0.12.2**: 차량 제시 승인 카드 아래 '사진 페이지 — 이 차량 제시에서 요청'(그 카드의 [사진 페이지 요청]으로 만든 페이지마다)과 고객 정보의 '사진 페이지'에 관리 화면 '웹 시안'과 같은 상태 말(`STATUS_TEXT`) · 단계와 시각(`EVENT_TEXT` — CRM 요청 · STUDIO 시안 생성 시작 · STUDIO 자료 수령 확인 · STUDIO 시안 생성 완료/실패 · CRM 승인 · 배포 · 대체됨) · 실패 단계와 코드(`STAGE_TEXT`) · 다음 할 일 · STUDIO 차례인 동안 '마지막 소식 n분 전', 관리 화면의 한계(`studioQuietLimitMs` — 15분 · 10분 + 진행 중인 다른 시안마다 30분 + 5분 · 35분)를 넘으면 '소식 없음 n분'(화면이 30초마다 다시 셈). VM: `state/web_pages.json` 의 페이지마다 `updated_at` · `steps`(최근 12개) · `quiet_after` · `dispatches`. DB · 마이그레이션 · MQ 계약 그대로. Apps Script `crm-0.12.2`(`Code.gs` 는 `GS_VERSION` 만) |
| v1.34 (검토 R15, 2026-10-18) | §3 R15 — 사용자 요청(원문 그대로) "재고관리 대장(ERP 대용 local HTML) 연동>CRM-ERP 병합 검토". 올린 HTML 은 AUTOMOTIVE-ERP 저장소의 v132 와 같은 파일(sha256 `6b84889f…`) — 본문(실제 거래 자료 SEED · PENDING_IMPORTS)은 열지 않고 규정집 · 전환 설계 · 패치 이력 · CRM 코드로 검토(식별자만 `grep -o`). 네 갈래 읽기 → 세 안(A 다리 · B 클라우드 ERP 로 합치기 · C 공유 계약) → 두 심사(C 8 · 8, A 6.5 · 7, B 3.5 · 4.5) → 검토서 → 사실 확인 셋(지적 41건 모두 반영). 권장: 지금은 합치지 않음 — 안 C 를 안 A 의 크기로(1차 CRM 만 · ERP v133 패치 1개 · CRM → ERP 는 제안만 · 클라우드 ERP 착수 때 어댑터 교체, 안 B 는 그때 다시). 키트 번호는 결정 뒤(0.13.0 계약서 발송 · 0.14.0 사진 앨범 그대로). 확인 사항 Q128~Q143(§12). 만든 것 없음 — `docs/CRM_ERP_MERGE_REVIEW.md` 1.0 |
| v1.35 (검토 R16, 2026-10-18) | 소유자 방향(원문 그대로) "Automotive ERP에 해당 사항 진행 예정>추후 Automotive ERP와 MQ 통한 자료 공유 진행 검토" — 병합 검토(R15)의 ERP 쪽 일(규정집 초안 · v133 · 클라우드 ERP 설계 정비)은 AUTOMOTIVE-ERP 프로젝트에서, CRM 쪽 일은 이 저장소에서, 두 시스템 사이 통로는 나중에 MQ. §3 R16 — MQ 자료 공유 검토(네 갈래 읽기 → 두 설계 A 상태를 싣는 사건 · B 얇은 알림 + 끌어오기 → 두 심사 B 7.5 · 8, A 6 · 5.5 → 검토서 → 사실 확인 셋, 지적 39건 반영). 권장: HTML 단계에는 MQ 를 쓰지 않음(H0) · 계약과 CRM 받는 코어만 지금 MQ 모양으로 · 클라우드 ERP 뒤 B 뼈대 + A 장치(epoch · 자식 변경 때 계약 판 올리기 · 스냅숏 개수 · digest · 마감본/실시간 층 분리 · ID 토큰) · 첫 판은 HTTPS 폴링, `/erp` 는 두 번째 소비자 · 1분 안 반영이 필요할 때(Q147 — 소유자 원문보다 MQ 를 늦추는 권장이라 확인). AUTOMOTIVE-ERP 세션에 넘길 글은 7장. 확인 사항 Q144~Q157(§12). 만든 것 없음 — `docs/CRM_ERP_MQ_REVIEW.md` 1.0 |
| v1.36 (키트 0.12.3, 2026-10-19) | §3 D29 — Catalogue-STUDIO 검토서 'CRM 앱 사진 정보 확인 › 시안 생성 요청'(그 저장소 `805e0cc`, 2026-10-18)의 Q1~Q7 에 대한 소유자 답(2026-10-19)을 그 세션이 CRM 몫 ①~⑥ 과 함께 전함. 'VIS 요청에 경매장 사진 포함'이 지금 규칙을 바꾸므로 이 세션에서 다시 물음 → 원문 답(D29 표). 키트 **0.12.3**("1단계 먼저"): 수집기에 사진 정보를 묻는 MQ 메시지 `photos.info`(crm → aaa) · `photos.ready`(aaa → crm — 차마다 경매장 사진 수 · 추출 여부 · G9 촬영 수 · 페이지에 들어갈 사진 수 · 넣을 수 없는 까닭, 사진 주소 · 차량번호 · VIN 전체 없음) · 화면 요청 `STUDIO_PHOTOS` · 상태 파일 `state/photo_info.json`(최근 60분 · 50건) · [사진 페이지 요청] 2단계(① 사진 정보 — 고객 사진 페이지가 꺼져 있어도 · ② [요청] — 켜졌을 때만) · `draft.request` 에 `audience: "customer"` · CRM 의 KOLON 거절(STUDIO_REQUEST) 뺌 · 마이그레이션 `015_photo_info` · MQ 정의(바인딩 `photos.info` · `photos.extract` → aaa.studio, `photos.ready` · `photos.extracted` → crm.studio, topic 쓰기 권한) · Apps Script `crm-0.12.3`. 다음 판: 썸네일(X5 중간 화질 — 수집기와 사양) · `photos.extract` 사진 고르기 · `draft.ready` 의 새 칸(pageUrl 등) · 승인의 번호판 확인 체크 · `crmRemovePage`(거래 종료 + 15일) · 켜는 조건 |
| v1.37 (키트 0.12.4, 2026-10-19) | §3 D30 — 소유자 요청 "생성 요청 · 수집기가 썸네일 내주는 기능 · 썸네일 보기.고르기 기능"과 같은 날의 답(원문 그대로): 수집기 썸네일은 "수집기 세션이 만듦", 1:1 KOLON "1:1 제시도 KOLON 포함", 번호판 "확인 체크만, 가림은 선택"; 다른 세션이 전한 소유자 원문(KOLON · 가림). 키트 0.12.4 — 썸네일 보기 · 고르기 · 고른 사진 저장(`STUDIO_THUMBS` · `STUDIO_PICKS` · `picks_request`, 마이그레이션 `016_photo_thumbs`), STUDIO 0.3.0 고객 페이지(`017_customer_pages` · 승인 `plateChecked` · `crmRemovePage` · `studio pages keep`), KOLON 1:1 · 폴더 요청 포함, Apps Script `crm-0.12.4`. Q124 닫음 · Q125 의 CRM 몫 끝 |
| v1.38 (키트 0.12.5, 2026-10-24) | §3 D31 — 수집기 세션의 인쿼리 마킹 · 고객별 추적(수집기 v7.12.21 — 계약 `docs/AAA_MARK_TRACK.md`, 그쪽이 문의 번호를 CRM 문의 id 그대로 받도록 고침 `6adc427`)과 이 세션의 소유자 답(원문 그대로): "0.12.5 로 지금 만듦 (Recommended)" · "차량 제시 승인 때 자동 + 검색 결과에서 직접 (Recommended)" · "거래 종료 때 자동 + [추적 끝] 단추 (Recommended)". 키트 0.12.5 — 승인된 차량 제시의 차 자동 마킹(문의한 고객 본인에게 간 제시 · 설치 뒤 승인분) · 문의·검색 결과 체크 → `MARK_SET` · 거래 종료 자동 `mark.clear` · [추적 끝] `MARK_CLEAR` · [추적 새로 고침] `MARK_LIST` · 추적 소식 `track.event`(재출품 · 시작가 변경 · 결과 · 다른 경매장 동시 출품 · 14일 재출품 없음)을 대화 탭 고객 정보의 'AAA 추적'에(낙찰가는 내부 확인용), 마이그레이션 `018_marks`, `state/marks.json`(출품 키 없음), MQ VM 바인딩 6개 · topic 권한, Apps Script `crm-0.12.5`; 이전 회차 출품 사진 고르기(수집기 v7.12.20 · 0.5.56 — 페이지가 그 고름의 출품 폴더를 씀). FR-6.26, 새 확인 사항 Q158(추적 소식을 고객에게 알릴지) |
| v1.39 (검토 R17, 2026-10-25) | §3 R17 — 사용자 요청(원문 그대로) "erp, studio와 동일한 방식으로 firebase URL 로그인 방식 검토". ERP 키트 v0.3.0(결정 #32 — `g9auto` 에 Firebase 를 더함 · `g9-erp.web.app` · Google 로그인 · `/api/v1` 만 Cloud Run 중계 → VM · ledger-api 의 ID 토큰 확인)과 STUDIO(웹 전용 프로젝트 · Firestore 회원 · Cloud Functions 의 권한 확인)를 대조해, CRM 화면에 **G안**(ERP 와 같은 구성 — `g9-crm.web.app` · Cloud Run `g9-crm-api` · 방화벽 `g9-crm-allow-web-run` · VM `g9-crm-sync` 의 웹 API 리스너 · 웹 사용자 표 · `Index.html` `call()` 두 길)을 권장. 대안 S(Cloud Run 앱이 버킷을 읽고 씀) · A(Apps Script 그대로). `docs/CRM_FIREBASE_LOGIN_REVIEW.md` 1.0 — 만든 것 없음, 확인 사항 Q159~Q164 |
| v1.41 (키트 0.12.7, 2026-10-25) | §3 D33 — 사용자 요청(원문 그대로) "URL 관련 운영자 할일 설명 요청 / 실행 방안&실행 코드 생성 요청 / Cloud Shell 에서 WEB_MODE=firebase 를 붙여 bootstrap 을 실행합니다(APPROVERS= 도 같이)." — 검토 R17 G안을 키트 0.12.7 로: VM 웹 API(`cloud-sync --web` · Firebase ID 토큰 확인 · 역할 approver · staff · viewer · 요청은 Code.gs 와 같은 검사 뒤 버킷 `requests/` · 회차 깨움), 같은 `Index.html` 의 두 길(로그인 · 로그아웃 · 역할), `cloud/web_firebase.sh` · `cloud/web/deploy_hosting.mjs` · `bootstrap.sh WEB_MODE`, 마이그레이션 `021_web_users`, Apps Script `crm-0.12.7`. Q159~Q164 결정(권장 기본값), FR-6.31~6.33 |
| v1.42 (키트 0.12.8 · 검토 R18, 2026-10-25) | §3 D34 — 사용자 수정 요청 6건(원문 그대로 §3 D34): ① 날짜 없는 탐색 = 경매 진행 중 · 진행 예정(출품 확정) 전체 — X2 출품 창 `upcoming` · `in_auction` · `passed` · 30일(`listing_horizon_days` 기본 30), norm/ 대신 경로는 오늘 이후 모든 날짜(R8 C6 끝남), 진행 중은 조회만(Q67) · AAA 쪽 `docs/AAA_LISTING_TASK.md` ② 탐색번호 INQ-YYMMDD-NNN(KST 신청일자 · 그날 순번 — `022_inquiry_no`) · 탐색 대상 '차종·세대 \| 하위군' · [새 거래]의 문의 선택 · 기록 줄 ③ 거래 진행 3묶음 안 활성 단계만(개수) · 단계별 소제목 ④ 거래 현황 진행 · 보류 · 완료 · 취소(저장 값 그대로) · `summary.json counts.deals_by_status` ⑥ AAA 반환 값의 사진 참조 — 계약상 없음을 확인, CRM 쪽 X5 사진 확인(장수 · 보관 · 추출 · 상태) · [사진 보기] 이유. Q168~Q174 결정(권장 기본값), FR-6.34~6.38, Apps Script `crm-0.12.8`. §3 R18 — ⑤ "검토: 발송승인>승인 토큰 인증>자동 승인 발송 (별도 수동 승인 방식 이용하지 않음)" — `docs/SEND_APPROVAL_REVIEW.md` 1.0, 권장 A안(전용 주소 승인자의 [보내기] = 승인), 만든 것 없음, 확인 사항 Q175~Q181 |
| v1.43 (키트 0.12.9 · 검토 R19 · R20, 2026-10-26) | §3 D35 — 소유자 답 Q168 · Q169 · Q171 · Q173 · 번호 체계와 추가 요청 3건(원문 그대로 §3 D35), 확인 질문 4건의 답. Q168 가 → 나(진행 중 출품 제시 — 승인 카드 '경매 상태'), Q169 가 → 나(`horizon_days: null` — 날 제한 없음, 설정 `listing_horizon_days` 없앰, 유찰은 회차 마감까지), Q170 모양 INQ_(`024_inquiry_no_underscore`), Q171 바뀜(거래번호 삭제 · 번호 사슬 G9_ → PI_ → INQ_ · 새 거래는 문의에서만 · 견적은 ERP 에서만), Q173 보류 · 취소 모두 손으로만, Q137 결정(입금 전 P/I 를 미러에 — `025_erp_pi_docs`), Q165 결정(ERP 문서에 이어진 진행 거래는 ERP 사실대로 자동 이동 — `sudo g9crm erp auto`), 카카오 ID · 링크 가리기. §3 R19 카카오톡 웹훅 검토(`docs/KAKAO_REVIEW.md` 1.0) · §3 R20 ERP 바이어 등록 검토(`docs/ERP_BUYER_REGISTRATION_REVIEW.md` 1.0). AAA 계약 1.3 · AAA 작업 지시 4판 · ERP v133 요청(`docs/ERP_INTERFACE.md` §11). FR-6.34 ~ 6.37 보완, FR-6.39 ~ 6.43. 새 확인 사항 Q182 ~ Q192. 키트 검토 반영(화면 · VM): 오래된 문의로도 [새 거래] · PI_ 연결은 'ERP 견적' · 자동 연결은 같은 문서를 찾는 다른 거래가 있거나 종결 · 문의보다 앞선 문서면 안 함 · 되돌림은 ERP 가 그 문서로 옮긴 단계에서만 셈 · '계약 N' 에 견적 줄 안 셈 |
| v1.44 (키트 0.12.10, 2026-10-26) | §3 D36 — 소유자 요청 4건(원문 그대로 §3 D36). ① Telegram 고객 대화: 회사 계정이 보낸 메시지를 보낸 그때 고객 대화에 기록(Business 봇 echo 를 기다리지 않음) · 봇이 못 받은 발송 · 계정 불일치 알림 · Telegram 고객 [차량 제시] · 최근 결정의 받는 고객 · 발송 상태 · [대화]. ② 날짜 없는 탐색의 결과 없음: 수집기 v7.12.24 가 X2 출품 창(계약 §8)을 아직 읽지 않고 `listing_state` · `estimate_manwon` 을 싣지 않아 CRM 이 제시할 차가 없었음 → MQ 답에 출품 상태가 하나도 없으면 '출품 창 미지원'으로 보고 그 시(정시)까지 날짜 없는 탐색은 `norm/` 대신 경로로, [탐색]도 `norm/` 결과를 저장(`backend: aaa-norm`), 시험 대역에 출품 창. ④ 사진 참조: AAA enc-2.3.0 `lot_norm.vis` 로 `norm/` 결과에 VIS — [사진 보기] · [차량 제시] · 추적. ③ 새 문의 자동 탐색(`026_auto_search` · `sudo g9crm search auto`): 고객 문의마다 그 조건으로 AAA 검색을 저절로 저장(`crm:auto`, 최근 3일 · 한 번에 2건 · 실패 10분 뒤 3번까지) → 대화 띠의 추천 · 선택 → [차량 제시] → 발송 승인 → 마킹(D31 그대로) → 추적(차마다 최근 사건), 거래 자동 이동은 그 거래의 문의 단위로. AAA 작업 지시 5판. FR-6.44 ~ 6.49, 새 확인 사항 Q193 ~ Q198(권장 기본값으로 구현). Apps Script `crm-0.12.10` |
| v1.45 (키트 0.12.11, 2026-10-27) | §3 D37 — 소유자 요청 4건(원문 그대로 §3 D37)과 답 3건 "VM 보관 + 로그인 토큰" · "[보내기] 한 번" · "눌러서 보기 · 14일". ① 발송: 전용 주소(g9-crm.web.app)의 승인자 계정은 Telegram 글(직접 쓴 글 · 바이어 글 · 정형 문구 · 사진 페이지 링크)을 [보내기] 한 번으로 보냄 — 초안 + 같은 회차의 승인(`send_now`, 화면 글의 지문 `shown_sha256` 이 VM 의 글과 같을 때만, 기록 `web:<이메일>` · 메모 '바로 보내기 — 전용 주소 로그인'), 차량 제시 · Apps Script 화면 · 직원 글은 두 단계 그대로. 모든 Telegram 승인은 취소 창(`CRM_SEND_DELAY_SECONDS`, 기본 30초 — `sudo g9crm tg send delay <초>`) 뒤에 나가고 그 안에 [보내기 취소](`DISPATCH_CANCEL` — 전용 주소는 웹 API 가 그 자리에서 · 관리 화면, Apps Script 화면은 단추 없음). ① 사진 페이지: STUDIO 승인키를 VM 에 한 번 보관(`sudo g9crm cred set studio-key` — root 0600 · g9-crm-studio 만 읽음, `DynamicUser`), 전용 주소의 승인자가 Google 로그인(30분 안 — `auth_time`) · 번호판 · VIN 라벨 확인으로 [사진 페이지 승인](`STUDIO_APPROVE`) → g9-crm-studio 가 그 키로 배포, 미리보기는 웹 API `preview`(승인자만). ④ 4-1: 배포되면 T11 [링크 보내기] 초안을 발송 승인에 저절로(`crm:auto`, 페이지마다 한 번 — `sudo g9crm studio pages link on\|off`), 마이그레이션 `027_studio_approve`. ② 수신: `status` 의 마지막 수신 · 허용된 연결 없음 · 꺼진 연결, `tg status` 의 [수신 점검](14가지), 회사 계정 세션이 30분마다 세는 'Business 봇이 받지 못한 고객 대화', 화면 요약 'Telegram 받기'(`summary.json telegram_receive`), 챗봇 대화 범위 안내 '모든 1:1 대화'(제외 목록). ② 사진: 고객이 보낸 그림의 600 KB 이하 화면 사본(`previews/` — 14일), 말풍선의 [사진 보기](승인자 · 직원 — 보기 전용 제외) · 첨부 칩(`messages.json media`), 웹 API `media-preview` · Apps Script `getMediaPreview`, 마이그레이션 `028_message_previews`. ③ · ④ 검토: §3 R21 — 요청 3 "사진 썸네일 생성 대체 방안 검토: 쿼리 입력시 열거 제시되는 차량 데이터 연결 차량 사진 카탈로그 참조 링크 생성 검토" · 요청 4 "사진 카탈로그 참조 링크>전송 승인키 입력시>대화창 업로드 전송 방안 검토" — `docs/CATALOG_LINK_REVIEW.md` 1.0, 권장 3-1(제시마다 STUDIO 고객 페이지 · 기본 사진 · 미리보기 = 내부 카탈로그) · 4-1(배포 뒤 T11 초안 자동 — 이 키트) · 4-2 다음 키트. FR-6.11 보완, FR-6.50 ~ 6.61, §8.11, Q175 ~ Q181 결정 · Q120 · Q126 보완, 새 확인 사항 Q199 ~ Q205(R21) · Q206 ~ Q209(권장 기본값으로 구현), AC-68 ~ AC-71. 출시 전 검토 3건(발송 · 사진 페이지 · 받은 사진 — 높음 없음)의 반영: 창이 지난 · 시도한 발송의 취소 거절, 화면 문구의 초 = VM 값, 누른 지 2분 넘은 [보내기] · 바뀐 G9 계좌는 카드에, ERP 줄 순서 · 바이어 이름(`text_name`), [사진 페이지 승인]의 30분은 누른 때부터, 이미 링크가 있으면 자동 초안 없음, '꺼진 연결' !! 는 허용 계정만, 받지 못한 대화의 저장 연락처 규칙, 사본의 크기 · 날짜 · 다시 시도 · 회차 뒤 채우기. Apps Script `crm-0.12.11` |
| v1.46 (키트 0.12.12, 2026-10-27) | §3 D38 — 소유자 확인 요청 "2. 문의.검색>여전히 날짜 미입력 조회시>조회 안됨 메세지 확인"(같은 날 1 · 3 은 답만). 소유자 VM 결과로 원인 확정: MQ 답 4건 모두 0대(로그에 출품 창 미지원 · 오류 없음), `norm/` 읽기 · 10-27 · 10-28 자료 정상. AAA 수집기는 T 로 후보를 먼저 고르고 범위는 뒤라(R9) 시험용 해시 T 로는 0대 — 0.12.10 은 빈 답을 그대로 받아 `norm/` 에 닿지 못함. 고침: 출품 상태가 실린 답을 아직 받지 못한 동안 MQ 의 0대 답도 쓰지 않고(`norm/` 이 있을 때) 그 탐색은 `norm/` 으로 · 그 KST 시까지 MQ 쉼(D36 과 같음), 받은 뒤에는 0대 답이 답; `sudo g9crm status` [MQ 검색]의 '출품 창' 줄, 로그 `mq search empty-before-window`. Apps Script · DB 그대로 |
| v1.40 (키트 0.12.6, 2026-10-25) | §3 D32 — 사용자 요청 5건(원문 그대로)과 소유자 답 "Opus 5.5 · 낮은 노력 (Recommended)" · "모두 제안>분류 학습 데이터 축적 후>ERP 한정 자동 진행 예정" · "완납 확인 · 계약 완료 → 대금 완납 (Recommended)" · "한 번에 0.12.6 (Recommended)". 키트 0.12.6 — 거래 14 → 13단계(`019_stages13`, ERP 피드 `erp-feed/0.2`), 메시지 단계(`g9-crm-stage` · `MESSAGE_STAGE` · `crm stages backfill · export`, `020_message_stages`), ERP 단계 사실(거래 상세 · 제안), 대화의 인쿼리 단계 줄(`INQUIRY_SEARCH` · `PROPOSAL_DRAFT`), 문의·검색 확인용 · 임의 검색 이력(`crm_adhoc_searches`), 검색 결과 [사진 보기](`SEARCH_THUMBS` — 보기용 썸네일 작업). FR-6.27~6.30, Q165~Q167 |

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

전송 방법(§3 R3): X2·X3 은 VM 인스턴스에 둔 MQ(RabbitMQ)의 요청·응답, X1·X4 는 채널 프로토콜(WhatsApp Business · Meta Business Suite · HTML 웹 폼) + CRM 내부 대기열입니다. 양쪽 벡터가 같은 공간이라는 보장은 벡터 릴리스 매니페스트로 관리합니다(§3 R2).

**v1.9 — CRM 역할 (사용자 정의 2, §3 D14).** 고객 입력 키워드 > 벡터북 분류 기준을 적용한 임베딩(P2 — 파서가 4.2 키를 코드북 코드 · 외판·골격 판정 키 · 세대 줄기로 읽고 질의 T 를 만듦) > T 블록 인코딩(P3 — X2 에 탐색 모드 `mode`) > AUTO AUCTION ANALYSIS 반환 결과 [그룹 정보 (차종·세대 \| 하위군 \| 클러스터)](P4 · P5 — 처리 4.1, X3 `group`) > 고객 결과 출력(P6 — 차종·세대 > 하위군으로 묶은 고객 문구). P4 의 탐색은 처리 4.1(문자열 > 임베딩 > 인코딩 > 전송 > T 블록 > V 벡터 차원 W > D > I 1차 분류 > 2차 C 블록 유사도)을 따릅니다(FR-4.10).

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
| 만드는 주체 | AUTO AUCTION ANALYSIS 인코더 — 동일 인코딩 코어(§3 R5 · D5) | CRM (§3 D1) — 같은 코어 이미지를 사이드카로 |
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

v1.2 에 X5(AUTO AUCTION ANALYSIS → CRM, lot · 노드 조회, §3 R6), v1.30 에 X6, v1.31 에 X7 을 더했습니다 — 같은 정의(다른 객체에 데이터 값을 보냄)에 G9 웹 플랫폼(v1.30)과 STUDIO VM(v1.31)이 객체로 들어옵니다.

| 전송 | 보내는 객체 → 받는 객체 | 데이터 값 | 방법 | 계약 |
| --- | --- | --- | --- | --- |
| X6 | G9 웹 플랫폼(웹 함수) ↔ CRM | 웹 → CRM: 승인키로 공개한 페이지의 주소 · 제목 · 설명 · 게시 문구 · 그림 주소 · 릴리스 id(고객 정보 없음). CRM → 웹: 사이트 · 게시 id · 결과(`accepted` · `skipped`) · 받을 사람 **수** · 메모 — 번호 · 이름 · 동의 기록은 가지 않음 | CRM 이 부르는 HTTPS 두 개(GET `postOutbox` · POST `postResult`), 서명 `x-g9-signature`(CRM_WEBHOOK_SECRET) | §3 D26 |
| X7 | CRM ↔ STUDIO VM ↔ AUTO AUCTION ANALYSIS(수집기), CRM → 웹 함수(v1.31) | CRM → STUDIO: 사유 · 참조 값(사진 폴더 접두어 또는 VIS) · 배포 결과. 수집기 → STUDIO: 재고 피드 /2(K Car · 오토벨만). STUDIO → CRM: 단계 · 수 · 미리보기 주소 · 실패 코드. CRM → 웹: 승인자 이메일 · 승인키(한 번) — MQ 에는 키 · 고객 정보 · 원가격이 없음 | MQ VM vhost `/studio`(계약 `g9-studio/1`) + 서명 HTTPS `crmApproveDraft` 하나 | §3 D27 |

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
| V3 | 텍스트 전처리 | 유니코드 정규화(NFC/NFKC), 공백·전각 문자 처리, 질의 접두 `"query: "` 의 공백 한 칸. v1.4: enc-2.1.0 은 정규화를 하지 않음 — CRM 도 같은 이미지를 쓰므로 '정규화 없음'이 정본(§3 D8) | 중 |
| V4 | 런타임·하드웨어 | onnxruntime 버전, 실행 공급자(CPU/GPU), 그래프 최적화 수준, 스레드 수(덧셈 순서), **CPU 명령어 집합** — int8 행렬곱은 AVX2 와 AVX-512 VNNI 에서 다른 커널을 써 결과가 다를 수 있음(onnxruntime 양자화 문서는 VNNI 없는 x86 에서 u8s8 포화 문제를 경고) | 작음~중 — 같은 이미지라도 VM 기종이 다르면 생김 |
| V5 | 배치·패딩 | 규격이 직접 적은 "배치·패딩에 따른 int8 ONNX 미세 차이"(`graph.node_id`). 동적 양자화라면 활성값 스케일을 배치 전체(패딩 포함)에서 계산하므로, 같은 문장도 함께 들어간 문장에 따라 값이 바뀜 | 작음 — 그러나 결정성이 깨짐 v1.4: enc-2.1.0 lot 문장은 배치 32 · 패딩(`<pad>` id 1, attention_mask) — 골든 세트로 배치 1 과 비교(§3 D8) |
| V6 | 후처리·직렬화 | 풀링(CLS 대 평균), MRL 절단과 L2 순서(자른 뒤 정규화), 저장 정밀도(lot 은 halfvec, 질의는 float32), 전송할 때 JSON 소수 자릿수 | 순서 오류는 큼, 정밀도는 작음 |
| V7 | 벡터북(코드북) | 블록 배치 변경(MAJOR), C 코드 추가·가중치·scale 보정(MINOR — MINOR 여도 layout_sha256 은 바뀜, MD §0 "4.1에서 바뀐 것" 1항) | MAJOR 는 큼, MINOR 는 요청 방식에 따라 0(M6) |
| V8 | 인코더 문서 쪽 처리 (v1.3) | 같은 코드북·같은 임베더라도 인코더 버전(현재 enc-2.1.0)이 바뀌면 lot 문장 구성(T 의 문서 쪽 입력), C 코드 매핑, N·S 척도가 바뀔 수 있음 — 질의 쪽은 그대로인데 lot 쪽만 바뀜 | 바뀐 칸에 따라 작음~큼 |

**위험 감소 방안**

- **M1 벡터 릴리스 매니페스트(단일 진실 원천).** 파일 하나가 다음을 고정합니다(예: §8.6).
  - `codebook`: version · layout_sha256 · space_id · 코드북 JSON 파일 sha256
  - `embedder`: 모델 파일 sha256 · 토크나이저 파일 전체 sha256 · TypeScript 패키지 버전과 lockfile sha256 · Node.js 버전 · onnxruntime-node 버전 · 토크나이저 구현과 버전 · 실행 공급자 · 그래프 최적화 수준 · 스레드 수 · 최대 토큰 길이 · 유니코드 정규화(NFC) · 접두(문서 `""`, 질의 `"query: "`) · 풀링(CLS) · 투영(앞 256 → L2) · 정본 추론 모드(배치 1, 패딩 없음) · VM 기종 · 임베더 이미지 digest
  - `encoder`: 인코더 버전(예 `enc-2.1.0`)과 이미지 digest — lot 벡터를 만든 문서 쪽 처리(V8, v1.3)
  - `embedder_fingerprint` = sha256(`embedder` 절의 정규 JSON)
  - `golden_set`: id · sha256 · 문장 수 · 합격 기준
  - `release_id` = `vr-{코드북 버전}-e{임베더 개정}` (예 `vr-6.0.0-e1`)
  - `signature`: 인코더 쪽 서명 키로 매니페스트 전체(서명 칸 제외)를 서명(Q2). 이미지·모델·토크나이저는 서명된 매니페스트 안의 digest·sha256 으로 묶이므로 따로 서명하지 않아도 됩니다
- **M2 같은 저장소·불변 배포·서명 확인(Q2).** 인코더가 매니페스트·모델·토크나이저·골든 세트를 사내 저장소(버전 고정·덮어쓰기 금지 버킷 또는 레지스트리)에 한 번 올리고 매니페스트에 서명합니다. CRM 은 고정해 둔 인코더 공개키로 서명을 확인하고, 파일 sha256 과 이미지 digest 를 확인한 뒤에만 업데이트합니다. 하나라도 실패하면 업데이트하지 않고 현재 release 를 유지합니다. 각자 외부 모델 허브에서 내려받지 않습니다.
- **M3 같은 임베더 이미지 — TypeScript 단일 구현(Q9, §3 R5).** 임베더를 TypeScript 로 한 번 구현해 컨테이너 이미지 하나(같은 digest)로 만들고, CRM 과 인코더가 각자 자기 VM 에서 사이드카로 실행합니다. CRM 이 임베딩을 실행한다는 D1 은 그대로이고(고객 원문은 CRM VM 안의 임베더로만 감), V2·V3·V6 의 구현 차이가 사라집니다.
- **M4 VM 기종 고정 + 기동 시 자가 시험.** 양쪽 VM 의 CPU 세대·명령어 집합을 고정합니다. 임베더는 기동할 때 골든 세트 일부(제안 32문장)를 임베딩해 기준 벡터와 비교하고, 기준에 못 미치면 서비스를 시작하지 않습니다(fail closed). 정적 지문이 잡지 못하는 V4·V5 를 실제 하드웨어에서 잡습니다. 실패하면 직전 정상 release 로 자동으로 되돌리고, 6시간마다(제안) 다시 시험합니다(Q11, FR-2.15, AC-11).
- **M5 정본 추론 모드 — 배치 1(Q10).** 같은 공간에 들어가는 T(lot 문장과 질의)는 배치 1·패딩 없음으로 만듭니다. 같은 문장은 한 번만 임베딩(캐시)하므로 인코더 부담이 작습니다(FR-2.16). **v1.4:** 질의는 배치 1·패딩 없음 그대로입니다. 문서(lot) 쪽은 enc-2.1.0 이 이미 배치 32·패딩으로 만들었으므로, 골든 세트에서 배치 1 과의 차이가 기준(코사인 ≥ 0.999) 안이면 그 방식을 문서 쪽 정본으로 인정하고 재계산하지 않습니다. 넘으면 배치 1 로 재계산합니다. 캐시가 문장 해시(`text_key`) 단위이므로 이 비교는 캐시를 비우고 합니다(§3 D8, AC-1).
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
| V8 인코더 문서 쪽 처리 | M1 (`encoder.version` · 이미지 digest) · M6 (`ENCODER_VERSION_DIFF` 관측) · M7 (lot 벡터가 바뀌면 새 release) | 업그레이드 · 요청마다 관측 |

### R3. 검토 결과 — 데이터 전송 방법과 프로토콜 (VM 인스턴스 Message Queue)

**결론.** 객체 사이 전송 X2·X3 은 **VM 인스턴스에 설치한 MQ — RabbitMQ(AMQP 0-9-1 over TLS)** 로 하고 요청·응답(RPC) 패턴을 씁니다. 요청 큐와 응답 큐를 두고 `correlation_id` = `request_id` 로 짝을 맞춥니다. 고객과의 전송 X1·X4 는 채널 프로토콜(WhatsApp Business · Meta Business Suite · HTML 웹 폼, §3 D5)을 그대로 쓰고, CRM 안에서는 MQ 대기열(수신·발송)로 받아 처리합니다. 대안 1순위는 NATS JetStream 입니다.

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
  outbox relay ─▶ queue crm.dispatch.out (dispatch_id 만) ─▶ 채널 발송 worker ─▶ WhatsApp · Messenger · Instagram
  번역 요청    ─▶ queue crm.llm.translate (개인정보 제거본) ─▶ 번역 worker(Claude + MCP) ─▶ crm.llm.translate.reply
```

**전송별 방법**

| 전송 | 방법 | 프로토콜 | 대기열 메시지 | 보증 |
| --- | --- | --- | --- | --- |
| X1 고객 → CRM | 채널 어댑터 → CRM 원장 저장 → 수신 대기열 | WhatsApp Business Platform 웹훅 · Messenger·Instagram 웹훅(같은 Meta 앱, 서명 검증) · HTML 웹 폼(HTTPS, CSRF·봇 방지, 회신 채널 함께 받음) → AMQP(vhost `/crm`) | `inquiry_id` 만. 원문은 CRM DB 에만(claim-check) | 적어도 한 번 + `inquiry_id` 멱등 |
| X2 CRM → AUTO AUCTION ANALYSIS | RPC 요청 | AMQP 0-9-1 over TLS(vhost `/vector`) | SearchRequest(§8.2) — T 값 · C 코드 · 필터 · 버전 | publisher confirm + mandatory, 적어도 한 번 |
| X3 AUTO AUCTION ANALYSIS → CRM | RPC 응답 | AMQP(`reply_to` = `crm.search.reply`) | SearchResponse(§8.3) | 수동 ack, `request_id` 로 중복 제거 |
| X4 CRM → 고객 | 트랜잭션 outbox → 발송 대기열 → 채널 발송 | AMQP(vhost `/crm`) → WhatsApp Cloud API · Messenger·Instagram Send API(HTTPS) — 채널 정책 FR-6.10 | `dispatch_id` 만. 본문은 CRM DB 에만 | 적어도 한 번 + `dispatch_id` 멱등(같은 고객에게 두 번 보내지 않음) |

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

**결론: 삭제합니다.** 요청마다 `409 EMBEDDER_MISMATCH` 로 거부하는 기능을 없애고, 지문 확인은 **배포·기동 시점**으로 옮깁니다. 같은 이유로 요청 단위 `409 CODEBOOK_MISMATCH` 도 없애고, 서버가 모르는 C 코드는 오류 대신 경고로 바꿉니다(Q13 결정 — 시험에서도 경고만). 이제 요청 경로에서는 버전 때문에 실패하는 응답이 나오지 않습니다.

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
| **A (결정, v1.0)** | 둘 다 경고 — 운영과 계약 시험·배포 전 검증 모두 | 요청 경로 실패 0. 시험에서도 실패로 막지 않고 경고를 남기며, 경고 건수를 시험 보고서에 기록해 매핑 표를 점검 |
| B | 둘 다 거부 유지(v0.3) | 품질 이득 없이 실패만 늘어남 |
| C | 운영은 A, 시험에서만 `strict: true` 로 거부 | 채택하지 않음(Q13 — 시험에서도 경고만) |

### R5. 검토 결과 — CRM 인코더를 같은 언어(TypeScript)로 컴파일 · 토크나이저 구현 동일화 (v0.4)

**결론: 수용합니다.** 임베더(텍스트 정규화 → 토크나이저 → ONNX 추론 → CLS → 앞 256 → L2)를 **TypeScript 패키지 하나**로 만들고, 인코더와 CRM 이 같은 빌드 산출물(같은 이미지 digest)을 실행합니다. Q9 의 공용 이미지가 이 TypeScript 이미지입니다. 토크나이저 구현이 하나뿐이므로 R2 의 V2(토크나이저 구현 차이)가 구조적으로 사라집니다.

| 항목 | 내용 |
| --- | --- |
| 범위 | CRM 쪽 "인코더" = T 블록 임베더입니다. 임베더는 로컬 사이드카(별도 프로세스)로 부릅니다. v1.2 부터 CRM-agent 전체도 TypeScript 로 전환합니다(Q19, §3 D6) |
| 패키지 | 인코더의 인코딩 코어(v1.1 §3 D5 — 동일 인코딩 코어). **v1.4 확인(enc-2.1.0):** Python 3 venv(numpy · onnxruntime CPU · tokenizers) — 토크나이저(512 토큰 절단) → onnxruntime(int8 ONNX) → 그래프 안 풀링 출력 `sentence_embedding`(모델 카드 기준 CLS) → 앞 256 → L2. 유니코드 정규화 없음 |
| 빌드 | 인코더 이미지(Python venv, 의존성 잠금)를 그대로 쓰고 이미지 digest 를 매니페스트에 넣습니다(§8.6). v1.4: 임베더를 TypeScript 로 따로 만들지 않습니다 — 별도 프로세스이므로 언어가 달라도 CRM 은 루프백 HTTP 로만 부릅니다 |
| 실행 | 인코더 VM 과 CRM VM 이 같은 이미지를 각자 로컬 사이드카로 띄웁니다. 인코더 프로세스와 CRM-agent(TypeScript)는 로컬 소켓으로 호출합니다. 고객 원문은 CRM VM 밖으로 나가지 않습니다 |
| 토크나이저 | 현재 인코더의 인코딩(토크나이저)을 그대로 씁니다(v1.1 §3 D5). 규격 측정에 쓴 Python 참조와의 토큰 일치율은 비교용으로 기록만 합니다(AC-18) |
| 기존 lot T | Python 참조 임베더로 만든 lot T 가 이미 있다면, TypeScript 임베더는 새 임베더이므로 전량 재계산(`governance.reindex_trigger`)한 뒤 첫 release `vr-6.0.0-e1` 로 시작합니다. **v1.3:** 현재 인코더는 enc-2.1.0 이고 CRM 은 그 인코딩 코어를 그대로 쓰므로(§3 D5 · D7), enc-2.1.0 이 lot T 를 같은 코어·정본 모드(배치 1·패딩 없음)로 만들었다면 재계산 없이 시작합니다(Q22) |

- 토크나이저가 Python 참조와 일부 입력에서 달라도 CRM 과 인코더는 같은 TypeScript 구현을 쓰므로 두 시스템 사이 공간은 어긋나지 않습니다. 100% 기준은 규격 측정값(바이어 질의 0.971, 별칭 0.96)과 비교할 수 있게 하려는 것입니다. AC-4 는 TypeScript 임베더로 다시 잽니다.

### D3. 확인 사항 결정 (사용자 결정, v0.4)

| # | 결정 | 반영 |
| --- | --- | --- |
| Q1 | 6.0 기준이 맞음 | §2.5 확정, §2.6 설명. 규격 5.0 문구 수정은 PATCH(6.0.1)로 벡터북 담당에 요청 |
| Q2 | 인코더가 벡터 매니페스트·골든 세트를 발행하고 서명 → CRM 이 서명을 확인한 뒤 업데이트 | §3 R2 M1·M2, FR-2.19, §8.6 `signature`, AC-16 |
| Q3 | Claude 파싱 가능 — 회사의 현재 계정으로 한정. 계정 고정·개인정보 제거를 CRM-agent 에 구현(v0.5) | FR-2.14, G4, §9 보안, AC-17, §10(구현) |
| Q4 | 검색은 MQ 소비자로 노출, 부분 C 채점은 P2 에서 구현 | FR-3.6, FR-4.8, §11 P2 |
| Q5 | 고객 전송 = 시작가·낙찰가를 뺀 차량 정보. 고객에게 보내는 가격은 제시 가격 하나(자사 낙찰이면 낙찰가 × 1.25) | §3 D4, §8.3·§8.4, FR-5.3, FR-6.1, FR-6.7, AC-9, §10(구현) |
| Q6 | R1 권고 수용 | FR-2.13(P2), 부록 C.2 |
| Q7 | 지금은 영어·한국어만. 아랍어·러시아어 등은 번역기로 영어로 옮긴 뒤 임베딩(예정) | FR-2.20, §11 P3, S6, Q12 |
| Q8 | 공통 인프라가 MQ 브로커 전용 VM 을 만들어 운영 | §3 R3, §9 |
| Q9 | 공용 이미지 — TypeScript 단일 구현(R5) | §3 R2 M3, R5, FR-2.18 |
| Q10 | 배치 1 | §3 R2 M5, FR-2.16 |
| Q11 | 같은 기종 고정 | §3 R2 M4, §8.6 `host` |
| Q12 | 번역기 = Q3 의 Claude 현재 계정(제안 수용). 별도 번역기는 추후 버전 업데이트에서 결정 | FR-2.20 |
| Q14 | 제시 가격 = 적용 가격 × 가산 비율(기본 1.25, 관리 화면에서 설정). 경매 전 = 예측 낙찰가, 유찰 = 희망가. 타인 낙찰 차량과 그 낙찰가는 제시 대상에서 제외 (v0.6) | §3 D4, FR-6.7, FR-6.8, AC-20, AC-21 |
| Q15 | 예산 = 제시 가격 — 매칭은 제시 가격 기준 (v0.6) | §3 D4, FR-3.9, FR-6.9, AC-21 |
| Q13 | 요청 단위 코드북·모르는 코드 거부를 경고로 — 시험(계약 시험·배포 전 검증)에서도 경고만 남김 (v1.0) | §3 R4, AC-3 |
| Q16 | 실거래가: 판매 실거래가(이미 팔린 차)는 제시하지 않음, 자사 매입 실거래가는 매입가 기준 (v1.0) | §3 D4, FR-6.7, AC-21 |
| Q17 | 유찰 차 희망가와 자사 낙찰 목록은 수집기가 확인 (v1.0) | §3 D4, §8.7, FR-4.9 |

### D4. 제시 가격 규칙 (사용자 결정, v0.6)

**정의.** 제시 가격 = 적용 가격 × 제시용 가산 비율. 가산 비율 기본값은 **1.25** 이고 관리 화면에서 바꿉니다(1.00~3.00, FR-6.8). 원화는 1만원 단위로 올려 가산율이 기준 아래로 내려가지 않게 합니다. 고객에게 보내는 가격은 제시 가격 하나뿐이고, 시작가·낙찰가 원값은 보내지 않습니다(Q5).

| 차량 상태 | 판정 | 적용 가격 | 제시 가격 |
| --- | --- | --- | --- |
| 자사 낙찰 | 경매 결과 낙찰 + 수집기 `won_by_us = true` | 낙찰가 | 낙찰가 × 가산 비율 (Q5) |
| 경매 전 | 경매 결과 없음 | 예측 낙찰가 (v6 시세 추정 = 시작가 × 이웃 낙찰가/시작가 비율 중앙값, X3 `estimate_manwon`) | 예측 낙찰가 × 가산 비율 (Q14) |
| 유찰 | 경매 결과 유찰 | 희망가 | 희망가 × 가산 비율 (Q14) |
| 타인 낙찰 | 경매 결과 낙찰 + 수집기 `won_by_us = false` | — | **제시하지 않음** — 차량도, 그 낙찰가도 제시 대상에서 뺌 (Q14) |
| 자사 매입 | 실거래가 종류 `매입` — 경매 밖에서 자사가 사들인 재고 | 매입가(매입 실거래가) | 매입가 × 가산 비율 (Q16) |
| 판매 완료 | 실거래가 종류 `판매` — 이미 팔린 차 | — | **제시하지 않음** (Q16) |

- "자사 낙찰" 행은 Q5(낙찰가 × 1.25)와 Q14(타인 낙찰 제외)를 함께 읽은 해석입니다. 경매 결과가 낙찰인 차 중 자사가 낙찰한 차만 낙찰가로 제시합니다.
- 적용 가격이 비어 있으면(자사 낙찰인데 낙찰가가 없거나, 유찰인데 희망가가 없거나, 자사 매입인데 매입가가 없음) 제시하지 않고 데이터 보완 대상으로 둡니다.
- 희망가와 자사 낙찰 여부는 수집기가 확인해 X3 로 보냅니다(Q17, §8.7).
- **v1.4 (Q22 ④) — 수집기 칸이 생길 때까지의 임시 규칙.** enc-2.1.0 수집기에는 희망가(`hope_manwon`, 수집기 v7.11.6 부터)만 있고 자사 낙찰 여부·실거래가 종류는 없습니다. 가격 상태도 낙찰가 · 실거래가 · 거래 가격 없음 셋뿐입니다. 그래서 AUTO AUCTION ANALYSIS 결과 중 **'낙찰가' 차와 '실거래가' 차는 칸이 추가될 때까지 제시하지 않습니다.** 자사·타인, 매입·판매를 가를 수 없어, 그대로 보내면 이 규칙이 금지한 타인 낙찰·판매 완료를 보낼 수 있기 때문입니다. 경매 전(예측 낙찰가)·유찰(희망가) 규칙은 지금 그대로 적용됩니다. 구현 `classifyLotPrice()` 는 칸이 채워지면 자사 낙찰·자사 매입 규칙을 스스로 켭니다(AC-26).
- **예산 매칭(Q15).** 문의 예산은 제시 가격과 비교합니다. X2 필터에는 적용 가격 상한 = 예산 ÷ 가산 비율을 보내 AUTO AUCTION ANALYSIS 가 1차로 거르고(FR-3.9), X3 결과는 CRM 이 제시 가격으로 다시 거릅니다(FR-6.9). AUTO AUCTION ANALYSIS 는 수집기의 자사 낙찰 표시로 타인 낙찰·판매 완료를 먼저 빼고(FR-4.9), CRM 이 제시 가격으로 최종 확인합니다.
- **관리 화면.** `crm admin` 으로 띄우는 설정 화면(루프백 전용)에서 가산 비율을 바꿉니다(FR-6.8, 화면: `docs/admin_screen.png`). 변경은 변경자·메모와 함께 이력에 남고, 실행 중인 에이전트는 다음 검색 전에 새 값을 읽습니다.

**실거래가란 (설명 요청).** VECTORBOOK v6 에서 "실제 가격"은 둘 중 하나입니다.

| 구분 | 뜻 | 출처 | v6 에서의 쓰임 |
| --- | --- | --- | --- |
| 낙찰가 | 경매에서 망치가 내려간 값(경매 결과) | 경매장 결과(수집기 `price.hammer`) | 경매 시세 모형의 보정 목표·비교 사례 |
| 실거래가 | 경매 밖에서 실제로 돈이 오간 거래 기록 — 매입가(차를 사들인 값) 또는 판매가(차를 판 값) | 매입·판매 기록(수집기 `price.transaction`) | 소매 시세 모형의 보정 목표·비교 사례 |

- 둘 다 없으면 가격 상태는 "거래 가격 없음"입니다. 유찰·취소·상담 미체결·매입 후 미판매, 그리고 아직 결과가 없는 출품 시점 레코드가 여기에 듭니다. 규격은 이런 차에 추정값을 만들지 않고, 비교 사례·보정에서도 뺍니다(MD §12 `price_impact.actual_price`).
- 같은 차에 둘 다 있으면 용도로 고릅니다. 경매 시세 모형은 낙찰가, 소매 시세 모형은 실거래가를 씁니다.
- 제시 가격 규칙에서의 실거래가(Q16): 판매 실거래가가 있는 차(이미 팔린 차)는 제시하지 않고, 자사 매입 실거래가(경매 밖에서 사들인 재고)는 매입가를 적용 가격으로 씁니다.

### D5. 연동 스택 결정 (사용자 결정, v1.1)

| 항목 | 결정 | 반영 |
| --- | --- | --- |
| 인프라 | Google Cloud Compute Engine(KVM 기반 VM), **G9AUTO 프로젝트** — CRM VM · AUTO AUCTION ANALYSIS VM · MQ 전용 VM 을 이 프로젝트에 둠 | §14 |
| 임베딩 | **동일 인코딩 코어 도입** — AUTO AUCTION ANALYSIS 인코더의 인코딩 코어를 CRM 이 그대로 씀 | §3 R5 · R6, FR-2.18 |
| 토크나이저 | 현재 인코더의 인코딩(토크나이저)을 그대로 적용 — 별도 라이브러리 선정 없음 | FR-2.18, AC-18 |
| 전송 | RabbitMQ | §3 R3 |
| 검색·저장 | 규격대로 — PostgreSQL + pgvector · 노드 표 + 재귀 CTE · PostGraphile | §14 |
| LLM | 문자열 번역은 MCP 로, 요청·응답은 RabbitMQ 로 주고받음 → v1.2: 잠재 기능, 계획만 둠(Q20.1, §3 D6) | FR-2.20, §8.8 |
| 채널 | WhatsApp Business · Meta Business Suite(Messenger · Instagram) · HTML 웹 폼. 이메일은 목록에 없어 고객 채널에서 뺌 → v1.2: 채널 정의를 넓힘 — MCP·MQ 로 연결 가능한 모든 통신 객체, 위 3종이 현재 확정(Q20.2, §3 D6) | FR-1.1, FR-1.5, §3 R3, FR-6.10 |
| CRM 운영 저장소 | PostgreSQL (CRM 전용 인스턴스) — 권장 수용 | §14 |
| 서명 방식 | 인코더 담당이 정함 — 권장 수용 | Q2 |
| 모니터링 | Cloud Monitoring — 권장 수용 | §9 |

### R6. 검토 결과 — CRM 모듈에 AUTO AUCTION ANALYSIS 인코더를 그대로 적용할 수 있는가 (v1.1, 질의 1)

**결론 (v1.2 채택 — Q18, §3 D6).** 임베딩·토크나이저와 차량 쪽(특징 벡터·유사도·차량 군집)은 **그대로 적용할 수 있습니다**. 고객 쪽은 **부분 적용**입니다. 인코더의 입력은 차량(lot) 레코드라 고객 레코드를 직접 인코딩하지 못하므로, 인코더가 만든 차량 벡터를 모아 고객 선호 벡터를 만들고, 고객 고유 속성은 CRM 쪽 고객 블록으로 따로 둡니다. 인코더 코드와 576 배치는 바꾸지 않습니다.

| 대상 | 그대로 적용 | 방법 | 주의 |
| --- | --- | --- | --- |
| 임베딩 · 토크나이저 | **가능 (필수)** | 동일 인코딩 코어(§3 D5). 질의 접두 `"query: "` 만 다름 | 서명된 release 의 같은 버전(§3 R2) |
| 차량 특징 벡터 | **가능** | AUTO AUCTION ANALYSIS 가 만든 lot 벡터(576 = node_o 접두 176 ⊕ lot 400)를 읽어 씀 | CRM 이 같은 코어로 lot 을 다시 인코딩하지 않음 — 원장 이중화와 버전 어긋남을 막기 위해 |
| 유사도 계산 | **가능** | 코어의 576 가중합 점수 Σ w_b²·cos_b ÷ Σ w_b²(두 차 모두 있는 블록)를 그대로 호출, 프로필 `search` | CRM 이 따로 구현하지 않음 — 같은 함수여야 AUTO AUCTION ANALYSIS 순위와 맞음 |
| 차량 군집 | **가능 — 대체 권장** | k-means 군집 대신 v6 그래프 노드를 차량 군집으로: D 노드(모델·플랫폼), 세분은 C 노드 | 노드 id 가 내용 주소라 재군집해도 바뀌지 않음 → 학습된 친화도(METHOD 2·4)가 유지되고 지금의 "오래된 군집" 문제가 사라짐 |
| 고객 특징 벡터 | **부분 가능** | 고객 선호 = 문의·구매·반응한 lot 들의 벡터를 지금과 같은 가중치(문의 ×1.0, 구매 ×2.5, 피드백, 최근성)로 평균 + 문의 문자열 T(같은 임베더) + 문의 C 코드(코드북). 고객 속성(국가·예산대·RFM·채널·등급·언어)은 CRM 고객 블록 | 고객 블록은 576 배치에 넣지 않음 — 배치 계약(layout)을 깨지 않기 위해 |
| 고객 군집 | **가능** | [고객 선호(가중 공간) ⊕ 고객 블록 × 가중치]에 지금의 구면 k-means | 알고리즘은 그대로, 입력만 바뀜 |

- **가중 공간.** k-means 는 평범한 코사인을 쓰므로, 576 벡터를 블록마다 단위 길이로 나눈 뒤 w_b 를 곱한 "가중 공간"으로 바꿔 씁니다. 두 벡터가 같은 블록을 가지면 이 공간의 코사인이 576 가중합 점수와 같습니다. 블록 구성이 다를 때의 정확한 점수는 순위 단계에서 코어 함수로 다시 계산합니다.
- **새 전송 X5 — AUTO AUCTION ANALYSIS → CRM, lot·노드 조회.** 프로파일링에는 과거에 문의·구매한 lot 의 벡터가 필요합니다. 읽기 전용 조회 API(PostGraphile, 내부망)로 `lot_key`·`release_id` 기준으로 받습니다.
- **버전.** CRM 이 저장하는 고객 선호 벡터·군집 중심에는 `release_id` 를 붙입니다. 새 release 로 바뀌면 새 공간의 lot 벡터로 다시 계산합니다(§3 R2 M7 병행 운영).
- **CRM-agent 영향.** 차량용 54차원 FeatureSpace(md5 해싱)는 퇴역하고, 벡터북 C·A 블록은 v6 노드·lot 으로 바뀝니다. 고객 블록만 CRM 에 남습니다(§10).

### R7. 검토 결과 — 전체 구현 언어를 TypeScript 로 (v1.1, 질의 2)

**결론: 호환됩니다 — 막는 요소는 없습니다.** CRM 이 쓰는 모든 기능에 TypeScript 대응이 있고, 인코딩 코어·PostGraphile·MCP 의 공식 SDK 가 모두 TypeScript/Node 라 오히려 한 언어로 맞춰집니다. 비용은 이식 작업량(지금 Python 약 7,200줄 + 시험 약 1,800줄)과 몇 가지 동작 차이입니다.

| 지금 (Python) | TypeScript 대응 | 호환성 | 옮길 때 볼 것 |
| --- | --- | --- | --- |
| pydantic v2 — 모델·검증 | zod (+ JSON Schema 생성) | 높음 | 검증 규칙(가산 비율 1.00~3.00, 경매 결과 6가지 등)을 그대로 옮김 |
| NumPy — 벡터·k-means·코사인 | Float32Array·Float64Array + 직접 구현(또는 ml-matrix) | 높음 | 계산량이 작음(수천 × 576). 난수는 시드 고정 PRNG 로 바꾸므로 군집 배정이 Python 결과와 비트 단위로 같지는 않음 — 품질 지표로 비교 |
| hashlib — 54차원 텍스트 해싱 | node:crypto | 높음 | R6 채택(Q18)으로 54차원 공간 자체가 v6 로 바뀜 |
| re — 규칙 파서·개인정보 제거 | JavaScript RegExp | **중간** | 이름 그룹 `(?P<name>…)` → `(?<name>…)`. Python 의 `\w`·`\b` 는 한글을 단어 문자로 보지만 JavaScript 는 ASCII 만 봄 → 한글이 붙은 패턴은 다시 시험. 범위 지정 플래그 `(?i:…)` 는 Node 버전에 따라 지원이 달라 패턴을 나눠 옮김 — v1.2 반영 결과는 아래 표 |
| datetime — 시간대 | Date + ISO 문자열 | 중간 | 날짜만 있는 값(`auction_date`)은 문자열로 둬 시간대 때문에 하루 밀리지 않게 |
| http.server — 관리 화면 | node:http 또는 Fastify | 높음 | Host 검사·CSRF·CSP 를 그대로 |
| argparse — CLI | `node:util` parseArgs (v1.2 — 의존성 없이) | 높음 | |
| anthropic — Claude 파싱 | `@anthropic-ai/sdk` (공식 TypeScript SDK) | 높음 | 구조화 출력(`client.beta.messages.parse` + `betaZodOutputFormat`)과 서버측 `fallbacks`(베타 `server-side-fallback-2026-07-01`) — v1.2 구현 |
| neo4j — 그래프 적재 | `neo4j-driver` (공식 JavaScript 드라이버) | 높음 | |
| (연동) RabbitMQ | amqplib | 높음 | 인코더와 같은 클라이언트 |
| (연동) PostgreSQL · pgvector | pg + pgvector | 높음 | PostGraphile 과 같은 Node 런타임 |
| (연동) MCP | `@modelcontextprotocol/sdk` (공식 TypeScript SDK) | 높음 | 번역 worker 의 MCP 클라이언트와 용어집 MCP 서버 |
| (연동) 인코딩 코어 | 인코더 패키지를 직접 import | **이점** | 점수 함수·코드북 도구를 같은 코드로 씀 |
| pytest — 시험 117개 | vitest + `tsc --strict` | 중간(작업량) | 시험을 모두 옮겨야 함 — 가장 큰 작업 |

**주의 사항 반영 결과 (v1.2 — Q19 즉시 전환)**

위 표의 '옮길 때 볼 것'을 모두 코드로 옮기고, Python 기준 구현이 낸 골든 출력과 비교해 확인했습니다(`packages/agent/test/golden/`, AC-22). v1.4 부터는 TypeScript 가 기준이므로 내보내기 스크립트는 지웠고, 골든은 TypeScript 가 소유합니다(Q21, §3 D8).

| 차이 | Python | TypeScript 구현 | 확인 |
| --- | --- | --- | --- |
| 숫자 `\d` | 모든 십진 숫자(아랍-인도·전각·수학 굵은 숫자 등), `int()`·`float()` 도 읽음 | `\p{Nd}` + `normalizeDigits()`(숫자 블록 안 위치로 값 계산) | 할당된 모든 코드 포인트에서 집합 일치. 골든: 전각·아랍-인도·수학 굵은 숫자 |
| 단어 `\w` · `\b` | 한글 포함 유니코드 단어 문자 | `[\p{L}\p{N}_]` 앞뒤 확인 | 할당된 모든 코드 포인트에서 집합 일치. 골든: 한글이 붙은 라벨 |
| 공백 `\s` · `strip()` | U+001C~001F·U+0085 포함, U+FEFF 제외 | 명시 문자 집합 `S`(JavaScript `\s` 는 반대) | 골든: U+0085·U+FEFF 사례 |
| 대소문자 무시 | `re.I` 가 İ·ı·ſ·K(켈빈) 까지 같게 봄. 범위 플래그 `(?i:…)` | 명시 문자 집합(`ci()`) — Node 22 에는 RegExp 범위 플래그가 없고 `i` 플래그는 ı·İ 를 모름 | 골든: `mobıle`, `MOBİLE`, `unıts` |
| `(?m)^` | `\n` 뒤에서만 | `(?<![^\n])` — JavaScript `m` 은 `\r`·U+2028·U+2029 뒤에서도 맞음 | 골든: U+2028 사례 |
| 문자열 위치 | 코드 포인트 단위 | 이모지 등 BMP 밖 문자를 한 칸으로 바꾼 사본에서 위치 계산(`toCodePointUnits`) | 골든: 이모지가 앞에 붙은 연식·예산 창 |
| 반올림 | `format()` · `round(x, n)` 은 정확한 이진값 기준 half-even | `Intl.NumberFormat`(`roundingMode: "halfEven"`) — `fmtInt` · `fmtFixed` | 골든: .5 경계값, 1.03125 |
| `str.title()` | Cased 속성 기준, 이중 문자·합자·조지아 문자는 제목 대소문자 | `pyTitle()` — 예외 137자는 CPython 에서 생성한 표 | 골든 20개(ß·ǆ·ﬁ·ᾳ·조지아 문자 등) |
| 날짜만 있는 값 | `date` | 문자열 그대로(`z.iso.date()`) | 계약 스키마 |
| 난수 | NumPy 시드 | k-means 는 R6 재작성 때 옮김 — 품질 지표로 비교 | §14.6 |
| 유니코드 버전 | CPython 3.13 = Unicode 15.1 | Node 22 = Unicode 16.0 | 16.0 에 새로 들어간 문자(ƛ·ɤ 의 대문자 등)는 15.1 기준으로 맞춤. 나머지 신규 문자는 차이를 기록만 함 |

변이 시험: 위 처리를 빼고 JavaScript 기본 의미로 돌리면 골든 8건이 실패합니다. 즉 골든이 이 차이를 실제로 잡습니다.

**이점**

- CRM · 인코더 · PostGraphile · MCP 가 한 언어·한 런타임이 됩니다.
- X2·X3·X4·매니페스트의 메시지 형식을 **공유 타입 패키지**(zod 스키마) 하나로 정의해 CRM 과 AUTO AUCTION ANALYSIS 가 같이 씁니다. 계약이 컴파일 단계에서 맞춰집니다.
- 정적 타입 검사가 추가됩니다.

**비용·위험과 대응**

| 위험 | 대응 |
| --- | --- |
| 이식 중 동작이 달라짐 | Python 판을 기준 구현으로 남겨 두고, 같은 샘플 데이터에서 결정적 결과(제시 가격, 개인정보 제거, 규칙 파서, 제약 판정)는 완전히 같게, 확률적 결과(k-means)는 품질 지표로 비교 |
| 정규식·날짜 차이 | 위 표의 항목을 전용 시험으로 |
| 분석 도구 | 규격 쪽 분석 도구(backtest_hammer.py · fit_weights.py · 참조 인코더)는 Python 이므로, 오프라인 분석은 Python 으로 남겨도 됨 — 운영 서비스만 TypeScript |

**진행 (v1.2 — Q19 즉시 전환, 상태는 §14.6)**

1. **완료** — TypeScript 모노레포에 공유 계약 타입(`@crm/contracts`: X2·X3·X4·X5·매니페스트, JSON Schema 31개)과 인코딩 코어 어댑터(`@crm/encoding`: 576 배치·가중합 점수·가중 공간·사이드카 클라이언트)를 둡니다. 실제 인코딩 코어 패키지는 인코더 저장소에서 받아 `EncodingCore` 자리에 꽂습니다.
2. **완료** — 저장은 JSON 워크스페이스를 옮기지 않고 바로 PostgreSQL(§3 D5)로 만듭니다(`crm migrate`, §14.2 스키마). 기존 워크스페이스는 `crm import-workspace` 로 한 번 옮깁니다.
3. **완료** — 결정적 모듈(제시 가격·관리 화면·개인정보 제거·Claude 파싱·규칙 파서·제약 판정·고객 메시지)을 옮기고 Python 판과 결과를 맞췄습니다(AC-22).
4. **다음** — 프로파일링·매칭·피드백은 R6 의 새 입력(v6 벡터·노드)으로 다시 짜면서 함께 옮깁니다 — 어차피 바뀌는 부분이라 두 번 일하지 않습니다. v1.4: enc-2.1.0 에는 아직 MQ·X5 가 없어(Q22 ①) v6 입력이 당분간 없으므로, 그대로 이식할지 다시 작성할지를 Q23 으로 확인합니다.
5. **그다음** — Python 코드를 지웁니다. v1.4 결정(Q21): Python 과의 결과 비교는 필요 없고 TypeScript 가 기준입니다. 아직 TypeScript 에 없는 모듈을 옮긴 뒤 지우며, 옮기는 방식은 Q23 입니다.

- 임베더(약 570MB 모델)는 TypeScript 로 바꿔도 **별도 프로세스(같은 이미지)**로 둡니다 — **결정(v1.2, §3 D6)**. 메모리를 따로 관리하고, release 주기에 맞춰 CRM 앱과 따로 올리기 위해서입니다. CRM 은 루프백 사이드카 클라이언트(`SidecarEmbedderClient`)로만 부릅니다.

### D6. 확인 사항 결정 (사용자 결정, v1.2)

| # | 결정 | 반영 |
| --- | --- | --- |
| Q18 | §3 R6 권장안 수용 — 차량은 v6 lot 벡터·노드를 그대로, 고객은 v6 차량 벡터 집계 + CRM 고객 블록. **차량 군집 = v6 그래프 노드**(모델·플랫폼 단위 = D 노드, 세분은 C 노드). **X5 는 읽기 전용, PostGraphile**. CRM 이 저장하는 고객 벡터에 **버전(`release_id`) 표시 허용** | §3 R6, §10, `crm_customer_vectors`(§14.2), AC-23 |
| 임베더 | 어느 경우든 **별도 프로세스**(같은 이미지) — 제안 수용 | §3 R7, FR-2.18 |
| Q19 | **TypeScript 즉시 전환.** R7 의 주의 사항을 반영해 이식하고(§3 R7 '반영 결과'), 기술 스택 문서를 갱신 | §14.2 · §14.6, AC-22 |
| Q20.1 | 번역 구성(§8.8)의 해석은 **잠재 기능** — PRD 에 구현 계획으로 두고 **현재 제작 대상이 아님** | FR-2.20, §8.8, §5 비목표, §11 P3 |
| Q20.2 | 채널은 **한정하지 않음**. 정의: **채널은 MCP·MQ 로 연결할 수 있는 모든 통신 객체**. 현재 확정 대상은 Meta Business Suite · WhatsApp · HTML 웹 폼. **이메일은 현재 선택하지 않음**. 잠재 대상은 한정하지 않음 | FR-1.1 · FR-1.5, FR-6.10, `Customer.channel`(열거형 아님) |

**채널 정의가 구현에 주는 뜻.** 채널은 코드에 박힌 목록이 아니라 **등록된 어댑터**입니다. 어댑터는 MQ 쪽(수신: 원장 저장 후 `crm.inquiry.in` 에 `inquiry_id`, 발송: `crm.dispatch.out` 소비) 또는 MCP 쪽(같은 일을 하는 MCP 도구) 중 하나로 붙고, 고객 레코드의 `channel` 값은 그 어댑터의 키입니다. 새 채널을 더할 때 CRM 코어·스키마는 바뀌지 않고, 어댑터가 자기 채널의 발송 정책(메시지 창·템플릿·수신 동의, FR-6.10)을 선언합니다.

### D7. AUTO AUCTION ANALYSIS 현재 버전 (사용자 공유, v1.3)

| 항목 | 현재 버전 | 이 PRD 의 기준과 비교 |
| --- | --- | --- |
| 코드북 | **6.0.0** | 같음 — 기준 규격(머리 표)의 576 배치·가중치 프로필·layout_sha256 `7de87223…` 그대로. `@crm/encoding` 의 배치가 6.0.0 과 같은지 시험으로 확인(AC-24) |
| 인코더 | **enc-2.1.0** | §4 의 "구현은 enc-2.x `search` 명령" 범위 안. §3 D5 의 "현재 인코더의 인코딩 코어·토크나이저를 그대로" 에서 "현재 인코더" = enc-2.1.0 |

**반영**

- **첫 벡터 릴리스.** `vr-6.0.0-e1` = 코드북 6.0.0 + enc-2.1.0 의 인코딩 코어·토크나이저(임베더 개정 e1). 매니페스트(§8.6)의 `codebook.version` 은 6.0.0, `encoder.version` 은 enc-2.1.0 입니다.
- **임베더.** 임베더는 별도 프로세스(§3 D6)이므로 CRM 은 enc-2.1.0 의 인코딩 코어 이미지를 사이드카로 그대로 띄우고 루프백 HTTP 로만 부릅니다. 코어의 구현 언어·런타임이 R5 가 가정한 TypeScript · onnxruntime-node 와 다르더라도 CRM 코드는 바뀌지 않고 매니페스트의 `runtime` 칸만 달라집니다(Q22).
- **기존 lot T.** enc-2.1.0 이 만든 lot T 를 같은 코어·정본 모드(배치 1·패딩 없음, §3 R2 M5)로 만들었다면 재계산 없이 `vr-6.0.0-e1` 을 시작합니다. 아니면 정본 모드로 전량 재계산한 뒤 시작합니다(Q22). 어느 쪽이든 첫 release 전에 골든 세트로 CRM 사이드카와 인코더의 T 가 같은지 확인합니다(AC-1).
- **인코더 버전도 버전 관리 대상.** lot 벡터는 임베더뿐 아니라 인코더의 문서 쪽 처리(lot 문장 구성·C 코드 매핑·N·S 척도)에도 달려 있습니다(§3 R2 V8). 그래서 아래처럼 다룹니다.
  - 매니페스트에 `encoder`(버전·이미지 digest)를 넣습니다.
  - X3 응답에 `encoder_version` 을 싣습니다. 활성 release 와 다르면 `ENCODER_VERSION_DIFF` 경고만 남깁니다 — 거부하지 않는 §3 R4 원칙 그대로입니다.
  - 인코더가 올라가 lot 벡터가 바뀌면(`governance.reindex_trigger`) 새 release 로 병행 운영합니다(M7).
  - 벡터가 바뀌지 않는 인코더 변경(예: §8.7 수집기 칸 추가)은 같은 `release_id` 로 매니페스트만 다시 발행합니다.
- **구현.**
  - `AAA_BASELINE`(`@crm/contracts`): 코드북 6.0.0 · enc-2.1.0 · `vr-6.0.0-e1`.
  - `observeRelease()`(`@crm/encoding`): 버전 차이를 경고로 바꿉니다.
  - 사이드카 `/v1/release` 응답은 `codebook_version` · `encoder_version` 까지 검증합니다.

### D8. 인코더 사실 확인 결과(Q22) · Q21 결정 · 문의 파서 보완 (v1.4)

**Q22 — enc-2.1.0 사실 확인 (저장소 코드 기준, 사용자 확인)**

| # | 확인 내용 | 결과 | 반영 |
| --- | --- | --- | --- |
| ① | `search` 가 RabbitMQ 로 X2·X3 를 처리하는가 | **명령줄뿐.** AMQP 코드 없음(`encoder/g9_encoder/search.py` `cmd_search`, argparse). 인코더의 "queue" 는 systemd path 유닛(`encoder_data/queue/*.req` 파일이 생기면 인코딩) — 메시지 대기열이 아님 | X2·X3 RabbitMQ 소비자는 가정대로 **인코더 쪽 P0 작업**(§11 P0). CRM 쪽 계약(`@crm/contracts`)은 그대로 |
| ② | 임베더 설정과 언어·런타임 | **대부분 같고 둘이 다름.** 같음: arctic-embed-l-v2.0 `model_int8.onnx`(onnxruntime CPU), `sentence_embedding` 앞 256 + L2, 512 토큰 절단, 질의에만 `"query: "`(lot 문장은 접두 없음). 다름: **정규화 없음**(unicodedata 없음), **풀링은 ONNX 그래프 안**(코드로 고르지 않음, 모델 카드 기준 CLS). 언어·런타임: Python 3 venv(numpy · onnxruntime · tokenizers) | 매니페스트 `text_normalization: "none"`, `pooling: { where: "onnx_graph", output: "sentence_embedding", kind: "cls" }`, `package.language: "python"`. CRM 은 같은 이미지를 사이드카로 쓰므로 정규화를 따로 하지 않음(FR-2.16). TypeScript 임베더는 만들지 않음(§3 R5) |
| ③ | lot T 를 배치 1·패딩 없음으로 만들었는가 | **아니오 — 배치 32 · 패딩**(`<pad>` id 1, attention_mask 전달). CLS 풀링이면 마스크 덕에 같아야 하지만 int8 모델에서 배치 구성에 따른 미세 차이는 검증 전 | 매니페스트 `inference_mode` 를 문서(배치 32 · 패딩)와 질의(배치 1 · 패딩 없음)로 나눔. 골든 세트로 같은 문장을 배치 1 과 32 로 비교 — **T 캐시(`text_key`)를 비운 상태에서**. 기준 안이면 재계산 없이 `vr-6.0.0-e1` 시작(AC-1, M5) |
| ④ | §8.7 수집기 추가 칸 | **희망가만 있음**(수집기 v7.11.6 부터 `hope_manwon` — KOLON 후상담 희망가 · 오토벨 상세 희망가, 원장·대시보드 기록). 자사 낙찰 여부·실거래가 종류는 없음. 코드북의 `price.transaction` 자리는 있으나 수집기 입력이 없어 항상 비어 있음. 가격 상태는 낙찰가 · 실거래가 · 거래 가격 없음 셋뿐 | X3 칸 이름을 수집기와 같은 `hope_manwon` 으로. 자사 낙찰을 전제한 항목은 칸 추가 후로 미룸 — 그때까지 X3 의 낙찰 차·실거래가 차는 제시하지 않음(§3 D4 임시 규칙, AC-26). 자사 낙찰 여부·실거래가 종류 칸은 **P1 전 수집기 추가** |

구현: `AAA_EMBEDDER_BASELINE` · `AAA_COLLECTOR_FIELDS`(`@crm/contracts`), 매니페스트 스키마(`inference_mode.document/query`, `golden_set.cache: "bypass"`, `golden_set.document_batches`), `classifyLotPrice()` · `offerPriceForLot()`(`@crm/agent`), 관리 화면 안내 문구.

**Q21 — Python 구현은 불필요, TypeScript 가 기준 (사용자 결정)**

- 기준 구현은 TypeScript 입니다. 이식 확인에 쓴 골든 파일(`packages/agent/test/golden/`)은 이제 TypeScript 가 소유하는 기대 출력이고, 바꿀 때는 변경 내역을 그 폴더의 README 에 적습니다. Python 내보내기 스크립트(`scripts/parity/`)는 지웠습니다.
- Python 코드(`crm_agent/`)는 더 고치지 않습니다(동결). 아직 TypeScript 에 없는 모듈(METHOD 1~4 · 벡터북 · VECTOR GRAPH · CLI 명령 일부)을 TypeScript 로 옮긴 뒤 지웁니다. 옮기는 방식은 Q23. → v1.5: 다시 작성을 마치고 지웠습니다(§3 D9).

**문의 파서 보완 (사용자 결정 — 발견한 결함 두 가지)**

| 결함 | 보완 | 시험 |
| --- | --- | --- |
| "2000만원" 의 2000 을 연식으로도 읽음 | **숫자 표 구분.** 금액(통화·만·억·k·million 등이 붙은 수) · 주행거리(km·킬로·키로) · 수량(대·units·cars) 표를 먼저 읽고, 연식은 이 표들이 차지하지 않은 19xx·20xx 에서만 읽습니다. 이상·이하 같은 말은 그 연식이 나온 자리를 기준으로 봅니다. 범위("2000-3000만원", "$10,000-15,000")는 단위가 없는 쪽이 같은 단위를 이어받아 둘 다 금액이 됩니다(아래 값 ≤ 위 값일 때만) | `parser.test.ts` "number tables", 골든 `Kia Sorento 2019 diesel 2000만원` |
| "150٬000 km" 를 주행거리 0 으로 읽어 모든 차가 걸러짐 | **숫자 구분자 필터.** 숫자 사이의 아랍어 천 단위 구분자(٬) · 전각 쉼표(，) · 작은 쉼표 · 아포스트로피(150'000) · 줄바꿈 없는 공백·좁은 공백을 쉼표로 바꾸고 쉼표는 읽을 때 지웁니다. 아랍어 소수점(٫)은 점으로 바꿉니다. 숫자는 다른 숫자의 중간에서 읽지 않고(모르는 구분자면 0 이 아니라 '없음'), 0 인 금액·주행거리는 버립니다 | `parser.test.ts` "separators", 골든 `… 150٬000 km` |

### D9. Q23 결정 — v6 입력으로 재작성, Python 삭제 (사용자 결정, v1.5)

**결정.** METHOD 1~4 · 벡터북 · VECTOR GRAPH 를 54차원 공간 그대로 옮기지 않고 **v6 입력(§3 R6)으로 다시 작성**합니다. 시험은 대역 데이터로 하고, 실제 데이터 연결은 인코더 쪽 RabbitMQ 소비자와 X5 가 생긴 뒤 붙입니다(§3 D8 Q22 ①). 다시 작성한 뒤 Python 구현을 지웠습니다.

| 영역 | 구현 (`packages/agent/src/v6`, `src/graph`) | 시험 |
| --- | --- | --- |
| 입력 | `LotSource`(X5) · `SearchClient`(X2→X3) · `EmbedderClient`(enc-2.1.0 사이드카) 인터페이스. 실제 클라이언트는 인코더 쪽 작업 뒤 | `test/helpers/v6-fixtures.ts` — v6 블록 배치에 맞춘 해시 특징 lot, 가짜 임베더, 메모리 X5·X3 (v6 인코더가 아님을 명시) |
| METHOD 1 | 고객 선호 = 문의 T ×1.0 · 구매 lot ×2.5 · 반응 lot × 점수 × 학습률(최근성 감쇠)의 **블록별 평균**(v6 576 배치, 블록마다 단위 길이, 없는 블록은 비움). 고객 블록 `cb1`(국가 28 · 채널 5 · 언어 5 · 등급 4 · 예산대 · RFM 3 = 45, 576 밖). [가중 공간 선호 ⊕ 고객 블록 × 0.5]에 구면 k-means(시드 고정 PRNG, silhouette 로 k). 선호는 `crm_customer_vectors` 에 `release_id` 와 함께 | `methods.test.ts` |
| 차량 군집 | v6 D 노드(내용 주소 id). centroid = 멤버 lot 의 가중 공간 평균 | `methods.test.ts` |
| METHOD 2 | 가중 공간 centroid cosine + λ·학습 보정(고객 클러스터 × D 노드) | `methods.test.ts` |
| METHOD 3 | 개인정보를 지운 문의 → 질의 T → X2(`buyer_text`, 적용 가격 = 예산 × (1+허용) ÷ 가산 비율, 연식·주행 허용) → X3 → 버전 관측 경고 → 제시 가격(`classifyLotPrice`) · 제약 → 선호 · affinity · lot boost · 모델 일치로 재정렬 → 같은 고객 클러스터의 T 유사 고객 → 채널 정책(등록 어댑터, 24시간 창) → 채널별 전송 + claim-check outbox. 한국어·영어가 아니면 검색만 하고 영업 담당자에게 | `methods.test.ts` · `agent.test.ts` |
| METHOD 4 | 선호를 lot 쪽으로 이동(블록별), 고객 클러스터 × D 노드 affinity EMA, lot boost EMA, 구매 시 lot 판매 처리. 재프로파일링 조건: 군집 없음 · **인코더 릴리스 변경** · 새 lot 수 · 피드백 수. 블록 가중치는 AUTO AUCTION ANALYSIS 것이라 학습하지 않음 | `methods.test.ts` · `agent.test.ts` |
| 조율 | `CRMAgent` — PostgreSQL 위에서 `profile · analyze · match · target · feedback · report · runCycle`, 상태는 `crm_agent_state`, 검색 결과는 `crm_searches`(마이그레이션 `002_methods`) | `agent.test.ts`(PGlite, 샘플 워크스페이스, 릴리스 전환 포함) |
| 벡터북 | K 블록(D 노드) · L 블록(lot) · Q 블록(CRM 입력) — v6 블록 이름과 겹치지 않음(§10). group / cluster / auto 호출, 낡으면 다시 만듦 | `vectorbook.test.ts` |
| VECTOR GRAPH | 스키마 v2.0.0: `VectorRelease` · `Customer` · `CustomerProfile`(576) · `CustomerCluster` · `Lot`(576 + T 256) · `VehicleCluster`(D 노드) · `Inquiry`(원문 없음) · `Search`(질의 T) · `Dispatch` · `Feedback`, 관계 21종, 벡터 인덱스 6개. 다른 릴리스 벡터가 섞이면 검증 오류. Neo4j DDL · 적재(`neo4j-driver` 선택) | `graph.test.ts` |

**아직 붙이지 않은 것.** X5 · X2/X3 · 임베더 사이드카의 실제 클라이언트와 METHOD CLI 명령은 인코더 쪽 RabbitMQ 소비자·X5 가 생긴 뒤 붙입니다. 그 전까지 METHOD 1~4 는 시험 대역으로만 돌아갑니다(사용자가 선택한 조건).

### D10. 시험버전 UI — 실제 수집 데이터로 METHOD 1~4 시험 (사용자 요청, v1.6)

**요청.** "시험버전 > UI 화면 구현". 참조: AUTO AUCTION ANALYSIS 수집기가 모은 실제 경매 데이터(웹 앱 주소 공유).

**확인한 것.**
- 공유된 웹 앱 주소는 이 작업 환경의 네트워크 정책이 막아 직접 열 수 없었습니다. 그 웹 앱(Apps Script `Code.gs` v7.12)은 비공개 버킷 `g9-g9auto-data` 의 파일을 화면에 보여 주기만 합니다. 데이터 경로는 버킷의 파일입니다.
- 버킷 파일 가운데 차량번호·전체 VIN 이 **없는** 것은 인코더 출력 `norm/dashboard_<날짜>.json` · `norm/lot_norm_<날짜>_6.0.0.jsonl.gz` · `norm/nodes_<날짜>_6.0.0.jsonl.gz` 입니다. 출품 리스트(`출품리스트_<날짜>.json/.html`) · 실시간 목록(`live/*_catalog.json`) · 원장(`archive/`)에는 차량번호와 전체 VIN 이 있습니다.
- `lot_norm` + `nodes` 로 실제 576 벡터를 다시 만들 수 있습니다(O 노드 접두 176 ⊕ lot400). 배치와 지문은 CRM `@crm/encoding` 과 같습니다(`7de87223…`). 대시보드에는 벡터가 없고 노드 id 앞 12자리만 있습니다.

**결정 · 구현 (`packages/agent/src/trial`, `crm --pglite <dir> trial --data <폴더>`).**

| 항목 | 내용 |
| --- | --- |
| 입력 | 위 세 파일만, 이름 허용 목록으로 엽니다(폴더와 그 `norm/` 안, 링크는 파일·폴더 모두 따라가지 않음). 같은 날짜에 코드북 버전이 여러 개면(다시 인코딩한 날) 대시보드 코드북의 `lot_norm`·`nodes` 쌍을 읽고, 나머지 파일은 "다른 코드북 버전 — 읽지 않음"으로 알립니다. 수집기 파일은 이름만 "읽지 않음"으로 보여 줍니다. `ext_lot_id`(오토벨 토큰) · 노드 key(VIN 조각) · `vin10` · OCR 칸은 스키마에서 버립니다. VIN 은 1~11자리만, 차량 상세 화면에서만 보입니다 |
| 출품 | `lot_key` 에서 회차·레인·출품번호를 읽습니다(인코더 대시보드의 `lane`·`entry_no` 는 canon 결함으로 늘 비어 있음). KOLON 임시 회차(`D<yyyymmdd>`)와 실제 회차가 함께 있으면 실제 회차만 남깁니다. 주행·시작가 0 은 미상으로 읽습니다 |
| 결과·가격 | `result` 로 판단합니다: 낙찰·상담체결 → 낙찰, 유찰, 취소·출품취소 → 취소, 비어 있음 → 경매 전(`price_status` 는 화면 표시만). 낙찰 차는 자사 낙찰 여부 칸이 생길 때까지 제시하지 않습니다(§3 D8). 유찰 → 희망가, 경매 전 → 인코더 예측 시세(`estimate.pred_manwon`) × 가산 비율. 시작가는 쓰지 않습니다 |
| 벡터 | 질의 쪽 arctic-embed 가 없으므로 lot 과 질의가 같은 **시험 T**(별칭으로 한국어·영어를 맞춘 토큰 해시, 차종 ×3 · 제조사 ×2)를 씁니다. `lot_norm`·`nodes` 가 있으면 V·C·O·N·S 는 실제 v6 값, 없으면 모든 블록이 시험 대체 벡터입니다. 릴리스 `trial-<날짜>-v6\|standin\|mixed`. 모든 화면 아래에 "arctic-embed 아님"을 표시합니다 |
| 차량 군집 | VIN 이 없는 출품은 W·D·I 키가 비어 같은 사슬을 공유합니다. 모델이 아니므로 D 노드 군집과 학습 보정(affinity, METHOD 2·3·4)에서 뺍니다(`MISSING_CHAIN`, 운영 코드에도 적용) |
| 시험 검색 (X3 대역) | 질의 T 와 lot T 의 코사인. X2 필터는 연식·주행과 차량 상태별 가격(CRM 적용 가격, 제시하지 않는 낙찰 차는 알려진 낙찰가). 기본 제외(FR-4.2): 전손·침수·화재(사고 등급 9), VIN 불량, 타인 낙찰·판매 완료 |
| METHOD 3 | dry run — `crm_dispatches` · `crm_outbox` · `crm_searches` 에 쓰지 않습니다. 받는 사람·채널 처리와 고객 메시지를 "미리보기 — 발송하지 않음"으로 보여 주고, 이름 자리에는 고객 ID 를 씁니다. 문의를 고객 이력으로 저장하는 선택(시험 DB)으로 METHOD 1 을 시험합니다 |
| 화면 | 개요 · 출품 차량(필터 · 제시 판정) · 차량 상세(예측 근거 · 비슷한 출품) · 문의 시험 · 고객·매칭(시험 고객 추가 — 이름·연락처 없음, METHOD 1·2) · 피드백(METHOD 4) · 벡터북 · 그래프 · 설정(가산 비율, 관리 화면을 붙임). 관리 화면과 같은 보안(루프백 · Host 검사 · CSRF · 스크립트 없는 CSP) |
| 저장 | 시험 상태는 `--pglite` 폴더에만 둡니다. `CRM_DATABASE_URL`(운영 CRM DB)은 쓰지 않습니다 |

**같이 고친 것.**
- 문의 자체를 그 고객의 마지막 수신 메시지로 계산합니다(24시간 창, FR-6.10). 예전에는 저장 전 문의의 고객이 창 밖으로 잘못 갔습니다.
- 벡터북 자유 문장은 개인정보를 지운 사본만 벡터로 만들고 근거로 보관합니다.
- 제조사 별칭: `KG모빌리티` 와 수입 제조사. 지프·인피니티는 출품 제조사 문자열에만 씁니다(문의의 "지프차"·"지프형"·"인피니티 사운드"가 제조사 조건이 되지 않게). 미니는 "미니밴"과 겹쳐 넣지 않았습니다.
- 별칭은 긴 이름부터 맞추고 맞춘 부분은 지웁니다: "트레일블레이저" 안의 "레이"는 기아 레이가 아닙니다(트레일블레이저·그레이스 차종 추가).
- 시험 T 의 연식 토큰: "2000~3000만원" 같은 예산 범위의 아래 값은 연식이 아닙니다.
- 독립 검토(보안 · 대응 · 회귀, 반박 검증 포함)에서 확인된 결함 9건을 모두 고쳤습니다.

**검증.**
- 시험 자료: AUTO AUCTION ANALYSIS 인코더에 만든 행 25개를 넣어 얻은 세 파일(`packages/agent/test/fixtures/aaa`). 실제 경매 데이터가 아닙니다.
- 로컬 확인: AUTO AUCTION ANALYSIS 저장소의 실제 표본(KOLON 1395회, 1,361대, 경매 전, VIN 없음)을 인코더 입력 형식으로 바꿔 인코더(--no-embed)로 돌리고 시험 콘솔로 열었습니다. 저장소에는 넣지 않았습니다. 1,361대가 4초 안에 열리고, 모든 화면이 15 ms 안에 응답했습니다. 이 표본은 VIN 과 낙찰 이력이 없어 차량 군집 0개 · 예측 시세 0건이므로, 제시 가능한 차가 없습니다.

**AUTO AUCTION ANALYSIS 쪽에서 확인한 사실 (그쪽 담당 판단).**

| # | 사실 | 영향 |
| --- | --- | --- |
| A1 | Drive 의 Apps Script 프로젝트 `appsscript.json` 은 `webapp.access: ANYONE_ANONYMOUS`, 저장소 사본은 `MYSELF` | 배포도 익명 허용이면 주소를 아는 누구나 출품 리스트(차량번호·VIN)를 보고 버킷에 사진·CRM 요청을 쓸 수 있습니다. 배포 관리에서 "나만"으로 되돌리고, 주소가 공유되었으므로 새 배포를 권합니다 |
| A2 | `vectorbook/canon_archive.js:45` 의 `//` 주석이 `round_code … entry_no` 를 삼킴 | 대시보드·`lot_norm` 의 `lane`·`entry_no` 가 늘 비어 있습니다. CRM 은 `lot_key` 에서 읽습니다 |
| A3 | `Dashboard.html` 은 코드북 v5 칸(`summary.nodes.t/.v`, `t_size`)을 읽음 | v6 에서는 노드 칸이 비어 보입니다 |
| A4 | AUTO AUCTION ANALYSIS 에는 `release_id` 가 없음(코드북·인코더 버전만) | 매니페스트(§3 R2)를 만들 때 정합니다. 시험 콘솔은 자체 id 를 씁니다 |
| A5 | `price_status` 에 `낙찰·금액 비공개` 가 있음(KOLON 낙찰 금액 비공개, K Car 가린 금액) | CRM `LotPrice.status` 는 `낙찰가`(낙찰가 없음)로 받고, 원문은 표시만 합니다 |

### D11. Q24 결정 — 발송 전 CRM 승인 · 원화 기본 견적 · 시험 웹 페이지 (사용자 결정, v1.7)

**결정 (사용자 답변).**

| # | 답변 | 뜻 |
| --- | --- | --- |
| 1 | "경매 출품 차량 정보·사진 CRM 승인 > 외부 전송 가능" | 경매 출품 차량의 정보와 사진은 보낼 수 있다. 단, CRM 에서 사람이 승인한 뒤에만. (v1.31: 2026-10-12 결정 ① · ② · ⑧ 로 STUDIO 웹페이지에도 같은 원칙 — CRM 승인키 승인 뒤에만, K Car · 오토벨만, KOLON 제외, §3 D27) |
| 2 | "KRW 가격 기본 > USD \| EUR 환전 가능" | 가격은 원화가 기본이고, USD · EUR 로 바꿔 견적할 수 있다 |
| 3 | "시험 콘솔용 웹 페이지 생성 요청, 시험 문자열 값 입력 직접 진행 예정" | 시험 콘솔을 웹 페이지로 만든다. 문의 문자열은 사용자가 직접 넣어 시험한다 |

**Q24 와의 관계.** AUTO AUCTION ANALYSIS CRM 문서(S2 사람 승인 기본, 경매 원장 · 사진은 밖으로 보내지 않음, 자사 매물만 FOB USD)와 이 PRD(경매 차를 제시 가격으로 METHOD 3 이 자동 발송)가 달랐습니다. 결정은 둘을 합칩니다: 경매 차 안내(이 PRD)는 유지하되 S2 처럼 사람 승인을 거칩니다. 가격은 §3 D4 제시 가격(원화)을 기준으로 USD · EUR 환산을 더합니다. 자사 매물 한정과 FOB 같은 인도 조건은 정하지 않았습니다. 외부 LLM 규칙(S8)은 이미 Q3(개인정보 제거 · 현재 계정)와 같은 방향입니다.

**구현 1 — 발송 승인 (`src/v6/approvals.ts`, 관리 화면 `src/admin/approvals.ts`).**

| 항목 | 내용 |
| --- | --- |
| 상태 | `crm_dispatches.status` = `pending_approval` → `approved` 또는 `rejected`. METHOD 3(`CRMAgent.target`)은 발송 계획을 `pending_approval` 로만 저장하고 outbox 에 넣지 않습니다. 마이그레이션 `003_dispatch_approval` — 이전 행은 이미 outbox 에 들어갔으므로 `approved`. 결정된 행에는 승인자 · 시각이 반드시 있습니다(CHECK) |
| 승인 | 관리 화면 `/approvals`(루프백 · Host 검사 · CSRF, 다른 관리 화면과 같음)에 고객에게 갈 문구 그대로 · 채널 · 견적 통화 · 받는 사람 · 차량을 보여 줍니다. 승인자 이름(필수)과 메모를 받습니다. 승인은 행을 잠그고(`FOR UPDATE`) 상태를 바꾸면서 같은 트랜잭션에 outbox 메시지(`crm.dispatch`, `dispatch.<채널>`, 본문은 `dispatch_id` 만)를 넣습니다. 이미 결정된 발송은 다시 결정할 수 없습니다 |
| 반려 | 상태만 바꾸고 아무것도 보내지 않습니다 |
| 사진 | 승인 뒤 채널 어댑터가 경매장 사진을 붙여 보낼 수 있습니다(어댑터는 다음 작업). 차량번호가 보이는 사진은 가린 뒤 보냅니다 — 차량번호를 벡터 · 원장 · 시험 자료에 넣지 않는 규칙과 같은 취지입니다. v1.8: AUTO AUCTION ANALYSIS 가 모은 사진은 모두 G9 자체 사진으로 봅니다(§3 D12 결정 4) |
| METHOD 4 | 정밀도(반응 차량 ÷ 보낸 차량)는 승인된 발송만 셉니다 |
| VECTOR GRAPH | 스키마 2.1.0 — `Dispatch.status`(필수) · `Dispatch.currency` |

**구현 2 — 견적 통화 (`src/pricing.ts` `quoteCurrency` · `quotePrice`).**

| 항목 | 내용 |
| --- | --- |
| 기준 | 제시 가격은 원화로 계산합니다(§3 D4 그대로 — 적용 가격 × 가산 비율, 1만원 단위 올림). 예산 비교도 원화로 합니다(Q15) |
| 견적 통화 | 고객 `quote_currency`(KRW · USD · EUR). 비어 있으면 문의 통화가 USD · EUR 일 때 그 통화, 아니면 KRW |
| 환산 | 견적 = 올림(원화 제시 가격 ÷ 환율, 10 단위)(`quote_price_round`, USD · EUR 10). 고객 문구에는 "€26,950 (₩3,988만)" 처럼 원화를 함께 적습니다 |
| 환율 | 관리 화면에서 USD · EUR 환율(1 단위당 원, 100~10,000)을 바꿉니다. 변경자 · 메모 · 이전 값 · 새 값이 이력(`fx_rate.USD` · `fx_rate.EUR`)에 남습니다. 기본값(USD 1,350 · EUR 1,480)은 예시라 운영 전에 실제 환율로 설정합니다 |
| 발송 계획 | 받는 사람마다 하나 — 그 사람의 이름 · 언어 · 견적 통화로 씁니다. 한 문구에 통화가 섞이지 않고, 다른 고객의 이름이나 문의 번호가 들어가지 않습니다(군집의 비슷한 고객에게는 문의 번호 없는 안내문, whatsapp-design §11 F1) |

**구현 3 — 시험 웹 페이지 (`packages/agent/browser`, `npm run build && npm run trial-page` → `packages/agent/dist/crm-trial.html`).**

| 항목 | 내용 |
| --- | --- |
| 형태 | HTML 파일 하나(약 535 KiB). 서버 없이 브라우저로 엽니다. 시험 콘솔과 같은 CRM 코드(규칙 파서 · 개인정보 제거 · METHOD 3 targeting · 제시 가격 · 제약 · 견적 통화 · 고객 문구)를 esbuild 로 묶었습니다 |
| 입력 | 문의 문자열을 직접 입력합니다(결정 3). 예시 문장 6개, Ctrl+Enter. 시험 고객 T-PAGE 의 언어 · 채널 · 견적 통화 · 국가를 고릅니다. 설정 탭에서 가산 비율 · USD · EUR 환율을 그 페이지 안에서만 바꿉니다 |
| 결과 | 읽은 조건(검색 문장은 개인정보를 지운 사본) · X2 필터 · 추천(견적 통화 가격과 원화, 점수, 근거) · 제외 사유 · 발송 계획("승인 대기", 승인 · 반려 버튼은 흐름만 보여 주고 보내지 않음) · 이전 시험 · 출품 차량 목록과 상세 |
| 자료 | 기본은 만든 시료(`test/fixtures/aaa`, 실제 경매 데이터 아님)를 페이지 안에 넣었습니다. "인코더 파일 열기"로 실제 인코더 출력(대시보드 · `lot_norm` · `nodes`)을 고르면 그 브라우저 안에서만 읽고 어디에도 올리지 않습니다. 수집기 파일(`출품리스트_*` · `g9live_*` 등)은 시험 콘솔과 같은 허용 목록으로 읽지 않습니다 |
| 보안 | CSP `default-src 'none'` · `connect-src 'none'`, 스크립트 · 스타일은 해시로만 허용. 모든 값은 텍스트로 넣습니다(HTML 로 해석하지 않음). 저장 · 발송 없음 |
| 확인 | `test/trial-page.test.ts`(묶음 · CSP · 시료 결과 = 디스크 파일 결과 · SHA-256 대체 구현). 헤드리스 Chromium: 시료 24대에서 문의 → 추천 → EUR 견적 → 승인 흐름, 휴대폰 폭에서 가로 넘침 없음, 네트워크 요청 0. 로컬의 실제 표본(KOLON 1,361대, 저장소에 넣지 않음)은 약 1초에 열리고 검색은 약 0.15초 |

시험 콘솔(`crm trial`)에도 같은 규칙을 적용했습니다: 시험 고객의 견적 통화, 추천의 환산 가격, 받는 사람 경로의 "승인 대기 — CRM 에서 승인해야 보냄".

### D12. WhatsApp — 사용자 결정 · 수신 구조 · 메시지 로그 · 분류 (사용자 결정, v1.8)

**결정 (사용자 답변, 2026-10-10).**

| # | 답변 | 뜻 · CRM 적용 |
| --- | --- | --- |
| 1 | "현재 personal WhatsApp > 예정 WhatsApp Business app" | 번호는 지금 개인용 WhatsApp 에 있고 WhatsApp Business 앱으로 옮긴다(같은 휴대폰, WhatsApp 자체 이전으로 대화 유지). 그 뒤 공존으로 Cloud API 를 붙인다 — 아래 경로 C → A |
| 2 | "Coexistence (recommended)" | Business 앱이 Cloud API 옆에서 계속 동작한다. 담당자가 휴대폰 앱으로 보낸 메시지(`smb_message_echoes`)는 방향 `echo` 로 기록하고 24시간 창을 움직이지 않는다 |
| 3 | "Should the CRM import past chat history? > 허용, 현재 claude 세션 이용한 로그 분류·기록 요청 > 패턴 학습용 / claude 세션으로 분류한 학습 데이터 셋 적용 > 분류 활용" | 과거 대화 가져오기 허용: 공존 연결 때의 `history` 웹훅(최대 약 6개월)과, 그 전에는 사용자가 올리는 WhatsApp "대화 내보내기" 파일. 가져온 이력은 원래 시각으로 기록하고 문의를 만들지 않으며 METHOD 3 을 돌리지 않는다. 메시지는 개인정보를 지운 사본으로 이 Claude 세션에서 분류해 학습 데이터(출처 `claude-session`)로 남기고, 분류기가 그 패턴을 키워드 규칙 옆에서 쓴다. 고객 문장이 든 데이터라 CRM DB · 비공개 작업 공간에만 두고 저장소에는 넣지 않는다 |
| 4 | "AUTO AUCTION ANALYSIS 수집 사진 > 전부 G9's own photo 정의 \| 담당 staff 승인 후 발송 > 내부 매입 검토용 원칙과 위배되지 않음" | AUTO AUCTION ANALYSIS 가 모은 사진은 모두 G9 자체 사진으로 본다. 담당자 승인(Q24, §3 D11) 뒤에만 보내며 "내부 매입 검토용" 원칙과 충돌하지 않는다. 차량번호 가림은 그대로(§3 D11). AUTO AUCTION ANALYSIS `CLAUDE.md` §4 의 문장("경매장 사진은 어떤 경로로도 외부로 안 나감")은 **그쪽 저장소에서 사용자가 고쳐야 한다** — CRM 은 그 저장소를 바꾸지 않는다(§12 의존). (v1.31: 2026-10-12 결정 ② "두 저장소 규칙 통일"로 AUTO AUCTION ANALYSIS · Catalogue-STUDIO 의 `CLAUDE.md` 를 같은 뜻으로 고침 — CRM 승인을 거친 1:1 발송 · STUDIO 웹페이지만, K Car · 오토벨만, KOLON 제외, §3 D27) |
| 5 | "Meta 정책에 따름" | 결제 수단 · 템플릿 · 수신 동의 · 한도는 Meta 정책을 따른다(아래 'Meta 정책') |

**확인하지 않은 것.** 사용자가 공유한 `web.whatsapp.com`(본인 Chrome 세션)은 열 수 없고 쓰지 않았습니다. 프록시가 그 호스트를 막고(403), 주소에는 세션이 들어 있지 않으며, WhatsApp Web 을 조작하는 것은 개인 계정의 비공식 자동화(WhatsApp 약관, AUTO AUCTION ANALYSIS 규칙 "Meta는 공식 API만")입니다. 과거 대화는 지금은 대화 내보내기 파일로, 나중에는 공존 `history` 웹훅으로 받습니다.

**번호 연결 경로 (C → A).**

| 단계 | 내용 |
| --- | --- |
| C. 개인용 → Business 앱 | 같은 휴대폰에서 WhatsApp Business 앱으로 옮김(대화 유지). CRM 작업 없음 |
| A. 공존 연결 | Embedded Signup v4(`whatsapp_business_app_onboarding`)로 파트너(Solution Partner · Tech Provider)를 거치거나 G9 가 Tech Provider 가 됨 — 직접 개발자용 자가 경로는 확인되지 않음(Q28). v2 · v3 는 2026-10-15 종료. +82 번호의 공존 가능 여부는 Meta 연결 화면만 알려 줌. 연결 뒤 24시간 안에 연락처 · 이력 공유, 앱 2.24.17 이상 |
| 공통 준비 | 비즈니스 포트폴리오 → 비즈니스 인증 → Business 유형 Meta 앱 + WhatsApp 제품 → 시스템 사용자와 만료 없는 토큰(`whatsapp_business_messaging` · `whatsapp_business_management`) → WhatsApp 계정의 **결제 수단** → 앱을 WABA 에 구독 → 콜백 URL · 확인 토큰, 필드 `messages` · `smb_message_echoes` · `history` · `smb_app_state_sync` · `account_update` 구독 → 템플릿 승인 |
| 공존의 제약 | 처리량 초당 20건 고정(G9 규모에 충분), 1:1 대화의 사라지는 메시지 · 한 번 보기 · 실시간 위치 없음, 방송 목록 불가, 그룹 동기화 없음, 연결 기기 해제, 앱을 약 2주마다 열어야 함. echo 는 과금되지 않고 창을 열지 않음 |

**수신 구조 (이번 버전은 받기만 — 발송기 없음, `WA_SEND_ENABLED=false`).**

```
Meta ──HTTPS──▶ TLS 프록시(:443, /webhooks/whatsapp 만, 본문 4 MiB, 질의 문자열 없는 접근 로그)
                   │ 127.0.0.1:8790
                   ▼
            crm wa-webhook   (별도 프로세스 · DB 역할 crm_wa_ingest = crm_wa_inbox 쓰기만(INSERT · id) · 앱 시크릿과 확인 토큰만, 액세스 토큰 없음)
                   │ 원본 바이트 한 줄 → 200 (DB 오류 503 → Meta 가 7일 동안 다시 보냄)
                   ▼
            crm_wa_inbox  (WA_INBOX_RETENTION_DAYS 뒤 삭제)
                   │ 임대(lease)로 가져감, 5번 실패하면 사람 확인용으로 멈춤
                   ▼
            crm wa-worker  (내부 · 열린 포트 없음)
              ├ 고객: wa_id · BSUID 로 찾거나 등록(국가 · 언어), 두 키가 다른 고객이면 합치지 않고 확인 대상
              ├ crm_messages: wamid 로 한 번만, 분류(규칙 + 학습 모델), 상태 · 담당자
              ├ crm_wa_contacts: 24시간 창 = 고객이 보낸 모든 실시간 메시지(echo · 이력 · 가져오기 제외)
              ├ crm_consents: 수신 거부 키워드 · 동의 버튼
              └ 문의: 90초(최대 10분) 묶음 → crm_inquiries + outbox(crm.inquiry, inquiry_id 만) — PRD X1 claim-check
crm admin (127.0.0.1:8765) ── 메시지 로그 화면 /messages  (웹훅 경로는 관리 화면에 없고, 관리 경로는 웹훅에 없음)
```

| 항목 | 구현 |
| --- | --- |
| 웹훅 검사 순서 | GET 구독 확인(`hub.mode=subscribe` · 확인 토큰 고정 시간 비교 · 평문 challenge, 아니면 403) / POST: `application/json`(415) → 선언 길이 ≤ 상한(413) → 읽으면서 누적 상한(413) → `X-Hub-Signature-256` 을 **받은 원본 바이트**로, 현재 또는 교체 중인 이전 앱 시크릿(401) → JSON(400) → `whatsapp_business_account` · 항목 ≤ 100 · 모든 `entry.id` = `WA_WABA_ID` · `phone_number_id` = `WA_PHONE_NUMBER_ID`(아니면 200 "ignored", 저장 · 재전송 없음) → 수신함 한 줄(바이트가 같은 재전송은 무시) → 200. 상한 기본 3.5 MiB(Meta 공식: 웹훅 본문 최대 3 MB) |
| 중복 · 재전송 | 수신함 `body_sha256` 유일, 메시지 `(channel, wamid)` 유일, 상태 `(wamid, status)` 유일 — 같은 이벤트가 다른 봉투로 와도 한 번. 7일 + 1시간보다 오래된 이벤트는 `stale` 로 기록만(나이는 웹훅이 받아 둔 시각 기준 — worker 가 늦게 처리해도 같음; 수신 거부는 오래돼도 기록), 5분 넘게 미래인 시각은 표시. 타임스탬프가 시각이 아닌 메시지(10자리 초과)는 그 메시지만 malformed. 멈춘 수신함 행도 `WA_INBOX_RETENTION_DAYS` 뒤 지우고 건수를 로그에 남김 |
| 고객 등록 | BSUID → wa_id 순으로 찾음. 한 키만 맞으면 다른 키를 같은 고객에 연결, 둘이 다른 고객이면 `crm_customer_merge_candidates`(값 없이 종류만). 없으면 같은 숫자의 저장 번호가 하나일 때 연결, 아니면 `CWA-…` 고객 생성(프로필 이름, `+` 번호, 국가 = 국가 번호(+1 은 없음, BSUID 접두가 대안), 언어 = 첫 글). 번호가 바뀐 BSUID 는 시스템 메시지로 같은 고객에 연결. 공유된 연락처(`contacts`)로는 고객을 만들지 않음 |
| 24시간 창 (F2) | 고객이 보낸 **모든** 실시간 메시지 시각(`crm_wa_contacts.last_inbound_at`)과 문의 시각 중 늦은 것. echo · 이력 · 가져오기 · 우리 발송은 창을 움직이지 않음. Meta 문서상 고객의 **통화**도 창을 열지만 공존에서 CRM 은 통화를 보지 못함 — 창을 짧게 보는 쪽이라 발송을 보류할 뿐 안전 |
| 상태 | `sent < delivered < read` 순위로만 앞으로, `failed` 는 delivered · read 를 이기지 못함. 모르는 wamid 도 기록 |
| 문의 | 같은 고객의 실시간 글을 90초(첫 글부터 최대 10분) 모아, 차량 조건이 읽히면 문의 1건 + outbox 를 한 트랜잭션으로. 숫자만 · 인사 · 파일 요청은 문의가 아님. 원문은 CRM DB 에만, 파서 · 임베더로는 개인정보를 지운 사본만 |
| 수신 거부 | 전체 메시지 STOP · UNSUBSCRIBE · СТОП · 수신거부 등과 명시 문구("광고 수신거부")는 `crm_consents` 철회(전체 · 광고), 근거는 메시지 id. 담당자가 붙인 수신 거부도 철회로 기록. 전체 철회 전에 보낸 묶음 글은 문의가 되지 않고(뒤에 새로 쓴 글은 문의), METHOD 3 은 문의 뒤 전체 철회한 고객에게 계획을 만들지 않으며(`OPTED_OUT` → 영업 담당자), 비슷한 고객 추천에서는 철회(전체 · 광고)한 고객을 빼고, 승인 대기 중 철회하면 승인을 거부합니다(반려만) |
| 로그 | id 와 건수만 — 본문 · 질의 문자열(확인 토큰) · 번호 · BSUID · 이름 · 서명은 남기지 않음 |
| 비밀 | 환경 변수(이름만, 값은 DB · 로그에 쓰지 않음): `WA_APP_SECRET(_FILE)` · `WA_APP_SECRET_PREVIOUS(_FILE)` · `WA_WEBHOOK_VERIFY_TOKEN(_FILE)` · `WA_WABA_ID` · `WA_PHONE_NUMBER_ID` · `WA_WEBHOOK_PORT`(8790) · `WA_WEBHOOK_MAX_BYTES`(3.5 MiB) · `CRM_WA_INGEST_DATABASE_URL`(선택) · `WA_INBOX_RETENTION_DAYS`(30) · `WA_SEND_ENABLED`(false, true 는 거부). 발송기용으로 예약: `WA_ACCESS_TOKEN(_FILE)`(worker 만) · `WA_GRAPH_API_VERSION`(v26.0) · `WA_GRAPH_BASE_URL` — 이 버전은 읽지 않음 |

**메시지 로그 (`crm_messages`, 채널 공통).** 한 행 = 메시지 하나: 채널 · 외부 id(wamid, 가져온 줄은 내용 해시) · 방향(`in` 고객 · `out` CRM 발송 · `echo` 담당자가 휴대폰 앱으로 보냄) · 출처(`live` · `history` · `import`) · 고객 · 유형(text · image · interactive · button · location · contacts · reaction · unsupported …) · 보낸 시각 · 원문(또는 캡션) · 첨부 메타데이터(종류 · id · mime · sha256 · 파일 이름, 바이트는 저장하지 않음) · 답장 대상 · 언어 · 문의 · 발송 · 분류 · 처리 상태(미처리 · 처리 중 · 완료) · 담당자 · 메모 · 발송 상태. 분류와 상태의 모든 변경은 `crm_message_label_log` 에 남습니다.

**분류 체계 (다중 분류).** 메시지마다 분류를 몇 개든 붙이고, 분류마다 근거(고객 원문의 일치 구간) · 신뢰도 · 출처를 둡니다. id 는 DB 와 학습 데이터에 저장되므로 바꾸지 않습니다.

| 묶음 | 분류 id | 세부 |
| --- | --- | --- |
| 문의 Inquiry | `inquiry.stock` · `inquiry.price` | 가격: 차량 · 운송비. 품목 참조("lot 3" · "#2" · "3번" · "the second one")는 따로 돌려줌 |
| 파일 요청 Demand file | `file.photo` · `file.video` | 대상 엔진 · 외관 · 실내 · 특정 부위, 부위 22종(앞 범퍼 · 뒤 범퍼 · 헤드램프 · 도어 · 보닛 · 하부 · 계기판 · 차대번호 · 흠집 등) |
| 서류 요청 Demand document | `doc.contract` · `doc.registration`(자동차등록증) · `doc.deregistration`(말소증) · `doc.export_declaration`(수출신고필증) | — |
| 송금 Transfer fund | `fund.transfer` | 송금 알림(notice) · 증빙 첨부(proof) |
| 기타 Other | `other.greeting` · `other.thanks` · `other.opt_out` · `other.unknown` | 인사 · 감사는 다른 내용이 없을 때만, 수신 거부는 전체 · 광고 범위(동의 철회로 기록) |

| 출처 | 뜻 |
| --- | --- |
| `rules` | 키워드 규칙(한국어 · 영어 · 러시아어 · 아랍어 · 스페인어 · 프랑스어) — 정밀도 우선: 요청 신호 · 부정 · 감사 · 고객이 보낸 파일 · "영상통화" · 차 이름(Suzuki Swift, Audi TT) 등을 가림 |
| `learned` | 학습 모델 — 규칙이 먼저, 학습 모델은 확률 기준 이상에서 분류를 더하고 `other.unknown` 을 채움. 수신 거부는 학습하지 않음(명시 키워드만) |
| `claude-session` | 이 Claude 세션이 개인정보를 지운 사본에 붙인 분류(학습 데이터) |
| `claude` | 화면의 "Claude 재분류" — `use_llm` 과 고정 키 지문이 있을 때만, 고정 계정 · 개인정보를 지운 사본만, 인용을 원문 구간에 다시 맞춤 |
| `manual` | 담당자가 고친 분류 |

**과거 대화 · 학습 데이터 흐름.**

| 단계 | 명령 · 동작 |
| --- | --- |
| 1 가져오기 | `crm messages import-export --file chat.txt --me "<G9 표시 이름>"` — Android · iOS, 한국어 · 영어 · 러시아어(와 프랑스어 · 스페인어 · 아랍어 숫자) 날짜 형식, 여러 줄 메시지, `<Media omitted>` · `<미디어 없음>` · `<Без медиафайлов>`, 시스템 줄. 파일 하나 = 대화 하나, `--me` 가 방향을 정하고(G9 줄 = echo), 상대가 고객(번호면 번호로 연결 · 생성). 원래 시각 · 처리 완료로 기록, 문의 · METHOD 3 · 창 없음, 다시 가져와도 두 번 넣지 않음. 공존 `history` 웹훅도 같은 규칙 |
| 2 내보내기 | `crm messages export-for-labeling --out <jsonl>` — 분류되지 않은 고객 메시지를 개인정보를 지운 JSONL(메시지 id · 지운 문장 · 유형 · 방향 · 언어)로. 지우기 = `redactPii` + 9자리 이상 숫자열 + 그 고객의 이름 단어. 파일은 권한 600, 저장소 밖에 둠 |
| 3 분류 | 이 Claude 세션(또는 담당자)이 JSONL 에 분류를 붙임 — 원문은 세션으로 가지 않음 |
| 4 들여오기 | `crm messages import-labels --file <jsonl> --source claude-session` — 메시지마다 감사 행, 모르는 id · 잘못된 분류는 건수로 보고(종료 코드 1) |
| 5 학습 | `crm messages train [--apply]` — 분류별 다항 나이브 베이즈(토큰 로그 오즈). 숫자 · 이메일 · 자리표시 · 링크는 토큰에서 빠지고, **3건 이상 · 2명 이상 고객**에 나온 토큰만 씀(고객 고유 단어 배제). 모델은 `crm_classifier_models` 에만, 저장소에는 넣지 않음. `--apply` 는 규칙 · 학습으로 붙은 분류를 새 모델로 다시 매김(담당자 · 세션 분류는 그대로) |

**메시지 로그 화면 (`crm admin` → `/messages`, 승인된 초안 `docs/ui-drafts/message-log.html`, 화면 `docs/message_log.png`).** 위쪽 메뉴(제시 가격 · 발송 승인 · 메시지 로그). 유형별 미처리 타일, GET 필터(분류 · 파일 대상 · 처리 상태 · 채널 · 방향 · 분류 출처 · 기간 · 고객 / 번호 끝 4자리 / 단어), 최신순 목록(번호는 `…1234`, 미리보기는 개인정보를 가린 사본, `dir="auto"`). 고객 대화(`/messages/thread`)에서만 원문이 보이고, 웹훅에서 추출한 고객 카드(이름 · 국가 · 언어 · `+998 ••• 0001` · 24시간 창 · 수신 동의 · 겹치는 식별자) · in / out / echo 말풍선 · 근거가 표시된 분류 표가 있습니다. 분류 고치기(여러 개 · 파일 대상 · 부위 · 상태 · 담당자 필수 · 메모)는 출처 `manual` 과 감사 행 하나로 저장됩니다. 관리 화면과 같은 보안(루프백 · Host 검사 · CSRF · 스크립트 없는 CSP · 이스케이프). 시험 웹 페이지에는 규칙 분류기를 브라우저에서 돌리는 "메시지 분류 시험" 탭이 있습니다(저장 · DB · 학습 모델 없음).

**Meta 정책 (결정 5, 2026-10-10 확인 — 발송을 만들 때 공식 문서로 다시 확인).**

- **결제 수단은 어떤 발송보다 먼저.** 2026-10-01 부터 창 안 자유 메시지(서비스 메시지)도 번호당 월 1,000건 뒤 과금되고, 결제 수단이 없는 사업자는 과금 시점부터 서비스 메시지가 전달되지 않습니다(Meta 는 1,000건 초과분으로 한정하지 않음). 창 안 유틸리티 템플릿도 같은 날부터 과금. 받는 메시지는 무료.
- **24시간 창** 밖에서는 승인된 템플릿만, 마케팅 템플릿은 수신 동의가 필요합니다. 사용자별 마케팅 한도(여러 사업자 합산, 131049 는 24시간 대기), 미국(+1) 번호 마케팅 템플릿 중단(창 안은 가능).
- **같은 사용자에게 6초에 1건**(131056, 45건 순간 허용 · 4^n 초 물러남). 처리량은 받는 · 보내는 메시지를 함께 셈.
- 웹훅 본문 최대 3 MB(공식), 실패한 웹훅은 7일 동안 재전송 · 중복 가능, 상태의 `pricing.category` 는 2026-10-01 부터 `service`, v24+ 에서는 `conversation` 이 빠짐 — 스키마가 요구하지 않음.
- 범용 AI 비서 금지(사업 전용 AI 는 허용). Graph API v26.0.
- 국내법: 정보통신망법 제50조(영리 목적 광고성 정보 — 사전 동의, 21시~8시 별도 동의, 전송자 · 수신 거부 방법 표시)가 외국 바이어에게 보내는 메시지에 적용되는지는 법률 확인(Q29). `crm_consents.night_ok` 칸을 미리 둠.

**발송 (다음 작업, 이번에는 만들지 않음).** 승인된 발송만(§3 D11), 창은 계획할 때가 아니라 **보내는 순간** 다시 확인, 창이 닫혔으면 동의한 고객에게 템플릿 또는 보류 · 영업 대기열, 사진은 승인 화면에서 본 번호판 가린 사본만 업로드(media id), 발송당 사진 상한, 131026 은 수동 재시도 허용, 오류 본문은 코드만 기록. 군집의 비슷한 고객(`broadcast_to_cluster`)은 동의 기록이 생기기 전까지 문의 고객에게만.

**같이 고친 것.** F1 — 발송 계획은 받는 사람마다 하나이고 그 사람의 이름 · 언어 · 견적 통화로 씀(다른 고객의 이름 · 문의 번호가 들어가지 않음, §3 D11 표 갱신). F2 — 창은 문의뿐 아니라 고객이 보낸 모든 메시지로 계산(`lastInbound` 가 `crm_wa_contacts` 를 읽음).

**마이그레이션 `004_whatsapp`** — §14.2 표.

**검증.** `wa-webhook.test.ts`(서명 · 핸드셰이크 · 크기 · 503 · 로그) · `wa-inbound.test.ts`(임대 · 고객 · 식별자 · 멱등 · 창 · 상태 · 문의 묶음 · 동의 · 이력 · 학습 모델 · 로그에 번호 · 이름 · 본문 없음) · `chat-export.test.ts` · `messages-cli.test.ts` · `classify.test.ts` · `learn.test.ts` · `admin.test.ts`(메시지 로그) · `trial-page.test.ts`. 시험 자료는 모두 만든 것(+1555010xxxx 번호, 지어낸 이름)입니다.

### D13. 요청 2~5 — 검색 품질 방법론 · 구조 인코딩 · 차종 범위 · 검색 점수 기준 (사용자 요청, v1.8)

**요청.**

| # | 요청 | 결정 |
| --- | --- | --- |
| 2 | "임베딩의 품질이 일관되지 않음 — 임베딩 품질 테스트 정량화 방법론 검토" | 방법론 `docs/search_quality_methodology.md` + 평가 도구 `crm eval-search`(FR-6.14 보정의 입력) |
| 3 | 구조 인코딩: 제조사 \| 차종 \| 연식 \| 색상군 \| 옵션(스마트키 \| 썬루프 \| 네비게이션) \| 승차인원 \| 주행거리 \| 사고등급(무사고 \| 도장 외판 n판 이하) \| 가격 범위 | 하드 조건 = X2 필터, 부드러운 선호 = 부분 C · O 점수, X3 `facts` 로 CRM 이 다시 판정(FR-2.21 · FR-4.10 · FR-5.6) |
| 4 | "차종 범위 매칭 안되는 차량 > 추천 하지 않음" | 범위 밖 차량은 추천 · 완화 대안 어디에도 없음(FR-6.13) |
| 5 | "검색/점수 일정 점수(threshold) 미만 > 추천 하지 않음" | X3 유사도에 절대 ∧ 1위 대비 상대 기준, 지문별(FR-6.14) |

**요청 2 — 방법론 (요약, 전문은 `docs/search_quality_methodology.md`).**

- **원인 분해.** 파일럿(대체 T, 실제 KOLON 회차 · 만든 문의 48건, 집계만): ① 점수 크기가 관련도가 아니라 문의에 따라 움직임(한국어 대 영어 Δ1위 0.12, 군더더기 16단어로 1위 0.745 → 0.490, 1위 변동계수 0.24), ② 동점이 순서를 정함(lot 43 % 가 같은 식별 문장, 결과 68 % 동점), ③ 표기 변형(철자 Jaccard@10 0.41 → 별칭 수정 뒤 1.00, 두 자리 연식 0), ④ 인코더 변경(v1 → v2 overlap@10 0.61, τ 0.32, 정밀도 0.90 기준 0.465 → 0.30), ⑤ 운영 경로 고유 원인(배치 패딩 · 스레드 · 반정밀도 · `ORDER BY` 없음 · `score` = RRF · 프로필 무시 · 별칭 사전 둘).
- **세트 · 지표.** gold(약 300건, 0~3 채점) · silver(lot 칸 규칙) · 교란 · 결정성 골든. 주 지표 nDCG@10, Recall@30(= X3 k), MRR, P@10, 다른 차종 추천 비율(게이트 0), 빈 결과 · 잘못 추천 · 잘못 비움, ROC/PR-AUC, Jaccard@10 · Kendall τ(짝 질의 · 릴리스 사이). 신뢰구간은 문의 단위 부트스트랩, 릴리스 비교는 짝 비열등성(하한 > −0.02).
- **릴리스 게이트 Q0~Q9**(무결성 · 결정성 · 계약 · 범위 안전 · 비열등 · AC-4 · 기준 보정 · 불변성 · 범위 · 병행 운영)와 실행 위치(CRM CI · 인코더 VM · CRM VM 내부 평가 · 병행 운영 · 모니터링).
- **평가 도구 `crm eval-search --data <norm> --set <jsonl>`** (`packages/agent/src/eval`). 라벨 세트(gold 등급 또는 gold 의도 → silver 규칙)를 시험 세계(같은 파서 · 범위 · 기준 · X3 대역)로 돌려 위 지표 · 기준 훑기 · 짝 일관성 · 층을 보고합니다. DB 없음, 보고에는 집계와 세트 id 만.

**요청 3 — 구조 인코딩.** 원칙: **하드 조건은 필터**(코드북 `filters.filter_first_rule` — AUTO AUCTION ANALYSIS 가 벡터 탐색 전에 적용, CRM 이 X3 에서 다시 판정), **부드러운 선호는 부분 블록 점수**, N · S · 가격은 질의 벡터에 넣지 않고, 원문은 T 에 남습니다. C 나 O 가 있으면 프로필 `search`(FR-2.13).

| 필드 | v6 위치 | 실제 회차 lot 자료 (KOLON 1395회, 1,361대) | X2 인코딩 | CRM 판정 (X3 `facts`) |
| --- | --- | --- | --- | --- |
| 제조사 | C 슬롯 없음(`manufacturer_tier` 만), T 문장 | 1,361(제조사 30종) | `filters.scope.makers` — 르노코리아는 수집기 규칙대로 RSM(REN 아님) | `listing.maker` |
| 차종 | C · N 슬롯 없음, T 문장 · D 노드 | 1,361(157 차종). CRM 별칭이 아는 차종 64 종(1,125대) → 보완 뒤 별칭 · 코드가 아는 차종 155 종(검색 가능한 1,355대 중 1,354대 — 남은 하나는 이름이 연식과 같은 푸조 2008) | `filters.scope.families`(정식 이름, 정확 일치, 가족 이름은 포함되는 하위 차종까지) | `listing.model`, 공유 차종은 `listing.generation` · `trim`(R4) |
| 차급 | C `body_type` · `vehicle_kind` · `body_config` | `body_type` · `vehicle_kind` 1,361, `body_config` 0 | `filters.scope.classes` | `facts.c`, 없으면 X5 576 의 C 원핫, 둘 다 없으면 범위 밖 |
| 연식 | N `year_norm` | 1,355 | `year_min` · `year_max` ± 허용 | `listing.year` |
| 색상군 | C `color4`(흰색·진주 · 검정 · 회색·은색 · 유채색) | **0**(상세 페이지에만) | 부드러운 `c_block.color4`, "만 / only" 면 `filters.color4`, "말고 / no" 면 `exclude_codes.color4` | `facts.color.group4` |
| 옵션 | O 슬롯(스마트키 · 썬루프 · 파노라마 · 내비) | **0**(상세 · 성능 기록에만) | 부드러운 `o_block`(코드북 가격 영향 가중), "필수 / must" 면 `filters.options_required` | `facts.options` — 관측된 옵션만(`o_final`), 추정 옵션은 있음으로 세지 않음 |
| 승차인원 | N `seats_n`, T 문장 | **117(8.6 %)**("N인승" 표기에서만) | `filters.seats { values \| min \| max }` | `facts.seats` |
| 주행거리 | N `mileage_log` | 1,361 | `mileage_max_km` × (1 + 허용) | `listing.mileage_km` |
| 사고 등급 | S `SA_G1..9` · 부위 · `pos` | 등급 **1,195(87.8 %)**, 모두 목록 등급(무사고 · 단순교환 · 골격)뿐, `pos`(부위별 수리) **0** | `filters.accident { policy, n }` | `facts.accident`(등급 범위 · 외판 도장 · 교환 판수 · 도장 기록 여부 · 침수) |
| 가격 범위 | 벡터에 없음 | 시작가 1,136, 희망가 · 낙찰가 · 예측가 0 | `applied_price_min/max_manwon` = 예산 ÷ 가산 비율 ± 허용(FR-3.9) | 제시 가격(FR-6.9) |

**자료 주의.** 색상 · 옵션 · 외판 판수 필터는 **수집기가 경매 전 차량의 상세 페이지를 모으기 전까지 아무것도 통과시키지 못합니다**(Q26) — 지금은 그런 조건의 차량이 모두 "미확인"으로 승인자에게 갑니다. 인승은 8.6 % 만 알고, 사고는 목록 등급뿐이라 "도장 n판"은 한 대도 통과하지 못합니다. 위 회차는 스크립트로 수집기 형식을 흉내 낸 것이라(모르는 인승을 5로 채움 · 단순교환 등급 대응 차이) 운영 수치와 다를 수 있습니다. 수집기 `MODEL_DICT` 의 157/157 은 같은 회차로 만들어 다른 날 · 경매장에 대한 근거가 아닙니다.

**정한 기본값 (사용자가 바꿀 수 있음).**

| 항목 | 기본값 |
| --- | --- |
| 무사고 | 사고 등급 ≤ 2(경매장 뜻 — 교환 · 골격 없음). 목록 등급 무사고 [0, 2] 는 통과, 단순교환 [3, 4] · 골격 [5, 8] 은 실패 |
| 도장 외판 n판 이하 | 외판 13 곳(P05 는 도장에서 빼고 교환에는 넣음)의 PAINT 또는 SHEET_WELD 수 ≤ n, 등급 ≤ 2, 전체 재도장 아님. **도장을 기록하는 양식(KOLON P · 글로비스 PP)에서만 통과**, 그 밖(K Car 등)은 미확인. NEED_REPAIR · DAMAGE 는 도장도 교환도 아님 |
| "외판 n판"(동사 없음) | 도장 + 교환 판수(`panels_max`), 뜻이 모호하다고 표시 |
| 그 밖 | 완전무사고(`no_paint`), 법정 무사고 · 단순교환 OK(`legal_no_accident`), 외판 교환 n판(`exchange_max`), 사고 무관(`any`). 침수 단어는 `flood_free` |
| 모름 · 실패 | 조건이 **모름**이면 차를 남기고 "미확인: …" 사유로 승인자에게, **실패**면 뺌. 완화 대안으로 돌아올 수 있는 실패는 색상뿐 |
| 색상 · 옵션 | 부드러운 선호가 기본, "만 / only / must / 필수"면 하드 필터. 부분 점수는 요청 칸마다 코드북 가중(OR 목록은 any-of), lot 이 모르는 칸은 0.5 점(제안 — AUTO AUCTION ANALYSIS 채점기라 합의 필요, §8.10) |
| 문의 칸 | `Inquiry` 에 선택 칸만 더함(`colors` · `colors_excluded` · `options` · `seats` · `accident`, zod 기본값 없음) — 기존 파서 골든 25건은 그대로, 새 골든 8건(`test/golden/README.md`) |

**요청 4 — 차종 범위 (모델 범위 규칙).**

- **범위** = `{ families[], makers[], classes[], on_unknown: "exclude" }`. 차종은 CRM `MODEL_ALIASES` 정식 이름으로 **정확히** 맞춥니다. 인코더의 앞 · 뒤 일부 일치(`fam_match`)는 쓰지 않습니다 — 크루즈~맥스크루즈 · 베라크루즈, CLS클래스~LS(벤츠 대 렉서스), S6~S60(아우디 대 볼보), GL클래스~GLA/GLB/GLC/GLE/GLK 로 새기 때문입니다.
- **차종 이름 · 코드 (보완).** 별칭 표는 실제 회차 lot 의 차종 계열을 모두 덮습니다(lot 이 쓰는 한글 차종 이름 + 영문 · 수출명 + 흔한 표기 — 공개된 차종 이름만). 모델 코드도 차종입니다: BMW 시리즈 코드(118d · 320i · 520d · 740Li · M340i, BMW 바로 뒤의 세 자리 숫자), BMW X 의 구동 · 엔진 표기(X5 xDrive30d · X3 20d), 벤츠 등급 코드(C200 · E220d · S-350 · GLC300 · GLE 450, 벤츠와 그 등급 · 코드 목록 바로 뒤의 "E 300" · "C63" · "Benz E 300 or C 250" — 같은 문장 뒤쪽의 "a 10 year old car" 는 아님), 렉서스 코드(ES300h · RX350). 금액 · 거리 · 대수 · 기간이 붙은 숫자("BMW 150 тыс км", "120 days", "LC 100%", "price is 300 dollars", "1600 cc")와 BMW 차대 코드(E90 · G30)는 코드가 아닙니다. 일상어나 사람 이름과 같은 차종 이름(Ray · Torres · Cooper · Golf · CC · A1 · Q3 · LC · ES · Model 3 · 골프 · 폴로, 베트남어로 '차'인 XE · XF · XJ, Damas · Matiz, "3 GT" · "5GT" …)은 제조사 바로 뒤(같은 제조사의 이름 · 숫자 · "or" 목록이 사이에 있어도 됨 — 목록은 여덟 낱말까지라 긴 입력도 선형 시간)나 모델 번호 앞에서만 읽습니다("Lexus ES 300h or RX", "BMW X5, X6"). 크루즈 옵션 · 오토크루즈 · 골라보고 · 프리랜서는 크루즈 · 라보 · 랜서가 아닙니다. 제네시스 쿠페는 구형 제네시스와 다른 차종입니다.
- **차종 계층 (가족 · 하위 차종).** 수집기가 한 차종 이름 아래 둔 하위 차종(X시리즈 → X1~X7, 체로키 → 그랜드 체로키, 렉스턴 → 렉스턴 스포츠 · 칸, 코란도 → 코란도 스포츠, 티볼리 → 티볼리 에어, M · i 시리즈, 그란투리스모 → 3 · 5 · 6 GT)은 정식 이름이 따로 있습니다. **lot 쪽**은 차종 이름이 먼저이고, 공유 차종이면 세대(`listing.generation`), 없으면 트림(`listing.trim`) 이름이 하위 차종을 정합니다(가족의 하위 차종이 아닌 이름은 무시). 하위 차종 이름이 없으면 가족 이름 그대로라 그 가족을 요청한 문의에만 범위 안입니다. **문의 쪽**은 가족 이름이 '포함되는' 하위 차종을 덮되, 문의가 그 가족의 하위 차종을 하나라도 말하면 덮지 않습니다: "아이오닉" = 아이오닉 전부(5 · 6 · 9 포함), "아이오닉 5" = 아이오닉 5만, "X시리즈" = X1~X7, "렉스턴 스포츠" = 스포츠 · 칸. 차급이 다르거나 다른 이름으로 팔리는 하위 차종은 덮지 않습니다: "Rexton" = SUV 만(렉스턴 스포츠는 픽업), "Korando" = SUV 만, "Cherokee" ≠ 그랜드 체로키, "Range Rover" ≠ 스포츠 · 이보크 · 벨라, "Discovery" ≠ 디스커버리 스포츠, "5 Series" ≠ 5 GT. X2 `filters.scope.families` 에는 펼친 이름을 보냅니다. 실제 회차의 나뉜 결과는 내부에서만 확인했습니다(X시리즈 18대 · 렉스턴 12대 · 티볼리 11대 · 체로키 8대 · 코란도 7대 · 그란투리스모 4대 · M 2대 · i 1대). 그란투리스모 lot 은 트림의 시리즈 코드로도 GT 가 정해집니다("GT 320d" → 3 GT, "630d" → 6 GT). 제네시스 모델(구형 제네시스 · 제네시스 쿠페 · G70~GV80 · EQ900)은 수집기가 현대 · 제네시스 어느 제조사로도 두므로("현대 / 제네시스 DH", "제네시스 / G80"), 문의가 그중 하나를 말하면 두 제조사가 서로의 lot 을 받습니다 — 차종은 그대로 정확 일치.
- **차급**은 파싱한 차체(SUV · 세단 · 화물 · 승합 · 경차 · 쿠페, 문장의 "경차")에서 — 화물 밴("스타렉스 밴", "cargo van", "panel van", "фургон")은 lot 코드에서 화물(`VK_TRUCK` · `BC_VAN`)이므로 화물로 읽고, 승합 · 미니밴 · 그냥 "van" 은 승합입니다 — lot 의 차급은 C 코드로: SUV = `BT_SUV_S/M/L`, 세단 = `BT_SUB` · `BT_COMPACT` · `BT_MID` · `BT_LARGE_S` · `BT_LARGE`(크기 등급 — 해치백 포함), 경차 = `BT_LIGHT`, 화물 = `VK_TRUCK` · `BT_TRUCK` · `BC_VAN`, 승합 = `VK_VAN` 또는 화물이 아닌 `BT_RV`, 쿠페 = `BT_SPORT`. lot 의 C 코드는 X3 `facts.c` → X5 576 의 C 원핫 → 모름(= 범위 밖) 순입니다.
- **적용 지점 셋.** X2 `filters.scope`(AUTO AUCTION ANALYSIS 가 순위 전에 — 범위 밖 lot 이 k 를 쓰지 않게, §8.10), CRM 의 X3 결과 재확인(`MODEL_SCOPE`), 완화 경로.
- **완화**는 연식(±1 더) · 주행 · 가격 허용 오차(2배) · 색상만 넓힙니다. 범위 · 하드 제외 · 사고 실패는 넓히지 않고, 대체 차종(투싼↔스포티지 등)은 더하지 않습니다. 범위 안에 아무것도 없으면 빈 결과 → 영업 담당자(`NO_RESULTS`).
- **모르는 차종 이름**(별칭이 풀지 못하는 이름, 그리고 파서가 제조사 뒤에서 찾았지만 별칭 · 코드로 풀지 못한 이름 `Inquiry.models_unresolved` — "BMW E90", "현대 갤로퍼", "Mitsubishi Delica")은 문의를 `MODEL_UNRESOLVED` 로: 자동 추천 · 발송 없이 영업 담당자에게(FR-6.4). 예전의 "모르는 이름이면 차종 검사를 끔"과, 모르는 이름을 버리고 제조사만 남기던 동작("BMW 520d" → BMW 전부)을 대신합니다. 찾는 규칙은 보수적입니다: 제조사 뒤 두 단어 안에서(문장 부호 · 줄바꿈 · 맺음말에서 끊김 — "Hyundai. Thanks Omar", "Brand: Hyundai\nFuel: Diesel". 제조사 바로 뒤의 쉼표 · 콜론, 따옴표 · 괄호, 양식의 "Model:" 은 이어짐. 조사만 붙은 제조사 "쌍용으로" 는 거기서 끝, 현대글로비스 · 현대캐피탈 · 현대적인은 제조사가 아님), 모델 코드 꼴(영문 ≤ 3 + 숫자 1~4 + 영문 ≤ 4)이거나 대문자로 시작하는 라틴 · 키릴 단어이거나 한글 단어(조사 뗌)이고, 숫자 · 단위(9000usd · 2cars · 7pax · 40ft) · 연료 · 차체(냉동탑 · 윙바디 · 캠핑카 · Taxi · Bus · Camioneta · Furgon · Седан · Минивэн 포함) · 연식 · 통화 · 색상 · 옵션 · 인사 · 양식 이름표 · 도시 · 항구(Lagos …) · 스페인어 · 프랑스어 일상어(Usado · Occasion) · 한국어 반말 동사(있어 · 구해줘) · 트림 앞말(더뉴 · 올뉴) · 불용어 · 대수("x5") · 분기("Q3")가 아니며, 같은 두 단어 안에 풀린 차종이 없을 때만입니다("BMW F10 520d" 는 5 Series). "BMW 2019 under 20000" · "Hyundai 4WD diesel" · "Kia LPG 15k" · "Benz white 7 seats" · "Toyota hybrid" · "현대 디젤 자동" 은 아무것도 찾지 않습니다. `models_unresolved` 는 찾았을 때만 있는 선택 칸이라 파서 골든 25건은 그대로입니다.
- **남은 한계.** 이름이 연식과 같은 차종(푸조 2008)은 차종으로 읽지 않습니다. 소문자로만 쓴 모르는 라틴 이름("toyota hiace")과 별칭 표에 없는 제조사 뒤의 이름은 `MODEL_UNRESOLVED` 가 되지 않습니다(제조사도 없으면 범위가 없음). 운영 X3 가 `listing.generation` · `trim`(§8.10 제안)을 싣기 전에는 공유 차종 lot 이 가족 이름으로 남아 하위 차종 문의("BMW X5")의 범위 밖입니다. 시험 대체 T 는 지문 `crm-trial-standin-t/3` 과 함께 예전 별칭 표를 그대로 씁니다(`trial/standin-vocab.ts`) — 새 별칭이 시험 순위 · 보정한 시험 기준을 움직이지 않게. 운영 수집기의 `bodyTypeOf` 는 차체를 추정해 채울 수 있고 그 표시가 기록에 남지 않으므로, "모르는 차체 = 범위 밖"이 추정값을 잡지 못합니다. 이름표 목록은 닫힌 목록이라 새 일상어 · 지명은 새 항목이 필요하고, 제조사 바로 뒤 쉼표 다음의 사람 이름("Kia K5 or Hyundai, Omar")은 아직 이름으로 읽힙니다. AMG · Maybach 같은 하위 브랜드는 차종 계열이 아니므로 `MODEL_UNRESOLVED`(영업 담당자)입니다.

**요청 5 — 기준 규칙과 보정.**

- **규칙.** CRM 최종 점수 · RRF 가 아니라 X3 유사도에 겁니다: 차량은 `유사도 ≥ abs` **이고** `유사도 ≥ rel × (같은 문의의 범위 안 결과 중 1위 유사도)` 일 때만 남고, 나머지는 `BELOW_THRESHOLD` 입니다. 범위(요청 4)가 먼저이고 1위도 범위 안에서 잽니다. 유사도는 X3 결과의 T 코사인(`block_cos.T`, 없으면 `score`)입니다: `search` 프로필의 `score` 는 부분 C · O(색상 · 옵션 선호)를 섞으므로, 선호를 말할 때마다 보정한 기준이 움직입니다(색상 자료가 없으면 0.40 이 약 0.36 처럼). 기준은 T 만으로 보정했습니다.
- **설정.** `AgentConfig.score_thresholds = { default: { abs: null, rel: 0.55 }, by_fingerprint: { "<시험 T 지문>": { abs: 0.40, rel: 0.55 } } }`. 운영 지문은 **보정 전**(절대 기준 없음)으로 시작하고 관리 화면이 활성 지문(가장 최근 검색의 지문)에 "보정 전"을 보입니다. 상대 0.55 는 어디서나 적용합니다. 관리 화면에서 범위 검사(0~1) · 이력(`score_threshold`)과 함께 바꿉니다(가산 비율과 같음).
- **차급만 말한 문의**("SUV 아무거나", "경차")도 같은 규칙이고, 추천 근거에 "class-only request" 를 붙입니다 — 파일럿에서 이런 문의의 맞는 차는 점수가 낮습니다(중앙값 0.38).
- **빈 결과**는 FR-6.4: `NO_RESULTS`(범위 안 결과 없음) · `BELOW_THRESHOLD`(범위 안 결과가 모두 기준 미달) · `NO_MATCH`(조건에 맞는 차 없음, 완화 대안은 내부).
- **보정 절차**(릴리스마다, 방법론 §10.4): 키 = 임베더 지문 × 프로필 × 블록 × 문의 종류, 70/30 분할, 격자(abs 0~1 · 0.005, rel 0.5~1 · 0.05), 정밀도 ≥ 0.95(더 엄격한 점에서도 — 단조 포락선) · 잘못 추천 ≤ 5 % · 절대 기준 ≥ 잡음 p99.9 를 만족하는 재현율 최대점, 문의 부트스트랩 신뢰구간, 남긴 분할로 검증, 서명 매니페스트 `quality.score_gate`(제안), 병행 운영에서 재확인. `crm eval-search` 가 세트 하나에 이 선택을 해 줍니다. 시험 T 의 0.40 · 0.55 는 대체 T v2 파일럿 값(정밀도 0.965 · 재현율 0.925)이고, 운영 지문의 값은 실제 사이드카 · X3 와 gold 세트로 정합니다(Q27).

**검증.** `methods.test.ts`(범위 · 차급 · 경차 · `MODEL_UNRESOLVED` · 차종 계층 · 모델 코드 요청 · 기준 · 완화 · R3 인코딩과 3상태 판정 · 사고 정책 · 외판 판수) · `trial-data.test.ts`(시험 X3 의 범위 · 조건 · `facts`, 공유 차종의 세대 · 트림, 고정된 대체 T 별칭) · `parser.test.ts`(색상 · 옵션 · 인승 · 사고 읽기, 새 골든 8건, 차종 별칭 · 코드 · 문맥 이름 · 풀지 못한 이름과 그 함정) · `admin.test.ts`(기준 화면) · `eval.test.ts`(지표 · silver 등급 · 세트 · 평가 실행 · CLI).

### D14. AUTO AUCTION ANALYSIS 정규화 분류 · CRM 역할 · 요청 1~4 — 탐색 처리 4.1 · 참조 키 4.2 (사용자 정의 · 요청, v1.9)

**사용자 원문 (2026-10-11, 그대로).**

```text
<정의>

* AUTO AUCTION ANAYSIS (차종.세대 기준) 정규화 분류자 정의: 차종.세대>하위군>클러스터(색상.옵션.사고 등)
* CRM agent 역할: 고객 입력 키워드>벡터북 분류기준 적용 임베딩>임베딩 값을 T블록 인코딩>AUTO AUCTION ANAYSIS 반환 결과[그룹 정보 (차종.세대 | 하위군 | 클러스터)]>고객 결과 값 출력(CRM agent 목표.역할)

<What I need from you>

1. Exported chats>추후 업로드 예정

2. WhatsApp number>Business 계정: 예정 사항
3. Inquiries that name only a vehicle type:

* SUV, 경차→C 블록 정규화 값 참조

[eg.모닝: (C) 제조사 티어 국산 | 대중종별(자동차관리법 분류) 승용차종 | (크기·형태) 경차 | 연료·동력 가솔린 | 변속기 자동 | (토크컨버터)색상군 유채색·기타

* 아무거나

if case 1) 고객 데이터 있음: 고객 블록 데이터 기반→선호도 가중치 감안 추천
if case 2)없으면→random 추천

4. AUTO AUCTION ANALYSIS

4.1.탐색기능 프로세스 정의: 현재 키워드 입력시 문자열>임베딩>인코딩>전송>T블록>V벡터 차원(W>D>I) 1차 분류 후>2차 C블록 유사도 탐색
4.2.탐색 요청 참조 키 값 열거

* model scope>차종.세대
* 승차인원.인승(seats)>차량제원 | 차종.세대 하위군 분류
* options→O블록 정규화 키 참조
* colour.color→C블록 색상군 키 참조
* accident grade>외판·골격 판정 키 참조
* 무사고→판정 값 전무(없음=판금.용접|교환|도장)
* 도장 n판 이하.미만→반환값: 판정 값 n판 이하.미만
* 도장 이력 없음→반환값: 판정 값 0판
* 차대.골격 사고 있음→2랭크 판정 값 이하(2랭크|A랭크|B랭크|C랭크)
* 차대.골격 사고 없음→1랭크 판정 값 이상 (1랭크)
* vehicle details>차량 제원 값(제조사|차량명|최초등록일 연식|주행(km)|색상|연료|배기량|변속|인승) 입력>임베딩>인코딩>탐색>반환

* 위 열거 정보 외→반환 불필요(=반환 하지 않음)
```

**요청과 결정.** 사용자가 정하지 않은 값은 "기본값(바꿀 수 있음)"으로 두고 Q30~Q38(§12)에 올렸습니다. 나머지는 원문 그대로 따릅니다. AUTO AUCTION ANALYSIS 쪽 계약 전문(한국어, AAA 담당용)은 [`docs/AAA_SEARCH_CONTRACT.md`](docs/AAA_SEARCH_CONTRACT.md)입니다.

| # | 요청 (요지) | 결정 · CRM 적용 |
| --- | --- | --- |
| 정의 1 | AUTO AUCTION ANALYSIS 정규화 분류자 = 차종·세대 > 하위군 > 클러스터(색상 · 옵션 · 사고 등) | X3 결과마다 그룹 정보 `group {node, sub, clusters}`(아래 '용어'). CRM 은 고객 출력을 차종·세대 > 하위군으로 묶고, 클러스터는 승인자 화면의 표지로 씁니다(FR-5.6 · FR-6.16) |
| 정의 2 | CRM 역할 = 고객 키워드 > 벡터북 분류 기준 임베딩 > T 블록 인코딩 > AAA 반환 결과 [그룹 정보 (차종·세대 \| 하위군 \| 클러스터)] > 고객 결과 출력 | 파서가 4.2 키를 코드북 분류 기준의 값으로 읽고(C · O 코드, 외판·골격 판정 키, 세대 줄기), 질의 T 는 지금처럼 만들고, X2 에 탐색 모드 `mode`, X3 에 그룹 정보, 고객 문구는 그룹으로 묶습니다(FR-2.21 · FR-6.15 · FR-6.16) |
| 1 | Exported chats — 추후 업로드 예정 | 지금 만들 것 없음. 가져오기 도구는 v1.8 에 있습니다(`crm messages import-export`, §3 D12). **대기** — 파일이 오면 그대로 가져오고 학습 데이터 흐름을 돌립니다(§12 의존) |
| 2 | WhatsApp number — Business 계정 예정 | 지금 만들 것 없음. 연결 경로는 §3 D12(개인용 → Business 앱 → 공존). **대기**(§12 의존, Q28) |
| 3 | 차종만 말한 문의(SUV, 경차) → C 블록 정규화 값 참조(모닝 예). "아무거나": 고객 데이터 있음 → 선호도 가중치, 없음 → random | `class` 모드 — C 값만, T 와 T 기준 없음, 결과마다 C 블록 정규화 값(`c_profile`). `anything` 모드 — case 1 고객 선호 T + 그룹 선호 가점, case 2 문의 id 로 고정한 무작위(차종·세대 노드마다 1대씩)(FR-6.15) |
| 4.1 | 문자열 > 임베딩 > 인코딩 > 전송 > T 블록 > V 벡터 차원(W > D > I) 1차 분류 > 2차 C 블록 유사도 탐색 | AAA 처리 순서 A0 하드 필터 → A1 1차 W > D > I 하향 빔(VIN 이 없는 차는 제조사 > 차종 > 세대 G 사슬) → A2 2차 C 노드 유사도 → A3 모드별 가중합(FR-4.10). 시험 대역이 같은 순서로 돌고 단계마다 보고합니다(시험 화면 "4.1 탐색 단계") |
| 4.2 | 탐색 요청 참조 키 열거(차종·세대 · 인승 · 옵션 · 색상 · 외판·골격 판정 · 차량 제원 9종), 그 밖은 반환하지 않음 | 키마다 결정 하나(아래 표). X2 키는 열거한 그대로, X3 은 그 키의 값 + 그룹 정보 + `lot_key` · 내부 `price` 만(FR-5.6, Q34). v1.10: + 차량 식별키 `vis`(Q34 결정, §3 D15) |

**용어 — 사용자 용어로 쓰고 AAA 표를 함께 적습니다.** AAA 코드의 "클러스터"(`crm.vehicle_cluster`, 군집)는 사용자의 **하위군**이고, 사용자의 **클러스터**는 AAA 의 "클러스터 그룹"(`crm.cluster_group`)입니다(AAA v7.11.17 은 화면 이름만 바꿈).

| 사용자 용어 | AAA 표 · 키 | 계약 필드 |
| --- | --- | --- |
| 차종·세대 | `crm.vehicle_node.node_key` = `제조사\|차종\|세대\|연료\|변속`, 이름 `차종 › 세대 · 연료 변속`(세대가 비면 `(세대 미상)`) | `group.node {key, label}` — 범위는 키의 앞 세 부분(줄기 `제조사\|차종\|세대`)으로 맞춤 |
| 하위군 | `crm.vehicle_cluster.disc_key` — 차급별 구분자(경차 `van` · 소형 `hatch` `cc` · 세단 `cc` · SUV `drive` `seats` `cc` · 승합 · RV `seats` · 화물 `drive` `cargo`), 예 `drive=4WD&seats=7인승&cc=2.2`, 모르는 값 `k=` | `group.sub {key, label, values}` — 이름은 노드 안에서 값이 갈리는 구분자만, 구분자가 없으면 `단일` |
| 클러스터 | `crm.cluster_group` + `crm.cluster_group_lot` — 차종·세대(또는 하위군) 조건 필수 + 세부 조건(색상 · 옵션 · 사고 …) AND, 한 차가 여러 클러스터에 들 수 있음 | `group.clusters [{id, name, customer_label}]` — ACTIVE · MATCH 만, 이름은 내부용 |

- CRM 은 AAA 의 `node_id` · `vehicle_cluster.cluster_id`(재구성 때 바뀜)를 쓰지 않고 `node.key`, `(node.key, sub.key)`, 클러스터 `id` 로만 잇습니다. 결과에 `group` 이 없으면 CRM 이 수집기 규칙을 옮긴 함수(`v6/groups.ts` — 노드 키 · 이름, 하위군 구분자)로 차종·세대 · 하위군을 다시 계산하고(`source: "crm-recompute"`, 승인자 화면에 "CRM 재계산") 클러스터는 비웁니다. 수집기 상태 파일(`crm/state_<날짜>.json` — AAA 내부 `lot_id` 키, 가격 분포 · 고객군 · 이전 출품 포함)은 읽지 않습니다.
- 차종·세대 > 하위군은 나눔(partition)이고, 클러스터는 한 노드 안에서 겹치는 표지입니다 — 세 번째 나눔 층이 아닙니다.
- **W > D > I 는 VIN 사슬이지 차종·세대가 아닙니다.** VIN 이 없는 차는 모두 결측 사슬 하나에 들어가므로(실제 회차: 1,361대 중 VIN 0대 → W · D · I 노드 각 1개), 1차 분류는 VIN 이 없는 차에 **G 사슬**(제조사 > 차종 > 세대, 탐색 때 만드는 색인)을 씁니다(Q36).

**탐색 모드 (`searchMode`, 첫 일치 — FR-6.15).**

| 모드 | 언제 | T | T 기준 (FR-6.14) | 순위 |
| --- | --- | --- | --- | --- |
| `spec` | 양식의 제원(`Inquiry.spec`), 또는 차종을 말하고 나머지 제원 중 **4개 이상**을 점값으로 줌(연식 · 최초등록, "이하"가 없는 주행, 색상, 연료, 배기량, 변속, 인승) — 기본값 | lot 문장 꼴 `{연식}년식 {제조사} {차량명}. {차종}, {연료}, {변속기}, 배기량 {cc}cc, {인승}인승.` 을 질의 쪽(`query: `)으로 임베딩(Q33) | 범위 안 | `search` 프로필(T 1.0 · C 0.6 · O 0.3 · N 0.5) |
| `model` | 제조사 · 차종 · 세대 · 모델 코드를 말함("현대 아무거나"도 제조사 범위 — 기본값) | 개인정보를 지운 문의 문장(지금과 같음) | 범위 안(§3 D13 그대로) | 점수 순 |
| `class` | 차급(SUV · 세단 · 경차 · 화물 · 승합 · 쿠페) 그리고/또는 C 값(국산 · 수입, 연료, 변속, 색상)만 — "SUV 아무거나"도 여기(기본값: C 값만 말한 문의도 이 모드) | 없음 | 없음 — 차급 필터가 관문 | C 점수 → CRM 재정렬 → 차종·세대 노드를 돌아가며(첫 바퀴 노드당 2대) → 최신 연식 → 낮은 주행 → `lot_key`(기본값) |
| `anything` | 아무거나 · any car · 추천, 또는 차량 낱말이 없음(예산 · 연식 · 주행 · 인승 · 옵션 · 사고만) — 기본값. 차급 없이 C 값과 함께 쓴 아무거나("디젤 아무거나")도 여기 — 연료 · 국산/수입이 후보를 좁힘(v1.9.1) | case 1 고객 선호 T / 그룹 선호만 · case 2 없음 | 없음 | case 1 점수 + 그룹 선호 가점 / 그룹 선호만 = AAA 무작위 후보를 그룹 선호로 정렬 / case 2 AAA 가 뽑은 순서 그대로(재정렬 없음) |

**4.2 키 → CRM 동작.** 모르는 값은 "없음"이 아니라 "모름"이고, 모르면 차를 남겨 "미확인: …"으로 승인자에게, 실패면 뺍니다(§3 D13 원칙 그대로).

| 4.2 키 | 문의에서 | X2 | lot 쪽 판정 (X3) | 반환 |
| --- | --- | --- | --- | --- |
| model scope > 차종·세대 | 차종 이름만 = 그 차종의 모든 세대(그대로). 차종 옆 세대 코드("쏘렌토 MQ4", "그랜저IG", "IG 그랜저", "5시리즈 G30") = 그 세대의 모든 페이스리프트 · 연료. 코드 단독은 3자 이상이고 표에서 유일할 때만(MQ4 · GN7 · CN7 · DN8 · NX4 …), 두 글자 코드(IG · DM · AD · SL · CM · TM …)는 차종 옆에서만. 서수("4세대 쏘렌토"), 고유한 페이스리프트 이름("쏘나타 디 엣지" = 그 단계만, 기본값). 모호한 이름("더 뉴 쏘렌토" · "더 뉴 K5" · "올 뉴 모닝" · G70 …)은 문의 연식으로, 연식이 없으면 후보 합집합 + "세대 모호" 표시 — 하나를 몰래 고르지 않음. 신형 · 구형은 범위가 아니라 부드러운 선호(기본값) | `filters.scope.generations[] {family, stems, codes, years, term, ambiguous}` — `stems` = 수집기 세대 문자열 `제조사\|차종\|세대` | `group.node.key` 의 줄기를 수집기 `nkey` 규칙(NFKC · 소문자 · 공백과 기호 제거)으로 맞춤. 세대가 빈 lot(세대 미상)은 연식이 세대 기간 ±1 안이면 미확인, 밖이면 범위 밖 | `group.node`, `details.name {family, gen, trim}` |
| 승차인원 · 인승 > 차량 제원 \| 하위군 | "7인승" · "9 seater" · "7 мест"(§3 D13 그대로) | `filters.seats {values \| min \| max}` | `details.seats`(제원 인승 칸 · 이름의 `N인승`) → 없으면 `group.sub.values.seats`(하위군) → 없으면 미확인. 인승으로 차급을 정하지 않음(11인승 이상도 승합으로 강제하지 않음, 기본값) | `details.seats` + `seats_source`(`spec` \| `subgroup`) |
| options → O 블록 키 | 스마트키 `OP_SMART_KEY`, 썬루프 `OP_SUNROOF` · `OP_PANORAMA`, 파노라마 `OP_PANORAMA`, 내비 `OP_NAVI`, "필수 / must" | 필수 `filters.options_required`, 선호 `o_block` | **관측** 옵션만: 있음 → 통과, 옵션 목록에 없음 → 실패, 추정 옵션 · 목록 없음 → 미확인 | 요청한 코드만 `options {coverage, present, imputed}` |
| colour → C 블록 색상군 | 흰색·진주 `CG_WHITE` · 검정 `CG_BLACK` · 회색·은색 `CG_GRAYSILVER` · 유채색 `CG_CHROMATIC`, "만 / only" · "말고 / no" | 단독 `filters.color4`, 제외 `exclude_codes.color4`, 선호 `c_block.color4` | `details.color.group4`, 없으면 미확인 | `details.color {raw, group4}` |
| accident grade > 외판·골격 판정 키 | 아래 '외판·골격 판정 키' | `filters.accident {policy, n, op, strict, frame_clean, flood_free}`(v1.10: `frame_counts_paint` 없앰) | 판정 `accident`(아래) | 판정 값(승인자만) |
| vehicle details (9종) | 양식 제원 또는 점값 4개 이상 → `spec` 모드 | `mode: "spec"`, `spec`(9종 원값), `n_block` 원값(연식 · 개월 수 · 주행 · 배기량 · 인승 — AAA 가 코드북 변환), 연료 · 변속 · 색상은 부드러운 C, 인승은 `filters.seats` | — | **모든 결과**에 `details`: 제조사 · 차량명 `{family, gen, trim}` · 최초등록일(없으면 연식) · 주행 · 색상 `{raw, group4}` · 연료 `{code, label}` · 배기량 · 변속 `{code, label}` · 인승 |
| (그 밖) 국산 · 수입, 배기량, 최초등록 | 국산 · 수입 → 부드러운 C `manufacturer_tier`, "2.2" · "2,199cc" → 배기량, "최초등록 2021년 3월" | `c_block` · `spec` | — | — |

**차급만 · 아무거나 (요청 3).**

- **차급만 = C 블록 정규화 값.** 하드: `filters.scope.classes` — 경차 = `body_type` BT_LIGHT, SUV = BT_SUV_S/M/L, 세단 = BT_SUB · BT_COMPACT · BT_MID · BT_LARGE_S · BT_LARGE(크기 등급 — 해치백 포함), 화물 = VK_TRUCK · BT_TRUCK · BC_VAN, 승합 = VK_VAN 또는 화물이 아닌 BT_RV, 쿠페 = BT_SPORT(§3 D13 의 표 그대로). 부드러운 C(`c_block`): 국산 → `manufacturer_tier` ∈ {MT_KOR_MASS, MT_KOR_PREM}, 수입 → {MT_EU_PREM, MT_EU_MASS, MT_JP, MT_US, MT_EV, MT_EXOTIC}(MT_EV 를 수입에 넣는 것은 기본값), 가솔린 → FU_GAS, 자동 → TR_AT, 색상 → color4, 소형 · 중형 · 대형 SUV → BT_SUV_S · M · L(기본값: 크기는 부드럽게 — 실제 회차의 SUV 는 모두 BT_SUV_M).
- **모닝 예**는 경차 lot 하나의 C 값입니다: 제조사 티어 국산 대중 `MT_KOR_MASS` \| 종별 승용 `VK_PASS` \| 차종(크기·형태) 경차 `BT_LIGHT` \| 연료 가솔린 `FU_GAS` \| 변속기 자동(토크컨버터) `TR_AT` \| 색상군 유채색·기타 `CG_CHROMATIC`. 색상은 차 한 대의 값이므로 "경차"만 말하면 차급만 보내고, "경차 자동 흰색"이면 TR_AT 과 CG_WHITE 를 더합니다. 결과마다 이 여섯 칸을 한국어 이름과 함께 `c_profile` 로 돌려받아 승인자 화면에 보입니다.
- **"고객 데이터 있음"** = 고객의 선호 벡터가 있거나(`has_history`) 그룹 선호가 비어 있지 않음. **그룹 선호**(`CustomerProfile.group_prefs`)는 구매 lot ×2.5 · 반응 lot × 피드백 점수 × 학습률 · 문의가 말한 세대 · 차종 ×1.0 을 최근성으로 감쇠하고 최댓값 1 로 정규화한 차종·세대 노드 · 하위군 · 클러스터 · 차종 가중치입니다. 문자열 키라 인코더 릴리스가 바뀌어도 남습니다(선호 벡터는 릴리스마다 다시 만듦).
- **case 1 (데이터 있음):** X2 `anything.basis: "preference"`, 청크 = 고객 선호 T. CRM 최종 점수 = 검색 점수 + `profile_blend` × 선호 유사도(지금과 같음) + `group_pref_lambda`(0.3, 기본값) × lot 이 맞는 가장 구체적인 단계(클러스터 > 하위군 > 차종·세대 > 차종)의 그룹 선호 가중치(단계 안에서는 AAA `groupScore` 처럼 가장 큰 값 — v1.9.1: 좋아한 차종이 거절한 차종·세대를 가리지 않음). T 기준 없음. 근거 "고객 선호(구매·문의 이력) 기반". 그룹 선호 가점은 `class` 모드에도 붙고 `model` · `spec` 에는 붙지 않습니다(범위가 정함, 기본값).
- **그룹 선호만 (v1.9.1):** 선호 벡터가 없고(아직 없음 · 인코더 릴리스가 바뀌어 버려짐) 그룹 선호만 있으면 쓸 선호 T 가 없으므로 X2 는 case 2 와 같은 무작위 요청이고, CRM 이 받은 후보를 그룹 선호로 정렬합니다(`anything_basis: "group"`). 근거 "고객 그룹 선호 기반(선호 벡터 없음)" — "고객 데이터 없음"으로 보이지 않습니다.
- **case 2 (데이터 없음):** X2 `anything {basis: "random", seed: <문의 id>, per_group: 1}` — AAA 가 차종·세대 노드를 `seed` 로 섞어 노드마다 제시 가능하고 필터를 통과한 차를 1대씩 k 대까지 뽑습니다(기본값: 균등이 아니라 노드별 층화). 같은 문의는 같은 결과(승인자 · 감사 재현). CRM 은 순서를 바꾸지 않고 기준도 걸지 않습니다. 근거 "무작위 추천(고객 데이터 없음)".

> **v1.10 — 바뀜 (§3 D15).** 아래 `frame_es` · `frame_paint` · 설정 `accident_frame_counts_paint`, "도장 n판 = 판정 판수", "도장 이력 없음 = 무사고", "외판 n판 · 외판 교환 n판 → `paint_max`" 는 v1.9 기록입니다. Q31 결정으로 골격 사고 = 2랭크 교환 또는 A · B · C 랭크의 판금·용접 · 교환(`frame`), Q32 결정으로 `paint_max` = 외판 n판 도장(외판 13곳의 도장 · 판금·용접 수, `outer_min` · `outer_max`)이고 "외판 교환 n판"은 키가 아닙니다. 위치 · 랭크 · 세 분류 · 무사고 술어는 그대로입니다.

**외판·골격 판정 키.** 판정 값 = 사용자의 세 낱말 **교환 · 판금·용접 · 도장**입니다.

- **세는 위치**: 코드북 `panel_parts` P01–P19 의 모든 위치(옆이 모르는 `P02.?` 는 1판). 한 위치 = 1판. 범퍼 · 램프 · 유리 · 미러 · 화물 적재함은 세지 않습니다. 랭크: **1** P01 후드 · P02 프론트펜더 · P03 도어 · P04 트렁크리드 · P05 라디에이터서포트 / **2** P06 쿼터패널 · P07 루프 · P08 사이드실 / **A** P09 프론트패널 · P10 크로스멤버 · P11 인사이드패널 · P17 트렁크플로어 · P18 리어패널 / **B** P12 사이드멤버 · P13 휠하우스 · P14 필러 · P19 패키지트레이 / **C** P15 대시패널 · P16 플로어패널. 사이트 양식이 아예 적지 않는 위치(P05 는 세 사이트 모두)는 통과를 막지 않습니다(가정 A1, 기본값).
- **분류**: 교환 = REPLACED · WELD_CUT · NEED_REPLACE, 판금·용접 = SHEET_WELD · NEED_REPAIR · DAMAGE, 도장 = PAINT. 그 밖의 유형(REFIT · NEED_ADJUST · NEED_PAINT · CORROSION · SCRATCH · DENT · GLASS_*)은 세지 않고 승인자에게만 보입니다. 현재 상태 유형(교환 필요 · 수리 필요 · 손상)을 그 분류로 세는 것은 AAA 등급 사다리와 같고 기본값입니다. 사이트마다 같은 글자의 뜻이 다르므로(A · X · P) 원 글자가 아니라 수리 유형으로 판정합니다.
- **lot 마다**(참 · 거짓 · 모름 3상태): 판정 판수 `N ∈ [n_min, n_max]`, `exch` = 어디든 교환, `frame_es` = 2 · A · B · C 랭크의 교환 또는 판금·용접, `frame_paint` = 2 · A · B · C 랭크의 도장, `special` = 침수 · 화재 · 전손(등급 9). 골격 플래그 `frame = frame_es 또는 frame_paint` — 원문 "2랭크 판정 값 이하"(판정 값 = 판금·용접 \| 교환 \| 도장) 그대로입니다. 설정 `accident_frame_counts_paint`(기본 true = 원문; false = 도장은 골격 사고가 아니라는 법정 · 거래 해석, Q31). **v1.10:** Q31 결정으로 `frame` = 2랭크 교환 · A · B · C 판금·용접 · 교환, 설정은 없앰(§3 D15).

| 원문 키 | `policy` | 통과 | 실패 | 모름 | 반환 값 |
| --- | --- | --- | --- | --- | --- |
| 무사고 → 판정 값 전무 | `no_judgment` | `n_max = 0`, special 아님 | `n_min ≥ 1` · exch · frame · special 중 하나 | 그 밖 | "판정 값 없음" |
| 도장 n판 이하 | `paint_max {n, op: "le"}` | `n_max ≤ n`, special 아님 | `n_min > n` 또는 special | 그 밖 | "판정 N판"(n_max 가 없으면 "N판 이상") |
| 도장 n판 미만 | `paint_max {n, op: "lt"}` | 위에서 n−1 | 위에서 n−1 | 그 밖 | 같음 — "0판 미만"은 필터가 아님(문구는 승인자에게) |
| 도장 이력 없음 → 0판 | `paint_max {n: 0}` | = 무사고 | = 무사고 | = 무사고 | "0판" |
| 차대·골격 사고 있음 → 2랭크 판정 값 이하 | `frame_accident` | frame = 참 | frame = 거짓 | frame = 모름 | 2 · A · B · C 랭크의 판정 위치와 분류 |
| 차대·골격 사고 없음 → 1랭크 판정 값 이상 | `frame_clean` | frame = 거짓, special 아님 | frame = 참 또는 special | frame = 모름 | "1랭크 판정만: …" 또는 "판정 없음" |
| (사고 무관) | `any` | — | — | — | — |

- "도장 n판"은 원문의 반환 정의 "판정 값 n판" 그대로 판정 판수 N 을 셉니다 — 교환 · 판금 위치도 1판(기본값). 거래 관용구 **"무사고 도장 n판"** 만 `strict: true` 로, 교환 또는 골격 교환·판금이 있으면 실패하고 둘 다 없음이 확인될 때만 통과합니다(2랭크 도장은 n 안에서 허용).
- 원문 목록 밖의 문구는 키를 새로 두지 않고 대응시킵니다(기본값, Q32): "외판 n판" · "외판 교환 n판" → `paint_max(n)` + 승인자 표시, "단순교환 OK" · "법정 무사고" · "골격 · 프레임 · 차대 무사고" → `frame_clean`, "사고 무관" → `any`, 침수 낱말은 `flood_free` 그대로. 저장된 예전 정책 이름은 읽을 때 키로 바뀝니다(`no_accident` → `no_judgment`, `no_paint` → `paint_max 0`, `panels_max` · `exchange_max` → `paint_max n`, `legal_no_accident` → `frame_clean`). **v1.10 에서 바뀜(§3 D15):** "외판 n판" = 외판 n판 도장(정확한 키), "외판 교환 n판"은 키 아님(`exchange_max` → `any`), `no_paint` → `no_judgment`.
- **증거**(상세 기록이 목록 표시 · 배지보다 우선, 다르면 "판정 불일치" 표시): KOLON 상세 · 글로비스 도면 판독은 모든 값을 정확히, K Car 상세는 도장 기호가 없어 `frame_paint` · `n_max` 를 모름으로, 글로비스 의견 문장만 · K Car 목록 교환 부위는 부분 기록, 목록 표시는 그 표시가 말할 수 있는 것만(KOLON 무사고 = 교환 · 골격 판금 없음, 도장은 모름; 단순교환 = 교환 있음; 골격판금 = frame_es 있음). 표 전체는 `docs/AAA_SEARCH_CONTRACT.md` §4.5 입니다. 깨끗한 상세 기록(부위 표시 없음 · 등급 0 · 목록 표시 아님)은 이제 0판으로 읽습니다(그전에는 `paint_recorded = false` 로 모름).

**실제 회차의 결과 (KOLON 1395회, 2026-10-01, 1,361대 — 집계만, CRM 시험 대역으로 다시 셈).** 이 회차의 사고 자료는 모두 목록 표시(무사고 384 · 단순교환 216 · 골격판금 595 · 없음 166)이고 부위 기록 `pos` 는 0대입니다.

| 키 | 지금까지 (v1.8) | v1.9, 도장 = 골격 판정(기본값) | v1.9, 도장 ≠ 골격 판정 (= v1.10 골격 키, §3 D15) |
| --- | --- | --- | --- |
| 무사고 (= 도장 0판 = 도장 이력 없음) | 등급 ≤ 2 로 통과 384 | 통과 0 · 모름 550 · 실패 811 | 같음 |
| 도장 n판 이하 (1 ≤ n < 13) | 통과 0 · 모름 550 · 실패 811 | 글자 그대로 0 / 1,361 / 0, "무사고 도장 n판" 0 / 550 / 811 | 같음 |
| 차대·골격 사고 있음 | 정책 없음 | 통과 595 · 모름 766 · 실패 0 | 595 / 382 / 384 |
| 차대·골격 사고 없음 | `legal_no_accident` 384 / 382 / 595 | 통과 0 · 모름 766 · 실패 595 | 384 / 382 / 595 |

모름은 빼지도 통과시키지도 않고 "미확인: 사고 …"로 승인자에게 갑니다. 글자 그대로의 골격 해석에서는 목록 표시만 있는 차가 "사고 없음"을 통과할 수 없습니다 — KOLON 목록의 무사고는 2랭크 도장에 대해 말하지 않기 때문입니다. AAA 가 깨끗한 상세 기록과 부위 기록을 내보내기 전에는(`docs/AAA_SEARCH_CONTRACT.md` §5 항목 7) 무사고 · 도장 n판을 통과하는 차가 거의 없습니다.

**반환 — "위 열거 정보 외 → 반환 불필요".** X3 결과 한 건에는 차량 제원 9종 `details`, 요청한 키의 값(`options` 요청 코드만 · `accident` 사고 키가 있을 때 · `c_profile` 차급 모드나 범위에 차급이 있을 때), 그룹 정보 `group`, 키별 `checks`(`pass` \| `unknown`, 실패는 돌아오지 않음)만 있습니다. 목록 밖에서 더한 것은 **`lot_key`**(조인 · 매입 · 추적)와 **`price`**(내부 — 제시 가격 규칙이 필요) 둘뿐이고 둘 다 고객에게 가지 않습니다(v1.10: 차량 식별키 **`vis`** 를 더하고 `lot_key` 는 내부 출품 참조로 남음 — Q34 결정, §3 D15). 일치 정보(순위 · `score` · `block_cos` — R5 기준이 `block_cos.T` 를 읽음 · `path` · `ladder`)도 남깁니다. 셋 다 사용자 확인 대상입니다(Q34). 빠진 것: `listing`(경매장 · 출품번호 · 경매일), `facts`(등급 · `legal` · 외판 판수 …), `flags`, `filter_checks`(→ `checks`). 승인자용 경매장 · 회차 · 출품번호는 `lot_key`(`<source>|<round>|<venue>|<lane>|<entry>`)에서, 경매일은 X5 에서 읽습니다(내부). 봉투 `schema_version` 은 `"2"` 입니다.

**고객 출력 (FR-6.16).** 차종·세대 묶음을 가장 높은 순위 차 순으로(동점은 AAA 화면 순서: 국산 › 수입, 제조사, 차종, 세대 시작 연식, 연료, 변속), 노드 안에서 하위군을 최고 순위 · 크기 순으로 놓고 번호는 메시지 전체에 한 번만 매깁니다(고객이 번호로 답함). 차 한 대 = 9종 + 제시 가격, 모르는 칸은 빼고 씁니다(기본값). 하위군 줄은 노드에 하위군이 둘 이상 뽑혔고 이름이 `단일`이 아닐 때만. 예(만든 차량):

```
고객 님, 안녕하세요.

문의하신 조건으로 경매 분석 결과를 검색한 매칭 차량 3대를 차종·세대별로 안내드립니다.

■ 기아 쏘렌토 › 신형쏘렌토(MQ4) · 디젤 A/T
  ▸ 4WD
   1. 기아 쏘렌토 신형쏘렌토(MQ4) 2.2 4WD 시그니처 · 2021년식(최초등록 2021-03) · 52,000 km · 스노우화이트펄 · 디젤 · 2,151cc · 자동 · 7인승 · 가격 ₩3,850만
  ▸ 2WD
   2. 기아 쏘렌토 신형쏘렌토(MQ4) 2.2 2WD 노블레스 · 2020년식 · 61,000 km · 디젤 · 2,151cc · 자동 · 가격 ₩3,413만
■ 기아 쏘렌토 › 더 뉴쏘렌토(MQ4) · 디젤 A/T
   3. 기아 쏘렌토 더 뉴쏘렌토(MQ4) 2.2 그래비티 · 2024년식 · 18,000 km · 오로라블랙펄 · 디젤 · 2,151cc · 자동 · 가격 ₩4,563만

관심 있는 차량 번호를 회신해 주시면 상세 견적을 보내드리겠습니다.
감사합니다.
```

- 영어 문구는 머리말에 차종과 표의 세대 코드("Sorento MQ4 · Diesel A/T"), 하위군 값은 번역(4WD · 7 seats · 2.2L · van · pickup · cargo). 차급 모드는 머리말에 차급 이름("[경차] 기아 모닝 › …"), 아무거나 모드는 고객 문구에 근거를 쓰지 않습니다.
- **고객 문구에 절대 없음:** 경매장 · 출품번호 · 경매일(v1.8 까지는 "K Car lot 123 (2026-10-11)" 처럼 나감), 시작가 · 낙찰가 · 희망가 · 예측가, 점수, 클러스터 이름(자동 제안 이름에 고객군 이름 · 낙찰가 구간이 들어갈 수 있음 — 소유자가 정한 `customer_label` 이 올 때만 보임, Q35), 미확인 사유, VIN, 차량번호. X4 `items` 도 9종 · 그룹 이름 · 제시 가격만 싣습니다(v1.10: 자사 재고의 재고번호 = VIS 만 예외 — §3 D15).
- **승인 화면**(발송 승인 카드)에는 문구 옆에 "내부 확인 — 고객에게 보내지 않음" 표가 붙습니다: 메시지 번호마다 차종·세대 · 하위군 · 클러스터 내부 이름 · `lot_key` 의 경매장 · 회차 · 출품번호 · 경매일 · 9종 · 판정 · 미확인, 검색 방식(모드), spec 모드면 요청 제원. 저장된 검색과 lot 에서 읽습니다(마이그레이션 없음).

**처리 4.1 — AAA 가 할 일과 시험 대역.**

- **AAA (계약, FR-4.10):** A0 하드 필터(범위 · 세대 · 연식 · 적용 가격 · 주행 · `exclude_codes` · 인승 · 옵션 · 색상 · 사고 · 기본 하드 제외 — 실패는 빼고 모름은 `checks` 에 `unknown`) → A1 1차: `cos(q_T, t_centroid)` 하향 빔 W 4 → D 12 → I 20 이상(벡터북 측정: B ≤ 10 은 유의하게 나쁘고 B ≥ 20 은 전체 탐색과 같음), 층마다 차종·세대 줄기 분포(`gen_hist`)로 범위 가지치기, VIN 이 없는 차는 G 사슬, 사다리 I → D → W → 전체, 범위 안 lot T 상위 k 를 늘 합침(빔이 더 나은 차를 가리지 않음 — 모델 문의의 순위는 지금과 같아 보정한 기준 · `crm eval-search` 수치가 그대로) → A2 2차: 남은 I 노드 아래 C 노드를 `s_C = Σ w_f² m_f ÷ Σ w_f²`(모르는 칸 0.5)로, 다음 O → A3 최종: 질의와 lot 에 모두 있는 블록의 가중합, 프로필은 모드별. `class` 는 T 없이 차종·세대로 묶기만, `anything` 무작위는 노드 섞기. 지금 AAA 의 `search` 는 문자열만 받고 X2 필터를 모두 무시하며 한 풀에서 I · D · W 중심 상위 20 을 고르고 T 코사인으로만 순위를 매깁니다 — CRM 은 X3 에서 모든 키를 다시 판정합니다(이중 방어).
- **시험 대역(`TrialSearchClient`, `trial/world-core.ts`):** 같은 순서를 모드마다 — VIN 이 있는 lot 은 V 사슬, 없는 lot 은 G 사슬, 실제 사다리(전에는 늘 `all`), C 노드 2차, 차급 모드의 노드 돌리기, 고정 시드 무작위, spec 모드의 lot 문장 꼴 T 와 N 블록. 결과에 `details` · CRM 재계산 `group` · `checks`, 응답에 `diagnostics.process`(모드 · 사슬 · 1차 노드와 T cos · 2차 C 노드와 s_C · 사다리 · 후보 수). 시험 T 는 해시 값이라 1차 cos 는 참고용이고, KOLON 날짜에는 G 사슬이 1차를 맡습니다. 시험 T 지문(`crm-trial-standin-t/3`)과 보정한 시험 기준은 그대로입니다.

**바뀌는 동작.**

| # | 영역 | v1.8 | v1.9 |
| --- | --- | --- | --- |
| 1 | 무사고 | 사고 등급 ≤ 2 — 도장 · 1랭크 판금은 통과, KOLON 목록 무사고는 통과 | `no_judgment` — 어디에도 판금·용접 · 교환 · 도장 없음, 목록 무사고는 모름 |
| 2 | 완전무사고 · 도장 이력 없음 | `no_paint`(등급 < 2, 외판 도장 0) | `paint_max 0` = 무사고 술어, 반환 "0판" |
| 3 | 도장 n판 | 외판 13 곳의 PAINT 또는 SHEET_WELD, 등급 ≤ 2, 도장을 기록하는 양식에서만 통과. "도장 2판 미만"을 n = 2 로 읽음 | P01–P19 전체의 판정 판수 N(교환도 1판), `strict` 는 "무사고 도장 n판"만, 미만 = n−1 |
| 4 | 법정 무사고 · 골격 무사고 | `legal_no_accident`(법정 사고 표시), 2랭크 판금이 통과할 수 있음 | `frame_clean` — 2 · A · B · C 랭크의 판정이 있으면 실패(기본값으로 도장도) |
| 5 | 골격 사고 있음 | 읽지 않음 | `frame_accident` |
| 6 | "차대 사고 없음" | `no_accident` 로 읽음 | `frame_clean` |
| 7 | 외판 n판 · 외판 교환 n판 | 따로 `panels_max` · `exchange_max` | `paint_max(n)` + 승인자 표시 |
| 8 | 차급만("SUV", "경차") | T 검색 + T 기준 + "class-only request" 표시 | `class` 모드 — C 값만, T 기준 없음, 차종·세대별로 돌려 고름 |
| 9 | 아무거나 | 중립 낱말 → 전체에서 T 검색 | `anything` 모드 — case 1 선호, case 2 고정 시드 층화 무작위 |
| 10 | 세대 코드 | "쏘렌토 MQ4" = 쏘렌토 전부 | MQ4 세대 문자열만, 모호한 이름은 연식으로 또는 합집합 + 표시 |
| 11 | 인승 | `facts.seats` 만 | 제원 인승 → 하위군 인승 → 미확인 |
| 12 | X3 모양 | `listing`(경매장 · 출품번호 · 경매일) · `facts` · `flags` · `filter_checks` | `details`(9종) · `group` · 요청 키 값 · `checks` · `price` |
| 13 | 시험 대역 | 평평한 T(+ 부분 C · O) 정렬, `ladder: "all"` | 4 모드, 1차 V/G 빔 + 사다리, 2차 C, 그룹 정보, 4.1 단계 보고 |
| 14 | 고객 메시지 | 평평한 목록, "K Car lot 123 (2026-10-11)" | 차종·세대 > 하위군 묶음, 9종 + 제시 가격, 경매장 · 출품번호 · 경매일 없음 |
| 15 | X4 items | `Listing` | `VehicleDetails` + 그룹 이름 |
| 16 | 승인 카드 | 문구 + 출품 키 | + 내부 표(차종·세대 · 하위군 · 클러스터 · 경매장 · 회차 · 출품번호 · 경매일 · 판정 · 미확인 · 모드 · 요청 제원) |
| 17 | 고객 프로필 | 선호 벡터만 | + 그룹 선호(노드 · 하위군 · 클러스터 · 차종) |

v1.10 에서 1 · 2 · 3 · 4 · 7 행의 사고 판정이 다시 바뀌었습니다(§3 D15 '바뀌는 동작').

그대로인 것: 제시 가격 규칙(§3 D4), 차종 범위의 정확 일치와 가족 규칙(§3 D13 요청 4), R5 기준 값과 시험 T 지문, 동의 · 승인 흐름, X5(내부 조회, `Listing` 유지), METHOD 2 의 D 노드 차량 군집(Q37), 기존 파서 골든 25건.

**실제 회차의 분류 범위 (CRM 재계산, 집계만).** 1,361대 모두 차종·세대 노드(377개)와 하위군(441개, 하위군이 둘 이상인 노드 52개)을 받습니다. 인승은 117대가 제원에서 오고 하위군에서 더해지는 차는 0대입니다 — 지금 하위군의 인승 값은 같은 `N인승` 표기에서 오므로, 대체 값은 AAA 가 제원 사전으로 인승을 채우거나 하위군이 인코더가 버린 이름 표기를 갖고 있을 때만 정보를 더합니다. 클러스터는 AAA DB 에만 있어 시험에서는 비어 있습니다. **주의:** 이 회차는 AAA 모델 사전을 만든 바로 그 표본이라 노드 범위는 상한이고, 변환기가 이름의 제원 표기를 버려 구동(전체 이름이면 605대 중 392대, 칸만으로 2대)과 적재함(113대 중 102대 대 20대)이 적게 잡힙니다. 색상 · 옵션 · `pos` · VIN 은 0대입니다. K Car 또는 글로비스 회차로 다시 재야 합니다.

**검증.** G1 — `contracts.test.ts`(모드별 X2 · 4.2 키 · schema 2, X3 의 9종 · `checks` 필수, `listing` · `facts` · `flags` 없음, X4) · `groups.test.ts`(노드 키 · 이름, 연료 · 변속 대응, 하위군 차급 · 경차 밴 · SUV 구동 · 인승 · 배기량 · 화물 적재함, `k=` · `단일`, 세대 범위, 모닝 C 값, 노드 돌리기) · `judgments.test.ts`(증거 × 키 표, `frame_counts_paint` 양쪽(v1.10 에서 없앰), 현재 상태 유형, 전체 재도장, `lt` · `strict`, 반환 문구) · `trial-data.test.ts`(V · G 사슬 · 사다리 · 차급 · 무작위 · spec · 세대 범위 · 경매장 · 출품번호 · 경매일 없음). G2 — `parser.test.ts`(판정 키 문구 전부, 세대 읽기, 아무거나 · 국산 · 배기량 · 최초등록, 표에 집계 숫자 없음) · `methods.test.ts`(모드 표, 차급 모드 기준 없음 · 노드당 2대, 아무거나 case 1 · 2, 세대 범위, 인승 대체, 예전 정책 이름) · `eval.test.ts`. G3 — `parity.test.ts`(묶음 · 번호 · 경매장 등 없음) · `privacy.test.ts`(클러스터 이름이 본문 · X4 에 없음) · `admin.test.ts`(내부 표) · `trial-console.test.ts` · `trial-page.test.ts`(4.1 카드 · 묶음 · 이스케이프) · `methods.test.ts`(받는 사람별 묶음 본문). 파서 골든 25건은 그대로이고 바뀐 골든은 `packages/agent/test/golden/README.md` 에 있습니다. 수용 기준 AC-44 ~ AC-47.

### D15. Q31 · Q32 · Q34 결정 — 법정 골격 사고 · 외판 n판 도장 · VIS 차량 식별키 (사용자 결정, v1.10)

**사용자 원문 (2026-10-11, 그대로).**

```text
1. Q31

* 자동차관리법 기준 확인 결과>2랭크 부위 수리이력: 도장(P), 판금(W)은 골격 사고 분류하지 않음.
* 골격사고 분류 정의

2랭크 수리이력: 교환(X)
2랭크 미만(랭크: A.B.C) 수리이력: 판금.용접(W), 교환(X)

2. Q32

* 도장 n판 판정 counting>대상: 외판 부위 한정>도장(P), 판금(W) 
* 표기 방법>외판 n판 도장

[참고: 실무에서, 도막 측정기 이용>도장 n판 검수>검수 진행 결과 값, 외판 부위=도장(P)|판금(W)>도장 n판정]
 

3. Q34 

* 차량 식별키=VIS(V벡터 차원 I블록 키)>외부 식별자 사용 가능>재고관리 번호 전용 가능
* 내부 가격>그대로 둬도 됨
```

**결정별 적용.** 세 결정 모두 원문 그대로 따릅니다. 사용자가 정하지 않은 세부는 기본값으로 두고 Q39~Q42(§12)에 올렸습니다.

| # | 결정 (요지) | CRM 적용 | 계약 (`docs/AAA_SEARCH_CONTRACT.md` 1.1) |
| --- | --- | --- | --- |
| Q31 | 골격 사고 = **2랭크 교환** 또는 **A · B · C 랭크의 판금·용접 · 교환**. 2랭크의 도장 · 판금은 골격 사고가 아님(자동차관리법 기준) | `AccidentJudgment.frame`(`frame_es` 를 이름과 뜻을 바꿔 대신함, `frame_paint` 삭제). 위치마다 본 분류 전부(`judged[].classes`)로 판정 — 교환과 도장이 함께 있는 위치도 놓치지 않음. 설정 `accident_frame_counts_paint` · X2 `frame_counts_paint` 를 없앰(예전 설정 · X2 행에 남은 키는 읽을 때 버림). `frame_accident` · `frame_clean` 이 이 정의를 읽고, "단순교환 OK" · "법정 무사고" · "골격 · 프레임 · 차대 무사고"(`frame_clean`)는 이제 법정 정의와 정확히 같음 | §4.3 · §4.4 · §4.5 · §4.6, §5 항목 8 |
| Q32 | 도장 n판 = **외판 부위**의 도장(P) · 판금(W) 위치 수, 표기 "외판 n판 도장" — 도막 측정기 검수 결과와 같은 셈 | 외판 도장 판수 `outer_min` · `outer_max` 를 새로 둠. `paint_max` 가 이 값을 읽음. 교환만 있는 위치는 세지 않고, 교환과 도장 · 판금이 함께 있으면 1판. "도장 이력 없음" = 외판 0판 도장(교환만 있는 차는 통과 — 무사고 술어가 아님). 판정 판수 N(`n_min` · `n_max`, 19 부위 전체)은 무사고만 읽음. "외판 교환 n판"은 키가 아님(승인자 표시만) | §2.6 · §4.3 · §4.4 · §4.6, §5 항목 8 · 10 |
| Q34 | 차량 식별키 = **VIS**, 외부 식별자 · 재고관리 번호로 씀. 내부 가격은 그대로 | X3 결과 `vis`(VIN 10~17자리, VIN 이 없으면 null), `Vehicle.vis`, X4 `items[].vis`, `crm_lots.vis` · `stock_no`(마이그레이션 `005_vis`), 승인 카드 · 시험 화면의 VIS 열, 자사 재고의 고객 문구 "재고번호 {VIS}". `lot_key` 는 내부 출품 참조로, 내부 `price` 는 그대로 남음 | §3.1 · §3.4, §6 |

**외판·골격 판정 — lot 마다 계산하는 값 (v1.10).** 세는 위치 P01–P19 · 랭크 · 세 분류(교환 · 판금·용접 · 도장)는 §3 D14 그대로입니다. 모두 참 · 거짓 · 모름 3상태입니다.

| 값 | 뜻 | 읽는 키 |
| --- | --- | --- |
| 판정 판수 `N ∈ [n_min, n_max]` | P01–P19 의 모든 위치 중 교환 · 판금·용접 · 도장이 있는 위치 수(그대로) | 무사고 `no_judgment` |
| 외판 도장 판수 `[outer_min, outer_max]` (Q32) | **외판** = P01 후드 · P02 프론트펜더 · P03 도어 · P04 트렁크리드 · P06 쿼터패널 · P07 루프 · P08 사이드실(옆을 나누면 13곳). 이 중 도장 또는 판금·용접이 있는 위치 수. 교환만 있는 위치는 세지 않음. P05 라디에이터서포트는 외판 밖(도막 측정기가 재지 않고 세 사이트 모두 적지 않음 — Q42) | `paint_max` |
| `outer_max` | 완전 기록(부분 아님 · 모르는 기호 없음)이고 도장을 적는 양식(KOLON · 글로비스)이면 = `outer_min`, 아니면 null(K Car 상세는 판금은 적지만 도장은 적지 않음). 전체 재도장이면 `outer_min` · `n_min` ≥ 13 | `paint_max` |
| `exch` | 어디든 교환(그대로) | 무사고 · "무사고 도장 n판" |
| `frame` (Q31) | 2랭크(P06 쿼터패널 · P07 루프 · P08 사이드실)의 교환, 또는 A · B · C 랭크의 판금·용접 · 교환. 위치마다 분류 **집합**을 봄 — 도장은 어디서도, 2랭크 판금은 골격 사고가 아님 | 무사고 · `frame_accident` · `frame_clean` · strict |
| `special` | 침수 · 화재 · 전손(등급 9) (그대로) | 모든 키 |

**키 술어 (v1.10).** `m` = n(미만이면 n−1).

| 원문 키 | `policy` | 통과 | 실패 | 모름 | 반환 값 (승인자) |
| --- | --- | --- | --- | --- | --- |
| 무사고 → 판정 값 전무 | `no_judgment` | `n_max = 0` · special 아님 | `n_min ≥ 1` · exch · frame · special 중 하나 | 그 밖 | "판정 값 없음" / "판정 N판: …" |
| 외판 n판 도장 이하 · 미만 | `paint_max {n, op}` | `outer_max ≤ m` · special 아님 | `outer_min > m` · special | 그 밖 | "외판 N판 도장: 앞도어(좌) 도장, 루프 판금·용접"(상한이 없으면 "외판 N판 도장 이상") |
| 무사고 도장 n판 (거래 관용구) | `paint_max {n, strict}` | 위 통과 + exch = 거짓 · frame = 거짓 | 위 실패 또는 exch = 참 · frame = 참 | 그 밖 | 같음 |
| 골격 무사고 도장 n판 | `paint_max {n, frame_clean}` | 위 통과 + `frame_clean` 통과 | 위 실패 또는 frame = 참 | 그 밖 | 같음 |
| 도장 이력 없음 → 외판 0판 도장 | `paint_max {n: 0}` | `outer_max = 0` · special 아님 | `outer_min ≥ 1` · special | 그 밖 | "외판 0판 도장" |
| 차대·골격 사고 있음 | `frame_accident` | frame = 참 | frame = 거짓 | frame = 모름 | "골격 사고 쿼터패널(좌) 교환" |
| 차대·골격 사고 없음 (법정 무사고) | `frame_clean` | frame = 거짓 · special 아님 | frame = 참 · special | frame = 모름 | "골격 사고 아님 — 앞도어(좌) 교환·도장" / "판정 없음" |

- `m < 0`("0판 미만")은 필터가 아닙니다(그대로) — `frame_clean` 과 함께 말했으면 `frame_clean` 만 남습니다.
- 도장 이력 없음(`paint_max 0`)은 **더 이상 무사고가 아닙니다**: 교환만 있는 차, 골격 위치만 도장한 차는 통과하고 무사고는 실패합니다. `paint_max 0` 과 `frame_clean` 의 결합("골격 무사고 무도장")도 이제 됩니다.
- 구매 선호 이름(`buyer_preferences`): "무사고·무교환"은 무사고와 strict `paint_max` 만 보냅니다(그냥 `paint_max 0` 은 보내지 않음). "법정 무사고(단순수리 포함)"는 `frame_clean` 과 그 결합에 그대로.

**사례 (만든 기록, KOLON 상세 — 시험 `judgments.test.ts`).**

| 기록 | 무사고 | 외판 2판 도장 이하 | 무사고 도장 2판 | 도장 이력 없음 | 골격 사고 있음 | 골격 사고 없음 |
| --- | --- | --- | --- | --- | --- | --- |
| 깨끗한 상세 | 통과 | 통과 | 통과 | 통과 | 실패 | 통과 |
| 앞도어 교환만 | 실패 | 통과 | 실패 | 통과 | 실패 | 통과 |
| 앞도어 교환 + 도장 | 실패 | 통과 | 실패 | 실패 | 실패 | 통과 |
| 쿼터패널 도장 (글로비스) | 실패 | 통과 | 통과 | 실패 | 실패 | 통과 |
| 쿼터패널 판금 | 실패 | 통과 | 통과 | 실패 | 실패 | 통과 |
| 쿼터패널 교환 | 실패 | 통과 | 실패 | 통과 | 통과 | 실패 |
| 사이드멤버 판금 (글로비스) | 실패 | 통과 | 실패 | 통과 | 통과 | 실패 |
| A필러 도장 + 라디에이터서포트 판금 (글로비스) | 실패 | 통과 | 통과 | 통과 | 실패 | 통과 |
| K Car 상세, X · W 없음 | 모름 | 모름 | 모름 | 모름 | 실패 | 통과 |
| K Car 상세, W 3곳 | 실패 | 실패 | 실패 | 실패 | 실패 | 통과 |

**목록 표시 · 배지 (거친 증거).** 모든 목록 표시는 `outer_min` 0 · `outer_max` 모름 · `n_max` 모름입니다 — 외판 도장 키는 목록 표시만으로 통과하지도 실패하지도 않습니다.

| AAA 거친 등급 · 표시 | `n_min` | exch | frame | 근거 |
| --- | --- | --- | --- | --- |
| 0 — KOLON 무사고 | 0 | 거짓 | **거짓** | 교환도 골격 판금도 없음 → 2랭크 교환 · A · B · C 판금 · 교환이 없음(Q31 정의로 골격 사고 아님) |
| 0 — K Car NONE_LISTED | 0 | 거짓 | 모름 | 목록에 판금이 보이지 않음 |
| 0 — 글로비스 배지 무사고 | 0 | 모름 | 모름 | 배지는 주요골격 교환만 봄 |
| 2 — 외판 교환 또는 판금 (K Car EXCHANGE_OR_PANEL) | 1 | 모름 | 모름 | 판금만일 수 있음 |
| 2 — KOLON 단순교환 (2026-10-01 회차 대시보드) | 1 | 참 | 모름 | KOLON 표시는 무사고 · 단순교환 · 골격판금 셋뿐이라 KOLON 의 등급 2 는 단순교환 — 교환이 표시에 있음. 코드북 `coarse_accident.REPLACE` 는 등급 3 이므로 AAA 가 대응을 맞춤(계약 §5 항목 10) |
| 3~4 — 단순교환 (글로비스 배지 단순교환) | 1 | 참 | 모름 | — |
| 5~8 — 골격 (KOLON 골격판금, 글로비스 배지 사고) | 1 | 모름 | **참** | 사이트의 골격 표시 = 골격 사고로 가정 — AAA 가 KOLON 상세 기록으로 확인(Q39) |
| 9 — 침수 · 화재 · 전손 | — | — | — | special = 참 |

AAA 등급 사다리(코드북 `accident_grade`)는 5 = 2랭크 교환, 6~8 = A · B · C 랭크의 판금 · 교환 · 현재 손상, 2랭크 판금 = 4 라서 등급 ≥ 5 가 Q31 정의와 같습니다(AAA `legal_accident` 도 같은 정의 — 과거 이력 유형만, `AAA:vectorbook/vectorbook_v6_ref.py:400-401`). 목록 골격 표시(`STRUCTURAL`)를 등급 5 로 읽는 것은 코드북 대응이고, KOLON 이 실제로 무엇을 골격판금으로 적는지는 상세 기록으로 확인합니다(Q39). 글로비스 배지 "사고"(주요골격 교환)는 완전한 상세 기록의 frame 이 거짓이면 "판정 불일치"입니다(예: 쿼터패널 판금만 — 2랭크 판금은 골격 사고가 아님).

**문의 파서 (v1.10).** 바뀐 골든과 새 골든(34 · 35)은 `packages/agent/test/golden/README.md` 에 있습니다.

| 문구 | v1.9 | v1.10 |
| --- | --- | --- |
| "외판 n판" · "외판 n판 도장" · "도장 외판 n판" · "도장 n판 이하 / 이내 / 미만" · "n판 도장" · "max 2 outer panels painted" · 러시아어 같은 뜻 | `paint_max(n)` = 판정 판수, "외판 n판"은 뜻이 모호하다고 승인자 표시 | `paint_max(n)` = 외판 n판 도장 — 정확한 키, 표시 없음 |
| 무사고 도장 n판 | `strict` | 그대로(외판 n판 도장 + 교환 · 골격 사고 없음) |
| 도장 이력 없음 · 무도장 | `paint_max 0` = 무사고 | `paint_max 0` = 외판 0판 도장 |
| 완전무사고 | `paint_max 0` | `no_judgment` — 교환도 도장도 없음이라는 뜻을 지킴(그전 술어와 같음) |
| "외판 교환 n판" · "교환 외판 n판" · "n panels replaced" · "max n replaced panels" · "교환 2판까지 OK" | `paint_max(n)` (허용 낱말이 있으면 무사고를 이김) | **키 아님** — 문구를 지우고 추천마다 승인자에게 "not checked: 외판 교환 n판"(확인 불가 요구 `uncheckedTerms` 경로). 저장된 예전 정책 `exchange_max` 는 `any` 로 읽음 |
| 판수 뒤의 교환 판수 ("도장 2판 교환 1판", "판금 2판 교환 1판 이하") | — | 각자 제 숫자: `paint_max 2` + "not checked: 외판 교환 1판"(도장 · 도색 · 판금 바로 뒤의 "n판 교환"은 교환 판수가 아님) |
| 단순교환 OK · 법정 무사고 · 골격 · 프레임 · 차대 무사고 | `frame_clean`(기본값으로 2랭크 도장도 실패) | `frame_clean` = 법정 정의 그대로 |
| 단순교환 OK + 외판 n판 도장 ("외판 1판 도장 이하 단순교환 가능", "단순교환 OK, 무사고 도장 1판") | 허용 문구가 이겨 `frame_clean` 만 | `paint_max(n)` + `frame_clean` — 두 조건이 서로 맞으므로 판수를 버리지 않음. 교환을 허용했으므로 `strict` 는 붙지 않음("사고 무관"은 여전히 판수를 이김) |
| 골격 · 프레임 · 차대 + 판금 · 수리 · 용접 · 교환 없는 / 있는 ("골격 판금 없는 차", "프레임 용접 없는", "frame damage free", "no structural repairs") | 없는 쪽은 읽지 않음(있는 쪽만 `frame_accident`) | 없는 쪽 = `frame_clean`(판수와 함께면 두 키), 있는 쪽 = `frame_accident` |
| "도장 · 판금 없는" · "판금 도장 없는" | — | `paint_max 0`(외판 도장 판수는 도장 · 판금을 셈) |
| 차 전체의 "교환 없는" · "판금 없는" · "no replaced panels" | 버림 | 키 없음(교환 전부 · 판금 전부만 막는 키가 없음) — 승인자에게 "not checked: 교환 없음 / 판금 없음". "무교환"은 그대로 무사고 문구 |
| 판수와 함께 말한 골격 무사고 | n ≥ 1 일 때만 두 키 | n = 0 도("골격 무사고 무도장") 두 키 |
| 판수 뒤의 이하 · 까지 · 미만 | 연식 한정어로 읽힐 수 있음("그랜저 2019년식, 도장 2판 이하" → `year_max` 2019 만) | 판수를 먼저 지운 뒤 연식을 읽음 |

**VIS — 차량 식별키 (Q34).**

- **정의.** VIS 는 VIN 10~17자리 8글자입니다: 대문자 `A-H J-N P R-Z 0-9`(I · O · Q 없음). 사용자 원문의 "V벡터 차원 I블록 키"는 V 벡터 I 노드가 이 VIS 의 앞 두 자리(10 · 11)로 키잉된다는 뜻이고(부록 A "노드 W·D·I·C·O"), 식별키는 8자리 전체입니다. 차량번호가 아니며 VIN 이 없는 차는 null 입니다. 공유 검사기 `VIS_RE` · `Vis` · `normalizeVis`(`@crm/contracts` — 공백 · 하이픈을 지우고 대문자로, 전체 VIN 이면 10~17자리)를 씁니다.
- **X3.** `SearchResult.vis`(null 가능, 없으면 null — 예전 보낸 쪽도 통과). 형식이 틀린 값(소문자 · 차량번호 · 전체 VIN)은 응답 전체를 거부합니다 — 차량번호가 몰래 저장되지 않게 하려는 것이라 AAA 는 대문자 8자 또는 null 을 보내야 합니다. X5 `LotLookupItem` 에는 `vis` 가 없어 X5 로만 만든 lot(벡터북 · 시험 "비슷한 출품")은 VIS 가 없습니다.
- **그대로인 것.** `lot_key` 는 내부 출품 참조(가격 · X5 경매일 · VIN 없는 lot 의 조인)로, 내부 `price` 는 제시 가격 규칙용으로 남습니다("내부 가격 > 그대로 둬도 됨").
- **저장.** 마이그레이션 `005_vis`(적용된 마이그레이션은 고치지 않음): `crm_lots.vis`(형식 검사 · 색인, 저장된 `data->>'vis'` 중 형식이 맞는 값만 옮기고 나머지는 null), 생성 열 `stock_no` = 낙찰(`won`) · 매입(`purchased`)일 때의 `vis` — 재고번호가 lot 상태를 따라갑니다. 재출품한 차는 행이 여럿이라 VIS 는 유일하지 않습니다. 조회 `lotsByVis(vis, { stock })`.
- **화면.** 승인 카드 내부 표에 "VIS (차량 식별키)" 열 — 추천의 VIS, 없으면 저장된 lot 의 VIS, 없으면 "—"(형식이 틀린 저장 값은 보이지 않음). 시험 콘솔(추천 · 결과 표 · 차량 상세)과 시험 웹 페이지에도 VIS 열이 있고, 시험 자료(`lot_norm`)에 VIS 가 없고 노드 key 에서 만들지도 않으므로 늘 "—"입니다(실제 KOLON 회차는 VIN 0대).
- **고객 문구 (기본값 — Q40).** G9 자사 재고(제시 가격 규칙의 자사 낙찰 `won` · 자사 매입 `purchased`)이고 VIS 를 알 때만 그 차 줄에 "재고번호 {VIS}"(영어 "stock no. {VIS}")를 쓰고, X4 `items[].vis` 도 그때만 채웁니다. 경매 전 · 유찰 출품은 보이지 않습니다 — 경매장에 접근할 수 있는 고객이 VIS 로 출품을 찾아 G9 를 거치지 않을 수 있기 때문입니다.
- **개인정보.** VIS 는 어떤 벡터 · X2 요청 · Claude 요청 본문 · 로그 줄 · 문서 청크에도 들어가지 않습니다(전체 주기 시험: 모든 lot 에 VIS 를 주고 X2 · 임베더 입력 · 콘솔 로그 · 에이전트 상태 · 벡터북 · 그래프에 없음을 확인). FR-2.1 · AC-6 · AC-17(VIN 12~17 자리를 X2 · Claude 본문 · 문서 청크에서 지움)은 그대로입니다. 고객이 되보낸 재고번호는 나가는 사본에서 지웁니다(`redactPii` — "재고번호" · "stock no. / # / id" · "VIS" 라벨, 라벨 없는 한국 VIS 꼴도). `normalizeVis` 가 VIS 로 받는 꼴을 모두 지웁니다: 대소문자 무관, 앞 두 글자 뒤의 공백 · 하이픈("재고번호 TU-123456", "stock no TU 123456", "tu123456", "PA-123456"). 원문 · 규칙 파서 입력은 바꾸지 않습니다.

**실제 회차 다시 셈 (KOLON 1395회, 2026-10-01, 1,361대 — 집계만, CRM 시험 대역).** **주의:** 이 회차의 사고 자료는 모두 목록 표시이고 부위 기록 `pos` 는 **0대**입니다. 그래서 외판 도장 키는 모두 모름이고, 아래 수치는 목록 표시의 해석만 보여 줍니다. 순서는 통과 / 모름 / 실패입니다.

| 목록 표시 | 대수 | v1.10 판정 |
| --- | --- | --- |
| KOLON 무사고 (거친 등급 0) | 384 | exch 거짓 · frame 거짓 |
| KOLON 단순교환 (거친 등급 **2**) | 216 | exch 참 · frame 모름 · `n_min` 1 |
| KOLON 골격판금 (거친 등급 5) | 595 | exch 모름 · frame 참 |
| 없음 | 166 | 모두 모름 |

| 키 | v1.9 (기본값: 도장 = 골격 판정) | v1.10 | 바뀐 까닭 |
| --- | --- | --- | --- |
| 무사고 | 0 / 550 / 811 | 0 / 550 / 811 | 그대로 |
| 외판 n판 도장 이하 · 미만 (1 ≤ n) | 0 / 1,361 / 0 | 0 / 1,361 / 0 | 부위 기록 0대 |
| 도장 이력 없음 (외판 0판 도장) | 0 / 550 / 811 (= 무사고) | 0 / 1,361 / 0 | 무사고 술어가 아님 — 목록 표시는 외판 도장을 말하지 않음 |
| 무사고 도장 2판 (strict) | 0 / 550 / 811 | 0 / 550 / 811 | 그대로 — 단순교환 216대는 교환으로 실패, KOLON 무사고 384대는 외판 도장을 몰라 모름 |
| 차대·골격 사고 있음 | 595 / 766 / 0 | 595 / 382 / 384 | KOLON 무사고 384대 = 법정 골격 사고 없음 |
| 차대·골격 사고 없음 | 0 / 766 / 595 | 384 / 382 / 595 | 같음 |

- 골격 키의 v1.10 값은 v1.9 표의 "도장 ≠ 골격 판정" 열과 같습니다.
- 검색 가능한 기록(연식 · 제조사 · 차종이 있는 1,355대 — 6대는 그 칸이 없음)으로는 무사고 0 / 548 / 807, 외판 도장 키 0 / 1,355 / 0, 무사고 도장 2판 0 / 548 / 807, 골격 사고 있음 591 / 382 / 382, 없음 382 / 382 / 591 입니다.
- 이 회차의 KOLON 단순교환 표시는 거친 등급 2(코드북은 3)로 옵니다. KOLON 의 등급 2 는 단순교환뿐이므로 교환 참으로 읽습니다(시험: `judgments.test.ts`).

**사용자 확인이 남은 것 (기본값으로 동작, §12).**

| # | 내용 | 기본값 |
| --- | --- | --- |
| Q39 | KOLON 목록 "골격판금"(· 글로비스 배지 "사고") = 골격 사고(frame 참)인가 — 법정 정의에서는 2랭크 판금만 있는 차도 사이트가 골격판금으로 적을 수 있음 | 골격 사고로 가정. AAA 가 KOLON 상세 기록(`외판골격`)과 목록 표시를 교차 집계해 확인 |
| Q40 | VIS(재고번호)를 고객 문구에 보이는 범위 | G9 자사 재고(낙찰 · 매입)만. 경매 전 · 유찰 출품은 보이지 않음 |
| Q41 | "외판 교환 n판"을 어떻게 다룰까 — 외판 도장 판수는 교환을 세지 않음 | 키 아님, 승인자 표시만("not checked: 외판 교환 n판"). "무사고, 교환 2판까지 OK"는 무사고 + 그 표시가 되어 서로 어긋남 — 이런 허용 문구를 `frame_clean`(단순교환 OK 처럼)으로 읽는 안도 있음 |
| Q42 | P05 라디에이터서포트를 외판 도장 판수에서 뺌 | 뺌(도막 측정기가 재지 않고 세 사이트 모두 적지 않음). 판정 판수 N(무사고)에는 그대로 들어감 |

**구현에서 정한 것 (참고).**

- 예전 `AccidentJudgment` 모양(`frame_es` · `frame_paint`)은 저장되는 곳이 없어 변환하지 않습니다 — 추천은 판정 문구만 저장하고 X3 응답은 저장하지 않습니다. 예전 모양의 객체는 거부합니다.
- 예전 정책 이름으로 저장된 행은 이름으로 가려내 새 뜻으로 읽습니다: `no_paint`(v1.8 의 완전무사고 · 무도장 = 등급 < 2, 교환도 없음) → `no_judgment` — `paint_max 0`(외판 0판 도장)은 교환만 있는 차를 통과시키므로 그보다 느슨해지지 않게 함 —, `exchange_max` → `any`(판수 버림). round 3 파서로 저장한 문의 중 "완전무사고" → `paint_max 0`, "외판 교환 n판" → `paint_max n` 으로 저장된 행은 이름이 새 키라 가려낼 수 없어, 문의 원문을 다시 읽어야 고쳐집니다.
- 시험 대역(`trialJudgment`)의 상세 등급만 있고 부위 기록이 없는 차: 등급은 가장 나쁜 위치이므로 등급 ≤ 2 면 교환 없음, ≤ 4 면 골격 사고 없음(2랭크 판금 = 등급 4), 읽지 못한 기호가 있으면 등급은 하한일 뿐입니다.
- FR-2.1 은 VIN 1~11 자리를 남기므로, 고객이 붙여 넣은 VIN 의 10 · 11 자리(VIS 앞 두 글자)는 남습니다. 개인정보 제거 골든(Python 대응)을 바꾸지 않으려고 그대로 두었습니다.
- 재고번호 지우기의 라벨 없는 규칙(2자 — 글자 하나 이상 — 뒤 숫자 6자, 대소문자 무관, 사이에 하이픈 가능)은 같은 꼴의 다른 코드도 지울 수 있습니다. 나가는 사본에만 적용합니다. 라벨 없이 공백으로 나뉜 꼴("PA 123456")은 대문자이고 첫 글자가 연식 코드(I · O · Q · U · Z · 0 아님)일 때만, 짧은 낱말("KM 150000", "AT 120000")이 아닐 때만 지웁니다 — 주행거리를 지우지 않으려는 것. 숫자만인 VIS(2001~2009년식 꼴 "51234567")는 라벨 뒤에서만 지웁니다 — 라벨이 없으면 금액("15000000")과 구별할 수 없습니다.

**바뀌는 동작.**

| # | 영역 | v1.9 | v1.10 |
| --- | --- | --- | --- |
| 1 | 골격 사고 | 2 · A · B · C 랭크의 판정(기본값으로 도장 포함, 설정으로 제외) | 법정 정의 — 2랭크 교환, A · B · C 판금·용접 · 교환(설정 없음) |
| 2 | 판정 값 | `frame_es` · `frame_paint`, 위치마다 가장 센 분류 | `frame` · `outer_min` · `outer_max`, 위치마다 분류 집합(`classes`) |
| 3 | 도장 n판 | 판정 판수 N(교환 · 골격 위치 포함, 19 부위) | 외판 n판 도장 — 외판 13곳의 도장 · 판금·용접(교환만은 아님) |
| 4 | 도장 이력 없음 | = 무사고 | 외판 0판 도장 — 교환만 있는 차 통과 |
| 5 | 완전무사고 | `paint_max 0` | `no_judgment` (저장된 예전 `no_paint` 도) |
| 6 | 외판 n판 · 외판 교환 n판 | 둘 다 `paint_max(n)` + "모호" 표시 | 외판 n판 = 정확한 `paint_max(n)`, 외판 교환 n판(교환 외판 n판 어순 포함) = 키 아님 · 승인자 표시 |
| 6a | 단순교환 OK + 판수 | `frame_clean` 만(허용 문구가 이김) | `paint_max(n)` + `frame_clean` |
| 6b | 골격 판금 · 수리 · 용접 없는 | 읽지 않음 | `frame_clean` |
| 7 | KOLON 목록 무사고 | 골격 키 모름(2랭크 도장을 모름) | 골격 사고 없음(참 판정) |
| 8 | 거친 등급 2 | 교환 참 | 교환 모름 |
| 9 | 반환 값 | "판정 N판" · "0판" · "골격 판정 …" · "1랭크 판정만" | "외판 N판 도장: …" · "외판 0판 도장" · "골격 사고 …" · "골격 사고 아님 — …" |
| 10 | 차량 식별 | `lot_key` 만(내부) | VIS(X3 `vis`, `crm_lots.vis` · `stock_no`), `lot_key` 는 내부 출품 참조 |
| 11 | 고객 문구 | VIN · 차량번호 없음 | + 자사 재고만 "재고번호 {VIS}" |
| 12 | 승인 카드 · 시험 화면 | 출품 키 · 내부 표 | + VIS 열(없으면 "—") |

그대로인 것: 세는 위치 · 랭크 · 세 분류, 무사고 술어, 판정 판수 N, 현재 상태 유형(Q38), 양식이 적지 않는 위치(A1), 제시 가격 규칙(§3 D4), 내부 `price`, `lot_key` 조인, FR-2.1 개인정보 제거, 탐색 모드 · 처리 4.1 · 그룹 정보.

**검증.** `judgments.test.ts`(증거 × 키 표 25행, 법정 골격 사고 — 2랭크 도장 · 판금은 아님 · 2랭크 교환은 참, 교환 + 도장 위치, P05 제외, 전체 재도장 13판, 예전 설정 · X2 키를 버리고 읽음, 반환 문구) · `methods.test.ts`(구매 선호 이름, 확인 불가 요구 "외판 교환 n판" · "교환 없음" · "판금 없음", 예전 `no_paint` 는 교환 차를 실패) · `parser.test.ts`(외판 n판 도장 문구 · 영어 · 러시아어, 완전무사고, 외판 교환 n판 · 교환 외판 n판 · 판수 뒤 교환 판수, 단순교환 OK + 판수, 골격 판금 · 수리 · 용접 없는, 예전 `no_paint`, 판수 뒤 연식, Claude 본문 · 질의 문장 T 에 VIS 없음 — 소문자 · 공백 · 하이픈 꼴도) · `contracts.test.ts`(`frame` · `outer_*` · `classes`, 예전 키 버림, `vis` 형식 · 기본값 null, `normalizeVis`) · `storage.test.ts`(`005_vis`, `stock_no`, `lotsByVis`) · `lot-price.test.ts`(자사 재고 · 재고번호) · `privacy.test.ts`(재고번호 지우기 — 대소문자 · 공백 · 하이픈, 주행거리 · 금액은 남김) · `agent.test.ts`(전체 주기에서 VIS 가 X2 · 임베더 · 로그 · 상태 · 벡터북 · 그래프에 없음, 자사 재고 줄에만 있음) · `admin.test.ts` · `trial-console.test.ts` · `trial-page.test.ts`(VIS 열, "—") · `trial-data.test.ts`. 시험 613건 통과(이번 단계 전 589). 수용 기준 AC-48 · AC-49.

### D16. 클라우드 설치 — GCP VM 인스턴스(CRM VM · MQ VM) · Apps Script CRM 화면 (사용자 요청, v1.11)

**사용자 원문 (2026-10-11, 그대로).**

```text
1. GCP 상에 VM 인스턴스 생성
2. APP script URL 생성 요청
```

**확인 질문에 대한 사용자 답.**

| 질문 | 답 |
| --- | --- |
| VM 을 어디까지 만들까 | "CRM VM + MQ VM 둘 다" |
| Apps Script URL 은 무엇을 여는 주소인가 | "CRM 화면" — 휴대폰 · PC 에서 메시지 로그를 열고 발송을 승인. AUTO AUCTION ANALYSIS 화면처럼 버킷의 파일을 읽고, 승인은 요청 파일로 VM 에 보냄. 관리 화면은 VM 안 루프백 전용 그대로 |

**전달 방식.** 이 세션에는 GCP 자격 증명이 없고 Apps Script 를 배포할 수도 없습니다. 그래서 VM 과 URL 을 직접 만들지 않고, 사용자가 실행하는 **설치 키트** `g9-crm-kit-v0.4.0.tgz` 와 붙여넣을 Apps Script 파일 3개를 만들었습니다. VM 은 사용자가 Cloud Shell 에서 `tar xzf g9-crm-kit-v0.4.0.tgz && bash g9-crm-kit/cloud/bootstrap.sh` 를 실행할 때 생기고, 웹 앱 URL(`…/exec`)은 script.google.com 에서 배포할 때 생깁니다. 절차: `cloud/README.md` 3장 · 4장.

**결정한 설계 (기본값).**

| 영역 | 결정 | 기본값 · 바꾸는 법 |
| --- | --- | --- |
| 프로젝트 · 위치 | `gcloud config` 의 프로젝트(g9auto 예상 — 출력하고 계속, 비어 있으면 설정법을 보이고 끝냄). 서울 asia-northeast3 · asia-northeast3-a. 질문 없이 진행(`CLOUDSDK_CORE_DISABLE_PROMPTS=1`) | `PROJECT=` |
| API | compute · storage · iam · logging · monitoring · iap(IAP SSH 용으로 더함). 실패하면 결제 계정 연결 안내 | — |
| 서비스 계정 | 기본 Compute 계정 대신 전용 2개. `g9-crm-vm` = 로그 쓰기 · 지표 쓰기(프로젝트) + CRM 버킷만 `roles/storage.objectAdmin`, `g9-mq-vm` = 로그 쓰기 · 지표 쓰기만. 새 계정이 퍼질 때까지 다시 시도 | — |
| 버킷 | `gs://g9-crm-data-<프로젝트>`(63자까지) · 서울 · 균일 버킷 수준 접근 · 공개 접근 방지 · 소프트 삭제 끔(`--soft-delete-duration=0`) · `requests/` 30일 뒤 삭제. AUTO AUCTION ANALYSIS 버킷과 분리 — 그 버킷은 이미 `crm/` 접두어를 자기 마킹 엔진에 쓰고, 고객 데이터는 경매 데이터와 섞지 않으며, 수집기 VM 은 CRM 고객 데이터를 읽지 못함 | `BUCKET=` |
| 버킷 권한 | 실행할 때마다 정책을 이 목록으로 바꿈: `g9-crm-vm` = `roles/storage.objectAdmin`, 승인자 계정 = `roles/storage.objectUser`, `projectOwner` = `legacyBucketOwner` · `legacyObjectOwner`(관리). 기본 정책의 `projectEditor` · `projectViewer` 편의 권한은 뺌 — 수집기 VM 은 기본 Compute 서비스 계정(프로젝트 편집자)으로 돌므로 그대로 두면 상태 파일을 읽고 요청 파일을 쓸 수 있음. 프로젝트 수준 `roles/storage.*` 가 있으면 경고만 | `APPROVERS=` |
| 네트워크 | default VPC. Cloud Router `g9-router` + Cloud NAT `g9-nat`(서울 default 서브넷만 — 외부 IP 없는 VM 의 나가는 연결). 방화벽은 없을 때만 만들고 있는 규칙은 바꾸거나 지우지 않음: `g9-allow-iap-ssh`(우선순위 800, tcp:22 ← 35.235.240.0/20 → 태그 `g9-crm` · `g9-mq`), `g9-allow-amqps`(800, tcp:5671 ← 서울 default 서브넷 범위 → 태그 `g9-mq`), `g9-deny-ingress`(900, 차단, 전부 ← 0.0.0.0/0 → 태그 `g9-crm` · `g9-mq`) — default VPC 의 `default-allow-ssh`(0.0.0.0/0) · `default-allow-internal`(10.128.0.0/9 모든 포트) · icmp · rdp(65534)보다 앞섬. 이미 있는 `g9-allow-*` 의 우선순위가 900 이상이면 차단 규칙을 만들지 않고 고칠 명령을 보임 | — |
| CRM VM | `g9-crm` · e2-medium(나중의 임베더 사이드카 여유) · Debian 12 · pd-balanced 20GB · 태그 `g9-crm` · **외부 IP 없음**(NAT 로 나감, SSH 는 IAP 터널 — 모든 `gcloud compute ssh/scp` 에 `--tunnel-through-iap`) · 보안 부팅 · vTPM · 무결성 모니터링 · 범위 cloud-platform + 전용 서비스 계정(권한은 IAM 이 정함) · 메타데이터 `g9-crm-bucket` · `g9-crm-approvers` · `g9-crm-webhook-host` | `CRM_MACHINE=` |
| MQ VM | `g9-mq` · e2-small · 10GB · 태그 `g9-mq` · 외부 IP 없음 · 그 밖은 CRM VM 과 같음. VM 에는 브로커만(Q8) | `MQ_MACHINE=` |
| MQ | RabbitMQ(Debian 패키지). 평문 리스너 없음, TLS 5671 만(TLS 1.2 · 1.3). 자체 CA(`/srv/g9-mq/tls`, CA 키 root 전용) · 서버 인증서 이름 `g9-mq` · `g9-mq.<영역>.c.<프로젝트>.internal` · 내부 IP(없거나 30일 안에 만료되거나 이름이 바뀌면 다시 발급). 서버는 `verify_peer` + `fail_if_no_peer_cert = false`(비밀번호 인증), 클라이언트는 CA 로 서버를 확인. 관리 플러그인은 127.0.0.1:15672 에만. `guest` 삭제. 계정 `crm` · `aaa` — 무작위 비밀번호(32바이트 base64url)는 root 0600 파일, 표준 입력으로만 설정. 권한은 아래 표. 공용 토폴로지 1회 선언(`/vector`: `aaa.search` direct · `vector.control` topic · `dlx.vector` direct, 큐 `crm.search.reply`(죽은 편지 → `dlx.vector`) · `crm.search.reply.dlq` · `aaa.search.dlq`). 출시본별 큐 `aaa.search.<release_id>.*` 는 AUTO AUCTION ANALYSIS worker 가 선언 | — |
| CRM 설치 | PostgreSQL 16(PGDG 저장소, 서명 키 지문 확인, `signed-by` 키링) + pgvector, localhost 만, DB `crm` · 계정 `crm`(superuser 아님, 무작위 비밀번호 — `CRM_DATABASE_URL` 은 `/srv/g9-crm/.creds/db.env` 에만, 출력하지 않음). Node.js 22(`cloud/NODE_VERSION` = 22.23.3, nodejs.org 타르볼을 `SHASUMS256.txt` 와 키트의 `NODE_SHA256` 으로 확인, `/opt/node`). 로그인 없는 계정 `g9crm`. 코드 `/srv/g9-crm/app`(키트의 빌드 결과 + lock, `npm ci --omit=dev`, root 소유). `crm migrate` | — |
| 설정 · 비밀 | `/etc/g9-crm/crm.env`(비밀 아님, 0644): `CRM_BUCKET` · `CRM_CLOUD_APPROVERS` · `WA_SEND_ENABLED=false` · `TZ=Asia/Seoul` · `NODE_ENV=production`. 비밀은 `/srv/g9-crm/.creds/{db,anthropic,wa,mq}.env`(root 0600) — systemd `EnvironmentFile=-` 로 읽음 | — |
| 서비스 | `g9-crm-admin`(`crm admin --host 127.0.0.1 --port 8765`) · `g9-crm-sync`(`crm cloud-sync --interval 30`) · `g9-crm-wa-webhook`(127.0.0.1:8790) · `g9-crm-wa-worker` — 뒤의 둘은 설치만 하고 `g9crm cred set wa` 때 켬. 모두 `User=g9crm` · `NoNewPrivileges` · `ProtectSystem=strict` · `ProtectHome` · `PrivateTmp` · `Restart=on-failure` | — |
| 운영 명령 | `sudo g9crm status \| log [단위] \| restart \| cred status \| cred set anthropic \| cred set wa \| cred import-mq \| sync \| migrate \| version`, `sudo g9mq status \| cred export <계정> \| cred rotate <계정> \| log` | — |
| 승인자 | Cloud Shell 계정(`gcloud config get-value account`) → `CRM_CLOUD_APPROVERS` | `APPROVERS=` |
| 버킷 다리 | `crm cloud-sync [--bucket B] [--interval SEC] [--once]` — 30초마다 요청 처리 → 상태 파일 3개(FR-6.18) | `CRM_BUCKET` · `--interval`(5~3600) |
| CRM 화면 | Apps Script 웹 앱(`cloud/apps_script/` — `Code.gs` `GS_VERSION = 'crm-0.4.0'` · `Index.html` · `appsscript.json`), 실행 사용자 나 · 액세스 나만(FR-6.19) | `Code.gs` `BUCKET` |
| 웹훅 (선택) | 꺼짐. `WEBHOOK_HOST=<도메인>` 일 때만 고정 외부 IP `g9-crm-ip` + 방화벽 `g9-allow-https`(800, tcp:443, 태그 `g9-crm-web`) + caddy(Debian 패키지)가 `/webhooks/whatsapp` 만 127.0.0.1:8790 으로(본문 3.5 MiB, 자동 HTTPS). 외부 IP 로는 443 만 닿음(22 등은 `g9-deny-ingress`), 차단 규칙이 없으면 외부 IP 를 붙이기 전에 멈춤. 끝에 DNS A 레코드와 Meta 콜백 URL 출력. 없으면 외부 IP 자체가 없음 | `WEBHOOK_HOST=` |
| 설치 순서 | 키트를 IAP `scp` → VM 안 일시 systemd 단위(`g9-mq-setup` · `g9-crm-setup`, Cloud Shell 이 끊겨도 계속)로 실행하며 저널을 따라 봄 → 표시 파일 `/srv/g9-mq/.setup_ok` · `/srv/g9-crm/.setup_ok`(없으면 저널 명령을 보이고 끝냄). MQ 먼저 → CRM → MQ 접속 정보(`sudo g9mq cred export crm` 의 표준 출력 → `sudo g9crm cred import-mq` 의 표준 입력, Cloud Shell 화면 · 파일에 남지 않음) → 두 VM 버전 확인 → `v0.4.0 crm-ok mq-ok`, 버킷 이름, 관리 화면 터널 명령, 빠진 자격 증명 | 다시 실행하면 있는 것은 두고 코드만 다시 설치 |
| 키트 | `cloud/make_kit.sh` → `g9-crm-kit-v<VERSION>.tgz`(맨 위 `g9-crm-kit/`): 루트 `package.json` · lock, `packages/{contracts,encoding,agent}/{package.json,dist}`, `cloud/`. `node_modules` · 시험 · PRD · 문서 · `.git` · `*.env` · `.creds` · 키 제외, 비밀처럼 보이는 내용이면 중단. `cloud/VERSION` = 패키지 버전 = `KIT_VERSION` 0.4.0 | — |

MQ 권한(configure / write / read).

| vhost | 계정 | configure | write | read |
| --- | --- | --- | --- | --- |
| `/vector` | `crm` | `^crm\..*` | `^(aaa\.search\|crm\..*)$` | `^(crm\..*\|vector\.control)$` |
| `/vector` | `aaa` | `^(aaa\..*\|dlx\.vector\|vector\.control)$` | `^(aaa\..*\|dlx\.vector\|vector\.control\|amq\.default)$` | `^(aaa\..*\|dlx\.vector)$` |
| `/crm` | `crm` | `.*` | `.*` | `.*` |
| `/crm` | `aaa` | 접근 없음 | | |

**버킷 계약 (형식 1 — VM 과 Apps Script 가 함께 씀).**

| 파일 | 쓰는 쪽 | 내용 |
| --- | --- | --- |
| `state/summary.json` | VM | `{schema_version, generated_at, kit_version, counts:{pending_approvals, messages_today, unprocessed, by_category:{inquiry, demand_file, demand_document, transfer_fund, other}}}` — 오늘 = 한국 시각 자정부터 받은 메시지, 미처리 = 상태 `open` · 키트 0.12.11: Telegram 받기 상태 `telegram_receive`(§8.11) |
| `state/messages.json` | VM | `{schema_version, generated_at, days:14, messages:[{message_id, at, direction, source, channel, customer:{customer_id, name, phone_last4, country, lang}, kind, text_redacted, labels:[{label, source, confidence}], state}]}` — 14일 안 최신 2,000건까지, 방향 · 출처는 저장된 값 그대로 · 키트 0.12.11: 메시지마다 첨부 `media`(§8.11) |
| `state/approvals.json` | VM | `{schema_version, generated_at, pending:[{dispatch_id, created_at, subject, currency, customer:{customer_id, name, phone_last4, lang, channel}, recipients, inquiry_text_redacted, body, notes, items:[{no, group, group_title, sub_label, clusters, details, vis, offer_price, currency, internal_price, internal_price_basis, house, auction_date, judgment, checks, unknown}]}], recent_decided:[{dispatch_id, status, decided_by, decided_at, customer:{customer_id, name, channel}, send_state, sent_at, send_error}]}` — `body` 는 고객에게 나갈 메시지 그대로, `items` 는 관리 화면 승인 카드의 내부 표(`approvalRows()`), 최근 결정 20건(키트 0.12.10: 받는 고객 · Telegram 발송 상태 — 본문 · 출품 키 없음, 화면 [대화]; 키트 0.12.11: 보낼 차례인 Telegram 발송의 `send_at` — §8.11) |
| `requests/<id>.json` | Apps Script | `{schema_version:1, id(^[A-Za-z0-9_-]{8,64}$, 대시 없는 UUID), kind: DISPATCH_APPROVE \| DISPATCH_REJECT \| MESSAGE_RELABEL \| MESSAGE_STATE, dispatch_id?, message_id?, labels?(분류 코드), state?(open \| doing \| done), note?(200자까지 — 도메인이 기록에 남기는 길이, 넘으면 화면 · VM 모두 거절), actor(Google 계정 — 화면이 적는 기록), at, gs_version}` — 같은 이름이 있으면 쓰지 않음(`ifGenerationMatch=0`) · 키트 0.12.11: `DISPATCH_CANCEL` · `STUDIO_APPROVE`, 초안의 `send_now` · `shown_sha256` · `confirm_account`, 전용 주소의 `actor` 는 `web:<이메일>`(§8.11) |
| `requests/<id>.done.json` | VM | `{schema_version:1, id, ok, error?(한국어, 짧게), at}` — 한 번만 씀 · 키트 0.12.11: [보내기]가 바로 보내지 못한 까닭은 `result`(§8.11) |
| `previews/<message_id>/<idx>.json` | VM (tg-worker, 키트 0.12.11) | 고객이 보낸 그림의 화면 사본 `{v:1, message_id, idx, mime, w, h, data(base64)}` — 600 KB 이하 JPEG · PNG · WebP, 한 번만 씀, 14일 뒤 삭제(버킷 수명 규칙 + VM). 화면은 [사진 보기]를 누를 때만 읽음(`getMediaPreview` · `media-preview` — 보기 전용 계정 제외) |

**데이터 경로와 개인정보.**

| 경로 | 가는 것 | 가지 않는 것 |
| --- | --- | --- |
| CRM DB → 버킷 `state/messages.json` | 가린 본문(`redactForLabeling` — 이메일 · 전화(구분 기호가 여럿 낀 `010 - 1234 - 5678` · `(02) 1234-5678` 포함) · 카드 · 신분증 · 차량번호 · 계정 · 그 고객의 이름), 번호 끝 4자리, 고객 이름 · 국가 · 언어, 분류 · 상태 | 원문, 전체 번호 |
| CRM DB → 버킷 `state/approvals.json` | 고객에게 나갈 본문 그대로(VIN · 차량번호 없음, 자사 재고만 재고번호 — FR-6.17), 내부 표(내부 가격 · VIS 포함 — 승인자만 봄), 문의의 가린 사본 | 문의 원문, 전체 번호, 경매 원장 원본 |
| Apps Script → 버킷 `requests/` | 요청 종류 · 번호 · 분류 코드 · 상태 · 메모 · 요청한 Google 계정 이메일(30일 뒤 삭제) | — |
| 버킷 `media/telegram/` → 버킷 `previews/`(VM, 키트 0.12.11) → 화면 | 고객이 보낸 그림의 작은 사본(가리지 않음 — 번호판 · 서류가 보일 수 있음), [사진 보기]를 누를 때만 | Claude 로 가지 않음, 로그 · 상태 파일에 그림 · 파일 ID 없음, 회사 계정이 보낸 첨부 |
| MQ VM → CRM VM | `crm` 접속 정보 JSON(계정 · 비밀번호 · 주소 · 포트 · CA) — 두 SSH 사이 파이프 | Cloud Shell 화면 · 파일 |
| 로그 | 동기화 한 번에 한 줄, 건수만(`cloud-sync requests=… ok=… rejected=… deferred=… uploaded=… pending_approvals=… messages=…`), 오류는 요청 번호 · 오류 종류만 | 이름 · 본문 · 번호 · 토큰 |
| AUTO AUCTION ANALYSIS | 없음 — 수집기 VM · 버킷을 건드리지 않고, 수집기 VM 은 CRM 버킷 권한이 없으며(프로젝트 편집자 편의 권한을 버킷에서 뺌), MQ `aaa` 는 `/crm` 에 못 들어감 | — |

버킷은 비공개이고 웹 앱은 배포한 계정만 엽니다. **접근 통제는 버킷 IAM 입니다** — 요청 파일을 쓸 수 있는 것은 CRM VM 서비스 계정 · 승인자 계정 · 프로젝트 소유자뿐입니다. 요청 안의 `actor` 는 화면이 적는 기록이고, VM 은 그 값이 `CRM_CLOUD_APPROVERS`(대소문자 무시)에 있을 때만 처리합니다 — 버킷에 쓸 수 있는 계정이 꾸밀 수 있는 값이라 인증이 아니라 실수 방지입니다. 요청은 관리 화면과 **같은 경로**로 처리합니다 — 승인 · 반려는 `DispatchApprovals`(수신 동의 확인, 승인과 outbox 한 줄이 한 트랜잭션), 분류 · 상태는 `manualLabels` + `MessageRepository.relabel` · `setState`(수신 거부 분류를 더하면 동의 철회 기록). 결정자는 `apps-script:<계정>`. `WA_SEND_ENABLED=false` 이므로 승인해도 아무것도 나가지 않습니다.

**구현에서 정한 것 · 설계와 다른 것.**

1. **pgvector.** 마이그레이션 001 이 `CREATE EXTENSION IF NOT EXISTS vector` 를 부르는데, pgvector 는 신뢰 확장이 아니라 superuser 가 아닌 `crm` 은 만들 수 없습니다. CRM VM 은 `postgresql-16-pgvector` 를 깔고 `postgres` 가 DB `crm` 에 확장을 먼저 만듭니다(설계에 없던 것).
2. **웹훅 경로.** CRM 웹훅 서버의 경로는 `/webhooks/whatsapp`(`WEBHOOK_PATH`)입니다. caddy 와 Meta 콜백 URL 이 이 경로를 씁니다(설계 문구의 `/webhook` 대신).
3. **토폴로지 적재.** 관리 API 로 로그인할 계정이 없어(`guest` 삭제, `crm` · `aaa` 는 태그 없음) `rabbitmqadmin` 대신 `rabbitmqctl import_definitions`(`cloud/rabbitmq/definitions.json`)로 넣습니다. `g9mq status` 도 `rabbitmqctl` 을 씁니다.
4. **Erlang 포트.** 기본값으로는 epmd(4369)와 Erlang 분산 포트가 모든 주소에 열려 서브넷에서 닿습니다. 둘 다 127.0.0.1 로 묶고 노드 이름을 `rabbit@localhost` 로 바꿨습니다.
5. **승인자 전달.** VM 메타데이터 `g9-crm-approvers`(공백 구분)로 넘기고 bootstrap 을 실행할 때마다 다시 씁니다. 메타데이터가 비면 `crm.env` 의 이전 값을 지킵니다. 다른 계정으로 다시 실행할 때는 `APPROVERS=` 가 필요합니다.
6. **승인자 = 배포 계정.** 웹 앱이 "실행 사용자 나 · 액세스 나만" 이라 요청 `actor` 는 늘 배포한 계정입니다(화면이 보낸 `actor` · `id` · `schema_version` 은 버림). Cloud Shell 과 다른 계정으로 배포하면 `APPROVERS` 를 맞춰야 합니다(Q44) — 그 계정에 버킷 `objectUser` 도 그때 줍니다.
7. **요약 파일 심장 박동.** `state/summary.json` 은 내용이 그대로여도 10분마다 다시 올립니다 — 화면이 VM 이 살아 있는지 알 수 있게. 나머지 둘은 내용(만든 시각 제외)이 바뀔 때만, 프로세스를 다시 시작해도 버킷에 있는 것과 비교합니다.
8. **요청 처리.** 오래된 것부터, `.done` 이 있는 번호는 건너뜀. 16 KiB 초과 · 모르는 종류 · 잘못된 번호 · 형식 버전 · 모르는 분류 · 승인자 아님 · 메모 200자 초과 · 동의 철회 · 이미 결정 → `ok:false`. 같은 사람의 같은 결정이 다시 오면(앞선 답을 잃은 경우) `ok:true`. 뜻밖의 오류는 2번 더 미루고 3번째에 `ok:false`. 결과 파일은 `ifGenerationMatch=0` 으로 한 번만. **요청 잡기(마이그레이션 006 `crm_cloud_requests`):** 적용 전에 번호를 DB 에 넣어 잡고(`ON CONFLICT DO NOTHING`), 끝나면 결과를 같은 줄에 적은 뒤 결과 파일을 올립니다. 서비스와 `sudo g9crm sync` 가 동시에 돌면 한쪽만 적용하고 다른 쪽은 미룹니다. 결과 파일 올리기가 실패하면 다음 번에 DB 의 결과를 다시 올릴 뿐 요청을 다시 적용하지 않습니다(그 사이 관리 화면에서 바꾼 것을 되돌리지 않음). 잡은 채 10분 넘게 끝나지 않은 번호(프로세스가 죽음)는 다른 패스가 이어받습니다 — 적용과 결과 기록 사이에 죽은 드문 경우에만 한 번 더 적용될 수 있습니다. 줄은 45일 뒤 지웁니다.
9. **GCS 클라이언트.** fetch 만 사용, 429 · 5xx · 네트워크 오류 재시도, 401 이면 토큰을 한 번 새로 받음. 토큰은 메타데이터 서버에서 받아 만료 60초 전까지 재사용하고 오류 문구에 넣지 않습니다. 시험용 주소 바꾸기(`CRM_GCS_API_BASE` · `CRM_GCE_METADATA_URL`)는 https 또는 127.0.0.1 의 http 만 받습니다. `cloud-sync` 는 시작할 때 마이그레이션을 확인합니다.
10. **Apps Script.** `getState` 는 화면이 가진 것과 세대(generation)가 다른 파일만 보냅니다. 메타데이터와 내용을 읽는 사이에 VM 이 새로 올렸거나(그 세대 내용이 404) 읽기가 실패하면(5xx · 형식 오류) 그 파일도 `unchanged` 로 보내 화면이 보던 것을 지우지 않게 합니다(오류는 따로 표시). GCS 는 없는 버킷에도 404 를 주므로, 상태 파일 3개가 모두 404 면 버킷 목록을 읽어 "아직 안 올림"과 "BUCKET 이름 틀림"을 가립니다. `?diag` 는 버킷 연결 · 상태 파일 시각 · 키트 버전 · `GS_VERSION` · 배포 주소 · 처리 대기 요청 수를 보입니다. 메시지 로그의 분류 체크는 그 메시지의 내보낸 분류가 바뀔 때마다 다시 만들고(저장한 분류가 다음 파일로 돌아오거나 관리 화면에서 바뀐 경우), 분류 고치기는 고객이 보낸 메시지(`in`)에만 보입니다.
11. **`crm` 과 죽은 편지 교환기.** 설계한 권한에서 `crm` 의 write 에 `dlx.vector` 가 없습니다. RabbitMQ 는 `x-dead-letter-exchange` 를 단 큐를 **만들 때** 그 교환기 쓰기 권한(과 큐 읽기 권한)을 봅니다. 그래서 `crm.search.reply` 는 MQ 설치가 만들고, CRM 클라이언트는 그 큐를 **passive 선언(있는지 확인)** 으로만 씁니다 — 없으면 오류로 알리고 MQ 설치를 다시 실행해 만듭니다. 실측(RabbitMQ 3.12): passive 확인 통과, 이미 있는 큐를 같은 인자로 다시 선언하는 것은 통과, `dlx.vector` 를 쓰는 새 `crm.*` 큐를 만들면 `403 ACCESS_REFUSED - write access to exchange 'dlx.vector'`. 권한은 설계대로 둡니다(`crm` 이 공용 DLQ 에 쓰지 못하게, Q48).
15. **버킷 권한 · 소프트 삭제(검토 반영).** 새 버킷의 기본 정책은 `projectEditor` · `projectOwner` 에 버킷 · 객체 소유, `projectViewer` 에 읽기를 줍니다. 수집기 VM 은 기본 Compute 서비스 계정(조직 정책이 없으면 프로젝트 편집자)과 `devstorage.read_write` 범위로 돌기 때문에, 그대로 두면 그 VM 이 상태 파일(이름 · 끝 4자리 · 가린 본문 · 내부 가격 · VIS)을 읽고, `actor` 를 꾸민 요청 파일로 발송을 승인할 수 있었습니다. bootstrap 이 정책을 CRM 서비스 계정 · 승인자 · 프로젝트 소유자로 바꾸고, 편집자 · 뷰어 · 공개 항목이 남으면 멈춥니다. 소프트 삭제(기본 7일)는 덮어쓴 `messages.json` 과 지운 요청을 복구 가능한 사본으로 남기므로 끕니다.
16. **방화벽 차단 규칙(검토 반영).** default VPC 의 `default-allow-ssh`(0.0.0.0/0 → 22, 대상 전부)는 수집기 VM 이 IAP 없이 SSH 를 받으려고 쓰는 규칙이라 지우지 않습니다. 웹훅용 외부 IP 를 붙이면 그 규칙으로 CRM VM 의 22 가 인터넷에 열리므로, 두 VM 태그에 `g9-deny-ingress`(900)를 두고 허용 규칙을 800 으로 만듭니다. 같은 차단으로 `default-allow-internal`(10.128.0.0/9)을 통한 MQ 5671 · 다른 포트 접근도 서울 서브넷 밖에서는 막힙니다.
17. **관리 화면 열기.** Cloud Shell 웹 미리보기는 `*.cloudshell.dev` 주소 이름을 그대로 넘겨 관리 화면의 루프백 이름 확인(`bad host` 400)에 걸립니다. 안내는 gcloud 가 깔린 PC 의 IAP 터널 + `http://localhost:8765` 하나로 줄였고, 관리 화면의 이름 확인은 넓히지 않았습니다.
18. **메모 길이.** 도메인(`decider()` · `setState` · `relabel`)이 200자까지 남기므로 계약 · 화면 · Code.gs · VM 모두 200자로 맞추고, 넘으면 잘라 넣지 않고 거절합니다.
19. **전화번호 가림.** `redactForLabeling` 의 긴 숫자 규칙이 숫자 사이 구분 기호를 하나만 받아 `010 - 1234 - 5678` · `(02) 1234-5678` · `(415) 555-0134` 가 그대로 버킷에 갔습니다. 숫자 사이 공백 · 점 · 대시 · 괄호를 3개까지 받도록 고쳤습니다(줄바꿈은 끊음, 연도 범위 · 가격은 그대로).
12. **CRM 쪽 MQ 저장.** `mq.env` 에 `CRM_AMQP_URL`(`/vector`) · `CRM_AMQP_URL_CRM`(`/crm`) · `CRM_AMQP_CA` 를 저장만 합니다 — CRM 에 AMQP 클라이언트가 아직 없습니다.
13. **caddy 본문 상한.** 3.5 MiB 를 넘는 본문은 caddy 2.6 이 413 이 아니라 502 로 거절합니다. Meta 는 그보다 큰 본문을 보내지 않습니다.
14. **키트 해시.** `make_kit.sh` 가 만들 때 nodejs.org 의 해시를 `cloud/NODE_SHA256` 으로 넣고, VM 은 내려받은 Node 를 그것과 nodejs.org `SHASUMS256.txt` 둘 다로 확인합니다.

**검증.** 시험 656건 통과(이번 단계 전 614; 검토 반영 전 647): `cloud.test.ts` 18(모의 GCS + PGlite — 상태 파일 모양 · 가림(전체 번호 · 이메일 없음, 그 고객 이름 가림) · 승인 · 반려 · 분류 · 상태 · 거절 경우 · 번호당 한 번 · 순서 · 미룸 · 바뀌지 않은 파일은 다시 올리지 않음(재시작 뒤 포함) · 토큰 캐시 · 401 · 503 · `crm cloud-sync --once` · 구분 기호가 여럿인 번호 가림 · 두 패스 동시 실행과 결과 파일 실패 뒤 한 번만 적용 · 죽은 패스의 잡기 이어받기 · 메모 200자), `apps-script.test.ts` 22(Code.gs 를 node:vm 에서 — `doGet` · `?diag` · `getState` · `submitRequest` 11가지 거절 · `requestResult`, Code.gs 가 쓴 요청을 VM 의 `checkRequest` 가 받아들임, 헤드리스 Chromium 6건 — 탭 · 칩 건수 · 콘솔 오류 없음 · 390px · 표시 문자열의 마크업이 실행되지 않음 · 승인 → 요청 → "VM 처리 대기" → 결과; 손으로 쓴 시험 상태를 `CloudState` 타입과 실제 내보내기의 필드 모양으로 확인, PGlite → `CloudBridge` → 모의 GCS(HTTP) → Code.gs → Chromium 으로 실제 내보내기를 그려 승인 · 분류 체크 유지 · 고객 메시지만 분류 확인, 읽는 사이 파일이 바뀌어도 보던 것 유지), `postgres-live.test.ts` 2(실제 PostgreSQL 16 + pgvector — 마이그레이션 1회 적용 · 두 번째는 없음 · 벡터 · 발송 승인과 outbox · 메시지 상태 · `buildCloudState` · 두 패스 동시 실행의 요청 잡기, `CRM_TEST_PG_BIN` 이 없으면 건너뜀). 검토 반영 확인: `setup_mq_vm.sh` 를 root 전용(700) 폴더에서 실행해 토폴로지 적재 성공(고치기 전 `rabbitmqctl import_definitions` 가 rc 65), 다시 실행 · `g9mq status`, pika 로 `crm.search.reply` passive 확인 통과 · `dlx.vector` 를 쓰는 새 `crm.*` 큐 403, 가짜 `gcloud` 로 버킷 정책(편집자 · 뷰어 없음, 승인자 2명) · 소프트 삭제 0 · 방화벽 우선순위 800/900 · 이전 판 규칙(1000)이 있으면 차단 규칙을 만들지 않고 웹훅이면 외부 IP 전에 멈춤. 스크립트: `bash -n` · shellcheck · `systemd-analyze verify`(4개) · `caddy validate`(본문 상한 3,670,016바이트, 다른 경로 404), 실제 RabbitMQ 3.12.1 + pika TLS 28/28(5672 닫힘, 관리 · epmd · 분산 포트 루프백, CA 로 서버 확인 · 틀린 이름 · CA 없음 · TLS 1.1 실패, 계정 경계, 죽은 편지, 다시 실행 · 회전), `setup_crm_vm.sh` 를 실제 PostgreSQL 16.15 위에서 끝까지(Node 내려받기 · SHA-256 · `npm ci` · 마이그레이션 5개 · 관리 화면 200 · `g9crm cred` · MQ 접속 정보 왕복), bootstrap 은 가짜 `gcloud` 로 첫 실행 · 다시 실행 · 웹훅 · 바꾼 변수(파이프로 넘긴 바이트 일치, 화면에 안 나옴). **검증하지 못한 것:** 실제 GCP 실행, 실제 Apps Script 배포, systemd 가 필요한 `g9crm cred set wa` 와 서비스 켜기 · 재시작(시험 환경에 systemd 없음), Debian 12 의 RabbitMQ 3.10 계열(시험은 3.12.1).

**사용자 확인이 남은 것 (기본값으로 동작, §12).**

| # | 내용 | 기본값 |
| --- | --- | --- |
| Q44 | 승인자가 여럿일 때 — 웹 앱은 배포한 계정만 열림 | 배포 계정 1명(= Cloud Shell 계정) |
| Q45 | 비밀 값을 Secret Manager 로 옮길까(§3 R3 · §14.4 는 Secret Manager) | VM 의 root 전용 파일(AUTO AUCTION ANALYSIS 와 같은 방식) |
| Q46 | MQ 5671 을 서브넷 전체가 아니라 VM 태그 · 서비스 계정으로 좁힐까(§3 R3) | 서울 default 서브넷 범위(차단 규칙으로 그 밖은 막힘) — 수집기 VM 에 태그를 달려면 그 VM 을 바꿔야 함 |
| Q47 | `aaa` 접속 정보를 수집기 VM 으로 옮기는 방법 | 아직 옮기지 않음. 탐색 worker 가 생길 때 CRM 과 같은 파이프로 |
| Q48 | `crm` 이 만드는 큐의 죽은 편지 | 권한은 설계 그대로. CRM 은 `crm.search.reply` 를 passive 로 확인만 함. 새 큐에 죽은 편지가 필요하면 `crm.*` 이름의 자기 교환기를 만듦 |
| Q49 | DLQ 보관 기간 · 메시지 TTL 정책(§3 R3 제안 7일) | 아직 없음 — AMQP 클라이언트를 붙일 때 |
| Q50 | 모니터링 · 경보(Ops Agent · 가동 확인) | 지표 쓰기 권한만, 화면의 요약 파일 시각으로 확인 |
| Q51 | 백업(PostgreSQL 덤프 · 디스크 스냅샷 일정) | 없음 |
| Q52 | 같은 기종(Q11) — e2 는 CPU 세대를 고를 수 없음 | 임베더 사이드카를 CRM VM 에 둘 때 기종을 다시 정함 |
| Q53 | 웹훅 도메인 | 꺼짐 — 사용자가 도메인을 정하면 `WEBHOOK_HOST` 로 켬. v1.20: 기본값 W2′(Cloud Run 통과 전달, 도메인 없음 — §3 R11). v1.21: W2′ 결정 · 키트 0.8.0 `WEBHOOK_MODE=cloudrun`(§3 D23) |
| Q54 | 수집기 VM 의 기본 Compute 서비스 계정(프로젝트 편집자) | 이 키트는 바꾸지 않음. CRM 버킷에서는 편집자 권한을 뺐지만, 편집자는 프로젝트의 다른 자원(VM 메타데이터 · 서비스 계정 사용 등)을 바꿀 수 있음 — 수집기 VM 의 범위가 `devstorage.read_write` 라 그 VM 의 토큰으로는 저장소 API 만 부를 수 있음 |

### D17. 문의 입력 값 · AAA 반환 값 확인 창 — Apps Script 문의·검색 탭 (사용자 요청, v1.12)

**사용자 원문 (2026-10-11, 그대로).**

```text
APP script 배포 완료>고객 인쿼리 입력 값 확인 창이 없음&&AAA 반환 값 확인 창도 없음
```

**읽은 뜻.** v1.11 의 Apps Script 화면(§3 D16)을 배포했지만 ① 고객 문의를 CRM 이 어떻게 읽었는지(입력 값) 볼 곳이 없고 ② AUTO AUCTION ANALYSIS 가 무엇을 돌려줬는지(반환 값) 볼 곳도 없다. 지금 CRM 에는 AAA 와의 실제 연결(X2 · X3 MQ 클라이언트, AAA 쪽 소비자)이 없어서, 문의가 있어도 검색 결과가 생기지 않는다.

**결정한 설계 (기본값).**

| 영역 | 결정 |
| --- | --- |
| 화면 | Apps Script 첫 탭 **문의·검색**(기본으로 열림): ⓐ **문의 시험** — 입력란(2,000자) · AAA 날짜(선택) · [검색] → 요청 `INQUIRY_TEST` → "VM 처리 대기"(5초마다) → 결과 ⓑ **목록** — 최근 14일 실제 문의(최대 300건) + 문의 시험 최근 20건, 최신순(한국 시각 · 출처 · 이름 + 끝 4자리 · 가린 문의 첫 줄 · 검색 방식 · 검색/추천 대수). 누르면 **입력 값**(해석한 조건 키/값 표)과 **AAA 반환 값**(검색 대역 · AAA 날짜 · 릴리스 · 코드북 · 검색 점수 기준 · 4.1 탐색 단계 · X2 필터 · 결과, 표: 순위 · 차종·세대 › 하위군 · 차량(9종) · 점수/기준 · 확인 · CRM 판단 · 제시 가격(+ 내부 가격)) |
| 입력 값 | 저장된 문의(`crm_inquiries`, 시험은 규칙 해석기)를 시험 콘솔의 '읽은 조건' 카드와 같은 문구로: `modeText` · `scopeText` · `keysText` · `conditionsText`(그 안의 색상 · 옵션 · 인승 · 사고 — `conditionParts` 로 나눔, 사고는 `accidentKeyKo`) · 연식 · 예산 · 주행 · 연료/차체/변속 · 확인 안 된 이름(`models_unresolved` · `generations_unresolved`) · CRM 이 확인할 수 없는 조건(`uncheckedTerms`) · 언어. 새 문구는 만들지 않음 |
| AAA 반환 값 — 검색 대역 | 문의마다 가장 최근 검색: **`mq`** = 저장된 검색(`crm_searches` — 실제 X2 → X3 경로, 승인 카드의 출처) · **`aaa-norm`** = AAA 버킷 `norm/` 일자 파일로 VM 이 돌린 시험 실행 · **`none`** = 연결 전(해석과 보낼 X2 요청만, "AAA 연결 전 — 반환 값 없음"). 저장된 검색이 있으면 그것이 우선 |
| `aaa-norm` 대역 | `CRM_AAA_NORM_BUCKET`(설치 `AAA_NORM_BUCKET`, 예 `g9-g9auto-data`)이 있을 때만. `norm/dashboard_` 목록 → 가장 최근 날짜(시험은 고른 날짜) → `dashboard_<D>.json` + 대시보드 코드북 버전의 `lot_norm` · `nodes` 한 쌍만(시험 콘솔의 짝 규칙 `pickVectorFiles`, 허용 이름만) → 시험 콘솔과 같은 세계(`buildAaaDay` — `ext_lot_id` · 노드 키 · `vin10` 버림, `buildTrialWorld`) → 규칙 해석 · 개인정보 가림 · 차종 범위 · 기준 · 제시 가격 · **시험 실행**(발송 계획 · outbox · 저장된 검색 없음, CRM 표 쓰기 없음). 세계는 날짜 + 객체 세대(generation)로 메모리에 두고(2개까지) AAA 가 다시 올리면 새로 만듦. 목록은 5분 재사용(시험은 늘 새로) |
| 시험 대역 표시 | 결과마다 "시험 대역 T(문장 임베딩 아님) — AAA <날짜> 정규화 파일로 VM 이 만든 검색 · T(문장) 블록은 시험용 해시 — arctic-embed 아님 · 벡터: … · 실제 AAA 검색(X2 → X3) 아님, 발송하지 않음" |
| 실제 문의의 시험 실행 | 저장된 검색이 없는 실제 문의도 가장 최근 날짜로 한 번 검색해 보여 줌(문의 · 날짜 세대 · 설정이 같으면 다시 하지 않음, 한 번 동기화에 20건까지, 남은 것은 "검색 대기"). 고객 선호 · 그룹 선호 · 다른 고객은 쓰지 않음(그 문의 고객만, 프로필 없이) |
| 요청 `INQUIRY_TEST` | `{text(앞뒤 공백 뺀 1~2,000자 — 한글 한 자 = 1), date?(YYYY-MM-DD, 실제 날짜)}` + 다른 종류와 같은 검사(승인자 목록 · 번호 규칙 · 16 KiB · 잡기 표로 한 번만). 결과는 `state/tests/<요청 번호>.json`(형식 1)에 먼저 쓰고 `.done` 의 `result` 가 그 파일을 가리킴. 최근 20건만 남기고 지움. 요청 파일(쓴 그대로의 문의)은 답을 올린 뒤 VM 이 지움. 2분 안에 안 끝나면 "시간 안에 끝나지 않았습니다". 결과 30대까지(실제 문의는 목록에 10대까지) |
| 상태 파일 | `state/inquiries.json`(형식 1) — 바뀔 때만 올림. 요약에 `inquiries_today`(한국 시각 오늘 저장된 문의) · `tests` |
| 운영 의존성 | VM 은 `npm ci --omit=dev` 라 PGlite 가 없음. 시험 콘솔의 `CRMAgent` 는 PGlite 를 쓰지만, 이 대역은 시험 웹 페이지처럼 `target()` 을 메모리에서 직접 부름(고객 한 명 · 빈 프로필) — DB 도, 의존성 이동도 필요 없음 |
| 설치 권한 | `AAA_NORM_BUCKET` 을 줄 때만 AAA 버킷에 바인딩 하나: `g9-crm-vm` = `roles/storage.objectViewer` + IAM 조건 `resource.name.startsWith("projects/_/buckets/<b>/objects/norm/") \|\| api.getAttribute("storage.googleapis.com/objectListPrefix", "").startsWith("norm/")`(`gcloud storage buckets add-iam-policy-binding --condition-from-file`). 균일한 버킷 수준 액세스가 아니면 아무것도 바꾸지 않고 멈춤. 다른 바인딩은 바꾸거나 지우지 않음. 메타데이터 `g9-crm-aaa-norm-bucket` → `/etc/g9-crm/crm.env` `CRM_AAA_NORM_BUCKET`. 다시 실행할 때 빼면 "연결 전" 으로(권한은 남음 — 빼는 명령은 `cloud/README.md` 14장). `sudo g9crm status` 에 `[AAA 검색]` 줄 |
| Apps Script | `Code.gs` `GS_VERSION = 'crm-0.4.1'` — `getState` 가 `state/inquiries.json` 도 같은 세대 비교 · 실패 처리로 읽음, `getTest(id)`(번호 검사) 가 `state/tests/<id>.json` 을 읽음, `submitRequest` 가 `INQUIRY_TEST` 를 씀(본문 · 날짜만). 키트 0.4.1 |

**버킷 계약 (형식 1, 더한 것).**

| 파일 | 쓰는 쪽 | 내용 |
| --- | --- | --- |
| `state/inquiries.json` | VM | `{schema_version, generated_at, days:14, backend:{kind: aaa-norm \| none, bucket, dates, latest, error}, inquiries:[{id, at, source(whatsapp \| import \| manual \| test …), customer:{customer_id, name, phone_last4} \| null, text_redacted, input:{mode, scope, keys, makes_models, year, budget, mileage, fuel_body_transmission, seats, colors, options, accident, conditions, unresolved, unchecked, language}, search:{at, backend: aaa-norm \| mq \| none, note, aaa_date, release, codebook, mode, threshold, process[], x2_filters, x2_request, outcome, hits_total, picks, excluded, error, hits:[{rank, group, clusters, details, vis, house, auction_date, score, checks, judgment, decision, picked, offer_price, currency, internal_price, internal_price_basis}]}}]}` |
| `state/tests/<id>.json` | VM | `{schema_version:1, generated_at, id, inquiry: (위 항목 하나, source test, customer null)}` |
| `requests/<id>.json` | Apps Script | 종류에 `INQUIRY_TEST` 추가 — `text` · `date?` |
| `requests/<id>.done.json` | VM | 문의 시험이면 `result: "state/tests/<id>.json"` |

**데이터 경로와 개인정보.**

| 경로 | 가는 것 | 가지 않는 것 |
| --- | --- | --- |
| CRM DB → `state/inquiries.json` | 가린 문의(`redactForLabeling`, 그 고객 이름 포함), 이름 · 번호 끝 4자리, 해석한 조건, 검색 결과(승인 카드와 같은 항목: VIS · 차종·세대 › 하위군 · 클러스터 이름 · 9종 · 경매장 · 회차 · 출품번호 · 경매일 · 확인 · 판정 · 제시 가격 · 내부 가격) | 원문, 전체 번호, 출품 키, `ext_lot_id`, AAA 노드 키, VIS 밖의 VIN, 차량번호 |
| Apps Script → `requests/` (`INQUIRY_TEST`) | 직원이 쓴 문의 그대로 · 날짜 · 계정 | 답을 올린 뒤 VM 이 지움 |
| AAA 버킷 → CRM VM | `norm/` 의 `dashboard` · `lot_norm` · `nodes`(그 날 한 쌍) — 읽기만, 메모리에만 | 수집기 파일(`출품리스트_*` · `archive/` …) — 권한(IAM 조건)으로도 코드(이름 허용 목록)로도 열지 않음 |
| 로그 | 동기화 한 줄에 `inquiries=<건수>` 추가, AAA 오류는 오류 종류만 | 문의 · 이름 · 번호 |

**구현.** `packages/agent/src/cloud/aaa-norm.ts`(`AaaNormBackend` — 목록 · 세대 캐시 · 크기 상한 128 MB · gzip 풀기 · 버킷 오류를 한국어로, `runAaaSearch`) · `cloud/inquiries.ts`(`InquiryExporter` — 입력 값 · 세 대역의 반환 값 · 실제 문의 시험 실행 캐시 · `internalPrice`) · `cloud/bridge.ts`(`INQUIRY_TEST` 검사 · 실행 · 결과 파일 · 20건 정리 · 요청 파일 지움, `state/inquiries.json`, 요약 건수) · `cloud/gcs.ts`(`getBytes`) · `trial/hits.ts`(`conditionParts`) · `cli.ts`(`CRM_AAA_NORM_BUCKET` — 버킷 이름 검사, CRM 버킷과 같으면 거절) · `cloud/apps_script/{Code.gs,Index.html}` · `cloud/{bootstrap.sh,setup_crm_vm.sh,g9crm}`.

**검증.** 시험 666건 통과(이번 단계 전 656): `cloud.test.ts` 24(새 6 — 모의 GCS 를 AAA 버킷으로 `test/fixtures/aaa/norm` 하루치: 문의 시험 끝까지(검색 2 · 추천 1 · 제외 1, 제시 39,880,000 · 내부 31,900,000 예측 낙찰가, `.done` 의 `result`, CRM 표 그대로, 버킷 어디에도 전화 · 이메일 · 출품 키 · VIN 없음, AAA 버킷은 `norm/` 의 세 파일만 읽음) · 날짜 · 없는 날짜 · 잘못된 글 · 날짜 · 계정 · 20건 정리 · 답 재전송 때 다시 검색하지 않음 · 대역 none(X2 요청에 T · 고객 번호 없음) · 저장된 검색(mq) 행 · 실제 문의 시험 실행과 캐시(세계 1번, 다시 올리면 다시) · 403 과 시간 초과), `apps-script.test.ts` 26(새 4 — `INQUIRY_TEST` · `getTest`, 실제 내보내기와 같은 필드, 첫 탭 표 · 마크업은 글자 · 390px, 다리를 거친 문의 시험 → 결과 → 목록). bootstrap 은 가짜 gcloud 로 다섯 경우(없음 · 줌 · 균일 액세스 꺼짐 · 버킷 없음 · CRM 버킷과 같음)를 돌리고 shellcheck 통과.

**사용자 확인이 남은 것 (기본값으로 동작, §12).**

| # | 내용 | 기본값 |
| --- | --- | --- |
| Q55 | 시험 대역의 점수 · 순위를 무엇으로 볼까 — T 가 시험용 해시라 실제 AAA 검색과 다름 | 화면에 "시험 대역 T(문장 임베딩 아님)" 을 늘 표시, 판단 근거로 쓰지 않음. 임베더 사이드카가 붙으면 같은 대역에 실제 T 를 넣을 수 있음 |
| Q56 | 저장된 검색이 없는 실제 문의를 VM 이 자동으로 시험 실행할까 | 함(가장 최근 날짜 · 프로필 없이 · 한 번 동기화에 20건). 끄는 설정은 아직 없음 |
| Q57 | AAA 버킷이 균일한 버킷 수준 액세스가 아니면 | bootstrap 이 멈춤(조건부 권한을 줄 수 없음). 수집기 쪽과 상의해 켜거나, 그 버킷의 `norm/` 을 CRM 버킷으로 복사하는 안 |
| Q58 | 문의 시험 기록을 남길까 | 결과 파일 최근 20건만(버킷), 요청 파일은 답 뒤 지움. CRM DB 에는 남기지 않음 |

### D18. AAA 연결 순서 — norm/ 읽기 → MQ 검색(X2 · X3) → X5 VPC HTTP (사용자 결정, v1.13)

**사용자 원문 (2026-10-11, 그대로).**

```text
권장 순서 수용>1.2.3 순차 진행 요청
```

**읽은 뜻.** 앞 단계에서 권한 순서를 받아들이고 차례로 진행: **1.** CRM VM 이 AAA `norm/` 일자 파일을 읽기 전용으로 받아 VM 안에서 검색(§3 D17, 키트 0.4.1 — 끝남) **2.** AAA 탐색 worker 와 CRM MQ 클라이언트를 함께 만들어 실시간 검색(X2 → X3)을 RabbitMQ 로 옮기고, `norm/` 읽기는 대신 경로로 남김 **3.** X5(출품 조회)를 VPC 내부 HTTP 로 붙임. 이 세션은 CRM 저장소만 바꾸므로 2 · 3 의 AAA 쪽은 사양(`docs/AAA_MQ_WORKER.md` · `docs/AAA_X5_HTTP.md`)과 AAA 세션용 작업 지시로 넘김.

**결정한 설계 (기본값).**

| 영역 | 결정 |
| --- | --- |
| MQ 클라이언트 | `AmqpSearchClient implements SearchClient`(`packages/agent/src/mq/client.ts`, amqplib 2.0.1 고정 — 의존성 없음). 연결: `CRM_AMQP_URL`(`amqps://crm:…@g9-mq.<영역>.c.<프로젝트>.internal:5671/%2Fvector`) · `CRM_AMQP_CA`, 자체 CA 만 믿고 서버 이름 = 주소의 호스트, TLS 1.2 이상, 하트비트 30초, 연결 시간 10초. 연결 1개 + confirm 채널(검색) + 일반 채널(제어) |
| X2 발행 | 교환기 `aaa.search`, routing key `search.text.<release>`(대화형) · `search.text.<release>.batch`(batch), `persistent` · `mandatory` · publisher confirm, `correlation_id = message_id = request_id`, `reply_to = crm.search.reply`, `expiration` = 제한 시간, `type = search.text.request.v1`, 헤더 = §8.0 봉투(`schema_version "2"` · `release_id` · `embedder_fingerprint` · `expires_at` · `payload_sha256`, `MqEnvelope` 로 검사). 256 KiB 초과는 보내지 않음(R3). 대화형 = METHOD 3 문의(X2 `deadline.lane`) |
| X3 받기 | `crm.search.reply` 를 **passive** 로 확인(D16 메모 11 — `crm` 은 `dlx.vector` 쓰기 권한이 없음; 없으면 "bootstrap 다시 실행"), 수동 ack · prefetch 16. `correlation_id` 로 짝을 맞추고 `SearchResponse`(성공) · `SearchError`(`search.text.error.v1`)로 검사 — 헤더 `schema_version` 이 `"2"` 가 아니거나 `request_id` 가 다르면 형식 오류. 모르는 · 늦은 답(중복 포함)은 ack 하고 id 만 로그. 형식 오류는 `nack(requeue=false)` → `dlx.vector` → `crm.search.reply.dlq`, 기다리던 검색은 `MALFORMED_REPLY` |
| 실패 | 제한 시간 20초(`CRM_MQ_TIMEOUT_SECONDS`, 2~120) → `TIMEOUT`; basic.return → `NO_ROUTE`("AAA worker 없음 — 그 release 의 큐가 묶여 있지 않음", 기다리지 않음); publisher nack → `NACKED`; AAA 오류 답 → `AAA_ERROR`(계약 코드); 연결이 끊기면 기다리던 검색을 곧바로 `DISCONNECTED` 로 끝내고 1 · 2 · 5 · 10 · 30초 간격으로 다시 연결, 연결 중 검색은 5초 기다린 뒤 `NOT_CONNECTED`; 권한 거부는 `ACCESS_REFUSED` 와 브로커 문구. 오류 문구는 한국어, 비밀번호 · 본문 없음 |
| 차선 키 | PRD §3 R3 그림은 키 하나(`search.text.<release>`)가 대화형 · batch 두 큐로 가게 그렸지만, direct 교환기에서 같은 키로 묶인 두 큐는 **요청을 하나씩 복사받아 두 번 탐색**함. 대화형 = 매니페스트 `routing.routing_key` 그대로, batch = `.batch` 를 붙임(Q62) |
| 활성 release | `vector.control`(topic) — 연결마다 배타 큐 `crm.control.<uuid>`(죽은 편지 없음, `crm` 권한 안)에 `manifest.published.#` · `space.ready.#` · `release.activated.#`. `ReleaseTracker` 가 받은 값을 **기존 release 처리에 꽂음**: METHOD 3 는 X2 의 `release_id` 를 `EmbedderClient.release()` 에서 받고 버전 차이는 `observeRelease` 로 관측만 하므로(§3 R4 · D7), `ReleaseAwareEmbedder` 가 `release()` 를 알린 release(매니페스트가 있으면 그 코드북 · 인코더 버전)로 답함 — 두 번째 release 저장소를 만들지 않음. 알림 전에는 `CRM_RELEASE_ID`, 없으면 `vr-6.0.0-e1`. 지난 알림은 받지 못하므로 AAA 가 시작 때와 10분마다 `release.activated` 를 다시 보냄(Q64). 매니페스트 서명은 확인하지 않음(Q59) |
| 계약 더함 | `SpaceReadyEvent` · `ReleaseActivatedEvent`(제어 본문), `ErrorCode.INVALID_REQUEST`(해석은 되지만 계약을 어긴 X2 에 바로 답해 CRM 이 20초를 기다리지 않게), `LotLookupRequest` · `LotLookupResponse` 타입. `packages/contracts/schemas/` 다시 생성 |
| 검색 대역 순서 | `crm cloud-sync`(CRM VM): ① **mq** — `CRM_AMQP_URL` 이 있고 연결됨 · 차단기 닫힘 ② **aaa-norm**(`CRM_AAA_NORM_BUCKET`) ③ **none**. MQ 가 답하지 못한 검색은 다음 대역으로 가고 메모가 `MQ 검색 실패 → 대신 표시: <이유> · <원래 메모>`. **차단기:** worker 없음 · 시간 초과 · 연결 끊김 · 연결 안 됨 · 거부 · 형식 오류 · nack · AAA `UNAVAILABLE` 이면 60초 동안 MQ 를 건너뜀, 이어지면 120 · 240 … 600초, 한 번 성공하면 닫힘. AAA 의 다른 오류 답(worker 는 살아 있음)은 그 검색만 대신. 메모에 남은 시간을 쓰지 않음(바뀔 때만 올리는 `inquiries.json` 이 매번 바뀌지 않게) |
| 연결한 곳 | 운영에서 METHOD 3 가 실제로 도는 곳은 `crm cloud-sync` 의 **문의 시험**(`INQUIRY_TEST`)과 **저장된 검색이 없는 실제 문의의 시험 실행**(Q56)뿐 — `wa-worker` 는 받기만 하고 `CRMAgent`(저장 · 발송 계획)는 운영에 붙어 있지 않음. 두 곳 모두 MQ 를 먼저 씀. 실제 문의는 그날(한국 시각) · 그 release · 문의 · 설정이 같으면 다시 보내지 않음(한 번 동기화에 20건). 날짜를 고른 문의 시험은 `norm/` 의 날짜라 aaa-norm 으로. 저장 · 발송 · 승인은 그대로(없음) |
| 기록 | `state/inquiries.json`: 검색마다 `backend: "mq"`(저장된 검색도 `mq`), 메모 `AAA 검색(X2 → X3, MQ) — release … · T: … · X5 사용/꺼짐/실패 · 내부 확인용 시험 실행, 저장 · 발송하지 않음`. 맨 위 `backend.kind: "mq"` + `backend.mq {state, release, release_source, last_reply_at, error, resting_until, t, x5, fallback}`(MQ 를 켤 때만 — 없으면 v1.12 모양 그대로). Apps Script `Index.html` 문의·검색 탭 위 줄 `AAA 검색: MQ (X2 → X3) — 연결됨 · release … · 답하지 못하면 시험 대역 …`, `GS_VERSION = 'crm-0.5.0'` |
| T 블록 | CRM VM 에 임베더 사이드카가 아직 없어(Q52) MQ X2 의 T 는 시험용 해시(`STANDIN_FINGERPRINT`, 메모에 "임베더 사이드카 없음, 순위는 참고만"). AAA 의 범위 · 필터 · 9종 · 그룹 · 판정은 실제 값. `CRM_EMBEDDER_URL`(루프백 사이드카)을 주면 그것으로(Q63) |
| 상태 · 확인 | `g9-crm-sync` 가 `mq.env` 를 읽고(`EnvironmentFile=-`), 10초마다 `/run/g9-crm-sync/status.json`(`RuntimeDirectory`, 비밀 없음) → `sudo g9crm status` 의 `[MQ 검색]`(상태 · 주소 · release(AAA 알림 / 기본값) · T · X5 · 보냄 · 답 · 시간 초과 · worker 없음 · 형식 오류 · 늦은 답 · 재연결 · 마지막 답 · 쉼 · 최근 오류) · `[X5 출품 조회]`. 동기화 로그 끝에 `mq=<상태>`. `crm mq-check`(`sudo g9crm mq-check [--release R] [--lane batch]`): 한 번 연결(TLS · 로그인 · passive 확인) → 최소 X2(`anything` 무작위 · k 1 · 고객 없음 — 계약에 시험 표시 칸이 없어 보통 요청으로) → "AAA worker 가 N ms 에 답했습니다" / 오류로 답함 / "AAA worker 없음" / "큐로는 보냈지만 답이 없습니다" / 접속 오류. `g9crm cred import-mq` 는 저장 뒤 `g9-crm-sync` 를 다시 시작 |
| AAA worker 사양 | `docs/AAA_MQ_WORKER.md`(한국어): 큐 선언(`aaa.search.<R>.interactive` · `.batch`, durable, `x-dead-letter-exchange dlx.vector` · `x-dead-letter-routing-key aaa.search.dlq`, 바인딩 키 위 표), prefetch 8(batch 1), 답 발행 확인 뒤 ack, 기본 교환기로 `reply_to`, 답 속성 · 헤더, `request_id` 24시간 멱등, 마감 → `EXPIRED`, 계약 위반 → `INVALID_REQUEST`, T 오류 → `INVALID_T_BLOCK`, 일시 장애 → `UNAVAILABLE`, 독 메시지 → `nack(requeue=false)` → `aaa.search.dlq`, 0대는 정상 X3, `search.py:91-101` 과의 대응(계약 §5 항목 1 — 임베딩하지 않고 X2 의 T 를 씀), `vector.control` 발행, pika · TLS 뼈대, systemd 제안, 시험 10개 |
| `aaa` 접속 정보 | MQ VM `sudo g9mq cred export aaa` 표준 출력 → AAA VM `sudo g9 cred import-mq`(AAA 쪽 새 명령 — `g9crm cred import-mq` 와 같은 검사) 표준 입력, Cloud Shell 한 줄. 저장: `/srv/g9/.creds/mq.env`(root 0600, `AAA_AMQP_URL` · `AAA_AMQP_CA`) · `/etc/g9/mq-ca.pem`(Q47 → Q65) |
| X5 클라이언트 | `HttpLotSource implements LotSource`(`packages/agent/src/x5/client.ts`): `POST <CRM_X5_URL>/x5/lots`, `LotLookupRequest`(500개씩 나눔) → `LotLookupResponse` 를 zod · release · 요청한 키만 · 576 차원으로 검사, `decodeF32(data, 576)` 로 `LotRecord`. 5초 제한(`CRM_X5_TIMEOUT_SECONDS`), 5xx · 연결 실패는 한 번 다시(300 ms 뒤), 401 은 새 토큰으로 한 번, 403 · 다른 4xx · 시간 초과는 다시 하지 않음, 답 32 MiB 상한. 오류는 한국어 · 토큰 없음 |
| X5 인증 | 공유 비밀 없음 — CRM VM 서비스 계정의 Google 서명 ID 토큰을 메타데이터 서버에서(`…/identity?audience=g9-aaa-x5&format=full`), 만료 5분 전까지 메모리 캐시, `Authorization: Bearer`. AAA 가 서명(Google 공개 키) · `aud = g9-aaa-x5` · `exp` · `iss` · `email = g9-crm-vm@<프로젝트>.iam.gserviceaccount.com` · `email_verified` 를 확인(`docs/AAA_X5_HTTP.md` §3). `CRM_X5_URL` 은 https 또는 VPC 안 http(`*.internal` · 사설 IP)만 |
| X5 를 쓰는 곳 | MQ 검색의 `target(…, { lots })` — 결과 lot 벡터(고객 선호 재정렬)와 화면 경매일. X5 가 실패해도 검색은 X5 없이 계속(메모 `X5 실패(…) — 없이 진행`, 차단기에 넣지 않음). 벡터북 · 비슷한 출품 · 승인 카드는 같은 `LotSource` 뒤에 붙음(운영 `CRMAgent` 가 생길 때, Q66). `crm x5-check [lot_key …]`(키 없으면 시험 키 `x5-check\|probe` — "없음 1" 이 정상). §3 R6 · Q18 의 PostGraphile 안은 이 HTTP 로 바꿈 |
| X5 설치 | bootstrap `AAA_VM=g9-collector`(`X5_PORT` 8095 · `AAA_ZONE` asia-northeast3-a): ① 바꾸기 전에 AAA VM 이 있는지 확인(없으면 아무것도 바꾸지 않고 멈춤) ② 방화벽 `g9-allow-x5`(우선순위 800, 들어옴 `tcp:<포트>` ← 출발 태그 `g9-crm` → 대상 태그 `g9-aaa`, 없을 때만) ③ **AAA VM 에 바꾸는 것은 네트워크 태그 `g9-aaa` 하나**(재시작 없음, 이미 있으면 그대로, 되돌리는 명령 출력) ④ CRM VM 메타데이터 `g9-crm-x5-url` → `/etc/g9-crm/crm.env` `CRM_X5_URL=http://<VM>.<영역>.c.<프로젝트>.internal:<포트>`. `AAA_VM` 없이 다시 실행하면 X5 꺼짐(태그 · 규칙은 남음). AAA 쪽 사양 `docs/AAA_X5_HTTP.md`(내부 IP 에서만 듣기, 응답 칸 · 넣지 않는 칸, 400 · 401 · 403 · 404 · 413 · 429 · 503, 초당 20건, 읽기 전용 DB 계정 `g9_x5` 제안) |
| 버전 | 키트 **0.5.0**(세 패키지 · lock · `KIT_VERSION` · `cloud/VERSION`), Apps Script `crm-0.5.0` |

**구현 상태 — 만들었지만 AAA 와는 미확인.** AAA 쪽 탐색 worker 와 X5 서비스가 아직 없습니다. 두 클라이언트는 이 저장소 안에서 **실제 RabbitMQ 3.12**(MQ VM 과 같은 설치 스크립트 · 계정 · 권한 · 토폴로지)와 **HTTP 모의 서버**(메타데이터 · X5)로만 확인했습니다. AAA 가 사양대로 만들면 `sudo g9crm mq-check` · `sudo g9crm x5-check` 로 끝까지 확인합니다.

**FR-3.5 · 3.7 · 3.8 과 다른 점(이번에 하지 않은 것).** 지금 X2 는 시험 실행뿐이라 ① outbox 의 "전송 중" 기록과 브로커 장애 뒤 재발행(FR-3.5) 대신 실패를 곧바로 대신 경로로 보내고 ② `EXPIRED` 를 batch 로 다시 넣지 않으며(FR-3.7) ③ `NO_ROUTE` 뒤 다시 임베딩 · 재전송(FR-3.8)을 하지 않습니다 — release 는 이미 AAA 가 알린 활성 값이고 사이드카가 없어 다시 임베딩할 것이 없음. 운영 METHOD 3(저장 · 승인 카드)를 붙일 때 함께(Q66).

**구현.** `packages/agent/src/mq/{settings,client,release,check}.ts` · `cloud/mq-backend.ts`(`MqBackend` · 차단기 · `mqBackendFromEnv`) · `cloud/status-file.ts` · `cloud/inquiries.ts`(대역 순서 · `runSearch` · `mqSearch` · 대신 메모 · `backend.mq`) · `cloud/aaa-norm.ts`(`dryRunContext`) · `x5/client.ts` · `cli.ts`(`cloud-sync` 연결 · `mq-check` · `x5-check`) · `packages/contracts/src/messages.ts` · `cloud/{bootstrap.sh,setup_crm_vm.sh,g9crm,systemd/g9-crm-sync.service,apps_script/Index.html,apps_script/Code.gs}` · `docs/AAA_MQ_WORKER.md` · `docs/AAA_X5_HTTP.md`.

**검증.** 시험 696건 통과(이번 단계 전 666): `mq.test.ts` 14(메모리 브로커 — 봉투 · 라우팅 · 차선, 동시 · 짝 맞춤, 라우팅 불가는 기다리지 않음, 시간 초과와 늦은 답, 형식 오류 4종 → DLQ, AAA 오류 답, nack · 256 KiB, 연결 끊김 → 즉시 실패 · 재연결, passive 큐 없음 · 거부, `vector.control` · 매니페스트 · 관측 경고, `mq-check` 네 결과, 차단기 60 → 120초 · 성공에 닫힘, 설정 · 비밀번호 숨김), `mq-live.test.ts` 5(**실제 RabbitMQ**: `setup_mq_vm.sh` 시험 모드로 임시 CA · TLS 5671 · `crm` / `aaa` 운영 권한 · `definitions.json`, `g9mq cred export` 로 계정; amqplib `aaa` worker 가 `aaa.search.<R>.interactive` 선언 · 바인딩 · 응답 — 동시 5건 왕복, `vector.control` release, 시간 초과, 라우팅 불가, 형식 오류 답이 `crm.search.reply.dlq` 에 1건, `crm` 이 `aaa.*` 큐를 읽으면 `403 ACCESS_REFUSED … refused for user 'crm'`, 인증서 이름 · 틀린 비밀번호, `stop_app` · `start_app` 뒤 기다리던 검색 즉시 실패 · 스스로 재연결 · 다음 검색 성공, `crm mq-check` 종료 코드 0 · 1, 끝나면 브로커 멈춤), `x5.test.ts` 10(모의 메타데이터 · X5 — 토큰 대상 · 형식 · 캐시 · 만료 5분 전 갱신, 401 새 토큰 · 403 · 5xx 재시도 · 시간 초과 · 연결 끊김 · 메타데이터 없음, 계약 위반 5종, 500개 나눔, `CRM_X5_URL` 검사, `crm x5-check`, MQ 검색에서 X5 경매일 · X5 실패에도 검색 계속), `cloud.test.ts` 25(+1 MQ 먼저 · 같은 날 다시 보내지 않음 · worker 사라짐 → norm/ 대신 · 차단기 · norm/ 없으면 none; `cloud-sync` 상태 파일 · MQ/X5 설정 오류), `apps-script.test.ts` 판 갱신. `postgres-live` 2. bootstrap 은 가짜 gcloud 로 여섯 경우(없음 · `AAA_VM` · VM 없음 · 이름 · 포트 · CRM VM 이름) + 다시 실행(태그 · 규칙 그대로) · `setup_crm_vm.sh` 의 `CRM_X5_URL`, shellcheck 통과.

**사용자 확인이 남은 것 (기본값으로 동작, §12).**

| # | 내용 | 기본값 |
| --- | --- | --- |
| Q59 | 벡터 릴리스 매니페스트 서명을 CRM 이 확인할까(Q2) | 아직 확인 안 함 — 버전 · 지문을 관측 경고에만 씀. 서명 방식 · 키를 인코더 담당이 정하면 확인 |
| Q60 | X5 를 VPC 안 평문 HTTP 로 둘까 | 평문 + ID 토큰(1시간 · 대상 전용). `default-allow-internal` 이 있으면 VPC 안 다른 VM 도 8095 에 닿으므로 토큰 검증이 문. 필요하면 자체 CA 로 https(CRM 은 이미 받음) |
| Q61 | X5 응답에 `vis`(VIN 10~17) 칸 | 없음 — 필요하면 계약에 더함(§3 D15 허용) |
| Q62 | 대화형 · batch 라우팅 키 | `search.text.<R>` · `search.text.<R>.batch` (R3 그림의 키 하나는 두 번 탐색) |
| Q63 | MQ X2 의 T — 사이드카 없음 | 시험용 해시 T 를 보내고 화면에 표시. 사이드카를 CRM VM 에 두면 `CRM_EMBEDDER_URL`(같은 기종 문제 Q52) |
| Q64 | 활성 release 알림을 놓친 CRM | AAA 가 시작 때 · 10분마다 `release.activated` 를 다시 보냄. 그 전에는 `CRM_RELEASE_ID` / `vr-6.0.0-e1` |
| Q65 | `aaa` 접속 정보 옮기기(Q47 의 답) | Cloud Shell 한 줄(`g9mq cred export aaa` → `g9 cred import-mq`), `/srv/g9/.creds/mq.env` root 0600 |
| Q66 | 운영 METHOD 3(저장된 검색 · 승인 카드 · outbox 재발행 · `EXPIRED` → batch · `NO_ROUTE` 재임베딩) | 아직 시험 실행만. AAA worker 가 답하고 사이드카가 붙은 뒤 `wa-worker` 또는 별도 서비스에 `CRMAgent` 를 연결 |

### R8. 검토 결과 — 실제 경매 출품(현재 진행 | 예정) 반영 (사용자 요청, v1.14)

**사용자 원문 (2026-10-12, 그대로).**

```text
시험 버전 결과는 작동함. 실제 경매 출품 내역(현재 진행 | 예정) 반영 검토 요청
```

**읽은 뜻.** 문의·검색 탭의 시험 실행(§3 D17 · D18)이 동작하는 것을 확인했고, 검색 결과에 실제 경매 출품 — 지금 진행 중인 회차와 목록이 공개된 예정 회차 — 이 어떻게 반영되는지 검토해 달라는 요청. 자세한 판은 `docs/LIVE_LISTINGS_REVIEW.md`(코드 근거 · 계약 1.2 초안 · 확인 방법).

**결과 — 지금 반영되는 것과 안 되는 것 (AAA v7.12.1 · 이 저장소 기준).**

| 출품 상태 | 지금 | 원인 |
| --- | --- | --- |
| 예정(목록 공개, 경매 전) | 원장에는 목록 작업 직후 들어오지만(어제−2 ~ +7일), **추천되지 않음** — 모두 "적용 가격 없음" | AAA X3 · X5 의 `estimate_manwon` 이 늘 null. 예측 시세는 대시보드에서만 계산 |
| 진행 중(오늘 회차) | 경매 중 낙찰이 반영되지 않음 — 회차가 끝날 때까지 '경매 전' | 원장 갱신 = 실시간 작업이 끝난 뒤. 수집기 DB 에는 10초 안에 있음 |
| 유찰 | 희망가로 추천 — **날짜 제한 없음** | 검색 후보 = 원장 전체, 출품 상태 · 날짜 창 없음 |
| 낙찰 · 상담체결 · 취소 · 출품취소 · 미확인 | 낙찰은 빠짐. KOLON 상담체결(금액 비공개) · 출품취소 · 결과 없는 지난 회차는 '경매 전'으로 나옴 | 결과 표기 불일치(canon 한국어 표기 ↔ AAA `SOLD` 집합 · CRM 판정), 출품취소는 원장 열이 없음 |

검색 후보도 질의 T 에 기댑니다. 빔과 T 상위 k 를 원장 전체에서 뽑고 범위는 그 뒤에 검사하므로, 시험 대역 T(Q63)로는 범위 안 출품이 우연히만 후보에 듭니다. (v1.16: 사용자 MQ 시험에서 실제로 0대 — §3 R9) `norm/` 대신 경로는 가장 늦은 날짜 하루만 엽니다.

**이번에 구현한 것 (C1).** `classifyLotPrice` 가 결과 표기를 `normalizeResult` 로 읽습니다(`packages/agent/src/lot-price.ts` 로 옮김, `trial/aaa-parse.ts` 는 다시 내보냄).

- 상담체결 · 후상담 낙찰 · SOLD_NEGOTIATED → 낙찰: 자사 낙찰 여부가 없으면 `WON_BY_US_UNKNOWN`, 타인 낙찰이면 `NEVER_OFFERED`.
- 출품취소 · WITHDRAWN → `CANCELLED`.
- 미확인 · UNKNOWN · 모르는 표기 → 새 사유 `RESULT_UNKNOWN`("경매 결과 미확인, 제시 안 함").
- 결과 없음 · '출품 예정' · '경매 예정' · LISTED 만 경매 전입니다.

예측 낙찰가가 들어오는 순간 팔린 차나 철회된 차가 '경매 전'으로 제시될 길을 막았습니다. 시험 699건 통과(새 1건 — AAA 가 쓰는 모든 표기).

**제안 (계약 1.2 초안 — AAA 1회차, 지시문 준비됨).**

- 출품 상태 `price.listing_state` 와 `state_at`. 값은 `upcoming` · `in_auction` · `passed` · `sold` · `sold_negotiated` · `cancelled` · `withdrawn` · `unknown`.
- X2 `filters.listing`: `states` · `passed_within_days` · `horizon_days` · `dedupe_vis`. 칸이 없으면 지금과 같은 동작입니다.
- 예측 낙찰가를 원장에 저장하고 X3 · X5 로 반환합니다. 출품 리스트의 시세와 같은 값입니다.
- 상태 · 결과 · 가격은 수집기 DB 를 1분 안에 따릅니다.
- 후보는 창 · 하드 제외 · 범위를 **먼저 SQL 로** 거른 뒤 그 안에서 W > D > I 빔 · T 로 고릅니다(계약 §1.2 "범위 안").
- 적용 가격 필터는 예측 낙찰가 · 희망가로 합니다(시작가는 쓰지 않음).
- 같은 차(VIS)는 하나만 돌려줍니다.
- 상담체결도 하드 제외합니다.
- class · 아무거나의 순서 없는 `LIMIT 20000` 을 없앱니다.

CRM 쪽은 계약 칸 받기 · 설정 · 화면 상태 열 · `norm/` 창(C2 ~ C6)을 AAA 와 같이 합니다. 승인 직전 X5 재확인(C7)은 운영 METHOD 3 연결 때(Q66) 합니다.

**사용자 확인이 남은 것 (§12).**

| # | 내용 | 권장(기본값) |
| --- | --- | --- |
| Q67 | 진행 중(회차 시작 뒤, 결과 전) 출품을 고객에게 제안할까 | 회차 시작 전까지만 '예정'으로 제안, 시작 뒤에는 빼고 유찰이 되면 희망가로 다시 |
| Q68 | 유찰 차를 언제까지 제안할까 | 경매일 + 2일, 같은 차가 다시 출품되면 새 출품만 |
| Q69 | KOLON 경매 출품(예정 · 유찰)을 고객에게 제안할까 | 내부(승인 화면)만 — AAA 저장소 CLAUDE.md §4 의 2026-10-12 규칙("KOLON 사진 · 출품 정보는 밖으로 내보내지 않는다")이 CRM 고객 제안에도 적용되는지 확인 필요. 앞선 CRM 결정(수집 사진 = G9 사진)과 KOLON 에서 다름 |

→ 같은 날 Q67 · Q68 · Q69 모두 결정(§3 D19). Q69 는 권장과 달리 3사 같은 원칙.

### D19. Q67 · Q68 · Q69 결정 · 경매 개시 · 종료 인식 — 출품 창과 회차 알림 (사용자 결정, v1.15)

**사용자 원문 (2026-10-12, 그대로).**

```text
Q67. 권장 사항 수용: 유찰분 한정 희망가>후보군 입력
Q68. 경매일.경매 종료 시각(통상 ~18:00 이전)

* 검토요청: AAA 경매 개시 | 경매 종료 상태 인식>상태 인식 정보>CRM 전송

Q69. KOLON 출품(예정·유찰)을 고객에게 제안할까요? 3사 동일 원칙 적용, 고객 제안 불가 사유 없음.

* CRM 담당자 승인 책임 하에 외부 반출 허용>KOLON 약관 제14조 사진·출품 정보 내용 추후 검토 예정
```

같은 메시지의 확인 결과: 키트 0.5.2 설치 뒤 `sudo g9crm mq-check` → "AAA worker 가 851 ms 에 답했습니다 (결과 1대 · enc-2.3.0 · release vr-6.0.0-e1)" — §3 D18 의 MQ 검색이 실제 VM 사이에서 끝까지 동작함(전용 응답 큐 `crm.search.reply.<uuid>`).

**읽은 뜻.**

| # | 결정 | 규칙 |
| --- | --- | --- |
| Q67 | 권장 수용 | 출품은 회차가 **개시되기 전까지만** 경매 전(예측 낙찰가 × 가산)으로 제시. 개시 뒤 결과 없는 출품은 빼고(`IN_AUCTION`), **유찰된 출품만 희망가로 후보에 다시** 넣음 → **v1.43(§3 D35 Q168): 진행 중 출품도 예측 낙찰가로 제시** |
| Q68 | 경매일 경매 종료까지 | 유찰 차는 그 경매일의 **경매 종료**(후상담 포함 그날 판매 끝)까지만 희망가로 제시(`PASSED_CLOSED`). 종료 = AAA 가 인식 · 공지한 시각, 모르면 그날 **18:00 KST**("통상 ~18:00 이전"). 경매일을 알 수 없으면 제시하지 않음 |
| Q69 | 3사 같은 원칙 | KOLON 출품도 K Car · 오토벨과 같은 규칙으로 제안(CRM 담당자 승인 책임). CRM 코드에 KOLON 예외가 없어 바꿀 것 없음. AAA 저장소 `claude/web-inventory-feed` CLAUDE.md §4 의 KOLON 문장(2026-10-12)은 이 결정과 다름 → AAA 세션 지시문에 넣음. 약관 제14조 사진 · 출품 정보 검토는 나중에 |
| 검토 요청 | 경매 개시 · 종료 인식 → CRM 전송 | 아래 |

**검토 결과 — 경매 개시 · 종료 인식.** 세 사이트 모두 신호가 있고 공지 시각도 `auc.auction_event.starts_at` · `ends_at` 에 이미 들어오지만, AAA 는 **회차 상태를 기록하지도 CRM 에 보내지도 않음**(X5 는 경매일만, X3 는 아무것도). 사이트별 신호(코드 근거는 `docs/LIVE_LISTINGS_REVIEW.md` §7 · `docs/AAA_SEARCH_CONTRACT.md` §8.2):

| 사이트 | 개시 | 종료 | 공지 시각 |
| --- | --- | --- | --- |
| K Car | 결과 행 `AUC_STAT_NM` 진행 · 경매중, 첫 결과 | `AUC_STAT_NM` 종료 · 마감 = 입찰 종료(후상담은 그 뒤에도) | `AUC_STRT_END_DATETIME` 시작 ~ 종료 |
| 오토벨 | 카드 '경매 중 · 진행', 첫 결과 | 회차 종료 표시 없음 — 모든 출품에 결과 = 입찰 종료, 후상담은 그 뒤에도 | 회차 시작만(수집 기본값 18:30 은 수집 창) |
| KOLON | 공개 `auc/status` 회차 상태 이름 · 출품 '진행' | `auc/status` 후상담 마감 `aftDeadLineDate` · 상태 이름 | `aucStartPlanDate` · `aftDeadLineDate` |

**결정한 설계 (계약 1.2, `docs/AAA_SEARCH_CONTRACT.md` §8).**

| 영역 | 결정 |
| --- | --- |
| 회차 상태 | `scheduled` · `open` · `closed` — 개시 = 관측 신호 또는 공지(없으면 사이트 기본) 시작이 지남, 종료 = 관측 신호 또는 공지 종료, 없으면 경매일 18:00 KST. 실시간 작업 중 수집기 DB 를 60초 안에 따름 |
| 출품 상태 | `upcoming` · `in_auction` · `passed` · `sold` · `sold_negotiated` · `cancelled` · `withdrawn` · `unknown`(검색할 때 수집기 DB 에서) |
| 전송 | ① X3 결과 `price.listing_state` · `state_at` · `round_state` · `round_ends_at`(검색 시점 정본) ② X5 같은 칸 + `listing.starts_at` · `ends_at`(승인 직전 재확인) ③ vector.control `auction.round.<state>.<source>` `AuctionRoundEvent`(바뀔 때 + 10분마다, 출품 정보 없음). 새 MQ 권한 없음 — 실제 RabbitMQ 로 확인 |
| X2 출품 창 | `filters.listing {states: [upcoming, passed], horizon_days: 7, passed_until: round_close, dedupe_vis: true}` — AAA 가 순위 전에 SQL 로(범위도 먼저), 없으면 1.1 동작. v7.12.1 worker 는 무시(스키마가 모르는 칸을 막지 않음) |
| CRM 판정 | 회차 상태 = AAA(X3 · X5) → 회차 알림 → X5 경매일 · 시각(지난 날 종료, 다음 날 개시 전, 경매일에는 공지 시작부터 — 시작을 모르면 그날 처음부터 개시). 종료 시각이 지나면 무엇을 들었든 종료. 결과 없음 + 개시 전 → 예측 낙찰가, 개시 뒤 → `IN_AUCTION`, 종료 뒤 → `RESULT_UNKNOWN`. 유찰 + 종료 전 → 희망가, 종료 뒤 · 경매일 모름 → `PASSED_CLOSED`. AAA 의 출품 상태가 결과 표기보다 앞섬 |
| 적용 범위 | 실시간 검색(MQ, `norm/` 최근 날짜)은 검색 시각으로 판정, 날짜를 고른 문의 시험 · 시험 콘솔 · 다른 METHOD 는 창 없이(그날 그대로) |
| 설정 | `listing_horizon_days` 7(v1.42 · 키트 0.12.8 부터 30 — §3 D34 ①, 마이그레이션 `023_listing_horizon`; v1.43 · 키트 0.12.9 에서 없앰 — 날 제한 없음, §3 D35 Q169) · `auction_close_fallback_kst` "18:00"(설정 파일 — 관리 화면 칸은 아직) |
| 화면 · 상태 | 문의·검색 탭 결과마다 상태("예정 D-2 · 13:00 개시" · "진행 중" · "유찰 · 17:55 경매 종료" · "유찰 · 경매 종료"), 탭 위 회차 알림 줄, X2 줄 끝 "출품 창: 예정(개시 전 · 7일 안) · 유찰(경매 종료까지) · 차 1대씩", `sudo g9crm status` `[경매 회차]`, Apps Script `crm-0.6.0` |
| 캐시 | 실제 문의의 시험 검색은 KST 시각(1시간) · 회차 알림 변화 · release · 설정이 같을 때만 다시 쓰고 바뀌면 다시 검색(하루 캐시였음) |

**구현.** `packages/contracts/src/messages.ts`(`ListingState` · `RoundState` · `ListingFilter` · `AuctionRoundEvent`, `LotPrice` · `Listing` · X2 칸) · `config.ts` · `packages/agent/src/listing.ts`(새 — `normalizeResult` 를 옮김, `roundStateAt` · `listingStateOf` · `listingStateText` · `listingClockOf`) · `lot-price.ts`(`IN_AUCTION` · `PASSED_CLOSED`) · `mq/rounds.ts`(새 `RoundTracker`) · `mq/client.ts`(제어 큐에 `auction.round.#`) · `v6/targeting.ts`(`listingClock` · X2 `filters.listing`) · `cloud/{mq-backend,aaa-norm,inquiries}.ts` · `cloud/g9crm` · `cloud/apps_script/{Index.html,Code.gs}` · 스키마 다시 생성 · `docs/{AAA_SEARCH_CONTRACT,AAA_MQ_WORKER,AAA_X5_HTTP,LIVE_LISTINGS_REVIEW}.md`.

**검증.** 시험 712건 통과(전 699): `listing.test.ts` 9(회차 상태 · Q67 · Q68 판정 · 화면 문구 · X2 창 · `RoundTracker`), `apps-script.test.ts` 1(Chromium — 결과마다 상태 · 경매 회차 줄, 마크업은 글자로), `cloud.test.ts` 출품 창 MQ 1(경매일 14:00 시작 모름 → `IN_AUCTION`, AAA 유찰 → 희망가 37,500,000, 17:56 → `PASSED_CLOSED`, 회차 알림 종료 → 제외, 날짜 지정 시험은 창 없음), `mq.test.ts` 1, **실제 RabbitMQ** `mq-live.test.ts` 1(`aaa` 가 보낸 `auction.round.open.kolon` 을 `crm` 이 받음). 시험 AAA 날짜(10-06)는 클라우드 · 화면 시험에서 **내일(10-12)로 옮겨** 올림(`putAaaDay(…, AAA_LIVE_DATE)`) — 시계(10-11)보다 지난 날이면 이제 아무것도 제시되지 않으므로.

**남은 것.** AAA 쪽(지시문 2판 — 예측 낙찰가 · 출품 상태 · 회차 인식과 알림 · 출품 창 · CLAUDE.md KOLON 문장), `norm/` 대신 경로의 날짜 창(검토 C6), 승인 직전 X5 재확인(C7, Q66), 관리 화면의 출품 창 설정 칸, 다른 METHOD(1 · 2 · 4 · 벡터북)의 창 적용(운영에 붙을 때).

### R9. 검토 결과 — MQ 문의 시험 "검색 0대"(시험용 해시 T) (사용자 시험 결과, v1.16)

사용자가 붙여 준 AAA 반환 값(키트 0.6.0, 요지): "AAA 검색(X2 → X3, MQ) — release vr-6.0.0-e1 · T: 시험용 해시 … · X5 사용", 검색 방식 model, 검색 점수 기준 "T 유사도 ≥ 0.400 · 범위 안 결과 없음", 4.1 탐색 단계 "방식 model · 1차 사슬 V (VIN W > D > I) · 사다리 범위 전체 · 후보 0대", X2 필터 "연식 2021 ~ 2023 · … 출품 창: 예정(개시 전 · 7일 안) · 유찰(경매 종료까지) · 차 1대씩", 결과 "검색 0대 · 추천 0대 · 제외 0대 — 요청 차종 범위 안의 검색 결과 없음 → 영업 담당자 (FR-6.4)".

| 확인 | 결과 |
| --- | --- |
| MQ 왕복 · X2(계약 1.2 출품 창) · 화면(0.6.0) | 정상 — X2 가 출품 창을 싣고 AAA worker 가 답함 |
| 0대가 생긴 자리 | AAA — X3 에 결과가 없음. CRM 이 뺀 차는 0대 |
| 원인 1 — AAA 7.12.1 `encoder/g9_encoder/search_request.py` | model · spec · anything(T 있음)은 1차 후보를 **T 로 먼저** 고름: 노드 중심과 T 코사인 상위 `beam_b`(20) 노드의 출품(k×5 = 50대에서 멈춤) + 원장 전체 T 상위 k×5(50대). 범위 · 세대 · 연식 · 가격 등 A0 필터는 그 뒤. 시험용 해시 T 는 AAA 의 T(arctic-embed)와 다른 공간이라 이 약 100대 안에 범위 안 출품이 우연히만 듦 → 후보 0 → 결과 0. "사다리 범위 전체"는 결과가 없을 때 AAA 가 쓰는 기본 표기(실제로 넓힌 것이 아님) |
| 원인 2 — CRM (AAA 가 '범위 먼저'로 고친 뒤 드러날 결함) | CRM 의 T 기준(시험용 해시 지문 행 abs 0.400 · rel 0.55)은 시험 세계(출품 T 도 해시)에서 보정한 값. MQ 에서는 AAA 가 해시 T 와 자기 출품 T 의 코사인(≈ 0)을 돌려주므로, 범위 안 출품이 와도 모두 "검색 점수 기준 미만"으로 빠졌을 것 — Q63 의 "T 유사도 점수 · 기준은 … 뜻이 없음"과 어긋남 |

**수정 (키트 0.6.1).**

- **T 기준(Q70 기본값):** AAA 가 같은 임베더의 T 라고 확인할 때(X3 `observed.embedder_fingerprint_match`)만 겁니다. 아니면 검색 점수 기준 줄이 "기준 미적용 — 질의 T 가 AAA 출품 T 와 다른 임베더(시험용 해시 · 임베더 사이드카 없음, Q63)라 T 유사도에 뜻이 없음: 범위 · 필터 · 가격 상태로만 판정 (Q70)" 이 되고, 범위 · 필터 · 가격 상태(Q67 · Q68)는 그대로 판정합니다. 신형 / 구형 선호 가점은 그대로 model · spec 에서. 시험 세계(`TrialSearchClient`)는 이 값을 정직하게 보냅니다 — 질의 T 가 시험용 해시면 true(출품 T 도 해시), 다른 임베더면 false(전에는 늘 false 였고 CRM 이 읽지 않았음).
- **4.1 탐색 단계:** 후보 0대면 사다리 "—", AAA 가 `diagnostics.excluded {hard, filter}` 를 보내면 "AAA A0 필터: 1차로 읽은 출품 N대 → 하드 제외 a · 범위·필터 제외 b → 후보 c대", model · spec 이고 다른 임베더 T 로 후보 0대면 이유 한 줄("후보 0대 이유: AAA 는 1차 후보(노드 빔 · T 상위)를 원장 전체에서 T 로 먼저 고르고 범위 · 연식은 그 뒤에 봄 — 시험용 해시 T로는 범위 안 출품이 우연히만 후보에 듦 (AAA 작업 프롬프트 v2 6번 '범위 먼저' · 임베더 사이드카 Q63)"). Apps Script 는 바뀌지 않음(`crm-0.6.0` 그대로 — 줄은 VM 이 만듦).

**구현.** `packages/agent/src/v6/targeting.ts`(`ThresholdApplied.ungated` "mode" \| "embedder", `gated = T 모드 && 같은 임베더`) · `trial/world-core.ts`(`observed.embedder_fingerprint_match`) · `trial/hits.ts`(`thresholdText` · `processSummary` · `a0Excluded`) · `cloud/{aaa-norm,mq-backend,inquiries}.ts`(`AaaRun.a0`) · `trial/pages.ts`.

**검증.** 시험 714건 통과(전 712): `methods.test.ts` 1(다른 임베더 T 와 잡음 코사인 → 기준 미적용 · 투싼 4대 제시 · 쏘렌토는 범위 밖, 같은 임베더 → 모두 기준 미만 · 영업, 차급 요청은 "기준 없음"), `cloud.test.ts` 1(사용자 화면 재현 — 결과 0 · A0 하드 2 · 범위·필터 98 → 4.1 세 줄과 기준 미적용, 범위 안 잡음 코사인 → 제시 1, 같은 임베더 → 0), 시험 세계 단언 2(`trial-data` · `trial-console`).

**남은 것.** AAA 쪽 — 지시문 v2 6번 '범위 먼저'(범위 · 세대 · 연식으로 후보를 먼저 정하고 T 는 그 안의 순위만), 그리고 1번 예측 낙찰가 · 2~5번 출품 상태 · 창. CRM 쪽 — 임베더 사이드카(Q63 · Q52). 그 전까지 MQ 의 model · spec 문의는 대부분 0대이므로, 날짜를 골라 `norm/` 시험 대역(출품 T 도 해시라 T 비교에 뜻이 있음)으로 보거나 차급 · 아무거나 요청(T 없음, AAA G 사슬)으로 봅니다. 예측 낙찰가가 오기 전에는 예정 출품은 "적용 가격 없음"으로 빠집니다.

### R10. 검토 결과 — WhatsApp Business 계정 · 웹훅 진행 방안 (사용자 요청, v1.17)

요청(원문 그대로): "1. Whatsapp buisness 계정과 webhook 진행 방안 검토". 전문: [`docs/WHATSAPP_ONBOARDING_REVIEW.md`](docs/WHATSAPP_ONBOARDING_REVIEW.md). Meta 문서는 이 작업 환경에서 직접 열리지 않아(DNS 차단) 검색 결과의 Meta 페이지 요약으로 확인했습니다.

| 확인 (2026-10) | 뜻 |
| --- | --- |
| 공존 지원 국가에 한국 추가(변경 기록), 2026-04-15 나이지리아 · 남아공까지 | D12 의 공존 결정을 그대로 — Q28 의 "+82 가능 여부" 해소 |
| Embedded Signup v2 · v3 는 2026-10-15 종료 | 연결 페이지는 v4(`featureType: whatsapp_business_app_onboarding`)로만 |
| 직접 개발자(자기 사업용)는 App Review · 고급 접근 불필요, 개발 모드에서는 앱 역할자에게 권한이 보임 | G9 자체 앱으로 자기 번호를 연결하는 길(P1) — Meta 가 공존을 Tech Provider 에게만 허용하면 첫 시도에서 드러남 |
| Tech Provider 의 접근 확인 폐지, App Review 는 영상 2개(앱에서 보낸 메시지 · 템플릿 만들기) | P2 는 발송기가 있어야 함 |
| 공존 필수 웹훅 `account_update` · `history` · `smb_app_state_sync` · `smb_message_echoes`, 이력 동기화 `smb_app_data` 는 한 번만(0~1 · 1~90 · 90~180일) | CRM 은 `messages` · `smb_message_echoes` · `history` · `user_id_update` 만 처리 — 나머지 둘과 동기화 호출이 남음 |
| 일부 웹훅은 개발 모드에서 오지 않음 | 연결 뒤 공개 전환 — 앱 기본 설정(개인정보처리방침 등) |
| 요금(2026-10-01): 서비스 메시지 번호당 월 1,000건 무료 뒤 유틸리티 요금, 창 안 유틸리티 과금, 결제 수단 없으면 서비스 메시지 중단 | 받기 · 휴대폰 답장(echo)은 API 과금 아님. 결제 수단을 연결 직후 등록(Q71) |

**권장.** 번호 연결 = 공존(D12 그대로) · 방법 = G9 자체 Meta 앱의 ES v4 를 개발 모드에서 먼저(P1), 실패하면 Tech Provider(P2, 발송기와 함께) 또는 파트너(P3) 중 사용자 결정(Q28) · 웹훅 = 도메인 하나 + CRM VM(W1, 키트에 있음 — Q53), 같은 도메인에 연결 페이지 · `/privacy`. (v1.20: 웹훅 기본값은 W2′ 로 바뀜, §3 R11)

**진행 순서(v1.20 에서 고침 — 이 순서는 쓰지 않음, §3 R11).** ① 대화 내보내기 백업 → ② 같은 휴대폰에서 Business 앱으로 이전(2.24.17 이상) → ③ 비즈니스 포트폴리오 · 비즈니스 인증 → ④ 도메인 → `WEBHOOK_HOST` → ⑤ CRM 키트 0.7.0(연결 페이지 · 코드 교환 · 앱 구독 · `smb_app_data` 명령 · 두 웹훅 필드 · `/privacy`) → ⑥ Meta 앱 · Facebook Login for Business 구성 → ⑦ `cred set wa` → ⑧ 개발 모드에서 연결 · 이력 공유 동의 → ⑨ 동기화(한 번) → ⑩ 공개 전환 · 콜백 · 필드 6개 구독 → ⑪ 결제 수단. 템플릿 · 발송기는 Q29 확인 뒤.

**CRM 쪽 남은 일(키트 0.7.0 후보, 사용자 확인 뒤 — v1.20 에서 키트 0.8.0 후보로 옮기고 다시 정리, §3 R11 · v1.21 에서 만듦, 명령은 `wa connect` — §3 D23).** 공존 연결 페이지(ES v4, `sudo g9crm wa connect-link` 의 1회용 주소), 코드 교환 · `subscribed_apps`, `crm wa sync`(연락처 · 이력, 한 번만), `smb_app_state_sync`(연락처 이름) · `account_update`(연결 해제 알림) 처리, caddy `/privacy`, cloud/README 10장의 구독 필드 6개.

### D20. 고객별 로그 · 거래 진행 현황 — UI 시안 (사용자 요청, v1.17)

요청(원문 그대로): "2. CRM 추가 기능 UI 시안 생성 요청 * 고객별 로그 진행 현황 * 고객별 거래 진행 현황 Inquiry(인쿼리)>Searching(탐색)>Proposal[stock|price](제시: 재고|가격)>Contract Request(계약요청)>PI(Proforma Invoice)(견적전송)>Fund Tranfer(송금)>confirm(확인)>Contract(계약체결)>Full payment(대금완납)>confirm>Complete the contract>Awaiting shipment>Release>Documentation[Request|Transmitted](서류: 요청|전송-수출 면장|말소증)"

**시안.** Design 캔버스(비공개, 사용자 계정) https://claude.ai/artifact/3bUNiAGRmvF1P38H54Xxqc — 아트보드 4장: 고객 로그(PC · 휴대폰), 거래 진행(PC · 휴대폰). 지금 Apps Script 화면의 색 · 글꼴 · 탭 구조에 새 탭 **고객** · **거래**. 이름 · 번호 · 금액 · VIS 는 모두 가짜. 코드 변경은 없습니다(시안).

**거래 단계 14개.**

| # | 단계 | 묶음 | 기록 | 근거 · 값 |
| --- | --- | --- | --- | --- |
| 1 | 인쿼리 Inquiry | 영업 | 자동 | 문의(`crm_inquiries`) — 메시지 분류 `inquiry.*` |
| 2 | 탐색 Searching | 영업 | 자동 | 검색(`crm_searches`, AAA X2 → X3) |
| 3 | 제시 Proposal [재고 \| 가격] | 영업 | 자동 | 승인 · 발송(`crm_dispatches`) — 재고 · 가격 따로 표시 |
| 4 | 계약 요청 Contract Request | 계약 | 담당자(제안 `doc.contract`) | 고객 메시지 |
| 5 | 견적 전송 PI | 계약 | 담당자 | PI 번호 · 금액 · 통화 · 조건(FOB · CIF) · 파일 |
| 6 | 송금 Fund Transfer | 계약 | 제안(`fund.transfer`) → 담당자 | 송금 알림 · 증빙 메시지 |
| 7 | 입금 확인 Confirm | 계약 | 담당자 | 받은 금액 · 입금일 |
| 8 | 계약 체결 Contract | 계약 | 담당자 | 서명본 |
| 9 | 대금 완납 Full payment | 결제 | 제안(`fund.transfer`) → 담당자 | 잔금 송금 알림 · 증빙 |
| 10 | 완납 확인 Confirm | 결제 | 담당자 | 받은 잔금 · 입금일 |
| 11 | 계약 완료 Complete the contract | 결제 | 담당자 | 모든 대금 확인 |
| 12 | 선적 대기 Awaiting shipment | 출고 · 서류 | 담당자 | 선적 예약 · 항구 반입 |
| 13 | 출고 Release | 출고 · 서류 | 담당자 | 반출일 · B/L |
| 14 | 서류 Documentation [요청 \| 전송] | 출고 · 서류 | 제안(`doc.export_declaration` · `doc.deregistration`) → 담당자 | 서류마다 요청 · 전송 — 수출신고필증(수출 면장) · 말소증 |

**화면.**

| 화면 | 내용 |
| --- | --- |
| 고객 — PC | 위 숫자(고객 · 미처리 메시지 · 24시간 창 열림 · 발송 승인 대기 · 진행 중 거래), 고객 목록(미처리 · 창 · 현재 거래 단계 · 14칸 진행 막대, 걸러 보기 전체 · 미처리 · 창 열림 · 거래 중), 고른 고객(국가 · 언어 · 동의 · 담당 · 메시지 · 문의 · 제시 · 거래 수, 현재 거래 막대), 로그 타임라인(받음 · 담당자 답장 · CRM 발송(읽음) · 문의 · 탐색 · 발송 승인 · 거래 단계 · 메모, 종류별 걸러 보기). 송금 · 서류 분류 메시지에는 "거래 단계 제안"과 [거래 단계 반영] [처리 완료] [분류 고치기] |
| 고객 — 휴대폰 | 고객 하나의 로그 · 현재 거래 카드 · [WhatsApp 앱에서 대화 열기](답장은 Business 앱 — 로그에 담당자 답장으로 남음) |
| 거래 — PC | 묶음 4개(영업 1–3 · 계약 4–8 · 결제 9–11 · 출고·서류 12–14)와 단계별 건수(눌러 걸러 보기), 고객별 · 단계별(보드) 보기, 거래 상세(제시가 · PI · 받은 금액 · 남은 금액 — 내부, 14단계: 완료는 시각 · 근거, 지금은 할 일 단추, 예정은 필요한 것, 제시 · 서류의 하위 항목) |
| 거래 — 휴대폰 | 지난 단계 접기 · 지금 단계(근거 메시지, 입금 확인 단계의 금액 · 입금일 칸) · 다음 단계 · 아래 큰 단추 |

**데이터 초안(구현할 때).** `crm_deals`(거래 · 고객 · 상태 진행 · 보류 · 취소 · 완료 · 현재 단계 · 통화 · 제시가 · PI 번호 · 조건 · 담당자), `crm_deal_items`(거래의 차 — lot_key · VIS · 매입), `crm_deal_events`(단계 · 하위 항목 · 금액 · 날짜 · 근거 메시지 id · 파일 메타데이터 · 담당자 · 시각 · 되돌림 사유). 화면 상태 파일 `deals.json`, Apps Script 요청 `DEAL_CREATE` · `DEAL_STAGE_SET` · `DEAL_NOTE`(지금 버킷 요청 방식). 메시지 분류는 단계를 바꾸지 않고 제안만 합니다. 모든 값은 내부 화면 전용입니다(고객에게 보내는 값 없음).

**사용자 확인(§12).** Q72 거래 단위 · Q73 단계 확정 · Q74 통화 · 금액 · Q75 서류 목록 · Q76 보류 · 취소 · 되돌리기.

### D21. 대화 화면(WhatsApp Web 형) 시안 · GPT 첨부 자료 (사용자 요청, v1.18)

요청(원문 그대로): "1. https://web.whatsapp.com/ whatsapp 유사한 UI시안 생성 요청" · "2. GPT>UI시안 생성 요청 예정. GPT 첨부할 material 목록 생성 요청"

| # | 반영 |
| --- | --- |
| 1 | §3 D20 의 Design 캔버스(https://claude.ai/artifact/3bUNiAGRmvF1P38H54Xxqc)에 새 페이지 **대화 (WhatsApp형)**: PC 1장(메뉴 띠 · 대화 목록 · 대화창 · 고객 · 거래 정보 접기)과 휴대폰 2장(목록 · 대화). WhatsApp Web 의 배치와 쓰임새(목록 + 대화, 말풍선 · 날짜 띠 · 읽음 표시 · 입력 줄)만 빌리고 로고 · 초록색 · 배경 무늬 · 아이콘은 쓰지 않음(다른 회사 제품을 흉내 내지 않음), 색은 G9 CRM 화면 그대로. 말풍선: 받은 메시지(분류 칩 · 미처리 · 거래 단계 제안과 [단계 반영] [처리 완료] [분류 고치기]) · CRM 발송(읽음) · 휴대폰 앱 답장(공존 echo) · 승인 대기(CRM 에서 쓴 글은 [승인 요청] → 승인 뒤 발송, Q24) · 시스템 줄(문의 · 검색 · 승인 · 거래 단계). 24시간 창은 대화 머리와 입력 줄 위에 늘 표시. 가짜 데이터 |
| 2 | [`docs/ui-drafts/gpt-pack/`](docs/ui-drafts/gpt-pack/00_목록.md): `00_목록.md`(첨부할 것 · 첨부하지 말 것 · GPT 설정 · 받을 결과) · `01_brief.md`(의뢰서와 붙여넣을 요청문, 한국어 · 영어) · `02_design_tokens.json`(지금 화면의 밝게 · 어둡게 색 · 글꼴 · 크기 + 시안 색) · `03_screens.md`(화면 명세 · 14단계 · 분류 · 상태 · 용어집) · `04_sample_data.json`(가짜 고객 6 · 대화 · 거래 7). 그림 05 ~ 11 은 사용자가 캔버스에서 내보냄 |

**외부 LLM 으로 디자인할 때의 규칙(Q77).** 보내는 것은 가짜 데이터와 화면 규칙뿐입니다. 보내지 않는 것: PRD · 계약 · 검토 문서 · 벡터북 · AUTO AUCTION ANALYSIS 문서 · `CLAUDE.md`, 지금 CRM 화면 캡처(실제 고객 · 내부 가격), WhatsApp 화면 캡처 · 대화 내보내기, 고객 개인정보, 경매 자료(출품 · VIN/VIS · 차량번호 · 가격 · 사진), 설비 이름 · 주소 · 토큰, 소스 코드. GPT 는 학습 미사용 설정으로 쓰고, 받은 결과는 Claude 가 지금 화면 규칙(승인 뒤 발송 · 내부 값 · 접근성)에 맞춰 옮깁니다.

### D22. GPT 시안 적용 · 대화 · 고객 로그 · 거래 진행의 컨트롤 (사용자 요청, v1.19 — 키트 0.7.0)

요청(원문 그대로): "@G9-CRM-Elegance.html @G9-CRM-Elegance-Pack.zip UI 시안 생성 완료>첨부 완료 / 완료 디자인 적용>컨트롤 생성 요청"

| # | 요청 | 반영 |
| --- | --- | --- |
| 1 | 완료 디자인 적용 | Apps Script 화면(`cloud/apps_script/Index.html`)을 GPT 시안(Simple / Elegance)의 체계로 다시 만듦: PC 는 왼쪽 메뉴 띠(80px) · 위 막대(64px) · 대화는 3칸(목록 · 대화 · 고객 · 거래 정보), 휴대폰(760px 이하)은 아래 탭 막대와 목록 → 대화 두 장. 색은 시안의 중성색 + 파랑(밝게 · 어둡게 둘 다, 위 막대 단추로 고정 가능), 말풍선 4종(받음 · CRM · 휴대폰 앱 · 승인 대기 점선), G9 어시스트 카드, 14칸 단계 막대, 거래 카드 · 보드, 타임라인, 대화 상자. 로고는 사용자가 보낸 검정 · 흰색 원본을 심벌 · 워드마크로 잘라 줄인 PNG 4개(합 약 31 KB) — 새로 그리지 않음. **시안 HTML 은 그대로 쓰지 않음**(Q77): 시안은 `innerHTML` 로 그리고 원본 PNG 2.6 MB 를 품고 있어, 화면은 DOM 으로만 그리고(받은 값은 글자로만 — 시험이 확인) 외부 주소 없이 한 파일 |
| 2 | 컨트롤 생성 | 시안의 단추를 VM 이 처리하는 요청으로 이음(아래 표). 찾기 · 걸러 보기 · 보기 방식 · 기록 종류 · 밝기는 화면 안에서만. 시안의 [템플릿] · [첨부]는 뺌 — 발송기 · 승인된 템플릿이 없음(PRD Q28 · Q71) |

| 화면 | 컨트롤 | 요청 (VM) | 결과 |
| --- | --- | --- | --- |
| 대화 | [처리 완료] · [처리 중] · [다시 미처리] | `MESSAGE_STATE` | 메시지 처리 상태 |
| 대화 | [분류 고치기] (대화 상자) | `MESSAGE_RELABEL` | 분류 — 수신 거부를 더하면 동의 철회로 기록(관리 화면과 같음) |
| 대화 | G9 어시스트 [단계 반영] | `DEAL_STAGE` + `message_id` | 거래 단계 + 근거 메시지는 처리 완료로 |
| 대화 · 거래 진행 | [새 거래] · G9 어시스트 [새 거래] | `DEAL_CREATE` (+ 근거 메시지) | 거래 `D-0001` … (시작 단계 · 통화 · 제시가) |
| 대화 | [승인 요청] | `MESSAGE_DRAFT` | 발송 승인 대기(`kind: draft`, 번호 `draft-<요청>`) — 24시간 창 밖 · 마지막 메시지 뒤 수신 거부면 거절, 승인해도 발송 꺼짐 |
| 대화 | [메모 추가] | `CUSTOMER_NOTE` | 고객 메모(200자) |
| 대화 · 거래 진행 | [다음 단계] · [단계 고르기] | `DEAL_STAGE` | 단계(앞으로 · 되돌리기는 이유 필수) · 7 · 10 에서 입금액 · 입금일(받은 금액에 더함) · 3 에서 재고 · 가격 · 14 에서 서류마다 요청 · 전송 |
| 거래 진행 | [수정] · [다시 진행] | `DEAL_EDIT` | 차량 · 상태(진행 · 보류 · 완료 · 취소) · 통화 · 제시가 · PI 번호 · PI 금액 · 조건 · 다음 할 일 — 바뀐 것만 |
| 발송 승인 · 문의·검색 · 메시지 로그 | (그대로) | `DISPATCH_*` · `INQUIRY_TEST` · `MESSAGE_*` | v0.6 그대로, 디자인만 |

**거래 단계 제안(분류 → 단계, 담당자가 확정 — Q73).** 고객 메시지가 미처리 · 처리 중이고 그 고객의 진행 중 거래가 있을 때: 송금(`fund.transfer`) → 6 송금(6 전) · 7 입금 확인(6 에서 — 은행 확인 뒤) · 9 대금 완납(7 ~ 8) · 10 완납 확인(9 에서), 계약서(`doc.contract`) → 4 계약 요청(4 전), 수출신고필증 · 말소증 요청 → 14 서류 요청(11 부터, 그 서류가 아직 없을 때). 진행 중 거래가 없는 문의(`inquiry.*`) → [새 거래] 제안.

**자동 단계(Q73).** 동기화마다: 1 인쿼리 거래는 그 고객의 경매 검색이 그 단계에 들어온 뒤 저장되면 2 탐색, 3 전 거래는 그 고객에게 차량 제시(출품이 있는 발송 — 직접 쓴 글은 아님)가 승인되면 3 제시(재고 · 가격). 앞으로만 움직이고(담당자가 더 옮겼으면 그대로), 기록의 담당은 `crm:auto`. 문의에서 거래를 자동으로 만들지는 않음(Q78).

**저장(마이그레이션 `007_deals`).** `crm_deals`(번호 `D-0001` 순번 · 고객 · 차량 · 단계 · 상태 · 통화 · 제시가 · PI 번호 · PI 금액 · 받은 금액 · 조건 · 다음 할 일 · 제시 종류 · 서류 · 담당 · 단계 들어온 시각) · `crm_deal_events`(만들기 · 단계 · 수정마다 누가 · 언제 · 이전 → 다음 · 입금액 · 입금일 · 근거 메시지 · 메모 · 바뀐 값) · `crm_customer_notes`. 화면 요청 번호를 함께 남겨, 답을 올리지 못한 요청이 다시 와도 두 번 적용하지 않음. 금액은 내부 값 — 고객 메시지에는 들어가지 않음.

**상태 파일 `state/customers.json`.** 최근 활동 고객 500명(14일 안 메시지 · 문의 · 메모, 진행 · 보류 중이거나 90일 안에 바뀐 거래, 승인 대기 발송): 이름 + 번호 끝 4자리 · 국가 · 언어 · 등록일 · 24시간 창(마지막 WhatsApp 메시지 시각) · 동의 · 메시지 수, 거래 · 거래 기록(거래당 60건) · 메모(고객당 20건) · CRM 이 쓴 메시지(고객당 20건). 메시지 본문은 그대로 `messages.json` 의 가린 사본에서.

**시험.** VM: 거래 만들기 · 단계(제시 종류 · 입금 · 서류 · 되돌리기 · 끝난 거래) · 수정 · 메모 · 한 번만 적용 · 승인 요청(창 · 수신 거부 · 승인 뒤 수신 거부) · 자동 단계 · 요청 검사. 화면(Chromium): 대화(목록 · 걸러 보기 · 말풍선 · 창 · 제안 → 단계 요청 · 승인 요청 · 상태 · 분류 · 메모), 거래 진행(묶음 · 상태 · 보드 · 상세 · 입금 · 되돌리기 거절 · 수정 · 새 거래), 고객 로그(종류별 · 대화 열기), 실제 VM 왕복(새 거래 → 제시 자동 → 입금 확인 → 승인 요청 · 메모 → 발송 승인 카드) — 모두 HTML 주입 없음 · 390px 가로 넘침 없음.

### R11. 검토 결과 — web.whatsapp.com 확인 · Apps Script URL 웹훅 · 진행 순서 고침 (사용자 답, v1.20)

요청(원문 그대로): "Q28: P1(G9 자체 앱)으로 먼저 진행할까요?>whatsApp business계정 가입 완료>URL확인 요청: https://web.whatsapp.com/" · "Q53: 웹훅 도메인으로 쓸 도메인이 있나요?>APP script URL 사용 검토" · "Q71~Q76 기본값: …>확인>ERP연동 예정" · "새 기본값 Q78: …>확인". 전문: [`docs/WHATSAPP_ONBOARDING_REVIEW.md`](docs/WHATSAPP_ONBOARDING_REVIEW.md) 1.1 §7. 조사 4건(Meta · Google · 저장소) · 검증 3건으로 확인했습니다. 검증 때 검색 한도가 끝나, 날짜가 붙은 Meta · Google 사실 일부는 다시 확인하지 못했습니다(문서에 '재확인 못 함').

| # | 사용자 답 | 결과 |
| --- | --- | --- |
| Q28 | P1 진행 · Business 계정 가입 완료 · web.whatsapp.com 확인 요청 | **결정: P1.** https://web.whatsapp.com/ 은 휴대폰 앱의 '연결된 기기' 화면(휴대폰 + 최대 4대)입니다. 번호 연결 · 웹훅을 설정하는 곳이 아니고, CRM 이 쓸 공식 API 도 없습니다. 비공식 자동화 도구(whatsapp-web.js · Baileys 등)는 약관 위반이라 쓰지 않습니다. 공존 연결 순간 연결된 기기가 모두 풀리므로 연결 뒤 다시 연결하고, Windows 용 WhatsApp 앱은 공존 미지원이라 브라우저로 씁니다. 다음 주소: https://business.facebook.com(포트폴리오 · 비즈니스 인증) → https://developers.facebook.com/apps(앱 · Embedded Signup 구성) → https://business.facebook.com/wa/manage/home/(연결 뒤 결제 수단) |
| Q53 | Apps Script URL 사용 검토 | **웹훅으로 쓰지 않습니다.** ① `doPost(e)` 에 요청 헤더가 없어 서명(`X-Hub-Signature-256`)을 확인할 수 없음 — 지금 수신기는 서명 없는 본문을 401 로 거부. ② 응답이 302(googleusercontent)이고 상태 코드를 정할 수 없어, Meta 가 실패로 보고 7일간 다시 보내거나 저장 실패가 200 으로 묻힘. ③ 익명 배포 별도 프로젝트가 필요하고, 익명 요청이 소유자 권한으로 버킷에 씀(VM 은 요청 파일의 `actor` 를 믿음). ④ 할당량이 계정 단위라 같은 계정의 경매 웹 앱 2개(10초마다 버킷 읽기)와 나눠 씀. ⑤ 고객 원문이 개인 Google 계정 · 버킷을 거침. **새 기본값: W2′** |
| Q71~Q76 | 확인 · ERP 연동 예정 | **결정.** Q72~Q76 은 키트 0.7.0 에 이미 그대로 — 코드 변경 없음. Q71 결제 수단은 Meta(WhatsApp) 요금용이라 ERP 와 무관. ERP 는 Q79 로 |
| Q78 | 확인 | **결정.** 키트 0.7.0 그대로 |

**웹훅 기본값 W2′(Q53).** Cloud Run(서울) `*.run.app` 이 받은 요청을 본문 · 헤더 그대로 Direct VPC egress 로 CRM VM 내부 IP 의 caddy 에 넘기고, 서명 확인 · 수신함은 지금 수신기가 그대로 합니다. 도메인 · 고정 IP 가 필요 없고(약 0원, W1 은 연 약 8만 원 — 대부분 고정 IP), CRM VM 은 지금처럼 공개 IP 없이 둡니다. Cloud Run 에는 비밀 값도 원문 저장도 없습니다. Meta 가 run.app 주소를 받는지는 'Verify and save' 로 확인하고, 안 되거나 G9 에 이미 도메인이 있으면 W1(하위 도메인 `wa.<회사 도메인>`, A 레코드 'DNS only').

| 방안 | 서명 확인 | VM 공개 IP | 비용(연) | 판정 |
| --- | --- | --- | --- | --- |
| **W2′** Cloud Run 통과 전달 → VM 내부 IP | 됨(지금 수신기) | 없음 | 약 0원 | **기본값**(키트 0.8.0) |
| W1 도메인 + CRM VM | 됨(지금 수신기) | 있음(443) | 약 8만 원 | 도메인이 있을 때 |
| W2 Cloud Run 수신 → 버킷 → VM | 됨(새 코드) | 없음 | 약 0 ~ 4만 원 | 권하지 않음 — 원문이 버킷을 거침 |
| W3 Apps Script 중계 | **불가** | 없음 | 0 | 쓰지 않음 |

**진행 순서 고침.** §3 R10 의 순서로는 한 번뿐인 이력 동기화를 잃을 수 있었습니다. `cred set wa` 의 전화번호 ID · WABA ID · 토큰은 연결 · 코드 교환 뒤에야 생기고(틀린 ID 면 수신기가 서명된 본문을 200 'ignored' 로 버리고 Meta 는 다시 보내지 않음), 연락처 · 이력은 웹훅으로만 오는데 콜백 URL · 필드 구독 · 앱 구독(`subscribed_apps`)이 동기화 뒤에 있었습니다. 고친 순서: ① Business 앱 평소 사용(가입 완료, 파트너 안내 약 7일) ② 비즈니스 포트폴리오 · 비즈니스 인증(나머지와 함께) ③ CRM 키트 0.8.0 ④ 웹훅 주소 · `cred set wa-hook`(앱 시크릿 · 확인 토큰만 — 확인 전용으로 켜짐, 그 전 502 는 정상) ⑤ 개발자 앱 · 기본 설정(`/privacy`) · Embedded Signup 구성 ⑥ 콜백 URL Verify and save · 필드 6개 구독 ⑦ 개발 모드에서 연결 · 이력 공유 동의(여기서 24시간 시작) ⑧ 코드 교환 · ID · 토큰 저장 · `subscribed_apps`(자동) ⑨ 메시지 1건 도착 확인(안 오면 공개 전환) ⑩ `wa sync` 연락처 → 이력(웹훅이 온 적 없으면 거부) ⑪ 결제 수단(Q71) ⑫ WhatsApp Web 다시 연결 ⑬ 공개 전환. 템플릿 · 발송기는 Q29 확인 뒤.

**CRM 키트 0.8.0 후보(사용자 승인 뒤 — v1.21 에서 만듦, `wa connect-link` 는 `wa connect` 로, §3 D23).** W2′ 배포(전달 컨테이너 · `WEBHOOK_MODE=cloudrun` · VM caddy 내부 포트 · 방화벽 우선순위 800), 수신기 확인 전용 시작(`cred set wa-hook`, ID 없을 때 온 서명된 본문은 수신함에 보관), 공존 연결 페이지(ES v4) · `wa app` · `wa connect-link` · 코드 교환 · `subscribed_apps`, `wa sync` · `wa status`, `smb_app_state_sync` · `account_update` 처리, `/privacy`, 웹훅 전용 DB 역할 `crm_wa_ingest`(수신함 INSERT · SELECT(id)만), 비밀 파일 나누기(웹훅에는 액세스 토큰 없음), cloud/README 10장 다시 씀. 발송기는 그대로 꺼 둠.

**ERP 연동 예정(Q79).** 지금 CRM 은 거래 = PI 한 장(Q72)에 통화 · 제시가 · PI 번호 · PI 금액 · 받은 금액, 단계 기록에 입금 금액 · 입금일 · 근거 메시지를 담고, 입금은 담당자가 확정합니다(은행 자동 확인 없음). ERP 가 붙으면 PI 발행 · 입금 확인 · 서류 · 고객 정보를 어느 쪽이 원본으로 가질지, 동기화 방향과 두 기록을 잇는 키(거래 ID `D-####` 또는 PI 번호), ERP 로 보낼 값의 범위를 정해야 합니다. 답이 오기 전에는 연동을 만들지 않습니다.

### D23. WhatsApp 번호 연결(Cloud Run 중계 · 연결 페이지 · 동기화) · ERP 접속 포인트 (사용자 답, v1.21 — 키트 0.8.0)

요청(원문 그대로): "1. 키트 0.8.0을 만들까요?> 네" · "2. 없습니다.>W2 진행" · "3. Automotive ERP 진행 중에 있음. 구상 예정 임. ERP 접속 포인트만 형성>추후 구현에서 접속 포인트 사용 예정" · "4. 브라우저|앱 2가지 다 사용>브라우저 기반 연동 이용 예정". 설치 · 순서: `cloud/README.md` 10장 · 17장, 검토 문서 `docs/WHATSAPP_ONBOARDING_REVIEW.md` 1.2 §5, ERP 사양 `docs/ERP_INTERFACE.md`.

| # | 답 | 반영 |
| --- | --- | --- |
| 1 | 키트 0.8.0 | 만듦(아래) — 시험 857개 통과, 검토(보안 2 · 정확성 · 운영 · ERP 5관점, 지적마다 반박 검증)에서 확인된 9건 중 8건 고침(1건은 화면 표기 — 다음 Apps Script 판), 고친 뒤 독립 확인(고침 검증 · 빠진 것 찾기)에서 나온 5건도 고침 |
| 2 | 도메인 없음 → W2 | 도메인 없는 Cloud Run 경로 중 §3 R11 의 권장안 **W2′** 로 만듦: Cloud Run `*.run.app` 이 받은 요청을 **바꾸지 않고** CRM VM 내부 IP:8791 로 넘김. 버킷을 거치는 W2 는 고객 원문이 버킷에 남아 쓰지 않음. **Q53 결정** |
| 3 | ERP 접속 포인트만 | 거래 변경 피드 · 연결 키 · 읽기 · 확인 명령 · 계약만 만듦 — 아무것도 보내지 않음. Q79 의 ①~④(제품 · 원본 · 방향 · 보낼 값)는 ERP 구상 뒤 |
| 4 | 브라우저 · 앱 → 브라우저 | 공존 연결 뒤 직원 PC 는 브라우저 WhatsApp Web 만(Windows 앱은 공존 미지원 — 재확인 못 함). **Q80 결정** |

**웹훅 경로(W2′).** `WEBHOOK_MODE=cloudrun` 으로 bootstrap: Cloud Run 서비스 `g9-crm-wa-relay`(서울 · 공개 호출 · caddy 이미지 `caddy:2.11.2-alpine` 을 `reverse-proxy` 로 · Direct VPC egress `private-ranges-only` · 서비스 계정 `g9-crm-relay` 권한 없음 · 최소 0대 · 요청 120초) → 방화벽 `g9-allow-wa-relay`(tcp:8791 ← 서울 서브넷만) → VM caddy `http://:8791` → `/webhooks/whatsapp`(127.0.0.1:8790) · `/connect/*`(127.0.0.1:8792, `wa connect` 동안만) · `/privacy`(파일 하나), 나머지 404. Cloud Run 에는 비밀 값 · 저장이 없고, 그 서비스의 요청 · 출력 로그는 `_Default` 싱크 제외(주소에 확인 토큰 · 1회용 링크가 실림), VM caddy 도 요청 주소를 로그에 남기지 않음. 한 번 켜면 변수 없이 다시 실행해도 유지(`WEBHOOK_MODE=off` 로 끔), 다시 배포할 때는 돌고 있는 이미지를 쓰고 실패해도 돌고 있는 판으로 설치를 계속. 도메인 방식(W1, `WEBHOOK_HOST`)도 같은 세 경로.

**연결 순서(§3 R11 의 고친 순서대로).** ① bootstrap(위) ② Meta 개발자 앱 · Facebook 로그인(비즈니스) 설정(JavaScript SDK 로그인 '예' · SDK 허용 도메인 `https://<run.app 호스트>` · 유효한 OAuth 리디렉션 URI `https://<run.app 호스트>/`(v1.22) · WhatsApp Embedded Signup 구성) → 앱 ID · 앱 시크릿 · 설정 ID ③ `sudo g9crm cred set wa-hook` — 앱 시크릿 · 확인 토큰만, 웹훅이 **'연결 전' 모드**(서명된 본문은 받아 두고, 계정 ID 를 맞추지 않음) ④ `sudo g9crm wa app <앱 ID> <설정 ID>` · `sudo g9crm privacy`(한국어 · 영어 개인정보처리방침) ⑤ Meta 앱: 방침 URL · 콜백 URL 확인 및 저장 · 필드 6개 ⑥ `sudo g9crm wa connect` — 1회용 주소(32바이트, 30분)의 Embedded Signup v4 페이지(공존 `whatsapp_business_app_onboarding`)에서 연결 → VM 이 코드를 바로 토큰으로 교환 → 허용된 WABA · 그 번호인지 Graph 로 확인 → `subscribed_apps` → 계정 ID · 토큰을 root 전용 파일에 저장 → 웹훅 · 수신 서비스 다시 시작(이때부터 24시간) ⑦ 다른 휴대폰에서 시험 메시지 ⑧ `sudo g9crm wa status` ⑨ `sudo g9crm wa sync` — 연락처 → 이력, 연결 뒤 24시간 안 · 이 계정의 웹훅이 한 번이라도 온 뒤 · 종류마다 한 번(어기면 거절, 동시에 돌려도 한 번).

**수신 쪽.** 웹훅은 '연결 전'에는 모양만 보고 서명된 본문을 보관, 연결 뒤에는 그 WABA · 번호의 것만(파트너 `account_update` 는 `waba_info` 로 우리 것인지 — 웹훅 · 수신 서비스 · 동기화 관문이 같은 규칙 `whatsapp/ours.ts`). 수신 서비스는 계정 ID 가 있어야 켜지고 다른 계정의 본문(Meta 대시보드 '테스트' 예시 포함)은 건너뜀. 새 필드: `smb_app_state_sync` — Business 앱 연락처를 `crm_wa_address_book` 에(고객이 이름 없이 오면 그 이름, 늦게 온 옛 변경은 무시) · `account_update` — 이벤트 이름만 `crm_wa_onboarding_events` 에(`wa status` 에 보임).

**최소 권한.** 웹훅 프로세스는 **자기만의 uid**(`DynamicUser` — 같은 uid 의 다른 서비스 환경 변수를 읽지 못함), DB 계정 `crm_wa_ingest`(수신함 `crm_wa_inbox` 에 INSERT · id 읽기만 — 실제 PostgreSQL 로 시험), 앱 시크릿 · 확인 토큰만. 비밀 파일: `wa-hook.env`(웹훅 · `wa connect`) · `wa-ids.env`(웹훅 · 수신 · 명령) · `wa-token.env`(`wa subscribe` · `wa sync` · `wa status` 만). 0.7.0 의 `wa.env` 는 설치가 나눔. 토큰 · 코드 · 앱 시크릿은 화면 · 로그 · DB · 오류 메시지에 나오지 않음(시험으로 확인). `wa connect` 의 결과는 파일 기술자 3 으로만 넘겨 bash 가 받음(터미널이면 거절).

**ERP 접속 포인트(Q79).** 마이그레이션 `009_erp_access`: 거래 기록(`crm_deal_events`) 한 줄마다 커밋 때 지연 트리거가 `crm_erp_outbox` 에 한 줄 — 그 변경이 끝난 뒤의 거래 모습(고객은 `customer_id` 만, 메모 글 · 담당자 · 다음 할 일 제외, 금액은 소수 둘째 자리 문자열). 이미 있던 거래는 마이그레이션 때 한 줄씩. 연결 키 `crm_deals.erp_ref`(한 키는 한 거래). `crm erp feed [--after N]`(JSON 줄, 커서 · 다시 읽기 — 읽는 동안 늦게 커밋되는 변경을 건너뛰지 않게 잠금) · `ack --upto N` · `link` · `unlink` · `status`. 계약 `erp-feed/0.1`(zod + JSON 스키마). ERP → CRM 방향은 없음 — 생기더라도 단계는 담당자가 확정(Q73), ERP 값은 제안으로만.

**저장(마이그레이션).** `008_wa_onboarding`: `crm_wa_onboarding_events`(연결 · 구독 · 동기화 요청 · account_update — Meta ID 만) · `crm_wa_address_book`. `009_erp_access`: `crm_deals.erp_ref` · `crm_erp_outbox` · 함수 `crm_erp_deal_snapshot` · 트리거 `crm_erp_outbox_capture`.

**시험.** 857개(키트 0.7.0 의 725 → +132): 웹훅 두 모드 · 파트너 알림 · 수신 서비스 걸러 내기 · 연락처 순서 · 이름 대신 · 동기화 관문(24시간 · 한 번 · 웹훅 도착 · 동시 실행, 실제 PostgreSQL) · Graph 호출(가짜 Graph — 교환 · debug_token · 번호 · 구독 · 동기화, 비밀이 오류에 안 나옴) · 연결 페이지(CSP nonce · Origin · 크기 · 3번 실패 · 시간 초과 · 결과 fd · Chromium 으로 페이지) · 개인정보처리방침 · ERP 피드(트리거 · 커서 · 확인 · 연결 · 빼기 · 이전 거래 · 개인정보 없음 · 실제 PostgreSQL 잠금) · 스크립트(bash -n · shellcheck · caddy validate · 실제 caddy 로 중계 템플릿 · systemd-analyze · 실제 PostgreSQL 로 `crm_wa_ingest` 권한 · 가짜 gcloud 로 bootstrap 모드 유지 · 끄기 · 배포 실패). **못 한 것:** 실제 Meta 연결과 Cloud Run 배포 — 사용자 프로젝트 · 앱이 필요해 첫 연결 때 확인(Meta 가 run.app 주소를 받는지는 '확인 및 저장'이 시험).

**v1.22 보충 — Meta 개발자 앱 설정(키트 0.8.1).** 사용자가 개발자 계정에 가입 · 로그인한 뒤 붙인 Meta 문서(*Facebook Login for the Web with the JavaScript SDK*)를 연결 페이지와 맞춰 봄.

| 문서 항목 | 연결 페이지 · 키트 |
| --- | --- |
| SDK 불러오기 · `FB.init({appId, version})` | 그대로 함(`connect.facebook.net/en_US/sdk.js`, nonce · CSP). `cookie` · `xfbml` 로그인 버튼은 쓰지 않음 |
| `FB.login(cb, {scope: 'public_profile,email'})` · `/me` · `FB.getLoginStatus` · `FB.logout` | 쓰지 않음 — Facebook 로그인(비즈니스)의 **구성 ID**(`config_id`) · `response_type: code` · 공존 `featureType` 으로 Embedded Signup 을 엶. 받은 코드는 VM 이 토큰으로 바꿈 |
| 'JavaScript SDK로 로그인' · 'JavaScript SDK 허용 도메인' · https 만 | 0.8.0 에 있었음(run.app 은 https) |
| '유효한 OAuth 리디렉션 URI' | **0.8.0 에 빠져 있었음** — Embedded Signup 구현 안내: 연결을 연 페이지의 도메인이 허용 도메인과 리디렉션 URI **둘 다**에 있어야 WABA ID · 번호 ID · 코드를 돌려줌. 0.8.1 에서 README 10장 2번 · bootstrap 끝 안내 · 연결 페이지의 '창이 바로 닫혔다면' 안내에 `https://<run.app 호스트>/` 를 넣음 |
| 외부 사용자에게는 고급 `public_profile` 필요 | 해당 없음 — 연결하는 사람은 앱 역할(관리자)이 있는 G9 계정. 개발 모드에서는 앱 역할이 있는 계정만 로그인된다는 안내를 더함 |
| 최신 Graph v25.0 | 키트는 v24.0(지원 기간 안 — 그대로) |

이 세션에서는 Meta 개발자 사이트에 닿지 못해(네트워크 정책) 화면 문구는 검색 결과의 Meta 안내로 확인함 — 실제 메뉴 이름은 판에 따라 다를 수 있음.

**v1.23 보충 — PC 의 PowerShell 에서 설치(키트 0.8.2).** 요청 "0.8.x를 WEBHOOK_MODE=cloudrun>powershell 설치 실행 프롬프트 생성 요청". bootstrap 은 jq · bash 가 있는 Cloud Shell 에서 돌아야 하므로(PC 에서 직접 돌리지 않음), PC 스크립트는 Cloud Shell 을 원격으로 씁니다.

| 결정 | 내용 |
| --- | --- |
| 경로 | `gcloud config get-value account` · `gcloud projects describe <프로젝트>`(로그인 만료 · 다른 계정이면 여기서 멈춤) → `gcloud cloud-shell scp`(키트 · `g9crm-install-run.sh`) → `gcloud cloud-shell ssh --authorize-session --command=bash g9crm-install-run.sh run`. 명령 줄에는 따옴표 · `&` · `%` · 괄호가 없는 짧은 문장만 넘김(gcloud.cmd 를 거치는 Windows 인자 처리 문제를 피함) — 값은 실행 파일 안에 좁은 형식 검사를 거친 작은따옴표 값으로 |
| 성공 판정 | 실행 파일의 마지막 줄 `G9CRM-RESULT 0\|1 [WARN=n]` 만 믿음: bootstrap 이 0 으로 끝나고 `== 완료 — v<버전> crm-ok mq-ok` 가 있을 때만 0(`!!` 줄은 경고 수), 결과 줄이 없으면(연결 끊김 · 실행 파일 없음) '결과를 받지 못함' + `-Watch` 안내. 실행 파일은 실패를 모두 종료 코드 1 로 냄(plink 경로에서도 실패가 보이게) |
| 끊김 | bootstrap 을 `setsid nohup` 으로 Cloud Shell 안에서 돌리고 PC 는 로그만 따라감 — 창을 닫거나 연결이 끊겨도 계속(보통 10~20분, `--authorize-session` 의 로그인은 PC 가 붙어 있는 동안만 연장되므로 30분 안에 `-Watch`). 돌고 있으면 두 번째 실행은 따라가기만 — 그 사이 다른 키트 · 옵션을 올렸으면 '아직 적용되지 않음'으로 알림(시작한 설치의 실행 파일 해시를 기록). 실행 파일은 마지막 줄 하나에서 끝나므로 설치 중에 새로 올린 파일이 돌고 있는 bash 에 섞이지 않음. pid 파일은 정확히 `bash <실행 파일> inner` 일 때만 믿음 |
| 확인 | PC 에서 SHA-256(`-ExpectedSha256` 앞 8자 이상) → Cloud Shell 에서 같은 SHA-256 · 키트 안 VERSION = 파일 이름 버전 |
| 대체 | gcloud 가 없거나 자동 연결이 안 되면 `-Manual`: SHA-256 확인을 앞에 붙인 한 줄을 클립보드로 · Cloud Shell 과 키트 폴더를 엶 |
| 비밀 | 비밀번호 · 토큰을 묻지 않고 저장하지 않음. gcloud 로그인(`gcloud auth login`)은 사용자가 브라우저에서 |
| 파일 | UTF-8 BOM 하나 · CRLF(Windows PowerShell 5.1 이 한글을 바르게 읽음), `.gitattributes` `*.ps1 -text`. PowerShell 은 한글을 변수 이름 글자로 읽으므로 `$($n)건` 처럼 씀(시험이 막음) |
| 사용자 쪽 | 안내 명령은 `powershell -NoProfile -ExecutionPolicy Bypass -File …`, PowerShell 의 gcloud 는 `gcloud.cmd`(SDK 의 `gcloud.ps1` 은 실행 정책에 막힘), Y/N 은 한글 자판(ㅛ · ㅜ)도 받음, 다시 실행 명령은 전체 경로로 보여 줌, 임시 폴더는 올린 직후 지움, SHA-256 이 다르면 그 파일을 지우고 다시 받으라고(브라우저의 '(1)' 이름) |

실제 Windows · Cloud Shell 에서는 시험하지 못함 — PowerShell 7(리눅스) · 가짜 gcloud · 가짜 Cloud Shell 홈으로 시험했고, Windows 쪽 `gcloud cloud-shell`(PuTTY 도구 사용)이 안 되면 `-Manual` 이 같은 설치를 함.


### R12. 검토 결과 — Telegram(웹 · 웹훅) 채널 (사용자 요청, v1.24)

요청(원문 그대로): "whatapp이 아닌 telegram web 버전과  webhook 진행 검토 요청". 자세한 내용 · 출처: `docs/TELEGRAM_CHANNEL_REVIEW.md` 1.0.

**배경 — WhatsApp 공존 연결 실제 시험(2026-10-14).** 키트 0.8.x 설치 · Cloud Run 중계 · `cred set wa-hook`(중계 주소가 403 — 정상) · `wa app` · `privacy` · Meta 앱 설정까지 끝난 뒤, 연결 페이지에서 번호를 넣자 Meta 가 "파트너 앱에 온보딩에 필요한 고급 WhatsApp Business 관리 및 메시지 권한이 부족합니다. 앱 검수 절차를 통해 이 권한을 요청하세요."(#2655111)로 막음. 우리 앱에 `whatsapp_business_management` · `whatsapp_business_messaging` 고급 액세스가 없음 → 공존은 앱 검수 + 비즈니스 인증(Q28 의 P2) 또는 파트너(P3) 뒤에만 됨. 연결이 끝나지 않아 VM 에 저장된 값 · 시작된 24시간은 없음. (JSSDK 허용 도메인 칸은 경로 없이 `https://<중계 호스트>` 만 받음 — 처음에 `/privacy` 를 넣어 'JSSDK 호스트 도메인 URL에는 쿼리, 경로 또는 프래그먼트 정보를 포함할 수 없습니다' 오류.)

| 질문 | 검토 결과 |
| --- | --- |
| Telegram Web 으로 할 수 있나 | Telegram Web 자체에는 API 가 없음. 공식 길은 Bot API. 화면 긁기 · 직원 계정 MTProto 로그인(사용자 봇)은 쓰지 않음(계정 탈취 · 영구 차단 위험) |
| 직원 Telegram Web + CRM 웹훅 | **Telegram Business 챗봇 연결**(Bot API 7.2+): 회사 Telegram 계정에 CRM 봇을 연결하면 그 계정 1:1 대화의 받은 메시지 · 직원이 보낸 메시지 · 수정 · 삭제가 `business_*` 업데이트로 옴 — WhatsApp 공존에 해당. 심사 없음, Premium 은 10.0(2026-05-08)부터 불필요(공식 원문 미확인). 제약: 연결 전 이력 없음 · 1:1 만 · 봇이 대신 보내는 것은 고객이 24시간 안에 보낸 대화만 · 계정 공유 시 직원 구분 없음 · 받지 못한 업데이트 24시간 · 파일 20MB |
| 웹훅 | 지금 Cloud Run 중계 그대로 — VM caddy 에 `/webhooks/telegram`(→ 새 수신기) 한 경로, Cloud Run 재배포 없음. 인증은 `X-Telegram-Bot-Api-Secret-Token` 헤더(HMAC 서명 없음), 수신기는 봇 토큰 없이. 대안: 롱 폴링(들어오는 경로 없음, 수신 프로세스가 토큰 보유) |
| 시장 | 수출 상위 키르기스 · 카자흐 · 중동 · 아프리카 · 남미는 WhatsApp 우세, Telegram 우세는 우즈벡 · 러시아(두 메신저 모두 차단 · 제한 보도) → **대신보다 추가** 권장 |
| CRM 코드 | 공통 메시지 로그 · 분류 · 문의 · 승인 그대로. 새로: 웹훅 수신기 · Update 해석 · 고객 식별(`tg_user_id`) · 발송기(첫 발송기). 고칠 것: 식별자 종류 CHECK · 초안 정리의 `whatsapp` 고정값 · 채널별 발송 정책 · 화면 표기 · 개인정보처리방침. 키트 0.9.0(수신) → 0.9.1(발송) |
| 보안 | 새 봇 · 새 토큰 필수(경매 분석 알림 봇과 공유 금지 — getUpdates 충돌 · 오토벨 세션 링크 유입), 토큰은 VM `sudo g9crm cred set telegram` 으로만, 봇 권한은 처음엔 받기만, 허용 계정 user id 만 받음, /privacy 에 Telegram 절 |

권장: Q81 WhatsApp 앱 검수 계속 · Q82 Telegram 은 추가 채널 · Q83 Business 챗봇 연결 · Q84 회사 전용 계정 · Q85 웹훅(지금 중계), 수신 먼저. 결정 전에는 만들지 않음.

### D24. Q81~Q86 결정 · Telegram 수신 — 회사 계정 챗봇 연결 · 지금 중계 웹훅 (사용자 답, v1.25 — 키트 0.9.0)

사용자 답(원문 그대로 기록, 회사 번호는 가림): "1. 진행 예정>현재 단계: 메타 비지니스 인증 절차 진행 중" · "2. 추가: 권장 수용" · "3. 회사 계정에 봇 연결>웹훅>CRM어플 응대: 검토 요청(현재 WhatsApp 방식 동일)" · "4. 현재 메타 등록번호 +82 10…5991 동일 적용, 기존 봇 사용>봇 이름: g9yangs" · "5. 웹훅(현재 WhatsApp 메서드 인스턴스 적용), 받기 먼저" · "6. 고려대상 아님. 참조 사항. 실제 연락처 상 바이어와 통신용 * 국가별 메신저 사용 현황은 현재 개발에서 고려 대상은 아님." · "7. 검토요청: Telegram으로 갈 때 제약: 24시간 안에 메시지를 보낸 대화뿐 * 보완방안: 고객 입력 메세지.데이터>웹훅>CRM앱>GCP저장소 * 참고사항: Telegram Business 계정 연간 구독 신청 완료". 검토 2건(3 · 7)의 자세한 내용: `docs/TELEGRAM_CHANNEL_REVIEW.md` 1.1 의 10장.

| # | 결정 | 반영 |
| --- | --- | --- |
| Q81 | WhatsApp 공존은 P2 로 계속 — 지금 Meta 비즈니스 인증 단계 | 인증 → 앱 검수(고급 액세스 `whatsapp_business_management` · `whatsapp_business_messaging`) → `sudo g9crm wa connect` 다시. 그동안 0.8.x WhatsApp 수신기는 '연결 전' 모드 그대로 |
| Q82 | Telegram 은 WhatsApp 의 **추가** 채널 | 메시지 로그 · 고객 · 문의 · 승인은 공통, 채널 표기만 나눔(`channel = "telegram"`) |
| Q83 | (B) 회사 Telegram 계정에 봇 연결 → 웹훅 → CRM 앱 응대 — WhatsApp 공존과 같은 방식 | 검토(아래 ③): 같은 구조로 됨. 0.9.0 은 받은 · 직원이 보낸 · 수정 · 삭제 미러와 CRM 앱 표시 · 분류 · 문의, 답장은 Telegram Web/앱에서. 0.9.1 에 승인한 초안을 봇이 회사 계정 이름으로 보냄(24시간 안) |
| Q84 | Telegram 계정은 Meta 등록 번호와 같은 회사 번호, 봇은 기존 봇 "g9yangs" | **확인 필요**: 이 봇이 경매 분석 시스템(g9-collector)의 알림 봇(`sudo g9 cred set telegram` — "[G9 클라우드] …" 알림 · 오토벨 [출품리스트] 주소 받기)이면 쓰면 안 됨 — 웹훅을 걸면 그쪽 getUpdates 가 멈추고 오토벨 주소가 CRM 으로 들어옴 → 그때는 다른 프로그램이 쓰지 않는 봇(없으면 @BotFather 에서 하나 더). 다른 프로그램이 쓰지 않는 봇이면 "g9yangs" 를 그대로 써도 됨(Business Mode 켜기). `cred set telegram` 이 **저장하기 전에** 그 토큰의 봇(@사용자명 · 표시 이름 · Business Mode · 웹훅 상태)을 보여 주고 — 웹훅이 없는 봇이면 getUpdates 로 그 봇을 쓰는 프로그램이 멈춘다고 경고 — 'yes' 확인을 받음(토큰이 맞지 않거나 'yes' 가 아니면 저장하지 않음) |
| Q85 | 웹훅은 지금 WhatsApp 중계(Cloud Run `g9-crm-wa-relay` → VM caddy :8791)를 그대로, 받기 먼저 | 키트 0.9.0: `/webhooks/telegram` → 127.0.0.1:8793 수신기, Cloud Run 재배포 · 새 GCP 자원 없음. 발송은 0.9.1 |
| Q86 | 국가별 메신저 분포는 개발 고려 대상 아님(참고 사항 — 실제 연락처의 바이어와 통신용) | 시장 비중 판단 없이 두 채널을 같이 받음 |

**③ 검토 — "회사 계정에 봇 연결 > 웹훅 > CRM 앱 응대"(WhatsApp 방식과 같은가).** 같습니다. 고객은 회사 Telegram 계정에 평소처럼 쓰고, 직원은 Telegram Web · 앱에서 답하며, 연결한 봇이 그 계정의 1:1 대화를 `business_message` 로 웹훅에 보냄 → 지금 중계 → VM 수신함 → 작업(worker) → 공통 메시지 로그 · 분류 · 문의 묶음 → Apps Script CRM 화면. WhatsApp 공존과 다른 점: 연결 전 이력 없음(WhatsApp 은 180일 동기화) · 고객 식별은 Telegram user id(전화번호 없음 — 고객이 연락처를 공유할 때만, WhatsApp 고객과는 '병합 후보'만) · 수정 · 삭제도 옴 · 24시간 밖 유료 템플릿이 없음(직원이 직접) · 심사 없음 · 봇 권한은 계정 주인이 연결할 때 고름(처음엔 모두 끔). 아무나 자기 계정에 이 봇을 연결할 수 있으므로 CRM 은 `sudo g9crm tg allow <사용자 ID>` 로 허용한 회사 계정의 대화만 기록하고(사용자 ID 는 `tg status` 에 나옴 — ID 없이 `tg allow` 는 아무것도 허용하지 않고 허용 대기 계정과 그 명령만 보여 줌), 아직 허용하지 않은 계정의 메시지는 보류했다가(7일) 허용하면 처리합니다. 허용한 계정의 메시지는 연결 상태와 상관없이 바로 처리합니다.

**⑦ 검토 — 24시간 제약과 보완 방안.** 24시간은 **봇이 회사 계정 이름으로 보내는 것**(`can_reply` — 고객이 24시간 안에 메시지를 보낸 대화)에만 걸리고, **받기에는 없습니다** — 연결한 대화의 고객 메시지와 직원 답장은 시간과 상관없이 모두 웹훅으로 옵니다. 제안하신 보완 "고객 입력 메시지 · 데이터 > 웹훅 > CRM 앱 > GCP 저장소"가 곧 키트 0.9.0 의 수신 구조입니다: 메시지는 GCP VM 의 CRM 데이터베이스(PostgreSQL)에, 첨부 파일(20MB 이하)은 CRM 버킷(Google Cloud 서울) `media/telegram/` 에 받자마자 저장(파일 주소에 봇 토큰이 들어 있어 VM 이 받아 옮김). 남는 제약과 대응: ① 24시간이 지난 대화에 보내기 → 직원이 Telegram Web · 앱에서 직접(그 메시지도 CRM 에 미러) · 고객이 다시 쓰면 24시간이 다시 열림 · 0.9.1 에서 창 밖 초안은 '복사해서 Telegram Web 에 붙여넣기' ② **또 하나의 24시간** — Telegram 은 전달하지 못한 웹훅 업데이트를 24시간만 보관 → VM · 중계가 하루 넘게 멈추면 그 사이 메시지는 CRM 에 안 들어옴(Telegram 앱에는 남음) → `sudo g9crm status` 의 Telegram 줄(대기 · 마지막 오류)로 확인 ③ 20MB 넘는 파일은 클라우드 Bot API 로 받을 수 없음(직원이 Telegram 에서 저장, 필요하면 나중에 자체 Bot API 서버) ④ 비밀 대화 · 그룹은 대상 아님. Telegram Business 연간 구독: 챗봇 연결 메뉴 확인에 도움이 되고, 회사 계정의 인사 · 부재 · 예약 메시지는 Telegram 이 보내며 CRM 에 회사 쪽 답장 'Telegram (자동 · 예약)'으로 남습니다(고객 계정이 자동으로 보낸 것은 '자동 응답' 표시 — 완료로 저장, 문의가 되지 않음).

**키트 0.9.0(수신).** 수신기 `g9-crm-tg-webhook`(127.0.0.1:8793, `X-Telegram-Bot-Api-Secret-Token` 확인, 전용 DB 역할 `crm_tg_ingest` 는 수신함 INSERT 만, 봇 토큰 없음) · 작업 `g9-crm-tg-worker`(연결 · 허용 계정 · 고객 `CTG-…` · 메시지 · 수정 · 삭제 · 첨부 저장 · 채널별 문의 초안) · 마이그레이션 `010_telegram` · `sudo g9crm cred set telegram`(토큰은 화면에 안 보임, 저장하기 전에 그 봇을 보여 주고 'yes', 웹훅 비밀은 VM 이 만듦) · `tg webhook | status | allow <사용자 ID> | deny <사용자 ID> | media-retry` · 화면(Telegram 표시 · 수정됨 · 삭제됨 · 회사 쪽 답장 'Telegram (직원)' · 'Telegram (자동 · 예약)' · 'Telegram (봇)' · 고객 계정의 '자동 응답' · Telegram 고객의 보내기 칸은 꺼짐) · /privacy 의 Telegram 절. `TG_SEND_ENABLED=true` 는 거절, 봇이 메시지를 보내는 코드 없음.

**출시 전 검토 반영(키트 0.9.0, 2026-10-15 — 두 번).** ① 허용은 사용자 ID 로만: ID 없는 `tg allow` 는 허용 대기 계정(@사용자 이름 · 이름 · 사용자 ID)과 그 `tg allow <ID>` · `tg deny <ID>` 명령만 보여 주고 끝남(종료 코드 2) — 허용 · 거부는 결정을 먼저 저장한 뒤 보류분을 처리 · 삭제. ② 보류는 아직 허용하지 않은 계정의 것만(7일) — 허용한 계정의 업데이트는 저장된 연결 상태와 상관없이 처리, 작업은 처리할 때마다(그리고 보류한 직후) 결정이 난 계정의 보류분을 정리. 처음 보는 연결을 Telegram 에 묻다 일시 장애(연결 · 과부하 · 요청 제한 · 토큰 거절)면 시도 횟수를 세지 않고 미룸(7일 넘으면 '처리 못 함', 본문은 허용한 계정의 것만 남김), Telegram 이 모른다고 답한 연결은 보류. ③ 미룬 업데이트는 저마다 따로 다시 시도되므로 삭제가 메시지보다 먼저 올 수 있음 → 찾지 못한 메시지의 삭제는 표시(`crm_tg_deleted`, 8일)로 남기고, 그 메시지는 처음부터 '삭제됨'으로 기록(문의 안 됨). ④ 첨부: 일시 장애(Bot API · 버킷이 닿지 않음 · 과부하 · 요청 제한 · 자격 거절, Telegram 의 400 "… file is temporarily unavailable", 전송이 끊김)는 시도 횟수에 넣지 않고 7일까지 다시, 파일 자체 오류는 5번(`hard_attempts`) — 실패한 것은 `sudo g9crm tg media-retry`. 저장 형식은 허용 목록의 구체적인 형식만(새 Office 문서는 `.docx` · `.xlsx` · `.pptx` 세 가지만, `+xml` 같은 형식 없음), 그 밖은 `application/octet-stream`. 첨부를 바꾼 수정은 새 파일을 받고 옛 첨부를 이전 판에 남김. ⑤ 자동 메시지(`is_from_offline` → `data.automatic`): 회사 쪽은 'Telegram (자동 · 예약)', 봇이 보낸 것(`data.by_bot`)은 'Telegram (봇)', 고객 계정의 것은 '자동 응답' — 분류만, 완료로 저장 · 문의 · 언어 판별에 쓰지 않음. ⑥ `cred set telegram` 은 저장하기 전에 봇을 확인(`crm tg-botinfo` — 입력한 토큰은 그 실행의 환경으로만). ⑦ 공개 주소가 바뀌면(도메인 ↔ 중계 · 중계를 다시 만듦) 설치가 웹훅을 새 주소로 다시 등록(`tg-setwebhook --previous-url` — 이 CRM 의 전 주소에 걸린 웹훅만 바꿈), 성공할 때까지 바뀐 주소를 기억해 다음 실행마다 다시 시도하고 실패하면 `!!` 줄. bootstrap 요약은 토큰 · 비밀 값이 '있음'만 말함(등록 여부는 `sudo g9crm status`). ⑧ Claude 문의 해석기에는 고객의 알려진 이름(저장한 이름 · WhatsApp 프로필 · Telegram 이름 · @사용자 이름)을 가린 사본 — 이름 가운데 차량 제조사 · 차종 · 별칭 낱말은 그대로(화면 · 라벨링 내보내기와 같은 규칙 하나, `privacy.ts` `maskNameWords`). /privacy 의 AI 문장은 넘치게 말하지 않게: 고객 이름과 **알아볼 수 있는** 연락처(이메일 · 메신저 아이디 · '+' 와 국가 번호로 쓰거나 앞에 'tel' 을 붙인 전화번호 등)를 가리고, 알아보지 못한 연락처(숫자만 쓴 전화번호 등)는 쓴 그대로 갈 수 있으며, 이름 가운데 차량 제조사 · 차종 낱말은 그대로 둔다고 적음. 고친 메시지의 이전 판(최근 10개) · 지운 메시지도 표시와 함께 보관한다고 적음. ⑨ PC 설치 프로그램은 Telegram 다음 할 일을 0.9 키트일 때만 보임.

**키트 0.9.1(연결 고침, v1.26).** 0.9.0 설치 뒤 `sudo g9crm cred set telegram` 이 "봇 확인(getMe) 실패: … 닿지 못했습니다(getMe · TypeError)" 로 멈춤. VM 의 다른 바깥 연결(설치 때 nodejs.org · apt)은 Cloud NAT 로 되므로 네트워크가 아니라 Node.js 의 연결 방식이 원인: 이름에 IPv4 · IPv6 주소가 함께 오면 주소마다 250ms 만 시도하고 넘어가는데(autoSelectFamily), VM 에는 IPv6 경로가 없고 유럽의 api.telegram.org 는 서울에서 TCP 연결에 그보다 오래 걸릴 수 있음. 고침: ① `crm` 의 모든 명령 · 서비스가 시작할 때 IPv4 먼저 · 주소당 5초(`packages/agent/src/net-defaults.ts` — 바깥에서 더 길게 정한 값은 그대로) ② Bot API 실패 메시지에 원인 코드(`ETIMEDOUT/ENETUNREACH` 등 — 메시지 · 주소 · 토큰은 안 보임) ③ 토큰을 쓰는 명령(봇 확인 · 웹훅 등록 · 끄기 · 상태)은 응답 없는 호출만 1.5초 · 3초 뒤 두 번 더(읽기 · 같은 값 다시 설정이라 반복해도 안전 — 작업은 원래의 미루기 · 다시 시도) ④ 안내에 토큰 없는 확인 `curl -sI https://api.telegram.org`. 시험: 실제 소켓으로 재현(느린 IPv4 연결 + 닿지 않는 IPv6 — 0.9.0 설정은 실패, 0.9.1 은 응답). 경매 분석(g9-collector)의 '텔레그램 연결 실패: fetch failed'(v7.11.11 에서 다시 시도로 덮음)도 같은 원인으로 보임 — 그쪽 저장소의 일. Telegram 발송기는 0.9.2.

### R13. 검토 결과 — 바이어 연동: ERP(재고 관리 대장)의 바이어 정보 · 계약 · 대차와 Telegram 연락처 · 대화 탭 (사용자 요청, v1.27)

요청(원문 그대로): "1. 첨부 파일 확인 요청>CRM 바이어 탭>바이어 정보\|계약 내역\|대차 내역>정보 연동 검토" · "2. Telegram 친구 목록과 바이어 정보 연동>'고객을 고르세요' 탭에서 바이어 대화 기능 활성화". 자세한 내용: `docs/BUYER_LINK_REVIEW.md` 1.0(첨부 HTML 은 실제 거래 자료가 있어 저장소에 넣지 않음 — 구조 · 칸 · 건수만 기록).

| 질문 | 검토 결과 |
| --- | --- |
| 첨부 파일은 무엇인가 | Q79 의 'ERP' 에 해당하는 **브라우저 단일 HTML 앱**(재고 원장 · 재무 · CRM · 이력 · 일 마감). 서버 · API 없음 — 자료는 그 PC 브라우저 저장소, 원장 JSON(`{"app":"g9-ledger","version":2,"state":…}`)으로 자동 저장 · 복원 · PC 동기화 클라우드 폴더(`재고관리대장_원장.json`). 첨부 기준 차량 316 · 계약 310 · 바이어 코드 79(표준 61) · 국가 21 · 원가 전표 1,655 |
| 바이어 탭의 세 칸 | 바이어 정보(코드 = 국적 ISO 두 글자 + "." + 영문 대문자 이름 · 전화 · 이메일 · 메신저 · 별칭) · 계약 내역(차량 단위, 계약서 번호 `G9_계약일-순번`, P/I → 첫 입금 때 정식 계약 01차, 진행 · 완납 · 수출대기 · 종결) · 대차 내역(차변 = 계약 청구 · 출금, 대변 = 입금 전표 + 기성금, 잔액 = 누적 미수). 주소록 매칭 기능(확정 74건)도 있음 — 이 매칭 결과가 앱 코드에 상수로 들어 있어 파일 자체가 바이어 연락처를 담음 |
| CRM 과 겹치는 것 | 거래 `D-####` 의 PI · 받은 금액 · 단계 7(입금 확인) · 10(완납 확인) · 13(출고) · 14(서류)가 ERP 의 계약 · 입금 전표 · 출고 · 말소와 겹침 — 같은 입금을 두 곳에 적게 됨 |
| 연동 설계(권장) | **원본은 ERP, CRM 은 읽기 전용 거울.** ERP 원장 JSON 에서 바이어 · 계약 · 대차만 Apps Script 가 뽑아 버킷으로(원가 · 이익 · 거래처 · 차량번호 · 메모는 버림). 바이어 ↔ 고객: WhatsApp 은 전화번호로 자동, Telegram 은 연락처 매칭 · 손 연결. 계약 ↔ 거래: 계약서 번호를 `erp_ref`(0.8.0) 로 제안. 입금 · 출고 · 서류 → 단계 7~14 **제안**(담당자 확정, Q73) |
| Telegram 친구 목록 | Business 챗봇은 회사 계정의 **연락처 · 대화 목록을 읽지 못하고**, 상대 전화번호도 모르며, 고객이 24시간 안에 보낸 대화에만 보냄(먼저 말 걸기 불가). 사용자 계정 세션(MTProto)은 회사 계정 전체를 VM 이 쥐는 일이라 권장하지 않음(R12 와 같음). 길: Telegram Desktop '데이터 내보내기'의 연락처 목록(JSON)을 화면에 올려 전화(확정) · 이름(검토)으로 바이어와 맞춤 + 화면의 '바이어 연결' |
| '고객을 고르세요'(대화 탭) | 지금은 최근 활동이 있는 고객만 목록에 나옴. 제안: [대화 \| 바이어] 전환 — 바이어 = ERP 바이어 전체, 고르면 이어진 고객들의 대화를 합쳐 보이고 오른쪽에 바이어 칸(정보 · 계약 · 대차). **[대화 시작]** = [Telegram 에서 열기](t.me/사용자이름 · t.me/+번호 · Telegram Web 의 그 대화) · [WhatsApp 에서 열기](wa.me/번호) — 회사 계정 메신저에서 보낸 것은 Telegram 이면 바로 CRM 에 'Telegram (직원)'. CRM 에서 보내기는 Telegram 0.9.2(24시간 안). 링크에는 전체 번호 · ID 가 필요 — 지금은 화면에 끝 4자리만 |
| 만드는 순서 | 0.9.2: Telegram 발송 + 지금 고객의 대화 시작 링크 → 0.10.0: ERP 바이어 거울 · 바이어 연결 · Telegram 연락처 불러오기 · 대화 탭 '바이어' 목록 · 바이어 칸 · 계약 ↔ 거래 제안 |

확인 사항 Q88~Q95(§12). 결정 전에는 만들지 않음. **v1.28: 결정 — §3 D25(키트 0.10.0).**

### D25. Q88~Q95 결정 · 바이어 연동 — ERP 일 마감 원장(Google Drive) · 회사 Telegram 계정 세션(MTProto) · 대화 탭 '바이어' (사용자 답, v1.28 — 키트 0.10.0)

사용자 답(원문 그대로, 드라이브 계정 주소는 가림): "Q.88>1차 Google Drive 'G:\…(회사 Workspace 계정)'에 있는 원장 파일 자동 읽기(일 마감 원장 업데이트|파일명: 재고관리대장_원장_마감_20261015)>2차 ERP 연결 시 자동 연동" · "Q89>ERP원본, CRM 읽기 전용" · "Q90>CRM 문서 4.3 표 인용" · "Q91> ERP 바이어와 연결된 고객만 전체 표시" · "Q92>MTProto" · "Q93>ERP바이어 전체(국가별/텍스트 차순 정렬(오름|내림)|계약 내역별(최신순|금액순|장기 재고)" · "Q94>1차 자동 제안만, 확정은 담당자>2치 ERP 연결 시: ERP 확정 거래.계약.입금.출고.서류 자동 연동" · "Q95>한번에" · "2차 ERP 연동 사항은 현재 확정 사항은 아니며, 추후 잠정 진행 예정".

| # | 결정 | 반영(키트 0.10.0) |
| --- | --- | --- |
| Q88 | 1차: Google Drive 의 일 마감 원장(`재고관리대장_원장_마감_YYYYMMDD.json`)을 자동으로 읽음 · 2차(ERP 연결 시 자동 연동)는 확정 아님 | VM 이 30분마다 그 폴더에서 이름의 날짜가 가장 늦은 마감 원장을 찾아, 바뀌었으면(파일 · 내용 지문) 바이어 · 계약 · 대차만 뽑아 CRM 거울에 한 번에 바꿔 넣음. 폴더는 회사 Workspace 계정에 있고 CRM 은 다른 계정의 GCP 프로젝트 → 폴더를 CRM 전용 서비스 계정 `g9-crm-drive@<프로젝트>.iam.gserviceaccount.com` 에 '뷰어'로 공유(키 파일 없음 — VM 이 IAM Credentials 로 15분짜리 읽기 전용 토큰을 받음). 2차는 만들지 않음 |
| Q89 | ERP 가 원본, CRM 은 읽기 전용 | 화면에 ERP 자료를 고치는 단추 없음. 불러오기가 실패하면 이전 거울을 그대로 둠 |
| Q90 | 들일 범위는 검토 문서 4.3 표 그대로 | 바이어(코드 · 국적 · 이름 · 전화 · 이메일 · 메신저 · 별칭) · 계약(계약서 번호 · 계약일 · 차종 · 연식 · VIN 끝 6자리 · 금액 · 받은 금액 · 상태 · 완납일 · 출고일 · 문서 P/I · 정식 n차) · 대차(청구 · 입금 · 미수 합계, 최근 입금일, 계약별 미수 — 행 단위 원장 없음). 들이지 않음: 매출이익 · 원가 · 전표 금액 · 거래처 · 차량번호 · 매입 담당 · 메모 · 계약서 파일 · VIN 전체. 원장 파일 자체는 디스크 · 버킷에 남기지 않음(메모리에서 뽑고 버림). /privacy 의 ERP 쪽 문구는 그대로 |
| Q91 | ERP 바이어와 연결된 고객만 전체 번호 · Telegram 사용자 ID | 화면 자료(`customers.json`)의 `phone_full` · `tg_user_id` 는 바이어에 연결된 고객에게만, 나머지는 지금처럼 끝 4자리. 바이어 목록(`buyers.json`)은 ERP 바이어 자료 그대로(대화 시작 링크용 번호 포함) |
| Q92 | Telegram 친구 목록은 MTProto(회사 계정의 사용자 세션) | VM 이 회사 Telegram 계정에 '기기'로 로그인(GramJS, 세션 문자열은 root 만 읽는 자격 파일). 하는 일 둘: ① 연락처를 읽어 바이어와 맞춤(전화 → 확정, 메신저 칸의 @사용자 이름 → 확정, 이름 + 국가 번호 → 후보) ② 담당자가 승인한 메시지를 회사 계정 이름으로 보냄(24시간 제한 없음). 받기는 0.9.x Business 봇 그대로. 맞지 않은 개인 연락처는 저장하지 않음 |
| Q93 | 대화 탭 '바이어' 목록 = ERP 바이어 전체, 정렬: 국가별 · 이름 오름 · 이름 내림 · 계약 최신순 · 계약 금액순 · 장기 재고 | [대화 \| 바이어] 전환, 검색, 고른 정렬은 이 브라우저에 기억. 바이어를 고르면 이어진 고객들의 대화를 시간순으로 합쳐 보이고, 오른쪽 바이어 칸(바이어 정보 · 계약 내역 · 대차 내역) |
| Q94 | 1차: 자동 제안만, 확정은 담당자 · 2차(ERP 확정 거래 · 계약 · 입금 · 출고 · 서류 자동 연동)는 확정 아님 | 거래에 같은 바이어의 연결 안 된 계약 후보(최대 5) → [ERP 계약 연결] · 연결된 계약의 입금 → 단계 7, 완납 → 10, 출고 → 13 을 '제안' 줄로(누르면 기존 단계 창이 금액 · 날짜를 채워 열림 — 저장은 담당자). 스스로 움직이는 것 없음 |
| Q95 | 한 번에 | 키트 0.10.0 하나. 0.9.2 로 계획한 Business 봇 발송기는 만들지 않음 — Telegram 발송은 MTProto 세션이 맡음 |

**ERP 원장 읽기(Q88 1차 · Q89 · Q90).** 길: VM 의 메타데이터 토큰 → IAM Credentials `generateAccessToken`(대상 `g9-crm-drive`, 범위 `drive.readonly`, 15분) → Drive API v3 로 폴더 확인 · 파일 목록 · 내려받기(64MB 상한). Google 은 서비스 계정이 자기 자신의 토큰을 다시 만드는 것을 막으므로(FAILED_PRECONDITION) VM 계정과 다른 **권한 없는 전용 계정** `g9-crm-drive` 를 두고, VM 계정에는 그 계정 하나에 대한 '서비스 계정 토큰 생성자'만 줌(프로젝트 전체 권한 아님 — bootstrap 이 만들고 · 줌). 폴더를 그 계정에 '뷰어'로 공유하면 그 폴더만 읽힘(회사 드라이브의 다른 파일은 안 보임). 파일 고르기: 이름이 `재고관리대장_원장_마감_YYYYMMDD.json` 인 것 가운데 이름의 날짜가 가장 늦은 것(같으면 수정 시각) — 드라이브가 보내는 한글 이름의 자모 분리(NFD)도 맞춤. 같은 파일 · 같은 내용(md5 · 수정 시각)이면 다시 들이지 않음. 들이기는 한 트랜잭션: 바이어 · 계약을 통째로 바꾸고(원장에서 빠진 것은 사라짐) 불러오기 기록(`crm_erp_imports` — 파일 이름 · 마감 날짜 · 건수 · 실패면 300자 이하 한국어 오류, 자료 없음)을 남긴 뒤 바이어 연결을 다시 계산. 실패하면 이전 거울 그대로. 계약 규칙은 ERP 앱과 같게: 계약 = 계약일이 있고 '계약완료' · '판매완료', 상태 = 종결(자기 또는 묶음 계약의 종결) › 완납(판매완료) › 진행, 출고 = 출고완료 또는 출고일, 재고일 = 입고일 → 출고일(출고 전이면 오늘, KST), 구간 = 악성 ≥ 60 · 장기 ≥ 40 · 관심 ≥ 30(원장 설정값), 문서 = P/I 또는 정식 nn차, 최근 입금일 = 입금 전표(절사 제외)의 가장 늦은 날짜(전표 금액 · 계좌는 들이지 않음). 전화는 '+' 또는 '00' 으로 국가 번호를 쓴 것만 맞춤용 번호(8~15자리)로 — 국가 번호 없는 번호는 화면에 ERP 그대로 보이되 자동 연결에는 안 씀. 명령: `sudo g9crm erp drive <폴더 URL 또는 ID>`(확인 → yes → 저장 · 다시 시작, 첫 불러오기 1분 안) · `sudo g9crm erp drive`(지금 폴더 · 공유할 계정) · `sudo g9crm erp drive off` · `sudo g9crm erp import [<JSON 경로>]`(지금 한 번 — 경로를 주면 그 파일) · 화면의 [지금 불러오기](`ERP_SYNC`) · `sudo g9crm status` 의 [ERP 원장] 줄.

**바이어 연결(Q91 · Q92).** 고객 ↔ 바이어는 고객 하나에 바이어 하나(바이어 하나에 고객 여럿). 자동: WhatsApp 고객의 번호가 한 바이어의 맞춤용 번호와 같으면 `phone`, Telegram 고객의 사용자 ID 가 바이어와 맞춘 연락처(전화 · @사용자 이름 · 손 연결)면 `tg_contact`. 한 번호가 바이어 둘에 맞으면 어느 쪽도 잇지 않고 상태에 '애매함'으로 셈. 손: 화면 [바이어 연결] · [연결 해제](`BUYER_LINK` · `BUYER_UNLINK`) — 손으로 한 연결 · 해제는 자동 계산이 덮지 않음. 이름 후보: 이름 · 별칭이 비슷(글자 · 숫자만, 대소문자 · 악센트 무시, 낱말 순서 무시, 두 글자 조각 Dice ≥ 0.85)하고 연락처 전화의 국가 번호가 바이어 국적과 같을 때만 — 사람이 [연결] · [아님]으로 정함(`TG_CONTACT_LINK` · `TG_CONTACT_DISMISS`). 연결되지 않은 고객은 화면 자료에 지금처럼 끝 4자리만.

**회사 Telegram 계정 세션(Q92) — 지킨 것과 남는 위험.** 세션은 회사 계정 전체(모든 대화 · 연락처)에 닿는 열쇠라서: ① 로그인은 VM 에서 사람이 `sudo g9crm cred set tg-user`(my.telegram.org 에서 회사 계정으로 만든 api_id · api_hash, 휴대폰 번호, Telegram 앱으로 온 코드, 2단계 비밀번호 — 코드 · 비밀번호는 화면에 남지 않고 저장도 안 함), 세션 문자열은 `/srv/g9-crm/.creds/tg-user.env`(root 0600)에만, 그 파일을 읽는 것은 `g9-crm-tg-user` 서비스와 로그인 · 로그아웃 명령뿐 ② 코드가 쓰는 Telegram 호출은 다섯 가지뿐(내 계정 · 연락처 목록 · 대화 목록에서 받는 사람 찾기 · 1:1 텍스트 보내기 · 로그아웃) — 대화 기록 읽기 · 그룹 · 채널 · 읽음 표시 · 연락처 고치기 없음 ③ 같은 세션을 두 프로세스가 쓰면 Telegram 이 둘 다 끊으므로(AUTH_KEY_DUPLICATED) 서비스 하나만 세션을 열고, 다른 명령(`tg contacts` · `tg user`)은 데이터베이스로만 말함 ④ 연락처는 메모리에서 맞춰 보고 **바이어 · 고객에 맞은 것과 후보만** 저장 ⑤ 발송은 `sudo g9crm tg send on` 전에는 꺼짐, 켜도 담당자가 승인한 초안만(화면에 보인 글 그대로), 1:1 사용자에게만, 3초 간격 · 하루 100건 상한, 너무 잦음(FLOOD)은 Telegram 이 말한 시간만큼 기다림, 계정 제한(PEER_FLOOD)은 24시간 멈춤, 세션 끊김은 멈추고 '다시 로그인' 표시 ⑥ 로그 · 상태에는 건수와 끝 4자리만(세션 · api_hash · 코드 · 번호 · 본문 없음) ⑦ 끊기: 휴대폰 Telegram › 설정 › 기기에서 'G9 CRM (VM)' 종료, 또는 `sudo g9crm cred clear tg-user`(로그아웃 · 파일 삭제). 남는 위험: VM 의 root 권한을 가진 사람(또는 VM 을 빼앗은 사람)은 그 세션으로 회사 계정 전체를 쓸 수 있음(VM 은 외부 IP 없음 · SSH 는 IAP · 프로젝트 소유자만), Telegram 은 자동화된 사용자 계정 사용을 감시해 스팸으로 보이면 계정을 제한할 수 있음(승인한 메시지만 · 간격 · 상한으로 줄임, 처음 보내는 상대에게 대량 발송 금지), Telegram 이 새 기기 로그인 알림을 회사 계정에 보냄(정상).

**대화 탭 '바이어'(Q93) · 바이어 칸.** 왼쪽 위 [대화 \| 바이어]. 바이어 줄: 코드 · 국가 · 이름, 표시 WA · TG(연결 · 연락 가능), 미수 n원(빨강), 진행 n, 재고 구간(관심 · 장기 · 악성 + 일수). 검색: 코드 · 이름 · 국가 · 전화 · 메신저. 정렬 6가지(빈 값은 끝). 바이어를 고르면 가운데에 이어진 고객들의 대화(채널 표시), 머리에 [Telegram 에서 열기](t.me/사용자이름, 없으면 t.me/+번호) · [WhatsApp 에서 열기](wa.me/번호). 보내기 칸: Telegram 발송이 켜져 있고 바이어에 Telegram 이 있으면 `BUYER_TG_DRAFT` → 발송 승인(다른 초안과 같음 — 연결된 Telegram 고객이 없으면 맞춘 연락처로 고객 `CTG-…` 을 만듦), 아니면 왜 안 되는지(Telegram 발송 꺼짐 · Telegram 연결 없음)와 열기 단추. 오른쪽 바이어 칸: 바이어 정보(코드 · 국가 · 이름 · 전화 · 메신저 · 이메일 · 별칭 · 연결된 고객과 연결 방법 · Telegram 계정 줄) · 계약 내역(계약서 번호 · 계약일 · 차량 · VIN 끝 6 · 금액 · 받은 금액 · 미수 · 상태 · 재고일/구간 · 출고일, 최신 먼저) · 대차 내역(청구 · 입금 · 미수 · 최근 입금일, 미수가 있는 계약만), 머리 줄 'ERP 마감 <날짜> 기준 · 불러온 시각' + [지금 불러오기]. 읽기 전용. 대화 모드에서도 바이어에 연결된 고객이면 고객 칸 아래에 같은 바이어 칸. 바이어 모드 위 띠 'Telegram 연락처 확인 n건' → 후보 확인 창. 발송 말풍선: 보낼 차례 · 보내는 중 · 보냄 hh:mm · 보내지 못함: 이유. CRM 이 보낸 메시지가 Business 봇으로 되돌아오면(같은 메시지 ID) 'Telegram (직원)'이 아니라 CRM 이 보낸 것으로 표시.

**출시 전 검토 반영(키트 0.10.0, 2026-10-15).** 여섯 관점(보안 · ERP 불러오기 · 발송 · 바이어 연결 · 화면 · 운영)의 적대적 검토 — 보고 53건(겹친 것을 빼면 45건) 가운데 44건을 고치고(회귀 시험과 함께) 1건을 남김. ① 발송: Telegram 은 중복 발송(같은 random id)을 코드 500 으로 알려 '연결 장애'로 읽혀 8번 다시 시도한 뒤 '보내지 못함'이 될 수 있었음 → 이름으로 먼저 판별해 '보냄'. 수신 거부가 초안보다 늦게 기록되면(작업 지연 · 웹훅 재전달) 승인 · 발송이 통과됐음 → 시각 비교 대신 '마지막 동의 기록이 철회이고 그 뒤 고객이 쓴 것이 없으면 막음'(초안 · 승인 · 발송 한 규칙), 바이어에 이어진 다른 채널 고객의 철회도 막음. 연결이 끊긴 사이 GramJS 가 쥔 발송이 다시 연결된 뒤 나갈 수 있었음 → 장애가 나면 그 클라이언트의 대기열을 비우고 버림. 승인 뒤 72시간이 지난 것은 보내지 않음. 같은 메시지 번호의 다른 회사 계정 메시지를 CRM 발송으로 착각하던 것 → 보낸 계정까지 맞춤. 패스마다 남던 abort 리스너 · GramJS 의 엔티티 캐시(연락처 전체가 메모리에 쌓임) 제거. 한 DB 에 `crm tg-user` 하나(advisory lock). ② ERP: 날짜 형식(`2026. 10. 15.` · 엑셀 일련번호 등)에 따라 계약이 빠지던 것, 깨진 이모지 하나(짝 없는 UTF-16)로 불러오기가 계속 실패하던 것, 옛 코드(별칭)로 적힌 계약이 따로 떨어지던 것, 바이어 목록이 빠진 원장이 거울을 비우던 것(바이어가 반 넘게 줄면 `--force` 로만), 날짜가 미래인 파일이 이후 마감을 막던 것. ③ 연결 · 화면 자료: 크기 제한이 합계까지 자르던 것(합계는 SQL 로 전체), 이름 후보의 전체 번호(Q91 — 끝 4자리로), 손으로 연결 해제한 고객이 바이어의 Telegram 받는 사람이 되던 것, 단계 제안을 연달아 따르면 입금액이 두 번 더해지던 것(더할 금액 `add_krw`), 바이어 이름의 연도 · 색상 · 짧은 낱말이 문의 해석 전에 가려지던 것. ④ 화면: 2,000명 목록의 다시 그리기 0.6초 → 0.1초 · 스크롤 위치 유지 · 200명씩 [더 보기]. ⑤ 운영: 로그인 · 계정 확인 · 로그아웃 명령이 다른 서비스와 같은 계정(`g9crm`)으로 돌아 세션이 `/proc` 로 읽힐 수 있던 것 → 전용 계정 `g9crm-tg`, `cred set tg-user` 를 두 창에서 함께 돌리면 확인하지 않은 세션이 들어가던 것 → 잠금 · 실행마다 다른 확인용 파일, 새 로그인이 실패하면 기존 세션이 없어지던 것 → 확인 뒤 교체, 디스크가 가득 차면 세션이 살아 남던 것 → 메모리 값으로 로그아웃, 의존 패키지의 미리 만든 실행 파일 2개 제거. 남긴 1건: buyers.json 이 최대(약 8MB)일 때 Telegram 상태가 바뀌면 화면이 다시 받음(실제 규모 — 바이어 79 · 계약 310 — 에서는 수백 KB). 실제 계정으로 확인할 것: CRM 이 보낸 메시지가 챗봇 쪽에 같은 번호로 오는지, 새 세션의 발송 한도(Q98), ERP 의 받은 금액 정의(Q97).

**2차(만들지 않음).** "ERP 연결 시 자동 연동"(Q88) · "ERP 확정 거래 · 계약 · 입금 · 출고 · 서류 자동 연동"(Q94)은 사용자 말대로 확정 사항이 아니고 잠정 — ERP 가 서버 · API 를 갖게 되면 그때 검토(0.8.0 의 ERP 접속 포인트 `ERP_FEED_ENABLED` 가 받을 자리).

**설치(사용자).** ① Cloud Shell 에 키트 0.10.0 올리고 bootstrap(새 API 2개 · `g9-crm-drive` 계정 · 권한 하나를 만듦 — 끝 줄에 '공유 대상' 이메일) ② Google Drive 에서 마감 원장 폴더를 그 이메일에 '뷰어'로 공유 → VM 에서 `sudo g9crm erp drive <폴더 URL>` ③ my.telegram.org(회사 Telegram 계정 번호로 로그인) › API development tools 에서 api_id · api_hash → `sudo g9crm cred set tg-user` ④ 연락처 맞춤 확인(`sudo g9crm tg user`, 화면 '연락처 확인') 뒤 보낼 준비가 되면 `sudo g9crm tg send on` ⑤ Apps Script 의 Index.html · Code.gs(`crm-0.10.0`) 다시 붙여넣기 · 배포 새 버전.

### R14. 검토 결과 — 파일 · 사진 · DM 전송: ERP 계약서 · AAA | STUDIO 사진 · 템플릿 · 정형 문구 (사용자 요청, v1.29)

요청(원문 그대로): "* 현재 CRM 파일 \| 사진 \| DM 전송 기능 추가 검토" · "1. ERP 연동 계약서 전송" · "2. AAA \| STUDIO 연동 사진.템플릿 전송" · "3. DM 정형 문구 유형 선택>발송". 자세한 내용: `docs/FILE_PHOTO_DM_REVIEW.md` 1.0(ERP HTML 은 규칙대로 열지 않음 · Catalogue-STUDIO 는 이 세션에 붙지 않아 못 읽음).

| 질문 | 검토 결과 |
| --- | --- |
| 지금 CRM 의 발송 | 승인한 **글 1건을 1명에게 Telegram 으로만**(회사 계정 MTProto — 호출 5가지, 시험이 목록 고정). 화면 보내기 칸은 글 상자(1,000자) 하나 · 첨부 · 템플릿 없음 · WhatsApp 은 받기만(Q81 · Q71). 이미 있는 틈: 직원이 Telegram 앱에서 보낸 계약서 PDF 의 echo 를 `media/telegram/` 에 기한 없이 복사함(Q90 과 어긋남) — 바이어가 보낸 서명본 · 신분증 등도 같은 곳에 기한 없이(`TG_MEDIA` 기본 켜짐) |
| 공통 기반 | 세 요청이 같은 발송 모양 — 발송 기록 `data` 에 `attachments[]`(객체 · sha256 · 크기 · 출처) · `template`(유형@판 · 목적 · 언어 · 변수 출처). 정확한 바이트를 초안 때 `outbound/<sha256>` 에 고정 · 승인은 **미리 보기로 그 바이트를 받은 뒤에만**(`approve()` 안에서 — VM 관리 화면은 문서 · 정형 문구 승인 불가) · 발송기는 DB 행에서만 읽음(GCS · Drive 없음 · 메타데이터 서버 차단) · CRM 이 보낸 문서 · 사진의 echo 와 직원 앱 발송 PDF echo 는 내려받지 않음 · `media/telegram/` 수명 규칙 · 파일 스위치는 별도 `tg-files.env` |
| ① ERP 계약서 | 지금 불가(거울이 계약서 파일을 안 들임 — Q90 · 파일 이름 · 형식 · 차수 처리 모름). 권장 **안 A**: VM 이 ERP Drive 폴더에서 그 번호가 든 PDF 만 찾아(후보 2개 이상은 사람이 고름) 고정 사본 → 미리 보기 · 입금 계좌 체크 뒤 승인 → `upload.SaveFilePart` · `messages.SendMedia` 로 PDF 1개(호출 5 → 7). 받는 사람은 그 번호의 **모든** 거울 줄이 같은 바이어일 때만. 1단계는 정식 n차 — 오늘 만든 P/I · 새 차수는 다음 일 마감 전까지 확인 불가(Q100). 사본 보관은 Q90 을 이 사본에 한해 바꾸는 결정(VIN 전체 · 차량번호 · 바이어 신원 · G9 계좌가 있을 수 있음). 단계 14 서류(Q75) · B/L · 상업 송장 파일도 같은 모양으로 보낼 수 있으나 1단계 밖(출처는 Q99) |
| ② 사진 규칙 | 권장 규칙은 **브랜치 D24 — v1.31 에서 이 PRD 의 §3 D27 로 합침**(2026-10-12 STUDIO 결정, 그 브랜치 PRD v1.21 의 D24 — 이 PRD 의 D24(Telegram)와는 다른 결정)와 AAA 운영 CLAUDE.md §4(v7.12.5 · v7.12.6)의 같은 문장: 경매장 사진은 CRM 승인 뒤 1:1 발송과 STUDIO 페이지로만 · (Q104 가)이면) K Car · 오토벨만 · 수집기가 저장하고 CRM 은 참조 값만. 남은 충돌은 KOLON(이 PRD 의 결정 D19 · Q69 3사 대 브랜치 D24 ⑧ 제외 — Q104, 답 전까지 이 PRD 의 결정은 D19). AAA 출품 리스트 카탈로그(zip · 기기 공유)는 CRM 승인 밖의 길로 지금 있음. 경매장 사진 번호판을 가리는 곳은 아직 없음(수집기 `plateMasked:false`) |
| ② STUDIO · 템플릿 | STUDIO = Catalogue-STUDIO 웹페이지 빌더, '템플릿' = STUDIO 시안(추정 — Q107). CRM 쪽 8단계(MQ `/studio` · `g9-studio/1` · 관리 화면 승인키 배포)는 키트 0.7.1 브랜치에만 — 합치려면 D · Q · 마이그레이션 번호를 다시 매김(브랜치 Q79~Q88 → Q113~, 0.7.1 설치 여부는 Q106). 권장 1단계: 배포된 페이지 **링크**를 지금 발송기로 1:1 승인 발송(호출 그대로 · 이미지 코드 없음) + 관문(광고 수신 거부도 막음 · 첫 연락 금지 · 출품 상태를 초안 · 승인 · 발송 때). 2단계(Q102 가 사진까지일 때만): 수집기가 가린 사본을 CRM 이 해석 없이 해시로 고정해 앨범 ≤10장(호출 → 9). CRM 이 사진을 처리 · 렌더하는 안은 브랜치 D24 ④ 어김으로 거절 |
| ③ 정형 문구 | 기능 없음. 'DM' 이 AAA 계획에서는 상품 DM(Q107). 권장: VM 문구 등록부(유형 · 판 · ko/en · 변수 출처) + `TEMPLATE_DRAFT` → VM 이 다시 그려 보통의 초안으로 → 지금 승인 · 발송기(호출 그대로). 1차 9종(T01 인사 · T02 문의 접수 · T03 P/I·계약 진행 · T05 입금 확인 · T06 완납 · T07 출고·선적 대기 · T08 B/L·선명·ETA · T09 서류 · T10 감사) — 답장은 받은 글, 서비스는 ERP 계약 근거, 첫 연락 하루 5명, 금액 · 계좌 · ru/ar 없음. 계좌 무늬 검사는 모든 초안에. DB 계좌 '잠금'은 소유 역할을 쥔 모든 서비스가 쓸 수 있어 하지 않음 |
| WhatsApp | Q81 → Q71 → 발송기 뒤. 24시간 안은 자유 글 · 이미지 · 문서(media id), 밖은 승인된 템플릿(계약서 = UTILITY + DOCUMENT 머리) — 동의 기록이나 Q29 와 묶인 결정 전에는 창 밖 문서 · 사진 없음. 유형마다 빈 `wa_template` 칸만 |
| 만드는 순서 | (v1.31: 브랜치 D24 는 §3 D27 로 합쳤고 0.11.0 은 그 합침 판이 씀 — 아래 판 번호는 0.12.0 부터 하나씩 밀림) 0.11.0 정형 문구 · STUDIO 링크(브랜치 D24 합치기) · 공통 모양 · echo 정보만 · `media/telegram/` 수명 규칙(호출 5) → 0.12.0 계약서(7, 파일 스위치 끈 채 · 점검 · 시험 1건 뒤 켬) → 0.13.0 사진 앨범 · 정형 문구 1b(9, 답에 따라) → WhatsApp |

확인 사항 Q99~Q112(§12). 결정 전에는 만들지 않음. **v1.32: 결정** — 답 · ERP 계약서 파일 규칙 · 키트 0.12.0 은 §3 D28.
### D26. 웹 게시 인계 — 웹 플랫폼 승인 게시를 CRM 발송 게이트로 (사용자 요청, v1.30)

**사용자 원문 (2026-10-11, 그대로).**

```text
5. CRM 작업 진행 요청
```

같은 날 앞서 웹 플랫폼(Catalogue-STUDIO `web/`)의 자동 게시를 두고 소유자가 정한 것(그대로):

```text
자동 게시 범위>게시 승인 대상 전체
```

**읽은 뜻.** 웹 플랫폼은 승인키로 승인한 릴리스를 켜 둔 채널 전부에 자동으로 올리기로 했다(게시 승인 대상 전체). Facebook · Instagram 은 웹이 직접 올리지만, WhatsApp 은 고객 한 사람 한 사람에게 가는 광고 메시지라 웹이 보내지 않고 CRM 에 넘긴다(웹 상태 "CRM 으로 넘김", 함수 `postOutbox`). 요청 ⑤ 의 CRM 몫은 그 넘김을 받아 CRM 의 발송 게이트(수신 동의 · 수신 거부 · 사람 승인 · 템플릿 · 24시간 창 — FR-6.10 · FR-6.11)를 거치게 하고, 결과를 웹에 돌려주는 일이다. 같은 요청의 다른 부분(수집기 재고 피드 — 웹 `putInventoryFeed`)은 AUTO AUCTION ANALYSIS 쪽 일이라 이 저장소에는 없다. 지금 CRM 에는 WhatsApp 발신기가 없으므로(`WA_SEND_ENABLED=false`, §3 D12) "보냄"까지 가지 않고 승인 대기열 · outbox 까지만 간다.

**결정한 설계 (기본값).**

| 영역 | 결정 |
| --- | --- |
| 받아 오기 | `crm web-posts [--site g9-promo] [--interval 60] [--once]`(키트 서비스 `g9-crm-web-posts`)가 `GET <웹 함수 주소>/postOutbox?site=g9-promo` 를 부름 — 웹이 넘김(`handoff`) 상태로 둔 WhatsApp 게시, 오래된 순 50건까지(`{kind: "g9-post-outbox/1", siteId, posts:[{id, siteId, releaseId, url, title, description, caption?, imageUrl?, createdAt}]}`, `caption` · `imageUrl` 은 없어도 됨). 처음 보는 게시만 `crm_web_posts`(마이그레이션 `012_web_posts`)에 넣고, 그 삽입이 잡기라 두 패스가 동시에 돌아도 한 번만 계획함. 계약 밖 항목은 세고 버림 |
| 받는 사람 (Q114) | WhatsApp 으로 닿는 고객(번호 또는 wa_id · BSUID) 중 `crm_consents` 의 **WhatsApp 채널 광고(`marketing`) · 전체(`all`) 기록 가운데 가장 최근 것이 동의(`granted`)** 인 사람. 같은 시각이면 철회가 이김(광고 동의와 같은 때의 전체 철회 = 철회), 예전 STOP(전체 철회) 뒤에 고객이 광고 동의 단추를 다시 누르면 받음. 다른 채널은 철회만 봄 — 광고 · 전체 목적마다 모든 채널을 통틀어 최신 기록이 철회이고 그 시각이 WhatsApp 동의와 같거나 뒤면 뺌(Messenger · 이메일의 STOP 도 이 광고를 막음, METHOD 3 의 비슷한 고객 규칙 `consentWithdrawals` 와 같은 방향, 그 뒤 같은 목적의 동의가 있으면 풀림 — `CrmRepository.latestWithdrawals`, 검토 지적으로 v1.30 안에서 바꿈). `service` 기록은 보지 않음. 게시 하나에 `CRM_WEB_POSTS_MAX_RECIPIENTS`(기본 200, 1~10,000)까지 — 동의가 최근인 사람부터, 넘으면 메모에 "capped at N of M". 문의가 없으니 METHOD 3 의 고객 군집 · 선호는 쓰지 않음 |
| 발송 계획 | 받는 사람마다 `crm_dispatches` 한 줄(FR-6.12 처럼 받는 사람마다 하나) — `pending_approval`, `inquiry_id` null, 채널 `whatsapp`, 번호 `WP-` + SHA-256(사이트 · 게시 · 고객) 앞 32자(다시 돌아도 `ON CONFLICT DO NOTHING`), `data` = `{source: "web-release", site_id, release_id, post_id, url, title, web_caption, approval, language, subject: "<광고 표시> <제목>"(고객 언어 — `renderMessage` 처럼 제목도 고객 문구, 화면의 "웹 게시" 표시는 `notes`), body, requires_template: true, recipient_ids: [고객], lot_keys: [], items: []}`. 게시 기록과 발송 계획은 한 트랜잭션 |
| 고객 문구 | 네 줄: `[Ad] G9 AUTO TRADERS` / 페이지 제목(한 줄, 200자) / 페이지 주소(https 만) / `Reply STOP to unsubscribe.` — 고객 언어가 프 · 스 · 러면 `[Publicité]` · `[Publicidad]` · `[Реклама]` 와 그 언어의 수신 거부 줄, 그 밖(한국어 포함)은 영어. 가격 · 재고번호 · 경매 정보 · 내부 메모 없음. 웹의 게시 문구(caption)는 승인 카드의 참고 줄에만(고객 문구 아님). 답장 STOP 은 수신 거부 키워드로 기록됨(§3 D12) |
| 승인 방식 (Q113) | `CRM_WEB_POSTS_APPROVAL` = **`crm`(기본)** — 발송마다 사람이 관리 화면 · Apps Script 발송 승인에서 승인(FR-6.11 · AUTO AUCTION ANALYSIS S2). **`web-key`(선택)** — 소유자 결정 "자동 게시 범위>게시 승인 대상 전체" 대로 웹의 승인키 승인을 발송 승인으로 봄: VM 이 `DispatchApprovals.approve` 를 `web-key:<사이트>/<릴리스>`(80자까지)로 불러 수신 동의 재확인 · outbox 한 트랜잭션을 그대로 거치고, 그 사이 철회한 고객 몫은 같은 이름으로 자동 반려. 방식은 게시를 받을 때 그 게시에 남음(바꿔도 이미 받은 게시는 그대로). 기본을 `crm` 으로 둔 까닭: 승인키가 승인한 것은 페이지(공개 내용)이고, 고객별 광고 발송(동의 · 템플릿 · 시간대)은 CRM 의 결정이기 때문 — 소유자가 `web-key` 를 고르면 그것이 결정이 됨 |
| 문의 없는 발송의 승인 | `DispatchApprovals.approve`: 지금까지는 발송의 문의가 있을 때만 동의를 다시 봄. 이제 문의가 없거나(`inquiry_id` null) 찾을 수 없으면 받는 사람의 **그 발송 채널** 최신 광고 · 전체 기록이 철회면 막고(`ConsentWithdrawnError`), `source: "web-release"` 면 그 기록이 동의여야 하고(기록 없음도 막음) 그 동의와 같거나 뒤의 다른 채널 철회도 막음(받는 사람 규칙과 같음) |
| 결과 알리기 | `POST <웹 함수 주소>/postResult` `{siteId, postId, status, recipients, note}` — 받을 사람 없음 → `skipped`(0, "no recipients: …"), 주소가 https 가 아니거나 제목 없음 → `skipped`("rejected in CRM: …"), 계획함 → `accepted`(보낼 때 아직 살아 있는 발송 수 = 대기 + 승인, "queued N WhatsApp dispatches (…)", web-key 로 그사이 자동 반려된 몫은 빼고 "; N rejected in CRM" — 웹은 `accepted` 를 두 번 받지 않으므로 그 수가 남음), 그 뒤 모두 반려 → `skipped`(0, "rejected in CRM (all N dispatches)"), 하나라도 승인 → 더 알리지 않음. **`sent` 는 보내지 않음** — 발송기가 없고 `WA_SEND_ENABLED=false`(Q115). 404 와 `skipped` 의 409 는 끝(다시 보내지 않음, 발송은 사람이 결정 — 게시의 CRM 상태는 결정대로 바뀜). `accepted` 의 409 는 끝이 아님: 웹에서 `handoff` 를 벗어나게 하는 것은 CRM 뿐이라, 앞선 시도가 닿고 답만 잃은 것(시간 초과 · 끊김 · 기록 전 중지)으로 보고 보낸 것으로 기록("assumed accepted"), 게시를 계속 지켜봐 뒤에 모두 반려되면 `skipped` 를 보냄. 네트워크 · 5xx 는 다음 패스에 다시(`report_attempts`) — 웹이 답하지 않으면(받아 오기가 응답 없음이거나 결과 하나가 끝내 닿지 않음) 그 패스의 나머지 결과는 다음 패스로(결과마다 약 30초씩 잠금을 쥐지 않음). 보고는 행 잠금(`FOR UPDATE SKIP LOCKED`) 안에서 — 두 패스가 같은 결과를 두 번 보내지 않음(실제 PostgreSQL 16 시험으로 확인). 서비스 중지(SIGTERM)는 지금 게시를 마치고 패스와 반복을 바로 끝냄 |
| 서명 · 주소 | 웹과 같은 계약(Catalogue-STUDIO `web/shared/src/signature.ts`): `x-g9-signature: t=<유닉스 초>,v1=<hex HMAC-SHA256(CRM_WEBHOOK_SECRET, "<t>.<METHOD> <경로?질의>.<본문>")>`, 경로는 앞 `/` 없이(`postOutbox?site=g9-promo` · `postResult`), GET 본문 "", ±300초, `timingSafeEqual`. 시험 벡터 3개(재고 피드 · postOutbox · postResult)를 시험이 그대로 재현. 주소 `CRM_WEB_FUNCTIONS_URL`(https, 시험만 루프백 http), 시도마다 10초, 네트워크 · 408 · 429 · 5xx 는 0.5 · 1.5초 뒤 다시(GCS 클라이언트와 같음), 401 · 400 은 다시 하지 않고 다음 패스에. 오류에는 호출과 HTTP 상태만 |
| 설정 · 키트 | `CRM_WEB_FUNCTIONS_URL` · `CRM_WEBHOOK_SECRET`(또는 `_FILE`, 32자 이상 — 양쪽이 같은 바이트여야 함, **끝 줄바꿈 없이**: CRM 은 `g9crm cred set web` 의 `read` 와 `_FILE` 이 끝 줄바꿈을 떼고 systemd `EnvironmentFile` 은 줄바꿈을 담지 못하므로, 웹 쪽이 `openssl rand -hex 32 | tr -d '\n' | … secrets:set CRM_WEBHOOK_SECRET --data-file=-` 로 만들어야 함. `tr` 없이 만들면 Secret Manager 에 줄바꿈까지 들어가 모든 호출이 401 — 확인 `gcloud secrets versions access latest --secret CRM_WEBHOOK_SECRET \| wc -c` = 64) · `CRM_WEB_POSTS_APPROVAL` · `CRM_WEB_POSTS_MAX_RECIPIENTS`, `WA_SEND_ENABLED` 가 false 가 아니면 시작하지 않음. 키트 0.6.2: `cloud/systemd/g9-crm-web-posts.service`(동기화 서비스와 같은 하드닝, `ConditionPathExists=/srv/g9-crm/.creds/web.env` — 넣기 전에는 꺼짐), `sudo g9crm cred set web`(화면에 안 보이게 두 값, root 0600, 파이프 입력 가능) · `web-approval [crm\|web-key]` · `web-sync` · `status` 의 `[웹 게시 인계]` 줄, `make_kit.sh` 비밀 검사에 `CRM_WEBHOOK_SECRET=` · `INVENTORY_WEBHOOK_SECRET=` 추가. Apps Script 는 바뀌지 않음(`crm-0.4.1`) — 웹 게시 발송도 같은 승인 카드(고객 문의 —, 내부 확인에 "웹 게시 인계" 줄)로 나옴 (v1.32 — 키트 0.12.0: `cred set web` 은 함수 연결만 저장하고 인계는 `sudo g9crm web-posts on` 으로 따로 켬 · 0.11.0 에서 켜 둔 VM 은 켜진 채, 줄 이름은 그대로 `[웹 게시 인계]` — §3 D28) |

**전송 X6 (§3 D2 에 더함).**

| 전송 | 보내는 객체 → 받는 객체 | 데이터 값 | 방법 | 계약 |
| --- | --- | --- | --- | --- |
| X6 | 웹 플랫폼(G9 웹 함수) ↔ CRM | 웹 → CRM: 공개 페이지 주소 · 제목 · 설명 · 게시 문구 · 그림 주소 · 릴리스 id. CRM → 웹: 사이트 · 게시 id · 결과(`accepted` · `skipped`) · 받을 사람 **수** · 300자 메모 | CRM 이 부르는 HTTPS 두 개(GET `postOutbox` · POST `postResult`), 서명 `x-g9-signature` | 이 절 · Catalogue-STUDIO `web/functions/src/posts.ts` |

**데이터 경로와 개인정보.**

| 경로 | 가는 것 | 가지 않는 것 |
| --- | --- | --- |
| 웹 → CRM (`postOutbox`) | 공개된 페이지의 주소 · 제목 · 설명 · 게시 문구 · 그림 주소 · 릴리스 · 게시 id | 고객 정보(웹에는 없음) |
| CRM DB 안 | `crm_web_posts`(주소 · 제목 · 게시 문구 · 상태 · 건수), `crm_dispatches`(받는 사람 id · 고객 문구) | — |
| CRM → 웹 (`postResult`) | 사이트 · 게시 id · 결과 · 받을 사람 수 · 메모(건수 · 사유, 영어) | 전화번호 · 이름 · 고객 id · 동의 기록 · 고객 문구 |
| 버킷(Apps Script 승인 카드) | 고객 문구 그대로 · 이름 · 끝 4자리 · 내부 줄 | 전체 번호 |
| 로그 | 패스마다 한 줄 건수(`web-posts site=… fetched=… dispatches=… reported=… outbox=ok`) | 제목 · 주소 · 고객 · 메모 · 비밀 값 |

**구현.** `packages/agent/src/web/signature.ts`(서명 · 확인) · `web/client.ts`(`WebFunctionsClient` — 주소 검사, `fetchOutbox` · `reportResult`, 재시도, 404 · 409 결과) · `web/handoff.ts`(`WebPostHandoff` — 한 패스: 받아 오기 → 계획 → web-key 승인 · 결정 확인 → 결과 알리기, `webPostText` · `webDispatchId`, 설정 `webPostsConfigFromEnv`, `runWebPostsLoop`) · `storage/web-posts.ts`(`WebPostRepository` — 잡기 · 받는 사람 · 결과 잠금) · `storage/repository.ts`(`newestMarketingConsents` · `latestWithdrawals` · `getDispatch`) · `storage/migrations.ts`(`012_web_posts`) · `v6/approvals.ts`(문의 없는 발송의 동의 확인) · `admin/approvals.ts`(웹 게시 카드 · `webReleaseNotes` — 버킷 다리의 `notes` 도 같은 줄) · `whatsapp/config.ts`(`assertSendDisabled` · `intFromEnv`) · `cli.ts`(`web-posts`) · `cloud/{g9crm,setup_crm_vm.sh,make_kit.sh,systemd/g9-crm-web-posts.service}`. 키트 0.6.2.

**검증.** 키트 0.5.0(§3 D18) 위에 합친 뒤 시험 713건 통과 · 5건 건너뜀(실제 RabbitMQ 시험 — 이 시험 환경에 브로커 없음; 이번 단계 전 696): 새 `web-posts.test.ts` 21 · `postgres-live.test.ts` 1(두 패스를 실제 PostgreSQL 16 에서 겹쳐 돌림 — 잡기 한 번 · 발송 3건 · `postResult` 한 번, 보고 잠금을 빼면 실패함) — 서명 시험 벡터 3개와 창 · 바이트 · 형식, 클라이언트(주소 검사, 경로 앞붙이 아래 서명된 받아 오기와 계약 밖 항목 세기, 결과 · 404 · 409 · 5xx · 끊김 재시도 · 401 은 다시 안 함 · 메모 300자 · 오류와 기록에 비밀 값 없음), 고객 문구(4개 언어 · 그 밖 영어 · 200자), 패스(두 번 돌아도 발송 5건 그대로 · 처음 결과가 실패하면 다음 패스에 `accepted` 5, 받는 사람 규칙 — 동의 · 전체 동의 · 철회 · 동의 뒤 전체 철회 · 같은 시각 · 예전 STOP 뒤 재동의 · 다른 채널 동의는 안 셈 · 동의 뒤 다른 채널 철회(같은 시각 포함)는 뺌 · 그 전 다른 채널 철회는 그대로 · 같은 목적 재동의로 풀림 · service · 번호 없음 · wa_id 만, 받는 사람 없음 · 잘못된 주소 · 제목 없음 → `skipped`, 상한 2 와 메모, 모두 반려 → 다음 패스 `skipped` · 하나 승인 → `accepted` 그대로, 404 · `skipped` 의 409 → 끝 · `accepted` 의 409 → 보낸 것으로 보고 뒤의 `skipped` 를 보냄(웹이 적용한 뒤 답을 잃는 fetch 로 재현), 끊김 · 5xx → 다음 패스 · 응답 없음이면 그 패스의 나머지 결과는 시도 안 함, web-key 로 자동 반려된 몫은 `accepted` 수에서 뺌, 두 패스가 동시에 돌아도 계획 · 보고 한 번, 반복 로그는 건수 한 줄 · 실패는 오류 종류만 · 패스 도중 중지하면 기다리지 않고 끝남, web-key → `DispatchApprovals` 로 승인 · 그 사이 STOP 한 고객 자동 반려 · 모두 철회면 바로 `skipped`, `sent` 없음), 문의 없는 발송의 승인(동의 기록 없음 통과 · 철회 막음 · 다른 채널 통과 · 웹 게시는 동의 필요 · 같은 시각 철회 이김 · 웹 게시는 동의 뒤 다른 채널 철회도 막음 · 새 동의로 풀림), 고객 문구의 제목도 고객 언어(한글 없음), 승인 화면(관리 카드 · 버킷 다리 `notes` · 고객 문구 그대로 · 이스케이프 · 전체 번호 없음), `crm web-posts --once`(모의 웹 함수, 출력에 비밀 값 없음, 설정 오류는 이름으로 종료 2), `storage.test.ts` 마이그레이션 목록. 모의 웹 함수는 CRM 코드와 따로 쓴 계약 알고리즘으로 모든 서명을 확인함. 키트: `bash -n`(g9crm · setup_crm_vm.sh · make_kit.sh), `systemd-analyze verify g9-crm-web-posts.service`, 임시 루트에서 `g9crm cred set web`(파이프 입력 · 0600 · 비밀 값 출력 없음 · 잘못된 값 거부) · `web-approval` · `status` · `setup_crm_vm.sh install_units`(web.env 있음 → 켬, 없음 → 끔).

**사용자 확인이 남은 것 (기본값으로 동작, §12).**

| # | 내용 | 기본값 |
| --- | --- | --- |
| Q113 | 웹 게시 인계의 승인 방식 — 발송마다 사람이 승인할까, 웹 승인키 승인을 발송 승인으로 볼까("자동 게시 범위>게시 승인 대상 전체") | `crm`(사람 승인). `sudo g9crm web-approval web-key` 로 바꿈 — 그래도 수신 동의 확인 · outbox 트랜잭션은 그대로, 발송기 전에는 보내지 않음 |
| Q114 | 웹 게시를 받을 사람 | WhatsApp 으로 닿고 WhatsApp 광고 · 전체 기록 중 최신이 동의이며 그 뒤 어느 채널에서도 광고 · 전체를 철회하지 않은 고객 전부, 게시 하나에 200명(최근 동의 순). 국가 · 언어 · 관심 차종으로 좁히는 규칙과 같은 고객에게 며칠에 몇 건까지인지(빈도)는 아직 없음 |
| Q115 | WhatsApp 발송기 · 광고 템플릿 · 결제 수단 | 없음 — 승인해도 outbox 까지, 웹에는 `sent` 를 알리지 않음. 발송기(보내는 순간의 창 · 템플릿 · 동의 · 같은 사용자 6초 간격) · 언어별 광고 템플릿 승인 · WhatsApp 결제 수단 등록(2026-10-01 부터 필수)이 모두 생긴 뒤 `sent` · `failed` 보고 |
| Q116 | 정보통신망법 제50조(Q29)가 웹 게시 광고에도 적용될까 | 문구 첫 줄에 광고 표시(`[Ad]` 등)와 보낸 곳(G9 AUTO TRADERS), 끝 줄에 수신 거부 방법. 사전 동의는 WhatsApp 광고 동의 기록으로 봄. 21시~8시 발송 동의(`night_ok`)는 발송기가 볼 몫 — 법률 확인 뒤 정함 |

### D27. 웹 시안 주고받기 — CRM 요청 › STUDIO 시안 › 수집기 자료 › CRM 승인 · 배포 › MQ 알림, 경매장 사진 규칙 통일 (사용자 결정, v1.31)

**사용자 원문 (2026-10-12, 그대로).** 검토서 `docs/REVIEW_2026-10-12.html`(Catalogue-STUDIO) "먼저 정해 주실 것"에 대한 답입니다.

```text
먼저 정해 주실 것

1. 경매장 사진을 웹 시안이나 운영 페이지에 쓸 수 있나요? CRM 문서의 이전 결정(D11-1, D12-4)은 승인 후 고객에게 1:1로 발송하는 것만 다룹니다>인용, STUDIO VM: serverless webpage 생성>CRM: 승인>배포
2. 경매 출품 정보, 낙찰가 기반 가격, 경매장 사진을 고객 1:1 발송(CRM → WhatsApp)에 써도 되나요? 두 저장소의 규칙(CLAUDE.md)과 CRM 문서의 결정이 서로 다릅니다>두 저장소 규칙 통일 요청>CRM 승인 하에 정보 발송 가능

3. 고객용 웹 시안 사진 방식(O3) 구현을 시작할까요? 네>GCP 저장 경로:=g9-g9auto-data/photos/2026-10-06/글로비스_1135 https://console.cloud.google.com/storage/browser/g9-g9auto-data/photos/2026-10-06/%EA%B8%80%EB%A1%9C%EB%B9%84%EC%8A%A4_1135?pageState=(%22StorageObjectListTable%22:(%22f%22:%22%255B%255D%22))&forceOnBucketsSortingFiltering=true&cloudshell=true&project=g9auto
4. G9 사진 처리 단계를 수집기와 CRM 중 어디에 둘까요? 수집기 저장>CRM 참조 값만 요청|승인
5. 승인키는 어디서 넣나요?

* ③ 검토 인용>CRM 관리 화면
* 요청 ②의 "승인·배포"가 CRM 화면 안에서 끝낸다는 뜻이었는지 여쭙습니다>CRM 승인.배포 권리 가짐

6. MQ VM의 RabbitMQ·Debian 판을 정해 주세요. Debian 12는 일반 보안 지원이 끝났습니다.

>MQ VM RabbitMQ GCP 내에 MQ VM 구현 완료

7. "주고받기"가 보내는 쪽 → 웹, 한 방향이 맞나요?

* 매서드 구현

CRM 요청>STUDIO 시안 생성 시작>COLLECOR 자료 요청>STUDIO 전송 데이터 수령 확인>STUDIO 시안 생성 완료>CRM 시안 정보 송부>CRM 승인.배포>MQ VM전송

8. K Car·오토벨>다시 게시=문제 없음
```

**읽은 뜻.**

| # | 답 | 읽은 뜻 · 이 저장소에 닿는 것 |
| --- | --- | --- |
| ① | "인용, STUDIO VM: serverless webpage 생성>CRM: 승인>배포" | 경매장 사진을 웹 시안 · 운영 페이지에 쓸 수 있다(인용 = 받아들임). 단 길은 하나 — STUDIO VM 이 서버리스 웹페이지(Catalogue-STUDIO `web/promo`)를 만들고, CRM 이 승인해야 배포된다. 미리보기 채널(만료 주소)은 그 승인을 위한 것 |
| ② | "두 저장소 규칙 통일 요청>CRM 승인 하에 정보 발송 가능" | 경매 출품 정보 · 낙찰가 기반 제시 가격 · 경매장 사진을 고객 1:1 발송(CRM → WhatsApp)에도 쓸 수 있다 — CRM 승인 아래에서만. Catalogue-STUDIO 와 AUTO AUCTION ANALYSIS 의 `CLAUDE.md` 를 같은 뜻으로 고침(리드 세션이 고침 — 이 저장소에는 `CLAUDE.md` 가 없고 이 PRD 의 D11 · D12 가 근거) |
| ③ | "네>GCP 저장 경로:=g9-g9auto-data/photos/2026-10-06/글로비스_1135" | O3(사진을 빌드가 구워 넣음) 착수. 첫 시험 경로 = 수집기 버킷의 `photos/2026-10-06/글로비스_1135/` — CRM 은 이 **접두어만** 참조 값으로 보냄(④) |
| ④ | "수집기 저장>CRM 참조 값만 요청\|승인" | 사진 · 자료는 수집기가 저장하고 내줌. CRM 은 참조 값(사진 폴더 접두어 `photos/<경매일>/<회사_회차>/` 또는 재고번호 VIS 목록)만 보내 요청하고, 승인만 함. CRM VM 은 수집기 버킷 `photos/` 를 읽지 않음(이번 판도 권한을 더하지 않음) |
| ⑤ | "③ 검토 인용>CRM 관리 화면" · "CRM 승인.배포 권리 가짐" | 승인키는 CRM 관리 화면(VM 안 127.0.0.1:8765, IAP 터널)에서 넣는다(검토 ③의 E 안). CRM 이 승인 · 배포의 권리를 가짐 — 승인자 이메일 + 승인키를 VM 이 서명 HTTPS 로 웹 함수 `crmApproveDraft` 에 **한 번** 보내고, 웹이 관리 화면 승인과 같은 scrypt 해시 · 5회 잠금으로 확인한 뒤 그 버전을 release · 자동 게시. 키는 MQ 를 지나지 않고 어디에도 저장 · 기록되지 않음 — **v1.45(키트 0.12.11, 소유자 결정 2026-10-26 "VM 보관 + 로그인 토큰" — §3 D37):** 고객 사진 페이지는 소유자가 VM 에 한 번 보관한 키로도 배포(전용 주소 [사진 페이지 승인] — 등록한 STUDIO 계정과 같은 승인자의 Google 로그인 30분 안 · 번호판 확인). 키는 `studio-key.env`(root 0600)와 g9-crm-studio 메모리에만 — MQ · DB · 버킷 · 로그 · 화면에는 여전히 없음. 공개 홍보 시안은 관리 화면 입력만 |
| ⑥ | "MQ VM RabbitMQ GCP 내에 MQ VM 구현 완료" | MQ VM(`g9-mq`)은 이미 있으니 판을 바꾸지 않고 그 위에 vhost `/studio` 를 더한다(bootstrap 다시 실행으로). Debian · RabbitMQ 판 올리기는 따로(Q119) |
| ⑦ | "CRM 요청>STUDIO 시안 생성 시작>COLLECOR 자료 요청>STUDIO 전송 데이터 수령 확인>STUDIO 시안 생성 완료>CRM 시안 정보 송부>CRM 승인.배포>MQ VM전송" | 한 방향이 아니라 8단계 주고받기 메서드. 승인키 한 번을 빼고 모두 MQ VM 의 `/studio` 를 지남(아래 계약 `g9-studio/1`). 마지막 "MQ VM 전송" = 배포 뒤 CRM 이 `draft.released` 를 MQ 로 알림 |
| ⑧ | "K Car·오토벨>다시 게시=문제 없음" | 다시 게시해도 되는 경매장 사진은 K Car · 오토벨(GLOVIS)뿐. KOLON 은 약관 제14조 해석(내부 경영 데이터용, 2026-09-27)대로 사진 · 출품 정보 모두 밖으로 나가지 않음 |

**규칙 통일 — D11 결정 1 · D12 결정 4 의 범위.** 두 결정은 지금까지 "CRM 에서 사람이 승인한 뒤의 1:1 발송"만 다뤘습니다(검토서 §1.7). ① · ② 로 같은 원칙이 웹에도 닿습니다 — **경매장 사진(K Car · 오토벨)과 경매 출품 정보는 CRM 승인을 거친 것만 밖으로 나가고, 길은 둘뿐**: (a) STUDIO 가 만든 웹페이지(CRM 요청 → STUDIO 시안 → CRM 승인키 승인 → 배포) (b) CRM 1:1 발송(Meta 공식 API, FR-6.11 · S2). 그 밖은 그대로입니다: 낙찰가 · 시작가 원값 · 평가점 · `ext_lot_id` 는 어느 길로도 나가지 않고(고객에게는 CRM 승인 뒤 제시 가격만, §3 D4), 차량번호 · 전체 VIN 은 파일 · 메시지 · 로그 · 문서 · 시험에 넣지 않으며, 번호판 가림은 웹 관리 화면 설정(기본 "필수")을 따릅니다 — "필수"면 가림이 확인되지 않은 사진은 시안에서 **빼고 셉니다**(오류가 아님, `draft.ready.photosDropped.plateMasking`). KOLON 은 두 길 모두에서 빠집니다 — 웹: CRM 이 요청 단계에서 거절(수집기 · 웹 계약도 거절), 1:1: METHOD 3 가 발송 계획 본문 · 출품 키에 KOLON 출품을 넣지 않고(추천이 KOLON 뿐이면 보내지 않고 영업 담당자 `KOLON_ONLY`, 내부 화면의 추천 목록에는 남음) KOLON 출품 키가 든 계획(이전에 저장된 것)은 승인할 수 없음(`KolonLotError` — 반려). Catalogue-STUDIO 의 쇼룸 카탈로그(`build_html.py`, external = G9 촬영 사진만)는 이 결정의 대상이 아닙니다.

**결정한 설계 (기본값).**

| 영역 | 결정 |
| --- | --- |
| 계약 | **`g9-studio/1`** — 세 저장소가 같은 글(CRM `packages/agent/src/studio/contract.ts` · 수집기 `collector/src/crm/studio_data.ts` · Catalogue-STUDIO `web/studio`). 본문 UTF-8 JSON 262,144 바이트까지: 봉투 `{kind: "g9-studio/1", type: <routing key>, requestId: <소문자 hex 32>, siteId: "g9-promo", from: crm\|aaa\|studio, at: <ISO, Z>}` + 그 종류의 값(같은 층, `payload` 객체로 와도 읽음), 모르는 칸은 무시. 메시지에 승인키 · 비밀 값 · 차량번호 · 전체 VIN · `ext_lot_id` · 시작가 · 낙찰가 원값 · 평가점 · 고객 정보가 없음 |
| 8단계 ↔ 메시지 | ① CRM 요청 = `draft.request`(crm → studio) `{reason: manual\|stock\|price\|schedule, ref: {photoPrefix} \| {stockIds}}` ② STUDIO 시안 생성 시작 = `draft.started`(studio → crm) ③ COLLECTOR 자료 요청 = `data.request`(studio → aaa) `{ref}` → 수집기가 `data.ready`(aaa → studio) `{feed: g9-inventory-feed/2 \| null, excluded: {kolon, noVis, noData, unmapped, other}, error?}` ④ STUDIO 전송 데이터 수령 확인 = `data.received`(studio → aaa · crm) `{ok, vehicles, photos, missing}` ⑤ STUDIO 시안 생성 완료 · ⑥ CRM 시안 정보 송부 = `draft.ready`(studio → crm) `{draftId, previewUrl, versionName, expireTime, configVersion, vehicles, photos, photosDropped: {plateMasking, missing}}` (실패는 `draft.failed` `{stage: data\|photos\|build\|check\|deploy\|register, code}`, 수집기 답을 10분 넘게 못 받으면 `data/timeout`) ⑦ CRM 승인 · 배포 = 서명 HTTPS `crmApproveDraft`(MQ 아님) ⑧ MQ VM 전송 = `draft.released`(crm → studio) `{draftId, versionName, liveUrl, releaseName}` |
| MQ 토폴로지 (⑥) | MQ VM 의 새 vhost **`/studio`**, CRM 키트 `cloud/rabbitmq/definitions.json` 이 선언(클라이언트는 아무것도 선언하지 않고 passive 확인만): 교환기 `studio.flow`(topic, durable) · `dlx.studio`(direct). 큐(durable, `x-dead-letter-exchange dlx.studio`, `x-dead-letter-routing-key <큐>.dlq`): `studio.in`(`draft.request` · `data.ready` · `draft.released` — STUDIO 가 읽음) · `aaa.studio`(`data.request` · `data.received` — 수집기) · `crm.studio`(`draft.started` · `data.received` · `draft.ready` · `draft.failed` — CRM). DLQ `studio.in.dlq` · `aaa.studio.dlq` · `crm.studio.dlq` 는 `dlx.studio` 에 자기 이름으로 묶임 |
| 계정 · 권한 | `crm`(있음, CRM VM) · `aaa`(있음, 수집기 VM) · **`studio`(새로, STUDIO VM `g9-studio`)** — 비밀번호 파일 `/srv/g9-mq/creds/<계정>.pass`(root 0600). `/studio` 권한(configure · write · read): crm `^$` · `^studio\.flow$` · `^crm\.studio$`, aaa `^$` · `^studio\.flow$` · `^aaa\.studio$`, studio `^$` · `^studio\.flow$` · `^studio\.in$`. **topic 권한**(`studio.flow` 쓰기 routing key, 읽기 `.*`): crm `^(draft\.request\|draft\.released)$`, aaa `^data\.ready$`, studio `^(draft\.started\|data\.request\|data\.received\|draft\.ready\|draft\.failed)$` — 자기 몫이 아닌 종류를 보내면 브로커가 채널을 닫음(403). `studio` 는 `/vector` · `/crm` 권한이 없음. 실제 RabbitMQ 3.12 에서 확인(아래 검증) |
| 보내기 · 받기 | 보내기: confirm 채널 · `mandatory`(되돌아오면 오류) · `persistent` · `application/json` · `message_id` 무작위 32 hex · `correlation_id = requestId` · `type = routing key` · `app_id` crm\|aaa\|studio · `timestamp`. 받기: 수동 ack · prefetch 4 · 도착 순서대로 하나씩. 계약이 아닌 메시지와 처리 중 오류는 한 줄 로그(종류 · 요청 번호 앞 12자 · 이유 코드) 뒤 `nack(requeue=false)` → DLQ(CRM 은 처리 중 오류를 1 · 5 · 15초 뒤 세 번 더 해 본 뒤 — DLQ 는 다시 읽지 않으므로). 같은 requestId 는 멱등. `/studio` 의 `.dlq` 큐 셋은 MQ VM 정책 `studio-dlq`(7일 · 1000건, 오래된 것부터 버림 — 큐를 지우지 않고 바꿀 수 있게 큐 인수가 아니라 정책) |
| CRM 요청 (①④) | 관리 화면 **웹 시안**(`/web-drafts`): 사진 폴더(`photos/2026-10-06/글로비스_1135/` 꼴) 또는 재고번호(VIS 8자리, 50개까지) + 사유 + 요청자 → `crm_web_drafts`(마이그레이션 `013_web_drafts`) 한 줄 → `draft.request`. 같은 일을 `crm studio request --photo-prefix P \| --stock-ids A,B [--reason] [--by]`. 입력은 앞의 `gs://` · `g9-g9auto-data/` 를 떼고 끝 `/` 를 붙여 받음(③ 의 "g9-g9auto-data/photos/2026-10-06/글로비스_1135" 그대로 됨). 참조 값 검사: 경매일이 날짜인지, `..` · 역슬래시 · 제어 문자 · 앞뒤 공백 없음, 차량번호 · 17자리 VIN 모양(대소문자 무관) 없음, **KOLON 회차 폴더(KOLON · 코오롱 · 오토허브)는 요청 단계에서 거절**, 수집기가 K Car · 오토벨로 알아보지 못하는 회차 이름(`siteOfRound` 와 같은 표: 글로비스 · 오토벨 · 현대글로비스 · glovis · autobell · kcar · 케이카 · kcarauction)도 거절, VIS 는 중복 없이 1~50개. `CRM_STUDIO_ENABLED=0`(관리 화면 서비스 · CLI)이면 요청 · 배포 알림을 보내지 않음(`g9-crm-studio` 를 끄는 것만으로는 관리 화면이 계속 보냄). 브로커가 확인하지 않은 요청은 줄에 "다시 보낼 것"으로 남고 서비스가 1분 뒤부터 다시 보냄 |
| 시안 상태 | `crm studio events`(새 서비스 **`g9-crm-studio`**)가 `crm.studio` 를 받아 줄을 앞으로만 옮김: `requested → started → data_received → ready \| failed`, 승인 `ready \| approve_failed → approving → released \| approve_failed`, 대체 `→ superseded`(끝 — 아래). 같은 알림이 또 오면 "duplicate", 이미 더 간 줄에 늦게 온 알림은 "stale", CRM 이 만들지 않은 요청 번호는 "unknown" — 모두 ack(상태는 바꾸지 않음; 늦게 온 `data.received` 의 받은 자료 수와 진행 기록에 빠진 `draft.started` · `data.received` 단계는 채움). 그 요청의 알림이 하나라도 오면 `draft.request` 가 STUDIO 에 닿은 것이므로 브로커 확인을 잃은 줄도 "보냄"으로 둠. 행 잠금(`FOR UPDATE`) 안에서. `draft.failed` 의 코드는 짧은 토큰만 그대로(그 밖과 17자리 VIN 모양이 든 토큰은 `other` — 자유 문장 · 폴더 이름 · VIN 이 줄에 남지 않게). `draft.ready` 의 `versionName` 은 `sites/<사이트>/versions/<id>`, `previewUrl` 은 그 사이트의 미리보기 채널 주소(`https://<사이트>--….web.app` · `.firebaseapp.com`, 질의 · 조각 없음)여야 함(승인자가 승인 양식 옆에서 여는 링크). STUDIO 의 한도(자료 기다리기 10분 · 시안은 하나씩 · 빌드 한 번 30분)를 넘겨 움직이지 않을 때만 화면에 "STUDIO 응답 없음"(요청함 15분 · STUDIO 시작 15분 + 진행 중인 다른 시안마다 30분 · 자료 받음 35분) |
| CRM 승인 · 배포 (⑤) | 상세 화면(`/web-drafts/<요청 번호>`): 상태 · 진행 · 받은 자료 수 · 미리보기 링크(만료 시각) · 차량 · 사진 · 뺀 사진(번호판 가림 미확인 · 없음) · 웹 시안 id · 버전 · 설정 판. 승인 양식 = 승인자 이메일 + 승인키(`type=password` · `autocomplete=off`, CSRF). VM 이 `POST <CRM_WEB_FUNCTIONS_URL>/crmApproveDraft`(`x-g9-signature` = `CRM_WEBHOOK_SECRET`(앞뒤 공백 뗌)로 `"crmApproveDraft"` 와 본문을 서명, 웹 시험 벡터 4번을 그대로 재현) `{siteId, draftId, versionName, configVersion, approverEmail, approvalKey, requestId}` 를 **한 번**(다시 시도 없음, 30초). 승인은 `ready` · `approve_failed` 에서만, 행 잠금으로 한 번에 하나(5분 넘게 `approving` 에 멈춘 줄은 다시 할 수 있음 — 화면 목록에 "승인 끝나지 않음", 상세에 승인 양식과 "웹 관리 화면에서 배포 여부 확인" 안내). CRM 이 요청한 시안은 CRM 관리 화면에서만 승인(⑤) — 웹 관리 화면 `approveDraft` 는 CRM 요청 시안(`requestId` 가 있는 시안)을 거절하고(확인 · 반려만), 배포는 `crmApproveDraft` 로만. `stale` 은 시안을 만든 뒤 웹 문구 · 연락처 · 설정이 바뀐 것(재고 피드 /1 변경은 CRM 시안을 낡게 하지 않음). 200 → `released`(운영 주소 · release 이름 · 승인자 이메일 · 시각) · 403 `not-approver` · `bad-key`(잠김 시각) · `locked` · 409 `not-review` · `stale` · `expired` · `version-mismatch` · 401 · 응답 없음 → `approve_failed` + 코드, 한국어 문구(키는 화면에 다시 보이지 않음). **대체됨(`superseded`)**: 웹은 사이트마다 가장 나중에 등록된 CRM 시안 하나만 승인받음 — `registerDraft` 가 같은 사이트의 앞선 "검토 대기" CRM 시안을 대체하고 그 미리보기 채널을 지우며 알리는 MQ 메시지는 없음. CRM 은 두 길로 앎: 승인하려던 시안에 웹이 409 `superseded`(그 요청 번호의 시안일 때만) → `superseded`, 그리고 같은 사이트의 새 `draft.ready` 가 오면 그보다 먼저 준비된 줄(`ready`, 또는 마지막 거절이 `bad-key` · `locked` · `stale` · `expired` · `version-mismatch` 라 웹에서 검토 대기였음이 확실한 `approve_failed`)을 행 잠금 안에서 곧바로 `superseded` — `draft.ready` 의 봉투 시각과 미리보기 만료 시각이 **둘 다** 앞선 줄만(STUDIO 가 늦게 보낸 앞선 시안의 `draft.ready` 는 아무것도 대체하지 않음). `approving` · 응답 없이 끝난 승인(`http-*`) · `not-approver` · 다른 사이트 줄은 건드리지 않음(배포되었을 수 있음 — 다시 승인하면 웹이 답함). 대체됨은 끝: 승인 양식 없음 · 미리보기 주소는 링크가 아님(웹이 지움) · 승인 시도는 웹을 부르지 않고 거절, 진행 기록에 `superseded`, 로그 `studio superseded request=… by=…`. Apps Script 화면에는 시안 요청 · 승인 종류가 없음(버킷 요청으로는 승인할 수 없음) |
| MQ VM 전송 | 200 뒤 곧바로 `draft.released`. 브로커가 확인하지 않으면 줄에 남고 `g9-crm-studio` 가 1분 뒤부터 다시 보냄(한 번 확인되면 끝). 본문은 STUDIO 가 받는 모양 그대로 검사(시안 id · `versionName`/`releaseName` 200자 · 공백 없음 · https 운영 주소 — 웹 200 답의 `releaseName` 도 같은 규칙, 아니면 `bad-answer`) |
| 접속 정보 | CRM VM: `g9crm cred import-mq` 가 `CRM_STUDIO_AMQP_URL=amqps://crm:…@g9-mq…:5671/%2Fstudio` 를 더 씀(없으면 `CRM_AMQP_URL` 의 vhost 를 `/studio` 로 바꿔 씀), crm 계정만 받음, 저장 뒤 `g9-crm-sync` · `g9-crm-studio` · `g9-crm-admin` 재시작. 관리 화면 서비스가 `mq.env` · `web.env` 를 읽음(요청 · 승인). 수집기 VM: `g9mq cred export aaa` → `sudo g9 cred import-mq`(`/studio` · `/vector`). STUDIO VM: `g9mq cred export studio`(`vhost: "/studio"`, `vhosts: ["/studio"]`) → `sudo g9studio cred import-mq`(STUDIO 키트 — `bootstrap_studio.sh` 가 이미 옮김). 둘 다 Cloud Shell 한 줄(값은 화면 · 파일에 남지 않음) |
| 상태 · 확인 | `sudo g9crm status` 의 `[웹 시안]`(MQ 상태 · 받음 · 형식 오류 · 보냄 · 상태별 건수 · 승인 꺼짐 여부 — `/run/g9-crm-studio/status.json`, 비밀 없음) · `sudo g9crm studio`(목록) · `sudo g9crm studio-sync`(한 번 연결 · 쌓인 알림 받기 · 못 보낸 것 다시 보내기) · `sudo g9crm log studio` · `sudo g9mq status`(`/studio` 권한 · topic 권한 · 큐) (v1.32 — 키트 0.12.0: 줄 이름 `[STUDIO]`, 고객 사진 페이지 스위치를 같은 줄에 — §3 D28) |
| 버전 | 키트 **0.6.3**(세 패키지 · lock · `KIT_VERSION` · `cloud/VERSION`). Apps Script 는 바뀌지 않음(`crm-0.6.0` 그대로) |

**전송 X7 (§3 D2 에 더함).**

| 전송 | 보내는 객체 → 받는 객체 | 데이터 값 | 방법 | 계약 |
| --- | --- | --- | --- | --- |
| X7 | CRM ↔ STUDIO VM ↔ AUTO AUCTION ANALYSIS(수집기), 그리고 CRM → 웹 함수(승인) | CRM → STUDIO: 사유 · 참조 값(사진 폴더 접두어 또는 VIS) · 배포 결과(시안 id · 버전 · 운영 주소 · release). STUDIO → 수집기: 같은 참조 값 · 수령 수. 수집기 → STUDIO: 재고 피드 `g9-inventory-feed/2`(K Car · 오토벨 차량 제원 · 옵션 · 사진 객체 이름 · md5 · 번호판 가림 여부, 가격은 `fobUsd` 뿐) · 뺀 수. STUDIO → CRM: 단계 · 수 · 미리보기 주소 · 실패 단계 · 코드. CRM → 웹: 승인자 이메일 · 승인키(한 번) · 시안 id · 버전 | MQ VM `/studio`(AMQPS 5671 · 자체 CA · 계정 3개 · topic 권한) + 서명 HTTPS 하나(`crmApproveDraft`) | 이 절 · `g9-studio/1` · Catalogue-STUDIO `web/shared/src/inventory.ts`(/2) · `web/functions/src/drafts.ts` |

**데이터 경로와 개인정보.**

| 경로 | 가는 것 | 가지 않는 것 |
| --- | --- | --- |
| CRM → MQ (`draft.request` · `draft.released`) | 사유 · 사진 폴더 접두어 또는 VIS · 시안 id · 버전 · 운영 주소 · release 이름 | 승인키 · 승인자 이메일 · 고객 정보 · 가격 · 차량번호 · 전체 VIN |
| MQ → CRM (`crm.studio`) | 단계 · 수(차량 · 사진 · 뺀 사진) · 미리보기 주소 · 만료 · 실패 단계 · 코드 | 피드 · 사진 · 객체 이름(수집기 ↔ STUDIO 사이에서만) |
| CRM VM → 웹 함수 (`crmApproveDraft`) | 사이트 · 시안 id · 버전 · 설정 판 · 승인자 이메일 · **승인키**(이 한 번) · 요청 번호 | 고객 정보 · 시안 내용 |
| 웹 함수 → CRM | 운영 주소 · release 이름 · 채널별 게시 상태 | 키 · 다른 멤버 정보 |
| CRM DB `crm_web_drafts` | 참조 값 · 요청자 이름 · 단계 기록 · 수 · 주소 · 웹의 거절 코드 · 승인자 이메일 · 시각 | 승인키 · 메시지 본문 |
| 로그 · 상태 파일 | 종류 · 요청 번호 앞 12자 · 결과 단어 · 오류 코드 · 건수 | 키 · 이메일 · 폴더 이름 · 주소 · 비밀번호 |
| 버킷(Apps Script) | 없음 — 웹 시안은 버킷 다리에 실리지 않음 | — |

**바깥으로 나가는 연결 (egress).** CRM VM 에 새 목적지는 없습니다 — `crmApproveDraft` 는 웹 게시 인계(X6)와 같은 함수 주소(`CRM_WEB_FUNCTIONS_URL`, Cloud NAT 경유 HTTPS)이고, MQ `/studio` 는 VPC 안 5671(방화벽 `g9-allow-amqps`, 서울 서브넷)입니다. 키트의 방화벽 규칙은 모두 **들어오는 쪽**이라 나가는 목적지 허용 목록은 방화벽이 강제하지 않습니다(§9, 검토서 §3) — 강제하려면 Cloud NGFW FQDN 규칙이나 나가는 프록시가 필요합니다. STUDIO VM(같은 VPC · 서브넷)은 MQ 5671 · 수집기 버킷(`photos/` · `crm/render/` 읽기만, IAM 조건) · 웹 프로젝트 Firebase Hosting(미리보기 채널) · 웹 함수(`siteConfig` · `registerDraft`, `CI_WEBHOOK_SECRET`)로 나가며 그 설치 · 권한은 STUDIO 키트(Catalogue-STUDIO)가 맡습니다. 승인 전 경매장 사진이 VM · 비공개 버킷 · MQ 밖에서 보이는 곳은 **미리보기 채널 하나**(링크를 아는 사람, 기본 7일 만료)이고 ① 이 그것을 받아들였습니다.

**구현.** `packages/agent/src/studio/{contract,settings,client,approve,flow,service}.ts` · `storage/web-drafts.ts` · `storage/migrations.ts`(`013_web_drafts`) · `admin/web-drafts.ts` · `admin/server.ts`(웹 시안 탭) · `cli.ts`(`studio request | events | status`, 관리 화면 연결) · `mq/client.ts`(`checkExchange` · `appId` · `TOPOLOGY_MISSING`) · `cloud/status-file.ts` · `cloud/{setup_mq_vm.sh,g9mq,rabbitmq/definitions.json,g9crm,setup_crm_vm.sh,bootstrap.sh,systemd/g9-crm-studio.service,systemd/g9-crm-admin.service}`. 키트 0.6.3.

**검증.** `npm run build` · `npm run typecheck` 통과, 시험 760건 통과 · 건너뜀 0 — 기준 브랜치(키트 0.6.1)와 합친 뒤 35파일 778건 통과 · 건너뜀 0(이번 단계 전 718 — 이 환경에는 RabbitMQ 3.12 와 PostgreSQL 16 이 있어 실제 브로커 · DB 시험도 돎): 새 `studio.test.ts` 37 — 계약(참조 값: K Car · 오토벨 폴더 · VIS 통과, KOLON · 코오롱 · 오토허브 · 차량번호 모양 · 17자리 VIN · 없는 날짜 · `..` · 역슬래시 · 51개 · 중복 거절; `draft.request` · `draft.released` 본문 그대로; `crm.studio` 메시지 거절 22가지 — 종류 · routing key · `type` · `correlation_id` · `from` · `app_id` · 사이트 · `at` · 크기 · 형식 · 각 종류의 값), 설정(`CRM_STUDIO_AMQP_URL` · `CRM_AMQP_URL` 에서 `/studio` 만들기 · vhost · amqps · CA, 오류에 비밀번호 없음; 승인 설정 · 비밀 값 앞뒤 공백 뗌), 메모리 브로커 `/studio`(보내기 속성 · `studio.in` 에만 도착, 알림으로 상태 이동 · 중복 · 늦은 알림 · 모르는 요청은 바꾸지 않고 ack, 계약 밖 3종 · 처리 오류 → `crm.studio.dlq`, topic 권한 밖 → `ACCESS_REFUSED` 와 재연결, 라우팅 불가 → `NO_ROUTE`, nack, 토폴로지 없음 → `TOPOLOGY_MISSING`, 브로커 꺼짐 → 기록 · 1분 뒤 한 번 다시 보냄), 승인(웹 시험 벡터 4번 재현, 200 → `released` · `draft.released`, 키가 DB · 로그 · 메시지에 없음, 403 `not-approver` · `bad-key` → 고친 키로 다시, 응답을 잃은 승인(웹은 배포) → `approve_failed` `http-0` → 다른 승인자 409 · 틀린 키 403 → 같은 승인자 다시 → 웹 200 `already` → `released` · `draft.released` 한 번, 409 4종 · 409 `superseded` → 대체됨(끝, 다시 승인해도 웹을 부르지 않음) · 같은 사이트의 새 `draft.ready` 가 앞선 `ready` · 틀린 키 줄을 대체하고 승인 중 · 응답 없음 · 다른 사이트 · 늦게 온 앞선 시안은 그대로 · 5회 잠김 · `locked` · 401 · 응답 없음 · 입력 검사는 웹을 부르지 않음, 바쁨 · 5분 뒤 다시, 확인 안 된 `draft.released` 한 번 다시), 관리 화면(CSRF · KOLON 거절 · 목록 · 상세 · 승인 양식 · 틀린 키 403 에 키가 다시 보이지 않음 · 대체됨 시안은 승인 양식 없음 · 미리보기 링크 아님 · 목록 승인 대기 수에서 빠짐 · 배포 뒤 409 · MQ · 웹 설정이 없을 때 문구), CLI(`studio status` · `request` 의 설정 · 입력 오류 종료 2 · 출력에 비밀번호 없음), Apps Script 요청 종류로는 승인 불가, 키트(`definitions.json` 토폴로지가 계약과 같음, `setup_mq_vm.sh` 권한 · topic 권한 문자열 — 각 계정의 쓰기 패턴이 자기 종류에만 맞음, `bash -n` 6개, 유닛 · `UNITS` · 관리 화면 env, root 에서 `g9mq cred export` 세 계정 · `g9crm cred import-mq` 가 crm 만 받고 `/studio` 주소를 쓰며 세 서비스를 다시 시작). `mq-live.test.ts` +2 — **실제 RabbitMQ 3.12**(`setup_mq_vm.sh` 시험 모드): `/studio` 권한 · topic 권한 표가 계약 그대로, `studio` 는 `/vector` 거부, `crm` 의 `studio.in` 읽기 · 큐 선언 · `data.ready` 보내기 거부(`write access to topic 'data.ready' … refused for user 'crm'`), `aaa` 의 `crm.studio` 읽기 거부, `studio` 의 `draft.request` 거부; 대역 STUDIO(`studio` 계정) · 대역 수집기(`aaa` 계정)와 8단계 끝까지 — `draft.released` 가 `studio.in` 에 도착 · 계약 밖 알림 `crm.studio.dlq` 1건 · `crm studio request` 종료 0 · `crm studio events --once` 가 알림 3건 반영. `postgres-live.test.ts` +1(실제 PostgreSQL 16: 같은 알림이 동시에 두 번 → 한 번 적용, 승인 두 번 동시 → 한 번 잡힘). `storage.test.ts` 마이그레이션 목록. 키트: `make_kit.sh` 0.6.3(비밀 검사 통과, 새 유닛 · `definitions.json` 포함), `systemd-analyze verify`(이 환경에 `/opt/node` 가 없다는 것 말고 문제 없음), 임시 루트에서 `g9crm status` 의 `[웹 시안]` 줄, 관리 화면을 띄워 웹 시안 탭(설정 없을 때 문구) 확인. **실제 STUDIO VM · 수집기 v7.12.2 · 웹 `crmApproveDraft` 와는 미확인** — 세 VM 과 웹 함수를 설치한 뒤 `cloud/README.md` 18장 순서로 한 번 끝까지.

**사용자 확인이 남은 것 (기본값으로 동작, §12).**

| # | 내용 | 기본값 |
| --- | --- | --- |
| Q117 | `crm_web_drafts` 의 승인자 이메일 · 요청자 이름을 얼마나 둘까 | 지움 없이 남김(웹 감사 기록과 같음). 정하면 그 기간 뒤 이메일만 지우는 작업을 더함 |
| Q118 | 수집기(aaa) · STUDIO(studio) 접속 정보 옮기기 | Cloud Shell 한 줄씩(bootstrap 이 명령을 보여 줌 — 수집기 `g9 cred import-mq`, STUDIO `g9studio cred import-mq` — STUDIO 키트의 `bootstrap_studio.sh` 도 옮김). bootstrap 이 다른 VM 에 직접 넣지 않음 |
| Q119 | MQ VM 의 Debian · RabbitMQ 판(⑥ "구현 완료") | 지금 설치 그대로(Debian 12 · Debian 패키지 RabbitMQ) — 이번 판은 `/studio` 만 더함. Debian 12 일반 보안 지원은 끝났고 LTS 기간에 있음: 판 올리기는 새 VM 으로 따로(같은 키트, 스냅샷 뒤) |
| Q120 | CRM 관리 화면에는 사람별 로그인이 없음 — 누가 승인했나 | 승인의 증명은 웹이 확인하는 승인자 이메일 + 그 사람의 승인키(5회 잠금, 감사 `via: "crm"`). 관리 화면에 닿는 것은 CRM VM 에 IAP SSH 를 할 수 있는 계정뿐. CRM VM 이 침해되면 그때 입력되는 키를 가로챌 수 있음(검토서 E 안의 위험) — 키 교체 · 잠금으로 줄임 — **v1.45(키트 0.12.11, §3 D37) 소유자 결정 "VM 보관 + 로그인 토큰":** 전용 주소의 [사진 페이지 승인]은 사람별 Google 로그인(승인자 역할 · 30분 안 · `auth_time`)이 증명이고 키는 VM 에 보관(`sudo g9crm cred set studio-key`), 요청한 계정 = 등록된 STUDIO 멤버(Q208). STUDIO 감사에는 등록된 이메일 · `via: "crm"` 으로 남음(키를 넣은 것과 같음 — 누가 눌렀는지는 CRM `crm_web_drafts.approve_requested_by` 와 진행 단계 `crmApproveRequest`). CRM VM 침해 시 키 없이도 고객 페이지 배포 가능(위험 받아들임) — 키 교체(STUDIO 에서 바꾸고 다시 등록 — 바꾸지 않은 VM 은 한 번 거절된 뒤 멈춤) |
| Q121 | 응답 없이 끝난 승인(시간 초과 · 끊김) | **닫힘(v1.31 보완)**: CRM 은 그 자리에서 배포 여부를 모름 → `approve_failed`(`http-0`). 같은 승인자가 관리 화면에서 다시 승인하면 웹 `crmApproveDraft` 가 그 요청 번호 · 버전 · 설정 판으로 이미 배포한 시안을 승인키를 다시 확인한 뒤 같은 배포로 200 `already: true` 로 답하고(두 번 배포 · 두 번 게시 없음), CRM 은 `released` 로 적고 `draft.released` 를 한 번 보냄. 다른 승인자 · 다른 요청 번호에는 그대로 409 `not-review` |
| Q122 | 웹이 앞선 CRM 시안을 대체한 것(같은 사이트에 CRM 요청 둘 이상)을 CRM 이 아는 길 | 대체를 알리는 MQ 메시지가 없음 → 새 `draft.ready` 로 추정(봉투 시각 · 미리보기 만료가 둘 다 앞선 `ready` · 검토 대기였음이 확실한 `approve_failed` 만)하고, 그 밖은 승인 때 웹의 409 `superseded` 로 앎. 계약에 `draft.superseded`(studio → crm)를 더하면 추정이 필요 없음 — 세 저장소를 함께 바꿔야 함 |

### D28. Q99~Q112 결정 · 정형 문구 · STUDIO 사진 페이지 링크 · ERP 계약서 파일 규칙 · 0.11.0 위에 올림 (사용자 답, v1.32 — 키트 0.12.0 · 보충 0.12.1 · v1.33 진행 표시 0.12.2)

사용자 답(2026-10-17, 원문 그대로 — Q107 · Q108 은 따로 쓴 답이 없어 기본값대로):

| # | 답(원문 그대로) | 뜻 | 반영 |
| --- | --- | --- | --- |
| Q99 | "답을 받은 뒤 파일 찾기 규칙을 정함>Automotive-ERP \| 재고관리대장 g9 참조>계약서 명 생성 규칙, 저장 위치 설명(현재 별도 Google cloud 특정 경로 폴더 저장)" | 계약서 파일 이름 · 저장 위치는 AUTOMOTIVE-ERP(재고관리대장 G9)의 규칙을 따름. 지금은 Google 클라우드의 정해진 폴더 | 아래 'ERP 계약서 파일' 표 — 키트 0.13.0 의 근거. **이 판에는 계약서 발송 없음** |
| Q100 | "PI 발송 가능" | P/I 도 CRM 에서 보낼 수 있음(0.13.0) | ERP 는 정식(FINAL) 계약서만 폴더에 올림 → P/I PDF 는 폴더에 없음 — 출처는 Q123 |
| Q101 | "계약서 사본=현재 별도 Google Cloud 특정 경로 폴더 저장>향후 GCP전용 버킷 저장 예정" | 보관 장소는 ERP 쪽 폴더(나중에 GCP 전용 버킷). CRM 은 오래 두는 사본을 만들지 않음 | 0.13.0: 보낼 바이트만 초안 때 고정하고 보낸 뒤 지움(검토의 기본값 '사본 1년'은 하지 않음) |
| Q102 | "현재 Telegram Business 이용 중, 계약서 PDF \| 사진 STUDIO 링크" | 계약서 PDF 는 회사 Telegram 계정으로(0.13.0 — 세션 호출 5 → 7), 사진은 STUDIO 페이지 링크(이 판) | 이 판: 세션 호출 5가지 그대로 — 링크는 글로 보냄 |
| Q103 | "현재 승인 담당1인 한정" | 승인자 한 명. 미리 보기와 '입금 계좌 = G9 계좌' 확인 체크가 안전장치 | 계좌가 든 초안은 체크 없이 승인할 수 없음(화면 · VM 관리 화면 · VM 이 모두 확인) |
| Q104 | "인쿼리 입력 탐색 차량>사진전송 입력>AAA GCP버킷 저장>CRM 사진 저장 주소 참조>CRM 전송 승인>고객 정보 전송(사진+차량 정보-정규화 값)" | 문의로 찾은 차 → 담당자가 사진을 요청 → 수집기가 자기 버킷에 사진을 둠 → CRM 은 참조 값(VIS)만 보냄 → STUDIO 페이지(사진 + 정규화 차량 정보) → CRM 승인 → 고객에게. KOLON 은 답에 없음 → 키트 0.11.0 의 KOLON 제외(§3 D27 ⑧ — 1:1 METHOD 3 에서도 뺌, D19 를 바꿈)를 그대로 두고, 사진 페이지 요청도 출품이 모두 KOLON 인 차는 CRM 이 먼저 거절(STUDIO · 수집기도 거절) | 화면 [사진 페이지 요청] → `STUDIO_REQUEST` → VM 관리 화면 승인키 승인 → 정형 문구 T11 [링크 보내기]. 다만 STUDIO 계약 쪽 제약 넷(아래) 때문에 **고객 사진 페이지는 기본 끔** — Q125. KOLON 은 Q124 로 다시 |
| Q105 | "한정 필요 없음, 허용 가능 범위 모든 대상" | 사진 페이지 링크 · 차량 제안은 수신 거부(전체 · 광고)가 아닌 고객 모두에게. 30일 답장 규칙 · 7일 1번 상한 없음 | 차량 제안(T11 · 사진 페이지 링크)은 광고 · 전체 수신 거부만 막음 — 바이어에 이어진 다른 고객의 거부도 |
| Q106 | "읽기 전용 연결 추천" | Catalogue-STUDIO 를 읽기 전용으로 붙임. 키트 0.7.1 의 설치 여부는 답에 없어 기본값(설치하지 않은 것으로 봄) — **v1.32 보충: 틀림**, 사용자 VM 은 0.8.0 전에 0.6.3 또는 0.7.1 을 거침 | 브랜치는 키트 0.11.0 이 새 마이그레이션 `012_web_posts` · `013_web_drafts` 로 합쳤고 0.12.0 은 그 위에 `014_templates`. 옛 이름 `007_web_posts` · `008_web_drafts` 는 키트 0.11.1 · 0.12.1 이 받아들임(아래 '0.11.0 위에 올림'). Q106 의 확인 '새 배포가 앞서 보낸 주소의 내용을 바꾸나'는 STUDIO 코드로 **예**(사이트 주소 하나 — 아래 ③). 번호판은 웹 설정(기본 필수 — 가림이 확인되지 않은 사진은 시안에서 뺌, §3 D27) |
| Q107 | (따로 쓴 답 없음 — 기본값 다)) | 정형 문구 = 거래 진행 안내 + 차량 제안, 요청 2 의 '템플릿' = STUDIO 페이지 | T01~T10 거래 진행 · T11 차량 사진 페이지 안내 |
| Q108 | (따로 쓴 답 없음 — 기본값 나)) | 직원이 지금 쓰는 정형 문구 없음 → ko/en v1 초안을 새로 써서 승인받음 | v1 은 **승인 대기**로 설치 — 사용자가 읽고 승인하기 전에는 화면에 나오지 않음 |
| Q109 | "ko·en" | 한국어 · 영어 | ko · en(ru · ar 없음) |
| Q110 | "선택>넣을 수 있음." | 금액 · G9 계좌를 넣을 수 있음(선택 변수). 계좌는 ERP 판매자 설정(`settings.seller`)에서만 — 손으로 치지 않음 | T04 송금 안내 · 모든 초안의 계좌 검사 |
| Q111 | "CRM고객 명단은 1회 이상 계약 거래 고객, 처음 연락 상대 아님. 처음 연락 상대 표식[최초 연락]>연락 회수 제한 없음" | 서비스 안내의 근거는 ERP 계약. 받은 글도 보낸 글도 없는 상대는 **[최초 연락]** 표시만, 건수 제한 없음 | `data.first_contact` · 화면 · 승인 카드 표시. 막지 않음(받은 글에 답하는 T01 · T02 만 그 상대에게 거절) |
| Q112 | "0.11.0 정형 문구·STUDIO 링크 → 0.12.0 계약서 → 0.13.0 사진 앨범" | 세 판 | 이 판 = 0.12.0 — 번호는 하나씩 밀림(아래 '판 번호') |

**판 번호.** Q112 의 세 판은 번호가 하나씩 밀립니다 — 0.11.0 은 웹 게시 인계 · 웹 시안을 0.10.0 에 합친 판(PR #2 `c5a3a49`, §3 D26 · D27 — v1.30 · v1.31)이 썼습니다. 그래서 정형 문구 · STUDIO 링크 = **0.12.0(이 판)**, 계약서 = 0.13.0, 사진 앨범 = 0.14.0. 아래의 '0.13.0' · '0.14.0' 은 그 뜻입니다(사용자 원문의 번호는 그대로 둠).

**ERP 계약서 파일 — AUTOMOTIVE-ERP 업무 규칙(Q99 · Q100 · Q101, 키트 0.13.0 의 근거).** 사용자가 가리킨 규칙서 `automotive-erp/docs/spec/02-업무규칙.md` R-13.5~R-13.9(읽기만 — ERP 앱 · 원장은 열지 않음).

| 항목 | ERP 규칙 | 0.13.0 에 뜻하는 것 |
| --- | --- | --- |
| 계약서 번호 (R-13.5) | `{회사}_` + 계약일 `yymmdd`(설정에 따라 `yyyymmdd`) + `-NN`, 예 `G9_260904-01`. 포함 차량은 대표 차량의 번호 | 파일 이름에 **계약서 번호가 없음** — 파일은 번호가 아니라 모델 · VIN8 로 찾음 |
| 파일 이름 (R-13.6) | 정식 **`CONTRACT_{모델}_{VIN8}_{바이어}_{차수}.pdf`**, P/I **`PI_{모델}_{VIN8}_{바이어}.pdf`**. 모델 = 문서 차량 모델(대문자 · 영숫자)을 `-` 로 잇기(없으면 `CAR`), VIN8 = 차마다 VIN 끝 8자리를 `_` 로 잇기, 바이어 = `{ISO}.{이름 대문자}({국적 한글})`, 파일 금지 문자는 `-`. 같은 계약서의 열쇠 = `{구분}_{모델}_{VIN8}` | VIN8 = VIN 10~17자리 = VIS(Q34)와 같은 자리. 지금 거울은 VIN 끝 6자리만 들임(Q90) → 0.13.0 은 거울 줄에 VIS(끝 8자리)를 더해 열쇠로 맞춤(VIN 전체는 여전히 들이지 않음) |
| 차수 (R-13.4 · R-13.6) | `01` · `02` …(작성 · 입금 · 차량 추가 · 금액 수정마다 +1), P/I 는 차수 없음, 끝나면 `final`(모든 차 판매완료 · 완결) · `terminated`(파기) | 같은 계약서가 차수마다 이름이 바뀜. 진행 중 폴더에 **같은 계약서의 낮은 차수 파일이 남을 수 있음** — ERP 의 갱신(R-13.9 4번)은 옛 표기의 같은 차수만 지우고 옛 표기의 낮은 차수는 새 접두어로 이름만 바꿈(차수는 그대로), 지금 표기의 낮은 차수는 지우지 않음. 0.13.0 은 열쇠마다 가장 높은 `_NN` 을 골라야 함(`final` · `terminated` 가 되면 ERP 가 차수 파일을 지움) |
| 폴더 (R-13.7 · 03-데이터 D-7.4) | **진행 중 폴더**(차수 파일 `_NN`) · **완료 폴더 › 달 폴더**(`final` · `terminated`, 완료일의 달). 폴더는 ERP 앱에서 사용자가 고른 폴더(File System Access 핸들)이고 '진행 중 계약서' · '완료된 계약서' 는 앱의 표시 이름(`LF_LABEL`) — 실제 폴더 이름은 다를 수 있음. 달 폴더 이름은 설정 `settings.drive2.doneFmt`(기본 `{YYYY}년{M}월`, 예 `2026년9월` — `{YYYY-MM}` 등도 됨, 표기가 달라도 같은 연월이면 같은 폴더). 그 밖에 말소증 · 마감 보고서 폴더. PC 와 동기화되는 Google 드라이브(Q101) | CRM 은 두 폴더(+ 달 폴더 한 단계)를 읽어야 함 — 폴더는 이름이 아니라 지정(Drive 폴더 ID)으로, 달 폴더는 형식에 기대지 않고 연월로 알아봄 — 지금 `erp/drive.ts` 는 지정 폴더 바로 아래 파일만 |
| 올리는 것 (R-13.7 · R-13.8) | 대표 차량 · 문서가 **FINAL**(정식) · 검사 범위(진행 · 완납 · 그 달에 끝난 종결)만. 검증(번호 · 바이어 코드 · 차량 금액 · 합계 · 날짜 · 결제 조건 · **판매자 계좌** · 완납 금액) 오류가 하나라도 있으면 올리지 않음 | **P/I PDF 는 폴더에 없음** — Q100 "PI 발송 가능"에는 출처가 필요(Q123). 폴더의 정식 계약서에는 판매자 계좌가 반드시 들어 있음 |
| 갱신 (R-13.9) | 내용이 바뀌면 **같은 이름으로 다시 올림**(내용 해시 비교), 옛 표기는 지우거나 이름 바꿈, `final` 이 되면 차수 파일을 지우고 완료 폴더로 | 같은 이름의 바이트가 바뀔 수 있음 → 0.13.0 은 초안 때 바이트를 고정(sha256)하고 승인 · 발송 때 다시 확인(검토 3.3 안 A 그대로) |

**키트 0.12.0 — 만든 것.**

| 영역 | 내용 | 코드 |
| --- | --- | --- |
| 정형 문구 등록부 | 마이그레이션 `014_templates` — `crm_templates`(유형 `T01`~ · 판 · 상태 승인 대기 · 사용 중 · 지난 판 · 목적 답장 · 서비스 · 차량 제안 · ko/en 본문 · 변수), 유형마다 사용 중인 판은 하나. v1 초안 11종을 **승인 대기**로 넣음(설치가 `crm templates seed` — 없는 유형만). 사용자가 `sudo g9crm templates` 로 읽고 `sudo g9crm templates approve all`(또는 유형마다) 하면 화면에 나옴. `templates retire <Txx>` 는 그 유형을 멈추고 `approve <Txx>` 로 다시 씀 | `messages/templates.ts` · `messages/templates-seed.ts` · `cloud/g9crm` |
| ERP 판매자 계좌 | 일 마감 원장의 `settings.seller`(이름 · 은행 · 계좌 · 예금주 · SWIFT 만 — 주소 · 전화 · 사업자 번호 · 도장은 안 들임)를 같은 불러오기 트랜잭션에서 `crm_erp_seller` 한 줄로. 계좌가 바뀌면 바뀐 시각 · 이전 끝 4자리를 남김. 원장에 없으면 빈 줄(그때는 계좌가 든 초안을 모두 거절). 상태 · 로그 · 화면 자료에는 **끝 4자리만**(`sudo g9crm status` 의 `[ERP 원장]` 아래 `바이어 N · 계약 M — …` 줄 다음의 `판매자 계좌 …NNNN` 줄, 바뀐 지 7일 안이면 `· 바뀜 <KST 시각>` — 판매자 줄을 쓴 불러오기가 한 번도 없으면 이 줄은 없음) | `erp/ledger.ts` · `erp/buyers.ts` · `erp/drive-cli.ts` |
| 계약 통화 | 거울 줄에 계약 문서의 통화(`ctDoc.terms.currency`) — `crm_erp_contracts.currency`. 금액은 고른 줄이 모두 같은 통화(KRW · USD)이고 그 통화의 금액이 있을 때만, 다른 통화 계약의 원화 환산을 계약 금액으로 쓰지 않음 | `014_templates` · `erp/ledger.ts` |
| 화면 요청 `TEMPLATE_DRAFT` | 화면은 참조만 보냄(유형 · 판 · 언어 · ERP 줄 `erp_vid` ≤10 · 사진 페이지 · T08 의 B/L · 선명 · ETA). VM 이 받는 사람을 정하고(대화의 고객, 또는 바이어의 Telegram 고객 — `BUYER_TG_DRAFT` 와 같음) 사용 중인 그 판인지 보고 **값을 VM 에서 다시 읽어** 글을 만듦 → 보통의 초안 발송 `draft-<id>`(제목 = 유형 이름, `data.template` = 유형 · 판 · 언어 · 목적 · 변수 이름 · ERP 줄 · 값 지문 · 고침 여부 · ERP 마감일 — ERP 값의 사본은 없음). 담당자가 글을 고치면 '고친 문구'(같은 검사, VM 이 읽은 ERP 값이 빠지면 거절). T04 는 고칠 수 없음. Telegram 고객에게만(WhatsApp 발송기 전) | `cloud/bridge.ts` `templateDraft` |
| 관문(초안 · 승인 · 발송 직전 세 번) | 아래 표 | `messages/gates.ts` · `v6/approvals.ts` · `telegram/user/sender.ts` |
| [최초 연락] (Q111) | 그 고객과 기록된 메시지가 하나도 없고(받음 · 보냄 · 직원 echo 모두) Telegram 에서 받은 글도 없고 보낸 발송도 없으면 `data.first_contact` — 대화 머리 · 보내기 칸 · 승인 카드에 표시, **막지 않음**. 받은 글에 답하는 T01 인사 · T02 문의 접수만 그 상대에게 거절(T10 감사 · 서비스 유형 · 직접 작성은 됨) | `messages/gates.ts` `firstContacts` · `messages/templates.ts` `ANSWER_TYPES` |
| 사진 페이지 요청 `STUDIO_REQUEST` (Q104) | 차량 제시 승인 카드의 [사진 페이지 요청] → VIS 1~50 → VM: Telegram 고객만 · CRM 출품 자료에 없는 VIS 는 개수와 함께 거절 · 출품이 **모두** KOLON 인 차는 거절 → MQ `/studio` 의 `draft.request {stockIds}`(사유 manual, 요청 번호는 화면 요청 번호에서 — 다시 보내도 한 번) · 누구를 위한 페이지인지 `crm_web_draft_links`(요청 줄과 한 트랜잭션). 사이트마다 열린 요청은 고객 페이지 · 관리 화면 · CLI 시안을 통틀어 하나 — 고객 요청은 다른 고객의 요청이나 관리 화면 · CLI 요청이 열려 있으면 거절, 관리 화면 · CLI 요청은 고객 요청이 열려 있으면 거절, 같은 고객의 새 요청만 자기 요청을 바꿈(관리 화면 · CLI 요청끼리는 지금처럼 웹이 앞선 것을 대체). 열림 = 만드는 중이고 마지막 단계에서 3시간 안, 또는 시안 준비 · 승인 중 · 승인 안 됨이고 미리보기 만료 전(`WebDraftRepository.openRequests`). 웹이 사이트마다 CRM 시안 하나만 검토받기 때문 | `cloud/bridge.ts` `studioRequest` · `studio/flow.ts` · `storage/web-drafts.ts` (v1.37: STUDIO 0.3.0 고객 페이지는 페이지마다 주소라 고객 요청끼리는 막지 않음 — 관리 화면 · CLI 공개 시안만 고객에게 이어진 공개 행이 열려 있을 때 거절 · 고른 사진 묶음은 `picks_request` — §3 D30) |
| 사진 페이지 승인 · 링크 | 시안 승인은 지금처럼 VM 관리 화면 '웹 시안'에서 승인키로만(§3 D27 ⑤). 고객에게 이어진 시안은 경고(공개 사이트 · 앞서 보낸 링크가 바뀜 · 자동 게시)와 **확인 체크**(`confirm_public`)가 있어야 승인, 사진이 0장이면 승인 양식 없음. 배포된 페이지는 화면 '사진 페이지'에 → [링크 보내기] = T11(`{{page_url}}`) | `admin/web-drafts.ts` · `cloud/templates.ts` |
| 고객 사진 페이지 스위치 — **기본 끔** | 아래 '고객 사진 페이지를 끈 채 내는 까닭' | `/etc/g9-crm/studio-pages.env` · `sudo g9crm studio pages on\|off` |
| 0.11.0 위에 올림 | 키트 0.11.0(PR #2 `c5a3a49` — 웹 게시 인계 §3 D26 · 웹 시안 §3 D27, 기준 가지 `claude/bold-shannon-mgwymm` 0.10.0 위) 위에 이 판의 것을 올림. 마이그레이션은 0.11.0 의 `001`~`011` · `012_web_posts` · `013_web_drafts` 그대로(SQL 도 그대로 — 시험이 지문으로 확인) 다음에 `014_templates` 하나: 0.11.0 을 돌린 DB 는 014 만, 0.10.0 DB 는 012 · 013 · 014 를 적용. 고객 사진 페이지 배포의 게시를 남기는 `crm_web_posts.state` 의 `customer-page` 는 014 가 CHECK 를 바꿔 더함(012 를 고치면 0.11.0 DB 에 닿지 않음). 0.11.0 의 웹 게시 인계 · 웹 시안에서 바꾼 것은 아래 표. **v1.32 보충 — 키트 0.12.1:** 0.11.1(`00b139c`, 다른 세션)의 옛 이름 받아들이기를 가져옴 — STUDIO 시안 브랜치 키트(0.6.2 · 0.6.3 · 0.7.1)가 같은 표를 `007_web_posts` · `008_web_drafts` 로 적은 DB(사용자 VM: 0.6.3 또는 0.7.1 → 0.8.0 ~ 0.10.0)에서 `migrate()` 가 먼저 그 줄을 `012` · `013` 으로 바꿔 적고(같은 잠금 안, 새 이름이 이미 있으면 옛 줄만 지움 — 표 정의는 0.6.2 · 0.6.3 · 0.7.1(웹 갈래의 그때 번호 0.5.0~0.5.2 포함) 모두 `012` · `013` 과 주석만 다름) `014_templates` 만 적용, 0.11.1 이 이미 바꾼 DB 도 `014` 만. `014` 의 `crm_web_posts_state_check` 바꾸기는 옛 SQL 로 만든 표에서도 같은 이름이라 됨. 0.12.0 이 넣은 멈춤 검사(`MigrationLineError`)는 배포하지 않은 개발판 kit011-i 의 `012_templates` 만 거절(이름 바꾸기 전에 — 아무것도 안 바뀜); 0.12.0 은 사용자 VM 에서 멈추므로 설치하지 않음. 그래도 실패한 마이그레이션은 `마이그레이션 <판> 적용 실패: …`, `crm migrate` 는 `renamed: …` 를 찍음 | `storage/migrations.ts` · `cli.ts` · `test/storage.test.ts` |
| 0.12.1 출시 전 검토 (2026-10-18) | DB 올리기 길은 문제 없음 — 사용자 VM 모양(웹 갈래 0.7.1 · 0.6.3 · 0.6.2 → 0.8.0 · 0.9.0 · 0.10.0, 각 판의 자기 `migrate()` 로) → 멈춘 0.11.0 → 지금 코드(`migrate()` · `crm migrate` · 0.11.1 먼저 · 0.12.0 멈춤 먼저), PGlite 와 PostgreSQL 16(계정 `crm`) 모두 표 · 열 순서 · 기본값 · 제약 이름 · 색인이 새로 설치한 DB 와 같고 0.7.1 이 쓴 줄을 지금 코드가 읽고 승인 · 배포함. 고친 것 ① **마이그레이션은 새 코드로, 바꿔 놓기 전에**: 설치가 새 코드를 `app.new` 에 만들고 그 코드로 `crm migrate` → 성공한 뒤에만 `app` 과 바꿈 — 멈추면(0.11.0 · 0.12.0 처럼) 서비스 · 다시 시작 · `g9crm` 이 DB 와 맞는 옛 코드 그대로이고, 0.7.1 이 켜 둔 채 30초마다 다시 시작하던 단위가 설치보다 먼저 새 마이그레이션을 돌리지 않음(설치 로그에 `renamed:` · `applied:` 가 나옴) ② **웹 게시 인계 스위치**: `crm web-posts` 는 `CRM_WEB_POSTS_HANDOFF=on` 이 아니면 DB · 웹에 닿기 전에 exit 2. 스위치 줄이 없는 `web.env` 는 지난 설치(`.kit_version`)가 0.11.x 면 켜진 그대로 `on`, 그 밖(웹 갈래 0.6.2~0.7.1 의 `cred set web` — 0.8.0~0.10.0 은 인계를 돌리지 않았고 멈춘 0.11.0 · 0.12.0 은 `.kit_version` 을 바꾸지 않음)은 `off` 를 더하고 그렇게 알림 — 사람이 `sudo g9crm web-posts on` 하기 전에는 웹의 쌓인 게시를 받지 않음 ③ 빈 DB 에 여러 프로세스가 한꺼번에 처음 돌 때 적용 기록 표(`crm_schema_migrations`)를 만드는 것도 같은 잠금 안에서(전에는 잠금 밖 — 0.10.0 부터 있던 것, 사용자 VM 과는 무관) ④ PC 설치 스크립트는 사용자 VM 에서 멈추는 0.11.0 · 0.12.0 을 고르지도 `-Kit` 로 받지도 않음(대신 0.11.1 · 0.12.1 을 알림) | `cloud/setup_crm_vm.sh` · `cli.ts` · `storage/migrations.ts` · `windows/g9crm-install.ps1` · `test/cloud-scripts.test.ts` · `test/web-posts.test.ts` · `test/postgres-live.test.ts` · `test/windows-install.test.ts` |
| 진행 표시 (v1.33 — 키트 0.12.2, 2026-10-18) | 소유자 질문 "CRM 사진 요청 > catalogue template 생성 진행 화면 없음" — 0.12.0 의 진행은 VM 관리 화면 '웹 시안'(IAP 터널)에만 있었음. 소유자 결정 (다) 둘 다: STUDIO 웹 관리 화면(Catalogue-STUDIO 쪽)과 CRM 화면. CRM 화면: ① 차량 제시 승인 카드 아래 '사진 페이지 — 이 차량 제시에서 요청' — `crm_web_draft_links.dispatch_id` 가 그 카드인 페이지(최근 것 위), 상태 · 만든 시각 · 수 · 배포됐으면 [열기] 와 '고객 정보의 사진 페이지에서 [링크 보내기]' ② 고객 정보 '사진 페이지'의 줄마다 같은 진행(카드가 승인 · 반려로 사라진 뒤에도) ③ 진행 = 단계와 시각(`crm_web_drafts.events` 의 알려진 단계만 — CRM 요청 · STUDIO 시안 생성 시작 · STUDIO 자료 수령 확인 · STUDIO 시안 생성 완료 / 실패 · CRM 승인 · 배포 · 대체됨, 최근 12개) · 실패 단계와 코드(글자로만) · 다음 할 일(시안 준비 → 관리 화면에서 승인키로 승인, 승인 안 됨 → 다시 승인, 대체됨, 실패 → 다시 요청) · STUDIO 차례(요청함 · STUDIO 시작 · 자료 받음)인 동안 '마지막 소식 n분 전 · STUDIO 한계 m분', 넘으면 '소식 없음 n분 — STUDIO 한계 m분 넘음 · STUDIO VM · 수집기 · MQ 를 확인하세요'. 상태 · 단계 · 실패 단계의 말은 관리 화면 그대로(시험이 `STATUS_TEXT` · `EVENT_TEXT` · `STAGE_TEXT` 와 맞춰 봄). 한계는 관리 화면의 `studioQuietLimitMs`(저장소 모듈로 옮김) — '진행 중인 다른 시안'은 STUDIO 가 맡은 시안(started · data_received) 중 `OPEN_BUILD_MS`(3시간) 안에 움직인 것(관리 화면 요청 포함, `inProgressAt` — 출시 전 검토에서 관리 화면 /web-drafts 도 같은 규칙으로 바꿔 두 화면이 같은 한계를 냄; 전에는 관리 화면이 최근 50건의 진행 중 시안을 시간 제한 없이 셈). 고객 사진 페이지가 꺼져 있으면 시안 준비 · 승인 안 됨의 다음 할 일은 관리 화면의 거절 문구(`CUSTOMER_PAGES_APPROVE_OFF`). VM 은 기준 시각(`quiet_after` = 마지막 변화 + 한계)을 내고 화면이 지금 시각으로 셈(상태 파일은 바뀔 때만 올라가므로 — 30초마다 새 파일 없이 다시 셈). STUDIO 안의 세부 단계(사진 · 빌드 · 점검 · 올리기)는 MQ 로 오지 않아 STUDIO 웹 관리 화면에만. 관리 화면 요청(고객 없음)은 CRM 화면에 나오지 않음. 고객 사진 페이지 요청은 여전히 기본 끔(Q125) | `cloud/templates.ts` · `storage/web-drafts.ts` · `admin/web-drafts.ts` · `cloud/apps_script/Index.html` · `Code.gs` · `windows/g9crm-install.ps1` · `test/template-drafts.test.ts` · `test/apps-script.test.ts` · `test/windows-install.test.ts` |
| echo 첨부는 정보만 | 회사 계정이 보낸 메시지(직원 앱 · CRM 발송의 echo)의 첨부는 내려받지 않고 기록만(`crm_tg_media` 상태 skipped) — 직원이 앱에서 보낸 계약서 PDF 가 `media/telegram/` 에 기한 없이 복사되던 틈(검토 1장)이 닫힘. 고객이 보낸 첨부는 그대로(Q126) | `telegram/inbound.ts` |
| `MESSAGE_DRAFT` 바이어 단위 거부 | 대화창 초안도 고객이 바이어에 이어져 있으면 `data.buyer_code` 를 붙임 — 0.10.0 은 빠져서 바이어 단위 수신 거부(다른 채널 고객의 거부)를 건너뛸 수 있었음 | `cloud/bridge.ts` |
| 첨부 자리만 | 초안을 만드는 요청 셋(`MESSAGE_DRAFT` · `BUYER_TG_DRAFT` · `TEMPLATE_DRAFT`)은 `attachments` 가 비어 있지 않으면 거절 — 화면(`Code.gs`)이 먼저 '첨부 파일은 아직 보낼 수 없습니다 — 계약서 · 사진 파일은 키트 0.13.0 부터', VM(`cloud/bridge.ts` `ATTACHMENTS_REFUSED`)이 다시 '첨부(파일 · 사진)는 아직 보낼 수 없습니다 — 키트 0.13.0 부터' | `cloud/bridge.ts` · `Code.gs` |
| 화면(Apps Script `crm-0.12.0`) | 보내기 칸 **[정형 문구]**(사용 중 유형 · 목적 배지 · ko/en — 고객 언어가 ko 면 ko · ERP 계약 줄 고르기(유형에 맞지 않는 줄은 이유와 함께 꺼짐) · T08 직접 입력 → 미리 보기(빠진 값은 빨강, VM 과 같은 규칙) → 고칠 수 있음 → [승인 요청]) · **[최초 연락]** · 승인 카드(유형@판 · 목적 · 언어 · '고친 문구' · 'ERP 마감 <날짜> 기준' · 페이지 링크 · 계좌가 든 글은 체크 '입금 계좌 = G9 계좌 확인' — `DISPATCH_APPROVE.confirm_account`) · [사진 페이지 요청](VIS 마다 상자 하나, KOLON 만인 차는 꺼짐) · 고객 칸 '사진 페이지'(요청됨 · 만드는 중 · 시안 준비 — VM 관리 화면에서 승인키 승인 · 배포됨 · 실패 · 대체됨) · 발송 표시(정형 문구는 유형 이름 · 언어, 없으면 '직접 작성', 차량 제시, 웹 게시 안내) | `cloud/apps_script/Index.html` · `Code.gs` |
| 상태 파일 | 새 `state/templates.json`(사용 중 유형만 · 판매자 은행과 끝 4자리 · 바뀐 시각) · `state/web_pages.json`(고객에게 이어진 최근 30일 요청 · 상태 · 수 · 보낼 수 있는지와 까닭 · `customer_pages` 스위치 — 키 · 승인자 이메일 · 미리보기 주소 없음). `customers.json` 에 `first_contact` · `profile_name`, `buyers.json` 의 Telegram 에 `first_contact` · `lang`, `approvals.json` 카드에 `template` · `first_contact` · `account_included` · `web_page` · `seller` · `web_post` | `cloud/templates.ts` · `cloud/customers.ts` · `cloud/buyers.ts` |
| 운영 | `sudo g9crm templates [list [--all] \| seed \| approve <Txx\|all> \| retire <Txx>]`(승인 · 사용 중지는 이름을 물음) · `status` 의 `[정형 문구] 사용 중 N종 · 승인 대기 M종` · `[STUDIO]` · `[ERP 원장]` 판매자 줄 · `web-posts [on\|off]` · `studio pages [on\|off]`, 설치가 v1 을 넣음, `make_kit.sh` 가 MQ 비밀번호 · 승인키 모양도 거절, PC 설치 스크립트는 0.8.0 이상 0.13.0 미만 키트 | `cloud/g9crm` · `setup_crm_vm.sh` · `make_kit.sh` · `windows/g9crm-install.ps1` · `docs/VM_COMMANDS.md` |

**0.11.0 의 웹 게시 인계 · 웹 시안(§3 D26 · D27)에서 0.12.0 이 바꾼 것.**

| # | 바꾼 것 | 근거 · 코드 |
| --- | --- | --- |
| ① | **웹 게시 인계는 기본 꺼짐.** `web.env` 의 `CRM_WEB_POSTS_HANDOFF=on\|off`(기본 off) — `sudo g9crm web-posts [on\|off]` 로만 켬. `sudo g9crm cred set web` 은 웹 함수 주소 · 비밀 값만 저장(STUDIO 사진 페이지 승인에 씀)하고 인계는 켜지 않음(0.11.0 은 `cred set web` 이 켰음). 설치를 다시 해도 스위치 그대로, 꺼져 있으면 `web-sync` 도 거절. **0.11.0 에서 올라온 VM**: 스위치 줄이 없는 `web.env`(0.11.0 의 `cred set web` 이 쓴 것)는 그때 켜져 있었으므로 설치가 `CRM_WEB_POSTS_HANDOFF=on` 을 더해 켜진 채 둠(파일의 나머지 · root 0600 그대로, 설치 로그에 한 줄) — 서비스를 `systemctl` 로 꺼 두었어도(0.11.0 도 설치를 다시 하면 켰음) 켜지므로 쓰지 않으면 설치 뒤 `sudo g9crm web-posts off` | 운영 검토 OPERATIONS-5 · `cloud/g9crm` · `cloud/setup_crm_vm.sh` `install_units` · `cloud/systemd/g9-crm-web-posts.service` |
| ② | 비밀 값 `CRM_WEBHOOK_SECRET` 의 앞뒤 공백을 떼고 32자를 다시 확인 — 웹 함수(`crmSecret()`)와 같게(`crmApproveDraft` 쪽은 0.11.0 도 뗐음). 0.11.0 은 `_FILE` 끝 줄바꿈 하나만 뗐음 | 계약 비교 · `web/handoff.ts` `webPostsConfigFromEnv` |
| ③ | **바이어 단위 수신 거부.** 바이어에 이어진 고객 가운데 하나라도 광고 · 전체 수신 거부(전체 거부는 그 뒤 쓴 글이 없을 때)면 같은 바이어의 다른 고객도 받는 사람에서 빠지고, web-release 발송의 승인도 거절(`BUYER_AD_WITHDRAWN`) — 0.10.0 의 '바이어는 한 사람'(§3 D25)을 이 길에도 | 검토 STUDIO-5 · `storage/web-posts.ts` `audience` · `v6/approvals.ts` |
| ④ | **고객 사진 페이지 배포의 게시는 광고로 계획하지 않음.** CRM 이 고객에게 이어 요청한 시안(이 절)의 배포에서 나온 WhatsApp 게시는 상태 `customer-page` · 웹에 `skipped` — CHECK 는 `014_templates` 가 바꿈(`012_web_posts` 는 0.11.0 이 돌린 그대로) | 검토 STUDIO-3 · `web/handoff.ts` · `storage/migrations.ts` |
| ⑤ | 화면: web-release 발송은 '차량 제시'가 아니라 **'웹 게시 안내'**(승인 카드 · 대화 거품 · 고객 로그 — `approvals.json` · `customers.json` 의 `web_post`) | 검토 SCREEN-6 · `cloud/apps_script/Index.html` |
| ⑥ | `sudo g9crm status` 의 `[웹 게시 인계]` — 켜짐(함수 주소 · 승인 방식) · 꺼짐(`web-posts on` 전) · web.env 없음(`cred set web` 부터). 웹 시안 줄 이름 `[웹 시안]` → **`[STUDIO]`**(첫 줄 `[STUDIO] 웹 시안 MQ …` 끝에 고객 사진 페이지 스위치, 상태 파일이 10분 넘으면 '오래됨') | `cloud/g9crm` |
| ⑦ | **KOLON 은 0.11.0 그대로** — 1:1 METHOD 3 는 KOLON 출품을 계획에 넣지 않고(추천이 KOLON 뿐이면 `KOLON_ONLY`) KOLON 출품 키가 든 계획은 승인할 수 없음(`KolonLotError`, §3 D27 ⑧). 이 판이 더한 것: 화면의 사진 페이지 요청(`STUDIO_REQUEST`)은 그 VIS 의 CRM 출품이 **모두** KOLON 이면 거절(수집기는 K Car · 오토벨 출품만 읽음), 사진 폴더 거절 문구는 'KOLON 사진 · 출품 정보는 웹 시안에 쓰지 않습니다 (STUDIO · 수집기가 거절 — 약관 제14조 · 2026-09-27) — K Car · 오토벨 폴더만'. 사용자 결정은 Q124 로 다시 물음 | `v6/targeting.ts` · `v6/approvals.ts` · `cloud/bridge.ts` `studioRequest` · `studio/contract.ts` (v1.37: 키트 0.12.4 부터 1:1 제시 · 폴더 요청도 KOLON 포함 — §3 D30) |
| ⑧ | 오늘의 STUDIO(`web/studio` · `web/shared` · `web/functions`)와 수집기(v7.12.6 `collector/src/crm/studio_data.ts` · `studio_feed.ts`)에 계약을 다시 맞춤 — 종류 `g9-studio/1` · vhost · 큐 · 262,144 바이트 · 8종 메시지와 값 · 실패 코드 · 서명 · `crmApproveDraft` 의 답이 같음. 다른 곳 하나(비밀 값 앞뒤 공백)는 ② | 코드를 읽어 비교 — 실제 STUDIO VM · 웹 함수와는 미확인 |
| ⑨ | 키트: `make_kit.sh` 는 비밀번호가 든 AMQP 주소 · `g9mq cred export` JSON · 승인키 모양도 거절, 설치는 회사 계정 서비스(`g9-crm-tg-user` — 잠금을 기다릴 수 있음)를 웹 서비스 둘 뒤 맨 마지막에 켬, PC 설치 스크립트는 0.8.0 이상 0.13.0 미만 키트(0.11.x 면 그 판의 다음 단계, 0.12.x 면 정형 문구 · STUDIO 단계) | `cloud/make_kit.sh` · `cloud/setup_crm_vm.sh` · `windows/g9crm-install.ps1` |

정형 문구 v1(ko · en — 이모지 · 과장 없음, 파일을 붙였다고 말하지 않음, 모든 문구에 `{{buyer_name}}` · `{{company}}`):

| 유형 | 이름 | 목적 | 그 밖의 변수 |
| --- | --- | --- | --- |
| T01 | 인사 | 답장 | — |
| T02 | 문의 접수 | 답장 | — |
| T03 | P/I · 계약 진행 안내 | 서비스 | 문서(P/I · 정식 n차) · 계약 번호 · 계약일 · 차종 · 연식 · VIN 끝 6 |
| T04 | 송금 안내 | 서비스 | 계약 번호 · 통화 · 계약 금액 · **G9 계좌**(ERP 판매자 설정 — 은행 · 계좌 · 예금주 · SWIFT) + 'G9 는 계좌 변경을 메시지로 안내하지 않음' |
| T05 | 입금 확인 | 서비스 | 입금일 · 계약 번호 · 차종 · 연식 · VIN 끝 6 |
| T06 | 완납 확인 | 서비스 | 완납일 · 계약 번호 · 차종 · 연식 · VIN 끝 6 |
| T07 | 출고 · 선적 대기 | 서비스 | 계약 번호 · 차종 · 연식 · VIN 끝 6 · 출고일 |
| T08 | B/L · 선명 · ETA | 서비스 | 계약 번호 · 차종 · 연식 · VIN 끝 6 · B/L(`^[A-Z]{4}[0-9]{6,12}$`) · 선명(60자 · 숫자 3자리 연속 없음) · ETA(날짜) — 셋은 직접 입력 |
| T09 | 서류 준비 · 발송 안내 | 서비스 | 계약 번호 · 차종 · 연식 · VIN 끝 6 |
| T10 | 감사 | 답장 | — |
| T11 | 차량 사진 페이지 안내 | 차량 제안 | 사진 페이지 주소(한 번) + 수신 거부 방법 '광고 수신거부' / "no more offers"(분류기가 광고 거부로 읽음 — 맨 '수신거부' · STOP 은 모든 메시지 거부라 계약 안내까지 막힘) |

값의 출처(화면 값은 쓰지 않음): 바이어 이름 = 이어진 ERP 바이어 이름, 없으면 고객이 정한 자기 프로필 이름(Telegram 은 글을 보낸 뒤의 이름) — 회사가 저장한 연락처 이름은 쓰지 않음 · ERP 값 = 그 바이어의 거울 줄(파기 줄 안 됨, T04 는 아직 받을 돈이 있는 진행 줄만 · T06 은 완납 · T07 은 출고한 줄만, 금액을 쓰면 그 계약의 줄 전부) · G9 계좌 = `crm_erp_seller`(없으면 T04 거절) · 사진 페이지 = 이 고객에게 이어지고 배포된 페이지.

| 관문 | 내용 | 걸리면 |
| --- | --- | --- |
| 발송 | `TG_SEND_ENABLED` · Telegram 만 | 그대로(0.10.0) |
| 수신 거부 | 답장 · 서비스: 최신 전체 · 서비스 기록이 철회이고 그 뒤 받은 글이 없으면 + 바이어 단위. **차량 제안(T11 · 사진 페이지 링크)**: 최신 광고 · 전체 기록이 철회면(광고 철회는 늘, 전체 철회는 그 뒤 받은 글이 없을 때) + 바이어 단위 — Q105: 그 밖은 모두 | '받는 사람이 광고(차량 제안) 수신을 거부했습니다 …' |
| 바이어 연결 | 승인 · 발송 때 받는 사람의 **지금** 바이어 연결이 초안 때와 같아야 함(새로 이음 · 옮김 · 끊음 · ERP 코드 바뀜) · 쓴 ERP 줄을 그 바이어로 다시 확인 | '바이어 연결이 바뀌었습니다 — 같은 내용으로 다시 만드세요' (0.10.0 초안은 한 번 다시 만들어야 할 수 있음) |
| 보이지 않는 글자 | 폭 0 · 방향 제어 · 소프트 하이픈 등 `\p{Cf}` 와 빈칸으로 보이는 글자(한글 채움 · 점자 빈칸 등) — 모든 초안 | '보이지 않는 글자 … 지우고 다시 쓰세요' |
| 계좌 검사 (Q110) | **모든 초안**: NFKC · 모든 문자의 숫자를 ASCII 로 → 유효 IBAN, 은행 낱말(ko · en · ru · ar) 40자 안의 8자리 이상, 그 밖 10자리 이상(주소 안 제외)을 계좌로 봄 — 대시 · 빗금 · 줄바꿈 · 공백 등으로 나눠 써도 이어 읽음. 빼는 것: 거울의 계약서 번호와 G9 번호 모양(`G9_YYMMDD-NN`) · 날짜(시각 포함) · 받는 사람 · 그 바이어의 전화 · 초안에 넣은 금액과 VM 이 넣은 값 · 통화를 붙인 금액 · 송장 · B/L 번호(앞에 이름표). G9 계좌(어떤 구분자든)면 `account_included`, 다른 계좌면 거절 | 계좌로 보이면 '계좌번호가 ERP 판매자 계좌와 다릅니다 — 계좌는 정형 문구 T04 로만 넣으세요', 계좌인지 모르는 긴 숫자면 무엇을 붙여 쓰라는 중립 문구 |
| 계좌 확인 (Q103) | 계좌가 든 초안은 승인 때 '입금 계좌 = G9 계좌 확인' 체크(화면 `confirm_account` · VM 관리 화면 체크) — 승인 · 발송 때 검사를 다시 돌림. 판매자 계좌가 7일 안에 바뀌었으면 승인 카드의 내부 확인 줄 · VM 관리 화면에 '최근 바뀜 <시각>(이전 …NNNN)' | '계좌 확인 체크가 필요합니다' · 계좌가 바뀌면 'ERP 판매자 계좌가 바뀌었습니다 — …' |
| ERP 신선도 | 쓴 ERP 값의 지문(그 변수가 쓰는 칸만)을 승인 · 발송 때 다시 계산 — 입금이 기록돼도 금액을 쓰지 않은 글은 그대로 | 'ERP 값이 바뀜 — 같은 유형으로 다시 만드세요' |
| STUDIO 주소 | 사진 페이지 주소(사이트 · 미리보기 채널 · 기록된 운영 주소)는 T11 [링크 보내기]에만, 거기서도 그 페이지 주소 하나만 | '사진 페이지 주소는 [링크 보내기](정형 문구 T11)로만 보냅니다 …' |
| 사진 페이지 링크 | 배포됨 · https · 배포 14일 안 · 이 고객을 위해 요청한 페이지 · **사이트의 가장 새 배포**(CRM 의 배포와, 승인 2분 뒤에 들어온 같은 사이트의 웹 게시 — WhatsApp 채널을 켠 웹 콘솔 배포도) · 사진 1장 이상 · 본문에 주소 한 번 | '이 사이트에 더 새 배포가 있어 …' · '사진이 한 장도 없는 페이지입니다 …' |

**고객 사진 페이지를 끈 채 내는 까닭(오케스트레이터 결정, v1.32).** 출시 전 검토(OPERATIONS-1 · STUDIO-1~4 · SECURITY-5)가 오늘의 STUDIO 코드에서 확인한 것: 계약 `g9-studio/1` 의 대상은 **공개 홍보 사이트 `g9-promo` 하나**입니다. 그래서 고객 페이지를 승인하면

| # | STUDIO 쪽 제약 | 근거(Catalogue-STUDIO · 수집기, 읽기 전용) |
| --- | --- | --- |
| ① | 공개 홍보 사이트의 재고 칸이 그 고객의 차량만으로 바뀜(다음 배포까지) | `web/functions` 의 배포 · `prepare-data` 가 피드 /2 를 재고 칸 전체로 씀 |
| ② | 웹 설정에서 켜 둔 채널(Facebook · Instagram)에 바로 자동 게시 | 배포 승인이 켜 둔 채널마다 게시를 만듦(WhatsApp 게시는 CRM 이 `customer-page` 로 받고 광고로 보내지 않음 — 위 '0.11.0 의 웹 게시 인계 · 웹 시안에서 0.12.0 이 바꾼 것' ④) |
| ③ | 페이지 주소가 모두 사이트 첫 주소 하나 — 새 배포가 **앞서 보낸 링크의 내용을 바꿈**, 유효한 고객 페이지는 한 번에 하나. 웹 콘솔 배포 · 되돌리기는 CRM 이 모름 | 운영 주소 = 사이트 주소 · 사이트마다 운영 버전 하나 |
| ④ | VIS 요청에는 경매장(K Car · 오토벨) 사진이 없음 — 수집기는 VIS 요청에 G9 가 찍어 승인한 사진만 붙임(사진 폴더 요청일 때만 경매장 사진) → 산 차가 아니면 사진 없는 페이지 | 수집기 `studio_feed.ts` |

CRM 쪽에서는 경고 · 확인 체크 · 한 번에 한 요청 · 사진 없는 페이지 거절 · 더 새 배포의 링크 거절까지 했지만, ①②④ 는 STUDIO · 수집기를 바꿔야 풀립니다(Q125). 그래서 0.12.0 은 고객 사진 페이지 요청 길(`STUDIO_REQUEST` 와 고객에게 이어진 시안의 관리 화면 승인)을 **기본 끔**으로 둡니다.

- 스위치: `STUDIO_CUSTOMER_PAGES=true|false`(기본 false), 따로 된 파일 `/etc/g9-crm/studio-pages.env`(root 0644 — 설치를 다시 해도 그대로, 동기화 · 관리 화면 서비스가 읽음). `sudo g9crm studio pages on|off` 가 씀 — `on` 은 위 네 제약을 한국어로 보이고 `yes` 를 받음.
- 꺼져 있으면: `STUDIO_REQUEST` 는 까닭을 말하며 거절(공개 홍보 사이트를 덮어쓰고 자동 게시됨 · 경매장 사진 없음 — STUDIO 쪽 변경 뒤 `sudo g9crm studio pages on`; v1.36: 켜는 때는 STUDIO 0.3.0 · 웹 설치 키트 0.1.10 · 수집기 새 판 · CRM 다음 키트(번호판 · VIN 라벨 확인 · 거래 종료 삭제) 설치 뒤 — §3 D29, [사진 페이지 요청]의 ① 사진 정보 확인은 꺼져 있어도 됨). 화면은 `state/web_pages.json` 의 `customer_pages: false` 를 보고 [사진 페이지 요청]을 같은 까닭으로 끔. 이미 배포된 페이지의 T11 링크는 지금 관문 그대로. 고객에게 이어진 시안은 관리 화면에서 승인할 수 없음(승인 양식 대신 '고객 사진 페이지가 꺼져 있어 …' — `confirm_public` 체크는 `studio pages on` 뒤의 승인 양식에만). 관리 화면 '웹 시안'의 사진 폴더 · VIS 요청(공개 홍보 사이트 시안)은 그대로 — 단 끄기 전에 만든 고객 요청이 아직 열려 있으면 그것이 끝날 때까지 거절(사이트마다 열린 요청 하나). `sudo g9crm status` 의 `[STUDIO]` 줄에 스위치 상태.
- 켜는 때: STUDIO · AAA 세션이 Q125 의 변경을 만든 뒤.

**출시 전 검토(키트 0.12.0, 2026-10-17).** 여섯 관점(보안 · 발송 관문 · 정형 문구와 ERP 값 · STUDIO 합치기 · 화면 · 운영)의 적대적 검토 — 보고 **38건**. 31건을 고침(회귀 시험과 함께): 대시 · 빗금 · 보이지 않는 글자로 나눠 쓴 다른 계좌가 검사를 빠져나가던 것 · T04 를 고쳐 계좌를 바꿔치기할 수 있던 것(T04 는 고칠 수 없음) · 승인 · 발송 때 바이어 연결이 바뀐 것을 보지 않던 것 · STUDIO 주소를 직접 쓴 글로 보내 광고 거부를 건너뛰던 것 · 판매자 계좌가 바뀐 것이 승인자에게 보이지 않던 것 · 날짜와 시각 · 통화 붙은 금액 · 송장 번호를 계좌로 거절하던 것 · T11 의 '수신거부'가 모든 메시지 거부로 읽히던 것 · EUR 계약을 원화 환산으로 안내하던 것 · T04 가 완납 계약이나 한 줄만으로 금액을 안내하던 것 · 사용 중지한 유형을 되살릴 수 없던 것 · 처음 연락하는 상대에게 '연락 주셔서 감사합니다' · 입금 기록만으로 승인된 T03 이 발송에서 떨어지던 것 · 미리 보기가 회사가 저장한 연락처 이름을 쓰던 것 · 14일 넘게 조용한 바이어를 [최초 연락]으로 보이던 것 · ERP 줄 고르기에 파기 줄이 섞이던 것 · 같은 VIS 두 출품의 상자 · 웹 게시 발송이 '차량 제시'로 보이던 것 · `cred set web` 만으로 웹 게시 인계가 켜지던 것 · 바이어 단위 광고 거부가 웹 게시에 빠지던 것 등. 7건(OPERATIONS-1 · STUDIO-1~4 · SECURITY-5 · SENDING-3)은 STUDIO 계약이 대상 하나인 데서 오는 것 — CRM 쪽 완화와 위 스위치(기본 끔)로 두고 Q125 로 넘김. 작은 남은 몫: 화면의 보이지 않는 글자 목록은 VM 보다 좁음(VM 이 거절) · Apps Script 카드의 '판매자 계좌 최근 바뀜'은 내부 확인 줄에만(빨강 표시 · 바뀐 뒤 T04 잠시 멈춤은 사용자 결정 뒤) · 부분 입금 계약의 T04 는 잔액이 아니라 계약 금액(잔액은 원화만 있음) · G9 자기 전화를 입금 낱말 옆에 쓰면 중립 문구로 거절 · 조용한 바이어 고객의 수신 거부는 화면이 미리 보이지 못함(VM 이 거절).

**남은 것.** 0.13.0 계약서(정식 FINAL 부터 — P/I 출처 Q123 · 거울에 VIS 더하기 · 두 폴더 읽기 · 세션 호출 5 → 7) · 0.14.0 사진 앨범(Q102 는 링크라 미정) · 고객 사진 페이지 켜기(Q125) · KOLON 1:1(Q124) · 받은 첨부의 보관 기간(Q126) · ERP 마감 원장에 판매자 설정이 있는지(Q127).

**설치(사용자).** (v1.36: 지금은 키트 **0.12.3** — 아래 §3 D29 '설치(사용자, 키트 0.12.3)'가 이 줄의 ① DB 줄(`015_photo_info` 가 더해짐) · ③ Apps Script 판 · ⑤ 켜는 조건(STUDIO 0.3.0 · 웹 설치 키트 0.1.10 · 수집기 새 판 · CRM 다음 키트)을 대신함; ② · ④ · ⑥ 은 그대로) ① Cloud Shell 에 키트 **0.12.2** 올리고 bootstrap(v1.33 — 0.12.1 + 진행 표시; 0.12.0 은 설치하지 않음 — 웹 표가 옛 이름으로 적힌 사용자 VM 에서 멈춤, 위 'v1.32 보충') — 0.10.0 · 0.11.x(PR #2) 어느 VM 이든 이 실행으로 올라감(DB 는 0.11.x 이면 `014_templates` 만, 0.10.0 이면 `012`~`014`, 웹 표가 옛 이름으로 적힌 DB — 사용자 VM 이 0.11.1 을 거치지 않았으면 — 는 `renamed: 007_web_posts → 012_web_posts, 008_web_drafts → 013_web_drafts …` 다음 `applied: 014_templates`), MQ VM 의 `/studio` 도 이 실행이 더함(0.10.0 에서 올라오면 — STUDIO 를 쓰지 않아도 다시 실행) ② `sudo g9crm templates` 로 v1 문구(ko · en)를 읽고 `sudo g9crm templates approve all`(또는 `approve T03` 처럼 유형마다 — 승인하는 사람 이름을 물음) ③ Apps Script 의 `Code.gs` · `Index.html`(`crm-0.12.2`) 다시 붙여넣기 — `BUCKET` 줄은 그대로 → 새 버전 배포 ④ STUDIO 를 쓸 때만 `sudo g9crm cred set web`(웹 함수 주소 · 비밀 값 — 관리 화면 승인키 승인용, 웹 게시 인계는 `web-posts on` 으로 따로 — `web.env` 가 있는 0.11.x VM 은 인계가 켜진 채 올라오므로(설치 로그 `웹 게시 인계: 키트 0.11.x 에서 켜져 있던 그대로 켜 둡니다`) 쓰지 않으면 `sudo g9crm web-posts off`; 0.11 전 키트의 `web.env` 는 꺼 둠) ⑤ `sudo g9crm studio pages on` 은 STUDIO · AAA 쪽 변경(Q125) 뒤에만 ⑥ 첫 ERP 불러오기 뒤 `sudo g9crm status` 의 `[ERP 원장]` 아래 `바이어 N · 계약 M — …` 줄 다음 줄이 `판매자 계좌 …NNNN` 인지(Q127).

### R15. 검토 결과 — CRM · ERP 병합: 재고관리대장(ERP 대용 로컬 HTML) 연동 (사용자 요청, v1.34)

요청(원문 그대로): "재고관리 대장(ERP 대용 local HTML) 연동>CRM-ERP 병합 검토". 자세한 내용: `docs/CRM_ERP_MERGE_REVIEW.md` 1.0. 올린 HTML 은 AUTOMOTIVE-ERP 저장소 `legacy/app/재고관리대장_G9_132.html` 과 같은 파일(sha256 `6b84889f…`) — 실제 거래 자료가 들어 있어 본문은 열지 않고 규정집 v132 · 전환 설계 · 패치 이력 · 회귀 시험 · CRM 코드로 검토(앱 코드는 함수 이름 · 저장 키 · JSON 최상위 키만 `grep -o`).

| 질문 | 검토 결과 |
| --- | --- |
| 합칠까 | 지금은 합치지 않는 것이 맞음 — ERP 는 운영자 PC 브라우저 안의 단일 HTML(서버 · 네트워크 호출 · 고객 · 계약을 받는 통로 없음)이고 클라우드 전환은 결정(2026-09-22)만 있고 코드는 0. 합치기(안 B)는 1인 약 7개월 · 회계 원장을 웹훅 받는 VM 에 둠 · 기존 결정 10건 넘게 뒤집음 |
| 권장 | **안 C(공유 계약)를 안 A(다리)의 크기로**: 두 시스템을 따로 두고 공용 ID 규칙 · 버전 붙은 데이터 계약 · 칸마다 주인 하나(바이어 · 계약 · 돈 · 차량 = ERP, 대화 · 동의 · 거래 1~6단계 · 발송 = CRM), 반대쪽은 **제안만**. 1차는 CRM 만 고침, ERP 는 v133 패치 1개(① `ctDoc.uid` ② 빌드 번호 ③ id 재사용 막기 ④ [CRM 제안] 붙여넣기 창 ⑤ 판매자 SWIFT ⑥ 축소 공유 파일 — 약 7~11일, ①~③ 만이면 작음) · 클라우드 ERP 착수 때 CRM 은 어댑터 하나만 바꿈(안 B 의 원칙 — 읽기 뷰 · DB 역할 경계 · 키 파일 없는 Drive 인증 · id 시퀀스 · 역그림자 병행 — 은 그때) |
| 지금 연결 | CRM 이 Drive 의 일 마감 원장을 30분마다 읽기만(drive.readonly) — 바이어 · 계약 · 판매자 계좌만 남김. CRM → ERP 길은 없음. 틈: 바뀌는 키(바이어 코드는 바뀌고 병합됨 · 계약서 번호는 다시 매기고 지워짐 · 차량 · 고객 id 는 최대값+1 이라 다시 쓰일 수 있음) · 재고 복귀 파기 · 입금 전 P/I 가 거울에 없음 · 마감이 오래돼도 경고 없음 · ERP 의 'CRM' 메뉴와 이름이 겹침 |
| 순서 | 지금: 소유자 확인(Q129) · 결정 · 규정집 초안 → CRM 거울 보강(계약서 발송 0.13.0 이 쓰는 VIS · 파일 위치 · 계약 지문은 그 판에, 키 · 신선도는 새 판 — 번호는 결정 뒤) → ERP v133 → CRM 제안 묶음(Q133 결정 뒤에만) → 제안 왕복 2주 → 클라우드 ERP 착수 때 어댑터 교체 · 안 B 다시 검토 |
| 규칙 | ERP 는 규정집 먼저(R-xx · `patchNNN.py` · SEED 그대로) · CRM 의 동의 · 승인 관문 · 전체 계좌번호 없음 · 실제 자료는 저장소에 없음 · 원가 · 전표 · VIN 전체 · 차량번호는 두 시스템 사이에서 움직이지 않음 |

확인 사항 Q128~Q143(§12). 결정 전에는 만들지 않음.

### R16. 검토 결과 — CRM ↔ Automotive ERP 자료 공유를 MQ 로 (소유자 방향 · 사용자 요청, v1.35)

요청(원문 그대로): "Automotive ERP에 해당 사항 진행 예정>추후 Automotive ERP와 MQ 통한 자료 공유 진행 검토". 자세한 내용: `docs/CRM_ERP_MQ_REVIEW.md` 1.0(ERP 앱 HTML · 설계 예시 JSON 은 열지 않음 · MQ 비밀번호 · 인증서 값은 보지 않음).

| 질문 | 검토 결과 |
| --- | --- |
| 소유자 방향 | R15 의 ERP 쪽 일(규정집 초안 · v133 · 클라우드 ERP 설계 정비)은 **AUTOMOTIVE-ERP 프로젝트**에서, CRM 쪽 일(거울 보강 · 제안 묶음 · 어댑터 교체)은 이 저장소에서. 두 시스템 사이 통로는 **나중에 MQ**. Q134 는 HTML 단계 통로(복사 · 붙여넣기)만 남고, Q142 의 통로는 MQ 쪽으로 좁혀짐 — 다만 MQ 는 클라우드 ERP 를 g9auto VPC 안에 둘 때만 닿음(Q142 가) — ERP 결정 #1 과 다르면 소유자 확인, Q144 ④) |
| 지금 MQ | g9-mq: vhost `/vector` · `/crm` · `/studio`, TLS 5671, 외부 IP 없음 · 서울 서브넷에만 엶. 수집기 VM · STUDIO VM 도 같은 g9auto 프로젝트 · VPC(다른 프로젝트가 아님). 접속 정보는 `/studio` 처럼 한 줄 명령으로 넘김. `/erp` 는 이 모양을 다시 씀 |
| HTML 단계 | **MQ 를 쓰지 않음(H0).** ERP 는 브라우저 탭(네트워크 호출 없음) · 브라우저는 AMQP 불가 · ERP 쪽에 상시 프로그램 없음. 운반은 지금처럼 Drive 일 마감 파일(ERP → CRM) · 복사 · 붙여넣기(CRM → ERP). 대신 계약과 CRM 받는 코어(마감본 둘의 차이 → 같은 알림 모양)를 지금 MQ 모양으로 만들어, 클라우드 ERP 때 출처만 바꿈 |
| 클라우드 ERP 뒤 | **B 뼈대 + A 장치**: `/erp` 에는 4 KiB 얇은 알림 `g9-erp-events/1`(id · 종류 · 판 · 순번만 — 이름 · 코드 · 금액 · 계약서 번호 · VIS 없음, AC-14 를 `/erp` 까지), 값은 VPC 안 읽기 API `g9-erp/1`(마감본 · 지금 값 구분), 제안은 `g9-crm-proposals/1` 을 INSERT 전용 수신함(HTTPS) · 결과는 `proposal.decided` 알림. 기준 기록은 ERP 변경 목록(`/changes`, 30일) — MQ VM 을 잃어도 지연뿐. epoch · 자식 변경 때 계약 판 올리기 · 스냅숏 개수 · digest · 마감본/실시간 층 분리 · Google ID 토큰 인증 |
| 언제 MQ | 첫 판은 같은 계약을 **HTTPS 폴링**(`GET /changes`, 1~5분)으로 시작, `/erp` 는 두 번째 소비자가 생기거나 1분 안 반영이 필요할 때(Q147). 소유자 원문('추후 MQ')보다 MQ 를 늦추는 권장이라 확인 필요 |
| 넘길 것 | 7장 — AUTOMOTIVE-ERP 세션에 그대로 붙일 글: 결정 줄(ERP PRD §0) · 규정집 초안(D-10 · D-8.7 · R-21.4 …) · v133 범위(MQ 코드 없음) · 계약 사본(`docs/integration/ERP_SHARED_CONTRACT.md` — 병합 검토 단계 0 에서 만들 문서, 아직 없음) · 하지 말 것(SEED · `patchNNN.py` 밖 편집 · 실제 자료) |

확인 사항 Q144~Q157(§12). 결정 전에는 만들지 않음.

### D29. 2026-10-19 소유자 결정 — 고객 사진 페이지: 경매장 사진(K Car · 오토벨 · KOLON) · 번호판 확인 · 주소 · 수명 · 사진 정보 확인 (Catalogue-STUDIO 세션 전달 · 이 세션에서 확인, v1.36 — 키트 0.12.3)

경위: Catalogue-STUDIO 세션이 그 저장소의 검토서 "CRM 앱 사진 정보 확인 › 시안 생성 요청"(`docs/REVIEW_2026-10-18_CRM_PHOTO_REQUEST.html`, `805e0cc` — Q125 의 제약을 푸는 길)의 Q1~Q7 에 대한 소유자 답과 CRM 몫 ①~⑥ 을 전함(2026-10-19). 답은 그 저장소에 아직 기록이 없고, 'VIS 요청에 경매장 사진 포함'이 이 PRD 의 규칙(§3 D28 — VIS 요청에는 G9 가 찍은 사진만)을 바꾸므로 이 세션에서 소유자에게 다시 물음. 원문 답:

| 원문(그대로) | 뜻 | 반영 |
| --- | --- | --- |
| "맞음-결정대로" | 전달된 결정(Q1 사진 정보 = MQ photos.info · Q4 X5 썸네일(중간 화질) CRM 확인 › CRM 사진 선택 · 생성 › 버킷 저장 › 고화질 참조 페이지 · Q6 요청 단위 그대로 · Q7 가격은 설정 따름 · VIS 요청에 경매장 사진 포함)이 맞음 | Q1 은 0.12.3, 나머지는 다음 판(썸네일 사양은 수집기 세션과) |
| "고객 사진 페이지에 경매장 사진도 넣음(K Car.오토벨.KOLON 모두 포함)" | VIS 요청에도 경매장 추출 사진 — **KOLON 도 포함**(전달된 결정은 K Car · 오토벨이었음) | 0.12.3: CRM 의 KOLON 거절(STUDIO_REQUEST)을 뺌 · 화면에서 KOLON 차도 고름. 사진이 실제로 들어가는 것은 STUDIO 0.3.0 · 수집기 새 판부터 — 그 전에는 G9 가 찍은 사진만, KOLON 은 수집기 · STUDIO 가 거절(그 세션들 몫 — 전달함). **소유자 확인 필요:** §12 Q124 에 적힌 대로 KOLON 자료 수집 승인(2026-09-27)의 조건이 '외부 배포 안 함'이고 약관 제14조 해석과도 걸림 — 수집기 · STUDIO 가 KOLON 거절을 풀기 전에 확인. 1:1 차량 제시의 KOLON 제외(§3 D27 ⑧ · `KolonLotError` · `KOLON_ONLY`)는 이 답에 없어 그대로 — Q124 는 1:1 제시만 남음. 사진 폴더 요청(관리 화면 · CLI — 홍보 사이트)의 KOLON 회차 폴더 거절도 그대로 |
| "기본값: 승인자가 번호판.VIN 라벨지>가림 선택 가능>가림 선택시>승인자 확인 승인 후 진행," | 기본 = 승인자가 미리보기에서 번호판 · 출품번호 스티커 · VIN 라벨이 보이지 않는지 확인하고 승인. 가림은 고를 수 있고, 고르면 가린 시안을 승인자가 확인한 뒤 승인 | 다음 판(STUDIO 0.3.0 계약 — `crmApproveDraft` 의 `plateChecked`, 웹 설정 human-check) |
| "전용 사이트 주소>현재 firebase hosting page 이용" | 고객 페이지 주소는 지금의 Firebase Hosting(웹 프로젝트)에 — 새 사이트(`<P>-pages`)인지 지금 사이트의 경로인지는 STUDIO 쪽에서 확인(전달함) | 다음 판(CRM 은 `draft.ready` 의 pageUrl · previewPageUrl 을 그대로 보임) |
| "페이지는 거래 종료시 삭제 (기본 값=+15일 \| 설정 가능)" | 거래가 끝나면 페이지를 지움 — 기본 +15일, 설정으로 바꿈 | 다음 판(서명 HTTPS `crmRemovePage` · `expiresAt` 표시) |
| "1단계 먼저" | 사진 정보 확인을 먼저 내고, 나머지는 STUDIO 0.3.0 계약 뒤 | 키트 0.12.3(아래) |

**키트 0.12.3 (사진 정보 확인)**

| 무엇 | 내용 | 코드 |
| --- | --- | --- |
| 계약 g9-studio/1 선택 메시지 | `photos.info`(crm → aaa, 라우팅 키 = 종류 → 큐 aaa.studio) `{…봉투, ref: {stockIds: [VIS 1~50]}}`, `photos.ready`(aaa → crm → crm.studio) `{…봉투, vehicles: [{stockId, site, lots, auction{sourcePhotos, extracted, extractedPhotos, extractedOn}, g9{photos, masked, cover}, usable{required, notRequired}, excluded}], missing: [VIS]}` — Catalogue-STUDIO 검토 §2.3 모양. 사진 주소 · 객체 이름 · 차량번호 · VIN 전체는 없음. 모르는 칸은 버리고, 차 100대 · 없는 VIS 100개까지, `excluded` 는 짧은 토큰만(아니면 "other"), 모양이 틀리면 거절(crm.studio.dlq). `photos.extract` · `photos.extracted` 는 바인딩 · 권한만(이 판은 보내지도 읽지도 않음 — `photos.extracted` 가 오면 거절). `draft.request` 에 고객 요청이면 `audience: "customer"`(다시 보낼 때도) — STUDIO 0.2.x 는 모르는 칸을 무시 | `studio/contract.ts` |
| MQ VM | `definitions.json` 바인딩 4개(STUDIO 의 studio.in 에는 묶지 않음) · topic 쓰기 권한 crm `^(draft\.request\|draft\.released\|photos\.info\|photos\.extract)$` · aaa `^(data\.ready\|photos\.ready\|photos\.extracted)$`. 옛 MQ VM(바인딩 · 권한 없음)에서는 `photos.info` 가 되돌아오거나 403 — 화면에 'MQ VM 설정이 옛 판입니다 — Cloud Shell 에서 0.12.3 키트로 bootstrap.sh 를 다시 실행하세요' | `cloud/rabbitmq/definitions.json` · `cloud/setup_mq_vm.sh` · `studio/client.ts` |
| VM | 화면 요청 `STUDIO_PHOTOS {customer_id, dispatch_id?, vis[1~50]}` — STUDIO_REQUEST 와 같은 칸 검사 · MQ /studio 발행자 필요(고객 사진 페이지 스위치와 무관) · 어느 채널 고객이든(정보) · CRM 출품 자료에 없는 VIS 거절 · KOLON 허용 · 요청 번호 = sha256('crm-photos-info:' + 화면 요청 id) 앞 32자 · 회차의 요청을 모두 처리한 뒤 그 회차의 `photos.info` 들을 함께 최대 8초 기다려(요청마다 8초가 아님 — 뒤의 요청 · 상태 파일을 붙잡지 않음, 서비스를 멈추면 바로 그만 기다림) 같은 회차에 상태 파일로. `g9-crm-studio` 가 `photos.ready` 를 `crm_photo_info`(마이그레이션 `015_photo_info`)에 — 물은 VIS 만 남기고, 같은 요청에 두 번 오면 envelope 시각이 새 쪽, 24시간 뒤 지움. 로그는 요청 번호 앞 12자와 수만 | `cloud/bridge.ts` · `studio/flow.ts` · `storage/photo-info.ts` · `cloud/photo-info.ts` |
| 상태 파일 | `state/photo_info.json` `{v, generated_at, available, off, requests: [{request(화면 요청 id), customer_id, dispatch_id, vis, requested_at, sent, error, answered_at, vehicles, missing}]}` — 최근 60분 · 최신 위 · 50건. `available` = 이 VM 에 /studio 발행자가 있음, `off` = 없으면 그 까닭(VM 의 거절 문구 그대로 — 예: `CRM_STUDIO_ENABLED=0` 으로 보내기를 끔 · MQ 접속 정보 없음) | `cloud/photo-info.ts` |
| 화면(Apps Script `crm-0.12.3`) | [사진 페이지 요청]은 사진 정보를 물을 수 있으면(고객 사진 페이지가 꺼져 있어도) 열림. ① 열면 카드의 VIS 전부로 `STUDIO_PHOTOS` → '사진 정보 확인 중 (n초)' → VM 이 받으면 3초마다 상태를 다시 읽어(최대 90초) 차마다 사진 줄: '경매장 사진 N장 · 추출됨 M장 (MM-DD) \| 추출 안 됨 · G9 촬영 K장 · 페이지에 들어갈 사진 U장'(가림 필수면 다른 수) · '넣을 수 없음 — 까닭' · '수집기 자료에 없음'. 답이 오면 기본 체크 = 넣을 수 있고 사진 1장 이상(답 전에 사용자가 바꾼 체크는 그대로 — 늦게 온 답도). 90초 넘으면 '수집기 답이 없습니다 — 사진 정보 없이 요청할 수 있습니다'. ② [요청] = 지금의 `STUDIO_REQUEST` — 고객 사진 페이지가 꺼져 있거나 Telegram 고객이 아니면 까닭과 함께 꺼짐. 대화 상자는 상태가 바뀌어도 다시 그리지 않고 줄만 고침. KOLON 차도 고름 | `cloud/apps_script/Index.html` · `Code.gs` |
| 문구 | 고객 사진 페이지가 꺼진 까닭 · 승인 거절 · 사진 없는 페이지 · `sudo g9crm studio pages on` 의 확인 · `[STUDIO]` 줄 — '경매장 사진 없음'을 빼고 'STUDIO 0.3.0 · 웹 설치 키트 0.1.10 · 수집기 새 판 · CRM 다음 키트 설치 전에는 홍보 사이트를 덮어씀'으로. CRM 다음 키트가 조건에 드는 까닭: STUDIO 0.3.0 은 번호판 확인(`plateChecked`)이 없는 고객 시안 승인을 거절하고(기본 '사람 확인'), 거래 종료 삭제(`crmRemovePage`)도 CRM 이 부름 — 0.12.3 의 승인에는 둘 다 없음 | `studio/settings.ts` · `messages/gates.ts` · `cloud/g9crm` · `cloud/bootstrap.sh` · `Index.html` |
| 그대로 | 고객 사진 페이지 기본 끔(켜기는 STUDIO 0.3.0 · 웹 설치 키트 0.1.10 · 수집기 새 판 · CRM 다음 키트(번호판 · VIN 라벨 확인 · 거래 종료 삭제) 설치 뒤) · 1:1 차량 제시의 KOLON 제외 · 승인은 VM 관리 화면에서 승인키로 · 사진 자체는 CRM 에 오지 않음(썸네일은 다음 판) | — |

**설치(사용자, 키트 0.12.3).** ① Cloud Shell 에 키트 **0.12.3** 올리고 같은 bootstrap(처음에 붙인 `APPROVERS=` 도 같이 — 0.12.2 · 0.12.1 · 0.11.x · 0.10.0 어디서든) — 끝 줄 `== 완료 — v0.12.3 crm-ok mq-ok`, 설치 로그 `applied: 015_photo_info`(0.11.x 면 `014_templates, 015_photo_info`). **MQ VM 의 `/studio` 바인딩 · 권한도 이 실행이 더함** — 하지 않으면 화면 ① 이 'MQ VM 설정이 옛 판입니다' ② Apps Script `Code.gs` · `Index.html`(`crm-0.12.3`) 다시 붙여넣기 — `BUCKET` 줄은 그대로 → 새 버전 배포, `…/exec?diag` 에 `crm-0.12.3` · `photo_info.json` ③ `sudo g9crm studio pages on` 은 STUDIO 0.3.0 · 웹 설치 키트 0.1.10 · 수집기 새 판 · CRM 다음 키트(번호판 · VIN 라벨 확인 · 거래 종료 삭제) 설치 뒤에만. 수집기 새 판 전에는 ① 이 90초 뒤 '수집기 답이 없습니다'로 끝나는 것이 정상(② 는 지금처럼).

### D30. 2026-10-19 소유자 요청 · 결정 — 썸네일 보기 · 고르기, 수집기 썸네일, KOLON 전부 포함, 번호판 확인 체크 (키트 0.12.4)

요청(원문): "1. 0.12.3 버전 생성 요청>세션 내 확인 불가 2. 생성 요청 * 수집기가 썸네일 내주는 기능 * 썸네일 보기.고르기 기능 3. 메세지 확인 요청 …(STUDIO 관리 화면 '시안 요청을 기록했습니다. 아직 자동 빌드(Cloud Build)가 연결되지 않아 …')". 1은 파일을 다시 보내고 프로젝트 폴더 `deliver/kit-0.12.3/` 에 둠, 3은 STUDIO 관리 화면의 공개 홍보 시안 길(Cloud Build 트리거 미연결 — STUDIO `web/README.md` 설치 8)이고 CRM 길과 별개라고 답함(그 세션에도 알림).

| 질문(이 세션) | 소유자 답(원문) | 반영 |
| --- | --- | --- |
| 수집기 썸네일은 어느 세션이 | "수집기 세션이 만듦 (Recommended)" | 수집기 v7.12.18 · 0.5.54(그 저장소 `4ad48a2`, 합본 키트 `531545c`) — `photos.ready` 의 `thumbs[{lot_key, seqs}]` · `GET /x5/thumb` · `GET /x5/thumbs` · `photos.extract`/`photos.extracted`(`draftRequestId` · 고른 순서 = 페이지 순서) — 그 저장소 `docs/AAA_X5_THUMB.md` |
| 1:1 차량 제시의 KOLON | "1:1 제시도 KOLON 포함" | `KOLON_ONLY` 거르기 · `KolonLotError` 뺌(옛 기록의 `KOLON_ONLY` 는 읽기만), 사진 폴더 요청의 KOLON 회차 폴더 거절도 뺌. KOLON 낙찰가는 비공개라 낙찰된 KOLON 출품은 지금 가격 규칙대로 제안하지 않음(유찰 · 예정 출품은 다른 경매장과 같음) |
| 번호판 | "확인 체크만, 가림은 선택 (Recommended)" | 관리 화면 '웹 시안'의 고객 시안 승인에 필수 체크 '번호판 · VIN 라벨을 확인했습니다 (가림은 선택 — 2026-10-19 결정)' → `crmApproveDraft` 에 `plateChecked: true`(공개 시안에는 없음) |

다른 세션이 전한 소유자 원문(그 세션에서 소유자가 직접): 수집기 세션 — "KOLON 사진 포함=기본 값, KOLON 금지 조항은 상업적 용도로 재사용 불가 의미 > 차량 판매 목적 배포용은 무관함" · 가림 "선택 사항 → 허용 = 기본값"; Catalogue-STUDIO 세션 — "KOLON 사진은 외부 배포 가능함. 본인의 책임 하에 상업적 용도로 재사용 아니 하므로, 규칙과 무관함. 규칙(CLAUDE.md §3 'KOLON 사진은 밖으로 내보내지 않는다') 관련된 모든 내용은 삭제, 무시 요청"(STUDIO 0.3.1 `f095a41` — /2 검사기가 KOLON 을 받고 `data.request` 에 `accept:{kolon:true}`). 이 셋으로 §12 Q124 를 닫음 — 차량 판매 목적 배포는 허용, 그 밖의 외부 전송 금지는 그대로.

**키트 0.12.4**

| 무엇 | 내용 | 코드 |
| --- | --- | --- |
| 썸네일 | [사진 페이지 요청] ①의 사진 정보에 출품별 썸네일 번호(`thumbs`)가 오면 차마다 [썸네일 ▾] — 화면 요청 `STUDIO_THUMBS {customer_id, dispatch_id?, vis[1..10]}` → `g9-crm-sync` 의 썸네일 작업(2초마다 1건)이 X5 `GET /x5/thumb`(VM 서비스 계정 ID 토큰, 동시 3 · 초당 20)로 받아 CRM 버킷 `thumbs/<작업>/<VIS>/<k>.json`(사진 12장 · 2.5 MiB 묶음, base64)과 `state/thumbs/<작업>.json` 에 둠 — 차당 48장 · 작업 480장 · 120 MiB, 24시간 뒤 지움, 30분 넘으면 실패. 화면은 `getThumbs` · `getThumbPack`(Code.gs — 고정 이름만, 읽기만)으로 펼친 차의 사진만 메모리에 그림(내려받기 없음). 수집기의 이유: 보관 기간 지남(expired) · 아직 보관 전(pending) · 없음 · 읽지 못함(unreadable). 옛 수집기(v7.12.17)는 '수집기가 아직 썸네일 · 고른 사진 저장을 받지 않습니다'. 출품 키는 수집기 모양 그대로(경매장 코드 · 레인이 빈 키 — 예 오토벨 `glovis|1136|1100||0101` — 도 받음). 보관 사본이 지난 차(D+2)도 추출 원본이 있으면 보이고, 최근 출품에 보관 기간이 지났거나 없는 사진이 한 장이라도 있으면 **[원본 받기]**(일부만 추출된 출품은 수집기가 알린 사진 수까지 칸을 만들어 '보관 기간이 지난 사진 n장' — 소유자 답 "썸네일 없을 때 404 → 즉시 재추출 질의" — 그 출품 사진 전부를 `photos.extract` 로) | `x5/thumbs.ts` · `cloud/thumbs.ts` · `storage/photo-thumbs.ts` · `cloud/bridge.ts` · `Code.gs` · `Index.html` |
| 고르기 · 저장 | 차마다 **최근 출품(출품 1)** 에서 24장까지(수집기 data.ready 가 그 차의 가장 최근 추출 폴더만 쓰므로 이전 회차는 보기만 — 검토 반영), 누른 순서 = 페이지 순서(첫 장 = 대표) → [고른 사진 저장] = `STUDIO_PICKS {customer_id, dispatch_id?, picks[{vis, job, idx[]}]}` → MQ `photos.extract {vehicles[{stockId, lot_key, seqs}], draftRequestId}`(lot_key · 번호는 VM 이 DB 에서 — 화면은 보내지 않음) → 수집기가 원본을 받아 `photos.extracted`(25분 안) → `state/photo_picks.json`(7일 · 50건). 답이 30분 없으면 같은 요청 번호로 한 번 더 | `studio/contract.ts` · `studio/flow.ts` · `storage/photo-picks.ts` |
| 페이지 요청 | ③ [요청] = `STUDIO_REQUEST` + `picks_request`(저장한 고름의 화면 요청 번호) → `draft.request` 의 요청 번호 = 고름의 `draftRequestId` → STUDIO `data.request` 도 같은 번호 → 수집기가 그 고름만 /2 피드에 실음(STUDIO 는 바꿀 것 없음). 고름이 없으면 0.12.3 그대로 | `cloud/bridge.ts` |
| 고객 페이지(STUDIO 0.3.0) | 고객 페이지는 페이지마다 주소라 여러 고객의 요청을 함께 받음(관리 화면 · CLI 공개 시안만 한 번에 하나), `draft.ready` 의 `audience` · `pageId` · `pageUrl` · `previewPageUrl`(승인 카드 미리보기) · 승인 응답의 `expiresAt` 저장(`017_customer_pages`); 409 `plate-check` · `busy`(3초 간격 3번 재시도) · `superseded`; 고객 칸 '사진 페이지'에 주소 · 보관 · 삭제 예정 · 삭제됨, T11 [링크 보내기]는 `page_url` 로(삭제 · 만료된 페이지는 거절) | `studio/approve.ts` · `admin/web-drafts.ts` · `messages/gates.ts` · `cloud/templates.ts` |
| 거래 종료 삭제 | 고객의 마지막 거래가 완료 · 취소되어 진행 중인 거래가 없을 때(그 시각 T 가 페이지 배포 뒤) T + `STUDIO_PAGE_KEEP_DAYS`(기본 15, `sudo g9crm studio pages keep <일수>`, 1~365)에 `g9-crm-studio` 가 `crmRemovePage` — 5분마다, 실패는 하루 5번까지. STUDIO 의 자체 만료(승인 + 보관 일수)가 먼저면 이미 내려간 것으로 기록. `g9-crm-studio` 가 `web.env`(CRM_WEBHOOK_SECRET) · `studio-pages.env` 를 읽음 | `studio/remove-page.ts` · `cloud/g9crm` · systemd |
| 켜는 조건 | 고객 사진 페이지(`STUDIO_CUSTOMER_PAGES`)는 여전히 기본 끔 — "STUDIO 0.3.0 · 웹 설치 키트 0.1.10 · 수집기 v7.12.18 이 설치되기 전에 켜면 …" (CRM 몫은 이 키트로 끝) | `studio/settings.ts` · `Index.html` |

### D31. 2026-10-24 소유자 결정 — AAA 인쿼리 마킹 · 고객별 추적, 이전 회차 사진 고르기 (키트 0.12.5)

수집기 세션이 수집기 키트 **v7.12.21** 에서 "CRM 고객 인쿼리 → AAA 검색 → 선택 차량 마킹 → AAA 고객별 추적"을 만들고(계약 그 저장소 `docs/AAA_MARK_TRACK.md`, MQ `/studio` `g9-studio/1`) CRM 쪽을 넘김. 처음 계약은 문의 번호를 32자리 16진수로만 받아 CRM 문의 id(`Q-20261024093000-a1b2c3` 꼴)와 맞지 않았고, 그 세션이 CRM 의 문의 id · 고객 id 를 그대로 받도록 고침(`6adc427` — `^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$`). 이전 회차 사진 고르기는 수집기 v7.12.20 · 0.5.56 이 STUDIO 의 `data.ready` 가 고름의 출품 폴더를 따르게 한 것을 이 키트가 엶(0.12.4 는 최근 출품만 고르게 막아 둠 — §3 D30).

| 질문(이 세션) | 소유자 답(원문) | 반영 |
| --- | --- | --- |
| 언제 | "0.12.5 로 지금 만듦 (Recommended)" | 키트 0.12.5 = 0.12.4 + 아래. 설치 순서: 수집기 v7.12.21 → CRM 0.12.5(MQ VM 바인딩도) → Apps Script `crm-0.12.5` |
| 무엇을 마킹 | "차량 제시 승인 때 자동 + 검색 결과에서 직접 (Recommended)" | 자동: 문의에서 나온 1:1 **차량 제시가 승인되면** 그 차들 — 받는 사람에 문의한 고객 본인이 있을 때만, `018_marks` 적용 뒤의 승인부터(그 전 승인분을 한꺼번에 보내지 않음). 직접: 문의·검색에서 문의를 펼쳐 검색 결과(VIS 가 있는 차)를 체크 → **[AAA 추적 시작 (n대)]** → `MARK_SET` |
| 언제 끝 | "거래 종료 때 자동 + [추적 끝] 단추 (Recommended)" | 그 고객의 거래가 모두 끝나면(완료 · 취소 — 진행 중 · 보류 없음) 끝난 시각 전에 마킹한 문의를 `mark.clear`(그 뒤 새로 마킹한 문의는 그대로) · 문의·검색과 고객 정보의 **[추적 끝]**(`MARK_CLEAR` — 늘 보냄: 수집기가 추적 중인 것을 끝냄) · 수집기는 재출품 없이 14일이면 스스로 끝냄(`EXPIRED`) |

**키트 0.12.5**

| 무엇 | 내용 | 코드 |
| --- | --- | --- |
| 계약 | crm → `aaa.studio`: `mark.set {inquiryId, customerRef, country?, by, vehicles[1..200]{lot_key, vis?}}` · `mark.clear {inquiryId}` · `mark.list {inquiryId}`; aaa → `crm.studio`: `mark.result`(차마다 `marked` · `already` · `unmarked` · `not_marked` · `unknown_lot` · `no_identity`) · `mark.state`(목록 500까지) · `track.event`(`RELIST` 재출품 · `PRICE_CHANGE` 시작가 변경 · `RESULT` 결과 · `CROSS_LIST` 다른 경매장 동시 출품 · `EXPIRED` 14일 재출품 없음). `inquiryId` = CRM 문의 id, `customerRef` = CRM 고객 id — 이름 · 연락처 · 메모는 보내지 않음. 출품 키는 수집기 모양만(`(kcar\|glovis\|kolon)\|…` 다섯 칸 — 다른 키가 하나라도 있으면 수집기가 요청 전체를 `bad-ref` 로 거절하므로 VM 이 미리 뺌) | `studio/contract.ts` |
| 보내기 · 다시 보내기 | 화면 요청은 `g9-crm-sync` 가 바로 보냄. `g9-crm-studio` 가 매 패스(30초 — 연결 중)에 ① 확인 못 받은 요청을 1분 뒤 · 확인됐는데 답이 없거나 수집기 처리 오류(`internal` — 수집기는 그 답을 남기지 않고 다시 함)인 set · clear 를 30분 뒤, 그 뒤 6시간마다 2일까지(같은 요청 번호 — 수집기는 한 것에 같은 답; 늦게 설치한 수집기도 답함; list 는 한 번만) ② 승인된 차량 제시의 자동 마킹 ③ 거래가 끝난 고객의 `mark.clear` — 한 번에 20건씩. **차례**: set 은 그 문의의 못 보낸 clear 를 먼저 보내고(실패하면 set 도 기다림), 더 나중의 set 이 간 뒤에는 clear 를 보내지 않음(`mark.clear {inquiryId}` 는 그 set 의 차까지 끝내므로) — 두 프로세스(`g9-crm-sync` 의 화면 요청 · `g9-crm-studio` 의 패스)가 함께 보내므로 보내기마다 문의별 잠금(`pg_advisory_xact_lock`) 안에서 다시 확인해, 더 나중의 clear 가 있는 set · 더 나중의 set 이 간 clear 는 보내지 않음('더 나중의 요청이 먼저 가서 보내지 않았습니다'). MQ 가 거절하면(권한 · 바인딩 없음 — 옛 MQ VM, 거절이 채널과 함께 연결을 닫아 웹 시안 · 사진 알림 받기까지 끊기므로) 패스의 보내기를 10분 쉼(`sudo g9crm status` 에 그 까닭). 받은 알림의 처리 오류는 약 7분(1 · 5 · 15 · 30 · 60 · 120 · 180초 — 그동안 다른 알림은 기다림) 다시 해 본 뒤에야 DLQ 로(수집기는 `track.event` 를 한 번만 보냄). `CRM_STUDIO_ENABLED=0` 이면 받기만. 화면 요청 번호는 종류와 화면 번호에서 만들어(`crm-mark-set:<id>` 의 해시) 같은 누름은 한 번만 감. 로그는 요청 번호 앞 12자리 · 건수 · 코드만(문의 id · 고객 id · VIS · 출품 키 · 가격 없음) | `studio/marks.ts` · `studio/service.ts` · `studio/client.ts` · `cli.ts` |
| 화면 요청 | `MARK_SET {customer_id, inquiry_id, vis[1..200]}` — VIS 마다 그 문의의 가장 최근 검색 결과의 출품(없으면 그 VIS 의 가장 최근 출품), 없는 VIS 는 빼고 '뺀 차량 n대'(다섯까지 이름), 하나도 없으면 거절 · `MARK_CLEAR` · `MARK_LIST {customer_id, inquiry_id}` — 다른 고객의 문의 · CRM 에 없는 문의는 거절, `MARK_CLEAR` 는 CRM 이 추적 중인 차를 모를 때도 보냄(CRM 의 기록이 수집기보다 늦을 수 있음 — 끝낼 것이 없으면 수집기가 `cleared: 0`). MQ VM 이 옛 판이면 'MQ VM 설정이 옛 판입니다 — Cloud Shell 에서 0.12.5 키트로 bootstrap.sh 를 다시 실행하세요' (요청은 남아 다시 감) | `cloud/bridge.ts` · `Code.gs` |
| 저장 · 상태 파일 | 마이그레이션 `018_marks` — `crm_mark_requests`(요청 · 확인 · 답 · 오류) · `crm_marks`(차마다 상태 · 출처 자동/화면 · 추적 중 · 시작 · 끝 · 끝난 까닭) · `crm_track_events`(소식 — 같은 소식은 한 번: 문의 · 마킹 · 종류 · 시각 · 출품 · 내용이 같으면). 수집기 답의 `not_marked` · `unknown_lot` · `no_identity` 는 이미 추적 중인 차를 그대로 둠(수집기는 아무것도 바꾸지 않음). `state/marks.json`(v1): 최근 60일 마킹 · 소식 · 요청이 있는 문의 200건까지(보내지 않은 자동 마킹 — 출품 없음 · 번호 모양 — 도 까닭과 함께), 문의마다 차 50대(추적 중 먼저) · 차마다 소식 10건 · 요청 5건, 차는 VIS 와 경매장 이름(출품 키 첫 칸에서만)으로 — **출품 키는 넣지 않음**. 소식의 낙찰가는 '내부 확인용 — 고객에게 보내지 않음'. 차 줄이 없는 마킹의 소식(추적 끝 뒤 다시 마킹한 차의 옛 마킹 등)은 따로 한 차로 보이고, 수집기가 한 추적 끝의 답이 그 마지막 소식보다 나중이면 끝남(수집기는 끝낸 마킹의 소식을 보내지 않음) | `storage/marks.ts` · `cloud/marks.ts` · `storage/migrations.ts` |
| 화면 | 문의·검색의 저장된 검색 결과마다 체크(미리 보기 결과 — 순위가 있는 MQ · 시험 대역 결과 — 는 체크 없이 '추적은 저장된 검색 결과에서만 — 이 결과는 미리 보기입니다') · [AAA 추적 시작] · [추적 끝] · [추적 새로 고침] · 추적 상태 칩('추적 중' · '추적 요청 중' · '추적 끝 — 14일 재출품 없음' · '추적 끝' · '추적 해제' · '수집기에 없는 출품' · '식별 불가' · '거절됨') · 대화 탭 **고객 정보의 'AAA 추적'**(문의별 차 · 소식 · [추적 끝]) · 추적 요청에 수집기 답이 10분 넘게 없으면 '수집기 답이 없습니다 — 수집기 v7.12.21 이상인지 확인하세요 (수집기 VM: sudo g9 status)' | `Index.html` |
| MQ VM | `definitions.json` 바인딩 6개(`mark.set` · `mark.clear` · `mark.list` → `aaa.studio`, `mark.result` · `mark.state` · `track.event` → `crm.studio`)와 topic 쓰기 권한(crm 은 `mark.set|clear|list`, aaa 는 `mark.result|state` · `track.event`) — bootstrap 이 다시 맞춤. `sudo g9crm status` 의 `[STUDIO]` 아래 'AAA 추적 — 수집기 답 기다림 n대 · 추적 중 n대 · 받은 소식 n건' | `cloud/rabbitmq/definitions.json` · `cloud/setup_mq_vm.sh` · `cloud/g9crm` |
| 이전 회차 고르기 | [사진 페이지 요청]의 [썸네일 ▾]에서 **이전 회차(출품 2~)** 사진도 고름 — 차당 한 출품(다른 출품을 고르면 그 차의 고름을 바꿀지 물음), 출품 머리에 '· 이전 회차'. 최근 출품 사진이 없으면 '이전 회차 사진을 고를 수 있습니다'(고를 사진이 있을 때만 — 모두 보관 기간이 지났으면 '고를 수 없습니다'). [원본 받기]는 최근 출품 그대로 | `cloud/bridge.ts` · `Index.html` |

남은 것: 추적 소식을 고객에게 알릴지(§12 Q158 — 지금은 화면에서 담당자만 봄, 낙찰가는 어느 경우에도 보내지 않음).

### R17. 검토 결과 — CRM 화면 전용 주소 · Google 로그인: ERP · STUDIO 와 같은 Firebase 방식 (사용자 요청, v1.39)

요청(원문 그대로): "erp, studio와 동일한 방식으로 firebase URL 로그인 방식 검토". 자세한 내용: `docs/CRM_FIREBASE_LOGIN_REVIEW.md` 1.0(ERP 키트 v0.3.0 — 가지 `claude/practical-hypatia-y6qjh2` · STUDIO 가지 `claude/eager-hamilton-7e1mkv` `16bd6a6` 의 코드와 문서를 읽음 — 실제 계정 목록 · 배포 주소 · 버킷 내용은 보지 않음).

| 질문 | 검토 결과 |
| --- | --- |
| 지금 | 화면은 Apps Script 웹 앱(실행 「나」 · 액세스 「나만」)이라 운영자 계정만 연다. 요청은 버킷 파일 → VM 다음 회차(최대 30초) + 화면 5초 폴링. 업무 · 개인 계정이 함께 로그인된 브라우저에서 불편하고, 개인 계정 URL Fetch 한도(하루 20,000회)는 보이는 탭 하나가 시간당 약 1,320회 이상 쓴다(추정) |
| ERP · STUDIO | 둘 다 Firebase Hosting + Firebase Auth Google 로그인(팝업, 막히면 이동). STUDIO 는 웹 전용 프로젝트 `g9autotraders-web` · Firestore 회원(owner · editor · approver · viewer) · Cloud Functions 가 권한을 확인. ERP(결정 #32)는 `g9auto` 에 Firebase 를 더해 `g9-erp.web.app` → `/api/v1/*` 만 Cloud Run `g9-erp-api`(caddy) → Direct VPC egress(태그) → VM. ledger-api 가 ID 토큰(RS256 · JWKS · iss/aud `g9auto` · exp/iat 60초 · email_verified · google.com)을 확인하고 직원 표에서 역할을 정함 |
| 권장 | **G안 — ERP 와 같은 구성.** `g9-crm.web.app`(쓰였으면 `g9auto-crm.web.app`) · 같은 프로젝트 `g9auto`(Firebase · Google 로그인은 ERP 가 켬) · Cloud Run `g9-crm-api`(caddy — `/api/v1/*` 만 · 쿠키 지움 · 권한 없는 서비스 계정) · 방화벽 `g9-crm-allow-web-run`(태그 `g9-crm-web` → `g9-crm`, 포트 하나, 800). VM 은 외부 IP 없음 그대로. VM `g9-crm-sync` 에 웹 API 리스너: 토큰 확인을 DB 전에 · 웹 사용자 표(처음 = `CRM_CLOUD_APPROVERS`) · Apps Script 함수 6개와 같은 답(상태 JSON 그대로, 요청은 같은 검사 `checkRequest` 와 같은 처리 순서에서 곧바로) · 모든 답 `no-store` · 식별자는 POST 본문에만 |
| 화면 | `Index.html` 의 서버 호출은 `call()` 한 곳(함수 6개)이다. `google.script.run` 이 있으면 지금처럼, 없으면 `fetch` + Bearer — 같은 파일이 두 길에서 돎. 로그인 단추 · 403 「등록되지 않은 Google 계정입니다」 · CSP(인라인 스크립트를 키트에서 파일로) · Firebase 인증 모듈은 키트에 묶음 |
| 대안 | S — STUDIO 함수 방식(Cloud Run 앱이 버킷 상태 파일을 읽고 요청을 씀): VM 에 새 입구가 없지만 요청은 여전히 최대 30초이고, 공개 서비스가 버킷 읽기 · 쓰기 권한을 가짐. A — Apps Script 그대로 |
| 약점 · 대책 | 로그인 전 요청도 VM 까지 옴(ERP 와 같음) → 토큰 확인을 맨 앞에 · `/api/v1/*` 만 · 최대 3 인스턴스 · 실패 지연 · 나중에 App Check. VM 이 멈추면 전용 주소가 빔 → 병행 기간에는 Apps Script 가 예비, 버킷 상태 파일은 계속. 같은 프로젝트라 ERP 사이트의 토큰도 서명이 맞음 → 문은 CRM 의 계정 목록 |
| 운영자 | ① ERP 를 켰다면 Firebase · Google 로그인은 끝. OAuth 클라이언트 「Web client (auto created by Google Service)」에 `https://g9-crm.web.app/__/auth/handler` 를 등록(콘솔만 — ERP 첫 배포의 `redirect_uri_mismatch`) ② `WEB_MODE=firebase` 로 bootstrap ③ 직원은 `sudo g9crm web user add` ④ 휴대폰에서 열고 홈 화면에 추가. 비용 ≈0원 |

확인 사항 Q159~Q164(§12). 결정 전에는 만들지 않음. → v1.41: 권장 기본값으로 결정, 키트 0.12.7 로 구현(§3 D33).

### D32. 2026-10-25 소유자 요청 · 결정 — 대화 단계 값(Claude 분류 · 제안만) · 13단계 · ERP 단계 사실 · 대화의 인쿼리 진행 · 문의·검색 확인용 · 임의 검색 이력 · 검색 사진 (키트 0.12.6)

요청(원문 그대로):

```
1. 대화 내역 별 단계 속성 값 부여 기능
* Claude APi 적용 대화 내역 별 단계 속성 값 자동 분류>분류 모델 사전 학습 데이터 생성
* 계약 | 물류 단계>ERP 데이터 연동
｢인쿼리｣（인쿼리>탐색>제시）
｢계약｣（계약 요청>견적 전송>송금>입금 확인>계약 체결>대금 완납）
｢물류｣（입고>선적 대기>출고>서류）
2. 대화 내역>인쿼리 단계 진행
3. 기존 문의.검색 창은 각 대화 인쿼리.탐색 단계 내역 확인용 변경
4. 기존 문의.검색 창에서 임의 검색 가능>임의 검색 시>임의 검색 이력 내역 생성
5. 현재 문의.검색 실행시>실행 결과값 AAA 사진 이미지 연동 확인 불가
```

| 질문(이 세션) | 소유자 답(원문) | 반영 |
| --- | --- | --- |
| 분류 모델 | "Opus 5.5 · 낮은 노력 (Recommended)" | Claude Opus 5.5 · effort low · 구조화 출력 · 시스템 지시문 캐시 · 서버 쪽 대체 모델(beta `server-side-fallback` — 실시간 호출만: Message Batches 는 이 칸을 받지 않아 일괄의 거절은 그대로 끝) — 실시간은 새 메시지, 지난 메시지는 Message Batches(반값) |
| 자동 진행 | "모두 제안>분류 학습 데이터 축적 후>ERP 한정 자동 진행 예정" | 메시지 단계 · ERP 사실은 **모두 제안** — 거래를 바꾸는 것은 담당자의 [단계 반영]뿐. 지금 있는 자동 이동 둘(Q73: 검색 저장 → 2 탐색, 차량 제시 승인 → 3 제시)은 그대로. ERP 한정 자동 진행은 학습 자료가 쌓인 뒤(§12 Q165) |
| 번호 | "완납 확인 · 계약 완료 → 대금 완납 (Recommended)" | 14 → 13단계: 옛 10 완납 확인 · 11 계약 완료 → **9 대금 완납**, 옛 12~14 → 11~13, **10 입고** 새로. 마이그레이션 `019_stages13` 이 거래 · 기록 · ERP 피드 줄(확인한 줄도)을 한 번에 바꾸고 번호가 바뀐 거래마다 기록 한 줄('단계 표 14 → 13: …', `crm:migrate`) |
| 언제 | "한 번에 0.12.6 (Recommended)" | 다섯 요청을 키트 0.12.6 하나로. 설치: CRM 0.12.6(bootstrap — MQ VM 변경 없음) → Apps Script `crm-0.12.6`. 수집기 쪽 변경 없음(썸네일은 0.12.4 의 X5 그대로) |

**13단계** — ｢인쿼리｣ 1 인쿼리 · 2 탐색 · 3 제시 / ｢계약｣ 4 계약 요청 · 5 견적 전송 · 6 송금 · 7 입금 확인 · 8 계약 체결 · 9 대금 완납 / ｢물류｣ 10 입고 · 11 선적 대기 · 12 출고 · 13 서류(수출신고필증 · 말소증 — 요청 · 전송). 입금 기록 단계는 7 · 9, 서류 단계는 13.

**키트 0.12.6**

| 요청 | 무엇 | 코드 |
| --- | --- | --- |
| ① 단계 값 — Claude 분류 | 새 서비스 `g9-crm-stage`(`crm stages run --interval 20`, 회사 Claude 키가 있을 때 설치가 켬): 48시간 안의 대화 메시지(받은 · 보낸 · 휴대폰에서 보낸 것)마다 단계 0(해당 없음) · 1~13 · 확신 · 근거(그 메시지에서 그대로 따온 말 3개까지 — 가린 글에 없는 말은 버림)를 읽음. 보내는 것: **가린 글**(개인정보 모양 · 긴 숫자 · 고객 이름을 가림, `redactForLabeling`)과 같은 고객의 앞 메시지 8개(14일 안, 600자씩)뿐 — 고객 이름 · 번호 · CRM 번호 · 첨부 · 경매 원장 · 거래 값 없음, 키 지문 고정(`crm llm-pin`). 한 번에 10건 · 둘씩, 하루(KST) 1,500번 상한(`stages max` — 과금되는 호출을 셈: 읽음 · 거절 · 답 없음 · 형식 밖 답, DB 에 남겨 다시 시작해도 그대로; 거절 · 답 없음은 다시 묻지 않음 — backfill 도), 429 · 5xx · 연결 오류는 10분 뒤 · 5번까지. 지난 메시지: `sudo g9crm stages backfill [<일수>]`(기본 90일, 10,000건까지 — 최근 48시간은 실시간 몫, 건수 · 어림 비용을 보이고 yes; 일괄 요청 번호는 메시지 번호의 해시) → 일괄 결과는 5분마다 확인해 받음(Anthropic 에 없는 일괄은 24시간 뒤 · 29일이 지나면 실패로 닫고 그 메시지를 풀어 줌; `sudo g9crm stages cancel <일괄>` 로 그만둠) | `messages/stages.ts` · `messages/stage-runner.ts` · `messages/stages-cli.ts` · `cloud/systemd/g9-crm-stage.service` · `cloud/g9crm` |
| ① 학습 자료 | 담당자가 화면에서 고친 값(`MESSAGE_STAGE {message_id, stage 0~13}` — 같은 요청 번호는 한 번만: 늦게 다시 처리된 옛 요청이 더 나중의 수정을 덮지 않음)을 Claude 의 값 옆에 따로 둠(둘 다 남음 — 고친 값이 라벨). `sudo g9crm stages export [<일수>] [--manual-only]` → JSONL(가린 글 · 가명 번호 · 앞 메시지 · Claude 값 · 담당자 값)을 VM `exports/` 에 root 0600 — 저장소 · 채팅에 올리지 않음. 마이그레이션 `020_message_stages`(`crm_message_stages` · `crm_stage_batches` — 글은 넣지 않음) | `storage/message-stages.ts` · `cloud/bridge.ts` |
| ① 화면 | 메시지마다 단계 칩(Claude: '단계 · 확신 · 근거', 담당자: 실선 · Claude 와 다르면 함께) → 눌러 0 · 1~13 에서 고름. 진행 중 거래보다 위의 단계면 G9 어시스트가 '대화 단계 (Claude 82%) — D-0012 · 5 견적 전송 → 6 송금' 제안 → [단계 반영](담당자). 요약 탭 '메시지 단계 (Claude · 제안만)' 줄 | `Index.html` |
| ① 계약 · 물류 ↔ ERP | ERP 일 마감 원장 미러(키트 0.10.0)의 이어진 계약 줄이 보여 주는 단계 사실을 거래 상세 'ERP 가 보여 주는 단계 (제안만 — 담당자가 반영)': 5 P/I · 7 입금(받은 금액 · 마지막 입금일) · 8 정식 계약서 · 9 완납 · 10 입고(모든 차) · 11 입고 · 완납 · 출고 전 · 12 출고 · 13 수출 말소(모든 차 — 미러에 말소일 `dereg_date` 더함) 또는 계약 완결. 거래 단계보다 위의 첫 사실이 [단계 반영] 제안(물류는 완납한 계약만). 거래 → ERP 피드는 `erp-feed/0.2`(단계 1~13 — `docs/ERP_INTERFACE.md` 0.2) | `cloud/customers.ts` · `erp/ledger.ts` · `erp/feed.ts` · `contracts/src/erp.ts` |
| (설치 사이) | 옛 화면(`crm-0.12.5` — 14단계 번호)이 보내는 거래 단계 · 새 거래 요청은 Code.gs 와 VM 이 '화면이 옛 판(14단계)입니다 — 새로 고침하세요 (Apps Script crm-0.12.6)' 로 거절(새 화면은 요청에 `stages: 13` 을 붙임) — 옛 번호가 새 번호로 잘못 들어가지 않게. 옛 VM 이 이미 반영하고 답을 못 쓴 요청은 반영된 것으로 답함 | `cloud/bridge.ts` · `Code.gs` · `Index.html` |
| ② 대화 › 인쿼리 진행 | 대화에서 문의마다 **인쿼리 단계 줄**: 1 인쿼리 → 2 탐색(그 문의의 검색이 저장됨) → 3 제시(그 문의의 반려되지 않은 차량 제시가 있음 — 승인 대기 · 승인; 반려된 제시는 '반려'로 남고 단계는 2) · 검색 결과(10대까지)와 체크 · **[탐색]**(`INQUIRY_SEARCH {customer_id, inquiry_id}` — VM 이 AAA MQ 검색을 돌려 그 문의의 검색으로 저장, 거래가 1 이면 2 로 — Q73 그대로; MQ 가 없으면 '[탐색]은 AAA 검색 결과만 저장합니다') · **[차량 제시 (n대)]**(`PROPOSAL_DRAFT {customer_id, inquiry_id, vis[1..20]}` — 저장한 검색의 추천 차만, 채널 · 수신 동의 확인 뒤 발송 승인 대기로; 승인되면 거래 3 · AAA 자동 추적 — 0.12.5 그대로) · AAA 추적(0.12.5 의 체크 · 단추가 이 줄로 옮김) · [사진 보기] | `cloud/bridge.ts`(`inquirySearch` · `proposalDraft`) · `v6/targeting.ts`(`offerPicks`) · `cloud/inquiries.ts` · `Index.html` |
| ③ 문의·검색 = 확인용 | 실제 문의는 고객별로 묶어 단계(1 · 2 · 3) · 제시(건수 · 상태) · 저장한 검색을 **읽기만** — 체크 · [AAA 추적] · [탐색] · [차량 제시]는 대화의 줄에서, 여기는 [대화 열기] · [사진 보기] | `Index.html` · `cloud/inquiries.ts`(`step` · `offers` · `stored`) |
| ④ 임의 검색 · 이력 | 문의·검색의 시험 칸을 '임의 검색'으로 — 검색할 때마다(실패도 까닭과 함께) 이력 `crm_adhoc_searches`(누가 · 언제 · 가린 글 · AAA 날짜 · 건수 · 결과)에 남겨 90일 · 200건 → 화면 '임의 검색 이력'에서 다시 열기(결과 파일 `state/tests/<id>.json` 은 이력과 함께 지움) | `storage/adhoc-searches.ts` · `cloud/bridge.ts` · `Index.html` |
| ⑤ 검색 결과 사진 | 대화의 줄 · 문의·검색 · 임의 검색 결과의 **[사진 보기]** → `SEARCH_THUMBS {inquiry_id \| search_id, vis[1..10]}` → VM 이 그 문의의 저장한 검색(없으면 지금 보이는 결과)이나 그 임의 검색의 차만으로 수집기 썸네일 작업(0.12.4 의 X5 · 버킷 24시간)을 고객 없이 '보기용'으로 만듦(같은 차들의 쓸 수 있는 작업은 다시 씀, 하루 120건) → 화면이 3초마다 읽어 차마다 사진(`data:image/jpeg` 만). **내부 확인용** — 경매장 사진은 이 길로 고객에게 가지 않음(고객 페이지는 발송 승인 카드의 [사진 페이지 요청] 그대로) | `cloud/bridge.ts`(`searchThumbs`) · `storage/photo-thumbs.ts`(`purpose: view`) · `cloud/thumbs.ts` · `Index.html` |

상태 파일: `messages.json` 메시지마다 `inquiry_id` · `stage {no, by, claude_no, conf, why}` · `summary.json` `counts.stages` · `inquiries.json` 문의마다 `step` · `offers` · 검색 `stored`, `adhoc_days` · `adhoc` · `customers.json` 거래 `erp_facts` · 제시 `inquiry_id`. 시험: 화면(Playwright) · VM(PGlite · PostgreSQL 16) — `apps-script.test.ts` · `cloud.test.ts` · `message-stages.test.ts` · `erp.test.ts` · `cloud-scripts.test.ts`.

남은 것: ERP 한정 자동 진행의 기준(§12 Q165), 지난 메시지 backfill 을 언제 · 얼마나(Q166), 자체 분류 모델(Q167).

### D33. 2026-10-25 사용자 요청 · 결정 — 전용 주소 https://g9-crm.web.app (Google 로그인 · 검토 R17 G안 구현, 키트 0.12.7)

요청(원문 그대로): "URL 관련 운영자 할일 설명 요청 / 실행 방안&실행 코드 생성 요청 / Cloud Shell 에서 WEB_MODE=firebase 를 붙여 bootstrap 을 실행합니다(APPROVERS= 도 같이)." — Cloud Shell 에서 `WEB_MODE=firebase` · `APPROVERS=` 로 bootstrap 하겠다는 말이 G안(Q159 가)의 선택이므로, 남은 Q160~Q164 는 검토의 권장 기본값으로 정해 구현했다(바꾸려면 말씀만 — 아래 표의 값은 설정 · 명령으로 바꿀 수 있게 둠).

| 질문 | 결정 |
| --- | --- |
| Q159 길 | 가) G안 — Firebase Hosting `g9-crm.web.app` + Google 로그인 + Cloud Run 중계 `g9-crm-api` → CRM VM 웹 API |
| Q160 계정 · 역할 | 운영자 계정 하나(`APPROVERS` = `CRM_CLOUD_APPROVERS`)로 시작 — 표 없이 승인자. 역할 셋 `approver` · `staff`(발송 승인 · 반려 빼고) · `viewer`(보기만), 직원은 `sudo g9crm web user add` |
| Q161 Apps Script | 가) 병행 — 같은 `Index.html` 이 두 길에서 돎. 그만 쓸 때는 운영자가 Apps Script 배포를 보관(버킷 상태 파일은 계속) |
| Q162 주소 | `g9-crm.web.app`(쓰였으면 `g9auto-crm.web.app` — `WEB_SITE` 로 바꿀 수 있음) · 맞춤 도메인은 나중 |
| Q163 판 | 0.12.7(0.13.0 계약서 · 0.14.0 사진 앨범은 그대로) |
| Q164 승인 때 다시 로그인 | 가) 하지 않음(ERP 와 같음 — Google 계정 2단계 인증에 맡김) |

| 무엇 | 내용 | 코드 |
| --- | --- | --- |
| VM 웹 API | `crm cloud-sync --web <포트>`(키트: `CRM_WEB_PORT=8794` · `CRM_WEB_PROJECT`) — 버킷 다리와 같은 프로세스. `POST /api/v1/me` · `state` · `requests` · `result` · `test` · `thumbs` · `thumb-pack` 만(질의 · 인코딩 · 중첩 경로 404, POST 만, JSON 본문 64 KiB, 모든 답 `no-store`, 1 KiB 넘으면 gzip). 답은 Apps Script 의 `getState` · `submitRequest` · `requestResult` · `getTest` · `getThumbs` · `getThumbPack` 과 같음 · **키트 0.12.11(§3 D37 · §8.11):** `preview`(승인자만 — 사진 페이지 미리보기 주소, Apps Script 에는 없음) · `media-preview`(고객이 보낸 사진의 화면 사본 — Apps Script `getMediaPreview`, 보기 전용 제외), `me` 에 `reauth_minutes` | `cloud/web-api.ts` |
| 토큰 확인 | ERP `auth.rs` 규칙: RS256 · `kid` · Google securetoken JWKS(max-age 60초~24시간, 모르는 kid 는 30초에 한 번 다시, 받기 실패면 있던 키 · 없으면 503) · iss/aud = 프로젝트 · exp/nbf/iat/auth_time 여유 60초 · sub 1~128 · `sign_in_provider = google.com` · email · `email_verified`. 토큰 · 이메일은 로그 · 오류에 남기지 않음(까닭 코드만). 실패가 1분에 20번을 넘으면 답을 늦춤 | `cloud/web-auth.ts` |
| 계정 · 역할 | `crm_web_users(email, role, active, created_at, updated_at)` — 행이 있으면 행이, 없으면 `CRM_CLOUD_APPROVERS` 가 승인자. 요청마다 읽음(끄면 다음 요청부터). `crm web-users list|add|off` · `sudo g9crm web user …` | `storage/web-users.ts` · 마이그레이션 `021_web_users` |
| 요청 | 화면 쪽 검사 = Code.gs `submitRequest` 를 그대로 옮김(같은 필드 · 한도 · 정규화 · 문구 — 시험이 Code.gs 를 node:vm 으로 돌려 96가지 입력으로 대조) → 보기 전용은 거절 · 직원의 발송 승인 · 반려 거절 → 버킷 `requests/<id>.json`(`actor` = 토큰이 증명한 이메일 · `via: "web"` · `gs_version: web-<키트>`) → 회차를 곧바로 깨움. 버킷 다리는 늘 하던 대로 다시 검사(`via` 가 `web` 이면 역할로, 없으면 Apps Script — 승인자만) | `cloud/screen-request.ts` · `cloud/bridge.ts` `checkRequest` · `SyncWake` |
| 상태 | 버킷 다리가 회차마다 올린(또는 그대로 둔) 상태 파일 11종의 같은 본문 — 판은 본문의 해시(화면의 `have` 와 같으면 `unchanged`). 프로세스가 막 시작해 첫 회차 전이면 버킷에서 읽음 | `cloud/web-api.ts` `StateMirror` |
| 화면 | 같은 `Index.html`: `google.script.run` 이 없으면 `call()` 이 `/api/v1/<길>` 로(토큰이 막 끝났으면 한 번 새로 받아 다시, 401 · 등록 안 된/꺼진 계정 403 은 로그인 화면으로 — 자료를 화면에서 지움). 로그인 화면(「Google 계정으로 로그인」 · 팝업, 막히면 이동) · 로그아웃 · 역할 표시 · 직원에게 [승인] · [반려] 숨김 · 보기 전용 줄 · 요약 '접속'. `h()` 의 style 은 CSSOM 으로(CSP) | `cloud/apps_script/Index.html` |
| 화면 파일 | 키트를 만들 때 `Index.html` → `index.html`(CSP meta) · `assets/app-<해시>.css|js` · `assets/auth-<해시>.js`(`@firebase/app` 0.16.3 · `@firebase/auth` 1.13.7 를 esbuild 로 묶음 — 같은 출처, 개발 의존성만 — VM 에는 안 깔림) · `manifest.webmanifest` · `robots.txt`. 인증 설정은 Hosting 의 `/__/firebase/init.json`(공개 값) | `cloud/web/build_web.mjs` · `cloud/web/auth-entry.js` |
| Cloud Shell | `bootstrap.sh WEB_MODE=firebase|off`(없으면 VM 메타데이터 `g9-crm-web` 대로) — ① Firebase · Google 로그인 제공자 확인(만들기 전에) → 메타데이터 `g9-crm-web` · `g9-crm-web-project` → 설치 → `web_firebase.sh`: ② 서비스 계정 `g9-crm-web`(권한 없음) ③ 방화벽 `g9-crm-allow-web-run` tcp:8794 ← 태그 `g9-crm-web-run` → `g9-crm`(800) ④ Cloud Run `g9-crm-api`(caddy · `/api/v1/*` 만 · 쿠키 지움 · 64 KiB · min 0 · max 3 · 60초) ⑤ 사이트 `g9-crm`(또는 `<프로젝트>-crm`) · 승인 도메인 ⑥ 화면 배포(REST, 바뀐 파일만, 시험용 가짜 로그인 거부) ⑦ 확인(화면 · init.json · `/api/v1/me` 401 · 돌아오는 주소 등록 여부) | `cloud/bootstrap.sh` · `cloud/web_firebase.sh` · `cloud/web/deploy_hosting.mjs` · `cloud/web/relay_caddy.py` |
| 운영자 | 콘솔에서 한 번: OAuth 클라이언트 「Web client (auto created by Google Service)」에 `https://g9-crm.web.app/__/auth/handler`(API 없음 — ⑦ 이 등록 여부 · 링크를 알려 줌). 그 밖은 bootstrap 한 줄 · 휴대폰 홈 화면 · `sudo g9crm web user add` | `cloud/README.md` 23장 |

검토 문서와 다른 점: 웹 API 포트 8794(문서 예시 8792 는 `wa-connect`, 8793 은 Telegram 웹훅이 씀) · 중계의 출발 태그 `g9-crm-web-run`(문서의 `g9-crm-web` 은 웹훅 도메인 방식의 VM 대상 태그) · 설치 승인자는 표에 넣지 않고 `APPROVERS` 로(승인자를 한 곳에서 정함).

남은 것: 실제 Google 로그인 · Hosting → Cloud Run → VM 길은 운영자의 첫 배포에서 확인(시험은 가짜 키 · 가짜 로그인 · 가짜 Hosting API · 가짜 gcloud). Firebase App Check · 맞춤 도메인은 필요할 때.

### D34. 2026-10-25 사용자 수정 요청 6건 · 결정 — 날짜 없는 탐색 = 진행 중 · 진행 예정 전체, 탐색번호 INQ-YYMMDD-NNN · 탐색 대상, 거래 진행 3묶음 · 활성 단계, 거래 현황 4종, 검색 결과의 사진 참조 (키트 0.12.8)

요청(원문 그대로): "<수정 요청> 1. 인쿼리 탐색>임의|고객 요청 * AAA 날짜 미입력시>경매 진행 중 또는 경매 진행 예정(출품 확정 분) 전체 대상 조회 / 2. 출력 정보 추가: 새 거래 입력시>탐색번호 새 거래 - 1 인쿼리 '탐색 대상 차량 차종.세대|차종.세대 하위군' * 탐색번호 형식번호 변경: INQ-신청일자-순번 (eg.INQ-261025-001) * 인쿼리>임베딩>인코딩>탐색 대상 차량 차종.세대|차종.세대 하위군>정보 출력 / 3. 거래 진행: 인쿼리|계약|물류| 3가지 카테고리 구분 · 하위 카테고리 단위 활성 중인 단계 한정 출력(개수) / 4. 거래 현황 클래스 |진행 | 보류 | 완료 | 취소 | / 5. 검토: 발송승인>승인 토큰 인증>자동 승인 발송 (별도 수동 승인 방식 이용하지 않음) / 6. 확인 요청: AAA 반환 값>출품 차량 사진 참조 정보 확인 불가". ①~④ · ⑥ 은 키트 0.12.8 로 만들고(고를 것은 권장 기본값 — Q168~Q174, 바꾸려면 말씀만), ⑤ 는 검토만(§3 R18 · Q175~Q181).

| 요청 | 결정 · 구현 | 코드 |
| --- | --- | --- |
| ① 날짜 없는 탐색 | 임의 검색에서 AAA 날짜를 비우면, 그리고 대화 [탐색](INQUIRY_SEARCH) · 실제 문의의 시험 실행은 늘 **경매 진행 중 · 진행 예정(출품 확정) 전체**: X2 출품 창 `filters.listing` = states `upcoming` · `in_auction` · `passed`(유찰은 경매 종료까지) · `horizon_days` 30(계약 최대 = 출품 확정 전체, 설정 `listing_horizon_days` 기본 7 → 30) · 차 1대씩. 진행 중 출품은 결과에 '진행 중'으로 보이되 제시하지 않음(Q67 그대로 — "경매 진행 중 — 조회만 · 제시 안 함(Q67) · 유찰되면 희망가로 다시 후보"), 유찰은 Q68 그대로. MQ 가 답하지 못할 때의 norm/ 시험 대역은 오늘(KST) ~ 오늘 + 30일의 대시보드 날짜를 **모두** 읽어 한 세계로 합치고 검색 시각으로 판정(전에는 가장 늦은 날짜 하루 — R8 C6 끝남). 여러 날짜 파일의 같은 출품 키는 한 번(가까운 예정 > 오늘 > 유찰 — 대시보드에 VIS 가 없어 출품 키가 바뀐 재출품은 norm/ 에서 묶지 못함, MQ 는 AAA 의 dedupe_vis). 오늘 이후 날짜가 없으면 거절(있는 날짜 안내). 날짜를 고르면 그날 그대로(창 없음). 결과 'AAA 범위' 줄(예: 진행 중 · 예정 전체 (10-25 ~ 10-31)) · 탭 위 대역 줄도 범위 · 날짜 칸 "AAA 날짜(비우면 경매 진행 중 · 진행 예정(출품 확정) 전체 · 고르면 그날 그대로)" · X2 줄 "출품 창: 진행 중 · 예정(출품 확정 전체) · 유찰(경매 종료까지) · 차 1대씩". 이력의 AAA 날짜는 비움(마이그레이션 없음). **AAA 쪽:** 수집기 v7.12.18 worker 는 `filters.listing` 을 무시하고(원장 전체 상위 30 → CRM 시계가 지난 회차를 뺌) `estimate_manwon` 을 비워 보냄(예정 출품은 '적용 가격 없음') — 작업 지시 `docs/AAA_LISTING_TASK.md`(3판) | `v6/targeting.ts` `listingFilter` · `cloud/aaa-norm.ts` `openLive` · `trial/aaa-parse.ts` `mergeAaaDays` · `cloud/inquiries.ts` |
| ② 탐색번호 · 탐색 대상 | 고객 문의마다 **INQ-YYMMDD-NNN**(YYMMDD = 문의 `created_at` 의 KST 날짜 = 신청일자, NNN = 그날 순번 001부터, 999 넘으면 4자리). 마이그레이션 `022_inquiry_no`: 기존 문의는 KST 날짜별 `created_at` · `inquiry_id` 순으로 번호, 새 문의는 INSERT 트리거가 그날 최대 + 1(날짜별 advisory 잠금 — 동시 저장도 겹치지 않음, UNIQUE 로 한 번 더), 같은 문의를 다시 저장해도 번호 유지. 내부 키 `inquiry_id`(Q-…)는 그대로(X2 · seed · AAA 추적 · outbox · 그래프), 탐색번호는 화면 전용 — 고객 글에 넣지 않음(FR-6.12). 임의 검색은 번호 없음. **탐색 대상** '차종·세대 \| 하위군' = 파싱한 문의에서 VM 이 만듦(세대 표의 '제조사 차종 › 세대 이름 (코드)', 세대가 없으면 '› 전 세대', 표에 없는 세대 말은 '(세대 미확인)', 연료 · 변속, 하위군은 문의가 말한 것만 — 해치백 · 4WD/2WD · N인승 · 배기량 · 화물 형태). AAA 반환(저장 검색 추천 1위의 그룹)은 따로(`target_aaa` · 'AAA 반환 그룹 (추천 1위)'). **새 거래:** [새 거래] 창의 '문의 (탐색번호)' 선택(기본: 근거 메시지의 문의 → 진행 중 거래가 없는 가장 새 문의 → 문의 없이) · 미리 보기 줄 · 거래 이름을 탐색 대상으로 채움, `DEAL_CREATE` 에 `inquiry_id`(선택 — VM 이 그 고객의 문의인지 확인), `crm_deals.inquiry_id` · `target`(만들 때의 값). 기록 줄 "INQ-261025-001 새 거래 — 1 인쿼리 '기아 쏘렌토 › 4세대 쏘렌토 (MQ4) \| 7인승' · D-0012"(문의 없이 만든 거래는 그대로). 탐색번호는 문의 띠 · 문의·검색 줄 · 메시지 로그 · AAA 추적 문의 이름 · 거래 상세에도. ERP 피드는 그대로(`erp-feed/0.2`) | `storage/migrations.ts` `022_inquiry_no` · `v6/inquiry-target.ts` · `storage/deals.ts` · `cloud/bridge.ts` · `cloud/inquiries.ts` · Code.gs · `cloud/screen-request.ts` |
| ③ 거래 진행 3묶음 · 활성 단계 | 거래 진행 탭 위 3칸(인쿼리 1–3 · 계약 4–9 · 물류 10–13) — 칸마다 묶음 단추('n건')와 그 아래 **고른 상태의 거래가 있는 단계만** 칩('N 이름' + 개수, 0건 단계는 보이지 않음). 묶음 숫자 = 그 칸 칩의 합(같은 상태 기준 — 0.12.7 까지는 묶음만 진행+보류로 세어 칩과 어긋났음). 단계가 없는 묶음은 '0건' + '진행 중인 단계 없음'(상태에 따라 '보류 중인 단계 없음' · '완료된 거래 없음' · '취소된 거래 없음' · '거래 없음'). 칩을 누르면 그 단계 + 그 묶음, 고른 단계의 거래가 모두 옮겨 가면 단계 고름이 풀림. 단계별(보드) 보기: 3열, 열마다 거래가 있는 단계만 소제목 'N 이름 · n' 아래 카드. 0.7.0 의 4묶음 CSS 정리(390px 가로 밀림 없음) | `cloud/apps_script/Index.html` `renderDeals` |
| ④ 거래 현황 진행 · 보류 · 완료 · 취소 | 저장 값은 그대로 `open` · `hold` · `done` · `cancelled`(DB · 화면 요청 · ERP 피드 변경 없음), 화면 이름 하나로 진행 · 보류 · 완료 · 취소(`DEAL_STATUS_NAMES` — '진행 중' → '진행'). 상태 단추 진행 \| 보류 \| 완료 \| 취소 \| 전체(단추마다 개수, 처음 보기 **진행**) — 완료 · 취소는 화면 파일이 최근 90일분만 담아 '완료 · 취소: 최근 90일에 바뀐 거래 — 전체 기간 완료 n · 취소 n건'(전체 기간 수 = `summary.json counts.deals_by_status`). 카드 · 대화 거래 띠 · 고객 정보 거래 카드 · 거래 상세에 상태 칩(거래 전용 색 — 메시지 '미처리'의 빨강과 다름). 요약 탭 '거래 현황 — 진행 n · 보류 n · 완료 n · 취소 n'. 고객 로그 숫자 '진행 거래'(진행만). 보류: 담당자가 직접 옮길 수 있음, 자동 · 제안 이동 없음 — 0.12.8 부터 ERP 단계 제안도 없음. VM 문구 '…상태를 진행으로 바꾼 뒤 옮기세요' | `storage/deals.ts` · `cloud/customers.ts` · `cloud/bridge.ts` · Index.html |
| ⑤ 발송 승인 검토 | 검토만 — §3 R18, `docs/SEND_APPROVAL_REVIEW.md` 1.0. 만든 것 없음(Q175~Q181) — v1.45: 소유자가 결정, 키트 0.12.11 에서 A안을 만듦(§3 D37) | — |
| ⑥ 사진 참조 확인 | 확인 결과: AAA 탐색 반환 값(X3 · X5 `/x5/lots` · norm/ 대시보드)에는 계약상 사진 칸이 없음(D14 4.2 — '이 밖의 정보는 반환하지 않음', 보내도 CRM 이 버림). norm/ 대역은 VIS 가 없어 0.12.6 의 [사진 보기]도 나오지 않았음. **CRM 쪽 보완(계약 그대로):** 사람이 실행한 검색(임의 검색 · [탐색])의 보이는 결과마다 VM 이 수집기 X5 `GET /x5/thumbs` 를 출품 키로 물어 장수 · 보관 · 추출 · 상태(확인됨 · 보관 전 · 보관 기간 지남 · 없음 · 수집기에 없는 출품 · 수집기 판 낮음 · X5 꺼짐 · 확인 실패)와 확인 시각만 검색과 함께 보관(출품 키 · 사진 번호 · 주소 없음 — 버킷 파일에도 없음). 동시 3 · 초당 20 · 검색당 15초 · 연결 실패 3번 연속이면 나머지는 묻지 않음, 수집기 전체에 대한 답(X5 가 이 VM 을 거절 401 · 403 → 나머지 '확인 실패', v7.12.18 전 수집기 → 나머지 '수집기 판 낮음')도 한 번이면 나머지는 묻지 않음. 매시 시험 실행은 묻지 않음, 저장된 [탐색]은 DB 의 검색에 같이 두어 다시 묻지 않음. VIN 없는 출품(KOLON)과 norm/ 결과도 줄은 보임. 결과 줄 "사진 12장 · 보관 12 · 추출 0 (10-25 14:03 확인)" 등, [사진 보기]는 차마다 못 받은 사진의 이유(만료 · 준비 중 · 없음 · 실패 · 한도 · 수집기가 목록을 주지 않음) | `cloud/hit-photos.ts` · `x5/thumbs.ts` · `cloud/inquiries.ts` · `cloud/bridge.ts` · Index.html |

남은 것: VIS 없는 차(KOLON · VIN 없는 출품 · norm/ 결과)의 [사진 보기](VIS 아닌 차 핸들 — 팩 이름 · Code.gs · 마이그레이션), 사진 정보를 AAA 계약에 넣을지(Q174), AAA 쪽 출품 창 · 예측 낙찰가(`docs/AAA_LISTING_TASK.md`), 관리 화면의 `listing_horizon_days` 칸.

### R18. 2026-10-25 사용자 요청 — 발송 승인 토큰 인증 · 자동 승인 발송 검토

요청(원문 그대로): "검토: 발송승인>승인 토큰 인증>자동 승인 발송 (별도 수동 승인 방식 이용하지 않음)". 자세한 내용: `docs/SEND_APPROVAL_REVIEW.md` 1.0(CRM 키트 0.12.7 의 코드 · Catalogue-STUDIO `crmApproveDraft` · AUTO AUCTION ANALYSIS `CLAUDE.md` §4 · `crm-agent/docs/PRD.md` S2 를 읽음 — 실제 고객 · 메시지 · 계정 목록 · 버킷 내용은 보지 않음).

| 질문 | 검토 결과 |
| --- | --- |
| 읽은 뜻 | 토큰으로 인증된 승인자가 보낸 글은 그 동작이 승인 — 따로 [승인]하지 않음(주된 읽기). 사람 없는 규칙 자동 승인 · STUDIO 승인키 없애기도 함께 물음(Q175) |
| 지금 | 화면에서 쓴 글(직접 쓴 글 · 바이어 글 · 정형 문구 · 차량 제시)은 모두 승인 대기(`draft-…` · `offer-…`)로 들어가 발송 승인 카드의 [승인]을 기다림 — 승인자(1명, Q103) 자신의 글도 두 번 누름. 승인은 한 관문(`DispatchApprovals.approve` — Telegram 스위치 · 수신 거부 · 계좌 체크 · 초안 관문)을 지나고, Telegram 은 승인 뒤 tg-user 가 자동으로 보냄(5초마다 · 3초 간격 · 하루 100건 · 72시간), WhatsApp 은 발송기가 없어 outbox 까지(Q115). 수동 승인 단계 M1~M8: ① [승인 요청] → [승인] ② VM 관리 화면 `/approvals`(IAP · 이름을 손으로) ③ STUDIO 승인키(관리 화면 '웹 시안') ④ 웹 게시 `crm` 방식 ⑤ `tg send on` ⑥ 계좌 · 번호판 확인 체크 ⑦ 72시간 뒤 다시 승인 ⑧ `templates approve`(판 승인) |
| 승인 토큰 | 전용 주소의 Firebase ID 토큰(요청마다 VM 이 서명 · 만료 · `email_verified` · 역할 확인)이 이미 승인자의 신원을 증명 — 새 비밀 · 새 표가 필요 없음. 부족한 '지금 사람이 있다'는 `auth_time`(Q177)과 취소 창(Q178)으로 |
| 권장 | **A안 — 토큰 인증 [보내기]**: 전용 주소 · 승인자 역할 · Telegram 만. [보내기] = 초안 + 같은 회차의 `approve`(관문 그대로) · `decided_by web:<이메일>` · 화면 글의 지문(`shown_sha256`)이 VM 의 글과 같을 때만 승인(다르면 카드에 남김) · G9 계좌는 같은 동작의 체크 · 30초 취소 창 + [보내기 취소](마이그레이션 없음). 범위는 직접 쓴 글 · 바이어 글 · 정형 문구(T04 · T11 포함), 차량 제시는 두 단계(VM 이 글을 만들어 화면이 미리 못 봄). 약 2일 |
| 그대로 | Apps Script 화면 두 단계(요청의 계정이 인증이 아님) · 직원 초안은 승인자를 기다림(Q160) · 웹 게시 `crm` · `web-key`(Q113) · METHOD 3 계획 · WhatsApp 밖(Q115) · 관리 화면 `/approvals` · `tg send on` · `off`(끄는 스위치) |
| 대안 | B 발송마다 1회용 링크 — 단계를 옮길 뿐 · 링크를 가진 사람이 승인(권장 안 함). C 규칙 자동 승인 — AAA S2 의 '규칙별 자동' 모양이지만 사람이 글을 보지 않아 D11 · FR-6.11 · D25 ⑤ 를 바꿈, 지금은 직원 글을 승인 없이 내보내는 것뿐(CRM 이 스스로 쓰는 서비스 안내가 생길 때 — Q165 — 다시). D STUDIO 승인키: D-a CRM 이 승인자를 증명하고 STUDIO 가 키 없이 받음(Catalogue-STUDIO 변경 · D27 ⑤ 바꿈 — 후속) · D-b 키를 전용 주소에서. E 웹 게시 web-key — 이미 있음, WhatsApp 발송기 전에는 outbox 까지 |
| 규칙 | A 는 사람(승인자)이 발송마다 글을 보고 승인하는 것을 그대로 두고 두 번째 누름만 없앰 — 뜻은 그대로, FR-6.11 · README · Code.gs 머리 · 화면 안내의 문구만 고침. 사람 없이 보내는 C 는 소유자의 명시적인 결정(새 D 절)이 먼저 |

확인 사항 Q175~Q181(§12). 결정 전에는 만들지 않음. **v1.45:** 2026-10-26 소유자가 결정(Q175 나 · Q176 가 · Q177 가([보내기]) · Q178 가 · Q179 가 · Q180 가 · Q181 "VM 보관 + 로그인 토큰"), 키트 0.12.11 에서 A안을 만듦(§3 D37).


### D35. 2026-10-26 소유자 답 · 추가 요청 · 결정 — 진행 중 출품 제시 · 날 제한 없는 탐색, 탐색번호 INQ_ · 거래번호 삭제 · 새 거래는 문의에서만, 보류 · 취소는 손으로만, 고객별 ERP 거래 단계 연동 (키트 0.12.9)

소유자 답 · 요청(원문 그대로): "Q168: 경매 진행 중인 차=조회 가능&&고객 제시 가능 / Q169: 진행 예정 범위=요청 시점 현재 확인 가능한 모든 출품 차량(대상:경매 예정 또는 경매 진행 | 제외:경매 종료) / Q173: 보류&&취소>손으로만 옮깁니다. / Q171:거래번호는 삭제합니다. 견적과 계약 내역은 ERP 연동 진행&&견적과 계약 대상:매입 완료 차량 한정 / * 형식번호 체계 / 탐색번호(INQ_신청일자-순번)>견적 생성시:견적번호(PI_신청일자-순번)>계약 생성시:계약번호(G9_신청일자-순번) / <추가 요청> 1. 고객별 ERP 거래 단계 CRM>연동 요청 2. 메신저 KAKAO TALK 웹훅 연동>검토 요청 3. ERP 바이어 리스트 코드 없는 신규 인쿼리 요청 바이어 등록>검토 요청". 이어서 확인 질문 4건에 대한 답(원문 그대로): 유찰 차 — "회차 마감=경매 종료 전 유찰 차량>제시 가능" · 문의 없는 거래 — "새 거래는 문의에서만 (권장)" · ERP 연동 — "진행 거래는 자동 이동 (권장)" · 번호 모양 — "INQ_261025-001 (권장)".

| 답 · 요청 | 결정 · 구현 | 코드 |
| --- | --- | --- |
| Q168 진행 중 출품 | **조회 + 제시**(Q67 을 바꿈) — 결과 없는 출품은 회차가 마감되기 전까지 경매 전과 같은 **예측 낙찰가 × 가산**으로 제시(AAA `in_auction` 이든 회차 개시 뒤이든), 회차가 마감되면 결과 미확인(`RESULT_UNKNOWN`). 0.12.8 까지 저장된 검색의 이유 글은 "경매 진행 중 — 0.12.8 까지 제시 안 함(Q67) · 0.12.9 부터 제시(Q168)". 관리 화면 가격 규칙에 '경매 진행 중 → 예측 낙찰가'. **위험 보완:** 발송 승인 카드의 차마다 '경매 상태' — 오늘 경매(결과 없음) "경매 진행 중 (오늘 18:00 마감) — 승인 전에 낙찰 여부를 확인하세요", 경매일이 지났는데 결과 없음 "경매 종료 · 결과 미확인 — 승인 전에 결과를 확인하세요"(저장된 차의 경매일과 설정 마감 시각으로 — 승인 때 X5 재확인은 Q66 · Q182). MQ 로는 AAA 가 예측 시세를 채우기 전까지(A2) 그대로 '적용 가격 없음' | `lot-price.ts` · `listing.ts` · `cloud/bridge.ts`(`auctionNote`) · `admin/page.ts` · Index.html |
| Q169 날짜 없는 탐색의 범위 | **요청 시점에 확인할 수 있는 모든 출품**: X2 `filters.listing` = states `upcoming` · `in_auction` · `passed` · **`horizon_days: null`(날 제한 없음 — AAA 계약 1.3)** · `passed_until: round_close` · 차 1대씩. 유찰은 **회차 마감(= 경매 종료) 전까지 희망가로 제시**(Q68 그대로 — 소유자 답). 설정 `listing_horizon_days`(0.12.8 의 30일) 없앰 — 저장된 값은 읽을 때 버리고 다음 설정 저장 때 지워짐(마이그레이션 없음, 023 은 그대로 둠). `norm/` 대신 경로는 오늘(KST) 이후 대시보드 날짜를 **모두**. 화면: 'AAA 날짜(비우면 경매 예정 · 진행 중 전체 + 회차 마감 전 유찰 · 고르면 그날 그대로)', 출품 창 줄 '출품 창: 진행 중 · 예정(출품 확정 전체) · 회차 마감 전 유찰 · 차 1대씩', 범위 '진행 중 · 예정 전체 (10-26 ~)'. AAA 는 지금 오늘 + 7일까지만 보관 → `docs/AAA_LISTING_TASK.md` 4판 5번(7일 넘는 목록) | `contracts/messages.ts` · `config.ts` · `v6/targeting.ts` · `cloud/aaa-norm.ts` · `cloud/inquiries.ts` |
| 번호 체계 | **탐색번호 INQ_YYMMDD-NNN**(밑줄 — ERP 계약번호 `G9_260904-01` 과 같은 모양, 소유자 답 "INQ_261025-001"): 마이그레이션 `024_inquiry_no_underscore` — 저장된 번호를 그 자리에서 `INQ_` 로, 모양 검사 `^INQ_[0-9]{6}-[0-9]{3,}$`, 번호 트리거(그날 번호를 `left(inquiry_no, 11)` 로 — `_` 는 LIKE 와일드카드), 거래 만들기 기록의 사본까지(ERP 피드 줄 없음). **견적번호 PI_ · 계약번호 G9_ 는 ERP 가 매긴 번호를 그대로**(CRM 이 만들지 않음 — R15 '한 칸 한 주인'): 날짜는 ERP 규칙대로 P/I 발행일 · 계약일(R-13.5), 순번은 ERP 의 2자리. ERP v132 는 P/I 에 번호가 없어 화면은 'P/I (번호 전)' — P/I 번호 `PI_YYMMDD-NN` 은 ERP v133 요청(Q183, `docs/ERP_INTERFACE.md` §11). 발송 관문은 PI_ · INQ_ 번호(6 · 8자리 날짜)를 계좌번호로 보지 않음 | `storage/migrations.ts` · `repository.ts` · `messages/gates.ts` · Index.html |
| Q171 거래번호 삭제 · 견적 · 계약은 ERP | **거래번호(D-0012)는 화면에서 사라짐** — 내부 키 `deal_id` 는 그대로(DB · 화면 요청 · `erp-feed/0.2`). 거래 이름 = 번호 사슬의 가장 앞선 번호: ERP 계약번호(G9_) → ERP 견적번호(PI_) → 탐색번호(INQ_) → 없으면 거래 제목. 기록 줄 "INQ_261025-001 새 거래 — 1 인쿼리 '<탐색 대상>'"(뒤의 '· D-0012' 없음), 창 제목 '<번호> · 거래 상세' · '거래 수정' · 'ERP 계약 연결', 대화 검색도 번호 사슬로. **새 거래는 문의에서만**(소유자 답): DEAL_CREATE 에 문의가 없으면 거절 "문의(탐색번호)를 골라야 거래를 만들 수 있습니다"(Code.gs · 전용 주소 · VM 셋 같음), [새 거래] 창에 '문의 없이' 없음, 문의 없는 고객은 [새 거래] 꺼짐 "이 고객의 문의가 없습니다 (최근 14일) — 새 거래는 문의(탐색번호)에서만 만듭니다", G9 assist 는 메시지의 문의로("이 메시지의 문의가 없습니다 — …"). 이미 문의 없이 만든 거래는 제목만. **견적 번호 · 금액은 ERP 에서만** — DEAL_EDIT 거절 "견적 번호 · 금액은 ERP 에서 옵니다", 수정 창의 칸 없앰(저장 칸은 그대로). 견적 · 계약은 ERP 원장 차량(= 매입 완료)에만 생기므로 '매입 완료 차량 한정'은 ERP 가 지킴. `erp link` · `erp unlink` 은 탐색번호로도(그 문의의 거래가 하나일 때) | `storage/deals.ts` · `cloud/bridge.ts` · `cloud/screen-request.ts` · Code.gs · Index.html · `erp/feed.ts` · `erp/cli.ts` |
| Q173 보류 · 취소 | **손으로만** — 자동 이동(검색 → 2 · 제시 → 3 · ERP 연동) · 제안(ERP 단계 제안 · 메시지 단계 제안) 없음, 담당자는 손으로 옮길 수 있음(0.12.8 까지 취소 거래는 못 옮겼음), 상태는 그대로. 거래 상세에 [단계 고르기] · [다음 단계], 단계 창 "보류 거래 — 손으로만 옮깁니다. 단계만 바뀌고 상태(보류)는 그대로입니다."(취소도 같음), ERP 사실 묶음 'ERP 사실 — 보류 · 취소 거래는 손으로만 옮김', '(자동으로 넘어감)'은 진행 거래만. 완료 거래는 그대로 못 옮김("완료된 거래입니다 — 상태를 진행으로 바꾼 뒤 옮기세요") | `storage/deals.ts` · Index.html |
| 요청 1 고객별 ERP 거래 단계 | **고객별 'ERP 거래'** — 바이어에 연결된 고객의 카드(대화 · 고객 로그)에 그 바이어의 ERP 문서 목록(최근 20건): 번호(계약번호 G9_ · 견적번호 PI_ · 번호가 없으면 'P/I (번호 전)' · '계약 (번호 전)'), 날짜, 대수 · 차종, 상태(견적 · 진행 · 완납 · 종결), **ERP 단계 칩 '단계 n 이름'**(그 문서의 가장 높은 사실 — 물류 10–13 은 완납 뒤), 그 문서를 잡은 거래. 거래 카드 · 거래 상세의 ERP 배지에도 번호와 단계. **입금 전 P/I(견적)도 거울에**(Q137 가): 미판매 차량의 발행된 P/I(ERP 규칙 그대로 — 잠긴 P/I 문서의 대표 차량 + 딸린 차량) → 상태 견적 · P/I 발행일 · 견적번호(ERP 가 매기면, v133). 마이그레이션 `025_erp_pi_docs`(상태 견적 · `pi_date` · `final_date` · `pi_no` · `doc_vid` — 번호 없는 P/I 를 묶는 대표 차량). 단계 사실 5 는 P/I 발행일, 8 은 정식 계약일로(0.12.8 은 계약일 · 날짜 없음). **진행 거래 자동 연동**(소유자 답 "진행 거래는 자동 이동" — Q165): 동기화마다(작업자 `crm:erp`, 화면 'ERP 연동 (자동)') ① 견적번호로 잡은 문서에 계약번호가 생기면 계약번호로 따라감 ② 연결 안 된 진행 거래는 같은 바이어의 연결 안 된 번호 있는 문서 중 그 문의에서 제시(승인)한 차와 VIN 끝 6자리가 맞는 것이 **하나일 때만** 자동 연결(Q185 — 종결 · 파기된 문서와 그 문의보다 앞선 날의 문서는 빼고, 같은 문서를 찾는 다른 거래(ERP 미연결 진행 · 보류)가 있으면 잇지 않음) ③ ERP 사실대로 **앞으로만** 이동 — 메모 'ERP — 입금 10,000,000원' · 'ERP — 완납' · 'ERP — 출고' 등, 원화 거래는 7 · 9 에서 받은 금액도 기록, 담당자가 ERP 가 옮긴 단계에서 되돌린 거래는 ERP 가 그보다 높은 단계를 보일 때까지 다시 옮기지 않음(다른 문서로 다시 이으면 새로 셈). 보류 · 취소 · 완료 거래는 건드리지 않음(Q173). 끄기: `sudo g9crm erp auto off`(`CRM_ERP_AUTO_STAGE=off` — 0.12.8 처럼 제안 · [단계 반영]만). DEAL_ERP_LINK 는 견적번호(PI_)도 받고(계약번호가 생긴 문서는 계약번호로), 후보에 견적번호 있는 P/I. 바이어 계약 내역에 견적 줄 · 합계 '견적 N', 정형 문구는 견적 줄을 쓰지 않음('견적(P/I)만 — 계약이 된 뒤 쓸 수 있음'). **ERP 쪽 요청**(ERP v133 — `docs/ERP_INTERFACE.md` §11): P/I 번호 `PI_YYMMDD-NN`(Q183) · P/I → 정식 전환 뒤에도 `piNo` · `piDate` · `piOrigin` 유지 · 입금으로 생긴 계약에 바로 G9_ 번호(Q184). 신선도는 일 마감 원장 그대로(오늘 만든 P/I · 입금은 다음 마감 뒤, Q136) | `erp/ledger.ts` · `erp/docs.ts` · `erp/deal-stages.ts` · `erp/buyers.ts` · `cloud/customers.ts` · `cloud/buyers.ts` · `cloud/bridge.ts` · `storage/migrations.ts` · `messages/templates.ts` · `messages/gates.ts` · `cloud/g9crm` · Index.html |
| 요청 2 카카오톡 웹훅 | 검토만 — §3 R19, `docs/KAKAO_REVIEW.md` 1.0(Q186~Q188). 검토 중 찾은 결함은 고침: 개인정보 가리기가 카카오 ID · 카카오 링크를 가리지 않았음 → kakao · kakaotalk · 카톡 · 카카오톡 라벨, `open.kakao.com` · `pf.kakao.com` · `qr.kakao.com` 링크, 라벨 뒤 'id · 아이디'를 가림 | `privacy.ts` |
| 요청 3 ERP 바이어 등록 | 검토만 — §3 R20, `docs/ERP_BUYER_REGISTRATION_REVIEW.md` 1.0(Q189~Q192) | — |

남은 것: AAA 쪽 7일 넘는 목록 · 출품 창 · 예측 시세(`docs/AAA_LISTING_TASK.md` 4판), ERP v133 의 P/I 번호 · 입금 계약 즉시 번호 · 바뀌지 않는 문서 키(`docs/ERP_INTERFACE.md` §11 — Q183 · Q184), 승인 때 X5 재확인(Q66 · Q182).

### R19. 2026-10-26 사용자 요청 — 메신저 KAKAO TALK 웹훅 연동 검토

요청(원문 그대로): "2. 메신저 KAKAO TALK 웹훅 연동>검토 요청". 자세한 내용: `docs/KAKAO_REVIEW.md` 1.0(카카오 비즈니스 가이드 · developers.kakao.com · 채널톡 문서를 읽음 — `business.kakao.com` 요금 · 약관 원문은 이 환경에서 못 읽음).

| 질문 | 검토 결과 |
| --- | --- |
| 지금 틀에 맞는 길 | **상담톡(공식 딜러사 API)** — 직원은 딜러사 화면에서 답하고 CRM 은 웹훅으로 양쪽 글을 받아 적음(Telegram Business 와 같은 모양). 채널톡: 웹훅 `personType` user · manager · bot, 고객 1명 · 1일 80원. 사용자가 먼저 써야 하고 세션이 끝나면 못 씀 |
| 다른 길 | 오픈빌더 챗봇 + 스킬(5초 안 자동 답 · 이벤트 API 건당 15원 · 채널 친구만 — 접수용) · 알림톡 · 브랜드 메시지(보내기만) · 카카오 로그인 · 메시지 API(서비스 발송 불가) · PC 매크로(정책 위반 · 계정 영구 제한 위험 — 쓰지 않음) |
| 해외 고객 | 카카오는 국내 MAU 만 공개, G9 수출 시장 자료 없음 — 판단 기준은 '누가 카카오로 연락하는가'(Q186) |
| 권장 | 지금은 만들지 않음. 필요하면 상담톡(웹훅 공개 딜러사) **받기 전용** 키트부터, 발송은 꺼 둔 채 |
| 결함 | 가리기가 카카오 ID · 링크를 놓쳤음 — 키트 0.12.9 에서 고침(D35) |

확인 사항 Q186~Q188(§12). 결정 전에는 만들지 않음.

### R20. 2026-10-26 사용자 요청 — ERP 바이어 코드 없는 신규 인쿼리 고객의 바이어 등록 검토

요청(원문 그대로): "3. ERP 바이어 리스트 코드 없는 신규 인쿼리 요청 바이어 등록>검토 요청". 자세한 내용: `docs/ERP_BUYER_REGISTRATION_REVIEW.md` 1.0(ERP v132 규정집 · 앱 HTML · 전환 설계와 CRM 0.12.8 코드를 읽음).

| 질문 | 검토 결과 |
| --- | --- |
| 지금 | CRM → ERP 길 없음(ERP 는 운영자 PC 의 HTML, CRM 은 일 마감 파일을 읽기만). `BUYER_LINK` 는 거울에 없는 코드를 거절 |
| 언제 필요한가 | 견적(PI_) 때 — ERP 는 바이어 코드 없이 P/I · 계약서를 저장하지 않음(R-13.1), 문의(INQ_) 단계는 이름(대부분 사지 않음) |
| 코드 | `{ISO}.{영문 이름}`(R-21.1) — 순번이 아니라 국적 + 이름, ERP 중복 검사는 코드가 같은지만 |
| 권장 | **A안** — CRM 등록 준비 카드(국적 · 영문명 R-21.1 검사 · 코드 미리 보기 · 중복 확인 · UI-M-24 순서 [복사]) + 대기 목록(다음 마감 파일에 보이면 자동 연결) · ERP v133 때 B안([CRM 제안] 붙여넣기 창) · 클라우드 ERP 때 D안(HTTPS 제안함) |
| 개인정보 | 영문명 만들기는 Claude 에 맡기지 않음(고객 식별 정보), 연결 전 고객의 전체 전화는 Q91 예외라 따로 결정(Q191) |

확인 사항 Q189~Q192(§12). 결정 전에는 만들지 않음.

### D36. 2026-10-26 소유자 요청 4건 · 결정 — Telegram 고객 대화 확인, 날짜 없는 탐색의 결과, 새 문의 자동 탐색 → 추천 → 선택 → 마킹 → 추적, 검색 결과의 사진 참조 (키트 0.12.10)

소유자 요청(원문 그대로): "1. 확인요청: TG>고객 발송 메세지>고객 대화 확인 불가 / 2. 문의.검색>특정 날짜 미입력시 탐색 결과 값 반환 불가 / 3. 기능추가: 고객 인쿼리 입력시>AAA 함수 호출:고객+조건식 입력>조건 부합 차량 데이터 탐색>조건 부합 차량 데이터 탐색 완료시:결과 값>차량 제시 추천>제시 차량 중 선택>마킹>마킹 추적 / 4. 차량 사진 참조 값 확인 불가=문의.검색 또는 조건 부합 차량 데이터 탐색 완료시:결과 값>차량 제시 추천".

| 요청 | 원인 · 결정 · 구현 | 코드 |
| --- | --- | --- |
| ① Telegram 고객 대화 확인 불가 | **원인(시험 장치로 재현):** 승인한 메시지를 회사 계정(MTProto)이 보내도, 대화에 남는 줄은 Business 봇이 그 메시지를 되돌려 줄 때(echo)만 생겼음 — 봇이 그 대화를 못 보면(챗봇 연결 범위 · 다른 계정 · 봇 꺼짐) 고객 대화에 보낸 글이 없음. 또 Telegram 고객에게는 [차량 제시]가 채널 결정에서 막혔고, '최근 결정'에는 누구에게 갔는지 · 나갔는지가 없었음. **고침:** ⓐ 보낸 그때 그 고객 대화에 줄을 씀(발송 잠금 · 같은 트랜잭션 — 봇 echo 가 먼저 왔으면 그 줄을 CRM 글로 표시, 늦게 오면 같은 외부 ID 라 겹치지 않음, 삭제가 먼저 왔으면 삭제 표시) ⓑ 신호: 보낸 지 10분 넘은 최근 24시간 발송 중 봇이 받지 못한 건수 · 발송 계정이 허용 · 연결된 Business 계정이 아닐 때 — `sudo g9crm tg status` · `tg user` · `status` 의 [Telegram 계정(MTProto)] · 화면 요약 'Business 봇 확인'(`buyers.json telegram.checks`, 건수 · 끝 4자리만) ⓒ Telegram 고객 [차량 제시]: 직접 쓴 글과 같게(발송 꺼짐이면 같은 거절문, 켜짐이면 채널 telegram · 그 고객의 ERP 바이어가 다른 채널에서 수신을 거부했으면 만들 때 · 승인 때 · 보낼 때 모두 거절 — 바이어는 한 사람, 검토 반영) ⓓ 최근 결정: 받는 고객 · 발송 상태(보낸 시각 · 실패 까닭) · [대화](`approvals.json recent_decided` — 본문 · 출품 키 없음). 같은 사람의 WhatsApp · 가져온 카드와 Telegram 카드는 바이어 연결 전까지 따로(그대로) | `telegram/user/sender.ts` · `status.ts` · `telegram/inbound.ts` · `cloud/bridge.ts` · `cloud/buyers.ts` · `Index.html` |
| ② 날짜 없는 탐색 결과 없음 | **원인:** 사용자 VM 의 AAA 수집기 v7.12.24 는 X2 `filters.listing`(계약 §8 — 출품 창)을 아직 읽지 않고, 결과에 출품 상태 `listing_state` 를 싣지 않고, `estimate_manwon` 이 null. CRM 은 날짜 없는 탐색의 결과를 출품 창으로 거르고(지난 회차 · 낙찰 차 제외) 경매 전 차의 제시 가격을 예측 시세로 정하므로 이런 답에서는 제시할 차가 남지 않음. **고침:** MQ 답에 결과가 있는데 어느 결과에도 `price.listing_state` 가 없으면 '출품 창 미지원'(`NO_LISTING_WINDOW`) — 그 KST 시(다음 정시)까지 날짜 없는 탐색은 `norm/` 대신 경로로(차단기는 건드리지 않음, 빈 답은 그대로 받음, 날짜를 고른 탐색은 그대로). **[탐색](INQUIRY_SEARCH)도 MQ 가 못 하면 `norm/` 결과를 저장**(`backend: aaa-norm` · 까닭 — 0.12.9 까지는 MQ 답만 저장해, MQ 가 쉬는 동안 [탐색]이 거절됨). 시험 대역의 출품 창: 출품 상태는 결과로, 회차는 경매일 · 18:00 KST 마감(AAA 기본), 날 제한 · 차 1대씩 · 순서(예정 가까운 날 > 진행 중 > 유찰 최근), 결과마다 `listing_state`. 화면: 'AAA norm/ 자료', 'AAA 검색: MQ … · 출품 창 미지원 — 날짜 없는 탐색은 시험 대역(norm/)으로 ~hh:mm'. AAA 할 일은 그대로 — `docs/AAA_LISTING_TASK.md` 5판(§0.1) | `cloud/mq-backend.ts` · `cloud/inquiries.ts` · `cloud/bridge.ts searchAndStore` · `trial/world-core.ts windowState` |
| ④ 사진 참조 없음 | **원인:** `norm/` 결과의 차에 VIS 가 없었음(CRM 이 읽는 lot_norm 칸에 VIN 1~11 만) → [사진 보기] · [차량 제시] · AAA 추적이 차를 찾지 못함. **고침:** AAA enc-2.3.0 의 `lot_norm.vis`(VIN 10~17)를 읽어 `norm/` 결과에 VIS — VIN 1~11 과 따로 둠(둘을 합치면 전체 VIN — 화면 · 버킷 파일에 함께 두지 않음, 시험 페이지도 VIS 가 있으면 VIN 1~11 을 숨김). 저장한 검색(사람의 [탐색] · ③ 자동 탐색)의 결과는 사진 참조(X5 `/x5/thumbs` — 장수 · 보관 · 추출 · 상태)와 함께, 미리 보기(저장 전)는 사진 참조 없음(그대로) | `trial/aaa-parse.ts` · `trial/pages.ts` · `cloud/bridge.ts` |
| ③ 새 문의 자동 탐색 → 추천 → 선택 → 마킹 → 추적 | **고객 문의가 들어오면** 다음 동기화(30초 안)에서 그 고객 + 조건식(문의가 만드는 X2)으로 AAA 검색(MQ, 못 하면 `norm/` — ②)을 돌려 **그 문의의 검색으로 저장**(actor `crm:auto`, 검색 번호 `S-<sha256("crm-auto-search:"+문의)>` — 문의마다 하나). 범위(Q193): 최근 3일 · 저장한 검색이 없는 고객 문의, 한 번에 2건(새것부터). 실패하면 10분 뒤 다시 · 모두 3번(그 뒤 화면 '[탐색] 으로 다시'), 수신 거부 고객은 건너뜀, AAA 검색이 없는 VM 은 하지 않음(`crm_auto_searches` — 마이그레이션 `026_auto_search`). **보내는 것 없음.** 대화의 문의 띠: '자동 탐색 hh:mm · 검색 n · 추천 n · 제외 n' · '추천 n대 — 고를 차에 표시하고 [차량 제시] → 발송 승인 → AAA 추적(마킹)' · 대기 · 실패(다시 할 시각) · 건너뜀 줄. **선택 → 제시 → 마킹 → 추적:** 사람이 추천 차를 골라 [차량 제시](PROPOSAL_DRAFT, 승인 대기) → 발송 승인 → **마킹**(D31 그대로 — 승인한 차를 AAA 추적, Q195) → **추적**(차마다 가장 최근 추적 사건을 선택 칸의 상태 칩 아래에, 고객 카드에 전부). **거래:** 문의에서 만든 거래는 그 문의의 검색 · 제시로만 움직임(같은 고객의 다른 문의 것은 그 문의의 몫 — 자동 탐색이 문의마다 돌기 때문, 문의 없는 옛 거래와 문의 없는 제시는 그대로), 그 문의의 검색이 거래보다 먼저 저장됐어도 탐색으로(담당자가 인쿼리로 되돌린 뒤에는 그 뒤 검색만). 거래의 다음 할 일 '탐색 — 문의의 자동 탐색 저장 (아니면 대화의 [탐색], 자동으로 넘어감)'. 스위치 `sudo g9crm search auto [on|off]`(`/etc/g9-crm/auto-search.env` · `CRM_AUTO_SEARCH`, 없으면 켬 — 설치를 다시 해도 그대로) · `sudo g9crm status` 의 [AAA 검색] 아래 한 줄 · 로그 `cloud-sync auto search=<12자> backend=… picks=n excluded=n` | `cloud/bridge.ts autoSearch` · `storage/deals.ts autoAdvance` · `cloud/inquiries.ts`(`auto_search`) · `cloud/g9crm` · `Index.html` |

**결정(권장 기본값으로 구현 — 소유자 확인 전, §12 Q193 ~ Q198):** 자동 탐색은 새 문의 전부(최근 3일, Q193) · 한 번만(그 뒤는 사람의 [다시 탐색], Q194) · 마킹은 발송 승인 때(D31 그대로, Q195) · 추천 차를 미리 고르지 않음(Q196) · 알림은 화면에만(Q197) · `norm/`(시험 대역 T) 결과도 저장해 제시까지(Q198).

남은 것: AAA 수집기 §8(출품 창 · `listing_state` · `estimate_manwon` · 7일 넘는 목록 — `docs/AAA_LISTING_TASK.md` 5판). 그 판이 나오면 CRM 은 다음 정시부터 저절로 MQ 결과를 씀.

### D37. 2026-10-26 소유자 요청 4건 · 답 3건 · 결정 — 발송 [보내기] 한 번 · STUDIO 승인키 VM 보관 + 로그인 토큰, 고객 메시지 수신 점검 · 고객 사진 보기, 사진 카탈로그 참조 링크 검토 (키트 0.12.11)

소유자 요청(원문 그대로, 2026-10-26):

```text
1. 발송 승인 키를 수동 입력해야 메세지 발송이 진행>발송 승인키 토큰 자동 인증 발송>수정 요청
2. 고객 메세지 수신 불가, 고객이 송부한 사진 이미지 또는 문자 이미지 CRM 대화창 확인 불가
3. 사진 썸네일 생성 대체 방안 검토: 쿼리 입력시 열거 제시되는 차량 데이터 연결 차량 사진 카탈로그 참조 링크 생성 검토
4. 사진 카탈로그 참조 링크>전송 승인키 입력시>대화창 업로드 전송 방안 검토
```

소유자 답(2026-10-26 — 세 질문 모두 권장안):

| 질문 | 답 | 뜻 |
| --- | --- | --- |
| 승인키 | "VM 보관 + 로그인 토큰" | 소유자가 STUDIO 승인키를 CRM VM 에 한 번 등록(`sudo g9crm cred set studio-key` — root 만 읽는 파일)하고, 전용 주소(g9-crm.web.app)에서는 승인자의 Google 로그인만으로 [사진 페이지 승인](번호판 · VIN 라벨 확인 체크는 그대로). CRM 키트만(STUDIO 변경 없음) · 고객 사진 페이지만(공개 홍보 시안은 관리 화면 '웹 시안' 그대로). D27 ⑤(키는 관리 화면에서 넣고 어디에도 저장하지 않음)와 Q120 을 바꿈 — Q181 = 이 안(검토의 가 · 나 · 다 밖) |
| 발송 | "[보내기] 한 번" | 검토 R18 의 A안: 승인자 계정만 · 전용 주소에서만 · Telegram 만, Apps Script 화면은 두 단계 그대로, 30초 취소 창, 화면에 보인 글 = 보내는 글, 차량 제시는 두 단계 그대로 — Q175 나(A안 + 위 답의 STUDIO 승인키) · Q176 가 · Q177 가([보내기] — [사진 페이지 승인]은 30분 안 로그인, `auth_time`) · Q178 가 · Q179 가 · Q180 가 · Q181 "VM 보관 + 로그인 토큰" |
| 받은 사진 | "눌러서 보기 · 14일" | 승인자 · 직원 계정만(보기 전용 제외), 말풍선의 [사진 보기]를 눌러야 열림, 화면 사본은 14일 뒤 지움, 원본은 지금처럼 버킷에(원본 보관 기간 Q126 은 그대로 미정) |

| 요청 | 원인 · 결정 · 구현 | 코드 |
| --- | --- | --- |
| ① 발송 승인 키 수동 입력 — [보내기] 한 번 · 취소 창 | **원인:** 화면에서 쓴 글(직접 쓴 글 · 바이어 글 · 정형 문구 · 차량 제시)은 모두 [승인 요청] 뒤 발송 승인 카드의 [승인]을 기다림 — 승인자 자신의 글도 두 번 누름(검토 R18 의 M1). **고침(R18 A안 — Q175 나 · Q176 가 · Q177 가 · Q178 가 · Q179 가 · Q180 가):** 전용 주소(g9-crm.web.app)에서 역할이 승인자인 계정에게만, Telegram 발송이 켜졌을 때 [승인 요청] 옆에 **[보내기]** — 대화 작성 칸 · 바이어 칸 · 정형 문구 창 · 사진 페이지 [링크 보내기] 창. [보내기] = 초안(`MESSAGE_DRAFT` · `BUYER_TG_DRAFT` · `TEMPLATE_DRAFT` + `send_now`) + 같은 회차의 승인(`DispatchApprovals.approve` — 관문 그대로). 승인의 증명은 그 요청의 Firebase ID 토큰(웹 API 가 버킷에 쓰기 전에 역할을 보고, VM 이 다시 봄 — 다시 로그인은 묻지 않음, Q164 그대로). 화면이 보인 글의 지문(`shown_sha256` — UTF-8 SHA-256)이 VM 이 만든 글과 같을 때만 승인하고, 다르면 초안을 발송 승인 카드에 남김('화면에 보인 글과 VM 이 만든 글이 다릅니다 — 발송 승인에서 확인하세요'). 정형 문구는 화면과 VM 이 같은 규칙으로 글을 만듦 — ERP 계약 줄은 고른 순서가 아니라 목록 순서로, ERP 바이어 이름은 VM 이 넣는 모양(`buyers.json text_name` — 한 줄 · 공백 하나 · 80자, 자리표시 이름은 없음 → 고객 자신의 이름을 VM 이 넣음)으로, 지문의 G9 계좌 자리는 `{{g9_bank:<계좌 끝 4자리>}}`(화면은 보인 계좌, VM 은 그 회차에 넣을 계좌 — 그 사이 ERP 불러오기가 계좌를 바꾸면 카드에 남음). 누른 지(요청 시각 — 웹 API 의 시계) 2분이 넘어 VM 이 처리한 [보내기]도 승인하지 않고 카드에 남김('[보내기]를 누른 지 2분이 넘어 VM 이 처리했습니다 — 글을 다시 보고 승인하세요'). G9 계좌가 든 글은 같은 동작에서 '입금 계좌 = G9 계좌 확인' 체크(없으면 초안을 만들기 전에 '계좌 확인 체크가 필요합니다'). 초안은 만들었는데 승인이 막히면(그 사이 수신 거부 · 바이어 연결 바뀜 · Telegram 꺼짐 · 다른 승인자의 반려) 요청은 성공으로 끝나고 결과 줄 '초안을 발송 승인에 올렸습니다 — 바로 보내지 못한 까닭: …'. 차량 제시(`PROPOSAL_DRAFT`)는 두 단계 그대로(VM 이 글을 만들어 화면이 미리 못 봄), WhatsApp 고객은 거절(발송기 없음 — Q115), Apps Script 화면은 두 단계 그대로(Code.gs 와 VM 이 `send_now` 를 거절 — 요청의 계정이 인증이 아님), 직원 · 보기 전용은 [보내기] 없음(VM 도 거절). **기록(빈틈 G3):** 전용 주소의 요청은 `web:<이메일>`, Apps Script 화면은 `apps-script:<이메일>`(0.12.10 까지는 둘 다 `apps-script:`) — `drafted_by = decided_by = web:<이메일>` + 결정 메모 '바로 보내기 — 전용 주소 로그인' = 한 번에 보낸 것(관리 화면 최근 결정 '승인 · 바로 보내기 — 전용 주소 로그인'). **취소 창(Q178 가):** 모든 Telegram 승인(카드 [승인] · [보내기] · 관리 화면 `/approvals`)은 `next_send_at = 승인 + CRM_SEND_DELAY_SECONDS`(기본 30초, 0 ~ 600, 0 = 곧바로) 뒤에 발송기가 집음. 그 안에 [보내기 취소](`DISPATCH_CANCEL` — 승인자만) → '보내기 전에 취소함'(보내지 못함으로 남음): 전용 주소에서는 웹 API 가 그 자리에서 취소(동기화 회차를 기다리지 않음 — 요청 · 답 파일은 다리와 같은 모양) · 관리 화면 최근 결정. Apps Script 화면에는 단추를 두지 않음(그 요청은 다음 동기화 때 읽혀 대개 발송기보다 늦음 — Code.gs 는 받음). 창이 지난 것('취소 창이 지났습니다 — 보내기를 멈추려면 VM 에서 sudo g9crm tg send off (모든 Telegram 발송이 멈춤)') · 발송기가 이미 시도한 것('발송기가 이미 보내기를 시도했습니다 — 고객에게 갔을 수 있어 취소할 수 없습니다') · 보내는 중 · 보낸 것은 취소 못 함(회사 계정의 글은 CRM 이 지울 수 없음). 화면 · 관리 화면에 '보낼 차례 (n초)' — 화면은 VM 의 초(`customers.json channels.send_delay_seconds`)로 '…(30초 안 취소)' · '보냈습니다 — 30초 안에 [보내기 취소]'를 말하고(0 이면 창 이야기 없이 '보냈습니다' · 단추 없음) 카운트다운이 끝나면 단추를 숨김. 취소한 발송은 METHOD 4 정밀도 · AAA 자동 마킹 · 거래 자동 '제시' 이동 · ERP 거래 연결의 제시 VIN · `tg user` 의 24시간 실패 건수에서 빠지고, 창 안의 것은 창이 끝난 뒤에 반영. 마이그레이션 없음 | `cloud/bridge.ts` · `v6/approvals.ts` · `cloud/web-api.ts` · `storage/web-users.ts` · `cloud/screen-request.ts` · `telegram/config.ts` · `storage/repository.ts`(`notCancelledSql`) · `admin/approvals.ts` · `cloud/g9crm` · `Code.gs` · `Index.html` |
| ① [사진 페이지 승인] — STUDIO 승인키 VM 보관 + 로그인 토큰 | **원인:** 고객 사진 페이지는 VM 관리 화면(IAP 터널)에서 STUDIO 승인키를 손으로 넣어야 배포(D27 ⑤ — 검토 R18 의 M3). **고침(답 "VM 보관 + 로그인 토큰" — Q181):** STUDIO 승인키를 CRM VM 에 보관 — `sudo g9crm cred set studio-key`(STUDIO 멤버 이메일 · 승인키 두 번, 화면에 안 보임 → `/srv/g9-crm/.creds/studio-key.env` root 0600: `STUDIO_APPROVER_EMAIL` · `STUDIO_APPROVAL_KEY_B64` · `STUDIO_KEY_SET_AT`). g9-crm-studio 만 자기 임시 계정(`DynamicUser=yes`)으로 읽음 — 인터넷에 열린 웹 API(g9-crm-sync) · 관리 화면은 읽지 않음. 전용 주소의 승인자만 고객 정보 '사진 페이지' 줄(시안 준비 `ready` · `approve_failed`)에 [미리보기 열기](웹 API `preview` — DB 에서 그때, 버킷 · 로그에 없음) · '번호판 · VIN 라벨을 확인했습니다 (가림은 선택 — 2026-10-19 결정)' 체크 · [사진 페이지 승인] → `STUDIO_APPROVE`(전용 주소만 · 승인자만 · Google 로그인 `CRM_WEB_REAUTH_MINUTES` 30분 안 — 지나면 웹 API 가 401 `reauth`, 화면은 로그인이 25분을 넘었으면 먼저 Google 로그인 창을 다시 열고, 401 이면 다시 로그인 뒤 한 번 더). 다리는 키 없이 초안 행에 요청(요청한 주소 · 시각 · 번호판 확인 · 요청 번호, 진행 단계 `crmApproveRequest` '전용 주소 승인 요청')만 적고, g9-crm-studio 가 5초마다(한 번에 5건) 관리 화면과 같은 `WebDraftFlow.approve` 로 `crmApproveDraft`(등록된 이메일 · 키 · 번호판 확인) → '승인 중' → '배포됨'. 요청한 Google 계정 = 등록된 STUDIO 이메일이어야 함(아니면 'VM 에 등록된 STUDIO 승인키는 다른 계정의 것입니다 — 그 계정으로 로그인해 승인하세요' — 이 길로 승인하는 사람은 한 명, Q208). 키가 한 번 거절(`bad-key` · `locked`)되면 다시 등록할 때까지 모든 자동 승인 멈춤(STUDIO 는 5번 연속 틀리면 15분 잠금 — 승인자 콘솔까지), 30분 넘게 처리되지 않은 요청은 닫음 — 다리도 누른 때부터 30분이 지나 읽은 요청은 거절('승인 요청을 30분 안에 처리하지 못했습니다(VM 동기화가 멈췄었음) — 다시 [사진 페이지 승인]을 누르세요'). 승인키는 넣은 그대로(앞뒤 공백 포함) 보관. 상태: `sudo g9crm status` [STUDIO] 의 `STUDIO 승인키: 등록됨 (YYYY-MM-DD) · ow***@…` · `없음` · `막힘 — 키가 맞지 않음`, 화면 `web_pages.json studio_approve`. 고객 페이지만 — 공개 홍보 시안은 관리 화면 '웹 시안'(승인키 입력)에서만, 관리 화면은 대체 수단으로 그대로. 직원 · 보기 전용 · Apps Script 화면에는 단추 없음(Code.gs · VM 이 거절, 다음 할 일에 두 길을 안내) | `studio/vm-key.ts` · `studio/service.ts` · `cloud/bridge.ts`(`STUDIO_APPROVE`) · `cloud/templates.ts` · `cloud/web-api.ts`(`auth_time` · `preview`) · `cloud/web/auth-entry.js` · `storage/web-drafts.ts` · `admin/web-drafts.ts` · `cloud/g9crm` · `systemd/g9-crm-studio.service` · `Code.gs` · `Index.html` |
| ② 고객 메세지 수신 불가 — 수신 점검 | **원인 후보 14가지:** 봇 토큰 · 웹훅 방식/공개 주소 · 웹훅 등록 · 전달 실패(401 비밀 값 · 중계 · caddy) · Business Mode · 챗봇 연결 없음 · 연결 꺼짐 · 허용 안 함(7일 뒤 보류분 삭제) · 거부 · **챗봇 대화 범위 밖 대화**(Telegram 은 봇에게 알리지 않음 — 문서가 권하던 '선택한 대화'는 종류 단위 포함 목록이라 기존 바이어 대화가 소리 없이 빠짐) · 발송 계정 ≠ 연결 계정 · 작업 멈춤 · 토큰 거절 · 처리 못 함. 이 가운데 `status` 에 안 보이던 것(연결 없음 · 연결 꺼짐 · 마지막 수신)과 어디에도 안 보이던 것(범위 밖 대화)을 보이게 함. **고침:** ⓐ `sudo g9crm status` [Telegram 연결]에 `마지막 수신` 줄 · `!! 허용된 Telegram 회사 계정 연결이 없습니다` · `!! 허용한 Telegram 회사 계정의 챗봇 연결이 꺼져 있습니다(n)`(허용한 회사 계정의 연결이 모두 꺼졌을 때만 — 모르는 사람이 공개 봇을 연결했다 끈 것 · 켜진 연결 옆의 옛 연결은 첫 줄의 '꺼진 연결 n' 정보로만) ⓑ `sudo g9crm tg status` 에 `[수신 점검]` — 14가지를 메시지가 가는 차례대로 ✓ / !!(고치는 명령) / -(확인 못 함) 한 줄씩 ⓒ 회사 계정 세션(MTProto)이 30분마다 대화 목록(`messages.GetDialogs` — 발송 때 쓰던 같은 요청, 새 호출 종류 없음)으로 **Business 봇이 받지 못한 고객 대화**를 셈(연결 뒤 · 10분 ~ 24시간 · 로그에 없음, 저장한 연락처는 ERP 바이어의 연락처 · 진행 · 보류 거래나 30일 안 문의가 있는 CRM 고객일 때만 — 건수만, 작업이 아직 넣지 못한 업데이트(10분 넘은 미처리)가 있으면 세지 않음) → `!! Business 봇이 받지 못한 고객 대화 n개 — 챗봇 대화 범위(모든 1:1 대화)를 확인하세요` ⓓ 화면 요약 'Telegram 받기 (고객 메시지)' 카드(`summary.json telegram_receive` — 작업 · 봇 · 웹훅 · 연결 · 보류(작업의 `TG_HELD_DAYS` 일 뒤 삭제) · 마지막 수신 · 받지 못한 대화 · 첨부 실패(정보), 문제마다 `!!` 와 VM 명령) ⓔ 챗봇 설정 안내를 모든 곳에서 "대화 범위: '모든 1:1 대화'(제외 목록) — 개인 대화만 '제외'에 추가. '선택한 대화만'은 쓰지 않음. 권한: 모두 끔(잠겨 켜진 항목은 그대로)" 로 바꿈 | `cloud/g9crm` · `telegram/cli.ts` · `telegram/user/{status,service,gramjs,api}.ts` · `telegram/status.ts` · `cloud/tg-receive.ts` · `cloud/bridge.ts` · `Index.html` |
| ② 고객이 보낸 사진 · 문자 이미지 확인 불가 | **원인:** Telegram 작업은 고객이 보낸 사진 · 파일(20MB 이하)을 CRM 버킷 `media/telegram/` 에 원본으로 저장하지만, `messages.json` 에 첨부 칸이 없고 화면 · Code.gs · 웹 API 에 그것을 읽는 길이 없었음 — 캡션이 있으면 글만, 없으면 '(사진)'. **고침(답 "눌러서 보기 · 14일"):** 고객이 보낸 그림마다 600 KB 이하 **화면 사본**(`previews/<메시지>/<n>.json` — 사진은 Telegram 의 긴 변 1280 px 이하 크기, 그림 문서는 원본 또는 썸네일, 한 번만 씀; 원본을 그대로 쓰는 것은 머리에 크기가 적힌 가로 · 세로 8000 px · 25 Mpx 이하 그림만 — 아니면 작은 크기 · 썸네일 · 사본 없음, 14일 넘은 메시지는 사본 없음, 버킷 · Telegram 일시 오류는 5 · 15 · 45분 뒤 다시(3번), 썸네일 사본은 '작은 미리 보기(큰 그림 파일) — 원본은 Telegram 에서')을 만들고, 말풍선은 캡션과 첨부 띠를 함께 그림 — 그림은 [사진 보기]를 눌러야 읽음(승인자 · 직원, 보기 전용 계정 제외 · 동시에 3건 · `data:` 로만), 누르면 큰 보기. 그 밖의 첨부는 칩(종류 · 이름(가림) · 크기 · 저장됨 / 받는 중 / 20MB 넘음(Telegram 에서 보기) / 실패). 사본은 14일 뒤 지움(버킷 수명 규칙 + VM 1시간마다 — 버킷 오류에서 멈춤), 원본은 그대로(Q126). 업데이트 전 그림의 사본은 작업의 회차마다 뒤에 20건씩 · 20초 안에서(첫 회차를 막지 않음) 버킷 원본으로 채움. 회사 계정이 보낸 첨부는 정보만. 그림은 Claude 에 가지 않고 로그에 남지 않음. 목록 마지막 줄 · 고객 로그도 '사진 · 캡션'(종류 말은 첨부 종류에만). 개인정보 안내에 '사진 · 그림 파일의 600KB 이하 화면용 사본 — 14일 뒤 지움'. 마이그레이션 `028_message_previews`, 웹 API `media-preview`, Apps Script `getMediaPreview` | `telegram/content.ts` · `telegram/inbound.ts` · `messages/previews.ts` · `storage/previews.ts` · `cloud/message-media.ts` · `cloud/bridge.ts` · `cloud/web-api.ts` · `Code.gs` · `Index.html` · `bootstrap.sh` · `whatsapp/privacy-page.ts` |
| ③ 사진 카탈로그 참조 링크(썸네일 대체) | 검토만 — §3 R21, `docs/CATALOG_LINK_REVIEW.md` 1.0. 권장 **3-1**: 카탈로그 링크 = 차량 제시 1건마다 STUDIO 고객 페이지 하나(차마다 아님 · CRM 이 페이지를 호스팅하지 않음) — VM 이 기본 사진으로 사진 정보 → 추출 → 시안 요청을 이어 함(사람이 썸네일에서 고르는 단계를 대신함, 고르기는 선택), STUDIO 미리보기 = 내부 카탈로그(전용 주소 웹 API 로만 — 버킷 상태 파일에 없음), [사진 보기](`SEARCH_THUMBS`)는 내부 예비로 그대로. 3-2(전용 주소의 직원 전용 즉석 카탈로그 — X5 를 그 자리에서)는 나중. 거절: 차마다 페이지 · 수집기 `photos/` 서명 주소(주소에 VIS · 경매장 · 회차) · AAA 카탈로그 주소(소유자 계정만 · 출품번호 · 낙찰가) · 공개 CRM 페이지(D27 ④ · 두 길 밖). 만든 것 없음(Q199~Q205) | — |
| ④ 카탈로그 링크 → 승인 → 대화창 | **이 키트 — 4-1 배포 뒤 링크 초안 자동:** 고객 사진 페이지가 배포되면 다음 동기화에서 VM 이 그 페이지를 요청한 고객마다 T11 [링크 보내기] 초안을 발송 승인에 올림(`draft-autolink-…`, actor `crm:auto`, `TEMPLATE_DRAFT` 와 같은 관문 — T11 사용 중 · Telegram 고객 · 발송 켜짐 · 수신 거부 · 광고 거부 · 페이지 관문, 페이지마다 한 번 · 한 패스에 5페이지, **보내지는 않음**; 직원이 그 고객에게 이미 만든 · 승인한 그 페이지의 링크 초안이 있으면 만들지 않음 — '그 고객에게 이 페이지의 링크 초안을 이미 만들었습니다([링크 보내기]) — 자동 초안은 만들지 않음'). 언어는 고객 언어가 ko 면 ko, 아니면 en. 못 만들면 그 이유를 고객 정보 '사진 페이지' 줄에('자동 링크 초안 없음 — …') — 그때는 [링크 보내기]로 손으로. 같은 페이지 · 고객의 T11 초안이 발송 승인에 있으면 [링크 보내기]는 꺼지고 VM 도 거절('링크 초안이 발송 승인에 있습니다 — 발송 승인에서 승인하거나 반려하세요' — 반려하면 다시 만들 수 있음). 스위치 `sudo g9crm studio pages link on\|off`(`CRM_AUTO_LINK`, 기본 켬 — 꺼져 있는 동안 배포된 페이지는 건너뜀으로 남음). 키트 0.12.11 전에 배포된 페이지에는 만들지 않음(`027_studio_approve` 가 표시). 그래서: 전용 주소 [사진 페이지 승인](①) → 배포 → 자동 T11 초안 → 발송 승인 카드의 [승인](30초 취소 창) → 회사 Telegram 계정 — 고객에게 사진 페이지가 가기까지 사람 손 두 번(0.12.10: IAP 터널 · 승인키 · [링크 보내기] · [승인 요청] · [승인]). **검토(R21):** 다음 키트 4-2 [사진 페이지 승인 · 보내기] 한 동작(Q199) · 대화 미리보기의 대표 사진(og:image — STUDIO 변경, Q200) · 대화창 사진 앨범은 하지 않음(Q102 그대로 — 세션 호출 5) | `cloud/bridge.ts`(`autoLink` · `LINK_DRAFT_PENDING`) · `storage/web-drafts.ts` · `cloud/templates.ts` · `messages/gates.ts` · `cloud/g9crm` · `Index.html` |

**결정(소유자 답 — §12):** Q175 나 · Q176 가 · Q177 가([보내기] — [사진 페이지 승인]은 30분 안 로그인) · Q178 가 · Q179 가 · Q180 가 · Q181 "VM 보관 + 로그인 토큰", Q120 바뀜, Q126 은 화면 사본(14일)만. 구현에서 나온 기본값(소유자 확인 전): 받지 못한 고객 대화에서 저장한 연락처는 ERP 바이어 · 진행 거래 · 30일 안 문의 고객만 셈(Q206 가) · 세기만 하고 읽어 오지 않음(Q207 가) · 전용 주소 [사진 페이지 승인]은 등록한 STUDIO 계정 하나(Q208 가) · 대화 목록 확인은 봇이 연결 · 허용된 동안 늘(Q209 가).

**앞선 결정에서 바뀐 것:**

- **D27 ⑤ · Q120(STUDIO 승인키):** 관리 화면에서 넣고 어디에도 저장하지 않던 키를 소유자 결정으로 VM 에 보관(`studio-key.env` root 0600 · g9-crm-studio 메모리) — MQ · DB · 버킷 · 로그 · 상태 파일 · 화면에는 여전히 없음(DB 에는 이메일의 해시만). 승인의 증명은 사람별 Google 로그인(승인자 역할 · 30분 안 · 번호판 확인)과 그 계정 = 등록된 STUDIO 멤버. STUDIO 감사에는 등록된 이메일 · `via: "crm"` 으로 남아 키를 손으로 넣은 것과 구분되지 않음 — 누가 눌렀는지는 CRM `crm_web_drafts.approve_requested_by` 와 진행 단계(`crmApproveRequest`). CRM VM 이 침해되면 키 없이도 고객 페이지를 배포할 수 있고 키 자체도 VM 에 있음(소유자가 받아들인 위험 — 대책: STUDIO 에서 키를 바꾸고 `sudo g9crm cred set studio-key` 다시, 바꾸지 않은 VM 은 한 번 거절된 뒤 멈춤).
- **R18 · Q175 ~ Q181:** "결정 전에는 만들지 않음" → 결정 · A안 만듦. FR-6.11 의 뜻(사람이 고객에게 갈 글 그대로를 보고 승인)은 그대로 — 두 번째 누름만 없앰. 검토(`docs/SEND_APPROVAL_REVIEW.md`)와 다른 점: 취소 창 값은 `tg-send.env` 가 아니라 따로 `/etc/g9-crm/send-delay.env`(`tg send on|off` · `cred set|clear tg-user` 가 `tg-send.env` 를 통째로 다시 쓰므로) · `auth_time` 은 [보내기]가 아니라 [사진 페이지 승인]에만 · Q181 은 D-a(STUDIO 변경) 대신 VM 이 키를 보관.
- **Q164 · Q177:** [보내기] · [승인]에는 다시 로그인 없음(그대로). 다시 로그인(`auth_time` 30분)은 [사진 페이지 승인]에만.
- **Q126:** 받은 원본 첨부(`media/telegram/`)의 보관 기간은 그대로 미정 — 이번 답은 화면 사본(`previews/` 14일)만.
- **챗봇 설정 안내(0.9.0 부터):** '대화 범위 고르기(개인 대화는 빼 둠)' → '모든 1:1 대화'(제외 목록) — 개인 대화만 '제외'에 추가, '선택한 대화만'은 쓰지 않음, 권한 모두 끔(잠겨 켜진 항목은 그대로).
- **Q102(세션 호출):** 호출 종류는 그대로 — 발송 때 쓰던 `messages.GetDialogs` 를 이제 봇이 그 계정에 연결 · 허용된 동안 30분마다도 부름(Q209).

**새 스위치 · 명령 · 설정:**

- `sudo g9crm tg send delay [<초>]` — 취소 창(`/etc/g9-crm/send-delay.env` 의 `CRM_SEND_DELAY_SECONDS`, 없으면 30, 0 ~ 600 — 동기화 · 관리 화면을 다시 시작, 설치가 그대로 둠). `sudo g9crm status` 의 `[발송]` 아래 'Telegram 승인 뒤 보내기 전 취소 창 30초'.
- `sudo g9crm cred set studio-key` · `cred clear studio-key` — VM 의 STUDIO 승인키(`/srv/g9-crm/.creds/studio-key.env` → g9-crm-studio 다시 시작). `sudo g9crm status` 의 [STUDIO] 아래 'STUDIO 승인키: …'.
- `sudo g9crm studio pages link [on|off]` — 배포 뒤 링크 초안(`/etc/g9-crm/studio-pages.env` 의 `CRM_AUTO_LINK`, 없으면 켬 — 동기화 다시 시작).
- `CRM_WEB_REAUTH_MINUTES`(웹 API, 5 ~ 240, 기본 30 — crm.env 에 손으로 넣는 조정값, 설치가 crm.env 를 다시 쓰면 30).
- 화면 요청 `DISPATCH_CANCEL` · `STUDIO_APPROVE`, 초안 칸 `send_now` · `shown_sha256` · `confirm_account`, 웹 API `preview` · `media-preview`, Apps Script `getMediaPreview`, 버킷 `previews/`(14일 수명 규칙), 상태 칸 `media` · `telegram_receive` · `send_at` · `studio_approve` 등 — §8.11.
- 마이그레이션 `027_studio_approve`(`crm_web_drafts` 9칸 — 그 전에 배포된 페이지는 자동 초안에서 뺌) · `028_message_previews`(`crm_message_previews` · `crm_tg_media` 의 사본 칸).
- g9-crm-studio 는 자기 임시 계정(`DynamicUser=yes`)으로 돎 · g9-crm-sync · g9-crm-admin 이 `-/etc/g9-crm/send-delay.env` 를 읽음 · 전용 주소 로그인 모듈(`cloud/web/auth-entry.js`)에 다시 로그인 — bootstrap 이 사이트를 다시 배포. Apps Script `crm-0.12.11`.

남은 것: 실제 Telegram · Google · STUDIO 에서의 확인(잠겨 켜진 권한 · '제외'한 대화가 봇에 오지 않는지 · 보관함의 대화가 대화 목록에 드는지, 실제 Firebase 다시 로그인과 `authTime`, g9-crm-studio 의 DynamicUser 첫 시작 — 설치 뒤 `sudo g9crm status` [STUDIO] · `sudo g9crm log studio`). 화면의 카운트다운은 브라우저 시계(늦게 누른 취소는 VM 이 거절). 받은 원본의 보관 기간(Q126) · WhatsApp 첨부(연결 뒤 — 미디어를 내려받지 않음). 확인 사항 Q206 ~ Q209(0.12.11 기본값) · R21 의 Q199 ~ Q205.

### R21. 2026-10-26 소유자 요청 — 사진 썸네일 대체: 차량 사진 카탈로그 참조 링크 · 승인 뒤 대화창 전송 검토

요청(원문 그대로): "3. 사진 썸네일 생성 대체 방안 검토: 쿼리 입력시 열거 제시되는 차량 데이터 연결 차량 사진 카탈로그 참조 링크 생성 검토" · "4. 사진 카탈로그 참조 링크>전송 승인키 입력시>대화창 업로드 전송 방안 검토". 자세한 내용: `docs/CATALOG_LINK_REVIEW.md` 1.0(CRM 키트 0.12.10 코드 · 수집기 v7.12.18 `4ad48a2` · STUDIO 0.3.0 `1c673a8` 을 읽음 — 실제 고객 · 메시지 · 사진 · 버킷 내용은 보지 않음).

| 질문 | 검토 결과 |
| --- | --- |
| 읽은 뜻 | 요청 3: 문의 · 검색이 나열 · 제시하는 차의 사진을 CRM 썸네일 작업 대신 카탈로그 링크 하나로(고객에게도 보낼 수 있는 것이 주된 읽기, 내부 빠른 보기도 함께). 요청 4: 승인 한 번으로 그 링크가 고객 대화에 감 — 사진 자체(앨범)를 올리는 읽기는 Q102 와 반대, '전송 승인키'는 같은 날 요청 1 의 답(VM 보관 + 로그인 토큰)으로 손으로 넣지 않게 됨 |
| 지금 | 사진 참조는 장수만(X5 `/x5/thumbs`) · 사진은 CRM 썸네일 작업(X5 → CRM 버킷 base64 · 24시간 · 하루 60 · 120건)으로만 봄 · 고객에게 사진이 가는 길은 STUDIO 고객 페이지 하나 — 사진 정보 → 썸네일에서 고르기 · 추출 → 시안 → 관리 화면 승인키(IAP) → [링크 보내기] T11 → [승인 요청] → [승인], 수십 분 · 사람 손 열 번 넘게. 고객 페이지에 og:image 가 없어 Telegram 미리보기에 사진 없음 · STUDIO 관리번호 기본 `vis8`(Q40 과 어긋남) · 화면에 깊은 링크 없음 |
| 후보 | STUDIO 고객 페이지(제시마다 · 차마다) · 전용 주소 직원 전용 즉석 카탈로그 · 수집기 `photos/` 서명 주소 · AAA 카탈로그 주소 · 공개 CRM 페이지 |
| 권장 — 요청 3 | **3-1** 차량 제시 1건마다 STUDIO 고객 페이지 하나 — VM 이 기본 사진(Q201)으로 사슬을 이어 함, 미리보기 = 내부 카탈로그(전용 주소 웹 API — 버킷 파일에 없음, 볼 역할 Q204), [사진 보기] 예비 그대로. 3-2 는 나중(Q203). 약 2일 |
| 권장 — 요청 4 | 이 키트(0.12.11)의 [사진 페이지 승인](VM 보관 승인키 + Google 로그인 + 번호판 체크) · [보내기](30초 취소) · 배포 뒤 T11 초안 자동 → 사람 손 두 번. 다음 키트 4-2 한 동작(Q199, 약 1일). og:image 는 STUDIO 다음 판(Q200) |
| 거절 | 차마다 페이지(빌드 · 승인 · 링크 N개) · 서명 주소(주소에 VIS · 경매장 · 회차 · D27 ④ · CRM 은 `photos/` 못 읽음) · AAA 카탈로그(소유자 계정만 · 출품번호 · 낙찰가) · 공개 CRM 페이지(D27 ④ · 두 길 밖 · 로그인 없는 공개 길) · 대화창 앨범(Q102 · D27 ④ · 세션 호출 5 → 9) |
| 규칙 | 3-1 · 4-1 · 4-2 는 지금 있는 STUDIO 길(D27 · D29 · D30) 위에서 사람 손만 줄임. og:image 는 경매장 사진 1장이 대화 미리보기로 남아 거래 끝 삭제가 닿지 않을 수 있어 소유자 확인. 고객 페이지의 VIS 는 Q40(자사 재고만) — STUDIO 설정 확인(Q205) |

확인 사항 Q199~Q205(§12). 3-1 · 3-2 · 4-2 · og:image 는 결정 전에는 만들지 않음.

### D38. 2026-10-27 소유자 확인 요청 — 날짜 없는 탐색이 여전히 '조회 안 됨' (키트 0.12.12)

소유자 요청(원문 그대로): "1. 현재 CRM 사진 전송 승인>STUDIO 진행 싱글톤 설계 여부 확인 / 2. 문의.검색>여전히 날짜 미입력 조회시>조회 안됨 메세지 확인 / 3. 차량 조회 사진>카탈로그 참조 링크 생성 가능 여부 확인 / * 별도 썸네일 제작보다 문의.검색>AAA 저장된 카탈로그 사진 참조 링크 확인 방식이 연산자원 소요 측면에서 우위 판단." — 1 · 3 은 답만(만든 것 없음, 3 은 소유자 결정 대기), 2 는 아래.

| 확인(소유자 VM, 2026-10-27 15:38 KST) | 결과 |
| --- | --- |
| `sudo g9crm status` [MQ 검색] | connected · 보냄 4 · 답 4 · T 시험용 해시(임베더 사이드카 없음) · `norm/` 시험 대역 켜짐 |
| `journalctl -u g9-crm-sync`(오늘) 의 `mq search` | `no-listing-window` · `error` 줄 없음 → 답 4건 모두 0대 |
| CRM VM `gcloud storage ls gs://g9-g9auto-data/norm/dashboard_*` | 10-13 ~ 10-28 — 읽기 정상(같은 VM 의 `gsutil ls …/norm/` 403 은 `norm/` 접두어 조건부 권한과 맞지 않는 목록 요청), 오늘 이후 10-27 · 10-28 있음 |
| 수집기 `sudo g9 encode queue` | 원장 6.0.0 · 15일 · 10-01 ~ 10-28 · 28,150대, 실패 없음 |

**원인.** R9 그대로 — AAA 수집기(v7.12.24 `search_request.py`)는 T 로 1차 후보를 먼저 고르고 범위 · 세대 · 연식은 그 뒤에 봄('범위 먼저' 아직 없음). 시험용 해시 T 로는 범위 안 출품이 거의 후보에 들지 않아 0대. 0.12.10(D36 ②)은 결과가 있는데 출품 상태가 없는 답만 `norm/` 으로 돌리고 **빈 답은 그대로 받아** 화면이 '검색 결과가 없습니다.'로 끝남 — `norm/` 대신 경로는 정상이었으나 닿지 못함.

**고침(키트 0.12.12).** 출품 상태(`price.listing_state`)가 실린 답을 아직 받지 못한 동안 — 수집기가 §8 을 갖췄는지 모름; 결과가 있는데 출품 상태가 없는 답이 오면 다시 모름 — MQ 의 0대 답도 쓰지 않음: `norm/` 이 있으면 그 탐색은 `norm/` 으로(까닭 'AAA 검색이 0대를 답했습니다 — 출품 창(AAA_SEARCH_CONTRACT §8)을 지원하는 답을 아직 받지 못해 norm/ 에서 다시 찾음'), 그 KST 시(다음 정시)까지 MQ 를 쉼(D36 과 같음 — 쓰지 않은 답은 기억하지 않아, 쉬지 않으면 문의 목록이 30초마다 다시 물음). 출품 상태가 실린 답을 받은 뒤에는 0대 답이 답. `norm/` 이 없는 VM 은 전과 같음(0대 + 4.1 이유). 문의 시험 · [탐색] · 새 문의 자동 탐색 · 문의 목록 모두 같은 길. `sudo g9crm status` 의 [MQ 검색]에 '출품 창: AAA 검색이 아직 지원하지 않음 — <시각> 까지 날짜 없는 검색은 norm/ 으로' 줄, 로그 `mq search empty-before-window results=0`. 화면 · Apps Script(`crm-0.12.11`) · DB · MQ 계약 그대로.

코드: `cloud/mq-backend.ts`(`windowSeen` · `emptyFallback` · `NO_LISTING_WINDOW_EMPTY_TEXT` · `isNoListingWindow`) · `cloud/inquiries.ts`(`fallbackNote`) · `cli.ts`(`norm/` 이 있으면 `emptyFallback`) · `cloud/g9crm`(status 줄). 시험: `cloud.test.ts` 출품 창 시험(빈 답 → `norm/` · 그 시 [탐색]도 `norm/` · 다음 정시 출품 상태 답 → MQ · 그 뒤 빈 답은 답 · 출품 상태 없는 답 뒤에는 다시 `norm/`), 다른 임베더 T 시험(§8 수집기를 먼저 확인한 뒤 0대 → 4.1 이유 그대로).

남은 것: AAA 수집기 — §8 출품 창(`docs/AAA_LISTING_TASK.md` 5판)과 R9 '범위 먼저'(또는 CRM 임베더 사이드카 — Q63). 그 전까지 날짜 없는 탐색은 `norm/` 시험 대역(T 는 해시 — 범위 · 필터 · 가격 상태로 판정).

## 4. 배경과 문제

- **CRM-agent 현재**: 고객 프로파일링(METHOD 1~4)을 위해 자체 54차원 특징 공간(md5 해싱 텍스트 포함)과 샘플 경매 데이터로 동작합니다. 이 공간은 v6 576 공간과 비교할 수 없습니다.
- **AUTO AUCTION ANALYSIS v6**: 텍스트 입력 검색(Graph RAG)이 규격으로 정의되어 있으나 상태는 "6.0 사전 규격 — 구현은 enc-2.x `search` 명령"입니다(§10.4b). 현재 서비스 중인 버전은 코드북 6.0.0 · 인코더 enc-2.1.0 입니다(§3 D7).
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
- (v1.2) 문자열 번역(§8.8) 구현 — 잠재 기능으로 계획만 둔다(Q20.1). 그때까지 한국어·영어가 아닌 문의는 영업 담당자에게 넘긴다(FR-2.20).
- (v1.2) 이메일 채널 — 현재 선택하지 않는다(Q20.2). 채널 정의상 나중에 어댑터로 더할 수 있다(FR-1.5).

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
| S3 긴 문서 | 바이어 WhatsApp·Messenger 대화 묶음·사양 요청서(여러 차종) | 의미 청킹 → 청크마다 T → 청크별 검색 → RRF 융합 |
| S4 영업 메모 | "카자흐 바이어 C002, 팰리세이드급 SUV 선호, 사고 이력 없는 차만" | T 검색 + buyer_preferences 필터(침수·사고) |
| S5 VIN 언급 | 문서에 VIN 이 있음 | 청크 머리말에 VIN 1~11 자리만, 12~17 자리·차량번호 제거 |
| S6 러시아어 문의 (P3) | "Нужен Sorento дизель 2019+, пробег до 100 000 км" | 언어 판별 → 영어로 번역 → S1 과 같음. P3 전에는 자동 전송하지 않고 영업 담당자에게 넘김(FR-2.20) |

## 7. 기능 요구사항 — 프로세스 단계별

우선순위: P0 = 첫 출시 필수, P1 = 첫 출시 목표, P2 = 후속.

### P1 · 고객 | 문자열 입력 (전송 X1)

| ID | 요구사항 | 우선 | 근거 |
| --- | --- | --- | --- |
| FR-1.1 | 고객 채널 = MCP·MQ 로 연결할 수 있는 모든 통신 객체(§3 D6). 현재 확정: WhatsApp Business · Meta Business Suite(Messenger · Instagram) · HTML 웹 폼. 이메일은 현재 선택하지 않는다. 내부 입력: CRM 문의 등록 · 영업 메모 · 문서(텍스트 추출본). 웹 폼은 회신 채널(WhatsApp 번호 등)을 함께 받는다 | P0 | §10.4b input, §3 D5 · D6 |
| FR-1.2 | X1 으로 받은 문자열은 원문 그대로 CRM 원장에 보관하고, 검색 경로에는 정제본만 쓴다 | P0 | — |
| FR-1.3 | 수신 즉시 고객·채널·수신 시각·문의 id 를 붙인다 | P0 | — |
| FR-1.4 | 채널 어댑터는 원문을 CRM 원장에 저장한 뒤 수신 대기열(`crm.inquiry.in`, vhost `/crm`)에 `inquiry_id` 만 넣는다(claim-check). `inquiry_id` 로 멱등 처리한다 | P0 | §3 R3 |
| FR-1.5 | 채널 어댑터 계약: 채널은 CRM 코어 변경 없이 어댑터 등록으로 더한다. 어댑터는 MQ(FR-1.4 수신 · `crm.dispatch.out` 발송) 또는 MCP 도구로 붙고, 채널 키(`Customer.channel`, 열거형 아님)·발송 정책(메시지 창·템플릿·수신 동의 — FR-6.10)·회신 주소 형식을 선언한다. 등록되지 않은 채널 키로는 발송하지 않고 영업 담당자 대기열로 보낸다 | P1 | §3 D6 (Q20.2) |
| FR-1.6 | WhatsApp 수신 웹훅(`crm wa-webhook`): 관리 화면과 다른 프로세스, 127.0.0.1 에만 열고 TLS 프록시 뒤. GET 구독 확인(확인 토큰 고정 시간 비교), POST 는 content-type → 크기 상한(선언 · 누적, 기본 3.5 MiB) → `X-Hub-Signature-256` 을 받은 원본 바이트로(교체 중 이전 앱 시크릿 허용) → JSON → WABA · 전화번호 ID 확인(다르면 저장 없이 200) → 수신함 한 줄 → 200, DB 오류는 503. 웹훅 프로세스의 DB 역할은 수신함 쓰기(INSERT · id 조회 · 시퀀스)만, 액세스 토큰 없음. 로그에 본문 · 질의 문자열 · 번호 · 이름 없음 | P0 | §3 D12 |
| FR-1.7 | 메시지 로그 · 분류(`crm wa-worker`): 수신함을 임대로 처리해 고객을 wa_id · BSUID 로 찾거나 등록(충돌은 합치지 않고 확인 대상), 채널 공통 메시지 로그(방향 in · out · echo, 출처 live · history · import, wamid 로 한 번), 다중 분류(문의 · 파일 요청 · 서류 요청 · 송금 · 기타, 근거 · 신뢰도 · 출처 rules · learned · claude-session · claude · manual), 24시간 창은 고객이 보낸 모든 실시간 메시지로, 수신 거부는 동의 철회 기록, 같은 고객의 글을 90초(최대 10분) 모아 차량 조건이 있으면 문의 + outbox(claim-check). 관리 화면 메시지 로그(목록 · 대화 · 분류 고치기 · 처리 상태, 감사 행). echo · 이력은 창과 문의를 만들지 않음 | P0 | §3 D12 |
| FR-1.8 | 과거 대화와 학습 데이터: WhatsApp "대화 내보내기" 파일(Android · iOS, 여러 로캘)과 공존 `history` 를 원래 시각으로 기록(문의 · METHOD 3 · 창 없음, 다시 가져와도 한 번). 분류 안 된 메시지를 개인정보를 지운 JSONL 로 내보내 Claude 세션 · 담당자가 분류하고, 들여온 분류로 학습 모델(토큰 3건 · 고객 2명 이상)을 만들어 CRM DB 에만 저장. 분류기는 규칙이 먼저, 학습 모델이 더함 | P1 | §3 D12 결정 3 |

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
| FR-2.16 | 정본 추론 모드: 유니코드 정규화 없음(enc-2.1.0 과 같음, v1.4), 질의는 배치 1(Q10)·패딩 없음, 문서(lot)는 enc-2.1.0 의 배치 32·패딩 — 배치 1 과의 차이는 골든 세트로 확인(AC-1). 인코더와 같은 임베더 이미지(digest 고정)를 같은 VM 기종(Q11)에서 쓴다 | P0 | §3 R2 M3·M5 |
| FR-2.17 | 블록 칸 번호(T 176–431, C 64–135)는 코드에 박지 않고 매니페스트가 가리키는 코드북 JSON 의 `vector.blocks` 에서 읽는다 | P1 | §3 R2 M1 |
| FR-2.18 | 임베딩은 **동일 인코딩 코어**(AUTO AUCTION ANALYSIS 인코더의 코어, 현재 토크나이저 포함)를 쓴다. 임베더는 그 코어의 이미지를 CRM VM 에 별도 프로세스(사이드카)로 띄우고 CRM 은 로컬 소켓으로만 호출한다(CRM 이 TypeScript 로 바뀌어도 같음, §3 R7) | P0 | §3 R5 · D5, Q9 |
| FR-2.19 | 업데이트 절차(Q2): `manifest.published` 알림 → 매니페스트·서명 내려받기 → 고정된 인코더 공개키로 서명 확인 → 파일 sha256·이미지 digest 확인 → 이미지 받기 → 기동 자가 시험 → 준비 완료 → `release.activated` 에 전환. 어느 단계든 실패하면 업데이트하지 않고 현재 release 를 유지하고 경보를 울린다 | P0 | §3 R2 M2, Q2 |
| FR-2.20 | 언어 판별(Q7): 한국어·영어는 그대로 처리한다. 그 밖의 언어(아랍어·러시아어 등)는 번역기로 영어로 옮긴 뒤 FR-2.1~2.13 을 적용한다(P3 — **잠재 기능, 계획만, 현재 제작 대상 아님**, Q20.1). 원문과 번역문을 CRM 원장에 함께 보관하고, X2 청크 머리말에 `lang_src`·`translated` 를 적는다. P3 전에는 그런 문의를 자동 전송하지 않고 영업 담당자에게 넘긴다(P1). 번역은 MCP 로, 요청·응답은 RabbitMQ 로 한다(§8.8): 번역 worker 가 Claude 현재 계정(Q12, 계정 고정·개인정보 제거 그대로)과 VPC 안 용어집 MCP 서버를 쓴다 | P1 · P3 | Q7 · Q12 · §3 D5 |
| FR-2.21 | 구조 조건(요청 3 · v1.9 사용자 4.2 키): 파서가 차종·세대(차종 옆 세대 코드 · 유일한 코드 · 서수 · 세대 · 페이스리프트 이름 → `generations`, 모호한 이름은 문의 연식으로 또는 합집합 + 표시, 신형 · 구형 → `generation_pref`) · 인승(`seats`) · 옵션(`options`, 코드북 O 코드 · 필요도) · 색상군(`colors` · `colors_excluded`) · 외판·골격 판정 키(`accident` — 무사고 `no_judgment` · 외판 n판 도장 이하 / 미만 `paint_max {n, op}` · 도장 이력 없음 `paint_max 0`(외판 0판 도장) · "무사고 도장 n판" `strict` · 차대·골격 사고 있음 `frame_accident` / 없음 `frame_clean` · 무관 `any`, 침수; v1.10: 골격 사고 = 법정 정의(Q31), 외판 n판 도장 = 외판 13곳의 도장 · 판금·용접 수(Q32), "외판 교환 n판"은 키가 아니라 확인 불가 요구로 승인자에게) · 차량 제원(양식 `spec`, 배기량 `displacement_cc`, 최초등록 `first_registration`) · 국산 / 수입(`tiers`) · 아무거나(`intent`)를 읽어 선택 칸으로 둔다(기본값 없음 — 기존 파서 골든 25건 그대로). 하드 조건(범위 · 인승 · 필수 옵션 · 단독 색상 · 사고)은 X2 필터, 부드러운 색상 · 옵션 · C 값은 부분 C · O. CRM 은 X3 의 `details` · `group` · `options` · `accident` 로 다시 판정해 실패는 빼고 모름은 "미확인: …" 으로 남긴다. 저장된 예전 사고 정책 이름은 그 키로 읽는다. 색상 · 옵션 · 판정 판수는 수집기 상세 자료 전까지 대부분 모름(§3 D13 · D14) | P1 | §3 D13 · D14 · D15 · R1 |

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
| FR-3.9 | 예산 필터(Q15): X2 `filters` 에는 적용 가격 상한 `applied_price_max_manwon` = 예산 상한 ÷ 가산 비율(하한도 같은 방식)을 보낸다. 가산 비율은 보내지 않는다 | P1 | §3 D4 |
| FR-3.10 | (v1.13, §3 D18) MQ 클라이언트: `crm.search.reply` 는 passive 로만 확인하고 수동 ack, 답은 `correlation_id` 로 짝을 맞춰 X3 계약으로 검사, 모르는 · 늦은 답은 ack 하고 id 만 로그, 형식 오류는 `nack(requeue=false)` 로 DLQ. 제한 시간(기본 20초) · 라우팅 불가 · 연결 끊김은 기다리던 검색을 형식 있는 오류로 끝내고 다시 연결한다. 활성 release 는 `vector.control` 로 받아 X2 `release_id` 에 쓴다 | P0 | §3 R3 · D16 · D18 |
| FR-3.11 | (v1.13) 검색 대역 순서 mq → aaa-norm → none. MQ 가 답하지 못한 검색은 이유를 적고 다음 대역으로, 차단기로 죽은 worker 가 문의마다 제한 시간을 더하지 않게 한다. `crm mq-check` 로 왕복을 확인한다 | P0 | §3 D17 · D18 |
| FR-3.12 | (v1.13) X5 는 VPC 안 `POST /x5/lots` 를 부른다: 메타데이터 서버의 Google 서명 ID 토큰(대상 `g9-aaa-x5`) 외에 비밀이 없고, 답은 계약 · release · 요청한 키 · 576 차원으로 검사한다. X5 실패는 검색을 막지 않는다 | P1 | §3 R6 · D18 |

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
| FR-4.9 | 수집기의 자사 낙찰 표시(`won_by_us`)와 실거래가 종류로 타인 낙찰·판매 완료 lot 을 결과에서 뺀다. 희망가·자사 낙찰 여부·실거래가 종류를 X3 `price` 에 싣는다(§8.7) | P1 | Q14 · Q16 · Q17 |
| FR-4.10 | (계약, AUTO AUCTION ANALYSIS 합의 필요 — `docs/AAA_SEARCH_CONTRACT.md` §1 · §2) 처리 4.1 과 탐색 모드: A0 X2 하드 필터(`scope`(세대 포함) · 연식 · 적용 가격 · 주행 · `exclude_codes` · `seats` · `options_required` · `color4` · `accident`, 기본 하드 제외)를 순위 전에 — 실패 lot 은 돌려주지 않고 모름은 `on_unknown`(기본 `review`)대로 남겨 `checks` 에 `unknown` → A1 1차 W > D > I 하향 빔(`t_centroid`, W 4 · D 12 · I ≥ 20, 층마다 차종·세대 줄기로 가지치기, VIN 이 없는 lot 은 제조사 > 차종 > 세대 G 사슬), 사다리 I → D → W → 전체, 범위 안 lot T 상위 k 를 늘 합침 → A2 2차 C 노드 유사도(요청 칸의 코드북 가중 합의, OR 목록 any-of, 모르는 칸 `unknown_credit`) → O → A3 모드별 프로필 가중합. 모드: `model` · `spec`(T, `search` 프로필), `class`(T 없음 — 차종·세대로 묶어 C 유사도), `anything`(고객 선호 T, 또는 `seed` 로 고정한 노드별 무작위). 동점은 (−점수, `lot_key`). `return.process_trace` 면 `diagnostics.process` 로 단계를 보고 | P1 | §3 D13 · D14 |

### P5 · AUTO AUCTION ANALYSIS | 벡터 유사도 탐색 값 반환 (전송 X3)

| ID | 요구사항 | 우선 | 근거 |
| --- | --- | --- | --- |
| FR-5.1 | 결과마다 lot_key · 순위 · 점수 · 블록별 cos · 사용 블록 · 경로(W → D → I → C → O 노드 id) · 사다리 단계(같은 I/D/W/전체) · 매칭 청크 · 매물 표시 정보 · 가격 상태를 돌려준다. **v1.9:** 매물 표시 정보 = 차량 제원 9종 `details` + 그룹 정보(FR-5.6) | P0 | `graph.query.explanation` |
| FR-5.2 | 가격 상태는 `낙찰가 \| 실거래가 \| 거래 가격 없음` 중 하나로, 추정값을 실제 가격처럼 쓰지 않는다 | P0 | §12 actual_price |
| FR-5.3 | 응답 필드를 **내부 전용**과 **고객 전송 가능**으로 표시한다(§8.3). X3 의 가격 전부(시작가·낙찰가·실거래가·가격 상태·예측 시세)와 점수·경로·비교 사례는 내부 전용. 제시 가격은 CRM 이 FR-6.7 로 따로 계산한다 | P0 | 등급 "외부 공유 금지", Q5 |
| FR-5.4 | 결과가 0건이면 이유(필터로 0건 · 유사도 미달)를 돌려준다 | P1 | — |
| FR-5.5 | 응답에 적용한 가중치 출처(prior · active)와 지연 시간을 넣는다 | P1 | `weights` |
| FR-5.6 | (계약, AUTO AUCTION ANALYSIS 합의 필요 — `docs/AAA_SEARCH_CONTRACT.md` §3) 결과는 사용자 4.2 목록만 싣는다: 차량 제원 9종 `details`(모르는 칸은 null — "아님"으로 쓰지 않음), 그룹 정보 `group {node, sub, clusters}`(차종·세대 · 하위군 · 클러스터 — ACTIVE · MATCH 만, 이름은 내부, 소유자가 정한 `customer_label` 만 고객용), 요청 키의 값(`options` 요청 코드만 · `accident` 판정 · `c_profile` 차급일 때), 키별 `checks`, 목록 밖 내부 전용 `lot_key` · `price`(Q34), 차량 식별키 `vis`(VIN 10~17자리, VIN 이 없으면 null — v1.10 Q34 결정, FR-6.17). `listing` · `facts` · `flags` 는 없다. `group` 이 없으면 CRM 이 차종·세대 · 하위군을 다시 계산한다(`crm-recompute`, 클러스터 없음). `score` 는 유사도(청크별 최고 코사인 또는 프로필 576 점수)이고 RRF 는 `rrf_score` 에만 | P1 | §3 D13 · D14 · D15 |

### P6 · CRM | 반환 정보 고객 전송 (전송 X4)

| ID | 요구사항 | 우선 | 근거 |
| --- | --- | --- | --- |
| FR-6.1 | CRM 은 X3 결과를 METHOD 3 에 넘겨 고객 클러스터 전송을 만든다. 메시지에는 **고객 전송 가능 필드만** 쓴다 — 시작가·낙찰가를 뺀 차량 정보와 FR-6.7 의 제시 가격(§8.4). **v1.9:** 차량 정보 = 차량 제원 9종, 차종·세대 > 하위군으로 묶음(FR-6.16) | P0 | FR-5.3, Q5 |
| FR-6.2 | 전송 기록(dispatch)에 lot_key 목록과 X2 의 `request_id` 를 남긴다 | P0 | — |
| FR-6.3 | METHOD 4 피드백 이벤트에 `lot_key` 를 기록한다. 이 신호(문의 반응)는 v6 가중치 적합(실제 가격 잔차 전용)에 넣지 않는다 | P0 | `weights.policy`, §12.1 |
| FR-6.4 | 결과 0건이면 고객에게 보내지 않고 영업 담당자에게 알린다. CRM 완화 검색 결과는 내부 표시용으로만 쓴다. v1.8 사유: `NO_RESULTS`(범위 안 결과 없음) · `BELOW_THRESHOLD`(기준 미달) · `NO_MATCH`(조건에 맞는 차 없음) · `MODEL_UNRESOLVED`(모르는 차종 이름) | P1 | FR-6.13 · FR-6.14 |
| FR-6.5 | CRM 은 X2·X3 요약(지연, 후보 수, 사다리 단계 비율, 결과 수)을 METHOD 4 보고서에 붙인다 | P1 | §10.5 evaluation |
| FR-6.6 | X4 는 트랜잭션 outbox(전송 기록과 같은 트랜잭션) → 발송 대기열(`crm.dispatch.out`, `dispatch_id` 만) → 채널 발송 worker 로 보낸다. `dispatch_id` 로 멱등 처리해 같은 고객에게 두 번 보내지 않는다. 전송 기록은 승인 대기로 저장하고, 승인할 때 outbox 에 넣는다(FR-6.11) | P0 | §3 R3 · D11 |
| FR-6.7 | 제시 가격 = 적용 가격 × 가산 비율(`offer_markup`, 기본 1.25), KRW 는 1만원 단위로 올림. 적용 가격은 §3 D4 표대로 자사 낙찰 = 낙찰가, 경매 전 = 예측 낙찰가, 유찰 = 희망가. 자사 매입 = 매입가. 타인 낙찰·판매 완료·적용 가격 없음은 제시하지 않는다. 시작가·낙찰가 원값은 보내지 않는다. 제시 가격은 원화 기준이고 견적 통화 환산은 FR-6.12 | P0 | Q5, Q14 |
| FR-6.8 | 관리 화면에서 가산 비율을 설정한다: 현재 값·허용 범위(1.00~3.00)·규칙 표·변경 이력을 보여 주고, 저장하면 변경자·메모·이전 값·새 값·시각을 이력에 남긴다. 루프백 주소에만 열고 Host 확인·CSRF 토큰을 쓴다. 실행 중인 에이전트는 다음 검색 전에 새 값을 읽고, 자기 설정을 저장할 때 새 값을 덮어쓰지 않는다. USD · EUR 환율(FR-6.12)도 같은 화면 · 이력으로 바꾼다 | P1 | Q14 · Q24 |
| FR-6.9 | CRM 은 X3 결과마다 `price` 칸(§8.7)으로 차량 상태를 정하고 제시 가격을 계산해 예산(허용 오차 포함)과 다시 비교한다. 타인 낙찰·판매 완료가 섞여 와도 여기서 뺀다. 통과한 결과만 X4 로 보낸다 | P0 | Q14 · Q15 · Q17 |
| FR-6.10 | 채널 정책: X4 를 보내기 전에 고객별 메시지 창·수신 동의를 확인한다. WhatsApp 은 고객의 마지막 메시지 후 24시간이 지나면 사전 승인 템플릿으로만 보낼 수 있고 마케팅 템플릿은 수신 동의가 필요하다. Messenger·Instagram 은 24시간 창 밖의 홍보 메시지가 제한된다. METHOD 3 의 같은 군집 유사 고객 동시 전송은 조건을 만족하는 고객에게만 하고, 나머지는 영업 담당자 대기열로 보낸다. 정책은 구현 시점에 Meta 공식 문서로 다시 확인한다. v1.8: 창은 고객이 보낸 모든 메시지로 계산한다(echo · 이력 제외, §3 D12 F2). Meta 문서상 고객의 통화도 창을 열지만 CRM 은 통화를 보지 못하므로 창을 짧게 본다(발송 보류 쪽). 결제 수단은 어떤 발송보다 먼저 등록한다 | P0 | §3 D5 · D12 |
| FR-6.11 | 발송 승인: METHOD 3 의 발송 계획(경매 출품 차량 정보 · 사진)은 CRM 에서 사람이 승인한 뒤에만 밖으로 보낸다. 승인 대기 목록에 고객에게 갈 문구 그대로를 보여 주고, 승인자 · 시각 · 메모를 남긴다. 승인과 outbox 적재는 한 트랜잭션, 반려는 아무것도 보내지 않는다. 결정은 한 번뿐이다. **v1.45(키트 0.12.11, §3 D37):** 전용 주소의 승인자는 자기 글을 [보내기] 한 번으로 승인할 수 있다 — 화면이 보인 글 그대로(지문 `shown_sha256`)일 때만 승인되고, 승인자 · 시각 · 메모('바로 보내기 — 전용 주소 로그인')가 남는다(사람이 글을 보고 승인한다는 뜻은 그대로, 두 번째 누름만 없앰). Telegram 승인은 취소 창(기본 30초) 뒤에 나가고 그 안에 [보내기 취소]로 멈출 수 있다 | P0 | Q24 · §3 D11 · §3 D37 |
| FR-6.12 | 견적 통화: 원화가 기본이다. 고객 견적 통화(또는 문의 통화)가 USD · EUR 이면 원화 제시 가격을 환율로 바꿔 10 단위로 올리고 원화를 함께 적는다. 발송 계획은 받는 사람마다 하나이고 그 사람의 이름 · 언어 · 견적 통화로 쓴다(다른 고객의 이름 · 문의 번호 없음) | P0 | Q24 · §3 D11 |
| FR-6.13 | 차종 범위(요청 4 · v1.9 차종·세대): 범위 = 요청 차종(`MODEL_ALIASES` 정식 이름 · 모델 코드, 정확 일치, 가족 이름은 하위 차종을 말하지 않을 때 '포함되는' 하위 차종까지) · 제조사 · 차급(C 코드) · **세대**(`generations` — 세대 코드 · 서수 · 세대 · 페이스리프트 이름을 수집기 세대 문자열 줄기 `제조사\|차종\|세대` 로, 모호한 이름은 문의 연식으로 또는 합집합 + "세대 모호" 표시). lot 차종은 차종 이름, 공유 차종이면 세대 · 트림 이름의 하위 차종. lot 세대는 `group.node.key` 의 줄기를 수집기 `nkey` 규칙으로 맞추고, 세대 미상 lot 은 세대 기간 ±1 안이면 미확인 · 밖이면 범위 밖. X2 `filters.scope` 로 보내고 X3 결과마다 다시 확인(`MODEL_SCOPE`), lot 차급은 X3 `c_profile` → X5 576 C 원핫 → 모름 = 범위 밖. 범위 밖 차량은 추천 · 완화 대안 어디에도 없고, 완화는 범위 안에서 연식 · 주행 · 가격 허용 오차 · 색상만. 대체 차종은 더하지 않는다. 별칭이 풀지 못하는 차종 이름(파서가 제조사 뒤에서 찾은 `models_unresolved` 포함)은 `MODEL_UNRESOLVED` — 자동 추천 · 발송 없이 영업 담당자에게 | P0 | §3 D13 · D14 |
| FR-6.14 | 검색 점수 기준(요청 5): T 로 찾는 모드(`model` · `spec`)에서 X3 유사도(T 코사인 `block_cos.T`, 없으면 `score`)에만 건다 — `유사도 ≥ abs` 이고 `≥ rel × 같은 문의의 범위 안 1위`. 미달은 `BELOW_THRESHOLD`. **v1.9:** `class` · `anything` 은 T 가 없거나(차급 · 무작위) 고객 선호 T 라 기준을 걸지 않는다 — 차급 필터와 하드 필터가 관문(§3 D14, v1.8 의 "class-only request" 표시는 모드 근거로 바뀜). 기준은 임베더 지문별(`score_thresholds`, 운영 지문은 보정 전 = 절대 없음 · 상대 0.55, 시험 T 0.40 · 0.55), 관리 화면에서 범위 검사 · 이력과 함께 바꿈. 운영 지문의 값은 방법론 §10.4 로 보정(`crm eval-search`, 보정 집단은 `model` · `spec` 문의만) | P0 | §3 D13 · D14 |
| FR-6.15 | 탐색 모드(요청 3 · 4.1, v1.9): 문의마다 첫 일치로 `spec`(양식 제원, 또는 차종 + 점값 제원 4개 이상) · `model`(제조사 · 차종 · 세대 · 모델 코드) · `class`(차급 그리고/또는 C 값만) · `anything`(아무거나 · 차량 낱말 없음)을 정해 X2 `mode` 로 보낸다. `spec` = lot 문장 꼴 T + N 원값 + 부드러운 연료 · 변속 · 색상, `class` = C 값만(T 없음, 결과마다 C 블록 정규화 값 `c_profile`, 차종·세대 노드마다 첫 바퀴 2대까지 돌려 고름), `anything` = 고객 데이터(선호 벡터 또는 그룹 선호)가 있으면 선호 T + 그룹 선호 가점(`group_pref_lambda`, 기본 0.3), 없으면 문의 id 로 고정한 노드별 무작위(AAA 순서 그대로). 모드와 근거는 승인자 화면 · 시험 화면에만 보이고 고객 문구에는 없다 | P1 | §3 D14 |
| FR-6.16 | 묶음 고객 출력(정의 1, v1.9): 고객 문구는 차종·세대 > 하위군으로 묶고(노드는 가장 높은 순위 차 순, 동점은 AAA 화면 순서; 하위군 줄은 그 노드에 하위군이 둘 이상 뽑혔을 때만, `단일` 제외), 번호는 메시지 전체에 한 번, 차 한 대 = 차량 제원 9종(모르는 칸 생략) + 제시 가격. 경매장 · 출품번호 · 경매일 · 내부 가격 · 점수 · 클러스터 이름 · 미확인 사유 · VIN · 차량번호는 고객 문구와 X4 `items` 에 없다 — 클러스터는 소유자가 정한 `customer_label` 이 있을 때만, 자사 재고의 재고번호(VIS)는 FR-6.17 대로만. 승인 카드에는 같은 번호로 내부 표(v1.10 VIS · 차종·세대 · 하위군 · 클러스터 이름 · 경매장 · 회차 · 출품번호 · 경매일 · 판정 · 미확인 · 모드 · 요청 제원)를 붙인다 | P0 | §3 D14 · D15 · D11 |
| FR-6.17 | 차량 식별키 VIS(Q34, v1.10): VIS = VIN 10~17자리 8글자(대문자, I · O · Q 없음, `VIS_RE` · `normalizeVis`), 차량번호가 아니고 VIN 이 없으면 null. X3 `vis` 를 `Vehicle.vis` · `crm_lots.vis` 에 저장하고, 자사 재고(낙찰 `won` · 매입 `purchased`)의 재고번호 `stock_no` = VIS. 승인 카드 내부 표와 시험 화면은 VIS 를 차량 식별키로 보인다(없으면 "—"). 고객 문구와 X4 `items[].vis` 는 자사 재고이고 VIS 를 알 때만 "재고번호 {VIS}" — 경매 전 · 유찰 출품의 VIS 는 보내지 않는다(기본값, Q40). VIS 는 벡터 · X2 · Claude 본문 · 로그 · 문서 청크에 넣지 않고, 고객이 되보낸 재고번호는 나가는 사본에서 지운다. `lot_key` 는 내부 출품 참조로 남는다 | P1 | §3 D15 · D4 |
| FR-6.18 | 버킷 다리(§3 D16, v1.11): `crm cloud-sync [--bucket B] [--interval SEC] [--once]`(버킷 기본 `CRM_BUCKET`, 30초)가 CRM 전용 버킷과 DB 사이를 잇는다. 한 번에 ① `requests/<id>.json` 을 오래된 것부터 처리 — 번호를 DB(`crm_cloud_requests`)에 먼저 잡아 두 패스가 동시에 돌아도 한 번만 적용하고, 결과 파일을 못 올렸으면 DB 의 결과를 다시 올림. 16 KiB 초과 · 모르는 종류 · 잘못된 번호 · 메모 200자 초과 · `CRM_CLOUD_APPROVERS` 에 없는 계정(대소문자 무시, 접근 통제는 버킷 IAM)은 거절, 승인 · 반려는 관리 화면과 같은 `DispatchApprovals`(동의 확인, outbox 한 트랜잭션), 분류 · 상태는 같은 저장 경로, 결정자 `apps-script:<계정>`, 결과는 `requests/<id>.done.json` 한 번 ② `state/summary.json` · `state/messages.json`(14일 · 2,000건) · `state/approvals.json` 을 내용이 바뀔 때만 올림(요약은 10분마다도). 본문은 가린 사본만, 번호는 끝 4자리만, 원문은 DB 밖으로 나가지 않는다. 로그는 건수만. 승인은 outbox 적재까지이고 `WA_SEND_ENABLED=false` 면 보내지 않는다 | P1 | §3 D16 · FR-6.11 |
| FR-6.19 | CRM 화면(§3 D16, v1.11): Apps Script 웹 앱(실행 사용자 = 배포 계정, 액세스 = 나만)이 버킷의 상태 파일을 읽어 휴대폰 · PC 에 발송 승인(고객에게 나갈 본문 그대로 + 내부 표 · 메모 · 승인 / 반려) · 메시지 로그(분류 칩 · 최신순 · 가린 본문 · 상태 · 분류 고치기) · 요약을 보이고, 누름은 `requests/<id>.json` 으로만 VM 에 보낸다(네 종류, 계정은 서버가 정함, 덮어쓰지 않음, 메모 200자까지). 결과는 5초마다, 상태는 30초마다 읽고, 한 파일을 읽지 못하면 보던 것을 그대로 둔다. 분류 고치기는 고객 메시지에만, 체크는 내보낸 분류가 바뀔 때마다 다시 만든다. 데이터는 모두 글자로만 넣고(마크업 실행 없음), 외부 스크립트 · 글꼴이 없으며, 머리 · 바닥에 "내부 매입 검토용 — 외부 공유 금지". `?diag` 진단 화면. 관리 화면은 VM 안 루프백 전용 그대로 | P1 | §3 D16 |
| FR-6.20 | 문의·검색 상태(§3 D17, v1.12): 버킷 다리가 `state/inquiries.json` 을 바뀔 때만 올린다 — 최근 14일 실제 문의(최대 300건) + 문의 시험 20건, 항목마다 가린 문의 · 이름 + 끝 4자리 · 입력 값(시험 콘솔 문구: 검색 방식 · 차종 범위 · 키 · 조건 · 연식 · 예산 · 주행 · 확인 안 된 이름 · 확인할 수 없는 조건) · AAA 반환 값(가장 최근 검색 — `mq` 저장된 검색 우선, 없으면 `CRM_AAA_NORM_BUCKET` 이 있을 때 AAA `norm/` 일자 파일로 시험 실행한 `aaa-norm`("시험 대역 T(문장 임베딩 아님)"), 없으면 `none` 과 보낼 X2 요청). 결과 행은 승인 카드 항목만(출품 키 · `ext_lot_id` · 노드 키 · VIS 밖의 VIN · 차량번호 없음). `INQUIRY_TEST{text 1~2,000자, date?}` 는 다른 요청과 같은 검사 · 한 번만 적용, 발송 · CRM 표 쓰기 없이 검색해 `state/tests/<id>.json`(최근 20건)에 쓰고 `.done` 의 `result` 로 가리키며, 요청 파일은 답 뒤 지운다. AAA 버킷은 `norm/` 의 허용 이름만 읽고(코드북 버전 짝 규칙), 세계는 날짜 + 객체 세대로 메모리에 둔다 | P1 | §3 D17 · FR-6.18 |
| FR-6.21 | 문의·검색 탭(§3 D17, v1.12): Apps Script 화면의 첫 탭. 문의 시험(입력 2,000자 · 날짜 선택 · [검색] → "VM 처리 대기" → `getTest` 로 결과), 최근 문의 · 시험 목록(최신순), 누르면 입력 값 표와 AAA 반환 값(대역 · 날짜 · 기준 · 4.1 단계 · 표: 순위 · 차종·세대 › 하위군 · 차량 9종 · 점수/기준 · 확인 · CRM 판단 · 제시 가격). 시험 대역이면 그 표시를, 연결 전이면 "AAA 연결 전 — 반환 값 없음" 과 X2 요청을 보인다. 모두 글자로만, 390px 에서 표는 자기 안에서만 가로로 밀림, 어두운 화면, 외부 자원 없음 | P1 | §3 D17 · FR-6.19 |
| FR-6.22 | 웹 게시 인계(§3 D26, v1.30): `crm web-posts` 가 웹 플랫폼의 WhatsApp 게시(`postOutbox`, 서명)를 받아 처음 보는 게시마다 받는 사람(WhatsApp 으로 닿고 WhatsApp 광고 · 전체 기록 중 최신이 동의, 같은 시각이면 철회, 그 동의와 같거나 뒤의 다른 채널 철회는 뺌, 상한 `CRM_WEB_POSTS_MAX_RECIPIENTS`)마다 승인 대기 발송(번호 = 사이트 · 게시 · 고객의 고정 값, 고객 문구 = 광고 표시 · G9 AUTO TRADERS · 제목 · 주소 · 수신 거부 안내, 가격 없음)을 한 트랜잭션으로 만들고, 승인은 `crm`(사람) 또는 `web-key`(`DispatchApprovals` 를 `web-key:<사이트>/<릴리스>` 로 — 동의 재확인 · outbox 트랜잭션 그대로)로 한다. 결과는 `postResult`(서명)로 건수만 — `accepted`(보낼 때 살아 있는 발송 수) · `skipped`(0: 받는 사람 없음 · 잘못된 게시 · 모두 반려), `sent` 는 발송기 전에는 보내지 않는다. 못 보낸 결과는 다음 패스에(웹이 답하지 않으면 그 패스의 나머지도), 404 와 `skipped` 의 409 는 끝, `accepted` 의 409 는 닿은 것으로 보고 게시를 계속 지켜본다. 문의 없는 발송의 승인은 그 채널 최신 광고 · 전체 기록이 철회면 막고, 웹 게시는 동의와 그 뒤 다른 채널 철회 없음을 요구한다 | P1 | §3 D26 · FR-6.10 · FR-6.11 |
| FR-6.23 | 웹 시안(§3 D27, v1.31): CRM 은 참조 값(사진 폴더 접두어 `photos/<경매일>/<회사_회차>/` 또는 VIS 1~50개)과 사유만으로 시안을 요청하고(`draft.request`, MQ `/studio`, KOLON 폴더 · 차량번호 · VIN 모양은 거절), STUDIO 의 알림(`draft.started` · `data.received` · `draft.ready` · `draft.failed`)으로 `crm_web_drafts` 를 앞으로만 옮기며(중복 · 늦은 알림 · 모르는 요청은 바꾸지 않고 ack, 계약 밖은 DLQ), 관리 화면에서 사람이 미리보기를 본 뒤 승인자 이메일 + 승인키로 승인하면 서명 HTTPS `crmApproveDraft` 를 한 번 부르고 200 이면 `draft.released` 를 MQ 로 보낸다(확인되지 않으면 서비스가 다시). 승인키는 MQ · DB · 로그 · 버킷 · 응답 화면 어디에도 남지 않고, Apps Script 화면으로는 승인할 수 없다 | P1 | §3 D27 · FR-6.11 · S2 |
| FR-6.24 | 정형 문구(§3 D28, v1.32): VM 의 정형 문구 등록부(유형 · 판 · ko/en · 변수 출처 — 사람이 승인한 판만 사용)에서 화면이 유형 · ERP 줄 · 언어를 고르면, VM 이 값을 자기 출처(ERP 거울 · ERP 판매자 설정 · 바이어 이름 또는 고객 자신의 프로필 이름 · 배포된 사진 페이지 · 형식을 검사한 직접 입력)에서 다시 읽어 글을 만들고 보통의 초안 발송(승인 대기)으로 둔다. 화면이 보낸 값은 쓰지 않고, 고친 글은 같은 검사를 거치며 VM 이 읽은 ERP 값이 빠지면 거절한다(G9 계좌가 든 유형은 고칠 수 없음). 초안 · 승인 · 발송 직전에 같은 관문: Telegram 만 · 목적별 수신 거부(차량 제안은 광고 거부도, 바이어 단위) · 바이어 연결이 초안 때와 같은지 · 보이지 않는 글자 · 모든 초안의 계좌 검사(G9 계좌만, 승인 때 확인 체크) · 쓴 ERP 값과 판매자 계좌의 신선도 · STUDIO 주소는 T11 에만. [최초 연락]은 표시만(받은 글에 답하는 유형만 거절) | P1 | §3 D28 · FR-6.11 · Q110 · Q111 |
| FR-6.25 | 사진 페이지(§3 D28, v1.32): 화면의 차량 제시에서 VIS(1~50 — Telegram 고객만, CRM 에 없는 VIS 는 거절; 출품이 모두 KOLON 인 차의 거절은 v1.35 까지 — v1.36 부터 KOLON 도 받음, §3 D29 · 1:1 차량 제시의 KOLON 제외는 D27 ⑧ 그대로)로 STUDIO 페이지를 요청하고(`draft.request {stockIds}`, 받을 고객은 `crm_web_draft_links`), VM 관리 화면에서 승인키로 배포된 페이지를 정형 문구 T11 로만 그 고객에게 보낸다 — 배포 14일 안 · 사이트의 가장 새 배포 · 사진 1장 이상 · 본문에 주소 한 번. 한 사이트에 열린 요청은 고객 페이지 · 관리 화면 · CLI 시안을 통틀어 하나(같은 고객의 새 요청만 자기 요청을 바꿈 · 관리 화면 · CLI 요청끼리는 웹이 앞선 것을 대체). STUDIO 계약의 대상이 공개 홍보 사이트 하나인 동안 고객 사진 페이지의 요청 · 승인은 스위치(`STUDIO_CUSTOMER_PAGES`, 기본 false)로 꺼 둔다. v1.33: 요청한 차량 제시의 승인 카드와 고객 정보에 진행(관리 화면과 같은 상태 말 · 단계와 시각 · 실패 단계와 코드 · '소식 없음 n분')을 보인다. v1.36: [사진 페이지 요청]을 열면 먼저 수집기에 사진 정보를 묻고(`STUDIO_PHOTOS` → `photos.info` → `photos.ready` → `state/photo_info.json` — 스위치와 무관, 어느 채널 고객이든) 차마다 사진 수 · 넣을 수 없는 까닭을 보인다. v1.37(§3 D30): ① 의 사진 정보에 썸네일(차를 펼치면 X5 에서 받아 CRM 버킷 24시간 · 소유자 화면만), 고른 사진(차당 한 출품 24장, 고른 순서 = 페이지 순서)을 [고른 사진 저장]으로 수집기에 원본 저장(`photos.extract`), ③ [요청]은 그 고름의 요청 번호로 — STUDIO 0.3.0 고객 페이지는 승인 때 번호판 · VIN 라벨 확인 체크, 고객 전용 주소, 거래 종료 + 보관 일수(기본 15)에 삭제. v1.45(§3 D37): 고객 사진 페이지는 전용 주소의 [사진 페이지 승인](VM 보관 승인키 — FR-6.52)으로도 배포하고, 배포되면 T11 초안을 저절로 발송 승인에 올린다(FR-6.55) | P1 | §3 D27 · D28 · D29 · D37 · Q104 · Q105 · Q124 · Q125 |
| FR-6.26 | AAA 인쿼리 마킹 · 고객별 추적(§3 D31, v1.38): 문의에서 나온 차량 제시가 승인되면(받는 사람에 문의한 고객이 있을 때) 그 차들을, 화면 문의·검색 결과에서 고른 차를 수집기에 마킹하고(MQ `/studio` `mark.set` — CRM 문의 id · 고객 id · 수집기 출품 키만, 이름 · 연락처 없음), 수집기의 답(`mark.result` · `mark.state`)과 추적 소식(`track.event` — 재출품 · 시작가 변경 · 결과 · 다른 경매장 동시 출품 · 14일 재출품 없음)을 저장해 대화 탭 고객 정보의 'AAA 추적'에 보인다(`state/marks.json` — 출품 키 없음, 낙찰가는 내부 확인용). 고객의 거래가 모두 끝나면 그 전의 마킹을 끝내고(`mark.clear`), 화면 [추적 끝](늘 보냄) · [추적 새로 고침]. 못 보낸 요청은 1분 뒤, 답이 없거나 수집기 처리 오류인 요청은 30분 뒤 · 그 뒤 6시간마다 2일까지 다시 — 추적 끝은 더 나중의 추적 시작 뒤에 보내지 않음, MQ 가 거절하면 10분 쉼 | P1 | §3 D31 · Q158 |
| FR-6.27 | 메시지 단계(§3 D32, v1.40): 대화 메시지마다 거래 단계 0 · 1~13 을 Claude(회사 계정 · 가린 글만)가 읽고, 담당자가 화면에서 고친 값을 따로 남긴다(학습 자료). 어떤 값도 거래를 바꾸지 않는다 — 진행 중 거래보다 위의 단계는 G9 어시스트의 제안. 실시간 하루 상한 · 지난 메시지는 Message Batches · 학습 자료는 VM 안 JSONL(root 0600) |
| FR-6.28 | 거래 13단계와 ERP 단계 사실(§3 D32, v1.40): 인쿼리 1~3 · 계약 4~9 · 물류 10~13. 이어진 ERP 계약의 미러가 보여 주는 단계(5 · 7 · 8 · 9 · 10 · 11 · 12 · 13)를 거래 상세에 보이고 거래보다 위의 첫 사실을 제안한다(물류는 완납 뒤). ERP 피드는 `erp-feed/0.2` |
| FR-6.29 | 대화의 인쿼리 진행(§3 D32, v1.40): 문의마다 1 인쿼리 → 2 탐색 → 3 제시 줄 — [탐색]은 AAA MQ 검색을 그 문의의 검색으로 저장하고, [차량 제시]는 저장한 검색의 추천 차(1~20대)만 채널 · 동의 확인 뒤 발송 승인 대기로 만든다. 문의·검색 탭은 같은 내역을 읽기만 한다 |
| FR-6.30 | 임의 검색 이력 · 검색 사진(§3 D32, v1.40): 임의 검색은 할 때마다(실패도) 90일 · 200건 이력으로 남고 다시 열 수 있다. 검색 결과의 [사진 보기]는 수집기 썸네일(보기용 작업 — 고객 없음, 하루 120건)을 내부 확인용으로만 보인다 |
| FR-6.31 | 전용 주소 · Google 로그인(§3 D33, v1.41): https://g9-crm.web.app 에서 등록된 Google 계정으로 로그인하면 Apps Script 와 같은 CRM 화면을 쓴다. 토큰은 VM 이 자료를 읽기 전에 확인하고(서명 · 프로젝트 · 만료 · Google 로그인 · 이메일 확인), 등록되지 않은 · 꺼진 계정에는 자료를 한 줄도 내주지 않는다 |
| FR-6.32 | 역할(§3 D33): 승인자(`APPROVERS` · 표의 approver)는 모든 요청, 직원(staff)은 발송 승인 · 반려를 빼고, 보기 전용(viewer)은 요청 없이 본다 — VM 이 요청마다 강제하고 화면은 단추를 숨긴다. 끈 계정은 다음 요청부터 막힌다. v1.45(§3 D37): [보내기] · [보내기 취소] · [사진 페이지 승인] · 미리보기는 승인자만, 고객이 보낸 사진([사진 보기])은 승인자 · 직원만(보기 전용 제외) |
| FR-6.33 | 설치(§3 D33): `bootstrap.sh` 에 `WEB_MODE=firebase` 를 붙이면 만들기 전에 Firebase · Google 로그인 제공자를 확인하고, 설치 뒤 중계 · 사이트 · 화면 배포 · 확인까지 하며, 운영자가 콘솔에서 할 일(돌아오는 주소 등록)을 등록 여부와 함께 알려 준다. 다음 실행은 그 설정을 기억하고, `WEB_MODE=off` 로 VM 쪽을 닫는다 |
| FR-6.34 | 날짜 없는 탐색(§3 D34 ①, v1.42): 임의 검색에서 AAA 날짜를 비우면, 그리고 대화 [탐색] · 실제 문의의 시험 실행은 X2 출품 창 진행 중 · 예정(30일 — 출품 확정 전체) · 유찰(경매 종료까지) · 차 1대씩을 보내고, norm/ 대신 경로는 오늘 ~ 오늘 + 30일의 대시보드를 모두 읽어 검색 시각으로 판정한다. 진행 중 출품은 조회만(Q67). 결과는 범위(`aaa_scope`)를 보인다. 날짜를 고르면 그날 그대로 — **v1.43(§3 D35): 날 제한 없음(`horizon_days: null`, 요청 시점에 확인할 수 있는 모든 출품) · 진행 중 출품도 예측 낙찰가로 제시(Q168) · 유찰은 회차 마감까지(Q68) · norm/ 대신 경로는 오늘 이후 모든 날짜** |
| FR-6.35 | 탐색번호(§3 D34 ②): 고객 문의마다 INQ-YYMMDD-NNN(KST 신청일자 · 그날 순번)을 붙이고(마이그레이션 `022_inquiry_no` — 기존 문의도 번호, 같은 문의를 다시 저장해도 그대로) 문의 띠 · 문의·검색 · 메시지 로그 · AAA 추적 · 거래 기록에 보인다. 내부 키 `inquiry_id` 는 그대로, 고객 글에는 넣지 않는다. 임의 검색은 번호 없음 — **v1.43(§3 D35): 모양 INQ_YYMMDD-NNN(밑줄, 마이그레이션 `024_inquiry_no_underscore` 가 저장된 번호도)** |
| FR-6.36 | 탐색 대상 · 새 거래(§3 D34 ②): 문의마다 '차종·세대 \| 하위군'을 VM 이 파싱에서 만들어 `inquiries.json`(`target` · AAA 반환 `target_aaa`)에 싣는다. [새 거래]는 고객 문의 하나를 골라(기본: 근거 메시지의 문의 → 진행 중 거래가 없는 가장 새 문의 → 문의 없이) `DEAL_CREATE inquiry_id` 로 만들고 거래에 그때의 탐색 대상을 남긴다. 기록 줄 "INQ-… 새 거래 — 1 인쿼리 '<탐색 대상>' · D-…" — **v1.43(§3 D35): 새 거래는 문의에서만(문의 없으면 [새 거래] 꺼짐 · DEAL_CREATE 거절), '문의 없이' 없음** |
| FR-6.37 | 거래 진행 · 거래 현황(§3 D34 ③ ④): 묶음(인쿼리 · 계약 · 물류)마다 고른 상태의 거래가 있는 단계만 개수와 함께 보이고 묶음 숫자는 그 합, 단계별 보기는 열마다 거래가 있는 단계 소제목 아래 카드. 상태 진행 · 보류 · 완료 · 취소(저장 값 `open` · `hold` · `done` · `cancelled`) + 전체 — 처음 진행, 단추마다 개수, 완료 · 취소는 최근 90일(전체 기간은 `summary.json counts.deals_by_status`), 모든 카드에 상태 칩. 보류는 자동 · 제안 이동 없음(ERP 단계 제안 포함) — **v1.43(§3 D35): 보류 · 취소는 손으로만(취소 거래도 손으로 옮길 수 있음, 상태 그대로)** |
| FR-6.38 | 검색 결과의 사진 참조(§3 D34 ⑥): 사람이 실행한 검색(INQUIRY_TEST · INQUIRY_SEARCH)의 보이는 결과마다 X5 `/x5/thumbs` 로 사진 장수 · 보관 · 추출 · 상태를 확인해 검색과 함께 보관하고(출품 키 · 사진 번호 · 주소 없음) 결과 줄과 [사진 보기]에 못 받은 이유를 보인다. 연결 실패 3번 연속 · 수집기 전체의 거절(401 · 403) · 낮은 수집기(v7.12.18 전)는 나머지를 묻지 않는다 |
| FR-6.39 | 거래 이름 · 번호 사슬(§3 D35 Q171, v1.43): 거래번호(D-####)는 화면 어디에도 보이지 않는다(내부 키 `deal_id` 는 그대로). 거래 이름은 ERP 계약번호(G9_) → ERP 견적번호(PI_) → 탐색번호(INQ_) → 거래 제목. 견적 번호 · 금액은 ERP 에서만(DEAL_EDIT 거절) |
| FR-6.40 | 고객별 ERP 거래(§3 D35 요청 1): 바이어에 연결된 고객의 카드 · 고객 로그에 그 바이어의 ERP 문서(계약 · 입금 전 P/I) 목록 — 번호 · 날짜 · 대수 · 상태 · ERP 단계(가장 높은 사실, 물류는 완납 뒤) · 잡은 거래. 미러는 미판매 차량의 발행된 P/I 도 견적으로 들인다(마이그레이션 `025_erp_pi_docs`) |
| FR-6.41 | ERP 자동 연동(§3 D35 Q165 · Q185): `CRM_ERP_AUTO_STAGE` 가 off 가 아니면 동기화마다 ① 견적번호로 잡은 문서에 계약번호가 생기면 따라가고 ② 연결 안 된 진행 거래를 같은 바이어의 번호 있는 문서 중 그 문의에서 제시한 차와 VIN 끝 6자리가 맞는 것이 하나일 때만 연결하고(종결 · 파기된 문서와 그 문의보다 앞선 날의 문서는 빼고, 같은 문서를 찾는 다른 거래 — ERP 미연결 진행 · 보류 — 가 있으면 잇지 않는다) ③ ERP 문서에 이어진 진행 거래를 ERP 사실대로 앞으로만 옮긴다(`crm:erp`). 보류 · 취소 · 완료는 건드리지 않고, 담당자가 ERP 가 옮긴 단계에서 되돌린 거래는 ERP 가 그보다 높은 단계를 보일 때까지 다시 옮기지 않는다(다른 문서로 다시 이으면 새로 셈). `sudo g9crm erp auto on|off` |
| FR-6.42 | 발송 승인 카드의 경매 상태(§3 D35 Q168 · Q182): 결과 없는 차의 경매일이 오늘이면 '경매 진행 중 (오늘 HH:MM 마감) — 승인 전에 낙찰 여부를 확인하세요', 지났으면 '경매 종료 · 결과 미확인 — 승인 전에 결과를 확인하세요' |
| FR-6.43 | 메신저 가리기 보완(§3 D35 · R19): 외부 LLM 으로 가는 사본에서 카카오톡 ID(kakao · kakaotalk · 카톡 · 카카오톡 라벨 뒤, 'id · 아이디' 포함)와 카카오 링크(`open.kakao.com` · `pf.kakao.com` · `qr.kakao.com`)를 가린다 |
| FR-6.44 | 출품 창 미지원 감지(§3 D36 ②, v1.44): AAA 검색(MQ)의 답에 결과가 있는데 어느 결과에도 `price.listing_state` 가 없으면 그 KST 시(다음 정시)까지 날짜 없는 탐색을 `norm/` 대신 경로로 보내고(차단기와 따로, 빈 답은 받음), `inquiries.json backend.mq.no_window_until` 과 화면에 그 시각을 보인다 |
| FR-6.45 | [탐색]의 `norm/` 저장 · VIS(§3 D36 ② ④): [탐색]과 자동 탐색은 MQ 가 못 하면(설정 없음 · 쉼 · 출품 창 미지원 · 실패) `norm/` 결과(오늘 이후 모든 날, 지금 판정 — 출품 창)를 저장하고(`backend: aaa-norm` · 까닭), 그 결과의 차는 AAA `lot_norm.vis` 의 VIS 를 갖는다. VIN 1~11 과 VIS 는 같은 화면 · 버킷 파일에 함께 두지 않는다 |
| FR-6.46 | 새 문의 자동 탐색(§3 D36 ③): `CRM_AUTO_SEARCH` 가 off 가 아니고 AAA 검색(MQ 또는 `norm/`)이 있으면, 동기화마다 최근 3일 · 저장한 검색이 없는 고객 문의를 2건까지(새것부터) 그 문의의 검색으로 저장한다(actor `crm:auto`, 문의마다 검색 하나). 실패는 10분 뒤 다시 · 모두 3번, 수신 거부 고객은 건너뛴다(`crm_auto_searches`). 아무것도 보내지 않는다 |
| FR-6.47 | 자동 탐색의 화면(§3 D36 ③): 대화의 문의 띠에 '자동 탐색 hh:mm', 저장한 검색의 추천과 다음 할 일(고르기 → [차량 제시] → 발송 승인 → AAA 추적), 저장 전 문의의 대기 · 실패(다시 할 시각 또는 [탐색]) · 건너뜀(까닭), 추적 중인 차마다 가장 최근 추적 사건. 문의·검색 목록 '자동 탐색 · …', 검색 시각 줄에 '자동 탐색' |
| FR-6.48 | 거래 자동 이동의 문의 단위(§3 D36 ③): 문의에서 만든 진행 거래는 그 문의의 저장 검색으로 2(탐색), 그 문의의 제시(또는 문의 없는 제시 · 다른 고객의 문의에서 온 묶음 제시) 승인으로 3(제시)으로 간다. 같은 고객의 다른 문의의 검색 · 제시로는 움직이지 않는다. 그 문의의 검색이 거래보다 먼저여도 탐색으로 가되, 담당자가 인쿼리로 되돌린 뒤에는 그 뒤의 검색만 센다. 문의 없는 거래는 0.12.9 그대로 |
| FR-6.49 | Telegram 발송 기록(§3 D36 ①): 회사 계정(MTProto)이 승인한 메시지를 보내면 그 트랜잭션에서 고객 대화에 줄(echo · CRM · 그 발송)을 쓰고, Business 봇의 echo 는 같은 줄로 합친다. 봇이 받지 못한 발송(10분 넘은 최근 24시간)과 발송 계정 · Business 연결 계정 불일치는 `tg status` · `status` · 화면 요약에 알린다(건수 · 끝 4자리만). Telegram 고객에게도 [차량 제시]를 만든다(발송 켜짐일 때 — 같은 ERP 바이어의 다른 채널 수신 거부는 만들 때 · 승인 때 · 보낼 때 막는다). 최근 결정에 받는 고객 · 발송 상태 · [대화] |
| FR-6.50 | [보내기] 한 번(§3 D37 ①, Q175 ~ Q180): 전용 주소(`via: "web"`)의 승인자 역할 계정만, Telegram 발송이 켜졌을 때 직접 쓴 글 · 바이어 글 · 정형 문구(`MESSAGE_DRAFT` · `BUYER_TG_DRAFT` · `TEMPLATE_DRAFT`)에 `send_now: true` · `shown_sha256`(화면이 보인 글의 UTF-8 SHA-256, 64자 소문자 16진수) · 계좌가 든 글이면 `confirm_account: true` 를 붙여 보낼 수 있다. 웹 API 는 버킷에 쓰기 전에, VM 은 다시 역할을 보고, WhatsApp 고객 · Telegram 발송 꺼짐 · 계좌 체크 없음은 초안을 만들기 전에 거절한다. VM 은 [승인 요청]과 같은 초안을 만든 뒤 VM 이 만든 글의 지문이 `shown_sha256` 과 같을 때만 같은 회차에 `web:<이메일>` · 메모 '바로 보내기 — 전용 주소 로그인'으로 승인한다(관문 그대로). 다르거나 승인이 막히거나 누른 지(요청 `at` — 웹 API 의 시계) 2분이 넘어 VM 이 처리하면 초안은 발송 승인에 남고 요청은 성공으로 끝나 결과 줄에 까닭을 적는다. 정형 문구는 화면과 VM 이 같은 규칙으로 글을 만든다 — ERP 계약 줄은 목록 순서(`erp_vids`), ERP 바이어 이름은 `buyers.json text_name`(VM 의 `nameText`), 지문의 G9 계좌 자리는 `{{g9_bank:<계좌 끝 4자리>}}`(화면은 `templates.json` 의 보인 계좌, VM 은 그 회차에 넣을 계좌). 차량 제시 · Apps Script 화면(Code.gs 도 거절) · 직원 · 보기 전용에는 없다. 지문은 상태 · 답 파일에 나가지 않는다 |
| FR-6.51 | 보내기 전 취소 창(§3 D37 ①, Q178): 모든 Telegram 승인(화면 카드 · [보내기] · 관리 화면 `/approvals`)은 `next_send_at = 승인 + CRM_SEND_DELAY_SECONDS`(기본 30, 0 ~ 600 — 그 밖의 값이면 동기화 · 관리 화면이 시작하지 않음, 0 = 곧바로)로 줄을 서고, 그 사이 승인자의 `DISPATCH_CANCEL {dispatch_id}` 는 아직 보낼 차례인 발송을 `failed` · '보내기 전에 취소함'으로 바꾼다 — 전용 주소의 것은 웹 API 가 받은 자리에서(다리와 같은 확인 · 같은 취소, 요청 줄 `crm_cloud_requests` 를 끝난 것으로 먼저 적고 `requests/<id>.json` · `.done.json` 을 다리와 같은 모양으로 — 다리는 답이 있는 요청을 건너뛰고, 답 파일이 없으면 요청 줄의 답을 씀), 관리 화면 최근 결정의 것, Apps Script 화면의 요청(Code.gs 가 받음 — 화면에는 단추 없음)은 다음 동기화에서. 창이 지난 것(지금 ≥ `next_send_at`) · 발송기가 이미 시도한 것(`send_attempts > 0`) · 보내는 중 · 보낸 것 · 보낼 차례인 Telegram 발송이 아닌 것은 세 길 모두 같은 문구로 거절하고, 이미 취소한 것을 다시 하면 끝난 것으로 답한다. 취소한 발송은 METHOD 4 정밀도 · AAA 자동 마킹 · 거래 자동 '제시' 이동 · ERP 제시 VIN · `tg user` 24시간 실패 건수에서 빠지고, 창 안의 발송은 창이 끝난 뒤 반영한다. 화면 · 관리 화면은 '보낼 차례 (n초)'와 창 안(시도 없음 · 오류 없음)에서만 [보내기 취소](승인자만 — 화면은 전용 주소에서만, 카운트다운이 끝나면 숨김)를 보인다. 화면의 [보내기] 문구는 `customers.json channels.send_delay_seconds` 의 초를 말하고 0 이면 창을 말하지 않는다 |
| FR-6.52 | 사진 페이지 승인(§3 D37 ①, Q181): `STUDIO_APPROVE {web_draft_id, plate_checked: true}` 는 전용 주소(`via: "web"`) · 승인자 역할 · 최근 `CRM_WEB_REAUTH_MINUTES`(기본 30분) 안 Google 로그인(`auth_time` — 지나면 웹 API 가 401 `reauth` 로 거절하고 아무것도 쓰지 않음)만 받는다. 고객 사진 페이지 켜짐 · 고객에게 연결된 고객 페이지 · `ready` 또는 `approve_failed` · 열린 요청 없음 · 미리보기 기간 안 · 사진 1장 이상 · g9-crm-studio 가 3분 안에 알린 키 상태가 '등록됨' · 요청한 계정 = 등록된 STUDIO 멤버일 때만 초안 행에 요청(요청한 주소 · 시각 · 번호판 확인 · 요청 번호 · 진행 단계 `crmApproveRequest`)을 적고, g9-crm-studio 가 5초마다(한 번에 5건) VM 의 키로 `crmApproveDraft` 한다(관리 화면 승인과 같은 길). 다리는 누른 때(요청 `at`)부터 30분이 지나 읽은 요청을 거절하고, 30분 안에 처리되지 않은 요청은 닫는다. 공개 홍보 시안 · Apps Script 화면(Code.gs 도 거절) · 직원은 할 수 없다 |
| FR-6.53 | VM 의 STUDIO 승인키(§3 D37 ①, D27 ⑤ · Q120 변경): `sudo g9crm cred set studio-key` 는 STUDIO 멤버 이메일과 승인키(화면에 안 보임 · 두 번)를 `/srv/g9-crm/.creds/studio-key.env`(root 0600)에 쓰고 g9-crm-studio(`DynamicUser`)만 읽는다 — 인터넷에 열린 웹 API(g9-crm-sync) · 관리 화면은 읽지 않는다. 키가 STUDIO 에서 한 번 거절(`bad-key` · `locked`)되면 다시 등록할 때까지 자동 승인을 모두 멈춘다(STUDIO 의 5회 잠금이 승인자 콘솔까지 막지 않게). 키 · 전체 이메일은 MQ · DB · 버킷 · 로그 · 상태 파일 · 오류 글 · 화면에 없고, 상태는 등록됨(날짜 · 가린 이메일) · 없음 · 막힘 · 읽지 못함만 보인다 |
| FR-6.54 | 사진 페이지 미리보기(§3 D37 ①): 웹 API `POST /api/v1/preview {web_draft_id}` 는 승인자에게만(그 밖 403) 고객에게 연결된 고객 페이지가 `ready` · `approving` · `approve_failed` 이고 기간 안일 때 미리보기 주소(`preview_page_url`, 없으면 `preview_url`)와 만료 시각을 DB 에서 그때 준다(아니면 404 `no_preview`) — 버킷 · 로그에 쓰지 않는다. 화면은 새 탭(`noopener`)으로 연다 |
| FR-6.55 | 배포 뒤 링크 초안(§3 D37 ④ 4-1): `CRM_AUTO_LINK` 가 off 가 아니면 동기화마다 배포된 고객 페이지(배포가 오래된 것부터 한 번에 5페이지)의 요청 고객마다 T11 초안을 `TEMPLATE_DRAFT` 와 같은 관문으로 발송 승인 대기에 올린다(actor `crm:auto`, `draft-autolink-…`, 언어는 ko 고객 ko · 그 밖 en) — 페이지마다 한 번, 보내지 않는다. 직원이 그 고객에게 그 페이지의 링크 초안을 이미 만들었으면(반려 · 취소 아닌 것) 만들지 않는다. 못 만들면(스위치 꺼짐 · T11 사용 중 아님 · 관문 · 이미 있음) 그 까닭을 `web_pages.json` 의 `auto_link` 에 남기고, 뜻밖의 오류는 다음 패스에 모두 3번까지. 같은 페이지 · 고객의 T11 초안이 발송 승인에 있으면 [링크 보내기]를 거절한다(`LINK_DRAFT_PENDING`). 키트 0.12.11 전에 배포된 페이지에는 만들지 않는다 |
| FR-6.56 | 고객 사진 화면 사본(§3 D37 ②): Telegram 작업은 고객이 보낸 사진 · 그림 문서(JPEG · PNG · WebP — 첫 바이트로 판정)를 저장한 뒤 600 KB 이하 사본을 `previews/<메시지>/<n>.json` 에 한 번만 쓰고(사진: 저장된 파일이 600 KB 이하면 그것, 아니면 긴 변 1280 px · 약 450 KB 이하 중 가장 큰 크기 · 그림 문서: 원본 또는 썸네일 — 원본은 머리에 크기가 있고 가로 · 세로 8000 px · 25 Mpx 이하일 때만), `crm_message_previews` 에 적는다. 14일 넘은 메시지는 사본을 만들지 않고, 버킷 · Telegram 일시 오류(연결 · 408 · 429 · 5xx)는 5 · 15 · 45분 뒤 3번까지 다시 한다. 회사 계정이 보낸 첨부 · 스티커 · 영상 · 음성 · PDF 는 사본이 없다. 사본은 14일 뒤 지운다(버킷 수명 규칙 `previews/` 14일 + 작업의 1시간 정리 — 첫 버킷 오류 · 20초에서 멈추고 다음에). 최근 14일 그림 중 사본 없는 것은 작업의 회차마다 뒤에 20건씩 · 20초 안에서 버킷의 원본으로 만든다(Telegram 호출 없음 · 첫 수신 회차를 막지 않음 · 일시 오류에서 멈춤). 사본은 Claude 에 보내지 않고 로그에 그림 · 파일 ID 를 남기지 않는다 |
| FR-6.57 | 첨부 표시 · [사진 보기](§3 D37 ②): `messages.json` 메시지마다 `media`(종류 · 형식 · 크기 · 가린 파일 이름 · 받기 상태 · 사본 있음 — 파일 ID · 해시 · 객체 이름 없음). 말풍선은 캡션과 첨부 띠를 함께 그린다 — 사본 있는 고객 그림은 [사진 보기](누를 때만 Apps Script `getMediaPreview` · 웹 API `media-preview`, 동시에 3건, base64 · 첫 바이트 확인 뒤 `data:` 로만, 큰 보기), 그 밖은 칩(저장됨 · 받는 중 · 20MB 넘음(Telegram 에서 보기) · 실패 · 받지 않음). 전용 주소의 보기 전용 계정은 [사진 보기]가 없고 VM 도 거절한다(403). 썸네일로 만든 사본(`preview_small`)은 타일에 '작은 미리 보기(큰 그림 파일) — 원본은 Telegram 에서'. 대화 목록 마지막 줄 · 고객 로그는 '<종류> · <캡션>'(종류 말은 첨부 종류에만 — 글 · 버튼 · 시스템 메시지에는 없음) |
| FR-6.58 | Telegram 수신 상태(§3 D37 ②): `sudo g9crm status` 의 [Telegram 연결]은 작업 상태 파일의 마지막 수신 시각(KST, 없으면 '아직 없음')을 보이고, 켜진 연결의 허용 계정이 없으면 `!! 허용된 Telegram 회사 계정 연결이 없습니다 — 챗봇 연결 · sudo g9crm tg allow`, 허용한 회사 계정의 연결이 모두 꺼졌으면 `!! 허용한 Telegram 회사 계정의 챗봇 연결이 꺼져 있습니다(n) — 그 계정의 Telegram 앱 › 비즈니스 › 챗봇에서 다시 켜기` 를 보인다. 그 밖의 꺼진 연결(모르는 사람이 공개 봇을 연결했다 끈 것 · 켜진 연결 옆의 옛 연결)은 첫 줄의 '꺼진 연결 n' 정보뿐이다 |
| FR-6.59 | 수신 점검(§3 D37 ②): `sudo g9crm tg status` 는 봇 토큰 · 웹훅 주소 · 웹훅 등록 · 웹훅 전달 · Business Mode · 챗봇 연결 · 연결 켜짐 · 허용 · 보류(지우는 때) · 처리 못 함 · 작업 · 마지막 수신 · 회사 계정 세션 · 대화 범위를 이 차례로 한 줄씩(✓ · !! 와 고치는 명령 · - 확인 못 함 — 한 원인에 !! 하나) 보인다. 건수 · 시각 · 봇 사용자명만 — 고객 것 없음, `--brief` 에는 없음 |
| FR-6.60 | 받지 못한 고객 대화(§3 D37 ②): 회사 계정 세션은 Business 봇이 그 계정에 연결 · 허용돼 있을 때만 30분마다 최근 대화 200개(`messages.GetDialogs`)를 읽어, 마지막 메시지가 받은 것이고 연결(허용) 뒤 · 10분 ~ 24시간 전이며 메시지 로그에 없는 고객 대화(연락처에 저장하지 않은 상대, 또는 ERP 바이어의 연락처 · 진행 · 보류 거래나 30일 안 문의가 있는 CRM 고객인 저장 연락처)를 세고(작업이 아직 넣지 못한 10분 넘은 업데이트가 있으면 세지 않음 — 보류한 모르는 계정 것은 빼고), 건수만 남긴다(`!! Business 봇이 받지 못한 고객 대화 n개 — 챗봇 대화 범위(모든 1:1 대화)를 확인하세요` — status · tg status · tg user · 화면 요약). 대화 id · 이름 · 본문은 남기지 않는다 |
| FR-6.61 | 화면 요약 'Telegram 받기'(§3 D37 ②): `summary.json telegram_receive`(작업 ok · stale · none · 봇 · Business Mode · 웹훅 · 마지막 전달 실패 시각 · Bot API 실패 종류 · 허용 · 대기 · 꺼진 연결 · 연결이 모두 꺼진 허용 계정 · 보류와 그 삭제 일수 · 처리 못 함 · 마지막 수신 · 첨부 실패 · 받지 못한 고객 대화)를 행으로, 문제는 `!!` 와 VM 명령으로 보인다(모든 역할 — 꺼진 연결 · 첨부 실패 건수는 정보). 봇 사용자명 · 웹훅 주소 · 오류 글은 싣지 않는다 |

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
| `headers.schema_version` | `2` (v1.9 — X2 `mode` · 4.2 키, X3 `details` · `group` · `checks`; v1.8 까지 `1`) |
| `headers.release_id` | `vr-6.0.0-e1` (routing key 에도 씀) |
| `headers.embedder_fingerprint` | `sha256:…` |
| `headers.expires_at` | RFC 3339 UTC |
| `headers.payload_sha256` | 본문 무결성 확인용 |
| `headers.traceparent` | W3C trace context |

### 8.1 X1 · 고객 → CRM

| 필드 | 내용 |
| --- | --- |
| `channel` | whatsapp · messenger · instagram · web · memo · document |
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
  "origin": { "system": "crm-agent", "customer_id": "C002", "inquiry_id": "Q0066", "channel": "whatsapp" },
  "profile": "buyer_text",
  "mode": "model",
  "chunks": [
    {
      "chunk_id": "c1",
      "header": { "source": "whatsapp", "date": "2026-10-10", "section": "body", "vin11": null, "lang": "en", "lang_src": "en", "translated": false },
      "tokens": 41,
      "t_block": { "dim": 256, "dtype": "float32", "encoding": "f32le-base64", "data": "…1,368자…" }
    }
  ],
  "c_block": null,
  "blocks_present": ["T"],
  "deadline": { "lane": "interactive", "expires_at": "2026-10-10T07:15:10Z" },
  "filters": {
    "applied_price_max_manwon": 2000, "year_min": 2018, "mileage_max_km": 100000,
    "buyer_preferences": ["침수 이력 없음"], "hard_exclude": "default"
  },
  "params": { "k": 10, "kmin": 5, "beam_b": 20, "rrf_k": 60 },
  "return": { "path": true, "block_scores": true, "comparables": false, "process_trace": false }
}
```

- `t_block.data` 는 float32 little-endian 256개(1,024바이트)의 base64 이며, 576 질의 벡터의 176–431 칸에 그대로 치환됩니다. 왕복 후 값이 비트 단위로 같아야 합니다(AC-15). 디버그 때만 `"encoding": "json"` 과 `"values": [...]` 를 허용합니다. 고객 원문은 들어가지 않습니다(FR-3.1).
- `c_block` 은 FR-2.13 을 켤 때만 보내고 `blocks_present` 에 `C` 를 더합니다. 필드별 코드 목록으로 보내고(질의에 없는 필드는 빼서 마스크), 칸 값은 서버가 만듭니다(§3 R2 M6, 부록 C.2):
  `{ "fields": { "body_type": ["BT_SUV_M"], "fuel_type": ["FU_DSL"] }, "source": { "body_type": "model_dict:쏘렌토", "fuel_type": "token:diesel" } }`
- `applied_price_max_manwon` 2000 은 예산 2,500만원 ÷ 가산 비율 1.25 입니다(FR-3.9). AUTO AUCTION ANALYSIS 는 이 값을 차의 적용 가격 후보(예측 낙찰가·희망가·낙찰가)와 비교해 1차로 거르고, 최종 판정은 CRM 이 합니다(FR-6.9).
- 부정 조건은 `filters.exclude_codes` 로 보냅니다(예 `{ "usage4": ["UH_RENT"], "transmission": ["TR_MT"] }`). C 칸에는 넣지 않습니다.
- 가중치는 보내지 않습니다(FR-3.3).
- (v1.9) 탐색 모드 `mode`(`model` · `spec` · `class` · `anything`)와 `t_side` · `n_block` · `spec` · `anything`, `filters` 의 4.2 키(`scope.generations` · `seats` · `options_required` · `color4` · `accident`)는 [`docs/AAA_SEARCH_CONTRACT.md`](docs/AAA_SEARCH_CONTRACT.md) §2 입니다. `chunks` 는 `model` · `spec` · `anything`(선호)에서 1개 이상, `class` · `anything`(무작위)에서 0개이고, `blocks_present` 는 실제로 보낸 블록만입니다(무작위는 빈 목록).

### 8.3 X3 · AUTO AUCTION ANALYSIS → CRM (SearchResponse)

```json
{
  "request_id": "b2f6c0a4-6a43-4d6e-9d0f-2d5a7d1e9c11",
  "release_id": "vr-6.0.0-e1",
  "codebook": { "version": "6.0.0", "layout_sha256": "7de872234ea9b830…", "space_id": "auction-v5-576" },
  "encoder_version": "enc-2.1.0",
  "warnings": [],
  "observed": { "embedder_fingerprint_match": true, "codebook_version_match": true, "encoder_version_match": true },
  "weights": { "profile": "buyer_text", "source": "prior", "values": { "T": 1.0, "V": 0.0, "C": 0.0, "O": 0.0, "N": 0.0, "S": 0.0 } },
  "results": [
    {
      "rank": 1, "lot_key": "glovis|R1234|V01||5744", "vis": null,
      "score": 0.812, "rrf_score": 0.0164, "block_cos": { "T": 0.812 }, "blocks_used": ["T"],
      "path": { "w": "…", "d": "…", "i": "…", "c": "…", "o": "…" }, "ladder": "D",
      "matched_chunks": ["c1"], "t_centroid_cos": { "I": 0.77, "D": 0.84, "W": 0.61 },
      "details": { "maker": "기아", "name": { "family": "모하비", "gen": "모하비 더 마스터", "trim": "3.0 4WD 마스터즈" }, "first_registration": "2021-02", "year": 2021, "km": 97300,
                   "color": { "raw": null, "group4": null }, "fuel": { "code": "FU_DSL", "label": "디젤" }, "cc": 2959,
                   "transmission": { "code": "TR_AT", "label": "자동" }, "seats": null, "seats_source": null },
      "group": { "node": { "key": "기아|모하비|모하비 더 마스터|디젤|A/T", "label": "모하비 › 모하비 더 마스터 · 디젤 A/T" },
                 "sub": { "key": "drive=4WD&seats=&cc=3.0", "label": "4WD", "values": { "drive": "4WD", "seats": "", "cc": "3.0" } },
                 "clusters": [], "source": "aaa" },
      "checks": {},
      "price": { "status": "거래 가격 없음", "result": "출품 예정", "won_by_us": null, "hammer_manwon": null, "hope_manwon": null, "transaction_manwon": null, "transaction_kind": null, "start_price_manwon": 2330, "estimate_manwon": 2410 }
    }
  ],
  "diagnostics": { "chunks": 1, "candidates": 176, "ladder_share": { "I": 0.13, "D": 0.25, "W": 0.57, "all": 0.05 }, "filters_applied": ["price_max", "year_min", "mileage_max", "hard_exclude"], "latency_ms": { "graph": 0, "hnsw": 0, "rescore": 0 } }
}
```

| 필드 | 공개 범위 |
| --- | --- |
| `details` — 차량 제원 9종(제조사 · 차량명 · 최초등록일 · 연식 · 주행 · 색상 · 연료 · 배기량 · 변속 · 인승) (v1.9) | 고객 전송 가능(Q5, §3 D14) |
| `group.node.label` · `group.sub.label` · `group.clusters[].customer_label` (v1.9) | 고객 전송 가능 — 고객 문구의 묶음 머리말 · 하위군 줄(FR-6.16) |
| `group.node.key` · `group.sub.key` · `group.sub.values` · `group.clusters[].id` · `name` · `group.source` (v1.9) | 내부 전용 — 클러스터 이름에는 고객군 이름 · 낙찰가 구간이 들어갈 수 있음 |
| `lot_key` | 내부 전용 — 승인자 화면의 경매장 · 회차 · 출품번호는 여기서 읽음(v1.9). v1.10: 내부 출품 참조(가격 · X5 경매일 · VIN 없는 lot 조인) |
| `vis` (v1.10) | 차량 식별키 VIS = VIN 10~17자리, VIN 이 없으면 null(차량번호 아님, 형식이 틀리면 응답 거부). 승인자 화면에 보임. 고객에게는 자사 재고(낙찰 · 매입)의 "재고번호"로만(FR-6.17) — 경매 전 · 유찰 출품은 내부 전용 |
| `price` 전부(가격 상태·경매 결과·낙찰가·실거래가·희망가·시작가·예측 낙찰가) | 내부 전용(Q5). CRM 이 §3 D4 로 적용 가격을 골라 제시 가격을 계산(FR-6.7). 희망가·자사 낙찰 여부는 수집기가 확인해 싣는다(Q17, §8.7) |
| `score` · `block_cos` · `path` · `ladder` · `t_centroid_cos` · `diagnostics`(v1.9 `process` 포함) · `weights` · `warnings` · `observed` · `encoder_version` | 내부 전용 |
| `checks` · `options` · `accident` · `c_profile` (v1.9) | 내부 전용 — CRM 의 최종 판정(FR-6.9 · FR-6.13 · FR-2.21)과 승인자 화면에만 씀. v1.10 `accident` = `{evidence, n_min, n_max, outer_min, outer_max, exch, frame, special, repaint_all, flood, judged[{pos, part, rank, class, classes?}], noted, conflict?}`(`frame_es` · `frame_paint` 없앰, §3 D15) |
| `listing` · `facts` · `flags` · `filter_checks` (v1.8) | v1.9 에서 X3 에서 없앰 — `details` · 요청 키 값 · `checks` 로 대체(`Listing` 은 X5 에만) |

### 8.4 X4 · CRM → 고객

| 필드 | 내용 |
| --- | --- |
| 수신자 | 문의 고객 + 같은 고객 profiling cluster 의 유사 멤버(METHOD 3 규칙) |
| 채널 · 언어 | 고객 선호 채널·언어 |
| 차량 목록 | v1.9: 결과별 차량 제원 9종(모르는 칸 생략) + 제시 가격(§3 D4, 1만원 단위 올림), 차종·세대 > 하위군으로 묶고 번호는 한 번(FR-6.16). 타인 낙찰·제시 가격 없는 차는 목록에 없음. 견적 통화가 USD · EUR 이면 환산 가격 + 원화 병기(FR-6.12). X4 `items` = `{lot_key, vis, details, group {node_label, sub_label, cluster_label}, offer_price, currency}` — `Listing`(경매장 · 출품번호 · 경매일)은 없음. v1.10: `vis` 는 자사 재고의 재고번호일 때만, 그 밖은 null(FR-6.17) |
| 승인 | CRM 에서 사람이 승인한 발송만 나감(FR-6.11) |
| 사진 | 승인 뒤 경매장 사진을 붙일 수 있음, 차량번호는 가림(§3 D11) |
| 금지 | 내부 전용 필드 전부 — 시작가·낙찰가 원값·실거래가·가격 상태·예측 시세, 점수·경로·플래그·가중치(Q5). v1.9: 경매장 · 출품번호 · 경매일, 클러스터 이름(소유자가 정한 `customer_label` 만 보임), 판정 · 미확인 사유, 모드 근거. v1.10: 경매 전 · 유찰 출품의 VIS(자사 재고의 재고번호만 보임) |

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
| `ENCODER_VERSION_DIFF` (v1.3) | 응답의 `encoder_version` 이 활성 release 매니페스트와 다름(예: enc-2.1.0 → enc-2.2.0) — 탐색은 그대로 함 | 기록, 새 매니페스트 발행 여부 확인. lot 벡터가 바뀐 변경이면 새 release 병행 운영(§3 R2 M7) |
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
  "encoder": { "version": "enc-2.1.0", "image": "registry.internal/aaa-encoder@sha256:…" },
  "embedder": {
    "model_id": "Snowflake/snowflake-arctic-embed-l-v2.0",
    "files": [
      { "path": "onnx/model_int8.onnx", "sha256": "…" },
      { "path": "tokenizer.json", "sha256": "…" },
      { "path": "tokenizer_config.json", "sha256": "…" },
      { "path": "special_tokens_map.json", "sha256": "…" }
    ],
    "image": "registry.internal/aaa-encoder@sha256:…(인코더 이미지와 같음)",
    "package": { "name": "g9_encoder", "language": "python", "version": "enc-2.1.0", "lockfile_sha256": "…(venv 의존성 잠금)" },
    "runtime": { "python": "3.…", "onnxruntime": "…", "provider": "cpu", "graph_optimization": "…", "intra_op_threads": 1 },
    "tokenizer": { "library": "tokenizers", "version": "…", "max_length": 512, "truncation": "right" },
    "host": { "machine_family": "…", "cpu_isa": "…" },
    "text_normalization": "none",
    "prefix": { "document": "", "query": "query: " },
    "pooling": { "where": "onnx_graph", "output": "sentence_embedding", "kind": "cls" },
    "projection": { "mrl_dim": 256, "then": "l2" },
    "inference_mode": { "document": { "batch_size": 32, "padding": true }, "query": { "batch_size": 1, "padding": false } }
  },
  "embedder_fingerprint": "sha256:…",
  "golden_set": { "id": "golden-6.0.0-e1", "sha256": "…", "sentences": 500, "startup_sample": 32, "periodic_hours": 6, "min_cosine": 0.999, "cache": "bypass", "document_batches": [1, 32] },
  "routing": { "routing_key": "search.text.vr-6.0.0-e1", "space_id": "auction-v5-576" },
  "observe_only": ["embedder_fingerprint", "codebook.version", "codebook.layout_sha256", "encoder.version"],
  "signature": { "alg": "ECDSA_P256_SHA256", "key_id": "…(인코더 서명 키)", "value": "base64:…" }
}
```

- 토크나이저 파일 목록은 모델 저장소의 실제 파일로 확정합니다. 값이 `…` 인 칸은 인코더 담당이 첫 발행 때 채웁니다(Q2).
- v1.4: 임베더 칸은 enc-2.1.0 의 실제 설정입니다(§3 D8) — 정규화 없음, 풀링은 ONNX 그래프 안, 문서는 배치 32·패딩. `golden_set.cache: "bypass"` 는 문장 해시 캐시를 거치지 않고 실제로 임베딩한다는 뜻이고, `document_batches` 는 같은 문장을 비교할 배치 크기입니다.
- `signature.value` 는 `signature` 칸을 뺀 매니페스트 정규 JSON 에 대한 서명입니다. 알고리즘·키 보관 방식(예: 클라우드 KMS 비대칭 키)은 인코더 담당이 정하고, CRM 은 그 공개키를 설정에 고정해 둡니다.
- `observe_only` 칸은 요청과 비교만 하고 거부에 쓰지 않습니다(§3 R4).
- `encoder` 는 lot 벡터를 만든 인코더 버전입니다(v1.3, 현재 enc-2.1.0 — §3 D7). 임베더(`embedder`)와 따로 둡니다: 임베더가 같아도 인코더의 문서 쪽 처리가 바뀌면 lot 벡터가 바뀝니다(§3 R2 V8).
- `max_length` 512 는 청크 상한(FR-2.4)에 맞춘 제안값이며, 인코더의 lot 문장 설정과 같아야 합니다.

### 8.7 수집기 데이터 요구 (Q17)

희망가와 자사 낙찰 여부는 수집기가 확인할 수 있습니다(Q17). 수집기 → 인코더 → 정규화 원장 → X3 로 아래 값을 싣습니다. 벡터 배치(576)와는 상관없는 원장 칸이므로 공간은 바뀌지 않습니다. v1.4: enc-2.1.0 에 실제로 있는 칸은 아래 표의 마지막 열입니다(Q22 ④, §3 D8).

| X3 `price` 칸 | 뜻 | 수집 출처 | 쓰는 곳 | enc-2.1.0 (Q22 ④) |
| --- | --- | --- | --- | --- |
| `status` | 가격 상태: 낙찰가 · 실거래가 · 거래 가격 없음 | 인코더 | 차량 상태 판정(§3 D4) | 있음 — 이 셋뿐, 자사 낙찰 구분 없음 |
| `result` | 경매 결과(출품 예정 · 낙찰 · 유찰 · 취소 등) | 경매장 결과 | 차량 상태 판정(§3 D4) | 있음 |
| `won_by_us` | 자사 낙찰 여부(낙찰일 때만 true/false) | 수집기가 확인하는 자사 낙찰 목록 | 자사 낙찰 ↔ 타인 낙찰 | **없음 — P1 전 추가** |
| `hammer_manwon` | 낙찰가 | 경매장 결과 | 자사 낙찰의 적용 가격 | 있음 |
| `hope_manwon` | 희망가(유찰 차) — 수집기 원장과 같은 이름 | 수집기(KOLON 후상담 희망가 · 오토벨 상세 희망가) | 유찰의 적용 가격 | 있음 — 수집기 v7.11.6 부터 |
| `transaction_manwon` · `transaction_kind` | 실거래가와 종류(`매입` · `판매`) | 매입·판매 기록 | 자사 매입의 적용 가격 / 판매 완료 제외 | **없음** — 코드북 `price.transaction` 자리만 있고 항상 빈 값. P1 전 추가 |
| `estimate_manwon` | 예측 낙찰가(v6 시세 추정) | 인코더 | 경매 전의 적용 가격 | 있음 |

### 8.8 문자열 번역 — MCP + RabbitMQ (FR-2.20)

> **잠재 기능 (v1.2, Q20.1).** 아래는 구현 계획입니다. 현재 제작 대상이 아니며, 계약 타입(`TranslateRequest` · `TranslateReply`)만 `@crm/contracts` 에 자리를 잡아 두었습니다.

| 항목 | 내용 |
| --- | --- |
| 큐 | vhost `/crm` (AUTO AUCTION ANALYSIS 계정 접근 불가) · 교환기 `crm.llm` · routing key `translate.v1` → `crm.llm.translate` → 번역 worker. 응답은 `crm.llm.translate.reply` (`correlation_id` = `request_id`) |
| 요청 | `{ request_id, inquiry_id, lang_src, text }` — `text` 는 개인정보를 지운 사본(FR-2.1) |
| 응답 | `{ request_id, lang: "en", text, glossary_hits: [...], model, warnings }` |
| 번역 worker | Claude API(회사 현재 계정, 계정 고정 — FR-2.14)를 부르고, **로컬 MCP 클라이언트**로 VPC 안의 용어집 MCP 서버(코드북 영문·수출명 별칭 사전, 모델명, C 코드)를 도구로 붙여 차종·모델명을 일관되게 옮김 |
| 쓰지 않는 방식 | Claude API 의 MCP 커넥터(Anthropic 쪽에서 원격 MCP 서버를 직접 부르는 기능)는 용어집 서버를 인터넷에 열어야 하므로 쓰지 않음 |
| 보관 | CRM 원장에 원문·번역문을 함께 둠. X2 청크 머리말에 `lang_src`·`translated` |

### 8.9 X1 · WhatsApp 웹훅 → CRM (v1.8, 구현)

Meta Cloud API 웹훅을 받아 CRM 원장(`crm_messages`)에 넣는 계약입니다. `@crm/contracts` `whatsapp.ts` 의 zod 스키마(JSON Schema `Wa*`)는 관대하게 읽습니다: 모르는 칸은 버리고, 모르는 메시지 유형은 유형 이름만 남기고, `contacts[]` · `messages[]` · `wa_id` 가 없어도(BSUID 만 있는 사용자) 받습니다.

| 칸 | 쓰는 곳 |
| --- | --- |
| `object` = `whatsapp_business_account`, `entry[].id` | WABA 확인(`WA_WABA_ID`) |
| `changes[].field` | `messages`(고객 메시지 · 상태) · `smb_message_echoes`(공존 echo) · `history`(공존 이력) |
| `value.metadata.phone_number_id` | 번호 확인(`WA_PHONE_NUMBER_ID`) |
| `value.contacts[]` `{ profile.name, wa_id, user_id }` | 고객 카드 · 식별자(wa_id · BSUID) |
| `value.messages[]` `{ id(wamid), from, from_user_id, timestamp, type, text · image · video · document · audio · interactive · button · location · contacts · reaction · system, context, errors }` | 메시지 로그 한 행(첨부는 메타데이터만), 분류, 창, 문의 묶음, 동의 버튼, BSUID 변경(system) |
| `value.statuses[]` `{ id, status, timestamp, recipient_id, recipient_user_id, errors, pricing }` | `crm_wa_status_events`(번호 없이), 보낸 메시지 상태 순위 |
| `value.message_echoes[]` | 방향 `echo`, 창 없음 |
| `value.history[]` | 출처 `history`, 원래 시각, 처리 완료, 문의 · 창 없음 |

`X-Hub-Signature-256` 은 받은 원본 바이트의 HMAC-SHA256(앱 시크릿)이고, 수신함에는 원본 바이트를 그대로 둡니다(보관 `WA_INBOX_RETENTION_DAYS`). 고객 원문 · 번호 · 이름은 CRM DB 에만 있고 MQ 에는 `inquiry_id` 만 갑니다(FR-1.4).

### 8.10 계약 제안 (v1.8) — v1.9 에서 `docs/AAA_SEARCH_CONTRACT.md` 로 대체

> **v1.9 — 대체됨.** 사용자 정의 · 4.2 키(§3 D14)에 맞춘 [`docs/AAA_SEARCH_CONTRACT.md`](docs/AAA_SEARCH_CONTRACT.md)(한국어, AUTO AUCTION ANALYSIS 담당용)가 이 제안을 대신합니다. 바뀐 것: `accident.policy` 는 사용자 판정 키(`any` · `no_judgment` · `paint_max {n, op, strict}` · `frame_accident` · `frame_clean`, + `frame_counts_paint` — v1.10 에서 없앰)로, X3 `facts` · `filter_checks` 는 `details` · `group` · `options` · `accident` · `c_profile` · `checks` 로 바뀌고 `listing` · `flags` 는 X3 에서 빠집니다. 새 칸: X2 `mode` · `scope.generations` · `spec` · `n_block` · `anything` · `t_side` · `return.process_trace`, X3 `diagnostics.process`, 봉투 `schema_version` "2". 아래는 v1.8 기록입니다.

> **합의 전 제안입니다.** CRM 은 아래 칸을 이미 보내고(X2) 받으면 씁니다(X3). AUTO AUCTION ANALYSIS 가 받아들이기 전까지 운영 X3 에는 `facts` 가 없고, CRM 은 C 코드만 X5 576 벡터에서 읽으며 나머지 조건은 모두 "미확인"으로 승인자에게 보냅니다(Q25). 시험 X3 대역(`TrialSearchClient`)은 같은 규칙을 그대로 구현합니다.

**X2 `filters` 에 더하는 칸 (FR-4.10).**

```json
"filters": {
  "applied_price_max_manwon": 2400, "year_min": 2020, "mileage_max_km": 57500,
  "buyer_preferences": ["침수 이력 없음"],
  "exclude_codes": { "transmission": ["TR_MT"], "color4": ["CG_WHITE"] },
  "scope": { "families": ["sorento"], "makers": ["kia"], "classes": ["suv"], "on_unknown": "exclude" },
  "seats": { "values": [7], "on_unknown": "review" },
  "options_required": [{ "any_of": ["OP_SUNROOF", "OP_PANORAMA"], "on_unknown": "review" }],
  "color4": { "any_of": ["CG_BLACK"], "on_unknown": "review" },
  "accident": { "policy": "paint_max", "n": 2, "flood_free": true, "on_unknown": "review" }
},
"c_block": { "fields": { "color4": ["CG_BLACK", "CG_GRAYSILVER"] }, "source": { "color4": "token:검정|회색" }, "unknown_credit": 0.5 },
"o_block": { "groups": [{ "any_of": ["OP_SMART_KEY"] }, { "any_of": ["OP_NAVI"] }], "unknown_credit": 0.5 },
"profile": "search", "blocks_present": ["T", "C", "O"]
```

| 칸 | 뜻 | AUTO AUCTION ANALYSIS 쪽 처리 (제안) |
| --- | --- | --- |
| `scope` | 차종 범위(FR-6.13). 차종 = CRM 정식 이름(가족 이름은 포함되는 하위 차종까지 펼친 목록), 제조사 = CRM 정식 이름, 차급 = `suv` · `sedan` · `light` · `truck` · `van` · `coupe` | 순위 전에 적용, 모르는 값은 범위 밖(`on_unknown: exclude`). 차종 이름 대응은 별칭 출처 하나로 맞추거나 일치 시험(방법론 P13) |
| `seats` | 인승 `values` 중 하나 또는 `min` ~ `max`(2~45) | 실패는 빼고 모름은 `on_unknown` 대로 |
| `options_required` | 필수 옵션 묶음 — 묶음의 코드 중 하나 | **관측된** 옵션(`o_final`)만 셈, 추정 옵션 불가 |
| `color4` · `exclude_codes.color4` | 단독 색상군 · 제외 색상군 | 색상 원문(`facts.color.raw`) 보존, 블랙펄 → 흰색 오분류 수정 |
| `accident` | `policy` ∈ `any` · `no_accident` · `no_paint` · `paint_max` · `panels_max` · `legal_no_accident` · `exchange_max`, `n` = 판수, `flood_free` | §3 D13 기본값과 같은 판정. 도장 판수는 도장을 기록하는 양식에서만 통과. 자유 문장 `buyer_preferences: ["사고 이력 없음"]` 대신 |
| `c_block.unknown_credit` · `o_block` | 부분 C · O: 요청 칸의 코드북 가중 합의, OR 목록은 any-of, lot 이 모르는 칸은 0.5 | 채점기 변경(FR-4.8 확장) |

**X3 결과에 더하는 칸 (FR-5.6, 내부 전용).**

```json
"facts": {
  "c": { "body_type": ["BT_SUV_M"], "vehicle_kind": ["VK_PASS"], "fuel_type": ["FU_DSL"], "transmission": ["TR_AT"], "color4": ["CG_BLACK"] },
  "family": "쏘렌토", "maker_code": "KIA", "seats": 7,
  "options": { "coverage": true, "present": ["OP_SUNROOF", "OP_NAVI"], "imputed": ["OP_SMART_KEY"] },
  "color": { "group4": "CG_BLACK", "raw": "오로라블랙펄" },
  "accident": { "grade": 0, "coarse": false, "grade_min": 0, "grade_max": 0, "legal": false, "frame_now": false, "painted_outer": 1, "replaced_outer": 0, "panels_outer": 1, "paint_recorded": true, "repaint_all": false, "special_known": true, "flood": false }
},
"filter_checks": { "seats": "pass", "accident": "unknown" }
```

- X3 `listing` 에 `generation` · `trim`(수집기의 세대 · 트림 이름, 고객 전송 가능한 차량 정보)을 더해 주기를 제안합니다: 공유 차종(X시리즈 · 체로키 · 렉스턴 · 코란도 …)에서 하위 차종을 정합니다(FR-6.13). 없으면 CRM 은 가족 이름으로 둡니다.
- `facts` 의 칸이 없으면 "모름"이지 "없음"이 아닙니다. `options.coverage` 가 true 일 때만 목록에 없는 옵션이 "없음"입니다.
- `accident.grade_min` · `grade_max` 는 목록 등급이면 범위(무사고 [0, 2] · 단순교환 [3, 4] · 골격 [5, 8]), 상세 기록이면 한 값입니다. 외판 판수는 부위별 기록(`pos`)이 있을 때만.
- 함께 요청: 동점 순서 (−점수, `lot_key`)와 후보 조회 `ORDER BY lot_key`, `score` = 유사도(RRF 는 `rrf_score`), 질의 청크 배치 1 · 스레드 고정(방법론 §1.2 P4 · P6 · P7 · P11), 매니페스트 `quality.score_gate`(방법론 §10.5).

### 8.11 CRM 화면 계약 — 버킷 상태 파일 · 화면 요청 · 웹 API 에 키트 0.12.11 이 더한 것 (v1.45)

버킷 형식 1(§3 D16)과 전용 주소 웹 API(§3 D33)에 키트 0.12.11(§3 D37)이 더한 칸입니다. 앞 판의 칸은 그대로이고, 0.12.11 전의 VM 이 쓴 파일에는 새 칸이 없습니다 — 화면은 없으면 그 부분을 그리지 않습니다.

| 곳 | 칸 · 이름 | 내용 |
| --- | --- | --- |
| `state/messages.json` | 메시지마다 `media: [{idx, kind, mime_type, size, filename_redacted, state, preview, preview_small}] \| null` | 첨부 — 파일 이름은 본문과 같은 가리기(`redactForLabeling` + 고객 이름), `state` = 받기 상태(`stored` · `pending` · `too_large` · `failed` · `skipped`, WhatsApp · 가져온 대화는 null), `size` = 저장된 바이트(없으면 보낸 앱이 밝힌 크기), `preview` = 화면 사본 있음, `preview_small` = 그 사본이 큰 그림 파일의 Telegram 썸네일(320 px 이하)뿐. 파일 ID · Meta media id · sha256 · 객체 이름 · 경로 없음 |
| `state/summary.json` | `telegram_receive {worker, worker_at, bot_ok, business_mode, webhook, webhook_error_at, api_error, connections:{allowed, pending, disabled, allowed_off}, held, held_days, parked, last_update_at, media_failed, missed_chats}` | Telegram 받기 상태 — `worker` ok · stale · none(`worker_at` 은 stale 일 때만), `webhook` ok · none · other · null, `webhook_error_at` 은 그 뒤 받은 업데이트가 없을 때만, `api_error` 는 종류만(AUTH · NETWORK · RATE …), `connections.allowed_off` = 켜진 연결이 하나도 없는 허용 계정(화면의 `!!` — `disabled` 는 정보), `held_days` = 작업의 `TG_HELD_DAYS`(모르면 null), `media_failed` 는 모든 기간의 건수(정보), 나머지는 시각 · 건수. 봇 사용자명 · 웹훅 주소 · Telegram 오류 글 · 고객 것 없음. 작업 상태 파일(`CRM_TG_STATUS_FILE`, 없으면 `/run/g9-crm-tg-worker/status.json`)과 DB 에서 |
| `state/approvals.json` · `state/customers.json` | `recent_decided[].send_at` · `dispatches[].send_at` | 취소 창의 끝 — 보낼 차례(`queued`)이고 발송기가 시도하지 않은(시도 0 · 오류 없음) 승인 Telegram 발송의 `next_send_at`(그 밖 null — 다시 시도의 시각은 창이 아님) — 화면의 '보낼 차례 (n초)' · [보내기 취소]. 지문(`screen_sha256`)은 상태 · 답 파일에 나가지 않음 |
| `state/customers.json` | `channels.send_delay_seconds` | 이 VM 의 취소 창(`CRM_SEND_DELAY_SECONDS`, 0 ~ 600 — 0 = 없음, 0.12.11 검토 전 VM 은 없음 → 0) — 화면의 [보내기] 문구 · [보내기 취소] |
| `state/buyers.json` | 바이어마다 `text_name: string \| null` | VM 이 {{buyer_name}} 에 넣는 ERP 바이어 이름(`messages/templates.ts nameText` — 한 줄 · 공백 하나 · 80자, 자리표시 이름 · `{{` 가 든 것은 null → VM 은 고객 자신의 이름) — 정형 문구 미리 보기 |
| `state/web_pages.json` | 최상위 `studio_approve: {available, off, key}` | 지금 [사진 페이지 승인]이 되는지, 안 되면 까닭(고객 페이지 꺼짐 · g9-crm-studio 소식 없음 · 키 없음 · 막힘 · 웹 함수 없음), `key` = `registered` · `missing` · `blocked` · null. 계정은 요청 때 VM 이 다시 봄 |
| `state/web_pages.json` | 페이지마다 `approve_requested_at` · `approve_error` · `auto_link: {state: drafted \| skipped, reason} \| null` · `link_pending` | 열린 승인 요청(화면 '승인 중') · 시안이 승인 대기인데 지난 요청이 안 된 까닭 · 배포 뒤 링크 초안의 결과 · T11 초안이 발송 승인에 있는 고객 id. `steps` 에 `crmApproveRequest`('전용 주소 승인 요청')가 올 수 있음. 미리보기 주소 · 승인자 · 키는 여전히 없음 |
| `requests/<id>.json` | 새 종류 `DISPATCH_CANCEL {dispatch_id}` | 보낼 차례인 Telegram 발송을 보내기 전에 멈춤 — 승인자만(전용 주소는 역할 — 웹 API 가 받은 자리에서 취소하고 요청 줄 `crm_cloud_requests`(`claimed_by = web-api`)와 답 `requests/<id>.done.json` 까지 씀, Apps Script 는 `CRM_CLOUD_APPROVERS` — 화면에 단추는 없고 Code.gs 는 받음). 창이 지난 것 · 발송기가 시도한 것은 거절 |
| `requests/<id>.json` | 새 종류 `STUDIO_APPROVE {web_draft_id(32자 16진수), plate_checked: true}` | 고객 사진 페이지 승인 — 전용 주소의 승인자만, 최근 30분 안 Google 로그인(Code.gs 와 VM 이 Apps Script 길을 거절), 누른 때(`at`)부터 30분 안에 다리가 읽은 것만 |
| `requests/<id>.json` | `MESSAGE_DRAFT` · `BUYER_TG_DRAFT` · `TEMPLATE_DRAFT` 에 `send_now?: true` · `shown_sha256?`(64자 소문자 16진수) · `confirm_account?: true` | [보내기] — 전용 주소의 승인자만(Code.gs 는 `send_now` 를 거절). `shown_sha256` 은 화면에 보인 글(VM 이 넣는 자리는 `{{slot}}` 그대로, G9 계좌 자리는 `{{g9_bank:<계좌 끝 4자리>}}`)의 지문, 누른 지 2분 넘어 VM 이 읽으면 승인하지 않음. 전용 주소의 요청 `actor` 는 `web:<이메일>`(0.12.10 까지 `apps-script:`) |
| `requests/<id>.done.json` | `result` | [보내기]가 바로 보내지 못한 까닭(한국어 한 줄 — 초안은 발송 승인에서 기다림, 요청은 `ok: true`). 바로 보냈으면 없음 |
| 웹 API | `POST /api/v1/preview {web_draft_id}` → `{url, expires_at}` | 승인자만(그 밖 403 '미리보기는 승인자만 엽니다'), 고객에게 연결된 고객 페이지 · `ready` · `approving` · `approve_failed` · 기간 안이 아니면 404 `no_preview` — 주소는 DB 에서 그때(`preview_page_url`, 없으면 `preview_url`), 버킷 · 로그에 없음. Apps Script 에는 없음 |
| 웹 API | `POST /api/v1/media-preview {message_id, idx}` → 사본 JSON 글 그대로(없으면 null) | `^M-[0-9a-f]{16}$` · 0 ~ 9 검사(400 '메시지 번호 오류' · '첨부 번호 오류'), 보기 전용 403 '보기 전용 계정은 고객이 보낸 사진을 볼 수 없습니다', 승인자 · 직원만. Apps Script 는 같은 검사 · 같은 문구의 `getMediaPreview(messageId, idx)` |
| 웹 API | `me` 의 `reauth_minutes` · `STUDIO_APPROVE` 의 401 `{error:{code:"reauth", message}}` | `CRM_WEB_REAUTH_MINUTES`(5 ~ 240, 기본 30) — 토큰의 `auth_time` 이 그보다 오래면 역할 확인 뒤 401, 버킷에 아무것도 쓰지 않음. 직원의 `DISPATCH_CANCEL` · [보내기]는 버킷에 쓰기 전에 403 '발송 승인 · 반려는 승인자만 할 수 있습니다', `STUDIO_APPROVE` 는 '사진 페이지 승인은 승인자만 할 수 있습니다' |
| 버킷 | `previews/<message_id>/<idx>.json` = `{"v":1, message_id, idx, mime, w, h, data}` | VM(tg-worker)만 씀 — 한 번만(`ifGenerationMatch=0`) · 600,000바이트 이하 · JPEG · PNG · WebP(첫 바이트로 판정) · 고객 메시지만, 버킷 수명 규칙 14일(+ VM 1시간마다) |

## 9. 비기능 요구사항

| 영역 | 요구사항 |
| --- | --- |
| 보안·개인정보 | 외부 임베딩 API 금지(egress 차단). 고객 원문은 AUTO AUCTION ANALYSIS·MQ 로 미전송. CRM VM 의 외부 egress 목적지(v1.32 — 키트 0.12.0 기준, Cloud NAT 경유, 이 목록은 방화벽이 강제하지 않음: 키트 규칙은 들어오는 쪽만)는 Anthropic API(회사 현재 계정, Q3 — 보내기 전에 개인정보를 지움) · Meta Graph API(키트 0.8.0 연결 · 동기화 · 구독) · Telegram Bot API `api.telegram.org`(0.9.0 수신) · Telegram MTProto 데이터 센터(0.10.0 회사 계정 세션 `g9-crm-tg-user`) · Google Drive API · IAM Credentials(0.10.0 ERP 일 마감 원장) · Cloud Storage(버킷 다리 · AAA `norm/` 시험 대역) · G9 웹 플랫폼 함수 주소(`CRM_WEB_FUNCTIONS_URL` 하나 — v1.30 전송 X6 §3 D26: 서명한 요청으로 공개 게시를 받아 오고 결과는 건수만 보냄, 고객 데이터 없음 · v1.31 전송 X7 §3 D27: 같은 주소의 `crmApproveDraft` 에 승인자 이메일 + 승인키를 한 번)이고, 설치 때만 apt · nodejs.org. MQ(`/vector` · `/crm` · `/studio`, 5671)와 X5 는 VPC 안. 차량번호·소유자 정보 미전송, VIN 은 1~11 자리만, 로그에 원문 저장 금지(해시만), 등급 "내부 매입 검토용" 필드와 가격(시작가·낙찰가)의 고객 노출 금지(Q5). 매니페스트는 서명 확인 후에만 적용(Q2). 관리 화면은 루프백 전용·Host 확인·CSRF 토큰·변경 이력(FR-6.8) |
| 재현성 | 요청·응답에 `release_id`·코드북 버전·layout_sha256·공간 ID·임베더 지문·가중치 출처를 남긴다. 임베딩 모델·T 투영 방식이 바뀌면 lot 전량 재계산 대상이므로 새 release 의 새 공간을 병행 운영한 뒤 전환한다(§3 R2 M7, 거버넌스 reindex_trigger) |
| 정합성 | 같은 입력 → 같은 순위(RRF 포함 결정적). 질의 T 와 lot T 는 같은 서명된 매니페스트·같은 TypeScript 이미지·배치 1·같은 VM 기종의 임베더(§3 R2·R5) |
| 자원 | CRM 임베더는 모델 파일 약 570MB(규격 §3)를 싣는다. 실행 메모리·CPU 는 P0 에서 측정해 기록 |
| 성능(제안 — 측정 후 확정) | 단문 질의 종단 p95 ≤ 2초, 10청크 문서 ≤ 10초, 임베딩 캐시 적중 시 임베딩 생략 |
| 가용성 | 탐색 장애 동안 요청은 MQ 큐와 CRM outbox 에 남고 복구 후 처리된다(유실 0, AC-12). 버전 차이는 요청을 실패시키지 않는다(§3 R4) — 임베더 문제는 기동·주기 자가 시험이 잡아 직전 정상 release 로 되돌린다. 브로커는 공통 인프라 전용 VM(Q8), P0~P3 1대 + 스냅샷, P4 3대 클러스터·quorum queue. CRM 자체 검색(샘플 공간)은 내부 참고용으로만 |
| 전송 | X2·X3 은 VPC 내부 공통 인프라 전용 RabbitMQ(TLS 5671, 최소 권한 계정), 메시지 상한 256KB, 브로커 메시지·DLQ 보관 7일(제안), 본문 로그 금지(§3 R3) |
| 관측 | 요청 수·실패율·지연·결과 0건 비율·사다리 단계 비율·`warnings` 종류별 횟수(지문·코드북 차이, 모르는 코드)·`NO_ROUTE` 자동 복구 횟수·자동 되돌림 횟수·기동·주기 자가 시험 결과·골든 코사인 최솟값·서명 검증 실패 횟수·release 별 요청 비율·큐 길이·DLQ 건수·`EXPIRED` 비율·Claude 파싱 호출·실패 수를 대시보드로 |

## 10. CRM-agent 영향과 현재 구현과의 차이 (PR #1 기준, v1.9)

| 항목 | 현재 (TypeScript) | 요구 | 남은 일 |
| --- | --- | --- | --- |
| 블록 이름 | 벡터북 K(D 노드) · L(lot) · Q(CRM 입력) — v6 의 C·T 와 겹치지 않음 | v6 블록 이름과 구분 | 없음 |
| 텍스트 임베딩 | `EmbedderClient` 인터페이스와 루프백 사이드카 클라이언트 | enc-2.1.0 인코딩 코어 이미지를 별도 프로세스로(§3 D5 · D6 · D7) | 사이드카 HTTP 래퍼(`/v1/embed` · `/v1/release`)를 인코더 이미지에 붙임 |
| AUTO AUCTION ANALYSIS | `SearchClient`(X2→X3) · `LotSource`(X5) 인터페이스, 시험 대역. **v1.13:** 실제 클라이언트 `AmqpSearchClient`(amqplib) · `HttpLotSource`(VPC HTTP) — 실제 RabbitMQ · HTTP 모의로 확인(§3 D18) | 인코더 쪽 RabbitMQ 소비자(`docs/AAA_MQ_WORKER.md`) · X5 `POST /x5/lots`(`docs/AAA_X5_HTTP.md`) | AAA 와 끝까지 확인(`mq-check` · `x5-check`), 운영 METHOD 3(Q66) |
| 버전 관리 | `AAA_BASELINE` · `observeRelease()`(경고만) · 사이드카 릴리스 검증, 고객 벡터·그래프는 릴리스별 | 서명된 벡터 릴리스 매니페스트(§3 R2, Q2) | 매니페스트 서명 확인 · 업데이트 · 자동 되돌림, `NO_ROUTE` 자동 복구 |
| 문의 수신 | 문의는 저장소 · 가져오기로 등록, 언어 판별(`detectLanguage`). v1.8: WhatsApp 웹훅 → 수신함 → worker 가 문의 + outbox(`crm.inquiry`, `inquiry_id` 만)를 한 트랜잭션으로(§3 D12) | 채널 어댑터 → 원장 → `crm.inquiry.in`(claim-check) | outbox 발행 worker(amqplib), Messenger · Instagram · 웹 폼 어댑터(FR-1.5) |
| 하드 제약 | X2 필터(적용 가격 · 연식 · 주행 · 변속기 제외 코드 · 차종 범위(v1.9 세대 포함) · 인승 · 필수 옵션 · 단독 색상 · 사고 조건) + CRM 최종 판정(제시 가격 · 제약 · 범위 · X3 3상태 판정 — v1.9: `details` · `group` · `options` · `accident` · `checks`, §3 D13 · D14) | v6 필터 + CRM 최종 판정(FR-6.9 · FR-6.13 · FR-2.21) | AUTO AUCTION ANALYSIS 가 탐색 계약을 받아들임(`docs/AAA_SEARCH_CONTRACT.md`, Q25) |
| 범주 코드 | 파서가 브랜드·차종·연료 문자열을 냄, 연료 코드(FU_)는 이름으로 읽음. v1.8: 색상군은 C `color4` 코드, 옵션은 코드북 O 코드로(부분 C · O, `search` 프로필). v1.9: `class` 모드는 국산 · 수입(`manufacturer_tier`) · 연료 · 변속 · SUV 크기를, `spec` 모드는 연료 · 변속을 부드러운 C 코드로 보냄(§3 D14) | 코드북 코드로 C 칸에(P2) | 나머지 매핑 표와 §3 R1 측정 |
| 외부 LLM 파서 | 계정 고정(키 지문) · 다른 인증·엔드포인트 거부 · 개인정보 제거, 규칙 파서 숫자 표 구분 · 구분자 필터(§3 D8) | Claude — 회사 현재 계정 한정(Q3) | 운영 키를 Secret Manager 에서 주입하고 `crm llm-pin --save` |
| METHOD 3 전송 | 받는 사람별 `DispatchPlan`(그 사람의 이름 · 언어 · 견적 통화), `crm_dispatches` 에 승인 대기로 저장 → 관리 화면 승인 때 `crm_outbox`(한 트랜잭션, outbox 는 `dispatch_id` 만), 반려는 보내지 않음(§3 D11) | X4 발송 대기열(`crm.dispatch.out`), 사람 승인(Q24) | outbox 발행 worker(amqplib) · 채널 어댑터(사진 첨부 · 차량번호 가림 포함) |
| 관리 화면 | `crm admin`(node:http) — 가산 비율 · USD/EUR 환율 · 발송 승인, `crm_settings` · `crm_admin_log`, 행 잠금으로 동시 저장 직렬화 | FR-6.8 · FR-6.11 | 운영에서는 SSH 터널 또는 인증 프록시 뒤에서. 승인자는 지금 이름 입력 — 운영 계정 인증은 프록시에서 |
| 채널 | `Customer.channel` = 채널 키(기본 `whatsapp`), 등록 어댑터 · 24시간 창 정책(`channelDecision`). v1.8: 창은 고객이 보낸 모든 메시지로(`crm_wa_contacts`), 수신 동의 · 철회 기록(`crm_consents`), 철회는 계획 · 승인 단계에서 확인(`OPTED_OUT`, 승인 거부) | 채널 = MCP·MQ 로 연결 가능한 모든 통신 객체(§3 D6), FR-6.10 | 템플릿 · 보내는 순간의 창 · 동의 확인(WhatsApp 발송기) |
| 차량·고객 벡터 | 차량 = v6 lot 벡터 · D 노드, 고객 = 블록별 평균 + 고객 블록, 릴리스별 저장(§3 D9) | §3 R6 · Q18 | 실제 X5 연결 |
| 구현 언어 | TypeScript 하나 — Python 삭제(v1.5) | Q19 · Q21 · Q23 | 없음 |
| 시험 콘솔 | `crm trial` — 인코더 출력 파일(대시보드 + `lot_norm` · `nodes`)로 METHOD 1~4 · 벡터북 · 그래프, 시험 T, 발송 없음(§3 D10). 시험 웹 페이지 `crm-trial.html` — 서버 없이 문의 직접 입력 시험(§3 D11). v1.9: 시험 X3 대역이 처리 4.1 을 모드마다 돌리고(1차 V/G 빔 · 사다리 · 2차 C), "4.1 탐색 단계" 카드 · 차종·세대 > 하위군 묶음 · 차종·세대 / 하위군 / 판정 열(§3 D14) | 시험버전 UI | 실제 X2/X3/X5 · 사이드카가 생기면 시험 대역을 실제 클라이언트로 바꿈. `.live.js` 실시간 결과 반영은 다음 |
| 견적 통화 | 원화 기본, 고객 · 문의별 USD · EUR 환산(10 단위 올림, 원화 병기), 환율은 관리 화면(§3 D11) | FR-6.12 | 운영 환율 값 설정 |
| METHOD 4 피드백 | `lot_key` 기준(구매 · 피드백에 `lot_key`), v6 블록 가중치는 학습하지 않음 | `lot_key` 기준 | 없음 |
| WhatsApp 수신 | `crm wa-webhook`(루프백 · TLS 프록시 뒤 · 원본 바이트 HMAC · 수신함 한 줄) · `crm wa-worker`(고객 등록 · 식별자 · 상태 · echo · 이력 · 창 · 동의 · 문의), 받기만(§3 D12) | FR-1.6 · FR-1.7 | Meta 연결(공존, 파트너 · Tech Provider — Q28) · 결제 수단 · TLS 프록시 · 발송기(보내는 순간의 창 · 템플릿 · 사진 업로드) |
| 메시지 로그 · 분류 | `crm_messages`(채널 공통) · 다중 분류(규칙 · 학습 · Claude 세션 · Claude · 수동, 근거 · 신뢰도) · 관리 화면 `/messages` · 대화 내보내기 가져오기 · 학습 데이터 도구(§3 D12) | FR-1.7 · FR-1.8 | 실제 이력으로 학습 데이터를 만들고 `train`(CRM DB 에만) |
| 차종 범위 | `filters.scope` + X3 결과 재확인(`MODEL_SCOPE`), 차급은 X3 `c_profile`(v1.8 `facts.c`) 또는 X5 C 원핫, 모르는 이름은 `MODEL_UNRESOLVED`, 완화는 범위 안에서만(§3 D13). v1.9: 세대(`generations`, 세대 표 `parser/generation-table.ts` 41 차종 · 102 세대), lot 세대는 `group.node.key` 줄기, 세대 미상은 기간 ±1 안 = 미확인(§3 D14) | FR-6.13 | AUTO AUCTION ANALYSIS 쪽 범위 · 세대 필터, 세대 코드 `gen_code`(Q30), 별칭 출처 하나로 · 일치 시험 |
| 검색 점수 기준 | X3 유사도 절대 ∧ 상대 기준, 지문별 `score_thresholds`, `BELOW_THRESHOLD`, 관리 화면 · 이력(§3 D13). v1.9: T 로 찾는 모드(`model` · `spec`)만 — `class` · `anything` 은 기준 없음(§3 D14) | FR-6.14 | 운영 지문 보정(Q27), 매니페스트 `quality.score_gate` |
| 구조 조건 | 파서(차종·세대 · 인승 · 옵션 · 색상군 · 외판·골격 판정 키 · 차량 제원 · 국산 / 수입 · 아무거나) → X2 필터 · 부분 C · O → X3 값 3상태 판정, 시험 X3 대역에 같은 규칙(§3 D13 · D14) | FR-2.21 · FR-4.10 · FR-5.6 | 수집기 상세 자료(색상 · 옵션 · 외판, Q26), AUTO AUCTION ANALYSIS 판정 · 그룹 정보(Q25) |
| 탐색 모드 (처리 4.1) | `searchMode` — `model` · `spec` · `class` · `anything`, X2 `mode` · `spec` · `n_block` · `anything`, 차급 모드는 C 값만 · 차종·세대 노드 돌리기 · `c_profile`, 아무거나 case 1(선호 T + 그룹 선호) · case 2(고정 시드 무작위), 모드별 T 기준(§3 D14) | FR-6.15 · FR-4.10 | AUTO AUCTION ANALYSIS X2 소비자 · 1차 빔 · G 사슬 · 2차 C(`docs/AAA_SEARCH_CONTRACT.md` §5 항목 1~4) |
| 그룹 정보 (정의 1) | X3 `group` 을 쓰고 없으면 `v6/groups.ts` 로 차종·세대 · 하위군 재계산(`crm-recompute`), 차량마다 `Vehicle.group` 저장, 그룹 선호(`group_prefs`)(§3 D14) | FR-5.6 | AUTO AUCTION ANALYSIS 그룹 정보 내보내기(계약 §5 항목 5), 클러스터 `customer_label`(Q35) |
| 외판·골격 판정 | `v6/judgments.ts` — 위치 P01–P19 · 랭크 · 세 분류, 증거별 판정(상세 · 부분 · 목록 표시), 키 술어 3상태, 반환 문구(§3 D14). v1.10: 법정 골격 사고 `frame`(Q31) · 외판 도장 판수 `outer_min` · `outer_max`(Q32) · 위치별 분류 집합, 설정 없음(§3 D15) | FR-2.21 · FR-5.6 | AUTO AUCTION ANALYSIS 판정 계산을 `pos` 로 · 깨끗한 상세 기록 보존 · `frameFacts` 를 법정 정의로(계약 §5 항목 7 · 8), Q39 |
| 차량 식별 (VIS) | v1.10: X3 `vis` · `Vehicle.vis` · X4 `items[].vis`, `crm_lots.vis` · `stock_no`(`005_vis`), `lotsByVis`, 승인 카드 · 시험 화면 VIS 열, 자사 재고의 재고번호 문구, 재고번호 지우기(§3 D15) | FR-6.17 | AUTO AUCTION ANALYSIS 가 X3 에 `vis` 를 실음(계약 §3.1), X5 `vis`, Q40 |
| 고객 출력 · 승인 | 고객 문구 차종·세대 > 하위군 묶음 · 9종 + 제시 가격 · 경매장 · 출품번호 · 경매일 없음, X4 `items` 9종 + 그룹 이름, 승인 카드 내부 표(§3 D14) | FR-6.16 | 없음 |
| 검색 품질 평가 | 방법론 `docs/search_quality_methodology.md`, `crm eval-search`(지표 · silver 등급 · 기준 훑기 · 짝 일관성, 집계만)(§3 D13) | 요청 2 · FR-6.14 | gold 세트 약 300건 · 고정 스냅샷, 인코더 VM 의 결정성 골든 |
| 클라우드 설치 (v1.11) | 키트 `g9-crm-kit-v0.4.0.tgz` — `cloud/bootstrap.sh`(Cloud Shell) · `setup_mq_vm.sh` · `setup_crm_vm.sh` · `g9crm` · `g9mq` · systemd 4개 · caddy 틀 · RabbitMQ 정의 · `make_kit.sh`, 버킷 다리 `crm cloud-sync`(`src/cloud/gcs.ts` · `bridge.ts`), Apps Script CRM 화면(`cloud/apps_script/`), 운영 안내 `cloud/README.md`(§3 D16) | FR-3.4 · FR-6.18 · FR-6.19 · §14.4 | 사용자가 Cloud Shell 에서 실행 · 웹 앱 배포, CRM AMQP 클라이언트, Q44~Q54 |
| 웹 게시 인계 (v1.30) | `crm web-posts`(`src/web/` — 서명 · 클라이언트 · 패스), `crm_web_posts`(`012_web_posts`), 받는 사람 = WhatsApp 광고 동의, 승인 대기 발송(승인 방식 crm · web-key), 결과 `accepted` · `skipped`, 키트 0.6.2 서비스 `g9-crm-web-posts` · `g9crm cred set web`(§3 D26 — v1.32: 바이어 단위 거부, 서비스는 `sudo g9crm web-posts on` 으로만, §3 D28) | FR-6.22 | 발송기 · 광고 템플릿 · 결제 수단(Q115), 웹 쪽 배포 · `CRM_WEBHOOK_SECRET`, 사용자 확인 Q113 · Q114 · Q116 |
| 웹 시안 (v1.31) | `src/studio/` · `crm_web_drafts`(`013_web_drafts`) · 관리 화면 '웹 시안'(승인키 → `crmApproveDraft`) · 서비스 `g9-crm-studio` · MQ `/studio`(§3 D27) | FR-6.23 | 실제 STUDIO VM · 수집기 · 웹 함수와 끝까지 한 번(Q118 · Q119), Q117 · Q120 · Q122 |
| 정형 문구 · 사진 페이지 (v1.32) | `src/messages/{templates,templates-seed,gates}.ts` · `crm_templates` · `crm_erp_seller` · `crm_web_draft_links`(`014_templates`) · 화면 요청 `TEMPLATE_DRAFT` · `STUDIO_REQUEST` · 화면 [정형 문구] · [최초 연락] · [사진 페이지 요청] · 고객 사진 페이지 스위치(기본 끔)(§3 D28) | FR-6.24 · FR-6.25 | v1 문구 승인(사용자), STUDIO · 수집기 변경(Q125), KOLON(Q124), P/I 출처(Q123), 판매자 설정(Q127) |
| 문의·검색 (v1.12) | Apps Script 첫 탭 문의·검색 · 문의 시험 `INQUIRY_TEST`, `state/inquiries.json` · `state/tests/<id>.json`, AAA `norm/` 시험 대역(`src/cloud/aaa-norm.ts` · `inquiries.ts`), 설치 `AAA_NORM_BUCKET`(IAM 조건 `norm/` 읽기만), 키트 0.4.1(§3 D17) | FR-6.20 · FR-6.21 | 실제 X2 · X3(그때 반환 값은 `mq`), 임베더 사이드카(시험 대역의 T), Q55~Q58 |

## 11. 단계별 일정

| 단계 | 범위 | 완료 조건 |
| --- | --- | --- |
| P0 계약·임베더·전송 | TypeScript 모노레포·공유 계약 타입·결정적 모듈 이식·CRM PostgreSQL 스키마(v1.2 완료, AC-22), 인코더 쪽 X2·X3 RabbitMQ 소비자(enc-2.1.0 의 `search` 는 명령줄뿐 — Q22 ①), 골든 세트 배치 1 대 32 비교(캐시 비움, AC-1), §8 스키마 확정, TypeScript 임베더 패키지·이미지와 토크나이저 선정(AC-18), 서명된 매니페스트 첫 발행·서명 확인 업데이트, 골든 세트, 기동·주기 자가 시험과 자동 되돌림, 공통 인프라 브로커 VM·토폴로지·계정, 목 소비자(AUTO AUCTION ANALYSIS 대역) | AC-1·AC-2·AC-3·AC-10·AC-11·AC-13·AC-15·AC-16·AC-18 통과 |
| P1 단문 검색 | P1~P6 의 P0 요구사항(`buyer_text`, 청킹 없음, 영어·한국어), METHOD 1~4 실제 X5 · X2/X3 연결(v6 재작성은 v1.5 완료 — §3 D9), 수집기 자사 낙찰 여부·실거래가 종류 칸(Q22 ④), 채널 어댑터 3종(FR-1.5 — WhatsApp 수신 · 메시지 로그는 v1.8 구현, 발송기는 이 단계), outbox·멱등·마감, Claude 파싱(현재 계정 한정 — CRM-agent 구현 완료), 제시 가격 규칙·예산 매칭·관리 화면(CRM-agent 구현 완료) | AC-4~AC-6·AC-9·AC-12·AC-14·AC-17·AC-20·AC-21 통과, 수집기 추가 칸(§8.7) 제공 |
| P2 필터·범주 코드 | FR-2.12 필터, FR-2.13 C 칸 치환, FR-4.8 부분 C 채점, §3 R1 네 가지 비교 측정. v1.8: 구조 조건 · 차종 범위 · 검색 점수 기준은 CRM 쪽 구현 완료(FR-2.21 · FR-6.13 · FR-6.14), AUTO AUCTION ANALYSIS 쪽 필터 · `facts`(§8.10)와 운영 지문 보정이 이 단계. v1.9: 탐색 모드 · 그룹 정보 · 판정 키 · 묶음 출력은 CRM 쪽 구현 완료(§3 D14), AUTO AUCTION ANALYSIS 쪽 탐색 계약(`docs/AAA_SEARCH_CONTRACT.md` §5)이 이 단계 | AC-7 통과, R1 채택안 결정, 탐색 계약 합의(§8.10 대체), 운영 지문 기준 보정(AC-40) |
| P3 문서 검색·다국어 | FR-2.3·2.4 청킹, FR-4.5 RRF, FR-2.20 번역(아랍어·러시아어 등 → 영어 — 잠재 기능, 제작 여부는 이 단계에서 다시 결정, Q20.1) | AC-8 통과, 번역을 만들면 AC-19 |
| P4 운영 | 캐시·대시보드·지연 목표 확정, CRM 내부 블록 이름 변경, 브로커 3대 클러스터, 첫 release 업그레이드 연습(§3 R2 M7) | 2주 운영 지표 보고, 병행 운영 전환·되돌림 시연 |

## 12. 확인이 필요한 것

Q1~Q24 는 모두 결정·확인되었습니다(§3 D3·D4·D6·D8·D9·D11). v1.9 의 열린 질문은 Q25~Q38 입니다. Q30~Q38 은 §3 D14 의 기본값이며, 답이 오기 전까지 기본값으로 동작합니다. v1.10 에서 Q31 · Q32 · Q34 가 결정되었고(§3 D15), 그 구현에서 나온 기본값을 Q39~Q42 으로 올렸습니다. v1.11 의 클라우드 설치(§3 D16)에서 나온 기본값은 Q44~Q54 입니다(Q43 번호는 쓰지 않았습니다). v1.12 의 문의·검색(§3 D17)에서 나온 기본값은 Q55~Q58 입니다. v1.13 은 AAA 연결 순서(§3 D18)의 기본값 Q59~Q66 을 더했습니다(Q47 은 Q65 로 답함). v1.14 는 실제 경매 출품 반영 검토(§3 R8)의 질문 Q67~Q69 를 더했고, v1.15 에서 셋 모두 결정되었습니다(§3 D19). v1.16 은 MQ 문의 시험 결과 검토(§3 R9)의 기본값 Q70 을 더했습니다. v1.17 은 WhatsApp 진행 방안 검토(§3 R10)와 거래 진행 시안(§3 D20)의 기본값 Q71~Q76 을 더했습니다. v1.18 은 외부 LLM 디자인 작업의 기본값 Q77 을 더했습니다(§3 D21). v1.19 는 Q72 ~ Q76 을 기본값대로 구현하고(§3 D22) 문의 → 거래 자동 생성의 기본값 Q78 을 더했습니다. v1.20 은 사용자 답으로 Q28 · Q71~Q76 · Q78 을 결정으로 기록하고, Q53 의 기본값을 W2′ 로 바꿨으며(Apps Script URL 은 쓰지 않음), ERP 연동 Q79 와 공존 준비 확인 Q80 을 더했습니다(§3 R11). v1.21 은 Q53(W2′) · Q80(브라우저)을 결정으로 기록하고 키트 0.8.0 을 만들었습니다(§3 D23). Q79 는 접속 포인트만 만든 채 열려 있습니다. v1.24 · v1.25 는 Telegram(Q81~Q87, §3 R12 · D24), v1.27 은 바이어 연동 검토의 질문 Q88~Q95(§3 R13)를 더했고, v1.28 에서 Q88~Q95 가 결정되었으며(§3 D25 — 키트 0.10.0) 그 구현에서 나온 기본값을 Q96~Q98 로 올렸습니다. v1.29 는 파일 · 사진 · DM 전송 검토(Q99~Q112, §3 R14) — 답 전에는 만들지 않음. v1.30 의 웹 게시 인계(§3 D26)에서 나온 기본값은 Q113~Q116 입니다. v1.31 의 웹 시안 주고받기(§3 D27)에서 나온 기본값은 Q117~Q122 입니다(Q121 는 웹 `crmApproveDraft` 가 같은 요청의 재승인에 이미 한 배포로 답하게 바뀌어 닫힘). v1.32 에서 Q99~Q112 가 결정되었고(§3 D28 — 키트 0.12.0) 그 구현과 확인에서 나온 질문을 Q123~Q127 로 더했습니다. v1.34 · v1.35 의 검토 질문은 Q128~Q157(§3 R15 · R16), v1.38 의 AAA 추적(§3 D31)에서 나온 질문은 Q158, v1.39 의 전용 주소 · Google 로그인 검토(§3 R17)의 질문은 Q159~Q164 이고, v1.41 에서 모두 권장 기본값으로 결정되었습니다(§3 D33 — 키트 0.12.7). v1.42 의 키트 0.12.8 결정은 Q168~Q174(권장 기본값으로 결정, §3 D34), 발송 승인 검토(§3 R18)의 질문은 Q175~Q181 입니다. v1.43 의 키트 0.12.9 결정에서 나온 질문은 Q182~Q185, 검토 R19 · R20 의 질문은 Q186~Q192 이고, v1.44 의 키트 0.12.10 기본값은 Q193~Q198 입니다. v1.45 에서 Q175~Q181 이 소유자 답으로 결정되었고(§3 D37 — 키트 0.12.11, Q120 도 바뀜), 사진 카탈로그 참조 링크 검토(§3 R21)의 질문은 Q199~Q205, 0.12.11 구현에서 나온 기본값은 Q206~Q209 입니다.

| # | 질문 | 내용 | 지금 |
| --- | --- | --- | --- |
| Q24 | AUTO AUCTION ANALYSIS CRM 문서와 고객 발송 정책이 다름 — 어느 쪽을 따를까 | AUTO AUCTION ANALYSIS `crm-agent/docs/PRD.md`(v0.2) 의 결정: S2 발송은 사람 승인이 기본, S8 외부 LLM 은 마스킹 · 무보존 · 해시 감사 로그, 고객에게는 **자사 매물(LISTED)만 FOB USD 가격**으로, 경매 원장 · 경매장 사진은 밖으로 보내지 않음. 이 PRD 의 결정: 경매 차를 제시 가격(원화, 낙찰가 × 가산 비율 등, §3 D4)으로 안내하고 METHOD 3 이 채널 정책 안에서 자동 발송. 그쪽에서 "클러스터"는 차량, 이쪽은 고객 군집도 클러스터라 부름 | **결정(v1.7, §3 D11)** — 경매 출품 차량 정보 · 사진은 CRM 승인 뒤에만 보냄, 원화 기본 · USD/EUR 환산 견적, 시험 웹 페이지 |
| Q25 | AUTO AUCTION ANALYSIS 가 탐색 계약을 받아들일까 | v1.9: [`docs/AAA_SEARCH_CONTRACT.md`](docs/AAA_SEARCH_CONTRACT.md)(v1.8 제안 §8.10 을 대체) — X2 `mode` · 4.2 키(`scope.generations` · `seats` · `options_required` · `color4` · 판정 키 `accident`), 처리 4.1(A0 필터 · 1차 W > D > I 빔 · G 사슬 · 2차 C · 모드별 가중합), X3 `details` · `group` · `accident` · `options` · `c_profile` · `checks`, `score` = 유사도 · 결정적 동점 순서. 받아들이기 전까지 운영에서는 범위 밖 lot 이 k 를 쓰고, CRM 이 차종·세대 · 하위군을 다시 계산하며(클러스터 없음), 차급 외 조건은 모두 "미확인"으로 승인자에게 감 | 열림 — 인코더 · 수집기 담당 결정 |
| Q26 | 수집기가 경매 전 차량의 상세 페이지를 모을까 | 색상(KOLON `colorNmKo`) · 옵션(성능 기록 `car.options`) · 외판골격(부위별 수리 `pos`)과 K Car · 오토벨의 같은 칸. 지금 회차 목록 자료에는 셋 다 0대라 색상 · 옵션 · "도장 n판" 조건이 한 대도 통과하지 못함. 함께: 블랙펄 → 흰색 정규식 순서, K Car 외관판수를 `lot_norm` 으로, KOLON `use` → `usage4`. v1.9: 깨끗한 상세 기록(`panels: {}`) 보존, K Car 목록 교환 부위를 위치로, 최초등록일 · 원 색상 이름 · 변속기 이름 내보내기(계약 §5 항목 6~7) | 열림 — 수집기 담당 |
| Q27 | 운영 임베더 지문의 검색 점수 기준을 언제 · 어떻게 보정할까 | 운영 지문은 보정 전(절대 없음, 상대 0.55)으로 시작. 실제 사이드카 · X3 와 gold 세트(약 300건, 고정 스냅샷)가 생기면 방법론 §10.4(목표 정밀도 0.95, 잘못 추천 ≤ 5 %, 잡음 p99.9 이상)로 정하고 매니페스트 `quality.score_gate` 로 발행할지, 관리 화면에서 넣을지 | 열림 — 사이드카 · X3 연결 뒤 |
| Q28 | 공존 연결을 파트너(Solution Partner · Tech Provider)로 할까, G9 가 Tech Provider 가 될까 | 공존은 Embedded Signup(v4, `whatsapp_business_app_onboarding`)으로만 열림. 파트너는 비용과 메시지 메타데이터를 보는 제3자, Tech Provider 는 비즈니스 인증 · App Review(영상 2개)가 필요. **v1.17(§3 R10):** +82 공존 지원 확인, 직접 개발자는 App Review 불필요 · 개발 모드에서는 앱 역할자에게 권한이 보임 — G9 자체 앱으로 자기 번호를 연결할 길이 있음(Meta 가 공존을 Tech Provider 에게만 허용하는지는 첫 시도에서 드러남) | **결정(v1.20, §3 R11)** — P1 진행(사용자: Business 앱 가입 완료). 첫 연결 시도에서 권한 · 자격 오류가 나면 P2(Tech Provider, 발송기와 함께) 또는 P3(파트너)를 다시 결정. web.whatsapp.com 은 연결된 기기 화면일 뿐(연결 · 웹훅 설정 곳 아님) |
| Q29 | 정보통신망법 제50조가 외국 바이어에게 보내는 메시지에 적용될까 | 영리 목적 광고성 정보는 사전 명시 동의, 21시~8시 별도 동의, 전송자 · 수신 거부 방법 표시가 필요(2차 자료). 국내 사업자가 해외 바이어에게 WhatsApp 으로 보내는 제안에 적용되는지 법률 확인. CRM 은 동의 기록(`crm_consents`, `night_ok`)을 미리 둠 | 열림 — 법률 확인 |
| Q30 | 세대 표를 누가 가질까 | CRM 이 공개 이름 표(41 차종 · 102 세대, 수집기 세대 문자열에 대응, 대략 연식 — `parser/generation-table.ts`)로 맞출지, AUTO AUCTION ANALYSIS 가 노드에 공개 세대 코드 `gen_code`(MQ4 · IG · GN7 …)를 실어 소유할지 | 기본값: 지금은 CRM 사본, `gen_code` 가 오면 코드로 맞춤 |
| Q31 | 2랭크 위치(쿼터패널 · 루프 · 사이드실)의 도장도 "차대·골격 사고"인가 | 원문 "2랭크 판정 값 이하"(판정 값 = 판금·용접 \| 교환 \| 도장)를 글자 그대로 읽으면 예. 법정 · 거래 관행은 도장을 사고로 보지 않음. 실제 회차에서 "사고 없음" 통과가 0 대 384 로 갈림(§3 D14) | **결정(v1.10, §3 D15)** — 자동차관리법 기준: 2랭크의 도장 · 판금은 골격 사고가 아님. 골격 사고 = 2랭크 교환, A · B · C 판금·용접 · 교환. 설정 `accident_frame_counts_paint` 없앰 |
| Q32 | "도장 n판"을 판정 판수(교환 · 판금 포함)로 셀까 | 원문 반환 정의 "판정 값 n판" 그대로 셈. "무사고 도장 n판"만 교환 · 골격 교환·판금을 실패시킴. 목록 밖 문구(외판 n판 · 외판 교환 n판 → `paint_max`, 단순교환 OK · 법정 무사고 → `frame_clean`)는 키를 새로 두지 않음 | **결정(v1.10, §3 D15)** — 대상은 외판 부위 한정, 도장(P) · 판금(W), 표기 "외판 n판 도장"(도막 측정기 검수와 같은 셈). 교환만은 세지 않음, 외판 교환 n판은 키 아님(Q41) |
| Q33 | spec 모드의 T 를 질의 쪽(`query: `)에서 만들까, 문서 쪽에서 만들까 | lot 문장 꼴이라 문서 쪽이 lot T 와 더 가까울 수 있음 — 운영 임베더로 비교 측정이 필요 | 기본값: 질의 쪽(`t_side: "query"`), 측정 뒤 결정 |
| Q34 | X3 의 4.2 목록 밖 추가를 둘까 | `lot_key`(조인 · 매입 · 추적) · 내부 `price`(제시 가격 규칙) · 일치 정보(점수 · `block_cos` — R5 기준 · 경로 · 사다리 · `checks`). 모두 내부 전용, 고객에게 가지 않음 | **결정(v1.10, §3 D15)** — 차량 식별키 = VIS(VIN 10~17자리), 외부 식별자 · 재고관리 번호로 씀(X3 `vis`, 재고번호). 내부 가격은 그대로, `lot_key` 는 내부 출품 참조 |
| Q35 | 클러스터를 고객 문구에 보일까 | 클러스터 이름은 내부 자유 문장(자동 제안 이름에 고객군 이름 · 낙찰가 구간이 들어감) — 보이려면 AUTO AUCTION ANALYSIS 에 소유자가 정한 `customer_label` 칸이 필요 | 기본값: 승인자 화면만 |
| Q36 | VIN 이 없는 차의 1차 분류를 무엇으로 할까 | 탐색 때 만드는 G 사슬(제조사 > 차종 > 세대, 코드북 · 노드 id 그대로) 또는 결측 사슬을 코드북에서 차종·세대로 키잉(그 차들의 노드 id 가 바뀜) | 기본값: 탐색 때 G 사슬 |
| Q37 | METHOD 2 차량 군집 · 학습 affinity 를 D 노드 대신 차종·세대 노드로 할까 | VIN 이 없는 차는 결측 사슬이라 D 노드 군집에서 빠짐(실제 회차는 전부) | 기본값: 이번에는 그대로(D 노드) |
| Q38 | 그 밖의 기본값 | 현재 상태 유형(교환 필요 · 수리 필요 · 손상)을 교환 · 판금·용접으로 셈, 양식이 적지 않는 위치는 통과를 막지 않음(A1), 무작위는 차종·세대별 층화, 신형 · 구형은 부드러운 선호, 고유한 페이스리프트 이름은 그 단계만, spec 모드 문턱 4, 차급 모드 노드당 2대, 그룹 선호 λ 0.3, MT_EV 는 수입, SUV 크기는 부드러운 C | 기본값: §3 D14 대로 |
| Q39 | KOLON 목록 "골격판금" · 글로비스 배지 "사고" = 법정 골격 사고인가 | 법정 정의에서는 2랭크 판금만 있는 차도 사이트가 골격판금으로 적을 수 있음. AAA 가 KOLON 상세 기록(`외판골격`)과 목록 표시를 교차 집계해 확인 | 기본값: 골격 사고(frame 참)로 가정(§3 D15) |
| Q40 | VIS(재고번호)를 고객 문구에 어디까지 보일까 | 경매장에 접근할 수 있는 고객이 경매 전 출품을 VIS 로 찾아 G9 를 거치지 않을 수 있음 | 기본값: 자사 재고(낙찰 · 매입)만 "재고번호 {VIS}", 경매 전 · 유찰 출품은 보이지 않음 |
| Q41 | "외판 교환 n판"을 어떻게 다룰까 | 외판 도장 판수는 교환을 세지 않으므로 키가 없음. "무사고, 교환 2판까지 OK"는 무사고 + 확인 불가 표시가 되어 서로 어긋남 | 기본값: 키 아님, 승인자 표시만("not checked: 외판 교환 n판"). 허용 문구를 `frame_clean` 으로 읽는 안도 있음 |
| Q42 | P05 라디에이터서포트를 외판 도장 판수에서 뺄까 | 도막 측정기가 재지 않고 세 사이트 모두 적지 않음. 판정 판수 N(무사고)에는 들어감 | 기본값: 뺌(외판 13곳) |
| Q44 | Apps Script 화면에서 승인할 사람이 여럿이면 | 웹 앱이 "실행 사용자 나 · 액세스 나만" 이라 배포한 계정만 열고, 요청 계정도 그 계정임. 여럿이면 사람마다 자기 계정으로 같은 파일을 배포(그 계정에 버킷 권한 · `APPROVERS` 에 추가)하거나, 액세스를 특정 사용자로 넓히고 실행 사용자를 "웹 앱에 액세스하는 사용자"로 바꾸는 안 | 기본값: 배포 계정 1명(= Cloud Shell 계정, `APPROVERS=` 로 바꿈) |
| Q45 | 비밀 값(DB · Claude 키 · WhatsApp 토큰 · MQ 비밀번호)을 Secret Manager 로 옮길까 | §3 R3 · FR-2.14 · §14.4 는 Secret Manager. 설치는 AUTO AUCTION ANALYSIS 와 같은 VM root 전용 파일(0600)로 했음 — 옮기면 서비스 계정에 비밀 접근 권한과 시작 때 읽는 단계가 필요 | 기본값: VM root 전용 파일 |
| Q46 | MQ 5671 방화벽을 무엇으로 좁힐까 | §3 R3 은 VM 서비스 계정 · 네트워크 태그만 허용. 수집기 VM 을 태그로 고르려면 그 VM 을 바꿔야 해서 서울 default 서브넷 범위로 열었음(비밀번호 + TLS 는 그대로) | 기본값: 서브넷 범위. 수집기 쪽 설정을 바꿀 때 출발 서비스 계정으로 좁힘 |
| Q47 | `aaa` 접속 정보(계정 · 비밀번호 · CA)를 수집기 VM 에 어떻게 줄까 | 계정은 MQ VM 에 있음(`sudo g9mq cred export aaa`). 이번 키트는 수집기 VM 을 건드리지 않음 | 기본값: 탐색 worker 가 생길 때 CRM 과 같은 VM 사이 파이프로. **v1.13 → Q65** (Cloud Shell 한 줄, `docs/AAA_MQ_WORKER.md` §2.1) |
| Q48 | CRM 이 새로 만드는 큐의 죽은 편지 교환기 | 설계한 권한에서 `crm` 의 write 에 `dlx.vector` 가 없음. RabbitMQ 는 `x-dead-letter-exchange` 를 단 큐를 만들 때 그 쓰기 권한을 보므로, `crm.search.reply` 를 CRM 이 만들려 하면(없을 때) `ACCESS_REFUSED` | 기본값: 권한은 그대로, CRM 은 `crm.search.reply` 를 passive 로 확인(MQ 설치가 만듦). 새 큐에 죽은 편지가 필요하면 `crm.*` 이름의 자기 교환기를 둠(또는 write 에 `dlx\.vector` 추가 — `crm` 이 공용 DLQ 에 쓸 수 있게 됨) |
| Q49 | DLQ 보관 기간 · 메시지 TTL · 지연 재시도 큐 | §3 R3 제안: DLQ 7일, 대화형 10초 TTL, 1 · 5 · 30초 재시도 큐 | 기본값: 아직 없음 — CRM · 인코더 AMQP 클라이언트를 붙일 때 정책으로 |
| Q50 | 모니터링 · 경보 | 두 서비스 계정에 지표 · 로그 쓰기 권한만 있음. Ops Agent · 가동 확인 · 경보는 없음 | 기본값: 화면 요약 파일 시각(10분 심장 박동)과 `sudo g9crm status` 로 확인, 경보는 P4 |
| Q51 | CRM DB 백업 | 고객 기록의 원본이 CRM VM 디스크 하나에 있음 | 기본값: 없음. 디스크 스냅샷 일정 또는 매일 `pg_dump` → 버킷(암호화) 안 |
| Q52 | 같은 기종(Q11) | e2 기종은 CPU 세대를 고를 수 없어 임베더 결과가 비트 단위로 같다는 보장이 약함(AC-1). 지금 CRM VM 에는 임베더가 없음 | 기본값: e2-medium. 임베더 사이드카를 둘 때 수집기 VM 과 같은 고정 CPU 기종으로 다시 정함 |
| Q53 | WhatsApp 웹훅을 열 도메인 | Meta 콜백은 공개 HTTPS 가 필요. `WEBHOOK_HOST` 를 주면 고정 IP · 443 · caddy 를 붙임. v1.17: 같은 도메인에 공존 연결 페이지와 `/privacy`(앱 공개 전환에 필요)를 둠 — 도메인 없이 가는 길(Cloud Run `*.run.app`)은 새로 만들어야 함(§3 R10). v1.20: 사용자 "APP script URL 사용 검토" → Apps Script URL 은 서명(`X-Hub-Signature-256`)을 확인할 수 없고 302 · 할당량 공유 · 원문 경로 문제로 쓰지 않음(§3 R11) | **결정(v1.21, §3 D23)** — W2′: 사용자 "없습니다.>W2 진행" → 도메인 없는 Cloud Run 중계(받은 요청을 바꾸지 않고 VM 내부 IP 로, 키트 0.8.0 `WEBHOOK_MODE=cloudrun`). Meta 가 run.app 을 받지 않으면 W1 |
| Q54 | 수집기 VM 이 쓰는 기본 Compute 서비스 계정의 프로젝트 편집자 역할 | CRM 버킷에서는 편집자 · 뷰어 권한을 뺐음(§3 D16 15). 그래도 편집자는 VM 메타데이터 · 서비스 계정 사용처럼 프로젝트의 다른 자원을 바꿀 수 있음. 지금은 그 VM 의 접근 범위가 저장소만이라 토큰으로 Compute API 를 부를 수 없음 | 기본값: 바꾸지 않음(AUTO AUCTION ANALYSIS 를 건드리지 않음). 그쪽을 손볼 때 전용 서비스 계정으로 바꾸기를 권함 |
| Q55 | 시험 대역(`aaa-norm`)의 점수 · 순위를 무엇으로 볼까 | T 블록이 시험용 해시(문장 임베딩 아님)라 점수 · 순위 · 기준 통과가 실제 AAA 검색과 다름. V · C · O · N · S 는 `lot_norm` 이 있으면 v6 실제 값 | 기본값: 화면에 "시험 대역 T(문장 임베딩 아님)" 을 늘 표시하고 판단 근거로 쓰지 않음. 임베더 사이드카가 붙으면 같은 대역에 실제 T 를 넣는 안 |
| Q56 | 저장된 검색이 없는 실제 문의를 VM 이 자동으로 시험 실행할까 | 요청은 "AAA 반환 값 확인 창" — 연결 전에도 실제 문의의 결과를 보이려고 가장 최근 날짜로 한 번 검색(문의 고객만 · 프로필 없이 · 동기화 한 번에 20건, 같은 날짜 · 같은 문의는 다시 하지 않음) | 기본값: 함. 끄는 설정은 아직 없음(`AAA_NORM_BUCKET` 없이 설치하면 꺼짐) |
| Q57 | AAA 버킷이 균일한 버킷 수준 액세스가 아니면 | Cloud Storage 의 IAM 조건은 균일 액세스 버킷에서만 동작 — 조건 없이 주면 버킷 전체(수집기 파일 포함)를 읽게 됨 | 기본값: bootstrap 이 아무것도 바꾸지 않고 멈춤. 수집기 쪽과 상의해 켜거나, AAA 가 `norm/` 을 CRM 버킷으로 복사하는 안 |
| Q58 | 문의 시험 기록을 어디까지 남길까 | 결과 파일은 버킷에 최근 20건(가린 문의만), 요청 파일(쓴 그대로)은 답 뒤 VM 이 지움, CRM DB 에는 남기지 않음 | 기본값: 그대로. 감사 기록이 필요하면 `crm_cloud_requests` 처럼 번호 · 계정 · 시각만 남기는 안 |
| Q59 | 벡터 릴리스 매니페스트 서명을 CRM 이 확인할까 | v1.13 의 MQ 클라이언트는 `manifest.published` 를 받아 버전 · 지문을 관측 경고에만 씀(서명 확인 코드 없음, Q2 의 서명 방식이 아직 정해지지 않음) | 기본값: 확인 안 함. 인코더 담당이 서명 방식 · 키를 정하면 `ReleaseTracker` 에 확인을 더함 |
| Q60 | X5 를 VPC 안 평문 HTTP 로 둘까 | ID 토큰(1시간, 대상 `g9-aaa-x5` 전용)이 유일한 문. `default-allow-internal`(10.128.0.0/9 모든 포트)이 있으면 VPC 안 다른 VM 도 8095 에 닿음. Google 은 VM 간 트래픽을 물리 경계를 넘을 때 암호화 | 기본값: 평문 + 토큰, AAA 는 내부 IP 에서만 들음. 필요하면 MQ 처럼 자체 CA 로 https(CRM 쪽은 https 를 이미 받음) |
| Q61 | X5 응답에 `vis`(VIN 10~17) 칸을 둘까 | §3 D15 는 허용. `LotLookupItem` 에 칸이 없음(계약 §5 항목 6) | 기본값: 없음. 승인 카드가 X5 로 VIS 를 보여야 하면 계약에 더함 |
| Q62 | 대화형 · batch 라우팅 키 | §3 R3 그림은 키 하나가 두 큐로 — direct 교환기에서는 요청이 두 큐에 복사되어 두 번 탐색됨 | 기본값: `search.text.<R>`(대화형, 매니페스트 키) · `search.text.<R>.batch` |
| Q63 | MQ X2 의 T — CRM VM 에 임베더 사이드카가 없음 | AAA 의 T 유사도 점수 · 기준은 시험용 해시 T 와의 비교라 뜻이 없음. 범위 · 필터 · 9종 · 그룹 · 판정은 실제 값. AAA 7.12.1 은 1차 후보도 T 로 고르므로 model · spec 문의는 대부분 0대(§3 R9) | 기본값: 시험용 해시 T 를 보내고 메모에 표시, 이 T 에는 T 기준을 걸지 않음(Q70). 사이드카를 두면 `CRM_EMBEDDER_URL`(같은 기종 Q52 와 함께 결정) |
| Q64 | 활성 release 알림을 놓친 CRM | RabbitMQ 에는 마지막 값을 남기는 기능이 없어, CRM 이 다시 붙기 전의 `release.activated` 는 사라짐 | 기본값: AAA 가 시작 때 · 10분마다 다시 알림. 그 전에는 `CRM_RELEASE_ID`, 없으면 `vr-6.0.0-e1` |
| Q65 | `aaa` 접속 정보를 수집기 VM 에 어떻게 줄까(Q47 의 답) | 비밀번호는 MQ VM root 파일에만 있음 | 기본값: Cloud Shell 한 줄 `gcloud compute ssh g9-mq … 'sudo g9mq cred export aaa' \| gcloud compute ssh g9-collector … 'sudo g9 cred import-mq'`(AAA 쪽 새 명령) → `/srv/g9/.creds/mq.env`(root 0600) |
| Q66 | 운영 METHOD 3 를 언제 붙일까 | 지금 MQ · X5 는 문의·검색의 시험 실행에만 쓰임(저장 · 발송 계획 없음). FR-3.5(outbox 재발행) · 3.7(`EXPIRED` → batch) · 3.8(`NO_ROUTE` 재임베딩)도 그때 | 기본값: AAA worker 가 답하고 사이드카가 붙은 뒤 `CRMAgent` 를 `wa-worker`(또는 별도 서비스)에 연결 — 승인 흐름은 그대로 |
| Q67 | 진행 중(오늘 회차 시작 뒤, 결과 전) 출품을 고객에게 제안할까 | 승인 → 고객 회신 → 입찰 사이에 호명될 가능성이 큼. AAA 는 `lot_current.status = IN_AUCTION` 을 바로 가짐(§3 R8) | **결정(v1.15, §3 D19)** — 권장 수용: 회차 개시 전까지만 경매 전으로 제시, 개시 뒤에는 유찰분만 희망가로 후보(`IN_AUCTION`) |
| Q68 | 유찰 차를 언제까지 제안할까 | 지금은 날짜 제한 없음 — 모든 지난 회차의 유찰 차가 희망가로 나옴 | **결정(v1.15, §3 D19)** — 그 경매일의 경매 종료까지(통상 ~18:00 이전 — 종료를 모르면 18:00 KST), 그 뒤 `PASSED_CLOSED` |
| Q69 | KOLON 경매 출품(예정 · 유찰)을 고객에게 제안할까 | AAA 저장소 `claude/web-inventory-feed` CLAUDE.md §4(2026-10-12 "사용자 결정"): KOLON 사진 · 출품 정보는 약관 제14조 해석대로 밖으로 내보내지 않음, 다시 게시할 경매장 사진은 K Car · 오토벨뿐. 앞선 CRM 결정(§3 D12 — 수집 사진 = G9 사진, 승인 뒤 발송)과 KOLON 에서 다름 | **결정(v1.15, §3 D19)** — 3사 같은 원칙, CRM 담당자 승인 책임 하에 반출 허용. KOLON 약관 제14조 검토는 나중에 |
| Q70 | 시험용 해시 T(사이드카 없음)로 MQ 검색할 때의 T 기준 | AAA 가 돌려주는 T 코사인은 해시 T 와 자기 출품 T(다른 임베더)의 값이라 ≈ 0. 시험 세계(출품 T 도 해시)에서 보정한 0.400 을 그대로 쓰면 범위 안 출품이 모두 "검색 점수 기준 미만"으로 빠짐(§3 R9) | 기본값: AAA 가 같은 임베더의 T 라고 확인할 때(X3 `observed.embedder_fingerprint_match`)만 T 기준. 아니면 범위 · 필터 · 가격 상태로만 판정, 순위는 참고. 사이드카가 붙으면 다시 켜짐 |
| Q71 | WhatsApp 결제 수단(Billing Hub) | 2026-10-01 부터 결제 수단이 없으면 직접 연동 업체의 서비스 메시지 전달이 중단되고, 번호당 월 1,000건을 넘는 서비스 메시지 · 창 안 유틸리티가 과금됨(§3 R10) | **결정(v1.20, §3 R11)** — 공존 연결 직후 등록, 발송기를 켜기 전 필수. Meta(WhatsApp) 요금용이라 ERP 와 무관 |
| Q72 | 거래 하나의 단위 | 차 1대 단위로 볼지, PI 한 장(차 여러 대 — 예: 포터 2대) 단위로 볼지(§3 D20) | **결정(v1.20)** — 거래 = PI 한 장(차 여러 대 가능), 단계는 거래 단위로(키트 0.7.0 그대로). PI 를 ERP 에서 발행할지는 Q79 |
| Q73 | 거래 단계를 누가 확정할까 | 메시지 분류(`fund.transfer` · `doc.*`)가 송금 · 서류 요청을 알아챔. 오분류 · 부분 송금이 있음 | **결정(v1.20)** — 탐색 · 제시는 자동, 인쿼리는 거래를 담당자가 만듦(Q78), 나머지는 담당자가 금액 · 날짜 · 근거와 함께 확정 — 분류는 G9 어시스트 제안만(키트 0.7.0 그대로, §3 D22) |
| Q74 | 거래 통화 · 금액 기록 | 제시는 원화 → USD 환산(§3 D11), PI · 입금은 계약 통화 | **결정(v1.20)** — 거래마다 통화(기본 USD), 금액 · 입금 기록은 내부(고객 메시지에 내부 값 없음), 은행 입금 자동 확인은 없음. ERP 의 입금 확인을 받을지는 Q79 |
| Q75 | 서류 단계의 서류 목록 | 요청은 수출신고필증(수출 면장) · 말소증, 실무에서는 B/L · 상업 송장 · 계약서도 오감 | **결정(v1.20)** — 수출신고필증 · 말소증을 서류마다 요청 · 전송으로, 그 밖 서류는 선택 항목 |
| Q76 | 보류 · 취소 · 되돌리기 | 송금 지연 · 계약 취소 · 잘못 누른 단계 | **결정(v1.20)** — 거래 상태 보류 · 취소, 단계 되돌리기는 사유와 함께 기록(지우지 않음) |
| Q77 | 외부 LLM(GPT 등)으로 화면 시안을 만들 때 무엇을 보낼까 | 디자인 자료에는 사업 규칙 · 실제 데이터가 섞이기 쉬움. 경매 자료 · 고객 정보는 외부 서드파티로 보내지 않고, 외부 LLM 에는 가린 사본만 · 학습 미사용(원칙) | 기본값: `docs/ui-drafts/gpt-pack` 만(가짜 데이터 · 화면 규칙)과 캔버스 그림, 학습 미사용 설정. 결과는 그대로 쓰지 않고 Claude 가 지금 화면 규칙에 맞춰 옮김 |
| Q78 | 문의에서 거래를 자동으로 만들까 | 문의마다 거래를 만들면 성사되지 않는 문의로 거래 진행이 가득 참. 만들지 않으면 담당자가 한 번 눌러야 함 | **결정(v1.20)** — 자동으로 만들지 않음 — 진행 중 거래가 없는 고객의 문의에 G9 어시스트가 [새 거래]를 제안, 만든 뒤 탐색 · 제시는 자동(키트 0.7.0 그대로) |
| Q79 | ERP 연동 — 무엇을 어느 쪽이 맡을까 | 사용자: "ERP연동 예정"(v1.20). 지금 CRM 은 거래 = PI 한 장에 통화 · 제시가 · PI 번호 · PI 금액 · 받은 금액, 단계 기록에 입금 금액 · 입금일 · 근거 메시지를 담고, 입금은 담당자가 확정(§3 D22). 정할 것: ① ERP 제품 · 설치 형태(클라우드 · 사내) · API 유무 ② PI 발행 · PI 번호, 입금 확인, 서류(수출신고필증 · 말소증), 고객 정보의 원본이 어느 쪽인지 ③ 동기화 방향 · 시점(CRM → ERP 거래 · PI 만들기, ERP → CRM 입금을 단계 7 · 10 의 제안 또는 확정으로)과 두 기록을 잇는 키(거래 ID `D-####` 또는 PI 번호) ④ ERP 로 보낼 값의 범위(고객 개인정보 · 내부 금액 · 대화 — ERP 가 외부 서비스면 원칙 확인) | 기본값: 연동 없음 — 담당자가 CRM 에 입력. **v1.21(§3 D23):** 사용자 "ERP 접속 포인트만 형성>추후 구현에서 접속 포인트 사용 예정" → 접속 포인트만 만듦(거래 변경 피드 `erp-feed/0.1` · 연결 키 `erp_ref` · `erp feed\|ack\|link\|unlink\|status`, 고객 개인정보 · 메모 · 대화 없음, 보내는 것 없음). ①~④ 는 ERP 구상 뒤 |
| Q80 | 공존 연결 준비 확인 | Business 앱을 평소대로 쓴 기간(파트너 안내 약 7일 — Meta 공식 기준은 아님)과, 직원 PC 의 WhatsApp 이 브라우저(WhatsApp Web)인지 Windows 앱인지 — Windows 앱은 공존을 지원하지 않아 거기서 보낸 답장이 CRM 에 남지 않음(§3 R11) | **결정(v1.21, §3 D23)** — 사용자 "브라우저\|앱 2가지 다 사용>브라우저 기반 연동 이용 예정": 공존 연결 뒤 직원 PC 는 브라우저 WhatsApp Web 만(Windows 앱에서 보낸 답장은 CRM 에 남지 않음). Business 앱 사용 기간은 기본값대로 약 7일 뒤 연결 |
| Q81 | WhatsApp 공존을 계속 추진할까 | 2026-10-14 실제 연결에서 Meta #2655111(고급 액세스 부족)로 막힘(§3 R12) → P2(G9 앱 검수 — 비즈니스 인증 + `whatsapp_business_management` · `whatsapp_business_messaging` 고급 액세스 요청, 며칠~2주) · P3(파트너 — 데이터 원칙과 충돌) · 보류 | **결정(v1.25, §3 D24)** — 사용자 "진행 예정>현재 단계: 메타 비지니스 인증 절차 진행 중": P2 계속. 비즈니스 인증 → 앱 검수(고급 액세스) → `sudo g9crm wa connect` 다시 |
| Q82 | Telegram 을 WhatsApp 대신으로 할까, 추가 채널로 할까 | §3 R12 · docs/TELEGRAM_CHANNEL_REVIEW.md 4장 | **결정(v1.25, §3 D24)** — "추가: 권장 수용" |
| Q83 | Telegram 운영 형태 | (A) G9 봇 직접(직원은 CRM 화면) · (B) Business 챗봇 연결(직원 Telegram Web, CRM 은 웹훅 미러) · 둘 다 | **결정(v1.25, §3 D24)** — (B) 회사 계정에 봇 연결 → 웹훅 → CRM 앱 응대(WhatsApp 방식과 같음 — 검토 ③). 키트 0.9.0 수신 |
| Q84 | Telegram 계정 · 봇 | 회사 전용 번호의 새 계정(2단계 인증)을 봇 소유 · 상담 계정으로? 직원 공유 계정 하나 또는 직원별 계정? 봇 사용자명(…bot) | **결정(v1.25, §3 D24)** — Meta 등록 번호와 같은 회사 번호의 계정, 기존 봇 "g9yangs". **확인 필요**: 경매 분석(g9-collector) 알림 봇이면 쓰지 않음(다른 프로그램이 쓰지 않는 봇 — 없으면 새 봇). `sudo g9crm cred set telegram` 이 저장하기 전에 그 토큰의 봇(@사용자명 · 표시 이름 · Business Mode · 웹훅 상태)을 보여 주고 'yes' 를 받음 |
| Q85 | Telegram 수신 방식 · 발송 시점 | 웹훅(지금 Cloud Run 중계, 수신기는 토큰 없음) · 롱 폴링 / 0.9.0 수신만 → 0.9.1 발송기 | **결정(v1.25, §3 D24)** — 웹훅(지금 WhatsApp 중계 그대로) · 받기 먼저 → 키트 0.9.0, 발송 0.9.1 (v1.26: 발송기는 0.9.2 — 0.9.1 은 연결 고침) |
| Q86 | 실제 바이어 메신저 분포 | 국가별 대략 비율(WhatsApp · Telegram · 카카오톡 · 이메일), 러시아 최종 바이어와 메신저로 직접 거래하는지 — 저장소 고객 22곳은 시험용 가짜 데이터 | **결정(v1.25, §3 D24)** — 개발 고려 대상 아님(참고 사항 — 실제 연락처 상 바이어와 통신용) |
| Q87 | Telegram 에서 지운 메시지를 CRM 에 남길까 | 고객이나 직원이 Telegram 에서 메시지를 지우면 `deleted_business_messages` 가 옴(누가 지웠는지는 없음). 기본값: CRM 은 기록으로 남기고 '삭제됨'으로 표시(화면에는 표시와 함께 보임), 문의 초안이었으면 닫음 · /privacy 에 적음. 다른 선택: 본문을 지우고 표시만 남김 | 기본값으로 동작(키트 0.9.0). 삭제가 그 메시지보다 먼저 처리돼도(미룬 업데이트) 삭제 표시를 8일 남겨 두어 그 메시지를 처음부터 '삭제됨'으로 기록(문의 안 됨) · /privacy 는 "삭제된 메시지도 삭제 표시와 함께 보관" |
| Q88 | ERP 자료를 CRM 으로 가져오는 길 | 첨부 ERP 는 서버 없는 브라우저 앱(§3 R13). A 화면에서 원장 JSON 올리기(Apps Script 가 바이어 · 계약 · 대차만 뽑아 버킷으로 — 권한 추가 없음) · B ERP '클라우드' 폴더가 Google Drive 면 Apps Script 가 원장 파일을 자동으로 읽기(드라이브 읽기 권한 추가) · C ERP 앱에 'CRM 보내기' 추가. 그 폴더가 어느 드라이브인지도 확인 | **결정(v1.28, §3 D25)** — 사용자 "1차 Google Drive 'G:\…'에 있는 원장 파일 자동 읽기(일 마감 원장 업데이트\|파일명: 재고관리대장_원장_마감_20261015)>2차 ERP 연결 시 자동 연동"(드라이브 계정 주소는 가림) → 키트 0.10.0: VM 이 Drive 폴더(전용 서비스 계정 `g9-crm-drive` 에 뷰어 공유)의 최신 일 마감 원장을 30분마다 읽음. 2차는 확정 아님 — 만들지 않음 |
| Q89 | 바이어 · 계약 · 입금의 원본 | ERP 가 바이어 정보 · 계약 · 입금 · 출고 · 서류의 원본이고 CRM 은 읽기 전용 거울(대화 · 문의 · 제시 · 단계 1~6 은 CRM 원본) | **결정(v1.28, §3 D25)** — "ERP원본, CRM 읽기 전용" |
| Q90 | CRM 에 들일 범위 | 들임: 바이어(코드 · 국적 · 이름 · 전화 · 이메일 · 메신저 · 별칭) · 계약(번호 · 계약일 · 차종 · 연식 · VIN 끝 6자리 · 금액 · 받은 금액 · 상태 · 완납일 · 출고일 · 문서) · 대차(청구 · 입금 · 미수 합계, 최근 입금일, 계약별 미수). 들이지 않음: 매출이익 · 원가 · 거래처 · 차량번호 · 매입자 · 메모 · 계약서 파일. 행 단위 대차 원장까지 들일지, /privacy 에 '거래 기록 요약을 CRM 에도 둠'을 더할지 | **결정(v1.28, §3 D25)** — "CRM 문서 4.3 표 인용" → 위 표 그대로(합계와 계약별 미수만 · 행 단위 원장 없음 · /privacy 의 ERP 쪽 그대로) |
| Q91 | 화면 자료에 전체 번호 · Telegram 사용자 ID | 대화 시작 링크(t.me · wa.me · Telegram Web)를 만들려면 필요 — 지금은 끝 4자리만(§3 D22 · D24) | **결정(v1.28, §3 D25)** — "ERP 바이어와 연결된 고객만 전체 표시" → 화면 자료의 `phone_full` · `tg_user_id` 는 바이어(미러에 있는)에 연결된 고객만, Telegram 연락처 확인 후보도 끝 4자리 |
| Q92 | Telegram 친구 목록을 바이어와 잇는 길 | ① Telegram Desktop '데이터 내보내기'의 연락처 목록(JSON)을 화면에 올려 전화(확정) · 이름(검토)으로 맞추기 ② 화면에서 손으로 '바이어 연결' ③ 사용자 계정 세션(MTProto — 회사 계정 전체를 VM 이 쥠, 권장하지 않음) | **결정(v1.28, §3 D25)** — "MTProto" → 회사 Telegram 계정의 사용자 세션(GramJS): 연락처 맞춤(맞은 것만 저장) · 승인한 메시지 발송. 지킨 것 · 남는 위험은 D25 |
| Q93 | 대화 탭 '바이어' 목록의 범위 | ERP 바이어 전체, 또는 최근 거래 · 미수가 있는 바이어만 | **결정(v1.28, §3 D25)** — "ERP바이어 전체(국가별/텍스트 차순 정렬(오름\|내림)\|계약 내역별(최신순\|금액순\|장기 재고)" → 정렬 6가지 |
| Q94 | 계약 ↔ 거래 · 단계 제안 | ERP 계약서 번호를 거래 `erp_ref` 로 자동 제안하고, 입금 · 정식 계약 · 완납 · 출고 · 서류로 단계 7 · 8 · 10 · 13 · 14 를 제안(확정은 담당자, Q73) | **결정(v1.28, §3 D25)** — "1차 자동 제안만, 확정은 담당자>2치 ERP 연결 시: ERP 확정 거래.계약.입금.출고.서류 자동 연동" → 1차: 계약 후보 · 단계 7 · 10 · 13 제안만. 2차는 확정 아님 — 만들지 않음 |
| Q95 | 만드는 순서 | 0.9.2(Telegram 발송 + 지금 고객의 대화 시작 링크) 다음 0.10.0(바이어 연동 전체), 또는 한 번에 0.10.0 | **결정(v1.28, §3 D25)** — "한번에" → 키트 0.10.0 하나(0.9.2 봇 발송기는 만들지 않음 — Telegram 발송은 회사 계정 세션) |
| Q96 | Telegram 세션 라이브러리 GramJS 가 보관(archived) 상태 | npm 의 `telegram`(GramJS) 은 2026-07-14 부터 "archived and no longer maintained — development continues in teleproto"(개인 개발자의 포크). 0.10.0 은 2.26.22 를 정확히 고정(잠금 파일 sha512 · 설치 스크립트 실행 안 함)해 씀 — 회사 계정 전체를 쥐는 프로세스라 새 포크를 검토 없이 들이지 않음. 남는 위험: 보안 고침이 더 나오지 않음 · Telegram 프로토콜 변경으로 언젠가 깨질 수 있음 | 기본값: 2.26.22 고정 — 깨지거나 보안 문제가 알려지면 그때 teleproto(고정 판 · 코드 검토 후)로 옮김 |
| Q97 | ERP 의 '받은 금액'이 입금 전표를 포함하는가 | CRM 은 차량의 받은 금액(`received`)을 그대로 받은 금액 · 미수에 씀(전표 금액은 들이지 않음 — Q90). ERP 가 미수를 '받은 금액 + 입금 전표 합계'로 계산한다면 CRM 의 미수가 ERP 와 달라짐. 불러오기는 '전표 입금 합계가 받은 금액보다 큰 계약 n건' 이면 경고를 남김 | 기본값: `received` 그대로 — 첫 불러오기 뒤 ERP 화면의 미수금과 CRM 바이어 칸의 미수를 한 번 비교해 다르면 알려 주세요 |
| Q98 | Telegram 발송 상한 | 새 세션 · 사용자 계정의 Telegram 한도(FLOOD · PEER_FLOOD)는 공개되지 않음 — 넘으면 계정이 제한될 수 있음 | 기본값: 메시지 사이 3초 · 하루 100건(KST) · FLOOD 는 Telegram 이 말한 만큼 기다림 · PEER_FLOOD 면 24시간 멈춤(`TG_SEND_MIN_GAP_SECONDS` · `TG_SEND_DAILY_MAX` 로 바꿈) |
| Q99 | ERP 계약서 파일은 어떻게 저장되나 | ERP '클라우드' 저장이 원장과 '계약서 파일'을 PC 동기화 폴더에 둔다는 것만 앎(§3 R14 · `docs/BUYER_LINK_REVIEW.md:28`). 알려 줄 것: 위치(원장과 같은 폴더 · 하위 폴더 · 다른 폴더) · 형식(PDF · HTML · 이미지) · 단위(계약서 번호마다 · 차량마다) · 차수가 바뀌면 새 파일인지 덮어쓰는지 · '클라우드' 저장 때마다 모든 계약서를 다시 쓰는지 · 한 번에 여러 파일(차량별 · P/I + 말소증 · 수출신고필증 · B/L 등 다른 서류)을 보내는 일이 있는지 · 그 파일들도 ERP 폴더에 있는지 · 개인 정보를 가린 파일 이름 예 2개(P/I 1 · 정식 n차 1) | **결정(v1.32, §3 D28)** — 사용자 "답을 받은 뒤 파일 찾기 규칙을 정함>Automotive-ERP \| 재고관리대장 g9 참조>계약서 명 생성 규칙, 저장 위치 설명(현재 별도 Google cloud 특정 경로 폴더 저장)" → AUTOMOTIVE-ERP 규칙(R-13.5~R-13.9): `CONTRACT_{모델}_{VIN8}_{바이어}_{차수}.pdf` · `진행 중 계약서` / `완료된 계약서 › {YYYY}년{M}월`. 파일 찾기 · 계약서 발송은 키트 0.13.0 |
| Q100 | P/I 도 CRM 에서 보낼까 | CRM 은 일 마감 거울로만 바이어를 확인함 — 오늘 만든 P/I · 새 차수는 다음 마감 저장 전까지 확인 불가, 시험 원장의 P/I 줄은 계약서 번호가 비어 있음. P/I 를 보통 만든 당일 보내는지 · P/I 에도 계약서 번호(시험 원장 형식 `G9_날짜-순번` 과 같은지)가 붙는지 · 낮에 '마감 저장'을 한 번 더 해도 되는지. 가) P/I 도 1단계에 — 번호가 붙고 낮 마감 저장이 될 때만 · 나) 1단계는 정식 n차만, P/I 는 지금처럼 Telegram 앱에서 | **결정(v1.32, §3 D28)** — 사용자 "PI 발송 가능" → P/I 도 보냄(0.13.0). 다만 ERP 는 정식(FINAL) 계약서만 폴더에 올림 → P/I PDF 의 출처는 Q123 |
| Q101 | 보낸 계약서 사본을 CRM 버킷에 둘까 | 승인자가 보낼 파일을 열어 보려면 CRM 이 가진 사본이 필요(ERP 폴더는 회사 Workspace — 화면 계정과 다른 것은 추정). 사본에는 VIN 전체 · 차량번호 · 바이어 신원 · G9 입금 계좌가 있을 수 있어, Q90 의 '계약서 파일 · VIN 전체 · 차량번호 안 들임'과 '/privacy ERP 문구 그대로'를 이 사본에 한해 바꾸는 결정(PDF 안 값은 DB 로 뽑지 않음). 가) 사본 보관 + /privacy '승인한 문서를 보내고 사본을 N일 보관, 요청하면 삭제' — N: 30일 · 1년 · 계속 · 나) 사본 없이 해시만 — 미리 보기가 없어 D11 을 못 지키므로 CRM 은 보내지 않고 확인 후 대화창만 여는 안(L) | **결정(v1.32, §3 D28)** — 사용자 "계약서 사본=현재 별도 Google Cloud 특정 경로 폴더 저장>향후 GCP전용 버킷 저장 예정" → 보관은 ERP 폴더(나중에 GCP 전용 버킷), CRM 은 오래 두는 사본 없음 — 0.13.0 은 보낼 바이트만 고정하고 보낸 뒤 지움 |
| Q102 | 회사 Telegram 계정으로 파일 · 사진을 보낼까 (세션 호출 5 → 7 · 9) | 모든 바이어 대화가 있는 계정이라 파일 · 사진은 글보다 스팸 제한 · 정지 위험이 큼(D25 ② 의 '다섯 가지 호출'을 넓힘). 조건: 승인 1건씩 · 기존 대화 상대에게만 · 하루 100건 안(앨범은 장수로) · 묶음 발송 없음 · 별도 스위치. 가) 계약서 PDF 만(`upload.SaveFilePart` · `messages.SendMedia`, 5 → 7) — 사진은 STUDIO 링크 · 나) 계약서 + 대화 안 사진 앨범(+ `messages.UploadMedia` · `messages.SendMultiMedia`, 5 → 9 · 수집기가 번호판을 가린 사본만 · CRM 에 그 사본 읽기 권한 · 보낸 사본 경매장 사진 30일 · G9 촬영 1년) · 다) 둘 다 안 함 — 계약서는 확인 후 대화창만(안 L), 사진은 링크만 | **결정(v1.32, §3 D28)** — 사용자 "현재 Telegram Business 이용 중, 계약서 PDF \| 사진 STUDIO 링크" → 가) 계약서 PDF 는 회사 계정(0.13.0, 세션 호출 5 → 7) · 사진은 STUDIO 링크(0.12.0, 호출 그대로). 사진 앨범(5 → 9)은 하지 않음 |
| Q103 | CRM 화면 사용자 수 · 계약서 · 송금 안내의 2인 승인 | 화면은 배포한 계정 하나로 돎(access MYSELF) — 지금은 쓴 사람 = 승인한 사람. 계약서에는 입금 계좌가 있어 바꿔치기 파일이 가장 위험. 가) 1인 — 미리 보기 · '입금 계좌 = G9 계좌' 체크 필수 · 나) 2인 — 두 번째 승인자가 같은 웹 앱을 자기 계정으로 하나 더 배포(승인자 목록에 추가), 계약서 · 송금 안내는 쓴 사람 ≠ 승인한 사람 | **결정(v1.32, §3 D28)** — 사용자 "현재 승인 담당1인 한정" → 가) 1인. 계좌가 든 초안은 '입금 계좌 = G9 계좌 확인' 체크 없이 승인할 수 없음(0.12.0) |
| Q104 | KOLON 사진 · 출품 정보 | 이 PRD 의 결정 D19(Q69 — 3사 모두 승인 뒤 반출)와 브랜치 D24(= v1.31 의 §3 D27) ⑧ · AAA 운영 CLAUDE.md §4(KOLON 은 약관 제14조 해석대로 밖으로 안 나감)가 다름 — 브랜치 D24 가 더 최근(10-12 11:57 > D19 09:45)이고 1:1 METHOD 3 에서도 KOLON 을 뺌(KOLON_ONLY). KOLON 수집 승인(2026-09-27)은 '외부 배포 안 함'이 조건. 가) 브랜치 D24 ⑧ — KOLON 제외(이 PRD 의 D19 · Q69 결정을 바꿈; STUDIO 계약 · 수집기가 이미 거절, 지금 METHOD 3 제안에서도 KOLON 출품을 뺌) · 나) D19 — 3사: 먼저 AAA §4 · STUDIO 규칙을 고치고 제14조(사진) · K Car §15-8 · 오토벨 약관 검토를 기록한 뒤 | **결정(v1.32, §3 D28)** — 사용자 "인쿼리 입력 탐색 차량>사진전송 입력>AAA GCP버킷 저장>CRM 사진 저장 주소 참조>CRM 전송 승인>고객 정보 전송(사진+차량 정보-정규화 값)" → 문의 차량 → [사진 페이지 요청](VIS) → 수집기 → STUDIO 페이지 → CRM 승인 → T11 링크(0.12.0 — 고객 사진 페이지는 STUDIO 쪽 변경 전까지 기본 끔, Q125). KOLON 은 답에 없어 0.11.0 의 KOLON 제외(§3 D27 ⑧) 그대로 — Q124 로 다시 물음 |
| Q105 | 경매 차량 링크 · 사진(광고성 차량 제시)을 누구에게 | Q29 미정 · 지금 초안 관문은 광고 수신 거부를 보지 않음(all \| service 만). 가) 답장만 — 30일 안에 먼저 글을 보낸 고객, 광고 · 전체 수신 거부 없음 · 나) 광고 동의 기록이 있는 고객 · 다) 수신 거부만 아니면 기존 대화 상대 누구나 — 첫 줄 '[Ad] G9 AUTO TRADERS', 끝 줄 수신 거부 방법. 모두 같은 페이지 · 같은 차는 같은 고객에게 7일 1번 | **결정(v1.32, §3 D28)** — 사용자 "한정 필요 없음, 허용 가능 범위 모든 대상" → 다) 광고 · 전체 수신 거부가 아닌 모든 고객(바이어 단위 포함). 30일 답장 규칙 · 7일 1번 상한 없음 |
| Q106 | Catalogue-STUDIO 저장소를 읽기 전용으로 붙일까 · CRM 키트 0.7.1(STUDIO 시안 브랜치)을 VM 에 설치한 적이 있나 (v1.31: 없음 — VM 은 0.10.0, 0.7.1 은 0.11.0 으로 합침; v1.32 보충: 있었음 — 0.8.0 전에 0.6.3 또는 0.7.1, 키트 0.11.1 · 0.12.1 이 옛 마이그레이션 이름을 받아들임) | 이 세션에 붙지 않아 못 읽음. 확인할 것: 페이지가 경매장 사진의 번호판을 가리는지(수집기는 `plateMasked:false` 로 보냄) · 재고번호 VIS 를 보이는지 · 새 배포가 앞서 보낸 주소의 내용을 바꾸는지. 브랜치를 합칠 때 브랜치 Q79~Q88 은 Q113 부터, 브랜치 D23 · D24 는 R14 결정 다음 D 번호로 다시 매김. 가) 예 · 나) 아니요 — 세 가지를 직접 알려 줌 · 0.7.1 설치: 예(옛 마이그레이션 이름을 받아들임) · 아니요 | **결정(v1.32, §3 D28)** — 사용자 "읽기 전용 연결 추천" → 가) 읽기 전용으로 붙임 · 0.7.1 의 설치 여부는 답에 없어 기본값대로 설치하지 않은 것으로 보고 새 마이그레이션으로 합침(키트 0.11.0 — §3 D26 · D27, 0.12.0 은 그 위). 새 배포는 앞서 보낸 주소의 내용을 바꿈(사이트 주소 하나 — §3 D28) |
| Q107 | 'DM 정형 문구'와 요청 2 의 '템플릿'은 무엇 | AAA 계획의 'DM' 은 상품 DM(사진 → 카드 → 다국어 문구). AAA 출품 리스트 카탈로그(표제부 + 사진)도 '템플릿'일 수 있음. 가) 거래 진행 안내만(T01 인사 · T02 문의 접수 · T03 P/I·계약 진행 · T05 입금 확인 · T06 완납 · T07 출고·선적 대기 · T08 B/L·선명·ETA · T09 서류 · T10 감사) · 나) 차량 제안(상품 DM)만 · 다) 둘 다 — 1차는 거래 진행 안내, 차량 제안은 ② 와 함께 지금의 차량 제시(X4) 길로. '템플릿': STUDIO 페이지 · AAA 카탈로그(표제부) · 문구 | **결정(v1.32, §3 D28)** — 따로 쓴 답 없음 → 기본값 다) 그대로: 거래 진행 안내(T01~T10) + 차량 제안(T11), '템플릿' = STUDIO 페이지 |
| Q108 | 직원이 지금 쓰는 정형 문구 | Telegram Business 빠른 답장 · 인사 · 부재 메시지, WhatsApp Business 빠른 답장, 메모한 문장 — CRM 에는 없음. 가) 있음 — 보내 주시면 이름 · 번호를 빼고 v1 초안으로 다듬어 승인받음 · 나) 없음 — 9종 ko/en 초안을 새로 써서 승인받음 | **결정(v1.32, §3 D28)** — 따로 쓴 답 없음 → 기본값 나) 그대로: v1 ko/en 초안 11종을 새로 씀 — 승인 대기로 설치, `sudo g9crm templates approve` |
| Q109 | 정형 문구 언어 · 확인할 사람 | 승인자가 읽지 못하는 글을 승인하면 D11 이 형식만 남음. 가) ko · en 만 · 나) + ru(원어민 확인 뒤) · 다) + ru · ar(원어민 확인 뒤, 아랍어 오른쪽→왼쪽 미리 보기) · 라) 그 밖(es · fr 등) 지정 | **결정(v1.32, §3 D28)** — 사용자 "ko·en" → 가) ko · en |
| Q110 | 고객 문구에 금액 · 계좌 | 원칙 '거래 금액은 고객에게 가지 않음'(`storage/deals.ts:5`) · 받은 금액은 원화만 · Q97 미확인. 직원이 지금 계좌번호를 메시지로 보내는지도. 가) 넣지 않음 — 금액 · 계좌는 P/I · 계약서 파일로만 · 나) ERP 금액만 그 통화 그대로 'ERP 마감 <날짜> 기준'(잔액 · 환산은 Q97 확인 전까지 없음, 발송 직전 값이 바뀌면 멈춤) · 다) 나) + 송금 안내 1종 — 전체 계좌번호 없이 '서명한 P/I 의 계좌(끝 ****1234)로만 송금, 계좌 변경은 메시지로 하지 않음' | **결정(v1.32, §3 D28)** — 사용자 "선택>넣을 수 있음." → 금액 · G9 계좌를 선택 변수로(T04 송금 안내). 계좌는 ERP 판매자 설정에서만 · 모든 초안의 계좌 검사 |
| Q111 | 서비스 안내의 근거와 처음 보내는 상대 | 지금 '서비스 수신 동의' 기록은 0건 · 바이어 초안은 글을 보낸 적 없는 저장 연락처에도 갈 수 있음 · D25 '처음 보내는 상대에게 대량 발송 금지'. 가) 그 바이어의 ERP 계약(파기 아님)을 근거로 봄 · 글을 보낸 적 없는 상대는 하루 5명까지(정형 · 자유 모두), 승인 카드에 '첫 연락' · 나) 가)와 같되 첫 연락은 막음(상대가 먼저 글을 보낸 뒤에만) · 다) 명시 서비스 동의를 받은 고객만(지금은 아무에게도 못 보냄) | **결정(v1.32, §3 D28)** — 사용자 "CRM고객 명단은 1회 이상 계약 거래 고객, 처음 연락 상대 아님. 처음 연락 상대 표식[최초 연락]>연락 회수 제한 없음" → 근거는 ERP 계약 · [최초 연락] 표시만(막지 않음) · 하루 상한 없음 |
| Q112 | 파일 · 사진 · 정형 문구 만드는 순서 | 가) 위험 낮은 순 세 판(v1.31: 0.11.0 은 D26 · D27 합침 판이 썼으므로 다음 판은 0.12.0 부터 — 브랜치 D24 합치기는 끝남): 0.11.0 정형 문구 · STUDIO 링크(브랜치 D24 합치기) · 공통 모양(호출 5) → 0.12.0 계약서(7) → 0.13.0 사진 앨범 · 1b(9, Q102 나일 때) · 나) 한 판 0.11.0(파일 · 사진 스위치는 끈 채) | **결정(v1.32, §3 D28)** — 사용자 "0.11.0 정형 문구·STUDIO 링크 → 0.12.0 계약서 → 0.13.0 사진 앨범" → 가) 세 판 — 번호는 하나씩 밀림(0.11.0 은 웹 합치기 판): 이 판 = 0.12.0, 계약서 = 0.13.0, 사진 앨범 = 0.14.0 |
| Q113 | 웹 게시 인계의 승인 방식 | 소유자 결정 "자동 게시 범위>게시 승인 대상 전체" 는 웹의 채널 게시를 말함. WhatsApp 은 고객별 광고라 CRM 의 사람 승인(FR-6.11 · S2)을 거칠지, 승인키 승인을 발송 승인으로 볼지 | 기본값: `crm`(사람 승인). `web-key` 는 `sudo g9crm web-approval web-key` — 수신 동의 재확인 · outbox 트랜잭션은 그대로(§3 D26). v1.32: 웹 게시 인계 자체가 기본 꺼짐(`sudo g9crm web-posts on`) — 0.11.0 에서 켜 둔 VM 은 켜진 채(§3 D28) |
| Q114 | 웹 게시를 받을 사람 | WhatsApp 으로 닿고 WhatsApp 광고 · 전체 기록 중 최신이 동의인 고객 전부(같은 시각이면 철회, 예전 STOP 뒤 재동의는 받음, 그 동의와 같거나 뒤의 다른 채널 광고 · 전체 철회는 뺌), 게시 하나에 200명(최근 동의 순). 국가 · 언어 · 관심 차종으로 좁히기 · 빈도 상한은 없음 | 기본값: 그대로. 좁히는 규칙 · 빈도는 사용자 결정 뒤 |
| Q115 | WhatsApp 발송기 · 광고 템플릿 · 결제 수단 | 승인한 발송은 outbox 까지. 웹에는 `accepted` · `skipped` 만 알리고 `sent` 는 없음 | 기본값: 발송 없음(`WA_SEND_ENABLED=false`). 발송기 · 언어별 광고 템플릿 승인 · 결제 수단 등록 뒤 `sent` · `failed` 보고 |
| Q116 | 정보통신망법 제50조(Q29)가 웹 게시 광고에 적용될까 | 광고 표시 · 전송자 · 수신 거부 방법 · 야간(21시~8시) 동의. 외국 바이어에게 WhatsApp 으로 보내는 광고에 적용되는지 | 기본값: 문구에 `[Ad]` 등 광고 표시 · G9 AUTO TRADERS · 수신 거부 줄, 사전 동의 = 광고 동의 기록, 야간 동의는 발송기 몫 — 법률 확인(Q29) 뒤 정함 |
| Q117 | `crm_web_drafts` 의 승인자 이메일 · 요청자 이름 보관 기간 | 웹 감사 기록과 같은 개인 정보(이메일) | 기본값: 지우지 않음. 기간을 정하면 그 뒤 이메일만 지우는 작업을 더함 |
| Q118 | 수집기(`aaa`) · STUDIO(`studio`) MQ 접속 정보 옮기기 | 비밀번호는 MQ VM root 파일에만 있음 | 기본값: Cloud Shell 한 줄씩(`g9mq cred export aaa \| … g9 cred import-mq`, `g9mq cred export studio \| … g9studio cred import-mq`) — bootstrap 은 명령만 보여 주고 다른 VM 에 넣지 않음 |
| Q119 | MQ VM 의 Debian · RabbitMQ 판 | 소유자 답 ⑥ "MQ VM 구현 완료". Debian 12 일반 보안 지원 끝, LTS 기간 | 기본값: 지금 설치 그대로, 이번 판은 `/studio` 만 더함. 판 올리기는 새 VM · 스냅샷으로 따로 |
| Q120 | CRM 관리 화면에 사람별 로그인이 없음 — 승인한 사람의 증명 | 관리 화면에 닿는 것 = CRM VM 에 IAP SSH 할 수 있는 계정. 키는 VM 메모리를 지남 | 기본값: 웹이 승인자 이메일 + 그 사람의 키(scrypt · 5회 잠금)로 확인하고 `via: "crm"` 으로 기록. CRM VM 침해 시 입력되는 키를 가로챌 수 있음 — 키 교체 · 잠금 → **v1.45(키트 0.12.11, §3 D37) 소유자 결정 "VM 보관 + 로그인 토큰":** 전용 주소의 [사진 페이지 승인]은 사람별 Google 로그인(승인자 역할 · 30분 안 · `auth_time`)이 증명이고 키는 VM 에 보관(`sudo g9crm cred set studio-key`), 요청한 계정 = 등록된 STUDIO 멤버(Q208). STUDIO 감사에는 등록된 이메일 · `via: "crm"` 으로 남음(키를 넣은 것과 같음 — 누가 눌렀는지는 CRM `crm_web_drafts.approve_requested_by` 와 진행 단계 `crmApproveRequest`). CRM VM 침해 시 키 없이도 고객 페이지 배포 가능(위험 받아들임) — 키 교체(STUDIO 에서 바꾸고 다시 등록 — 바꾸지 않은 VM 은 한 번 거절된 뒤 멈춤) |
| Q121 | 응답 없이 끝난 승인(시간 초과 · 끊김)의 배포 여부 | 한 번만 보내므로 CRM 은 그 자리에서 결과를 모름 | **닫힘**: `approve_failed`(`http-0`) 뒤 같은 승인자가 다시 승인하면 웹이 이미 한 배포를 200 `already: true` 로 다시 알려 줌(키 다시 확인, 두 번 배포 없음) → `released` · `draft.released` 한 번 |
| Q122 | 웹의 CRM 시안 대체(사이트마다 가장 나중 CRM 시안만 승인)를 CRM 이 아는 길 | 웹 `registerDraft` 는 대체를 MQ 로 알리지 않음 | 기본값: 같은 사이트의 새 `draft.ready` 로 추정(봉투 시각 · 미리보기 만료가 둘 다 앞선 줄만) + 승인 때 409 `superseded`. 계약 `g9-studio/1` 에 대체 알림을 더할지는 세 저장소 함께 |
| Q123 | P/I PDF 는 어디서 오나 | Q100 "PI 발송 가능" 이지만 ERP 는 정식(FINAL) 계약서만 클라우드 폴더에 올림(AUTOMOTIVE-ERP R-13.7 — 대표 차량 · FINAL · 검사 범위). P/I 의 파일 이름 규칙(`PI_{모델}_{VIN8}_{바이어}.pdf`, R-13.6)은 이미 있음. 가) ERP 가 P/I 도 올림 — AUTOMOTIVE-ERP 쪽 고침(올리는 대상에 잠긴 P/I 를 더하고 폴더를 정함) · 나) 담당자가 CRM 화면에서 P/I PDF 를 올림(검토 3.2 안 C — 아무 PDF 나 올릴 수 있어 Q89 'ERP 원본'과 어긋남) · 다) P/I 는 CRM 에서 보내지 않음(지금처럼 Telegram 앱에서) | 기본값: 가) — 0.13.0 은 정식(FINAL)부터 만들고, ERP 가 P/I 를 올리기 시작하면 더함. 그 전에는 다) |
| Q124 | KOLON 사진 · 출품 정보 (다시 묻기) | Q104 답에 KOLON 이 없음. 이 PRD 의 D19(Q69 — 3사 모두 CRM 승인 뒤 반출)와 §3 D27 ⑧ · STUDIO · AAA 규칙(AAA 운영 CLAUDE.md §4 · STUDIO 계약 — KOLON 은 약관 제14조 해석대로 안에만, 2026-09-27 수집 승인의 조건 '외부 배포 안 함')이 다름. 키트 0.11.0(§3 D27)부터 KOLON 은 두 길 모두에서 빠짐 — 웹(STUDIO) 길은 요청 때 거절, 1:1 METHOD 3 는 KOLON 출품을 계획에 넣지 않음(추천이 KOLON 뿐이면 영업 담당자 `KOLON_ONLY`) · KOLON 출품 키가 든 계획은 승인 불가(`KolonLotError`). 0.12.0 도 그대로(사진 페이지 요청도 KOLON 만인 차는 거절). 가) 지금 그대로 — KOLON 제외(D27 ⑧, D19 · Q69 를 바꿈) · 나) D19 로 되돌림 — 1:1 발송은 3사(제14조 · K Car §15-8 · 오토벨 약관 검토를 기록, AAA §4 · STUDIO 규칙과는 1:1 에서만 다르게 둠) | 기본값: 가) 지금 그대로(KOLON 제외) — 답 전까지 · **v1.36(2026-10-19): 사진 페이지는 답 — "고객 사진 페이지에 경매장 사진도 넣음(K Car.오토벨.KOLON 모두 포함)"(§3 D29) — 0.12.3 이 CRM 의 KOLON 거절을 뺌. 남은 것: ① 1:1 차량 제시의 KOLON 제외(D27 ⑧) ② 2026-09-27 KOLON 수집 승인 조건(외부 배포 안 함)과 약관 제14조 해석 — 수집기 · STUDIO 가 KOLON 거절을 풀기 전에 소유자 확인** **v1.37 닫음(§3 D30):** 소유자 원문 — 이 세션 "1:1 제시도 KOLON 포함", 수집기 세션 "KOLON 사진 포함=기본 값, KOLON 금지 조항은 상업적 용도로 재사용 불가 의미 > 차량 판매 목적 배포용은 무관함", Catalogue-STUDIO 세션 "KOLON 사진은 외부 배포 가능함 …" — 키트 0.12.4 가 1:1 제시 · 사진 폴더 요청의 KOLON 제외를 뺌, 수집기 v7.12.18 · STUDIO 0.3.1 도 KOLON 포함 |
| Q125 | 고객 사진 페이지를 켜기 위한 STUDIO · 수집기 쪽 변경 | §3 D28 '고객 사진 페이지를 끈 채 내는 까닭'의 네 제약(공개 홍보 사이트 재고 칸 교체 · 켜 둔 채널 자동 게시 · 사이트 주소 하나라 앞서 보낸 링크가 바뀜 · VIS 요청에 경매장 사진 없음). 필요한 변경: ① 요청마다 페이지 주소(사이트 첫 주소가 아닌 경로 · 채널 — 다른 배포가 앞서 보낸 링크를 바꾸지 않게) ② 고객 대상(계약 칸 `audience: customer` 같은 것)이면 자동 게시 없음 · 홍보 사이트 재고 칸을 바꾸지 않음 ③ VIS 요청에 K Car · 오토벨 경매장 사진(수집기 `photos/` 추출 폴더 — 번호판 가림 설정 그대로) ④(선택) 웹 콘솔 배포 · 되돌리기를 CRM 이 알 길(배포 알림 또는 서명한 운영 버전 읽기). Catalogue-STUDIO 는 이 세션에 읽기 전용(Q106), 수집기는 AAA 저장소 — 이 저장소에서는 바꿀 수 없음 | 기본값: 고객 사진 페이지 **끔**(`STUDIO_CUSTOMER_PAGES=false`). 사용자께서 STUDIO · AAA 세션에 ①~③ 을 맡겨 주시면, 그 판이 나온 뒤 CRM 계약을 맞추고 `sudo g9crm studio pages on` · **v1.36(2026-10-19): 길이 정해짐(§3 D29) — STUDIO 0.3.0 · 웹 설치 키트 0.1.10 · 수집기 새 판(Catalogue-STUDIO · AAA 세션)과 CRM 다음 판(draft.ready 새 칸 · 번호판 확인 · crmRemovePage · 켜는 조건). 0.12.3 은 사진 정보 확인만** **v1.37:** CRM 몫(번호판 확인 · 페이지 주소 · 거래 종료 삭제)은 키트 0.12.4 로 끝 — 남은 것은 STUDIO 0.3.0(0.3.1) · 웹 설치 키트 0.1.10 · 수집기 v7.12.18 설치 뒤 소유자가 `sudo g9crm studio pages on` |
| Q126 | 고객이 보낸 첨부(`media/telegram/`)의 보관 기간 | 0.12.0 부터 회사 계정이 보낸 첨부(echo)는 내려받지 않음. 고객이 보낸 첨부(서명본 · 신분증 · 사진 등 20MB 이하)는 지금도 CRM 버킷에 기한 없이 — 버킷 수명 규칙은 `requests/` 30일뿐. Q101 은 계약서 사본에 대한 답이라 받은 첨부는 따로. 가) 90일 · 나) 1년 · 다) 계속(대화 기록과 같게) — 어느 쪽이든 요청하면 지움 | 기본값: 답 전에는 지금처럼(기한 없음). 답에 따라 버킷 수명 규칙(`media/telegram/` N일)과 지우기 명령 · (키트 0.12.11) 화면 사본 `previews/` 는 14일(소유자 답 "눌러서 보기 · 14일" — §3 D37) — 원본은 이 답 전까지 그대로 |
| Q127 | ERP 일 마감 원장에 판매자 설정(`settings.seller`)이 들어 있나 | ERP 규칙서(D-2.12 · D-7.5)로는 설정에 판매자 정보가 있고 기본값은 앱이 읽을 때 채움 — 기초 정보 › 판매자 정보를 한 번도 저장하지 않았으면 내보낸 원장에 `settings.seller` 가 없을 수 있음. 없으면 CRM 에 G9 계좌가 없어 T04 를 거절하고, 계좌로 보이는 숫자가 든 초안도 모두 거절 | 기본값: 첫 불러오기 뒤 `sudo g9crm status` 의 `[ERP 원장]` 아래 판매자 줄(`바이어 N · 계약 M — …` 다음 줄)로 확인(`판매자 계좌 …NNNN` 이면 됨 · `판매자 계좌 없음 …` 이면 ERP 기초 정보 › 판매자 정보를 한 번 저장하고 다음 마감 저장). 그때까지 T04 는 쓰지 않음 |
| Q128 | 병합 방향 | 선택지: 가) C 공유 계약 — A 의 크기로 시작(4장) · 나) A 다리만 · 다) B 클라우드 ERP 로 합치기 · 라) 지금 그대로(마감 원장 거울만) · 까닭: 두 심사 모두 최고 점수 · ERP 를 바꾸지 않고 CRM 부터 · 되돌리기 쉬움 · 클라우드 ERP 뒤에도 어댑터만 바꿈. Q89 '읽기 전용'은 '쓰지 않고 제안만'으로 읽음 (`docs/CRM_ERP_MERGE_REVIEW.md` 6장) | 기본값: 가) — 결정 전에는 만들지 않음 |
| Q129 | 확인해 주실 것(사실) | 선택지: ① g9-crm-drive 에 공유한 폴더가 ERP '클라우드 JSON 폴더' 자체인지 — 하위 · 복사 폴더가 아닌지(Drive 웹에서. ERP 는 실시간 사본과 마감 사본을 같은 폴더에 씀 — R-15.2a ③ · D-1.1) ② `cloudAuto` 가 켜져 있나 · 일 마감 때 'JSON 업로드'를 매일 켜나 · 최근 마감 결과의 JSON 원장 칸이 '완료'인지 ③ (열린 Q127 로 — 여기서 다시 묻지 않음) ④ 원장 JSON 파일 크기(MB) ⑤ `start_ledger.bat` 의 대상 파일 이름(주소 · origin 은 RUNBOOK §1 · §2) ⑥ 같은 원장을 다른 PC · 브라우저에서도 여나 ⑦ (열린 Q97 로 — 여기서 다시 묻지 않음) ⑧ g9-crm VM 에 설치된 판(`sudo g9crm version` 또는 `status` 의 `[키트]` 줄 · `.kit_version`) — 0.12.x 전이면 판매자 계좌 거울 · 정형 문구 관문이 없음 · 까닭: 공유 범위 · 신선도 · 원장 파일 내려받기 상한 64 MiB · 120초(`ERP_DRIVE_MAX_BYTES` — 넘으면 불러오기 실패) · 5분 주기면 전송량 6배 · origin · 덮어쓰기 경합 · 설치 판이 모두 여기에 달림 (`docs/CRM_ERP_MERGE_REVIEW.md` 6장) | 기본값: ① · ② · ④ · ⑤ · ⑥ · ⑧ 의 답 전에는 실시간 사본 읽기 · 축소 파일 · v133 교체를 하지 않음(Q127 · Q97 은 그 질문의 기본값대로) — 결정 전에는 만들지 않음 |
| Q130 | 공용 바이어 키 | 선택지: 가) ERP 고객 id(K id) + 지문(createdAt 날짜 · 처음 본 code)으로 키를 옮김 — 옮길 곳: `crm_buyer_links` · `crm_tg_account_contacts` · `crm_erp_buyers/contracts` · 발송 기록 `data.buyer_code` · 지문 v 올림(한 트랜잭션) · 나) 바이어 코드 유지 · 까닭: 코드는 바뀌고 병합되며, 코드를 바꿀 때 옛 코드가 별칭으로 남는지 규정집에 없음 · 지금도 별칭이 남는 이름 변경은 손 연결이 따라감(`buyers/link.ts`) — 별칭 없이 바뀌거나 병합될 때만 끊김 · K id 도 최대값+1 이고 createdAt 은 날짜뿐이라 지문이 필요 (`docs/CRM_ERP_MERGE_REVIEW.md` 6장) | 기본값: 가) — 결정 전에는 만들지 않음 |
| Q131 | 계약 고정 키 | 선택지: 가) v133 에서 `ctDoc.uid` 를 처음 만들 때 한 번 찍음 — 그 전에는 대표 vid + `ctDoc.createdAt` 지문, 보관 계약은 `ctArch.id` · 나) 계약서 번호 유지(P/I 연결 불가 · 번호가 바뀌면 끊김 그대로) · 까닭: 계약서 번호는 다시 매기고 지워짐(R-13.5) · 입금된 P/I 거래를 걸 수 있게 됨(입금 전 P/I 는 Q137 의 P/I 줄을 들일 때만) · 다중 P/I(R-13.10)로 합쳐진 P/I 는 `replaced_uids` 로 따라감 (`docs/CRM_ERP_MERGE_REVIEW.md` 6장) | 기본값: 가) — 결정 전에는 만들지 않음 |
| Q132 | ERP v133 범위 | 선택지: ① `ctDoc.uid`(다중 P/I 대체 때 옛 uid 보관) ② 페이로드 `app_build` ③ id 재사용 막기 ④ [CRM 제안] 창 ⑤ 판매자 SWIFT ⑥ 축소 공유 파일(일 마감 업로드 옵션 안 체크 · 별도 폴더) ⑦ P/I 도 Drive 에(Q123 — R-13.7 변경) ⑧ 계약서 업로드 뒤 마감 사본 다시 쓰기(R-15.2a ③ 순서 — 마감 사본의 `ctDoc.drive` 를 그 마감 것으로) · 또는 v133 을 하지 않음 · 까닭: ①~③ 은 작고 키 문제를 뿌리에서 풂 · ④ 는 이미 있는 함수를 씀 · ⑥ 을 켜면 CRM 은 그 폴더만 보고(원래 폴더 공유는 끊음), 파일이 없는 날은 직전 거울을 두고 '마감 오래됨' 경고만 — 전체 원장으로 돌아가는 길을 남기면 Q90 이점은 부분적 · ⑦ 은 계약서 규칙 변경(R-13.7)이라 규정집 먼저 — Q123 기본값 가) 를 실을 ERP 판이 v133 뿐 (`docs/CRM_ERP_MERGE_REVIEW.md` 6장) | 기본값: ①~⑥(④ 는 Q133 이 다) 이면 넣지 않음) · ⑦ 은 Q123 이 가) 이면 v133 에 함께(규정집 R-13.7 먼저), 아니면 뺌 · ⑧ 은 선택 — 결정 전에는 만들지 않음 |
| Q133 | CRM → ERP 제안 길을 열지 · 범위(열린 Q79 ④ — ERP 로 보낼 값의 범위 — 에 답하는 일. 지금 피드는 ④ 가 정해지기 전이라 개인정보를 뺐음(ERP_INTERFACE §6) — ERP 가 같은 회사의 로컬 앱으로 확인됐으니 Q79 ① · ④ 를 함께 닫음. 이름 · 전화 · @username 이 ERP 로 감) | 선택지: 가) 연락처 갱신 + 새 바이어 · 나) 가) + 거래 ↔ 계약 연결 · P/I 작성 요청 · 진행 목록 · 다) 열지 않음 — CRM 화면에 목록만, 운영자가 보고 ERP 에 손으로 · 까닭: ERP 는 같은 회사의 내부 시스템이고 운영자가 미리 보고 체크해서만 반영함 · P/I 는 ERP 계약서 창에서 만드는 일이라 요청 목록의 실익은 써 본 뒤 (`docs/CRM_ERP_MERGE_REVIEW.md` 6장) | 기본값: v133 전에는 다), v133 뒤 가) — 결정 전에는 만들지 않음 |
| Q134 | 제안 전달 통로 | 선택지: 가) 복사 · 붙여넣기 · 나) 파일 받기(.json — PC 에 남음) · 다) Drive '보낼 함'(g9-crm-drive 쓰기 권한 + 서비스 계정 저장 용량 → Workspace 공유 드라이브, ERP 가 시작 때 읽는 패치가 하나 더) · 까닭: Drive 쓰기 권한을 새로 주지 않음 · 흔적이 가장 적음 (`docs/CRM_ERP_MERGE_REVIEW.md` 6장) | 기본값: 가)(나)는 Apps Script 에서 막히지 않을 때 보조) — 결정 전에는 만들지 않음 |
| Q135 | ERP 내장 주소록 업데이트(`PENDING_CONTACTS`) | 선택지: 가) CRM 연락처 제안으로 대체(상수는 새 빌드로만 바뀌고 만드는 절차가 저장소에 없음) · 나) 둘 다 둠. 그리고 상수의 출처 · 갱신 방식을 알려 주세요 · 까닭: 운영자가 정한 방식이라 바꾸려면 결정이 필요 · 상수의 출처를 모름 (`docs/CRM_ERP_MERGE_REVIEW.md` 6장) | 기본값: 나) — 단계 5 뒤 제안 왕복을 2주 써 본 뒤 가) — 결정 전에는 만들지 않음 |
| Q136 | 신선도 | 선택지: 가) 마감 원장만(Q88) + 마감 오래됨 경고(마감일 뒤 영업일 2일 — R-22.2 공휴일 포함) · 나) 실시간 사본도 화면 참고용 '미마감'으로(정형 문구 · 관문은 마감본만) · 다) 낮에 마감 저장을 한 번 더. 그리고 그 경고가 T03~T09 에서 '경고만(승인 카드에 표시) · 막지 않음'인지 '막음'인지 · 까닭: 실시간 사본은 반쯤 쓰인 파일 · 마감 전 값 · 원장 전체를 자주 내려받음 · 폴더 권한이 풀리면 알림 없이 멈춤(머리글 경고만 — 일 마감은 권한을 묻지 않아 마감 사본도 같음) · ERP 는 마감일을 건너뛸 수 있어(R-15.1) 달력 2일이면 주말 · 연휴 뒤 늘 걸리고, 막는 쪽이면 월요일 오전 T03~T09 가 멈춤 (`docs/CRM_ERP_MERGE_REVIEW.md` 6장) | 기본값: 가) · 경고만 — Q129 ① · ④ 확인 뒤 나) — 결정 전에는 만들지 않음 |
| Q137 | 재고 복귀 파기 · 입금 전 P/I · 말소일 · 파일 위치를 거울에(Q90 확장) | 선택지: 가) 들임 — ctArch(id · date · why · no · customer · createdAt · vids — vins · html · doc · 금액은 뺌) → '파기(재고 복귀)'(저장 모양: 별도 표 — 보관 계약 id PK + vids[] + buyer 키 — 또는 `crm_erp_contracts` PK 를 (contract_uid, erp_vid)로 바꾸며 close_kind · status CHECK · `ErpCloseKind` 를 고치는 마이그레이션) + 두 파기 모두 그 거래에 '취소' 제안 · 미판매 차량 중 `ctDoc.type=PI` 인 대표 · 포함 차량을 P/I 줄로 · 말소일 → 단계 14 제안 · `ctDoc.drive`(name · root · mf — 힌트, 발송 전 폴더 다시 확인) · 나) 지금 그대로 · 까닭: 거울에서 계약이 사라지는 틈 · 지금 표는 차량 한 대에 한 줄(PK erp_vid)이라 보관 계약 줄이 그 차량의 지금 계약 · 다른 보관 계약과 겹침 · 입금 전 P/I(Q100 당일 P/I)는 거울에 없음 · 단계 14 제안 불가 · 0.13.0 의 파일 찾기 (`docs/CRM_ERP_MERGE_REVIEW.md` 6장) | 결정(v1.43 · §3 D35 — "견적과 계약 내역은 ERP 연동 진행"): **입금 전 P/I 를 거울에** — 미판매 차량의 P/I(대표 차량 + 포함 차량, 상태 견적 · P/I 발행일 · ERP 가 매기면 P/I 번호). 재고 복귀 파기(ctArch) · 파일 위치는 그대로 결정 전 |
| Q138 | 판매자 SWIFT(Q127 과 함께) | 선택지: 가) ERP 판매자 정보에 SWIFT 칸(v133 · D-7.1) · 나) CRM T04 에서 SWIFT 줄을 뺌 · 까닭: v132 에 칸이 없어 거울 값이 늘 비어 있음 (`docs/CRM_ERP_MERGE_REVIEW.md` 6장) | 기본값: 가) — 결정 전에는 만들지 않음 |
| Q139 | CRM 거울 보강을 어느 판에 | 선택지: 가) 계약서 발송에 꼭 필요한 것(VIS · `ctDoc.drive` · 계약 지문)은 0.13.0 에, 나머지(키 · restocked · 신선도 · 어댑터)는 새 판 · 나) 모두 0.14.0(사진 앨범) 뒤 새 판 · 다) 모두 0.13.0 에 · 까닭: 0.13.0 이 VIS 를 어차피 더함 · 0.13.0 · 0.14.0 의 번호와 범위는 그대로 (`docs/CRM_ERP_MERGE_REVIEW.md` 6장) | 기본값: 가) — 새 판 번호는 결정 뒤 — 결정 전에는 만들지 않음 |
| Q140 | 'CRM' 이라는 이름(세 곳) | 선택지: 가) ERP 메뉴를 '고객 · 계약'으로(v133 화면 문구 · 규정집 01 · R-05.1 · ERP `CLAUDE.md` §2-6 '종결은 CRM › 계약서 관리'도 고침) · 나) ERP 는 그대로 두고 문서에서만 'ERP 고객 · 계약 메뉴' · 'CRM(에이전트)' · 'AAA 마킹 엔진'으로 구분 · 까닭: 운영자가 정한 운영 규칙의 문구이고 기능은 같음 · v133 을 작게 (`docs/CRM_ERP_MERGE_REVIEW.md` 6장) | 기본값: 나) — 클라우드 ERP 때 가) — 결정 전에는 만들지 않음 |
| Q141 | 클라우드 ERP 전환(2026-09-22 결정) | 선택지: 가) 그대로(Rust) — 시점을 알려 주시면 v133 을 거기에 맞춤(곧 시작이면 ①~③ 만) · 나) 언어를 CRM 과 같은 TS 로 · 다) 미룸 — C 로 운영 · 까닭: 결정 기록은 Rust · 코드는 아직 0 · 계약 셋은 어느 쪽이든 그대로 씀 (`docs/CRM_ERP_MERGE_REVIEW.md` 6장) | 기본값: 가) · 시점이 정해지지 않았으면 C 로 운영 — 결정 전에는 만들지 않음 |
| Q142 | 클라우드 ERP 를 둘 곳 · DB · 직원 접속 | 선택지: 가) CRM GCP 프로젝트의 VPC 안 별도 VM · 별도 DB — 통로는 VPC 안 HTTPS 또는 MQ vhost `/erp` · 나) g9-crm VM · 같은 PostgreSQL(안 B) · 다) ERP 결정 #1 대로 다른 계정의 클라우드. 직원 접속: 공개 443 · IAP 등 공개하지 않는 길 · 까닭: 회계 원장을 웹훅 받는 VM 과 떼어 놓음 · Q53 W2′ · D5 그대로 · 같은 프로젝트라 IAM Credentials · MQ 를 함께 씀 · 가) 는 ERP 결정 #1(호스팅: 개인 계정의 클라우드 VM 1대 · Docker Compose — HANDOVER §3 '바꾸지 않는다')을 바꿈 — 소유자 결정 필요 (`docs/CRM_ERP_MERGE_REVIEW.md` 6장) | 기본값: 가) · 직원 접속은 공개 443 없는 길 — 결정 전에는 만들지 않음 |
| Q143 | 벡터 · 추천 | 선택지: 가) ERP 설계의 코드북 v1.0.0(384차원) · 외부 임베딩 API 안을 버리고 AAA v6 공간(CRM vector(576))으로 · `recommend_stock` 은 CRM 쪽 · 미판매 재고 목록(원가 제외)은 클라우드 ERP 때 들임 · 나) 가) + 재고 목록을 지금 거울에 · 다) ERP 설계대로 따로 · 까닭: 같은 차를 두 벡터 공간에 두면 결과가 다름 · 경매 데이터는 외부 API 로 보내지 않음(AAA §4) · 가) 는 ERP 결정 #5(코드북 v1.0.0 채택 — HANDOVER §3 '바꾸지 않는다', 12장 '임베딩 모델은 바꾸지 않는다')를 바꾸는 결정 — 기본값을 고르기 전에 소유자 확인 필요 (`docs/CRM_ERP_MERGE_REVIEW.md` 6장) | 기본값: 가)(소유자 확인 뒤) — 결정 전에는 만들지 않음 |
| Q144 | 확인해 주실 것(사실) | 선택지: ① MQ VM `sudo g9mq status` 의 [키트] 판 · [vhost] 가 `/vector` · `/crm` · `/studio` 셋인지 · [인증서] 만료일 · [큐] 대기 · DLQ 건수 ② 운영 RabbitMQ 판(`sudo rabbitmq-diagnostics -q server_version`) — Q119 에 답할 때 함께 ③ 수집기 탐색 worker(`g9-aaa-search`)가 운영에서 도는지 ④ (Q142 의 사실 확인 — 가) · 다) 를 고를 때) 클라우드 ERP 를 둘 계정이 g9auto 프로젝트를 가진 계정과 같은지 · 다르면 어느 클라우드인지 — 판 · 날짜 · 개수만, 주소 · 비밀번호 · 큐 내용은 보내지 않음 · 까닭: 시험은 3.12.1 로만 했고 운영 판(3.10 계열?)의 reject-publish · topic 권한 동작은 미확인 · 감시가 없어 대기 · DLQ · 만료일은 직접 봐야 앎 · ④ 가 MQ 가능 여부를 정함 (`docs/CRM_ERP_MQ_REVIEW.md` 8장) | 기본값: 답 전에는 `/erp` 키트를 만들지 않음 — 결정 전에는 만들지 않음 |
| Q145 | HTML 단계(v132 · v133)의 운반 | 선택지: 가) MQ 안 씀 — 계약 모양 · CRM 받는 코어만 지금(H0) · 나) CRM VM 이 마감 파일을 읽어 `/erp` 에 대신 발행(H1) · 다) 운영자 PC 상주 중계(H2) · 라) 브라우저가 Web-STOMP/MQTT 로 직접(H3) · 까닭: 브라우저 탭과 사람뿐인 끝에서 MQ 는 얻는 것이 없음 · 나) 는 받을 쪽이 CRM 자신 · 다) 는 2~3주 · PC 에 비밀번호 · 라) 는 '공개 IP 없는 MQ' 를 뒤집음(3.2) (`docs/CRM_ERP_MQ_REVIEW.md` 8장) | 기본값: 가) — 결정 전에는 만들지 않음 |
| Q146 | 클라우드 ERP 뒤 운반 모양 | 선택지: 가) B 뼈대 + A 장치(4장 — 얇은 알림 · 끌어오기 · 제안 수신함 + epoch · 판 규칙 · 맞춤 검사 · 층 분리 · ID 토큰) · 나) A 상태를 싣는 사건 · 다) B 그대로 · 까닭: 두 심사 모두 B 를 뼈대로, A 의 장치를 접붙이라고 함 · 브로커에 이름 · 금액이 남지 않고 기준 기록이 ERP 에 있음 (`docs/CRM_ERP_MQ_REVIEW.md` 8장) | 기본값: 가) — 결정 전에는 만들지 않음 |
| Q147 | `/erp` 를 언제 붙일까 | 선택지: 가) 클라우드 ERP 첫 판부터 `/erp` 알림 + 끌어오기 · 나) 첫 판은 HTTPS 폴링(`GET /changes` 1~5분)만, 두 번째 소비자 · 1분 안 반영이 필요해지면 `/erp` · 다) MQ 안 씀 · 까닭: 계약 · 받는 코드는 어느 쪽이든 같음 · 운영할 통로를 하나로 시작 · 하루 수십 건(추정)이면 폴링도 거의 같은 결과 · 소유자 원문('추후 MQ')보다 MQ 를 늦추는 권장 — 기본값대로면(Q157 '다른 소비자 없음') `/erp` 는 붙지 않음. 가) 를 고르면 단계 8 을 단계 5 · 6 과 함께(CRM 3~5일 · ERP 3~4일 더) (`docs/CRM_ERP_MQ_REVIEW.md` 8장) | 기본값: 나) — 결정 전에는 만들지 않음 |
| Q148 | 계약 이름 | 선택지: 가) 병합 검토의 세 이름(`g9-erp-events/1` = 알림 봉투 · `g9-erp/1` = 끌어오는 본문 · `g9-crm-proposals/1` = 제안) · 나) kind 하나 `g9-erp/1`(설계 A) · 까닭: 이미 문서로 정한 이름의 뜻을 바꾸지 않음 · 사본이 갈라지지 않게 (`docs/CRM_ERP_MQ_REVIEW.md` 8장) | 기본값: 가) — 결정 전에는 만들지 않음 |
| Q149 | `/erp` 에 싣는 값(AC-14 를 `/erp` 까지 — 새 AC-68) | 선택지: 가) id · 종류 · 판 · 순번 · 사건 이름만(4 KiB strict) · 나) 상태 전체(연락처 · 계좌 전체만 뺌) · 다) 나) + 제안의 연락처 · 까닭: 브로커 디스크 · DLQ(7일)도 데이터 저장소(R3) · 바이어 코드에 영문 이름이 들어 있음 · MQ VM 에 감시 · 백업 · 디스크 스냅숏이 없음 (`docs/CRM_ERP_MQ_REVIEW.md` 8장) | 기본값: 가) — 결정 전에는 만들지 않음 |
| Q150 | 클라우드 ERP 뒤 제안 통로(Q134 의 클라우드 몫) · 승인자 표기 | 선택지: 가) ERP 제안 수신함 HTTPS POST(INSERT 전용) + 결과는 `proposal.decided` 알림 · 나) `/erp` 메시지에 제안 본문. 승인자: 본문의 approver 는 ERP 에서 불투명 id 로 바꿔 저장 · 결과 알림 · 로그에는 직원 역할만 · 까닭: 이름 · 전화가 브로커에 7일 남지 않음 · 병합 검토 §4.3(요청 수신함은 INSERT 만)과 같음 · HTML 단계는 Q134 기본값(복사 · 붙여넣기) 그대로 (`docs/CRM_ERP_MQ_REVIEW.md` 8장) | 기본값: 가) — 결정 전에는 만들지 않음 |
| Q151 | 읽기 API · 제안 POST 의 인증 · TLS | 선택지: 가) CRM VM 서비스 계정 ID 토큰(audience 예 `g9-erp-crm`) + VPC 안 HTTPS(ERP 내부 CA — CA 는 접속 정보 한 줄로) · 나) ID 토큰 + VPC 안 평문 http(X5 · Q60 처럼) · 다) 고정 서비스 토큰 · 까닭: 공유 비밀 없음(X5 선례) · 이 길로 판매자 계좌 전체 · 바이어 연락처가 지나감 · `default-allow-internal` 이 있는 VPC 에서 ERP 차단 규칙과 함께 둘 겹 (`docs/CRM_ERP_MQ_REVIEW.md` 8장) | 기본값: 가) — 결정 전에는 만들지 않음 |
| Q152 | 클라우드 뒤 신선도(Q136 이어) | 선택지: 가) T03~T09 · 관문은 `basis=closing` 만, 지금 값은 실시간 층(화면 · 단계 제안) — T04 는 판매자 실시간 sync_rev 가 마감본보다 앞서거나 끌어오지 못한 알림이 있으면 막음 · 나) 커밋된 지금 값도 관문에 · 까닭: Q136 의 근거(반쯤 쓰인 파일)는 클라우드에서 사라지지만, 마감 전 값으로 돈 문구가 나가는 위험은 남음 · 계좌는 틀리면 돈이 잘못 감 (`docs/CRM_ERP_MQ_REVIEW.md` 8장) | 기본값: 가) · 2주 병행 뒤 다시 — 결정 전에는 만들지 않음 |
| Q153 | 보관 · 재생 기간 | 선택지: ERP 변경 목록 30일 · 커서가 오래되면 410 → 전체 스냅숏 · `crm.erp` TTL 없음 · 10000건 넘으면 reject-publish · DLQ 7일 · 1000건 · CRM 받은 기록 30일 · gone 30일 뒤 정리 · 제안 만료 14일 · 까닭: WAL 30일 · `studio-dlq` 와 같은 값 · 큐가 차도 조용히 버리지 않고 ERP outbox 가 보관 (`docs/CRM_ERP_MQ_REVIEW.md` 8장) | 기본값: 그대로 — 결정 전에는 만들지 않음 |
| Q154 | ERP 가 CRM 거래 피드(`erp-feed/0.1`)를 받을지 | 선택지: 가) 열지 않음(Q79 ③ 뒤) · 나) `deal.changed` 알림 + CRM 내부 읽기 엔드포인트(CRM 에 VPC 로 열린 HTTP 가 새로 생김 — 지금 관리 화면은 루프백뿐) · 다) `erp-feed` 항목을 그대로 `/erp` 에(customer_id 뿐 · 금액 있음) · 까닭: 지금 읽는 쪽이 없음 · 공격면을 늘리지 않음 (`docs/CRM_ERP_MQ_REVIEW.md` 8장) | 기본값: 가) — 결정 전에는 만들지 않음 |
| Q155 | ERP 쪽 결정의 순서 · 원칙 해석 | 선택지: 가) ERP PRD §0 에 결정 줄(Q142 결과 — 가) 이고 g9auto 계정이 결정 #1 의 개인 계정과 다르면(Q144 ④) 결정 #1 수정 · 직원 접속을 공개 443 없는 길 · IAP SSH 로 하면 ARCHITECTURE §5 · PRD §5 수정 · Q143 가) 면 결정 #5 · HANDOVER §3 수정 · (v133 ⑦ 을 하면) HANDOVER §3 'Drive 에는 FINAL 만' 수정 · 결정 #3 'MCP 로만'은 낙찰북에만 · 서비스 토큰에 제안 INSERT 스코프 · CRM JSON 스키마를 ERP 코드의 기준으로 둘지(정하기 전에는 규정집 D-10) · MQ 비밀번호를 `.env.enc` 밖 Docker secret 으로 둘지)과 규정집 D-10 · D-8.7 · R-21.4 초안을 코드 · MQ 키트보다 먼저 · 나) 'MCP 로만'을 CRM 연동에도 — 같은 계약을 MCP(Streamable HTTP) 위로만, MQ 안 씀 · 까닭: ERP 규칙: 결정이 바뀌면 PRD §0 먼저(`ARCHITECTURE.md` 머리) · 규칙은 규정집 먼저(`CLAUDE.md` §2-1) · '낙찰북은 MCP 로만'(§2-7)은 낙찰북을 두고 쓴 말 — 소유자 확인 필요 (`docs/CRM_ERP_MQ_REVIEW.md` 8장) | 기본값: 가) — 결정 전에는 만들지 않음 |
| Q156 | `/erp` 와 함께 닫을 MQ 운영 공백 | 선택지: ① 인증서 만료 30일 전 경고(`g9crm status` · 알림) ② MQ VM 디스크 스냅숏 일정(Q51 의 MQ 몫). 5671 좁히기 · `/vector` DLQ 기한 · 비밀번호 저장은 Q46 · Q49 · Q45 그대로(이 검토는 바꾸지 않음 — 좁히기의 방법은 6.2: 출발 태그 또는 출발 서비스 계정, Q46 기본값은 서비스 계정) · 까닭: ERP 사건이 지나가면 MQ VM 이 업무 길이 됨 · 인증서가 만료되면 알림이 조용히 멈춤 · 태그 규칙을 더하는 것만으로는 좁혀지지 않음 (`docs/CRM_ERP_MQ_REVIEW.md` 8장) | 기본값: ① · ② 는 `/erp` 키트에 — 결정 전에는 만들지 않음 |
| Q157 | ERP 자료의 다른 소비자 | 선택지: STUDIO 웹 재고 피드 · AAA 매입 표시 등이 ERP 자료를 받을 계획이 있는지 · 까닭: 두 번째 소비자가 Q147 의 '`/erp` 를 붙일 때'를 정함 · CRM · ERP 문서에서 그런 계획은 못 찾음(옛 AAA crm-agent PRD 의 '재고관리대장 차량 → 상품' 구상만) (`docs/CRM_ERP_MQ_REVIEW.md` 8장) | 기본값: 없음 → 바인딩은 `crm.erp` 하나. 있으면 topic 으로 큐만 더하고 원가 · 희망 판매가 범위는 Q143 과 함께 — 결정 전에는 만들지 않음 |
| Q158 | AAA 추적 소식을 고객에게 알릴지 | 선택지: 가) 알리지 않음 — 화면에서 담당자만 봄(지금) · 나) 재출품 · 시작가 변경 소식을 정형 문구 초안(새 유형)으로 만들어 승인 대기 · 다) 카드의 [고객에게 알림] 단추를 눌렀을 때만 초안 · 까닭: 소식은 수집기 출품 정보라 CRM 승인을 거쳐야 밖으로 나감(§3 D19 · Q69), 낙찰가는 내부 확인용 (§3 D31) | 기본값: 가) — 정하기 전에는 만들지 않음. 어느 쪽이든 낙찰가 · 시작가 원문 · 출품 키는 보내지 않음 |
| Q159 | CRM 화면 접속 방식 | 선택지: 가) G — ERP 방식(Firebase Hosting `g9-crm.web.app` + Google 로그인 + CRM VM 웹 API) · 나) S — STUDIO 함수 방식(Cloud Run 앱이 버킷을 읽고 씀, VM 그대로) · 다) 지금 그대로(Apps Script) · 까닭: 소유자 원문은 'ERP · STUDIO 와 동일' — G 는 ERP 와 구성 · 이름 · 설치가 같고 요청이 곧바로 처리됨, 대신 로그인 전 요청이 VM 까지 옴(토큰 확인을 DB 전에) (`docs/CRM_FIREBASE_LOGIN_REVIEW.md` 3장 · 6장) | 결정(v1.41 · §3 D33): 가) — 키트 0.12.7 |
| Q160 | 들어올 계정 · 역할 | 선택지: 처음 계정과, 역할 셋(`approver` 모든 것 · `staff` 발송 승인 · 반려 빼고 · `viewer` 보기만)을 이번에 모두 만들지 · 까닭: 지금은 `CRM_CLOUD_APPROVERS` 한 목록 = 모든 권한, 어느 역할이든 화면의 개인정보는 봄 (`docs/CRM_FIREBASE_LOGIN_REVIEW.md` 4-5) | 결정(v1.41 · §3 D33): 기본값대로 — `APPROVERS` 가 승인자(표 없이), 역할 셋 |
| Q161 | Apps Script 화면을 언제 그만 쓸지 | 선택지: 가) 함께 운영 → 2주 동안 문제가 없으면 운영자가 Apps Script 배포를 보관(버킷 상태 파일은 계속 — 예비) · 나) 바로 그만 씀 · 다) 계속 함께 · 까닭: 같은 `Index.html` 이 두 길에서 돌고, VM 이 멈추면 전용 주소는 비어 보임 (`docs/CRM_FIREBASE_LOGIN_REVIEW.md` 4-9) | 결정(v1.41 · §3 D33): 가) 병행 |
| Q162 | 사이트 이름 · 도메인 | 선택지: 사이트 이름 · Hosting 맞춤 도메인(무료 — DNS 레코드만, 예 `crm.g9autotraders.com`) · 까닭: Hosting 사이트 이름은 전역에서 하나 (`docs/CRM_FIREBASE_LOGIN_REVIEW.md` 6장) | 결정(v1.41 · §3 D33): `g9-crm.web.app`(쓰였으면 `g9auto-crm`) · 도메인은 나중 |
| Q163 | 키트 순서 · 번호 | 선택지: 가) 지금 0.12.6 · 나) 계약서 PDF(0.13.0, Q123) 뒤 · 까닭: 0.13.0 · 0.14.0 은 이미 계약서 · 사진 앨범 번호로 문서에 적혀 있어 밀지 않음 (`docs/CRM_FIREBASE_LOGIN_REVIEW.md` 6장) | 결정(v1.41 · §3 D33): 0.12.7 |
| Q164 | 발송 승인 때 다시 로그인 | 선택지: 가) 하지 않음(ERP 와 같음 — Google 계정 2단계 인증에 맡김) · 나) 승인 · 반려에만 최근 n분 안 로그인(토큰의 `auth_time`) · 까닭: 잃어버린 휴대폰의 열린 화면으로 승인되는 것을 막을지 (`docs/CRM_FIREBASE_LOGIN_REVIEW.md` 4-6) | 결정(v1.41 · §3 D33): 가) |
| Q165 | ERP 한정 자동 진행의 기준(§3 D32 — "분류 학습 데이터 축적 후>ERP 한정 자동 진행 예정") | 선택지: 가) ERP 사실 중 돈 · 물건이 확실한 것만(7 입금 · 9 완납 · 12 출고 · 13 말소) 자동, 담당자 확인 없이 — 기록에 `crm:erp` · 나) 가) + 담당자 수정이 n건(예 300) 쌓이고 Claude 와 담당자 값 일치율이 그 단계에서 95% 이상일 때만 · 다) 계속 제안만 · 까닭: 자동 진행은 되돌릴 수 있지만 고객 메시지 · 제안이 그 단계에 맞춰 나감 — 일치율은 `sudo g9crm stages`(Claude 와 다름 n건)로 봄 | 결정(v1.43 · §3 D35 — "진행 거래는 자동 이동"): **ERP 문서에 연결된 진행 거래는 ERP 사실대로 앞으로만 자동 이동**(계약 · 물류 단계, 물류는 완납 뒤, `crm:erp`) · 보류 · 취소 · 완료는 손으로만(Q173) · VM 스위치 `CRM_ERP_AUTO_STAGE=off` 면 0.12.8 처럼 제안만. 메시지 분류의 자동 이동은 그대로 결정 전 |
| Q166 | 지난 메시지 backfill | 선택지: 가) 설치 뒤 바로 90일(`sudo g9crm stages backfill` — 건수 · 어림 비용을 먼저 보임, 메시지당 약 $0.0045) · 나) 180 · 365일 · 다) 하지 않음(새 메시지만) · 까닭: 학습 자료의 양과 비용 | 지금: 하지 않음(결정 전) |
| Q167 | 자체 분류 모델(사전 학습 자료의 쓰임) | 선택지: 가) 담당자 수정이 쌓이면 VM 안에서 작은 분류기(문장 임베딩 + 선형)를 학습해 Claude 와 나란히 비교 · 나) Claude 만 계속 · 까닭: 비용 · 속도 — 고객 메시지는 VM 밖 다른 서비스로 보내지 않음(가린 글만 Claude) | 지금: Claude 만(결정 전) |
| Q168 | 날짜 없는 탐색의 '경매 진행 중' 출품을 고객에게 제시할까(§3 D34 ①) | 선택지: 가) 조회만 — 결과에 '진행 중'으로 보이되 제시 안 함(Q67 그대로, 유찰되면 Q68 대로 희망가로 다시 후보) · 나) 진행 중 출품도 제시 · 까닭: 회차가 열린 뒤 결과가 없는 차는 낙찰 여부를 모름 — 제시 뒤 낙찰되면 고객에게 다시 알려야 함 | 결정(v1.42 · §3 D34): 가) → **v1.43 · §3 D35: 나) 진행 중 출품도 제시**(소유자 답 "경매 진행 중인 차=조회 가능&&고객 제시 가능") — 승인 카드에 경매 상태(Q182) |
| Q169 | '진행 예정(출품 확정 분) 전체'의 범위(§3 D34 ①) | 선택지: 가) 계약 최대 30일(`listing_horizon_days` 기본 7 → 30, 설정으로 바꿈) · 나) 계약 1.3 의 `horizon_days: null`(무제한) · 다) 7일 그대로 · 까닭: AAA 는 지금 오늘 + 7일까지만 목록을 보관 — 그 너머는 AAA 작업(`docs/AAA_LISTING_TASK.md`) | 결정(v1.42): 가) 30일 → **v1.43 · §3 D35: 나) 날 제한 없음**(`horizon_days: null` — "요청 시점 현재 확인 가능한 모든 출품 차량", 설정 `listing_horizon_days` 없앰) · 유찰은 회차 마감(= 경매 종료) 전까지 제시("회차 마감=경매 종료 전 유찰 차량>제시 가능") |
| Q170 | 탐색번호의 단위 · 날짜(§3 D34 ②) | 선택지: 가) 고객 문의마다 하나(다시 [탐색]해도 그대로) · 신청일자 = 문의 `created_at` 의 KST 날짜 · 그날 순번(999 넘으면 4자리) · 임의 검색은 번호 없음 · 나) 저장된 검색마다 새 번호 · 다) 임의 검색도 따로 번호(ADH-YYMMDD-NNN) · 까닭: 하루 번호 수가 실제 고객 요청 수가 되게 | 결정(v1.42 · §3 D34): 가) · v1.43(§3 D35): 모양을 **INQ_YYMMDD-NNN**(밑줄)로 — 마이그레이션 `024_inquiry_no_underscore` 가 저장된 번호도 바꿈 |
| Q171 | 새 거래의 기록 줄 · 탐색 대상의 출처(§3 D34 ②) | 선택지: 가) "INQ-… 새 거래 — 1 인쿼리 '<탐색 대상>' · D-0012"(D 번호는 뒤에 — ERP 연결 · 요청은 D 번호), 탐색 대상 = 문의 파싱(1 인쿼리부터 있음) · AAA 반환 1위 그룹은 따로 · 거래에는 만들 때의 값 · 나) D 번호를 탐색번호로 바꿈 · 다) AAA 반환 그룹만 · 까닭: 탐색 전에도 거래를 만들 수 있음 | 결정(v1.42): 가) → **v1.43 · §3 D35: 거래번호 삭제**("거래번호는 삭제합니다") — 거래 이름은 번호 사슬(G9_ → PI_ → INQ_ → 제목), **새 거래는 문의에서만**("새 거래는 문의에서만 (권장)"), 견적 · 계약은 ERP 에서만 |
| Q172 | 거래 진행의 숫자 기준 · 처음 보기(§3 D34 ③ ④) | 선택지: 가) 고른 상태의 거래로 묶음 · 단계 숫자를 셈(묶음 = 칩 합) · 처음 보기 '진행' · 단계 없는 묶음도 '0건'으로 칸을 둠 · 나) 늘 진행 + 보류 · 다) 빈 묶음 숨김 · 까닭: 상태를 바꾸면 묶음과 칩이 함께 바뀌어야 맞음 | 결정(v1.42 · §3 D34): 가) — 완료 · 취소는 최근 90일(전체 기간은 요약) |
| Q173 | '보류'의 뜻(§3 D34 ④) | 선택지: 가) 담당자가 직접 옮길 수 있음 · 자동 · 제안 이동 없음 · ERP 단계 제안도 없음 · 나) 보류는 옮기지 못함(먼저 진행으로) · 까닭: 0.12.7 까지 ERP 단계 제안만 보류에도 보였음 | 결정(v1.42): 가) → **v1.43 · §3 D35: 보류 · 취소 모두 손으로만**("보류&&취소>손으로만 옮깁니다.") — 취소 거래도 손으로 옮길 수 있음(상태 그대로) |
| Q174 | AAA 반환 값의 사진 참조를 어디서(§3 D34 ⑥) | 선택지: 가) CRM 쪽 — 사람이 실행한 검색의 결과마다 VM 이 X5 `/x5/thumbs` 로 장수 · 보관 · 추출 · 상태를 확인해 검색과 함께 보관(계약 그대로) · 나) AAA 계약 1.3 에 X3 · X5 `photos {count, kept, extracted}`(D14 4.2 의 예외) · 다) 둘 다 · 까닭: 수집기 v7.12.18 이 이미 X5 사진 목록을 줌, 4.2 는 '이 밖의 정보는 반환하지 않음' | 결정(v1.42 · §3 D34): 가) — VIS 없는 차의 [사진 보기]는 다음 판(VIS 아닌 차 핸들) |
| Q175 | 없앨 '수동 승인'(§3 R18 — "별도 수동 승인 방식 이용하지 않음") | 선택지: 가) 승인자 자신의 글: [승인 요청] 뒤 [승인] → 전용 주소의 [보내기] 한 번(A안) · 나) 가) + STUDIO 승인키(D-a) · 다) 사람 승인 자체 — 규칙에 맞는 초안(직원 글 포함)은 사람 없이(C안) · 까닭: Telegram 은 지금도 승인 뒤 자동으로 나가 빠지는 것은 같은 사람의 두 번째 누름 · 다) 는 D11 · FR-6.11 · D25 ⑤ 와 AAA S2(사람 승인이 기본)를 바꿈 (`docs/SEND_APPROVAL_REVIEW.md` 1장 · 4장 · 7장) | 결정(v1.45 · §3 D37 — 2026-10-26 소유자 "[보내기] 한 번" · "VM 보관 + 로그인 토큰"): **나)** — 가)의 [보내기] 한 번(A안) + STUDIO 승인키는 D-a 대신 VM 보관 + 로그인 토큰(Q181), 다) 아님 — 키트 0.12.11 |
| Q176 | 승인 토큰 | 선택지: 가) 승인자 역할 계정의 Google 로그인(Firebase ID 토큰 — VM 이 요청마다 서명 · 만료 · 역할 확인) · 나) 발송마다 1회용 서명 링크 · 코드 · 다) [보내기]마다 개인 승인키(STUDIO 처럼) · 까닭: 가) 는 이미 있고 신원 · 역할을 증명, 나) 는 가진 사람이 승인(전달 · 링크 미리 보기)하고 단계를 없애지 않고 옮김, 다) 는 손으로 넣는 단계가 남음 (`docs/SEND_APPROVAL_REVIEW.md` 3장) | 결정(v1.45 · §3 D37): 가) 승인자 역할 계정의 Google 로그인(Firebase ID 토큰 — 웹 API 가 버킷에 쓰기 전에, VM 이 다시 역할 확인) — 키트 0.12.11 |
| Q177 | [보내기] 때 다시 로그인(Q164 다시) | 선택지: 가) 하지 않음(Q164 가 그대로) · 나) 최근 n분(예 30분) 안 로그인한 토큰만(`auth_time` — 지나면 Google 로그인 창을 다시) · 까닭: 지금도 열린 화면에서 [승인 요청] + [승인]으로 보낼 수 있어 위험이 새로 생기지 않음 · 대신 취소 창(Q178) · `web user off` · `tg send off` (`docs/SEND_APPROVAL_REVIEW.md` 4-1) | 결정(v1.45 · §3 D37): 가) — [보내기]에는 다시 로그인 없음(Q164 그대로) · [사진 페이지 승인]만 나) 30분(`CRM_WEB_REAUTH_MINUTES` · `auth_time` — 지나면 401 `reauth` → Google 로그인 다시) — 키트 0.12.11 |
| Q178 | 보내기 전 취소 창 | 선택지: 가) 30초 — 모든 Telegram 승인(카드의 [승인]도) · [보내기 취소](`DISPATCH_CANCEL`, 승인자만) · 나) [보내기]에만 30초 · 다) 0(지금처럼 곧바로) · 초는 `CRM_SEND_DELAY_SECONDS` · 까닭: 회사 Telegram 계정으로 나간 글은 CRM 이 지울 수 없음(세션 호출에 삭제 없음) · 마이그레이션 없음 (`docs/SEND_APPROVAL_REVIEW.md` 4-1) | 결정(v1.45 · §3 D37): 가) 30초 — 모든 Telegram 승인(카드 [승인] · [보내기] · 관리 화면 `/approvals`) · [보내기 취소](`DISPATCH_CANCEL`, 승인자만 — 전용 주소(웹 API 가 그 자리에서) · 관리 화면; Apps Script 화면은 단추 없음 — 그 요청은 다음 동기화 때 읽혀 대개 늦음, 출시 전 검토) · 창이 지난 것 · 발송기가 시도한 것은 취소 못 함 · `CRM_SEND_DELAY_SECONDS`(`sudo g9crm tg send delay <초>` — `/etc/g9-crm/send-delay.env`, 화면 문구도 이 초) — 키트 0.12.11 |
| Q179 | [보내기] 범위 | 선택지: 가) 직접 쓴 글 · 바이어 글 · 정형 문구(T11 사진 페이지 링크 · T04 계좌 포함 — 계좌는 같은 동작에서 '입금 계좌 = G9 계좌 확인' 체크), 차량 제시는 두 단계 · 나) 가) + 차량 제시(VM 이 만든 제시 글 미리 보기를 더해서, 1일 더) · 다) 직접 쓴 글 · 바이어 글만 · 까닭: 승인은 고객에게 갈 글 그대로를 보고 하는 것(FR-6.11 · D25 ⑤) — 차량 제시는 VM 이 이름 · 가격 · 통화로 글을 만들어 화면이 보내기 전에 못 봄 · 정형 문구는 화면 글의 지문(`shown_sha256`)이 VM 의 글과 같을 때만 승인 (`docs/SEND_APPROVAL_REVIEW.md` 4-1) | 결정(v1.45 · §3 D37): 가) — 직접 쓴 글 · 바이어 글 · 정형 문구(T11 · T04 포함), 차량 제시는 두 단계 — 키트 0.12.11 |
| Q180 | Apps Script 화면의 [보내기] | 선택지: 가) 두 단계 그대로 — [보내기] 없음, Code.gs 가 `send_now` 를 거절 · 나) Apps Script 에도 · 까닭: Apps Script 요청의 `actor` 는 화면이 적는 기록(인증 아님 — 버킷 권한이 통제) · 병행 뒤 그만 쓰면(Q161) 한 길만 남음 (`docs/SEND_APPROVAL_REVIEW.md` 2-1 · 7장) | 결정(v1.45 · §3 D37): 가) — Apps Script 두 단계 그대로(Code.gs · VM 이 `send_now` 거절) — 키트 0.12.11 |
| Q181 | STUDIO 승인키(사진 페이지 배포) | 선택지: 가) 그대로 — 관리 화면 '웹 시안'(IAP) · 나) D-a — 전용 주소의 [사진 페이지 승인](승인자만 · 번호판 체크) → CRM 이 승인자를 증명(VM 서명)하고 STUDIO `crmApproveDraft` 가 키 없이 받음(Catalogue-STUDIO 변경 · STUDIO 쪽 스위치) · 다) D-b — 키는 그대로, 넣는 곳만 전용 주소(버킷을 거치지 않는 웹 API 길) · 까닭: 나) 는 D27 ⑤ 를 바꾸는 결정 · CRM VM 을 빼앗기면 키 없이 페이지 배포 가능(지금도 입력되는 키는 볼 수 있음 — Q120) · 다) 는 손으로 넣는 키가 남음 (`docs/SEND_APPROVAL_REVIEW.md` 4-4) | 결정(v1.45 · §3 D37 — 소유자 "VM 보관 + 로그인 토큰", 가 · 나 · 다 밖의 안): 키는 VM 에 한 번 등록(`sudo g9crm cred set studio-key` — root 0600 · g9-crm-studio 만 읽음), 전용 주소의 승인자 Google 로그인(30분 안)만으로 [사진 페이지 승인](번호판 · VIN 라벨 체크 유지 · 요청한 계정 = 등록된 STUDIO 멤버 — Q208), CRM 키트만(STUDIO 변경 없음) · 고객 페이지만(공개 홍보 시안은 관리 화면) — D27 ⑤ · Q120 바뀜, 키트 0.12.11 (검토 때 기본값: 나) D-a 는 STUDIO 와 함께 후속) |
| Q182 | 진행 중 출품의 승인 직전 확인(§3 D35 Q168) | 선택지: 가) 승인 카드에 '경매 상태'만 — 오늘 경매 · 경매 종료 결과 미확인 차에 '승인 전 확인'(키트 0.12.9) · 나) 승인 때 X5 로 다시 확인해 낙찰 · 상담체결 · 취소된 차는 승인을 막음(운영 METHOD 3 · Q66 — AAA `listing_state` 가 생긴 뒤) · 까닭: 진행 중 출품은 검색과 승인 사이에 팔릴 수 있음 | 기본값: 가) — 나) 는 Q66 과 함께 |
| Q183 | ERP P/I 번호 `PI_YYMMDD-NN`(§3 D35 번호 체계 — ERP v133) | 선택지: 가) ERP 가 P/I 를 처음 잠글 때 매김 — 날짜 = P/I 발행일(piDate) · 자릿수 `settings.ctDigits` · 같은 날 다음 번호 · **다시 쓰지 않음** · 정식으로 바뀌어도 남김 · 다중 P/I 대체 때 `ctDocPrev` 로 함께 · 나) CRM 이 매김(R15 한 칸 한 주인에 어긋남 · ERP 번호와 부딪힘) · 까닭: 소유자 체계 "견적 생성시:견적번호(PI_신청일자-순번)" — ERP v132 의 P/I 에는 번호가 없음 | 기본값: 가) — ERP 규정집(R-13.5 · R-13.6 · D-2.6 · D-3 · UI-P-1) 먼저, 그 전까지 CRM 은 'P/I (번호 전)' |
| Q184 | 입금으로 생긴 계약의 G9_ 번호(ERP v133) | 선택지: 가) 입금 저장 때 바로 매김 · 나) 지금처럼 앱 시작 · P/I → 정식 전환 때 일괄 · 까닭: 번호가 비어 있는 동안 CRM 은 그 계약을 거래에 잇지 못함(후보에도 없음) | 기본값: 가) |
| Q185 | 거래 ↔ ERP 문서 자동 연결(§3 D35 요청 1) | 선택지: 가) 같은 바이어 + 그 거래의 문의에서 제시한 차와 VIN 끝 6자리가 맞는 연결 안 된 문서가 **하나일 때만**(키트 0.12.9 — 종결 · 파기된 문서와 문의보다 앞선 날의 문서는 빼고, 같은 문서를 찾는 다른 거래가 있으면 잇지 않음: 키트 검토 반영) · 나) 바이어의 새 문서가 하나면 연결 · 다) 손으로만(0.12.8) · 까닭: 잘못 이으면 자동 이동이 엉뚱한 거래를 옮김 — VIN 끝 6자리는 다른 차와 겹칠 수 있음 | 기본값: 가) — 둘 이상이면 후보로만 |
| Q186 | 카카오톡으로 연락하는 상대 · 만들지 여부(§3 R19) | 선택지: 가) 국내 상대가 있음 → 상담톡 받기 전용 키트 · 나) 해외 바이어도 카카오 → 상담톡 + 발송 · 다) 지금은 안 만듦 · 까닭: 카카오는 국내 MAU 만 공개, G9 수출 시장 자료 없음(Q86 — 점유율은 기준이 아님) | 기본값: 다) — 상대 확인 전까지 |
| Q187 | 카카오톡 연동 길(§3 R19) | 선택지: 가) 상담톡(채널톡 등 웹훅 공개 딜러사) · 나) 오픈빌더 챗봇(접수 전용) · 다) 둘 다 | 기본값: 가) |
| Q188 | 카카오톡 비용 · 개인정보 · 기록(§3 R19) | 선택지: 가) 고객 1명 1일 80원 + 딜러사 처리 위탁 계약 · 처리방침 갱신 + 관리자센터 1:1 기록 백업 뒤 포기 수용 · 나) 수용 안 함 | 결정 전에는 만들지 않음 |
| Q189 | ERP 바이어 등록 길(§3 R20) | 선택지: 가) A안 지금(CRM 등록 준비 카드 · 중복 확인 · 대기 목록 · 자동 연결) → ERP v133 때 B안([CRM 제안] 붙여넣기) → 클라우드 ERP 때 D안(HTTPS 제안함) · 나) ERP v133 까지 기다려 B안부터 · 다) 손으로만(지금처럼) | 기본값: 가) — 결정 전에는 만들지 않음 |
| Q190 | 'ERP 바이어 미등록'을 언제 보일지(§3 R20) | 선택지: 가) 진행 거래가 견적 단계(5)로 갈 때 · 나) 문의(INQ_)가 생길 때부터 · 다) 계약 단계(8)에서 · 까닭: ERP 는 바이어 코드 없이 P/I 를 저장하지 않음, 문의 고객 대부분은 사지 않음 | 기본값: 가) |
| Q191 | 연결 전 고객의 전체 전화(Q91 예외, §3 R20) | 선택지: 가) 승인자에게만 준비 카드 안에서 · 나) 누를 때마다 VM 에서 받아 옴 · 다) 끝 4자리만(운영자가 대화에서 확인) | 기본값: 가) |
| Q192 | 전화 없는 Telegram 전용 고객의 바이어 등록(§3 R20) | 선택지: 가) 등록 뒤 손으로 `BUYER_LINK` · 나) ERP 메신저 칸에 Telegram 아이디(CRM 이 일부러 안 보이는 값 — 권장 안 함) | 기본값: 가) |
| Q193 | 자동 탐색의 범위(§3 D36 ③) | 선택지: 가) 새 고객 문의 전부(최근 3일 · 저장한 검색 없음 · 한 번에 2건) · 나) 진행 거래가 있는 문의만 · 다) 담당자가 켠 고객만 | 기본값: 가)(키트 0.12.10 — `sudo g9crm search auto off` 로 끔) |
| Q194 | 자동 탐색 뒤 다시 탐색(§3 D36 ③) | 선택지: 가) 문의마다 한 번 — 그 뒤는 사람의 [다시 탐색] · 나) 새 회차 공지 · 출품 목록이 바뀔 때 다시 · 다) 매일 한 번 다시 | 기본값: 가) |
| Q195 | 마킹 시점(§3 D36 ③ — D31) | 선택지: 가) 발송 승인 때 그 차들을 AAA 추적(D31 그대로) · 나) 자동 탐색의 추천 차를 바로 추적(고객에게 안 간 차도) · 다) 사람이 문의 띠에서 고른 차만([AAA 추적 시작] — 지금도 됨) | 기본값: 가)(다)는 그대로 쓸 수 있음) |
| Q196 | 추천 차를 미리 고를지(§3 D36 ③) | 선택지: 가) 미리 고르지 않음 — 사람이 표시 · 나) 추천(CRM 판단 '추천')을 미리 표시 | 기본값: 가) |
| Q197 | 자동 탐색 알림(§3 D36 ③) | 선택지: 가) 화면에만(대화의 문의 띠 · 문의·검색) · 나) Telegram 알림 봇에도 '새 문의 — 추천 n대'(고객 이름 · 번호 없이) | 기본값: 가) |
| Q198 | `norm/`(시험 대역 T) 결과의 저장 · 제시(§3 D36 ② ③) | 선택지: 가) 저장하고 제시까지(AAA 대시보드의 예측 시세 · CRM 의 출품 창 판정 — 수집기 §8 전의 대신 경로) · 나) 보기만, 제시는 MQ 결과로만 | 기본값: 가)(키트 0.12.10) |
| Q199 | [사진 페이지 승인 · 보내기] 한 동작(§3 R21 4-2) | 선택지: 가) 다음 키트 — 대화 상자에서 미리보기 · 번호판 체크 · T11 글 그대로를 보고 한 번, 배포되면 VM 이 `web:<이메일>` 로 승인(30초 취소 창) · 나) 만들지 않음 — 0.12.11 의 [사진 페이지 승인] → [승인] 두 번 그대로 · 까닭: 사람 승인은 남고(페이지와 글을 보고 누름) 한 번 덜 누름 — T11 은 이미 [보내기] 범위(Q179 가) (`docs/CATALOG_LINK_REVIEW.md` 4-2) | 기본값: 가) — 결정 전에는 만들지 않음 |
| Q200 | 고객 페이지 og:image(§3 R21 — 대화 미리보기의 사진) | 선택지: 가) 하지 않음 — 미리보기는 제목 · 설명만 · 나) STUDIO 다음 판 — 대표 사진 1장(G9 촬영 표지가 있으면 그것, 없으면 첫 경매장 사진), 번호판 체크 문구에 '대표 사진이 대화 미리보기에 나갑니다' · 다) G9 촬영 사진이 있을 때만 · 까닭: 대화창에 사진이 보이는 가장 가벼운 길(세션 호출 · Q102 그대로) · 경매장 사진 1장이 Telegram 미리보기로 남아 거래 끝 삭제가 닿지 않을 수 있음 · Catalogue-STUDIO 변경 (`docs/CATALOG_LINK_REVIEW.md` 4-2) | 기본값: 나) STUDIO 판과 함께, 그 전까지 가) — 결정 전에는 만들지 않음 |
| Q201 | 3-1 의 기본 사진(§3 R21) | 선택지: 가) 차마다 최근 출품의 사진 전부(지금 [원본 받기]) · 나) 차마다 앞 N장(기본 12, 24까지 — 지금 고르기 한도) · 다) 기본 없음 — 지금처럼 사람이 썸네일에서 고름 · 까닭: 가)는 20대면 수집기 `data.ready` 한 통(262,144바이트)을 넘어 모든 차를 같은 장수로 줄이고 추출이 길어짐 · 다)는 썸네일 대체가 아님 (`docs/CATALOG_LINK_REVIEW.md` 4-1) | 기본값: 나) 12장 — 결정 전에는 만들지 않음 |
| Q202 | [차량 제시]가 사진 페이지 사슬을 저절로 시작할지(§3 R21) | 선택지: 가) 아니오 — 제시 카드의 [기본 사진으로 요청] 한 번 · 나) 차량 제시 초안을 만들 때(Telegram 고객) · 다) 차량 제시를 승인할 때 · 까닭: 나)는 반려될 제시에도 추출 · 빌드 · 승인 대기 시안이 쌓임 · 다)는 제시 글이 먼저 나가고 링크는 수십 분 뒤 두 번째 글 (`docs/CATALOG_LINK_REVIEW.md` 7장) | 기본값: 가) — 고객 사진 페이지를 켜고 써 본 뒤 다) |
| Q203 | 3-2 직원 전용 즉석 카탈로그(§3 R21) | 선택지: 가) 지금은 안 함 — [사진 보기](`SEARCH_THUMBS`) 그대로 · 나) 다음 키트(전용 주소만 · 승인자 · 직원 — 새 웹 API 길이 X5 `/x5/thumb` 를 그 자리에서 base64 로, 깊은 링크) · 까닭: 버킷 사본 · 작업 대기가 없어 빠르지만 Apps Script 화면과 두 길이 됨 · D+2 뒤는 추출된 사진만 (`docs/CATALOG_LINK_REVIEW.md` 4-1) | 기본값: 가) |
| Q204 | STUDIO 미리보기 링크(내부 카탈로그)를 볼 역할(§3 R21) | 선택지: 가) 승인자만(0.12.11 의 [사진 페이지 승인]과 같이) · 나) 승인자 + 직원(보기 전용 제외 — 요청 2 받은 사진과 같은 범위) · 까닭: 미리보기 주소는 만료(기본 7일) 전까지 주소만 있으면 누구나 엶 — 승인 전 페이지가 전달되면 승인을 건너뜀(글 관문 `studioHosts` 는 CRM 발송만 막음). 직원은 배포된 페이지와 [사진 보기]로 봄 (`docs/CATALOG_LINK_REVIEW.md` 7장) | 기본값: 가) |
| Q205 | 고객 사진 페이지의 VIS(관리번호)(§3 R21 — Q40) | 선택지: 가) STUDIO 설정 '관리번호 공개 범위' = 숨김(사이트 전체 — 공개 홍보 사이트의 자사 재고도 숨김) · 나) STUDIO · 수집기 변경 — 고객 페이지에서 자사 재고가 아닌 경매 출품 차는 늘 숨김 · 다) 그대로 `vis8` · 까닭: Q40(자사 재고만) — 경매장에 접근하는 고객이 VIS 로 출품을 찾아 G9 를 거치지 않을 수 있음 · STUDIO 기본 `vis8` (`docs/CATALOG_LINK_REVIEW.md` 2-5 · 7장) | 기본값: 고객 사진 페이지를 켜기 전에 가), STUDIO 다음 판에서 나) |
| Q206 | 받지 못한 고객 대화를 셀 때 저장한 연락처(§3 D37 ②) | 선택지: 가) 저장한 연락처는 지금 거래 중인 사람만 셈 — ERP 바이어의 연락처, 또는 진행 · 보류 거래나 30일 안 문의가 있는 CRM 고객(개인 대화를 '제외'에 넣으므로 — 0.12.11 전에 고객으로 기록된 가족 · 지인 대화도 세지 않음) · 나) 모든 1:1 대화를 셈 · 까닭: 나)는 '제외'에 넣은 개인 대화가 늘 '!!' 로 남음 · 가)는 거래도 문의도 없는 저장 연락처의 바이어를 놓칠 수 있음 | 기본값: 가)(키트 0.12.11 — 출시 전 검토에서 '진행 거래 · 30일 안 문의'로 좁힘) |
| Q207 | 받지 못한 고객 대화를 세션으로 읽어 올지(§3 D37 ② — Q102 와 같은 결) | 선택지: 가) 세기만 — 새 세션 호출 없음(범위를 고친 뒤의 메시지부터 봇이 받음) · 나) 세션으로 그 대화의 새 메시지를 읽어 기록(`messages.GetHistory` — 세션 호출 종류가 늘고 계정 위험) · 까닭: 범위 밖 대화의 메시지는 Business 봇에 오지 않고, 범위를 고친 뒤에도 그 전 메시지는 오지 않음 | 기본값: 가)(키트 0.12.11) |
| Q208 | 전용 주소 [사진 페이지 승인]을 할 수 있는 사람(§3 D37 ① — Q181) | 선택지: 가) VM 에 등록한 STUDIO 멤버와 같은 Google 계정 하나(키는 그 사람의 것) · 나) 승인자 역할 계정 누구나(STUDIO 감사에는 늘 등록 계정으로 남음) · 다) 승인자마다 자기 STUDIO 승인키를 VM 에 등록 · 까닭: 소유자 답은 '승인자의 Google 로그인만으로'지만 STUDIO 는 키 주인의 이름으로 기록 — 나)는 STUDIO 기록과 누른 사람이 달라짐(누른 사람은 CRM `approve_requested_by` 에만) · 다)는 등록 명령 · 키 파일 · 막힘 상태가 사람 수만큼 | 기본값: 가)(키트 0.12.11) |
| Q209 | 회사 계정 세션의 대화 목록 확인(§3 D37 ② — Q102) | 선택지: 가) 봇이 그 계정에 연결 · 허용돼 있는 동안 30분마다 · 나) 켜고 끄는 스위치를 둠(끄면 받지 못한 고객 대화를 세지 않음) · 다) 하지 않음(0.12.10 처럼 — 발송 때 모르는 받는 사람을 찾을 때만) · 까닭: 같은 요청(`messages.GetDialogs` — 새 호출 종류 아님)이지만 전보다 잦음 · 일반 클라이언트 호출 | 기본값: 가)(키트 0.12.11) |

남은 일은 인코더 · 수집기 쪽 작업과 사용자 · Meta 쪽 준비에 달려 있습니다.

| 의존 | 누가 | 그 뒤 CRM 이 할 일 |
| --- | --- | --- |
| X2·X3 RabbitMQ 소비자(enc-2.1.0 의 `search` 는 명령줄뿐) — 사양 `docs/AAA_MQ_WORKER.md` | 인코더 담당 · P0 | `SearchClient` 실제 구현은 v1.13 에 있음(`AmqpSearchClient`) — `sudo g9crm mq-check` 로 확인, 마감 → batch · `NO_ROUTE` 재임베딩은 Q66 |
| X5 조회(lot 벡터 · 노드 경로) — v1.13: PostGraphile 대신 VPC HTTP `POST /x5/lots`, 사양 `docs/AAA_X5_HTTP.md` | 인코더 담당 · P1 | `LotSource` 실제 구현은 v1.13 에 있음(`HttpLotSource`) — `AAA_VM` 으로 켜고 `sudo g9crm x5-check` |
| 임베더 사이드카 HTTP 래퍼(`/v1/embed` · `/v1/release`)와 서명된 첫 매니페스트 `vr-6.0.0-e1` | 인코더 담당 · P0 | 매니페스트 확인 · 골든 세트 배치 1 대 32 비교(AC-1) |
| 수집기 자사 낙찰 여부 · 실거래가 종류 칸 | 수집기 · P1 전 | 없음 — `classifyLotPrice()` 가 스스로 자사 낙찰 · 자사 매입 규칙을 켬 |
| 탐색 계약 수용(`docs/AAA_SEARCH_CONTRACT.md`, v1.8 §8.10 대체, Q25) | 인코더 · 수집기 담당 · P2 | 없음 — CRM 은 `group` · `details` · `accident` 가 오면 그대로 쓰고, 없으면 그룹을 다시 계산하고 X5 C 코드와 "미확인"으로 동작 |
| 공개 세대 코드 `gen_code`(Q30) | 수집기 담당 | 세대 표 대신 코드로 범위를 맞춤 |
| 수집기 상세 자료(색상 · 옵션 · 외판, Q26) | 수집기 · P2 | 없음 — 같은 판정이 자동으로 통과 · 실패를 내기 시작함 |
| AUTO AUCTION ANALYSIS `CLAUDE.md` §4 의 사진 문장 수정("경매장 사진은 어떤 경로로도 외부로 안 나감" → 수집 사진은 G9 자체 사진, 담당 승인 뒤 발송, §3 D12 결정 4) | 사용자 · 그쪽 저장소 | 없음 — CRM 은 그 저장소를 바꾸지 않음 |
| WhatsApp 연결(요청 2 — Business 계정 예정, §3 D14): Business 앱 이전 → 공존 연결(Q28) · 비즈니스 인증 · 시스템 사용자 토큰 · **결제 수단** · 콜백 URL(TLS 프록시) · 필드 구독 | 사용자 · Meta | `WA_*` 환경 변수 설정 → `crm wa-webhook` · `crm wa-worker` 기동, 그 뒤 발송기 |
| 대화 내보내기 파일(요청 1 — 추후 업로드 예정, §3 D14) | 사용자 | `crm messages import-export` 로 가져오고 학습 데이터 흐름(내보내기 → 분류 → 들여오기 → 학습, §3 D12) — 파일은 저장소 밖 |
| 클라우드 설치 실행(§3 D16): Cloud Shell 에서 `bash g9-crm-kit/cloud/bootstrap.sh` | 사용자 | 끝 줄 `v0.4.0 crm-ok mq-ok` 확인, `sudo g9crm cred set anthropic`(· `wa`) |
| Apps Script 배포(§3 D16): 파일 3개 붙여넣기 · `BUCKET` · 웹 앱 배포 → URL | 사용자 | 없음 — `?diag` 로 버킷 연결 확인 |
| 웹 플랫폼 배포와 `CRM_WEBHOOK_SECRET`(§3 D26 — Catalogue-STUDIO `web/README.md` §4), CRM VM 에 같은 값 넣기 | 사용자 | `sudo g9crm cred set web` → `g9-crm-web-posts` 켜짐, `sudo g9crm web-sync` 로 확인(v1.32 — 키트 0.12.0: `cred set web` 뒤 `sudo g9crm web-posts on`, §3 D28) |
| WhatsApp 광고 템플릿(언어별) 승인 · 결제 수단 등록(Q115) | 사용자 · Meta | 발송기를 만들고 웹 게시 인계가 `sent` · `failed` 를 보고 |
| 정형 문구 v1 승인(§3 D28 · Q108): `sudo g9crm templates` 로 읽고 `sudo g9crm templates approve all`(또는 유형마다) · Apps Script `crm-0.12.0` | 사용자 | 없음 — 승인한 유형이 화면 [정형 문구]에 나옴 |
| 고객 사진 페이지(§3 D28 · Q125): 요청마다 페이지 주소 · 고객 대상이면 자동 게시 · 홍보 사이트 교체 없음 · VIS 요청에 K Car · 오토벨 경매장 사진(v1.36 · §3 D29: KOLON 도 — 소유자 결정, 2026-09-27 KOLON 수집 승인 조건과의 충돌은 Q124 에서 확인 · `photos.info`/`photos.ready` 답 · 썸네일 사양 · CRM 다음 키트의 번호판 확인 · 거래 종료 삭제) | STUDIO 세션 · AAA(수집기) 세션 — 사용자가 맡김 | 계약 `g9-studio/1` 을 맞춘 뒤 `sudo g9crm studio pages on` |
| STUDIO 고객 페이지 og:image(Q200) · 경매 출품 차의 관리번호 숨김(Q205 나) | STUDIO 세션(· 수집기 — 자사 재고 여부) | 없음 — CRM 은 번호판 체크 문구만(Q200 나) |
| P/I PDF 를 클라우드 폴더에(Q123) | AUTOMOTIVE-ERP 쪽 · 사용자 | 0.13.0 계약서 발송에 P/I 더함 |
| STUDIO `web/studio/README.md` 의 CRM 키트 전제(0.7.1 → `/studio` 는 0.11.0 이상, 고객 사진 페이지는 0.12.0 이상) | STUDIO 세션 | 없음 |
| 수집기 VM 의 MQ 접속(`aaa` 계정, Q47) · 탐색 worker | 인코더 · 수집기 담당 | `SearchClient` 실제 구현이 `CRM_AMQP_URL` · `CRM_AMQP_CA` 를 씀 |
| 바이어 연동 켜기(§3 D25): ERP 마감 원장 폴더를 `g9-crm-drive@…` 에 뷰어로 공유 → `sudo g9crm erp drive <폴더>` · my.telegram.org 의 api_id · api_hash → `sudo g9crm cred set tg-user` → `sudo g9crm tg send on` · Apps Script `crm-0.10.0` | 사용자 | 없음 — 첫 불러오기 뒤 ERP 화면과 미수 비교(Q97), 첫 발송 뒤 화면에 'CRM' 메시지 하나로 보이는지 |

## 13. 수용 기준

| ID | 기준 |
| --- | --- |
| AC-1 | 골든 세트의 모든 문장에서 CRM 임베더 T 와 인코더 기준 T 의 코사인 ≥ 0.999. 같은 이미지·같은 기종·배치 1·스레드 1 이므로 목표는 비트 단위 동일이며, 다르면 원인을 기록한다. 미달 시 그 release 를 적용하지 않음 **v1.4:** 골든 실행은 T 캐시(`text_key`)를 비운 상태에서 ① CRM 사이드카의 질의 T 와 인코더 `search` 의 질의 T 를 비트 단위로 비교하고, ② 같은 lot 문장을 배치 1 과 배치 32 로 임베딩해 코사인 ≥ 0.999 를 확인한다. ②가 통과하면 기존 lot T 를 재계산 없이 `vr-6.0.0-e1` 로 쓴다 |
| AC-2 | 모든 X2 의 T 블록이 256차원 · 유한값 · L2 노름 1 ± 1e-3 이고 176–431 칸에 치환된다(계약 시험) |
| AC-3 | 요청의 코드북 version·layout_sha256 을 바꿔 보내도 탐색은 성공하고 `CODEBOOK_VERSION_DIFF` 경고가 온다. 서버에 없는 C 코드를 넣으면 그 코드만 빠진 결과와 `UNKNOWN_CODE` 경고가 온다. 계약 시험에서도 같다 — 실패로 막지 않고 경고 건수를 시험 보고서에 남긴다(Q13) |
| AC-4 | 해외 바이어 문의 24개 평가 세트(영어·한국어)에서 TypeScript 임베더로 잰 상위 10 차종 정확도 ≥ 0.96 (규격 측정값: 별칭 사전 적용 0.96, T 256 측정 0.971 — 이보다 낮아지면 실패) |
| AC-5 | 사다리 ∪ 전체 상위 B(20) 결과가 전체 kNN 결과와 같다(규격 §15.6 동일성 게이트를 T 질의에도 적용) |
| AC-6 | X2 요청·로그에 고객 원문·차량번호·소유자 정보·VIN 12~17 자리가 없고, 외부로 나가는 연결은 Anthropic API(Q3)뿐이며 외부 임베딩 API 연결은 0건(egress 시험) |
| AC-7 | 필터 적용 시 결과가 모두 필터를 만족하고(가격은 만원 단위), `hard_exclude` lot 이 결과에 없다. C 칸 치환 시 T 칸 값은 문자열 임베딩과 같다 |
| AC-8 | 여러 청크 입력에서 같은 입력 → 같은 RRF 순위, 청크별 매칭이 `matched_chunks` 로 추적된다 |
| AC-9 | X4 고객 메시지에 내부 전용 필드(§8.3)가 하나도 없다 — 시작가·낙찰가 원값·실거래가·희망가·예측 낙찰가·가격 상태 포함. 가격은 §3 D4 의 제시 가격만 나온다(`packages/agent/test/parity.test.ts` · `methods.test.ts`, Q5) |
| AC-10 | 요청의 임베더 지문을 바꿔 보내도 탐색은 성공하고 `EMBEDDER_FINGERPRINT_DIFF` 경고와 운영 경보가 남는다. 요청 경로에서 버전 때문에 실패한 응답이 0건이다(§3 R4) |
| AC-11 | 매니페스트와 다른 파일(토크나이저 파일 하나 교체, 접두 공백 제거, 다른 onnxruntime-node 버전)로 임베더를 띄우면 기동 자가 시험에서 멈추고, 직전 정상 release 로 자동으로 되돌아가 검색이 계속된다(고객 요청 실패 0) |
| AC-12 | 같은 요청을 두 번 발행해도 탐색 1회 · CRM 결과 1건 · X4 1회다. 브로커를 재시작하는 동안 보낸 요청은 outbox 재발행으로 모두 처리된다(유실 0) |
| AC-13 | 모르는 `release_id` 로 발행하면 `NO_ROUTE` 가 돌아오고, CRM 이 활성 release 로 다시 임베딩해 한 번 다시 보내 결과를 받는다. 병행 운영 중 release N 과 N+1 요청은 각자 자기 공간에서 탐색된다 |
| AC-14 | 브로커에 남는 메시지(대기열·DLQ)에 고객 원문·연락처·차량번호가 없다. AUTO AUCTION ANALYSIS 계정으로 vhost `/crm` 에 접근하면 거부된다 |
| AC-15 | `t_block` 을 보내고 받은 뒤 256개 값이 비트 단위로 같다(base64 float32 왕복 시험) |
| AC-16 | 서명이 틀리거나 모르는 키로 서명된 매니페스트, sha256 이 다른 파일·이미지는 업데이트되지 않고 현재 release 가 계속 서비스한다. 올바른 서명이면 기동 자가 시험을 거쳐 업데이트된다(Q2) |
| AC-17 | Claude 파싱은 회사 현재 계정의 키로만 호출된다 — 다른 키를 설정하면 LLM 파서가 켜지지 않고 규칙 파서로 동작한다. Claude 로 보내는 본문에 차량번호·소유자 정보·연락처·VIN 12~17 자리가 없다(Q3). 구현 시험: `packages/agent/test/parser.test.ts`(유선 수준: 요청 주소·`x-api-key` 확인) · `parity.test.ts` |
| AC-18 | CRM 과 인코더가 같은 인코딩 코어의 토크나이저로 골든 세트·퍼즈 문장 1만 개에서 같은 토큰 id 를 낸다. 규격 측정에 쓴 Python 참조와의 일치율은 비교용으로 기록만 한다(§3 D5 — 토크나이저는 현재 인코더 것을 그대로) |
| AC-20 | 관리 화면: 가산 비율을 1.30 으로 저장하면 설정과 이력에 남고 다음 검색의 제시 가격이 바뀐다. 1.00 미만·3.00 초과·숫자 아님·CSRF 토큰 없음·루프백이 아닌 Host 는 거부되고 값이 바뀌지 않는다. 실행 중 에이전트가 저장해도 새 값이 되돌아가지 않는다(`packages/agent/test/admin.test.ts` · `storage.test.ts` · `agent.test.ts`) |
| AC-21 | 예산 2,500만원 문의에는 제시 가격이 2,750만원(허용 오차 10%) 이하인 차만 나온다. 타인 낙찰 차량은 낙찰가와 관계없이 검색·완화 검색·메시지 어디에도 나오지 않는다. 경매 전 = 예측 낙찰가 × 1.25, 유찰 = 희망가 × 1.25, 자사 낙찰 = 낙찰가 × 1.25, 자사 매입 = 매입가 × 1.25, 판매 완료는 제시하지 않음 (`packages/agent/test/parity.test.ts` · `lot-price.test.ts` · `methods.test.ts`) |
| AC-22 | 결정적 모듈의 출력이 골든과 완전히 같다(Python 기준 구현에서 내보낸 뒤 v1.4 부터 TypeScript 소유 — 의도한 변경은 `packages/agent/test/golden/README.md` 에 기록) — 개인정보 제거 25 · 규칙 파서 25 · 제시 가격 14 · 금액 형식 11 · 제약 판정 17 · `str.title()` 20 · 고객 메시지 4 사례. 한글 인접·비ASCII 숫자·이모지 위치·Python 전용 공백·점 없는 ı·half-even 경계를 포함한다(`packages/agent/test/parity.test.ts`) |
| AC-23 | 고객 벡터는 576차원·유한값·`release_id` 와 함께만 저장되고, 다른 release 로 조회하면 나오지 않는다. 새 release 로 바뀌면 벡터가 없는 고객 목록이 다시 계산 대상이 된다(`packages/agent/test/storage.test.ts`) |
| AC-24 | 기준 버전(§3 D7): CRM 의 576 배치가 코드북 6.0.0 과 같고, 기준값이 코드북 6.0.0 · 인코더 enc-2.1.0 · `vr-6.0.0-e1` 로 고정되어 있다. X3 의 `encoder_version`·코드북 값·임베더 지문이 활성 release 와 다르면 탐색 결과는 그대로 쓰고 각각 `ENCODER_VERSION_DIFF` · `CODEBOOK_VERSION_DIFF` · `EMBEDDER_FINGERPRINT_DIFF` 경고만 남는다(`packages/encoding/test/release.test.ts`) |
| AC-25 | 문의 파서: 금액·주행거리·수량으로 읽힌 수는 연식이 되지 않는다("2000만원" → 연식 없음, 예산 2,000만원; "2000-3000만원" → 예산 2,000만~3,000만원). 아랍어 천 단위 구분자·전각 쉼표·아포스트로피·줄바꿈 없는 공백이 든 수("150٬000 km")는 150,000 으로 읽고, 모르는 구분자가 든 수는 0 이 아니라 '없음'으로 둔다. 0 인 예산·주행거리는 조건으로 쓰지 않는다(`packages/agent/test/parser.test.ts`) |
| AC-26 | X3 가격: 경매 전은 예측 낙찰가, 유찰은 희망가(`hope_manwon`)로 제시 가격을 낸다. 자사 낙찰 여부·실거래가 종류가 비어 있는 낙찰 차·실거래가 차는 제시하지 않고 사유(`WON_BY_US_UNKNOWN` · `TRANSACTION_KIND_UNKNOWN`)를 남긴다. 칸이 채워지면 자사 낙찰 = 낙찰가, 자사 매입 = 매입가로 제시하고 타인 낙찰·판매 완료는 제시하지 않는다(`packages/agent/test/lot-price.test.ts`) |
| AC-27 | METHOD 1~4(v6 입력): 고객 선호는 문의 T · 구매 lot · 반응 lot 의 블록별 평균이고 `release_id` 와 함께 저장된다. 차량 군집은 D 노드다. METHOD 3 의 X2 는 T 만, `buyer_text`, 적용 가격 상한 = 예산 × 1.1 ÷ 가산 비율을 보내고, X3 결과는 제시 가격 · 제약으로 다시 거른다. 등록되지 않은 채널 · 24시간 창 밖 고객과 한국어·영어가 아닌 문의는 영업 담당자 대기열로 간다. 전송과 outbox 메시지는 한 트랜잭션이고 outbox 에는 `dispatch_id` 만 있다. 인코더 릴리스가 바뀌면 다음 사이클이 새 공간에서 다시 프로파일링한다(`packages/agent/test/methods.test.ts` · `agent.test.ts`) |
| AC-28 | 벡터북: D 노드는 K 블록, lot 은 L 블록이며 근거 데이터(요약 · 대표 lot · 릴리스 출처)를 돌려준다. Q 블록은 같은 릴리스의 고객 선호만 섞는다. auto 호출은 상위 그룹이 기준보다 작으면 cluster 호출로 바꾸고 이유를 남긴다. 릴리스 변경 · 재분석 · 빠진 lot 이 있으면 다시 만든다(`packages/agent/test/vectorbook.test.ts`) |
| AC-29 | VECTOR GRAPH: 에이전트가 만든 그래프가 스키마 검증을 통과하고 METHOD 1~4 의 노드·관계가 모두 있다. `Inquiry` 에 문의 원문이 없다. 다른 릴리스의 벡터가 섞이면 검증 오류다. 벡터 인덱스 차원은 스키마(576 · 256)를 따른다. 참조 파일(`schema/` · `docs/vector_graph_schema.md`)이 코드와 같다(`packages/agent/test/graph.test.ts`) |
| AC-30 | 시험 콘솔: 허용 목록의 세 파일만 열고 수집기 파일(`출품리스트_*` · `g9live_*` · 링크)은 읽지 않는다. 화면 · 시험 DB 어디에도 `ext_lot_id` · 노드 key · `vin10` · VIN 12~17자리가 없다. 결과 · 가격 대응(낙찰 · 금액 비공개 · 상담체결 · 희망가 있는/없는 유찰 · 취소 · 경매 전 · 이상값)이 §3 D10 표와 같다. 결측 VIN 사슬은 차량 군집에 들지 않는다. 실제 576 = O 노드 접두 ⊕ lot400(T 는 시험 T). 링크된 `norm/` 폴더는 따라가지 않고, 코드북 버전이 여러 개면 대시보드 버전 쌍을 읽고 나머지를 알린다. 시험 검색은 사고 등급 9 · VIN 불량을 제외하고 가격 상한을 넘는 낙찰 차를 내지 않는다. 결측 사슬로 affinity 를 배우지 않는다. METHOD 3 은 `crm_dispatches` · `crm_outbox` · `crm_searches` · `crm_lots` 에 쓰지 않는다. 모든 화면에 "내부 매입 검토용 — 외부 공유 금지"가 있고, 루프백 · Host · CSRF · CSP 가 관리 화면과 같다. 벡터북 자유 문장의 이메일 · 전화번호는 임베더 입력과 보관 근거에 남지 않는다(`packages/agent/test/trial-data.test.ts` · `trial-console.test.ts` · `vectorbook.test.ts`) |
| AC-31 | 발송 승인: METHOD 3 은 발송 계획을 `pending_approval` 로 저장하고 outbox 에 아무것도 넣지 않는다. 승인하면 같은 트랜잭션에서 outbox 메시지 하나(`dispatch_id`)가 생기고 승인자 · 시각이 남는다. 반려하면 outbox 가 그대로다. 승인자 없는 승인 · 결정된 발송의 재결정 · CSRF 없는 요청은 거부된다. METHOD 4 정밀도는 승인된 발송만 센다(`packages/agent/test/agent.test.ts` · `storage.test.ts` · `admin.test.ts`) |
| AC-32 | 견적 통화: 원화 제시 가격이 기준이고, 견적 통화가 USD · EUR 이면 고객 문구의 가격이 올림(원화 ÷ 환율, 10 단위) + 원화 병기다. 견적 통화는 고객 설정 > 문의 통화 > KRW 순이다. 발송 계획은 받는 사람마다 하나이고, 문구에 다른 고객의 이름 · 문의 번호가 없다. 관리 화면의 환율 변경은 범위(100~10,000)를 검사하고 이력에 남는다(`methods.test.ts` · `admin.test.ts` · `trial-console.test.ts`) |
| AC-33 | 시험 웹 페이지: HTML 파일 하나가 서버 없이 열리고, CSP 가 자기 스크립트 · 스타일(해시)만 허용하며 연결을 막는다. 페이지 안의 시료가 디스크의 시료와 같은 출품 · 벡터 · 릴리스를 만든다. 브라우저용 SHA-256 이 Node 와 같다. 문의 입력 → 추천 → 견적 통화 → 승인 대기 흐름이 네트워크 요청 없이 돈다(`packages/agent/test/trial-page.test.ts`, 헤드리스 확인) |
| AC-34 | WhatsApp 웹훅: 루프백에만 열리고 관리 경로가 없다. 구독 확인은 맞는 토큰 · 모드에만 평문 challenge 로 답하고 질의 문자열을 로그에 남기지 않는다. 원본 바이트 서명(현재 · 이전 시크릿)만 통과하고 바꾼 바이트 · 다시 직렬화한 비ASCII 본문 · 틀린 헤더는 401, 잘못된 content-type 415, JSON 아님 400, 다른 WABA · 번호는 저장 없이 200. 선언 길이와 누적 길이 상한(정확히 상한은 통과)은 413. 같은 본문은 한 번만 저장되고 둘 다 200. 수신함에 쓸 수 없으면 503. 로그에 본문 · 번호 · 이름이 없다. 비밀이 없으면 이름만 대고 멈춘다(`packages/agent/test/wa-webhook.test.ts` · `messages-cli.test.ts`) |
| AC-35 | WhatsApp worker: 수신함을 임대로 가져가 물러나며 다시 시도하고 5번 실패하면 멈추며 오류 종류만 남긴다. 새 발신자는 동시 전달에도 한 번만 등록된다(프로필 이름 · `+` 번호 · 국가 · 언어). wa_id 와 BSUID 는 한 고객에 연결되고, 다른 고객을 가리키면 합치지 않고 확인 대상이 된다. 같은 wamid 는 다른 봉투로 와도 한 행이다. 창은 실시간 고객 메시지마다 움직이고 echo · 이력 · 오래된 메시지로는 움직이지 않는다. 상태는 순위로만 앞으로 간다. 90초 묶음이 문의 1건 + outbox 1건이 되고(숫자 · 인사 · 파일 요청은 문의 아님), 10분에 닫힌다. 수신 거부는 한 번 기록되고(웹훅이 받은 시각으로 7일 넘은 이벤트도 수신 거부는 기록), 7일 넘은 이벤트는 기록만 되며, 수신 거부 전에 보낸 글은 문의가 되지 않는다. 웹훅 역할은 문서의 권한(INSERT · id 조회 · 시퀀스)만으로 수신함에 쓴다. 시각이 잘못된 메시지는 그것만 malformed 이고, 멈춘 행은 보관 기간 뒤 지운다. 이력은 문의 · 창 · 묶음을 만들지 않는다. 로그에 시료의 번호 · 이름 · 본문이 없다. `WA_SEND_ENABLED=true` 는 거부된다(`packages/agent/test/wa-inbound.test.ts` · `messages-cli.test.ts`) |
| AC-36 | 대화 내보내기 가져오기: Android · iOS, 12 · 24시간제, 한국어 · 영어 · 러시아어(와 프랑스어 · 스페인어 · 아랍어 숫자) 날짜, 여러 줄 메시지, 미디어 자리표시 · 삭제 · 수정 · 시스템 줄을 읽고, 날짜의 일 · 월 순서를 파일마다 정한다. `--me` 가 맞지 않으면 방향을 짐작하지 않는다. 가져온 메시지는 원래 시각 · 처리 완료로 남고 문의 · 창이 없으며, 다시 가져와도 늘지 않는다. 경고에 메시지 문장이 없다(`packages/agent/test/chat-export.test.ts` · `messages-cli.test.ts`) |
| AC-37 | 메시지 분류: 초안의 예시 · 6개 언어 · 정밀도 함정(차 이름 · 서류나 송금의 사진 · 영상통화 · 부정 · 감사 · 고객이 보낸 파일 · 주행 질문 · 결제 질문)에서 규칙 분류가 맞고, 분류마다 근거 구간 · (0, 1] 신뢰도 · 출처가 있다. 수신 거부는 전체 메시지 키워드와 명시 문구만이다. 학습 모델은 3건 · 고객 2명 이상의 토큰만 쓰고, 기준 이상에서만 `other.unknown` 을 채우며 수신 거부를 더하지 않는다. 내보낸 JSONL 에 번호 · 긴 숫자열 · 이메일 · 메신저 핸들(@이름 · t.me 등 프로필 링크 · "insta:" 뒤) · 고객 이름 단어(문자 체계의 어미 · 접두 포함: 김철수입니다 · Ивану · ومحمد)가 없고, 학습 모델은 "constructor" 같은 객체 속성 이름 단어로 분류를 더하지 않으며, 들여온 분류는 감사 행을 남기며, 학습한 모델이 새 메시지에 `learned` 로 붙는다(`packages/agent/test/classify.test.ts` · `learn.test.ts` · `messages-cli.test.ts` · `wa-inbound.test.ts`) |
| AC-38 | 메시지 로그 화면: 목록은 최신순 · 유형별 미처리 타일 · 가린 번호(`…1234`) · 가린 미리보기이고, 분류 · 파일 대상 · 상태 · 채널 · 방향 · 출처 · 기간 · 검색 필터가 동작한다. 대화 화면만 원문 · 고객 카드 · 창 · in/out/echo · 근거를 보인다. 분류 고치기는 CSRF 와 담당자가 있어야 하고 출처 `manual` · 감사 행 하나가 남는다. 상태 변경도 감사된다. 적대적 문장 · 이름 · 메모는 이스케이프된다. "Claude 재분류"는 `use_llm` 과 고정 키가 있을 때만 있고 가린 사본만 보낸다. 시험 웹 페이지의 분류 탭은 저장 없이 돈다(`packages/agent/test/admin.test.ts` · `trial-page.test.ts`) |
| AC-39 | 차종 범위: 범위 안에 차가 없으면 추천 · 완화 대안 어디에도 다른 차종이 없고 영업 담당자에게 `NO_RESULTS` 로 간다. 별칭이 풀지 못하는 차종 이름은 `MODEL_UNRESOLVED` — 추천 · 발송 없음. 차급은 X3 `facts.c` 또는 X5 576 의 C 원핫에서 읽고, 모르면 범위 밖이다. 해시된 C 블록은 코드로 읽지 않는다. 문장의 "경차"는 경차 차급이다. 시험 X3 는 범위를 순위 전에 적용한다(`packages/agent/test/methods.test.ts` · `trial-data.test.ts`). **v1.9:** lot 차급은 X3 `c_profile`(없으면 X5 C 원핫), 세대 범위는 AC-46 |
| AC-40 | 검색 점수 기준: 차량은 T 유사도 `≥ abs` 이고 `≥ rel × 범위 안 1위` 일 때만 남고(색상 · 옵션 선호가 기준을 움직이지 않음), 나머지는 `BELOW_THRESHOLD` 다. 모두 미달이면 영업 담당자에게 `BELOW_THRESHOLD` 로 간다. 완화는 연식 · 주행 · 가격만 넓히고 범위 · 기준 안에서다. 기준은 활성 지문의 행이고(없으면 기본 행, 절대 기준이 없으면 "보정 전"), 관리 화면에서 범위 검사 · 이력과 함께 바뀐다. 운영 지문의 기준은 방법론 §10.4 로 보정한다(`packages/agent/test/methods.test.ts` · `admin.test.ts`) |
| AC-41 | 구조 조건: 파서가 색상군(색조가 펄을 이김, 한 글자 색 · 단어 안의 색 없음, 만 / only / 말고 / no) · 옵션(코드북 코드, 파노라마는 썬루프가 아님, 필요도) · 인승(한국어 · 영어 · 러시아어, 열선 · 가죽 시트 아님) · 사고 조건(무사고 · 도장 n판 · 외판 n판 · 완전무사고 · 단순교환 · 무관, 판매 아님)을 읽고, 기존 파서 골든 25건은 그대로다. X2 에 하드 조건은 필터로, 색상 · 옵션 선호는 부분 C · O 로 가고 프로필이 `search` 가 된다. X3 `facts` 판정에서 실패는 빠지고(색상만 완화 대안으로) 모름은 "미확인: …"이다. 사고 정책과 외판 판수는 §3 D13 기본값과 같다(P05 는 교환에만, NEED_REPAIR 는 어느 쪽도 아님, 도장을 기록하지 않는 양식은 미확인)(`packages/agent/test/parser.test.ts` · `methods.test.ts` · `trial-data.test.ts`). **v1.9:** 사고 조건은 사용자 판정 키로 바뀌었습니다 — AC-45 |
| AC-42 | 평가 도구: nDCG@k(이득 2^g−1, 판정 풀 기준) · 상한 재현율 · MRR · P@k · Jaccard@k · Kendall τ-b(빠진 키는 k+1 위 동점) · ROC-AUC · Wilson · 문의 단위 부트스트랩(고정 시드) · 기준 훑기와 단조 포락선 선택이 손으로 계산한 값과 같다. silver 등급이 방법론 §4.2 를 따르고(모르는 칸은 만족으로 읽되 표시), 세트의 잘못된 줄은 줄 번호 · 칸 이름으로 거부되며 문장이 오류에 나오지 않는다. 시료 세계에서 `crm eval-search` 가 다른 차종 추천 · FR-6.4 사유 · 설정된 기준 · 짝 일관성 · 층을 보고하고, 보고에 lot 식별자 · 문의 원문이 없다(`packages/agent/test/eval.test.ts`) |
| AC-43 | 차종 이름 · 코드 · 계층(요청 4 보완): 실제 회차의 차종 계열마다 별칭이 있어 lot 과 문의가 같은 정식 이름이 되고(만든 문장 표본), BMW · 벤츠 · 렉서스 코드가 차종이 되며 금액 · 거리 · 대수 · BMW 차대 코드는 차종이 아니다. 일상어 · 사람 이름과 같은 차종 이름은 문맥에서만 읽는다. 제조사 뒤의 풀지 못한 이름은 `models_unresolved` → `MODEL_UNRESOLVED`(추천 · 발송 없음)이고, 연식 · 가격 · 주행 · 인승 · 4WD · LPG · EV · 디젤 · 자동 · 색상 · 인사는 이름이 아니다. 가족 이름은 하위 차종을 말하지 않을 때만 '포함되는' 하위 차종을 덮고(아이오닉 = 전부, Rexton = SUV 만, Cherokee ≠ 그랜드 체로키), 공유 차종 lot 은 세대 · 트림 이름의 하위 차종이 된다. 차급 범위와 기준 규칙은 그대로이고 기존 파서 골든 25건도 그대로다(`packages/agent/test/parser.test.ts` · `methods.test.ts` · `trial-data.test.ts`) |
| AC-44 | 계약 · 처리 4.1 시험 대역(§3 D14, G1): X2 는 모드마다 입력을 검사하고(`model` · `spec` 은 T 청크 1개 이상, `class` · `anything` 무작위는 0개, `anything` 은 `anything`, `spec` 은 `spec` 필요), 4.2 키(`scope.generations` · 판정 키 · `process_trace`)를 싣고 봉투는 `schema_version` "2" 다. X3 결과는 9종 `details` · `checks` · `price` 가 필수이고 `group` 은 null 일 수 있으며, `listing` · `facts` · `flags` 와 보낸 쪽이 더한 칸은 남지 않는다. X4 `items` 에 경매장 · 출품번호 · 경매일이 없다. 그룹 재계산이 수집기 규칙과 같다(노드 키 · 이름과 `(세대 미상)`, 연료 · 변속 대응, 하위군 차급 · 경차 밴(낱말 밴 · VAN · 2인승 · 화물 — 어드밴스 아님) · SUV 구동 · 인승 · 배기량 · 화물 적재함, 모르는 값 `k=` · `단일`). 시험 대역은 VIN lot 에 V 사슬, VIN 없는 lot 에 G 사슬과 늘 `all` 이 아닌 사다리를 쓰고, 차급 모드는 T 없이 차종·세대 노드를 돌며, 무작위는 같은 시드에 같은 결과 · 노드당 1대부터, spec 모드는 lot 문장 꼴 T 와 N 블록이다. 결과에 경매장 · 출품번호 · 경매일이 없고, 모델 모드 순위와 평가 지표는 그대로다(`packages/agent/test/contracts.test.ts` · `groups.test.ts` · `trial-data.test.ts` · `eval.test.ts`) |
| AC-45 | 외판·골격 판정 키(§3 D14, G1 · G2): 무사고 = 판정 값 전무(목록 무사고는 모름), 도장 n판 이하 / 미만(n−1) = 판정 판수(교환 · 판금 포함), "0판 미만"은 필터가 아님, 도장 이력 없음 = 무사고, "무사고 도장 n판"은 교환 · 골격 교환·판금이면 실패, 차대·골격 사고 있음 / 없음은 2 · A · B · C 랭크의 판정(설정으로 도장 포함 · 제외), 현재 상태 유형은 그 분류로, 전체 재도장은 13판 이상, 침수 · 화재 · 전손은 실패. 증거별로 KOLON · 글로비스 상세는 정확히, K Car 상세는 도장을 모름, 모르는 기호 · 부분 기록은 상한 없음, 목록 표시는 그 뜻만큼, 상세가 표시를 이기고 불일치를 표시하며, 깨끗한 상세는 0판이다. 파서가 원문 문구(무사고 · 완무 · 도장 이력 없음 · 도장 n판 이하 / 이내 / 미만 · 무사고 도장 n판 · 골격 · 차대 · 프레임 사고 있음 / 없음)와 목록 밖 문구(외판 n판 · 외판 교환 n판 · 단순교환 OK · 법정 무사고 · 무관 · 침수)를 키로 읽고, 저장된 예전 정책 이름은 키로 읽힌다. 반환 값은 원문의 말("판정 값 없음" · "판정 N판" · "0판" · 랭크별 위치)이고 등급 숫자 · 사이트 글자는 없다(`packages/agent/test/judgments.test.ts` · `parser.test.ts` · `methods.test.ts`). **v1.10:** 골격 사고 · 도장 n판 · 도장 이력 없음 · 외판 n판 · 외판 교환 n판 · 설정은 AC-48 로 바뀌었습니다 |
| AC-46 | 모드 · 세대 · 인승 · 그룹 선호(§3 D14, G2): 모드가 첫 일치로 정해진다(양식 · 점값 제원 4개 이상 → `spec`, 차종 · 제조사 → `model`, 차급 · C 값만 → `class`, 그 밖 → `anything`). `spec` 은 lot 문장 꼴 T · N 값 · 부드러운 연료 · 변속 · 색상을 보내고 범위 안 T 기준을 건다. `class` 는 T 기준이 없고 차종·세대 노드당 첫 바퀴 2대까지이며 결과마다 C 블록 정규화 값(모닝 예와 같은 여섯 칸)이 있다. 아무거나는 고객 데이터가 있으면 선호 T + 그룹 선호 가점(모닝을 산 고객에게는 "아무거나"에서 모닝이 먼저), 없으면 문의 id 로 고정한 무작위이고 재정렬하지 않는다. 세대: "쏘렌토 MQ4"는 MQ4 세대 문자열만, 두 글자 코드 단독은 세대가 아니며, 모호한 이름은 연식으로 또는 합집합 + 표시, 세대 미상 lot 은 기간 ±1 안 = 미확인 · 밖 = 범위 밖. 인승은 제원 → 하위군 → 미확인. 세대 표에 집계 숫자가 없다. 평가 도구는 모드별 층을 보고하고 기준 집단 · AUC 는 `model` · `spec` 문의만이다. 기존 파서 골든 25건은 그대로다(`packages/agent/test/methods.test.ts` · `parser.test.ts` · `eval.test.ts`) |
| AC-47 | 묶음 고객 출력 · 승인 · 시험 화면(§3 D14, G3): 고객 문구가 차종·세대 > 하위군으로 묶이고(하위군 줄은 그 노드에 둘 이상일 때만) 번호는 메시지 전체에 한 번이며, 차마다 9종 · 제시 가격만 있다. 본문과 X4 `items` 에 경매장 · 출품번호 · 경매일 · 내부 가격 · 클러스터 이름(고객군 이름 · 낙찰가 구간이 든 이름 포함)이 없고, 받는 사람별 본문도 같다. 승인 카드는 같은 번호로 내부 표(차종·세대 · 하위군 · 클러스터 이름 · 경매장 · 회차 · 출품번호 · 경매일 · 판정 · 미확인 · 모드 · 요청 제원)를 보이고 그 값은 본문에 없다. 시험 콘솔 · 웹 페이지는 모드 · "4.1 탐색 단계"(사슬 · 1차 노드 · 2차 C 노드 · 사다리) · 묶은 추천을 이스케이프해 보이고, 미리보기에 경매장 · 출품번호 · 경매일이 없다(`packages/agent/test/parity.test.ts` · `privacy.test.ts` · `admin.test.ts` · `methods.test.ts` · `trial-console.test.ts` · `trial-page.test.ts`) |
| AC-48 | 외판·골격 판정 v1.10(§3 D15, Q31 · Q32): 골격 사고 = 2랭크 교환 또는 A · B · C 랭크의 판금·용접 · 교환 — 2랭크 도장 · 판금과 어느 위치의 도장도 골격 사고가 아니고, 한 위치의 분류 집합(교환 + 도장)을 모두 본다. 외판 도장 판수 = 외판 13곳(P05 제외)의 도장 · 판금·용접 위치 수, 교환만은 세지 않고 한 위치는 1판, 상한은 KOLON · 글로비스 완전 기록에만, 전체 재도장은 13판 이상. `paint_max` 는 외판 도장 판수를 읽고 도장 이력 없음은 교환만 있는 차를 통과시키며(무사고는 실패), 무사고는 판정 판수 N 그대로다. 목록 표시: KOLON 무사고 = 골격 사고 없음, K Car NONE_LISTED = 골격 모름, 등급 2 = 교환 모름, 골격 표시 = 골격 사고. 글로비스 배지 "사고"는 frame 이 거짓인 완전 기록과 불일치. 설정 `accident_frame_counts_paint` · X2 `frame_counts_paint` 가 없고 예전 설정 · X2 행은 그 키를 버리고 읽힌다. 파서: 외판 n판 · 외판 n판 도장 · 도장 외판 n판 · 영어 · 러시아어 = `paint_max(n)`, 완전무사고 · 저장된 예전 `no_paint` = `no_judgment`, 외판 교환 n판 · 교환 외판 n판 = 키 아님("not checked: 외판 교환 n판", "도장 2판 교환 1판"은 도장 2판 + 교환 1판), 단순교환 OK + 외판 n판 도장 = 두 키, 골격 판금 · 수리 · 용접 없는 = `frame_clean`, 차 전체의 교환 없는 · 판금 없는 = 승인자 표시, 판수 뒤 이하 · 까지는 연식이 아님. 반환 값은 "외판 N판 도장: …" · "골격 사고 …" · "골격 사고 아님 — …"(`packages/agent/test/judgments.test.ts` · `parser.test.ts` · `methods.test.ts` · `contracts.test.ts` · `trial-data.test.ts`) |
| AC-49 | VIS(§3 D15, Q34): `vis` 는 대문자 8자(I · O · Q 없음) 또는 null 이고 소문자 · 차량번호 · 전체 VIN 은 거부되며, 보낸 쪽이 `vis` 를 빼면 null 이다. `005_vis` 가 `crm_lots.vis`(형식 검사 · 색인)와 `stock_no`(낙찰 · 매입일 때만 VIS)를 만들고 `lotsByVis` 가 VIS · 재고번호로 찾는다. 고객 문구 · X4 `items[].vis` 에는 자사 재고이고 VIS 를 알 때만 "재고번호 {VIS}"가 있고 경매 전 · 유찰 출품 · VIN 없는 차에는 없다. 승인 카드 · 시험 화면에 VIS 열이 있다(없으면 "—", 시험 자료는 늘 "—"). 모든 lot 에 VIS 를 준 전체 주기에서 X2 · 임베더 입력 · Claude 본문 · 콘솔 로그 · 에이전트 상태 · 벡터북 · 그래프에 VIS 가 없고, 고객이 되보낸 재고번호는 나가는 사본에서 지워진다(`packages/agent/test/contracts.test.ts` · `storage.test.ts` · `lot-price.test.ts` · `privacy.test.ts` · `parser.test.ts` · `agent.test.ts` · `admin.test.ts` · `trial-console.test.ts` · `trial-page.test.ts`) |
| AC-50 | 클라우드 설치(§3 D16): `bootstrap.sh` 를 처음 · 다시 실행하면 정한 순서(API → 서비스 계정 → 버킷 → NAT · 방화벽 → VM → MQ → CRM → 접속 정보 → 버전)를 따르고, 있는 자원 · 방화벽 규칙은 바꾸지 않으며, 두 VM 에 외부 IP 가 없고(`WEBHOOK_HOST` 없을 때) 모든 SSH 가 IAP 터널이다. 버킷 정책에는 CRM 서비스 계정 · 승인자 · 프로젝트 소유자만 있고(편집자 · 뷰어 · 공개 없음) 소프트 삭제가 꺼져 있다. 두 VM 태그에 차단 규칙(900)이 허용 규칙(800)보다 뒤에 있어 웹훅을 켜도 외부 IP 로는 443 만 닿으며, 차단 규칙을 만들 수 없으면 외부 IP 를 붙이지 않는다. MQ → CRM 으로 넘긴 접속 정보는 바이트가 같고 Cloud Shell 화면 · 파일에 나오지 않는다. 끝 줄은 `v<키트> crm-ok mq-ok`. `make_kit.sh` 는 버전이 어긋나거나 비밀처럼 보이는 내용(개인 키 머리글 · `sk-ant-` · 값 있는 WhatsApp 비밀 · 비밀번호 든 DB 주소)이 있으면 멈춘다 |
| AC-51 | MQ VM(§3 D16): 5671 TLS(1.2 · 1.3)만 열리고 5672 는 닫히며 관리 · epmd · Erlang 분산 포트는 루프백에만 있다. 서버 인증서는 CA 로 `g9-mq` · 영역 이름에 대해 확인되고 틀린 이름 · CA 없음 · TLS 1.1 은 실패한다. `guest` 가 없고, `crm` 은 `aaa.*` 를 읽거나 선언할 수 없으며 `dlx.vector` · `vector.control` · 기본 교환기에 쓸 수 없고, `aaa` 는 `crm.*` 를 읽거나 `/crm` 을 열 수 없다. 다시 실행해도 비밀번호 · 인증서가 그대로이고 내부 IP 가 바뀌면 서버 인증서만 다시 발급된다 |
| AC-52 | 버킷 다리(FR-6.18): 상태 파일에 전체 번호 · 이메일 · 원문이 없고 그 고객의 이름은 본문에서 가려진다. 승인 · 반려 · 분류 · 상태 요청이 관리 화면과 같은 결과(outbox 한 줄, `apps-script:<계정>`)를 내고, 모르는 계정 · 종류 · 잘못된 번호 · 16 KiB 초과 · 형식 버전 · 모르는 분류 · 동의 철회 · 이미 결정은 `ok:false` 이며, 번호마다 한 번만 답하고, 두 패스가 동시에 돌아도 · 결과 파일 올리기가 실패해도 한 번만 적용한다. `010 - 1234 - 5678` · `(02) 1234-5678` 처럼 구분 기호가 여럿인 번호도 가린다. 200자 넘는 메모는 거절한다. 바뀌지 않은 상태 파일은 (재시작 뒤에도) 다시 올리지 않는다. 메타데이터 토큰은 만료 60초 전까지 재사용된다. 실제 PostgreSQL 16 에서 마이그레이션이 한 번 적용되고 두 번째는 아무것도 하지 않는다 |
| AC-53 | CRM 화면(FR-6.19): Code.gs 가 쓴 요청을 VM 의 `checkRequest` 가 받아들이고, 다른 계정 · 네 종류 밖 · 모르는 분류는 거절한다. 화면이 보낸 `actor` · `id` 는 무시된다. 390px 화면에서 세 탭이 가로 스크롤 없이 그려지고 콘솔 오류가 없으며, 이름 · 본문의 마크업은 글자로만 보인다. 승인을 누르면 요청이 생기고 "VM 처리 대기" 뒤 결과가 카드에 나온다. 버킷 이름이 틀리면 "아직 안 올림"이 아니라 오류로 보인다 |
| AC-54 | 문의 시험(FR-6.20): 합성 AAA 하루치(`test/fixtures/aaa/norm`)를 모의 AAA 버킷으로 두고 "쏘렌토 디젤 2020년식 이상 예산 4000만원 …" 을 보내면 `.done` 이 `state/tests/<id>.json` 을 가리키고, 결과는 시험 대역 표시 · 검색 2 · 추천 1 · 제외 1 · 제시 가격 39,880,000 · 내부 31,900,000(예측 낙찰가)이며, CRM 표(고객 · 문의 · 검색 · 발송 · outbox · lot)는 그대로다. 버킷 어디에도 전화 · 이메일 · 출품 키 · VIN 이 없고, AAA 버킷에서는 `norm/` 의 세 파일만 읽는다. 빈 글 · 2,001자 · 없는 날짜 · 잘못된 날짜 · 승인자 아님은 거절, 20건을 넘으면 오래된 결과 파일이 지워진다 |
| AC-55 | 문의·검색 상태(FR-6.20): `state/inquiries.json` 에 실제 문의는 가린 본문 · 이름 · 끝 4자리 · 입력 값 · 반환 값(저장된 검색이면 `mq` 의 승인 카드 행, 없으면 시험 대역 또는 `none` 의 X2 요청 — T 데이터 · 고객 번호 없음)이 있고, 같은 날짜 · 같은 문의는 다시 검색하지 않으며(세계 1번), AAA 가 파일을 다시 올리면 새로 만든다. 버킷을 읽지 못하면 시험은 이유(HTTP 403 과 할 일)를 받고, 목록은 `backend.error` 와 `none` 으로 계속된다 |
| AC-56 | 문의·검색 탭(FR-6.21): 다리가 내보낸 실제 파일로 첫 탭에 목록 · 입력 값 · 반환 값 표가 그려지고, [검색] → "VM 처리 대기" → VM 한 번 → 결과 표(추천 행 · 제시 가격 · 내부 가격)가 나오며, 새로고침 뒤 목록에 시험이 들어간다. 이름 · 문의의 마크업은 글자로만 보이고 스크립트가 돌지 않으며, 390px 에서 가로 스크롤이 없고 콘솔 오류가 없다 |
| AC-57 | MQ 실제 브로커(FR-3.10, §3 D18): MQ VM 설치 스크립트로 띄운 RabbitMQ 에서 `crm` 계정의 X2 5건이 동시에 각자의 X3 을 받고, 큐가 없는 release 는 1초 안에 "AAA worker 없음", 답이 없으면 제한 시간 뒤 `TIMEOUT`, 형식이 틀린 답은 `crm.search.reply.dlq` 에 쌓이고, `crm` 이 `aaa.*` 큐를 읽으려 하면 403 문구로 실패하며, 브로커 `stop_app` · `start_app` 뒤 기다리던 검색은 곧바로 실패하고 클라이언트가 스스로 다시 붙는다. **AAA worker 와는 미확인** |
| AC-58 | 검색 대역(FR-3.11): MQ 가 답하면 문의 시험 · 실제 문의의 `search.backend` 가 `mq`, worker 큐가 없어지면 같은 문의가 `aaa-norm` 결과와 "MQ 검색 실패 → 대신 표시: …" 메모로 나오고, 그다음 검색은 MQ 로 보내지 않고(차단기) 60초 뒤 다시 시도한다. `norm/` 이 없으면 `none` 에 MQ 이유가 오류로 |
| AC-59 | X5(FR-3.12): 모의 메타데이터 · X5 서버로 — 토큰 요청이 `audience=g9-aaa-x5&format=full` · `Metadata-Flavor: Google`, 같은 토큰을 만료 5분 전까지 다시 씀, 401 은 새 토큰으로 한 번, 403 은 다시 하지 않음, 5xx 는 한 번 다시, 계약 위반 5종은 거절, 벡터는 비트 단위로 같음. **AAA X5 서비스와는 미확인** |
| AC-60 | X5 설치(§3 D18): `AAA_VM` 없이 bootstrap 하면 AAA VM 을 건드리지 않고 `CRM_X5_URL` 이 비며, `AAA_VM=g9-collector` 면 VM 확인 → `g9-allow-x5`(태그 → 태그, 800) → 태그 `g9-aaa` 하나 → `CRM_X5_URL` 순서로, 다시 실행하면 태그 · 규칙을 다시 만들지 않는다. VM 이 없거나 이름 · 포트가 틀리면 아무것도 바꾸지 않고 멈춘다 |
| AC-61 | 웹 게시 인계(FR-6.22): 서명이 공유 시험 벡터 3개를 재현하고, 모의 웹 함수가 모든 요청의 서명을 계약 알고리즘으로 확인한다. 두 패스에 같은 게시가 와도 발송은 받는 사람마다 1건이고 결과는 한 번만 `accepted`(수) — 첫 보고가 실패하면 다음 패스에 보낸다. 받는 사람 규칙(동의 · 철회 · 같은 시각 철회 · 재동의 · 동의 뒤 다른 채널 철회 · 닿지 않음)이 정한 대로이고, 받는 사람 없음 · 잘못된 게시 · 모두 반려는 `skipped`(0), 404 와 `skipped` 의 409 는 다시 보내지 않고 `accepted` 의 409(앞선 시도가 닿고 답만 잃음) 뒤에도 모두 반려되면 `skipped` 를 보내며, 실제 PostgreSQL 에서 두 패스가 겹쳐도 `postResult` 는 한 번이고(`postgres-live.test.ts`), 어떤 경우에도 `sent` 가 없다. web-key 는 `DispatchApprovals` 를 거쳐 outbox 에 넣고 그 사이 철회한 고객은 반려된다. 문의 없는 발송은 철회면 승인할 수 없고 웹 게시는 동의가 있어야 하며 그 뒤 다른 채널 철회가 없어야 한다. 출력 · 오류 · 웹이 받은 요청에 비밀 값 · 전화번호가 없다(`packages/agent/test/web-posts.test.ts`) |
| AC-62 | MQ `/studio`(§3 D27): MQ VM 설치 스크립트로 띄운 실제 RabbitMQ 에서 `crm` · `aaa` · `studio` 의 권한 · topic 권한이 계약과 같고, `studio` 는 `/vector` 에 들어갈 수 없으며, `crm` 은 `studio.in` 을 읽거나 큐를 선언할 수 없고 `data.ready` 를 보내면 403 으로 거절되며, `aaa` 는 `crm.studio` 를 읽을 수 없고 `studio` 는 `draft.request` 를 보낼 수 없다. `g9mq cred export studio` 는 `/studio` 만 싣는다. 대역 STUDIO · 수집기와 함께 CRM 요청 → `draft.started` → `data.request` → `data.ready` → `data.received` → `draft.ready` → CRM 승인 → `draft.released` 가 끝까지 가고, 계약 밖 알림은 `crm.studio.dlq` 에 쌓인다(`mq-live.test.ts`) |
| AC-63 | 웹 시안 상태 · 승인(§3 D27): 같은 알림 두 번 · 늦은 알림 · 모르는 요청은 줄을 바꾸지 않고, 실제 PostgreSQL 에서 같은 알림이 동시에 와도 한 번만 적용되고 두 승인이 동시에 와도 한 번만 잡힌다. 승인은 웹 시험 벡터 4번(서명 · 본문 순서)을 재현하고, 200 이면 `released` · `draft.released`, 403 `not-approver` · `bad-key` · `locked` 와 409 `stale` · `expired` · `version-mismatch` · `not-review` · 401 · 응답 없음은 코드와 한국어 문구로 남으며 고친 키로 다시 승인할 수 있다. 응답 없이 끝난 승인(웹은 배포함)을 같은 승인자가 다시 하면 웹의 200 `already` 로 `released` 가 되고 `draft.released` 는 한 번만 간다(다른 승인자는 409 `not-review`, 틀린 키는 403). 409 `superseded` 는 끝난 상태 `superseded`(다시 승인해도 웹을 부르지 않음)이고, 같은 사이트의 새 `draft.ready` 는 봉투 시각과 미리보기 만료가 둘 다 앞선 `ready` · 웹에서 검토 대기였음이 확실한 `approve_failed` 줄만 `superseded` 로 바꾼다(승인 중 · 응답 없음 · 다른 사이트 · 늦게 온 앞선 시안은 그대로) — 관리 화면은 대체됨에 승인 양식을 보이지 않는다. 승인키는 DB · 로그 · MQ 메시지 · 관리 화면 응답에 없고, Apps Script 요청 종류로는 승인할 수 없다(`studio.test.ts` · `postgres-live.test.ts`) |
| AC-64 | 정형 문구 · 관문(FR-6.24): v1 11종이 ko · en 모두 ERP 줄 1개 · 10개로 1~1,000자에 `{{` 없이 그려지고, 승인 전에는 화면 자료에 없다. 승인 · 사용 중지 · 다시 쓰기 뒤에도 유형마다 사용 중인 판은 하나다. 고치지 않은 T03 · T11 은 화면 미리 보기와 VM 의 글이 글자까지 같고, T04 는 VM 이 넣는 G9 계좌 줄(화면 미리 보기에서는 VM 자리 표시)만 다르다. 다른 계좌(대시 · 빗금 · 줄바꿈 · 보이지 않는 글자로 나눈 것 포함)는 거절되고 G9 계좌는 어떤 구분자로 써도 찾으며 체크 없이는 승인되지 않는다. 판매자 계좌 · 쓴 ERP 값 · 바이어 연결이 바뀌면 승인 · 발송이 거절되고, 금액을 쓰지 않은 글은 입금 기록으로 낡지 않는다. 광고를 거부한 고객 · 바이어에게 T11 이, 직접 쓴 글의 STUDIO 주소가, 처음 연락하는 상대에게 T01 · T02 가 거절된다(`templates.test.ts` · `gates.test.ts` · `template-drafts.test.ts` · `apps-script.test.ts`) |
| AC-65 | 사진 페이지(FR-6.25): `STUDIO_REQUEST` 는 CRM 에 없는 VIS · Telegram 이 아닌 고객 · 다른 고객의 열린 요청이 있는 사이트를 거절하고(고객 요청이 열려 있으면 관리 화면 · CLI 요청도 거절, 같은 고객의 새 요청은 받음), 받은 요청은 `draft.request {stockIds}` 와 `crm_web_draft_links` 한 줄을 남긴다(같은 화면 요청을 다시 보내도 하나). 사진 0장 · 배포 14일 지남 · 더 새 배포 · 다른 고객의 페이지인 T11 은 초안 · 승인 · 발송에서 거절된다. 고객에게 이어진 시안은 관리 화면에서 `confirm_public` 체크 없이는 승인되지 않고 웹을 부르지 않으며, 사진 0장이면 승인 양식이 없다. 고객 사진 페이지 스위치가 꺼져 있으면 `STUDIO_REQUEST` 가 까닭과 함께 거절되고 화면의 [사진 페이지 요청]이 꺼진다(`template-drafts.test.ts` · `studio.test.ts` · `apps-script.test.ts`). v1.36(§3 D29): 출품이 모두 KOLON 인 차도 받음(1:1 차량 제시의 KOLON 제외는 D27 ⑧ 그대로) · `STUDIO_PHOTOS` 는 스위치와 무관하게 `photos.info` 를 보내고 그 회차의 답을 함께 최대 8초 기다려 `state/photo_info.json`(못 물으면 `off` 에 까닭)에 남기며, 화면의 [사진 페이지 요청]은 사진 정보를 물을 수 있으면 열려 차마다 사진 줄을 보이고 답 전에 바꾼 체크는 그대로 둔다 |
| AC-66 | 키트 0.12.0 으로 올리기(§3 D28): 마이그레이션 앞 13개는 키트 0.11.0(`c5a3a49`)의 이름 · 순서 그대로이고 `012_web_posts` · `013_web_drafts` 의 SQL 지문이 0.11.0 과 같다. 0.11.0 목록으로 만든 DB(웹 게시 · 준비된 시안이 든)는 `014_templates` 만 적용하고 그 줄을 그대로 두며, 0.10.0 DB 는 `012` · `013` · `014` 를 적용한다 — 둘 다 그 뒤 `customer-page` 상태를 받고 다른 상태는 여전히 거절하며 `crm_web_draft_links` 가 있는 시안만 가리킨다. 웹 갈래 자체 키트(0.6.2 · 0.6.3 · 0.7.1)가 웹 표를 `007_web_posts` · `008_web_drafts` 로 적은 DB(사용자 VM — 그 뒤 0.8.0 ~ 0.10.0, 웹 게시 · 준비된 시안이 든)는 두 줄을 `012` · `013` 으로 바꿔 적고 `014_templates` 만 적용하며 그 줄을 그대로 두고 `customer-page` 를 받는다(0.11.1 이 이미 바꾼 DB 도 `014` 만, 옛 이름과 새 이름이 둘 다 있으면 옛 줄만 지움 — 키트 0.12.1). 배포하지 않은 개발판(`012_templates`)의 DB 는 아무것도 바꾸거나 이름을 바꾸기 전에 그 이름을 적은 오류(`MigrationLineError`)로 멈춘다. 스위치 줄이 없는 `web.env` 는 지난 설치(`.kit_version`)가 0.11.x 일 때만 설치 뒤 `CRM_WEB_POSTS_HANDOFF=on` 을 얻어 `g9-crm-web-posts` 가 켜진 채이고, 그 밖(웹 갈래 0.6.2~0.7.1 의 것 · 기록 없음)은 `off` 를 얻어 꺼진다(파일의 나머지 · 0600 그대로) — 한 번 생긴 줄은 그 뒤 설치가 바꾸지 않으며, `crm web-posts` 는 스위치가 `on` 이 아니면 DB · 웹에 닿기 전에 exit 2 로 멈춘다. 설치는 마이그레이션을 새 코드(`app.new`)로 돌린 뒤에만 그 코드를 제자리에 놓는다(멈추면 돌던 코드 그대로). 빈 DB 에 여러 `migrate()` 가 한꺼번에 돌아도 오류 없이 각 마이그레이션이 한 번 적용된다(PostgreSQL 16). PC 설치 스크립트는 0.8.0 이상 0.13.0 미만 키트를 받되 0.11.0 · 0.12.0 은 고르지도 받지도 않는다(0.12.1 포함 — 그 둘만 있으면 대신할 판을 말하고 멈춤)(`storage.test.ts` · `erp.test.ts` · `cloud-scripts.test.ts` · `web-posts.test.ts` · `postgres-live.test.ts` · `windows-install.test.ts`) |
| AC-67 | 사진 페이지 진행 표시(§3 D28 '진행 표시', 키트 0.12.2): `web_pages.json` 의 페이지마다 `steps` 는 알려진 단계만 시각 순으로(모르는 · 시각 없는 것 빠짐, 최근 12개), `quiet_after` 는 요청함 15분 · STUDIO 시작 10분 + 다른 진행 중 시안(3시간 안에 움직인 것만)마다 30분 + 5분 · 자료 받음 35분 뒤이고 그 밖의 상태는 없으며, `dispatches` 는 요청한 차량 제시다. 화면은 그 차량 제시 카드에만 페이지를 최근 것 위로 보이고, 상태 · 단계 · 실패 단계의 말이 관리 화면의 것과 같으며, 한계 안이면 '마지막 소식 n분 전', 넘으면 '소식 없음 n분'이고 새 파일 없이 30초 안에 다시 센다. 실패 코드는 글자로만 나오고 390 px 에서 옆으로 밀리지 않는다 |
| AC-68 | [보내기] · 취소 창(FR-6.50 · 6.51, 키트 0.12.11): 전용 주소의 승인자가 Telegram 고객의 작성 칸 · 바이어 칸 · 정형 문구에서 [보내기]하면 초안과 승인이 한 요청에서 끝나고(`drafted_by = decided_by = web:<이메일>`, 메모 '바로 보내기 — 전용 주소 로그인'), 화면이 계산한 지문으로 VM 이 승인한다. 지문이 다르거나 승인이 막히면 초안이 발송 승인에 남고 결과 줄에 까닭이 오며, 직원 · 보기 전용 · Apps Script 길 · 차량 제시 · WhatsApp 고객 · 계좌 체크 없는 글은 거절된다(직원은 웹 API 가 버킷에 쓰기 전에). 승인한 Telegram 발송은 `CRM_SEND_DELAY_SECONDS` 뒤에만 발송기가 집고, 그 안의 `DISPATCH_CANCEL` 은 '보내기 전에 취소함'으로 남기며(전용 주소의 것은 웹 API 가 다리 회차 전에 — 다리는 다시 적용하지 않음) 창이 지난 것 · 발송기가 시도한 것 · 보내는 중 · 보낸 것은 세 길 모두 같은 문구로 거절하고, 취소한 발송은 METHOD 4 · AAA 마킹 · 거래 '제시' 이동에서 빠진다. 누른 지 2분 넘은 [보내기] · 그 사이 바뀐 G9 계좌는 승인되지 않고 카드에 남으며, ERP 줄을 거꾸로 골라도 · 공백이 겹친 바이어 이름 · 자리표시 이름에도 [보내기]가 승인된다. 화면 문구는 VM 의 초를 말하고(0 이면 창 · 단추 없음) Apps Script 화면에는 [보내기 취소]가 없다. 지문은 상태 · 답 파일에 없다 |
| AC-69 | 사진 페이지 승인(FR-6.52 ~ 6.55): 전용 주소의 승인자가 30분 안 로그인으로 미리보기를 새 탭으로 열고 번호판 · VIN 라벨 체크 뒤 [사진 페이지 승인] → '승인 중' → g9-crm-studio 가 VM 의 키로 배포 → '배포됨' + 발송 승인에 T11 초안 1건(`crm:auto`). 로그인이 오래되면 401 `reauth` 뒤 다시 로그인하고 같은 요청을 한 번 더 보내며, 직원 · 보기 전용 · Apps Script 화면에는 단추가 없고 VM 도 거절한다. 키가 한 번 거절(`bad-key` · `locked`)되면 모든 자동 승인이 멈추고 `status` 가 '막힘 — 키가 맞지 않음', 다른 계정 · 키 없음 · 웹 함수 없음 · 고객 페이지 꺼짐 · 사진 0장 · 공개 홍보 시안 · 30분 지난 요청은 배포하지 않는다. 키 · 미리보기 주소는 버킷 · 로그에 없고, 웹 API 를 여는 g9-crm-sync · 관리 화면은 `studio-key.env` 를 읽지 않는다. 직원이 이미 그 고객에게 만든 · 승인한 링크 초안이 있으면 자동 초안을 만들지 않는다 |
| AC-70 | 고객 사진(FR-6.56 · 6.57): 고객이 보낸 사진 · 그림 문서의 사본이 600 KB 이하로 한 번만 쓰이고(회사 계정이 보낸 첨부 · 영상 · PDF 는 없음, 머리에 크기가 없거나 8000 px · 25 Mpx 를 넘는 원본은 쓰지 않음, 14일 넘은 메시지는 없음), 업데이트 전 그림은 회차 뒤 20건 · 20초씩 버킷 원본으로 채우며 Telegram 을 부르지 않고 첫 회차를 막지 않으며, 일시 오류는 3번까지 다시 하고, 14일 지난 사본은 객체 · 줄이 지워진다(버킷 오류에서 멈춤). `messages.json` 의 `media` 에 파일 ID · 해시 · 객체 이름이 없고, 화면은 [사진 보기]를 누를 때만 읽어 `data:` 로만 그리며(형식이 다른 글은 그리지 않음), 보기 전용 계정은 웹 API 에서 403 이다. bootstrap 의 버킷 수명 규칙은 `requests/` 30일 · `previews/` 14일 |
| AC-71 | 수신 점검(FR-6.58 ~ 6.61): `tg status` 의 [수신 점검]이 14줄을 차례대로 보이고 한 원인에 '!!' 하나(그것에 기대는 뒤 항목은 '-'), `--brief` 에는 없다. `status` 의 [Telegram 연결]에 마지막 수신 · 허용된 연결 없음 · 꺼진 연결 줄. 받지 못한 고객 대화는 봇이 그 계정에 연결 · 허용돼 있을 때만 30분마다 세고 건수만 남긴다(저장 연락처는 ERP 바이어 · 진행 거래 · 30일 안 문의 고객만, 작업이 못 넣은 업데이트가 있으면 세지 않음). '꺼진 연결' 의 '!!' 는 허용한 회사 계정의 연결이 모두 꺼졌을 때만이다. `summary.json telegram_receive` 에 봇 사용자명 · 웹훅 주소 · 오류 글이 없고 그것 때문에 summary.json 을 패스마다 다시 올리지 않는다. 화면 요약 'Telegram 받기'는 문제마다 '!!' 와 VM 명령을 보인다 |
| AC-19 (P3) | 한국어·영어가 아닌 문의는 영어로 번역된 뒤 임베딩되고, 원문·번역문이 CRM 원장에 함께 남으며, X2 청크 머리말에 `lang_src`·`translated` 가 적힌다. 번역 경로의 정확도 기준은 P3 에서 정한다 |

## 14. 기술 스택

14.2 는 이 저장소의 TypeScript 구현(Q19 · Q21 · Q23), 14.3 은 지운 Python 구현의 기록, 14.4 는 이 PRD 가 정한 연동 스택(§3 D5·D6), 14.6 은 이식 결과입니다. 상태 표기는 **구현됨**(이 저장소에 있음), **결정**(PRD 로 정했고 표기한 단계에서 구현), **규격**(VECTORBOOK v6 가 정한 AUTO AUCTION ANALYSIS 쪽), **잠재**(계획만, 현재 제작 대상 아님)입니다.

### 14.1 전체 구성

```mermaid
flowchart LR
  subgraph CH["고객 채널"]
    WA["WhatsApp Business"]
    MB["Meta Business Suite<br/>Messenger · Instagram"]
    WF["HTML 웹 폼"]
  end
  subgraph GCP["Google Cloud · G9AUTO 프로젝트 · Compute Engine"]
    subgraph CRMVM["CRM VM"]
      AD["채널 어댑터"]
      AG["CRM-agent<br/>TypeScript · Node 22"]
      EMB1["임베더 사이드카<br/>동일 인코딩 코어"]
      CDB["PostgreSQL<br/>CRM 전용 · outbox · 원장"]
      TW["번역 worker (잠재)<br/>Claude + MCP 클라이언트"]
      GL["용어집 MCP 서버 (잠재)<br/>코드북 별칭"]
      ADM["관리 화면"]
    end
    subgraph MQVM["MQ VM · 공통 인프라 전용"]
      RMQ["RabbitMQ"]
    end
    subgraph AAAVM["AUTO AUCTION ANALYSIS VM"]
      COL["수집기"]
      ENC["인코더 · 인코딩 코어"]
      PG["PostgreSQL + pgvector"]
      SW["탐색 worker"]
      API["PostGraphile<br/>X5 조회"]
    end
    MON["Cloud Monitoring"]
  end
  CL["Claude API<br/>현재 계정"]
  WA --> AD
  MB --> AD
  WF --> AD
  AD --> AG
  AG <--> EMB1
  AG --> CDB
  ADM --> AG
  AG <-->|"X2 · X3 · 번역 요청"| RMQ
  RMQ <--> SW
  RMQ <--> TW
  TW --> GL
  TW -.->|"개인정보 제거본"| CL
  SW --> PG
  COL --> ENC
  ENC --> PG
  API --> PG
  AG -->|"X5"| API
  CDB -->|"X4"| CH
```

**실제 구성 (v1.11, §3 D16 — 사용자가 키트로 설치).** 위 그림의 CRM VM · MQ VM 을 이렇게 만듭니다. 그림의 임베더 사이드카 · 번역 worker · 용어집 MCP · 채널 어댑터(WhatsApp 외)는 아직 없습니다.

| 자원 | 이름 · 설정 |
| --- | --- |
| 프로젝트 · 위치 | `gcloud config` 의 프로젝트(g9auto) · asia-northeast3-a · default VPC |
| CRM VM | `g9-crm` e2-medium · Debian 12 · 20GB · 외부 IP 없음 · 서비스 계정 `g9-crm-vm` — PostgreSQL 16 + pgvector(localhost) · Node 22 · 관리 화면 127.0.0.1:8765 · `crm cloud-sync` · WhatsApp 웹훅 127.0.0.1:8790 · 수신 worker |
| MQ VM | `g9-mq` e2-small · Debian 12 · 10GB · 외부 IP 없음 · 서비스 계정 `g9-mq-vm` — RabbitMQ TLS 5671 · vhost `/vector` · `/crm` |
| AUTO AUCTION ANALYSIS VM | `g9-collector`(이미 있음, 바꾸지 않음) |
| 버킷 | `gs://g9-crm-data-<프로젝트>` — CRM 화면용 상태 파일 · 요청(경매 데이터 버킷과 분리, 권한은 CRM 서비스 계정 · 승인자 · 프로젝트 소유자만, 소프트 삭제 끔) |
| 네트워크 | Cloud NAT `g9-nat` · 방화벽 `g9-allow-iap-ssh` · `g9-allow-amqps`(800) · `g9-deny-ingress`(900, 그 밖 전부 차단) (+ 선택 `g9-allow-https` · 고정 IP `g9-crm-ip`) |
| 화면 | 관리 화면 — IAP SSH 터널로만. CRM 화면 — Apps Script 웹 앱(배포 계정만) |

### 14.2 CRM-agent — TypeScript 구현 (v1.2 전환 · v1.5 완료)

npm workspaces 모노레포. `npm run build`(tsc -b) · `npm test`(vitest).

| 패키지 | 하는 일 | 상태 |
| --- | --- | --- |
| `@crm/contracts` | 도메인 레코드(Customer · Vehicle · Inquiry · Purchase · FeedbackEvent)·설정(AgentConfig, 가산 비율 1.00~3.00)·전송 계약(MQ 봉투, X2 · X3 · X4 · X5, 릴리스 매니페스트, 번역 — 잠재)의 zod 스키마. v1.8: 구조 조건(`Inquiry` 선택 칸 · X2 `filters.scope` · `seats` · `options_required` · `color4` · `accident` · `o_block` · X3 `facts` — §8.10 제안), 검색 점수 기준(`score_thresholds`), WhatsApp 웹훅(`Wa*`, §8.9). v1.9: 봉투 `schema_version` "2" — X2 `mode` · `GenerationScope` · `SpecQuery` · 판정 키 `AccidentFilter`, X3 `VehicleDetails` · `GroupInfo` · `AccidentJudgment` · `checks` · `ProcessTrace`(`LotFacts` · `AccidentFacts` 삭제, §3 D14). JSON Schema 82개를 생성해 AUTO AUCTION ANALYSIS 와 같이 씀 | 구현됨 |
| `@crm/encoding` | v6 576 배치·가중치 프로필·가중합 점수 Σw²cos÷Σw²·가중 공간·float32 base64 코덱, `EncodingCore` 인터페이스와 루프백 임베더 사이드카 클라이언트. 실제 인코딩 코어는 인코더 패키지를 꽂음. v1.8: C 필드 가중 · 옵션 가격 영향 · C 원핫 해독(`decodeCCodes`) | 구현됨(어댑터) · 코어 연결 P0 |
| `@crm/agent` | METHOD 1~4 · 벡터북(`src/v6`) · VECTOR GRAPH(`src/graph`) · 시험 콘솔(`src/trial`, §3 D10) · 시험 웹 페이지(`browser/`, §3 D11) · 발송 승인, 제시 가격 · 견적 통화 · X3 가격 판정 · 제약 판정 · 고객 메시지 · 개인정보 제거 · 규칙 파서 · Claude 파서(계정 고정) · 관리 화면 · PostgreSQL 저장(마이그레이션 · 저장소 · 설정 · outbox · 고객 벡터 · 에이전트 상태) · 워크스페이스 가져오기 · CLI `crm`. v1.8: WhatsApp 수신(`src/whatsapp` — 웹훅 · worker · 고객 등록 · 대화 내보내기), 메시지 로그 · 분류(`src/messages` — 분류 체계 · 규칙 · 학습 모델 · 학습 데이터 · Claude 재분류, `src/admin/messages.ts`), 구조 조건 · 차종 범위 · 검색 점수 기준(`src/v6/requirements.ts` · `targeting.ts`), 검색 품질 평가(`src/eval`, `crm eval-search`). v1.9(§3 D14): 탐색 모드(`v6/targeting.ts`), 차종·세대 · 하위군 재계산(`v6/groups.ts`), 외판·골격 판정(`v6/judgments.ts`), 세대 표와 세대 읽기(`parser/generation-table.ts` · `parser/generations.ts`), 그룹 선호(`v6/profiling.ts`), 묶음 고객 문구(`message.ts`), 승인 카드 내부 표(`admin/approvals.ts`), 처리 4.1 시험 대역(`trial/world-core.ts`) | 구현됨 — X5 · X2/X3 · 사이드카 실제 클라이언트는 인코더 쪽 작업 뒤, WhatsApp 발송기는 다음(§12) |

| 요소 | 버전 | 하는 일 | 고른 이유 |
| --- | --- | --- | --- |
| Node.js | 22 LTS (`.nvmrc`) | 런타임 | 인코더·PostGraphile·MCP SDK 와 같은 런타임 |
| TypeScript | 7.0 (strict, `noUncheckedIndexedAccess`, nodenext) | 전체 구현 언어 | 계약을 컴파일 단계에서 맞춤(§3 R7) |
| zod | 4.x | 레코드·설정·전송 계약 검증, JSON Schema 생성 | pydantic 과 같은 역할, 스키마를 두 시스템이 공유 |
| pg (node-postgres) | 8.x | CRM 전용 PostgreSQL 접속(`CRM_DATABASE_URL`) | 표준 드라이버, 트랜잭션·`FOR UPDATE SKIP LOCKED` |
| PostgreSQL + pgvector | CRM 전용 인스턴스, pgvector 확장 | 원장 · outbox · 설정 · 관리 이력 · 고객 벡터 `vector(576)` | §3 D5. 고객 벡터를 같은 DB 에서 다룸 |
| PGlite + pglite-pgvector | 0.5 (개발 의존성) | 시험·로컬 체험용 프로세스 내 PostgreSQL 18 + pgvector(`crm --pglite <dir>`) | 시험이 실제 SQL·확장을 그대로 탐 |
| @anthropic-ai/sdk | 0.128 | Claude 파싱 — `beta.messages.parse` + `betaZodOutputFormat`, 서버측 `fallbacks`, 계정 고정 | Q3 · FR-2.14 |
| node:http · node:crypto · node:util | 내장 | 관리 화면(루프백·Host 검사·CSRF·CSP), 키 지문, CLI | 추가 의존성 없음 |
| vitest | 5.x | 시험(골든 비교 포함) | 빠른 TypeScript 시험 |
| esbuild | 0.28 (개발 의존성) | 시험 웹 페이지 묶음(`npm run trial-page`) | 같은 CRM 코드를 브라우저 파일 하나로 |
| amqplib | — | RabbitMQ 클라이언트(X2 · X3 · outbox 발행) | 결정 · P0 (인코더와 같은 클라이언트) |
| @modelcontextprotocol/sdk | — | 번역 worker 의 MCP 클라이언트 | 잠재(Q20.1) |
| neo4j-driver (선택) | — | VECTOR GRAPH 를 Neo4j 5.18+ 에 적재(`pushToNeo4j`) | 설치했을 때만 씀 |

**CRM PostgreSQL 스키마** (`crm migrate`, 마이그레이션 `001_init` · `002_methods` · `003_dispatch_approval` · `004_whatsapp` · `005_vis`)

| 표 | 내용 |
| --- | --- |
| `crm_settings` | AgentConfig 한 문서(`agent_config`). 관리 화면이 `offer_markup` 을 바꾸고, 에이전트는 검색마다 읽음 |
| `crm_admin_log` | 관리 화면 변경 이력(시각·설정·이전 값·새 값·변경자·메모) |
| `crm_customers` · `crm_inquiries` · `crm_purchases` · `crm_feedback` | CRM 원장. 연락처와 문의 원문은 개인정보라 이 DB 에만 둠(FR-2.1) |
| `crm_lots` | CRM 이 보고 제시한 lot 의 사본(원장은 AUTO AUCTION ANALYSIS, X5 로 읽음). v1.10 `vis`(VIN 10~17자리, 형식 검사 · 색인 — 재출품이 있어 유일하지 않음)와 생성 열 `stock_no`(낙찰 · 매입이면 `vis` = 재고번호)(`005_vis`, §3 D15) |
| `crm_dispatches` · `crm_outbox` | 발송 기록과 RabbitMQ outbox — 승인 대기 → 승인 때 한 트랜잭션으로 outbox(`003_dispatch_approval`, §3 D11), 재시도 지수 백오프(§3 R3) |
| `crm_customer_vectors` | 고객 선호 벡터 `vector(576)` + `release_id` + `n_lots` (Q18) |
| `crm_customer_blocks` | 576 배치 밖의 고객 블록(국가·예산대·RFM·채널·등급·언어) |
| `crm_agent_state` · `crm_searches` | METHOD 1~4 상태(클러스터 · 매칭 · affinity · boost · 벡터북)와 저장된 검색(질의 T · 결과 · 임베더 지문 — 관리 화면의 활성 지문)(`002_methods`) |
| `crm_customer_identities` | 고객에 닿는 모든 식별자(`wa_id` · `wa_bsuid` · `wa_parent_bsuid` · `wa_username` · `phone_e164` · `email`), (종류, 값)이 같으면 같은 고객(`004_whatsapp`) |
| `crm_customer_merge_candidates` | 한 이벤트의 식별자가 두 고객을 가리킬 때 사람 확인용(값 없이 종류만, 자동으로 합치지 않음) |
| `crm_wa_inbox` | 서명을 확인한 웹훅 원본 바이트(유일 `body_sha256`), 임대 · 시도 · 멈춤 · 오류 종류 · 건수, `WA_INBOX_RETENTION_DAYS` 뒤 삭제. 웹훅 역할 `crm_wa_ingest` 는 이 표에 쓰기(INSERT · id 조회 · 시퀀스)만 |
| `crm_messages` | 채널 공통 메시지 로그 — 방향 `in` · `out` · `echo`, 출처 `live` · `history` · `import`, 유형 · 보낸 시각 · 원문 · 첨부 메타데이터 · 답장 대상 · 언어 · 문의 · 발송, 분류(`labels` jsonb: 분류 · 신뢰도 · 출처 · 근거) · 분류 출처 · 학습 모델 버전, 처리 상태 · 담당자 · 메모, 발송 상태. `(channel, external_id)` 유일 |
| `crm_message_label_log` | 분류 · 상태 변경 감사(행위자 · 출처 · 이전 · 새 분류 id · 상태 · 메모) |
| `crm_wa_status_events` | 상태 콜백 `(wamid, status)` 한 번씩, 오래된 이벤트 표시, 오류 코드 · 요금(번호 없음) |
| `crm_wa_contacts` | 고객별 24시간 창 = 가장 늦은 실시간 고객 메시지 시각, 프로필 이름 |
| `crm_consents` | 수신 동의 · 철회(채널 · 목적 `marketing` · `service` · `all`, 야간 동의, 방법, 근거 메시지 id, 기록자), 가장 늦은 행이 유효 |
| `crm_classifier_models` | 학습한 메시지 분류 모델(토큰 가중치, 메시지 문장 없음) · 예시 수 · 고객 수 · 어휘 수, 가장 늦은 버전을 적용 |
| `crm_schema_migrations` | 적용된 마이그레이션(권고 잠금 아래 하나씩 적용) |

### 14.3 CRM-agent — Python 구현 (v1.5 삭제)

처음 구현(Python 3.10+ · pydantic · NumPy · JSON 워크스페이스 · argparse · http.server · anthropic · neo4j)은 PR #1 의 이전 커밋에 남아 있습니다. TypeScript 결정적 모듈의 골든은 그 구현에서 한 번 내보냈습니다(AC-22). METHOD 1~4 · 벡터북 · VECTOR GRAPH 는 그대로 옮기지 않고 v6 입력으로 다시 작성했으며(Q23), 그 뒤 지웠습니다. `data/sample` 은 샘플 CRM 워크스페이스로 남아 `crm import-workspace` 와 시험에 쓰입니다.

### 14.4 연동 스택 — 결정 (v1.1 · v1.2)

| 층 | 요소 | 하는 일 | 근거 | 상태 |
| --- | --- | --- | --- | --- |
| 인프라 | Google Cloud Compute Engine(KVM 기반 VM), G9AUTO 프로젝트 | CRM VM · AUTO AUCTION ANALYSIS VM · MQ 전용 VM. 같은 기종(CPU 세대·명령어 집합)으로 고정 | §3 D5 · Q8 · Q11 | 결정 · P0 |
| 인프라 | VPC 내부망 | 외부 IP 없음. 방화벽은 서비스 계정·네트워크 태그로 허용 | §3 R3 | 결정 · P0 — v1.11 구현: 두 VM 외부 IP 없음 · Cloud NAT · IAP SSH, MQ 5671 은 서울 default 서브넷 범위 → 태그 `g9-mq`(Q46) |
| 인프라 | 설치 키트 `g9-crm-kit` (`cloud/bootstrap.sh` · `setup_mq_vm.sh` · `setup_crm_vm.sh`) | Cloud Shell 한 번으로 서비스 계정 · 버킷 · NAT · 방화벽 · CRM VM · MQ VM 을 만들고 설치 | §3 D16 | 구현됨(v1.11) — 실행은 사용자 |
| 보안 | Secret Manager | Claude API 키, MQ 계정·인증서, Meta 앱 토큰 보관 | FR-2.14, §3 R3 | 결정 · P0 — v1.11 설치는 VM root 전용 파일(`/srv/g9-crm/.creds` · `/srv/g9-mq/creds`, 0600). 옮길지는 Q45 |
| 보안 | 서명 키 | 인코더가 벡터 매니페스트·골든 세트에 서명하고 CRM 이 공개키로 확인. 방식은 인코더 담당이 정함 | Q2 · §3 D5 | 결정 · P0 |
| 배포 | 사내 저장소 (버전 고정 버킷 · 컨테이너 레지스트리) | 매니페스트·모델·인코딩 코어 이미지를 덮어쓰기 없이 보관 | §3 R2 M2 | 결정 · P0 |
| 임베딩 | Snowflake arctic-embed-l-v2.0 (공식 int8 ONNX, 약 570MB) | 문장 → 1,024차원 → 앞 256차원(MRL) → L2 = T 블록 | 규격 `text_block` | 규격 |
| 임베딩 | 동일 인코딩 코어 (인코더 패키지 · 현재 토크나이저 포함) — 현재 enc-2.1.0 (Python 3 · onnxruntime CPU · tokenizers, 정규화 없음, 문서 배치 32) | CRM 과 인코더가 같은 코어·같은 이미지로 임베딩(배치 1). CRM 은 그 이미지를 별도 프로세스 사이드카로 띄움 | §3 D5 · D7 · R5 · R6 | 결정 · P0 |
| 전송 | RabbitMQ | X2·X3 요청·응답, 번역 요청·응답, release 라우팅, DLQ, 지연 재시도 | §3 R3 · D5 | 결정 · P0, P4 에 3대 클러스터 |
| 전송 | outbox · claim-check | 브로커가 멈춰도 유실 없음, 고객 원문은 브로커에 남지 않음 | §3 R3 | 결정 · P1 |
| 검색·저장 | PostgreSQL + pgvector | lot 400 halfvec 와 HNSW 로 후보, 576 가중합으로 재정렬 | 규격 §10.5 · §3 D5 | 규격 |
| 검색·저장 | 노드 표 + 재귀 CTE | W > D > I > C > O 그래프(별도 그래프 DB 없음) | 규격 `graph.principle`, §2.6 | 규격 |
| 검색·저장 | PostGraphile | 정규화 원장을 읽는 API — CRM 의 lot·노드 조회(X5) | 규격 결정 기록 · §3 R6 | 규격 |
| 저장 | PostgreSQL (CRM 전용 인스턴스) | CRM 원장·outbox·고객 벡터(`release_id` 포함)·관리 이력 | §3 D5 | 결정 · P1 전 |
| 데이터 | 수집기 → 인코더(현재 enc-2.1.0) → 정규화 원장 | 경매 데이터 수집·정규화. 희망가·자사 낙찰 여부·실거래가 종류도 수집 | 규격 §17 · Q17 · §8.7 · §3 D7 | 규격 + 추가 칸(Q22 ④) |
| LLM | Claude API (`claude-opus-5-5`, 회사 현재 계정) | 문의 파싱(직접 호출), 문자열 번역(번역 worker) | Q3 · Q12 · §3 D5 | 파싱 구현됨(Python · TypeScript), 번역 잠재 |
| LLM | MCP — 번역 worker 의 로컬 MCP 클라이언트 + 용어집 MCP 서버 | 코드북 별칭 사전·모델명을 도구로 붙여 차종 이름을 일관되게 번역. 요청·응답은 RabbitMQ | §3 D5 · §8.8 · Q20.1 | 잠재 — 계획만 |
| 채널 | MCP·MQ 로 연결 가능한 모든 통신 객체(어댑터 등록, FR-1.5). 현재 확정: WhatsApp Business Platform · Meta Business Suite(Messenger · Instagram 메시지 API) · HTML 웹 폼. 이메일은 지금 선택하지 않음 | X1 수신(웹훅, 서명 검증), X4 발송(채널 정책 FR-6.10) | §3 D5 · D6 | 결정 · P1 |
| 운영 | 관리 화면 | 가산 비율 설정·변경 이력 | FR-6.8 | 구현됨(Python · TypeScript) — v1.11: CRM VM 127.0.0.1:8765, IAP SSH 터널로만 |
| 운영 | CRM 전용 GCS 버킷 + `crm cloud-sync` | VM ↔ CRM 화면 사이 상태 파일 · 요청 파일(가린 사본만) | FR-6.18 · §3 D16 | 구현됨(v1.11) |
| 운영 | Apps Script 웹 앱 (CRM 화면) | 휴대폰 · PC 에서 발송 승인 · 메시지 로그 · 요약. 배포 계정만 | FR-6.19 · §3 D16 | 구현됨(v1.11) — 배포는 사용자 |
| 전송 | RabbitMQ 브로커 VM `g9-mq` | TLS 5671 · vhost `/vector` · `/crm` · 최소 권한 계정 `crm` · `aaa` · 공용 토폴로지 | §3 R3 · Q8 · §3 D16 | 구현됨(v1.11) — CRM · 인코더 AMQP 클라이언트는 아직 |
| 운영 | Cloud Monitoring | §9 관측 지표 대시보드·경보 | §3 D5 | 결정 · P4 |
| 언어 | TypeScript · Node 22 (전체 전환) | CRM 운영 코드를 인코더와 같은 언어로 | §3 R7 · Q19 | 결정 · 진행 중(§14.6) |
| 검색·저장 | PostGraphile — X5 읽기 전용 → **v1.13: VPC 내부 HTTP `POST /x5/lots` + Google ID 토큰**(§3 D18) | CRM 의 lot·노드 조회. 쓰기 없음 | §3 R6 · Q18 · D18 | 결정 · P1 (CRM 클라이언트 있음) |

### 14.5 구현 선택 — 결정됨 (v1.1 · v1.2)

| 요소 | 결정 |
| --- | --- |
| CRM 운영 저장소 | PostgreSQL (CRM 전용 인스턴스, pgvector 확장) |
| 토크나이저 | 현재 인코더의 인코딩(토크나이저) 그대로 — 별도 선정 없음 |
| 서명 방식 | 인코더 담당이 정함 |
| 모니터링 | Cloud Monitoring |
| 구현 언어 | TypeScript 즉시 전환 (Q19) |
| 임베더 | 별도 프로세스(같은 이미지), CRM 은 루프백 사이드카로 호출 |
| 차량 군집 | v6 그래프 노드(D = 모델·플랫폼, 세분 C) (Q18) |
| X5 | 읽기 전용 — v1.13 부터 VPC 내부 HTTP `POST /x5/lots` (Q18 → §3 D18) |
| 고객 벡터 | `release_id` 표시해 저장, release 끼리 섞지 않음 (Q18) |
| 채널 | MCP·MQ 로 연결 가능한 모든 통신 객체, 현재 확정 3종, 이메일 미선택 (Q20.2) |
| 번역 | 잠재 기능, 계획만 (Q20.1) |
| 기준 버전 | 코드북 6.0.0 · 인코더 enc-2.1.0 → 첫 release `vr-6.0.0-e1`. 버전 차이는 경고만(§3 D7) |

### 14.6 TypeScript 이식 결과 (v1.5)

| 이전 Python 모듈 | TypeScript | 결과 | 확인 |
| --- | --- | --- | --- |
| `models.py` | `@crm/contracts` domain · config | 이식 | 스키마 · 기본값, 샘플 JSON 을 그대로 읽음 |
| `targeting.py` — 제시 가격 · 제약 · 메시지 | `@crm/agent` pricing · constraints · message | 이식 | 골든(AC-22) |
| `targeting.py` — 검색 · 전송 | `v6/targeting.ts` · `v6/channels.ts` | v6 재작성 | AC-27 |
| `privacy.py` | `@crm/agent` privacy | 이식 | 골든(AC-22) |
| `llm.py` | `@crm/agent` parser | 이식 + v1.4 보완 | 골든 · AC-25 |
| `admin.py` | `@crm/agent` admin | 이식 | AC-20 |
| `storage.py` (JSON 워크스페이스) | `@crm/agent` storage (PostgreSQL) | 대체 | `crm import-workspace` |
| `utils.py` | `@crm/agent` money · pycase | 이식 | 골든(AC-22) |
| `vectorize.py` (54차원 FeatureSpace) | `@crm/encoding` (v6 576) | 대체(R6) | 54차원 공간 퇴역 |
| `clustering.py` · `profiling.py` (METHOD 1) | `v6/clustering.ts` · `v6/profiling.ts` · `v6/customer-block.ts` | v6 재작성 | AC-27 |
| `auction.py` · `matching.py` (분석 · METHOD 2) | `v6/vehicle-clusters.ts` · `v6/matching.ts` | v6 재작성 | AC-27 |
| `feedback.py` (METHOD 4) | `v6/feedback.ts` | v6 재작성 | AC-27 |
| `vectorbook.py` | `v6/vectorbook.ts` | v6 재작성 | AC-28 |
| `graph/` | `src/graph` | v6 재작성 | AC-29 |
| `agent.py` | `v6/agent.ts` (`CRMAgent`) | v6 재작성 | AC-27 |
| `cli.py` | `crm` (migrate · admin · llm-pin · import-workspace) | 일부 | METHOD 명령은 실제 연결 뒤(§12) |
| `sample_data.py` | — | 삭제 | `data/sample` 은 남김 |

## 부록 A. 용어

| 용어 | 뜻 |
| --- | --- |
| AUTO AUCTION ANALYSIS | 이 PRD 에서는 G9AUTO 의 경매 데이터 분석 시스템(수집기 → 인코더 → 정규화 원장, VECTORBOOK v6 공간)을 뜻함. CRM-agent 는 `LotSource`(X5) · `SearchClient`(X2→X3) 인터페이스로 붙고, 시험에서는 대역(`test/helpers/v6-fixtures.ts`)을 씀 |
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
| 제시 가격 | 고객에게 보내는 유일한 가격 = 적용 가격 × 제시용 가산 비율(§3 D4) |
| 적용 가격 | 제시 가격의 바탕 — 자사 낙찰 = 낙찰가, 경매 전 = 예측 낙찰가, 유찰 = 희망가 |
| 제시용 가산 비율 | 적용 가격에 곱하는 값. 기본 1.25, 관리 화면에서 1.00~3.00 으로 설정 |
| 자사 낙찰 · 타인 낙찰 | 경매 결과 낙찰인 차 중 자사가 낙찰한 차 · 다른 사람이 낙찰한 차(제시하지 않음) |
| 유찰 · 희망가 | 경매에서 팔리지 않음 · 출품자가 원하는 값 |
| 실거래가 | 경매 밖 실제 거래 기록 — 매입가 또는 판매가(§3 D4) |
| 자사 매입 · 판매 완료 | 경매 밖에서 자사가 사들인 재고(매입가 기준으로 제시) · 이미 팔린 차(제시하지 않음) |
| 동일 인코딩 코어 | AUTO AUCTION ANALYSIS 인코더의 인코딩 코어(토크나이저 포함) — CRM 이 그대로 씀(§3 D5) |
| 가중 공간 · 고객 블록 | 576 벡터를 블록마다 정규화하고 w_b 를 곱한 공간(k-means 용) · 576 배치 밖에 두는 CRM 고객 속성 벡터(§3 R6) |
| MCP | Model Context Protocol — LLM 에 도구·데이터를 붙이는 표준. 번역 worker 의 용어집 연결에 씀(§8.8) |
| Meta Business Suite | Meta 의 Facebook·Instagram 비즈니스 관리 도구. 연동은 같은 Meta 앱의 Messenger·Instagram 메시지 API 로 |
| parent 간선 | 하위 노드 → 상위 노드 외래키. 6.0 에서는 W ← D ← I ← C ← O ← lot 의 나무(§2.6) |
| 공존(Coexistence) | WhatsApp Business 앱 번호를 앱에서 계속 쓰면서 Cloud API 를 함께 쓰는 연결 방식(§3 D12). 앱에서 보낸 메시지는 `smb_message_echoes`(echo)로, 연결 때 이력은 `history` 웹훅으로 옴 |
| BSUID | WhatsApp 의 사업자별 사용자 id(`user_id`, 예 `US.123…`). 사용자 이름 도입으로 번호(`wa_id`)가 웹훅에서 빠질 수 있어 고객을 이것으로도 찾음 |
| echo | 담당자가 휴대폰 Business 앱으로 보낸 메시지 — 메시지 로그 방향 `echo`, 24시간 창을 움직이지 않음 |
| 24시간 창 | 고객의 마지막 메시지(Meta 문서상 통화 포함) 뒤 24시간 — 그 안에서만 자유 메시지, 밖에서는 승인된 템플릿만(FR-6.10) |
| 차종 범위 | 문의가 요청한 차종 · 제조사 · 차급의 집합. 밖의 차량은 어디에도 추천하지 않음(FR-6.13) |
| 검색 점수 기준 | X3 유사도의 절대 기준 ∧ 1위 대비 상대 기준, 임베더 지문별(FR-6.14). 미달은 `BELOW_THRESHOLD` |
| gold · silver 등급 | 사람이 매긴 0~3 관련도 · gold 의도에 대해 lot 칸 규칙으로 매긴 등급(`docs/search_quality_methodology.md` §4) |
| nDCG@10 | 상위 10 순위의 등급 이득(2^g−1)을 순위로 할인해 합한 값 ÷ 이상적 순위의 값 — 검색 품질 주 지표 |
| facts | X3 결과의 내부 전용 lot 사실(C 코드 · 인승 · 옵션 · 색상 · 사고) — CRM 의 최종 판정용(§8.10 제안). v1.9 에서 `details` · `accident` · `checks` 로 대체 |
| 차종·세대 · 하위군 · 클러스터 | 사용자 정의의 AUTO AUCTION ANALYSIS 정규화 분류 세 층(§3 D14). AAA 표: `crm.vehicle_node`(노드 키 `제조사\|차종\|세대\|연료\|변속`) · `crm.vehicle_cluster`(구분자 키 — AAA 코드에서는 "클러스터") · `crm.cluster_group`(AAA 코드에서는 "클러스터 그룹") |
| 그룹 정보 | X3 `group {node, sub, clusters}` — 위 세 층의 키와 이름(FR-5.6). 없으면 CRM 이 앞의 두 층을 다시 계산(`crm-recompute`) |
| 탐색 모드 | `model` · `spec` · `class` · `anything` — 문의를 AUTO AUCTION ANALYSIS 가 어떻게 탐색할지(FR-6.15) |
| 차량 제원 9종 | 제조사 · 차량명 · 최초등록일(연식) · 주행 · 색상 · 연료 · 배기량 · 변속 · 인승 — X3 `details`, 고객에게 가는 유일한 차량 정보 |
| 판정 값 · 판정 판수 | 외판·골격 위치(P01–P19)의 교환 · 판금·용접 · 도장 판정 · 판정이 있는 위치 수(한 위치 = 1판)(§3 D14) |
| 랭크 | 위치의 등급 — 1(볼트 체결 외판) · 2(용접 외판) · A · B · C(골격). 차대·골격 사고(v1.10, Q31) = 2랭크 교환 또는 A · B · C 랭크의 판금·용접 · 교환 |
| 외판 도장 판수 | 외판(P01 · P02 · P03 · P04 · P06 · P07 · P08, 13곳 — P05 제외) 중 도장 또는 판금·용접이 있는 위치 수, 표기 "외판 n판 도장"(Q32, §3 D15) — `paint_max` 가 읽음 |
| VIS · 재고번호 | VIN 10~17자리 8글자 — CRM 과 AUTO AUCTION ANALYSIS 사이의 차량 식별키(X3 `vis`), 자사 재고의 재고번호(Q34, §3 D15). 차량번호가 아님 |
| G 사슬 | VIN 이 없는 차의 1차 분류용 제조사 > 차종 > 세대 색인 — 탐색 때 만들고 코드북 노드가 아님(Q36) |
| C 블록 정규화 값 | 한 차의 C 코드 여섯 칸(제조사 티어 · 종별 · 차종 · 연료 · 변속기 · 색상군) — 차급 모드의 `c_profile`, 사용자의 모닝 예 |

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
