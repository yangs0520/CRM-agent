import { describe, expect, it } from "vitest";
import { classifyMessage, isOptOutKeyword, type ClassifyInput, type LabelHit } from "../src/messages/classify.js";
import { fold, originalSpan } from "../src/messages/fold.js";
import { labelChip, labelOption, LABEL_GROUP, MESSAGE_LABELS } from "../src/messages/taxonomy.js";

// synthetic messages only: invented names, +1555010xxxx numbers

const labels = (input: ClassifyInput | string): string[] => classifyMessage(input).labels.map((h) => h.label);
const hitOf = (input: ClassifyInput | string, label: string): LabelHit => {
  const h = classifyMessage(input).labels.find((x) => x.label === label);
  if (!h) throw new Error(`no ${label} in ${JSON.stringify(labels(input))}`);
  return h;
};
const evidence = (input: ClassifyInput | string, label: string): string[] => hitOf(input, label).evidence.map((e) => e.text);

describe("message classification - the UI draft's examples (docs/ui-drafts/message-log.html)", () => {
  it("reads file requests with their objects, a shipping price question and the lot reference", () => {
    const text = "Нужно видео двигателя и фото салона Портер 2, лот 3. Сколько стоит доставка в Ташкент?";
    const r = classifyMessage(text);
    expect(r.labels.map((h) => h.label)).toEqual(["inquiry.price", "file.photo", "file.video"]);
    expect(hitOf(text, "file.video")).toMatchObject({ objects: ["engine"], source: "rules" });
    expect(hitOf(text, "file.photo")).toMatchObject({ objects: ["interior"] });
    expect(evidence(text, "file.video")).toEqual(["видео", "двигателя"]);
    expect(evidence(text, "file.photo")).toEqual(["фото", "салона"]);
    expect(hitOf(text, "inquiry.price")).toMatchObject({ topic: "shipping" });
    expect(evidence(text, "inquiry.price")).toEqual(["Сколько стоит", "доставка"]);
    const at = text.indexOf("лот 3");
    expect(r.refs).toEqual([{ kind: "lot", value: "3", evidence: { where: "text", start: at, end: at + 5, text: "лот 3" } }]);
  });

  it("reads price and stock in Arabic", () => {
    expect(labels("كم سعر سوناتا 2019 LPG؟ هل متوفرة؟")).toEqual(["inquiry.stock", "inquiry.price"]);
    expect(evidence("كم سعر سوناتا 2019 LPG؟ هل متوفرة؟", "inquiry.stock")).toContain("متوفرة");
  });

  it("reads a transfer with an attached proof as fund.transfer proof only", () => {
    const msg = { text: "I sent the money today for the Sorento, TT copy attached", attachments: [{ type: "image" as const, filename: "remittance.jpg" }] };
    expect(labels(msg)).toEqual(["fund.transfer"]);
    const h = hitOf(msg, "fund.transfer");
    expect(h.transfer).toBe("proof");
    expect(h.evidence.map((e) => [e.where, e.text])).toEqual([
      ["text", "I sent the money"],
      ["text", "TT copy"],
      ["filename", "remittance"],
    ]);
  });

  it("reads the remaining draft rows", () => {
    expect(labels("¿Tienen Hyundai Tucson 2021 disponible? Presupuesto 15k USD")).toEqual(["inquiry.stock"]);
    expect(labels("Пришлите экспортную декларацию и свидетельство о снятии с учёта")).toEqual(["doc.deregistration", "doc.export_declaration"]);
    expect(evidence("Пришлите экспортную декларацию и свидетельство о снятии с учёта", "doc.deregistration")).toEqual(["снятии с учёта"]);
    const bumper = hitOf("Bonjour, photo du pare-choc avant svp (rayure?)", "file.photo");
    expect(bumper).toMatchObject({ objects: ["part"], parts: ["front_bumper", "damage"] });
    expect(labels("Bonjour, photo du pare-choc avant svp (rayure?)")).toEqual(["file.photo"]); // no greeting next to content
    expect(labels("계약서 보내주시면 오늘 서명해서 회신드리겠습니다")).toEqual(["doc.contract"]);
    expect(labels("صباح الخير")).toEqual(["other.greeting"]);
    expect(labels("Здравствуйте! Интересует Портер 2, 2019-2020, механика.")).toEqual(["inquiry.stock"]);
  });

  it("gives every label a confidence in (0, 1] and the source rules", () => {
    for (const h of classifyMessage("Нужно видео двигателя и фото салона Портер 2, лот 3. Сколько стоит доставка в Ташкент?").labels) {
      expect(h.confidence).toBeGreaterThan(0);
      expect(h.confidence).toBeLessThanOrEqual(1);
      expect(h.sources).toEqual({ rules: h.confidence });
    }
  });
});

