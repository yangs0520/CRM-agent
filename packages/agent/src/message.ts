/**
 * Customer message for METHOD 3, rendered for one recipient (whatsapp-design §11 F1), grouped by the AUTO AUCTION
 * ANALYSIS classification (정의 1: 차종·세대 > 하위군 > 클러스터, PRD §3 D14). Each car shows the 9 vehicle details of
 * the user's 4.2 list - 제조사 · 차량명 · 최초등록일 or 연식 · 주행 · 색상 · 연료 · 배기량 · 변속 · 인승 - and the
 * offer price only:
 *
 *   groups    차종·세대 nodes ordered by their best-ranked pick; inside a node the 하위군 by their best-ranked pick
 *   numbers   one numbering over the whole message in display order (the dispatch lot keys follow it), so the
 *             customer can reply with numbers
 *   하위군     a line only when the node has more than one 하위군 among the picks and the label is not 단일
 *   unknown   a field the lot does not know is left out of its line (the unknown-세대 marker too)
 *
 * Start / hammer / reserve / transaction prices, scores, the auction house, lot number and auction date, cluster
 * names, unknown reasons, VIN and plate never appear (PRD §3 D4, AC-9); a cluster shows only through an owner-set
 * customer label. The VIS shows only as the stock number (재고번호) of G9's own stock - won or purchased - never on an
 * auction lot before purchase (PRD §3 D15, Q34). Korean recipients read the site's names; English ones the canonical
 * make and model, the generation code of the table and translated codes.
 */
import { COLOR_GROUPS, type AgentConfig, type ColorGroup, type Customer, type DispatchMessage, type Inquiry, type ScopeClass, type Vehicle, type VehicleDetails } from "@crm/contracts";
import { stockNumber } from "./lot-price.js";
import { fmtInt, fmtKm, fmtMoney } from "./money.js";
import { lotGeneration } from "./parser/generations.js";
import { offerPrice, quotePrice } from "./pricing.js";
import { pyTitle } from "./pycase.js";
import { C_LABELS, customerNodeLabel, nodeStem, storedPickGroup, type PickGroup } from "./v6/groups.js";

/** One recommended lot: its vehicle record, and from the X3 result its 9 details and group when known. */
export interface MessagePick {
  vehicle_id: string;
  /** The 9 vehicle details of the X3 result; without them the vehicle record stands in. */
  details?: VehicleDetails | null;
  /** 차종·세대 / 하위군 / clusters of the lot; without it the group stored with the vehicle. */
  group?: PickGroup | null;
  /** Class mode: the requested classes the lot is in - the group header names them ("[경차] 기아 모닝 › …"). */
  classes?: readonly ScopeClass[] | null;
}

export interface MessageItem {
  /** The number the customer sees (display order). */
  n: number;
  pick: MessagePick;
  vehicle: Vehicle;
  details: VehicleDetails;
  /** The pick's group, else the one stored with the vehicle. */
  group: PickGroup | null;
}

export interface MessageGroup {
  /** The 차종·세대 node key (a vehicle without a group: its make, model and generation). */
  key: string;
  group: PickGroup | null;
  /** The node's first (best-ranked) vehicle - the canonical names of an English header. */
  vehicle: Vehicle;
  classes: readonly ScopeClass[];
  subs: Array<{ key: string; label: string | null; items: MessageItem[] }>;
}

type PriceCfg = Pick<AgentConfig, "offer_markup" | "offer_price_round"> & Partial<Pick<AgentConfig, "fx_rates" | "quote_price_round">>;

