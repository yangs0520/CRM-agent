/**
 * The bucket bridge between the CRM VM and the Apps Script screen (PRD §3 D16): the VM is the only side that touches
 * the database. Each pass
 *
 *   1. reads requests/<id>.json the Apps Script wrote (approve / reject a dispatch, relabel a message, set its state, test
 *      an inquiry; since 0.7.0 also create / move / edit a deal, add a customer note and draft a message for approval),
 *      oldest first, checks them and runs them through the same domain paths the admin screen uses (DispatchApprovals,
 *      MessageRepository.relabel / setState, DealRepository; an INQUIRY_TEST is a dry-run search - cloud/inquiries.ts
 *      - whose result goes to state/tests/<id>.json, the last 20 kept), then writes requests/<id>.done.json. Each id is
 *      claimed in crm_cloud_requests before it is applied and finished there with its answer, so two passes at once
 *      (the service and `g9crm sync`) never apply it twice and an answer whose upload failed is written again from
 *      the database, never by applying the request again;
 *   2. writes the screen's state files - state/summary.json, state/messages.json, state/approvals.json,
 *      state/inquiries.json (문의·검색: parsed inquiries and what AUTO AUCTION ANALYSIS returned), state/customers.json
 *      (customers, deals, notes - cloud/customers.ts), state/buyers.json (kit 0.10.0: the ERP buyers, their contracts
 *      and ledger totals, links and Telegram contacts - cloud/buyers.ts) - only when
 *      their content (minus generated_at) changed (summary.json also every `heartbeatSeconds`, so the screen can tell a
 *      running VM from a stopped one; kit 0.12.11: with telegram_receive - cloud/tg-receive.ts).
 *
 * Between the two (kit 0.10.0): the ERP day-close ledger sync (`erp`, erp/sync.ts - when due, or at once after an
 * ERP_SYNC request) and the buyer relink every `relinkMinutes` (buyers/link.ts). Buyer requests: BUYER_LINK ·
 * BUYER_UNLINK (manual links), TG_CONTACT_LINK · TG_CONTACT_DISMISS (a person decides on a Telegram contact),
 * BUYER_TG_DRAFT (a message to the buyer's Telegram customer, made from its contact when there is none yet; refused
 * when any customer linked to the buyer opted out - a buyer is one person), ERP_SYNC and DEAL_ERP_LINK (the ERP
 * contract number - kit 0.12.9: or a P/I document's 견적번호 - as a deal's erp_ref, through ErpFeed.link; not on a
 * cancelled deal). The ERP mirror itself is never changed here (Q89).
 *
 * Kit 0.12.9 (owner 2026-10-26 ① "고객별 ERP 거래 단계 CRM 연동" - "진행 거래는 자동 이동"): after the automatic 탐색 · 제시
 * moves, the ERP's documents link and move open deals by themselves (erp/deal-stages.ts erpDealSync, actor crm:erp) when
 * `erpAutoStage` is on - the cloud-sync service's CRM_ERP_AUTO_STAGE, on unless "off"; customers.json says which
 * (erp_auto_stage).
 *
 * Kit 0.12.0 (PRD §3 D28, docs/FILE_PHOTO_DM_REVIEW.md): TEMPLATE_DRAFT - a draft made from a boilerplate type (정형
 * 문구, messages/templates.ts): the VM picks the recipient as MESSAGE_DRAFT · BUYER_TG_DRAFT do, takes the type's active
 * version, fills its slots from their sources (the ERP rows the screen names by erp_vid, the ERP seller account, the
 * customer's or buyer's name, a released STUDIO page, the typed B/L · vessel · ETA - never values from the screen), and
 * takes the screen's edited text instead when it differs (data.template.edited); STUDIO_REQUEST - a STUDIO page of the
 * customer's vehicles by VIS over MQ /studio (studio/flow.ts; KOLON vehicles too since kit 0.12.3) and the
 * crm_web_draft_links row.
 * Every draft-making kind runs the draft gates (messages/gates.ts: invisible characters, the bank account check, a
 * proposal's marketing rule, the page link), sets data.first_contact ([최초 연락], never a refusal) and - when the
 * customer is linked to an ERP buyer - data.buyer_code (MESSAGE_DRAFT too: the buyer-wide opt-out applies); a
 * non-empty `attachments` field is refused (files are kit 0.13.0). DISPATCH_APPROVE takes confirm_account: a draft
 * carrying G9's seller account is approved only with it. New state files: state/templates.json and
 * state/web_pages.json (cloud/templates.ts); approvals.json cards carry template · first_contact · account_included ·
 * web_page.
 *
 * Kit 0.12.3 (owner 2026-10-19): STUDIO_PHOTOS - the photo info step of [사진 페이지 요청] (any channel, customer pages on
 * or off: it is information): photos.info {stockIds} to the collector over MQ /studio (studio/flow.ts photosInfo), a
 * few seconds' wait for its photos.ready (applied by the studio service), and state/photo_info.json
 * (cloud/photo-info.ts) with the requests of the last hour and their answers.
 *
 * Kit 0.12.4 (owner Q4 "X5 연동 > 썸네일(중간 화질) CRM 확인 > CRM 사진 선택·생성 > 버킷 저장 > 고화질 참조 페이지",
 * collector v7.12.18): STUDIO_THUMBS - a thumbnail job of 1-10 cars (storage/photo-thumbs.ts) that the fetcher beside
 * this loop fills from X5 (cloud/thumbs.ts); answered at once with its state file state/thumbs/<job>.json, a job of the
 * same cars of the last hour reused (unless a newest-lot photo of it is not ok, a photo of any lot failed or was over the
 * job's limit, or a car got no row), 10 jobs a customer / dispatch and
 * 60 in all a day; an answered STUDIO_THUMBS (kit 0.12.6: SEARCH_THUMBS too) whose done file was lost is answered
 * again with its own job's state file, else run again for one. STUDIO_PICKS -
 * the photos a person ticked (job and idx only, of one lot of the car - since kit 0.12.5 an older round too, collector
 * v7.12.20; the VM turns them into lot keys and photo numbers from the job's rows), or `all` for a car (every photo of
 * its newest lot - [원본 받기]), go to the collector as photos.extract over MQ /studio (studio/flow.ts photosExtract);
 * state/photo_picks.json shows them and the collector's photos.extracted. STUDIO_REQUEST's picks_request names such a
 * pick: the page is requested with the pick's draft request id (the collector keys the saved photos by it), once per
 * pick. photo_info.json says whether thumbnails can be shown (thumbs) and each request whether the collector serves
 * them; it never carries a lot key or photo number.
 *
 * Kit 0.12.5 (collector v7.12.21, owner 2026-10-24 "검색 결과에서 직접 · [추적 끝]"): MARK_SET - the cars a person ticked
 * in an inquiry's 문의·검색 results (by VIS; the VM finds their lots in the inquiry's newest stored search, else the
 * newest stored lot of the VIS) are marked at the collector over MQ /studio (studio/marks.ts MarkFlow - mark.set);
 * MARK_CLEAR ends the inquiry's tracking ([추적 끝] - mark.clear), MARK_LIST asks for the collector's marks of it
 * ([추적 새로 고침] - mark.list). state/marks.json (cloud/marks.ts) shows each inquiry's cars, their auction events and
 * requests - never a lot key. The studio service marks approved vehicle proposals and clears at the customer's deal end
 * by itself.
 *
 * Kit 0.12.9 (owner 2026-10-26 - 새 거래는 문의에서만, Q171 · Q173): DEAL_CREATE names the customer's inquiry the deal starts
 * from (DEAL_NEEDS_INQUIRY without one); DEAL_EDIT no longer takes pi_no · pi_amount (PI_FROM_ERP - the 견적 and the
 * contract come from the ERP); a deal on hold or cancelled moves by hand only (DealRepository.moveStage).
 *
 * Kit 0.12.11 (owner 2026-10-26 ① "발송 승인키 … 자동 인증 발송", PRD R18 A plan - docs/SEND_APPROVAL_REVIEW.md §4-1):
 * [보내기] - MESSAGE_DRAFT · BUYER_TG_DRAFT · TEMPLATE_DRAFT with send_now from an approver on the dedicated address
 * (the Firebase token is the approval's proof; the Apps Script screen keeps its two steps - SEND_NOW_WEB_ONLY): the draft
 * as [승인 요청] makes it, and - when the VM's text is the one the screen showed (shown_sha256) - its approval in the same
 * pass, every gate as on the card (decided_by web:<address>, note SEND_NOW_NOTE); a vehicle proposal stays two steps
 * (SEND_NOW_PROPOSAL), a WhatsApp customer gets nothing (SEND_NOW_WHATSAPP). What the dedicated address sends is
 * recorded as web:<address> (gap G3; apps-script:<address> for the Apps Script screen). DISPATCH_CANCEL - [보내기 취소]
 * of an approved Telegram send the sender has not taken (every Telegram approval waits `sendDelaySeconds` first, Q178).
 *
 * Kit 0.12.11 (owner 2026-10-26 ① "VM 보관 + 로그인 토큰"): STUDIO_APPROVE - an approver's [사진 페이지 승인] on the dedicated
 * address only (via web, approver role, the plate · VIN label check; the web API wants a Google sign-in within 30
 * minutes). The bridge never holds the STUDIO 승인키: it records the request on the draft row and the studio service, the
 * one process with the key the owner registered on the VM, approves it (studio/vm-key.ts); web_pages.json says whether
 * that can happen now (studio_approve) and each page's request. 4-1: a released customer page gets its T11 [링크 보내기]
 * draft by itself (autoLink - pending in 발송 승인, every gate as it is; CRM_AUTO_LINK, on unless "off"), and a second
 * link draft of a page waiting for the same customer is refused (LINK_DRAFT_PENDING).
 *
 * Privacy: message texts leave the database only redacted (redactForLabeling: e-mail, phone, card, id, plate, handle
 * and the customer's own names masked - stored, WhatsApp profile and Telegram names and the linked buyer's names,
 * messages/aliases.ts; an approval card's inquiry text with its inquirer's names and its recipient's); numbers and
 * Telegram user ids only as their last four digits - whole only on the cards of customers linked to an ERP buyer and
 * in buyers.json (Q91) - never a Telegram username outside buyers.json; who sent a Telegram message only as staff /
 * auto / bot (origin crm: the CRM's own message, sent by the tg-user service). The dispatch body is the exact message
 * the customer would get. Approving only marks the dispatch approved and enqueues its outbox message, as on the admin
 * screen; nothing is sent on WhatsApp (WA_SEND_ENABLED stays false), and a Telegram dispatch is approved - and queued
 * for the tg-user sender - only while TG_SEND_ENABLED is true (`telegramSend`; v6/approvals.ts). A MESSAGE_DRAFT only
 * records a dispatch waiting for approval (kind draft: the typed text, no lots): for a Telegram customer only while
 * TG_SEND_ENABLED is true (no 24-hour window on Telegram), for WhatsApp inside the customer's 24-hour window, never
 * after an opt-out. An INQUIRY_TEST stores nothing in the CRM tables; its request file (the typed text) is deleted once
 * answered and its result keeps the text only redacted. Log lines carry counts and error classes only.
 */
import { createHash, randomBytes } from "node:crypto";
import { VIS_RE, type AgentConfig, type Customer, type Inquiry, type Vehicle } from "@crm/contracts";
import { approvalContext, approvalRows, draftNotes, draftTemplate, draftWebPage, isWebRelease, type DraftSellerInfo, type DraftTemplateInfo } from "../admin/approvals.js";
import { digitsLast4, readSeller } from "../erp/buyers.js";
import { erpDealSync } from "../erp/deal-stages.js";
import { dealRefs, docHolder, docNumber, readDocs } from "../erp/docs.js";
import { PI_NO_RE } from "../erp/ledger.js";
import {
  ACCOUNT_CONFIRM_REQUIRED,
  BUYER_PROPOSAL_WITHDRAWN,
  buyerProposalWithdrawn,
  checkDraftText,
  DraftGateError,
  firstContacts,
  pageLink,
  pagePhotos,
  PROPOSAL_WITHDRAWN,
  proposalWithdrawn,
  urlCount,
  type PageLink,
} from "../messages/gates.js";
import {
  AMOUNT_UNKNOWN,
  ANSWER_TYPES,
  bankBlock,
  buyerNameFor,
  checkContractRows,
  checkManual,
  COMPANY_NAME,
  CONTRACT_LINES_MISSING,
  contractRows,
  erpCloseDate,
  erpValues,
  linkedBuyer,
  MAX_ERP_ROWS,
  missingContractLines,
  renderTemplate,
  sellerFingerprint,
  TEMPLATE_ID_RE,
  TEMPLATE_LANGS,
  TemplateError,
  templateFingerprint,
  templateProblem,
  TemplateRepository,
  usesErp,
  VARIABLES,
  type ManualValues,
  type TemplateLang,
} from "../messages/templates.js";
import { MARK_REF_RE, MARK_SET_MAX, STUDIO_REQUEST_ID_RE } from "../studio/contract.js";
import { DraftInputError, type WebDraftFlow } from "../studio/flow.js";
import { MarkInputError, markRequestId, MARKS_OFF_TEXT } from "../studio/marks.js";
import { buildMarks, type CloudMarks } from "./marks.js";
import { CUSTOMER_PAGES_APPROVE_OFF, CUSTOMER_PAGES_OFF_TEXT, PLATE_CHECK_REQUIRED } from "../studio/settings.js";
import { readStudioKeyStatus, REQUEST_STALE_MS, STUDIO_APPROVE_PUBLIC, studioApproveOff } from "../studio/vm-key.js";
import { NO_PHOTOS_REFUSED, STATUS_TEXT as DRAFT_STATUS_TEXT } from "../admin/web-drafts.js";
import { WebDraftRepository } from "../storage/web-drafts.js";
import { messageMediaOf, type CloudMessageMedia } from "./message-media.js";
import { buildTemplates, buildWebPages, type CloudTemplates, type CloudWebPages } from "./templates.js";
import { buildPhotoInfo, buildPhotoPicks, type CloudPhotoInfo, type CloudPhotoPicks, type CloudThumbsSwitch } from "./photo-info.js";
import { THUMB_INFO_WINDOW_MS, THUMBS_OFF, thumbStateName, writeThumbState } from "./thumbs.js";
import { AdhocSearchRepository, ADHOC_DAYS, MAX_ADHOC } from "../storage/adhoc-searches.js";
import { channelDecision } from "../v6/channels.js";
import { inquiryTarget, targetSnapshot } from "../v6/inquiry-target.js";
import { offerPicks, type ScoredLot } from "../v6/targeting.js";
import { QUEUE_LABELS } from "../trial/hits.js";
import { PhotoInfoRepository } from "../storage/photo-info.js";
import { PhotoPickRepository, type PickVehicle } from "../storage/photo-picks.js";
import { kstClock, listingClockOf, roundStateAt } from "../listing.js";
import { THUMB_JOB_KEEP_MS, ThumbJobRepository, visKey, type ThumbJobRow, type ThumbPhotoRow } from "../storage/photo-thumbs.js";
import { kstDayStart, manualLabels, type LabelDraft } from "../admin/messages.js";
import { BuyerLinkError, confirmTgContact, dismissTgContact, isBuyerCode, linkCustomer, relinkBuyers, relinkChanged, relinkLine, telegramCustomerForBuyer, tgUserIdText, unlinkCustomer } from "../buyers/link.js";
import type { ErpSyncReport } from "../erp/sync.js";
import { ErpError, ErpFeed } from "../erp/feed.js";
import type { LabelHit } from "../messages/classify.js";
import { customerAliases } from "../messages/aliases.js";
import { redactForLabeling } from "../messages/dataset.js";
import { LIVE_HOURS } from "../messages/stage-runner.js";
import { NO_STAGE } from "../messages/stages.js";
import { FILE_OBJECTS, FILE_PARTS, isMessageLabel, LABEL_GROUPS, MESSAGE_LABELS, type FileObject, type FilePart, type LabelGroup, type MessageLabel } from "../messages/taxonomy.js";
import type { Db } from "../storage/db.js";
import { effectiveStage, MessageStageRepository } from "../storage/message-stages.js";
import { MESSAGE_STATES, MessageRepository, type ConsentRecord, type MessageState, type StoredMessage } from "../storage/messages.js";
import { cancelWindowEnd, CrmRepository, DispatchStateError, inquiryNos, notCancelledSql, type DispatchRow } from "../storage/repository.js";
import { SettingsStore } from "../storage/settings.js";
import { BUYER_WITHDRAWN, buyerWithdrawn, ConsentWithdrawnError, DispatchApprovals, SEND_NOW_NOTE, SendCancelError, SendUnavailableError, TG_SEND_REFUSED, withdrawnCustomers } from "../v6/approvals.js";
import { buildBuyers, type CloudBuyers } from "./buyers.js";
import {
  AUTO_ACTOR,
  DEAL_DOCS,
  DEAL_EDIT_FIELDS,
  DEAL_ID_RE,
  DEAL_NEEDS_INQUIRY,
  DEAL_STAGE_COUNT,
  DEAL_STATUSES,
  DealError,
  DealRepository,
  type DealStatus,
  DOC_STATES,
  isDay,
  MAX_AMOUNT,
  MAX_CUSTOMER_NOTE,
  PI_FIELDS,
  PI_FROM_ERP,
  PROPOSAL_KINDS,
  STAGE_RANGE_ERROR,
  type DealChanges,
  type DealDoc,
  type DocState,
  type ProposalKind,
} from "../storage/deals.js";
import { buildCustomers, WINDOW_HOURS, type CloudCustomers } from "./customers.js";
import { buildTelegramReceive, type CloudTelegramReceive } from "./tg-receive.js";
import { KIT_VERSION } from "../version.js";
import { AaaDataError, type AaaRun } from "./aaa-norm.js";
import type { ObjectStore } from "./gcs.js";
import { roleRefusal, webAccess, WebUserRepository, type WebUserRow } from "../storage/web-users.js";
import {
  AUTO_SEARCH_DAYS,
  AUTO_SEARCH_TRIES,
  customerNames,
  inquiriesToday,
  InquiryExporter,
  internalPrice,
  last4,
  MAX_INQUIRY_TEXT,
  MAX_LIST_HITS,
  MAX_TESTS,
  storedHitLots,
  storedNormNote,
  type CloudInquiries,
  type CloudInquiry,
  type CloudTestFile,
} from "./inquiries.js";

export { internalPrice };

export const CLOUD_SCHEMA_VERSION = 1;
export const STATE_FILES = {
  summary: "state/summary.json",
  messages: "state/messages.json",
  approvals: "state/approvals.json",
  inquiries: "state/inquiries.json",
  customers: "state/customers.json",
  buyers: "state/buyers.json",
  templates: "state/templates.json",
  web_pages: "state/web_pages.json",
  photo_info: "state/photo_info.json",
  photo_picks: "state/photo_picks.json",
  marks: "state/marks.json",
} as const;
export const REQUESTS_PREFIX = "requests/";
/** INQUIRY_TEST results: state/tests/<request id>.json (the last MAX_TESTS kept). */
export const TESTS_PREFIX = "state/tests/";
export const REQUEST_KINDS = [
  "DISPATCH_APPROVE",
  "DISPATCH_REJECT",
  "MESSAGE_RELABEL",
  "MESSAGE_STATE",
  "MESSAGE_STAGE",
  "INQUIRY_TEST",
  "DEAL_CREATE",
  "DEAL_STAGE",
  "DEAL_EDIT",
  "CUSTOMER_NOTE",
  "MESSAGE_DRAFT",
  "BUYER_LINK",
  "BUYER_UNLINK",
  "TG_CONTACT_LINK",
  "TG_CONTACT_DISMISS",
  "BUYER_TG_DRAFT",
  "ERP_SYNC",
  "DEAL_ERP_LINK",
  "TEMPLATE_DRAFT",
  "STUDIO_REQUEST",
  "STUDIO_PHOTOS",
  "STUDIO_THUMBS",
  "STUDIO_PICKS",
  "MARK_SET",
  "MARK_CLEAR",
  "MARK_LIST",
  "INQUIRY_SEARCH",
  "PROPOSAL_DRAFT",
  "SEARCH_THUMBS",
  "DISPATCH_CANCEL",
  "STUDIO_APPROVE",
] as const;
export type RequestKind = (typeof REQUEST_KINDS)[number];
export const REQUEST_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
export const MAX_REQUEST_BYTES = 16 * 1024;
/** The domain keeps 200 characters of a decision / label note (v6/approvals.ts, storage/messages.ts); longer is refused. */
export const MAX_NOTE_CHARS = 200;
/** A message drafted on the screen (MESSAGE_DRAFT): what the customer would get, 1-1,000 characters. */
export const MAX_DRAFT_CHARS = 1000;
export const MESSAGE_DAYS = 14;
export const MESSAGE_LIMIT = 2000;
export const RECENT_DECIDED = 20;
/** decided_by / actor prefix of decisions made on the Apps Script screen. */
export const APPS_SCRIPT_ACTOR = "apps-script:";
/**
 * Kit 0.12.11 (gap G3 of docs/SEND_APPROVAL_REVIEW.md): decided_by / actor prefix of what the dedicated screen's web API
 * wrote (via "web" - the account its Firebase token proved); until 0.12.10 both paths wrote apps-script:.
 */
export const WEB_ACTOR = "web:";
/** The person behind a decided_by / actor of either screen: apps-script:<x> and web:<x> are the same <x>. */
export const screenPerson = (by: string | null | undefined): string => String(by ?? "").replace(/^(?:apps-script|web):/u, "");
const SCREEN_ACTOR_RE = /^(?:apps-script|web):/u;
/**
 * Two decided_by / actor values of the screens are one person (kit 0.12.11): a request answered by an earlier kit
 * (apps-script:<x>) and run again now (web:<x>) is the same decision. A name typed on the admin page is never a screen's.
 */
export const sameScreenPerson = (a: string | null | undefined, b: string | null | undefined): boolean =>
  SCREEN_ACTOR_RE.test(a ?? "") && SCREEN_ACTOR_RE.test(b ?? "") && screenPerson(a) === screenPerson(b);
/** The decided_by / actor a screen request writes: web:<address> for the dedicated address (via "web"), else apps-script:<address>. */
export const screenActor = (req: Pick<CloudRequest, "via" | "actor">): string => `${req.via === "web" ? WEB_ACTOR : APPS_SCRIPT_ACTOR}${req.actor}`;
/**
 * Kit 0.12.11 (owner 2026-10-26 ①, PRD R18 A plan): [보내기] - send_now on a draft of these kinds, from an approver on the
 * dedicated address only: the VM makes the draft as [승인 요청] does and approves it in the same pass.
 */
export const SEND_NOW_KINDS: ReadonlySet<string> = new Set(["MESSAGE_DRAFT", "BUYER_TG_DRAFT", "TEMPLATE_DRAFT"]);
export { SEND_NOW_NOTE };
/** send_now from the Apps Script screen (the same text as Code.gs SEND_NOW_WEB_ONLY). */
export const SEND_NOW_WEB_ONLY = "바로 보내기는 전용 주소(g9-crm.web.app)에서만 — 이 화면은 [승인 요청] → [승인]";
export const SEND_NOW_PROPOSAL = "차량 제시는 [보내기]가 없습니다 — [차량 제시] 뒤 발송 승인에서 승인하세요";
export const SEND_NOW_KINDS_ONLY = "[보내기]는 직접 쓴 글 · 바이어 글 · 정형 문구에만 있습니다";
export const SEND_NOW_WHATSAPP = "WhatsApp 은 발송기가 없습니다 — [승인 요청]으로 올리세요";
export const SHOWN_SHA_MISSING = "화면에 보인 글의 지문이 없습니다 — 화면을 새로 고친 뒤 다시 누르세요";
/** The VM's text differs from what the screen showed (shown_sha256): the draft waits on the 발송 승인 card. */
export const SEND_NOW_DIFFERS = "화면에 보인 글과 VM 이 만든 글이 다릅니다 — 발송 승인에서 확인하세요";
/** A [보내기] whose draft was made but not approved now: the result line (the request itself is done). */
export const sendNowHeld = (why: string): string => `초안을 발송 승인에 올렸습니다 — 바로 보내지 못한 까닭: ${why}`;
/** The same, said again from the database for a [보내기] whose answer was lost and whose draft is not approved. */
export const SEND_NOW_HELD = "초안을 발송 승인에 올렸습니다 — 바로 보내지 못했습니다(발송 승인에서 확인하세요)";
/**
 * Kit 0.12.11 review (L5): a [보내기] is approved only this soon after the press (req.at - the web API's own time, the VM's
 * clock): a request a stopped or slow pass reaches later (a pass killed between the draft and its approval is taken over
 * after CLAIM_STALE_MS) leaves its draft on the card instead - the approver may no longer expect it to go.
 */
export const SEND_NOW_MAX_AGE_MS = 2 * 60_000;
/** Why such a [보내기] was not approved (sendNowHeld's reason). */
export const SEND_NOW_STALE = "[보내기]를 누른 지 2분이 넘어 VM 이 처리했습니다 — 글을 다시 보고 승인하세요";
const SHA256_RE = /^[0-9a-f]{64}$/u;
/** A VM slot marked in a render (private-use characters no type holds), turned back into {{slot}} - the screen's form. */
const SLOT_MARK = ["\uE000", "\uE001"] as const;
const SLOT_MARK_G = /\uE000([a-z0-9_]+)\uE001/gu;
/** SHA-256 (hex) of a text as UTF-8 - shown_sha256 and data.screen_sha256. */
export const textSha256 = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");
/**
 * Kit 0.12.11 review (L6): {{g9_bank}} in the screen's form of a text names the account it stands for - the last four
 * digits of G9's seller account the screen showed (templates.json seller.account_last4) and the VM puts in (readSeller,
 * in the pass) - so an account an ERP import changed in between holds the [보내기] (SEND_NOW_DIFFERS). Only the
 * fingerprint carries it (shown_sha256 · data.screen_sha256 are SHA-256); templates.json shows the same four digits.
 */
export const g9BankSlot = (accountDigits: string): string => `{{g9_bank:${digitsLast4(accountDigits)}}}`;
/** MESSAGE_STAGE (kit 0.12.6): staff's stage of a message, 0 (none of the stages) - 13. */
export const MESSAGE_STAGE_RANGE_ERROR = `메시지 단계는 0(해당 없음) ~ ${DEAL_STAGE_COUNT} 입니다`;
/**
 * DEAL_STAGE · DEAL_CREATE without the screen's stage-table marker (kit 0.12.6: `stages: 13`): a screen of 0.12.5 or
 * before - its 14-stage numbers mean other stages since migration 019 - or a request it left in the bucket. The same
 * text as Code.gs STAGE_TABLE_OLD.
 */
export const STAGE_TABLE_OLD = "화면이 옛 판(14단계)입니다 — 새로 고침하세요 (Apps Script crm-0.12.6)";
/**
 * The refusals of an older screen's deal request: answered as applied when the bridge before the upgrade had applied it
 * (CloudBridge.handle) - STAGE_TABLE_OLD, and kit 0.12.9's DEAL_NEEDS_INQUIRY (a deal without an inquiry) and PI_FROM_ERP
 * (an edit of the 견적), each the same text as Code.gs.
 */
const UPGRADE_REFUSALS: ReadonlySet<string> = new Set([STAGE_TABLE_OLD, DEAL_NEEDS_INQUIRY, PI_FROM_ERP]);
export { DEAL_NEEDS_INQUIRY, PI_FROM_ERP };
/** ERP_SYNC on a VM without ERP_DRIVE_FOLDER. */
const ERP_NOT_CONFIGURED = "ERP 원장 폴더가 설정되어 있지 않습니다 — VM 에서 sudo g9crm erp drive <폴더 URL 또는 ID>";
/** The buyer relink runs this often in the cloud-sync pass (and after every ERP import and contacts sync). */
export const RELINK_MINUTES = 5;
/** An ERP contract number - kit 0.12.9: or 견적번호 (DEAL_ERP_LINK), as crm_erp_contracts keeps it. */
const MAX_CONTRACT_NO = 64;
/** DEAL_ERP_LINK of a 견적번호 the mirror does not have (kit 0.12.9). */
const ERP_PI_MISSING = "ERP 견적이 없습니다 (ERP 마감 원장에 그 견적번호가 없습니다)";
/** An INQUIRY_TEST answers within this time (the AAA day is downloaded and built on the first one). */
const TEST_TIMEOUT_MS = 120_000;
export const testFileName = (id: string): string => `${TESTS_PREFIX}${id}.json`;
/** After this many passes failing with an unexpected error, the request is answered ok:false. */
const MAX_ATTEMPTS = 3;
/** A claim nobody finished for this long (the pass that took it died) may be taken over. */
const CLAIM_STALE_MS = 10 * 60_000;
/** Claims are kept a little longer than the bucket keeps requests/ (30 days). */
const CLAIM_KEEP_MS = 45 * 86_400_000;

