/**
 * The STUDIO 승인키 held on the CRM VM (kit 0.12.11, owner 2026-10-26 ① "VM 보관 + 로그인 토큰" - PRD D27 ⑤ and Q120
 * changed by the owner): `sudo g9crm cred set studio-key` writes the STUDIO member's e-mail and key into
 * /srv/g9-crm/.creds/studio-key.env (root 0600). Only g9-crm-studio loads it - on its own uid (DynamicUser), so no g9crm
 * process reads its environment - never g9-crm-sync (the internet-facing web API) or the admin screen:
 *
 *   STUDIO_APPROVER_EMAIL     the STUDIO member (approver or owner) the key belongs to, lower case
 *   STUDIO_APPROVAL_KEY_B64   the key as typed, base64 of its UTF-8 - a passphrase may hold any character
 *   STUDIO_KEY_SET_AT         when it was registered (Unix seconds): a block after a refused key holds for that key only
 *
 * An approver's [사진 페이지 승인] on the dedicated address (g9-crm.web.app: approver role, a Google sign-in within 30
 * minutes, the plate · VIN label check) is a request on the draft row (cloud/bridge.ts STUDIO_APPROVE). This service's
 * pass (StudioApprovals.pass, every few seconds) approves it as the admin screen does - WebDraftFlow.approve, one
 * crmApproveDraft with the stored e-mail and key and plateChecked true - when the requester is the key's own account,
 * the draft a customer page with a photo and customer pages on; it closes the request (released, or why not in Korean).
 * One bad-key or locked answer stops every automatic approval until the key is registered again: STUDIO locks a key for
 * 15 minutes after five wrong tries in a row - the approver's own console included. The state (registered · missing ·
 * blocked - no e-mail, no key) goes to crm_agent_state for the bridge (web_pages.json studio_approve, the refusal of a
 * request) and to the status file for `sudo g9crm status`.
 *
 * The key lives in this process's memory only (Secret) and goes once per approval to the web function. It is never
 * logged, written to the database, the bucket or a status file, or put in an error. The e-mail stays in the process too:
 * the database keeps a hash of it (the bridge refuses another account's request at once), the screen nothing.
 */
import { createHash } from "node:crypto";
import { NO_PHOTOS_REFUSED, STATUS_TEXT } from "../admin/web-drafts.js";
import { pagePhotos } from "../messages/gates.js";
import type { Db } from "../storage/db.js";
import { CrmRepository } from "../storage/repository.js";
import type { WebDraftRow } from "../storage/web-drafts.js";
import { Secret } from "../whatsapp/config.js";
import { APPROVER_EMAIL_RE, approveResultText, MAX_KEY_CHARS } from "./approve.js";
import { shortRequestId } from "./client.js";
import type { WebDraftFlow } from "./flow.js";
import { CUSTOMER_PAGES_APPROVE_OFF, PLATE_CHECK_REQUIRED } from "./settings.js";

type Env = Readonly<Record<string, string | undefined>>;

/** crm_agent_state keys: the state the bridge reads, and the block after a refused key. */
export const STUDIO_KEY_STATE = "studio_key_state";
export const STUDIO_KEY_BLOCK = "studio_key_block";
/** The state is written when it changes, and at least this often (the bridge takes an older one for a stopped service). */
export const KEY_STATE_EVERY_MS = 60_000;
/** A state older than this: g9-crm-studio has stopped (or not started) - the bridge refuses with STUDIO_KEY_QUIET. */
export const KEY_STATE_STALE_MS = 3 * 60_000;
/** The approval pass runs this often (the studio service's own loop runs every 30 s). */
export const APPROVE_EVERY_SECONDS = 5;
/** Requests taken in one pass at most (the rest the next pass). */
const MAX_PER_PASS = 5;
/**
 * A request this old is closed without a call: it rode on a Google sign-in of 30 minutes at most (web-api.ts
 * reauthMinutes), and a service that was stopped meanwhile should not release a page long after the approver pressed.
 */
export const REQUEST_STALE_MS = 30 * 60_000;

