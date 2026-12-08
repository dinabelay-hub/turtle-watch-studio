/**
 * PostgreSQL Database Connection & Migration Runner
 *
 * Production (NODE_ENV === 'production'):
 *   - Strictly requires DATABASE_URL (PostgreSQL). Fails fast on startup if missing.
 *   - Never falls back to temporary, file-based, or embedded storage.
 *
 * Non-production (local development & automated tests):
 *   - Uses pg.Pool when DATABASE_URL is configured.
 *   - An explicit PGlite selection uses embedded PostgreSQL persisted
 *     to LOCAL_PGDATA_DIR or .local-pgdata/) so the exact same PostgreSQL migrations
 *     and parameterized $1/$2 queries execute locally without an external daemon.
 */

import fs from 'fs';
import path from 'path';
import { Pool } from 'pg';
import type { PoolClient } from 'pg';

export interface QueryResult<T = Record<string, any>> {
  rows: T[];
  rowCount: number;
}

export interface QueryRunner {
  query<T = Record<string, any>>(sql: string, params?: unknown[]): Promise<QueryResult<T>>;
  exec(sql: string): Promise<void>;
}

export interface DatabaseHandle extends QueryRunner {
  driver: 'pg' | 'pglite';
  transaction<T>(fn: (tx: QueryRunner) => Promise<T>): Promise<T>;
  healthCheck(): Promise<{ ok: boolean; driver: 'pg' | 'pglite'; appliedMigrations: string[] }>;
  close(): Promise<void>;
}

export interface InitDatabaseOptions {
  databaseUrl?: string;
  nodeEnv?: string;
  localPgDataDir?: string;
  migrationsDir?: string;
  driver?: 'pg' | 'pglite';
  schema?: string;
  migrate?: boolean;
}

export function postgresPoolConfig(databaseUrl: string, nodeEnv: string) {
  let url: URL;
  try {
    url = new URL(databaseUrl);
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname) throw new Error();
  } catch {
    throw new Error('DATABASE_URL must be a valid PostgreSQL URL.');
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const mode = url.searchParams.get('sslmode');
  const local = ['localhost', '127.0.0.1', '::1'].includes(host);
  if (host.endsWith('.pooler.supabase.com') && url.port && url.port !== '5432') {
    throw new Error('Use the Supabase Session Pooler on port 5432.');
  }
  if (mode === 'disable' && (!local || nodeEnv === 'production')) {
    throw new Error('Remote PostgreSQL requires certificate-verified TLS.');
  }
  const caFile = process.env.PG_SSL_CA_FILE?.trim() || url.searchParams.get('sslrootcert');
  const secure = !local || nodeEnv === 'production' || Boolean(caFile) || Boolean(mode && mode !== 'disable');
  const max = Number(process.env.PG_POOL_MAX || 3);
  if (!Number.isInteger(max) || max < 1 || max > 20) {
    throw new Error('PG_POOL_MAX must be an integer between 1 and 20.');
  }
  return {
    host,
    port: Number(url.port || 5432),
    database: decodeURIComponent(url.pathname.slice(1)) || 'postgres',
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    ssl: secure ? { rejectUnauthorized: true, ca: caFile ? fs.readFileSync(caFile) : undefined } : false as const,
    max,
    idleTimeoutMillis: 15_000,
    connectionTimeoutMillis: 10_000,
  };
}

