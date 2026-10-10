/** Alias tables of the rule-based parser (order decides ties - keep it). */
type Aliases = ReadonlyArray<readonly [string, string]>;

const pairs = (o: Record<string, string>): Aliases => Object.entries(o);

export const MAKE_ALIASES: Aliases = pairs({
  hyundai: "hyundai", 현대: "hyundai",
  kia: "kia", 기아: "kia",
  genesis: "genesis", 제네시스: "genesis",
  renault: "renault", 르노: "renault", 르노삼성: "renault", samsung: "renault",
  chevrolet: "chevrolet", chevy: "chevrolet", 쉐보레: "chevrolet",
  ssangyong: "kgm", 쌍용: "kgm", kgm: "kgm",
  bmw: "bmw", 비엠더블유: "bmw",
  mercedes: "mercedes", benz: "mercedes", 벤츠: "mercedes", "mercedes-benz": "mercedes",
  audi: "audi", 아우디: "audi",
  toyota: "toyota", 토요타: "toyota", 도요타: "toyota",
  lexus: "lexus", 렉서스: "lexus",
  honda: "honda", 혼다: "honda",
  nissan: "nissan", 닛산: "nissan",
  volkswagen: "volkswagen", vw: "volkswagen", 폭스바겐: "volkswagen",
  ford: "ford", 포드: "ford",
  volvo: "volvo", 볼보: "volvo",
  porsche: "porsche", 포르쉐: "porsche",
  // collector maker spellings (AUTO AUCTION ANALYSIS) and imports; 미니 is left out - it would match 미니밴
  "kg모빌리티": "kgm", "kg mobility": "kgm",
  "land rover": "land rover", 랜드로버: "land rover",
  tesla: "tesla", 테슬라: "tesla",
  jaguar: "jaguar", 재규어: "jaguar",
  lincoln: "lincoln", 링컨: "lincoln",
  cadillac: "cadillac", 캐딜락: "cadillac",
  peugeot: "peugeot", 푸조: "peugeot",
  maserati: "maserati", 마세라티: "maserati",
  bentley: "bentley", 벤틀리: "bentley",
  infiniti: "infiniti",
  chrysler: "chrysler", 크라이슬러: "chrysler",
  // Cyrillic spellings (Russian inquiries)
  хендай: "hyundai", хёндай: "hyundai", хундай: "hyundai", киа: "kia",
});

/**
 * Lot maker strings from the collector: the inquiry aliases plus spellings that are everyday words
 * in inquiries (지프차·지프형 = any 4x4, 인피니티 = an audio system) and so must not become a make filter.
 */
export const LOT_MAKE_ALIASES: Aliases = [...MAKE_ALIASES, ["jeep", "jeep"], ["지프", "jeep"], ["인피니티", "infiniti"]];

/**
 * Model names. listingModel canonicalises lot families with this table too, so a canonical must be what
 * the collector's family name (쏘렌토, 맥스크루즈, 체로키, 5시리즈, E클래스 …) maps to.
 */
