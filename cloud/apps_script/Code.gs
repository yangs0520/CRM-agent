/**
 * G9 CRM — 클라우드판 Apps Script 웹 앱 (대화 · 고객 로그 · 거래 진행 · 발송 승인 · 문의·검색 · 메시지 로그)
 *
 * CRM 가상 머신(g9-crm)이 비공개 CRM 버킷에 올리는 파일을 읽습니다. 경매 데이터 버킷(g9-g9auto-data)과는 다른 버킷입니다.
 *   state/summary.json     요약(승인 대기 · 오늘 메시지 · 미처리 · 분류별 수) — VM 이 30초마다 확인, 바뀔 때만 올림
 *   state/messages.json    메시지 로그(최근 14일 · 최대 2,000건) — 개인정보를 지운 사본만(원문은 VM DB 밖으로 안 나감)
 *   state/approvals.json   발송 승인 대기(고객에게 그대로 나갈 메시지 + 내부 확인 표) · 최근 결정 20건
 *   state/inquiries.json   문의·검색: 최근 14일 문의(최대 300건) + 문의 시험 20건 — 입력 값(해석한 조건) · AAA 반환 값(검색 결과)
 *   state/customers.json   고객 카드(24시간 창 · 동의 · 메시지 수 · 이어진 ERP 바이어) · 거래(13단계 — 키트 0.12.6, 그 전 14단계)와 그 기록 · ERP 계약 제안 · 고객 메모
 *                          · CRM 이 쓴 메시지(초안 · 제시 · 발송 상태) · 채널별 발송 켜짐(channels)
 *   state/buyers.json      ERP 바이어 전체(키트 0.10.0 — ERP 일 마감 원장의 읽기 전용 거울): 바이어 정보 · 계약 내역 · 대차 합계 · 이어진 고객
 *                          · Telegram 연락처 후보 · ERP 원장 · 회사 Telegram 계정 상태
 *   state/templates.json   사용 중인 정형 문구(키트 0.12.0): 유형 · 판 · 목적 · 언어(ko · en) · 본문 · 변수 사양 — 개인정보 없음
 *   state/web_pages.json   고객에게 이어진 STUDIO 사진 페이지(키트 0.12.0, 최근 30일 · 아직 보관 중인 고객 페이지는 그 뒤에도): 상태 · 주소 · 차량 ·
 *                          사진 수 · 보낼 수 없는 이유(unsendable — remove_due 는 지울 차례지만 아직 열림) — 승인키 · 승인자 · 미리보기 주소 없음
 *                          · 키트 0.12.11: 전용 주소의 [사진 페이지 승인] 가능 여부(studio_approve — VM 승인키 상태: 등록됨 · 없음 · 막힘) ·
 *                          페이지마다 승인 중(approve_requested_at) · 안 된 이유 · 자동 링크 초안(auto_link) · 발송 승인에 있는 링크 초안(link_pending)
 *   state/photo_info.json  사진 정보(키트 0.12.3, 최근 60분 · 50건): 화면이 물은 차량(VIS)마다 수집기의 답(photos.ready) — 경매장 사진 수 ·
 *                          추출 여부 · G9 촬영 수 · 페이지에 들어갈 사진 수 · 넣을 수 없는 이유. available = VM 이 수집기에 물을 수 있음(MQ /studio)
 *                          — 사진 주소 · 파일 이름 · 번호판 · VIN 없음. 키트 0.12.4: thumbs{available, off}(이 VM 이 썸네일을 받을 수 있는지) ·
 *                          요청마다 thumbs_supported(true = 수집기가 썸네일 · 고른 사진 저장을 받음 · false = 받지 않는 판 · null = 차량 없는 답
 *                          또는 수집기 오류라 알 수 없음) · 차량마다 lots[{site, photos}](출품별 지금 보관된 썸네일 수 — 0 이어도 출품은 있음)
 *   state/photo_picks.json 고른 사진 저장(키트 0.12.4, 최근 7일 · 50건): [고른 사진 저장](STUDIO_PICKS)마다 수집기의 추출 결과(photos.extracted)
 *                          — 차량 · 썸네일 작업 · 고른 순서(idx) · 고른 수(picked — [원본 받기]는 all: true · null) · 추출 수 · 실패 수 ·
 *                          출품 사진 수(total). 출품 키 · 사진 번호 · 주소 없음
 *   state/marks.json       AAA 추적(키트 0.12.5): 마킹 · 추적 사건이 있는 문의(최근 60일 · 최대 200건) — 문의마다 고객 · 추적 중 대수 · 최근 요청
 *                          5건(보냄 · 수집기 답 · 오류) · 차량(VIS · 경매장 · 상태 · 시작 · 끝)과 수집기가 보낸 사건(재출품 · 시작가 변경 · 결과 ·
 *                          다른 경매장 동시 출품 · 14일 재출품 없음 — 차마다 10건). available = VM 이 수집기(AAA)에 마킹 요청을 보낼 수 있음
 *                          (MQ /studio). 출품 키 · 차량번호 · VIN 전체 없음 — 낙찰가는 소유자 화면에만(고객에게 보내지 않음)
 *   state/thumbs/<job>.json 썸네일 작업 하나(getThumbs, 키트 0.12.4): 차량마다 출품(회차) · 사진 상태 · 묶음 준비 — VM 이 24시간 뒤 지움
 *   thumbs/<job>/<VIS>/<k>.json 썸네일 묶음 하나(getThumbPack): 12장까지의 중간 화질 JPEG(base64) — 화면에서 보기만(내려받기 · 공유 없음)
 *   previews/<메시지>/<n>.json 고객이 보낸 사진의 화면 사본 하나(getMediaPreview, 키트 0.12.11 ②): {v, message_id, idx, mime, w, h, data(base64)}
 *                          — 600 KB 이하 JPEG · PNG · WebP, 고객 메시지만(회사 계정이 보낸 첨부는 정보만). [사진 보기]를 눌렀을 때만 읽고
 *                          data: 주소로만 그림(내려받기 · 공유 없음). 14일 뒤 지움(버킷 보관 규칙 + VM). 원본(media/telegram/)은 읽지 않음
 *   state/tests/<id>.json  문의 시험 결과 하나(getTest) — VM 이 마지막 20건만 남김
 * 화면의 [검색]·[승인]·[반려]·[처리 상태]·[분류 저장]·[새 거래]·[단계]·[거래 수정]·[메모]·[승인 요청] → submitRequest 가 requests/<id>.json 에 요청만 올림
 *   (0.10.0: [바이어 연결]·[연결 해제]·Telegram 연락처 [연결]·[아님]·바이어 [승인 요청]·ERP [지금 불러오기]·[ERP 계약 연결])
 *   (0.12.0: [정형 문구] → [승인 요청] · [사진 페이지 요청] · 사진 페이지 [링크 보내기] · 계좌가 든 글의 '입금 계좌 = G9 계좌 확인')
 *   (0.12.3: [사진 페이지 요청] 창을 열면 ① 사진 정보 확인(STUDIO_PHOTOS — 수집기에 묻기만, 고객에게 가지 않음) → ② [요청](STUDIO_REQUEST))
 *   (0.12.4: ① 아래 차량마다 [썸네일 ▾](STUDIO_THUMBS) → 차마다 24장까지 고름 → ② [고른 사진 저장](STUDIO_PICKS — 수집기가 그 사진만 추출)
 *    → ③ [요청](STUDIO_REQUEST + picks_request))
 *   (0.12.5: 문의·검색 검색 결과에서 고른 차의 [AAA 추적 시작](MARK_SET) · [추적 끝](MARK_CLEAR — 고객 정보의 AAA 추적에도) · [추적 새로 고침](MARK_LIST);
 *    [사진 페이지 요청]의 썸네일은 이전 회차(출품 2 …)에서도 고름 — 차마다 한 출품)
 *   → VM(crm cloud-sync)이 관리 화면과 같은 경로로 처리하고 requests/<id>.done.json(결과)을 올림 → 화면은 requestResult 로 읽음
 *   버킷에 쓸 수 있는 계정은 CRM VM 서비스 계정 · 승인자 · 프로젝트 소유자뿐(bootstrap 이 정함) — 이것이 접근 통제
 *   요청의 actor 는 이 화면이 적는 기록. VM 은 그 계정이 CRM_CLOUD_APPROVERS(설치 때 Cloud Shell 계정)에 있을 때만 처리
 * 승인해도 발송은 VM 설정(WA_SEND_ENABLED=false · TG_SEND_ENABLED)을 따릅니다 — WhatsApp 은 보내지 않고, Telegram 은 VM 에서
 *   sudo g9crm tg send on 을 한 뒤에만 회사 Telegram 계정(MTProto)으로 보냅니다(처음에는 꺼짐).
 * [승인 요청](MESSAGE_DRAFT · BUYER_TG_DRAFT · TEMPLATE_DRAFT)도 바로 보내지 않고 발송 승인 대기에 올립니다(WhatsApp 24시간 창 밖 ·
 *   수신 거부 고객 · Telegram 발송 꺼짐은 VM 이 거절). 정형 문구는 VM 이 ERP 값을 다시 읽어 만든 글이 보낼 글이고(화면 미리 보기는 참고),
 *   첨부 파일(계약서 · 사진)은 키트 0.13.0 부터 — 그 전에는 attachments 가 있는 요청을 거절합니다.
 * 키트 0.12.11(R18 A안): 전용 주소(g9-crm.web.app)의 승인자는 [보내기] 한 번으로 초안 + 승인(send_now — Google 로그인 토큰이 승인의 증명).
 *   이 화면(Apps Script)은 두 단계 그대로 — 요청의 actor 는 기록일 뿐 인증이 아니므로 send_now 를 거절합니다([승인 요청] → [승인]).
 *   Telegram 승인은 모두 VM 의 취소 창(CRM_SEND_DELAY_SECONDS, 기본 30초) 뒤에 나가고, 그 안에 전용 주소 · VM 관리 화면의
 *   [보내기 취소](DISPATCH_CANCEL)로 멈출 수 있습니다 — 이 화면에는 [보내기 취소]가 없습니다(요청은 VM 의 다음 동기화 때 읽혀 대개 늦음).
 * ERP 자료(바이어 · 계약 · 대차)는 읽기만 합니다 — 고치는 곳은 ERP. 전체 번호 · Telegram 사용자 ID 는 ERP 바이어와 거기 이어진 고객만(Q91).
 *   화면은 채널(WhatsApp · Telegram)을 표시하고, 바이어에 이어지지 않은 Telegram 고객은 번호 대신 Telegram ID 끝 4자리(TG …1234)로 보여 줍니다.
 * 화면: 기본 = CRM 화면 · ?diag = 진단(버킷 연결 · 상태 파일 시각 · 버전 · 배포 주소)
 * 배포: 배포 → 새 배포 → 유형 웹 앱 → 실행 사용자 "나" · 액세스 권한 "나만"
 * 내부 매입 검토용 — 외부 공유 금지
 */
