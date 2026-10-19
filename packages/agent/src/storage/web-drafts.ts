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
 */
import type { CrmInbound, DraftReason, FailureStage, StudioRef } from "../studio/contract.js";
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
}

const COLUMNS = `request_id, site_id, reason, ref, requested_by, status, draft_id, preview_url, version_name, config_version, expire_time,
  counts, failure_stage, failure_code, approve_error, approved_by, approved_at, live_url, release_name, request_sent_at, released_sent_at,
  last_error, events, created_at, updated_at`;

type Ts = Date | string | null;
type Raw = Omit<WebDraftRow, "expire_time" | "approved_at" | "request_sent_at" | "released_sent_at" | "created_at" | "updated_at"> & {
  expire_time: Ts;
  approved_at: Ts;
  request_sent_at: Ts;
  released_sent_at: Ts;
  created_at: Ts;
  updated_at: Ts;
};
const iso = (v: Ts): string | null => (v === null ? null : new Date(v).toISOString());
const toRow = (r: Raw): WebDraftRow => ({
  ...r,
  expire_time: iso(r.expire_time),
  approved_at: iso(r.approved_at),
  request_sent_at: iso(r.request_sent_at),
  released_sent_at: iso(r.released_sent_at),
  created_at: iso(r.created_at)!,
  updated_at: iso(r.updated_at)!,
});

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

/** A request that still holds its site (openRequests): the customers it was requested for (none: an admin / CLI request). */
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
   * The site's CRM requests whose draft would be superseded by a newer CRM draft (the web keeps one CRM draft per site
   * in review - registerDraft): still building (OPEN_BUILD_MS after the last step), ready or being approved and not
   * expired, or refused at approval and not expired (it may be approved again). Oldest first, with their customers.
   */
  async openRequests(siteId: string, at: string, q: Queryable = this.db): Promise<OpenRequest[]> {
    const { rows } = await q.query<{ request_id: string; status: DraftStatus; created_at: Date | string; customers: string[] | null }>(
      `SELECT d.request_id, d.status, d.created_at, array_remove(array_agg(l.customer_id ORDER BY l.customer_id), NULL) AS customers
         FROM crm_web_drafts d LEFT JOIN crm_web_draft_links l ON l.request_id = d.request_id
        WHERE d.site_id = $1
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
      }
      if (e.type === "draft.failed") Object.assign(set, { failure_stage: e.failed.stage, failure_code: e.failed.code });
      const keys = Object.keys(set);
      await tx.query(
        `UPDATE crm_web_drafts SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(", ")}, counts = $${keys.length + 2}::jsonb, events = $${keys.length + 3}::jsonb, updated_at = $${keys.length + 4}
          WHERE request_id = $1`,
        [e.env.requestId, ...keys.map((k) => set[k]), JSON.stringify(counts), JSON.stringify(events), at],
      );
      const superseded = e.type === "draft.ready" ? await this.supersedeOlder(tx, { requestId: e.env.requestId, siteId: row.site_id, readyAt: e.env.at, expireTime: e.ready.expireTime, at }) : [];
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
   */
  private async supersedeOlder(tx: Queryable, p: { requestId: string; siteId: string; readyAt: string; expireTime: string; at: string }): Promise<string[]> {
    const { rows } = await tx.query<{ request_id: string }>(
      `UPDATE crm_web_drafts x
          SET status = 'superseded', events = (x.events || jsonb_build_array(jsonb_build_object('type', 'superseded', 'at', $6::text))), updated_at = $5
        WHERE x.site_id = $2 AND x.request_id <> $1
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

  /** The web released the approved version. */
  async released(requestId: string, p: { approvedBy: string; liveUrl: string; releaseName: string; at: string }): Promise<void> {
    await this.db.query(
      `UPDATE crm_web_drafts SET status = 'released', approved_by = left($2, 200), approved_at = $5, live_url = $3, release_name = left($4, 300),
              approve_error = NULL, events = (events || jsonb_build_array(jsonb_build_object('type', 'crmApproveDraft', 'at', $6::text))), updated_at = $5
        WHERE request_id = $1 AND status = 'approving'`,
      [requestId, p.approvedBy, p.liveUrl, p.releaseName, p.at, p.at],
    );
  }

  /**
   * The web refused (or did not answer): the code only - never the key, never the body. 409 superseded is final: the row
   * becomes superseded (no approval form), anything else approve_failed (can be tried again).
   */
  async approveFailed(requestId: string, code: string, at: string): Promise<void> {
    const status: DraftStatus = code === "superseded" ? "superseded" : "approve_failed";
    await this.db.query("UPDATE crm_web_drafts SET status = $4, approve_error = left($2, 80), updated_at = $3 WHERE request_id = $1 AND status = 'approving'", [requestId, code, at, status]);
  }
}