describe("message classification - six languages per label", () => {
  it("inquiry.stock", () => {
    for (const t of [
      "쏘렌토 2019년식 재고 있나요?",
      "Is the Sorento 2019 still available?",
      "Есть ли Соренто 2019 дизель?",
      "هل يوجد توسان 2020؟",
      "¿Tienen Hyundai Tucson 2021 disponible?",
      "Je cherche une Kia Sportage 2019",
    ]) expect(labels(t), t).toEqual(["inquiry.stock"]);
  });

  it("inquiry.price", () => {
    for (const t of ["투싼 가격 얼마예요?", "How much is the Santa Fe 2018?", "Какая цена на Портер 2?", "كم سعر سوناتا؟", "¿Cuánto cuesta el Tucson?", "Quel est le prix du Sportage ?"]) {
      expect(labels(t), t).toEqual(["inquiry.price"]);
      expect(hitOf(t, "inquiry.price").topic).toBe("vehicle");
    }
    expect(hitOf("What is the CIF price to Mombasa?", "inquiry.price").topic).toBe("shipping");
  });

  it("file.photo and file.video, each paired with its own object", () => {
    for (const t of [
      "엔진 영상이랑 실내 사진 보내주세요",
      "Please send engine video and interior photos",
      "Нужно видео двигателя и фото салона",
      "ارسل لي فيديو المحرك وصور الداخل",
      "Envíame video del motor y fotos del interior por favor",
      "Pouvez-vous envoyer une vidéo du moteur et des photos de l'intérieur ?",
    ]) {
      expect(labels(t), t).toEqual(["file.photo", "file.video"]);
      expect(hitOf(t, "file.video").objects, t).toEqual(["engine"]);
      expect(hitOf(t, "file.photo").objects, t).toEqual(["interior"]);
    }
  });

  it("names the parts", () => {
    expect(hitOf("앞범퍼 사진 부탁드립니다", "file.photo")).toMatchObject({ objects: ["part"], parts: ["front_bumper"] });
    expect(hitOf("Need VIN photo and odometer", "file.photo")).toMatchObject({ objects: ["part"], parts: ["vin", "odometer"] });
    expect(hitOf("Пришлите фото заднего бампера и днища", "file.photo")).toMatchObject({ parts: ["rear_bumper", "underbody"] });
    expect(hitOf("Can you send a video of the exterior, all sides?", "file.video").objects).toEqual(["exterior"]);
    expect(hitOf("photos and video of the engine please", "file.photo").objects).toEqual(["engine"]); // media joined by "and" share the object
  });

  it("documents", () => {
    const cases: Array<[string, string]> = [
      ["계약서 보내주세요", "doc.contract"],
      ["Please send the contract", "doc.contract"],
      ["Пришлите договор", "doc.contract"],
      ["ارسل العقد من فضلك", "doc.contract"],
      ["Envíen el contrato por favor", "doc.contract"],
      ["Envoyez-moi le contrat svp", "doc.contract"],
      ["자동차등록증 사본 부탁드립니다", "doc.registration"],
      ["Can you send the registration certificate?", "doc.registration"],
      ["Нужен техпаспорт", "doc.registration"],
      ["ارسل الاستمارة", "doc.registration"],
      ["Necesito la tarjeta de circulación", "doc.registration"],
      ["Envoyez la carte grise svp", "doc.registration"],
      ["말소증 보내주세요", "doc.deregistration"],
      ["Please send the deregistration certificate", "doc.deregistration"],
      ["Пришлите свидетельство о снятии с учёта", "doc.deregistration"],
      ["ارسل شهادة الشطب", "doc.deregistration"],
      ["Necesito el certificado de baja", "doc.deregistration"],
      ["Envoyez le certificat de radiation", "doc.deregistration"],
      ["수출신고필증 언제 받을 수 있나요?", "doc.export_declaration"],
      ["When can I get the export declaration?", "doc.export_declaration"],
      ["Нужна экспортная декларация", "doc.export_declaration"],
      ["ارسل شهادة التصدير", "doc.export_declaration"],
      ["Envíen la declaración de exportación", "doc.export_declaration"],
      ["Pouvez-vous envoyer la déclaration d'exportation ?", "doc.export_declaration"],
    ];
    for (const [t, label] of cases) expect(labels(t), t).toEqual([label]);
  });

  it("fund.transfer notice and proof", () => {
    const cases: Array<[string, "notice" | "proof"]> = [
      ["잔금 송금했습니다", "notice"],
      ["송금증 첨부합니다", "proof"],
      ["We have transferred the balance", "notice"],
      ["Payment done for lot 3", "notice"],
      ["Перевёл деньги вчера", "notice"],
      ["Оплатил вчера, вот квитанция", "proof"],
      ["حولت المبلغ اليوم", "notice"],
      ["Ya hice la transferencia, adjunto comprobante", "proof"],
      ["J'ai fait le virement, voici le justificatif", "proof"],
    ];
    for (const [t, kind] of cases) {
      expect(labels(t), t).toEqual(["fund.transfer"]);
      expect(hitOf(t, "fund.transfer").transfer, t).toBe(kind);
    }
  });

  it("greeting and thanks on a message with nothing else", () => {
    for (const t of ["안녕하세요", "Hello", "Добрый день", "السلام عليكم", "Hola, buenos días", "Bonjour"]) expect(labels(t), t).toEqual(["other.greeting"]);
    for (const t of ["감사합니다", "Thank you!", "Спасибо большое", "شكراً جزيلاً", "Muchas gracias", "Merci beaucoup", "ty"]) expect(labels(t), t).toEqual(["other.thanks"]);
    expect(labels("Hello! Thank you")).toEqual(["other.greeting", "other.thanks"]);
    expect(labels("Thanks in advance, please send the engine video")).toEqual(["file.video"]);
  });

  it("other.unknown when nothing matched", () => {
    expect(classifyMessage("ok")).toEqual({ labels: [{ label: "other.unknown", confidence: 0.5, source: "rules", sources: { rules: 0.5 }, evidence: [] }], refs: [] });
    expect(labels("")).toEqual(["other.unknown"]);
  });
});

