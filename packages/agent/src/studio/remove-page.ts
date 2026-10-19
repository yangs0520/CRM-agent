/**
 * Customer pages taken down at the deal's end (kit 0.12.4, STUDIO 0.3.0 - owner 2026-10-19 "페이지는 거래 종료시 삭제
 * (기본 값=+15일 | 설정 가능)", Catalogue-STUDIO web/functions/src/pages.ts):
 *
 *   POST <base>/crmRemovePage   x-g9-signature with CRM_WEBHOOK_SECRET (trimmed) over "crmRemovePage" and the raw body
 *   body {siteId, requestId, reason?}   (approverEmail is optional on the web and not sent: the deal's end is the CRM's)
 *   200 {ok, removedAt} · 200 {ok, removedAt, already: true} (taken down before - STUDIO's own expiry) · 400 bad input ·
 *   401 signature · 404 {error: "no-draft"} · 409 {error: "not-released" | "busy"} · 500 {error: "release-failed"}
 *
 * The studio service (g9-crm-studio, which reads web.env for this since kit 0.12.4) runs a pass every few minutes
 * (PageRemoval.tick): it sets remove_at of each released customer page - the customer's last deal done or cancelled
 * with no open deal left, + STUDIO_PAGE_KEEP_DAYS (WebDraftRepository.schedulePageRemovals) - and calls crmRemovePage for
 * the pages due. 200 / already → removed; 404 no-draft · 409 not-released → removed too (the web has nothing to take
 * down); 409 busy (another page of the site being released) → the next pass, not counted; anything else (500
 * release-failed, no answer, 401 …) → its code kept, the next pass, at most 5 failed tries a day. STUDIO's own retention
 * (from the approval, the web's setting) may take a page down earlier - the call then answers already or no-draft.
 *
 * Nothing here logs an address, a body or customer data: the request id's first 12 digits, outcomes and codes.
 */
import type { Db } from "../storage/db.js";
import { MAX_REMOVE_FAILS_PER_DAY, WebDraftRepository, type PageRemovalRow } from "../storage/web-drafts.js";
import type { Secret } from "../whatsapp/config.js";
import { postSigned } from "./approve.js";
import { shortRequestId } from "./client.js";
import { STUDIO_REQUEST_ID_RE } from "./contract.js";
import { approveConfigFromEnv, PAGE_KEEP_DAYS_DEFAULT, studioPageKeepDaysFromEnv } from "./settings.js";

export const REMOVE_FUNCTION = "crmRemovePage";
export const REMOVE_TIMEOUT_MS = 30_000;
/** How often the studio service runs a removal pass (its own loop runs every 30 s). */
export const REMOVAL_EVERY_MS = 5 * 60_000;
/** Pages taken down in one pass at most (the rest the next pass). */
const MAX_PER_PASS = 10;

export type RemoveResult =
  /** Taken down now or before (already), or nothing to take down on the web (no-draft · not-released). */
  | { kind: "removed"; removedAt: string | null; note: "already" | "no-draft" | "not-released" | null }
  /** 409 busy: another page of the site is being released - the next pass. */
  | { kind: "busy" }
  /** Anything else: 0 = no answer, 400 / 401 / 500 … - the code when the web gave one. */
  | { kind: "error"; status: number; error: string | null };

export interface RemovePageClientOptions {
  baseUrl: string;
  secret: Secret;
  fetch?: typeof fetch;
  timeoutMs?: number;
  /** Unix seconds for the signature (tests). */
  now?: () => number;
}

export class RemovePageClient {
  constructor(private readonly opts: RemovePageClientOptions) {}

  async remove(p: { siteId: string; requestId: string; reason?: string }): Promise<RemoveResult> {
    if (!STUDIO_REQUEST_ID_RE.test(p.requestId)) throw new RangeError("invalid request id");
    const reason = (p.reason ?? "").slice(0, 300);
    const body = JSON.stringify({ siteId: p.siteId, requestId: p.requestId, ...(reason ? { reason } : {}) });
    const { status, data } = await postSigned({ ...this.opts, timeoutMs: this.opts.timeoutMs ?? REMOVE_TIMEOUT_MS }, REMOVE_FUNCTION, body);
    const code = typeof data?.error === "string" ? data.error.slice(0, 40) : null;
    if (status === 200 && data?.ok === true) {
      const at = typeof data.removedAt === "string" && data.removedAt.length <= 40 && !Number.isNaN(Date.parse(data.removedAt)) ? new Date(data.removedAt).toISOString() : null;
      return { kind: "removed", removedAt: at, note: data.already === true ? "already" : null };
    }
    if (status === 404 && code === "no-draft") return { kind: "removed", removedAt: null, note: "no-draft" };
    if (status === 409 && code === "not-released") return { kind: "removed", removedAt: null, note: "not-released" };
    if (status === 409 && code === "busy") return { kind: "busy" };
    if (status === 200) return { kind: "error", status: 200, error: "bad-answer" };
    return { kind: "error", status, error: code && /^[a-z][a-z-]{0,39}$/u.test(code) ? code : null };
  }
}

/** The code a row keeps for a try that did not take the page down. */
export const removeErrorCode = (r: Exclude<RemoveResult, { kind: "removed" }>): string => (r.kind === "busy" ? "busy" : `http-${r.status}${r.error ? `-${r.error}` : ""}`);

export interface RemovalPassReport {
  /** Rows whose remove_at changed (set, moved or cleared). */
  scheduled: number;
  removed: number;
  busy: number;
  errors: number;
}

