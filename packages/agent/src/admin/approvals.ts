/**
 * 발송 승인 (PRD Q24): METHOD 3 dispatch plans wait here until a person approves them.
 * Approving enqueues the claim-check outbox message; the channel adapter then sends the
 * auction-lot information (and photos, once the adapters attach them). Rejecting sends nothing.
 * A Telegram dispatch (kit 0.10.0) is sent from the company account by the tg-user service once
 * approved - only while TG_SEND_ENABLED is true (v6/approvals.ts): its card says which, and
 * approving it while sending is off answers with the refusal.
 * Kit 0.12.0: a draft's card says which boilerplate type it was made from (정형 문구 type@version,
 * purpose, language, edited, "ERP 마감 <date> 기준"), [최초 연락] when the company has never been in
 * touch with the customer, its STUDIO page link, and - when the text carries G9's seller account -
 * an extra checkbox "입금 계좌 = G9 계좌 확인" without which the approval is refused (the draft
 * gates, messages/gates.ts, run again on approval), with the ERP seller account's bank and last four
 * digits and, for 7 days after it changed between two ERP imports, the change in red (when, and the
 * old last four digits). The STUDIO approval key stays on the 웹 시안 page (./web-drafts.ts).
 * Kit 0.12.11 (Q178 가): an approved Telegram message waits its cancel window (CRM_SEND_DELAY_SECONDS) before the tg-user
 * sender takes it - 최근 결정 shows where each send is (보낼 차례 · 보내는 중 · 보냄 · 보내지 못함) and, while it waits,
 * [보내기 취소] (who cancels, as the approver's name); a decision made by the dedicated address's [보내기] says
 * "바로 보내기 — 전용 주소 로그인". Kit 0.12.11 review: [보내기 취소] only inside the window - not once it is over or the
 * sender tried the send (storage/repository.ts cancelWindowEnd; DispatchApprovals.cancel refuses those the same way).
 * Same guards as the rest of the admin screen (the caller checks the Host header; every
 * form carries the CSRF token).
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { SpecQuery, VehicleDetails, VIS_RE, type SearchMode, type Vehicle } from "@crm/contracts";
import { detailsLine, vehicleDetails } from "../message.js";
import { digitsLast4, readSeller } from "../erp/buyers.js";
import { DraftGateError, firstContacts } from "../messages/gates.js";
import { PURPOSE_KO, type TemplatePurpose } from "../messages/templates.js";
import { cancelWindowEnd, CrmRepository, DispatchStateError, type DispatchRow } from "../storage/repository.js";
import { ConsentWithdrawnError, SEND_NOW_NOTE, SendCancelError, SendUnavailableError, TG_SEND_REFUSED, WEB_RELEASE_SOURCE, type DispatchApprovals } from "../v6/approvals.js";
import { nodeTitle, storedPickGroup, type PickGroup } from "../v6/groups.js";
import { lotKeyHouse, parseLotKey, specText } from "../v6/lots.js";
import { modeText } from "../v6/targeting.js";
import { readForm, safeEqual, send } from "./http.js";
import { ADMIN_CSS, adminNav, esc, type NavLink } from "./page.js";

const MAX_FORM_BYTES = 4096;
const DONE: Readonly<Record<string, string>> = {
  approved: "승인했습니다 — 발송 대기열에 넣었습니다",
  rejected: "반려했습니다 — 보내지 않습니다",
  cancelled: "보내기를 취소했습니다 — 보내지 않습니다",
};
/** Where the tg-user sender is with an approved Telegram message (kit 0.12.11 - 최근 결정). */
const SEND_STATE_KO: Readonly<Record<string, string>> = { queued: "보낼 차례", sending: "보내는 중", sent: "보냄", failed: "보내지 못함" };

/** The send columns of a decided dispatch (crm_dispatches - the tg-user sender writes them). */
export interface DecidedSend {
  send_state: string | null;
  /** next_send_at: a queued one's time the sender may take it (the end of its cancel window, or a retry's time). */
  send_at: string | null;
  send_error: string | null;
  /** Kit 0.12.11 review: the end of its cancel window while it may be cancelled (cancelWindowEnd); null otherwise. */
  cancel_until: string | null;
}

export interface ApprovalPaths {
  page: string;
  post: string;
  back?: { href: string; label: string };
}

export const APPROVAL_PATHS: ApprovalPaths = { page: "/approvals", post: "/approvals/decide", back: { href: "/", label: "관리 화면" } };