export const STUDIO_KEY_MISSING = "VM 에 STUDIO 승인키가 없습니다 — sudo g9crm cred set studio-key";
export const STUDIO_KEY_BLOCKED = "VM 승인키가 맞지 않습니다 — sudo g9crm cred set studio-key";
export const STUDIO_KEY_OTHER = "VM 에 등록된 STUDIO 승인키는 다른 계정의 것입니다 — 그 계정으로 로그인해 승인하세요";
export const STUDIO_KEY_QUIET = "g9-crm-studio 가 STUDIO 승인키 상태를 알리지 않습니다(꺼짐 · 시작 중) — VM 에서 sudo g9crm status 의 [STUDIO] · sudo g9crm log studio";
export const STUDIO_APPROVE_NO_WEB = "웹 함수 주소 · CRM_WEBHOOK_SECRET 이 없어 승인할 수 없습니다 (sudo g9crm cred set web)";
/** A public promo-site draft (or a customer's draft STUDIO built as one, before 0.3.0): never through the dedicated address. */
export const STUDIO_APPROVE_PUBLIC = "공개 홍보 사이트 시안은 전용 주소에서 승인하지 않습니다 — VM 관리 화면 [웹 시안]에서 승인키로 승인하세요";
export const STUDIO_APPROVE_STALE = "승인 요청이 30분 안에 처리되지 않아 닫았습니다(g9-crm-studio 꺼짐 · 다시 시작) — 다시 [사진 페이지 승인]을 누르세요";

export interface StudioKey {
  /** The STUDIO member the key belongs to, lower case. */
  email: string;
  key: Secret;
  /** STUDIO_KEY_SET_AT (Unix seconds). */
  setAt: number;
}

export type StudioKeyState = "registered" | "missing" | "blocked";

/** What crm_agent_state keeps (and the bridge reads): never the key or the e-mail - a hash of the e-mail only. */
export interface StudioKeyStatus {
  state: StudioKeyState;
  /** STUDIO_KEY_SET_AT of the key, null without one. */
  set_at: number | null;
  /** The web function's address and secret are there (web.env) - without them nothing can be approved. */
  web: boolean;
  /** emailHash of the key's account (the bridge compares the requester's), null without a key. */
  email_sha: string | null;
  /** A blocked key: the web's refusal (bad-key · locked). */
  blocked_code: string | null;
  checked_at: string;
}

/** The account a key belongs to, as the database may hold it. */
export const emailHash = (email: string): string => createHash("sha256").update(`crm-studio-key:${email.trim().toLowerCase()}`).digest("hex").slice(0, 32);

const B64_RE = /^[A-Za-z0-9+/]+={0,2}$/u;

/**
 * The key file's values from the environment: the key, or null without one (none of the three set). A file not of the
 * shape `cred set studio-key` writes is an error naming the variable (never a value) - the key counts as missing then.
 */
export function studioKeyFromEnv(env: Env): { key: StudioKey | null; error: string | null } {
  const email = (env.STUDIO_APPROVER_EMAIL ?? "").trim().toLowerCase();
  const b64 = (env.STUDIO_APPROVAL_KEY_B64 ?? "").trim();
  const at = (env.STUDIO_KEY_SET_AT ?? "").trim();
  if (!email && !b64 && !at) return { key: null, error: null };
  if (!email || email.length > 200 || !APPROVER_EMAIL_RE.test(email)) return { key: null, error: "STUDIO_APPROVER_EMAIL 형식 오류" };
  const text = B64_RE.test(b64) && b64.length % 4 === 0 ? Buffer.from(b64, "base64").toString("utf8") : "";
  if (!text || [...text].length > MAX_KEY_CHARS || /[\p{Cc}]/u.test(text) || Buffer.from(text, "utf8").toString("base64") !== b64) {
    return { key: null, error: "STUDIO_APPROVAL_KEY_B64 형식 오류" };
  }
  if (!/^[1-9][0-9]{8,11}$/u.test(at)) return { key: null, error: "STUDIO_KEY_SET_AT 형식 오류" };
  return { key: { email, key: new Secret(text), setAt: Number(at) }, error: null };
}

/** The state the studio service last wrote (null: never - a VM before kit 0.12.11, or g9-crm-studio has not run). */
export async function readStudioKeyStatus(db: Db): Promise<StudioKeyStatus | null> {
  const v = await new CrmRepository(db).getState<Record<string, unknown>>(STUDIO_KEY_STATE);
  if (!v || typeof v !== "object" || !["registered", "missing", "blocked"].includes(String(v.state)) || typeof v.checked_at !== "string") return null;
  return {
    state: v.state as StudioKeyState,
    set_at: Number.isSafeInteger(v.set_at) ? (v.set_at as number) : null,
    web: v.web === true,
    email_sha: typeof v.email_sha === "string" ? v.email_sha : null,
    blocked_code: typeof v.blocked_code === "string" ? v.blocked_code : null,
    checked_at: v.checked_at,
  };
}

/**
 * Why the dedicated address cannot have a page approved now (Korean), or null: the studio service quiet (no state, or
 * one older than KEY_STATE_STALE_MS), no key, a blocked key, no web function. With `email` (the requester): another
 * account's key too.
 */
