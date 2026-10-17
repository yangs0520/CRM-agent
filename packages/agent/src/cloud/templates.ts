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
 */
import { readSeller } from "../erp/buyers.js";
import { NEWER_RELEASE_SQL, pagePhotos, WEB_PAGE_DAYS } from "../messages/gates.js";
import { erpCloseDate, TEMPLATE_LANGS, TemplateRepository, type TemplatePurpose, type TemplateVariable } from "../messages/templates.js";
import type { Db } from "../storage/db.js";
import type { DraftStatus } from "../storage/web-drafts.js";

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
export const MAX_WEB_PAGES = 200;

export interface CloudWebPage {
  request_id: string;
  /** crm_web_drafts.status: requested · started · data_received · ready · failed · approving · released · approve_failed · superseded. */
  status: DraftStatus;
  created_at: string;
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
   * more than 14 days ago.
   */
  unsendable: "no_photos" | "newer" | "old" | null;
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
  pages: CloudWebPage[];
}

const iso = (v: Date | string | null): string | null => (v === null ? null : new Date(v).toISOString());
const count = (v: unknown): number | null => (Number.isInteger(v) && (v as number) >= 0 ? (v as number) : null);

export async function buildWebPages(db: Db, now: Date, opts: { customerPages?: boolean } = {}): Promise<CloudWebPages> {
  const since = new Date(now.getTime() - WEB_PAGES_DAYS * 86_400_000).toISOString();
  const { rows } = await db.query<{
    request_id: string; status: DraftStatus; created_at: Date | string; approved_at: Date | string | null; live_url: string | null; counts: Record<string, unknown> | null;
    failure_stage: string | null; failure_code: string | null; customers: string[]; newest: boolean;
  }>(
    `SELECT d.request_id, d.status, d.created_at, d.approved_at, d.live_url, d.counts, d.failure_stage, d.failure_code,
            array_agg(l.customer_id ORDER BY l.created_at, l.customer_id) AS customers,
            NOT ${NEWER_RELEASE_SQL} AS newest
       FROM crm_web_drafts d JOIN crm_web_draft_links l ON l.request_id = d.request_id
      WHERE d.created_at >= $1
      GROUP BY d.request_id
      ORDER BY d.created_at DESC, d.request_id LIMIT $2`,
    [since, MAX_WEB_PAGES],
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
  return {
    v: 1,
    generated_at: now.toISOString(),
    customer_pages: opts.customerPages === true,
    pages: rows.map((r) => {
      const c = r.counts ?? {};
      const received = c.received && typeof c.received === "object" ? (c.received as Record<string, unknown>) : {};
      const dropped = c.photosDropped && typeof c.photosDropped === "object" ? (c.photosDropped as Record<string, unknown>) : null;
      const released = r.status === "released" && !!r.live_url;
      const approvedAt = iso(r.approved_at);
      const unsendable = !released
        ? null
        : !pagePhotos(c)
          ? ("no_photos" as const)
          : !r.newest
            ? ("newer" as const)
            : approvedAt === null || now.getTime() - Date.parse(approvedAt) > WEB_PAGE_DAYS * 86_400_000
              ? ("old" as const)
              : null;
      return {
        request_id: r.request_id,
        status: r.status,
        created_at: iso(r.created_at)!,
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
      };
    }),
  };
}
