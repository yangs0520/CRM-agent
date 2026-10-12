/**
 * The synthetic CRM records behind the cloud bridge tests (cloud.test.ts) and the Apps Script screen tests fed by the
 * bridge's real export (apps-script.test.ts): one customer with a message carrying a phone and an e-mail, an outgoing
 * reply, an old message, the open 24-hour window, one pending dispatch with its search and lot; and the synthetic AAA day as an AAA bucket holds
 * it. Synthetic data only.
 */
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";
import { CrmRepository, MessageRepository, type Db } from "../../src/storage/index.js";

export const SEED_PHONE = "+998000004567";
export const SEED_EMAIL = "test.buyer@example.com";
export const SEED_KEY = "kcar|R1004|172|B|2001";

export async function seedCloud(db: Db, opts: { name?: string } = {}): Promise<{ inbound: string; outbound: string }> {
  const crm = new CrmRepository(db);
  const messages = new MessageRepository(db);
  const name = opts.name ?? "Test Aziz";
  await crm.upsertCustomer({ customer_id: "C1", name, channel: "whatsapp", phone: SEED_PHONE, country: "UZ", language: "ru", email: SEED_EMAIL });
  await crm.upsertInquiry({ inquiry_id: "Q1", customer_id: "C1", created_at: "2026-10-11T01:00:00Z", text: `Sorento 2021 please, call me ${SEED_PHONE} or ${SEED_EMAIL}`, source: "whatsapp" });
  const inbound = (await messages.insertMessage({
    channel: "whatsapp", external_id: "wamid.T1", direction: "in", source: "live", customer_id: "C1", type: "text", sent_at: "2026-10-11T01:00:00Z",
    text: `Hello, I am Aziz. Sorento 2021 please, call me ${SEED_PHONE} or ${SEED_EMAIL}`, lang: "en",
    labels: [{ label: "inquiry.stock", confidence: 0.9, source: "rules", evidence: [] }], label_source: "rules",
  }))!;
  // the live message opens the 24-hour window (as the WhatsApp worker records it)
  await messages.touchWindow("C1", "2026-10-11T01:00:00Z", null);
  const outbound = (await messages.insertMessage({
    channel: "whatsapp", external_id: "wamid.T2", direction: "out", source: "live", customer_id: "C1", type: "text", sent_at: "2026-10-11T01:05:00Z", text: "We will send photos.",
  }))!;
  // older than 14 days: not exported
  await messages.insertMessage({ channel: "whatsapp", external_id: "wamid.T0", direction: "in", source: "history", customer_id: "C1", type: "text", sent_at: "2026-09-01T00:00:00Z", text: "old" });
  const node = { node_key: "기아|쏘렌토|신형쏘렌토(MQ4)|디젤|A/T", node_label: "쏘렌토 › 신형쏘렌토(MQ4) · 디젤 A/T", sub_key: "drive=4WD", sub_label: "4WD", source: "aaa" as const };
  await crm.upsertLot({ vehicle_id: SEED_KEY, lot_key: SEED_KEY, make: "kia", model: "sorento", year: 2021, mileage_km: 52_000, price: 30_800_000, auction_result: "upcoming", auction_house: "K Car", lot_no: "2001", auction_date: "2026-10-12", vis: "NA123456", group: { ...node, cluster_ids: [11] } });
  const details = { maker: "기아", name: { family: "쏘렌토", gen: "신형쏘렌토(MQ4)", trim: "시그니처" }, first_registration: "2021-03", year: 2021, km: 52_000, color: { raw: "흰색", group4: "CG_WHITE" }, fuel: { code: "FU_DSL", label: "디젤" }, cc: 2151, transmission: { code: "TR_AT", label: "오토" }, seats: 7, seats_source: "spec" };
  await crm.saveSearch({
    search_id: "S1", inquiry_id: "Q1", customer_id: "C1", release_id: "r1", created_at: "2026-10-11T01:10:00Z",
    mode: "model", anything_basis: null, request: {}, lots: [{ lot_key: SEED_KEY, vis: "NA123456", details, group: { ...node, clusters: [{ id: 11, name: "내부 군 A", customer_label: null }] }, judgment: "무사고", reasons: ["seats 7", "미확인: 옵션 썬루프"] }],
  } as never);
  await crm.recordDispatch({
    dispatch_id: "D1", inquiry_id: "Q1", channel: "whatsapp", created_at: "2026-10-11T01:10:00Z", subject: "[문의 Q1] 1대", currency: "KRW",
    body: `Dear ${name},\n1. Kia Sorento 2021 · 52,000 km · ₩3,850만`, recipient_ids: ["C1"], lot_keys: [SEED_KEY],
    items: [{ lot_key: SEED_KEY, vis: null, details, group: { node_label: node.node_label, sub_label: "4WD", cluster_label: null }, offer_price: 38_500_000, currency: "KRW" }],
  });
  return { inbound, outbound };
}

/** The synthetic AAA day (test/fixtures/aaa/norm) as AUTO AUCTION ANALYSIS's bucket holds it: norm/<file>. */
export const AAA_FIXTURE_DIR = fileURLToPath(new URL("../fixtures/aaa/norm/", import.meta.url));
export const AAA_DATE = "2026-10-06";
/**
 * The synthetic AAA day as a live search sees it: the day after the cloud tests' clock (2026-10-11 12:00 KST), so its
 * lots are 경매 전 for the 출품 창 (PRD §3 D19). On its own date (10-06) every lot would be past its auction.
 */
export const AAA_LIVE_DATE = "2026-10-12";

/** The synthetic AAA day in an AAA bucket (norm/<file>), moved to `date`: file names and every date inside. */
export function putAaaDay(bucket: { putBytes(name: string, body: Buffer, contentType?: string): void }, date: string = AAA_DATE): void {
  const move = (text: string) => text.replaceAll(AAA_DATE, date).replaceAll(AAA_DATE.replaceAll("-", ""), date.replaceAll("-", ""));
  for (const f of readdirSync(AAA_FIXTURE_DIR).sort()) {
    const raw = readFileSync(`${AAA_FIXTURE_DIR}${f}`);
    const gz = !f.endsWith(".json");
    const body = date === AAA_DATE ? raw : gz ? gzipSync(Buffer.from(move(gunzipSync(raw).toString("utf8")), "utf8")) : Buffer.from(move(raw.toString("utf8")), "utf8");
    bucket.putBytes(`norm/${move(f)}`, body, gz ? "application/gzip" : "application/json");
  }
}
