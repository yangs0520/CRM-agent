/**
 * The screen's half of the request check for the dedicated screen's web API (kit 0.12.7, PRD R17 G안): a TypeScript
 * port of cloud/apps_script/Code.gs submitRequest - the same fields, limits, normalisation and messages, so the one
 * Index.html is taken or refused the same way on both paths (the Apps Script test runs Code.gs beside it on the same
 * inputs). The VM checks again when it handles the request (bridge.ts checkRequest), as it does for Apps Script.
 *
 * What differs: the actor is the address the Firebase token proved (not Session.getEffectiveUser), the request carries
 * via "web", gs_version is "web-<kit>" and the id comes from node:crypto - and (kit 0.12.11, PRD R18 A plan) send_now:
 * [보내기] on a draft (MESSAGE_DRAFT · BUYER_TG_DRAFT · TEMPLATE_DRAFT) with shown_sha256 and confirm_account is taken
 * here only - Code.gs refuses it (the Apps Script screen's actor is a record, not a proof). Kit 0.12.11: STUDIO_APPROVE
 * ([사진 페이지 승인] - web_draft_id and plate_checked true, only those) is taken here only too; Code.gs refuses it
 * (STUDIO_APPROVE_WEB_ONLY - its actor is not a proved sign-in).
 */
import { randomUUID } from "node:crypto";
import { PLATE_CHECK_REQUIRED } from "../studio/settings.js";

export const WEB_GS_PREFIX = "web-";

/** Code.gs REQUEST_KINDS (schema_version 1). */
const REQUEST_KINDS = ["DISPATCH_APPROVE", "DISPATCH_REJECT", "MESSAGE_RELABEL", "MESSAGE_STATE", "MESSAGE_STAGE", "INQUIRY_TEST",
  "DEAL_CREATE", "DEAL_STAGE", "DEAL_EDIT", "CUSTOMER_NOTE", "MESSAGE_DRAFT",
  "BUYER_LINK", "BUYER_UNLINK", "TG_CONTACT_LINK", "TG_CONTACT_DISMISS", "BUYER_TG_DRAFT", "ERP_SYNC", "DEAL_ERP_LINK",
  "TEMPLATE_DRAFT", "STUDIO_REQUEST", "STUDIO_PHOTOS", "STUDIO_THUMBS", "STUDIO_PICKS", "MARK_SET", "MARK_CLEAR", "MARK_LIST",
  "INQUIRY_SEARCH", "PROPOSAL_DRAFT", "SEARCH_THUMBS", "DISPATCH_CANCEL", "STUDIO_APPROVE"] as const;
const BUYER_KINDS = ["BUYER_LINK", "BUYER_UNLINK", "TG_CONTACT_LINK", "TG_CONTACT_DISMISS", "BUYER_TG_DRAFT", "ERP_SYNC", "DEAL_ERP_LINK"];
const MAX_BUYER_CODE_CHARS = 80;
/** DEAL_ERP_LINK's number: an ERP 계약번호 or (kit 0.12.9) a P/I document's 견적번호 - the VM finds which in the mirror. */
const MAX_CONTRACT_NO_CHARS = 64;
const TG_USER_ID_RE = /^[1-9][0-9]{0,19}$/;
const TEMPLATE_ID_RE = /^T[0-9]{2}$/;
const TEMPLATE_LANGS = ["ko", "en"];
const MAX_TEMPLATE_VERSION = 9999;
const MAX_ERP_VIDS = 10;
const MAX_ERP_VID_CHARS = 80;
const WEB_DRAFT_ID_RE = /^[0-9a-f]{32}$/;
const MANUAL_FIELDS = ["bl_no", "vessel", "eta"];
const BL_NO_RE = /^[A-Z]{4}[0-9]{6,12}$/;
const MAX_VESSEL_CHARS = 60;
const FORMAT_RE = /\p{Cf}/u;
const VIS_RE = /^[A-HJ-NPR-Z0-9]{8}$/;
const MAX_STUDIO_VIS = 50;
const MAX_THUMB_VIS = 10;
const MAX_PICK_VIS = 50;
const MAX_PICKS_PER_CAR = 24;
const MAX_PICK_PHOTOS = 300;
const MAX_THUMB_IDX = 48;
const THUMB_JOB_RE = /^[0-9a-f]{32}$/;
const MARK_KINDS = ["MARK_SET", "MARK_CLEAR", "MARK_LIST"];
const MARK_FIELDS: Record<string, string[]> = { MARK_SET: ["customer_id", "inquiry_id", "vis"], MARK_CLEAR: ["customer_id", "inquiry_id"], MARK_LIST: ["customer_id", "inquiry_id"] };
const MARK_REF_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
const MAX_MARK_VIS = 200;
const FLOW_KINDS = ["INQUIRY_SEARCH", "PROPOSAL_DRAFT", "SEARCH_THUMBS"];
const FLOW_FIELDS: Record<string, string[]> = { INQUIRY_SEARCH: ["customer_id", "inquiry_id"], PROPOSAL_DRAFT: ["customer_id", "inquiry_id", "vis", "note"], SEARCH_THUMBS: ["inquiry_id", "search_id", "vis"] };
const MAX_PROPOSAL_VIS = 20;
const CONTROL_RE = /[\x00-\x1f\x7f-\x9f]/;
const INVISIBLE_TEXT = "보이지 않는 글자(폭 0 · 방향 제어 · 소프트 하이픈 · 한글 채움 문자 등)가 있습니다 — 지우고 다시 쓰세요";
const INVISIBLE_RE = /[\p{Cf}͏ᅟᅠ឴឵᠋-᠍᠏⠀ㅤﾠ]/u;
const MESSAGE_LABELS = ["inquiry.stock", "inquiry.price", "file.photo", "file.video", "doc.contract", "doc.registration", "doc.deregistration",
  "doc.export_declaration", "fund.transfer", "other.greeting", "other.thanks", "other.opt_out", "other.unknown"];
