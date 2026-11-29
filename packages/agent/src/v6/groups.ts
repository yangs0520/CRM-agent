/**
 * The AUTO AUCTION ANALYSIS normalised classification (정의 1: 차종·세대 > 하위군 > 클러스터) as the CRM
 * recomputes it when a result comes without `group` (AAA_SEARCH_CONTRACT §0.2, §3.2):
 *
 *   차종·세대  node key `제조사|차종|세대|연료|변속`, label `차종 › 세대 · 연료 변속` (AAA collector/src/vehicle/model.ts
 *             nodeKeyOf / nodeLabel); the fuel and transmission parts from the codebook codes (FUEL_NODE, TRANS_NODE)
 *   하위군     the disc subgroup of the node: a category from the body code (and a vehicle-type proxy from
 *             vehicle_kind), the category's keys (van / hatch / cc / drive / seats / cargo) read from the name, the
 *             info fields and the option names (AAA collector/src/crm/disc.ts, ported unchanged in behaviour)
 *   클러스터   AAA cluster groups live only in AAA's database: a recompute has none
 *
 * No model dictionary is ported (AAA's was built from one auction day): the family and 세대 are the lot's own.
 * Also here: the generation-scope check on a node key, the codebook labels of the C 블록 정규화 값 (class mode),
 * and the 차종·세대 round-robin that keeps a class or random pick diverse.
 */
import { C_PROFILE_KEYS, type DiscKey, type GenerationScope, type GroupInfo, type VehicleDetails } from "@crm/contracts";
import { generationStems, lotGeneration } from "../parser/generations.js";
import type { Check } from "./requirements.js";

// ------------------------------------------------------------------ names (AAA collector/src/vehicle/model.ts, vehicle_norm.ts)

/** Comparison key: NFKC, lower case, no spaces or symbols (AAA `nkey`). */
export function nkey(s: string | null | undefined): string {
  return String(s ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s()[\]{}<>·.,\-_/+'"`~!@#$%^&*=:;|\\?]/g, "");
}

const MAKER_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/^르노|^renault|^삼성$/i, "르노"],
  [/^쉐보레|^chevrolet|^GM\s*대우|^한국\s*GM|^대우$/i, "쉐보레"],
  [/^KG\s*모빌리티|^쌍용|^KGM$/i, "KG모빌리티"],
  [/^(메르세데스\s*-?\s*)?벤츠$|^mercedes/i, "벤츠"],
];

/** The collector's maker name (르노코리아(삼성) -> 르노, 쌍용 -> KG모빌리티, '이름(옛 이름)' -> 이름). */
export function normMaker(raw: string | null | undefined): string {
  const t = String(raw ?? "").replace(/\s+/g, " ").trim();
  if (!t) return "";
  for (const [re, name] of MAKER_RULES) if (re.test(t)) return name;
  return t.replace(/\s*\([^)]*\)\s*$/, "").trim() || t;
}

/**
 * Codebook fuel code -> the fuel part of the node key (AAA `fuelGroup` of the raw fuel). FU_MHEV is 가솔린 because
 * AAA reads MHEV from the name only; FU_ETC has no group.
 */
export const FUEL_NODE: Readonly<Record<string, string>> = {
  FU_GAS: "가솔린",
  FU_DSL: "디젤",
  FU_LPG: "LPG",
  FU_GAS_LPG: "가솔린+LPG",
  FU_MHEV: "가솔린",
  FU_HEV_G: "하이브리드",
  FU_HEV_D: "하이브리드",
  FU_PHEV: "PHEV",
  FU_EV: "전기",
  FU_FCEV: "수소",
  FU_CNG: "CNG",
  FU_ETC: "",
};

/** Codebook transmission code -> the transmission part (AAA `normTrans`: every automatic kind is A/T; EV gearboxes are posted as 자동). */
export const TRANS_NODE: Readonly<Record<string, string>> = { TR_MT: "M/T", TR_AT: "A/T", TR_CVT: "A/T", TR_DCT: "A/T", TR_SAT: "A/T", TR_RED: "A/T" };

