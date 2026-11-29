# 발송 승인 검토 — 승인 토큰 인증 · 자동 승인 발송 (별도 수동 승인 없이)

| 항목 | 내용 |
| --- | --- |
| 문서 | SEND_APPROVAL_REVIEW 1.0 (2026-10-25) — PRD §3 R18, 확인 사항 Q175~Q181 (2026-10-27: 상태 줄 · 7장에 결정 표기 — 본문은 그대로) |
| 요청(원문 그대로) | "검토: 발송승인>승인 토큰 인증>자동 승인 발송 (별도 수동 승인 방식 이용하지 않음)" |
| 기준 | CRM 키트 0.12.7(`63db9d3`) · Catalogue-STUDIO `web/functions/src/drafts.ts`(`crmApproveDraft` — 로컬 작업 사본에서 읽음) · AUTO AUCTION ANALYSIS `CLAUDE.md` §4 · `crm-agent/docs/PRD.md` S2 |
| 근거 | `packages/agent/src/v6/approvals.ts`(`DispatchApprovals`) · `cloud/bridge.ts`(`checkRequest` · `apply` · 초안 만들기) · `cloud/web-api.ts` · `cloud/web-auth.ts` · `storage/web-users.ts` · `cloud/screen-request.ts` · `cloud/apps_script/{Code.gs, Index.html}` · `admin/approvals.ts` · `admin/web-drafts.ts` · `studio/approve.ts` · `messages/gates.ts` · `telegram/user/{sender.ts, gramjs.ts}` · `web/handoff.ts` · `whatsapp/config.ts` · `cloud/g9crm` · `cloud/systemd/` |
| 등급 | 내부 매입 검토용 — 외부 공유 금지 |
| 데이터 | 실제 고객 · 메시지 · 계정 목록 · 버킷 내용은 보지 않음. 코드 · 문서만 읽음 |
| 상태 | **결정 · 구현됨 — 2026-10-26 소유자 결정, 키트 0.12.11(PRD §3 D37).** 답: 발송 "[보내기] 한 번" — Q175 나(A안 + STUDIO 승인키) · Q176 가 · Q177 가([보내기]) · Q178 가 · Q179 가 · Q180 가, 승인키 "VM 보관 + 로그인 토큰" — Q181(가 · 나 · 다 밖의 안). 이 문서와 다른 점: 취소 창 값은 `tg-send.env` 가 아니라 따로 `/etc/g9-crm/send-delay.env`(`sudo g9crm tg send delay <초>` — `tg send on/off` · `cred set/clear tg-user` 가 `tg-send.env` 를 통째로 다시 쓰므로) · `auth_time`(다시 로그인 30분)은 [보내기]가 아니라 [사진 페이지 승인]에만 · Q181 은 D-a(STUDIO 변경) 대신 VM 이 키를 보관(STUDIO 변경 없음 — 전용 주소 승인자의 Google 로그인 · 번호판 확인 뒤 `g9-crm-studio` 가 그 키로 승인, 요청한 계정 = 등록한 STUDIO 멤버). 아래 검토 본문은 그때(키트 0.12.7 기준) 그대로 |

---

## 0. 결론

**권장 — A안: 전용 주소(`g9-crm.web.app`)에서 승인자 계정이 쓴 Telegram 글은 [보내기] 한 번이 곧 승인.** 승인 토큰은 이미 모든 요청에 붙는 Firebase ID 토큰(Google 로그인)이다.

- **Telegram 은 지금도 승인 뒤 자동으로 나간다.** 빠지는 것은 발송 자체가 아니라 같은 사람이 두 번 누르는 단계다: [승인 요청] → 발송 승인 탭 → [승인].
- **사람의 승인은 남는다.** 승인자가 화면에서 글을 보고 [보내기]를 누르는 것이 그 발송의 승인이다. 관문(수신 동의 · 수신 거부 · 계좌 확인 · 바이어 연결 · ERP 값 · 페이지 링크 · Telegram 스위치)은 하나도 바뀌지 않는다(`DispatchApprovals.approve` 를 그대로 부름).
- **30초 취소 창을 권장한다.** 회사 Telegram 계정으로 나간 글은 CRM 이 지울 수 없다(호출 목록에 삭제가 없음). 승인 뒤 30초 동안 [보내기 취소].
- **사람 없는 자동 승인(C안)은 규칙을 바꾼다.** CRM D11 · FR-6.11 · D25 ⑤ 와 AAA S2(사람 승인이 기본)에 닿는 변경이라 소유자의 따로 결정이 필요하다. 지금은 권장하지 않는다.
- **STUDIO 승인키(관리 화면 '웹 시안')는 다른 저장소 일이다.** 승인키를 없애려면 Catalogue-STUDIO 의 `crmApproveDraft` 를 바꿔야 한다(D-a) — 후속으로 따로.
- 그대로 두는 것: Apps Script 화면은 두 단계(요청의 계정이 인증이 아님) · 직원(`staff`)의 초안은 승인자를 기다림 · WhatsApp 은 발송기가 없어 빠짐(Q115) · VM 관리 화면 `/approvals` 와 `sudo g9crm tg send on|off`(끄는 스위치).

| 안 | 한 줄 | 판정 |
| --- | --- | --- |
| **A. 토큰 인증 [보내기]** | 승인자 계정의 [보내기] = 초안 + 승인을 한 번에. 관문 그대로, `decided_by web:<이메일>`, 30초 취소 창 | **◎ 권장 — 다음 키트** |
| B. 발송마다 1회용 서명 링크 · 코드 | 링크를 가진 사람이 승인. 단계를 없애지 않고 옮길 뿐, 링크 미리 보기 · 전달 위험 | × 권장 안 함 |
| C. 규칙 자동 승인 | 승인자가 규칙을 한 번 승인 → 맞는 초안은 사람 없이 승인. 사람 승인 원칙을 바꿈 | △ 소유자 결정 뒤 · 자동으로 쓰는 글이 생길 때 |
| D. STUDIO 승인키 없애기 | (a) CRM 이 승인자를 증명하고 STUDIO 가 키 없이 받음 (b) 키를 전용 주소에서 넣음 (c) 토큰을 STUDIO 에 넘김 | ○ D-a 를 STUDIO 와 함께 후속 |
| E. 웹 게시 web-key | 이미 있음(`sudo g9crm web-approval web-key`). WhatsApp 발송기가 없어 outbox 에서 멈춤 | — 만들 것 없음 |

결정 전에는 만들지 않는다. 확인 사항은 Q175~Q181 이다(7장).

## 1. 요청과 읽은 뜻

요청: "검토: 발송승인>승인 토큰 인증>자동 승인 발송 (별도 수동 승인 방식 이용하지 않음)".

`>` 를 순서로 읽으면 **발송 승인 단계에서 → 승인 토큰으로 인증되면 → 승인과 발송이 자동으로 이어짐**, 그리고 지금처럼 따로 누르는 승인 단계를 쓰지 않음이다. 읽을 수 있는 뜻은 셋이다.

| 읽기 | 뜻 | 이 문서 |
| --- | --- | --- |
| 가) | 토큰으로 인증된 승인자가 보낸 글은 그 동작이 승인이다. 따로 [승인]하지 않는다 | **A안 — 주된 읽기** |
| 나) | 토큰으로 인증된 승인자가 있으면(규칙을 승인해 두면) 누구의 초안이든 사람 없이 승인된다 | C안 — 사람 승인 원칙을 바꿈 |
| 다) | 사진 페이지 배포 때 손으로 넣는 STUDIO 승인키를 쓰지 않는다 | D안 — 다른 저장소 |

