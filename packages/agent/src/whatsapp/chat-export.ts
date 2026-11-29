/**
 * WhatsApp "Export chat" text files (impl-decisions R8, user decision 3): one file is one chat.
 *
 * Header shapes (the export follows the phone's locale; every other line continues the message
 * above it, so multi-line messages and captions stay together):
 *   Android  "05/01/2024, 15:12 - Name: text"      "1/5/24, 3:12 PM - Name: text"
 *            "05.01.2024, 15:12 - Имя: текст"      "2024. 1. 5. 오후 3:12 - 이름 : 내용"
 *            "05/01/2024 à 15:12 - Nom: texte"     "5/1/24, 3:12 p. m. - Nombre: texto"
 *   iOS      "[05.01.24, 15:12:33] Name: text"     "[1/5/24, 3:12:33 PM] Name: text"
 *   Korean   "2024년 1월 5일 오후 3:12, 이름 : 내용"
 * 12- and 24-hour clocks (AM/PM, a. m./p. m., 오전/오후, ص/م; the narrow no-break space before PM
 * is a space), Arabic-Indic digits, and the invisible direction marks iOS puts in front of lines
 * and media texts are handled. Day and month are resolved once per file: a component above 12
 * decides; otherwise the order whose timestamps run forward (a chat is chronological); otherwise
 * dots mean day.month, a 12-hour clock without zero padding means month/day (US), else day/month
 * - with the warning AMBIGUOUS_DATE_ORDER.
 *
 * Media placeholders ("<Media omitted>", "<Без медиафайлов>", "<미디어 없음>", "image omitted",
 * "IMG-….jpg (file attached)", "<attached: ….jpg>"), deleted and edited markers and system lines
 * (end-to-end encryption notice, number changes, calls) are recognised. Direction comes from
 * `me` (the G9 display name, --me): its messages are "out", the other participant's "in"; without
 * a match every direction is null and ME_NOT_FOUND is reported, so nothing is filed the wrong way.
 * Timestamps are the phone's local time; `utcOffset` (default +09:00, KST) makes them absolute.
 * Warnings carry codes, line numbers and counts only - never message text.
 */
import { normalizeDigits } from "../text.js";

export type DateOrder = "dmy" | "mdy" | "ymd";
export type ChatMediaKind = "image" | "video" | "audio" | "sticker" | "gif" | "document" | "contact" | "unknown";

export interface ChatMedia {
  kind: ChatMediaKind;
  /** The attached file's name when the export includes media; null for an omitted one. */
  filename: string | null;
  omitted: boolean;
}

export interface ChatExportMessage {
  /** 1-based line of the header in the file. */
  line: number;
  /** ISO 8601 with the offset of the exporting phone ("2024-01-05T15:12:00+09:00"). */
  sent_at: string;
  /** Null for a system line. */
  sender: string | null;
  direction: "in" | "out" | null;
  /** Message text or media caption; multi-line messages keep their line breaks. */
  text: string;
  media: ChatMedia | null;
  system: boolean;
  deleted: boolean;
  edited: boolean;
}

export type ChatExportWarningCode =
  | "NO_MESSAGES"
  | "PREAMBLE_SKIPPED"
  | "AMBIGUOUS_DATE_ORDER"
  | "CONFLICTING_DATE_ORDER"
  | "INVALID_TIMESTAMP"
  | "ME_NOT_SET"
  | "ME_NOT_FOUND"
  | "GROUP_CHAT";

export interface ChatExportWarning {
  code: ChatExportWarningCode;
  line?: number;
  count?: number;
}

export interface ChatExport {
  messages: ChatExportMessage[];
  /** Senders in order of first appearance (system lines excluded). */
  participants: string[];
  /** The participant that matched `me`, as written in the file. */
  me: string | null;
  /** The other participant of a one-to-one chat; `phone` when the name is a number (an unsaved contact). */
  customer: { name: string; phone: string | null } | null;
  date_order: DateOrder;
  warnings: ChatExportWarning[];
}

export interface ChatExportOptions {
  /** The G9 display name in this chat (--me). */
  me?: string | null;
  /** UTC offset of the exporting phone, "+09:00" (default), "-05:00" or "Z". */
  utcOffset?: string;
  /** Use this order instead of resolving it from the file. */
  dateOrder?: DateOrder;
}

// ---------------------------------------------------------------------------------------------

