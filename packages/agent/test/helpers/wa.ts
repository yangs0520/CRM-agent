/**
 * Synthetic WhatsApp webhook fixtures, built and signed at test time (whatsapp-design §10.5).
 * Invented names, +1555010xxxx numbers, made-up WABA / phone-number ids and secrets - no real data.
 */
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { Secret, type WebhookConfig } from "../../src/whatsapp/config.js";
import { signPayload } from "../../src/whatsapp/signature.js";

export const WABA_ID = "100000000000001";
export const PHONE_NUMBER_ID = "200000000000002";
export const BUSINESS_NUMBER = "15550109999";
export const APP_SECRET = "test-app-secret-0001-not-real";
export const PREVIOUS_SECRET = "test-app-secret-0000-previous";
export const VERIFY_TOKEN = "test-verify-token-0001-not-real";

/** The test account (made-up ids). */
export const ACCOUNT = { wabaId: WABA_ID, phoneNumberId: PHONE_NUMBER_ID } as const;

/** With the test account; `{ account: null }` for pending mode. */
export function webhookConfig(over: Partial<WebhookConfig> = {}): WebhookConfig {
  return {
    appSecrets: [new Secret(APP_SECRET)],
    verifyToken: new Secret(VERIFY_TOKEN),
    account: { ...ACCOUNT },
    port: 0,
    maxBytes: 3_670_016,
    ...over,
  };
}

/** Epoch seconds of an ISO time, as Meta sends it. */
export const ts = (iso: string): string => String(Math.floor(Date.parse(iso) / 1000));

export interface TextOpts {
  id: string;
  from?: string;
  user_id?: string;
  name?: string;
  body: string;
  at: string;
  context?: { id: string };
}

export function contact(o: { wa_id?: string; user_id?: string; name?: string }): Record<string, unknown> {
  return { ...(o.wa_id ? { wa_id: o.wa_id } : {}), ...(o.user_id ? { user_id: o.user_id } : {}), ...(o.name ? { profile: { name: o.name } } : {}) };
}

export function textMessage(o: TextOpts): Record<string, unknown> {
  return {
    id: o.id,
    ...(o.from ? { from: o.from } : {}),
    ...(o.user_id ? { from_user_id: o.user_id } : {}),
    timestamp: ts(o.at),
    type: "text",
    text: { body: o.body },
    ...(o.context ? { context: { from: BUSINESS_NUMBER, id: o.context.id } } : {}),
  };
}

const metadata = { display_phone_number: BUSINESS_NUMBER, phone_number_id: PHONE_NUMBER_ID };

/** One envelope with one change of `field`. */
export function envelope(field: string, value: Record<string, unknown>, opts: { waba?: string; phoneNumberId?: string } = {}): Record<string, unknown> {
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        id: opts.waba ?? WABA_ID,
        changes: [{ field, value: { messaging_product: "whatsapp", metadata: { ...metadata, ...(opts.phoneNumberId ? { phone_number_id: opts.phoneNumberId } : {}) }, ...value } }],
      },
    ],
  };
}

/** One state_sync element (field smb_app_state_sync): a contact added or removed in the Business app. */
export function stateSyncItem(o: { phone: string; action?: string; type?: string; full_name?: string; first_name?: string; at: string }): Record<string, unknown> {
  return {
    type: o.type ?? "contact",
    contact: { ...(o.full_name !== undefined ? { full_name: o.full_name } : {}), ...(o.first_name !== undefined ? { first_name: o.first_name } : {}), phone_number: o.phone },
    action: o.action ?? "add",
    metadata: { timestamp: ts(o.at) },
  };
}

/** Field smb_app_state_sync with these items. */
export function stateSyncEnvelope(items: Array<Record<string, unknown>>, opts: { waba?: string; phoneNumberId?: string } = {}): Record<string, unknown> {
  return envelope("smb_app_state_sync", { state_sync: items }, opts);
}

/** Field account_update as Meta sends it: no metadata; partner events name the WABA in waba_info. */
export function accountUpdateEnvelope(value: Record<string, unknown>, entryId = WABA_ID): Record<string, unknown> {
  return { object: "whatsapp_business_account", entry: [{ id: entryId, time: 1760076000, changes: [{ field: "account_update", value }] }] };
}

/**
 * The sample Meta's app dashboard sends with "Test" on the webhook fields page: entry id "0", made-up
 * numbers. Signed with the app secret like any delivery.
 */
export function dashboardSample(): Record<string, unknown> {
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "0",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { display_phone_number: "15550100000", phone_number_id: "123456123" },
              contacts: [{ profile: { name: "test user name" }, wa_id: "15550100199" }],
              messages: [{ from: "15550100199", id: "ABGGFlA5Fpa", timestamp: "1504902988", type: "text", text: { body: "this is a text message" } }],
            },
          },
        ],
      },
    ],
  };
}

/** A user text as field "messages" with its contact. */
export function textEnvelope(o: TextOpts): Record<string, unknown> {
  return envelope("messages", { contacts: [contact({ wa_id: o.from, user_id: o.user_id, name: o.name })], messages: [textMessage(o)] });
}

/** JSON as Meta serialises it: every non-ASCII character as a lowercase \uXXXX escape, "/" as "\/". */
export function metaJson(value: unknown): Buffer {
  const s = JSON.stringify(value)
    .replace(/\//gu, "\\/")
    .replace(/[\u007f-￿]/gu, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
  return Buffer.from(s, "utf8");
}

export function signed(value: unknown, secret = APP_SECRET): { raw: Buffer; signature: string } {
  const raw = metaJson(value);
  return { raw, signature: signPayload(raw, secret) };
}

export interface Reply {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  text: string;
}

/** A request to the test server; `chunks` sends the body chunked (no content-length). */
export function call(
  server: Server,
  method: string,
  path: string,
  opts: { body?: Buffer; headers?: Record<string, string>; chunks?: Buffer[] } = {},
): Promise<Reply> {
  const { port } = server.address() as AddressInfo;
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { ...(opts.headers ?? {}) };
    if (opts.body !== undefined && !("Content-Length" in headers)) headers["Content-Length"] = String(opts.body.length);
    let answered = false;
    const req = request({ host: "127.0.0.1", port, method, path, headers }, (res) => {
      answered = true;
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, text: Buffer.concat(chunks).toString("utf8") }));
      res.on("error", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, text: Buffer.concat(chunks).toString("utf8") }));
    });
    // the server may answer 413 and close before the whole body is written: wait briefly for that answer
    req.on("error", (err: NodeJS.ErrnoException) => {
      if (err.code !== "EPIPE" && err.code !== "ECONNRESET") return reject(err);
      setTimeout(() => (answered ? undefined : resolve({ status: 0, headers: {}, text: err.code ?? "" })), 500);
    });
    if (opts.chunks) {
      for (const c of opts.chunks) req.write(c);
      req.end();
    } else req.end(opts.body);
  });
}

export function post(server: Server, value: unknown, opts: { secret?: string; headers?: Record<string, string> } = {}): Promise<Reply> {
  const { raw, signature } = signed(value, opts.secret);
  return call(server, "POST", "/webhooks/whatsapp", { body: raw, headers: { "Content-Type": "application/json", "X-Hub-Signature-256": signature, ...(opts.headers ?? {}) } });
}
