/**
 * The public privacy policy page (`crm privacy-page`, PRD §3 D23): Meta asks every app for a privacy policy URL, and
 * `sudo g9crm privacy` installs this page as /srv/g9-crm/public/privacy.html, served at <CRM_PUBLIC_URL>/privacy. The
 * same address serves the Telegram bot (kit 0.9.0): it can go on the bot's description and business cards.
 *
 * One complete HTML document, Korean first and then English, describing what the CRM actually does with WhatsApp and
 * Telegram data (what is received, why, where it is kept, who else processes it, how long, the person's rights) - for
 * Telegram: the Business-mode chats of the company account, edits and deletions kept with a mark (an edited message
 * with its earlier versions, the newest 10 - storage/telegram.ts TG_EDITS_KEPT - a replaced attachment's earlier file
 * included), attachments up to 20 MB stored in the Seoul bucket (kit 0.12.11: a screen copy of a customer's photo or image
 * file too, at most 600 KB - the file itself when that small, else a smaller size Telegram made - seen by approvers and
 * staff only and deleted after 14 days - messages/previews.ts), the raw webhook updates deleted after 30 days, /stop;
 * since kit 0.10.0 also the company account's contact list (read to match contacts to buyers, only the matched entries
 * kept: name, phone number, username, Telegram id) and messages sent from the company account only after staff
 * approved them (never automatically); and what the AI service gets (the inquiry parser's copy and the Claude relabel's), said without over-claiming: the
 * customer's names masked (stored, WhatsApp profile, Telegram name and username - messages/aliases.ts; privacy.ts
 * maskNameWords, which leaves a name word that is also a car make or model, so the page says that too) and the contact
 * details privacy.ts redactPii recognizes, named by examples that always hold: e-mail addresses, messenger ids, phone
 * numbers written with "+" and a country code or with "tel" right in front. The parser's copy keeps digit runs (years,
 * amounts), so a number redactPii does not recognize reaches it as written - bare digits ("90 123 45 67"), "00971 …",
 * a label it does not know ("phone number:", "номер телефона") - and the page says such contact details may be sent
 * as written. The only inputs are the company name, a contact e-mail address and the date; they
 * are validated (no control or format characters, no angle brackets) and HTML-escaped wherever they appear. No
 * scripts, no external resources (fonts, images, styles),
 * no links outside the page: inline CSS only, so the page works under a `default-src 'none'; style-src 'unsafe-inline'`
 * policy.
 */
import { ConfigError } from "./config.js";

export interface PrivacyPageInput {
  company: string;
  contact: string;
  /** Effective date, YYYY-MM-DD. */
  date: string;
}

export const PRIVACY_EMAIL_RE = /^[^\s@<>]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}$/u;
export const COMPANY_MAX = 80;
const UNSAFE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}<>]/u;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/u;

/** Python html.escape(quote=True). */
const esc = (value: string): string =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");

