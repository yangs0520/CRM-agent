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
});

/**
 * Lot maker strings from the collector: the inquiry aliases plus spellings that are everyday words
 * in inquiries (지프차·지프형 = any 4x4, 인피니티 = an audio system) and so must not become a make filter.
 */
export const LOT_MAKE_ALIASES: Aliases = [...MAKE_ALIASES, ["jeep", "jeep"], ["지프", "jeep"], ["인피니티", "infiniti"]];

export const MODEL_ALIASES: Aliases = pairs({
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
});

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
});

export const TRANS_ALIASES: Aliases = pairs({
  automatic: "auto", auto: "auto", 오토: "auto", 자동: "auto", "a/t": "auto",
  manual: "manual", 수동: "manual", 스틱: "manual", "m/t": "manual",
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
});
