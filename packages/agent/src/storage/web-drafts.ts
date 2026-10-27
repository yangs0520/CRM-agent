/**
 * crm_web_drafts (migration 013_web_drafts): the web page drafts the CRM requested from the STUDIO VM over MQ /studio
 * and what became of them (studio/flow.ts, PRD §3 D27). One row per request id; the chain's events move it forward
 * only - a duplicate or late event changes nothing (the consumer acks it), so redeliveries are harmless.
 *
 *   requested -> started -> data_received -> ready | failed        (STUDIO: draft.started · data.received · draft.ready · draft.failed)
 *   ready | approve_failed -> approving -> released | approve_failed   (the CRM admin screen and crmApproveDraft)
 *   ready | approve_failed -> superseded   (a newer draft.ready of the same site)   approving -> superseded   (409 superseded)
 *
 * superseded: the web keeps one CRM draft per site waiting for review - registerDraft supersedes the older ones and
 * deletes their preview channels, without any MQ message (Catalogue-STUDIO web/functions/src/drafts.ts). The CRM learns
 * it two ways: crmApproveDraft answers 409 superseded (approving -> superseded), and a newer draft.ready of the site
 * marks the rows it must have replaced at once (supersedeOlder) so the screen stops offering them for approval.
 * The row holds reference values (a photo folder prefix or VIS stock ids), addresses and counts - never the approval key.
 *
 * Kit 0.12.4 (STUDIO 0.3.0, migration 017_customer_pages): draft.ready's audience - a customer's page ("customer") is
 * its own page on the customer-pages site (…/p/<page id>/): it supersedes no other draft and is superseded by none
 * (the web keeps one review draft per page), and its release replaces no other page. Released, it keeps its address
 * (page_url = the web's liveUrl) and STUDIO's expiry, and is taken down at the customer's deal end + keep days
 * (remove_at · removed_at - studio/remove-page.ts); the status stays "released".
 *
 * Kit 0.12.11 (migration 027_studio_approve, owner 2026-10-26 ① "VM 보관 + 로그인 토큰"): an approver's [사진 페이지 승인] on
 * the dedicated address is a request on the row (approve_requested_* - requestApproval) that the studio service, the one
 * process with the STUDIO 승인키, takes (pendingApprovals) through the same approval as the admin screen and closes
 * (approvalRequestDone). 4-1: the automatic T11 [링크 보내기] draft of a released customer page (auto_link_* - once).
 */
import { MAX_PAGE_URL, type CrmInbound, type DraftReason, type FailureStage, type PageAudience, type StudioRef } from "../studio/contract.js";
import type { Db, Queryable } from "./db.js";

export const DRAFT_STATUSES = ["requested", "started", "data_received", "ready", "failed", "approving", "released", "approve_failed", "superseded"] as const;
export type DraftStatus = (typeof DRAFT_STATUSES)[number];

/** How far along a status is; an event only moves a row to a higher rank. ready and failed are both final for STUDIO,
 *  superseded and released are final for the approval. */
export const DRAFT_RANK: Readonly<Record<DraftStatus, number>> = { requested: 0, started: 1, data_received: 2, ready: 3, failed: 3, approving: 4, approve_failed: 4, superseded: 5, released: 5 };

/**
 * The last refusals of an approve_failed row that prove the web's draft was still waiting for review and nothing was
 * released (the web checks the draft's status before these): such a row was replaced by a newer CRM draft of its site
 * too. not-approver (answered before the draft is looked at) and an HTTP error or no answer (a release may have
 * happened) leave the row alone - a later approval learns it from the web's 409 superseded.
 */
export const SUPERSEDABLE_REFUSALS = ["bad-key", "locked", "stale", "expired", "version-mismatch"] as const;
/** The same list as SQL (constant codes of [a-z-] only). */
const SUPERSEDABLE_SQL = SUPERSEDABLE_REFUSALS.map((c) => `'${c}'`).join(", ");

/** An "approving" row older than this is taken to be left by a stopped process and may be approved again. */
export const APPROVING_STALE_MS = 5 * 60_000;
/**
 * A request STUDIO is still building (requested · started · data_received) holds its site this long after its last step:
 * past it STUDIO has gone quiet (its own limits: data 10 minutes, each build 30 minutes, one at a time) and the admin
 * page says so long before.
 */
export const OPEN_BUILD_MS = 3 * 3_600_000;
const MAX_EVENTS = 30;

/** STUDIO's own limits (Catalogue-STUDIO web/studio): it waits at most 10 minutes for the collector's data.ready, then
 *  builds one draft at a time, each build at most 30 minutes (preview deploy and web registration included). */
export const STUDIO_DATA_WAIT_MS = 10 * 60_000;
export const STUDIO_BUILD_LIMIT_MS = 30 * 60_000;
/** Room on top of those limits for the messages, the photo downloads and a busy VM. */
const STUDIO_SLACK_MS = 5 * 60_000;
/** STUDIO reads a request as it comes and answers draft.started at once; this covers a STUDIO restart. */
const STUDIO_START_MS = 15 * 60_000;

/**
 * How long a request may stay in its status before the admin page and the screen (web_pages.json quiet_after) say
 * STUDIO is not answering (null: not STUDIO's turn).
 *   requested      STUDIO answers draft.started as soon as it reads the request
 *   started        data.ready within 10 minutes; data.received comes when the draft's turn in STUDIO's one-at-a-time
 *                  build queue comes - every other draft in progress may be a build ahead of it (30 minutes each)
 *   data_received  this draft's build, at most 30 minutes
 */
