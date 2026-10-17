/**
 * Web release hand-off (PRD §3 D23, transfer X6): WhatsApp posts the G9 web platform published with its approval key
 * come to the CRM send gate instead of going to customers from the web. One pass
 *
 *   1. reads the site's outbox (GET postOutbox, signed) and, for each post the CRM has not seen, records it in
 *      crm_web_posts and - in the same transaction - plans one dispatch per recipient: the customers reachable on
 *      WhatsApp whose newest marketing / all consent record on WhatsApp is a grant, at most CRM_WEB_POSTS_MAX_RECIPIENTS
 *      (default 200) - and no marketing / all withdrawal on any channel at or after that grant, nor an offers withdrawal
 *      of another customer linked to the same ERP buyer (kit 0.11.0). Each dispatch id is derived from (site, post,
 *      customer), so a repeated pass plans nothing twice. The release of a customer's 1:1 STUDIO page (kit 0.11.0 -
 *      g9-studio/1 has the promo site as its one target) plans nothing: customer-page, reported skipped.
 *      The customer text is short: an ad label, the sender G9 AUTO TRADERS, the page title, the page address and the
 *      opt-out line, in the customer's language when the CRM knows it (en · fr · es · ru), else English - no price,
 *      nothing internal. Every dispatch waits as pending_approval, like a METHOD 3 plan (FR-6.11);
 *   2. decides: approval mode "crm" (default) leaves each dispatch to a person on the admin screen or the Apps Script
 *      screen; "web-key" (the owner's 2026-10-11 decision "자동 게시 범위 > 게시 승인 대상 전체") counts the web's
 *      approval-key release as the approval and approves through DispatchApprovals as "web-key:<site>/<release>", so the
 *      consent re-check and the outbox transaction still apply (a recipient who withdrew is rejected instead). A post
 *      whose dispatches were all rejected is reported "skipped";
 *   3. reports (POST postResult, signed): no audience -> skipped (recipients 0), dispatches planned -> accepted
 *      (recipients N = the dispatches still going ahead when the result goes out), all rejected later -> skipped.
 *      Never "sent": the CRM has no WhatsApp sender and WA_SEND_ENABLED stays false. A result that did not reach the
 *      web is retried on later passes (once the web does not answer, the rest of the pass waits for the next one).
 *      404 is final, and so is 409 - except on accepted: only the CRM moves a WhatsApp post out of handoff, so that
 *      409 means an earlier attempt got through and its answer was lost; it counts as delivered and the post stays
 *      tracked, so a later all-rejected "skipped" still goes out.
 *
 * Nothing about a customer leaves the CRM: the web gets counts and a short note. The log line of a pass has counts only.
 */
import { createHash } from "node:crypto";
import type { Db } from "../storage/db.js";
import { CrmRepository, DispatchStateError } from "../storage/repository.js";
import { WebPostRepository, type WebApprovalMode, type WebAudienceMember, type WebPostRow } from "../storage/web-posts.js";
import { ConsentWithdrawnError, DispatchApprovals, WEB_RELEASE_SOURCE } from "../v6/approvals.js";
import { assertSendDisabled, ConfigError, intFromEnv, Secret, secretFromEnv } from "../whatsapp/config.js";
import { WebClientError, webFunctionsBase, type WebOutboxClient, type WebPost } from "./client.js";

export const DEFAULT_WEB_POSTS_MAX_RECIPIENTS = 200;
export const WEB_POST_SENDER = "G9 AUTO TRADERS";
const MAX_TITLE_CHARS = 200;
const MAX_CAPTION_CHARS = 2000;

type Env = Readonly<Record<string, string | undefined>>;

export interface WebPostsConfig {
  /** The web functions' base URL (https://asia-northeast3-<project>.cloudfunctions.net). */
  baseUrl: string;
  /** CRM_WEBHOOK_SECRET: signs postOutbox and postResult. */
  secret: Secret;
  approval: WebApprovalMode;
  maxRecipients: number;
}

/**
 * CRM_WEB_FUNCTIONS_URL, CRM_WEBHOOK_SECRET(_FILE) (32 characters or more - the web side makes it with `openssl rand
 * -hex 32`), CRM_WEB_POSTS_APPROVAL (crm | web-key, default crm), CRM_WEB_POSTS_MAX_RECIPIENTS (1-10000, default 200).
 * WA_SEND_ENABLED must stay false. A missing or bad value stops with its NAME, never its value. The secret is used
 * trimmed: the web functions (postOutbox, postResult) verify with their Secret Manager value trimmed on every side, as
 * crmApproveDraft does (studio/settings.ts approveConfigFromEnv).
 */
