/**
 * Open the trial world from a folder of AUTO AUCTION ANALYSIS encoder outputs. The world itself
 * (release, trial vectors, X5 / X3 / embedder stand-ins) is built in ./world-core.ts.
 */
import { discoverAaaDays, loadAaaDay } from "./aaa-files.js";
import { buildTrialWorld, type TrialWorld } from "./world-core.js";

export * from "./world-core.js";

/** Open one day from a folder of encoder outputs (the latest day when `date` is not given). */
export async function openTrialWorld(dir: string, date?: string): Promise<TrialWorld> {
  const { days, ignored } = await discoverAaaDays(dir);
  if (!days.length) throw new Error(`no dashboard_<date>.json in ${dir} (or ${dir}/norm)`);
  const pick = date ? days.find((d) => d.date === date) : days[days.length - 1];
  if (!pick) throw new Error(`no dashboard_${date}.json in ${dir}; available: ${days.map((d) => d.date).join(", ")}`);
  return buildTrialWorld(await loadAaaDay(pick), { dir, dates: days.map((d) => d.date), ignored });
}