/**
 * A draft STUDIO is on (waiting for the data, queued or building) that has moved within OPEN_BUILD_MS: it may be a build
 * ahead of a started one in STUDIO's one-at-a-time queue. A quieter one has dropped out of that queue (STUDIO's answer
 * never came). The admin page and web_pages.json count the other drafts in progress by this one rule (kit 0.12.2 review),
 * so the approval card and /web-drafts give a draft the same limit.
 */
export const inProgressAt = (d: Pick<WebDraftRow, "status" | "updated_at">, now: Date): boolean =>
  (d.status === "started" || d.status === "data_received") && now.getTime() - Date.parse(d.updated_at) < OPEN_BUILD_MS;

export function studioQuietLimitMs(status: DraftStatus, othersInProgress = 0): number | null {
  if (status === "requested") return STUDIO_START_MS;
  if (status === "started") return STUDIO_DATA_WAIT_MS + Math.max(0, othersInProgress) * STUDIO_BUILD_LIMIT_MS + STUDIO_SLACK_MS;
  if (status === "data_received") return STUDIO_BUILD_LIMIT_MS + STUDIO_SLACK_MS;
  return null;
}

export interface WebDraftCounts {
  /** data.received: what STUDIO got from the collector. */
  received?: { ok: boolean; vehicles: number; photos: number; missing: number };
  /** draft.ready: what the draft holds. */
  vehicles?: number;
  photos?: number;
  photosDropped?: { plateMasking: number; missing: number };
}

export interface WebDraftRow {
  request_id: string;
  site_id: string;
  reason: DraftReason;
  ref: StudioRef;
  requested_by: string;
  status: DraftStatus;
  draft_id: string | null;
  preview_url: string | null;
  version_name: string | null;
  config_version: number | null;
  expire_time: string | null;
  counts: WebDraftCounts;
  failure_stage: FailureStage | null;
  failure_code: string | null;
  approve_error: string | null;
  approved_by: string | null;
  approved_at: string | null;
  live_url: string | null;
  release_name: string | null;
  request_sent_at: string | null;
  released_sent_at: string | null;
  last_error: string | null;
  events: Array<{ type: string; at: string }>;
  created_at: string;
  updated_at: string;
  /** Kit 0.12.4: who the page is for, as draft.ready said ("public" when it did not - STUDIO 0.2.x, admin / CLI). */
  audience: PageAudience;
  /** A customer page: its id, its address (draft.ready pageUrl, then the web's liveUrl) and its preview page. */
  page_id: string | null;
  page_url: string | null;
  preview_page_url: string | null;
  /** STUDIO's own expiry of the released customer page (crmApproveDraft expiresAt). */
  page_expires_at: string | null;
  /** When the CRM takes it down: the customer's deal end + remove_keep_days (null: no deal end yet). */
  remove_at: string | null;
  remove_keep_days: number | null;
  /** Taken down (crmRemovePage, or nothing left to take down on the web). */
  removed_at: string | null;
  /** The last removal try's code (busy, release-failed, http-…) and how many failed in the current day. */
  remove_error: string | null;
  remove_fails: number;
  /**
   * Kit 0.12.11 (migration 027_studio_approve): the dedicated address's [사진 페이지 승인] (STUDIO_APPROVE) - who asked (the
   * address the Firebase token proved), when, the plate · VIN label check, the screen request's id; done when the studio
   * service took it (released, or why not in Korean - approve_request_error). Never the key.
   */
  approve_requested_by: string | null;
  approve_requested_at: string | null;
  approve_plate_checked: boolean | null;
  approve_request_id: string | null;
  approve_request_done_at: string | null;
  approve_request_error: string | null;
  /** Kit 0.12.11 (4-1): the T11 draft the VM made by itself once the page was released, or why not; when it looked. */
  auto_link_dispatch_id: string | null;
  auto_link_reason: string | null;
  auto_link_at: string | null;
}

const COLUMNS = `request_id, site_id, reason, ref, requested_by, status, draft_id, preview_url, version_name, config_version, expire_time,
  counts, failure_stage, failure_code, approve_error, approved_by, approved_at, live_url, release_name, request_sent_at, released_sent_at,
  last_error, events, created_at, updated_at, audience, page_id, page_url, preview_page_url, page_expires_at, remove_at, remove_keep_days,
  removed_at, remove_error, remove_fails, approve_requested_by, approve_requested_at, approve_plate_checked, approve_request_id,
  approve_request_done_at, approve_request_error, auto_link_dispatch_id, auto_link_reason, auto_link_at`;

type Ts = Date | string | null;
type TsColumn =
  | "expire_time" | "approved_at" | "request_sent_at" | "released_sent_at" | "created_at" | "updated_at" | "page_expires_at" | "remove_at" | "removed_at"
  | "approve_requested_at" | "approve_request_done_at" | "auto_link_at";
