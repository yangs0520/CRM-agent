/**
 * Hard constraints of an inquiry against one lot, with the configured tolerances
 * (port of crm_agent/targeting.py check_constraints). Returns the reasons the lot
 * qualifies, or null when it violates a constraint. Lots without an offer price
 * never qualify; budgets are matched against the offer price (PRD Q15).
 */
import type { AgentConfig, Inquiry, Vehicle } from "@crm/contracts";
import { convert, fmtKm, fmtMoney, fmtPercent0 } from "./money.js";
import { offerPrice } from "./pricing.js";
import { normalizeCategory } from "./text.js";

export function checkConstraints(q: Inquiry, v: Vehicle, cfg: AgentConfig): string[] | null {
  const reasons: string[] = [];
  const price = offerPrice(v, cfg);
  if (price === null) return null;
  const bmax = convert(q.budget_max, q.currency, v.currency, cfg.fx_rates);
  const bmin = convert(q.budget_min, q.currency, v.currency, cfg.fx_rates);
  if (bmax !== null && price > bmax * (1 + cfg.budget_tolerance)) return null;
  if (bmin !== null && price < bmin * (1 - cfg.budget_tolerance)) return null;
  if (bmax !== null && price > bmax) {
    reasons.push(`offer price ${fmtMoney(price, v.currency)} is ${fmtPercent0(price / bmax - 1)} over budget (within tolerance)`);
  } else if (bmin !== null && price < bmin) {
    reasons.push(`offer price ${fmtMoney(price, v.currency)} is ${fmtPercent0(1 - price / bmin)} under the minimum (within tolerance)`);
  } else if (bmax !== null || bmin !== null) {
    reasons.push(`offer price ${fmtMoney(price, v.currency)} within budget`);
  }
  if (q.year_min !== null && v.year < q.year_min - cfg.year_tolerance) return null;
  if (q.year_max !== null && v.year > q.year_max + cfg.year_tolerance) return null;
  if ((q.year_min !== null && v.year < q.year_min) || (q.year_max !== null && v.year > q.year_max)) {
    reasons.push(`year ${v.year} is 1 year outside the requested range (within tolerance)`);
  } else if (q.year_min !== null || q.year_max !== null) {
    reasons.push(`year ${v.year} in requested range`);
  }
  if (q.mileage_max !== null) {
    if (v.mileage_km > q.mileage_max * (1 + cfg.mileage_tolerance)) return null;
    if (v.mileage_km > q.mileage_max) {
      reasons.push(`mileage ${fmtKm(v.mileage_km)} is ${fmtPercent0(v.mileage_km / q.mileage_max - 1)} over ${fmtKm(q.mileage_max)} (within tolerance)`);
    } else {
      reasons.push(`mileage ${fmtKm(v.mileage_km)} ≤ ${fmtKm(q.mileage_max)}`);
    }
  }
  const allowed = (values: string[]) => new Set(values.map(normalizeCategory));
  if (q.makes.length) {
    if (!allowed(q.makes).has(normalizeCategory(v.make))) return null;
    reasons.push(`make ${v.make}`);
  }
  if (q.body_types.length) {
    if (!allowed(q.body_types).has(normalizeCategory(v.body_type))) return null;
    reasons.push(`body ${v.body_type}`);
  }
  if (q.fuels.length) {
    if (!allowed(q.fuels).has(normalizeCategory(v.fuel))) return null;
    reasons.push(`fuel ${v.fuel}`);
  }
  return reasons;
}
