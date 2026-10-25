/**
 * X5 over HTTP (x5/client.ts) against node:http mocks: a GCE metadata server that issues ID tokens (audience
 * g9-aaa-x5, format=full) and an AAA X5 server that checks the bearer token and answers POST /x5/lots. Happy path,
 * token cache and refresh, 401 / 403, 5xx retry, timeout, network failure, schema violations, missing keys, chunks
 * of 500, `crm x5-check`, and X5 inside the MQ dry run (the auction date; a failing X5 does not fail the search).
 * Synthetic data only.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { LotLookupRequest, SearchRequest, type LotLookupItem } from "@crm/contracts";
import { encodeF32 } from "@crm/encoding";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { main } from "../src/cli.js";
import { MqBackend } from "../src/cloud/mq-backend.js";
import { AmqpSearchClient } from "../src/mq/client.js";
import { ReleaseAwareEmbedder, ReleaseTracker } from "../src/mq/release.js";
import { RuleBasedInquiryParser } from "../src/parser/rules.js";
import { HttpLotSource, jwtExpiry, metadataIdTokenProvider, runX5Check, X5_PROBE_KEY, x5BaseUrl, X5ConfigError, X5Error, x5FromEnv } from "../src/x5/client.js";
import { FakeBroker } from "./helpers/fake-amqp.js";
import { HttpThumbSource } from "../src/x5/thumbs.js";
import { FIXTURE_RELEASE, fixtureWorld } from "./helpers/v6-fixtures.js";
import { Customer } from "@crm/contracts";

const REL = FIXTURE_RELEASE.release_id;
const SA = "g9-crm-vm@g9test.iam.gserviceaccount.com";

/** A made-up JWT (unsigned - the CRM never verifies it; AAA does). */
const jwt = (claims: Record<string, unknown>) =>
  [{ alg: "RS256", typ: "JWT" }, claims, "sig"].map((p, i) => (i === 2 ? Buffer.from("synthetic-signature").toString("base64url") : Buffer.from(JSON.stringify(p)).toString("base64url"))).join(".");

interface Mocks {
  meta: Server;
  x5: Server;
  metaUrl: string;
  x5Url: string;
  issued: string[];
  metaCalls: Array<{ url: string; flavor: string | undefined }>;
  x5Calls: Array<{ auth: string | undefined; body: LotLookupRequest }>;
  /** Queue of forced answers for the next X5 calls ("401" | "403" | "500" | "slow" | "drop" | a body to send). */
  next: Array<string | Record<string, unknown>>;
  lots: Map<string, LotLookupItem>;
  exp: number;
}

const listen = (s: Server) => new Promise<number>((r) => s.listen(0, "127.0.0.1", () => r((s.address() as AddressInfo).port)));
const readBody = (req: IncomingMessage) => new Promise<string>((r) => {
  let b = "";
  req.on("data", (c) => (b += c));
  req.on("end", () => r(b));
});

let m: Mocks;