가) 를 주된 읽기로 둔 까닭: CRM 화면이 전용 주소 · Google 로그인(키트 0.12.7)이 되면서 승인자의 신원은 요청마다 토큰으로 증명된다. 그런데 승인자가 자기 글을 보내려면 여전히 두 번 눌러야 한다(2-4 M1). 소유자가 "별도 수동 승인 방식"이라 부른 것이 이 두 번째 누름일 가능성이 가장 크다. 나) · 다) 도 7장 Q175 에서 함께 묻는다.

## 2. 지금 발송 승인 흐름

### 2-1. 한 관문, 네 입구

```
[대화 · 바이어 칸 · 정형 문구 · 문의 띠]  [승인 요청] · [차량 제시]
   │  MESSAGE_DRAFT · BUYER_TG_DRAFT · TEMPLATE_DRAFT · PROPOSAL_DRAFT
   ▼
Apps Script(Code.gs submitRequest — actor = 배포 계정)      전용 주소(web-api.ts — 토큰 확인 → 역할 → actor = 토큰의 이메일, via "web")
   └──────────── requests/<id>.json (버킷) ──────────────────┘   (전용 주소는 회차를 곧바로 깨움, Apps Script 는 30초 회차)
   ▼
VM g9-crm-sync  bridge.checkRequest(Apps Script = CRM_CLOUD_APPROVERS · web = 역할) → apply
   │  초안 = crm_dispatches  draft-<요청 번호> (차량 제시는 offer-<요청 번호>)  status pending_approval · drafted_by
   ▼
state/approvals.json → 화면 '발송 승인' 카드: 고객에게 갈 글 그대로 · 계좌 줄 · [승인] · [반려]
   │  DISPATCH_APPROVE {dispatch_id, note, confirm_account?}   (직원 · 보기 전용에게는 단추가 숨고, VM 이 거절)
   ▼
DispatchApprovals.approve(id, {by: "apps-script:<이메일>", note, confirmAccount})
   │  Telegram 스위치 → 수신 거부(초안 규칙 · 바이어 전체) → 차량 제안의 광고 거부 → 초안 관문(글 · ERP 값 · 페이지 링크 · 바이어 연결)
   │  → G9 계좌가 든 글은 confirmAccount 필수
   ▼
한 트랜잭션: status approved + outbox(crm.dispatch, dispatch_id 만) [+ Telegram 이면 send_state queued, next_send_at = 승인 시각]
   ▼
Telegram: g9-crm-tg-user(5초마다) → 보내기 직전에 동의 · 관문을 다시 봄 → 회사 계정(MTProto)으로 그 글 그대로 1건
WhatsApp: 발송기 없음 — outbox 에서 멈춤(Q115)
```

다른 두 입구: VM 관리 화면 `/approvals`(IAP 터널 · 승인자 이름을 손으로, 루프백 · Host 검사 · CSRF — `admin/approvals.ts`)와 웹 게시 인계의 web-key 방식(`web/handoff.ts` `decide` — `web-key:<사이트>/<릴리스>` 로 같은 `approve()` 를 부름).

| 입구 | 누가 | 신원의 증명 | `decided_by` |
| --- | --- | --- | --- |
| Apps Script 화면 | 배포 계정(실행 「나」 · 액세스 「나만」) | 버킷 쓰기 권한(접근 통제) — 요청의 `actor` 는 화면이 적는 기록, 인증 아님(`cloud/README.md` 6장) | `apps-script:<이메일>` |
| 전용 주소 | Google 로그인한 등록 계정 | Firebase ID 토큰(RS256 · iss/aud `g9auto` · exp · `email_verified` · google.com) + 계정 표의 역할, 요청마다 | `apps-script:<이메일>`(같은 접두어 — 2-5) |
| VM 관리 화면 | IAP SSH 를 할 수 있는 계정 | 없음 — 이름을 손으로 적음(Q120) | 적은 이름 |
| 웹 게시 web-key | 웹의 승인키 승인 | STUDIO 웹이 확인한 승인키 | `web-key:<사이트>/<릴리스>` |

### 2-2. 승인 뒤 — 발송은 자동인가

- **Telegram — 예.** [승인] 뒤에 사람이 할 일은 없다. `g9-crm-tg-user`(`--interval 5`)의 발송기가 `approved` · `queued` · `next_send_at ≤ 지금` · 승인 72시간 안인 것을 하나씩 보낸다(`telegram/user/sender.ts`). 보내기 직전에 수신 거부 · 바이어 전체 거부 · 초안 관문을 다시 본다. 3초 간격 · 하루 100건(KST) 상한. 단, `TG_SEND_ENABLED=true`(`sudo g9crm tg send on`)일 때만 — 꺼져 있으면 Telegram 초안과 승인을 VM 이 거절한다(`TG_SEND_REFUSED`).
- **WhatsApp — 아니오.** 승인은 `crm_outbox` 한 줄로 끝난다. 그 줄을 읽는 발송기가 없고, `WA_SEND_ENABLED=true` 면 서비스가 시작하지 않는다(`whatsapp/config.ts` `assertSendDisabled`, Q115).
- **되돌릴 수 없다.** 회사 계정 세션의 호출은 목록으로 고정돼 있고 삭제가 없다(`gramjs.ts` `TG_USER_REQUESTS` — `messages.SendMessage` 뿐). 승인은 곧 발송이다.
- 부수 효과: 승인된 차량 제시는 AAA 추적이 자동으로 걸린다(`studio/marks.ts` `autoMarkApproved`).

### 2-3. 승인자 자신의 글도 두 번

- 화면에서 쓴 글은 모두 `draft-<요청 번호>`(차량 제시는 `offer-<요청 번호>`)로 승인 대기에 들어간다. 만들 때 승인하는 요청 종류 · 칸은 없다.
- 화면 문구도 그렇게 안내한다: '[승인 요청] 뒤 발송 승인에서 승인해야 나갑니다'(`Index.html` 692 · 1988 · 2425), 끝난 뒤 '승인 요청을 올렸습니다 — 발송 승인에서 승인'(702~710).
- 승인자는 한 사람이다(Q103). 그래서 지금은 같은 사람이 [승인 요청]을 누르고, 발송 승인 탭으로 가서 같은 글을 다시 보고 [승인]을 누른다.

### 2-4. 지금 있는 수동 승인 단계 (M1~M8)

