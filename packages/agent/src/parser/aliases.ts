/** Alias tables of the rule-based parser (order decides ties - keep it). */
type Aliases = ReadonlyArray<readonly [string, string]>;

const pairs = (o: Record<string, string>): Aliases => Object.entries(o);
/** One canonical for many spellings. */
const all = (canon: string, ...spellings: string[]): Aliases => [canon, ...spellings].map((a) => [a, canon] as const);

export const MAKE_ALIASES: Aliases = pairs({
  hyundai: "hyundai", 현대: "hyundai",
  kia: "kia", 기아: "kia",
  genesis: "genesis", 제네시스: "genesis",
  renault: "renault", 르노: "renault", 르노삼성: "renault", samsung: "renault",
  chevrolet: "chevrolet", chevy: "chevrolet", 쉐보레: "chevrolet", daewoo: "chevrolet",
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
  // makes with few or no Korean auction lots: named, they still set a scope (no lot of theirs = nothing in scope)
  citroen: "citroen", citroën: "citroen", 시트로엥: "citroen", fiat: "fiat", 피아트: "fiat", hummer: "hummer", 허머: "hummer",
  polestar: "polestar", 폴스타: "polestar", mitsubishi: "mitsubishi", 미쓰비시: "mitsubishi", 미츠비시: "mitsubishi",
  mazda: "mazda", 마쯔다: "mazda", 마쓰다: "mazda", subaru: "subaru", 스바루: "subaru", suzuki: "suzuki", 스즈키: "suzuki",
  isuzu: "isuzu", 이스즈: "isuzu", dodge: "dodge", 닷지: "dodge", gmc: "gmc", acura: "acura",
  "alfa romeo": "alfa romeo", 알파로메오: "alfa romeo", ferrari: "ferrari", 페라리: "ferrari", lamborghini: "lamborghini", 람보르기니: "lamborghini",
  "rolls-royce": "rolls-royce", "rolls royce": "rolls-royce", 롤스로이스: "rolls-royce",
  // Cyrillic spellings (Russian inquiries)
  хендай: "hyundai", хёндай: "hyundai", хундай: "hyundai", киа: "kia",
});

/**
 * Lot maker strings from the collector: the inquiry aliases plus spellings that are everyday words
 * in inquiries (지프차·지프형 = any 4x4, 인피니티 = an audio system, 미니 = 미니밴) and so must not become a make filter.
 */
export const LOT_MAKE_ALIASES: Aliases = [...MAKE_ALIASES, ["jeep", "jeep"], ["지프", "jeep"], ["인피니티", "infiniti"], ["mini", "mini"], ["미니", "mini"]];

/**
 * Model names. listingModel canonicalises lot families with this table too, so a canonical must be what
 * the collector's family name (쏘렌토, 맥스크루즈, 체로키, 5시리즈, E클래스, X시리즈 …) maps to: Korean family
 * spellings as the lots carry them, English and export names, common codes. Names that are also everyday
 * words or personal names are in CONTEXT_MODELS too (the parser reads them only in context).
 */
