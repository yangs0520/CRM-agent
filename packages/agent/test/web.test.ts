/**
 * The dedicated screen (kit 0.12.7, PRD R17 G안 — https://g9-crm.web.app): Firebase ID token checks (fake RSA keys and
 * a fake JWKS), the web API on 127.0.0.1 (in-memory bucket, PGlite), roles, the screen's request check against Code.gs
 * itself (node:vm), the bucket bridge handling what the web API wrote, the web build, and Index.html at the dedicated
 * address in headless Chromium with a fake Google sign-in. Synthetic data only.
 */
import { createHash, generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { getEventListeners } from "node:events";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statfsSync } from "node:fs";
import { createServer, request as httpRequest, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import vm from "node:vm";
import { gunzipSync } from "node:zlib";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  checkRequest,
  CloudBridge,
  DEAL_NEEDS_INQUIRY,
  PI_FROM_ERP,
  SEND_NOW_KINDS_ONLY,
  SEND_NOW_NOTE,
  SEND_NOW_PROPOSAL,
  SEND_NOW_WEB_ONLY,
  SHOWN_SHA_MISSING,
  STATE_FILES,
  STUDIO_APPROVE_WEB_ONLY,
  SyncWake,
} from "../src/cloud/bridge.js";
import type { GcsObject, ObjectStore } from "../src/cloud/gcs.js";
import { screenRequest } from "../src/cloud/screen-request.js";
import { createWebApi, PREVIEW_NONE, PREVIEW_ROLE_REFUSED, REAUTH_MINUTES_DEFAULT, reauthMinutesFromEnv, reauthText, StateMirror, WEB_API_CLAIM, WEB_API_PORT, WEB_ROUTES } from "../src/cloud/web-api.js";
import { bearerToken, FirebaseTokenVerifier, jwksMaxAge, JwksCache, parseJwks, TokenError } from "../src/cloud/web-auth.js";
import { main } from "../src/cli.js";
import { TemplateRepository } from "../src/messages/templates.js";
import { CrmRepository, MessageRepository, type Db } from "../src/storage/index.js";
import { SEND_CANCEL_TRIED, SEND_CANCEL_WINDOW_OVER, SEND_CANCELLED } from "../src/v6/approvals.js";
import { APPROVER_ONLY_KINDS, roleRefusal, webAccess, WebUserRepository, WEB_APPROVAL_REFUSED, WEB_NOT_REGISTERED, WEB_PAGE_APPROVAL_REFUSED, WEB_VIEWER_REFUSED } from "../src/storage/web-users.js";
import { PLATE_CHECK_REQUIRED } from "../src/studio/settings.js";
import { SEED_JPEG_B64, SEED_TG, seedCloud, seedTelegram, seedTelegramMedia } from "./helpers/cloud-seed.js";
import { MessagePreviewRepository } from "../src/storage/previews.js";
import { ApproveClient } from "../src/studio/approve.js";
import { WebDraftFlow } from "../src/studio/flow.js";
import { readStudioKeyStatus, STUDIO_KEY_QUIET, STUDIO_KEY_STATE, StudioApprovals } from "../src/studio/vm-key.js";
import { Secret } from "../src/whatsapp/config.js";
import { openTestDb, resetTestDb } from "./helpers/db.js";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const CODE = readFileSync(join(ROOT, "cloud/apps_script/Code.gs"), "utf8");
const PROJECT = "g9auto-test";
const OWNER = "owner@example.com";
const STAFF = "staff@example.com";
const VIEWER = "viewer@example.com";
const NOW_S = 1_800_000_000;

/* ── fake Google keys ── */
const { privateKey: KEY1, publicKey: PUB1 } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const { privateKey: KEY2, publicKey: PUB2 } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = (pub: KeyObject, kid: string) => ({ ...(pub.export({ format: "jwk" }) as Record<string, unknown>), kid, alg: "RS256", use: "sig" });

function claims(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    iss: `https://securetoken.google.com/${PROJECT}`, aud: PROJECT, auth_time: NOW_S - 600, user_id: "uid-1", sub: "uid-1",
    iat: NOW_S - 30, exp: NOW_S + 3570, email: "Owner@Example.com", email_verified: true,
    firebase: { identities: { "google.com": ["1"], email: ["owner@example.com"] }, sign_in_provider: "google.com" }, ...over,
  };
}
function token(c: Record<string, unknown> = claims(), opts: { kid?: string | null; key?: KeyObject; alg?: string } = {}): string {
  const header: Record<string, unknown> = { alg: opts.alg ?? "RS256", typ: "JWT" };
  if (opts.kid !== null) header.kid = opts.kid ?? "k1";
  const h = Buffer.from(JSON.stringify(header)).toString("base64url");
  const p = Buffer.from(JSON.stringify(c)).toString("base64url");
  const s = sign("sha256", Buffer.from(`${h}.${p}`), opts.key ?? KEY1).toString("base64url");
  return `${h}.${p}.${s}`;
}
/** A JWKS endpoint stand-in: the keys it serves can change; every call is counted. */
function fakeJwks(keys: Array<Record<string, unknown>> = [jwk(PUB1, "k1")], cacheControl = "public, max-age=19000") {
  const state = { keys, calls: 0, fail: false as boolean | number, cacheControl };
  const fetch = (async () => {
    state.calls += 1;
    if (state.fail === true) throw new TypeError("network");
    if (typeof state.fail === "number") return new Response("no", { status: state.fail });
    return new Response(JSON.stringify({ keys: state.keys }), { status: 200, headers: { "Content-Type": "application/json", "Cache-Control": state.cacheControl } });
  }) as unknown as typeof globalThis.fetch;
  return { state, fetch };
}

describe("Firebase ID tokens (web-auth.ts — the ERP auth.rs rules)", () => {
  let clock = NOW_S * 1000;
  const make = (j = fakeJwks()) => ({ j, v: new FirebaseTokenVerifier(PROJECT, new JwksCache({ fetch: j.fetch, now: () => clock }), () => Math.floor(clock / 1000)) });
  beforeEach(() => {
    clock = NOW_S * 1000;
  });

  it("takes a Google sign-in token of the project and gives the address in lower case", async () => {
    const { v } = make();
    // kit 0.12.11: and when the account last signed in with Google (auth_time - [사진 페이지 승인] wants a recent one)
    expect(await v.verify(token())).toEqual({ email: "owner@example.com", exp: NOW_S + 3570, auth_time: NOW_S - 600 });
    // email_verified as the string "true" too (Firebase sends either)
    expect((await v.verify(token(claims({ email_verified: "true" })))).email).toBe("owner@example.com");
    // 60 s of leeway either side
    expect((await v.verify(token(claims({ exp: NOW_S - 59 })))).email).toBe("owner@example.com");
    expect((await v.verify(token(claims({ iat: NOW_S + 59, auth_time: NOW_S + 59 })))).email).toBe("owner@example.com");
  });

  const refused: Array<[string, () => string, string]> = [
    ["expired", () => token(claims({ exp: NOW_S - 61 })), "expired"],
    ["no exp", () => token(claims({ exp: undefined })), "exp_missing"],
    ["not yet valid (nbf)", () => token(claims({ nbf: NOW_S + 120 })), "nbf"],
    ["another project's issuer", () => token(claims({ iss: "https://securetoken.google.com/other-project" })), "iss"],
    ["another audience", () => token(claims({ aud: "other-project" })), "aud"],
    ["issued in the future", () => token(claims({ iat: NOW_S + 61 })), "iat_future"],
    ["no iat", () => token(claims({ iat: undefined })), "iat_missing"],
    ["no auth_time", () => token(claims({ auth_time: undefined })), "auth_time_missing"],
    ["auth_time in the future", () => token(claims({ auth_time: NOW_S + 61 })), "auth_time_future"],
    ["empty sub", () => token(claims({ sub: "" })), "sub"],
    ["sub over 128", () => token(claims({ sub: "x".repeat(129) })), "sub"],
    ["password sign-in", () => token(claims({ firebase: { sign_in_provider: "password" } })), "provider"],
    ["anonymous (no firebase claim)", () => token(claims({ firebase: undefined })), "provider"],
    ["no email", () => token(claims({ email: undefined })), "email"],
    ["email not verified", () => token(claims({ email_verified: false })), "email_unverified"],
    ["email_verified \"false\"", () => token(claims({ email_verified: "false" })), "email_unverified"],
    ["HS256 header", () => token(claims(), { alg: "HS256" }), "alg"],
    ["alg none", () => `${Buffer.from(JSON.stringify({ alg: "none", kid: "k1" })).toString("base64url")}.${Buffer.from(JSON.stringify(claims())).toString("base64url")}.`, "alg"],
    ["no kid", () => token(claims(), { kid: null }), "kid"],
    ["signed by another key", () => token(claims(), { key: KEY2 }), "signature"],
    ["claims changed after signing", () => {
      const [h, , s] = token().split(".");
      return `${h}.${Buffer.from(JSON.stringify(claims({ email: "attacker@example.com" }))).toString("base64url")}.${s}`;
    }, "signature"],
    ["two parts", () => token().split(".").slice(0, 2).join("."), "shape"],
    ["over 8192 characters", () => `${token()}${"A".repeat(8200)}`, "length"],
  ];
  it.each(refused)("refuses %s", async (_name, t, reason) => {
    const { v } = make();
    const err = await v.verify(t()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TokenError);
    expect((err as TokenError).code).toBe("invalid_token");
    expect((err as TokenError).reason).toBe(reason);
    // nothing of the token in the message
    expect((err as Error).message).not.toMatch(/owner|attacker|eyJ/);
  });

  it("fetches the keys once, again for an unknown kid at most every 30 s, and keeps old keys when Google cannot be reached", async () => {
    const { j, v } = make();
    await v.verify(token());
    await v.verify(token());
    expect(j.state.calls).toBe(1);
    // a new key Google rotated in: fetched once (after the 30 s gap since the last fetch), then found
    j.state.keys = [jwk(PUB1, "k1"), jwk(PUB2, "k2")];
    await expect(v.verify(token(claims(), { kid: "k2", key: KEY2 }))).rejects.toMatchObject({ reason: "unknown_kid" });
    expect(j.state.calls).toBe(1);
    clock += 31_000;
    expect((await v.verify(token(claims(), { kid: "k2", key: KEY2 }))).email).toBe("owner@example.com");
    expect(j.state.calls).toBe(2);
    // a kid nobody knows: no further fetch within 30 s
    await expect(v.verify(token(claims(), { kid: "k9" }))).rejects.toMatchObject({ code: "invalid_token", reason: "unknown_kid" });
    expect(j.state.calls).toBe(2);
    clock += 31_000;
    await expect(v.verify(token(claims(), { kid: "k9" }))).rejects.toMatchObject({ reason: "unknown_kid" });
    expect(j.state.calls).toBe(3);
    // the keys ran out (max-age 19000 s) and Google is down: the key held still verifies
    clock += 20_000_000;
    j.state.fail = true;
    const late = claims({ iat: Math.floor(clock / 1000) - 10, exp: Math.floor(clock / 1000) + 3000, auth_time: Math.floor(clock / 1000) - 10 });
    expect((await v.verify(token(late))).email).toBe("owner@example.com");
    // an unknown kid while Google is down: 503, not "sign in again"
    clock += 31_000;
    await expect(v.verify(token(claims({ ...late }), { kid: "k7" }))).rejects.toMatchObject({ code: "jwks_unavailable" });
  });

  it("calls that come while the keys are being fetched wait for that fetch (a cold start, a key Google rotated in)", async () => {
    const j = fakeJwks();
    let release: () => void = () => {};
    const slow = (async (...a: Parameters<typeof globalThis.fetch>) => {
      await new Promise<void>((r) => (release = r));
      return j.fetch(...a);
    }) as typeof globalThis.fetch;
    const { v } = make({ ...j, fetch: slow });
    // cold start: two calls at once, one fetch, both verified (not "no keys" for the second)
    const cold = Promise.allSettled([v.verify(token()), v.verify(token())]);
    await new Promise((r) => setTimeout(r, 10));
    release();
    expect((await cold).map((x) => x.status)).toEqual(["fulfilled", "fulfilled"]);
    expect(j.state.calls).toBe(1);
    // Google rotated k2 in: two calls with the new kid, one fetch, both verified (not "unknown key" for the second)
    j.state.keys = [jwk(PUB1, "k1"), jwk(PUB2, "k2")];
    clock += 31_000;
    const k2 = () => v.verify(token(claims({ iat: Math.floor(clock / 1000) - 10, auth_time: Math.floor(clock / 1000) - 10, exp: Math.floor(clock / 1000) + 3000 }), { kid: "k2", key: KEY2 }));
    const rotated = Promise.allSettled([k2(), k2()]);
    await new Promise((r) => setTimeout(r, 10));
    release();
    expect((await rotated).map((x) => x.status)).toEqual(["fulfilled", "fulfilled"]);
    expect(j.state.calls).toBe(2);
  });

  it("a key held but past its age keeps verifying at once while another call refetches (only an unknown kid waits for that fetch)", async () => {
    const j = fakeJwks([jwk(PUB1, "k1")], "public, max-age=60");
    let hold = false;
    let release: () => void = () => {};
    const slow = (async (...a: Parameters<typeof globalThis.fetch>) => {
      if (hold) await new Promise<void>((r) => (release = r));
      return j.fetch(...a);
    }) as typeof globalThis.fetch;
    const { v } = make({ ...j, fetch: slow });
    const fresh = () => token(claims({ iat: Math.floor(clock / 1000) - 10, auth_time: Math.floor(clock / 1000) - 10, exp: Math.floor(clock / 1000) + 3000 }));
    await v.verify(fresh());
    // k1 ran out (max-age 60): the next call refetches, slowly
    clock += 61_000;
    hold = true;
    const first = v.verify(fresh());
    await new Promise((r) => setTimeout(r, 5));
    let secondDone = false;
    const second = v.verify(fresh()).then((x) => ((secondDone = true), x));
    await new Promise((r) => setTimeout(r, 20));
    expect(secondDone).toBe(true);
    release();
    expect([(await first).email, (await second).email]).toEqual(["owner@example.com", "owner@example.com"]);
    expect(j.state.calls).toBe(2);
  });

  it("answers jwks_unavailable when no key could ever be fetched", async () => {
    const j = fakeJwks();
    j.state.fail = 500;
    const { v } = make(j);
    await expect(v.verify(token())).rejects.toMatchObject({ code: "jwks_unavailable", reason: "jwks_http_500" });
  });

  it("reads only RS256 signing keys and clamps the cache age to 60 s - 24 h", () => {
    const keys = parseJwks({ keys: [{ kty: "EC", kid: "a", crv: "P-256" }, { ...jwk(PUB1, "b"), alg: "RS512" }, { ...jwk(PUB1, "c"), use: "enc" }, jwk(PUB1, "d"), { kty: "RSA", kid: "e", n: 123, e: "AQAB" }] });
    expect([...keys.keys()]).toEqual(["d"]);
    expect([jwksMaxAge("public, max-age=5"), jwksMaxAge("max-age=999999"), jwksMaxAge(null), jwksMaxAge("public, max-age=21600, must-revalidate")]).toEqual([60, 86_400, 3600, 21_600]);
    expect([bearerToken("Bearer a.b.c"), bearerToken("bearer a.b.c"), bearerToken("Basic x"), bearerToken(undefined), bearerToken("Bearer a b")]).toEqual(["a.b.c", null, null, null, null]);
    expect(() => new FirebaseTokenVerifier("Bad Project", new JwksCache())).toThrow(RangeError);
  });
});