| # | 단계 | 근거 | 이 요청과의 관계 |
| --- | --- | --- | --- |
| M1 | 초안 [승인 요청] · [차량 제시] → 발송 승인 카드 [승인] — 승인자 자신의 글도 | `cloud/bridge.ts` `draft`(1840) · `recordDraft`(1871) · `templateDraft`(1916) · `proposalDraft`(2359) · `BUYER_TG_DRAFT`(2468) · `Index.html` `REQ_DONE`(702) · `approvalCard`(3967) | **요청이 말하는 것 — A안** |
| M2 | VM 관리 화면 `/approvals` — IAP 터널, 승인자 이름을 손으로 적고 '승인 — 보내기' | `admin/approvals.ts` 354 · 362 · 399 · `cloud/g9crm` 101~103 | VM 안 예비 길 — 그대로 둠 |
| M3 | STUDIO 사진 페이지 배포 — 관리 화면 '웹 시안'에서 승인자 이메일 + **승인키**(비밀번호 칸) + 번호판 · VIN 라벨 확인 → `crmApproveDraft`. 배포 뒤 [링크 보내기](T11)는 다시 M1 | `admin/web-drafts.ts` 331~342 · 442~464 · `studio/approve.ts` · `messages/gates.ts` `pageLink` · `Index.html` `PAGE_NEXT`(771) · STUDIO `drafts.ts` `crmApproveDraft`(scrypt · 5회 잠금) | D안 — 다른 저장소 |
| M4 | 웹 게시 인계 `crm` 방식(기본) — 고객별 WhatsApp 광고를 사람이 승인 | `web/handoff.ts` 52~68 · `decide`(294) · `cloud/g9crm` `web-approval` | E안 — `web-key` 가 이미 있음 |
| M5 | `sudo g9crm tg send on` — 켜기 전에는 Telegram 초안 · 승인이 거절됨 | `v6/approvals.ts` `TG_SEND_REFUSED` · `cloud/bridge.ts` 1846 · `cloud/g9crm` 929~950 | 스위치 — 끄는 스위치로 그대로 |
| M6 | 두 번째 확인 체크: '입금 계좌 = G9 계좌 확인'(Q103) · 번호판 · VIN 라벨 확인 · 공개 사이트 확인 | `v6/approvals.ts` `ACCOUNT_CONFIRM_REQUIRED` · `Index.html` 3978~3983 · 4010 · `admin/web-drafts.ts` 342 · 445~460 | A안에서 같은 동작 안으로 옮김 — 없애지 않음 |
| M7 | 승인 뒤 72시간 안에 못 보내면 실패 → 다시 [승인 요청] · [승인] | `telegram/user/sender.ts` `tgSendExpired`(121) · 250 | A안에서는 몇 초 안에 나가 거의 생기지 않음 |
| M8 | `sudo g9crm templates approve <Txx\|all>` — 정형 문구의 판을 승인(발송 1건이 아님) | `cloud/g9crm` 88 · 1329 | 발송 승인 아님 — 그대로 |

0.13.0 · 0.14.0 에 계획된 파일 · 사진 확인(`docs/FILE_PHOTO_DM_REVIEW.md` §2.2 — 미리 보기로 받은 바이트만 승인)도 M6 와 같은 종류의 확인이다. A안이 나중에 파일까지 넓어지면 그 확인도 [보내기] 안으로 들어가야 한다.

### 2-5. 지금의 빈틈

| # | 빈틈 | 근거 |
| --- | --- | --- |
| G1 | 한 번에 '보내기'가 없다. 승인자의 글도 승인 대기에 들어가 두 번째 [승인]을 기다린다 | 2-3 |
| G2 | 승인이 토큰의 신선도와 묶이지 않는다. `VerifiedToken` 은 이메일 · 만료만 돌려주고 `auth_time` 은 확인만 하고 버린다. Q164 가) 로 다시 로그인하지 않음 | `cloud/web-auth.ts` 139~144 · 198~204 |
| G3 | 기록이 토큰으로 증명된 승인을 가르지 못한다. 두 길 모두 `apps-script:<이메일>` — `via: "web"` 은 요청 파일에만 남음 | `cloud/bridge.ts` 1674 |
| G4 | 사진 페이지는 승인키 + IAP 터널 + 두 단계 — 고객에게 페이지 하나가 가려면 사람 손이 세 번 | M3 |
| G5 | WhatsApp 은 어느 길로도 자동 발송이 없다 | Q115 |
| G6 | 승인 뒤 되돌릴 틈이 없다. `next_send_at` = 승인 시각, 발송기는 5초마다 | `v6/approvals.ts` `approveTelegram`(201) · 2-2 |

## 3. '승인 토큰'이 될 수 있는 것

| 후보 | 무엇 | 증명하는 것 | 증명하지 못하는 것 |
| --- | --- | --- | --- |
| **(a) Firebase ID 토큰** — 전용 주소 | Google 로그인 뒤 화면이 요청마다 붙이는 토큰(1시간, SDK 가 자동 갱신). VM 이 DB 전에 확인하고 계정 표에서 역할을 읽음 | 이 요청은 등록된 그 Google 계정으로 로그인한 브라우저에서 왔다 · 지금 역할이 승인자다(꺼지면 다음 요청부터 막힘) | 지금 그 사람이 화면 앞에 있다(열어 둔 휴대폰). 다시 로그인을 요구하려면 `auth_time` 을 써야 함(Q177) |
| (b) 발송마다 1회용 토큰 | 발송 번호에 묶인 서명 링크나 코드(예: 운영자 Telegram 으로 보냄) | 그 링크 · 코드를 가졌다 | 가진 사람이 승인자다 — 전달 · 화면 캡처 · 링크 미리 보기로 샘 |
| (c) STUDIO 승인키 | 승인자 개인 키. STUDIO 웹이 scrypt · 5회 잠금으로 확인, CRM 은 저장 · 기록하지 않음 | 그 사람이 비밀을 안다(사람이 있다) | 발송 승인에는 쓰이지 않음 — 페이지 배포만 |
| (d) `CRM_WEBHOOK_SECRET` 서명 | VM ↔ 웹 함수의 HMAC | 요청이 CRM VM 에서 왔다 | 사람 — 기계 사이의 증명 |
| (e) 관리 화면 CSRF 토큰 | 관리 화면 프로세스마다 | 같은 화면에서 보낸 양식 | 사람 |

**결론: 승인 토큰 = (a).** 이미 있고, 요청마다 VM 이 확인하며, 역할을 함께 읽는다. 새 비밀 · 새 표가 필요 없다. 부족한 '지금 사람이 있다'는 Q177 의 `auth_time` 과 Q178 의 취소 창으로 채운다. (b) 는 사람의 신원을 증명하지 못하므로 권장하지 않는다(4-2). (c) 는 페이지 배포의 문제로 따로 다룬다(4-4).

## 4. 방안

### 4-1. A — 토큰 인증 [보내기] (권장)

**모양.** 전용 주소에서 역할이 `approver` 인 계정에게만 [승인 요청] 옆에 **[보내기]**가 보인다. [보내기]는 초안 요청에 `send_now: true` 를 붙여 보낸다. VM 은 같은 회차에서 초안을 만들고, 곧바로 `DispatchApprovals.approve` 를 부른다. 승인 토큰은 그 요청에 이미 붙은 Firebase ID 토큰이다.

```
승인자 [보내기] → web-api: 토큰 확인 → 역할 approver 인지(send_now) → requests/<id>.json(via web, send_now, shown_sha256) → 회차를 깨움
  → bridge: 초안(draft-<id>) — 지금과 같은 거절 문구
  → 화면이 보인 글 = VM 이 보낼 글인지(shown_sha256) → 다르면 승인하지 않고 발송 승인에 남김
  → approvals.approve("draft-<id>", {by: "web:<이메일>", note: "바로 보내기 — 전용 주소 로그인", confirmAccount})  ← 관문 그대로
  → Telegram 발송 대기(next_send_at = 승인 + 취소 창) → tg-user 가 보냄
화면: '보냈습니다 — 30초 안에 [보내기 취소]' · 대화 말풍선 '보낼 차례 (30초)' → '보냄 hh:mm'
```