const MESSAGE_STATES = ["open", "doing", "done"];
const REQUEST_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
export const SCREEN_MAX_REQUEST_BYTES = 16 * 1024;
const MAX_NOTE_CHARS = 200;
const MAX_INQUIRY_CHARS = 2000;
const MAX_DRAFT_CHARS = 1000;
const DEAL_STAGE_COUNT = 13;
const STAGE_RANGE_ERROR = `단계는 1 ~ ${DEAL_STAGE_COUNT} 입니다`;
const MESSAGE_STAGE_RANGE_ERROR = `메시지 단계는 0(해당 없음) ~ ${DEAL_STAGE_COUNT} 입니다`;
const STAGE_TABLE_OLD = "화면이 옛 판(14단계)입니다 — 새로 고침하세요 (Apps Script crm-0.12.6)";
const DEAL_ID_RE = /^D-[0-9]{4,}$/;
const DEAL_STATUSES = ["open", "hold", "done", "cancelled"];
const DEAL_DOCS = ["export_declaration", "deregistration"];
const DOC_STATES = ["requested", "sent"];
const PROPOSAL_KINDS = ["stock", "price"];
const DEAL_EDIT_FIELDS = ["title", "status", "currency", "offer_amount", "terms", "next_action"];
/** Kit 0.12.9: DEAL_EDIT of the 견적 - it comes from the ERP (storage/deals.ts PI_FROM_ERP). */
const PI_FIELDS = ["pi_no", "pi_amount"];
const PI_FROM_ERP = "견적 번호 · 금액은 ERP 에서 옵니다";
/** Kit 0.12.9: DEAL_CREATE without inquiry_id (storage/deals.ts DEAL_NEEDS_INQUIRY - 새 거래는 문의에서만). */
const DEAL_NEEDS_INQUIRY = "문의(탐색번호)를 골라야 거래를 만들 수 있습니다";
const MAX_AMOUNT = 999999999999;
/**
 * Kit 0.12.11 (R18 A plan): [보내기] - a draft and its approval in one request, the approver's own on the dedicated
 * address. shown_sha256 = SHA-256 (hex) of the text the screen showed (the VM's slots as {{slot}}); the VM compares it
 * with its own text before it approves.
 */
const SEND_NOW_KINDS = ["MESSAGE_DRAFT", "BUYER_TG_DRAFT", "TEMPLATE_DRAFT"];
const SHA256_RE = /^[0-9a-f]{64}$/;
const SEND_NOW_BAD = "바로 보내기 값이 올바르지 않습니다";
const SEND_NOW_PROPOSAL = "차량 제시는 [보내기]가 없습니다 — [차량 제시] 뒤 발송 승인에서 승인하세요";
const SEND_NOW_KINDS_ONLY = "[보내기]는 직접 쓴 글 · 바이어 글 · 정형 문구에만 있습니다";
const SHOWN_SHA_BAD = "화면에 보인 글의 지문이 없습니다 — 화면을 새로 고친 뒤 다시 누르세요";

/** A refusal with the screen's message (Code.gs throws Error(message)). */
class Refuse extends Error {}
const no = (message: string): never => {
  throw new Refuse(message);
};

type Req = Record<string, unknown>;
type Out = Record<string, unknown>;

const len = (s: string): number => Array.from(s).length;
/** Code.gs String(x == null ? '' : x) */
const text = (v: unknown): string => (v == null ? "" : String(v));
const isNum = (v: unknown): v is number => typeof v === "number";

