/**
 * 웹 시안 (PRD §3 D27, owner's answers 2026-10-12 ⑤ ⑦): the CRM admin screen's page for the web draft chain.
 *
 *   GET  /web-drafts                     request form (photo folder prefix or VIS stock ids + reason) and the list
 *   POST /web-drafts/request             -> crm_web_drafts row + draft.request on MQ /studio
 *   GET  /web-drafts/<request id>        status, the chain's steps, received data and draft counts, the preview link,
 *                                        the failure stage / code, and the approval form
 *   POST /web-drafts/<request id>/approve  approver e-mail + approval key -> crmApproveDraft (signed HTTPS, once) ->
 *                                        on 200 draft.released on MQ; 403 / 409 reasons in Korean
 *
 * Same guards as the rest of the admin screen (loopback only, Host header, CSRF token on every form). The approval key
 * is a password field without autocomplete; it is used for the one web call and never written to a page, a log, the
 * database, the bucket or a state file. The Apps Script screen cannot approve drafts (no request kind for it).
 *
 * Kit 0.12.4 (STUDIO 0.3.0): a draft STUDIO built as a customer page (draft.ready audience "customer") is reviewed on its
 * preview page (previewPageUrl) and approved with a required plate · VIN label box (PLATE_CHECK_LABEL -> plateChecked:
 * true); it goes to the customer-pages site at its own address (…/p/<id>/), is not posted, and the detail shows the
 * address, STUDIO's expiry and the CRM's removal at the deal's end. A customer's draft STUDIO built before 0.3.0
 * (audience public) keeps the public-site warning and its box.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { APPROVING_STALE_MS, inProgressAt, studioQuietLimitMs, type DraftStatus, type WebDraftRow } from "../storage/web-drafts.js";
import { approveResultText } from "../studio/approve.js";
import { MAX_STOCK_IDS, REASONS, draftRefText, photoPrefixInput, splitStockIds, type DraftReason } from "../studio/contract.js";
import { DraftInputError, type WebDraftFlow } from "../studio/flow.js";
import { removalNote } from "../studio/remove-page.js";
import { CUSTOMER_PAGES_APPROVE_OFF, PLATE_CHECK_LABEL, PLATE_CHECK_REQUIRED } from "../studio/settings.js";
import { readForm, safeEqual, send } from "./http.js";
import { kst } from "./messages.js";
import { ADMIN_CSS, adminNav, esc, type NavLink } from "./page.js";

const MAX_FORM_BYTES = 4096;
/** Drafts STUDIO is working on (waiting for data, queued or building - inProgressAt, as web_pages.json counts them) besides this one. */
export const othersInProgress = (drafts: readonly WebDraftRow[], requestId: string, now: Date): number =>
  drafts.filter((x) => x.request_id !== requestId && inProgressAt(x, now)).length;

export const WEB_DRAFT_PATHS = { page: "/web-drafts", request: "/web-drafts/request" } as const;
const DETAIL_RE = /^\/web-drafts\/([0-9a-f]{32})$/;
const APPROVE_RE = /^\/web-drafts\/([0-9a-f]{32})\/approve$/;
export const draftHref = (requestId: string): string => `${WEB_DRAFT_PATHS.page}/${requestId}`;

export const STATUS_TEXT: Readonly<Record<DraftStatus, string>> = {
  requested: "요청함 — STUDIO 시작 전",
  started: "STUDIO 시작 — 수집기 자료 요청 중",
  data_received: "자료 받음 — 시안 만드는 중",
  ready: "시안 준비 — 승인 대기",
  failed: "시안 실패",
  approving: "승인 · 배포 중",
  released: "배포됨",
  approve_failed: "승인 안 됨 — 다시 할 수 있음",
  superseded: "대체됨 — 더 새 시안을 승인하세요",
};
export const REASON_TEXT: Readonly<Record<DraftReason, string>> = { manual: "수동", stock: "재고 바뀜", price: "가격 바뀜", schedule: "일정" };
export const STAGE_TEXT: Readonly<Record<string, string>> = { data: "수집기 자료", photos: "사진 받기", build: "빌드", check: "점검", deploy: "미리보기 배포", register: "웹 등록" };
export const EVENT_TEXT: Readonly<Record<string, string>> = {
  "draft.request": "CRM 요청",
  "draft.started": "STUDIO 시안 생성 시작",
  "data.received": "STUDIO 자료 수령 확인",
  "draft.ready": "STUDIO 시안 생성 완료",
  "draft.failed": "STUDIO 시안 실패",
  crmApproveRequest: "전용 주소 승인 요청",
  crmApproveDraft: "CRM 승인 · 배포",
  superseded: "같은 사이트의 더 새 CRM 시안으로 대체됨",
};
const DONE: Readonly<Record<string, string>> = {
  requested: "시안을 요청했습니다 — draft.request 를 MQ 로 보냈습니다",
  queued: "요청을 기록했지만 MQ 로 아직 보내지 못했습니다 — g9-crm-studio 서비스가 다시 보냅니다",
  released: "승인했습니다 — 웹이 운영 페이지로 배포했고 draft.released 를 MQ 로 보냈습니다",
  "released-unsent": "승인했습니다 — 웹이 배포했습니다. draft.released 는 아직 MQ 로 보내지 못해 g9-crm-studio 서비스가 다시 보냅니다",
  // the web had released it on the earlier try whose answer never came back (approve_failed http-0)
  "released-already": "앞서 보낸 승인으로 웹이 이미 배포해 두었습니다(그때 답을 받지 못함) — 배포됨으로 기록하고 draft.released 를 MQ 로 보냈습니다",
  "released-already-unsent": "앞서 보낸 승인으로 웹이 이미 배포해 두었습니다(그때 답을 받지 못함) — 배포됨으로 기록했습니다. draft.released 는 아직 MQ 로 보내지 못해 g9-crm-studio 서비스가 다시 보냅니다",
};
/** Kit 0.12.4: a customer page went to its own address (STUDIO 0.3.0) - the same steps, said for the page. */
const DONE_PAGE: Readonly<Record<string, string>> = {
  released: "승인했습니다 — 웹이 고객 페이지 사이트의 이 고객 전용 주소로 배포했고(자동 게시 없음) draft.released 를 MQ 로 보냈습니다",
  "released-unsent": "승인했습니다 — 웹이 고객 페이지 사이트의 이 고객 전용 주소로 배포했습니다(자동 게시 없음). draft.released 는 아직 MQ 로 보내지 못해 g9-crm-studio 서비스가 다시 보냅니다",
};

