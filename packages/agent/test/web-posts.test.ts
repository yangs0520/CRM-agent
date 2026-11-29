/**
 * The web release hand-off (PRD §3 D26, transfer X6): the shared request signature (contract test vectors), the client
 * of the web functions against a loopback double that verifies every signature with the contract algorithm, the pass
 * (audience by WhatsApp marketing consent, dispatches, accepted / skipped reports, retries, final answers, the web-key
 * approval mode), the consent re-check of a dispatch without an inquiry, the approval screens and `crm web-posts`.
 * Synthetic customers (+1555010xxxx numbers) and invented posts only; test secrets only.
 */
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { approvalContext, renderApprovals, webReleaseNotes, APPROVAL_PATHS } from "../src/admin/approvals.js";
import { main } from "../src/cli.js";
import { buildCloudState } from "../src/cloud/bridge.js";
import { CrmRepository, MessageRepository, migrate, openPglite, WebPostRepository, type Db, type DispatchRow } from "../src/storage/index.js";
import { BUYER_AD_WITHDRAWN, ConsentWithdrawnError, DispatchApprovals, type Decider } from "../src/v6/approvals.js";
import { WebClientError, webFunctionsBase, WebFunctionsClient } from "../src/web/client.js";
import { handoffLine, runWebPostsLoop, webDispatchId, webKeyApprover, WebPostHandoff, webPostLanguage, webPostText, type HandoffOptions } from "../src/web/handoff.js";
import { signWebRequest, verifyWebRequest } from "../src/web/signature.js";
import { ConfigError, Secret } from "../src/whatsapp/config.js";
import { openTestDb, resetTestDb } from "./helpers/db.js";
import { startWebMock, type WebMock } from "./helpers/web-mock.js";

const SECRET = "test-crm-webhook-secret-0123456789abcdef-not-real";
const NOW = new Date("2026-10-11T03:00:00.000Z");
const SITE = "g9-promo";
const RELEASE = "rel-20261011-1";

let db: Db;
let web: WebMock;

beforeAll(async () => {
  db = await openTestDb();
});
beforeEach(async () => {
  await resetTestDb(db);
  web = await startWebMock({ secret: SECRET });
});
afterEach(async () => web.close());
afterAll(async () => db?.close());

const client = (over: { secret?: string; base?: string } = {}) =>
  new WebFunctionsClient({ baseUrl: over.base ?? web.base, secret: new Secret(over.secret ?? SECRET), retryDelaysMs: [1, 1] });
const handoff = (opts: Partial<HandoffOptions> = {}) => new WebPostHandoff(db, { client: client(), siteId: SITE, approval: "crm", maxRecipients: 200, now: () => NOW, ...opts });
const crm = () => new CrmRepository(db);
const messages = () => new MessageRepository(db);

let evidence = 0;
/** A synthetic customer: +1555010xxxx unless `phone` is given (null = no number), optionally with a wa_id identity. */
async function customer(id: string, n: number, o: { lang?: string; phone?: string | null; waId?: boolean } = {}): Promise<void> {
  const phone = o.phone === undefined ? `+1555010${String(1000 + n)}` : o.phone;
  await crm().upsertCustomer({ customer_id: id, name: `Test Buyer ${n}`, channel: "whatsapp", phone, language: o.lang ?? "en" });
  if (o.waId) await messages().linkIdentity("wa_id", `1555010${String(1000 + n)}`, id, "2026-10-01T00:00:00Z");
}
async function consent(id: string, purpose: "marketing" | "all" | "service", status: "granted" | "revoked", at: string, channel = "whatsapp"): Promise<void> {
  evidence += 1;
  await messages().addConsent({ customer_id: id, channel, purpose, status, method: "test", evidence: `wamid.test-${evidence}`, recorded_by: "test", at });
}
const webDispatches = async (): Promise<DispatchRow[]> => (await crm().listDispatches()).filter((d) => d.source === "web-release");
const outboxRows = async () => (await db.query<{ payload: unknown; routing_key: string }>("SELECT payload, routing_key FROM crm_outbox ORDER BY id")).rows;

describe("request signature (contract A)", () => {
  it("reproduces the three shared test vectors and checks the window, the bytes and the format", () => {
    const t = 1_700_000_000;
    expect(signWebRequest("test-inventory-secret", "POST", "putInventoryFeed?site=g9-promo", '{"kind":"g9-inventory-feed/1"}', t)).toBe(
      "t=1700000000,v1=a9283586f145ddeb40d295beac64e159493efb8ce58191121ecbd53fa65697a9",
    );
    expect(signWebRequest("test-crm-secret", "GET", "postOutbox?site=g9-promo", "", t)).toBe("t=1700000000,v1=0c44a2e01ebd6820ea84c3cdbc1f1d6d2f599c25f6a8a74aa0a27721559af893");
    const body = '{"siteId":"g9-promo","postId":"p1","status":"accepted","recipients":2}';
    const header = signWebRequest("test-crm-secret", "post", "postResult", body, t);
    expect(header).toBe("t=1700000000,v1=a5b6ee2973ed7d8515c6900693fb4d1c302aae4d46bb004175f26e9177cdbc29");
    expect(JSON.stringify({ siteId: "g9-promo", postId: "p1", status: "accepted", recipients: 2 })).toBe(body); // the client's key order

    expect(verifyWebRequest("test-crm-secret", header, "POST", "postResult", body, t)).toEqual({ ok: true });
    expect(verifyWebRequest("test-crm-secret", header, "POST", "postResult", body, t + 300)).toEqual({ ok: true });
    expect(verifyWebRequest("test-crm-secret", header, "POST", "postResult", body, t - 301)).toEqual({ ok: false, reason: "expired" });
    expect(verifyWebRequest("test-crm-secret", header, "POST", "postResult", body.replace("2}", "3}"), t)).toEqual({ ok: false, reason: "mismatch" });
    expect(verifyWebRequest("test-crm-secret", header, "GET", "postResult", body, t)).toEqual({ ok: false, reason: "mismatch" });
    expect(verifyWebRequest("other-secret", header, "POST", "postResult", body, t)).toEqual({ ok: false, reason: "mismatch" });
    expect(verifyWebRequest("test-crm-secret", header.toUpperCase(), "POST", "postResult", body, t)).toEqual({ ok: false, reason: "malformed" });
    expect(verifyWebRequest("test-crm-secret", undefined, "POST", "postResult", body, t)).toEqual({ ok: false, reason: "missing" });
    expect(verifyWebRequest("", header, "POST", "postResult", body, t)).toEqual({ ok: false, reason: "no-secret" });
    expect(() => signWebRequest("test-crm-secret", "GET", "/postOutbox?site=g9-promo", "", t)).toThrow(/leading slash/);
  });
});

