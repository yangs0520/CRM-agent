/**
 * CRM 시험 페이지 — the trial console's inquiry test in one self-contained web page.
 *
 * Runs the CRM's own code in the browser (rule-based parser, PII redaction, METHOD 3 targeting,
 * offer price, constraints, quote currency) over one auction day of AUTO AUCTION ANALYSIS encoder
 * files: the built-in made-up sample, or files the user opens. Opened files stay in this browser;
 * the page makes no network requests and sends nothing (its CSP forbids connections).
 * The 메시지 분류 시험 tab runs the keyword-rule message classifier (R6) on typed text - no
 * database and no learned model.
 * Every value is inserted as text, never as HTML.
 */
import { AgentConfig, Customer, QUOTE_CURRENCIES, type Inquiry, type ProcessTrace, type QuoteCurrency, type SearchRequest } from "@crm/contracts";
import { referenceScore, WEIGHT_PROFILES } from "@crm/encoding";
import { offerPriceForLot, type NotOfferedReason } from "../src/lot-price.js";
import { classifyMessage, type AttachmentType, type MessageClassification } from "../src/messages/classify.js";
import { chipClass, evidenceItems, groupName, labelDetail, markSegments, refText, sourceText, textSpans } from "../src/messages/display.js";
import { labelChip } from "../src/messages/taxonomy.js";
import { fmtFixed, fmtInt, fmtMoney } from "../src/money.js";
import { RuleBasedInquiryParser } from "../src/parser/rules.js";
import { quotePrice } from "../src/pricing.js";
import { AAA_FILE_PATTERNS, buildAaaDay, COLLECTOR_FILE, ISSUE_LABELS, trialLotPrice, type TrialLot, type VectorFileSource } from "../src/trial/aaa-parse.js";
import { STANDIN_LABEL } from "../src/trial/standin.js";
import { codesText, conditionsText, hitDecisionText, hitScoreText, keysText, modeText, pickGroups, processSummary, QUEUE_LABELS, scopeText, searchHitRows, thresholdText, type SearchHitRow } from "../src/trial/hits.js";
import { buildTrialWorld, type TrialWorld } from "../src/trial/world-core.js";
import { inquiryConditions } from "../src/v6/requirements.js";
import { queryText, target, type TargetingResult } from "../src/v6/targeting.js";

// ------------------------------------------------------------------ DOM helpers (text only)

type Child = Node | string | number | null | undefined | false;
function h(tag: string, attrs: Record<string, string | boolean | ((e: Event) => void)> = {}, ...children: Child[]): HTMLElement {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (typeof v === "function") el.addEventListener(k, v);
    else if (v === true) el.setAttribute(k, "");
    else if (v !== false) el.setAttribute(k, v);
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) el.append(typeof c === "number" ? String(c) : c);
  return el;
}
const $ = (id: string) => document.getElementById(id)!;
const replace = (id: string, ...nodes: Child[]) => $(id).replaceChildren(...nodes.filter((n): n is Node | string => n !== null && n !== undefined && n !== false).map((n) => (typeof n === "number" ? String(n) : n)));

const REASONS: Readonly<Record<NotOfferedReason, string>> = {
  WON_BY_US_UNKNOWN: "낙찰 — 자사 낙찰 여부 칸 없음, 제시 안 함",
  TRANSACTION_KIND_UNKNOWN: "실거래가 종류 없음, 제시 안 함",
  NO_APPLIED_PRICE: "적용 가격 없음 (예측 시세·희망가 없음)",
  CANCELLED: "취소",
  NEVER_OFFERED: "타인 낙찰·판매 완료, 제시 안 함",
  RESULT_UNKNOWN: "경매 결과 미확인, 제시 안 함",
  // kit 0.12.9 (Q168): no longer given - a lot in progress is offered at its 예측 낙찰가; the label reads a search stored before
  IN_AUCTION: "경매 진행 중 — 0.12.8 까지 제시 안 함(Q67) · 0.12.9 부터 제시(Q168)",
  PASSED_CLOSED: "유찰 — 경매 종료 뒤이거나 경매일 확인 안 됨, 제시 안 함 (Q68)",
};
const BASIS: Readonly<Record<string, string>> = { upcoming: "예측 낙찰가", passed: "희망가", won: "낙찰가", purchased: "매입가" };
const SAMPLES = [
  "쏘렌토 디젤 2020년식 이상, 예산 4000만원, 주행 8만km 이하",
  "Kia Sorento diesel 2021, budget $35,000",
  "그랜저 가솔린 2019년식 예산 2500만원",
  "포터 화물 디젤 2019~2020",
  "카니발 9인승 디젤 2021 예산 4500만원 연락처 010-1234-5678",
  "Need Hyundai Porter 2020 for Kyrgyzstan, budget 15000 USD",
];

const man = (x: number | null | undefined) => (x === null || x === undefined ? "—" : `${fmtInt(x)}만`);
const won = (x: number | null | undefined) => (x === null || x === undefined ? "—" : fmtMoney(x, "KRW"));
const num = (x: number | null | undefined, d = 3) => (x === null || x === undefined || !Number.isFinite(x) ? "—" : fmtFixed(x, d));
const resultText = (l: TrialLot): string => {
  if (!l.result) return "경매 전";
  if (l.result === "낙찰") return l.hammer_manwon !== null ? `낙찰 ${man(l.hammer_manwon)}` : `낙찰 · ${l.result_note ?? "금액 비공개"}`;
  if (l.result === "유찰") return l.hope_manwon !== null ? `유찰 · 희망 ${man(l.hope_manwon)}` : "유찰 · 희망가 없음";
  return l.result;
};
const place = (l: TrialLot) => [l.round ? `${l.round}회` : null, l.lane, l.entry_no].filter(Boolean).join(" ");