| 곳 | 바뀌는 것 |
| --- | --- |
| 요청 칸 | `MESSAGE_DRAFT` · `BUYER_TG_DRAFT` · `TEMPLATE_DRAFT` 에 `send_now?: true` · `shown_sha256?`(64자, 화면이 보인 글의 SHA-256 — G9 계좌 칸은 `{{g9_bank}}` 그대로) · `confirm_account?: true`. 차량 제시(`PROPOSAL_DRAFT`)는 첫 판에서 뺌(아래 '범위') |
| 권한 | `send_now` 는 `via: "web"` 이고 역할이 `approver` 일 때만. 직원은 '발송 승인 · 반려는 승인자만 할 수 있습니다'(`WEB_APPROVAL_REFUSED`), 보기 전용은 지금처럼 요청 없음. 웹 API 가 버킷에 쓰기 전에 거절하고, VM `checkRequest` 가 다시 거절(Apps Script 길의 `send_now` 도 거절) |
| 채널 | Telegram 만. WhatsApp 고객에게 `send_now` 는 아무것도 만들기 전에 거절('WhatsApp 은 발송기가 없습니다 — [승인 요청]으로 올리세요', Q115). Telegram 발송이 꺼져 있으면 지금처럼 `TG_SEND_REFUSED` |
| 같은 글 | 승인은 '고객에게 갈 문구 그대로를 보고' 하는 것이다(FR-6.11 · D25 ⑤ '화면에 보인 글 그대로'). 직접 쓴 글 · 바이어 글은 친 글이 곧 본문이라 늘 같다. 정형 문구는 VM 이 ERP 값을 다시 읽어 만든 글이 보낼 글이다 — 그 사이 ERP 를 다시 불러왔으면 화면 미리 보기와 다를 수 있다. 그래서 지문이 다르면 승인하지 않고 초안을 발송 승인 카드에 남긴다('화면에 보인 글과 VM 이 만든 글이 다릅니다 — 발송 승인에서 확인하세요'). 0.13.0 계약서 승인의 `seen_sha256`(미리 보기로 받은 바이트 = 고정 사본, `docs/FILE_PHOTO_DM_REVIEW.md` §2.2)과 같은 생각이다 |
| 계좌 | G9 계좌가 든 글(Q103)은 같은 동작에서 '입금 계좌 = G9 계좌 확인' 체크가 있어야 한다. 작성 칸 · 정형 문구 창에 체크와 ERP 판매자 계좌 줄(은행 · 끝 4자리 · 7일 안 바뀌었으면 빨간 줄 — `templates.json` `seller`, 카드와 같은 `sellerLine` · `sellerChange`)을 둔다. 체크 없이 계좌가 든 글이면 VM 이 **초안을 만들기 전에** 거절한다(지금 문구 '계좌 확인 체크가 필요합니다' — `ACCOUNT_CONFIRM_REQUIRED`) — 체크하고 다시 누를 때 초안이 둘 생기지 않게. 계좌는 VM 이 판정하고(`checkDraftText` 의 `account_included`), 화면은 긴 숫자가 있으면 체크 칸을 미리 보임 |
| 승인 실패 | 초안은 만들었는데 승인이 막히면(그 사이 수신 거부 · 관문 · 지문 다름) 요청은 성공(`ok`)으로 끝내고, 결과 칸에 '초안을 발송 승인에 올렸습니다 — 바로 보내지 못한 까닭: …'(`MARK_SET` 의 `result` 처럼 한국어 한 줄). 초안은 발송 승인 카드에서 다시 판단 |
| 다시 처리 | 답을 잃은 요청이 다시 돌면: 초안은 이미 있음(지금처럼) → 승인이 이미 같은 사람(`decided_by` 같음)이면 끝난 것으로 답함 — `DISPATCH_APPROVE` 의 지금 규칙과 같음 |
| 기록 | 전용 주소 요청의 `by` = `web:<이메일>`(80자 안 — 지금 `apps-script:` 와 같은 검사). `drafted_by = decided_by = web:<이메일>` + 결정 메모 '바로 보내기 — 전용 주소 로그인'이면 한 번에 보낸 것이다. 화면 `actorName` 이 두 접두어를 모두 뗌. 설치 사이에 다시 처리되는 옛 요청은 `apps-script:` 와 `web:` 를 같은 사람으로 봄 |
| 취소 창(Q178) | `CRM_SEND_DELAY_SECONDS`(기본 30, 0 = 지금처럼 곧바로): `approveTelegram` 이 `next_send_at = 승인 + n초`. 발송기는 이미 `next_send_at` 을 지킨다. 새 요청 `DISPATCH_CANCEL {dispatch_id}`(승인자만): 행을 잠그고 아직 `queued` 면 `send_state = 'failed'` · `send_error = '보내기 전에 취소함'`. 이미 `sending` · `sent` 면 '이미 보내는 중이거나 보냈습니다 — 취소할 수 없습니다'. 둘 다 지금 CHECK 가 허용하는 값이라 마이그레이션 없음. 취소한 발송은 METHOD 4 정밀도 · AAA 자동 추적에서 빼야 함(`send_error` 로 구분) |
| 다시 로그인(Q177) | 고르면: `VerifiedToken` 에 `auth_time` 을 더하고, 웹 API 가 `send_now` · `DISPATCH_APPROVE` 에 '최근 n분 안 로그인'을 요구(지나면 401 `reauth` → 화면이 Google 로그인 창을 다시 띄우고 같은 요청을 다시 보냄). Firebase 는 토큰을 갱신해도 `auth_time` 이 그대로라 실제 로그인 시각이다 |
| 화면 | 승인자 · 전용 주소 · Telegram 발송 켜짐일 때만 [보내기](대화 작성 칸 · 바이어 칸 · 정형 문구 창 · 사진 페이지 [링크 보내기] 창). 직원 · 보기 전용 · Apps Script 에서는 숨김(`body.role-*` CSS 와 같은 방식). 작성 칸 안내 'Telegram — [보내기]는 바로 회사 계정으로 보냅니다(30초 안 취소) · [승인 요청]은 발송 승인으로'. 끝난 문구 '보냈습니다 — 30초 안에 [보내기 취소]' |
| 그대로 | 발송 승인 탭(직원 초안 · 차량 제시 · METHOD 3 계획 · 웹 게시) · 관리 화면 `/approvals` · `tg send on\|off` · 하루 100건 · 3초 간격 · 72시간 · 보내기 직전의 다시 확인 · Apps Script 화면 |

**범위(Q179).** 첫 판은 화면이 보낼 글을 그대로 보여 주는 셋 — 직접 쓴 글(`MESSAGE_DRAFT`) · 바이어 글(`BUYER_TG_DRAFT`) · 정형 문구(`TEMPLATE_DRAFT` — 사진 페이지 링크 T11 · 계좌 T04 포함). 차량 제시(`PROPOSAL_DRAFT`)는 VM 이 이름 · 언어 · 제시 가격 · 견적 통화로 글을 만들어(`v6/targeting.ts` `offerPicks`) 화면이 보내기 전에 그 글을 볼 수 없다. 경매 출품 정보라 D11 의 바로 그 대상이기도 하다. 그래서 두 단계로 두거나, 'VM 이 만든 제시 글 미리 보기 → [보내기]' 단계를 더한 뒤 넣는다.

