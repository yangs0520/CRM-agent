/**
 * v6 lots for the CRM: decode X5 items and read listings in CRM terms (canonical make,
 * model and fuel names) so the existing constraint checks and messages apply, and the lot
 * class of the model scope (R4) from its C codes.
 */
import { SCOPE_CLASSES, Vehicle, type LotLookupItem, type ScopeClass } from "@crm/contracts";
import { decodeCCodes, decodeF32 } from "@crm/encoding";
import { classifyLotPrice } from "../lot-price.js";
import { LOT_FAMILIES, LOT_MAKE_ALIASES, MODEL_TREE } from "../parser/aliases.js";
import { matchAliases, matchModels } from "../parser/rules.js";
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

/** The first model a name holds (aliases, then codes: 'Sorento MQ4' -> sorento, '520d' -> 5 series), or null. */
const modelOf = (value: string): string | null => matchModels(value.trim().toLowerCase())[0] ?? null;

/** Whether `child` sits under `family` in MODEL_TREE (Rexton Sports Khan under Rexton Sports under Rexton). */
function under(child: string, family: string): boolean {
  for (let c = MODEL_TREE[child]?.family; c !== undefined; c = MODEL_TREE[c]?.family) if (c === family) return true;
  return false;
}

const modelCache = new Map<string, string>();

/** Inside the Gran Turismo family a series code names its GT ("GT 320d" -> 3 series gt, "630d" -> 6 series gt). */
const inFamily = (name: string, family: string): string => (family === "gran turismo" && /^[356] series$/.test(name) ? `${name} gt` : name);

/**
 * The canonical model of a lot: its family name, and inside a shared family (X시리즈, 체로키, 렉스턴, 코란도,
 * 그란투리스모) the child its generation, else its trim names (X5(4세대) -> x5, 그랜드 체로키(WL) -> grand cherokee,
 * 렉스턴 스포츠 칸 -> rexton sports khan, a Gran Turismo "GT 320d" -> 3 series gt). A name the generation holds that
 * is no child of the family is ignored; a family whose child is not named stays the family ('x series' -
 * inside an 'x series' scope only).
 */
export function listingModel(l: ListingT): string {
  const key = `${l.model}\u0000${l.generation ?? ""}\u0000${l.trim ?? ""}`;
  let model = modelCache.get(key);
  if (model === undefined) {
    const raw = l.model.trim().toLowerCase();
    const family = LOT_FAMILIES[raw] ?? modelOf(raw) ?? raw;
    model = family;
    for (const hint of [l.generation, l.trim]) {
      const child = hint ? matchModels(hint.trim().toLowerCase()).map((c) => inFamily(c, family)).find((c) => under(c, family)) : undefined;
      if (child) {
        model = child;
        break;
      }
    }
    if (modelCache.size >= 50_000) modelCache.clear();
    modelCache.set(key, model);
  }
  return model;
}

/**
 * Inquiry models in the names listingModel gives lots ('elantra' -> 'avante', 'Sorento MQ4' -> 'sorento',
 * '520d' -> '5 series'), and the requested names no model alias or code resolves (the structured parser can
 * emit them), lower-cased.
 */
export function canonicalModels(models: readonly string[]): { names: string[]; unknown: string[] } {
  const names = new Set<string>();
  const unknown = new Set<string>();
  for (const m of models) {
    if (!m.trim()) continue;
    const name = modelOf(m);
    if (name === null) unknown.add(m.trim().toLowerCase());
    else names.add(name);
  }
  return { names: [...names], unknown: [...unknown] };
}

/**
 * The families a scope holds for requested canonical models (MODEL_TREE): each name, plus the covered
 * children of a family name when the inquiry names none of that family's children ("아이오닉" -> ioniq,
 * ioniq 5, ioniq 6, ioniq 9; "아이오닉 5" -> ioniq 5; "X시리즈" -> x series, x1 … x7). A child that is not
 * covered (Rexton Sports under Rexton) is never added.
 */