export function webPostsConfigFromEnv(env: Env): WebPostsConfig {
  assertSendDisabled(env);
  const baseUrl = webFunctionsBase(env.CRM_WEB_FUNCTIONS_URL);
  const raw = secretFromEnv(env, "CRM_WEBHOOK_SECRET", { required: true, minLength: 32 })!.reveal().trim();
  if (raw.length < 32) throw new ConfigError("CRM_WEBHOOK_SECRET is shorter than 32 characters");
  const secret = new Secret(raw);
  const mode = (env.CRM_WEB_POSTS_APPROVAL ?? "").trim().toLowerCase() || "crm";
  if (mode !== "crm" && mode !== "web-key") throw new ConfigError("CRM_WEB_POSTS_APPROVAL must be crm or web-key");
  const maxRecipients = intFromEnv(env, "CRM_WEB_POSTS_MAX_RECIPIENTS", DEFAULT_WEB_POSTS_MAX_RECIPIENTS, 1, 10_000);
  return { baseUrl, secret, approval: mode, maxRecipients };
}

// ------------------------------------------------------------------ customer text

const COPY = {
  en: { label: "[Ad]", stop: "Reply STOP to unsubscribe." },
  fr: { label: "[Publicité]", stop: "Répondez STOP pour vous désabonner." },
  es: { label: "[Publicidad]", stop: "Responda STOP para darse de baja." },
  ru: { label: "[Реклама]", stop: "Ответьте STOP, чтобы отписаться." },
} as const;
export type WebPostLanguage = keyof typeof COPY;
export const WEB_POST_LANGUAGES = Object.keys(COPY) as WebPostLanguage[];

/** The customer's language when the text exists in it ("ru", "ru-RU", "FR"), else English. */
export function webPostLanguage(lang: string | null | undefined): WebPostLanguage {
  const l = (lang ?? "").trim().toLowerCase().slice(0, 2);
  return (WEB_POST_LANGUAGES as string[]).includes(l) ? (l as WebPostLanguage) : "en";
}

/** One line of plain text: control characters and runs of white space become one space, at most `max` characters. */
export function oneLine(s: string, max: number): string {
  const t = s.replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, " ").trim();
  const chars = [...t];
  return chars.length <= max ? t : `${chars.slice(0, max - 1).join("").trimEnd()}…`;
}

/** An https page address without credentials or white space (the web publishes on https only). */
export function isPageUrl(url: string): boolean {
  if (!url || url.length > 2000 || /[\s\p{Cc}]/u.test(url)) return false;
  try {
    const u = new URL(url);
    return u.protocol === "https:" && !u.username && !u.password && !!u.hostname;
  } catch {
    return false;
  }
}

/** The message a customer would get for a web release: ad label and sender, the page title, its address, the opt-out line. */
export function webPostText(post: { title: string; url: string }, lang: string | null | undefined): { language: WebPostLanguage; body: string } {
  const language = webPostLanguage(lang);
  const c = COPY[language];
  return { language, body: `${c.label} ${WEB_POST_SENDER}\n${oneLine(post.title, MAX_TITLE_CHARS)}\n${post.url}\n${c.stop}` };
}

/** The note of an accepted result: the dispatches going ahead (waiting or approved), how they are approved, the cap. */
export function acceptedNote(p: { approval: WebApprovalMode; queued: number; planned: number; audience: number; rejected: number }): string {
  const how = p.approval === "web-key" ? "approval: web key; consent re-checked; waiting for a WhatsApp sender" : "waiting for approval in the CRM";
  const capped = p.audience > p.planned ? `; capped at ${p.planned} of ${p.audience} consented customers` : "";
  const rejected = p.rejected ? `; ${p.rejected} rejected in CRM` : "";
  return `queued ${p.queued} WhatsApp dispatches (${how})${capped}${rejected}`;
}

/** No answer, or one that says "try later" (the client already retried): the web is out of reach for this pass. */
const outOfReach = (status: number): boolean => status === 0 || status === 408 || status === 429 || status >= 500;

/** Deterministic dispatch id of (site, post, customer): a repeated pass finds the same id (ON CONFLICT DO NOTHING). */
export function webDispatchId(siteId: string, postId: string, customerId: string): string {
  return `WP-${createHash("sha256").update(`${siteId}\n${postId}\n${customerId}`).digest("hex").slice(0, 32)}`;
}