beforeEach(async () => {
  const world = fixtureWorld();
  const lots = new Map(
    world.lots.slice(0, 6).map((l): [string, LotLookupItem] => [
      l.lot_key,
      { lot_key: l.lot_key, release_id: l.release_id, vector: l.vector ? { dim: 576, encoding: "f32le-base64", data: encodeF32(l.vector) } : null, blocks_present: ["V", "C", "O", "T", "N", "S"], path: l.path, price: l.price, listing: l.listing },
    ]),
  );
  m = { metaUrl: "", x5Url: "", issued: [], metaCalls: [], x5Calls: [], next: [], lots, exp: Math.floor(Date.now() / 1000) + 3600 } as unknown as Mocks;
  m.meta = createServer((req, res) => {
    m.metaCalls.push({ url: req.url!, flavor: req.headers["metadata-flavor"] as string | undefined });
    const u = new URL(req.url!, "http://x");
    if (u.pathname !== "/identity" || req.headers["metadata-flavor"] !== "Google" || u.searchParams.get("audience") !== "g9-aaa-x5" || u.searchParams.get("format") !== "full") {
      res.writeHead(400).end();
      return;
    }
    const t = jwt({ iss: "https://accounts.google.com", aud: "g9-aaa-x5", email: SA, email_verified: true, exp: m.exp, n: m.issued.length });
    m.issued.push(t);
    res.writeHead(200, { "content-type": "text/plain" }).end(t);
  });
  m.x5 = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const body = await readBody(req);
    const auth = req.headers.authorization;
    let parsed: LotLookupRequest;
    try {
      parsed = LotLookupRequest.parse(JSON.parse(body));
    } catch {
      res.writeHead(400).end();
      return;
    }
    m.x5Calls.push({ auth, body: parsed });
    const forced = m.next.shift();
    if (forced === "drop") return void req.socket.destroy();
    if (forced === "slow") return void setTimeout(() => res.writeHead(200).end("{}"), 400);
    if (forced === "401" || forced === "403" || forced === "500") return void res.writeHead(Number(forced)).end();
    // the AAA check: a bearer token this metadata server issued, the newest one only
    if (req.method !== "POST" || req.url !== "/x5/lots" || auth !== `Bearer ${m.issued.at(-1)}`) return void res.writeHead(401).end();
    const items = parsed.lot_keys.flatMap((k) => (m.lots.has(k) ? [m.lots.get(k)!] : []));
    const answer = forced && typeof forced === "object" ? forced : { release_id: parsed.release_id, items, missing: parsed.lot_keys.filter((k) => !m.lots.has(k)) };
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(answer));
  });
  m.metaUrl = `http://127.0.0.1:${await listen(m.meta)}/identity`;
  m.x5Url = `http://127.0.0.1:${await listen(m.x5)}`;
});

afterEach(async () => {
  await new Promise((r) => m.meta.close(r));
  await new Promise((r) => m.x5.close(r));
});

const source = (opts: { timeoutMs?: number; now?: () => number } = {}) =>
  new HttpLotSource({ baseUrl: m.x5Url, tokens: metadataIdTokenProvider({ url: m.metaUrl, ...(opts.now ? { now: opts.now } : {}) }), timeoutMs: opts.timeoutMs ?? 1_000, retryDelayMs: 5 });

