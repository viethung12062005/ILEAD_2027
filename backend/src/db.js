import { DatabaseSync } from "node:sqlite";
import { SITE } from "./catalog.js";

export function openDb(path = ":memory:") {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (
      email TEXT PRIMARY KEY, created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS magic_links (
      token_hash TEXT PRIMARY KEY, email TEXT NOT NULL, expires_at INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY, email TEXT NOT NULL, expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS orders (
      code TEXT PRIMARY KEY,
      kind TEXT NOT NULL CHECK (kind IN ('merch','registration')),
      email TEXT NOT NULL, name TEXT NOT NULL, phone TEXT,
      items_json TEXT NOT NULL, amount INTEGER NOT NULL CHECK (amount > 0),
      status TEXT NOT NULL CHECK (status IN ('PENDING','PAID','EXPIRED','REVIEW')),
      note TEXT, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, paid_at INTEGER,
      payment_method TEXT NOT NULL DEFAULT 'vietqr',
      provider TEXT,
      provider_ref TEXT,
      provider_currency TEXT NOT NULL DEFAULT 'vnd',
      provider_amount INTEGER,
      checkin_token TEXT,
      poll_token_hash TEXT
    );
    CREATE INDEX IF NOT EXISTS orders_email ON orders(email);
    CREATE INDEX IF NOT EXISTS orders_status_exp ON orders(status, expires_at);
    CREATE TABLE IF NOT EXISTS registrations (
      order_code TEXT PRIMARY KEY REFERENCES orders(code), email TEXT NOT NULL, data_json TEXT NOT NULL, created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS payments (
      provider TEXT NOT NULL, txn_id TEXT NOT NULL, order_code TEXT, amount INTEGER NOT NULL,
      content TEXT, result TEXT NOT NULL, raw_json TEXT NOT NULL, received_at INTEGER NOT NULL,
      PRIMARY KEY (provider, txn_id)
    );
    CREATE TABLE IF NOT EXISTS deal_slots (
      deal_id TEXT PRIMARY KEY, total INTEGER NOT NULL, sold INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS vouchers (
      code TEXT PRIMARY KEY, quota INTEGER, used INTEGER NOT NULL DEFAULT 0
    );
  `);
  /* Safe migrations for pre-existing local SQLite databases. */
  const cols = new Set(db.prepare("PRAGMA table_info(orders)").all().map((c) => c.name));
  if (!cols.has("payment_method")) db.exec("ALTER TABLE orders ADD COLUMN payment_method TEXT NOT NULL DEFAULT 'vietqr'");
  if (!cols.has("provider")) db.exec("ALTER TABLE orders ADD COLUMN provider TEXT");
  if (!cols.has("provider_ref")) db.exec("ALTER TABLE orders ADD COLUMN provider_ref TEXT");
  if (!cols.has("provider_currency")) db.exec("ALTER TABLE orders ADD COLUMN provider_currency TEXT NOT NULL DEFAULT 'vnd'");
  if (!cols.has("provider_amount")) db.exec("ALTER TABLE orders ADD COLUMN provider_amount INTEGER");
  if (!cols.has("checkin_token")) db.exec("ALTER TABLE orders ADD COLUMN checkin_token TEXT");
  if (!cols.has("poll_token_hash")) db.exec("ALTER TABLE orders ADD COLUMN poll_token_hash TEXT");
  if (!cols.has("package_id")) db.exec("ALTER TABLE orders ADD COLUMN package_id TEXT");
  if (!cols.has("voucher_code")) db.exec("ALTER TABLE orders ADD COLUMN voucher_code TEXT");
  if (!cols.has("half_choice")) db.exec("ALTER TABLE orders ADD COLUMN half_choice TEXT");
  if (!cols.has("transfer_content")) db.exec("ALTER TABLE orders ADD COLUMN transfer_content TEXT");
  if (!cols.has("match_keys")) db.exec("ALTER TABLE orders ADD COLUMN match_keys TEXT");
  db.exec("CREATE INDEX IF NOT EXISTS orders_status_exp ON orders(status, expires_at)");
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS orders_provider_ref_uniq ON orders(provider, provider_ref) WHERE provider_ref IS NOT NULL");

  const seed = db.prepare("INSERT OR IGNORE INTO deal_slots (deal_id, total) VALUES (?, ?)");
  for (const d of SITE.promo.deals) seed.run(d.id, d.slots);
  /* The config is the source of truth for voucher codes and quotas; the used count lives in the database and is kept. */
  const vSeed = db.prepare("INSERT OR IGNORE INTO vouchers (code, quota) VALUES (?, ?)");
  const vSync = db.prepare("UPDATE vouchers SET quota=? WHERE code=?");
  for (const v of SITE.vouchers || []) {
    const code = String(v.code).trim().toUpperCase();
    const quota = v.quota == null ? null : Number(v.quota);
    vSeed.run(code, quota);
    vSync.run(quota, code);
  }
  return db;
}

/* BEGIN IMMEDIATE ... COMMIT; rolls back safely when fn throws. */
export function tx(db, fn) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const r = fn();
    db.exec("COMMIT");
    return r;
  } catch (e) {
    try { db.exec("ROLLBACK"); } catch {}
    throw e;
  }
}