const DONE_SUFFIX = ".done.json";
const PREFIX_GROUP: Readonly<Record<string, LabelGroup>> = { inquiry: "inquiry", file: "demand_file", doc: "demand_document", fund: "transfer_fund", other: "other" };
const FILE_LABELS = ["file.photo", "file.video"] as const;
type FileLabel = (typeof FILE_LABELS)[number];
const isFileLabel = (l: string): l is FileLabel => (FILE_LABELS as readonly string[]).includes(l);

// ------------------------------------------------------------------ state file shapes (schema_version 1)

export interface CloudSummary {
  schema_version: 1;
  generated_at: string;
  kit_version: string;
  counts: {
    pending_approvals: number;
    /** Customer messages (direction in) sent since midnight KST. */
    messages_today: number;
    /** Customer messages in state open. */
    unprocessed: number;
    /** Customer messages in state open, per label group (a message with labels of two groups counts in both). */
    by_category: Record<LabelGroup, number>;
    /** Inquiries stored since midnight KST. */
    inquiries_today: number;
    /** Inquiry tests in state/inquiries.json (the last 20). */
    tests: number;
    /** Deals in progress or on hold. */
    deals_active: number;
    /**
     * Deals per class, all time (kit 0.12.8 - 진행 · 보류 · 완료 · 취소; state/customers.json carries the done and cancelled
     * deals of the last 90 days only). Absent from the file of a VM before 0.12.8.
     */
    deals_by_status?: Record<DealStatus, number>;
    /**
     * Message stages (kit 0.12.6, storage/message-stages.ts StageStats): read by Claude · set by staff (and how many
     * of those differ from Claude) · Claude's readings today (KST - live and imported from batches) · waiting in the
     * live window · failed.
     */
    stages: { claude: number; manual: number; corrected: number; today: number; pending: number; failed: number };
  };
  /**
   * Kit 0.12.11 (owner 2026-10-26 ② "고객 메세지 수신 불가"): whether customers' Telegram messages can reach the CRM - the
   * worker, the bot, the webhook, the company account's connections, held updates, the last update, the customer chats
   * the Business bot never delivered (cloud/tg-receive.ts). Absent from the file of a VM before 0.12.11.
   */
  telegram_receive?: CloudTelegramReceive;
}

export interface CloudCustomer {
  customer_id: string;
  name: string | null;
  phone_last4: string | null;
  /** The last four digits of the Telegram user id (a Telegram customer has no phone); never the username. */
  tg_last4: string | null;
  country: string | null;
  lang: string | null;
  /** The customer's channel as stored (whatsapp, telegram …). */
  channel: string | null;
}

export interface CloudMessage {
  message_id: string;
  at: string;
  /** As stored: in (customer), out (sent by the CRM), echo (sent from the phone app). */
  direction: string;
  /** As stored: live (webhook), history (synchronised history), import (chat export). */
  source: string;
  channel: string;
  customer: CloudCustomer | null;
  kind: string;
  /** The stored text with personal data masked; null for messages without text. The original never leaves the DB. */
  text_redacted: string | null;
  labels: Array<{ label: string; source: string; confidence: number }>;
  state: MessageState;
  /**
   * Edited after it was sent (Telegram edits: data.edited_at); the text is the newest version. Never for a location: a
   * live location's moves arrive as edits, and Telegram does not mark them edited either.
   */
  edited: boolean;
  /** Deleted in the chat (Telegram deletes: data.deleted_at); the CRM keeps the record, marked. */
  deleted: boolean;
  /**
   * Who sent it, where the channel says (Telegram). A company-side message (echo): "staff" (a person on Telegram Web or
   * the app), "auto" (the account sent it by itself - its away, greeting or a scheduled message: data.automatic) or
   * "bot" (the connected bot: data.by_bot). A customer message: "auto" when their own account sent it by itself (never
   * made an inquiry), else null. WhatsApp and other channels: null.
   */
  sender: "staff" | "auto" | "bot" | null;
  /**
   * "crm": the CRM's own message - an approved dispatch the tg-user service sent from the company account, delivered
   * back by the Business bot as the account's message (data.origin, kit 0.10.0); null for anything else.
   */
  origin: "crm" | null;
  /** origin crm: the dispatch it delivered (the screen then shows this message in place of the dispatch's bubble). */
  dispatch_id: string | null;
  /** The inquiry stored from this message, or that the CRM's reply answered (crm_messages.inquiry_id; kit 0.12.6 - the chat's inquiry strip). */
  inquiry_id: string | null;
  /** Kit 0.12.8: that inquiry's 탐색번호 (INQ_YYMMDD-NNN since kit 0.12.9); null without an inquiry. */
  inquiry_no: string | null;
  /** The deal stage of the message (kit 0.12.6, CloudMessageStage); null until Claude or staff read it. */
  stage: CloudMessageStage | null;
  /**
   * Kit 0.12.11 ②: its attachments (cloud/message-media.ts) - kind, type, size, the file name redacted, where the file
   * is and whether a screen copy can be shown ([사진 보기]); null without attachments. No file id, hash or object name.
   */
  media: CloudMessageMedia[] | null;
}

/**
 * The deal stage a conversation message belongs to (kit 0.12.6; storage/message-stages.ts): 1-13 of DEAL_STAGES, 0 =
 * none of them. `by` staff when a person set it on the screen (MESSAGE_STAGE), else claude; `claude_no` · `conf` ·
 * `why` are Claude's reading (its stage, confidence 0-1, up to three quotes of the redacted text) - kept when staff
 * corrected it. Suggestions only: no deal moves by it.
 */
export interface CloudMessageStage {
  no: number;
  by: "staff" | "claude";
  claude_no: number | null;
  conf: number | null;
  why: string[];
}

export interface CloudMessages {
  schema_version: 1;
  generated_at: string;
  days: number;
  messages: CloudMessage[];
}

/** One lot of a pending dispatch: the rows of the admin approval card's internal table (internal, never sent). */
export interface CloudApprovalItem {
  no: number;
  /** "차종·세대 › 하위군". */
  group: string | null;
  group_title: string | null;
  sub_label: string | null;
  clusters: string[];
  /** The 9 details on one line (Korean). */
  details: string | null;
  vis: string | null;
  /** 제시 가격 in the body's currency (the X4 item); null when the dispatch has no items. */
  offer_price: number | null;
  currency: string | null;
  /** 적용 가격 in KRW from the stored lot: 예측 낙찰가 (upcoming), 희망가 (passed), 낙찰가 (won), 매입가 (purchased). */
  internal_price: number | null;
  internal_price_basis: string | null;
  house: string | null;
  auction_date: string | null;
  judgment: string | null;
  checks: string[];
  unknown: string[];
  /**
   * Kit 0.12.9 (Q168 - lots in auction are offered): where the lot's auction stands now, when the approver should look
   * before approving - "경매 진행 중 …" (the auction day, no result stored: it may sell any minute) or "경매 종료 …" (the
   * day has closed with no result stored). Judged from the stored lot's auction day and the settings' close time
   * (round events are not read here); null for a lot whose auction is ahead, has a result, or has no day.
   */
  auction_note: string | null;
}

export interface CloudPendingApproval {
  dispatch_id: string;
  /** draft = a message written on the screen (MESSAGE_DRAFT, no lots); offer = lots the CRM proposes after a search. */
  kind: "draft" | "offer";
  created_at: string | null;
  subject: string | null;
  currency: string | null;
  customer: { customer_id: string; name: string | null; phone_last4: string | null; tg_last4: string | null; lang: string | null; channel: string | null } | null;
  recipients: number;
  inquiry_text_redacted: string | null;
  /** The exact customer message that would be sent. */
  body: string;
  /** Lines above the internal table (search mode, requested spec, no stored search). */
  notes: string[];
  items: CloudApprovalItem[];
  /** Kit 0.12.0: the boilerplate type a draft was made from (type@version, purpose, language, edited, ERP close date); else null. */
  template: DraftTemplateInfo | null;
  /** Kit 0.12.0: the company has never been in touch with the recipient ([최초 연락], Q111) - a mark, never a refusal. */
  first_contact: boolean;
  /** Kit 0.12.0: the text carries G9's seller account - approve only with confirm_account ("입금 계좌 = G9 계좌 확인"). */
  account_included: boolean;
  /**
   * Kit 0.12.0: on a card with account_included, G9's seller account as the ERP holds it now - bank, last four digits,
   * when it last changed between two imports and its old last four digits (the screen marks a recent change beside the
   * checkbox); else null. Never the whole number.
   */
  seller: DraftSellerInfo | null;
  /** Kit 0.12.0: the STUDIO page the draft links (T11); else null. */
  web_page: { live_url: string } | null;
  /** A notice of a website post the web post hand-off planned (data.source web-release; kind offer, no lots); its notes say more. */
  web_post: boolean;
}

export interface CloudApprovals {
  schema_version: 1;
  generated_at: string;
  pending: CloudPendingApproval[];
  recent_decided: CloudDecided[];
}

/**
 * One of the 20 newest decisions (발송 승인 › 최근 결정). Kit 0.12.10 (owner "TG>고객 발송 메세지>고객 대화 확인 불가"):
 * with its recipient - the screen's [대화] opens that customer's conversation - and, for an approved Telegram message,
 * where the tg-user sender is with it. No message text and no lot.
 */
export interface CloudDecided {
  dispatch_id: string;
  status: string;
  decided_by: string | null;
  decided_at: string | null;
  /** The first recipient as stored, with the dispatch's channel (else the customer's); null when it is not a customer. */
  customer: { customer_id: string; name: string | null; channel: string | null } | null;
  /** An approved Telegram message: queued (보낼 차례) · sending · sent · failed; null for anything else. */
  send_state: "queued" | "sending" | "sent" | "failed" | null;
  sent_at: string | null;
  /** Why it was not sent (Korean, from the sender; at most 300 characters). */
  send_error: string | null;
  /**
   * Kit 0.12.11: a queued one - when the sender may take it (the approval + the cancel window, CRM_SEND_DELAY_SECONDS);
   * [보내기 취소] (DISPATCH_CANCEL) stops it until then. Null otherwise - kit 0.12.11 review: also once the sender tried it
   * (a retry's time is no cancel window; storage/repository.ts cancelWindowEnd).
   */
  send_at: string | null;
}

export interface CloudState {
  summary: CloudSummary;
  messages: CloudMessages;
  approvals: CloudApprovals;
  inquiries: CloudInquiries;
  customers: CloudCustomers;
  buyers: CloudBuyers;
  templates: CloudTemplates;
  web_pages: CloudWebPages;
  photo_info: CloudPhotoInfo;
  photo_picks: CloudPhotoPicks;
  marks: CloudMarks;
}

export interface CloudRequest {
  schema_version: 1;
  id: string;
  kind: RequestKind;
  /**
   * Kit 0.12.7: "web" = written by the dedicated screen's web API (cloud/web-api.ts) for the account its Firebase token
   * proved - checked against that account's role (storage/web-users.ts); absent = the Apps Script screen (approvers only).
   */
  via?: "web";
  dispatch_id?: string;
  message_id?: string;
  labels?: MessageLabel[];
  state?: MessageState;
  note?: string;
  /**
   * INQUIRY_TEST: the inquiry text (1-2,000 characters) and the AAA day (YYYY-MM-DD, optional): a day is searched as it
   * was; without one every lot in auction now or scheduled with a confirmed listing (kit 0.12.8 - owner ①) - kit 0.12.9:
   * every lot known at the request whose auction is upcoming or in progress, plus the 유찰 ones until the round closes, no
   * day limit (Q169).
   */
  text?: string;
  date?: string;
  /** DEAL_CREATE, CUSTOMER_NOTE, MESSAGE_DRAFT. */
  customer_id?: string;
  /** DEAL_STAGE, DEAL_EDIT. */
  deal_id?: string;
  /** DEAL_CREATE: the car(s). */
  title?: string;
  /** DEAL_CREATE (default 1), DEAL_STAGE: 1-13 (kit 0.12.6); MESSAGE_STAGE: 0 (none) - 13. */
  stage?: number;
  /** DEAL_CREATE · DEAL_STAGE (kit 0.12.6): the screen's stage table - DEAL_STAGE_COUNT; anything else is refused (STAGE_TABLE_OLD). */
  stages?: number;
  currency?: string;
  offer_amount?: number;
  /** DEAL_STAGE at 7 · 9 (입금 확인 · 대금 완납): the payment confirmed, and its day. */
  amount?: number;
  paid_on?: string;
  /** DEAL_STAGE at 3: stock or price proposed. */
  proposal?: ProposalKind;
  /** SEARCH_THUMBS (kit 0.12.6): the ad-hoc search (its INQUIRY_TEST request id) whose cars' photos are asked for. */
  search_id?: string;
  /** DEAL_STAGE at 13 (서류): a document requested or sent. */
  doc?: { kind: DealDoc; state: DocState };
  /** DEAL_EDIT: the fields to change (null clears an optional one; kit 0.12.9: no pi_no · pi_amount - PI_FROM_ERP). */
  fields?: DealChanges;
  /** BUYER_LINK, TG_CONTACT_LINK, BUYER_TG_DRAFT: an ERP buyer code (1-80 characters). */
  buyer_code?: string;
  /** TG_CONTACT_LINK, TG_CONTACT_DISMISS: a contact of the company Telegram account (digits). */
  tg_user_id?: string;
  /** DEAL_ERP_LINK: the ERP document's number to put on the deal - its 계약번호, or (kit 0.12.9) its 견적번호 PI_…. */
  contract_no?: string;
  /** TEMPLATE_DRAFT (kit 0.12.0): the type (T01 …), its version as the screen read it, the language. */
  type_id?: string;
  version?: number;
  lang?: TemplateLang;
  /** TEMPLATE_DRAFT: the ERP contract lines (erp_vid, ≤ 10) whose values fill the slots. */
  erp_vids?: string[];
  /** TEMPLATE_DRAFT: the released STUDIO page (crm_web_drafts.request_id) for {{page_url}}; STUDIO_APPROVE (kit 0.12.11): the page to approve. */
  web_draft_id?: string;
  /** TEMPLATE_DRAFT: B/L number, vessel and ETA typed for T08 (checked). */
  manual?: ManualValues;
  /** TEMPLATE_DRAFT: the text as the screen shows it (≤ 1,000); differing from the VM's render = edited. */
  body?: string;
  /** STUDIO_REQUEST (kit 0.12.0) · STUDIO_PHOTOS (kit 0.12.3): VIS of the vehicles (1-50), and the dispatch whose card it came from; STUDIO_THUMBS (kit 0.12.4): 1-10. */
  vis?: string[];
  /**
   * STUDIO_PICKS (kit 0.12.4): per car the thumbnail job and the idx ticked, in page order (the first = cover) - all of
   * one lot of the car (kit 0.12.5: an older round too); or `all` (idx []) - every photo of the car's newest lot (the
   * screen's [원본 받기] for a car whose thumbnails are gone).
   */
  picks?: Array<{ vis: string; job: string; idx: number[]; all?: true }>;
  /** STUDIO_REQUEST (kit 0.12.4): the STUDIO_PICKS screen request whose saved photos the page takes. */
  picks_request?: string;
  /**
   * MARK_SET · MARK_CLEAR · MARK_LIST (kit 0.12.5): the customer's inquiry (MARK_REF_RE); MARK_SET's cars are in vis (1-200).
   * DEAL_CREATE (kit 0.12.8; required since kit 0.12.9 - DEAL_NEEDS_INQUIRY): the inquiry the deal starts from - the
   * customer's own (MARK_REF_RE).
   */
  inquiry_id?: string;
  /**
   * DISPATCH_APPROVE (kit 0.12.0): the approver confirmed that the account in the draft is G9's; kit 0.12.11: also a
   * draft with send_now (the same tick in the same press).
   */
  confirm_account?: boolean;
  /**
   * Kit 0.12.11 (R18 A plan): MESSAGE_DRAFT · BUYER_TG_DRAFT · TEMPLATE_DRAFT from an approver on the dedicated address
   * ([보내기]): the draft and its approval in one pass - never from the Apps Script screen (SEND_NOW_WEB_ONLY).
   */
  send_now?: true;
  /** With send_now: SHA-256 (64 hex) of the text the screen showed, the VM's slots as {{slot}} (G9's account {{g9_bank}}). */
  shown_sha256?: string;
  /** STUDIO_APPROVE (kit 0.12.11): the approver ticked the plate · VIN label check on the preview page (web_draft_id). */
  plate_checked?: true;
  actor: string;
  at?: string;
  gs_version?: string;
}

export interface CloudDone {
  schema_version: 1;
  id: string;
  ok: boolean;
  error?: string;
  /**
   * INQUIRY_TEST: the result file (state/tests/<id>.json); STUDIO_THUMBS · SEARCH_THUMBS (kit 0.12.6): the job's state
   * file; MARK_SET (kit 0.12.5): what was left out (Korean), when any car was; a draft with send_now (kit 0.12.11): why
   * it was not sent at once (Korean - the draft waits in 발송 승인), none when it was approved.
   */
  result?: string;
  at: string;
}

// ------------------------------------------------------------------ export

const isoOrNull = (v: unknown): string | null => {
  if (v === null || v === undefined || v === "") return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString();
  return Number.isNaN(Date.parse(String(v))) ? String(v) : new Date(String(v)).toISOString();
};
export interface BuildStateOptions {
  now?: () => Date;
  kitVersion?: string;
  /** Builds inquiries.json (default: no AAA backend). */
  inquiries?: InquiryExporter;
  /** The tests to list in inquiries.json (the bridge reads them from state/tests/). */
  tests?: readonly CloudInquiry[];
  /** TG_SEND_ENABLED of this VM (customers.json channels, buyers.json telegram.send_enabled). */
  telegramSend?: boolean;
  /**
   * Kit 0.12.11 review (L7): the cancel window of a Telegram approval on this VM (CRM_SEND_DELAY_SECONDS - customers.json
   * channels.send_delay_seconds: the screen's texts say this number, nothing of a window at 0). Default 0.
   */
  sendDelaySeconds?: number;
  /** ERP_DRIVE_FOLDER is set (buyers.json erp.configured). */
  erpConfigured?: boolean;
  /** Kit 0.12.9: the ERP links and moves open deals on this VM (customers.json erp_auto_stage). */
  erpAutoStage?: boolean;
  /** Kit 0.12.10: new customer inquiries are searched by themselves on this VM (inquiries.json auto_search). */
  autoSearch?: boolean;
  /** Kit 0.12.11: the tg-worker's status file for summary.json telegram_receive (null/absent: not read - worker "none"). */
  tgStatusFile?: string | null;
  /** STUDIO_CUSTOMER_PAGES of this VM (web_pages.json customer_pages - the screen's [사진 페이지 요청]). */
  customerPages?: boolean;
  /** Kit 0.12.3: the bridge can send photos.info (photo_info.json available). */
  photoInfoAvailable?: boolean;
  /** Why it cannot (photo_info.json off - the refusal STUDIO_PHOTOS would get). */
  photoInfoOff?: string | null;
  /** Kit 0.12.4: thumbnails can be shown (photo_info.json thumbs - the fetcher runs), else why not. */
  thumbs?: CloudThumbsSwitch;
  /** Kit 0.12.5: the bridge can send mark requests (marks.json available), else why not (marks.json off). */
  marksAvailable?: boolean;
  marksOff?: string | null;
}

/** The state files as objects, without uploading anything (the bridge and the Apps Script test use it). */
export async function buildCloudState(db: Db, opts: BuildStateOptions = {}): Promise<CloudState> {
  const now = (opts.now ?? (() => new Date()))();
  const generated_at = now.toISOString();
  const crm = new CrmRepository(db);
  const messages = new MessageRepository(db);

  // messages: newest within 14 days, at most 2,000
  const since = new Date(now.getTime() - MESSAGE_DAYS * 86_400_000).toISOString();
  const { rows } = await messages.searchLog({ since, limit: MESSAGE_LIMIT });
  const customerIds = [...new Set(rows.map((r) => r.customer_id).filter((x): x is string => !!x))];
  const extra = await customerExtras(db, customerIds);
  const stageRepo = new MessageStageRepository(db);
  const stageOf = await stageRepo.rows(rows.map((m) => m.message_id));
  const inquiryNo = await inquiryNos(db, rows.map((m) => m.inquiry_id ?? ""));
  const mediaOf = await messageMediaOf(db, rows, (m) => (m.customer_id ? extra.get(m.customer_id)?.names : undefined) ?? customerNames(m.customer_name));
  const cloudMessages: CloudMessage[] = rows.map((m) => {
    const x = m.customer_id ? extra.get(m.customer_id) : undefined;
    const st = stageOf.get(m.message_id);
    const no = effectiveStage(st);
    return {
      message_id: m.message_id,
      at: m.sent_at,
      direction: m.direction,
      source: m.source,
      channel: m.channel,
      customer: m.customer_id
        ? { customer_id: m.customer_id, name: m.customer_name, phone_last4: last4(m.customer_phone), tg_last4: x?.tg_last4 ?? null, country: m.customer_country, lang: x?.language ?? null, channel: x?.channel ?? null }
        : null,
      kind: m.type,
      text_redacted: m.text ? redactForLabeling(m.text, x?.names ?? customerNames(m.customer_name)) : null,
      labels: m.labels.map((h) => ({ label: h.label, source: h.source, confidence: h.confidence })),
      state: m.state,
      edited: typeof m.data?.edited_at === "string" && m.type !== "location",
      deleted: typeof m.data?.deleted_at === "string",
      sender: messageSender(m),
      origin: m.data?.origin === "crm" ? "crm" : null,
      dispatch_id: m.data?.origin === "crm" ? (m.dispatch_id ?? (typeof m.data?.dispatch_id === "string" ? m.data.dispatch_id : null)) : null,
      inquiry_id: m.inquiry_id ?? null,
      inquiry_no: m.inquiry_id ? inquiryNo.get(m.inquiry_id) ?? null : null,
      stage: st && no !== null ? { no, by: st.manual_stage !== null ? "staff" : "claude", claude_no: st.claude_stage, conf: st.claude_confidence, why: st.claude_evidence } : null,
      media: mediaOf.get(m.message_id) ?? null,
    };
  });

  // approvals
  const all = await crm.listDispatches();
  const pendingRows = all.filter((d) => d.status === "pending_approval");
  const ctx = await approvalContext(crm, pendingRows, now);
  const cfg = await new SettingsStore(db, "cloud-sync").loadConfig();
  const pending: CloudPendingApproval[] = [];
  for (const d of pendingRows) pending.push(await pendingApproval(crm, db, d, ctx, cfg.auction_close_fallback_kst));
  const recent_decided = await decidedRows(
    db,
    all
      .filter((d) => d.status !== "pending_approval")
      .sort((a, b) => String(isoOrNull(b.decided_at) ?? "").localeCompare(String(isoOrNull(a.decided_at) ?? "")) || a.dispatch_id.localeCompare(b.dispatch_id))
      .slice(0, RECENT_DECIDED),
  );

  // summary
  const totals = await db.query<{ today: number; unprocessed: number }>(
    "SELECT count(*) FILTER (WHERE sent_at >= $1)::int AS today, count(*) FILTER (WHERE state = 'open')::int AS unprocessed FROM crm_messages WHERE direction = 'in'",
    [kstDayStart(now)],
  );
  const groups = await db.query<{ prefix: string; n: number }>(
    `SELECT split_part(e->>'label', '.', 1) AS prefix, count(DISTINCT m.message_id)::int AS n
       FROM crm_messages m CROSS JOIN LATERAL jsonb_array_elements(m.labels) e
      WHERE m.direction = 'in' AND m.state = 'open' GROUP BY 1`,
  );
  const by_category = Object.fromEntries(LABEL_GROUPS.map((g) => [g, 0])) as Record<LabelGroup, number>;
  for (const r of groups.rows) {
    const g = PREFIX_GROUP[r.prefix];
    if (g) by_category[g] += r.n;
  }
  // inquiries: parsed values and the latest search of each (and the screen's tests)
  const tests = opts.tests ?? [];
  const inquiries = await (opts.inquiries ?? new InquiryExporter()).build(db, now, cfg, tests, { autoSearch: opts.autoSearch === true });
  // customers, deals, notes (대화 · 고객 로그 · 거래 진행); the ERP buyers (대화 › 바이어)
  const telegramSend = opts.telegramSend === true;
  const customers = await buildCustomers(db, now, { telegramSend, erpAutoStage: opts.erpAutoStage === true, sendDelaySeconds: opts.sendDelaySeconds ?? 0 });
  const buyers = await buildBuyers(db, now, { telegramSend, erpConfigured: opts.erpConfigured === true });
  // the boilerplate types in use and the STUDIO pages requested for customers (kit 0.12.0)
  const templates = await buildTemplates(db, now);
  const web_pages = await buildWebPages(db, now, { customerPages: opts.customerPages === true });
  // the photo info step's requests of the last hour and the collector's answers (kit 0.12.3)
  const photo_info = await buildPhotoInfo(db, now, { available: opts.photoInfoAvailable === true, off: opts.photoInfoOff ?? null, thumbs: opts.thumbs ?? { available: false, off: THUMBS_OFF } });
  // the picks of the last 7 days and the collector's photos.extracted (kit 0.12.4)
  const photo_picks = await buildPhotoPicks(db, now, { available: opts.photoInfoAvailable === true, off: opts.photoInfoOff ?? null });
  // the AAA tracking of the inquiries: cars, events, requests (kit 0.12.5)
  const marks = await buildMarks(db, now, { available: opts.marksAvailable === true, off: opts.marksOff ?? MARKS_OFF_TEXT });
  // the deals per class, all time (요약 › 거래 현황, kit 0.12.8)
  const dealRows = await db.query<{ status: string; n: number }>("SELECT status, count(*)::int AS n FROM crm_deals GROUP BY status");
  const deals_by_status = Object.fromEntries(DEAL_STATUSES.map((k) => [k, 0])) as Record<DealStatus, number>;
  for (const r of dealRows.rows) if ((DEAL_STATUSES as readonly string[]).includes(r.status)) deals_by_status[r.status as DealStatus] = r.n;
  const st = await stageRepo.stats(kstDayStart(now), new Date(now.getTime() - LIVE_HOURS * 3_600_000).toISOString(), generated_at);
  return {
    summary: {
      schema_version: 1,
      generated_at,
      kit_version: opts.kitVersion ?? KIT_VERSION,
      counts: {
        pending_approvals: pendingRows.length,
        messages_today: totals.rows[0]?.today ?? 0,
        unprocessed: totals.rows[0]?.unprocessed ?? 0,
        by_category,
        inquiries_today: await inquiriesToday(db, now),
        tests: tests.length,
        deals_active: deals_by_status.open + deals_by_status.hold,
        deals_by_status,
        stages: { claude: st.claude, manual: st.manual, corrected: st.corrected, today: st.today + st.today_batch, pending: st.pending, failed: st.failed },
      },
      // kit 0.12.11: 요약 › Telegram 받기
      telegram_receive: await buildTelegramReceive(db, now, { statusFile: opts.tgStatusFile ?? null }),
    },
    messages: { schema_version: 1, generated_at, days: MESSAGE_DAYS, messages: cloudMessages },
    approvals: { schema_version: 1, generated_at, pending, recent_decided },
    inquiries,
    customers,
    buyers,
    templates,
    web_pages,
    photo_info,
    photo_picks,
    marks,
  };
}

/**
 * CloudMessage.sender from the stored flags (Telegram worker): data.by_bot, data.automatic (Telegram's is_from_offline:
 * an away, greeting or scheduled message - on either side) and data.away, the name an earlier 0.9.0 build wrote.
 */
function messageSender(m: Pick<StoredMessage, "channel" | "direction" | "data">): CloudMessage["sender"] {
  if (m.channel !== "telegram") return null;
  const automatic = m.data?.automatic === true || m.data?.away === true;
  if (m.direction === "echo") return m.data?.by_bot === true ? "bot" : automatic ? "auto" : "staff";
  return m.direction === "in" && automatic ? "auto" : null;
}

const DECIDED_SEND_STATES: ReadonlySet<string> = new Set(["queued", "sending", "sent", "failed"]);

/**
 * 최근 결정 (CloudDecided, kit 0.12.10): each decision with its first recipient - the stored name, the dispatch's
 * channel (else the customer's) - and the send columns the tg-user sender writes (send_state · sent_at · send_error);
 * kit 0.12.11: a queued one's send_at (the end of its cancel window - kit 0.12.11 review: none once the sender tried it).
 */
