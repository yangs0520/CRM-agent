/**
 * v6 lots for the CRM: decode X5 items and read listings in CRM terms (canonical make,
 * model and fuel names) so the existing constraint checks and messages apply, the lot
 * class of the model scope (R4) from its C codes, and the X3 vehicle details (schema
 * version 2) as the internal listing the existing callers read.
 */
import { SCOPE_CLASSES, Vehicle, type GroupInfo, type LotLookupItem, type ScopeClass, type SpecQuery, type VehicleDetails } from "@crm/contracts";
import { decodeCCodes, decodeF32 } from "@crm/encoding";
import { classifyLotPrice } from "../lot-price.js";
import { LOT_FAMILIES, LOT_MAKE_ALIASES, MODEL_TREE } from "../parser/aliases.js";
import { matchAliases, matchModels } from "../parser/rules.js";
import { C_LABELS } from "./groups.js";
import type { ListingT, LotRecord } from "./ports.js";

/** AUTO AUCTION ANALYSIS site ids -> screen label and the collector's `co` value (the auction house). */
export const SITES: Readonly<Record<string, { label: string; co: string }>> = {
  kcar: { label: "K Car", co: "K Car" },
  glovis: { label: "글로비스(오토벨)", co: "글로비스" },
  kolon: { label: "KOLON(오토허브)", co: "KOLON" },
};

/** lot_key = <source>|<round>|<venue_code>|<lane>|<entry_no> (dashboard lane / entry_no are always null). */
export function parseLotKey(key: string): { round: string | null; venue_code: string | null; lane: string | null; entry_no: string | null } {
  const p = key.split("|");
  if (p.length !== 5) return { round: null, venue_code: null, lane: null, entry_no: null };
  return { round: p[1] || null, venue_code: p[2] || null, lane: p[3] || null, entry_no: p[4] || null };
}

/**
 * A KOLON lot (lot key source "kolon"). Until kit 0.12.3 its photos and listing never went out (terms art. 14 read as
 * internal management data, 2026-09-27; PRD §3 D27 ⑧); since kit 0.12.4 KOLON lots go into 1:1 vehicle proposals and
 * photo pages like the others (owner 2026-10-19: the clause forbids commercial reuse, not distribution to sell the car).
 */
export function isKolonLot(key: string): boolean {
  return key.split("|", 1)[0]!.trim().toLowerCase() === "kolon";
}

/** The auction house of a lot from its key's source, or null (approver-only, never in customer text). */
export function lotKeyHouse(key: string): string | null {
  const p = key.split("|");
  return p.length === 5 && Object.hasOwn(SITES, p[0]!) ? SITES[p[0]!]!.co : null;
}

/**
 * The internal listing of an X3 result: the customer-visible fields from its 9 details, the auction house and
 * entry from the lot key, the date only from X5 (`internal`). Null without a year (not searchable).
 */
export function listingOf(d: VehicleDetails, lotKey: string, internal?: Pick<ListingT, "auction_house" | "lot_no" | "auction_date"> | null): ListingT | null {
  if (d.year === null) return null;
  return {
    year: d.year,
    maker: d.maker,
    model: d.name.family,
    generation: d.name.gen,
    trim: d.name.trim,
    fuel: d.fuel.code,
    mileage_km: d.km,
    auction_house: internal?.auction_house ?? lotKeyHouse(lotKey),
    lot_no: internal?.lot_no ?? parseLotKey(lotKey).entry_no,
    auction_date: internal?.auction_date ?? null,
  };
}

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

export function listingMake(l: Pick<ListingT, "maker">): string {
  return canon(l.maker, LOT_MAKE_ALIASES);
}

/** The first model a name holds (aliases, then codes: 'Sorento MQ4' -> sorento, '520d' -> 5 series), or null. */
const modelOf = (value: string): string | null => matchModels(value.trim().toLowerCase())[0] ?? null;