**걸리는 시간.** 전용 주소의 요청은 회차를 곧바로 깨우고(`SyncWake`), 발송기는 5초마다 본다. 취소 창이 0 이면 보통 10초 안, 30초면 40초 안팎에 나간다.

**위험과 대책.**

| 위험 | 대책 |
| --- | --- |
| 잘못 누름 — 지울 수 없는 Telegram 글 | 취소 창 30초(Q178) · 작성 칸에 받는 사람 이름과 채널을 [보내기] 옆에 보임 |
| 휴대폰을 잃음 · 열린 화면 | 지금도 열린 화면에서 [승인 요청] + [승인]으로 보낼 수 있어 위험이 새로 생기지는 않음. 대책: `sudo g9crm web user off <이메일>`(다음 요청부터) · `sudo g9crm tg send off`(모든 Telegram 발송) · Google 계정 2단계 인증 · 원하면 Q177 나) |
| 네 눈 확인이 없음 | 이미 한 사람이 쓰고 승인함(Q103). 기록에 `drafted_by = decided_by` 로 남음 |
| 많이 보냄 · 스팸 판정 | 하루 100건 · 3초 간격 · 1:1 · 처음 보내는 상대 대량 금지(D25 ⑤) 그대로. [보내기]도 한 번에 1건 |
| 화면 미리 보기와 다른 글 | 지문 비교(`shown_sha256`) — 다르면 보내지 않고 카드로 |

**크기.** VM(요청 칸 · 권한 · 같은 회차 승인 · 지문 · 기록) 0.5일, 화면 0.5일, 취소 창 · `DISPATCH_CANCEL` 0.5일, 시험 · 문서 0.5일 — 약 2일. `auth_time`(Q177 나) 을 고르면) 0.5일, 차량 제시 미리 보기 1일 더. 마이그레이션 없음.

### 4-2. B — 발송마다 1회용 서명 링크 · 코드 (권장 안 함)

- 모양: 초안이 생기면 VM 이 발송 번호 · 만료 · 한 번 쓰기를 담은 HMAC 링크(또는 6자리 코드)를 운영자에게 보냄(예: Telegram 봇). 누르면 승인 · 발송.
- 단계를 없애지 않는다. [승인] 단추가 링크 누르기로 옮겨질 뿐이다(소유자의 '별도 수동 승인'이 그대로 남음).
- 링크를 가진 사람이 승인한다(신원이 아님). 전달 · 캡처 · 로그로 샌다. Telegram · 메일의 **링크 미리 보기가 GET 으로 링크를 열어** 승인할 수 있어, 확인 화면(POST)이 하나 더 필요하다.
- 웹 API 의 규칙 '식별자는 주소에 싣지 않음'(`cloud/web-api.ts` 머리)과 어긋난다.
- 토큰 해시 표 · 만료 · 재사용 막기(마이그레이션 하나)가 필요하다. 약 2일.

### 4-3. C — 규칙 자동 승인 (소유자 결정 뒤)

- 모양: AAA S2 '자동 발송은 규칙별로 켜며 operator 이상이 승인'처럼, 승인자가 규칙을 한 번 승인한다(예: 서비스 문구 T01~T03 · T05~T10 을 ERP 바이어에 이어진 Telegram 고객에게, 하루 n건). 맞는 초안은 `rule:<규칙>` 이름으로 `DispatchApprovals.approve` 를 지난다(web-key 와 같은 모양 — 관문 그대로).
- 빼야 하는 것: 계좌가 든 글(T04 — Q103 의 체크가 사람 확인), 차량 제시 · 사진 페이지 링크(T11) · 경매 출품 정보(D11), [최초 연락], WhatsApp(Q115).
- 지금 이것이 뜻하는 것: CRM 이 스스로 쓰는 글은 아직 없다(초안은 모두 사람이 화면에서 씀). 승인자 자신의 글은 A 가 다루므로, C 가 지금 새로 하는 일은 **직원이 쓴 글을 승인자가 보지 않고 내보내는 것**뿐이다. 쓸모가 커지는 때는 ERP 사실로 서비스 안내(T05 입금 확인 · T06 완납 · T07 출고)를 CRM 이 스스로 만들 때다(Q165 'ERP 한정 자동 진행'과 함께).
- 규칙에 닿는 것: D25 ⑤ '담당자가 승인한 초안만' · Q102(회사 계정의 파일 · 사진 발송)의 '승인 1건씩' 조건 · FR-6.11 의 문구. 소유자의 따로 결정(새 D 절 · Q)이 먼저다.
- 규칙 표 · 화면 · 명령(마이그레이션 하나). 약 2~3일.

### 4-4. D — STUDIO 승인키 없애기 (M3)

지금: 사진 페이지는 관리 화면 '웹 시안'(IAP 터널)에서 승인자 이메일 + 승인키 + 번호판 · VIN 라벨 체크로 배포한다. 키는 VM 이 서명 HTTPS 로 STUDIO 웹 함수 `crmApproveDraft` 에 한 번 보내고, STUDIO 가 회원 역할(approver · owner) · scrypt · 5회 잠금으로 확인한다(D27 ⑤ · Q120). 두 화면은 시안을 승인할 수 없다(요청 종류가 없음).

| 안 | 모양 | 바뀌는 곳 | 위험 |
| --- | --- | --- | --- |
| **D-a** CRM 이 승인자를 증명 | 전용 주소의 새 요청 `STUDIO_APPROVE {web_draft_id, plate_checked}`(승인자만 · via web 만) → VM 이 `crmApproveDraft` 에 `approverEmail` + `attestation: "crm-web"`(키 없음)을 `CRM_WEBHOOK_SECRET` 로 서명해 보냄 → STUDIO 는 그 서명 · 활성 승인자 회원이면 키 없이 받고 감사에 `via: "crm-web"` | CRM(요청 · 브리지 · 화면 — 0.5일) + **Catalogue-STUDIO** `web/functions/src/drafts.ts`(키를 고를 수 있게 · 끄고 켜는 설정 · 감사 — 0.5~1일) · 두 키트 | CRM VM 을 빼앗은 사람이 사람의 키 없이 페이지를 배포할 수 있음. 지금도 그 VM 은 입력되는 키를 볼 수 있음(Q120). 줄이는 것: STUDIO 쪽 스위치(기본 끔) · 고객 페이지만(공개 게시 아님) · 번호판 체크 필수 |
| D-b 키를 전용 주소에서 | 키는 그대로, 넣는 곳만 전용 주소. 버킷 요청 파일을 거치면 키가 GCS 에 남으므로 안 됨 — 웹 API 의 새 길(`studio-approve`)이 메모리에서 바로 `crmApproveDraft` 를 부름 | CRM 만(0.5~1일) | 손으로 넣는 키가 남음(요청이 없애려는 것). 키가 Hosting · Cloud Run 중계를 지남(TLS, 본문은 로그에 없음) |
| D-c 토큰을 STUDIO 에 넘김 | VM 이 승인자의 `g9auto` ID 토큰을 STUDIO 에 넘기고 STUDIO 가 직접 확인 | STUDIO 가 다른 프로젝트(`g9auto`)의 토큰을 믿어야 함 · 토큰은 1시간 안 다시 쓸 수 있음 | D-a 보다 크고 얻는 것이 적음 |