async function decidedRows(db: Db, rows: readonly DispatchRow[]): Promise<CloudDecided[]> {
  const ids = rows.map((d) => d.dispatch_id);
  const { rows: cols } = ids.length
    ? await db.query<{
        dispatch_id: string; send_state: string | null; sent_at: Date | string | null; send_error: string | null; next_send_at: Date | string | null; send_attempts: number;
        name: string | null; customer_channel: string | null; known: boolean;
      }>(
        `SELECT d.dispatch_id, d.send_state, d.sent_at, d.send_error, d.next_send_at, d.send_attempts, c.data->>'name' AS name, c.channel AS customer_channel, c.customer_id IS NOT NULL AS known
           FROM crm_dispatches d LEFT JOIN crm_customers c ON c.customer_id = d.data->'recipient_ids'->>0
          WHERE d.dispatch_id = ANY($1::text[])`,
        [ids],
      )
    : { rows: [] };
  const byId = new Map(cols.map((r) => [r.dispatch_id, r]));
  return rows.map((d) => {
    const r = byId.get(d.dispatch_id);
    const first = Array.isArray(d.recipient_ids) ? d.recipient_ids.map(String)[0] : undefined;
    return {
      dispatch_id: d.dispatch_id,
      status: d.status,
      decided_by: d.decided_by,
      decided_at: isoOrNull(d.decided_at),
      customer: first && r?.known === true ? { customer_id: first, name: r.name, channel: typeof d.channel === "string" ? d.channel : r.customer_channel } : null,
      send_state: r?.send_state && DECIDED_SEND_STATES.has(r.send_state) ? (r.send_state as CloudDecided["send_state"]) : null,
      sent_at: isoOrNull(r?.sent_at ?? null),
      send_error: r?.send_error ? r.send_error.slice(0, 300) : null,
      send_at: r ? cancelWindowEnd({ ...r, status: d.status }) : null,
    };
  });
}

/** What the exported customer objects add to the log row: language, channel, the Telegram id tail and the names to mask. */
interface CustomerExtra {
  language: string | null;
  channel: string | null;
  tg_last4: string | null;
  /** Stored, WhatsApp profile and Telegram names (messages/aliases.ts). */
  names: string[];
}

async function customerExtras(db: Db, ids: readonly string[]): Promise<Map<string, CustomerExtra>> {
  if (!ids.length) return new Map();
  const { rows } = await db.query<{ customer_id: string; name: string | null; language: string | null; channel: string | null; tg_user_id: string | null }>(
    `SELECT c.customer_id, c.data->>'name' AS name, c.data->>'language' AS language, c.channel, t.tg_user_id::text AS tg_user_id
       FROM crm_customers c LEFT JOIN crm_tg_contacts t ON t.customer_id = c.customer_id WHERE c.customer_id = ANY($1::text[])`,
    [[...ids]],
  );
  const names = await customerAliases(db, ids);
  return new Map(
    rows.map((r) => [r.customer_id, { language: r.language, channel: r.channel, tg_last4: last4(r.tg_user_id), names: names.get(r.customer_id) ?? customerNames(r.name) }]),
  );
}

/**
 * The approval card's word on a lot's auction (kit 0.12.9, CloudApprovalItem.auction_note): a lot with no result stored
 * whose auction day is today (open until the close time - it may sell before the approval) or has closed.
 */
export function auctionNote(lot: Vehicle | null | undefined, now: Date, closeKst: string): string | null {
  if (!lot || lot.auction_result !== "upcoming" || !lot.auction_date) return null;
  const r = roundStateAt({ round_state: null, round_ends_at: null }, listingClockOf(now.toISOString(), { auction_date: lot.auction_date }, null, { auction_close_fallback_kst: closeKst }));
  const close = r.closes_at !== null ? kstClock(r.closes_at) : closeKst;
  if (r.state === "open") return `경매 진행 중 (오늘 ${close} 마감) — 승인 전에 낙찰 여부를 확인하세요`;
  if (r.state === "closed") return "경매 종료 · 결과 미확인 — 승인 전에 결과를 확인하세요";
  return null;
}

async function pendingApproval(crm: CrmRepository, db: Db, d: DispatchRow, ctx: Awaited<ReturnType<typeof approvalContext>>, closeKst: string): Promise<CloudPendingApproval> {
  const recipients = Array.isArray(d.recipient_ids) ? d.recipient_ids.map(String) : [];
  const customer: Customer | null = recipients[0] ? await crm.getCustomer(recipients[0]) : null;
  const extra = customer ? (await customerExtras(db, [customer.customer_id])).get(customer.customer_id) : undefined;
  const inquiry = typeof d.inquiry_id === "string" ? await crm.getInquiry(d.inquiry_id) : null;
  // the inquiry is masked with its inquirer's names as well as the recipient's: a cluster broadcast (METHOD 3) carries
  // one customer's inquiry to another customer
  const asker = inquiry && inquiry.customer_id !== customer?.customer_id ? ((await customerAliases(db, [inquiry.customer_id])).get(inquiry.customer_id) ?? []) : [];
  const inquiryNames = [...new Set([...asker, ...(extra?.names ?? customerNames(customer?.name))])];
  const draft = d.kind === "draft";
  const { head, rows } = draft ? { head: draftNotes(d, ctx, { by: true }), rows: [] } : approvalRows(d, ctx);
  const xs = Array.isArray(d.items) ? (d.items as Array<Record<string, unknown>>) : [];
  const items = rows.map((r, i): CloudApprovalItem => {
    const x = xs[i] && xs[i].lot_key === r.lot_key ? xs[i] : xs.find((it) => it?.lot_key === r.lot_key);
    const lot = ctx.lots.get(r.lot_key);
    const price = internalPrice(lot);
    return {
      no: r.no,
      group: r.group_title !== null ? `${r.group_title}${r.sub_label ? ` › ${r.sub_label}` : ""}` : null,
      group_title: r.group_title,
      sub_label: r.sub_label,
      clusters: r.clusters,
      details: r.details_line,
      vis: r.vis,
      offer_price: typeof x?.offer_price === "number" ? x.offer_price : null,
      currency: typeof x?.currency === "string" ? x.currency : null,
      internal_price: price.price,
      internal_price_basis: price.basis,
      house: r.house || null,
      auction_date: r.auction_date,
      judgment: r.judgment,
      checks: r.reasons,
      unknown: r.unknown,
      auction_note: auctionNote(lot, ctx.now ?? new Date(), closeKst),
    };
  });
  return {
    dispatch_id: d.dispatch_id,
    kind: draft ? "draft" : "offer",
    created_at: isoOrNull(d.created_at),
    subject: typeof d.subject === "string" ? d.subject : null,
    currency: typeof d.currency === "string" ? d.currency : null,
    customer: customer
      ? {
          customer_id: customer.customer_id, name: customer.name, phone_last4: last4(customer.phone), tg_last4: extra?.tg_last4 ?? null, lang: customer.language ?? null,
          channel: typeof d.channel === "string" ? d.channel : customer.channel,
        }
      : null,
    recipients: recipients.length,
    inquiry_text_redacted: inquiry?.text ? redactForLabeling(inquiry.text, inquiryNames) : null,
    body: String(d.body ?? ""),
    notes: head,
    items,
    template: draft ? draftTemplate(d) : null,
    first_contact: draft && recipients.some((id) => ctx.firstContacts?.has(id) === true),
    account_included: draft && d.account_included === true,
    seller: draft && d.account_included === true ? (ctx.seller ?? null) : null,
    web_page: draft ? draftWebPage(d) : null,
    web_post: isWebRelease(d),
  };
}

// ------------------------------------------------------------------ requests

/** CRM_CLOUD_APPROVERS: comma / space separated Google accounts, compared case-insensitively. */
export function parseApprovers(value: string | null | undefined): string[] {
  return [...new Set((value ?? "").split(/[\s,;]+/u).map((x) => x.trim().toLowerCase()).filter(Boolean))];
}

export type RequestCheck = { ok: true; request: CloudRequest } | { ok: false; error: string };

const str = (v: unknown, max: number): string | null => (typeof v === "string" && v.trim() && v.length <= max ? v.trim() : null);

/** A real calendar day as YYYY-MM-DD. */
const isDate = (s: string): boolean => /^\d{4}-\d{2}-\d{2}$/u.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

/** Shape and permission checks of one request (before anything touches the database). */
/** The dedicated screen's accounts (crm_web_users): email -> role and switch. */
export type WebUsers = ReadonlyMap<string, Pick<WebUserRow, "role" | "active">>;

/**
 * A screen request as the VM accepts it. `approvers` = CRM_CLOUD_APPROVERS: a request of the Apps Script screen counts
 * only from them; one the web API wrote (via "web", kit 0.12.7) goes by the account's role on the dedicated screen
 * (`web` - a row decides, else an approver is an approver; staff never approve or reject a send, viewers send nothing).
 * Kit 0.12.11: send_now ([보내기]) only on MESSAGE_DRAFT · BUYER_TG_DRAFT · TEMPLATE_DRAFT, only via "web" and only from
 * an approver, with shown_sha256 (64 hex) and the optional confirm_account; DISPATCH_CANCEL {dispatch_id} is part of the
 * send approval (approvers - the Apps Script screen's or the dedicated address's).
 */
export function checkRequest(raw: unknown, fileId: string, approvers: readonly string[], web?: WebUsers): RequestCheck {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  if (!r) return { ok: false, error: "요청 형식이 잘못되었습니다" };
  if (r.schema_version !== CLOUD_SCHEMA_VERSION) return { ok: false, error: "요청 형식 버전이 맞지 않습니다" };
  if (typeof r.id !== "string" || !REQUEST_ID_RE.test(r.id) || r.id !== fileId) return { ok: false, error: "요청 번호가 잘못되었습니다" };
  if (typeof r.kind !== "string" || !(REQUEST_KINDS as readonly string[]).includes(r.kind)) return { ok: false, error: "알 수 없는 요청 종류입니다" };
  const actor = typeof r.actor === "string" ? r.actor.trim().toLowerCase() : "";
  if (!actor) return { ok: false, error: "승인 권한이 없는 계정입니다" };
  // kit 0.12.11 ([보내기]): send_now is a draft's own approval - the three draft kinds only
  const sendNow = r.send_now !== undefined && r.send_now !== null && r.send_now !== false;
  if (sendNow) {
    if (r.send_now !== true) return { ok: false, error: "바로 보내기 값이 잘못되었습니다" };
    if (r.kind === "PROPOSAL_DRAFT") return { ok: false, error: SEND_NOW_PROPOSAL };
    if (!SEND_NOW_KINDS.has(r.kind)) return { ok: false, error: SEND_NOW_KINDS_ONLY };
  }
  if (r.via === "web") {
    const access = webAccess(actor, approvers, web?.get(actor));
    if (!access.ok) return { ok: false, error: access.error };
    const refused = roleRefusal(access.role, r.kind, sendNow);
    if (refused) return { ok: false, error: refused };
  } else if (r.via !== undefined || !approvers.includes(actor)) {
    return { ok: false, error: "승인 권한이 없는 계정입니다" };
  } else if (sendNow) {
    // the Apps Script screen's actor is a record, not a proof: two steps there ([승인 요청] → [승인])
    return { ok: false, error: SEND_NOW_WEB_ONLY };
  }
  if (r.note !== undefined && r.note !== null && (typeof r.note !== "string" || r.note.length > MAX_NOTE_CHARS)) return { ok: false, error: `메모는 ${MAX_NOTE_CHARS}자까지입니다` };
  const kind = r.kind as RequestKind;
  const out: CloudRequest = { schema_version: 1, id: r.id, kind, actor, ...(r.via === "web" ? { via: "web" as const } : {}) };
  if (typeof r.note === "string" && r.note.trim()) out.note = r.note.trim();
  if (typeof r.at === "string") out.at = r.at.slice(0, 40);
  if (typeof r.gs_version === "string") out.gs_version = r.gs_version.slice(0, 40);
  if (sendNow) {
    // the fingerprint of what the screen showed (the VM compares its own text with it before it approves)
    if (typeof r.shown_sha256 !== "string" || !SHA256_RE.test(r.shown_sha256)) return { ok: false, error: SHOWN_SHA_MISSING };
    out.send_now = true;
    out.shown_sha256 = r.shown_sha256;
    if (r.confirm_account !== undefined && r.confirm_account !== null) {
      if (typeof r.confirm_account !== "boolean") return { ok: false, error: "계좌 확인 값이 잘못되었습니다" };
      if (r.confirm_account) out.confirm_account = true;
    }
  }
  // files and photos travel with a draft from kit 0.13.0 on; an attachment now would be dropped without a word
  if (DRAFT_KINDS.has(kind) && r.attachments !== undefined && r.attachments !== null && !(Array.isArray(r.attachments) && r.attachments.length === 0)) {
    return { ok: false, error: ATTACHMENTS_REFUSED };
  }
  if (kind === "TEMPLATE_DRAFT") return checkTemplateRequest(r, out);
  if (kind === "STUDIO_REQUEST" || kind === "STUDIO_PHOTOS") return checkStudioRequest(r, out);
  if (kind === "STUDIO_THUMBS") return checkStudioRequest(r, out, THUMBS_MAX_VIS, THUMBS_TOO_MANY);
  if (kind === "STUDIO_PICKS") return checkPicksRequest(r, out);
  if (kind === "MARK_SET" || kind === "MARK_CLEAR" || kind === "MARK_LIST") return checkMarkRequest(r, out);
  if (kind === "INQUIRY_SEARCH" || kind === "PROPOSAL_DRAFT" || kind === "SEARCH_THUMBS") return checkFlowRequest(r, out);
  if (kind === "STUDIO_APPROVE") return checkStudioApprove(r, out);
  if (kind === "INQUIRY_TEST") {
    const text = typeof r.text === "string" ? r.text.trim() : "";
    if (!text) return { ok: false, error: "문의 내용을 입력하세요" };
    if ([...text].length > MAX_INQUIRY_TEXT) return { ok: false, error: `문의는 ${MAX_INQUIRY_TEXT}자까지입니다` };
    out.text = text;
    if (r.date !== undefined && r.date !== null && r.date !== "") {
      if (typeof r.date !== "string" || !isDate(r.date)) return { ok: false, error: "날짜는 YYYY-MM-DD 로 적으세요" };
      out.date = r.date;
    }
    return { ok: true, request: out };
  }
  if (kind === "DEAL_CREATE" || kind === "DEAL_STAGE" || kind === "DEAL_EDIT" || kind === "CUSTOMER_NOTE" || kind === "MESSAGE_DRAFT") return checkDealRequest(r, out);
  if (BUYER_KINDS.has(kind)) return checkBuyerRequest(r, out);
  if (kind === "DISPATCH_APPROVE" || kind === "DISPATCH_REJECT" || kind === "DISPATCH_CANCEL") {
    const id = str(r.dispatch_id, 200);
    if (!id) return { ok: false, error: "발송 번호가 없습니다" };
    out.dispatch_id = id;
    if (kind === "DISPATCH_APPROVE" && r.confirm_account !== undefined && r.confirm_account !== null) {
      if (typeof r.confirm_account !== "boolean") return { ok: false, error: "계좌 확인 값이 잘못되었습니다" };
      if (r.confirm_account) out.confirm_account = true;
    }
    return { ok: true, request: out };
  }
  const mid = str(r.message_id, 200);
  if (!mid) return { ok: false, error: "메시지 번호가 없습니다" };
  out.message_id = mid;
  if (kind === "MESSAGE_STAGE") {
    if (typeof r.stage !== "number" || !Number.isInteger(r.stage) || r.stage < NO_STAGE || r.stage > DEAL_STAGE_COUNT) return { ok: false, error: MESSAGE_STAGE_RANGE_ERROR };
    out.stage = r.stage;
    return { ok: true, request: out };
  }
  if (kind === "MESSAGE_RELABEL") {
    if (!Array.isArray(r.labels) || !r.labels.length) return { ok: false, error: "분류를 하나 이상 고르세요" };
    if (r.labels.length > MESSAGE_LABELS.length || !r.labels.every(isMessageLabel)) return { ok: false, error: "알 수 없는 분류가 있습니다" };
    out.labels = [...new Set(r.labels as MessageLabel[])];
    if (r.state !== undefined && r.state !== null) {
      if (!(MESSAGE_STATES as readonly unknown[]).includes(r.state)) return { ok: false, error: "처리 상태를 고르세요" };
      out.state = r.state as MessageState;
    }
    return { ok: true, request: out };
  }
  if (!(MESSAGE_STATES as readonly unknown[]).includes(r.state)) return { ok: false, error: "처리 상태를 고르세요" };
  out.state = r.state as MessageState;
  return { ok: true, request: out };
}

/**
 * DISPATCH_CANCEL ([보내기 취소], kit 0.12.11) of a checked request - the one code the bridge and (kit 0.12.11 review M1)
 * the web API run: DispatchApprovals.cancel by the screen's actor (web:<address> · apps-script:<address>). Null when it
 * is cancelled (or was before - the same request again), else the refusal the screen shows.
 */
export async function cancelRequest(approvals: Pick<DispatchApprovals, "cancel">, req: CloudRequest): Promise<string | null> {
  const by = screenActor(req);
  if (by.length > 80) return "승인자 계정 이름이 너무 깁니다 (80자까지)";
  try {
    await approvals.cancel(req.dispatch_id!, { by });
    return null;
  } catch (err) {
    if (err instanceof SendCancelError) return err.message;
    if (err instanceof RangeError) return "승인자 계정 이름이 잘못되었습니다";
    throw err;
  }
}

const isStage = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= DEAL_STAGE_COUNT;
const isAmount = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= MAX_AMOUNT;
const textLen = (v: string): number => [...v].length;

/** DEAL_CREATE · DEAL_STAGE · DEAL_EDIT · CUSTOMER_NOTE · MESSAGE_DRAFT (actor, note, at and gs_version are already in `out`). */
function checkDealRequest(r: Record<string, unknown>, out: CloudRequest): RequestCheck {
  const kind = out.kind;
  const optMessage = (): string | null | false => {
    if (r.message_id === undefined || r.message_id === null || r.message_id === "") return null;
    return str(r.message_id, 200) ?? false;
  };
  // kit 0.12.6: a stage number counts only in the 13-stage table - a 0.12.5 screen's (14 stages) would move the deal
  // to another stage than the one a person picked, so its request is refused before anything else is read
  if (kind === "DEAL_CREATE" || kind === "DEAL_STAGE") {
    if (r.stages !== DEAL_STAGE_COUNT) return { ok: false, error: STAGE_TABLE_OLD };
    out.stages = DEAL_STAGE_COUNT;
  }
  if (kind === "CUSTOMER_NOTE" || kind === "MESSAGE_DRAFT" || kind === "DEAL_CREATE") {
    const cid = str(r.customer_id, 200);
    if (!cid) return { ok: false, error: "고객 번호가 없습니다" };
    out.customer_id = cid;
  }
  if (kind === "CUSTOMER_NOTE") {
    if (!out.note) return { ok: false, error: "메모를 입력하세요" };
    if (textLen(out.note) > MAX_CUSTOMER_NOTE) return { ok: false, error: `메모는 ${MAX_CUSTOMER_NOTE}자까지입니다` };
    return { ok: true, request: out };
  }
  if (kind === "MESSAGE_DRAFT") {
    const text = typeof r.text === "string" ? r.text.trim() : "";
    if (!text) return { ok: false, error: "보낼 메시지를 입력하세요" };
    if (textLen(text) > MAX_DRAFT_CHARS) return { ok: false, error: `메시지는 ${MAX_DRAFT_CHARS}자까지입니다` };
    out.text = text;
    return { ok: true, request: out };
  }
  if (kind === "DEAL_CREATE") {
    const title = typeof r.title === "string" ? r.title.trim() : "";
    if (!title) return { ok: false, error: "차량(거래 이름)을 입력하세요" };
    if (textLen(title) > 120) return { ok: false, error: "차량(거래 이름)은 120자까지입니다" };
    out.title = title;
    if (r.stage !== undefined && r.stage !== null) {
      if (!isStage(r.stage)) return { ok: false, error: STAGE_RANGE_ERROR };
      out.stage = r.stage;
    }
    if (r.currency !== undefined && r.currency !== null && r.currency !== "") {
      if (typeof r.currency !== "string" || !/^[A-Z]{3}$/u.test(r.currency)) return { ok: false, error: "통화는 USD 처럼 세 글자입니다" };
      out.currency = r.currency;
    }
    if (r.offer_amount !== undefined && r.offer_amount !== null) {
      if (!isAmount(r.offer_amount)) return { ok: false, error: "제시가가 올바르지 않습니다" };
      out.offer_amount = r.offer_amount;
    }
    // the inquiry the deal starts from (kit 0.12.8), as the screen checks it - kit 0.12.9 (owner "새 거래는 문의에서만"):
    // a deal is made from an inquiry only, so a request without one (a 0.12.8 screen's 문의 없이) is refused
    if (r.inquiry_id === undefined || r.inquiry_id === null || r.inquiry_id === "") return { ok: false, error: DEAL_NEEDS_INQUIRY };
    if (typeof r.inquiry_id !== "string" || !MARK_REF_RE.test(r.inquiry_id)) return { ok: false, error: "문의 번호가 올바르지 않습니다" };
    out.inquiry_id = r.inquiry_id;
    const mid = optMessage();
    if (mid === false) return { ok: false, error: "메시지 번호가 올바르지 않습니다" };
    if (mid) out.message_id = mid;
    return { ok: true, request: out };
  }
  if (typeof r.deal_id !== "string" || !DEAL_ID_RE.test(r.deal_id) || r.deal_id.length > 40) return { ok: false, error: "거래 번호가 없습니다" };
  out.deal_id = r.deal_id;
  if (kind === "DEAL_STAGE") {
    if (!isStage(r.stage)) return { ok: false, error: STAGE_RANGE_ERROR };
    out.stage = r.stage;
    if (r.amount !== undefined && r.amount !== null) {
      if (!isAmount(r.amount) || r.amount <= 0) return { ok: false, error: "입금액이 올바르지 않습니다" };
      out.amount = r.amount;
    }
    if (r.paid_on !== undefined && r.paid_on !== null && r.paid_on !== "") {
      if (typeof r.paid_on !== "string" || !isDay(r.paid_on)) return { ok: false, error: "입금일은 YYYY-MM-DD 로 적으세요" };
      out.paid_on = r.paid_on;
    }
    if (r.proposal !== undefined && r.proposal !== null) {
      if (!(PROPOSAL_KINDS as readonly unknown[]).includes(r.proposal)) return { ok: false, error: "제시 종류는 재고 · 가격입니다" };
      out.proposal = r.proposal as ProposalKind;
    }
    if (r.doc !== undefined && r.doc !== null) {
      const d = r.doc && typeof r.doc === "object" && !Array.isArray(r.doc) ? (r.doc as Record<string, unknown>) : null;
      if (!d || !(DEAL_DOCS as readonly unknown[]).includes(d.kind) || !(DOC_STATES as readonly unknown[]).includes(d.state)) return { ok: false, error: "서류는 수출신고필증 · 말소증, 요청 · 전송입니다" };
      out.doc = { kind: d.kind as DealDoc, state: d.state as DocState };
    }
    const mid = optMessage();
    if (mid === false) return { ok: false, error: "메시지 번호가 올바르지 않습니다" };
    if (mid) out.message_id = mid;
    return { ok: true, request: out };
  }
  // DEAL_EDIT
  const f = r.fields && typeof r.fields === "object" && !Array.isArray(r.fields) ? (r.fields as Record<string, unknown>) : null;
  if (!f) return { ok: false, error: "바꿀 항목이 없습니다" };
  const fields: DealChanges = {};
  for (const [k, v] of Object.entries(f)) {
    // kit 0.12.9: the 견적 (PI number and amount) comes from the ERP - a 0.12.8 screen's edit of it is refused
    if (PI_FIELDS.includes(k)) return { ok: false, error: PI_FROM_ERP };
    if (!(DEAL_EDIT_FIELDS as readonly string[]).includes(k)) return { ok: false, error: `바꿀 수 없는 항목입니다: ${k.slice(0, 40)}` };
    if (k === "title") {
      if (typeof v !== "string" || !v.trim() || textLen(v.trim()) > 120) return { ok: false, error: "차량(거래 이름)은 1 ~ 120자입니다" };
      fields.title = v.trim();
    } else if (k === "status") {
      if (!(DEAL_STATUSES as readonly unknown[]).includes(v)) return { ok: false, error: "거래 상태를 고르세요" };
      fields.status = v as DealChanges["status"];
    } else if (k === "currency") {
      if (v !== null && (typeof v !== "string" || !/^[A-Z]{3}$/u.test(v))) return { ok: false, error: "통화는 USD 처럼 세 글자입니다" };
      fields.currency = v as string | null;
    } else if (k === "offer_amount") {
      if (v !== null && !isAmount(v)) return { ok: false, error: "금액이 올바르지 않습니다" };
      fields.offer_amount = v as number | null;
    } else {
      const max = k === "terms" ? 200 : 120;
      if (v !== null && (typeof v !== "string" || textLen(v) > max)) return { ok: false, error: `${k === "terms" ? "거래 조건" : "다음 할 일"}은(는) ${max}자까지입니다` };
      fields[k as "terms" | "next_action"] = v === null ? null : (v as string);
    }
  }
  if (!Object.keys(fields).length) return { ok: false, error: "바꿀 항목이 없습니다" };
  out.fields = fields;
  return { ok: true, request: out };
}

/** The buyer requests of kit 0.10.0. */
const BUYER_KINDS: ReadonlySet<RequestKind> = new Set(["BUYER_LINK", "BUYER_UNLINK", "TG_CONTACT_LINK", "TG_CONTACT_DISMISS", "BUYER_TG_DRAFT", "ERP_SYNC", "DEAL_ERP_LINK"]);
/** The requests that make a draft dispatch (kit 0.12.0: each refuses a non-empty `attachments`). */
const DRAFT_KINDS: ReadonlySet<RequestKind> = new Set(["MESSAGE_DRAFT", "BUYER_TG_DRAFT", "TEMPLATE_DRAFT"]);
export const ATTACHMENTS_REFUSED = "첨부(파일 · 사진)는 아직 보낼 수 없습니다 — 키트 0.13.0 부터";
/** STUDIO_REQUEST on a VM without the MQ /studio settings. */
export const STUDIO_NOT_CONFIGURED =
  "사진 페이지를 요청할 수 없습니다 — 이 VM 에 MQ(/studio) 접속 정보가 없습니다. Cloud Shell 에서 bootstrap.sh 를 다시 실행해 MQ VM 의 /studio 와 접속 정보를 옮긴 뒤, VM 에서 sudo g9crm status 의 [STUDIO] 줄을 확인하세요";
/** STUDIO_REQUEST and STUDIO_PHOTOS take 1-50 VIS (= the contract's MAX_STOCK_IDS). */
export const MAX_PAGE_VIS = 50;
/** STUDIO_PHOTOS waits this long for the collector's photos.ready, so the same pass exports it (kit 0.12.3). */
export const PHOTO_WAIT_MS = 8_000;

// kit 0.12.4: thumbnails and picks
/** The requests answered with a thumbnail job's state file (an answer whose done file was lost is rebuilt). */
const THUMB_KINDS: ReadonlySet<string> = new Set<RequestKind>(["STUDIO_THUMBS", "SEARCH_THUMBS"]);
/** The thumbnail job a STUDIO_THUMBS · SEARCH_THUMBS screen request makes: "crm-photos-thumbs:" + its id, hashed (32 hex). */
const thumbJobId = (screenRequest: string): string => createHash("sha256").update(`crm-photos-thumbs:${screenRequest}`).digest("hex").slice(0, 32);
/** STUDIO_THUMBS takes 1-10 cars. */
export const THUMBS_MAX_VIS = 10;
export const THUMBS_TOO_MANY = "썸네일은 한 번에 10대까지입니다";
export const THUMBS_NEED_INFO = "사진 정보를 먼저 받으세요 — 대화 상자를 다시 여세요";
export const THUMBS_COLLECTOR_OLD = "수집기가 아직 썸네일을 내주지 않습니다 — 수집기 v7.12.18 설치 뒤";
/** The collector answered the photo info with an error (bad-ref · internal · too-large): its token. */
export const thumbsInfoFailed = (error: string): string => `수집기가 사진 정보를 만들지 못했습니다 (${error}) — 대화 상자를 다시 여세요`;
export const THUMBS_TOO_OFTEN = "썸네일 요청이 너무 많습니다 — 잠시 뒤 다시";
/** A job of the same customer, dispatch and cars of this many minutes is reused; the photo info it needs is as recent. */
export const THUMBS_REUSE_MINUTES = 60;
/** Jobs a day: of one customer / dispatch, and in all. */
export const THUMBS_PER_DIALOG_DAY = 10;
export const THUMBS_PER_DAY = 60;
/** STUDIO_PICKS: 1-50 cars, 1-24 photos each (idx 1-48 of the car's thumbnails), 300 in all. */
export const PICKS_MAX_VIS = 50;
export const PICKS_MAX_PER_CAR = 24;
export const PICKS_MAX_PHOTOS = 300;
export const PICK_JOB_MISSING = "썸네일 작업을 찾을 수 없습니다 — 대화 상자를 다시 열어 주세요";
export const PICK_JOB_OTHER = "그 썸네일은 이 고객 · 이 차량 제시의 것이 아닙니다";
export const PICK_JOB_EXPIRED = "썸네일이 만료되었습니다 — 대화 상자를 다시 열어 주세요";
export const PICK_VIS_NOT_IN_JOB = "썸네일을 받지 않은 차량이 있습니다";
export const pickNotSeen = (vis: string): string => `화면에서 보지 못한 사진은 고를 수 없습니다 — ${vis}`;
/**
 * A car's picks come from one lot of it - its newest or (kit 0.12.5, collector v7.12.20) an older round: the collector
 * saves the photos of the lot the pick names, and the page takes them.
 */