/* ── roles ── */
describe("roles (storage/web-users.ts) and the bridge's check of web requests", () => {
  it("lets install approvers in as approvers, a row decides for its account, staff never approve, viewers send nothing", () => {
    expect(webAccess(OWNER, [OWNER], null)).toEqual({ ok: true, role: "approver", source: "install" });
    expect(webAccess(OWNER, [OWNER], { role: "approver", active: false })).toMatchObject({ ok: false, code: "account_disabled" });
    expect(webAccess(STAFF, [OWNER], { role: "staff", active: true })).toEqual({ ok: true, role: "staff", source: "table" });
    expect(webAccess("nobody@example.com", [OWNER], null)).toEqual({ ok: false, error: WEB_NOT_REGISTERED, code: "account_not_registered" });
    expect([roleRefusal("approver", "DISPATCH_APPROVE"), roleRefusal("staff", "DISPATCH_APPROVE"), roleRefusal("staff", "DISPATCH_REJECT"), roleRefusal("staff", "MESSAGE_DRAFT"), roleRefusal("viewer", "MESSAGE_STATE")])
      .toEqual([null, WEB_APPROVAL_REFUSED, WEB_APPROVAL_REFUSED, null, WEB_VIEWER_REFUSED]);
    // kit 0.12.11: [보내기] (a draft with send_now - its own approval) and [보내기 취소] are the send approval too
    expect([roleRefusal("approver", "MESSAGE_DRAFT", true), roleRefusal("staff", "MESSAGE_DRAFT", true), roleRefusal("staff", "TEMPLATE_DRAFT", true), roleRefusal("viewer", "MESSAGE_DRAFT", true)])
      .toEqual([null, WEB_APPROVAL_REFUSED, WEB_APPROVAL_REFUSED, WEB_VIEWER_REFUSED]);
    expect([roleRefusal("approver", "DISPATCH_CANCEL"), roleRefusal("staff", "DISPATCH_CANCEL"), roleRefusal("viewer", "DISPATCH_CANCEL")]).toEqual([null, WEB_APPROVAL_REFUSED, WEB_VIEWER_REFUSED]);
  });

  it("kit 0.12.11: [사진 페이지 승인] (STUDIO_APPROVE) is the approvers' as the send approval is - staff get their own words, viewers nothing", () => {
    expect(APPROVER_ONLY_KINDS.has("STUDIO_APPROVE")).toBe(true);
    expect([roleRefusal("approver", "STUDIO_APPROVE"), roleRefusal("staff", "STUDIO_APPROVE"), roleRefusal("viewer", "STUDIO_APPROVE")]).toEqual([null, WEB_PAGE_APPROVAL_REFUSED, WEB_VIEWER_REFUSED]);
    expect(WEB_PAGE_APPROVAL_REFUSED).toBe("사진 페이지 승인은 승인자만 할 수 있습니다");
  });

  it("checks a web request (via web) by the account's role and an Apps Script one by CRM_CLOUD_APPROVERS only", () => {
    const users = new Map([[STAFF, { role: "staff" as const, active: true }], [VIEWER, { role: "viewer" as const, active: true }], ["off@example.com", { role: "approver" as const, active: false }]]);
    const req = (actor: string, kind: string, extra: Record<string, unknown> = {}) => ({ schema_version: 1, id: "abcdefgh1234", kind, actor, ...extra });
    const reject = { dispatch_id: "D1" };
    const state = { message_id: "M1", state: "done" };
    expect(checkRequest(req(OWNER, "DISPATCH_REJECT", { ...reject, via: "web" }), "abcdefgh1234", [OWNER], users)).toMatchObject({ ok: true, request: { via: "web", actor: OWNER } });
    expect(checkRequest(req(STAFF, "DISPATCH_REJECT", { ...reject, via: "web" }), "abcdefgh1234", [OWNER], users)).toEqual({ ok: false, error: WEB_APPROVAL_REFUSED });
    expect(checkRequest(req(STAFF, "MESSAGE_STATE", { ...state, via: "web" }), "abcdefgh1234", [OWNER], users)).toMatchObject({ ok: true });
    expect(checkRequest(req(VIEWER, "MESSAGE_STATE", { ...state, via: "web" }), "abcdefgh1234", [OWNER], users)).toEqual({ ok: false, error: WEB_VIEWER_REFUSED });
    expect(checkRequest(req("off@example.com", "MESSAGE_STATE", { ...state, via: "web" }), "abcdefgh1234", [OWNER], users)).toMatchObject({ ok: false });
    expect(checkRequest(req("nobody@example.com", "MESSAGE_STATE", { ...state, via: "web" }), "abcdefgh1234", [OWNER], users)).toEqual({ ok: false, error: WEB_NOT_REGISTERED });
    // the Apps Script path: staff have no say there (only bucket writers are approvers), and nothing else than "web" counts
    expect(checkRequest(req(STAFF, "MESSAGE_STATE", state), "abcdefgh1234", [OWNER], users)).toEqual({ ok: false, error: "승인 권한이 없는 계정입니다" });
    expect(checkRequest(req(OWNER, "MESSAGE_STATE", state), "abcdefgh1234", [OWNER], users)).toMatchObject({ ok: true, request: { actor: OWNER } });
    expect((checkRequest(req(OWNER, "MESSAGE_STATE", state), "abcdefgh1234", [OWNER], users) as { request: Record<string, unknown> }).request.via).toBeUndefined();
    expect(checkRequest(req(OWNER, "MESSAGE_STATE", { ...state, via: "apps-script" }), "abcdefgh1234", [OWNER], users)).toEqual({ ok: false, error: "승인 권한이 없는 계정입니다" });
  });

  it("kit 0.12.11 [보내기]: send_now only via web, only from an approver, only on the three drafts, with the fingerprint of the text shown; [보내기 취소] for approvers on both screens", () => {
    const users = new Map([[STAFF, { role: "staff" as const, active: true }], [VIEWER, { role: "viewer" as const, active: true }]]);
    const req = (actor: string, kind: string, extra: Record<string, unknown> = {}) => ({ schema_version: 1, id: "abcdefgh1234", kind, actor, ...extra });
    const sha = "a".repeat(64);
    const now = { send_now: true, shown_sha256: sha };
    const draft = { customer_id: "C1", text: "Hello" };
    const check = (r: Record<string, unknown>) => checkRequest(r, "abcdefgh1234", [OWNER], users);
    expect(check(req(OWNER, "MESSAGE_DRAFT", { ...draft, ...now, confirm_account: true, via: "web" }))).toEqual({
      ok: true,
      request: { schema_version: 1, id: "abcdefgh1234", kind: "MESSAGE_DRAFT", actor: OWNER, via: "web", customer_id: "C1", text: "Hello", send_now: true, shown_sha256: sha, confirm_account: true },
    });
    expect(check(req(OWNER, "BUYER_TG_DRAFT", { buyer_code: "B1", text: "Hi", ...now, via: "web" }))).toMatchObject({ ok: true, request: { send_now: true, shown_sha256: sha } });
    expect(check(req(OWNER, "TEMPLATE_DRAFT", { customer_id: "C1", type_id: "T01", version: 1, lang: "en", ...now, confirm_account: false, via: "web" }))).toMatchObject({ ok: true, request: { send_now: true } });
    expect((check(req(OWNER, "TEMPLATE_DRAFT", { customer_id: "C1", type_id: "T01", version: 1, lang: "en", ...now, confirm_account: false, via: "web" })) as { request: Record<string, unknown> }).request.confirm_account).toBeUndefined();
    // send_now false or absent: an ordinary [승인 요청] (no fingerprint asked, none kept)
    expect(check(req(STAFF, "MESSAGE_DRAFT", { ...draft, send_now: false, shown_sha256: "x", via: "web" }))).toEqual({
      ok: true, request: { schema_version: 1, id: "abcdefgh1234", kind: "MESSAGE_DRAFT", actor: STAFF, via: "web", customer_id: "C1", text: "Hello" },
    });
    for (const [r, error] of [
      // staff and viewers: refused as the send approval is
      [req(STAFF, "MESSAGE_DRAFT", { ...draft, ...now, via: "web" }), WEB_APPROVAL_REFUSED],
      [req(VIEWER, "MESSAGE_DRAFT", { ...draft, ...now, via: "web" }), WEB_VIEWER_REFUSED],
      // the Apps Script screen: two steps there ([승인 요청] → [승인]), whoever writes the file
      [req(OWNER, "MESSAGE_DRAFT", { ...draft, ...now }), SEND_NOW_WEB_ONLY],
      [req(STAFF, "MESSAGE_DRAFT", { ...draft, ...now }), "승인 권한이 없는 계정입니다"],
      // a vehicle proposal stays [차량 제시] → 발송 승인; nothing but the three drafts
      [req(OWNER, "PROPOSAL_DRAFT", { customer_id: "C1", inquiry_id: "Q1", vis: ["NA123456"], ...now, via: "web" }), SEND_NOW_PROPOSAL],
      [req(OWNER, "CUSTOMER_NOTE", { customer_id: "C1", note: "x", ...now, via: "web" }), SEND_NOW_KINDS_ONLY],
      [req(OWNER, "DISPATCH_APPROVE", { dispatch_id: "D1", ...now, via: "web" }), SEND_NOW_KINDS_ONLY],
      // the fingerprint: 64 lower-case hex
      [req(OWNER, "MESSAGE_DRAFT", { ...draft, send_now: true, via: "web" }), SHOWN_SHA_MISSING],
      [req(OWNER, "MESSAGE_DRAFT", { ...draft, send_now: true, shown_sha256: "A".repeat(64), via: "web" }), SHOWN_SHA_MISSING],
      [req(OWNER, "MESSAGE_DRAFT", { ...draft, send_now: true, shown_sha256: "a".repeat(63), via: "web" }), SHOWN_SHA_MISSING],
      [req(OWNER, "MESSAGE_DRAFT", { ...draft, send_now: "yes", shown_sha256: sha, via: "web" }), "바로 보내기 값이 잘못되었습니다"],
      [req(OWNER, "MESSAGE_DRAFT", { ...draft, ...now, confirm_account: "yes", via: "web" }), "계좌 확인 값이 잘못되었습니다"],
    ] as const) {
      expect([r.kind, r.actor, check(r)]).toEqual([r.kind, r.actor, { ok: false, error }]);
    }
    // [보내기 취소]: approvers - the dedicated address's by role, the Apps Script screen's by CRM_CLOUD_APPROVERS
    expect(check(req(OWNER, "DISPATCH_CANCEL", { dispatch_id: "draft-x", via: "web" }))).toMatchObject({ ok: true, request: { kind: "DISPATCH_CANCEL", dispatch_id: "draft-x" } });
    expect(check(req(OWNER, "DISPATCH_CANCEL", { dispatch_id: "draft-x" }))).toMatchObject({ ok: true, request: { dispatch_id: "draft-x" } });
    expect(check(req(STAFF, "DISPATCH_CANCEL", { dispatch_id: "draft-x", via: "web" }))).toEqual({ ok: false, error: WEB_APPROVAL_REFUSED });
    expect(check(req(OWNER, "DISPATCH_CANCEL", { via: "web" }))).toEqual({ ok: false, error: "발송 번호가 없습니다" });
  });
});

