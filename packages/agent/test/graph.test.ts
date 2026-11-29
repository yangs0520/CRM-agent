import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from "vitest";
import { checkSchema, ddlStatements, learnedElements, loadGraph, referenceFiles, SCHEMA, VectorGraph } from "../src/graph/index.js";
import { importWorkspace, type Db } from "../src/storage/index.js";
import { CRMAgent } from "../src/v6/index.js";
import { openTestDb, resetTestDb } from "./helpers/db.js";
import { fixtureWorld } from "./helpers/v6-fixtures.js";

const NOW = "2026-10-09T12:00:00Z";

describe("VECTOR GRAPH schema (v6)", () => {
  it("is self-consistent and covers every METHOD", () => {
    expect(checkSchema(SCHEMA)).toEqual([]);
    expect(SCHEMA.nodes.map((n) => n.label)).toEqual(["VectorRelease", "Customer", "CustomerProfile", "CustomerCluster", "Lot", "VehicleCluster", "Inquiry", "Search", "Dispatch", "Feedback"]);
    expect(learnedElements()).toContain("CustomerProfile.embedding");
    expect(learnedElements()).toContain("MATCHES.learned_adjustment");
  });

  it("creates one vector index per vector property with the schema's dimensions", () => {
    const vec = ddlStatements().filter((s) => s.startsWith("CREATE VECTOR INDEX"));
    expect(vec).toHaveLength(6);
    expect(vec.find((s) => s.includes("lot_t_embedding"))).toContain("`vector.dimensions`: 256");
    expect(vec.find((s) => s.includes(" lot_embedding "))).toContain("`vector.dimensions`: 576");
  });

  it("keeps the committed reference files in sync (npm run graph-schema)", () => {
    for (const [rel, content] of Object.entries(referenceFiles())) {
      expect(readFileSync(new URL(`../../../${rel}`, import.meta.url), "utf8"), rel).toBe(content);
    }
  });
});

describe("VECTOR GRAPH from the agent", () => {
  let db: Db;
  let graph: VectorGraph;
  beforeAll(async () => {
    db = await openTestDb();
    await resetTestDb(db);
    await importWorkspace(db, new URL("../../../data/sample", import.meta.url).pathname);
    const w = fixtureWorld();
    const agent = new CRMAgent({ db, lots: w.lotSource, search: w.search, embedder: w.embedder, now: () => NOW });
    await agent.runCycle();
    await agent.feedback({ event_id: "FG1", customer_id: "C002", outcome: "replied", lot_key: "V0010", created_at: NOW });
    graph = await agent.graph({ knn: 3 });
  });
  afterAll(async () => db?.close());

  it("validates against the schema with every METHOD present", () => {
    const report = graph.validate();
    expect(report.errors).toEqual([]);
    const stats = graph.stats() as { nodes: Record<string, number>; edges: Record<string, number>; release_id: string };
    expect(stats.release_id).toBe("vr-6.0.0-e1");
    for (const label of ["Customer", "CustomerProfile", "CustomerCluster", "Lot", "VehicleCluster", "Inquiry", "Search", "Dispatch", "Feedback"]) expect(stats.nodes[label], label).toBeGreaterThan(0);
    for (const e of ["Customer-HAS_PROFILE->CustomerProfile", "Lot-IN_CLUSTER->VehicleCluster", "CustomerCluster-MATCHES->VehicleCluster", "Search-RANKED->Lot", "Search-PRODUCED->Dispatch", "Dispatch-SENT_TO->Customer", "Feedback-ABOUT->Lot"]) expect(stats.edges[e], e).toBeGreaterThan(0);
    expect(graph.nodes("Inquiry").every((n) => n.properties.text === undefined)).toBe(true); // no personal data
  });

  it("refuses vectors of another release", () => {
    const dir = mkdtempSync(join(tmpdir(), "crm-graph-"));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    const g = VectorGraph.readJsonl(graph.writeJsonl(dir).nodes.replace(/nodes\.jsonl$/, ""));
    expect(g.validate().errors).toEqual([]);
    g.nodes("Lot")[0]!.properties.release_id = "vr-6.0.0-e2";
    expect(g.validate().errors.join(" ")).toMatch(/another release/);
  });

  it("supports T-block vector search over lots", () => {
    const search = graph.nodes("Search")[0]!;
    const hits = graph.vectorSearch("Lot", "t_embedding", search.vectors.t_embedding!, 3);
    expect(hits).toHaveLength(3);
    expect(hits[0]!.similarity).toBeGreaterThanOrEqual(hits[2]!.similarity);
  });

  it("loads through a Cypher session: DDL first, then batched upserts", async () => {
    const calls: Array<{ q: string; params?: Record<string, unknown> }> = [];
    const counts = await loadGraph(graph, { run: (q, params) => calls.push({ q, params }) }, { replace: true, batchSize: 50 });
    expect(calls[0]!.q).toMatch(/DETACH DELETE/);
    expect(calls[1]!.q).toMatch(/^CREATE CONSTRAINT/);
    expect(calls.some((c) => c.q.includes("MERGE (n:Lot {lot_key: row.key})"))).toBe(true);
    expect(calls.some((c) => c.q.includes("MERGE (a)-[r:PURCHASED {purchase_id: row.merge_value}]->(b)"))).toBe(true);
    expect(counts.statements).toBe(calls.length);
  });
});
