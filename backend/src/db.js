import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { SITE } from "./catalog.js";

/* bigint (OID 20) arrives as a string by default; every bigint in this schema (money in minor units, epoch ms) is a safe integer. */
pg.types.setTypeParser(20, (v) => Number(v));

const here = path.dirname(fileURLToPath(import.meta.url));
export const MIGRATIONS_DIR = path.join(here, "../migrations");

/* Timestamps are timestamptz in the database and epoch milliseconds in the API and the service code (unchanged shapes).
   ms(col) reads a column as epoch ms; ts(n) turns parameter $n (epoch ms) into a timestamptz. Both are fixed fragments:
   only the parameter index is interpolated, never a value. */
export const ms = (col) => `(extract(epoch from ${col}) * 1000)::bigint`;
export const ts = (n) => `to_timestamp($${Number(n)}::bigint / 1000.0)`;

export const ORDER_COLS = [
  "code", "kind", "email", "name", "phone", "items_json", "amount", "status", "note",
  `${ms("created_at")} AS created_at`, `${ms("expires_at")} AS expires_at`, `${ms("paid_at")} AS paid_at`,
  "payment_method", "provider", "provider_ref", "provider_currency", "provider_amount", "checkin_token", "poll_token_hash",
  "package_id", "voucher_code", "half_choice", "transfer_content", "match_keys",
  `${ms("host_submitted_at")} AS host_submitted_at`, "confirmed_by", `${ms("cancelled_at")} AS cancelled_at`, "cancelled_by", `${ms("slots_released_at")} AS slots_released_at`,
  `${ms("reviewed_at")} AS reviewed_at`, "reviewed_by",
  "paid_method", "paid_reference", "paid_note",
  `${ms("cancel_requested_at")} AS cancel_requested_at`, "cancel_request_reason", `${ms("cancel_request_decided_at")} AS cancel_request_decided_at`,
  "cancel_request_decision", "cancel_request_decided_by", "cancel_request_note",
  "EXISTS (SELECT 1 FROM order_files f WHERE f.order_code = orders.code AND f.kind = 'payment_proof') AS has_proof"
].join(", ");

const SCHEMA_RE = /^[a-z_][a-z0-9_]{0,62}$/;
const assertSchema = (s) => { if (!SCHEMA_RE.test(s)) throw new Error(`Invalid schema name "${s}".`); return s; };

/* Applies backend/migrations/NNN_name.sql in name order and records each file in schema_migrations.
   An advisory lock (per schema) makes it safe to run twice and from two processes at once. Returns the names applied now. */
export async function runMigrations(pool, dir = MIGRATIONS_DIR) {
  const files = (await fs.readdir(dir)).filter((f) => /^\d+_.+\.sql$/.test(f)).sort();
  const client = await pool.connect();
  try {
    await client.query("SELECT pg_advisory_lock(hashtext('ilead:migrations:' || current_schema()))");
    try {
      await client.query("CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
      const done = new Set((await client.query("SELECT name FROM schema_migrations")).rows.map((r) => r.name));
      const applied = [];
      for (const f of files) {
        if (done.has(f)) continue;
        const sql = await fs.readFile(path.join(dir, f), "utf8");
        try {
          await client.query("BEGIN");
          await client.query(sql);
          await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [f]);
          await client.query("COMMIT");
        } catch (e) {
          try { await client.query("ROLLBACK"); } catch {}
          throw new Error(`Migration ${f} failed: ${e.message}`);
        }
        applied.push(f);
      }
      return applied;
    } finally {
      await client.query("SELECT pg_advisory_unlock(hashtext('ilead:migrations:' || current_schema()))");
    }
  } finally {
    client.release();
  }
}

/* The config is the source of truth for deal totals (inserted once) and voucher codes and quotas (synced); the sold / used counts live in the database and are kept. */
export async function seed(db) {
  for (const d of SITE.promo.deals) {
    await db.query("INSERT INTO deal_slots (deal_id, total) VALUES ($1, $2) ON CONFLICT (deal_id) DO NOTHING", [d.id, d.slots]);
  }
  /* SITE.vouchers is only a seed. A code that does not exist yet is inserted. A row that exists is never overwritten (admin edits win,
     `used` is kept); the one exception is a legacy row from before migration 004 (type IS NULL), which only gets its descriptive
     columns filled in: its quota and used count stay. */
  for (const v of SITE.vouchers || []) {
    const code = String(v.code).trim().toUpperCase();
    const quota = v.quota == null ? null : Number(v.quota);
    const json = (x) => (x == null ? null : JSON.stringify(x));
    await db.query(
      `INSERT INTO vouchers (code, quota, label, type, percent, price_json, applies_to, delegate_types, regions, entities,
                             valid_from, valid_until, active, updated_at, updated_by, amount_off)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::date, $12::date, true, now(), 'seed', $13)
       ON CONFLICT (code) DO UPDATE SET label = EXCLUDED.label, type = EXCLUDED.type, percent = EXCLUDED.percent, amount_off = EXCLUDED.amount_off,
         price_json = EXCLUDED.price_json, applies_to = EXCLUDED.applies_to, delegate_types = EXCLUDED.delegate_types,
         regions = EXCLUDED.regions, entities = EXCLUDED.entities, valid_from = EXCLUDED.valid_from,
         valid_until = EXCLUDED.valid_until, active = true, updated_at = now(), updated_by = 'seed'
       WHERE vouchers.type IS NULL`,
      [code, quota, v.label || code, v.type, v.type === "percent" ? Number(v.percent) : null, json(v.price),
        JSON.stringify(v.appliesTo || []), JSON.stringify(v.delegateTypes || ["vn", "idg"]), json(v.regions),
        json(Array.isArray(v.entities) && v.entities.length ? v.entities : null), v.validFrom || null, v.validUntil || null, v.type === "amount" ? Number(v.amountOff) : null]
    );
  }
}

/* Pool wrapper. query(text, params) runs one statement; tx(fn) runs fn(client) between BEGIN and COMMIT on one client and
   rolls back when fn throws. `schema` (tests) pins search_path to its own schema so parallel files never share tables. */
export function createDb({ connectionString = process.env.DATABASE_URL, schema = null, max = 10 } = {}) {
  if (!connectionString) throw new Error("DATABASE_URL is required.");
  if (schema) assertSchema(schema);
  const pool = new pg.Pool({ connectionString, max, ...(schema ? { options: `-c search_path=${schema}` } : {}) });
  pool.on("error", (e) => console.error("[db_pool_error]", e?.message || e));

  const db = {
    pool,
    schema,
    query: (text, params) => pool.query(text, params),
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const r = await fn(client);
        await client.query("COMMIT");
        return r;
      } catch (e) {
        try { await client.query("ROLLBACK"); } catch {}
        throw e;
      } finally {
        client.release();
      }
    },
    async migrate() {
      if (schema) {
        const c = new pg.Client({ connectionString });
        await c.connect();
        try { await c.query(`CREATE SCHEMA IF NOT EXISTS ${schema}`); } finally { await c.end(); }
      }
      return runMigrations(pool);
    },
    async init() { await db.migrate(); await seed(db); return db; },
    close: () => pool.end()
  };
  return db;
}

/* Connects, applies pending migrations and seeds deal slots and vouchers. */
export async function openDb(opts = {}) {
  const db = createDb(opts);
  try { return await db.init(); } catch (e) { await db.close().catch(() => {}); throw e; }
}
