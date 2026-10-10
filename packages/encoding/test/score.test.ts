import { describe, expect, it } from "vitest";
import { BLOCKS, TOTAL_DIM, WEIGHT_PROFILES, block, cosine, decodeF32, encodeF32, presentBlocks, referenceScore, toWeightedSpace, weightedMean } from "@crm/encoding";

function vec(fill: Partial<Record<"V" | "C" | "O" | "T" | "N" | "S", number[]>>): Float64Array {
  const v = new Float64Array(TOTAL_DIM);
  for (const [id, values] of Object.entries(fill)) {
    const spec = block(id as "V");
    values!.forEach((x, i) => (v[spec.offset + i] = x));
  }
  return v;
}

describe("v6 layout", () => {
  it("covers 576 slots without gaps and matches the codebook offsets", () => {
    let next = 0;
    for (const b of BLOCKS) {
      expect(b.offset).toBe(next);
      next += b.dim;
    }
    expect(next).toBe(TOTAL_DIM);
    expect(block("T")).toEqual({ id: "T", offset: 176, dim: 256 });
    expect(block("C")).toEqual({ id: "C", offset: 64, dim: 72 });
  });

  it("keeps the codebook weight profiles", () => {
    expect(WEIGHT_PROFILES.search).toEqual({ T: 1.0, C: 0.6, V: 0.6, N: 0.5, O: 0.3, S: 0.2 });
    expect(WEIGHT_PROFILES.buyer_text.T).toBe(1);
  });
});

describe("weighted score", () => {
  it("is Σ w² cos ÷ Σ w² over blocks both vectors have", () => {
    const a = vec({ T: [1, 0], C: [1, 0] });
    const b = vec({ T: [1, 0], C: [0, 1], S: [1] });
    // T cos 1 (w² 1), C cos 0 (w² 0.36), S missing in a -> excluded
    expect(referenceScore(a, b, WEIGHT_PROFILES.search)).toBeCloseTo(1 / 1.36, 12);
    // C share with only T and C present = 0.36 / 1.36 = 26.5% (PRD §3 R1)
    expect(0.36 / 1.36).toBeCloseTo(0.2647, 4);
  });

  it("returns 0 when no weighted block is shared", () => {
    expect(referenceScore(vec({ T: [1] }), vec({ S: [1] }), WEIGHT_PROFILES.search)).toBe(0);
    expect(referenceScore(vec({ C: [1] }), vec({ C: [1] }), WEIGHT_PROFILES.buyer_text)).toBe(0);
  });

  it("weighted space cosine equals the score when the block sets match", () => {
    const a = vec({ V: [0.2, 0.9, 0.1], C: [1, 0, 0.5], T: [0.3, 0.1, 0.7, 0.2], N: [0.5, 0.5] });
    const b = vec({ V: [0.1, 0.8, 0.3], C: [0.8, 0.1, 0.4], T: [0.2, 0.4, 0.6, 0.1], N: [0.9, 0.1] });
    const w = WEIGHT_PROFILES.search;
    expect(cosine(toWeightedSpace(a, w), toWeightedSpace(b, w))).toBeCloseTo(referenceScore(a, b, w), 12);
    expect(presentBlocks(a)).toEqual(["V", "C", "T", "N"]);
  });

  it("averages lot vectors into a unit customer preference vector", () => {
    const m = weightedMean([vec({ T: [1, 0] }), vec({ T: [0, 1] })], [1, 2.5]);
    expect(Math.hypot(...m)).toBeCloseTo(1, 12);
    expect((m[177] ?? 0) / (m[176] ?? 1)).toBeCloseTo(2.5, 12);
  });

  it("rejects vectors of the wrong size", () => {
    expect(() => referenceScore(new Float64Array(10), vec({}), WEIGHT_PROFILES.search)).toThrow(/576/);
  });
});

describe("float32 codec", () => {
  it("round-trips bit-exactly (AC-15)", () => {
    const values = Float32Array.from({ length: 256 }, (_, i) => Math.fround(Math.sin(i) / (i + 1)));
    const back = decodeF32(encodeF32(values), 256);
    expect(Buffer.from(back.buffer).equals(Buffer.from(values.buffer))).toBe(true);
    expect(encodeF32(values)).toHaveLength(1368);
    expect(() => decodeF32(encodeF32(values), 576)).toThrow(/576/);
  });
});
