/**
 * A local stand-in for the GCS JSON API (the calls the bucket bridge and the Apps Script make) and the GCE metadata
 * token endpoint, on 127.0.0.1. Objects live in memory; every request must carry the current bearer token.
 *
 *   GET    /storage/v1/b/<bucket>/o?prefix=..             list
 *   GET    /storage/v1/b/<bucket>/o/<name>?alt=media      read
 *   POST   /upload/storage/v1/b/<bucket>/o?uploadType=media&name=..[&ifGenerationMatch=..]   write
 *   DELETE /storage/v1/b/<bucket>/o/<name>                delete
 *   GET    /token                                         metadata token (header Metadata-Flavor: Google)
 */
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export interface MockObject {
  body: Buffer;
  generation: number;
  timeCreated: string;
  contentType: string;
}

export interface GcsMock {
  server: Server;
  base: string;
  tokenUrl: string;
  bucket: string;
  objects: Map<string, MockObject>;
  /** Every request as "METHOD path" (query string left out) - no headers, no bodies. */
  calls: string[];
  tokenFetches: number;
  /** The token the mock hands out and accepts; change it to make the client's cached token stale (401). */
  token: string;
  /** Statuses to answer the next storage requests with, in order (e.g. [503] for one failure). */
  failNext: number[];
  put(name: string, value: unknown, at?: string): void;
  /** Store raw bytes (the AAA bucket's jsonl.gz files). */
  putBytes(name: string, body: Buffer, contentType?: string): void;
  json(name: string): unknown;
  writes(name: string): number;
  close(): Promise<void>;
}

const read = (req: IncomingMessage): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });

export async function startGcsMock(bucket = "g9-crm-data-test"): Promise<GcsMock> {
  let generation = 1000;
  let clock = Date.parse("2026-10-11T00:00:00Z");
  const writeCount = new Map<string, number>();
  const mock = {
    objects: new Map<string, MockObject>(),
    calls: [] as string[],
    tokenFetches: 0,
    token: "tok-1",
    failNext: [] as number[],
  } as GcsMock;
  const store = (name: string, body: Buffer, contentType: string, at?: string) => {
    generation += 1;
    clock += 1000;
    mock.objects.set(name, { body, generation, timeCreated: at ?? new Date(clock).toISOString(), contentType });
    writeCount.set(name, (writeCount.get(name) ?? 0) + 1);
  };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    mock.calls.push(`${req.method} ${url.pathname}`);
    const send = (status: number, body: unknown, type = "application/json") => {
      const buf = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === "string" ? body : JSON.stringify(body));
      res.writeHead(status, { "Content-Type": type, "Content-Length": buf.length });
      res.end(buf);
    };
    if (url.pathname === "/token") {
      if (req.headers["metadata-flavor"] !== "Google") return send(403, { error: "missing Metadata-Flavor" });
      mock.tokenFetches += 1;
      return send(200, { access_token: mock.token, expires_in: 3599, token_type: "Bearer" });
    }
    if (req.headers.authorization !== `Bearer ${mock.token}`) return send(401, { error: { code: 401, message: "Invalid Credentials" } });
    const failing = mock.failNext.shift();
    if (failing) return send(failing, { error: { code: failing } });
    const list = `/storage/v1/b/${bucket}/o`;
    const upload = `/upload/storage/v1/b/${bucket}/o`;
    if (req.method === "GET" && url.pathname === list) {
      const prefix = url.searchParams.get("prefix") ?? "";
      const items = [...mock.objects.entries()]
        .filter(([n]) => n.startsWith(prefix))
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([name, o]) => ({ name, size: String(o.body.length), generation: String(o.generation), timeCreated: o.timeCreated, updated: o.timeCreated }));
      return send(200, items.length ? { items } : {});
    }
    if (url.pathname.startsWith(`${list}/`)) {
      const name = decodeURIComponent(url.pathname.slice(list.length + 1));
      const o = mock.objects.get(name);
      if (req.method === "GET" && url.searchParams.get("alt") === "media") return o ? send(200, o.body, o.contentType) : send(404, { error: { code: 404 } });
      if (req.method === "DELETE") {
        if (!o) return send(404, { error: { code: 404 } });
        mock.objects.delete(name);
        res.writeHead(204).end();
        return;
      }
    }
    if (req.method === "POST" && url.pathname === upload && url.searchParams.get("uploadType") === "media") {
      const name = url.searchParams.get("name") ?? "";
      const body = await read(req);
      const match = url.searchParams.get("ifGenerationMatch");
      const existing = mock.objects.get(name);
      if (match !== null && (match === "0" ? existing !== undefined : String(existing?.generation) !== match)) return send(412, { error: { code: 412 } });
      store(name, body, String(req.headers["content-type"] ?? "application/octet-stream"));
      const o = mock.objects.get(name)!;
      return send(200, { name, bucket, generation: String(o.generation), size: String(o.body.length) });
    }
    send(404, { error: { code: 404, message: "no such route" } });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  return Object.assign(mock, {
    server,
    bucket,
    base: `http://127.0.0.1:${port}`,
    tokenUrl: `http://127.0.0.1:${port}/token`,
    put: (name: string, value: unknown, at?: string) => store(name, Buffer.from(typeof value === "string" ? value : JSON.stringify(value)), "application/json", at),
    putBytes: (name: string, body: Buffer, contentType = "application/gzip") => store(name, body, contentType),
    json: (name: string) => {
      const o = mock.objects.get(name);
      return o ? JSON.parse(o.body.toString("utf8")) : null;
    },
    writes: (name: string) => writeCount.get(name) ?? 0,
    close: () => new Promise<void>((r) => server.close(() => r())),
  });
}
