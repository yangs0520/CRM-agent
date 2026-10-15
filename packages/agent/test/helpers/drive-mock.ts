/**
 * A loopback stand-in for what the ERP ledger sync calls (erp/drive.ts): the GCE metadata server (the VM's token and
 * the project id), IAM Credentials generateAccessToken (g9-crm-drive's Drive token) and Drive API v3 (files.get,
 * files.list, alt=media), on 127.0.0.1. Every request is recorded with the token it carried named, never kept as a value
 * ("metadata" / "drive" / "none" / "other"), so tests can check scopes, the account in the IAM path and that no token
 * reaches another API or a URL.
 *
 *   GET  /computeMetadata/v1/instance/service-accounts/default/token     header Metadata-Flavor: Google
 *   GET  /computeMetadata/v1/project/project-id                         the project id (text)
 *   POST /iam/v1/projects/-/serviceAccounts/<e-mail>:generateAccessToken  Bearer <the VM's token>; only accounts in
 *                                                                       `grants` (default g9-crm-drive); the VM's own
 *                                                                       account answers 400 FAILED_PRECONDITION as Google
 *                                                                       does (no self-impersonation)
 *   GET  /drive/v3/files/<id>?fields=…                                  Bearer <the Drive token>; folders and files
 *   GET  /drive/v3/files?q='<folder>' in parents and trashed = false&…  newest modified first, paged (pageToken)
 *   GET  /drive/v3/files/<id>?alt=media                                 the file's bytes
 *
 * Folders in `hidden` (and unknown ids) are invisible: files.get and media answer 404, files.list an empty page - as
 * Drive treats a folder that is not shared with the caller. Synthetic data only.
 */