/* ── the screen's request check = Code.gs submitRequest ── */
type Out = { ok: true; request: Record<string, unknown> } | { ok: false; error: string };
function codeGs(): (req: unknown) => Out {
  const written: Array<Record<string, unknown>> = [];
  const ctx: Record<string, unknown> = {
    UrlFetchApp: {
      fetch: (_url: string, opts: { payload: string }) => {
        written.push(JSON.parse(opts.payload) as Record<string, unknown>);
        return { getResponseCode: () => 200, getContentText: () => "{}" };
      },
    },
    Utilities: { getUuid: () => "00000000-0000-4000-8000-000000000000", newBlob: (s: string) => ({ getBytes: () => [...Buffer.from(s, "utf8")] }) },
    Session: { getEffectiveUser: () => ({ getEmail: () => OWNER }) },
    ScriptApp: { getOAuthToken: () => "t" },
  };
  vm.createContext(ctx);
  vm.runInContext(CODE.replace("var BUCKET = 'g9-crm-data-PROJECT';", "var BUCKET = 'g9-crm-data-test';"), ctx);
  return (req) => {
    try {
      // the screen's value crosses google.script.run as JSON
      (ctx.submitRequest as (r: unknown) => string)(JSON.parse(JSON.stringify(req)));
      return { ok: true, request: written.pop()! };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  };
}
const ID = "00000000000040008000000000000000";
const VIS = ["NA123456", "KM234567"];
const JOB = "a".repeat(32);
const CORPUS: unknown[] = [
  null, {}, { kind: "NOPE" }, { kind: "DISPATCH_APPROVE" }, { kind: "DISPATCH_APPROVE", dispatch_id: "D1" }, { kind: "DISPATCH_APPROVE", dispatch_id: "D1", confirm_account: true },
  { kind: "DISPATCH_APPROVE", dispatch_id: "D1", confirm_account: "yes" }, { kind: "DISPATCH_APPROVE", dispatch_id: "D1", confirm_account: false, note: "  ok  " },
  { kind: "DISPATCH_REJECT", dispatch_id: "D1", note: "x".repeat(201) }, { kind: "DISPATCH_REJECT", dispatch_id: "a\u0001b" }, { kind: "DISPATCH_REJECT", dispatch_id: 12345 },
  { kind: "MESSAGE_RELABEL", message_id: "M1", labels: ["inquiry.stock", "inquiry.stock", "fund.transfer"] }, { kind: "MESSAGE_RELABEL", message_id: "M1", labels: [] },
  { kind: "MESSAGE_RELABEL", message_id: "M1", labels: ["nope"] }, { kind: "MESSAGE_STATE", message_id: "M1", state: "doing" }, { kind: "MESSAGE_STATE", message_id: "M1", state: "x" },
  { kind: "MESSAGE_STAGE", message_id: "M1", stage: 0 }, { kind: "MESSAGE_STAGE", message_id: "M1", stage: 13 }, { kind: "MESSAGE_STAGE", message_id: "M1", stage: 14 }, { kind: "MESSAGE_STAGE", message_id: "M1", stage: 2.5 },
  { kind: "INQUIRY_TEST", text: "  Sorento 2021  " }, { kind: "INQUIRY_TEST", text: "" }, { kind: "INQUIRY_TEST", text: "a".repeat(2001) }, { kind: "INQUIRY_TEST", text: "x", date: "2026-02-30" }, { kind: "INQUIRY_TEST", text: "x", date: "2026-10-12", note: "ignored" },
  // kit 0.12.8 (owner ①): no date - every lot in auction now or scheduled - the same on all three sides
  { kind: "INQUIRY_TEST", text: "x", date: "" }, { kind: "INQUIRY_TEST", text: "x", date: "  " }, { kind: "INQUIRY_TEST", text: "x", date: null },
  { kind: "DEAL_CREATE", customer_id: "C1", title: "Sorento", stages: 13 }, { kind: "DEAL_CREATE", customer_id: "C1", title: "Sorento" },
  { kind: "DEAL_CREATE", customer_id: "C1", title: " Sorento ", stages: 13, stage: 4, currency: "USD", offer_amount: 12000, message_id: "M1", inquiry_id: "Q1" }, { kind: "DEAL_CREATE", customer_id: "C1", title: "x", stages: 13, currency: "usd" },
  { kind: "DEAL_CREATE", customer_id: "C1", title: "x".repeat(121), stages: 13 }, { kind: "DEAL_CREATE", customer_id: "C1", title: "x", stages: 13, offer_amount: -1 },
  // kit 0.12.8: the inquiry the deal starts from (MARK_REF_RE as is - no trimming); kit 0.12.9: required (none, "" and null refused)
  { kind: "DEAL_CREATE", customer_id: "C1", title: "x", stages: 13, inquiry_id: "Q-20261024093000-a1b2c3" }, { kind: "DEAL_CREATE", customer_id: "C1", title: "x", stages: 13, inquiry_id: "" },
  { kind: "DEAL_CREATE", customer_id: "C1", title: "x", stages: 13, inquiry_id: null }, { kind: "DEAL_CREATE", customer_id: "C1", title: "x", stages: 13, inquiry_id: " Q1" },
  { kind: "DEAL_CREATE", customer_id: "C1", title: "x", stages: 13, inquiry_id: "-bad" }, { kind: "DEAL_CREATE", customer_id: "C1", title: "x", stages: 13, inquiry_id: 12 },
  { kind: "DEAL_CREATE", customer_id: "C1", title: "x", stages: 13, inquiry_id: "Q".repeat(65) }, { kind: "DEAL_STAGE", deal_id: "D-0001", stage: 2, stages: 13, inquiry_id: "Q1" },
  { kind: "DEAL_STAGE", deal_id: "D-0001", stage: 7, stages: 13, amount: 500, paid_on: "2026-10-01" }, { kind: "DEAL_STAGE", deal_id: "D-0001", stage: 7, stages: 13, amount: 0 },
  { kind: "DEAL_STAGE", deal_id: "D-1", stage: 2, stages: 13 }, { kind: "DEAL_STAGE", deal_id: "D-0001", stage: 3, stages: 13, proposal: "stock" }, { kind: "DEAL_STAGE", deal_id: "D-0001", stage: 13, stages: 13, doc: { kind: "deregistration", state: "sent" } },
  { kind: "DEAL_STAGE", deal_id: "D-0001", stage: 13, stages: 13, doc: { kind: "x", state: "sent" } }, { kind: "DEAL_STAGE", deal_id: "D-0001", stage: 14, stages: 13 },
  { kind: "DEAL_EDIT", deal_id: "D-0001", fields: { title: " New ", status: "hold", currency: null, offer_amount: 5, terms: "FOB", next_action: null } },
  // kit 0.12.9: the 견적 comes from the ERP - pi_no · pi_amount refused wherever they stand
  { kind: "DEAL_EDIT", deal_id: "D-0001", fields: { title: " New ", pi_no: "PI-1" } }, { kind: "DEAL_EDIT", deal_id: "D-0001", fields: { pi_amount: null } },
  { kind: "DEAL_EDIT", deal_id: "D-0001", fields: { status: "cancelled" } },
  { kind: "DEAL_EDIT", deal_id: "D-0001", fields: {} }, { kind: "DEAL_EDIT", deal_id: "D-0001", fields: { stage: 3 } }, { kind: "DEAL_EDIT", deal_id: "D-0001", fields: { terms: "x".repeat(201) } },
  { kind: "CUSTOMER_NOTE", customer_id: "C1", note: " memo " }, { kind: "CUSTOMER_NOTE", customer_id: "C1", note: "  " },
  { kind: "MESSAGE_DRAFT", customer_id: "C1", text: " Hello " }, { kind: "MESSAGE_DRAFT", customer_id: "C1", text: "Hel​lo" }, { kind: "MESSAGE_DRAFT", customer_id: "C1", text: "x", attachments: [{}] },
  { kind: "MESSAGE_DRAFT", customer_id: "C1", text: "x", attachments: [] },
  { kind: "BUYER_LINK", customer_id: "C1", buyer_code: "B 01" }, { kind: "BUYER_UNLINK", customer_id: "C1" }, { kind: "TG_CONTACT_LINK", tg_user_id: 123456789, buyer_code: "B1" },
  { kind: "TG_CONTACT_DISMISS", tg_user_id: " 987 " }, { kind: "TG_CONTACT_DISMISS", tg_user_id: "0123" }, { kind: "BUYER_TG_DRAFT", buyer_code: "B1", text: "Hi" }, { kind: "ERP_SYNC" },
  { kind: "DEAL_ERP_LINK", deal_id: "D-0001", contract_no: " G9-2026-01 " }, { kind: "DEAL_ERP_LINK", deal_id: "D-0001", contract_no: "" },
  { kind: "TEMPLATE_DRAFT", customer_id: "C1", type_id: "T01", version: 1, lang: "ko" }, { kind: "TEMPLATE_DRAFT", customer_id: "C1", buyer_code: "B1", type_id: "T01", version: 1, lang: "ko" },
  { kind: "TEMPLATE_DRAFT", buyer_code: "B1", type_id: "T08", version: 2, lang: "en", erp_vids: ["v1", "v1", "v2"], web_draft_id: "b".repeat(32), manual: { bl_no: "ABCD123456", vessel: "Ocean Star", eta: "2026-11-01" }, body: "Dear {{buyer_name}}, hi" },
  { kind: "TEMPLATE_DRAFT", customer_id: "C1", type_id: "T08", version: 1, lang: "ko", manual: { vessel: "Star 123" } }, { kind: "TEMPLATE_DRAFT", customer_id: "C1", type_id: "T01", version: 1, lang: "ko", body: "{{x}}" },
  { kind: "TEMPLATE_DRAFT", customer_id: "C1", type_id: "T1", version: 1, lang: "ko" }, { kind: "TEMPLATE_DRAFT", customer_id: "C1", type_id: "T01", version: 0, lang: "ko" },
  { kind: "STUDIO_REQUEST", customer_id: "C1", dispatch_id: "D1", vis: [" na123456 ", "NA123456", "KM234567"], picks_request: "abcdefgh123" }, { kind: "STUDIO_REQUEST", customer_id: "C1", vis: [] },
  { kind: "STUDIO_REQUEST", customer_id: "C1", vis: ["NAI23456"] }, { kind: "STUDIO_PHOTOS", customer_id: "C1", vis: VIS }, { kind: "STUDIO_THUMBS", customer_id: "C1", dispatch_id: "D1", vis: Array.from({ length: 11 }, (_, i) => `NA12345${i % 10}`) },
  { kind: "STUDIO_PICKS", customer_id: "C1", dispatch_id: "D1", picks: [{ vis: "NA123456", job: JOB, idx: [3, 1, 2] }, { vis: "KM234567", job: JOB, all: true }] },
  { kind: "STUDIO_PICKS", customer_id: "C1", picks: [{ vis: "NA123456", job: JOB, idx: [1, 1] }] }, { kind: "STUDIO_PICKS", customer_id: "C1", picks: [{ vis: "NA123456", job: JOB, all: true, idx: [1] }] },
  { kind: "STUDIO_PICKS", customer_id: "C1", picks: [{ vis: "NA123456", job: "x" }] }, { kind: "STUDIO_PICKS", customer_id: "C1", picks: [{ vis: "NA123456", job: JOB, idx: [49] }] },
  { kind: "MARK_SET", customer_id: "C1", inquiry_id: "Q1", vis: VIS }, { kind: "MARK_SET", customer_id: "C1", inquiry_id: "Q1", vis: ["NA123456", "na123456"] },
  { kind: "MARK_SET", customer_id: "C1", inquiry_id: "Q1", vis: VIS, note: "no" }, { kind: "MARK_CLEAR", customer_id: "C1", inquiry_id: "Q1" }, { kind: "MARK_LIST", customer_id: "C1", inquiry_id: "-bad" },
  { kind: "INQUIRY_SEARCH", customer_id: "C1", inquiry_id: "Q1" }, { kind: "INQUIRY_SEARCH", customer_id: "C1", inquiry_id: "Q1", vis: VIS },
  { kind: "PROPOSAL_DRAFT", customer_id: "C1", inquiry_id: "Q1", vis: VIS, note: " for you " }, { kind: "PROPOSAL_DRAFT", customer_id: "C1", inquiry_id: "Q1", vis: Array.from({ length: 21 }, (_, i) => `NA1234${String(i).padStart(2, "0")}`) },
  { kind: "SEARCH_THUMBS", inquiry_id: "Q1", vis: VIS }, { kind: "SEARCH_THUMBS", search_id: "abcdefgh1234", vis: VIS }, { kind: "SEARCH_THUMBS", inquiry_id: "Q1", search_id: "abcdefgh1234", vis: VIS },
  { kind: "SEARCH_THUMBS", vis: VIS }, { kind: "MESSAGE_DRAFT", customer_id: "C1", text: "가".repeat(1001) },
  // kit 0.12.11: [보내기 취소]; send_now false is no [보내기] on any side
  { kind: "DISPATCH_CANCEL", dispatch_id: "draft-0000000000000001" }, { kind: "DISPATCH_CANCEL" }, { kind: "DISPATCH_CANCEL", dispatch_id: "a\u0001b", note: " x " },
  { kind: "MESSAGE_DRAFT", customer_id: "C1", text: "Hi", send_now: false, confirm_account: true },
];

describe("the screen's request check (screen-request.ts) = Code.gs submitRequest", () => {
  const gs = codeGs();
  it.each(CORPUS.map((c, i) => [i, c] as const))("case %i: same answer, same request", (_i, input) => {
    const want = gs(input);
    const got = screenRequest(JSON.parse(JSON.stringify(input ?? null)), { actor: OWNER, kitVersion: "0.12.7", newId: () => ID, now: () => new Date("2026-10-25T00:00:00Z") });
    if (!want.ok) {
      expect(got).toEqual(want);
      return;
    }
    expect(got.ok).toBe(true);
    const r = (got as { request: Record<string, unknown> }).request;
    // the web path's own: via "web", gs_version web-<kit>, its clock; the rest as Code.gs writes it
    expect(r).toMatchObject({ via: "web", gs_version: "web-0.12.7", actor: OWNER, at: "2026-10-25T00:00:00.000Z" });
    const strip = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([k]) => !["via", "gs_version", "at"].includes(k)));
    expect(strip(r)).toEqual(strip(want.request));
    // and the VM takes what the screen check let through as far as the request's own shape goes
    const vmCheck = checkRequest(r, ID, [OWNER], new Map());
    expect(vmCheck.ok ? "ok" : vmCheck.error).toBe("ok");
  });

  it("kit 0.12.11: STUDIO_APPROVE - Code.gs refuses it with the VM's words (the dedicated address's only); the web path takes a page id and the ticked plate check, nothing else, and the VM takes what it let through", () => {
    const web = (input: unknown) => screenRequest(input, { actor: OWNER, kitVersion: "0.12.11", newId: () => ID, now: () => new Date("2026-10-26T00:00:00Z") });
    const ok = { kind: "STUDIO_APPROVE", web_draft_id: "b".repeat(32), plate_checked: true };
    expect(gs(ok)).toEqual({ ok: false, error: STUDIO_APPROVE_WEB_ONLY });
    expect(gs({ kind: "STUDIO_APPROVE" })).toEqual({ ok: false, error: STUDIO_APPROVE_WEB_ONLY });
    const r = web(ok);
    expect(r).toEqual({ ok: true, request: { schema_version: 1, id: ID, kind: "STUDIO_APPROVE", actor: OWNER, at: "2026-10-26T00:00:00.000Z", gs_version: "web-0.12.11", via: "web", web_draft_id: "b".repeat(32), plate_checked: true } });
    expect(checkRequest((r as { request: Record<string, unknown> }).request, ID, [OWNER], new Map())).toMatchObject({ ok: true, request: { kind: "STUDIO_APPROVE", web_draft_id: "b".repeat(32), plate_checked: true } });
    // the same request without via web (Code.gs's path) is refused by the VM with the same words
    const { via: _via, ...gsShape } = (r as { request: Record<string, unknown> }).request;
    expect(checkRequest(gsShape, ID, [OWNER], new Map())).toEqual({ ok: false, error: STUDIO_APPROVE_WEB_ONLY });
    for (const [input, error] of [
      [{ ...ok, plate_checked: false }, PLATE_CHECK_REQUIRED],
      [{ ...ok, plate_checked: "true" }, PLATE_CHECK_REQUIRED],
      [{ kind: "STUDIO_APPROVE", web_draft_id: "b".repeat(32) }, PLATE_CHECK_REQUIRED],
      [{ ...ok, web_draft_id: "B".repeat(32) }, "사진 페이지 번호가 올바르지 않습니다"],
      [{ ...ok, web_draft_id: null }, "사진 페이지 번호가 올바르지 않습니다"],
      [{ ...ok, approval_key: "x" }, "사진 페이지 승인에 넣을 수 없는 값입니다: approval_key"],
      [{ ...ok, approver_email: OWNER }, "사진 페이지 승인에 넣을 수 없는 값입니다: approver_email"],
    ] as const) {
      expect([input, web(input)]).toEqual([input, { ok: false, error }]);
    }
  });

  it("kit 0.12.9: a deal without an inquiry and an edit of the 견적 are refused with the VM's words, on all three sides", () => {
    const web = (input: unknown) => screenRequest(input, { actor: OWNER, kitVersion: "0.12.9", newId: () => ID, now: () => new Date("2026-10-26T00:00:00Z") });
    for (const [input, error] of [
      [{ kind: "DEAL_CREATE", customer_id: "C1", title: "x", stages: 13 }, DEAL_NEEDS_INQUIRY],
      [{ kind: "DEAL_EDIT", deal_id: "D-0001", fields: { pi_no: "PI_261026-01" } }, PI_FROM_ERP],
    ] as const) {
      expect(web(input)).toEqual({ ok: false, error });
      expect(gs(input)).toEqual({ ok: false, error });
      expect(checkRequest({ schema_version: 1, id: ID, actor: OWNER, ...input }, ID, [OWNER], new Map())).toEqual({ ok: false, error });
    }
  });

  it("kit 0.12.11 [보내기]: send_now is the one difference - Code.gs refuses it; the web path keeps it with the fingerprint and the tick, the rest as Code.gs writes the same draft", () => {
    const web = (input: unknown) => screenRequest(JSON.parse(JSON.stringify(input)), { actor: OWNER, kitVersion: "0.12.11", newId: () => ID, now: () => new Date("2026-10-27T00:00:00Z") });
    const strip = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([k]) => !["via", "gs_version", "at", "send_now", "shown_sha256", "confirm_account"].includes(k)));
    const sha = createHash("sha256").update("Hello", "utf8").digest("hex");
    for (const draft of [
      { kind: "MESSAGE_DRAFT", customer_id: "C1", text: " Hello " },
      { kind: "BUYER_TG_DRAFT", buyer_code: "B1", text: "Hello" },
      { kind: "TEMPLATE_DRAFT", customer_id: "C1", type_id: "T04", version: 1, lang: "en", erp_vids: ["v1"] },
      { kind: "TEMPLATE_DRAFT", buyer_code: "B1", type_id: "T11", version: 2, lang: "ko", web_draft_id: "b".repeat(32), body: "Dear {{buyer_name}}, hi" },
    ]) {
      const asked = { ...draft, send_now: true, shown_sha256: sha, confirm_account: true };
      expect([draft.kind, gs(asked)]).toEqual([draft.kind, { ok: false, error: SEND_NOW_WEB_ONLY }]);
      const want = gs(draft);
      const got = web(asked);
      expect([draft.kind, want.ok, got.ok]).toEqual([draft.kind, true, true]);
      const r = (got as { request: Record<string, unknown> }).request;
      expect(r).toMatchObject({ send_now: true, shown_sha256: sha, confirm_account: true, via: "web", actor: OWNER });
      expect(strip(r)).toEqual(strip((want as { request: Record<string, unknown> }).request));
      expect(checkRequest(r, ID, [OWNER], new Map())).toMatchObject({ ok: true, request: { send_now: true, shown_sha256: sha, confirm_account: true } });
      // the tick unticked is no tick
      expect((web({ ...asked, confirm_account: false }) as { request: Record<string, unknown> }).request.confirm_account).toBeUndefined();
    }
    // the screen's refusals are the VM's words (the bad value in each side's own wording, as confirm_account's)
    for (const [input, error] of [
      [{ kind: "PROPOSAL_DRAFT", customer_id: "C1", inquiry_id: "Q1", vis: VIS, send_now: true, shown_sha256: sha }, SEND_NOW_PROPOSAL],
      [{ kind: "DISPATCH_CANCEL", dispatch_id: "D1", send_now: true, shown_sha256: sha }, SEND_NOW_KINDS_ONLY],
      [{ kind: "MESSAGE_DRAFT", customer_id: "C1", text: "Hello", send_now: true }, SHOWN_SHA_MISSING],
      [{ kind: "MESSAGE_DRAFT", customer_id: "C1", text: "Hello", send_now: true, shown_sha256: sha.toUpperCase() }, SHOWN_SHA_MISSING],
    ] as const) {
      expect([input.kind, web(input)]).toEqual([input.kind, { ok: false, error }]);
      expect([input.kind, checkRequest({ schema_version: 1, id: ID, actor: OWNER, via: "web", ...input }, ID, [OWNER], new Map())]).toEqual([input.kind, { ok: false, error }]);
      expect([input.kind, gs(input)]).toEqual([input.kind, { ok: false, error: SEND_NOW_WEB_ONLY }]);
    }
    expect(web({ kind: "MESSAGE_DRAFT", customer_id: "C1", text: "Hello", send_now: "yes", shown_sha256: sha })).toEqual({ ok: false, error: "바로 보내기 값이 올바르지 않습니다" });
    expect(web({ kind: "MESSAGE_DRAFT", customer_id: "C1", text: "Hello", send_now: true, shown_sha256: sha, confirm_account: "yes" })).toEqual({ ok: false, error: "계좌 확인 값이 올바르지 않습니다" });
  });
});

/* ── in-memory bucket ── */
class MemStore implements ObjectStore {
  readonly objects = new Map<string, { text: string; generation: string; created: string }>();
  private gen = 1;
  writes: string[] = [];
  async list(prefix: string): Promise<GcsObject[]> {
    return [...this.objects.entries()].filter(([n]) => n.startsWith(prefix)).sort(([a], [b]) => a.localeCompare(b)).map(([name, o]) => ({ name, size: Buffer.byteLength(o.text), generation: o.generation, time_created: o.created, updated: o.created }));
  }
  async getText(name: string): Promise<string | null> {
    return this.objects.get(name)?.text ?? null;
  }
  async putJson(name: string, value: unknown, opts: { ifGenerationMatch?: number | string } = {}): Promise<{ generation: string } | null> {
    if (opts.ifGenerationMatch !== undefined && String(this.objects.get(name)?.generation ?? 0) !== String(opts.ifGenerationMatch)) return null;
    const generation = String(++this.gen);
    this.objects.set(name, { text: JSON.stringify(value), generation, created: new Date(Date.UTC(2026, 9, 25, 0, 0, this.gen)).toISOString() });
    this.writes.push(name);
    return { generation };
  }
  async delete(name: string): Promise<boolean> {
    return this.objects.delete(name);
  }
  json(name: string): Record<string, unknown> | null {
    const t = this.objects.get(name)?.text;
    return t ? (JSON.parse(t) as Record<string, unknown>) : null;
  }
}

interface Answer {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  json: { value?: unknown; error?: { code: string; message: string } } | null;
  raw: Buffer;
}
function call(base: string, path: string, opts: { method?: string; token?: string | null; body?: unknown; type?: string; gzip?: boolean; rawBody?: Buffer } = {}): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const data = opts.rawBody ?? Buffer.from(opts.body === undefined ? "{}" : JSON.stringify(opts.body));
    const headers: Record<string, string> = { "Content-Type": opts.type ?? "application/json", "Content-Length": String(data.length) };
    if (opts.token !== null) headers.Authorization = `Bearer ${opts.token ?? token()}`;
    if (opts.gzip) headers["Accept-Encoding"] = "gzip";
    // the path as given (a URL string would be normalised: ../ and %2f must reach the server as they are)
    const u = new URL(base);
    const req = httpRequest({ host: u.hostname, port: u.port, path, method: opts.method ?? "POST", headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => {
        let raw = Buffer.concat(chunks);
        if (res.headers["content-encoding"] === "gzip") raw = gunzipSync(raw);
        let json = null;
        try {
          json = JSON.parse(raw.toString("utf8"));
        } catch {
          json = null;
        }
        resolve({ status: res.statusCode ?? 0, headers: res.headers, json, raw });
      });
    });
    req.on("error", reject);
    req.end(data);
  });
}

