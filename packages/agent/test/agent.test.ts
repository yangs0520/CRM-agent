import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { importWorkspace, type Db } from "../src/storage/index.js";
import { CRMAgent } from "../src/v6/index.js";
import { openTestDb, resetTestDb } from "./helpers/db.js";
import { FakeEmbedder, fixtureWorld } from "./helpers/v6-fixtures.js";

// five hours after the newest sample inquiries, inside the 24h channel window (FR-6.10)
const NOW = "2026-10-09T12:00:00Z";
let db: Db;
beforeAll(async () => {
  db = await openTestDb();
});
beforeEach(async () => {
  await resetTestDb(db);
  await importWorkspace(db, new URL("../../../data/sample", import.meta.url).pathname);
});
afterAll(async () => db?.close());

function agentFor(w = fixtureWorld()) {
  return { w, agent: new CRMAgent({ db, lots: w.lotSource, search: w.search, embedder: w.embedder, now: () => NOW }) };
}

describe("CRMAgent on v6 inputs (PostgreSQL)", () => {
  it("runs a full cycle: profile, D-node clusters, match, target new inquiries, report", async () => {
    const { agent } = agentFor();
    const cycle = await agent.runCycle();
    expect(cycle.reprofiled).toBe(true);
    expect(cycle.reasons).toContain("no clusters yet");
    expect(cycle.targeted).toHaveLength(6); // the six inquiries with status "new"
    const state = await agent.state();
    expect(state.release_id).toBe("vr-6.0.0-e1");
    expect(state.customer_clusters.length).toBeGreaterThanOrEqual(2);
    expect(state.vehicle_clusters.every((v) => v.node_id.startsWith("D:"))).toBe(true);
    expect(state.match!.matches.length).toBe(state.customer_clusters.length * state.vehicle_clusters.length);

    // preferences are stored per release, never mixed
    const vectors = await agent.repo.listCustomerVectors("vr-6.0.0-e1");
    expect(vectors.length).toBeGreaterThan(10);
    expect(await agent.repo.listCustomerVectors("vr-6.0.0-e2")).toEqual([]);

    // inquiries processed, searches stored, dispatches with claim-check outbox messages
    expect((await agent.repo.listAllInquiries()).filter((q) => q.status === "new")).toEqual([]);
    expect((await agent.repo.listSearches()).length).toBe(6);
    const dispatches = await agent.repo.listDispatches();
    const outbox = await db.query<{ routing_key: string; payload: { dispatch_id: string } }>("SELECT routing_key, payload FROM crm_outbox ORDER BY id");
    expect(dispatches.length).toBeGreaterThan(0);
    expect(outbox.rows.length).toBe(dispatches.length);
    expect(cycle.targeted.some((t) => t.queued > 0)).toBe(true); // e-mail customers / outside the window go to sales
    for (const m of outbox.rows) {
      expect(m.routing_key).toMatch(/^dispatch\./);
      expect(Object.keys(m.payload)).toEqual(["dispatch_id"]); // the body stays in the CRM database
    }
    expect(cycle.report.n_events).toBe(52);
    expect(cycle.report.needs_recluster).toBe(false);
  });

  it("uses the admin markup of the moment for offers", async () => {
    const { agent } = agentFor();
    await agent.runCycle();
    const q = (await agent.repo.listAllInquiries()).find((x) => x.budget_max !== null)!;
    const before = await agent.target(q);
    await agent.settings.setOfferMarkup("2.0");
    const after = await agent.target(q);
    const common = before.lots.find((l) => after.lots.some((a) => a.lot_key === l.lot_key));
    if (common) expect(after.lots.find((a) => a.lot_key === common.lot_key)!.offer_price).toBeGreaterThan(common.offer_price);
    else expect(after.lots.length).toBeLessThanOrEqual(before.lots.length); // a higher markup leaves fewer lots inside the budget
  });

  it("applies feedback to the stored preference, affinity and lot status", async () => {
    const { agent } = agentFor();
    await agent.runCycle();
    const before = await agent.repo.getCustomerVector("C004", "vr-6.0.0-e1");
    const changes = await agent.feedback({ event_id: "FX1", customer_id: "C004", outcome: "purchased", lot_key: "V0010", created_at: NOW });
    expect(changes.lot_boost!.lot_key).toBe("V0010");
    expect(changes.affinity?.key).toMatch(/^\d+:D:/);
    const after = await agent.repo.getCustomerVector("C004", "vr-6.0.0-e1");
    expect(after!.vector).not.toEqual(before!.vector);
    expect(after!.n_inputs).toBe(before!.n_inputs + 1);
    const lot = (await agent.repo.listLots()).find((v) => v.vehicle_id === "V0010")!;
    expect(lot.status).toBe("sold");
  });

  it("re-profiles in the new space when the encoder release changes", async () => {
    const { w, agent } = agentFor();
    await agent.runCycle();
    // a new release: the embedder sidecar and the lots move to vr-6.0.0-e2
    const e2 = new FakeEmbedder({ ...w.embedder.releaseInfo, release_id: "vr-6.0.0-e2" });
    for (const l of w.lots) l.release_id = "vr-6.0.0-e2";
    const next = new CRMAgent({ db, lots: w.lotSource, search: w.search, embedder: e2, now: () => NOW });
    const cycle = await next.runCycle();
    expect(cycle.reprofiled).toBe(true);
    expect(cycle.reasons.join(" ")).toMatch(/release changed \(vr-6\.0\.0-e1 -> vr-6\.0\.0-e2\)/);
    expect((await next.repo.listCustomerVectors("vr-6.0.0-e2")).length).toBeGreaterThan(10);
    expect((await next.state()).release_id).toBe("vr-6.0.0-e2");
  });
});