export const pickTwoLots = (vis: string): string => `한 차량은 한 출품(회차)의 사진만 고를 수 있습니다 — ${vis}`;
/** `all` for a car whose newest lot the VM cannot name (no photo row of it, no photo info naming it). */
export const pickNoLot = (vis: string): string => `이 차량의 최근 출품을 찾을 수 없습니다 — 대화 상자를 다시 열어 주세요 (${vis})`;
/** STUDIO_REQUEST picks_request refusals. */
export const PICKS_NONE = "저장한 사진 묶음을 찾을 수 없습니다 — [고른 사진 저장]을 다시 하세요";
export const PICKS_OTHER = "그 사진 묶음은 이 고객 · 이 차량 제시의 것이 아닙니다";
export const PICKS_VIS_MISMATCH = "사진 묶음과 차량 목록이 맞지 않습니다";
export const PICKS_PENDING = "고른 사진을 저장하는 중입니다 — 저장이 끝난 뒤 요청하세요";
export const PICKS_FAILED = "고른 사진 저장이 실패했습니다 — 다시 고르고 저장하세요";
export const PICKS_OLD = "저장한 지 7일이 지난 사진 묶음입니다 — 다시 고르고 저장하세요";
export const PICKS_USED = "이 사진 묶음으로 이미 페이지를 요청했습니다 — 새 페이지는 다시 고르고 저장하세요";
/** A saved pick makes a page within this many days of its answer. */
export const PICKS_VALID_DAYS = 7;

// kit 0.12.6: the inquiry flow in the chat (INQUIRY_SEARCH · PROPOSAL_DRAFT) and the photos of a search (SEARCH_THUMBS)
/** PROPOSAL_DRAFT takes the VIS of 1-20 picks. */
export const PROPOSAL_MAX_VIS = 20;
/** Thumbnail jobs a day of search results (view jobs - their own limit, beside THUMBS_PER_DAY). */
export const SEARCH_THUMBS_PER_DAY = 120;
/** Kit 0.12.10: [탐색] needs AAA's search (MQ) or its norm/ files - neither is set on this VM. */
export const INQUIRY_SEARCH_NO_MQ = "AAA 검색(MQ)도 AAA norm/ 자료도 설정되어 있지 않아 탐색할 수 없습니다";
export const inquirySearchBusy = (why: string): string => `지금 AAA 검색을 할 수 없습니다 — ${why}`.slice(0, 300);
export const inquirySearchFailed = (why: string): string => `AAA 검색이 답하지 않았습니다 — ${why}`.slice(0, 300);
/** Kit 0.12.10 (autoSearch): automatic searches a pass at most (each one AAA's search and up to 15 s of photo lookups); the rest wait. */
export const AUTO_SEARCH_PER_PASS = 2;
/** An automatic search that failed is tried again this much later (AUTO_SEARCH_TRIES in all - cloud/inquiries.ts). */
const AUTO_SEARCH_RETRY_MS = 10 * 60_000;
/** The cloud-sync service's switch (`sudo g9crm search auto on|off` - /etc/g9-crm/auto-search.env); no file = on. */
export const AUTO_SEARCH_ENV = "CRM_AUTO_SEARCH";
/** CRM_AUTO_SEARCH: on unless it reads "off" (any case, spaces around). */
export const autoSearchFromEnv = (env: Readonly<Record<string, string | undefined>>): boolean => (env[AUTO_SEARCH_ENV] ?? "").trim().toLowerCase() !== "off";
/** The stored search of an inquiry's automatic search: one per inquiry, whatever pass makes it. */
export const autoSearchId = (inquiryId: string): string => `S-${createHash("sha256").update(`crm-auto-search:${inquiryId}`).digest("hex").slice(0, 24)}`;
/** crm_auto_searches.reason of a customer who withdrew consent (the screen: "자동 탐색 안 함 — …"). */
export const AUTO_SEARCH_WITHDRAWN = "수신을 거부한 고객입니다";
/** Kit 0.12.10: MQ could not answer and the norm/ 대신 경로 could not be read either. */
export const inquirySearchNormFailed = (why: string | null, norm: string): string => `${why ? `AAA 검색 대신 norm/ 자료로 찾지 못했습니다 (${why}) — ` : ""}${norm}`.slice(0, 300);
export const PROPOSAL_NO_SEARCH = "저장한 검색이 없습니다 — 먼저 [탐색]으로 검색을 저장하세요";
/** PROPOSAL_DRAFT: VIS that are not among the picks of the inquiry's newest stored search (the first five named). */
export const proposalNotPicked = (vis: readonly string[]): string => `저장한 검색의 추천 차량이 아닙니다 (VIS ${vis.slice(0, 5).join(" ")}${vis.length > 5 ? ` 외 ${vis.length - 5}대` : ""})`;
export const proposalChannel = (why: string): string => `지금 이 고객에게 제시를 보낼 수 없습니다 — ${why}`;

// kit 0.12.5: the AAA marks (MARK_SET · MARK_CLEAR · MARK_LIST)
export const MARK_INQUIRY_MISSING = "문의가 없습니다";
export const MARK_INQUIRY_OTHER = "다른 고객의 문의입니다";
/** MARK_SET: none of the VIS has a lot in the inquiry's search results (or a stored lot) - the first five named. */
export const markNotFound = (vis: readonly string[]): string => `검색 결과에서 찾지 못한 차량입니다 (VIS ${vis.slice(0, 5).join(" ")}${vis.length > 5 ? ` 외 ${vis.length - 5}대` : ""})`;
/** MARK_SET's answer when cars were left out: how many went, how many were left out and why (VIS of the first five not found). */
export function markLeftOut(sent: number, notFound: readonly string[], skipped: number): string {
  const why = [
    ...(notFound.length ? [`검색 결과에서 찾지 못한 차량 ${notFound.length}대 (VIS ${notFound.slice(0, 5).join(" ")}${notFound.length > 5 ? " …" : ""})`] : []),
    ...(skipped ? [`수집기 출품 키가 없는 차량 ${skipped}대`] : []),
  ];
  return `AAA 추적 요청 ${sent}대 · 뺀 차량 ${notFound.length + skipped}대 — ${why.join(" · ")}`;
}

// kit 0.12.11: [사진 페이지 승인] on the dedicated address (STUDIO_APPROVE) and the T11 link drafts (4-1)
/** STUDIO_APPROVE from the Apps Script screen (its actor is the screen's word, not a proved sign-in): the same text as Code.gs. */
export const STUDIO_APPROVE_WEB_ONLY = "사진 페이지 승인은 전용 주소(g9-crm.web.app)에서만 — 이 화면은 VM 관리 화면 [웹 시안]";
/** A page whose approval request is not done yet (the studio service takes it within seconds). */
export const STUDIO_APPROVE_OPEN = "이 사진 페이지는 승인 중입니다 — 곧 '배포됨'으로 바뀝니다";
export const STUDIO_APPROVE_EXPIRED = "미리보기 기간이 지난 시안입니다 — 차량 제시에서 새로 요청하세요";
/**
 * STUDIO_APPROVE read more than 30 minutes after the press (kit 0.12.11 review - g9-crm-sync stopped between the web API's
 * write and its pass): not recorded, so a page is never released hours after the approver pressed.
 */
export const STUDIO_APPROVE_LATE = "승인 요청을 30분 안에 처리하지 못했습니다(VM 동기화가 멈췄었음) — 다시 [사진 페이지 승인]을 누르세요";
/**
 * 4-1 skipped for a customer who already has this page's link from staff (kit 0.12.11 review): a [링크 보내기] draft waiting,
 * approved or sent - not one rejected or cancelled before it went.
 */
export const AUTO_LINK_HAVE = "그 고객에게 이 페이지의 링크 초안을 이미 만들었습니다([링크 보내기]) — 자동 초안은 만들지 않음";
/** A T11 draft of the page for the customer is waiting in 발송 승인 already (the automatic one, or an earlier [링크 보내기]). */
export const LINK_DRAFT_PENDING = "링크 초안이 발송 승인에 있습니다 — 발송 승인에서 승인하거나 반려하세요";
/** The automatic link drafts of a pass at most (each runs every draft gate); the rest wait. */
export const AUTO_LINK_PER_PASS = 5;
/** The cloud-sync service's switch (`sudo g9crm studio pages link on|off` - /etc/g9-crm/studio-pages.env); unset = on. */
export const AUTO_LINK_ENV = "CRM_AUTO_LINK";
/** CRM_AUTO_LINK: on unless it reads "off" (any case, spaces around). */
export const autoLinkFromEnv = (env: Readonly<Record<string, string | undefined>>): boolean => (env[AUTO_LINK_ENV] ?? "").trim().toLowerCase() !== "off";
/** auto_link_reason of a page while the switch is off. */
export const AUTO_LINK_OFF = "배포 뒤 자동 링크 초안이 꺼져 있습니다 — [링크 보내기]로 만드세요 (켜기: sudo g9crm studio pages link on)";
export const AUTO_LINK_NO_T11 = "T11 차량 사진 페이지 안내가 사용 중이 아닙니다 — VM 에서 sudo g9crm templates approve T11";
/** The screen request id of a page's automatic T11 draft for a customer (its dispatch draft-<id>): one per page and customer. */
export const autoLinkId = (pageRequestId: string, customerId: string): string => `autolink-${createHash("sha256").update(`crm-auto-link:${pageRequestId}:${customerId}`).digest("hex").slice(0, 24)}`;

/**
 * STUDIO_APPROVE (kit 0.12.11): from the dedicated address only - the Apps Script actor is what that screen says, not a
 * proved sign-in (the role check is checkRequest's: approvers) - a page id and the plate · VIN label check ticked.
 */
function checkStudioApprove(r: Record<string, unknown>, out: CloudRequest): RequestCheck {
  if (out.via !== "web") return { ok: false, error: STUDIO_APPROVE_WEB_ONLY };
  if (typeof r.web_draft_id !== "string" || !STUDIO_REQUEST_ID_RE.test(r.web_draft_id)) return { ok: false, error: "사진 페이지 번호가 잘못되었습니다" };
  if (r.plate_checked !== true) return { ok: false, error: PLATE_CHECK_REQUIRED };
  out.web_draft_id = r.web_draft_id;
  out.plate_checked = true;
  return { ok: true, request: out };
}

/** A present, non-empty request field. */
const given = (v: unknown): boolean => v !== undefined && v !== null && v !== "";

/**
 * TEMPLATE_DRAFT: exactly one recipient (customer_id, or buyer_code as BUYER_TG_DRAFT), the type (T01 …) and the version
 * the screen read, the language (ko · en), up to 10 ERP rows (erp_vid), a STUDIO page id, the typed B/L · vessel · ETA
 * (checked) and the text as the screen shows it (1-1,000 characters).
 */
function checkTemplateRequest(r: Record<string, unknown>, out: CloudRequest): RequestCheck {
  if (given(r.customer_id) === given(r.buyer_code)) return { ok: false, error: "받는 사람은 고객 번호 또는 바이어 코드 중 하나입니다" };
  if (given(r.customer_id)) {
    const cid = str(r.customer_id, 200);
    if (!cid) return { ok: false, error: "고객 번호가 없습니다" };
    out.customer_id = cid;
  } else {
    if (!isBuyerCode(r.buyer_code)) return { ok: false, error: "바이어 코드는 1 ~ 80자입니다 (제어 문자 없이)" };
    out.buyer_code = r.buyer_code;
  }
  if (typeof r.type_id !== "string" || !TEMPLATE_ID_RE.test(r.type_id)) return { ok: false, error: "정형 문구 유형(T01 …)을 고르세요" };
  out.type_id = r.type_id;
  if (typeof r.version !== "number" || !Number.isInteger(r.version) || r.version < 1 || r.version > 9999) return { ok: false, error: "정형 문구 판 번호가 잘못되었습니다" };
  out.version = r.version;
  if (!(TEMPLATE_LANGS as readonly unknown[]).includes(r.lang)) return { ok: false, error: "언어는 ko 또는 en 입니다" };
  out.lang = r.lang as TemplateLang;
  if (given(r.erp_vids)) {
    const v = r.erp_vids;
    if (!Array.isArray(v) || v.length > MAX_ERP_ROWS) return { ok: false, error: `ERP 계약 줄은 ${MAX_ERP_ROWS}개까지입니다` };
    if (!v.every((x) => typeof x === "string" && x.trim() && [...x].length <= 80 && !/[\p{Cc}\p{Cf}]/u.test(x))) return { ok: false, error: "ERP 계약 줄 번호가 잘못되었습니다" };
    if (new Set(v).size !== v.length) return { ok: false, error: "같은 ERP 계약 줄이 두 번 있습니다" };
    if (v.length) out.erp_vids = [...(v as string[])];
  }
  if (given(r.web_draft_id)) {
    if (typeof r.web_draft_id !== "string" || !STUDIO_REQUEST_ID_RE.test(r.web_draft_id)) return { ok: false, error: "사진 페이지 번호가 잘못되었습니다" };
    out.web_draft_id = r.web_draft_id;
  }
  const m = checkManual(r.manual);
  if (!m.ok) return { ok: false, error: m.error };
  if (Object.keys(m.manual).length) out.manual = m.manual;
  if (r.body !== undefined && r.body !== null) {
    const body = typeof r.body === "string" ? r.body.replace(/\r\n?/gu, "\n").trim() : "";
    if (!body) return { ok: false, error: "보낼 메시지를 입력하세요" };
    if (textLen(body) > MAX_DRAFT_CHARS) return { ok: false, error: `메시지는 ${MAX_DRAFT_CHARS}자까지입니다` };
    out.body = body;
  }
  return { ok: true, request: out };
}

/**
 * STUDIO_REQUEST · STUDIO_PHOTOS · STUDIO_THUMBS: the customer, the dispatch whose card it came from (optional) and 1-50
 * VIS (STUDIO_THUMBS 1-10; upper case, no repeats); STUDIO_REQUEST may name the STUDIO_PICKS whose photos it takes.
 */
function checkStudioRequest(r: Record<string, unknown>, out: CloudRequest, max = MAX_PAGE_VIS, tooMany = `차량은 한 페이지에 ${MAX_PAGE_VIS}대까지입니다`): RequestCheck {
  const cid = str(r.customer_id, 200);
  if (!cid) return { ok: false, error: "고객 번호가 없습니다" };
  out.customer_id = cid;
  if (given(r.dispatch_id)) {
    const id = str(r.dispatch_id, 200);
    if (!id) return { ok: false, error: "발송 번호가 잘못되었습니다" };
    out.dispatch_id = id;
  }
  if (!Array.isArray(r.vis) || r.vis.length < 1) return { ok: false, error: "사진 페이지에 넣을 차량(VIS)을 하나 이상 고르세요" };
  if (r.vis.length > max) return { ok: false, error: tooMany };
  const vis = r.vis.map((x) => (typeof x === "string" ? x.trim().toUpperCase() : ""));
  if (!vis.every((x) => VIS_RE.test(x))) return { ok: false, error: "VIS 는 VIN 10 ~ 17번째 8자리입니다 (영문 대문자 · 숫자, I · O · Q 없음)" };
  if (new Set(vis).size !== vis.length) return { ok: false, error: "같은 VIS 가 두 번 있습니다" };
  out.vis = vis;
  if (out.kind === "STUDIO_REQUEST" && given(r.picks_request)) {
    if (typeof r.picks_request !== "string" || !REQUEST_ID_RE.test(r.picks_request)) return { ok: false, error: "사진 묶음 번호가 잘못되었습니다" };
    out.picks_request = r.picks_request;
  }
  return { ok: true, request: out };
}

/**
 * STUDIO_PICKS (kit 0.12.4): the customer, the dispatch (optional) and 1-50 cars, each with its thumbnail job (32 hex)
 * and the idx ticked (1-24 distinct integers 1-48, page order - the first is the cover), 300 photos in all - or `all`:
 * true with no idx (every photo of the car's newest lot, not counted in the 300). The screen names photos by job and idx
 * only; the VM looks up the lot and photo numbers.
 */
function checkPicksRequest(r: Record<string, unknown>, out: CloudRequest): RequestCheck {
  const cid = str(r.customer_id, 200);
  if (!cid) return { ok: false, error: "고객 번호가 없습니다" };
  out.customer_id = cid;
  if (given(r.dispatch_id)) {
    const id = str(r.dispatch_id, 200);
    if (!id) return { ok: false, error: "발송 번호가 잘못되었습니다" };
    out.dispatch_id = id;
  }
  if (!Array.isArray(r.picks) || r.picks.length < 1) return { ok: false, error: "고른 사진이 없습니다 — 썸네일에서 사진을 고르세요" };
  if (r.picks.length > PICKS_MAX_VIS) return { ok: false, error: `사진은 ${PICKS_MAX_VIS}대까지 고를 수 있습니다` };
  const picks: Array<{ vis: string; job: string; idx: number[]; all?: true }> = [];
  let total = 0;
  for (const p of r.picks as unknown[]) {
    const o = p && typeof p === "object" && !Array.isArray(p) ? (p as Record<string, unknown>) : null;
    const vis = typeof o?.vis === "string" ? o.vis.trim().toUpperCase() : "";
    if (!VIS_RE.test(vis)) return { ok: false, error: "VIS 는 VIN 10 ~ 17번째 8자리입니다 (영문 대문자 · 숫자, I · O · Q 없음)" };
    if (typeof o?.job !== "string" || !STUDIO_REQUEST_ID_RE.test(o.job)) return { ok: false, error: "썸네일 작업 번호가 잘못되었습니다" };
    if (o.all !== undefined && o.all !== null && o.all !== false && o.all !== true) return { ok: false, error: "사진 전부(all) 값이 잘못되었습니다" };
    if (o.all === true) {
      // every photo of the car's newest lot: no idx (an empty list is taken as none)
      if (o.idx !== undefined && o.idx !== null && !(Array.isArray(o.idx) && o.idx.length === 0)) return { ok: false, error: "사진 전부(all)를 고른 차량에는 고른 사진 번호를 함께 보내지 않습니다" };
      if (picks.some((x) => x.vis === vis)) return { ok: false, error: "같은 VIS 가 두 번 있습니다" };
      picks.push({ vis, job: o.job, idx: [], all: true });
      continue;
    }
    const idx = o.idx;
    if (!Array.isArray(idx) || idx.length < 1 || idx.length > PICKS_MAX_PER_CAR) return { ok: false, error: `한 차량에 사진을 1 ~ ${PICKS_MAX_PER_CAR}장 고르세요` };
    if (!idx.every((i) => Number.isInteger(i) && i >= 1 && i <= 48) || new Set(idx).size !== idx.length) return { ok: false, error: "고른 사진 번호가 잘못되었습니다" };
    if (picks.some((x) => x.vis === vis)) return { ok: false, error: "같은 VIS 가 두 번 있습니다" };
    total += idx.length;
    picks.push({ vis, job: o.job, idx: [...(idx as number[])] });
  }
  if (total > PICKS_MAX_PHOTOS) return { ok: false, error: `고른 사진은 모두 ${PICKS_MAX_PHOTOS}장까지입니다` };
  out.picks = picks;
  return { ok: true, request: out };
}

/**
 * MARK_SET · MARK_CLEAR · MARK_LIST (kit 0.12.5): the customer, the inquiry (the CRM inquiry id - MARK_REF_RE, as the
 * collector takes it) and, for MARK_SET, 1-200 VIS (upper case, no repeats) - the cars ticked in the inquiry's results.
 */
function checkMarkRequest(r: Record<string, unknown>, out: CloudRequest): RequestCheck {
  const cid = str(r.customer_id, 200);
  if (!cid) return { ok: false, error: "고객 번호가 없습니다" };
  out.customer_id = cid;
  const inquiry = typeof r.inquiry_id === "string" ? r.inquiry_id.trim() : "";
  if (!inquiry) return { ok: false, error: "문의 번호가 없습니다" };
  if (!MARK_REF_RE.test(inquiry)) return { ok: false, error: "문의 번호가 잘못되었습니다" };
  out.inquiry_id = inquiry;
  if (out.kind !== "MARK_SET") return { ok: true, request: out };
  if (!Array.isArray(r.vis) || r.vis.length < 1) return { ok: false, error: "추적할 차량(VIS)을 하나 이상 고르세요" };
  if (r.vis.length > MARK_SET_MAX) return { ok: false, error: `추적은 한 번에 ${MARK_SET_MAX}대까지입니다` };
  const vis = r.vis.map((x) => (typeof x === "string" ? x.trim().toUpperCase() : ""));
  if (!vis.every((x) => VIS_RE.test(x))) return { ok: false, error: "VIS 는 VIN 10 ~ 17번째 8자리입니다 (영문 대문자 · 숫자, I · O · Q 없음)" };
  if (new Set(vis).size !== vis.length) return { ok: false, error: "같은 VIS 가 두 번 있습니다" };
  out.vis = vis;
  return { ok: true, request: out };
}

/**
 * INQUIRY_SEARCH · PROPOSAL_DRAFT (customer_id, inquiry_id; PROPOSAL_DRAFT the VIS of 1-20 picks) and SEARCH_THUMBS
 * (inquiry_id or search_id - one of them - and 1-10 VIS) - kit 0.12.6.
 */
function checkFlowRequest(r: Record<string, unknown>, out: CloudRequest): RequestCheck {
  const kind = out.kind;
  const visList = (max: number, none: string, many: string): RequestCheck | null => {
    if (!Array.isArray(r.vis) || r.vis.length < 1) return { ok: false, error: none };
    if (r.vis.length > max) return { ok: false, error: many };
    const vis = r.vis.map((x) => (typeof x === "string" ? x.trim().toUpperCase() : ""));
    if (!vis.every((x) => VIS_RE.test(x))) return { ok: false, error: "VIS 는 VIN 10 ~ 17번째 8자리입니다 (영문 대문자 · 숫자, I · O · Q 없음)" };
    if (new Set(vis).size !== vis.length) return { ok: false, error: "같은 VIS 가 두 번 있습니다" };
    out.vis = vis;
    return null;
  };
  const inquiry = typeof r.inquiry_id === "string" ? r.inquiry_id.trim() : "";
  if (kind === "SEARCH_THUMBS") {
    const search = typeof r.search_id === "string" ? r.search_id.trim() : "";
    if (!!inquiry === !!search) return { ok: false, error: "문의 번호 또는 임의 검색 번호 중 하나가 필요합니다" };
    if (inquiry && !MARK_REF_RE.test(inquiry)) return { ok: false, error: "문의 번호가 잘못되었습니다" };
    if (search && !REQUEST_ID_RE.test(search)) return { ok: false, error: "임의 검색 번호가 잘못되었습니다" };
    if (inquiry) out.inquiry_id = inquiry;
    else out.search_id = search;
    return visList(THUMBS_MAX_VIS, "사진을 볼 차량(VIS)을 하나 이상 고르세요", THUMBS_TOO_MANY) ?? { ok: true, request: out };
  }
  const cid = str(r.customer_id, 200);
  if (!cid) return { ok: false, error: "고객 번호가 없습니다" };
  out.customer_id = cid;
  if (!inquiry) return { ok: false, error: "문의 번호가 없습니다" };
  if (!MARK_REF_RE.test(inquiry)) return { ok: false, error: "문의 번호가 잘못되었습니다" };
  out.inquiry_id = inquiry;
  if (kind === "INQUIRY_SEARCH") return { ok: true, request: out };
  return visList(PROPOSAL_MAX_VIS, "제시할 차량(VIS)을 하나 이상 고르세요", `제시는 한 번에 ${PROPOSAL_MAX_VIS}대까지입니다`) ?? { ok: true, request: out };
}

/** BUYER_LINK · BUYER_UNLINK · TG_CONTACT_LINK · TG_CONTACT_DISMISS · BUYER_TG_DRAFT · ERP_SYNC · DEAL_ERP_LINK. */
function checkBuyerRequest(r: Record<string, unknown>, out: CloudRequest): RequestCheck {
  const kind = out.kind;
  if (kind === "ERP_SYNC") return { ok: true, request: out };
  if (kind === "BUYER_LINK" || kind === "BUYER_UNLINK") {
    const cid = str(r.customer_id, 200);
    if (!cid) return { ok: false, error: "고객 번호가 없습니다" };
    out.customer_id = cid;
  }
  if (kind === "TG_CONTACT_LINK" || kind === "TG_CONTACT_DISMISS") {
    const uid = tgUserIdText(r.tg_user_id);
    if (!uid) return { ok: false, error: "Telegram 사용자 ID 가 없습니다" };
    out.tg_user_id = uid;
  }
  if (kind === "BUYER_LINK" || kind === "TG_CONTACT_LINK" || kind === "BUYER_TG_DRAFT") {
    if (r.buyer_code === undefined || r.buyer_code === null || r.buyer_code === "") return { ok: false, error: "바이어 코드가 없습니다" };
    if (!isBuyerCode(r.buyer_code)) return { ok: false, error: "바이어 코드는 1 ~ 80자입니다 (제어 문자 없이)" };
    out.buyer_code = r.buyer_code;
  }
  if (kind === "BUYER_TG_DRAFT") {
    const text = typeof r.text === "string" ? r.text.trim() : "";
    if (!text) return { ok: false, error: "보낼 메시지를 입력하세요" };
    if (textLen(text) > MAX_DRAFT_CHARS) return { ok: false, error: `메시지는 ${MAX_DRAFT_CHARS}자까지입니다` };
    out.text = text;
  }
  if (kind === "DEAL_ERP_LINK") {
    if (typeof r.deal_id !== "string" || !DEAL_ID_RE.test(r.deal_id) || r.deal_id.length > 40) return { ok: false, error: "거래 번호가 없습니다" };
    out.deal_id = r.deal_id;
    const no = typeof r.contract_no === "string" ? r.contract_no.trim() : "";
    if (!no) return { ok: false, error: "ERP 계약서 번호가 없습니다" };
    if (textLen(no) > MAX_CONTRACT_NO || /[\u0000-\u001f\u007f-\u009f]/u.test(no)) return { ok: false, error: `ERP 계약서 번호는 ${MAX_CONTRACT_NO}자까지입니다 (제어 문자 없이)` };
    out.contract_no = no;
  }
  return { ok: true, request: out };
}

/** A request the domain refused (answered ok:false); anything else is retried on the next pass. */
class Refused extends Error {}

/** `purge`: an INQUIRY_TEST - its request file (the typed text, unredacted) is deleted once the answer is written. */
type RequestResult = ({ ok: true; result?: string } | { ok: false; error: string }) & { purge?: boolean };

export interface PassReport {
  /** New requests answered this pass. */
  requests: number;
  ok: number;
  rejected: number;
  /** Requests left for the next pass: an unexpected error, or another pass is handling them. */
  deferred: number;
  /** State files written this pass (approvals, messages, inquiries, customers, summary). */
  uploaded: string[];
  pending_approvals: number;
  messages: number;
  /** Real inquiries and tests in inquiries.json. */
  inquiries: number;
  /** Customers and deals in customers.json. */
  customers: number;
  deals: number;
  /** Deals moved to 탐색 / 제시 by themselves this pass - kit 0.12.9: and by the ERP (erp/deal-stages.ts, erpAutoStage). */
  auto_moves: number;
  /** Kit 0.12.10: inquiries searched by themselves this pass (autoSearch). */
  auto_searches?: number;
  /** ERP buyers in buyers.json. */
  buyers: number;
}

/** The ERP day-close ledger sync as the pass drives it (erp/sync.ts ErpDriveSync). */
export interface ErpSyncLike {
  tick(now: Date, opts?: { force?: boolean }): Promise<ErpSyncReport | null>;
}

