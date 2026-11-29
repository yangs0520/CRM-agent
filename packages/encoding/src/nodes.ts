/**
 * v6 graph node ids (VECTORBOOK v6, W > D > I > C > O).
 *
 *   id = sha256("<layer>|<parent id>|<key>")[:32]    W key = VIN 1-3, D = VIN 4-8, I = VIN 10-11
 *
 * A lot without a usable VIN gets empty W, D and I keys, so every VIN-less lot shares one
 * chain. That chain is not a model or platform: vehicle clusters (= D nodes) must skip it.
 * AUTO AUCTION ANALYSIS dashboards keep the first 12 hex characters of each id.
 */
import { createHash } from "node:crypto";

const nodeId = (layer: string, parent: string, key: string): string =>
  createHash("sha256").update(`${layer}|${parent}|${key}`, "utf8").digest("hex").slice(0, 32);

const w = nodeId("W", "", "");
const d = nodeId("D", w, "");
const i = nodeId("I", d, "");

/** The shared W / D / I ids of lots without a VIN (32 hex). */
export const MISSING_CHAIN: Readonly<{ w: string; d: string; i: string }> = Object.freeze({ w, d, i });

/** True for the missing-VIN W, D or I node, given as a full (32) or dashboard (12 hex) id. */
export function isMissingChainNode(id: string | null | undefined): boolean {
  if (!id) return false;
  const v = id.toLowerCase();
  if (v.length !== 12 && v.length !== 32) return false;
  return [w, d, i].some((full) => full.startsWith(v));
}