/** The picks grouped 차종·세대 > 하위군 in display order and numbered 1..n; picks without a vehicle are left out. */
export function groupPicks(picks: ReadonlyArray<MessagePick>, vehiclesById: ReadonlyMap<string, Vehicle>): MessageGroup[] {
  const groups = new Map<string, MessageGroup>();
  for (const pick of picks) {
    const vehicle = vehiclesById.get(pick.vehicle_id);
    if (!vehicle) continue;
    const group = pick.group ?? (vehicle.group ? storedPickGroup(vehicle.group) : null);
    const key = group?.node_key ?? `\u0000${vehicle.make}|${vehicle.model}|${vehicle.generation ?? ""}`;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { key, group, vehicle, classes: [...(pick.classes ?? [])], subs: [] }));
    // 하위군 by label: two subgroups a customer cannot tell apart (the same label) are one line, never printed twice
    const subKey = group?.sub_key ?? "";
    const subLabel = group?.sub_label ?? null;
    let sub = g.subs.find((s) => s.key === subKey || (subLabel !== null && s.label === subLabel));
    if (!sub) g.subs.push((sub = { key: subKey, label: subLabel, items: [] }));
    sub.items.push({ n: 0, pick, vehicle, details: pick.details ?? vehicleDetails(vehicle), group });
  }
  let n = 0;
  for (const g of groups.values()) for (const s of g.subs) for (const it of s.items) it.n = ++n;
  return [...groups.values()];
}

/** The vehicle ids in the order the customer sees them numbered. */
export function messageOrder(groups: readonly MessageGroup[]): string[] {
  return groups.flatMap((g) => g.subs.flatMap((s) => s.items.map((it) => it.pick.vehicle_id)));
}

const VEHICLE_FUEL_CODES: Readonly<Record<string, string>> = { gasoline: "FU_GAS", diesel: "FU_DSL", lpg: "FU_LPG", electric: "FU_EV", hydrogen: "FU_FCEV", cng: "FU_CNG" };
const VEHICLE_TRANS_CODES: Readonly<Record<string, string>> = { auto: "TR_AT", manual: "TR_MT" };
const isColorGroup = (x: unknown): x is ColorGroup => (COLOR_GROUPS as readonly unknown[]).includes(x);

/** The 9 details of a stored vehicle (no X3 result at hand): canonical names, codes where the canonical name tells one. */
export function vehicleDetails(v: Vehicle): VehicleDetails {
  const fr = v.first_registration && /^\d{4}-\d{2}(-\d{2})?$/.test(v.first_registration) ? v.first_registration : null;
  return {
    maker: titleName(v.make),
    name: { family: titleName(v.model), gen: v.generation ?? null, trim: v.trim ?? null },
    first_registration: fr,
    year: v.year,
    km: Number.isFinite(v.mileage_km) && v.mileage_km >= 0 ? v.mileage_km : null,
    color: { raw: v.color, group4: isColorGroup(v.color_group) ? v.color_group : null },
    fuel: { code: (v.fuel && VEHICLE_FUEL_CODES[v.fuel]) || null, label: v.fuel },
    cc: v.displacement_cc !== null && Number.isInteger(v.displacement_cc) && v.displacement_cc > 0 ? v.displacement_cc : null,
    transmission: { code: (v.transmission && VEHICLE_TRANS_CODES[v.transmission]) || null, label: v.transmission_label ?? v.transmission },
    seats: v.seats !== null && v.seats !== undefined && v.seats >= 2 && v.seats <= 45 ? v.seats : null,
    seats_source: v.seats_source ?? null,
  };
}

/** A canonical name for customers: str.title(), with a token holding a digit in capitals ("gv80" -> GV80, "k5" -> K5). */
export function titleName(s: string): string {
  return pyTitle(s)
    .split(" ")
    .map((w) => (/\d/.test(w) ? w.toUpperCase() : w))
    .join(" ");
}

const HANGUL = /[ㄱ-ㆎ가-힣]/;
const latin = (s: string | null | undefined): string | null => (s && !HANGUL.test(s) ? s : null);