const own = (map: Readonly<Record<string, string>>, code: string | null | undefined): string => (code && Object.hasOwn(map, code) ? map[code]! : "");

export function nodeKey(maker: string, family: string, gen: string | null | undefined, fuel: string, trans: string): string {
  return [maker, family, gen ?? "", fuel, trans].join("|");
}

/** '차종 › 세대 · 연료 변속', with (세대 미상) when the 세대 is empty; the maker is left out (AAA nodeLabel). */
export function nodeLabel(family: string, gen: string | null | undefined, fuel: string, trans: string): string {
  const d = (gen ?? "").trim() || "(세대 미상)";
  return [`${family} › ${d}`, [fuel, trans].filter(Boolean).join(" ")].filter(Boolean).join(" · ");
}

/** The first three parts of a node key (제조사|차종|세대): what a model / generation scope matches. */
export function nodeStem(key: string): string {
  return key.split("|").slice(0, 3).join("|");
}

/** A stem compared part by part with the nkey rules. */
export const stemKey = (stem: string): string =>
  stem
    .split("|")
    .map((p) => nkey(p))
    .join("|");

// ------------------------------------------------------------------ 하위군 (AAA collector/src/crm/disc.ts)

export type DiscCat = "경차" | "소형" | "세단" | "SUV" | "승합" | "RV" | "화물" | "스포츠" | "기타";
export interface DiscConfig {
  cats: Readonly<Record<DiscCat, readonly DiscKey[]>>;
  /** Litre step of the cc value: 0.1 or 0.5. */
  ccStep: number;
}
export const DISC_SHORT: Readonly<Record<DiscKey, string>> = { van: "밴/승용", hatch: "차체", cc: "배기량", drive: "구동", seats: "인승", cargo: "적재함" };
/** AAA's default disc configuration v2 (the live one is an AAA setting the CRM cannot read). */
export const DEFAULT_DISC: DiscConfig = {
  ccStep: 0.1,
  cats: { 경차: ["van"], 소형: ["hatch", "cc"], 세단: ["cc"], SUV: ["drive", "seats", "cc"], 승합: ["seats"], RV: ["seats"], 화물: ["drive", "cargo"], 스포츠: ["cc"], 기타: ["cc"] },
};

/** Body category: the dictionary vehicle type first (화물 · 픽업 · 승합 …), then the codebook body code. */
export function catOf(body: string, vtype: string, seats: number | null, name: string): DiscCat {
  if (vtype === "화물" || vtype === "픽업" || body === "BT_TRUCK") return "화물";
  if (vtype === "승합") return "승합";
  if (body === "BT_RV") return /밴|VAN|화물/i.test(name) && !/카니발|카렌스|올란도/.test(name) ? "승합" : seats !== null && seats >= 12 ? "승합" : "RV";
  if (body === "BT_SUV_S" || body === "BT_SUV_M" || body === "BT_SUV_L" || vtype === "SUV") return "SUV";
  if (body === "BT_LIGHT" || vtype === "경차") return "경차";
  if (body === "BT_SUB") return "소형";
  if (body === "BT_SPORT") return "스포츠";
  if (body === "BT_COMPACT" || body === "BT_MID" || body === "BT_LARGE_S" || body === "BT_LARGE" || vtype === "세단") return "세단";
  return "기타";
}

/** 배기량(cc): '1,998cc', '1998', or a litre token in the name (2.0 / R2.2 / 3.0T) -> cc (AAA codebook.ts ccOf). */
export function ccOf(v: string | number | null | undefined, name = ""): number | null {
  const s = String(v ?? "").replace(/,/g, "");
  let m = s.match(/(\d{3,5})\s*cc/i) ?? s.match(/^\s*(\d{3,5})\s*$/);
  if (m) {
    const c = Number(m[1]);
    if (c >= 500 && c <= 9000) return c;
  }
  m = s.match(/(\d\.\d)/) ?? String(name).match(/(?:^|[\s(])[A-Z]?(\d\.\d)(?:[A-Z]{0,2})(?=[\s)]|$)/i);
  if (m) {
    const l = Number(m[1]);
    if (l >= 0.6 && l <= 8.5) return Math.round(l * 1000);
  }
  return null;
}

