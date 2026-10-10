/**
 * Label display shared by the admin message log and the trial web page (docs/ui-drafts/message-log.html):
 * the detail and source columns, the evidence list and the marked spans of a message text.
 * No Node built-ins - the trial web page bundles this module.
 */
import type { EvidenceSpan, LabelHit } from "./classify.js";
import {
  FILE_OBJECT_DISPLAY,
  FILE_PART_DISPLAY,
  GROUP_DISPLAY,
  isLabelSource,
  LABEL_DISPLAY,
  LABEL_GROUP,
  LABEL_SOURCE_DISPLAY,
  OPT_OUT_SCOPE_DISPLAY,
  PRICE_TOPIC_DISPLAY,
  TRANSFER_KIND_DISPLAY,
  type DisplayLanguage,
  type MessageLabel,
} from "./taxonomy.js";

/** Chip colour class of the label's group (c-inq, c-file, c-doc, c-fund, c-other). */
export const chipClass = (label: MessageLabel): string => GROUP_DISPLAY[LABEL_GROUP[label]].chip_class;

/** Group name of the label as in the type column ("파일 요청"). */
export const groupName = (label: MessageLabel, lang: DisplayLanguage = "ko"): string => GROUP_DISPLAY[LABEL_GROUP[label]][lang];

/** Checkbox text of a label: "문의 · 재고", "송금", "기타 · 미분류". */
export function labelName(label: MessageLabel, lang: DisplayLanguage = "ko"): string {
  const d = LABEL_DISPLAY[label];
  return d.detail ? `${d.head[lang]} · ${d.detail[lang]}` : d.head[lang];
}

/**
 * The detail column: "영상 · 엔진", "사진 · 특정 부위: 앞 범퍼, 흠집·손상", "가격 (운송비)", "증빙 첨부",
 * "수신 거부 · 전체".
 */
export function labelDetail(hit: Pick<LabelHit, "label" | "objects" | "parts" | "transfer" | "opt_out_scope" | "topic">, lang: DisplayLanguage = "ko"): string {
  const d = LABEL_DISPLAY[hit.label];
  const bits: string[] = [];
  if (d.detail) bits.push(hit.label === "inquiry.price" && hit.topic ? `${d.detail[lang]} (${PRICE_TOPIC_DISPLAY[hit.topic][lang]})` : d.detail[lang]);
  if (hit.label === "fund.transfer" && hit.transfer) bits.push(TRANSFER_KIND_DISPLAY[hit.transfer][lang]);
  if (LABEL_GROUP[hit.label] === "demand_file" && hit.objects?.length) {
    bits.push(
      hit.objects
        .map((o) => (o === "part" && hit.parts?.length ? `${FILE_OBJECT_DISPLAY.part[lang]}: ${hit.parts.map((p) => FILE_PART_DISPLAY[p][lang]).join(", ")}` : FILE_OBJECT_DISPLAY[o][lang]))
        .join(" + "),
    );
  }
  if (hit.label === "other.opt_out") bits.push(OPT_OUT_SCOPE_DISPLAY[hit.opt_out_scope ?? "all"][lang]);
  return bits.join(" · ") || "—";
}

/** The source column: "규칙 0.92", with the other sources that agreed: "수동 1.00 (규칙 0.92)". */
export function sourceText(hit: Pick<LabelHit, "source" | "confidence" | "sources">, lang: DisplayLanguage = "ko"): string {
  // a stored hit may lack its number (JSON turns NaN into null); the page still renders
  const conf = typeof hit.confidence === "number" && Number.isFinite(hit.confidence) ? hit.confidence.toFixed(2) : "—";
  const main = `${LABEL_SOURCE_DISPLAY[hit.source]?.[lang] ?? hit.source} ${conf}`;
  const others = Object.entries(hit.sources ?? {})
    .filter(([s, c]) => s !== hit.source && isLabelSource(s) && typeof c === "number")
    .map(([s, c]) => `${LABEL_SOURCE_DISPLAY[s as keyof typeof LABEL_SOURCE_DISPLAY][lang]} ${(c as number).toFixed(2)}`);
  return others.length ? `${main} (${others.join(", ")})` : main;
}

/** One evidence line of a label: where it was found ("" for the message text) and the matched text. */
export interface EvidenceItem {
  where: string;
  text: string;
}

const WHERE: Readonly<Record<EvidenceSpan["where"], string>> = { text: "", caption: "캡션", filename: "파일 이름" };

export function evidenceItems(hit: Pick<LabelHit, "evidence">): EvidenceItem[] {
  return (hit.evidence ?? []).filter((e) => typeof e.text === "string" && e.text).map((e) => ({ where: WHERE[e.where] ?? "", text: e.text }));
}

/** An item reference as stored on the message ("lot 3", "3번"). */
export function refText(ref: { kind: string; value: string }): string {
  return ref.kind === "lot" ? `lot ${ref.value}` : `${ref.value}번`;
}

export interface TextSegment {
  text: string;
  mark: boolean;
}

/**
 * The text cut into plain and marked pieces at the evidence spans on the message text (overlaps merged).
 * A span whose recorded text no longer matches the text at its offsets is left out.
 */
export function markSegments(text: string, spans: ReadonlyArray<Pick<EvidenceSpan, "where" | "start" | "end" | "text">>): TextSegment[] {
  const ranges = spans
    .filter((s) => s.where === "text" && Number.isInteger(s.start) && Number.isInteger(s.end) && s.start >= 0 && s.end > s.start && s.end <= text.length)
    .filter((s) => !s.text || text.slice(s.start, s.end) === s.text)
    .map((s) => [s.start, s.end] as [number, number])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: Array<[number, number]> = [];
  for (const r of ranges) {
    const last = merged.at(-1);
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([...r]);
  }
  const out: TextSegment[] = [];
  let at = 0;
  for (const [a, b] of merged) {
    if (a > at) out.push({ text: text.slice(at, a), mark: false });
    out.push({ text: text.slice(a, b), mark: true });
    at = b;
  }
  if (at < text.length || !out.length) out.push({ text: text.slice(at), mark: false });
  return out;
}

/** Every evidence span on the message text, over all labels (the bubble of the focused message marks them). */
export const textSpans = (labels: ReadonlyArray<Pick<LabelHit, "evidence">>): EvidenceSpan[] => labels.flatMap((h) => (h.evidence ?? []).filter((e) => e.where === "text"));
