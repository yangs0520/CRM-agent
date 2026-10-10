/**
 * Observe-only version comparison (PRD §3 R4 · D7). The CRM compares what a reply
 * or the embedder sidecar reports with the active release and turns differences
 * into warnings - it never refuses a search because of a version.
 */
import type { CodebookRef, ReleaseBaseline, WarningCode } from "@crm/contracts";

export interface EncoderVersionParts {
  major: number;
  minor: number;
  patch: number;
}

/** "enc-2.1.0" -> { major: 2, minor: 1, patch: 0 }; null when the string is not an encoder version. */
export function parseEncoderVersion(v: string): EncoderVersionParts | null {
  const m = /^enc-(\d+)\.(\d+)\.(\d+)$/.exec(v);
  return m ? { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]) } : null;
}

export interface ObservedRelease {
  release_id?: string;
  codebook?: Partial<CodebookRef>;
  encoder_version?: string;
  embedder_fingerprint?: string;
}

export interface ReleaseExpectation extends ReleaseBaseline {
  embedder_fingerprint?: string;
}

export interface VersionWarning {
  code: WarningCode;
  detail: string;
}

/** Differences between the expected release and what was observed, as warnings (empty = all equal). */
export function observeRelease(expected: ReleaseExpectation, observed: ObservedRelease): VersionWarning[] {
  const out: VersionWarning[] = [];
  const cb = observed.codebook;
  if (cb) {
    for (const key of ["version", "layout_sha256", "space_id"] as const) {
      const got = cb[key];
      if (got !== undefined && got !== expected.codebook[key]) {
        out.push({ code: "CODEBOOK_VERSION_DIFF", detail: `codebook ${key} ${got} != ${expected.codebook[key]}` });
      }
    }
  }
  if (observed.encoder_version !== undefined && observed.encoder_version !== expected.encoder_version) {
    const a = parseEncoderVersion(observed.encoder_version);
    const b = parseEncoderVersion(expected.encoder_version);
    const scope = a && b ? (a.major !== b.major ? "major" : a.minor !== b.minor ? "minor" : "patch") : "unparsed";
    out.push({ code: "ENCODER_VERSION_DIFF", detail: `encoder ${observed.encoder_version} != ${expected.encoder_version} (${scope})` });
  }
  if (expected.embedder_fingerprint && observed.embedder_fingerprint !== undefined && observed.embedder_fingerprint !== expected.embedder_fingerprint) {
    out.push({ code: "EMBEDDER_FINGERPRINT_DIFF", detail: "embedder fingerprint differs from the release manifest" });
  }
  return out;
}
