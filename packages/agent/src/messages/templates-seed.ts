/**
 * The v1 texts of the boilerplate types (정형 문구, kit 0.11.0, PRD §3 D28 · Q107 · Q108 · Q109 · Q110): written new
 * (staff had no fixed texts, Q108), Korean and English (Q109), short and polite, no emoji, no sales talk. They are
 * seeded as `proposed`; nothing is sent with a type until a person approves its text (`crm templates approve`).
 *
 * Rules the texts keep (and the seed test checks):
 *   - every {{slot}} is a variable of the catalogue (templates.ts VARIABLES), and Korean and English use the same set
 *   - no text says a file is attached (sending files is kit 0.12.0); T03 · T09 speak of documents being prepared only
 *   - the bank account appears only in T04 (from the ERP seller settings, never typed), with the warning that G9 never
 *     changes its bank details by message
 *   - T11 (a vehicle proposal with a STUDIO page link) carries the page address once and how to opt out of offers
 *     only: '광고 수신거부' / "no more offers", which the classifier reads as a marketing withdrawal (messages/
 *     classify.ts) - a bare '수신거부' / STOP would withdraw from every message, the buyer's own contract updates too
 *   - ERP values are labelled lines ("계약 번호:", "Contract No.:"), so several contract lines read as lists
 */
import type { TemplatePurpose } from "./templates.js";

export interface SeedTemplate {
  type_id: string;
  version: number;
  purpose: TemplatePurpose;
  name_ko: string;
  bodies: { ko: string; en: string };
}

const KO_HEAD = "{{buyer_name}}님, 안녕하세요. {{company}}입니다.";
const EN_HEAD = "Hello {{buyer_name}},\n\nThis is {{company}}.";
const KO_CAR = "계약 번호: {{contract_no}}\n차량: {{model}} ({{year}})\nVIN 끝 6자리: {{vin_last6}}";
const EN_CAR = "Contract No.: {{contract_no}}\nVehicle: {{model}} ({{year}})\nVIN (last 6): {{vin_last6}}";

