/**
 * A minimal Google Cloud Storage client over the JSON API (fetch only, no SDK) for the bucket bridge
 * (cloud/bridge.ts): list, read text or bytes, write JSON, delete; and for the Telegram worker, write bytes (attachments,
 * kit 0.9.0). On the CRM VM the access token comes from the GCE metadata server (the VM's dedicated service account;
 * IAM limits it to the CRM bucket and, when AAA_NORM_BUCKET is set at install, to reading norm/ of the AUTO AUCTION
 * ANALYSIS bucket - cloud/aaa-norm.ts).
 *
 * Tokens never appear in errors or logs; errors carry the operation, the HTTP status and the object name
 * (object names are request ids, state file names, AAA norm/ file names and Telegram's opaque file_unique_id - no
 * personal data).
 */

export const GCS_API_BASE = "https://storage.googleapis.com";
export const GCE_METADATA_TOKEN_URL = "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token";

/** Bucket names as GCS accepts them (3-63 characters, lower case, digits, dot, dash, underscore). */
export const BUCKET_RE = /^[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]$/;

export class GcsError extends Error {
  override name = "GcsError";
  constructor(
    message: string,
    /** HTTP status; 0 = no response (network error or timeout). */
    readonly status: number,
  ) {
    super(message);
  }
}

export interface TokenProvider {
  token(): Promise<string>;
  /** Forget the cached token (after a 401). */
  invalidate(): void;
}

export interface MetadataTokenOptions {
  url?: string;
  fetch?: typeof fetch;
  now?: () => number;
  timeoutMs?: number;
}

/**
 * Access tokens of the VM's service account from the GCE metadata server, cached until 60 s before they expire.
 * Concurrent callers share one request.
 */
export function metadataTokenProvider(opts: MetadataTokenOptions = {}): TokenProvider & { fetches(): number } {
  const url = opts.url ?? GCE_METADATA_TOKEN_URL;
  const doFetch = opts.fetch ?? fetch;
  const now = opts.now ?? Date.now;
  let cached: { token: string; until: number } | null = null;
  let inflight: Promise<string> | null = null;
  let count = 0;
  const load = async (): Promise<string> => {
    count += 1;
    let res: Response;
    try {
      res = await doFetch(url, { headers: { "Metadata-Flavor": "Google" }, signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000) });
    } catch (err) {
      throw new GcsError(`metadata token: no response (${(err as Error).name})`, 0);
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw new GcsError(`metadata token: HTTP ${res.status}`, res.status);
    }
    const body = (await res.json().catch(() => null)) as { access_token?: unknown; expires_in?: unknown } | null;
    const token = typeof body?.access_token === "string" ? body.access_token : "";
    const expiresIn = typeof body?.expires_in === "number" ? body.expires_in : Number(body?.expires_in);
    if (!token || !Number.isFinite(expiresIn)) throw new GcsError("metadata token: unexpected response", res.status);
    cached = { token, until: now() + (expiresIn - 60) * 1000 };
    return token;
  };
  return {
    async token() {
      if (cached && now() < cached.until) return cached.token;
      inflight ??= load().finally(() => {
        inflight = null;
      });
      return inflight;
    },
    invalidate() {
      cached = null;
    },
    fetches: () => count,
  };
}

export interface GcsObject {
  name: string;
  size: number;
  generation: string;
  /** ISO time the object (this generation) was created. */
  time_created: string;
  updated: string;
}

export interface GcsOptions {
  bucket: string;
  tokens: TokenProvider;
  /** JSON API base (default https://storage.googleapis.com); tests point it at a local mock. */
  apiBase?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
  /** Waits between attempts on 429 / 5xx / network errors (default 0.5 s, 1.5 s: three attempts). */
  retryDelaysMs?: readonly number[];
}

/** The read-only slice the AAA norm/ backend uses (cloud/aaa-norm.ts): list under norm/ and read. */
export interface ReadOnlyStore {
  list(prefix: string): Promise<GcsObject[]>;
  getBytes(name: string): Promise<Uint8Array | null>;
}

/** The slice the Telegram worker uses to store attachments (telegram/inbound.ts; tests may substitute it). */
export interface BlobStore {
  putBytes(name: string, bytes: Uint8Array, contentType: string, opts?: { ifGenerationMatch?: number | string }): Promise<{ generation: string } | null>;
  /** Kit 0.12.11 (screen copies, optional): a copy in the way or past its days is deleted; earlier images are read back. */
  delete?(name: string): Promise<boolean>;
  getBytes?(name: string): Promise<Uint8Array | null>;
}

/** The slice of the client the bridge uses (tests may substitute it). */
export interface ObjectStore {
  list(prefix: string): Promise<GcsObject[]>;
  getText(name: string): Promise<string | null>;
  putJson(name: string, value: unknown, opts?: { ifGenerationMatch?: number | string }): Promise<{ generation: string } | null>;
  delete(name: string): Promise<boolean>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const retryable = (status: number) => status === 0 || status === 408 || status === 429 || status >= 500;

export class GcsClient implements ObjectStore, BlobStore {
  readonly bucket: string;
  private readonly base: string;
  private readonly doFetch: typeof fetch;

  constructor(private readonly opts: GcsOptions) {
    if (!BUCKET_RE.test(opts.bucket)) throw new RangeError(`invalid bucket name ${JSON.stringify(opts.bucket)}`);
    this.bucket = opts.bucket;
    this.base = (opts.apiBase ?? GCS_API_BASE).replace(/\/+$/u, "");
    this.doFetch = opts.fetch ?? fetch;
  }