// ------------------------------------------------------------------ state

interface Settings {
  markup: number;
  usd: number;
  eur: number;
}
interface TestCustomer {
  language: string;
  channel: string;
  country: string;
  quote: "" | QuoteCurrency;
}
interface Run {
  text: string;
  at: string;
  inquiry: Inquiry;
  result: TargetingResult;
  currency: QuoteCurrency;
  filters: SearchRequest["filters"];
  /** Every X3 hit in search order with the CRM decision (the in-page X3 stand-in is deterministic). */
  hits: SearchHitRow[];
  /** The stages of process 4.1 as the in-page stand-in reports them. */
  process: ProcessTrace | null;
  decisions: Map<string, "approved" | "rejected">;
}

const DEFAULT_CFG = AgentConfig.parse({});
const state = {
  world: null as TrialWorld | null,
  source: "기본 시료 (만든 자료)",
  settings: { markup: DEFAULT_CFG.offer_markup, usd: DEFAULT_CFG.fx_rates.USD!, eur: DEFAULT_CFG.fx_rates.EUR! } as Settings,
  customer: { language: "ko", channel: "whatsapp", country: "AE", quote: "" } as TestCustomer,
  runs: [] as Run[],
  lotFilter: { site: "", result: "", decision: "", q: "" },
  openLot: null as string | null,
};

function config(): AgentConfig {
  return AgentConfig.parse({ offer_markup: state.settings.markup, fx_rates: { ...DEFAULT_CFG.fx_rates, USD: state.settings.usd, EUR: state.settings.eur } });
}

// ------------------------------------------------------------------ files

async function* gzRows(bytes: Uint8Array): AsyncGenerator<unknown> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream("gzip")).pipeThrough(new TextDecoderStream());
  const reader = stream.getReader();
  let rest = "";
  const parse = (line: string): unknown => {
    try {
      return JSON.parse(line) as unknown;
    } catch {
      return null;
    }
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (value) rest += value;
    const lines = rest.split("\n");
    rest = done ? "" : lines.pop()!;
    for (const line of lines) if (line.trim()) yield parse(line);
    if (done) break;
  }
}

const b64bytes = (b64: string): Uint8Array => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

interface Fixture {
  date: string;
  dashboard: { name: string; text: string };
  vectors: Array<{ kind: "lot_norm" | "nodes"; name: string; version: string; b64: string }>;
}

async function openFixture(): Promise<void> {
  const fx = JSON.parse($("fixture").textContent!) as Fixture;
  const src = (v: Fixture["vectors"][number]): VectorFileSource => {
    const bytes = b64bytes(v.b64);
    return { version: v.version, name: v.name, bytes: bytes.length, rows: () => gzRows(bytes) };
  };
  const day = await buildAaaDay({ date: fx.date, dashboard: fx.dashboard, lotNorms: fx.vectors.filter((v) => v.kind === "lot_norm").map(src), nodesFiles: fx.vectors.filter((v) => v.kind === "nodes").map(src) });
  state.world = buildTrialWorld(day, { dir: "기본 시료 (만든 자료 — 실제 경매 데이터 아님)", dates: [fx.date], ignored: [] });
  state.source = "기본 시료 (만든 자료)";
}

/** Only whitelisted encoder files are read; anything else is listed and left unopened. */
async function openFiles(list: FileList): Promise<void> {
  const ignored: string[] = [];
  const days = new Map<string, { dashboard?: File; lotNorms: VectorFileSource[]; nodesFiles: VectorFileSource[] }>();
  const dayOf = (d: string) => days.get(d) ?? (days.set(d, { lotNorms: [], nodesFiles: [] }), days.get(d)!);
  for (const f of Array.from(list)) {
    const dash = AAA_FILE_PATTERNS.dashboard.exec(f.name);
    const ln = AAA_FILE_PATTERNS.lotNorm.exec(f.name);
    const nd = AAA_FILE_PATTERNS.nodes.exec(f.name);
    if (dash) dayOf(dash[1]!).dashboard = f;
    else if (ln || nd) {
      const m = (ln ?? nd)!;
      const source: VectorFileSource = { version: m[2]!, name: f.name, bytes: f.size, rows: async function* () { yield* gzRows(new Uint8Array(await f.arrayBuffer())); } };
      (ln ? dayOf(m[1]!).lotNorms : dayOf(m[1]!).nodesFiles).push(source);
    } else ignored.push(COLLECTOR_FILE.test(f.name) ? `${f.name} (차량번호·VIN 포함 수집기 파일 — 읽지 않음)` : `${f.name} (읽지 않음)`);
  }
  const dates = [...days.entries()].filter(([, d]) => d.dashboard).map(([d]) => d).sort();
  if (!dates.length) throw new Error("dashboard_<날짜>.json 파일이 없습니다 — 인코더 출력(norm/)의 dashboard 파일을 함께 고르세요");
  const date = dates.at(-1)!;
  const d = days.get(date)!;
  const day = await buildAaaDay({ date, dashboard: { name: d.dashboard!.name, text: await d.dashboard!.text() }, lotNorms: d.lotNorms, nodesFiles: d.nodesFiles });
  if (dates.length > 1) ignored.push(...dates.slice(0, -1).map((x) => `${x} — 가장 최근 날짜(${date})만 엽니다`));
  state.world = buildTrialWorld(day, { dir: "이 브라우저에서 연 파일 (어디에도 올리지 않음)", dates, ignored });
  state.source = `연 파일 (${date})`;
  state.runs = [];
  state.openLot = null;
}

