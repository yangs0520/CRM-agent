import { describe, expect, it } from "vitest";
import { classifyMessage, type LabelHit } from "../src/messages/classify.js";
import { sourceText } from "../src/messages/display.js";
import {
  combineLabels,
  parseModel,
  predictMessageLabels,
  serializeModel,
  tokenize,
  trainMessageModel,
  type LabelledMessage,
  type LearnedPrediction,
} from "../src/messages/learn.js";

// synthetic, already-redacted Swahili messages - a language the keyword rules do not cover
const DATA: LabelledMessage[] = [
  { customer: "c1", labels: ["file.photo"], text: "Tafadhali tuma picha za gari" },
  { customer: "c2", labels: ["file.photo"], text: "Naomba picha za ndani" },
  { customer: "c3", labels: ["file.photo"], text: "Tuma picha zaidi tafadhali" },
  { customer: "c4", labels: ["file.photo"], text: "picha za injini tafadhali" },
  { customer: "c1", labels: ["inquiry.price"], text: "Bei gani kwa Tucson?" },
  { customer: "c2", labels: ["inquiry.price"], text: "Bei ya mwisho ni gani" },
  { customer: "c3", labels: ["inquiry.price"], text: "Naomba bei ya Sorento" },
  { customer: "c5", labels: ["inquiry.price"], text: "bei gani tafadhali" },
  { customer: "c1", labels: ["other.greeting"], text: "Habari yako" },
  { customer: "c4", labels: ["other.greeting"], text: "Habari za asubuhi" },
  { customer: "c5", labels: ["other.greeting"], text: "Habari, ndugu" },
  { customer: "c2", labels: ["other.thanks"], text: "Asante sana" },
  { customer: "c3", labels: ["other.thanks"], text: "asante ndugu" },
  { customer: "c4", labels: ["other.unknown"], text: "sawa" },
  // one customer repeating a word - never a feature (it could be a name or a place)
  { customer: "c9", labels: ["other.unknown"], text: "Kigamboni sawa" },
  { customer: "c9", labels: ["other.unknown"], text: "Kigamboni tena" },
  { customer: "c9", labels: ["other.unknown"], text: "Kigamboni leo" },
  { customer: "c9", labels: ["other.opt_out"], text: "acha kutuma ujumbe" },
];

describe("learned labels - tokens", () => {
  it("drops digits, e-mail, phone-like runs, redaction placeholders and links; keeps spans", () => {
    const text = "Call [PHONE] or ivan@example.com, 010-1234 Sorento2019 lot 3 https://x.example/a 사진을 Двигатель الصور";
    const toks = tokenize(text);
    expect(toks.map((t) => t.token)).toEqual(["call", "or", "lot", "사진", "진을", "двигат", "صور"]);
    for (const t of toks) expect(text.slice(t.start, t.end).length).toBeGreaterThan(0);
    expect(text.slice(toks[3]!.start, toks[3]!.end)).toBe("사진");
    expect(text.slice(toks[5]!.start, toks[5]!.end)).toBe("Двигатель");
  });

  it("folds accents and plural s", () => {
    expect(tokenize("Vídeos FOTOS").map((t) => t.token)).toEqual(["video", "foto"]);
  });
});

describe("learned labels - training", () => {
  const model = trainMessageModel(DATA);

  it("keeps only tokens seen in >= 3 messages of >= 2 customers", () => {
    const vocab = Object.keys(model.labels["file.photo"]!.weights);
    expect(vocab).toContain("picha");
    expect(vocab).toContain("bei");
    expect(vocab).not.toContain("kigamboni"); // 3 messages, 1 customer
    expect(vocab).not.toContain("injini"); // 1 message
    for (const t of vocab) expect(t).not.toMatch(/[\d@]/u);
    expect(model).toMatchObject({ format: "crm-message-labels", version: 1, examples: DATA.length, customers: 6, vocabulary: vocab.length });
  });

  it("models labels with enough positives and never opt-out or unknown", () => {
    expect(Object.keys(model.labels).sort()).toEqual(["file.photo", "inquiry.price", "other.greeting"]);
    expect(trainMessageModel(DATA, { min_positives: 2 }).labels["other.thanks"]).toBeDefined();
    expect(model.labels["other.opt_out"]).toBeUndefined();
  });

  it("predicts the label of an unseen message, with the deciding tokens as evidence", () => {
    const text = "Tuma picha za nyuma";
    const p = predictMessageLabels(model, text);
    expect(p[0]!.label).toBe("file.photo");
    expect(p[0]!.probability).toBeGreaterThanOrEqual(0.8);
    expect(p[0]!.evidence.map((e) => e.text)).toContain("picha");
    for (const e of p[0]!.evidence) expect(text.slice(e.start, e.end)).toBe(e.text);
    expect(predictMessageLabels(model, "bei gani?")[0]!.label).toBe("inquiry.price");
  });

  it("serialises to JSON and back without changing a prediction", () => {
    const json = serializeModel(model);
    const back = parseModel(json);
    expect(back).toEqual(model);
    expect(predictMessageLabels(back, "Tuma picha")).toEqual(predictMessageLabels(model, "Tuma picha"));
    expect(parseModel(JSON.parse(json))).toEqual(model);
  });

  it("refuses anything that is not a v1 model", () => {
    const m = JSON.parse(serializeModel(model));
    expect(() => parseModel({ ...m, version: 2 })).toThrow(/not a crm-message-labels v1 model/);
    expect(() => parseModel({ ...m, labels: { "file.fax": m.labels["file.photo"] } })).toThrow(/unknown label/);
    expect(() => parseModel({ ...m, labels: { "other.opt_out": m.labels["file.photo"] } })).toThrow(/unknown label/);
    expect(() => parseModel({ ...m, labels: { "file.photo": { ...m.labels["file.photo"], weights: { picha: "x" } } } })).toThrow(/non-numeric/);
    expect(() => parseModel("null")).toThrow();
  });
});