const list = (xs: unknown): string[] => (Array.isArray(xs) ? xs.map(String) : []);
const record = (x: unknown): Record<string, unknown> | null => (x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : null);
/** The dispatch's channel by name (the stored value for any other channel). */
const CHANNEL_NAME: Readonly<Record<string, string>> = { whatsapp: "WhatsApp", telegram: "Telegram" };
const channelOf = (d: DispatchRow): string => (typeof d.channel === "string" ? d.channel.trim().toLowerCase() : "");
const channelText = (d: DispatchRow): string => (Object.hasOwn(CHANNEL_NAME, channelOf(d)) ? CHANNEL_NAME[channelOf(d)]! : String(d.channel ?? "-"));

/**
 * What the approval card shows beside the body, read from the stored searches (the targeting result of the
 * dispatch's inquiry) and the stored lots - internal, never sent.
 */
export interface ApprovalContext {
  /** inquiry_id -> its stored searches, oldest first. */
  searches: ReadonlyMap<string, ReadonlyArray<Record<string, unknown>>>;
  /** vehicle_id (= lot_key) -> the stored lot. */
  lots: ReadonlyMap<string, Vehicle>;
  /** Kit 0.12.0: the recipients the company has never been in touch with ([최초 연락], messages/gates.ts). */
  firstContacts?: ReadonlySet<string>;
  /** Kit 0.12.0: G9's seller account as the ERP holds it now (last four digits, the last change) - for the account cards. */
  seller?: DraftSellerInfo | null;
  /** When the context was read (a recent account change is marked). */
  now?: Date;
}

/** What an account card shows of G9's seller account: never more than the last four digits. */
export interface DraftSellerInfo {
  bank: string | null;
  account_last4: string | null;
  /** When the account last changed between two ERP imports (null: never). */
  changed_at: string | null;
  previous_last4: string | null;
}

/** A seller account change is marked on the account cards this long (as erp/drive-cli.ts SELLER_CHANGE_SHOWN_MS). */
export const SELLER_CHANGE_MARKED_MS = 7 * 86_400_000;

/**
 * The context of the pending dispatches: the searches of their inquiries and their lots (no migration - stored JSON),
 * the drafts' first contacts and - when a draft carries G9's account - the seller account as the ERP holds it now.
 */
export async function approvalContext(repo: CrmRepository, pending: readonly DispatchRow[], now: Date = new Date()): Promise<ApprovalContext> {
  const inquiries = [...new Set(pending.map((d) => d.inquiry_id).filter((x): x is string => typeof x === "string"))];
  const searches = new Map(await Promise.all(inquiries.map(async (id) => [id, await repo.listSearches(id)] as const)));
  const lots = await repo.getLots([...new Set(pending.flatMap((d) => list(d.lot_keys)))]);
  const first = await firstContacts(repo.db, pending.filter((d) => d.kind === "draft").flatMap((d) => list(d.recipient_ids)));
  const s = pending.some((d) => d.kind === "draft" && d.account_included === true) ? await readSeller(repo.db) : null;
  const seller = s ? { bank: s.bank, account_last4: s.account_digits ? digitsLast4(s.account_digits) : null, changed_at: s.changed_at, previous_last4: s.previous_last4 || null } : null;
  return { searches, lots: new Map(lots.map((v) => [v.vehicle_id, v])), firstContacts: first, seller, now };
}

/**
 * The account card's line on G9's seller account: "ERP 판매자 계좌 <bank> …1234", and for 7 days after the account
 * changed between two ERP imports a warning with the time and the old last four digits (a changed account is how a
 * payment is diverted - Q103). Null without a seller row.
 */
export function sellerNote(seller: DraftSellerInfo | null | undefined, now: Date): string | null {
  if (!seller) return null;
  if (!seller.account_last4) return "ERP 판매자 계좌 없음 — 계좌가 든 글은 승인할 수 없습니다";
  const base = `ERP 판매자 계좌 ${seller.bank ?? ""} …${seller.account_last4}`.replace(/\s+/gu, " ");
  const at = seller.changed_at ? Date.parse(seller.changed_at) : NaN;
  if (Number.isNaN(at) || now.getTime() - at >= SELLER_CHANGE_MARKED_MS) return base;
  const kst = new Date(at + 9 * 3_600_000).toISOString().slice(0, 16).replace("T", " ");
  return `${base} — 최근 바뀜 ${kst} KST${seller.previous_last4 ? ` (이전 …${seller.previous_last4})` : ""}: ERP 판매자 정보를 바꾼 사람에게 확인한 뒤 승인하세요`;
}

