/**
 * v6 lots for the CRM: decode X5 items and read listings in CRM terms (canonical make,
 * model and fuel names) so the existing constraint checks and messages apply.
 */
import { Vehicle, type LotLookupItem } from "@crm/contracts";
import { decodeF32 } from "@crm/encoding";
import { classifyLotPrice } from "../lot-price.js";
import { LOT_MAKE_ALIASES, MODEL_ALIASES } from "../parser/aliases.js";
import { matchAliases } from "../parser/rules.js";
import type { ListingT, LotRecord } from "./ports.js";

export function decodeLot(item: LotLookupItem): LotRecord {
  return {
    lot_key: item.lot_key,
    release_id: item.release_id,
    vector: item.vector ? decodeF32(item.vector.data, 576) : null,
    path: item.path,
    price: item.price,
    listing: item.listing,
  };
}

/** Codebook fuel codes (부록 C.1 `fuel_type`) -> the parser's fuel names. */
export const FUEL_CODES: Readonly<Record<string, string | null>> = {
  FU_GAS: "gasoline",
  FU_DSL: "diesel",
  FU_LPG: "lpg",
  FU_GAS_LPG: "lpg",
  FU_MHEV: "hybrid",
  FU_HEV_G: "hybrid",
  FU_HEV_D: "hybrid",
  FU_PHEV: "hybrid",
  FU_EV: "electric",
  FU_FCEV: "hydrogen",
  FU_CNG: "cng",
  FU_ETC: null,
};

const aliasOf = (value: string, aliases: ReadonlyArray<readonly [string, string]>): string | null => matchAliases(value.trim().toLowerCase(), aliases)[0] ?? null;

const canon = (value: string, aliases: ReadonlyArray<readonly [string, string]>): string => aliasOf(value, aliases) ?? value.trim().toLowerCase();

export function listingMake(l: ListingT): string {
  return canon(l.maker, LOT_MAKE_ALIASES);
}

export function listingModel(l: ListingT): string {
  return canon(l.model, MODEL_ALIASES);
}

/**
 * Inquiry models in the names listingModel gives lots ('elantra' -> 'avante', 'Sorento MQ4' -> 'sorento'),
 * and the requested names MODEL_ALIASES does not know (the structured parser can emit them), lower-cased.
 */
export function canonicalModels(models: readonly string[]): { names: string[]; unknown: string[] } {
  const names = new Set<string>();
  const unknown = new Set<string>();
  for (const m of models) {
    if (!m.trim()) continue;
    const name = aliasOf(m, MODEL_ALIASES);
    if (name === null) unknown.add(m.trim().toLowerCase());
    else names.add(name);
  }
  return { names: [...names], unknown: [...unknown] };
}

export function listingFuel(l: ListingT): string | null {
  if (!l.fuel) return null;
  return l.fuel in FUEL_CODES ? FUEL_CODES[l.fuel]! : l.fuel.trim().toLowerCase();
}

/**
 * The lot as a CRM Vehicle: listing in canonical names, prices from X3 (만원 -> KRW), lot
 * state from `classifyLotPrice`. Lots whose state cannot be decided yet (no own-win flag)
 * get `sold_other`, which is never offered (PRD §3 D8).
 */
export function lotToVehicle(lot: LotRecord): Vehicle {
  const p = lot.price;
  const basis = p ? classifyLotPrice(p) : null;
  const krw = (manwon: number | null | undefined) => (manwon === null || manwon === undefined ? null : manwon * 10_000);
  return Vehicle.parse({
    vehicle_id: lot.lot_key,
    lot_key: lot.lot_key,
    release_id: lot.release_id,
    node_ids: lot.path ?? null,
    make: listingMake(lot.listing),
    model: listingModel(lot.listing),
    year: lot.listing.year,
    mileage_km: lot.listing.mileage_km ?? 0,
    price: krw(p?.estimate_manwon) ?? 0,
    currency: "KRW",
    start_price: krw(p?.start_price_manwon),
    hammer_price: krw(p?.hammer_manwon),
    reserve_price: krw(p?.hope_manwon),
    transaction_price: krw(p?.transaction_manwon),
    auction_result: basis?.auction_result ?? "sold_other",
    fuel: listingFuel(lot.listing),
    auction_house: lot.listing.auction_house,
    lot_no: lot.listing.lot_no,
    auction_date: lot.listing.auction_date,
  });
}
