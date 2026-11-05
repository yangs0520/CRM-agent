/**
 * The CRM's three steps of the web draft chain (owner's answers 2026-10-12 ⑤ ⑦, PRD §3 D27):
 *
 *   request   a person (admin screen) or `crm studio request` names reference values only - a photo folder prefix
 *             (photos/<day>/<house_round>/) or VIS stock ids - and a reason; the row is written, then draft.request goes
 *             to studio.flow. A publish that fails leaves the row "to be sent again" (the events service retries)
 *   events    `crm studio events` consumes crm.studio: draft.started · data.received · draft.ready · draft.failed move
 *             the row forward (duplicates and late deliveries change nothing)
 *   approve   the approver's e-mail and key go once to crmApproveDraft over signed HTTPS (never on MQ); on 200 the row is
 *             released and draft.released goes to studio.flow ("MQ VM 전송"); a refusal keeps the web's code (409
 *             superseded makes the row superseded: a newer CRM draft of the site replaced it on the web)
 *   photos    kit 0.12.3: the photo info step before a customer's page - photos.info {stockIds} to the collector (the
 *             screen's STUDIO_PHOTOS through the bridge), its photos.ready into crm_photo_info (storage/photo-info.ts);
 *             the bridge waits a few seconds for the answer (waitPhotoInfo), the studio service prunes the rows after 24 h
 *   picks     kit 0.12.4: the photos a person ticked on the screen's thumbnails (STUDIO_PICKS through the bridge) go to
 *             the collector as photos.extract {vehicles: [{stockId, lot_key, seqs}], draftRequestId}; its photos.extracted
 *             goes into crm_photo_picks (storage/photo-picks.ts); the studio service sends an unanswered pick once more
 *             after 30 minutes (the same request id) and drops picks after 30 days
 *   marks     kit 0.12.5: AAA inquiry marking and per-customer tracking - `marks` (studio/marks.ts MarkFlow, the same
 *             publisher): mark.set · mark.clear · mark.list to the collector; its mark.result · mark.state · track.event
 *             are routed there from handle()
 *
 * Nothing here logs a key, a body or customer data; log lines carry the request id's first 12 digits, codes and counts.
 */
import type { Db } from "../storage/db.js";
import { PHOTO_INFO_KEEP_MS, PhotoInfoRepository, type PhotoInfoRow } from "../storage/photo-info.js";
import { PICKS_KEEP_MS, PhotoPickRepository, type PhotoPickRow, type PickVehicle } from "../storage/photo-picks.js";
import { WebDraftRepository, type ClaimRefusal, type DraftLink, type EventOutcome, type WebDraftRow } from "../storage/web-drafts.js";
import { approveErrorCode, approveInputError, type ApproveClient, type ApproveResult } from "./approve.js";
import {
  checkRef,
  draftReleasedBody,
  draftRequestBody,
  newRequestId,
  photosExtractBody,
  photosInfoBody,
  STUDIO_REQUEST_ID_RE,
  STUDIO_SITE,
  type CrmInbound,
  type DraftReason,
  REASONS,
  type StudioType,
} from "./contract.js";
import type { MarkTransportMode } from "../storage/marks.js";
import { shortRequestId } from "./client.js";
import { MarkFlow } from "./marks.js";
import type { CrmMarkLedgerAdapter } from "./marks-ledger.js";
import { CUSTOMER_PAGES_APPROVE_OFF, CUSTOMER_PAGES_OFF_TEXT, PLATE_CHECK_REQUIRED } from "./settings.js";

/** The publishing half of the /studio client (StudioMqClient; tests may pass a stand-in). */
export interface StudioPublisher {
  publish(type: StudioType, requestId: string, body: Buffer): Promise<void>;
}

export class DraftInputError extends Error {
  override name = "DraftInputError";
}

export interface RequestResult {
  row: WebDraftRow;
  /** draft.request was confirmed by the broker. */
  sent: boolean;
  /** Why not (Korean, no secret). */
  error: string | null;
}

export interface PhotosInfoResult {
  row: PhotoInfoRow;
  /** photos.info was confirmed by the broker (now or before). */
  sent: boolean;
  /** Why not (Korean, no secret). */
  error: string | null;
}