export function studioApproveOff(st: StudioKeyStatus | null, now: Date, email?: string): string | null {
  if (!st || Number.isNaN(Date.parse(st.checked_at)) || now.getTime() - Date.parse(st.checked_at) > KEY_STATE_STALE_MS) return STUDIO_KEY_QUIET;
  if (st.state === "missing") return STUDIO_KEY_MISSING;
  if (st.state === "blocked") return STUDIO_KEY_BLOCKED;
  if (!st.web) return STUDIO_APPROVE_NO_WEB;
  if (email !== undefined && st.email_sha !== emailHash(email)) return STUDIO_KEY_OTHER;
  return null;
}

/** "등록됨 (YYYY-MM-DD)" · "없음" · "막힘 — 키가 맞지 않음" (the service's start line and its status file). */
export function studioKeyLabel(st: Pick<StudioKeyStatus, "state" | "set_at">): string {
  if (st.state === "missing") return "없음";
  if (st.state === "blocked") return "막힘 — 키가 맞지 않음";
  return `등록됨${st.set_at ? ` (${new Date(st.set_at * 1000 + 9 * 3_600_000).toISOString().slice(0, 10)})` : ""}`;
}

export interface StudioApprovalsOptions {
  /** The key file's key (studioKeyFromEnv), null without one. */
  key: StudioKey | null;
  /** studioKeyFromEnv's error (a file not of its shape): logged once, the key missing. */
  keyError?: string | null;
  now?: () => Date;
  log?: (line: string) => void;
}

export interface ApprovalPassReport {
  approved: number;
  failed: number;
  /** Requests of a draft another approval is on (the admin screen's): the next pass. */
  waiting: number;
}

/** The studio service's side of the dedicated address's [사진 페이지 승인]. */
export class StudioApprovals {
  private readonly now: () => Date;
  private readonly log: (line: string) => void;
  private readonly crm: CrmRepository;
  private last: { text: string; at: number } | null = null;
  private status: StudioKeyStatus | null = null;

  constructor(
    private readonly flow: Pick<WebDraftFlow, "drafts" | "approve" | "canApprove" | "customerPages">,
    private readonly opts: StudioApprovalsOptions,
  ) {
    this.now = opts.now ?? (() => new Date());
    this.log = opts.log ?? ((line) => console.log(line));
    this.crm = new CrmRepository(flow.drafts.db);
    if (opts.keyError) this.log(`studio approve key error=${opts.keyError} — sudo g9crm cred set studio-key`);
  }

  /** The state of the last pass (the status file; null before the first). */
  current(): StudioKeyStatus | null {
    return this.status;
  }

  /** The key's state now: missing, blocked (a refusal recorded for this very key) or registered. */
  private async compute(): Promise<StudioKeyStatus> {
    const key = this.opts.key;
    const block = key ? await this.crm.getState<{ set_at?: unknown; code?: unknown }>(STUDIO_KEY_BLOCK) : null;
    const blocked = !!key && !!block && block.set_at === key.setAt;
    return {
      state: !key ? "missing" : blocked ? "blocked" : "registered",
      set_at: key?.setAt ?? null,
      web: this.flow.canApprove,
      email_sha: key ? emailHash(key.email) : null,
      blocked_code: blocked && typeof block!.code === "string" ? block!.code : null,
      checked_at: this.now().toISOString(),
    };
  }

  /** Write the state for the bridge when it changed or KEY_STATE_EVERY_MS passed (`force`: now); returns it. */
  async publish(force = false): Promise<StudioKeyStatus> {
    const st = await this.compute();
    const { checked_at: _, ...rest } = st;
    const text = JSON.stringify(rest);
    const t = this.now().getTime();
    if (force || !this.last || this.last.text !== text || t - this.last.at >= KEY_STATE_EVERY_MS) {
      await this.crm.putState(STUDIO_KEY_STATE, st);
      if (this.last?.text !== text) this.log(`studio approve key=${st.state}${st.web ? "" : " web=off"}`);
      this.last = { text, at: t };
    }
    this.status = st;
    return st;
  }

  /** Why this request is not sent to the web (Korean), with a short code for the log; null when it may go. */
  private async refusal(row: WebDraftRow, st: StudioKeyStatus): Promise<{ text: string; code: string } | null> {
    const key = this.opts.key;
    if (!key || st.state === "missing") return { text: STUDIO_KEY_MISSING, code: "missing" };
    if (st.state === "blocked") return { text: STUDIO_KEY_BLOCKED, code: "blocked" };
    if (!st.web) return { text: STUDIO_APPROVE_NO_WEB, code: "no-web" };
    if ((row.approve_requested_by ?? "").trim().toLowerCase() !== key.email) return { text: STUDIO_KEY_OTHER, code: "other-account" };
    if (row.approve_plate_checked !== true) return { text: PLATE_CHECK_REQUIRED, code: "plate" };
    // a customer page of STUDIO 0.3.0 requested for a customer only: a public promo draft never goes this way
    if (row.audience !== "customer" || !(await this.flow.drafts.linksOf(row.request_id)).length) return { text: STUDIO_APPROVE_PUBLIC, code: "public" };
    if (!this.flow.customerPages) return { text: CUSTOMER_PAGES_APPROVE_OFF, code: "pages-off" };
    if (!pagePhotos(row.counts)) return { text: NO_PHOTOS_REFUSED, code: "no-photos" };
    return null;
  }

