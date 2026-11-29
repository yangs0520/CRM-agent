/**
 * Google Drive access for the ERP's day-close ledger (kit 0.10.0, docs/BUYER_LINK_REVIEW.md, Q88 phase 1): the CRM VM
 * reads `재고관리대장_원장_마감_YYYYMMDD.json` from the Drive folder the ERP's PC syncs. The folder belongs to another
 * Google account, so it is shared (Viewer) with a dedicated, role-less service account of the CRM project,
 * `g9-crm-drive@<project>.iam.gserviceaccount.com` - not with the VM's own account: Google refuses a short-lived token of
 * a service account that mints another token for the same account (FAILED_PRECONDITION).
 *
 *   1. the VM's token from the metadata server (cloud/gcs.ts metadataTokenProvider) and the project id
 *      (computeMetadata/v1/project/project-id; ERP_DRIVE_SA names the account instead)
 *   2. IAM Credentials generateAccessToken for g9-crm-drive: scope drive.readonly, 900 s, cached until 60 s before it
 *      expires (the VM's account holds roles/iam.serviceAccountTokenCreator on g9-crm-drive only - bootstrap.sh)
 *   3. Drive API v3 with that token: files.get on the folder, files.list of its children (at most 5 pages of 200, newest
 *      modified first) filtered to the close files by name (NFC first: Drive may hand back a decomposed Hangul name),
 *      and the chosen file's bytes (alt=media) with a running cap of 64 MiB and a 120 s deadline
 *
 * No key file anywhere. The VM's token goes to IAM Credentials only, the Drive token to Drive only; neither is put into
 * an error, a log line, a return value or the database, and no URL carries one. Errors are ErpDriveError: a kind, where
 * it failed (metadata · iam · drive), the HTTP status and a Korean message with what to check - Google's own error text
 * is not copied, only its reason code (letters and "_"). A network failure names the error class and the codes under it
 * ("TypeError · ECONNREFUSED"), never fetch's message (it can hold the URL).
 */
import { GcsError, metadataTokenProvider, type TokenProvider } from "../cloud/gcs.js";
import { networkCauseCodes } from "../telegram/bot-api.js";
import { ConfigError } from "../whatsapp/config.js";
import { cleanText, kstDay, ledgerDate } from "./ledger.js";

export const DRIVE_API_BASE = "https://www.googleapis.com/drive/v3";
export const IAMCRED_API_BASE = "https://iamcredentials.googleapis.com/v1";
export const GCE_METADATA_BASE = "http://metadata.google.internal/computeMetadata/v1";
/** The dedicated account the ERP folder is shared with (its e-mail: <id>@<project>.iam.gserviceaccount.com). */
export const ERP_DRIVE_SA_ID = "g9-crm-drive";
export const DRIVE_READONLY_SCOPE = "https://www.googleapis.com/auth/drive.readonly";
/** The ERP's day-close copy of the ledger; the date in the name picks the newest. */
export const ERP_CLOSE_FILE_RE = /^재고관리대장_원장_마감_(\d{8})\.json$/u;
/** A Drive folder id (ERP_DRIVE_FOLDER). */
export const ERP_DRIVE_FOLDER_RE = /^[A-Za-z0-9_-]{10,200}$/u;
export const ERP_DRIVE_MAX_BYTES = 64 * 1024 * 1024;
export const ERP_DRIVE_TIMEOUT_MS = 30_000;
export const ERP_DRIVE_DOWNLOAD_TIMEOUT_MS = 120_000;
export const ERP_DRIVE_PAGE_SIZE = 200;
export const ERP_DRIVE_MAX_PAGES = 5;
/** Waits before the second and third try of a call that got 429, 5xx or no answer. */
export const ERP_DRIVE_RETRY_DELAYS_MS: readonly number[] = [1_000, 3_000];

const FOLDER_MIME = "application/vnd.google-apps.folder";
const TOKEN_LIFETIME_S = 900;
const TOKEN_EARLY_MS = 60_000;
/** Listing and metadata replies (200 files are some 60 KB). */
const JSON_MAX_BYTES = 8 * 1024 * 1024;
const ERROR_BODY_MAX_BYTES = 64 * 1024;
const DRIVE_ID_RE = /^[A-Za-z0-9_-]{1,200}$/u;
const SA_EMAIL_RE = /^[a-z][a-z0-9-]{4,28}[a-z0-9]@[a-z0-9][a-z0-9.-]{0,98}[a-z0-9]\.iam\.gserviceaccount\.com$/u;
/** A project id, optionally domain-scoped ("example.com:my-project"). */
const PROJECT_ID_RE = /^(?:([a-z0-9][a-z0-9.-]{0,61}[a-z0-9]):)?([a-z][a-z0-9-]{4,28}[a-z0-9])$/u;
const REASON_RE = /^[A-Za-z_]{2,60}$/u;