export interface PhotosExtractResult {
  row: PhotoPickRow;
  /** photos.extract was confirmed by the broker (now or before). */
  sent: boolean;
  /** Why not (Korean, no secret). */
  error: string | null;
}

/** An unanswered pick is sent once more after this long (the collector restarted mid-way: it keeps no answer then). */
export const PICK_RESEND_MS = 30 * 60_000;

export type ApproveOutcome =
  | { ok: true; row: WebDraftRow; result: Extract<ApproveResult, { kind: "released" }>; releasedSent: boolean; releasedError: string | null }
  | { ok: false; refusal: ClaimRefusal; row: WebDraftRow | null }
  | { ok: false; refusal: "input"; message: string; row: WebDraftRow | null }
  | { ok: false; refusal: "web"; result: Exclude<ApproveResult, { kind: "released" }>; row: WebDraftRow };

export interface WebDraftFlowOptions {
  /** null = MQ is not configured (or sending is switched off): requests cannot be made (the screen says so). */
  publisher: StudioPublisher | null;
  /** Why there is no publisher, in Korean, when it is not "no MQ settings" (CRM_STUDIO_ENABLED=0). */
  publisherOff?: string | null;
  /** null = CRM_WEB_FUNCTIONS_URL / CRM_WEBHOOK_SECRET missing: drafts cannot be approved. */
  approver: ApproveClient | null;
  /**
   * STUDIO_CUSTOMER_PAGES (settings.ts studioCustomerPagesFromEnv): customer photo pages may be requested (a request
   * with a link) and approved (a draft with crm_web_draft_links rows). Default false - refused with the reason.
   */
  customerPages?: boolean;
  /** P4-3 optional shared ledger adapter for AAA mark & track (`CRM_MARK_TRANSPORT=mq|dual|ledger`). */
  marksLedger?: CrmMarkLedgerAdapter | null;
  marksTransport?: MarkTransportMode;
  now?: () => Date;
  log?: (line: string) => void;
}

const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err)).slice(0, 200);
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
/** A request whose draft STUDIO has built (draft.ready came): what it is on the web is known (audience). */
const BUILT: ReadonlySet<string> = new Set(["ready", "approving", "approve_failed"]);
/** "10-17 12:00 KST" */
const kstMinute = (iso: string): string => `${new Date(Date.parse(iso) + 9 * 3_600_000).toISOString().slice(5, 16).replace("T", " ")} KST`;

export class WebDraftFlow {
  readonly drafts: WebDraftRepository;
  readonly photoInfo: PhotoInfoRepository;
  readonly picks: PhotoPickRepository;
  /** Kit 0.12.5: the AAA marks (the same publisher, off text, clock and log). */
  readonly marks: MarkFlow;
  private readonly now: () => Date;
  private readonly log: (line: string) => void;

  constructor(
    readonly db: Db,
    private readonly opts: WebDraftFlowOptions,
  ) {
    this.drafts = new WebDraftRepository(db);
    this.photoInfo = new PhotoInfoRepository(db);
    this.picks = new PhotoPickRepository(db);
    this.now = opts.now ?? (() => new Date());
    this.log = opts.log ?? ((line) => console.log(line));
    this.marks = new MarkFlow(db, {
      publisher: opts.publisher,
      publisherOff: opts.publisherOff ?? null,
      ledger: opts.marksLedger ?? null,
      transport: opts.marksTransport,
      now: this.now,
      log: this.log,
    });
  }

  get canRequest(): boolean {
    return !!this.opts.publisher;
  }

  /** Why requests cannot be made (Korean), or null when they can. */
  get requestOffText(): string | null {
    if (this.opts.publisher) return null;
    return this.opts.publisherOff ?? "MQ(/studio) 접속 정보가 없어 시안을 요청할 수 없습니다 — Cloud Shell 에서 bootstrap.sh 를 다시 실행하세요";
  }

  /** Sending is switched off on purpose (CRM_STUDIO_ENABLED=0): the reason in Korean, else null. */
  get sendingOffText(): string | null {
    return this.opts.publisher ? null : this.opts.publisherOff ?? null;
  }

  get canApprove(): boolean {
    return !!this.opts.approver;
  }

