import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import pg from "pg";
import { runMigrations, MIGRATIONS_DIR } from "../src/db.js";
import { TEST_DATABASE_URL } from "./helpers.js";

/* Migrations 031 (ledger vocabulary) and 032 (attachments, VAT flag) on a database at migration 030, the production shape: registrations exist
   (22 of them in review there) and the adjustment table is empty. Rows in the old vocabulary are mapped by the migration. */
const admin = new pg.Client({ connectionString: TEST_DATABASE_URL });
const schemas = [], tmpDirs = [];
let connected = false;
after(async () => {
  for (const s of schemas) await admin.query(`DROP SCHEMA IF EXISTS "${s}" CASCADE`);
  await admin.end();
  for (const d of tmpDirs) await fs.rm(d, { recursive: true, force: true });
});

async function dbAt030() {
  if (!connected) { await admin.connect(); connected = true; }
  const schema = `m_${Math.random().toString(16).slice(2, 12)}`;
  schemas.push(schema);
  await admin.query(`CREATE SCHEMA "${schema}"`);
  const pool = new pg.Pool({ connectionString: TEST_DATABASE_URL, max: 2, options: `-c search_path=${schema}` });
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mig-"));
  tmpDirs.push(dir);
  for (const f of (await fs.readdir(MIGRATIONS_DIR)).filter((x) => /^\d+_.+\.sql$/.test(x) && Number(x.slice(0, 3)) <= 30)) await fs.copyFile(path.join(MIGRATIONS_DIR, f), path.join(dir, f));
  await runMigrations(pool, dir);
  return pool;
}
const reg = (pool, code, status = "IN_REVIEW") => pool.query(
  `INSERT INTO registrations (code, status, name, email, amount, provider, created_at, expires_at, items_json, package_id, payment_method)
   VALUES ($1,$2,'N','n@example.org',1000,'manual',now(),now(),'[]','full','bank')`, [code, status]);
const adj = (pool, id, code, kind, status, amount, reason, direction = null) => pool.query(
  `INSERT INTO registration_adjustments (id, registration_code, kind, amount, reason, status, created_by, updated_by${direction ? ", direction" : ""}) VALUES ($1,$2,$3,$4,$5,$6,'t','t'${direction ? ", '" + direction + "'" : ""})`, [id, code, kind, amount, reason, status]);

test("030 -> 032 on the production shape: no ledger rows, 22 registrations in review, nothing breaks and the new tables are empty", async () => {
  const pool = await dbAt030();
  try {
    for (let i = 0; i < 22; i++) await reg(pool, `ILDLED${String(i).padStart(5, "0")}`);
    await runMigrations(pool);
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM registrations WHERE status='IN_REVIEW'")).rows[0].n, 22);
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM registration_adjustments")).rows[0].n, 0);
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM registration_attachments")).rows[0].n, 0);
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM registrations WHERE vat_document_at IS NOT NULL")).rows[0].n, 0);
  } finally { await pool.end(); }
});

test("031 maps kinds and statuses, keeps the old values, converts a money-carrying cancellation to a refund once, and enforces the new checks", async () => {
  const pool = await dbAt030();
  try {
    await reg(pool, "ILDLED10001", "PAID"); await reg(pool, "ILDLED10002", "PAID"); await reg(pool, "ILDLED10003", "PAID");
    await adj(pool, "adj_old1", "ILDLED10001", "late_fine", "collected", 400000, "late");
    await adj(pool, "adj_old2", "ILDLED10001", "package_refund", "refunded", 100, "down");
    await adj(pool, "adj_old3", "ILDLED10001", "package_topup", "recorded", 200, "up");
    await adj(pool, "adj_old4", "ILDLED10002", "other", "recorded", 5000, "Cancellation: withdrew"); // a 030-converted cancellation, no refund yet
    await adj(pool, "adj_old5", "ILDLED10003", "package_refund", "recorded", 700, "down");
    await adj(pool, "adj_old6", "ILDLED10003", "other", "recorded", 900, "Cancellation: withdrew"); // already has a refund row: stays "other"
    await adj(pool, "adj_old7", "ILDLED10001", "package_change", "waived", 0, "log");
    await runMigrations(pool);
    const rows = Object.fromEntries((await pool.query("SELECT id, kind, status, direction, legacy_kind, legacy_status, done_at, done_by FROM registration_adjustments")).rows.map((r) => [r.id, r]));
    assert.deepEqual([rows.adj_old1.kind, rows.adj_old1.status, rows.adj_old1.direction], ["late_fine", "done", "in"]);
    assert.ok(rows.adj_old1.done_at && rows.adj_old1.done_by === "t");
    assert.deepEqual([rows.adj_old2.kind, rows.adj_old2.status, rows.adj_old2.direction, rows.adj_old2.legacy_kind, rows.adj_old2.legacy_status], ["refund", "done", "out", "package_refund", "refunded"]);
    assert.deepEqual([rows.adj_old3.kind, rows.adj_old3.status, rows.adj_old3.direction, rows.adj_old3.done_at], ["package_diff", "pending", "in", null]);
    assert.deepEqual([rows.adj_old4.kind, rows.adj_old4.direction, rows.adj_old4.legacy_kind], ["refund", "out", "cancellation"]);
    assert.deepEqual([rows.adj_old5.kind, rows.adj_old6.kind], ["refund", "other"]);
    assert.equal(rows.adj_old7.kind, "package_change"); assert.equal(rows.adj_old7.status, "waived");
    await assert.rejects(adj(pool, "adj_bad1", "ILDLED10001", "package_topup", "pending", 1, "x", "in"), /check/);
    await assert.rejects(adj(pool, "adj_bad2", "ILDLED10001", "refund", "refunded", 1, "x", "out"), /check/);
    await pool.query("INSERT INTO registration_adjustments (id, registration_code, kind, direction, amount, reason, created_by, updated_by) VALUES ('adj_f1','ILDLED10001','cancellation_fee','in',1,'x','t','t')");
    await assert.rejects(pool.query("INSERT INTO registration_adjustments (id, registration_code, kind, direction, amount, reason, created_by, updated_by) VALUES ('adj_f2','ILDLED10001','cancellation_fee','in',1,'x','t','t')"), /unique/);
    await pool.query("UPDATE registration_adjustments SET status='voided' WHERE id='adj_f1'");
    await pool.query("INSERT INTO registration_adjustments (id, registration_code, kind, direction, amount, reason, created_by, updated_by) VALUES ('adj_f3','ILDLED10001','cancellation_fee','in',1,'x','t','t')");
  } finally { await pool.end(); }
});

test("032: an attachment is exactly one of a stored file or a link", async () => {
  const pool = await dbAt030();
  try {
    await reg(pool, "ILDLED20001", "PAID");
    await runMigrations(pool);
    const ins = (id, key, url) => pool.query("INSERT INTO registration_attachments (id, registration_code, kind, storage_key, url, created_by) VALUES ($1,'ILDLED20001','vat_document',$2,$3,'t')", [id, key, url]);
    await ins("att_a", "k", null); await ins("att_b", null, "https://example.org/x");
    await assert.rejects(ins("att_c", "k", "https://example.org/x"), /check/);
    await assert.rejects(ins("att_d", null, null), /check/);
  } finally { await pool.end(); }
});