describe("message classification - precision traps", () => {
  it("cars named like payments are cars", () => {
    expect(labels("Do you have Suzuki Swift 2018?")).toEqual(["inquiry.stock"]);
    expect(labels("Audi TT 2015 price?")).toEqual(["inquiry.price"]);
    expect(labels("swift code please")).toEqual(["other.unknown"]);
  });

  it("a photo of a document or a payment is that document or payment", () => {
    expect(labels("Please send a photo of the contract")).toEqual(["doc.contract"]);
    expect(evidence("Please send a photo of the contract", "doc.contract")).toEqual(["photo", "contract"]);
    expect(labels("계약서 사진 보내주세요")).toEqual(["doc.contract"]);
    expect(labels("Here is the photo of the payment receipt")).toEqual(["fund.transfer"]);
    expect(labels("I'll send you a photo of my passport")).toEqual(["other.unknown"]);
    expect(labels("Send photos of the car and the registration")).toEqual(["file.photo", "doc.registration"]);
  });

  it("video calls are not video files", () => {
    for (const t of ["영상통화 가능하세요?", "Can we do a video call tomorrow?", "Можно видеозвонок?", "¿Hacemos una videollamada?", "ممكن مكالمة فيديو؟"]) expect(labels(t), t).toEqual(["other.unknown"]);
  });

  it("negated requests are dropped, the rest of the message stays", () => {
    expect(labels("No need for video, just send photos of the interior")).toEqual(["file.photo"]);
    expect(labels("Видео не нужно, пришлите фото")).toEqual(["file.photo"]);
    expect(labels("동영상은 필요 없고 사진만 보내주세요")).toEqual(["file.photo"]);
    expect(labels("no hace falta video, solo fotos")).toEqual(["file.photo"]);
    expect(labels("pas besoin de vidéo, envoyez des photos svp")).toEqual(["file.photo"]);
    expect(labels("لا احتاج فيديو")).toEqual(["other.unknown"]);
    expect(labels("No video?")).toEqual(["file.video"]); // a question, not a refusal
  });

  it("thanks for a file, or a file the customer sends, is no request - unless more is asked", () => {
    expect(labels("Got the video, thanks")).toEqual(["other.thanks"]);
    expect(labels("사진 잘 받았습니다 감사합니다")).toEqual(["other.thanks"]);
    expect(labels("Спасибо за фото")).toEqual(["other.thanks"]);
    expect(labels("Thanks for the photos! Can you send the engine video too?")).toEqual(["file.video"]);
    expect(labels("Thanks for the photos, send more photos of the interior please")).toEqual(["file.photo"]);
    expect(labels("Here are photos of the car I want, do you have it?")).toEqual(["inquiry.stock"]);
    expect(labels("사진 보내드립니다")).toEqual(["other.unknown"]);
  });

  it("mileage and time questions are not price questions; budgets are not either", () => {
    for (const t of ["How many km? How much mileage?", "Сколько пробег?", "얼마나 탔어요?", "¿Cuántos kilómetros tiene?", "My price range is up to $15k for Tucson", "가격 2000만원 이하 투싼"]) {
      expect(labels(t), t).not.toContain("inquiry.price");
    }
    expect(labels("Я ценю вашу работу")).toEqual(["other.unknown"]); // ценю is no цена
  });

  it("payment questions and unpaid states are no transfer", () => {
    for (const t of ["How do I pay? Send bank details", "Can I pay by TT?", "I will pay after inspection", "I haven't paid yet", "Я ещё не оплатил", "송금은 어떻게 하나요?", "¿Cómo puedo pagar?"]) {
      expect(labels(t), t).not.toContain("fund.transfer");
    }
    expect(hitOf("Did you receive my payment?", "fund.transfer").transfer).toBe("notice");
  });

  it("registration needs a document reading; 말소등록증 is deregistration only", () => {
    expect(labels("first registration 08.2019, Sorento diesel")).not.toContain("doc.registration");
    expect(labels("registration year 2019?")).not.toContain("doc.registration");
    expect(labels("말소등록증 보내주세요")).toEqual(["doc.deregistration"]);
    expect(labels("주민등록증 사진 보내드립니다")).toEqual(["other.unknown"]);
  });

  it("stock cues that ask for something else are not stock questions", () => {
    expect(labels("Есть видео двигателя?")).toEqual(["file.video"]);
    expect(labels("Do you have the registration?")).toEqual(["doc.registration"]);
    expect(labels("Do you have more photos of the Sorento?")).toEqual(["file.photo"]);
    expect(labels("I need the price of Sorento")).toEqual(["inquiry.price"]);
    expect(labels("Are you available for a call?")).toEqual(["other.unknown"]);
    expect(labels("Need Sorento 2019 diesel")).toEqual(["inquiry.stock"]);
  });

  it("a bare mention is a request, a mention in a statement is not", () => {
    expect(labels("Video")).toEqual(["file.video"]);
    expect(labels("사진요")).toEqual(["file.photo"]);
    expect(labels("Invoice paid")).toEqual(["fund.transfer"]);
    expect(labels("I signed the contract")).toEqual(["other.unknown"]);
    expect(labels("Your photos are very nice")).toEqual(["other.unknown"]);
  });

  it("patterns match every spelling variant the text folds to (ى/ي, ё/е, accents)", () => {
    expect(hitOf("ابغى صور المحرك", "file.photo").objects).toEqual(["engine"]);
    expect(labels("وصلت الصور شكرا")).toEqual(["other.thanks"]);
    expect(labels("Есть Хёндэ Портер 2019?")).toEqual(["inquiry.stock"]);
    expect(labels("Есть Хендэ Портер?")).toEqual(["inquiry.stock"]);
  });

  it("word boundaries: Hilux is no hi, autosalon no salon, Kia Morning no greeting", () => {
    expect(labels("Hi, is the Hilux still available?")).toEqual(["inquiry.stock"]);
    expect(labels("Hilux 2015 available?")).toEqual(["inquiry.stock"]);
    expect(hitOf("Мы автосалон в Алматы, нужны фото", "file.photo").objects).toEqual([]);
    expect(labels("Do you have Kia Morning 2016?")).toEqual(["inquiry.stock"]);
    expect(labels("Good morning")).toEqual(["other.greeting"]);
    expect(hitOf("Kia Motors photos please", "file.photo").objects).toEqual([]);
    expect(labels("no thanks")).toEqual(["other.unknown"]); // a decline
  });
});