  /** Customer photo pages are on (STUDIO_CUSTOMER_PAGES=true): requests for a customer and their approval. */
  get customerPages(): boolean {
    return this.opts.customerPages === true;
  }

  /**
   * Record a request and publish draft.request. Bad input throws DraftInputError (Korean). `requestId` (32 lowercase hex
   * digits) makes it idempotent - the cloud bridge derives one from the screen's request id (kit 0.12.0 STUDIO_REQUEST):
   * when that row exists already it is returned as it is and nothing is published again here (the events service sends
   * an unconfirmed draft.request again). `link`: the customer the page is for (crm_web_draft_links, written with the row).
   *
   * Customer pages side by side (kit 0.12.4 review, STUDIO 0.3.0): each customer page is a draft of its own page
   * (`customer:<page id>` on the web) that supersedes no other draft and that no other draft supersedes, so a request
   * for a customer is never refused because another request is open - several customers' pages may wait for approval
   * at once. The web keeps one public CRM draft per site in review and supersedes the older ones: an admin / CLI request
   * replaces the site's older admin / CLI drafts (as before), and is refused only while a customer's request the web
   * holds as a public draft is open (WebDraftRepository.openRequests - public rows only): one STUDIO built as a public
   * draft (draft.ready without audience "customer" - before STUDIO 0.3.0), or one still building while customer pages
   * are off (the switch on says STUDIO 0.3.0 is installed). A request for a customer is refused while customer pages
   * are off (STUDIO_CUSTOMER_PAGES).
   */
  async request(p: { reason: string; ref: unknown; requestedBy: string; requestId?: string; link?: DraftLink | null }): Promise<RequestResult> {
    if (p.link && !this.customerPages) throw new DraftInputError(CUSTOMER_PAGES_OFF_TEXT);
    if (!this.opts.publisher) throw new DraftInputError(this.requestOffText!);
    if (!(REASONS as readonly string[]).includes(p.reason)) throw new DraftInputError(`사유는 ${REASONS.join(" · ")} 중 하나입니다`);
    const c = checkRef(p.ref);
    if (!c.ok) throw new DraftInputError(c.error);
    const by = p.requestedBy.trim();
    if (!by || [...by].length > 80) throw new DraftInputError("요청자 이름을 넣으세요 (80자까지)");
    if (p.requestId !== undefined && !STUDIO_REQUEST_ID_RE.test(p.requestId)) throw new RangeError("requestId must be 32 lowercase hex digits");
    if (p.requestId !== undefined) {
      const known = await this.drafts.get(p.requestId);
      if (known) return { row: known, sent: known.request_sent_at !== null || known.status !== "requested", error: known.last_error };
    }
    const at = this.now().toISOString();
    const requestId = p.requestId ?? newRequestId();
    const link = p.link ?? null;
    const made = await this.drafts.createChecked({ request_id: requestId, site_id: STUDIO_SITE, reason: p.reason as DraftReason, ref: c.ref, requested_by: by, at }, link, (open) => {
      // a customer page (STUDIO 0.3.0): its own draft kind on the web - it replaces no other request's draft
      if (link) return null;
      // an admin / CLI draft replaces the site's public drafts in review: refused behind a customer's one only
      const other = open.find((o) => o.customers.length > 0 && (BUILT.has(o.status) || !this.customerPages));
      if (!other) return null;
      return BUILT.has(other.status)
        ? `고객 사진 페이지 시안이 아직 끝나지 않았습니다(${kstMinute(other.created_at)} 요청) — 고객 전용 주소가 아닌 공개 시안으로 만든 시안이라(STUDIO 0.3.0 전 방식) 지금 시안을 요청하면 그 고객의 시안이 대체됩니다(웹은 사이트마다 공개 CRM 시안을 하나만 승인받음). 그 시안이 배포 · 실패되거나 미리보기 기간이 지난 뒤 다시 요청하세요 (VM 관리 화면 [웹 시안])`
        : `고객 사진 페이지 요청이 아직 만들어지는 중입니다(${kstMinute(other.created_at)} 요청) — 고객 사진 페이지가 꺼져 있어 그 시안이 공개 시안이 될 수 있고, 그러면 지금 요청한 시안과 서로 대체됩니다(웹은 사이트마다 공개 CRM 시안을 하나만 승인받음). 그 요청이 고객 페이지 시안으로 준비되거나 배포 · 실패된 뒤 다시 요청하세요 (VM 관리 화면 [웹 시안])`;
    });
    if (!made.ok) throw new DraftInputError(made.why);
    const row = made.row;
    const sent = await this.sendRequest(row, link !== null);
    return { row: (await this.drafts.get(requestId)) ?? row, sent: sent === null, error: sent };
  }