function isDay(d: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;
}

function refId(v: unknown, what: string): string {
  const s = text(v);
  if (!s || s.length > 200 || /[\x00-\x1f\x7f]/.test(s)) no(`${what} 번호가 올바르지 않습니다`);
  return s;
}

function buyerCode(v: unknown): string {
  const s = typeof v === "string" ? v : "";
  if (!s.trim() || len(s) > MAX_BUYER_CODE_CHARS || /[\x00-\x1f\x7f-\x9f]/.test(s)) no("바이어 코드가 올바르지 않습니다");
  return s;
}

function tgUserId(v: unknown): string {
  const s = typeof v === "number" && Number.isFinite(v) && Math.floor(v) === v && v > 0 && v <= 9007199254740991 ? String(v) : typeof v === "string" ? v.trim() : "";
  if (!TG_USER_ID_RE.test(s)) no("Telegram 사용자 ID 가 올바르지 않습니다");
  return s;
}

function draftText(t: string): string {
  if (INVISIBLE_RE.test(t)) no(INVISIBLE_TEXT);
  return t;
}

function noAttachments(req: Req): void {
  const a = req.attachments;
  if (a == null || (Array.isArray(a) && !a.length)) return;
  no("첨부 파일은 아직 보낼 수 없습니다 — 계약서 · 사진 파일은 키트 0.13.0 부터");
}

function vessel(s: string): void {
  if (!s) no("선명이 비어 있습니다");
  if (CONTROL_RE.test(s) || INVISIBLE_RE.test(s) || FORMAT_RE.test(s)) no("선명에 보이지 않는 글자(제어 문자 · 폭 0 · 방향 제어 · 소프트 하이픈)가 있습니다 — 지우고 다시 쓰세요");
  if (s.includes("{{")) no("선명에 {{ 를 쓸 수 없습니다");
  if (len(s) > MAX_VESSEL_CHARS || /[0-9]{3}/.test(s)) no(`선명은 ${MAX_VESSEL_CHARS}자까지, 숫자 3자리 연속 없이 적으세요`);
}

function visList(list: unknown[]): string[] {
  const vis: string[] = [];
  for (const x of list) {
    const s = typeof x === "string" ? x.trim().toUpperCase() : "";
    if (!VIS_RE.test(s)) no("VIS 는 8자리입니다 (VIN 10~17번째 — 영문 대문자 · 숫자, I · O · Q 없음)");
    if (!vis.includes(s)) vis.push(s);
  }
  return vis;
}

