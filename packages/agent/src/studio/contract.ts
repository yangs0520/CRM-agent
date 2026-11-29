/**
 * Contract g9-studio/1 (PRD §3 D27, transfer X7): the web draft chain over the MQ VM's vhost /studio, shared word for
 * word with Catalogue-STUDIO (the STUDIO worker, web/studio) and AUTO AUCTION ANALYSIS (collector/src/crm/studio_data.ts).
 *
 *   CRM request > STUDIO draft started > COLLECTOR data requested > data ready > STUDIO data received > draft ready
 *   > CRM approval (crmApproveDraft over signed HTTPS - the approval key never travels on MQ) > draft.released on MQ
 *
 *   exchange studio.flow (topic) - routing key = message type; dead letters dlx.studio (direct)
 *   queues   studio.in (draft.request · data.ready · draft.released)   STUDIO reads
 *            aaa.studio (data.request · data.received · photos.info · photos.extract · mark.set · mark.clear · mark.list)   collector reads
 *            crm.studio (draft.started · data.received · draft.ready · draft.failed · photos.ready · photos.extracted ·
 *                        mark.result · mark.state · track.event)   CRM reads
 *
 * Kit 0.12.3 (owner 2026-10-19, Catalogue-STUDIO review 805e0cc §2.3): optional types, the envelope kind unchanged -
 *   photos.info (crm -> aaa) {ref: {stockIds}} > photos.ready (aaa -> crm) {vehicles, missing}: what the collector holds
 *   of each vehicle's photos (auction photos, extracted or not, G9's own sets, how many a page could take), asked before a
 *   customer's photo page is requested (the screen's [사진 페이지 요청] step 1). draft.request may carry audience
 *   "customer" (a request with a customer link); STUDIO 0.2.x ignores it.
 *
 * Kit 0.12.4 (collector v7.12.18, owner Q4 "X5 연동 > 썸네일(중간 화질) CRM 확인 > CRM 사진 선택·생성 > 버킷 저장 > 고화질
 *   참조 페이지"): photos.ready vehicles may carry `thumbs` [{lot_key, seqs}] - per lot of the car (its last 5 rounds) the
 *   photo numbers the collector's thumbs store holds now; the key on any vehicle says the collector serves thumbnails
 *   (X5 GET /x5/thumbs · /x5/thumb, x5/thumbs.ts) and takes photos.extract. photos.extract (crm -> aaa) {vehicles:
 *   [{stockId, lot_key, seqs?}], draftRequestId} saves the photos a person picked on the screen into the collector's bucket
 *   (a vehicle without seqs: all photos of that lot - the screen's [원본 받기] for a car whose thumbnails are gone);
 *   photos.extracted (aaa -> crm) says what it saved. lot_key is an opaque auction key: the CRM keeps it in its database and
 *   in requests to the collector only - never in a state file, on a screen or in a log.
 *
 * Kit 0.12.5 (collector v7.12.21, AAA_MARK_TRACK.md - owner 2026-10-24 "차량 제시 승인 때 자동 + 검색 결과에서 직접",
 *   "거래 종료 때 자동 + [추적 끝] 단추"): the CRM marks an inquiry's cars at the collector and gets their auction events
 *   back per customer. mark.set (crm -> aaa) {inquiryId, customerRef, country?, by, vehicles: [{lot_key, vis?, on?}]} >
 *   mark.result (aaa -> crm) {inquiryId, customerRef, country, vehicles: [{lot_key, vis, status, markId}]};
 *   mark.clear (crm -> aaa) {inquiryId} | {customerRef} > mark.result {cleared}; mark.list > mark.state {vehicles: [{lot_key,
 *   vis, markId, active, since, until, …}]}; track.event (aaa -> crm, unasked, one per inquiry and customer, 100 events
 *   at most) {inquiryId, customerRef, events: [{kind, at, lot_key, vis, markId, lot, history | price | result | other |
 *   expired}]}. inquiryId = the CRM inquiry id as is, customerRef = the CRM customer id (both MARK_REF_RE), never names or
 *   contacts; the CRM sends no note. A RESULT event's hammer price is for the owner's screen only (marks.json), never
 *   for a customer.
 *
 * Body: UTF-8 JSON, at most 262,144 bytes - the envelope {kind, type, requestId, siteId, from, at} and the type's
 * payload on the same level (a consumer also reads the payload from a "payload" object; unknown fields are ignored).
 * Messages never carry approval keys, secrets, plate numbers, full VINs, ext_lot_id, raw start / hammer prices, grades
 * or customer data. The CRM sends reference values only: a photo folder prefix or VIS stock ids (kit 0.12.5's marks: lot
 * keys, the CRM's inquiry and customer ids, the buyer's country and who asked). Kit 0.12.5's track.event is the one
 * message with prices - start and hammer prices in 만원 of the cars a customer's inquiry follows, for the owner's screen.
 */
import { randomBytes } from "node:crypto";
import { VIS_RE } from "@crm/contracts";

export const STUDIO_KIND = "g9-studio/1";
export const STUDIO_VHOST = "/studio";
export const STUDIO_EXCHANGE = "studio.flow";
export const STUDIO_DLX = "dlx.studio";
/** The queue the CRM consumes and its dead-letter queue. */
export const CRM_STUDIO_QUEUE = "crm.studio";
export const CRM_STUDIO_DLQ = "crm.studio.dlq";
export const STUDIO_SITE = "g9-promo";
export const MAX_STUDIO_BYTES = 262_144;
export const STUDIO_PREFETCH = 4;
/** STUDIO waits this long for data.ready before it reports draft.failed {stage: "data", code: "timeout"}. */
export const DATA_TIMEOUT_MS = 10 * 60_000;

export const STUDIO_TYPES = [
  "draft.request",
  "draft.started",
  "data.request",
  "data.ready",
  "data.received",
  "draft.ready",
  "draft.failed",
  "draft.released",
  "photos.info",
  "photos.ready",
  "photos.extract",
  "photos.extracted",
  "mark.set",
  "mark.result",
  "mark.clear",
  "mark.list",
  "mark.state",
  "track.event",
] as const;
export type StudioType = (typeof STUDIO_TYPES)[number];
export type StudioParty = "crm" | "aaa" | "studio";
/** Who publishes each type (= the envelope's `from` and the message's app_id). */
export const FROM_OF: Readonly<Record<StudioType, StudioParty>> = {
  "draft.request": "crm",
  "draft.started": "studio",
  "data.request": "studio",
  "data.ready": "aaa",
  "data.received": "studio",
  "draft.ready": "studio",
  "draft.failed": "studio",
  "draft.released": "crm",
  "photos.info": "crm",
  "photos.ready": "aaa",
  "photos.extract": "crm",
  "photos.extracted": "aaa",
  "mark.set": "crm",
  "mark.result": "aaa",
  "mark.clear": "crm",
  "mark.list": "crm",
  "mark.state": "aaa",
  "track.event": "aaa",
};
/** Types bound and permitted but not yet used (kit 0.12.3 reserved photos.extract · photos.extracted; kit 0.12.4 uses both). */
export const RESERVED_TYPES = [] as const satisfies readonly StudioType[];
/** What the CRM may publish (its topic write permission) - kit 0.12.5: the marks too. */
export const CRM_PUBLISHES = ["draft.request", "draft.released", "photos.info", "photos.extract", "mark.set", "mark.clear", "mark.list"] as const satisfies readonly StudioType[];
/** What reaches crm.studio (its bindings). */
export const CRM_QUEUE_TYPES = [
  "draft.started",
  "data.received",
  "draft.ready",
  "draft.failed",
  "photos.ready",
  "photos.extracted",
  "mark.result",
  "mark.state",
  "track.event",
] as const satisfies readonly StudioType[];
/** What the CRM reads of crm.studio (parseCrmInbound) - kit 0.12.4: photos.extracted too; kit 0.12.5: the marks' answers and track.event. */
export const CRM_CONSUMES = [
  "draft.started",
  "data.received",
  "draft.ready",
  "draft.failed",
  "photos.ready",
  "photos.extracted",
  "mark.result",
  "mark.state",
  "track.event",
] as const satisfies readonly StudioType[];
export type CrmInboundType = (typeof CRM_CONSUMES)[number];

