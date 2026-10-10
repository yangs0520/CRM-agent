/**
 * HTTP guards shared by the loopback screens (관리 화면, 시험 콘솔): loopback binding,
 * Host header check against DNS rebinding, constant-time CSRF comparison, size-capped
 * form reading and the response headers (CSP without scripts, no-store, nosniff).
 */
import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { isIP } from "node:net";

export const CSP = "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'";

export function isLoopback(host: string): boolean {
  if (host === "localhost") return true;
  const h = host.replace(/^\[|\]$/g, "");
  if (isIP(h) === 4) return h.split(".")[0] === "127";
  if (isIP(h) === 6) {
    // canonical spelling: [::1], or [::ffff:7fxx:xxxx] for IPv4-mapped 127.0.0.0/8
    let canon: string;
    try {
      canon = new URL(`http://[${h}]/`).hostname;
    } catch {
      return false; // zone ids (fe80::1%eth0) and other forms URL rejects are never loopback
    }
    return canon === "[::1]" || /^\[::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}\]$/.test(canon);
  }
  return false;
}

/** The Host header must name a loopback host (blocks DNS-rebinding pages from reaching the screen). */
export function hostHeaderOk(value: string | undefined | null): boolean {
  if (!value) return false;
  let host: string;
  if (value.startsWith("[")) host = value.slice(1).split("]", 1)[0]!; // [::1]:8765
  else host = value.split(":").length === 2 ? value.slice(0, value.lastIndexOf(":")) : value;
  return isLoopback(host);
}

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a, "utf8");
  const y = Buffer.from(b, "utf8");
  return x.length === y.length && timingSafeEqual(x, y);
}

export function send(res: ServerResponse, status: number, body: string, contentType = "text/html; charset=utf-8", extra: Record<string, string> = {}): void {
  const data = Buffer.from(body, "utf8");
  res.writeHead(status, {
    "Content-Type": contentType,
    "Content-Length": String(data.length),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": CSP,
    ...extra,
  });
  res.end(data);
}

/** URL-encoded form body, or null when it is missing or larger than `maxBytes`. */
export async function readForm(req: IncomingMessage, maxBytes: number): Promise<URLSearchParams | null> {
  const length = Number(req.headers["content-length"] ?? 0);
  if (!Number.isInteger(length) || length <= 0 || length > maxBytes) return null;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > maxBytes) return null;
    chunks.push(chunk as Buffer);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
}