const MODEL_NAMES: Aliases = [
  ...pairs({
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
    // Korean variant spellings, export names and common typos ('forte' English is the export K3; the old Korean 포르테 is 'forte td')
    그랜져: "grandeur", 소렌토: "sorento", 산타페: "santa fe", 펠리세이드: "palisade", 아반테: "avante",
    azera: "grandeur", sorrento: "sorento", tuscon: "tucson", ix35: "tucson", "santa-fe": "santa fe",
    optima: "k5", cerato: "k3", forte: "k3", cadenza: "k7", quoris: "k9", k900: "k9",
    "k-3": "k3", "k-5": "k5", "k-7": "k7", "k-8": "k8", "k-9": "k9",
    // commercial
    h1: "starex", "h-1": "starex", i800: "starex", "grand starex": "starex", h100: "porter",
    k2500: "bongo", k2700: "bongo", k3000: "bongo",
    county: "county", 카운티: "county", solati: "solati", 쏠라티: "solati", mighty: "mighty", 마이티: "mighty",
    // glued digits as their own entries (the ASCII word boundary stays strict)
    porter2: "porter", bongo3: "bongo",
    accent: "accent", 엑센트: "accent", i30: "i30", veracruz: "veracruz", 베라크루즈: "veracruz", "베라 크루즈": "veracruz",
    maxcruz: "maxcruz", 맥스크루즈: "maxcruz", "맥스 크루즈": "maxcruz", "grand santa fe": "maxcruz", "그랜드 싼타페": "maxcruz",
    torres: "torres", 토레스: "torres", tiguan: "tiguan", 티구안: "tiguan", explorer: "explorer", 익스플로러: "explorer",
    cherokee: "cherokee", 체로키: "cherokee",
    wrangler: "wrangler", 랭글러: "wrangler", renegade: "renegade", 레니게이드: "renegade", compass: "compass", 컴패스: "compass",
    // Cyrillic
    портер: "porter", бонго: "bongo", старекс: "starex", стария: "staria", соренто: "sorento",
  }),
  // Hyundai, Genesis, Kia (the Hyundai-badged Genesis sedan of 2008-2016 is 'genesis sedan', the collector's 현대 제네시스;
  // the Genesis Coupe is a model of its own)
  ...all("ioniq 5", "ioniq5", "아이오닉 5", "아이오닉5"), ...all("ioniq 6", "ioniq6", "아이오닉 6", "아이오닉6"), ...all("ioniq 9", "ioniq9", "아이오닉 9", "아이오닉9"),
  ...all("casper", "캐스퍼"), ...all("nexo", "넥쏘", "넥소"), ...all("equus", "에쿠스"), ...all("veloster", "벨로스터"), ...all("i40"), ...all("aslan", "아슬란"),
  ...all("terracan", "테라칸"), ...all("eq900", "eq 900"), ...all("gv60"),
  ...all("genesis sedan", "genesis dh", "genesis bh", "제네시스 dh", "제네시스dh", "제네시스 bh", "제네시스bh", "hyundai genesis", "현대 제네시스", "현대제네시스"),
  ...all("genesis coupe", "hyundai genesis coupe", "제네시스 쿠페", "제네시스쿠페", "현대 제네시스 쿠페", "현대 제네시스쿠페"),
  ...all("stinger", "스팅어"), ...all("stonic", "스토닉"), ...all("soul", "쏘울", "소울"), ...all("carens", "카렌스", "rondo"), ...all("opirus", "오피러스"),
  ...all("lotze", "로체"), ...all("pride", "프라이드", "rio"), ...all("forte td", "포르테", "포르테 쿱"), ...all("ev3"), ...all("ev4"), ...all("ev5"), ...all("ev9"),
  ["sedona", "carnival"], ["borrego", "mohave"],
  // KGM: the pickups and the van filed under an SUV's name are models of their own
  ...all("rexton sports", "rexton sport", "렉스턴 스포츠", "렉스턴스포츠"),
  ...all("rexton sports khan", "rexton khan", "렉스턴 스포츠 칸", "렉스턴 스포츠칸", "렉스턴스포츠칸", "렉스턴 칸", "렉스턴칸"),
  ...all("korando sports", "코란도 스포츠", "코란도스포츠"), ...all("korando turismo", "코란도 투리스모", "코란도투리스모"),
  ...all("tivoli air", "티볼리 에어", "티볼리에어", "tivoli xlv"), ...all("actyon", "액티언"), ...all("actyon sports", "액티언 스포츠", "액티언스포츠"),
  ...all("kyron", "카이런"), ...all("musso", "무쏘"), ...all("musso sports", "무쏘 스포츠", "무쏘스포츠"), ...all("chairman", "체어맨"), ...all("rodius", "로디우스"),
  // Renault (export names of the Korean models), Chevrolet and Daewoo
  ...all("qm3", "captur"), ...all("qm5"), ...all("sm3", "fluence"), ...all("sm5"), ...all("sm7"), ["arkana", "xm3"], ["koleos", "qm6"], ["talisman", "sm6"],
  ...all("captiva", "캡티바"), ...all("cruze", "크루즈"), ...all("impala", "임팔라"), ...all("equinox", "이쿼녹스"), ...all("orlando", "올란도"),
  ...all("colorado", "콜로라도"), ...all("express van", "익스프레스 밴", "익스프레스밴"), ...all("labo", "라보"), ...all("damas", "다마스"), ...all("matiz", "마티즈"),
  ...all("lacetti", "라세티"), ...all("winstorm", "윈스톰"), ...all("aveo", "아베오"), ...all("traverse", "트래버스"), ...all("tahoe", "타호"),
  // BMW: N시리즈, the X / M / i families and the Gran Turismo
  ...[1, 2, 3, 4, 5, 6, 7, 8].flatMap((n) => all(`${n} series`, `${n}-series`, `${n}series`, `${n}시리즈`)),
  ...all("x series", "x-series", "x시리즈"), ...all("m series", "m시리즈"), ...all("i series", "i시리즈"), ...all("z4"),
  ...["x1", "x2", "x3", "x4", "x5", "x6", "x7", "m2", "m3", "m4", "m5", "m6", "m8", "x3m", "x4m", "x5m", "x6m", "i3", "i4", "i5", "i7", "i8", "ix", "ix1", "ix3"].flatMap((m) => all(m)),
  ...all("gran turismo", "그란투리스모", "그란투리스모(gt)"),
  ...[3, 5, 6].flatMap((n) => all(`${n} series gt`, `${n}-series gt`, `${n}시리즈 gt`, `${n} gt`, `${n}gt`, `그란투리스모 ${n}시리즈`, `그란투리스모(gt) ${n}시리즈`, `gran turismo ${n} series`)),
  // Audi ('a6' alone was the first)
  ...["a1", "a3", "a4", "a5", "a6", "a7", "a8", "q2", "q3", "q4", "q5", "q7", "q8", "s3", "s4", "s5", "s6", "s7", "s8", "rs3", "rs4", "rs5", "rs6", "rs7", "sq5", "sq7", "sq8", "tt", "r8"].flatMap((m) => all(m)),
  ...all("e-tron", "etron", "e-트론", "이트론"), ...all("q4 e-tron", "q4 etron", "q4 e-트론"), ...all("q8 e-tron", "q8 etron", "q8 e-트론"), ...all("e-tron gt", "e-트론 gt"),
  // Lexus
  ...["es", "is", "ls", "gs", "nx", "rx", "ux", "lx", "ct", "rc", "lc", "lm"].flatMap((m) => all(m)),
  // Toyota, Honda, Nissan, Mitsubishi
  ...all("camry", "캠리"), ...all("rav4", "라브4", "라브 4", "rav 4"), ...all("avalon", "아발론"), ...all("sienna", "시에나"), ...all("prius", "프리우스"),
  ...all("corolla", "코롤라"), ...all("land cruiser", "landcruiser", "랜드크루저", "랜드 크루저"), ...all("land cruiser prado", "prado", "프라도", "랜드크루저 프라도"),
  ...all("hilux", "하이럭스"), ...all("alphard", "알파드"), ...all("highlander", "하이랜더"),
  ...all("accord", "어코드"), ...all("civic", "시빅"), ...all("cr-v", "crv", "씨알브이"), ...all("hr-v", "hrv"), ...all("odyssey", "오딧세이", "오디세이"),
  ...all("juke", "쥬크"), ...all("altima", "알티마"), ...all("qashqai", "캐시카이"), ...all("x-trail", "엑스트레일"), ...all("murano", "무라노"),
  ...all("pathfinder", "패스파인더"), ...all("navara", "나바라"), ...all("maxima", "맥시마"), ...all("patrol", "패트롤"),
  ...all("l200", "l-200", "triton", "트라이톤"), ...all("pajero", "파제로"), ...all("pajero sport", "파제로 스포츠"), ...all("outlander", "아웃랜더"), ...all("lancer", "랜서"),
  // Volkswagen, Volvo, Land Rover, Porsche, MINI
  ...all("golf", "골프"), ...all("polo", "폴로"), ...all("jetta", "제타"), ...all("passat", "파사트"), ...all("cc"), ...all("arteon", "아테온"), ...all("touareg", "투아렉"),
  ...all("t-roc", "티록"), ...all("id.4", "id4"), ...all("beetle", "비틀"), ...all("scirocco", "시로코"),
  ...["s60", "s80", "s90", "v60", "v90", "xc40", "xc60", "xc90", "c40"].flatMap((m) => all(m)),
  ...all("discovery", "디스커버리"), ...all("discovery sport", "디스커버리 스포츠"), ...all("range rover", "레인지로버", "레인지 로버"),
  ...all("range rover sport", "레인지로버 스포츠"), ...all("range rover evoque", "evoque", "레인지로버 이보크", "이보크"), ...all("range rover velar", "velar", "레인지로버 벨라"),
  ...all("freelander", "프리랜더"), ...all("defender", "디펜더"),
  ...all("cayenne", "카이엔"), ...all("panamera", "파나메라"), ...all("macan", "마칸"), ...all("taycan", "타이칸"), ...all("boxster", "박스터"), ...all("911"),
  ...all("cooper", "쿠퍼"), ...all("cooper convertible", "쿠퍼 컨버터블", "mini convertible"), ...all("countryman", "컨트리맨"), ...all("clubman", "클럽맨"),
  // Ford, Lincoln, Cadillac, Jaguar, Peugeot, Citroën, Hummer, Polestar, Fiat, Maserati, Bentley, Tesla
  ...all("mustang", "머스탱"), ...all("ranger", "레인저"), ...all("expedition", "익스페디션"), ...all("focus", "포커스"), ...all("kuga", "쿠가"), ...all("mondeo", "몬데오"),
  ...all("taurus", "토러스"), ...all("f-150", "f150"), ...all("mkx"), ...all("mkz"), ...all("mkc"), ...all("aviator", "에비에이터"), ...all("nautilus", "노틸러스"),
  ...all("corsair", "코세어"), ...["xt4", "xt5", "xt6", "ct4", "ct5", "ct6"].flatMap((m) => all(m)), ...all("escalade", "에스컬레이드"),
  ...all("xf"), ...all("xj"), ...all("xe"), ...all("f-pace", "f페이스"), ...all("e-pace", "e페이스"), ...all("f-type", "f타입"),
  ...["208", "308", "508", "3008", "5008"].flatMap((m) => all(m)), ...all("c4", "c4 picasso", "c4 피카소", "c4 spacetourer", "c4 스페이스투어러"), ...all("h2"), ...all("h3"),
  ...all("polestar 2", "폴스타 2", "폴스타2"), ...all("500"), ...all("levante", "르반떼"), ...all("ghibli", "기블리"), ...all("quattroporte", "콰트로포르테"),
  ...all("bentayga", "벤테이가"), ...all("flying spur", "플라잉스퍼", "플라잉 스퍼"), ...all("continental gt", "컨티넨탈 gt"), ...all("gladiator", "글래디에이터"),
  ...all("model 3", "모델 3", "모델3"), ...all("model y", "모델 y", "모델y"), ...all("model s", "모델 s", "모델s"), ...all("model x", "모델 x", "모델x"),
  ...all("grand cherokee", "그랜드 체로키", "그랜드체로키"),
];

