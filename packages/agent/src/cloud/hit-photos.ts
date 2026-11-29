/**
 * The photo reference of a search hit (kit 0.12.8 - owner ⑥ "AAA 반환 값 > 출품 차량 사진 참조 정보 확인 불가"). No AAA
 * search answer carries photos, by contract (D14 4.2: X3, X5 /x5/lots and the norm/ dashboard have no photo field, and
 * the CRM drops what a sender adds), so the VM asks the collector's X5 GET /x5/thumbs (x5/thumbs.ts) by each shown hit's
 * lot key when a person runs a search - 임의 검색 (INQUIRY_TEST) and 고객 요청 [탐색] (INQUIRY_SEARCH), never the hourly
 * dry runs of real inquiries - and keeps a snapshot with the search:
 *
 *   ok           photos kept (the collector's thumbs, until the day after the auction) or extracted
 *   pending      listed photos, none kept yet (the auction is today or later - kept around it)
 *   expired      listed photos, none kept or extracted, the auction before yesterday (thumbs deleted at D+2)
 *   none         the collector lists no photo of the lot
 *   unknown_lot  the collector does not know the lot
 *   unsupported  a collector before v7.12.18 (no /x5/thumbs)
 *   off          no X5 connection on this VM (CRM_X5_URL) or CRM_THUMBS=off - not asked
 *   error        X5 refused or out of reach, a bad answer, or the search's time for photos ran out
 *
 * Counts and the state only - never a lot key, a photo number or an address. VIN-less lots (KOLON) and the norm/
 * stand-in's hits are asked like any other: the lot key is enough. At most HIT_PHOTO_CONCURRENCY at a time, 20 a second,
 * all within HIT_PHOTO_BUDGET_MS. X5 out of reach a few times in a row stops the asking (the rest 'error'), and so does
 * an answer about the collector as a whole - X5 refusing this VM (401 · 403: the rest 'error') or a collector before
 * v7.12.18 (the rest 'unsupported') - as the thumbnail fetcher stops; the search is answered either way.
 */
import { kstDate } from "../listing.js";
import type { ThumbList, ThumbSource } from "../x5/thumbs.js";

export const HIT_PHOTO_STATES = ["ok", "pending", "expired", "none", "unknown_lot", "unsupported", "off", "error"] as const;
export type HitPhotoState = (typeof HIT_PHOTO_STATES)[number];

/** A hit's photos when the search was made: the collector's list count (null = unknown), kept and extracted, the state. */
export interface HitPhotos {
  count: number | null;
  kept: number;
  extracted: number;
  state: HitPhotoState;
  /** When X5 was asked (ISO). */
  at: string;
}

export const HIT_PHOTO_CONCURRENCY = 3;
export const HIT_PHOTO_RATE_PER_SECOND = 20;
/** Every lookup of one search ends within this; the ones left are 'error'. */
export const HIT_PHOTO_BUDGET_MS = 15_000;
/** X5 out of reach this many times in a row: the rest are not asked. */
const DOWN_RUN = 3;

export interface HitPhotoOptions {
  concurrency?: number;
  ratePerSecond?: number;
  budgetMs?: number;
}

const blank = (state: HitPhotoState, at: string): HitPhotos => ({ count: null, kept: 0, extracted: 0, state, at });

/** One /x5/thumbs answer as a snapshot; `auctionDate` (KST) tells expired from pending when nothing is kept. */
export function hitPhotoOf(l: ThumbList, auctionDate: string | null, now: Date): HitPhotos {
  const at = now.toISOString();
  if (!l.ok) return blank(l.kind === "unknown_lot" ? "unknown_lot" : l.kind === "not_supported" ? "unsupported" : "error", at);
  const kept = l.kept ?? (l.where === "thumbs" ? l.seqs.length : 0);
  const extracted = l.extracted ?? (l.where === "photos" ? l.seqs.length : 0);
  const base = { count: l.photos, kept, extracted, at };
  if (kept || extracted) return { ...base, state: "ok" };
  if (!l.photos) return { ...base, state: "none" };
  // the collector's own rule (/x5/thumb 404 reason): expired once the auction day is before yesterday (KST)
  const yesterday = kstDate(now.getTime() - 86_400_000);
  return { ...base, state: auctionDate && auctionDate < yesterday ? "expired" : "pending" };
}

/** A stored snapshot read back (the screen gets it as stored); null when it is not one. */
export function parseHitPhotos(v: unknown): HitPhotos | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const n = (x: unknown): x is number => Number.isInteger(x) && (x as number) >= 0;
  if (!(HIT_PHOTO_STATES as readonly unknown[]).includes(o.state) || !n(o.kept) || !n(o.extracted) || !(o.count === null || n(o.count)) || typeof o.at !== "string") return null;
  return { count: o.count as number | null, kept: o.kept, extracted: o.extracted, state: o.state as HitPhotoState, at: o.at };
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * The photo reference of each lot (lot key -> snapshot; a key given twice is asked once). Without a source every lot is
 * 'off'. Never throws: a failing lookup is that lot's 'error'.
 */
export async function hitPhotos(source: ThumbSource | null, lots: ReadonlyArray<{ lot_key: string; auction_date: string | null }>, now: Date, opts: HitPhotoOptions = {}): Promise<Map<string, HitPhotos>> {
  const at = now.toISOString();
  const todo = [...new Map(lots.map((l) => [l.lot_key, l.auction_date])).entries()];
  const out = new Map<string, HitPhotos>();
  if (!source) {
    for (const [key] of todo) out.set(key, blank("off", at));
    return out;
  }
  const deadline = Date.now() + (opts.budgetMs ?? HIT_PHOTO_BUDGET_MS);
  const gap = 1000 / Math.max(1, opts.ratePerSecond ?? HIT_PHOTO_RATE_PER_SECOND);
  let next = 0;
  let nextStart = 0;
  let down = 0;
  /** An answer about the collector itself: the lots not yet asked get its state without asking. */
  let stop: HitPhotoState | null = null;
  const ask = async (key: string): Promise<ThumbList> => {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<ThumbList>((resolve) => {
      timer = setTimeout(() => resolve({ ok: false, kind: "network" }), Math.max(0, deadline - Date.now()));
    });
    try {
      return await Promise.race([source.list(key).catch((): ThumbList => ({ ok: false, kind: "network" })), late]);
    } finally {
      clearTimeout(timer);
    }
  };
  const worker = async () => {
    while (next < todo.length) {
      const [key, date] = todo[next++]!;
      if (stop || Date.now() >= deadline || down >= DOWN_RUN) {
        out.set(key, blank(stop ?? "error", at));
        continue;
      }
      const wait = Math.max(0, nextStart - Date.now());
      nextStart = Math.max(Date.now(), nextStart) + gap;
      if (wait) await sleep(wait);
      // another worker's answer about the collector came while this one waited its turn
      if (stop) {
        out.set(key, blank(stop, at));
        continue;
      }
      const l = await ask(key);
      down = !l.ok && l.kind === "network" ? down + 1 : 0;
      if (!l.ok && (l.kind === "auth" || l.kind === "forbidden")) stop = "error";
      else if (!l.ok && l.kind === "not_supported") stop = "unsupported";
      out.set(key, hitPhotoOf(l, date, now));
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(1, opts.concurrency ?? HIT_PHOTO_CONCURRENCY), todo.length) }, worker));
  return out;
}
