/**
 * VECTORBOOK v6 block layout and weight profiles (used_car_vector_codebook_v6.json:
 * `vector.blocks`, `vector.weight_profiles`). Read-only constants: the 576 layout
 * belongs to the encoder; the CRM never adds slots to it (PRD §3 R6).
 */
import type { BlockId, WeightProfileName } from "@crm/contracts";

export interface BlockSpec {
  readonly id: BlockId;
  readonly offset: number;
  readonly dim: number;
}

/** Graph blocks first (V·C·O), vector blocks after (T·N·S). */
export const BLOCKS: readonly BlockSpec[] = [
  { id: "V", offset: 0, dim: 64 },
  { id: "C", offset: 64, dim: 72 },
  { id: "O", offset: 136, dim: 40 },
  { id: "T", offset: 176, dim: 256 },
  { id: "N", offset: 432, dim: 16 },
  { id: "S", offset: 448, dim: 128 },
];
export const TOTAL_DIM = 576;
/** Node-prefix width of node_o (V⊕C⊕O) and the lot part (T⊕N⊕S) - 576 = 176 ⊕ 400. */
export const NODE_O_PREFIX = 176;
export const LOT_DIM = 400;

export type WeightProfile = Readonly<Record<BlockId, number>>;

export const WEIGHT_PROFILES: Readonly<Record<WeightProfileName, WeightProfile>> = {
  search: { T: 1.0, C: 0.6, V: 0.6, N: 0.5, O: 0.3, S: 0.2 },
  value: { T: 0.5, C: 0.6, V: 0.5, N: 1.5, O: 0.4, S: 0.3 },
  condition: { T: 0.2, C: 0.3, V: 0.0, N: 0.5, O: 0.2, S: 1.5 },
  buyer_text: { T: 1.0, C: 0.0, V: 0.0, N: 0.0, O: 0.0, S: 0.0 },
};

export function block(id: BlockId): BlockSpec {
  const spec = BLOCKS.find((b) => b.id === id);
  if (!spec) throw new Error(`unknown block ${id}`);
  return spec;
}
