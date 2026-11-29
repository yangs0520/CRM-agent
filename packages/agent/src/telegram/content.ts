/**
 * What the message log keeps of a Telegram message (kit 0.9.0, docs/TELEGRAM_CHANNEL_REVIEW.md §5): the type, the text or
 * caption, attachment metadata and the type's details - never a file's bytes, its file_id (that lives only in the
 * download queue crm_tg_media) or a download path (it carries the bot token).
 *
 *   text          text (a bot command at the start - /start, /stop - is still classified, never drafted)
 *   image         photo (the largest size; Telegram sends photos as JPEG)
 *   video         video, video_note; an animation is a video whose media kind is "gif"
 *   audio         audio; a voice note is audio with voice: true
 *   document      document (its file name kept)
 *   sticker       sticker - needs nothing from staff (done)
 *   location      location or venue: data.location {latitude, longitude, title?}; live-location edits replace it
 *   contacts      a shared contact card: data.shared_contacts [{name, phones}] (the vCard is never kept); the sender's
 *                 own card (contact.user_id = from.id) also gives `senderPhone` for a merge candidate (customers.ts)
 *   unsupported   poll, dice, game, story, anything else - done
 *
 * Attachment kinds map onto the classifier's existing attachment types (messages/log.ts attachmentType: gif → video), so
 * classify.ts - bundled into the trial page - knows nothing of Telegram. This module imports no Bot API code.
 *
 * Screen copies (kit 0.12.11 ②, messages/previews.ts): a photo's attachment also names the size the screen copy is made
 * from - the largest of Telegram's sizes at most 1280 px on its long side and about 450 KB (often the photo itself); an
 * image document (JPEG, PNG, WebP) its thumbnail, used when the file itself is over 600 KB. Stickers, videos, voice and
 * other documents get none.
 */
import type { TgFile, TgMessage, TgMessageEntity, TgPhotoSize } from "@crm/contracts";
import type { ClassifyInput } from "../messages/classify.js";
import { attachmentType } from "../messages/log.js";
import { PREVIEW_MIMES } from "../messages/previews.js";
import type { TgMediaMeta, TgMediaPreviewSource } from "../storage/telegram.js";

/** An attachment to fetch with getFile (crm_tg_media): its index in crm_messages.media and the ids Telegram gave it. */
export interface TgAttachment {
  idx: number;
  file_id: string;
  file_unique_id: string;
  /** image, video, gif, audio, document, sticker */
  kind: string;
  mime_type: string | null;
  /** file_size as the sender's app declared it. */
  size: number | null;
  /** Kit 0.12.11: what the screen copy is made from (another size of a photo, an image document's thumbnail); null = none. */
  preview: TgMediaPreviewSource | null;
}

export interface TgContent {
  /** crm_messages.type */
  type: string;
  /** The text, or the caption of an attachment; null when there is none. */
  text: string | null;
  /** Attachment metadata for crm_messages.media (no file_id, no path). */
  media: TgMediaMeta[] | null;
  /** business, media_group_id, forwarded, location, shared_contacts, command. */
  data: Record<string, unknown>;
  /** What the classifier reads; null = not classified (stickers, unsupported kinds, locations, contact cards). */
  classify: ClassifyInput | null;
  /** Text that may be part of an inquiry (never a bot command). */
  draftable: boolean;
  /** Needs nothing from staff (stickers, unsupported kinds). */
  done: boolean;
  /** "/start", "/stop" … without a bot suffix, lower case: the text began with a bot command; null otherwise. */
  command: string | null;
  /** The attachments to fetch (file ids stay in crm_tg_media). */
  files: TgAttachment[];
  /** A contact card the sender shared of themselves (contact.user_id = from.id): its phone as sent; null otherwise. */
  senderPhone: string | null;
}

/** A command word as Telegram's bot commands look: "/" and up to 32 of A-Z a-z 0-9 _, optionally "@bot_username". */
const COMMAND_RE = /^\/([A-Za-z0-9_]{1,32})(?:@[A-Za-z0-9_]{1,64})?(?=\s|$)/u;
/** Longest file name kept (a sender's app can send anything). */
const FILENAME_MAX = 200;