describe("message classification - long messages", () => {
  // the WhatsApp maximum; each repeated negation used to scan every earlier match (cubic: ~10 s)
  it("classifies a 4096-character message of repeated negated mentions quickly, with the short message's labels", () => {
    for (const unit of ["لا صور ", "не фото ", "no pic, ", "사진 말고 "]) {
      const text = unit.repeat(Math.ceil(4096 / unit.length)).slice(0, 4096);
      const t0 = performance.now();
      const long = labels(text);
      expect(performance.now() - t0, unit).toBeLessThan(1500);
      expect(long, unit).toEqual(labels(unit.repeat(3)));
    }
  });

  it("still takes the nearest cue within the word limit and stops at a comma", () => {
    expect(labels("Не надо фото")).toEqual(["other.unknown"]);
    expect(labels("Не надо, фото пришлите")).toEqual(["file.photo"]);
    expect(labels("I do not want any of the video files, only photos")).toEqual(["file.photo"]);
  });
});

describe("message classification - opt-out", () => {
  it("whole-message keywords, any case and punctuation", () => {
    for (const t of ["STOP", "stop.", "Stop!", " Unsubscribe ", "ARRÊT", "СТОП", "ОТПИСАТЬСЯ", "توقف", "PARAR", "SAIR", "수신거부", "STOP please"]) {
      const r = classifyMessage(t);
      expect(r.labels.map((h) => h.label), t).toEqual(["other.opt_out"]);
      expect(r.labels[0]).toMatchObject({ opt_out_scope: "all", confidence: 0.98 });
      expect(isOptOutKeyword(t)).toBe(true);
    }
    expect(hitOf("광고 수신거부", "other.opt_out").opt_out_scope).toBe("marketing");
    expect(hitOf(" Unsubscribe ", "other.opt_out").evidence).toEqual([{ where: "text", start: 1, end: 12, text: "Unsubscribe" }]);
  });

  it("explicit phrases inside a message, with the marketing scope when ads are named", () => {
    expect(hitOf("Please stop sending me offers", "other.opt_out").opt_out_scope).toBe("marketing");
    expect(hitOf("Please remove me from your list", "other.opt_out").opt_out_scope).toBe("all");
    expect(hitOf("Больше не пишите мне", "other.opt_out").opt_out_scope).toBe("all");
    expect(hitOf("광고 그만 보내세요", "other.opt_out").opt_out_scope).toBe("marketing");
    expect(labels("Thanks, the car arrived. Please stop sending messages")).toEqual(["other.thanks", "other.opt_out"]); // opt-out is no content
    expect(isOptOutKeyword("Please stop sending me offers")).toBe(false);
  });

  it("stop inside ordinary text is no opt-out", () => {
    for (const t of ["Stop lamp is broken?", "СТОП-сигнал не работает", "Don't stop sending offers, I like them", "The bus stop near the port", "Where is the stop?"]) {
      expect(labels(t), t).not.toContain("other.opt_out");
    }
  });
});

