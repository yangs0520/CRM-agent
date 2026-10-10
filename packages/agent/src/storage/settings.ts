/**
 * Agent settings in PostgreSQL (crm_settings) and the admin audit trail
 * (crm_admin_log). Agents read the config per search, so a markup saved on the
 * admin screen applies from the next search / dispatch (port of storage.py +
 * admin.set_offer_markup). The USD / EUR rates of the customer quotes (PRD Q24) are set
 * the same way.
 */
import { ADMIN_SETTINGS, AgentConfig, FX_EDITABLE, FX_RATE_MAX, FX_RATE_MIN, OFFER_MARKUP_MAX, OFFER_MARKUP_MIN } from "@crm/contracts";
import { fmtFixed } from "../money.js";
import { pyStrip } from "../pyre.js";
import type { Db, Queryable } from "./db.js";

const CONFIG_KEY = "agent_config";

/** Input the admin screen rejects; the message is shown to the operator. */
export class AdminInputError extends Error {
  override name = "AdminInputError";
}

export interface AdminLogEntry {
  at: string;
  setting: string;
  old: number | null;
  new: number;
  actor: string | null;
  note: string | null;
}

/** Python round(float(value), 4) with the admin screen's bounds. */
export function parseOfferMarkup(value: unknown): number {
  let x: number;
  if (typeof value === "number") x = value;
  else if (typeof value === "string" && pyStrip(value) !== "") x = Number(pyStrip(value));
  else x = Number.NaN;
  if (Number.isNaN(x)) throw new AdminInputError("가산 비율은 숫자여야 합니다");
  const markup = Number(fmtFixed(x, 4));
  if (!Number.isFinite(markup) || markup < OFFER_MARKUP_MIN || markup > OFFER_MARKUP_MAX) {
    throw new AdminInputError(`가산 비율은 ${fmtFixed(OFFER_MARKUP_MIN, 2)} ~ ${fmtFixed(OFFER_MARKUP_MAX, 2)} 사이여야 합니다`);
  }
  return markup;
}

/** KRW per 1 USD / EUR, two decimals, within the sanity range. */
export function parseFxRate(currency: string, value: unknown): { currency: string; rate: number } {
  const cur = pyStrip(currency).toUpperCase();
  if (!(FX_EDITABLE as readonly string[]).includes(cur)) throw new AdminInputError(`환율은 ${FX_EDITABLE.join(" · ")} 만 바꿀 수 있습니다`);
  let x: number;
  if (typeof value === "number") x = value;
  else if (typeof value === "string" && pyStrip(value) !== "") x = Number(pyStrip(value).replace(/,/g, ""));
  else x = Number.NaN;
  if (Number.isNaN(x)) throw new AdminInputError("환율은 숫자여야 합니다");
  const rate = Number(fmtFixed(x, 2));
  if (!Number.isFinite(rate) || rate < FX_RATE_MIN || rate > FX_RATE_MAX) throw new AdminInputError(`환율은 1 ${cur} = ${FX_RATE_MIN} ~ ${FX_RATE_MAX} 원 사이여야 합니다`);
  return { currency: cur, rate };
}

const clip = (s: string | null | undefined, n: number): string | null => pyStrip(s ?? "").slice(0, n) || null;

export class SettingsStore {
  constructor(
    private readonly db: Db,
    /** Shown on the admin screen; must not contain credentials. */
    readonly location: string,
  ) {}

  async loadConfig(q: Queryable = this.db): Promise<AgentConfig> {
    const { rows } = await q.query<{ value: unknown }>("SELECT value FROM crm_settings WHERE key = $1", [CONFIG_KEY]);
    return AgentConfig.parse(rows[0]?.value ?? {});
  }

  /** Locked read inside a transaction (one settings write at a time). */
  private async lockConfig(tx: Queryable): Promise<AgentConfig> {
    await tx.query("INSERT INTO crm_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING", [CONFIG_KEY, JSON.stringify(AgentConfig.parse({}))]);
    const { rows } = await tx.query<{ value: unknown }>("SELECT value FROM crm_settings WHERE key = $1 FOR UPDATE", [CONFIG_KEY]);
    return AgentConfig.parse(rows[0]?.value ?? {});
  }

  private async write(tx: Queryable, cfg: AgentConfig): Promise<void> {
    await tx.query("UPDATE crm_settings SET value = $2, updated_at = now() WHERE key = $1", [CONFIG_KEY, JSON.stringify(AgentConfig.parse(cfg))]);
  }

  /** Save the config; with keepAdminSettings the stored admin-screen values win (a running agent never reverts them). */
  async saveConfig(cfg: AgentConfig, opts: { keepAdminSettings?: boolean } = {}): Promise<void> {
    await this.db.transaction(async (tx) => {
      const current = await this.lockConfig(tx);
      const next: Record<string, unknown> = { ...cfg };
      if (opts.keepAdminSettings) for (const k of ADMIN_SETTINGS) next[k] = current[k];
      await this.write(tx, AgentConfig.parse(next));
    });
  }

  async setOfferMarkup(value: unknown, who: { actor?: string | null; note?: string | null } = {}): Promise<AdminLogEntry> {
    const markup = parseOfferMarkup(value);
    return this.db.transaction(async (tx) => {
      const current = await this.lockConfig(tx);
      await this.write(tx, { ...current, offer_markup: markup });
      const { rows } = await tx.query<{ at: string }>(
        `INSERT INTO crm_admin_log (setting, old_value, new_value, actor, note) VALUES ('offer_markup', $1, $2, $3, $4)
         RETURNING to_char(at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS at`,
        [JSON.stringify(current.offer_markup), JSON.stringify(markup), clip(who.actor, 80), clip(who.note, 200)],
      );
      return { at: rows[0]!.at, setting: "offer_markup", old: current.offer_markup, new: markup, actor: clip(who.actor, 80), note: clip(who.note, 200) };
    });
  }

  /** KRW per 1 USD / EUR for customer quotes (PRD Q24); logged like the markup. */
  async setFxRate(currency: string, value: unknown, who: { actor?: string | null; note?: string | null } = {}): Promise<AdminLogEntry> {
    const { currency: cur, rate } = parseFxRate(currency, value);
    const setting = `fx_rate.${cur}`;
    return this.db.transaction(async (tx) => {
      const current = await this.lockConfig(tx);
      const old = current.fx_rates[cur] ?? null;
      await this.write(tx, { ...current, fx_rates: { ...current.fx_rates, [cur]: rate } });
      const { rows } = await tx.query<{ at: string }>(
        `INSERT INTO crm_admin_log (setting, old_value, new_value, actor, note) VALUES ($1, $2, $3, $4, $5)
         RETURNING to_char(at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS at`,
        [setting, JSON.stringify(old), JSON.stringify(rate), clip(who.actor, 80), clip(who.note, 200)],
      );
      return { at: rows[0]!.at, setting, old, new: rate, actor: clip(who.actor, 80), note: clip(who.note, 200) };
    });
  }

  /** Newest first. */
  async readAdminLog(limit = 50): Promise<AdminLogEntry[]> {
    const { rows } = await this.db.query<{ at: string; setting: string; old_value: number | null; new_value: number; actor: string | null; note: string | null }>(
      `SELECT to_char(at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS at, setting, old_value, new_value, actor, note
         FROM crm_admin_log ORDER BY at DESC, seq DESC LIMIT $1`,
      [limit],
    );
    return rows.map((r) => ({ at: r.at, setting: r.setting, old: r.old_value, new: r.new_value, actor: r.actor, note: r.note }));
  }
}
