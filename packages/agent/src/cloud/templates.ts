/**
 * Two state files of kit 0.12.0 for the Apps Script screen (cloud/bridge.ts writes them like the others):
 *
 *   state/templates.json   the boilerplate types in use (정형 문구, messages/templates.ts): each active type's version,
 *                          Korean name, purpose, Korean and English bodies with their {{variable}} slots and the
 *                          variables' sources - the screen's picker and its preview (the VM renders again from the
 *                          sources, and that render is the one sent). Also the ERP close date the ERP values come from
 *                          and the seller account's bank and last four digits (never the whole number; T04's preview
 *                          shows them in place of {{g9_bank}}), with when it last changed and its old last four digits.
 *   state/web_pages.json   the STUDIO pages requested for customers (crm_web_draft_links) in the last 30 days: status,
 *                          counts (vehicles, photos, photos dropped by STUDIO), the live address once released, the
 *                          customers it is for and those a link was sent to, and whether a link may be sent now
 *                          (released with a photo, within 14 days and still the site's newest release on record -
 *                          messages/gates.ts) or why not. No approval key, approver e-mail or preview address. And
 *                          whether customer pages may be requested at all (customer_pages - STUDIO_CUSTOMER_PAGES).
 *                          Kit 0.12.2: each page's progress as the admin page's web drafts show it - the chain's steps
 *                          with their times, the last change, when STUDIO's silence passes its limit (the screen says
 *                          '소식 없음 n분' after it) and the vehicle proposals it was requested from (the approval card).
 *                          Kit 0.12.4 (STUDIO 0.3.0): each page's audience; a customer page's own address (page_url,
 *                          …/p/<id>/), STUDIO's expiry (expires_at), the CRM's removal at the deal's end + keep_days
 *                          (remove_at) and when it was taken down (removed_at); unsendable removed · remove_due ·
 *                          expired. Kit 0.12.4 review: a released customer page still on the web is listed past the
 *                          30 days too (it lives until the deal's end + keep days or STUDIO's retention, 1-365 days).
 *                          Kit 0.12.11: whether the dedicated address's [사진 페이지 승인] can go now (studio_approve -
 *                          the STUDIO 승인키's state on the VM: registered · missing · blocked, never the key or its
 *                          account) and per page its open request (approve_requested_at), why the last one did not go
 *                          (approve_error), the automatic T11 link draft (auto_link) and the customers a link draft of it
 *                          waits for in 발송 승인 (link_pending). Still no preview address - the web API's preview route
 *                          gives it to an approver.
 */
import { readSeller } from "../erp/buyers.js";
import { customerPageGone, NEWER_RELEASE_SQL, pagePhotos, WEB_PAGE_DAYS } from "../messages/gates.js";
import { erpCloseDate, TEMPLATE_LANGS, TemplateRepository, type TemplatePurpose, type TemplateVariable } from "../messages/templates.js";
import type { Db } from "../storage/db.js";
import { inProgressAt, OPEN_BUILD_MS, studioQuietLimitMs, type DraftStatus } from "../storage/web-drafts.js";
import { CUSTOMER_PAGES_APPROVE_OFF } from "../studio/settings.js";
import { readStudioKeyStatus, studioApproveOff, type StudioKeyState } from "../studio/vm-key.js";

export interface CloudTemplate {
  type_id: string;
  version: number;
  name_ko: string;
  purpose: TemplatePurpose;
  langs: Array<(typeof TEMPLATE_LANGS)[number]>;
  bodies: { ko: string; en: string };
  variables: TemplateVariable[];
}

export interface CloudTemplates {
  v: 1;
  generated_at: string;
  templates: CloudTemplate[];
  /** The close date of the ERP ledger the mirror holds ("ERP 마감 <date> 기준"); null before any import. */
  erp_close_date: string | null;
  /**
   * G9's seller account (crm_erp_seller): the bank and the last four digits only; null without an account. changed_at
   * and previous_last4: when the account last changed between two ERP imports and its old last four digits (null:
   * never) - the screen shows a recent change beside the account confirmation (payment diversion).
   */
  seller: { bank: string | null; account_last4: string; changed_at: string | null; previous_last4: string | null } | null;
}

