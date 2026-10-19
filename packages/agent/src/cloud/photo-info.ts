/**
 * state/photo_info.json (kit 0.12.3): the photo info step of the screen's [사진 페이지 요청] - the STUDIO_PHOTOS
 * requests of the last hour (newest first, at most 50) and what the collector answered (photos.ready, studio/contract.ts
 * PhotoVehicle): per vehicle the auction house, its lots, the auction photos (listed · extracted and when), G9's own
 * photos, how many a page could take (masking required or not) and why it cannot go (a short token). `available` says
 * whether this VM can ask at all (a /studio flow with a publisher), `off` why not (the VM's own words, e.g. sending
 * switched off with CRM_STUDIO_ENABLED=0 or no MQ settings). VIS, counts, flags, days and tokens only - no photo
 * address, object name, plate number or full VIN (the answer carries none: parseCrmInbound keeps nothing else).
 *
 * Kit 0.12.4: `thumbs` {available, off} says whether this VM shows thumbnails (the fetcher in g9-crm-sync with an X5
 * connection - cloud/thumbs.ts); per request `thumbs_supported` (true: the collector serves them; false: it does not -
 * a collector before v7.12.18; null: not known - no answer yet, an answer without vehicles (every VIS missing) or an
 * error answer, `collector_error` its token), per vehicle `lots` - each lot the collector names for the car (its last 5
 * rounds, newest first) as its house and the photo count of the collector's thumbs store (0 once that store dropped
 * them at D+2 - the thumbnail fetcher then asks X5 for the extracted originals); never the lot key or photo numbers.
 *
 * state/photo_picks.json (kit 0.12.4): the STUDIO_PICKS of the last 7 days (newest first, at most 50) - whether
 * photos.extract went, the collector's photos.extracted per vehicle (how many of the picked photos it saved) and whether
 * a page request used the pick. The thumbnail job and idx of each picked photo (or `all`: every photo of the car's
 * newest lot), never a lot key or a photo number.
 */
import { siteOfLotKey, type PhotoSite, type PhotoVehicle } from "../studio/contract.js";
import type { Db } from "../storage/db.js";
import { PhotoInfoRepository } from "../storage/photo-info.js";
import { PhotoPickRepository } from "../storage/photo-picks.js";

/** Requests of this many minutes are listed. */
export const PHOTO_INFO_MINUTES = 60;
export const PHOTO_INFO_LIMIT = 50;
/** photo_picks.json lists the picks of this many days, at most PHOTO_PICKS_LIMIT. */
export const PHOTO_PICKS_DAYS = 7;
export const PHOTO_PICKS_LIMIT = 50;

/** A photos.ready vehicle as photo_info.json shows it: `lots` its lots with thumbnails (kit 0.12.4; [] when none). */
export type CloudPhotoVehicle = Omit<PhotoVehicle, "lots" | "thumbs"> & { lots: Array<{ site: PhotoSite | null; photos: number }> };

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
  /**
   * Kit 0.12.4: true = the collector serves thumbnails and takes photos.extract (v7.12.18+); false = the answer's
   * vehicles say it does not (a collector before v7.12.18); null = not known (no answer yet, no vehicle in the answer -
   * see missing - or an error answer - see collector_error).
   */
  thumbs_supported: boolean | null;
  /** Kit 0.12.4: the collector's error token (bad-ref · internal · too-large · other); null = none. */
  collector_error: string | null;
  /** The answer's vehicles (only the VIS asked for); [] before the answer. */
  vehicles: CloudPhotoVehicle[];
  /** VIS the collector has no data for; [] before the answer. */
  missing: string[];
}

/** Whether this VM shows thumbnails (kit 0.12.4) and, when not, why (THUMBS_OFF). */
export interface CloudThumbsSwitch {
  available: boolean;
  off: string | null;
}

export interface CloudPhotoInfo {
  v: 1;
  generated_at: string;
  /** The bridge has a /studio flow with a publisher: STUDIO_PHOTOS can be asked. */
  available: boolean;
  /** Why it cannot (short Korean, the refusal STUDIO_PHOTOS would get); null while available. */
  off: string | null;
  /** Kit 0.12.4: STUDIO_THUMBS can be asked (the thumbnail fetcher runs). */
  thumbs: CloudThumbsSwitch;
  requests: CloudPhotoRequest[];
}