/**
 * Mercedes classes: every sibling family has its own canonical, so a substring never folds GLE클래스 into
 * e-class or GLS클래스 into s-class (rules.ts also keeps an alias that starts with a Latin letter from
 * starting inside a word). "a class" with a space is left out: it is an English phrase. Bare names
 * ("Benz GLC") are aliases of their class too; the single letters only with a class word or a number
 * (MODEL_CODES), and GLS / GL / SL / ML / CLE - a GLS is also an old Hyundai trim - only in context.
 */
const MERCEDES_CLASSES = ["e", "s", "c", "gle", "glc", "gla", "cla", "cls", "a", "b", "g", "v", "sl", "slc", "slk", "cle", "clk", "glb", "gls", "gl", "ml", "glk"];

export const MODEL_ALIASES: Aliases = [
  ...MODEL_NAMES,
  ...MERCEDES_CLASSES.flatMap((c) =>
    [`${c}클래스`, `${c}-클래스`, `${c}-class`, ...(c === "a" ? [] : [`${c} class`]), ...(c.length > 1 ? [c] : [])].map((a) => [a, `${c}-class`] as const),
  ),
];

/**
 * Separators and in-between tokens of a context chain: numbers and codes ("ES 300h or RX"), joiners, series
 * words. Each token reads one way only (a name a token already matches stays out of a chain's own list), so a
 * chain never backtracks through the ways to split a run of codes; and a chain is at most CHAIN_MAX tokens of
 * bounded length, so checking one name looks back a bounded way - a long run of codes without the make costs
 * linear time, not quadratic.
 */
