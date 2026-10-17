/**
 * The ERP buyer mirror (migration 011_buyers, kit 0.10.0, docs/BUYER_LINK_REVIEW.md §4, Q89 · Q90): the buyers and
 * contracts of the ERP's latest day-close ledger, read-only - the ERP is the source and nothing here edits them.
 *
 *   crm_erp_imports    one row per import attempt: the file (Drive id, name, close date, md5, modified time), when, ok or
 *                      failed with a Korean error (never data), counts, the stock bands of the ledger
 *   crm_erp_buyers     the buyers of the last ok import (code, ISO, name, phone, messenger, e-mail, E.164 phones, aliases)
 *   crm_erp_contracts  its contracts (number, dates, model, year, VIN last 6, amounts, received, status, document)
 *
 * An import replaces both tables in one transaction (buyers and contracts no longer in the file disappear) and then
 * runs the `onImported` hook in the same transaction (Part C: relinkBuyers), so the screen never sees half an import and
 * a failed import - the file, the parser or the hook - leaves the previous mirror as it was. Imports run one at a time:
 * each takes SHARE ROW EXCLUSIVE on the three tables, which waits for another import but not for the screen's reads.
 *
 * An extract that would empty or gut the mirror - and with it every buyer link - is refused (ErpImportError, the mirror
 * stays): one without any buyer, and one with fewer than half the buyers of the last ok import when that had at least
 * ERP_SHRINK_MIN_BUYERS - unless forced (`crm erp-import --force`, after the operator checked the file).
 *
 * Failed attempts are rows too (the screen shows the last one); the same failure again (same file, same error) moves
 * that row's time instead of adding rows every pass. Old rows are pruned to the last ERP_IMPORTS_KEEP, never the one
 * the mirror points at.
 */
import type { Db, Queryable } from "../storage/db.js";
import { DEFAULT_AGE_BANDS, ERP_MESSAGE_MAX, ERP_NO_BUYERS_TEXT, type AgeBands, type ErpExtract } from "./ledger.js";

export type ErpImportSource = "drive" | "file";
export type ErpImportStatus = "ok" | "failed";

/** What is known of the imported file. */
export interface ErpImportMeta {
  source: ErpImportSource;
  /** The Drive file id (null for a local file). */
  file_id?: string | null;
  /** 1-200 characters (a local file: its base name). */
  file_name: string;
  /** The date in the file name (YYYY-MM-DD). */
  close_date?: string | null;
  md5?: string | null;
  /** Drive's modifiedTime (a local file: its mtime). */
  modified_at?: string | null;
  /** When the import ran (ISO; default now). */
  at?: string;
}

export interface ErpImportRow {
  import_id: string;
  source: ErpImportSource;
  file_id: string | null;
  file_name: string;
  close_date: string | null;
  md5: string | null;
  modified_at: string | null;
  exported_at: string | null;
  imported_at: string;
  status: ErpImportStatus;
  error: string | null;
  warning: string | null;
  buyers: number;
  contracts: number;
  age_bands: AgeBands;
}

export interface ErpImportResult {
  import_id: string;
  buyers: number;
  contracts: number;
}

export interface ErpImportOptions {
  /** Let in an extract with fewer than half the mirror's buyers (`crm erp-import --force`; never the screen's ERP_SYNC). */
  force?: boolean;
}

export interface ErpMirrorStatus {
  /** Rows in the mirror now. */
  buyers: number;
  contracts: number;
  /** The import the mirror holds (the last ok one). */
  current: ErpImportRow | null;
  /** The latest attempt, ok or failed. */
  last: ErpImportRow | null;
}

/** An import that could not be stored (the message is Korean, for crm_erp_imports.error, and carries no data). */
export class ErpImportError extends Error {
  override name = "ErpImportError";
}

/** Import rows kept (older ones are pruned, except the one the mirror points at). */
export const ERP_IMPORTS_KEEP = 200;
/** A mirror of at least this many buyers may not shrink to fewer than half in one import unless forced. */
export const ERP_SHRINK_MIN_BUYERS = 20;
/** Rows per INSERT statement. */
const CHUNK = 1000;
/** An import waits this long for another one to finish. */
const LOCK_TIMEOUT = "120s";