describe("the web API (web-api.ts) on 127.0.0.1 with the bucket bridge behind it", () => {
  let db: Db;
  let server: Server;
  let base: string;
  let store: MemStore;
  let mirror: StateMirror;
  let bridge: CloudBridge;
  let wakes = 0;
  /** The web API's clock (null: the real one) - a [보내기 취소] is the web API's at once, inside the VM's window by this clock. */
  let apiNow: Date | null = null;
  const logs: string[] = [];
  const asUser = (email: string) => token(claims({ email, sub: `uid-${email}` }));

  beforeAll(async () => {
    db = await openTestDb();
  });
  afterAll(async () => {
    await db?.close();
  });
  beforeEach(async () => {
    await resetTestDb(db);
    await seedCloud(db);
    const users = new WebUserRepository(db);
    await users.add(STAFF, "staff", "2026-10-25T00:00:00Z");
    await users.add(VIEWER, "viewer", "2026-10-25T00:00:00Z");
    await users.add("off@example.com", "staff", "2026-10-25T00:00:00Z");
    await users.off("off@example.com", "2026-10-25T00:00:00Z", [OWNER]);
    store = new MemStore();
    mirror = new StateMirror(store);
    bridge = new CloudBridge(db, { store, approvers: [OWNER], mirror, now: () => new Date("2026-10-11T02:00:00Z"), log: () => {} });
    wakes = 0;
    apiNow = null;
    logs.length = 0;
    const j = fakeJwks();
    const verifier = new FirebaseTokenVerifier(PROJECT, new JwksCache({ fetch: j.fetch }), () => NOW_S);
    server = createServer(
      createWebApi({ verifier, db, approvers: [OWNER], store, mirror, wake: () => (wakes += 1), kitVersion: "0.12.7", bucket: "g9-crm-data-test", log: (l) => logs.push(l), slowMsPerFailure: 0, now: () => apiNow ?? new Date() }),
    );
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterEach(async () => {
    await new Promise<void>((r) => server.close(() => r()));
  });

  it("answers only POST /api/v1/<route> — no query, no encoded or nested path — and no-store everywhere", async () => {
    expect(WEB_ROUTES).toEqual(["me", "state", "requests", "result", "test", "thumbs", "thumb-pack", "preview", "media-preview"]);
    expect(WEB_API_PORT).toBe(8794);
    for (const p of ["/", "/api/v1/", "/api/v1/nope", "/api/v1/me?x=1", "/api/v1/me/", "/api/v1/%6de", "/api/v1/../v1/me", "/API/V1/me", "/api/v2/me", "/api/v1/me%2f"]) {
      const a = await call(base, p);
      expect([p, a.status, a.json?.error?.code]).toEqual([p, 404, "route_not_found"]);
      expect(a.headers["cache-control"]).toBe("no-store");
    }
    const get = await call(base, "/api/v1/me", { method: "GET" });
    expect([get.status, get.headers.allow]).toEqual([405, "POST"]);
  });

  it("checks the token before anything else: none or bad 401, not registered or off 403, then the body", async () => {
    expect((await call(base, "/api/v1/me", { token: null })).json?.error?.code).toBe("unauthenticated");
    const bad = await call(base, "/api/v1/state", { token: token(claims({ aud: "other-project" })) });
    expect([bad.status, bad.json?.error?.code]).toEqual([401, "invalid_token"]);
    const expired = await call(base, "/api/v1/me", { token: token(claims({ exp: NOW_S - 120 })) });
    expect([expired.status, expired.json?.error?.code]).toEqual([401, "invalid_token"]);
    const stranger = await call(base, "/api/v1/me", { token: asUser("nobody@example.com") });
    expect([stranger.status, stranger.json?.error?.code, stranger.json?.error?.message]).toEqual([403, "account_not_registered", WEB_NOT_REGISTERED]);
    const off = await call(base, "/api/v1/state", { token: asUser("off@example.com") });
    expect([off.status, off.json?.error?.code]).toEqual([403, "account_disabled"]);
    // nothing of the state went out with those
    expect(JSON.stringify([bad.json, stranger.json, off.json])).not.toContain("Aziz");
    expect((await call(base, "/api/v1/me", { type: "text/plain" })).status).toBe(415);
    expect((await call(base, "/api/v1/me", { rawBody: Buffer.from("{not json") })).status).toBe(400);
    expect((await call(base, "/api/v1/me", { rawBody: Buffer.from("[1]") })).status).toBe(400);
    expect((await call(base, "/api/v1/requests", { body: { req: { kind: "INQUIRY_TEST", text: "x".repeat(70_000) } } })).status).toBe(413);
    // logs: route, status, reason - never a token or an address
    expect(logs.join("\n")).toMatch(/route=state status=401 reason=aud/);
    expect(logs.join("\n")).not.toMatch(/example\.com|eyJ/);
  });

  it("me: the account and its role", async () => {
    expect((await call(base, "/api/v1/me")).json?.value).toEqual({ email: OWNER, role: "approver", role_name: "승인자", kit_version: "0.12.7", gs_version: "web-0.12.7", reauth_minutes: 30 });
    expect((await call(base, "/api/v1/me", { token: asUser(STAFF) })).json?.value).toMatchObject({ email: STAFF, role: "staff" });
    expect((await call(base, "/api/v1/me", { token: asUser(VIEWER) })).json?.value).toMatchObject({ role: "viewer", role_name: "보기 전용" });
  });

  it("state: getState's answer from the files the bridge put in the bucket, versions by content, unchanged when the screen has them", async () => {
    const before = await call(base, "/api/v1/state");
    expect((before.json?.value as Record<string, unknown>).files).toEqual(Object.fromEntries(Object.keys(STATE_FILES).map((k) => [k, null])));
    await bridge.runOnce();
    const a = await call(base, "/api/v1/state", { gzip: true, body: { have: {} } });
    expect(a.headers["content-encoding"]).toBe("gzip");
    const v = a.json?.value as Record<string, any>;
    expect(v).toMatchObject({ account: OWNER, role: "approver", access: "web", gs_version: "web-0.12.7", bucket: "g9-crm-data-test", unchanged: [], errors: {} });
    for (const k of Object.keys(STATE_FILES) as Array<keyof typeof STATE_FILES>) {
      // the same content as the bucket's object
      expect([k, v[k]]).toEqual([k, store.json(STATE_FILES[k])]);
      expect(v.files[k].generation).toMatch(/^[0-9a-f]{24}$/);
    }
    const have = Object.fromEntries(Object.keys(STATE_FILES).map((k) => [k, v.files[k].generation]));
    const b = (await call(base, "/api/v1/state", { body: { have } })).json?.value as Record<string, any>;
    expect(b.unchanged.sort()).toEqual(Object.keys(STATE_FILES).sort());
    expect(b.messages).toBeNull();
    // a viewer reads the same
    expect(((await call(base, "/api/v1/state", { token: asUser(VIEWER) })).json?.value as Record<string, any>).messages).toEqual(store.json(STATE_FILES.messages));
  });

  it("before the bridge's first pass the files come from the bucket (a restarted VM)", async () => {
    const other = new MemStore();
    await new CloudBridge(db, { store: other, approvers: [OWNER], now: () => new Date("2026-10-11T02:00:00Z"), log: () => {} }).runOnce();
    for (const [n, o] of other.objects) store.objects.set(n, o);
    const v = (await call(base, "/api/v1/state")).json?.value as Record<string, any>;
    expect(v.summary).toEqual(other.json(STATE_FILES.summary));
    expect(v.files.summary.updated).toBe(String((other.json(STATE_FILES.summary) as { generated_at: string }).generated_at));
  });

  it("requests: Code.gs's check, the proved address as actor, via web, in the bucket; the loop is woken; the bridge answers it", async () => {
    const { inbound } = await seedIds(db);
    const refused = await call(base, "/api/v1/requests", { body: { req: { kind: "MESSAGE_STATE", message_id: inbound, state: "nope" } } });
    expect([refused.status, refused.json?.error?.message]).toEqual([400, "처리 상태를 고르세요"]);
    // the screen's actor field is ignored: the token says who
    const sent = await call(base, "/api/v1/requests", { token: asUser(STAFF), body: { req: { kind: "MESSAGE_STATE", message_id: inbound, state: "doing", actor: OWNER } } });
    expect(sent.status).toBe(200);
    const id = sent.json?.value as string;
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    expect(store.json(`requests/${id}.json`)).toMatchObject({ schema_version: 1, id, kind: "MESSAGE_STATE", actor: STAFF, via: "web", gs_version: "web-0.12.7" });
    expect(wakes).toBe(1);
    expect((await call(base, "/api/v1/result", { body: { id } })).json?.value).toBeNull();
    const report = await bridge.runOnce();
    expect([report.ok, report.rejected]).toEqual([1, 0]);
    expect((await call(base, "/api/v1/result", { body: { id } })).json?.value).toMatchObject({ id, ok: true });
    // staff may not approve or reject a send - refused before anything is written; viewers send nothing
    const writes = store.writes.length;
    const approve = await call(base, "/api/v1/requests", { token: asUser(STAFF), body: { req: { kind: "DISPATCH_REJECT", dispatch_id: "D1" } } });
    expect([approve.status, approve.json?.error?.message]).toEqual([403, WEB_APPROVAL_REFUSED]);
    const viewer = await call(base, "/api/v1/requests", { token: asUser(VIEWER), body: { req: { kind: "MESSAGE_STATE", message_id: inbound, state: "done" } } });
    expect([viewer.status, viewer.json?.error?.message]).toEqual([403, WEB_VIEWER_REFUSED]);
    expect(store.writes.length).toBe(writes);
    // the approver rejects it; and an account turned off after writing is refused by the bridge
    const rej = await call(base, "/api/v1/requests", { body: { req: { kind: "DISPATCH_REJECT", dispatch_id: "D1", note: "test" } } });
    const late = await call(base, "/api/v1/requests", { token: asUser(STAFF), body: { req: { kind: "CUSTOMER_NOTE", customer_id: "C1", note: "hi" } } });
    await new WebUserRepository(db).off(STAFF, "2026-10-25T01:00:00Z", [OWNER]);
    await bridge.runOnce();
    expect(store.json(`requests/${rej.json?.value}.done.json`)).toMatchObject({ ok: true });
    expect(store.json(`requests/${late.json?.value}.done.json`)).toMatchObject({ ok: false, error: "사용 중지된 계정입니다" });
  });

  it("kit 0.12.11 [보내기]: an approver's draft with send_now is written and approved by the bridge in one pass (web:<address>, 30 s to cancel); staff and viewers are refused before the bucket; [보내기 취소] the same way - done by the web API at once (kit 0.12.11 review M1)", async () => {
    await seedTelegram(db);
    const C = SEED_TG.customer_id;
    // the VM's one clock: the web API's (the press, a cancel) and the bridge's (the approval)
    const at = new Date("2026-10-11T02:00:00Z");
    apiNow = at;
    const text = "Your Sorento leaves on Friday.";
    const sha = createHash("sha256").update(text, "utf8").digest("hex");
    const ask = { kind: "MESSAGE_DRAFT", customer_id: C, text, send_now: true, shown_sha256: sha };
    // refused before anything is written: staff (the send approval is the approver's) and viewers (nothing at all)
    const writes = store.writes.length;
    const staff = await call(base, "/api/v1/requests", { token: asUser(STAFF), body: { req: ask } });
    expect([staff.status, staff.json?.error?.code, staff.json?.error?.message]).toEqual([403, "role", WEB_APPROVAL_REFUSED]);
    const viewer = await call(base, "/api/v1/requests", { token: asUser(VIEWER), body: { req: ask } });
    expect([viewer.status, viewer.json?.error?.message]).toEqual([403, WEB_VIEWER_REFUSED]);
    expect(store.writes.length).toBe(writes);
    expect(wakes).toBe(0);
    // staff's [승인 요청] of the same text still goes (it waits for the approver)
    const plain = await call(base, "/api/v1/requests", { token: asUser(STAFF), body: { req: { kind: "MESSAGE_DRAFT", customer_id: C, text } } });
    expect(plain.status).toBe(200);
    // the approver's: in the bucket with the fingerprint, the bridge (Telegram sending on, the VM's 30 s window) makes and approves the draft
    const sent = await call(base, "/api/v1/requests", { body: { req: { ...ask, actor: STAFF } } });
    expect(sent.status).toBe(200);
    const id = sent.json?.value as string;
    expect(store.json(`requests/${id}.json`)).toMatchObject({ kind: "MESSAGE_DRAFT", actor: OWNER, via: "web", send_now: true, shown_sha256: sha, at: at.toISOString() });
    const tgBridge = new CloudBridge(db, { store, approvers: [OWNER], mirror, now: () => at, log: () => {}, telegramSend: true, sendDelaySeconds: 30 });
    expect(await tgBridge.runOnce()).toMatchObject({ ok: 2, rejected: 0 });
    expect((await call(base, "/api/v1/result", { body: { id } })).json?.value).toEqual({ schema_version: 1, id, ok: true, at: at.toISOString() });
    const crm = new CrmRepository(db);
    expect(await crm.getDispatch(`draft-${id}`)).toMatchObject({ status: "approved", drafted_by: `web:${OWNER}`, decided_by: `web:${OWNER}`, decision_note: SEND_NOW_NOTE });
    expect(await crm.getDispatch(`draft-${plain.json?.value}`)).toMatchObject({ status: "pending_approval", drafted_by: `web:${STAFF}` });
    const queued = await db.query<{ send_state: string; next_send_at: Date }>("SELECT send_state, next_send_at FROM crm_dispatches WHERE dispatch_id = $1", [`draft-${id}`]);
    expect(queued.rows[0]).toEqual({ send_state: "queued", next_send_at: new Date(at.getTime() + 30_000) });
    // [보내기 취소]: staff refused before the bucket, the approver's goes through
    const w2 = store.writes.length;
    const staffCancel = await call(base, "/api/v1/requests", { token: asUser(STAFF), body: { req: { kind: "DISPATCH_CANCEL", dispatch_id: `draft-${id}` } } });
    expect([staffCancel.status, staffCancel.json?.error?.message]).toEqual([403, WEB_APPROVAL_REFUSED]);
    expect(store.writes.length).toBe(w2);
    const woken = wakes;
    const cancel = await call(base, "/api/v1/requests", { body: { req: { kind: "DISPATCH_CANCEL", dispatch_id: `draft-${id}` } } });
    expect(cancel.status).toBe(200);
    // done before any pass: the dispatch, the request as the bridge would read it, its claim answered, its answer
    const cid = String(cancel.json?.value);
    const after = await db.query<{ send_state: string; send_error: string }>("SELECT send_state, send_error FROM crm_dispatches WHERE dispatch_id = $1", [`draft-${id}`]);
    expect(after.rows[0]).toEqual({ send_state: "failed", send_error: SEND_CANCELLED });
    expect(await crm.getDispatch(`draft-${id}`)).toMatchObject({ send_cancelled_by: `web:${OWNER}`, send_cancelled_at: at.toISOString() });
    expect(store.json(`requests/${cid}.json`)).toMatchObject({ kind: "DISPATCH_CANCEL", dispatch_id: `draft-${id}`, actor: OWNER, via: "web" });
    expect((await db.query("SELECT claimed_by, ok, error FROM crm_cloud_requests WHERE request_id = $1", [cid])).rows).toEqual([{ claimed_by: WEB_API_CLAIM, ok: true, error: null }]);
    const answered = { schema_version: 1, id: cid, ok: true, at: at.toISOString() };
    expect((await call(base, "/api/v1/result", { body: { id: cid } })).json?.value).toEqual(answered);
    expect(wakes).toBe(woken + 1);
    // the pass the wake starts finds it answered: not applied, not answered again
    expect(await tgBridge.runOnce()).toMatchObject({ requests: 0 });
    expect(store.json(`requests/${cid}.done.json`)).toEqual(answered);
    // the same cancel again (a second press): done
    const again = await call(base, "/api/v1/requests", { body: { req: { kind: "DISPATCH_CANCEL", dispatch_id: `draft-${id}` } } });
    expect((await call(base, "/api/v1/result", { body: { id: again.json?.value } })).json?.value).toMatchObject({ ok: true });
    // nothing of the text or the fingerprint in the logs
    expect(logs.join("\n")).not.toMatch(/Sorento|[0-9a-f]{64}/);
  });

  it("kit 0.12.11 review: the web API's [보내기 취소] refuses past the window (L4) and a send the sender tried (L3) with the bridge's words, leaving the send as it is; an answer the bucket lost is written by the next pass from the claim, never applied again", async () => {
    await seedTelegram(db);
    const C = SEED_TG.customer_id;
    const T0 = new Date("2026-10-11T02:00:00Z");
    apiNow = T0;
    const vm = (now: Date) => new CloudBridge(db, { store, approvers: [OWNER], mirror, now: () => now, log: () => {}, telegramSend: true, sendDelaySeconds: 30 });
    const sendNow = async (text: string): Promise<string> => {
      const r = await call(base, "/api/v1/requests", { body: { req: { kind: "MESSAGE_DRAFT", customer_id: C, text, send_now: true, shown_sha256: createHash("sha256").update(text, "utf8").digest("hex") } } });
      expect(r.status).toBe(200);
      await vm(T0).runOnce();
      return `draft-${r.json?.value}`;
    };
    const cancel = async (dispatch_id: string) => {
      const r = await call(base, "/api/v1/requests", { body: { req: { kind: "DISPATCH_CANCEL", dispatch_id } } });
      expect(r.status).toBe(200);
      const id = String(r.json?.value);
      return { id, done: store.json(`requests/${id}.done.json`) };
    };
    const state = async (id: string) => (await db.query("SELECT send_state, send_error, send_attempts FROM crm_dispatches WHERE dispatch_id = $1", [id])).rows[0];
    const late = await sendNow("First message.");
    const tried = await sendNow("Second message.");
    // past the window by the VM's clock: the offer counts as sent - refused, the send left to the sender
    apiNow = new Date(T0.getTime() + 30_000);
    expect((await cancel(late)).done).toMatchObject({ ok: false, error: SEND_CANCEL_WINDOW_OVER });
    expect(await state(late)).toEqual({ send_state: "queued", send_error: null, send_attempts: 0 });
    // inside the window but tried by the sender (its answer lost, put back): it may have gone - refused
    apiNow = new Date(T0.getTime() + 10_000);
    await db.query("UPDATE crm_dispatches SET send_attempts = 1 WHERE dispatch_id = $1", [tried]);
    const t = await cancel(tried);
    expect(t.done).toMatchObject({ ok: false, error: SEND_CANCEL_TRIED });
    expect((await db.query("SELECT claimed_by, ok, error FROM crm_cloud_requests WHERE request_id = $1", [t.id])).rows).toEqual([{ claimed_by: WEB_API_CLAIM, ok: false, error: SEND_CANCEL_TRIED }]);
    // a cancel done whose answer the bucket did not keep: the next pass answers it from the claim - the cancel is not run again
    const third = await sendNow("Third message.");
    const c = await cancel(third);
    expect(c.done).toMatchObject({ ok: true });
    const cancelledAt = (await new CrmRepository(db).getDispatch(third))!.send_cancelled_at;
    store.objects.delete(`requests/${c.id}.done.json`);
    expect(await vm(new Date(T0.getTime() + 60_000)).runOnce()).toMatchObject({ requests: 1, ok: 1 });
    expect(store.json(`requests/${c.id}.done.json`)).toMatchObject({ ok: true, at: new Date(T0.getTime() + 60_000).toISOString() });
    expect((await new CrmRepository(db).getDispatch(third))!.send_cancelled_at).toBe(cancelledAt);
    // the log: the route and the reason only
    expect(logs.filter((l) => /cancel_/u.test(l))).toEqual([
      expect.stringMatching(/route=requests status=200 reason=cancel_refused/u), expect.stringMatching(/route=requests status=200 reason=cancel_refused/u), expect.stringMatching(/route=requests status=200 reason=cancel_done/u),
    ]);
    expect(logs.join("\n")).not.toMatch(/draft-|First message|Second message|Third message/u);
  });

  it("result · test · thumbs · thumb-pack read what Code.gs reads, with its checks", async () => {
    await store.putJson("state/tests/abcdefgh1234.json", { schema_version: 1, id: "abcdefgh1234", inquiry: { text_redacted: "x" } });
    await store.putJson(`state/thumbs/${JOB}.json`, { job: JOB, cars: [] });
    await store.putJson(`thumbs/${JOB}/NA123456/1.json`, { photos: [] });
    expect((await call(base, "/api/v1/test", { body: { id: "abcdefgh1234" } })).json?.value).toMatchObject({ id: "abcdefgh1234" });
    expect((await call(base, "/api/v1/thumbs", { body: { job: JOB } })).json?.value).toEqual({ job: JOB, cars: [] });
    expect((await call(base, "/api/v1/thumb-pack", { body: { job: JOB, vis: "NA123456", k: 1 } })).json?.value).toBe('{"photos":[]}');
    expect((await call(base, "/api/v1/thumb-pack", { body: { job: JOB, vis: "NA123456", k: 2 } })).json?.value).toBeNull();
    const bad: Array<[string, unknown, string]> = [
      ["result", { id: "../x" }, "요청 번호 오류"], ["test", { id: "short" }, "요청 번호 오류"], ["thumbs", { job: "A".repeat(32) }, "썸네일 작업 번호 오류"],
      ["thumb-pack", { job: JOB, vis: "NAI23456", k: 1 }, "VIS 오류"], ["thumb-pack", { job: JOB, vis: "NA123456", k: 49 }, "묶음 번호 오류"], ["thumb-pack", { job: JOB, vis: "NA123456", k: "1" }, "묶음 번호 오류"],
    ];
    for (const [route, body, message] of bad) expect([route, (await call(base, `/api/v1/${route}`, { body })).json?.error?.message]).toEqual([route, message]);
  });

  it("media-preview (kit 0.12.11 ②): approvers and staff read a customer image's screen copy as its text, viewers are refused; bad ids and indexes refused as Code.gs refuses them; none (14 days past) → null; the log has the route and status only", async () => {
    const id = "M-0123456789abcdef";
    const text = JSON.stringify({ v: 1, message_id: id, idx: 0, mime: "image/jpeg", w: 4, h: 3, data: "/9j/AAAA" });
    store.objects.set(`previews/${id}/0.json`, { text, generation: "7", created: "2026-10-25T00:00:00Z" });
    for (const who of [OWNER, STAFF]) expect([who, (await call(base, "/api/v1/media-preview", { token: asUser(who), body: { message_id: id, idx: 0 } })).json?.value]).toEqual([who, text]);
    expect((await call(base, "/api/v1/media-preview", { body: { message_id: id, idx: 1 } })).json?.value).toBeNull();
    const viewer = await call(base, "/api/v1/media-preview", { token: asUser(VIEWER), body: { message_id: id, idx: 0 } });
    expect([viewer.status, viewer.json?.error?.message]).toEqual([403, "보기 전용 계정은 고객이 보낸 사진을 볼 수 없습니다"]);
    expect(JSON.stringify(viewer.json)).not.toContain("/9j/");
    // the same checks and words as Code.gs getMediaPreview (node:vm): nothing is read for a refused name
    const reads: string[] = [];
    const ctx: Record<string, unknown> = {
      UrlFetchApp: { fetch: (url: string) => (reads.push(url), { getResponseCode: () => 404, getContentText: () => "" }) },
      ScriptApp: { getOAuthToken: () => "t" },
      Session: { getEffectiveUser: () => ({ getEmail: () => OWNER }) },
    };
    vm.createContext(ctx);
    vm.runInContext(CODE.replace("var BUCKET = 'g9-crm-data-PROJECT';", "var BUCKET = 'g9-crm-data-test';"), ctx);
    const gs = (m: unknown, i: unknown): string => {
      try {
        (ctx.getMediaPreview as (a: unknown, b: unknown) => unknown)(m, i);
        return "ok";
      } catch (e) {
        return (e as Error).message;
      }
    };
    const cases: Array<[unknown, unknown, string]> = [
      [id, 0, "ok"], [id, 9, "ok"], ["M-0123456789ABCDEF", 0, "메시지 번호 오류"], ["M-0123", 0, "메시지 번호 오류"], [`../${id}`, 0, "메시지 번호 오류"], [`${id}/0`, 0, "메시지 번호 오류"], [123, 0, "메시지 번호 오류"],
      [id, 10, "첨부 번호 오류"], [id, -1, "첨부 번호 오류"], [id, 1.5, "첨부 번호 오류"], [id, "0", "첨부 번호 오류"], [id, null, "첨부 번호 오류"],
    ];
    for (const [m, i, want] of cases) {
      const web = await call(base, "/api/v1/media-preview", { body: { message_id: m, idx: i } });
      expect([m, i, gs(m, i)]).toEqual([m, i, want]);
      expect([m, i, web.status === 200 ? "ok" : web.json?.error?.message]).toEqual([m, i, want]);
    }
    expect(reads.map((u) => decodeURIComponent(u.split("/o/")[1]!.split("?")[0]!))).toEqual([`previews/${id}/0.json`, `previews/${id}/9.json`]);
    // logs: route, status, reason - never the message id or the image
    expect(logs.join("\n")).toMatch(/route=media-preview status=403 reason=role/u);
    expect(logs.join("\n")).toMatch(/route=media-preview status=400 reason=bad_request/u);
    expect(logs.join("\n")).not.toMatch(/M-0123|\/9j\/|viewer@/u);
  });

  /** A web API of its own (the options under test), on 127.0.0.1. */
  async function own(over: Partial<Parameters<typeof createWebApi>[0]>) {
    const lines: string[] = [];
    let woken = 0;
    const verifier = new FirebaseTokenVerifier(PROJECT, new JwksCache({ fetch: fakeJwks().fetch }), () => NOW_S);
    const srv = createServer(createWebApi({ verifier, db, approvers: [OWNER], store, mirror, wake: () => (woken += 1), kitVersion: "0.12.7", bucket: "g9-crm-data-test", log: (l) => lines.push(l), ...over }));
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
    return { base: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, lines, woken: () => woken, close: () => new Promise<void>((r) => srv.close(() => r())) };
  }

  it("bad tokens slow down only their own 401s (8 held at most) - a signed-in call never waits; a flood logs a few lines a minute per reason", async () => {
    const o = await own({ slowMsPerFailure: 1000 });
    try {
      const bad = token(claims({ aud: "other-project" }));
      const timed = async (p: string, t: string | null) => {
        const at = Date.now();
        const a = await call(o.base, p, { token: t });
        return { status: a.status, ms: Date.now() - at };
      };
      const flood = Promise.all(Array.from({ length: 40 }, () => timed("/api/v1/me", bad)));
      await new Promise((r) => setTimeout(r, 100));
      const me = await timed("/api/v1/me", token());
      expect(me.status).toBe(200);
      expect(me.ms).toBeLessThan(900);
      const all = await flood;
      expect(all.every((x) => x.status === 401)).toBe(true);
      const held = all.filter((x) => x.ms >= 950).length;
      expect(held).toBeGreaterThan(0);
      expect(held).toBeLessThanOrEqual(8);
      for (let i = 0; i < 10; i += 1) await call(o.base, "/api/v1/nope");
      const of = (re: RegExp) => o.lines.filter((l) => re.test(l));
      expect(of(/route=me status=401 reason=aud/)).toHaveLength(6);
      expect(of(/route=me status=401 reason=aud/)[5]).toContain("counted, not logged");
      expect(of(/status=404 reason=route_not_found/)).toHaveLength(6);
      expect(o.lines.join("\n")).not.toMatch(/example\.com|eyJ/);
    } finally {
      await o.close();
    }
  });

  it("a flood's left-out lines are counted on the next line of the same reason a minute later (the 6th line is written, so 10 calls leave 4 out)", async () => {
    let at = Date.UTC(2026, 9, 25, 3, 0, 0);
    const o = await own({ now: () => new Date(at) });
    try {
      for (let i = 0; i < 10; i += 1) await call(o.base, "/api/v1/nope");
      at += 61_000;
      await call(o.base, "/api/v1/nope");
      const lines = o.lines.filter((l) => /status=404 reason=route_not_found/.test(l));
      expect(lines).toHaveLength(7);
      expect(lines[6]).toContain("(4 more like this in the minute before, not logged)");
    } finally {
      await o.close();
    }
  });

  it("requests: an upload whose answer was lost (GcsClient sent it again → already there) is the request, written - another text there is a 409", async () => {
    class LostAnswer extends MemStore {
      lose = true;
      override async putJson(name: string, value: unknown, opts: { ifGenerationMatch?: number | string } = {}) {
        const r = await super.putJson(name, value, opts);
        if (!this.lose) return r;
        this.lose = false;
        return super.putJson(name, value, opts);
      }
    }
    const lost = new LostAnswer();
    const o = await own({ store: lost, newId: () => "0123456789abcdef0123456789abcdef" });
    try {
      const a = await call(o.base, "/api/v1/requests", { body: { req: { kind: "CUSTOMER_NOTE", customer_id: "C1", note: "hi" } } });
      expect([a.status, a.json?.value, o.woken()]).toEqual([200, "0123456789abcdef0123456789abcdef", 1]);
      expect(lost.json("requests/0123456789abcdef0123456789abcdef.json")).toMatchObject({ kind: "CUSTOMER_NOTE", actor: OWNER, via: "web" });
      // the same id with other content already there: refused, nothing woken
      const b = await call(o.base, "/api/v1/requests", { body: { req: { kind: "CUSTOMER_NOTE", customer_id: "C1", note: "other" } } });
      expect([b.status, b.json?.error?.code, o.woken()]).toEqual([409, "duplicate", 1]);
    } finally {
      await o.close();
    }
  });
});

async function seedIds(db: Db): Promise<{ inbound: string }> {
  const r = await db.query<{ message_id: string }>("SELECT message_id FROM crm_messages WHERE external_id = 'wamid.T1'");
  return { inbound: r.rows[0]!.message_id };
}

describe("the web API's [사진 페이지 승인] (kit 0.12.11): a recent Google sign-in for STUDIO_APPROVE, approvers only, the preview page from the database", () => {
  let db: Db;
  let server: Server;
  let base: string;
  let store: MemStore;
  const logs: string[] = [];
  const NOW_MS = NOW_S * 1000;
  const RID = "0123456789abcdef0123456789abcdef";
  const PREVIEW = "https://g9-pages-test--c-x1.web.app/p/0123456789ab/";
  /** A token of `email` that signed in with Google `ago` seconds ago. */
  const signedIn = (ago: number, email = OWNER) => token(claims({ email, sub: `uid-${email}`, auth_time: NOW_S - ago }));
  async function serve(reauthMinutes?: number): Promise<void> {
    const verifier = new FirebaseTokenVerifier(PROJECT, new JwksCache({ fetch: fakeJwks().fetch }), () => NOW_S);
    server = createServer(
      createWebApi({
        verifier, db, approvers: [OWNER], store, mirror: new StateMirror(store), wake: () => {}, kitVersion: "0.12.11", bucket: "g9-crm-data-test", log: (l) => logs.push(l),
        slowMsPerFailure: 0, now: () => new Date(NOW_MS), ...(reauthMinutes !== undefined ? { reauthMinutes } : {}),
      }),
    );
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }
  /** A web draft: a customer page waiting for approval unless `o` says otherwise. */
  async function draft(rid: string, o: { status?: string; audience?: "customer" | "public"; link?: boolean; expire?: string } = {}): Promise<void> {
    await db.query(
      `INSERT INTO crm_web_drafts (request_id, site_id, reason, ref, requested_by, status, draft_id, preview_url, version_name, config_version, expire_time, counts, audience, preview_page_url, created_at, updated_at)
       VALUES ($1, 'g9-pages-test', 'manual', '{}', 'x', $2, 'p1', 'https://g9-pages-test--c-x1.web.app', 'v1', 3, $3, '{"photos": 4}', $4, $5, now(), now())`,
      [rid, o.status ?? "ready", o.expire ?? new Date(NOW_MS + 86_400_000).toISOString(), o.audience ?? "customer", (o.audience ?? "customer") === "customer" ? PREVIEW : null],
    );
    if (o.link !== false) await db.query("INSERT INTO crm_web_draft_links (request_id, customer_id, created_by) VALUES ($1, 'C1', 'test')", [rid]);
  }

  beforeAll(async () => {
    db = await openTestDb();
  });
  afterAll(async () => {
    await db?.close();
  });
  beforeEach(async () => {
    await resetTestDb(db);
    await seedCloud(db);
    await new WebUserRepository(db).add(STAFF, "staff", "2026-10-25T00:00:00Z");
    await new WebUserRepository(db).add(VIEWER, "viewer", "2026-10-25T00:00:00Z");
    store = new MemStore();
    logs.length = 0;
    await serve();
  });
  afterEach(async () => {
    await new Promise<void>((r) => server.close(() => r()));
  });

  it("STUDIO_APPROVE from a sign-in older than 30 minutes is 401 reauth before anything is written; a recent one goes into the bucket; staff and viewers are refused first; other requests do not care", async () => {
    const req = { kind: "STUDIO_APPROVE", web_draft_id: RID, plate_checked: true };
    expect((await call(base, "/api/v1/me")).json?.value).toMatchObject({ reauth_minutes: REAUTH_MINUTES_DEFAULT });
    const old = await call(base, "/api/v1/requests", { token: signedIn(31 * 60), body: { req } });
    expect([old.status, old.json?.error]).toEqual([401, { code: "reauth", message: reauthText(30) }]);
    expect(reauthText(30)).toBe("사진 페이지 승인은 최근 30분 안에 Google 계정으로 로그인한 승인자만 합니다 — 다시 로그인하세요");
    expect(store.writes).toEqual([]);
    // the same account, other requests: as before
    const note = await call(base, "/api/v1/requests", { token: signedIn(31 * 60), body: { req: { kind: "CUSTOMER_NOTE", customer_id: "C1", note: "hi" } } });
    expect(note.status).toBe(200);
    // staff · viewer: their role's words, whatever the sign-in
    for (const [who, error] of [[STAFF, WEB_PAGE_APPROVAL_REFUSED], [VIEWER, WEB_VIEWER_REFUSED]] as const) {
      for (const ago of [60, 31 * 60]) {
        const r = await call(base, "/api/v1/requests", { token: signedIn(ago, who), body: { req } });
        expect([who, ago, r.status, r.json?.error?.message]).toEqual([who, ago, 403, error]);
      }
    }
    // the request's own check first (400), then the sign-in
    const unticked = await call(base, "/api/v1/requests", { token: signedIn(31 * 60), body: { req: { ...req, plate_checked: false } } });
    expect([unticked.status, unticked.json?.error?.message]).toEqual([400, PLATE_CHECK_REQUIRED]);
    const n = store.writes.length;
    const fresh = await call(base, "/api/v1/requests", { token: signedIn(29 * 60), body: { req } });
    expect(fresh.status).toBe(200);
    expect(store.writes.length).toBe(n + 1);
    expect(store.json(`requests/${fresh.json?.value}.json`)).toMatchObject({ kind: "STUDIO_APPROVE", actor: OWNER, via: "web", web_draft_id: RID, plate_checked: true });
    // CRM_WEB_REAUTH_MINUTES: 5-240, 30 when unset
    await new Promise<void>((r) => server.close(() => r()));
    await serve(10);
    const ten = await call(base, "/api/v1/requests", { token: signedIn(11 * 60), body: { req } });
    expect([ten.status, ten.json?.error]).toEqual([401, { code: "reauth", message: reauthText(10) }]);
    expect((await call(base, "/api/v1/me")).json?.value).toMatchObject({ reauth_minutes: 10 });
    expect([reauthMinutesFromEnv({}), reauthMinutesFromEnv({ CRM_WEB_REAUTH_MINUTES: " 15 " }), reauthMinutesFromEnv({ CRM_WEB_REAUTH_MINUTES: "240" })]).toEqual([30, 15, 240]);
    for (const bad of ["4", "241", "1.5", "soon"]) expect(() => reauthMinutesFromEnv({ CRM_WEB_REAUTH_MINUTES: bad }), bad).toThrow(/^invalid CRM_WEB_REAUTH_MINUTES/u);
    // the log: route, status, reason - never the account
    expect(logs.join("\n")).not.toContain(OWNER);
  });

  it("preview: an approver gets a customer page's preview from the database - nobody else, nothing for a page not waiting, a public draft or a preview past; never written to the bucket or a log", async () => {
    await draft(RID);
    const ok = await call(base, "/api/v1/preview", { body: { web_draft_id: RID } });
    expect([ok.status, ok.json?.value]).toEqual([200, { url: PREVIEW, expires_at: new Date(NOW_MS + 86_400_000).toISOString() }]);
    for (const [who, error] of [[STAFF, PREVIEW_ROLE_REFUSED], [VIEWER, PREVIEW_ROLE_REFUSED]] as const) {
      const r = await call(base, "/api/v1/preview", { token: asUser(who), body: { web_draft_id: RID } });
      expect([who, r.status, r.json?.error]).toEqual([who, 403, { code: "role", message: error }]);
    }
    for (const bad of [undefined, "", RID.toUpperCase(), `${RID}0`, 12]) {
      const r = await call(base, "/api/v1/preview", { body: { web_draft_id: bad } });
      expect([bad, r.status, r.json?.error?.code]).toEqual([bad, 400, "bad_request"]);
    }
    const none = async (rid: string) => {
      const r = await call(base, "/api/v1/preview", { body: { web_draft_id: rid } });
      expect([rid, r.status, r.json?.error]).toEqual([rid, 404, { code: "no_preview", message: PREVIEW_NONE }]);
    };
    await none("f".repeat(32));
    await draft("1".repeat(32), { status: "released" });
    await none("1".repeat(32));
    await draft("2".repeat(32), { audience: "public", link: false });
    await none("2".repeat(32));
    await draft("3".repeat(32), { link: false });
    await none("3".repeat(32));
    await draft("4".repeat(32), { expire: new Date(NOW_MS - 1000).toISOString() });
    await none("4".repeat(32));
    // approving / approve_failed: still there to look at
    await draft("5".repeat(32), { status: "approve_failed" });
    expect((await call(base, "/api/v1/preview", { body: { web_draft_id: "5".repeat(32) } })).status).toBe(200);
    expect(store.writes).toEqual([]);
    expect(logs.join("\n")).not.toContain("g9-pages-test--c-x1");
  });
  const asUser = (email: string) => token(claims({ email, sub: `uid-${email}` }));
});

describe("the loop's wake (SyncWake)", () => {
  it("ends a wait early when woken, also for a wake that came during the pass, never under the minimum", async () => {
    const w = new SyncWake();
    const stop = new AbortController();
    let t = Date.now();
    setTimeout(() => w.wake(), 30);
    await w.wait(5000, stop.signal, 0);
    expect(Date.now() - t).toBeLessThan(1000);
    w.wake();
    t = Date.now();
    await w.wait(5000, stop.signal, 50);
    expect(Date.now() - t).toBeGreaterThanOrEqual(45);
    expect(Date.now() - t).toBeLessThan(1000);
    // the loop's signal lives as long as the process: no wait leaves its listener on it
    for (let i = 0; i < 5; i += 1) {
      w.wake();
      await w.wait(5000, stop.signal, 20);
    }
    expect(getEventListeners(stop.signal, "abort")).toHaveLength(0);
    t = Date.now();
    setTimeout(() => stop.abort(), 20);
    await w.wait(5000, stop.signal);
    expect(Date.now() - t).toBeLessThan(1000);
  });
});

describe("crm web-users (the dedicated screen's accounts)", () => {
  let dir: string;
  const out: string[] = [];
  let log: typeof console.log;
  let err: typeof console.error;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "crm-web-users-"));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  beforeEach(() => {
    out.length = 0;
    log = console.log;
    err = console.error;
    console.log = (...a: unknown[]) => void out.push(a.join(" "));
    console.error = (...a: unknown[]) => void out.push(a.join(" "));
  });
  afterEach(() => {
    console.log = log;
    console.error = err;
  });

  it("adds, changes, lists and turns off accounts; install approvers are listed without a row", async () => {
    const env = { CRM_CLOUD_APPROVERS: OWNER } as NodeJS.ProcessEnv;
    const db = join(dir, "db");
    expect(await main(["web-users", "add", " Staff@Example.com ", "staff", "--pglite", db], env)).toBe(0);
    expect(await main(["web-users", "add", STAFF, "viewer", "--pglite", db], env)).toBe(0);
    expect(await main(["web-users", "add", "bad", "staff", "--pglite", db], env)).toBe(2);
    expect(await main(["web-users", "add", STAFF, "admin", "--pglite", db], env)).toBe(2);
    expect(await main(["web-users", "off", "nobody@example.com", "--pglite", db], env)).toBe(1);
    expect(await main(["web-users", "off", OWNER, "--pglite", db], env)).toBe(0);
    out.length = 0;
    expect(await main(["web-users", "list", "--pglite", db], env)).toBe(0);
    const text = out.join("\n");
    expect(text).toMatch(/전용 주소 계정 2개/);
    expect(text).toMatch(/staff@example\.com {2}보기 전용\(viewer\) {2}켜짐/);
    expect(text).toMatch(/owner@example\.com {2}승인자\(approver\) {2}꺼짐 {2}\S+ · 설치 승인자/);
  });
});