/** 승차정원: the seat field, else an `N인승` name token; 2-45 (AAA codebook.ts seatsOf). */
export function seatsOf(v: string | number | null | undefined, name = ""): number | null {
  const m = String(v ?? "").match(/(\d{1,2})/) ?? String(name).match(/(\d{1,2})\s*인승/);
  const n = m ? Number(m[1]) : NaN;
  return n >= 2 && n <= 45 ? n : null;
}

/** cc -> litres with one decimal ('2.2'), rounded to the step; electric (under 500 cc) is ''. */
export function ccLabel(cc: number | null, step = 0.1): string {
  if (!cc || cc < 500) return "";
  const l = cc / 1000;
  const v = step === 0.5 ? Math.round(l * 2) / 2 : Math.round(l * 10) / 10;
  return v.toFixed(1);
}

const HATCH_FAMILY = /^(i30|벨로스터|클리오|골프|폴로|쿠퍼|미니|A클래스|1시리즈|208|308|C3|피에스타|포커스|야리스|프리우스 C|시빅 해치백)$/i;
const D4 = /(^|[\s(])(4WD|AWD|4MATIC|XDRIVE|QUATTRO|콰트로|HTRAC|4X4|ALL4|4MOTION|4모션|사륜|사륜구동|E-FOUR|4XE)([\s)]|$)/i;
const D2 = /(^|[\s(])(2WD|FWD|RWD|FF|FR|SDRIVE|이륜|후륜|전륜)([\s)]|$)/i;
const BOX: ReadonlyArray<readonly [RegExp, string]> = [
  [/냉동\s*탑|냉동/, "냉동탑"],
  [/냉장/, "냉장탑"],
  [/윙\s*바디|윙바디|윙/, "윙바디"],
  [/내장\s*탑|탑차|탑/, "탑차"],
  [/덤프/, "덤프"],
  [/카고/, "카고"],
  [/파워\s*게이트/, "카고"],
];
const CAB: ReadonlyArray<readonly [RegExp, string]> = [
  [/더블\s*캡/, "더블캡"],
  [/킹\s*캡/, "킹캡"],
  [/슈퍼\s*캡/, "슈퍼캡"],
  [/일반\s*캡/, "일반캡"],
];
/** Pickup trucks by name (the 화물 subgroup 픽업). */
export const PICKUP =
  /렉스턴\s*스포츠|무쏘\s*스포츠|코란도\s*스포츠|액티언\s*스포츠|타스만|TASMAN|콜로라도|COLORADO|글래디에이터|GLADIATOR|F-?150|F-?250|실버라도|SILVERADO|시에라|SIERRA|타코마|TACOMA|툰드라|TUNDRA|레인저|RANGER|하이럭스|HILUX|나바라|NAVARA|아마록|AMAROK|프론티어|FRONTIER|타이탄|TITAN|라이트닝|사이버트럭|CYBERTRUCK|리비안|RIVIAN|픽업|PICKUP/i;
/** 밴 as a whole word (not 어드밴스), VAN, 2인승 or 화물 in the name. */
const VAN = /(^|[^가-힣A-Za-z])밴([^가-힣A-Za-z]|$)|(^|[^A-Za-z])VAN([^A-Za-z]|$)|2\s*인승|화물/i;

export interface DiscIn {
  name: string;
  trim: string;
  family: string;
  body: string;
  vtype: string;
  cc: string | number | null;
  seats: string | number | null;
  opts: readonly string[] | null;
  fuel?: string | null;
}
export interface DiscOut {
  cat: DiscCat;
  vals: Partial<Record<DiscKey, string>>;
}

