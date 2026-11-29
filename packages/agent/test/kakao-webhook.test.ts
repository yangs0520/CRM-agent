/**
 * The KakaoTalk receive path up to the inbox: settings (kakao/config.ts), the webhook server (kakao/webhook-server.ts:
 * secret first - header or ?token= - then type, size, JSON and shape; text/plain replies; nothing personal in its log)
 * and KakaoRepository (storage/kakao.ts: one row per body, the same bytes again are a no-op). Synthetic data only.
 */
import type { Server } from "node:http";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_KAKAO_WEBHOOK_MAX_BYTES, DEFAULT_KAKAO_WEBHOOK_PORT, KAKAO_WEBHOOK_PATH, kakaoWebhookConfigFromEnv, type KakaoWebhookConfig } from "../src/kakao/config.js";
import { checkKakaoSecret, kakaoEventKey, makeKakaoWebhookServer, startKakaoWebhookServer, type KakaoInboxWriter } from "../src/kakao/webhook-server.js";
import { KakaoRepository } from "../src/storage/kakao.js";
import type { Db } from "../src/storage/index.js";
import { ConfigError, Secret } from "../src/whatsapp/config.js";
import { openTestDb, resetTestDb } from "./helpers/db.js";
import { call } from "./helpers/wa.js";

const SECRET = "kakao-webhook-secret-0001-000000000000-not-real";
const OTHER = "kakao-webhook-secret-0002-000000000000-not-real";
const config = (over: Partial<KakaoWebhookConfig> = {}): KakaoWebhookConfig => ({ secret: new Secret(SECRET), port: 0, maxBytes: 1_048_576, ...over });
/** A synthetic event in no particular dealer's format: the receiver stores any JSON object. */
const event = (text = "소렌토 2020 재고 있나요", id = "evt-0001"): Record<string, unknown> => ({
  id,
  type: "message",
  personType: "user",
  user_key: "test-user-key-0001-not-real",
  text,
});
const json = (v: unknown): Buffer => Buffer.from(JSON.stringify(v), "utf8");

function post(server: Server, body: unknown, opts: { secret?: string | null; token?: string | null; headers?: Record<string, string>; raw?: Buffer; path?: string } = {}) {
  const headers: Record<string, string> = { "Content-Type": "application/json", ...(opts.headers ?? {}) };
  const secret = opts.secret === undefined ? (opts.token ? null : SECRET) : opts.secret;
  if (secret !== null) headers["X-Kakao-Webhook-Secret"] = secret;
  const path = (opts.path ?? KAKAO_WEBHOOK_PATH) + (opts.token ? `?token=${opts.token}` : "");
  return call(server, "POST", path, { body: opts.raw ?? json(body), headers });
}

describe("KakaoTalk configuration", () => {
  it("reads the secret, the port and the size limit", () => {
    const cfg = kakaoWebhookConfigFromEnv({ KAKAO_WEBHOOK_SECRET: SECRET });
    expect(cfg.secret.reveal()).toBe(SECRET);
    expect(cfg.port).toBe(DEFAULT_KAKAO_WEBHOOK_PORT);
    expect(cfg.port).toBe(8795);
    expect(cfg.maxBytes).toBe(DEFAULT_KAKAO_WEBHOOK_MAX_BYTES);
    expect(kakaoWebhookConfigFromEnv({ KAKAO_WEBHOOK_SECRET: SECRET, KAKAO_WEBHOOK_PORT: "9001", KAKAO_WEBHOOK_MAX_BYTES: "2048" })).toMatchObject({ port: 9001, maxBytes: 2048 });
  });

  it("refuses a missing or weak secret without showing it", () => {
    expect(() => kakaoWebhookConfigFromEnv({})).toThrow(ConfigError);
    for (const bad of ["short", "has space ".repeat(5), "x".repeat(257), "한글".repeat(20)]) {
      let message = "";
      try {
        kakaoWebhookConfigFromEnv({ KAKAO_WEBHOOK_SECRET: bad });
      } catch (err) {
        expect(err).toBeInstanceOf(ConfigError);
        message = (err as Error).message;
      }
      expect(message).toContain("KAKAO_WEBHOOK_SECRET");
      expect(message).not.toContain(bad);
    }
  });

  it("checks the secret in exactly one place", () => {
    const s = new Secret(SECRET);
    expect(checkKakaoSecret([SECRET], [], s)).toBe("ok");
    expect(checkKakaoSecret(undefined, [SECRET], s)).toBe("ok");
    expect(checkKakaoSecret(undefined, [], s)).toBe("missing");
    expect(checkKakaoSecret([], [], s)).toBe("missing");
    expect(checkKakaoSecret([OTHER], [], s)).toBe("mismatch");
    expect(checkKakaoSecret(undefined, [OTHER], s)).toBe("mismatch");
    expect(checkKakaoSecret([SECRET], [SECRET], s)).toBe("malformed");
    expect(checkKakaoSecret([SECRET, SECRET], [], s)).toBe("malformed");
    expect(checkKakaoSecret(["short"], [], s)).toBe("malformed");
    expect(checkKakaoSecret([SECRET + " "], [], s)).toBe("malformed");
  });
});

