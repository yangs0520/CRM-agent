import { request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { isMissingChainNode } from "@crm/encoding";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { SettingsStore, type Db } from "../src/storage/index.js";
import type { SearchResponse } from "@crm/contracts";
import { REASON_LABELS, TrialConsole } from "../src/trial/console.js";
import { hitDecisionText, QUEUE_LABELS, searchHitRows } from "../src/trial/hits.js";
import { inquiryBody, lotsBody } from "../src/trial/pages.js";
import { makeTrialServer, startTrialServer } from "../src/trial/server.js";
import { STANDIN_FINGERPRINT } from "../src/trial/standin.js";
import { openTrialWorld, type TrialWorld } from "../src/trial/world.js";
import { CRMAgent } from "../src/v6/agent.js";
import type { TargetingResult } from "../src/v6/targeting.js";
import { openTestDb, resetTestDb } from "./helpers/db.js";

const FIXTURES = fileURLToPath(new URL("./fixtures/aaa", import.meta.url));
const NOW = "2026-10-10T09:00:00Z";
let db: Db;
let world: TrialWorld;
let con: TrialConsole;
let store: SettingsStore;
let server: Server;

beforeAll(async () => {
  db = await openTestDb();
  world = await openTrialWorld(FIXTURES);
});
beforeEach(async () => {
  if (server) await new Promise((r) => server.close(r));
  await resetTestDb(db);
  const agent = new CRMAgent({ db, lots: world.lotSource, search: world.search, embedder: world.embedder, now: () => NOW });
  con = new TrialConsole(world, agent, () => NOW);
  store = new SettingsStore(db, "pglite:trial");
  server = await startTrialServer(con, store, { port: 0 });
});
afterAll(async () => {
  if (server) await new Promise((r) => server.close(r));
  await db?.close();
});

function call(method: string, path: string, body?: string, host?: string): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; text: string }> {
  const { port } = server.address() as AddressInfo;
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { Host: host ?? `127.0.0.1:${port}` };
    if (body !== undefined) Object.assign(headers, { "Content-Type": "application/x-www-form-urlencoded", "Content-Length": String(Buffer.byteLength(body)) });
    const req = request({ host: "127.0.0.1", port, method, path, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, text: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    req.end(body);
  });
}

const csrfOf = (page: string) => /name="csrf" value="([^"]+)"/.exec(page)![1]!;
const form = (o: Record<string, string>) => new URLSearchParams(o).toString();
const count = async (table: string) => Number((await db.query<{ n: string }>(`SELECT count(*)::text AS n FROM ${table}`)).rows[0]!.n);
const lotPath = (key: string) => `/lot?key=${encodeURIComponent(key)}`;

async function addCustomer(csrf: string, o: Record<string, string> = {}): Promise<string> {
  const r = await call("POST", "/customers/add", form({ csrf, country: "AE", language: "ko", channel: "whatsapp", tier: "gold", ...o }));
  expect(r.status).toBe(303);
  return decodeURIComponent(/added:([^&]+)$/.exec(String(r.headers.location))![1]!);
}

