/**
 * The collector's thumbnails over X5 (kit 0.12.4, collector v7.12.18 - the same service, port and ID token as POST
 * /x5/lots, docs/AAA_X5_HTTP.md), for the thumbnail step of the screen's [사진 페이지 요청] (cloud/thumbs.ts):
 *
 *   GET /x5/thumbs?lot_key=…        200 {lot_key, photos: <list count>, thumbs: [NN…] (kept copies), extracted: [NN…]
 *                                       (extracted originals)} · 404 {error: "not_found", reason: "unknown_lot"}
 *   GET /x5/thumb?lot_key=…&seq=NN  200 image/jpeg (≤ 512 KB, longest side ≤ 1280 px, cache-control no-store) - from
 *                                   the kept copy, else the extracted original made smaller
 *                                   404 {error: "not_found", reason: expired | pending | no_such_photo | unknown_lot |
 *                                   unreadable, photos?, reextract?}
 *                                   400 {error: "bad_request"} · 401 · 403 · 429 · 502 bucket_unavailable · 503 as /x5/lots
 * (collector docs/AAA_X5_THUMB.md, v7.12.18 4ad48a2). A collector before v7.12.18 answers /x5/thumb with a plain 404
 * {error: "not_found"} (no reason): that is "not_supported", never a missing photo.
 *
 * Each answer is a result, never an exception: ok with the photo numbers or the JPEG bytes, or the kind of failure.
 * A photo is taken only as 200 image/jpeg starting FF D8 FF, at most 600 KB (counted while it streams in). A 404 that is
 * not the not_found shape - and any 404 of /x5/thumbs - is "not_supported": a collector before v7.12.18. Requests share
 * x5Request (client.ts): a network error or 5xx once more, a 401 once more with a fresh token, a 429 waited for 1 s up
 * to three times, CRM_X5_TIMEOUT_SECONDS per attempt. "auth" is X5's own 401 only: the VM failing to get its ID token
 * from the metadata server (X5Error TOKEN - a local hiccup the next photo's request gets past) is "network". Lot keys,
 * addresses and tokens are never logged or put into a result; there is nothing to log here.
 */
import type { TokenProvider } from "../cloud/gcs.js";
import { isLotKey, isPhotoSeq } from "../studio/contract.js";
import { x5Request } from "./client.js";

export const X5_THUMBS_PATH = "/x5/thumbs";
export const X5_THUMB_PATH = "/x5/thumb";
/** A thumbnail is refused above this size (the collector sends at most 512 KB). */
export const MAX_THUMB_BYTES = 600 * 1024;
/** GET /x5/thumbs answers are small (≤ 999 numbers). */
const MAX_LIST_BYTES = 64 * 1024;
/** 429: wait 1 s, at most three times. */
const BUSY_RETRIES = 3;

/** Why a thumbnail or a list did not come. */
export const THUMB_FAILURES = ["expired", "pending", "no_such_photo", "unknown_lot", "unreadable", "not_supported", "bad", "auth", "forbidden", "busy", "network"] as const;
export type ThumbFailure = (typeof THUMB_FAILURES)[number];

/**
 * A lot's photos now: the numbers /x5/thumb can serve (kept copies and extracted originals), the list count and - kit
 * 0.12.8, a search hit's photo reference (cloud/hit-photos.ts) - how many are kept and extracted (absent from a stand-in).
 */
export type ThumbList = { ok: true; seqs: number[]; photos: number | null; where: "thumbs" | "photos" | null; kept?: number; extracted?: number } | { ok: false; kind: ThumbFailure };
export type ThumbPhoto = { ok: true; bytes: Buffer } | { ok: false; kind: ThumbFailure };

/** What the fetcher needs (tests pass a stand-in). */
export interface ThumbSource {
  /** GET /x5/thumbs: the photo numbers the thumbs store holds for a lot now. */
  list(lotKey: string): Promise<ThumbList>;
  /** GET /x5/thumb: one thumbnail. */
  photo(lotKey: string, seq: number): Promise<ThumbPhoto>;
}

export interface HttpThumbSourceOptions {
  /** CRM_X5_URL (no path). */
  baseUrl: string;
  tokens: TokenProvider;
  fetch?: typeof fetch;
  /** Per attempt (default 5 s; CRM_X5_TIMEOUT_SECONDS). */
  timeoutMs?: number;
  /** Wait before the one retry of a network error or a 5xx (default 300 ms). */
  retryDelayMs?: number;
  /** Wait after a 429 (default 1 s). */
  busyDelayMs?: number;
}