describe("KakaoTalk webhook server", () => {
  let server: Server;
  let lines: string[];
  let stored: Array<{ key: string; raw: Buffer }>;
  let fail: Error | null;
  const inbox: KakaoInboxWriter = {
    async insertKakaoInbox(key, raw) {
      if (fail) throw fail;
      if (stored.some((s) => s.key === key)) return { id: null, inserted: false };
      stored.push({ key, raw });
      return { id: String(stored.length), inserted: true };
    },
  };

  beforeEach(async () => {
    lines = [];
    stored = [];
    fail = null;
    server = await startKakaoWebhookServer(config(), inbox, { log: (l) => lines.push(l) });
  });
  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("binds to loopback only", () => {
    expect(() => makeKakaoWebhookServer(config(), inbox, { host: "0.0.0.0" })).toThrow(/loopback/u);
  });

  it("stores a JSON event sent with the secret header", async () => {
    const body = event();
    const r = await post(server, body);
    expect(r.status).toBe(200);
    expect(r.text).toBe("ok");
    expect(r.headers["content-type"]).toBe("text/plain; charset=utf-8");
    expect(stored).toHaveLength(1);
    expect(stored[0]!.key).toBe(kakaoEventKey(json(body)));
    expect(JSON.parse(stored[0]!.raw.toString("utf8"))).toEqual(body);
  });

  it("stores a JSON event sent with ?token=", async () => {
    const r = await post(server, event(), { token: SECRET });
    expect(r.status).toBe(200);
    expect(stored).toHaveLength(1);
  });

  it("treats the same bytes again as a duplicate and other bytes as a new event", async () => {
    await post(server, event());
    const again = await post(server, event());
    expect(again.status).toBe(200);
    expect(stored).toHaveLength(1);
    expect(lines.at(-1)).toContain("duplicate");
    await post(server, event("사진 보내 주세요", "evt-0002"));
    expect(stored).toHaveLength(2);
  });

  it("refuses a missing, wrong, doubled or malformed secret before reading anything", async () => {
    expect((await post(server, event(), { secret: null })).status).toBe(401);
    expect((await post(server, event(), { secret: OTHER })).status).toBe(401);
    expect((await post(server, event(), { secret: null, token: OTHER })).status).toBe(401);
    expect((await post(server, event(), { secret: SECRET, token: SECRET })).status).toBe(401);
    expect((await post(server, event(), { secret: "short" })).status).toBe(401);
    // no content type and not JSON: still 401, the secret comes first
    expect((await call(server, "POST", KAKAO_WEBHOOK_PATH, { body: Buffer.from("x") })).status).toBe(401);
    expect(stored).toHaveLength(0);
    expect(lines.map((l) => /secret=(\w+)/u.exec(l)?.[1])).toEqual(["missing", "mismatch", "mismatch", "malformed", "malformed", "missing"]);
  });

  it("answers 404 for other paths and 405 for other methods", async () => {
    expect((await post(server, event(), { path: "/webhooks/kakao/x" })).status).toBe(404);
    expect((await post(server, event(), { path: "/" })).status).toBe(404);
    const get = await call(server, "GET", KAKAO_WEBHOOK_PATH, { headers: { "X-Kakao-Webhook-Secret": SECRET } });
    expect(get.status).toBe(405);
    expect(get.headers.allow).toBe("POST");
    expect(stored).toHaveLength(0);
  });

  it("checks the content type, the size and the JSON", async () => {
    expect((await post(server, event(), { headers: { "Content-Type": "text/plain" } })).status).toBe(415);
    expect((await post(server, null, { raw: Buffer.from("{not json") })).status).toBe(400);
    expect((await post(server, event(), { headers: { "Content-Length": "abc" } })).status).toBe(400);
    for (const notObject of [[event()], "text", 7, null]) {
      const r = await post(server, notObject);
      expect(r.status).toBe(200);
      expect(r.text).toBe("ignored");
    }
    expect(stored).toHaveLength(0);
  });

  it("refuses a body over the limit, declared or not", async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    server = await startKakaoWebhookServer(config({ maxBytes: 1024 }), inbox, { log: (l) => lines.push(l) });
    const big = json(event("가".repeat(2000)));
    expect((await post(server, null, { raw: big })).status).toBe(413);
    const chunked = await call(server, "POST", KAKAO_WEBHOOK_PATH, {
      chunks: [big.subarray(0, 600), big.subarray(600)],
      headers: { "Content-Type": "application/json", "X-Kakao-Webhook-Secret": SECRET, "Transfer-Encoding": "chunked" },
    });
    expect([413, 0]).toContain(chunked.status);
    expect(stored).toHaveLength(0);
  });

  it("answers 503 when the database fails, so the sender delivers again", async () => {
    fail = Object.assign(new Error("connection refused: password=hunter2"), { name: "DatabaseError" });
    const r = await post(server, event());
    expect(r.status).toBe(503);
    expect(lines.at(-1)).toContain("db_error=DatabaseError");
    expect(lines.at(-1)).not.toContain("hunter2");
    fail = null;
    expect((await post(server, event())).status).toBe(200);
    expect(stored).toHaveLength(1);
  });

  it("logs nothing personal and never the secret", async () => {
    await post(server, event("내 카톡 아이디 kimdealer77"));
    await post(server, event(), { token: SECRET, secret: null });
    await post(server, event(), { secret: OTHER });
    const all = lines.join("\n");
    for (const hidden of [SECRET, OTHER, "kimdealer77", "test-user-key", "소렌토", "token="]) expect(all).not.toContain(hidden);
    expect(lines[0]).toMatch(/^kakao-webhook POST 200 bytes=\d+ inbox=1 ms=\d+$/u);
  });
});

