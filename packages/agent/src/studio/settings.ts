/**
 * Settings of the web draft chain on the CRM VM (PRD §3 D24):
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
 * CRM_STUDIO_ENABLED=0 (or false · off · no) switches the CRM's sending on /studio off: the admin screen and
 * `crm studio request` then make no draft requests and publish nothing (turning g9-crm-studio off alone only stops the
 * status updates and the resends). Unset or anything else = on.
 */
export function studioSendingEnabled(env: Env): boolean {
  return !/^(0|false|off|no)$/i.test((env.CRM_STUDIO_ENABLED ?? "").trim());
}
export const STUDIO_OFF_TEXT = "웹 시안 보내기가 꺼져 있습니다 (CRM_STUDIO_ENABLED=0) — 요청 · 배포 알림을 MQ 로 보내지 않습니다";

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
