import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { createMailer } from "../src/mail.js";
import { SITE } from "../src/catalog.js";
import fs from "node:fs/promises";
import { runMigrations, createDb, MIGRATIONS_DIR } from "../src/db.js";
import { openDbForTest, makeDbForTest, closeTestDbs, TEST_DATABASE_URL, EARLY_BIRD_FIXTURE } from "./helpers.js";

const N = 20;
const clock = Date.parse(SITE.promo.startsAt) + 3600000;
SITE.roundsNowOverride = "2026-12-17T10:00:00+07:00";
let app, base;

before(async () => {
  app = createApp({
    env: { NODE_ENV: "test", PAYMENT_PROVIDER: "mock", ORDER_RATE_LIMIT: "1000", LOOKUP_RATE_LIMIT: "1000", AUTH_IP_RATE_LIMIT: "1000" },
    db: await openDbForTest(),
    mailer: createMailer(),
    now: () => clock,
    roundsNow: () => Date.parse("2026-12-17T10:00:00+07:00")
  });
  await new Promise((r) => app.server.listen(0, r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(async () => { app.server.close(); await closeTestDbs(); });

const post = async (body) => {
  const r = await fetch(base + (body.kind === "merch" ? "/api/merch/orders" : "/api/orders"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json() };
};

test(`${N} parallel claims on a 1-slot deal: exactly one wins, the rest are cleanly sold out`, async () => {
  await app.db.query("UPDATE deal_slots SET total=1, sold=0 WHERE deal_id='deal-spark'");
  const rs = await Promise.all(Array.from({ length: N }, (_, i) =>
    post({ kind: "merch", customer: { name: "P", email: `deal${i}@example.org` }, items: [{ id: "deal-spark", qty: 1 }] })));
  assert.equal(rs.filter((r) => r.status === 200).length, 1);
  const lost = rs.filter((r) => r.status !== 200);
  assert.equal(lost.length, N - 1);
  for (const r of lost) { assert.equal(r.status, 409); assert.equal(r.json.code, "sold_out"); }
  assert.equal((await app.db.query("SELECT sold FROM deal_slots WHERE deal_id='deal-spark'")).rows[0].sold, 1);
});

test(`${N} parallel IDG registrations: exactly the Early Bird slots get the Early Bird price, the rest pay the full fee, slots are 1..N once each`, async () => {
  SITE.idg.earlyBird = EARLY_BIRD_FIXTURE;
  try {
    const rs = await Promise.all(Array.from({ length: N }, (_, i) =>
      post({ kind: "registration", customer: { name: "V", email: `vc${i}@example.org` }, registration: { package: "idg", nation: "Vietnam", voucher_code: "IDGTIER1" } })));
    assert.ok(rs.every((r) => r.status === 200), JSON.stringify(rs.filter((r) => r.status !== 200)));
    const early = rs.filter((r) => r.json.order.amount === EARLY_BIRD_FIXTURE.feeVnd);
    assert.equal(early.length, EARLY_BIRD_FIXTURE.slots);
    assert.equal(rs.filter((r) => r.json.order.amount === SITE.idg.feeVnd).length, N - EARLY_BIRD_FIXTURE.slots);
    assert.deepEqual((await app.db.query("SELECT idg_early_slot AS s FROM registrations WHERE idg_early_slot IS NOT NULL ORDER BY 1")).rows.map((r) => r.s), [1, 2, 3]);
    assert.ok(rs.every((r) => r.json.order.voucherCode === undefined), "a stale voucher_code is ignored");
  } finally { SITE.idg.earlyBird = null; }
});

test("migrations: running them again is a no-op, also from two callers at once", async () => {
  const before = (await app.db.query("SELECT name FROM schema_migrations ORDER BY name")).rows.map((r) => r.name);
  assert.ok(before.includes("001_init.sql"));
  assert.deepEqual(await runMigrations(app.db.pool), []);
  const both = await Promise.all([runMigrations(app.db.pool), runMigrations(app.db.pool)]);
  assert.deepEqual(both, [[], []]);
  assert.deepEqual((await app.db.query("SELECT name FROM schema_migrations ORDER BY name")).rows.map((r) => r.name), before);
});

test("migrations: two processes starting on an empty schema apply each file exactly once", async () => {
  const fresh = makeDbForTest(); // registered for cleanup; never migrated by itself
  await app.db.query(`CREATE SCHEMA ${fresh.schema}`);
  await fresh.close();
  const p1 = createDb({ connectionString: TEST_DATABASE_URL, schema: fresh.schema });
  const p2 = createDb({ connectionString: TEST_DATABASE_URL, schema: fresh.schema });
  try {
    const [r1, r2] = await Promise.all([p1.migrate(), p2.migrate()]);
    const files = (await fs.readdir(MIGRATIONS_DIR)).filter((f) => /^\d+_.+\.sql$/.test(f));
    assert.equal(r1.length + r2.length, files.length); // each file applied once in total: the other process found it done
  } finally { await p1.close(); await p2.close(); }
});

test("8 parallel registrations on one Group of 3 code: exactly 3 succeed, the rest get group_full", async () => {
  const gid = (await import("../src/catalog.js")).SITE.packages.find((x) => x.groupSize)?.id;
  assert.ok(gid);
  const rs = await Promise.all(Array.from({ length: 8 }, (_, i) =>
    post({ kind: "registration", customer: { name: "G", email: `grp${i}@example.org` }, registration: { package: gid, group_code: "TEAM2027" } })));
  assert.equal(rs.filter((r) => r.status === 200).length, 3, JSON.stringify(rs.map((r) => [r.status, r.json.code])));
  for (const r of rs.filter((x) => x.status !== 200)) { assert.equal(r.status, 409); assert.equal(r.json.code, "group_full"); assert.match(r.json.error, /already has 3 members/); }
});