  private async done(row: WebDraftRow, error: string | null, code: string): Promise<void> {
    await this.flow.drafts.approvalRequestDone(row.request_id, row.approve_request_id!, this.now().toISOString(), error);
    this.log(`studio approve via=web request=${shortRequestId(row.request_id)} ${error === null ? "released" : `refused reason=${code}`}`);
  }

  /**
   * One pass: the state written, then the open requests oldest first. Each is checked (one over REQUEST_STALE_MS old is
   * closed as it is; refusal), approved through WebDraftFlow.approve and closed - except one whose draft another approval
   * is on (busy: the next pass). A bad-key or locked answer blocks the key: that request and every later one is refused
   * until the key is registered again.
   */
  async pass(): Promise<ApprovalPassReport> {
    const out: ApprovalPassReport = { approved: 0, failed: 0, waiting: 0 };
    let st = await this.publish();
    for (const row of await this.flow.drafts.pendingApprovals(MAX_PER_PASS)) {
      // released meanwhile (the admin screen's approval): nothing left to do
      if (row.status === "released") {
        await this.done(row, null, "released");
        out.approved += 1;
        continue;
      }
      // pressed over 30 minutes ago (this service was stopped meanwhile): closed, the approver presses again
      if (row.approve_requested_at && this.now().getTime() - Date.parse(row.approve_requested_at) > REQUEST_STALE_MS) {
        await this.done(row, STUDIO_APPROVE_STALE, "stale");
        out.failed += 1;
        continue;
      }
      const why = await this.refusal(row, st);
      if (why) {
        await this.done(row, why.text, why.code);
        out.failed += 1;
        continue;
      }
      const key = this.opts.key!;
      const r = await this.flow.approve(row.request_id, { approverEmail: key.email, approvalKey: key.key.reveal(), plateChecked: true });
      if (r.ok) {
        await this.done(row, null, "released");
        out.approved += 1;
        continue;
      }
      if (r.refusal === "busy") {
        out.waiting += 1;
        continue;
      }
      out.failed += 1;
      if (r.refusal === "web") {
        const res = r.result;
        if (res.kind === "refused" && (res.error === "bad-key" || res.error === "locked")) {
          // one wrong answer is enough: STUDIO counts every try, and five lock the approver's own key
          await this.crm.putState(STUDIO_KEY_BLOCK, { set_at: key.setAt, code: res.error, at: this.now().toISOString() });
          this.log(`studio approve key blocked code=${res.error} — sudo g9crm cred set studio-key`);
          st = await this.publish(true);
          await this.done(row, STUDIO_KEY_BLOCKED, `web-${res.error}`);
          continue;
        }
        await this.done(row, approveResultText(res), res.kind === "refused" ? `web-${res.error}` : `http-${res.status}`);
        continue;
      }
      if (r.refusal === "input") await this.done(row, r.message, "input");
      else if (r.refusal === "not-ready" && r.row?.status === "released") {
        // released meanwhile (the admin screen): nothing left to do
        out.failed -= 1;
        out.approved += 1;
        await this.done(row, null, "released");
      } else if (r.refusal === "not-ready") await this.done(row, `승인할 수 있는 상태가 아닙니다 (${r.row ? STATUS_TEXT[r.row.status] : "없음"})`, "not-ready");
      else await this.done(row, "사진 페이지가 없습니다 — 화면을 새로 고치세요", "unknown");
    }
    return out;
  }
}

/** The approval passes every `intervalSeconds` until `signal` aborts; a failing pass is logged (error class) and the next one runs. */
export async function runStudioApprovals(approvals: Pick<StudioApprovals, "pass">, opts: { intervalSeconds?: number; signal: AbortSignal; log?: (line: string) => void }): Promise<void> {
  const log = opts.log ?? ((line: string) => console.log(line));
  while (!opts.signal.aborted) {
    try {
      await approvals.pass();
    } catch (err) {
      log(`studio approve error=${(err as Error).name || "Error"}`);
    }
    if (opts.signal.aborted) break;
    await new Promise<void>((resolve) => {
      const stop = () => {
        clearTimeout(t);
        resolve();
      };
      const t = setTimeout(() => {
        opts.signal.removeEventListener("abort", stop);
        resolve();
      }, (opts.intervalSeconds ?? APPROVE_EVERY_SECONDS) * 1000);
      opts.signal.addEventListener("abort", stop, { once: true });
    });
  }
}