describe("X5 over HTTP", () => {
  it("looks lots up with a metadata ID token: vectors decoded bit for bit, missing keys absent", async () => {
    const s = source();
    const keys = [...m.lots.keys()];
    const got = await s.getLots(REL, [keys[0]!, "missing|lot", keys[1]!, keys[0]!]);
    expect(got.map((l) => l.lot_key)).toEqual([keys[0], keys[1]]);
    const want = fixtureWorld().lots.find((l) => l.lot_key === keys[0])!;
    expect(got[0]!.vector).toBeInstanceOf(Float32Array);
    expect([...got[0]!.vector!]).toEqual([...want.vector!]);
    expect(got[0]).toMatchObject({ release_id: REL, path: want.path, price: want.price, listing: want.listing });
    expect(m.x5Calls).toHaveLength(1);
    expect(m.x5Calls[0]!.body).toEqual({ release_id: REL, lot_keys: [keys[0], "missing|lot", keys[1]], include: { vector: true, nodes: true, price: true } });
    expect(m.x5Calls[0]!.auth).toBe(`Bearer ${m.issued[0]}`);
    expect(m.metaCalls).toEqual([{ url: "/identity?audience=g9-aaa-x5&format=full", flavor: "Google" }]);
    expect(s.lastOkAt).not.toBeNull();
  });

  it("caches the token until 5 minutes before it expires, then fetches a new one", async () => {
    let now = Date.now();
    const s = source({ now: () => now });
    const k = [...m.lots.keys()][0]!;
    await s.getLots(REL, [k]);
    await s.getLots(REL, [k]);
    expect(m.issued).toHaveLength(1);
    now = m.exp * 1000 - 4 * 60_000;
    await s.getLots(REL, [k]);
    expect(m.issued).toHaveLength(2);
    expect(jwtExpiry(m.issued[1]!)).toBe(m.exp);
  });

  it("401: a fresh token and one retry; 401 again → AUTH; 403 → FORBIDDEN without retry", async () => {
    const s = source();
    const k = [...m.lots.keys()][0]!;
    m.next = ["401"];
    expect((await s.getLots(REL, [k])).length).toBe(1);
    expect(m.issued).toHaveLength(2);
    m.next = ["401", "401"];
    const e = await s.getLots(REL, [k]).catch((x) => x);
    expect(e).toMatchObject({ name: "X5Error", kind: "AUTH", status: 401 });
    expect(e.message).not.toContain(m.issued[0]!.slice(0, 20));
    const before = m.x5Calls.length;
    m.next = ["403"];
    expect(await s.getLots(REL, [k]).catch((x) => x)).toMatchObject({ kind: "FORBIDDEN", status: 403 });
    expect(m.x5Calls.length - before).toBe(1);
    expect(s.lastError).toContain("HTTP 403");
  });

  it("retries a 5xx once; two 5xx → HTTP error; a timeout is not retried", async () => {
    const s = source({ timeoutMs: 150 });
    const k = [...m.lots.keys()][0]!;
    m.next = ["500"];
    expect(await s.getLots(REL, [k])).toHaveLength(1);
    m.next = ["500", "500"];
    expect(await s.getLots(REL, [k]).catch((x) => x)).toMatchObject({ kind: "HTTP", status: 500 });
    const before = m.x5Calls.length;
    m.next = ["slow"];
    const t = await s.getLots(REL, [k]).catch((x) => x);
    expect(t).toMatchObject({ kind: "TIMEOUT" });
    expect(t.message).toBe("X5 가 0.2초 안에 답하지 않았습니다");
    expect(m.x5Calls.length - before).toBe(1);
  });

  it("a dropped connection is retried once, then NETWORK; a dead metadata server is TOKEN", async () => {
    const s = source();
    const k = [...m.lots.keys()][0]!;
    m.next = ["drop"];
    expect(await s.getLots(REL, [k])).toHaveLength(1);
    m.next = ["drop", "drop"];
    expect(await s.getLots(REL, [k]).catch((x) => x)).toMatchObject({ kind: "NETWORK" });
    const dead = new HttpLotSource({ baseUrl: m.x5Url, tokens: metadataIdTokenProvider({ url: "http://127.0.0.1:9/identity" }), retryDelayMs: 1 });
    const e = await dead.getLots(REL, [k]).catch((x) => x);
    expect(e).toBeInstanceOf(X5Error);
    expect(e.kind).toBe("TOKEN");
  });

  it("refuses replies that break the contract", async () => {
    const s = source();
    const [k1, k2] = [...m.lots.keys()];
    const item = m.lots.get(k1!)!;
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ release_id: REL, items: [] }, "missing"],
      [{ release_id: "vr-other", items: [], missing: [] }, "release"],
      [{ release_id: REL, items: [{ ...m.lots.get(k2!)! }], missing: [] }, "요청하지 않은"],
      [{ release_id: REL, items: [{ ...item, vector: { dim: 576, encoding: "f32le-base64", data: encodeF32(new Float32Array(10)) } }], missing: [] }, "576"],
      [{ release_id: REL, items: [{ ...item, listing: { year: "2020" } }], missing: [] }, "items.0.listing"],
    ];
    for (const [body, why] of cases) {
      m.next = [body];
      const e = await s.getLots(REL, [k1!]).catch((x) => x);
      expect(e, why).toMatchObject({ kind: "SCHEMA" });
      expect(e.message, why).toContain(why);
    }
  });

  it("splits more than 500 keys into several requests", async () => {
    const s = source();
    const keys = [...m.lots.keys(), ...Array.from({ length: 600 }, (_, i) => `none|${i}`)];
    const got = await s.getLots(REL, keys);
    expect(got).toHaveLength(m.lots.size);
    expect(m.x5Calls.map((c) => c.body.lot_keys.length)).toEqual([500, keys.length - 500]);
    expect(m.issued).toHaveLength(1);
  });

  it("checks CRM_X5_URL: VPC-internal http only, no path or credentials", () => {
    expect(x5BaseUrl("http://g9-collector.asia-northeast3-a.c.g9test.internal:8095")).toBe("http://g9-collector.asia-northeast3-a.c.g9test.internal:8095");
    expect(x5BaseUrl("http://10.178.0.5:8095/")).toBe("http://10.178.0.5:8095");
    for (const bad of ["http://203.0.113.5:8095", "http://x.example.com:8095", "http://a:b@10.0.0.1:8095", "http://10.0.0.1:8095/x5/lots", "ftp://10.0.0.1"]) expect(() => x5BaseUrl(bad), bad).toThrow(X5ConfigError);
    expect(x5FromEnv({})).toBeNull();
    expect(() => x5FromEnv({ CRM_X5_URL: "http://10.0.0.1:8095", CRM_GCE_IDENTITY_URL: "http://203.0.113.1/identity" })).toThrow(X5ConfigError);
    expect(x5FromEnv({ CRM_X5_URL: "http://10.0.0.1:8095" })!.source.url).toBe("http://10.0.0.1:8095/x5/lots");
  });

  it("crm x5-check: reachable (probe key missing), found lots, and errors", async () => {
    const out: string[] = [];
    const err: string[] = [];
    const log = console.log;
    const error = console.error;
    console.log = (...a: unknown[]) => void out.push(a.join(" "));
    console.error = (...a: unknown[]) => void err.push(a.join(" "));
    try {
      const env = { CRM_X5_URL: m.x5Url, CRM_GCE_IDENTITY_URL: m.metaUrl, CRM_RELEASE_ID: REL };
      expect(await main(["x5-check"], env)).toBe(0);
      expect(out[0]).toBe(`X5 ${m.x5Url}/x5/lots · release ${REL} · ID 토큰 대상 g9-aaa-x5`);
      expect(out[1]).toMatch(/^X5 가 \d+ ms 에 답했습니다 — 찾음 0 · 없음 1 \(시험 키 — 없음이 정상\)$/);
      expect(m.x5Calls.at(-1)!.body.lot_keys).toEqual([X5_PROBE_KEY]);
      const k = [...m.lots.keys()][0]!;
      expect(await main(["x5-check", k], env)).toBe(0);
      expect(out.at(-1)).toMatch(new RegExp(`^  ${k.replace(/[|.]/g, "\\$&")} · \\d{4} \\S+ .* · 벡터 576 · 경로 있음 · 가격 `));
      m.next = ["403"];
      expect(await main(["x5-check"], env)).toBe(1);
      expect(out.at(-1)).toContain("HTTP 403");
      expect(await main(["x5-check"], {})).toBe(2);
      expect(err.join("\n")).toContain("CRM_X5_URL 이 없습니다");
      expect(await main(["x5-check"], { CRM_X5_URL: "http://203.0.113.9:8095" })).toBe(2);
      expect(out.concat(err).join("\n")).not.toContain(m.issued[0]!);
    } finally {
      console.log = log;
      console.error = error;
    }
    expect((await runX5Check(source(), { release: REL, keys: [] })).ok).toBe(true);
  });

  it("feeds the MQ dry run: X5 dates the hits, and a failing X5 does not fail the search", async () => {
    const world = fixtureWorld();
    // X5 serves every fixture lot
    m.lots = new Map(world.lots.map((l) => [l.lot_key, { lot_key: l.lot_key, release_id: l.release_id, vector: l.vector ? { dim: 576 as const, encoding: "f32le-base64" as const, data: encodeF32(l.vector) } : null, blocks_present: ["T"], path: l.path, price: l.price, listing: { ...l.listing, auction_date: "2026-10-09" } }]));
    const broker = new FakeBroker();
    broker.serve(broker.workerQueue(REL), async (req) => ["search.text.response.v1", await world.search.search(SearchRequest.parse(req))]);
    const tracker = new ReleaseTracker(REL);
    const client = new AmqpSearchClient({ connector: broker.connector, tracker, timeoutMs: 1_000, log: () => {} });
    await client.connect();
    const lots = source();
    const logs: string[] = [];
    const backend = new MqBackend({ client, embedder: new ReleaseAwareEmbedder(world.embedder, tracker), tLabel: "T", lots, log: (l) => logs.push(l) });
    const q = new RuleBasedInquiryParser().parse("싼타페 디젤 2019년식", "C1", { now: "2026-10-11T03:00:00Z", currency: "KRW" });
    const customer = Customer.parse({ customer_id: "C1", name: "Test", language: "ko", channel: "whatsapp" });
    const run = await backend.run(q, customer, "2026-10-11T03:00:00Z", {});
    expect(run.run.results.length).toBeGreaterThan(0);
    expect(run.x5_error).toBeNull();
    expect([...run.lots.values()].every((l) => l.listing.auction_date === "2026-10-09")).toBe(true);
    expect(m.x5Calls.at(-1)!.body.lot_keys.sort()).toEqual(run.run.results.map((r) => r.lot_key).sort());
    m.next = ["403"];
    const run2 = await backend.run(q, customer, "2026-10-11T03:00:00Z", {});
    expect(run2.run.results.length).toBe(run.run.results.length);
    expect(run2.x5_error).toContain("HTTP 403");
    expect(run2.lots.size).toBe(0);
    expect(logs).toContain("x5 lookup failed error=X5Error");
    expect(backend.status()).toMatchObject({ x5: true, consecutive_failures: 0 });
    await client.close();
  });
});