/** decided_by of a web-key approval (1-80 characters, as DispatchApprovals requires). */
export function webKeyApprover(siteId: string, releaseId: string): string {
  return [...`web-key:${siteId}/${oneLine(releaseId, 200)}`].slice(0, 80).join("").trim();
}

// ------------------------------------------------------------------ the pass

export interface HandoffReport {
  site: string;
  /** Posts the outbox listed (valid ones). */
  fetched: number;
  /** Outbox entries without the contract's shape. */
  invalid: number;
  /** Posts seen for the first time this pass. */
  new_posts: number;
  /** Dispatches planned this pass. */
  dispatches: number;
  /** web-key approvals this pass. */
  approved: number;
  /** web-key dispatches rejected because the recipient withdrew consent. */
  auto_rejected: number;
  /** Posts that turned "skipped" this pass (no audience, invalid post, every dispatch rejected). */
  skipped: number;
  /** Results that reached the web (a 409 on accepted counts: an earlier attempt got through). */
  reported: number;
  /** Results that did not (retried on a later pass). */
  report_errors: number;
  /** Posts the web answered 404 for, or 409 on a skipped result (nothing more is reported). */
  final: number;
  /** Posts the CRM still works on after the pass (dispatches waiting, or a result not reported). */
  waiting: number;
  /** Why the outbox could not be read ("HTTP 503", "no response"); null when it was. */
  outbox_error: string | null;
}

export interface HandoffOptions {
  client: WebOutboxClient;
  siteId: string;
  approval: WebApprovalMode;
  maxRecipients: number;
  now?: () => Date;
  /** The approval path (tests may wrap it); default DispatchApprovals over the same database. */
  approvals?: DispatchApprovals;
}

export class WebPostHandoff {
  readonly crm: CrmRepository;
  readonly posts: WebPostRepository;
  private readonly approvals: DispatchApprovals;
  private readonly now: () => Date;

  constructor(
    readonly db: Db,
    private readonly opts: HandoffOptions,
  ) {
    this.now = opts.now ?? (() => new Date());
    this.crm = new CrmRepository(db);
    this.posts = new WebPostRepository(db);
    this.approvals = opts.approvals ?? new DispatchApprovals(this.crm, () => this.now().toISOString());
  }

  /** One pass; once `signal` aborts (a service stop), the pass ends after the post it is on. */
  async runOnce(signal?: AbortSignal): Promise<HandoffReport> {
    const site = this.opts.siteId;
    const report: HandoffReport = { site, fetched: 0, invalid: 0, new_posts: 0, dispatches: 0, approved: 0, auto_rejected: 0, skipped: 0, reported: 0, report_errors: 0, final: 0, waiting: 0, outbox_error: null };
    let reachable = true;
    try {
      const outbox = await this.opts.client.fetchOutbox(site);
      report.fetched = outbox.posts.length;
      report.invalid = outbox.invalid;
      for (const post of outbox.posts) {
        if (signal?.aborted) break;
        const planned = await this.plan(post);
        if (!planned) continue;
        report.new_posts += 1;
        report.dispatches += planned.dispatches;
        if (!planned.dispatches) report.skipped += 1;
      }
    } catch (err) {
      // the outbox could not be read: decisions still go on, and unreported results too - unless the web gave no
      // answer at all (network, timeouts), when they would only time out as well and wait for the next pass instead
      if (!(err instanceof WebClientError)) throw err;
      report.outbox_error = err.message.replace(/^web outbox: /u, "");
      reachable = err.status !== 0;
    }
    await this.decide(report, signal);
    if (reachable) await this.reportResults(report, signal);
    report.waiting = await this.posts.waiting(site);
    return report;
  }