describe("KakaoTalk inbox", () => {
  let db: Db;
  let repo: KakaoRepository;
  beforeAll(async () => {
    db = await openTestDb();
    repo = new KakaoRepository(db);
  });
  beforeEach(async () => {
    await resetTestDb(db);
  });
  afterAll(async () => {
    await db.close();
  });

  it("keeps one row per body", async () => {
    const raw = json(event());
    const first = await repo.insertKakaoInbox(kakaoEventKey(raw), raw);
    expect(first).toEqual({ id: "1", inserted: true });
    expect(await repo.insertKakaoInbox(kakaoEventKey(raw), raw)).toEqual({ id: null, inserted: false });
    const other = json(event("다른 글", "evt-0002"));
    expect((await repo.insertKakaoInbox(kakaoEventKey(other), other)).inserted).toBe(true);
    const { rows } = await db.query<{ n: number; pending: number }>(
      "SELECT count(*)::int AS n, count(*) FILTER (WHERE processed_at IS NULL AND parked_at IS NULL AND attempts = 0)::int AS pending FROM crm_kakao_inbox",
    );
    expect(rows[0]).toEqual({ n: 2, pending: 2 });
    const { rows: kept } = await db.query<{ raw: Buffer }>("SELECT raw FROM crm_kakao_inbox WHERE id = 1");
    expect(Buffer.from(kept[0]!.raw).equals(raw)).toBe(true);
  });

  it("refuses a key that is not a SHA-256", async () => {
    await expect(repo.insertKakaoInbox("evt-0001", json(event()))).rejects.toThrow(RangeError);
    await expect(repo.insertKakaoInbox("A".repeat(64), json(event()))).rejects.toThrow(RangeError);
  });

  it("stores through the real server", async () => {
    const server = await startKakaoWebhookServer(config(), repo, { log: () => undefined });
    try {
      expect((await post(server, event())).text).toBe("ok");
      expect((await post(server, event())).text).toBe("ok");
      const { rows } = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM crm_kakao_inbox");
      expect(rows[0]!.n).toBe(1);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
