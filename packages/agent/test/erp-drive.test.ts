/**
 * The ERP day-close ledger from Google Drive (kit 0.10.0, docs/BUYER_LINK_REVIEW.md, Q88 phase 1) against a loopback
 * stand-in for the metadata server, IAM Credentials and Drive (helpers/drive-mock.ts): the Drive token is minted for
 * the dedicated account g9-crm-drive - never the VM's own (Google refuses self-impersonation) - with drive.readonly,
 * cached, and kept to Drive; the VM's token goes to IAM only; the folder check, the listing (NFC names, the close-file
 * pattern, paging, at most 5 pages), the newest file by the date in its name, the 64 MiB cap and the deadline; errors
 * with a kind and what to check, never a token or an address; the sync (start, interval, unchanged file, force, a failed
 * import keeps the mirror, the status recovers) and `crm erp-drive check` / `erp-import` / `erp-buyers-status`. Review
 * R2: a name dated after tomorrow (KST) never wins and is counted; a ledger that would gut the mirror fails - the
 * screen's forced pass included - until the operator's `erp-import --force`. Synthetic data only.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { main } from "../src/cli.js";
import { ErpBuyerRepository } from "../src/erp/buyers.js";
import { buyersStatusLines, erpDriveCommand, formatBytes } from "../src/erp/drive-cli.js";
import {
  chooseCloseFile,
  DRIVE_API_BASE,
  DRIVE_READONLY_SCOPE,
  driveNeedsShare,
  driveServiceAccount,
  ErpDriveClient,
  erpDriveClientFromEnv,
  ErpDriveError,
  GCE_METADATA_BASE,
  IAMCRED_API_BASE,
  parseDriveFolder,
  pickNewest,
  type DriveCloseFile,
  type ErpDriveClientOptions,
} from "../src/erp/drive.js";
import { ErpError } from "../src/erp/feed.js";
import { ERP_DRIVE_FOLDER_LABEL, ErpDriveSync, erpDriveSyncFromEnv, type ErpDriveSyncOptions } from "../src/erp/sync.js";
import type { Db } from "../src/storage/index.js";
import { ConfigError } from "../src/whatsapp/config.js";
import { openTestDb, resetTestDb } from "./helpers/db.js";
import { closeName, DRIVE_READONLY, LEDGER_SECRETS, ledgerFile, startDriveMock, SYNTHETIC_LEDGER, type DriveMock } from "./helpers/drive-mock.js";

const FOLDER = "1TestErpFolder_000001";
const FOLDER_URL = `https://drive.google.com/drive/folders/${FOLDER}?usp=sharing`;
const FOLDER_NAME = "ERP 마감 원장 (시험)";
const NOW = new Date("2026-10-15T09:00:00Z");
const MIN = 60_000;
const later = (minutes: number) => new Date(NOW.getTime() + minutes * MIN);
/** The second ledger: one buyer, one contract. */
const SMALL = { customers: [SYNTHETIC_LEDGER.customers[0]], vehicles: [SYNTHETIC_LEDGER.vehicles[0]] };

let db: Db;
let mock: DriveMock;
let logs: string[];
const temps: string[] = [];

beforeAll(async () => {
  db = await openTestDb();
});
beforeEach(async () => {
  await resetTestDb(db);
  mock = await startDriveMock();
  mock.folders.set(FOLDER, FOLDER_NAME);
  logs = [];
});
afterEach(async () => {
  await mock.close();
});
afterAll(async () => {
  await db?.close();
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "crm-erp-drive-"));
  temps.push(dir);
  return dir;
};

const client = (over: ErpDriveClientOptions = {}) =>
  new ErpDriveClient({ metadataBase: mock.metadataBase, iamBase: mock.iamBase, driveBase: mock.driveBase, retryDelaysMs: [], ...over });

const sync = (over: ErpDriveSyncOptions = {}) => new ErpDriveSync(db, FOLDER, { client: client(), log: (line) => logs.push(line), ...over });

/** The close file of a date with a ledger body. */
const addClose = (id: string, yyyymmdd: string, body: string = ledgerFile(), modifiedTime = `${yyyymmdd.slice(0, 4)}-${yyyymmdd.slice(4, 6)}-${yyyymmdd.slice(6)}T09:00:00.000Z`) =>
  mock.add({ id, name: closeName(yyyymmdd), parents: [FOLDER], body, modifiedTime });

/** What a caught promise rejected with. */
const failure = (p: Promise<unknown>): Promise<ErpDriveError> => p.then(() => { throw new Error("expected a failure"); }, (e: unknown) => e as ErpDriveError);

/** Every request kept its token to its own API, and no URL carries one. */
function assertTokensKept(): void {
  for (const r of mock.requests) {
    if (r.route === "iam") expect(r.auth, r.path).toBe("metadata");
    else if (r.route === "metadata-token" || r.route === "project-id") expect(r.auth, r.path).toBe("none");
    else expect(r.auth, r.path).toBe("drive");
    for (const t of mock.issued()) expect(r.url).not.toContain(t);
  }
}

