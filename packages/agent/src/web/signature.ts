/**
 * Signed requests between the CRM and the G9 web platform's functions (PRD §3 D19, transfer X6): the same contract the
 * web side implements in Catalogue-STUDIO web/shared/src/signature.ts.
 *
 *   x-g9-signature: t=<unix seconds>,v1=<lowercase hex HMAC-SHA256(secret, "<t>.<METHOD> <pathWithQuery>.<body>")>
 *
 * METHOD is upper case; pathWithQuery has no leading slash ("postOutbox?site=g9-promo", "postResult"); body is the exact
 * raw request body ("" for a GET). A signature is good for WEB_SIGNATURE_WINDOW_S seconds either side of `t`; digests
 * are compared with timingSafeEqual. The secret (CRM_WEBHOOK_SECRET) never appears in a header, an error or a log.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export const WEB_SIGNATURE_HEADER = "x-g9-signature";
export const WEB_SIGNATURE_WINDOW_S = 300;
const FORMAT = /^t=(\d{1,12}),v1=([0-9a-f]{64})$/u;

const nowSeconds = (): number => Math.floor(Date.now() / 1000);

function signed(secret: string, t: number, method: string, pathWithQuery: string, body: string): Buffer {
  if (pathWithQuery.startsWith("/")) throw new RangeError("pathWithQuery is signed without its leading slash");
  return createHmac("sha256", secret).update(`${t}.${method.toUpperCase()} ${pathWithQuery}.${body}`).digest();
}

/** The x-g9-signature header value for one request (`t` = unix seconds, default now). */
export function signWebRequest(secret: string, method: string, pathWithQuery: string, body: string, t: number = nowSeconds()): string {
  if (!secret) throw new RangeError("a signing secret is required");
  if (!Number.isInteger(t) || t < 0) throw new RangeError("t must be unix seconds");
  return `t=${t},v1=${signed(secret, t, method, pathWithQuery, body).toString("hex")}`;
}

export type WebSignatureCheck = { ok: true } | { ok: false; reason: "no-secret" | "missing" | "malformed" | "expired" | "mismatch" };

/** Check one request's header against the contract (the loopback test double of the web functions uses it too). */
export function verifyWebRequest(
  secret: string,
  header: string | string[] | undefined,
  method: string,
  pathWithQuery: string,
  body: string,
  now: number = nowSeconds(),
): WebSignatureCheck {
  if (!secret) return { ok: false, reason: "no-secret" };
  if (header === undefined || header === "") return { ok: false, reason: "missing" };
  if (Array.isArray(header)) return { ok: false, reason: "malformed" };
  const m = FORMAT.exec(header);
  if (!m) return { ok: false, reason: "malformed" };
  const t = Number(m[1]);
  if (Math.abs(now - t) > WEB_SIGNATURE_WINDOW_S) return { ok: false, reason: "expired" };
  const want = signed(secret, t, method, pathWithQuery, body);
  const got = Buffer.from(m[2]!, "hex");
  return got.length === want.length && timingSafeEqual(got, want) ? { ok: true } : { ok: false, reason: "mismatch" };
}
