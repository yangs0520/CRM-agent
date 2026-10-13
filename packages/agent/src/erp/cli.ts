/**
 * `crm erp <feed|ack|link|status>` - the ERP access point (PRD §3 D23, Q79; docs/ERP_INTERFACE.md) - STUB: filled in by
 * the kit 0.8.0 work (see the design spec).
 */
import type { Db } from "../storage/db.js";

export class ErpError extends Error {
  override name = "ErpError";
}

export interface ErpCliDeps {
  openDb: () => Promise<Db>;
  out?: (line: string) => void;
  err?: (line: string) => void;
}

export async function erpCommand(sub: string | undefined, args: readonly string[], values: Readonly<Record<string, string | boolean | undefined>>, env: Readonly<Record<string, string | undefined>>, deps: ErpCliDeps): Promise<number> {
  void args;
  void values;
  void env;
  void deps;
  throw new ErpError(`erp ${sub ?? ""} is not implemented yet`);
}