type Raw = Omit<WebDraftRow, TsColumn> & Record<TsColumn, Ts>;
const iso = (v: Ts): string | null => (v === null ? null : new Date(v).toISOString());
const toRow = (r: Raw): WebDraftRow => ({
  ...r,
  expire_time: iso(r.expire_time),
  approved_at: iso(r.approved_at),
  request_sent_at: iso(r.request_sent_at),
  released_sent_at: iso(r.released_sent_at),
  created_at: iso(r.created_at)!,
  updated_at: iso(r.updated_at)!,
  page_expires_at: iso(r.page_expires_at),
  remove_at: iso(r.remove_at),
  removed_at: iso(r.removed_at),
  remove_keep_days: r.remove_keep_days === null ? null : Number(r.remove_keep_days),
  remove_fails: Number(r.remove_fails ?? 0),
  approve_requested_at: iso(r.approve_requested_at ?? null),
  approve_request_done_at: iso(r.approve_request_done_at ?? null),
  auto_link_at: iso(r.auto_link_at ?? null),
});

/** A released customer page as the removal job sees it (dueRemovals). */
export interface PageRemovalRow {
  request_id: string;
  site_id: string;
  remove_at: string;
  remove_keep_days: number | null;
  remove_fails: number;
}

/** Failed removal tries a page gets in a day (then it waits until a day after the first of them). */
export const MAX_REMOVE_FAILS_PER_DAY = 5;

/** What an event did to its row. */
export type EventOutcome = "applied" | "duplicate" | "stale" | "unknown";

export interface EventResult {
  outcome: EventOutcome;
  /** draft.ready applied: the request ids of the same site's older rows it superseded (supersedeOlder). */
  superseded: string[];
}

/** The history with a late step put where its time belongs (the others keep their order), at most MAX_EVENTS. */
function withEvent(events: WebDraftRow["events"], e: { type: string; at: string }): WebDraftRow["events"] {
  const t = Date.parse(e.at);
  const i = events.findIndex((x) => Date.parse(x.at) > t);
  const out = i < 0 ? [...events, e] : [...events.slice(0, i), e, ...events.slice(i)];
  return out.slice(-MAX_EVENTS);
}

/** Why an approval could not start. */
export type ClaimRefusal = "unknown" | "not-ready" | "busy";

/**
 * A request whose draft a newer public CRM draft of its site would supersede (openRequests): the customers it was
 * requested for (none: an admin / CLI request).
 */
export interface OpenRequest {
  request_id: string;
  status: DraftStatus;
  created_at: string;
  customers: string[];
}

/** A customer's page the request is for (crm_web_draft_links), written with the request row. */
export interface DraftLink {
  customer_id: string;
  dispatch_id: string | null;
  created_by: string;
}

export class WebDraftRepository {
  constructor(readonly db: Db) {}

  async create(p: { request_id: string; site_id: string; reason: DraftReason; ref: StudioRef; requested_by: string; at: string }, q: Queryable = this.db): Promise<WebDraftRow> {
    const { rows } = await q.query<Raw>(
      `INSERT INTO crm_web_drafts (request_id, site_id, reason, ref, requested_by, status, events, created_at, updated_at)
       VALUES ($1, $2, $3, $4::jsonb, $5, 'requested', $6::jsonb, $7, $7) RETURNING ${COLUMNS}`,
      [p.request_id, p.site_id, p.reason, JSON.stringify(p.ref), p.requested_by, JSON.stringify([{ type: "draft.request", at: p.at }]), p.at],
    );
    return toRow(rows[0]!);
  }

  /**
   * The site's CRM requests whose draft would be superseded by a newer public CRM draft (the web keeps one public CRM
   * draft per site in review - registerDraft): still building (OPEN_BUILD_MS after the last step), ready or being
   * approved and not expired, or refused at approval and not expired (it may be approved again). Public rows only (kit
   * 0.12.4 review): a customer page of STUDIO 0.3.0 (audience "customer") is a draft of its own page that no other draft
   * supersedes - a row still building is public here until its draft.ready says otherwise. Oldest first, with their
   * customers.
   */
  async openRequests(siteId: string, at: string, q: Queryable = this.db): Promise<OpenRequest[]> {
    const { rows } = await q.query<{ request_id: string; status: DraftStatus; created_at: Date | string; customers: string[] | null }>(
      `SELECT d.request_id, d.status, d.created_at, array_remove(array_agg(l.customer_id ORDER BY l.customer_id), NULL) AS customers
         FROM crm_web_drafts d LEFT JOIN crm_web_draft_links l ON l.request_id = d.request_id
        WHERE d.site_id = $1 AND d.audience = 'public'
          AND ((d.status IN ('requested', 'started', 'data_received') AND d.updated_at > $2::timestamptz - make_interval(secs => $3))
               OR (d.status IN ('ready', 'approving', 'approve_failed') AND (d.expire_time IS NULL OR d.expire_time > $2::timestamptz)))
        GROUP BY d.request_id ORDER BY d.created_at, d.request_id`,
      [siteId, at, OPEN_BUILD_MS / 1000],
    );
    return rows.map((r) => ({ request_id: r.request_id, status: r.status, created_at: iso(r.created_at)!, customers: r.customers ?? [] }));
  }