const CLASS_KO: Readonly<Record<string, string>> = { suv: "SUV", sedan: "세단", light: "경차", truck: "화물", van: "승합", coupe: "쿠페" };
const CLASS_EN: Readonly<Record<string, string>> = { suv: "SUV", sedan: "Sedan", light: "Light car", truck: "Truck", van: "Van", coupe: "Coupe" };
/** The fuel part of a 차종·세대 node key in English. */
const NODE_FUEL_EN: Readonly<Record<string, string>> = { 가솔린: "Gasoline", 디젤: "Diesel", LPG: "LPG", "가솔린+LPG": "Gasoline/LPG", 하이브리드: "Hybrid", PHEV: "Plug-in hybrid", 전기: "Electric", 수소: "Hydrogen", CNG: "CNG" };
const FUEL_EN: Readonly<Record<string, string>> = {
  FU_GAS: "gasoline",
  FU_DSL: "diesel",
  FU_LPG: "LPG",
  FU_GAS_LPG: "gasoline/LPG",
  FU_MHEV: "mild hybrid",
  FU_HEV_G: "hybrid",
  FU_HEV_D: "diesel hybrid",
  FU_PHEV: "plug-in hybrid",
  FU_EV: "electric",
  FU_FCEV: "hydrogen",
  FU_CNG: "CNG",
};
const TRANS_KO: Readonly<Record<string, string>> = { TR_AT: "자동", TR_CVT: "자동", TR_DCT: "자동", TR_RED: "자동", TR_SAT: "세미오토", TR_MT: "수동" };
const TRANS_EN: Readonly<Record<string, string>> = { TR_AT: "automatic", TR_CVT: "automatic", TR_DCT: "automatic", TR_RED: "automatic", TR_SAT: "semi-automatic", TR_MT: "manual" };
const COLOR_KO: Readonly<Record<string, string>> = { CG_WHITE: "흰색·진주", CG_BLACK: "검정", CG_GRAYSILVER: "회색·은색", CG_CHROMATIC: "유채색" };
const COLOR_EN: Readonly<Record<string, string>> = { CG_WHITE: "white", CG_BLACK: "black", CG_GRAYSILVER: "grey/silver", CG_CHROMATIC: "coloured" };
/** 하위군 values in English (the other values - 4WD, 2WD - read the same). */
const SUB_EN: Readonly<Record<string, string>> = {
  밴: "van",
  승용: "passenger",
  해치백: "hatchback",
  세단: "sedan",
  픽업: "pickup",
  카고: "cargo",
  탑차: "box body",
  냉동탑: "refrigerated box",
  냉장탑: "chilled box",
  윙바디: "wing body",
  덤프: "dump",
  더블캡: "double cab",
  킹캡: "king cab",
  슈퍼캡: "super cab",
  일반캡: "regular cab",
};
const SUB_KEY_EN: Readonly<Record<string, string>> = { "밴/승용": "body", 차체: "body", 배기량: "engine size", 구동: "drive", 인승: "seats", 적재함: "cargo body" };

/** A 하위군 label in English: '4WD · 7인승 · 2.2' -> '4WD · 7 seats · 2.2L', '구동 미상' -> 'drive unknown'. */
export function subLabelEn(label: string): string {
  return label
    .split(" · ")
    .map((part) => {
      const unknown = /^(.+) 미상$/.exec(part);
      if (unknown) return `${SUB_KEY_EN[unknown[1]!] ?? unknown[1]} unknown`;
      const seats = /^(\d+)인승$/.exec(part);
      if (seats) return `${seats[1]} seats`;
      if (/^\d\.\d$/.test(part)) return `${part}L`;
      return part
        .split(" ")
        .map((w) => SUB_EN[w] ?? w)
        .join(" ");
    })
    .join(" · ");
}

/**
 * The generation code of the table for a lot's 차종·세대 stem, else its 세대 string. `phase` adds "facelift" (2, 3 …
 * for a later one) when the 세대 string names a facelift phase - 신형 카니발(KA4) and 더 뉴카니발(KA4) read "KA4" and
 * "KA4 facelift" where both headers would otherwise read the same.
 */
