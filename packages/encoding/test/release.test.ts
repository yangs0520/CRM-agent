import { AAA_BASELINE, ReleaseManifest, SearchResponse, SidecarRelease } from "@crm/contracts";
import { describe, expect, it } from "vitest";
import { BLOCKS, TOTAL_DIM } from "../src/layout.js";
import { observeRelease, parseEncoderVersion } from "../src/release.js";

describe("AUTO AUCTION ANALYSIS baseline (PRD §3 D7)", () => {
  it("pins codebook 6.0.0 and encoder enc-2.1.0", () => {
    expect(AAA_BASELINE.codebook.version).toBe("6.0.0");
    expect(AAA_BASELINE.encoder_version).toBe("enc-2.1.0");
    expect(AAA_BASELINE.release_id).toBe(`vr-${AAA_BASELINE.codebook.version}-e1`);
    expect(AAA_BASELINE.codebook.layout_sha256).toMatch(/^7de872234ea9b830[0-9a-f]{48}$/);
  });

  it("the encoding layout is the 6.0.0 layout", () => {
    expect(TOTAL_DIM).toBe(576);
    expect(BLOCKS.map((b) => `${b.id}${b.offset}+${b.dim}`)).toEqual(["V0+64", "C64+72", "O136+40", "T176+256", "N432+16", "S448+128"]);
  });
});

describe("encoder version", () => {
  it("parses enc-MAJOR.MINOR.PATCH only", () => {
    expect(parseEncoderVersion("enc-2.1.0")).toEqual({ major: 2, minor: 1, patch: 0 });
    expect(parseEncoderVersion("2.1.0")).toBeNull();
    expect(parseEncoderVersion("enc-2.1")).toBeNull();
    expect(SidecarRelease.safeParse({ release_id: "r", embedder_fingerprint: "f", space_id: "s", codebook_version: "6.0.0", encoder_version: "v2" }).success).toBe(false);
  });

  it("is part of the manifest and the X3 reply", () => {
    expect(Object.keys(ReleaseManifest.shape)).toContain("encoder");
    expect(Object.keys(SearchResponse.shape)).toContain("encoder_version");
  });
});

describe("observe-only comparison", () => {
  const expected = { ...AAA_BASELINE, embedder_fingerprint: "sha256:abc" };

  it("is silent when everything matches the baseline", () => {
    expect(observeRelease(expected, { codebook: AAA_BASELINE.codebook, encoder_version: "enc-2.1.0", embedder_fingerprint: "sha256:abc" })).toEqual([]);
    expect(observeRelease(expected, {})).toEqual([]);
  });

  it("turns every difference into a warning, never an error", () => {
    const w = observeRelease(expected, {
      codebook: { version: "6.1.0", layout_sha256: "ffff" },
      encoder_version: "enc-2.2.0",
      embedder_fingerprint: "sha256:other",
    });
    expect(w.map((x) => x.code)).toEqual(["CODEBOOK_VERSION_DIFF", "CODEBOOK_VERSION_DIFF", "ENCODER_VERSION_DIFF", "EMBEDDER_FINGERPRINT_DIFF"]);
    expect(w[2]!.detail).toContain("(minor)");
    expect(observeRelease(expected, { encoder_version: "enc-3.0.0" })[0]!.detail).toContain("(major)");
  });
});
