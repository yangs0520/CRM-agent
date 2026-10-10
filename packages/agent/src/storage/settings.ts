/**
 * Agent settings in PostgreSQL (crm_settings) and the admin audit trail
 * (crm_admin_log). Agents read the config per search, so a markup saved on the
 * admin screen applies from the next search / dispatch (port of storage.py +
 * admin.set_offer_markup). The USD / EUR rates of the customer quotes (PRD Q24) and the
 * search-score threshold of an embedder fingerprint (R5) are set the same way.
 */
import {
  ADMIN_SETTINGS,
  AgentConfig,
  FX_EDITABLE,
  FX_RATE_MAX,
  FX_RATE_MIN,
  OFFER_MARKUP_MAX,
  OFFER_MARKUP_MIN,
  SCORE_ABS_MAX,
  SCORE_ABS_MIN,
  SCORE_REL_MAX,
  SCORE_REL_MIN,
  type ScoreThreshold,
} from "@crm/contracts";
import { fmtFixed } from "../money.js";
import { pyStrip } from "../pyre.js";
import type { Db, Queryable } from "./db.js";

const CONFIG_KEY = "agent_config";

/** Input the admin screen rejects; the message is shown to the operator. */
export class AdminInputError extends Error {
  override name = "AdminInputError";
}

/** A threshold row as logged: which fingerprint (or "default") and its values. */
export interface ThresholdLogValue extends ScoreThreshold {
  scope: string;
}

export interface AdminLogEntry {
  at: string;
  setting: string;
  old: number | ThresholdLogValue | null;
  new: number | ThresholdLogValue;
  actor: string | null;
  note: string | null;
}

/** The threshold row everything without its own fingerprint row uses. */
export const DEFAULT_THRESHOLD_SCOPE = "default";
/** Embedder fingerprints look like "sha256:<hex>"; anything else is not a row key the screen may write. */
const FINGERPRINT_RE = /^[a-z0-9]{2,16}:[0-9a-f]{8,128}$/i;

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

const scoreNumber = (value: unknown, what: string, lo: number, hi: number): number => {
  const x = typeof value === "number" ? value : typeof value === "string" && pyStrip(value) !== "" ? Number(pyStrip(value)) : Number.NaN;
  if (Number.isNaN(x)) throw new AdminInputError(`${what}은 숫자여야 합니다`);
  const v = Number(fmtFixed(x, 3));
  if (!Number.isFinite(v) || v < lo || v > hi) throw new AdminInputError(`${what}은 ${fmtFixed(lo, 2)} ~ ${fmtFixed(hi, 2)} 사이여야 합니다`);
  return v;
};

/** The search-score threshold from the admin form: abs blank = not calibrated (null), both within range, 3 decimals. */
export function parseScoreThreshold(abs: unknown, rel: unknown): ScoreThreshold {
  const blank = abs === null || abs === undefined || (typeof abs === "string" && pyStrip(abs) === "");
  return {
    abs: blank ? null : scoreNumber(abs, "절대 기준", SCORE_ABS_MIN, SCORE_ABS_MAX),
    rel: scoreNumber(rel, "상대 기준", SCORE_REL_MIN, SCORE_REL_MAX),
  };
}

/** "default" or an embedder fingerprint. */
export function parseThresholdScope(scope: string): string {
  const s = pyStrip(scope);
  if (s === DEFAULT_THRESHOLD_SCOPE || FINGERPRINT_RE.test(s)) return s;
  throw new AdminInputError("임베더 지문이 올바르지 않습니다");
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

  /**
   * The search-score threshold of one embedder fingerprint, or of the default row (R5); logged like the
   * markup. A fingerprint without a row of its own gets one.
   */
  async setScoreThreshold(scope: string, abs: unknown, rel: unknown, who: { actor?: string | null; note?: string | null } = {}): Promise<AdminLogEntry> {
    const key = parseThresholdScope(scope);
    const value = parseScoreThreshold(abs, rel);
    return this.db.transaction(async (tx) => {
      const current = await this.lockConfig(tx);
      const t = current.score_thresholds;
      const before = key === DEFAULT_THRESHOLD_SCOPE ? t.default : t.by_fingerprint[key];
      const next = key === DEFAULT_THRESHOLD_SCOPE ? { ...t, default: value } : { ...t, by_fingerprint: { ...t.by_fingerprint, [key]: value } };
      await this.write(tx, { ...current, score_thresholds: next });
      const old: ThresholdLogValue | null = before ? { scope: key, ...before } : null;
      const now: ThresholdLogValue = { scope: key, ...value };
      const { rows } = await tx.query<{ at: string }>(
        `INSERT INTO crm_admin_log (setting, old_value, new_value, actor, note) VALUES ('score_threshold', $1, $2, $3, $4)
         RETURNING to_char(at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS at`,
        [old === null ? null : JSON.stringify(old), JSON.stringify(now), clip(who.actor, 80), clip(who.note, 200)],
      );
      return { at: rows[0]!.at, setting: "score_threshold", old, new: now, actor: clip(who.actor, 80), note: clip(who.note, 200) };
    });
  }

  /** Newest first. */
  async readAdminLog(limit = 50): Promise<AdminLogEntry[]> {
    const { rows } = await this.db.query<{ at: string; setting: string; old_value: AdminLogEntry["old"]; new_value: AdminLogEntry["new"]; actor: string | null; note: string | null }>(
      `SELECT to_char(at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS at, setting, old_value, new_value, actor, note
         FROM crm_admin_log ORDER BY at DESC, seq DESC LIMIT $1`,
      [limit],
    );
    return rows.map((r) => ({ at: r.at, setting: r.setting, old: r.old_value, new: r.new_value, actor: r.actor, note: r.note }));
  }
}