var BUCKET = 'g9-crm-data-PROJECT';  // ← 설치 때 안내된 버킷 이름으로 바꾸세요
var GS_VERSION = 'crm-0.12.11';       // 이 Code.gs 의 버전 — 화면 '요약'과 ?diag 에서 확인
var API = 'https://storage.googleapis.com/storage/v1/b/';
var UPLOAD = 'https://storage.googleapis.com/upload/storage/v1/b/';
var STATE_FILES = { summary: 'state/summary.json', messages: 'state/messages.json', approvals: 'state/approvals.json', inquiries: 'state/inquiries.json',
  customers: 'state/customers.json', buyers: 'state/buyers.json', templates: 'state/templates.json', web_pages: 'state/web_pages.json',
  photo_info: 'state/photo_info.json', photo_picks: 'state/photo_picks.json', marks: 'state/marks.json' };
var TESTS_PREFIX = 'state/tests/';
/** 썸네일(키트 0.12.4): 작업 상태 파일 state/thumbs/<job>.json · 묶음 thumbs/<job>/<VIS>/<k>.json — 이름은 검사한 값으로만 만듦 */
var THUMBS_STATE_PREFIX = 'state/thumbs/';
var THUMBS_PREFIX = 'thumbs/';
var THUMB_JOB_RE = /^[0-9a-f]{32}$/;   // 썸네일 작업 번호(crm_thumb_jobs.job_id)
/** 고객 사진 화면 사본(키트 0.12.11 ②): previews/<메시지 id>/<첨부 번호>.json — 이름은 검사한 값으로만 만듦 (VM messages/previews.ts 와 같게) */
var PREVIEWS_PREFIX = 'previews/';
var PREVIEW_MESSAGE_ID_RE = /^M-[0-9a-f]{16}$/;   // 메시지 로그 번호(crm_messages.message_id)
var MAX_PREVIEW_IDX = 9;                          // 첨부 번호 0 ~ 9
/** 화면 요청 종류(계약 schema_version 1 — VM packages/agent/src/cloud/bridge.ts 와 같게) */
var REQUEST_KINDS = ['DISPATCH_APPROVE', 'DISPATCH_REJECT', 'MESSAGE_RELABEL', 'MESSAGE_STATE', 'MESSAGE_STAGE', 'INQUIRY_TEST',
  'DEAL_CREATE', 'DEAL_STAGE', 'DEAL_EDIT', 'CUSTOMER_NOTE', 'MESSAGE_DRAFT',
  'BUYER_LINK', 'BUYER_UNLINK', 'TG_CONTACT_LINK', 'TG_CONTACT_DISMISS', 'BUYER_TG_DRAFT', 'ERP_SYNC', 'DEAL_ERP_LINK',
  'TEMPLATE_DRAFT', 'STUDIO_REQUEST', 'STUDIO_PHOTOS', 'STUDIO_THUMBS', 'STUDIO_PICKS', 'MARK_SET', 'MARK_CLEAR', 'MARK_LIST',
  'INQUIRY_SEARCH', 'PROPOSAL_DRAFT', 'SEARCH_THUMBS', 'DISPATCH_CANCEL', 'STUDIO_APPROVE'];
/**
 * [보내기](키트 0.12.11 — send_now: 초안과 승인을 한 번에)는 전용 주소에서만 — 이 화면의 요청은 actor 가 인증이 아니라서 받지 않음
 * (packages/agent/src/cloud/screen-request.ts 와 다른 점 — [사진 페이지 승인]과 함께 둘)
 */
var SEND_NOW_WEB_ONLY = '바로 보내기는 전용 주소(g9-crm.web.app)에서만 — 이 화면은 [승인 요청] → [승인]';
/**
 * [사진 페이지 승인](STUDIO_APPROVE, 키트 0.12.11): 전용 주소(g9-crm.web.app — Google 로그인 · 승인자 · 최근 30분 안 로그인)에서만.
 * 이 화면의 계정(actor)은 화면이 적는 값이라 VM 에 있는 STUDIO 승인키로 배포하는 근거가 되지 못함 — 여기서는 받지 않고 VM 관리 화면 [웹 시안]
 * (VM 도 같은 문구로 거절 — cloud/bridge.ts STUDIO_APPROVE_WEB_ONLY)
 */
var STUDIO_APPROVE_WEB_ONLY = '사진 페이지 승인은 전용 주소(g9-crm.web.app)에서만 — 이 화면은 VM 관리 화면 [웹 시안]';
/** 바이어 · ERP 요청(키트 0.10.0) — 필드 검사는 buyerRequest_ */
var BUYER_KINDS = ['BUYER_LINK', 'BUYER_UNLINK', 'TG_CONTACT_LINK', 'TG_CONTACT_DISMISS', 'BUYER_TG_DRAFT', 'ERP_SYNC', 'DEAL_ERP_LINK'];
var MAX_BUYER_CODE_CHARS = 80;       // ERP 바이어 코드(crm_erp_buyers.code)
var MAX_CONTRACT_NO_CHARS = 64;      // ERP 계약번호 · 견적번호(crm_erp_contracts.contract_no · pi_no, 키트 0.12.9)
var TG_USER_ID_RE = /^[1-9][0-9]{0,19}$/;  // Telegram 사용자 ID(숫자만)
/**
 * 정형 문구(TEMPLATE_DRAFT) · STUDIO 사진 페이지(STUDIO_REQUEST) 요청(키트 0.12.0) — 필드 검사는 templateRequest_ · studioRequest_
 * (사진 정보 STUDIO_PHOTOS(키트 0.12.3)도 STUDIO_REQUEST 와 같은 검사)
 */
var TEMPLATE_ID_RE = /^T[0-9]{2}$/;  // 유형(crm_templates.type_id: T01 …)
var TEMPLATE_LANGS = ['ko', 'en'];
var MAX_TEMPLATE_VERSION = 9999;
var MAX_ERP_VIDS = 10;               // 한 정형 문구가 참조하는 ERP 줄(crm_erp_contracts.erp_vid)
var MAX_ERP_VID_CHARS = 80;
var WEB_DRAFT_ID_RE = /^[0-9a-f]{32}$/;   // STUDIO 요청 번호(crm_web_drafts.request_id)
var MANUAL_FIELDS = ['bl_no', 'vessel', 'eta'];   // 직접 입력(T08 B/L · 선명 · ETA — CRM · ERP 거울에 없는 값)
var BL_NO_RE = /^[A-Z]{4}[0-9]{6,12}$/;
var MAX_VESSEL_CHARS = 60;
/** 직접 입력 값에서 VM 이 거절하는 서식 문자(유니코드 Cf 전부 — 키트 0.12.0 부터 INVISIBLE_RE 에도 들어 있음) */
var FORMAT_RE = new RegExp('\\p{Cf}', 'u');
var VIS_RE = /^[A-HJ-NPR-Z0-9]{8}$/;  // VIN 10~17번째(@crm/contracts VIS_RE)
var MAX_STUDIO_VIS = 50;             // STUDIO draft.request · photos.info 의 재고번호 한도
/**
 * 썸네일 · 고른 사진 저장(키트 0.12.4 — VM cloud/bridge.ts 와 같은 한도): STUDIO_THUMBS 는 한 번에 10대, STUDIO_PICKS 는 50대 ·
 * 차마다 1 ~ 24장(고른 순서 = 페이지 순서, 첫 장 = 대표) · 모두 300장까지. idx 는 썸네일 작업 안의 사진 번호(차마다 1 ~ 48)
 */
var MAX_THUMB_VIS = 10;
var MAX_PICK_VIS = 50;
var MAX_PICKS_PER_CAR = 24;
var MAX_PICK_PHOTOS = 300;
var MAX_THUMB_IDX = 48;
var MAX_THUMB_PACK = 48;             // 묶음 번호 k(차마다 48장 · 묶음 하나에 1장 이상)
/**
 * AAA 추적(키트 0.12.5 — VM cloud/bridge.ts 와 같은 검사): 문의 번호는 CRM 문의 id 그대로(대소문자 유지 — 수집기 inquiryId 와 같은 규칙),
 * MARK_SET 의 VIS 는 1 ~ 200대(같은 VIS 두 번은 거절). 이 세 요청은 정한 값만 받음 — 그 밖의 값(메모 · 출품 키 …)이 있으면 거절.
 * 출품 키는 VM 이 그 문의의 검색 결과에서 VIS 로 찾음(화면은 모름)
 */
var MARK_KINDS = ['MARK_SET', 'MARK_CLEAR', 'MARK_LIST'];
var MARK_FIELDS = { MARK_SET: ['customer_id', 'inquiry_id', 'vis'], MARK_CLEAR: ['customer_id', 'inquiry_id'], MARK_LIST: ['customer_id', 'inquiry_id'] };
var MARK_REF_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;   // studio/contract.ts MARK_REF_RE (inquiryId · customerRef)
var MAX_MARK_VIS = 200;                                    // studio/contract.ts MARK_SET_MAX
/**
 * 대화의 인쿼리 흐름 · 검색 사진(키트 0.12.6 — VM cloud/bridge.ts checkFlowRequest 와 같은 검사, 정한 값만):
 * INQUIRY_SEARCH(탐색 — 검색 저장) · PROPOSAL_DRAFT(차량 제시 — 저장한 검색의 추천 차 1 ~ 20대, 발송 승인 대기로) ·
 * SEARCH_THUMBS(사진 보기 — 문의 또는 임의 검색의 차 1 ~ 10대, 고객 없는 썸네일)
 */