export const STUDIO_REQUEST_ID_RE = /^[0-9a-f]{32}$/;
export const REASONS = ["manual", "stock", "price", "schedule"] as const;
export type DraftReason = (typeof REASONS)[number];
export const FAILURE_STAGES = ["data", "photos", "build", "check", "deploy", "register"] as const;
export type FailureStage = (typeof FAILURE_STAGES)[number];
export const MAX_STOCK_IDS = 50;
/** photos/<auction day>/<house_round>/ - the collector's photo extraction folder (e.g. photos/2026-10-06/글로비스_1135/). */
export const PHOTO_PREFIX_RE = /^photos\/(\d{4}-\d{2}-\d{2})\/([^/]{1,80})\/$/;
/** Firebase draft ids as the web functions accept them. */
export const DRAFT_ID_RE = /^[A-Za-z0-9_-]{1,60}$/;
/** A failure code as the CRM stores it; anything else is kept as "other" (codes carry no personal data). */
export const FAILURE_CODE_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;

/** Korean plate-number-like runs (2-3 digits, one Hangul syllable, 4 digits, spaces allowed between) and 17-character
 *  VINs: never in a reference value. */
export const PLATE_LIKE = /(?<![0-9A-Za-z.])\d{2,3}\s?[가-힣]\s?\d{4}(?![0-9])/u;
export const FULL_VIN = /(?<![A-Z0-9])[A-HJ-NPR-Z0-9]{17}(?![A-Z0-9])/;
/** FULL_VIN in either case (a lower-case VIN in a folder name or a failure code is still a VIN). */
export const FULL_VIN_I = new RegExp(FULL_VIN.source, "i");
/**
 * A KOLON round folder (KOLON · 코오롱 · 오토허브). KOLON photos are the default since kit 0.12.4 (owner 2026-10-19:
 * "KOLON 사진 포함=기본 값" - the KOLON clause forbids commercial reuse, not distribution to sell the car): a photo
 * folder request (the admin screen · `crm studio request`, the promo site's drafts) takes a KOLON round folder like a
 * K Car · 오토벨 one - STUDIO and the collector decide on their side (until 0.12.3 the CRM refused it, terms art. 14 as
 * read 2026-09-27). Customer photo pages (VIS requests from the screen) take KOLON vehicles since kit 0.12.3, and CRM
 * 1:1 vehicle proposals (METHOD 3) since kit 0.12.4 ("1:1 제시도 KOLON 포함" - v6/targeting.ts, v6/approvals.ts).
 */
export const KOLON_RE = /kolon|코오롱|오토허브|autohub/iu;
/** The collector's bucket: the owner may name a folder with it in front (g9-g9auto-data/photos/…, gs://…). */
export const COLLECTOR_BUCKET = "g9-g9auto-data";
/** draft.ready's versionName as Firebase Hosting names a version (STUDIO's draft-build checks the same shape). */
export const VERSION_NAME_RE = /^sites\/([a-z0-9-]{1,63})\/versions\/[A-Za-z0-9_-]{1,80}$/;

/**
 * A lot key as the collector sends it (kit 0.12.4: photos.ready thumbs, photos.extracted, and back in photos.extract):
 * five parts joined by "|" (source|event|venue|lane|entry, e.g. kcar|E1001|V1|1|0001), at most 200 characters, without
 * a 17-character VIN-like run. Opaque to the CRM: kept in its database and in requests to the collector only.
 */
// <source_id>|<external_event_id>|<venue_code>|<lane>|<entry_no> (collector docs/AAA_X5_THUMB.md, studio_feed.ts
// LOT_KEY_RE): parts without spaces, control characters, "|" or "/" - not limited to ASCII (a venue code may not be);
// the source, the event and the entry 1-80 characters, the venue and the lane 0-80 - the collector leaves them empty
// when the auction house names none (auc.auction_lot venue_code · lane DEFAULT '': an 오토벨 lot without a '레인 X'
// badge is glovis|1136|1100||0101, the collector's own X5 test uses kcar|X5T1136|ANSEONG||7)
export const LOT_KEY_RE = /^[^\s|/\p{Cc}]{1,80}\|[^\s|/\p{Cc}]{1,80}\|[^\s|/\p{Cc}]{0,80}\|[^\s|/\p{Cc}]{0,80}\|[^\s|/\p{Cc}]{1,80}$/u;
export const isLotKey = (v: unknown): v is string => typeof v === "string" && v.length <= 200 && LOT_KEY_RE.test(v) && !FULL_VIN_I.test(v);
/** A stored photo number (NN of the collector's <VIS>_NN.jpg, detail list order from 1). */
export const isPhotoSeq = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 999;
/** photos.ready thumbs: at most this many lots and photo numbers per vehicle (more are cut off in order). */
export const MAX_THUMB_LOTS = 5;
export const MAX_THUMB_SEQS = 200;
/** photos.extract: 1-50 vehicles, 1-24 photos each (page order, the first is the cover), 300 in all. */
export const MAX_EXTRACT_VEHICLES = 50;
export const MAX_EXTRACT_SEQS = 24;
export const MAX_EXTRACT_PHOTOS = 300;

// kit 0.12.5: the marks (collector v7.12.21 demand.ts - the same checks, so a body the CRM sends is never bad-ref)
/** An inquiry id or a customer ref as the collector takes them (the CRM's ids as they are, case kept). */
export const MARK_REF_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
/** A buyer country: ISO 3166-1 alpha-2, upper case. */
export const COUNTRY_RE = /^[A-Z]{2}$/;
/**
 * A lot key as the collector's mark.set takes it (demand.ts LOT_KEY_RE): K Car · 오토벨 · KOLON, the round and the entry
 * 1-40 characters, the venue and the lane 0-20. Stricter than LOT_KEY_RE - one key the collector refuses makes the
 * whole mark.set bad-ref, so the CRM leaves such lots out before it sends.
 */
export const MARK_LOT_KEY_RE = /^(kcar|glovis|kolon)\|[^|\s]{1,40}\|[^|\s]{0,20}\|[^|\s]{0,20}\|[^|\s]{1,40}$/;
/** MARK_LOT_KEY_RE without a 17-character VIN-like run or a control character. */
export const isMarkLotKey = (v: unknown): v is string => typeof v === "string" && MARK_LOT_KEY_RE.test(v) && !FULL_VIN_I.test(v) && !/\p{Cc}/u.test(v);
/** mark.set: 1-200 cars; mark.state: 500 at most; track.event: 100 events a message. */
export const MARK_SET_MAX = 200;
export const MARK_LIST_MAX = 500;
export const TRACK_BATCH_MAX = 100;
/** What the collector's tracking reports of a marked car (engine.ts kinds without MATCH, and its own expiry). */
export const TRACK_KINDS = ["RELIST", "PRICE_CHANGE", "RESULT", "CROSS_LIST", "EXPIRED"] as const;
export type TrackKind = (typeof TRACK_KINDS)[number];
/** What mark.set did to each car. */
export const MARK_STATUSES = ["marked", "already", "unmarked", "not_marked", "unknown_lot", "no_identity"] as const;
export type MarkStatus = (typeof MARK_STATUSES)[number];

/**
 * The auction house of a round folder as the collector reads it (AUTO AUCTION ANALYSIS collector/src/crm/studio_feed.ts
 * siteOfRound): KOLON anywhere in the name first, then the company part before the last "_". Null = not K Car / 오토벨 / KOLON.
 */
export function houseOfRound(round: string): "kcar" | "glovis" | "kolon" | null {
  const t = round.normalize("NFC").trim();
  if (KOLON_RE.test(t)) return "kolon";
  const co = t.replace(/_[^_]*$/u, "").replace(/\s+/gu, "").toLowerCase();
  if (["글로비스", "오토벨", "현대글로비스", "glovis", "autobell"].includes(co)) return "glovis";
  if (["kcar", "케이카", "kcarauction"].includes(co)) return "kcar";
  return null;
}

/**
 * A photo folder as a person types it (admin form, CLI) -> the contract's reference value: white space trimmed, a
 * leading gs:// and the collector's bucket name dropped, a missing final "/" added. Only the collector's bucket is
 * dropped - another bucket name stays and is refused by checkRef. The owner's answer ③ named the folder as
 * "g9-g9auto-data/photos/2026-10-06/글로비스_1135".
 */
