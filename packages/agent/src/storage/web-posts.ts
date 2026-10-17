/**
 * crm_web_posts (migration 007_web_posts): the WhatsApp posts the G9 web platform handed to the CRM send gate and what
 * the CRM reported back (web/handoff.ts, PRD §3 D23). The row holds the page's address, title and caption; recipients
 * live in the post's crm_dispatches rows (data.source "web-release") and only their count leaves the CRM.
 */
import { proposalWithdrawn } from "../messages/gates.js";
import type { Db, Queryable } from "./db.js";
import { CrmRepository } from "./repository.js";

export type WebApprovalMode = "crm" | "web-key";
export type WebPostState = "queued" | "approved" | "rejected" | "no-audience" | "invalid" | "customer-page";
export type WebReportStatus = "accepted" | "skipped";

export interface WebPostRow {
  site_id: string;
  post_id: string;
  release_id: string;
  url: string;
  title: string;
  caption: string | null;
  posted_at: string | null;
  fetched_at: string;
  approval: WebApprovalMode;
  state: WebPostState;
  audience_count: number;
  dispatch_count: number;
  report_status: WebReportStatus | null;
  report_note: string | null;
  reported_at: string | null;
  report_attempts: number;
  last_error: string | null;
  final: boolean;
}

export interface NewWebPost {
  site_id: string;
  post_id: string;
  release_id: string;
  url: string;
  title: string;
  caption: string | null;
  posted_at: string | null;
  fetched_at: string;
  approval: WebApprovalMode;
}

/**
 * A customer the hand-off may plan a dispatch for: reachable on WhatsApp, newest marketing / all record on WhatsApp a
 * grant, and no marketing / all withdrawal on any channel at or after that grant.
 */
export interface WebAudienceMember {
  customer_id: string;
  language: string | null;
  /** When the grant in force was recorded. */
  consent_at: string;
}

/** How the dispatches of one post stand. */
export interface WebDispatchCounts {
  pending: number;
  approved: number;
  rejected: number;
  /** Pending dispatch ids, for the web-key approval. */
  pending_ids: string[];
}

const COLUMNS = `site_id, post_id, release_id, url, title, caption, posted_at, fetched_at, approval, state, audience_count, dispatch_count,
  report_status, report_note, reported_at, report_attempts, last_error, final`;

type Raw = Omit<WebPostRow, "posted_at" | "fetched_at" | "reported_at"> & { posted_at: Date | string | null; fetched_at: Date | string; reported_at: Date | string | null };
const iso = (v: Date | string | null): string | null => (v === null ? null : new Date(v).toISOString());
const toRow = (r: Raw): WebPostRow => ({ ...r, posted_at: iso(r.posted_at), fetched_at: iso(r.fetched_at)!, reported_at: iso(r.reported_at) });

/** Dispatches of one post: the web release hand-off writes source, site and post into data. */
const OF_POST = "data->>'source' = 'web-release' AND data->>'site_id' = $1 AND data->>'post_id' = $2";

export class WebPostRepository {
  constructor(readonly db: Db) {}

  /** Record a post seen for the first time (state queued until the plan is finished); false when it is known already. */
  async claim(p: NewWebPost, q: Queryable): Promise<boolean> {
    const { rows } = await q.query(
      `INSERT INTO crm_web_posts (site_id, post_id, release_id, url, title, caption, posted_at, fetched_at, approval, state)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'queued') ON CONFLICT (site_id, post_id) DO NOTHING RETURNING post_id`,
      [p.site_id, p.post_id, p.release_id, p.url, p.title, p.caption, p.posted_at, p.fetched_at, p.approval],
    );
    return rows.length > 0;
  }

  /** The plan's outcome: state, counts and the result to report (not reported yet). */
  async planned(siteId: string, postId: string, v: { state: WebPostState; audience_count: number; dispatch_count: number; report_status: WebReportStatus; report_note: string }, q: Queryable): Promise<void> {
    await q.query(
      `UPDATE crm_web_posts SET state = $3, audience_count = $4, dispatch_count = $5, report_status = $6, report_note = left($7, 300), reported_at = NULL
        WHERE site_id = $1 AND post_id = $2`,
      [siteId, postId, v.state, v.audience_count, v.dispatch_count, v.report_status, v.report_note],
    );
  }