const KOLON_NOTE = "경매장 사진과 출품 정보는 이 화면의 승인을 거친 웹페이지와 CRM 1:1 발송으로만 밖으로 나갑니다(2026-10-12 결정). KOLON 도 들어갑니다 — 사진 폴더 요청(KOLON 회차 폴더) · 화면의 [사진 페이지 요청](VIS)(KOLON 은 STUDIO 0.3.1 부터 — 그 전 STUDIO 는 KOLON 폴더 요청을 거절하고 VIS 요청의 KOLON 차량은 빠짐) · CRM 1:1 차량 제시 모두(2026-10-19 결정: KOLON 사진 포함이 기본, 약관 제14조는 상업적 재사용 금지 — 차량 판매 목적 배포와는 무관). 번호판 가림이 '필수'(웹 설정 기본)면 가림이 확인되지 않은 사진은 시안에서 빠집니다. 낙찰가 · 시작가 원값 · 평가점은 시안에 들어가지 않습니다.";

const CSS = `${ADMIN_CSS}
.status { display:inline-block; padding:1px 8px; border-radius:9px; border:1px solid var(--line); font-size:13px; white-space:nowrap; }
.status.ready { color:var(--accent); border-color:var(--accent); } .status.released { color:var(--ok); border-color:var(--ok); }
.status.failed, .status.approve_failed { color:var(--err); border-color:var(--err); } .status.superseded { color:var(--muted); }
dl.facts { display:grid; grid-template-columns:max-content 1fr; gap:4px 12px; margin:0; } dl.facts dt { color:var(--muted); } dl.facts dd { margin:0; word-break:break-all; }
ol.steps { margin:0; padding-left:20px; } .warn { color:var(--err); }`;