/** Checked page inputs (ConfigError in Korean otherwise); `today` (KST date) when no date is given. */
export function checkPrivacyInput(raw: { company?: unknown; contact?: unknown; date?: unknown }, today: string): PrivacyPageInput {
  const company = typeof raw.company === "string" ? raw.company.trim() : "";
  const n = [...company].length;
  if (n < 1 || n > COMPANY_MAX) throw new ConfigError(`회사 이름(--company)은 1~${COMPANY_MAX}자입니다`);
  if (UNSAFE.test(company)) throw new ConfigError("회사 이름(--company)에 제어 문자나 < > 를 넣을 수 없습니다");
  const contact = typeof raw.contact === "string" ? raw.contact.trim() : "";
  if (!PRIVACY_EMAIL_RE.test(contact) || UNSAFE.test(contact)) throw new ConfigError("연락 이메일(--contact)이 이메일 주소 형식이 아닙니다");
  const date = raw.date === undefined || raw.date === "" ? today : raw.date;
  if (typeof date !== "string" || !DATE_RE.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`)) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) {
    throw new ConfigError("시행일(--date)은 YYYY-MM-DD 로 적습니다");
  }
  return { company, contact, date };
}

const CSS = `
:root{color-scheme:light dark}
body{margin:0;padding:24px 16px 48px;font:16px/1.65 system-ui,-apple-system,"Segoe UI","Apple SD Gothic Neo","Malgun Gothic",sans-serif;color:#1b1b1b;background:#fff}
main{max-width:760px;margin:0 auto}
h1{font-size:1.55em;line-height:1.3;margin:0 0 .3em}
h2{font-size:1.1em;margin:1.7em 0 .4em}
p,li{overflow-wrap:anywhere}
ul{padding-left:1.3em}
.meta{color:#555;margin:0 0 1.5em}
hr{border:0;border-top:1px solid #ddd;margin:3em 0}
a{color:#0b57d0}
@media (prefers-color-scheme:dark){body{color:#e6e6e6;background:#151515}.meta{color:#aaa}hr{border-top-color:#333}a{color:#8ab4f8}}
`.trim();

/** The page as one HTML document (UTF-8). Inputs must come from `checkPrivacyInput`. */
export function renderPrivacyPage(input: PrivacyPageInput): string {
  const company = esc(input.company);
  const contact = esc(input.contact);
  const date = esc(input.date);
  const ko = `<article lang="ko" id="ko">
<h1>개인정보 처리방침</h1>
<p class="meta">${company} · 시행일 ${date} · <a href="#en">English</a></p>

<h2>1. 운영자</h2>
<p>이 방침은 ${company}(이하 “회사”)가 WhatsApp · Telegram 으로 받은 개인정보를 어떻게 다루는지 설명합니다. 문의: ${contact}</p>

<h2>2. 받는 WhatsApp 정보</h2>
<ul>
<li>WhatsApp 전화번호</li>
<li>WhatsApp 프로필 이름</li>
<li>주고받은 메시지, 그리고 첨부 파일의 메타데이터(종류 · 크기 등)</li>
<li>회사 WhatsApp Business 앱의 연락처에 저장된 이름</li>
</ul>

<h2>3. 받는 Telegram 정보</h2>
<p>회사 Telegram 계정(Telegram Business)에 연결한 회사 봇을 통해 받습니다.</p>
<ul>
<li>Telegram 사용자 ID · @사용자 이름 · 프로필 이름 · 언어 설정</li>
<li>회사 Telegram 계정과의 1:1 대화 — 고객 메시지와 직원 답장, 수정 · 삭제 표시. 고친 메시지는 고치기 전 내용(최근 10개까지, 바꾼 첨부 파일 포함)도 함께 보관하고, 삭제된 메시지도 삭제 표시와 함께 보관합니다</li>
<li>첨부 파일(20MB 이하) — Google Cloud 서울 저장소에 보관합니다. 고객이 보낸 사진 · 그림 파일은 담당자(승인자 · 직원)가 CRM 화면에서 눌러서 볼 수 있도록 600KB 이하의 화면용 사본(파일이 작으면 그 파일 그대로, 크면 Telegram 이 만든 작은 크기)을 함께 만들고, 이 사본은 14일 뒤 지웁니다</li>
<li>전화번호 — 고객이 연락처를 공유할 때만</li>
</ul>
<p>회사 Telegram 계정의 연락처 목록도 읽습니다. 연락처를 회사의 바이어와 맞추는 데에만 쓰고, 바이어와 맞은 연락처만 보관합니다(이름 · 전화번호 · @사용자 이름 · Telegram 사용자 ID). 맞지 않은 연락처는 보관하지 않습니다.</p>
<p>회사 Telegram 계정으로는 담당자가 승인한 메시지만 보냅니다. 메시지를 자동으로 보내지 않습니다.</p>

<h2>4. 이용 목적</h2>
<ul>
<li>차량 문의에 답하기</li>
<li>견적 보내기</li>
<li>수출 거래 진행</li>
<li>대화 기록 보관</li>
</ul>

<h2>5. 보관 장소</h2>
<p>회사가 관리하는 Google Cloud 서울 리전의 서버에 보관합니다.</p>

<h2>6. 함께 처리하는 곳</h2>
<ul>
<li>Meta — WhatsApp 서비스 제공자로서 메시지를 전달합니다.</li>
<li>Telegram — Telegram 서비스 제공자로서 메시지를 전달합니다. Telegram 의 서버는 한국 밖에 있습니다.</li>
<li>AI 서비스 — 문의 내용을 읽는 데 도움을 받을 수 있습니다. 이때 고객 이름(프로필 이름 · Telegram 이름 · 사용자 이름)과 알아볼 수 있는 연락처(이메일 · 메신저 아이디, '+'와 국가 번호로 쓰거나 앞에 'tel'을 붙인 전화번호 등)는 가린 뒤 보냅니다. 알아보지 못한 연락처(예: 숫자만 쓴 전화번호)는 쓴 그대로 전달될 수 있습니다. 이름 가운데 차량 제조사나 차종 이름과 같은 낱말은 문의를 읽는 데 필요해 그대로 둡니다.</li>
</ul>

<h2>7. 보관 기간</h2>
<ul>
<li>WhatsApp 이 보낸 원본 알림(웹훅)은 30일 뒤 지웁니다.</li>
<li>Telegram 웹훅 원본(Telegram 이 보낸 원본 알림)도 30일 뒤 지웁니다.</li>
<li>대화 기록은 거래 관계가 이어지는 동안, 또는 삭제를 요청하실 때까지 보관합니다. 법령이 더 오래 보관하도록 정한 경우에는 그 기간 동안 보관합니다. Telegram 첨부 파일도 대화 기록과 같습니다.</li>
<li>사진 · 그림 파일의 화면용 사본은 14일 뒤 지웁니다.</li>
</ul>

<h2>8. 정보 주체의 권리</h2>
<p>내 정보의 열람 · 정정 · 삭제는 ${contact} 로 요청하실 수 있습니다. 메시지를 더 받고 싶지 않으면 STOP 이라고 답장하세요. Telegram 에서는 /stop 을 보내거나 담당자에게 요청하세요.</p>

<h2>9. 판매하지 않음</h2>
<p>회사는 개인정보를 팔지 않습니다.</p>

<h2>10. 변경</h2>
<p>이 방침이 바뀌면 이 페이지에 새 내용을 올리고 시행일을 바꿉니다. 시행일: ${date}</p>
</article>`;
  const en = `<article lang="en" id="en">
<h1>Privacy Policy</h1>
<p class="meta">${company} · Effective ${date} · <a href="#ko">한국어</a></p>

<h2>1. Who we are</h2>
<p>This policy explains how ${company} (“we”) handles personal data received through WhatsApp and Telegram. Contact: ${contact}</p>

<h2>2. WhatsApp data we receive</h2>
<ul>
<li>Your WhatsApp phone number</li>
<li>Your WhatsApp profile name</li>
<li>The messages we exchange, and metadata of their attachments (type, size and similar)</li>
<li>Names saved in the contacts of our WhatsApp Business app</li>
</ul>

<h2>3. Telegram data we receive</h2>
<p>We receive it through our bot connected to our company Telegram account (Telegram Business).</p>
<ul>
<li>Your Telegram user ID, @username, profile name and language setting</li>
<li>One-to-one chats with our company Telegram account — your messages and our staff's replies, with edits and deletions marked: an edited message keeps its earlier versions (up to the last 10, a replaced attachment included), and a deleted message is kept, marked as deleted</li>
<li>Attachments up to 20 MB — kept in our Google Cloud storage in Seoul. For photos and image files you send, a screen copy of at most 600 KB is also made (the file itself when it is that small, otherwise a smaller size made by Telegram) so that our staff can open it on the CRM screen; that copy is deleted after 14 days</li>
<li>Your phone number — only when you share your contact</li>
</ul>
<p>We also read the contact list of our company Telegram account. We use it only to match contacts to our buyers, and we keep only the contacts that match a buyer (name, phone number, @username and Telegram user ID). Contacts that do not match are not kept.</p>
<p>From our company Telegram account we send only messages that our staff approved. Messages are not sent automatically.</p>

<h2>4. Why we use it</h2>
<ul>
<li>To answer vehicle inquiries</li>
<li>To send quotes</li>
<li>To carry out export deals</li>
<li>To keep a record of the conversation</li>
</ul>

<h2>5. Where it is kept</h2>
<p>On servers we control on Google Cloud, in the Seoul region.</p>

<h2>6. Who else processes it</h2>
<ul>
<li>Meta — as the provider of WhatsApp, it delivers the messages.</li>
<li>Telegram — as the provider of Telegram, it delivers the messages. Telegram's servers are outside Korea.</li>
<li>An AI service may help us read inquiries. Your name (your profile name, your Telegram name and username) and the contact details we can recognize (e-mail addresses, messenger IDs, phone numbers written with + and a country code or with 'tel' in front, and the like) are masked before anything is sent to it. Contact details we do not recognize (for example a phone number written as digits only) may be sent as written. A word of your name that is also a car make or model name is left as it is, because the inquiry needs it.</li>
</ul>

<h2>7. How long we keep it</h2>
<ul>
<li>Raw webhook notifications from WhatsApp are deleted after 30 days.</li>
<li>Raw webhook updates from Telegram are deleted after 30 days too.</li>
<li>Conversation records are kept while our business relationship lasts, or until you ask us to delete them, unless the law requires us to keep them longer. Telegram attachments are kept the same way.</li>
<li>Screen copies of photos and image files are deleted after 14 days.</li>
</ul>

<h2>8. Your rights</h2>
<p>You can ask for access to, correction of or deletion of your data at ${contact}. Reply STOP to stop receiving messages from us. On Telegram, send /stop or ask our staff.</p>

<h2>9. We do not sell personal data</h2>
<p>We do not sell your personal data.</p>

<h2>10. Changes</h2>
<p>If this policy changes, we will post the new version on this page and update the date. Effective date: ${date}</p>
</article>`;
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>개인정보 처리방침 · Privacy Policy — ${company}</title>
<style>
${CSS}
</style>
</head>
<body>
<main>
${ko}
<hr>
${en}
</main>
</body>
</html>
`;
}
