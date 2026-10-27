/**
 * Accounts of the dedicated screen (kit 0.12.7, PRD R17 G안 — https://g9-crm.web.app with Google sign-in): which Google
 * accounts get in and with what role (crm_web_users, migration 021). The install's approvers (CRM_CLOUD_APPROVERS) are
 * approvers there without a row; a row decides for its account (`crm web-users add|off`). Roles are read on every
 * request, so an account turned off is refused from its next request on.
 *
 *   approver  every view and every request, the send approval ([승인] · [반려]) included - kit 0.12.11: also [보내기] (a
 *             draft with send_now, approved in the same pass), [보내기 취소] (DISPATCH_CANCEL) and [사진 페이지 승인]
 *   staff     every view and every request but the send approval, [보내기], [보내기 취소] and the photo page approval
 *             (their drafts wait in 발송 승인)
 *   viewer    views only - no requests
 */
import type { Db } from "./db.js";

export const WEB_ROLES = ["approver", "staff", "viewer"] as const;
export type WebRole = (typeof WEB_ROLES)[number];
export const WEB_ROLE_NAME: Readonly<Record<WebRole, string>> = { approver: "승인자", staff: "직원", viewer: "보기 전용" };

/** Google account addresses as the table keeps them (lower case). */
export const WEB_EMAIL_RE = /^[a-z0-9._%+-]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$/u;

export const WEB_NOT_REGISTERED = "등록되지 않은 Google 계정입니다 — 운영자에게 sudo g9crm web user add <이메일> <역할> 을 요청하세요";
export const WEB_ACCOUNT_OFF = "사용 중지된 계정입니다";
export const WEB_VIEWER_REFUSED = "보기 전용 계정입니다 — 요청을 보낼 수 없습니다";
export const WEB_APPROVAL_REFUSED = "발송 승인 · 반려는 승인자만 할 수 있습니다";
/** Kit 0.12.11: [사진 페이지 승인] (STUDIO_APPROVE - the VM's STUDIO 승인키 releases a customer's photo page). */
export const WEB_PAGE_APPROVAL_REFUSED = "사진 페이지 승인은 승인자만 할 수 있습니다";
/** The send approval: approvers only (kit 0.12.11: and the cancel of a send inside its window, and the photo page approval). */
export const APPROVER_ONLY_KINDS: ReadonlySet<string> = new Set(["DISPATCH_APPROVE", "DISPATCH_REJECT", "DISPATCH_CANCEL", "STUDIO_APPROVE"]);

export interface WebUserRow {
  email: string;
  role: WebRole;
  active: boolean;
  created_at: string;
  updated_at: string;
}

/** An account's place on the dedicated screen: its role, or why it is kept out. */
export type WebAccess = { ok: true; role: WebRole; source: "table" | "install" } | { ok: false; error: string; code: "account_not_registered" | "account_disabled" };

/** The role a row gives, else approver for an install approver, else none. */
export function webAccess(email: string, approvers: readonly string[], row: Pick<WebUserRow, "role" | "active"> | null | undefined): WebAccess {
  if (row) return row.active ? { ok: true, role: row.role, source: "table" } : { ok: false, error: WEB_ACCOUNT_OFF, code: "account_disabled" };
  if (approvers.includes(email)) return { ok: true, role: "approver", source: "install" };
  return { ok: false, error: WEB_NOT_REGISTERED, code: "account_not_registered" };
}

/**
 * Why `role` may not send a request of `kind` (null = it may). `sendNow` (kit 0.12.11, R18 A plan): a draft with
 * send_now is its own approval - approvers only, as the send approval is.
 */
export function roleRefusal(role: WebRole, kind: string, sendNow = false): string | null {
  if (role === "viewer") return WEB_VIEWER_REFUSED;
  if (role === "staff" && (APPROVER_ONLY_KINDS.has(kind) || sendNow)) return kind === "STUDIO_APPROVE" ? WEB_PAGE_APPROVAL_REFUSED : WEB_APPROVAL_REFUSED;
  return null;
}

/** An address as typed (any case, spaces around) in table form, or null when it is not one. */
export function normalizeWebEmail(raw: string): string | null {
  const e = raw.trim().toLowerCase();
  return e.length <= 254 && WEB_EMAIL_RE.test(e) ? e : null;
}

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v ?? ""));

export class WebUserRepository {
  constructor(private readonly db: Db) {}

  private static row(r: Record<string, unknown>): WebUserRow {
    return { email: String(r.email), role: r.role as WebRole, active: r.active === true, created_at: iso(r.created_at), updated_at: iso(r.updated_at) };
  }

  async list(): Promise<WebUserRow[]> {
    const r = await this.db.query<Record<string, unknown>>("SELECT email, role, active, created_at, updated_at FROM crm_web_users ORDER BY email");
    return r.rows.map(WebUserRepository.row);
  }

  async get(email: string): Promise<WebUserRow | null> {
    const r = await this.db.query<Record<string, unknown>>("SELECT email, role, active, created_at, updated_at FROM crm_web_users WHERE email = $1", [email]);
    return r.rows[0] ? WebUserRepository.row(r.rows[0]) : null;
  }

  /** Every row as email -> role and switch (the bridge reads them once per pass of requests). */
  async map(): Promise<Map<string, Pick<WebUserRow, "role" | "active">>> {
    const r = await this.db.query<{ email: string; role: WebRole; active: boolean }>("SELECT email, role, active FROM crm_web_users");
    return new Map(r.rows.map((x) => [x.email, { role: x.role, active: x.active === true }]));
  }

  /** Add the account or change its role, and turn it on; true when the row is new. */
  async add(email: string, role: WebRole, at: string): Promise<boolean> {
    const r = await this.db.query<{ created: boolean }>(
      `INSERT INTO crm_web_users (email, role, active, created_at, updated_at) VALUES ($1, $2, true, $3, $3)
       ON CONFLICT (email) DO UPDATE SET role = EXCLUDED.role, active = true, updated_at = EXCLUDED.updated_at
       RETURNING (xmax = 0) AS created`,
      [email, role, at],
    );
    return r.rows[0]?.created === true;
  }

  /**
   * Turn the account off (its next request is refused). An install approver without a row gets one (role approver,
   * off) - the dedicated screen only; the Apps Script screen goes by the bucket's permissions. False when there is
   * nothing to turn off.
   */
  async off(email: string, at: string, approvers: readonly string[]): Promise<boolean> {
    const r = await this.db.query("UPDATE crm_web_users SET active = false, updated_at = $2 WHERE email = $1 RETURNING email", [email, at]);
    if (r.rows.length) return true;
    if (!approvers.includes(email)) return false;
    await this.db.query("INSERT INTO crm_web_users (email, role, active, created_at, updated_at) VALUES ($1, 'approver', false, $2, $2) ON CONFLICT (email) DO NOTHING", [email, at]);
    return true;
  }
}