const CHAIN_SEP = String.raw`[\s,/&+-]`;
const CHAIN_TOKEN = String.raw`\p{L}{0,12}\d[\p{L}\p{N}.]{0,12}|or|and|및|또는|이나|или|new|신형|series|class|시리즈|클래스`;
const CHAIN_MAX = 8;
/** A make, then up to CHAIN_MAX tokens (`tokens`: an alternation), each after its separators. */
const chainAfter = (make: string, tokens: string): string => String.raw`(?:${make})(?:${CHAIN_SEP}{1,8}(?:${tokens})){0,${CHAIN_MAX}}${CHAIN_SEP}{0,8}`;

/**
 * Model codes that name a family, read by the parser after the alias table, in this order (regex sources on
 * the lower-cased text, the canonical from the match): Mercedes class codes (C200, E220d, S-350, GLC300,
 * GLE 450, E 220d; a spaced code without an engine letter or a two-digit one only after a Mercedes make and a
 * chain of its class names, codes and joiners: "Benz E 300", "Mercedes C63", "Benz E 300 or C 250" - never a
 * later "a 10 year old car"), Lexus codes (ES300h, RX350), BMW series codes (118d, 320i, 520d, 740Li, M340i; a
 * bare number right after BMW) and BMW X with a drive or engine ("X5 xDrive30d", "X3 20d"). A number that is an
 * amount, a distance, a count or a term ("150 тыс км", "120 days") is never a code.
 */
