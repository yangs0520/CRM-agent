/**
 * Screen copies of customers' images (kit 0.12.11 ②, owner 2026-10-26 "고객이 송부한 사진 이미지 또는 문자 이미지 CRM 대화창
 * 확인 불가" → "눌러서 보기 · 14일"): one small JSON object per image in the CRM bucket, read only when a person presses
 * [사진 보기] on a message bubble (Apps Script getMediaPreview, the web API's media-preview - approvers and staff, never
 * the viewer role) and drawn there only as a data: URL of checked base64.
 *
 *   previews/<message_id>/<idx>.json   {"v": 1, "message_id", "idx", "mime", "w", "h", "data": <base64>}
 *
 * message_id is the message log's id (M- and 16 hex digits), idx the attachment's index in crm_messages.media (0-9);
 * mime is image/jpeg, image/png or image/webp - by the bytes' own first bytes, never as declared; w and h the pixels
 * when known (null otherwise); the raw image at most PREVIEW_MAX_BYTES. Written once (ifGenerationMatch 0) by the
 * channel's worker (telegram/inbound.ts) for customers' messages only - the company's own attachments stay metadata
 * only - recorded in crm_message_previews (storage/previews.ts), and gone after PREVIEW_DAYS: the bucket's lifecycle
 * rule (cloud/bootstrap.sh, age 14 on previews/) and the worker's hourly prune of rows and objects. The originals
 * (media/telegram/) are not touched. No image library: the bytes are copied as they came, the size read from the
 * header - and (kit 0.12.11 review) only when the header gives one of at most PREVIEW_MAX_EDGE on each side and
 * PREVIEW_MAX_PIXELS in all: a browser decodes what the header declares, and a lossless WebP of a few KB can declare
 * 16384 × 16384 (about 1 GB once decoded). Images never go to Claude and nothing of them is logged.
 */

/** The bucket prefix of the screen copies. */
export const PREVIEW_PREFIX = "previews/";
/** Days a screen copy is kept (the messages.json window). */
export const PREVIEW_DAYS = 14;
/** The largest raw image a screen copy holds (its base64 stays under the screen's THUMB_DATA_MAX of 900,000 characters). */
export const PREVIEW_MAX_BYTES = 600_000;
/** The highest attachment index a copy is named by. */
export const PREVIEW_IDX_MAX = 9;
/** The largest picture a screen copy may declare in its header (kit 0.12.11 review): each side, and in all. */
export const PREVIEW_MAX_EDGE = 8000;
export const PREVIEW_MAX_PIXELS = 25_000_000;
/** The image types a screen copy may be (the screen checks each by its first base64 characters). */
export const PREVIEW_MIMES: readonly string[] = ["image/jpeg", "image/png", "image/webp"];
/** The message log's ids (storage/messages.ts newMessageId). */
export const MESSAGE_ID_RE = /^M-[0-9a-f]{16}$/u;
/** The web API's answer to the viewer role (the Apps Script screen has none: it is deployed for its owner only). */
export const PREVIEW_VIEWER_REFUSED = "보기 전용 계정은 고객이 보낸 사진을 볼 수 없습니다";

export interface PreviewDoc {
  v: 1;
  message_id: string;
  idx: number;
  mime: string;
  w: number | null;
  h: number | null;
  data: string;
}

/** An attachment index a copy can be named by (an integer 0-9). */
export const isPreviewIdx = (idx: unknown): idx is number => typeof idx === "number" && Number.isInteger(idx) && idx >= 0 && idx <= PREVIEW_IDX_MAX;

/** previews/<message_id>/<idx>.json; RangeError for anything but a message id and an index 0-9. */
export function previewObjectName(messageId: string, idx: number): string {
  if (!MESSAGE_ID_RE.test(messageId) || !isPreviewIdx(idx)) throw new RangeError("preview name: not a message id and an index 0-9");
  return `${PREVIEW_PREFIX}${messageId}/${idx}.json`;
}

const startsWith = (b: Uint8Array, bytes: readonly number[], at = 0): boolean => bytes.every((x, i) => b[at + i] === x);
const ascii = (s: string): number[] => Array.from(s, (ch) => ch.charCodeAt(0));