describe("Drive client (g9-crm-drive · IAM Credentials · Drive v3)", () => {
  it("mints a drive.readonly token for g9-crm-drive - never the VM's account - caches it and keeps every token to its own API", async () => {
    addClose("fileA0001", "20261014");
    addClose("fileA0002", "20261015");
    const c = client();
    expect(await c.serviceAccount()).toBe(mock.driveAccount);
    expect(await c.folder(FOLDER)).toEqual({ id: FOLDER, name: FOLDER_NAME });
    const listing = await c.listCloseFiles(FOLDER);
    const newest = pickNewest(listing.files)!;
    expect(newest).toMatchObject({ id: "fileA0002", name: closeName("20261015"), close_date: "2026-10-15", modified_at: "2026-10-15T09:00:00.000Z" });
    expect(newest.md5).toMatch(/^[0-9a-f]{32}$/u);
    expect(Buffer.from(await c.download(newest)).toString("utf8")).toBe(ledgerFile());
    // one project lookup, one VM token, one mint for every call
    expect([mock.routes("project-id").length, mock.routes("metadata-token").length, mock.mints, c.mints()]).toEqual([1, 1, 1, 1]);
    const [iam] = mock.routes("iam");
    expect(iam!.method).toBe("POST");
    expect(iam!.path).toBe(`/iam/v1/projects/-/serviceAccounts/${mock.driveAccount}:generateAccessToken`);
    expect(iam!.path).not.toContain("g9-crm-vm");
    expect(iam!.json).toEqual({ scope: [DRIVE_READONLY], lifetime: "900s" });
    expect(DRIVE_READONLY_SCOPE).toBe(DRIVE_READONLY);
    // the metadata server is asked with its header, without a token
    for (const r of [...mock.routes("metadata-token"), ...mock.routes("project-id")]) expect(r.headers).toContain("metadata-flavor");
    expect(mock.routes("files.get")[0]!.query).toEqual({ fields: "id,name,mimeType", supportsAllDrives: "true" });
    expect(mock.routes("media")[0]!.query).toEqual({ alt: "media", supportsAllDrives: "true" });
    assertTokensKept();
  });

  it("names another account with ERP_DRIVE_SA (no project lookup); builds g9-crm-drive's e-mail from the project id", async () => {
    const other = "g9-crm-drive@other-project-01.iam.gserviceaccount.com";
    mock.grants.add(other);
    const c = erpDriveClientFromEnv({ ...mock.env, ERP_DRIVE_SA: other }, { retryDelaysMs: [] });
    expect(await c.folder(FOLDER)).toEqual({ id: FOLDER, name: FOLDER_NAME });
    expect(mock.routes("project-id")).toHaveLength(0);
    expect(mock.routes("iam")[0]!.path).toBe(`/iam/v1/projects/-/serviceAccounts/${other}:generateAccessToken`);
    expect(driveServiceAccount("g9auto-crm")).toBe("g9-crm-drive@g9auto-crm.iam.gserviceaccount.com");
    expect(driveServiceAccount("example.com:g9auto-crm")).toBe("g9-crm-drive@g9auto-crm.example.com.iam.gserviceaccount.com");
    expect(driveServiceAccount("Not A Project")).toBeNull();
  });

  it("keeps the token until 60 s before expireTime, then mints again; a 401 from Drive mints once more", async () => {
    let t = NOW.getTime();
    mock.now = () => t;
    const c = client({ now: () => t });
    await c.folder(FOLDER);
    t += 839_000;
    await c.folder(FOLDER);
    expect(mock.mints).toBe(1);
    t += 2_000;
    await c.folder(FOLDER);
    expect(mock.mints).toBe(2);
    // the cached token stops working: Drive answers 401, the client mints once more and repeats the call
    mock.rotateDriveToken();
    expect(await c.folder(FOLDER)).toEqual({ id: FOLDER, name: FOLDER_NAME });
    expect(mock.mints).toBe(3);
    expect(mock.routes("files.get")).toHaveLength(5);
    // a token Drive keeps refusing is AUTH after the one fresh try
    mock.failNext["files.get"] = [{ status: 401 }, { status: 401 }];
    expect(await failure(c.folder(FOLDER))).toMatchObject({ kind: "AUTH", step: "drive", status: 401 });
    expect(mock.mints).toBe(4);
  });

  it("an IAM refusal is AUTH: the VM may not mint g9-crm-drive's token (bootstrap) - also Google's FAILED_PRECONDITION for the VM's own account", async () => {
    mock.grants.clear();
    const e = await failure(client().folder(FOLDER));
    expect(e).toBeInstanceOf(ErpDriveError);
    expect(e).toMatchObject({ kind: "AUTH", step: "iam", status: 403, reason: "PERMISSION_DENIED" });
    expect(e.message).toContain("VM 서비스 계정이 g9-crm-drive 의 토큰을 만들 권한이 없습니다 — Cloud Shell 에서 bootstrap 을 다시 실행하세요");
    expect(driveNeedsShare(e)).toBe(false);
    const self = await failure(client({ serviceAccount: mock.vmAccount }).folder(FOLDER));
    expect(self).toMatchObject({ kind: "AUTH", step: "iam", status: 400, reason: "FAILED_PRECONDITION" });
    expect(self.message).toMatch(/토큰을 만들 권한이 없습니다 — Cloud Shell 에서 bootstrap 을 다시 실행하세요 \(HTTP 400 FAILED_PRECONDITION\)$/u);
    expect(mock.routes("files.get")).toHaveLength(0);
    for (const t of mock.issued()) expect(`${e.message} ${self.message}`).not.toContain(t);
  });

  it("lists the close files: NFC names, the pattern, real dates, no Google Docs; the newest by the date in the name, then modifiedTime", async () => {
    const add = (id: string, name: string, modifiedTime: string, extra: Record<string, unknown> = {}) =>
      mock.add({ id, name, parents: [FOLDER], body: ledgerFile(), modifiedTime, ...extra });
    add("a1", closeName("20261013"), "2026-10-15T12:00:00Z");
    add("a2", closeName("20261015").normalize("NFD"), "2026-10-15T01:00:00Z");
    add("a3", closeName("20261015"), "2026-10-15T02:00:00Z");
    add("a4", "재고관리대장_원장.json", "2026-10-15T13:00:00Z");
    add("a5", closeName("20261399"), "2026-10-15T03:00:00Z");
    add("a6", closeName("20261016"), "2026-10-15T04:00:00Z", { mimeType: "application/vnd.google-apps.document" });
    add("a7", closeName("20261017"), "2026-10-15T05:00:00Z", { trashed: true });
    add("a8", `${closeName("20261018")}.bak`, "2026-10-15T06:00:00Z");
    mock.add({ id: "a9", name: closeName("20261019"), parents: ["1OtherFolder_00000001"], body: "{}", modifiedTime: "2026-10-15T07:00:00Z" });
    mock.pageSize = 2;
    const listing = await client().listCloseFiles(FOLDER);
    expect(listing).toMatchObject({ seen: 7, pages: 4, truncated: false });
    expect(listing.files.map((f) => f.id).sort()).toEqual(["a1", "a2", "a3"]);
    expect(listing.files.find((f) => f.id === "a2")!.name).toBe(closeName("20261015"));
    expect(pickNewest(listing.files)!.id).toBe("a3");
    expect(pickNewest([])).toBeNull();
    const pages = mock.routes("files.list");
    expect(pages.map((r) => r.query.pageToken ?? null)).toEqual([null, "p2", "p4", "p6"]);
    for (const r of pages) {
      expect(r.query).toMatchObject({
        q: `'${FOLDER}' in parents and trashed = false`,
        fields: "nextPageToken,files(id,name,size,md5Checksum,modifiedTime,mimeType)",
        orderBy: "modifiedTime desc",
        pageSize: "200",
        supportsAllDrives: "true",
        includeItemsFromAllDrives: "true",
      });
    }
    // at most 5 pages
    mock.requests.length = 0;
    mock.pageSize = 1;
    expect(await client().listCloseFiles(FOLDER)).toMatchObject({ seen: 5, pages: 5, truncated: true });
    expect(mock.routes("files.list")).toHaveLength(5);
  });

  it("the folder check: a file id is INPUT, an unknown or unshared folder NOT_FOUND, a refusal AUTH - both with the account to share with", async () => {
    addClose("fileB0001", "20261015");
    expect(await failure(client().folder("fileB0001_x"))).toMatchObject({ kind: "NOT_FOUND", step: "drive", status: 404, reason: "notFound" });
    mock.files[0]!.id = "fileB0001_abc";
    const input = await failure(client().folder("fileB0001_abc"));
    expect(input).toMatchObject({ kind: "INPUT", step: "drive" });
    expect(input.message).toBe("그 ID 는 폴더가 아니라 파일입니다 — 원장 파일이 든 Drive 폴더의 주소나 ID 를 적으세요");
    mock.hidden.add(FOLDER);
    const hidden = await failure(client().folder(FOLDER));
    expect(hidden).toMatchObject({ kind: "NOT_FOUND", status: 404 });
    expect(hidden.message).toContain(`폴더를 ${mock.driveAccount} 에 '뷰어'로 공유했는지 확인하세요`);
    expect(driveNeedsShare(hidden)).toBe(true);
    mock.hidden.clear();
    mock.failNext["files.get"] = [{ status: 403, json: { error: { code: 403, errors: [{ reason: "insufficientFilePermissions" }], status: "PERMISSION_DENIED" } } }];
    const refused = await failure(client().folder(FOLDER));
    expect(refused).toMatchObject({ kind: "AUTH", step: "drive", status: 403, reason: "insufficientFilePermissions" });
    expect(refused.message).toBe(`Drive 가 열어 주지 않습니다 (files.get · HTTP 403 insufficientFilePermissions) — 폴더를 CRM 서비스 계정 ${mock.driveAccount} 에 '뷰어'로 공유했는지 확인하세요`);
    expect(driveNeedsShare(refused)).toBe(true);
    // the Drive API switched off in the project: bootstrap, not sharing
    mock.driveApiOff = true;
    const off = await failure(client().folder(FOLDER));
    expect(off).toMatchObject({ kind: "AUTH", reason: "accessNotConfigured" });
    expect(off.message).toMatch(/^Drive API 가 이 프로젝트에서 꺼져 있습니다 — Cloud Shell 에서 bootstrap 을 다시 실행하세요/u);
    expect(driveNeedsShare(off)).toBe(false);
  });

  it("caps the download at 64 MiB (by the listed size, Content-Length, then while reading) and gives it one deadline", async () => {
    const big = "x".repeat(64 * 1024);
    mock.add({ id: "fileBig001", name: closeName("20261015"), parents: [FOLDER], body: big, modifiedTime: "2026-10-15T09:00:00Z" });
    const small = (over: ErpDriveClientOptions = {}) => client({ maxBytes: 20 * 1024, ...over });
    expect(await failure(small().download({ id: "fileBig001", size: big.length }))).toMatchObject({ kind: "TOO_LARGE", step: "drive" });
    expect(mock.routes("media")).toHaveLength(0);
    const declared = await failure(small().download({ id: "fileBig001", size: null }));
    expect(declared).toMatchObject({ kind: "TOO_LARGE", status: 200 });
    expect(declared.message).toBe("원장 파일이 상한 20 KB 를 넘습니다 — 불러오지 않았습니다");
    mock.chunkedMedia = true;
    expect(await failure(small().download({ id: "fileBig001", size: null }))).toMatchObject({ kind: "TOO_LARGE" });
    expect(Buffer.from(await client().download({ id: "fileBig001", size: null })).length).toBe(big.length);
    mock.chunkedMedia = false;
    mock.mediaDelayMs = 1_500;
    const slow = await failure(client({ downloadTimeoutMs: 200 }).download({ id: "fileBig001", size: null }));
    expect(slow).toMatchObject({ kind: "NETWORK", step: "drive", status: 0 });
    expect(slow.message).toBe("Drive API 응답 없음 (files.get(media) · 1초)");
  });

  it("follows a redirect of the download without the token: another origin never sees it", async () => {
    const seen: Array<string | null> = [];
    const other = createHttpServer((req, res) => {
      seen.push(req.headers.authorization ?? null);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(ledgerFile(SMALL));
    });
    await new Promise<void>((done) => other.listen(0, "127.0.0.1", () => done()));
    try {
      addClose("fileR0001", "20261015");
      // another port is another origin
      mock.failNext.media = [{ status: 302, headers: { Location: `http://127.0.0.1:${(other.address() as AddressInfo).port}/content` } }];
      expect(Buffer.from(await client().download({ id: "fileR0001", size: null })).toString("utf8")).toBe(ledgerFile(SMALL));
      expect(seen).toEqual([null]);
      // the JSON calls never follow one
      mock.failNext["files.get"] = [{ status: 302, headers: { Location: `http://127.0.0.1:${(other.address() as AddressInfo).port}/folder` } }];
      expect(await failure(client().folder(FOLDER))).toMatchObject({ kind: "NETWORK", step: "drive" });
      expect(seen).toEqual([null]);
    } finally {
      await new Promise<void>((done) => other.close(() => done()));
    }
  });

  it("retries 429 · 5xx · Drive's rate-limit 403 and a dropped connection; network failures name codes, never the address", async () => {
    mock.failNext["files.get"] = [{ status: 503 }, { drop: true }, { status: 403, json: { error: { code: 403, errors: [{ reason: "userRateLimitExceeded" }] } } }];
    expect(await client({ retryDelaysMs: [0, 0, 0] }).folder(FOLDER)).toEqual({ id: FOLDER, name: FOLDER_NAME });
    mock.failNext["files.list"] = [{ status: 503 }, { status: 500 }];
    const busy = await failure(client({ retryDelaysMs: [0] }).listCloseFiles(FOLDER));
    expect(busy).toMatchObject({ kind: "NETWORK", step: "drive", status: 500 });
    expect(busy.message).toBe("Drive API 이(가) 지금 답하지 못합니다 (files.list · HTTP 500) — 잠시 뒤 다시 시도합니다");
    // nothing listens on this port
    const port = await new Promise<number>((done) => {
      const s = createServer().listen(0, "127.0.0.1", () => {
        const p = (s.address() as AddressInfo).port;
        s.close(() => done(p));
      });
    });
    const dead = await failure(client({ driveBase: `http://127.0.0.1:${port}/drive/v3`, retryDelaysMs: [0] }).folder(FOLDER));
    expect(dead).toMatchObject({ kind: "NETWORK", step: "drive", status: 0 });
    expect(dead.message).toMatch(/^Drive API 에 닿지 못했습니다 \(files\.get · TypeError · ECONNREFUSED · 2번 시도\)$/u);
    expect(dead.message).not.toContain(String(port));
    // a reply that is not Drive's shape
    mock.failNext["files.list"] = [{ status: 200, text: "<html>proxy</html>" }];
    expect(await failure(client().listCloseFiles(FOLDER))).toMatchObject({ kind: "PROTOCOL", step: "drive" });
    mock.failNext["metadata-token"] = [{ status: 500 }];
    expect(await failure(client({ serviceAccount: mock.driveAccount }).folder(FOLDER))).toMatchObject({ kind: "NETWORK", step: "metadata", status: 500 });
    assertTokensKept();
  });

  it("folder ids and URLs, endpoint overrides (https, or http on 127.0.0.1 only)", () => {
    expect(parseDriveFolder(FOLDER)).toBe(FOLDER);
    expect(parseDriveFolder(` ${FOLDER_URL} `)).toBe(FOLDER);
    expect(parseDriveFolder(`https://drive.google.com/drive/u/0/folders/${FOLDER}`)).toBe(FOLDER);
    expect(parseDriveFolder(`https://drive.google.com/drive/folders/${FOLDER}/`)).toBe(FOLDER);
    expect(parseDriveFolder(`https://drive.google.com/open?id=${FOLDER}`)).toBe(FOLDER);
    for (const bad of [`http://drive.google.com/drive/folders/${FOLDER}`, `https://drive.example.com/drive/folders/${FOLDER}`, "short", `${FOLDER}/x`, "", null, undefined]) {
      expect(parseDriveFolder(bad)).toBeNull();
    }
    const defaults = erpDriveClientFromEnv({});
    expect([defaults.metadataBase, defaults.iamBase, defaults.driveBase]).toEqual([GCE_METADATA_BASE, IAMCRED_API_BASE, DRIVE_API_BASE]);
    expect(() => erpDriveClientFromEnv({ ERP_DRIVE_API_BASE: "http://drive.example.com/drive/v3" })).toThrow(ConfigError);
    expect(() => erpDriveClientFromEnv({ ERP_IAMCRED_API_BASE: "https://user:pw@iam.example.com/v1" })).toThrow(ConfigError);
    expect(() => erpDriveClientFromEnv({ ERP_METADATA_BASE: "http://metadata.google.internal/computeMetadata/v1" })).toThrow(ConfigError);
    expect(() => erpDriveClientFromEnv({ ERP_DRIVE_SA: "someone@example.com" })).toThrow(ConfigError);
    expect(formatBytes(512)).toBe("512 바이트");
    expect(formatBytes(84_200)).toBe("82.2 KB");
    expect(formatBytes(1_258_291)).toBe("1.2 MB");
    expect(formatBytes(null)).toBe("크기 모름");
  });
});

