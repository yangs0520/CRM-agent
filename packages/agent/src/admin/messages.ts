/**
 * 고객 메시지 로그 (impl-decisions R7, docs/ui-drafts/message-log.html) on the loopback admin screen.
 *
 *   GET  /messages          tiles (customer messages not done, per type), the filter form (GET: type, file
 *                           object, state, channel, direction, label source, period, search) and the list,
 *                           newest first: masked number "…1234", language, a redacted preview, label chips, state
 *   GET  /messages/thread   ?customer=..&focus=.. - the customer card extracted from the webhook (WhatsApp: the
 *                           masked number and the 24 h window; Telegram: the user id's last four digits and
 *                           whether approved drafts go out - TG_SEND_ENABLED), the conversation (in / out / echo bubbles; Telegram:
 *                           who sent an echo - staff, the account by itself (away, greeting, scheduled) or
 *                           the bot -, a customer's own automatic reply, edits (not a live location's moves)
 *                           and deletes marked) and the labels of the focused message with their evidence;
 *                           the original text is shown only here
 *   POST /messages/label    staff relabel: several labels, file objects and parts, state, assignee (required),
 *                           note - source manual, one audit row in crm_message_label_log
 *   POST /messages/state    processing state only (미처리 / 처리 중 / 완료), audited
 *   POST /messages/claude   "Claude 재분류" - exists only while use_llm and the pinned key fingerprint are
 *                           configured; the redacted copy only (messages/claude.ts)
 *
 * Same guards as the rest of the admin screen: the caller checks the Host header, every form carries the
 * CSRF token, the CSP allows no script and every value is escaped. Message text is dir="auto" (Arabic,
 * Russian). Lists never show a whole number or a whole Telegram id, never a Telegram username, and list previews
 * are masked (redactForLabeling with the customer's names - messages/aliases.ts).
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Customer } from "@crm/contracts";
import { fmtInt } from "../money.js";
import { customerAliases, maskNames, telegramIdTails, tgTail } from "../messages/aliases.js";
import type { ClaudeMessageLabeler } from "../messages/claude.js";
import type { LabelHit } from "../messages/classify.js";
import { redactForLabeling } from "../messages/dataset.js";
import { chipClass, evidenceItems, groupName, labelDetail, labelName, markSegments, refText, sourceText, textSpans } from "../messages/display.js";
import {
  FILE_OBJECT_DISPLAY,
  FILE_OBJECTS,
  FILE_PART_DISPLAY,
  FILE_PARTS,
  GROUP_DISPLAY,
  isMessageLabel,
  LABEL_GROUP,
  LABEL_GROUPS,
  LABEL_SOURCE_DISPLAY,
  LABEL_SOURCES,
  labelChip,
  labelOption,
  MESSAGE_LABELS,
  TRANSFER_KIND_DISPLAY,
  type FileObject,
  type FilePart,
  type LabelGroup,
  type LabelSource,
  type MessageLabel,
} from "../messages/taxonomy.js";
import {
  MESSAGE_STATES,
  type ConsentRecord,
  type LabelLogEntry,
  type LogQuery,
  type LogRow,
  type MergeCandidate,
  type MessageDirection,
  type MessageRepository,
  type MessageState,
  type OpenCounts,
  type StoredMessage,
} from "../storage/messages.js";
import type { CrmRepository } from "../storage/repository.js";
import { TelegramRepository, type TgContact } from "../storage/telegram.js";
import { TG_SEND_REFUSED } from "../v6/approvals.js";
import { callingCode } from "../whatsapp/calling-codes.js";
import { readForm, safeEqual, send } from "./http.js";
import { adminNav, esc, type NavLink } from "./page.js";

const MAX_FORM_BYTES = 8192;
export const LIST_LIMIT = 200;
const THREAD_WINDOW = 100;
const WINDOW_MS = 24 * 3600_000;
const KST_MS = 9 * 3600_000;

export interface MessagePaths {
  page: string;
  thread: string;
  label: string;
  state: string;
  claude: string;
}

export const MESSAGE_PATHS: MessagePaths = { page: "/messages", thread: "/messages/thread", label: "/messages/label", state: "/messages/state", claude: "/messages/claude" };

export const STATE_DISPLAY: Readonly<Record<MessageState, string>> = { open: "미처리", doing: "처리 중", done: "완료" };
const STATE_BUTTON: Readonly<Record<MessageState, string>> = { open: "미처리로", doing: "처리 중으로", done: "완료로" };
const DIRECTION_DISPLAY: Readonly<Record<MessageDirection, string>> = { in: "수신", out: "발신", echo: "휴대폰 앱 (echo)" };
/** Channel names for the screen (the stored value for any other channel). */
const CHANNEL_DISPLAY: Readonly<Record<string, string>> = { whatsapp: "WhatsApp", telegram: "Telegram" };
const channelName = (ch: string): string => (Object.hasOwn(CHANNEL_DISPLAY, ch) ? CHANNEL_DISPLAY[ch]! : ch);
/**
 * Who on the company side sent a Telegram echo: staff, the account by itself (Telegram's is_from_offline - its away or
 * greeting message, or one somebody scheduled: data.automatic, data.away in an earlier 0.9.0 build) or the bot itself.
 */
const tgSender = (m: Pick<StoredMessage, "data">): string =>
  m.data?.by_bot === true ? "봇" : m.data?.automatic === true || m.data?.away === true ? "자동 · 예약 메시지" : "직원";
/** A customer message their own Telegram account sent by itself (away, greeting, scheduled): classified, never an inquiry. */
const customerAutomatic = (m: Pick<StoredMessage, "direction" | "channel" | "data">): boolean =>
  m.direction === "in" && m.channel === "telegram" && (m.data?.automatic === true || m.data?.away === true);
/** The direction as the screen says it: an echo is the WhatsApp phone app or the company Telegram account. */
const directionText = (m: Pick<StoredMessage, "direction" | "channel" | "data">): string =>
  m.direction === "echo" && m.channel === "telegram" ? `Telegram (${tgSender(m)})` : DIRECTION_DISPLAY[m.direction];
/** A Telegram customer: created from Telegram (CTG-…) or with Telegram as its channel. */
const isTelegramCustomer = (c: Pick<Customer, "customer_id" | "channel">): boolean => c.customer_id.startsWith("CTG-") || c.channel.trim().toLowerCase() === "telegram";
const ORIGIN_DISPLAY: Readonly<Record<string, string>> = { history: "이력", import: "가져온 대화" };
const TYPE_DISPLAY: Readonly<Record<string, string>> = {
  text: "텍스트", image: "이미지", video: "동영상", audio: "음성", document: "문서", sticker: "스티커", gif: "GIF", location: "위치",
  contacts: "연락처 카드", reaction: "반응", interactive: "버튼 응답", button: "버튼 응답", system: "시스템 알림", unsupported: "지원하지 않는 형식",
};
const DELIVERY_DISPLAY: Readonly<Record<string, string>> = { accepted: "접수", sent: "✓ 보냄", delivered: "✓✓ 전달", read: "✓✓ 읽음", failed: "실패" };
const IDENTITY_DISPLAY: Readonly<Record<string, string>> = {
  wa_id: "wa_id", wa_bsuid: "BSUID", wa_parent_bsuid: "상위 BSUID", wa_username: "사용자 이름", phone_e164: "전화", email: "이메일",
  tg_user_id: "Telegram ID", tg_username: "Telegram 사용자 이름",
};
const DONE: Readonly<Record<string, string>> = { label: "분류를 저장했습니다", state: "처리 상태를 바꿨습니다", claude: "Claude 로 다시 분류했습니다 (개인정보를 지운 사본)" };
const FILE_LABELS = ["file.photo", "file.video"] as const satisfies readonly MessageLabel[];
type FileLabel = (typeof FILE_LABELS)[number];
const isFileLabel = (l: string): l is FileLabel => (FILE_LABELS as readonly string[]).includes(l);

// ------------------------------------------------------------------ formatting

/** "10-10 15:42" in KST; the year is added when it is not the current one. */
export function kst(iso: string | null | undefined, now: Date): string {
  if (!iso || Number.isNaN(Date.parse(iso))) return "—";
  const s = new Date(Date.parse(iso) + KST_MS).toISOString();
  const thisYear = new Date(now.getTime() + KST_MS).toISOString().slice(0, 4);
  return `${s.slice(0, 4) === thisYear ? s.slice(5, 10) : s.slice(0, 10)} ${s.slice(11, 16)}`;
}

/** Midnight KST of `now`, as an ISO time (the "today" period). */
export const kstDayStart = (now: Date): string => new Date(Math.floor((now.getTime() + KST_MS) / 86_400_000) * 86_400_000 - KST_MS).toISOString();

/** A number as the list shows it: "…0001". */
export function maskPhoneShort(phone: string | null | undefined): string {
  const d = (phone ?? "").replace(/\D/gu, "");
  return d.length >= 4 ? `…${d.slice(-4)}` : "—";
}

