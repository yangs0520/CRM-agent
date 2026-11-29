/**
 * X-Hub-Signature-256 (whatsapp-design §5.2, F-WH2): "sha256=" + lowercase hex HMAC-SHA256 of the
 * request body, keyed with the app secret. Verified on the RAW bytes as received - Meta escapes
 * non-ASCII ("ä" as ä) before signing, so any decoded and re-serialised copy of the JSON
 * gives a different digest. A malformed header fails on its format alone; well-formed digests are
 * compared as 32-byte buffers with timingSafeEqual, against every configured secret (current and,
 * during rotation, previous) without stopping early.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import type { Secret } from "./config.js";

export const SIGNATURE_HEADER = "x-hub-signature-256";
const FORMAT = /^sha256=([0-9a-f]{64})$/u;

/** The header value for `raw` (tests and the mock Graph API sign fixtures with it). */
export function signPayload(raw: Buffer | string, secret: string): string {
  return "sha256=" + createHmac("sha256", secret).update(raw).digest("hex");
}

export type SignatureCheck = "ok" | "missing" | "malformed" | "mismatch";

export function checkSignature(raw: Buffer, header: string | string[] | undefined, secrets: readonly Secret[]): SignatureCheck {
  if (header === undefined) return "missing";
  if (Array.isArray(header)) return "malformed";
  const m = FORMAT.exec(header);
  if (!m) return "malformed";
  const given = Buffer.from(m[1]!, "hex");
  let ok = false;
  for (const s of secrets) {
    const expected = createHmac("sha256", s.reveal()).update(raw).digest();
    // no early exit: every secret is checked
    ok = timingSafeEqual(given, expected) || ok;
  }
  return ok ? "ok" : "mismatch";
}