describe("ErpDriveSync (the cloud-sync pass)", () => {
  const importRows = async () =>
    (await db.query<{ status: string; file_id: string | null; file_name: string; error: string | null }>("SELECT status, file_id, file_name, error FROM crm_erp_imports ORDER BY import_id")).rows;
  const buyerCodes = async () => (await db.query<{ code: string }>("SELECT code FROM crm_erp_buyers ORDER BY code")).rows.map((r) => r.code);

  it("imports at start, then at most once per interval; an unchanged file is not downloaded again; a newer one replaces the mirror", async () => {
    const body = ledgerFile();
    addClose("fileC0001", "20261014", body);
    const s = sync();
    expect(s.intervalMs).toBe(30 * MIN);
    expect(await s.tick(NOW)).toEqual({ status: "ok", file_name: closeName("20261014"), buyers: 2, contracts: 2, error: null, close_date: "2026-10-14", warning: null });
    expect(await s.tick(later(10))).toBeNull();
    expect(await s.tick(later(30))).toMatchObject({ status: "unchanged", file_name: closeName("20261014"), buyers: 2, contracts: 2 });
    expect(mock.routes("media")).toHaveLength(1);
    expect(await buyerCodes()).toEqual(["AE.EXAMPLE TRADING", "KZ.TEST BUYER"]);
    const [row] = await new ErpBuyerRepository(db).lastImports(1);
    expect(row).toMatchObject({ source: "drive", file_id: "fileC0001", close_date: "2026-10-14", modified_at: "2026-10-14T09:00:00.000Z", exported_at: "2026-10-15T09:00:00.000Z", imported_at: NOW.toISOString() });
    expect(row!.md5).toBe(mock.routes("files.list").length ? (await client().listCloseFiles(FOLDER)).files[0]!.md5 : null);
    // a newer close file: the buyer no longer in it disappears
    addClose("fileC0002", "20261015", ledgerFile(SMALL));
    expect(await s.tick(later(60))).toMatchObject({ status: "ok", file_name: closeName("20261015"), buyers: 1, contracts: 1 });
    expect(await buyerCodes()).toEqual(["KZ.TEST BUYER"]);
    // forced (the screen's ERP_SYNC): imported again at once although unchanged
    expect(await s.tick(later(61), { force: true })).toMatchObject({ status: "ok", file_name: closeName("20261015") });
    expect((await importRows()).map((r) => [r.status, r.file_id])).toEqual([["ok", "fileC0001"], ["ok", "fileC0002"], ["ok", "fileC0002"]]);
    expect(logs).toEqual([
      `ERP 원장 불러옴: ${closeName("20261014")} · 바이어 2 · 계약 2`,
      `ERP 원장 바뀐 것 없음: ${closeName("20261014")} (바이어 2 · 계약 2)`,
      `ERP 원장 불러옴: ${closeName("20261015")} · 바이어 1 · 계약 1`,
      `ERP 원장 불러옴: ${closeName("20261015")} · 바이어 1 · 계약 1`,
    ]);
  });

  it("a failed import keeps the previous mirror; the next pass imports again, so the status recovers", async () => {
    addClose("fileD0001", "20261014");
    const s = sync();
    await s.tick(NOW);
    const broken = addClose("fileD0002", "20261015", "{\"app\": \"g9-ledger\", \"state\": {");
    const r = await s.tick(later(30));
    expect(r).toMatchObject({ status: "failed", file_name: closeName("20261015"), buyers: 0, contracts: 0, close_date: "2026-10-15" });
    expect(r!.error).toBe("ERP 원장 파일이 JSON 이 아닙니다 (깨졌거나 저장 중인 파일)");
    expect(await buyerCodes()).toEqual(["AE.EXAMPLE TRADING", "KZ.TEST BUYER"]);
    expect((await db.query<{ import_id: string }>("SELECT DISTINCT import_id::text AS import_id FROM crm_erp_buyers")).rows).toEqual([{ import_id: "1" }]);
    // the ERP saves the file again: imported
    broken.body = ledgerFile(SMALL);
    broken.modifiedTime = "2026-10-15T10:00:00Z";
    expect(await s.tick(later(60))).toMatchObject({ status: "ok", buyers: 1 });
    // a pass that fails (Drive busy), then the same file: imported again rather than "unchanged"
    mock.failNext["files.list"] = [{ status: 503 }];
    expect(await s.tick(later(90))).toMatchObject({ status: "failed", file_name: null, error: "Drive API 이(가) 지금 답하지 못합니다 (files.list · HTTP 503) — 잠시 뒤 다시 시도합니다" });
    expect(await s.tick(later(120))).toMatchObject({ status: "ok", buyers: 1 });
    expect(await s.tick(later(150))).toMatchObject({ status: "unchanged" });
    expect((await importRows()).map((r) => [r.status, r.file_name])).toEqual([
      ["ok", closeName("20261014")],
      ["failed", closeName("20261015")],
      ["ok", closeName("20261015")],
      ["failed", ERP_DRIVE_FOLDER_LABEL],
      ["ok", closeName("20261015")],
    ]);
  });

  it("an empty folder and an unshared one are failures (recorded once while they last); the mirror stays", async () => {
    const s = sync();
    expect(await s.tick(NOW)).toMatchObject({ status: "failed", file_name: null, error: "마감 원장 파일이 없습니다 (재고관리대장_원장_마감_YYYYMMDD.json)" });
    expect(await s.tick(later(30))).toMatchObject({ status: "failed" });
    const rows = await new ErpBuyerRepository(db).lastImports(5);
    expect(rows.map((r) => [r.file_name, r.imported_at])).toEqual([[ERP_DRIVE_FOLDER_LABEL, later(30).toISOString()]]);
    // Drive lists a folder that is not shared as empty: the folder itself says 404
    addClose("fileE0001", "20261015");
    await s.tick(later(60));
    mock.hidden.add(FOLDER);
    const r = await s.tick(later(90));
    expect(r!.status).toBe("failed");
    expect(r!.error).toContain(`폴더를 ${mock.driveAccount} 에 '뷰어'로 공유했는지 확인하세요`);
    expect(await buyerCodes()).toEqual(["AE.EXAMPLE TRADING", "KZ.TEST BUYER"]);
  });

  it("runs onImported in the import's transaction; a failing hook rolls the import back", async () => {
    addClose("fileF0001", "20261015");
    const seen: number[] = [];
    await sync({ onImported: async (q) => void seen.push((await q.query<{ n: number }>("SELECT count(*)::int AS n FROM crm_erp_contracts")).rows[0]!.n) }).tick(NOW);
    expect(seen).toEqual([2]);
    const r = await sync({ onImported: async () => Promise.reject(new RangeError("hook")) }).tick(later(1), { force: true });
    expect(r).toMatchObject({ status: "failed", error: "불러온 뒤 바이어 연결을 갱신하지 못해 가져오기를 되돌렸습니다 (RangeError)" });
    expect(await new ErpBuyerRepository(db).status()).toMatchObject({ buyers: 2, contracts: 2, current: { import_id: "1" } });
  });

  it("logs Korean lines with file names and counts only - no token, phone, buyer or ledger secret", async () => {
    addClose("fileG0001", "20261015");
    const s = sync();
    await s.tick(NOW);
    // the cached Drive token stops working and IAM no longer mints one
    mock.grants.clear();
    mock.rotateDriveToken();
    await s.tick(later(1), { force: true });
    const text = logs.join("\n");
    expect(logs).toHaveLength(2);
    expect(logs[1]).toMatch(/^ERP 원장 불러오기 실패: VM 서비스 계정이 g9-crm-drive 의 토큰을 만들 권한이 없습니다/u);
    for (const s of [...mock.issued(), ...LEDGER_SECRETS, "77000000001", "+7 700", "971500000001", "Test Buyer", "KZ.TEST", "kz.buyer@example.com"]) expect(text).not.toContain(s);
  });

  it("L3: a close file dated after tomorrow (KST) is passed over and counted - in the import row and the log - and never wins", async () => {
    // the sync imports the real newest file and says why the other one was left
    addClose("fileM0001", "20261014");
    addClose("fileM0002", "20271014");
    const s = sync();
    expect(await s.tick(NOW)).toMatchObject({ status: "ok", file_name: closeName("20261014"), warning: "날짜가 미래인 파일 1개 무시" });
    expect((await new ErpBuyerRepository(db).lastImports(1))[0]).toMatchObject({ file_id: "fileM0001", status: "ok", warning: "날짜가 미래인 파일 1개 무시" });
    expect(logs).toEqual([`ERP 원장 불러옴: ${closeName("20261014")} · 바이어 2 · 계약 2 · 경고: 날짜가 미래인 파일 1개 무시`]);
    // when only such a file is left, nothing is downloaded and the failure says why; the mirror stays
    mock.files.splice(mock.files.findIndex((x) => x.id === "fileM0001"), 1);
    expect(await s.tick(later(30))).toMatchObject({ status: "failed", error: "마감 원장 파일이 없습니다 (재고관리대장_원장_마감_YYYYMMDD.json · 날짜가 미래인 파일 1개 무시)" });
    expect(await new ErpBuyerRepository(db).status()).toMatchObject({ buyers: 2, current: { file_id: "fileM0001" } });
    expect(mock.routes("media")).toHaveLength(1);
    // on the day before the date in its name, it is a close file like any other
    expect(await s.tick(new Date("2027-10-13T09:00:00Z"))).toMatchObject({ status: "ok", file_name: closeName("20271014"), warning: null });

    // the choice itself - NOW is 18:00 KST on 10-15: tomorrow (10-16) is the last date a name may carry
    const f = (id: string, yyyymmdd: string, modified = "2026-10-15T09:00:00.000Z"): DriveCloseFile => ({
      id,
      name: closeName(yyyymmdd),
      close_date: `${yyyymmdd.slice(0, 4)}-${yyyymmdd.slice(4, 6)}-${yyyymmdd.slice(6)}`,
      size: 1,
      md5: null,
      modified_at: modified,
    });
    const files = [f("typo", "20271015"), f("today", "20261015"), f("dayafter", "20261017"), f("tomorrow", "20261016", "2026-10-14T00:00:00.000Z")];
    expect(pickNewest(files, NOW)!.id).toBe("tomorrow");
    expect(chooseCloseFile(files, NOW)).toEqual({ file: files[3], future: 2, warning: "날짜가 미래인 파일 2개 무시" });
    // from midnight KST (15:00 UTC) the 17th is tomorrow
    expect(chooseCloseFile(files, new Date("2026-10-15T15:00:00Z"))).toMatchObject({ file: { id: "dayafter" }, future: 1 });
    expect(chooseCloseFile([files[0]!], NOW)).toEqual({ file: null, future: 1, warning: "날짜가 미래인 파일 1개 무시" });
    expect(chooseCloseFile([files[1]!], NOW)).toEqual({ file: files[1], future: 0, warning: null });
  });

  it("from the environment: off without ERP_DRIVE_FOLDER; a folder URL; the interval; bad values are ConfigErrors", () => {
    expect(erpDriveSyncFromEnv({}, db)).toBeNull();
    expect(erpDriveSyncFromEnv({ ERP_DRIVE_FOLDER: "  " }, db)).toBeNull();
    const s = erpDriveSyncFromEnv({ ...mock.env, ERP_DRIVE_FOLDER: FOLDER_URL, ERP_DRIVE_INTERVAL_MIN: "60" }, db)!;
    expect([s.folderId, s.intervalMs]).toEqual([FOLDER, 60 * MIN]);
    expect(erpDriveSyncFromEnv({ ...mock.env, ERP_DRIVE_FOLDER: FOLDER }, db)!.intervalMs).toBe(30 * MIN);
    expect(() => erpDriveSyncFromEnv({ ERP_DRIVE_FOLDER: "not a folder" }, db)).toThrow(ConfigError);
    expect(() => erpDriveSyncFromEnv({ ERP_DRIVE_FOLDER: FOLDER, ERP_DRIVE_INTERVAL_MIN: "4" }, db)).toThrow(ConfigError);
    expect(() => erpDriveSyncFromEnv({ ERP_DRIVE_FOLDER: FOLDER, ERP_DRIVE_INTERVAL_MIN: "1441" }, db)).toThrow(ConfigError);
  });
});