  /**
   * A new request row and, for a customer's page, its link - in one transaction that holds the table against other
   * requests, so two requests never both find the site free. `refuse` sees the site's open requests (openRequests) and
   * returns why this one may not be made (nothing is written then).
   */
  async createChecked(
    p: { request_id: string; site_id: string; reason: DraftReason; ref: StudioRef; requested_by: string; at: string },
    link: DraftLink | null,
    refuse: (open: OpenRequest[]) => string | null,
  ): Promise<{ ok: true; row: WebDraftRow } | { ok: false; why: string }> {
    return this.db.transaction(async (tx) => {
      await tx.query("LOCK TABLE crm_web_drafts IN SHARE ROW EXCLUSIVE MODE");
      const why = refuse(await this.openRequests(p.site_id, p.at, tx));
      if (why) return { ok: false, why };
      const row = await this.create(p, tx);
      if (link) {
        await tx.query("INSERT INTO crm_web_draft_links (request_id, customer_id, dispatch_id, created_by, created_at) VALUES ($1, $2, $3, $4, $5)", [
          p.request_id,
          link.customer_id,
          link.dispatch_id,
          link.created_by,
          p.at,
        ]);
      }
      return { ok: true, row };
    });
  }

  async get(requestId: string, q: Queryable = this.db): Promise<WebDraftRow | null> {
    const { rows } = await q.query<Raw>(`SELECT ${COLUMNS} FROM crm_web_drafts WHERE request_id = $1`, [requestId]);
    return rows[0] ? toRow(rows[0]) : null;
  }

  /** The customers a request is for (crm_web_draft_links), with their names: an admin / CLI request has none. */
  async linksOf(requestId: string): Promise<Array<{ customer_id: string; name: string | null }>> {
    const { rows } = await this.db.query<{ customer_id: string; name: string | null }>(
      `SELECT l.customer_id, c.data->>'name' AS name FROM crm_web_draft_links l LEFT JOIN crm_customers c ON c.customer_id = l.customer_id
        WHERE l.request_id = $1 ORDER BY l.created_at, l.customer_id`,
      [requestId],
    );
    return rows;
  }

  /** Newest first. */
  async list(limit = 50): Promise<WebDraftRow[]> {
    const { rows } = await this.db.query<Raw>(`SELECT ${COLUMNS} FROM crm_web_drafts ORDER BY created_at DESC, request_id LIMIT $1`, [limit]);
    return rows.map(toRow);
  }

  /** How many rows are in each status (the status line and the navigation count). */
  async statusCounts(): Promise<Record<DraftStatus, number>> {
    const { rows } = await this.db.query<{ status: DraftStatus; n: number }>("SELECT status, count(*)::int AS n FROM crm_web_drafts GROUP BY status");
    const out = Object.fromEntries(DRAFT_STATUSES.map((s) => [s, 0])) as Record<DraftStatus, number>;
    for (const r of rows) out[r.status] = r.n;
    return out;
  }

  /** The broker confirmed draft.request / draft.released. */
  async markSent(requestId: string, which: "request" | "released", at: string): Promise<void> {
    const col = which === "request" ? "request_sent_at" : "released_sent_at";
    await this.db.query(`UPDATE crm_web_drafts SET ${col} = coalesce(${col}, $2), last_error = NULL WHERE request_id = $1`, [requestId, at]);
  }

  /** A publish failed (the error class only); the row stays "to be sent again". */
  async markSendError(requestId: string, error: string): Promise<void> {
    await this.db.query("UPDATE crm_web_drafts SET last_error = left($2, 200) WHERE request_id = $1", [requestId, error]);
  }

  /**
   * Rows whose message the broker has not confirmed: draft.request of a row still "requested", draft.released of a
   * released row - older than `olderThan` (the screen that made it is sending it right now), oldest first.
   */
  async unsent(olderThan: string, limit = 20): Promise<WebDraftRow[]> {
    const { rows } = await this.db.query<Raw>(
      `SELECT ${COLUMNS} FROM crm_web_drafts
        WHERE ((status = 'requested' AND request_sent_at IS NULL) OR (status = 'released' AND released_sent_at IS NULL)) AND updated_at < $1
        ORDER BY created_at LIMIT $2`,
      [olderThan, limit],
    );
    return rows.map(toRow);
  }

  /**
   * One event from crm.studio, under a row lock: applied when it moves the row forward, duplicate when the row already
   * shows it, stale when the row is further along (a late or out-of-order delivery), unknown without a row.
   *
   * Any event of the row proves STUDIO got draft.request (a broker confirm can be lost after routing), so
   * request_sent_at is set when it is still empty. A stale draft.started / data.received changes no status but is not
   * lost either: its step goes into the history when the history lacks it, and data.received's counts are kept when
   * the row has none (two consumers, or a redelivery after a handler error, can deliver it after draft.ready).
   */
  async applyEvent(e: CrmInbound, at: string): Promise<EventOutcome> {
    return (await this.apply(e, at)).outcome;
  }