  /**
   * Customers reachable on WhatsApp (a wa_id / BSUID identity or a phone number) whose newest marketing / all consent
   * record on channel whatsapp is a grant (CrmRepository.newestMarketingConsents: the two purposes read together, a
   * withdrawal wins a tie) and who withdrew nothing on another channel at or after that grant
   * (CrmRepository.latestWithdrawals - a STOP on Messenger or e-mail stops this ad too, a newer WhatsApp opt-in restores
   * it). A buyer is one person (kit 0.10.0 buyer links): a customer linked to an ERP buyer is left out when any customer
   * linked to that buyer, on any channel, may not get an offer (messages/gates.ts proposalWithdrawn - a marketing
   * withdrawal, or an all withdrawal without a message since). Newest grant first, then customer id.
   */
  async audience(q: Queryable = this.db): Promise<WebAudienceMember[]> {
    const members = await this.consented(q);
    const ids = members.map((m) => m.customer_id);
    const { rows: links } = ids.length
      ? await q.query<{ customer_id: string; other: string }>(
          "SELECT l.customer_id, o.customer_id AS other FROM crm_buyer_links l JOIN crm_buyer_links o ON o.buyer_code = l.buyer_code WHERE l.customer_id = ANY($1::text[])",
          [ids],
        )
      : { rows: [] };
    if (!links.length) return members;
    const off = await proposalWithdrawn(q, [...new Set(links.map((l) => l.other))]);
    const blocked = new Set(links.filter((l) => off.has(l.other)).map((l) => l.customer_id));
    return members.filter((m) => !blocked.has(m.customer_id));
  }

