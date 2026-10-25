/**
 * Kit 0.12.8: the norm/ stand-in's live scope - several AAA days merged into one (trial/aaa-parse.ts mergeAaaDays, owner
 * ① "경매 진행 중 또는 경매 진행 예정(출품 확정 분) 전체") - and a search hit's photo reference from X5 /x5/thumbs
 * (cloud/hit-photos.ts, owner ⑥). The cloud bridge runs both end to end in cloud.test.ts. Synthetic data only.
 */
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { hitPhotoOf, hitPhotos, parseHitPhotos } from "../src/cloud/hit-photos.js";
import { discoverAaaDays, loadAaaDay } from "../src/trial/aaa-files.js";
import { mergeAaaDays, type AaaDay, type TrialLot } from "../src/trial/aaa-parse.js";
import { buildTrialWorld } from "../src/trial/world-core.js";
import type { ThumbList, ThumbSource } from "../src/x5/thumbs.js";

const FIXTURES = fileURLToPath(new URL("./fixtures/aaa", import.meta.url));
const loadDay = async (): Promise<AaaDay> => loadAaaDay((await discoverAaaDays(FIXTURES)).days[0]!);
/** The fixture day as another date: every lot on it, its round renamed when `round` is given (other lot keys). */
const asDay = (day: AaaDay, date: string, round?: string): AaaDay => {
  const key = (k: string) => (round ? k.replace(/^(kcar\|R|glovis\||kolon\|)[^|]+\|/u, `$1${round}|`) : k);
  const lots = day.lots.map((l): TrialLot => ({ ...l, lot_key: key(l.lot_key), auction_date: date }));
  return {
    ...day,
    date,
    lots,
    real: new Map([...day.real].map(([k, v]) => [key(k), v])),
    text_keys: new Map([...day.text_keys].map(([k, v]) => [key(k), v])),
    warnings: [`warning of ${date}`],
  };
};

describe("several AAA days as one (mergeAaaDays)", () => {
  it("keeps every lot with its own auction day; a lot key on two days once: still to come on the nearest day > today with no result > passed > any other (the newest copy)", async () => {
    const base = await loadDay();
    const today = "2026-10-11";
    const merged = mergeAaaDays([asDay(base, "2026-10-16"), asDay(base, "2026-10-11", "9001"), asDay(base, "2026-10-12")], today);
    expect(merged.date).toBe("2026-10-11"); // the first day names it
    const of = (key: string) => merged.lots.filter((l) => l.lot_key === key).map((l) => l.auction_date);
    // no result: the nearest day to come, not D+5
    expect(of("kcar|R1004|172|B|2001")).toEqual(["2026-10-12"]);
    // today's own round (other keys): kept, on today
    expect(of("kcar|R9001|172|B|2001")).toEqual(["2026-10-11"]);
    // sold (낙찰) and passed (유찰): the newest copy
    expect(of("kcar|R1004|172|B|2002")).toEqual(["2026-10-16"]);
    expect(of("kcar|R1004|172|A|1003")).toEqual(["2026-10-16"]);
    // every key once, the vectors and text keys of the copy kept
    expect(new Set(merged.lots.map((l) => l.lot_key)).size).toBe(merged.lots.length);
    expect(merged.real.size).toBe(merged.lots.filter((l) => l.vector_source === "v6").length);
    expect(merged.warnings).toEqual(expect.arrayContaining(["2026-10-11: warning of 2026-10-11", expect.stringMatching(/^여러 날짜 파일에 같은 출품 \d+건 — 하나만 \(가까운 예정 > 오늘 > 유찰\)$/u)]));
    expect(merged.files).toHaveLength(base.files.length * 3);
    // one world, its release named by the tag; each lot judged on its own day
    const w = buildTrialWorld(merged, { dir: "x", dates: [], ignored: [], tag: "live-2026-10-11_2026-10-16" });
    expect(w.release.release_id).toBe(`trial-live-2026-10-11_2026-10-16-${w.vector_source}`);
    expect(w.byKey.get("kcar|R1004|172|B|2001")!.auction_date).toBe("2026-10-12");
  });

  it("cuts node ids to the dashboard's 12-hex prefixes when not every day has its full lot_norm ids (one chain for one node)", async () => {
    const base = await loadDay();
    const full = asDay(base, "2026-10-12");
    expect(full.node_ids).toBe("full");
    const short: AaaDay = { ...asDay(base, "2026-10-13", "9002"), node_ids: "dashboard", lots: asDay(base, "2026-10-13", "9002").lots.map((l) => ({ ...l, nodes: l.nodes ? { w: l.nodes.w.slice(0, 12), d: l.nodes.d.slice(0, 12), i: l.nodes.i.slice(0, 12), c: l.nodes.c.slice(0, 12), o: l.nodes.o.slice(0, 12) } : null })) };
    const merged = mergeAaaDays([full, short], "2026-10-11");
    expect(merged.node_ids).toBe("dashboard");
    expect(merged.lots.every((l) => !l.nodes || Object.values(l.nodes).every((id) => id.length <= 12))).toBe(true);
    // the cached day itself is left as it was (other worlds share it)
    expect(full.lots.some((l) => l.nodes && l.nodes.w.length === 32)).toBe(true);
    expect(mergeAaaDays([full, asDay(base, "2026-10-14", "9003")], "2026-10-11").node_ids).toBe("full");
    expect(() => mergeAaaDays([], "2026-10-11")).toThrow();
  });
});