  /** Record a new post and plan its dispatches in one transaction; null when the post is known already. */
  private async plan(post: WebPost): Promise<{ dispatches: number } | null> {
    const at = this.now().toISOString();
    const site = this.opts.siteId;
    const title = oneLine(post.title, 300);
    const caption = post.caption ? oneLine(post.caption, MAX_CAPTION_CHARS) : null;
    const postedAt = Number.isNaN(Date.parse(post.createdAt)) ? null : new Date(post.createdAt).toISOString();
    const validUrl = isPageUrl(post.url);
    return this.db.transaction(async (tx) => {
      const claimed = await this.posts.claim(
        { site_id: site, post_id: post.id, release_id: oneLine(post.releaseId, 200), url: validUrl ? post.url : oneLine(post.url, 2000), title, caption, posted_at: postedAt, fetched_at: at, approval: this.opts.approval },
        tx,
      );
      if (!claimed) return null;
      if (!validUrl || !title) {
        const note = `rejected in CRM: the post has no ${validUrl ? "title" : "https page address"}`;
        await this.posts.planned(site, post.id, { state: "invalid", audience_count: 0, dispatch_count: 0, report_status: "skipped", report_note: note }, tx);
        return { dispatches: 0 };
      }
      // the release of a customer's 1:1 page (kit 0.11.0): the web posts it like any release, the CRM plans no ad
      if (await this.posts.customerPageRelease(site, postedAt, tx)) {
        const note = "not broadcast by the CRM: the release of a customer's 1:1 page (CRM request)";
        await this.posts.planned(site, post.id, { state: "customer-page", audience_count: 0, dispatch_count: 0, report_status: "skipped", report_note: note }, tx);
        return { dispatches: 0 };
      }
      const audience = await this.posts.audience(tx);
      const chosen = audience.slice(0, this.opts.maxRecipients);
      for (const m of chosen) await this.crm.recordDispatch(this.dispatch(post, title, caption, m, at), tx);
      if (!chosen.length) {
        await this.posts.planned(site, post.id, { state: "no-audience", audience_count: 0, dispatch_count: 0, report_status: "skipped", report_note: "no recipients: no WhatsApp customer with marketing consent" }, tx);
        return { dispatches: 0 };
      }
      const note = acceptedNote({ approval: this.opts.approval, queued: chosen.length, planned: chosen.length, audience: audience.length, rejected: 0 });
      await this.posts.planned(site, post.id, { state: "queued", audience_count: audience.length, dispatch_count: chosen.length, report_status: "accepted", report_note: note }, tx);
      return { dispatches: chosen.length };
    });
  }

  /** The dispatch record of one recipient: what the approval screens show and what the outbox message points at. */
  private dispatch(post: WebPost, title: string, caption: string | null, m: WebAudienceMember, at: string) {
    const site = this.opts.siteId;
    const { language, body } = webPostText({ title, url: post.url }, m.language);
    return {
      dispatch_id: webDispatchId(site, post.id, m.customer_id),
      inquiry_id: null,
      channel: "whatsapp",
      created_at: at,
      source: WEB_RELEASE_SOURCE,
      site_id: site,
      release_id: oneLine(post.releaseId, 200),
      post_id: post.id,
      url: post.url,
      title: oneLine(title, MAX_TITLE_CHARS),
      web_caption: caption ? oneLine(caption, 300) : null,
      approval: this.opts.approval,
      language,
      // the customer's language like the body (renderMessage localises both); the screens mark a web post by its notes
      subject: `${COPY[language].label} ${oneLine(title, 120)}`,
      body,
      // a marketing message: outside the 24 h window only an approved WhatsApp template may carry it (FR-6.10)
      requires_template: true,
      recipient_ids: [m.customer_id],
      lot_keys: [] as string[],
      items: [] as unknown[],
      customer_cluster_id: null,
    };
  }

  /**
   * web-key approvals, then the posts whose dispatches are all decided. A final post (the web answered 404) is not
   * approved by the web key - its dispatches stay with a person - but its state still follows their decisions.
   */
  private async decide(report: HandoffReport, signal?: AbortSignal): Promise<void> {
    const site = this.opts.siteId;
    for (const p of await this.posts.queued(site)) {
      if (signal?.aborted) break;
      let counts = await this.posts.dispatchCounts(site, p.post_id);
      if (p.approval === "web-key" && !p.final && counts.pending) {
        const by = webKeyApprover(site, p.release_id);
        for (const id of counts.pending_ids) {
          try {
            await this.approvals.approve(id, { by, note: "웹 승인키 승인(게시 승인 대상 전체) — 수신 동의 다시 확인함" });
            report.approved += 1;
          } catch (err) {
            if (err instanceof DispatchStateError) continue; // decided meanwhile (a person, or another pass)
            if (!(err instanceof ConsentWithdrawnError)) throw err;
            try {
              await this.approvals.reject(id, { by, note: "수신 동의 철회 — 웹 승인키로 승인할 수 없어 자동 반려" });
              report.auto_rejected += 1;
            } catch (e) {
              if (!(e instanceof DispatchStateError)) throw e;
            }
          }
        }
        counts = await this.posts.dispatchCounts(site, p.post_id);
      }
      if (counts.pending) continue;
      if (counts.approved) await this.posts.markApproved(site, p.post_id);
      else if ((await this.posts.markRejected(site, p.post_id, `rejected in CRM (all ${counts.rejected} dispatches)`)) && !p.final) report.skipped += 1;
    }
  }