describe("trial console - guards", () => {
  it("binds to loopback only, checks the Host header and sends the no-script CSP", async () => {
    for (const host of ["0.0.0.0", "10.0.0.5", "example.com"]) expect(() => makeTrialServer(con, store, { host })).toThrow(/loopback/);
    expect((await call("GET", "/", undefined, "evil.example")).status).toBe(400);
    const r = await call("GET", "/");
    expect(r.status).toBe(200);
    expect(r.headers["content-security-policy"]).toMatch(/default-src 'none'/);
    expect(r.headers["cache-control"]).toBe("no-store");
    expect((await call("GET", "/nope")).status).toBe(404);
    expect((await call("DELETE", "/")).status).toBe(405);
  });

  it("rejects form posts without the CSRF token or over the size cap", async () => {
    expect((await call("POST", "/actions/profile", form({ csrf: "wrong" }))).status).toBe(403);
    expect((await call("POST", "/inquiry", form({ csrf: "x", text: "가".repeat(20_000) }))).status).toBe(400);
    expect(await count("crm_agent_state")).toBe(0);
  });

  it("renders every screen with the internal-only footer and no site ids or VIN serials", async () => {
    for (const path of ["/", "/lots", "/lots?result=%EB%82%99%EC%B0%B0&page=2", lotPath("kcar|R1004|172|A|1001"), "/inquiry", "/customers", "/feedback", "/book", "/graph", "/settings"]) {
      const r = await call("GET", path);
      expect(r.status, path).toBe(200);
      expect(r.text, path).toContain("내부 매입 검토용 — 외부 공유 금지");
      expect(r.text, path).not.toMatch(/TEST\d\d|ext_lot_id/);
    }
    const lot = await call("GET", lotPath("kcar|R1004|172|A|1001"));
    expect(lot.text).toContain("KMHL341CBLA"); // VIN 1-11 on the detail page
    expect(lot.text).toContain("낙찰 — 자사 낙찰 여부 칸 없음, 제시 안 함");
    expect((await call("GET", "/lots")).text).not.toContain("KMHL341CBLA");
    expect((await call("GET", lotPath("nope|x"))).status).toBe(404);
  });

  it("escapes data from the files", () => {
    const evil = { ...world.lots[0]!, name: '<script>alert("x")</script>', site: "<b>site</b>" };
    const html = lotsBody({}, { rows: [{ lot: evil, decision: { offer_price: null, applied_price: null, auction_result: null, reason: "CANCELLED", searchable: true } }], total: 1, page: 1, pages: 1, makers: ["<i>m</i>"], sites: [] });
    expect(html).not.toMatch(/<script>|<b>site|<i>m/);
    expect(html).toContain("&lt;script&gt;");
  });
});