var FLOW_KINDS = ['INQUIRY_SEARCH', 'PROPOSAL_DRAFT', 'SEARCH_THUMBS'];
var FLOW_FIELDS = { INQUIRY_SEARCH: ['customer_id', 'inquiry_id'], PROPOSAL_DRAFT: ['customer_id', 'inquiry_id', 'vis', 'note'], SEARCH_THUMBS: ['inquiry_id', 'search_id', 'vis'] };
var MAX_PROPOSAL_VIS = 20;                                 // cloud/bridge.ts PROPOSAL_MAX_VIS
var CONTROL_RE = /[\x00-\x1f\x7f-\x9f]/;
/**
 * 고객에게 갈 글에서 거절하는 보이지 않는 글자 — VM(packages/agent/src/messages/gates.ts hasInvisible)과 같은 집합: 유니코드
 * 서식 문자 Cf 전부(소프트 하이픈 · 폭 0 · 방향 제어 · 단어 잇기 · BOM …)와 빈칸처럼 보이는 글자(결합 자소 잇기 U+034F ·
 * 한글 채움 문자 U+115F · U+1160 · U+3164 · U+FFA0 · 크메르 U+17B4 · U+17B5 · 몽골 변이 선택자 U+180B~U+180D · U+180F ·
 * 점자 빈칸 U+2800) — 계좌번호를 끊어 숨기는 데 쓰일 수 있음. 이모지의 변이 선택자 U+FE00~U+FE0F 는 허용
 */
var INVISIBLE_TEXT = '보이지 않는 글자(폭 0 · 방향 제어 · 소프트 하이픈 · 한글 채움 문자 등)가 있습니다 — 지우고 다시 쓰세요';
var INVISIBLE_RE = /[\p{Cf}\u034f\u115f\u1160\u17b4\u17b5\u180b-\u180d\u180f\u2800\u3164\uffa0]/u;
/** 메시지 분류 코드(packages/agent/src/messages/taxonomy.ts MESSAGE_LABELS 와 같게) */
var MESSAGE_LABELS = ['inquiry.stock', 'inquiry.price', 'file.photo', 'file.video', 'doc.contract', 'doc.registration', 'doc.deregistration',
  'doc.export_declaration', 'fund.transfer', 'other.greeting', 'other.thanks', 'other.opt_out', 'other.unknown'];
var MESSAGE_STATES = ['open', 'doing', 'done'];
var REQUEST_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
var MAX_REQUEST_BYTES = 16 * 1024;   // VM 은 16 KiB 넘는 요청을 처리하지 않음
var MAX_NOTE_CHARS = 200;            // 메모 — VM 이 결정 · 분류 기록에 남기는 길이(넘으면 VM 도 거절)
var MAX_INQUIRY_CHARS = 2000;        // 문의 시험 — VM 이 받는 문의 길이(글자 수)
var MAX_DRAFT_CHARS = 1000;          // [승인 요청] 메시지 — VM 이 받는 길이(글자 수)
/** 거래(packages/agent/src/storage/deals.ts 와 같게) */
var DEAL_STAGE_COUNT = 13;           // 키트 0.12.6: 인쿼리 1~3 · 계약 4~9 · 물류 10~13 (storage/deals.ts DEAL_STAGES)
var STAGE_RANGE_ERROR = '단계는 1 ~ ' + DEAL_STAGE_COUNT + ' 입니다';
var MESSAGE_STAGE_RANGE_ERROR = '메시지 단계는 0(해당 없음) ~ ' + DEAL_STAGE_COUNT + ' 입니다';   // MESSAGE_STAGE(키트 0.12.6)
/** DEAL_STAGE · DEAL_CREATE 에 화면의 단계 표 표시(stages: 13)가 없음 — 0.12.5 이전 화면(14단계)의 번호는 마이그레이션 019 뒤 다른 단계 (bridge.ts STAGE_TABLE_OLD 와 같게) */
var STAGE_TABLE_OLD = '화면이 옛 판(14단계)입니다 — 새로 고침하세요 (Apps Script crm-0.12.6)';
var DEAL_ID_RE = /^D-[0-9]{4,}$/;
var DEAL_STATUSES = ['open', 'hold', 'done', 'cancelled'];
var DEAL_DOCS = ['export_declaration', 'deregistration'];
var DOC_STATES = ['requested', 'sent'];
var PROPOSAL_KINDS = ['stock', 'price'];
var DEAL_EDIT_FIELDS = ['title', 'status', 'currency', 'offer_amount', 'terms', 'next_action'];
/** 키트 0.12.9: 견적(PI 번호 · 금액)은 ERP 에서 옴 — DEAL_EDIT 로 바꾸지 않음 (storage/deals.ts PI_FROM_ERP 와 같게) */
var PI_FIELDS = ['pi_no', 'pi_amount'];
var PI_FROM_ERP = '견적 번호 · 금액은 ERP 에서 옵니다';
/** 키트 0.12.9: 새 거래는 문의에서만 — DEAL_CREATE 에 inquiry_id 가 없으면 거절 (storage/deals.ts DEAL_NEEDS_INQUIRY 와 같게) */
var DEAL_NEEDS_INQUIRY = '문의(탐색번호)를 골라야 거래를 만들 수 있습니다';
var MAX_AMOUNT = 999999999999;

function doGet(e) {
  var p = (e && e.parameter) || {};
  if (p.diag !== undefined) return diagPage_();
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('G9 CRM')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover');
}

/* ── 버킷(GCS JSON API) ───────────────────────────── */
/** BUCKET 을 안 바꿨거나 버킷 이름 형식이 아니면 바로 알림(버킷에 묻기 전) */
function bucketCheck_() {
  if (/PROJECT/.test(BUCKET)) throw new Error('Code.gs 맨 위 BUCKET 을 설치 때 나온 버킷 이름(예: g9-crm-data-g9auto)으로 바꾸고 저장 → 배포 관리 → 새 버전으로 배포하세요');
  if (!/^[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]$/.test(BUCKET)) throw new Error('BUCKET 이름 형식이 아닙니다: ' + BUCKET);
}
/** 버킷 응답 코드 → 할 일 */
function bucketHint_(code) {
  if (code === 400) return 'BUCKET 이름을 확인하세요';
  if (code === 401) return '다시 로그인하거나 getState 를 한 번 실행해 권한을 승인하세요';
  if (code === 403) return '이 계정에 버킷 권한이 없습니다 — 배포 계정을 APPROVERS 로 bootstrap 을 다시 실행하세요';
  if (code === 404) return 'BUCKET 이름이 맞는지 · 설치가 끝났는지 확인하세요';
  return '잠시 뒤 다시 시도하세요';
}
function headers_() { return { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }; }
function objBase_(name) { return API + encodeURIComponent(BUCKET) + '/o/' + encodeURIComponent(name); }
function objUrl_(name) { return objBase_(name) + '?alt=media'; }
function metaUrl_(name) { return objBase_(name) + '?fields=' + encodeURIComponent('name,generation,updated,size'); }

function gcsText_(name) {
  var r = UrlFetchApp.fetch(objUrl_(name), { headers: headers_(), muteHttpExceptions: true });
  if (r.getResponseCode() === 404) return null;
  if (r.getResponseCode() !== 200) throw new Error('버킷 읽기 오류 ' + r.getResponseCode() + ' — ' + r.getContentText().slice(0, 180));
  return r.getContentText('UTF-8');
}

function gcsList_(prefix, limit) {
  var out = [], token = '';
  do {
    var url = API + encodeURIComponent(BUCKET) + '/o?prefix=' + encodeURIComponent(prefix) +
      '&fields=' + encodeURIComponent('items(name,updated,size),nextPageToken') + (limit ? '&maxResults=' + Math.min(limit, 1000) : '') + (token ? '&pageToken=' + encodeURIComponent(token) : '');
    var r = UrlFetchApp.fetch(url, { headers: headers_(), muteHttpExceptions: true });
    if (r.getResponseCode() !== 200) throw new Error('버킷 목록 오류 ' + r.getResponseCode() + ' — ' + r.getContentText().slice(0, 180));
    var j = JSON.parse(r.getContentText());
    (j.items || []).forEach(function (it) { out.push(it); });
    token = j.nextPageToken || '';
  } while (token && (!limit || out.length < limit));
  return out;
}

/** 새 파일만 씀(같은 이름이 있으면 실패 — ifGenerationMatch=0) */
function gcsCreateJson_(name, value) {
  var body = JSON.stringify(value);
  var r = UrlFetchApp.fetch(UPLOAD + encodeURIComponent(BUCKET) + '/o?uploadType=media&ifGenerationMatch=0&name=' + encodeURIComponent(name),
    { method: 'post', contentType: 'application/json; charset=utf-8', payload: body, headers: headers_(), muteHttpExceptions: true });
  var code = r.getResponseCode();
  if (code === 412) throw new Error('같은 요청 번호가 이미 있습니다 — 다시 눌러 주세요');
  if (code !== 200) throw new Error('요청을 버킷에 쓰지 못했습니다(' + code + ') — ' + bucketHint_(code));
}

function account_() {
  try { return String(Session.getEffectiveUser().getEmail() || ''); } catch (e) { return ''; }
}

/* ── 화면이 부르는 함수(google.script.run) ───────────────────────────── */
/**
 * CRM 상태 — 화면이 30초마다 부름. 바뀐 파일만 보냄
 * @param {Object=} have  화면이 가진 파일의 버킷 세대 { summary: '…', messages: '…', approvals: '…', inquiries: '…', customers: '…', buyers: '…',
 *                        templates: '…', web_pages: '…', photo_info: '…', photo_picks: '…', marks: '…' }
 * @return {{summary:Object, messages:Object, approvals:Object, inquiries:Object, customers:Object, buyers:Object, templates:Object, web_pages:Object,
 *           photo_info:Object, photo_picks:Object, marks:Object, account:string, gs_version:string, bucket:string, files:Object, unchanged:string[], errors:Object, now:string}}
 *   summary·messages·approvals·inquiries·customers·buyers·templates·web_pages·photo_info·photo_picks·marks: 파일 내용(없으면 null — templates ·
 *   web_pages 는 VM 키트 0.12.0 부터, photo_info 는 0.12.3 부터, photo_picks 는 0.12.4 부터, marks 는 0.12.5 부터)
 *   · unchanged 에 든 이름은 null 로 보냄 — 화면은 가진 것을 그대로 둠
 *   (화면이 가진 것과 같은 세대이거나, 이번에 내용을 읽지 못함: 읽는 사이에 VM 이 새로 올렸거나 일시 오류 → 다음 갱신 때 다시)
 */