/** An error's class name ("TypeError"), never its text. */
export const errorClass = (err: unknown): string => {
  const n = (err as { name?: unknown } | null)?.name;
  return typeof n === "string" && /^[A-Za-z][A-Za-z0-9_]{0,40}$/u.test(n) ? n : "Error";
};

/** One line, at most ERP_MESSAGE_MAX code points. */
export const cutMessage = (s: string, max = ERP_MESSAGE_MAX): string => [...s.replace(/\s+/gu, " ").trim()].slice(0, max).join("");

const iso = (v: Date | string | null | undefined): string | null => {
  if (v === null || v === undefined) return null;
  const t = v instanceof Date ? v.getTime() : Date.parse(v);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
};

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function bandsOf(v: unknown): AgeBands {
  const o = isObject(v) ? v : typeof v === "string" ? (JSON.parse(v) as unknown) : {};
  const pick = (k: keyof AgeBands): number => {
    const n = isObject(o) ? Number(o[k]) : Number.NaN;
    return Number.isInteger(n) ? n : DEFAULT_AGE_BANDS[k];
  };
  return { watch: pick("watch"), long: pick("long"), bad: pick("bad") };
}

interface ImportDbRow {
  import_id: string;
  source: ErpImportSource;
  file_id: string | null;
  file_name: string;
  close_date: string | null;
  md5: string | null;
  modified_at: Date | string | null;
  exported_at: Date | string | null;
  imported_at: Date | string;
  status: ErpImportStatus;
  error: string | null;
  warning: string | null;
  buyers: number | string;
  contracts: number | string;
  age_bands: unknown;
}

const IMPORT_COLUMNS = `import_id::text AS import_id, source, file_id, file_name, to_char(close_date, 'YYYY-MM-DD') AS close_date, md5,
       modified_at, exported_at, imported_at, status, error, warning, buyers, contracts, age_bands`;

const toRow = (r: ImportDbRow): ErpImportRow => ({
  import_id: r.import_id,
  source: r.source,
  file_id: r.file_id,
  file_name: r.file_name,
  close_date: r.close_date,
  md5: r.md5,
  modified_at: iso(r.modified_at),
  exported_at: iso(r.exported_at),
  imported_at: iso(r.imported_at) ?? "",
  status: r.status,
  error: r.error,
  warning: r.warning,
  buyers: Number(r.buyers),
  contracts: Number(r.contracts),
  age_bands: bandsOf(r.age_bands),
});

const BUYERS_SQL = `
INSERT INTO crm_erp_buyers (code, iso, name, phone, messenger, email, phones, aliases, legacy, import_id)
SELECT r.code, r.iso, r.name, r.phone, r.messenger, r.email, coalesce(r.phones, '{}'::text[]), coalesce(r.aliases, '[]'::jsonb),
       coalesce(r.legacy, false), $2::bigint
  FROM jsonb_to_recordset($1::jsonb) AS r(code text, iso text, name text, phone text, messenger text, email text, phones text[],
                                          aliases jsonb, legacy boolean)`;

const CONTRACTS_SQL = `
INSERT INTO crm_erp_contracts (erp_vid, buyer_code, contract_no, contract_date, model, year, vin_tail, amount_krw, amount_usd,
                               received_krw, last_paid_date, status, close_kind, paid_date, in_date, out_date, shipped, doc, import_id)
SELECT r.erp_vid, r.buyer_code, r.contract_no, r.contract_date, r.model, r.year, r.vin_tail, r.amount_krw, r.amount_usd,
       coalesce(r.received_krw, 0), r.last_paid_date, r.status, r.close_kind, r.paid_date, r.in_date, r.out_date,
       coalesce(r.shipped, false), r.doc, $2::bigint
  FROM jsonb_to_recordset($1::jsonb) AS r(erp_vid text, buyer_code text, contract_no text, contract_date date, model text,
                                          year smallint, vin_tail text, amount_krw numeric, amount_usd numeric, received_krw numeric,
                                          last_paid_date date, status text, close_kind text, paid_date date, in_date date,
                                          out_date date, shipped boolean, doc text)`;

export class ErpBuyerRepository {
  constructor(
    readonly db: Db,
    private readonly opts: { onImported?: (q: Queryable) => Promise<void> } = {},
  ) {}