/** The subgroup values of a lot: name text first, then the info fields (cc, seats), then the option names; '' = unknown. */
export function detectDisc(x: DiscIn, cfg: DiscConfig = DEFAULT_DISC): DiscOut {
  const text = `${x.name ?? ""} ${x.trim ?? ""}`.trim();
  const seatsN = seatsOf(x.seats, text);
  const cat = catOf(x.body, x.vtype, seatsN, text);
  const vals: Partial<Record<DiscKey, string>> = {};
  for (const k of cfg.cats[cat] ?? []) {
    if (k === "van") vals.van = VAN.test(text) ? "밴" : "승용";
    else if (k === "hatch") {
      if (/해치백|해치|5도어|5DR|3도어|3DR|위트|HATCH/i.test(text)) vals.hatch = "해치백";
      else if (/세단|4도어|4DR|SEDAN/i.test(text)) vals.hatch = "세단";
      else vals.hatch = HATCH_FAMILY.test(x.family) || cat === "경차" ? "해치백" : "";
    } else if (k === "cc") {
      const cc = ccOf(x.cc, "") ?? ccOf(null, text);
      vals.cc = /전기|^EV$|ELECTRIC/i.test(String(x.fuel ?? "")) ? "" : ccLabel(cc, cfg.ccStep);
    } else if (k === "drive") {
      if (D4.test(text)) vals.drive = "4WD";
      else if (D2.test(text)) vals.drive = "2WD";
      else vals.drive = (x.opts ?? []).some((o) => /4WD|AWD|사륜|4X4/i.test(o)) ? "4WD" : "";
    } else if (k === "seats") vals.seats = seatsN !== null ? `${seatsN}인승` : "";
    else if (k === "cargo") {
      if (x.vtype === "픽업" || PICKUP.test(`${x.family ?? ""} ${text}`)) vals.cargo = "픽업";
      else {
        const cab = CAB.find(([re]) => re.test(text))?.[1] ?? "";
        let box = BOX.find(([re]) => re.test(text))?.[1] ?? "";
        if (!box && (cab || /장축|초장축|톤/.test(text))) box = "카고"; // a truck with no box word is a 카고
        vals.cargo = [cab, box].filter(Boolean).join(" ");
      }
    }
  }
  return { cat, vals };
}

/** Subgroup key: every configured key of the category as k=v joined by &, unknown = 'k=' (unique inside the node). */
export function discKey(d: DiscOut, cfg: DiscConfig = DEFAULT_DISC): string {
  return (cfg.cats[d.cat] ?? []).map((k) => `${k}=${d.vals[k] ?? ""}`).join("&");
}

/** Subgroup label from the given keys ('4WD · 2.2'); an unknown value reads '구동 미상'; no keys = '단일'. */
export function discLabel(vals: Partial<Record<DiscKey, string>>, keys: readonly DiscKey[]): string {
  const parts = keys.map((k) => vals[k] || `${DISC_SHORT[k]} 미상`);
  return parts.length ? parts.join(" · ") : "단일";
}

/**
 * The keys whose values vary among a node's members; a node with one subgroup shows all its keys. The keys are those
 * of every member (a node can mix body categories - 승합 and SUV lots of one 차종·세대 - each with its own keys), so two
 * different subgroups never share a label because the first member's category lacked the key that tells them apart.
 */
export function varyingKeys(members: ReadonlyArray<{ key: string; values: Partial<Record<DiscKey, string>> }>): DiscKey[] {
  if (!members.length) return [];
  const keys = [...new Set(members.flatMap((m) => Object.keys(m.values) as DiscKey[]))];
  if (new Set(members.map((m) => m.key)).size <= 1) return keys;
  return keys.filter((k) => new Set(members.map((m) => m.values[k] ?? "")).size > 1);
}

/**
 * The dictionary vehicle type the CRM can infer from C codes: VK_VAN -> 승합, VK_TRUCK -> 픽업 by name else 화물,
 * otherwise none (the body code decides).
 */
export function vtypeProxy(c: Readonly<Record<string, readonly string[]>> | null | undefined, name: string): string {
  const kind = c?.vehicle_kind?.[0];
  if (kind === "VK_VAN") return "승합";
  if (kind === "VK_TRUCK") return PICKUP.test(name) ? "픽업" : "화물";
  return "";
}

/** What a recompute reads: the lot's names, codes and info fields. */
export interface GroupInput {
  maker: string;
  family: string;
  gen: string | null;
  trim: string | null;
  /** The full lot name when known (generation + spec tokens + grade); else family and 세대 stand in. */
  name?: string | null;
  fuel_code: string | null;
  fuel_label?: string | null;
  transmission_code: string | null;
  /** C codes (body_type, vehicle_kind …). */
  c: Readonly<Record<string, readonly string[]>> | null;
  cc: number | null;
  seats: number | null;
  /** Option names (site or codebook labels), for 4WD. */
  options?: readonly string[];
}

