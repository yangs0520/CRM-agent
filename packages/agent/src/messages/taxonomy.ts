/**
 * Message types of the customer message log (impl-decisions R6, docs/ui-drafts/message-log.html).
 *
 * Stable ids - stored in the CRM DB and in labelled datasets, so an id is never renamed; a new
 * type gets a new id. A message carries any number of labels; each label has its evidence, a
 * confidence and the source that set it. `other.greeting` / `other.thanks` mark a message with no
 * other content, `other.unknown` one nothing recognised, and `other.opt_out` is a consent event
 * (recorded as a withdrawal by the caller) that stands next to any other label.
 */
export const MESSAGE_LABELS = [
  "inquiry.stock",
  "inquiry.price",
  "file.photo",
  "file.video",
  "doc.contract",
  "doc.registration",
  "doc.deregistration",
  "doc.export_declaration",
  "fund.transfer",
  "other.greeting",
  "other.thanks",
  "other.opt_out",
  "other.unknown",
] as const;
export type MessageLabel = (typeof MESSAGE_LABELS)[number];

export const LABEL_GROUPS = ["inquiry", "demand_file", "demand_document", "transfer_fund", "other"] as const;
export type LabelGroup = (typeof LABEL_GROUPS)[number];

export const LABEL_GROUP: Readonly<Record<MessageLabel, LabelGroup>> = {
  "inquiry.stock": "inquiry",
  "inquiry.price": "inquiry",
  "file.photo": "demand_file",
  "file.video": "demand_file",
  "doc.contract": "demand_document",
  "doc.registration": "demand_document",
  "doc.deregistration": "demand_document",
  "doc.export_declaration": "demand_document",
  "fund.transfer": "transfer_fund",
  "other.greeting": "other",
  "other.thanks": "other",
  "other.opt_out": "other",
  "other.unknown": "other",
};

/** Who set a label: keyword rules, the learned model, a labelling pass in a Claude session, the single-message Claude action, or staff. */
export const LABEL_SOURCES = ["rules", "learned", "claude-session", "claude", "manual"] as const;
export type LabelSource = (typeof LABEL_SOURCES)[number];

/** What a requested photo or video should show (file.*). */
export const FILE_OBJECTS = ["engine", "exterior", "interior", "part"] as const;
export type FileObject = (typeof FILE_OBJECTS)[number];

/** The specific parts a file request can name; any of them sets the object "part". */
export const FILE_PARTS = [
  "front_bumper",
  "rear_bumper",
  "bumper",
  "headlight",
  "taillight",
  "door",
  "hood",
  "trunk",
  "roof",
  "fender",
  "wheel",
  "tire",
  "mirror",
  "windshield",
  "underbody",
  "frame",
  "gearbox",
  "dashboard",
  "odometer",
  "seat",
  "vin",
  "damage",
] as const;
export type FilePart = (typeof FILE_PARTS)[number];

/** fund.transfer: the customer says a payment was made (notice), or sends / attaches its proof. */
export const TRANSFER_KINDS = ["notice", "proof"] as const;
export type TransferKind = (typeof TRANSFER_KINDS)[number];

/** other.opt_out: "all" (STOP, 수신거부 …) or "marketing" (광고 수신거부, "no more offers"); whatsapp-design §7.3. */
export const OPT_OUT_SCOPES = ["all", "marketing"] as const;
export type OptOutScope = (typeof OPT_OUT_SCOPES)[number];

/** inquiry.price: the vehicle's price, or shipping / freight ("Сколько стоит доставка", CIF). */
export const PRICE_TOPICS = ["vehicle", "shipping"] as const;
export type PriceTopic = (typeof PRICE_TOPICS)[number];

export type DisplayLanguage = "ko" | "en";
interface Display {
  ko: string;
  en: string;
}

/** Group names as on the UI tiles ("문의 Inquiry") and the chip colour class of the draft. */
export const GROUP_DISPLAY: Readonly<Record<LabelGroup, Display & { chip_class: string }>> = {
  inquiry: { ko: "문의", en: "Inquiry", chip_class: "c-inq" },
  demand_file: { ko: "파일 요청", en: "Demand file", chip_class: "c-file" },
  demand_document: { ko: "서류 요청", en: "Demand document", chip_class: "c-doc" },
  transfer_fund: { ko: "송금", en: "Transfer fund", chip_class: "c-fund" },
  other: { ko: "기타", en: "Other", chip_class: "c-other" },
};

/** Chip head ("파일") and detail ("영상") of each label; fund.transfer has no detail of its own. */
export const LABEL_DISPLAY: Readonly<Record<MessageLabel, { head: Display; detail: Display | null }>> = {
  "inquiry.stock": { head: { ko: "문의", en: "Inquiry" }, detail: { ko: "재고", en: "stock" } },
  "inquiry.price": { head: { ko: "문의", en: "Inquiry" }, detail: { ko: "가격", en: "price" } },
  "file.photo": { head: { ko: "파일", en: "File" }, detail: { ko: "사진", en: "photo" } },
  "file.video": { head: { ko: "파일", en: "File" }, detail: { ko: "영상", en: "video" } },
  "doc.contract": { head: { ko: "서류", en: "Document" }, detail: { ko: "계약서", en: "contract" } },
  "doc.registration": { head: { ko: "서류", en: "Document" }, detail: { ko: "자동차등록증", en: "car registration" } },
  "doc.deregistration": { head: { ko: "서류", en: "Document" }, detail: { ko: "말소증", en: "car deregistration" } },
  "doc.export_declaration": { head: { ko: "서류", en: "Document" }, detail: { ko: "수출신고필증", en: "export declaration" } },
  "fund.transfer": { head: { ko: "송금", en: "Transfer fund" }, detail: null },
  "other.greeting": { head: { ko: "기타", en: "Other" }, detail: { ko: "인사", en: "greeting" } },
  "other.thanks": { head: { ko: "기타", en: "Other" }, detail: { ko: "감사", en: "thanks" } },
  "other.opt_out": { head: { ko: "기타", en: "Other" }, detail: { ko: "수신 거부", en: "opt-out" } },
  "other.unknown": { head: { ko: "기타", en: "Other" }, detail: { ko: "미분류", en: "unclassified" } },
};

