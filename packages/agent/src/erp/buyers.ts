/**
 * The ERP buyer mirror (migration 011_buyers, kit 0.10.0, docs/BUYER_LINK_REVIEW.md §4, Q89 · Q90): the buyers and
 * contracts of the ERP's latest day-close ledger, read-only - the ERP is the source and nothing here edits them.
 *
 *   crm_erp_imports    one row per import attempt: the file (Drive id, name, close date, md5, modified time), when, ok or
 *                      failed with a Korean error (never data), counts, the stock bands of the ledger
 *   crm_erp_buyers     the buyers of the last ok import (code, ISO, name, phone, messenger, e-mail, E.164 phones, aliases)
 *   crm_erp_contracts  its contracts (number, dates, model, year, VIN last 6, amounts, received, status, document) and,
 *                      kit 0.12.9 (025_erp_pi_docs), the vehicles of its P/I-only documents (status 견적, no number) with
 *                      each line's P/I 발행일 · 정식 계약일 · 견적번호 and a 견적 line's document vehicle (doc_vid)
 *
 *   crm_erp_seller     kit 0.12.0 (Q110): G9's own seller settings of that ledger (name, bank, account, beneficiary,
 *                      SWIFT) and the account's digits; when the digits differ from the previous import's, the time and
 *                      the previous last four digits - the only account a message may carry (정형 문구 T04)
 *
 * An import replaces both tables in one transaction (buyers and contracts no longer in the file disappear) and then
 * runs the `onImported` hook in the same transaction (Part C: relinkBuyers), so the screen never sees half an import and
 * a failed import - the file, the parser or the hook - leaves the previous mirror as it was. Imports run one at a time:
 * each takes SHARE ROW EXCLUSIVE on the three tables, which waits for another import but not for the screen's reads.
 * The seller row is written in the same transaction; a ledger without seller settings leaves the row empty (no
 * account: every account-like number in a draft is refused). The full account number is never logged or shown in a
 * status line - its last four digits only.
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
import { DEFAULT_AGE_BANDS, ERP_MESSAGE_MAX, ERP_NO_BUYERS_TEXT, type AgeBands, type ErpContractStatus, type ErpExtract, type ErpSeller } from "./ledger.js";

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
  /** Contract lines - a P/I-only line (견적, kit 0.12.9) is no contract and not counted. */
  contracts: number;
}

export interface ErpImportOptions {
  /** Let in an extract with fewer than half the mirror's buyers (`crm erp-import --force`; never the screen's ERP_SYNC). */
  force?: boolean;
}

export interface ErpMirrorStatus {
  /** Rows in the mirror now (contract lines: not the 견적 ones). */
  buyers: number;
  contracts: number;
  /** The import the mirror holds (the last ok one). */
  current: ErpImportRow | null;
  /** The latest attempt, ok or failed. */
  last: ErpImportRow | null;
  /** The seller account as a status line may show it (last four digits only); null before any import wrote one. */
  seller?: ErpSellerStatus | null;
}

/** G9's seller settings as the CRM keeps them (crm_erp_seller, kit 0.12.0). */
export interface ErpSellerRow extends ErpSeller {
  /** The account's digits only ("" without an account). */
  account_digits: string;
  import_id: string | null;
  /** When the account's digits last changed between two imports (null: never). */
  changed_at: string | null;
  previous_last4: string | null;
}

/** What a status line shows of the seller account: never more than the last four digits. */
export interface ErpSellerStatus {
  account_last4: string | null;
  changed_at: string | null;
  previous_last4: string | null;
}

/**
 * What a contract still owes: amount − received for a contract in progress (never below 0); 완납 · 종결 owe nothing, nor
 * does a 견적 line (a P/I is no contract - kit 0.12.9); null for a contract in progress without a KRW amount (USD only:
 * what it owes in won is not known).
 */
export function contractUnpaid(c: { status: string; amount_krw: number | null; received_krw: number }): number | null {
  if (c.status !== "진행") return 0;
  if (c.amount_krw === null) return null;
  return Math.max(0, c.amount_krw - c.received_krw);
}

/** One mirror contract line as the screen files and the templates read it (CONTRACT_COLUMNS). */
export interface ContractRow {
  erp_vid: string;
  buyer_code: string;
  contract_no: string | null;
  contract_date: string | null;
  model: string | null;
  year: number | null;
  vin_tail: string | null;
  amount_krw: number | null;
  amount_usd: number | null;
  received_krw: number | null;
  last_paid_date: string | null;
  status: ErpContractStatus;
  close_kind: "final" | "terminated" | null;
  paid_date: string | null;
  in_date: string | null;
  out_date: string | null;
  shipped: boolean;
  doc: string | null;
  /** The contract currency of the ERP document (terms.currency: KRW · USD · EUR …); null when the mirror has none. */
  currency: string | null;
  /** Kit 0.12.6: the ERP's 수출 말소일 (vehicle.deregDate); null before the import that brings it, or none. */
  dereg_date: string | null;
  /** Kit 0.12.9 (025_erp_pi_docs): the document's P/I 발행일 · 정식 계약일 · 견적번호 (PI_YYMMDD-NN); null without one. */
  pi_date: string | null;
  final_date: string | null;
  pi_no: string | null;
  /** Kit 0.12.9: a 견적 line's document vehicle (the representative's erp_vid); null on a contract line. */
  doc_vid: string | null;
}