export interface CloudBridgeOptions {
  store: ObjectStore;
  approvers: readonly string[];
  now?: () => Date;
  kitVersion?: string;
  /** summary.json is written at least this often even when unchanged (0 = only on change). Default 600. */
  heartbeatSeconds?: number;
  /** Error lines: request ids, error classes and counts only. */
  log?: (line: string) => void;
  /** Builds inquiries.json and runs INQUIRY_TEST; give it the AAA norm/ backend when CRM_AAA_NORM_BUCKET is set. */
  inquiries?: InquiryExporter;
  /** An INQUIRY_TEST is answered "시간 초과" after this long (default 120 s). */
  testTimeoutMs?: number;
  /**
   * TG_SEND_ENABLED: Telegram drafts and approvals are allowed (approval queues the message for the tg-user sender);
   * false: both are refused with TG_SEND_REFUSED. Default false.
   */
  telegramSend?: boolean;
  /**
   * Kit 0.12.11: the cancel window of a Telegram approval (CRM_SEND_DELAY_SECONDS - the cloud-sync service passes 30
   * unless it is set); default 0 here (queued for the sender's next pass, as before).
   */
  sendDelaySeconds?: number;
  /** The ERP ledger sync (ERP_DRIVE_FOLDER set), ticked every pass and forced by ERP_SYNC; null/absent = off. */
  erp?: ErpSyncLike | null;
  /** The buyer relink runs at most this often (default RELINK_MINUTES; 0 = every pass). */
  relinkMinutes?: number;
  /**
   * STUDIO_REQUEST (kit 0.12.0): the web draft chain's request side (studio/flow.ts with a publish-only /studio client);
   * null/absent or without a publisher = refused with what to set up.
   */
  studio?: StudioRequester | null;
  /**
   * The STUDIO_PHOTOS of a pass wait at most this long together for their photos.ready, after the pass's requests and
   * before its state files (default PHOTO_WAIT_MS).
   */
  photoWaitMs?: number;
  /** The loop's stop signal (SIGTERM): a pass waiting for photos.ready stops waiting. */
  signal?: AbortSignal;
  /**
   * Kit 0.12.4: the thumbnail fetcher runs beside the loop (an X5 connection, CRM_THUMBS not off) - STUDIO_THUMBS can be
   * asked; else refused with `off` (default THUMBS_OFF).
   */
  thumbs?: { available: boolean; off?: string | null } | null;
  /**
   * Kit 0.12.7: the dedicated screen's copy of the state files (cloud/web-api.ts StateMirror) - every state file as the
   * bucket holds it after this pass, so both screens read the same content.
   */
  mirror?: { set(name: string, text: string): void } | null;
  /**
   * Kit 0.12.9: the ERP's documents link open deals and move them forward each pass (erp/deal-stages.ts erpDealSync,
   * actor crm:erp). The cloud-sync service sets it from CRM_ERP_AUTO_STAGE (on unless "off"); default false here, so
   * the ERP only suggests (stage_hint) as in kit 0.12.8.
   */
  erpAutoStage?: boolean;
  /**
   * Kit 0.12.10 (owner 2026-10-26 ③): new customer inquiries are searched by themselves and stored (autoSearch). The
   * cloud-sync service sets it from CRM_AUTO_SEARCH (on unless "off"); default false here.
   */
  autoSearch?: boolean;
  /**
   * Kit 0.12.11 (4-1): a released customer page gets its T11 link draft by itself (autoLink). The cloud-sync service sets
   * it from CRM_AUTO_LINK (on unless "off"); default false here - the pages are then marked skipped with AUTO_LINK_OFF.
   */
  autoLink?: boolean;
  /**
   * Kit 0.12.11: the tg-worker's status file (telegram/status.ts tgStatusFileToRead - CRM_TG_STATUS_FILE or the worker
   * unit's path), read for summary.json telegram_receive; null/absent = not read.
   */
  tgStatusFile?: string | null;
}

/** What the bridge needs of studio/flow.ts WebDraftFlow (kit 0.12.5: its marks too). */
export type StudioRequester = Pick<WebDraftFlow, "canRequest" | "requestOffText" | "sendingOffText" | "customerPages" | "request" | "photosInfo" | "waitPhotoInfo" | "photosExtract" | "marks">;

export class CloudBridge {
  readonly crm: CrmRepository;
  readonly messages: MessageRepository;
  private readonly approvals: DispatchApprovals;
  private readonly now: () => Date;
  private readonly log: (line: string) => void;
  /** State file -> hash of its content without generated_at, and when it was written (as far as this process knows). */
  private readonly written = new Map<string, { hash: string; at: number }>();
  private readonly attempts = new Map<string, number>();
  /** Who holds a request claim (crm_cloud_requests.claimed_by): one value per bridge object. */
  private readonly passId = `cloud-sync:${process.pid}:${randomBytes(6).toString("hex")}`;
  readonly inquiries: InquiryExporter;
  readonly deals: DealRepository;
  /** state/tests/<id>.json -> its generation and entry, as read from the bucket. */
  private readonly tests = new Map<string, { generation: string; entry: CloudInquiry | null }>();
  /** Telegram drafts and approvals are allowed (TG_SEND_ENABLED). */
  readonly telegramSend: boolean;
  /** An ERP_SYNC request came in: this pass's ERP tick imports now. */
  private erpForce = false;
  /** When this process last ran the buyer relink (ms; 0 = not yet). */
  private lastRelink = 0;
  /** This pass's photos.info request ids: waited for together after the requests (waitPhotos). */
  private photoWaits: string[] = [];
  /** The dedicated screen's accounts (crm_web_users), read when a pass has requests (kit 0.12.7). */
  private webUsers: WebUsers = new Map();
  /** Kit 0.12.11: automatic link drafts that failed unexpectedly, by page (three tries, then the page is marked skipped). */
  private readonly linkTries = new Map<string, number>();

  constructor(
    readonly db: Db,
    private readonly opts: CloudBridgeOptions,
  ) {
    this.now = opts.now ?? (() => new Date());
    this.log = opts.log ?? ((line) => console.error(line));
    this.crm = new CrmRepository(db);
    this.messages = new MessageRepository(db);
    this.telegramSend = opts.telegramSend === true;
    this.approvals = new DispatchApprovals(this.crm, () => this.now().toISOString(), { telegramSend: this.telegramSend, sendDelaySeconds: opts.sendDelaySeconds ?? 0 });
    this.inquiries = opts.inquiries ?? new InquiryExporter({ log: this.log });
    this.deals = new DealRepository(db);
  }

  /**
   * One pass: requests first, then the ERP ledger and the buyer links, then the automatic moves (탐색 · 제시; kit 0.12.9 the
   * ERP's documents on open deals when erpAutoStage), then the state files.
   */
  async runOnce(): Promise<PassReport> {
    const report: PassReport = { requests: 0, ok: 0, rejected: 0, deferred: 0, uploaded: [], pending_approvals: 0, messages: 0, inquiries: 0, customers: 0, deals: 0, auto_moves: 0, buyers: 0, auto_searches: 0 };
    await this.processRequests(report);
    await this.waitPhotos();
    await this.erpTick();
    await this.relink();
    // kit 0.12.10: new customer inquiries searched by themselves - before the moves, so a deal of one moves to 탐색 now
    // (a failure here never stops the pass either - the inquiries wait for the next one)
    if (this.opts.autoSearch === true) {
      try {
        await this.autoSearch(report);
      } catch (err) {
        this.log(`cloud-sync auto search error=${(err as Error).name || "Error"}`);
      }
    }
    // kit 0.12.11 (4-1): a released customer page's T11 link draft, by itself - a failure never stops the pass
    try {
      await this.autoLink();
    } catch (err) {
      this.log(`cloud-sync auto link error=${(err as Error).name || "Error"}`);
    }
    // 탐색 · 제시 move on by themselves (PRD Q73); a failure here never stops the pass
    try {
      report.auto_moves = (await this.deals.autoAdvance(this.now().toISOString())).length;
    } catch (err) {
      this.log(`cloud-sync deals auto error=${(err as Error).name || "Error"}`);
    }
    // kit 0.12.9: the ERP's documents link and move open deals (erp/deal-stages.ts) - counted with the automatic moves
    if (this.opts.erpAutoStage === true) await this.erpDeals(report);
    const tests = await this.loadTests();
    const state = await buildCloudState(this.db, {
      now: this.now, inquiries: this.inquiries, tests, telegramSend: this.telegramSend, sendDelaySeconds: this.approvals.sendDelaySeconds,
      erpConfigured: !!this.opts.erp, erpAutoStage: this.opts.erpAutoStage === true, autoSearch: this.opts.autoSearch === true,
      tgStatusFile: this.opts.tgStatusFile ?? null,
      customerPages: this.opts.studio?.customerPages === true,
      photoInfoAvailable: this.opts.studio?.canRequest === true,
      photoInfoOff: !this.opts.studio ? STUDIO_NOT_CONFIGURED : this.opts.studio.canRequest ? null : this.opts.studio.sendingOffText ?? STUDIO_NOT_CONFIGURED,
      thumbs: this.thumbsSwitch(),
      marksAvailable: this.opts.studio?.marks.canRequest === true,
      marksOff: this.opts.studio ? this.opts.studio.marks.requestOffText : MARKS_OFF_TEXT,
      ...(this.opts.kitVersion ? { kitVersion: this.opts.kitVersion } : {}),
    });
    report.pending_approvals = state.summary.counts.pending_approvals;
    report.messages = state.messages.messages.length;
    report.inquiries = state.inquiries.inquiries.length;
    report.customers = state.customers.customers.length;
    report.deals = state.customers.deals.length;
    report.buyers = state.buyers.buyers.length;
    for (const key of ["approvals", "messages", "inquiries", "customers", "buyers", "templates", "web_pages", "photo_info", "photo_picks", "marks", "summary"] as const) {
      if (await this.upload(STATE_FILES[key], state[key], key === "summary")) report.uploaded.push(key);
    }
    return report;
  }

  /** Whether STUDIO_THUMBS can be asked (kit 0.12.4) and, when not, why. */
  private thumbsSwitch(): CloudThumbsSwitch {
    const t = this.opts.thumbs;
    return t?.available ? { available: true, off: null } : { available: false, off: t?.off ?? THUMBS_OFF };
  }

  /**
   * The pass's STUDIO_PHOTOS wait for their photos.ready together: one photoWaitMs from now for all of them (not one each -
   * the requests behind them and the state files are not held up per dialog), cut short by the stop signal. An answer in
   * that time is in this pass's photo_info.json; a later one in a later pass's.
   */
  private async waitPhotos(): Promise<void> {
    const ids = this.photoWaits;
    this.photoWaits = [];
    const flow = this.opts.studio;
    if (!ids.length || !flow) return;
    const end = Date.now() + (this.opts.photoWaitMs ?? PHOTO_WAIT_MS);
    for (const id of ids) {
      const row = await flow.waitPhotoInfo(id, Math.max(0, end - Date.now()), undefined, this.opts.signal);
      if (!row?.answered_at) this.log(`cloud-sync studio photos.info request=${id.slice(0, 12)} sent, no answer yet`);
    }
  }

  /** The ERP ledger sync's tick (forced after an ERP_SYNC request); counts and the error class are logged, nothing else. */
  private async erpTick(): Promise<void> {
    const erp = this.opts.erp;
    if (!erp) return;
    const force = this.erpForce;
    this.erpForce = false;
    try {
      const r = await erp.tick(this.now(), { force });
      if (r) this.log(`cloud-sync erp status=${r.status} buyers=${r.buyers} contracts=${r.contracts}`);
    } catch (err) {
      this.log(`cloud-sync erp error=${(err as Error).name || "Error"}`);
    }
  }

  /**
   * Kit 0.12.9: the ERP's documents on the open deals (erp/deal-stages.ts erpDealSync: 견적번호 → 계약번호, the automatic
   * link, the forward moves); a line with the counts only when something happened, the error class on a failure - a
   * failure here never stops the pass.
   */
  private async erpDeals(report: PassReport): Promise<void> {
    try {
      const r = await erpDealSync(this.db, this.now());
      report.auto_moves += r.moves.length;
      if (r.refs || r.links || r.moves.length || r.failed) {
        this.log(`cloud-sync erp-deals refs=${r.refs} links=${r.links} moves=${r.moves.length}${r.failed ? ` failed=${r.failed} error=${r.errors.join(",")}` : ""}`);
      }
    } catch (err) {
      this.log(`cloud-sync erp-deals error=${(err as Error).name || "Error"}`);
    }
  }

  /** The buyer relink every relinkMinutes (buyers/link.ts); a line only when a link or a contact match changed. */
  private async relink(): Promise<void> {
    const now = this.now();
    const every = (this.opts.relinkMinutes ?? RELINK_MINUTES) * 60_000;
    if (this.lastRelink && now.getTime() - this.lastRelink < every) return;
    // a failing relink is tried again on the next interval, not on every pass
    this.lastRelink = now.getTime();
    try {
      const r = await relinkBuyers(this.db, now);
      if (relinkChanged(r)) this.log(`cloud-sync relink ${relinkLine(r)}`);
    } catch (err) {
      this.log(`cloud-sync relink error=${(err as Error).name || "Error"}`);
    }
  }

  private async processRequests(report: PassReport): Promise<void> {
    const objects = await this.opts.store.list(REQUESTS_PREFIX);
    const done = new Set(objects.filter((o) => o.name.endsWith(DONE_SUFFIX)).map((o) => o.name.slice(REQUESTS_PREFIX.length, -DONE_SUFFIX.length)));
    const todo = objects
      .filter((o) => o.name.endsWith(".json") && !o.name.endsWith(DONE_SUFFIX))
      .map((o) => ({ ...o, id: o.name.slice(REQUESTS_PREFIX.length, -".json".length) }))
      // nested names and names no request id could have are not requests; they are left alone
      .filter((o) => !o.id.includes("/") && o.id.length > 0 && o.id.length <= 128 && !/[\u0000-\u001f\u007f]/u.test(o.id))
      .filter((o) => !done.has(o.id))
      .sort((a, b) => a.time_created.localeCompare(b.time_created) || a.name.localeCompare(b.name));
    if (todo.length) {
      await this.db.query("DELETE FROM crm_cloud_requests WHERE claimed_at < $1", [new Date(this.now().getTime() - CLAIM_KEEP_MS).toISOString()]);
      // roles are read for every pass with requests: an account turned off is refused from its next request on
      this.webUsers = await new WebUserRepository(this.db).map();
    }
    for (const o of todo) {
      // a valid id is claimed in the database first: another pass on the same id waits, an answered id is not applied again
      const claim = REQUEST_ID_RE.test(o.id) ? await this.claim(o.id) : ({ kind: "mine" } as const);
      if (claim.kind === "busy") {
        report.deferred += 1;
        continue;
      }
      let result: RequestResult;
      if (claim.kind === "finished") {
        result = claim.result;
        // an answered INQUIRY_TEST: its result file is there (written before the claim was finished)
        if (result.ok && (await this.opts.store.list(testFileName(o.id))).some((x) => x.name === testFileName(o.id))) result = { ok: true, result: testFileName(o.id), purge: true };
        // an answered STUDIO_THUMBS · SEARCH_THUMBS whose done file was lost (the bucket failing, a stop before it was
        // written): the screen reads the job from the answer - its own job (the id from the request's), else the request
        // is run again (the job it reused comes back, or the reason it cannot now)
        else if (result.ok && THUMB_KINDS.has((await this.requestKind(o.id, o.size)) ?? "")) {
          try {
            const own = thumbJobId(o.id);
            const again: RequestResult = (await new ThumbJobRepository(this.db).get(own)) ? { ok: true, result: thumbStateName(own) } : await this.handle(o.id, o.size);
            if (!again.ok || again.result) result = again;
          } catch (err) {
            const n = (this.attempts.get(o.id) ?? 0) + 1;
            this.attempts.set(o.id, n);
            this.log(`cloud-sync request ${o.id} error=${(err as Error).name || "Error"} attempt=${n}`);
            if (n < MAX_ATTEMPTS) {
              report.deferred += 1;
              continue;
            }
          }
          this.attempts.delete(o.id);
        }
        // a [보내기] (kit 0.12.11) whose done file was lost: whether it went at once, from its draft (the result line is not kept)
        else if (result.ok && (await this.sendNowAsked(o.id, o.size))) result = await this.sendNowAgain(o.id);
      } else {
        try {
          result = await this.handle(o.id, o.size);
        } catch (err) {
          const n = (this.attempts.get(o.id) ?? 0) + 1;
          this.attempts.set(o.id, n);
          this.log(`cloud-sync request ${REQUEST_ID_RE.test(o.id) ? o.id : "(bad id)"} error=${(err as Error).name || "Error"} attempt=${n}`);
          if (n < MAX_ATTEMPTS) {
            if (REQUEST_ID_RE.test(o.id)) await this.release(o.id);
            report.deferred += 1;
            continue;
          }
          result = { ok: false, error: "처리하지 못했습니다 — VM 로그를 확인하세요" };
        }
        this.attempts.delete(o.id);
        if (REQUEST_ID_RE.test(o.id)) await this.finish(o.id, result);
      }
      const answer: CloudDone = { schema_version: 1, id: o.id, ok: result.ok, ...(result.ok ? (result.result ? { result: result.result } : {}) : { error: result.error }), at: this.now().toISOString() };
      // created only when absent: a request is answered once (null = another pass wrote it first)
      if ((await this.opts.store.putJson(`${REQUESTS_PREFIX}${o.id}${DONE_SUFFIX}`, answer, { ifGenerationMatch: 0 })) === null) continue;
      if (result.purge) await this.opts.store.delete(o.name);
      report.requests += 1;
      if (result.ok) report.ok += 1;
      else report.rejected += 1;
    }
  }

  /** Whether a request file is a [보내기] (send_now on a draft) - an answered request's, read again (kit 0.12.11). */
  private async sendNowAsked(fileId: string, size: number): Promise<boolean> {
    if (size > MAX_REQUEST_BYTES) return false;
    const text = await this.opts.store.getText(`${REQUESTS_PREFIX}${fileId}.json`);
    if (text === null) return false;
    try {
      const r = JSON.parse(text) as { kind?: unknown; send_now?: unknown } | null;
      return r?.send_now === true && typeof r.kind === "string" && SEND_NOW_KINDS.has(r.kind);
    } catch {
      return false;
    }
  }

  /** The answer of a [보내기] answered before: approved = sent at once, else the draft waits in 발송 승인 (SEND_NOW_HELD). */
  private async sendNowAgain(id: string): Promise<RequestResult> {
    const row = await this.crm.getDispatch(`draft-${id}`);
    return row?.status === "approved" ? { ok: true } : { ok: true, result: SEND_NOW_HELD };
  }

  /** The kind a request file names (null when it cannot be read or is not JSON) - an answered request's, read again. */
  private async requestKind(fileId: string, size: number): Promise<string | null> {
    if (size > MAX_REQUEST_BYTES) return null;
    const text = await this.opts.store.getText(`${REQUESTS_PREFIX}${fileId}.json`);
    if (text === null) return null;
    try {
      const kind = (JSON.parse(text) as { kind?: unknown } | null)?.kind;
      return typeof kind === "string" ? kind : null;
    } catch {
      return null;
    }
  }

  /** Take the request: new (mine), taken over from a dead pass (mine), being handled by another pass (busy), or answered before (finished). */
  private async claim(id: string): Promise<{ kind: "mine" | "busy" } | { kind: "finished"; result: RequestResult }> {
    const now = this.now();
    const inserted = await this.db.query(
      "INSERT INTO crm_cloud_requests (request_id, claimed_by, claimed_at) VALUES ($1, $2, $3) ON CONFLICT (request_id) DO NOTHING RETURNING request_id",
      [id, this.passId, now.toISOString()],
    );
    if (inserted.rows.length) return { kind: "mine" };
    const { rows } = await this.db.query<{ ok: boolean | null; error: string | null }>("SELECT ok, error FROM crm_cloud_requests WHERE request_id = $1", [id]);
    const row = rows[0];
    if (row && row.ok !== null) return { kind: "finished", result: row.ok ? { ok: true } : { ok: false, error: row.error ?? "처리하지 못했습니다" } };
    const taken = await this.db.query(
      `UPDATE crm_cloud_requests SET claimed_by = $2, claimed_at = $3
        WHERE request_id = $1 AND finished_at IS NULL AND (claimed_by = $2 OR claimed_at < $4) RETURNING request_id`,
      [id, this.passId, now.toISOString(), new Date(now.getTime() - CLAIM_STALE_MS).toISOString()],
    );
    return { kind: taken.rows.length ? "mine" : "busy" };
  }

  private async finish(id: string, result: RequestResult): Promise<void> {
    await this.db.query("UPDATE crm_cloud_requests SET finished_at = $2, ok = $3, error = $4 WHERE request_id = $1", [
      id,
      this.now().toISOString(),
      result.ok,
      result.ok ? null : result.error.slice(0, 200),
    ]);
  }

  /** Give a claim back after an unexpected error, so the next pass tries again. */
  private async release(id: string): Promise<void> {
    await this.db.query("DELETE FROM crm_cloud_requests WHERE request_id = $1 AND claimed_by = $2 AND finished_at IS NULL", [id, this.passId]);
  }

