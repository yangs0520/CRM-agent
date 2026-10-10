/**
 * Customer message for METHOD 3, rendered for one recipient (whatsapp-design §11 F1).
 * Shows the offer price only - start / hammer / reserve / transaction prices and
 * internal scores never appear (PRD §3 D4, AC-9).
 */
import type { AgentConfig, Customer, Inquiry, Vehicle } from "@crm/contracts";
import { fmtKm, fmtMoney } from "./money.js";
import { offerPrice, quotePrice } from "./pricing.js";
import { pyTitle } from "./pycase.js";

export function renderMessage(
  /** The recipient's own inquiry; null for a similar customer of the cluster, who gets no inquiry reference. */
  inquiry: Pick<Inquiry, "inquiry_id"> | null,
  /** The recipient: the greeting and the language are theirs. */
  customer: Pick<Customer, "name" | "language">,
  picks: ReadonlyArray<{ vehicle_id: string }>,
  vehiclesById: ReadonlyMap<string, Vehicle>,
  cfg: Pick<AgentConfig, "offer_markup" | "offer_price_round"> & Partial<Pick<AgentConfig, "fx_rates" | "quote_price_round">>,
  opts: { currency?: string } = {},
): { subject: string; body: string } {
  // KRW is the base price; a USD / EUR quote shows the conversion with the KRW price beside it (PRD Q24)
  const quote = (opts.currency ?? "KRW").toUpperCase();
  const priceText = (amount: number, currency: string): string =>
    quote === "KRW" || currency.toUpperCase() !== "KRW" || !cfg.fx_rates
      ? fmtMoney(amount, currency)
      : `${fmtMoney(quotePrice(amount, quote, { fx_rates: cfg.fx_rates, quote_price_round: cfg.quote_price_round ?? {} }), quote)} (${fmtMoney(amount, currency)})`;
  const ko = (customer.language || "en").toLowerCase().startsWith("ko");
  const lines: string[] = [];
  for (const [idx, sv] of picks.entries()) {
    const v = vehiclesById.get(sv.vehicle_id);
    if (!v) continue;
    const bits = [`${v.year} ${pyTitle(v.make)} ${pyTitle(v.model)}`, fmtKm(v.mileage_km)];
    if (v.fuel) bits.push(v.fuel);
    if (v.transmission) bits.push(v.transmission);
    const price = offerPrice(v, cfg);
    if (price !== null) bits.push((ko ? "가격 " : "price ") + priceText(price, v.currency));
    else bits.push(ko ? "가격 별도 안내" : "price on request"); // not an offer target; the search never picks such lots
    if (v.auction_house || v.lot_no) {
      let lot = [v.auction_house, v.lot_no ? `lot ${v.lot_no}` : null].filter(Boolean).join(" ");
      if (v.auction_date) lot += ` (${v.auction_date})`;
      bits.push(lot);
    }
    lines.push(`${idx + 1}. ` + bits.join(" · ")); // numbered by pick, like Python's enumerate(picks, 1)
  }
  const n = lines.length;
  if (!inquiry) {
    return ko
      ? {
          subject: `관심 조건에 맞는 경매 차량 ${n}대 안내`,
          body:
            `${customer.name} 님, 안녕하세요.\n\n` +
            `그동안 관심을 보여 주신 조건과 비슷한 경매 차량 ${n}대를 안내드립니다.\n\n` +
            lines.join("\n") +
            "\n\n관심 있는 차량 번호를 회신해 주시면 상세 견적을 보내드리겠습니다.\n감사합니다.",
        }
      : {
          subject: `${n} auction vehicles you may be interested in`,
          body:
            `Dear ${customer.name},\n\n` +
            `Based on your earlier requests we found ${n} auction vehicles you may be interested in:\n\n` +
            lines.join("\n") +
            "\n\nReply with the numbers you are interested in and we will send a detailed quotation.\nBest regards",
        };
  }
  if (ko) {
    return {
      subject: `[문의 ${inquiry.inquiry_id}] 조건에 맞는 경매 차량 ${n}대 안내`,
      body:
        `${customer.name} 님, 안녕하세요.\n\n` +
        `문의하신 조건으로 경매 분석 결과를 검색한 매칭 차량 ${n}대를 안내드립니다.\n\n` +
        lines.join("\n") +
        "\n\n관심 있는 차량 번호를 회신해 주시면 상세 견적을 보내드리겠습니다.\n감사합니다.",
    };
  }
  return {
    subject: `[Inquiry ${inquiry.inquiry_id}] ${n} auction vehicles matching your request`,
    body:
      `Dear ${customer.name},\n\n` +
      `Based on your inquiry we searched the latest auction analysis and found ${n} matching vehicles:\n\n` +
      lines.join("\n") +
      "\n\nReply with the numbers you are interested in and we will send a detailed quotation.\nBest regards",
  };
}
