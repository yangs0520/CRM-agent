/**
 * AUTO AUCTION ANALYSIS versions in service, shared by the user on 2026-10-10
 * (PRD §3 D7): codebook 6.0.0 and encoder enc-2.1.0. The first vector release
 * (`vr-6.0.0-e1`) is built from these. Version differences are observed and
 * reported, never used to refuse a request (PRD §3 R4).
 */
import type { CodebookRef } from "./messages.js";

export interface ReleaseBaseline {
  codebook: CodebookRef;
  encoder_version: string;
  release_id: string;
}

export const AAA_BASELINE: Readonly<ReleaseBaseline> = Object.freeze({
  codebook: Object.freeze({
    version: "6.0.0",
    layout_sha256: "7de872234ea9b8307dad1cd0d2493cc6b3709be4a6435e2d0049f30b35e20e82",
    space_id: "auction-v5-576",
  }),
  encoder_version: "enc-2.1.0",
  release_id: "vr-6.0.0-e1",
});