describe("learned labels - combined with the rules", () => {
  const rulesOf = (t: string): LabelHit[] => classifyMessage(t).labels;
  const pred = (label: LearnedPrediction["label"], probability: number): LearnedPrediction => ({ label, probability, evidence: [] });

  it("fills unknown with a learned label at or above the threshold", () => {
    const model = trainMessageModel(DATA);
    const text = "Tuma picha za nyuma";
    expect(rulesOf(text).map((h) => h.label)).toEqual(["other.unknown"]);
    const out = combineLabels(rulesOf(text), predictMessageLabels(model, text));
    expect(out.map((h) => [h.label, h.source])).toEqual([["file.photo", "learned"]]);
    expect(out[0]!.evidence.map((e) => e.text)).toContain("picha");
  });

  it("keeps unknown below the threshold", () => {
    expect(combineLabels(rulesOf("sawa"), [pred("file.photo", 0.6)]).map((h) => h.label)).toEqual(["other.unknown"]);
    expect(combineLabels(rulesOf("sawa"), [pred("file.photo", 0.6)], { threshold: 0.5 }).map((h) => h.label)).toEqual(["file.photo"]);
  });

  it("records agreement in sources and never adds opt-out or unknown", () => {
    const out = combineLabels(rulesOf("Please send photos"), [pred("file.photo", 0.95), pred("other.opt_out", 0.99), pred("other.unknown", 0.99)]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ label: "file.photo", source: "rules", sources: { rules: out[0]!.confidence, learned: 0.95 } });
  });

  it("drops greeting and thanks once a content label is learned", () => {
    expect(combineLabels(rulesOf("Hello"), [pred("inquiry.price", 0.9)]).map((h) => h.label)).toEqual(["inquiry.price"]);
    expect(combineLabels(rulesOf("Hello"), [pred("other.thanks", 0.9)]).map((h) => h.label)).toEqual(["other.greeting", "other.thanks"]);
    expect(combineLabels(rulesOf("STOP"), [pred("inquiry.price", 0.9)]).map((h) => h.label)).toEqual(["inquiry.price", "other.opt_out"]);
  });
});

describe("learned labels - words that name Object.prototype members", () => {
  it("are ordinary unknown tokens: no NaN probability, no learned label, after a JSON round trip too", () => {
    const model = parseModel(serializeModel(trainMessageModel(DATA)));
    for (const text of ["constructor", "constructors", "Is the constructor Hyundai?", "toString valueOf hasOwnProperty isPrototypeOf", "__proto__ propertyIsEnumerable"]) {
      const preds = predictMessageLabels(model, text);
      expect(preds.every((p) => Number.isFinite(p.probability)), text).toBe(true);
      expect(combineLabels(classifyMessage(text).labels, preds).map((h) => h.source), text).not.toContain("learned");
    }
  });

  it("a NaN probability never passes the threshold, and a stored hit without a number still renders", () => {
    expect(combineLabels(classifyMessage("sawa").labels, [{ label: "inquiry.stock", probability: Number.NaN, evidence: [] }]).map((h) => h.label)).toEqual(["other.unknown"]);
    const stored = JSON.parse(JSON.stringify({ label: "inquiry.stock", source: "learned", confidence: Number.NaN, sources: { learned: Number.NaN } })) as LabelHit;
    expect(stored.confidence).toBeNull();
    expect(sourceText(stored)).toBe("학습 —");
  });
});