  /** applyEvent, with the rows a draft.ready superseded. */
  async apply(e: CrmInbound, at: string): Promise<EventResult> {
    // photos.ready (kit 0.12.3) belongs to crm_photo_info (studio/flow.ts handle), never to a draft row
    if (e.type === "photos.ready") return { outcome: "unknown", superseded: [] };
    return this.db.transaction(async (tx): Promise<EventResult> => {
      const { rows } = await tx.query<Raw>(`SELECT ${COLUMNS} FROM crm_web_drafts WHERE request_id = $1 FOR UPDATE`, [e.env.requestId]);
      const row = rows[0] ? toRow(rows[0]) : null;
      if (!row) return { outcome: "unknown", superseded: [] };
      const target: DraftStatus = e.type === "draft.started" ? "started" : e.type === "data.received" ? "data_received" : e.type === "draft.ready" ? "ready" : "failed";
      if (row.status === target || DRAFT_RANK[target] <= DRAFT_RANK[row.status]) {
        const outcome: EventOutcome = row.status === target ? "duplicate" : "stale";
        const counts: WebDraftCounts = { ...row.counts };
        let events = row.events;
        if (outcome === "stale" && (e.type === "data.received" || e.type === "draft.started")) {
          if (e.type === "data.received" && !counts.received) counts.received = { ...e.received };
          if (!events.some((x) => x.type === e.type)) events = withEvent(events, { type: e.type, at: e.env.at });
        }
        // no updated_at: a late event must not look like progress (or lengthen an approval's 5-minute hold)
        if (row.request_sent_at === null || events !== row.events || JSON.stringify(counts) !== JSON.stringify(row.counts)) {
          await tx.query("UPDATE crm_web_drafts SET request_sent_at = coalesce(request_sent_at, $2), counts = $3::jsonb, events = $4::jsonb WHERE request_id = $1", [
            e.env.requestId,
            at,
            JSON.stringify(counts),
            JSON.stringify(events),
          ]);
        }
        return { outcome, superseded: [] };
      }
      const events = [...row.events, { type: e.type, at: e.env.at }].slice(-MAX_EVENTS);
      const counts: WebDraftCounts = { ...row.counts };
      const set: Record<string, unknown> = { status: target, request_sent_at: row.request_sent_at ?? at };
      if (e.type === "data.received") counts.received = { ...e.received };
      if (e.type === "draft.ready") {
        const r = e.ready;
        Object.assign(counts, { vehicles: r.vehicles, photos: r.photos, photosDropped: { ...r.photosDropped } });
        Object.assign(set, { draft_id: r.draftId, preview_url: r.previewUrl, version_name: r.versionName, config_version: r.configVersion, expire_time: r.expireTime });
        // kit 0.12.4 (STUDIO 0.3.0): who the page is for and, for a customer's page, its id and addresses
        Object.assign(set, { audience: r.audience, page_id: r.pageId, page_url: r.pageUrl, preview_page_url: r.previewPageUrl });
      }
      if (e.type === "draft.failed") Object.assign(set, { failure_stage: e.failed.stage, failure_code: e.failed.code });
      const keys = Object.keys(set);
      await tx.query(
        `UPDATE crm_web_drafts SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(", ")}, counts = $${keys.length + 2}::jsonb, events = $${keys.length + 3}::jsonb, updated_at = $${keys.length + 4}
          WHERE request_id = $1`,
        [e.env.requestId, ...keys.map((k) => set[k]), JSON.stringify(counts), JSON.stringify(events), at],
      );
      // a customer's page (STUDIO 0.3.0) is a draft of its own page: it supersedes nothing
      const superseded =
        e.type === "draft.ready" && e.ready.audience === "public" ? await this.supersedeOlder(tx, { requestId: e.env.requestId, siteId: row.site_id, readyAt: e.env.at, expireTime: e.ready.expireTime, at }) : [];
      return { outcome: "applied", superseded };
    });
  }

  /**
   * A newer draft.ready of a site: the web's registerDraft has superseded the site's other CRM drafts still waiting for
   * review. The rows that must have been among them become superseded - ready rows (never sent for approval) and
   * approve_failed rows whose last refusal proves the draft was still in review (SUPERSEDABLE_REFUSALS); never a row
   * being approved, released or anything else. Only when both orders agree that the other draft is the older one: its
   * draft.ready came earlier (STUDIO builds and registers one draft at a time, then says so) and its preview expires
   * earlier (deployed earlier with the same channel TTL) - a draft.ready that STUDIO could only send late, after a
   * newer one, supersedes nothing (the web's 409 superseded still says so when someone tries to approve the other).
   * Public drafts only (kit 0.12.4): the web supersedes by kind, and a customer page (STUDIO 0.3.0) is a kind of its own.
   */
  private async supersedeOlder(tx: Queryable, p: { requestId: string; siteId: string; readyAt: string; expireTime: string; at: string }): Promise<string[]> {
    const { rows } = await tx.query<{ request_id: string }>(
      `UPDATE crm_web_drafts x
          SET status = 'superseded', events = (x.events || jsonb_build_array(jsonb_build_object('type', 'superseded', 'at', $6::text))), updated_at = $5
        WHERE x.site_id = $2 AND x.request_id <> $1 AND x.audience = 'public'
          AND (x.status = 'ready' OR (x.status = 'approve_failed' AND x.approve_error IN (${SUPERSEDABLE_SQL})))
          AND x.expire_time < $4::timestamptz
          AND EXISTS (SELECT 1 FROM jsonb_array_elements(x.events) ev WHERE ev->>'type' = 'draft.ready' AND (ev->>'at')::timestamptz < $3::timestamptz)
        RETURNING x.request_id`,
      // the history's time as the envelope wrote it ($6 apart from $3, which the comparison types as timestamptz)
      [p.requestId, p.siteId, p.readyAt, p.expireTime, p.at, p.readyAt],
    );
    return rows.map((r) => r.request_id).sort();
  }

