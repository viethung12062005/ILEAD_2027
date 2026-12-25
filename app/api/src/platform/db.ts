import fs from "node:fs/promises";
import path from "node:path";
import pg from "pg";
import { logError } from "./log.ts";

pg.types.setTypeParser(20, Number);
/* date columns stay "YYYY-MM-DD"; a JS Date would shift them by the server zone. */
pg.types.setTypeParser(1082, (v) => v);

export type Row = Record<string, any>;
export interface Q { query(text: string, params?: unknown[]): Promise<{ rows: Row[]; rowCount: number | null }> }
export interface Db extends Q { schema: string; source: string; tx<T>(fn: (q: Q) => Promise<T>): Promise<T>; close(): Promise<void> }

const NAME = /^[a-z_][a-z0-9_]{0,62}$/;
/* schema: the app's own tables. source: the schema where the website publishes app_participant_source. */
export function createDb(connectionString: string, schema = "app", source = "public", max = 10): Db {
  if (!NAME.test(schema) || !NAME.test(source)) throw new Error("Invalid schema name.");
  const pool = new pg.Pool({ connectionString, max, options: `-c search_path=${schema}` });
  pool.on("error", (e) => logError("db_pool_error", e));
  return {
    schema, source,
    query: (text, params) => pool.query(text, params as any[]),
    async tx(fn) {
      const c = await pool.connect();
      try {
        await c.query("BEGIN");
        const r = await fn(c as unknown as Q);
        await c.query("COMMIT");
        return r;
      } catch (e) {
        await c.query("ROLLBACK").catch(() => {});
        throw e;
      } finally { c.release(); }
    },
    close: () => pool.end()
  };
}

/* Applies NNN_name.sql files once each, under a lock, in the schema of `db`. */
export async function migrate(db: Db, dir: string): Promise<string[]> {
  const files = (await fs.readdir(dir)).filter((f) => /^\d+_.+\.sql$/.test(f)).sort();
  const exists = await db.query("SELECT 1 FROM information_schema.schemata WHERE schema_name = $1", [db.schema]);
  if (!exists.rowCount) await db.query(`CREATE SCHEMA IF NOT EXISTS ${db.schema}`);
  return db.tx(async (q) => {
    await q.query("SELECT pg_advisory_xact_lock(hashtext('ilead-app:' || current_schema()))");
    await q.query("CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
    const done = new Set((await q.query("SELECT name FROM schema_migrations")).rows.map((r) => r.name));
    const todo = files.filter((f) => !done.has(f));
    for (const f of todo) {
      try { await q.query(await fs.readFile(path.join(dir, f), "utf8")); } catch (e) { throw new Error(`Migration ${f} failed: ${(e as Error).message}`); }
      await q.query("INSERT INTO schema_migrations (name) VALUES ($1)", [f]);
    }
    return todo;
  });
}
