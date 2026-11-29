import { AgentConfig, Inquiry } from "@crm/contracts";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { importWorkspace, type Db } from "../src/storage/index.js";
import { bookFromJson, bookStaleness, bookToJson, buildBook, buildVehicleClusters, callBook, CRMAgent, evidence, toQBlock } from "../src/v6/index.js";
import { openTestDb, resetTestDb } from "./helpers/db.js";
import { FIXTURE_RELEASE, fixtureWorld } from "./helpers/v6-fixtures.js";

const NOW = "2026-10-09T12:00:00Z";
const cfg = AgentConfig.parse({});
const release = { release_id: FIXTURE_RELEASE.release_id, encoder_version: FIXTURE_RELEASE.encoder_version, codebook_version: FIXTURE_RELEASE.codebook_version };

function book() {
  const w = fixtureWorld();
  const clusters = buildVehicleClusters(w.lots, cfg);
  return { w, clusters, book: buildBook(clusters, w.lots, release, NOW, NOW, cfg) };
}

describe("주요 메서드 1 - cluster vectorization and evidence", () => {
  it("registers D nodes as K blocks and lots as L blocks with evidence", () => {
    const { w, clusters, book: b } = book();
    expect(b.analysis).toEqual({ analyzed_at: NOW, clusters: clusters.length, lots: w.lots.length });
    const k = b.blocks["K-D:hyundai/tucson"]!;
    expect(k.kind).toBe("K");
    expect(k.member_ids).toHaveLength(6);
    const ev = evidence(b, k.block_id);
    expect(ev.summary.node_id).toBe("D:hyundai/tucson");
    expect(ev.records).toHaveLength(6);
    expect(ev.related).toHaveLength(cfg.book_representatives);
    expect(ev.provenance).toMatchObject({ release_id: "vr-6.0.0-e1", encoder_version: "enc-2.1.0" });
    const l = evidence(b, k.member_ids![0]!);
    expect(l.kind).toBe("L");
    expect(l.related[0]!.block_id).toBe(k.block_id);
    expect((l.summary.offer as { offer_price: number }).offer_price).toBeGreaterThan(0);
  });

  it("round-trips through JSON and reports staleness", () => {
    const { w, book: b } = book();
    const back = bookFromJson(JSON.parse(JSON.stringify(bookToJson(b))))!;
    expect(back.blocks["K-D:hyundai/tucson"]!.vector).toEqual(b.blocks["K-D:hyundai/tucson"]!.vector);
    expect(bookStaleness(b, { release_id: "vr-6.0.0-e1", analyzed_at: NOW, lot_keys: w.lots.map((l) => l.lot_key) })).toEqual([]);
    const stale = bookStaleness(b, { release_id: "vr-6.0.0-e2", analyzed_at: "later", lot_keys: [...w.lots.map((l) => l.lot_key), "NEW1"] });
    expect(stale).toHaveLength(3);
  });
});

describe("주요 메서드 2 - Q block and the group / cluster call", () => {
  const q = (o: Partial<Inquiry>) => Inquiry.parse({ inquiry_id: "QB", customer_id: "C002", created_at: NOW, ...o });

  it("answers a specific inquiry with a similarity block group of offerable lots", async () => {
    const { w, book: b } = book();
    const qb = await toQBlock(b, { source: "inquiry", customer_id: "C002", inquiry: q({ text: "kia sportage diesel", makes: ["kia"], models: ["sportage"] }) }, w.embedder, NOW, cfg);
    expect(qb.kind).toBe("Q");
    const r = callBook(b, qb, { mode: "auto" }, NOW, { book_group_min_similarity: 0.2 });
    expect(r.mode_used).toBe("group");
    expect(r.groups[0]!.cluster_block_id).toBe("K-D:kia/sportage");
    for (const h of r.groups[0]!.hits) expect(h.offer_price).toBeGreaterThan(0);
  });

  it("falls back to the cluster call when no group is strong enough, and honours learned affinity", async () => {
    const { w, book: b } = book();
    const qb = await toQBlock(b, { source: "text", customer_id: "C002", text: "something rare" }, w.embedder, NOW, cfg);
    const r = callBook(b, qb, { mode: "auto" }, NOW, cfg);
    expect(r.mode_used).toBe("cluster");
    expect(r.reason).toMatch(/fell back/);
    const target = r.clusters.at(-1)!.node_id;
    const boosted = callBook(b, qb, { mode: "cluster", affinity: { [`1:${target}`]: 1 }, customerClusterId: 1 }, NOW, { affinity_lambda: 5 });
    expect(boosted.clusters[0]!.node_id).toBe(target);
  });

  it("embeds and keeps only the PII-redacted copy of free text", async () => {
    const { w, book: b } = book();
    const seen: string[] = [];
    const spy = { embedQueries: async (texts: readonly string[]) => (seen.push(...texts), w.embedder.embedQueries(texts)), release: () => w.embedder.release() };
    const raw = "kia sportage diesel, call +82 10-1234-5678 or buyer@example.com";
    const qb = await toQBlock(b, { source: "text", customer_id: "C002", text: raw }, spy, NOW, cfg);
    const inq = await toQBlock(b, { source: "inquiry", customer_id: "C002", inquiry: q({ text: raw, makes: ["kia"] }) }, spy, NOW, cfg);
    expect(seen.join(" ")).not.toMatch(/1234-5678|buyer@example\.com/);
    for (const block of [qb, inq]) expect(JSON.stringify(block.evidence)).not.toMatch(/1234-5678|buyer@example\.com/);
    expect(qb.evidence.text).toContain("[EMAIL]");
    expect(qb.label).toBe("text C002");
  });
});

describe("Vector Book in the agent", () => {
  let db: Db;
  beforeAll(async () => {
    db = await openTestDb();
  });
  beforeEach(async () => {
    await resetTestDb(db);
    await importWorkspace(db, new URL("../../../data/sample", import.meta.url).pathname);
  });
  afterAll(async () => db?.close());

  it("builds the book after a cycle, rebuilds it when stale and returns live evidence", async () => {
    const w = fixtureWorld();
    const agent = new CRMAgent({ db, lots: w.lotSource, search: w.search, embedder: w.embedder, now: () => NOW });
    await agent.runCycle();
    expect(await agent.bookStaleness()).toEqual(["no vector book yet"]);
    const { result, rebuilt } = await agent.bookCall({ source: "text", customer_id: "C002", text: "hyundai tucson" }, { mode: "cluster" });
    expect(rebuilt).toEqual(["no vector book yet"]);
    expect(result.clusters.length).toBeGreaterThan(0);
    expect(await agent.bookStaleness()).toEqual([]);
    const ev = await agent.bookEvidence(result.clusters[0]!.block_id);
    expect(ev.live).not.toBeNull();
    expect((await agent.book())!.q_blocks).toHaveLength(1);
  });
});