function dealRequest(kind: string, req: Req, o: Out): void {
  const amount = (v: unknown): boolean => isNum(v) && Number.isFinite(v) && v >= 0 && v <= MAX_AMOUNT;
  const stage = (v: unknown): boolean => isNum(v) && Math.floor(v) === v && v >= 1 && v <= DEAL_STAGE_COUNT;
  const message = (): void => {
    if (req.message_id == null || req.message_id === "") return;
    o.message_id = refId(req.message_id, "메시지");
  };
  if (kind === "DEAL_CREATE" || kind === "DEAL_STAGE") {
    if (req.stages !== DEAL_STAGE_COUNT) no(STAGE_TABLE_OLD);
    o.stages = DEAL_STAGE_COUNT;
  }
  if (kind === "CUSTOMER_NOTE" || kind === "MESSAGE_DRAFT" || kind === "DEAL_CREATE") o.customer_id = refId(req.customer_id, "고객");
  if (kind === "CUSTOMER_NOTE") return;
  if (kind === "MESSAGE_DRAFT") {
    const t = text(req.text).trim();
    if (!t) no("보낼 메시지를 입력하세요");
    if (len(t) > MAX_DRAFT_CHARS) no(`메시지는 ${MAX_DRAFT_CHARS}자까지입니다`);
    o.text = draftText(t);
    return;
  }
  if (kind === "DEAL_CREATE") {
    const title = text(req.title).trim();
    if (!title) no("차량(거래 이름)을 입력하세요");
    if (len(title) > 120) no("차량(거래 이름)은 120자까지입니다");
    o.title = title;
    if (req.stage != null && req.stage !== "") {
      if (!stage(req.stage)) no(STAGE_RANGE_ERROR);
      o.stage = req.stage;
    }
    if (req.currency != null && req.currency !== "") {
      if (!/^[A-Z]{3}$/.test(String(req.currency))) no("통화는 USD 처럼 세 글자입니다");
      o.currency = String(req.currency);
    }
    if (req.offer_amount != null && req.offer_amount !== "") {
      if (!amount(req.offer_amount)) no("제시가가 올바르지 않습니다");
      o.offer_amount = req.offer_amount;
    }
    // the inquiry the deal starts from - MARK_REF_RE as is, the VM checks it is the customer's; kit 0.12.9: required
    if (req.inquiry_id == null || req.inquiry_id === "") no(DEAL_NEEDS_INQUIRY);
    if (typeof req.inquiry_id !== "string" || !MARK_REF_RE.test(req.inquiry_id)) no("문의 번호가 올바르지 않습니다");
    o.inquiry_id = req.inquiry_id;
    message();
    return;
  }
  const id = text(req.deal_id);
  if (!DEAL_ID_RE.test(id) || id.length > 40) no("거래 번호가 없습니다");
  o.deal_id = id;
  if (kind === "DEAL_STAGE") {
    if (!stage(req.stage)) no(STAGE_RANGE_ERROR);
    o.stage = req.stage;
    if (req.amount != null && req.amount !== "") {
      if (!amount(req.amount) || (req.amount as number) <= 0) no("입금액이 올바르지 않습니다");
      o.amount = req.amount;
    }
    if (req.paid_on != null && req.paid_on !== "") {
      const d = String(req.paid_on);
      if (!isDay(d)) no("입금일은 YYYY-MM-DD 로 적으세요");
      o.paid_on = d;
    }
    if (req.proposal != null && req.proposal !== "") {
      if (!PROPOSAL_KINDS.includes(req.proposal as string)) no("제시 종류는 재고 · 가격입니다");
      o.proposal = req.proposal;
    }
    if (req.doc != null) {
      const doc = req.doc as Record<string, unknown>;
      if (typeof doc !== "object" || !DEAL_DOCS.includes(doc.kind as string) || !DOC_STATES.includes(doc.state as string)) no("서류는 수출신고필증 · 말소증, 요청 · 전송입니다");
      o.doc = { kind: doc.kind, state: doc.state };
    }
    message();
    return;
  }
  // DEAL_EDIT
  const f = req.fields && typeof req.fields === "object" && !Array.isArray(req.fields) ? (req.fields as Record<string, unknown>) : null;
  if (!f) no("바꿀 항목이 없습니다");
  const fields: Record<string, unknown> = {};
  let n = 0;
  for (const k of Object.keys(f!)) {
    let v = f![k];
    if (PI_FIELDS.includes(k)) no(PI_FROM_ERP);
    if (!DEAL_EDIT_FIELDS.includes(k)) no(`바꿀 수 없는 항목입니다: ${k.slice(0, 40)}`);
    if (k === "title") {
      v = text(v).trim();
      if (!v || len(v as string) > 120) no("차량(거래 이름)은 1 ~ 120자입니다");
    } else if (k === "status") {
      if (!DEAL_STATUSES.includes(v as string)) no("거래 상태를 고르세요");
    } else if (k === "currency") {
      if (v !== null && !/^[A-Z]{3}$/.test(String(v))) no("통화는 USD 처럼 세 글자입니다");
    } else if (k === "offer_amount") {
      if (v !== null && !amount(v)) no("금액이 올바르지 않습니다");
    } else {
      const max = k === "terms" ? 200 : 120;
      if (v !== null && (typeof v !== "string" || len(v) > max)) no(`${k === "terms" ? "거래 조건" : "다음 할 일"}은(는) ${max}자까지입니다`);
    }
    fields[k] = v;
    n++;
  }
  if (!n) no("바꿀 항목이 없습니다");
  o.fields = fields;
}

function buyerRequest(kind: string, req: Req, o: Out): void {
  if (kind === "ERP_SYNC") return;
  if (kind === "BUYER_LINK" || kind === "BUYER_UNLINK") o.customer_id = refId(req.customer_id, "고객");
  if (kind === "TG_CONTACT_LINK" || kind === "TG_CONTACT_DISMISS") o.tg_user_id = tgUserId(req.tg_user_id);
  if (kind === "BUYER_LINK" || kind === "TG_CONTACT_LINK" || kind === "BUYER_TG_DRAFT") o.buyer_code = buyerCode(req.buyer_code);
  if (kind === "BUYER_TG_DRAFT") {
    const t = text(req.text).trim();
    if (!t) no("보낼 메시지를 입력하세요");
    if (len(t) > MAX_DRAFT_CHARS) no(`메시지는 ${MAX_DRAFT_CHARS}자까지입니다`);
    o.text = draftText(t);
  }
  if (kind === "DEAL_ERP_LINK") {
    const id = text(req.deal_id);
    if (!DEAL_ID_RE.test(id) || id.length > 40) no("거래 번호가 없습니다");
    o.deal_id = id;
    const nr = text(req.contract_no).trim();
    if (!nr || len(nr) > MAX_CONTRACT_NO_CHARS || /[\x00-\x1f\x7f-\x9f]/.test(nr)) no("ERP 계약서 번호가 올바르지 않습니다");
    o.contract_no = nr;
  }
}