export async function buildTemplates(db: Db, now: Date): Promise<CloudTemplates> {
  const active = await new TemplateRepository(db).active();
  const seller = await readSeller(db);
  return {
    v: 1,
    generated_at: now.toISOString(),
    templates: active.map((t) => ({
      type_id: t.type_id,
      version: t.version,
      name_ko: t.name_ko,
      purpose: t.purpose,
      langs: [...TEMPLATE_LANGS],
      bodies: { ko: t.bodies.ko, en: t.bodies.en },
      variables: t.variables,
    })),
    erp_close_date: await erpCloseDate(db),
    seller:
      seller && seller.account_digits.length >= 4
        ? { bank: seller.bank, account_last4: seller.account_digits.slice(-4), changed_at: seller.changed_at, previous_last4: seller.previous_last4 || null }
        : null,
  };
}

/** web_pages.json lists the pages of this many days. */
export const WEB_PAGES_DAYS = 30;
/** The newest pages of those days listed; a released customer page still kept is listed besides them (never cut). */
export const MAX_WEB_PAGES = 200;

/** The chain's steps a page lists (crm_web_drafts.events; the admin page's EVENT_TEXT words them). */
export const WEB_PAGE_STEPS = ["draft.request", "draft.started", "data.received", "draft.ready", "draft.failed", "crmApproveRequest", "crmApproveDraft", "superseded"] as const;
export type WebPageStep = (typeof WEB_PAGE_STEPS)[number];
const MAX_STEPS = 12;

export interface CloudWebPage {
  request_id: string;
  /** crm_web_drafts.status: requested · started · data_received · ready · failed · approving · released · approve_failed · superseded. */
  status: DraftStatus;
  created_at: string;
  /** The last change of status (crm_web_drafts.updated_at). */
  updated_at: string;
  /** The chain so far, oldest first: CRM's request, STUDIO's answers, the approval (at most 12, the newest kept). */
  steps: Array<{ type: WebPageStep; at: string }>;
  /**
   * When STUDIO has been quiet too long in this status (updated_at + its limit - studioQuietLimitMs: 15 minutes before
   * draft.started, 10 minutes for the data plus 30 for every other draft in progress before data.received, 30 for the
   * build, 5 minutes' room on the last two); null when it is not STUDIO's turn. The screen says '소식 없음 n분' past it.
   */
  quiet_after: string | null;
  /** The vehicle proposals ([사진 페이지 요청] on their approval cards) it was requested from. */
  dispatches: string[];
  released_at: string | null;
  /** The live address once released; null before. */
  live_url: string | null;
  vehicles: number | null;
  photos: number | null;
  /** Photos STUDIO left out (plate masking, missing). */
  dropped: number | null;
  /** STUDIO's failure (stage and code only). */
  failure: { stage: string; code: string } | null;
  /** The customers it was requested for. */
  customers: string[];
  /** Customers a link to it was sent to (a sent T11 draft). */
  sent_to: string[];
  /** A link may be sent now: released with at least one photo, within 14 days and still the site's newest release. */
  sendable: boolean;
  /**
   * Why a released page's link may not go (null: it may, or not released): no_photos - not a single photo (a VIS request
   * gets G9's own approved photos only, never auction photos); newer - the site was released again since; old - released
   * more than 14 days ago. A customer page (kit 0.12.4): removed - taken down (removed_at); remove_due - its removal at
   * the deal's end is due but the page is not taken down yet (still on the web - the VM's PAGE_REMOVE_DUE, kit 0.12.4
   * review); expired - past STUDIO's expiry (expires_at).
   */
  unsendable: "no_photos" | "newer" | "old" | "removed" | "remove_due" | "expired" | null;
  /** Kit 0.12.4: "customer" = a customer page of STUDIO 0.3.0 (its own address); "public" = the promo site's page. */
  audience: "public" | "customer";
  /** A customer page's own address (…/p/<id>/ on the customer-pages site); null for a public page. */
  page_url: string | null;
  /** STUDIO's expiry of a released customer page (it takes the page down then); null otherwise. */
  expires_at: string | null;
  /** When the CRM takes the customer page down: the customer's deal end + keep_days; null while no deal has ended. */
  remove_at: string | null;
  /** The keep days remove_at was set with (STUDIO_PAGE_KEEP_DAYS then); null without remove_at. */
  keep_days: number | null;
  /** When the customer page was taken down (the deal's end, or the web had nothing left - STUDIO's expiry). */
  removed_at: string | null;
  /** Kit 0.12.11: the dedicated address's [사진 페이지 승인] not done yet - when it was asked (the screen: '승인 중'). */
  approve_requested_at: string | null;
  /** Why the last such request did not release the page (the VM's Korean words) while the page waits for approval. */
  approve_error: string | null;
  /** Kit 0.12.11 (4-1): the automatic T11 link draft - made (in 발송 승인) or skipped and why; null before the VM looked. */
  auto_link: { state: "drafted" | "skipped"; reason: string | null } | null;
  /** Customers a T11 draft of this page waits for in 발송 승인 (the screen's [링크 보내기] makes no second one). */
  link_pending: string[];
}

