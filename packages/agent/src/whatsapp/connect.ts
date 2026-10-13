/**
 * `crm wa-connect` (PRD §3 D23, kit 0.8.0) - STUB: the one-time Embedded Signup v4 page and code exchange, filled in by
 * the kit 0.8.0 work (see the design spec).
 */
import type { Db } from "../storage/db.js";

export const CONNECT_PORT = 8792;
export const CONNECT_PATH = "/connect";
export const CONNECT_TIMEOUT_MINUTES = 30;

export interface ConnectRunOptions {
  port: number;
  host?: string;
  timeoutMinutes: number;
  /** File descriptor that receives the result lines (WA_WABA_ID= / WA_PHONE_NUMBER_ID= / WA_ACCESS_TOKEN=). */
  resultFd: number;
  log: (line: string) => void;
}

export async function runConnectCommand(env: Readonly<Record<string, string | undefined>>, db: Db, opts: ConnectRunOptions): Promise<number> {
  void env;
  void db;
  void opts;
  throw new Error("wa-connect is not implemented yet");
}
