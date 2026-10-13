/**
 * A loopback stand-in for the Meta Graph API (whatsapp/graph.ts): routes are "METHOD /path" without the version prefix,
 * every request is recorded (method, path, query, headers, body) so tests can check what was sent - and that nothing
 * secret went anywhere else.
 */
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export interface GraphRequest {
  method: string;
  /** Path without the /vNN.0 prefix, e.g. "/123456/subscribed_apps". */
  path: string;
  version: string;
  query: URLSearchParams;
  headers: IncomingMessage["headers"];
  body: string;
}

export type GraphReply = { status?: number; json?: unknown; text?: string; delayMs?: number };
export type GraphHandler = (req: GraphRequest) => GraphReply | Promise<GraphReply>;

export interface GraphMock {
  base: string;
  requests: GraphRequest[];
  /** Replace or add a route ("GET /oauth/access_token"). */
  on(route: string, handler: GraphHandler | GraphReply): void;
  close(): Promise<void>;
}

export async function startGraphMock(routes: Record<string, GraphHandler | GraphReply> = {}): Promise<GraphMock> {
  const table = new Map<string, GraphHandler>();
  const on = (route: string, h: GraphHandler | GraphReply) => table.set(route, typeof h === "function" ? h : () => h);
  for (const [k, v] of Object.entries(routes)) on(k, v);
  const requests: GraphRequest[] = [];
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", async () => {
      const url = new URL(req.url ?? "/", "http://graph.invalid");
      const m = /^\/(v[0-9]{2}\.0)(\/.*)$/u.exec(url.pathname);
      const r: GraphRequest = {
        method: req.method ?? "GET",
        path: m ? m[2]! : url.pathname,
        version: m ? m[1]! : "",
        query: url.searchParams,
        headers: req.headers,
        body: Buffer.concat(chunks).toString("utf8"),
      };
      requests.push(r);
      const h = table.get(`${r.method} ${r.path}`);
      const reply: GraphReply = h ? await h(r) : { status: 404, json: { error: { message: `no route ${r.method} ${r.path}`, code: 803 } } };
      if (reply.delayMs) await new Promise((ok) => setTimeout(ok, reply.delayMs));
      const text = reply.text ?? JSON.stringify(reply.json ?? {});
      res.writeHead(reply.status ?? 200, { "Content-Type": reply.text !== undefined ? "text/plain" : "application/json", "Content-Length": Buffer.byteLength(text) });
      res.end(text);
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", () => ok()));
  const { port } = server.address() as AddressInfo;
  return {
    base: `http://127.0.0.1:${port}`,
    requests,
    on,
    close: () => new Promise<void>((ok) => { server.closeAllConnections(); server.close(() => ok()); }),
  };
}
