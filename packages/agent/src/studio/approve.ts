/**
 * The CRM approval of a web draft (owner's answer 2026-10-12 ⑤ "CRM 승인.배포 권리 가짐", PRD §3 D27): the approver
 * types an e-mail and a personal approval key into the CRM admin screen (127.0.0.1:8765 through the IAP tunnel); the
 * CRM VM sends them ONCE, signed, to the web function crmApproveDraft (Catalogue-STUDIO web/functions/src/drafts.ts):
 *
 *   POST <base>/crmApproveDraft   x-g9-signature with CRM_WEBHOOK_SECRET (trimmed) over "crmApproveDraft" and the raw body
 *   body {siteId, draftId, versionName, configVersion, approverEmail, approvalKey, requestId}
 *   200 {ok, liveUrl, releaseName, posts:[{channel, status}]} · 400 bad input · 401 signature · 403 not-approver | bad-key |
 *   locked (lockedUntil) · 409 not-review | superseded | stale | expired | version-mismatch · 500 release-failed
 *   (superseded: the web's registerDraft replaced this request's draft with a newer CRM request's draft of the same
 *   site and deleted its preview channel - final, only the newer draft can be approved)
 *   200 {..., already: true}: the web had released this request's draft for this approver already - an earlier call
 *   whose answer never came back (approve_failed, http-0); the approver approving again from the screen gets the same
 *   release (the key checked again), the row becomes released and draft.released goes out. Nothing is released twice.
 *
 * One attempt, no retry (a lost answer must not become a second key attempt or a second release), 30 s. The key is
 * verified on the web only (scrypt + lockout), never on MQ; here it lives in this call's memory only - it is not
 * stored, logged, echoed or put in an error. Errors carry the HTTP status and the web's refusal code only.
 *
 * Kit 0.12.4 (STUDIO 0.3.0, Catalogue-STUDIO web/README §1.2): a customer page's draft (draft.ready audience "customer")
 * is approved with plateChecked: true - the approver ticked that the plates and VIN labels on the preview are not
 * readable or are masked (masking optional, owner 2026-10-19); the web answers 409 plate-check without it (its
 * customerPages.plateMasking "human-check", the default). 200 {ok, liveUrl: <the page's address>, releaseName, posts: [],
 * audience: "customer", expiresAt} - the page goes to the customer-pages site at /p/<id>/, nothing is posted. 409 busy:
 * another page of that site is being released (the web's composite release takes one at a time, before anything of this
 * draft changed) - the one case sent again here: up to 3 more times, 3 s apart, then the refusal.
 */
import { signWebRequest, WEB_SIGNATURE_HEADER } from "../web/signature.js";
import type { Secret } from "../whatsapp/config.js";
import { isHttpsPage, plainText, STUDIO_REQUEST_ID_RE, DRAFT_ID_RE } from "./contract.js";
import { PAGES_BUSY_TEXT, PLATE_CHECK_REQUIRED } from "./settings.js";

export const APPROVE_FUNCTION = "crmApproveDraft";
export const APPROVE_TIMEOUT_MS = 30_000;
const MAX_RESPONSE_BYTES = 64 * 1024;
/** The web's member ids are e-mails without "/" (members/<email>). */
export const APPROVER_EMAIL_RE = /^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/u;
export const MAX_KEY_CHARS = 200;

export const REFUSALS = ["not-approver", "bad-key", "locked", "not-review", "superseded", "stale", "expired", "version-mismatch", "plate-check", "busy"] as const;
/** 409 busy is sent again this many times, this far apart (the web refused before anything changed). */
export const BUSY_RETRIES = 3;
export const BUSY_WAIT_MS = 3_000;
export type Refusal = (typeof REFUSALS)[number];

export interface ApproveRequest {
  siteId: string;
  draftId: string;
  versionName: string;
  configVersion: number;
  approverEmail: string;
  /** The approver's key as typed - used for this one call only. */
  approvalKey: string;
  requestId: string;
  /** A customer page's draft only (kit 0.12.4): the approver ticked the plate · VIN label check. */
  plateChecked?: boolean;
}

export type ApproveResult =
  /**
   * already: released by an earlier call of this request whose answer was lost (the web answered it again). audience
   * "customer" (STUDIO 0.3.0): liveUrl is the customer page's own address, expiresAt STUDIO's expiry of it (null when the
   * web gave none).
   */
  | { kind: "released"; liveUrl: string; releaseName: string; posts: Array<{ channel: string; status: string }>; already: boolean; audience: "customer" | null; expiresAt: string | null }
  /** 403 / 409: the web refused, with its code (and when a locked key opens again). */
  | { kind: "refused"; status: 403 | 409; error: Refusal; lockedUntil: string | null }
  /** Anything else: 0 = no answer, 400 / 401 / 405 / 500 / ... - the code when the web gave one. */
  | { kind: "error"; status: number; error: string | null };