export const SEED_TEMPLATES: readonly SeedTemplate[] = [
  {
    type_id: "T01",
    version: 1,
    purpose: "reply",
    name_ko: "인사",
    bodies: {
      ko: `${KO_HEAD}\n연락 주셔서 감사합니다. 찾으시는 차량이나 궁금하신 점을 알려 주시면 확인해서 답변드리겠습니다.`,
      en: `${EN_HEAD} Thank you for contacting us. Please let us know which vehicle you are looking for or any questions you may have, and we will get back to you.`,
    },
  },
  {
    type_id: "T02",
    version: 1,
    purpose: "reply",
    name_ko: "문의 접수",
    bodies: {
      ko: "{{buyer_name}}님, 문의 감사합니다. {{company}}입니다.\n보내 주신 내용을 접수했습니다. 조건에 맞는 차량을 확인한 뒤 다시 연락드리겠습니다.",
      en: "Hello {{buyer_name}},\n\nThank you for your inquiry. We have received your request and will check the vehicles that match it. We will get back to you as soon as we have checked.\n\n{{company}}",
    },
  },
  {
    type_id: "T03",
    version: 1,
    purpose: "service",
    name_ko: "P/I · 계약 진행 안내",
    bodies: {
      ko: `${KO_HEAD}\n아래 계약의 {{doc_kind}}를 진행하고 있습니다.\n\n계약 번호: {{contract_no}}\n계약일: {{contract_date}}\n차량: {{model}} ({{year}})\nVIN 끝 6자리: {{vin_last6}}\n\n궁금하신 점은 이 대화로 알려 주세요.`,
      en: `${EN_HEAD} We are proceeding with the {{doc_kind}} for the contract below.\n\nContract No.: {{contract_no}}\nContract date: {{contract_date}}\nVehicle: {{model}} ({{year}})\nVIN (last 6): {{vin_last6}}\n\nIf you have any questions, please let us know in this chat.`,
    },
  },
  {
    type_id: "T04",
    version: 1,
    purpose: "service",
    name_ko: "송금 안내",
    bodies: {
      ko: `${KO_HEAD}\n아래 계약의 대금을 보내실 계좌를 안내드립니다.\n\n계약 번호: {{contract_no}}\n계약 금액: {{currency}} {{amount}}\n\n{{g9_bank}}\n\n송금하실 때 송금 메모에 계약 번호를 적어 주세요.\n{{company}}는 계좌 변경을 메시지로 안내하지 않습니다. 다른 계좌로 보내 달라는 연락을 받으시면 송금하기 전에 반드시 저희에게 확인해 주세요.`,
      en: `${EN_HEAD} Here are our bank details for the payment of the following contract.\n\nContract No.: {{contract_no}}\nContract amount: {{currency}} {{amount}}\n\n{{g9_bank}}\n\nPlease include the contract number in the payment reference.\n{{company}} never changes its bank details by message. If you are asked to pay into a different account, please confirm with us before making any payment.`,
    },
  },
  {
    type_id: "T05",
    version: 1,
    purpose: "service",
    name_ko: "입금 확인",
    bodies: {
      ko: `${KO_HEAD}\n아래 계약의 입금을 확인했습니다(입금일 {{paid_date}}). 감사합니다.\n\n${KO_CAR}\n\n다음 진행 상황은 이어서 안내드리겠습니다.`,
      en: `${EN_HEAD} We confirm that we have received your payment for the contract below (payment date: {{paid_date}}). Thank you.\n\n${EN_CAR}\n\nWe will keep you updated on the next steps.`,
    },
  },
  {
    type_id: "T06",
    version: 1,
    purpose: "service",
    name_ko: "완납 확인",
    bodies: {
      ko: `${KO_HEAD}\n아래 계약의 대금이 모두 입금되어 완납을 확인했습니다(완납일 {{paid_date}}). 감사합니다.\n\n${KO_CAR}\n\n출고와 선적 일정이 정해지면 안내드리겠습니다.`,
      en: `${EN_HEAD} We confirm that the contract below has been paid in full (date of full payment: {{paid_date}}). Thank you.\n\n${EN_CAR}\n\nWe will let you know the release and shipping schedule once it is set.`,
    },
  },
  {
    type_id: "T07",
    version: 1,
    purpose: "service",
    name_ko: "출고 · 선적 대기",
    bodies: {
      ko: `${KO_HEAD}\n아래 차량의 진행 상황을 안내드립니다.\n\n${KO_CAR}\n출고일: {{release_date}}\n상태: 선적 대기\n\n선적이 확정되면 B/L 번호와 선박 정보를 안내드리겠습니다.`,
      en: `${EN_HEAD} Here is an update on the vehicle(s) below.\n\n${EN_CAR}\nReleased from our yard: {{release_date}}\nStatus: waiting for shipment\n\nOnce the shipment is confirmed, we will send you the B/L number and the vessel details.`,
    },
  },
  {
    type_id: "T08",
    version: 1,
    purpose: "service",
    name_ko: "B/L · 선명 · ETA",
    bodies: {
      ko: `${KO_HEAD}\n아래 차량의 선적 정보를 안내드립니다.\n\n${KO_CAR}\nB/L 번호: {{bl_no}}\n선박: {{vessel}}\n도착 예정일(ETA): {{eta}}\n\n도착 예정일은 선사 사정에 따라 바뀔 수 있습니다.`,
      en: `${EN_HEAD} Here are the shipping details for the vehicle(s) below.\n\n${EN_CAR}\nB/L No.: {{bl_no}}\nVessel: {{vessel}}\nETA: {{eta}}\n\nPlease note that the ETA may change depending on the shipping line's schedule.`,
    },
  },
  {
    type_id: "T09",
    version: 1,
    purpose: "service",
    name_ko: "서류 준비 · 발송 안내",
    bodies: {
      ko: `${KO_HEAD}\n아래 차량의 수출 서류(수출신고필증 · 말소증 등)를 준비하고 있습니다.\n\n${KO_CAR}\n\n서류를 보내는 대로 보내는 방법과 함께 안내드리겠습니다.`,
      en: `${EN_HEAD} We are preparing the export documents (such as the export declaration and the deregistration certificate) for the vehicle(s) below.\n\n${EN_CAR}\n\nWe will let you know as soon as the documents are sent, together with how they will be delivered.`,
    },
  },
  {
    type_id: "T10",
    version: 1,
    purpose: "reply",
    name_ko: "감사",
    bodies: {
      ko: "{{buyer_name}}님, {{company}}와 거래해 주셔서 감사합니다.\n궁금하신 점이 있으면 언제든 이 대화로 연락 주세요.",
      en: "Hello {{buyer_name}},\n\nThank you for doing business with {{company}}. If you have any questions, please feel free to contact us here at any time.",
    },
  },
  {
    type_id: "T11",
    version: 1,
    purpose: "proposal",
    name_ko: "차량 사진 페이지 안내",
    bodies: {
      ko: `${KO_HEAD}\n소개해 드릴 차량의 사진과 정보를 아래 페이지에 정리했습니다.\n{{page_url}}\n\n관심 있는 차량이 있으면 이 대화로 알려 주세요.\n이런 차량 안내를 더 받지 않으시려면 '광고 수신거부'라고 답장해 주세요.`,
      en: `${EN_HEAD} We have put together photos and details of vehicles we would like to introduce to you on the page below:\n{{page_url}}\n\nIf any of these vehicles interests you, please let us know in this chat.\nIf you would rather not receive vehicle offers like this, please reply "no more offers".`,
    },
  },
];
