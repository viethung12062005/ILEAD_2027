import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { createMailer } from "../src/mail.js";
import { SITE } from "../src/catalog.js";
import { openDbForTest, closeTestDbs, EARLY_BIRD_FIXTURE } from "./helpers.js";

/* IDG Early Bird: never offered to the public. Every public IDG registration pays the full fee; the OC grants the early fee by hand on the admin page.
   A cancelled IDG registration (customer, admin, expiry) gives its slot back, exactly once. Fake numbers only (test/private-config.fixture.json). */
SITE.roundsNowOverride = "2026-12-17T10:00:00+07:00";
const NOW = Date.parse("2026-12-17T10:00:00+07:00");
let clock = NOW;
const ADMIN = "admin-token-for-tests";
const AUTH = { Authorization: `Bearer ${ADMIN}` };
const EB = EARLY_BIRD_FIXTURE;
const FEE = SITE.idg.feeVnd;
let app, base, n = 0;

before(async () => {
  app = createApp({
    env: { NODE_ENV: "test", PAYMENT_PROVIDER: "mock", PAYMENT_MODE: "manual", BANK_ACCOUNT_NO: "0000000000", BANK_ACCOUNT_NAME: "TEST ACCOUNT",
      ADMIN_TOKEN: ADMIN, ORDER_RATE_LIMIT: "1000", LOOKUP_RATE_LIMIT: "1000", ADMIN_RATE_LIMIT: "1000", AUTH_IP_RATE_LIMIT: "1000" },
    db: await openDbForTest(), mailer: createMailer(), now: () => clock, roundsNow: () => NOW
  });
  await new Promise((r) => app.server.listen(0, r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(async () => { SITE.idg.earlyBird = null; app.server.close(); await closeTestDbs(); });

const call = async (method, path, body, headers = {}) => {
  const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* csv */ }
  return { status: r.status, json, text };
};
const admin = (method, path, body) => call(method, path, body, AUTH);
const idgBody = (extra = {}, reg = {}) => ({
  kind: "registration", paymentMethod: "bank", customer: { name: `Early Person ${++n}`, email: `eb${n}@example.org` },
  registration: { package: "idg", nation: "Laos", ...reg }, ...extra
});
const place = (extra, reg) => call("POST", "/api/orders", idgBody(extra, reg), { "x-region": "intl" });
const slotsHeld = async () => (await app.db.query("SELECT idg_early_slot AS s FROM registrations WHERE idg_early_slot IS NOT NULL ORDER BY 1")).rows.map((r) => r.s);
const cancel = (o) => admin("POST", `/api/admin/orders/${o.json.order.code}/reject`, {}); // frees the slot, like cancel and expiry
/* A public registration that the OC then moves to Early Bird, while a slot is left. */
const grant = async () => {
  const o = await place();
  assert.equal(o.status, 200, o.text); assert.equal(o.json.order.amount, FEE);
  const r = await admin("PATCH", `/api/admin/orders/${o.json.order.code}`, { earlyBird: true, note: "test" });
  return { ...o, granted: r.status === 200, edit: r };
};
const cfg = (region) => call("GET", "/api/registration/config", null, { "x-region": region });

test("the fixture has fake numbers: the early fee is below the full fee", () => {
  assert.equal(EB.slots, 3); assert.ok(EB.feeVnd < FEE); assert.equal(EB.transferLabel, "DISC25");
});

test("feature off (no early-bird key): IDG pays the full fee, config and quote carry no Early Bird data", async () => {
  SITE.idg.earlyBird = null;
  const c = await cfg("intl");
  assert.equal(c.json.idgEarlyBird, undefined); assert.equal(c.json.discountCodes, undefined);
  const q = await call("POST", "/api/quote", { registration: { package: "idg", form: "v2" } }, { "x-region": "intl" });
  assert.equal(q.json.amount, FEE); assert.equal(q.json.earlyBird, undefined); assert.equal(q.json.earlyBirdRemaining, undefined);
  const o = await place();
  assert.equal(o.status, 200, o.text); assert.equal(o.json.order.amount, FEE); assert.equal(o.json.order.earlyBird, false);
  assert.deepEqual(await slotsHeld(), []);
});

test("a public IDG registration pays the full fee with Early Bird configured; config and quote carry nothing; the admin can still switch it", async () => {
  SITE.idg.earlyBird = EB;
  const c = await cfg("intl");
  const q = await call("POST", "/api/quote", { registration: { package: "idg", form: "v2" } }, { "x-region": "intl" });
  assert.equal(q.json.amount, FEE);
  const o = await place();
  assert.equal(o.status, 200, o.text); assert.equal(o.json.order.amount, FEE); assert.equal(o.json.order.earlyBird, false);
  for (const r of [c, q, o]) for (const needle of [String(EB.feeVnd), "idgEarlyBird", "earlyBirdRemaining", "DISC25"]) assert.ok(!r.text.includes(needle), needle);
  assert.deepEqual(await slotsHeld(), []);
  const code = o.json.order.code;
  const r = await admin("PATCH", `/api/admin/orders/${code}`, { earlyBird: true, note: "test" });
  assert.equal(r.status, 200, r.text); assert.equal(r.json.order.amount, EB.feeVnd); assert.equal(r.json.order.earlyBird, true);
  assert.match((await app.db.query("SELECT transfer_content FROM registrations WHERE code=$1", [code])).rows[0].transfer_content, /^ILEAD 2027 DISC25 /);
  assert.deepEqual(await slotsHeld(), [1]);
  await cancel(o);
  assert.deepEqual(await slotsHeld(), []);
});

test("an admin grant takes the slots 1..3 in turn and the 4th grant is refused; DISC25 is in the transfer content of a granted registration only", async () => {
  SITE.idg.earlyBird = EB;
  const placed = [];
  for (let i = 0; i < 3; i++) { const g = await grant(); assert.ok(g.granted, g.edit.text); placed.push(g); }
  assert.deepEqual(await slotsHeld(), [1, 2, 3]);
  const refused = await grant(); assert.equal(refused.edit.json.code, "early_bird_full"); placed.push(refused);
  const tc = async (o) => (await app.db.query("SELECT transfer_content FROM registrations WHERE code=$1", [o.json.order.code])).rows[0].transfer_content;
  assert.match(await tc(placed[0]), /^ILEAD 2027 DISC25 /);
  assert.match(await tc(placed[3]), /^ILEAD 2027 Standard IDG /);
  // the admin sees the flag
  const rows = (await admin("GET", "/api/admin/orders?stage=in_review")).json.orders;
  assert.equal(rows.find((r) => r.code === placed[0].json.order.code).earlyBird, true);
  assert.equal(rows.find((r) => r.code === placed[3].json.order.code).earlyBird, false);
  for (const o of placed) await cancel(o); // leave the slots free for the next tests
  assert.deepEqual(await slotsHeld(), []);
});

test("a rejection gives the slot to the next registration, once", async () => {
  SITE.idg.earlyBird = EB;
  const os = []; for (let i = 0; i < 3; i++) os.push(await grant());
  assert.ok(os.every((o) => o.granted));
  assert.equal((await grant()).edit.json.code, "early_bird_full");
  assert.equal((await cancel(os[1])).status, 200);
  assert.deepEqual(await slotsHeld(), [1, 3]);
  const next = await grant();
  assert.ok(next.granted); assert.deepEqual(await slotsHeld(), [1, 2, 3]);
  assert.ok(!(await grant()).granted); // nobody gets a second slot
  for (const o of [os[0], os[2], next]) await cancel(o);
});

test("expiry releases the slot", async () => {
  SITE.idg.earlyBird = EB;
  const a = await grant(); assert.ok(a.granted);
  const before = (await slotsHeld()).length;
  clock = NOW + (Number(SITE.reviewHoldDays) + 1) * 86400000;
  try {
    assert.equal((await call("POST", "/api/orders", { kind: "registration", customer: { name: "Tick", email: "tick-eb@example.org" }, registration: { package: "night" } })).status, 200); // runs expireStale
    assert.equal((await slotsHeld()).length, before - 1);
  } finally { clock = NOW; }
  const row = (await app.db.query("SELECT status, idg_early_slot FROM registrations WHERE code=$1", [a.json.order.code])).rows[0];
  assert.equal(row.status, "EXPIRED"); assert.equal(row.idg_early_slot, null);
  const b = await grant(); assert.ok(b.granted);
  await cancel(b);
});

test("an admin cancellation of a paid registration gives the slot back", async () => {
  SITE.idg.earlyBird = EB;
  const a = await grant(), b = await grant(), c = await grant();
  assert.deepEqual(await slotsHeld(), [1, 2, 3]);
  assert.equal((await admin("POST", `/api/admin/orders/${a.json.order.code}/confirm`, { by: "t", override: true })).status, 200);
  assert.equal((await admin("POST", `/api/admin/orders/${a.json.order.code}/cancel`, {})).status, 400); // a reason is required
  const cn = await admin("POST", `/api/admin/orders/${a.json.order.code}/cancel`, { reason: "Withdrew" });
  assert.equal(cn.status, 200, JSON.stringify(cn.json));
  const cancelled = (await app.db.query("SELECT status, idg_early_slot FROM registrations WHERE code=$1", [a.json.order.code])).rows[0];
  assert.equal(cancelled.status, "CANCELLED");
  assert.equal(cancelled.idg_early_slot, null);
  assert.deepEqual(await slotsHeld(), [2, 3]); // the Early Bird slot is freed
  const d = await grant(); assert.ok(d.granted);
  assert.ok(!(await grant()).granted);
  const repeated = await admin("POST", `/api/admin/orders/${a.json.order.code}/cancel`, { reason: "Withdrew" });
  assert.equal(repeated.status, 409);
  assert.equal(repeated.json.code, "wrong_state");
  assert.deepEqual(await slotsHeld(), [1, 2, 3]); // a repeated cancel gives nothing back
  for (const o of [b, c, d]) await cancel(o);
});

test("concurrent public creation takes no slot", async () => {
  SITE.idg.earlyBird = EB;
  await app.db.query("UPDATE registrations SET idg_early_slot=NULL");
  const rs = await Promise.all(Array.from({ length: 12 }, () => place()));
  assert.ok(rs.every((r) => r.status === 200), JSON.stringify(rs.filter((r) => r.status !== 200).map((r) => r.text)));
  assert.ok(rs.every((r) => r.json.order.amount === FEE));
  assert.deepEqual(await slotsHeld(), []);
  await Promise.all(rs.map((r) => cancel(r)));
});

test("the database refuses two registrations on one slot", async () => {
  SITE.idg.earlyBird = EB;
  const a = await grant(), b = await grant();
  await assert.rejects(app.db.query("UPDATE registrations SET idg_early_slot=(SELECT idg_early_slot FROM registrations WHERE code=$1) WHERE code=$2", [a.json.order.code, b.json.order.code]), /orders_idg_early_slot_uq|unique/);
  await cancel(a); await cancel(b);
});

test("a submitted voucher_code is ignored: no discount is created and no Early Bird price is given", async () => {
  SITE.idg.earlyBird = EB;
  await app.db.query("UPDATE registrations SET idg_early_slot=NULL");
  const o = await place({ voucherCode: "IDGTIER1" }, { voucher_code: "IDGTIER2" });
  assert.equal(o.status, 200, o.text); assert.equal(o.json.order.amount, FEE); assert.equal(o.json.order.voucherCode, undefined);
  const q = await call("POST", "/api/quote", { registration: { package: "idg", form: "v2" }, voucherCode: "IDGTIER1" }, { "x-region": "intl" });
  assert.equal(q.json.voucher, undefined); assert.equal(q.json.amount, FEE);
  const unknown = await place({ voucherCode: "NOPE" });
  assert.equal(unknown.status, 200, unknown.text); assert.equal(unknown.json.order.voucherCode, undefined);
  await app.db.query("UPDATE registrations SET idg_early_slot=NULL");
});

test("Vietnam isolation: no Early Bird amount, slot count or flag in any Vietnam response, and a Vietnam registration never takes a slot", async () => {
  SITE.idg.earlyBird = EB;
  await app.db.query("UPDATE registrations SET idg_early_slot=NULL");
  const vnReg = { package: "early", entity: "Hanoi", role: "Member" };
  const res = [
    await cfg("vn"),
    await call("POST", "/api/quote", { registration: { package: "early", form: "v2" } }, { "x-region": "vn" }),
    await call("POST", "/api/quote", { registration: { package: "idg", form: "v2" } }, { "x-region": "vn" }),
    await call("POST", "/api/orders", { kind: "registration", customer: { name: "Vn Person", email: "vn-eb@example.org" }, registration: vnReg }, { "x-region": "vn" })
  ];
  for (const r of res) {
    for (const needle of [String(EB.feeVnd), "idgEarlyBird", "earlyBirdRemaining", "DISC25"]) assert.ok(!r.text.includes(needle), `${needle} in ${r.text.slice(0, 120)}`);
  }
  assert.equal(res[0].json.discountCodes, undefined);
  assert.deepEqual(await slotsHeld(), []);
});