  private objectsUrl(upload = false): string {
    return `${this.base}${upload ? "/upload" : ""}/storage/v1/b/${encodeURIComponent(this.bucket)}/o`;
  }

  /** One request with retries (429, 5xx, network) and one token refresh on 401. `ok` lists the statuses the caller handles. */
  private async request(op: string, name: string, url: string, init: RequestInit, ok: readonly number[] = []): Promise<Response> {
    const delays = this.opts.retryDelaysMs ?? [500, 1500];
    let refreshed = false;
    for (let attempt = 0; ; attempt += 1) {
      const token = await this.opts.tokens.token();
      let res: Response | null = null;
      let status = 0;
      try {
        res = await this.doFetch(url, { ...init, headers: { ...(init.headers as Record<string, string> | undefined), Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(this.opts.timeoutMs ?? 30_000) });
        status = res.status;
      } catch {
        status = 0;
      }
      if (res && (res.ok || ok.includes(status))) return res;
      await res?.body?.cancel().catch(() => {});
      if (status === 401 && !refreshed) {
        refreshed = true;
        this.opts.tokens.invalidate();
        continue;
      }
      if (retryable(status) && attempt < delays.length) {
        await sleep(delays[attempt]!);
        continue;
      }
      throw new GcsError(`GCS ${op} ${name}: ${status ? `HTTP ${status}` : "no response"}`, status);
    }
  }

  /** Every object under `prefix` (all pages), in the API's order (by name). */
  async list(prefix: string): Promise<GcsObject[]> {
    const out: GcsObject[] = [];
    let pageToken: string | null = null;
    do {
      const q = new URLSearchParams({ prefix, fields: "items(name,size,generation,timeCreated,updated),nextPageToken", maxResults: "1000" });
      if (pageToken) q.set("pageToken", pageToken);
      const res = await this.request("list", prefix, `${this.objectsUrl()}?${q}`, { method: "GET" });
      const body = (await res.json()) as { items?: Array<Record<string, unknown>>; nextPageToken?: string };
      for (const it of body.items ?? []) {
        out.push({ name: String(it.name), size: Number(it.size ?? 0), generation: String(it.generation ?? ""), time_created: String(it.timeCreated ?? ""), updated: String(it.updated ?? "") });
      }
      pageToken = body.nextPageToken ?? null;
    } while (pageToken);
    return out;
  }

  /** The object's content as UTF-8 text; null when it does not exist. */
  async getText(name: string): Promise<string | null> {
    const res = await this.request("get", name, `${this.objectsUrl()}/${encodeURIComponent(name)}?alt=media`, { method: "GET" }, [404]);
    if (res.status === 404) {
      await res.body?.cancel().catch(() => {});
      return null;
    }
    return res.text();
  }

  /** The object's content as bytes (the AAA bucket's gzipped JSONL); null when it does not exist. */
  async getBytes(name: string): Promise<Uint8Array | null> {
    const res = await this.request("get", name, `${this.objectsUrl()}/${encodeURIComponent(name)}?alt=media`, { method: "GET" }, [404]);
    if (res.status === 404) {
      await res.body?.cancel().catch(() => {});
      return null;
    }
    return new Uint8Array(await res.arrayBuffer());
  }

  /**
   * Write `value` as a JSON object. `ifGenerationMatch: 0` creates it only when absent; on a failed precondition
   * (412) the result is null and nothing was written.
   */
  async putJson(name: string, value: unknown, opts: { ifGenerationMatch?: number | string } = {}): Promise<{ generation: string } | null> {
    const q = new URLSearchParams({ uploadType: "media", name });
    if (opts.ifGenerationMatch !== undefined) q.set("ifGenerationMatch", String(opts.ifGenerationMatch));
    const res = await this.request("put", name, `${this.objectsUrl(true)}?${q}`, { method: "POST", headers: { "Content-Type": "application/json; charset=utf-8" }, body: JSON.stringify(value) }, [412]);
    if (res.status === 412) {
      await res.body?.cancel().catch(() => {});
      return null;
    }
    const body = (await res.json().catch(() => ({}))) as { generation?: unknown };
    return { generation: String(body.generation ?? "") };
  }

  /**
   * Write raw bytes with their content type (`type/subtype`, parameters allowed). `ifGenerationMatch: 0` creates the
   * object only when absent; on a failed precondition (412) the result is null and nothing was written.
   */
  async putBytes(name: string, bytes: Uint8Array, contentType: string, opts: { ifGenerationMatch?: number | string } = {}): Promise<{ generation: string } | null> {
    if (!/^[a-z0-9][a-z0-9!#$&^_.+-]{0,63}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,127}(?:; ?[a-z0-9_-]{1,32}=[a-z0-9_.-]{1,64})?$/iu.test(contentType)) {
      throw new RangeError("putBytes: content type is not type/subtype");
    }
    const q = new URLSearchParams({ uploadType: "media", name });
    if (opts.ifGenerationMatch !== undefined) q.set("ifGenerationMatch", String(opts.ifGenerationMatch));
    const res = await this.request("put", name, `${this.objectsUrl(true)}?${q}`, { method: "POST", headers: { "Content-Type": contentType }, body: bytes }, [412]);
    if (res.status === 412) {
      await res.body?.cancel().catch(() => {});
      return null;
    }
    const body = (await res.json().catch(() => ({}))) as { generation?: unknown };
    return { generation: String(body.generation ?? "") };
  }

  /** Delete the object; false when it did not exist. */
  async delete(name: string): Promise<boolean> {
    const res = await this.request("delete", name, `${this.objectsUrl()}/${encodeURIComponent(name)}`, { method: "DELETE" }, [404]);
    await res.body?.cancel().catch(() => {});
    return res.status !== 404;
  }
}
