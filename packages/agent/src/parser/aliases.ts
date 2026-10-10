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

/**
 * Mercedes classes: every sibling family has its own canonical, so a substring never folds GLE클래스 into
 * e-class or GLS클래스 into s-class (rules.ts also keeps an alias that starts with a Latin letter from
 * starting inside a word). "a class" with a space is left out: it is an English phrase.
 */
const MERCEDES_CLASSES = ["e", "s", "c", "gle", "glc", "gla", "cla", "cls", "a", "b", "g", "v", "sl", "slc", "slk", "cle", "clk", "glb", "gls", "gl", "ml"];

export const MODEL_ALIASES: Aliases = [
  ...MODEL_NAMES,
  ...MERCEDES_CLASSES.flatMap((c) =>
    [`${c}클래스`, `${c}-클래스`, `${c}-class`, ...(c === "a" ? [] : [`${c} class`])].map((a) => [a, `${c}-class`] as const),
  ),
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
  van: "van", 승합: "van", minivan: "van", mpv: "van", 미니밴: "van",
  truck: "truck", 트럭: "truck", 화물: "truck", pickup: "truck", "pick-up": "truck",
  // a cargo van (스타렉스 밴, Staria cargo van) is in the 화물 class on the lot's C codes (encoding-design §7.2):
  // Korean 밴 alone names the cargo version, 승합 / 미니밴 the passenger one
  밴: "truck", "cargo van": "truck", "panel van": "truck", фургон: "truck",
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

/**
 * Colour words -> codebook `color4` groups (encoding-design §6.1 with verify-encoding corrections). Never a
 * single-syllable hue (백만, 적은, 청소, 금액, 은 and 회사 hold one) and never 자주 ("often"): the -색 forms.
 * ASCII words match whole words only ("red" is not in "reduced"); Cyrillic adjectives keep their endings.
 * Finishes (펄, 진주, pearl) are not here: a finish next to a hue takes the hue, alone it is white.
 */
export const COLOR_ALIASES: Aliases = [
  ...["흰색", "하얀색", "하얀", "화이트", "백색", "순백색", "크림색", "아이보리", "white", "snow white", "ivory", "cream"].map((a) => [a, "CG_WHITE"] as const),
  ...["검정", "검정색", "검은색", "검은", "까만색", "까만", "블랙", "흑색", "black", "ebony"].map((a) => [a, "CG_BLACK"] as const),
  ...["은색", "실버", "회색", "진회색", "쥐색", "그레이", "그라파이트", "차콜", "티타늄", "건메탈", "silver", "grey", "gray", "graphite", "charcoal", "titanium", "gunmetal"].map(
    (a) => [a, "CG_GRAYSILVER"] as const,
  ),
  ...[
    "파랑", "파란색", "파란", "청색", "남색", "블루", "네이비", "하늘색", "빨강", "빨간색", "빨간", "레드", "적색", "와인색", "와인", "버건디", "자주색", "갈색", "밤색",
    "브라운", "베이지", "골드", "금색", "브론즈", "녹색", "초록", "초록색", "그린", "카키", "올리브", "노랑", "노란색", "옐로우", "주황", "주황색", "오렌지", "보라색", "퍼플",
    "blue", "navy", "red", "burgundy", "wine", "maroon", "brown", "beige", "gold", "bronze", "green", "khaki", "olive", "yellow", "orange", "purple",
  ].map((a) => [a, "CG_CHROMATIC"] as const),
  // Russian adjectives as whole words with their case endings (hard stems; синий is soft)
  ...(
    [
      ["бел", "CG_WHITE"], ["чёрн", "CG_BLACK"], ["черн", "CG_BLACK"], ["серебрист", "CG_GRAYSILVER"], ["сер", "CG_GRAYSILVER"], ["графитов", "CG_GRAYSILVER"],
      ["голуб", "CG_CHROMATIC"], ["красн", "CG_CHROMATIC"], ["бордов", "CG_CHROMATIC"], ["коричнев", "CG_CHROMATIC"], ["бежев", "CG_CHROMATIC"],
      ["зелён", "CG_CHROMATIC"], ["зелен", "CG_CHROMATIC"], ["жёлт", "CG_CHROMATIC"], ["желт", "CG_CHROMATIC"], ["оранжев", "CG_CHROMATIC"], ["фиолетов", "CG_CHROMATIC"],
    ] as const
  ).flatMap(([stem, group]) => ["ый", "ой", "ая", "ое", "ого", "ому", "ую", "ые", "ых", "ым"].map((e) => [stem + e, group] as const)),
  ...["синий", "синяя", "синее", "синего", "синюю", "синие", "синих"].map((a) => [a, "CG_CHROMATIC"] as const),
  ["серебро", "CG_GRAYSILVER"], ["графит", "CG_GRAYSILVER"],
];

/** Finish words: with a hue next to them the hue wins (오로라블랙펄 is black, 펄 블루 blue); alone they are white. */
export const COLOR_FINISHES: readonly string[] = ["진주색", "진주", "펄", "pearl", "перламутров"];

/**
 * Words that hold a colour word but name no colour (블랙박스, 블루투스, 블루링크 - also an option name -,
 * 블루핸즈, 레드캡, 그린카, the trim 블랙에디션, 같은색 / 짙은색 / 옅은색 / 밝은색 with 은색 inside, the model
 * 그레이스, 실버라도):
 * regex sources on the lower-cased text, blanked before the colour table only. A closed list.
 */
export const COLOR_STOP_PHRASES: readonly string[] = [
  String.raw`블랙\s*박스`, "블루투스", String.raw`블루\s*링크`, "블루핸즈", "레드캡", "그린카", String.raw`블랙\s*에디션`, "실버라도",
  String.raw`[같짙옅밝얕]은\s*색`, "그레이스", String.raw`black\s*box`, String.raw`black\s+edition`, "bluetooth", String.raw`blue\s*link`, "silverado", String.raw`green\s+card`,
];

/**
 * Option words -> requirement keys (encoding-design §6.2; the Korean words follow the codebook's
 * `option_block_layout` aliases, English and Russian added). Longer aliases win, so 파노라마 썬루프 is the
 * panorama and never also a plain sunroof.
 */
export const OPTION_ALIASES: Aliases = pairs({
  스마트키: "smart_key", "스마트 키": "smart_key", 버튼시동: "smart_key", "버튼 시동": "smart_key", 스타트버튼: "smart_key", "스타트 버튼": "smart_key", 키리스: "smart_key",
  "smart key": "smart_key", smartkey: "smart_key", "smart-key": "smart_key", keyless: "smart_key", "keyless entry": "smart_key", "keyless go": "smart_key",
  "push start": "smart_key", "push-start": "smart_key", "push button start": "smart_key", "push-button start": "smart_key", "start button": "smart_key",
  "смарт-ключ": "smart_key", "смарт-ключом": "smart_key", "смарт ключ": "smart_key", "смарт ключом": "smart_key", "бесключевой доступ": "smart_key",
  "кнопка старт": "smart_key", "кнопкой старт": "smart_key", "кнопка запуска": "smart_key", "кнопкой запуска": "smart_key",
  썬루프: "sunroof", 선루프: "sunroof", 썬룹: "sunroof", 선룹: "sunroof", 슬라이딩루프: "sunroof",
  sunroof: "sunroof", "sun roof": "sunroof", "sun-roof": "sunroof", moonroof: "sunroof", "moon roof": "sunroof",
  люк: "sunroof", люком: "sunroof", люка: "sunroof", люке: "sunroof",
  파노라마: "panorama", "파노라마 썬루프": "panorama", 파노라마썬루프: "panorama", "파노라마 선루프": "panorama", 파노라마선루프: "panorama", 파노라마루프: "panorama", 파노라믹: "panorama",
  "panoramic roof": "panorama", "panorama roof": "panorama", "pano roof": "panorama", "panoramic sunroof": "panorama", "panorama sunroof": "panorama", panoramic: "panorama", panorama: "panorama",
  панорама: "panorama", панорамой: "panorama", панораму: "panorama", панорамы: "panorama", "панорамная крыша": "panorama", "панорамной крышей": "panorama",
  "панорамный люк": "panorama", "панорамным люком": "panorama",
  네비: "navigation", 내비: "navigation", 네비게이션: "navigation", 내비게이션: "navigation", 순정네비: "navigation", 순정내비: "navigation", 매립네비: "navigation", 매립내비: "navigation",
  navigation: "navigation", navi: "navigation", nav: "navigation", "sat nav": "navigation", satnav: "navigation", gps: "navigation",
  навигация: "navigation", навигацией: "navigation", навигацию: "navigation", навигации: "navigation", навигатор: "navigation", навигатором: "navigation", навигатора: "navigation",
});

/** Codebook option codes of each requirement: the first is the code named (its impact weighs the O score). */
export const OPTION_CODES: Readonly<Record<string, readonly string[]>> = {
  smart_key: ["OP_SMART_KEY"],
  sunroof: ["OP_SUNROOF", "OP_PANORAMA"],
  panorama: ["OP_PANORAMA"],
  navigation: ["OP_NAVI"],
};