/**
 * AUTH = refused credentials (IAM: the VM may not mint g9-crm-drive's token; Drive: 401/403 - the folder is not shared
 * with g9-crm-drive, or the Drive API is off); NOT_FOUND = Drive 404 (no such folder, or not shared - Drive does not
 * say which); INPUT = the id names a file, not a folder; NETWORK = no answer, a timeout, or 429/5xx after the retries;
 * TOO_LARGE = a file over 64 MiB; PROTOCOL = a reply that is not the API's shape, or another refused request.
 */
export type ErpDriveErrorKind = "AUTH" | "NOT_FOUND" | "INPUT" | "NETWORK" | "TOO_LARGE" | "PROTOCOL";
/** Where it failed: the metadata server (the VM's token, the project id), IAM Credentials (the Drive token) or Drive. */
export type ErpDriveStep = "metadata" | "iam" | "drive";

export class ErpDriveError extends Error {
  override name = "ErpDriveError";
  constructor(
    readonly kind: ErpDriveErrorKind,
    message: string,
    readonly step: ErpDriveStep,
    /** HTTP status; 0 = no response. */
    readonly status = 0,
    /** Google's reason code of a refusal ("accessNotConfigured", "FAILED_PRECONDITION"), letters and "_" only. */
    readonly reason: string | null = null,
  ) {
    super(message);
  }
}

/**
 * Drive refused or did not find the folder (401 · 403 · 404): the remedy is to share it with g9-crm-drive - not when
 * the Drive API is switched off, and not for IAM (the VM may not mint the token: bootstrap).
 */
export function driveNeedsShare(e: ErpDriveError): boolean {
  return e.step === "drive" && (e.kind === "AUTH" || e.kind === "NOT_FOUND") && !(e.reason !== null && API_OFF_REASONS.has(e.reason));
}

export interface DriveFolder {
  id: string;
  /** The folder's name, one line (shown to the operator). */
  name: string;
}

/** A close file as files.list describes it. */
export interface DriveCloseFile {
  id: string;
  /** NFC. */
  name: string;
  /** The date in the name (YYYY-MM-DD). */
  close_date: string;
  size: number | null;
  md5: string | null;
  /** ISO. */
  modified_at: string | null;
}

export interface DriveListing {
  /** The close files among the folder's children (any order). */
  files: DriveCloseFile[];
  /** Children listed (close files or not). */
  seen: number;
  pages: number;
  /** More pages were left after ERP_DRIVE_MAX_PAGES. */
  truncated: boolean;
}

/** What the sync and the commands use; tests may substitute it. */
export interface ErpDriveLike {
  /** The account the folder must be shared with (g9-crm-drive@<project>.iam.gserviceaccount.com). */
  serviceAccount(): Promise<string>;
  folder(folderId: string): Promise<DriveFolder>;
  listCloseFiles(folderId: string): Promise<DriveListing>;
  download(file: Pick<DriveCloseFile, "id" | "size">): Promise<Uint8Array>;
}