/** Direction and zero-width marks: stripped from every line before anything is read. */
const MARKS = /[\u{200B}-\u{200F}\u{061C}\u{202A}-\u{202E}\u{2066}-\u{2069}\u{FEFF}]/gu;
const N = String.raw`\p{Nd}`;
const DATE = String.raw`(?<a>${N}{1,4})\s*[./-]\s*(?<b>${N}{1,2})\s*[./-]\s*(?<c>${N}{1,4})\.?`;
const TIME =
  String.raw`(?<mer1>오전|오후|上午|下午)?\s*(?<h>${N}{1,2})[:.](?<mi>${N}{2})(?:[:.](?<s>${N}{2}))?` +
  String.raw`(?:\s*(?<mer2>[ap]\.?\s?m\.?|ص|م)(?![\p{L}]))?`;
const HEADERS: ReadonlyArray<RegExp> = [
  // iOS
  new RegExp(String.raw`^\[${DATE},?\s*${TIME}\]\s?(?<rest>.*)$`, "iu"),
  // Android
  new RegExp(String.raw`^${DATE},?\s*(?:(?:à|в|um|a\s+las|alle)\s+)?${TIME}\s[-–]\s(?<rest>.*)$`, "iu"),
  // Korean long date, either platform
  new RegExp(String.raw`^\[?(?<y>${N}{4})년\s*(?<mo>${N}{1,2})월\s*(?<d>${N}{1,2})일\s*${TIME}\]?(?:,\s|\s[-–]\s|\s)(?<rest>.*)$`, "u"),
];

/** Whole-text system messages (iOS gives them a sender, Android none). */
const SYSTEM_TEXT = new RegExp(
  [
    String.raw`end-to-end encrypted`,
    String.raw`сквозным шифрованием`,
    String.raw`(?:종단간|엔드투엔드)\s?암호화`,
    String.raw`cifrad[oa]s? de extremo a extremo`,
    String.raw`chiffrés de bout en bout`,
    String.raw`مشفرة\s+تمامًا|مشفرة\s+تماما`,
    String.raw`uses a secure service from meta`,
    String.raw`(?:chat|conversation) is with a business account`,
    String.raw`^this business (?:is now|uses|works)`,
    String.raw`changed (?:their|his|her) phone number`,
    String.raw`изменил\p{L}* (?:свой )?номер`,
    String.raw`전화번호를 .*변경`,
    String.raw`security code (?:with .+ )?changed`,
    String.raw`код безопасности`,
    String.raw`보안 코드가 변경`,
    String.raw`disappearing messages`,
    String.raw`исчезающие сообщения`,
    String.raw`사라지는 메시지`,
    String.raw`^you blocked this contact|^you unblocked this contact`,
    String.raw`^waiting for this message`,
  ].join("|"),
  "iu",
);
/**
 * Call events (iOS only). A customer may write "Video call tomorrow?", so they count only when the
 * export marked the text with a direction mark, as iOS does for its own event texts.
 */
const CALL_TEXT =
  /^(?:missed )?(?:voice|video) call|^пропущенный (?:аудио|видео)?звонок|^(?:аудио|видео)звонок|^부재중 (?:음성|영상)\s?통화|^(?:음성|영상)\s?통화|^llamada (?:de voz|de video|perdida)|^appel (?:vocal|vidéo|manqué)/iu;
const MARKED_TEXT = /:\s?[\u{200E}\u{200F}]/u;
const OMITTED_ANDROID = /^<(?:media omitted|без медиафайлов|미디어 없음|미디어 파일 생략|multimedia omitido|médias omis|medien ausgeschlossen|mídia oculta|الوسائط غير مضمنة)>$/iu;
const OMITTED_IOS: ReadonlyArray<readonly [ChatMediaKind, RegExp]> = [
  ["image", /^(?:image omitted|изображение отсутствует|(?:사진|이미지) 생략됨|imagen omitida|image absente)$/iu],
  ["video", /^(?:video omitted|видео отсутствует|동영상 생략됨|video omitido|vidéo absente)$/iu],
  ["audio", /^(?:audio omitted|аудио(?:файл)? отсутствует|오디오 생략됨|audio omitido|audio omis)$/iu],
  ["sticker", /^(?:sticker omitted|стикер отсутствует|스티커 생략됨|sticker omitido|autocollant omis)$/iu],
  ["gif", /^(?:gif omitted|gif отсутствует|gif 생략됨|gif omitido|gif omis)$/iu],
  ["contact", /^(?:contact card omitted|карточка контакта отсутствует|연락처 카드 생략됨|tarjeta de contacto omitida)$/iu],
  ["document", /^(?:document omitted|документ отсутствует|문서 생략됨|documento omitido|document omis)$/iu],
];
/** "receipt.pdf • 1 page document omitted" */
const OMITTED_IOS_DOCUMENT = /^(?<file>.+?)\s*•.*(?:document omitted|документ отсутствует|문서 생략됨|documento omitido|document omis)$/iu;
const FILE_ATTACHED = /^(?<file>[^\n]+?\.[\p{L}\p{N}]{2,5})\s+\((?:file attached|файл добавлен|файл прикрепл[её]н|파일 첨부됨|파일 첨부|archivo adjunto|fichier joint|arquivo anexado|ملف مرفق)\)\s*(?:\n|$)/iu;
const IOS_ATTACHED = /<(?:attached|приложено|첨부됨|adjunto|joint)\s*:\s*(?<file>[^>\n]+)>/iu;
const DELETED = /^(?:this message was deleted|you deleted this message|это сообщение (?:было )?удалено|вы удалили это сообщение|삭제된 메시지입니다|메시지를 삭제했습니다|se eliminó este mensaje|eliminaste este mensaje|ce message a été supprimé|vous avez supprimé ce message)\.?$/iu;
const EDITED = /\s*<(?:this message was edited|сообщение изменено|изменено|수정됨|메시지가 수정되었습니다|se editó este mensaje|ce message a été modifié)>\s*$/iu;