  /**
   * Whether a post created at `postedAt` belongs to the release of a customer's 1:1 page (kit 0.11.0): a CRM request of
   * the site with crm_web_draft_links, requested before the post and released by the post's time (its approval at
   * most two minutes later - the web writes the posts in the release's own transaction, before it answers the CRM), or
   * being approved / refused with an unknown outcome and not expired (a release may have happened). g9-studio/1 has the
   * promo site as its one target, so such a release posts on the web's channels too; the CRM does not turn it into an
   * ad. A console release in the same window counts as well (fewer ads, never more).
   */
  async customerPageRelease(siteId: string, postedAt: string | null, q: Queryable = this.db): Promise<boolean> {
    if (postedAt === null) return false;
    const { rows } = await q.query<{ hit: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM crm_web_drafts d
          WHERE d.site_id = $1 AND d.created_at <= $2::timestamptz
            AND EXISTS (SELECT 1 FROM crm_web_draft_links l WHERE l.request_id = d.request_id)
            AND ((d.status = 'released' AND $2::timestamptz <= d.approved_at + interval '2 minutes')
                 OR (d.status IN ('approving', 'approve_failed') AND (d.expire_time IS NULL OR d.expire_time > $2::timestamptz)))
       ) AS hit`,
      [siteId, postedAt],
    );
    return rows[0]?.hit === true;
  }

  /** The audience by each customer's own consent records (audience, before the buyer-wide rule). */
  private async consented(q: Queryable): Promise<WebAudienceMember[]> {
    const { rows } = await q.query<{ customer_id: string; language: string | null; at: Date | string }>(
      `WITH newest AS (
         SELECT DISTINCT ON (customer_id) customer_id, status, at FROM crm_consents
          WHERE channel = 'whatsapp' AND purpose IN ('marketing', 'all')
          ORDER BY customer_id, at DESC, (status = 'revoked') DESC, id DESC
       )
       SELECT c.customer_id, c.data->>'language' AS language, n.at FROM newest n JOIN crm_customers c ON c.customer_id = n.customer_id
        WHERE n.status = 'granted'
          AND (EXISTS (SELECT 1 FROM crm_customer_identities i WHERE i.customer_id = c.customer_id AND i.kind IN ('wa_id', 'wa_bsuid'))
               OR coalesce(c.data->>'phone', '') <> '')
        ORDER BY n.at DESC, c.customer_id`,
    );
    const members = rows.map((r) => ({ customer_id: r.customer_id, language: r.language, consent_at: new Date(r.at).toISOString() }));
    const withdrawn = await new CrmRepository(this.db).latestWithdrawals(members.map((m) => m.customer_id), q);
    return members.filter((m) => {
      const w = withdrawn.get(m.customer_id);
      return !w || Date.parse(w) < Date.parse(m.consent_at);
    });
  }

  async get(siteId: string, postId: string, q: Queryable = this.db): Promise<WebPostRow | null> {
    const { rows } = await q.query<Raw>(`SELECT ${COLUMNS} FROM crm_web_posts WHERE site_id = $1 AND post_id = $2`, [siteId, postId]);
    return rows[0] ? toRow(rows[0]) : null;
  }

  /** Every post of a site, oldest fetch first. */
  async list(siteId: string): Promise<WebPostRow[]> {
    const { rows } = await this.db.query<Raw>(`SELECT ${COLUMNS} FROM crm_web_posts WHERE site_id = $1 ORDER BY fetched_at, post_id`, [siteId]);
    return rows.map(toRow);
  }

  /** Posts whose dispatches still wait for decisions (final ones too: the CRM's own state follows the decisions). */
  async queued(siteId: string): Promise<WebPostRow[]> {
    const { rows } = await this.db.query<Raw>(`SELECT ${COLUMNS} FROM crm_web_posts WHERE site_id = $1 AND state = 'queued' ORDER BY fetched_at, post_id`, [siteId]);
    return rows.map(toRow);
  }

  /** Posts with a result still to report, oldest fetch first. */
  async unreported(siteId: string): Promise<WebPostRow[]> {
    const { rows } = await this.db.query<Raw>(
      `SELECT ${COLUMNS} FROM crm_web_posts WHERE site_id = $1 AND NOT final AND report_status IS NOT NULL AND reported_at IS NULL ORDER BY fetched_at, post_id`,
      [siteId],
    );
    return rows.map(toRow);
  }

  /** Posts the CRM still works on: dispatches waiting, or a result not reported (not final). */
  async waiting(siteId: string): Promise<number> {
    const { rows } = await this.db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM crm_web_posts WHERE site_id = $1 AND NOT final AND (state = 'queued' OR (report_status IS NOT NULL AND reported_at IS NULL))`,
      [siteId],
    );
    return rows[0]?.n ?? 0;
  }

  async dispatchCounts(siteId: string, postId: string, q: Queryable = this.db): Promise<WebDispatchCounts> {
    const { rows } = await q.query<{ dispatch_id: string; status: string }>(`SELECT dispatch_id, status FROM crm_dispatches WHERE ${OF_POST} ORDER BY dispatch_id`, [siteId, postId]);
    const out: WebDispatchCounts = { pending: 0, approved: 0, rejected: 0, pending_ids: [] };
    for (const r of rows) {
      if (r.status === "pending_approval") {
        out.pending += 1;
        out.pending_ids.push(r.dispatch_id);
      } else if (r.status === "approved") out.approved += 1;
      else if (r.status === "rejected") out.rejected += 1;
    }
    return out;
  }

  /** Every dispatch decided and at least one approved: in the outbox, waiting for a sender the CRM does not have yet. */
  async markApproved(siteId: string, postId: string): Promise<void> {
    await this.db.query("UPDATE crm_web_posts SET state = 'approved' WHERE site_id = $1 AND post_id = $2 AND state = 'queued'", [siteId, postId]);
  }

  /**
   * Every dispatch rejected: report skipped (handoff/accepted -> skipped; a final post keeps nothing more to report).
   * False when another pass got there first.
   */
  async markRejected(siteId: string, postId: string, note: string): Promise<boolean> {
    const { rows } = await this.db.query(
      `UPDATE crm_web_posts SET state = 'rejected', report_status = 'skipped', report_note = left($3, 300), reported_at = NULL
        WHERE site_id = $1 AND post_id = $2 AND state = 'queued' RETURNING post_id`,
      [siteId, postId, note],
    );
    return rows.length > 0;
  }

  /**
   * Lock one unreported result for the length of `fn` (another pass skips it) and store what `fn` returns: the time it
   * reached the web, or the error, and whether nothing more will be reported. `fn` reads through `tx` (the same
   * transaction). null = no such row to report now.
   */
  async withReport<T extends { reported_at: string | null; last_error: string | null; final: boolean }>(
    siteId: string,
    postId: string,
    fn: (row: WebPostRow, tx: Queryable) => Promise<T>,
  ): Promise<T | null> {
    return this.db.transaction(async (tx) => {
      const { rows } = await tx.query<Raw>(
        `SELECT ${COLUMNS} FROM crm_web_posts WHERE site_id = $1 AND post_id = $2 AND NOT final AND report_status IS NOT NULL AND reported_at IS NULL
          FOR UPDATE SKIP LOCKED`,
        [siteId, postId],
      );
      if (!rows[0]) return null;
      const out = await fn(toRow(rows[0]), tx);
      await tx.query(
        `UPDATE crm_web_posts SET reported_at = $3, last_error = left($4, 200), final = $5, report_attempts = report_attempts + 1
          WHERE site_id = $1 AND post_id = $2`,
        [siteId, postId, out.reported_at, out.last_error, out.final],
      );
      return out;
    });
  }
}