export function photoPrefixInput(text: string): string {
  let p = text.normalize("NFC").trim();
  if (p.startsWith("gs://")) p = p.slice(5);
  if (p.startsWith(`${COLLECTOR_BUCKET}/`)) p = p.slice(COLLECTOR_BUCKET.length + 1);
  if (p && !p.endsWith("/")) p += "/";
  return p;
}

/** A short value without white space or control characters, 1..max characters (versionName, releaseName). */
export const plainText = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max && !/[\s\p{Cc}]/u.test(v);

export type StudioRef = { photoPrefix: string } | { stockIds: string[] };

export type RefCheck = { ok: true; ref: StudioRef } | { ok: false; error: string };

const isDay = (s: string): boolean => {
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};

/**
 * A reference value as the contract allows it (exactly one of photoPrefix · stockIds), with the reason in Korean when
 * it is not. Stricter than the collector's check: a folder whose house the collector would not map to K Car, 오토벨 or
 * KOLON (it would come back excluded as "unmapped") is refused here already. A KOLON round folder goes (kit 0.12.4) -
 * STUDIO decides on its side (KOLON 은 STUDIO 0.3.1 부터 — 그 전 STUDIO 는 KOLON 폴더 요청을 거절하고 VIS 요청의 KOLON
 * 차량은 빠짐: STUDIO 0.3.0 answers a KOLON folder's draft.request with draft.failed data/bad-request, and its
 * data.request asks the collector without accept.kolon, so the collector leaves KOLON-only cars out).
 */
