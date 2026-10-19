/**
 * state/photo_info.json (kit 0.12.3): the photo info step of the screen's [사진 페이지 요청] - the STUDIO_PHOTOS
 * requests of the last hour (newest first, at most 50) and what the collector answered (photos.ready, studio/contract.ts
 * PhotoVehicle): per vehicle the auction house, its lots, the auction photos (listed · extracted and when), G9's own
 * photos, how many a page could take (masking required or not) and why it cannot go (a short token). `available` says
 * whether this VM can ask at all (a /studio flow with a publisher), `off` why not (the VM's own words, e.g. sending
 * switched off with CRM_STUDIO_ENABLED=0 or no MQ settings). VIS, counts, flags, days and tokens only - no photo
 * address, object name, plate number or full VIN (the answer carries none: parseCrmInbound keeps nothing else).
 */
import type { PhotoVehicle } from "../studio/contract.js";
import type { Db } from "../storage/db.js";
import { PhotoInfoRepository } from "../storage/photo-info.js";

/** Requests of this many minutes are listed. */
export const PHOTO_INFO_MINUTES = 60;
export const PHOTO_INFO_LIMIT = 50;

export interface CloudPhotoRequest {
  /** The screen's request id (requests/<id>.json) - the screen finds its dialog's row by it. */
  request: string;
  customer_id: string;
  dispatch_id: string | null;
  vis: string[];
  requested_at: string;
  /** photos.info was confirmed by the broker. */
  sent: boolean;
  /** Why it was not (short Korean), else null. */
  error: string | null;
  /** When photos.ready came in; null = no answer yet. */
  answered_at: string | null;
  /** The answer's vehicles (only the VIS asked for); [] before the answer. */
  vehicles: PhotoVehicle[];
  /** VIS the collector has no data for; [] before the answer. */
  missing: string[];
}

export interface CloudPhotoInfo {
  v: 1;
  generated_at: string;
  /** The bridge has a /studio flow with a publisher: STUDIO_PHOTOS can be asked. */
  available: boolean;
  /** Why it cannot (short Korean, the refusal STUDIO_PHOTOS would get); null while available. */
  off: string | null;
  requests: CloudPhotoRequest[];
}

export async function buildPhotoInfo(db: Db, now: Date, opts: { available: boolean; off?: string | null }): Promise<CloudPhotoInfo> {
  const since = new Date(now.getTime() - PHOTO_INFO_MINUTES * 60_000).toISOString();
  const rows = await new PhotoInfoRepository(db).recent(since, PHOTO_INFO_LIMIT);
  return {
    v: 1,
    generated_at: now.toISOString(),
    available: opts.available,
    off: opts.available ? null : opts.off ?? null,
    requests: rows.map((r) => ({
      request: r.screen_request,
      customer_id: r.customer_id,
      dispatch_id: r.dispatch_id,
      vis: r.vis,
      requested_at: r.requested_at,
      sent: r.sent_at !== null,
      error: r.sent_at !== null ? null : r.send_error,
      answered_at: r.answered_at,
      // field by field, in the contract's order (jsonb keeps its own key order)
      vehicles: (r.answer?.vehicles ?? []).map((v) => ({
        stockId: v.stockId,
        site: v.site,
        lots: v.lots,
        auction: v.auction ? { sourcePhotos: v.auction.sourcePhotos, extracted: v.auction.extracted, extractedPhotos: v.auction.extractedPhotos, extractedOn: v.auction.extractedOn } : null,
        g9: v.g9 ? { photos: v.g9.photos, masked: v.g9.masked, cover: v.g9.cover } : null,
        usable: v.usable ? { required: v.usable.required, notRequired: v.usable.notRequired } : null,
        excluded: v.excluded,
      })),
      missing: r.answer?.missing ?? [],
    })),
  };
}