/** A number as the customer card shows it: "+998 ••• 0001" (calling code and the last four digits). */
export function maskPhone(phone: string | null | undefined): string {
  const d = (phone ?? "").replace(/\D/gu, "");
  if (d.length < 4) return "—";
  const code = callingCode(d);
  return `${code ? `+${code} ` : ""}••• ${d.slice(-4)}`;
}

/** "Q-…41c0": the kind prefix and the last four characters (the whole id in the title). */
const shortId = (id: string): string => {
  const dash = id.indexOf("-");
  return id.length > 12 && dash > 0 && dash < 5 ? `${id.slice(0, dash)}-…${id.slice(-4)}` : id;
};

const chip = (hit: Pick<LabelHit, "label" | "objects" | "parts" | "transfer" | "opt_out_scope">): string =>
  isMessageLabel(hit.label) ? `<span class="chip ${chipClass(hit.label)}">${esc(labelChip(hit))}</span>` : "";
const chips = (labels: readonly LabelHit[]): string => labels.map(chip).join("") || '<span class="muted">분류 없음</span>';
const stateSpan = (s: MessageState): string => `<span class="st ${esc(s)}">${esc(STATE_DISPLAY[s] ?? s)}</span>`;

function attachments(m: Pick<StoredMessage, "media" | "type">): string {
  const media = m.media ?? [];
  if (!media.length) return "";
  return media
    .map((x) => `<span class="att">📎 ${esc(TYPE_DISPLAY[x.kind] ?? x.kind)}${x.filename ? ` (${iso(x.filename)})` : ""}${x.omitted ? " — 내보낸 파일에 없음" : ""}</span>`)
    .join(" ");
}

/** What a message without text is ("위치", "반응 👍", "연락처 카드 1개"); never a third party's number. */
function typeNote(m: Pick<StoredMessage, "type" | "data" | "text" | "media">): string {
  if (m.text || m.media?.length) return "";
  const d = m.data ?? {};
  if (m.type === "reaction") return `반응 ${typeof (d.reaction as { emoji?: unknown } | undefined)?.emoji === "string" ? (d.reaction as { emoji: string }).emoji : ""}`.trim();
  if (m.type === "contacts") return `연락처 카드 ${Array.isArray(d.shared_contacts) ? d.shared_contacts.length : 0}개 (고객으로 등록하지 않음)`;
  return TYPE_DISPLAY[m.type] ?? m.type;
}

const customerName = (name: string | null | undefined): string => name || "고객 없음";

/**
 * A Telegram message's marks: "자동 응답" (the customer's own account sent it by itself), "수정됨 10-10 15:42" ·
 * "삭제됨 10-10 15:50" (data.edited_at / data.deleted_at; never 수정됨 on a location - a live location's moves arrive as
 * edits and Telegram does not mark them edited either); empty for other messages.
 */
function messageMarks(m: Pick<StoredMessage, "data" | "type" | "direction" | "channel">, now: Date): string[] {
  const d = m.data ?? {};
  return [
    customerAutomatic(m) ? "자동 응답" : null,
    typeof d.edited_at === "string" && m.type !== "location" ? `수정됨 ${kst(d.edited_at, now)}` : null,
    typeof d.deleted_at === "string" ? `삭제됨 ${kst(d.deleted_at, now)}` : null,
  ].filter((x): x is string => x !== null);
}

/** Bidi embedding, override and isolate controls (U+202A-202E, U+2066-2069): a sender could reorder what staff read. */
const BIDI_CONTROLS = /[\u202A-\u202E\u2066-\u2069]/gu;
/**
 * A value the customer or WhatsApp supplied (a name, a file name) as inline HTML: escaped, without bidi
 * controls ("invoice\u202Efdp.exe" would read "invoiceexe.pdf"), in its own direction isolate so an
 * Arabic name never reorders the chips next to it.
 */
const iso = (value: unknown): string => `<bdi>${esc(String(value ?? "").replace(BIDI_CONTROLS, ""))}</bdi>`;

// ------------------------------------------------------------------ filters

/** State filter values: "todo" (not done = 미처리 + 처리 중) is the default. */
const STATE_FILTERS: ReadonlyArray<readonly [string, string, MessageState[] | null]> = [
  ["todo", "미처리 (처리 중 포함)", ["open", "doing"]],
  ["open", "미처리만", ["open"]],
  ["doing", "처리 중", ["doing"]],
  ["done", "완료", ["done"]],
  ["all", "전체", null],
];
const PERIODS: ReadonlyArray<readonly [string, string]> = [["", "전체"], ["today", "오늘"], ["7", "7일"], ["30", "30일"]];
/** The echo filter returns every company-side message: the WhatsApp phone app's and the company Telegram account's. */
const DIRECTIONS: ReadonlyArray<readonly [string, string]> = [["", "수신·발신"], ["in", "수신"], ["out", "발신"], ["echo", "회사 쪽 답장 (echo)"]];

export interface LogFilters {
  /** A label id or a label group. */
  cat: string;
  obj: string;
  state: string;
  ch: string;
  dir: string;
  src: string;
  days: string;
  q: string;
}

const DEFAULT_FILTERS: LogFilters = { cat: "", obj: "", state: "todo", ch: "", dir: "", src: "", days: "", q: "" };

/** URL parameters to filters; an unknown value falls back to the default. */
export function parseFilters(sp: URLSearchParams): LogFilters {
  const get = (k: string) => (sp.get(k) ?? "").trim();
  const one = (k: string, ok: (v: string) => boolean, dflt = "") => (ok(get(k)) ? get(k) : dflt);
  return {
    cat: one("cat", (v) => isMessageLabel(v) || (LABEL_GROUPS as readonly string[]).includes(v)),
    obj: one("obj", (v) => (FILE_OBJECTS as readonly string[]).includes(v)),
    state: one("state", (v) => STATE_FILTERS.some(([k]) => k === v), "todo"),
    ch: one("ch", (v) => /^[a-z0-9_.-]{1,40}$/u.test(v)),
    dir: one("dir", (v) => v === "in" || v === "out" || v === "echo"),
    src: one("src", (v) => (LABEL_SOURCES as readonly string[]).includes(v) || v === "none"),
    days: one("days", (v) => PERIODS.some(([k]) => k === v && k !== "")),
    q: get("q").slice(0, 100),
  };
}

function filterSearch(f: LogFilters): string {
  const sp = new URLSearchParams();
  for (const k of Object.keys(DEFAULT_FILTERS) as Array<keyof LogFilters>) if (f[k] !== DEFAULT_FILTERS[k]) sp.set(k, f[k]);
  const s = sp.toString();
  return s ? `?${s}` : "";
}

export function toLogQuery(f: LogFilters, now: Date): LogQuery {
  const labels = !f.cat ? null : isMessageLabel(f.cat) ? [f.cat] : MESSAGE_LABELS.filter((l) => LABEL_GROUP[l] === f.cat);
  const since = f.days === "today" ? kstDayStart(now) : f.days ? new Date(now.getTime() - Number(f.days) * 86_400_000).toISOString() : null;
  return {
    labels,
    object: f.obj || null,
    states: STATE_FILTERS.find(([k]) => k === f.state)?.[2] ?? null,
    channel: f.ch || null,
    direction: (f.dir || null) as MessageDirection | null,
    label_source: (f.src || null) as LabelSource | "none" | null,
    since,
    q: f.q || null,
    limit: LIST_LIMIT,
  };
}

