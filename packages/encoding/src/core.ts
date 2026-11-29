/**
 * The CRM's view of the shared encoding core (PRD §3 D5 · R5 · R6).
 *
 * The real implementation is the AUTO AUCTION ANALYSIS encoder package, pinned by
 * the signed release manifest. Embedding always runs in a separate process (the
 * embedder sidecar, same image as the encoder - PRD decision), so the CRM talks to
 * it over a local socket. Scoring uses the core's function; `ReferenceEncodingCore`
 * wires the codebook formula until the core package is installed in this repo.
 */
import { SidecarRelease, type WeightProfileName } from "@crm/contracts";
import { decodeF32 } from "./codec.js";
import { WEIGHT_PROFILES } from "./layout.js";
import { referenceScore, type Vector576 } from "./score.js";

/** Release the running embedder belongs to, incl. codebook and encoder versions (PRD §3 D7). */
export type ReleaseInfo = SidecarRelease;

export interface EmbedderClient {
  /** Query embeddings ("query: " prefix, CLS, first 256 of 1,024, L2) - one Float32Array(256) per text. */
  embedQueries(texts: readonly string[]): Promise<Float32Array[]>;
  release(): Promise<ReleaseInfo>;
}

export interface EncodingCore {
  embedder: EmbedderClient;
  score(a: Vector576, b: Vector576, profile: WeightProfileName): number;
}

export class ReferenceEncodingCore implements EncodingCore {
  constructor(readonly embedder: EmbedderClient) {}

  score(a: Vector576, b: Vector576, profile: WeightProfileName): number {
    return referenceScore(a, b, WEIGHT_PROFILES[profile]);
  }
}

/**
 * Client for the embedder sidecar on the CRM VM: POST {texts} to a loopback URL,
 * get back base64 float32 vectors plus the release it was built from. Customer
 * text never leaves the VM (PRD §3 D1).
 */
export class SidecarEmbedderClient implements EmbedderClient {
  constructor(
    private readonly baseUrl: string = "http://127.0.0.1:8790",
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    const host = new URL(baseUrl).hostname;
    if (!["127.0.0.1", "localhost", "[::1]", "::1"].includes(host)) {
      throw new Error(`the embedder sidecar must be on loopback, not ${host}`);
    }
  }

  async embedQueries(texts: readonly string[]): Promise<Float32Array[]> {
    const res = await this.fetchImpl(new URL("/v1/embed", this.baseUrl), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "query", texts }),
    });
    if (!res.ok) throw new Error(`embedder sidecar answered ${res.status}`);
    const body = (await res.json()) as { vectors: string[] };
    return body.vectors.map((v) => decodeF32(v, 256));
  }

  async release(): Promise<ReleaseInfo> {
    const res = await this.fetchImpl(new URL("/v1/release", this.baseUrl));
    if (!res.ok) throw new Error(`embedder sidecar answered ${res.status}`);
    return SidecarRelease.parse(await res.json());
  }
}