  /**
   * draft.request of a row; null when the broker confirmed it, else the error (kept on the row). A request with a
   * customer link carries audience "customer" (kit 0.12.3) - a resend looks the link up.
   */
  private async sendRequest(row: WebDraftRow, customer?: boolean): Promise<string | null> {
    try {
      const forCustomer = customer ?? (await this.drafts.linksOf(row.request_id)).length > 0;
      await this.opts.publisher!.publish("draft.request", row.request_id, draftRequestBody(row.request_id, row.reason, row.ref, this.now(), forCustomer ? "customer" : null));
      await this.drafts.markSent(row.request_id, "request", this.now().toISOString());
      this.log(`studio draft.request sent request=${shortRequestId(row.request_id)} reason=${row.reason}${forCustomer ? " audience=customer" : ""}`);
      return null;
    } catch (err) {
      const e = errText(err);
      await this.drafts.markSendError(row.request_id, e);
      return e;
    }
  }

  /** draft.released of a released row; null when confirmed. */
  private async sendReleased(row: WebDraftRow): Promise<string | null> {
    if (!this.opts.publisher) return this.opts.publisherOff ?? "MQ(/studio) 접속 정보가 없습니다";
    try {
      await this.opts.publisher.publish(
        "draft.released",
        row.request_id,
        draftReleasedBody(row.request_id, { draftId: row.draft_id!, versionName: row.version_name!, liveUrl: row.live_url!, releaseName: row.release_name! }, this.now()),
      );
      await this.drafts.markSent(row.request_id, "released", this.now().toISOString());
      this.log(`studio draft.released sent request=${shortRequestId(row.request_id)}`);
      return null;
    } catch (err) {
      const e = errText(err);
      await this.drafts.markSendError(row.request_id, e);
      return e;
    }
  }

  /**
   * One event from crm.studio (the consumer acks after this returns, and dead-letters when it throws). A newer
   * draft.ready of the site also marks the older rows the web superseded (WebDraftRepository.supersedeOlder).
   */
  async handle(event: CrmInbound): Promise<EventOutcome> {
    // kit 0.12.5: the marks' answers and the tracking events (the flow logs them, counts only)
    if (event.type === "mark.result" || event.type === "mark.state" || event.type === "track.event") return this.marks.handle(event);
    if (event.type === "photos.ready") {
      // the photo info step (kit 0.12.3): counts only in the log line
      const outcome = await this.photoInfo.answer(event.env.requestId, event.photos, event.env.at, this.now().toISOString());
      this.log(`studio photos.ready request=${shortRequestId(event.env.requestId)} ${outcome} vehicles=${event.photos.vehicles.length} missing=${event.photos.missing.length}`);
      return outcome;
    }
    if (event.type === "photos.extracted") {
      // the picks (kit 0.12.4): counts only in the log line
      const outcome = await this.picks.answer(event.env.requestId, event.extracted, event.env.at, this.now().toISOString());
      const sum = (k: "extracted" | "failed") => event.extracted.vehicles.reduce((n, v) => n + v[k], 0);
      this.log(`studio photos.extracted request=${shortRequestId(event.env.requestId)} ${outcome} vehicles=${event.extracted.vehicles.length} extracted=${sum("extracted")} failed=${sum("failed")}`);
      return outcome;
    }
    const { outcome, superseded } = await this.drafts.apply(event, this.now().toISOString());
    this.log(`studio ${event.type} request=${shortRequestId(event.env.requestId)} ${outcome}`);
    for (const id of superseded) this.log(`studio superseded request=${shortRequestId(id)} by=${shortRequestId(event.env.requestId)}`);
    return outcome;
  }