  /**
   * Start an approval: ready / approve_failed (or an "approving" left behind for 5 minutes) -> approving, under a row
   * lock, so two screens never send the same draft twice. Returns the row as it was, or why not.
   */
  async claimApproval(requestId: string, at: string): Promise<{ ok: true; row: WebDraftRow } | { ok: false; why: ClaimRefusal; row: WebDraftRow | null }> {
    return this.db.transaction(async (tx) => {
      const { rows } = await tx.query<Raw>(`SELECT ${COLUMNS} FROM crm_web_drafts WHERE request_id = $1 FOR UPDATE`, [requestId]);
      const row = rows[0] ? toRow(rows[0]) : null;
      if (!row) return { ok: false, why: "unknown", row: null };
      const leftBehind = row.status === "approving" && Date.parse(at) - Date.parse(row.updated_at) >= APPROVING_STALE_MS;
      if (row.status === "approving" && !leftBehind) return { ok: false, why: "busy", row };
      if (row.status !== "ready" && row.status !== "approve_failed" && !leftBehind) return { ok: false, why: "not-ready", row };
      if (!row.draft_id || !row.version_name || row.config_version === null) return { ok: false, why: "not-ready", row };
      await tx.query("UPDATE crm_web_drafts SET status = 'approving', approve_error = NULL, updated_at = $2 WHERE request_id = $1", [requestId, at]);
      return { ok: true, row };
    });
  }

  /**
   * The web released the approved version. A customer page (kit 0.12.4 - the web answered audience "customer"): its
   * address is the web's liveUrl (page_url) and STUDIO's expiry is kept (page_expires_at).
   */
  async released(requestId: string, p: { approvedBy: string; liveUrl: string; releaseName: string; at: string; page?: { expiresAt: string | null } | null }): Promise<void> {
    await this.db.query(
      `UPDATE crm_web_drafts SET status = 'released', approved_by = left($2, 200), approved_at = $5, live_url = $3, release_name = left($4, 300),
              approve_error = NULL, events = (events || jsonb_build_array(jsonb_build_object('type', 'crmApproveDraft', 'at', $6::text))), updated_at = $5,
              audience = CASE WHEN $7 THEN 'customer' ELSE audience END,
              page_url = CASE WHEN $7 AND char_length($3) <= 500 THEN $3 ELSE page_url END,
              page_expires_at = CASE WHEN $7 THEN $8::timestamptz ELSE page_expires_at END
        WHERE request_id = $1 AND status = 'approving'`,
      [requestId, p.approvedBy, p.liveUrl, p.releaseName, p.at, p.at, !!p.page, p.page?.expiresAt ?? null],
    );
  }

  /**
   * The web refused (or did not answer): the code only - never the key, never the body. 409 superseded is final: the row
   * becomes superseded (no approval form), anything else approve_failed (can be tried again). 409 plate-check (kit 0.12.4
   * review): the web holds the draft as a customer page (STUDIO 0.3.0), so the row becomes one (audience "customer") and
   * the next approval shows the plate · VIN label box and sends plateChecked - a row whose draft.ready the CRM before
   * 0.12.4 read without its audience (migration 017 made it "public") would otherwise be refused the same way each time.
   * Such a row has no page fields either: they are made as STUDIO makes them (kit 0.12.4 second review - pageIdOf = the
   * request id's first 12 hex digits, previewPageUrl = previewUrl + /p/<page id>/), so the approver opens the
   * customer's page on the preview channel - the plates and the VIN label to check - not the channel's bare root.
   */
  async approveFailed(requestId: string, code: string, at: string): Promise<void> {
    const status: DraftStatus = code === "superseded" ? "superseded" : "approve_failed";
    await this.db.query(
      `UPDATE crm_web_drafts SET status = $4, approve_error = left($2, 80), updated_at = $3, audience = CASE WHEN $2 = 'plate-check' THEN 'customer' ELSE audience END,
              page_id = CASE WHEN $2 = 'plate-check' THEN coalesce(page_id, left(request_id, 12)) ELSE page_id END,
              preview_page_url = CASE WHEN $2 = 'plate-check' AND preview_page_url IS NULL AND preview_url IS NOT NULL
                                        AND char_length(rtrim(preview_url, '/')) <= ${MAX_PAGE_URL - 16}
                                      THEN rtrim(preview_url, '/') || '/p/' || coalesce(page_id, left(request_id, 12)) || '/' ELSE preview_page_url END
        WHERE request_id = $1 AND status = 'approving'`,
      [requestId, code, at, status],
    );
  }

  // ---------------------------------------------------------------- the dedicated address's approval (kit 0.12.11)

  /**
   * An approver's [사진 페이지 승인] (STUDIO_APPROVE through the bridge), under a row lock: the request is recorded on a
   * ready or refused row - by = the address the Firebase token proved, the plate · VIN label check, the screen request's
   * id - and the history gets a crmApproveRequest step. "same": this screen request is the row's already (a bridge pass
   * that stopped before its answer); "open": another request of the row is not done yet; "not-ready": no such row, or
   * not ready / refused. updated_at stays (it is the last change of status). The studio service takes it
   * (pendingApprovals) and closes it (approvalRequestDone).
   */
  async requestApproval(requestId: string, p: { by: string; screenRequest: string; at: string }): Promise<"recorded" | "same" | "open" | "not-ready"> {
    return this.db.transaction(async (tx) => {
      const { rows } = await tx.query<Raw>(`SELECT ${COLUMNS} FROM crm_web_drafts WHERE request_id = $1 FOR UPDATE`, [requestId]);
      const row = rows[0] ? toRow(rows[0]) : null;
      if (!row) return "not-ready";
      if (row.approve_request_id === p.screenRequest) return "same";
      if (row.approve_request_id && !row.approve_request_done_at) return "open";
      if (row.status !== "ready" && row.status !== "approve_failed") return "not-ready";
      await tx.query(
        `UPDATE crm_web_drafts SET approve_requested_by = left($2, 254), approve_requested_at = $3, approve_plate_checked = true, approve_request_id = $4,
                approve_request_done_at = NULL, approve_request_error = NULL,
                events = (events || jsonb_build_array(jsonb_build_object('type', 'crmApproveRequest', 'at', $5::text)))
          WHERE request_id = $1`,
        [requestId, p.by, p.at, p.screenRequest, p.at],
      );
      return "recorded";
    });
  }

