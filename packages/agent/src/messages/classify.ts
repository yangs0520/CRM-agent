/**
 * Keyword-rule classifier for customer messages (impl-decisions R6; whatsapp-design §7.3).
 *
 * Multi-label: every label carries its evidence (spans of the customer's own text), a confidence
 * and the source "rules". Korean, English, Russian, Arabic, Spanish and French are covered; the
 * learned model (./learn.ts) adds labels for what the rules miss.
 *
 * Matching runs on folded text (./fold.ts). Latin words need word boundaries against Latin
 * letters and digits only, so a Korean particle may follow ("video를"); Cyrillic patterns are
 * stems that never start inside a word ("салон" is not in "автосалон"); Arabic words take the
 * clitics people attach (و ف ب ل ك ال before, a pronoun or plural ending after); Korean has no
 * boundary, particles attach to the noun.
 *
 * Precision before recall - a label needs its own cue in the same sentence:
 * - a photo / video / document mention is a request only with a request cue ("send", "보내주세요",
 *   "пришлите"), a question, "please", "only", a named object ("видео двигателя"), or as the whole
 *   message ("Video", "사진요"); never when negated ("no need for video", "видео не нужно", "영상은 필요 없고"), thanked
 *   for or received ("thanks for the photos", "사진 잘 받았습니다") or sent by the customer
 *   ("here are the photos"), unless "more / another / 추가 / ещё" asks again;
 * - a photo or video OF a document or a payment ("photo of the contract", "계약서 사진") is that
 *   document or payment, not a vehicle file; "video call", "영상통화", "видеозвонок" is no file at all;
 * - "do you have / есть / 있나요" is a stock question only with a vehicle (make, model or a car word),
 *   an item reference or an attached image, and never when it governs a file, document or price
 *   ("есть видео?", "do you have the registration?");
 * - payment needs a completed act ("I sent the money", "перевёл", "송금했습니다") or a proof
 *   ("TT copy", "swift copy", "송금증", an image or document with payment words); "Suzuki Swift"
 *   and "Audi TT" are cars, "how do I pay?" is no payment;
 * - "how much km", "сколько пробег", "얼마나", "price range up to 15k" are no price questions;
 * - registration needs a document reading ("registration certificate", "등록증"), never a date
 *   ("first registration 2019"); 말소등록증 is deregistration only;
 * - opt-out: a whole message STOP / UNSUBSCRIBE / СТОП / ОТПИСАТЬСЯ / ARRÊT / توقف / PARAR / SAIR /
 *   수신거부 (AUTO AUCTION ANALYSIS keyword list), or an explicit phrase ("stop sending me offers",
 *   "광고 수신거부"); "stop lamp", "СТОП-сигнал" or "don't stop sending" are not;
 * - greeting / thanks only on a message with no other content.
 * Item references ("lot 3", "#2", "3번", "№ 2", "the second one", a bare "1, 3") are returned
 * apart from the labels; the caller resolves them against the customer's last dispatch.
 */
import { ALIAS_STOP_PHRASES, MAKE_ALIASES, MODEL_ALIASES } from "../parser/aliases.js";
import { escapeRegExp } from "../text.js";
import { fold, foldPattern, originalSpan, type Folded } from "./fold.js";
import {
  MESSAGE_LABELS,
  type FileObject,
  type FilePart,
  type LabelSource,
  type MessageLabel,
  type OptOutScope,
  type PriceTopic,
  type TransferKind,
} from "./taxonomy.js";

export type AttachmentType = "image" | "video" | "audio" | "document" | "sticker" | "other";

export interface MessageAttachment {
  type: AttachmentType;
  caption?: string | null;
  filename?: string | null;
}

export interface ClassifyInput {
  text?: string | null;
  attachments?: ReadonlyArray<MessageAttachment>;
}

/** A matched span of the input: offsets are UTF-16 indices into that field. */
export interface EvidenceSpan {
  where: "text" | "caption" | "filename";
  /** Index into `attachments` for a caption or a file name. */
  attachment?: number;
  start: number;
  end: number;
  text: string;
}

export interface LabelHit {
  label: MessageLabel;
  confidence: number;
  /** The source that set the label; `sources` lists every source that agreed, with its confidence. */
  source: LabelSource;
  sources?: Partial<Record<LabelSource, number>>;
  evidence: EvidenceSpan[];
  /** file.*: what the photo or video should show, and the parts named. */
  objects?: FileObject[];
  parts?: FilePart[];
  /** fund.transfer */
  transfer?: TransferKind;
  /** other.opt_out */
  opt_out_scope?: OptOutScope;
  /** inquiry.price */
  topic?: PriceTopic;
}

/** A previously sent item the message points at: an auction lot number or a position in our list. */
export interface ItemRef {
  kind: "lot" | "index";
  value: string;
  evidence: EvidenceSpan;
}

export interface MessageClassification {
  labels: LabelHit[];
  refs: ItemRef[];
}

// ---------------------------------------------------------------------------------------------
// pattern helpers (all patterns run on folded, lower-cased text)

const B_LAT = String.raw`[\p{Script=Latin}\p{Nd}_]`;
const B_CYR = String.raw`\p{Script=Cyrillic}`;
const CY = String.raw`\p{Script=Cyrillic}*`;
const AR_LETTER = String.raw`[\u0620-\u064a\u066e-\u06d3\u06d5\u06fa-\u06fc\u06ff]`;
/** A literal space in a lexicon entry means one or more spaces. */
const ws = (s: string) => s.replace(/ /g, String.raw`\s+`);
const lat = (...alts: string[]) => String.raw`(?<!${B_LAT})(?:${alts.map(ws).join("|")})(?!${B_LAT})`;
const cyr = (...stems: string[]) => String.raw`(?<!${B_CYR})(?:${stems.map(ws).join("|")})${CY}`;
const cyrw = (...words: string[]) => String.raw`(?<!${B_CYR})(?:${words.map(ws).join("|")})(?!${B_CYR})`;
const ara = (...words: string[]) =>
  String.raw`(?<!${AR_LETTER})[وف]?[بلك]?(?:ال|لل)?(?:${words.map(ws).join("|")})(?:ه|ها|هم|كم|ي|ك|نا|ات|ين|ان)?(?!${AR_LETTER})`;
const kor = (...alts: string[]) => `(?:${alts.join("|")})`;
/** Patterns are written in plain spelling and folded as the text is. */
const rx = (...parts: string[]) => new RegExp(foldPattern(parts.join("|")), "gu");

// ---------------------------------------------------------------------------------------------
// lexicons

const PHOTO = rx(
  lat("photos?", "photographs?", "photographies?", "pics?", "pictures?", "pix", "images?", "imagen(?:es)?", "fotos?", "fotografias?", "snapshots?"),
  cyr("фото", "фотк", "снимк", "снимок", "картинк", "изображени"),
  ara("صور", "صوره", "لقطه", "لقطات"),
  kor("사진", "포토", "이미지"),
);
const VIDEO = rx(
  lat("videos?", "vids?", "clips?", String.raw`walk-?arounds?`, "footage", "videoclips?"),
  String.raw`(?<!${B_CYR})(?:видео(?!\s?-?\s?(?:звон|связ|чат|конференц))|ролик|видос)${CY}`,
  ara("فيديو", "فديو", "فيديوهات", "مقطع", "مقاطع"),
  kor("동영상", "영상", "비디오"),
);
/** Calls, not files: removed before the media words are read. */
const VIDEO_CALL = rx(
  lat(String.raw`video[\s-]?calls?`, "video chats?", "videollamadas?", "llamada de video", "appels? video", String.raw`visio(?:conference)?`, "facetime", "zoom call"),
  cyr(String.raw`видео\s?-?\s?звон`, "видеосвяз", "видеочат"),
  ara("مكالمه فيديو", "اتصال فيديو", "مكالمه بالفيديو", "اتصال بالفيديو"),
  kor(String.raw`영상\s?통화`, String.raw`화상\s?통화`, "영통", String.raw`페이스\s?타임`),
);

const OBJECT_LEX: ReadonlyArray<readonly [Exclude<FileObject, "part">, RegExp]> = [
  [
    "engine",
    rx(
      lat("engines?", "engine bay", "engine room", String.raw`(?<!(?:hyundai|kia)\s)motor`, "motores", "moteurs?", "cold start"),
      cyr("двигател", "мотор", "движок", "движк"),
      ara("محرك", "محركات", "مكينه", "ماكينه", "موتور"),
      kor("엔진", String.raw`콜드\s?스타트`),
    ),
  ],
  [
    "interior",
    rx(
      lat("interiors?", "inside", "cabin", "habitaculo", "interieur", "habitacle"),
      cyr("салон", "интерьер", "внутр"),
      ara("داخل", "داخلي", "داخليه", "مقصوره"),
      kor("실내", "내부", "인테리어", "내장"),
    ),
  ],
  [
    "exterior",
    rx(
      lat("exteriors?", "outside", "exterieur", "carroceria", "carrosserie", "bodywork", String.raw`body(?!\s+(?:type|style|kit))`, "all sides", "all angles", "every angle", "every side", "360"),
      cyr("кузов", "снаружи", "внешн", "экстерьер"),
      ara("خارج", "خارجي", "خارجيه", "بودي"),
      kor("외관", "외부", "외장", "바디"),
    ),
  ],
];