export function checkRef(raw: unknown): RefCheck {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  if (!r) return { ok: false, error: "참조 값이 없습니다 (사진 폴더 또는 재고번호)" };
  const hasP = r.photoPrefix !== undefined;
  const hasS = r.stockIds !== undefined;
  if (hasP === hasS) return { ok: false, error: "사진 폴더와 재고번호 중 하나만 넣으세요" };
  if (hasP) {
    const p = typeof r.photoPrefix === "string" ? r.photoPrefix.normalize("NFC") : null;
    const m = p === null ? null : PHOTO_PREFIX_RE.exec(p);
    if (!p || !m) return { ok: false, error: "사진 폴더는 photos/<경매일>/<회사_회차>/ 모양입니다 (예: photos/2026-10-06/글로비스_1135/)" };
    if (!isDay(m[1]!)) return { ok: false, error: "사진 폴더의 경매일이 날짜가 아닙니다" };
    const round = m[2]!;
    if (round === "." || round.includes("..") || /[\\\u0000-\u001f\u007f*?"<>|#%:]/u.test(round) || round.trim() !== round) {
      return { ok: false, error: "사진 폴더 이름에 쓸 수 없는 글자가 있습니다" };
    }
    if (PLATE_LIKE.test(round) || FULL_VIN_I.test(round)) return { ok: false, error: "사진 폴더 이름에 차량번호 · 차대번호 모양이 있습니다" };
    // K Car · 오토벨 · KOLON round folders (KOLON photos = the default since kit 0.12.4, owner 2026-10-19)
    if (!houseOfRound(round)) return { ok: false, error: "K Car · 오토벨 · KOLON 회차 폴더만 요청할 수 있습니다 (예: 글로비스_1135 · 케이카_1004 · KOLON_1396 — 수집기가 경매장을 알아보는 이름)" };
    return { ok: true, ref: { photoPrefix: p } };
  }
  const s = r.stockIds;
  if (!Array.isArray(s) || s.length < 1) return { ok: false, error: "재고번호(VIS 8자리)를 하나 이상 넣으세요" };
  if (s.length > MAX_STOCK_IDS) return { ok: false, error: `재고번호는 한 번에 ${MAX_STOCK_IDS}개까지입니다` };
  if (!s.every((x) => typeof x === "string" && VIS_RE.test(x))) return { ok: false, error: "재고번호는 VIS 8자리입니다 (VIN 10~17번째 — 영문 대문자 · 숫자, I · O · Q 없음)" };
  if (new Set(s).size !== s.length) return { ok: false, error: "같은 재고번호가 두 번 있습니다" };
  return { ok: true, ref: { stockIds: [...(s as string[])] } };
}

/** "a, b c" -> ["A", "B", "C"] (the admin form and the CLI); case folded to upper case, empty items dropped. */
export function splitStockIds(text: string): string[] {
  return text
    .split(/[\s,;]+/u)
    .map((x) => x.trim().toUpperCase())
    .filter(Boolean);
}

/** A reference value in one short line (screens, CLI): the folder, or the stock ids (first five and a count). */
export function draftRefText(ref: unknown): string {
  const r = ref && typeof ref === "object" ? (ref as Record<string, unknown>) : {};
  if (typeof r.photoPrefix === "string") return r.photoPrefix;
  if (Array.isArray(r.stockIds)) {
    const ids = r.stockIds.map(String);
    return `재고번호 ${ids.slice(0, 5).join(" ")}${ids.length > 5 ? ` 외 ${ids.length - 5}개` : ""} (${ids.length}대)`;
  }
  return "—";
}

/** A new request id: 32 random lowercase hex digits (also the message correlation id). */
export const newRequestId = (): string => randomBytes(16).toString("hex");
/** A message id: 32 random lowercase hex digits. */
export const newStudioMessageId = (): string => randomBytes(16).toString("hex");

export interface StudioEnvelope {
  kind: typeof STUDIO_KIND;
  type: StudioType;
  requestId: string;
  siteId: string;
  from: StudioParty;
  at: string;
}

const envelope = (type: StudioType, requestId: string, at: Date): StudioEnvelope => {
  if (!STUDIO_REQUEST_ID_RE.test(requestId)) throw new RangeError("requestId must be 32 lowercase hex digits");
  return { kind: STUDIO_KIND, type, requestId, siteId: STUDIO_SITE, from: FROM_OF[type], at: at.toISOString() };
};

const bytes = (o: unknown): Buffer => {
  const b = Buffer.from(JSON.stringify(o), "utf8");
  if (b.length > MAX_STUDIO_BYTES) throw new RangeError(`a g9-studio/1 message is at most ${MAX_STUDIO_BYTES} bytes`);
  return b;
};

/** Who a draft is for: "customer" = a customer's photo page (a request with a crm_web_draft_links row). */
export type DraftAudience = "customer";

/**
 * draft.request (crm -> studio): the reason and a checked reference value; with `audience` "customer" (kit 0.12.3) for
 * a request made for a customer - on a resend too. STUDIO 0.2.x ignores the field.
 */
export function draftRequestBody(requestId: string, reason: DraftReason, ref: StudioRef, at: Date, audience: DraftAudience | null = null): Buffer {
  if (!(REASONS as readonly string[]).includes(reason)) throw new RangeError("unknown reason");
  const c = checkRef(ref);
  if (!c.ok) throw new RangeError(c.error);
  if (audience !== null && audience !== "customer") throw new RangeError("unknown audience");
  return bytes({ ...envelope("draft.request", requestId, at), reason, ref: c.ref, ...(audience ? { audience } : {}) });
}

/**
 * photos.info (crm -> aaa, kit 0.12.3): the VIS (1-50, as checkRef takes them) whose photos the collector should
 * describe in photos.ready - reference values only.
 */
export function photosInfoBody(requestId: string, stockIds: readonly string[], at: Date): Buffer {
  const c = checkRef({ stockIds: [...stockIds] });
  if (!c.ok) throw new RangeError(c.error);
  if (!("stockIds" in c.ref)) throw new RangeError("photos.info takes stock ids only");
  return bytes({ ...envelope("photos.info", requestId, at), ref: { stockIds: c.ref.stockIds } });
}

/**
 * One vehicle of photos.extract: the lot its photos come from and the photo numbers in page order (the first = cover);
 * seqs null = all photos of the lot (the body leaves seqs out - the collector then takes the lot's whole photo list).
 */
export interface ExtractVehicle {
  stockId: string;
  lot_key: string;
  seqs: readonly number[] | null;
}

/**
 * photos.extract (crm -> aaa, kit 0.12.4): the photos a person picked on the screen (STUDIO_PICKS), for the collector to
 * save into its bucket - 1-50 vehicles (unique VIS), each with its lot key and 1-24 photo numbers (unique, 1-999), 300 at
 * most in all, or (seqs null) all photos of the lot - not counted in the 300; `draftRequestId` (32 hex, not the request
 * id) is the draft.request that will use them (the collector keys its page photos by it). The CRM always names the lot
 * (the contract lets it out: the latest lot).
 */
export function photosExtractBody(requestId: string, draftRequestId: string, vehicles: readonly ExtractVehicle[], at: Date): Buffer {
  if (!STUDIO_REQUEST_ID_RE.test(draftRequestId)) throw new RangeError("draftRequestId must be 32 lowercase hex digits");
  if (draftRequestId === requestId) throw new RangeError("draftRequestId must differ from requestId");
  if (!Array.isArray(vehicles) || vehicles.length < 1 || vehicles.length > MAX_EXTRACT_VEHICLES) throw new RangeError(`photos.extract takes 1-${MAX_EXTRACT_VEHICLES} vehicles`);
  const seen = new Set<string>();
  let total = 0;
  const out = vehicles.map((v) => {
    if (typeof v.stockId !== "string" || !VIS_RE.test(v.stockId)) throw new RangeError("photos.extract: a stockId is not a VIS");
    if (seen.has(v.stockId)) throw new RangeError("photos.extract: a VIS twice");
    seen.add(v.stockId);
    if (!isLotKey(v.lot_key)) throw new RangeError("photos.extract: a lot key is not the contract's shape");
    // all photos of the lot: no seqs in the body
    if (v.seqs === null) return { stockId: v.stockId, lot_key: v.lot_key };
    const seqs = Array.isArray(v.seqs) ? [...v.seqs] : [];
    if (seqs.length < 1 || seqs.length > MAX_EXTRACT_SEQS || !seqs.every(isPhotoSeq) || new Set(seqs).size !== seqs.length) {
      throw new RangeError(`photos.extract: 1-${MAX_EXTRACT_SEQS} unique photo numbers (1-999) per vehicle`);
    }
    total += seqs.length;
    return { stockId: v.stockId, lot_key: v.lot_key, seqs };
  });
  if (total > MAX_EXTRACT_PHOTOS) throw new RangeError(`photos.extract: at most ${MAX_EXTRACT_PHOTOS} photos`);
  return bytes({ ...envelope("photos.extract", requestId, at), vehicles: out, draftRequestId });
}

/** One car of mark.set: its lot, its VIS when known (the collector's check), and on false to unmark it (default on). */
export interface MarkSetVehicle {
  lot_key: string;
  vis: string | null;
  on?: boolean;
}

export interface MarkSetPayload {
  /** The CRM inquiry id as is (X2 origin.inquiry_id). */
  inquiryId: string;
  /** The CRM customer id - never a name or a contact. */
  customerRef: string;
  /** ISO 3166-1 alpha-2 (upper case); null = left out. */
  country: string | null;
  /** Who asked (the actor, ≤ 40 characters - the caller cuts it); empty = "crm". */
  by: string;
  vehicles: readonly MarkSetVehicle[];
}

/** {inquiryId} (one inquiry) or {customerRef} (all of one customer's) - mark.clear and mark.list. */
export type MarkSelector = { inquiryId: string; customerRef?: undefined } | { customerRef: string; inquiryId?: undefined };

/** The selector as the body carries it; RangeError when it is not exactly one id of MARK_REF_RE. */
function markSelector(sel: MarkSelector): { inquiryId: string } | { customerRef: string } {
  const s = sel as { inquiryId?: unknown; customerRef?: unknown };
  if ((s.inquiryId === undefined) === (s.customerRef === undefined)) throw new RangeError("a mark selector is one of inquiryId · customerRef");
  if (s.inquiryId !== undefined) {
    if (typeof s.inquiryId !== "string" || !MARK_REF_RE.test(s.inquiryId)) throw new RangeError("inquiryId is not the contract's shape");
    return { inquiryId: s.inquiryId };
  }
  if (typeof s.customerRef !== "string" || !MARK_REF_RE.test(s.customerRef)) throw new RangeError("customerRef is not the contract's shape");
  return { customerRef: s.customerRef };
}

/**
 * mark.set (crm -> aaa, kit 0.12.5): mark (or, with on false, unmark) 1-200 cars of one inquiry at the collector -
 * checked as the collector checks it (demand.ts parseMarkSet: a body it would answer bad-ref is never built). No note.
 */
export function markSetBody(requestId: string, p: MarkSetPayload, at: Date): Buffer {
  if (typeof p.inquiryId !== "string" || !MARK_REF_RE.test(p.inquiryId)) throw new RangeError("mark.set: inquiryId is not the contract's shape");
  if (typeof p.customerRef !== "string" || !MARK_REF_RE.test(p.customerRef)) throw new RangeError("mark.set: customerRef is not the contract's shape");
  if (p.country !== null && (typeof p.country !== "string" || !COUNTRY_RE.test(p.country))) throw new RangeError("mark.set: country is ISO 3166-1 alpha-2 in upper case");
  const by = typeof p.by === "string" ? p.by.trim() : "";
  if ([...by].length > 40 || /\p{Cc}/u.test(by)) throw new RangeError("mark.set: by is at most 40 characters, no control characters");
  if (!Array.isArray(p.vehicles) || p.vehicles.length < 1 || p.vehicles.length > MARK_SET_MAX) throw new RangeError(`mark.set takes 1-${MARK_SET_MAX} vehicles`);
  const seen = new Set<string>();
  const vehicles = p.vehicles.map((v) => {
    if (!isMarkLotKey(v.lot_key)) throw new RangeError("mark.set: a lot key is not the collector's shape");
    if (seen.has(v.lot_key)) throw new RangeError("mark.set: a lot key twice");
    seen.add(v.lot_key);
    if (v.vis !== null && (typeof v.vis !== "string" || !VIS_RE.test(v.vis))) throw new RangeError("mark.set: a vis is not a VIS");
    if (v.on !== undefined && typeof v.on !== "boolean") throw new RangeError("mark.set: on is true or false");
    return { lot_key: v.lot_key, ...(v.vis ? { vis: v.vis } : {}), ...(v.on === false ? { on: false } : {}) };
  });
  return bytes({
    ...envelope("mark.set", requestId, at),
    inquiryId: p.inquiryId,
    customerRef: p.customerRef,
    ...(p.country ? { country: p.country } : {}),
    by: by || "crm",
    vehicles,
  });
}

/** mark.clear (crm -> aaa, kit 0.12.5): end the tracking of an inquiry (or of all of a customer's); answered by mark.result {cleared}. */
export function markClearBody(requestId: string, sel: MarkSelector, at: Date): Buffer {
  return bytes({ ...envelope("mark.clear", requestId, at), ...markSelector(sel) });
}

/** mark.list (crm -> aaa, kit 0.12.5): the collector's marks of an inquiry (or a customer) now; answered by mark.state. */
export function markListBody(requestId: string, sel: MarkSelector, at: Date): Buffer {
  return bytes({ ...envelope("mark.list", requestId, at), ...markSelector(sel) });
}

export interface ReleasedPayload {
  draftId: string;
  versionName: string;
  liveUrl: string;
  releaseName: string;
}

/**
 * draft.released (crm -> studio) after the web released the approved version. Checked as STUDIO checks it (web/studio
 * parseInbound): a body STUDIO would dead-letter is never published - the broker would confirm it and the CRM would
 * take the "MQ VM 전송" step as done.
 */
export function draftReleasedBody(requestId: string, p: ReleasedPayload, at: Date): Buffer {
  if (!DRAFT_ID_RE.test(p.draftId)) throw new RangeError("draft.released: invalid draftId");
  if (!plainText(p.versionName, 200)) throw new RangeError("draft.released: invalid versionName");
  if (!isHttpsPage(p.liveUrl)) throw new RangeError("draft.released: liveUrl is not an https page");
  if (!plainText(p.releaseName, 200)) throw new RangeError("draft.released: invalid releaseName");
  return bytes({ ...envelope("draft.released", requestId, at), draftId: p.draftId, versionName: p.versionName, liveUrl: p.liveUrl, releaseName: p.releaseName });
}

// ------------------------------------------------------------------ what the CRM receives

export interface DataReceived {
  ok: boolean;
  vehicles: number;
  photos: number;
  missing: number;
}

export interface DraftReady {
  draftId: string;
  previewUrl: string;
  versionName: string;
  expireTime: string;
  configVersion: number;
  vehicles: number;
  photos: number;
  photosDropped: { plateMasking: number; missing: number };
  /**
   * STUDIO 0.3.0 (Catalogue-STUDIO web/README §1.2, contract 9abdd7a): who the page is for - "customer" = one customer's
   * page on the customer-pages Hosting site at /p/<pageId>/ (released by the CRM's approval with the plate check, never
   * posted); "public" = the promo site's draft (the field absent - STUDIO 0.2.x, or an admin / CLI request).
   */
  audience: PageAudience;
  /** A customer page's id (the request id's first 12 hex digits); null when absent or not that shape. */
  pageId: string | null;
  /** The address a customer page has once released (https, at most 500 characters); null when absent or not that shape. */
  pageUrl: string | null;
  /** The page on the draft's preview channel - what the approver opens (the preview's own host, under /p/<pageId>/). */
  previewPageUrl: string | null;
}

/** The audiences draft.ready names (STUDIO 0.3.0); anything else is kept as "public". */
export const PAGE_AUDIENCES = ["public", "customer"] as const;
export type PageAudience = (typeof PAGE_AUDIENCES)[number];
/** A customer page's id as STUDIO makes it: the first 12 hex digits of the request id. */
export const PAGE_ID_RE = /^[0-9a-f]{12}$/;
/** The longest customer page address the CRM keeps (pageUrl, previewPageUrl). */
export const MAX_PAGE_URL = 500;

/** An https page address without credentials, port, query or fragment, at most MAX_PAGE_URL characters. */
export function plainPageUrl(url: unknown): url is string {
  if (!isHttpsPage(url, MAX_PAGE_URL)) return false;
  const u = new URL(url);
  return !u.port && !u.search && !u.hash && !url.includes("?") && !url.includes("#");
}

/**
 * draft.ready's customer-page fields as the CRM keeps them (never a refusal): the audience ("customer" only when said
 * so), the page id when it is 12 hex digits, pageUrl when it is a plain https address ending in /p/<pageId>/, and
 * previewPageUrl only on the draft's own preview host under /p/<pageId>/ (the approver opens it next to the approval
 * form, so it may not point anywhere else) - else null. STUDIO checks the same shape before it sends
 * (Catalogue-STUDIO web/studio/src/contract.ts readyPageProblem).
 */
export function readyPage(p: { audience: unknown; pageId: unknown; pageUrl: unknown; previewPageUrl: unknown }, previewUrl: string): Pick<DraftReady, "audience" | "pageId" | "pageUrl" | "previewPageUrl"> {
  const audience: PageAudience = p.audience === "customer" ? "customer" : "public";
  const pageId = typeof p.pageId === "string" && PAGE_ID_RE.test(p.pageId) ? p.pageId : null;
  const path = pageId ? `/p/${pageId}/` : null;
  const pageUrl = plainPageUrl(p.pageUrl) && path !== null && new URL(p.pageUrl).pathname === path ? p.pageUrl : null;
  let previewPageUrl: string | null = null;
  if (plainPageUrl(p.previewPageUrl) && path !== null) {
    const u = new URL(p.previewPageUrl);
    if (u.host === new URL(previewUrl).host && u.pathname.startsWith(path)) previewPageUrl = p.previewPageUrl;
  }
  return { audience, pageId, pageUrl, previewPageUrl };
}

export interface DraftFailed {
  stage: FailureStage;
  code: string;
}

/** The auction houses a photos.ready vehicle names; any other value is kept as null. */
export const PHOTO_SITES = ["kcar", "glovis", "kolon"] as const;
export type PhotoSite = (typeof PHOTO_SITES)[number];
/** The auction house a lot key names in its first part (kcar · glovis · kolon), else null - the only part ever shown. */
export function siteOfLotKey(lotKey: string): PhotoSite | null {
  const first = lotKey.split("|", 1)[0]!.toLowerCase();
  return (PHOTO_SITES as readonly string[]).includes(first) ? (first as PhotoSite) : null;
}
/** photos.ready carries at most this many vehicles and this many missing VIS (twice a request's 50). */
export const MAX_PHOTO_VEHICLES = 100;

/**
 * One vehicle of photos.ready (Catalogue-STUDIO review 805e0cc §2.3) as the CRM keeps it: counts, flags, a day and a
 * short token - nothing else gets through (no object names, addresses, plates or VINs). A sub-object the collector left
 * out is null; a sub-object that is there has all its fields.
 */
export interface PhotoVehicle {
  /** The VIS asked for. */
  stockId: string;
  /** The auction house of its lot(s); null for anything else. */
  site: PhotoSite | null;
  /** How many lots of the collector carry it; null when not given. */
  lots: number | null;
  /** The auction house's photos: as listed, and the collector's extraction ([사진 추출]) - how many, and on which day. */
  auction: { sourcePhotos: number; extracted: boolean; extractedPhotos: number; extractedOn: string | null } | null;
  /** G9's own approved photo sets: photos, how many are masked, whether one is marked as the cover. */
  g9: { photos: number; masked: number; cover: boolean } | null;
  /** How many photos a page could take: when plate masking is required, and when it is not. */
  usable: { required: number; notRequired: number } | null;
  /** Why the vehicle cannot go into a page (a short token, "other" for anything else); null = it can. */
  excluded: string | null;
  /**
   * Kit 0.12.4: per lot of the car (its last 5 rounds, K Car · 오토벨 · KOLON) the photo numbers the collector's thumbs
   * store holds now; null = the key was not there (a collector before v7.12.18). Lot keys stay in the database.
   */
  thumbs: ThumbLot[] | null;
}

/** One lot of a photos.ready vehicle's thumbs: its key (opaque, never shown) and the photo numbers there now. */
export interface ThumbLot {
  lot_key: string;
  seqs: number[];
}

export interface PhotosReady {
  vehicles: PhotoVehicle[];
  /** VIS the collector has no data for. */
  missing: string[];
  /**
   * Kit 0.12.4: true = some vehicle carries a thumbs key (the collector serves thumbnails and takes photos.extract);
   * false = vehicles came and none carries it (a collector before v7.12.18); null = unknown - no vehicle came (every VIS
   * missing) or the collector answered with an error (its photos.ready then has no vehicles).
   */
  thumbsSupported: boolean | null;
  /** The collector's error token (bad-ref · internal · too-large, "other" for anything else); null = none. */
  error: string | null;
}

/**
 * One vehicle of photos.extracted: the lot, its photo count on the collector's side (total - the lot's whole photo list,
 * not the photos asked for), saved and failed (of the photos asked for), and the numbers saved.
 */
export interface ExtractedVehicle {
  stockId: string;
  lotKey: string;
  total: number;
  extracted: number;
  failed: number;
  seqs: number[];
}

export interface PhotosExtracted {
  vehicles: ExtractedVehicle[];
  /** VIS the collector has no data for. */
  missing: string[];
  /** The collector's error token (bad-ref · timeout · internal, "other" for anything else); null = none. */
  error: string | null;
}

/** One car of mark.result (kit 0.12.5): its lot (opaque, database only), its VIS, what mark.set did, the collector's mark id. */
export interface MarkResultVehicle {
  lotKey: string;
  vis: string | null;
  status: MarkStatus;
  /** The collector's mark (a positive integer); null when it named none (unknown_lot · no_identity · not_marked). */
  markId: number | null;
}

/**
 * mark.result (kit 0.12.5): the answer to mark.set (inquiryId, customerRef, country, vehicles) or to mark.clear (cleared);
 * a field the answer does not carry is null ([] for vehicles).
 */
export interface MarkResult {
  inquiryId: string | null;
  customerRef: string | null;
  country: string | null;
  /** mark.clear: how many marks the collector ended. */
  cleared: number | null;
  vehicles: MarkResultVehicle[];
  /** The collector's error token (bad-ref · internal, "other" for anything else); null = none. */
  error: string | null;
}

/** One mark of mark.state (kit 0.12.5) - its note, country and last event are not kept. */
export interface MarkStateVehicle {
  /** The lot the car was marked on (null when the collector has none, or not the collector's shape). */
  lotKey: string | null;
  vis: string | null;
  markId: number;
  active: boolean;
  since: string;
  until: string | null;
  inquiryId: string;
  customerRef: string;
}

/** mark.state: the answer to mark.list - the marks of an inquiry (or a customer), active first, 500 at most. */
export interface MarkState {
  inquiryId: string | null;
  customerRef: string | null;
  vehicles: MarkStateVehicle[];
  /** The collector's error token (bad-ref · internal, "other" for anything else); null = none. */
  error: string | null;
}

/** The lot an event is about, as the collector describes it (no plate, no VIN, no grade; 만원). */
export interface TrackLot {
  /** The auction day. */
  date: string;
  /** K Car · 오토벨 · KOLON (PHOTO_SITES); null for anything else. */
  site: PhotoSite | null;
  venue: string;
  lane: string;
  no: string;
  maker: string;
  name: string;
  year: number | null;
  km: number | null;
  start_manwon: number | null;
}

/** One event of track.event (kit 0.12.5), as the CRM keeps it. */
export interface TrackEvent {
  kind: TrackKind;
  /** When it happened (ISO, UTC). */
  at: string;
  /** The lot of the event (database only); null for EXPIRED or a key not of the collector's shape. */
  lotKey: string | null;
  vis: string | null;
  /** The collector's mark - the same car across relists (a new lot key). */
  markId: number;
  lot: TrackLot | null;
  /** RELIST: the car's earlier listings in one line. */
  history: string | null;
  /** PRICE_CHANGE: the start price before and after (만원). */
  price: { old_manwon: number; new_manwon: number } | null;
  /** RESULT: the house's word for it, the hammer price (만원 - the owner's screen only, never sent to a customer), why. */
  result: { status: string; hammer_manwon: number | null; reason: string | null } | null;
  /** CROSS_LIST: where else the car is listed. */
  other: string | null;
  /** EXPIRED: no relisting for `days` days after `last_date`. */
  expired: { days: number; last_date: string } | null;
}

/** track.event: one inquiry's (and customer's) events. */
export interface TrackEvents {
  inquiryId: string;
  customerRef: string;
  events: TrackEvent[];
}

export type CrmInbound =
  | { ok: true; type: "draft.started"; env: StudioEnvelope }
  | { ok: true; type: "data.received"; env: StudioEnvelope; received: DataReceived }
  | { ok: true; type: "draft.ready"; env: StudioEnvelope; ready: DraftReady }
  | { ok: true; type: "draft.failed"; env: StudioEnvelope; failed: DraftFailed }
  | { ok: true; type: "photos.ready"; env: StudioEnvelope; photos: PhotosReady }
  | { ok: true; type: "photos.extracted"; env: StudioEnvelope; extracted: PhotosExtracted }
  | { ok: true; type: "mark.result"; env: StudioEnvelope; result: MarkResult }
  | { ok: true; type: "mark.state"; env: StudioEnvelope; state: MarkState }
  | { ok: true; type: "track.event"; env: StudioEnvelope; track: TrackEvents };
/** The marks' messages from the collector (kit 0.12.5) - studio/marks.ts MarkFlow handles them. */
export type MarkInbound = Extract<CrmInbound, { type: "mark.result" | "mark.state" | "track.event" }>;

/** Why a message was refused (logged as this word, then dead-lettered). */
export type InboundRefusal = { ok: false; why: string };

export interface InboundMessage {
  content: Buffer;
  fields: { routingKey: string };
  properties: { correlationId?: string; type?: string; contentType?: string; appId?: string };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const count = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 1_000_000;
const AT_Z = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/;
/** A short token as the CRM keeps it (failure codes, photos.ready excluded): FAILURE_CODE_RE without a VIN, else "other". */
const token = (v: string): string => (FAILURE_CODE_RE.test(v) && !FULL_VIN_I.test(v) ? v : "other");

/**
 * A photos.ready vehicle's thumbs (kit 0.12.4): null when the key is not there (or null); otherwise its lots - an entry
 * with a bad lot key or bad photo numbers (not integers 1-999, repeated) is dropped, not the message; the first 5 lots
 * and 200 photo numbers of the car are kept, in the collector's order. A value that is no list keeps nothing.
 */
function thumbLots(raw: unknown): ThumbLot[] | null {
  if (raw === undefined || raw === null) return null;
  if (!Array.isArray(raw)) return [];
  const out: ThumbLot[] = [];
  let room = MAX_THUMB_SEQS;
  for (const t of raw) {
    if (out.length >= MAX_THUMB_LOTS) break;
    if (!isObj(t) || !isLotKey(t.lot_key) || out.some((x) => x.lot_key === t.lot_key)) continue;
    const seqs = t.seqs;
    if (!Array.isArray(seqs) || !seqs.every(isPhotoSeq) || new Set(seqs).size !== seqs.length) continue;
    const kept = (seqs as number[]).slice(0, room);
    room -= kept.length;
    out.push({ lot_key: t.lot_key, seqs: kept });
  }
  return out;
}

/** One photos.ready vehicle as the CRM keeps it; null when it is not the contract's shape. */
function photoVehicle(v: unknown): PhotoVehicle | null {
  if (!isObj(v)) return null;
  if (typeof v.stockId !== "string" || !VIS_RE.test(v.stockId)) return null;
  if (v.lots !== undefined && v.lots !== null && !count(v.lots)) return null;
  const sub = (k: string): Record<string, unknown> | null | false => (v[k] === undefined || v[k] === null ? null : isObj(v[k]) ? v[k] : false);
  const a = sub("auction");
  const g = sub("g9");
  const u = sub("usable");
  if (a === false || g === false || u === false) return null;
  let auction: PhotoVehicle["auction"] = null;
  if (a) {
    const on = a.extractedOn;
    if (!count(a.sourcePhotos) || typeof a.extracted !== "boolean" || !count(a.extractedPhotos)) return null;
    if (on !== undefined && on !== null && (typeof on !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(on) || !isDay(on))) return null;
    auction = { sourcePhotos: a.sourcePhotos, extracted: a.extracted, extractedPhotos: a.extractedPhotos, extractedOn: typeof on === "string" ? on : null };
  }
  if (g && (!count(g.photos) || !count(g.masked) || typeof g.cover !== "boolean")) return null;
  if (u && (!count(u.required) || !count(u.notRequired))) return null;
  const ex = v.excluded;
  return {
    stockId: v.stockId,
    site: (PHOTO_SITES as readonly unknown[]).includes(v.site) ? (v.site as PhotoSite) : null,
    lots: count(v.lots) ? v.lots : null,
    auction,
    g9: g ? { photos: g.photos as number, masked: g.masked as number, cover: g.cover as boolean } : null,
    usable: u ? { required: u.required as number, notRequired: u.notRequired as number } : null,
    // a short token; free text (a folder, a name) or a token with a VIN in it is kept as "other"
    excluded: ex === undefined || ex === null ? null : typeof ex === "string" && ex.length <= 80 ? token(ex) : "other",
    thumbs: thumbLots(v.thumbs),
  };
}

/** A count of photos.extracted (0-10,000). */
const small = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 10_000;

/** One photos.extracted vehicle; null when it is not the contract's shape. */
function extractedVehicle(v: unknown): ExtractedVehicle | null {
  if (!isObj(v) || typeof v.stockId !== "string" || !VIS_RE.test(v.stockId) || !isLotKey(v.lot_key)) return null;
  if (!small(v.total) || !small(v.extracted) || !small(v.failed)) return null;
  const seqs = v.seqs;
  if (!Array.isArray(seqs) || !seqs.every(isPhotoSeq) || new Set(seqs).size !== seqs.length) return null;
  return { stockId: v.stockId, lotKey: v.lot_key, total: v.total, extracted: v.extracted, failed: v.failed, seqs: [...(seqs as number[])] };
}

// ------------------------------------------------------------------ kit 0.12.5: the marks' answers and track.event

/** A mark id: a positive integer; else null. */
const markIdOf = (v: unknown): number | null => (Number.isSafeInteger(v) && (v as number) >= 1 ? (v as number) : null);
/** An inquiry id or a customer ref (MARK_REF_RE); else null. */
const refOf = (v: unknown): string | null => (typeof v === "string" && MARK_REF_RE.test(v) ? v : null);
const visOf = (v: unknown): string | null => (typeof v === "string" && VIS_RE.test(v) ? v : null);
/** The collector's error of a mark answer: bad-ref · internal as they are, anything else "other"; null = none. */
const markError = (v: unknown): string | null => (v === undefined || v === null ? null : v === "bad-ref" || v === "internal" ? v : "other");
/** An integer in [min, max]; else null. */
const intIn = (v: unknown, min: number, max: number): number | null => (Number.isSafeInteger(v) && (v as number) >= min && (v as number) <= max ? (v as number) : null);
/** The largest 만원 amount kept (1,000억 원). */
const MAX_MANWON = 10_000_000;
const ISO_AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:?\d{2})$/;
/** An ISO date-time with its zone, as toISOString() gives it; null when it is not one. */
const isoAt = (v: unknown): string | null => {
  if (typeof v !== "string" || v.length > 40 || !ISO_AT.test(v)) return null;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
};
const dayOf = (v: unknown): string | null => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && isDay(v) ? v : null);
/**
 * A text of the collector's event: control characters removed, trimmed, cut to `max` characters; null when it is no
 * text or has a plate- or VIN-like run (the callers keep "" for a lot field, null for history · other · reason).
 */