/** A recompute input from the 9 details and the lot's C codes (CRM side, X3 without `group`). */
export function groupInputFromDetails(d: VehicleDetails, c: Readonly<Record<string, readonly string[]>> | null): GroupInput {
  return {
    maker: d.maker,
    family: d.name.family,
    gen: d.name.gen,
    trim: d.name.trim,
    fuel_code: d.fuel.code,
    fuel_label: d.fuel.label,
    transmission_code: d.transmission.code,
    c,
    cc: d.cc,
    seats: d.seats,
  };
}

/**
 * Levels 1-2 of a lot recomputed (source `crm-recompute`, no clusters). The subgroup label holds every key of the
 * category, as for a node with one subgroup; relabelSubgroups narrows it to the varying keys over a set of lots.
 */
export function recomputeGroup(x: GroupInput, cfg: DiscConfig = DEFAULT_DISC): GroupInfo {
  const maker = normMaker(x.maker) || x.maker;
  const fuel = own(FUEL_NODE, x.fuel_code);
  const trans = own(TRANS_NODE, x.transmission_code);
  const name = (x.name ?? "").trim() || [x.family, x.gen].filter(Boolean).join(" ");
  const disc = detectDisc(
    {
      name,
      trim: x.trim ?? "",
      family: x.family,
      body: x.c?.body_type?.[0] ?? "",
      vtype: vtypeProxy(x.c, `${x.family} ${name}`),
      cc: x.cc,
      seats: x.seats,
      opts: x.options ?? null,
      fuel: x.fuel_label ?? fuel,
    },
    cfg,
  );
  const keys = (cfg.cats[disc.cat] ?? []) as DiscKey[];
  return {
    node: { key: nodeKey(maker, x.family, x.gen, fuel, trans), label: nodeLabel(x.family, x.gen, fuel, trans) },
    sub: { key: discKey(disc, cfg), label: discLabel(disc.vals, keys), values: disc.vals },
    clusters: [],
    source: "crm-recompute",
  };
}

/** Subgroup labels over a set of lots: per node only the keys whose values vary there (AAA varyingKeys). Returns new objects. */
export function relabelSubgroups<T extends GroupInfo>(groups: readonly T[]): T[] {
  const byNode = new Map<string, Array<{ key: string; values: Partial<Record<DiscKey, string>> }>>();
  for (const g of groups) if (g.sub) byNode.set(g.node.key, [...(byNode.get(g.node.key) ?? []), g.sub]);
  const keys = new Map([...byNode].map(([node, subs]) => [node, varyingKeys(subs)] as const));
  return groups.map((g) => (g.sub ? { ...g, sub: { ...g.sub, label: discLabel(g.sub.values, keys.get(g.node.key) ?? []) } } : g));
}

// ------------------------------------------------------------------ the group of a pick (customer text, approver, X4)

/**
 * The group of a recommended lot as the customer text, the approver table and X4 read it: the 차종·세대 and 하위군
 * keys and labels, and the AAA clusters the lot matches. Cluster `name`s are internal (an auto name can hold a
 * customer-group name or a hammer band): only an owner-set `customer_label` may reach a customer.
 */
export interface PickGroup {
  node_key: string;
  node_label: string;
  sub_key: string | null;
  sub_label: string | null;
  clusters: Array<{ id: number; name: string; customer_label: string | null }>;
  source: GroupInfo["source"];
}

export function pickGroup(g: GroupInfo): PickGroup {
  return {
    node_key: g.node.key,
    node_label: g.node.label,
    sub_key: g.sub?.key ?? null,
    sub_label: g.sub?.label ?? null,
    clusters: g.clusters.map((c) => ({ id: c.id, name: c.name, customer_label: c.customer_label ?? null })),
    source: g.source,
  };
}