/** The image type the bytes are by their first bytes (JPEG FF D8 FF, PNG's signature, RIFF … WEBP); null for anything else. */
export function previewMime(b: Uint8Array): string | null {
  if (startsWith(b, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith(b, ascii("RIFF")) && startsWith(b, ascii("WEBP"), 8)) return "image/webp";
  return null;
}

const u16be = (b: Uint8Array, i: number) => (b[i]! << 8) | b[i + 1]!;
const u16le = (b: Uint8Array, i: number) => b[i]! | (b[i + 1]! << 8);
const u24le = (b: Uint8Array, i: number) => b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16);
const u32be = (b: Uint8Array, i: number) => ((b[i]! << 24) >>> 0) + ((b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!);
const sane = (w: number, h: number) => (w > 0 && h > 0 && w <= 65_535 && h <= 65_535 ? { w, h } : null);

/**
 * The pixels of an image from its header - PNG's IHDR, a JPEG's first SOF marker, WebP's VP8 / VP8L / VP8X chunk; null
 * when the header is not one of those or is cut short (the copy then carries no size).
 */
export function imageSize(b: Uint8Array): { w: number; h: number } | null {
  const mime = previewMime(b);
  if (mime === "image/png") return b.length >= 24 && startsWith(b, ascii("IHDR"), 12) ? sane(u32be(b, 16), u32be(b, 20)) : null;
  if (mime === "image/webp") {
    if (b.length < 30) return null;
    if (startsWith(b, ascii("VP8X"), 12)) return sane(u24le(b, 24) + 1, u24le(b, 27) + 1);
    if (startsWith(b, ascii("VP8L"), 12)) {
      if (b[20] !== 0x2f) return null;
      const bits = b[21]! | (b[22]! << 8) | (b[23]! << 16) | (b[24]! << 24);
      return sane((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
    }
    if (startsWith(b, ascii("VP8 "), 12)) return startsWith(b, [0x9d, 0x01, 0x2a], 23) ? sane(u16le(b, 26) & 0x3fff, u16le(b, 28) & 0x3fff) : null;
    return null;
  }
  if (mime !== "image/jpeg") return null;
  // markers after SOI: each FF xx with a 2-byte length (SOI, EOI, RSTn and TEM have none); SOF0-SOF15 but DHT, JPG, DAC
  let i = 2;
  while (i + 3 < b.length) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1]!;
    if (marker === 0xff) {
      i += 1;
      continue;
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    const len = u16be(b, i + 2);
    if (len < 2) return null;
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return i + 8 < b.length ? sane(u16be(b, i + 7), u16be(b, i + 5)) : null;
    if (marker === 0xd9 || marker === 0xda) return null;
    i += 2 + len;
  }
  return null;
}

/**
 * Whether the bytes can be a screen copy as they are: a JPEG, PNG or WebP of 1 to PREVIEW_MAX_BYTES bytes whose header
 * gives its size, at most PREVIEW_MAX_EDGE on each side and PREVIEW_MAX_PIXELS in all (kit 0.12.11 review - one the
 * header does not size, or sizes larger, is never copied: the worker falls back to a smaller size or none).
 */
export function previewFits(bytes: Uint8Array): boolean {
  if (!previewMime(bytes) || bytes.length === 0 || bytes.length > PREVIEW_MAX_BYTES) return false;
  const px = imageSize(bytes);
  return !!px && px.w <= PREVIEW_MAX_EDGE && px.h <= PREVIEW_MAX_EDGE && px.w * px.h <= PREVIEW_MAX_PIXELS;
}

/**
 * The screen copy of an image, or null when the bytes do not previewFits (no JPEG, PNG or WebP, over PREVIEW_MAX_BYTES,
 * no size in the header or a picture over the limits). The size is the one given (Telegram's photo size) else what the
 * header says.
 */
export function previewDoc(messageId: string, idx: number, bytes: Uint8Array, size: { w: number; h: number } | null = null): PreviewDoc | null {
  const mime = previewMime(bytes);
  if (!mime || !previewFits(bytes)) return null;
  const px = size ?? imageSize(bytes);
  previewObjectName(messageId, idx);
  return { v: 1, message_id: messageId, idx, mime, w: px?.w ?? null, h: px?.h ?? null, data: Buffer.from(bytes).toString("base64") };
}