export interface PageRemovalOptions {
  /** null = no web functions address / secret (web.env): remove_at is still set, nothing is taken down. */
  client: RemovePageClient | null;
  /** STUDIO_PAGE_KEEP_DAYS (settings.ts studioPageKeepDaysFromEnv). */
  keepDays?: number;
  now?: () => Date;
  log?: (line: string) => void;
  everyMs?: number;
}

/** The deal-end removal of customer pages, run by the studio service (runStudioLoop's opts.pages). */
export class PageRemoval {
  readonly drafts: WebDraftRepository;
  private readonly now: () => Date;
  private readonly log: (line: string) => void;
  private last = 0;

  constructor(
    db: Db,
    private readonly opts: PageRemovalOptions,
  ) {
    this.drafts = new WebDraftRepository(db);
    this.now = opts.now ?? (() => new Date());
    this.log = opts.log ?? ((line) => console.log(line));
  }

  get keepDays(): number {
    return this.opts.keepDays ?? PAGE_KEEP_DAYS_DEFAULT;
  }

  /** A pass when the last one is REMOVAL_EVERY_MS old (the studio loop calls this every 30 s); null when not yet. */
  async tick(): Promise<RemovalPassReport | null> {
    const t = this.now().getTime();
    if (this.last && t - this.last < (this.opts.everyMs ?? REMOVAL_EVERY_MS)) return null;
    this.last = t;
    return this.pass();
  }

  /** remove_at of every released customer page, then crmRemovePage for the ones due (oldest first, MAX_PER_PASS). */
  async pass(): Promise<RemovalPassReport> {
    const out: RemovalPassReport = { scheduled: await this.drafts.schedulePageRemovals(this.keepDays), removed: 0, busy: 0, errors: 0 };
    if (!this.opts.client) return out;
    for (const row of await this.drafts.dueRemovals(this.now().toISOString(), MAX_PER_PASS)) {
      const r = await this.removeOne(row);
      out[r] += 1;
      // the site is busy, or the web is out of reach or refuses: the rest waits for the next pass
      if (r !== "removed") break;
    }
    if (out.scheduled || out.removed || out.busy || out.errors) this.log(`studio pages scheduled=${out.scheduled} removed=${out.removed} busy=${out.busy} errors=${out.errors} keep_days=${this.keepDays}`);
    return out;
  }

  private async removeOne(row: PageRemovalRow): Promise<"removed" | "busy" | "errors"> {
    const ended = new Date(Date.parse(row.remove_at) - (row.remove_keep_days ?? this.keepDays) * 86_400_000).toISOString().slice(0, 10);
    let r: RemoveResult;
    try {
      r = await this.opts.client!.remove({ siteId: row.site_id, requestId: row.request_id, reason: `deal ended ${ended} + ${row.remove_keep_days ?? this.keepDays} days (CRM)` });
    } catch {
      r = { kind: "error", status: 0, error: null };
    }
    const at = this.now().toISOString();
    const id = shortRequestId(row.request_id);
    if (r.kind === "removed") {
      await this.drafts.pageRemoved(row.request_id, r.removedAt ?? at, at, r.note);
      this.log(`studio page removed request=${id}${r.note ? ` ${r.note}` : ""}`);
      return "removed";
    }
    await this.drafts.pageRemoveFailed(row.request_id, removeErrorCode(r), at, r.kind !== "busy");
    this.log(`studio page remove ${r.kind === "busy" ? "busy" : "failed"} request=${id} code=${removeErrorCode(r)}`);
    return r.kind === "busy" ? "busy" : "errors";
  }
}

/** What the admin page says of a row's remove_error: a note of a removed page, or the last try that did not take it down. */
export const removalNote = (code: string | null): string | null => {
  if (!code) return null;
  if (code === "already" || code === "no-draft" || code === "not-released") return "웹에 이미 없음 (STUDIO 보관 기간이 지났거나 웹에서 내림)";
  if (code === "busy") return "STUDIO 가 다른 고객 페이지를 올리는 중 — 다음에 다시";
  return `삭제 실패 (${code}) — 다음에 다시 (하루 ${MAX_REMOVE_FAILS_PER_DAY}번까지)`;
};

/**
 * The studio service's removal from its environment: the web functions address and CRM_WEBHOOK_SECRET (web.env - the
 * crmApproveDraft settings) and STUDIO_PAGE_KEEP_DAYS (studio-pages.env). Without web.env remove_at is still set (the
 * screen shows it) and nothing is taken down; a bad setting is said in `note` and leaves the client off.
 */
export function pageRemovalFromEnv(db: Db, env: Readonly<Record<string, string | undefined>>, log?: (line: string) => void): { removal: PageRemoval; note: string } {
  const keepDays = studioPageKeepDaysFromEnv(env);
  let client: RemovePageClient | null = null;
  let note: string;
  try {
    const cfg = approveConfigFromEnv(env);
    client = cfg ? new RemovePageClient(cfg) : null;
    note = cfg
      ? `고객 페이지 삭제: 거래 종료 + ${keepDays}일 (${new URL(cfg.baseUrl).host})`
      : `고객 페이지 삭제 꺼짐(웹 함수 주소 · CRM_WEBHOOK_SECRET 없음 — sudo g9crm cred set web) · 삭제 예정일만 표시(거래 종료 + ${keepDays}일)`;
  } catch (err) {
    note = `고객 페이지 삭제 꺼짐(${(err as Error).message})`;
  }
  return { removal: new PageRemoval(db, { client, keepDays, ...(log ? { log } : {}) }), note };
}