/** Specific parts; a longer match wins over a shorter one it overlaps ("front bumper" over "bumper"). */
const PART_LEX: ReadonlyArray<readonly [FilePart, RegExp]> = [
  ["front_bumper", rx(lat("front bumpers?", "parachoques delanteros?", "paragolpes delanteros?", "defensa delantera", String.raw`pare-?\s?chocs? avant`), cyr(String.raw`передн${CY}\s+бампер`), ara(String.raw`صدام\s+(?:ال)?امامي`), kor(String.raw`앞\s?범퍼`, String.raw`프론트\s?범퍼`, String.raw`전면\s?범퍼`))],
  ["rear_bumper", rx(lat("rear bumpers?", "back bumpers?", "parachoques traseros?", "paragolpes traseros?", String.raw`pare-?\s?chocs? arriere`), cyr(String.raw`задн${CY}\s+бампер`), ara(String.raw`صدام\s+(?:ال)?خلفي`), kor(String.raw`뒤\s?범퍼`, String.raw`뒷\s?범퍼`, String.raw`후면\s?범퍼`, String.raw`리어\s?범퍼`))],
  ["bumper", rx(lat("bumpers?", "parachoques", "paragolpes", String.raw`pare-?\s?chocs?`), cyr("бампер"), ara("صدام", "دعاميه"), kor("범퍼"))],
  ["headlight", rx(lat(String.raw`head\s?lights?`, String.raw`head\s?lamps?`, "faros?", "phares?"), cyrw("фара", "фары", "фару", "фар", "фарой", "фарами"), ara("كشاف", "كشافات"), kor(String.raw`헤드\s?라이트`, String.raw`헤드\s?램프`, "전조등"))],
  ["taillight", rx(lat(String.raw`tail\s?lights?`, String.raw`tail\s?lamps?`, "rear lights?", "pilotos? traseros?", "feux arriere"), cyr("фонар"), ara("اضاءه خلفيه", "استوب"), kor("후미등", String.raw`테일\s?램프`, String.raw`테일\s?라이트`, String.raw`리어\s?램프`))],
  ["door", rx(String.raw`(?<!${B_LAT})(?:doors?|puertas?|portieres?)(?![\s-]+to[\s-]+door)(?!${B_LAT})`, cyr("двер"), ara("باب", "ابواب"), kor("도어", String.raw`문\s?짝`))],
  ["hood", rx(lat("hood", "bonnet", "capo", "capot"), cyr("капот"), ara("كبوت", "كبود"), kor("보닛", "본넷", "본닛", "후드"))],
  ["trunk", rx(lat("trunk", "boot", "tailgate", "maletero", "cajuela", "coffre"), cyr("багажник"), ara("شنطه"), kor("트렁크"))],
  ["roof", rx(lat("roof", "techo", "toit"), cyr("крыш"), ara("سقف"), kor("지붕", "(?<!선)루프"))],
  ["fender", rx(lat("fenders?", "guardabarros", "salpicaderas?"), cyr("крыл"), ara("رفرف", "رفارف"), kor("펜더", "휀다", "휀더", "펜다"))],
  ["wheel", rx(lat("wheels?", "rims?", "alloys?", "rines", "jantes?"), cyr("колес", "диск"), ara("جنط", "جنوط"), kor("휠"))],
  ["tire", rx(lat("tires?", "tyres?", "neumaticos?", "llantas?", "pneus?"), cyr("шин", "резин"), ara("اطار", "اطارات", "كفر", "كفرات"), kor("타이어"))],
  ["mirror", rx(lat("side mirrors?", "mirrors?", "espejos?", "retrovisor(?:es)?", "retroviseurs?"), cyr("зеркал"), ara("مرايه", "مرايا"), kor(String.raw`사이드\s?미러`, "백미러", "미러"))],
  ["windshield", rx(lat("windshields?", "windscreens?", "parabrisas", String.raw`pare-?\s?brises?`), cyr(String.raw`лобов${CY}\s+стекл`, "стекл"), ara("زجاج", "قزاز"), kor(String.raw`앞\s?유리`, String.raw`전면\s?유리`))],
  ["underbody", rx(lat("underbody", "underside", "undercarriage", String.raw`under\s?carriage`, "underneath", "under the car", "bottom of the car", "suspension", "bajos", "parte de abajo", "dessous", "soubassement"), cyr("днищ", "подвеск", "ходов"), cyrw("дно", "низ", "низа", "низу"), ara("اسفل", "تحت السياره", "قاعده"), kor("하부", String.raw`언더\s?바디`, "하체", "서스펜션"))],
  ["frame", rx(String.raw`(?<!${B_LAT})(?<!time\s)(?:frames?|chassis(?!\s+(?:number|no)))(?!\s+number)(?!${B_LAT})`, cyrw("рама", "раму", "рамы", "раме", "рамой"), kor("프레임", "골격", "뼈대"))],
  ["gearbox", rx(lat(String.raw`gear\s?box(?:es)?`, "caja de cambios", String.raw`boite(?: de vitesses?)?`), cyrw("кпп"), cyr("коробк"), ara("قير", "جير"), kor("변속기", "미션", String.raw`기어\s?박스`))],
  ["dashboard", rx(lat("dashboards?", "dash", "tablero", "tableau de bord", "console"), cyr("торпед", "панел"), ara("طبلون", "طبلوه", "تابلوه"), kor(String.raw`대[시쉬]\s?보드`, String.raw`센터\s?페시아`))],
  ["odometer", rx(lat("odometers?", "odo", "speedometers?", "mileage", "kilometrage", "kilometraje", "cuentakilometros", "compteur", "instrument cluster", "cluster"), cyr("одометр", "пробег", "спидометр", "приборн"), ara("عداد"), kor("계기판", String.raw`주행\s?거리`, String.raw`키로\s?수`, "클러스터", "오도미터"))],
  ["seat", rx(lat("seats?", "asientos?", "sieges?"), cyr("сидень", "сиден", "кресл"), ara("مقاعد", "مقعد", "كراسي"), kor("시트", "좌석"))],
  ["vin", rx(lat("vin", String.raw`vin[\s-]?(?:number|plate|code|no)`, "chassis (?:number|no|plate)", "frame number", "numero de (?:chasis|bastidor|serie)", "numero de chassis", "numero vin"), cyrw("вин", "vin"), cyr(String.raw`вин-?код`, String.raw`номер\s+кузова`, String.raw`номер\s+рамы`), ara("رقم الشاصي", "رقم الهيكل", "شاصي"), kor(String.raw`차대\s?번호`, String.raw`vin\s?번호`, "차대"))],
  ["damage", rx(lat(String.raw`scratch(?:es|ed)?`, "dents?", "dented", "rust(?:y)?", "cracks?", "cracked", "damages?", "damaged", "rayones?", "rayaduras?", "abolladuras?", "golpes?", "oxido", "rayures?", "bosses?", "rouille"), cyr("царапин", "вмятин", "ржав", "повреждени", "трещин", "коррози"), cyrw("скол", "сколы", "сколов"), ara("خدش", "خدوش", "صدمه", "صدمات", "ضربه", "ضربات"), kor("흠집", "기스", "스크래치", "찍힘", "녹슨", "부식", "파손", "손상", "덴트"))],
];

type DocKind = "deregistration" | "foreign" | "export_declaration" | "registration" | "contract";
/** In priority order: an overlapping match of a later kind is dropped (말소등록증 is no registration). */
const DOC_LEX: ReadonlyArray<readonly [DocKind, RegExp]> = [
  [
    "deregistration",
    rx(
      lat(String.raw`de-?registration(?:\s+(?:certificate|document|papers?))?`, "deregistered", "cancellation certificate", "certificate of cancellation", String.raw`export cancellation(?:\s+certificate)?`, "certificado de baja", String.raw`baja\s+(?:del|de\s+la)\s+(?:vehiculo|auto|carro|coche)`, "certificat de radiation"),
      cyr(String.raw`снят${CY}\s+с\s+(?:регистрационного\s+)?учет`, "дерегистрац"),
      ara("شهاده شطب", "شطب", "الغاء التسجيل", "شهاده الغاء", "الغاء القيد"),
      kor(String.raw`말소\s?(?:사실\s?)?(?:증명서|등록증|증|서류|등록)?`, String.raw`수출\s?말소`),
    ),
  ],
  [
    "foreign",
    rx(
      lat("passports?", "id cards?", "identity cards?", "national id", String.raw`driver'?s licen[cs]e`, String.raw`driving licen[cs]e`, "pasaportes?", "passeports?", "carte d'identite", "cedula", "dni"),
      cyr("паспорт", "удостоверени"),
      ara("جواز", "هويه"),
      kor("여권", "신분증", "면허증", String.raw`주민\s?등록증`),
    ),
  ],
  [
    "export_declaration",
    rx(
      lat("export declarations?", "export certificates?", "export permits?", String.raw`export licen[cs]es?`, "customs declarations?", "export clearance", "declaracion de exportacion", "certificado de exportacion", "declaration d'exportation", "certificat d'exportation", "declaration en douane"),
      cyr(String.raw`экспортн${CY}\s+деклараци`, String.raw`таможенн${CY}\s+деклараци`, String.raw`экспортн${CY}\s+сертификат`, "деклараци"),
      ara(String.raw`شهاده\s+(?:ال)?تصدير`, String.raw`بيان\s+(?:ال)?تصدير`, String.raw`اقرار\s+(?:ال)?تصدير`, String.raw`بيان\s+(?:ال)?جمركي`),
      kor(String.raw`수출\s?신고\s?(?:필증|서|증)?`, String.raw`수출\s?면장`, "면장", "필증"),
    ),
  ],
  [
    "registration",
    rx(
      String.raw`(?<!\d[\s.,/-]*)(?<!${B_LAT})(?:copy\s+of\s+(?:the\s+)?)?(?:(?:car|vehicle)\s+)?(?<!(?:first|1st|initial|date\s+of|year\s+of|of\s+first)\s+)registration(?:\s+(?:certificate|card|documents?|papers?|copy|book))?(?!\s*(?:year|date|number|plate|no\b|in\b|from\b|on\b|\d))(?!${B_LAT})`,
      lat("(?:car|vehicle|clean) title", "title (?:deed|document|copy)", String.raw`log\s?book`, "v5c?", "carte grise", "certificado de (?:registro|matricula)", "tarjeta de circulacion", "documento de registro", "permiso de circulacion"),
      cyr("техпаспорт", String.raw`свидетельств${CY}\s+о\s+регистрац`, String.raw`регистрационн${CY}\s+(?:документ|свидетельств)`),
      cyrw("стс", "птс"),
      ara("استماره", "رخصه سير", "رخصه السياره", "ملكيه", "شهاده تسجيل", "شهاده التسجيل"),
      kor(String.raw`(?:자동차|차량)?\s?등록증`, String.raw`등록\s?원부`),
    ),
  ],
  [
    "contract",
    rx(
      lat("contracts?", "sales? agreements?", "purchase agreements?", "agreements?", "invoices?", String.raw`pro-?\s?forma(?:\s+invoice)?`, "bill of sale", "contratos?", "facturas?", "contrats?", "factures?"),
      cyrw("договор", "договора", "договору", "договоре", "договором", "договоры", "договоров"),
      cyr("контракт", "инвойс", String.raw`сч[её]т\s+на\s+оплату`, "счет-фактур"),
      ara("عقد", "فاتوره", "فواتير", "بروفورما"),
      kor("계약서", "인보이스", String.raw`매매\s?계약서?`, "프로포마"),
    ),
  ],
];

