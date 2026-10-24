/**
 * Settings of the web draft chain on the CRM VM (PRD §3 D27):
 *
 *   MQ   CRM_STUDIO_AMQP_URL  amqps://crm:<pw>@<MQ host>:5671/%2Fstudio (written by `g9crm cred import-mq` into
 *                             /srv/g9-crm/.creds/mq.env); without it the URL is derived from CRM_AMQP_URL (same account,
 *                             vhost /studio) - so a VM whose mq.env predates kit 0.11.0 works once the MQ VM has /studio.
 *        CRM_AMQP_CA          the MQ VM's own CA (the same file as for /vector)
 *   web  CRM_WEB_FUNCTIONS_URL · CRM_WEBHOOK_SECRET(_FILE) (/srv/g9-crm/.creds/web.env, the same values as the WhatsApp
 *        hand-off): the admin screen calls crmApproveDraft with them. The secret is used trimmed, as the web signs.
 *
 * The password and the secret never leave these objects: errors name variables, hosts, ports, vhosts and users only.
 */
import { amqpSettingsFromEnv, MqConfigError, type AmqpSettings } from "../mq/settings.js";
import { webFunctionsBase } from "../web/client.js";
import { ConfigError, Secret, secretFromEnv } from "../whatsapp/config.js";
import { STUDIO_VHOST } from "./contract.js";

type Env = Readonly<Record<string, string | undefined>>;

/**
 * CRM_STUDIO_ENABLED=0 (or false · off · no) switches the CRM's sending on /studio off in the process that reads it:
 * the admin screen (requests, draft.released), the cloud sync (the screen's STUDIO_REQUEST, the AAA marks of kit
 * 0.12.5), `crm studio request` and the studio service (`crm studio events` - it then only receives: no resend, no
 * automatic marks or deal-end clears) make no requests and publish nothing. Each reads its own environment - a systemd
 * Environment= line reaches only its own unit, so switching sending off takes g9-crm-admin, g9-crm-sync and
 * g9-crm-studio (turning g9-crm-studio off alone stops the status updates, the resends, the automatic marks and the
 * collector's answers and events). Unset or anything else = on.
 */
export function studioSendingEnabled(env: Env): boolean {
  return !/^(0|false|off|no)$/i.test((env.CRM_STUDIO_ENABLED ?? "").trim());
}
export const STUDIO_OFF_TEXT = "웹 시안 보내기가 꺼져 있습니다 (CRM_STUDIO_ENABLED=0) — 요청 · 배포 알림을 MQ 로 보내지 않습니다";

/**
 * STUDIO_CUSTOMER_PAGES (kit 0.12.0): customer photo pages - the screen's STUDIO_REQUEST and the admin screen's approval
 * of a draft requested for a customer (crm_web_draft_links). It lives in /etc/g9-crm/studio-pages.env (0644 root,
 * written by `sudo g9crm studio pages on|off`, kept by the setup), loaded by the bridge (g9-crm-sync), the admin screen
 * and the studio service (kit 0.12.4: the deal-end removal). true or 1 = on; unset or anything else = off, the default
 * until STUDIO 0.3.0, the web install kit 0.1.10 and the collector v7.12.18 are installed (owner 2026-10-19 - those put
 * the picked K Car · 오토벨 · KOLON auction photos and G9's photos into a customer's page at its own address on the
 * customer-pages site (…/p/<id>/, never posted); this kit (0.12.4) is the CRM's part: the approver's plate · VIN label
 * check (plateChecked - masking optional), the page address and the removal at the deal's end + STUDIO_PAGE_KEEP_DAYS):
 * before them a customer's page goes to the public promo site g9-promo, so approving it replaces the site's stock
 * section, queues the site's Facebook / Instagram posts and changes what every page link sent before shows (one live
 * version at one address). Admin / CLI drafts (no customer) are not affected; the links of pages already released keep
 * their own checks (messages/gates.ts pageLink); the photo info step (STUDIO_PHOTOS, kit 0.12.3) and the thumbnails
 * (kit 0.12.4) work with the switch off.
 */
export function studioCustomerPagesFromEnv(env: Env): boolean {
  const v = (env.STUDIO_CUSTOMER_PAGES ?? "").trim().toLowerCase();
  return v === "true" || v === "1";
}
/** STUDIO_REQUEST while customer pages are off (the screen shows the same words on its disabled button - Index.html PAGES_OFF). */
export const CUSTOMER_PAGES_OFF_TEXT =
  "고객 사진 페이지 요청이 꺼져 있습니다 — STUDIO 0.3.0 · 웹 설치 키트 0.1.10 · 수집기 v7.12.18 이 설치되기 전에 켜면 공개 홍보 사이트(g9-promo)에 배포돼 홍보 사이트를 덮어쓰고 자동 게시됩니다(Facebook · Instagram). 설치 뒤 sudo g9crm studio pages on — 사진 정보 · 썸네일은 꺼져 있어도 됩니다";
/** The admin approval of a customer's draft while customer pages are off (Index.html PAGES_APPROVE_OFF). */
export const CUSTOMER_PAGES_APPROVE_OFF =
  "고객 사진 페이지가 꺼져 있어 고객에게 요청된 시안은 승인하지 않습니다 — STUDIO 0.3.0 · 웹 설치 키트 0.1.10 · 수집기 v7.12.18 이 설치되기 전에 승인하면 공개 홍보 사이트(g9-promo)를 덮어쓰고 자동 게시됩니다(Facebook · Instagram). 설치 뒤 sudo g9crm studio pages on";