// ------------------------------------------------------------------ inquiry test (METHOD 3, dry run)

async function runInquiry(text: string): Promise<void> {
  const w = state.world!;
  const cfg = config();
  const now = new Date().toISOString();
  const c = state.customer;
  const customer = Customer.parse({ customer_id: "T-PAGE", name: "T-PAGE", country: c.country.trim().toUpperCase().slice(0, 2) || null, language: c.language, channel: c.channel, quote_currency: c.quote || null });
  // a k / m amount without a currency is read in the customer's quote currency, never in won
  const inquiry = new RuleBasedInquiryParser().parse(text, "T-PAGE", { now, currency: customer.quote_currency ?? "KRW" });
  const result = await target(
    inquiry,
    { customers: new Map([[customer.customer_id, customer]]), profiles: new Map(), customerClusters: [], affinity: {}, lotBoost: {}, lastInbound: new Map() },
    { search: w.search, embedder: w.embedder, lots: w.lotSource },
    now,
    cfg,
  );
  const request = result.request;
  const currency = customer.quote_currency ?? ((QUOTE_CURRENCIES as readonly string[]).includes(inquiry.currency) ? (inquiry.currency as QuoteCurrency) : "KRW");
  // the stand-in is deterministic: the same request with the process trace gives the hits target() judged and the 4.1 stages
  const response = await w.search.search({ ...request, return: { ...request.return, process_trace: true } });
  const hits = searchHitRows(response.results, result);
  state.runs.unshift({ text, at: now, inquiry, result, currency, filters: request.filters, hits, process: response.diagnostics.process ?? null, decisions: new Map() });
  state.runs = state.runs.slice(0, 30);
}

function priceCell(krw: number, currency: QuoteCurrency): string {
  if (currency === "KRW") return won(krw);
  return `${fmtMoney(quotePrice(krw, currency, config()), currency)} (${won(krw)})`;
}