/** Proof of a payment, named in the text. */
const PROOF = rx(
  lat(
    "tt (?:copy|slip|receipt|advice|confirmation)",
    "telegraphic transfer (?:copy|slip|receipt)",
    "swift (?:copy|slip|message|confirmation|receipt)",
    String.raw`mt\s?103`,
    "(?:bank|payment|deposit|transfer|wire|remittance) (?:slip|receipt|confirmation|advice|copy|proof)",
    "proof of (?:payment|transfer|remittance|deposit)",
    "comprobante(?: de (?:pago|transferencia|deposito))?",
    "recibo de (?:pago|transferencia|deposito)",
    "copia de (?:la )?transferencia",
    "justificatif(?: de (?:paiement|virement))?",
    "preuve de (?:paiement|virement)",
    "avis de virement",
    "recu (?:de paiement|du virement|bancaire)",
  ),
  cyr("квитанци", "платежк", String.raw`платежн${CY}\s+поручени`, String.raw`копи${CY}\s+(?:свифт|swift|перевод|платеж)`, String.raw`подтверждени${CY}\s+(?:оплаты|перевода|платежа)`, String.raw`чек${CY}\s+об\s+оплате`, String.raw`свифт\s?-?\s?копи`),
  ara("ايصال", "اثبات الدفع", "اثبات التحويل", String.raw`صوره\s+(?:ال)?(?:حواله|تحويل)`, String.raw`نسخه\s+(?:ال)?(?:سويفت|حواله|تحويل)`),
  kor(String.raw`송금\s?증`, String.raw`송금\s?영수증`, String.raw`송금\s?확인\s?증`, String.raw`송금\s?내역`, String.raw`이체\s?확인\s?증`, String.raw`이체\s?내역`, String.raw`입금\s?증`, String.raw`입금\s?확인\s?증`, String.raw`입금\s?내역`, String.raw`입금\s?영수증`),
);
/** A completed payment ("I sent the money"); future and conditional forms are no notice. */
const NOTICE = rx(
  lat(
    String.raw`(?:i|we|i've|we've|have|has|just|already)(?:\s+(?:have|has|just|already))*\s+(?:sent|transferred|wired|remitted|deposited|paid|made)(?:\s+you)?(?:\s+(?:the|a|my|our|full))?\s+(?:money|payment|funds|deposit|balance|amount|advance|tt|transfer|wire|usd|\$)`,
    String.raw`(?:i|we)(?:'ve|\s+have|\s+just|\s+already)*\s+(?:paid|transferred|wired|remitted|deposited)(?!\s+(?:the\s+)?(?:car|vehicle|truck|unit|cars|vehicles)\b)`,
    String.raw`(?:sent|transferred|wired|paid)\s+the\s+(?:money|payment|deposit|balance|funds)`,
    String.raw`payment\s+(?:has\s+been\s+|is\s+|was\s+)?(?:done|made|completed|sent|processed|transferred|effected)`,
    String.raw`(?:money|funds|amount|balance|deposit)\s+(?:has\s+been\s+|have\s+been\s+|is\s+|was\s+|were\s+)?(?:sent|transferred|wired|paid|deposited)`,
    String.raw`(?:tt|transfer|wire)\s+(?:has\s+been\s+|is\s+|was\s+)?(?:done|made|completed|sent)`,
    String.raw`made\s+(?:the\s+|a\s+)?(?:payment|transfer|deposit)`,
    String.raw`(?:invoice|proforma)\s+(?:has\s+been\s+|is\s+|was\s+)?paid`,
    String.raw`did\s+you\s+(?:receive|get)\s+(?:my|the|our)\s+(?:money|payment|transfer|funds|deposit|tt)`,
    "transferi", "pague", "deposite", "hice (?:la|una) transferencia", "hice el (?:pago|deposito)", "pago realizado", "transferencia (?:realizada|hecha|enviada)",
    "j'ai paye", "j'ai vire", "j'ai transfere", "j'ai envoye l'argent", "j'ai fait le virement", "virement (?:effectue|fait|envoye)", "paiement (?:effectue|fait|envoye)", "nous avons paye",
  ),
  cyr("перевел", "перечислил", "оплатил", String.raw`(?:отправил|скинул)${CY}\s+(?:деньги|оплату|предоплату|аванс|платеж)`, String.raw`оплата\s+(?:прошла|произведена|отправлена|выполнена|сделана)`, String.raw`(?:сделал|сделали)${CY}\s+(?:перевод|оплату|платеж)`, String.raw`деньги\s+(?:отправил|отправлены|ушли|перевел|переведены)`),
  ara("حولت", "حولنا", "دفعت", "دفعنا", "ارسلت المبلغ", "ارسلت الفلوس", "ارسلت المال", String.raw`تم\s+(?:ال)?(?:تحويل|دفع)`),
  kor(
    String.raw`송금\s?(?:했|하였|완료|드렸|해\s?드렸|처리)`,
    String.raw`입금\s?(?:했|하였|완료|드렸|해\s?드렸|처리)`,
    String.raw`이체\s?(?:했|하였|완료|드렸)`,
    String.raw`결제\s?(?:했|하였|완료|드렸)`,
    String.raw`(?:돈|대금|잔금|계약금|선금|금액)\S{0,3}\s?(?:보냈|보내\s?드렸|송금|입금)`,
    String.raw`입금\s?확인\s?(?:부탁|해|좀|요청|바랍)`,
  ),
);
/** Payment words that turn an attached image or document into a proof. */
const PAYMENT_WORD = rx(
  lat("payments?", "paid", "transfers?", "transferred", "remittance", "deposit", "receipt", "pago", "transferencia", "deposito", "paiement", "virement"),
  cyr("оплат", "перевод", "платеж", "квитанц"),
  ara("تحويل", "حواله", "دفع", "مبلغ"),
  kor("송금", "입금", "이체", "결제", "영수증"),
);
const PROOF_FILENAME = /swift|mt-?103|receipt|remittance|payment|transfer|tt[_ -]?copy|bank[_ -]?slip|deposit|송금|입금|이체|квитанц|платеж|ايصال|حواله|comprobante|recibo|virement|paiement/u;