export async function createDatabase(options: InitDatabaseOptions = {}): Promise<DatabaseHandle> {
  const nodeEnv = options.nodeEnv ?? process.env.NODE_ENV ?? 'development';
  const databaseUrl = (options.databaseUrl ?? process.env.DATABASE_URL ?? '').trim();
  const migrationsDir =
    options.migrationsDir ?? path.join(process.cwd(), 'migrations');
  const driver = options.driver ?? (options.localPgDataDir !== undefined
    ? 'pglite' : process.env.DATABASE_DRIVER?.trim() || (databaseUrl ? 'pg' : undefined));
  const migrate = options.migrate ?? driver === 'pglite';
  if (driver !== 'pg' && driver !== 'pglite' && nodeEnv !== 'production') {
    throw new Error('Configure DATABASE_URL or explicitly select DATABASE_DRIVER=pglite.');
  }

  if (nodeEnv === 'production' && (!databaseUrl || driver !== 'pg')) {
    throw new Error(
      'FATAL: DATABASE_URL is required when NODE_ENV=production. ' +
        'Refusing to start or fall back to temporary storage in production.'
    );
  }

  let handle: DatabaseHandle;

  if (driver === 'pg') {
    if (!databaseUrl) throw new Error('DATABASE_URL is required for PostgreSQL.');
    const schema = options.schema ?? process.env.PG_APP_SCHEMA ?? 'public';
    if (!/^[a-z][a-z0-9_]{0,62}$/.test(schema)) throw new Error('Invalid PostgreSQL application schema.');
    const connection = postgresPoolConfig(databaseUrl, nodeEnv);
    const pool = new Pool({
      ...connection,
      async onConnect(client) {
        await client.query(`SET search_path TO "${schema}"`);
      },
    });
    pool.on('error', (error) => console.error('Idle PostgreSQL connection error', error.name));

    try {
      const database = await pool.query<{ name: string }>('SELECT current_database() AS name');
      if (database.rows[0]?.name !== connection.database) {
        throw new Error('The server connected to an unexpected PostgreSQL database.');
      }
      if (migrate && schema !== 'public') await pool.query(`CREATE SCHEMA IF NOT EXISTS "${schema}"`);
    } catch (error) {
      await pool.end();
      const code = (error as { code?: string }).code;
      throw new Error(`PostgreSQL startup connection failed${code ? ` (${code})` : ''}.`);
    }

    handle = {
      driver: 'pg',
      async query<T = Record<string, any>>(sql: string, params: unknown[] = []): Promise<QueryResult<T>> {
        const res = await pool.query(sql, params as any[]);
        return { rows: res.rows as T[], rowCount: res.rowCount ?? res.rows.length };
      },
      async exec(sql: string): Promise<void> {
        await pool.query(sql);
      },
      async transaction<T>(fn: (tx: QueryRunner) => Promise<T>): Promise<T> {
        const client: PoolClient = await pool.connect();
        try {
          await client.query('BEGIN');
          const txRunner: QueryRunner = {
            async exec(sql) { await client.query(sql); },
            async query<R = Record<string, any>>(sql: string, params: unknown[] = []): Promise<QueryResult<R>> {
              const res = await client.query(sql, params as any[]);
              return { rows: res.rows as R[], rowCount: res.rowCount ?? res.rows.length };
            },
          };
          const out = await fn(txRunner);
          await client.query('COMMIT');
          return out;
        } catch (err) {
          await client.query('ROLLBACK');
          throw err;
        } finally {
          client.release();
        }
      },
      async healthCheck() {
        await pool.query('SELECT 1');
        const m = await pool.query('SELECT version FROM schema_migrations ORDER BY version ASC');
        return {
          ok: true,
          driver: 'pg',
          appliedMigrations: m.rows.map((r: any) => String(r.version)),
        };
      },
      async close() {
        await pool.end();
      },
    };
  } else {
    // Non-production embedded real PostgreSQL engine via PGlite
    const { PGlite } = await import('@electric-sql/pglite');
    const dataDir =
      options.localPgDataDir ??
      process.env.LOCAL_PGDATA_DIR ??
      path.join(process.cwd(), '.local-pgdata');

    if (dataDir !== 'memory://') {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    const pglite = dataDir === 'memory://' ? new PGlite() : new PGlite(dataDir);
    await pglite.waitReady;

    handle = {
      driver: 'pglite',
      async query<T = Record<string, any>>(sql: string, params: unknown[] = []): Promise<QueryResult<T>> {
        const res = await pglite.query<T>(sql, params);
        return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
      },
      async exec(sql: string): Promise<void> {
        await pglite.exec(sql);
      },
      async transaction<T>(fn: (tx: QueryRunner) => Promise<T>): Promise<T> {
        return pglite.transaction(async (tx) => {
          const txRunner: QueryRunner = {
            async exec(sql) { await tx.exec(sql); },
            async query<R = Record<string, any>>(sql: string, params: unknown[] = []): Promise<QueryResult<R>> {
              const res = await tx.query<R>(sql, params);
              return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
            },
          };
          return fn(txRunner);
        });
      },
      async healthCheck() {
        await pglite.query('SELECT 1');
        const m = await pglite.query<{ version: string }>(
          'SELECT version FROM schema_migrations ORDER BY version ASC'
        );
        return {
          ok: true,
          driver: 'pglite',
          appliedMigrations: m.rows.map((r) => String(r.version)),
        };
      },
      async close() {
        await pglite.close();
      },
    };
  }

  try {
    if (migrate) {
      await runMigrations(handle, migrationsDir);
    } else {
      const applied = new Set((await handle.healthCheck()).appliedMigrations);
      const missing = fs.readdirSync(migrationsDir)
        .filter(file => file.endsWith('.sql') && !applied.has(file));
      if (missing.length) throw new Error(`Apply database migrations before starting Express: ${missing.join(', ')}.`);
    }
    return handle;
  } catch (error) {
    await handle.close();
    throw error;
  }
}

export async function runMigrations(db: DatabaseHandle, migrationsDir: string): Promise<string[]> {
  if (!fs.existsSync(migrationsDir)) {
    throw new Error(`Migrations directory not found: ${migrationsDir}`);
  }

  return db.transaction(async (transaction) => {
    if (db.driver === 'pg') {
      await transaction.query("SELECT pg_advisory_xact_lock(hashtext('turtle_watch_migrations:' || current_schema()))");
    }
    await transaction.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    const existing = await transaction.query<{ version: string }>('SELECT version FROM schema_migrations');
    const appliedSet = new Set(existing.rows.map((row) => row.version));
    const files = fs.readdirSync(migrationsDir).filter((file) => file.endsWith('.sql')).sort();
    const newlyApplied: string[] = [];
    for (const file of files) {
      if (appliedSet.has(file)) continue;
      await transaction.exec(fs.readFileSync(path.join(migrationsDir, file), 'utf-8'));
      await transaction.query('INSERT INTO schema_migrations (version) VALUES ($1)', [file]);
      newlyApplied.push(file);
    }
    return newlyApplied;
  });
}