function generationName(stem: string, gen: string | null, phase = false): string | null {
  if (!gen?.trim()) return null;
  const t = lotGeneration(stem);
  if (!t) return gen;
  const fl = phase ? /\.FL(\d*)$/.exec(t.phase_id ?? "") : null;
  return fl ? `${t.code} facelift${!fl[1] || fl[1] === "1" ? "" : ` ${fl[1]}`}` : t.code;
}

/**
 * The group headers of a message (groupHeader): an English header two 차종·세대 nodes would share (the code drops the
 * phase) names the facelift phase, else the 세대 string beside it - two groups never read the same.
 */
export function groupHeaders(groups: readonly MessageGroup[], ko: boolean): string[] {
  const shared = (hs: readonly string[]) => (h: string) => hs.filter((x) => x === h).length > 1;
  const plain = groups.map((g) => groupHeader(g, ko));
  if (ko || !plain.some(shared(plain))) return plain;
  const phased = groups.map((g, i) => (shared(plain)(plain[i]!) ? groupHeader(g, ko, true) : plain[i]!));
  return phased.map((h, i) => {
    const gen = groups[i]!.group?.node_key.split("|")[2] ?? "";
    return shared(phased)(h) && gen ? `${h} (${gen})` : h;
  });
}

/**
 * A group header: '[경차] 기아 모닝 › 올 뉴모닝 · 가솔린 A/T' (ko), '[Light car] Kia Morning JA · Gasoline A/T' (en; `phase`
 * names a facelift phase, groupHeaders).
 */
export function groupHeader(g: MessageGroup, ko: boolean, phase = false): string {
  const cls = g.classes.length ? `[${g.classes.map((c) => (ko ? CLASS_KO : CLASS_EN)[c] ?? c).join("/")}] ` : "";
  const v = g.vehicle;
  if (!g.group) return cls + [titleName(v.make), titleName(v.model), v.generation && (ko || latin(v.generation)) ? v.generation : null].filter(Boolean).join(" ");
  const [maker = "", , gen = "", fuel = "", trans = ""] = g.group.node_key.split("|");
  if (ko) {
    const label = customerNodeLabel(g.group.node_label);
    return `${cls}${maker && !label.startsWith(maker) ? `${maker} ` : ""}${label}`;
  }
  const ft = [fuel ? NODE_FUEL_EN[fuel] ?? fuel : "", trans].filter(Boolean).join(" ");
  return `${cls}${[titleName(v.make), titleName(v.model), generationName(nodeStem(g.group.node_key), gen, phase)].filter(Boolean).join(" ")}${ft ? ` · ${ft}` : ""}`;
}

/** The 하위군 line of a sub, or null when it is not printed (one 하위군 among the node's picks, or 단일). */
export function subLine(g: MessageGroup, s: MessageGroup["subs"][number], ko: boolean): string | null {
  if (g.subs.length < 2 || !s.label || s.label === "단일") return null;
  return ko ? s.label : subLabelEn(s.label);
}

/**
 * The 9 details of one car in the recipient's language, unknown fields left out. English recipients read the
 * vehicle's canonical make and model when it is at hand, the generation code of the table (else the 세대 string, as
 * in the header) and the trim only when it is written in Latin letters.
 */