function getState(have) {
  bucketCheck_();
  have = have || {};
  var keys = Object.keys(STATE_FILES);
  var out = { summary: null, messages: null, approvals: null, inquiries: null, customers: null, buyers: null, templates: null, web_pages: null,
    photo_info: null, photo_picks: null, marks: null, account: account_(), gs_version: GS_VERSION, bucket: BUCKET, files: {}, unchanged: [], errors: {}, now: new Date().toISOString() };
  var metas = UrlFetchApp.fetchAll(keys.map(function (k) { return { url: metaUrl_(STATE_FILES[k]), headers: headers_(), muteHttpExceptions: true }; }));
  var need = [];
  keys.forEach(function (k, i) {
    var r = metas[i], code = r.getResponseCode();
    if (code === 404) { out.files[k] = null; return; }
    if (code !== 200) throw new Error('버킷 읽기 오류 ' + code + ' — ' + r.getContentText().slice(0, 180) + ' (BUCKET 이름 · 권한 확인: ?diag)');
    var m = JSON.parse(r.getContentText());
    out.files[k] = { generation: String(m.generation || ''), updated: String(m.updated || ''), size: Number(m.size || 0) };
    if (have[k] && String(have[k]) === out.files[k].generation) out.unchanged.push(k);
    else need.push(k);
  });
  if (keys.every(function (k) { return out.files[k] === null; })) {
    // GCS answers 404 for a missing bucket too: tell "no state files yet" apart from a wrong BUCKET
    try { gcsList_('state/', 1); } catch (e) { throw new Error(String(e && e.message || e) + ' (BUCKET 이름 · 권한 확인: ?diag)'); }
  }
  if (need.length) {
    var got = UrlFetchApp.fetchAll(need.map(function (k) {
      return { url: objUrl_(STATE_FILES[k]) + '&generation=' + encodeURIComponent(out.files[k].generation), headers: headers_(), muteHttpExceptions: true };
    }));
    need.forEach(function (k, i) {
      var code = got[i].getResponseCode();
      // not read this time: the screen keeps what it shows (404 = the VM wrote a new generation in between → next refresh)
      if (code !== 200) { out.unchanged.push(k); if (code !== 404) out.errors[k] = '읽기 오류 ' + code; return; }
      try { out[k] = JSON.parse(got[i].getContentText('UTF-8')); }
      catch (e) { out.unchanged.push(k); out.errors[k] = '파일 형식 오류'; }
    });
  }
  return out;
}

/**
 * 요청 올리기 — VM 이 처리(30초 안팎)
 * @param {{kind:string, dispatch_id?:string, message_id?:string, labels?:string[], state?:string, note?:string, text?:string, date?:string,
 *          customer_id?:string, deal_id?:string, title?:string, stage?:number, stages?:number, currency?:string, offer_amount?:number, amount?:number,
 *          paid_on?:string, proposal?:string, doc?:{kind:string, state:string}, fields?:Object, buyer_code?:string, tg_user_id?:string,
 *          contract_no?:string, confirm_account?:boolean, type_id?:string, version?:number, lang?:string, erp_vids?:string[],
 *          web_draft_id?:string, manual?:{bl_no?:string, vessel?:string, eta?:string}, body?:string, vis?:string[],
 *          picks?:Array<{vis:string, job:string, idx?:number[], all?:boolean}>, picks_request?:string, inquiry_id?:string}} req
 *   DISPATCH_APPROVE: dispatch_id · confirm_account(true — 입금 계좌가 든 글을 '입금 계좌 = G9 계좌'로 확인함; 없으면 VM 이 그 글의 승인을 거절)
 *   DISPATCH_CANCEL(키트 0.12.11): dispatch_id — 승인한 Telegram 발송을 취소 창 안(보낼 차례)에서 취소. 이 화면은 단추를 두지 않지만(전용 주소 ·
 *     VM 관리 화면에서 — 그쪽은 바로 처리) 요청은 받습니다. 창이 지났거나 · 발송기가 이미 시도했거나 · 보내는 중 · 보낸 것은 VM 이 거절
 *   send_now(키트 0.12.11 — 전용 주소의 [보내기])는 이 화면에서 받지 않음(SEND_NOW_WEB_ONLY)
 *   MESSAGE_STAGE(키트 0.12.6): message_id · stage(0 해당 없음 ~ 13) — 담당자가 고친 메시지 단계(분류 학습 자료 — 거래는 움직이지 않음)
 *   INQUIRY_TEST: text(문의, 2,000자까지) · date(AAA 날짜 YYYY-MM-DD — 고르면 그날 그대로, 비우면 경매 예정 · 진행 중 전체 + 회차 마감 전 유찰,
 *     날짜 제한 없음 — 키트 0.12.9) — 검색만, 발송 없음
 *   DEAL_CREATE: customer_id · title(차량, 120자) · stage(1~13, 기본 1) · currency · offer_amount · message_id(근거 메시지 — 처리 완료로)
 *     · inquiry_id(키트 0.12.8 — 거래가 시작된 문의: 그 고객의 문의만, VM 이 탐색번호 · 탐색 대상을 거래에 남김. 키트 0.12.9 부터 필수 —
 *       새 거래는 문의에서만, 없으면 DEAL_NEEDS_INQUIRY 로 거절)
 *   DEAL_STAGE: deal_id · stage · amount · paid_on(7 입금 확인 · 9 대금 완납) · proposal(3: stock|price) · doc(13: {kind, state}) · message_id
 *     — 되돌리기는 note(이유) 필수(VM 이 확인)
 *   DEAL_CREATE · DEAL_STAGE 는 stages(화면의 단계 표 — 13)가 있어야 함(키트 0.12.6): 없으면 옛 화면(14단계)의 번호 — STAGE_TABLE_OLD 로 거절
 *   DEAL_EDIT: deal_id · fields{title, status(open|hold|done|cancelled), currency, offer_amount, terms, next_action}
 *     — 키트 0.12.9: pi_no · pi_amount 는 ERP 에서 옴(PI_FROM_ERP 로 거절)
 *   CUSTOMER_NOTE: customer_id · note(200자) — 고객 메모
 *   MESSAGE_DRAFT: customer_id · text(1,000자) — 발송 승인 대기로(바로 보내지 않음)
 *   BUYER_LINK: customer_id · buyer_code — 고객을 ERP 바이어에 직접 연결(자동 연결보다 우선) · BUYER_UNLINK: customer_id
 *   TG_CONTACT_LINK: tg_user_id · buyer_code — 회사 Telegram 계정의 연락처를 바이어에 연결 · TG_CONTACT_DISMISS: tg_user_id — 후보에서 뺌
 *   BUYER_TG_DRAFT: buyer_code · text(1,000자) — 그 바이어의 Telegram 으로 보낼 메시지를 발송 승인 대기로
 *   ERP_SYNC: (값 없음) — 다음 동기화 때 ERP 원장을 바로 불러옴 · DEAL_ERP_LINK: deal_id · contract_no — 거래에 ERP 계약을 연결
 *     (키트 0.12.9: contract_no 에 계약번호 G9_… 또는 P/I 문서의 견적번호 PI_… — 어느 쪽인지는 VM 이 원장에서 확인)
 *   바이어 코드는 1 ~ 80자(제어 문자 없음), Telegram 사용자 ID 는 숫자만 — VM 이 다시 확인(없는 바이어 · 계약은 VM 이 거절)
 *   TEMPLATE_DRAFT(키트 0.12.0): customer_id 또는 buyer_code(하나만) · type_id(T01 …) · version · lang(ko|en) · erp_vids(ERP 줄 10개까지)
 *     · web_draft_id(사진 페이지 — STUDIO 요청 번호) · manual{bl_no, vessel, eta} · body(고친 글, 1,000자 — 안 고쳤으면 없음)
 *     — VM 이 유형(사용 중 · 최신 판)과 값을 다시 읽어 글을 만들고 관문을 지난 것만 발송 승인 대기로
 *   STUDIO_REQUEST(키트 0.12.0): customer_id · dispatch_id(차량 제시) · vis(VIS 1 ~ 50) — STUDIO 사진 페이지 요청(Telegram 고객만 ·
 *     고객 사진 페이지가 켜진 VM 만 — VM 이 확인). 키트 0.12.3 부터 KOLON 출품도 됨(KOLON 은 STUDIO 0.3.1 부터 — 그 전 STUDIO 는 KOLON 폴더
 *     요청을 거절하고 VIS 요청의 KOLON 차량은 빠짐)
 *   STUDIO_PHOTOS(키트 0.12.3): STUDIO_REQUEST 와 같은 값 — 사진 정보 확인: VM 이 수집기에 photos.info 로 묻고 답을 state/photo_info.json 에
 *     올림(고객에게 가지 않음 · 채널 무관 · 고객 사진 페이지가 꺼져 있어도 됨)
 *   STUDIO_THUMBS(키트 0.12.4): customer_id · dispatch_id · vis(1 ~ 10) — 썸네일 작업: VM 이 수집기(X5)에서 썸네일을 받아 묶음으로 올림.
 *     결과(result)는 'state/thumbs/<job>.json' → getThumbs(job) · getThumbPack(job, vis, k)
 *   STUDIO_PICKS(키트 0.12.4): customer_id · dispatch_id · picks[{vis, job, idx[1 ~ 24]}](50대 · 300장까지) — 고른 사진 저장: VM 이 수집기에
 *     photos.extract 로 그 사진만 추출을 맡김(출품 키 · 사진 번호는 VM 이 자기 DB 에서 찾음 — 화면은 썸네일 작업 번호와 순서만 보냄).
 *     차량 하나는 idx 대신 all: true([원본 받기] — 썸네일 보관 기간이 지난 차: 수집기가 그 차의 최근 출품 사진을 모두 추출)
 *     키트 0.12.5: 차마다 썸네일 작업의 한 출품(최근 출품 또는 이전 회차)의 사진 — 두 출품을 섞으면 VM 이 거절(all 은 최근 출품)
 *   STUDIO_REQUEST 의 picks_request(키트 0.12.4): 저장이 끝난 STUDIO_PICKS 의 요청 번호 — 그 사진으로 페이지를 만듦(VM 이 확인)
 *   MARK_SET(키트 0.12.5): customer_id · inquiry_id(CRM 문의 번호) · vis(VIS 1 ~ 200, 같은 VIS 없이) — 그 문의의 검색 결과에서 고른 차를
 *     수집기(AAA)에 마킹해 고객(문의)별로 추적: VM 이 검색 결과에서 VIS 로 출품을 찾아 MQ /studio mark.set 으로 보냄(출품 키는 VM 만 앎)
 *   MARK_CLEAR · MARK_LIST(키트 0.12.5): customer_id · inquiry_id — 그 문의의 추적을 모두 끝냄(mark.clear) · 수집기에 지금 상태를 물음(mark.list).
 *     세 요청은 이 값만 받습니다(그 밖의 값은 거절) — 결과는 state/marks.json
 *   INQUIRY_SEARCH(키트 0.12.6): customer_id · inquiry_id — 대화의 [탐색]: VM 이 AAA 검색(MQ)을 하고 결과를 저장(인쿼리 → 탐색; 시험 대역은 저장 안 함)
 *   PROPOSAL_DRAFT(키트 0.12.6): customer_id · inquiry_id · vis(1 ~ 20) · note — 대화의 [차량 제시]: 저장한 검색의 추천 차로 제시 메시지를
 *     만들어 발송 승인 대기로(offer-<요청 번호> — 승인 전에는 보내지 않음)
 *   SEARCH_THUMBS(키트 0.12.6): inquiry_id 또는 search_id(임의 검색 요청 번호) · vis(1 ~ 10) — 검색 결과의 [사진 보기]: 고객 없는 썸네일 작업.
 *     결과(result)는 STUDIO_THUMBS 처럼 'state/thumbs/<job>.json' → getThumbs(job) · getThumbPack(job, vis, k)
 *   STUDIO_APPROVE(키트 0.12.11 — [사진 페이지 승인]): 이 화면은 받지 않음(STUDIO_APPROVE_WEB_ONLY) — 전용 주소에서만, 여기서는 VM 관리 화면 [웹 시안]
 *   고객에게 갈 글(MESSAGE_DRAFT · BUYER_TG_DRAFT · TEMPLATE_DRAFT)은 보이지 않는 글자를 거절하고, attachments(첨부)는 키트 0.12.0 까지 거절(파일은 0.13.0 부터)
 * @return {string} 요청 번호(requestResult 로 결과 확인)
 */