export interface CloudWebPages {
  v: 1;
  generated_at: string;
  /**
   * STUDIO_CUSTOMER_PAGES of the VM (kit 0.12.0, default false): customer photo pages may be requested. Off, the screen
   * shows [사진 페이지 요청] disabled with the reason (the VM refuses STUDIO_REQUEST too); the pages listed - and their
   * T11 links - keep their own checks.
   */
  customer_pages: boolean;
  /** STUDIO_PAGE_KEEP_DAYS of the VM (kit 0.12.4) when the bridge knows it: a customer page goes this many days after the deal ends. */
  keep_days?: number;
  /**
   * Kit 0.12.11: whether the dedicated address's [사진 페이지 승인] can go now (the VM checks again, with the account): off =
   * why not (customer pages off, g9-crm-studio quiet, no STUDIO 승인키, a blocked key, no web function); key = the key's
   * state as g9-crm-studio last said it (null: never said).
   */
  studio_approve: { available: boolean; off: string | null; key: StudioKeyState | null };
  pages: CloudWebPage[];
}

const iso = (v: Date | string | null): string | null => (v === null ? null : new Date(v).toISOString());
const count = (v: unknown): number | null => (Number.isInteger(v) && (v as number) >= 0 ? (v as number) : null);
/** The history's known steps with a valid time, oldest first, the newest MAX_STEPS. */
function steps(events: Array<{ type?: unknown; at?: unknown }> | null): CloudWebPage["steps"] {
  const out: CloudWebPage["steps"] = [];
  for (const e of Array.isArray(events) ? events : []) {
    const t = e && typeof e.at === "string" ? Date.parse(e.at) : NaN;
    if (e && (WEB_PAGE_STEPS as readonly unknown[]).includes(e.type) && !Number.isNaN(t)) out.push({ type: e.type as WebPageStep, at: new Date(t).toISOString() });
  }
  return out.slice(-MAX_STEPS);
}