/** The group stored with a vehicle (keys, labels, cluster ids - no cluster names) as a pick group. */
export function storedPickGroup(g: { node_key: string; node_label: string; sub_key: string | null; sub_label: string | null; cluster_ids?: readonly number[]; source: GroupInfo["source"] }): PickGroup {
  return { node_key: g.node_key, node_label: g.node_label, sub_key: g.sub_key, sub_label: g.sub_label, clusters: (g.cluster_ids ?? []).map((id) => ({ id, name: "", customer_label: null })), source: g.source };
}

/** '기아 쏘렌토 › 신형쏘렌토(MQ4) · 디젤 A/T': the node label with the maker of its key (internal screens keep 세대 미상). */
export function nodeTitle(g: Pick<PickGroup, "node_key" | "node_label">): string {
  const maker = g.node_key.split("|")[0] ?? "";
  return maker && !g.node_label.startsWith(maker) ? `${maker} ${g.node_label}` : g.node_label;
}

/** A 차종·세대 label without the unknown-세대 marker ('쏘렌토 › (세대 미상) · 디젤 A/T' -> '쏘렌토 · 디젤 A/T'), for customers. */
export function customerNodeLabel(label: string): string {
  return label.replace(/\s*›\s*\(세대 미상\)/, "").trim();
}

// ------------------------------------------------------------------ 차종·세대 scope (AAA_SEARCH_CONTRACT §2.3)

/**
 * A lot against the requested generations of its family: PASS when its stem (제조사|차종|세대 of the node key) is
 * one of theirs. Otherwise the table generation of the 세대 (lotGeneration): a phase string of another phase or
 * generation FAILs; a 세대 that only gives the generation - its code ("MQ4", the gen_code match of
 * AAA_SEARCH_CONTRACT §2.3 until AAA returns it), a code in brackets ("…(DL3)") or an ordinal ("7시리즈(7세대)") -
 * PASSes a whole-generation scope and is UNKNOWN under a phase of it (which phase cannot be told). An empty 세대
 * (세대 미상) or one the table does not know (it was built from one auction day) is UNKNOWN when its year is inside a
 * generation span ±1, else FAIL. A family without a generation entry is not restricted. `family` is the lot's
 * canonical model (listingModel).
 */
export function generationCheck(generations: readonly GenerationScope[], family: string, year: number | null, key: string): Check {
  const mine = generations.filter((g) => g.family === family);
  if (!mine.length) return "pass";
  const inSpan = (): Check => (mine.some((g) => g.years !== null && year !== null && year >= g.years[0] - 1 && (g.years[1] === null || year <= g.years[1] + 1)) ? "unknown" : "fail");
  const gen = key.split("|")[2] ?? "";
  if (!gen.trim()) return inSpan();
  const stem = stemKey(nodeStem(key));
  if (mine.some((g) => g.stems.some((s) => stemKey(s) === stem))) return "pass";
  const known = lotGeneration(nodeStem(key), family);
  if (!known) return inSpan();
  const byCode = mine.filter((g) => g.codes.some((c) => nkey(c) === nkey(known.code)));
  if (!byCode.length || known.phase) return "fail"; // another generation, or a phase outside the requested ones
  const whole = byCode.some((g) => {
    const all = generationStems(family, known.code);
    const have = new Set(g.stems.map(stemKey));
    return !all || all.every((s) => have.has(stemKey(s)));
  });
  return whole ? "pass" : "unknown";
}

/** Whether the generation table knows the 세대 of a node key (else the scope check could only read its year). */
export function tableKnowsGeneration(key: string, family: string): boolean {
  return lotGeneration(nodeStem(key), family) !== null;
}

// ------------------------------------------------------------------ C 블록 정규화 값 (class mode)

/** The six C fields a class-only answer shows (the user's 모닝 example), in that order. */
export const C_PROFILE_FIELDS = ["manufacturer_tier", "vehicle_kind", "body_type", "fuel_type", "transmission", "color4"] as const;