/** Whether `child` sits under `family` in MODEL_TREE (Rexton Sports Khan under Rexton Sports under Rexton). */
export function under(child: string, family: string): boolean {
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
export function listingModel(l: Pick<ListingT, "model" | "generation" | "trim">): string {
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
 * A lot's C codes: X3 `c_profile` (CProfile: the six C 블록 정규화 값 fields and body_config, which the 화물 class
 * reads) when AUTO AUCTION ANALYSIS returns it, else the one-hot C positions of the X5 576 vector, else unknown.
 */
export function lotCodes(facts: { c?: Readonly<Record<string, readonly string[] | undefined>> | undefined } | null | undefined, vector: ArrayLike<number> | null | undefined): { codes: CCodes | null; source: "facts" | "vector" | null } {
  const own: Record<string, string[]> = {};
  for (const [f, codes] of Object.entries(facts?.c ?? {})) if (codes?.length) own[f] = [...codes];
  if (Object.keys(own).length) return { codes: own, source: "facts" };
  const decoded = decodeCCodes(vector);
  return decoded && Object.keys(decoded).length ? { codes: decoded, source: "vector" } : { codes: null, source: null };
}

/** The classes of a lot, or null when its codes say nothing about the class (unknown = out of any class scope). */
export function lotClasses(codes: CCodes | null): ScopeClass[] | null {
  if (!codes || !["body_type", "vehicle_kind", "body_config"].some((f) => codes[f]?.length)) return null;
  return SCOPE_CLASSES.filter((k) => CLASS_RULES[k](codes));
}

export function listingFuel(l: Pick<ListingT, "fuel">): string | null {
  if (!l.fuel) return null;
  return l.fuel in FUEL_CODES ? FUEL_CODES[l.fuel]! : l.fuel.trim().toLowerCase();
}

/** The group of a lot as stored with the vehicle: stable keys, labels and cluster ids (names stay with X3). */
export function vehicleGroup(g: GroupInfo): NonNullable<Vehicle["group"]> {
  return {
    node_key: g.node.key,
    node_label: g.node.label,
    sub_key: g.sub?.key ?? null,
    sub_label: g.sub?.label ?? null,
    cluster_ids: g.clusters.map((c) => c.id),
    source: g.source,
  };
}

/**
 * The lot as a CRM Vehicle: listing in canonical names, prices from X3 (만원 -> KRW), lot
 * state from `classifyLotPrice`, and - from an X3 result - the remaining vehicle details, the
 * group and the VIS. Lots whose state cannot be decided yet (no own-win flag) get `sold_other`, which
 * is never offered (PRD §3 D8).
 */
export function lotToVehicle(lot: LotRecord, details?: VehicleDetails | null, group?: GroupInfo | null, vis?: string | null): Vehicle {
  const p = lot.price;
  const basis = p ? classifyLotPrice(p) : null;
  const krw = (manwon: number | null | undefined) => (manwon === null || manwon === undefined ? null : manwon * 10_000);
  return Vehicle.parse({
    vehicle_id: lot.lot_key,
    lot_key: lot.lot_key,
    // the X3 VIS (Q34); X5 alone carries none
    ...(vis !== undefined ? { vis } : {}),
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
    ...(details
      ? {
          first_registration: details.first_registration,
          seats: details.seats,
          seats_source: details.seats_source,
          generation: details.name.gen,
          trim: details.name.trim,
          color_group: details.color.group4,
          transmission_label: details.transmission.label,
        }
      : {}),
    ...(group ? { group: vehicleGroup(group) } : {}),
  });
}

/** Korean labels of the fuel and transmission codes in the lot sentence (codebook category_block_layout). */
const SENTENCE_LABELS: Readonly<Record<string, string>> = {
  FU_GAS: "가솔린",
  FU_DSL: "디젤",
  FU_LPG: "LPG",
  FU_GAS_LPG: "가솔린+LPG(겸용)",
  FU_MHEV: "마일드 하이브리드(48V)",
  FU_HEV_G: "하이브리드(가솔린)",
  FU_HEV_D: "하이브리드(디젤)",
  FU_PHEV: "플러그인 하이브리드",
  FU_EV: "전기",
  FU_FCEV: "수소",
  FU_CNG: "CNG",
  TR_AT: "자동(토크컨버터)",
  TR_MT: "수동",
  TR_CVT: "무단(CVT)",
  TR_DCT: "듀얼클러치(DCT/DSG)",
  TR_SAT: "세미오토",
  TR_RED: "감속기(전기차 1단)",
};

/** A spec request in one Korean line for the approver ('기아 쏘렌토 · 2021년식 · 최초등록 2021-03 · 52,000 km · …'); unknown parts left out. */
export function specText(s: SpecQuery): string {
  const label = (code: string | null) => (code ? C_LABELS[code] ?? code : null);
  return [
    [s.maker, s.name].filter(Boolean).join(" "),
    s.year !== null ? `${s.year}년식` : null,
    s.first_registration ? `최초등록 ${s.first_registration}` : null,
    s.km !== null ? `${s.km.toLocaleString("en-US")} km` : null,
    s.color_raw ?? label(s.color4),
    label(s.fuel),
    s.cc ? `${s.cc.toLocaleString("en-US")}cc` : null,
    label(s.transmission),
    s.seats ? `${s.seats}인승` : null,
  ]
    .filter((x): x is string => !!x)
    .join(" · ");
}

/**
 * The lot-form sentence of a spec request (AAA_SEARCH_CONTRACT §1.4), the AAA lot sentence template
 * `{연식}년식 {제조사} {차량명}. {연료}, {변속기}, 배기량 {cc}cc, {인승}인승.` (vectorbook_records.py `sentence`;
 * km and colour are not in it - N and C carry them). Parts not given are left out.
 */
export function specSentence(s: Pick<SpecQuery, "year" | "maker" | "name" | "fuel" | "transmission" | "cc" | "seats">): string {
  const head = `${s.year ? `${s.year}년식 ` : ""}${[s.maker, s.name].filter(Boolean).join(" ")}`.trim();
  const attrs = [s.fuel ? SENTENCE_LABELS[s.fuel] ?? "" : "", s.transmission ? SENTENCE_LABELS[s.transmission] ?? "" : ""].filter(Boolean);
  if (s.cc) attrs.push(`배기량 ${s.cc.toLocaleString("en-US")}cc`);
  if (s.seats) attrs.push(`${s.seats}인승`);
  return `${head}.${attrs.length ? ` ${attrs.join(", ")}.` : ""}`;
}