  private async handle(fileId: string, size: number): Promise<RequestResult> {
    if (size > MAX_REQUEST_BYTES) return { ok: false, error: "요청 파일이 너무 큽니다" };
    const text = await this.opts.store.getText(`${REQUESTS_PREFIX}${fileId}.json`);
    if (text === null) throw new Error("request disappeared");
    if (Buffer.byteLength(text, "utf8") > MAX_REQUEST_BYTES) return { ok: false, error: "요청 파일이 너무 큽니다" };
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return { ok: false, error: "요청 형식이 잘못되었습니다" };
    }
    const purge = (raw as { kind?: unknown } | null)?.kind === "INQUIRY_TEST" ? { purge: true } : {};
    const checked = checkRequest(raw, fileId, this.opts.approvers, this.webUsers);
    if (!checked.ok) {
      // an old screen's deal request that the bridge before the upgrade applied but never answered (stopped or failed
      // between the commit and finish, taken over here) is answered as applied - only one never applied is refused: a
      // 0.12.5 screen's (STAGE_TABLE_OLD), a 0.12.8 screen's deal without an inquiry or edit of the 견적 (kit 0.12.9)
      if (UPGRADE_REFUSALS.has(checked.error) && (await this.dealApplied((raw as { kind?: unknown }).kind, fileId))) return { ok: true };
      return { ...checked, ...purge };
    }
    try {
      const file = await this.apply(checked.request);
      return file ? { ok: true, result: file, ...purge } : { ok: true, ...purge };
    } catch (err) {
      if (err instanceof Refused) return { ok: false, error: err.message, ...purge };
      throw err;
    }
  }

  /** DEAL_CREATE · DEAL_STAGE · DEAL_EDIT: the row this request id wrote (its deal / its stage or edit event) is already there. */
  private async dealApplied(kind: unknown, id: string): Promise<boolean> {
    const table = kind === "DEAL_CREATE" ? "crm_deals" : kind === "DEAL_STAGE" || kind === "DEAL_EDIT" ? "crm_deal_events" : null;
    if (!table) return false;
    const { rows } = await this.db.query(`SELECT 1 FROM ${table} WHERE request_id = $1`, [id]);
    return rows.length > 0;
  }

  /** Run one checked request; an INQUIRY_TEST returns its result file. */
  private async apply(req: CloudRequest): Promise<string | void> {
    // kit 0.12.11 (gap G3): web:<address> for what the dedicated address sent, apps-script:<address> for the Apps Script screen
    const by = screenActor(req);
    if (req.kind === "INQUIRY_TEST") return this.inquiryTest(req);
    // kit 0.12.11 ([보내기]): the draft as [승인 요청] makes it, then its approval in the same pass
    if (req.send_now === true && SEND_NOW_KINDS.has(req.kind)) return this.sendNow(req, by);
    if (req.kind === "DEAL_CREATE" || req.kind === "DEAL_STAGE" || req.kind === "DEAL_EDIT" || req.kind === "CUSTOMER_NOTE") {
      if (by.length > 80) throw new Refused("담당자 계정 이름이 너무 깁니다 (80자까지)");
      try {
        await this.applyDeal(req, by);
      } catch (err) {
        if (err instanceof DealError) throw new Refused(err.message);
        throw err;
      }
      return;
    }
    if (req.kind === "MESSAGE_DRAFT") return this.draft(req, by, req.customer_id!);
    if (req.kind === "STUDIO_APPROVE") return this.studioApprove(req);
    if (req.kind === "TEMPLATE_DRAFT" || req.kind === "STUDIO_REQUEST" || req.kind === "STUDIO_PHOTOS" || req.kind === "STUDIO_THUMBS" || req.kind === "STUDIO_PICKS") {
      if (by.length > 80) throw new Refused("담당자 계정 이름이 너무 깁니다 (80자까지)");
      try {
        if (req.kind === "TEMPLATE_DRAFT") await this.templateDraft(req, by);
        else if (req.kind === "STUDIO_PHOTOS") await this.studioPhotos(req, by);
        else if (req.kind === "STUDIO_THUMBS") return await this.studioThumbs(req, by);
        else if (req.kind === "STUDIO_PICKS") await this.studioPicks(req, by);
        else await this.studioRequest(req, by);
      } catch (err) {
        if (err instanceof TemplateError || err instanceof DraftGateError || err instanceof BuyerLinkError || err instanceof DraftInputError) throw new Refused(err.message);
        throw err;
      }
      return;
    }
    if (req.kind === "INQUIRY_SEARCH" || req.kind === "PROPOSAL_DRAFT" || req.kind === "SEARCH_THUMBS") {
      if (by.length > 80) throw new Refused("담당자 계정 이름이 너무 깁니다 (80자까지)");
      try {
        if (req.kind === "INQUIRY_SEARCH") return await this.inquirySearch(req, by);
        if (req.kind === "PROPOSAL_DRAFT") return await this.proposalDraft(req, by);
        return await this.searchThumbs(req, by);
      } catch (err) {
        if (err instanceof DraftGateError) throw new Refused(err.message);
        throw err;
      }
    }
    if (req.kind === "MARK_SET" || req.kind === "MARK_CLEAR" || req.kind === "MARK_LIST") {
      if (by.length > 80) throw new Refused("담당자 계정 이름이 너무 깁니다 (80자까지)");
      try {
        return await this.marks(req, by);
      } catch (err) {
        if (err instanceof MarkInputError) throw new Refused(err.message);
        throw err;
      }
    }
    if (BUYER_KINDS.has(req.kind)) {
      if (by.length > 80) throw new Refused("담당자 계정 이름이 너무 깁니다 (80자까지)");
      try {
        await this.applyBuyer(req, by);
      } catch (err) {
        if (err instanceof BuyerLinkError || err instanceof ErpError) throw new Refused(err.message);
        throw err;
      }
      return;
    }
    if (req.kind === "DISPATCH_APPROVE" || req.kind === "DISPATCH_REJECT") {
      const id = req.dispatch_id!;
      const want = req.kind === "DISPATCH_APPROVE" ? "approved" : "rejected";
      if (by.length > 80) throw new Refused("승인자 계정 이름이 너무 깁니다 (80자까지)");
      try {
        if (want === "approved") await this.approvals.approve(id, { by, note: req.note ?? null, confirmAccount: req.confirm_account === true });
        else await this.approvals.reject(id, { by, note: req.note ?? null });
      } catch (err) {
        if (err instanceof ConsentWithdrawnError || err instanceof SendUnavailableError || err instanceof DraftGateError) throw new Refused(err.message);
        if (err instanceof DispatchStateError) {
          const row = (await this.crm.listDispatches()).find((d) => d.dispatch_id === id);
          if (!row) throw new Refused("발송이 없습니다");
          // the same decision by the same person already went through (an answer lost on an earlier pass) - kit 0.12.11: a
          // decision an earlier kit recorded as apps-script:<x> is the same person's as web:<x>
          if (row.status === want && (row.decided_by === by || sameScreenPerson(row.decided_by, by))) return;
          throw new Refused(row.status === "approved" ? "이미 승인한 발송입니다" : "이미 반려한 발송입니다");
        }
        if (err instanceof RangeError) throw new Refused("승인자 계정 이름이 잘못되었습니다");
        throw err;
      }
      return;
    }
    if (req.kind === "DISPATCH_CANCEL") {
      // kit 0.12.11 ([보내기 취소]): an approved Telegram send inside its window; one cancelled before is done. The dedicated
      // address's is done by the web API at once (answered there - this pass never sees it); here the Apps Script screen's
      const refused = await cancelRequest(this.approvals, req);
      if (refused) throw new Refused(refused);
      return;
    }
    const m = await this.messages.getMessage(req.message_id!);
    if (!m) throw new Refused("메시지가 없습니다");
    if (req.kind === "MESSAGE_STAGE") {
      // staff's stage of a conversation message: the label of the training data, never a deal move (owner: "모두 제안")
      if (!m.customer_id) throw new Refused("고객 대화의 메시지가 아닙니다");
      if (by.length > 80) throw new Refused("담당자 계정 이름이 너무 깁니다 (80자까지)");
      await new MessageStageRepository(this.db).setManual(m.message_id, req.stage!, by, this.now().toISOString(), req.id);
      return;
    }
    if (req.kind === "MESSAGE_STATE") {
      await this.messages.setState(m.message_id, { state: req.state!, by, assignee: by, note: req.note ?? null });
      return;
    }
    if (m.direction !== "in") throw new Refused("고객 메시지만 분류합니다");
    // file objects and parts of the file labels that stay are kept (the screen sends label codes only)
    const objects: LabelDraft["objects"] = {};
    const parts: LabelDraft["parts"] = {};
    for (const h of m.labels) {
      if (!isFileLabel(h.label) || !req.labels!.includes(h.label)) continue;
      const o = (h.objects ?? []).filter((x): x is FileObject => (FILE_OBJECTS as readonly string[]).includes(x));
      const p = (h.parts ?? []).filter((x): x is FilePart => (FILE_PARTS as readonly string[]).includes(x));
      if (o.length) objects[h.label] = o;
      if (p.length) parts[h.label] = p;
    }
    const draft: LabelDraft = { labels: req.labels!, objects, parts, state: req.state ?? m.state, note: req.note ?? "" };
    let labels: LabelHit[];
    try {
      labels = manualLabels(m, draft);
    } catch (err) {
      throw new Refused((err as Error).message);
    }
    // an opt-out added here is recorded as a withdrawal, as on the admin screen
    const addsOptOut = req.labels!.includes("other.opt_out") && !m.labels.some((h) => h.label === "other.opt_out") && m.customer_id;
    const consent: ConsentRecord | null = addsOptOut
      ? { customer_id: m.customer_id!, channel: m.channel, purpose: "all", status: "revoked", method: "staff_relabel", evidence: m.message_id, recorded_by: by.slice(0, 80), at: m.sent_at }
      : null;
    await this.messages.relabel(m.message_id, { labels, state: draft.state, by, note: draft.note || null, consent });
  }

  /** DEAL_CREATE · DEAL_STAGE · DEAL_EDIT · CUSTOMER_NOTE; an evidence message must be the deal's customer's, and is marked done. */
  private async applyDeal(req: CloudRequest, by: string): Promise<void> {
    const at = this.now().toISOString();
    const evidence = async (customerId: string): Promise<string | null> => {
      if (!req.message_id) return null;
      const m = await this.messages.getMessage(req.message_id);
      if (!m) throw new Refused("근거 메시지가 없습니다");
      if (m.customer_id !== customerId) throw new Refused("근거 메시지가 이 거래의 고객 메시지가 아닙니다");
      return m.message_id;
    };
    const done = async (id: string | null) => {
      if (id) await this.messages.setState(id, { state: "done", by, assignee: by, note: null });
    };
    if (req.kind === "CUSTOMER_NOTE") {
      await this.deals.addNote({ customer_id: req.customer_id!, text: req.note!, by, at, request_id: req.id });
      return;
    }
    if (req.kind === "DEAL_CREATE") {
      const mid = await evidence(req.customer_id!);
      // kit 0.12.8: the inquiry it starts from - the customer's own (kit 0.12.9: every checked DEAL_CREATE names one) -
      // and its 탐색 대상 as it reads now (kept on the deal)
      if (!req.inquiry_id) throw new Refused(DEAL_NEEDS_INQUIRY);
      const inquiry = await this.flowInquiry(req);
      const target = targetSnapshot(inquiryTarget(inquiry).label);
      await this.deals.create({
        customer_id: req.customer_id!, title: req.title!, stage: req.stage ?? 1, currency: req.currency ?? null, offer_amount: req.offer_amount ?? null, message_id: mid, note: req.note ?? null,
        inquiry_id: inquiry.inquiry_id, target, by, at, request_id: req.id,
      });
      await done(mid);
      return;
    }
    const deal = await this.deals.getDeal(req.deal_id!);
    if (!deal) throw new Refused("거래가 없습니다");
    if (req.kind === "DEAL_STAGE") {
      const mid = await evidence(deal.customer_id);
      await this.deals.moveStage({ deal_id: deal.deal_id, stage: req.stage!, amount: req.amount ?? null, paid_on: req.paid_on ?? null, proposal: req.proposal ?? null, doc: req.doc ?? null, message_id: mid, note: req.note ?? null, by, at, request_id: req.id });
      await done(mid);
      return;
    }
    const r = await this.deals.edit({ deal_id: deal.deal_id, changes: req.fields!, note: req.note ?? null, by, at, request_id: req.id });
    if (!r.changed.length) throw new Refused("바뀐 항목이 없습니다");
  }

  /**
   * Kit 0.12.11 (owner 2026-10-26 ①, PRD R18 A plan - [보내기]): a draft with send_now from an approver on the dedicated
   * address (checkRequest). Nothing is made for a customer on another channel (no sender - SEND_NOW_WHATSAPP) or while
   * Telegram sending is off (TG_SEND_REFUSED); otherwise the draft is made exactly as [승인 요청] makes it (the same
   * refusals - and a text with G9's account without confirm_account is refused before it, recordDraft), then approved in
   * the same pass (approveNow). A request run again finds its draft and approves it once.
   */
  private async sendNow(req: CloudRequest, by: string): Promise<string | void> {
    if (by.length > 80) throw new Refused("승인자 계정 이름이 너무 깁니다 (80자까지)");
    const id = `draft-${req.id}`;
    if (!(await this.crm.getDispatch(id))) {
      // a buyer's draft (BUYER_TG_DRAFT, a boilerplate with buyer_code) goes to the buyer's Telegram customer; a customer's
      // to that customer's channel - one without a sender is refused first, whatever the Telegram switch
      const customer = req.kind !== "BUYER_TG_DRAFT" && !req.buyer_code && req.customer_id ? await this.crm.getCustomer(req.customer_id) : null;
      if (customer && customer.channel.trim().toLowerCase() !== "telegram") throw new Refused(SEND_NOW_WHATSAPP);
      if (!this.telegramSend) throw new Refused(TG_SEND_REFUSED);
      try {
        if (req.kind === "MESSAGE_DRAFT") await this.draft(req, by, req.customer_id!);
        else if (req.kind === "TEMPLATE_DRAFT") await this.templateDraft(req, by);
        else await this.applyBuyer(req, by);
      } catch (err) {
        if (err instanceof TemplateError || err instanceof DraftGateError || err instanceof BuyerLinkError || err instanceof DraftInputError || err instanceof ErpError) {
          throw new Refused(err.message);
        }
        throw err;
      }
    }
    return this.approveNow(req, by, id);
  }

  /**
   * The approval of a [보내기]'s draft: only when the text the VM made is the one the screen showed (data.screen_sha256 -
   * the VM's slots as {{slot}} - against shown_sha256), then DispatchApprovals.approve with every gate as on the card (by
   * web:<address>, note SEND_NOW_NOTE, confirm_account as ticked; a Telegram send waits out its cancel window). Anything
   * that stops it leaves the draft on the 발송 승인 card and answers the request done with why (SEND_NOW_DIFFERS,
   * sendNowHeld); the same person's approval found again (an answer lost) is done. Kit 0.12.11 review (L5): not more than
   * SEND_NOW_MAX_AGE_MS after the press (req.at; none or unreadable counts as too old) - held with SEND_NOW_STALE.
   */
  private async approveNow(req: CloudRequest, by: string, id: string): Promise<string | void> {
    const decided = (row: DispatchRow): string | void => {
      if (row.status === "approved" && (row.decided_by === by || sameScreenPerson(row.decided_by, by))) return;
      return sendNowHeld(row.status === "approved" ? "이미 승인된 발송입니다" : "이미 반려된 발송입니다");
    };
    const row = await this.crm.getDispatch(id);
    if (!row) throw new Error("send-now draft missing");
    if (row.status !== "pending_approval") return decided(row);
    const pressed = Date.parse(req.at ?? "");
    if (Number.isNaN(pressed) || this.now().getTime() - pressed > SEND_NOW_MAX_AGE_MS) return sendNowHeld(SEND_NOW_STALE);
    const vm = typeof row.screen_sha256 === "string" ? row.screen_sha256 : textSha256(String(row.body ?? ""));
    if (vm !== req.shown_sha256) return SEND_NOW_DIFFERS;
    try {
      await this.approvals.approve(id, { by, note: SEND_NOW_NOTE, confirmAccount: req.confirm_account === true });
    } catch (err) {
      if (err instanceof ConsentWithdrawnError || err instanceof SendUnavailableError || err instanceof DraftGateError) return sendNowHeld(err.message);
      // decided by someone else meanwhile (the card's [승인] · [반려]): as it stands now
      if (err instanceof DispatchStateError) {
        const now = await this.crm.getDispatch(id);
        if (!now) throw err;
        return decided(now);
      }
      throw err;
    }
  }

  /**
   * MESSAGE_DRAFT (and BUYER_TG_DRAFT for the buyer's Telegram customer): a dispatch waiting for approval, kind draft
   * (the typed text as its body, no lots), id draft-<request id> so a retried request records nothing new. A Telegram
   * customer: only while TG_SEND_ENABLED is true (else TG_SEND_REFUSED - checked first, with no template wording:
   * Telegram has none), and with no 24-hour window - the company account writes as a person. WhatsApp: refused outside
   * the 24-hour window (free text can only answer a customer's message - after that only approved templates, PRD Q71).
   * Both: refused after an opt-out newer than the customer's last message (or with no message from them since) - the
   * rule approval and the tg-user sender check again (v6/approvals.ts withdrawnCustomers). Nothing is sent here:
   * approval enqueues it like any dispatch (a Telegram one also into the tg-user send queue), and WA_SEND_ENABLED stays
   * false.
   *
   * Kit 0.12.0: a customer linked to an ERP buyer carries data.buyer_code (MESSAGE_DRAFT too - the buyer-wide opt-out
   * applies at the draft, its approval and its send), and the draft gates run (recordDraft).
   */
  private async draft(req: CloudRequest, by: string, customerId: string, extra: Record<string, unknown> = {}): Promise<void> {
    if (by.length > 80) throw new Refused("담당자 계정 이름이 너무 깁니다 (80자까지)");
    const customer = await this.crm.getCustomer(customerId);
    if (!customer) throw new Refused("고객이 없습니다");
    const now = this.now();
    if (customer.channel.trim().toLowerCase() === "telegram") {
      if (!this.telegramSend) throw new Refused(TG_SEND_REFUSED);
    } else {
      const contact = await this.messages.waContact(customer.customer_id);
      const last = contact ? Date.parse(contact.last_inbound_at) : NaN;
      if (Number.isNaN(last) || last + WINDOW_HOURS * 3_600_000 <= now.getTime()) {
        throw new Refused("24시간 창이 닫혀 있습니다 — 고객이 마지막으로 보낸 때부터 24시간이 지나 자유 메시지는 보낼 수 없습니다 (승인된 템플릿만)");
      }
    }
    if ((await withdrawnCustomers(this.db, [customer.customer_id])).size) throw new Refused("수신을 거부한 고객입니다 — 메시지를 보낼 수 없습니다");
    const buyerCode = typeof extra.buyer_code === "string" ? extra.buyer_code : ((await linkedBuyer(this.db, customer.customer_id))?.code ?? null);
    if (buyerCode && (await buyerWithdrawn(this.db, buyerCode))) throw new Refused(BUYER_WITHDRAWN);
    try {
      await this.recordDraft({ req, by, customer, body: req.text!, subject: "직접 작성", buyerCode, data: extra });
    } catch (err) {
      if (err instanceof DraftGateError) throw new Refused(err.message);
      throw err;
    }
  }

  /**
   * The draft dispatch draft-<request id> (kind draft, one recipient, no lots) after the text checks of every draft
   * (messages/gates.ts checkDraftText: invisible characters, account-like numbers - G9's seller account sets
   * data.account_included), with data.first_contact ([최초 연락]) and data.buyer_code when the customer is linked to a
   * buyer. A retried request records nothing new.
   */
  private async recordDraft(p: {
    req: CloudRequest; by: string; customer: Customer; body: string; subject: string; buyerCode: string | null; data: Record<string, unknown>;
    erpVids?: readonly string[]; manual?: ManualValues | null; requireAccount?: boolean;
    /** [보내기] (kit 0.12.11): the text as the screen showed it, when it is not the body (a boilerplate type's VM slots). */
    screen?: string;
  }): Promise<void> {
    const id = p.customer.customer_id;
    const page = p.data.web_page && typeof p.data.web_page === "object" ? (p.data.web_page as { request_id: string; live_url: string }) : null;
    const { account_included } = await checkDraftText(this.db, p.body, {
      customerId: id, buyerCode: p.buyerCode, erpVids: p.erpVids ?? [], manual: p.manual ?? null, webPage: page, requireAccount: p.requireAccount === true,
    });
    // [보내기] (kit 0.12.11): G9's account goes out at once only with the tick of the same press - refused before the draft
    // is made, so pressing again with the tick makes one draft
    if (p.req.send_now === true && account_included && p.req.confirm_account !== true) throw new DraftGateError(ACCOUNT_CONFIRM_REQUIRED);
    // kit 0.12.11: one link draft of a page waiting per customer - the automatic one (4-1) or an earlier [링크 보내기]; last,
    // so a draft that could not go anyway says its own reason
    if (page) {
      const waiting = await this.db.query(
        "SELECT 1 FROM crm_dispatches WHERE status = 'pending_approval' AND data->'web_page'->>'request_id' = $1 AND data->'recipient_ids'->>0 = $2 LIMIT 1",
        [page.request_id, id],
      );
      if (waiting.rows.length) throw new Refused(LINK_DRAFT_PENDING);
    }
    const first = (await firstContacts(this.db, [id])).has(id);
    await this.crm.recordDispatch({
      dispatch_id: `draft-${p.req.id}`,
      inquiry_id: null,
      channel: p.customer.channel,
      created_at: this.now().toISOString(),
      kind: "draft",
      subject: p.subject,
      body: p.body,
      recipient_ids: [id],
      lot_keys: [],
      items: [],
      currency: null,
      drafted_by: p.by,
      ...p.data,
      ...(p.buyerCode ? { buyer_code: p.buyerCode } : {}),
      first_contact: first,
      account_included,
      ...(p.req.note ? { note: p.req.note } : {}),
      // [보내기]: the fingerprint of the text in the screen's form, compared with shown_sha256 before the approval
      ...(p.req.send_now === true ? { screen_sha256: textSha256(p.screen ?? p.body) } : {}),
    });
  }

  /**
   * TEMPLATE_DRAFT (kit 0.12.0, messages/templates.ts): a draft from a boilerplate type, Telegram only. The recipient is
   * the customer, or the buyer's Telegram customer (as BUYER_TG_DRAFT); the type must be the screen's version and
   * active; the VM fills the slots from their sources - the screen sends references only (erp_vids, the STUDIO page,
   * the typed T08 values) - and renders the text. A `body` that differs from that render is the screen's edit
   * (data.template.edited): the same checks apply to it, a page link must stand in it once, every ERP value must stand
   * in it as the VM reads it now, and a type with {{g9_bank}} (T04) is never edited. Kit 0.12.0 review: an answer type
   * (T01 · T02) is refused for a first contact; a type with {{amount}} takes every line of each contract named and
   * only a contract currency the mirror has an amount in (KRW · USD). Consent: the draft rule
   * and the buyer-wide opt-out; a proposal (T11, or any page link) also the marketing rule (Q105). Then the draft gates
   * and the dispatch: subject = the type's Korean name, data.template = {type_id, version, name_ko, lang, purpose, vars,
   * erp_vids, fingerprint, edited, erp_close_date, manual?} (references and the fingerprint - no ERP value copy),
   * data.web_page = {request_id, live_url} for a page link.
   */
  private async templateDraft(req: CloudRequest, by: string): Promise<void> {
    // sending off: refused before anything is created (Telegram is the only sending channel)
    if (!this.telegramSend) throw new Refused(TG_SEND_REFUSED);
    // a retried request whose dispatch is there already: done
    if ((await this.db.query("SELECT 1 FROM crm_dispatches WHERE dispatch_id = $1", [`draft-${req.id}`])).rows.length) return;
    const now = this.now();
    // the type first (nothing is created for a request that cannot go): the version the screen showed, still active
    const t = await new TemplateRepository(this.db).get(req.type_id!, req.version!);
    if (!t || t.status !== "active") throw new Refused(`정형 문구 ${req.type_id} v${req.version} 은(는) 지금 쓰는 판이 아닙니다 — 화면을 새로 고친 뒤 다시 고르세요`);
    const problem = templateProblem(t);
    if (problem) throw new Refused(`정형 문구를 쓸 수 없습니다 — ${problem}`);
    let customerId = req.customer_id ?? null;
    if (req.buyer_code) {
      if (await buyerWithdrawn(this.db, req.buyer_code)) throw new Refused(BUYER_WITHDRAWN);
      customerId = (await telegramCustomerForBuyer(this.db, req.buyer_code, { by, now })).customer_id;
    }
    const customer = customerId ? await this.crm.getCustomer(customerId) : null;
    if (!customer) throw new Refused("고객이 없습니다");
    if (customer.channel.trim().toLowerCase() !== "telegram") throw new Refused("정형 문구는 Telegram 고객에게만 보냅니다 (WhatsApp 발송기 전)");
    const id = customer.customer_id;
    const lang = req.lang!;
    const vars = t.variables.map((v) => v.name);
    // a type that answers the customer's message, to someone the company has never been in touch with (Q111)
    if (ANSWER_TYPES.has(t.type_id) && (await firstContacts(this.db, [id])).has(id)) {
      throw new Refused(`처음 연락하는 고객입니다 — ${t.type_id} ${t.name_ko}은(는) 고객이 보낸 메시지에 답하는 문구라 쓸 수 없습니다 (T10 감사 · 서비스 유형 · 직접 작성을 쓰세요)`);
    }
    // the values, from their sources only
    const link = await linkedBuyer(this.db, id);
    const buyerCode = link?.code ?? null;
    const erpBuyer = link?.in_erp ? link.code : null;
    const values: Record<string, string | null> = { company: COMPANY_NAME };
    // where the name comes from: the ERP's the screen shows too, a profile name is a slot the screen leaves to the VM
    let nameSource: string | null = null;
    if (vars.includes("buyer_name")) {
      const name = await buyerNameFor(this.db, id, erpBuyer);
      values.buyer_name = name.name;
      nameSource = name.source;
    }
    let erpVids: string[] = [];
    if (usesErp(vars)) {
      if (!erpBuyer) throw new Refused("이 고객은 ERP 바이어에 연결되어 있지 않습니다 — 먼저 [바이어 연결] 후 그 바이어의 계약 줄을 고르세요");
      if (!req.erp_vids?.length) throw new Refused("ERP 계약 줄을 하나 이상 고르세요");
      const rows = await contractRows(this.db, req.erp_vids);
      checkContractRows(rows, req.erp_vids, erpBuyer, t.type_id);
      Object.assign(values, erpValues(rows, lang).values);
      if (vars.includes("amount") || vars.includes("currency")) {
        // the contract amount: every line of each contract, in the contract's own currency
        if (await missingContractLines(this.db, rows, erpBuyer)) throw new Refused(CONTRACT_LINES_MISSING);
        if (!values.amount || !values.currency) throw new Refused(AMOUNT_UNKNOWN);
      }
      erpVids = [...new Set(req.erp_vids)];
    }
    // the seller row read once: its block goes in the text, its last four digits in the screen's form ([보내기], g9BankSlot)
    const seller = vars.includes("g9_bank") ? await readSeller(this.db) : null;
    if (vars.includes("g9_bank")) {
      const block = bankBlock(seller, lang);
      if (!block) throw new Refused("ERP 판매자 계좌가 없습니다 — ERP 원장의 판매자 설정(settings.seller) 은행 · 계좌를 확인하고 다시 불러오세요");
      values.g9_bank = block;
    }
    const manual: ManualValues = {};
    for (const k of ["bl_no", "vessel", "eta"] as const) {
      if (!vars.includes(k)) continue;
      values[k] = req.manual?.[k] ?? null;
      if (req.manual?.[k]) manual[k] = req.manual[k];
    }
    let page: PageLink | null = null;
    if (vars.includes("page_url")) {
      if (!req.web_draft_id) throw new Refused("보낼 사진 페이지를 고르세요");
      page = await pageLink(this.db, req.web_draft_id, id, now);
      values.page_url = page.live_url;
    }
    // the VM's render counts; a different text from the screen is an edit, checked the same way. The screen fills
    // {{buyer_name}} only with the ERP buyer's name and otherwise leaves the slot to the VM (TEMPLATES-8): an edit may
    // keep that slot, which gets the name the VM put in its own render
    const rendered = renderTemplate(t, lang, values);
    const screen = req.body !== undefined && vars.includes("buyer_name") && values.buyer_name ? req.body.replaceAll("{{buyer_name}}", values.buyer_name) : req.body;
    const edited = screen !== undefined && screen !== rendered.trim();
    const body = edited ? screen! : rendered;
    if (edited && textLen(body) > MAX_DRAFT_CHARS) throw new Refused(`메시지는 ${MAX_DRAFT_CHARS}자까지입니다 (VM 이 넣은 이름까지)`);
    // G9's account goes out only as the VM wrote it (the screen does not offer the edit either)
    if (edited && vars.includes("g9_bank")) throw new Refused("G9 계좌가 든 유형은 고칠 수 없습니다 — VM 이 만든 글 그대로 보냅니다");
    if (edited && body.includes("{{")) throw new Refused("고친 문구에 채우지 않은 자리({{)가 있습니다");
    // an edit keeps every ERP value as the VM reads it now (a screen opened before the day-close import holds old ones)
    if (edited) {
      const lost = vars.filter((v) => VARIABLES[v]?.source === "erp" && typeof values[v] === "string" && values[v] !== "" && !body.includes(values[v]!));
      if (lost.length) throw new Refused(`고친 문구에 VM 이 ERP 에서 읽은 값이 없습니다(${lost.map((v) => VARIABLES[v]!.label).join(" · ")}) — 화면을 새로 고친 뒤 다시 만드세요 (ERP 값을 빼려면 직접 작성으로 쓰세요)`);
    }
    if (page && urlCount(body, page.live_url) !== 1) throw new Refused("본문에 사진 페이지 주소가 정확히 한 번 있어야 합니다");
    // consent: the draft rule, the buyer as one person, and for a proposal the marketing rule (Q105)
    if ((await withdrawnCustomers(this.db, [id])).size) throw new Refused("수신을 거부한 고객입니다 — 메시지를 보낼 수 없습니다");
    if (buyerCode && (await buyerWithdrawn(this.db, buyerCode))) throw new Refused(BUYER_WITHDRAWN);
    if (t.purpose === "proposal" || page) {
      if ((await proposalWithdrawn(this.db, [id])).size) throw new Refused(PROPOSAL_WITHDRAWN);
      if (buyerCode && (await buyerProposalWithdrawn(this.db, buyerCode))) throw new Refused(BUYER_PROPOSAL_WITHDRAWN);
    }
    const template = {
      type_id: t.type_id,
      version: t.version,
      name_ko: t.name_ko,
      lang,
      purpose: t.purpose,
      vars,
      erp_vids: erpVids,
      fingerprint: await templateFingerprint(this.db, { erp_vids: erpVids, vars, buyer_code: buyerCode }),
      ...(vars.includes("g9_bank") ? { seller_fingerprint: await sellerFingerprint(this.db) } : {}),
      edited,
      erp_close_date: usesErp(vars) ? await erpCloseDate(this.db) : null,
      ...(Object.keys(manual).length ? { manual } : {}),
    };
    // [보내기] (kit 0.12.11): the text as the screen showed it - its own edit as sent, else the VM's render with the slots the
    // screen leaves to the VM as {{slot}} (G9's account always - kit 0.12.11 review: as {{g9_bank:<last 4 digits>}} of the
    // account this pass puts in -, the name when it is not the ERP buyer's - TEMPLATES-8)
    let shown: string | undefined;
    if (req.send_now === true) {
      const vmSlots = vars.filter((v) => v === "g9_bank" || (v === "buyer_name" && nameSource !== "erp"));
      shown = req.body ?? renderTemplate(t, lang, { ...values, ...Object.fromEntries(vmSlots.map((v) => [v, `${SLOT_MARK[0]}${v}${SLOT_MARK[1]}`])) })
        .replace(SLOT_MARK_G, (_m, name: string) => (name === "g9_bank" ? g9BankSlot(seller?.account_digits ?? "") : `{{${name}}}`))
        .trim();
    }
    await this.recordDraft({
      req, by, customer, body, subject: t.name_ko, buyerCode, erpVids, manual, requireAccount: vars.includes("g9_bank"), screen: shown,
      data: { template, ...(page ? { web_page: { request_id: page.request_id, live_url: page.live_url } } : {}) },
    });
  }

  /**
   * STUDIO_REQUEST (kit 0.12.0, Q104): a STUDIO page of the customer's vehicles - the VIS go to STUDIO as reference
   * values (draft.request {stockIds}, reason manual, audience customer - studio/flow.ts); the collector fills in the
   * normalized values and the photos (owner 2026-10-19: from STUDIO 0.3.0 and its new release the K Car · 오토벨 · KOLON
   * auction photos it extracted and G9's own sets, the approver checking plate · VIN label, masking optional; before
   * them G9's own sets only) - a page without any is not sent (messages/gates.ts PAGE_NO_PHOTOS); STUDIO_PHOTOS shows
   * what each car has before the request. Refused first: a VIS the CRM's lot data does not know (counted). KOLON vehicles
   * go since kit 0.12.3 (and 1:1 vehicle proposals take KOLON lots since kit 0.12.4 - owner 2026-10-19). The STUDIO
   * request id comes from the screen's request id, so a retried request makes no second page; crm_web_draft_links
   * (written with the request row) says whom it is for, and the site takes one customer's page at a time (flow.request -
   * the web keeps one CRM draft per site in review). Without the MQ /studio settings: refused with what to set up. Only
   * for a Telegram customer: the page link goes only as T11 to the customer it was requested for. Off by default (kit
   * 0.12.0, STUDIO_CUSTOMER_PAGES - studio/settings.ts): until STUDIO 0.3.0, the web install kit 0.1.10 and the
   * collector's new release are installed a customer's page goes to the public promo site (its stock section replaced,
   * its Facebook / Instagram posts queued, earlier links changed) - refused with that reason until the owner turns
   * customer pages on.
   */
  private async studioRequest(req: CloudRequest, by: string): Promise<void> {
    const flow = this.opts.studio ?? null;
    if (!flow) throw new Refused(STUDIO_NOT_CONFIGURED);
    if (!flow.customerPages) throw new Refused(CUSTOMER_PAGES_OFF_TEXT);
    if (!flow.canRequest) throw new Refused(flow.sendingOffText ?? STUDIO_NOT_CONFIGURED);
    const customer = await this.crm.getCustomer(req.customer_id!);
    if (!customer) throw new Refused("고객이 없습니다");
    // the page link goes only as T11 to the Telegram customer it was requested for: nothing to release for anyone else
    if (customer.channel.trim().toLowerCase() !== "telegram") {
      throw new Refused("사진 페이지 링크는 Telegram 고객에게만 보냅니다 — 이 고객에게는 보낼 수 없어 요청하지 않습니다 (바이어의 Telegram 고객 화면에서 요청하세요)");
    }
    await this.checkDispatchOf(req, customer.customer_id);
    const vis = req.vis!;
    await this.checkKnownVis(vis);
    // kit 0.12.4: the photos picked on the thumbnails and saved by the collector (STUDIO_PICKS) - the page is requested
    // with the pick's draft request id, which the collector keys them by
    const pick = req.picks_request ? await this.pickFor(req, customer.customer_id, vis) : null;
    const requestId = pick ? pick.draft_request_id : createHash("sha256").update(`crm-cloud-request:${req.id}`).digest("hex").slice(0, 32);
    // the link row goes in with the request row; the site takes one customer's page at a time (flow.request)
    const r = await flow.request({ reason: "manual", ref: { stockIds: vis }, requestedBy: by, requestId, link: { customer_id: customer.customer_id, dispatch_id: req.dispatch_id ?? null, created_by: by } });
    // one page per pick: a second screen request with it (two at once included) is refused
    if (pick && !(await new PhotoPickRepository(this.db).markUsed(pick.pick_id, req.id, this.now().toISOString()))) throw new Refused(PICKS_USED);
    if (!r.sent) this.log(`cloud-sync studio request=${r.row.request_id.slice(0, 12)} recorded, not confirmed by MQ (g9-crm-studio sends it again)`);
  }

  /**
   * STUDIO_APPROVE (kit 0.12.11, owner 2026-10-26 ① "VM 보관 + 로그인 토큰"): an approver's [사진 페이지 승인] on the
   * dedicated address (checkRequest: via web, the approver role, the plate · VIN label check; the web API: a Google
   * sign-in within 30 minutes). The bridge never holds the STUDIO 승인키: it records the request on the draft row
   * (WebDraftRepository.requestApproval - the proved address, the check, this request's id) and the studio service, the
   * one process with the key the owner registered on the VM, approves it within seconds (studio/vm-key.ts). Refused
   * first, in Korean: customer pages off, no such page, a public promo draft (never this way - the admin screen's key
   * form), a page not waiting for approval or with a request open, its preview past, no photo, and what the studio
   * service last said of the key (quiet, none, blocked, no web function, another account's key). The same request again
   * (a pass that stopped before its answer) is done.
   */
  private async studioApprove(req: CloudRequest): Promise<void> {
    if (this.opts.studio?.customerPages !== true) throw new Refused(CUSTOMER_PAGES_APPROVE_OFF);
    const drafts = new WebDraftRepository(this.db);
    const row = await drafts.get(req.web_draft_id!);
    if (!row) throw new Refused("사진 페이지가 없습니다 — 화면을 새로 고치세요");
    if (row.approve_request_id === req.id) return;
    // the press (the web API's `at`), not this pass: a request read long after it (g9-crm-sync stopped meanwhile) is not
    // released hours later - and g9-crm-studio's 30 minutes (REQUEST_STALE_MS) count from the press too
    const pressed = Date.parse(req.at ?? "");
    const nowMs = this.now().getTime();
    if (!Number.isFinite(pressed) || nowMs - pressed > REQUEST_STALE_MS) throw new Refused(STUDIO_APPROVE_LATE);
    if (row.audience !== "customer" || !(await drafts.linksOf(row.request_id)).length) throw new Refused(STUDIO_APPROVE_PUBLIC);
    if (row.status === "released") throw new Refused("이미 배포된 사진 페이지입니다");
    if (row.status === "approving" || (row.approve_request_id && !row.approve_request_done_at)) throw new Refused(STUDIO_APPROVE_OPEN);
    if (row.status !== "ready" && row.status !== "approve_failed") throw new Refused(`승인할 수 있는 상태가 아닙니다 (${DRAFT_STATUS_TEXT[row.status]})`);
    if (row.expire_time && Date.parse(row.expire_time) <= this.now().getTime()) throw new Refused(STUDIO_APPROVE_EXPIRED);
    if (!pagePhotos(row.counts)) throw new Refused(NO_PHOTOS_REFUSED);
    // the address the Firebase token proved (the web API's actor - with a "web:" in front should a later kit write one)
    const email = req.actor.replace(/^web:/u, "").trim().toLowerCase();
    const off = studioApproveOff(await readStudioKeyStatus(this.db), this.now(), email);
    if (off) throw new Refused(off);
    const r = await drafts.requestApproval(row.request_id, { by: email, screenRequest: req.id, at: new Date(Math.min(pressed, nowMs)).toISOString() });
    if (r === "open") throw new Refused(STUDIO_APPROVE_OPEN);
    if (r === "not-ready") throw new Refused("승인할 수 있는 상태가 아닙니다 — 화면을 새로 고치세요");
    this.log(`cloud-sync studio approve request=${row.request_id.slice(0, 12)} recorded (g9-crm-studio approves it)`);
  }

  /**
   * 4-1 (kit 0.12.11, owner 2026-10-26 ④ "사진 카탈로그 참조 링크 > 전송 승인키 입력시 > 대화창 업로드 전송"): a released
   * customer page gets its T11 [링크 보내기] draft by itself - for each customer it was requested for, through the same
   * TEMPLATE_DRAFT path as the screen's (templateDraft: every gate as it is - T11 in use and of its version, a Telegram
   * customer, Telegram sending on, the draft and marketing opt-outs, buyer-wide, the page link), by crm:auto, waiting in
   * 발송 승인 (pending_approval - nothing is sent here). Once per page (crm_web_drafts.auto_link_*): a page that cannot
   * have one is skipped quietly with the reason the card shows - [링크 보내기] then makes it by hand. AUTO_LINK_PER_PASS a
   * pass, oldest release first; with the switch off (CRM_AUTO_LINK=off) the pages are marked skipped (AUTO_LINK_OFF). An
   * unexpected error leaves the page for the next pass, three times. Logs: the page id's first 12 digits and the outcome.
   */
  private async autoLink(): Promise<void> {
    const drafts = new WebDraftRepository(this.db);
    const due = await drafts.autoLinkDue(AUTO_LINK_PER_PASS);
    if (!due.length) return;
    const t11 = (await new TemplateRepository(this.db).active()).find((t) => t.type_id === "T11") ?? null;
    for (const page of due) {
      try {
        let made: string | null = null;
        const why: string[] = [];
        for (const cid of page.customers) {
          if (this.opts.autoLink !== true) why.push(AUTO_LINK_OFF);
          else if (!t11) why.push(AUTO_LINK_NO_T11);
          else {
            const customer = await this.crm.getCustomer(cid);
            if (!customer) {
              why.push("고객이 없습니다");
              continue;
            }
            // the screen's rule for the composer's language: Korean for a Korean customer, else English
            const lang: TemplateLang = customer.language.trim().toLowerCase() === "ko" ? "ko" : "en";
            const req: CloudRequest = { schema_version: 1, id: autoLinkId(page.request_id, cid), kind: "TEMPLATE_DRAFT", actor: AUTO_ACTOR, customer_id: cid, type_id: t11.type_id, version: t11.version, lang, web_draft_id: page.request_id };
            // staff's own link of this page to this customer (a [링크 보내기] - also one [보내기] approved before this pass
            // came round): waiting, approved or sent, not rejected or cancelled - no second draft
            const have = await this.db.query(
              `SELECT 1 FROM crm_dispatches d WHERE d.data->'web_page'->>'request_id' = $1 AND d.data->'recipient_ids'->>0 = $2
                 AND d.dispatch_id <> $3 AND d.status <> 'rejected' AND ${notCancelledSql("d")} LIMIT 1`,
              [page.request_id, cid, `draft-${req.id}`],
            );
            if (have.rows.length) {
              why.push(AUTO_LINK_HAVE);
              continue;
            }
            try {
              await this.templateDraft(req, AUTO_ACTOR);
              made ??= `draft-${req.id}`;
            } catch (err) {
              if (err instanceof Refused || err instanceof TemplateError || err instanceof DraftGateError || err instanceof BuyerLinkError) why.push(err.message);
              else throw err;
            }
          }
        }
        await drafts.autoLinkDone(page.request_id, { dispatchId: made, reason: made ? null : (why[0] ?? "보낼 고객이 없습니다"), at: this.now().toISOString() });
        this.linkTries.delete(page.request_id);
        this.log(`cloud-sync auto link page=${page.request_id.slice(0, 12)} ${made ? "drafted" : "skipped"}`);
      } catch (err) {
        const name = (err as Error).name || "Error";
        const n = (this.linkTries.get(page.request_id) ?? 0) + 1;
        this.linkTries.set(page.request_id, n);
        this.log(`cloud-sync auto link page=${page.request_id.slice(0, 12)} error=${name} attempt=${n}`);
        if (n >= MAX_ATTEMPTS) {
          this.linkTries.delete(page.request_id);
          await drafts.autoLinkDone(page.request_id, { dispatchId: null, reason: `VM 오류 (${name}) — [링크 보내기]로 만드세요`, at: this.now().toISOString() });
        }
      }
    }
  }

  /**
   * STUDIO_REQUEST picks_request (kit 0.12.4): the pick a STUDIO_PICKS screen request saved - this customer's and
   * dispatch's, of cars all in the request, answered by the collector with photos saved (not bad-ref · internal, not
   * all failed) within 7 days, not used by another page request; refused in Korean otherwise.
   */
  private async pickFor(req: CloudRequest, customerId: string, vis: readonly string[]) {
    const pick = await new PhotoPickRepository(this.db).getByScreen(req.picks_request!);
    if (!pick) throw new Refused(PICKS_NONE);
    if (pick.customer_id !== customerId || pick.dispatch_id !== (req.dispatch_id ?? null)) throw new Refused(PICKS_OTHER);
    if (!pick.vehicles.every((v) => vis.includes(v.stockId))) throw new Refused(PICKS_VIS_MISMATCH);
    if (!pick.answered_at || !pick.answer) throw new Refused(pick.sent_at === null && pick.send_error ? PICKS_FAILED : PICKS_PENDING);
    const saved = pick.answer.vehicles.reduce((n, v) => n + v.extracted, 0);
    if (saved === 0 || pick.answer.error === "bad-ref" || pick.answer.error === "internal") throw new Refused(PICKS_FAILED);
    if (this.now().getTime() - Date.parse(pick.answered_at) > PICKS_VALID_DAYS * 86_400_000) throw new Refused(PICKS_OLD);
    if (pick.used_at && pick.used_by_request !== req.id) throw new Refused(PICKS_USED);
    return pick;
  }

  /**
   * STUDIO_THUMBS (kit 0.12.4): a thumbnail job of 1-10 cars for the screen's [사진 페이지 요청] - the fetcher beside the
   * loop fills it (cloud/thumbs.ts); the answer is its state file, at once (no MQ, no wait). Refused, in this order:
   * thumbnails off on this VM (no X5 connection or CRM_THUMBS=off), the customer, a dispatch of another customer, VIS
   * the CRM's lot data does not know, no photo info of the last hour for the cars (or the collector answered it with an
   * error, or does not serve thumbnails). A job of the same customer, dispatch and cars of the last hour that is queued,
   * being fetched or done with nothing a retry can change (every lot-1 photo ok, no photo of an older lot failed or over
   * the job's limit, a row for every car whose answer listed lots) is reused (ThumbJobRepository.findReusable); otherwise a new one (its id
   * from the screen's: "crm-photos-thumbs:" + id) unless the day's limits are reached (10 jobs a customer / dispatch, 60
   * in all). Idempotent: the same request again gets the same job (by its id, or the one it reused).
   */
  private async studioThumbs(req: CloudRequest, by: string): Promise<string> {
    const sw = this.thumbsSwitch();
    if (!sw.available) throw new Refused(sw.off ?? THUMBS_OFF);
    const customer = await this.crm.getCustomer(req.customer_id!);
    if (!customer) throw new Refused("고객이 없습니다");
    await this.checkDispatchOf(req, customer.customer_id);
    const vis = req.vis!;
    await this.checkKnownVis(vis);
    const now = this.now();
    const dispatch = req.dispatch_id ?? null;
    const recent = new Date(now.getTime() - THUMBS_REUSE_MINUTES * 60_000).toISOString();
    const info = [...(await new PhotoInfoRepository(this.db).latestThumbs(customer.customer_id, dispatch, vis, recent)).values()];
    if (info.some((x) => x.kind === "none")) throw new Refused(THUMBS_NEED_INFO);
    // the collector answered with an error: its reason, not the version text (an answer that cannot tell - no vehicle
    // in it - is no reason to name a version either: its cars go on as lots, none for a missing VIS)
    const failed = info.find((x) => x.kind === "failed");
    if (failed) throw new Refused(thumbsInfoFailed(failed.error));
    if (info.some((x) => x.kind === "unsupported")) throw new Refused(THUMBS_COLLECTOR_OLD);
    const jobs = new ThumbJobRepository(this.db);
    const jobId = thumbJobId(req.id);
    let job = (await jobs.get(jobId)) ?? (await jobs.findReusable(customer.customer_id, dispatch, visKey(vis), recent));
    if (!job) {
      const n = await jobs.counts(customer.customer_id, dispatch, new Date(now.getTime() - 86_400_000).toISOString());
      if (n.mine >= THUMBS_PER_DIALOG_DAY || n.all >= THUMBS_PER_DAY) throw new Refused(THUMBS_TOO_OFTEN);
      job = (await jobs.create({ job_id: jobId, screen_request: req.id, customer_id: customer.customer_id, dispatch_id: dispatch, vis, requested_by: by, at: now.toISOString() })).row;
      // the screen polls this file from now on; the fetcher rewrites it as it goes (and may have already - create only)
      await writeThumbState(this.opts.store, this.db, job.job_id, now, undefined, { create: true });
      this.log(`cloud-sync studio thumbs job=${job.job_id.slice(0, 12)} vis=${vis.length}`);
    }
    return thumbStateName(job.job_id);
  }

  /**
   * STUDIO_PICKS (kit 0.12.4): the photos a person ticked on the thumbnails - per car its job and idx - as photos.extract
   * to the collector (studio/flow.ts photosExtract), which saves them into its bucket and answers photos.extracted. Each
   * pick must be of this customer's and dispatch's job of the last 24 hours, of a car in it, of photos fetched ok (seen on
   * the screen) and of one lot of the car - its newest or, since kit 0.12.5 (collector v7.12.20), an older round (all idx
   * of one lot_no; two lots of a car are refused); the lot key (that lot's) and photo numbers come from the job's rows. A
   * car sent with `all` asks for every photo of its newest lot (photos.extract without seqs): its lot key from the job's
   * rows of lot 1, else from the photo info the job was made from. The pick id ("crm-photos-extract:" + id) and the
   * page's draft request id ("crm-photos-page:" + id) come from the screen's request id (cars all `all` included), so a
   * retried request sends nothing twice. Never waits for the answer (photo_picks.json shows it).
   */
  private async studioPicks(req: CloudRequest, by: string): Promise<void> {
    const flow = this.opts.studio ?? null;
    if (!flow) throw new Refused(STUDIO_NOT_CONFIGURED);
    if (!flow.canRequest) throw new Refused(flow.sendingOffText ?? STUDIO_NOT_CONFIGURED);
    const customer = await this.crm.getCustomer(req.customer_id!);
    if (!customer) throw new Refused("고객이 없습니다");
    await this.checkDispatchOf(req, customer.customer_id);
    const jobs = new ThumbJobRepository(this.db);
    const seen = new Map<string, { job: ThumbJobRow; rows: ThumbPhotoRow[] } | null>();
    const vehicles: PickVehicle[] = [];
    for (const p of req.picks!) {
      if (!seen.has(p.job)) {
        const job = await jobs.get(p.job);
        seen.set(p.job, job ? { job, rows: await jobs.photos(p.job) } : null);
      }
      const j = seen.get(p.job);
      if (!j) throw new Refused(PICK_JOB_MISSING);
      if (j.job.customer_id !== customer.customer_id || j.job.dispatch_id !== (req.dispatch_id ?? null)) throw new Refused(PICK_JOB_OTHER);
      if (this.now().getTime() - Date.parse(j.job.created_at) > THUMB_JOB_KEEP_MS) throw new Refused(PICK_JOB_EXPIRED);
      if (!j.job.vis.includes(p.vis)) throw new Refused(PICK_VIS_NOT_IN_JOB);
      if (p.all) {
        const lot = await this.newestLot(j.job, j.rows, p.vis);
        if (!lot) throw new Refused(pickNoLot(p.vis));
        vehicles.push({ stockId: p.vis, lot_key: lot, seqs: [], job: p.job, idx: [], all: true });
        continue;
      }
      const rows = p.idx.map((i) => j.rows.find((r) => r.vis === p.vis && r.idx === i));
      if (rows.some((r) => !r || r.state !== "ok")) throw new Refused(pickNotSeen(p.vis));
      const picked = rows as ThumbPhotoRow[];
      // one lot of the car - its newest or an older round (kit 0.12.5): the pick names that lot
      if (new Set(picked.map((r) => r.lot_no)).size > 1 || new Set(picked.map((r) => r.lot_key)).size > 1) throw new Refused(pickTwoLots(p.vis));
      vehicles.push({ stockId: p.vis, lot_key: picked[0]!.lot_key, seqs: picked.map((r) => r.seq), job: p.job, idx: [...p.idx] });
    }
    const pickId = createHash("sha256").update(`crm-photos-extract:${req.id}`).digest("hex").slice(0, 32);
    const draftRequestId = createHash("sha256").update(`crm-photos-page:${req.id}`).digest("hex").slice(0, 32);
    const r = await flow.photosExtract({ pickId, draftRequestId, screenRequest: req.id, customerId: customer.customer_id, dispatchId: req.dispatch_id ?? null, vehicles, requestedBy: by });
    if (!r.sent) throw new Refused(r.error ?? "고른 사진을 MQ 로 보내지 못했습니다");
    this.log(`cloud-sync studio photos.extract request=${pickId.slice(0, 12)} vis=${vehicles.length} photos=${vehicles.reduce((n, v) => n + v.seqs.length, 0)}${vehicles.some((v) => v.all) ? ` all=${vehicles.filter((v) => v.all).length}` : ""}`);
  }

  /**
   * The lot key of a car's newest lot (lot_no 1) in a thumbnail job: from its photo rows, else (no row of lot 1 - nothing
   * listed, or its photos past the car's 48) from the newest photo info of the job's customer and dispatch that names
   * the car's lots (the job's lots come from it, in its order); null when neither names one.
   */
  private async newestLot(job: ThumbJobRow, rows: readonly ThumbPhotoRow[], vis: string): Promise<string | null> {
    const row = rows.find((r) => r.vis === vis && r.lot_no === 1);
    if (row) return row.lot_key;
    // a view job's car (kit 0.12.6): its lot came with the job - never picked from (studioPicks refuses another customer's job)
    if (job.customer_id === null) return job.view_lots?.[vis] ?? null;
    const since = new Date(Date.parse(job.created_at) - THUMB_INFO_WINDOW_MS).toISOString();
    const info = (await new PhotoInfoRepository(this.db).latestThumbs(job.customer_id, job.dispatch_id, [vis], since)).get(vis);
    return info?.kind === "lots" ? (info.lots[0]?.lot_key ?? null) : null;
  }

  /**
   * STUDIO_PHOTOS (kit 0.12.3): the photo info step of [사진 페이지 요청] - photos.info {stockIds} to the collector
   * (studio/flow.ts photosInfo); after the pass's requests it waits up to photoWaitMs for its photos.ready with the pass's
   * other ones (waitPhotos - the studio service applies it), so this pass's photo_info.json carries the answer; a later
   * pass exports a later one. Information only: any channel, KOLON
   * too, customer pages on or off. The same field checks and refusals as STUDIO_REQUEST otherwise (MQ settings, the
   * customer, a dispatch of another customer, VIS the CRM's lot data does not know). The request id comes from the
   * screen's ("crm-photos-info:" + id), so a retried request sends no second photos.info once one was confirmed. A
   * publish that fails is refused with its reason (an MQ VM set up before 0.12.3 is named - studio/client.ts MQ_VM_OLD).
   */
  private async studioPhotos(req: CloudRequest, by: string): Promise<void> {
    const flow = this.opts.studio ?? null;
    if (!flow) throw new Refused(STUDIO_NOT_CONFIGURED);
    if (!flow.canRequest) throw new Refused(flow.sendingOffText ?? STUDIO_NOT_CONFIGURED);
    const customer = await this.crm.getCustomer(req.customer_id!);
    if (!customer) throw new Refused("고객이 없습니다");
    await this.checkDispatchOf(req, customer.customer_id);
    const vis = req.vis!;
    await this.checkKnownVis(vis);
    const requestId = createHash("sha256").update(`crm-photos-info:${req.id}`).digest("hex").slice(0, 32);
    const r = await flow.photosInfo({ requestId, screenRequest: req.id, customerId: customer.customer_id, dispatchId: req.dispatch_id ?? null, vis, requestedBy: by });
    if (!r.sent) throw new Refused(r.error ?? "사진 정보 요청을 MQ 로 보내지 못했습니다");
    if (!r.row.answered_at && !this.photoWaits.includes(requestId)) this.photoWaits.push(requestId);
  }

  /**
   * MARK_SET · MARK_CLEAR · MARK_LIST (kit 0.12.5): the AAA marks of a customer's inquiry over MQ /studio (studio/marks.ts
   * MarkFlow). Refused, in this order: no /studio flow or it cannot send (its reason), an inquiry the CRM does not hold,
   * an inquiry of another customer. MARK_SET: each VIS goes with its lot in the inquiry's newest stored search (the
   * stored lot's VIS, else the result's own), else with the newest stored lot of that VIS; none found is refused (the
   * first five VIS named), some not found - the others go and the answer says how many were left out (with the lots the
   * collector cannot take). MARK_CLEAR always goes: the collector ends what it tracks (nothing is harmless) and the
   * CRM's own view can be behind it. The request id comes from the kind and the screen's request id ("crm-mark-" + set |
   * clear | list + ":" + id): a retried request sends nothing twice. A publish that fails is refused with its reason (an
   * MQ VM before 0.12.5 is named) - the studio service sends the request again.
   */
  private async marks(req: CloudRequest, by: string): Promise<string | void> {
    const flow = this.opts.studio?.marks ?? null;
    if (!flow) throw new Refused(MARKS_OFF_TEXT);
    if (!flow.canRequest) throw new Refused(flow.requestOffText ?? MARKS_OFF_TEXT);
    const inquiryId = req.inquiry_id!;
    const { rows } = await this.db.query<{ customer_id: string; country: string | null }>(
      "SELECT i.customer_id, c.country FROM crm_inquiries i LEFT JOIN crm_customers c ON c.customer_id = i.customer_id WHERE i.inquiry_id = $1",
      [inquiryId],
    );
    const inquiry = rows[0];
    if (!inquiry) throw new Refused(MARK_INQUIRY_MISSING);
    if (inquiry.customer_id !== req.customer_id) throw new Refused(MARK_INQUIRY_OTHER);
    const base = { screenRequest: req.id, inquiryId, customerId: inquiry.customer_id, by };
    if (req.kind === "MARK_CLEAR") {
      const r = await flow.clear({ ...base, requestId: markRequestId(`crm-mark-clear:${req.id}`), source: "screen" });
      if (!r.sent) throw new Refused(r.error ?? "추적 끝 요청을 MQ 로 보내지 못했습니다");
      return;
    }
    if (req.kind === "MARK_LIST") {
      const r = await flow.list({ ...base, requestId: markRequestId(`crm-mark-list:${req.id}`) });
      if (!r.sent) throw new Refused(r.error ?? "추적 새로 고침 요청을 MQ 로 보내지 못했습니다");
      return;
    }
    const vis = req.vis!;
    const lots = await this.markLots(inquiryId, vis);
    const notFound = vis.filter((v) => !lots.has(v));
    if (notFound.length === vis.length) throw new Refused(markNotFound(notFound));
    const country = (inquiry.country ?? "").trim().toUpperCase();
    const r = await flow.set({
      ...base,
      requestId: markRequestId(`crm-mark-set:${req.id}`),
      source: "screen",
      country: /^[A-Z]{2}$/u.test(country) ? country : null,
      vehicles: vis.filter((v) => lots.has(v)).map((v) => ({ lot_key: lots.get(v)!, vis: v })),
    });
    if (!r.sent) throw new Refused(r.error ?? "추적 요청을 MQ 로 보내지 못했습니다");
    this.log(`cloud-sync studio mark.set request=${r.row.request_id.slice(0, 12)} vehicles=${r.row.vehicles.length} not_found=${notFound.length} skipped=${r.skipped}`);
    if (notFound.length || r.skipped) return markLeftOut(r.row.vehicles.length, notFound, r.skipped);
  }

  /**
   * VIS -> lot key from the inquiry's newest stored search (its picks, then its excluded hits - the order the screen
   * shows; a result's VIS is the stored lot's, else its own - a pick's as inquiries.ts storedSearch shows it). `stored`
   * is false when the inquiry has no stored search (the screen then shows its live dry run).
   */
  private async searchLots(inquiryId: string, vis: readonly string[]): Promise<{ lots: Map<string, string>; stored: boolean }> {
    const out = new Map<string, string>();
    const { rows } = await this.db.query<{ data: Record<string, unknown> }>("SELECT data FROM crm_searches WHERE inquiry_id = $1 ORDER BY created_at DESC, search_id DESC LIMIT 1", [inquiryId]);
    const s = rows[0]?.data;
    const results = s ? [...(Array.isArray(s.lots) ? s.lots : []), ...(Array.isArray(s.excluded) ? s.excluded : [])] : [];
    const hits = results.flatMap((x) => {
      const o = x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : null;
      return o && typeof o.lot_key === "string" ? [{ lot_key: o.lot_key, vis: typeof o.vis === "string" && VIS_RE.test(o.vis) ? o.vis : null }] : [];
    });
    if (hits.length) {
      const { rows: stored } = await this.db.query<{ lot_key: string; vis: string | null }>("SELECT lot_key, vis FROM crm_lots WHERE lot_key = ANY($1::text[])", [[...new Set(hits.map((h) => h.lot_key))]]);
      const visOf = new Map(stored.map((l) => [l.lot_key, l.vis]));
      for (const h of hits) {
        const v = visOf.get(h.lot_key) ?? h.vis ?? null;
        if (v && vis.includes(v) && !out.has(v)) out.set(v, h.lot_key);
      }
    }
    return { lots: out, stored: !!s };
  }

  /**
   * VIS -> lot key for MARK_SET: from the inquiry's newest stored search (searchLots), else the newest stored lot of the
   * VIS with a lot key. A VIS neither names is left out of the map.
   */
  private async markLots(inquiryId: string, vis: readonly string[]): Promise<Map<string, string>> {
    const { lots: out } = await this.searchLots(inquiryId, vis);
    const rest = vis.filter((v) => !out.has(v));
    if (rest.length) {
      const { rows: newest } = await this.db.query<{ vis: string; lot_key: string }>(
        "SELECT DISTINCT ON (vis) vis, lot_key FROM crm_lots WHERE vis = ANY($1::text[]) AND lot_key IS NOT NULL ORDER BY vis, updated_at DESC, vehicle_id",
        [rest],
      );
      for (const l of newest) out.set(l.vis, l.lot_key);
    }
    return out;
  }

  /** The inquiry of a flow request, checked against the request's customer. */
  private async flowInquiry(req: CloudRequest): Promise<Inquiry> {
    const inquiry = await this.crm.getInquiry(req.inquiry_id!);
    if (!inquiry) throw new Refused(MARK_INQUIRY_MISSING);
    if (req.customer_id !== undefined && inquiry.customer_id !== req.customer_id) throw new Refused(MARK_INQUIRY_OTHER);
    return inquiry;
  }

  /**
   * INQUIRY_SEARCH (kit 0.12.6 - the chat's [탐색]): the inquiry searched over MQ (X2 → X3, as the live dry run) and
   * stored as the agent stores one - its lots in crm_lots, the result in crm_searches (search id from the request id,
   * so a retried request stores nothing twice; no dispatch plan kept). The deal at 인쿼리 then moves to 탐색 by itself
   * (Q73). Only AAA's answer is stored: no MQ (or MQ resting after a failure) is refused, never the 시험 대역. Without a
   * date, as every MQ search: every lot in auction now or scheduled (the X2 출품 창 - kit 0.12.8, owner ①; no day limit and
   * 진행 중 offered too since 0.12.9 - Q169 · Q168). Kit 0.12.8 (owner ⑥): the rows the screen shows (picks, then excluded;
   * MAX_LIST_HITS) get their photo reference from X5 before the search is stored - kept with it (hit_photos, by lot key in
   * the database), so inquiries.json shows it without asking X5 again.
   */
  /**
   * Kit 0.12.10 (owner 2026-10-26 ③ "고객 인쿼리 입력시 > AAA 함수 호출: 고객+조건식 입력 > 조건 부합 차량 데이터 탐색 > 조건 부합
   * 차량 데이터 탐색 완료시: 결과 값 > 차량 제시 추천 > 제시 차량 중 선택 > 마킹 > 마킹 추적"): each customer inquiry of the last
   * AUTO_SEARCH_DAYS without a stored search is searched by itself - its customer and conditions (the X2 the inquiry makes)
   * to AAA's search over MQ, else the norm/ 대신 경로 (searchAndStore) - and stored as its search by crm:auto (AUTO_ACTOR),
   * at most AUTO_SEARCH_PER_PASS a pass, newest first (the customer who just wrote waits least). The chat then shows its
   * recommendations (추천) for a person to choose from and offer ([차량 제시] → 발송 승인 → AAA 추적, PRD §3 D31); nothing
   * is sent here. Each inquiry once (crm_auto_searches): a search that failed is tried again AUTO_SEARCH_RETRY_MS later,
   * AUTO_SEARCH_TRIES in all; a withdrawn customer is skipped. A VM with no AAA search at all (no MQ, no norm/) tries
   * nothing. Logs: counts, the backend and error classes.
   */
  private async autoSearch(report: PassReport): Promise<void> {
    if (!this.inquiries.mq && !this.inquiries.aaa) return;
    const now = this.now();
    let rows: Array<{ inquiry_id: string; customer_id: string; attempts: number | null }>;
    try {
      ({ rows } = await this.db.query<{ inquiry_id: string; customer_id: string; attempts: number | null }>(
        `SELECT i.inquiry_id, i.customer_id, a.attempts FROM crm_inquiries i
           LEFT JOIN crm_auto_searches a ON a.inquiry_id = i.inquiry_id
          WHERE i.created_at >= $1
            AND NOT EXISTS (SELECT 1 FROM crm_searches s WHERE s.inquiry_id = i.inquiry_id)
            AND (a.inquiry_id IS NULL OR (a.state = 'failed' AND a.attempts < $3 AND a.next_at <= $2))
          ORDER BY i.created_at DESC, i.inquiry_id LIMIT $4`,
        [new Date(now.getTime() - AUTO_SEARCH_DAYS * 86_400_000).toISOString(), now.toISOString(), AUTO_SEARCH_TRIES, AUTO_SEARCH_PER_PASS],
      ));
    } catch (err) {
      this.log(`cloud-sync auto search error=${(err as Error).name || "Error"}`);
      return;
    }
    if (!rows.length) return;
    const withdrawn = await withdrawnCustomers(this.db, [...new Set(rows.map((r) => r.customer_id))]);
    const cfg = await new SettingsStore(this.db, "cloud-sync").loadConfig();
    const record = (inquiryId: string, v: { state: "stored" | "failed" | "skipped"; search_id?: string | null; backend?: string | null; picks?: number | null; reason?: string | null; attempts: number; next_at?: string | null }) =>
      this.db.query(
        `INSERT INTO crm_auto_searches (inquiry_id, state, search_id, backend, picks, reason, attempts, next_at, at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (inquiry_id) DO UPDATE SET state = EXCLUDED.state, search_id = EXCLUDED.search_id, backend = EXCLUDED.backend, picks = EXCLUDED.picks,
           reason = EXCLUDED.reason, attempts = EXCLUDED.attempts, next_at = EXCLUDED.next_at, at = EXCLUDED.at`,
        [inquiryId, v.state, v.search_id ?? null, v.backend ?? null, v.picks ?? null, v.reason ? [...v.reason].slice(0, 300).join("") : null, v.attempts, v.next_at ?? null, this.now().toISOString()],
      );
    for (const r of rows) {
      const attempts = (r.attempts ?? 0) + 1;
      const searchId = autoSearchId(r.inquiry_id);
      try {
        if (withdrawn.has(r.customer_id)) {
          await record(r.inquiry_id, { state: "skipped", reason: AUTO_SEARCH_WITHDRAWN, attempts });
          continue;
        }
        // an inquiry or customer row that no longer reads (Inquiry.parse) fails like a search - tried three times, then left
        const [inquiry, customer] = [await this.crm.getInquiry(r.inquiry_id), await this.crm.getCustomer(r.customer_id)];
        if (!inquiry || !customer) {
          await record(r.inquiry_id, { state: "skipped", reason: !inquiry ? MARK_INQUIRY_MISSING : "고객이 없습니다", attempts });
          continue;
        }
        const saved = await this.searchAndStore(inquiry, customer, cfg, searchId, AUTO_ACTOR);
        await record(r.inquiry_id, { state: "stored", search_id: searchId, backend: saved.backend, picks: saved.picks, attempts });
        report.auto_searches = (report.auto_searches ?? 0) + 1;
        this.log(`cloud-sync auto search=${searchId.slice(2, 14)} backend=${saved.backend} picks=${saved.picks} excluded=${saved.excluded}`);
      } catch (err) {
        // again in 10 minutes, three times in all (the screen then says to use [탐색]) - so one inquiry never holds the others up
        const why = err instanceof Refused ? err.message : `VM 오류 (${(err as Error).name || "Error"}) — VM 로그를 확인하세요`;
        this.log(`cloud-sync auto search failed attempts=${attempts} error=${err instanceof Refused ? "Refused" : (err as Error).name || "Error"}`);
        try {
          await record(r.inquiry_id, { state: "failed", reason: why, attempts, next_at: attempts < AUTO_SEARCH_TRIES ? new Date(this.now().getTime() + AUTO_SEARCH_RETRY_MS).toISOString() : null });
        } catch (e) {
          // the database: the next pass reads the inquiry again
          this.log(`cloud-sync auto search error=${(e as Error).name || "Error"}`);
        }
      }
    }
  }

  private async inquirySearch(req: CloudRequest, by: string): Promise<void> {
    const inquiry = await this.flowInquiry(req);
    const searchId = `S-${createHash("sha256").update(`crm-inquiry-search:${req.id}`).digest("hex").slice(0, 24)}`;
    if ((await this.db.query("SELECT 1 FROM crm_searches WHERE search_id = $1", [searchId])).rows.length) return;
    const customer = await this.crm.getCustomer(inquiry.customer_id);
    if (!customer) throw new Refused("고객이 없습니다");
    const cfg = await new SettingsStore(this.db, "cloud-sync").loadConfig();
    const saved = await this.searchAndStore(inquiry, customer, cfg, searchId, by);
    this.log(`cloud-sync inquiry search=${searchId.slice(2, 14)} backend=${saved.backend} picks=${saved.picks} excluded=${saved.excluded}`);
  }

  /**
   * One stored search of an inquiry ([탐색]; kit 0.12.10 also the automatic one): AAA's search over MQ, else - no MQ,
   * resting after a failure, no 출품 창 (a collector before AAA_SEARCH_CONTRACT §8, cloud/mq-backend.ts) or a failed
   * search - the norm/ 대신 경로 (PRD §3 D18 · FR-3.11 mq → aaa-norm → none): AAA's own normalized files of every day from
   * today, judged now, with AAA's 예측 시세 and the VIS (kit 0.12.10 - owner 2026-10-26 "특정 날짜 미입력시 탐색 결과 값
   * 반환 불가"; until then [탐색] stored MQ answers only, which a collector before §8 left empty). Saved with its
   * backend and note, each shown hit's photo reference, its lots in crm_lots. Refused when neither can search.
   */
  private async searchAndStore(inquiry: Inquiry, customer: Customer, cfg: AgentConfig, searchId: string, by: string): Promise<{ backend: "mq" | "aaa-norm"; picks: number; excluded: number }> {
    const now = this.now();
    const at = now.toISOString();
    const mq = this.inquiries.mq;
    let why: string | null = mq ? (mq.unavailable() ?? mq.windowUnavailable()) : null;
    let found: { run: AaaRun; dayOf: (k: string) => string | null; backend: "mq" | "aaa-norm"; note: string | null } | null = null;
    if (mq && !why) {
      try {
        const m = await mq.run(inquiry, customer, at, cfg);
        found = { run: m.run, dayOf: (k) => m.lots.get(k)?.listing.auction_date ?? null, backend: "mq", note: null };
      } catch (err) {
        why = (err as Error).message || "MQ 검색 실패";
      }
    }
    if (!found) {
      let live: Awaited<ReturnType<InquiryExporter["liveNormRun"]>>;
      try {
        live = await this.inquiries.liveNormRun(inquiry, customer, now, cfg);
      } catch (err) {
        throw new Refused(inquirySearchNormFailed(why, err instanceof AaaDataError ? err.message : "AAA norm/ 자료를 읽지 못했습니다 — VM 로그를 확인하세요"));
      }
      if (!live) throw new Refused(why ? (mq && mq.unavailable() ? inquirySearchBusy(why) : inquirySearchFailed(why)) : INQUIRY_SEARCH_NO_MQ);
      const records = live.world.world.recordByKey;
      found = { run: live.run, dayOf: (k) => records.get(k)?.listing.auction_date ?? null, backend: "aaa-norm", note: storedNormNote(live.world, why) };
    }
    const run = found.run;
    // an excluded hit keeps its VIS too (X3's): its photos (SEARCH_THUMBS) and marks find its lot by it
    const visOf = new Map(run.hits.filter((h) => h.vis && VIS_RE.test(h.vis)).map((h) => [h.lot_key, h.vis!]));
    const excluded = run.result.excluded.map((x) => ({ ...x, vis: visOf.get(x.lot_key) ?? null }));
    const dayOf = (k: string) => found.dayOf(k) ?? run.result.vehicles.find((v) => v.vehicle_id === k)?.auction_date ?? null;
    const photos = await this.inquiries.hitPhotos(storedHitLots({ lots: run.result.lots, excluded }, MAX_LIST_HITS, dayOf), now);
    const result = {
      ...run.result,
      excluded,
      search_id: searchId,
      dispatches: [],
      searched_by: by,
      hit_photos: Object.fromEntries(photos),
      ...(found.backend === "aaa-norm" ? { backend: "aaa-norm", backend_note: found.note } : {}),
    };
    await this.db.transaction(async (tx) => {
      for (const v of result.vehicles) await this.crm.upsertLot(v, tx);
      await this.crm.saveSearch(result, tx);
    });
    return { backend: found.backend, picks: result.lots.length, excluded: result.excluded.length };
  }

  /**
   * PROPOSAL_DRAFT (kit 0.12.6 - the chat's [차량 제시]): an offer of the picks a person chose (by VIS) of the inquiry's
   * newest stored search, to the inquirer - rendered as `target` renders one (v6/targeting.ts offerPicks: their name,
   * language and quote currency; the cars grouped and numbered) and recorded waiting for approval as offer-<request id>
   * (data.drafted_by, data.proposed_from). Refused: a customer who withdrew consent, no stored search, a VIS not among
   * its picks, a channel the CRM cannot reach the customer on now. Nothing is sent before a person approves it. Kit
   * 0.12.10: a Telegram customer is reached as draft() reaches one - while TG_SEND_ENABLED is on, else TG_SEND_REFUSED
   * (never the channel decision, whose adapter list and 24-hour window are WhatsApp's); its approval queues the offer
   * for the tg-user sender like any Telegram dispatch.
   */
  private async proposalDraft(req: CloudRequest, by: string): Promise<void> {
    const dispatchId = `offer-${req.id}`;
    if (await this.crm.getDispatch(dispatchId)) return;
    const inquiry = await this.flowInquiry(req);
    const customer = await this.crm.getCustomer(inquiry.customer_id);
    if (!customer) throw new Refused("고객이 없습니다");
    if ((await withdrawnCustomers(this.db, [customer.customer_id])).size) throw new Refused("수신을 거부한 고객입니다 — 메시지를 보낼 수 없습니다");
    // kit 0.12.10 review: a buyer is one person - an opt-out on another channel of the customer's ERP buyer stops the offer
    // as it stops a draft (draft()); kept as data.buyer_code so the approval and the Telegram sender check it again
    const buyerCode = (await linkedBuyer(this.db, customer.customer_id))?.code ?? null;
    if (buyerCode && (await buyerWithdrawn(this.db, buyerCode))) throw new Refused(BUYER_WITHDRAWN);
    const { rows } = await this.db.query<{ search_id: string; data: Record<string, unknown> }>(
      "SELECT search_id, data FROM crm_searches WHERE inquiry_id = $1 ORDER BY created_at DESC, search_id DESC LIMIT 1",
      [inquiry.inquiry_id],
    );
    const search = rows[0];
    if (!search) throw new Refused(PROPOSAL_NO_SEARCH);
    const picks = (Array.isArray(search.data.lots) ? search.data.lots : []).filter((x): x is ScoredLot => !!x && typeof x === "object" && typeof (x as ScoredLot).lot_key === "string");
    const vehicles = await this.crm.getLots([...new Set(picks.map((p) => p.lot_key))]);
    const byKey = new Map(vehicles.map((v) => [v.vehicle_id, v]));
    const visOf = (p: ScoredLot): string | null => [byKey.get(p.lot_key)?.vis, p.vis].find((v): v is string => typeof v === "string" && VIS_RE.test(v)) ?? null;
    const want = req.vis!;
    const chosen = picks.filter((p) => want.includes(visOf(p) ?? ""));
    const missing = want.filter((v) => !chosen.some((p) => visOf(p) === v));
    if (missing.length) throw new Refused(proposalNotPicked(missing));
    const cfg = await new SettingsStore(this.db, "cloud-sync").loadConfig();
    const at = this.now().toISOString();
    let channel: string;
    if (customer.channel.trim().toLowerCase() === "telegram") {
      // kit 0.12.10: a Telegram customer as draft() takes one - the company account sends once TG_SEND_ENABLED is
      // on, with no 24-hour window and no adapter list (the settings' channels name none for Telegram); off: draft()'s refusal
      if (!this.telegramSend) throw new Refused(TG_SEND_REFUSED);
      channel = "telegram";
    } else {
      const d = channelDecision(customer, (await this.crm.lastInbound()).get(customer.customer_id), at, cfg);
      if (!d.eligible || !d.channel) throw new Refused(proposalChannel(QUEUE_LABELS[d.reason ?? "UNKNOWN_CUSTOMER"] ?? String(d.reason)));
      channel = d.channel;
    }
    const plan = offerPicks({ dispatchId, inquiry, customer, channel, clusterId: null, picks: chosen, vehicles: chosen.map((p) => byKey.get(p.lot_key)).filter((v): v is Vehicle => !!v), now: at, cfg });
    await this.crm.recordDispatch({ ...plan, kind: "offer", drafted_by: by, proposed_from: search.search_id, ...(buyerCode ? { buyer_code: buyerCode } : {}), ...(req.note ? { note: req.note } : {}) });
    this.log(`cloud-sync proposal dispatch=${dispatchId.slice(0, 18)} cars=${chosen.length}`);
  }

  /**
   * SEARCH_THUMBS (kit 0.12.6 - [사진 보기] of a search result, 문의·검색 and the chat): a view job of the cars' thumbnails
   * - no customer, nothing picked from it - its lots from the search the screen shows: an inquiry's newest stored search
   * (its picks and excluded hits), or - none stored - its live dry run held in memory; or an ad-hoc search's hits
   * (crm_adhoc_searches). Never another search's lot of the VIS (crm_lots): a relisted car's older round, another
   * inquiry's car. Cars the search does not name are left out; none named is refused. A view job of the same lots of the
   * last hour is reused; SEARCH_THUMBS_PER_DAY a day. Answers the job's state file (as STUDIO_THUMBS).
   */
  private async searchThumbs(req: CloudRequest, by: string): Promise<string> {
    const sw = this.thumbsSwitch();
    if (!sw.available) throw new Refused(sw.off ?? THUMBS_OFF);
    const vis = req.vis!;
    let lots: Map<string, string>;
    if (req.search_id) lots = await new AdhocSearchRepository(this.db).lots(req.search_id);
    else {
      await this.flowInquiry(req);
      const s = await this.searchLots(req.inquiry_id!, vis);
      lots = s.stored ? s.lots : new Map([...this.inquiries.liveLots(req.inquiry_id!)].filter(([v]) => vis.includes(v)));
    }
    const found = vis.filter((v) => lots.has(v));
    if (!found.length) throw new Refused(markNotFound(vis));
    const viewLots = Object.fromEntries(found.map((v) => [v, lots.get(v)!]));
    const now = this.now();
    const jobs = new ThumbJobRepository(this.db);
    const jobId = thumbJobId(req.id);
    let job = (await jobs.get(jobId)) ?? (await jobs.findReusableView(viewLots, visKey(found), new Date(now.getTime() - THUMBS_REUSE_MINUTES * 60_000).toISOString()));
    if (!job) {
      if ((await jobs.viewCount(new Date(now.getTime() - 86_400_000).toISOString())) >= SEARCH_THUMBS_PER_DAY) throw new Refused(THUMBS_TOO_OFTEN);
      job = (await jobs.create({ job_id: jobId, screen_request: req.id, customer_id: null, dispatch_id: null, vis: found, requested_by: by, at: now.toISOString(), view_lots: viewLots })).row;
      await writeThumbState(this.opts.store, this.db, job.job_id, now, undefined, { create: true });
      this.log(`cloud-sync search thumbs job=${job.job_id.slice(0, 12)} vis=${found.length}`);
    }
    return thumbStateName(job.job_id);
  }

  /** The dispatch a page or photo request came from must be one of the customer's (STUDIO_REQUEST · STUDIO_PHOTOS). */
  private async checkDispatchOf(req: CloudRequest, customerId: string): Promise<void> {
    if (!req.dispatch_id) return;
    const d = await this.crm.getDispatch(req.dispatch_id);
    const to = Array.isArray(d?.recipient_ids) ? d.recipient_ids.map(String) : [];
    if (!d || !to.includes(customerId)) throw new Refused("그 발송은 이 고객의 발송이 아닙니다");
  }

  /** Every VIS must be in the CRM's lot data (crm_lots vis or stock number); refused with how many are not. */
  private async checkKnownVis(vis: readonly string[]): Promise<void> {
    const { rows } = await this.db.query<{ vis: string }>(
      "SELECT DISTINCT coalesce(vis, stock_no) AS vis FROM crm_lots WHERE vis = ANY($1::text[]) OR stock_no = ANY($1::text[])",
      [[...vis]],
    );
    const known = new Set(rows.map((r) => r.vis));
    const unknown = vis.filter((v) => !known.has(v)).length;
    if (unknown) throw new Refused(`CRM 출품 자료에 없는 VIS ${unknown}개 — 검색 · 제시에 나온 차량의 VIS 만 요청할 수 있습니다`);
  }

  /**
   * The buyer requests (kit 0.10.0). Links: BUYER_LINK / BUYER_UNLINK write a manual row; TG_CONTACT_LINK /
   * TG_CONTACT_DISMISS record a person's decision on a contact and relink in the same transaction (buyers/link.ts).
   * ERP_SYNC: this pass's ERP tick imports now (refused without ERP_DRIVE_FOLDER). BUYER_TG_DRAFT and DEAL_ERP_LINK
   * below. A refusal of the domain is a BuyerLinkError or an ErpError (answered with its message).
   */
  private async applyBuyer(req: CloudRequest, by: string): Promise<void> {
    const now = this.now();
    switch (req.kind) {
      case "BUYER_LINK":
        await linkCustomer(this.db, req.customer_id!, req.buyer_code!, by, now);
        return;
      case "BUYER_UNLINK":
        await unlinkCustomer(this.db, req.customer_id!, by, now);
        return;
      case "TG_CONTACT_LINK":
        await confirmTgContact(this.db, req.tg_user_id!, req.buyer_code!, now);
        return;
      case "TG_CONTACT_DISMISS":
        await dismissTgContact(this.db, req.tg_user_id!, now);
        return;
      case "ERP_SYNC":
        if (!this.opts.erp) throw new Refused(ERP_NOT_CONFIGURED);
        this.erpForce = true;
        return;
      case "BUYER_TG_DRAFT": {
        // sending off: refused before anything is created
        if (!this.telegramSend) throw new Refused(TG_SEND_REFUSED);
        // a retried request whose dispatch is there already: done
        if ((await this.db.query("SELECT 1 FROM crm_dispatches WHERE dispatch_id = $1", [`draft-${req.id}`])).rows.length) return;
        // a buyer is one person: an opt-out of any customer linked to it (a STOP on WhatsApp too) stops the draft
        if (await buyerWithdrawn(this.db, req.buyer_code!)) throw new Refused(BUYER_WITHDRAWN);
        const { customer_id } = await telegramCustomerForBuyer(this.db, req.buyer_code!, { by, now });
        await this.draft(req, by, customer_id, { buyer_code: req.buyer_code });
        return;
      }
      case "DEAL_ERP_LINK":
        await this.dealErpLink(req, by);
        return;
      default:
        throw new Refused("알 수 없는 요청 종류입니다");
    }
  }

  /**
   * DEAL_ERP_LINK: the ERP document's number becomes the deal's erp_ref (ErpFeed.link - a deal event by the approver, so
   * the deal log and the ERP feed show it) - its 계약번호, or (kit 0.12.9) a P/I document's 견적번호; a document that has a
   * 계약번호 by now is linked by it whichever of its numbers the screen sent. Only a document of the buyer the deal's
   * customer is linked to, and never on a cancelled deal; a document another deal holds by either number is refused
   * (ErpFeed.link refuses the same key too); the same number again changes nothing.
   */
  private async dealErpLink(req: CloudRequest, by: string): Promise<void> {
    const deal = await this.deals.getDeal(req.deal_id!);
    if (!deal) throw new Refused("거래가 없습니다");
    if (deal.status === "cancelled") throw new Refused("취소한 거래에는 ERP 계약을 연결하지 않습니다");
    const { rows: buyer } = await this.db.query<{ code: string }>(
      "SELECT b.code FROM crm_buyer_links l JOIN crm_erp_buyers b ON b.code = l.buyer_code WHERE l.customer_id = $1",
      [deal.customer_id],
    );
    if (!buyer[0]) throw new Refused("이 거래의 고객은 ERP 바이어에 연결되어 있지 않습니다 — 먼저 [바이어 연결]");
    const no = req.contract_no!;
    const pi = PI_NO_RE.test(no);
    const doc = (await readDocs(this.db, { numbers: [no] })).find((d) => d.numbers.includes(no));
    if (!doc) throw new Refused(pi ? ERP_PI_MISSING : "ERP 계약이 없습니다 (ERP 마감 원장에 그 계약서 번호가 없습니다)");
    if (!doc.lines.some((l) => l.buyer_code === buyer[0]!.code)) throw new Refused(pi ? "이 거래 고객의 바이어 견적이 아닙니다" : "이 거래 고객의 바이어 계약이 아닙니다");
    const ref = docNumber(doc) ?? no;
    // held by another deal through its other number (a deal on the 견적번호 of a document that has a 계약번호 now, or the
    // reverse); the same number held is ErpFeed.link's own refusal
    const refs = await dealRefs(this.db);
    const held = docHolder(doc, refs, deal.deal_id);
    if (held && refs.get(ref) !== held) {
      // named by its title, never its D-number (Q171 - the screen shows no deal number)
      const other = await this.deals.getDeal(held);
      throw new Refused(`ERP 참조 ${no}: 같은 ERP 문서가 이미 다른 거래${other?.title ? ` '${other.title}'` : ""} 에 연결되어 있습니다`);
    }
    await new ErpFeed(this.db, { now: this.now }).link(deal.deal_id, ref, by);
  }

  /**
   * INQUIRY_TEST: a dry-run search of the text (nothing stored in the CRM tables, nothing sent); the result is written
   * to state/tests/<id>.json and kept in the history (crm_adhoc_searches) before the request is answered, then the
   * history's old searches and the files beyond MAX_ADHOC are deleted (best effort - the answer is complete by then).
   * A request run again (a pass that died after the save) answers from its history row - the result file written again
   * from it, or its refusal - and never searches again: the file, the row's lots and the search's photos stay one search.
   */
  private async inquiryTest(req: CloudRequest): Promise<string> {
    const now = this.now();
    const history = new AdhocSearchRepository(this.db);
    const known = await history.get(req.id);
    if (known) {
      const entry = known.result && typeof known.result === "object" ? (known.result as CloudInquiry) : null;
      if (!entry) throw new Refused(known.error ?? "검색하지 못했습니다");
      const file: CloudTestFile = { schema_version: 1, generated_at: now.toISOString(), id: req.id, inquiry: entry };
      await this.opts.store.putJson(testFileName(req.id), file);
      await this.cleanTests(history, now, req.id);
      return testFileName(req.id);
    }
    const cfg = await new SettingsStore(this.db, "cloud-sync").loadConfig();
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Refused("시간 안에 끝나지 않았습니다 — 잠시 뒤 다시 검색하세요")), this.opts.testTimeoutMs ?? TEST_TIMEOUT_MS);
    });
    const actor = screenActor(req).slice(0, 80);
    const text = redactForLabeling(req.text!);
    let run: Awaited<ReturnType<InquiryExporter["runTest"]>>;
    try {
      run = await Promise.race([this.inquiries.runTest(req.id, req.text!, req.date ?? null, now, cfg), timeout]);
    } catch (err) {
      const refused = err instanceof AaaDataError ? new Refused(err.message) : err instanceof Refused ? err : null;
      // the history keeps a failed search too (why it failed); an unexpected error is retried by the pass
      if (refused) await history.save({ search_id: req.id, at: now.toISOString(), actor, text_redacted: text, aaa_date: req.date ?? null, backend: "none", hits_total: 0, picks: 0, error: refused.message, result: null, lots: [] });
      throw refused ?? err;
    } finally {
      clearTimeout(timer);
    }
    const entry = run.inquiry;
    const file: CloudTestFile = { schema_version: 1, generated_at: now.toISOString(), id: req.id, inquiry: entry };
    await this.opts.store.putJson(testFileName(req.id), file);
    await history.save({
      search_id: req.id, at: now.toISOString(), actor, text_redacted: text, aaa_date: entry.search.aaa_date, backend: entry.search.backend,
      hits_total: entry.search.hits_total, picks: entry.search.picks, error: entry.search.error, result: entry, lots: run.lots,
    });
    await this.cleanTests(history, now, req.id);
    return testFileName(req.id);
  }

  /**
   * After a test is saved: the history keeps 90 days (by the search's own time) - a pruned search's result file goes
   * first, then its row - and the files beyond MAX_ADHOC go. Best effort: the answer is complete, so a failure here is
   * logged (its error class) and left to the next test, never a reason to run the search again.
   */
  private async cleanTests(history: AdhocSearchRepository, now: Date, id: string): Promise<void> {
    this.tests.delete(testFileName(id));
    try {
      await history.prune(new Date(now.getTime() - ADHOC_DAYS * 86_400_000).toISOString(), async (old) => {
        await this.opts.store.delete(testFileName(old));
        this.tests.delete(testFileName(old));
      });
      await this.trimTests();
    } catch (err) {
      this.log(`cloud-sync tests cleanup error=${(err as Error).name || "Error"}`);
    }
  }

  /** Test files newest first: state/tests/<id>.json with a valid id. */
  private async testObjects() {
    return (await this.opts.store.list(TESTS_PREFIX))
      .filter((o) => o.name.endsWith(".json") && REQUEST_ID_RE.test(o.name.slice(TESTS_PREFIX.length, -".json".length)))
      .sort((a, b) => b.time_created.localeCompare(a.time_created) || b.name.localeCompare(a.name));
  }

  /** Test files beyond the history's MAX_ADHOC (200, newest kept) go (kit 0.12.6; before: the last 20); older ones with their history row. */
  private async trimTests(): Promise<void> {
    for (const o of (await this.testObjects()).slice(MAX_ADHOC)) {
      await this.opts.store.delete(o.name);
      this.tests.delete(o.name);
    }
  }

  /** The last MAX_TESTS tests as inquiries.json lists them; each file is read once per generation. */
  private async loadTests(): Promise<CloudInquiry[]> {
    const objects = (await this.testObjects()).slice(0, MAX_TESTS);
    const out: CloudInquiry[] = [];
    for (const o of objects) {
      let known = this.tests.get(o.name);
      if (!known || known.generation !== o.generation) {
        const text = await this.opts.store.getText(o.name);
        let entry: CloudInquiry | null = null;
        try {
          const f = text === null ? null : (JSON.parse(text) as Partial<CloudTestFile>);
          entry = f && f.schema_version === 1 && f.inquiry && typeof f.inquiry === "object" ? f.inquiry : null;
        } catch {
          entry = null;
        }
        known = { generation: o.generation, entry };
        this.tests.set(o.name, known);
      }
      if (known.entry) out.push(known.entry);
    }
    for (const name of [...this.tests.keys()]) if (!objects.some((o) => o.name === name)) this.tests.delete(name);
    return out;
  }

  /** Write a state file when its content (minus generated_at) changed, or - with `heartbeat` - when it is old. */
  private async upload(name: string, value: { generated_at: string }, heartbeat: boolean): Promise<boolean> {
    const hash = contentHash(value);
    const nowMs = this.now().getTime();
    let known = this.written.get(name);
    if (!known) {
      // first pass of this process: compare with what the bucket holds
      const text = await this.opts.store.getText(name);
      if (text !== null) {
        try {
          const prev = JSON.parse(text) as { generated_at?: unknown };
          const at = Date.parse(String(prev.generated_at ?? ""));
          known = { hash: contentHash(prev), at: Number.isNaN(at) ? 0 : at };
          this.written.set(name, known);
          // the dedicated screen serves what the bucket holds (kept below when it is not replaced)
          this.opts.mirror?.set(name, text);
        } catch {
          // unreadable: overwrite it
        }
      }
    }
    const beat = (this.opts.heartbeatSeconds ?? 600) * 1000;
    const stale = heartbeat && beat > 0 && known !== undefined && nowMs - known.at >= beat;
    if (known && known.hash === hash && !stale) return false;
    await this.opts.store.putJson(name, value);
    this.written.set(name, { hash, at: nowMs });
    // the same text GcsClient.putJson wrote
    this.opts.mirror?.set(name, JSON.stringify(value));
    return true;
  }
}