function templateRequest(req: Req, o: Out): void {
  const cid = req.customer_id == null || req.customer_id === "" ? "" : refId(req.customer_id, "고객");
  const code = req.buyer_code == null || req.buyer_code === "" ? "" : buyerCode(req.buyer_code);
  if (!cid === !code) no("받는 고객 또는 바이어 하나를 고르세요");
  if (cid) o.customer_id = cid;
  else o.buyer_code = code;
  const type = typeof req.type_id === "string" ? req.type_id : "";
  if (!TEMPLATE_ID_RE.test(type)) no("정형 문구 유형(T01 …)을 고르세요");
  o.type_id = type;
  const v = req.version;
  if (!isNum(v) || Math.floor(v) !== v || v < 1 || v > MAX_TEMPLATE_VERSION) no("정형 문구 판이 올바르지 않습니다");
  o.version = v;
  if (!TEMPLATE_LANGS.includes(req.lang as string)) no("언어는 ko · en 입니다");
  o.lang = req.lang;
  if (req.erp_vids != null) {
    if (!Array.isArray(req.erp_vids)) no("ERP 줄이 올바르지 않습니다");
    const vids: string[] = [];
    for (const x of req.erp_vids as unknown[]) {
      if (typeof x !== "string" || !x.trim() || len(x) > MAX_ERP_VID_CHARS || CONTROL_RE.test(x) || INVISIBLE_RE.test(x)) no("ERP 줄 번호가 올바르지 않습니다");
      if (!vids.includes(x as string)) vids.push(x as string);
    }
    if (vids.length > MAX_ERP_VIDS) no(`ERP 줄은 ${MAX_ERP_VIDS}개까지 고릅니다`);
    if (vids.length) o.erp_vids = vids;
  }
  if (req.web_draft_id != null && req.web_draft_id !== "") {
    if (typeof req.web_draft_id !== "string" || !WEB_DRAFT_ID_RE.test(req.web_draft_id)) no("사진 페이지 번호가 올바르지 않습니다");
    o.web_draft_id = req.web_draft_id;
  }
  if (req.manual != null) {
    const m = req.manual as Record<string, unknown>;
    const manual: Record<string, string> = {};
    let n = 0;
    if (typeof m !== "object" || Array.isArray(m)) no("직접 입력 값이 올바르지 않습니다");
    for (const k of Object.keys(m)) {
      if (!MANUAL_FIELDS.includes(k)) no(`직접 입력할 수 없는 값입니다: ${k.slice(0, 40)}`);
      if (m[k] == null || m[k] === "") continue;
      const s = typeof m[k] === "string" ? (m[k] as string).trim() : "";
      if (k === "bl_no" && !BL_NO_RE.test(s)) no("B/L 번호는 영문 대문자 4자 + 숫자 6 ~ 12자입니다 (예: ABCD123456)");
      if (k === "vessel") vessel(s);
      if (k === "eta" && !isDay(s)) no("ETA 는 YYYY-MM-DD 로 적으세요");
      manual[k] = s;
      n++;
    }
    if (n) o.manual = manual;
  }
  if (req.body != null && req.body !== "") {
    const body = typeof req.body === "string" ? req.body.trim() : "";
    if (!body) no("고친 글이 비어 있습니다");
    if (len(body) > MAX_DRAFT_CHARS) no(`메시지는 ${MAX_DRAFT_CHARS}자까지입니다`);
    if (body.split("{{buyer_name}}").join("").includes("{{")) no("채우지 않은 칸({{ … }})이 남아 있습니다");
    o.body = draftText(body);
  }
}

/** [보내기] (kit 0.12.11): send_now, the fingerprint of the text shown and the account tick - only with send_now. */
function sendNowFields(req: Req, o: Out): void {
  if (req.send_now == null || req.send_now === false) return;
  if (req.send_now !== true) no(SEND_NOW_BAD);
  if (typeof req.shown_sha256 !== "string" || !SHA256_RE.test(req.shown_sha256)) no(SHOWN_SHA_BAD);
  o.send_now = true;
  o.shown_sha256 = req.shown_sha256;
  if (req.confirm_account != null) {
    if (typeof req.confirm_account !== "boolean") no("계좌 확인 값이 올바르지 않습니다");
    if (req.confirm_account) o.confirm_account = true;
  }
}