describe("trial console - METHOD 1-4, Vector Book, graph", () => {
  it("runs METHOD 3 as a dry run: picks and a preview, nothing stored or sent", async () => {
    const csrf = csrfOf((await call("GET", "/customers")).text);
    const id = await addCustomer(csrf);
    const r = await call("POST", "/inquiry", form({ csrf, customer_id: id, text: "쏘렌토 디젤 2020년식 이상 예산 4000만원 주행 8만km 이하" }));
    expect(r.status).toBe(200);
    expect(r.text).toContain(lotPath("kcar|R1004|172|B|2001").replace(/&/g, "&amp;"));
    expect(r.text).toContain("₩3,988만"); // estimate 3190만 × 1.25, rounded up to 10,000
    expect(r.text).toContain("미리보기 — 발송하지 않음");
    const preview = /<pre>([\s\S]*?)<\/pre>/.exec(r.text)![1]!;
    expect(preview).toContain(`${id} 님`);
    expect(preview).not.toMatch(/시작가|낙찰가|희망가|2,900|3,190/);
    expect([await count("crm_dispatches"), await count("crm_outbox"), await count("crm_searches"), await count("crm_inquiries"), await count("crm_lots")]).toEqual([0, 0, 0, 0, 0]);
    // saving keeps the inquiry as history for METHOD 1, still without dispatches
    const saved = await call("POST", "/inquiry", form({ csrf, customer_id: id, text: "Kia Sorento diesel 2021", save: "1" }));
    expect(saved.text).toContain("시험 DB 에 저장했습니다");
    expect([await count("crm_inquiries"), await count("crm_dispatches"), await count("crm_outbox")]).toEqual([1, 0, 0]);
  });

  it("shows the search mode, the 4.1 stages and the picks grouped 차종·세대 > 하위군; the preview has no house, lot or date", async () => {
    const csrf = csrfOf((await call("GET", "/customers")).text);
    const id = await addCustomer(csrf);
    const run = await con.runInquiry(id, "쏘렌토 디젤 2020년식 이상 예산 4000만원");
    expect(run.process).toMatchObject({ mode: "model", chain: "V" });
    expect(run.process!.stage1.map((x) => x.layer)).toEqual(expect.arrayContaining(["W", "D", "I"]));
    const pick = run.hits.find((h) => h.decision.kind === "pick")!;
    expect(pick).toMatchObject({ node: "기아 쏘렌토 › MQ4 · 디젤 A/T", sub: "구동 미상 · 7인승 · 2.2", group_source: "crm-recompute", clusters: [] });
    const r = await call("POST", "/inquiry", form({ csrf, customer_id: id, text: "쏘렌토 디젤 2020년식 이상 예산 4000만원" }));
    for (const s of [
      "<b>검색 방식</b><span>차종 지정 (model) — 문의 문장 T, 차종 범위 안 T 유사도 기준</span>",
      "<h2>4.1 탐색 단계</h2>",
      "방식 model · 1차 사슬 V (VIN W &gt; D &gt; I)",
      "<h3>2차 — C 블록 유사도",
      "차종(크기·형태) 중형 SUV",
      "추천 1대 — 차종·세대 &gt; 하위군",
      "<b>■ 기아 쏘렌토 › MQ4 · 디젤 A/T</b> <span class=\"muted\">(CRM 재계산)</span>",
      "▸ 하위군 구동 미상 · 7인승 · 2.2",
      "<th>차종·세대</th><th>하위군</th>",
      "<th>판정</th>",
      // VIS is the vehicle identifier column; the collector day has none (KOLON no VIN, the others VIN 1-11 only)
      '<th class="r">순위</th><th>VIS</th><th>차량</th>',
      '<td class="mono">—</td>',
    ]) expect(r.text, s).toContain(s);
    expect([...run.hits.map((h) => h.vis), ...run.result.lots.map((l) => l.vis), ...run.result.vehicles.map((v) => v.vis)].every((v) => v === null)).toBe(true);
    const preview = /<pre>([\s\S]*?)<\/pre>/.exec(r.text)![1]!;
    expect(preview).toContain("■ 기아 쏘렌토 › MQ4 · 디젤 A/T\n   1. 기아 쏘렌토 MQ4 시그니처 · 2021년식 · 45,000 km · 디젤 · 2,151cc · 자동 · 7인승 · 가격 ₩3,988만");
    for (const x of ["K Car", "R1004", "1004회", "2001", "2026-10", "lot", "경매장"]) expect(preview, x).not.toContain(x);
    // class and anything requests name their mode; a random draw tells its seed
    const suv = await con.runInquiry(id, "SUV 2020년식 이상 예산 4000만원");
    expect(suv.preview!.body).toContain("■ [SUV] 기아 쏘렌토 › MQ4 · 디젤 A/T");
    const any = await call("POST", "/inquiry", form({ csrf, customer_id: id, text: "아무거나 예산 3000만원" }));
    expect(any.text).toContain("아무거나 (anything) — 고객 데이터 없음: 문의 번호로 고정한 무작위 추천, 차종·세대별 1대씩");
    expect(any.text).toContain("무작위 시드: ");
    expect(/<pre>([\s\S]*?)<\/pre>/.exec(any.text)![1]).toContain("■ 현대 포터2 · 디젤 A/T"); // the unknown-세대 marker never reaches the customer
  });

  it("escapes group labels, cluster names and process labels on the inquiry page", async () => {
    const csrf = csrfOf((await call("GET", "/customers")).text);
    const id = await addCustomer(csrf);
    const run = await con.runInquiry(id, "쏘렌토 디젤 2020년식 이상 예산 4000만원");
    const lot = run.result.lots[0]!;
    lot.group = { ...lot.group!, node_label: "<i>node</i>", sub_label: "<u>sub</u>", clusters: [{ id: 1, name: "<script>c</script>", customer_label: "<b>x</b>" }] };
    run.hits[0]!.node = "<em>hit</em>";
    run.process!.stage1[0]!.label = "<img>";
    const html = inquiryBody({ csrf, customers: [], run, byKey: world.byKey });
    expect(html).not.toMatch(/<i>node|<u>sub|<script>c|<b>x<\/b>|<em>hit|<img>/);
    for (const s of ["&lt;i&gt;node&lt;/i&gt;", "&lt;u&gt;sub&lt;/u&gt;", "&lt;script&gt;c&lt;/script&gt; (고객 표시: &lt;b&gt;x&lt;/b&gt;)", "&lt;em&gt;hit&lt;/em&gt;", "&lt;img&gt;"]) expect(html, s).toContain(s);
  });

  it("quotes in the customer's currency with the KRW base beside it, waiting for approval", async () => {
    const csrf = csrfOf((await call("GET", "/customers")).text);
    const id = await addCustomer(csrf, { quote_currency: "EUR" });
    expect((await con.agent.repo.getCustomer(id))!.quote_currency).toBe("EUR");
    const r = await call("POST", "/inquiry", form({ csrf, customer_id: id, text: "쏘렌토 디젤 2020년식 이상 예산 4000만원" }));
    expect(r.text).toContain("€26,950 (₩3,988만)"); // 39,880,000 / 1480 = 26,945.9 -> 26,950
    expect(r.text).toContain("승인 대기 — CRM 에서 승인해야 보냄");
    const preview = /<pre>([\s\S]*?)<\/pre>/.exec(r.text)![1]!;
    expect(preview).toContain("€26,950 (₩3,988만)");
    const usd = await addCustomer(csrf, { quote_currency: "" });
    const byInquiry = await call("POST", "/inquiry", form({ csrf, customer_id: usd, text: "Kia Sorento diesel 2021 budget $35,000" }));
    expect(byInquiry.text).toContain("USD — 원화 제시 가격을 환산");
    expect(byInquiry.text).toMatch(/\$[\d,]+0 \(₩[\d,]+만\)/);
  });

  it("reads a k budget without a currency in the customer's quote currency, never in won", async () => {
    const csrf = csrfOf((await call("GET", "/customers")).text);
    const usd = await addCustomer(csrf, { quote_currency: "USD" });
    const run = await con.runInquiry(usd, "Kia Sorento diesel 2021 budget 15k");
    expect(run.inquiry).toMatchObject({ budget_max: 15_000, currency: "USD" });
    expect(run.filters.applied_price_max_manwon).toBeCloseTo((15_000 * 1350 * 1.1) / 1.25 / 10_000); // USD 15,000 at 1,350 + 10%, before the markup
    const krw = await addCustomer(csrf);
    const plain = await con.runInquiry(krw, "Kia Sorento diesel 2021 budget 15k");
    expect(plain.inquiry.budget_max).toBeNull();
    expect(plain.filters.applied_price_max_manwon).toBeNull();
  });

  it("lists every search hit in X3 order with the CRM decision, so hits stay visible when nothing can be offered", async () => {
    const csrf = csrfOf((await call("GET", "/customers")).text);
    const id = await addCustomer(csrf);
    const run = await con.runInquiry(id, "쏘렌토 디젤 2020년식 이상 예산 4000만원");
    expect(run.hits.length).toBeGreaterThan(run.result.lots.length);
    expect(run.hits.map((h) => h.rank)).toEqual(run.hits.map((_, i) => i + 1));
    const picks = run.hits.filter((h) => h.decision.kind === "pick");
    expect(picks.map((h) => h.lot_key)).toEqual(expect.arrayContaining(run.result.lots.map((l) => l.lot_key)));
    expect(picks).toHaveLength(run.result.lots.length);
    for (const x of run.result.excluded) expect(run.hits.find((h) => h.lot_key === x.lot_key)?.decision).toEqual({ kind: "excluded", reason: x.reason });
    expect(run.filters.year_min).toBe(2019);
    const r = await call("POST", "/inquiry", form({ csrf, customer_id: id, text: "쏘렌토 디젤 2020년식 이상 예산 4000만원" }));
    expect(r.text).toContain(`검색 결과 ${run.hits.length}대 — 가격 판정 전 (X3 순서)`);
    expect(r.text).toContain("추천 1");
  });

  it("marks relaxed picks, exclusions and lots below the top picks", () => {
    const hit = (lot_key: string, rank: number) => ({ lot_key, rank, score: 1 - rank / 10 }) as unknown as SearchResponse["results"][number];
    const rows = searchHitRows([hit("a", 1), hit("b", 2), hit("c", 3), hit("d", 4)], {
      lots: [{ lot_key: "b" }] as TargetingResult["lots"],
      excluded: [
        { lot_key: "a", reason: "NO_APPLIED_PRICE" },
        { lot_key: "b", reason: "CONSTRAINTS" },
        { lot_key: "c", reason: "CONSTRAINTS" },
      ],
      relaxed: true,
    });
    expect(rows.map((r) => r.decision)).toEqual([
      { kind: "excluded", reason: "NO_APPLIED_PRICE" },
      { kind: "pick", pick: 1, relaxed: true },
      { kind: "excluded", reason: "CONSTRAINTS" },
      { kind: "below_top" },
    ]);
    expect(rows.map((r) => hitDecisionText(r.decision, REASON_LABELS))).toEqual(["제외 — 적용 가격 없음 (예측 시세·희망가 없음)", "추천 1 (완화)", "조건 불일치 (예산·연식·주행·연료)", "추천 순위 밖"]);
    expect((["MODEL_SCOPE", "BELOW_THRESHOLD", "MODEL_UNRESOLVED"] as const).map((reason) => hitDecisionText({ kind: "excluded", reason }, REASON_LABELS))).toEqual([
      "요청 차종 범위 밖 (차종·제조사·차급) — 추천 안 함",
      "검색 점수 기준 미만 — 추천 안 함",
      "차종 이름 미확인 — 영업 담당자 확인",
    ]);
  });

  it("holds trial searches to the model scope and the stand-in score gate, and tells sales when nothing is left", async () => {
    const csrf = csrfOf((await call("GET", "/customers")).text);
    const id = await addCustomer(csrf);
    // the stand-in X3 applies filters.scope before ranking and returns the C codes as facts
    const kia = await con.runInquiry(id, "기아 SUV 2020");
    expect(kia.filters.scope).toEqual({ families: [], makers: ["kia"], classes: ["suv"], generations: [], on_unknown: "exclude" });
    expect(kia.hits.length).toBeGreaterThan(0);
    for (const h of kia.hits) expect([world.byKey.get(h.lot_key)!.maker, world.byKey.get(h.lot_key)!.c.body_type?.[0]]).toEqual(["기아", "BT_SUV_M"]);
    // the trial world's lot T is the stand-in T too: the query T compares, so the stand-in floor holds (Q70)
    expect(kia.result.threshold).toMatchObject({ gated: true, ungated: null, fingerprint: STANDIN_FINGERPRINT, scope: "fingerprint", abs: 0.4, rel: 0.55 });
    expect(kia.result.lots.length).toBeGreaterThan(0);
    for (const l of kia.result.lots) expect(l.search_score).toBeGreaterThanOrEqual(kia.result.threshold.cut!);
    // a class-only request is searched on C values (G2 class mode): no T gate, the SUVs within budget are picked
    const suv = await call("POST", "/inquiry", form({ csrf, customer_id: id, text: "SUV 2020년식 이상 예산 4000만원" }));
    for (const s of ["차급 SUV (차급만 지정)", "기준 없음 — 차종만 지정·아무거나 요청은 T 유사도 기준을 쓰지 않음", "class-only request", "추천 2대"]) expect(suv.text, s).toContain(s);
    expect(suv.text).not.toContain(QUEUE_LABELS.BELOW_THRESHOLD);
    // no Palisade on the fixture day: nothing in scope, nothing else offered
    const none = await call("POST", "/inquiry", form({ csrf, customer_id: id, text: "팰리세이드 2021 디젤" }));
    expect(none.text).toContain(QUEUE_LABELS.NO_RESULTS);
    expect(none.text).toContain("차종 palisade — 범위 밖 차량은 추천하지 않음");
    expect(none.text).not.toContain("미리보기 — 발송하지 않음 (이름 자리에 고객 ID)");
  });

  it("shows input errors back to the operator", async () => {
    const csrf = csrfOf((await call("GET", "/inquiry")).text);
    const unknown = await call("POST", "/inquiry", form({ csrf, customer_id: "C-NOPE", text: "쏘렌토" }));
    expect(unknown.status).toBe(400);
    expect(unknown.text).toContain("고객을 고르세요");
    const id = await addCustomer(csrf);
    expect((await call("POST", "/inquiry", form({ csrf, customer_id: id, text: "  " }))).status).toBe(400);
    expect((await call("POST", "/feedback", form({ csrf, customer_id: id, lot_key: "nope|x", outcome: "replied" }))).text).toContain("이 날짜의 출품이 아닙니다");
    expect((await call("POST", "/book/build", form({ csrf }))).text).toContain("차량 군집이 없습니다");
  });

  it("profiles customers, clusters the whole day by D node without the missing VIN chain, and matches", async () => {
    const csrf = csrfOf((await call("GET", "/customers")).text);
    const texts = ["쏘렌토 디젤 2021", "그랜저 가솔린 2019", "포터 화물 디젤", "카니발 9인승 디젤"];
    for (const [i, text] of texts.entries()) {
      const id = await addCustomer(csrf, { country: ["AE", "KZ", "CL", "KR"][i]! });
      await call("POST", "/inquiry", form({ csrf, customer_id: id, text, save: "1" }));
    }
    expect((await call("POST", "/actions/profile", form({ csrf }))).headers.location).toBe("/customers?done=profile");
    expect((await call("POST", "/actions/match", form({ csrf }))).headers.location).toBe("/customers?done=match");
    const state = await con.agent.state();
    expect(Object.keys(state.profiles)).toHaveLength(4);
    expect(state.customer_clusters.length).toBeGreaterThan(0);
    expect(state.vehicle_clusters.length).toBeGreaterThan(0);
    expect(state.vehicle_clusters.some((c) => isMissingChainNode(c.node_id))).toBe(false);
    expect(state.vehicle_clusters.find((c) => c.member_lot_keys.includes("kcar|R1004|172|B|2001"))!.summary.size).toBe(3);
    expect(state.match?.matches.length).toBe(state.customer_clusters.length * state.vehicle_clusters.length);
    const page = await call("GET", "/customers?done=match");
    expect(page.text).toContain("차량 군집·매칭(METHOD 2)을 마쳤습니다");
    expect(page.text).not.toMatch(/name="(name|email|phone|company)"/); // no contact fields are asked or shown
  });

  it("records feedback (METHOD 4), builds the Vector Book and keeps only redacted text as evidence", async () => {
    const csrf = csrfOf((await call("GET", "/customers")).text);
    const id = await addCustomer(csrf);
    await call("POST", "/inquiry", form({ csrf, customer_id: id, text: "쏘렌토 디젤", save: "1" }));
    const fb = await call("POST", "/feedback", form({ csrf, customer_id: id, lot_key: "kcar|R1004|172|B|2001", outcome: "replied", note: "시험" }));
    expect(fb.status).toBe(200);
    expect(fb.text).toContain("반영 결과");
    expect((await con.agent.state()).lot_boost["kcar|R1004|172|B|2001"]).toBeGreaterThan(0);
    await call("POST", "/actions/match", form({ csrf }));
    expect((await call("POST", "/book/build", form({ csrf }))).headers.location).toBe("/book?done=build");
    const r = await call("POST", "/book/call", form({ csrf, customer_id: id, source: "text", mode: "auto", text: "쏘렌토 디젤 연락처 010-1234-5678 buyer@example.com" }));
    expect(r.status).toBe(200);
    const q = /evidence\?id=(Q-[^"&]+)/.exec(r.text)![1]!;
    const ev = await call("GET", `/book/evidence?id=${q}`);
    expect(ev.status).toBe(200);
    expect(ev.text).toContain("[EMAIL]");
    expect(ev.text).not.toMatch(/buyer@example\.com|010-1234-5678/);
    const stored = JSON.stringify(await con.agent.repo.getState("vector_book"));
    expect(stored).not.toMatch(/buyer@example\.com|010-1234-5678/);
    // a customer without a preference vector: a 400 with the reason, not a server error
    const cold = await addCustomer(csrf);
    const noPref = await call("POST", "/book/call", form({ csrf, customer_id: cold, source: "profile", mode: "auto", text: "" }));
    expect(noPref.status).toBe(400);
    expect(noPref.text).toContain("선호 벡터가 없습니다");
  });

  it("learns no affinity for the shared chain of VIN-less lots", async () => {
    const csrf = csrfOf((await call("GET", "/customers")).text);
    for (const text of ["카니발 디젤", "싼타페 디젤", "쏘렌토 디젤"]) {
      const id = await addCustomer(csrf);
      await call("POST", "/inquiry", form({ csrf, customer_id: id, text, save: "1" }));
    }
    await call("POST", "/actions/profile", form({ csrf }));
    const customer = Object.values((await con.agent.state()).profiles).find((p) => p.cluster_id !== null)!.customer_id;
    const kolon = await con.feedback({ customer_id: customer, lot_key: "kolon|1396|ANSEONG|A|1004", outcome: "purchased", note: "" });
    expect(kolon.affinity).toBeUndefined();
    expect(Object.keys((await con.agent.state()).affinity).some((k) => k.includes("ce03fb16b669"))).toBe(false);
    const kcar = await con.feedback({ customer_id: customer, lot_key: "kcar|R1004|172|B|2001", outcome: "replied", note: "" });
    expect(kcar.affinity?.key).toMatch(/:9f2de11ccd2d/);
  });

  it("validates the VECTOR GRAPH of the trial release", async () => {
    const csrf = csrfOf((await call("GET", "/customers")).text);
    await addCustomer(csrf);
    await call("POST", "/actions/match", form({ csrf }));
    const r = await call("GET", "/graph?knn=3");
    expect(r.text).toContain("검증: 통과");
    expect(r.text).toContain("trial-2026-10-06-v6");
  });

  it("mounts the markup settings: a change applies to the offer prices at once", async () => {
    const page = await call("GET", "/settings");
    expect(page.text).toContain('action="/settings/offer-markup"');
    expect(page.text).toContain("← 시험 콘솔");
    const csrf = csrfOf(page.text);
    const r = await call("POST", "/settings/offer-markup", form({ csrf, offer_markup: "1.5", actor: "tester", note: "trial" }));
    expect([r.status, r.headers.location]).toEqual([303, "/settings?saved=1"]);
    expect((await call("GET", "/settings?saved=1")).text).toContain("저장했습니다");
    expect((await call("GET", lotPath("kcar|R1004|172|B|2001"))).text).toContain("₩4,785만"); // 3190만 × 1.5
    expect(JSON.parse((await call("GET", "/settings/api")).text).offer_markup).toBe(1.5);
  });

  it("sets the score threshold of the stand-in fingerprint, range-checked and logged, for the next search", async () => {
    const page = await call("GET", "/settings");
    expect(page.text).toContain('action="/settings/score-threshold"');
    expect(page.text).toContain(STANDIN_FINGERPRINT);
    expect(page.text).toContain("절대 0.40 · 상대 0.55");
    const csrf = csrfOf(page.text);
    expect((await call("POST", "/settings/score-threshold", form({ scope: STANDIN_FINGERPRINT, abs: "0.5", rel: "0.6" }))).status).toBe(403);
    // the form writes the row it showed; the default row is not the active one here
    expect((await call("POST", "/settings/score-threshold", form({ csrf, scope: "default", abs: "0.5", rel: "0.6" }))).status).toBe(409);
    const bad = await call("POST", "/settings/score-threshold", form({ csrf, scope: STANDIN_FINGERPRINT, abs: "1.5", rel: "0.6" }));
    expect(bad.status).toBe(400);
    expect(bad.text).toContain("절대 기준은 0.00 ~ 1.00 사이여야 합니다");
    expect((await store.loadConfig()).score_thresholds.by_fingerprint[STANDIN_FINGERPRINT]).toEqual({ abs: 0.4, rel: 0.55 });
    const r = await call("POST", "/settings/score-threshold", form({ csrf, scope: STANDIN_FINGERPRINT, abs: "", rel: "0.6", actor: "tester", note: "pilot" }));
    expect([r.status, r.headers.location]).toEqual([303, "/settings?saved=1"]);
    expect((await store.loadConfig()).score_thresholds.by_fingerprint[STANDIN_FINGERPRINT]).toEqual({ abs: null, rel: 0.6 });
    const saved = (await call("GET", "/settings?saved=1")).text;
    for (const s of ["절대 보정 전 · 상대 0.60", "절대 0.40 · 상대 0.55 → <strong>절대 보정 전 · 상대 0.60</strong>", "tester"]) expect(saved, s).toContain(s);
    expect(JSON.parse((await call("GET", "/settings/api")).text).score_threshold).toMatchObject({ fingerprint: STANDIN_FINGERPRINT, abs: null, rel: 0.6, own: true });
    const id = await addCustomer(csrfOf((await call("GET", "/customers")).text));
    expect((await con.runInquiry(id, "쏘렌토 디젤 2021")).result.threshold).toMatchObject({ abs: null, rel: 0.6, scope: "fingerprint" });
  });
});