/** SHA-256 of the JSON without generated_at (key order as built). */
function contentHash(value: unknown): string {
  const copy = value && typeof value === "object" && !Array.isArray(value) ? { ...(value as Record<string, unknown>) } : value;
  if (copy && typeof copy === "object" && !Array.isArray(copy)) delete (copy as Record<string, unknown>).generated_at;
  return createHash("sha256").update(JSON.stringify(copy)).digest("hex");
}

/** One log line of a pass: counts only. */
export function passLine(r: PassReport): string {
  return `cloud-sync requests=${r.requests} ok=${r.ok} rejected=${r.rejected} deferred=${r.deferred} uploaded=${r.uploaded.join(",") || "-"} pending_approvals=${r.pending_approvals} messages=${r.messages} inquiries=${r.inquiries} customers=${r.customers} deals=${r.deals} auto_moves=${r.auto_moves} buyers=${r.buyers}`;
}

/**
 * Ends the loop's wait early (kit 0.12.7): the dedicated screen's web API wrote a request, so the next pass runs now
 * instead of at the end of the interval. A wake during a pass ends the wait after it.
 */
export class SyncWake {
  private pending = false;
  private release: (() => void) | null = null;

  wake(): void {
    const r = this.release;
    if (r) {
      this.release = null;
      r();
    } else {
      this.pending = true;
    }
  }