const NOT_AMOUNT = String.raw`(?![\s-]*(?:%|만|천|억|원|달러|km|kms|키로|킬로|miles?|k(?![a-z])|usd|eur|krw|won|\$|€|₩|대|units?|cars?|pcs|seats?|seater|인승|cc|hp|ps|kw|kg|` +
  String.raw`тыс|млн|thousand|million|mil(?![a-z])|ألف|days?|pieces?|percent|ft|feet|foot|dollars?|(?:years?|yrs?)[\s-]*old))`;
const MERCEDES_MAKE = String.raw`mercedes|benz|벤츠|메르세데스`;
/** A Mercedes make and what may sit between it and a spaced code: class names (letters only), codes, joiners. */
const MERCEDES_CHAIN = chainAfter(MERCEDES_MAKE, String.raw`${CHAIN_TOKEN}|${MERCEDES_CLASSES.join("|")}|amg`);
export const MODEL_CODES: ReadonlyArray<readonly [string, (m: RegExpExecArray) => string]> = [
  [String.raw`(?<![a-z0-9])(gle|glc|gla|glb|gls|glk|cla|cls|clk|cle|slk|slc|sl|ml|gl)[\s-]?\d{2,3}(?:d|e|h|l|cdi|bluetec|amg)?(?![a-z0-9])${NOT_AMOUNT}`, (m) => `${m[1]}-class`],
  [String.raw`(?<![a-z0-9])([abcegsv])(?:-?[1-6]\d{2}(?:d|e|h|l|cdi|bluetec|amg)?|\s[1-6]\d{2}(?:d|e|h|cdi|bluetec|amg))(?![a-z0-9])${NOT_AMOUNT}`, (m) => `${m[1]}-class`],
  [String.raw`(?<=${MERCEDES_CHAIN})(?<![a-z0-9])([abcegsv])[\s-]?\d{2,3}(?:d|e|h|l|s|cdi|bluetec|amg)?(?![a-z0-9])${NOT_AMOUNT}`, (m) => `${m[1]}-class`],
  [String.raw`(?<![a-z0-9])(es|is|ls|gs|nx|rx|ux|lx|ct|rc|lc|lm)\d{3}(?:h|l|t|f|hl|d)?(?![a-z0-9])`, (m) => m[1]!],
  // a BMW code is never the number of a spaced Mercedes code ("E 220d")
  [String.raw`(?<![a-z0-9])(?<!(?<![a-z0-9])[abcegsv][\s-])m?([1-8])\d{2}(?:d|i|e|li|ld|xd|xi|ci|is|td|sd)(?![a-z0-9])`, (m) => `${m[1]} series`],
  [String.raw`(?<=(?:bmw|비엠더블유|비엠)[\s-]*)([1-8])\d{2}(?![\d.,])${NOT_AMOUNT}`, (m) => `${m[1]} series`],
  [String.raw`(?<![a-z0-9])x([1-7])(?=[\s-]*(?:[xs]drive|m?\d{2}[di](?![a-z0-9])))`, (m) => `x${m[1]}`],
];

/**
 * Model hierarchy: a child model -> the broader family the collector may file it under (X시리즈 holds the
 * X5, 체로키 the Grand Cherokee, 렉스턴 the Rexton Sports) and whether naming that family alone covers the
 * child. Lot side: a lot of the family takes the child its generation or trim names (listingModel). Inquiry
 * side: a family name covers its covered children only when the buyer names none of its children
 * ("아이오닉" = every Ioniq, "아이오닉 5" = the Ioniq 5 only, "X시리즈" = X1-X7). A child of another class or
 * name is never covered: "Rexton" is the SUV (Rexton Sports is a pickup), "Korando" the SUV, "Cherokee" not
 * the Grand Cherokee, "Range Rover" not the Sport / Evoque / Velar, "Discovery" not the Discovery Sport.
 */