function submitRequest(req) {
  bucketCheck_();
  req = req || {};
  var kind = String(req.kind || '');
  if (REQUEST_KINDS.indexOf(kind) < 0) throw new Error('알 수 없는 요청: ' + kind.slice(0, 30));
  if (kind === 'STUDIO_APPROVE') throw new Error(STUDIO_APPROVE_WEB_ONLY);
  var actor = account_();
  if (!/^[^@\s]+@[^@\s]+$/.test(actor)) throw new Error('계정 이메일을 읽지 못했습니다 — appsscript.json 의 userinfo.email 권한을 승인하세요');
  // [보내기](send_now)는 전용 주소에서만 — 토큰으로 증명된 승인자의 요청이어야 함(키트 0.12.11)
  if (req.send_now != null && req.send_now !== false) throw new Error(SEND_NOW_WEB_ONLY);
  var o = { schema_version: 1, id: Utilities.getUuid().replace(/-/g, ''), kind: kind };
  if (kind === 'INQUIRY_TEST') {
    var text = String(req.text == null ? '' : req.text).trim();
    if (!text) throw new Error('문의 내용을 입력하세요');
    if (Array.from(text).length > MAX_INQUIRY_CHARS) throw new Error('문의는 ' + MAX_INQUIRY_CHARS + '자까지입니다');
    o.text = text;
    var date = String(req.date == null ? '' : req.date).trim();
    if (date) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(Date.parse(date + 'T00:00:00Z')) || new Date(date + 'T00:00:00Z').toISOString().slice(0, 10) !== date) throw new Error('날짜는 YYYY-MM-DD 로 적으세요');
      o.date = date;
    }
    o.actor = actor;
    o.at = new Date().toISOString();
    o.gs_version = GS_VERSION;
    if (Utilities.newBlob(JSON.stringify(o)).getBytes().length > MAX_REQUEST_BYTES) throw new Error('요청이 너무 큽니다');
    gcsCreateJson_('requests/' + o.id + '.json', o);
    return o.id;
  }
  if (kind === 'MESSAGE_DRAFT' || kind === 'BUYER_TG_DRAFT' || kind === 'TEMPLATE_DRAFT') noAttachments_(req);
  if (kind === 'DEAL_CREATE' || kind === 'DEAL_STAGE' || kind === 'DEAL_EDIT' || kind === 'CUSTOMER_NOTE' || kind === 'MESSAGE_DRAFT') {
    dealRequest_(kind, req, o);
  } else if (BUYER_KINDS.indexOf(kind) >= 0) {
    buyerRequest_(kind, req, o);
  } else if (kind === 'TEMPLATE_DRAFT') {
    templateRequest_(req, o);
  } else if (kind === 'STUDIO_REQUEST' || kind === 'STUDIO_PHOTOS') {
    studioRequest_(req, o, MAX_STUDIO_VIS);
    if (kind === 'STUDIO_REQUEST' && req.picks_request != null && req.picks_request !== '') {
      if (typeof req.picks_request !== 'string' || !REQUEST_ID_RE.test(req.picks_request)) throw new Error('저장한 사진 묶음 번호가 올바르지 않습니다');
      o.picks_request = req.picks_request;
    }
  } else if (kind === 'STUDIO_THUMBS') {
    studioRequest_(req, o, MAX_THUMB_VIS);
  } else if (kind === 'STUDIO_PICKS') {
    picksRequest_(req, o);
  } else if (MARK_KINDS.indexOf(kind) >= 0) {
    markRequest_(kind, req, o);
  } else if (FLOW_KINDS.indexOf(kind) >= 0) {
    flowRequest_(kind, req, o);
  } else if (kind === 'DISPATCH_APPROVE' || kind === 'DISPATCH_REJECT' || kind === 'DISPATCH_CANCEL') {
    o.dispatch_id = refId_(req.dispatch_id, '발송');
    if (kind === 'DISPATCH_APPROVE' && req.confirm_account != null) {
      // a draft with the G9 bank account in it (approvals.json account_included): the screen's '입금 계좌 = G9 계좌 확인' tick
      if (typeof req.confirm_account !== 'boolean') throw new Error('계좌 확인 값이 올바르지 않습니다');
      if (req.confirm_account) o.confirm_account = true;
    }
  } else {
    o.message_id = refId_(req.message_id, '메시지');
    if (kind === 'MESSAGE_RELABEL') {
      if (!Array.isArray(req.labels) || !req.labels.length) throw new Error('분류를 하나 이상 고르세요');
      var labels = [];
      req.labels.forEach(function (l) {
        l = String(l);
        if (MESSAGE_LABELS.indexOf(l) < 0) throw new Error('알 수 없는 분류: ' + l.slice(0, 40));
        if (labels.indexOf(l) < 0) labels.push(l);
      });
      o.labels = labels;
    } else if (kind === 'MESSAGE_STAGE') {
      var ms = req.stage;
      if (typeof ms !== 'number' || Math.floor(ms) !== ms || ms < 0 || ms > DEAL_STAGE_COUNT) throw new Error(MESSAGE_STAGE_RANGE_ERROR);
      o.stage = ms;
    } else {
      var st = String(req.state || '');
      if (MESSAGE_STATES.indexOf(st) < 0) throw new Error('처리 상태를 고르세요');
      o.state = st;
    }
  }
  var note = String(req.note == null ? '' : req.note).trim();
  if (note.length > MAX_NOTE_CHARS) throw new Error('메모는 ' + MAX_NOTE_CHARS + '자까지입니다');
  if (kind === 'CUSTOMER_NOTE' && !note) throw new Error('메모를 입력하세요');
  if (note) o.note = note;
  o.actor = actor;
  o.at = new Date().toISOString();
  o.gs_version = GS_VERSION;
  if (Utilities.newBlob(JSON.stringify(o)).getBytes().length > MAX_REQUEST_BYTES) throw new Error('요청이 너무 큽니다');
  gcsCreateJson_('requests/' + o.id + '.json', o);
  return o.id;
}

/** 거래 · 메모 · [승인 요청] — VM(cloud/bridge.ts checkRequest)과 같은 검사 */
function dealRequest_(kind, req, o) {
  var len = function (s) { return Array.from(s).length; };
  var amount = function (v) { return typeof v === 'number' && isFinite(v) && v >= 0 && v <= MAX_AMOUNT; };
  var stage = function (v) { return typeof v === 'number' && Math.floor(v) === v && v >= 1 && v <= DEAL_STAGE_COUNT; };
  var message = function () {
    if (req.message_id == null || req.message_id === '') return;
    o.message_id = refId_(req.message_id, '메시지');
  };
  // kit 0.12.6: a stage number counts only in the 13-stage table - a 0.12.5 screen (14 stages, no marker) is refused
  // before anything else is read, the same as the VM (bridge.ts checkDealRequest)
  if (kind === 'DEAL_CREATE' || kind === 'DEAL_STAGE') {
    if (req.stages !== DEAL_STAGE_COUNT) throw new Error(STAGE_TABLE_OLD);
    o.stages = DEAL_STAGE_COUNT;
  }
  if (kind === 'CUSTOMER_NOTE' || kind === 'MESSAGE_DRAFT' || kind === 'DEAL_CREATE') o.customer_id = refId_(req.customer_id, '고객');
  if (kind === 'CUSTOMER_NOTE') return;
  if (kind === 'MESSAGE_DRAFT') {
    var text = String(req.text == null ? '' : req.text).trim();
    if (!text) throw new Error('보낼 메시지를 입력하세요');
    if (len(text) > MAX_DRAFT_CHARS) throw new Error('메시지는 ' + MAX_DRAFT_CHARS + '자까지입니다');
    o.text = draftText_(text);
    return;
  }
  if (kind === 'DEAL_CREATE') {
    var title = String(req.title == null ? '' : req.title).trim();
    if (!title) throw new Error('차량(거래 이름)을 입력하세요');
    if (len(title) > 120) throw new Error('차량(거래 이름)은 120자까지입니다');
    o.title = title;
    if (req.stage != null && req.stage !== '') { if (!stage(req.stage)) throw new Error(STAGE_RANGE_ERROR); o.stage = req.stage; }
    if (req.currency != null && req.currency !== '') { if (!/^[A-Z]{3}$/.test(String(req.currency))) throw new Error('통화는 USD 처럼 세 글자입니다'); o.currency = String(req.currency); }
    if (req.offer_amount != null && req.offer_amount !== '') { if (!amount(req.offer_amount)) throw new Error('제시가가 올바르지 않습니다'); o.offer_amount = req.offer_amount; }
    // the inquiry the deal starts from - MARK_REF_RE as is, the VM checks it is the customer's; kit 0.12.9: required
    if (req.inquiry_id == null || req.inquiry_id === '') throw new Error(DEAL_NEEDS_INQUIRY);
    if (typeof req.inquiry_id !== 'string' || !MARK_REF_RE.test(req.inquiry_id)) throw new Error('문의 번호가 올바르지 않습니다');
    o.inquiry_id = req.inquiry_id;
    message();
    return;
  }
  var id = String(req.deal_id == null ? '' : req.deal_id);
  if (!DEAL_ID_RE.test(id) || id.length > 40) throw new Error('거래 번호가 없습니다');
  o.deal_id = id;
  if (kind === 'DEAL_STAGE') {
    if (!stage(req.stage)) throw new Error(STAGE_RANGE_ERROR);
    o.stage = req.stage;
    if (req.amount != null && req.amount !== '') { if (!amount(req.amount) || req.amount <= 0) throw new Error('입금액이 올바르지 않습니다'); o.amount = req.amount; }
    if (req.paid_on != null && req.paid_on !== '') {
      var d = String(req.paid_on);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || isNaN(Date.parse(d + 'T00:00:00Z')) || new Date(d + 'T00:00:00Z').toISOString().slice(0, 10) !== d) throw new Error('입금일은 YYYY-MM-DD 로 적으세요');
      o.paid_on = d;
    }
    if (req.proposal != null && req.proposal !== '') { if (PROPOSAL_KINDS.indexOf(req.proposal) < 0) throw new Error('제시 종류는 재고 · 가격입니다'); o.proposal = req.proposal; }
    if (req.doc != null) {
      var doc = req.doc;
      if (typeof doc !== 'object' || DEAL_DOCS.indexOf(doc.kind) < 0 || DOC_STATES.indexOf(doc.state) < 0) throw new Error('서류는 수출신고필증 · 말소증, 요청 · 전송입니다');
      o.doc = { kind: doc.kind, state: doc.state };
    }
    message();
    return;
  }
  // DEAL_EDIT
  var f = req.fields && typeof req.fields === 'object' && !Array.isArray(req.fields) ? req.fields : null;
  if (!f) throw new Error('바꿀 항목이 없습니다');
  var fields = {}, n = 0;
  Object.keys(f).forEach(function (k) {
    var v = f[k];
    if (PI_FIELDS.indexOf(k) >= 0) throw new Error(PI_FROM_ERP);
    if (DEAL_EDIT_FIELDS.indexOf(k) < 0) throw new Error('바꿀 수 없는 항목입니다: ' + k.slice(0, 40));
    if (k === 'title') {
      v = String(v == null ? '' : v).trim();
      if (!v || len(v) > 120) throw new Error('차량(거래 이름)은 1 ~ 120자입니다');
    } else if (k === 'status') {
      if (DEAL_STATUSES.indexOf(v) < 0) throw new Error('거래 상태를 고르세요');
    } else if (k === 'currency') {
      if (v !== null && !/^[A-Z]{3}$/.test(String(v))) throw new Error('통화는 USD 처럼 세 글자입니다');
    } else if (k === 'offer_amount') {
      if (v !== null && !amount(v)) throw new Error('금액이 올바르지 않습니다');
    } else {
      var max = k === 'terms' ? 200 : 120;
      if (v !== null && (typeof v !== 'string' || len(v) > max)) throw new Error((k === 'terms' ? '거래 조건' : '다음 할 일') + '은(는) ' + max + '자까지입니다');
    }
    fields[k] = v;
    n++;
  });
  if (!n) throw new Error('바꿀 항목이 없습니다');
  o.fields = fields;
}