const MODEL_NAMES: Aliases = pairs({
  sorento: "sorento", 쏘렌토: "sorento", "santa fe": "santa fe", santafe: "santa fe", 싼타페: "santa fe",
  tucson: "tucson", 투싼: "tucson", sportage: "sportage", 스포티지: "sportage",
  palisade: "palisade", 팰리세이드: "palisade", mohave: "mohave", 모하비: "mohave",
  carnival: "carnival", 카니발: "carnival", starex: "starex", 스타렉스: "starex", staria: "staria", 스타리아: "staria",
  porter: "porter", 포터: "porter", bongo: "bongo", 봉고: "bongo",
  grandeur: "grandeur", 그랜저: "grandeur", sonata: "sonata", 쏘나타: "sonata", 소나타: "sonata",
  avante: "avante", elantra: "avante", 아반떼: "avante", k5: "k5", k7: "k7", k8: "k8", k9: "k9", k3: "k3",
  morning: "morning", 모닝: "morning", picanto: "morning", ray: "ray", 레이: "ray", spark: "spark", 스파크: "spark",
  g70: "g70", g80: "g80", g90: "g90", gv70: "gv70", gv80: "gv80",
  qm6: "qm6", sm6: "sm6", xm3: "xm3", korando: "korando", 코란도: "korando", rexton: "rexton", 렉스턴: "rexton",
  tivoli: "tivoli", 티볼리: "tivoli", malibu: "malibu", 말리부: "malibu", trax: "trax", 트랙스: "trax",
  kona: "kona", 코나: "kona", venue: "venue", 베뉴: "venue", seltos: "seltos", 셀토스: "seltos", niro: "niro", 니로: "niro",
  ioniq: "ioniq", 아이오닉: "ioniq", ev6: "ev6",
  trailblazer: "trailblazer", 트레일블레이저: "trailblazer", grace: "grace", 그레이스: "grace",
  // Korean variant spellings, export names and common typos ('forte' English only: old 포르테 lots stay 포르테)
  그랜져: "grandeur", 소렌토: "sorento", 산타페: "santa fe", 펠리세이드: "palisade", 아반테: "avante",
  azera: "grandeur", sorrento: "sorento", tuscon: "tucson", ix35: "tucson", "santa-fe": "santa fe",
  optima: "k5", cerato: "k3", forte: "k3", cadenza: "k7", quoris: "k9", k900: "k9",
  // commercial
  h1: "starex", "h-1": "starex", i800: "starex", "grand starex": "starex", h100: "porter",
  k2500: "bongo", k2700: "bongo", k3000: "bongo",
  county: "county", 카운티: "county", solati: "solati", 쏠라티: "solati", mighty: "mighty", 마이티: "mighty",
  // glued digits as their own entries (the ASCII word boundary stays strict); Ioniq 5 / 6 are the ioniq family
  porter2: "porter", bongo3: "bongo", ioniq5: "ioniq", ioniq6: "ioniq", 아이오닉5: "ioniq", 아이오닉6: "ioniq",
  accent: "accent", 엑센트: "accent", i30: "i30", veracruz: "veracruz", 베라크루즈: "veracruz",
  maxcruz: "maxcruz", 맥스크루즈: "maxcruz", "grand santa fe": "maxcruz",
  // imports and KGM ('x5' is left out: the collector family is X시리즈, and "Sorento x5" is a quantity)
  torres: "torres", 토레스: "torres", tiguan: "tiguan", 티구안: "tiguan", explorer: "explorer", 익스플로러: "explorer",
  "5 series": "5 series", "5-series": "5 series", "5시리즈": "5 series", a6: "a6",
  cherokee: "cherokee", "grand cherokee": "cherokee", 체로키: "cherokee", "그랜드 체로키": "cherokee", 그랜드체로키: "cherokee",
  wrangler: "wrangler", 랭글러: "wrangler", renegade: "renegade", 레니게이드: "renegade", compass: "compass", 컴패스: "compass",
  // Cyrillic
  портер: "porter", бонго: "bongo", старекс: "starex", стария: "staria", соренто: "sorento",
});

/** Mercedes classes: every sibling family has its own canonical, so a substring never folds GLE클래스 into e-class. */
const MERCEDES_CLASSES = ["e", "s", "c", "gle", "glc", "gla", "cla", "cls"];

export const MODEL_ALIASES: Aliases = [
  ...MODEL_NAMES,
  ...MERCEDES_CLASSES.flatMap((c) => [`${c}클래스`, `${c}-클래스`, `${c}-class`, `${c} class`].map((a) => [a, `${c}-class`] as const)),
];

/**
 * Latin spellings of models that are also personal names ("Thanks, Ray", "Regards, Juan Torres", "God's
 * grace"): with the model a hard constraint they count only right after their make or right before a
 * year, a digit or EV ("Kia Ray", "Ray 2019", "Torres EVX"). The Korean spellings stay as they are.
 */
const NAME_MODELS: ReadonlyArray<readonly [string, string]> = [
  ["ray", "kia|기아"],
  ["grace", "hyundai|현대"],
  ["torres", String.raw`kgm|kg\s*mobility|ssang\s*yong|쌍용`],
];

/**
 * Everyday words that contain a model or transmission alias (그레이 → 레이, 굿모닝 → 모닝, 자동차 → 자동,
 * "auto auction" and "Ali Auto Trading" → auto), and the name-like models above outside their context:
 * regex sources on the lower-cased text, blanked before the model and transmission tables only. A closed
 * list - a new false positive needs a new entry.
 */
export const ALIAS_STOP_PHRASES: readonly string[] = [
  "그레이(?!스)", "디스플레이", "플레이", "레이더", "블레이드", "레이싱", "굿모닝", "자동차", "수동식", "전동식", "오토바이", "오토허브",
  "오토옥션", "오토벨", "오토마트",
  String.raw`good[\s-]*morning`, String.raw`(?:this|tomorrow|in\s+the|every|each|next|early|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\s+morning`,
  String.raw`spark\s*plugs?`, "x-ray", String.raw`auto\s+auctions?`, String.raw`auto\s+parts?`,
  // company names: "Ali Auto Trading LLC", "Auto Export Co.", "Kim Auto Ltd"
  String.raw`auto\s+(?:trad(?:e|es|ers?|ing)|exports?|exporters?|imports?|importers?|sales|dealers?|dealership|group|company|co\b|corp\w*|motors?|business|shop|mall|cent(?:er|re)|market|llc|ltd|inc\b|gmbh|services?)`,
  ...NAME_MODELS.map(
    ([name, make]) => String.raw`(?<!(?:${make})[\s-]*)(?<![a-z0-9])${name}(?![a-z0-9])(?![\s-]*(?:\d|evx?(?![a-z])))`,
  ),
];

