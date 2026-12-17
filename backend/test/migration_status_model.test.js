import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import pg from "pg";
import { runMigrations, MIGRATIONS_DIR } from "../src/db.js";
import { TEST_DATABASE_URL } from "./helpers.js";

/* Migrations 029 and 030 on a database at migration 023 (the production state): rows backfill into the new statuses,
   an unknown status stops the migration, and the status log gets one row per registration. */
const admin = new pg.Client({ connectionString: TEST_DATABASE_URL });
const schemas = [];
const tmpDirs = [];
after(async () => {
  for (const s of schemas) await admin.query(`DROP SCHEMA IF EXISTS "${s}" CASCADE`);
  await admin.end();
  for (const d of tmpDirs) await fs.rm(d, { recursive: true, force: true });
});

async function dbAt023() {
  if (!admin._connected && !admin._connecting) await admin.connect().catch(() => {});
  const schema = `m_${Math.random().toString(16).slice(2, 12)}`;
  schemas.push(schema);
  await admin.query(`CREATE SCHEMA "${schema}"`);
  const pool = new pg.Pool({ connectionString: TEST_DATABASE_URL, max: 2, options: `-c search_path=${schema}` });
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mig-"));
  tmpDirs.push(dir);
  for (const f of (await fs.readdir(MIGRATIONS_DIR)).filter((x) => /^\d+_.+\.sql$/.test(x) && Number(x.slice(0, 3)) <= 23)) await fs.copyFile(path.join(MIGRATIONS_DIR, f), path.join(dir, f));
  await runMigrations(pool, dir);
  return pool;
}
const insert = (pool, code, status, extra = {}) => pool.query(
  `INSERT INTO orders (code, kind, status, name, email, amount, provider, created_at, expires_at, items_json, package_id, payment_method${extra.reviewed ? ", reviewed_at" : ""})
   VALUES ($1,'registration',$2,'N','n@example.org',1000,'manual',now(),now(),'[]','full','bank'${extra.reviewed ? ", now()" : ""})`, [code, status]
);

test("023 -> 030: PENDING by review, PAID and EXPIRED keep, a cancelled EXPIRED row becomes CANCELLED, one log row each, kind is gone", async () => {
  const pool = await dbAt023();
  try {
    await insert(pool, "ILDMIG00001", "PENDING");
    await insert(pool, "ILDMIG00002", "PENDING", { reviewed: true });
    await insert(pool, "ILDMIG00003", "PAID");
    await insert(pool, "ILDMIG00004", "EXPIRED");
    await insert(pool, "ILDMIG00005", "REVIEW");
    await insert(pool, "ILDMIG00006", "EXPIRED");
    await pool.query("UPDATE orders SET note='Cancelled by the customer.' WHERE code='ILDMIG00006'");
    await insert(pool, "ILDMIG00007", "EXPIRED");
    await pool.query("UPDATE orders SET cancelled_at=now() WHERE code='ILDMIG00007'");
    await runMigrations(pool);
    const rows = (await pool.query("SELECT code, status FROM registrations ORDER BY code")).rows;
    assert.deepEqual(rows.map((r) => r.status), ["IN_REVIEW", "AWAITING_PAYMENT", "PAID", "EXPIRED", "IN_REVIEW", "CANCELLED", "CANCELLED"]);
    const log = (await pool.query("SELECT registration_code, to_status, by FROM registration_status_log ORDER BY registration_code")).rows;
    assert.equal(log.length, 7); assert.ok(log.every((l) => l.by === "migration"));
    assert.equal((await pool.query("SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='registrations' AND column_name='kind'")).rowCount, 0);
    await assert.rejects(pool.query("UPDATE registrations SET status='PENDING' WHERE code='ILDMIG00001'"));
  } finally { await pool.end(); }
});

test("an unknown status stops migration 030", async () => {
  const pool = await dbAt023();
  try {
    await insert(pool, "ILDMIG00009", "PENDING");
    await pool.query("ALTER TABLE orders DROP CONSTRAINT orders_status_check");
    await pool.query("UPDATE orders SET status='WEIRD' WHERE code='ILDMIG00009'");
    await assert.rejects(runMigrations(pool), /030/);
  } finally { await pool.end(); }
});

test("an empty database migrates cleanly", async () => {
  const pool = await dbAt023();
  try {
    await runMigrations(pool);
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM registration_status_log")).rows[0].n, 0);
  } finally { await pool.end(); }
});