export interface ApproveClientOptions {
  baseUrl: string;
  secret: Secret;
  fetch?: typeof fetch;
  timeoutMs?: number;
  /** Unix seconds for the signature (tests). */
  now?: () => number;
  /** 409 busy: tries after the first (default BUSY_RETRIES) and the wait between them (default BUSY_WAIT_MS). */
  busyRetries?: number;
  busyWaitMs?: number;
}

/** Checks the screen's input before anything leaves the VM; a Korean reason or null. */
export function approveInputError(p: Pick<ApproveRequest, "approverEmail" | "approvalKey">): string | null {
  const email = p.approverEmail.trim();
  if (!email || email.length > 200 || !APPROVER_EMAIL_RE.test(email)) return "승인자 이메일을 넣으세요 (웹 관리 화면의 멤버 이메일)";
  if (!p.approvalKey) return "승인키를 넣으세요";
  if (p.approvalKey.length > MAX_KEY_CHARS) return `승인키는 ${MAX_KEY_CHARS}자까지입니다`;
  return null;
}

export const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/**
 * One signed POST to a web function (`fn` is both the path and the signed resource) and its JSON answer: the status
 * (0 = no answer) and the body when it is a JSON object of at most 64 KiB (else null). The secret signs only.
 */
export async function postSigned(
  opts: { baseUrl: string; secret: Secret; fetch?: typeof fetch; timeoutMs?: number; now?: () => number },
  fn: string,
  body: string,
): Promise<{ status: number; data: Record<string, unknown> | null }> {
  const t = opts.now ? opts.now() : Math.floor(Date.now() / 1000);
  const headers = { [WEB_SIGNATURE_HEADER]: signWebRequest(opts.secret.reveal(), "POST", fn, body, t), "Content-Type": "application/json; charset=utf-8", Accept: "application/json" };
  let res: Response;
  try {
    res = await (opts.fetch ?? fetch)(`${opts.baseUrl}/${fn}`, { method: "POST", headers, body, redirect: "error", signal: AbortSignal.timeout(opts.timeoutMs ?? APPROVE_TIMEOUT_MS) });
  } catch {
    return { status: 0, data: null };
  }
  let data: Record<string, unknown> | null = null;
  const declared = Number(res.headers.get("content-length") ?? 0);
  if (declared > MAX_RESPONSE_BYTES) await res.body?.cancel().catch(() => {});
  else {
    const text = await res.text().catch(() => "");
    if (Buffer.byteLength(text, "utf8") <= MAX_RESPONSE_BYTES) {
      try {
        data = obj(JSON.parse(text));
      } catch {
        data = null;
      }
    }
  }
  return { status: res.status, data };
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class ApproveClient {
  constructor(private readonly opts: ApproveClientOptions) {}

  async approve(r: ApproveRequest): Promise<ApproveResult> {
    if (!STUDIO_REQUEST_ID_RE.test(r.requestId) || !DRAFT_ID_RE.test(r.draftId)) throw new RangeError("invalid request or draft id");
    if (approveInputError(r)) throw new RangeError("invalid approver input");
    const body = JSON.stringify({
      siteId: r.siteId,
      draftId: r.draftId,
      versionName: r.versionName,
      configVersion: r.configVersion,
      approverEmail: r.approverEmail.trim().toLowerCase(),
      approvalKey: r.approvalKey,
      requestId: r.requestId,
      // a customer page's draft only (kit 0.12.4); public drafts carry no plateChecked
      ...(r.plateChecked === true ? { plateChecked: true } : {}),
    });
    // 409 busy (another customer page of the site being released) is the one answer sent again: nothing changed on the web
    const retries = Math.max(0, this.opts.busyRetries ?? BUSY_RETRIES);
    for (let attempt = 0; ; attempt++) {
      const out = await this.once(body);
      if (!(out.kind === "refused" && out.error === "busy") || attempt >= retries) return out;
      await sleep(this.opts.busyWaitMs ?? BUSY_WAIT_MS);
    }
  }

  private async once(body: string): Promise<ApproveResult> {
    const { status, data } = await postSigned(this.opts, APPROVE_FUNCTION, body);
    if (status === 0) return { kind: "error", status: 0, error: null };
    const code = typeof data?.error === "string" ? data.error.slice(0, 40) : null;
    if (status === 200) {
      const liveUrl = data?.liveUrl;
      const releaseName = data?.releaseName;
      // the same shape STUDIO accepts in draft.released (an https liveUrl, a releaseName of ≤ 200 characters without white
      // space or control characters): anything else could never be passed on
      if (data?.ok !== true || !isHttpsPage(liveUrl) || !plainText(releaseName, 200)) return { kind: "error", status: 200, error: "bad-answer" };
      const posts = (Array.isArray(data.posts) ? data.posts : [])
        .map(obj)
        .filter((p): p is Record<string, unknown> => !!p && typeof p.channel === "string" && typeof p.status === "string")
        .slice(0, 10)
        .map((p) => ({ channel: String(p.channel).slice(0, 20), status: String(p.status).slice(0, 20) }));
      // STUDIO 0.3.0: a customer page - its own address (liveUrl) and STUDIO's expiry of it
      const customer = data.audience === "customer";
      const exp = typeof data.expiresAt === "string" && data.expiresAt.length <= 40 && !Number.isNaN(Date.parse(data.expiresAt)) ? new Date(data.expiresAt).toISOString() : null;
      return { kind: "released", liveUrl, releaseName, posts, already: data.already === true, audience: customer ? "customer" : null, expiresAt: customer ? exp : null };
    }
    if ((status === 403 || status === 409) && code && (REFUSALS as readonly string[]).includes(code)) {
      const until = typeof data?.lockedUntil === "string" && !Number.isNaN(Date.parse(data.lockedUntil)) ? new Date(data.lockedUntil).toISOString() : null;
      return { kind: "refused", status, error: code as Refusal, lockedUntil: until };
    }
    return { kind: "error", status, error: code && /^[a-z][a-z-]{0,39}$/u.test(code) ? code : null };
  }
}

const kst = (iso: string): string => {
  const d = new Date(Date.parse(iso) + 9 * 3_600_000);
  return `${d.toISOString().slice(0, 16).replace("T", " ")} (한국 시각)`;
};

/** What the admin screen says about a result that is not "released" (Korean, no input value). */
export function approveResultText(r: Exclude<ApproveResult, { kind: "released" }>): string {
  if (r.kind === "refused") {
    switch (r.error) {
      case "not-approver":
        return "승인할 수 없는 계정입니다 — 웹 관리 화면의 활성 멤버이고 승인(또는 소유자) 역할이 있는 이메일인지 확인하세요 (403 not-approver)";
      case "bad-key":
        return `승인키가 맞지 않거나 아직 승인키를 정하지 않았습니다 — 다섯 번 연속 틀리면 잠깁니다${r.lockedUntil ? ` · 잠김: ${kst(r.lockedUntil)}까지` : ""} (403 bad-key)`;
      case "locked":
        return `승인키가 잠겼습니다${r.lockedUntil ? ` — ${kst(r.lockedUntil)} 뒤에 다시 하거나` : " —"} 웹 관리 화면에서 승인키를 다시 정하세요 (403 locked)`;
      case "not-review":
        return "검토 대기 중인 시안이 아닙니다 — 이미 승인 · 반려되었거나 웹에 없는 시안입니다. 웹 관리 화면에서 확인하세요 (409 not-review)";
      case "superseded":
        return "이 시안은 같은 사이트의 더 새 CRM 요청 시안으로 대체되었습니다(웹이 미리보기도 지움) — 목록에서 최신 시안을 승인하세요 (409 superseded)";
      case "stale":
        return "시안을 만든 뒤 웹의 문구 · 연락처 · 설정이 바뀌었습니다 — 새 시안을 요청하세요 (409 stale)";
      case "expired":
        return "미리보기 기간이 지난 시안입니다 — 새 시안을 요청하세요 (409 expired)";
      case "version-mismatch":
        return "웹의 시안 버전이 CRM 에 보인 버전과 다릅니다 — 새 시안을 요청하세요 (409 version-mismatch)";
      case "plate-check":
        return `${PLATE_CHECK_REQUIRED} — 미리보기에서 번호판 · VIN 라벨이 보이지 않거나 가려 있는지 확인한 뒤 체크하고 다시 승인하세요 (409 plate-check)`;
      case "busy":
        return `${PAGES_BUSY_TEXT} (409 busy)`;
    }
  }
  if (r.status === 0) return "웹 함수에서 답이 없습니다 (시간 초과 · 연결 실패) — 배포되었을 수도 있습니다. 같은 승인자가 다시 승인하면 웹이 이미 배포했는지 알려 주고, 두 번 배포하지 않습니다";
  if (r.status === 401) return "웹이 CRM 서명을 거절했습니다 (401) — CRM_WEBHOOK_SECRET 이 웹과 다릅니다 (sudo g9crm cred set web)";
  if (r.status === 400) return "웹이 요청 형식을 거절했습니다 (400) — 이메일 · 승인키 형식을 확인하세요";
  if (r.status === 404) return "웹에 crmApproveDraft 함수가 없습니다 (404) — 웹 함수가 배포되었는지 확인하세요";
  if (r.status === 500 && r.error === "release-failed") return "웹이 배포하지 못했습니다 (500 release-failed) — 웹 관리 화면에서 확인하세요";
  if (r.status === 200) return "웹의 답이 계약 모양이 아닙니다 — 웹 관리 화면에서 배포 여부를 확인하세요";
  return `웹 함수 오류 (HTTP ${r.status}${r.error ? ` ${r.error}` : ""}) — 웹 관리 화면에서 확인하세요`;
}

/** The code the row keeps for a result that is not "released". */
export const approveErrorCode = (r: Exclude<ApproveResult, { kind: "released" }>): string => (r.kind === "refused" ? r.error : `http-${r.status}${r.error ? `-${r.error}` : ""}`);