export interface ErpDriveClientOptions {
  /** The metadata server (default http://metadata.google.internal/computeMetadata/v1; tests: http on 127.0.0.1). */
  metadataBase?: string;
  /** IAM Credentials API (default https://iamcredentials.googleapis.com/v1). */
  iamBase?: string;
  /** Drive API v3 (default https://www.googleapis.com/drive/v3). */
  driveBase?: string;
  /** The account whose Drive token is minted (ERP_DRIVE_SA); default g9-crm-drive@<the metadata project>. */
  serviceAccount?: string | null;
  /** The VM's token (default from <metadataBase>/instance/service-accounts/default/token). */
  metadataTokens?: TokenProvider;
  fetch?: typeof fetch;
  /** Clock of the token cache (ms). */
  now?: () => number;
  /** Per metadata, IAM and Drive JSON call, retries included (default 30 s). */
  timeoutMs?: number;
  /** The whole download (default 120 s). */
  downloadTimeoutMs?: number;
  /** Download cap (default 64 MiB). */
  maxBytes?: number;
  retryDelaysMs?: readonly number[];
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
const LABEL: Readonly<Record<ErpDriveStep, string>> = { metadata: "메타데이터 서버", iam: "IAM Credentials", drive: "Drive API" };

/** An error's class name ("TypeError"), never its text. */
const className = (err: unknown): string => {
  const n = (err as { name?: unknown } | null)?.name;
  return typeof n === "string" && /^[A-Za-z][A-Za-z0-9_]{0,40}$/u.test(n) ? n : "Error";
};
/** "TypeError · ECONNREFUSED" (or the class name alone). */
const failureOf = (err: unknown): string => {
  const codes = networkCauseCodes(err);
  return codes ? `${className(err)} · ${codes}` : className(err);
};

/**
 * An API base as the client uses it (no trailing slash), or null when refused: https, or plain http on a loopback host
 * (test mocks) - no credentials, query or fragment.
 */
export function normalizeApiBase(base: string): string | null {
  let u: URL;
  try {
    u = new URL(base);
  } catch {
    return null;
  }
  const loopback = u.hostname === "127.0.0.1" || u.hostname === "localhost" || u.hostname === "[::1]";
  if (u.protocol !== "https:" && !(u.protocol === "http:" && loopback)) return null;
  if (u.username || u.password || u.search || u.hash) return null;
  return u.origin + u.pathname.replace(/\/+$/u, "");
}

/**
 * The folder id from what the operator pastes: the id itself, or a Drive folder URL
 * (https://drive.google.com/drive/folders/<id>?usp=sharing, …/drive/u/0/folders/<id>, …/open?id=<id>). Null otherwise.
 */
export function parseDriveFolder(input: string | null | undefined): string | null {
  const s = (input ?? "").trim();
  if (ERP_DRIVE_FOLDER_RE.test(s)) return s;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.hostname !== "drive.google.com" || u.username || u.password) return null;
  const m = /\/folders\/([A-Za-z0-9_-]+)\/?$/u.exec(u.pathname);
  const id = m ? m[1]! : u.pathname === "/open" ? u.searchParams.get("id") : null;
  return id && ERP_DRIVE_FOLDER_RE.test(id) ? id : null;
}

/** The close date in a file name ("재고관리대장_원장_마감_20261015.json" → "2026-10-15"); null for another name. */
export function closeDateOfName(name: string): string | null {
  const m = ERP_CLOSE_FILE_RE.exec(name.normalize("NFC"));
  return m ? ledgerDate(m[1]!) : null;
}

/** g9-crm-drive's e-mail in a project ("example.com:p" is a domain-scoped project: …@p.example.com.iam…). */
export function driveServiceAccount(projectId: string): string | null {
  const m = PROJECT_ID_RE.exec(projectId.trim());
  if (!m) return null;
  return `${ERP_DRIVE_SA_ID}@${m[2]}${m[1] ? `.${m[1]}` : ""}.iam.gserviceaccount.com`;
}

/** The latest close date a file name may carry at `now`: tomorrow in Korea. */
export const latestCloseDate = (now: Date): string => kstDay(new Date(now.getTime() + 86_400_000));

/** The close file to import, and the files passed over for a date in the future. */
export interface CloseFileChoice {
  /** The newest close file not dated after tomorrow (KST); null when none is left. */
  file: DriveCloseFile | null;
  /** Close files whose name carries a date after tomorrow (KST). */
  future: number;
  /** "날짜가 미래인 파일 n개 무시" when some were passed over (the import row, `crm erp-drive check`); else null. */
  warning: string | null;
}

/**
 * The close file to import at `now`: the latest date in the name, then the latest modifiedTime. A name dated after
 * tomorrow (KST) is passed over and counted - a typo ("2027…" for "2026…") would otherwise win every pass until that day.
 */
export function chooseCloseFile(files: readonly DriveCloseFile[], now: Date): CloseFileChoice {
  const last = latestCloseDate(now);
  const usable = files.filter((f) => f.close_date <= last);
  const future = files.length - usable.length;
  const t = (f: DriveCloseFile) => (f.modified_at ? Date.parse(f.modified_at) : -Infinity);
  const file = [...usable].sort((a, b) => b.close_date.localeCompare(a.close_date) || t(b) - t(a) || a.id.localeCompare(b.id))[0] ?? null;
  return { file, future, warning: future ? `날짜가 미래인 파일 ${future}개 무시` : null };
}