const NOT_FOUND_REASONS = ["expired", "pending", "no_such_photo", "unknown_lot", "unreadable"] as const;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The body as bytes, or null when it is larger than `max` (stops reading as soon as it is). */
async function readCapped(res: Response, max: number): Promise<Buffer | null> {
  const declared = Number(res.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > max) {
    await res.body?.cancel().catch(() => {});
    return null;
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = res.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

/** A small JSON body; null when it is not JSON, too large or did not come in whole (never throws). */
async function readJson(res: Response, max: number): Promise<unknown> {
  try {
    const body = await readCapped(res, max);
    return body === null ? null : (JSON.parse(body.toString("utf8")) as unknown);
  } catch {
    return null;
  }
}

/** A failure status as its kind (after x5Request's retries). */
function statusKind(status: number): ThumbFailure {
  if (status === 401) return "auth";
  if (status === 403) return "forbidden";
  if (status === 429) return "busy";
  if (status >= 500) return "network";
  return "bad";
}

export class HttpThumbSource implements ThumbSource {
  private readonly base: string;

  constructor(private readonly opts: HttpThumbSourceOptions) {
    this.base = opts.baseUrl.replace(/\/+$/u, "");
  }

  private async get(path: string, query: Record<string, string>, accept: string): Promise<Response | ThumbFailure> {
    try {
      return await x5Request({ ...this.opts, busyRetries: BUSY_RETRIES, busyDelayMs: this.opts.busyDelayMs ?? 1_000 }, `${this.base}${path}?${new URLSearchParams(query)}`, {
        method: "GET",
        headers: { accept },
      });
    } catch {
      // no answer from X5 - a dropped connection, a timeout, or the metadata server not giving the ID token (X5Error
      // TOKEN): out of reach for now, not X5 refusing this VM (that is its 401, statusKind "auth")
      return "network";
    }
  }

  async list(lotKey: string): Promise<ThumbList> {
    if (!isLotKey(lotKey)) return { ok: false, kind: "bad" };
    const res = await this.get(X5_THUMBS_PATH, { lot_key: lotKey }, "application/json");
    if (typeof res === "string") return { ok: false, kind: res };
    if (res.status === 404) {
      // v7.12.18 answers a lot it does not know with not_found unknown_lot; a collector before it has no /x5/thumbs at all
      const json = await readJson(res, MAX_LIST_BYTES);
      return { ok: false, kind: isObj(json) && json.error === "not_found" && json.reason === "unknown_lot" ? "unknown_lot" : "not_supported" };
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return { ok: false, kind: statusKind(res.status) };
    }
    const json = await readJson(res, MAX_LIST_BYTES);
    if (!isObj(json) || json.lot_key !== lotKey) return { ok: false, kind: "bad" };
    // the numbers /x5/thumb can serve: the kept copies, else the extracted originals (made smaller)
    const nums = (v: unknown): number[] | null => (v === undefined ? [] : Array.isArray(v) && v.every(isPhotoSeq) ? (v as number[]) : null);
    const thumbs = nums(json.thumbs);
    const extracted = nums(json.extracted);
    if (!thumbs || !extracted) return { ok: false, kind: "bad" };
    const seqs = [...new Set([...thumbs, ...extracted])].sort((a, b) => a - b);
    const photos = Number.isInteger(json.photos) && (json.photos as number) >= 0 ? (json.photos as number) : null;
    const where = thumbs.length ? "thumbs" : extracted.length ? "photos" : null;
    return { ok: true, seqs, photos, where, kept: new Set(thumbs).size, extracted: new Set(extracted).size };
  }

  async photo(lotKey: string, seq: number): Promise<ThumbPhoto> {
    if (!isLotKey(lotKey) || !isPhotoSeq(seq)) return { ok: false, kind: "bad" };
    const res = await this.get(X5_THUMB_PATH, { lot_key: lotKey, seq: String(seq) }, "image/jpeg");
    if (typeof res === "string") return { ok: false, kind: res };
    if (res.status === 404) {
      // the not_found shape names why; any other 404 (no such route) is a collector without thumbnails
      const json = await readJson(res, MAX_LIST_BYTES);
      const reason = isObj(json) && json.error === "not_found" ? json.reason : null;
      return { ok: false, kind: (NOT_FOUND_REASONS as readonly unknown[]).includes(reason) ? (reason as ThumbFailure) : "not_supported" };
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return { ok: false, kind: statusKind(res.status) };
    }
    const type = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    if (type !== "image/jpeg") {
      await res.body?.cancel().catch(() => {});
      return { ok: false, kind: "bad" };
    }
    let bytes: Buffer | null;
    try {
      bytes = await readCapped(res, MAX_THUMB_BYTES);
    } catch {
      return { ok: false, kind: "network" };
    }
    if (!bytes || bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return { ok: false, kind: "bad" };
    return { ok: true, bytes };
  }
}