/** What a draft's card shows of its boilerplate type (data.template, kit 0.12.0); null for a typed message. */
export interface DraftTemplateInfo {
  type_id: string;
  version: number;
  name_ko: string;
  lang: string;
  purpose: string;
  edited: boolean;
  erp_close_date: string | null;
}

export function draftTemplate(d: Record<string, unknown>): DraftTemplateInfo | null {
  const t = record(d.template);
  if (!t || typeof t.type_id !== "string" || typeof t.version !== "number") return null;
  return {
    type_id: t.type_id,
    version: t.version,
    name_ko: typeof t.name_ko === "string" ? t.name_ko : typeof d.subject === "string" ? d.subject : t.type_id,
    lang: typeof t.lang === "string" ? t.lang : "",
    purpose: typeof t.purpose === "string" ? t.purpose : "",
    edited: t.edited === true,
    erp_close_date: typeof t.erp_close_date === "string" ? t.erp_close_date : null,
  };
}

/** A draft's STUDIO page link (data.web_page): its live address; null otherwise. */
export function draftWebPage(d: Record<string, unknown>): { live_url: string } | null {
  const p = record(d.web_page);
  return p && typeof p.live_url === "string" ? { live_url: p.live_url } : null;
}

/** "정형 문구 T05 v1 · 입금 확인 · 서비스 · EN · 고친 문구 · ERP 마감 2026-10-15 기준". */
export function templateLine(t: DraftTemplateInfo): string {
  const purpose = Object.hasOwn(PURPOSE_KO, t.purpose) ? PURPOSE_KO[t.purpose as TemplatePurpose] : t.purpose;
  return [`정형 문구 ${t.type_id} v${t.version}`, t.name_ko, purpose, t.lang.toUpperCase(), t.edited ? "고친 문구" : null, t.erp_close_date ? `ERP 마감 ${t.erp_close_date} 기준` : null]
    .filter(Boolean)
    .join(" · ");
}

export const FIRST_CONTACT_NOTE = "[최초 연락] 이 고객과 주고받은 메시지 · 보낸 발송이 없습니다 — 처음 보내는 상대입니다";
export const ACCOUNT_NOTE = "입금 계좌 포함 — 본문의 계좌가 ERP 판매자 계좌(G9)와 같은지 확인한 뒤 승인하세요 ('입금 계좌 = G9 계좌 확인' 체크 필요)";

/**
 * The lines above a draft's body (the admin card and the screen's card through the bridge): who wrote it, the type it
 * was made from, its page link, [최초 연락] and the account warning.
 */
export function draftNotes(d: DispatchRow, ctx?: ApprovalContext | null, opts: { by?: boolean } = {}): string[] {
  const by = opts.by && typeof d.drafted_by === "string" ? ` (${d.drafted_by})` : "";
  const t = draftTemplate(d);
  const page = draftWebPage(d);
  const first = list(d.recipient_ids).some((id) => ctx?.firstContacts?.has(id));
  const seller = d.account_included === true ? sellerNote(ctx?.seller, ctx?.now ?? new Date()) : null;
  return [
    t ? `${templateLine(t)} — 담당자가 고른 정형 문구${by}` : `담당자가 CRM 화면에서 쓴 메시지 — 차량 · 사진 없음${by}`,
    ...(page ? [`사진 페이지: ${page.live_url} (STUDIO 에서 배포한 페이지 — 주소만 보냄)`] : []),
    ...(first ? [FIRST_CONTACT_NOTE] : []),
    ...(d.account_included === true ? [ACCOUNT_NOTE] : []),
    ...(seller ? [seller] : []),
  ];
}

/** The search a dispatch came from: the newest stored search of its inquiry whose picks hold all of its lots. */
function searchOf(d: DispatchRow, ctx: ApprovalContext | null | undefined): Record<string, unknown> | null {
  const keys = list(d.lot_keys);
  const all = typeof d.inquiry_id === "string" ? ctx?.searches.get(d.inquiry_id) ?? [] : [];
  for (const s of [...all].reverse()) {
    const picked = new Set((Array.isArray(s.lots) ? s.lots : []).map((l) => String(record(l)?.lot_key ?? "")));
    if (keys.every((k) => picked.has(k))) return s;
  }
  return null;
}

const chips = (xs: readonly string[], cls = ""): string => xs.map((x) => `<span class="chip${cls}">${esc(x)}</span>`).join("");