function mediaKindOf(filename: string): ChatMediaKind {
  const f = filename.toLowerCase();
  if (/(?:^|[-_])stk-|sticker/u.test(f)) return "sticker";
  if (/\.gif$|(?:^|[-_])gif-/u.test(f)) return "gif";
  if (/\.vcf$/u.test(f)) return "contact";
  if (/^img-|photo|\.(?:jpe?g|png|webp|heic|heif)$/u.test(f)) return "image";
  if (/^vid-|video|\.(?:mp4|mov|3gp|mkv|avi|webm)$/u.test(f)) return "video";
  if (/^(?:ptt|aud)-|audio|\.(?:opus|ogg|m4a|aac|mp3|amr|wav)$/u.test(f)) return "audio";
  return "document";
}

interface Header {
  line: number;
  a: number;
  b: number;
  c: number;
  /** The first component has four digits: year first. */
  yearFirst: boolean;
  dots: boolean;
  padded: boolean;
  h: number;
  mi: number;
  s: number;
  mer: "am" | "pm" | null;
  rest: string;
}

const num = (s: string | undefined): number => Number(normalizeDigits(s ?? "0"));

function matchHeader(line: string, lineNo: number): Header | null {
  for (const re of HEADERS) {
    const m = re.exec(line);
    if (!m?.groups) continue;
    const g = m.groups;
    const merRaw = (g["mer1"] ?? g["mer2"] ?? "").toLowerCase().replace(/[.\s]/gu, "");
    const mer = merRaw === "" ? null : ["am", "오전", "上午", "ص"].includes(merRaw) ? "am" : "pm";
    const long = g["y"] !== undefined;
    const aRaw = long ? g["y"]! : g["a"]!;
    const bRaw = long ? g["mo"]! : g["b"]!;
    const cRaw = long ? g["d"]! : g["c"]!;
    return {
      line: lineNo,
      a: num(aRaw),
      b: num(bRaw),
      c: num(cRaw),
      yearFirst: aRaw.length === 4,
      dots: !long && /^\[?\p{Nd}{1,4}\s*\./u.test(line),
      padded: /^0/u.test(normalizeDigits(aRaw)) || /^0/u.test(normalizeDigits(bRaw)),
      h: num(g["h"]),
      mi: num(g["mi"]),
      s: num(g["s"]),
      mer,
      rest: g["rest"] ?? "",
    };
  }
  return null;
}

interface Stamp {
  y: number;
  mo: number;
  d: number;
  h: number;
  mi: number;
  s: number;
}

function stampOf(h: Header, order: DateOrder): Stamp | null {
  let y: number;
  let mo: number;
  let d: number;
  if (h.yearFirst || order === "ymd") [y, mo, d] = [h.a, h.b, h.c];
  else if (order === "dmy") [d, mo, y] = [h.a, h.b, h.c];
  else [mo, d, y] = [h.a, h.b, h.c];
  if (y < 100) y += 2000;
  if (mo < 1 || mo > 12 || d < 1 || d > new Date(Date.UTC(y, mo, 0)).getUTCDate()) return null;
  let hour = h.h;
  if (h.mer) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (h.mer === "pm" ? 12 : 0);
  } else if (hour > 23) return null;
  if (h.mi > 59 || h.s > 59) return null;
  return { y, mo, d, h: hour, mi: h.mi, s: h.s };
}