const PRICE = rx(
  lat(
    "prices?", "pricing", "price list",
    String.raw`how\s+much(?!\s+(?:km|kms|kilomet(?:er|re)s?|miles?|mileage|time|longer|weight|does\s+it\s+weigh|fuel|power|hp|horsepower|torque|space|cc)\b)`,
    "costs?", "quotes?", "quotations?", "discounts?", "cif", "fob", "c&f", "cnf",
    "precios?", String.raw`cuanto\s+(?:cuesta|cuestan|vale|valen|sale|salen|es|seria|costaria|cobran)`, "costos?", String.raw`cotizacion(?:es)?`, "descuentos?",
    "prix", String.raw`combien\s+(?:coute|ca\s+coute|pour|ca\s+fait|est-ce|vaut)`, "couts?", "tarifs?", "devis", "remises?",
  ),
  String.raw`(?<!${B_CYR})цен(?:а|у|ы|е|ой|ам|ах|ник${CY})?(?!${B_CYR})`,
  cyr(String.raw`сколько\s+(?:стоит|стоят|будет\s+стоить|обойдется|обойдутся|за)`, String.raw`за\s+сколько`, "стоимост", "прайс", "скидк"),
  cyrw("почем", String.raw`по\s+чем`),
  ara("سعر", "اسعار", "ثمن", "تكلفه", "كلفه", "خصم"),
  kor("가격", String.raw`얼마(?!나|\s?(?:전|후|동안|안|만에))`, "견적", "시세", "단가", "할인", "운송비", "선적비", "운임", "비용"),
);
/** Budgets read like prices ("price range up to 15k", "가격 2000 이하", "بسعر"): no price question. */
const PRICE_STOP = rx(
  lat(String.raw`price\s+(?:range|up\s+to|under|below|max(?:imum)?|limit|between|within)`, String.raw`(?:max(?:imum)?|target)\s+price`, String.raw`precio\s+(?:hasta|maximo|max)`, String.raw`prix\s+(?:maximum|max|jusqu'a)`),
  cyr(String.raw`цен${CY}\s+до`, String.raw`по\s+цене\s+до`),
  ara("بسعر"),
  kor(String.raw`가격\s?(?:대|은|는|이)?\s?\d`, "가격대"),
);
const SHIPPING = rx(
  lat("shipping", "ship", "shipment", "freight", "delivery", "deliver", "transport", "transportation", "cif", "c&f", "cnf", String.raw`ro-?ro`, "container", "envio", "flete", "transporte", "livraison", "fret", "expedition"),
  cyr("доставк", "перевозк", "фрахт", "отправк", "контейнер"),
  ara("شحن", "توصيل", "نقل"),
  kor("운송", "선적", "배송", "탁송", "해상", "운임", "컨테이너"),
);

/** Stock questions that need nothing else. */
const STOCK_STRONG = rx(
  lat(
    "in stock", "still available", "still for sale", "is it available", "are they available", "is it still", "availability", String.raw`available\s*[?？]`,
    "sold out", "already sold", "is it sold", "been sold", "looking for", "searching for", "interested in", "do you have any",
    "en stock", "disponibles?", "en vente", "je cherche", "nous cherchons", "on cherche", "busco", "buscamos", "estoy buscando",
    String.raw`todavia\s+(?:la\s+|lo\s+)?(?:tienen|tienes|hay|esta)`,
  ),
  cyr(String.raw`в\s+наличии`, "наличи", String.raw`ещ[её]\s+(?:есть|в\s+продаже|продает|не\s+продан)`, "продан"),
  cyrw("ищу", "ищем", "интересует", "интересуют", "подбираю"),
  ara("متوفر", "متوفره", "متوفرين", "متاح", "متاحه", "ابحث عن", "نبحث عن", "ادور على"),
  kor("재고", "매물", String.raw`남아\s?있`, "팔렸", String.raw`판매\s?(?:됐|되었|완료)`, String.raw`구할\s?수`, "구합니다", "구해요", "찾습니다", String.raw`찾고\s?있`, "찾아요"),
);
/** Stock cues that need a vehicle, an item reference or an attached image. */
const STOCK_WEAK = rx(
  lat(
    "do you have", "have you got", "you have", "any", "need", "want", String.raw`would\s+like`, "available", "buy", "purchase",
    "tienen", "tienes", "hay", "necesito", "quiero", "quisiera", "comprar",
    String.raw`avez[\s-]vous`, "vous avez", "il y a", "je veux", "je voudrais", "besoin", "acheter",
  ),
  cyrw("есть", "нужен", "нужна", "нужны", "нужно", "надо", "хочу", "хотим", "хотел", "куплю", "купить", "имеется", "имеются"),
  ara("عندكم", "عندك", "لديكم", "يوجد", "توجد", "اريد", "ابغى", "ابي", "بدي", "محتاج", "نحتاج", "احتاج"),
  kor("있나요", "있어요", "있습니까", "있을까요", "있으면", "있는지", "있니", "있으신가요", "필요", "원합니다", "원해요", String.raw`사고\s?싶`, "구매"),
);
const VEHICLE_WORD = rx(
  lat("cars?", "vehicles?", "trucks?", "suvs?", "sedans?", "vans?", "minivans?", "pickups?", "bus", "buses", "coches?", "carros?", "autos?", "vehiculos?", String.raw`camion(?:es)?`, "camionetas?", "voitures?", "camions?", "utilitaires?", "fourgons?"),
  cyr("машин", "автомобил", "грузовик", "микроавтобус", "седан", "кроссовер", "джип", "внедорожник"),
  cyrw("авто"),
  ara("سياره", "سيارات", "عربيه", "شاحنه", "شاحنات", "باص"),
  kor("차량", "자동차", "중고차", "트럭", "승합차", "화물차", "버스", "세단"),
);
/** Make and model aliases of the inquiry parser, longest first; the parser's stop phrases are blanked first. */
const VEHICLE_ALIAS = new RegExp(
  [...MAKE_ALIASES, ...MODEL_ALIASES]
    .map(([alias]) => alias)
    .sort((a, b) => b.length - a.length)
    .map((alias) =>
      /^[\x00-\x7f]+$/.test(alias)
        ? `(?<![a-z0-9])${escapeRegExp(alias)}(?![a-z0-9])`
        : /\p{Script=Cyrillic}/u.test(alias)
          ? `(?<!${B_CYR})${escapeRegExp(alias)}`
          : escapeRegExp(alias),
    )
    .join("|"),
  "gu",
);
const ALIAS_STOP = new RegExp(ALIAS_STOP_PHRASES.join("|"), "gu");
/** Makes and export models the inquiry parser has no alias for: evidence of a vehicle, nothing more. */
const VEHICLE_EXTRA = rx(
  lat("suzuki", "mitsubishi", "mazda", "subaru", "isuzu", "daewoo", "peugeot", "citroen", "skoda", "fiat", "jeep", "infiniti", "acura", "chrysler", "dodge", "gmc", "lada",
    "hilux", "hiace", "land cruiser", "prado", "camry", "corolla", "rav4", "swift", "pajero", "l200", "actyon", "musso", "matiz", "lacetti", "nexia", "damas", "labo", "lanos", "cobalt", "gentra"),
  cyr("тойот", "хендай", "хенда", "хёндэ", "хюндай", "хундай", "ниссан", "мерседес", "мицубиси", "дэу", "шевроле", "лексус", "сантафе", "санта фе", "туссан", "соната", "спортейдж", "карнивал", "морнинг", "каунти", "грандстарекс"),
  cyrw("киа", "бмв", "кия"),
  ara("هيونداي", "هونداي", "كيا", "تويوتا", "نيسان", "سوناتا", "النترا", "توسان", "سانتافي", "سبورتاج", "كارنفال", "بورتر", "سورينتو", "اكسنت", "مرسيدس"),
);
/** A model year ("2019", "2019년식"), not part of a date, an amount or a distance. */
const MODEL_YEAR = new RegExp(String.raw`(?<![\d.,/:-])(?:19[89]\d|20[0-3]\d)(?![\d,.]?\d)(?!\s?(?:만|원|천|억|km|км|k\b|usd|\$|dollars?|eur|€))`, "gu");

const GREETING = rx(
  lat(
    "hello", "hallo", "hi(?!-)", "hey", "hola", "good (?:morning|afternoon|evening|day)", "greetings", "dear (?:sir|sirs|madam|friend|all|team)",
    "salam", "salaam", String.raw`as-?salam(?:u)?\s?alaikum`, String.raw`assalam(?:u)?[\s-]?alaikum`, "salam alaikum",
    "buenos dias", "buenas (?:tardes|noches)", "buen dia", "bonjour", "bonsoir", "salut", "coucou",
  ),
  cyr("здравствуй", "здраствуй", "привет", String.raw`добр${CY}\s+(?:день|вечер|утро|дня|вечера|утра)`),
  cyrw("салам"),
  ara("السلام عليكم", "سلام عليكم", "مرحبا", "اهلا", "صباح الخير", "مساء الخير", "هلا"),
  kor("안녕하세요", "안녕하십니까", "안녕", "반갑습니다", String.raw`좋은\s?아침`),
);
const THANKS = rx(
  lat("thanks", "thank you", "thank u", "thx", "thnx", "thanx", "tnx", "many thanks", "appreciated?", "much appreciated", "gracias", "merci", "obrigad[oa]"),
  cyr("спасиб", "благодар"),
  cyrw("спс", "пасиб"),
  ara("شكرا", "مشكور", "مشكورين", "تسلم", "يعطيك العافيه", "جزاك الله"),
  kor("감사", "고맙", "고마워", "땡큐", "ㄳ", "ㄱㅅ"),
);
/** A decline, not thanks. */
const DECLINE = rx(lat(String.raw`no,?\s+thanks?(?:\s+you)?`, String.raw`no,?\s+gracias`, String.raw`non,?\s+merci`), cyr(String.raw`нет,?\s+спасибо`), ara(String.raw`لا,?\s+شكرا`));