  /**
   * Approve a ready draft with the approver's e-mail and key (sent once to the web, kept nowhere). On 200 the row is
   * released and draft.released is published; a refusal or an error is recorded by its code. A draft requested for a
   * customer is not approved while customer pages are off (nothing goes to the web). A customer page's draft (kit 0.12.4,
   * STUDIO 0.3.0 - draft.ready audience "customer") needs the approver's plate · VIN label check (plateChecked, sent to
   * the web as plateChecked: true); released, it keeps the page's address and STUDIO's expiry.
   */
  async approve(requestId: string, input: { approverEmail: string; approvalKey: string; plateChecked?: boolean }): Promise<ApproveOutcome> {
    const bad = approveInputError(input);
    if (bad) return { ok: false, refusal: "input", message: bad, row: await this.drafts.get(requestId) };
    if (!this.customerPages && (await this.drafts.linksOf(requestId)).length) {
      return { ok: false, refusal: "input", message: CUSTOMER_PAGES_APPROVE_OFF, row: await this.drafts.get(requestId) };
    }
    const before = await this.drafts.get(requestId);
    if (before?.audience === "customer" && input.plateChecked !== true) return { ok: false, refusal: "input", message: PLATE_CHECK_REQUIRED, row: before };
    if (!this.opts.approver) {
      return { ok: false, refusal: "input", message: "웹 함수 주소 · CRM_WEBHOOK_SECRET 이 없어 승인할 수 없습니다 (sudo g9crm cred set web)", row: await this.drafts.get(requestId) };
    }
    const claim = await this.drafts.claimApproval(requestId, this.now().toISOString());
    if (!claim.ok) return { ok: false, refusal: claim.why, row: claim.row };
    const d = claim.row;
    let result: ApproveResult;
    try {
      result = await this.opts.approver.approve({
        siteId: d.site_id,
        draftId: d.draft_id!,
        versionName: d.version_name!,
        configVersion: d.config_version!,
        approverEmail: input.approverEmail,
        approvalKey: input.approvalKey,
        requestId: d.request_id,
        // a customer page's draft only (the claim read the row again; a public draft carries no plateChecked)
        ...(d.audience === "customer" ? { plateChecked: input.plateChecked === true } : {}),
      });
    } catch {
      result = { kind: "error", status: 0, error: null };
    }
    const at = this.now().toISOString();
    if (result.kind !== "released") {
      await this.drafts.approveFailed(requestId, approveErrorCode(result), at);
      this.log(`studio approve refused request=${shortRequestId(requestId)} code=${approveErrorCode(result)}`);
      return { ok: false, refusal: "web", result, row: (await this.drafts.get(requestId))! };
    }
    const page = result.audience === "customer" || d.audience === "customer" ? { expiresAt: result.expiresAt } : null;
    await this.drafts.released(requestId, { approvedBy: input.approverEmail.trim().toLowerCase(), liveUrl: result.liveUrl, releaseName: result.releaseName, at, page });
    this.log(`studio approve released request=${shortRequestId(requestId)} posts=${result.posts.length}${page ? " audience=customer" : ""}${result.already ? " already=1" : ""}`);
    const row = (await this.drafts.get(requestId))!;
    const sent = await this.sendReleased(row);
    return { ok: true, row: (await this.drafts.get(requestId))!, result, releasedSent: sent === null, releasedError: sent };
  }