/** 수소문 (asking around) contains 수소 (hydrogen): blanked before the fuel table only. */
export const FUEL_STOP_PHRASES: readonly string[] = ["수소문"];

export const BODY_ALIASES: Aliases = pairs({
  suv: "suv", 에스유브이: "suv", crossover: "suv",
  sedan: "sedan", 세단: "sedan", saloon: "sedan",
  van: "van", 밴: "van", 승합: "van", minivan: "van", mpv: "van",
  truck: "truck", 트럭: "truck", 화물: "truck", pickup: "truck", "pick-up": "truck",
  hatchback: "hatchback", 해치백: "hatchback",
  coupe: "coupe", 쿠페: "coupe",
});

export const FUEL_ALIASES: Aliases = pairs({
  diesel: "diesel", 디젤: "diesel", 경유: "diesel",
  gasoline: "gasoline", petrol: "gasoline", 가솔린: "gasoline", 휘발유: "gasoline",
  hybrid: "hybrid", 하이브리드: "hybrid",
  electric: "electric", ev: "electric", 전기: "electric", 전기차: "electric",
  lpg: "lpg", 엘피지: "lpg", lpi: "lpg",
  // lots read FU_PHEV as hybrid and FU_FCEV as hydrogen
  hev: "hybrid", phev: "hybrid", "plug-in": "hybrid", 플러그인: "hybrid", 하브: "hybrid",
  hydrogen: "hydrogen", 수소: "hydrogen", fcev: "hydrogen", lpe: "lpg",
  дизель: "diesel", турбодизель: "diesel", бензин: "gasoline", гибрид: "hybrid",
});

export const TRANS_ALIASES: Aliases = pairs({
  automatic: "auto", auto: "auto", 오토: "auto", 자동: "auto", "a/t": "auto",
  manual: "manual", 수동: "manual", 스틱: "manual", "m/t": "manual",
  механика: "manual", мкпп: "manual", автомат: "auto", акпп: "auto",
});

export const COUNTRY_ALIASES: Aliases = pairs({
  russia: "RU", 러시아: "RU", vladivostok: "RU", kazakhstan: "KZ", 카자흐스탄: "KZ", almaty: "KZ",
  kyrgyzstan: "KG", 키르기스스탄: "KG", bishkek: "KG", uzbekistan: "UZ", 우즈베키스탄: "UZ", tajikistan: "TJ",
  mongolia: "MN", 몽골: "MN", ulaanbaatar: "MN", georgia: "GE", 조지아: "GE", ukraine: "UA", 우크라이나: "UA",
  uae: "AE", dubai: "AE", 두바이: "AE", jordan: "JO", 요르단: "JO", egypt: "EG", 이집트: "EG",
  libya: "LY", 리비아: "LY", iraq: "IQ", 이라크: "IQ", syria: "SY", yemen: "YE",
  chile: "CL", 칠레: "CL", peru: "PE", 페루: "PE", paraguay: "PY", dominican: "DO", 도미니카: "DO",
  philippines: "PH", 필리핀: "PH", vietnam: "VN", 베트남: "VN", cambodia: "KH", 캄보디아: "KH",
  myanmar: "MM", 미얀마: "MM", nigeria: "NG", ghana: "GH", kenya: "KE", tanzania: "TZ",
  // Gulf, Africa, Latin America and their main ports ('chad' is left out - it is also a first name)
  saudi: "SA", "saudi arabia": "SA", ksa: "SA", dammam: "SA", jeddah: "SA",
  oman: "OM", kuwait: "KW", qatar: "QA", bahrain: "BH",
  senegal: "SN", cameroon: "CM", benin: "BJ", cotonou: "BJ", togo: "TG", uganda: "UG", sudan: "SD", algeria: "DZ",
  bolivia: "BO", ecuador: "EC", colombia: "CO", guatemala: "GT", honduras: "HN",
  aqaba: "JO", mombasa: "KE", iquique: "CL",
  // Tema and Lagos only as ports: in Spanish "tema" is a topic and "Los Lagos" a region of Chile
  "port of tema": "GH", "tema port": "GH", "cif tema": "GH", "to tema": "GH",
  "port of lagos": "NG", "lagos port": "NG", "cif lagos": "NG", "to lagos": "NG", "from lagos": "NG", "in lagos": "NG",
  казахстан: "KZ", алматы: "KZ", бишкек: "KG", ташкент: "UZ",
});