/** Accept a "back to the list" link only when it is this screen's own list URL. */
function safeBack(value: string | null | undefined, paths: MessagePaths): string | null {
  if (!value || value.length > 1000 || !value.startsWith(paths.page) || /[\\\s]|\/\//u.test(value)) return null;
  try {
    const u = new URL(value, "http://127.0.0.1");
    return u.origin === "http://127.0.0.1" && u.pathname === paths.page ? `${u.pathname}${u.search}` : null;
  } catch {
    return null;
  }
}

function threadHref(paths: MessagePaths, customerId: string | null, focusId: string | null, back: string | null, done?: string): string {
  const sp = new URLSearchParams();
  if (customerId) sp.set("customer", customerId);
  if (focusId) sp.set("focus", focusId);
  if (back) sp.set("back", back);
  if (done) sp.set("done", done);
  return `${paths.thread}?${sp.toString()}${focusId ? `#m-${encodeURIComponent(focusId)}` : ""}`;
}

// ------------------------------------------------------------------ page shell

export const MESSAGE_CSS = `
:root { --bg:#f6f7f9; --card:#ffffff; --text:#1d2330; --muted:#5d6675; --line:#dde1e7; --accent:#2557d6; --on-accent:#ffffff; --ok:#1d7a46; --err:#b42318; --warn:#8a5a00; --chip:#eef1f6;
  --c-inq:#2557d6; --c-file:#7a3fc4; --c-doc:#0f7b72; --c-fund:#b05a00; --c-other:#5d6675; }
@media (prefers-color-scheme: dark) {
  :root { --bg:#14171c; --card:#1d2129; --text:#e6e9ef; --muted:#9aa3b2; --line:#2e3440; --accent:#7aa2ff; --on-accent:#0b1020; --ok:#5fd394; --err:#ff8a7a; --warn:#f2c46b; --chip:#272c36;
    --c-inq:#7aa2ff; --c-file:#c09cff; --c-doc:#5fd3c4; --c-fund:#ffb066; --c-other:#9aa3b2; }
}
* { box-sizing:border-box; }
body { margin:0; background:var(--bg); color:var(--text); font:14px/1.5 system-ui, -apple-system, "Segoe UI", "Noto Sans KR", sans-serif; }
header { background:var(--card); border-bottom:1px solid var(--line); }
.top { max-width:1400px; margin:0 auto; padding:12px 16px 0; }
h1 { font-size:18px; margin:0; display:flex; flex-wrap:wrap; gap:8px; align-items:baseline; }
nav.admin { display:flex; gap:2px; overflow-x:auto; margin-top:8px; }
nav.admin a { padding:8px 12px; color:var(--muted); text-decoration:none; border-bottom:2px solid transparent; white-space:nowrap; }
nav.admin a.on { color:var(--text); border-bottom-color:var(--accent); font-weight:600; }
main { max-width:1400px; margin:0 auto; padding:16px; }
a { color:var(--accent); }
.muted { color:var(--muted); }
.card { background:var(--card); border:1px solid var(--line); border-radius:10px; padding:14px; min-width:0; }
h2 { font-size:15px; margin:0 0 10px; }
h3 { font-size:13px; margin:14px 0 6px; color:var(--muted); }
.tiles { display:grid; grid-template-columns:repeat(auto-fit, minmax(150px, 1fr)); gap:10px; margin-bottom:14px; }
.tile { background:var(--card); border:1px solid var(--line); border-left:4px solid var(--c, var(--accent)); border-radius:10px; padding:9px 12px; text-decoration:none; color:var(--text); min-width:0; }
.tile .k { font-size:12px; color:var(--muted); }
.tile .v { font-size:22px; font-weight:700; font-variant-numeric:tabular-nums; }
.tile .s { font-size:12px; color:var(--muted); }
.tile.on { outline:2px solid var(--accent); }
form.filters { display:flex; flex-wrap:wrap; gap:8px; align-items:end; margin-bottom:14px; }
label { display:grid; gap:3px; min-width:0; font-size:12px; font-weight:600; }
input, select, textarea { max-width:100%; min-width:0; font:inherit; padding:6px 8px; border:1px solid var(--line); border-radius:7px; background:var(--bg); color:var(--text); }
button { font:inherit; font-weight:600; padding:7px 12px; border:0; border-radius:7px; background:var(--accent); color:var(--on-accent); cursor:pointer; }
button.sec { background:var(--chip); color:var(--text); border:1px solid var(--line); }
.layout { display:grid; grid-template-columns:minmax(0, 1.15fr) minmax(0, 1fr); gap:14px; align-items:start; }
.col { display:grid; gap:14px; min-width:0; }
@media (max-width:980px) { .layout { grid-template-columns:minmax(0, 1fr); } }
.table-wrap { overflow-x:auto; }
table { width:100%; border-collapse:collapse; }
th, td { text-align:left; padding:7px 8px; border-bottom:1px solid var(--line); vertical-align:top; }
th { font-size:12px; color:var(--muted); font-weight:600; white-space:nowrap; }
tr.unread td:first-child { box-shadow:inset 3px 0 0 var(--accent); }
.nowrap { white-space:nowrap; }
.mono { font-family:ui-monospace, Consolas, monospace; font-size:12px; overflow-wrap:anywhere; }
a.preview-link { color:inherit; text-decoration:none; }
a.preview-link:hover .preview { text-decoration:underline; }
.preview { max-width:360px; min-width:160px; overflow:hidden; text-overflow:ellipsis; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow-wrap:anywhere; }
.chip { display:inline-block; padding:1px 8px; margin:1px 3px 1px 0; border-radius:9px; font-size:12px; border:1px solid var(--c, var(--line)); color:var(--c, var(--text)); white-space:nowrap; }
.chip.solid { background:var(--chip); border-color:transparent; color:var(--text); }
.c-inq { --c:var(--c-inq); } .c-file { --c:var(--c-file); } .c-doc { --c:var(--c-doc); } .c-fund { --c:var(--c-fund); } .c-other { --c:var(--c-other); }
.st { font-size:12px; font-weight:600; white-space:nowrap; }
.st.open { color:var(--err); } .st.doing { color:var(--warn); } .st.done { color:var(--ok); }
.kv { display:grid; grid-template-columns:110px minmax(0, 1fr); gap:3px 10px; }
.kv > * { min-width:0; overflow-wrap:anywhere; }
.kv b { color:var(--muted); font-weight:600; }
.thread { display:grid; gap:8px; margin-top:6px; }
.msg { max-width:88%; min-width:0; padding:8px 10px; border-radius:10px; border:1px solid var(--line); background:var(--bg); overflow-wrap:anywhere; white-space:pre-wrap; }
.msg .meta { white-space:normal; }
.msg.in { justify-self:start; }
.msg.out { justify-self:end; background:var(--chip); }
.msg.echo { justify-self:end; border-style:dashed; }
.msg .meta { font-size:11.5px; color:var(--muted); margin-top:3px; }
.msg.focus { outline:2px solid var(--accent); }
.msg mark, .ev mark { background:none; color:var(--text); font-weight:700; text-decoration:underline; }
.att { display:inline-block; font-size:12px; padding:2px 8px; border-radius:6px; border:1px dashed var(--line); margin-top:4px; overflow-wrap:anywhere; }
.ev { font-size:12px; color:var(--muted); }
.row { display:flex; flex-wrap:wrap; gap:8px; align-items:end; }
.grid2 { display:grid; grid-template-columns:repeat(auto-fit, minmax(150px, 1fr)); gap:8px; }
.grid2 .span { grid-column:1/-1; }
.note { font-size:12px; color:var(--muted); border-left:3px solid var(--line); padding-left:8px; margin:8px 0; }
fieldset { border:1px solid var(--line); border-radius:8px; padding:8px 10px; margin:0; min-width:0; }
legend { font-size:12px; font-weight:600; color:var(--muted); padding:0 4px; }
.check { display:flex; flex-wrap:wrap; gap:4px 12px; font-weight:400; align-items:center; }
.check label { display:flex; gap:5px; align-items:center; font-weight:400; font-size:13px; }
details summary { cursor:pointer; color:var(--muted); font-size:12.5px; margin-top:6px; }
.banner { padding:9px 12px; border-radius:8px; margin:0 0 14px; border:1px solid currentColor; }
.ok { color:var(--ok); } .err { color:var(--err); } .warn { color:var(--warn); }
footer { max-width:1400px; margin:0 auto; padding:0 16px 24px; font-size:12px; color:var(--muted); }`;

function shell(title: string, nav: readonly NavLink[], body: string): string {
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>CRM 관리 — ${esc(title)}</title>
<style>${MESSAGE_CSS}</style>
</head>
<body>
<header><div class="top">
<h1>CRM 관리 — ${esc(title)}</h1>
${adminNav(nav)}
</div></header>
<main>
${body}
</main>
<footer>내부 매입 검토용 — 외부 공유 금지 · 고객 원문과 전화번호는 CRM DB 에만 있습니다</footer>
</body>
</html>
`;
}

const banner = (p: { message?: string | null; error?: string | null }): string =>
  p.error ? `<p class="banner err" role="alert">${esc(p.error)}</p>` : p.message ? `<p class="banner ok" role="status">${esc(p.message)}</p>` : "";

// ------------------------------------------------------------------ list page

const GROUP_PREFIX: Readonly<Record<LabelGroup, string>> = Object.fromEntries(
  LABEL_GROUPS.map((g) => [g, MESSAGE_LABELS.find((l) => LABEL_GROUP[l] === g)!.split(".")[0]!]),
) as Record<LabelGroup, string>;
const GROUP_HINT: Readonly<Record<LabelGroup, string>> = { inquiry: "재고·가격", demand_file: "사진·영상", demand_document: "계약서·등록증·말소증·수출신고", transfer_fund: "송금 알림·증빙", other: "인사·감사·수신 거부·미분류" };

function tiles(c: OpenCounts, f: LogFilters, paths: MessagePaths): string {
  const all = !f.cat && f.state === "todo";
  const tile = (cls: string, on: boolean, href: string, k: string, v: number, s: string) =>
    `<a class="tile ${cls}${on ? " on" : ""}" href="${esc(href)}"><div class="k">${esc(k)}</div><div class="v">${fmtInt(v)}</div><div class="s">${esc(s)}</div></a>`;
  const groups = LABEL_GROUPS.map((g) => {
    const subs =
      g === "transfer_fund"
        ? Object.entries(c.transfer).filter(([, n]) => n > 0).map(([k, n]) => `${TRANSFER_KIND_DISPLAY[k as keyof typeof TRANSFER_KIND_DISPLAY]?.ko ?? k} ${fmtInt(n)}`)
        : MESSAGE_LABELS.filter((l) => LABEL_GROUP[l] === g && (c.labels[l] ?? 0) > 0).map((l) => `${labelOption(l).split(" — ")[1] ?? labelOption(l)} ${fmtInt(c.labels[l] ?? 0)}`);
    const d = GROUP_DISPLAY[g];
    return tile(d.chip_class, f.cat === g && f.state === "todo", `${paths.page}${filterSearch({ ...DEFAULT_FILTERS, cat: g })}`, `${d.ko} ${d.en}`, c.prefixes[GROUP_PREFIX[g]] ?? 0, subs.join(" · ") || GROUP_HINT[g]);
  });
  return `<div class="tiles" aria-label="유형별 미처리">
${tile("", all, paths.page, "전체 · 미처리", c.todo, `오늘 받은 메시지 ${fmtInt(c.since)}`)}
${groups.join("\n")}
</div>`;
}

function filterForm(f: LogFilters, channels: readonly string[], paths: MessagePaths): string {
  const opt = (value: string, label: string, current: string) => `<option value="${esc(value)}"${value === current ? " selected" : ""}>${esc(label)}</option>`;
  const cat = [
    opt("", "전체", f.cat),
    ...LABEL_GROUPS.map((g) => {
      const labels = MESSAGE_LABELS.filter((l) => LABEL_GROUP[l] === g);
      return `<optgroup label="${esc(GROUP_DISPLAY[g].ko)}">${opt(g, `${GROUP_DISPLAY[g].ko} — 전체`, f.cat)}${labels.length > 1 ? labels.map((l) => opt(l, labelOption(l), f.cat)).join("") : ""}</optgroup>`;
    }),
  ].join("");
  const sel = (name: string, label: string, options: string) => `<label>${esc(label)}<select name="${name}">${options}</select></label>`;
  return `<form class="filters" method="get" action="${esc(paths.page)}">
${sel("cat", "분류", cat)}
${sel("obj", "대상 (파일)", [opt("", "전체", f.obj), ...FILE_OBJECTS.map((o) => opt(o, FILE_OBJECT_DISPLAY[o].ko, f.obj))].join(""))}
${sel("state", "처리", STATE_FILTERS.map(([v, l]) => opt(v, l, f.state)).join(""))}
${sel("ch", "채널", [opt("", "전체", f.ch), ...[...new Set([...channels, ...(f.ch ? [f.ch] : [])])].map((c) => opt(c, channelName(c), f.ch))].join(""))}
${sel("dir", "방향", DIRECTIONS.map(([v, l]) => opt(v, l, f.dir)).join(""))}
${sel("src", "분류 출처", [opt("", "전체", f.src), ...LABEL_SOURCES.map((s) => opt(s, LABEL_SOURCE_DISPLAY[s].ko, f.src)), opt("none", "분류 안 함", f.src)].join(""))}
${sel("days", "기간", PERIODS.map(([v, l]) => opt(v, l, f.days)).join(""))}
<label>고객·번호·내용<input name="q" maxlength="100" value="${esc(f.q)}" placeholder="이름, 국가, 번호 끝 4자리, 단어"></label>
<button type="submit">보기</button>
</form>`;
}

function listRow(m: LogRow, now: Date, paths: MessagePaths, back: string, extra: Pick<ListPageInput, "names" | "tgTails">): string {
  const href = threadHref(paths, m.customer_id, m.message_id, back);
  const name = m.customer_name ?? (m.customer_id ? m.customer_id : null);
  const tail = m.customer_id ? extra.tgTails?.get(m.customer_id) : undefined;
  const who = [m.customer_country, m.customer_phone ? maskPhoneShort(m.customer_phone) : tail ? `TG …${tail}` : null, m.lang].filter(Boolean).join(" · ");
  const names = (m.customer_id ? extra.names?.get(m.customer_id) : undefined) ?? maskNames(m.customer_name);
  const preview = m.text ? redactForLabeling(m.text, names).slice(0, 200) : typeNote(m);
  const origin = [m.direction !== "in" ? directionText(m) : null, ORIGIN_DISPLAY[m.source] ?? null, ...messageMarks(m, now)].filter(Boolean).join(" · ");
  return `<tr${m.state === "open" && m.direction === "in" ? ' class="unread"' : ""}>
<td class="nowrap">${esc(kst(m.sent_at, now))}${origin ? `<div class="muted">${esc(origin)}</div>` : ""}</td>
<td>${m.customer_id ? `<a href="${esc(href)}">${iso(customerName(name))}</a>` : iso(customerName(name))}${m.data?.new_customer ? ' <span class="chip solid">신규</span>' : ""}${who ? `<div class="muted">${esc(who)}</div>` : ""}</td>
<td><a class="preview-link" href="${esc(href)}"><div class="preview" dir="auto">${plainText(preview || "—")}</div></a>${attachments(m)}</td>
<td>${m.direction === "in" ? chips(m.labels) : '<span class="muted">—</span>'}</td>
<td>${stateSpan(m.state)}${m.assignee ? `<div class="muted">${esc(m.assignee)}</div>` : ""}${m.inquiry_id ? `<div class="muted" title="${esc(m.inquiry_id)}">→ 문의 ${esc(shortId(m.inquiry_id))}</div>` : ""}</td>
</tr>`;
}

export interface ListPageInput {
  filters: LogFilters;
  counts: OpenCounts;
  rows: LogRow[];
  total: number;
  channels: string[];
  now: Date;
  paths: MessagePaths;
  nav: NavLink[];
  /** customer id → the names masked in its previews (messages/aliases.ts); the stored name alone when absent. */
  names?: ReadonlyMap<string, string[]>;
  /** customer id → the last four digits of its Telegram user id (Telegram customers have no number). */
  tgTails?: ReadonlyMap<string, string>;
  message?: string | null;
  error?: string | null;
}

export function renderMessageList(p: ListPageInput): string {
  const back = `${p.paths.page}${filterSearch(p.filters)}`;
  const stateText = STATE_FILTERS.find(([k]) => k === p.filters.state)?.[1] ?? "";
  const body = `<p class="muted">WhatsApp · Telegram 웹훅 → 고객 정보 추출 → 고객 등록 → 메시지 로그 → 유형 분류. 분류는 규칙(키워드) 분류기와 학습 모델이 먼저 하고, 담당자가 고치면 수동 분류로 남아 분류 품질 측정·학습 자료가 됩니다.</p>
${banner(p)}${tiles(p.counts, p.filters, p.paths)}
${filterForm(p.filters, p.channels, p.paths)}
<section class="card" aria-label="메시지 목록">
<h2>메시지 ${fmtInt(p.total)}건 <span class="muted">· ${esc(stateText)} · 최신순${p.total > p.rows.length ? ` · 최근 ${fmtInt(p.rows.length)}건만 표시 (조건을 좁히세요)` : ""}</span></h2>
<div class="table-wrap"><table>
<thead><tr><th>받은 시각 (KST)</th><th>고객</th><th>내용</th><th>분류</th><th>처리</th></tr></thead>
<tbody>
${p.rows.map((m) => listRow(m, p.now, p.paths, back, p)).join("\n") || '<tr><td colspan="5" class="muted">조건에 맞는 메시지가 없습니다</td></tr>'}
</tbody></table></div>
<p class="muted">이름이나 내용을 누르면 그 고객의 대화가 열립니다. 목록의 번호는 끝 4자리만, 미리보기는 번호·이메일 등 개인정보를 가린 사본이며 원문은 대화 화면에서만 보입니다.</p>
</section>`;
  return shell("고객 메시지 로그", p.nav, body);
}

// ------------------------------------------------------------------ thread page

export interface ThreadInput {
  customer: Customer | null;
  focus: StoredMessage | null;
  /** Oldest first. */
  messages: StoredMessage[];
  total: number;
  identities: string[];
  contact: { last_inbound_at: string; profile_name: string | null } | null;
  /** The customer's Telegram profile (crm_tg_contacts), when it has one. */
  tg?: Pick<TgContact, "tg_user_id" | "first_name" | "last_name" | "last_inbound_at"> | null;
  counts: { in: number; out: number; echo: number; todo: number } | null;
  consents: ConsentRecord[];
  merges: MergeCandidate[];
  inquiries: Array<{ inquiry_id: string; created_at: string; status: string }>;
  dispatches: Array<{ dispatch_id: string; status: string; created_at: string }>;
  log: LabelLogEntry[];
  back: string | null;
  csrf: string;
  claude: boolean;
  now: Date;
  paths: MessagePaths;
  nav: NavLink[];
  approvalsHref?: string | null;
  /** TG_SEND_ENABLED of this VM (the Telegram customer's 발송 row). */
  telegramSend?: boolean;
  message?: string | null;
  error?: string | null;
  draft?: LabelDraft | null;
}

function windowText(contact: ThreadInput["contact"], now: Date): string {
  if (!contact) return '<span class="muted">기록 없음 — 고객이 WhatsApp 으로 보낸 메시지가 아직 없습니다</span>';
  const closes = Date.parse(contact.last_inbound_at) + WINDOW_MS;
  return closes > now.getTime()
    ? `<span class="ok">열림 — ${esc(kst(new Date(closes).toISOString(), now))} KST 까지</span>`
    : `<span class="warn">닫힘 — ${esc(kst(new Date(closes).toISOString(), now))} KST 에 닫힘 (템플릿만 가능)</span>`;
}

/**
 * Telegram: approved drafts go out from the company account (the tg-user session) only while TG_SEND_ENABLED is
 * true, with no 24-hour window; otherwise staff answer on Telegram Web. Plus the customer's newest live message.
 */
function tgWindowText(tg: ThreadInput["tg"], now: Date, telegramSend: boolean): string {
  const last = tg?.last_inbound_at ? ` — 고객의 마지막 메시지 ${esc(kst(tg.last_inbound_at, now))} KST` : "";
  return telegramSend
    ? `<span class="ok">켜짐 — 승인한 초안을 회사 Telegram 계정으로 보냄(24시간 제한 없음)${last}</span>`
    : `<span class="muted">${esc(TG_SEND_REFUSED)} — 그 전에는 Telegram Web 에서 답하세요${last}</span>`;
}

function consentText(consents: readonly ConsentRecord[], now: Date): string {
  const latest = new Map<string, ConsentRecord>();
  for (const c of consents) if (!latest.has(`${c.channel}|${c.purpose}`)) latest.set(`${c.channel}|${c.purpose}`, c);
  if (!latest.size) return '<span class="muted">기록 없음</span>';
  const purpose: Record<string, string> = { all: "전체", marketing: "광고", service: "서비스" };
  return [...latest.values()]
    .map((c) => `<span class="${c.status === "revoked" ? "err" : "ok"}">${esc(channelName(c.channel))} ${esc(purpose[c.purpose] ?? c.purpose)} — ${c.status === "revoked" ? "수신 거부" : "동의"} (${esc(kst(c.at, now))})</span>`)
    .join("<br>");
}

function customerCard(p: ThreadInput): string {
  const c = p.customer;
  if (!c) return `<section class="card" aria-label="고객"><h2>고객 없음</h2><p class="muted">이 메시지는 고객에 연결되지 않았습니다(시스템 알림 등).</p></section>`;
  const fromWa = c.customer_id.startsWith("CWA-");
  const fromTg = c.customer_id.startsWith("CTG-");
  const tg = isTelegramCustomer(c);
  const code = callingCode(c.phone);
  const linked = p.identities.length ? ` <span class="muted">(연결: ${esc(p.identities.map((k) => IDENTITY_DISPLAY[k] ?? k).join(" · "))})</span>` : "";
  const tail = tgTail(p.tg?.tg_user_id);
  const tgName = [p.tg?.first_name, p.tg?.last_name].filter(Boolean).join(" ");
  // a Telegram customer has no number (a shared phone is only an identity) and no WhatsApp profile: its own rows instead
  const rows: Array<[string, string]> = [
    ["고객 ID", `<span class="mono">${esc(c.customer_id)}</span>`],
    tg ? ["Telegram", `<span class="mono">${tail ? `TG …${esc(tail)}` : "—"}</span> <span class="muted">· Business 연결</span>${linked}`] : ["WhatsApp", `<span class="mono">${esc(maskPhone(c.phone))}</span>${linked}`],
    tg && tgName
      ? ["프로필 이름", `${iso(tgName)} <span class="muted">(Telegram 프로필에서 추출)</span>`]
      : !tg && p.contact?.profile_name
        ? ["프로필 이름", `${iso(p.contact.profile_name)} <span class="muted">(WhatsApp 프로필에서 추출)</span>`]
        : ["이름", iso(c.name)],
    ["국가", c.country ? `${esc(c.country)}${code && code !== "1" ? ` <span class="muted">— 국가번호 +${esc(code)}</span>` : ""}` : '<span class="muted">모름</span>'],
    ["언어", esc(c.language)],
    ["견적 통화", c.quote_currency ? esc(c.quote_currency) : '<span class="muted">문의 기준 (기본 KRW)</span>'],
    tg ? ["발송", tgWindowText(p.tg, p.now, p.telegramSend === true)] : ["24시간 창", windowText(p.contact, p.now)],
    // a Telegram echo is staff's, the account's automatic message or the bot's: counted under the company account
    ["메시지", p.counts ? `수신 ${fmtInt(p.counts.in)} · 발신 ${fmtInt(p.counts.out)} · ${tg ? "회사 Telegram 계정" : "휴대폰 앱"} ${fmtInt(p.counts.echo)} · 미처리 ${fmtInt(p.counts.todo)}` : "—"],
    ["수신 동의", consentText(p.consents, p.now)],
  ];
  const links = [
    ...p.inquiries.map((q) => `<span title="${esc(q.inquiry_id)}">문의 ${esc(shortId(q.inquiry_id))}</span>`),
    ...p.dispatches.map((d) => {
      const text = `발송 ${esc(shortId(d.dispatch_id))} (${d.status === "pending_approval" ? "승인 대기" : d.status === "approved" ? "승인" : "반려"})`;
      return d.status === "pending_approval" && p.approvalsHref ? `<a href="${esc(p.approvalsHref)}" title="${esc(d.dispatch_id)}">${text}</a>` : `<span title="${esc(d.dispatch_id)}">${text}</span>`;
    }),
  ];
  if (links.length) rows.push(["연결", links.join(" · ")]);
  const other = (m: MergeCandidate) => `<span class="mono">${esc(m.customer_a === c.customer_id ? m.customer_b : m.customer_a)}</span>`;
  const byPhone = p.merges.filter((m) => m.reason === "tg_contact_phone");
  const byKey = p.merges.filter((m) => m.reason !== "tg_contact_phone");
  if (byKey.length) rows.push(["확인 필요", `<span class="warn">wa_id · BSUID 가 다른 고객(${byKey.map(other).join(", ")})과 겹칩니다 — 자동으로 합치지 않았습니다</span>`]);
  // the stored pair has no direction (who shared the card is not kept): one sentence for both customers' cards
  if (byPhone.length) rows.push(["확인 필요", `<span class="warn">이 고객과 다른 고객(${byPhone.map(other).join(", ")})이 같은 전화번호로 이어집니다(Telegram 에서 공유한 연락처 카드) — 자동으로 합치지 않았습니다</span>`]);
  const auto = fromWa ? "WhatsApp" : fromTg ? "Telegram" : null;
  return `<section class="card" aria-label="고객">
<h2>고객 — ${iso(c.name)}${auto ? ` <span class="chip solid">${auto} 자동 등록 ${esc(kst(c.created_at, p.now))}</span>` : ""}</h2>
<div class="kv">
${rows.map(([k, v]) => `<b>${esc(k)}</b><span>${v}</span>`).join("\n")}
</div>
<details><summary>추출·등록 규칙</summary>
${tg ? TG_RULES : WA_RULES}
</details>
</section>`;
}

const WA_RULES = `<p class="note">이름 = 웹훅 contacts[].profile.name · 번호 = wa_id (+국가번호) · 국가 = 국가번호, 없으면 BSUID 국가 접두 · 언어 = 첫 문자 메시지에서 판별. wa_id 나 BSUID 가 이미 있으면 같은 고객에 연결하고, 둘이 다른 고객을 가리키면 자동으로 합치지 않고 담당자 확인으로 넘깁니다. 메시지 안의 다른 사람 연락처(contacts 메시지)로는 고객을 만들지 않습니다. 24시간 창은 고객이 보낸 메시지(그리고 Meta 기준으로는 고객의 전화)로 열리며, CRM 은 전화를 보지 못합니다. 휴대폰 앱에서 보낸 메시지(echo)와 가져온 이력은 창을 바꾸지 않습니다.</p>`;
const TG_RULES = `<p class="note">회사 Telegram 계정(Telegram Business)에 연결한 봇이 받은 1:1 대화입니다. 이름 = Telegram 프로필의 이름 · 성 · ID = Telegram 사용자 ID(화면에는 끝 4자리만) · 언어 = 고객 앱의 언어 설정이 한국어 · 러시아어 · 아랍어이면 그 언어, 그 밖에는 첫 문자 메시지에서 판별(/start 같은 봇 명령은 빼고) · 국가와 번호는 Telegram 이 알려 주지 않습니다. 같은 고객은 Telegram 사용자 ID 로만 찾습니다 — @사용자 이름은 바뀔 수 있어 고객을 찾는 데 쓰지 않고 화면에도 보이지 않습니다(메시지 속 이름 가리기에만 씀). 고객이 자기 연락처를 공유하면 그 번호를 따로 기록하고, 같은 번호의 다른 고객이 있으면 자동으로 합치지 않고 담당자 확인으로 넘깁니다. 회사 계정에서 보낸 메시지(직원 · 자동 · 예약 메시지 · 봇)는 분류하지 않습니다. 고객 계정이 자동으로 보낸 메시지(부재 · 인사 · 예약 메시지 — '자동 응답' 표시)는 분류하지만 문의로 만들지 않고 언어 판별에도 쓰지 않습니다. 고객이 고치거나 지운 메시지는 표시와 함께 남고, 고친 메시지는 고치기 전 내용도 최근 10개까지 남습니다. 발송: VM 에서 sudo g9crm tg send on 이면 담당자가 승인한 초안을 회사 Telegram 계정(VM 의 로그인 세션)으로 보냅니다 — 꺼져 있으면 Telegram Web 에서 답하세요.</p>`;

/** Customer text without bidi controls, escaped (the evidence spans index the stored text, so this runs per segment). */
const plainText = (text: string): string => esc(text.replace(BIDI_CONTROLS, ""));

function marked(text: string, labels: readonly LabelHit[]): string {
  return markSegments(text, textSpans(labels))
    .map((s) => (s.mark ? `<mark>${plainText(s.text)}</mark>` : plainText(s.text)))
    .join("");
}

/**
 * The earlier versions of an edited Telegram message (data.edits: {at, text, media?}, the newest 10), oldest first;
 * media is the attachment the edit replaced.
 */
function editHistory(m: StoredMessage, now: Date): string {
  const edits = Array.isArray(m.data?.edits) ? (m.data.edits as unknown[]).filter((e): e is { at?: unknown; text?: unknown; media?: unknown } => !!e && typeof e === "object") : [];
  if (!edits.length) return "";
  const items = edits.map((e) => {
    // an edit that replaced the attachment keeps the earlier item with that version (the earlier file stays stored)
    const old = e.media && typeof e.media === "object" && typeof (e.media as { kind?: unknown }).kind === "string" ? (e.media as NonNullable<StoredMessage["media"]>[number]) : null;
    const was = old ? ` ${attachments({ media: [old], type: m.type })} <span class="muted">(바꾸기 전 첨부)</span>` : "";
    return `<li><span class="muted">${esc(kst(typeof e.at === "string" ? e.at : null, now))}</span> <span dir="auto">${typeof e.text === "string" && e.text ? plainText(e.text) : '<span class="muted">(글 없음)</span>'}</span>${was}</li>`;
  });
  return `<details><summary>고치기 전 내용 ${fmtInt(edits.length)}개</summary><ol class="muted" style="margin:4px 0; padding-left:18px">${items.join("")}</ol></details>`;
}

function bubble(m: StoredMessage, p: ThreadInput, focus: boolean): string {
  const text = m.text ? (focus ? marked(m.text, m.labels) : plainText(m.text)) : esc(typeNote(m));
  const echo = m.channel === "telegram" ? `회사 Telegram 계정에서 보냄 (${tgSender(m)}) · 분류 안 함` : "휴대폰 앱에서 보냄 (공존 echo) · 창 영향 없음";
  const meta = [
    esc(kst(m.sent_at, p.now)),
    m.direction === "echo" ? esc(echo) : esc(DIRECTION_DISPLAY[m.direction]),
    ...messageMarks(m, p.now).map((x) => `<span class="warn">${esc(x)}</span>`),
    esc(TYPE_DISPLAY[m.type] ?? m.type),
    ORIGIN_DISPLAY[m.source] ? esc(ORIGIN_DISPLAY[m.source]!) : null,
    m.direction !== "in" && m.status ? esc(DELIVERY_DISPLAY[m.status] ?? m.status) : null,
    m.direction === "in" ? chips(m.labels) : null,
    m.direction === "in" ? stateSpan(m.state) : null,
    m.inquiry_id ? `→ 문의 <span title="${esc(m.inquiry_id)}">${esc(shortId(m.inquiry_id))}</span>` : null,
    focus ? null : `<a href="${esc(threadHref(p.paths, m.customer_id, m.message_id, p.back))}">분류 보기</a>`,
  ].filter(Boolean);
  return `<div class="msg ${esc(m.direction)}${focus ? " focus" : ""}" id="m-${esc(m.message_id)}"><div dir="auto">${text}</div>${attachments(m)}${editHistory(m, p.now)}<div class="meta">${meta.join(" · ")}</div></div>`;
}

/** What the relabel form shows: the stored labels, or what the person sent when it was refused. */
export interface LabelDraft {
  labels: MessageLabel[];
  objects: Partial<Record<FileLabel, FileObject[]>>;
  parts: Partial<Record<FileLabel, FilePart[]>>;
  state: MessageState;
  note: string;
}

function draftOf(m: StoredMessage): LabelDraft {
  const objects: LabelDraft["objects"] = {};
  const parts: LabelDraft["parts"] = {};
  for (const h of m.labels) {
    if (!isFileLabel(h.label)) continue;
    if (h.objects?.length) objects[h.label] = [...h.objects];
    if (h.parts?.length) parts[h.label] = [...h.parts];
  }
  return { labels: m.labels.map((h) => h.label).filter(isMessageLabel), objects, parts, state: m.state, note: "" };
}

function labelTable(m: StoredMessage): string {
  if (!m.labels.length) return '<p class="muted">분류가 없습니다.</p>';
  const rows = m.labels.filter((h) => isMessageLabel(h.label)).map((h) => {
    const ev = evidenceItems(h).map((e) => `${e.where ? `${esc(e.where)}: ` : ""}"<mark>${esc(e.text)}</mark>"`).join(", ");
    return `<tr><td><span class="chip ${chipClass(h.label)}">${esc(groupName(h.label))}</span></td><td>${esc(labelDetail(h))}</td><td class="ev" dir="auto">${ev || '<span class="muted">근거 없음 (수동 또는 학습 모델)</span>'}</td><td class="nowrap">${esc(sourceText(h))}</td></tr>`;
  });
  const refs = Array.isArray(m.data?.refs) ? (m.data.refs as Array<{ kind: string; value: string }>).filter((r) => r && typeof r.value === "string") : [];
  return `<div class="table-wrap"><table>
<thead><tr><th>유형</th><th>세부</th><th>근거</th><th>출처</th></tr></thead>
<tbody>
${rows.join("\n")}
</tbody></table></div>${refs.length ? `<p class="note">차량 참조: ${esc(refs.map(refText).join(", "))} — 이 고객에게 보낸 마지막 발송 목록에서 찾습니다.</p>` : ""}`;
}

function labelForm(m: StoredMessage, p: ThreadInput, draft: LabelDraft): string {
  const hidden = `<input type="hidden" name="csrf" value="${esc(p.csrf)}"><input type="hidden" name="id" value="${esc(m.message_id)}">${p.back ? `<input type="hidden" name="back" value="${esc(p.back)}">` : ""}`;
  const box = (name: string, value: string, text: string, checked: boolean) =>
    `<label><input type="checkbox" name="${esc(name)}" value="${esc(value)}"${checked ? " checked" : ""}> ${esc(text)}</label>`;
  const labels = MESSAGE_LABELS.map((l) => box("label", l, labelName(l), draft.labels.includes(l))).join("\n");
  const files = FILE_LABELS.map((fl) => {
    const objects = FILE_OBJECTS.map((o) => box(`object:${fl}`, o, FILE_OBJECT_DISPLAY[o].ko, draft.objects[fl]?.includes(o) ?? false)).join("");
    const chosen = draft.parts[fl] ?? [];
    const parts = FILE_PARTS.map((x) => box(`part:${fl}`, x, FILE_PART_DISPLAY[x].ko, chosen.includes(x))).join("");
    return `<div class="check"><span class="muted">${esc(labelName(fl))}:</span> ${objects}</div>
<details${chosen.length ? " open" : ""}><summary>특정 부위 (${esc(labelName(fl))})</summary><div class="check">${parts}</div></details>`;
  }).join("\n");
  const states = MESSAGE_STATES.map((s) => `<option value="${s}"${s === draft.state ? " selected" : ""}>${esc(STATE_DISPLAY[s])}</option>`).join("");
  return `<form method="post" action="${esc(p.paths.label)}" class="grid2" style="margin-top:10px">
${hidden}
<fieldset class="span"><legend>분류 고치기 (여러 개 가능)</legend><div class="check">
${labels}
</div></fieldset>
<fieldset class="span"><legend>파일 대상 (사진·영상 요청)</legend>
${files}
</fieldset>
<label>처리 상태<select name="state">${states}</select></label>
<label>담당자 (필수)<input name="by" maxlength="80" required autocomplete="name"></label>
<label class="span">메모<input name="note" maxlength="200" value="${esc(draft.note)}" placeholder="예: 엔진 영상은 경매장 요청함"></label>
<div class="row span"><button type="submit">저장</button><button type="submit" class="sec" name="mark" value="done">저장하고 완료로 표시</button></div>
</form>`;
}

function stateForm(m: StoredMessage, p: ThreadInput): string {
  return `<form method="post" action="${esc(p.paths.state)}" class="grid2">
<input type="hidden" name="csrf" value="${esc(p.csrf)}"><input type="hidden" name="id" value="${esc(m.message_id)}">${p.back ? `<input type="hidden" name="back" value="${esc(p.back)}">` : ""}
<label>담당자 (필수)<input name="by" maxlength="80" required autocomplete="name"></label>
<label>메모<input name="note" maxlength="200"></label>
<div class="row span">${MESSAGE_STATES.map((s) => `<button type="submit" class="sec" name="state" value="${s}"${s === m.state ? ' aria-pressed="true"' : ""}>${esc(STATE_BUTTON[s])}</button>`).join("")}</div>
</form>`;
}

function claudeForm(m: StoredMessage, p: ThreadInput): string {
  if (!p.claude || m.direction !== "in" || !m.text) return "";
  return `<form method="post" action="${esc(p.paths.claude)}" class="row" style="margin-top:10px">
<input type="hidden" name="csrf" value="${esc(p.csrf)}"><input type="hidden" name="id" value="${esc(m.message_id)}">${p.back ? `<input type="hidden" name="back" value="${esc(p.back)}">` : ""}
<label>담당자 (필수)<input name="by" maxlength="80" required autocomplete="name"></label>
<button type="submit" class="sec">Claude 재분류</button>
<span class="muted">고정한 회사 계정으로, 개인정보를 지운 사본만 보냅니다. 첨부 파일은 보내지 않습니다.</span>
</form>`;
}

function historyList(log: readonly LabelLogEntry[], now: Date): string {
  if (!log.length) return '<p class="muted">이력이 없습니다.</p>';
  const labels = (xs: string[] | null) => (xs ?? []).map((l) => (isMessageLabel(l) ? labelName(l) : l)).join(", ") || "없음";
  const items = log.map((e) => {
    const src = e.source === "state" ? "처리 상태" : `${LABEL_SOURCE_DISPLAY[e.source as LabelSource]?.ko ?? e.source} 분류`;
    const bits = [
      e.new_labels ? `${e.old_labels ? `${labels(e.old_labels)} → ` : ""}${labels(e.new_labels)}` : null,
      e.new_state ? `${e.old_state ? `${STATE_DISPLAY[e.old_state as MessageState] ?? e.old_state} → ` : ""}${STATE_DISPLAY[e.new_state as MessageState] ?? e.new_state}` : null,
      e.note ? `메모: ${e.note}` : null,
    ].filter(Boolean);
    return `<li>${esc(kst(e.at, now))} ${esc(src)} (${esc(e.actor)}) — ${esc(bits.join(" · "))}</li>`;
  });
  return `<ul class="muted" style="margin:0; padding-left:18px">${items.join("\n")}</ul>`;
}

function classificationCard(p: ThreadInput): string {
  const m = p.focus;
  if (!m) return `<section class="card" aria-label="분류"><h2>분류</h2><p class="muted">이 고객의 메시지가 없습니다.</p></section>`;
  const customerMessage = m.direction === "in";
  return `<section class="card" aria-label="분류">
<h2>분류 — ${esc(kst(m.sent_at, p.now))} 메시지 <span class="muted">· ${esc(directionText(m))} · ${stateSpan(m.state)}${m.assignee ? ` · 담당 ${esc(m.assignee)}` : ""}</span></h2>
${customerMessage ? labelTable(m) : m.channel === "telegram" ? '<p class="muted">회사 Telegram 계정에서 보낸 메시지(직원 · 자동 · 예약 메시지 · 봇)는 분류하지 않습니다.</p>' : '<p class="muted">발신 메시지(우리가 보낸 메시지, 휴대폰 앱 echo)는 분류하지 않습니다.</p>'}
${customerAutomatic(m) ? '<p class="note">고객 계정이 자동으로 보낸 메시지(부재 · 인사 · 예약 메시지)입니다 — 분류는 하지만 문의로 만들지 않고 고객 언어 판별에도 쓰지 않습니다.</p>' : ""}
${customerMessage ? '<p class="note">사진·영상은 CRM 승인 뒤에만 보냅니다(PRD Q24). 경매장 사진은 번호판을 가린 사본만 보냅니다.</p>' : ""}
${customerMessage ? labelForm(m, p, p.draft ?? draftOf(m)) : ""}
<h3>처리 상태만 바꾸기 (분류는 그대로)</h3>
${stateForm(m, p)}
${claudeForm(m, p)}
<h3>분류 이력</h3>
${historyList(p.log, p.now)}
</section>`;
}

export function renderThread(p: ThreadInput): string {
  const title = p.customer ? p.customer.name.replace(BIDI_CONTROLS, "") : "메시지";
  const channels = [...new Set(p.messages.map((m) => channelName(m.channel)))].join(" · ");
  const body = `<p><a href="${esc(p.back ?? p.paths.page)}">← 메시지 목록</a></p>
${banner(p)}<div class="layout">
<div class="col">
${customerCard(p)}
<section class="card" aria-label="대화">
<h2>대화 <span class="muted">· ${esc(channels || "—")} · ${p.total > p.messages.length ? `${fmtInt(p.messages.length)}건 / 전체 ${fmtInt(p.total)}건` : `${fmtInt(p.messages.length)}건`}</span></h2>
<div class="thread">
${p.messages.map((m) => bubble(m, p, m.message_id === p.focus?.message_id)).join("\n") || '<p class="muted">메시지가 없습니다.</p>'}
</div>
</section>
</div>
<div class="col">
${classificationCard(p)}
</div>
</div>`;
  return shell(`고객 메시지 로그 — ${title}`, p.nav, body);
}

// ------------------------------------------------------------------ relabel input

class InputError extends Error {}

/** The labels a staff relabel stores: evidence and earlier sources kept for labels that stay, source manual. */
export function manualLabels(m: StoredMessage, draft: LabelDraft): LabelHit[] {
  if (!draft.labels.length) throw new InputError("분류를 하나 이상 고르세요");
  if (draft.labels.includes("other.unknown") && draft.labels.length > 1) throw new InputError("미분류는 다른 분류와 함께 고를 수 없습니다");
  for (const fl of FILE_LABELS) {
    if (!draft.labels.includes(fl) && (draft.objects[fl]?.length || draft.parts[fl]?.length)) throw new InputError(`${labelName(fl)} 대상을 고르려면 ${labelName(fl)} 분류도 고르세요`);
  }
  return draft.labels.map((label) => {
    const prev = m.labels.find((h) => h.label === label);
    const sources = { ...(prev ? (prev.sources ?? { [prev.source]: prev.confidence }) : {}), manual: 1 };
    const hit: LabelHit = { label, confidence: 1, source: "manual", sources, evidence: prev?.evidence ?? [] };
    if (isFileLabel(label)) {
      const parts = draft.parts[label] ?? [];
      const objects = [...new Set([...(draft.objects[label] ?? []), ...(parts.length ? (["part"] as const) : [])])];
      if (objects.length) hit.objects = objects;
      if (parts.length && objects.includes("part")) hit.parts = parts;
    }
    if (label === "fund.transfer") hit.transfer = prev?.transfer ?? (m.media?.length ? "proof" : "notice");
    if (label === "inquiry.price" && prev?.topic) hit.topic = prev.topic;
    if (label === "other.opt_out") hit.opt_out_scope = prev?.opt_out_scope ?? "all";
    return hit;
  });
}

function draftFrom(form: URLSearchParams, fallbackState: MessageState): LabelDraft {
  const labels = [...new Set(form.getAll("label"))].filter(isMessageLabel);
  const objects: LabelDraft["objects"] = {};
  const parts: LabelDraft["parts"] = {};
  for (const fl of FILE_LABELS) {
    const o = [...new Set(form.getAll(`object:${fl}`))].filter((x): x is FileObject => (FILE_OBJECTS as readonly string[]).includes(x));
    const p = [...new Set(form.getAll(`part:${fl}`))].filter((x): x is FilePart => (FILE_PARTS as readonly string[]).includes(x));
    if (o.length) objects[fl] = o;
    if (p.length) parts[fl] = p;
  }
  const state = form.get("mark") === "done" ? "done" : (MESSAGE_STATES as readonly string[]).includes(form.get("state") ?? "") ? (form.get("state") as MessageState) : fallbackState;
  return { labels, objects, parts, state, note: (form.get("note") ?? "").trim().slice(0, 200) };
}

// ------------------------------------------------------------------ routes

export interface MessageRouteOptions {
  repo: MessageRepository;
  crm: CrmRepository;
  csrf: string;
  paths?: MessagePaths;
  nav?: (current: string) => Promise<NavLink[]>;
  /** Link for a dispatch waiting for approval (발송 승인), when the screen has the queue. */
  approvalsHref?: string | null;
  /** TG_SEND_ENABLED of this VM (default false: the Telegram 발송 row says sending is off). */
  telegramSend?: boolean;
  /**
   * "Claude 재분류": the labeler factory while use_llm and the pinned key fingerprint are configured, else null
   * (then neither the button nor the route exists). The factory may throw AccountPinError.
   */
  claude?: () => Promise<(() => ClaudeMessageLabeler) | null>;
  now?: () => Date;
  /** Error lines (class names and ids only). */
  log?: (line: string) => void;
}

/** The message log routes as a handler: false when the request is not one of them. */
export function messageRoutes(o: MessageRouteOptions): (req: IncomingMessage, res: ServerResponse, url: URL) => Promise<boolean> {
  const paths = o.paths ?? MESSAGE_PATHS;
  const now = o.now ?? (() => new Date());
  const nav = o.nav ?? (async () => []);
  const claude = o.claude ?? (async () => null);
  const log = o.log ?? ((line: string) => console.error(line));

  const listPage = async (res: ServerResponse, status: number, f: LogFilters, extra: { message?: string | null; error?: string | null } = {}) => {
    const t = now();
    const [counts, found, channels] = await Promise.all([o.repo.openCounts(kstDayStart(t)), o.repo.searchLog(toLogQuery(f, t)), o.repo.channels()]);
    const ids = [...new Set(found.rows.map((m) => m.customer_id).filter((x): x is string => !!x))];
    const [names, tgTails] = await Promise.all([customerAliases(o.repo.db, ids), telegramIdTails(o.repo.db, ids)]);
    send(res, status, renderMessageList({ filters: f, counts, rows: found.rows, total: found.total, channels, now: t, paths, nav: await nav(paths.page), names, tgTails, ...extra }));
  };

  /** The thread of the focused message's customer (or of `customerId`); null when neither exists. */
  const threadPage = async (customerId: string | null, focusId: string | null, back: string | null, extra: { message?: string | null; error?: string | null; draft?: LabelDraft | null } = {}): Promise<string | null> => {
    let focus = focusId ? await o.repo.getMessage(focusId) : null;
    const cid = focus ? focus.customer_id : customerId;
    const customer = cid ? await o.crm.getCustomer(cid) : null;
    if (!focus && !customer) return null;
    const newestFirst = customer ? await o.repo.listMessages({ customer_id: customer.customer_id, limit: 2000 }) : [focus!];
    focus ??= newestFirst.find((m) => m.direction === "in") ?? newestFirst[0] ?? null;
    const at = focus ? newestFirst.findIndex((m) => m.message_id === focus!.message_id) : 0;
    const shown = (at < THREAD_WINDOW ? newestFirst.slice(0, THREAD_WINDOW) : newestFirst.slice(at - THREAD_WINDOW / 2, at + THREAD_WINDOW / 2)).reverse();
    const id = customer?.customer_id ?? null;
    const [identities, contact, tg, counts, consents, merges, inquiries, dispatches, entries, enabled] = await Promise.all([
      id ? o.repo.listIdentities(id) : [],
      id ? o.repo.waContact(id) : null,
      id ? new TelegramRepository(o.repo.db).tgContact(id) : null,
      id ? o.repo.customerCounts(id) : null,
      id ? o.repo.listConsents(id) : [],
      id ? o.repo.mergeCandidatesOf(id) : [],
      id ? o.crm.listInquiries(id) : [],
      id ? o.crm.dispatchesFor(id, 3) : [],
      focus ? o.repo.labelLog(focus.message_id) : [],
      claude(),
    ]);
    return renderThread({
      customer,
      focus,
      messages: shown,
      total: counts?.total ?? shown.length,
      identities: [...new Set(identities.map((x) => x.kind))],
      contact,
      tg,
      counts,
      consents,
      merges,
      inquiries: inquiries.slice(0, 3).map((q) => ({ inquiry_id: q.inquiry_id, created_at: q.created_at, status: q.status })),
      dispatches,
      log: entries,
      back,
      csrf: o.csrf,
      claude: enabled !== null,
      now: now(),
      paths,
      nav: await nav(paths.page),
      approvalsHref: o.approvalsHref ?? null,
      telegramSend: o.telegramSend === true,
      ...extra,
    });
  };

  /** Shared POST checks: form, CSRF, message id, who; answers the request itself when one fails. */
  const posted = async (req: IncomingMessage, res: ServerResponse) => {
    const form = await readForm(req, MAX_FORM_BYTES);
    if (!form) {
      await listPage(res, 400, DEFAULT_FILTERS, { error: "잘못된 요청입니다" });
      return null;
    }
    const back = safeBack(form.get("back"), paths);
    const m = await o.repo.getMessage(form.get("id") ?? "");
    const fail = async (status: number, error: string, draft?: LabelDraft | null) => {
      const page = m ? await threadPage(m.customer_id, m.message_id, back, { error, draft }) : null;
      if (page) send(res, status, page);
      else await listPage(res, status, DEFAULT_FILTERS, { error });
      return null;
    };
    if (!safeEqual(form.get("csrf") ?? "", o.csrf)) return fail(403, "화면을 새로 고친 뒤 다시 저장해 주세요");
    if (!m) return fail(404, "메시지가 없습니다");
    const by = (form.get("by") ?? "").trim().slice(0, 80);
    return { form, back, m, by, fail };
  };
  const done = (res: ServerResponse, m: StoredMessage, back: string | null, what: string) =>
    send(res, 303, "", "text/plain; charset=utf-8", { Location: threadHref(paths, m.customer_id, m.message_id, back, what) });

  return async (req, res, url) => {
    if (req.method === "GET" && url.pathname === paths.page) {
      await listPage(res, 200, parseFilters(url.searchParams));
      return true;
    }
    if (req.method === "GET" && url.pathname === paths.thread) {
      const back = safeBack(url.searchParams.get("back"), paths);
      const page = await threadPage(url.searchParams.get("customer") || null, url.searchParams.get("focus") || null, back, { message: DONE[url.searchParams.get("done") ?? ""] ?? null });
      if (page) send(res, 200, page);
      else await listPage(res, 404, DEFAULT_FILTERS, { error: "고객이나 메시지를 찾지 못했습니다" });
      return true;
    }
    if (req.method === "POST" && url.pathname === paths.label) {
      const p = await posted(req, res);
      if (!p) return true;
      const draft = draftFrom(p.form, p.m.state);
      if (p.m.direction !== "in") return (await p.fail(400, "고객 메시지만 분류합니다"), true);
      if (!p.by) return (await p.fail(400, "담당자 이름을 적어 주세요", draft), true);
      let labels: LabelHit[];
      try {
        labels = manualLabels(p.m, draft);
      } catch (err) {
        if (err instanceof InputError) return (await p.fail(400, err.message, draft), true);
        throw err;
      }
      // an opt-out the staff member adds is recorded as a withdrawal, as the classifier's is; removing the label withdraws nothing
      const addsOptOut = draft.labels.includes("other.opt_out") && !p.m.labels.some((h) => h.label === "other.opt_out") && p.m.customer_id;
      const consent: ConsentRecord | null = addsOptOut
        ? { customer_id: p.m.customer_id!, channel: p.m.channel, purpose: "all", status: "revoked", method: "staff_relabel", evidence: p.m.message_id, recorded_by: p.by, at: p.m.sent_at }
        : null;
      await o.repo.relabel(p.m.message_id, { labels, state: draft.state, by: p.by, note: draft.note || null, consent });
      done(res, p.m, p.back, "label");
      return true;
    }
    if (req.method === "POST" && url.pathname === paths.state) {
      const p = await posted(req, res);
      if (!p) return true;
      const state = p.form.get("state") ?? "";
      if (!(MESSAGE_STATES as readonly string[]).includes(state)) return (await p.fail(400, "처리 상태를 고르세요"), true);
      if (!p.by) return (await p.fail(400, "담당자 이름을 적어 주세요"), true);
      const note = (p.form.get("note") ?? "").trim().slice(0, 200) || null;
      await o.repo.setState(p.m.message_id, { state: state as MessageState, by: p.by, assignee: p.by, note });
      done(res, p.m, p.back, "state");
      return true;
    }
    if (req.method === "POST" && url.pathname === paths.claude) {
      const factory = await claude();
      if (!factory) return false; // the action does not exist while Claude is off
      const p = await posted(req, res);
      if (!p) return true;
      if (p.m.direction !== "in" || !p.m.text) return (await p.fail(400, "글이 있는 고객 메시지만 Claude 로 분류합니다"), true);
      if (!p.by) return (await p.fail(400, "담당자 이름을 적어 주세요"), true);
      let labels: LabelHit[];
      try {
        // the customer's names (stored, WhatsApp profile, Telegram) are masked in the copy Claude gets
        const names = p.m.customer_id ? ((await customerAliases(o.repo.db, [p.m.customer_id])).get(p.m.customer_id) ?? []) : [];
        labels = await factory().classify(p.m.text, names);
      } catch (err) {
        const name = (err as Error).name || "Error";
        log(`admin messages claude message=${p.m.message_id} error=${name}`);
        const pin = name === "AccountPinError";
        return (await p.fail(pin ? 400 : 502, pin ? `Claude 분류를 쓸 수 없습니다 — ${(err as Error).message}` : `Claude 분류에 실패했습니다 (${name}) — 분류는 바뀌지 않았습니다`), true);
      }
      await o.repo.setLabels(p.m.message_id, labels, { source: "claude", actor: p.by, note: "Claude 재분류" });
      done(res, p.m, p.back, "claude");
      return true;
    }
    return false;
  };
}