// context cues, read in the sentence of a mention
const DEMAND = rx(
  lat(
    "send", "share", "need", "needs", "want", String.raw`would\s+like`, String.raw`(?:can|could|would)\s+(?:you|u)`, String.raw`(?:can|may|could)\s+i\s+(?:get|see|have|ask)`,
    "show", "provide", String.raw`give\s+me`, "require", "request", "requesting", String.raw`waiting\s+for`, "upload", "forward",
    "envia", "enviame", "envien", "envieme", "mande", "manden", "manda", "mandame", "enviar", "necesito", "necesitamos", "quiero", "queremos", "pueden", "puede", "podria", "podrian", "muestrame", "muestren",
    "envoyer", "envoyez", "envoie", "envoyez-moi", "envoie-moi", "besoin", "pouvez", "peux", "pourriez", "voudrais", "voudrions", "montrer", "montrez",
  ),
  cyr("пришл", "присл", "присыл", "отправьте", "отправь", "отправить", "скиньте", "скинь", "скинуть", "покаж", "нуж", "сним", "запиш", "дайте", "хочу", "хотим", "хотел", "можно", "сделайте", "вышлите", "выслать", "надо", "жду"),
  ara("ارسل", "ارسلي", "ارسلوا", "ارسال", "ابعث", "ابعت", "ابعتلي", "ابعثلي", "ممكن", "اريد", "نريد", "ابغى", "ابي", "بدي", "عايز", "محتاج", "نحتاج", "احتاج", "وريني", "صورلي"),
  kor(String.raw`보내\s?주`, String.raw`보내\s?줘`, "보내줄", "주세요", "주실", "주시", String.raw`줄\s?수`, "부탁", "필요", "요청", String.raw`보여\s?주`, String.raw`볼\s?수`, String.raw`받을\s?수`, String.raw`받아\s?볼`, "원합니다", "원해요", String.raw`해\s?주`, "찍어", "촬영"),
);
const POLITE = rx(
  lat("please", "pls", "plz", "pleas", "por favor", "porfa", "porfavor", "svp", String.raw`s'il\s+(?:vous|te)\s+plait`, "stp", "kindly"),
  cyr("пожалуйста", "плиз"),
  cyrw("пжл", "пж"),
  ara("من فضلك", "لو سمحت", "رجاء", "ارجو", "الرجاء"),
  kor(String.raw`요\s*[?？]`, "있나요", "있을까요", "가능", "될까요", "되나요", String.raw`있어요\s*[?？]`, "있습니까", "있으신가요"),
);
const QUESTION = /[?？؟]/u;
const MORE_BEFORE = rx(
  lat("more", "another", "other", "additional", "extra", "again", "also", "new", "mas", "otras?", "otros?", "nuevas?", "plus de", "d'autres", "autres?", "encore"),
  cyr("ещ", "больше", "друг", "дополнительн", "нов"),
  ara("المزيد", "مزيد", "اكثر", "كمان", "ثاني", "ثانيه", "اخرى", "جديده"),
  kor("더", "추가", "다른", "또", "새로"),
);
const MORE_AFTER = rx(lat("too", "also", "again", "as well"), cyrw("тоже", "еще"), ara("كمان", "ايضا"), kor("도(?:요)?(?![\\p{Script=Hangul}])", "추가", "더"));
/** Thanked for or received: "thanks for the photos", "got the video", "спасибо за фото". */
const RECEIVED_BEFORE = rx(
  lat(String.raw`thanks?(?:\s+you)?\s+for`, "got", "received", "nice", "great", "beautiful", "awesome", "lovely", "cool", "saw", "seen", "watched", "gracias por", "recibi", "merci pour", "j'ai recu", "bien recu"),
  cyr(String.raw`спасибо\s+за`, String.raw`благодар${CY}\s+за`, "получил", "видел", "посмотрел", "отличн", "хорош", "классн", "супер"),
  ara(String.raw`شكرا\s+(?:على|ع)`, "وصلت", "استلمت", "شفت", "جميل", "حلو", "ممتاز"),
);
const RECEIVED_AFTER = rx(
  lat(String.raw`(?:is|are|was|were|looks?)\s+(?:good|great|nice|fine|ok|okay|clear|perfect|received)`, "received", "arrived", "recibid[oa]s?", "recues?", "llegaron", "llego"),
  cyr("получил", "получен", "отличн", "хорош", "супер", "посмотрел"),
  ara("وصلت", "وصل", "وصلني", "جميل", "حلو", "ممتاز", "تمام"),
  kor(String.raw`잘\s?(?:받|봤|보았|나왔)`, "받았", "봤습니다", "확인했", "감사", "고맙", "좋네", "좋아요", "좋습니다"),
);
/** Sent by the customer: "here are the photos", "I sent the video", "보내드립니다". */
const SELF_BEFORE = rx(
  lat(
    String.raw`(?:i|we)(?:'ll|'ve|'m|\s+will|\s+have|\s+am|\s+just|\s+already)*\s+(?:send|sent|sending|attach|attached|attaching|upload|uploaded|share|shared|forward|forwarded)(?:\s+you)?`,
    String.raw`here\s+(?:is|are)`, String.raw`attached\s+(?:is|are)`, "attached", String.raw`please\s+find(?:\s+attached)?`,
    String.raw`(?:te|le|les)\s+envio`, String.raw`aqui\s+(?:esta|estan)`, "adjunto", "ci-joint", String.raw`je\s+vous\s+envoie`, "voici",
  ),
  cyr("отправил", "отправляю", "высылаю", "выслал", "скинул", "скидываю", "прикрепил", "прикрепляю", "прилагаю"),
  cyrw("вот"),
  ara("ارسلت", "ارسلتلك", "بعتت", "بعثت", "بعتلك", "مرفق", "اليك", "هذه", "هاي", "هذي"),
);
const SELF_AFTER = rx(
  lat("attached", String.raw`(?:is|are)\s+attached`, "adjunt[oa]s?", "ci-joint"),
  cyr("отправил", "отправляю", "высылаю", "выслал", "скинул", "прикрепил", "прилагаю"),
  ara("مرفق", "مرفقه"),
  kor(String.raw`보내\s?드`, "보냈", "첨부", String.raw`올려\s?드`, "보낼게", "보내겠"),
);
/** "only photos", "solo fotos", "사진만": asks for that medium. */
const ONLY_BEFORE = rx(lat("only", "just", "solo", "solamente", "seulement", "juste"), cyrw("только"), ara("فقط", "بس"));
const ONLY_AFTER = rx(kor("만"), ara("فقط"), cyrw("только"));
/** Negation right before a mention ("no video", "не видео", "sin video"); ignored in a question ("no video?"). */
const NEG_TIGHT = rx(lat("no", "not", "without", "sin", "sans", "pas"), cyrw("не", "без"), ara("بدون", "بلا", "مش", "مو", "لا"));
/** Negation up to three words before a mention ("no need for engine video", "не нужно видео"). */
const NEG_BEFORE = rx(
  lat(
    "no need(?: for| of)?", "don'?t need", "do not need", "doesn'?t need", "don'?t want", "do not want", "dont want", "don'?t send", "do not send",
    "no hace falta", "no necesito", "no es necesario", "no quiero", String.raw`pas\s+besoin(?:\s+de)?`, "pas la peine", "ne pas envoyer", "inutile d'envoyer",
  ),
  cyr(String.raw`не\s+нужн`, String.raw`не\s+надо`, String.raw`не\s+присылай`, String.raw`не\s+отправляй`, String.raw`не\s+скидывай`, String.raw`не\s+требу`, "необязательн"),
  ara("لا احتاج", "لا اريد", "لا داعي", "لا يلزم", "لا ترسل", "مش محتاج", "ما احتاج", "ما ابي", "ما ابغى", "ما بدي", "مش لازم"),
);
/** Negation up to two words after a mention ("видео не нужно", "영상은 필요 없고", "vídeo no hace falta"). */
const NEG_AFTER = rx(
  lat(String.raw`(?:is\s+|are\s+)?not\s+(?:needed|necessary|required)`, "unnecessary", "no hace falta", "no es necesario", "no necesito", String.raw`(?:n'est\s+)?pas\s+(?:necessaire|besoin)`, "inutile"),
  cyr(String.raw`не\s+нужн`, String.raw`не\s+надо`, String.raw`не\s+требу`, "необязательн"),
  ara("مش لازم", "مش ضروري", "غير ضروري", "غير لازم", "لا داعي", "ما يحتاج"),
  kor(String.raw`필요\s?(?:없|가\s?없|는\s?없)`, String.raw`안\s?(?:보내|주|줘|찍)`, "말고", "빼고", "제외", "생략", "괜찮", "됐어", "됐습니다"),
);
const CONJ = new RegExp(String.raw`(?:^|\s)(?:and|or|y|o|et|ou|и|или|а|و|او)(?:\s|$)|[,/+&]|그리고|하고|이랑|랑|및|과\s|와\s`, "u");
const MEDIA_JOIN = new RegExp(String.raw`^\s*(?:,|&|/|\+|and|or|и|или|y|o|et|ou|و|او|이랑|랑|하고|과|와|및|그리고)?\s*$`, "u");

