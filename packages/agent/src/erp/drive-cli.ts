/**
 * The ERP day-close ledger commands (kit 0.10.0, docs/BUYER_LINK_REVIEW.md, Q88 phase 1). `sudo g9crm erp …` runs them:
 *
 *   crm erp-drive check --folder <ID|URL>   files.get on the folder → files.list → the newest close file (no database).
 *                                           stdout on success, always starting `폴더: <이름>`, then `최신 마감 원장: <파일>
 *                                           (<크기> · <수정 시각> 수정)` or `마감 원장 파일이 없습니다`. On a refusal (401 ·
 *                                           403 · 404) stderr names the account to share the folder with. Exit 0 ok, 1 Drive
 *                                           or network, 2 bad input (not a folder id or URL, or the id of a file)
 *   crm erp-drive account                   the account the folder is shared with (g9-crm-drive@<project>…; no database)
 *   crm erp-import [--file F] [--force]     one import now: the newest close file of ERP_DRIVE_FOLDER, or a local ledger
 *                                           JSON; one line - `ERP 원장 불러옴: <파일> · 바이어 n · 계약 n` / `바뀐 것 없음 — …`
 *                                           (stdout, exit 0) or `ERP 원장 불러오기 실패: …` (stderr, exit 1). --force imports
 *                                           the file even when the mirror already holds it
 *   crm erp-buyers-status [--brief]         the mirror's counts, the import it holds, the seller account's last four digits
 *                                           (kit 0.12.0) and the latest attempts (--brief: at most 4 lines, the [ERP 원장]
 *                                           block of `g9crm status`); reads ERP_DRIVE_FOLDER
 *                                           and ERP_DRIVE_INTERVAL_MIN only to say whether automatic reading is on
 *
 * Bad input is an ErpError (exit 2 with its Korean message), checked before anything is opened. Output carries file
 * names, counts, times and the service account's e-mail - never a buyer, a phone number or a token.
 */
import { existsSync, statSync } from "node:fs";
import { relinkBuyers } from "../buyers/link.js";
import type { Db, Queryable } from "../storage/db.js";
import { migrate } from "../storage/migrations.js";
import { ErpBuyerRepository, type ErpImportRow, type ErpMirrorStatus } from "./buyers.js";
import {
  driveNeedsShare,
  ERP_DRIVE_MAX_BYTES,
  ERP_DRIVE_MAX_PAGES,
  ERP_DRIVE_PAGE_SIZE,
  ErpDriveError,
  erpDriveClientFromEnv,
  chooseCloseFile,
  parseDriveFolder,
  type ErpDriveLike,
} from "./drive.js";
import { ErpError } from "./feed.js";
import { ERP_DRIVE_DEFAULT_INTERVAL_MIN, ErpDriveSync, importErpFile, type ErpSyncReport } from "./sync.js";

export const ERP_DRIVE_COMMANDS = ["erp-drive", "erp-import", "erp-buyers-status"] as const;
export type ErpDriveCommand = (typeof ERP_DRIVE_COMMANDS)[number];
type Values = Readonly<Record<string, string | boolean | undefined>>;
type Env = Readonly<Record<string, string | undefined>>;

export interface ErpDriveCliDeps {
  /** Opens CRM_DATABASE_URL (or --pglite); the command closes what it opened. */
  openDb: () => Promise<Db>;
  out?: (line: string) => void;
  err?: (line: string) => void;
  /** Clock (tests). */
  now?: () => Date;
  /** The Drive client (tests); default erpDriveClientFromEnv(env). */
  client?: ErpDriveLike;
  /** Runs in an import's transaction (default relinkBuyers: links of CRM customers to the new buyers). */
  onImported?: (q: Queryable) => Promise<void>;
}

/** The options that belong to these commands, and which command takes each. */
const OPTIONS: Readonly<Record<string, readonly ErpDriveCommand[]>> = {
  folder: ["erp-drive"],
  file: ["erp-import"],
  force: ["erp-import"],
  brief: ["erp-buyers-status"],
};