/** The contract columns as the screen files read them (dates as YYYY-MM-DD, amounts as numbers). */
export const CONTRACT_COLUMNS = `erp_vid, buyer_code, contract_no, to_char(contract_date, 'YYYY-MM-DD') AS contract_date, model, year,
  vin_tail, amount_krw::float8 AS amount_krw, amount_usd::float8 AS amount_usd, received_krw::float8 AS received_krw,
  to_char(last_paid_date, 'YYYY-MM-DD') AS last_paid_date, status, close_kind, to_char(paid_date, 'YYYY-MM-DD') AS paid_date,
  to_char(in_date, 'YYYY-MM-DD') AS in_date, to_char(out_date, 'YYYY-MM-DD') AS out_date, shipped, doc, currency,
  to_char(dereg_date, 'YYYY-MM-DD') AS dereg_date, to_char(pi_date, 'YYYY-MM-DD') AS pi_date, to_char(final_date, 'YYYY-MM-DD') AS final_date,
  pi_no, doc_vid`;

/** The digits of an account number ("000-000-000000" → "000000000000"), at most 64. */
export const accountDigits = (account: string | null | undefined): string => (account ?? "").replace(/\D/gu, "").slice(0, 64);
/** The last four digits ("" when there are none). */
export const digitsLast4 = (digits: string): string => digits.slice(-4);

/** The seller row (null before any import wrote one). */
export async function readSeller(q: Queryable): Promise<ErpSellerRow | null> {
  const { rows } = await q.query<{
    name: string | null; bank: string | null; account: string | null; beneficiary: string | null; swift: string | null; account_digits: string | null;
    import_id: string | null; changed_at: Date | string | null; previous_last4: string | null;
  }>("SELECT name, bank, account, beneficiary, swift, account_digits, import_id::text AS import_id, changed_at, previous_last4 FROM crm_erp_seller WHERE id");
  const r = rows[0];
  if (!r) return null;
  return { ...r, account_digits: r.account_digits ?? "", changed_at: iso(r.changed_at) };
}

