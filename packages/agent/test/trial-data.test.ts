import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createGunzip, gzipSync } from "node:zlib";
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { AAA_BASELINE, AgentConfig, SearchRequest } from "@crm/contracts";
import { BLOCKS, encodeF32, isMissingChainNode, MISSING_CHAIN } from "@crm/encoding";
import { afterEach, describe, expect, it } from "vitest";
import { classifyLotPrice, offerPriceForLot } from "../src/lot-price.js";
import { lotBody } from "../src/trial/pages.js";
import { BODY_ALIASES, FUEL_ALIASES, LOT_MAKE_ALIASES, MAKE_ALIASES, MODEL_ALIASES, TRANS_ALIASES } from "../src/parser/aliases.js";
import { RuleBasedInquiryParser } from "../src/parser/rules.js";
import { discoverAaaDays, loadAaaDay, normalizeResult, parseLotKey, trialDetails, trialEvidence, trialJudgment, trialListing, trialLotPrice } from "../src/trial/aaa-files.js";
import { STANDIN_FINGERPRINT, standinT, trialTokens } from "../src/trial/standin.js";
import { STANDIN_MAKE_ALIASES, STANDIN_MODEL_ALIASES } from "../src/trial/standin-vocab.js";
import { openTrialWorld, STAGE1_BEAM, TrialSearchClient } from "../src/trial/world.js";
import { listingMake, listingModel, listingOf, specSentence } from "../src/v6/lots.js";
import { checkAccidentKey } from "../src/v6/judgments.js";
import { blendScore } from "../src/v6/requirements.js";
import { buildVehicleClusters } from "../src/v6/vehicle-clusters.js";

const FIXTURES = fileURLToPath(new URL("./fixtures/aaa", import.meta.url));
const NORM = join(FIXTURES, "norm");
const DATE = "2026-10-06";
const temps: string[] = [];

async function tempCopy(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "crm-trial-"));
  temps.push(dir);
  await cp(NORM, join(dir, "norm"), { recursive: true });
  return dir;
}

afterEach(async () => {
  for (const d of temps.splice(0)) await rm(d, { recursive: true, force: true });
});

async function gzRows(path: string): Promise<Array<Record<string, unknown>>> {
  const out: Array<Record<string, unknown>> = [];
  for await (const line of createInterface({ input: createReadStream(path).pipe(createGunzip()) })) if (line.trim()) out.push(JSON.parse(line) as Record<string, unknown>);
  return out;
}

describe("missing VIN chain", () => {
  it("matches the AUTO AUCTION ANALYSIS ids and their 12-hex dashboard prefixes", () => {
    expect(MISSING_CHAIN).toEqual({ w: "28089fc21e5baac5fb3756d7a7d91643", d: "ce03fb16b669c6e2488b8f808a097e48", i: "57d1e554e51b082062a1588d68a9b461" });
    expect(isMissingChainNode("ce03fb16b669") && isMissingChainNode("CE03FB16B669C6E2488B8F808A097E48") && isMissingChainNode("28089fc21e5b")).toBe(true);
    expect(isMissingChainNode("ce03fb16b66") || isMissingChainNode("bd626b15dc76") || isMissingChainNode(null)).toBe(false);
  });
});

describe("collector maker spellings", () => {
  it("fold to canonical makes", () => {
    const makes = ["현대", "기아", "제네시스", "BMW", "벤츠", "아우디", "쉐보레(대우)", "쉐보레", "폭스바겐", "KG모빌리티(쌍용)", "KG모빌리티", "르노(삼성)", "르노코리아", "볼보", "포르쉐", "렉서스", "토요타", "혼다", "랜드로버", "지프", "테슬라", "포드", "링컨", "캐딜락", "푸조", "재규어"];
    const canon = new Set(LOT_MAKE_ALIASES.map(([, c]) => c));
    for (const m of makes) expect(canon.has(listingMake({ year: 2020, maker: m, model: "x", fuel: null, mileage_km: null, auction_house: null, lot_no: null, auction_date: null })), m).toBe(true);
    expect(listingMake({ year: 2020, maker: "KG모빌리티", model: "렉스턴", fuel: null, mileage_km: null, auction_house: null, lot_no: null, auction_date: null })).toBe("kgm");
  });

  it("never turn everyday words into a make filter, and longer names win over short aliases", () => {
    const parse = (t: string) => new RuleBasedInquiryParser().parse(t, "C1", { now: "2026-10-10T00:00:00Z" });
    expect(parse("4륜 지프차 구합니다 렉스턴").makes).toEqual([]);
    expect(parse("Need a jeep like Sorento 2019").makes).toEqual([]);
    expect(parse("그랜저 인피니티 사운드 옵션").makes).toEqual([]);
    expect(parse("쉐보레 트레일블레이저 2021").models).toEqual(["trailblazer"]);
    expect(parse("기아 레이 2021").models).toEqual(["ray"]);
    expect(parse("르노삼성 QM6").makes).toEqual(["renault"]);
    expect(trialTokens("트레일블레이저")).not.toContain("ray");
  });
});

describe("collector family spellings", () => {
  const listing = (model: string) => ({ year: 2020, maker: "x", model, fuel: null, mileage_km: null, auction_house: null, lot_no: null, auction_date: null });
  const parse = (t: string) => new RuleBasedInquiryParser().parse(t, "C1", { now: "2026-10-10T00:00:00Z" });

  it("fold to the model an inquiry naming them gets", async () => {
    const w = await openTrialWorld(FIXTURES);
    const families = [...new Set(w.lots.map((l) => l.family).filter((f): f is string => !!f))];
    expect(families).toEqual(expect.arrayContaining(["포터2", "렉스턴 스포츠", "5시리즈", "E-클래스"]));
    for (const f of families) expect(listingModel(listing(f)), f).toBe(parse(f).models[0]);
    // collector spellings of families the fixture does not have
    const more = [["맥스크루즈", "maxcruz"], ["체로키", "cherokee"], ["E클래스", "e-class"], ["아이오닉 5", "ioniq 5"], ["토레스", "torres"]] as const;
    for (const [family, model] of more) expect(listingModel(listing(family)), family).toBe(model);
  });

  it("carry the generation and trim of the lot, which name the child of a shared family", async () => {
    const w = await openTrialWorld(FIXTURES);
    const sorento = w.records.find((r) => r.listing.model === "쏘렌토")!;
    expect(sorento.listing).toMatchObject({ model: "쏘렌토", generation: "MQ4" });
    expect(listingModel(sorento.listing)).toBe("sorento");
    // made-up listings of shared collector families: the generation first, then the trim
    const shared = [
      ["X시리즈", "X5 (4세대)", null, "x5"], ["X시리즈", "X1 sDrive", null, "x1"], ["X시리즈", null, "X4 20d", "x4"], ["X시리즈", null, null, "x series"],
      ["M시리즈", "M3", null, "m3"], ["i시리즈", "i3", null, "i3"], ["체로키", "그랜드 체로키 (WL)", null, "grand cherokee"], ["체로키", "체로키 KL", null, "cherokee"],
      ["렉스턴", "G4 렉스턴", null, "rexton"], ["렉스턴", "렉스턴 스포츠", null, "rexton sports"], ["렉스턴", "더 뉴 렉스턴 스포츠 칸", null, "rexton sports khan"],
      ["코란도", "코란도 스포츠", null, "korando sports"], ["티볼리", "티볼리 에어", null, "tivoli air"], ["아이오닉", "아이오닉 하이브리드", null, "ioniq"],
      ["그란투리스모(GT)", "그란투리스모 3시리즈", null, "3 series gt"], ["싼타페", "싼타페 TM", null, "santa fe"],
    ] as const;
    for (const [family, generation, trim, model] of shared) expect(listingModel({ ...listing(family), generation, trim }), `${family} ${generation} ${trim}`).toBe(model);
  });

  it("keep sibling Mercedes classes apart and old Korean Forte lots out of K3", () => {
    expect(listingModel(listing("GLE클래스"))).toBe("gle-class");
    expect(listingModel(listing("CLS클래스"))).toBe("cls-class");
    expect(listingModel(listing("GLC클래스"))).toBe("glc-class");
    // the shorter S / C / E class never matches inside a sibling's name
    expect(listingModel(listing("GLS클래스"))).toBe("gls-class");
    expect(listingModel(listing("SLC클래스"))).toBe("slc-class");
    expect(listingModel(listing("CLE클래스"))).toBe("cle-class");
    expect(listingModel(listing("CLE-클래스"))).toBe("cle-class");
    expect(listingModel(listing("S클래스"))).toBe("s-class");
    expect(listingModel(listing("포르테"))).toBe("forte td");
  });
});