/** The newest close file at `now` (default: this moment) as chooseCloseFile picks it; null when there is none. */
export function pickNewest(files: readonly DriveCloseFile[], now: Date = new Date()): DriveCloseFile | null {
  return chooseCloseFile(files, now).file;
}

/** One files.list item as a close file, or null (another name, a Google Docs type, a malformed entry). */
function closeFile(f: unknown): DriveCloseFile | null {
  if (!isObject(f) || typeof f.id !== "string" || !DRIVE_ID_RE.test(f.id) || typeof f.name !== "string") return null;
  if (typeof f.mimeType === "string" && f.mimeType.startsWith("application/vnd.google-apps.")) return null;
  const name = f.name.normalize("NFC");
  const date = closeDateOfName(name);
  if (!date) return null;
  const size =
    typeof f.size === "string" && /^[0-9]{1,15}$/u.test(f.size) ? Number(f.size)
    : typeof f.size === "number" && Number.isSafeInteger(f.size) && f.size >= 0 ? f.size
    : null;
  const md5 = typeof f.md5Checksum === "string" && /^[0-9a-f]{32}$/iu.test(f.md5Checksum) ? f.md5Checksum.toLowerCase() : null;
  const modified = typeof f.modifiedTime === "string" && !Number.isNaN(Date.parse(f.modifiedTime)) ? new Date(f.modifiedTime).toISOString() : null;
  return { id: f.id, name, close_date: date, size, md5, modified_at: modified };
}

/** Google's reason code of an error reply: error.errors[0].reason, a details reason, or error.status. */
async function errorReason(res: Response): Promise<string | null> {
  let text = "";
  try {
    text = (await readCapped(res, ERROR_BODY_MAX_BYTES, "drive")).toString("utf8");
  } catch {
    await res.body?.cancel().catch(() => {});
    return null;
  }
  let body: unknown = null;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  const e = isObject(body) && isObject(body.error) ? body.error : null;
  if (!e) return null;
  const first = Array.isArray(e.errors) && isObject(e.errors[0]) ? e.errors[0].reason : null;
  const detail = Array.isArray(e.details) ? e.details.map((d) => (isObject(d) ? d.reason : null)).find((r) => typeof r === "string") : null;
  for (const r of [first, detail, e.status]) if (typeof r === "string" && REASON_RE.test(r)) return r;
  return null;
}

const RATE_REASONS = new Set(["userRateLimitExceeded", "rateLimitExceeded", "RATE_LIMIT_EXCEEDED", "RESOURCE_EXHAUSTED"]);
const API_OFF_REASONS = new Set(["accessNotConfigured", "SERVICE_DISABLED"]);

/** "원장 파일이 상한 64 MB 를 넘습니다 — 불러오지 않았습니다" (KB below 1 MiB). */
export function tooLargeText(max: number): string {
  const cap = max >= 1048576 ? `${Math.round(max / 1048576)} MB` : `${Math.max(1, Math.round(max / 1024))} KB`;
  return `원장 파일이 상한 ${cap} 를 넘습니다 — 불러오지 않았습니다`;
}

/** The body bytes, reading at most `max` (one byte more cancels the stream: TOO_LARGE). */
async function readCapped(res: Response, max: number, step: ErpDriveStep): Promise<Buffer> {
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader();
  const chunks: Buffer[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      throw new ErpDriveError("TOO_LARGE", tooLargeText(max), step, res.status);
    }
    chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
  }
  return Buffer.concat(chunks, size);
}

interface SendOpts {
  signal: AbortSignal;
  seconds: number;
  /** The bearer token of the call (none for the metadata server). */
  token?: () => Promise<string>;
  /** Forget the token after a 401 (the call is then made once more with a fresh one). */
  invalidate?: () => void;
}

export class ErpDriveClient implements ErpDriveLike {
  readonly metadataBase: string;
  readonly iamBase: string;
  readonly driveBase: string;
  readonly #fetch: typeof fetch;
  readonly #now: () => number;
  readonly #timeoutMs: number;
  readonly #downloadTimeoutMs: number;
  readonly #maxBytes: number;
  readonly #delays: readonly number[];
  readonly #metadata: TokenProvider;
  #account: string | null;
  #accountInflight: Promise<string> | null = null;
  #drive: { token: string; until: number } | null = null;
  #driveInflight: Promise<string> | null = null;
  #mints = 0;