D-a 는 D27 ⑤('승인키는 CRM 관리 화면에서 넣는다')를 바꾸는 소유자 결정이다. 같은 결정 ⑤ 의 'CRM 승인.배포 권리 가짐'이 D-a 를 받친다. A 와 함께 하면 고객에게 사진 페이지 하나가 가는 데 사람 손이 셋(M3 키 · [승인 요청] · [승인])에서 둘([사진 페이지 승인] · [보내기])로 준다.

### 4-5. E — 웹 게시 web-key (이미 있음)

`sudo g9crm web-approval web-key` 면 웹의 승인키 승인을 발송 승인으로 보고 VM 이 `web-key:<사이트>/<릴리스>` 로 승인한다(Q113 — 동의 재확인 · outbox 트랜잭션 그대로, 철회한 고객 몫은 자동 반려). 다만 받는 쪽이 WhatsApp 이고 발송기가 없어 outbox 에서 멈춘다(Q115). 만들 것이 없다. WhatsApp 발송기 · 광고 템플릿 · 결제 수단이 생기면 그때 이 방식이 '자동 승인 발송'이 된다.

### 4-6. 견줌

| 항목 | A | B | C | D-a | E |
| --- | --- | --- | --- | --- | --- |
| 없애는 단계 | M1 의 두 번째 누름 | 없음(옮김) | M1(직원 글 · 규칙 글) | M3 의 키 · IAP 터널 | M4(이미 있음) |
| 사람이 글을 보고 승인 | 예(승인자) | 예(링크) | 아니오 | 예(페이지) | 아니오(웹 키) |
| 승인 토큰 | Firebase ID 토큰 | 1회용 링크 | 규칙 승인 | Firebase ID 토큰 + VM 서명 | STUDIO 승인키 |
| 관문 | 그대로 | 그대로 | 그대로 | STUDIO 쪽 그대로 | 그대로 |
| 다른 저장소 | 없음 | 없음 | 없음 | Catalogue-STUDIO | 없음 |
| 마이그레이션 | 없음 | 하나 | 하나 | 없음 | 없음 |
| 규칙 변경 | 문구만(FR-6.11) | 문구만 | D11 · D25 ⑤ · FR-6.11 · S2 해석 | D27 ⑤ | 없음(Q113) |
| 크기 | 약 2일 | 약 2일 | 2~3일 | CRM 0.5 + STUDIO 0.5~1일 | 0 |

## 5. 규칙과 맞춰 보기

| 규칙 | 지금 내용 | A | B | C | D-a | E |
| --- | --- | --- | --- | --- | --- | --- |
| CRM D11 · Q24 ① | 경매 출품 차량 정보 · 사진은 CRM 에서 사람이 승인한 뒤에만 | 지킴 — 첫 판은 차량 제시를 빼고(4-1 범위), 사진 페이지 링크는 승인자가 글을 보고 [보내기] | 지킴(링크를 누른 사람 = 승인으로 봄) | 차량 정보 · 사진은 규칙에서 빼야 지킴 | 지킴 — 승인자 사람이 [사진 페이지 승인] | 해당 없음 |
| FR-6.11 | 고객에게 갈 문구 그대로를 보여 주고 승인자 · 시각 · 메모, 승인 = outbox 한 트랜잭션, 결정은 한 번 | 지킴 — 문구는 작성 칸 · 정형 문구 창에서 보고(지문으로 같음을 확인), 기록 · 트랜잭션 그대로. 문구를 '승인 대기 목록 또는 승인자의 [보내기] 화면'으로 고침 | 지킴 | 바뀜 — 사람이 문구를 보지 않음 | 해당 없음 | 해당 없음 |
| D25 ⑤ (Telegram) | 담당자가 승인한 초안만(화면에 보인 글 그대로) · 1:1 · 3초 · 하루 100건 | 지킴 | 지킴 | 바뀜 | 해당 없음 | 해당 없음 |
| Q103 | 승인자 1명 · 미리 보기와 '입금 계좌 = G9 계좌 확인'이 안전장치 | 지킴 — 체크를 같은 동작으로 | 지킴 | T04 를 빼야 지킴 | 해당 없음 | 해당 없음 |
| Q113 | 웹 게시 승인 `crm`(기본) · `web-key` | 그대로 | 그대로 | 그대로 | 그대로 | 이것 |
| Q115 | WhatsApp 발송기 없음 — 승인해도 outbox 까지 | 그대로(WhatsApp 은 [보내기] 없음) | 그대로 | 그대로 | 해당 없음 | 그대로 |
| Q160 | 직원은 발송 승인 · 반려를 못 함 | 지킴 — [보내기]도 승인자만 | 지킴(링크를 승인자에게만) | 직원 글이 사람 없이 나감 | 승인자만 | 해당 없음 |
| Q164 | 승인 때 다시 로그인 안 함 | 그대로 또는 Q177 나) | 해당 없음 | 해당 없음 | 그대로 또는 Q177 나) | 해당 없음 |
| D27 ⑤ · Q120 | 승인키는 CRM 관리 화면(IAP)에서, 웹이 키로 승인자를 확인 | 그대로 | 그대로 | 그대로 | **바뀜** — 키 대신 CRM 의 증명 | 그대로 |
| AAA `CLAUDE.md` §4 | 발송은 사람 승인이 기본 | 지킴 — 승인자가 1건마다 승인 | 지킴 | 규칙별 자동 — '기본'의 예외로 S2 가 허용하지만 CRM 의 D11 · D25 를 함께 바꿔야 | 지킴 | 웹 키 = 사람 승인으로 봄(Q113) |
| AAA `crm-agent/docs/PRD.md` S2 | 사람 승인이 기본, 자동 발송은 규칙별로 켜며 operator 이상이 승인 | 지킴 | 지킴 | S2 의 '규칙별 자동' 그대로의 모양 | 지킴 | 지킴 |

**핵심.** A 는 사람(승인자)이 발송마다 글을 보고 승인하는 것을 그대로 두고 **두 번째 누름만** 없앤다. 그래서 규칙의 뜻은 바뀌지 않고 문구만 고친다(FR-6.11 · README '발송 승인' · Code.gs 머리 · 화면 안내). 사람 없이 보내는 C 는 규칙을 바꾸는 일이라 소유자의 명시적인 결정이 있어야 한다.

## 6. 권장

1. **A 를 다음 키트에.** 전용 주소 · 승인자 역할 · Telegram 만 · 직접 쓴 글 · 바이어 글 · 정형 문구(T04 는 같은 동작의 계좌 체크, T11 포함). 승인 토큰 = Firebase ID 토큰. `decided_by web:<이메일>`. 취소 창 30초 + [보내기 취소].
2. **차량 제시는 두 단계 그대로.** 넣으려면 'VM 이 만든 제시 글 미리 보기 → [보내기]'를 먼저 만든다(Q179 나).
3. **Apps Script 화면은 두 단계.** 요청의 `actor` 가 인증이 아니므로 [보내기]를 두지 않는다. Code.gs 는 `send_now` 를 거절한다(병행 기간 — Q161 가) 뒤에 없어질 길).
4. **직원의 초안은 승인자를 기다린다**(Q160 그대로). 웹 게시(`crm` · `web-key`) · METHOD 3 계획도 그대로.
5. **WhatsApp 은 이번 범위 밖**(Q115). 발송기가 생기면 같은 [보내기]를 그 채널에 넓힐지 다시 묻는다.
6. **끄는 스위치를 그대로 둔다.** VM 관리 화면 `/approvals`(VM 안 예비 길) · `sudo g9crm tg send off`(모든 Telegram 발송) · `sudo g9crm web user off`(그 계정).
7. **STUDIO 승인키는 D-a 를 STUDIO 와 함께 후속으로.** 그 전까지 관리 화면 '웹 시안' 그대로.
8. **C 는 하지 않는다.** CRM 이 스스로 서비스 안내를 쓰는 때(Q165)에 규칙 자동 승인을 다시 검토한다.

