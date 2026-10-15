/**
 * A loopback stand-in for the Telegram Bot API (telegram/bot-api.ts): POST /bot<token>/<method> and the file download
 * GET /file/bot<token>/<path>. Every request is recorded with the token taken out of the path and kept apart, so tests
 * can check that the token went nowhere but the path. Routes are the method name ("getMe") or "file:<path>"; replies
 * follow the Bot API: {ok: true, result} or {ok: false, error_code, description, parameters: {retry_after}}.
 * With `token` set, a request carrying another token gets 401 Unauthorized, as Telegram answers.
 */
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export interface TgApiRequest {
  /** The HTTP method (POST for the Bot API, GET for downloads). */
  http: string;
  /** The Bot API method ("getMe") or "file:<path>". */
  route: string;
  /** The token as it appeared in the path - kept apart from everything else recorded. */
  token: string;
  headers: IncomingMessage["headers"];
  body: string;
  /** The parsed JSON body (null when there was none or it was not JSON). */
  json: unknown;
}

export interface TgApiReply {
  status?: number;
  json?: unknown;
  text?: string;
  /** A file's bytes (application/octet-stream). */
  bytes?: Buffer;
  /** Send without Content-Length, in 64 KiB chunks. */
  noLength?: boolean;
  delayMs?: number;
  /** Close the connection without an answer (a request lost on the way: fetch throws). */
  drop?: boolean;
}
export type TgApiHandler = (req: TgApiRequest) => TgApiReply | Promise<TgApiReply>;

export interface TgApiMock {
  base: string;
  requests: TgApiRequest[];
  /** Replace or add a route ("getMe", "file:photos/file_1.jpg"). */
  on(route: string, handler: TgApiHandler | TgApiReply): void;
  close(): Promise<void>;
}

/** {ok: true, result} */
export const ok = (result: unknown): TgApiReply => ({ json: { ok: true, result } });
/** {ok: false, error_code, description[, parameters.retry_after]} with the same HTTP status. */
export const fail = (code: number, description: string, retryAfter?: number): TgApiReply => ({
  status: code,
  json: { ok: false, error_code: code, description, ...(retryAfter !== undefined ? { parameters: { retry_after: retryAfter } } : {}) },
});

export async function startTgApiMock(opts: { token?: string; routes?: Record<string, TgApiHandler | TgApiReply> } = {}): Promise<TgApiMock> {
  const table = new Map<string, TgApiHandler>();
  const on = (route: string, h: TgApiHandler | TgApiReply) => table.set(route, typeof h === "function" ? h : () => h);
  for (const [k, v] of Object.entries(opts.routes ?? {})) on(k, v);
  const requests: TgApiRequest[] = [];
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", async () => {
      const url = new URL(req.url ?? "/", "http://telegram.invalid");
      const m = /^\/(file\/)?bot([^/]+)\/(.+)$/u.exec(url.pathname);
      const body = Buffer.concat(chunks).toString("utf8");
      let parsed: unknown = null;
      try {
        parsed = body ? JSON.parse(body) : null;
      } catch {
        parsed = null;
      }
      const r: TgApiRequest = {
        http: req.method ?? "GET",
        route: m ? (m[1] ? `file:${m[3]}` : m[3]!) : url.pathname,
        token: m ? decodeURIComponent(m[2]!) : "",
        headers: req.headers,
        body,
        json: parsed,
      };
      requests.push(r);
      const h = table.get(r.route);
      const reply: TgApiReply =
        !m ? fail(404, "Not Found")
        : opts.token !== undefined && r.token !== opts.token ? fail(401, "Unauthorized")
        : h ? await h(r)
        : fail(404, "Not Found");
      if (reply.delayMs) await new Promise((done) => setTimeout(done, reply.delayMs));
      if (reply.drop) {
        req.socket.destroy();
        return;
      }
      const data = reply.bytes ?? Buffer.from(reply.text ?? JSON.stringify(reply.json ?? {}), "utf8");
      const type = reply.bytes ? "application/octet-stream" : reply.text !== undefined ? "text/plain" : "application/json";
      if (reply.noLength) {
        res.writeHead(reply.status ?? 200, { "Content-Type": type });
        for (let i = 0; i < data.length; i += 64 * 1024) res.write(data.subarray(i, i + 64 * 1024));
        res.end();
        return;
      }
      res.writeHead(reply.status ?? 200, { "Content-Type": type, "Content-Length": data.length });
      res.end(data);
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", () => done()));
  const { port } = server.address() as AddressInfo;
  return {
    base: `http://127.0.0.1:${port}`,
    requests,
    on,
    close: () =>
      new Promise<void>((done) => {
        server.closeAllConnections();
        server.close(() => done());
      }),
  };
}