  constructor(opts: ErpDriveClientOptions = {}) {
    const base = (v: string | undefined, fallback: string, what: string): string => {
      if (v === undefined) return fallback;
      const b = normalizeApiBase(v);
      if (b === null) throw new RangeError(`${what} must be https (or http on 127.0.0.1)`);
      return b;
    };
    // the real metadata server is plain http on its own name: allowed as the default, never as an override
    this.metadataBase = base(opts.metadataBase, GCE_METADATA_BASE, "metadata base");
    this.iamBase = base(opts.iamBase, IAMCRED_API_BASE, "IAM Credentials base");
    this.driveBase = base(opts.driveBase, DRIVE_API_BASE, "Drive API base");
    if (opts.serviceAccount && !SA_EMAIL_RE.test(opts.serviceAccount)) throw new RangeError("service account is not a service account e-mail");
    this.#account = opts.serviceAccount || null;
    this.#fetch = opts.fetch ?? fetch;
    this.#now = opts.now ?? Date.now;
    this.#timeoutMs = opts.timeoutMs ?? ERP_DRIVE_TIMEOUT_MS;
    this.#downloadTimeoutMs = opts.downloadTimeoutMs ?? ERP_DRIVE_DOWNLOAD_TIMEOUT_MS;
    this.#maxBytes = opts.maxBytes ?? ERP_DRIVE_MAX_BYTES;
    this.#delays = (opts.retryDelaysMs ?? ERP_DRIVE_RETRY_DELAYS_MS).filter((ms) => Number.isFinite(ms) && ms >= 0);
    this.#metadata =
      opts.metadataTokens ??
      metadataTokenProvider({ url: `${this.metadataBase}/instance/service-accounts/default/token`, fetch: this.#fetch, now: this.#now, timeoutMs: this.#timeoutMs });
  }

  /** How many Drive tokens were minted (tests: the cache). */
  mints(): number {
    return this.#mints;
  }

  /** g9-crm-drive's e-mail: ERP_DRIVE_SA, else built from the project id the metadata server gives (cached). */
  async serviceAccount(): Promise<string> {
    if (this.#account) return this.#account;
    this.#accountInflight ??= this.#projectAccount().finally(() => {
      this.#accountInflight = null;
    });
    return this.#accountInflight;
  }

  async folder(folderId: string): Promise<DriveFolder> {
    const id = this.#folderId(folderId);
    const q = new URLSearchParams({ fields: "id,name,mimeType", supportsAllDrives: "true" });
    const body = await this.#json("files.get", `${this.driveBase}/files/${id}?${q}`);
    if (!isObject(body) || typeof body.id !== "string" || typeof body.name !== "string") throw new ErpDriveError("PROTOCOL", "Drive files.get 응답 형식이 다릅니다", "drive", 200);
    if (body.mimeType !== FOLDER_MIME) throw new ErpDriveError("INPUT", "그 ID 는 폴더가 아니라 파일입니다 — 원장 파일이 든 Drive 폴더의 주소나 ID 를 적으세요", "drive", 200);
    return { id: body.id, name: cleanText(body.name, 120) ?? "(이름 없음)" };
  }

  /** The close files among the folder's children: at most 5 pages of 200, newest modified first. */
  async listCloseFiles(folderId: string): Promise<DriveListing> {
    const id = this.#folderId(folderId);
    const files: DriveCloseFile[] = [];
    let pageToken: string | null = null;
    let pages = 0;
    let seen = 0;
    do {
      const q = new URLSearchParams({
        q: `'${id}' in parents and trashed = false`,
        fields: "nextPageToken,files(id,name,size,md5Checksum,modifiedTime,mimeType)",
        orderBy: "modifiedTime desc",
        pageSize: String(ERP_DRIVE_PAGE_SIZE),
        supportsAllDrives: "true",
        includeItemsFromAllDrives: "true",
      });
      if (pageToken) q.set("pageToken", pageToken);
      const body = await this.#json("files.list", `${this.driveBase}/files?${q}`);
      pages += 1;
      if (!isObject(body) || (body.files !== undefined && !Array.isArray(body.files))) throw new ErpDriveError("PROTOCOL", "Drive files.list 응답 형식이 다릅니다", "drive", 200);
      for (const f of (body.files as unknown[] | undefined) ?? []) {
        seen += 1;
        const c = closeFile(f);
        if (c) files.push(c);
      }
      const next = body.nextPageToken;
      pageToken = typeof next === "string" && next.length > 0 && next.length <= 4096 && !/[\s\p{Cc}]/u.test(next) ? next : null;
    } while (pageToken !== null && pages < ERP_DRIVE_MAX_PAGES);
    return { files, seen, pages, truncated: pageToken !== null };
  }

  /** The file's bytes: at most 64 MiB (by files.list's size, Content-Length, then while reading), 120 s in all. */
  async download(file: Pick<DriveCloseFile, "id" | "size">): Promise<Uint8Array> {
    if (!DRIVE_ID_RE.test(file.id)) throw new RangeError("Drive file id has an unexpected shape");
    const max = this.#maxBytes;
    const tooLarge = (status: number) => new ErpDriveError("TOO_LARGE", tooLargeText(max), "drive", status);
    if (file.size !== null && file.size > max) throw tooLarge(0);
    const q = new URLSearchParams({ alt: "media", supportsAllDrives: "true" });
    return this.#deadline(this.#downloadTimeoutMs, async (signal, seconds) => {
      // a redirect is followed (fetch drops the Authorization header when it leaves the origin)
      const res = await this.#send("drive", "files.get(media)", `${this.driveBase}/files/${file.id}?${q}`, { method: "GET", redirect: "follow" }, this.#driveAuth(signal, seconds));
      const declared = Number(res.headers.get("content-length") ?? "");
      if (Number.isFinite(declared) && declared > max) {
        await res.body?.cancel().catch(() => {});
        throw tooLarge(res.status);
      }
      try {
        return new Uint8Array(await readCapped(res, max, "drive"));
      } catch (err) {
        if (err instanceof ErpDriveError) throw err;
        if (signal.aborted) throw new ErpDriveError("NETWORK", `Drive API 응답 없음 (files.get(media) · ${seconds}초)`, "drive", res.status);
        throw new ErpDriveError("NETWORK", `원장 파일을 끝까지 받지 못했습니다 (${failureOf(err)})`, "drive", res.status);
      }
    });
  }

  // ------------------------------------------------------------------ internals

  #folderId(folderId: string): string {
    if (!ERP_DRIVE_FOLDER_RE.test(folderId)) throw new RangeError("Drive folder id has an unexpected shape");
    return folderId;
  }

  /** `fn` under one deadline (an AbortSignal that fires after `ms`); the seconds are for messages. */
  async #deadline<T>(ms: number, fn: (signal: AbortSignal, seconds: number) => Promise<T>): Promise<T> {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), ms);
    try {
      return await fn(ctl.signal, Math.max(1, Math.round(ms / 1000)));
    } finally {
      clearTimeout(timer);
    }
  }

  #driveAuth(signal: AbortSignal, seconds: number): SendOpts {
    return {
      signal,
      seconds,
      token: () => this.#driveToken(),
      invalidate: () => {
        this.#drive = null;
      },
    };
  }

  /** A Drive JSON call (files.get, files.list) under the JSON deadline. */
  async #json(op: string, url: string): Promise<unknown> {
    return this.#deadline(this.#timeoutMs, async (signal, seconds) => {
      const res = await this.#send("drive", op, url, { method: "GET", headers: { Accept: "application/json" }, redirect: "error" }, this.#driveAuth(signal, seconds));
      let text: string;
      try {
        text = (await readCapped(res, JSON_MAX_BYTES, "drive")).toString("utf8");
      } catch (err) {
        if (err instanceof ErpDriveError) throw new ErpDriveError("PROTOCOL", `Drive ${op} 응답이 너무 큽니다`, "drive", res.status);
        if (signal.aborted) throw new ErpDriveError("NETWORK", `Drive API 응답 없음 (${op} · ${seconds}초)`, "drive", res.status);
        throw new ErpDriveError("NETWORK", `Drive ${op} 응답을 읽지 못했습니다 (${className(err)})`, "drive", res.status);
      }
      try {
        return JSON.parse(text) as unknown;
      } catch {
        throw new ErpDriveError("PROTOCOL", `Drive ${op} 응답이 JSON 이 아닙니다`, "drive", res.status);
      }
    });
  }

  /** The VM's own token (metadata server). */
  async #vmToken(): Promise<string> {
    try {
      return await this.#metadata.token();
    } catch (err) {
      const status = err instanceof GcsError ? err.status : 0;
      throw new ErpDriveError("NETWORK", `메타데이터 서버에서 VM 토큰을 받지 못했습니다 (${status ? `HTTP ${status}` : "응답 없음"})`, "metadata", status);
    }
  }

  async #projectAccount(): Promise<string> {
    const text = await this.#deadline(this.#timeoutMs, async (signal, seconds) => {
      const res = await this.#send("metadata", "프로젝트 ID", `${this.metadataBase}/project/project-id`, { method: "GET", headers: { "Metadata-Flavor": "Google" }, redirect: "error" }, { signal, seconds });
      try {
        return (await readCapped(res, 4096, "metadata")).toString("utf8").trim();
      } catch {
        throw new ErpDriveError("PROTOCOL", "메타데이터 서버의 프로젝트 ID 응답을 읽지 못했습니다", "metadata", res.status);
      }
    });
    const account = driveServiceAccount(text);
    if (!account) throw new ErpDriveError("PROTOCOL", "메타데이터 서버의 프로젝트 ID 형식이 다릅니다", "metadata", 200);
    this.#account = account;
    return account;
  }

  /** g9-crm-drive's Drive token: cached until 60 s before it expires; concurrent callers share one mint. */
  async #driveToken(): Promise<string> {
    if (this.#drive && this.#now() < this.#drive.until) return this.#drive.token;
    this.#driveInflight ??= this.#mint().finally(() => {
      this.#driveInflight = null;
    });
    return this.#driveInflight;
  }

  async #mint(): Promise<string> {
    const account = await this.serviceAccount();
    const url = `${this.iamBase}/projects/-/serviceAccounts/${encodeURIComponent(account)}:generateAccessToken`;
    const body = JSON.stringify({ scope: [DRIVE_READONLY_SCOPE], lifetime: `${TOKEN_LIFETIME_S}s` });
    const reply = await this.#deadline(this.#timeoutMs, async (signal, seconds) => {
      const res = await this.#send(
        "iam",
        "generateAccessToken",
        url,
        { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body, redirect: "error" },
        { signal, seconds, token: () => this.#vmToken(), invalidate: () => this.#metadata.invalidate() },
      );
      try {
        return JSON.parse((await readCapped(res, 64 * 1024, "iam")).toString("utf8")) as unknown;
      } catch {
        throw new ErpDriveError("PROTOCOL", "IAM Credentials generateAccessToken 응답이 JSON 이 아닙니다", "iam", res.status);
      }
    });
    const token = isObject(reply) && typeof reply.accessToken === "string" ? reply.accessToken : "";
    if (!/^[\x21-\x7e]{16,4096}$/u.test(token)) throw new ErpDriveError("PROTOCOL", "IAM Credentials generateAccessToken 응답에 토큰이 없습니다", "iam", 200);
    const expires = isObject(reply) && typeof reply.expireTime === "string" ? Date.parse(reply.expireTime) : Number.NaN;
    const now = this.#now();
    const until = Number.isNaN(expires) ? now + (TOKEN_LIFETIME_S * 1000 - TOKEN_EARLY_MS) : Math.max(now + 5_000, expires - TOKEN_EARLY_MS);
    this.#mints += 1;
    this.#drive = { token, until };
    return token;
  }

  /**
   * One call with its retries: a 401 once more with a fresh token; 429, 5xx (and Drive's rate-limit 403) and a call
   * that got no answer after each of the delays. Returns a 2xx response; anything else is an ErpDriveError.
   */
  async #send(step: ErpDriveStep, op: string, url: string, init: RequestInit, opts: SendOpts): Promise<Response> {
    let refreshed = false;
    for (let attempt = 0; ; attempt++) {
      const headers: Record<string, string> = { ...(init.headers as Record<string, string> | undefined) };
      if (opts.token) headers.Authorization = `Bearer ${await opts.token()}`;
      let res: Response;
      try {
        res = await this.#fetch(url, { ...init, headers, signal: opts.signal });
      } catch (err) {
        if (opts.signal.aborted) throw new ErpDriveError("NETWORK", `${LABEL[step]} 응답 없음 (${op} · ${opts.seconds}초)`, step);
        // no answer came (refused, reset, unreachable): every call here only reads or mints a token, so it is repeated
        if (attempt < this.#delays.length) {
          await sleep(this.#delays[attempt]!);
          continue;
        }
        throw new ErpDriveError("NETWORK", `${LABEL[step]} 에 닿지 못했습니다 (${op} · ${failureOf(err)}${attempt ? ` · ${attempt + 1}번 시도` : ""})`, step);
      }
      if (res.ok) return res;
      const reason = await errorReason(res);
      if (res.status === 401 && opts.invalidate && !refreshed) {
        refreshed = true;
        opts.invalidate();
        continue;
      }
      const rate = res.status === 429 || res.status >= 500 || (res.status === 403 && reason !== null && RATE_REASONS.has(reason));
      if (rate && attempt < this.#delays.length) {
        await sleep(this.#delays[attempt]!);
        continue;
      }
      throw this.#httpError(step, op, res.status, reason, rate);
    }
  }

  #httpError(step: ErpDriveStep, op: string, status: number, reason: string | null, rate: boolean): ErpDriveError {
    const code = `HTTP ${status}${reason ? ` ${reason}` : ""}`;
    const error = (kind: ErpDriveErrorKind, message: string) => new ErpDriveError(kind, message, step, status, reason);
    if (rate) return error("NETWORK", `${LABEL[step]} 이(가) 지금 답하지 못합니다 (${op} · ${code}) — 잠시 뒤 다시 시도합니다`);
    if (step === "metadata") return error("NETWORK", `메타데이터 서버 ${code} (${op})`);
    if (step === "iam") {
      // FAILED_PRECONDITION is also what Google answers when an account tries to mint its own token
      if (status === 401 || status === 403 || status === 404 || (status === 400 && reason === "FAILED_PRECONDITION")) {
        const id = (this.#account ?? ERP_DRIVE_SA_ID).split("@")[0];
        return error("AUTH", `VM 서비스 계정이 ${id} 의 토큰을 만들 권한이 없습니다 — Cloud Shell 에서 bootstrap 을 다시 실행하세요 (${code})`);
      }
      return error("PROTOCOL", `IAM Credentials 가 요청을 받지 않았습니다 (${code})`);
    }
    const account = this.#account ?? `${ERP_DRIVE_SA_ID}@…`;
    if ((status === 401 || status === 403) && reason !== null && API_OFF_REASONS.has(reason)) {
      return error("AUTH", `Drive API 가 이 프로젝트에서 꺼져 있습니다 — Cloud Shell 에서 bootstrap 을 다시 실행하세요 (${code})`);
    }
    if (status === 401 || status === 403) return error("AUTH", `Drive 가 열어 주지 않습니다 (${op} · ${code}) — 폴더를 CRM 서비스 계정 ${account} 에 '뷰어'로 공유했는지 확인하세요`);
    if (status === 404) return error("NOT_FOUND", `Drive 에 그 폴더 · 파일이 없거나 보이지 않습니다 (${op} · ${code}) — 폴더 ID 와, 폴더를 ${account} 에 '뷰어'로 공유했는지 확인하세요`);
    return error("PROTOCOL", `Drive API 가 요청을 받지 않았습니다 (${op} · ${code})`);
  }
}