describe("AUTO AUCTION ANALYSIS files", () => {
  it("opens only whitelisted encoder files and lists collector files as not read", async () => {
    const dir = await tempCopy();
    await writeFile(join(dir, `출품리스트_${DATE}.json`), '{"pl":"PLATE"}');
    await writeFile(join(dir, `g9live_${DATE}_kcar_catalog.json`), "[]");
    await writeFile(join(dir, `출품리스트_${DATE}.live.js`), "G9LIVE({})");
    await symlink(join(dir, "norm", `dashboard_${DATE}.json`), join(dir, `dashboard_2026-10-07.json`));
    const { days, ignored } = await discoverAaaDays(dir);
    expect(days.map((d) => d.date)).toEqual([DATE]);
    expect(days[0]!.lotNorms.map((f) => f.version)).toEqual(["6.0.0"]);
    expect(ignored).toEqual(
      expect.arrayContaining([
        `출품리스트_${DATE}.json (차량번호·VIN 포함 수집기 파일 — 읽지 않음)`,
        `g9live_${DATE}_kcar_catalog.json (차량번호·VIN 포함 수집기 파일 — 읽지 않음)`,
        `출품리스트_${DATE}.live.js (차량번호·VIN 포함 수집기 파일 — 읽지 않음)`,
        "dashboard_2026-10-07.json (링크 — 읽지 않음)",
      ]),
    );
  });

  it("does not follow a linked norm/ folder", async () => {
    const outside = await tempCopy();
    const dir = await mkdtemp(join(tmpdir(), "crm-trial-link-"));
    temps.push(dir);
    await symlink(join(outside, "norm"), join(dir, "norm"));
    const { days, ignored } = await discoverAaaDays(dir);
    expect(days).toEqual([]);
    expect(ignored).toContain("norm (링크 — 읽지 않음)");
  });

  it("reads the lot_norm / nodes pair of the dashboard's codebook version and reports the others", async () => {
    const dir = await tempCopy();
    // a day re-encoded after a codebook change keeps the older version's files (5.x rows have no W/D/I, no lot400)
    await writeFile(join(dir, "norm", `lot_norm_${DATE}_5.2.0.jsonl.gz`), gzipSync(JSON.stringify({ lot_key: "kcar|R1004|172|A|1001", codebook_version: "5.2.0", node_ids: { T: "a", V: "b", C: "c", O: "d" } }) + "\n"));
    await writeFile(join(dir, "norm", `nodes_${DATE}_5.2.0.jsonl.gz`), gzipSync(JSON.stringify({ layer: "O", id: "d", vec: [1], codebook_version: "5.2.0" }) + "\n"));
    await writeFile(join(dir, "norm", `lot_norm_${DATE}_10.0.0.jsonl.gz`), gzipSync("{}\n")); // no nodes file for 10.0.0
    const w = await openTrialWorld(dir);
    expect(w.vector_source).toBe("v6");
    expect(w.day.files.map((f) => f.name)).toEqual([`dashboard_${DATE}.json`, `lot_norm_${DATE}_6.0.0.jsonl.gz`, `nodes_${DATE}_6.0.0.jsonl.gz`]);
    expect(w.day.warnings).toEqual(expect.arrayContaining([`lot_norm_${DATE}_5.2.0.jsonl.gz — 다른 코드북 버전이라 읽지 않음`, `nodes_${DATE}_5.2.0.jsonl.gz — 다른 코드북 버전이라 읽지 않음`, `lot_norm_${DATE}_10.0.0.jsonl.gz — 다른 코드북 버전이라 읽지 않음`]));
    // only the old version: say why the day falls back to stand-in vectors
    await rm(join(dir, "norm", `lot_norm_${DATE}_6.0.0.jsonl.gz`));
    await rm(join(dir, "norm", `nodes_${DATE}_6.0.0.jsonl.gz`));
    await rm(join(dir, "norm", `lot_norm_${DATE}_10.0.0.jsonl.gz`));
    const old = await openTrialWorld(dir);
    expect(old.vector_source).toBe("standin");
    expect(old.day.warnings.join(" ")).toMatch(/5\.2\.0 파일을 씁니다/);
    expect(old.day.warnings.join(" ")).toMatch(/행을 하나도 읽지 못했습니다/);
  });

  it("drops site ids, node keys and VIN fragments and keeps VIN 1-11 only", async () => {
    const lotNorm = await gzRows(join(NORM, `lot_norm_${DATE}_6.0.0.jsonl.gz`));
    expect(lotNorm.some((r) => "vin10" in r && "ext_lot_id" in r && "text_key" in r)).toBe(true); // the files do carry them
    const w = await openTrialWorld(FIXTURES);
    const blob = JSON.stringify([w.lots, w.records.map(({ vector: _v, ...r }) => r)]);
    for (const key of ['"ext_lot_id"', '"vin10"', '"key"', '"text_key"', '"status_ocr"', '"panels_in"']) expect(blob).not.toContain(key);
    expect(blob).not.toMatch(/TEST\d\d/); // no VIN serial (positions 12-17)
    const sonata = w.byKey.get("kcar|R1004|172|A|1001")!;
    expect(sonata.vin11).toBe("KMHL341CBLA");
    expect(w.byKey.get("kolon|1396|ANSEONG|A|1004")!.vin11).toBeNull();
  });

  it("parses lane and entry from lot_key and keeps the real KOLON round over the provisional one", async () => {
    expect(parseLotKey("glovis|1136|1100||0101")).toEqual({ round: "1136", venue_code: "1100", lane: null, entry_no: "0101" });
    expect(parseLotKey("kcar|i3")).toEqual({ round: null, venue_code: null, lane: null, entry_no: null });
    const day = await loadAaaDay((await discoverAaaDays(FIXTURES)).days[0]!);
    expect(day.lots).toHaveLength(24);
    expect(day.lots.map((l) => l.lot_key)).not.toContain("kolon|D20261006|ANSEONG|A|1004");
    expect(day.issues).toContainEqual({ lot_key: "kolon|D20261006|ANSEONG|A|1004", code: "DUPLICATE_PROVISIONAL_ROUND", detail: "회차 D20261006" });
    const carnival = day.lots.find((l) => l.lot_key === "kolon|1396|ANSEONG|A|1004")!;
    expect([carnival.site, carnival.co, carnival.lane, carnival.entry_no, carnival.venue]).toEqual(["KOLON(오토허브)", "KOLON", "A", "1004", "안성"]);
  });

  it("maps results and prices; sold lots wait for the own-win flag", async () => {
    expect(normalizeResult("상담체결")).toEqual({ result: "낙찰", note: "후상담" });
    expect(normalizeResult("출품취소")).toEqual({ result: "취소", note: "출품취소" });
    expect(normalizeResult(null)).toEqual({ result: null, note: null });
    const w = await openTrialWorld(FIXTURES);
    const reason = (key: string) => classifyLotPrice(trialLotPrice(w.byKey.get(key)!));
    const cases: Array<[string, string | null, string | null, number | null]> = [
      // lot_key, LotPrice.status, classifier reason, applied price (KRW)
      ["kcar|R1004|172|A|1001", "낙찰가", "WON_BY_US_UNKNOWN", null], // sold, exact hammer
      ["kcar|R1004|172|A|1002", "낙찰가", "WON_BY_US_UNKNOWN", null], // sold, amount hidden
      ["glovis|1136|1100||0104", "낙찰가", "WON_BY_US_UNKNOWN", null], // 상담체결
      ["glovis|1136|1100||0102", "거래 가격 없음", null, 21_000_000], // passed, 희망가 2100
      ["kcar|R1004|172|A|1003", "거래 가격 없음", "NO_APPLIED_PRICE", null], // passed, no 희망가 (K Car)
      ["kolon|1396|ANSEONG|B|2011", "거래 가격 없음", "CANCELLED", null],
      ["kcar|R1004|172|B|2001", "거래 가격 없음", null, 31_900_000], // before the auction: estimate 3190
      ["kolon|1396|ANSEONG|D|4003", "거래 가격 없음", "NO_APPLIED_PRICE", null], // data anomaly: no estimate
    ];
    for (const [key, status, why, applied] of cases) {
      expect(trialLotPrice(w.byKey.get(key)!).status, key).toBe(status);
      expect(reason(key).reason, key).toBe(why);
      expect(reason(key).applied_price, key).toBe(applied);
    }
    const hidden = w.byKey.get("kcar|R1004|172|A|1002")!;
    expect([hidden.result, hidden.hammer_manwon, hidden.result_note, hidden.price_status_raw]).toEqual(["낙찰", null, "금액 비공개", "낙찰·금액 비공개"]);
    expect(w.byKey.get("glovis|1136|1100||0104")!.result_note).toBe("후상담");
    expect(trialLotPrice(w.byKey.get("kcar|R1004|172|A|1001")!).hammer_manwon).toBe(1650);
  });

  it("flags missing year, zero mileage and start price, anomalies and VIN-less lots", async () => {
    const w = await openTrialWorld(FIXTURES);
    const avante = w.byKey.get("kolon|1396|ANSEONG|D|4001")!;
    expect(avante.issues).toEqual(expect.arrayContaining(["NO_YEAR", "MISSING_CHAIN"]));
    expect(trialListing(avante)).toBeNull();
    expect(w.recordByKey.has(avante.lot_key)).toBe(false);
    const morning = w.byKey.get("kolon|1396|ANSEONG|D|4002")!;
    expect([morning.km, morning.start_manwon]).toEqual([null, null]);
    expect(morning.issues).toEqual(expect.arrayContaining(["KM_ZERO", "START_ZERO"]));
    expect(w.byKey.get("kolon|1396|ANSEONG|D|4003")!.issues).toContain("ANOMALY");
    expect(w.lots.filter((l) => l.missing_chain).every((l) => l.source === "kolon")).toBe(true);
    expect(w.records).toHaveLength(23);
  });

  it("assembles real v6 V/C/O/N/S with the stand-in T, and falls back to stand-in vectors without lot_norm", async () => {
    const w = await openTrialWorld(FIXTURES);
    expect(w.vector_source).toBe("v6");
    expect(w.day.node_ids).toBe("full");
    expect(w.release).toEqual({ release_id: "trial-2026-10-06-v6", embedder_fingerprint: STANDIN_FINGERPRINT, space_id: AAA_BASELINE.codebook.space_id, codebook_version: "6.0.0", encoder_version: "enc-2.1.0" });
    const key = "kcar|R1004|172|A|1001";
    const row = (await gzRows(join(NORM, `lot_norm_${DATE}_6.0.0.jsonl.gz`))).find((r) => r.lot_key === key)!;
    const ids = row.node_ids as Record<string, string>;
    const o = (await gzRows(join(NORM, `nodes_${DATE}_6.0.0.jsonl.gz`))).find((n) => n.layer === "O" && n.id === ids.O)!;
    const rec = w.recordByKey.get(key)!;
    expect(rec.path).toEqual({ w: ids.W, d: ids.D, i: ids.I, c: ids.C, o: ids.O });
    const v = rec.vector!;
    const lot400 = row.lot400 as number[];
    (o.vec as number[]).forEach((x, i) => expect(v[i]).toBeCloseTo(x, 5));
    for (let i = 256; i < 400; i++) expect(v[176 + i]).toBeCloseTo(lot400[i]!, 5); // N and S
    const t = BLOCKS.find((b) => b.id === "T")!;
    const tExpected = standinT(`2020 현대 쏘나타 DN8 프리미엄 ${w.byKey.get(key)!.fuel_label} ${w.byKey.get(key)!.body_label} ${w.byKey.get(key)!.transmission_label}`);
    for (let i = 0; i < 256; i++) expect(v[t.offset + i]).toBeCloseTo(tExpected[i]!, 6);

    const dir = await tempCopy();
    await rm(join(dir, "norm", `lot_norm_${DATE}_6.0.0.jsonl.gz`));
    await rm(join(dir, "norm", `nodes_${DATE}_6.0.0.jsonl.gz`));
    const s = await openTrialWorld(dir);
    expect([s.vector_source, s.day.node_ids, s.release.release_id]).toEqual(["standin", "dashboard", "trial-2026-10-06-standin"]);
    expect(s.recordByKey.get(key)!.path!.d).toBe(ids.D.slice(0, 12));
    expect(s.lots.every((l) => l.vector_source === "standin")).toBe(true);
  });

  it("tokenizes Korean and English the same way and never reads money as a model year", () => {
    expect(trialTokens("쏘렌토 디젤 2021년식")).toEqual(expect.arrayContaining(["sorento", "diesel", "2021"]));
    expect(trialTokens("Kia Sorento diesel 2021")).toEqual(expect.arrayContaining(["kia", "sorento", "diesel", "2021"]));
    expect(trialTokens("기아 쏘렌토").filter((t) => t === "sorento")).toHaveLength(3);
    expect(trialTokens("예산 2000만원")).not.toContain("2000");
    for (const t of ["쏘나타 2000~3000만원", "2000-2500만원", "2000에서 3000만원", "2000 ~ 3,000만원"]) expect(trialTokens(t), t).not.toContain("2000");
    expect(trialTokens("2019~2021 쏘나타 2000~3000만원")).toEqual(expect.arrayContaining(["2019", "2021"]));
  });

  it("keeps the stand-in T vocabulary frozen with its fingerprint while the parser's tables grow", () => {
    expect([STANDIN_MODEL_ALIASES.length, STANDIN_MAKE_ALIASES.length]).toEqual([229, 67]);
    expect(MODEL_ALIASES.length).toBeGreaterThan(STANDIN_MODEL_ALIASES.length);
    expect(MAKE_ALIASES.length).toBeGreaterThan(STANDIN_MAKE_ALIASES.length);
    // Q5 is a parser model now; for the stand-in it stays a word, so no trial rank moves
    expect(new RuleBasedInquiryParser().parse("아우디 Q5 2019", "C1", { now: "2026-10-10T00:00:00Z" }).models).toEqual(["q5"]);
    expect(trialTokens("아우디 Q5 2019")).toEqual(["audi", "audi", "q5", "2019"]);
  });

  it("keeps model and year tokens of the stand-in T in buckets of their own", () => {
    const buckets = (text: string) => {
      const v = standinT(text);
      return [...v.keys()].filter((i) => v[i] !== 0);
    };
    const shared = (a: string, b: string) => buckets(a).filter((i) => buckets(b).includes(i));
    // the collisions of the hashed buckets: 쏘렌토 and 2019 (one seed), santa fe and 2019 (two seeds), morning and seltos
    expect(shared("쏘렌토", "2019")).toEqual([]);
    expect(shared("santa fe", "2019")).toEqual([]);
    expect(shared("morning", "seltos")).toEqual([]);
    // every alias name and every model year 1990-2035 has a bucket of its own ("santa fe" also leaves the words santa, fe)
    const top = (text: string) => {
      const v = standinT(text);
      return [...v.keys()].reduce((best, i) => (Math.abs(v[i]!) > Math.abs(v[best]!) ? i : best), 0);
    };
    const names = [...new Set([STANDIN_MODEL_ALIASES, STANDIN_MAKE_ALIASES, FUEL_ALIASES, BODY_ALIASES, TRANS_ALIASES].flatMap((t) => t.map(([, c]) => c)))];
    const years = Array.from({ length: 46 }, (_, i) => String(1990 + i));
    const own = [...names, ...years].map(top);
    expect(new Set(own).size).toBe(own.length);
    expect(buckets("쏘렌토")).toHaveLength(1);
    expect(buckets("2019")).toHaveLength(1);
    // a word takes two buckets, never one of an alias or a year
    const word = buckets("노블레스");
    expect(word).toHaveLength(2);
    expect(word.filter((i) => own.includes(i))).toEqual([]);
    const filler = ["good", "hello", "hi", "take", "by", "god", "we", "cars", "maximum", "per", "clean", "units"];
    expect(trialTokens("Hello, hi. By God's grace we take clean cars, maximum 2 units per month").filter((t) => filler.includes(t))).toEqual([]);
    // label words nearly every lot carries rank nothing
    expect(trialTokens("중형 SUV 자동(토크컨버터)")).toEqual(["suv", "auto"]);
  });
});