function renderRun(r: Run): HTMLElement {
  const w = state.world!;
  const q = r.inquiry;
  const res = r.result;
  const f = r.filters;
  const kv = (rows: Array<[string, string]>) => h("div", { class: "kv" }, ...rows.flatMap(([k, v]) => [h("b", {}, k), h("span", {}, v)]));
  // picks grouped 차종·세대 > 하위군 as the customer message numbers them; cluster names are internal chips
  const PICK_HEAD = ["#", "순위", "VIS", "차량", "클러스터", "제시 가격", "검색", "점수", "근거"];
  const PICK_COLS = PICK_HEAD.length; // the ■ / ▸ rows span the whole table
  const picks = pickGroups(res).flatMap((g) => [
    h("tr", {}, h("td", { colspan: String(PICK_COLS) }, h("b", {}, `■ ${g.title}`), g.group.group?.source === "crm-recompute" ? h("span", { class: "muted" }, " (CRM 재계산)") : null)),
    ...g.subs.flatMap((s) => [
      s.label ? h("tr", {}, h("td", {}), h("td", { colspan: String(PICK_COLS - 1), class: "muted" }, `▸ 하위군 ${s.label}`)) : null,
      ...s.picks.map(({ n, rank, lot: x }) => {
        const l = w.byKey.get(x.lot_key);
        return h(
          "tr",
          {},
          h("td", { class: "r" }, n),
          h("td", { class: "r" }, rank),
          h("td", { class: "mono" }, x.vis ?? "—"),
          h("td", {}, h("div", {}, l?.name ?? x.label), h("div", { class: "muted" }, l ? `${l.site} ${place(l)} · ${l.year ?? ""} · ${l.km !== null ? `${fmtInt(l.km)} km` : "주행 미상"} · ${resultText(l)}` : x.lot_key)),
          h("td", {}, ...((x.group?.clusters ?? []).length ? x.group!.clusters.map((c) => h("span", { class: "chip" }, `${c.name || `#${c.id}`}${c.customer_label ? ` (고객 표시: ${c.customer_label})` : ""}`)) : ["—"])),
          h("td", { class: "r" }, h("b", {}, priceCell(x.offer_price, r.currency))),
          h("td", { class: "r" }, num(x.search_score)),
          h("td", { class: "r" }, num(x.score)),
          h("td", {}, x.judgment ? h("span", { class: "chip" }, `판정 ${x.judgment}`) : null, ...x.reasons.map((t) => h("span", { class: "chip" }, t))),
        );
      }),
    ]),
  ]).filter((x): x is HTMLElement => x !== null);
  const hitRows = r.hits.map((x) => {
    const l = w.byKey.get(x.lot_key);
    return h(
      "tr",
      {},
      h("td", { class: "r" }, x.rank),
      h("td", { class: "mono" }, x.vis ?? "—"),
      h("td", {}, h("div", {}, l?.name ?? x.lot_key), h("div", { class: "muted" }, l ? `${l.site} ${place(l)}` : "")),
      h("td", {}, x.node ?? "—", x.group_source === "crm-recompute" ? h("span", { class: "muted" }, " (CRM 재계산)") : null),
      h("td", {}, x.sub ?? "—", x.clusters.length ? h("div", {}, ...x.clusters.map((c) => h("span", { class: "chip" }, c))) : null),
      h("td", { class: "r" }, l?.year ?? "—"),
      h("td", { class: "r" }, l?.km != null ? fmtInt(l.km) : "—"),
      h("td", {}, l?.fuel_label ?? "—"),
      h("td", {}, x.judgment ?? "—"),
      h("td", {}, l ? resultText(l) : "—"),
      h("td", { class: "r" }, man(l?.estimate?.pred_manwon)),
      h("td", { class: "r" }, hitScoreText(x, num)),
      h("td", x.decision.kind === "pick" ? { class: "ok" } : {}, hitDecisionText(x.decision, REASONS)),
    );
  });
  const proc = r.process;
  const table = (head: string[], right: number[], rows: HTMLElement[]) =>
    h("div", { class: "table-wrap" }, h("table", {}, h("thead", {}, h("tr", {}, ...head.map((t, i) => h("th", { class: right.includes(i) ? "r" : "" }, t)))), h("tbody", {}, ...rows)));
  const processCard = proc
    ? h(
        "section",
        { class: "card" },
        h("h2", {}, "4.1 탐색 단계"),
        ...processSummary(proc).map((t) => h("p", {}, t)),
        h("h3", {}, `1차 분류 — ${proc.chain === "G" ? "제조사 > 차종 > 세대" : "W > D > I"} (남긴 노드 ${proc.stage1.length}개)`),
        proc.stage1.length ? table(["층", "노드", "T cos", "차량"], [2, 3], proc.stage1.map((x) => h("tr", {}, h("td", {}, x.layer), h("td", { title: x.node }, x.label ?? x.node.slice(0, 12)), h("td", { class: "r" }, num(x.cos)), h("td", { class: "r" }, x.n)))) : h("p", { class: "muted" }, "없음"),
        h("h3", {}, `2차 — C 블록 유사도 (C 노드 ${proc.stage2.length}개)`),
        proc.stage2.length ? table(["C 값", "s_C", "차량"], [1, 2], proc.stage2.map((x) => h("tr", {}, h("td", { title: x.c_node }, codesText(x.codes) || x.c_node.slice(0, 12)), h("td", { class: "r" }, num(x.s_c)), h("td", { class: "r" }, x.n)))) : h("p", { class: "muted" }, "없음"),
        h("p", { class: "muted" }, "시험 T 는 해시 값이라 1차 cos 는 참고용입니다. VIN 이 없는 출품(KOLON 날짜)은 제조사 > 차종 > 세대 사슬(G)이 1차 분류를 맡습니다. 내부 확인용 — 고객에게 보내지 않습니다."),
      )
    : null;
  const decide = (id: string, d: "approved" | "rejected") => () => {
    r.decisions.set(id, d);
    render();
  };
  const plans = res.dispatches.map((d) => {
    const decision = r.decisions.get(d.dispatch_id);
    return h(
      "div",
      { class: "plan" },
      h("div", { class: "muted" }, `채널 ${d.channel} · 견적 통화 ${d.currency} · 받는 사람 ${d.recipient_ids.join(", ")} · 차량 ${d.lot_keys.length}대`),
      h("pre", {}, `${d.subject}\n\n${d.body}`),
      decision
        ? h("p", { class: decision === "approved" ? "ok" : "warn" }, decision === "approved" ? "승인됨 — 실제 CRM 이면 이때 발송 대기열에 들어갑니다. 이 페이지는 보내지 않습니다." : "반려됨 — 보내지 않습니다.")
        : h("div", { class: "row" }, h("button", { type: "button", click: decide(d.dispatch_id, "approved") }, "승인 (시험)"), h("button", { type: "button", class: "sec", click: decide(d.dispatch_id, "rejected") }, "반려 (시험)")),
    );
  });
  const queued = res.queued_for_sales.map((x) => h("li", {}, `${x.customer_id}: ${QUEUE_LABELS[x.reason] ?? x.reason}`));
  return h(
    "div",
    {},
    h(
      "section",
      { class: "card" },
      h("h2", {}, "읽은 조건"),
      kv([
        ["문의", r.text],
        ["검색에 쓴 문장", `${queryText(q)} (개인정보는 지움)`],
        ["제조사 · 차종", [...q.makes, ...q.models].join(", ") || "—"],
        ["연식", q.year_min || q.year_max ? `${q.year_min ?? ""} ~ ${q.year_max ?? ""}` : "—"],
        ["예산", q.budget_min !== null || q.budget_max !== null ? `${q.budget_min !== null ? fmtMoney(q.budget_min, q.currency) : ""} ~ ${q.budget_max !== null ? fmtMoney(q.budget_max, q.currency) : ""} (${q.currency})` : "—"],
        ["주행", q.mileage_max !== null ? `${fmtInt(q.mileage_max)} km 이하` : "—"],
        ["연료 · 차체 · 변속", [...q.fuels, ...q.body_types, ...q.transmissions].join(", ") || "—"],
        ["색상 · 옵션 · 인승 · 사고", conditionsText(inquiryConditions(q))],
        ["검색 방식", modeText(res)],
        ["차종·세대 키", keysText(q)],
        ["차종 범위", scopeText(res.scope)],
        ["검색 점수 기준", thresholdText(res.threshold, (x) => num(x))],
        ["언어", `${res.language}${res.handoff ? " — 한국어·영어가 아니라 영업 담당자에게 넘김" : ""}`],
        ["견적 통화", r.currency === "KRW" ? "KRW (기본)" : `${r.currency} — 원화 제시 가격을 환산, 원화를 함께 표시`],
        ["X2 필터", `적용 가격 ${f.applied_price_min_manwon != null ? man(Math.round(f.applied_price_min_manwon)) : ""} ~ ${f.applied_price_max_manwon != null ? man(Math.round(f.applied_price_max_manwon)) : ""} · 연식 ${f.year_min ?? ""} ~ ${f.year_max ?? ""} · 주행 ${f.mileage_max_km != null ? `${fmtInt(Math.round(f.mileage_max_km))} km 이하` : "—"}`],
      ]),
      res.warnings.length ? h("ul", {}, ...res.warnings.map((x) => h("li", { class: "warn" }, `${x.code} — ${x.detail}`))) : null,
    ),
    processCard,
    h(
      "section",
      { class: "card" },
      h("h2", {}, `추천 ${res.lots.length}대 — 차종·세대 > 하위군${res.relaxed ? " (조건을 모두 만족하는 차가 없어 완화 — 내부 확인용)" : ""}`),
      picks.length ? table(PICK_HEAD, [0, 1, 5, 6, 7], picks) : h("p", { class: "muted" }, "추천할 출품이 없습니다 — 영업 담당자에게 알리고 아무것도 보내지 않습니다."),
      picks.length ? h("p", { class: "muted" }, "# = 고객 메시지의 번호(차종·세대 > 하위군 순서), 순위 = CRM 점수 순위, VIS = 차량 식별키(VIN 10~17자리, 없으면 —). 클러스터 이름은 내부용 — 고객 메시지에는 주인이 정한 고객 표시만 나갑니다.") : null,
    ),
    h(
      "section",
      { class: "card" },
      h("h2", {}, `검색 결과 ${r.hits.length}대 — 가격 판정 전 (X3 순서)`),
      h("p", { class: "muted" }, `검색이 돌려준 출품 전부와 CRM 판정입니다(제외 ${res.excluded.length}대). 예측 시세가 없는 경매 전 차량도 여기서 검색 결과를 확인할 수 있습니다. 내부 확인용 — 고객에게 보내지 않습니다.`),
      hitRows.length
        ? table(["순위", "VIS", "차량", "차종·세대", "하위군", "연식", "주행(km)", "연료", "판정", "결과", "예측 시세", "검색 점수", "CRM 판정"], [0, 5, 6, 10, 11], hitRows)
        : h("p", { class: "muted" }, "검색 결과가 없습니다 — X2 필터(연식·주행·가격)를 통과한 출품이 없습니다."),
    ),
    h(
      "section",
      { class: "card" },
      h("h2", {}, "발송 계획 — CRM 승인 대기"),
      h("p", { class: "muted" }, "경매 출품 차량 정보·사진은 CRM 에서 사람이 승인한 뒤에만 보냅니다(PRD Q24). 아래 버튼은 승인 흐름을 보여 주기만 하고 아무것도 보내지 않습니다."),
      ...(plans.length ? plans : [h("p", { class: "muted" }, "발송 계획이 없습니다.")]),
      queued.length ? h("ul", {}, ...queued) : null,
    ),
  );
}

// ------------------------------------------------------------------ lots

function renderLots(): HTMLElement {
  const w = state.world!;
  const cfg = config();
  const f = state.lotFilter;
  const decisionOf = (l: TrialLot) => offerPriceForLot(trialLotPrice(l), cfg);
  const q = f.q.trim().toLowerCase();
  const rows = w.lots
    .filter((l) => !f.site || l.site === f.site)
    .filter((l) => !f.result || (l.result ?? "경매 전") === f.result)
    .filter((l) => {
      if (!f.decision) return true;
      const d = decisionOf(l);
      return f.decision === "offer" ? d.offer_price !== null : d.reason === f.decision;
    })
    .filter((l) => !q || [l.name, l.maker, l.family, l.trim, l.venue, l.lot_key].some((s) => (s ?? "").toLowerCase().includes(q)))
    .slice(0, 300);
  const sel = (key: keyof typeof f, options: Array<[string, string]>, all: string) =>
    h(
      "select",
      { change: (e: Event) => ((state.lotFilter[key] = (e.target as HTMLSelectElement).value), render()) },
      h("option", { value: "" }, all),
      ...options.map(([v, label]) => h("option", { value: v, ...(f[key] === v ? { selected: true } : {}) }, label)),
    );
  const detail = (l: TrialLot) => {
    const d = decisionOf(l);
    const me = w.recordByKey.get(l.lot_key);
    const similar = me?.vector
      ? w.records
          .filter((r) => r.lot_key !== l.lot_key && r.vector)
          .map((r) => ({ l: w.byKey.get(r.lot_key)!, s: referenceScore(me.vector!, r.vector!, WEIGHT_PROFILES.value) }))
          .sort((a, b) => b.s - a.s)
          .slice(0, 5)
      : [];
    return h(
      "tr",
      { class: "detail" },
      h(
        "td",
        { colspan: "8" },
        h(
          "div",
          { class: "kv" },
          ...[
            // kit 0.12.10: AAA's lot_norm VIS; VIN 1-11 with it would be the whole VIN - only one of them is shown
            ["VIS (차량 식별키)", w.day.vis?.get(l.lot_key) ?? "— (시험 자료에 VIN 10~17자리가 없음)"],
            ["lot_key", l.lot_key],
            ["VIN (1~11)", w.day.vis?.get(l.lot_key) ? "VIS 가 있어 보이지 않음" : (l.vin11 ?? "없음")],
            ["연료 · 변속 · 차종", [l.fuel_label, l.transmission_label, l.body_label].filter(Boolean).join(" · ") || "—"],
            ["가격 상태(원문)", l.price_status_raw ?? "—"],
            ["예측 시세", l.estimate ? `${man(l.estimate.pred_manwon)} · 단계 ${l.estimate.stage ?? "—"} · k=${l.estimate.k ?? "—"}` : "없음"],
            ["CRM 판정", d.offer_price !== null ? `적용 ${won(d.applied_price)} (${BASIS[d.auction_result!] ?? ""}) × ${fmtFixed(cfg.offer_markup, 2)} = ${won(d.offer_price)}` : d.reason ? REASONS[d.reason] : "—"],
            ["점검", l.issues.map((i) => ISSUE_LABELS[i]).join(", ") || "없음"],
            ["벡터", l.vector_source === "v6" ? "v6 실제 V·C·O·N·S + 시험 T" : STANDIN_LABEL],
            ["비슷한 출품", similar.map((x) => `${x.l.name} (${num(x.s)})`).join(" · ") || "—"],
          ].flatMap(([k, v]) => [h("b", {}, k!), h("span", {}, v!)]),
        ),
      ),
    );
  };
  const body = rows.flatMap((l) => {
    const d = decisionOf(l);
    const tr = h(
      "tr",
      { class: "click", click: () => ((state.openLot = state.openLot === l.lot_key ? null : l.lot_key), render()) },
      h("td", {}, l.site),
      h("td", {}, place(l)),
      h("td", {}, l.name),
      h("td", { class: "r" }, l.year ?? "—"),
      h("td", { class: "r" }, l.km !== null ? fmtInt(l.km) : "—"),
      h("td", {}, resultText(l)),
      h("td", { class: "r" }, man(l.estimate?.pred_manwon)),
      h("td", {}, d.offer_price !== null ? won(d.offer_price) : d.reason ? REASONS[d.reason] : "—"),
    );
    return state.openLot === l.lot_key ? [tr, detail(l)] : [tr];
  });
  return h(
    "section",
    { class: "card" },
    h(
      "div",
      { class: "row" },
      sel("site", [...new Set(w.lots.map((l) => l.site))].sort().map((s) => [s, s]), "회사 전체"),
      sel("result", ["경매 전", "낙찰", "유찰", "취소", "미확인"].map((s) => [s, s]), "결과 전체"),
      sel("decision", [["offer", "제시 가능"], ...(Object.entries(REASONS) as Array<[string, string]>)], "판정 전체"),
      h("input", { placeholder: "차량명·출품번호", value: f.q, change: (e: Event) => ((state.lotFilter.q = (e.target as HTMLInputElement).value), render()) }),
    ),
    h("p", { class: "muted" }, `${fmtInt(rows.length)}대 표시 (최대 300) · 줄을 누르면 상세 · 가격 단위 만원, 제시 가격은 원 · 가산 비율 ${fmtFixed(cfg.offer_markup, 2)}`),
    h("div", { class: "table-wrap" }, h("table", {}, h("thead", {}, h("tr", {}, ...["회사", "출품", "차량", "연식", "주행(km)", "결과", "예측 시세", "CRM 판정 (제시 가격)"].map((t, i) => h("th", { class: [3, 4, 6].includes(i) ? "r" : "" }, t)))), h("tbody", {}, ...body))),
  );
}

// ------------------------------------------------------------------ message classification test (keyword rules only)

const ATTACHMENTS: ReadonlyArray<readonly ["" | AttachmentType, string]> = [["", "첨부 없음"], ["image", "이미지"], ["video", "동영상"], ["document", "문서"], ["audio", "음성"], ["sticker", "스티커"]];
/** Made-up customer messages in the languages the classifier reads. */
const MESSAGE_SAMPLES: ReadonlyArray<{ text: string; attachment?: AttachmentType; filename?: string }> = [
  { text: "Нужно видео двигателя и фото салона Портер 2, лот 3. Сколько стоит доставка в Ташкент?" },
  { text: "كم سعر سوناتا 2019 LPG؟ هل متوفرة؟" },
  { text: "I sent the money today for the Sorento, TT copy attached", attachment: "image", filename: "remittance.jpg" },
  { text: "Bonjour, photo du pare-choc avant svp (rayure?)" },
  { text: "Пришлите экспортную декларацию и свидетельство о снятии с учёта" },
  { text: "계약서 보내주시면 오늘 서명해서 회신드리겠습니다" },
  { text: "¿Tienen Hyundai Tucson 2021 disponible? Presupuesto 15k USD" },
  { text: "STOP" },
];

const cls = { text: "", attachment: "" as "" | AttachmentType, filename: "", result: null as MessageClassification | null, input: "" };

function runClassify(text: string, attachment: "" | AttachmentType, filename: string): void {
  Object.assign(cls, { text, attachment, filename, input: text });
  cls.result = classifyMessage({ text, attachments: attachment ? [{ type: attachment, filename: filename || null }] : [] });
}

function renderClassification(r: MessageClassification): HTMLElement {
  const rows = r.labels.map((hit) =>
    h(
      "tr",
      {},
      h("td", {}, h("span", { class: `chip lc ${chipClass(hit.label)}` }, groupName(hit.label))),
      h("td", {}, labelDetail(hit)),
      h("td", { class: "ev", dir: "auto" }, ...evidenceItems(hit).flatMap((e, i) => [i ? ", " : "", e.where ? `${e.where}: ` : "", "“", h("mark", {}, e.text), "”"])),
      h("td", { class: "r" }, sourceText(hit)),
    ),
  );
  return h(
    "section",
    { class: "card" },
    h("h2", {}, `분류 ${r.labels.length}개`),
    h("div", {}, ...r.labels.map((hit) => h("span", { class: `chip lc ${chipClass(hit.label)}` }, labelChip(hit)))),
    h("div", { class: "msgtext", dir: "auto" }, ...markSegments(cls.input, textSpans(r.labels)).map((s) => (s.mark ? h("mark", {}, s.text) : s.text))),
    rows.length
      ? h("div", { class: "table-wrap" }, h("table", {}, h("thead", {}, h("tr", {}, h("th", {}, "유형"), h("th", {}, "세부"), h("th", {}, "근거"), h("th", { class: "r" }, "출처 · 신뢰도"))), h("tbody", {}, ...rows)))
      : h("p", { class: "muted" }, "분류 없음 (글이 비어 있음)"),
    r.refs.length ? h("p", { class: "muted" }, `차량 참조: ${r.refs.map(refText).join(", ")} — 운영 CRM 은 이 고객에게 보낸 마지막 발송 목록에서 찾습니다.`) : null,
    h("p", { class: "muted" }, "출처는 모두 규칙(키워드)입니다. 운영 CRM 에서는 학습 모델이 규칙이 놓친 분류를 더하고, 담당자가 관리 화면의 메시지 로그에서 고친 분류가 학습 자료가 됩니다."),
  );
}

function renderClassify(): HTMLElement {
  const text = h("textarea", { id: "mq", maxlength: "4000", placeholder: "고객 메시지를 붙여 넣으세요 (한국어·영어·러시아어·아랍어·스페인어·프랑스어). 예: Нужно видео двигателя и фото салона", dir: "auto" }) as HTMLTextAreaElement;
  const att = h("select", {}, ...ATTACHMENTS.map(([v, label]) => h("option", { value: v, ...(cls.attachment === v ? { selected: true } : {}) }, label))) as HTMLSelectElement;
  const file = h("input", { value: cls.filename, maxlength: "120", placeholder: "예: remittance.jpg" }) as HTMLInputElement;
  const go = () => {
    runClassify(text.value, att.value as "" | AttachmentType, file.value.trim());
    render();
  };
  text.addEventListener("input", () => (cls.text = text.value));
  text.addEventListener("keydown", (e) => {
    if ((e as KeyboardEvent).key === "Enter" && ((e as KeyboardEvent).ctrlKey || (e as KeyboardEvent).metaKey)) go();
  });
  return h(
    "div",
    {},
    h(
      "section",
      { class: "card" },
      h("h2", {}, "메시지 분류 시험 (규칙 분류기 — 저장 없음 · 학습 모델 없음)"),
      h("p", { class: "muted" }, "고객 메시지를 넣으면 CRM 의 키워드 규칙 분류기가 이 브라우저 안에서 유형(문의 · 파일 요청 · 서류 요청 · 송금 · 기타)을 붙이고, 유형마다 근거(일치한 글자)와 신뢰도를 보여 줍니다. 한 메시지에 여러 유형이 붙을 수 있습니다."),
      h("div", { class: "row" }, h("label", {}, "첨부", att), h("label", {}, "첨부 파일 이름", file)),
      text,
      h(
        "div",
        { class: "row" },
        h("button", { type: "button", click: go }, "분류 (Ctrl+Enter)"),
        h("span", { class: "muted" }, "예시:"),
        ...MESSAGE_SAMPLES.map((s) => h("button", { type: "button", class: "sec small", click: () => (runClassify(s.text, s.attachment ?? "", s.filename ?? ""), render()) }, s.text.length > 22 ? `${s.text.slice(0, 22)}…` : s.text)),
      ),
    ),
    cls.result ? renderClassification(cls.result) : h("p", { class: "muted" }, "메시지를 넣고 분류를 누르세요. 결과는 이 브라우저 안에서만 계산합니다."),
  );
}

// ------------------------------------------------------------------ layout

function renderHeader(): void {
  const w = state.world!;
  replace(
    "data",
    `${state.source} · 경매일 ${w.day.date} · 코드북 ${w.day.codebook_version ?? "?"} · 인코더 ${w.day.encoder_version ?? "?"} · 출품 ${fmtInt(w.lots.length)}대 · 벡터: ${w.vector_source === "v6" ? "v6 실제 V·C·O·N·S + 시험 T" : w.vector_source === "mixed" ? "일부 v6 실제" : STANDIN_LABEL}`,
  );
  const notes = [...w.ignored, ...w.day.warnings];
  replace("notes", ...(notes.length ? [h("details", {}, h("summary", {}, `알림 ${notes.length}건`), h("ul", {}, ...notes.map((n) => h("li", {}, n))))] : []));
}

function renderInquiryForm(): HTMLElement {
  const c = state.customer;
  const sel = (key: keyof TestCustomer, options: Array<[string, string]>) =>
    h("select", { change: (e: Event) => ((state.customer[key] = (e.target as HTMLSelectElement).value as never), undefined) }, ...options.map(([v, label]) => h("option", { value: v, ...(c[key] === v ? { selected: true } : {}) }, label)));
  const text = h("textarea", { id: "q", maxlength: "2000", placeholder: "문의를 직접 입력하세요 (한국어·영어). 예: 쏘렌토 디젤 2020년식 이상, 예산 4000만원" }) as HTMLTextAreaElement;
  const go = async () => {
    const value = text.value.trim();
    if (!value) return;
    try {
      await runInquiry(value);
      replace("error");
    } catch (e) {
      replace("error", h("p", { class: "banner err" }, (e as Error).message));
    }
    render();
  };
  text.addEventListener("keydown", (e) => {
    if ((e as KeyboardEvent).key === "Enter" && ((e as KeyboardEvent).ctrlKey || (e as KeyboardEvent).metaKey)) void go();
  });
  return h(
    "section",
    { class: "card" },
    h("h2", {}, "문의 시험 (METHOD 3 — 저장·발송 없음)"),
    h(
      "div",
      { class: "row" },
      h("label", {}, "고객 언어", sel("language", [["ko", "ko"], ["en", "en"], ["ru", "ru"], ["ar", "ar"], ["es", "es"]])),
      h("label", {}, "채널", sel("channel", [["whatsapp", "whatsapp"], ["messenger", "messenger"], ["instagram", "instagram"], ["webform", "webform"], ["email", "email (어댑터 없음)"]])),
      h("label", {}, "견적 통화", sel("quote", [["", "문의 기준 (기본 KRW)"], ["KRW", "KRW"], ["USD", "USD"], ["EUR", "EUR"]])),
      h("label", {}, "국가", h("input", { value: c.country, maxlength: "2", change: (e: Event) => ((state.customer.country = (e.target as HTMLInputElement).value), undefined) })),
    ),
    text,
    h("div", { class: "row" }, h("button", { type: "button", click: () => void go() }, "검색 (Ctrl+Enter)"), h("span", { class: "muted" }, "예시:"), ...SAMPLES.map((s) => h("button", { type: "button", class: "sec small", click: () => ((text.value = s), void go()) }, s.length > 22 ? `${s.slice(0, 22)}…` : s))),
    h("div", { id: "error" }),
  );
}

function renderSettings(): HTMLElement {
  const s = state.settings;
  const field = (label: string, key: keyof Settings, min: number, max: number, step: string) =>
    h(
      "label",
      {},
      `${label} (${min} ~ ${max})`,
      h("input", {
        type: "number",
        min: String(min),
        max: String(max),
        step,
        value: String(s[key]),
        change: (e: Event) => {
          const x = Number((e.target as HTMLInputElement).value);
          if (Number.isFinite(x) && x >= min && x <= max) state.settings[key] = x;
          render();
        },
      }),
    );
  return h(
    "section",
    { class: "card" },
    h("h2", {}, "설정 (이 페이지에서만)"),
    h("div", { class: "row" }, field("가산 비율", "markup", 1, 3, "0.01"), field("환율 USD (원)", "usd", 100, 10000, "0.01"), field("환율 EUR (원)", "eur", 100, 10000, "0.01")),
    h("p", { class: "muted" }, "제시 가격 = 적용 가격 × 가산 비율, 원화 1만원 단위로 올림. USD·EUR 견적은 원화 제시 가격을 환율로 바꿔 10 단위로 올리고 원화를 함께 적습니다. 운영 값은 CRM 관리 화면에서 바꿉니다."),
    h("button", { type: "button", class: "sec", click: () => ((state.settings = { markup: DEFAULT_CFG.offer_markup, usd: DEFAULT_CFG.fx_rates.USD!, eur: DEFAULT_CFG.fx_rates.EUR! }), render()) }, "기본값으로"),
  );
}

function renderHistory(): HTMLElement | null {
  if (state.runs.length < 2) return null;
  return h(
    "section",
    { class: "card" },
    h("h2", {}, "이전 시험"),
    h("ul", { class: "history" }, ...state.runs.slice(1).map((r) => h("li", {}, h("button", { type: "button", class: "link", click: () => (state.runs.unshift(state.runs.splice(state.runs.indexOf(r), 1)[0]!), render()) }, r.text), h("span", { class: "muted" }, ` — 추천 ${r.result.lots.length}대 · ${r.at.slice(11, 19)} UTC`)))),
  );
}

let tab = "inquiry";
function render(): void {
  renderHeader();
  for (const b of document.querySelectorAll<HTMLButtonElement>("nav button")) b.classList.toggle("on", b.dataset.tab === tab);
  const keep = (document.getElementById("q") as HTMLTextAreaElement | null)?.value ?? "";
  if (tab === "inquiry") {
    replace("main", renderInquiryForm(), state.runs[0] ? renderRun(state.runs[0]) : h("p", { class: "muted" }, "문의를 입력하고 검색을 누르세요. 결과는 이 브라우저 안에서만 계산합니다."), renderHistory());
    (document.getElementById("q") as HTMLTextAreaElement).value = keep || state.runs[0]?.text || "";
  } else if (tab === "classify") {
    replace("main", renderClassify());
    (document.getElementById("mq") as HTMLTextAreaElement).value = cls.text;
  } else if (tab === "lots") replace("main", renderLots());
  else if (tab === "settings") replace("main", renderSettings());
  else replace("main", ($("help-template") as HTMLTemplateElement).content.cloneNode(true));
}

async function main(): Promise<void> {
  for (const b of document.querySelectorAll<HTMLButtonElement>("nav button")) b.addEventListener("click", () => ((tab = b.dataset.tab!), render()));
  $("files").addEventListener("change", async (e) => {
    const input = e.target as HTMLInputElement;
    if (!input.files?.length) return;
    try {
      await openFiles(input.files);
      replace("error-top");
    } catch (err) {
      replace("error-top", h("p", { class: "banner err" }, (err as Error).message));
    }
    input.value = "";
    render();
  });
  $("reset").addEventListener("click", async () => {
    await openFixture();
    state.runs = [];
    render();
  });
  await openFixture();
  render();
}

main().catch((e: unknown) => {
  document.body.prepend(h("p", { class: "banner err" }, `페이지를 열지 못했습니다: ${(e as Error).message}`));
});