type Env = Readonly<Record<string, string | undefined>>;

/** An endpoint override from the environment: unset = `fallback`; else https (or http on 127.0.0.1) - ConfigError otherwise. */
function baseFromEnv(env: Env, name: string, fallback: string): string {
  const raw = (env[name] ?? "").trim();
  if (!raw) return fallback;
  const base = normalizeApiBase(raw);
  if (base === null) throw new ConfigError(`${name} must be an https URL without credentials or query (http only on 127.0.0.1 for tests)`);
  return base;
}

/**
 * The Drive client of the VM: ERP_DRIVE_SA (default g9-crm-drive@<project>), and for tests ERP_METADATA_BASE,
 * ERP_IAMCRED_API_BASE and ERP_DRIVE_API_BASE (https, or http on 127.0.0.1).
 */
export function erpDriveClientFromEnv(env: Env, opts: Omit<ErpDriveClientOptions, "metadataBase" | "iamBase" | "driveBase" | "serviceAccount"> = {}): ErpDriveClient {
  const account = (env.ERP_DRIVE_SA ?? "").trim();
  if (account && !SA_EMAIL_RE.test(account)) throw new ConfigError("ERP_DRIVE_SA must be a service account e-mail (g9-crm-drive@<project>.iam.gserviceaccount.com)");
  const metadata = (env.ERP_METADATA_BASE ?? "").trim();
  return new ErpDriveClient({
    ...opts,
    ...(metadata ? { metadataBase: baseFromEnv(env, "ERP_METADATA_BASE", GCE_METADATA_BASE) } : {}),
    iamBase: baseFromEnv(env, "ERP_IAMCRED_API_BASE", IAMCRED_API_BASE),
    driveBase: baseFromEnv(env, "ERP_DRIVE_API_BASE", DRIVE_API_BASE),
    serviceAccount: account || null,
  });
}
