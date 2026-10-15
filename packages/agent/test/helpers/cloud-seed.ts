/**
 * The synthetic CRM records behind the cloud bridge tests (cloud.test.ts) and the Apps Script screen tests fed by the
 * bridge's real export (apps-script.test.ts): one customer with a message carrying a phone and an e-mail, an outgoing
 * reply, an old message, the open 24-hour window, one pending dispatch with its search and lot; a Telegram customer as
 * the Telegram worker records one (seedTelegram; seedTelegramSenders adds its automatic, bot and live-location
 * messages); and the synthetic AAA day as an AAA bucket holds it. Synthetic data only (made-up 7000000xxx Telegram ids).
 */
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";
import { CrmRepository, MessageRepository, type Db } from "../../src/storage/index.js";
import { TelegramRepository, tgExternalId } from "../../src/storage/telegram.js";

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

/** A Telegram customer (kit 0.9.0 Business mode): ids, names and the business account are made up. */
export const SEED_TG = {
  customer_id: "CTG-0a1b2c3d4e",
  user_id: 7000001234,
  username: "rustam_test01",
  first_name: "Rustam",
  last_name: "Testov",
  /** The company Telegram account that connected the bot. */
  owner_user_id: 7000000001,
} as const;

/**
 * The Telegram customer as the Telegram worker records one: crm_customers (channel telegram, no phone, no country), the
 * tg_user_id / tg_username identities, crm_tg_contacts with the newest live message, and four messages - a customer
 * message later edited (its earlier text in data.edits), a staff reply from the company account (echo), a customer
 * message deleted in the chat (kept, data.deleted_at) and one more customer message - plus an inquiry with source
 * telegram. The texts carry the customer's first name, last name and username.
 */
export async function seedTelegram(db: Db): Promise<{ edited: string; echo: string; deleted: string; inbound: string }> {
  const crm = new CrmRepository(db);
  const messages = new MessageRepository(db);
  const tg = new TelegramRepository(db);
  const c = SEED_TG.customer_id;
  const ext = (n: number) => tgExternalId(SEED_TG.owner_user_id, SEED_TG.user_id, n);
  await crm.upsertCustomer({ customer_id: c, name: `${SEED_TG.first_name} ${SEED_TG.last_name}`, channel: "telegram", phone: null, country: null, language: "ru", created_at: "2026-10-11T00:30:00Z" });
  await messages.linkIdentity("tg_user_id", String(SEED_TG.user_id), c, "2026-10-11T00:30:00Z");
  await messages.linkIdentity("tg_username", SEED_TG.username, c, "2026-10-11T00:30:00Z");
  await tg.upsertTgContact({ customer_id: c, tg_user_id: SEED_TG.user_id, username: SEED_TG.username, first_name: SEED_TG.first_name, last_name: SEED_TG.last_name, language_code: "ru", owner_user_id: SEED_TG.owner_user_id });
  await tg.touchTgInbound(c, "2026-10-11T02:40:00Z");
  const insert = async (n: number, o: { direction: "in" | "echo"; at: string; text: string; data?: Record<string, unknown>; labels?: boolean }) =>
    (await messages.insertMessage({
      channel: "telegram", external_id: ext(n), direction: o.direction, source: "live", customer_id: c, type: "text", sent_at: o.at, text: o.text, lang: "en",
      ...(o.labels ? { labels: [{ label: "inquiry.price", confidence: 0.9, source: "rules", evidence: [] }], label_source: "rules" as const } : {}),
      state: o.direction === "in" ? "open" : "done", data: { business: true, ...(o.data ?? {}) },
    }))!;
  const edited = await insert(11, {
    direction: "in", at: "2026-10-11T02:00:00Z", labels: true,
    text: `Hi, ${SEED_TG.first_name} ${SEED_TG.last_name} here (@${SEED_TG.username}). Camry 2020 price please?`,
    data: { edited_at: "2026-10-11T02:05:00Z", edits: [{ at: "2026-10-11T02:00:00.000Z", text: "Camry 2019 price please?" }] },
  });
  const echo = await insert(12, { direction: "echo", at: "2026-10-11T02:10:00Z", text: `We will check, ${SEED_TG.first_name}.` });
  const deleted = await insert(13, { direction: "in", at: "2026-10-11T02:20:00Z", text: "wrong chat, sorry", data: { deleted_at: "2026-10-11T02:21:00Z" } });
  const inbound = await insert(14, { direction: "in", at: "2026-10-11T02:40:00Z", labels: true, text: `${SEED_TG.username} again: is the Camry still there?` });
  await crm.upsertInquiry({ inquiry_id: "QTG1", customer_id: c, created_at: "2026-10-11T02:05:00Z", text: `Camry 2020 price, ${SEED_TG.first_name} ${SEED_TG.last_name} @${SEED_TG.username}`, source: "telegram" });
  return { edited, echo, deleted, inbound };
}

/**
 * Five more messages of seedTelegram's customer (call seedTelegram first), as the Telegram worker records them: the
 * company account's automatic message (away, greeting or scheduled - Telegram's is_from_offline: data.automatic), one
 * the connected bot sent (data.by_bot), one carrying the earlier draft name data.away, the customer's own account
 * answering by itself (data.automatic on a customer message: classified, never a draft) and a live location that moved
 * (type location, data.edited_at set by the move). All between seedTelegram's staff reply and its deleted message.
 */
export async function seedTelegramSenders(db: Db): Promise<{ auto: string; bot: string; away: string; autoIn: string; live: string }> {
  const messages = new MessageRepository(db);
  const ext = (n: number) => tgExternalId(SEED_TG.owner_user_id, SEED_TG.user_id, n);
  const insert = async (n: number, o: { direction: "in" | "echo"; at: string; text: string | null; type?: string; data: Record<string, unknown>; labels?: boolean }) =>
    (await messages.insertMessage({
      channel: "telegram", external_id: ext(n), direction: o.direction, source: "live", customer_id: SEED_TG.customer_id, type: o.type ?? "text", sent_at: o.at, text: o.text, lang: o.text ? "en" : null,
      ...(o.labels ? { labels: [{ label: "inquiry.stock", confidence: 0.9, source: "rules", evidence: [] }], label_source: "rules" as const } : {}),
      state: o.direction === "in" ? "open" : "done", data: { business: true, ...o.data },
    }))!;
  const auto = await insert(21, { direction: "echo", at: "2026-10-11T02:11:00Z", text: "Hello! Thanks for writing to G9. We reply within a day.", data: { automatic: true } });
  const bot = await insert(22, { direction: "echo", at: "2026-10-11T02:12:00Z", text: "Your request is noted.", data: { by_bot: true } });
  const away = await insert(23, { direction: "echo", at: "2026-10-11T02:13:00Z", text: "We are away until Monday.", data: { away: true } });
  const autoIn = await insert(24, { direction: "in", at: "2026-10-11T02:14:00Z", labels: true, text: "Thanks for contacting Test Motors! Toyota Camry 2020 in stock.", data: { automatic: true } });
  const live = await insert(25, { direction: "in", at: "2026-10-11T02:15:00Z", type: "location", text: null, data: { location: { latitude: 41.31, longitude: 69.28 }, edited_at: "2026-10-11T02:16:00Z" } });
  return { auto, bot, away, autoIn, live };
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