const POLITE_EDGE = String.raw`(?:please|pls|plz|пожалуйста|por\s+favor|svp|من\s+فضلك)`;
/** A whole message that is an opt-out keyword (the AUTO AUCTION ANALYSIS list plus Korean). */
const OPT_OUT_WHOLE = new RegExp(
  foldPattern(String.raw`^(?:${POLITE_EDGE}\s+)?(?:stop(?:\s?all)?|unsubscribe|opt\s?out|cancel\s+subscription|arret|arrete|arretez|стоп|отписаться|отписка|отпишите|توقف|الغاء\s+الاشتراك|parar|sair|baja|darme\s+de\s+baja|desuscribir(?:me)?|cancelar\s+suscripcion|desabonner|se\s+desabonner|(?<ad>광고\s?)?(?:수신\s?거부|수신\s?차단)(?:\s?(?:합니다|할게요|해\s?주세요|요))?)(?:\s+${POLITE_EDGE})?$`),
  "u",
);
/** Opt-out phrases inside a longer message. */
const OPT_OUT_PHRASE = rx(
  lat(
    "unsubscribe me", "please unsubscribe", String.raw`remove\s+me\s+from\s+(?:your|the|this)\s+(?:list|mailing\s+list|contacts|broadcast)`,
    String.raw`stop\s+(?:sending|messaging|texting|contacting|writing\s+to)(?:\s+(?:me|us))?`,
    String.raw`(?:don'?t|do\s+not)\s+(?:message|text|contact|write\s+to)\s+(?:me|us)`,
    String.raw`no\s+more\s+(?:messages|offers|ads|promotions|marketing)`, String.raw`opt[\s-]?out`,
    "darme de baja", "dar de baja", String.raw`no\s+me\s+(?:envien|manden|escriban)\s+mas`, "desinscribirme", "me desabonner", "desabonnez-moi", "ne plus recevoir", String.raw`arretez\s+de\s+m'envoyer`,
  ),
  cyr("отпишите", "отписаться", "отпишись", String.raw`больше\s+не\s+(?:пишите|присылайте|отправляйте|беспокойте)`, String.raw`прекратите\s+(?:рассылку|присылать|писать)`, String.raw`уберите\s+меня`),
  ara("الغاء الاشتراك", String.raw`توقفوا\s+عن\s+(?:ال)?ارسال`, String.raw`لا\s+ترسلوا`, String.raw`اوقفوا\s+(?:ال)?رسائل`),
  kor(String.raw`수신\s?거부`, String.raw`수신\s?차단`, String.raw`그만\s?보내`, String.raw`보내지\s?마`, String.raw`연락\s?하지\s?마`, String.raw`연락\s?그만`, String.raw`광고\s?(?:그만|사절|거부)`),
);
const OPT_OUT_NEG = rx(lat(String.raw`don'?t`, "do not", "never", "no"), cyrw("не"));
const AD_WORD = rx(
  lat("offers?", "ads?", "adverts?", "advertising", "promotions?", "promos?", "marketing", "newsletters?", "ofertas?", "publicidad", "promociones", "publicite", "offres?"),
  cyr("реклам", "рассылк", "предложени"),
  ara("اعلان", "اعلانات", "عروض"),
  kor("광고", "홍보", "마케팅", "프로모션"),
);

// item references
const LOT_REF = new RegExp(
  foldPattern(String.raw`(?:(?<!${B_LAT})(?<!(?:^|\s)a\s)(?:lots?|lotes?)|(?<!${B_CYR})лот(?:ы|а|у|ом|е|ов)?|로트)\s*(?:no\.?|#|№|n[°º]|number)?\s*(?<nums>\d{1,5}(?:\s*(?:,|&|and|и|y|et|و)\s*\d{1,5})*)(?!\d)`),
  "gu",
);
const INDEX_REF = new RegExp(
  foldPattern([
    String.raw`(?<![\p{L}\p{Nd}_&])#\s?(?<hash>\d{1,4})(?!\d)`,
    String.raw`(?:№|n[°º]|(?<!${B_LAT})no\.|(?<!${B_LAT})number|(?<!${B_CYR})номер|(?<!${AR_LETTER})رقم)\s*(?<num>\d{1,4})(?!\d)`,
    String.raw`(?<!\d)(?<beon>\d{1,3})\s?번(?:째)?(?!호)(?!\s?(?:이나|씩|정도|이상|연락|전화|문의|말씀|물어|만에|했|봤|보냈|째\s?(?:연락|문의|전화)))`,
  ].join("|")),
  "gu",
);
const ORDINAL_REF = new RegExp(
  foldPattern([
    String.raw`(?<!${B_LAT})(?<en>first|second|third|fourth|fifth|1st|2nd|3rd|4th|5th)\s+(?:one|car|option|lot|vehicle|truck|unit)(?!${B_LAT})`,
    String.raw`(?<!${B_CYR})(?<ru>перв|втор|трет|четверт|пят)${CY}\s+(?:вариант|лот|машин|авто)`,
    String.raw`(?<ko>첫|두|세|네|다섯)\s?번째(?!\s?(?:연락|문의|전화|말씀))`,
    String.raw`(?<!${B_LAT})(?<es>primer|primera|primero|segund[oa]|tercer[oa]?|cuart[oa]|quint[oa])\s+(?:opcion|carro|coche|auto|lote|vehiculo)`,
    String.raw`(?<!${B_LAT})(?<fr>premier|premiere|deuxieme|seconde?|troisieme|quatrieme|cinquieme)\s+(?:option|voiture|vehicule|lot)`,
  ].join("|")),
  "gu",
);
const ORDINAL_VALUE: Readonly<Record<string, number>> = {
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, "1st": 1, "2nd": 2, "3rd": 3, "4th": 4, "5th": 5,
  перв: 1, втор: 2, трет: 3, четверт: 4, пят: 5,
  첫: 1, 두: 2, 세: 3, 네: 4, 다섯: 5,
  primer: 1, primera: 1, primero: 1, segundo: 2, segunda: 2, tercer: 3, tercero: 3, tercera: 3, cuarto: 4, cuarta: 4, quinto: 5, quinta: 5,
  premier: 1, premiere: 1, deuxieme: 2, seconde: 2, troisieme: 3, quatrieme: 4, cinquieme: 5,
};
/** A whole message of one- or two-digit numbers: a selection from our last list ("1, 3", "#2"). */
const NUMERIC_SELECTION = /^\s*#?\d{1,2}(?:\s*(?:,|and|&|и|y|و|\/|\s)\s*#?\d{1,2})*\s*[.!]?\s*$/u;

// ---------------------------------------------------------------------------------------------
// analysis of one message

interface Span {
  start: number;
  end: number;
}

interface Segment {
  where: "text" | "caption";
  attachment?: number;
  start: number;
  end: number;
}

const countWords = (s: string): number => (s.match(/[\p{L}\p{N}]+/gu) ?? []).length;
const overlaps = (a: Span, b: Span): boolean => a.start < b.end && b.start < a.end;

class Analysis {
  readonly raw: string;
  readonly f: Folded;
  readonly t: string;
  readonly segments: Segment[] = [];
  readonly sentences: Span[] = [];
  readonly attachments: ReadonlyArray<MessageAttachment>;
  private readonly cache = new Map<RegExp, Span[]>();

  constructor(input: ClassifyInput) {
    let raw = "";
    const add = (s: string | null | undefined, where: Segment["where"], attachment?: number) => {
      if (!s || !s.trim()) return;
      if (raw) raw += "\n";
      this.segments.push({ where, ...(attachment === undefined ? {} : { attachment }), start: raw.length, end: raw.length + s.length });
      raw += s;
    };
    add(input.text, "text");
    this.attachments = input.attachments ?? [];
    this.attachments.forEach((a, i) => {
      if (a.caption && a.caption.trim() !== (input.text ?? "").trim()) add(a.caption, "caption", i);
    });
    this.raw = raw;
    this.f = fold(raw);
    this.t = this.f.text;
    // a sentence ends after . ! ? ; … or a line break; the punctuation belongs to the sentence it ends
    let start = 0;
    for (const m of this.t.matchAll(/[!?？؟;…。\n]+|\.(?=\s|$)/gu)) {
      const end = m.index + m[0].length;
      if (end > start) this.sentences.push({ start, end });
      start = end;
    }
    if (start < this.t.length) this.sentences.push({ start, end: this.t.length });
  }

  find(re: RegExp): Span[] {
    let spans = this.cache.get(re);
    if (!spans) {
      spans = [...this.t.matchAll(re)].filter((m) => m[0].length > 0).map((m) => ({ start: m.index, end: m.index + m[0].length }));
      this.cache.set(re, spans);
    }
    return spans;
  }

  sentence(pos: number): Span {
    return this.sentences.find((s) => pos >= s.start && pos < s.end) ?? { start: 0, end: this.t.length };
  }

  sameSentence(a: Span, b: Span): boolean {
    const s = this.sentence(a.start);
    return b.start >= s.start && b.end <= s.end;
  }

  inSentence(re: RegExp, s: Span): Span[] {
    return this.find(re).filter((c) => c.start >= s.start && c.end <= s.end);
  }

  /**
   * A match of `re` in m's sentence that ends at most `maxWords` words before m. Only the nearest
   * match is checked: a farther one's gap holds the nearer gap, so it has as many words or more and
   * the same commas (checking every match made one long message cubic: ~10 s for 4096 characters).
   */
  before(re: RegExp, m: Span, maxWords: number, noComma = false): Span | null {
    const s = this.sentence(m.start);
    const spans = this.find(re);
    // find() spans are in text order and never overlap
    for (let i = spans.length - 1; i >= 0; i -= 1) {
      const c = spans[i]!;
      if (c.end > m.start) continue;
      if (c.start < s.start) return null;
      return this.gapOk(this.t.slice(c.end, m.start), maxWords, noComma) ? c : null;
    }
    return null;
  }

  /** A match of `re` in m's sentence that starts at most `maxWords` words after m (the nearest only, as in before()). */
  after(re: RegExp, m: Span, maxWords: number, noComma = false): Span | null {
    const s = this.sentence(m.start);
    for (const c of this.find(re)) {
      if (c.start < m.end) continue;
      if (c.end > s.end) return null;
      return this.gapOk(this.t.slice(m.end, c.start), maxWords, noComma) ? c : null;
    }
    return null;
  }

