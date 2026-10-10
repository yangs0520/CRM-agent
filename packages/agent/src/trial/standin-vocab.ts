/**
 * The alias tables of the stand-in T, frozen with STANDIN_FINGERPRINT (crm-trial-standin-t/3): the stand-in
 * gives each canonical name its own bucket and drops alias spellings from its word tokens, so every alias
 * added to the parser (parser/aliases.ts) would move every trial rank - and the trial score threshold is
 * keyed on this fingerprint. A new vocabulary goes with a new fingerprint. Fuel, body and transmission
 * tables are the parser's (unchanged since /3).
 */
type Aliases = ReadonlyArray<readonly [string, string]>;

export const STANDIN_MODEL_ALIASES: Aliases = Object.entries({
  sorento: "sorento", 쏘렌토: "sorento", "santa fe": "santa fe", santafe: "santa fe", 싼타페: "santa fe", tucson: "tucson", 투싼: "tucson",
  sportage: "sportage", 스포티지: "sportage", palisade: "palisade", 팰리세이드: "palisade", mohave: "mohave", 모하비: "mohave", carnival: "carnival",
  카니발: "carnival", starex: "starex", 스타렉스: "starex", staria: "staria", 스타리아: "staria", porter: "porter", 포터: "porter", bongo: "bongo", 봉고: "bongo",
  grandeur: "grandeur", 그랜저: "grandeur", sonata: "sonata", 쏘나타: "sonata", 소나타: "sonata", avante: "avante", elantra: "avante", 아반떼: "avante",
  k5: "k5", k7: "k7", k8: "k8", k9: "k9", k3: "k3", morning: "morning", 모닝: "morning", picanto: "morning", ray: "ray", 레이: "ray", spark: "spark",
  스파크: "spark", g70: "g70", g80: "g80", g90: "g90", gv70: "gv70", gv80: "gv80", qm6: "qm6", sm6: "sm6", xm3: "xm3", korando: "korando",
  코란도: "korando", rexton: "rexton", 렉스턴: "rexton", tivoli: "tivoli", 티볼리: "tivoli", malibu: "malibu", 말리부: "malibu", trax: "trax", 트랙스: "trax",
  kona: "kona", 코나: "kona", venue: "venue", 베뉴: "venue", seltos: "seltos", 셀토스: "seltos", niro: "niro", 니로: "niro", ioniq: "ioniq", 아이오닉: "ioniq",
  ev6: "ev6", trailblazer: "trailblazer", 트레일블레이저: "trailblazer", grace: "grace", 그레이스: "grace", 그랜져: "grandeur", 소렌토: "sorento", 산타페: "santa fe",
  펠리세이드: "palisade", 아반테: "avante", azera: "grandeur", sorrento: "sorento", tuscon: "tucson", ix35: "tucson", "santa-fe": "santa fe", optima: "k5",
  cerato: "k3", forte: "k3", cadenza: "k7", quoris: "k9", k900: "k9", h1: "starex", "h-1": "starex", i800: "starex", "grand starex": "starex",
  h100: "porter", k2500: "bongo", k2700: "bongo", k3000: "bongo", county: "county", 카운티: "county", solati: "solati", 쏠라티: "solati", mighty: "mighty",
  마이티: "mighty", porter2: "porter", bongo3: "bongo", ioniq5: "ioniq", ioniq6: "ioniq", 아이오닉5: "ioniq", 아이오닉6: "ioniq", accent: "accent",
  엑센트: "accent", i30: "i30", veracruz: "veracruz", 베라크루즈: "veracruz", maxcruz: "maxcruz", 맥스크루즈: "maxcruz", "grand santa fe": "maxcruz",
  torres: "torres", 토레스: "torres", tiguan: "tiguan", 티구안: "tiguan", explorer: "explorer", 익스플로러: "explorer", "5 series": "5 series",
  "5-series": "5 series", "5시리즈": "5 series", a6: "a6", cherokee: "cherokee", "grand cherokee": "cherokee", 체로키: "cherokee", "그랜드 체로키": "cherokee",
  그랜드체로키: "cherokee", wrangler: "wrangler", 랭글러: "wrangler", renegade: "renegade", 레니게이드: "renegade", compass: "compass", 컴패스: "compass",
  портер: "porter", бонго: "bongo", старекс: "starex", стария: "staria", соренто: "sorento", e클래스: "e-class", "e-클래스": "e-class",
  "e-class": "e-class", "e class": "e-class", s클래스: "s-class", "s-클래스": "s-class", "s-class": "s-class", "s class": "s-class", c클래스: "c-class",
  "c-클래스": "c-class", "c-class": "c-class", "c class": "c-class", gle클래스: "gle-class", "gle-클래스": "gle-class", "gle-class": "gle-class",
  "gle class": "gle-class", glc클래스: "glc-class", "glc-클래스": "glc-class", "glc-class": "glc-class", "glc class": "glc-class", gla클래스: "gla-class",
  "gla-클래스": "gla-class", "gla-class": "gla-class", "gla class": "gla-class", cla클래스: "cla-class", "cla-클래스": "cla-class", "cla-class": "cla-class",
  "cla class": "cla-class", cls클래스: "cls-class", "cls-클래스": "cls-class", "cls-class": "cls-class", "cls class": "cls-class", a클래스: "a-class",
  "a-클래스": "a-class", "a-class": "a-class", b클래스: "b-class", "b-클래스": "b-class", "b-class": "b-class", "b class": "b-class", g클래스: "g-class",
  "g-클래스": "g-class", "g-class": "g-class", "g class": "g-class", v클래스: "v-class", "v-클래스": "v-class", "v-class": "v-class", "v class": "v-class",
  sl클래스: "sl-class", "sl-클래스": "sl-class", "sl-class": "sl-class", "sl class": "sl-class", slc클래스: "slc-class", "slc-클래스": "slc-class",
  "slc-class": "slc-class", "slc class": "slc-class", slk클래스: "slk-class", "slk-클래스": "slk-class", "slk-class": "slk-class",
  "slk class": "slk-class", cle클래스: "cle-class", "cle-클래스": "cle-class", "cle-class": "cle-class", "cle class": "cle-class", clk클래스: "clk-class",
  "clk-클래스": "clk-class", "clk-class": "clk-class", "clk class": "clk-class", glb클래스: "glb-class", "glb-클래스": "glb-class", "glb-class": "glb-class",
  "glb class": "glb-class", gls클래스: "gls-class", "gls-클래스": "gls-class", "gls-class": "gls-class", "gls class": "gls-class", gl클래스: "gl-class",
  "gl-클래스": "gl-class", "gl-class": "gl-class", "gl class": "gl-class", ml클래스: "ml-class", "ml-클래스": "ml-class", "ml-class": "ml-class",
  "ml class": "ml-class",
});