/** 바이어 · ERP 요청(키트 0.10.0) — VM(cloud/bridge.ts checkRequest)과 같은 검사. 바이어 · 계약이 있는지는 VM 이 봄 */
function buyerRequest_(kind, req, o) {
  if (kind === 'ERP_SYNC') return;
  if (kind === 'BUYER_LINK' || kind === 'BUYER_UNLINK') o.customer_id = refId_(req.customer_id, '고객');
  if (kind === 'TG_CONTACT_LINK' || kind === 'TG_CONTACT_DISMISS') o.tg_user_id = tgUserId_(req.tg_user_id);
  if (kind === 'BUYER_LINK' || kind === 'TG_CONTACT_LINK' || kind === 'BUYER_TG_DRAFT') o.buyer_code = buyerCode_(req.buyer_code);
  if (kind === 'BUYER_TG_DRAFT') {
    var text = String(req.text == null ? '' : req.text).trim();
    if (!text) throw new Error('보낼 메시지를 입력하세요');
    if (Array.from(text).length > MAX_DRAFT_CHARS) throw new Error('메시지는 ' + MAX_DRAFT_CHARS + '자까지입니다');
    o.text = draftText_(text);
  }
  if (kind === 'DEAL_ERP_LINK') {
    var id = String(req.deal_id == null ? '' : req.deal_id);
    if (!DEAL_ID_RE.test(id) || id.length > 40) throw new Error('거래 번호가 없습니다');
    o.deal_id = id;
    var no = String(req.contract_no == null ? '' : req.contract_no).trim();
    if (!no || Array.from(no).length > MAX_CONTRACT_NO_CHARS || /[\x00-\x1f\x7f-\x9f]/.test(no)) throw new Error('ERP 계약서 번호가 올바르지 않습니다');
    o.contract_no = no;
  }
}

/**
 * 정형 문구(키트 0.12.0) — VM(cloud/bridge.ts checkRequest)과 같은 검사. 화면은 참조 값만 보냄: 유형 · 판 · 언어 · ERP 줄 번호 ·
 * 사진 페이지 번호 · 직접 입력 값. 글은 VM 이 유형과 ERP 값을 다시 읽어 만들고(화면 값은 믿지 않음), body 는 담당자가 고친 글일 때만
 */
function templateRequest_(req, o) {
  var cid = req.customer_id == null || req.customer_id === '' ? '' : refId_(req.customer_id, '고객');
  var code = req.buyer_code == null || req.buyer_code === '' ? '' : buyerCode_(req.buyer_code);
  if (!cid === !code) throw new Error('받는 고객 또는 바이어 하나를 고르세요');
  if (cid) o.customer_id = cid; else o.buyer_code = code;
  var type = typeof req.type_id === 'string' ? req.type_id : '';
  if (!TEMPLATE_ID_RE.test(type)) throw new Error('정형 문구 유형(T01 …)을 고르세요');
  o.type_id = type;
  var v = req.version;
  if (typeof v !== 'number' || Math.floor(v) !== v || v < 1 || v > MAX_TEMPLATE_VERSION) throw new Error('정형 문구 판이 올바르지 않습니다');
  o.version = v;
  if (TEMPLATE_LANGS.indexOf(req.lang) < 0) throw new Error('언어는 ko · en 입니다');
  o.lang = req.lang;
  if (req.erp_vids != null) {
    if (!Array.isArray(req.erp_vids)) throw new Error('ERP 줄이 올바르지 않습니다');
    var vids = [];
    req.erp_vids.forEach(function (x) {
      if (typeof x !== 'string' || !x.trim() || Array.from(x).length > MAX_ERP_VID_CHARS || CONTROL_RE.test(x) || INVISIBLE_RE.test(x)) throw new Error('ERP 줄 번호가 올바르지 않습니다');
      if (vids.indexOf(x) < 0) vids.push(x);
    });
    if (vids.length > MAX_ERP_VIDS) throw new Error('ERP 줄은 ' + MAX_ERP_VIDS + '개까지 고릅니다');
    if (vids.length) o.erp_vids = vids;
  }
  if (req.web_draft_id != null && req.web_draft_id !== '') {
    if (typeof req.web_draft_id !== 'string' || !WEB_DRAFT_ID_RE.test(req.web_draft_id)) throw new Error('사진 페이지 번호가 올바르지 않습니다');
    o.web_draft_id = req.web_draft_id;
  }
  if (req.manual != null) {
    var m = req.manual, manual = {}, n = 0;
    if (typeof m !== 'object' || Array.isArray(m)) throw new Error('직접 입력 값이 올바르지 않습니다');
    Object.keys(m).forEach(function (k) {
      if (MANUAL_FIELDS.indexOf(k) < 0) throw new Error('직접 입력할 수 없는 값입니다: ' + k.slice(0, 40));
      if (m[k] == null || m[k] === '') return;
      var s = typeof m[k] === 'string' ? m[k].trim() : '';
      if (k === 'bl_no' && !BL_NO_RE.test(s)) throw new Error('B/L 번호는 영문 대문자 4자 + 숫자 6 ~ 12자입니다 (예: ABCD123456)');
      if (k === 'vessel') vessel_(s);
      if (k === 'eta' && !isDay_(s)) throw new Error('ETA 는 YYYY-MM-DD 로 적으세요');
      manual[k] = s;
      n++;
    });
    if (n) o.manual = manual;
  }
  if (req.body != null && req.body !== '') {
    var body = typeof req.body === 'string' ? req.body.trim() : '';
    if (!body) throw new Error('고친 글이 비어 있습니다');
    if (Array.from(body).length > MAX_DRAFT_CHARS) throw new Error('메시지는 ' + MAX_DRAFT_CHARS + '자까지입니다');
    // {{buyer_name}} may stay: the screen leaves it to the VM without an ERP buyer name, and the VM puts the name in (TEMPLATES-8)
    if (body.split('{{buyer_name}}').join('').indexOf('{{') >= 0) throw new Error('채우지 않은 칸({{ … }})이 남아 있습니다');
    o.body = draftText_(body);
  }
}

/**
 * STUDIO 사진 페이지 요청(키트 0.12.0) · 사진 정보 확인(STUDIO_PHOTOS, 키트 0.12.3) · 썸네일(STUDIO_THUMBS, 키트 0.12.4 — 10대까지): 고객 ·
 * 차량 제시 · VIS 만(사진 · 출품 정보는 수집기 → STUDIO). 고객 · 차량 제시 · VIS 가 CRM 에 있는지는 VM 이 봄
 */
function studioRequest_(req, o, max) {
  o.customer_id = refId_(req.customer_id, '고객');
  if (req.dispatch_id != null && req.dispatch_id !== '') o.dispatch_id = refId_(req.dispatch_id, '발송');
  if (!Array.isArray(req.vis) || !req.vis.length) throw new Error('사진 페이지에 넣을 차량(VIS)을 하나 이상 고르세요');
  if (req.vis.length > max) throw new Error(max === MAX_THUMB_VIS ? '썸네일은 한 번에 ' + MAX_THUMB_VIS + '대까지입니다' : 'VIS 는 한 번에 ' + max + '개까지입니다');
  o.vis = visList_(req.vis);
}

/** VIS 목록: 앞뒤 빈칸을 지우고 대문자로, 같은 VIS 는 한 번 */
function visList_(list) {
  var vis = [];
  list.forEach(function (x) {
    var s = typeof x === 'string' ? x.trim().toUpperCase() : '';
    if (!VIS_RE.test(s)) throw new Error('VIS 는 8자리입니다 (VIN 10~17번째 — 영문 대문자 · 숫자, I · O · Q 없음)');
    if (vis.indexOf(s) < 0) vis.push(s);
  });
  return vis;
}