  private gapOk(gap: string, maxWords: number, noComma: boolean): boolean {
    return !(noComma && /[,;:]/u.test(gap)) && countWords(gap) <= maxWords;
  }

  /** The message is the mention alone, maybe with a Korean ending ("Video", "фото", "사진요"). */
  bare(m: Span): boolean {
    const rest = (this.t.slice(0, m.start) + " " + this.t.slice(m.end)).replace(/[^\p{L}\p{N}]+/gu, "");
    return /^(?:요|은요|는요|이요|도요|좀)?$/u.test(rest);
  }

  isQuestion(s: Span): boolean {
    return QUESTION.test(this.t.slice(s.start, s.end));
  }

  negated(m: Span): boolean {
    const s = this.sentence(m.start);
    if (!this.isQuestion(s) && this.before(NEG_TIGHT, m, 1, true)) return true;
    return Boolean(this.before(NEG_BEFORE, m, 3, true) ?? this.after(NEG_AFTER, m, 2, true));
  }

  evidence(span: Span): EvidenceSpan {
    const [rs, re] = originalSpan(this.f, span.start, span.end);
    const seg = this.segments.find((g) => rs >= g.start && rs < g.end) ?? this.segments[0]!;
    const start = rs - seg.start;
    const end = Math.min(re, seg.end) - seg.start;
    return {
      where: seg.where,
      ...(seg.attachment === undefined ? {} : { attachment: seg.attachment }),
      start,
      end,
      text: this.raw.slice(seg.start + start, seg.start + end),
    };
  }
}

/** Mentions of a lexicon, longer first, with overlaps of a lower priority dropped. */
function mentions<K extends string>(a: Analysis, lex: ReadonlyArray<readonly [K, RegExp]>, byPriority = false): Array<Span & { kind: K }> {
  const all = lex.flatMap(([kind, re], prio) => a.find(re).map((s) => ({ ...s, kind, prio })));
  all.sort((x, y) => (byPriority ? x.prio - y.prio : 0) || y.end - y.start - (x.end - x.start) || x.start - y.start);
  const kept: Array<Span & { kind: K; prio: number }> = [];
  for (const m of all) if (!kept.some((k) => overlaps(k, m))) kept.push(m);
  return kept.sort((x, y) => x.start - y.start).map(({ start, end, kind }) => ({ start, end, kind }));
}

interface Media extends Span {
  medium: "photo" | "video";
  objects: Array<Span & { kind: FileObject; part?: FilePart }>;
  consumedBy: (Span & { kind: DocKind | "payment" }) | null;
}

const clamp = (x: number): number => Math.round(Math.min(0.99, Math.max(0.01, x)) * 100) / 100;

function hit(label: MessageLabel, confidence: number, a: Analysis, spans: Span[], extra: Partial<LabelHit> = {}): LabelHit {
  const uniq = [...new Map(spans.map((s) => [`${s.start}:${s.end}`, s])).values()].sort((x, y) => x.start - y.start);
  return { label, confidence: clamp(confidence), source: "rules", sources: { rules: clamp(confidence) }, evidence: uniq.map((s) => a.evidence(s)), ...extra };
}

/**
 * How strongly the sentence asks for the mentioned file or document: 3 a request verb, 2 a question,
 * "please", "only", a named object or "more", 1 the mention is the whole message, null no request.
 */
function demandLevel(a: Analysis, m: Span, hasObject: boolean): number | null {
  if (a.negated(m)) return null;
  const more = a.before(MORE_BEFORE, m, 2) ?? a.after(MORE_AFTER, m, 0);
  if (!more && (a.before(RECEIVED_BEFORE, m, 2) ?? a.after(RECEIVED_AFTER, m, 2) ?? a.before(SELF_BEFORE, m, 3) ?? a.after(SELF_AFTER, m, 2))) return null;
  const s = a.sentence(m.start);
  if (a.inSentence(DEMAND, s).length) return 3;
  const only = a.before(ONLY_BEFORE, m, 0) ?? a.after(ONLY_AFTER, m, 0);
  if (a.inSentence(POLITE, s).length || a.isQuestion(s) || hasObject || more || only) return 2;
  return a.bare(m) ? 1 : null;
}