describe("a search hit's photo reference (X5 /x5/thumbs)", () => {
  const NOW = new Date("2026-10-25T05:03:00Z"); // 14:03 KST
  const at = NOW.toISOString();
  const ok = (o: Partial<Extract<ThumbList, { ok: true }>>): ThumbList => ({ ok: true, seqs: [], photos: 0, where: null, ...o });

  it("reads one answer: kept or extracted = ok; listed but nothing kept = pending until the day after the auction, then expired; none listed; the collector's refusals", () => {
    expect(hitPhotoOf(ok({ seqs: [1, 2], photos: 12, where: "thumbs", kept: 12, extracted: 0 }), "2026-10-26", NOW)).toEqual({ count: 12, kept: 12, extracted: 0, state: "ok", at });
    expect(hitPhotoOf(ok({ seqs: [3], photos: 12, where: "photos", kept: 0, extracted: 1 }), "2026-10-01", NOW)).toMatchObject({ state: "ok", extracted: 1 });
    // a stand-in without the counts: what `where` says
    expect(hitPhotoOf(ok({ seqs: [1, 2], photos: 2, where: "thumbs" }), null, NOW)).toMatchObject({ state: "ok", kept: 2, extracted: 0 });
    // the collector's own rule (/x5/thumb 404 reason): the thumbs stay until the day after the auction
    expect(hitPhotoOf(ok({ photos: 12 }), "2026-10-24", NOW)).toMatchObject({ state: "pending", count: 12 });
    expect(hitPhotoOf(ok({ photos: 12 }), "2026-10-23", NOW)).toMatchObject({ state: "expired", count: 12 });
    expect(hitPhotoOf(ok({ photos: 12 }), null, NOW)).toMatchObject({ state: "pending" });
    expect(hitPhotoOf(ok({ photos: 0 }), "2026-10-26", NOW)).toMatchObject({ state: "none", count: 0 });
    expect(hitPhotoOf(ok({ photos: null }), "2026-10-26", NOW)).toMatchObject({ state: "none", count: null });
    for (const [kind, state] of [["unknown_lot", "unknown_lot"], ["not_supported", "unsupported"], ["network", "error"], ["auth", "error"], ["forbidden", "error"], ["bad", "error"], ["busy", "error"]] as const) {
      expect(hitPhotoOf({ ok: false, kind }, null, NOW), kind).toEqual({ count: null, kept: 0, extracted: 0, state, at });
    }
  });

  it("asks once per lot key, a few at a time; 'off' without a source; X5 out of reach three times in a row stops the asking; the time for photos runs out", async () => {
    const lots = (n: number) => Array.from({ length: n }, (_, i) => ({ lot_key: `kcar|R1004|172|B|${2001 + i}`, auction_date: "2026-10-26" }));
    expect([...(await hitPhotos(null, lots(2), NOW)).values()]).toEqual([
      { count: null, kept: 0, extracted: 0, state: "off", at },
      { count: null, kept: 0, extracted: 0, state: "off", at },
    ]);
    let live = 0;
    let most = 0;
    const calls: string[] = [];
    const slow: ThumbSource = {
      list: async (k) => {
        calls.push(k);
        most = Math.max(most, ++live);
        await new Promise((r) => setTimeout(r, 5));
        live -= 1;
        return ok({ seqs: [1], photos: 1, where: "thumbs", kept: 1, extracted: 0 });
      },
      photo: async () => ({ ok: false, kind: "bad" }),
    };
    const twice = [...lots(6), ...lots(2)];
    const got = await hitPhotos(slow, twice, NOW, { ratePerSecond: 1000 });
    expect([got.size, calls.length, most]).toEqual([6, 6, 3]);
    // out of reach: three in a row, then nobody is asked (one at a time to count them)
    const down: string[] = [];
    const gone: ThumbSource = { list: async (k) => (down.push(k), { ok: false, kind: "network" }), photo: async () => ({ ok: false, kind: "bad" }) };
    const g = await hitPhotos(gone, lots(6), NOW, { concurrency: 1, ratePerSecond: 1000 });
    expect([down.length, [...g.values()].every((p) => p.state === "error")]).toEqual([3, true]);
    // an answer about the collector itself (refused · too old): asked once, the rest take its state; an unknown lot is per lot
    for (const [kind, state] of [["auth", "error"], ["forbidden", "error"], ["not_supported", "unsupported"]] as const) {
      const asked: string[] = [];
      const src: ThumbSource = { list: async (k) => (asked.push(k), { ok: false, kind }), photo: async () => ({ ok: false, kind: "bad" }) };
      const r = await hitPhotos(src, lots(6), NOW, { concurrency: 1, ratePerSecond: 1000 });
      expect([kind, asked.length, [...r.values()].map((p) => p.state)]).toEqual([kind, 1, Array(6).fill(state)]);
    }
    // the workers still waiting their turn see it too: at the default 3 at a time, still asked once
    const once: string[] = [];
    const r3 = await hitPhotos({ list: async (k) => (once.push(k), { ok: false, kind: "not_supported" }), photo: async () => ({ ok: false, kind: "bad" }) }, lots(6), NOW);
    expect([once.length, [...r3.values()].map((p) => p.state)]).toEqual([1, Array(6).fill("unsupported")]);
    const unknown: string[] = [];
    const u = await hitPhotos({ list: async (k) => (unknown.push(k), { ok: false, kind: "unknown_lot" }), photo: async () => ({ ok: false, kind: "bad" }) }, lots(4), NOW, { concurrency: 1, ratePerSecond: 1000 });
    expect([unknown.length, [...u.values()].every((p) => p.state === "unknown_lot")]).toEqual([4, true]);
    // a source that throws is that lot's error; a lookup past the time for photos is too
    const thrown = await hitPhotos({ list: async () => Promise.reject(new Error("x")), photo: async () => ({ ok: false, kind: "bad" }) }, lots(1), NOW);
    expect([...thrown.values()][0]!.state).toBe("error");
    const stuck = await hitPhotos({ list: () => new Promise<ThumbList>(() => {}), photo: async () => ({ ok: false, kind: "bad" }) }, lots(2), NOW, { budgetMs: 30 });
    expect([...stuck.values()].map((p) => p.state)).toEqual(["error", "error"]);
  });

  it("reads a stored snapshot back only when it is one (counts and a known state)", () => {
    const p = { count: 3, kept: 3, extracted: 0, state: "ok", at };
    expect(parseHitPhotos(p)).toEqual(p);
    expect(parseHitPhotos({ ...p, count: null })).toEqual({ ...p, count: null });
    for (const bad of [null, [], "ok", { ...p, state: "fine" }, { ...p, kept: -1 }, { ...p, extracted: 1.5 }, { ...p, at: 1 }, { ...p, count: "3" }]) expect(parseHitPhotos(bad), JSON.stringify(bad)).toBeNull();
    // nothing but the five fields comes back (a lot key or a photo number never does)
    expect(parseHitPhotos({ ...p, lot_key: "kcar|R1004|172|B|2001", seqs: [1, 2, 3] })).toEqual(p);
  });
});
