import fs from "node:fs/promises";
import path from "node:path";
import pg from "pg";
import { logError } from "./log.ts";

pg.types.setTypeParser(20, Number);
/* date columns stay "YYYY-MM-DD"; a JS Date would shift them by the server zone. */
pg.types.setTypeParser(1082, (v) => v);

export type Row = Record<string, any>;
export interface Q { query(text: string, params?: unknown[]): Promise<{ rows: Row[]; rowCount: number | null }> }
export interface Db extends Q { schema: string; source: string; tx<T>(fn: (q: Q) => Promise<T>): Promise<T>; close(): Promise<void>;
  /* Hears NOTIFY on "<schema>_<name>" over a connection of its own. Settles when it is listening. `lost` runs once if that connection ends later; listen again then. */
  listen(name: string, heard: (payload: string) => void, lost: () => void): Promise<void>;
  /* Rows that are the same for everybody, read once for all phones. A write to one of `tables` through this object drops them at once;
     what another copy of the server wrote is seen within SHARED_MS. Never change what comes back. */
  shared<T>(name: string, tables: string[], load: () => Promise<T>): Promise<T>;
}

const SHARED_MS = 2000, PREPARED_MAX = 600;
const NAME = /^[a-z_][a-z0-9_]{0,62}$/;
/* schema: the app's own tables. source: the schema where the website publishes app_participant_source. */
export function createDb(connectionString: string, schema = "app", source = "public", max = 10): Db {
  if (!NAME.test(schema) || !NAME.test(source)) throw new Error("Invalid schema name.");
  const pool = new pg.Pool({ connectionString, max, connectionTimeoutMillis: 8000, options: `-c search_path=${schema} -c statement_timeout=30000 -c idle_in_transaction_session_timeout=30000` });
  pool.on("error", (e) => logError("db_pool_error", e));
  const listeners = new Set<pg.Client>();
  const kept = new Map<string, { tables: string[]; until: number; value: Promise<unknown> }>();
  const wrote = (text: string) => { if (kept.size && !/^\s*SELECT\b/i.test(text)) for (const [name, k] of kept) if (k.tables.some((t) => text.includes(t))) kept.delete(name); };
  /* The database plans a named question once for each connection. A migration of a newer copy can make a plan invalid: then all get new names. */
  const names = new Map<string, string>();
  let age = 0;
  const ask = async (text: string, params?: unknown[]) => {
    if (!params?.length) return pool.query(text);
    let name = names.get(text);
    if (!name && names.size < PREPARED_MAX) names.set(text, name = `q${age}_${names.size}`);
    if (!name) return pool.query(text, params as any[]);
    try { return await pool.query({ name, text, values: params as any[] }); }
    catch (e) {
      if ((e as { code?: string }).code !== "0A000") throw e;
      if (names.get(text) === name) { names.clear(); age++; }
      return pool.query(text, params as any[]);
    }
  };
  return {
    schema, source,
    async query(text, params) { try { return await ask(text, params); } finally { wrote(text); } },
    shared<T>(name: string, tables: string[], load: () => Promise<T>): Promise<T> {
      const had = kept.get(name);
      if (had && had.until > performance.now()) return had.value as Promise<T>;
      const value = load(), mine = { tables, until: performance.now() + SHARED_MS, value };
      kept.set(name, mine);
      value.catch(() => { if (kept.get(name) === mine) kept.delete(name); });
      return value;
    },
    async tx(fn) {
      const c = await pool.connect(), texts: string[] = [];
      try {
        await c.query("BEGIN");
        const r = await fn({ query: (text, params) => { texts.push(text); return c.query(text, params as any[]); } });
        await c.query("COMMIT");
        return r;
      } catch (e) {
        await c.query("ROLLBACK").catch(() => {});
        throw e;
      } finally { c.release(); texts.forEach(wrote); }
    },
    async listen(name, heard, lost) {
      const channel = `${schema}_${name}`;
      if (!NAME.test(channel)) throw new Error("Invalid channel name.");
      const c = new pg.Client({ connectionString, keepAlive: true, connectionTimeoutMillis: 5000 });
      let up = false;
      const end = () => { listeners.delete(c); if (up) { up = false; lost(); } };
      c.on("error", (e) => { logError("db_listen_error", e); end(); void c.end().catch(() => {}); });
      c.on("end", end);
      c.on("notification", (n) => heard(n.payload ?? ""));
      listeners.add(c);
      try { await c.connect(); await c.query(`LISTEN ${channel}`); up = true; }
      catch (e) { listeners.delete(c); void c.end().catch(() => {}); throw e; }
    },
    async close() { await Promise.all([...listeners].map((c) => c.end().catch(() => {}))); await pool.end(); }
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