/** One lot of a dispatch as the approval card's internal table lists it (internal, never sent). */
export interface ApprovalRow {
  /** The number of the lot in the customer body (1-based). */
  no: number;
  lot_key: string;
  /** VIS (VIN 10-17, Q34); null without a VIN or when the stored value is no VIS. */
  vis: string | null;
  group: PickGroup | null;
  /** 차종·세대 as the card prints it (nodeTitle); null without a group. */
  group_title: string | null;
  /** The group was recomputed by the CRM (no AAA group on the lot). */
  group_recomputed: boolean;
  sub_label: string | null;
  /** Internal cluster names, with the customer label when the owner set one. */
  clusters: string[];
  /** "K Car · 1004회 · 2001" (auction house, round, entry); "" when the key tells nothing. */
  house: string;
  auction_date: string | null;
  /** The 9 details on one line (Korean); null without details. */
  details_line: string | null;
  judgment: string | null;
  /** Requested keys the lot's values could not confirm ("미확인: …"). */
  unknown: string[];
  /** The other check results. */
  reasons: string[];
}

/** A dispatch the web release hand-off planned (web/handoff.ts, PRD §3 D26): no inquiry, no lots - a page address. */
export function isWebRelease(d: Record<string, unknown>): boolean {
  return d.source === WEB_RELEASE_SOURCE;
}

/**
 * What the approval card says about a web release dispatch (the admin screen and the Apps Script card through the
 * bridge's notes): where it came from, how it is approved, what still stops it from being sent.
 */
export function webReleaseNotes(d: Record<string, unknown>): string[] {
  const s = (v: unknown): string => (typeof v === "string" ? v : "");
  const caption = s(d.web_caption);
  return [
    `웹 게시 인계 — 사이트 ${s(d.site_id) || "?"} · 릴리스 ${s(d.release_id) || "—"} · 게시 ${s(d.post_id) || "?"} (웹 승인키로 공개된 페이지, 문의 없음)`,
    `페이지: ${s(d.url)}`,
    d.approval === "web-key"
      ? "승인 방식: 웹 승인키(web-key) — 승인키 승인을 발송 승인으로 봄(소유자 결정 2026-10-11). 수신 동의는 다시 확인함"
      : "승인 방식: CRM 승인(crm) — 사람이 이 화면에서 승인",
    "받는 사람: WhatsApp 광고 수신 동의(가장 최근 기록이 동의)인 고객만 · 승인할 때 동의를 다시 확인",
    "발송: WhatsApp 마케팅 템플릿 필요 — 발송기 · 템플릿 · 결제 수단이 생기기 전에는 승인해도 보내지 않음(WA_SEND_ENABLED=false)",
    ...(caption ? [`웹 게시 문구(참고 — 고객 메시지에는 넣지 않음): ${caption}`] : []),
  ];
}

/** The internal rows of one dispatch and the lines above them (search mode, requested spec, missing search). */
export interface ApprovalRows {
  mode: SearchMode | null;
  head: string[];
  rows: ApprovalRow[];
}

/**
 * The structured internal table of one dispatch (the admin card and the cloud bridge read the same rows): one row
 * per lot in the body's numbering, from the stored search of its inquiry and the stored lots.
 */