export const MODEL_TREE: Readonly<Record<string, { family: string; covered: boolean }>> = {
  ...Object.fromEntries(["ioniq 5", "ioniq 6", "ioniq 9"].map((c) => [c, { family: "ioniq", covered: true }])),
  "grand cherokee": { family: "cherokee", covered: false },
  "rexton sports": { family: "rexton", covered: false },
  "rexton sports khan": { family: "rexton sports", covered: true },
  "korando sports": { family: "korando", covered: false },
  "korando turismo": { family: "korando", covered: false },
  "tivoli air": { family: "tivoli", covered: true },
  "actyon sports": { family: "actyon", covered: false },
  "musso sports": { family: "musso", covered: false },
  ...Object.fromEntries(["x1", "x2", "x3", "x4", "x5", "x6", "x7"].map((c) => [c, { family: "x series", covered: true }])),
  ...Object.fromEntries(["m2", "m3", "m4", "m5", "m6", "m8", "x3m", "x4m", "x5m", "x6m"].map((c) => [c, { family: "m series", covered: true }])),
  ...Object.fromEntries(["i3", "i4", "i5", "i7", "i8", "ix", "ix1", "ix3"].map((c) => [c, { family: "i series", covered: true }])),
  ...Object.fromEntries(["3 series gt", "5 series gt", "6 series gt"].map((c) => [c, { family: "gran turismo", covered: true }])),
  ...Object.fromEntries(["range rover sport", "range rover evoque", "range rover velar"].map((c) => [c, { family: "range rover", covered: false }])),
  "discovery sport": { family: "discovery", covered: false },
  "land cruiser prado": { family: "land cruiser", covered: false },
  "pajero sport": { family: "pajero", covered: false },
  "cooper convertible": { family: "cooper", covered: false },
  maxcruz: { family: "santa fe", covered: false },
};

/** Collector family names that are only a model on a lot: the Hyundai-badged 제네시스 (inquiries say 제네시스 for the make). */
export const LOT_FAMILIES: Readonly<Record<string, string>> = { 제네시스: "genesis sedan" };

/** A year, a digit or EV right after a name-like model: "Ray 2019", "Torres EVX". */
const DIGIT_OR_EV = String.raw`[\s-]*(?:\d|evx?(?![a-z]))`;

/**
 * Model names that are also personal names or everyday words ("Thanks, Ray", "Regards, Juan Torres", "God's
 * grace", "A1 condition", "delivery in Q3", "payment by LC", "a golf bag", "2000 cc", "5 m3", "Model 3 units",
 * Vietnamese "xe" = car, "Livraison à Damas", "Stinger 3.3 GT"):
 * with the model a hard constraint the parser reads them only right after their make - the same make's names,
 * numbers and joiners may sit between ("Lexus ES 300h or RX", "BMW X5, X6") - or right before what makes them
 * a model name (`after`: a year or digit, EV, xDrive, a model number …). Lots and structured parser names
 * resolve them plainly; Korean spellings that are no everyday word stay plain too.
 */