function wholeOptOut(a: Analysis, text: string): LabelHit | null {
  const f = fold(text);
  const norm = f.text.replace(/[^\p{L}\p{N}\s']/gu, " ").replace(/\s+/gu, " ").trim();
  const m = OPT_OUT_WHOLE.exec(norm);
  if (!m) return null;
  const span = { start: 0, end: a.t.length };
  const scope: OptOutScope = m.groups?.["ad"] ? "marketing" : "all";
  const h = hit("other.opt_out", 0.98, a, [span], { opt_out_scope: scope });
  // the whole message is the evidence, trimmed of surrounding spaces
  const ev = h.evidence[0];
  if (ev) {
    const lead = ev.text.length - ev.text.trimStart().length;
    ev.start += lead;
    ev.text = ev.text.trim();
    ev.end = ev.start + ev.text.length;
  }
  return h;
}

/** Item references in the message ("lot 3", "#2", "3번", "№ 2", "the second one", a bare "1, 3"). */
function findRefs(a: Analysis): ItemRef[] {
  const out: ItemRef[] = [];
  const seen = new Set<string>();
  const push = (kind: ItemRef["kind"], value: string, span: Span) => {
    const key = `${kind}:${value}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ kind, value, evidence: a.evidence(span) });
  };
  for (const m of a.t.matchAll(LOT_REF)) {
    const span = { start: m.index, end: m.index + m[0].length };
    for (const n of (m.groups?.["nums"] ?? "").match(/\d+/gu) ?? []) push("lot", n, span);
  }
  for (const m of a.t.matchAll(INDEX_REF)) {
    const g = m.groups ?? {};
    const value = g["hash"] ?? g["num"] ?? g["beon"];
    if (value) push("index", String(Number(value)), { start: m.index, end: m.index + m[0].length });
  }
  for (const m of a.t.matchAll(ORDINAL_REF)) {
    const g = m.groups ?? {};
    const word = g["en"] ?? g["ru"] ?? g["ko"] ?? g["es"] ?? g["fr"];
    const value = word ? ORDINAL_VALUE[word] : undefined;
    if (value) push("index", String(value), { start: m.index, end: m.index + m[0].length });
  }
  if (a.segments.length && NUMERIC_SELECTION.test(a.t)) {
    for (const m of a.t.matchAll(/\d{1,2}/gu)) push("index", String(Number(m[0])), { start: m.index, end: m.index + m[0].length });
  }
  return out;
}

const FILE_OBJECT_ORDER: readonly FileObject[] = ["engine", "exterior", "interior", "part"];
const CONTENT_GROUPS = new Set(["inquiry", "file", "doc", "fund"]);
const isContent = (label: MessageLabel): boolean => CONTENT_GROUPS.has(label.split(".")[0]!);

/** Keyword-rule classification of one message (text, captions and attachment types). */
export function classifyMessage(input: ClassifyInput | string): MessageClassification {
  const msg: ClassifyInput = typeof input === "string" ? { text: input } : input;
  const a = new Analysis(msg);
  const attachments = a.attachments;
  const visual = attachments.map((x, i) => [x, i] as const).filter(([x]) => x.type === "image" || x.type === "document");

  if (msg.text) {
    const optOut = wholeOptOut(a, msg.text);
    if (optOut) return { labels: [optOut], refs: [] };
  }

  const refs = findRefs(a);
  const vehicles = vehicleSpans(a);
  const hits: LabelHit[] = [];

  // ---- media, objects, documents
  const calls = a.find(VIDEO_CALL);
  const media: Media[] = [
    ...a.find(PHOTO).map((s) => ({ ...s, medium: "photo" as const })),
    ...a.find(VIDEO).map((s) => ({ ...s, medium: "video" as const })),
  ]
    .filter((m) => !calls.some((c) => overlaps(c, m)))
    .sort((x, y) => x.start - y.start)
    .map((m) => ({ ...m, objects: [], consumedBy: null }));
  const objects: Array<Span & { kind: FileObject; part?: FilePart }> = [
    ...mentions(a, OBJECT_LEX).map((o) => ({ start: o.start, end: o.end, kind: o.kind as FileObject })),
    ...mentions(a, PART_LEX).map((p) => ({ start: p.start, end: p.end, kind: "part" as const, part: p.kind })),
  ].filter((o) => !media.some((m) => overlaps(m, o)));
  const docs = mentions(a, DOC_LEX, true).filter((d) => !media.some((m) => overlaps(m, d)));
  const proofs = a.find(PROOF);
  const payWords = a.find(PAYMENT_WORD);

  // an object belongs to the nearest media mention of its sentence; a conjunction between them costs extra
  const gapCost = (x: Span, y: Span): number => {
    const [l, r] = x.end <= y.start ? [x, y] : [y, x];
    const gap = a.t.slice(l.end, r.start);
    return gap.length + (CONJ.test(gap) ? 20 : 0);
  };
  for (const o of objects) {
    let best: Media | null = null;
    for (const m of media) if (a.sameSentence(m, o) && (!best || gapCost(m, o) < gapCost(best, o))) best = m;
    best?.objects.push(o);
  }
  // "photos and video of the engine": media joined only by a conjunction share their objects
  for (let i = 0; i + 1 < media.length; i += 1) {
    const [x, y] = [media[i]!, media[i + 1]!];
    if (a.sameSentence(x, y) && MEDIA_JOIN.test(a.t.slice(x.end, y.start))) {
      const shared = [...x.objects, ...y.objects];
      x.objects = shared;
      y.objects = [...shared];
    }
  }
  // a photo OF a document or a payment is that document or payment
  const nouns: Array<Span & { kind: DocKind | "payment" }> = [
    ...docs,
    ...proofs.map((p) => ({ ...p, kind: "payment" as const })),
    ...payWords.filter((p) => !proofs.some((q) => overlaps(p, q))).map((p) => ({ ...p, kind: "payment" as const })),
  ];
  for (const m of media) {
    let best: (Span & { kind: DocKind | "payment" }) | null = null;
    for (const n of nouns) {
      if (!a.sameSentence(m, n)) continue;
      const [l, r] = m.end <= n.start ? [m, n] : [n, m];
      const gap = a.t.slice(l.end, r.start);
      if (gap.length > 14 || CONJ.test(gap)) continue;
      if (!best || gapCost(m, n) < gapCost(m, best)) best = n;
    }
    const nearestObject = Math.min(...m.objects.map((o) => gapCost(m, o)), Infinity);
    if (best && gapCost(m, best) < nearestObject) m.consumedBy = best;
  }

  // ---- file requests
  for (const medium of ["photo", "video"] as const) {
    let conf = 0;
    const spans: Span[] = [];
    const objs = new Set<FileObject>();
    const parts = new Set<FilePart>();
    for (const m of media) {
      if (m.medium !== medium || m.consumedBy) continue;
      const level = demandLevel(a, m, m.objects.length > 0);
      if (level === null) continue;
      conf = Math.max(conf, 0.7 + (m.objects.length ? 0.12 : 0) + (level === 3 ? 0.1 : level === 2 ? 0.05 : 0));
      spans.push(m, ...m.objects);
      for (const o of m.objects) {
        objs.add(o.kind);
        if (o.part) parts.add(o.part);
      }
    }
    if (conf > 0) {
      hits.push(
        hit(medium === "photo" ? "file.photo" : "file.video", conf, a, spans, {
          objects: [...objs].sort((x, y) => FILE_OBJECT_ORDER.indexOf(x) - FILE_OBJECT_ORDER.indexOf(y)),
          ...(parts.size ? { parts: [...parts] } : {}),
        }),
      );
    }
  }

  // ---- document requests
  const DOC_LABEL: Readonly<Record<Exclude<DocKind, "foreign">, MessageLabel>> = {
    contract: "doc.contract",
    registration: "doc.registration",
    deregistration: "doc.deregistration",
    export_declaration: "doc.export_declaration",
  };
  for (const kind of ["contract", "registration", "deregistration", "export_declaration"] as const) {
    let conf = 0;
    const spans: Span[] = [];
    for (const d of docs) {
      if (d.kind !== kind) continue;
      const level = demandLevel(a, d, false);
      if (level === null) continue;
      conf = Math.max(conf, level === 3 ? 0.88 : level === 2 ? 0.78 : 0.7);
      spans.push(d, ...media.filter((m) => m.consumedBy === d));
    }
    if (conf > 0) hits.push(hit(DOC_LABEL[kind], conf, a, spans));
  }

  // ---- payment
  {
    const spans: Span[] = [];
    const fileEvidence: EvidenceSpan[] = [];
    let proof = 0;
    let notice = 0;
    for (const p of proofs) {
      if (a.negated(p)) continue;
      proof = Math.max(proof, 0.9);
      spans.push(p);
    }
    for (const n of a.find(NOTICE)) {
      const s = a.sentence(n.start);
      if (a.isQuestion(s) && !/did\s+you|получили|받으셨|وصل/u.test(a.t.slice(s.start, s.end))) continue;
      if (a.before(NEG_TIGHT, n, 1, true)) continue;
      notice = Math.max(notice, 0.85);
      spans.push(n);
    }
    for (const m of media) {
      if (m.consumedBy?.kind !== "payment" || a.negated(m)) continue;
      proof = Math.max(proof, 0.75);
      spans.push(m, m.consumedBy);
    }
    if (visual.length) {
      const words = payWords.filter((p) => !a.negated(p));
      if (notice || words.length) {
        proof = Math.max(proof, notice ? 0.88 : 0.8);
        spans.push(...words);
      }
      for (const [x, i] of visual) {
        const name = fold(x.filename ?? "");
        const fm = PROOF_FILENAME.exec(name.text);
        if (!fm) continue;
        proof = Math.max(proof, 0.8);
        const [start, end] = originalSpan(name, fm.index, fm.index + fm[0].length);
        fileEvidence.push({ where: "filename", attachment: i, start, end, text: (x.filename ?? "").slice(start, end) });
      }
    }
    if (proof || notice) {
      const h = hit("fund.transfer", Math.max(proof, notice), a, spans, { transfer: proof ? "proof" : "notice" });
      h.evidence.push(...fileEvidence);
      hits.push(h);
    }
  }

  // ---- price
  {
    const stops = a.find(PRICE_STOP);
    const cues = a.find(PRICE).filter((p) => !stops.some((s) => overlaps(s, p)) && !a.negated(p));
    if (cues.length) {
      const shipping = cues.flatMap((c) => a.inSentence(SHIPPING, a.sentence(c.start)));
      const conf = shipping.length ? 0.75 : vehicles.length || refs.length ? 0.9 : 0.8;
      hits.push(hit("inquiry.price", conf, a, [...cues, ...shipping], { topic: shipping.length ? "shipping" : "vehicle" }));
    }
  }

  // ---- stock
  {
    const governed = [...media, ...docs, ...a.find(PRICE)];
    // a cue that asks for a file, a document or a price is no stock question ("есть видео?", "영상 있나요")
    const isGoverned = (c: Span) =>
      governed.some(
        (x) =>
          a.sameSentence(c, x) &&
          ((x.start >= c.end && countWords(a.t.slice(c.end, x.start)) <= 2) ||
            (x.end <= c.start && !/[,.;:!?]/u.test(a.t.slice(x.end, c.start)) && countWords(a.t.slice(x.end, c.start)) <= 1)),
      );
    const strong = a.find(STOCK_STRONG).filter((c) => !a.negated(c) && !isGoverned(c));
    const weak = a.find(STOCK_WEAK).filter((c) => !strong.some((s) => overlaps(s, c)) && !a.negated(c) && !isGoverned(c));
    const image = attachments.some((x) => x.type === "image");
    if (strong.length) hits.push(hit("inquiry.stock", vehicles.length ? 0.9 : 0.85, a, [...strong, ...weak, ...vehicles]));
    else if (weak.length && (vehicles.length || refs.length || image)) hits.push(hit("inquiry.stock", vehicles.length ? 0.75 : 0.65, a, [...weak, ...vehicles]));
  }

  // ---- opt-out phrase inside a longer message
  {
    const phrases = a.find(OPT_OUT_PHRASE).filter((p) => !a.before(OPT_OUT_NEG, p, 1));
    if (phrases.length) {
      const ads = phrases.flatMap((p) => a.inSentence(AD_WORD, a.sentence(p.start)));
      hits.push(hit("other.opt_out", 0.85, a, [...phrases, ...ads], { opt_out_scope: ads.length ? "marketing" : "all" }));
    }
  }

  // ---- greeting / thanks only when nothing else was asked
  if (!hits.some((h) => isContent(h.label))) {
    const greet = a.find(GREETING);
    const declines = a.find(DECLINE);
    const thanks = a.find(THANKS).filter((t) => !declines.some((d) => overlaps(d, t)));
    const ty = /^\s*(?:ty|tq|thx)\s*[.!]*\s*$/u.exec(a.t);
    if (greet.length) hits.push(hit("other.greeting", 0.9, a, greet));
    if (thanks.length) hits.push(hit("other.thanks", 0.9, a, thanks));
    else if (ty) hits.push(hit("other.thanks", 0.8, a, [{ start: 0, end: a.t.trimEnd().length }]));
  }
  if (!hits.length) hits.push({ label: "other.unknown", confidence: 0.5, source: "rules", sources: { rules: 0.5 }, evidence: [] });

  hits.sort((x, y) => MESSAGE_LABELS.indexOf(x.label) - MESSAGE_LABELS.indexOf(y.label));
  return { labels: hits, refs };
}

/** Makes, models (the parser's aliases and a few more), car words and model years. */
function vehicleSpans(a: Analysis): Span[] {
  const blanked = a.t.replace(ALIAS_STOP, (m) => " ".repeat(m.length));
  const found = [...blanked.matchAll(VEHICLE_ALIAS)].map((m) => ({ start: m.index, end: m.index + m[0].length }));
  for (const re of [VEHICLE_EXTRA, VEHICLE_WORD, MODEL_YEAR]) for (const w of a.find(re)) if (!found.some((x) => overlaps(x, w))) found.push(w);
  return found.sort((x, y) => x.start - y.start);
}

/** True for a whole-message opt-out keyword (STOP, UNSUBSCRIBE, СТОП, 수신거부 …). */
export function isOptOutKeyword(text: string): boolean {
  return classifyMessage({ text }).labels.some((h) => h.label === "other.opt_out" && h.confidence >= 0.95);
}
