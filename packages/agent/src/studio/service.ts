/**
 * The long-running side of the web draft chain on the CRM VM (`crm studio events`, systemd g9-crm-studio, PRD §3 D27):
 * consume crm.studio into crm_web_drafts (and, kit 0.12.3, photos.ready into crm_photo_info; kit 0.12.4, photos.extracted
 * into crm_photo_picks), and every pass send again what the broker has not confirmed (draft.request of rows still
 * "requested", draft.released of released rows), send a pick unanswered for 30 minutes once more, drop the photo info
 * rows older than 24 hours and the picks older than 30 days. Writes a small status file for `sudo g9crm status` (MQ
 * state and counts - no addresses with credentials, no request contents).
 * Kit 0.12.4: with web.env, customer pages are taken down at the deal's end + STUDIO_PAGE_KEEP_DAYS (studio/remove-page.ts
 * PageRemoval, opts.pages).
 */
import { writeServiceStatus } from "../cloud/status-file.js";
import { amqpConnector } from "../mq/client.js";
import { describeAmqp } from "../mq/settings.js";
import type { DraftStatus } from "../storage/web-drafts.js";
import { StudioMqClient, type StudioMqClientOptions, type StudioMqStatus } from "./client.js";
import type { CrmInbound } from "./contract.js";
import type { WebDraftFlow } from "./flow.js";
import type { PageRemoval } from "./remove-page.js";
import { studioAmqpSettingsFromEnv } from "./settings.js";

type Env = Readonly<Record<string, string | undefined>>;

/** A /studio client from the environment (CRM_STUDIO_AMQP_URL or CRM_AMQP_URL, CRM_AMQP_CA); null when MQ is not set. */
export function studioClientFromEnv(env: Env, opts: Omit<StudioMqClientOptions, "connector" | "target"> = {}): { client: StudioMqClient; target: string } | null {
  const settings = studioAmqpSettingsFromEnv(env);
  if (!settings) return null;
  const target = describeAmqp(settings);
  return { client: new StudioMqClient({ connector: amqpConnector(settings), target, ...opts }), target };
}

export interface StudioPassReport {
  requests: number;
  released: number;
  errors: number;
}

/** One log line: MQ state, what came in and went out, the drafts by status (counts only). */
export function studioLine(mq: StudioMqStatus, drafts: Record<DraftStatus, number>, resent: StudioPassReport): string {
  return `studio mq=${mq.state} received=${mq.received} invalid=${mq.invalid} handler_errors=${mq.handler_errors} published=${mq.published} resent=${resent.requests + resent.released} resend_errors=${resent.errors} requested=${drafts.requested + drafts.started + drafts.data_received} ready=${drafts.ready} failed=${drafts.failed} released=${drafts.released} approve_failed=${drafts.approve_failed} superseded=${drafts.superseded}`;
}

export function writeStudioStatus(file: string, mq: StudioMqStatus, drafts: Record<DraftStatus, number>, resent: StudioPassReport | null): void {
  if (file) writeServiceStatus(file, { studio: { mq, drafts, resent } as unknown as Record<string, unknown> });
}

/** The consumer's handler: the flow applies each event (an exception dead-letters the message). */
export const eventHandler =
  (flow: WebDraftFlow) =>
  async (e: CrmInbound): Promise<void> => {
    await flow.handle(e);
  };

/**
 * Passes every `intervalSeconds` until `signal` aborts: send again what is unconfirmed, write the status file, log one
 * line when something changed. The client consumes in the background between passes.
 */
export async function runStudioLoop(
  flow: WebDraftFlow,
  client: StudioMqClient,
  opts: { intervalSeconds: number; signal: AbortSignal; statusFile?: string; log?: (line: string) => void; pages?: Pick<PageRemoval, "tick"> | null },
): Promise<void> {
  const log = opts.log ?? ((line: string) => console.log(line));
  let last = "";
  while (!opts.signal.aborted) {
    try {
      const resent = client.status().state === "connected" ? await flow.resendUnsent() : { requests: 0, released: 0, errors: 0 };
      // kit 0.12.4: a pick without photos.extracted for 30 minutes goes once more (the flow logs it)
      if (client.status().state === "connected") await flow.resendPicks();
      // the photo info step's rows are kept a day (kit 0.12.3), the picks 30 days (kit 0.12.4)
      await flow.prunePhotoInfo();
      await flow.prunePicks();
      // kit 0.12.4: customer pages taken down at the deal's end + keep days (studio/remove-page.ts, every 5 minutes)
      await opts.pages?.tick();
      const counts = await flow.drafts.statusCounts();
      const line = studioLine(client.status(), counts, resent);
      if (line !== last) log(line);
      last = line;
      writeStudioStatus(opts.statusFile ?? "", client.status(), counts, resent);
    } catch (err) {
      log(`studio error=${(err as Error).name || "Error"}`);
    }
    if (opts.signal.aborted) break;
    await new Promise<void>((resolve) => {
      const stop = () => {
        clearTimeout(t);
        resolve();
      };
      const t = setTimeout(() => {
        opts.signal.removeEventListener("abort", stop);
        resolve();
      }, opts.intervalSeconds * 1000);
      opts.signal.addEventListener("abort", stop, { once: true });
    });
  }
}