describe("web functions client", () => {
  it("takes https or a loopback http base address, without credentials, query or fragment", () => {
    expect(webFunctionsBase("https://asia-northeast3-demo-g9.cloudfunctions.net/")).toBe("https://asia-northeast3-demo-g9.cloudfunctions.net");
    expect(webFunctionsBase("http://127.0.0.1:5001/demo-g9/asia-northeast3")).toBe("http://127.0.0.1:5001/demo-g9/asia-northeast3");
    for (const bad of ["", "http://203.0.113.1/", "ftp://x.example/", "https://user:pw@x.example/", "https://x.example/?a=1", "not a url"]) {
      expect(() => webFunctionsBase(bad), bad).toThrow(ConfigError);
    }
  });

  it("reads the signed outbox under a path prefix, keeps contract posts and counts malformed ones", async () => {
    const prefixed = await startWebMock({ secret: SECRET, prefix: "/demo-g9/asia-northeast3" });
    try {
      prefixed.addPost({ id: "p1", caption: "New stock this week", imageUrl: "https://g9-promo.example/og.jpg" });
      prefixed.addPost({ id: "p2" });
      prefixed.addPost({ id: "p0", status: "accepted" }); // not waiting: not listed
      prefixed.extraOutbox = [{ id: 5 }, { id: "x1", siteId: "other-site", releaseId: "r", url: "https://a.example/", title: "t", createdAt: "2026-10-11T00:00:00Z" }, "text"];
      const out = await client({ base: prefixed.base }).fetchOutbox(SITE);
      expect(out.invalid).toBe(3);
      expect(out.posts.map((p) => [p.id, p.caption, p.imageUrl])).toEqual([
        ["p1", "New stock this week", "https://g9-promo.example/og.jpg"],
        ["p2", "", ""],
      ]);
      expect(prefixed.calls).toEqual([{ method: "GET", fn: "postOutbox", status: 200, signature: "ok" }]);
      await expect(client({ base: prefixed.base }).fetchOutbox("Bad Site")).rejects.toThrow(RangeError);
    } finally {
      await prefixed.close();
    }
  });

  it("reports results; 404 and 409 are outcomes; 5xx and dropped connections are retried; errors name the call and status only", async () => {
    web.addPost({ id: "p1" });
    const c = client();
    expect(await c.reportResult({ siteId: SITE, postId: "p1", status: "accepted", recipients: 2, note: "queued" })).toBe("ok");
    expect(web.posts.get("p1")).toMatchObject({ status: "accepted", recipients: 2, note: "queued" });
    expect(await c.reportResult({ siteId: SITE, postId: "p1", status: "accepted", recipients: 2 })).toBe("not-waiting");
    expect(await c.reportResult({ siteId: SITE, postId: "missing", status: "skipped", recipients: 0 })).toBe("not-found");
    web.failNext = [503, 0];
    expect(await c.reportResult({ siteId: SITE, postId: "p1", status: "skipped", recipients: 0 })).toBe("ok");
    expect(web.calls.slice(-3).map((x) => x.status)).toEqual([503, 0, 200]);
    web.addPost({ id: "p2" });
    web.failNext = [503, 502, 500];
    const err = await c.reportResult({ siteId: SITE, postId: "p2", status: "accepted", recipients: 1 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(WebClientError);
    expect((err as WebClientError).message).toBe("web result: HTTP 500");
    expect((err as WebClientError).status).toBe(500);
    // a wrong secret: 401, not retried
    const before = web.calls.length;
    const bad = await client({ secret: "another-test-secret-0123456789abcdef" }).fetchOutbox(SITE).catch((e: unknown) => e);
    expect((bad as WebClientError).message).toBe("web outbox: HTTP 401");
    expect(web.calls.slice(before)).toEqual([{ method: "GET", fn: "postOutbox", status: 401, signature: "mismatch" }]);
    // the note is cut to 300 characters; the secret is nowhere in what the web saw or in an error
    web.addPost({ id: "p3" });
    await c.reportResult({ siteId: SITE, postId: "p3", status: "skipped", recipients: 0, note: "x".repeat(400) });
    expect(String(web.posts.get("p3")!.note)).toHaveLength(300);
    expect(JSON.stringify(web.calls) + String(err) + String(bad)).not.toContain(SECRET);
    await expect(c.reportResult({ siteId: SITE, postId: "p3", status: "sent" as never, recipients: -1 })).rejects.toThrow(RangeError);
  });

  it("the double answers postResult in the web's order: 405, 401, 400 (bad JSON, unknown site, no post id, another status), 404 (unknown or not WhatsApp), 409", async () => {
    web.addPost({ id: "p1" });
    web.addPost({ id: "fb1", channel: "facebook" });
    const post = async (body: string, o: { method?: string; secret?: string } = {}): Promise<number> => {
      const method = o.method ?? "POST";
      const sent = method === "POST" ? body : "";
      const header = signWebRequest(o.secret ?? SECRET, method, "postResult", sent, Math.floor(Date.now() / 1000));
      const res = await fetch(`${web.base}/postResult`, { method, headers: { "x-g9-signature": header }, ...(method === "POST" ? { body } : {}) });
      await res.body?.cancel();
      return res.status;
    };
    const r = (o: Record<string, unknown> = {}) => JSON.stringify({ siteId: SITE, postId: "p1", status: "accepted", ...o });
    expect(await post("", { method: "GET" })).toBe(405);
    expect(await post(r(), { secret: "another-test-secret-0123456789abcdef" })).toBe(401);
    expect(await post("{")).toBe(400);
    for (const bad of [{ siteId: "other-site" }, { postId: " " }, { status: "queued" }, { status: "posted" }]) expect(await post(r(bad)), JSON.stringify(bad)).toBe(400);
    expect(await post(r({ postId: "missing" }))).toBe(404);
    expect(await post(r({ postId: "fb1" }))).toBe(404);
    expect(web.posts.get("p1")!.status).toBe("handoff");
    // recipients outside 0..1,000,000 is not kept; e-mail addresses and phone-number-like runs leave the note
    expect(await post(r({ recipients: 2_000_000, note: "call +1 555 010 1001 or buyer@example.com" }))).toBe(200);
    expect(web.posts.get("p1")).toMatchObject({ status: "accepted", recipients: null, note: "call [number] or [e-mail]" });
    expect(await post(r())).toBe(409);
    expect(await post(r({ status: "skipped", recipients: 0 }))).toBe(200);
    expect(await post(r({ status: "failed" }))).toBe(409);
  });
});

describe("customer text", () => {
  it("is the ad label, the sender, the page title, its address and the opt-out line - in en / fr / es / ru, else English", () => {
    const post = { title: "  G9 AUTO TRADERS\n- Korean used cars  ", url: "https://g9-promo.example/en/" };
    expect(webPostText(post, "en")).toEqual({ language: "en", body: "[Ad] G9 AUTO TRADERS\nG9 AUTO TRADERS - Korean used cars\nhttps://g9-promo.example/en/\nReply STOP to unsubscribe." });
    expect(webPostText(post, "ru-RU").body).toBe("[Реклама] G9 AUTO TRADERS\nG9 AUTO TRADERS - Korean used cars\nhttps://g9-promo.example/en/\nОтветьте STOP, чтобы отписаться.");
    expect(webPostText(post, "FR").body.split("\n")[3]).toBe("Répondez STOP pour vous désabonner.");
    expect(webPostText(post, "es").body.split("\n")[0]).toBe("[Publicidad] G9 AUTO TRADERS");
    for (const l of ["ko", "uz", "ar", "", null, undefined]) expect(webPostLanguage(l), String(l)).toBe("en");
    expect([...webPostText({ title: "t".repeat(500), url: "https://a.example/" }, "en").body.split("\n")[1]!]).toHaveLength(200);
    expect(webDispatchId(SITE, "p1", "C1")).toBe(webDispatchId(SITE, "p1", "C1"));
    expect(webDispatchId(SITE, "p1", "C1")).toMatch(/^WP-[0-9a-f]{32}$/);
    expect(webDispatchId(SITE, "p1", "C1")).not.toBe(webDispatchId(SITE, "p1", "C2"));
    expect(webKeyApprover(SITE, "r".repeat(200))).toHaveLength(80);
  });
});

describe("hand-off pass", () => {
  it("plans one dispatch per consented WhatsApp customer, reports accepted with the count, and plans nothing twice", async () => {
    await customer("C1", 1, { lang: "en", waId: true });
    await customer("C2", 2, { lang: "ru" });
    await customer("C3", 3, { lang: "fr" });
    await customer("C4", 4, { lang: "es" });
    await customer("C5", 5, { lang: "ko" });
    await consent("C1", "marketing", "granted", "2026-10-01T00:00:00Z");
    await consent("C2", "marketing", "granted", "2026-10-02T00:00:00Z");
    await consent("C3", "all", "granted", "2026-10-03T00:00:00Z");
    await consent("C4", "marketing", "granted", "2026-10-04T00:00:00Z");
    await consent("C5", "marketing", "granted", "2026-10-05T00:00:00Z");
    const post = web.addPost({ id: "p1", caption: "New stock" });
    // the result does not reach the web on the first pass (3 attempts), so the web lists the post again
    web.failNext = [null, 503, 503, 503];
    const h = handoff();
    const first = await h.runOnce();
    expect(first).toMatchObject({ fetched: 1, new_posts: 1, dispatches: 5, reported: 0, report_errors: 1, waiting: 1, outbox_error: null });
    expect(handoffLine(first)).toBe("web-posts site=g9-promo fetched=1 invalid=0 new=1 dispatches=5 approved=0 auto_rejected=0 skipped=0 reported=0 report_errors=1 final=0 waiting=1 outbox=ok");
    const row1 = (await h.posts.get(SITE, "p1"))!;
    expect(row1).toMatchObject({ state: "queued", audience_count: 5, dispatch_count: 5, report_status: "accepted", reported_at: null, report_attempts: 1, last_error: "web result: HTTP 503", final: false, approval: "crm", release_id: RELEASE, caption: "New stock" });
    const second = await h.runOnce();
    expect(second).toMatchObject({ fetched: 1, new_posts: 0, dispatches: 0, reported: 1, report_errors: 0, waiting: 1 });
    expect(web.posts.get("p1")).toMatchObject({ status: "accepted", recipients: 5 });
    expect(web.results()).toEqual([{ siteId: SITE, postId: "p1", status: "accepted", recipients: 5, note: "queued 5 WhatsApp dispatches (waiting for approval in the CRM)" }]);
    expect(await h.runOnce()).toMatchObject({ fetched: 0, new_posts: 0, reported: 0, waiting: 1 });
    expect((await h.posts.get(SITE, "p1"))!).toMatchObject({ report_attempts: 2, last_error: null, final: false });

    // one dispatch per recipient, deterministic ids, waiting for a person; nothing in the outbox
    const ds = await webDispatches();
    expect(ds.map((d) => d.dispatch_id).sort()).toEqual(["C1", "C2", "C3", "C4", "C5"].map((c) => webDispatchId(SITE, "p1", c)).sort());
    expect(ds.every((d) => d.status === "pending_approval" && d.inquiry_id === null && d.channel === "whatsapp" && d.requires_template === true)).toBe(true);
    expect(await outboxRows()).toEqual([]);
    const of = (c: string) => ds.find((d) => (d.recipient_ids as string[])[0] === c)!;
    expect(of("C1")).toMatchObject({ source: "web-release", site_id: SITE, release_id: RELEASE, post_id: "p1", url: post.url, title: post.title, language: "en", subject: `[Ad] ${post.title}`, lot_keys: [], items: [], approval: "crm" });
    expect(of("C2").subject).toBe(`[Реклама] ${post.title}`);
    expect(of("C1").body).toBe(`[Ad] G9 AUTO TRADERS\n${post.title}\n${post.url}\nReply STOP to unsubscribe.`);
    expect(of("C2").body).toBe(`[Реклама] G9 AUTO TRADERS\n${post.title}\n${post.url}\nОтветьте STOP, чтобы отписаться.`);
    expect([of("C3").language, of("C4").language, of("C5").language]).toEqual(["fr", "es", "en"]);
    // no price, no number, no name in any customer text; subject and body in the customer's language, no Hangul
    for (const d of ds) expect(String(d.body)).not.toMatch(/USD|KRW|₩|\$|\+1555|Test Buyer|FOB/);
    for (const d of ds) expect(`${String(d.subject)}\n${String(d.body)}`).not.toMatch(/\p{Script=Hangul}/u);
    // planning the same recipient again adds nothing
    await crm().recordDispatch({ ...of("C1"), dispatch_id: of("C1").dispatch_id, inquiry_id: null, channel: "whatsapp", created_at: NOW.toISOString(), body: "changed" });
    expect((await webDispatches()).length).toBe(5);
    expect((await crm().getDispatch(of("C1").dispatch_id))!.body).toBe(of("C1").body);
    // every request the web saw was signed; nothing was ever reported "sent"
    expect(web.calls.every((c) => c.signature === "ok" || c.signature === "-")).toBe(true);
    expect(web.results().map((r) => r.status)).not.toContain("sent");
  });

  it("two passes at once plan a post once and report it once", async () => {
    // PGlite runs one query at a time, so this checks the bookkeeping only; postgres-live.test.ts overlaps two passes
    // on a real server (the claim and the report lock)
    for (let n = 1; n <= 3; n++) {
      await customer(`C${n}`, n);
      await consent(`C${n}`, "marketing", "granted", "2026-10-01T00:00:00Z");
    }
    web.addPost({ id: "p1" });
    const [a, b] = await Promise.all([handoff().runOnce(), handoff().runOnce()]);
    expect(a.new_posts + b.new_posts).toBe(1);
    expect(a.dispatches + b.dispatches).toBe(3);
    expect(a.reported + b.reported).toBe(1);
    expect((await webDispatches()).length).toBe(3);
    expect(web.results()).toEqual([{ siteId: SITE, postId: "p1", status: "accepted", recipients: 3, note: "queued 3 WhatsApp dispatches (waiting for approval in the CRM)" }]);
    expect(web.calls.filter((c) => c.fn === "postResult")).toHaveLength(1);
  });

  it("the loop logs one line of counts per pass, only the error class when a pass fails, and stops at once when aborted during a pass", async () => {
    const started = Date.now();
    const lines: string[] = [];
    const stop = new AbortController();
    await runWebPostsLoop(handoff(), { intervalSeconds: 60, signal: stop.signal, log: (l) => (lines.push(l), stop.abort()) });
    expect(lines).toEqual(["web-posts site=g9-promo fetched=0 invalid=0 new=0 dispatches=0 approved=0 auto_rejected=0 skipped=0 reported=0 report_errors=0 final=0 waiting=0 outbox=ok"]);
    const broken = { fetchOutbox: async () => Promise.reject(new TypeError(`boom ${SECRET}`)), reportResult: async () => "ok" as const };
    const stop2 = new AbortController();
    await runWebPostsLoop(handoff({ client: broken }), { intervalSeconds: 60, signal: stop2.signal, log: (l) => (lines.push(l), stop2.abort()) });
    expect(lines.at(-1)).toBe("web-posts error=TypeError");
    // a stop (SIGTERM) while the outbox is read: the pass ends without planning or reporting, and the loop does not wait
    await customer("C1", 1);
    await consent("C1", "marketing", "granted", "2026-10-01T00:00:00Z");
    web.addPost({ id: "p1" });
    web.addPost({ id: "p2" });
    const real = client();
    const stop3 = new AbortController();
    const before = web.calls.length;
    const stopping = { fetchOutbox: async (site: string) => real.fetchOutbox(site).finally(() => stop3.abort()), reportResult: (r: Parameters<typeof real.reportResult>[0]) => real.reportResult(r) };
    await runWebPostsLoop(handoff({ client: stopping }), { intervalSeconds: 60, signal: stop3.signal, log: (l) => lines.push(l) });
    expect(lines.at(-1)).toContain("fetched=2 invalid=0 new=0 dispatches=0");
    expect(web.calls.slice(before).map((c) => c.fn)).toEqual(["postOutbox"]);
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it("audience: the newest marketing / all record on WhatsApp decides, a withdrawal wins a tie, a withdrawal on any channel after the grant and unreachable customers are left out", async () => {
    const at = (d: number) => `2026-10-0${d}T00:00:00Z`;
    for (let n = 1; n <= 10; n++) await customer(`C${n}`, n, n === 9 ? { phone: null } : n === 10 ? { phone: null, waId: true } : {});
    await consent("C1", "marketing", "granted", at(1)); // in
    await consent("C2", "all", "granted", at(1)); // in: all covers marketing
    await consent("C3", "marketing", "granted", at(1));
    await consent("C3", "marketing", "revoked", at(2)); // out: withdrew
    await consent("C4", "marketing", "granted", at(1));
    await consent("C4", "all", "revoked", at(2)); // out: an all withdrawal after the grant
    await consent("C5", "marketing", "granted", at(3));
    await consent("C5", "all", "revoked", at(3)); // out: the same moment - the withdrawal wins
    await consent("C6", "all", "revoked", at(1));
    await consent("C6", "marketing", "granted", at(4)); // in: opted in again after an older STOP
    await consent("C7", "marketing", "granted", at(1), "email"); // out: another channel
    await consent("C7", "marketing", "granted", at(1), "messenger");
    await consent("C8", "service", "granted", at(1)); // out: service is not marketing
    await consent("C9", "marketing", "granted", at(1)); // out: no number, no WhatsApp identity
    await consent("C10", "marketing", "granted", at(2)); // in: a wa_id without a stored number
    const audience = await new WebPostRepository(db).audience();
    expect(audience.map((m) => m.customer_id)).toEqual(["C6", "C10", "C1", "C2"]); // newest grant first
    // a withdrawal on another channel at or after the WhatsApp grant stops this ad too (a STOP on Messenger is a STOP;
    // the same moment: the withdrawal wins); an older one does not (C6 opted in on WhatsApp after it)
    await consent("C1", "all", "revoked", at(5), "email");
    await consent("C10", "marketing", "revoked", at(2), "messenger");
    await consent("C6", "all", "revoked", at(3), "messenger");
    expect((await new WebPostRepository(db).audience()).map((m) => m.customer_id)).toEqual(["C6", "C2"]);
    // a newer grant of the same purpose lifts it
    await consent("C1", "all", "granted", at(6), "email");
    expect((await new WebPostRepository(db).audience()).map((m) => m.customer_id)).toEqual(["C6", "C1", "C2"]);
    web.addPost({ id: "p1" });
    expect(await handoff().runOnce()).toMatchObject({ dispatches: 3, reported: 1 });
    expect((await webDispatches()).flatMap((d) => d.recipient_ids as string[]).sort()).toEqual(["C1", "C2", "C6"]);
  });

  it("kit 0.12.0 review (STUDIO-5): a buyer is one person - a customer linked to a buyer whose other customer withdrew from offers gets no ad, and its web-key approval is refused", async () => {
    await customer("W1", 1);
    await customer("W2", 2);
    await crm().upsertCustomer({ customer_id: "T1", name: "Test Buyer 1", channel: "telegram", created_at: "2026-10-01T00:00:00Z" });
    await consent("W1", "marketing", "granted", "2026-10-01T00:00:00Z");
    await consent("W2", "marketing", "granted", "2026-10-01T00:00:00Z");
    await db.query("INSERT INTO crm_buyer_links (customer_id, buyer_code, how, by) VALUES ('W1', 'KZ.TEST BUYER', 'manual', 'test'), ('T1', 'KZ.TEST BUYER', 'manual', 'test')");
    expect((await new WebPostRepository(db).audience()).map((m) => m.customer_id).sort()).toEqual(["W1", "W2"]);
    // the buyer's Telegram customer withdrew from everything (and wrote nothing since): no ad on its WhatsApp customer either
    await consent("T1", "all", "revoked", "2026-10-05T00:00:00Z", "telegram");
    expect((await new WebPostRepository(db).audience()).map((m) => m.customer_id)).toEqual(["W2"]);
    // a dispatch planned before the withdrawal: the web-key approval refuses it (and the pass rejects it)
    await crm().recordDispatch({ dispatch_id: "WP-old", inquiry_id: null, channel: "whatsapp", created_at: NOW.toISOString(), subject: "s", body: "b", recipient_ids: ["W1"], lot_keys: [], source: "web-release" });
    const approvals = new DispatchApprovals(crm(), () => NOW.toISOString());
    await expect(approvals.approve("WP-old", { by: webKeyApprover(SITE, RELEASE) })).rejects.toThrow(BUYER_AD_WITHDRAWN);
    expect((await crm().getDispatch("WP-old"))!.status).toBe("pending_approval");
    web.addPost({ id: "p1" });
    expect(await handoff({ approval: "web-key" }).runOnce()).toMatchObject({ dispatches: 1, approved: 1 });
    expect((await webDispatches()).filter((d) => d.dispatch_id !== "WP-old").map((d) => d.recipient_ids)).toEqual([["W2"]]);
    // offers only (marketing) count the same; a newer grant lifts it
    await consent("T1", "all", "granted", "2026-10-06T00:00:00Z", "telegram");
    expect((await new WebPostRepository(db).audience()).map((m) => m.customer_id).sort()).toEqual(["W1", "W2"]);
    await consent("T1", "marketing", "revoked", "2026-10-07T00:00:00Z", "telegram");
    expect((await new WebPostRepository(db).audience()).map((m) => m.customer_id)).toEqual(["W2"]);
  });

  it("kit 0.12.0 review (STUDIO-3): the release of a customer's 1:1 STUDIO page plans no ad - skipped as customer-page; a later release is planned as usual", async () => {
    await customer("C1", 1);
    await consent("C1", "marketing", "granted", "2026-10-01T00:00:00Z");
    await crm().upsertCustomer({ customer_id: "T1", name: "Test Buyer 1", channel: "telegram", created_at: "2026-10-01T00:00:00Z" });
    const page = (id: string, status: string, approved: string | null, expire: string | null = null) =>
      db.query(
        `INSERT INTO crm_web_drafts (request_id, site_id, reason, ref, requested_by, status, live_url, approved_at, expire_time, counts, created_at, updated_at)
         VALUES ($1, 'g9-promo', 'manual', '{"stockIds":["AB123456"]}', 'test', $2, 'https://g9-promo.web.app', $3, $4, '{"vehicles": 1, "photos": 4}', '2026-10-11T01:00:00Z', '2026-10-11T01:00:00Z')`,
        [id, status, approved, expire],
      );
    await page("a".repeat(32), "released", "2026-10-11T02:01:05Z");
    await db.query("INSERT INTO crm_web_draft_links (request_id, customer_id, created_by) VALUES ($1, 'T1', 'test')", ["a".repeat(32)]);
    // an admin / CLI release (no customer link) right after it is the promo site's own
    await page("b".repeat(32), "released", "2026-10-11T02:40:05Z");
    web.addPost({ id: "p1", createdAt: "2026-10-11T02:01:00Z" }); // the customer's page release
    web.addPost({ id: "p2", createdAt: "2026-10-11T02:40:00Z" }); // the promo release
    const h = handoff();
    expect(await h.runOnce()).toMatchObject({ new_posts: 2, dispatches: 1, skipped: 1, reported: 2 });
    expect((await h.posts.list(SITE)).map((p) => [p.post_id, p.state, p.dispatch_count])).toEqual([
      ["p1", "customer-page", 0],
      ["p2", "queued", 1],
    ]);
    expect(web.posts.get("p1")).toMatchObject({ status: "skipped", recipients: 0, note: "not broadcast by the CRM: the release of a customer's 1:1 page (CRM request)" });
    // a customer's page being approved (the web may have released it before the CRM heard back): no ad either
    await page("c".repeat(32), "approving", null, "2026-10-12T00:00:00Z");
    await db.query("INSERT INTO crm_web_draft_links (request_id, customer_id, created_by) VALUES ($1, 'T1', 'test')", ["c".repeat(32)]);
    web.addPost({ id: "p3", createdAt: "2026-10-11T02:50:00Z" });
    expect(await h.runOnce()).toMatchObject({ new_posts: 1, dispatches: 0, skipped: 1 });
    expect((await h.posts.get(SITE, "p3"))!.state).toBe("customer-page");
  });

  it("no audience or an unusable post: skipped with recipients 0 and the reason, then nothing more", async () => {
    await customer("C1", 1);
    await consent("C1", "marketing", "revoked", "2026-10-01T00:00:00Z");
    web.addPost({ id: "p1" });
    web.addPost({ id: "p2", url: "http://insecure.example/page" });
    web.addPost({ id: "p3", title: " \n " });
    const h = handoff();
    expect(await h.runOnce()).toMatchObject({ new_posts: 3, dispatches: 0, skipped: 3, reported: 3, waiting: 0 });
    expect(web.results()).toEqual([
      { siteId: SITE, postId: "p1", status: "skipped", recipients: 0, note: "no recipients: no WhatsApp customer with marketing consent" },
      { siteId: SITE, postId: "p2", status: "skipped", recipients: 0, note: "rejected in CRM: the post has no https page address" },
      { siteId: SITE, postId: "p3", status: "skipped", recipients: 0, note: "rejected in CRM: the post has no title" },
    ]);
    expect((await h.posts.list(SITE)).map((p) => [p.post_id, p.state, p.final])).toEqual([
      ["p1", "no-audience", true],
      ["p2", "invalid", true],
      ["p3", "invalid", true],
    ]);
    expect(await webDispatches()).toEqual([]);
    expect(await h.runOnce()).toMatchObject({ fetched: 0, reported: 0, waiting: 0 });
    expect(web.results()).toHaveLength(3);
  });

  it("caps the recipients at CRM_WEB_POSTS_MAX_RECIPIENTS (newest grants first) and says so", async () => {
    for (let n = 1; n <= 3; n++) {
      await customer(`C${n}`, n);
      await consent(`C${n}`, "marketing", "granted", `2026-10-0${n}T00:00:00Z`);
    }
    web.addPost({ id: "p1" });
    expect(await handoff({ maxRecipients: 2 }).runOnce()).toMatchObject({ dispatches: 2, reported: 1 });
    expect(web.results()[0]).toEqual({ siteId: SITE, postId: "p1", status: "accepted", recipients: 2, note: "queued 2 WhatsApp dispatches (waiting for approval in the CRM); capped at 2 of 3 consented customers" });
    expect((await webDispatches()).flatMap((d) => d.recipient_ids as string[]).sort()).toEqual(["C2", "C3"]);
  });

  it("all dispatches rejected in the CRM: skipped on a later pass; one approved keeps it accepted; never sent", async () => {
    for (let n = 1; n <= 2; n++) {
      await customer(`C${n}`, n);
      await consent(`C${n}`, "marketing", "granted", "2026-10-01T00:00:00Z");
    }
    const approvals = new DispatchApprovals(crm(), () => NOW.toISOString());
    const h = handoff();
    web.addPost({ id: "p1" });
    await h.runOnce();
    for (const d of await webDispatches()) await approvals.reject(d.dispatch_id, { by: "operator" });
    expect(await h.runOnce()).toMatchObject({ skipped: 1, reported: 1, waiting: 0 });
    expect(web.posts.get("p1")).toMatchObject({ status: "skipped", recipients: 0, note: "rejected in CRM (all 2 dispatches)" });
    expect((await h.posts.get(SITE, "p1"))!).toMatchObject({ state: "rejected", report_status: "skipped", final: true });

    web.addPost({ id: "p2" });
    await h.runOnce();
    const p2 = (await webDispatches()).filter((d) => d.post_id === "p2");
    await approvals.approve(p2[0]!.dispatch_id, { by: "operator" });
    await approvals.reject(p2[1]!.dispatch_id, { by: "operator" });
    expect(await h.runOnce()).toMatchObject({ skipped: 0, reported: 0, waiting: 0 });
    expect((await h.posts.get(SITE, "p2"))!).toMatchObject({ state: "approved", report_status: "accepted", final: false });
    expect(web.posts.get("p2")!.status).toBe("accepted");
    expect(await outboxRows()).toEqual([{ payload: { dispatch_id: p2[0]!.dispatch_id }, routing_key: "dispatch.whatsapp" }]);
    expect(web.results().map((r) => [r.postId, r.status])).toEqual([
      ["p1", "accepted"],
      ["p1", "skipped"],
      ["p2", "accepted"],
    ]);
  });

  it("404 ends a post and so does 409 on skipped; 409 on accepted counts as delivered and the post stays tracked", async () => {
    await customer("C1", 1);
    await consent("C1", "marketing", "granted", "2026-10-01T00:00:00Z");
    web.addPost({ id: "p1" });
    web.addPost({ id: "p2" });
    web.failNext = [null, 409, 404];
    const h = handoff();
    expect(await h.runOnce()).toMatchObject({ new_posts: 2, reported: 1, final: 1, report_errors: 0, waiting: 1 });
    expect((await h.posts.list(SITE)).map((p) => [p.post_id, p.final, p.last_error, p.reported_at])).toEqual([
      ["p1", false, "web result: HTTP 409 not-waiting (assumed accepted)", NOW.toISOString()],
      ["p2", true, "web result: HTTP 404 not-found", null],
    ]);
    // the web still lists them (the answers were injected): known posts, nothing planned or reported again
    const before = web.calls.length;
    expect(await h.runOnce()).toMatchObject({ fetched: 2, new_posts: 0, reported: 0, final: 0 });
    expect(web.calls.slice(before).map((c) => c.fn)).toEqual(["postOutbox"]);
    // the dispatches stay with a person in the CRM
    expect((await webDispatches()).map((d) => d.status)).toEqual(["pending_approval", "pending_approval"]);
    // a person rejects them all: p1 still gets its skipped; p2 (unknown to the web) changes in the CRM only
    const approvals = new DispatchApprovals(crm(), () => NOW.toISOString());
    for (const d of await webDispatches()) await approvals.reject(d.dispatch_id, { by: "operator" });
    expect(await h.runOnce()).toMatchObject({ skipped: 1, reported: 1, final: 0, waiting: 0 });
    expect(web.posts.get("p1")).toMatchObject({ status: "skipped", recipients: 0, note: "rejected in CRM (all 1 dispatches)" });
    expect(web.results().filter((r) => r.postId === "p2")).toEqual([]);
    expect((await h.posts.list(SITE)).map((p) => [p.post_id, p.state, p.report_status, p.final])).toEqual([
      ["p1", "rejected", "skipped", true],
      ["p2", "rejected", "skipped", true],
    ]);
    // 409 on a skipped result ends the post
    web.addPost({ id: "p3", url: "http://insecure.example/page" });
    web.failNext = [null, 409];
    expect(await h.runOnce()).toMatchObject({ new_posts: 1, skipped: 1, reported: 0, final: 1, waiting: 0 });
    expect((await h.posts.get(SITE, "p3"))!).toMatchObject({ final: true, last_error: "web result: HTTP 409 not-waiting", reported_at: null });
  });

  it("a result the web applied but whose answer was lost: the retry's 409 counts as delivered, and a later skipped still goes out", async () => {
    for (let n = 1; n <= 2; n++) {
      await customer(`C${n}`, n);
      await consent(`C${n}`, "marketing", "granted", "2026-10-01T00:00:00Z");
    }
    web.addPost({ id: "p1" });
    let lost = 0;
    // the first postResult reaches the web and is applied; its answer never arrives (a timeout, a dropped connection)
    const lossy: typeof fetch = async (input, init) => {
      const res = await fetch(input, init);
      if (String(input).endsWith("/postResult") && lost++ === 0) {
        await res.body?.cancel();
        throw new TypeError("fetch failed");
      }
      return res;
    };
    const h = handoff({ client: new WebFunctionsClient({ baseUrl: web.base, secret: new Secret(SECRET), retryDelaysMs: [1, 1], fetch: lossy }) });
    expect(await h.runOnce()).toMatchObject({ new_posts: 1, reported: 1, final: 0, report_errors: 0, waiting: 1 });
    expect(web.calls.filter((c) => c.fn === "postResult").map((c) => c.status)).toEqual([200, 409]);
    expect(web.posts.get("p1")).toMatchObject({ status: "accepted", recipients: 2 });
    expect((await h.posts.get(SITE, "p1"))!).toMatchObject({ state: "queued", report_status: "accepted", reported_at: NOW.toISOString(), final: false, last_error: "web result: HTTP 409 not-waiting (assumed accepted)" });
    const approvals = new DispatchApprovals(crm(), () => NOW.toISOString());
    for (const d of await webDispatches()) await approvals.reject(d.dispatch_id, { by: "operator" });
    expect(await h.runOnce()).toMatchObject({ skipped: 1, reported: 1, waiting: 0 });
    expect(web.posts.get("p1")).toMatchObject({ status: "skipped", recipients: 0, note: "rejected in CRM (all 2 dispatches)" });
    expect((await h.posts.get(SITE, "p1"))!).toMatchObject({ state: "rejected", report_status: "skipped", final: true, last_error: null });
  });

  it("a 400 from postResult (the web no longer knows the site) is not final: the result stays unreported, is retried on later passes, and is logged with its HTTP status only", async () => {
    await customer("C1", 1);
    await consent("C1", "marketing", "granted", "2026-10-01T00:00:00Z");
    web.addPost({ id: "p1" });
    web.failNext = [null, 503, 503, 503];
    const h = handoff();
    expect(await h.runOnce()).toMatchObject({ new_posts: 1, reported: 0, report_errors: 1, waiting: 1 });
    // the site is gone from the web's list: the outbox and the result both answer 400
    web.site = "g9-retired";
    const lines: string[] = [];
    for (let pass = 2; pass <= 3; pass++) {
      const r = await h.runOnce();
      lines.push(handoffLine(r));
      expect(r).toMatchObject({ outbox_error: "HTTP 400", reported: 0, report_errors: 1, final: 0, waiting: 1 });
      expect((await h.posts.get(SITE, "p1"))!).toMatchObject({ report_status: "accepted", reported_at: null, final: false, last_error: "web result: HTTP 400", report_attempts: pass });
    }
    const line = "web-posts site=g9-promo fetched=0 invalid=0 new=0 dispatches=0 approved=0 auto_rejected=0 skipped=0 reported=0 report_errors=1 final=0 waiting=1 outbox=HTTP 400";
    expect(lines).toEqual([line, line]);
    expect(web.calls.filter((c) => c.fn === "postResult").map((c) => c.status)).toEqual([503, 503, 503, 400, 400]);
    expect(web.posts.get("p1")).toMatchObject({ status: "handoff", recipients: null });
    // nothing of the web's answer text is kept or logged
    expect(JSON.stringify(await h.posts.list(SITE)) + lines.join("\n")).not.toMatch(/required|unknown site/);
    // the site is back: the next pass delivers the same result
    web.site = SITE;
    expect(await h.runOnce()).toMatchObject({ outbox_error: null, new_posts: 0, reported: 1, report_errors: 0, waiting: 1 });
    expect(web.posts.get("p1")).toMatchObject({ status: "accepted", recipients: 1 });
    expect((await h.posts.get(SITE, "p1"))!).toMatchObject({ reported_at: NOW.toISOString(), last_error: null, report_attempts: 4, final: false });
  });

  it("an unreachable web: the outbox and results wait for the next pass, a pass stops reporting once the web does not answer, and the queue still goes on", async () => {
    await customer("C1", 1);
    await consent("C1", "marketing", "granted", "2026-10-01T00:00:00Z");
    web.addPost({ id: "p1" });
    web.addPost({ id: "p2" });
    web.failNext = [null, 0, 0, 0];
    const h = handoff();
    expect(await h.runOnce()).toMatchObject({ new_posts: 2, report_errors: 1, waiting: 2 });
    // p1's three attempts got no answer: p2 is not tried this pass
    expect((await h.posts.list(SITE)).map((p) => [p.post_id, p.last_error, p.report_attempts])).toEqual([
      ["p1", "web result: no response", 1],
      ["p2", null, 0],
    ]);
    expect(web.calls.filter((c) => c.fn === "postResult")).toHaveLength(3);
    // no answer from the outbox either: no result is tried at all
    web.failNext = [0, 0, 0];
    const before = web.calls.length;
    expect(await h.runOnce()).toMatchObject({ outbox_error: "no response", reported: 0, report_errors: 0, waiting: 2 });
    expect(web.calls.slice(before).map((c) => c.fn)).toEqual(["postOutbox", "postOutbox", "postOutbox"]);
    // a 5xx from the outbox: the results still go
    web.failNext = [503, 503, 503];
    const r = await h.runOnce();
    expect(r).toMatchObject({ outbox_error: "HTTP 503", reported: 2, report_errors: 0, waiting: 2 });
    expect(handoffLine(r)).toContain("outbox=HTTP 503");
    expect(web.posts.get("p1")).toMatchObject({ status: "accepted", recipients: 1 });
    expect((await h.posts.get(SITE, "p1"))!.report_attempts).toBe(2);
  });

  it("web-key mode approves through DispatchApprovals (outbox, decided_by web-key:<site>/<release>) and still refuses a withdrawn customer", async () => {
    for (let n = 1; n <= 3; n++) {
      await customer(`C${n}`, n);
      await consent(`C${n}`, "marketing", "granted", "2026-10-01T00:00:00Z");
    }
    // a STOP from C2 arrives between the plan and the approval
    class Racing extends DispatchApprovals {
      override async approve(id: string, who: Decider): Promise<void> {
        const d = await this.repo.getDispatch(id);
        if ((d?.recipient_ids as string[] | undefined)?.includes("C2")) await consent("C2", "all", "revoked", "2026-10-11T02:59:00Z");
        return super.approve(id, who);
      }
    }
    const h = handoff({ approval: "web-key", approvals: new Racing(crm(), () => NOW.toISOString()) });
    web.addPost({ id: "p1" });
    const r = await h.runOnce();
    expect(r).toMatchObject({ new_posts: 1, dispatches: 3, approved: 2, auto_rejected: 1, reported: 1, waiting: 0 });
    const ds = await webDispatches();
    const by = webKeyApprover(SITE, RELEASE);
    expect(by).toBe(`web-key:${SITE}/${RELEASE}`);
    expect(ds.map((d) => [(d.recipient_ids as string[])[0], d.status, d.decided_by]).sort()).toEqual([
      ["C1", "approved", by],
      ["C2", "rejected", by],
      ["C3", "approved", by],
    ]);
    expect(ds.find((d) => d.status === "rejected")!.decision_note).toContain("수신 동의 철회");
    expect((await outboxRows()).map((o) => (o.payload as { dispatch_id: string }).dispatch_id).sort()).toEqual(ds.filter((d) => d.status === "approved").map((d) => d.dispatch_id).sort());
    // the count the web keeps is the dispatches still going ahead when the result goes out (the web refuses a second accepted)
    expect(web.results()).toEqual([{ siteId: SITE, postId: "p1", status: "accepted", recipients: 2, note: "queued 2 WhatsApp dispatches (approval: web key; consent re-checked; waiting for a WhatsApp sender); 1 rejected in CRM" }]);
    expect((await h.posts.get(SITE, "p1"))!).toMatchObject({ state: "approved", approval: "web-key", dispatch_count: 3 });

    // everyone withdrew before the approval: skipped straight from handoff
    class AllStop extends DispatchApprovals {
      override async approve(id: string, who: Decider): Promise<void> {
        for (const c of ["C1", "C3"]) await consent(c, "marketing", "revoked", "2026-10-11T02:59:30Z");
        return super.approve(id, who);
      }
    }
    web.addPost({ id: "p2" });
    const r2 = await handoff({ approval: "web-key", approvals: new AllStop(crm(), () => NOW.toISOString()) }).runOnce();
    expect(r2).toMatchObject({ new_posts: 1, dispatches: 2, approved: 0, auto_rejected: 2, skipped: 1, reported: 1 });
    expect(web.posts.get("p2")).toMatchObject({ status: "skipped", recipients: 0, note: "rejected in CRM (all 2 dispatches)" });
    expect(web.results().map((x) => x.status)).not.toContain("sent");
  });
});

describe("approving a dispatch without an inquiry", () => {
  it("is refused when the recipient's newest WhatsApp marketing / all record is a withdrawal; a web release also needs a grant and no later withdrawal anywhere", async () => {
    for (let n = 1; n <= 6; n++) await customer(`C${n}`, n);
    const approvals = new DispatchApprovals(crm(), () => NOW.toISOString());
    const plan = (id: string, to: string, extra: Record<string, unknown> = {}) =>
      crm().recordDispatch({ dispatch_id: id, inquiry_id: null, channel: "whatsapp", created_at: NOW.toISOString(), subject: "s", body: "b", recipient_ids: [to], lot_keys: [], ...extra });
    const who = { by: "operator" };
    // an older dispatch without an inquiry and no consent record: allowed (no withdrawal)
    await plan("N1", "C1");
    await approvals.approve("N1", who);
    // a withdrawal on WhatsApp blocks it
    await consent("C2", "marketing", "revoked", "2026-10-02T00:00:00Z");
    await plan("N2", "C2");
    await expect(approvals.approve("N2", who)).rejects.toThrow(ConsentWithdrawnError);
    expect((await crm().getDispatch("N2"))!.status).toBe("pending_approval");
    // a withdrawal on another channel does not
    await consent("C3", "all", "revoked", "2026-10-02T00:00:00Z", "email");
    await plan("N3", "C3");
    await approvals.approve("N3", who);
    // a web release needs a grant in force
    await plan("W1", "C4", { source: "web-release" });
    await expect(approvals.approve("W1", who)).rejects.toThrow(/광고 수신 동의 기록이 없습니다/);
    await consent("C4", "marketing", "granted", "2026-10-03T00:00:00Z");
    await approvals.approve("W1", who);
    await consent("C5", "marketing", "granted", "2026-10-03T00:00:00Z");
    await consent("C5", "all", "revoked", "2026-10-03T00:00:00Z"); // the same moment: the withdrawal wins
    await plan("W2", "C5", { source: "web-release" });
    await expect(approvals.approve("W2", who)).rejects.toThrow(/수신을 거부/);
    // a web release is also stopped by a withdrawal on another channel at or after the WhatsApp grant; a newer grant lifts it
    await consent("C6", "marketing", "granted", "2026-10-03T00:00:00Z");
    await consent("C6", "all", "revoked", "2026-10-04T00:00:00Z", "messenger");
    await plan("W3", "C6", { source: "web-release" });
    await expect(approvals.approve("W3", who)).rejects.toThrow(/다른 채널에서 수신을 거부/);
    await consent("C6", "marketing", "granted", "2026-10-05T00:00:00Z");
    await approvals.approve("W3", who);
    expect((await outboxRows()).map((o) => (o.payload as { dispatch_id: string }).dispatch_id)).toEqual(["N1", "N3", "W1", "W3"]);
  });
});

describe("approval screens", () => {
  it("show the exact customer text and where it came from - on the admin card and in the bucket bridge's approvals", async () => {
    await customer("C1", 1, { lang: "ru" });
    await consent("C1", "marketing", "granted", "2026-10-01T00:00:00Z");
    const post = web.addPost({ id: "p1", caption: "Spring <b>stock</b>" });
    await handoff().runOnce();
    const [d] = await webDispatches();
    const pending = await crm().listDispatches("pending_approval");
    const html = renderApprovals({ pending, decided: [], csrf: "t", paths: APPROVAL_PATHS, context: await approvalContext(crm(), pending) });
    expect(html).toContain("[Реклама] G9 AUTO TRADERS");
    expect(html).toContain(post.url);
    expect(html).toContain("웹 게시 인계");
    expect(html).toContain("승인 방식: CRM 승인(crm)");
    expect(html).toContain("WhatsApp 마케팅 템플릿 필요");
    expect(html).toContain("Spring &lt;b&gt;stock&lt;/b&gt;");
    expect(html).not.toContain("견적 통화");
    expect(html).not.toContain("경매장 사진");
    const state = await buildCloudState(db, { now: () => NOW });
    const p = state.approvals.pending.find((x) => x.dispatch_id === d!.dispatch_id)!;
    expect(p).toMatchObject({ subject: `[Реклама] ${post.title}`, currency: null, recipients: 1, inquiry_text_redacted: null, items: [], customer: { customer_id: "C1", lang: "ru", channel: "whatsapp", phone_last4: "1001" } });
    expect(p.body).toBe(`[Реклама] G9 AUTO TRADERS\n${post.title}\n${post.url}\nОтветьте STOP, чтобы отписаться.`);
    expect(p.notes).toEqual(webReleaseNotes(d!));
    expect(p.notes[0]).toBe(`웹 게시 인계 — 사이트 ${SITE} · 릴리스 ${RELEASE} · 게시 p1 (웹 승인키로 공개된 페이지, 문의 없음)`);
    // kit 0.12.0 review (SCREEN-6): marked as a web post notice on the card and the customer's dispatch - the screen
    // names it 웹 게시 안내, not 차량 제시 (kind offer, no lots)
    expect(p).toMatchObject({ kind: "offer", web_post: true });
    expect(state.customers.dispatches.find((x) => x.dispatch_id === d!.dispatch_id)).toMatchObject({ kind: "offer", lots: 0, web_post: true });
    expect(state.approvals.pending.filter((x) => x.dispatch_id !== d!.dispatch_id).every((x) => x.web_post === false)).toBe(true);
    expect(JSON.stringify(state)).not.toContain("+15550101001");
  });
});

describe("crm web-posts", () => {
  it("runs one pass against the web functions, prints counts only, and refuses bad settings by name", async () => {
    const dir = mkdtempSync(join(tmpdir(), "crm-web-"));
    const out: string[] = [];
    const err: string[] = [];
    const log = console.log;
    const error = console.error;
    console.log = (...a: unknown[]) => void out.push(a.join(" "));
    console.error = (...a: unknown[]) => void err.push(a.join(" "));
    try {
      const pg = await openPglite(join(dir, "db"));
      await migrate(pg);
      const repo = new CrmRepository(pg);
      await repo.upsertCustomer({ customer_id: "C1", name: "Test Buyer 1", channel: "whatsapp", phone: "+15550101001", language: "es" });
      await new MessageRepository(pg).addConsent({ customer_id: "C1", channel: "whatsapp", purpose: "marketing", status: "granted", method: "test", evidence: "wamid.cli-1", recorded_by: "test", at: "2026-10-01T00:00:00Z" });
      await pg.close();
      web.addPost({ id: "p1" });
      const on = { CRM_WEB_POSTS_HANDOFF: "on" };
      const env = { ...on, CRM_WEB_FUNCTIONS_URL: web.base, CRM_WEBHOOK_SECRET: SECRET };
      expect(await main(["--pglite", join(dir, "db"), "web-posts", "--once"], env)).toBe(0);
      expect(out.at(-1)).toBe("web-posts site=g9-promo fetched=1 invalid=0 new=1 dispatches=1 approved=0 auto_rejected=0 skipped=0 reported=1 report_errors=0 final=0 waiting=1 outbox=ok");
      expect(web.results()).toEqual([{ siteId: SITE, postId: "p1", status: "accepted", recipients: 1, note: "queued 1 WhatsApp dispatches (waiting for approval in the CRM)" }]);
      // the secret from a file; the web unreachable -> exit 1, tried again next pass
      const file = join(dir, "crm-webhook-secret");
      writeFileSync(file, ` ${SECRET} \r\n`, { mode: 0o600 });
      web.failNext = [503, 503, 503];
      expect(await main(["--pglite", join(dir, "db"), "web-posts", "--once", "--site", SITE], { ...on, CRM_WEB_FUNCTIONS_URL: web.base, CRM_WEBHOOK_SECRET_FILE: file })).toBe(1);
      expect(out.at(-1)).toContain("outbox=HTTP 503");
      // signed with the value trimmed on every side, as the web verifies (crmSecret() trims its Secret Manager value)
      expect(await main(["--pglite", join(dir, "db"), "web-posts", "--once", "--site", SITE], { ...on, CRM_WEB_FUNCTIONS_URL: web.base, CRM_WEBHOOK_SECRET_FILE: file })).toBe(0);
      expect(out.at(-1)).toContain("outbox=ok");
      // settings are refused by name
      const refused: Array<[Record<string, string>, string[], string]> = [
        [on, [], "CRM_WEB_FUNCTIONS_URL is not set"],
        [{ ...on, CRM_WEB_FUNCTIONS_URL: web.base }, [], "CRM_WEBHOOK_SECRET is not set"],
        [{ ...env, CRM_WEBHOOK_SECRET: "short-test-secret" }, [], "CRM_WEBHOOK_SECRET is shorter than 32 characters"],
        [{ ...env, CRM_WEB_FUNCTIONS_URL: "http://203.0.113.1/" }, [], "CRM_WEB_FUNCTIONS_URL must be https"],
        [{ ...env, CRM_WEB_POSTS_APPROVAL: "auto" }, [], "CRM_WEB_POSTS_APPROVAL must be crm or web-key"],
        [{ ...env, CRM_WEB_POSTS_MAX_RECIPIENTS: "0" }, [], "CRM_WEB_POSTS_MAX_RECIPIENTS must be an integer"],
        [{ ...env, WA_SEND_ENABLED: "true" }, [], "WA_SEND_ENABLED must stay false"],
        [env, ["--site", "Bad Site"], "invalid --site"],
        [env, ["--interval", "1"], "invalid --interval"],
      ];
      for (const [e, args, message] of refused) {
        expect(await main(["--pglite", join(dir, "db"), "web-posts", "--once", ...args], e), message).toBe(2);
        expect(err.join("\n"), message).toContain(message);
      }
      // the switch (kit 0.12.1 review): without CRM_WEB_POSTS_HANDOFF=on - a web.env of the web line's kits (0.6.2-0.7.1)
      // has no such line - nothing runs: no database opened (no migration), no call to the web
      const calls = web.calls.length;
      const { CRM_WEB_POSTS_HANDOFF: _switch, ...noSwitch } = env;
      for (const [e, what] of [[noSwitch, "no switch"], [{ ...env, CRM_WEB_POSTS_HANDOFF: "off" }, "off"], [{ ...env, CRM_WEB_POSTS_HANDOFF: "yes" }, "yes"]] as const) {
        err.length = 0;
        const fresh = join(dir, `db-${what.replace(/ /gu, "-")}`);
        expect(await main(["--pglite", fresh, "web-posts", "--once"], e), what).toBe(2);
        expect(await main(["--pglite", fresh, "web-posts", "--interval", "60"], e), what).toBe(2);
        expect(err, what).toEqual(Array(2).fill("crm: 웹 게시 인계가 꺼져 있습니다 — CRM_WEB_POSTS_HANDOFF=on 이 아님(켜기: sudo g9crm web-posts on). 아무것도 하지 않았습니다"));
        expect(existsSync(fresh), what).toBe(false);
      }
      expect(web.calls).toHaveLength(calls);
      for (const line of [...out, ...err]) expect(line).not.toContain(SECRET);
      expect(web.calls.every((c) => c.signature === "ok" || c.signature === "-")).toBe(true);
    } finally {
      console.log = log;
      console.error = error;
      rmSync(dir, { recursive: true, force: true });
    }
  }, 90_000);
});