describe("crm erp-drive check · erp-import · erp-buyers-status", () => {
  let out: string[];
  let err: string[];
  let spies: Array<{ mockRestore(): void }>;
  beforeEach(() => {
    out = [];
    err = [];
    spies = [vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void out.push(a.map(String).join(" "))), vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void err.push(a.map(String).join(" ")))];
  });
  afterEach(() => {
    for (const s of spies) s.mockRestore();
  });
  /** The test database, which the command must not close. */
  const deps = (over: Partial<Parameters<typeof erpDriveCommand>[4]> = {}) => ({
    openDb: async (): Promise<Db> => ({ ...db, close: async () => {} }),
    out: (l: string) => void out.push(l),
    err: (l: string) => void err.push(l),
    now: () => NOW,
    client: client(),
    onImported: async () => {},
    ...over,
  });

  it("check: `폴더: <이름>` first, then the newest close file with its size and modified time (KST)", async () => {
    addClose("fileH0001", "20261014");
    addClose("fileH0002", "20261015", ledgerFile(), "2026-10-15T09:05:00Z");
    expect(await main(["erp-drive", "check", "--folder", FOLDER_URL], { ...mock.env })).toBe(0);
    expect(out).toEqual([`폴더: ${FOLDER_NAME}`, `최신 마감 원장: ${closeName("20261015")} (${formatBytes(Buffer.byteLength(ledgerFile()))} · 2026-10-15 18:05 KST 수정)`]);
    expect(err).toEqual([]);
    out.length = 0;
    mock.files.length = 0;
    mock.add({ id: "fileH0003", name: "메모.txt", parents: [FOLDER], body: "x" });
    expect(await main(["erp-drive", "check", "--folder", FOLDER], { ...mock.env })).toBe(0);
    expect(out).toEqual([`폴더: ${FOLDER_NAME}`, "마감 원장 파일이 없습니다"]);
    assertTokensKept();
  });

  it("check: a folder Drive does not show names the account to share it with (exit 1); IAM refusals say bootstrap", async () => {
    mock.hidden.add(FOLDER);
    expect(await main(["erp-drive", "check", "--folder", FOLDER], { ...mock.env })).toBe(1);
    expect(out).toEqual([]);
    expect(err).toEqual([
      expect.stringMatching(/^Drive 폴더를 확인하지 못했습니다: Drive 에 그 폴더 · 파일이 없거나 보이지 않습니다 \(files\.get · HTTP 404 notFound\)/u),
      `서비스 계정: ${mock.driveAccount}`,
      "이 폴더를 위 서비스 계정에 '뷰어'로 공유하세요",
    ]);
    err.length = 0;
    mock.hidden.clear();
    mock.grants.clear();
    expect(await main(["erp-drive", "check", "--folder", FOLDER], { ...mock.env })).toBe(1);
    expect(err).toEqual([
      "Drive 폴더를 확인하지 못했습니다: VM 서비스 계정이 g9-crm-drive 의 토큰을 만들 권한이 없습니다 — Cloud Shell 에서 bootstrap 을 다시 실행하세요 (HTTP 403 PERMISSION_DENIED)",
    ]);
    for (const t of mock.issued()) expect([...out, ...err].join("\n")).not.toContain(t);
  });

  it("bad input is exit 2 before any request (and a file id after files.get); `erp-drive account` prints the share target", async () => {
    for (const argv of [
      ["erp-drive", "check"],
      ["erp-drive", "check", "--folder", "https://example.com/drive/folders/x"],
      ["erp-drive", "check", "--folder", FOLDER, "extra"],
      ["erp-drive", "list", "--folder", FOLDER],
      ["erp-drive"],
      ["erp-import", "--folder", FOLDER],
      ["erp-buyers-status", "--force"],
      ["erp-import", "--file", ""],
    ]) {
      expect(await main(argv, { ...mock.env }), argv.join(" ")).toBe(2);
    }
    expect(mock.requests).toEqual([]);
    expect(await main(["erp-import"], { ...mock.env })).toBe(2);
    expect(err.at(-1)).toBe("crm: ERP_DRIVE_FOLDER 가 없습니다 — sudo g9crm erp drive <폴더 URL 또는 ID> 로 폴더를 정하거나, --file <원장 JSON> 을 적으세요");
    addClose("fileI0001_abc", "20261015");
    expect(await main(["erp-drive", "check", "--folder", "fileI0001_abc"], { ...mock.env })).toBe(2);
    expect(err.at(-1)).toBe("Drive 폴더를 확인하지 못했습니다: 그 ID 는 폴더가 아니라 파일입니다 — 원장 파일이 든 Drive 폴더의 주소나 ID 를 적으세요");
    out.length = 0;
    expect(await main(["erp-drive", "account"], { ...mock.env })).toBe(0);
    expect(out).toEqual([mock.driveAccount]);
  });

  it("erp-import: one line - imported, unchanged (--force imports again), a local --file, a failure (exit 1)", async () => {
    addClose("fileJ0001", "20261015");
    const env = { ...mock.env, ERP_DRIVE_FOLDER: FOLDER_URL };
    expect(await erpDriveCommand("erp-import", [], {}, env, deps())).toBe(0);
    expect(await erpDriveCommand("erp-import", [], {}, env, deps())).toBe(0);
    expect(await erpDriveCommand("erp-import", [], { force: true }, env, deps())).toBe(0);
    expect(out).toEqual([
      `ERP 원장 불러옴: ${closeName("20261015")} · 바이어 2 · 계약 2`,
      `바뀐 것 없음 — ${closeName("20261015")} 은(는) 이미 불러온 원장입니다 (바이어 2 · 계약 2; 다시 불러오기: --force)`,
      `ERP 원장 불러옴: ${closeName("20261015")} · 바이어 2 · 계약 2`,
    ]);
    out.length = 0;
    const dir = tempDir();
    const local = join(dir, closeName("20261016"));
    writeFileSync(local, ledgerFile(SMALL, { version: 3 }));
    expect(await erpDriveCommand("erp-import", [], { file: local }, {}, deps())).toBe(0);
    expect(await erpDriveCommand("erp-import", [], { file: local }, {}, deps())).toBe(0);
    expect(out).toEqual([
      `ERP 원장 불러옴: ${closeName("20261016")} · 바이어 1 · 계약 1 · 경고: 원장 형식 버전 3 — 버전 2 로 읽었습니다`,
      `바뀐 것 없음 — ${closeName("20261016")} 은(는) 이미 불러온 원장입니다 (바이어 1 · 계약 1; 다시 불러오기: --force)`,
    ]);
    const [row] = await new ErpBuyerRepository(db).lastImports(1);
    expect(row).toMatchObject({ source: "file", file_id: null, file_name: closeName("20261016"), close_date: "2026-10-16", status: "ok" });
    const bad = join(dir, "broken.json");
    writeFileSync(bad, JSON.stringify({ app: "another-app", state: {} }));
    expect(await erpDriveCommand("erp-import", [], { file: bad }, {}, deps())).toBe(1);
    expect(err).toEqual(["ERP 원장 불러오기 실패: ERP 원장 파일이 아닙니다 (app 이 g9-ledger 가 아님)"]);
    await expect(erpDriveCommand("erp-import", [], { file: join(dir, "missing.json") }, {}, deps())).rejects.toThrow(ErpError);
    // the mirror is the last good import
    expect(await new ErpBuyerRepository(db).status()).toMatchObject({ buyers: 1, contracts: 1, current: { file_name: closeName("20261016") }, last: { status: "failed", file_name: "broken.json" } });
  });

  it("check (L3): a close file dated after tomorrow is not shown as the newest - the same choice as the sync's", async () => {
    addClose("fileM0011", "20261014");
    addClose("fileM0012", "20991015");
    expect(await main(["erp-drive", "check", "--folder", FOLDER], { ...mock.env })).toBe(0);
    expect(out).toEqual([
      `폴더: ${FOLDER_NAME}`,
      expect.stringMatching(new RegExp(`^최신 마감 원장: ${closeName("20261014")} \\(`, "u")),
      "(날짜가 미래인 파일 1개 무시 — 이름의 날짜가 내일보다 늦음)",
    ]);
  });

  it("L2: a ledger that would shrink the mirror below half fails - the screen's ERP_SYNC too - and keeps it; `erp-import --force` lets it in", async () => {
    const many = (n: number) =>
      ledgerFile({ customers: Array.from({ length: n }, (_, i) => ({ id: `c${i}`, code: `KZ.TEST BUYER ${i}`, name: `Test Buyer ${i}` })), vehicles: [], vouchers: [] });
    const shrunk = (from: number, to: number) => `바이어 수가 ${from} → ${to} 으로 줄었습니다 — 원장 파일을 확인하세요 (그래도 들이려면 sudo g9crm erp import --force)`;
    const repo = new ErpBuyerRepository(db);
    addClose("fileN0001", "20261014", many(24));
    const s = new ErpDriveSync(db, FOLDER, { client: client(), log: () => {} });
    expect(await s.tick(NOW)).toMatchObject({ status: "ok", buyers: 24 });
    addClose("fileN0002", "20261015", many(11));
    expect(await s.tick(later(30))).toMatchObject({ status: "failed", file_name: closeName("20261015"), error: shrunk(24, 11) });
    // the screen's ERP_SYNC is a forced tick: it imports now, but never past the guard
    expect(await s.tick(later(31), { force: true })).toMatchObject({ status: "failed", error: shrunk(24, 11) });
    expect(await repo.status()).toMatchObject({ buyers: 24, current: { file_id: "fileN0001" }, last: { status: "failed", file_id: "fileN0002", error: shrunk(24, 11) } });
    expect((await repo.lastImports(5)).map((r) => [r.status, r.file_id])).toEqual([["failed", "fileN0002"], ["ok", "fileN0001"]]);
    // the operator checked the file: sudo g9crm erp import --force
    const env = { ...mock.env, ERP_DRIVE_FOLDER: FOLDER };
    expect(await erpDriveCommand("erp-import", [], {}, env, deps())).toBe(1);
    expect(err.at(-1)).toBe(`ERP 원장 불러오기 실패: ${shrunk(24, 11)}`);
    expect(await erpDriveCommand("erp-import", [], { force: true }, env, deps())).toBe(0);
    expect(out.at(-1)).toBe(`ERP 원장 불러옴: ${closeName("20261015")} · 바이어 11 · 계약 0`);
    expect(await repo.status()).toMatchObject({ buyers: 11, current: { file_id: "fileN0002" } });
    // a local file goes through the same guard
    const dir = tempDir();
    const [larger, smaller] = [join(dir, closeName("20261016")), join(dir, closeName("20261017"))];
    writeFileSync(larger, many(22));
    writeFileSync(smaller, many(5));
    expect(await erpDriveCommand("erp-import", [], { file: larger }, {}, deps())).toBe(0);
    expect(await erpDriveCommand("erp-import", [], { file: smaller }, {}, deps())).toBe(1);
    expect(err.at(-1)).toBe(`ERP 원장 불러오기 실패: ${shrunk(22, 5)}`);
    expect(await erpDriveCommand("erp-import", [], { file: smaller, force: true }, {}, deps())).toBe(0);
    expect(await repo.counts()).toEqual({ buyers: 5, contracts: 0 });
  });

  it("erp-buyers-status: the mirror, the seller account, the latest failure and the automatic reading; --brief is at most 4 lines", async () => {
    const empty: string[] = [];
    await erpDriveCommand("erp-buyers-status", [], { brief: true }, {}, deps({ out: (l: string) => void empty.push(l) }));
    expect(empty).toEqual(["아직 불러온 ERP 원장이 없습니다"]);
    addClose("fileK0001", "20261015", ledgerFile({}, { version: 3 }));
    const s = new ErpDriveSync(db, FOLDER, { client: client(), log: () => {} });
    await s.run(NOW);
    mock.grants.clear();
    mock.rotateDriveToken();
    await s.run(later(30), { force: true });
    const brief: string[] = [];
    expect(await erpDriveCommand("erp-buyers-status", [], { brief: true }, {}, deps({ out: (l: string) => void brief.push(l) }))).toBe(0);
    // kit 0.12.0: the seller line (this ledger has no seller settings: no account, drafts with one are refused)
    const noSeller = "판매자 계좌 없음 — ERP 원장 판매자 설정(settings.seller)에 계좌가 없어 계좌가 든 초안은 거절합니다";
    expect(brief).toEqual([
      `바이어 2 · 계약 2 — ${closeName("20261015")} (마감 2026-10-15 · Google Drive) · 불러온 시각 2026-10-15 18:00 KST`,
      noSeller,
      "마지막 시도 실패 (2026-10-15 18:30 KST): VM 서비스 계정이 g9-crm-drive 의 토큰을 만들 권한이 없습니다 — Cloud Shell 에서 bootstrap 을 다시 실행하세요 (HTTP 403 PERMISSION_DENIED)",
      "경고: 원장 형식 버전 3 — 버전 2 로 읽었습니다",
    ]);
    const full: string[] = [];
    await erpDriveCommand("erp-buyers-status", [], {}, { ERP_DRIVE_FOLDER: FOLDER, ERP_DRIVE_INTERVAL_MIN: "60" }, deps({ out: (l: string) => void full.push(l) }));
    expect(full).toEqual([
      `ERP 원장 거울 (읽기 전용 — 원본은 ERP): 바이어 2 · 계약 2 — ${closeName("20261015")} (마감 2026-10-15 · Google Drive) · 불러온 시각 2026-10-15 18:00 KST`,
      `  ${noSeller}`,
      "  경고: 원장 형식 버전 3 — 버전 2 로 읽었습니다",
      `  자동 읽기: 60분마다 · Drive 폴더 ${FOLDER}`,
      "  최근 시도:",
      `    2026-10-15 18:30 KST 실패 · ${ERP_DRIVE_FOLDER_LABEL} — VM 서비스 계정이 g9-crm-drive 의 토큰을 만들 권한이 없습니다 — Cloud Shell 에서 bootstrap 을 다시 실행하세요 (HTTP 403 PERMISSION_DENIED)`,
      `    2026-10-15 18:00 KST 성공 · ${closeName("20261015")} · 바이어 2 · 계약 2`,
    ]);
    expect(buyersStatusLines({ buyers: 0, contracts: 0, current: null, last: null }, [], { brief: false })).toEqual(["ERP 원장 거울 (읽기 전용 — 원본은 ERP): 아직 불러온 ERP 원장이 없습니다"]);
  });

  it("through main() with a database: erp-import from Drive (buyer links refreshed) and erp-buyers-status --brief", async () => {
    addClose("fileL0001", "20261015");
    const dir = join(tempDir(), "db");
    const env = { ...mock.env, ERP_DRIVE_FOLDER: FOLDER };
    expect(await main(["--pglite", dir, "erp-import"], env)).toBe(0);
    expect(out).toEqual([`ERP 원장 불러옴: ${closeName("20261015")} · 바이어 2 · 계약 2`]);
    out.length = 0;
    expect(await main(["--pglite", dir, "erp-buyers-status", "--brief"], env)).toBe(0);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatch(new RegExp(`^바이어 2 · 계약 2 — ${closeName("20261015")} \\(마감 2026-10-15 · Google Drive\\) · 불러온 시각 \\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d KST$`, "u"));
    expect(out[1]).toMatch(/^판매자 계좌 없음 — /u);
    assertTokensKept();
  }, 90_000);
});