describe("trial search (stand-in for X2 -> X3)", () => {
  it("returns contract-valid results that honour the X2 filters and hard exclusions", async () => {
    const w = await openTrialWorld(FIXTURES);
    const [t] = await w.embedder.embedQueries(["쏘렌토 디젤 2021"]);
    const req = (filters: Record<string, number | null>, k = 30) =>
      SearchRequest.parse({
        request_id: "r1",
        release_id: w.release.release_id,
        codebook: AAA_BASELINE.codebook,
        embedder: { model: "m", runtime: "r", prefix: "query: ", projection: "mrl256-l2", fingerprint: w.release.embedder_fingerprint },
        origin: { system: "crm-agent", customer_id: "C1", inquiry_id: "Q1", channel: "whatsapp" },
        profile: "buyer_text",
        chunks: [{ chunk_id: "c1", header: { source: "inquiry", date: DATE, section: "body", vin11: null, lang: "ko", lang_src: "ko", translated: false }, tokens: 4, t_block: { dim: 256, dtype: "float32", encoding: "f32le-base64", data: encodeF32(t!) } }],
        blocks_present: ["T"],
        deadline: { lane: "interactive", expires_at: "2026-10-10T00:00:00Z" },
        filters,
        params: { k },
        return: { path: true, block_scores: true, comparables: false },
      });
    const all = await w.search.search(req({}));
    expect(all.encoder_version).toBe("enc-2.1.0");
    expect(all.codebook.version).toBe("6.0.0");
    // the model counts most: the two diesel 쏘렌토, then the hybrid one, before other diesel lots
    expect(all.results.slice(0, 2).map((r) => r.lot_key).sort()).toEqual(["kcar|R1004|172|B|2001", "kcar|R1004|172|B|2002"]);
    expect(all.results[2]!.lot_key).toBe("kcar|R1004|172|B|2003");
    expect(all.results.every((r) => r.path.d.length === 32)).toBe(true);
    const capped = await w.search.search(req({ applied_price_max_manwon: 2000, year_min: 2020 }));
    for (const r of capped.results) {
      // the lot's price by state: CRM applied price, else the known hammer price of a sold lot
      const applied = classifyLotPrice(r.price).applied_price;
      const price = applied !== null ? applied / 10_000 : r.price.hammer_manwon;
      if (price !== null) expect(price).toBeLessThanOrEqual(2000);
      expect(r.details.year).toBeGreaterThanOrEqual(2020);
    }
    // sold lots above the cap do not crowd out offerable ones
    const cheap = await w.search.search(req({ applied_price_max_manwon: 880 }));
    expect(cheap.results.some((r) => (r.price.hammer_manwon ?? 0) > 880)).toBe(false);
    expect((await w.search.search(req({}, 3))).results).toHaveLength(3);
  });

  it("hard-excludes total-loss / flood lots (grade 9) and invalid VINs", async () => {
    const dir = await tempCopy();
    const path = join(dir, "norm", `dashboard_${DATE}.json`);
    const dash = JSON.parse(await readFile(path, "utf8")) as { lots: Array<Record<string, unknown>> };
    for (const l of dash.lots) {
      if (l.lot_key === "kcar|R1004|172|B|2001") l.grade = 9;
      if (l.lot_key === "kcar|R1004|172|B|2003") l.anomalies = ["VIN_INVALID"];
    }
    await mkdir(join(dir, "norm"), { recursive: true });
    await writeFile(path, JSON.stringify(dash));
    const w = await openTrialWorld(dir);
    const [t] = await w.embedder.embedQueries(["쏘렌토"]);
    const res = await w.search.search(
      SearchRequest.parse({
        request_id: "r2", release_id: w.release.release_id, codebook: AAA_BASELINE.codebook,
        embedder: { model: "m", runtime: "r", prefix: "query: ", projection: "mrl256-l2", fingerprint: w.release.embedder_fingerprint },
        origin: { system: "crm-agent", customer_id: "C1", inquiry_id: "Q1", channel: "whatsapp" }, profile: "buyer_text",
        chunks: [{ chunk_id: "c1", header: { source: "inquiry", date: DATE, section: "body", vin11: null, lang: "ko", lang_src: "ko", translated: false }, tokens: 1, t_block: { dim: 256, dtype: "float32", encoding: "f32le-base64", data: encodeF32(t!) } }],
        blocks_present: ["T"], deadline: { lane: "interactive", expires_at: "2026-10-10T00:00:00Z" }, filters: {}, params: { k: 30 },
        return: { path: true, block_scores: true, comparables: false },
      }),
    );
    const keys = res.results.map((r) => r.lot_key);
    expect(keys).toContain("kcar|R1004|172|B|2002");
    expect(keys).not.toContain("kcar|R1004|172|B|2001");
    expect(keys).not.toContain("kcar|R1004|172|B|2003");
  });

  it("applies exclude_codes against each lot's C codes", async () => {
    const w = await openTrialWorld(FIXTURES);
    const [t] = await w.embedder.embedQueries(["포터2 디젤 2019"]);
    const search = (exclude_codes: Record<string, string[]>) =>
      w.search.search(
        SearchRequest.parse({
          request_id: "r3", release_id: w.release.release_id, codebook: AAA_BASELINE.codebook,
          embedder: { model: "m", runtime: "r", prefix: "query: ", projection: "mrl256-l2", fingerprint: w.release.embedder_fingerprint },
          origin: { system: "crm-agent", customer_id: "C1", inquiry_id: "Q1", channel: "whatsapp" }, profile: "buyer_text",
          chunks: [{ chunk_id: "c1", header: { source: "inquiry", date: DATE, section: "body", vin11: null, lang: "ko", lang_src: "ko", translated: false }, tokens: 3, t_block: { dim: 256, dtype: "float32", encoding: "f32le-base64", data: encodeF32(t!) } }],
          blocks_present: ["T"], deadline: { lane: "interactive", expires_at: "2026-10-10T00:00:00Z" }, filters: { exclude_codes }, params: { k: 30 },
          return: { path: true, block_scores: true, comparables: false },
        }),
      );
    const trans = (key: string) => w.byKey.get(key)!.c.transmission ?? [];
    const all = (await search({})).results.map((r) => r.lot_key);
    const manualPorter = "glovis|1136|1100||0105"; // the fixture's one TR_MT lot
    expect(all).toContain(manualPorter);
    const noAuto = (await search({ transmission: ["TR_AT"] })).results.map((r) => r.lot_key);
    expect(noAuto).toEqual([manualPorter]);
    expect(noAuto.some((k) => trans(k).includes("TR_AT"))).toBe(false);
    const noManual = (await search({ transmission: ["TR_MT"] })).results.map((r) => r.lot_key);
    expect(noManual).toEqual(all.filter((k) => k !== manualPorter));
  });

  it("applies the model scope before ranking and returns the C profile only with a class in scope", async () => {
    const w = await openTrialWorld(FIXTURES);
    const [t] = await w.embedder.embedQueries(["디젤 2020"]);
    const search = (scope: Record<string, unknown> | null) =>
      w.search.search(
        SearchRequest.parse({
          request_id: "r4", release_id: w.release.release_id, codebook: AAA_BASELINE.codebook,
          embedder: { model: "m", runtime: "r", prefix: "query: ", projection: "mrl256-l2", fingerprint: w.release.embedder_fingerprint },
          origin: { system: "crm-agent", customer_id: "C1", inquiry_id: "Q1", channel: "whatsapp" }, profile: "buyer_text",
          chunks: [{ chunk_id: "c1", header: { source: "inquiry", date: DATE, section: "body", vin11: null, lang: "ko", lang_src: "ko", translated: false }, tokens: 3, t_block: { dim: 256, dtype: "float32", encoding: "f32le-base64", data: encodeF32(t!) } }],
          blocks_present: ["T"], deadline: { lane: "interactive", expires_at: "2026-10-10T00:00:00Z" }, filters: { scope }, params: { k: 30 },
          return: { path: true, block_scores: true, comparables: false },
        }),
      );
    const all = (await search(null)).results;
    expect(all.length).toBeGreaterThan(5);
    for (const r of all) expect(r).not.toHaveProperty("c_profile");
    const model = (r: (typeof all)[number]) => listingModel(listingOf(r.details, r.lot_key)!);
    const sorento = (await search({ families: ["sorento"] })).results;
    expect(sorento.length).toBeGreaterThan(0);
    expect(sorento.every((r) => model(r) === "sorento" && r.checks.scope === "pass")).toBe(true);
    // 화물: VK_TRUCK / BT_TRUCK - the Porter 2s and the 렉스턴 스포츠 pickup, nothing else
    const trucks = (await search({ classes: ["truck"] })).results;
    expect(new Set(trucks.map((r) => w.byKey.get(r.lot_key)!.family))).toEqual(new Set(["포터2", "렉스턴 스포츠"]));
    for (const r of trucks) expect(r.c_profile).toEqual(Object.fromEntries(Object.entries(w.byKey.get(r.lot_key)!.c).filter(([f]) => f !== "drivetrain")));
    const kiaSuv = (await search({ makers: ["kia"], classes: ["suv"] })).results;
    expect(kiaSuv.length).toBeGreaterThan(0);
    expect(kiaSuv.every((r) => listingMake(listingOf(r.details, r.lot_key)!) === "kia" && r.c_profile?.body_type?.[0] === "BT_SUV_M")).toBe(true);
    // a family nobody has: nothing, not the nearest other model
    expect((await search({ families: ["palisade"] })).results).toEqual([]);
  });

  describe("structured conditions (R3) in the stand-in", () => {
    const KOLON_CARNIVAL = "kolon|1396|ANSEONG|A|1004";
    const KCAR_SORENTO = "kcar|R1004|172|B|2002";
    const AVANTE = "kolon|1396|ANSEONG|D|4001";
    /** The fixture day with made-up detail records: colours, a KOLON and a K Car position record, flood history, a 골격 lot. */
    async function detailedWorld() {
      const dir = await tempCopy();
      const path = join(dir, "norm", `dashboard_${DATE}.json`);
      const dash = JSON.parse(await readFile(path, "utf8")) as { lots: Array<Record<string, unknown>> };
      for (const l of dash.lots) {
        const c = l.c as Record<string, unknown>;
        if (l.lot_key === KOLON_CARNIVAL) {
          Object.assign(l, { grade: 1, grade_coarse: false, legal: false, frame_now: false, pos: { P01: ["PAINT"], "P02.L": ["PAINT"] }, hist: { TL_FLOOD_TOTAL: false, TL_FLOOD_PART: false, HX_REPAINT: false } });
          c.color4 = "CG_WHITE";
        }
        if (l.lot_key === KCAR_SORENTO) {
          Object.assign(l, { grade: 0, grade_coarse: false, legal: false, frame_now: false, pos: {}, flags: [...(l.flags as string[]), "is_imputed"] });
          c.color4 = "CG_BLACK";
        }
        if (l.lot_key === "kcar|R1004|172|B|2003") Object.assign(l, { grade: 5 }); // coarse 골격
      }
      await writeFile(path, JSON.stringify(dash));
      return openTrialWorld(dir);
    }
    const searchWith = async (w: Awaited<ReturnType<typeof openTrialWorld>>, text: string, filters: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => {
      const [t] = await w.embedder.embedQueries([text]);
      return w.search.search(
        SearchRequest.parse({
          request_id: "r5", release_id: w.release.release_id, codebook: AAA_BASELINE.codebook,
          embedder: { model: "m", runtime: "r", prefix: "query: ", projection: "mrl256-l2", fingerprint: w.release.embedder_fingerprint },
          origin: { system: "crm-agent", customer_id: "C1", inquiry_id: "Q1", channel: "whatsapp" }, profile: "buyer_text",
          chunks: [{ chunk_id: "c1", header: { source: "inquiry", date: DATE, section: "body", vin11: null, lang: "ko", lang_src: "ko", translated: false }, tokens: 3, t_block: { dim: 256, dtype: "float32", encoding: "f32le-base64", data: encodeF32(t!) } }],
          blocks_present: ["T"], deadline: { lane: "interactive", expires_at: "2026-10-10T00:00:00Z" }, filters, params: { k: 30 },
          return: { path: true, block_scores: true, comparables: false }, ...extra,
        }),
      );
    };

    it("fills the 9 details, the observed options and the 외판·골격 judgment from the lot", async () => {
      const w = await openTrialWorld(FIXTURES);
      const carnival = w.byKey.get(KOLON_CARNIVAL)!;
      const details = trialDetails(carnival)!;
      expect(Object.keys(details).sort()).toEqual(["cc", "color", "first_registration", "fuel", "km", "maker", "name", "seats", "seats_source", "transmission", "year"]);
      expect(details).toMatchObject({
        maker: "기아", name: { family: "카니발", gen: "KA4", trim: "노블레스" }, first_registration: null, year: 2021, color: { raw: null, group4: null },
        fuel: { code: "FU_DSL", label: "디젤" }, cc: 2151, transmission: { code: "TR_AT", label: "자동(토크컨버터)" }, seats: 9, seats_source: "spec",
      });
      expect(trialDetails(w.byKey.get("glovis|1136|1100||0105")!)!.name.gen).toBeNull(); // 포터2 has no 세대 string
      expect(trialEvidence(carnival)!.options).toMatchObject({ coverage: true, present: expect.arrayContaining(["OP_SUNROOF", "OP_SMART_KEY"]), imputed: [] });
      expect(trialEvidence(w.byKey.get(AVANTE)!)).not.toHaveProperty("options"); // no option list
      // coarse list labels read per site (AAA_SEARCH_CONTRACT §4.5): KOLON 무사고 = no exchange, no frame 판금, so no 골격
      // 사고 (Q31); K Car = no exchange; GLOVIS badge = nothing; a label never bounds the 외판 도장 count
      expect(trialJudgment(carnival)).toMatchObject({ evidence: "coarse", n_min: 0, n_max: null, outer_min: 0, outer_max: null, exch: false, frame: false, judged: [] });
      expect(trialJudgment(w.byKey.get("kcar|R1004|172|A|1001")!)).toMatchObject({ evidence: "coarse", exch: false, frame: null });
      expect(trialJudgment(w.byKey.get("glovis|1136|1100||0101")!)).toMatchObject({ evidence: "coarse", exch: null, frame: null });
      const d = await detailedWorld();
      expect(d.evidence.get(KOLON_CARNIVAL)!.details.color).toEqual({ raw: null, group4: "CG_WHITE" });
      expect(trialJudgment(d.byKey.get(KOLON_CARNIVAL)!)).toEqual({
        evidence: "detail", n_min: 2, n_max: 2, outer_min: 2, outer_max: 2, exch: false, frame: false, special: null, repaint_all: false, flood: false,
        judged: [{ pos: "P01", part: "후드", rank: "1", class: "PAINT" }, { pos: "P02.L", part: "프론트펜더(좌)", rank: "1", class: "PAINT" }],
        noted: [],
      });
      // a K Car detail records exchanges and 판금 only: no upper bounds, the 골격 사고 exact
      expect(trialJudgment(d.byKey.get(KCAR_SORENTO)!)).toMatchObject({ evidence: "detail", n_min: 0, n_max: null, outer_min: 0, outer_max: null, exch: false, frame: false });
      expect(trialJudgment(d.byKey.get("kcar|R1004|172|B|2003")!)).toMatchObject({ evidence: "coarse", n_min: 1, exch: null, frame: true });
      const kcar = d.evidence.get(KCAR_SORENTO)!;
      expect(kcar.options!.present).toEqual([]); // flagged is_imputed: nothing counts as observed
      expect(kcar.options!.imputed.length).toBeGreaterThan(0);
    });

    it("returns the 하위군 seats when the detail has none, and reads an unread symbol as no upper bound", async () => {
      const w = await detailedWorld();
      const nines = [...w.evidence.values()].filter((ev) => ev.group.sub?.values.seats === "9인승" && ev.details.seats === 9);
      expect(nines.length).toBeGreaterThan(0);
      for (const ev of nines) ev.details = { ...ev.details, seats: null, seats_source: null }; // made-up: the spec seats left blank
      const nine = (await searchWith(w, "9인승 승합", { seats: { values: [9] } })).results;
      expect(nine.length).toBe(nines.length);
      for (const r of nine) expect([r.details.seats, r.details.seats_source, r.checks.seats]).toEqual([9, "subgroup", "pass"]);
      // a record with an unread symbol (AAA flag unknown_symbol, also when the grade cannot be higher): no upper bound
      const lot = { ...w.byKey.get(KOLON_CARNIVAL)!, flags: ["unknown_symbol"], grade: 4, grade_coarse: false, pos: { "P03.F.L": ["REPLACED"], "P03.F.R": ["REPLACED"] } };
      const j = trialJudgment(lot);
      expect(j).toMatchObject({ evidence: "detail", n_min: 2, n_max: null, exch: true });
      expect(checkAccidentKey({ policy: "paint_max", n: 2 }, j)).toBe("unknown");
      expect(checkAccidentKey({ policy: "paint_max", n: 2 }, trialJudgment({ ...lot, flags: [] }))).toBe("pass");
      // a detail grade without its positions: the ladder's worst position says what is absent (≤ 2 no exchange, ≤ 4 no
      // 골격 사고 - rank 2 판금 is grade 4, Q31), an unread symbol leaves the grade a lower bound only
      const graded = (grade: number, flags: string[] = []) => trialJudgment({ ...lot, pos: null, grade, grade_coarse: false, flags });
      expect([1, 2, 3, 4, 5, 6].map((g) => [graded(g).n_min, graded(g).exch, graded(g).frame])).toEqual([
        [0, false, false], [1, false, false], [1, true, false], [1, null, false], [1, true, true], [1, null, true],
      ]);
      expect(graded(3, ["grade_masked_unknown_symbol"])).toMatchObject({ evidence: "partial", exch: true, frame: null, outer_min: 0, outer_max: null });
    });

    it("drops FAIL lots, returns UNKNOWN ones with checks, and keeps the 9-seaters for 9인승", async () => {
      const w = await detailedWorld();
      const nine = (await searchWith(w, "9인승 승합", { seats: { values: [9] } })).results;
      expect(nine.length).toBeGreaterThan(0);
      expect(new Set(nine.map((r) => w.byKey.get(r.lot_key)!.family))).toEqual(new Set(["카니발"]));
      for (const r of nine) expect(r.checks).toEqual({ seats: "pass" });
      // panorama is in no option list: lots with a list fail, lots without one stay unknown; only the requested code comes back
      const pano = (await searchWith(w, "파노라마", { options_required: [{ any_of: ["OP_PANORAMA"] }] })).results;
      expect(pano.length).toBeGreaterThan(0);
      for (const r of pano) {
        expect(w.byKey.get(r.lot_key)!.blocks).not.toContain("O");
        expect(r.checks).toEqual({ options_required: "unknown" });
        expect(r.options).toEqual({ coverage: false, present: [], imputed: [] });
      }
      // 무사고 = 판정 값 전무: the 골격 lot and the painted KOLON detail fail; the K Car detail cannot show paint (unknown)
      const clean = await searchWith(w, "쏘렌토 무사고", { accident: { policy: "no_judgment" } });
      const cleanKeys = clean.results.map((r) => r.lot_key);
      expect(cleanKeys).not.toContain("kcar|R1004|172|B|2003");
      expect(cleanKeys).not.toContain(KOLON_CARNIVAL);
      expect(clean.results.find((r) => r.lot_key === KCAR_SORENTO)).toMatchObject({ checks: { accident: "unknown" }, accident: { evidence: "detail", n_max: null } });
      // 외판 n판 도장: outer positions with 도장 or 판금 (Q32), PASS only with an upper bound
      const paint = await searchWith(w, "카니발 도장 2판", { accident: { policy: "paint_max", n: 2 } });
      const checks = new Map(paint.results.map((r) => [r.lot_key, r.checks.accident]));
      expect(checks.get(KOLON_CARNIVAL)).toBe("pass");
      expect(checks.get(KCAR_SORENTO)).toBe("unknown");
      expect((await searchWith(w, "카니발 도장 1판", { accident: { policy: "paint_max", n: 1 } })).results.map((r) => r.lot_key)).not.toContain(KOLON_CARNIVAL);
      expect((await searchWith(w, "카니발 도장 2판 미만", { accident: { policy: "paint_max", n: 2, op: "lt" } })).results.map((r) => r.lot_key)).not.toContain(KOLON_CARNIVAL);
      // 차대·골격 사고 있음 (Q31): the 골격 lot passes; a complete detail with 도장 only and a coarse KOLON 무사고 label fail;
      // a K Car NONE_LISTED label (no 판금 shown) stays unknown
      const frame = await searchWith(w, "골격 사고 차", { accident: { policy: "frame_accident" } });
      expect(frame.results.find((r) => r.lot_key === "kcar|R1004|172|B|2003")?.checks.accident).toBe("pass");
      expect(frame.results.map((r) => r.lot_key)).not.toContain(KOLON_CARNIVAL);
      expect(frame.results.map((r) => r.lot_key)).not.toContain("kolon|1396|ANSEONG|A|1005");
      expect(frame.results.find((r) => r.lot_key === "kcar|R1004|172|A|1001")?.checks.accident).toBe("unknown");
      // two must-have options on one lot: unknown when either is
      const two = await searchWith(w, "카니발", { options_required: [{ any_of: ["OP_SUNROOF"] }, { any_of: ["OP_HEAT_SEAT"] }] });
      expect(two.results.find((r) => r.lot_key === KOLON_CARNIVAL)?.checks).toEqual({ options_required: "pass" });
      const noList = two.results.filter((r) => !w.byKey.get(r.lot_key)!.blocks.includes("O"));
      expect(noList.length).toBeGreaterThan(0);
      for (const r of noList) expect(r.checks).toEqual({ options_required: "unknown" });
      // an exclusive colour: black fails, unknown colours stay
      const white = (await searchWith(w, "흰색", { color4: { any_of: ["CG_WHITE"] } })).results.map((r) => r.lot_key);
      expect(white).toContain(KOLON_CARNIVAL);
      expect(white).not.toContain(KCAR_SORENTO);
      expect(white.length).toBeGreaterThan(1);
    });

    it("ranks by cos T blended with the partial C / O scores when the request has soft preferences", async () => {
      const w = await detailedWorld();
      const plain = await searchWith(w, "카니발 쏘렌토");
      const soft = await searchWith(w, "카니발 쏘렌토", {}, {
        profile: "search", blocks_present: ["T", "C", "O"], c_block: { fields: { color4: ["CG_WHITE"] } }, o_block: { groups: [{ any_of: ["OP_SUNROOF", "OP_PANORAMA"] }] },
      });
      expect(soft.weights.profile).toBe("search");
      const cos = new Map(plain.results.map((r) => [r.lot_key, r.score]));
      for (const r of soft.results) {
        expect(r.block_cos.T).toBeCloseTo(cos.get(r.lot_key)!, 9);
        expect(r.score).toBeCloseTo(blendScore(r.block_cos.T!, r.block_cos.C!, r.block_cos.O!), 9);
        expect(r.blocks_used).toEqual(["T", "C", "O"]);
      }
      const at = (key: string) => soft.results.find((r) => r.lot_key === key)!;
      expect(at(KOLON_CARNIVAL).block_cos).toMatchObject({ C: 1, O: 1 }); // white, sunroof observed
      expect(at(KCAR_SORENTO).block_cos).toMatchObject({ C: 0, O: 0.5 }); // black; options only imputed
      expect(soft.results.map((r) => r.score)).toEqual([...soft.results.map((r) => r.score)].sort((a, b) => b - a));
    });
  });

  describe("process 4.1 in the stand-in (stage 1 W > D > I, stage 2 C, group info)", () => {
    type World = Awaited<ReturnType<typeof openTrialWorld>>;
    const chunk = async (w: World, text: string) => {
      const [t] = await w.embedder.embedQueries([text]);
      return { chunk_id: "c1", header: { source: "inquiry", date: DATE, section: "body", vin11: null, lang: "ko", lang_src: "ko", translated: false }, tokens: 3, t_block: { dim: 256, dtype: "float32", encoding: "f32le-base64", data: encodeF32(t!) } };
    };
    const request = (w: World, o: Record<string, unknown>) =>
      SearchRequest.parse({
        request_id: "r6", release_id: w.release.release_id, codebook: AAA_BASELINE.codebook,
        embedder: { model: "m", runtime: "r", prefix: "query: ", projection: "mrl256-l2", fingerprint: w.release.embedder_fingerprint },
        origin: { system: "crm-agent", customer_id: "C1", inquiry_id: "Q-61", channel: "whatsapp" }, profile: "search",
        deadline: { lane: "interactive", expires_at: "2026-10-10T00:00:00Z" }, filters: {}, params: { k: 30 },
        return: { path: true, block_scores: true, comparables: false, process_trace: true }, ...o,
      });
    const nodeOf = (r: { group: { node: { key: string } } | null }) => r.group!.node.key;

    it("returns the 9 details and the group (차종·세대 | 하위군 | 클러스터) and nothing else of the lot", async () => {
      const w = await openTrialWorld(FIXTURES);
      const res = await w.search.search(request(w, { chunks: [await chunk(w, "쏘렌토 카니발 포터 렉스턴 모닝")], blocks_present: ["T"] }));
      expect(res.results).toHaveLength(w.records.length); // every searchable lot (no lot is known to be won by others)
      for (const r of res.results) {
        expect(r.group!.node.key.split("|")).toHaveLength(5);
        expect(r.group).toMatchObject({ clusters: [], source: "crm-recompute" });
        expect(r.details.first_registration).toBeNull();
        expect(r.vis).toBeNull(); // the collector day has no VIS (VIN 10-17), and none is derived from node keys
        expect(Object.keys(r).filter((k) => !["rank", "lot_key", "vis", "score", "block_cos", "blocks_used", "path", "ladder", "matched_chunks", "t_centroid_cos", "details", "group", "checks", "price"].includes(k))).toEqual([]);
      }
      const json = JSON.stringify(res.results);
      for (const field of ["auction_house", "lot_no", "auction_date", "listing", "facts", "flags", "filter_checks", "grade"]) expect(json).not.toContain(`"${field}"`);
      const group = (key: string) => res.results.find((r) => r.lot_key === key)!.group!;
      // 차종·세대 node and its label; 하위군 keys per category (SUV drive·seats·cc, 화물 drive·cargo, RV seats, 경차 van)
      expect(group("kcar|R1004|172|B|2001")).toMatchObject({ node: { key: "기아|쏘렌토|MQ4|디젤|A/T", label: "쏘렌토 › MQ4 · 디젤 A/T" }, sub: { key: "drive=&seats=7인승&cc=2.2", label: "구동 미상 · 7인승 · 2.2" } });
      expect(group("kcar|R1004|172|B|2003").node.key).toBe("기아|쏘렌토|MQ4|하이브리드|A/T");
      expect(group("glovis|1136|1100||0105")).toMatchObject({ node: { key: "현대|포터2||디젤|M/T", label: "포터2 › (세대 미상) · 디젤 M/T" }, sub: { key: "drive=&cargo=슈퍼캡 카고" } });
      expect(group("glovis|1136|1100||0107").sub).toMatchObject({ key: "drive=&cargo=픽업", values: { drive: "", cargo: "픽업" } });
      expect(group("kolon|1396|ANSEONG|A|1004").sub).toMatchObject({ key: "seats=9인승", label: "9인승" });
      expect(group("kolon|1396|ANSEONG|D|4002").sub).toMatchObject({ key: "van=승용", label: "승용" });
      // clusters live in AAA's database: only an injected group carries one
      const marked = "kolon|1396|ANSEONG|A|1004";
      const evidence = new Map([...w.evidence].map(([k, ev]) => [k, k === marked ? { ...ev, group: { ...ev.group, clusters: [{ id: 7, name: "made-up cluster", customer_label: null }] } } : ev]));
      const injected = new TrialSearchClient(w.records, { codebook_version: "6.0.0", encoder_version: "enc-2.1.0" }, new Set(), evidence);
      const again = await injected.search(request(w, { chunks: [await chunk(w, "카니발")], blocks_present: ["T"] }));
      expect(again.results.find((r) => r.lot_key === marked)!.group!.clusters).toEqual([{ id: 7, name: "made-up cluster", customer_label: null }]);
    });

    it("classifies by W > D > I: the VIN chain for VIN lots, the 제조사 > 차종 > 세대 chain for VIN-less ones, with a real ladder", async () => {
      const w = await openTrialWorld(FIXTURES);
      const res = await w.search.search(request(w, { chunks: [await chunk(w, "쏘렌토 디젤 2021")], blocks_present: ["T"], params: { k: 3 } }));
      // every lot T of the trial world is the stand-in T: the stand-in query T compares, another embedder's does not (Q70)
      expect(res.observed.embedder_fingerprint_match).toBe(true);
      const foreign = request(w, { chunks: [await chunk(w, "쏘렌토 디젤 2021")], blocks_present: ["T"], params: { k: 3 } });
      expect((await w.search.search({ ...foreign, embedder: { ...foreign.embedder, fingerprint: "sha256:arctic" } })).observed.embedder_fingerprint_match).toBe(false);
      const p = res.diagnostics.process!;
      expect(p).toMatchObject({ mode: "model", chain: "mixed" });
      expect(p.ladder).not.toBe("all");
      const layer = (l: string) => p.stage1.filter((n) => n.layer === l);
      expect(layer("W").length).toBeLessThanOrEqual(STAGE1_BEAM.W);
      expect(layer("D").length).toBeLessThanOrEqual(STAGE1_BEAM.D);
      expect(layer("W").some((n) => n.node.startsWith("G:")) || layer("W").some((n) => n.node.length === 32)).toBe(true);
      for (const n of p.stage1) expect(n.cos).toEqual(expect.any(Number));
      // the I beam keeps at least 20 nodes, or every I node under the kept D nodes (fewer than 20 on the fixture day)
      const chainIds = (key: string) => {
        const r = w.recordByKey.get(key)!;
        if (!isMissingChainNode(r.path!.d)) return { d: r.path!.d, i: r.path!.i };
        const [maker, family, gen] = w.evidence.get(key)!.group.node.key.split("|");
        return { d: `G:${maker}|${family}`, i: `G:${maker}|${family}|${gen}` };
      };
      const keptD = new Set(layer("D").map((n) => n.node));
      const underD = new Set(w.records.map((r) => chainIds(r.lot_key)).filter((c) => keptD.has(c.d)).map((c) => c.i));
      expect(underD.size).toBeLessThan(STAGE1_BEAM.I);
      expect(new Set(layer("I").map((n) => n.node))).toEqual(underD);
      expect(res.results.map((r) => r.lot_key).slice(0, 2).sort()).toEqual(["kcar|R1004|172|B|2001", "kcar|R1004|172|B|2002"]);
      for (const r of res.results) expect(r.t_centroid_cos).toEqual({ w: expect.any(Number), d: expect.any(Number), i: expect.any(Number) });
      expect(res.results[0]!.ladder).toBe(p.ladder);
      // a KOLON-only scope runs on the G chain alone: 제조사 > 제조사|차종 > 제조사|차종|세대
      const kolon = await w.search.search(request(w, { chunks: [await chunk(w, "카니발")], blocks_present: ["T"], filters: { scope: { families: ["carnival"] } } }));
      expect(kolon.diagnostics.process).toMatchObject({ chain: "G", ladder: "all" });
      expect(kolon.diagnostics.process!.stage1.map((n) => [n.layer, n.node])).toEqual([["W", "G:기아"], ["D", "G:기아|카니발"], ["I", "G:기아|카니발|KA4"]]);
      expect(kolon.diagnostics.process!.stage2).toEqual([expect.objectContaining({ c_node: expect.stringMatching(/^G:기아\|카니발\|KA4#manufacturer_tier=MT_KOR_MASS;/), s_c: null, n: 2 })]);
      // no trace unless asked
      expect((await w.search.search(request(w, { chunks: [await chunk(w, "카니발")], blocks_present: ["T"], return: { path: true, block_scores: true, comparables: false } }))).diagnostics.process).toBeUndefined();
    });

    it("answers a class-only request with C values only (no T) and rotates over 차종·세대 nodes", async () => {
      const w = await openTrialWorld(FIXTURES);
      const res = await w.search.search(request(w, { mode: "class", blocks_present: [], filters: { scope: { classes: ["sedan"] } } }));
      expect(res.results.length).toBeGreaterThan(5);
      expect(res.weights.values.T).toBe(0);
      for (const r of res.results) {
        expect(r.blocks_used).not.toContain("T");
        expect(r.block_cos).not.toHaveProperty("T");
        expect(r.c_profile!.body_type).toEqual([expect.stringMatching(/^BT_(SUB|COMPACT|MID|LARGE_S|LARGE)$/)]);
        expect(Object.keys(r.c_profile!).every((f) => ["manufacturer_tier", "vehicle_kind", "body_type", "fuel_type", "transmission", "color4"].includes(f))).toBe(true);
      }
      // every node shows up (≤ 2 lots each) before any node's third lot
      const order = res.results.map(nodeOf);
      const nodes = new Set(order);
      const lastFirst = Math.max(...[...nodes].map((n) => order.indexOf(n)));
      for (const n of nodes) expect(order.slice(0, lastFirst + 1).filter((x) => x === n).length).toBeLessThanOrEqual(2);
      expect(order.filter((n) => n === "현대|쏘나타|DN8|가솔린|A/T")).toHaveLength(3);
      expect(order.lastIndexOf("현대|쏘나타|DN8|가솔린|A/T")).toBeGreaterThan(lastFirst);
      expect(res.diagnostics.process).toMatchObject({ mode: "class", ladder: "all" });
      expect(res.diagnostics.process!.stage1.map((n) => n.node)).toEqual([...nodes]);
      // other named C values score the lots (C block only); 모닝 decodes to the user's example profile
      const auto = await w.search.search(request(w, { mode: "class", blocks_present: ["C"], c_block: { fields: { transmission: ["TR_AT"] } }, filters: { scope: { classes: ["light"] } } }));
      expect(auto.results.map((r) => r.lot_key)).toEqual(["kolon|1396|ANSEONG|D|4002"]);
      expect(auto.results[0]).toMatchObject({ blocks_used: ["C"], block_cos: { C: 1 }, c_profile: { manufacturer_tier: ["MT_KOR_MASS"], vehicle_kind: ["VK_PASS"], body_type: ["BT_LIGHT"], fuel_type: ["FU_GAS"], transmission: ["TR_AT"] } });
      expect(() => request(w, { mode: "class", chunks: [{ chunk_id: "c1" }] })).toThrow();
    });

    it("draws 아무거나 without customer data at random, reproducibly per seed, one lot per 차종·세대 node first", async () => {
      const w = await openTrialWorld(FIXTURES);
      const draw = (seed: string) => w.search.search(request(w, { mode: "anything", anything: { basis: "random", seed }, blocks_present: [] }));
      const a = await draw("Q-61");
      expect(a.results.length).toBeGreaterThan(3);
      expect((await draw("Q-61")).results.map((r) => r.lot_key)).toEqual(a.results.map((r) => r.lot_key));
      expect((await draw("Q-62")).results.map((r) => r.lot_key)).not.toEqual(a.results.map((r) => r.lot_key));
      const order = a.results.map(nodeOf);
      const nodes = new Set(order);
      expect(new Set(order.slice(0, nodes.size)).size).toBe(nodes.size);
      for (const r of a.results) {
        expect(classifyLotPrice(r.price).applied_price).not.toBeNull(); // offerable lots only
        expect(r.blocks_used).toEqual([]);
      }
      expect(a.results.map((r) => r.score)).toEqual([...a.results.map((r) => r.score)].sort((x, y) => y - x));
      expect(a.diagnostics.process).toMatchObject({ mode: "anything", seed: "Q-61", stage2: [] });
      expect(() => request(w, { mode: "anything", blocks_present: [] })).toThrow(); // needs `anything`
    });

    it("searches the 9 vehicle details as a spec: the lot-form sentence for T and an N block", async () => {
      const w = await openTrialWorld(FIXTURES);
      const spec = { maker: "기아", name: "쏘렌토", year: 2021, km: 50_000, fuel: "FU_DSL", transmission: "TR_AT", cc: 2151, seats: 7 };
      const sentence = specSentence({ ...spec });
      expect(sentence).toBe("2021년식 기아 쏘렌토. 디젤, 자동(토크컨버터), 배기량 2,151cc, 7인승.");
      const n = { year: 2021, km: 50_000, cc: 2151, seats: 7 };
      const res = await w.search.search(request(w, { mode: "spec", spec, n_block: { values: n }, chunks: [await chunk(w, sentence)], blocks_present: ["T", "N"] }));
      expect(res.diagnostics.process).toMatchObject({ mode: "spec", spec: { sentence, n } });
      expect(res.weights.values).toMatchObject({ T: 1, N: 0.5 });
      expect(res.results[0]!.lot_key).toBe("kcar|R1004|172|B|2001");
      for (const r of res.results) expect(r.blocks_used).toEqual(["T", "N"]);
      expect(() => request(w, { mode: "spec", chunks: [] })).toThrow();
    });

    it("applies a generation scope on the 차종·세대 stem: an unknown 세대 inside the span is kept for review", async () => {
      const w = await openTrialWorld(FIXTURES);
      const scoped = async (scope: Record<string, unknown>) => w.search.search(request(w, { chunks: [await chunk(w, "SUV 트럭")], blocks_present: ["T"], filters: { scope } }));
      const mq4 = (await scoped({ families: ["sorento"], generations: [{ family: "sorento", stems: ["기아|쏘렌토|MQ4"], term: "MQ4" }] })).results;
      expect(mq4.map((r) => r.lot_key).sort()).toEqual(["kcar|R1004|172|B|2001", "kcar|R1004|172|B|2002", "kcar|R1004|172|B|2003"]);
      for (const r of mq4) expect(r.checks).toEqual({ scope: "pass", generation: "pass" });
      expect((await scoped({ families: ["sorento"], generations: [{ family: "sorento", stems: ["기아|쏘렌토|UM"], term: "UM" }] })).results).toEqual([]);
      const porter = listingModel({ model: "포터2" });
      const span = (years: [number, number | null]) => scoped({ families: [porter], generations: [{ family: porter, stems: ["현대|포터2|HR"], years, term: "포터2 HR" }] });
      const inside = (await span([2004, null])).results;
      expect(inside.length).toBe(2);
      for (const r of inside) expect(r.checks.generation).toBe("unknown"); // 포터2 lots carry no 세대
      expect((await span([2004, 2015])).results).toEqual([]);
    });
  });

  it("vehicle clusters skip the missing VIN chain", async () => {
    const w = await openTrialWorld(FIXTURES);
    const clusters = buildVehicleClusters(w.records, AgentConfig.parse({}));
    expect(clusters.some((c) => isMissingChainNode(c.node_id))).toBe(false);
    expect(clusters.flatMap((c) => c.member_lot_keys).some((k) => k.startsWith("kolon|"))).toBe(false);
    expect(clusters.find((c) => c.member_lot_keys.includes("kcar|R1004|172|B|2001"))!.member_lot_keys).toHaveLength(3); // the three 쏘렌토 MQ4
  });
});

describe("kit 0.12.10: the stand-in's 출품 창 (AAA_SEARCH_CONTRACT §8.3) and AAA's lot_norm VIS", () => {
  const LISTING = { states: ["upcoming", "in_auction", "passed"], horizon_days: null, passed_until: "round_close", dedupe_vis: true } as const;
  /** The fixture day with AAA's `vis` on its lot_norm rows (enc-2.3.0): `vis` by lot key; a lot not named gets none. */
  async function dayWithVis(vis: Record<string, string>): Promise<string> {
    const dir = await tempCopy();
    const file = join(dir, "norm", `lot_norm_${DATE}_6.0.0.jsonl.gz`);
    const rows = await gzRows(file);
    await writeFile(file, gzipSync(Buffer.from(rows.map((r) => JSON.stringify({ ...r, ...(vis[String(r.lot_key)] ? { vis: vis[String(r.lot_key)] } : {}) })).join("\n"), "utf8")));
    return dir;
  }
  /** Every lot of the day in reach (k 50), asked at `at` (its deadline 30 s later - targeting.ts X2_DEADLINE_MS). */
  async function searchAt(w: Awaited<ReturnType<typeof openTrialWorld>>, at: string, listing: Record<string, unknown> | null) {
    const [t] = await w.embedder.embedQueries(["쏘렌토 디젤 2021"]);
    return w.search.search(
      SearchRequest.parse({
        request_id: "r-window",
        release_id: w.release.release_id,
        codebook: AAA_BASELINE.codebook,
        embedder: { model: "m", runtime: "r", prefix: "query: ", projection: "mrl256-l2", fingerprint: w.release.embedder_fingerprint },
        origin: { system: "crm-agent", customer_id: "C1", inquiry_id: "Q1", channel: "whatsapp" },
        profile: "buyer_text",
        chunks: [{ chunk_id: "c1", header: { source: "inquiry", date: DATE, section: "body", vin11: null, lang: "ko", lang_src: "ko", translated: false }, tokens: 4, t_block: { dim: 256, dtype: "float32", encoding: "f32le-base64", data: encodeF32(t!) } }],
        blocks_present: ["T"],
        deadline: { lane: "interactive", expires_at: new Date(Date.parse(at) + 30_000).toISOString() },
        filters: listing ? { listing } : {},
        params: { k: 50 },
        return: { path: true, block_scores: true, comparables: false },
      }),
    );
  }
  const SOLD = ["kcar|R1004|172|A|1001", "kcar|R1004|172|A|1002", "kcar|R1004|172|B|2002", "kcar|R1004|172|C|3002", "glovis|1136|1100||0101", "glovis|1136|1100||0104", "kolon|1396|ANSEONG|A|1005", "kolon|1396|ANSEONG|B|2011"];
  const PASSED = ["kcar|R1004|172|A|1003", "glovis|1136|1100||0102", "glovis|1136|1100||0105", "kolon|1396|ANSEONG|B|2010"];

  it("the day before: lots to come and passed ones (until their round closes), never sold · 상담체결 · cancelled - each with its 출품 상태 in the price", async () => {
    const w = await openTrialWorld(FIXTURES);
    const r = await searchAt(w, "2026-10-05T03:00:00Z", LISTING); // 10-05 12:00 KST
    const keys = r.results.map((x) => x.lot_key);
    for (const k of SOLD) expect(keys, k).not.toContain(k);
    for (const k of PASSED) expect(keys, k).toContain(k);
    expect(r.results.find((x) => x.lot_key === "kcar|R1004|172|B|2001")!.price.listing_state).toBe("upcoming");
    expect(r.results.find((x) => x.lot_key === "glovis|1136|1100||0102")!.price.listing_state).toBe("passed");
    expect(r.results.every((x) => x.price.listing_state === "upcoming" || x.price.listing_state === "passed")).toBe(true);
    expect(r.diagnostics).toMatchObject({ listing_outside: SOLD.length, listing_same_vis: 0 });
    // the same search without the window (a chosen day): as before - the sold lots come back, no 출품 상태
    const day = await searchAt(w, "2026-10-05T03:00:00Z", null);
    expect(day.results.map((x) => x.lot_key)).toEqual(expect.arrayContaining(SOLD.filter((k) => k !== "kolon|1396|ANSEONG|B|2011")));
    expect(day.results.every((x) => x.price.listing_state === undefined)).toBe(true);
  });

  it("on the auction day the lots with no result are in auction until 18:00 KST (AAA's default 경매 종료), then nothing is offered; in_auction and the horizon are honoured", async () => {
    const w = await openTrialWorld(FIXTURES);
    const noon = await searchAt(w, "2026-10-06T03:00:00Z", LISTING); // 12:00 KST
    expect(noon.results.find((x) => x.lot_key === "kcar|R1004|172|B|2001")!.price.listing_state).toBe("in_auction");
    expect(noon.results.find((x) => x.lot_key === "glovis|1136|1100||0102")!.price.listing_state).toBe("passed");
    // without in_auction in the states only the passed lots stay
    const noLive = await searchAt(w, "2026-10-06T03:00:00Z", { ...LISTING, states: ["upcoming", "passed"] });
    expect(new Set(noLive.results.map((x) => x.price.listing_state))).toEqual(new Set(["passed"]));
    // after 경매 종료 (18:00 KST): the round closed - no lot of the day is in the window
    const evening = await searchAt(w, "2026-10-06T10:00:00Z", LISTING); // 19:00 KST
    expect(evening.results).toEqual([]);
    // a horizon: the 10-06 lots are beyond 10-03 + 1 day; the passed ones are not lots to come
    const far = await searchAt(w, "2026-10-03T03:00:00Z", { ...LISTING, horizon_days: 1 });
    expect(new Set(far.results.map((x) => x.price.listing_state))).toEqual(new Set(["passed"]));
    expect((await searchAt(w, "2026-10-03T03:00:00Z", LISTING)).results.some((x) => x.price.listing_state === "upcoming")).toBe(true);
  });

  it("reads AAA's VIS from lot_norm (enc-2.3.0) into the results - a malformed one is not used, KOLON has none - and keeps one lot per VIS (to come before passed)", async () => {
    // 그랜저 0102 (passed) and 0103 (to come) are the same car
    const dir = await dayWithVis({ "kcar|R1004|172|B|2001": "MT100001", "glovis|1136|1100||0102": "LA200002", "glovis|1136|1100||0103": "LA200002", "kcar|R1004|172|B|2003": "IOQ00003" });
    const w = await openTrialWorld(dir);
    expect([...(w.day.vis ?? new Map())].sort()).toEqual([["glovis|1136|1100||0102", "LA200002"], ["glovis|1136|1100||0103", "LA200002"], ["kcar|R1004|172|B|2001", "MT100001"]]);
    const r = await searchAt(w, "2026-10-05T03:00:00Z", LISTING);
    const visOf = (k: string) => r.results.find((x) => x.lot_key === k)?.vis;
    expect(visOf("kcar|R1004|172|B|2001")).toBe("MT100001");
    expect(visOf("kcar|R1004|172|B|2003")).toBeNull(); // IOQ00003 is no VIS
    expect(visOf("kolon|1396|ANSEONG|A|1004")).toBeNull();
    expect(visOf("glovis|1136|1100||0103")).toBe("LA200002");
    expect(r.results.some((x) => x.lot_key === "glovis|1136|1100||0102")).toBe(false);
    expect(r.diagnostics).toMatchObject({ listing_same_vis: 1 });
    // dedupe_vis off: both copies
    const both = await searchAt(w, "2026-10-05T03:00:00Z", { ...LISTING, dedupe_vis: false });
    expect(both.results.filter((x) => x.vis === "LA200002").map((x) => x.lot_key).sort()).toEqual(["glovis|1136|1100||0102", "glovis|1136|1100||0103"]);
    // the trial lot page shows the VIS and then never VIN 1-11 (both would be the whole VIN)
    const lot = w.byKey.get("kcar|R1004|172|B|2001")!;
    const base = { lot, decision: offerPriceForLot(trialLotPrice(lot), AgentConfig.parse({})), markup: 1.25, norms: [], similar: [], clusterSize: null };
    const withVis = lotBody({ ...base, vis: "MT100001" });
    expect(withVis).toContain("MT100001");
    expect(withVis).not.toContain(lot.vin11!);
    expect(lotBody({ ...base, vis: null })).toContain(lot.vin11!);
  });
});