const SHARE_LINE = "이 폴더를 위 서비스 계정에 '뷰어'로 공유하세요";
const KST_MS = 9 * 3_600_000;
/** "2026-10-15 18:05 KST". */
const kst = (iso: string): string => `${new Date(Date.parse(iso) + KST_MS).toISOString().slice(0, 16).replace("T", " ")} KST`;

/** "512 바이트", "84.2 KB", "1.2 MB". */
export function formatBytes(n: number | null): string {
  if (n === null) return "크기 모름";
  if (n < 1024) return `${n} 바이트`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1048576).toFixed(1)} MB`;
}

/** The one line of `crm erp-import`. */
export function importLine(r: ErpSyncReport): string {
  if (r.status === "ok") return `ERP 원장 불러옴: ${r.file_name} · 바이어 ${r.buyers} · 계약 ${r.contracts}${r.warning ? ` · 경고: ${r.warning}` : ""}`;
  if (r.status === "unchanged") return `바뀐 것 없음 — ${r.file_name} 은(는) 이미 불러온 원장입니다 (바이어 ${r.buyers} · 계약 ${r.contracts}; 다시 불러오기: --force)`;
  return `ERP 원장 불러오기 실패: ${r.error}`;
}

const SOURCE: Readonly<Record<ErpImportRow["source"], string>> = { drive: "Google Drive", file: "파일" };

/** "재고관리대장_원장_마감_20261015.json (마감 2026-10-15 · Google Drive)". */
const fileText = (r: ErpImportRow): string => `${r.file_name} (${[r.close_date ? `마감 ${r.close_date}` : "", SOURCE[r.source]].filter(Boolean).join(" · ")})`;

/** One attempt: "2026-10-15 18:30 KST 성공 · <파일> · 바이어 79 · 계약 310" / "… 실패 · <파일> — <오류>". */
const attemptText = (r: ErpImportRow): string =>
  r.status === "ok" ? `${kst(r.imported_at)} 성공 · ${r.file_name} · 바이어 ${r.buyers} · 계약 ${r.contracts}` : `${kst(r.imported_at)} 실패 · ${r.file_name} — ${r.error ?? "알 수 없는 오류"}`;

/** A seller account change is shown this long (`· 바뀜 <KST 시각>`). */
export const SELLER_CHANGE_SHOWN_MS = 7 * 86_400_000;

/**
 * The seller line (kit 0.12.0, Q110): `판매자 계좌 …1234`, with `· 바뀜 <KST 시각>` for 7 days after the account changed
 * between two imports; `판매자 계좌 없음 …` when the ledger has none. Never more than the last four digits. Null before
 * any import wrote a seller row.
 */
export function sellerLine(s: ErpMirrorStatus, now: Date): string | null {
  const seller = s.seller;
  if (!seller) return null;
  if (!seller.account_last4) return "판매자 계좌 없음 — ERP 원장 판매자 설정(settings.seller)에 계좌가 없어 계좌가 든 초안은 거절합니다";
  const changed = seller.changed_at && now.getTime() - Date.parse(seller.changed_at) < SELLER_CHANGE_SHOWN_MS ? ` · 바뀜 ${kst(seller.changed_at)}` : "";
  return `판매자 계좌 …${seller.account_last4}${changed}`;
}

/**
 * The lines of `crm erp-buyers-status`. Brief (the [ERP 원장] block of `g9crm status`, at most 4 lines): the mirror, the
 * seller account (last four digits, kit 0.12.0), the latest attempt when it failed, the mirror's warning.
 */
export function buyersStatusLines(
  s: ErpMirrorStatus,
  recent: readonly ErpImportRow[],
  opts: { brief: boolean; folder?: string | null; intervalMin?: number | null; now?: Date },
): string[] {
  const held = s.current
    ? `바이어 ${s.buyers} · 계약 ${s.contracts} — ${fileText(s.current)} · 불러온 시각 ${kst(s.current.imported_at)}`
    : "아직 불러온 ERP 원장이 없습니다";
  const lastFailed = s.last && s.last.status === "failed" ? s.last : null;
  const seller = sellerLine(s, opts.now ?? new Date());
  if (opts.brief) {
    const lines = [held];
    if (seller) lines.push(seller);
    if (lastFailed) lines.push(`마지막 시도 실패 (${kst(lastFailed.imported_at)}): ${lastFailed.error ?? "알 수 없는 오류"}`);
    if (s.current?.warning) lines.push(`경고: ${s.current.warning}`);
    return lines.slice(0, 4);
  }
  const lines = [`ERP 원장 거울 (읽기 전용 — 원본은 ERP): ${held}`];
  if (seller) lines.push(`  ${seller}${s.seller?.previous_last4 && s.seller.changed_at ? ` (이전 …${s.seller.previous_last4})` : ""}`);
  if (s.current?.warning) lines.push(`  경고: ${s.current.warning}`);
  if (opts.folder) lines.push(`  자동 읽기: ${opts.intervalMin ?? ERP_DRIVE_DEFAULT_INTERVAL_MIN}분마다 · Drive 폴더 ${opts.folder}`);
  if (recent.length) {
    lines.push("  최근 시도:");
    for (const r of recent) lines.push(`    ${attemptText(r)}`);
  }
  return lines;
}

export async function erpDriveCommand(command: ErpDriveCommand, args: readonly string[], values: Values, env: Env, deps: ErpDriveCliDeps): Promise<number> {
  const out = deps.out ?? ((line: string) => console.log(line));
  const err = deps.err ?? ((line: string) => console.error(line));
  const now = deps.now ?? (() => new Date());
  for (const [name, commands] of Object.entries(OPTIONS)) {
    const v = values[name];
    if (v !== undefined && v !== false && !commands.includes(command)) throw new ErpError(`${command} 에는 --${name} 옵션을 쓰지 않습니다`);
  }
  switch (command) {
    case "erp-drive":
      return driveCommand(args, values, env, deps, out, err);
    case "erp-import":
      return importCommand(args, values, env, deps, out, err, now);
    case "erp-buyers-status":
      return statusCommand(args, values, env, deps, out);
    default:
      throw new ErpError(`없는 명령입니다: ${String(command).slice(0, 40)}`);
  }
}

async function driveCommand(args: readonly string[], values: Values, env: Env, deps: ErpDriveCliDeps, out: (l: string) => void, err: (l: string) => void): Promise<number> {
  const sub = args[0];
  if ((sub !== "check" && sub !== "account") || args.length !== 1) throw new ErpError("erp-drive 다음에 check --folder <Google Drive 폴더 URL 또는 ID> 또는 account 를 적으세요");
  if (sub === "account") {
    if (values.folder !== undefined) throw new ErpError("erp-drive account 에는 --folder 를 쓰지 않습니다");
    const client = deps.client ?? erpDriveClientFromEnv(env);
    try {
      out(await client.serviceAccount());
      return 0;
    } catch (e) {
      if (!(e instanceof ErpDriveError)) throw e;
      err(`서비스 계정을 알아내지 못했습니다: ${e.message}`);
      return 1;
    }
  }
  const raw = typeof values.folder === "string" ? values.folder : "";
  if (!raw.trim()) throw new ErpError("erp-drive check 에는 --folder <Google Drive 폴더 URL 또는 ID> 가 필요합니다");
  const folderId = parseDriveFolder(raw);
  if (!folderId) throw new ErpError("--folder 는 Google Drive 폴더 주소(https://drive.google.com/drive/folders/…)나 폴더 ID 입니다");
  const client = deps.client ?? erpDriveClientFromEnv(env);
  try {
    const folder = await client.folder(folderId);
    const listing = await client.listCloseFiles(folderId);
    // the file the sync would import now: the latest close date up to tomorrow (KST) - a future-dated name is passed over
    const choice = chooseCloseFile(listing.files, (deps.now ?? (() => new Date()))());
    const newest = choice.file;
    out(`폴더: ${folder.name}`);
    out(newest ? `최신 마감 원장: ${newest.name} (${formatBytes(newest.size)} · ${newest.modified_at ? `${kst(newest.modified_at)} 수정` : "수정 시각 모름"})` : "마감 원장 파일이 없습니다");
    if (choice.warning) out(`(${choice.warning} — 이름의 날짜가 내일보다 늦음)`);
    if (listing.truncated) out(`(폴더에 파일이 많아 최근 수정된 ${ERP_DRIVE_PAGE_SIZE * ERP_DRIVE_MAX_PAGES}개만 확인했습니다)`);
    return 0;
  } catch (e) {
    if (!(e instanceof ErpDriveError)) throw e;
    err(`Drive 폴더를 확인하지 못했습니다: ${e.message}`);
    if (driveNeedsShare(e)) {
      const account = await client.serviceAccount().catch(() => null);
      if (account) {
        err(`서비스 계정: ${account}`);
        err(SHARE_LINE);
      }
    }
    return e.kind === "INPUT" ? 2 : 1;
  }
}

async function importCommand(
  args: readonly string[],
  values: Values,
  env: Env,
  deps: ErpDriveCliDeps,
  out: (l: string) => void,
  err: (l: string) => void,
  now: () => Date,
): Promise<number> {
  if (args.length) throw new ErpError("erp-import 는 --file <원장 JSON> · --force 만 받습니다");
  const force = values.force === true;
  const file = typeof values.file === "string" ? values.file : null;
  let folderId: string | null = null;
  let client: ErpDriveLike | null = null;
  if (file === null) {
    const raw = (env.ERP_DRIVE_FOLDER ?? "").trim();
    if (!raw) throw new ErpError("ERP_DRIVE_FOLDER 가 없습니다 — sudo g9crm erp drive <폴더 URL 또는 ID> 로 폴더를 정하거나, --file <원장 JSON> 을 적으세요");
    folderId = parseDriveFolder(raw);
    if (!folderId) throw new ErpError("ERP_DRIVE_FOLDER 가 Google Drive 폴더 ID 가 아닙니다 — sudo g9crm erp drive <폴더 URL 또는 ID>");
    client = deps.client ?? erpDriveClientFromEnv(env);
  } else {
    if (!file.trim()) throw new ErpError("--file 에 원장 JSON 파일 경로를 적으세요");
    if (!existsSync(file) || !statSync(file).isFile()) throw new ErpError("--file 의 파일이 없습니다 (일반 파일 경로를 적으세요)");
    if (statSync(file).size > ERP_DRIVE_MAX_BYTES) throw new ErpError(`--file 의 파일이 상한 ${ERP_DRIVE_MAX_BYTES / 1048576} MB 를 넘습니다`);
  }
  const db = await deps.openDb();
  try {
    await migrate(db);
    const onImported = deps.onImported ?? ((q: Queryable) => relinkBuyers(q, now()).then(() => undefined));
    const report =
      file === null
        ? await new ErpDriveSync(db, folderId!, { client: client!, onImported, log: () => {} }).run(now(), { force })
        : await importErpFile(db, file, { force, now: now(), onImported });
    if (report.status === "failed") {
      err(importLine(report));
      return 1;
    }
    out(importLine(report));
    return 0;
  } finally {
    await db.close();
  }
}

async function statusCommand(args: readonly string[], values: Values, env: Env, deps: ErpDriveCliDeps, out: (l: string) => void): Promise<number> {
  if (args.length) throw new ErpError("erp-buyers-status 는 --brief 만 받습니다");
  const brief = values.brief === true;
  const folder = parseDriveFolder(env.ERP_DRIVE_FOLDER);
  const interval = Number((env.ERP_DRIVE_INTERVAL_MIN ?? "").trim() || ERP_DRIVE_DEFAULT_INTERVAL_MIN);
  const db = await deps.openDb();
  try {
    await migrate(db);
    const repo = new ErpBuyerRepository(db);
    const s = await repo.status();
    const recent = brief ? [] : await repo.lastImports(5);
    for (const line of buyersStatusLines(s, recent, { brief, folder, intervalMin: Number.isInteger(interval) ? interval : null, now: (deps.now ?? (() => new Date()))() })) out(line);
    return 0;
  } finally {
    await db.close();
  }
}