/** Codebook Korean labels of those fields and their codes (used_car_vector_codebook_v6 category_block_layout). */
export const C_LABELS: Readonly<Record<string, string>> = {
  manufacturer_tier: "제조사 티어",
  MT_KOR_MASS: "국산 대중",
  MT_KOR_PREM: "국산 프리미엄",
  MT_EU_PREM: "유럽 프리미엄",
  MT_EU_MASS: "유럽 대중",
  MT_JP: "일본",
  MT_US: "미국",
  MT_EV: "전기차 전용",
  MT_EXOTIC: "슈퍼카·초고가",
  vehicle_kind: "종별(자동차관리법 분류)",
  VK_PASS: "승용",
  VK_VAN: "승합",
  VK_TRUCK: "화물",
  VK_SPECIAL: "특수",
  body_type: "차종(크기·형태)",
  BT_LIGHT: "경차",
  BT_SUB: "소형",
  BT_COMPACT: "준중형",
  BT_MID: "중형",
  BT_LARGE_S: "준대형",
  BT_LARGE: "대형",
  BT_SUV_S: "소형 SUV",
  BT_SUV_M: "중형 SUV",
  BT_SUV_L: "대형 SUV",
  BT_RV: "RV/미니밴/승합",
  BT_SPORT: "스포츠/쿠페/컨버터블",
  BT_TRUCK: "화물/밴/특장",
  fuel_type: "연료·동력",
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
  FU_ETC: "기타/미상",
  transmission: "변속기",
  TR_AT: "자동(토크컨버터)",
  TR_MT: "수동",
  TR_CVT: "무단(CVT)",
  TR_DCT: "듀얼클러치(DCT/DSG)",
  TR_SAT: "세미오토",
  TR_RED: "감속기(전기차 1단)",
  color4: "색상군",
  CG_WHITE: "흰색·진주",
  CG_BLACK: "검정",
  CG_GRAYSILVER: "회색·은색",
  CG_CHROMATIC: "유채색·기타",
};

/** The C 블록 정규화 값 of a lot as X3 returns it (CProfile): the six fields and body_config it has codes for. */
export function cProfile(c: Readonly<Record<string, readonly string[]>> | null | undefined): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const f of C_PROFILE_KEYS) if (c?.[f]?.length) out[f] = [...c[f]!];
  return out;
}

/** '제조사 티어 국산 대중 | 종별(자동차관리법 분류) 승용 | …' - the format of the user's 모닝 example. */
export function cProfileText(profile: Readonly<Record<string, readonly string[]>>): string {
  return C_PROFILE_FIELDS.filter((f) => profile[f]?.length)
    .map((f) => `${C_LABELS[f]} ${profile[f]!.map((code) => C_LABELS[code] ?? code).join("/")}`)
    .join(" | ");
}

// ------------------------------------------------------------------ 차종·세대 diversity

/**
 * Round-robin over 차종·세대 nodes: the items (already in the order wanted inside a node) are grouped by node, the
 * nodes ordered by their first item, then each pass takes up to `perPass` items from every node in that order.
 */
export function diversify<T>(items: readonly T[], nodeOf: (x: T) => string, perPass = 2): T[] {
  const groups = new Map<string, T[]>();
  for (const x of items) {
    const k = nodeOf(x);
    const g = groups.get(k);
    if (g) g.push(x);
    else groups.set(k, [x]);
  }
  const out: T[] = [];
  for (let pass = 0; out.length < items.length; pass++) {
    for (const g of groups.values()) out.push(...g.slice(pass * perPass, (pass + 1) * perPass));
  }
  return out;
}

/**
 * diversify within each run of equal scores (items already sorted best first): the round-robin is a tie-break, so an
 * item never moves ahead of one with a higher score ([A1, A2, A3 at 1.0, B1 at 0.4] stays A1, A2, A3, B1).
 */
export function diversifyTies<T>(items: readonly T[], scoreOf: (x: T) => number, nodeOf: (x: T) => string, perPass = 2): T[] {
  const out: T[] = [];
  for (let i = 0; i < items.length; ) {
    let j = i;
    while (j < items.length && Math.abs(scoreOf(items[j]!) - scoreOf(items[i]!)) < 1e-9) j++;
    out.push(...diversify(items.slice(i, j), nodeOf, perPass));
    i = j;
  }
  return out;
}