/* ── the web build ── */
describe("the dedicated screen's files (cloud/web/build_web.mjs)", () => {
  it("splits Index.html into markup, style and script with a CSP and no inline code", async () => {
    const { buildWeb, WEB_CSP } = (await import(pathToFileURL(join(ROOT, "cloud/web/build_web.mjs")).href)) as { buildWeb: (o: Record<string, unknown>) => Promise<{ out: string; files: string[] }>; WEB_CSP: string };
    const out = mkdtempSync(join(tmpdir(), "crm-web-build-"));
    try {
      const r = await buildWeb({ out, authJs: "/* g9-fake-google */ window.G9_WEB_AUTH = null;" });
      expect(r.files.length).toBe(6);
      const index = readFileSync(join(out, "index.html"), "utf8");
      expect(index).toContain(`content="${WEB_CSP}"`);
      expect(WEB_CSP).toMatch(/script-src 'self' https:\/\/apis\.google\.com;/);
      expect(WEB_CSP).not.toMatch(/unsafe-inline|unsafe-eval/);
      expect(index).not.toMatch(/<script>|<style>|\son[a-z]+=|\sstyle=/);
      // the auth module before the page's script, both from this origin
      expect(index.indexOf('src="/assets/auth-')).toBeLessThan(index.indexOf('src="/assets/app-'));
      const app = readdirSync(join(out, "assets")).find((f) => /^app-.*\.js$/.test(f))!;
      expect(readFileSync(join(out, "assets", app), "utf8")).toContain("var WEB = !(window.google && window.google.script && window.google.script.run);");
      expect(readFileSync(join(out, "robots.txt"), "utf8")).toContain("Disallow: /");
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });
});

/* ── Index.html at the dedicated address (Chromium, fake Google sign-in) ── */
type PwModule = { chromium: { launch(o: Record<string, unknown>): Promise<any> } };
async function loadPlaywright(): Promise<{ pw: PwModule; executablePath?: string } | null> {
  const candidates = [process.env.CRM_TEST_PLAYWRIGHT, "playwright-core", "/opt/node-tools/node_modules/playwright-core/index.mjs"].filter((x): x is string => !!x);
  let pw: PwModule | null = null;
  for (const c of candidates) {
    try {
      pw = (await import(c.startsWith("/") ? pathToFileURL(c).href : c)) as PwModule;
      break;
    } catch {
      /* try the next one */
    }
  }
  if (!pw) return null;
  const explicit = process.env.G9_CHROMIUM_PATH ?? process.env.CRM_TEST_CHROMIUM;
  if (explicit && existsSync(explicit)) return { pw, executablePath: explicit };
  const root = process.env.PLAYWRIGHT_BROWSERS_PATH ?? "/opt/pw-browsers";
  const found = existsSync(root)
    ? readdirSync(root).filter((d) => /^chromium-\d+$/.test(d)).map((d) => `${root}/${d}/chrome-linux/chrome`).find((p) => existsSync(p))
    : undefined;
  if (found) return { pw, executablePath: found };
  try {
    const b = await pw.chromium.launch({ headless: true });
    await b.close();
    return { pw };
  } catch {
    return null;
  }
}
const PW = await loadPlaywright();
const SHM_ROOMY = (() => {
  try {
    const s = statfsSync("/dev/shm");
    return s.bavail * s.bsize >= 1024 ** 3;
  } catch {
    return false;
  }
})();
const LAUNCH = { headless: true, ...(SHM_ROOMY ? { ignoreDefaultArgs: ["--disable-dev-shm-usage"] } : {}), ...(PW?.executablePath ? { executablePath: PW.executablePath } : {}) };

/** The fake sign-in the test build carries instead of Firebase (marker g9-fake-google: deploy_hosting.mjs refuses it). */
const FAKE_AUTH = `/* g9-fake-google */
(function () {
  var f = window.__fake || {};
  try { if (sessionStorage.getItem('fakeOut')) f.signedIn = false; } catch (e) {}
  window.G9_WEB_AUTH = {
    ready: function () { return Promise.resolve(f.signedIn ? f.email : null); },
    signIn: function () { f.signedIn = true; try { sessionStorage.removeItem('fakeOut'); } catch (e) {} return Promise.resolve(); },
    signOut: function () { f.signedIn = false; try { sessionStorage.setItem('fakeOut', '1'); } catch (e) {} return Promise.resolve(); },
    token: function () { return Promise.resolve(f.signedIn ? f.token : null); },
    email: function () { return f.signedIn ? f.email : null; },
    // kit 0.12.11: Google's sign-in again (the fresh token from then on) and how long ago the account signed in
    reauth: function () { f.reauths = (f.reauths || 0) + 1; if (f.freshToken) f.token = f.freshToken; f.ago = 0; return Promise.resolve(); },
    signedInAgo: function () { return Promise.resolve(typeof f.ago === 'number' ? f.ago : null); }
  };
})();`;

describe.skipIf(!PW)("Index.html at the dedicated address (Chromium — fake Google sign-in → web API → bridge)", () => {
  let browser: any;
  let db: Db;
  let site: Server;
  let base: string;
  let dist: string;
  let store: MemStore;
  let mirror: StateMirror;
  let bridge: CloudBridge;
  /** /api/v1/me answers this many 502s first (the relay or the VM out for a moment). */
  let meFails = 0;
  /** The web API's clock (null: the real one) - set to the bridge's where a test cancels inside the VM's window. */
  let apiNow: Date | null = null;
  const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".webmanifest": "application/manifest+json", ".txt": "text/plain" };

  beforeAll(async () => {
    browser = await PW!.pw.chromium.launch(LAUNCH);
    db = await openTestDb();
    dist = mkdtempSync(join(tmpdir(), "crm-web-site-"));
    const { buildWeb } = (await import(pathToFileURL(join(ROOT, "cloud/web/build_web.mjs")).href)) as { buildWeb: (o: Record<string, unknown>) => Promise<unknown> };
    await buildWeb({ out: dist, authJs: FAKE_AUTH });
  });
  afterAll(async () => {
    await browser?.close();
    await db?.close();
    rmSync(dist, { recursive: true, force: true });
  });
  beforeEach(async () => {
    await resetTestDb(db);
    await seedCloud(db);
    await new WebUserRepository(db).add(STAFF, "staff", "2026-10-25T00:00:00Z");
    store = new MemStore();
    mirror = new StateMirror(store);
    bridge = new CloudBridge(db, { store, approvers: [OWNER], mirror, now: () => new Date("2026-10-11T02:00:00Z"), log: () => {} });
    await bridge.runOnce();
    const verifier = new FirebaseTokenVerifier(PROJECT, new JwksCache({ fetch: fakeJwks().fetch }), () => NOW_S);
    // a request wakes the loop: here one pass right away
    apiNow = null;
    const api = createWebApi({ verifier, db, approvers: [OWNER], store, mirror, wake: () => void bridge.runOnce(), kitVersion: "0.12.7", bucket: "g9-crm-data-test", log: () => {}, now: () => apiNow ?? new Date() });
    meFails = 0;
    site = createServer((req, res) => {
      const url = req.url ?? "/";
      if (url === "/api/v1/me" && meFails > 0) {
        meFails -= 1;
        req.resume();
        res.writeHead(502, { "Content-Type": "text/plain" });
        res.end("upstream unavailable");
        return;
      }
      if (url.startsWith("/api/")) return api(req, res);
      const path = url === "/" ? "/index.html" : url.split("?")[0]!;
      const file = join(dist, path);
      if (!file.startsWith(dist) || !existsSync(file)) {
        res.writeHead(404);
        res.end();
        return;
      }
      res.writeHead(200, { "Content-Type": MIME[extname(file)] ?? "application/octet-stream" });
      res.end(readFileSync(file));
    });
    await new Promise<void>((r) => site.listen(0, "127.0.0.1", () => r()));
    base = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
  });
  afterEach(async () => {
    await new Promise<void>((r) => site.close(() => r()));
  });

  /** setup: run on the page before it loads (its clock). */
  async function open(email: string, signedIn = false, fake: Record<string, unknown> = {}, setup?: (page: any) => Promise<unknown>) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const problems: string[] = [];
    page.on("console", (m: any) => {
      if (m.type() === "error" || /Content Security Policy/i.test(m.text())) problems.push(m.text());
    });
    page.on("pageerror", (e: Error) => problems.push(e.message));
    await page.addInitScript((f: Record<string, unknown>) => {
      const w = window as unknown as Record<string, unknown>;
      w.__fake = f;
      w.G9_POLL_MS = 150;
      w.G9_REFRESH_MS = 60_000;
    }, { email, token: token(claims({ email, sub: `uid-${email}` })), signedIn, ...fake });
    if (setup) await setup(page);
    await page.goto(base);
    return { page, problems };
  }

  it("signs in with Google, loads the CRM from the VM, and an approver's [반려] goes through the bridge", async () => {
    const { page, problems } = await open(OWNER);
    await page.waitForSelector("#login:not([hidden]) #loginBtn");
    expect(await page.locator("#loginOut").isVisible()).toBe(false);
    // nothing of the CRM before sign-in
    expect(await page.locator("#tab-approvals").innerText()).not.toContain("Aziz");
    await page.click("#loginBtn");
    await page.waitForSelector("#rolePill");
    expect(await page.locator("#rolePill").innerText()).toBe("승인자");
    expect(await page.locator("#login").isHidden()).toBe(true);
    await page.click('nav button[data-tab="approvals"]');
    const card = page.locator('article[data-dispatch="D1"]');
    await card.waitFor();
    expect(await card.locator('[data-act="approve"]').isVisible()).toBe(true);
    await card.locator('[data-act="reject"]').click();
    await page.waitForFunction(() => /반려했습니다/.test(document.getElementById("toast")?.textContent ?? ""), null, { timeout: 15_000 });
    const done = [...store.objects.keys()].filter((n) => n.endsWith(".done.json"));
    expect(done.length).toBe(1);
    expect(store.json(done[0]!.replace(".done.json", ".json"))).toMatchObject({ kind: "DISPATCH_REJECT", actor: OWNER, via: "web" });
    await page.click('nav button[data-tab="summary"]');
    expect(await page.locator("#tab-summary").innerText()).toMatch(/접속\s+전용 주소 127\.0\.0\.1:\d+ — Google 로그인 · 승인자/);
    expect(problems).toEqual([]);
    await page.close();
  });

  it("staff see no [승인] · [반려]; an unregistered account gets the 403 text and no data; sign-out returns to the sign-in page", async () => {
    const s = await open(STAFF, true);
    await s.page.waitForSelector("#rolePill");
    expect(await s.page.locator("#rolePill").innerText()).toBe("직원");
    expect(await s.page.locator("#roleNote").innerText()).toContain("발송 승인 · 반려는 승인자만");
    await s.page.click('nav button[data-tab="approvals"]');
    const card = s.page.locator('article[data-dispatch="D1"]');
    await card.waitFor();
    expect(await card.locator('[data-act="approve"]').isVisible()).toBe(false);
    expect(await card.locator('[data-act="reject"]').isVisible()).toBe(false);
    await s.page.click("#logout");
    await s.page.waitForSelector("#login:not([hidden]) #loginBtn");
    expect(s.problems).toEqual([]);
    await s.page.close();

    const n = await open("nobody@example.com", true);
    await n.page.waitForSelector("#login:not([hidden]) #loginMsg");
    await n.page.waitForFunction(() => /등록되지 않은 Google 계정입니다/.test(document.getElementById("loginMsg")?.textContent ?? ""));
    expect(await n.page.locator("#loginOut").isVisible()).toBe(true);
    expect(await n.page.locator("#loginBtn").isVisible()).toBe(false);
    expect(await n.page.locator("body").innerText()).not.toContain("Aziz");
    await n.page.close();
  });

  it("kit 0.12.11: an approver's [보내기] in a Telegram customer's composer is drafted and approved by the bridge at once (보냈습니다 — 30초 안에 [보내기 취소]) and [보내기 취소] stops it - the web API's at once (kit 0.12.11 review M1); the button goes when the window's countdown ends; staff see [승인 요청] only", async () => {
    await seedTelegram(db);
    // the VM with Telegram sending on and its 30 s cancel window (the request wakes this bridge); the web API on the same
    // clock; the page's clock 5 s later
    const T0 = new Date("2026-10-11T02:00:00Z");
    apiNow = T0;
    bridge = new CloudBridge(db, { store, approvers: [OWNER], mirror, now: () => T0, log: () => {}, telegramSend: true, sendDelaySeconds: 30 });
    await bridge.runOnce();
    const C = SEED_TG.customer_id;
    const text = "Your Sorento leaves on Friday.";
    const s1 = await open(STAFF, true);
    await s1.page.waitForSelector("#rolePill");
    await s1.page.click('nav button[data-tab="chat"]');
    await s1.page.click(`button.contact[data-customer="${C}"]`);
    await s1.page.waitForSelector("#draftSend");
    expect(await s1.page.locator('section.thread [data-act="send-now"]').count()).toBe(0);
    expect(await s1.page.locator("section.thread .winline").textContent()).toBe("Telegram — [승인 요청] 뒤 발송 승인에서 승인하면 회사 Telegram 계정으로 나갑니다");
    expect(s1.problems).toEqual([]);
    await s1.page.close();

    const { page, problems } = await open(OWNER, true, {}, (p) => p.clock.setFixedTime(new Date(T0.getTime() + 5_000)));
    await page.waitForSelector("#rolePill");
    await page.click('nav button[data-tab="chat"]');
    await page.click(`button.contact[data-customer="${C}"]`);
    const thread = page.locator("section.thread");
    const now = thread.locator('button[data-act="send-now"]');
    expect(await now.isVisible()).toBe(true);
    expect(await now.getAttribute("title")).toBe("바로 보내기 — 회사 Telegram 계정으로 (30초 안에 [보내기 취소])");
    expect(await thread.locator(".winline").textContent()).toBe("Telegram — [보내기]는 바로 회사 계정으로 보냅니다(30초 안 취소) · [승인 요청]은 발송 승인으로");
    // no account in the text: no tick shown
    await page.fill("#draftText", `  ${text}  `);
    expect(await thread.locator("[data-now-account]").isHidden()).toBe(true);
    await now.click();
    await page.waitForFunction(() => /보냈습니다 — 30초 안에 \[보내기 취소\]/.test(document.getElementById("toast")?.textContent ?? ""), null, { timeout: 15_000 });
    const asked = [...store.objects.keys()].filter((n) => /^requests\/[0-9a-f]{32}\.json$/.test(n)).map((n) => store.json(n)!);
    expect(asked).toEqual([expect.objectContaining({ kind: "MESSAGE_DRAFT", customer_id: C, text, actor: OWNER, via: "web", send_now: true, shown_sha256: createHash("sha256").update(text, "utf8").digest("hex") })]);
    const id = String(asked[0]!.id);
    expect(await new CrmRepository(db).getDispatch(`draft-${id}`)).toMatchObject({ status: "approved", decided_by: `web:${OWNER}`, decision_note: SEND_NOW_NOTE });
    // the composer: sent, [보내기 취소] while the window lasts (25 s left by the page's clock); the typed text is gone
    const box = thread.locator('[data-send-now="queued"]');
    await box.waitFor();
    expect(await box.textContent()).toContain("보냈습니다 — 30초 안에 [보내기 취소]");
    expect(await page.inputValue("#draftText")).toBe("");
    await page.waitForSelector(`[data-dispatch-bubble="draft-${id}"] [data-act="send-cancel"]`);
    expect(await thread.locator(`[data-dispatch-bubble="draft-${id}"] .bmeta`).textContent()).toContain("보낼 차례 (25초)");
    await box.locator('[data-act="send-cancel"]').click();
    await page.waitForFunction(() => /보내기를 취소했습니다/.test(document.getElementById("toast")?.textContent ?? ""), null, { timeout: 15_000 });
    const row = await db.query<{ send_state: string; send_error: string }>("SELECT send_state, send_error FROM crm_dispatches WHERE dispatch_id = $1", [`draft-${id}`]);
    expect(row.rows[0]).toEqual({ send_state: "failed", send_error: SEND_CANCELLED });
    // done by the web API, not a pass: its claim
    const cancels = [...store.objects.keys()].filter((n) => /^requests\/[0-9a-f]{32}\.json$/.test(n)).map((n) => store.json(n)!).filter((r) => r.kind === "DISPATCH_CANCEL");
    expect(cancels).toEqual([expect.objectContaining({ dispatch_id: `draft-${id}`, actor: OWNER, via: "web" })]);
    expect((await db.query("SELECT claimed_by, ok FROM crm_cloud_requests WHERE request_id = $1", [cancels[0]!.id])).rows).toEqual([{ claimed_by: "web-api", ok: true }]);
    await page.waitForSelector('[data-send-now="failed"]');
    expect(await thread.locator('[data-send-now="failed"]').textContent()).toBe(`보내지 못함: ${SEND_CANCELLED}`);
    expect(await thread.locator(`[data-dispatch-bubble="draft-${id}"] [data-act="send-cancel"]`).count()).toBe(0);
    // another [보내기]: its [보내기 취소] goes when the window's countdown ends (the VM would refuse it then)
    await page.fill("#draftText", "Second message.");
    await now.click();
    await page.waitForSelector('[data-send-now="queued"] [data-act="send-cancel"]');
    const second = [...store.objects.keys()].filter((n) => /^requests\/[0-9a-f]{32}\.json$/.test(n)).map((n) => store.json(n)!).find((r) => r.text === "Second message.")!;
    await page.waitForSelector(`[data-dispatch-bubble="draft-${second.id}"] [data-act="send-cancel"]`);
    await page.clock.setFixedTime(new Date(T0.getTime() + 30_000));
    await page.waitForSelector('[data-send-now="queued"] [data-act="send-cancel"]', { state: "hidden" });
    await page.waitForSelector(`[data-dispatch-bubble="draft-${second.id}"] [data-act="send-cancel"]`, { state: "hidden" });
    expect(await thread.locator(`[data-dispatch-bubble="draft-${second.id}"] .bmeta`).textContent()).toContain("보낼 차례 ·");
    expect(problems).toEqual([]);
    await page.close();
  });

  it("kit 0.12.11 review (L7): the screen says the VM's window - its seconds in every [보내기] text; at 0 nothing of a window and no [보내기 취소]", async () => {
    await seedTelegram(db);
    const T0 = new Date("2026-10-11T02:00:00Z");
    apiNow = T0;
    const C = SEED_TG.customer_id;
    for (const [delay, line, title, said] of [
      [45, "Telegram — [보내기]는 바로 회사 계정으로 보냅니다(45초 안 취소) · [승인 요청]은 발송 승인으로", "바로 보내기 — 회사 Telegram 계정으로 (45초 안에 [보내기 취소])", "보냈습니다 — 45초 안에 [보내기 취소]"],
      [0, "Telegram — [보내기]는 바로 회사 계정으로 보냅니다 · [승인 요청]은 발송 승인으로", "바로 보내기 — 회사 Telegram 계정으로", "보냈습니다"],
    ] as const) {
      bridge = new CloudBridge(db, { store, approvers: [OWNER], mirror, now: () => T0, log: () => {}, telegramSend: true, sendDelaySeconds: delay });
      await bridge.runOnce();
      expect((store.json(STATE_FILES.customers) as { channels: Record<string, unknown> }).channels).toEqual({ telegram_send: true, whatsapp_send: false, send_delay_seconds: delay });
      const { page, problems } = await open(OWNER, true, {}, (p) => p.clock.setFixedTime(new Date(T0.getTime() + 5_000)));
      await page.waitForSelector("#rolePill");
      await page.click('nav button[data-tab="chat"]');
      await page.click(`button.contact[data-customer="${C}"]`);
      const thread = page.locator("section.thread");
      expect([delay, await thread.locator(".winline").textContent(), await thread.locator('button[data-act="send-now"]').getAttribute("title")]).toEqual([delay, line, title]);
      await page.fill("#draftText", `Window ${delay}.`);
      await thread.locator('button[data-act="send-now"]').click();
      await page.waitForFunction((t) => (document.getElementById("toast")?.textContent ?? "") === t, said, { timeout: 15_000 });
      await thread.locator('[data-send-now="queued"]').waitFor();
      expect([delay, await thread.locator('[data-send-now="queued"]').textContent()]).toEqual([delay, expect.stringContaining(said)]);
      await page.click("#refresh");
      await thread.locator(".bubble", { hasText: `Window ${delay}.` }).waitFor();
      // [보내기 취소]: under the composer, on the bubble and in 최근 결정 - none without a window
      expect([delay, await thread.locator('[data-act="send-cancel"]').count(), await page.locator('li[data-decided] [data-act="send-cancel"]').count()]).toEqual([delay, delay ? 2 : 0, delay ? 1 : 0]);
      expect(problems).toEqual([]);
      await page.close();
    }
  });

  it("kit 0.12.11: the template dialog's [보내기] - the text the screen showed (the VM's {{buyer_name}} kept as a slot) is the VM's, so the bridge approves it at once; staff's dialog has [승인 요청] only", async () => {
    await seedTelegram(db);
    const templates = new TemplateRepository(db);
    await templates.seed("2026-10-10T00:00:00Z");
    await templates.approve("all", "Owner Test", "2026-10-10T01:00:00Z");
    bridge = new CloudBridge(db, { store, approvers: [OWNER], mirror, now: () => new Date("2026-10-11T02:00:00Z"), log: () => {}, telegramSend: true, sendDelaySeconds: 30 });
    await bridge.runOnce();
    const C = SEED_TG.customer_id;
    const dlg = (p: any) => p.locator('dialog#dlg[data-kind="template"]');
    const s1 = await open(STAFF, true);
    await s1.page.waitForSelector("#rolePill");
    await s1.page.click('nav button[data-tab="chat"]');
    await s1.page.click(`button.contact[data-customer="${C}"]`);
    await s1.page.locator('section.thread .composer button[data-act="template"]').click();
    await dlg(s1.page).waitFor();
    await dlg(s1.page).locator('[data-tpl="T10"] input').click();
    expect(await dlg(s1.page).locator('button[data-act="tpl-send"]').isVisible()).toBe(true);
    expect(await dlg(s1.page).locator('[data-act="send-now"]').count()).toBe(0);
    expect(s1.problems).toEqual([]);
    await s1.page.close();

    const { page, problems } = await open(OWNER, true);
    await page.waitForSelector("#rolePill");
    await page.click('nav button[data-tab="chat"]');
    await page.click(`button.contact[data-customer="${C}"]`);
    await page.locator('section.thread .composer button[data-act="template"]').click();
    await dlg(page).waitFor();
    // T10 in English (the customer writes Russian): the name is the VM's to put in - the customer's own Telegram name
    await dlg(page).locator('[data-tpl="T10"] input').click();
    const shown = await page.inputValue("#tplText");
    expect(shown).toBe("Hello {{buyer_name}},\n\nThank you for doing business with G9 AUTO TRADERS. If you have any questions, please feel free to contact us here at any time.");
    // no G9 account in T10: no tick
    expect(await dlg(page).locator("[data-now-account]").count()).toBe(0);
    await dlg(page).locator("[data-tpl-send-now]").click();
    await page.waitForFunction(() => /보냈습니다 — 30초 안에 \[보내기 취소\]/.test(document.getElementById("toast")?.textContent ?? ""), null, { timeout: 15_000 });
    const asked = [...store.objects.keys()].filter((n) => /^requests\/[0-9a-f]{32}\.json$/.test(n)).map((n) => store.json(n)!);
    expect(asked).toEqual([expect.objectContaining({ kind: "TEMPLATE_DRAFT", customer_id: C, type_id: "T10", lang: "en", via: "web", send_now: true, shown_sha256: createHash("sha256").update(shown, "utf8").digest("hex") })]);
    expect(asked[0]!.body).toBeUndefined();
    const id = String(asked[0]!.id);
    expect(store.json(`requests/${id}.done.json`)).toEqual({ schema_version: 1, id, ok: true, at: "2026-10-11T02:00:00.000Z" });
    expect(await new CrmRepository(db).getDispatch(`draft-${id}`)).toMatchObject({
      status: "approved", decided_by: `web:${OWNER}`, decision_note: SEND_NOW_NOTE, body: shown.replace("{{buyer_name}}", `${SEED_TG.first_name} ${SEED_TG.last_name}`),
    });
    await page.locator('section.thread [data-send-now="queued"]').waitFor();
    expect(problems).toEqual([]);
    await page.close();
  });

  it("kit 0.12.11 review (L1 · L2 · L6): the template dialog's [보내기] with ERP rows ticked out of the list's order, an ERP buyer name the VM tidies (doubled spaces), G9's account (T04) and a placeholder ERP name - each goes at once: the screen's text and fingerprint are the VM's", async () => {
    await seedTelegram(db);
    const templates = new TemplateRepository(db);
    await templates.seed("2026-10-10T00:00:00Z");
    await templates.approve("all", "Owner Test", "2026-10-10T01:00:00Z");
    // the ERP: the customer's buyer with a name typed with doubled spaces, two contracts (newest first in buyers.json), G9's account
    const KZ = "KZ.TEST BUYER";
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO crm_erp_imports (source, file_name, close_date, imported_at, status, buyers, contracts)
       VALUES ('drive', '재고관리대장_원장_마감_20261010.json', '2026-10-10', '2026-10-10T23:30:00Z', 'ok', 1, 2) RETURNING import_id::text AS id`,
    );
    await db.query("INSERT INTO crm_erp_buyers (code, iso, name, phones, aliases, import_id) VALUES ($1, 'KZ', 'TEST  BUYER', '{}'::text[], '[]'::jsonb, $2::bigint)", [KZ, rows[0]!.id]);
    const line = (vid: string, v: unknown[]) =>
      db.query(
        `INSERT INTO crm_erp_contracts (erp_vid, buyer_code, contract_no, contract_date, model, year, vin_tail, amount_krw, received_krw, status, paid_date, out_date, shipped, doc, import_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::bigint)`,
        [vid, KZ, ...v, rows[0]!.id],
      );
    await line("V1", ["G9_20261001-1", "2026-10-01", "Kia Sorento", 2021, "A12345", 30_000_000, 10_000_000, "진행", null, null, false, "P/I"]);
    await line("V2", ["G9_20260915-2", "2026-09-15", "Hyundai Porter 2", 2020, "B23456", 20_000_000, 20_000_000, "완납", "2026-10-08", "2026-10-09", true, "정식 01차"]);
    await db.query("INSERT INTO crm_buyer_links (customer_id, buyer_code, how, by) VALUES ($1, $2, 'manual', 'test')", [SEED_TG.customer_id, KZ]);
    await db.query("INSERT INTO crm_erp_seller (id, name, bank, account, beneficiary, swift, account_digits) VALUES (true, 'G9 TEST TRADERS', 'TEST BANK', '000-000-001234', 'G9 TEST', 'TESTKRSE', '000000001234')");
    const T0 = new Date("2026-10-11T02:00:00Z");
    apiNow = T0;
    bridge = new CloudBridge(db, { store, approvers: [OWNER], mirror, now: () => T0, log: () => {}, telegramSend: true, sendDelaySeconds: 30 });
    await bridge.runOnce();
    const C = SEED_TG.customer_id;
    const dlg = (p: any) => p.locator('dialog#dlg[data-kind="template"]');
    const asked = () => [...store.objects.keys()].filter((n) => /^requests\/[0-9a-f]{32}\.json$/.test(n)).map((n) => store.json(n)!).filter((r) => r.kind === "TEMPLATE_DRAFT");
    const { page, problems } = await open(OWNER, true, {}, (p) => p.clock.setFixedTime(new Date(T0.getTime() + 5_000)));
    await page.waitForSelector("#rolePill");
    await page.click('nav button[data-tab="chat"]');
    await page.click(`button.contact[data-customer="${C}"]`);
    /** A type's [보내기]: the request it wrote and the text the dialog showed (its textarea - none for G9's account: not editable). */
    const sendNow = async (type: string, set: () => Promise<void>): Promise<{ req: Record<string, unknown>; shown: string | null }> => {
      const before = new Set(asked().map((r) => String(r.id)));
      await page.locator('section.thread .composer button[data-act="template"]').click();
      await dlg(page).waitFor();
      await dlg(page).locator(`[data-tpl="${type}"] input`).click();
      await set();
      const shown = (await dlg(page).locator("#tplText").count()) ? await page.inputValue("#tplText") : null;
      await page.evaluate(() => { const t = document.getElementById("toast"); if (t) t.textContent = ""; });
      await dlg(page).locator("[data-tpl-send-now]").click();
      await page.waitForFunction(() => /보냈습니다/.test(document.getElementById("toast")?.textContent ?? ""), null, { timeout: 15_000 });
      const made = asked().filter((r) => !before.has(String(r.id)));
      expect(made).toHaveLength(1);
      return { req: made[0]!, shown };
    };
    // L1 · L2: T03 with V2 ticked before V1 - the rows go in the list's order; the name as the VM puts it in
    const t03 = await sendNow("T03", async () => {
      await dlg(page).locator('label[data-vid="V2"] input').check();
      await dlg(page).locator('label[data-vid="V1"] input').check();
    });
    expect(t03.shown).toContain("Hello TEST BUYER,");
    expect(t03.shown).toContain("Vehicle: Kia Sorento, Hyundai Porter 2 (2021, 2020)");
    expect(t03.req).toMatchObject({ type_id: "T03", erp_vids: ["V1", "V2"], send_now: true });
    const d03 = (await new CrmRepository(db).getDispatch(`draft-${t03.req.id}`))!;
    expect(d03).toMatchObject({ status: "approved", decided_by: `web:${OWNER}`, body: t03.shown });
    // L6: T04 (G9's account, ticked; its text not editable) - the preview names the account (…1234), the fingerprint too
    const t04 = await sendNow("T04", async () => {
      await dlg(page).locator('label[data-vid="V1"] input').check();
      await dlg(page).locator("#tplAcct").check();
    });
    const BANK = "Bank: TEST BANK\nAccount No.: 000-000-001234\nBeneficiary: G9 TEST\nSWIFT: TESTKRSE";
    const d04 = (await new CrmRepository(db).getDispatch(`draft-${t04.req.id}`))!;
    expect(d04).toMatchObject({ status: "approved", account_included: true });
    expect(String(d04.body)).toContain(BANK);
    expect(t04.req).toMatchObject({ type_id: "T04", erp_vids: ["V1"], confirm_account: true, shown_sha256: createHash("sha256").update(String(d04.body).replace(BANK, "{{g9_bank:1234}}"), "utf8").digest("hex") });
    // L2: a placeholder ERP name is no name - the VM puts in the customer's own; the screen keeps the slot for it
    await db.query("UPDATE crm_erp_buyers SET name = 'Telegram' WHERE code = $1", [KZ]);
    await bridge.runOnce();
    expect((store.json(STATE_FILES.buyers) as { buyers: Array<Record<string, unknown>> }).buyers.find((b) => b.code === KZ)).toMatchObject({ name: "Telegram", text_name: null });
    await Promise.all([page.waitForResponse((r: any) => /\/api\/v1\/state$/u.test(r.url())), page.click("#refresh")]);
    await page.waitForTimeout(300);
    const t10 = await sendNow("T10", async () => {});
    expect(t10.shown).toContain("Hello {{buyer_name}},");
    expect(await new CrmRepository(db).getDispatch(`draft-${t10.req.id}`)).toMatchObject({ status: "approved", body: t10.shown!.replace("{{buyer_name}}", `${SEED_TG.first_name} ${SEED_TG.last_name}`) });
    expect(problems).toEqual([]);
    await page.close();
  }, 60_000);

  it("a VM that does not answer after sign-in shows why and [다시 시도] (no frozen sign-in page), at sign-in and at a reopened page", async () => {
    for (const signedIn of [false, true]) {
      meFails = 1;
      const { page, problems } = await open(OWNER, signedIn);
      if (!signedIn) {
        await page.waitForSelector("#login:not([hidden]) #loginBtn");
        await page.click("#loginBtn");
      }
      await page.waitForFunction(() => /서버 오류\(502\)/.test(document.getElementById("loginMsg")?.textContent ?? ""));
      expect([signedIn, await page.locator("#loginBtn").innerText(), await page.locator("#loginBtn").isEnabled(), await page.locator("#loginOut").isVisible()]).toEqual([signedIn, "다시 시도", true, true]);
      expect(await page.locator("body").innerText()).not.toContain("Aziz");
      await page.click("#loginBtn");
      await page.waitForSelector("#rolePill");
      expect(await page.locator("#login").isHidden()).toBe(true);
      expect(problems.filter((p) => !/status of 502/.test(p))).toEqual([]);
      await page.close();
    }
  });
  it("kit 0.12.11 [사진 페이지 승인]: an approver at the dedicated address opens the preview (new tab), ticks the plate check and approves - signed in again when the VM asks (401 reauth) - '승인 중', g9-crm-studio releases it with the VM's key, '배포됨' and the automatic link draft; staff see none of it", async () => {
    const RID = "0123456789abcdef0123456789abcdef";
    const PREVIEW = "https://g9-pages-test--c-x1.web.app/p/0123456789ab/";
    const KEY = "studio key for the e2e test";
    const now = () => new Date("2026-10-11T02:00:00Z");
    await seedTelegram(db);
    await new TemplateRepository(db).seed("2026-10-10T00:00:00Z");
    await new TemplateRepository(db).approve("all", "Owner Test", "2026-10-10T01:00:00Z");
    await db.query(
      `INSERT INTO crm_web_drafts (request_id, site_id, reason, ref, requested_by, status, draft_id, preview_url, version_name, config_version, expire_time, counts, audience, page_id, page_url, preview_page_url, created_at, updated_at, request_sent_at)
       VALUES ($1, 'g9-pages-test', 'manual', '{"stockIds":["AB123456"]}', 'x', 'ready', 'p1', 'https://g9-pages-test--c-x1.web.app', 'sites/g9-pages-test/versions/v1', 3, '2099-01-01T00:00:00Z',
               '{"vehicles": 1, "photos": 7}', 'customer', '0123456789ab', 'https://g9-pages-test.web.app/p/0123456789ab/', $2, '2026-10-11T01:00:00Z', '2026-10-11T01:30:00Z', '2026-10-11T01:00:00Z')`,
      [RID, PREVIEW],
    );
    await db.query("INSERT INTO crm_web_draft_links (request_id, customer_id, created_by) VALUES ($1, $2, 'test')", [RID, SEED_TG.customer_id]);
    // g9-crm-studio: the VM's key and a stand-in crmApproveDraft
    const calls: Array<Record<string, unknown>> = [];
    const fetch = (async (_u: string, init: RequestInit) => {
      const b = JSON.parse(String(init.body)) as Record<string, unknown>;
      calls.push(b);
      return new Response(JSON.stringify({ ok: true, liveUrl: "https://g9-pages-test.web.app/p/0123456789ab/", releaseName: "sites/g9-pages-test/channels/live/releases/r1", posts: [], audience: "customer", expiresAt: "2026-10-26T00:00:00.000Z" }), { status: 200 });
    }) as unknown as typeof globalThis.fetch;
    const studioFlow = new WebDraftFlow(db, { publisher: null, publisherOff: null, approver: new ApproveClient({ baseUrl: "https://fn.example", secret: new Secret("s".repeat(40)), fetch }), customerPages: true, now, log: () => {} });
    const approvals = new StudioApprovals(studioFlow, { key: { email: OWNER, key: new Secret(KEY), setAt: 1_793_000_000 }, now, log: () => {} });
    await approvals.publish(true);
    // the cloud-sync bridge with customer pages on, Telegram sending on and the automatic link drafts
    bridge = new CloudBridge(db, {
      store, approvers: [OWNER], mirror, now, log: () => {}, telegramSend: true, autoLink: true,
      studio: new WebDraftFlow(db, { publisher: null, publisherOff: null, approver: null, customerPages: true, now, log: () => {} }),
    });
    await bridge.runOnce();

    // staff: the page, no approval controls
    const s = await open(STAFF, true);
    await s.page.waitForSelector("#rolePill");
    await s.page.click('nav button[data-tab="chat"]');
    await s.page.click(`button.contact[data-customer="${SEED_TG.customer_id}"]`);
    await s.page.locator(`aside.info li[data-page="${RID}"]`).waitFor();
    expect(await s.page.locator("[data-page-approve], [data-plate-check]").count()).toBe(0);
    await s.page.close();

    // the approver, signed in long ago (an old token; signedInAgo unknown, so the VM's 401 reauth asks for the new sign-in)
    const old = token(claims({ email: OWNER, sub: `uid-${OWNER}`, auth_time: Math.floor(Date.now() / 1000) - 3600 }));
    const { page, problems } = await open(OWNER, true, { token: old, freshToken: token(claims({ email: OWNER, sub: `uid-${OWNER}`, auth_time: NOW_S - 60 })) });
    await page.context().route("https://g9-pages-test--c-x1.web.app/**", (r: any) => r.fulfill({ status: 200, contentType: "text/html", body: "<title>preview</title>" }));
    await page.waitForSelector("#rolePill");
    await page.click('nav button[data-tab="chat"]');
    await page.click(`button.contact[data-customer="${SEED_TG.customer_id}"]`);
    const row = page.locator(`aside.info li[data-page="${RID}"]`);
    const box = row.locator("[data-page-approve]");
    await box.waitFor();
    expect(await row.locator("[data-page-status]").textContent()).toBe("시안 준비 — 승인 대기");
    expect(await box.locator("label").textContent()).toBe("번호판 · VIN 라벨을 확인했습니다 (가림은 선택 — 2026-10-19 결정)");
    const go = box.locator('[data-act="page-approve"]');
    expect(await go.isDisabled()).toBe(true);
    // [미리보기 열기]: the VM's preview route, a new tab without an opener; the address in this page's memory only
    const [tab] = await Promise.all([page.context().waitForEvent("page"), box.locator('[data-act="page-preview"]').click()]);
    await tab.waitForLoadState();
    expect(tab.url()).toBe(PREVIEW);
    expect(await tab.evaluate(() => window.opener)).toBeNull();
    await tab.close();
    await box.locator("[data-page-preview-link]").waitFor();
    expect(await box.locator("[data-page-preview-link]").getAttribute("rel")).toBe("noopener noreferrer");
    // tick, approve: 401 reauth -> signed in again -> the same request once more
    await box.locator("[data-plate-check]").check();
    expect(await go.isDisabled()).toBe(false);
    await go.click();
    await box.locator(".status.ok").waitFor({ timeout: 15_000 });
    expect(await page.evaluate(() => (window as unknown as { __fake: { reauths?: number } }).__fake.reauths)).toBe(1);
    const reqs = [...store.objects.keys()].filter((n) => /^requests\/[0-9a-f]{32}\.json$/.test(n)).map((n) => store.json(n)!);
    expect(reqs.filter((r) => r.kind === "STUDIO_APPROVE")).toEqual([expect.objectContaining({ kind: "STUDIO_APPROVE", actor: OWNER, via: "web", web_draft_id: RID, plate_checked: true })]);
    await page.click("#refresh");
    await row.locator('[data-page-status]', { hasText: "승인 중" }).waitFor();
    expect(await box.locator("[data-page-approve-why]").textContent()).toBe("승인 중 — VM 이 STUDIO 승인키로 배포하고 있습니다 (곧 '배포됨')");
    // g9-crm-studio quiet meanwhile (its last word over 3 minutes old): the open request says why it waits
    const st = await readStudioKeyStatus(db);
    await new CrmRepository(db).putState(STUDIO_KEY_STATE, { ...st, checked_at: "2026-10-11T01:50:00.000Z" });
    await bridge.runOnce();
    await page.click("#refresh");
    await box.locator(".note.bad[data-page-approve-why]").waitFor();
    expect(await box.locator("[data-page-approve-why]").textContent()).toBe(`승인 요청을 받았지만 VM 이 지금 승인하지 못합니다(30분 안에 안 되면 닫힘 — 다시 누르세요): ${STUDIO_KEY_QUIET}`);
    // g9-crm-studio's pass, then the bridge's: released, and the T11 link draft waiting in 발송 승인
    expect(await approvals.pass()).toEqual({ approved: 1, failed: 0, waiting: 0 });
    expect(calls).toEqual([expect.objectContaining({ approverEmail: OWNER, approvalKey: KEY, plateChecked: true, requestId: RID })]);
    await bridge.runOnce();
    await page.click("#refresh");
    await row.locator('[data-page-status]', { hasText: "배포됨" }).waitFor();
    expect(await row.locator("[data-page-approve]").count()).toBe(0);
    expect(await row.locator("[data-page-auto-link]").textContent()).toBe("링크 초안이 발송 승인에 있습니다 (배포 뒤 자동) — 발송 승인에서 승인하면 보냅니다");
    expect(await row.locator('[data-act="page-send"]').isDisabled()).toBe(true);
    // never the key, the preview or the approver's account in the bucket
    const all = [...store.objects.values()].map((o) => o.text).join("\n");
    expect(all).not.toContain(KEY);
    expect(all).not.toContain("g9-pages-test--c-x1");
    // the one 401 (reauth) the browser notes in its console, nothing else
    expect(problems).toEqual(["Failed to load resource: the server responded with a status of 401 (Unauthorized)"]);
    await page.close();
  }, 60_000);
  it("kit 0.12.11 ② a customer's image in the conversation: staff press [사진 보기] - read through the web API, 3 at a time, drawn as data: under the CSP, larger on a press; the viewer role gets the chip only", async () => {
    await new WebUserRepository(db).add(VIEWER, "viewer", "2026-10-25T00:00:00Z");
    await seedTelegram(db);
    const media = await seedTelegramMedia(db);
    // four more photos with a copy, so more are asked at once than the screen lets go
    const previews = new MessagePreviewRepository(db);
    const more: string[] = [];
    for (let i = 0; i < 4; i += 1) {
      const id = (await new MessageRepository(db).insertMessage({
        channel: "telegram", external_id: `b:${SEED_TG.owner_user_id}:${SEED_TG.user_id}:${60 + i}`, direction: "in", source: "live", customer_id: SEED_TG.customer_id, type: "image",
        sent_at: `2026-10-11T01:5${i}:00Z`, text: null, media: [{ kind: "image", mime_type: "image/jpeg", size: 1000 }] as never, state: "open",
      }))!;
      more.push(id);
      media.copies[`previews/${id}/0.json`] = { v: 1, message_id: id, idx: 0, mime: "image/jpeg", w: 4, h: 3, data: SEED_JPEG_B64 };
      await previews.record({ message_id: id, idx: 0, object_name: `previews/${id}/0.json`, mime: "image/jpeg", w: 4, h: 3, bytes: 632, source: "original" });
    }
    for (const [name, doc] of Object.entries(media.copies)) await store.putJson(name, doc);
    await bridge.runOnce();
    // the site holds each media-preview answer back a little and counts how many are open at once
    let inFlight = 0;
    let most = 0;
    const asked: string[] = [];
    const inner = site.listeners("request")[0] as (req: IncomingMessage, res: ServerResponse) => void;
    site.removeAllListeners("request");
    site.on("request", (req: IncomingMessage, res: ServerResponse) => {
      if (req.url !== "/api/v1/media-preview") return inner(req, res);
      inFlight += 1;
      most = Math.max(most, inFlight);
      asked.push("media-preview");
      res.on("finish", () => (inFlight -= 1));
      setTimeout(() => inner(req, res), 150);
    });

    const s = await open(STAFF, true);
    try {
      await s.page.waitForSelector("#rolePill");
      await s.page.click('nav button[data-tab="chat"]');
      await s.page.click(`button.contact[data-customer="${SEED_TG.customer_id}"]`);
      const row = (id: string) => s.page.locator(`.msgrow[data-message="${id}"]`);
      await row(media.photo).waitFor();
      // the caption AND the attachment: a tile with [사진 보기]; other kinds a chip
      expect(await row(media.photo).locator(".bubble").innerText()).toMatch(/^engine bay, as asked\s+사진 보기\s+사진 · 1\.2 MB · 저장됨$/u);
      expect(await row(media.pending).locator(".att-chip").innerText()).toBe("사진 · 176 KB · 받는 중");
      expect(await row(media.scan).locator('[data-act="media-preview"]').count()).toBe(1);
      // the scan's copy is only the file's thumbnail (kit 0.12.11 review): the tile says the original is on Telegram
      expect(await row(media.scan).locator(".att-meta").allInnerTexts()).toEqual(["문서 · [NAME] [NAME] passport.png · 2.3 MB · 저장됨", "작은 미리 보기(큰 그림 파일) — 원본은 Telegram 에서"]);
      expect(await row(media.big).locator(".att-chip").innerText()).toBe("문서 · price_list.pdf · 23.8 MB · 20MB 넘음(Telegram 에서 보기)");
      expect(await row(media.echo).locator(".att-chip").innerText()).toBe("사진 · 88 KB · 기록만(회사 계정이 보낸 첨부)");
      expect(await row(media.echo).locator('[data-act="media-preview"]').count()).toBe(0);
      // nothing is read before a press
      expect(asked).toEqual([]);
      expect(await s.page.locator("main img").count()).toBe(0);
      // six pressed at once: at most three answers open at a time, all drawn
      for (const id of [media.photo, media.scan, ...more]) await row(id).locator('[data-act="media-preview"]').click();
      await s.page.waitForFunction((n: number) => document.querySelectorAll(".att-pic img").length === n, 6, { timeout: 15_000 });
      expect(asked.length).toBe(6);
      expect(most).toBe(3);
      const img = row(media.photo).locator(".att-pic img");
      expect(await img.getAttribute("src")).toBe(`data:image/jpeg;base64,${SEED_JPEG_B64}`);
      expect(await img.evaluate((e: HTMLImageElement) => e.complete && e.naturalWidth)).toBe(4);
      // larger in a dialog on a press
      await row(media.photo).locator('[data-act="media-open"]').click();
      await s.page.waitForSelector('#dlg[open] img.att-big');
      expect(await s.page.locator("#dlg").innerText()).toContain("화면 사본(14일 보관)");
      expect(await s.page.locator("#dlg img.att-big").evaluate((e: HTMLImageElement) => e.naturalWidth)).toBe(4);
      await s.page.locator('#dlg .dlg-foot button').click();
      // a refresh draws the thread again: the pictures stay
      await s.page.click("#refresh");
      await s.page.waitForTimeout(300);
      expect(await s.page.locator(".att-pic img").count()).toBe(6);
      // no CSP report, no error
      expect(s.problems).toEqual([]);
    } finally {
      await s.page.close();
    }

    const v = await open(VIEWER, true);
    try {
      await v.page.waitForSelector("#rolePill");
      expect(await v.page.locator("#rolePill").innerText()).toBe("보기 전용");
      await v.page.click('nav button[data-tab="chat"]');
      await v.page.click(`button.contact[data-customer="${SEED_TG.customer_id}"]`);
      const row = v.page.locator(`.msgrow[data-message="${media.photo}"]`);
      await row.waitFor();
      expect(await v.page.locator('[data-act="media-preview"]').count()).toBe(0);
      expect(await row.locator(".att-chip").innerText()).toBe("사진 · 1.2 MB · 저장됨");
      expect(await row.locator(".bubble").innerText()).toContain("engine bay, as asked");
      expect(v.problems).toEqual([]);
    } finally {
      await v.page.close();
    }
  });
});