function head(title: string): string {
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>CRM 관리 — ${esc(title)}</title>
<style>${CSS}</style>
</head>
<body>
<main>
<h1>CRM 관리 — ${esc(title)}</h1>`;
}
const FOOT = `<p class="muted">내부 매입 검토용 — 외부 공유 금지</p>
</main>
</body>
</html>
`;

const banner = (p: { message?: string | null; error?: string | null }): string =>
  p.error ? `<p class="banner err" role="alert">${esc(p.error)}</p>` : p.message ? `<p class="banner ok" role="status">${esc(p.message)}</p>` : "";

const statusChip = (s: DraftStatus): string => `<span class="status ${esc(s)}">${esc(STATUS_TEXT[s])}</span>`;

/** "차량 3 · 사진 18" from the draft counts, or "—". */
function countsText(d: WebDraftRow): string {
  const c = d.counts;
  if (typeof c.vehicles === "number") return `차량 ${c.vehicles} · 사진 ${c.photos ?? 0}`;
  if (c.received) return `자료 차량 ${c.received.vehicles} · 사진 ${c.received.photos}`;
  return "—";
}

/** The quiet limit when STUDIO has gone past it, else null. */
function silentLimit(d: WebDraftRow, now: Date, others: number): number | null {
  const limit = studioQuietLimitMs(d.status, others);
  return limit !== null && now.getTime() - Date.parse(d.updated_at) > limit ? limit : null;
}
/** An approval that never finished (the admin service restarted during the web call, a database error after it). */
export const stuckApproving = (d: WebDraftRow, now: Date): boolean => d.status === "approving" && now.getTime() - Date.parse(d.updated_at) >= APPROVING_STALE_MS;
const STUCK_TEXT = "이전 승인 시도가 끝나지 않았습니다 — 웹 관리 화면에서 배포 여부를 확인한 뒤 다시 승인하세요";
/** A superseded draft: the web keeps only the site's newest CRM draft for review and has deleted this one's preview. */
const SUPERSEDED_TEXT = "같은 사이트의 더 새 CRM 요청 시안이 이 시안을 대체했습니다 — 웹은 사이트마다 가장 나중에 등록된 CRM 시안만 승인받고, 대체된 시안의 미리보기는 지웠습니다. 목록에서 최신 시안을 승인하세요";
const SILENT_HINT = "STUDIO VM · 수집기 · MQ 를 확인하세요. CRM 쪽 처리 오류면 sudo g9crm status 의 handler_errors 가 늘고 알림은 MQ VM 의 crm.studio.dlq 에 있습니다(sudo g9mq status)";
/**
 * A customer's 1:1 page (STUDIO_REQUEST - crm_web_draft_links): g9-studio/1 has one target, the promo site, so its
 * approval replaces the public site's page and posts on every channel the web turned on (Catalogue-STUDIO
 * approveReviewed). Every page's address is the site's own (liveUrl), so the links already sent to customers show this
 * page from then on too - the CRM cannot change a link already sent (a per-request address needs STUDIO). The approver
 * checks a box for it (confirm_public); the CRM does not hand its WhatsApp post on as an ad (web/handoff.ts customer-page).
 * Kit 0.12.0: customer pages are off by default (STUDIO_CUSTOMER_PAGES - studio/settings.ts); while off, such a draft
 * shows the reason instead of the approval form and its approval is refused (409).
 */
export const CUSTOMER_PAGE_WARN =
  "고객 1:1 사진 페이지로 요청한 시안입니다 — 웹에는 사이트마다 운영 페이지가 하나뿐이고 사진 페이지의 주소는 모두 사이트 첫 주소 하나라, 승인하면 공개 홍보 사이트(g9-promo)와 앞서 다른 고객에게 보낸 사진 페이지 링크가 모두 다음 배포까지 이 차량들만 보여 주는 페이지로 바뀌고, 웹 설정에서 켜 둔 채널(Facebook · Instagram)에 바로 자동 게시됩니다(WhatsApp 게시는 CRM 이 광고로 보내지 않음). 앞서 배포한 사진 페이지의 링크는 더 보낼 수 없게 됩니다.";
export const CONFIRM_PUBLIC_LABEL = "공개 사이트와 앞서 보낸 사진 페이지 링크가 이 페이지로 바뀌고 켜 둔 채널에 자동 게시되는 것을 확인했습니다";
export const CONFIRM_PUBLIC_REQUIRED = "공개 사이트 교체 · 자동 게시 확인 체크가 필요합니다";
/** A customer's page whose draft holds no photo cannot be sent (messages/gates.ts PAGE_NO_PHOTOS): not approved either. */
export const NO_PHOTOS_REFUSED =
  "사진이 한 장도 없는 고객 사진 페이지는 승인하지 않습니다 — 고객에게 보낼 수 없습니다. 화면의 [사진 페이지 요청] 사진 정보에서 페이지에 들어갈 사진이 있는 차량으로 다시 요청하세요";
/**
 * A customer page of STUDIO 0.3.0 (draft.ready audience "customer", kit 0.12.4): its own address on the customer-pages
 * site, nothing posted, the public site untouched; the approver checks plates and VIN labels on the preview (masking
 * optional, owner 2026-10-19), and the page goes at the deal's end + keep days (or at STUDIO's own expiry before that).
 */
export const CUSTOMER_PAGE_NOTE =
  "고객 1:1 사진 페이지입니다(STUDIO 0.3.0) — 승인하면 고객 페이지 사이트의 이 고객 전용 주소(…/p/<번호>/) 하나에 배포되고, 공개 홍보 사이트와 다른 고객의 페이지는 바뀌지 않으며 Facebook · Instagram 에 게시되지 않습니다. 미리보기 페이지에서 번호판 · VIN 라벨이 보이지 않거나 가려 있는지 확인한 뒤 체크하세요(가림은 선택 — 2026-10-19 결정). 페이지는 거래가 끝나고 정한 날 수(sudo g9crm studio pages keep)가 지나면 CRM 이 지우고, 그 전에 STUDIO 의 보관 기간이 지나면 STUDIO 가 지웁니다.";
/**
 * Kit 0.12.11 (owner 2026-10-26 ① "VM 보관 + 로그인 토큰"): a customer page can also be approved on the dedicated address -
 * an approver's [사진 페이지 승인] with a recent Google sign-in, the STUDIO 승인키 registered on the VM. This form stays the
 * way to approve with the key typed, and the only one for public drafts.
 */
export const WEB_APPROVE_NOTE =
  "고객 사진 페이지는 전용 주소(g9-crm.web.app)의 [사진 페이지 승인]으로도 배포합니다 — 승인자가 Google 로그인(30분 안)과 번호판 · VIN 라벨 확인으로 승인하면 VM 에 등록한 STUDIO 승인키(sudo g9crm cred set studio-key)로 보냅니다. 공개 홍보 사이트 시안은 이 화면에서만 승인합니다.";
/** The customers a draft is for, in one line. */
const customersText = (cs: ReadonlyArray<{ customer_id: string; name: string | null }>): string => cs.map((c) => (c.name ? `${c.name} (${c.customer_id})` : c.customer_id)).join(" · ");

export interface WebDraftsPageInput {
  drafts: WebDraftRow[];
  csrf: string;
  canRequest: boolean;
  /** Sending switched off on purpose (WebDraftFlow.sendingOffText), shown instead of the form. */
  requestOff?: string | null;
  canApprove: boolean;
  /** STUDIO_CUSTOMER_PAGES (default off): customer photo pages - the screen's requests and their approval here. */
  customerPages?: boolean;
  now: Date;
  nav?: readonly NavLink[] | null;
  message?: string | null;
  error?: string | null;
  /** The request form as it was sent (shown again after an error). */
  draft?: { photo_prefix: string; stock_ids: string; reason: string; by: string } | null;
}

export function renderWebDrafts(p: WebDraftsPageInput): string {
  const f = p.draft ?? { photo_prefix: "", stock_ids: "", reason: "manual", by: "" };
  const rows =
    p.drafts
      .map(
        (d) =>
          `<tr><td class="nowrap">${esc(kst(d.created_at, p.now))}</td><td>${statusChip(d.status)}${d.removed_at ? ` <span class="muted">— 페이지 삭제됨 ${esc(kst(d.removed_at, p.now))}</span>` : ""}${silentLimit(d, p.now, othersInProgress(p.drafts, d.request_id, p.now)) !== null ? ' <span class="warn">STUDIO 응답 없음</span>' : ""}${stuckApproving(d, p.now) ? ' <span class="warn">승인 끝나지 않음 — 확인 필요</span>' : ""}</td><td class="nowrap">${esc(REASON_TEXT[d.reason])}</td><td>${esc(draftRefText(d.ref))}</td><td class="nowrap">${esc(countsText(d))}</td><td class="nowrap"><a href="${esc(draftHref(d.request_id))}">보기</a></td></tr>`,
      )
      .join("\n") || '<tr><td colspan="6" class="muted">아직 요청한 시안이 없습니다</td></tr>';
  const form = p.canRequest
    ? `<form method="post" action="${esc(WEB_DRAFT_PATHS.request)}">
    <input type="hidden" name="csrf" value="${esc(p.csrf)}">
    <label>사진 폴더 (수집기 버킷 경로, K Car · 오토벨 · KOLON 회차 폴더 — 예: photos/2026-10-06/글로비스_1135/ · 앞의 g9-g9auto-data/ 는 붙여도 됨)
      <input name="photo_prefix" maxlength="120" value="${esc(f.photo_prefix)}" placeholder="photos/2026-10-06/글로비스_1135/" autocomplete="off">
    </label>
    <label>또는 재고번호 (VIS 8자리, 쉼표 · 띄어쓰기로 ${MAX_STOCK_IDS}개까지)
      <input name="stock_ids" maxlength="600" value="${esc(f.stock_ids)}" autocomplete="off">
    </label>
    <div class="row">
      <label>사유
        <select name="reason">${REASONS.map((r) => `<option value="${esc(r)}"${r === f.reason ? " selected" : ""}>${esc(REASON_TEXT[r])}</option>`).join("")}</select>
      </label>
      <label>요청자 (필수)
        <input name="by" maxlength="80" required autocomplete="name" value="${esc(f.by)}">
      </label>
    </div>
    <button type="submit">시안 만들기 요청</button>
  </form>`
    : `<p class="banner err">${esc(p.requestOff ?? "MQ(/studio) 접속 정보가 없어 요청할 수 없습니다 — Cloud Shell 에서 bootstrap.sh 를 다시 실행하면 옮겨집니다(MQ VM 에 /studio 가 생긴 뒤).")}</p>`;
  return `${head("웹 시안")}
${adminNav(p.nav)}
<p class="muted">CRM 요청 → STUDIO 시안 생성 시작 → 수집기 자료 요청 → STUDIO 자료 수령 확인 → 시안 생성 완료(미리보기) → CRM 승인 · 배포 → MQ 알림. CRM 은 참조 값(사진 폴더 · 재고번호)만 보내고, 자료는 수집기가 STUDIO 에 직접 줍니다.</p>
<p class="muted">${esc(KOLON_NOTE)}</p>
${banner(p)}
<section class="card" aria-labelledby="req-h">
  <h2 id="req-h">시안 만들기 요청</h2>
  ${form}
</section>
<section class="card" aria-labelledby="list-h">
  <h2 id="list-h">요청한 시안</h2>
  <div class="table-wrap"><table>
    <thead><tr><th>요청 (KST)</th><th>상태</th><th>사유</th><th>참조 값</th><th>내용</th><th></th></tr></thead>
    <tbody>
${rows}
    </tbody>
  </table></div>
  ${p.canApprove ? "" : '<p class="muted">웹 함수 주소 · CRM_WEBHOOK_SECRET 이 없어 이 화면에서 승인할 수 없습니다 (sudo g9crm cred set web).</p>'}
  <p class="muted" data-customer-pages="${p.customerPages === true ? "on" : "off"}">${esc(p.customerPages === true ? "고객 사진 페이지: 켜짐 — 화면의 [사진 페이지 요청] 시안도 여기서 승인합니다(STUDIO 0.3.0 의 고객 페이지: 번호판 · VIN 라벨 확인 체크, 고객 전용 주소 · 거래 종료 뒤 삭제 / 그 전 STUDIO 의 시안: 공개 사이트 교체 · 자동 게시 확인 체크). 끄기: sudo g9crm studio pages off" : `고객 사진 페이지: 꺼짐(기본) — ${CUSTOMER_PAGES_APPROVE_OFF}`)}</p>
</section>
${FOOT}`;
}

export interface WebDraftDetailInput {
  draft: WebDraftRow;
  csrf: string;
  canApprove: boolean;
  now: Date;
  nav?: readonly NavLink[] | null;
  message?: string | null;
  error?: string | null;
  /** The approver e-mail as typed (shown again after an error; the key never is). */
  approverEmail?: string;
  /** Other drafts STUDIO is working on (othersInProgress): a draft waits for its turn behind them. */
  othersInProgress?: number;
  /** The customers the draft is a 1:1 page for (crm_web_draft_links); empty for an admin / CLI request. */
  customers?: ReadonlyArray<{ customer_id: string; name: string | null }>;
  /** STUDIO_CUSTOMER_PAGES (default off): a customer's draft is approved only while it is on. */
  customerPages?: boolean;
}

export function renderWebDraft(p: WebDraftDetailInput): string {
  const d = p.draft;
  const c = d.counts;
  const customers = p.customers ?? [];
  // a customer page of STUDIO 0.3.0 (kit 0.12.4): its own address, the plate check instead of the public-site box
  const page = d.audience === "customer";
  const noPhotos = customers.length > 0 && typeof c.photos === "number" && c.photos === 0;
  const pagesOff = customers.length > 0 && p.customerPages !== true;
  const expired = d.expire_time !== null && Date.parse(d.expire_time) < p.now.getTime();
  const stuck = stuckApproving(d, p.now);
  const others = p.othersInProgress ?? 0;
  const quiet = silentLimit(d, p.now, others);
  const queued = d.status === "started" && others > 0 && quiet === null ? ` <span class="muted">STUDIO 는 시안을 하나씩 만듭니다 — 진행 중인 다른 시안 ${others}건</span>` : "";
  const facts: Array<[string, string]> = [
    ["상태", `${statusChip(d.status)}${quiet !== null ? ` <span class="warn">STUDIO 가 ${Math.round(quiet / 60_000)}분 넘게 답하지 않았습니다 — ${esc(SILENT_HINT)}</span>` : queued}${stuck ? ` <span class="warn">${esc(STUCK_TEXT)}</span>` : ""}`],
    ["요청 번호", `<code>${esc(d.request_id)}</code>`],
    ["사유", esc(REASON_TEXT[d.reason])],
    ["참조 값", esc(draftRefText(d.ref))],
    ...(customers.length ? [["고객 사진 페이지", `${esc(customersText(customers))} <span class="warn">— 고객 1:1 페이지</span>`] as [string, string]] : []),
    ["요청자", esc(d.requested_by)],
    ["요청 시각", `${esc(kst(d.created_at, p.now))} KST`],
    [
      "MQ 요청",
      d.request_sent_at
        ? `보냄 (${esc(kst(d.request_sent_at, p.now))} KST)`
        : d.status !== "requested"
          ? "STUDIO 가 받음"
          : `<span class="warn">아직 보내지 못함 — g9-crm-studio 가 다시 보냄${d.last_error ? ` · ${esc(d.last_error)}` : ""}</span>`,
    ],
  ];
  if (c.received) facts.push(["받은 자료", `${c.received.ok ? "확인" : '<span class="warn">문제 있음</span>'} — 차량 ${c.received.vehicles} · 사진 ${c.received.photos} · 받지 못한 사진 ${c.received.missing}`]);
  if (d.status === "failed") facts.push(["실패", `<span class="warn">${esc(STAGE_TEXT[d.failure_stage ?? ""] ?? d.failure_stage ?? "?")} 단계 — <code>${esc(d.failure_code ?? "?")}</code></span>`]);
  if (d.status === "superseded") facts.push(["대체됨", `<span class="warn">${esc(SUPERSEDED_TEXT)}</span>`]);
  if (d.preview_url) {
    // a customer page (STUDIO 0.3.0): the approver reviews the page itself on the preview channel (previewPageUrl)
    const previewUrl = page && d.preview_page_url ? d.preview_page_url : d.preview_url;
    // a superseded draft's preview channel is gone (the web deleted it), and so is a released customer page's (one
    // address): the address without a link
    const gone = d.status === "superseded" || (page && d.status === "released");
    const preview = gone ? `${esc(previewUrl)} <span class="muted">(웹이 지움)</span>` : `<a href="${esc(previewUrl)}" target="_blank" rel="noopener noreferrer">${esc(previewUrl)}</a>`;
    facts.push([page ? "미리보기 (고객 페이지)" : "미리보기", `${preview}${expired && !gone ? ' <span class="warn">(기간 지남)</span>' : ""}`]);
    facts.push(["미리보기 만료", `${esc(kst(d.expire_time, p.now))} KST`]);
    facts.push(["시안", `차량 ${c.vehicles ?? 0} · 사진 ${c.photos ?? 0} · 뺀 사진: 번호판 가림 미확인 ${c.photosDropped?.plateMasking ?? 0} · 없음 ${c.photosDropped?.missing ?? 0}`]);
    facts.push(["웹 시안 · 버전", `<code>${esc(d.draft_id ?? "")}</code> · <code>${esc(d.version_name ?? "")}</code> · 설정 판 ${esc(d.config_version ?? "")}`]);
  }
  if (d.approve_error) facts.push(["마지막 승인 시도", `<span class="warn"><code>${esc(d.approve_error)}</code></span>`]);
  // kit 0.12.11: the dedicated address's [사진 페이지 승인] - who asked and what came of it (g9-crm-studio, the VM's key)
  if (d.approve_request_id) {
    const state = !d.approve_request_done_at ? "g9-crm-studio 가 VM 의 STUDIO 승인키로 승인하는 중" : d.approve_request_error ? `안 됨 — ${d.approve_request_error}` : "배포됨";
    facts.push([
      "전용 주소 승인 요청",
      `${esc(d.approve_requested_by ?? "")} · ${esc(kst(d.approve_requested_at, p.now))} KST · 번호판 · VIN 라벨 확인 · ${d.approve_request_error ? `<span class="warn">${esc(state)}</span>` : esc(state)}`,
    ]);
  }
  if (page && d.status !== "released" && d.page_url) facts.push(["고객 페이지 주소 (배포 뒤)", `<code>${esc(d.page_url)}</code>`]);
  if (d.status === "released" && page) {
    // kit 0.12.4: the customer page's own address, STUDIO's expiry and the CRM's removal at the deal's end
    const addr = d.page_url ?? d.live_url ?? "";
    facts.push([
      "고객 페이지",
      d.removed_at ? `${esc(addr)} <span class="warn">삭제됨 ${esc(kst(d.removed_at, p.now))} KST</span>` : `<a href="${esc(addr)}" target="_blank" rel="noopener noreferrer">${esc(addr)}</a>`,
    ]);
    if (d.page_expires_at) facts.push(["STUDIO 보관", `${esc(kst(d.page_expires_at, p.now))} KST 까지${Date.parse(d.page_expires_at) <= p.now.getTime() ? ' <span class="warn">(지남 — STUDIO 가 지움)</span>' : ""}`]);
    if (!d.removed_at) {
      facts.push([
        "삭제 예정",
        d.remove_at ? `${esc(kst(d.remove_at, p.now))} KST (거래 종료 + ${esc(d.remove_keep_days ?? "?")}일)` : '<span class="muted">거래가 끝나면(완료 · 취소, 진행 중인 거래 없음) 정한 날 수 뒤</span>',
      ]);
    }
    const note = removalNote(d.remove_error);
    if (note) facts.push([d.removed_at ? "삭제" : "마지막 삭제 시도", d.removed_at ? esc(note) : `<span class="warn">${esc(note)}</span>`]);
  }
  if (d.status === "released") {
    facts.push([page ? "배포 주소 (웹 답)" : "운영 페이지", `<a href="${esc(d.live_url ?? "")}" target="_blank" rel="noopener noreferrer">${esc(d.live_url ?? "")}</a>`]);
    facts.push(["승인", `${esc(d.approved_by ?? "")} · ${esc(kst(d.approved_at, p.now))} KST · <code>${esc(d.release_name ?? "")}</code>`]);
    facts.push(["MQ 배포 알림", d.released_sent_at ? `보냄 (${esc(kst(d.released_sent_at, p.now))} KST)` : `<span class="warn">아직 보내지 못함 — g9-crm-studio 가 다시 보냄${d.last_error ? ` · ${esc(d.last_error)}` : ""}</span>`]);
  }
  const steps = d.events.map((e) => `<li>${esc(EVENT_TEXT[e.type] ?? e.type)} — ${esc(kst(e.at, p.now))} KST</li>`).join("");
  // an "approving" row left for 5 minutes may be approved again (WebDraftRepository.claimApproval allows it)
  const canTry = d.status === "ready" || d.status === "approve_failed" || stuck;
  const approve = canTry && pagesOff
    ? `<section class="card"><p class="banner err" data-customer-pages-off>${esc(CUSTOMER_PAGES_APPROVE_OFF)}</p></section>`
    : canTry && noPhotos
    ? `<section class="card"><p class="banner err">${esc(NO_PHOTOS_REFUSED)}</p></section>`
    : canTry
    ? p.canApprove
      ? `<section class="card" aria-labelledby="ap-h">
  <h2 id="ap-h">승인 · 배포</h2>
  <p class="muted">${
    page
      ? "미리보기 페이지를 열어 확인한 뒤 승인하세요. 승인하면 웹이 이 버전을 그대로 고객 페이지 사이트의 이 고객 주소로 배포합니다(자동 게시 없음)."
      : "미리보기를 열어 확인한 뒤 승인하세요. 승인하면 웹이 이 버전을 그대로 운영 페이지로 배포하고, 켜 둔 채널(Facebook · Instagram, WhatsApp 은 CRM 발송 게이트로)에 자동 게시합니다."
  }${expired ? " 미리보기 기간이 지나 웹이 거절할 것입니다 — 새 시안을 요청하세요." : ""}</p>
  ${page ? `<p class="banner ok" data-customer-page-note>${esc(customers.length ? `${customersText(customers)}: ${CUSTOMER_PAGE_NOTE}` : CUSTOMER_PAGE_NOTE)}</p>` : customers.length ? `<p class="banner err" data-customer-page>${esc(`${customersText(customers)}: ${CUSTOMER_PAGE_WARN}`)}</p>` : ""}
  ${stuck ? `<p class="banner err">${esc(STUCK_TEXT)} — 이미 배포되었으면 웹이 409 not-review 로 거절합니다.</p>` : ""}
  <p class="muted">승인키는 웹(crmApproveDraft)에서만 확인됩니다 — CRM 은 이 한 번의 요청에만 쓰고 저장 · 기록하지 않습니다. 다섯 번 연속 틀리면 웹에서 잠깁니다.</p>
  ${page ? `<p class="muted" data-web-approve-note>${esc(WEB_APPROVE_NOTE)}</p>` : ""}
  <form method="post" action="${esc(`${draftHref(d.request_id)}/approve`)}" autocomplete="off">
    <input type="hidden" name="csrf" value="${esc(p.csrf)}">
    <div class="row">
      <label>승인자 이메일 (웹 관리 화면 멤버)
        <input name="approver_email" type="email" maxlength="200" required autocomplete="off" value="${esc(p.approverEmail ?? "")}">
      </label>
      <label>승인키
        <input name="approval_key" type="password" maxlength="200" required autocomplete="off">
      </label>
    </div>
    ${page ? `<label><input type="checkbox" name="plate_checked" value="1" required data-plate-check> ${esc(PLATE_CHECK_LABEL)}</label>` : customers.length ? `<label><input type="checkbox" name="confirm_public" value="1" required> ${esc(CONFIRM_PUBLIC_LABEL)}</label>` : ""}
    <button type="submit">승인하고 배포</button>
  </form>
</section>`
      : '<section class="card"><p class="banner err">웹 함수 주소 · CRM_WEBHOOK_SECRET 이 없어 승인할 수 없습니다 (sudo g9crm cred set web).</p></section>'
    : "";
  return `${head("웹 시안")}
${adminNav(p.nav)}<p><a href="${esc(WEB_DRAFT_PATHS.page)}">← 웹 시안 목록</a></p>
${banner(p)}
<section class="card" aria-labelledby="d-h">
  <h2 id="d-h">${esc(draftRefText(d.ref))}</h2>
  <dl class="facts">${facts.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join("")}</dl>
</section>
<section class="card" aria-labelledby="s-h">
  <h2 id="s-h">진행</h2>
  <ol class="steps">${steps || '<li class="muted">기록 없음</li>'}</ol>
</section>
${approve}
<p class="muted">${esc(KOLON_NOTE)}</p>
${FOOT}`;
}

/** The web draft routes as a handler: false when the request is not one of them. */
export function webDraftRoutes(
  flow: WebDraftFlow,
  csrf: string,
  nav: (current: string) => Promise<NavLink[]> = async () => [],
  now: () => Date = () => new Date(),
): (req: IncomingMessage, res: ServerResponse, url: URL) => Promise<boolean> {
  const list = async (res: ServerResponse, status: number, extra: Partial<WebDraftsPageInput> = {}) =>
    send(res, status, renderWebDrafts({ drafts: await flow.drafts.list(50), csrf, canRequest: flow.canRequest, requestOff: flow.sendingOffText, canApprove: flow.canApprove, customerPages: flow.customerPages, now: now(), nav: await nav(WEB_DRAFT_PATHS.page), ...extra }));
  const detail = async (res: ServerResponse, status: number, draft: WebDraftRow, extra: Partial<WebDraftDetailInput> = {}) => {
    const at = now();
    send(
      res,
      status,
      renderWebDraft({
        draft, csrf, canApprove: flow.canApprove, now: at, nav: await nav(WEB_DRAFT_PATHS.page), othersInProgress: othersInProgress(await flow.drafts.list(50), draft.request_id, at),
        customers: await flow.drafts.linksOf(draft.request_id), customerPages: flow.customerPages, ...extra,
      }),
    );
  };

  return async (req, res, url) => {
    const path = url.pathname;
    if (req.method === "GET" && path === WEB_DRAFT_PATHS.page) {
      await list(res, 200, { message: DONE[url.searchParams.get("done") ?? ""] ?? null });
      return true;
    }
    if (req.method === "POST" && path === WEB_DRAFT_PATHS.request) {
      const form = await readForm(req, MAX_FORM_BYTES);
      if (!form) {
        await list(res, 400, { error: "잘못된 요청입니다" });
        return true;
      }
      if (!safeEqual(form.get("csrf") ?? "", csrf)) {
        await list(res, 403, { error: "화면을 새로 고친 뒤 다시 시도해 주세요" });
        return true;
      }
      const sent = { photo_prefix: (form.get("photo_prefix") ?? "").trim(), stock_ids: (form.get("stock_ids") ?? "").trim(), reason: form.get("reason") ?? "manual", by: form.get("by") ?? "" };
      const ref = sent.photo_prefix && !sent.stock_ids ? { photoPrefix: photoPrefixInput(sent.photo_prefix) } : !sent.photo_prefix && sent.stock_ids ? { stockIds: splitStockIds(sent.stock_ids) } : {};
      try {
        const r = await flow.request({ reason: sent.reason, ref, requestedBy: sent.by });
        send(res, 303, "", "text/plain; charset=utf-8", { Location: `${draftHref(r.row.request_id)}?done=${r.sent ? "requested" : "queued"}` });
      } catch (err) {
        if (!(err instanceof DraftInputError)) throw err;
        await list(res, 400, { error: err.message, draft: sent });
      }
      return true;
    }
    const m = req.method === "GET" ? DETAIL_RE.exec(path) : null;
    if (m) {
      const draft = await flow.drafts.get(m[1]!);
      if (!draft) {
        await list(res, 404, { error: "그런 시안 요청이 없습니다" });
        return true;
      }
      const done = url.searchParams.get("done") ?? "";
      await detail(res, 200, draft, { message: (draft.audience === "customer" ? DONE_PAGE[done] : undefined) ?? DONE[done] ?? null });
      return true;
    }
    const a = req.method === "POST" ? APPROVE_RE.exec(path) : null;
    if (a) {
      const id = a[1]!;
      const form = await readForm(req, MAX_FORM_BYTES);
      const draft = await flow.drafts.get(id);
      if (!draft) {
        await list(res, 404, { error: "그런 시안 요청이 없습니다" });
        return true;
      }
      if (!form) {
        await detail(res, 400, draft, { error: "잘못된 요청입니다" });
        return true;
      }
      const approverEmail = (form.get("approver_email") ?? "").trim();
      if (!safeEqual(form.get("csrf") ?? "", csrf)) {
        await detail(res, 403, draft, { error: "화면을 새로 고친 뒤 다시 시도해 주세요", approverEmail });
        return true;
      }
      // a customer's 1:1 page: only while customer pages are on (STUDIO_CUSTOMER_PAGES), never without a photo (it could
      // not be sent), and only with its box checked - the plate · VIN label check for a customer page of STUDIO 0.3.0
      // (kit 0.12.4), the public-site box for a customer's draft STUDIO built before 0.3.0 (it goes to the promo site)
      const page = draft.audience === "customer";
      const plateChecked = form.get("plate_checked") === "1";
      if ((await flow.drafts.linksOf(id)).length) {
        if (!flow.customerPages) {
          await detail(res, 409, draft, { error: CUSTOMER_PAGES_APPROVE_OFF, approverEmail });
          return true;
        }
        if (typeof draft.counts.photos === "number" && draft.counts.photos === 0) {
          await detail(res, 409, draft, { error: NO_PHOTOS_REFUSED, approverEmail });
          return true;
        }
        if (!page && form.get("confirm_public") !== "1") {
          await detail(res, 400, draft, { error: CONFIRM_PUBLIC_REQUIRED, approverEmail });
          return true;
        }
      }
      if (page && !plateChecked) {
        await detail(res, 400, draft, { error: PLATE_CHECK_REQUIRED, approverEmail });
        return true;
      }
      const out = await flow.approve(id, { approverEmail, approvalKey: form.get("approval_key") ?? "", ...(page ? { plateChecked } : {}) });
      if (out.ok) {
        const done = `released${out.result.already ? "-already" : ""}${out.releasedSent ? "" : "-unsent"}`;
        send(res, 303, "", "text/plain; charset=utf-8", { Location: `${draftHref(id)}?done=${done}` });
        return true;
      }
      const row = out.row ?? draft;
      if (out.refusal === "web") {
        const r = out.result;
        await detail(res, r.kind === "refused" ? r.status : 502, row, { error: approveResultText(r), approverEmail });
      } else if (out.refusal === "input") await detail(res, 400, row, { error: out.message, approverEmail });
      else if (out.refusal === "busy") await detail(res, 409, row, { error: "다른 화면에서 이 시안을 승인하는 중입니다 — 잠시 뒤 새로 고치세요", approverEmail });
      else await detail(res, 409, row, { error: `승인할 수 있는 상태가 아닙니다 (${STATUS_TEXT[row.status]})`, approverEmail });
      return true;
    }
    return false;
  };
}