export function modelFamilies(names: readonly string[]): string[] {
  const out = new Set(names);
  const covered = (family: string): string[] =>
    Object.entries(MODEL_TREE)
      .filter(([, t]) => t.family === family && t.covered)
      .flatMap(([c]) => [c, ...covered(c)]);
  for (const name of names) {
    if (names.some((other) => other !== name && under(other, name))) continue; // a child is named: the family is itself only
    for (const c of covered(name)) out.add(c);
  }
  return [...out];
}

/** Inquiry makes in the names listingMake gives lots, and the ones no alias resolves, lower-cased. */
export function canonicalMakes(makes: readonly string[]): { names: string[]; unknown: string[] } {
  const names = new Set<string>();
  const unknown = new Set<string>();
  for (const m of makes) {
    if (!m.trim()) continue;
    const name = aliasOf(m, LOT_MAKE_ALIASES);
    if (name === null) unknown.add(m.trim().toLowerCase());
    else names.add(name);
  }
  return { names: [...names], unknown: [...unknown] };
}

/** Parser body types -> scope classes. A hatchback is in the passenger-car size class: no C code tells it apart. */
export const BODY_CLASSES: Readonly<Record<string, ScopeClass>> = {
  suv: "suv",
  sedan: "sedan",
  hatchback: "sedan",
  coupe: "coupe",
  truck: "truck",
  van: "van",
  light: "light",
};

export type CCodes = Readonly<Record<string, readonly string[]>>;
const has = (c: CCodes, field: string, ...codes: string[]): boolean => (c[field] ?? []).some((x) => codes.includes(x));

/**
 * Class rules on a lot's C codes (encoding-design §7.2). Size classes, not body shapes: 세단 holds the
 * hatchbacks, BT_SPORT is 쿠페 of its own. A lot can be in two classes (레이 밴: 경차 and 화물).
 */
export const CLASS_RULES: Readonly<Record<ScopeClass, (c: CCodes) => boolean>> = {
  suv: (c) => has(c, "body_type", "BT_SUV_S", "BT_SUV_M", "BT_SUV_L"),
  sedan: (c) => has(c, "body_type", "BT_SUB", "BT_COMPACT", "BT_MID", "BT_LARGE_S", "BT_LARGE"),
  light: (c) => has(c, "body_type", "BT_LIGHT"),
  truck: (c) => has(c, "vehicle_kind", "VK_TRUCK") || has(c, "body_type", "BT_TRUCK") || has(c, "body_config", "BC_VAN"),
  van: (c) => has(c, "vehicle_kind", "VK_VAN") || (has(c, "body_type", "BT_RV") && !has(c, "vehicle_kind", "VK_TRUCK") && !has(c, "body_config", "BC_VAN")),
  coupe: (c) => has(c, "body_type", "BT_SPORT"),
};

/**
 * A lot's C codes: X3 `facts.c` (LotFacts) when AUTO AUCTION ANALYSIS returns it, else the one-hot C
 * positions of the X5 576 vector, else unknown.
 */
export function lotCodes(facts: { c?: CCodes | undefined } | null | undefined, vector: ArrayLike<number> | null | undefined): { codes: CCodes | null; source: "facts" | "vector" | null } {
  if (facts?.c && Object.keys(facts.c).length) return { codes: facts.c, source: "facts" };
  const decoded = decodeCCodes(vector);
  return decoded && Object.keys(decoded).length ? { codes: decoded, source: "vector" } : { codes: null, source: null };
}

/** The classes of a lot, or null when its codes say nothing about the class (unknown = out of any class scope). */
export function lotClasses(codes: CCodes | null): ScopeClass[] | null {
  if (!codes || !["body_type", "vehicle_kind", "body_config"].some((f) => codes[f]?.length)) return null;
  return SCOPE_CLASSES.filter((k) => CLASS_RULES[k](codes));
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