function studioRequest(req: Req, o: Out, max: number): void {
  o.customer_id = refId(req.customer_id, "고객");
  if (req.dispatch_id != null && req.dispatch_id !== "") o.dispatch_id = refId(req.dispatch_id, "발송");
  if (!Array.isArray(req.vis) || !req.vis.length) no("사진 페이지에 넣을 차량(VIS)을 하나 이상 고르세요");
  if ((req.vis as unknown[]).length > max) no(max === MAX_THUMB_VIS ? `썸네일은 한 번에 ${MAX_THUMB_VIS}대까지입니다` : `VIS 는 한 번에 ${max}개까지입니다`);
  o.vis = visList(req.vis as unknown[]);
}

function picksRequest(req: Req, o: Out): void {
  o.customer_id = refId(req.customer_id, "고객");
  if (req.dispatch_id != null && req.dispatch_id !== "") o.dispatch_id = refId(req.dispatch_id, "발송");
  if (!Array.isArray(req.picks) || !req.picks.length) no("썸네일에서 사진을 하나 이상 고르세요");
  const picks = req.picks as unknown[];
  if (picks.length > MAX_PICK_VIS) no(`고른 사진은 한 번에 ${MAX_PICK_VIS}대까지 저장합니다`);
  const seen: string[] = [];
  let total = 0;
  o.picks = picks.map((raw) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) no("고른 사진 값이 올바르지 않습니다");
    const p = raw as Record<string, unknown>;
    const vis = typeof p.vis === "string" ? p.vis.trim().toUpperCase() : "";
    if (!VIS_RE.test(vis)) no("VIS 는 8자리입니다 (VIN 10~17번째 — 영문 대문자 · 숫자, I · O · Q 없음)");
    if (seen.includes(vis)) no(`같은 차량(VIS)이 두 번 있습니다: ${vis}`);
    seen.push(vis);
    if (typeof p.job !== "string" || !THUMB_JOB_RE.test(p.job)) no("썸네일 작업 번호가 올바르지 않습니다 — 대화 상자를 다시 열어 주세요");
    if (p.all != null && p.all !== true) no(`원본 받기 값이 올바르지 않습니다 — ${vis}`);
    if (p.all === true) {
      if (p.idx != null && !(Array.isArray(p.idx) && !p.idx.length)) no(`원본 받기는 사진 번호 없이 보냅니다 — ${vis}`);
      return { vis, job: p.job, all: true };
    }
    if (!Array.isArray(p.idx) || !p.idx.length) no(`차량마다 사진을 하나 이상 고르세요 — ${vis}`);
    if ((p.idx as unknown[]).length > MAX_PICKS_PER_CAR) no(`한 차량은 ${MAX_PICKS_PER_CAR}장까지 고릅니다 — ${vis}`);
    const idx: number[] = [];
    for (const n of p.idx as unknown[]) {
      if (!isNum(n) || Math.floor(n) !== n || n < 1 || n > MAX_THUMB_IDX) no(`사진 번호가 올바르지 않습니다 — ${vis}`);
      if (idx.includes(n as number)) no(`같은 사진을 두 번 골랐습니다 — ${vis}`);
      idx.push(n as number);
    }
    total += idx.length;
    return { vis, job: p.job, idx };
  });
  if (total > MAX_PICK_PHOTOS) no(`고른 사진은 모두 ${MAX_PICK_PHOTOS}장까지입니다`);
}

function markRequest(kind: string, req: Req, o: Out): void {
  const allowed = ["kind", ...MARK_FIELDS[kind]!];
  for (const k of Object.keys(req)) if (!allowed.includes(k)) no(`AAA 추적 요청에 넣을 수 없는 값입니다: ${k.slice(0, 40)}`);
  o.customer_id = refId(req.customer_id, "고객");
  if (typeof req.inquiry_id !== "string" || !MARK_REF_RE.test(req.inquiry_id)) no("문의 번호가 올바르지 않습니다");
  o.inquiry_id = req.inquiry_id;
  if (kind !== "MARK_SET") return;
  if (!Array.isArray(req.vis) || !req.vis.length) no("추적할 차량(VIS)을 하나 이상 고르세요");
  if ((req.vis as unknown[]).length > MAX_MARK_VIS) no(`추적은 한 번에 ${MAX_MARK_VIS}대까지입니다`);
  const vis: string[] = [];
  for (const x of req.vis as unknown[]) {
    const s = typeof x === "string" ? x.trim().toUpperCase() : "";
    if (!VIS_RE.test(s)) no("VIS 는 8자리입니다 (VIN 10~17번째 — 영문 대문자 · 숫자, I · O · Q 없음)");
    if (vis.includes(s)) no(`같은 차량(VIS)이 두 번 있습니다: ${s}`);
    vis.push(s);
  }
  o.vis = vis;
}