// ------------------------------------------------------------------ kit 0.12.4: the collector's thumbnails

/** A tiny synthetic JPEG (SOI, an APP0 marker, filler, EOI) - no real photo. */
const jpeg = (n = 64, fill = 7) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(n, fill), Buffer.from([0xff, 0xd9])]);

describe("X5 thumbnails (kit 0.12.4, GET /x5/thumbs · /x5/thumb)", () => {
  const LOT = "kcar|E1001|V1|1|0001";
  const KOLON = "kolon|R1396|01|A|0001";
  const OLD = "glovis|E1130|분당|B|0042";
  let ts: Server;
  let tsUrl = "";
  /** Each call: path, the lot key and photo number the stand-in received, the bearer header. */
  let calls: Array<{ path: string; lot: string | null; seq: string | null; auth: string | undefined }>;
  /** Forced answers for the next calls: a status ("401" …), "drop", "slow", or a raw answer. */
  let next: Array<string | { status: number; type?: string; body: Buffer | string; length?: boolean }>;
  /** Photos by lot: the numbers in the thumbs store (and of extracted originals), and why the others are missing. */
  const store = new Map<string, { seqs: number[]; extracted?: number[]; reasons: Record<number, string> }>();

  beforeEach(async () => {
    calls = [];
    next = [];
    store.clear();
    store.set(LOT, { seqs: [1, 2, 3], reasons: { 4: "expired", 5: "pending", 6: "no_such_photo", 8: "unreadable" } });
    store.set(KOLON, { seqs: [7], reasons: {} });
    // a lot whose kept copies are gone (D+2) but two photos were extracted; its venue code is not ASCII
    store.set(OLD, { seqs: [], extracted: [9, 3], reasons: {} });
    ts = createServer((req, res) => {
      const u = new URL(req.url!, "http://x");
      const lot = u.searchParams.get("lot_key");
      calls.push({ path: u.pathname, lot, seq: u.searchParams.get("seq"), auth: req.headers.authorization });
      const forced = next.shift();
      if (forced === "drop") return void req.socket.destroy();
      if (forced === "slow") return void setTimeout(() => res.writeHead(200, { "content-type": "image/jpeg" }).end(jpeg()), 400);
      if (typeof forced === "string") return void res.writeHead(Number(forced)).end();
      if (forced) {
        res.writeHead(forced.status, { "content-type": forced.type ?? "application/json", ...(forced.length === false ? {} : { "content-length": Buffer.byteLength(forced.body) }) });
        return void res.end(forced.body);
      }
      if (req.method !== "GET" || req.headers.authorization !== `Bearer ${m.issued.at(-1)}`) return void res.writeHead(401).end();
      const json = (status: number, body: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
      const known = lot ? store.get(lot) : undefined;
      // the collector's v7.12.18 shapes (docs/AAA_X5_THUMB.md)
      if (u.pathname === "/x5/thumbs") return known ? json(200, { lot_key: lot, photos: 24, thumbs: known.seqs, extracted: known.extracted ?? [] }) : json(404, { error: "not_found", reason: "unknown_lot" });
      if (u.pathname === "/x5/thumb") {
        const seq = Number(u.searchParams.get("seq"));
        if (!Number.isInteger(seq) || seq < 1 || seq > 999) return json(400, { error: "bad_request" });
        if (!known) return json(404, { error: "not_found", reason: "unknown_lot" });
        if (known.seqs.includes(seq) || known.extracted?.includes(seq)) return void res.writeHead(200, { "content-type": "image/jpeg", "cache-control": "no-store" }).end(jpeg(64, seq));
        const reason = known.reasons[seq] ?? "no_such_photo";
        return json(404, { error: "not_found", reason, photos: 24, ...(reason === "expired" || reason === "pending" || reason === "unreadable" ? { reextract: { type: "photos.extract", lot_key: lot, seqs: [seq] } } : {}) });
      }
      json(404, { error: "no such route" });
    });
    tsUrl = `http://127.0.0.1:${await listen(ts)}`;
  });
  afterEach(async () => {
    await new Promise((r) => ts.close(r));
  });

  const thumbs = (o: { timeoutMs?: number } = {}) =>
    new HttpThumbSource({ baseUrl: tsUrl, tokens: metadataIdTokenProvider({ url: m.metaUrl }), timeoutMs: o.timeoutMs ?? 1_000, retryDelayMs: 5, busyDelayMs: 5 });

  it("lists a lot's photo numbers and fetches a thumbnail with the VM's ID token; the lot key goes in the query only", async () => {
    const s = thumbs();
    expect(await s.list(LOT)).toEqual({ ok: true, seqs: [1, 2, 3], photos: 24, where: "thumbs", kept: 3, extracted: 0 });
    // the kept copies gone: the extracted originals are what /x5/thumb serves (in number order)
    expect(await s.list(OLD)).toEqual({ ok: true, seqs: [3, 9], photos: 24, where: "photos", kept: 0, extracted: 2 });
    expect(await s.list("glovis|E1135|01|A|0101")).toEqual({ ok: false, kind: "unknown_lot" });
    const one = await s.photo(LOT, 2);
    expect(one).toEqual({ ok: true, bytes: jpeg(64, 2) });
    expect(await s.photo(KOLON, 7)).toEqual({ ok: true, bytes: jpeg(64, 7) });
    expect(await s.photo(OLD, 9)).toEqual({ ok: true, bytes: jpeg(64, 9) });
    expect(calls.map((c) => [c.path, c.lot, c.seq])).toEqual([
      ["/x5/thumbs", LOT, null],
      ["/x5/thumbs", OLD, null],
      ["/x5/thumbs", "glovis|E1135|01|A|0101", null],
      ["/x5/thumb", LOT, "2"],
      ["/x5/thumb", KOLON, "7"],
      ["/x5/thumb", OLD, "9"],
    ]);
    expect(new Set(calls.map((c) => c.auth))).toEqual(new Set([`Bearer ${m.issued[0]}`]));
    expect(m.metaCalls).toEqual([{ url: "/identity?audience=g9-aaa-x5&format=full", flavor: "Google" }]);
  });

  it("kit 0.12.4 review: a lot key with an empty venue or lane (glovis|1136|1100||0101 - an 오토벨 lot without a lane badge) goes to X5 like any other, in the query only", async () => {
    const GL = "glovis|1136|1100||0101";
    const KC = "kcar|X5T1136|ANSEONG||7";
    store.set(GL, { seqs: [1, 2], reasons: {} });
    store.set(KC, { seqs: [], extracted: [5], reasons: {} });
    const s = thumbs();
    expect(await s.list(GL)).toEqual({ ok: true, seqs: [1, 2], photos: 24, where: "thumbs", kept: 2, extracted: 0 });
    expect(await s.photo(GL, 2)).toEqual({ ok: true, bytes: jpeg(64, 2) });
    expect(await s.list(KC)).toEqual({ ok: true, seqs: [5], photos: 24, where: "photos", kept: 0, extracted: 1 });
    expect(await s.photo(KC, 5)).toEqual({ ok: true, bytes: jpeg(64, 5) });
    expect(calls.map((c) => [c.path, c.lot, c.seq])).toEqual([
      ["/x5/thumbs", GL, null],
      ["/x5/thumb", GL, "2"],
      ["/x5/thumbs", KC, null],
      ["/x5/thumb", KC, "5"],
    ]);
    // an empty source, event or entry is still not a lot key: refused before anything is sent
    expect(await s.list("glovis||1100||0101")).toEqual({ ok: false, kind: "bad" });
    expect(await s.photo("glovis|1136|1100||", 1)).toEqual({ ok: false, kind: "bad" });
    expect(calls).toHaveLength(4);
  });

  it("404 says why (expired · pending · no_such_photo · unknown_lot); a 404 of another shape and any 404 of /x5/thumbs is a collector without thumbnails; 400 is bad", async () => {
    const s = thumbs();
    expect(await s.photo(LOT, 4)).toEqual({ ok: false, kind: "expired" });
    expect(await s.photo(LOT, 5)).toEqual({ ok: false, kind: "pending" });
    expect(await s.photo(LOT, 6)).toEqual({ ok: false, kind: "no_such_photo" });
    expect(await s.photo("glovis|E1135|01|A|0101", 1)).toEqual({ ok: false, kind: "unknown_lot" });
    expect(await s.photo(LOT, 8)).toEqual({ ok: false, kind: "unreadable" });
    // an older collector: no such route (or a page that is not JSON); v7.12.17 answers /x5/thumb with a plain not_found
    next = [
      { status: 404, body: JSON.stringify({ error: "no such route" }) },
      { status: 404, type: "text/html", body: "<h1>Not Found</h1>" },
      { status: 404, body: "{}" },
      { status: 404, body: JSON.stringify({ error: "not_found" }) },
    ];
    expect([await s.photo(LOT, 1), await s.list(LOT)]).toEqual([{ ok: false, kind: "not_supported" }, { ok: false, kind: "not_supported" }]);
    expect(await s.list(LOT)).toEqual({ ok: false, kind: "not_supported" });
    expect(await s.photo(LOT, 1)).toEqual({ ok: false, kind: "not_supported" });
    next = [{ status: 400, body: JSON.stringify({ error: "bad_request" }) }];
    expect(await s.photo(LOT, 1)).toEqual({ ok: false, kind: "bad" });
    // a lot key or a number the contract does not allow is never sent
    const before = calls.length;
    expect(await s.photo("kcar|E1|V1|1", 1)).toEqual({ ok: false, kind: "bad" });
    expect(await s.photo(LOT, 0)).toEqual({ ok: false, kind: "bad" });
    expect(await s.photo(LOT, 1000)).toEqual({ ok: false, kind: "bad" });
    expect(await s.list("kcar E1 V1 1 1")).toEqual({ ok: false, kind: "bad" });
    expect(calls.length).toBe(before);
  });

  it("takes only image/jpeg starting FF D8 FF and at most 600 KB (counted as it streams); a list answer of the wrong lot or shape is bad", async () => {
    const s = thumbs();
    next = [
      { status: 200, type: "image/png", body: jpeg() },
      { status: 200, type: "image/jpeg", body: Buffer.from("GIF89a-not-a-jpeg") },
      { status: 200, type: "image/jpeg", body: jpeg(700 * 1024) },
      { status: 200, type: "image/jpeg", body: jpeg(700 * 1024), length: false },
      { status: 200, type: "image/jpeg; charset=binary", body: jpeg(590 * 1024), length: false },
    ];
    expect(await s.photo(LOT, 1)).toEqual({ ok: false, kind: "bad" });
    expect(await s.photo(LOT, 1)).toEqual({ ok: false, kind: "bad" });
    expect(await s.photo(LOT, 1)).toEqual({ ok: false, kind: "bad" });
    expect(await s.photo(LOT, 1)).toEqual({ ok: false, kind: "bad" });
    const big = await s.photo(LOT, 1);
    expect(big.ok && big.bytes.length).toBe(590 * 1024 + 6);
    next = [
      { status: 200, body: JSON.stringify({ lot_key: KOLON, photos: 1, thumbs: [1], extracted: [] }) },
      { status: 200, body: JSON.stringify({ lot_key: LOT, thumbs: "1" }) },
      { status: 200, body: JSON.stringify({ lot_key: LOT, thumbs: [0] }) },
      { status: 200, body: "not json" },
      { status: 200, body: JSON.stringify({ lot_key: LOT, thumbs: [], extracted: [1, 1000] }) },
      { status: 200, body: JSON.stringify({ lot_key: LOT, thumbs: [2, 1, 2], extracted: [3, 2], photos: -1, where: "elsewhere" }) },
      { status: 200, body: JSON.stringify({ lot_key: LOT }) },
    ];
    for (let i = 0; i < 5; i++) expect(await s.list(LOT), String(i)).toEqual({ ok: false, kind: "bad" });
    // kit 0.12.8: how many are kept and extracted, each number once (a search hit's photo reference)
    expect(await s.list(LOT)).toEqual({ ok: true, seqs: [1, 2, 3], photos: null, where: "thumbs", kept: 2, extracted: 2 });
    expect(await s.list(LOT)).toEqual({ ok: true, seqs: [], photos: null, where: null, kept: 0, extracted: 0 });
  });

  it("401: one fresh token and one retry (then auth); 403 forbidden at once; 429 waited for up to three times (then busy); a 5xx or a dropped connection once more (then network); a timeout is network; no ID token from the metadata server is network, not auth", async () => {
    const s = thumbs({ timeoutMs: 200 });
    next = ["401"];
    expect((await s.photo(LOT, 1)).ok).toBe(true);
    expect(m.issued).toHaveLength(2);
    next = ["401", "401"];
    expect(await s.photo(LOT, 1)).toEqual({ ok: false, kind: "auth" });
    let n = calls.length;
    next = ["403"];
    expect(await s.photo(LOT, 1)).toEqual({ ok: false, kind: "forbidden" });
    expect(calls.length - n).toBe(1);
    n = calls.length;
    next = ["429", "429", "429"];
    expect((await s.photo(LOT, 1)).ok).toBe(true);
    expect(calls.length - n).toBe(4);
    next = ["429", "429", "429", "429"];
    expect(await s.list(LOT)).toEqual({ ok: false, kind: "busy" });
    next = ["503"];
    expect((await s.photo(LOT, 1)).ok).toBe(true);
    next = ["500", "502"];
    expect(await s.photo(LOT, 1)).toEqual({ ok: false, kind: "network" });
    next = ["drop"];
    expect((await s.photo(LOT, 1)).ok).toBe(true);
    next = ["drop", "drop"];
    expect(await s.list(LOT)).toEqual({ ok: false, kind: "network" });
    next = ["slow"];
    expect(await s.photo(LOT, 1)).toEqual({ ok: false, kind: "network" });
    // no ID token from the metadata server (kit 0.12.4 review): out of reach for now - "network", counted toward the
    // fetcher's run of network failures - not "auth", which fails the job as X5 refusing this VM; nothing sent
    n = calls.length;
    const noToken = new HttpThumbSource({ baseUrl: tsUrl, tokens: metadataIdTokenProvider({ url: `${m.metaUrl}-missing` }), timeoutMs: 500, retryDelayMs: 5 });
    expect(await noToken.photo(LOT, 1)).toEqual({ ok: false, kind: "network" });
    expect(await noToken.list(LOT)).toEqual({ ok: false, kind: "network" });
    expect(calls.length).toBe(n);
  });

  it("CRM_X5_URL gives the thumbnails too: the same address, timeout and ID tokens as the lot lookup", async () => {
    const x5 = x5FromEnv({ CRM_X5_URL: tsUrl, CRM_GCE_IDENTITY_URL: m.metaUrl, CRM_X5_TIMEOUT_SECONDS: "2" })!;
    expect(x5.thumbs).toBeInstanceOf(HttpThumbSource);
    expect(await x5.thumbs.list(LOT)).toMatchObject({ ok: true, seqs: [1, 2, 3] });
    expect((await x5.thumbs.photo(LOT, 3)).ok).toBe(true);
    expect(m.issued).toHaveLength(1);
    expect(x5FromEnv({})).toBeNull();
  });
});
