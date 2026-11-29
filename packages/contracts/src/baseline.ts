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

/**
 * The enc-2.1.0 embedder as found in the encoder repository (PRD §3 D8, Q22 ②③):
 * embed.py / search.py / config.py. The CRM runs this same image as its sidecar.
 */
export const AAA_EMBEDDER_BASELINE = Object.freeze({
  model_id: "Snowflake/snowflake-arctic-embed-l-v2.0",
  model_file: "model_int8.onnx",
  language: "python",
  runtime: Object.freeze({ python: "3 (venv)", onnxruntime: "CPU", tokenizers: "huggingface tokenizers", numpy: "yes" }),
  pooling: Object.freeze({ where: "onnx_graph", output: "sentence_embedding", kind: "cls" }),
  projection: Object.freeze({ mrl_dim: 256, then: "l2" }),
  max_length: 512,
  text_normalization: "none",
  prefix: Object.freeze({ document: "", query: "query: " }),
  inference_mode: Object.freeze({
    document: Object.freeze({ batch_size: 32, padding: true, pad_token_id: 1 }),
    query: Object.freeze({ batch_size: 1, padding: false }),
  }),
  cache_key: "text_key",
} as const);

/**
 * What the enc-2.1.0 collector records for X3 prices (Q22 ④): 희망가 yes, own-win flag and
 * transaction kind no - lots that need them are not offered until the collector adds them.
 */
export const AAA_COLLECTOR_FIELDS = Object.freeze({
  hope_manwon: true,
  won_by_us: false,
  transaction_kind: false,
  transaction_manwon: false,
} as const);