  /** Take the import lock in transaction `q` (another import waits; reads of the mirror go on). */
  async lock(q: Queryable): Promise<void> {
    await q.query(`SET LOCAL lock_timeout = '${LOCK_TIMEOUT}'`);
    await q.query("LOCK TABLE crm_erp_imports, crm_erp_buyers, crm_erp_contracts IN SHARE ROW EXCLUSIVE MODE");
  }

  /**
   * Replace the mirror with `extract` in one transaction (`q` when the caller holds one, else a new one): the import
   * row, then buyers and contracts, then the onImported hook. Only the columns of migration 011 are written - the
   * extract's stock days are not stored. A failure anywhere rolls all of it back. Refused (ErpImportError) without a
   * buyer, or with fewer than half the buyers of the last ok import when that had ERP_SHRINK_MIN_BUYERS or more (unless
   * `opts.force`).
   */
  async importExtract(extract: ErpExtract, meta: ErpImportMeta, q?: Queryable, opts: ErpImportOptions = {}): Promise<ErpImportResult> {
    if (!q) return this.db.transaction((tx) => this.importExtract(extract, meta, tx, opts));
    await this.lock(q);
    if (!extract.buyers.length) throw new ErpImportError(ERP_NO_BUYERS_TEXT);
    if (!opts.force) {
      const held = await this.lastOk(q);
      if (held && held.buyers >= ERP_SHRINK_MIN_BUYERS && extract.buyers.length * 2 < held.buyers) {
        throw new ErpImportError(
          `바이어 수가 ${held.buyers} → ${extract.buyers.length} 으로 줄었습니다 — 원장 파일을 확인하세요 (그래도 들이려면 sudo g9crm erp import --force)`,
        );
      }
    }
    const { rows } = await q.query<{ import_id: string }>(
      `INSERT INTO crm_erp_imports (source, file_id, file_name, close_date, md5, modified_at, exported_at, imported_at, status, warning,
                                    buyers, contracts, age_bands)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'ok', $9, $10, $11, $12::jsonb)
       RETURNING import_id::text AS import_id`,
      [
        meta.source,
        meta.file_id ?? null,
        cutMessage(meta.file_name, 200) || "(이름 없음)",
        meta.close_date ?? null,
        meta.md5 ?? null,
        meta.modified_at ?? null,
        extract.exported_at,
        meta.at ?? new Date().toISOString(),
        extract.warning === null ? null : cutMessage(extract.warning),
        extract.buyers.length,
        extract.contracts.length,
        JSON.stringify(extract.age_bands),
      ],
    );
    const importId = rows[0]!.import_id;
    await q.query("DELETE FROM crm_erp_contracts");
    await q.query("DELETE FROM crm_erp_buyers");
    // allow-list: exactly the columns of crm_erp_buyers / crm_erp_contracts, copied field by field
    const buyers = extract.buyers.map((b) => ({
      code: b.code,
      iso: b.iso,
      name: b.name,
      phone: b.phone,
      messenger: b.messenger,
      email: b.email,
      phones: b.phones,
      aliases: b.aliases,
      legacy: b.legacy,
    }));
    const contracts = extract.contracts.map((c) => ({
      erp_vid: c.erp_vid,
      buyer_code: c.buyer_code,
      contract_no: c.contract_no,
      contract_date: c.contract_date,
      model: c.model,
      year: c.year,
      vin_tail: c.vin_tail,
      amount_krw: c.amount_krw,
      amount_usd: c.amount_usd,
      received_krw: c.received_krw,
      last_paid_date: c.last_paid_date,
      status: c.status,
      close_kind: c.close_kind,
      paid_date: c.paid_date,
      in_date: c.in_date,
      out_date: c.out_date,
      shipped: c.shipped,
      doc: c.doc,
    }));
    for (let i = 0; i < buyers.length; i += CHUNK) await q.query(BUYERS_SQL, [JSON.stringify(buyers.slice(i, i + CHUNK)), importId]);
    for (let i = 0; i < contracts.length; i += CHUNK) await q.query(CONTRACTS_SQL, [JSON.stringify(contracts.slice(i, i + CHUNK)), importId]);
    if (this.opts.onImported) {
      try {
        await this.opts.onImported(q);
      } catch (err) {
        throw new ErpImportError(`불러온 뒤 바이어 연결을 갱신하지 못해 가져오기를 되돌렸습니다 (${errorClass(err)})`);
      }
    }
    await this.prune(q);
    return { import_id: importId, buyers: buyers.length, contracts: contracts.length };
  }