function flowRequest(kind: string, req: Req, o: Out): void {
  const allowed = ["kind", ...FLOW_FIELDS[kind]!];
  for (const k of Object.keys(req)) if (!allowed.includes(k)) no(`이 요청에 넣을 수 없는 값입니다: ${k.slice(0, 40)}`);
  const vis = (max: number, none: string, many: string): void => {
    if (!Array.isArray(req.vis) || !req.vis.length) no(none);
    if ((req.vis as unknown[]).length > max) no(many);
    const out: string[] = [];
    for (const x of req.vis as unknown[]) {
      const s = typeof x === "string" ? x.trim().toUpperCase() : "";
      if (!VIS_RE.test(s)) no("VIS 는 8자리입니다 (VIN 10~17번째 — 영문 대문자 · 숫자, I · O · Q 없음)");
      if (out.includes(s)) no(`같은 차량(VIS)이 두 번 있습니다: ${s}`);
      out.push(s);
    }
    o.vis = out;
  };
  if (kind === "SEARCH_THUMBS") {
    const hasInquiry = req.inquiry_id != null && req.inquiry_id !== "";
    const hasSearch = req.search_id != null && req.search_id !== "";
    if (hasInquiry === hasSearch) no("문의 번호 또는 임의 검색 번호 중 하나가 필요합니다");
    if (hasInquiry) {
      if (typeof req.inquiry_id !== "string" || !MARK_REF_RE.test(req.inquiry_id)) no("문의 번호가 올바르지 않습니다");
      o.inquiry_id = req.inquiry_id;
    } else {
      if (typeof req.search_id !== "string" || !REQUEST_ID_RE.test(req.search_id)) no("임의 검색 번호가 올바르지 않습니다");
      o.search_id = req.search_id;
    }
    vis(MAX_THUMB_VIS, "사진을 볼 차량(VIS)을 하나 이상 고르세요", `썸네일은 한 번에 ${MAX_THUMB_VIS}대까지입니다`);
    return;
  }
  o.customer_id = refId(req.customer_id, "고객");
  if (typeof req.inquiry_id !== "string" || !MARK_REF_RE.test(req.inquiry_id)) no("문의 번호가 올바르지 않습니다");
  o.inquiry_id = req.inquiry_id;
  if (kind === "PROPOSAL_DRAFT") vis(MAX_PROPOSAL_VIS, "제시할 차량(VIS)을 하나 이상 고르세요", `제시는 한 번에 ${MAX_PROPOSAL_VIS}대까지입니다`);
}

/**
 * STUDIO_APPROVE (kit 0.12.11): [사진 페이지 승인] - the page (web_draft_id) and the plate · VIN label check ticked
 * (plate_checked true); nothing else. The VM checks the page, the role and the key again.
 */
function studioApproveRequest(req: Req, o: Out): void {
  for (const k of Object.keys(req)) if (!["kind", "web_draft_id", "plate_checked"].includes(k)) no(`사진 페이지 승인에 넣을 수 없는 값입니다: ${k.slice(0, 40)}`);
  if (typeof req.web_draft_id !== "string" || !WEB_DRAFT_ID_RE.test(req.web_draft_id)) no("사진 페이지 번호가 올바르지 않습니다");
  if (req.plate_checked !== true) no(PLATE_CHECK_REQUIRED);
  o.web_draft_id = req.web_draft_id;
  o.plate_checked = true;
}

export type ScreenRequest = { ok: true; request: Record<string, unknown> } | { ok: false; error: string };

export interface ScreenRequestOptions {
  /** The address the Firebase token proved (lower case). */
  actor: string;
  /** KIT_VERSION - gs_version is web-<kit>. */
  kitVersion: string;
  now?: () => Date;
  /** Request ids (default: a UUID without dashes, as Code.gs). */
  newId?: () => string;
}

/**
 * Code.gs submitRequest for the web path: the request object to write as requests/<id>.json, or the screen's message.
 * `raw` is what the screen passed to call('submitRequest', req).
 */