  /**
   * The photo info step (kit 0.12.3, the screen's STUDIO_PHOTOS): record the request and publish photos.info {stockIds}
   * to the collector, which answers photos.ready (handle). Needs the publisher - not customer pages (it is information:
   * nothing goes to the web). Idempotent by `requestId` (the bridge derives it from the screen's request id): a request
   * confirmed before is returned as it is; one the broker did not confirm is sent again. Bad input throws
   * DraftInputError (Korean).
   */
  async photosInfo(p: { requestId: string; screenRequest: string; customerId: string; dispatchId: string | null; vis: readonly string[]; requestedBy: string }): Promise<PhotosInfoResult> {
    if (!this.opts.publisher) throw new DraftInputError(this.requestOffText!);
    if (!STUDIO_REQUEST_ID_RE.test(p.requestId)) throw new RangeError("requestId must be 32 lowercase hex digits");
    const c = checkRef({ stockIds: [...p.vis] });
    if (!c.ok || !("stockIds" in c.ref)) throw new DraftInputError(c.ok ? "재고번호(VIS)를 넣으세요" : c.error);
    const by = p.requestedBy.trim();
    if (!by || [...by].length > 80) throw new DraftInputError("요청자 이름을 넣으세요 (80자까지)");
    if (!p.screenRequest || p.screenRequest.length > 200 || (p.dispatchId !== null && p.dispatchId.length > 200) || !p.customerId) throw new DraftInputError("요청 값이 잘못되었습니다");
    let row = await this.photoInfo.get(p.requestId);
    if (row?.sent_at) return { row, sent: true, error: null };
    row ??= await this.photoInfo.create({
      request_id: p.requestId,
      screen_request: p.screenRequest,
      customer_id: p.customerId,
      dispatch_id: p.dispatchId,
      vis: c.ref.stockIds,
      requested_by: by,
      at: this.now().toISOString(),
    });
    try {
      await this.opts.publisher.publish("photos.info", row.request_id, photosInfoBody(row.request_id, row.vis, this.now()));
      await this.photoInfo.markSent(row.request_id, this.now().toISOString());
      this.log(`studio photos.info sent request=${shortRequestId(row.request_id)} vis=${row.vis.length}`);
      return { row: (await this.photoInfo.get(row.request_id)) ?? row, sent: true, error: null };
    } catch (err) {
      const e = errText(err);
      await this.photoInfo.markError(row.request_id, e);
      return { row: (await this.photoInfo.get(row.request_id)) ?? row, sent: false, error: e };
    }
  }

  /**
   * The photo info row once photos.ready is in, or as it is after `ms` (looked up every `everyMs`, about 300 ms); null
   * when there is no such request. The bridge waits so the same pass exports the answer.
   */
  async waitPhotoInfo(requestId: string, ms: number, everyMs = 300, signal?: AbortSignal): Promise<PhotoInfoRow | null> {
    const end = Date.now() + ms;
    for (;;) {
      const row = await this.photoInfo.get(requestId);
      if (!row || row.answered_at || Date.now() >= end || signal?.aborted) return row;
      await sleep(Math.max(1, Math.min(everyMs, end - Date.now())));
    }
  }

  /** The studio service's pass: photo info rows older than 24 hours go; returns how many. */
  async prunePhotoInfo(): Promise<number> {
    return this.photoInfo.prune(new Date(this.now().getTime() - PHOTO_INFO_KEEP_MS).toISOString());
  }

  /**
   * The picks (kit 0.12.4, the screen's STUDIO_PICKS): record the pick and publish photos.extract - the vehicles with
   * their lot keys and photo numbers in page order (the bridge builds them from the thumbnail rows; the screen sends
   * neither) and the draft.request id a page made with them will use. Needs the publisher, like photosInfo; idempotent by
   * `pickId` (derived from the screen's request id): a pick confirmed before is returned as it is, one the broker did not
   * confirm is sent again. A vehicle with `all` (seqs and idx []) goes without seqs: every photo of its lot. Bad input
   * throws DraftInputError (Korean).
   */
  async photosExtract(p: {
    pickId: string;
    draftRequestId: string;
    screenRequest: string;
    customerId: string;
    dispatchId: string | null;
    vehicles: readonly PickVehicle[];
    requestedBy: string;
  }): Promise<PhotosExtractResult> {
    if (!this.opts.publisher) throw new DraftInputError(this.requestOffText!);
    if (!STUDIO_REQUEST_ID_RE.test(p.pickId) || !STUDIO_REQUEST_ID_RE.test(p.draftRequestId)) throw new RangeError("pickId and draftRequestId must be 32 lowercase hex digits");
    const by = p.requestedBy.trim();
    if (!by || [...by].length > 80) throw new DraftInputError("요청자 이름을 넣으세요 (80자까지)");
    if (!p.screenRequest || p.screenRequest.length > 200 || (p.dispatchId !== null && p.dispatchId.length > 200) || !p.customerId) throw new DraftInputError("요청 값이 잘못되었습니다");
    try {
      // the body's own checks before anything is written (1-50 cars, 1-24 photos each or all, 300 in all, the lot keys)
      photosExtractBody(p.pickId, p.draftRequestId, this.extractOf(p.vehicles), this.now());
    } catch {
      throw new DraftInputError("고른 사진 값이 잘못되었습니다 — 대화 상자를 다시 열어 고르세요");
    }
    let row = await this.picks.get(p.pickId);
    if (row?.sent_at) return { row, sent: true, error: null };
    row ??= await this.picks.create({
      pick_id: p.pickId,
      draft_request_id: p.draftRequestId,
      screen_request: p.screenRequest,
      customer_id: p.customerId,
      dispatch_id: p.dispatchId,
      vehicles: p.vehicles.map((v) => ({ stockId: v.stockId, lot_key: v.lot_key, seqs: v.all ? [] : [...v.seqs], job: v.job, idx: v.all ? [] : [...v.idx], ...(v.all ? { all: true } : {}) })),
      requested_by: by,
      at: this.now().toISOString(),
    });
    const error = await this.sendExtract(row, false);
    return { row: (await this.picks.get(row.pick_id)) ?? row, sent: error === null, error };
  }

