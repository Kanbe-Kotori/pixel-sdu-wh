import { readFile } from 'node:fs/promises';
import { Pool } from 'pg';

export interface Queryable {
  query<T extends Record<string, unknown> = Record<string, unknown>>(sql: string, values?: unknown[]): Promise<{rows: T[]}>;
}

export interface CampusDatabase extends Queryable {
  transaction<T>(run: (connection: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export async function initialize(db: CampusDatabase) {
  const schema = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');
  await db.transaction(async (connection) => {
    for (const statement of schema.split(';').filter((sql) => sql.trim())) await connection.query(statement);
  });
}

export async function pgliteDatabase(directory?: string): Promise<CampusDatabase> {
  const {PGlite} = await import('@electric-sql/pglite');
  const engine = new PGlite(directory);
  const db: CampusDatabase = {
    query: (sql, values) => engine.query(sql,values),
    transaction: (run) => engine.transaction(run),
    close: () => engine.close(),
  };
  try {
    await initialize(db);
    return db;
  } catch (error) {
    await db.close();
    throw error;
  }
}

export async function postgres(connectionString: string): Promise<CampusDatabase> {
  const pool = new Pool({ connectionString });
  const db: CampusDatabase = {
    query: (sql, values) => pool.query(sql, values),
    async transaction(run) {
      const connection = await pool.connect();
      try {
        await connection.query('BEGIN');
        const result = await run(connection);
        await connection.query('COMMIT');
        return result;
      } catch (error) {
        await connection.query('ROLLBACK');
        throw error;
      } finally {
        connection.release();
      }
    },
    close: () => pool.end(),
  };
  try {
    await initialize(db);
    return db;
  } catch (error) {
    await db.close();
    throw error;
  }
}
