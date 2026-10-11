import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import * as shim from "../browser/node-crypto.js";
import { bundleTrialPage, fixtureJson, trialPageHtml } from "../scripts/build-trial-page.mjs";
import { buildAaaDay, type VectorFileSource } from "../src/trial/aaa-parse.js";
import { TRIAL_CSS } from "../src/trial/pages.js";
import { STANDIN_T_LABEL } from "../src/trial/standin.js";
import { buildTrialWorld } from "../src/trial/world-core.js";
import { openTrialWorld } from "../src/trial/world.js";

const FIXTURES = fileURLToPath(new URL("./fixtures/aaa", import.meta.url));

describe("trial web page (시험 페이지, PRD Q24)", () => {
  it("bundles the shared code for the browser and allows only its own script, no connections", async () => {
    const script = await bundleTrialPage();
    expect(script).not.toMatch(/<\/script/i);
    const { html, csp } = trialPageHtml({ script, trialCss: TRIAL_CSS, tLabel: STANDIN_T_LABEL, fixture: fixtureJson() });
    const hash = createHash("sha256").update(script, "utf8").digest("base64");
    expect(csp).toContain(`script-src 'sha256-${hash}'`);
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("connect-src 'none'");
    expect(html).toContain(`<meta http-equiv="Content-Security-Policy" content="${csp}">`);
    // nothing loaded from elsewhere, one executable script
    expect(html).not.toMatch(/\s(src|href)=/);
    expect(html.match(/<script>/g)).toHaveLength(1);
    expect(html).toContain("내부 매입 검토용 — 외부 공유 금지");
    // the page never sends: no fetch / XHR / beacon / websocket in the bundle
    expect(script).not.toMatch(/\bfetch\(|XMLHttpRequest|sendBeacon|WebSocket/);
  });

  it("has the message classification tab: the keyword-rule classifier only - no database, no learned model", async () => {
    const script = await bundleTrialPage();
    const { html } = trialPageHtml({ script, trialCss: TRIAL_CSS, tLabel: STANDIN_T_LABEL, fixture: fixtureJson() });
    expect(html).toContain('<button type="button" data-tab="classify">메시지 분류 시험</button>');
    expect(html).toContain("<h3>메시지 분류 시험</h3>");
    expect(script).toContain("메시지 분류 시험");
    // the classifier's own lexicon is in the bundle; storage, the learned model and Claude are not
    expect(script).toContain("photographies?");
    expect(script).not.toMatch(/crm_messages|crm_classifier_models|predictMessageLabels|beta\.messages/);
  });

  it("shows the search mode, the 4.1 stages and the picks grouped 차종·세대 > 하위군 in the inquiry test", async () => {
    const script = await bundleTrialPage();
    for (const s of ["4.1 탐색 단계", "검색 방식", "차종·세대 키", "추천 ", " — 차종·세대 > 하위군", "▸ 하위군 ", "(CRM 재계산)", "고객 표시: ", "차종 지정 (model)", "아무거나 (anything)", "process_trace", "VIS (차량 식별키)", "VIS = 차량 식별키"]) expect(script, s).toContain(s);
  });

  it("embeds the made-up fixture day, which builds the same world as the files on disk", async () => {
    const fx = JSON.parse(fixtureJson()) as { date: string; dashboard: { name: string; text: string }; vectors: Array<{ kind: string; name: string; version: string; b64: string }> };
    expect(fx.date).toBe("2026-10-06");
    expect(fx.dashboard.text).toBe(readFileSync(`${FIXTURES}/norm/${fx.dashboard.name}`, "utf8"));
    const src = (v: (typeof fx.vectors)[number]): VectorFileSource => {
      const bytes = Buffer.from(v.b64, "base64");
      return {
        version: v.version,
        name: v.name,
        bytes: bytes.length,
        rows: async function* () {
          for (const line of gunzipSync(bytes).toString("utf8").split("\n")) if (line.trim()) yield JSON.parse(line) as unknown;
        },
      };
    };
    const day = await buildAaaDay({ date: fx.date, dashboard: fx.dashboard, lotNorms: fx.vectors.filter((v) => v.kind === "lot_norm").map(src), nodesFiles: fx.vectors.filter((v) => v.kind === "nodes").map(src) });
    const page = buildTrialWorld(day, { dir: "fixture", dates: [fx.date], ignored: [] });
    const disk = await openTrialWorld(FIXTURES);
    expect(page.lots.map((l) => l.lot_key)).toEqual(disk.lots.map((l) => l.lot_key));
    expect(page.release.release_id).toBe(disk.release.release_id);
    expect(page.vector_source).toBe("v6");
    expect(page.records.map((r) => Array.from(r.vector ?? []))).toEqual(disk.records.map((r) => Array.from(r.vector ?? [])));
  });

  it("the browser node:crypto shim matches Node", () => {
    for (const s of ["", "abc", "a".repeat(55), "a".repeat(56), "a".repeat(64), "a".repeat(119), "쏘렌토 디젤 2020", "crm-trial-standin-t/1"]) {
      expect(shim.createHash("sha256").update(s).digest("hex")).toBe(createHash("sha256").update(s).digest("hex"));
    }
    expect(shim.randomBytes(3).toString("hex")).toMatch(/^[0-9a-f]{6}$/);
    expect(shim.randomUUID()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});