export const FILE_OBJECT_DISPLAY: Readonly<Record<FileObject, Display>> = {
  engine: { ko: "엔진", en: "engine" },
  exterior: { ko: "외관", en: "exterior" },
  interior: { ko: "실내", en: "interior" },
  part: { ko: "특정 부위", en: "specific part" },
};

export const FILE_PART_DISPLAY: Readonly<Record<FilePart, Display>> = {
  front_bumper: { ko: "앞 범퍼", en: "front bumper" },
  rear_bumper: { ko: "뒤 범퍼", en: "rear bumper" },
  bumper: { ko: "범퍼", en: "bumper" },
  headlight: { ko: "헤드램프", en: "headlight" },
  taillight: { ko: "후미등", en: "tail light" },
  door: { ko: "도어", en: "door" },
  hood: { ko: "보닛", en: "hood" },
  trunk: { ko: "트렁크", en: "trunk" },
  roof: { ko: "지붕", en: "roof" },
  fender: { ko: "펜더", en: "fender" },
  wheel: { ko: "휠", en: "wheel" },
  tire: { ko: "타이어", en: "tyre" },
  mirror: { ko: "사이드미러", en: "side mirror" },
  windshield: { ko: "앞유리", en: "windshield" },
  underbody: { ko: "하부", en: "underbody" },
  frame: { ko: "프레임", en: "frame" },
  gearbox: { ko: "변속기", en: "gearbox" },
  dashboard: { ko: "대시보드", en: "dashboard" },
  odometer: { ko: "계기판", en: "odometer" },
  seat: { ko: "시트", en: "seats" },
  vin: { ko: "차대번호", en: "VIN" },
  damage: { ko: "흠집·손상", en: "damage" },
};

export const TRANSFER_KIND_DISPLAY: Readonly<Record<TransferKind, Display>> = {
  notice: { ko: "송금 알림", en: "notice" },
  proof: { ko: "증빙 첨부", en: "proof attached" },
};

export const OPT_OUT_SCOPE_DISPLAY: Readonly<Record<OptOutScope, Display>> = {
  all: { ko: "전체", en: "all" },
  marketing: { ko: "광고", en: "marketing" },
};

export const PRICE_TOPIC_DISPLAY: Readonly<Record<PriceTopic, Display>> = {
  vehicle: { ko: "차량", en: "vehicle" },
  shipping: { ko: "운송비", en: "shipping" },
};

/** As in the draft's "분류 출처" filter and the source column ("규칙 0.92"). */
export const LABEL_SOURCE_DISPLAY: Readonly<Record<LabelSource, Display>> = {
  rules: { ko: "규칙", en: "rules" },
  learned: { ko: "학습", en: "learned" },
  "claude-session": { ko: "Claude 세션", en: "Claude session" },
  claude: { ko: "Claude", en: "Claude" },
  manual: { ko: "수동", en: "manual" },
};

export function isMessageLabel(value: unknown): value is MessageLabel {
  return typeof value === "string" && (MESSAGE_LABELS as readonly string[]).includes(value);
}

export function isLabelSource(value: unknown): value is LabelSource {
  return typeof value === "string" && (LABEL_SOURCES as readonly string[]).includes(value);
}

/** The fields a chip shows besides the label id. */
export interface LabelChipFields {
  label: MessageLabel;
  objects?: readonly FileObject[];
  parts?: readonly FilePart[];
  transfer?: TransferKind;
  opt_out_scope?: OptOutScope;
}

/**
 * Chip text as in the draft: "파일 · 영상 · 엔진", "파일 · 사진 · 특정 부위: 앞 범퍼", "송금 · 증빙 첨부",
 * "문의 · 가격", "기타 · 수신 거부"; English with `lang` "en".
 */
export function labelChip(hit: LabelChipFields, lang: DisplayLanguage = "ko"): string {
  const d = LABEL_DISPLAY[hit.label];
  const bits = [d.head[lang]];
  if (d.detail) bits.push(d.detail[lang]);
  if (hit.label === "fund.transfer" && hit.transfer) bits.push(TRANSFER_KIND_DISPLAY[hit.transfer][lang]);
  if (LABEL_GROUP[hit.label] === "demand_file" && hit.objects?.length) {
    const objects = hit.objects.map((o) =>
      o === "part" && hit.parts?.length
        ? `${FILE_OBJECT_DISPLAY.part[lang]}: ${hit.parts.map((p) => FILE_PART_DISPLAY[p][lang]).join(", ")}`
        : FILE_OBJECT_DISPLAY[o][lang],
    );
    bits.push(objects.join(" + "));
  }
  if (hit.label === "other.opt_out" && hit.opt_out_scope === "marketing") bits.push(OPT_OUT_SCOPE_DISPLAY.marketing[lang]);
  return bits.join(" · ");
}

/** Filter option text as in the draft's 분류 select ("문의 — 재고", "파일 요청 — 사진", "송금", "기타 — 인사"). */
export function labelOption(label: MessageLabel, lang: DisplayLanguage = "ko"): string {
  const group = GROUP_DISPLAY[LABEL_GROUP[label]][lang];
  const detail = LABEL_DISPLAY[label].detail;
  return detail ? `${group} — ${detail[lang]}` : group;
}
