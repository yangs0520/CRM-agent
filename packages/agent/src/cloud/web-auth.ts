/**
 * Firebase ID tokens of the dedicated screen (kit 0.12.7, PRD R17 G안 — https://g9-crm.web.app): the web API
 * (cloud/web-api.ts) takes `Authorization: Bearer <ID token>` and checks it here before it reads anything.
 *
 * The rules are the ERP ledger-api's (apps/ledger-api/src/auth.rs) and Firebase's own ("Verify ID tokens using a
 * third-party JWT library"): RS256 with a `kid` from Google's securetoken JWKS (cached for its max-age, 60 s - 24 h;
 * an unknown kid fetches again at most every 30 s; a failed fetch keeps the keys it had) · iss
 * https://securetoken.google.com/<project> · aud <project> · exp / nbf / iat / auth_time with 60 s of leeway · sub
 * 1-128 characters · firebase.sign_in_provider google.com · email present and email_verified. The address comes back
 * in lower case; which accounts get in is the web user table's call (storage/web-users.ts), not the token's.
 *
 * node:crypto only. Tokens and addresses never appear in errors or logs - a reason code only.
 */
import { createPublicKey, verify as verifySignature, type KeyObject } from "node:crypto";

/** Google's public keys for Firebase ID tokens (JWK). */
export const FIREBASE_JWKS_URL = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
export const TOKEN_LEEWAY_S = 60;
export const MAX_TOKEN_CHARS = 8192;
const DEFAULT_MAX_AGE_S = 3600;
const MIN_MAX_AGE_S = 60;
const MAX_MAX_AGE_S = 86_400;
/** Google Cloud project ids (the token's aud and the end of its iss). */
export const PROJECT_ID_RE = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;

/** Why a token was refused; `reason` is a short code for logs (no part of the token). */
export class TokenError extends Error {
  override name = "TokenError";
  constructor(
    /** invalid_token = 401 (sign in again) · jwks_unavailable = 503 (Google's keys could not be read). */
    readonly code: "invalid_token" | "jwks_unavailable",
    readonly reason: string,
  ) {
    super(code === "jwks_unavailable" ? "공개 키(JWKS)를 받지 못했습니다 — 잠시 뒤 다시 시도하세요" : "로그인이 만료되었거나 올바르지 않습니다 — 다시 로그인하세요");
  }
}

export interface JwksOptions {
  url?: string;
  fetch?: typeof fetch;
  /** ms clock (tests). */
  now?: () => number;
  timeoutMs?: number;
  /** An unknown kid fetches again at most this often (default 30 s). */
  minGapMs?: number;
}

/** The RS256 signing keys of a JWKS body; keys of another type, algorithm or use are left out. */
export function parseJwks(body: unknown): Map<string, KeyObject> {
  const keys = new Map<string, KeyObject>();
  const list = body && typeof body === "object" && Array.isArray((body as { keys?: unknown }).keys) ? ((body as { keys: unknown[] }).keys) : [];
  for (const k of list) {
    if (!k || typeof k !== "object") continue;
    const j = k as Record<string, unknown>;
    if (j.kty !== "RSA" || (j.alg !== undefined && j.alg !== "RS256") || (j.use !== undefined && j.use !== "sig")) continue;
    if (typeof j.kid !== "string" || !j.kid || j.kid.length > 128 || typeof j.n !== "string" || typeof j.e !== "string") continue;
    try {
      keys.set(j.kid, createPublicKey({ key: { kty: "RSA", n: j.n, e: j.e }, format: "jwk" }));
    } catch {
      // a key that does not parse is skipped; the others still count
    }
  }
  return keys;
}

/** Seconds from Cache-Control max-age, kept within 60 s - 24 h (default 1 h). */
export function jwksMaxAge(cacheControl: string | null): number {
  const m = /(?:^|,)\s*max-age=(\d+)/iu.exec(cacheControl ?? "");
  const n = m ? Number(m[1]) : DEFAULT_MAX_AGE_S;
  return Math.min(MAX_MAX_AGE_S, Math.max(MIN_MAX_AGE_S, Number.isFinite(n) ? n : DEFAULT_MAX_AGE_S));
}

/** Google's token keys, fetched when first needed and again when they expire or an unknown kid comes. */
export class JwksCache {
  private keys = new Map<string, KeyObject>();
  private expires = 0;
  private lastFetch: number | null = null;
  private inflight: Promise<void> | null = null;
  private readonly url: string;
  private readonly doFetch: typeof fetch;
  private readonly now: () => number;

  constructor(private readonly opts: JwksOptions = {}) {
    this.url = opts.url ?? FIREBASE_JWKS_URL;
    this.doFetch = opts.fetch ?? fetch;
    this.now = opts.now ?? Date.now;
  }

  /** How many keys are held now (status lines). */
  size(): number {
    return this.keys.size;
  }