  /** The dedicated address's requests not done yet, oldest first (the studio service's approval pass). */
  async pendingApprovals(limit = 5): Promise<WebDraftRow[]> {
    const { rows } = await this.db.query<Raw>(
      `SELECT ${COLUMNS} FROM crm_web_drafts WHERE approve_request_id IS NOT NULL AND approve_request_done_at IS NULL
        ORDER BY approve_requested_at, request_id LIMIT $1`,
      [limit],
    );
    return rows.map(toRow);
  }

  /**
   * The studio service closed the request: released (error null) or why not (Korean - no key, no address, no body). Only
   * the open request of that screen request; false when it was closed or replaced already.
   */
  async approvalRequestDone(requestId: string, screenRequest: string, at: string, error: string | null): Promise<boolean> {
    const { rows } = await this.db.query(
      `UPDATE crm_web_drafts SET approve_request_done_at = $3, approve_request_error = left($4, 300)
        WHERE request_id = $1 AND approve_request_id = $2 AND approve_request_done_at IS NULL RETURNING request_id`,
      [requestId, screenRequest, at, error],
    );
    return rows.length > 0;
  }

  /**
   * The preview page an approver opens before [사진 페이지 승인] (the web API's preview route - never written to the bucket
   * or a log): a customer page requested for a customer, built and not released, its preview not expired at `now`. The
   * customer page's own preview page (preview_page_url), else the channel's root; null otherwise.
   */
  async previewOf(requestId: string, now: string): Promise<{ url: string; expires_at: string | null } | null> {
    const { rows } = await this.db.query<{ audience: string; status: DraftStatus; preview_url: string | null; preview_page_url: string | null; expire_time: Date | string | null; linked: boolean }>(
      `SELECT d.audience, d.status, d.preview_url, d.preview_page_url, d.expire_time,
              EXISTS (SELECT 1 FROM crm_web_draft_links l WHERE l.request_id = d.request_id) AS linked
         FROM crm_web_drafts d WHERE d.request_id = $1`,
      [requestId],
    );
    const r = rows[0];
    if (!r || !r.linked || r.audience !== "customer" || !["ready", "approving", "approve_failed"].includes(r.status)) return null;
    const url = r.preview_page_url ?? r.preview_url;
    const expires = iso(r.expire_time);
    if (!url || (expires !== null && Date.parse(expires) <= Date.parse(now))) return null;
    return { url, expires_at: expires };
  }

  /**
   * 4-1 (kit 0.12.11): released customer pages requested for a customer, not taken down, that the VM has not looked at for
   * an automatic T11 draft yet - oldest release first, with their customers.
   */
  async autoLinkDue(limit = 5): Promise<Array<{ request_id: string; customers: string[] }>> {
    const { rows } = await this.db.query<{ request_id: string; customers: string[] }>(
      `SELECT d.request_id, array_agg(l.customer_id ORDER BY l.created_at, l.customer_id) AS customers
         FROM crm_web_drafts d JOIN crm_web_draft_links l ON l.request_id = d.request_id
        WHERE d.status = 'released' AND d.audience = 'customer' AND d.removed_at IS NULL AND d.auto_link_at IS NULL
        GROUP BY d.request_id, d.approved_at ORDER BY d.approved_at, d.request_id LIMIT $1`,
      [limit],
    );
    return rows.map((r) => ({ request_id: r.request_id, customers: [...new Set(r.customers)] }));
  }

  /** The automatic T11 draft of a page was made (its dispatch) or not (why - the VM's words); once a page. */
  async autoLinkDone(requestId: string, p: { dispatchId: string | null; reason: string | null; at: string }): Promise<void> {
    await this.db.query(
      "UPDATE crm_web_drafts SET auto_link_dispatch_id = $2, auto_link_reason = left($3, 300), auto_link_at = $4 WHERE request_id = $1 AND auto_link_at IS NULL",
      [requestId, p.dispatchId, p.reason, p.at],
    );
  }

  // ---------------------------------------------------------------- customer pages: removal at the deal's end (kit 0.12.4)

