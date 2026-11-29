import { Inquiry, LotPrice } from "@crm/contracts";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { approvalContext, internalTable } from "../src/admin/approvals.js";
import { importWorkspace, MessageRepository, type Db } from "../src/storage/index.js";
import { ConsentWithdrawnError, CRMAgent } from "../src/v6/index.js";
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

    // inquiries processed, searches stored, dispatch plans waiting for approval - nothing enqueued yet (PRD Q24)
    expect((await agent.repo.listAllInquiries()).filter((q) => q.status === "new")).toEqual([]);
    expect((await agent.repo.listSearches()).length).toBe(6);
    const dispatches = await agent.pendingDispatches();
    expect(dispatches.length).toBeGreaterThan(0);
    expect(dispatches.every((d) => d.status === "pending_approval")).toBe(true);
    expect((await db.query("SELECT 1 FROM crm_outbox")).rows).toEqual([]);
    expect(cycle.targeted.some((t) => t.queued > 0)).toBe(true); // e-mail customers / outside the window go to sales
    // a person approves all but one; approval enqueues the claim-check message, rejection nothing
    const [rejected, ...approved] = dispatches;
    await agent.rejectDispatch(rejected!.dispatch_id, { by: "operator", note: "wrong lots" });
    for (const d of approved) await agent.approveDispatch(d.dispatch_id, { by: "operator" });
    await expect(agent.approveDispatch(rejected!.dispatch_id, { by: "operator" })).rejects.toThrow(/already rejected/);
    await expect(agent.approveDispatch(dispatches[0]!.dispatch_id, { by: "  " })).rejects.toThrow(/approver/);
    expect(await agent.pendingDispatches()).toEqual([]);
    const outbox = await db.query<{ routing_key: string; payload: { dispatch_id: string } }>("SELECT routing_key, payload FROM crm_outbox ORDER BY id");
    expect(outbox.rows.map((m) => m.payload.dispatch_id)).toEqual(approved.map((d) => d.dispatch_id));
    for (const m of outbox.rows) {
      expect(m.routing_key).toMatch(/^dispatch\./);
      expect(Object.keys(m.payload)).toEqual(["dispatch_id"]); // the body stays in the CRM database
    }
    expect(cycle.report.n_events).toBe(52);
    expect(cycle.report.needs_recluster).toBe(false);
  });

  it("targets the other inquiries when one throws; that one stays new; a body type named like a prototype member is unresolved", async () => {
    const w = fixtureWorld();
    const search = { search: (req: Parameters<typeof w.search.search>[0]) => (req.origin.inquiry_id === "Q-FAIL" ? Promise.reject(Object.assign(new Error("x2 down"), { name: "SearchDown" })) : w.search.search(req)) };
    const agent = new CRMAgent({ db, lots: w.lotSource, search, embedder: w.embedder, now: () => NOW });
    const extra = (inquiry_id: string, body_types: string[]) => Inquiry.parse({ inquiry_id, customer_id: "C002", created_at: "2026-10-09T08:00:00Z", text: "SUV 2019", body_types, year_min: 2019 });
    await agent.repo.upsertInquiry(extra("Q-FAIL", ["suv"]));
    await agent.repo.upsertInquiry(extra("Q-PROTO", ["constructor", "__proto__", "toString"]));
    const cycle = await agent.runCycle();
    expect(cycle.failed).toEqual([{ inquiry_id: "Q-FAIL", error: "SearchDown" }]);
    expect(cycle.targeted).toHaveLength(7);
    expect((await agent.repo.listAllInquiries()).filter((q) => q.status === "new").map((q) => q.inquiry_id)).toEqual(["Q-FAIL"]);
    const proto = (await agent.repo.listSearches()).find((s) => (s as { inquiry_id?: string }).inquiry_id === "Q-PROTO") as unknown as { scope: { unresolved: string[]; classes: string[] }; queued_for_sales: unknown[] };
    expect(proto.scope).toMatchObject({ classes: [], unresolved: ["constructor", "__proto__", "tostring"] });
    expect(proto.queued_for_sales).toEqual([{ customer_id: "C002", reason: "MODEL_UNRESOLVED" }]);
  });

  it("never plans for, or approves a plan to, a customer who withdrew consent after asking", async () => {
    const { agent } = agentFor();
    await agent.profile();
    const q = (await agent.repo.listAllInquiries()).find((x) => x.status === "new" && x.customer_id === "C002") ?? (await agent.repo.listAllInquiries()).find((x) => x.status === "new")!;
    const first = await agent.target(q);
    const own = first.dispatches.find((d) => d.recipient_ids[0] === q.customer_id);
    expect(own).toBeDefined();
    // the customer says STOP while the plan waits: approving it is refused, rejecting it still works
    const messages = new MessageRepository(db);
    await messages.addConsent({ customer_id: q.customer_id, channel: "whatsapp", purpose: "all", status: "revoked", method: "opt_out_keyword", evidence: "M-test", recorded_by: "test", at: NOW });
    await expect(agent.approveDispatch(own!.dispatch_id, { by: "operator" })).rejects.toThrow(ConsentWithdrawnError);
    await agent.rejectDispatch(own!.dispatch_id, { by: "operator", note: "opted out" });
    expect((await db.query("SELECT 1 FROM crm_outbox")).rows).toEqual([]);
    // a new run makes no plan for them; sales sees why
    const again = await agent.target(q);
    expect(again.dispatches.map((d) => d.recipient_ids[0])).not.toContain(q.customer_id);
    expect(again.queued_for_sales).toContainEqual({ customer_id: q.customer_id, reason: "OPTED_OUT" });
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

  it("carries the X3 VIS to the stored lots and the approval card, prints it as 재고번호 for own stock only, and never sends it to X2, the embedder, a log or the derived state (Q34)", async () => {
    const { w, agent } = agentFor();
    // made-up VIS for every lot; VX001 (the Santa Fe for Q0066) was bought outside an auction - G9's own stock
    const visOf = new Map(w.lots.map((l, i) => [l.lot_key, `TZ${100_000 + i}`] as const));
    w.search.vis = new Map(visOf);
    const own = w.lots.find((l) => l.lot_key === "VX001")!;
    own.price = LotPrice.parse({ ...own.price!, status: "실거래가", result: null, transaction_manwon: 1_900, transaction_kind: "매입" });
    const ownVis = visOf.get("VX001")!;
    const embedded: string[] = [];
    const embed = w.embedder.embedQueries.bind(w.embedder);
    w.embedder.embedQueries = async (texts) => (embedded.push(...texts), embed(texts));
    const spies = (["log", "info", "warn", "error"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    // a customer quoting a stock number back: their text stays in the CRM, the copy that is embedded has it redacted
    await agent.repo.upsertInquiry(Inquiry.parse({ inquiry_id: "Q-VIS", customer_id: "C002", created_at: "2026-10-09T08:00:00Z", text: `싼타페 재고번호 ${ownVis} 아직 있나요? ${visOf.get("V0010")}`, models: ["santa fe"] }));
    try {
      await agent.runCycle();
      expect((await agent.repo.getInquiry("Q-VIS"))!.text).toContain(ownVis);
      expect(embedded.some((t) => t.includes("재고번호: [STOCK]"))).toBe(true);
      await agent.buildBook();
      const graph = await agent.graph();

      // stored: the VIS of every saved lot; 재고번호 only on the own stock
      const rows = (await db.query<{ vehicle_id: string; vis: string | null; stock_no: string | null }>("SELECT vehicle_id, vis, stock_no FROM crm_lots WHERE vis IS NOT NULL ORDER BY vehicle_id")).rows;
      expect(rows.length).toBeGreaterThan(1);
      for (const r of rows) expect(r.vis, r.vehicle_id).toBe(visOf.get(r.vehicle_id));
      expect(rows.filter((r) => r.stock_no !== null)).toEqual([{ vehicle_id: "VX001", vis: ownVis, stock_no: ownVis }]);
      expect((await agent.repo.lotsByVis(ownVis.toLowerCase(), { stock: true })).map((v) => v.vehicle_id)).toEqual(["VX001"]);
      const upcoming = rows.find((r) => r.vehicle_id !== "VX001")!;
      expect(await agent.repo.lotsByVis(upcoming.vis!, { stock: true })).toEqual([]);
      expect((await agent.repo.lotsByVis(upcoming.vis!)).map((v) => v.vis)).toEqual([upcoming.vis]);

      // the customer body: 재고번호 on the own stock line, no VIS of an auction lot before purchase
      const pending = await agent.pendingDispatches();
      const q66 = pending.find((d) => d.inquiry_id === "Q0066" && (d.lot_keys as string[]).includes("VX001"))!;
      expect(q66).toBeDefined();
      expect(String(q66.body)).toMatch(new RegExp(`(재고번호|stock no\\.) ${ownVis}`));
      const others = [...visOf].filter(([k]) => k !== "VX001").map(([, v]) => v);
      for (const d of pending) for (const v of others) expect(String(d.body), `${d.dispatch_id} ${v}`).not.toContain(v);
      const items = q66.items as Array<{ lot_key: string; vis: string | null }>;
      expect(items.map((i) => [i.lot_key, i.vis])).toEqual(items.map((i) => [i.lot_key, i.lot_key === "VX001" ? ownVis : null]));

      // the approval card shows the VIS of each lot as its identifier
      const card = internalTable(q66, await approvalContext(agent.repo, [q66]));
      for (const k of q66.lot_keys as string[]) expect(card).toContain(`<code>${visOf.get(k)}</code>`);

      // never in an X2 request, an embedder input, a log line, the derived state, the vector book or the graph
      const outside = [JSON.stringify(w.search.requests), JSON.stringify(embedded), JSON.stringify(spies.flatMap((s) => s.mock.calls)), JSON.stringify(await agent.state()), JSON.stringify(await agent.book()), JSON.stringify(graph)];
      for (const v of visOf.values()) for (const [i, text] of outside.entries()) expect(text, `${i} ${v}`).not.toContain(v);
    } finally {
      for (const s of spies) s.mockRestore();
    }
  });
});