function eventText(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null;
  const t = v.replace(/\p{Cc}/gu, "").trim();
  if (PLATE_LIKE.test(t) || FULL_VIN_I.test(t)) return null;
  return [...t].slice(0, max).join("").trimEnd();
}

/** The lot of an event; null when it is not there or has no auction day. A start price of 0 (none) is null. */
function trackLot(v: unknown): TrackLot | null {
  if (!isObj(v)) return null;
  const date = dayOf(v.date);
  if (!date) return null;
  const text = (k: string, max: number) => eventText(v[k], max) ?? "";
  return {
    date,
    site: (PHOTO_SITES as readonly unknown[]).includes(v.site) ? (v.site as PhotoSite) : null,
    venue: text("venue", 40),
    lane: text("lane", 20),
    no: text("no", 20),
    maker: text("maker", 40),
    name: text("name", 80),
    year: intIn(v.year, 1950, 2100),
    km: intIn(v.km, 0, 10_000_000),
    start_manwon: intIn(v.start_manwon, 1, MAX_MANWON),
  };
}

/** One event of track.event; null (dropped) without a known kind, a time or a mark id. */
function trackEvent(v: unknown): TrackEvent | null {
  if (!isObj(v) || !(TRACK_KINDS as readonly unknown[]).includes(v.kind)) return null;
  const at = isoAt(v.at);
  const markId = markIdOf(v.markId);
  if (!at || markId === null) return null;
  const p = isObj(v.price) ? v.price : null;
  const oldPrice = p ? intIn(p.old_manwon, 0, MAX_MANWON) : null;
  const newPrice = p ? intIn(p.new_manwon, 0, MAX_MANWON) : null;
  const r = isObj(v.result) ? v.result : null;
  const e = isObj(v.expired) ? v.expired : null;
  const days = e ? intIn(e.days, 0, 3650) : null;
  const last = e ? dayOf(e.last_date) : null;
  return {
    kind: v.kind as TrackKind,
    at,
    lotKey: isMarkLotKey(v.lot_key) ? v.lot_key : null,
    vis: visOf(v.vis),
    markId,
    lot: trackLot(v.lot),
    history: eventText(v.history, 300) || null,
    price: oldPrice !== null && newPrice !== null ? { old_manwon: oldPrice, new_manwon: newPrice } : null,
    // the collector sends 0 when there is no hammer price
    result: r ? { status: eventText(r.status, 20) ?? "", hammer_manwon: intIn(r.hammer_manwon, 1, MAX_MANWON), reason: eventText(r.reason, 80) || null } : null,
    other: eventText(v.other, 120) || null,
    expired: days !== null && last ? { days, last_date: last } : null,
  };
}