export async function buildWebPages(db: Db, now: Date, opts: { customerPages?: boolean; keepDays?: number } = {}): Promise<CloudWebPages> {
  const since = new Date(now.getTime() - WEB_PAGES_DAYS * 86_400_000).toISOString();
  const { rows } = await db.query<{
    request_id: string; status: DraftStatus; created_at: Date | string; updated_at: Date | string; approved_at: Date | string | null; live_url: string | null;
    counts: Record<string, unknown> | null; events: Array<{ type?: unknown; at?: unknown }> | null; failure_stage: string | null; failure_code: string | null;
    customers: string[]; dispatches: string[] | null; newest: boolean;
    audience: "public" | "customer"; page_url: string | null; page_expires_at: Date | string | null; remove_at: Date | string | null; remove_keep_days: number | null;
    removed_at: Date | string | null;
    approve_requested_at: Date | string | null; approve_request_id: string | null; approve_request_done_at: Date | string | null; approve_request_error: string | null;
    auto_link_dispatch_id: string | null; auto_link_reason: string | null; auto_link_at: Date | string | null;
  }>(
    `SELECT d.request_id, d.status, d.created_at, d.updated_at, d.approved_at, d.live_url, d.counts, d.events, d.failure_stage, d.failure_code,
            d.audience, d.page_url, d.page_expires_at, d.remove_at, d.remove_keep_days, d.removed_at,
            d.approve_requested_at, d.approve_request_id, d.approve_request_done_at, d.approve_request_error,
            d.auto_link_dispatch_id, d.auto_link_reason, d.auto_link_at,
            array_agg(l.customer_id ORDER BY l.created_at, l.customer_id) AS customers,
            array_remove(array_agg(DISTINCT l.dispatch_id), NULL) AS dispatches,
            NOT ${NEWER_RELEASE_SQL} AS newest
       FROM crm_web_drafts d JOIN crm_web_draft_links l ON l.request_id = d.request_id
      WHERE (d.audience = 'customer' AND d.status = 'released' AND d.removed_at IS NULL
             AND coalesce(d.page_expires_at, d.approved_at + make_interval(days => $3)) > $4::timestamptz)
         OR d.request_id IN (SELECT n.request_id FROM crm_web_drafts n
                              WHERE n.created_at >= $1 AND EXISTS (SELECT 1 FROM crm_web_draft_links k WHERE k.request_id = n.request_id)
                              ORDER BY n.created_at DESC, n.request_id LIMIT $2)
      GROUP BY d.request_id
      ORDER BY d.created_at DESC, d.request_id`,
    // a released customer page still on the web (not taken down, not past STUDIO's expiry - customerPageGone's rule)
    // stays listed after the 30 days: it lives until the deal's end + keep days or STUDIO's retention (kit 0.12.4 review);
    // and it is never cut by MAX_WEB_PAGES, which counts the 30 days' newest only (kit 0.12.4 second review) - a busy
    // month of requests would otherwise drop the older pages the VM still takes T11 links for
    [since, MAX_WEB_PAGES, WEB_PAGE_DAYS, now.toISOString()],
  );
  const ids = rows.map((r) => r.request_id);
  const { rows: sent } = ids.length
    ? await db.query<{ request_id: string; customer_id: string }>(
        `SELECT DISTINCT data->'web_page'->>'request_id' AS request_id, data->'recipient_ids'->>0 AS customer_id FROM crm_dispatches
          WHERE send_state = 'sent' AND data->'web_page'->>'request_id' = ANY($1::text[]) ORDER BY 1, 2`,
        [ids],
      )
    : { rows: [] };
  const sentTo = new Map<string, string[]>();
  for (const s of sent) sentTo.set(s.request_id, [...(sentTo.get(s.request_id) ?? []), s.customer_id]);
  // kit 0.12.11: the T11 drafts of the pages waiting in 발송 승인, by customer (the screen's [링크 보내기] makes no second one)
  const { rows: waiting } = ids.length
    ? await db.query<{ request_id: string; customer_id: string }>(
        `SELECT DISTINCT data->'web_page'->>'request_id' AS request_id, data->'recipient_ids'->>0 AS customer_id FROM crm_dispatches
          WHERE status = 'pending_approval' AND data->'web_page'->>'request_id' = ANY($1::text[]) ORDER BY 1, 2`,
        [ids],
      )
    : { rows: [] };
  const pendingFor = new Map<string, string[]>();
  for (const w of waiting) if (w.customer_id) pendingFor.set(w.request_id, [...(pendingFor.get(w.request_id) ?? []), w.customer_id]);
  // kit 0.12.11: the dedicated address's [사진 페이지 승인] - customer pages on, and what g9-crm-studio last said of the key
  const key = await readStudioKeyStatus(db);
  const approveOff = opts.customerPages !== true ? CUSTOMER_PAGES_APPROVE_OFF : studioApproveOff(key, now);
  // the drafts STUDIO is on - any request, an admin one too - by the admin page's rule (inProgressAt): each may be a build
  // ahead of a started one in STUDIO's one-at-a-time queue (studioQuietLimitMs)
  const { rows: busy } = await db.query<{ request_id: string; status: DraftStatus; updated_at: Date | string }>(
    `SELECT request_id, status, updated_at FROM crm_web_drafts WHERE status IN ('started', 'data_received') AND updated_at > $1::timestamptz - make_interval(secs => $2)`,
    [now.toISOString(), OPEN_BUILD_MS / 1000],
  );
  const building = new Set(busy.filter((b) => inProgressAt({ status: b.status, updated_at: iso(b.updated_at)! }, now)).map((b) => b.request_id));
  return {
    v: 1,
    generated_at: now.toISOString(),
    customer_pages: opts.customerPages === true,
    ...(opts.keepDays !== undefined ? { keep_days: opts.keepDays } : {}),
    studio_approve: { available: approveOff === null, off: approveOff, key: key?.state ?? null },
    pages: rows.map((r) => {
      const c = r.counts ?? {};
      const received = c.received && typeof c.received === "object" ? (c.received as Record<string, unknown>) : {};
      const dropped = c.photosDropped && typeof c.photosDropped === "object" ? (c.photosDropped as Record<string, unknown>) : null;
      const released = r.status === "released" && !!r.live_url;
      const approvedAt = iso(r.approved_at);
      const customer = r.audience === "customer";
      // a customer page (kit 0.12.4) by its own rule (messages/gates.ts pageLink): taken down or due, then STUDIO's expiry
      const gone = customer && released ? customerPageGone({ removed_at: iso(r.removed_at), remove_at: iso(r.remove_at), page_expires_at: iso(r.page_expires_at), approved_at: approvedAt }, now) : null;
      const unsendable: CloudWebPage["unsendable"] = !released
        ? null
        : gone === "removed" || gone === "remove_due"
          ? gone
          : !pagePhotos(c)
            ? "no_photos"
            : gone === "expired"
              ? "expired"
              : customer
                ? null
                : !r.newest
                  ? "newer"
                  : approvedAt === null || now.getTime() - Date.parse(approvedAt) > WEB_PAGE_DAYS * 86_400_000
                    ? "old"
                    : null;
      const updatedAt = iso(r.updated_at)!;
      const limit = studioQuietLimitMs(r.status, building.size - (building.has(r.request_id) ? 1 : 0));
      return {
        request_id: r.request_id,
        status: r.status,
        created_at: iso(r.created_at)!,
        updated_at: updatedAt,
        steps: steps(r.events),
        quiet_after: limit === null ? null : new Date(Date.parse(updatedAt) + limit).toISOString(),
        dispatches: [...(r.dispatches ?? [])].sort(),
        released_at: released ? approvedAt : null,
        live_url: released ? r.live_url : null,
        vehicles: count(c.vehicles) ?? count(received.vehicles),
        photos: count(c.photos) ?? count(received.photos),
        dropped: dropped ? (count(dropped.plateMasking) ?? 0) + (count(dropped.missing) ?? 0) : null,
        failure: r.status === "failed" && r.failure_stage && r.failure_code ? { stage: r.failure_stage, code: r.failure_code } : null,
        customers: [...new Set(r.customers)],
        sent_to: sentTo.get(r.request_id) ?? [],
        sendable: released && unsendable === null,
        unsendable,
        audience: customer ? "customer" : "public",
        // a customer page's own address: the web's answer once released, draft.ready's pageUrl before
        page_url: customer ? (released ? r.live_url : r.page_url) : null,
        expires_at: customer ? iso(r.page_expires_at) : null,
        remove_at: customer ? iso(r.remove_at) : null,
        keep_days: customer && r.remove_at !== null && r.remove_keep_days !== null ? Number(r.remove_keep_days) : null,
        removed_at: customer ? iso(r.removed_at) : null,
        approve_requested_at: r.approve_request_id && r.approve_request_done_at === null ? iso(r.approve_requested_at) : null,
        approve_error: (r.status === "ready" || r.status === "approve_failed") && r.approve_request_done_at !== null ? r.approve_request_error : null,
        auto_link: r.auto_link_at === null ? null : { state: r.auto_link_dispatch_id ? "drafted" : "skipped", reason: r.auto_link_dispatch_id ? null : r.auto_link_reason },
        link_pending: [...new Set(pendingFor.get(r.request_id) ?? [])].sort(),
      };
    }),
  };
}