/** The seller account's digits when the seller row has an account; null otherwise (then no account may be sent). */
export async function sellerAccountDigits(q: Queryable): Promise<string | null> {
  const s = await readSeller(q);
  return s && s.account_digits.length >= 4 ? s.account_digits : null;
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

/** The contract lines of a ledger's lines: a P/I-only line (견적, kit 0.12.9) is no contract (ERP R-13.10). */
const contractLines = (lines: ReadonlyArray<{ status: string }>): number => lines.filter((l) => l.status !== "견적").length;

const BUYERS_SQL = `
INSERT INTO crm_erp_buyers (code, iso, name, phone, messenger, email, phones, aliases, legacy, import_id)
SELECT r.code, r.iso, r.name, r.phone, r.messenger, r.email, coalesce(r.phones, '{}'::text[]), coalesce(r.aliases, '[]'::jsonb),
       coalesce(r.legacy, false), $2::bigint
  FROM jsonb_to_recordset($1::jsonb) AS r(code text, iso text, name text, phone text, messenger text, email text, phones text[],
                                          aliases jsonb, legacy boolean)`;

const CONTRACTS_SQL = `
INSERT INTO crm_erp_contracts (erp_vid, buyer_code, contract_no, contract_date, model, year, vin_tail, amount_krw, amount_usd,
                               received_krw, last_paid_date, status, close_kind, paid_date, in_date, out_date, shipped, doc, currency,
                               dereg_date, pi_date, final_date, pi_no, doc_vid, import_id)
SELECT r.erp_vid, r.buyer_code, r.contract_no, r.contract_date, r.model, r.year, r.vin_tail, r.amount_krw, r.amount_usd,
       coalesce(r.received_krw, 0), r.last_paid_date, r.status, r.close_kind, r.paid_date, r.in_date, r.out_date,
       coalesce(r.shipped, false), r.doc, r.currency, r.dereg_date, r.pi_date, r.final_date, r.pi_no, r.doc_vid, $2::bigint
  FROM jsonb_to_recordset($1::jsonb) AS r(erp_vid text, buyer_code text, contract_no text, contract_date date, model text,
                                          year smallint, vin_tail text, amount_krw numeric, amount_usd numeric, received_krw numeric,
                                          last_paid_date date, status text, close_kind text, paid_date date, in_date date,
                                          out_date date, shipped boolean, doc text, currency text, dereg_date date, pi_date date,
                                          final_date date, pi_no text, doc_vid text)`;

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
   * row, then buyers and contracts, then the onImported hook. Only the mirror's columns are written (migration 011, the
   * currency of 014, the 말소일 of 019 and the P/I columns of 025) - the extract's stock days are not stored. A failure anywhere rolls all of it back. Refused (ErpImportError) without a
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
        contractLines(extract.contracts),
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
      currency: c.currency ?? null,
      dereg_date: c.dereg_date ?? null,
      pi_date: c.pi_date ?? null,
      final_date: c.final_date ?? null,
      pi_no: c.pi_no ?? null,
      doc_vid: c.doc_vid ?? null,
    }));
    for (let i = 0; i < buyers.length; i += CHUNK) await q.query(BUYERS_SQL, [JSON.stringify(buyers.slice(i, i + CHUNK)), importId]);
    for (let i = 0; i < contracts.length; i += CHUNK) await q.query(CONTRACTS_SQL, [JSON.stringify(contracts.slice(i, i + CHUNK)), importId]);
    if (extract.seller !== undefined) await this.replaceSeller(q, extract.seller, importId, meta.at ?? new Date().toISOString());
    if (this.opts.onImported) {
      try {
        await this.opts.onImported(q);
      } catch (err) {
        throw new ErpImportError(`불러온 뒤 바이어 연결을 갱신하지 못해 가져오기를 되돌렸습니다 (${errorClass(err)})`);
      }
    }
    await this.prune(q);
    return { import_id: importId, buyers: buyers.length, contracts: contractLines(contracts) };
  }

  /**
   * The seller row of this import (in its transaction): the ledger's seller settings, or an empty row when it has none.
   * When the account's digits differ from the row before (an account that appears, changes or disappears), changed_at
   * becomes the import time and previous_last4 the old last four digits; otherwise both stay as they were. The first
   * import that writes a row is no change.
   */
  async replaceSeller(q: Queryable, seller: ErpSeller | null, importId: string, at: string): Promise<void> {
    const before = await readSeller(q);
    const digits = accountDigits(seller?.account);
    const changed = before !== null && before.account_digits !== digits;
    await q.query(
      `INSERT INTO crm_erp_seller (id, name, bank, account, beneficiary, swift, account_digits, import_id, changed_at, previous_last4)
       VALUES (true, $1, $2, $3, $4, $5, $6, $7::bigint, $8, $9)
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, bank = EXCLUDED.bank, account = EXCLUDED.account, beneficiary = EXCLUDED.beneficiary,
              swift = EXCLUDED.swift, account_digits = EXCLUDED.account_digits, import_id = EXCLUDED.import_id, changed_at = EXCLUDED.changed_at,
              previous_last4 = EXCLUDED.previous_last4`,
      [
        seller?.name ?? null,
        seller?.bank ?? null,
        seller?.account ?? null,
        seller?.beneficiary ?? null,
        seller?.swift ?? null,
        digits,
        importId,
        changed ? at : (before?.changed_at ?? null),
        changed ? digitsLast4(before!.account_digits) : (before?.previous_last4 ?? null),
      ],
    );
  }

  /** The seller account as a status line shows it (last four digits); null before any import wrote a seller row. */
  async sellerStatus(q: Queryable = this.db): Promise<ErpSellerStatus | null> {
    const s = await readSeller(q);
    if (!s) return null;
    return { account_last4: s.account_digits ? digitsLast4(s.account_digits) : null, changed_at: s.changed_at, previous_last4: s.previous_last4 || null };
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

  /** Rows in the mirror now (contract lines: not the 견적 ones). */
  async counts(q: Queryable = this.db): Promise<{ buyers: number; contracts: number }> {
    const { rows } = await q.query<{ buyers: number | string; contracts: number | string }>(
      "SELECT (SELECT count(*) FROM crm_erp_buyers)::int AS buyers, (SELECT count(*) FROM crm_erp_contracts WHERE status <> '견적')::int AS contracts",
    );
    return { buyers: Number(rows[0]?.buyers ?? 0), contracts: Number(rows[0]?.contracts ?? 0) };
  }

  /** The mirror's counts, the import it holds and the latest attempt (for `crm erp-buyers-status` and the screen). */
  async status(q: Queryable = this.db): Promise<ErpMirrorStatus> {
    const [counts, current, last] = [await this.counts(q), await this.lastOk(q), (await this.lastImports(1, q))[0] ?? null];
    return { ...counts, current, last, seller: await this.sellerStatus(q) };
  }
}