/**
 * The bot command the text starts with: an entity bot_command at offset 0 (what Telegram marks), or - when the sender's
 * app sent no entities - the same shape at the start of the text. Lower case, without the bot suffix; null otherwise.
 */
export function tgCommandOf(text: string | null | undefined, entities: readonly TgMessageEntity[] | undefined): string | null {
  if (!text) return null;
  const entity = entities?.find((e) => e.type === "bot_command" && e.offset === 0);
  const head = entity ? text.slice(0, entity.length) : text;
  const m = COMMAND_RE.exec(head);
  return m ? `/${m[1]!.toLowerCase()}` : null;
}

/** A file name fit for the log: control characters blanked, at most 200 characters; empty → undefined. */
const cleanFilename = (v: string | undefined): string | undefined => {
  const s = (v ?? "").replace(/[\u0000-\u001f\u007f-\u009f]/gu, " ").trim();
  return s ? Array.from(s).slice(0, FILENAME_MAX).join("").trim() || undefined : undefined;
};

/**
 * The declared type without parameters ("audio/ogg; codecs=opus" → "audio/ogg"), lower case; anything odd → null - a
 * structured "+" suffix too ("image/svg+xml", "…+xml": the sender declares the type, and such a type is never kept).
 */
const cleanMime = (v: string | undefined): string | null => {
  const s = (v ?? "").split(";")[0]!.trim().toLowerCase();
  return /^[a-z0-9][a-z0-9!#$&^_.-]{0,63}\/[a-z0-9][a-z0-9!#$&^_.-]{0,127}$/u.test(s) ? s : null;
};

/** The largest size of a photo (Telegram lists them smallest first): by pixels, then by bytes. */
function largestPhoto(sizes: readonly TgPhotoSize[]): TgPhotoSize | null {
  let best: TgPhotoSize | null = null;
  for (const p of sizes) {
    if (!best) best = p;
    else {
      const a = p.width * p.height;
      const b = best.width * best.height;
      if (a > b || (a === b && (p.file_size ?? 0) >= (best.file_size ?? 0))) best = p;
    }
  }
  return best;
}

/** The long side and the declared size of the photo size a screen copy is made from (kit 0.12.11 - Telegram sends 90 · 320 · 800 · 1280 · 2560 px). */
export const PREVIEW_PHOTO_EDGE = 1280;
export const PREVIEW_PHOTO_BYTES = 450_000;

/**
 * The size a photo's screen copy is made from: the largest (by pixels, then bytes) at most PREVIEW_PHOTO_EDGE on its
 * long side whose declared size - when Telegram gives one - is at most PREVIEW_PHOTO_BYTES; null when no size is.
 */
export function previewPhoto(sizes: readonly TgPhotoSize[]): TgPhotoSize | null {
  return largestPhoto(sizes.filter((p) => Math.max(p.width, p.height) <= PREVIEW_PHOTO_EDGE && p.width > 0 && p.height > 0 && (p.file_size === undefined || p.file_size <= PREVIEW_PHOTO_BYTES)));
}

const previewSource = (p: TgPhotoSize | null | undefined): TgMediaPreviewSource | null =>
  p && p.width > 0 && p.height > 0 ? { file_id: p.file_id, file_unique_id: p.file_unique_id, size: p.file_size ?? null, w: p.width, h: p.height } : null;

interface Picked {
  type: string;
  kind: string;
  file: Pick<TgFile, "file_id" | "file_unique_id" | "file_size" | "mime_type" | "file_name">;
  voice?: boolean;
  done?: boolean;
  /** The screen copy's source (kit 0.12.11). */
  preview?: TgMediaPreviewSource | null;
}

/** The one attachment of a message (an album is one message per item). Animation before document, venue before location. */
function attachmentOf(m: TgMessage): Picked | null {
  if (m.animation) return { type: "video", kind: "gif", file: m.animation };
  if (m.photo?.length) {
    const p = largestPhoto(m.photo);
    // Telegram re-encodes every photo as JPEG (PhotoSize has no mime_type); the download step checks the bytes
    if (p) return { type: "image", kind: "image", file: { file_id: p.file_id, file_unique_id: p.file_unique_id, file_size: p.file_size, mime_type: "image/jpeg" }, preview: previewSource(previewPhoto(m.photo)) };
  }
  if (m.video) return { type: "video", kind: "video", file: m.video };
  if (m.video_note) return { type: "video", kind: "video", file: m.video_note };
  if (m.voice) return { type: "audio", kind: "audio", file: m.voice, voice: true };
  if (m.audio) return { type: "audio", kind: "audio", file: m.audio };
  // an image sent as a file (a screenshot, a scan): its thumbnail stands in when the file is too large for the screen copy
  if (m.document) return { type: "document", kind: "document", file: m.document, preview: PREVIEW_MIMES.includes(cleanMime(m.document.mime_type) ?? "") ? previewSource(m.document.thumbnail) : null };
  if (m.sticker) return { type: "sticker", kind: "sticker", file: m.sticker, done: true };
  return null;
}

/** What the log keeps of a message: text or caption, media metadata, the type's details (no bytes, no file ids). */
export function tgContentOf(m: TgMessage): TgContent {
  const data: Record<string, unknown> = { business: true };
  if (m.media_group_id) data.media_group_id = m.media_group_id;
  if (m.forward_origin) data.forwarded = true;
  const base: TgContent = { type: "unsupported", text: null, media: null, data, classify: null, draftable: false, done: false, command: null, files: [], senderPhone: null };

  const picked = attachmentOf(m);
  if (picked) {
    const caption = m.caption?.trim() ? m.caption : null;
    const command = tgCommandOf(caption, m.caption_entities);
    const filename = cleanFilename(picked.file.file_name);
    const mime = cleanMime(picked.file.mime_type);
    const item: TgMediaMeta = {
      kind: picked.kind,
      mime_type: mime,
      size: picked.file.file_size ?? null,
      file_unique_id: picked.file.file_unique_id,
      ...(filename ? { filename } : {}),
      ...(picked.voice ? { voice: true } : {}),
    };
    if (command) data.command = command;
    return {
      ...base,
      type: picked.type,
      text: caption,
      media: [item],
      // a sticker means nothing to the classifier and needs nothing from staff
      classify: picked.done ? null : { text: caption, attachments: [{ type: attachmentType(picked.kind), filename: filename ?? null }] },
      draftable: !!caption && !command && !picked.done,
      done: !!picked.done,
      command,
      files: [{ idx: 0, file_id: picked.file.file_id, file_unique_id: picked.file.file_unique_id, kind: picked.kind, mime_type: mime, size: picked.file.file_size ?? null, preview: picked.preview ?? null }],
    };
  }
  if (m.venue) {
    data.location = { latitude: m.venue.location.latitude, longitude: m.venue.location.longitude, title: m.venue.title };
    return { ...base, type: "location" };
  }
  if (m.location) {
    data.location = { latitude: m.location.latitude, longitude: m.location.longitude };
    return { ...base, type: "location" };
  }
  if (m.contact) {
    // third-party data: kept minimal, never a customer; the sender's own card is their phone (merge candidate only)
    const c = m.contact;
    const name = [c.first_name, c.last_name].map((x) => x?.trim()).filter(Boolean).join(" ") || null;
    data.shared_contacts = [{ name, phones: c.phone_number.trim() ? [c.phone_number.trim()] : [] }];
    const own = c.user_id !== undefined && m.from !== undefined && c.user_id === m.from.id;
    return { ...base, type: "contacts", senderPhone: own && c.phone_number.trim() ? c.phone_number.trim() : null };
  }
  if (m.text !== undefined) {
    const command = tgCommandOf(m.text, m.entities);
    if (command) data.command = command;
    return { ...base, type: "text", text: m.text, classify: { text: m.text }, draftable: !!m.text.trim() && !command, command };
  }
  // poll, dice, game, story, a service message …: logged, nothing to do
  return { ...base, done: true };
}