export function screenRequest(raw: unknown, opts: ScreenRequestOptions): ScreenRequest {
  try {
    const req: Req = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Req) : {};
    const kind = text(req.kind || "");
    if (!(REQUEST_KINDS as readonly string[]).includes(kind)) no(`알 수 없는 요청: ${kind.slice(0, 30)}`);
    if (!/^[^@\s]+@[^@\s]+$/.test(opts.actor)) no("계정 이메일을 읽지 못했습니다 — 다시 로그인하세요");
    // [보내기] (kit 0.12.11): the three drafts only - a vehicle proposal stays [차량 제시] → 발송 승인
    if (req.send_now != null && req.send_now !== false) {
      if (kind === "PROPOSAL_DRAFT") no(SEND_NOW_PROPOSAL);
      if (!SEND_NOW_KINDS.includes(kind)) no(SEND_NOW_KINDS_ONLY);
    }
    const o: Out = { schema_version: 1, id: (opts.newId ?? (() => randomUUID().replace(/-/g, "")))(), kind };
    const finish = (): ScreenRequest => {
      o.actor = opts.actor;
      o.via = "web";
      o.at = (opts.now ?? (() => new Date()))().toISOString();
      o.gs_version = `${WEB_GS_PREFIX}${opts.kitVersion}`;
      if (Buffer.byteLength(JSON.stringify(o), "utf8") > SCREEN_MAX_REQUEST_BYTES) no("요청이 너무 큽니다");
      return { ok: true, request: o };
    };
    if (kind === "INQUIRY_TEST") {
      const t = text(req.text).trim();
      if (!t) no("문의 내용을 입력하세요");
      if (len(t) > MAX_INQUIRY_CHARS) no(`문의는 ${MAX_INQUIRY_CHARS}자까지입니다`);
      o.text = t;
      const date = text(req.date).trim();
      if (date) {
        if (!isDay(date)) no("날짜는 YYYY-MM-DD 로 적으세요");
        o.date = date;
      }
      return finish();
    }
    if (kind === "MESSAGE_DRAFT" || kind === "BUYER_TG_DRAFT" || kind === "TEMPLATE_DRAFT") noAttachments(req);
    if (kind === "DEAL_CREATE" || kind === "DEAL_STAGE" || kind === "DEAL_EDIT" || kind === "CUSTOMER_NOTE" || kind === "MESSAGE_DRAFT") {
      dealRequest(kind, req, o);
    } else if (BUYER_KINDS.includes(kind)) {
      buyerRequest(kind, req, o);
    } else if (kind === "TEMPLATE_DRAFT") {
      templateRequest(req, o);
    } else if (kind === "STUDIO_REQUEST" || kind === "STUDIO_PHOTOS") {
      studioRequest(req, o, MAX_STUDIO_VIS);
      if (kind === "STUDIO_REQUEST" && req.picks_request != null && req.picks_request !== "") {
        if (typeof req.picks_request !== "string" || !REQUEST_ID_RE.test(req.picks_request)) no("저장한 사진 묶음 번호가 올바르지 않습니다");
        o.picks_request = req.picks_request;
      }
    } else if (kind === "STUDIO_THUMBS") {
      studioRequest(req, o, MAX_THUMB_VIS);
    } else if (kind === "STUDIO_PICKS") {
      picksRequest(req, o);
    } else if (MARK_KINDS.includes(kind)) {
      markRequest(kind, req, o);
    } else if (FLOW_KINDS.includes(kind)) {
      flowRequest(kind, req, o);
    } else if (kind === "STUDIO_APPROVE") {
      studioApproveRequest(req, o);
    } else if (kind === "DISPATCH_APPROVE" || kind === "DISPATCH_REJECT" || kind === "DISPATCH_CANCEL") {
      o.dispatch_id = refId(req.dispatch_id, "발송");
      if (kind === "DISPATCH_APPROVE" && req.confirm_account != null) {
        if (typeof req.confirm_account !== "boolean") no("계좌 확인 값이 올바르지 않습니다");
        if (req.confirm_account) o.confirm_account = true;
      }
    } else {
      o.message_id = refId(req.message_id, "메시지");
      if (kind === "MESSAGE_RELABEL") {
        if (!Array.isArray(req.labels) || !req.labels.length) no("분류를 하나 이상 고르세요");
        const labels: string[] = [];
        for (const raw of req.labels as unknown[]) {
          const l = String(raw);
          if (!MESSAGE_LABELS.includes(l)) no(`알 수 없는 분류: ${l.slice(0, 40)}`);
          if (!labels.includes(l)) labels.push(l);
        }
        o.labels = labels;
      } else if (kind === "MESSAGE_STAGE") {
        const ms = req.stage;
        if (!isNum(ms) || Math.floor(ms) !== ms || ms < 0 || ms > DEAL_STAGE_COUNT) no(MESSAGE_STAGE_RANGE_ERROR);
        o.stage = ms;
      } else {
        const st = text(req.state || "");
        if (!MESSAGE_STATES.includes(st)) no("처리 상태를 고르세요");
        o.state = st;
      }
    }
    if (SEND_NOW_KINDS.includes(kind)) sendNowFields(req, o);
    const note = text(req.note).trim();
    if (note.length > MAX_NOTE_CHARS) no(`메모는 ${MAX_NOTE_CHARS}자까지입니다`);
    if (kind === "CUSTOMER_NOTE" && !note) no("메모를 입력하세요");
    if (note) o.note = note;
    return finish();
  } catch (err) {
    if (err instanceof Refuse) return { ok: false, error: err.message };
    throw err;
  }
}
