import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import pg from "pg";
import { runMigrations, MIGRATIONS_DIR } from "../src/db.js";
import { createMailTemplates, DEFAULTS, renderMail } from "../src/mail_template.js";
import { TEST_DATABASE_URL } from "./helpers.js";

/* Migration 043: the saved result_pass and payment_confirmed templates go back to the shipped defaults;
   unsaved OC text is kept in the history table first. */
const admin = new pg.Client({ connectionString: TEST_DATABASE_URL });
const schemas = [];
const tmpDirs = [];
after(async () => {
  for (const s of schemas) await admin.query(`DROP SCHEMA IF EXISTS "${s}" CASCADE`);
  await admin.end();
  for (const d of tmpDirs) await fs.rm(d, { recursive: true, force: true });
});

async function dbAt042() {
  if (!admin._connected && !admin._connecting) await admin.connect().catch(() => {});
  const schema = `m_${Math.random().toString(16).slice(2, 12)}`;
  schemas.push(schema);
  await admin.query(`CREATE SCHEMA "${schema}"`);
  const pool = new pg.Pool({ connectionString: TEST_DATABASE_URL, max: 2, options: `-c search_path=${schema}` });
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mig-"));
  tmpDirs.push(dir);
  for (const f of (await fs.readdir(MIGRATIONS_DIR)).filter((x) => /^\d+_.+\.sql$/.test(x) && Number(x.slice(0, 3)) <= 42)) await fs.copyFile(path.join(MIGRATIONS_DIR, f), path.join(dir, f));
  await runMigrations(pool, dir);
  return pool;
}
const save = (pool, key, subject, body, by) => pool.query("INSERT INTO mail_templates (key, subject, body_html, updated_at, updated_by) VALUES ($1,$2,$3,'2026-12-01T00:00:00Z',$4)", [key, subject, body, by]);
const hist = (pool, key, subject, body) => pool.query("INSERT INTO mail_template_history (key, subject, body_html, saved_at, saved_by) VALUES ($1,$2,$3,'2026-11-01T00:00:00Z','oc')", [key, subject, body]);

test("043 removes both saved templates, keeps history and other keys, copies unsaved text, and a rerun is a no-op", async () => {
  const pool = await dbAt042();
  try {
    await save(pool, "result_pass", "OC pass subject", "<p>unsaved pass</p>", "alice");
    await save(pool, "payment_confirmed", "OC paid subject", "<p>already in history</p>", "bob");
    await hist(pool, "payment_confirmed", "OC paid subject", "<p>already in history</p>");
    await save(pool, "result_fail", "Fail subject", "<p>keep me</p>", "carol");
    await hist(pool, "result_fail", "Fail subject", "<p>keep me</p>");
    await runMigrations(pool);
    const left = (await pool.query("SELECT key FROM mail_templates ORDER BY key")).rows.map((r) => r.key);
    assert.deepEqual(left, ["result_fail"]);
    const h = (await pool.query("SELECT key, subject, body_html, saved_at, saved_by FROM mail_template_history ORDER BY key, id")).rows;
    assert.equal(h.length, 3);
    const pass = h.find((r) => r.key === "result_pass");
    assert.equal(pass.body_html, "<p>unsaved pass</p>");
    assert.equal(pass.saved_by, "alice");
    assert.equal(pass.saved_at.toISOString(), "2026-12-01T00:00:00.000Z");
    assert.equal(h.filter((r) => r.key === "payment_confirmed").length, 1, "an identical history row is not duplicated");
    await runMigrations(pool);
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM mail_template_history")).rows[0].n, 3);
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM mail_templates")).rows[0].n, 1);

    // The sender path (createMailTemplates.get -> renderMail) now uses the shipped default.
    class HttpError extends Error { constructor(status, message, code) { super(message); this.status = status; this.code = code; } }
    const tpl = createMailTemplates({ db: { query: (...a) => pool.query(...a) }, HttpError });
    for (const key of ["result_pass", "payment_confirmed"]) {
      const t = await tpl.get(key);
      assert.equal(t.isDefault, true);
      assert.equal(t.subject, DEFAULTS[key].subject);
      assert.equal(t.body_html, DEFAULTS[key].body_html);
      const mail = renderMail(t, { name: "Sample Delegate", code: "ILDSAMPLE01" }, { siteUrl: "https://ilead.test", templateKey: key });
      assert.ok(!mail.html.includes("unsaved pass") && !mail.html.includes("already in history"));
    }
    assert.equal((await tpl.get("result_fail")).isDefault, false);
  } finally { await pool.end(); }
});

test("043 is safe on empty tables", async () => {
  const pool = await dbAt042();
  try {
    await runMigrations(pool);
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM mail_template_history")).rows[0].n, 0);
  } finally { await pool.end(); }
});