const epoch = (s: Stamp): number => Date.UTC(s.y, s.mo - 1, s.d, s.h, s.mi, s.s);

function resolveOrder(headers: Header[], warnings: ChatExportWarning[]): DateOrder {
  const dm = headers.filter((h) => !h.yearFirst);
  if (!dm.length) return "ymd";
  const dmyOk = dm.every((h) => h.a <= 31 && h.b <= 12);
  const mdyOk = dm.every((h) => h.a <= 12 && h.b <= 31);
  if (dmyOk && !mdyOk) return "dmy";
  if (mdyOk && !dmyOk) return "mdy";
  if (!dmyOk && !mdyOk) {
    warnings.push({ code: "CONFLICTING_DATE_ORDER" });
    return "dmy";
  }
  if (dm.every((h) => h.a === h.b)) return "dmy";
  // both readings are valid: a chat runs forward in time
  const inversions = (order: DateOrder): number => {
    let n = 0;
    let prev = -Infinity;
    for (const h of dm) {
      const st = stampOf(h, order);
      if (!st) continue;
      const t = epoch(st);
      if (t < prev) n += 1;
      prev = t;
    }
    return n;
  };
  const [di, mi] = [inversions("dmy"), inversions("mdy")];
  if (di !== mi) return di < mi ? "dmy" : "mdy";
  warnings.push({ code: "AMBIGUOUS_DATE_ORDER" });
  if (dm.some((h) => h.dots)) return "dmy";
  if (dm.every((h) => h.mer !== null && !h.padded)) return "mdy";
  return "dmy";
}

function formatOffset(offset: string): string {
  if (offset === "Z" || offset === "+00:00") return "+00:00";
  if (!/^[+-](?:0\d|1[0-4]):[0-5]\d$/u.test(offset)) throw new Error(`invalid UTC offset (expected like +09:00): ${offset}`);
  return offset;
}

const pad = (n: number, w = 2): string => String(n).padStart(w, "0");
const iso = (s: Stamp, offset: string): string => `${pad(s.y, 4)}-${pad(s.mo)}-${pad(s.d)}T${pad(s.h)}:${pad(s.mi)}:${pad(s.s)}${offset}`;

/** Names compare without direction marks, the "~" WhatsApp puts before unsaved names, case or extra spaces. */
export function normalizeChatName(name: string): string {
  return name.normalize("NFC").replace(MARKS, "").replace(/^[~\s]+/u, "").replace(/\s+/gu, " ").trim().toLowerCase();
}

/** The number in a sender name that is a phone number ("+1 555-010-0001" → "+15550100001"), else null. */
export function phoneFromName(name: string): string | null {
  const s = normalizeDigits(name.replace(MARKS, "").replace(/^[~\s]+/u, "").trim());
  if (!/^\+?[\d\s\-().]+$/u.test(s)) return null;
  const digits = s.replace(/\D/gu, "");
  if (digits.length < 7 || digits.length > 15) return null;
  return (s.startsWith("+") ? "+" : "") + digits;
}

interface Body {
  text: string;
  media: ChatMedia | null;
  deleted: boolean;
  edited: boolean;
}

function readBody(raw: string): Body {
  let text = raw.replace(MARKS, "").replace(/\s+$/u, "");
  let edited = false;
  if (EDITED.test(text)) {
    edited = true;
    text = text.replace(EDITED, "");
  }
  const first = text.split("\n", 1)[0]!.trim();
  const rest = text.slice(text.indexOf("\n") + 1 || text.length).trim();
  if (DELETED.test(text.trim())) return { text: "", media: null, deleted: true, edited };
  if (OMITTED_ANDROID.test(first)) return { text: rest, media: { kind: "unknown", filename: null, omitted: true }, deleted: false, edited };
  for (const [kind, re] of OMITTED_IOS) if (re.test(first)) return { text: rest, media: { kind, filename: null, omitted: true }, deleted: false, edited };
  const doc = OMITTED_IOS_DOCUMENT.exec(first);
  if (doc?.groups) return { text: rest, media: { kind: "document", filename: doc.groups["file"]!.trim(), omitted: true }, deleted: false, edited };
  const att = FILE_ATTACHED.exec(text);
  if (att?.groups) {
    const filename = att.groups["file"]!.trim();
    return { text: text.slice(att[0].length).trim(), media: { kind: mediaKindOf(filename), filename, omitted: false }, deleted: false, edited };
  }
  const ios = IOS_ATTACHED.exec(text);
  if (ios?.groups) {
    const filename = ios.groups["file"]!.trim();
    // iOS writes a document's own name and page count in front of the attachment tag
    const caption = text.replace(ios[0], "").replace(/^.*•.*(?:pages?|страниц\p{L}*|페이지).*$/imu, "").trim();
    return { text: caption, media: { kind: mediaKindOf(filename), filename, omitted: false }, deleted: false, edited };
  }
  return { text: text.trim(), media: null, deleted: false, edited };
}