export const STANDIN_MAKE_ALIASES: Aliases = Object.entries({
  hyundai: "hyundai", 현대: "hyundai", kia: "kia", 기아: "kia", genesis: "genesis", 제네시스: "genesis", renault: "renault", 르노: "renault", 르노삼성: "renault",
  samsung: "renault", chevrolet: "chevrolet", chevy: "chevrolet", 쉐보레: "chevrolet", ssangyong: "kgm", 쌍용: "kgm", kgm: "kgm", bmw: "bmw",
  비엠더블유: "bmw", mercedes: "mercedes", benz: "mercedes", 벤츠: "mercedes", "mercedes-benz": "mercedes", audi: "audi", 아우디: "audi", toyota: "toyota",
  토요타: "toyota", 도요타: "toyota", lexus: "lexus", 렉서스: "lexus", honda: "honda", 혼다: "honda", nissan: "nissan", 닛산: "nissan", volkswagen: "volkswagen",
  vw: "volkswagen", 폭스바겐: "volkswagen", ford: "ford", 포드: "ford", volvo: "volvo", 볼보: "volvo", porsche: "porsche", 포르쉐: "porsche", kg모빌리티: "kgm",
  "kg mobility": "kgm", "land rover": "land rover", 랜드로버: "land rover", tesla: "tesla", 테슬라: "tesla", jaguar: "jaguar", 재규어: "jaguar",
  lincoln: "lincoln", 링컨: "lincoln", cadillac: "cadillac", 캐딜락: "cadillac", peugeot: "peugeot", 푸조: "peugeot", maserati: "maserati",
  마세라티: "maserati", bentley: "bentley", 벤틀리: "bentley", infiniti: "infiniti", chrysler: "chrysler", 크라이슬러: "chrysler", хендай: "hyundai",
  хёндай: "hyundai", хундай: "hyundai", киа: "kia",
});