export function approvalRows(d: DispatchRow, ctx: ApprovalContext | null | undefined): ApprovalRows {
  if (isWebRelease(d)) return { mode: null, head: webReleaseNotes(d), rows: [] };
  const search = searchOf(d, ctx);
  const picks = new Map((Array.isArray(search?.lots) ? search.lots : []).map((l) => [String(record(l)?.lot_key ?? ""), record(l)!] as const));
  const request = record(search?.request);
  const spec = SpecQuery.safeParse(request?.spec);
  const mode = typeof search?.mode === "string" ? (search.mode as SearchMode) : null;
  const basis = search?.anything_basis === "preference" || search?.anything_basis === "group" || search?.anything_basis === "random" ? search.anything_basis : null;
  const rows = list(d.lot_keys).map((key, i): ApprovalRow => {
    const pick = picks.get(key) ?? null;
    const lot = ctx?.lots.get(key) ?? null;
    const g = record(pick?.group);
    const group: PickGroup | null = g && typeof g.node_key === "string" ? (g as unknown as PickGroup) : lot?.group ? storedPickGroup(lot.group) : null;
    const parsed = VehicleDetails.safeParse(pick?.details);
    const details = parsed.success ? parsed.data : lot ? vehicleDetails(lot) : null;
    const vis = [pick?.vis, lot?.vis].find((x): x is string => typeof x === "string" && VIS_RE.test(x)) ?? null;
    const place = parseLotKey(key);
    const house = [lotKeyHouse(key) ?? lot?.auction_house, place.round ? `${place.round.replace(/^R(?=\d)/, "")}회` : null, place.entry_no ?? lot?.lot_no].filter(Boolean).join(" · ");
    const reasons = list(pick?.reasons);
    return {
      no: i + 1,
      lot_key: key,
      vis,
      group,
      group_title: group ? nodeTitle(group) : null,
      group_recomputed: group?.source === "crm-recompute",
      sub_label: group?.sub_label ?? null,
      clusters: (group?.clusters ?? []).map((c) => `${c.name || `#${c.id}`}${c.customer_label ? ` (고객 표시: ${c.customer_label})` : ""}`),
      house,
      auction_date: lot?.auction_date ?? null,
      details_line: details ? detailsLine({ details, vehicle: lot, group }, true).join(" · ") : null,
      judgment: typeof pick?.judgment === "string" ? pick.judgment : null,
      unknown: reasons.filter((r) => r.startsWith("미확인")),
      reasons: reasons.filter((r) => !r.startsWith("미확인")),
    };
  });
  const head = [
    mode ? `검색 방식: ${modeText({ mode, anything_basis: basis })}` : null,
    mode === "spec" && spec.success ? `요청 제원: ${specText(spec.data)}` : null,
    ...(d.kind === "draft" ? draftNotes(d, ctx) : [search ? null : "이 발송의 검색 기록이 없어 출품 키와 저장된 차량만 보여 줍니다."]),
  ].filter((x): x is string => x !== null);
  return { mode, head, rows };
}

/**
 * The internal table of one dispatch, one row per lot in the body's numbering: the VIS (the vehicle identifier, Q34;
 * "—" without a VIN), 차종·세대 / 하위군 / cluster names, the auction house, round and entry from the lot key, the
 * auction date, the 9 details and the requested-key results (판정, 미확인), with the requested spec above it in spec mode.
 */
export function internalTable(d: DispatchRow, ctx: ApprovalContext | null | undefined): string {
  if (isWebRelease(d)) {
    return `<details class="internal" open><summary>내부 확인 — 고객에게 보내지 않음 (웹 게시 인계)</summary>
  ${webReleaseNotes(d).map((t) => `<p class="muted">${esc(t)}</p>`).join("\n  ")}
  </details>`;
  }
  const { mode, head, rows } = approvalRows(d, ctx);
  const cells = rows.map(
    (r) =>
      `<tr><td class="r">${r.no}</td><td class="nowrap">${r.vis ? `<code>${esc(r.vis)}</code>` : "—"}</td><td>${r.group_title !== null ? `${esc(r.group_title)}${r.group_recomputed ? ' <span class="muted">(CRM 재계산)</span>' : ""}` : "—"}</td><td>${esc(r.sub_label ?? "—")}</td><td>${chips(r.clusters) || "—"}</td><td class="nowrap">${esc(r.house || "—")}</td><td class="nowrap">${esc(r.auction_date ?? "—")}</td><td>${esc(r.details_line ?? "—")}</td><td>${r.judgment !== null ? chips([`판정 ${r.judgment}`]) : ""}${chips(r.unknown, " w")}${chips(r.reasons)}</td></tr>`,
  );
  return `<details class="internal" open><summary>내부 확인 — 고객에게 보내지 않음 (VIS · 차종·세대 · 하위군 · 클러스터 · 경매장·회차·출품번호 · 경매일 · 요청 조건)</summary>
  ${head.map((t) => `<p class="muted">${esc(t)}</p>`).join("\n  ")}
  <div class="table-wrap"><table><thead><tr><th class="r">#</th><th>VIS (차량 식별키)</th><th>차종·세대</th><th>하위군</th><th>클러스터 (내부 이름)</th><th>경매장 · 회차 · 출품번호</th><th>경매일</th><th>차량 제원${mode === "spec" ? " (요청 제원과 비교)" : ""}</th><th>요청 조건 · 판정 · 미확인</th></tr></thead><tbody>
  ${cells.join("\n  ")}
  </tbody></table></div>
  <p class="muted"># = 고객 메시지의 번호. VIS = VIN 10~17자리(차량 식별키, VIN 이 없으면 —). 자사 재고(낙찰·매입)만 고객 메시지에 재고번호로 VIS 가 나가고, 경매 전 출품의 VIS 는 나가지 않습니다. 클러스터 이름·경매장·출품번호·경매일·판정은 이 화면에만 있고 고객 메시지에는 들어가지 않습니다.</p>
  </details>`;
}

/**
 * The Telegram line of a card: sent from the company account once approved - kit 0.12.11: after the cancel window
 * (`delay` s, [보내기 취소] in 최근 결정 until then) - or why it cannot be approved now.
 */
const telegramNote = (telegramSend: boolean, delay = 0): string =>
  telegramSend
    ? `<p class="banner ok" role="note">승인하면 회사 Telegram 계정에서 이 내용 그대로 보냅니다 (Telegram 발송기가 차례로 보냄${delay > 0 ? ` — 승인 뒤 ${delay}초 동안은 아래 최근 결정에서 [보내기 취소]` : ""})</p>`
    : `<p class="banner err" role="note">${esc(TG_SEND_REFUSED)} — 켜기 전에는 승인할 수 없습니다(반려는 됩니다)</p>`;

function card(d: DispatchRow, csrf: string, post: string, ctx?: ApprovalContext | null, telegramSend = false, sendDelay = 0): string {
  const recipients = list(d.recipient_ids);
  const lots = list(d.lot_keys);
  const web = isWebRelease(d);
  const facts = web
    ? `채널 ${esc(channelText(d))} · 웹 게시 인계 · 언어 ${esc(String(d.language ?? "en"))} · 받는 사람 ${recipients.length}명 (<code>${esc(recipients.join(", "))}</code>)`
    : `채널 ${esc(channelText(d))} · 견적 통화 ${esc(String(d.currency ?? "KRW"))} · 받는 사람 ${recipients.length}명 (<code>${esc(recipients.join(", "))}</code>) · 차량 ${lots.length}대`;
  // a draft (kit 0.12.0): its type, [최초 연락], its page link; G9's account needs the extra checkbox
  const draft = d.kind === "draft";
  const t = draft ? draftTemplate(d) : null;
  const page = draft ? draftWebPage(d) : null;
  const first = draft && recipients.some((id) => ctx?.firstContacts?.has(id));
  const account = draft && d.account_included === true;
  const accountSeller = account ? sellerNote(ctx?.seller, ctx?.now ?? new Date()) : null;
  const marks = draft
    ? `<p class="muted">${[
        esc(t ? templateLine(t) : "직접 작성"),
        first ? '<span class="chip w">[최초 연락]</span>' : "",
        page ? `사진 페이지 <a href="${esc(page.live_url)}" target="_blank" rel="noopener noreferrer">${esc(page.live_url)}</a>` : "",
      ].filter(Boolean).join(" · ")}</p>`
    : "";
  return `<section class="card">
  <h2>${esc(String(d.subject ?? d.dispatch_id))}</h2>
  <p class="muted"><code>${esc(d.dispatch_id)}</code> · ${esc(String(d.created_at ?? "").slice(0, 16).replace("T", " "))} UTC · ${facts}</p>
  ${marks}
  ${channelOf(d) === "telegram" ? telegramNote(telegramSend, sendDelay) : ""}
  ${account ? `<p class="banner err" role="note">${esc(ACCOUNT_NOTE)}${accountSeller ? `<br>${esc(accountSeller)}` : ""}</p>` : ""}
  <pre>${esc(String(d.body ?? ""))}</pre>
  ${internalTable(d, ctx)}
  ${web ? '<p class="muted">사진 · 가격 없음: 페이지 제목과 주소만 보냅니다.</p>' : `<p class="muted">사진: 승인한 뒤 채널 어댑터가 경매장 사진을 붙여 보낼 수 있습니다(차량번호 가림 확인). 차량: <code>${esc(lots.join(", "))}</code></p>`}
  <form method="post" action="${esc(post)}">
    <input type="hidden" name="csrf" value="${esc(csrf)}">
    <input type="hidden" name="dispatch_id" value="${esc(d.dispatch_id)}">
    <div class="row">
      <label>승인자 (필수)
        <input name="by" maxlength="80" required autocomplete="name">
      </label>
      <label>메모
        <input name="note" maxlength="200">
      </label>
    </div>
    ${account ? '<div class="row"><label><input type="checkbox" name="confirm_account" value="1"> 입금 계좌 = G9 계좌 확인 (승인에 필수)</label></div>' : ""}
    <div class="row">
      <button type="submit" name="decision" value="approve">승인 — 보내기</button>
      <button type="submit" name="decision" value="reject" class="sec">반려</button>
    </div>
  </form>
</section>`;
}

/**
 * 최근 결정's 발송 cell (kit 0.12.11): where the sender is with an approved Telegram message; while it is queued, when it
 * may go and - kit 0.12.11 review: inside its cancel window only (cancel_until) - [보내기 취소] (a small form: who
 * cancels, as the approver's name).
 */
function sendCell(d: DispatchRow, s: DecidedSend | undefined, csrf: string, post: string, now: Date): string {
  const state = s?.send_state ?? "";
  if (d.status !== "approved" || !Object.hasOwn(SEND_STATE_KO, state)) return "";
  if (state === "failed") return esc(`${SEND_STATE_KO.failed}: ${s?.send_error ?? "알 수 없는 오류"}`);
  if (state !== "queued") return esc(SEND_STATE_KO[state]!);
  const at = s?.send_at ? Date.parse(s.send_at) : NaN;
  const wait = Number.isNaN(at) || at <= now.getTime() ? "" : ` (${Math.ceil((at - now.getTime()) / 1000)}초 뒤 ${new Date(at).toISOString().slice(11, 19)} UTC)`;
  const until = s?.cancel_until ? Date.parse(s.cancel_until) : NaN;
  if (Number.isNaN(until) || until <= now.getTime()) return esc(SEND_STATE_KO.queued + wait);
  return `${esc(SEND_STATE_KO.queued + wait)}
    <form method="post" action="${esc(post)}" class="row">
      <input type="hidden" name="csrf" value="${esc(csrf)}">
      <input type="hidden" name="dispatch_id" value="${esc(d.dispatch_id)}">
      <input name="by" maxlength="80" required autocomplete="name" placeholder="취소하는 사람" aria-label="취소하는 사람">
      <button type="submit" name="decision" value="cancel" class="sec">보내기 취소</button>
    </form>`;
}

export function renderApprovals(p: {
  pending: DispatchRow[]; decided: DispatchRow[]; csrf: string; paths: ApprovalPaths; message?: string | null; error?: string | null; nav?: readonly NavLink[] | null; context?: ApprovalContext | null;
  /** TG_SEND_ENABLED of this VM (the Telegram cards' line). */
  telegramSend?: boolean;
  /** Kit 0.12.11: CRM_SEND_DELAY_SECONDS of this VM (the Telegram cards' line). */
  sendDelaySeconds?: number;
  /** Kit 0.12.11: the send columns of the decided dispatches (dispatch_id -> where the sender is). */
  sends?: ReadonlyMap<string, DecidedSend>;
  now?: Date;
}): string {
  let banner = "";
  if (p.message) banner = `<p class="banner ok" role="status">${esc(p.message)}</p>`;
  if (p.error) banner = `<p class="banner err" role="alert">${esc(p.error)}</p>`;
  const now = p.now ?? new Date();
  // a [보내기] of the dedicated address (kit 0.12.11): the decision says so beside 승인
  const decision = (d: DispatchRow) => (d.status === "approved" ? (d.decision_note === SEND_NOW_NOTE ? `승인 · ${SEND_NOW_NOTE}` : "승인") : "반려");
  const decided =
    p.decided
      .map((d) => `<tr data-decided="${esc(d.dispatch_id)}"><td class="nowrap">${esc(String(d.decided_at ?? "").slice(0, 16).replace("T", " "))}</td><td><code>${esc(d.dispatch_id)}</code></td><td>${esc(decision(d))}</td><td>${esc(d.decided_by ?? "-")}</td><td>${esc(d.decision_note ?? "")}</td><td>${sendCell(d, p.sends?.get(d.dispatch_id), p.csrf, p.paths.post, now)}</td></tr>`)
      .join("\n") || '<tr><td colspan="6" class="muted">아직 없습니다</td></tr>';
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>CRM 관리 — 발송 승인</title>
<style>${ADMIN_CSS}
pre { white-space:pre-wrap; background:var(--bg); border:1px solid var(--line); border-radius:8px; padding:10px; font-size:13px; }
button.sec { background:var(--bg); color:var(--text); border:1px solid var(--line); }
details.internal { border:1px dashed var(--line); border-radius:8px; padding:8px 10px; margin:10px 0; }
details.internal summary { font-weight:600; cursor:pointer; }
.chip { display:inline-block; padding:1px 7px; margin:1px 2px 1px 0; border-radius:9px; border:1px solid var(--line); font-size:12px; }
.chip.w { color:var(--err); }</style>
</head>
<body>
<main>
<h1>CRM 관리 — 발송 승인</h1>
${adminNav(p.nav)}${p.paths.back ? `<p><a href="${esc(p.paths.back.href)}">← ${esc(p.paths.back.label)}</a></p>` : ""}
<p class="muted">경매 출품 차량 정보·사진은 여기서 승인한 뒤에만 고객에게 보냅니다(PRD Q24). 승인하면 발송 대기열(outbox)에 들어가고, 반려하면 보내지 않습니다.</p>
${banner}
<h2>승인 대기 ${p.pending.length}건</h2>
${p.pending.map((d) => card(d, p.csrf, p.paths.post, p.context, p.telegramSend === true, p.sendDelaySeconds ?? 0)).join("\n") || '<p class="muted">승인을 기다리는 발송이 없습니다.</p>'}
<section class="card"><h2>최근 결정</h2>
<div class="table-wrap"><table><thead><tr><th>시각 (UTC)</th><th>발송</th><th>결정</th><th>승인자</th><th>메모</th><th>Telegram 발송</th></tr></thead><tbody>
${decided}
</tbody></table></div></section>
<p class="muted">내부 매입 검토용 — 외부 공유 금지</p>
</main>
</body>
</html>
`;
}

/** The approval routes as a handler: false when the request is not one of them. */
export function approvalRoutes(
  approvals: DispatchApprovals,
  csrf: string,
  paths: ApprovalPaths = APPROVAL_PATHS,
  nav: (current: string) => Promise<NavLink[]> = async () => [],
): (req: IncomingMessage, res: ServerResponse, url: URL) => Promise<boolean> {
  const page = async (status: number, res: ServerResponse, extra: { message?: string | null; error?: string | null } = {}) => {
    const all = await approvals.repo.listDispatches();
    const decided = all.filter((d) => d.status !== "pending_approval").sort((a, b) => String(b.decided_at).localeCompare(String(a.decided_at))).slice(0, 20);
    const pending = all.filter((d) => d.status === "pending_approval");
    // kit 0.12.11: where the sender is with each decided one (보낼 차례 → [보내기 취소])
    const { rows } = decided.length
      ? await approvals.repo.db.query<{ dispatch_id: string; status: string; send_state: string | null; next_send_at: Date | string | null; send_error: string | null; send_attempts: number }>(
          "SELECT dispatch_id, status, send_state, next_send_at, send_error, send_attempts FROM crm_dispatches WHERE dispatch_id = ANY($1::text[])",
          [decided.map((d) => d.dispatch_id)],
        )
      : { rows: [] };
    const sends = new Map(
      rows.map((r) => [r.dispatch_id, { send_state: r.send_state, send_at: r.next_send_at === null ? null : new Date(r.next_send_at).toISOString(), send_error: r.send_error, cancel_until: cancelWindowEnd(r) }]),
    );
    const now = new Date(approvals.now());
    send(res, status, renderApprovals({ pending, decided, csrf, paths, nav: await nav(paths.page), context: await approvalContext(approvals.repo, pending, now), telegramSend: approvals.telegramSend, sendDelaySeconds: approvals.sendDelaySeconds, sends, now, ...extra }));
  };
  return async (req, res, url) => {
    if (req.method === "GET" && url.pathname === paths.page) {
      const done = url.searchParams.get("done") ?? "";
      await page(200, res, { message: DONE[done] ?? null });
      return true;
    }
    if (req.method === "POST" && url.pathname === paths.post) {
      const form = await readForm(req, MAX_FORM_BYTES);
      if (!form) {
        await page(400, res, { error: "잘못된 요청입니다" });
        return true;
      }
      if (!safeEqual(form.get("csrf") ?? "", csrf)) {
        await page(403, res, { error: "화면을 새로 고친 뒤 다시 시도해 주세요" });
        return true;
      }
      const id = form.get("dispatch_id") ?? "";
      const who = { by: form.get("by") ?? "", note: form.get("note") ?? "", confirmAccount: form.get("confirm_account") === "1" };
      const decision = form.get("decision");
      try {
        if (decision === "approve") await approvals.approve(id, who);
        else if (decision === "reject") await approvals.reject(id, who);
        // kit 0.12.11: [보내기 취소] of a Telegram send inside its window (the sender has not taken it)
        else if (decision === "cancel") await approvals.cancel(id, who);
        else throw new RangeError("승인 또는 반려를 고르세요");
      } catch (err) {
        if (err instanceof DispatchStateError || err instanceof RangeError || err instanceof ConsentWithdrawnError || err instanceof SendUnavailableError || err instanceof DraftGateError || err instanceof SendCancelError) {
          await page(400, res, { error: err instanceof RangeError && /approver/.test(err.message) ? (decision === "cancel" ? "취소하는 사람 이름을 적어 주세요" : "승인자 이름을 적어 주세요") : err.message });
          return true;
        }
        throw err;
      }
      send(res, 303, "", "text/plain; charset=utf-8", { Location: `${paths.page}?done=${decision === "approve" ? "approved" : decision === "cancel" ? "cancelled" : "rejected"}` });
      return true;
    }
    return false;
  };
}