describe("message classification - attachments", () => {
  it("an image alone is unknown; with a payment caption or file name it is a proof", () => {
    expect(labels({ attachments: [{ type: "image" }] })).toEqual(["other.unknown"]);
    expect(hitOf({ attachments: [{ type: "image", caption: "TT copy" }] }, "fund.transfer")).toMatchObject({ transfer: "proof" });
    const doc = hitOf({ attachments: [{ type: "document", filename: "swift_copy.pdf" }] }, "fund.transfer");
    expect(doc.transfer).toBe("proof");
    expect(doc.evidence).toEqual([{ where: "filename", attachment: 0, start: 0, end: 5, text: "swift" }]);
    expect(hitOf({ text: "송금했습니다", attachments: [{ type: "image" }] }, "fund.transfer").transfer).toBe("proof");
    expect(labels({ attachments: [{ type: "image", filename: "IMG-20240105-WA0003.jpg" }] })).toEqual(["other.unknown"]);
  });

  it("an attached image stands for the car in a stock question", () => {
    expect(labels({ attachments: [{ type: "image", caption: "do you have this?" }] })).toEqual(["inquiry.stock"]);
    expect(labels({ text: "do you have this?" })).toEqual(["other.unknown"]);
  });

  it("evidence in a caption points at that attachment", () => {
    const h = hitOf({ text: "Hello", attachments: [{ type: "image" }, { type: "image", caption: "Нужно видео двигателя" }] }, "file.video");
    expect(h.evidence).toEqual([
      { where: "caption", attachment: 1, start: 6, end: 11, text: "видео" },
      { where: "caption", attachment: 1, start: 12, end: 21, text: "двигателя" },
    ]);
  });
});