/** Parse one exported chat. Throws only on an invalid `utcOffset`. */
export function parseChatExport(file: string, opts: ChatExportOptions = {}): ChatExport {
  const offset = formatOffset(opts.utcOffset ?? "+09:00");
  const warnings: ChatExportWarning[] = [];
  const lines = file.replace(/^\u{FEFF}/u, "").split(/\r?\n/u);

  // pass 1: header lines and the lines that continue them
  const entries: Array<{ header: Header; marked: boolean; body: string[] }> = [];
  let preamble = 0;
  for (const [i, rawLine] of lines.entries()) {
    const line = rawLine.replace(MARKS, "");
    const header = matchHeader(line, i + 1);
    if (header) entries.push({ header, marked: MARKED_TEXT.test(rawLine), body: [header.rest] });
    else if (entries.length) entries.at(-1)!.body.push(rawLine);
    else if (line.trim()) preamble += 1;
  }
  if (preamble) warnings.push({ code: "PREAMBLE_SKIPPED", count: preamble });

  const order = opts.dateOrder ?? resolveOrder(entries.map((e) => e.header), warnings);

  // a header whose date or time is impossible in that order was text that looked like one
  const valid: Array<{ header: Header; marked: boolean; stamp: Stamp; body: string[] }> = [];
  let invalid = 0;
  for (const e of entries) {
    const stamp = stampOf(e.header, order);
    if (stamp) valid.push({ ...e, stamp });
    else if (valid.length) {
      invalid += 1;
      valid.at(-1)!.body.push(lines[e.header.line - 1]!);
    } else invalid += 1;
  }
  if (invalid) warnings.push({ code: "INVALID_TIMESTAMP", count: invalid });

  const messages: ChatExportMessage[] = [];
  const participants: string[] = [];
  const seen = new Set<string>();
  for (const v of valid) {
    const all = v.body.join("\n");
    const firstLine = v.header.rest;
    // Android system lines have no "Name: "; iOS gives them the chat's name, which is dropped
    const m = /^(?<sender>[^:\n]{1,100}?)\s?:(?:\s|$)/u.exec(firstLine);
    const sender = m?.groups ? m.groups["sender"]!.trim() : null;
    const body = m ? all.slice(m[0].length) : all;
    const plain = body.replace(MARKS, "").trim();
    const system = !sender || SYSTEM_TEXT.test(plain) || (v.marked && CALL_TEXT.test(plain));
    if (system) {
      messages.push({ line: v.header.line, sent_at: iso(v.stamp, offset), sender: null, direction: null, text: plain, media: null, system: true, deleted: false, edited: false });
      continue;
    }
    const key = normalizeChatName(sender!);
    if (!seen.has(key)) {
      seen.add(key);
      participants.push(sender!);
    }
    const b = readBody(body);
    messages.push({ line: v.header.line, sent_at: iso(v.stamp, offset), sender, direction: null, text: b.text, media: b.media, system: false, deleted: b.deleted, edited: b.edited });
  }
  if (!messages.length) warnings.push({ code: "NO_MESSAGES" });

  // direction from --me; the customer is the one other participant
  const meKey = opts.me ? normalizeChatName(opts.me) : null;
  const me = meKey ? (participants.find((p) => normalizeChatName(p) === meKey) ?? null) : null;
  if (!meKey) warnings.push({ code: "ME_NOT_SET" });
  else if (!me) warnings.push({ code: "ME_NOT_FOUND" });
  if (me) for (const m of messages) if (m.sender) m.direction = normalizeChatName(m.sender) === meKey ? "out" : "in";
  const others = participants.filter((p) => !meKey || normalizeChatName(p) !== meKey);
  if (others.length > 1) warnings.push({ code: "GROUP_CHAT", count: others.length });
  const customerName = others.length === 1 ? others[0]! : null;

  return {
    messages,
    participants,
    me,
    customer: customerName ? { name: customerName, phone: phoneFromName(customerName) } : null,
    date_order: order,
    warnings,
  };
}