  /**
   * Record a failed attempt (`error`: Korean, cut to 300 characters - never data). The same failure as the latest row
   * (same file, same error) moves that row's time instead. Returns the row's id.
   */
  async recordFailure(meta: ErpImportMeta, error: string, q: Queryable = this.db): Promise<string> {
    const message = cutMessage(error) || "알 수 없는 오류";
    const fileName = cutMessage(meta.file_name, 200) || "(이름 없음)";
    const at = meta.at ?? new Date().toISOString();
    const { rows: last } = await q.query<{ import_id: string; status: string; file_id: string | null; file_name: string; error: string | null }>(
      "SELECT import_id::text AS import_id, status, file_id, file_name, error FROM crm_erp_imports ORDER BY import_id DESC LIMIT 1",
    );
    const l = last[0];
    if (l && l.status === "failed" && l.file_name === fileName && l.file_id === (meta.file_id ?? null) && l.error === message) {
      await q.query("UPDATE crm_erp_imports SET imported_at = $2 WHERE import_id = $1::bigint", [l.import_id, at]);
      return l.import_id;
    }
    const { rows } = await q.query<{ import_id: string }>(
      `INSERT INTO crm_erp_imports (source, file_id, file_name, close_date, md5, modified_at, imported_at, status, error)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'failed', $8)
       RETURNING import_id::text AS import_id`,
      [meta.source, meta.file_id ?? null, fileName, meta.close_date ?? null, meta.md5 ?? null, meta.modified_at ?? null, at, message],
    );
    await this.prune(q);
    return rows[0]!.import_id;
  }

  /** Delete import rows beyond the newest `keep`, never one the mirror points at or the last ok one. */
  async prune(q: Queryable = this.db, keep = ERP_IMPORTS_KEEP): Promise<void> {
    await q.query(
      `DELETE FROM crm_erp_imports i
        WHERE i.import_id < (SELECT min(k.import_id) FROM (SELECT import_id FROM crm_erp_imports ORDER BY import_id DESC LIMIT $1) k)
          AND i.import_id <> coalesce((SELECT max(import_id) FROM crm_erp_imports WHERE status = 'ok'), 0)
          AND NOT EXISTS (SELECT 1 FROM crm_erp_buyers b WHERE b.import_id = i.import_id)
          AND NOT EXISTS (SELECT 1 FROM crm_erp_contracts c WHERE c.import_id = i.import_id)`,
      [keep],
    );
  }

  /** The latest attempts, newest first. */
  async lastImports(n = 3, q: Queryable = this.db): Promise<ErpImportRow[]> {
    const limit = Math.max(1, Math.min(Math.trunc(n) || 1, 1000));
    const { rows } = await q.query<ImportDbRow>(`SELECT ${IMPORT_COLUMNS} FROM crm_erp_imports ORDER BY import_id DESC LIMIT $1`, [limit]);
    return rows.map(toRow);
  }

  /** The last ok import - the one the mirror holds. */
  async lastOk(q: Queryable = this.db): Promise<ErpImportRow | null> {
    const { rows } = await q.query<ImportDbRow>(`SELECT ${IMPORT_COLUMNS} FROM crm_erp_imports WHERE status = 'ok' ORDER BY import_id DESC LIMIT 1`);
    return rows[0] ? toRow(rows[0]) : null;
  }

  /** Rows in the mirror now. */
  async counts(q: Queryable = this.db): Promise<{ buyers: number; contracts: number }> {
    const { rows } = await q.query<{ buyers: number | string; contracts: number | string }>(
      "SELECT (SELECT count(*) FROM crm_erp_buyers)::int AS buyers, (SELECT count(*) FROM crm_erp_contracts)::int AS contracts",
    );
    return { buyers: Number(rows[0]?.buyers ?? 0), contracts: Number(rows[0]?.contracts ?? 0) };
  }

  /** The mirror's counts, the import it holds and the latest attempt (for `crm erp-buyers-status` and the screen). */
  async status(q: Queryable = this.db): Promise<ErpMirrorStatus> {
    const [counts, current, last] = [await this.counts(q), await this.lastOk(q), (await this.lastImports(1, q))[0] ?? null];
    return { ...counts, current, last };
  }
}
