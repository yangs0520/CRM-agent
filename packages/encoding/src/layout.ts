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

/** One C-block field (`vector.category_block_layout`, PRD 부록 C.1): its slots, in code order, inside the C block. */
export interface CFieldSpec {
  readonly field: string;
  readonly offset: number;
  readonly codes: readonly string[];
  /** Only `body_config` holds several codes; every other field is one-hot (× its weight) or masked. */
  readonly multi: boolean;
  /** Field weight w (`category_block_layout[].weight`): a partial C score weighs each requested field by w². */
  readonly weight: number;
}

export const C_FIELDS: readonly CFieldSpec[] = [
  { field: "manufacturer_tier", offset: 0, codes: ["MT_KOR_MASS", "MT_KOR_PREM", "MT_EU_PREM", "MT_EU_MASS", "MT_JP", "MT_US", "MT_EV", "MT_EXOTIC"], multi: false, weight: 1.2 },
  { field: "vehicle_kind", offset: 8, codes: ["VK_PASS", "VK_VAN", "VK_TRUCK", "VK_SPECIAL"], multi: false, weight: 0.8 },
  {
    field: "body_type",
    offset: 12,
    codes: ["BT_LIGHT", "BT_SUB", "BT_COMPACT", "BT_MID", "BT_LARGE_S", "BT_LARGE", "BT_SUV_S", "BT_SUV_M", "BT_SUV_L", "BT_RV", "BT_SPORT", "BT_TRUCK"],
    multi: false,
    weight: 1.0,
  },
  {
    field: "fuel_type",
    offset: 24,
    codes: ["FU_GAS", "FU_DSL", "FU_LPG", "FU_GAS_LPG", "FU_MHEV", "FU_HEV_G", "FU_HEV_D", "FU_PHEV", "FU_EV", "FU_FCEV", "FU_CNG", "FU_ETC"],
    multi: false,
    weight: 1.0,
  },
  { field: "transmission", offset: 36, codes: ["TR_AT", "TR_MT", "TR_CVT", "TR_DCT", "TR_SAT", "TR_RED"], multi: false, weight: 0.6 },
  { field: "drivetrain", offset: 42, codes: ["DR_FF", "DR_FR", "DR_AWD", "DR_PT"], multi: false, weight: 0.8 },
  { field: "body_config", offset: 46, codes: ["BC_VAN", "BC_SUPERCAB", "BC_DOUBLECAB", "BC_LONG", "BC_SPECIAL", "BC_LWB", "BC_CAMPER", "BC_WELFARE"], multi: true, weight: 0.8 },
  { field: "lifecycle", offset: 54, codes: ["LC_CUR", "LC_PREV", "LC_OLD", "LC_DISC"], multi: false, weight: 1.0 },
  { field: "production_region", offset: 58, codes: ["PR_KR", "PR_NA", "PR_EU", "PR_JP", "PR_CN", "PR_ETC"], multi: false, weight: 0.0 },
  { field: "color4", offset: 64, codes: ["CG_WHITE", "CG_BLACK", "CG_GRAYSILVER", "CG_CHROMATIC"], multi: false, weight: 0.5 },
  { field: "usage4", offset: 68, codes: ["UH_PRIVATE", "UH_RENT", "UH_BIZ", "UH_GOV"], multi: false, weight: 1.0 },
];

/**
 * Price-impact values of the option codes the CRM parser emits (`vector.option_block_layout[].impact`): the
 * importance i of an option wish in a partial O score (weighted by i²).
 */
export const OPTION_IMPACT: Readonly<Record<string, number>> = { OP_SUNROOF: 0.6, OP_PANORAMA: 0.9, OP_NAVI: 0.5, OP_SMART_KEY: 0.3 };

/**
 * The C codes of a 576 vector, read from the one-hot positions (no mask needed: an unknown field is all
 * zero). Returns null when the C block is not a code block - a negative slot or two codes in a one-hot
 * field (e.g. the hashed C of a test or trial stand-in vector) - so a guess never becomes a code.
 */
export function decodeCCodes(vec: ArrayLike<number> | null | undefined): Record<string, string[]> | null {
  if (!vec || vec.length < TOTAL_DIM) return null;
  const c = block("C");
  const out: Record<string, string[]> = {};
  for (const f of C_FIELDS) {
    const codes: string[] = [];
    for (let i = 0; i < f.codes.length; i++) {
      const x = vec[c.offset + f.offset + i] ?? 0;
      if (x < 0 || Number.isNaN(x)) return null;
      if (x > 0) codes.push(f.codes[i]!);
    }
    if (codes.length > 1 && !f.multi) return null;
    if (codes.length) out[f.field] = codes;
  }
  return out;
}