export function detailsLine(it: { details: VehicleDetails; vehicle?: Vehicle | null; group?: PickGroup | null }, ko: boolean): string[] {
  const d = it.details;
  const v = it.vehicle;
  const stem = it.group ? nodeStem(it.group.node_key) : `${d.maker}|${d.name.family}|${d.name.gen ?? ""}`;
  const name = ko ? [d.maker, d.name.family, d.name.gen, d.name.trim] : [v ? titleName(v.make) : d.maker, v ? titleName(v.model) : d.name.family, generationName(stem, d.name.gen), latin(d.name.trim)];
  const fr = d.first_registration;
  const year = ko
    ? d.year !== null
      ? `${d.year}년식${fr ? `(최초등록 ${fr})` : ""}`
      : fr && `최초등록 ${fr}`
    : d.year !== null
      ? `${d.year}${fr ? ` (first registered ${fr})` : ""}`
      : fr && `first registered ${fr}`;
  const g4 = d.color.group4;
  const colour = ko ? d.color.raw || (g4 ? COLOR_KO[g4] : null) : g4 ? COLOR_EN[g4] : latin(d.color.raw);
  const fuelCode = d.fuel.code && d.fuel.code !== "FU_ETC" ? d.fuel.code : null;
  const fuel = ko ? (d.fuel.label && HANGUL.test(d.fuel.label) ? d.fuel.label : fuelCode ? C_LABELS[fuelCode] ?? d.fuel.label : d.fuel.label) : fuelCode ? FUEL_EN[fuelCode] ?? null : latin(d.fuel.label);
  const tc = d.transmission.code;
  const trans = ko ? (tc && TRANS_KO[tc]) || d.transmission.label : (tc && TRANS_EN[tc]) || latin(d.transmission.label);
  return [
    name.filter((x) => x && x.trim()).join(" "),
    year,
    d.km !== null ? fmtKm(d.km) : null,
    colour,
    fuel,
    d.cc ? (ko ? `${fmtInt(d.cc)}cc` : `${fmtInt(d.cc)} cc`) : null,
    trans,
    d.seats ? (ko ? `${d.seats}인승` : `${d.seats} seats`) : null,
  ].filter((x): x is string => !!x && !!x.trim());
}

/** Owner-set customer labels of the clusters a lot matches (names stay internal). */
const customerLabels = (g: PickGroup | null | undefined): string[] => [...new Set((g?.clusters ?? []).map((c) => c.customer_label).filter((x): x is string => !!x && !!x.trim()))];

/** The offer price of a vehicle in the quote currency: converted when the quote is not KRW (the KRW base stays beside it in text). */
function quoted(v: Vehicle, cfg: PriceCfg, quote: string): { krw: number; amount: number; currency: string; converted: boolean } | null {
  const price = offerPrice(v, cfg);
  if (price === null) return null;
  const converted = quote !== "KRW" && v.currency.toUpperCase() === "KRW" && !!cfg.fx_rates;
  return converted
    ? { krw: price, amount: quotePrice(price, quote, { fx_rates: cfg.fx_rates!, quote_price_round: cfg.quote_price_round ?? {} }), currency: quote, converted }
    : { krw: price, amount: price, currency: v.currency, converted };
}