import { createHash, randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export const DRIVE_MOCK_PROJECT = "g9-test-project";
export const DRIVE_MOCK_VM_ACCOUNT = `g9-crm-vm@${DRIVE_MOCK_PROJECT}.iam.gserviceaccount.com`;
export const DRIVE_MOCK_DRIVE_ACCOUNT = `g9-crm-drive@${DRIVE_MOCK_PROJECT}.iam.gserviceaccount.com`;
export const DRIVE_READONLY = "https://www.googleapis.com/auth/drive.readonly";
const FOLDER_MIME = "application/vnd.google-apps.folder";

export interface DriveMockFile {
  id: string;
  name: string;
  /** Folder ids. */
  parents: string[];
  /** Default application/json. */
  mimeType?: string;
  body?: Buffer | string;
  /** The size files.list reports (default the body's length; null: not reported). */
  size?: number | null;
  /** The md5Checksum files.list reports (default the body's md5; null: not reported). */
  md5?: string | null;
  modifiedTime?: string;
  trashed?: boolean;
}

export type DriveMockRoute = "metadata-token" | "project-id" | "iam" | "files.get" | "files.list" | "media" | "unknown";
export type DriveMockAuth = "metadata" | "drive" | "none" | "other";

export interface DriveMockRequest {
  route: DriveMockRoute;
  method: string;
  /** Decoded path. */
  path: string;
  query: Record<string, string>;
  /** Which kind of token the request carried (the value is not recorded). */
  auth: DriveMockAuth;
  /** The request line's target (path and query as sent). */
  url: string;
  /** Header names sent (lower case). */
  headers: string[];
  body: string;
  json: unknown;
}

export interface DriveMockReply {
  status?: number;
  json?: unknown;
  text?: string;
  /** Extra response headers (a redirect's Location). */
  headers?: Record<string, string>;
  /** Close the connection without an answer. */
  drop?: boolean;
  delayMs?: number;
}

export interface DriveMock {
  base: string;
  metadataBase: string;
  iamBase: string;
  driveBase: string;
  /** The overrides that point erpDriveClientFromEnv here. */
  env: Record<string, string>;
  projectId: string;
  vmAccount: string;
  driveAccount: string;
  /** Visible folders: id → name. */
  folders: Map<string, string>;
  /** Folders not shared with the Drive account (404 / empty listing). */
  hidden: Set<string>;
  files: DriveMockFile[];
  requests: DriveMockRequest[];
  /** Answers for the next requests of a route, in order (then the normal answer). */
  failNext: Partial<Record<DriveMockRoute, DriveMockReply[]>>;
  /** Files per listing page at most (the client asks 200). */
  pageSize: number;
  /** Accounts the VM may mint tokens for. */
  grants: Set<string>;
  /** Drive API switched off in the project (every Drive call: 403 accessNotConfigured). */
  driveApiOff: boolean;
  /** Media replies without Content-Length, in 16 KiB chunks. */
  chunkedMedia: boolean;
  /** Delay before every media reply (ms). */
  mediaDelayMs: number;
  /** The clock of expireTime (ms). */
  now: () => number;
  /** Lifetime of minted tokens (s). */
  tokenSeconds: number;
  mints: number;
  /** Every token value handed out (for leak checks). */
  issued(): string[];
  /** Make the cached Drive token stale (Drive answers 401 to it). */
  rotateDriveToken(): void;
  add(file: DriveMockFile): DriveMockFile;
  routes(route: DriveMockRoute): DriveMockRequest[];
  close(): Promise<void>;
}

/** A close file's name for a date ("20261015"). */
export const closeName = (yyyymmdd: string): string => `재고관리대장_원장_마감_${yyyymmdd}.json`;

/**
 * Values of a synthetic ledger that must never reach the CRM (plate number, purchasing staff, memos, notes, vendors,
 * costs, voucher amounts and accounts, the full VIN): tests look for them in every table and every output.
 */
export const LEDGER_SECRETS = ["12가3456", "34나5678", "56다7890", "PURCHASER-KIM-SENTINEL", "MEMO-SENTINEL", "NOTE-SENTINEL", "VENDOR-SENTINEL", "ACCOUNT-SENTINEL", "31415926", "2718281", "13579246", "TESTVIN0000"] as const;

export interface LedgerState {
  customers?: unknown[];
  vehicles?: unknown[];
  vouchers?: unknown[];
  settings?: unknown;
}

/** Two buyers with synthetic phones, two contracts (one each) and a vehicle in stock, with the fields the CRM must drop. */
export const SYNTHETIC_LEDGER: Required<LedgerState> = {
  customers: [
    { id: "cu1", code: "KZ.TEST BUYER", iso: "KZ", name: "Test Buyer", phone: "+7 700 000 0001", email: "kz.buyer@example.com", messenger: "WhatsApp +7 700 000 0002", memo: "MEMO-SENTINEL", aliases: ["KZ.TEST BUYER OLD"], legacy: false, createdAt: "2025-01-02" },
    { id: "cu2", code: "AE.EXAMPLE TRADING", iso: "AE", name: "Example Trading", phone: "00971 50 000 0001", email: "", messenger: "", memo: "", aliases: [], legacy: false },
  ],
  vehicles: [
    {
      id: "v1", status: "판매완료", customer: "KZ.TEST BUYER", contractDate: "2026-09-01", contractNo: "G9_20260901-1", model: "기아 쏘렌토", year: 2021,
      vin: "TESTVIN0000A12345", salesKrw: 25_000_000, salesUsd: 18_000.5, received: 25_000_000, paidDate: "2026-09-20", inDate: "2026-08-20",
      outDate: "2026-10-01", outStatus: "출고완료", ctDoc: { type: "contract", rev: 2 }, carNo: "12가3456", buyer: "PURCHASER-KIM-SENTINEL",
      note: "NOTE-SENTINEL", bidPrice: 31_415_926, fee: 2_718_281,
    },
    {
      id: "v2", status: "계약완료", customer: "AE.EXAMPLE TRADING", contractDate: "2026-10-01", contractNo: "G9_20261001-1", model: "현대 투싼", year: "2020",
      vin: "TESTVIN0000B67890", salesKrw: "19,500,000", received: "5,000,000", inDate: "2026-09-01", outStatus: "입고요청", ctDoc: { type: "PI" },
      carNo: "34나5678", buyer: "PURCHASER-KIM-SENTINEL",
    },
    { id: "v3", status: "미판매", customer: "", model: "현대 아반떼", year: 2019, vin: "TESTVIN0000C00001", inDate: "2026-10-01", carNo: "56다7890" },
  ],
  vouchers: [
    { id: "vo1", type: "입금", vid: "v1", date: "2026-09-05", amount: 13_579_246, account: "ACCOUNT-SENTINEL", method: "송금" },
    { id: "vo2", type: "입금", vid: "v1", date: "2026-09-20", amount: 11_420_754, account: "ACCOUNT-SENTINEL" },
    { id: "vo3", type: "입금", vid: "v2", date: "2026-10-02", amount: 5_000_000, account: "ACCOUNT-SENTINEL" },
    { id: "vo4", type: "원가", vid: "v1", date: "2026-08-20", amount: 31_415_926, kind: "낙찰가", vendor: "VENDOR-SENTINEL" },
  ],
  settings: { ageBands: { watch: 30, long: 40, bad: 60 } },
};

/** A ledger file as the ERP saves it: `{"app": "g9-ledger", "version": 2, "exportedAt", "state"}` (state merged over the synthetic one). */
export function ledgerFile(state: LedgerState = {}, opts: { app?: string; version?: number; exportedAt?: string } = {}): string {
  return JSON.stringify({
    app: opts.app ?? "g9-ledger",
    version: opts.version ?? 2,
    exportedAt: opts.exportedAt ?? "2026-10-15T09:00:00.000Z",
    state: { ...SYNTHETIC_LEDGER, vendors: [{ name: "VENDOR-SENTINEL" }], history: [{ note: "NOTE-SENTINEL" }], pl: { margin: 2_718_281 }, ...state },
  });
}

const md5 = (b: Buffer): string => createHash("md5").update(b).digest("hex");
const bytesOf = (f: DriveMockFile): Buffer => (Buffer.isBuffer(f.body) ? f.body : Buffer.from(f.body ?? "", "utf8"));
const tokenValue = (prefix: string): string => `${prefix}-${randomBytes(12).toString("hex")}`;
/** Drive's error body. */
const driveError = (code: number, reason: string, status: string) => ({ error: { code, message: `mock ${reason}`, errors: [{ domain: "global", reason, message: `mock ${reason}` }], status } });
/** IAM Credentials' error body (google.rpc.Status). */
const iamError = (code: number, status: string) => ({ error: { code, message: `mock ${status}`, status } });

export async function startDriveMock(): Promise<DriveMock> {
  const metadataTokens = new Set<string>();
  const driveTokens = new Set<string>();
  let metadataToken = tokenValue("mdtok");
  let driveToken = tokenValue("drivetok");
  metadataTokens.add(metadataToken);
  const mock = {
    projectId: DRIVE_MOCK_PROJECT,
    vmAccount: DRIVE_MOCK_VM_ACCOUNT,
    driveAccount: DRIVE_MOCK_DRIVE_ACCOUNT,
    folders: new Map<string, string>(),
    hidden: new Set<string>(),
    files: [] as DriveMockFile[],
    requests: [] as DriveMockRequest[],
    failNext: {} as DriveMock["failNext"],
    pageSize: 200,
    grants: new Set([DRIVE_MOCK_DRIVE_ACCOUNT]),
    driveApiOff: false,
    chunkedMedia: false,
    mediaDelayMs: 0,
    now: () => Date.now(),
    tokenSeconds: 900,
    mints: 0,
  } as unknown as DriveMock;

  const visibleFolder = (id: string) => mock.folders.has(id) && !mock.hidden.has(id);
  const visibleFile = (id: string) => mock.files.find((f) => f.id === id && !f.trashed && f.parents.some(visibleFolder));

  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", async () => {
      const target = req.url ?? "/";
      const u = new URL(target, "http://drive.invalid");
      const path = decodeURIComponent(u.pathname);
      const body = Buffer.concat(chunks).toString("utf8");
      let json: unknown = null;
      try {
        json = body ? JSON.parse(body) : null;
      } catch {
        json = null;
      }
      const authz = String(req.headers.authorization ?? "");
      const bearer = authz.startsWith("Bearer ") ? authz.slice(7) : null;
      const auth: DriveMockAuth = bearer === null ? "none" : metadataTokens.has(bearer) ? "metadata" : driveTokens.has(bearer) ? "drive" : "other";
      let route: DriveMockRoute = "unknown";
      if (path === "/computeMetadata/v1/instance/service-accounts/default/token") route = "metadata-token";
      else if (path === "/computeMetadata/v1/project/project-id") route = "project-id";
      else if (/^\/iam\/v1\/projects\/-\/serviceAccounts\/[^/]+:generateAccessToken$/u.test(path)) route = "iam";
      else if (path === "/drive/v3/files") route = "files.list";
      else if (/^\/drive\/v3\/files\/[^/]+$/u.test(path)) route = u.searchParams.get("alt") === "media" ? "media" : "files.get";
      const record: DriveMockRequest = { route, method: req.method ?? "GET", path, query: Object.fromEntries(u.searchParams), auth, url: target, headers: Object.keys(req.headers), body, json };
      mock.requests.push(record);

      const send = (status: number, payload: unknown, type = "application/json", headers: Record<string, string> = {}) => {
        const buf = Buffer.isBuffer(payload) ? payload : Buffer.from(typeof payload === "string" ? payload : JSON.stringify(payload));
        res.writeHead(status, { ...headers, "Content-Type": type, "Content-Length": buf.length });
        res.end(buf);
      };
      const queued = mock.failNext[route]?.shift();
      if (queued) {
        if (queued.delayMs) await new Promise((r) => setTimeout(r, queued.delayMs));
        if (queued.drop) {
          req.socket.destroy();
          return;
        }
        return send(queued.status ?? 200, queued.text ?? queued.json ?? {}, queued.text !== undefined ? "text/plain" : "application/json", queued.headers);
      }

      switch (route) {
        case "metadata-token":
          if (req.headers["metadata-flavor"] !== "Google") return send(403, "missing Metadata-Flavor", "text/plain");
          return send(200, { access_token: metadataToken, expires_in: 3599, token_type: "Bearer" });
        case "project-id":
          if (req.headers["metadata-flavor"] !== "Google") return send(403, "missing Metadata-Flavor", "text/plain");
          return send(200, mock.projectId, "application/text");
        case "iam": {
          if (bearer !== metadataToken) return send(401, iamError(401, "UNAUTHENTICATED"));
          const account = /serviceAccounts\/([^/]+):generateAccessToken$/u.exec(path)![1]!;
          if (account === mock.vmAccount) return send(400, iamError(400, "FAILED_PRECONDITION"));
          if (!mock.grants.has(account)) return send(403, iamError(403, "PERMISSION_DENIED"));
          const j = json as { scope?: unknown; lifetime?: unknown } | null;
          if (!j || JSON.stringify(j.scope) !== JSON.stringify([DRIVE_READONLY]) || j.lifetime !== "900s") return send(400, iamError(400, "INVALID_ARGUMENT"));
          driveToken = tokenValue("drivetok");
          driveTokens.add(driveToken);
          mock.mints += 1;
          return send(200, { accessToken: driveToken, expireTime: new Date(mock.now() + mock.tokenSeconds * 1000).toISOString() });
        }
        case "files.get":
        case "files.list":
        case "media": {
          if (bearer !== driveToken || !driveTokens.has(bearer)) return send(401, driveError(401, "authError", "UNAUTHENTICATED"));
          if (mock.driveApiOff) return send(403, driveError(403, "accessNotConfigured", "PERMISSION_DENIED"));
          if (route === "files.list") {
            const m = /^'([A-Za-z0-9_-]+)' in parents and trashed = false$/u.exec(u.searchParams.get("q") ?? "");
            if (!m) return send(400, driveError(400, "invalidQuery", "INVALID_ARGUMENT"));
            const folder = m[1]!;
            const all = visibleFolder(folder)
              ? mock.files.filter((f) => !f.trashed && f.parents.includes(folder)).sort((a, b) => Date.parse(b.modifiedTime ?? "1970-01-01T00:00:00Z") - Date.parse(a.modifiedTime ?? "1970-01-01T00:00:00Z"))
              : [];
            const size = Math.min(Number(u.searchParams.get("pageSize") ?? 100), mock.pageSize);
            const offset = Number((u.searchParams.get("pageToken") ?? "p0").slice(1)) || 0;
            const page = all.slice(offset, offset + size).map((f) => {
              const b = bytesOf(f);
              const size = f.size === undefined ? b.length : f.size;
              const sum = f.md5 === undefined ? md5(b) : f.md5;
              return {
                id: f.id,
                name: f.name,
                mimeType: f.mimeType ?? "application/json",
                ...(size === null ? {} : { size: String(size) }),
                ...(sum === null ? {} : { md5Checksum: sum }),
                ...(f.modifiedTime ? { modifiedTime: f.modifiedTime } : {}),
              };
            });
            return send(200, { files: page, ...(offset + size < all.length ? { nextPageToken: `p${offset + size}` } : {}) });
          }
          const id = path.slice("/drive/v3/files/".length);
          if (route === "files.get") {
            if (visibleFolder(id)) return send(200, { id, name: mock.folders.get(id), mimeType: FOLDER_MIME });
            const f = visibleFile(id);
            return f ? send(200, { id: f.id, name: f.name, mimeType: f.mimeType ?? "application/json" }) : send(404, driveError(404, "notFound", "NOT_FOUND"));
          }
          const f = visibleFile(id);
          if (!f) return send(404, driveError(404, "notFound", "NOT_FOUND"));
          if ((f.mimeType ?? "").startsWith("application/vnd.google-apps.")) return send(403, driveError(403, "fileNotDownloadable", "PERMISSION_DENIED"));
          if (mock.mediaDelayMs) await new Promise((r) => setTimeout(r, mock.mediaDelayMs));
          const b = bytesOf(f);
          if (!mock.chunkedMedia) return send(200, b, "application/json");
          res.writeHead(200, { "Content-Type": "application/json" });
          for (let i = 0; i < b.length; i += 16 * 1024) res.write(b.subarray(i, i + 16 * 1024));
          res.end();
          return;
        }
        default:
          return send(404, { error: { code: 404, message: "no such route" } });
      }
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", () => done()));
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;
  return Object.assign(mock, {
    base,
    metadataBase: `${base}/computeMetadata/v1`,
    iamBase: `${base}/iam/v1`,
    driveBase: `${base}/drive/v3`,
    env: { ERP_METADATA_BASE: `${base}/computeMetadata/v1`, ERP_IAMCRED_API_BASE: `${base}/iam/v1`, ERP_DRIVE_API_BASE: `${base}/drive/v3` },
    issued: () => [...metadataTokens, ...driveTokens],
    rotateDriveToken: () => {
      // the cached token stops working (Drive answers 401); the next mint hands out a new one
      driveToken = tokenValue("drivetok-unminted");
    },
    add: (file: DriveMockFile) => (mock.files.push(file), file),
    routes: (route: DriveMockRoute) => mock.requests.filter((r) => r.route === route),
    close: () =>
      new Promise<void>((done) => {
        server.closeAllConnections();
        server.close(() => done());
      }),
  });
}