/** One mark of mark.state; null (dropped) when it is not the contract's shape. */
function markStateVehicle(v: unknown): MarkStateVehicle | null {
  if (!isObj(v)) return null;
  const markId = markIdOf(v.markId);
  const since = isoAt(v.since);
  const until = v.until === undefined || v.until === null ? null : isoAt(v.until);
  const inquiryId = refOf(v.inquiryId);
  const customerRef = refOf(v.customerRef);
  if (markId === null || typeof v.active !== "boolean" || !since || (v.until !== undefined && v.until !== null && !until) || !inquiryId || !customerRef) return null;
  return { lotKey: isMarkLotKey(v.lot_key) ? v.lot_key : null, vis: visOf(v.vis), markId, active: v.active, since, until, inquiryId, customerRef };
}

/** An https address without credentials, white space or control characters (preview and live pages). */
export function isHttpsPage(url: unknown, max = 2000): url is string {
  if (typeof url !== "string" || !url || url.length > max || /[\s\p{Cc}]/u.test(url)) return false;
  try {
    const u = new URL(url);
    return u.protocol === "https:" && !u.username && !u.password && !!u.hostname;
  } catch {
    return false;
  }
}

/**
 * A Firebase Hosting preview-channel page of the site the version belongs to: https, host
 * "<site>--<channel>.web.app" (or .firebaseapp.com), no credentials, port, query or fragment. The approver opens this
 * link from the admin screen next to the approval form, so it may not point anywhere else.
 */
