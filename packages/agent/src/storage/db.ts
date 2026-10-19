/**
 * Database access the CRM needs: parameterised queries, multi-statement exec
 * (migrations) and transactions. Production runs on node-postgres; tests and
 * local trials on PGlite (in-process PostgreSQL with pgvector).
 */
import pg from "pg";

export interface QueryResult<R> {
  rows: R[];
}

export interface Queryable {
  query<R = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<QueryResult<R>>;
  /** Several statements, no parameters (migrations). */
  exec(sql: string): Promise<void>;
}

export interface Db extends Queryable {
  transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** node-postgres pool; `connectionString` comes from CRM_DATABASE_URL and is never logged. */
export function pgDb(connectionString: string, opts: { max?: number } = {}): Db {
  const pool = new pg.Pool({ connectionString, max: opts.max ?? 10 });
  const wrap = (c: pg.Pool | pg.PoolClient): Queryable => ({
    query: async <R>(sql: string, params?: unknown[]) => ({ rows: (await c.query(sql, params)).rows as R[] }),
    exec: async (sql: string) => void (await c.query(sql)),
  });
  return {
    ...wrap(pool),
    async transaction(fn) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const out = await fn(wrap(client));
        await client.query("COMMIT");
        return out;
      } catch (err) {
        await client.query("ROLLBACK").catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    },
    close: () => endPool(pool),
  };
}

/**
 * pool.end() resolves once every client was handed to end(), not once its socket closed. An idle client the server
 * drops in between (its stop, a restart) still carries the pool's idle listener, which re-emits the error as the
 * pool's 'error' - with no listener that throws out of the socket. While closing, that error is expected and dropped,
 * and close waits (5 s at most) until each client's end came back.
 */
async function endPool(pool: pg.Pool): Promise<void> {
  pool.on("error", () => {});
  let left = pool.totalCount;
  let done = (): void => {};
  const ended = new Promise<void>((resolve) => {
    done = resolve;
    if (left <= 0) resolve();
  });
  pool.on("remove", () => {
    if (--left <= 0) done();
  });
  await pool.end();
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([ended, new Promise<void>((resolve) => (timer = setTimeout(resolve, 5_000).unref()))]);
  clearTimeout(timer);
}

/** The slice of PGlite this adapter uses (PGlite stays a dev dependency). */
export interface PGliteLike {
  query<R>(sql: string, params?: unknown[]): Promise<{ rows: R[] }>;
  exec(sql: string): Promise<unknown>;
  transaction<T>(fn: (tx: { query<R>(sql: string, params?: unknown[]): Promise<{ rows: R[] }>; exec(sql: string): Promise<unknown> }) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export function pgliteDb(db: PGliteLike): Db {
  return {
    query: async <R>(sql: string, params?: unknown[]) => ({ rows: (await db.query<R>(sql, params)).rows }),
    exec: async (sql) => void (await db.exec(sql)),
    transaction: (fn) =>
      db.transaction((tx) =>
        fn({
          query: async <R>(sql: string, params?: unknown[]) => ({ rows: (await tx.query<R>(sql, params)).rows }),
          exec: async (sql) => void (await tx.exec(sql)),
        }),
      ),
    close: () => db.close(),
  };
}

/** In-process PostgreSQL with pgvector, for tests and local trials (`dataDir` omitted = in memory). */
export async function openPglite(dataDir?: string): Promise<Db> {
  const [{ PGlite }, { vector }] = await Promise.all([import("@electric-sql/pglite"), import("@electric-sql/pglite-pgvector")]);
  const db = await PGlite.create({ ...(dataDir ? { dataDir } : {}), extensions: { vector } });
  return pgliteDb(db as unknown as PGliteLike);
}

/** Where a database lives, without credentials or query options (safe to show on screens and logs). */
export function describeDatabase(connectionString: string): string {
  try {
    const u = new URL(connectionString);
    return `${u.protocol}//${u.hostname}${u.port ? ":" + u.port : ""}${u.pathname}`;
  } catch {
    return "postgresql (unparsable URL)";
  }
}