  /** photos.extract of a pick (again with `resend`); null when the broker confirmed it, else the error (kept on the row). */
  private async sendExtract(row: PhotoPickRow, resend: boolean): Promise<string | null> {
    try {
      const vehicles = this.extractOf(row.vehicles);
      await this.opts.publisher!.publish("photos.extract", row.pick_id, photosExtractBody(row.pick_id, row.draft_request_id, vehicles, this.now()));
      if (resend) await this.picks.markResent(row.pick_id, this.now().toISOString());
      else await this.picks.markSent(row.pick_id, this.now().toISOString());
      const photos = vehicles.reduce((n, v) => n + (v.seqs?.length ?? 0), 0);
      const all = vehicles.filter((v) => v.seqs === null).length;
      this.log(`studio photos.extract ${resend ? "resent" : "sent"} request=${shortRequestId(row.pick_id)} vis=${vehicles.length} photos=${photos}${all ? ` all=${all}` : ""}`);
      return null;
    } catch (err) {
      const e = errText(err);
      if (!resend) await this.picks.markError(row.pick_id, e);
      return e;
    }
  }

  /** A pick's vehicles as photos.extract takes them: the lot and the photo numbers, or (all) none - every photo of it. */
  private extractOf(vs: readonly PickVehicle[]): Array<{ stockId: string; lot_key: string; seqs: number[] | null }> {
    return vs.map((v) => ({ stockId: v.stockId, lot_key: v.lot_key, seqs: v.all ? null : v.seqs }));
  }

  /**
   * The studio service's pass (kit 0.12.4): a pick the broker confirmed that has had no answer for 30 minutes is sent
   * once more with the same request id (a collector that restarted mid-way keeps no answer; one that did answer gives the
   * same answer again). A failed resend is tried on the next pass.
   */
  async resendPicks(olderThanMs = PICK_RESEND_MS): Promise<{ resent: number; errors: number }> {
    const out = { resent: 0, errors: 0 };
    if (!this.opts.publisher) return out;
    for (const row of await this.picks.unanswered(new Date(this.now().getTime() - olderThanMs).toISOString())) {
      if (await this.sendExtract(row, true)) {
        out.errors += 1;
        break;
      }
      out.resent += 1;
    }
    return out;
  }

  /** The studio service's pass: picks older than 30 days go; returns how many. */
  async prunePicks(): Promise<number> {
    return this.picks.prune(new Date(this.now().getTime() - PICKS_KEEP_MS).toISOString());
  }

  /**
   * Messages the broker has not confirmed, sent again (the events service, every pass): draft.request of rows still
   * "requested" and draft.released of released rows, untouched for a minute (the screen that made them may be sending).
   */
  async resendUnsent(olderThanMs = 60_000): Promise<{ requests: number; released: number; errors: number }> {
    const out = { requests: 0, released: 0, errors: 0 };
    if (!this.opts.publisher) return out;
    const before = new Date(this.now().getTime() - olderThanMs).toISOString();
    for (const row of await this.drafts.unsent(before)) {
      const err = row.status === "released" ? await this.sendReleased(row) : await this.sendRequest(row);
      if (err) {
        // the broker is out of reach or refuses: the rest waits for the next pass (each try waits for a connection)
        out.errors += 1;
        break;
      }
      if (row.status === "released") out.released += 1;
      else out.requests += 1;
    }
    return out;
  }
}