/**
 * 고른 사진 저장(STUDIO_PICKS, 키트 0.12.4) — VM(cloud/bridge.ts)과 같은 검사: 차량(VIS)마다 썸네일 작업 번호(32자리 16진수)와 고른
 * 사진 번호(idx 1 ~ 48, 차마다 1 ~ 24장, 같은 번호 없이, 고른 순서 그대로 — 첫 장이 대표), 50대 · 모두 300장까지. 그 작업이 이 고객 ·
 * 차량 제시의 것인지 · 화면에서 본 사진인지 · 한 출품(키트 0.12.5 부터 이전 회차도)의 사진인지는 VM 이 봄.
 * [원본 받기](검토 D3): idx 대신 all: true — {vis, job, all: true} 만 보냄(수집기가 그 차의 최근 출품 사진을 모두 추출, 300장에 안 셈)
 */
function picksRequest_(req, o) {
  o.customer_id = refId_(req.customer_id, '고객');
  if (req.dispatch_id != null && req.dispatch_id !== '') o.dispatch_id = refId_(req.dispatch_id, '발송');
  if (!Array.isArray(req.picks) || !req.picks.length) throw new Error('썸네일에서 사진을 하나 이상 고르세요');
  if (req.picks.length > MAX_PICK_VIS) throw new Error('고른 사진은 한 번에 ' + MAX_PICK_VIS + '대까지 저장합니다');
  var seen = [], total = 0;
  o.picks = req.picks.map(function (p) {
    if (!p || typeof p !== 'object' || Array.isArray(p)) throw new Error('고른 사진 값이 올바르지 않습니다');
    var vis = typeof p.vis === 'string' ? p.vis.trim().toUpperCase() : '';
    if (!VIS_RE.test(vis)) throw new Error('VIS 는 8자리입니다 (VIN 10~17번째 — 영문 대문자 · 숫자, I · O · Q 없음)');
    if (seen.indexOf(vis) >= 0) throw new Error('같은 차량(VIS)이 두 번 있습니다: ' + vis);
    seen.push(vis);
    if (typeof p.job !== 'string' || !THUMB_JOB_RE.test(p.job)) throw new Error('썸네일 작업 번호가 올바르지 않습니다 — 대화 상자를 다시 열어 주세요');
    if (p.all != null && p.all !== true) throw new Error('원본 받기 값이 올바르지 않습니다 — ' + vis);
    if (p.all === true) {
      // the whole newest lot: no photo numbers with it (an empty idx is the same)
      if (p.idx != null && !(Array.isArray(p.idx) && !p.idx.length)) throw new Error('원본 받기는 사진 번호 없이 보냅니다 — ' + vis);
      return { vis: vis, job: p.job, all: true };
    }
    if (!Array.isArray(p.idx) || !p.idx.length) throw new Error('차량마다 사진을 하나 이상 고르세요 — ' + vis);
    if (p.idx.length > MAX_PICKS_PER_CAR) throw new Error('한 차량은 ' + MAX_PICKS_PER_CAR + '장까지 고릅니다 — ' + vis);
    var idx = [];
    p.idx.forEach(function (n) {
      if (typeof n !== 'number' || Math.floor(n) !== n || n < 1 || n > MAX_THUMB_IDX) throw new Error('사진 번호가 올바르지 않습니다 — ' + vis);
      if (idx.indexOf(n) >= 0) throw new Error('같은 사진을 두 번 골랐습니다 — ' + vis);
      idx.push(n);
    });
    total += idx.length;
    return { vis: vis, job: p.job, idx: idx };
  });
  if (total > MAX_PICK_PHOTOS) throw new Error('고른 사진은 모두 ' + MAX_PICK_PHOTOS + '장까지입니다');
}

/**
 * AAA 추적(MARK_SET · MARK_CLEAR · MARK_LIST, 키트 0.12.5) — VM(cloud/bridge.ts)과 같은 검사: 정한 값만(MARK_FIELDS — 그 밖의 값은 거절),
 * 고객 번호는 다른 요청처럼, 문의 번호는 MARK_REF_RE 그대로(앞뒤 빈칸 · 대소문자 바꾸지 않음), MARK_SET 의 VIS 는 1 ~ 200대 —
 * 앞뒤 빈칸을 지우고 대문자로, 같은 VIS 가 두 번이면 거절. 문의가 그 고객의 것인지 · VIS 가 그 문의의 검색 결과에 있는지는 VM 이 봄
 */
function markRequest_(kind, req, o) {
  var allowed = ['kind'].concat(MARK_FIELDS[kind]);
  Object.keys(req).forEach(function (k) {
    if (allowed.indexOf(k) < 0) throw new Error('AAA 추적 요청에 넣을 수 없는 값입니다: ' + k.slice(0, 40));
  });
  o.customer_id = refId_(req.customer_id, '고객');
  if (typeof req.inquiry_id !== 'string' || !MARK_REF_RE.test(req.inquiry_id)) throw new Error('문의 번호가 올바르지 않습니다');
  o.inquiry_id = req.inquiry_id;
  if (kind !== 'MARK_SET') return;
  if (!Array.isArray(req.vis) || !req.vis.length) throw new Error('추적할 차량(VIS)을 하나 이상 고르세요');
  if (req.vis.length > MAX_MARK_VIS) throw new Error('추적은 한 번에 ' + MAX_MARK_VIS + '대까지입니다');
  var vis = [];
  req.vis.forEach(function (x) {
    var s = typeof x === 'string' ? x.trim().toUpperCase() : '';
    if (!VIS_RE.test(s)) throw new Error('VIS 는 8자리입니다 (VIN 10~17번째 — 영문 대문자 · 숫자, I · O · Q 없음)');
    if (vis.indexOf(s) >= 0) throw new Error('같은 차량(VIS)이 두 번 있습니다: ' + s);
    vis.push(s);
  });
  o.vis = vis;
}

/**
 * 인쿼리 흐름 · 검색 사진(INQUIRY_SEARCH · PROPOSAL_DRAFT · SEARCH_THUMBS, 키트 0.12.6) — VM 과 같은 검사, 정한 값만(FLOW_FIELDS).
 * 문의가 그 고객의 것인지 · VIS 가 저장한 검색의 추천 차인지 · 보낼 수 있는 채널인지는 VM 이 봄
 */
function flowRequest_(kind, req, o) {
  var allowed = ['kind'].concat(FLOW_FIELDS[kind]);
  Object.keys(req).forEach(function (k) {
    if (allowed.indexOf(k) < 0) throw new Error('이 요청에 넣을 수 없는 값입니다: ' + k.slice(0, 40));
  });
  var vis = function (max, none, many) {
    if (!Array.isArray(req.vis) || !req.vis.length) throw new Error(none);
    if (req.vis.length > max) throw new Error(many);
    var out = [];
    req.vis.forEach(function (x) {
      var s = typeof x === 'string' ? x.trim().toUpperCase() : '';
      if (!VIS_RE.test(s)) throw new Error('VIS 는 8자리입니다 (VIN 10~17번째 — 영문 대문자 · 숫자, I · O · Q 없음)');
      if (out.indexOf(s) >= 0) throw new Error('같은 차량(VIS)이 두 번 있습니다: ' + s);
      out.push(s);
    });
    o.vis = out;
  };
  if (kind === 'SEARCH_THUMBS') {
    var hasInquiry = req.inquiry_id != null && req.inquiry_id !== '', hasSearch = req.search_id != null && req.search_id !== '';
    if (hasInquiry === hasSearch) throw new Error('문의 번호 또는 임의 검색 번호 중 하나가 필요합니다');
    if (hasInquiry) {
      if (typeof req.inquiry_id !== 'string' || !MARK_REF_RE.test(req.inquiry_id)) throw new Error('문의 번호가 올바르지 않습니다');
      o.inquiry_id = req.inquiry_id;
    } else {
      if (typeof req.search_id !== 'string' || !REQUEST_ID_RE.test(req.search_id)) throw new Error('임의 검색 번호가 올바르지 않습니다');
      o.search_id = req.search_id;
    }
    vis(MAX_THUMB_VIS, '사진을 볼 차량(VIS)을 하나 이상 고르세요', '썸네일은 한 번에 ' + MAX_THUMB_VIS + '대까지입니다');
    return;
  }
  o.customer_id = refId_(req.customer_id, '고객');
  if (typeof req.inquiry_id !== 'string' || !MARK_REF_RE.test(req.inquiry_id)) throw new Error('문의 번호가 올바르지 않습니다');
  o.inquiry_id = req.inquiry_id;
  if (kind === 'PROPOSAL_DRAFT') vis(MAX_PROPOSAL_VIS, '제시할 차량(VIS)을 하나 이상 고르세요', '제시는 한 번에 ' + MAX_PROPOSAL_VIS + '대까지입니다');
}

/** T08 선명(직접 입력): VM(messages/templates.ts checkManual)처럼 — 이유마다 따로 알림(붙여 넣은 소프트 하이픈은 화면에 안 보임) */
function vessel_(s) {
  if (!s) throw new Error('선명이 비어 있습니다');
  if (CONTROL_RE.test(s) || INVISIBLE_RE.test(s) || FORMAT_RE.test(s)) {
    throw new Error('선명에 보이지 않는 글자(제어 문자 · 폭 0 · 방향 제어 · 소프트 하이픈)가 있습니다 — 지우고 다시 쓰세요');
  }
  if (s.indexOf('{{') >= 0) throw new Error('선명에 {{ 를 쓸 수 없습니다');
  if (Array.from(s).length > MAX_VESSEL_CHARS || /[0-9]{3}/.test(s)) throw new Error('선명은 ' + MAX_VESSEL_CHARS + '자까지, 숫자 3자리 연속 없이 적으세요');
}

/** 고객에게 갈 글: 보이지 않는 글자(INVISIBLE_RE — 폭 0 · 방향 제어 · 소프트 하이픈 · 한글 채움 문자 등)는 거절 — 계좌번호를 숨기는 데 쓰일 수 있음(VM 도 거절) */
function draftText_(text) {
  if (INVISIBLE_RE.test(text)) throw new Error(INVISIBLE_TEXT);
  return text;
}

/** 첨부 파일(계약서 PDF · 사진)은 키트 0.13.0 부터 — 그 전에는 비어 있지 않은 attachments 를 거절 */
function noAttachments_(req) {
  var a = req.attachments;
  if (a == null || (Array.isArray(a) && !a.length)) return;
  throw new Error('첨부 파일은 아직 보낼 수 없습니다 — 계약서 · 사진 파일은 키트 0.13.0 부터');
}