/**
 * The approver's plate check of a customer page (kit 0.12.4, owner 2026-10-19 "기본값: 승인자가 번호판.VIN 라벨지>가림
 * 선택 가능"): a required box on the admin screen's approval form of a draft STUDIO 0.3.0 built for a customer
 * (draft.ready audience "customer"); ticked, crmApproveDraft gets plateChecked: true (STUDIO's customerPages.plateMasking
 * "human-check" answers 409 plate-check without it). Public drafts carry no plateChecked.
 */
export const PLATE_CHECK_LABEL = "번호판 · VIN 라벨을 확인했습니다 (가림은 선택 — 2026-10-19 결정)";
/** An unticked box, or the web's 409 plate-check. */
export const PLATE_CHECK_REQUIRED = "번호판 · VIN 라벨 확인 체크가 필요합니다";
/** The web's 409 busy after the approval's three tries 3 s apart: another customer page of the site is being released. */
export const PAGES_BUSY_TEXT = "STUDIO 가 다른 고객 페이지를 올리는 중입니다 — 잠시 뒤 다시";

/**
 * STUDIO_PAGE_KEEP_DAYS (kit 0.12.4, owner 2026-10-19 "페이지는 거래 종료시 삭제 (기본 값=+15일 | 설정 가능)"): a released
 * customer page is taken down (crmRemovePage - studio/remove-page.ts) this many days after the customer's last deal ended
 * (done or cancelled, no open deal left). In /etc/g9-crm/studio-pages.env next to STUDIO_CUSTOMER_PAGES, written by
 * `sudo g9crm studio pages keep <days>`; 1-365, anything else (or unset) = 15. STUDIO's own retention (the web's
 * setting, from the approval) may take a page down earlier.
 */
export const PAGE_KEEP_DAYS_DEFAULT = 15;
export const PAGE_KEEP_DAYS_MAX = 365;
export function studioPageKeepDaysFromEnv(env: Env): number {
  const v = (env.STUDIO_PAGE_KEEP_DAYS ?? "").trim();
  const n = /^[0-9]{1,3}$/.test(v) ? Number(v) : NaN;
  return Number.isInteger(n) && n >= 1 && n <= PAGE_KEEP_DAYS_MAX ? n : PAGE_KEEP_DAYS_DEFAULT;
}

/** The /studio URL: CRM_STUDIO_AMQP_URL, else CRM_AMQP_URL with its vhost replaced; "" when neither is set. */
export function studioAmqpUrl(env: Env): { url: string; derived: boolean } {
  const own = (env.CRM_STUDIO_AMQP_URL ?? "").trim();
  if (own) return { url: own, derived: false };
  const base = (env.CRM_AMQP_URL ?? "").trim();
  if (!base) return { url: "", derived: false };
  try {
    const u = new URL(base);
    u.pathname = `/${encodeURIComponent(STUDIO_VHOST)}`;
    return { url: u.toString(), derived: true };
  } catch {
    throw new MqConfigError("CRM_AMQP_URL 이 주소 형식이 아닙니다 (amqps://계정:비밀번호@호스트:5671/%2Fvector)");
  }
}

/**
 * MQ settings for vhost /studio; null when no MQ URL is set at all (the chain is off). TLS only (amqps), the MQ CA,
 * vhost /studio - anything else is a configuration error with a Korean message and no secret.
 */
export function studioAmqpSettingsFromEnv(env: Env, read?: (path: string) => Buffer): AmqpSettings | null {
  const { url, derived } = studioAmqpUrl(env);
  if (!url) return null;
  let s: AmqpSettings | null;
  try {
    s = amqpSettingsFromEnv({ CRM_AMQP_URL: url, CRM_AMQP_CA: env.CRM_AMQP_CA, CRM_AMQP_HEARTBEAT: env.CRM_AMQP_HEARTBEAT }, read);
  } catch (err) {
    if (err instanceof MqConfigError && !derived) throw new MqConfigError(err.message.replaceAll("CRM_AMQP_URL", "CRM_STUDIO_AMQP_URL").replace("%2Fvector", "%2Fstudio"));
    throw err;
  }
  if (!s) return null;
  if (s.vhost !== STUDIO_VHOST) throw new MqConfigError(`CRM_STUDIO_AMQP_URL 의 vhost 는 ${STUDIO_VHOST} 입니다 (지금 ${s.vhost}) — sudo g9crm cred import-mq 로 다시 저장하세요`);
  return s;
}

export interface ApproveConfig {
  /** The web functions' base URL. */
  baseUrl: string;
  /** CRM_WEBHOOK_SECRET, trimmed (both ends sign with the trimmed value). */
  secret: Secret;
}

/**
 * The crmApproveDraft call's settings; null when CRM_WEB_FUNCTIONS_URL or the secret is missing (the admin screen
 * then shows drafts but cannot approve). A malformed address or a short secret is a ConfigError (by name).
 */
export function approveConfigFromEnv(env: Env): ApproveConfig | null {
  if (!(env.CRM_WEB_FUNCTIONS_URL ?? "").trim()) return null;
  if (!env.CRM_WEBHOOK_SECRET && !env.CRM_WEBHOOK_SECRET_FILE) return null;
  const baseUrl = webFunctionsBase(env.CRM_WEB_FUNCTIONS_URL);
  const raw = secretFromEnv(env, "CRM_WEBHOOK_SECRET", { required: true, minLength: 32 })!;
  const trimmed = raw.reveal().trim();
  if (trimmed.length < 32) throw new ConfigError("CRM_WEBHOOK_SECRET is shorter than 32 characters");
  return { baseUrl, secret: new Secret(trimmed) };
}
