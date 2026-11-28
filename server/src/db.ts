import pg from 'pg';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// Return bigint counts and numerics as JS numbers; values here stay well within range.
pg.types.setTypeParser(20, (v) => parseInt(v, 10));
pg.types.setTypeParser(1700, (v) => parseFloat(v));

export type Db = pg.Pool;
export type Tx = pg.PoolClient;
export type Queryable = Pick<pg.Pool, 'query'>;

export function createPool(url: string): Db {
  // "Today" totals use the database session's timezone, so follow the app's TZ setting.
  const tz = process.env.TZ && /^[A-Za-z0-9_+\-/]+$/.test(process.env.TZ) ? process.env.TZ : undefined;
  return new pg.Pool({ connectionString: url, max: 10, options: tz ? `-c timezone=${tz}` : undefined });
}

export async function withTx<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** Apply any .sql files in migrations/ that have not run yet, in name order. */
export async function migrate(db: Db, log: (msg: string) => void = () => {}): Promise<void> {
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');
  const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  await withTx(db, async (tx) => {
    // Serialize concurrent starts (e.g. two containers booting at once).
    await tx.query('SELECT pg_advisory_xact_lock(724001)');
    await tx.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    const done = new Set((await tx.query<{ name: string }>('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
    for (const file of files) {
      if (done.has(file)) continue;
      await tx.query(readFileSync(path.join(dir, file), 'utf8'));
      await tx.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
      log(`Applied migration ${file}`);
    }
  });
}