  /**
   * Sets remove_at of every released customer page not yet taken down (owner 2026-10-19 "페이지는 거래 종료시 삭제 (기본
   * 값=+15일 | 설정 가능)"): T + keepDays, where T is when the last deal of the customer it is for became done or cancelled
   * (its status change, else its last update) with no open or held deal left, and that end came after the page's
   * release (a deal ended before the page was made did not end the deal the page is for; a deal created after the
   * release counts). A page made for several customers waits for all of them (the latest T). Otherwise remove_at goes
   * back to null - a customer whose deal reopened or who started a new one keeps the page. Returns how many rows changed.
   */
  async schedulePageRemovals(keepDays: number): Promise<number> {
    if (!Number.isInteger(keepDays) || keepDays < 1 || keepDays > 365) throw new RangeError("keep days are 1-365");
    const { rows } = await this.db.query<{ request_id: string }>(
      `WITH pages AS (
         SELECT d.request_id, d.approved_at FROM crm_web_drafts d
          WHERE d.audience = 'customer' AND d.status = 'released' AND d.removed_at IS NULL AND d.approved_at IS NOT NULL
       ), deals AS (
         SELECT c.customer_id, c.status IN ('open', 'hold') AS open,
                CASE WHEN c.status IN ('done', 'cancelled') THEN coalesce((SELECT max(e.at) FROM crm_deal_events e
                  WHERE e.deal_id = c.deal_id AND e.kind = 'edit' AND e.data->'changed'->'status'->>'to' IN ('done', 'cancelled')), c.updated_at) END AS ended
           FROM crm_deals c WHERE c.customer_id IN (SELECT l.customer_id FROM crm_web_draft_links l JOIN pages p ON p.request_id = l.request_id)
       ), per_customer AS (
         SELECT p.request_id, p.approved_at, l.customer_id, bool_or(c.open) AS open, max(c.ended) AS ended
           FROM pages p JOIN crm_web_draft_links l ON l.request_id = p.request_id
           LEFT JOIN deals c ON c.customer_id = l.customer_id
          GROUP BY p.request_id, p.approved_at, l.customer_id
       ), due AS (
         SELECT request_id,
                CASE WHEN bool_and(coalesce(NOT open, true) AND ended IS NOT NULL AND ended > approved_at)
                     THEN max(ended) + make_interval(days => $1) END AS remove_at
           FROM per_customer GROUP BY request_id
       )
       UPDATE crm_web_drafts d SET remove_at = due.remove_at, remove_keep_days = CASE WHEN due.remove_at IS NULL THEN NULL ELSE $1 END
         FROM due
        WHERE d.request_id = due.request_id
          AND (d.remove_at IS DISTINCT FROM due.remove_at OR d.remove_keep_days IS DISTINCT FROM (CASE WHEN due.remove_at IS NULL THEN NULL ELSE $1 END))
       RETURNING d.request_id`,
      [keepDays],
    );
    return rows.length;
  }

  /**
   * Customer pages due to be taken down at `now`, oldest first: remove_at passed, not taken down, and fewer than
   * MAX_REMOVE_FAILS_PER_DAY failed tries since the first failure of the day (a day after it they may be tried again).
   */
  async dueRemovals(now: string, limit = 10): Promise<PageRemovalRow[]> {
    const { rows } = await this.db.query<{ request_id: string; site_id: string; remove_at: Date | string; remove_keep_days: number | null; remove_fails: number }>(
      `SELECT request_id, site_id, remove_at, remove_keep_days, remove_fails FROM crm_web_drafts
        WHERE audience = 'customer' AND status = 'released' AND removed_at IS NULL AND remove_at IS NOT NULL AND remove_at <= $1::timestamptz
          AND (remove_fails < $2 OR remove_fail_since IS NULL OR remove_fail_since <= $1::timestamptz - interval '1 day')
        ORDER BY remove_at, request_id LIMIT $3`,
      [now, MAX_REMOVE_FAILS_PER_DAY, limit],
    );
    return rows.map((r) => ({ request_id: r.request_id, site_id: r.site_id, remove_at: iso(r.remove_at)!, remove_keep_days: r.remove_keep_days === null ? null : Number(r.remove_keep_days), remove_fails: Number(r.remove_fails) }));
  }

  /**
   * The page is down (crmRemovePage 200, already, or the web had nothing to take down - `note` says which: "already",
   * "no-draft", "not-released"). The history gets a crmRemovePage step.
   */
  async pageRemoved(requestId: string, removedAt: string, at: string, note: string | null = null): Promise<boolean> {
    const { rows } = await this.db.query(
      `UPDATE crm_web_drafts SET removed_at = $2, remove_error = left($4, 80), remove_fails = 0, remove_fail_since = NULL,
              events = (events || jsonb_build_array(jsonb_build_object('type', 'crmRemovePage', 'at', $3::text)))
        WHERE request_id = $1 AND audience = 'customer' AND status = 'released' AND removed_at IS NULL RETURNING request_id`,
      [requestId, removedAt, at, note],
    );
    return rows.length > 0;
  }

  /**
   * A removal try that did not take the page down: its code is kept; `counts` (an error, not 409 busy) adds a failed try
   * to the day's count, the day starting again a day after its first failure.
   */
  async pageRemoveFailed(requestId: string, code: string, at: string, counts: boolean): Promise<void> {
    await this.db.query(
      `UPDATE crm_web_drafts SET remove_error = left($2, 80),
              remove_fails = CASE WHEN NOT $4 THEN remove_fails WHEN remove_fail_since IS NULL OR remove_fail_since <= $3::timestamptz - interval '1 day' THEN 1 ELSE remove_fails + 1 END,
              remove_fail_since = CASE WHEN NOT $4 THEN remove_fail_since WHEN remove_fail_since IS NULL OR remove_fail_since <= $3::timestamptz - interval '1 day' THEN $3::timestamptz ELSE remove_fail_since END
        WHERE request_id = $1 AND removed_at IS NULL`,
      [requestId, code, at, counts],
    );
  }
}