  private async load(): Promise<void> {
    this.lastFetch = this.now();
    let res: Response;
    try {
      res = await this.doFetch(this.url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(this.opts.timeoutMs ?? 10_000) });
    } catch (err) {
      throw new TokenError("jwks_unavailable", `jwks_fetch_${(err as Error).name || "Error"}`);
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw new TokenError("jwks_unavailable", `jwks_http_${res.status}`);
    }
    const keys = parseJwks(await res.json().catch(() => null));
    if (!keys.size) throw new TokenError("jwks_unavailable", "jwks_no_keys");
    this.keys = keys;
    this.expires = this.now() + jwksMaxAge(res.headers.get("cache-control")) * 1000;
  }

  /** The key for `kid`: TokenError invalid_token when Google does not know it, jwks_unavailable when no keys can be had. */
  async key(kid: string): Promise<KeyObject> {
    const held = this.keys.get(kid);
    if (held && this.now() < this.expires) return held;
    const recently = this.lastFetch !== null && this.now() - this.lastFetch < (this.opts.minGapMs ?? 30_000);
    // a fetch on its way is joined, whatever the gap says (its lastFetch is already set), for a kid not held: the new key
    // may be in it; a held kid goes on with the key it has, as within the gap
    if ((this.inflight && !held) || !recently) {
      try {
        await (this.inflight ??= this.load().finally(() => {
          this.inflight = null;
        }));
      } catch (err) {
        // Google rotates keys with an overlap: a key we had still verifies until the fetch works again
        // (an unknown kid while Google cannot be reached may be a new key: 503, not "sign in again")
        const stale = this.keys.get(kid);
        if (stale) return stale;
        throw err;
      }
    }
    const k = this.keys.get(kid);
    if (k) return k;
    if (!this.keys.size) throw new TokenError("jwks_unavailable", "jwks_none");
    throw new TokenError("invalid_token", "unknown_kid");
  }
}

export interface VerifiedToken {
  /** The Google account's address, lower case. */
  email: string;
  /** Seconds since the epoch when the token expires. */
  exp: number;
  /**
   * Kit 0.12.11: seconds since the epoch when the account last signed in with Google (the token's auth_time - a token the
   * SDK renews keeps it). The web API asks for a recent one before [사진 페이지 승인] (web-api.ts reauthMinutes).
   */
  auth_time: number;
}

const B64URL_RE = /^[A-Za-z0-9_-]+$/u;
const isInt = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v);

function segment(part: string, reason: string): Record<string, unknown> {
  if (!B64URL_RE.test(part)) throw new TokenError("invalid_token", reason);
  let v: unknown;
  try {
    v = JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
  } catch {
    throw new TokenError("invalid_token", reason);
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new TokenError("invalid_token", reason);
  return v as Record<string, unknown>;
}

/** Checks Firebase ID tokens of one project. */
export class FirebaseTokenVerifier {
  readonly issuer: string;

  constructor(
    readonly project: string,
    private readonly jwks: JwksCache,
    /** seconds clock (tests). */
    private readonly nowS: () => number = () => Math.floor(Date.now() / 1000),
  ) {
    if (!PROJECT_ID_RE.test(project)) throw new RangeError("invalid Firebase project id");
    this.issuer = `https://securetoken.google.com/${project}`;
  }

  async verify(token: string): Promise<VerifiedToken> {
    if (typeof token !== "string" || !token || token.length > MAX_TOKEN_CHARS) throw new TokenError("invalid_token", "length");
    const parts = token.split(".");
    if (parts.length !== 3) throw new TokenError("invalid_token", "shape");
    const [h, p, s] = parts as [string, string, string];
    const header = segment(h, "header");
    if (header.alg !== "RS256") throw new TokenError("invalid_token", "alg");
    if (typeof header.kid !== "string" || !header.kid || header.kid.length > 128) throw new TokenError("invalid_token", "kid");
    const key = await this.jwks.key(header.kid);
    if (!B64URL_RE.test(s)) throw new TokenError("invalid_token", "signature");
    if (!verifySignature("sha256", Buffer.from(`${h}.${p}`, "ascii"), key, Buffer.from(s, "base64url"))) throw new TokenError("invalid_token", "signature");
    const c = segment(p, "claims");
    const now = this.nowS();
    const L = TOKEN_LEEWAY_S;
    if (!isInt(c.exp)) throw new TokenError("invalid_token", "exp_missing");
    if (c.exp + L < now) throw new TokenError("invalid_token", "expired");
    if (c.nbf !== undefined && (!isInt(c.nbf) || c.nbf - L > now)) throw new TokenError("invalid_token", "nbf");
    if (c.iss !== this.issuer) throw new TokenError("invalid_token", "iss");
    const aud = c.aud;
    if (!(aud === this.project || (Array.isArray(aud) && aud.includes(this.project)))) throw new TokenError("invalid_token", "aud");
    if (!isInt(c.iat)) throw new TokenError("invalid_token", "iat_missing");
    if (c.iat > now + L) throw new TokenError("invalid_token", "iat_future");
    if (typeof c.sub !== "string" || !c.sub || c.sub.length > 128) throw new TokenError("invalid_token", "sub");
    if (!isInt(c.auth_time)) throw new TokenError("invalid_token", "auth_time_missing");
    if (c.auth_time > now + L) throw new TokenError("invalid_token", "auth_time_future");
    const fb = c.firebase && typeof c.firebase === "object" ? (c.firebase as Record<string, unknown>) : null;
    if (fb?.sign_in_provider !== "google.com") throw new TokenError("invalid_token", "provider");
    if (typeof c.email !== "string" || !c.email || c.email.length > 254) throw new TokenError("invalid_token", "email");
    if (!(c.email_verified === true || c.email_verified === "true")) throw new TokenError("invalid_token", "email_unverified");
    return { email: c.email.toLowerCase(), exp: c.exp, auth_time: c.auth_time };
  }
}

/** The bearer token of an Authorization header (null when there is none or it is not Bearer). */
export function bearerToken(header: string | string[] | undefined): string | null {
  const v = Array.isArray(header) ? header[0] : header;
  const m = /^Bearer[ ]+([A-Za-z0-9._-]+)$/u.exec((v ?? "").trim());
  return m ? m[1]! : null;
}