const CONTEXT_MODELS: ReadonlyArray<{ names: readonly string[]; make: string; after?: string }> = [
  { names: ["ray"], make: "kia|기아", after: DIGIT_OR_EV },
  { names: ["grace"], make: "hyundai|현대", after: DIGIT_OR_EV },
  { names: ["torres"], make: String.raw`kgm|kg\s*mobility|ssang\s*yong|쌍용`, after: DIGIT_OR_EV },
  { names: ["casper", "aslan"], make: "hyundai|현대", after: DIGIT_OR_EV },
  { names: ["soul", "pride", "rio", "소울", "프라이드"], make: "kia|기아", after: DIGIT_OR_EV },
  { names: ["chairman"], make: String.raw`kgm|kg\s*mobility|ssang\s*yong|쌍용`, after: String.raw`[\s-]*\d` },
  { names: ["orlando", "colorado", "traverse", "tahoe"], make: String.raw`chevrolet|chevy|쉐보레`, after: String.raw`[\s-]*\d` },
  { names: ["damas", "matiz"], make: String.raw`chevrolet|chevy|쉐보레|daewoo|대우`, after: String.raw`[\s-]*\d` },
  { names: ["3 gt", "3gt", "5 gt", "5gt", "6 gt", "6gt"], make: "bmw|비엠더블유|비엠" },
  { names: ["x1", "x2", "x3", "x4", "x5", "x6", "x7", "m2", "m3", "m4", "m5", "m6", "m8", "i3", "i4", "i5", "i7", "i8", "ix", "ix1", "ix3"], make: "bmw|비엠더블유|비엠", after: String.raw`[\s-]*(?:[xs]drive|m?\d{2}[di](?![a-z0-9])|competition|컴페티션)` },
  { names: ["gls", "gl", "sl", "ml", "cle"], make: MERCEDES_MAKE, after: String.raw`[\s-]?\d{2,3}(?!\d)|[\s-]*(?:class|클래스)` },
  { names: ["a1", "q2", "q3", "q4"], make: "audi|아우디", after: String.raw`[\s-]*(?:e-?tron|e-트론|tfsi|tdi|quattro|콰트로|sportback|\d{2}[\s-]*(?:tfsi|tdi))` },
  { names: ["tt", "r8"], make: "audi|아우디", after: String.raw`[\s-]*(?:rs|coupe|roadster|spyder|v8|v10)(?![a-z])` },
  { names: ["es", "is", "ls", "gs", "nx", "rx", "ux", "lx", "ct", "rc", "lc", "lm"], make: "lexus|렉서스", after: String.raw`[\s-]?\d{3}(?!\d|[.,]\d)${NOT_AMOUNT}` },
  { names: ["avalon", "sienna"], make: "toyota|토요타|도요타", after: String.raw`[\s-]*(?:\d|hybrid|하이브리드)` },
  { names: ["accord", "civic", "odyssey"], make: "honda|혼다", after: String.raw`[\s-]*(?:\d|hybrid|하이브리드|type)` },
  { names: ["patrol"], make: "nissan|닛산", after: String.raw`[\s-]*\d` },
  { names: ["golf", "polo", "골프", "폴로"], make: String.raw`volkswagen|vw|폭스바겐|폭스`, after: String.raw`[\s-]*(?:\d|gti|gtd|gte|tdi|tsi|r(?![a-z])|variant)` },
  { names: ["cc", "beetle", "비틀"], make: String.raw`volkswagen|vw|폭스바겐|폭스`, after: String.raw`[\s-]*(?:19|20)\d{2}` },
  { names: ["discovery"], make: String.raw`land[\s-]*rover|랜드로버`, after: String.raw`[\s-]*(?:\d|sport)` },
  { names: ["defender"], make: String.raw`land[\s-]*rover|랜드로버`, after: String.raw`[\s-]*(?:90|110|130)(?!\d)` },
  { names: ["911"], make: "porsche|포르쉐", after: String.raw`[\s-]*(?:carrera|turbo|targa|gt3|카레라)` },
  { names: ["cooper"], make: "mini|미니", after: String.raw`[\s-]*(?:s|se|d|jcw|works|countryman|convertible|clubman|hatch)(?![a-z])` },
  { names: ["ranger", "expedition", "focus", "레인저", "포커스"], make: "ford|포드", after: String.raw`[\s-]*\d` },
  { names: ["aviator", "nautilus", "corsair"], make: "lincoln|링컨", after: String.raw`[\s-]*\d` },
  { names: ["208", "308", "508", "3008", "5008"], make: "peugeot|푸조" },
  { names: ["xe", "xf", "xj"], make: "jaguar|재규어" },
  { names: ["c4"], make: String.raw`citro[eë]n|시트로엥`, after: String.raw`[\s-]*(?:picasso|피카소|spacetourer|스페이스투어러)` },
  { names: ["h2", "h3"], make: "hummer|허머" },
  { names: ["500"], make: "fiat|피아트" },
  { names: ["gladiator"], make: "jeep|지프" },
  { names: ["model 3", "model y", "model s", "model x", "모델 3", "모델3", "모델 y", "모델y", "모델 s", "모델s", "모델 x", "모델x"], make: "tesla|테슬라" },
];

const asciiName = (n: string): boolean => /^[\x00-\x7f]*$/.test(n);
const namePattern = (n: string): string => {
  const e = n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return asciiName(n) ? String.raw`(?<![a-z0-9])${e}(?![a-z0-9])` : e;
};