describe("message classification - item references", () => {
  const refs = (t: string) => classifyMessage(t).refs.map((r) => [r.kind, r.value]);

  it("captures lots, positions, № / # / 번 and ordinals", () => {
    expect(refs("лот 3")).toEqual([["lot", "3"]]);
    expect(refs("lot 0105 please")).toEqual([["lot", "0105"]]);
    expect(refs("lots 2 and 5")).toEqual([["lot", "2"], ["lot", "5"]]);
    expect(refs("#2 and #5 please")).toEqual([["index", "2"], ["index", "5"]]);
    expect(refs("3번 차량 엔진 영상 부탁드립니다")).toEqual([["index", "3"]]);
    expect(refs("№ 4 интересует")).toEqual([["index", "4"]]);
    expect(refs("the second one please")).toEqual([["index", "2"]]);
    expect(refs("두 번째 차 가격이요")).toEqual([["index", "2"]]);
    expect(refs("رقم 3 كم سعره؟")).toEqual([["index", "3"]]);
  });

  it("a bare short numeric message is a selection", () => {
    expect(refs("1, 3")).toEqual([["index", "1"], ["index", "3"]]);
    expect(refs("2")).toEqual([["index", "2"]]);
    expect(refs("2019")).toEqual([]);
  });

  it("times, quantities and 'a lot' are no references", () => {
    expect(refs("Thanks a lot")).toEqual([]);
    expect(refs("3번 연락했는데 답이 없네요")).toEqual([]);
    expect(refs("a lot of photos please")).toEqual([]);
  });
});

describe("message classification - evidence spans and folding", () => {
  it("spans index the customer's original text, accents, harakat and ё included", () => {
    for (const [t, label] of [
      ["¿Cuánto cuesta?", "inquiry.price"],
      ["شكراً", "other.thanks"],
      ["Перевёл деньги", "fund.transfer"],
      ["VÍDEO del motor por favor", "file.video"],
    ] as const) {
      for (const e of hitOf(t, label).evidence) expect(t.slice(e.start, e.end)).toBe(e.text);
    }
    expect(evidence("شكراً", "other.thanks")).toEqual(["شكراً"]);
    expect(evidence("VÍDEO del motor por favor", "file.video")).toEqual(["VÍDEO", "motor"]);
  });

  it("fold keeps one entry per folded unit and maps spans back", () => {
    const f = fold("Ёлка ВИДЕО\u{00A0}é");
    expect(f.text).toBe("елка видео e");
    expect(originalSpan(f, 5, 10)).toEqual([5, 10]);
    const g = fold("صوّرة");
    expect(g.text).toBe("صوره");
    expect(originalSpan(g, 0, 4)).toEqual([0, 5]);
    expect(fold("й").text).toBe("й");
    expect(fold("사진").text).toBe("사진");
  });
});

describe("message taxonomy", () => {
  it("has a group for every label and stable ids", () => {
    expect(MESSAGE_LABELS).toHaveLength(13);
    for (const l of MESSAGE_LABELS) expect(LABEL_GROUP[l]).toBeDefined();
  });

  it("renders chips as in the draft", () => {
    expect(labelChip({ label: "file.video", objects: ["engine"] })).toBe("파일 · 영상 · 엔진");
    expect(labelChip({ label: "file.photo", objects: ["part"], parts: ["front_bumper"] })).toBe("파일 · 사진 · 특정 부위: 앞 범퍼");
    expect(labelChip({ label: "file.photo", objects: ["engine", "interior"] })).toBe("파일 · 사진 · 엔진 + 실내");
    expect(labelChip({ label: "fund.transfer", transfer: "proof" })).toBe("송금 · 증빙 첨부");
    expect(labelChip({ label: "inquiry.price" })).toBe("문의 · 가격");
    expect(labelChip({ label: "doc.export_declaration" })).toBe("서류 · 수출신고필증");
    expect(labelChip({ label: "other.opt_out", opt_out_scope: "marketing" })).toBe("기타 · 수신 거부 · 광고");
    expect(labelChip({ label: "file.video", objects: ["engine"] }, "en")).toBe("File · video · engine");
    expect(labelOption("inquiry.stock")).toBe("문의 — 재고");
    expect(labelOption("file.photo")).toBe("파일 요청 — 사진");
    expect(labelOption("fund.transfer")).toBe("송금");
    expect(labelOption("doc.registration", "en")).toBe("Demand document — car registration");
  });
});
