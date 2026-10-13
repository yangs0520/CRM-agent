/**
 * WhatsApp onboarding commands (PRD §3 D23, kit 0.8.0) - STUB: filled in by the kit 0.8.0 work (see the design spec).
 *
 *   crm wa-connect --result-fd 3 [--port 8792] [--timeout-minutes 30]
 *   crm wa-subscribe
 *   crm wa-sync [--type contacts|history|both]
 *   crm wa-status [--remote] [--brief]
 *   crm privacy-page --company NAME --contact EMAIL [--date YYYY-MM-DD]
 */
import type { Db } from "../storage/db.js";

export type CliValues = Readonly<Record<string, string | boolean | undefined>>;
export type Env = Readonly<Record<string, string | undefined>>;
export const WA_COMMANDS = ["wa-connect", "wa-subscribe", "wa-sync", "wa-status", "privacy-page"] as const;
export type WaCommand = (typeof WA_COMMANDS)[number];

export interface WaCliDeps {
  /** Opens CRM_DATABASE_URL (or --pglite); the caller closes nothing - the command closes what it opened. */
  openDb: () => Promise<Db>;
  out?: (line: string) => void;
  err?: (line: string) => void;
}

export async function waCommand(command: WaCommand, values: CliValues, env: Env, deps: WaCliDeps): Promise<number> {
  void values;
  void env;
  void deps;
  throw new Error(`${command} is not implemented yet`);
}