/** 달력에 있는 날 YYYY-MM-DD */
function isDay_(d) {
  return /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(Date.parse(d + 'T00:00:00Z')) && new Date(d + 'T00:00:00Z').toISOString().slice(0, 10) === d;
}

/** ERP 바이어 코드: 1 ~ 80자, 제어 문자 없음(코드 그대로 — 공백 · 점이 든 코드도 있음) */
function buyerCode_(v) {
  var s = typeof v === 'string' ? v : '';
  if (!s.trim() || Array.from(s).length > MAX_BUYER_CODE_CHARS || /[\x00-\x1f\x7f-\x9f]/.test(s)) throw new Error('바이어 코드가 올바르지 않습니다');
  return s;
}

/** Telegram 사용자 ID: 숫자만(문자열로 보냄 — 자릿수가 커서) */
function tgUserId_(v) {
  var s = typeof v === 'number' && isFinite(v) && Math.floor(v) === v && v > 0 && v <= 9007199254740991 ? String(v) : typeof v === 'string' ? v.trim() : '';
  if (!TG_USER_ID_RE.test(s)) throw new Error('Telegram 사용자 ID 가 올바르지 않습니다');
  return s;
}

function refId_(v, what) {
  var s = String(v == null ? '' : v);
  if (!s || s.length > 200 || /[\x00-\x1f\x7f]/.test(s)) throw new Error(what + ' 번호가 올바르지 않습니다');
  return s;
}

/**
 * 요청 결과 — VM 이 처리했으면 {schema_version, id, ok, error?, result?, at}, 아직이면 null
 *   문의 시험(INQUIRY_TEST)이면 result = 'state/tests/<id>.json' → getTest(id) 로 읽음
 * @param {string} id  submitRequest 가 돌려준 번호
 */
function requestResult(id) {
  bucketCheck_();
  id = String(id || '');
  if (!REQUEST_ID_RE.test(id)) throw new Error('요청 번호 오류');
  var t = gcsText_('requests/' + id + '.done.json');
  return t === null ? null : JSON.parse(t);
}

/**
 * 문의 시험 결과 — state/tests/<id>.json ({schema_version, generated_at, id, inquiry}), 없으면(VM 이 20건 넘어 지웠거나 아직) null
 * @param {string} id  submitRequest 가 돌려준 번호
 */
function getTest(id) {
  bucketCheck_();
  id = String(id || '');
  if (!REQUEST_ID_RE.test(id)) throw new Error('요청 번호 오류');
  var t = gcsText_(TESTS_PREFIX + id + '.json');
  return t === null ? null : JSON.parse(t);
}

/**
 * 썸네일 작업(키트 0.12.4) — state/thumbs/<job>.json(VM 이 만든 진행 · 차량 · 사진 상태 · 묶음), 아직 없거나(VM 이 첫 묶음 전) 지웠으면 null
 * @param {string} job  STUDIO_THUMBS 결과의 작업 번호(32자리 16진수)
 */
function getThumbs(job) {
  bucketCheck_();
  job = typeof job === 'string' ? job : '';
  if (!THUMB_JOB_RE.test(job)) throw new Error('썸네일 작업 번호 오류');
  var t = gcsText_(THUMBS_STATE_PREFIX + job + '.json');
  return t === null ? null : JSON.parse(t);
}

/**
 * 썸네일 묶음 하나(키트 0.12.4) — thumbs/<job>/<VIS>/<k>.json 의 글 그대로(읽기만 — 화면이 검사해 data:image/jpeg 로만 그림), 없으면 null.
 * 이름은 검사한 값으로만 만듦(작업 번호 · VIS · 묶음 번호 1 ~ 48)
 * @param {string} job  작업 번호
 * @param {string} vis  차량 VIS
 * @param {number} k  묶음 번호
 */
function getThumbPack(job, vis, k) {
  bucketCheck_();
  job = typeof job === 'string' ? job : '';
  vis = typeof vis === 'string' ? vis : '';
  if (!THUMB_JOB_RE.test(job)) throw new Error('썸네일 작업 번호 오류');
  if (!VIS_RE.test(vis)) throw new Error('VIS 오류');
  if (typeof k !== 'number' || Math.floor(k) !== k || k < 1 || k > MAX_THUMB_PACK) throw new Error('묶음 번호 오류');
  return gcsText_(THUMBS_PREFIX + job + '/' + vis + '/' + k + '.json');
}

/**
 * 고객 사진 보기(키트 0.12.11 ② — 눌러서 보기 · 14일): previews/<메시지 id>/<첨부 번호>.json 의 글 그대로(읽기만 — 화면이 검사해
 * data: 주소로만 그림), 없으면(14일 지나 지웠거나 아직 못 만듦) null. 이름은 검사한 값으로만 만듦(M- 과 16진수 16자리 · 0 ~ 9)
 * @param {string} messageId  messages.json 의 message_id
 * @param {number} idx  그 메시지의 첨부 번호(media[].idx)
 */
function getMediaPreview(messageId, idx) {
  bucketCheck_();
  messageId = typeof messageId === 'string' ? messageId : '';
  if (!PREVIEW_MESSAGE_ID_RE.test(messageId)) throw new Error('메시지 번호 오류');
  if (typeof idx !== 'number' || Math.floor(idx) !== idx || idx < 0 || idx > MAX_PREVIEW_IDX) throw new Error('첨부 번호 오류');
  return gcsText_(PREVIEWS_PREFIX + messageId + '/' + idx + '.json');
}

/* ── ?diag — 진단 화면(읽기만) ───────────────────────────── */
function diagPage_() {
  var esc = function (x) { return String(x == null ? '' : x).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var url = '', rows = [], err = '', reach = false, waiting = 0, thumbs = '';
  try { url = ScriptApp.getService().getUrl() || ''; } catch (e) { url = ''; }
  try {
    bucketCheck_();
    gcsList_('state/', 1);
    reach = true;
    var st = getState();
    Object.keys(STATE_FILES).forEach(function (k) {
      var f = st.files[k], doc = st[k];
      rows.push([STATE_FILES[k], f ? f.updated : '없음', doc && doc.generated_at ? doc.generated_at : '', doc && doc.kit_version ? doc.kit_version : '', f ? f.size : '']);
    });
  } catch (e) { err = String(e && e.message || e); }
  if (reach) {
    try {
      var names = {}, ids = [];
      gcsList_('requests/', 2000).forEach(function (it) {
        var m = /^requests\/([A-Za-z0-9_-]+)(\.done)?\.json$/.exec(it.name);
        if (!m) return;
        if (m[2]) names[m[1]] = true; else ids.push(m[1]);
      });
      waiting = ids.filter(function (id) { return !names[id]; }).length;
    } catch (e) { err += (err ? ' / ' : '') + 'requests: ' + String(e && e.message || e); }
    // 썸네일 읽기(키트 0.12.4): VM 이 올린 썸네일 작업(state/thumbs/ — 24시간 남음) — 화면이 getThumbs 로 읽는 곳
    try {
      var jobs = gcsList_(THUMBS_STATE_PREFIX, 200).filter(function (it) { return /^state\/thumbs\/[0-9a-f]{32}\.json$/.test(it.name); });
      var newest = jobs.reduce(function (a, it) { return String(it.updated || '') > a ? String(it.updated || '') : a; }, '');
      thumbs = jobs.length ? '작업 ' + jobs.length + '건 · 최근 ' + newest : '썸네일 작업 없음 (사진 페이지 요청 창의 [썸네일 ▾] 때 VM 이 만듦)';
    } catch (e) { thumbs = '읽기 오류 — ' + String(e && e.message || e); }
  }
  var html = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>G9 CRM 진단</title>'
    + '<style>body{font:13px/1.5 system-ui,sans-serif;padding:16px;color:#222;background:#fff}table{border-collapse:collapse;margin:8px 0 16px}td,th{border:1px solid #ddd;padding:4px 9px;text-align:left;word-break:break-all}th{background:#f3f5f8}code{background:#f3f5f8;padding:1px 5px;border-radius:3px;word-break:break-all}.ok{color:#0a7d3c}.bad{color:#b3261e}'
    + '@media (prefers-color-scheme: dark){body{background:#14181c;color:#e3e7eb}th,code{background:#232a31}td,th{border-color:#3a434c}.ok{color:#5fd08e}.bad{color:#ff8a80}}</style>'
    + '<h2>G9 CRM 웹 앱 진단</h2>'
    + '<p><b>앱 스크립트(Code.gs)</b>: <code>' + esc(GS_VERSION) + '</code> · 계정: <code>' + esc(account_()) + '</code></p>'
    + '<p><b>배포 주소</b>: <code>' + esc(url) + '</code></p>'
    + '<p><b>버킷</b>: <code>' + esc(BUCKET) + '</code> — ' + (reach ? '<span class="ok">연결됨</span>' : '<span class="bad">연결 안 됨</span>') + '</p>'
    + (BUCKET.indexOf('PROJECT') >= 0 ? '<p class="bad">Code.gs 의 BUCKET 을 설치 때 안내된 버킷 이름으로 바꾸고 새 버전으로 배포하세요.</p>' : '')
    + '<h3>상태 파일(VM 이 올림)</h3><table><tr><th>파일</th><th>올린 시각</th><th>만든 시각</th><th>키트</th><th>크기</th></tr>'
    + rows.map(function (r) { return '<tr><td>' + esc(r[0]) + '</td><td>' + esc(r[1]) + '</td><td>' + esc(r[2]) + '</td><td>' + esc(r[3]) + '</td><td>' + esc(r[4]) + '</td></tr>'; }).join('') + '</table>'
    + (reach ? '<p>썸네일 읽기: ' + esc(thumbs) + '</p>' : '')
    + '<p>처리 대기 요청: <b>' + esc(waiting) + '</b>건' + (waiting ? ' — 오래 남아 있으면 VM 에서 <code>sudo g9crm status</code> · <code>sudo g9crm log sync</code> 로 확인' : '') + '</p>'
    + '<p>상태 파일이 없으면 VM 에서 <code>sudo g9crm sync</code> 로 한 번 올려 보세요. 배포는 하나만 쓰고, 갱신은 <b>배포 관리 → 연필 → 버전: 새 버전 → 배포</b>(새 배포를 만들면 주소가 바뀜).</p>'
    + (err ? '<p class="bad">오류: ' + esc(err) + '</p>' : '') + '<p style="color:#777">내부 매입 검토용 — 외부 공유 금지</p>';
  return HtmlService.createHtmlOutput(html).setTitle('G9 CRM 진단').setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}