export async function buildPhotoInfo(db: Db, now: Date, opts: { available: boolean; off?: string | null; thumbs?: CloudThumbsSwitch }): Promise<CloudPhotoInfo> {
  const since = new Date(now.getTime() - PHOTO_INFO_MINUTES * 60_000).toISOString();
  const rows = await new PhotoInfoRepository(db).recent(since, PHOTO_INFO_LIMIT);
  const thumbs = opts.thumbs ?? { available: false, off: null };
  return {
    v: 1,
    generated_at: now.toISOString(),
    available: opts.available,
    off: opts.available ? null : opts.off ?? null,
    thumbs: { available: thumbs.available, off: thumbs.available ? null : thumbs.off },
    requests: rows.map((r) => ({
      request: r.screen_request,
      customer_id: r.customer_id,
      dispatch_id: r.dispatch_id,
      vis: r.vis,
      requested_at: r.requested_at,
      sent: r.sent_at !== null,
      error: r.sent_at !== null ? null : r.send_error,
      answered_at: r.answered_at,
      // an answer stored before kit 0.12.4 has no thumbsSupported: a collector without thumbnails (as latestThumbs)
      thumbs_supported: !r.answer ? null : r.answer.thumbsSupported === undefined ? false : r.answer.thumbsSupported,
      collector_error: r.answer?.error ?? null,
      // field by field, in the contract's order (jsonb keeps its own key order); the lots by house and count only
      vehicles: (r.answer?.vehicles ?? []).map((v) => ({
        stockId: v.stockId,
        site: v.site,
        lots: (v.thumbs ?? []).map((t) => ({ site: siteOfLotKey(t.lot_key), photos: t.seqs.length })),
        auction: v.auction ? { sourcePhotos: v.auction.sourcePhotos, extracted: v.auction.extracted, extractedPhotos: v.auction.extractedPhotos, extractedOn: v.auction.extractedOn } : null,
        g9: v.g9 ? { photos: v.g9.photos, masked: v.g9.masked, cover: v.g9.cover } : null,
        usable: v.usable ? { required: v.usable.required, notRequired: v.usable.notRequired } : null,
        excluded: v.excluded,
      })),
      missing: r.answer?.missing ?? [],
    })),
  };
}

/** One vehicle of a pick: its thumbnail job and the idx picked (page order), and what photos.extracted said of it. */
export interface CloudPickVehicle {
  vis: string;
  job: string;
  /** The idx picked in page order; [] when `all`. */
  idx: number[];
  /** Every photo of the car's newest lot was asked for (the screen's [원본 받기]), not picked ones. */
  all: boolean;
  /** How many photos were picked (idx.length); null when `all` (then the denominator is total). */
  picked: number | null;
  /**
   * The collector's photos.extracted: total = the lot's whole photo list on its side (not the photos asked for), saved
   * and failed (of the photos asked for); null before the answer (or when it left the car out).
   */
  total: number | null;
  extracted: number | null;
  failed: number | null;
}

export interface CloudPhotoPick {
  /** The STUDIO_PICKS screen request id - STUDIO_REQUEST names it as picks_request. */
  request: string;
  customer_id: string;
  dispatch_id: string | null;
  requested_at: string;
  /** photos.extract was confirmed by the broker. */
  sent: boolean;
  /** Why it was not (short Korean), else null. */
  error: string | null;
  /** When photos.extracted came in; null = no answer yet. */
  answered_at: string | null;
  /** The collector's error token (bad-ref · timeout · internal · other); null = none. */
  collector_error: string | null;
  /** A page request (STUDIO_REQUEST picks_request) used it. */
  used_at: string | null;
  vehicles: CloudPickVehicle[];
  /** VIS the collector had no data for; [] before the answer. */
  missing: string[];
}

export interface CloudPhotoPicks {
  v: 1;
  generated_at: string;
  /** STUDIO_PICKS can be asked (the /studio flow has a publisher - as photo_info.json available). */
  available: boolean;
  off: string | null;
  picks: CloudPhotoPick[];
}

export async function buildPhotoPicks(db: Db, now: Date, opts: { available: boolean; off?: string | null }): Promise<CloudPhotoPicks> {
  const since = new Date(now.getTime() - PHOTO_PICKS_DAYS * 86_400_000).toISOString();
  const rows = await new PhotoPickRepository(db).recent(since, PHOTO_PICKS_LIMIT);
  return {
    v: 1,
    generated_at: now.toISOString(),
    available: opts.available,
    off: opts.available ? null : opts.off ?? null,
    picks: rows.map((r) => ({
      request: r.screen_request,
      customer_id: r.customer_id,
      dispatch_id: r.dispatch_id,
      requested_at: r.requested_at,
      sent: r.sent_at !== null,
      error: r.sent_at !== null ? null : r.send_error,
      answered_at: r.answered_at,
      collector_error: r.answer?.error ?? null,
      used_at: r.used_at,
      vehicles: r.vehicles.map((v) => {
        const a = r.answer?.vehicles.find((x) => x.stockId === v.stockId);
        const all = v.all === true;
        return { vis: v.stockId, job: v.job, idx: all ? [] : [...v.idx], all, picked: all ? null : v.idx.length, total: a ? a.total : null, extracted: a ? a.extracted : null, failed: a ? a.failed : null };
      }),
      missing: r.answer?.missing ?? [],
    })),
  };
}