export function renderMessage(
  /** The recipient's own inquiry; null for a similar customer of the cluster, who gets no inquiry reference. */
  inquiry: Pick<Inquiry, "inquiry_id"> | null,
  /** The recipient: the greeting and the language are theirs. */
  customer: Pick<Customer, "name" | "language">,
  picks: ReadonlyArray<MessagePick>,
  vehiclesById: ReadonlyMap<string, Vehicle>,
  cfg: PriceCfg,
  opts: { currency?: string } = {},
): { subject: string; body: string } {
  // KRW is the base price; a USD / EUR quote shows the conversion with the KRW price beside it (PRD Q24)
  const quote = (opts.currency ?? "KRW").toUpperCase();
  const ko = (customer.language || "en").toLowerCase().startsWith("ko");
  const groups = groupPicks(picks, vehiclesById);
  const headers = groupHeaders(groups, ko);
  const lines: string[] = [];
  for (const [i, g] of groups.entries()) {
    lines.push(`■ ${headers[i]}`);
    for (const s of g.subs) {
      const sub = subLine(g, s, ko);
      if (sub) lines.push(`  ▸ ${sub}`);
      for (const it of s.items) {
        const bits = detailsLine(it, ko);
        const stock = stockNumber(it.vehicle);
        if (stock) bits.push(ko ? `재고번호 ${stock}` : `stock no. ${stock}`);
        bits.push(...customerLabels(it.group));
        const p = quoted(it.vehicle, cfg, quote);
        if (p) bits.push((ko ? "가격 " : "price ") + (p.converted ? `${fmtMoney(p.amount, p.currency)} (${fmtMoney(p.krw, "KRW")})` : fmtMoney(p.amount, p.currency)));
        else bits.push(ko ? "가격 별도 안내" : "price on request"); // not an offer target; the search never picks such lots
        lines.push(`   ${it.n}. ${bits.join(" · ")}`);
      }
    }
  }
  const n = groups.reduce((a, g) => a + g.subs.reduce((b, s) => b + s.items.length, 0), 0);
  if (!inquiry) {
    return ko
      ? {
          subject: `관심 조건에 맞는 경매 차량 ${n}대 안내`,
          body:
            `${customer.name} 님, 안녕하세요.\n\n` +
            `그동안 관심을 보여 주신 조건과 비슷한 경매 차량 ${n}대를 차종·세대별로 안내드립니다.\n\n` +
            lines.join("\n") +
            "\n\n관심 있는 차량 번호를 회신해 주시면 상세 견적을 보내드리겠습니다.\n감사합니다.",
        }
      : {
          subject: `${n} auction vehicles you may be interested in`,
          body:
            `Dear ${customer.name},\n\n` +
            `Based on your earlier requests we found ${n} auction vehicles you may be interested in, by model and generation:\n\n` +
            lines.join("\n") +
            "\n\nReply with the numbers you are interested in and we will send a detailed quotation.\nBest regards",
        };
  }
  if (ko) {
    return {
      subject: `[문의 ${inquiry.inquiry_id}] 조건에 맞는 경매 차량 ${n}대 안내`,
      body:
        `${customer.name} 님, 안녕하세요.\n\n` +
        `문의하신 조건으로 경매 분석 결과를 검색한 매칭 차량 ${n}대를 차종·세대별로 안내드립니다.\n\n` +
        lines.join("\n") +
        "\n\n관심 있는 차량 번호를 회신해 주시면 상세 견적을 보내드리겠습니다.\n감사합니다.",
    };
  }
  return {
    subject: `[Inquiry ${inquiry.inquiry_id}] ${n} auction vehicles matching your request`,
    body:
      `Dear ${customer.name},\n\n` +
      `Based on your inquiry we searched the latest auction analysis and found ${n} matching vehicles, by model and generation:\n\n` +
      lines.join("\n") +
      "\n\nReply with the numbers you are interested in and we will send a detailed quotation.\nBest regards",
  };
}

/**
 * X4 items of one recipient's plan, in the numbered order of its message: the 9 details, the group labels (차종·세대
 * without the unknown-세대 marker, the 하위군 only when the message prints its line, owner-set cluster labels) and the
 * offer price in the quote currency - no date, internal price or cluster name - and `vis`, the stock number the body
 * prints (G9's own stock only). `lot_key` is the internal join key (it encodes house, round and entry): the channel
 * sends the body only, never the items' keys.
 */
export function dispatchItems(groups: readonly MessageGroup[], cfg: PriceCfg, opts: { currency?: string } = {}): DispatchMessage["items"] {
  const quote = (opts.currency ?? "KRW").toUpperCase();
  return groups.flatMap((g) =>
    g.subs.flatMap((s) =>
      s.items.map((it) => {
        const p = quoted(it.vehicle, cfg, quote);
        const labels = customerLabels(it.group);
        return {
          lot_key: it.pick.vehicle_id,
          vis: stockNumber(it.vehicle),
          details: it.details,
          group: {
            node_label: g.group ? customerNodeLabel(g.group.node_label) : groupHeader({ ...g, classes: [] }, true),
            sub_label: subLine(g, s, true),
            cluster_label: labels.length ? labels.join(", ") : null,
          },
          offer_price: p ? p.amount : null,
          currency: p ? p.currency : it.vehicle.currency,
        };
      }),
    ),
  );
}