## 7. 확인 사항

| 번호 | 질문 | 선택지 | 기본값(권장) |
| --- | --- | --- | --- |
| **Q175** | 없앨 '수동 승인'이 어느 것인가 | 가) 승인자 자신의 글: [승인 요청] 뒤 [승인] → [보내기] 한 번(A) · 나) 가) + STUDIO 승인키(D-a) · 다) 사람 승인 자체 — 규칙에 맞는 초안(직원 글 포함)은 사람 없이(C) | **가) 다음 키트**, 승인키(나)는 STUDIO 와 함께 후속(Q181), 다) 아님 → **결정(2026-10-26): 나)** — A안 [보내기] + STUDIO 승인키는 D-a 대신 VM 보관 + 로그인 토큰(Q181) — 키트 0.12.11 |
| **Q176** | 승인 토큰이 무엇인가 | 가) 승인자 역할 계정의 Google 로그인(Firebase ID 토큰 — VM 이 요청마다 확인) · 나) 발송마다 1회용 서명 링크 · 코드 · 다) [보내기]마다 개인 승인키 입력(STUDIO 처럼) | **가)** → **결정: 가)** — 키트 0.12.11 |
| **Q177** | [보내기] 때 다시 로그인(Q164 다시) | 가) 하지 않음(Q164 가 그대로) · 나) 최근 n분(예 30분) 안 로그인한 토큰만 — 지나면 Google 로그인 창을 다시 띄움(`auth_time`) | **가)** — 지금도 열린 화면에서 두 번 눌러 보낼 수 있어 위험이 늘지 않음. 대신 Q178 · `web user off` · `tg send off` → **결정: 가)** — [보내기]는 다시 로그인 없음, [사진 페이지 승인]만 30분(`auth_time` · `CRM_WEB_REAUTH_MINUTES`) — 키트 0.12.11 |
| **Q178** | 보내기 전 취소 창 | 가) 30초 — 모든 Telegram 승인(카드의 [승인]도), [보내기 취소] · 나) [보내기]에만 30초 · 다) 0(지금처럼 곧바로) · 초 값은 `CRM_SEND_DELAY_SECONDS` 로 바꿈 | **가) 30초** → **결정: 가) 30초** — `sudo g9crm tg send delay <초>`(`/etc/g9-crm/send-delay.env`) — 키트 0.12.11 |
| **Q179** | [보내기] 범위 | 가) 직접 쓴 글 · 바이어 글 · 정형 문구(T11 사진 페이지 링크 · T04 계좌 포함 — 계좌는 같은 동작에서 '입금 계좌 = G9 계좌 확인' 체크), 차량 제시는 두 단계 · 나) 가) + 차량 제시 — VM 이 만든 제시 글 미리 보기 단계를 더해서(1일 더) · 다) 직접 쓴 글 · 바이어 글만 | **가)** — 나) 는 미리 보기를 만든 뒤 → **결정: 가)** — 키트 0.12.11 |
| **Q180** | Apps Script 화면 | 가) 두 단계 그대로 — [보내기] 없음, Code.gs 가 `send_now` 를 거절 · 나) Apps Script 에도 [보내기] | **가)** — 요청의 계정이 인증이 아님. 병행 뒤 Apps Script 를 그만 쓰면(Q161) 한 길만 남음 → **결정: 가)** — 키트 0.12.11 |
| **Q181** | STUDIO 승인키(사진 페이지 배포) | 가) 그대로 — 관리 화면 '웹 시안'(IAP) · 나) D-a — 전용 주소의 [사진 페이지 승인](번호판 체크), CRM 이 승인자를 증명하고 STUDIO 가 키 없이 받음(Catalogue-STUDIO 변경 · D27 ⑤ 바꿈) · 다) D-b — 키는 그대로, 넣는 곳만 전용 주소 | **나) — STUDIO 키트와 함께 후속**(A 와 따로), 그 전까지 가) → **결정: "VM 보관 + 로그인 토큰"**(가 · 나 · 다 밖) — 키는 VM 에 한 번 등록(`sudo g9crm cred set studio-key`), 전용 주소의 [사진 페이지 승인](승인자 · 등록한 STUDIO 계정 · Google 로그인 30분 안 · 번호판 체크), STUDIO 변경 없음 · 고객 페이지만 — 키트 0.12.11 |

답(예: 「Q175 가 · Q176 가 · Q177 가 · Q178 가 · Q179 가 · Q180 가 · Q181 나(후속)」)을 주시면 A 를 만들어 시험하고, 설치 순서(CRM 키트 → Apps Script)를 드린다.

**답(2026-10-26 소유자):** 발송 「[보내기] 한 번」 · 승인키 「VM 보관 + 로그인 토큰」 — 위 표의 결정. 키트 0.12.11 에서 만듦(PRD §3 D37 · FR-6.50 ~ 6.55). 출시 전 검토로 이 문서와 달라진 점: [보내기 취소]는 전용 주소(웹 API 가 누른 자리에서 — 다리의 30초 회차를 기다리면 대개 발송기보다 늦음) · VM 관리 화면에만, Apps Script 화면에는 없음 · 창이 지난 것과 발송기가 이미 시도한 것은 취소 못 함 · 화면 문구의 초는 VM 의 `CRM_SEND_DELAY_SECONDS` · 누른 지 2분 넘어 VM 이 읽은 [보내기]는 카드에 남김 · 정형 문구 지문의 G9 계좌 자리는 `{{g9_bank:<끝 4자리>}}`.

## 8. 만들면 — 바뀌는 파일 · 시험 (A안)