/**
 * A context model outside its context: blanked before the model table. Each name of an entry counts after
 * the entry's make and a chain of its names, numbers and joiners, or before its `after`.
 */
const CHAIN_TOKEN_RE = new RegExp(String.raw`^(?:${CHAIN_TOKEN})$`, "u");
const contextStopPhrase = ({ names, make, after }: (typeof CONTEXT_MODELS)[number]): string => {
  // a name a chain token already reads (x5, q3, 208, 모델3) stays out of the list: with two ways to read each
  // one, a run of them without the make backtracks through every split
  const list = names.filter((n) => !CHAIN_TOKEN_RE.test(n)).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") || "(?!)";
  const name = names.map(namePattern).join("|");
  // the name first: the chain is looked for only where one starts
  return String.raw`(?=${name})(?<!${chainAfter(make, `${list}|${CHAIN_TOKEN}`)})(?:${name})${after ? `(?!${after})` : ""}`;
};

/**
 * Everyday words that contain a model or transmission alias (그레이 → 레이, 굿모닝 → 모닝, 자동차 → 자동,
 * 크루즈 컨트롤 / 오토크루즈 → 크루즈, 콜라보 / 골라보고 → 라보, 프리랜서 → 랜서, "1600 cc" → CC, "auto auction" and
 * "Ali Auto Trading" → auto), and the context models above outside their context: regex sources on the
 * lower-cased text, blanked before the model and transmission tables only. A closed list - a new false
 * positive needs a new entry.
 */
export const ALIAS_STOP_PHRASES: readonly string[] = [
  "그레이(?!스)", "디스플레이", "플레이", "레이더", "블레이드", "레이싱", "굿모닝", "자동차", "수동식", "전동식", "오토바이", "오토허브",
  "오토옥션", "오토벨", "오토마트", "콜라보", String.raw`[골몰놀]라\s*보`, "바라보", "프리랜서",
  String.raw`(?:스마트|어댑티브|정속|오토)?\s*크루즈\s*(?:컨트롤|콘트롤|기능|옵션|여행|선|배|투어)`, String.raw`(?:스마트|어댑티브|오토)\s*크루즈`,
  // an engine size, never the VW CC: "1600 cc 2015"
  String.raw`(?<=\d\s*)cc(?![a-z0-9])`,
  String.raw`good[\s-]*morning`, String.raw`(?:this|tomorrow|in\s+the|every|each|next|early|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\s+morning`,
  String.raw`spark\s*plugs?`, "x-ray", String.raw`auto\s+auctions?`, String.raw`auto\s+parts?`, String.raw`a4\s*(?:size|paper|용지|사이즈)`,
  // company names: "Ali Auto Trading LLC", "Auto Export Co.", "Kim Auto Ltd"
  String.raw`auto\s+(?:trad(?:e|es|ers?|ing)|exports?|exporters?|imports?|importers?|sales|dealers?|dealership|group|company|co\b|corp\w*|motors?|business|shop|mall|cent(?:er|re)|market|llc|ltd|inc\b|gmbh|services?)`,
  // "Hyundai Genesis G80": the G80 of the Genesis make, not the Hyundai-badged Genesis sedan
  String.raw`(?:hyundai|현대)\s*(?:genesis|제네시스)(?=\s*(?:g\s?\d|gv\s?\d|eq\s?9))`,
  ...CONTEXT_MODELS.map(contextStopPhrase),
];

/** 수소문 (asking around) contains 수소 (hydrogen): blanked before the fuel table only. */
export const FUEL_STOP_PHRASES: readonly string[] = ["수소문"];

/**
 * Hyundai group companies other than the car maker (현대글로비스 - an auction house -, 현대캐피탈, Hyundai Card …)
 * and 현대 = modern (현대적인, 현대식, 현대화 - not 현대화물): no make. Blanked before the make table only, so
 * "현대글로비스 경매 쏘렌토" keeps the Kia Sorento in scope. Words that also follow the car make ("heavy truck",
 * 해상 운송 = by sea) are left out.
 */
export const MAKE_STOP_PHRASES: readonly string[] = [
  String.raw`(?:현대|hyundai)[\s-]*(?:글로비스|모비스|캐피탈|카드|건설|중공업|백화점|제철|로템|위아|트랜시스|오일뱅크|glovis|mobis|capital|card|rotem|wia|transys)(?![a-z])`,
  "현대(?:적(?!재)|식|화(?!물))",
];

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