export function isPreviewPage(url: unknown, site: string): url is string {
  if (!isHttpsPage(url, 300)) return false;
  const u = new URL(url);
  if (u.port || u.search || u.hash || url.includes("#") || url.includes("?")) return false;
  const host = u.hostname.toLowerCase();
  const m = /^([a-z0-9-]+)\.(?:web\.app|firebaseapp\.com)$/.exec(host);
  return !!m && m[1]!.startsWith(`${site}--`) && m[1]!.length > site.length + 2;
}

/**
 * One message from crm.studio: the envelope (kind, a type the CRM consumes, routing key = type = properties.type,
 * a 32-hex requestId = correlation id, site g9-promo, from = the type's publisher = app_id, `at` in UTC) and the
 * payload fields the type requires. Unknown extra fields are ignored.
 */
export function parseCrmInbound(msg: InboundMessage): CrmInbound | InboundRefusal {
  if (msg.content.length > MAX_STUDIO_BYTES) return { ok: false, why: "too-large" };
  const ct = msg.properties.contentType;
  if (ct !== undefined && ct !== "application/json") return { ok: false, why: "content-type" };
  let b: unknown;
  try {
    b = JSON.parse(msg.content.toString("utf8"));
  } catch {
    return { ok: false, why: "json" };
  }
  if (!isObj(b)) return { ok: false, why: "json" };
  if (b.kind !== STUDIO_KIND) return { ok: false, why: "kind" };
  const type = b.type as CrmInboundType;
  if (!(CRM_CONSUMES as readonly string[]).includes(type)) return { ok: false, why: "type" };
  if (msg.fields.routingKey !== type || (msg.properties.type !== undefined && msg.properties.type !== type)) return { ok: false, why: "routing-key" };
  if (typeof b.requestId !== "string" || !STUDIO_REQUEST_ID_RE.test(b.requestId)) return { ok: false, why: "request-id" };
  if (msg.properties.correlationId !== undefined && msg.properties.correlationId !== b.requestId) return { ok: false, why: "correlation-id" };
  if (b.siteId !== STUDIO_SITE) return { ok: false, why: "site" };
  if (b.from !== FROM_OF[type] || (msg.properties.appId !== undefined && msg.properties.appId !== b.from)) return { ok: false, why: "from" };
  if (typeof b.at !== "string" || !AT_Z.test(b.at) || Number.isNaN(Date.parse(b.at))) return { ok: false, why: "at" };
  const env: StudioEnvelope = { kind: STUDIO_KIND, type, requestId: b.requestId, siteId: STUDIO_SITE, from: FROM_OF[type], at: b.at };
  const inner = isObj(b.payload) ? b.payload : {};
  const pl = (k: string): unknown => (b as Record<string, unknown>)[k] ?? inner[k];
  switch (type) {
    case "draft.started":
      return pl("stage") === "started" ? { ok: true, type, env } : { ok: false, why: "started" };
    case "data.received": {
      const r = { ok: pl("ok"), vehicles: pl("vehicles"), photos: pl("photos"), missing: pl("missing") };
      if (typeof r.ok !== "boolean" || !count(r.vehicles) || !count(r.photos) || !count(r.missing)) return { ok: false, why: "received" };
      return { ok: true, type, env, received: r as DataReceived };
    }
    case "draft.ready": {
      const dropped = pl("photosDropped");
      const r = {
        draftId: pl("draftId"),
        previewUrl: pl("previewUrl"),
        versionName: pl("versionName"),
        expireTime: pl("expireTime"),
        configVersion: pl("configVersion"),
        vehicles: pl("vehicles"),
        photos: pl("photos"),
      };
      if (typeof r.draftId !== "string" || !DRAFT_ID_RE.test(r.draftId)) return { ok: false, why: "draft-id" };
      if (!isHttpsPage(r.previewUrl)) return { ok: false, why: "preview-url" };
      // the version as Firebase names it, and a preview page of that version's site (the approver opens this link)
      const version = typeof r.versionName === "string" ? VERSION_NAME_RE.exec(r.versionName) : null;
      if (!version) return { ok: false, why: "version-name" };
      if (!isPreviewPage(r.previewUrl, version[1]!)) return { ok: false, why: "preview-url" };
      if (typeof r.expireTime !== "string" || r.expireTime.length > 40 || Number.isNaN(Date.parse(r.expireTime))) return { ok: false, why: "expire-time" };
      if (!Number.isInteger(r.configVersion) || (r.configVersion as number) < 0) return { ok: false, why: "config-version" };
      if (!count(r.vehicles) || !count(r.photos)) return { ok: false, why: "ready-counts" };
      if (!isObj(dropped) || !count(dropped.plateMasking) || !count(dropped.missing)) return { ok: false, why: "photos-dropped" };
      return {
        ok: true,
        type,
        env,
        ready: {
          draftId: r.draftId,
          previewUrl: r.previewUrl,
          versionName: version[0],
          expireTime: new Date(r.expireTime).toISOString(),
          configVersion: r.configVersion as number,
          vehicles: r.vehicles,
          photos: r.photos,
          photosDropped: { plateMasking: dropped.plateMasking, missing: dropped.missing },
          // STUDIO 0.3.0: a customer page's fields (absent = a public draft; a value not of their shape is kept as null)
          ...readyPage({ audience: pl("audience"), pageId: pl("pageId"), pageUrl: pl("pageUrl"), previewPageUrl: pl("previewPageUrl") }, r.previewUrl),
        },
      };
    }
    case "draft.failed": {
      const stage = pl("stage");
      const code = pl("code");
      if (typeof stage !== "string" || !(FAILURE_STAGES as readonly string[]).includes(stage)) return { ok: false, why: "stage" };
      if (typeof code !== "string" || !code || code.length > 80) return { ok: false, why: "code" };
      // a code is a short token; anything else (free text that could carry a folder or a name, a token with a VIN in
      // it in either case) is kept as "other" - the code is stored, shown on the admin screen and printed by the CLI
      return { ok: true, type, env, failed: { stage: stage as FailureStage, code: token(code) } };
    }
    case "photos.ready": {
      // kit 0.12.3: at most 100 vehicles of the contract's shape (a later repeat of a VIS is dropped) and 100 missing VIS
      const vs = pl("vehicles");
      const miss = pl("missing") ?? [];
      if (!Array.isArray(vs) || vs.length > MAX_PHOTO_VEHICLES) return { ok: false, why: "photos-vehicles" };
      if (!Array.isArray(miss) || miss.length > MAX_PHOTO_VEHICLES || !miss.every((x) => typeof x === "string" && VIS_RE.test(x))) return { ok: false, why: "photos-missing" };
      const vehicles: PhotoVehicle[] = [];
      for (const raw of vs) {
        const v = photoVehicle(raw);
        if (!v) return { ok: false, why: "photos-vehicle" };
        if (!vehicles.some((x) => x.stockId === v.stockId)) vehicles.push(v);
      }
      // the collector's error (bad-ref · internal · too-large - its vehicles are then left out): a short token, else "other"
      const err = pl("error");
      const error = err === undefined || err === null ? null : typeof err === "string" && err.length > 0 && err.length <= 80 ? token(err) : "other";
      // kit 0.12.4: a thumbs key on any vehicle (even []) = a collector that serves thumbnails and takes photos.extract;
      // none of the vehicles with one = a collector before v7.12.18; no vehicle at all (every VIS missing) or an error
      // answer says nothing of it (null)
      const keyed = vs.some((x) => isObj(x) && x.thumbs !== undefined && x.thumbs !== null);
      const thumbsSupported = keyed ? true : vs.length === 0 || error !== null ? null : false;
      return { ok: true, type, env, photos: { vehicles, missing: [...new Set(miss as string[])], thumbsSupported, error } };
    }
    case "photos.extracted": {
      // kit 0.12.4: at most 50 vehicles of the contract's shape (a later repeat of a VIS is dropped) and 100 missing VIS
      const vs = pl("vehicles");
      const miss = pl("missing") ?? [];
      const err = pl("error");
      if (!Array.isArray(vs) || vs.length > MAX_EXTRACT_VEHICLES) return { ok: false, why: "extracted-vehicles" };
      if (!Array.isArray(miss) || miss.length > MAX_PHOTO_VEHICLES || !miss.every((x) => typeof x === "string" && VIS_RE.test(x))) return { ok: false, why: "extracted-missing" };
      const vehicles: ExtractedVehicle[] = [];
      for (const raw of vs) {
        const v = extractedVehicle(raw);
        if (!v) return { ok: false, why: "extracted-vehicle" };
        if (!vehicles.some((x) => x.stockId === v.stockId)) vehicles.push(v);
      }
      // a short token (bad-ref · timeout · internal); free text or anything else is kept as "other"
      const error = err === undefined || err === null ? null : typeof err === "string" && err.length > 0 && err.length <= 80 ? token(err) : "other";
      return { ok: true, type, env, extracted: { vehicles, missing: [...new Set(miss as string[])], error } };
    }
    case "mark.result": {
      // kit 0.12.5: the envelope decides (an answer the CRM can file); a car of a bad lot key or an unknown status is
      // dropped, not the message - 200 cars at most, a later repeat of a lot dropped
      const vs = pl("vehicles");
      const vehicles: MarkResultVehicle[] = [];
      for (const raw of Array.isArray(vs) ? vs : []) {
        if (vehicles.length >= MARK_SET_MAX) break;
        if (!isObj(raw) || !isMarkLotKey(raw.lot_key) || !(MARK_STATUSES as readonly unknown[]).includes(raw.status)) continue;
        if (vehicles.some((x) => x.lotKey === raw.lot_key)) continue;
        vehicles.push({ lotKey: raw.lot_key, vis: visOf(raw.vis), status: raw.status as MarkStatus, markId: markIdOf(raw.markId) });
      }
      const c = pl("country");
      const country = typeof c === "string" ? c.trim().toUpperCase() : "";
      const cleared = pl("cleared");
      return {
        ok: true,
        type,
        env,
        result: { inquiryId: refOf(pl("inquiryId")), customerRef: refOf(pl("customerRef")), country: COUNTRY_RE.test(country) ? country : null, cleared: count(cleared) ? cleared : null, vehicles, error: markError(pl("error")) },
      };
    }
    case "mark.state": {
      // kit 0.12.5: 500 marks at most (a later repeat of a mark dropped); a mark not of the contract's shape is dropped
      const vs = pl("vehicles");
      const vehicles: MarkStateVehicle[] = [];
      for (const raw of Array.isArray(vs) ? vs : []) {
        if (vehicles.length >= MARK_LIST_MAX) break;
        const v = markStateVehicle(raw);
        if (v && !vehicles.some((x) => x.markId === v.markId)) vehicles.push(v);
      }
      return { ok: true, type, env, state: { inquiryId: refOf(pl("inquiryId")), customerRef: refOf(pl("customerRef")), vehicles, error: markError(pl("error")) } };
    }
    case "track.event": {
      // kit 0.12.5: one inquiry's and customer's events, 100 at most; a bad event is dropped, not the message
      const inquiryId = refOf(pl("inquiryId"));
      const customerRef = refOf(pl("customerRef"));
      if (!inquiryId || !customerRef) return { ok: false, why: "track-ref" };
      const es = pl("events");
      if (!Array.isArray(es) || es.length > TRACK_BATCH_MAX) return { ok: false, why: "track-events" };
      return { ok: true, type, env, track: { inquiryId, customerRef, events: es.map(trackEvent).filter((e): e is TrackEvent => e !== null) } };
    }
  }
  return { ok: false, why: "type" };
}