| 곳 | 내용 |
| --- | --- |
| `packages/agent/src/cloud/bridge.ts` | `CloudRequest` 에 `send_now` · `shown_sha256`(초안 셋) · `DISPATCH_CANCEL`. `checkRequest`: `send_now` 는 via web 만 · 초안 셋만 · `shown_sha256` 64자 16진수 · `confirm_account` 불리언. `apply`: via web 이면 `by = web:<이메일>`. `draft` · `templateDraft` · `BUYER_TG_DRAFT`: `send_now` 면 Telegram 이 아닌 고객 거절 · 계좌가 든 글은 체크 없이 만들기 전에 거절 → `recordDraft` 뒤 지문 비교 → `approvals.approve` → 막히면 `result` 한 줄. `DISPATCH_CANCEL` 처리 · 같은 사람의 다시 처리 |
| `packages/agent/src/storage/web-users.ts` | `roleRefusal(role, kind, sendNow?)` — `send_now` · `DISPATCH_CANCEL` 도 승인자만 |
| `packages/agent/src/cloud/web-api.ts` | `requests` 길에서 `send_now` 역할 검사(버킷에 쓰기 전). Q177 나) 면 `auth_time` 검사 · 401 `reauth` |
| `packages/agent/src/cloud/web-auth.ts` | (Q177 나) 면) `VerifiedToken` 에 `auth_time` |
| `packages/agent/src/cloud/screen-request.ts` | `send_now` · `shown_sha256` · `confirm_account` 를 초안 셋에서 받음 · `DISPATCH_CANCEL` — Code.gs 와 다른 점은 `send_now`(Apps Script 는 거절)뿐 |
| `cloud/apps_script/Code.gs` | `send_now` 를 거절('바로 보내기는 전용 주소(g9-crm.web.app)에서만 — 이 화면은 [승인 요청] → [승인]') · `DISPATCH_CANCEL` 받음(취소 창이 카드 [승인]에도 걸리면) · 머리 주석(41~46 줄 — actor 는 기록 · [승인 요청]은 바로 보내지 않음) · `GS_VERSION` |
| `packages/agent/src/v6/approvals.ts` | `DispatchApprovalOptions.sendDelaySeconds` → `approveTelegram` 의 `next_send_at` · `cancel(id, who)`(잠금 · `queued` 만) |
| `packages/agent/src/cli.ts` · `cloud/g9crm` · `cloud/systemd/` | `CRM_SEND_DELAY_SECONDS` 를 sync · admin 서비스에(`tg-send.env` — `sudo g9crm tg send delay <초>`), `tg send on` 의 안내 문구('화면에서 승인했거나 승인자가 [보내기]한 …') |
| `cloud/apps_script/Index.html` | 승인자 · 전용 주소 · Telegram 발송 켜짐일 때 [보내기](대화 · 바이어 칸 · 정형 문구 · [링크 보내기]) · 계좌 체크와 ERP 계좌 줄 · `shown_sha256`(`crypto.subtle`) · `REQ_DONE` · 말풍선 '보낼 차례 (30초)' · [보내기 취소] · `actorName` 의 `web:` · 직원 · 보기 전용 숨김 CSS. 인라인 이벤트 · style 속성 없음(CSP) |
| `packages/agent/src/admin/approvals.ts` | 카드에 '바로 보내기 — 전용 주소 로그인' 표시 · 취소 창 안의 Telegram 발송에 [보내기 취소] |
| 문서 | PRD(새 D 절 · FR-6.11 문구 · Q175~Q181 결정) · README '발송 승인' · `cloud/README.md` 6장 · 23장 · `docs/VM_COMMANDS.md`(`tg send delay`) |

| 시험 파일 | 더할 시험 |
| --- | --- |
| `test/web.test.ts` | 승인자 `send_now` 는 받고 직원 · 보기 전용은 버킷에 쓰기 전 403 · 대조 묶음(Code.gs ↔ `screen-request.ts`)에 `send_now` · `shown_sha256` · `DISPATCH_CANCEL` — Code.gs 는 `send_now` 거절 · Playwright: 승인자만 [보내기] · 직원 화면에는 없음 · [보내기] → 브리지 → 발송 대기 · (Q177 나) 오래된 `auth_time` 은 `reauth` |
| `test/cloud.test.ts` | `send_now` 한 요청 = 초안 + 승인(`decided_by web:<이메일>` · 메모) · 같은 요청 다시 처리 = 한 번 · Apps Script 길의 `send_now` 거절 · Telegram 발송 꺼짐 = 아무것도 안 만듦 · WhatsApp 고객 거절 · 수신 거부 뒤 = 초안은 남고 결과 한 줄 |
| `test/template-drafts.test.ts` | 계좌가 든 글: 체크 없이 `send_now` = 초안 없이 거절, 체크 있으면 승인 · ERP 값이 바뀌어 지문이 다르면 카드에 남음 · T11 페이지 링크 관문 그대로 |
| `test/bridge-rules.test.ts` | 바이어 전체 수신 거부 · 바이어 연결이 바뀐 뒤의 `send_now` 는 승인되지 않음 |
| `test/tg-user.test.ts` | 취소 창: `next_send_at` 전에는 보내지 않음 · `DISPATCH_CANCEL` 은 `queued` 만 · `sending` 뒤 취소는 거절 · 취소한 것은 다시 보내지 않음 |
| `test/apps-script.test.ts` | `REQUEST_KINDS`(`DISPATCH_CANCEL`) · Code.gs 의 `send_now` 거절 문구 · Apps Script 화면에 [보내기] 없음 |
| `test/admin.test.ts` | 관리 화면 카드의 '바로 보내기' 표시 · 취소 |

## 출처

- CRM 코드(0.12.7 `63db9d3`): `v6/approvals.ts`(`approve` 141 · `approveTelegram` 201 · `decider` 115) · `storage/repository.ts`(`decideDispatch`) · `cloud/bridge.ts`(`APPS_SCRIPT_ACTOR` 259 · `checkRequest` 823 · `apply` 1673 · `draft` 1840 · `recordDraft` 1871 · `templateDraft` 1916 · `proposalDraft` 2359 · `BUYER_TG_DRAFT` 2468) · `cloud/web-api.ts`(`requests` 295) · `cloud/web-auth.ts`(`VerifiedToken` 139 · 204) · `storage/web-users.ts`(`APPROVER_ONLY_KINDS` 25 · `roleRefusal` 46) · `cloud/screen-request.ts` · `cloud/apps_script/Code.gs`(머리 주석 · `submitRequest`) · `cloud/apps_script/Index.html`(692 · 702 · 771 · 1387 · 1988 · 2425 · 3967) · `admin/approvals.ts` · `admin/web-drafts.ts` · `studio/approve.ts` · `messages/gates.ts`(`pageLink`) · `telegram/user/sender.ts` · `telegram/user/gramjs.ts`(`TG_USER_REQUESTS`) · `telegram/user/config.ts`(3초 · 100건 · 72시간) · `web/handoff.ts` · `whatsapp/config.ts` · `storage/migrations.ts`(`003_dispatch_approval` · `011_buyers` 의 `send_state` CHECK) · `cloud/g9crm` · `cloud/systemd/g9-crm-sync.service`(30초) · `g9-crm-tg-user.service`(5초)
- CRM 문서: `PRD.md` §3 D11 · D25 ⑤ · D26(Q113) · D27 ⑤ · D33 · FR-6.11 · §12 Q102 · Q103 · Q113 · Q115 · Q120 · Q160 · Q164 · Q165 · `docs/CRM_FIREBASE_LOGIN_REVIEW.md` 4-5 · 4-6 · `docs/FILE_PHOTO_DM_REVIEW.md` §2.2 · `docs/CRM_ERP_MQ_REVIEW.md`(crm_outbox 를 읽는 쪽 없음) · `cloud/README.md` 6장 · 23장 · `README.md` '발송 승인'
- Catalogue-STUDIO: `web/functions/src/drafts.ts` `crmApproveDraft`(서명 · 활성 approver · owner 회원 · scrypt · 5회 잠금 · `via: "crm"`)
- AUTO AUCTION ANALYSIS: `CLAUDE.md` §4('발송은 사람 승인이 기본') · `crm-agent/docs/PRD.md` S2(29줄 — '발송은 사람 승인이 기본이고, 자동 발송은 규칙별로 켠다') · 189줄('자동 발송은 규칙 단위로 켜며 operator 이상이 승인')