  /** Waits `ms`, or less when woken (never under `minMs`), or until `signal` aborts. */
  async wait(ms: number, signal: AbortSignal, minMs = 1000): Promise<void> {
    const start = Date.now();
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(t);
        signal.removeEventListener("abort", done);
        this.release = null;
        resolve();
      };
      const t = setTimeout(done, ms);
      signal.addEventListener("abort", done, { once: true });
      if (this.pending) {
        this.pending = false;
        done();
      } else {
        this.release = done;
      }
    });
    const left = minMs - (Date.now() - start);
    if (left > 0 && !signal.aborted) await new Promise<void>((resolve) => {
      // the signal lives as long as the process: its listener goes when the wait ends either way
      const end = () => {
        clearTimeout(t);
        signal.removeEventListener("abort", end);
        resolve();
      };
      const t = setTimeout(end, left);
      signal.addEventListener("abort", end, { once: true });
    });
  }
}

/** Passes every `intervalSeconds` until `signal` aborts; a failing pass is logged (error class) and the loop goes on. */
export async function runCloudSyncLoop(bridge: CloudBridge, opts: { intervalSeconds: number; signal: AbortSignal; log?: (line: string) => void; wake?: SyncWake }): Promise<void> {
  const log = opts.log ?? ((line: string) => console.log(line));
  const wake = opts.wake ?? new SyncWake();
  while (!opts.signal.aborted) {
    try {
      log(passLine(await bridge.runOnce()));
    } catch (err) {
      const e = err as Error & { status?: number };
      log(`cloud-sync error=${e.name || "Error"}${typeof e.status === "number" ? ` status=${e.status}` : ""}`);
    }
    await wake.wait(opts.intervalSeconds * 1000, opts.signal);
  }
}