  /**
   * Send every result the web has not got. 404 ends the post, and so does 409 on skipped; 409 on accepted counts as
   * delivered (see the top of the file). Other failures wait for the next pass, and once the web is out of reach the
   * rest of this pass does too (each result would take ~30 s of timeouts inside its row lock).
   */
  private async reportResults(report: HandoffReport, signal?: AbortSignal): Promise<void> {
    const site = this.opts.siteId;
    for (const p of await this.posts.unreported(site)) {
      if (signal?.aborted) break;
      const out = await this.posts.withReport(site, p.post_id, async (row: WebPostRow, tx): Promise<ReportOutcome> => {
        const status = row.report_status!;
        const at = this.now().toISOString();
        let recipients = 0;
        let note = row.report_note;
        if (status === "accepted") {
          // the dispatches still going ahead now - a web-key pass may have auto-rejected some since the plan, and the
          // web refuses a second accepted, so the count it keeps is this one
          const c = await this.posts.dispatchCounts(site, row.post_id, tx);
          recipients = c.pending + c.approved;
          note = acceptedNote({ approval: row.approval, queued: recipients, planned: row.dispatch_count, audience: row.audience_count, rejected: c.rejected });
        }
        try {
          const outcome = await this.opts.client.reportResult({ siteId: site, postId: row.post_id, status, recipients, ...(note ? { note } : {}) });
          if (outcome === "ok") return { reported_at: at, last_error: null, final: status === "skipped", outcome, status: 200 };
          if (outcome === "not-waiting" && status === "accepted") {
            return { reported_at: at, last_error: "web result: HTTP 409 not-waiting (assumed accepted)", final: false, outcome: "ok", status: 409 };
          }
          const http = outcome === "not-found" ? 404 : 409;
          return { reported_at: null, last_error: `web result: HTTP ${http} ${outcome}`, final: true, outcome, status: http };
        } catch (err) {
          if (!(err instanceof WebClientError)) throw err;
          return { reported_at: null, last_error: err.message, final: false, outcome: "error", status: err.status };
        }
      });
      if (!out) continue; // another pass holds it
      if (out.outcome === "ok") report.reported += 1;
      else if (out.outcome === "error") {
        report.report_errors += 1;
        if (outOfReach(out.status)) break;
      } else report.final += 1;
    }
  }
}

/** What one report attempt left in the row, and how the web answered (HTTP status; 0 = no answer). */
interface ReportOutcome {
  reported_at: string | null;
  last_error: string | null;
  final: boolean;
  outcome: "ok" | "not-found" | "not-waiting" | "error";
  status: number;
}

/** One log line of a pass: counts only (no titles, addresses, customers or notes). */
export function handoffLine(r: HandoffReport): string {
  return `web-posts site=${r.site} fetched=${r.fetched} invalid=${r.invalid} new=${r.new_posts} dispatches=${r.dispatches} approved=${r.approved} auto_rejected=${r.auto_rejected} skipped=${r.skipped} reported=${r.reported} report_errors=${r.report_errors} final=${r.final} waiting=${r.waiting} outbox=${r.outbox_error ?? "ok"}`;
}

/**
 * Passes every `intervalSeconds` until `signal` aborts; a failing pass is logged (error class) and the loop goes on. An
 * abort during a pass ends that pass after its current post and the loop at once (systemd waits 30 s, then kills).
 */
export async function runWebPostsLoop(handoff: WebPostHandoff, opts: { intervalSeconds: number; signal: AbortSignal; log?: (line: string) => void }): Promise<void> {
  const log = opts.log ?? ((line: string) => console.log(line));
  while (!opts.signal.aborted) {
    try {
      log(handoffLine(await handoff.runOnce(opts.signal)));
    } catch (err) {
      log(`web-posts error=${(err as Error).name || "Error"}`);
    }
    // an abort that came during the pass has fired already: a listener added now would never hear it
    if (opts.signal.aborted) break;
    await new Promise<void>((resolve) => {
      const stop = () => {
        clearTimeout(t);
        resolve();
      };
      const t = setTimeout(() => {
        opts.signal.removeEventListener("abort", stop);
        resolve();
      }, opts.intervalSeconds * 1000);
      opts.signal.addEventListener("abort", stop, { once: true });
    });
  }
}
