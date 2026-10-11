/**
 * MQ connection settings of the CRM VM (PRD §3 R3 · D16 · D18): `CRM_AMQP_URL` (amqps://crm:<pw>@<MQ host>:5671/%2Fvector,
 * written by `g9crm cred import-mq` into /srv/g9-crm/.creds/mq.env) and `CRM_AMQP_CA` (the MQ VM's own CA,
 * /etc/g9-crm/mq-ca.pem). TLS only: the broker has no plain listener and the client checks the server certificate
 * against that CA under the URL's host name (g9-mq.<zone>.c.<project>.internal is in the certificate).
 *
 * The password never leaves this object: `describeAmqp` and every error name the host, port, vhost and user only.
 */
import { readFileSync } from "node:fs";
import { isIP } from "node:net";

export interface AmqpSettings {
  hostname: string;
  port: number;
  vhost: string;
  username: string;
  password: string;
  /** PEM of the MQ CA (the only CA trusted for this connection). */
  ca: Buffer;
  /** TLS server name checked against the certificate; null for an IP address (checked against the IP SAN). */
  servername: string | null;
  heartbeatSeconds: number;
  connectTimeoutMs: number;
}

export class MqConfigError extends Error {
  override name = "MqConfigError";
}

export const DEFAULT_HEARTBEAT_SECONDS = 30;
export const DEFAULT_CONNECT_TIMEOUT_MS = 10_000;

/**
 * Settings from the environment; null when CRM_AMQP_URL is not set (the MQ backend is off). A malformed URL, a
 * non-TLS scheme or an unreadable CA is a configuration error (Korean message, no secret).
 */
export function amqpSettingsFromEnv(env: NodeJS.ProcessEnv, read: (path: string) => Buffer = (p) => readFileSync(p)): AmqpSettings | null {
  const raw = (env.CRM_AMQP_URL ?? "").trim();
  if (!raw) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new MqConfigError("CRM_AMQP_URL 이 주소 형식이 아닙니다 (amqps://계정:비밀번호@호스트:5671/%2Fvector)");
  }
  if (u.protocol !== "amqps:") throw new MqConfigError(`CRM_AMQP_URL 은 amqps:// 여야 합니다 (MQ 는 TLS 5671 만 엶) — ${u.protocol}`);
  const hostname = u.hostname.replace(/^\[|\]$/g, "");
  if (!hostname) throw new MqConfigError("CRM_AMQP_URL 에 호스트가 없습니다");
  const username = decodeURIComponent(u.username);
  const password = decodeURIComponent(u.password);
  if (!username || !password) throw new MqConfigError(`CRM_AMQP_URL 에 계정 · 비밀번호가 없습니다 (amqps://${hostname})`);
  const vhost = decodeURIComponent(u.pathname.replace(/^\//, "")) || "/";
  const port = u.port ? Number(u.port) : 5671;
  const caPath = (env.CRM_AMQP_CA ?? "").trim();
  if (!caPath) throw new MqConfigError("CRM_AMQP_CA (MQ CA 인증서 경로)가 없습니다 — sudo g9crm cred import-mq 로 다시 저장하세요");
  let ca: Buffer;
  try {
    ca = read(caPath);
  } catch {
    throw new MqConfigError(`MQ CA 인증서를 읽지 못했습니다: ${caPath}`);
  }
  if (!ca.toString("utf8").includes("-----BEGIN CERTIFICATE-----")) throw new MqConfigError(`MQ CA 인증서 형식이 아닙니다: ${caPath}`);
  const heartbeat = env.CRM_AMQP_HEARTBEAT ? Number(env.CRM_AMQP_HEARTBEAT) : DEFAULT_HEARTBEAT_SECONDS;
  if (!Number.isInteger(heartbeat) || heartbeat < 5 || heartbeat > 600) throw new MqConfigError(`CRM_AMQP_HEARTBEAT 는 5~600 초입니다: ${env.CRM_AMQP_HEARTBEAT}`);
  return {
    hostname,
    port,
    vhost,
    username,
    password,
    ca,
    servername: isIP(hostname) ? null : hostname,
    heartbeatSeconds: heartbeat,
    connectTimeoutMs: DEFAULT_CONNECT_TIMEOUT_MS,
  };
}

/** "amqps://g9-mq…:5671/vector (crm)" - for logs and the status screen; never the password. */
export function describeAmqp(s: Pick<AmqpSettings, "hostname" | "port" | "vhost" | "username">): string {
  return `amqps://${s.hostname}:${s.port}${s.vhost.startsWith("/") ? s.vhost : `/${s.vhost}`} (${s.username})`;
}

/** Search timeout from CRM_MQ_TIMEOUT_SECONDS (default 20 s, 2-120). */
export function mqTimeoutMs(env: NodeJS.ProcessEnv): number {
  const raw = env.CRM_MQ_TIMEOUT_SECONDS;
  if (raw === undefined || raw === "") return 20_000;
  const s = Number(raw);
  if (!Number.isFinite(s) || s < 2 || s > 120) throw new MqConfigError(`CRM_MQ_TIMEOUT_SECONDS 는 2~120 초입니다: ${raw}`);
  return Math.round(s * 1000);
}
