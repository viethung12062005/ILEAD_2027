import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { createMailer } from "../src/mail.js";
import { SITE } from "../src/catalog.js";
import { openDbForTest, closeTestDbs, EARLY_BIRD_FIXTURE } from "./helpers.js";

/* IDG Early Bird: the first N IDG registrations pay the early fee, automatically, with no code and no deadline.
   A cancelled IDG order (customer, admin, expiry) gives its slot back, exactly once. Fake numbers only (test/private-config.fixture.json). */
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
const slotsHeld = async () => (await app.db.query("SELECT idg_early_slot AS s FROM orders WHERE idg_early_slot IS NOT NULL ORDER BY 1")).rows.map((r) => r.s);
const cancel = (o) => call("POST", `/api/orders/${o.json.order.code}/cancel`, {}, { "x-order-token": o.json.pollToken });
const cfg = (region) => call("GET", "/api/registration/config", null, { "x-region": region });

test("the fixture has fake numbers: the early fee is below the full fee", () => {
  assert.equal(EB.slots, 3); assert.ok(EB.feeVnd < FEE); assert.equal(EB.transferLabel, "DISC25");
});

test("feature off (no early-bird key): IDG pays the full fee, config and quote carry no Early Bird data", async () => {
  SITE.idg.earlyBird = null;
  const c = await cfg("intl");
  assert.equal(c.json.idgEarlyBird, null); assert.equal(c.json.discountCodes, false);
  const q = await call("POST", "/api/quote", { registration: { package: "idg", form: "v2" } }, { "x-region": "intl" });
  assert.equal(q.json.amount, FEE); assert.equal(q.json.earlyBird, undefined); assert.equal(q.json.earlyBirdRemaining, undefined);
  const o = await place();
  assert.equal(o.status, 200, o.text); assert.equal(o.json.order.amount, FEE); assert.equal(o.json.order.earlyBird, false);
  assert.deepEqual(await slotsHeld(), []);
});

test("the first 3 get the Early Bird price (slots 1..3), the 4th pays the full fee; the count goes 3, 2, 1, 0", async () => {
  SITE.idg.earlyBird = EB;
  const remaining = async () => (await cfg("intl")).json.idgEarlyBird;
  assert.deepEqual(await remaining(), { slots: 3, remaining: 3, amount: EB.feeVnd, baseAmount: FEE, currency: "VND", active: true });
  const placed = [];
  for (let i = 0; i < 4; i++) {
    const q = await call("POST", "/api/quote", { registration: { package: "idg", form: "v2" } }, { "x-region": "intl" });
    assert.equal(q.json.earlyBird, i < 3); assert.equal(q.json.earlyBirdRemaining, Math.max(0, 3 - i));
    assert.equal(q.json.amount, i < 3 ? EB.feeVnd : FEE);
    const o = await place();
    assert.equal(o.status, 200, o.text);
    assert.equal(o.json.order.amount, i < 3 ? EB.feeVnd : FEE); assert.equal(o.json.order.chargeAmount, o.json.order.amount);
    assert.equal(o.json.order.earlyBird, i < 3); assert.equal(o.json.order.voucherCode, null);
    if (i < 3) { assert.equal(o.json.order.items[0].earlyBird, true); assert.equal(o.json.order.items[0].basePrice, FEE); }
    placed.push(o);
    assert.equal((await remaining()).remaining, Math.max(0, 2 - i));
  }
  assert.deepEqual(await slotsHeld(), [1, 2, 3]);
  assert.equal((await remaining()).active, false);
  // the quote did not claim anything, and DISC25 is the tag in the transfer content of an early order only
  const tc = async (o) => (await app.db.query("SELECT transfer_content FROM orders WHERE code=$1", [o.json.order.code])).rows[0].transfer_content;
  assert.match(await tc(placed[0]), /^ILEAD 2027 DISC25 /);
  assert.match(await tc(placed[3]), /^ILEAD 2027 Standard IDG /);
  // the admin sees the flag
  const rows = (await admin("GET", "/api/admin/orders?stage=in_review")).json.orders;
  assert.equal(rows.find((r) => r.code === placed[0].json.order.code).earlyBird, true);
  assert.equal(rows.find((r) => r.code === placed[3].json.order.code).earlyBird, false);
  for (const o of placed) await cancel(o); // leave the slots free for the next tests
  assert.deepEqual(await slotsHeld(), []);
});

test("a customer cancel gives the slot to the next registration, once", async () => {
  SITE.idg.earlyBird = EB;
  const os = []; for (let i = 0; i < 3; i++) os.push(await place());
  assert.ok(os.every((o) => o.json.order.amount === EB.feeVnd));
  assert.equal((await place()).json.order.amount, FEE);
  assert.equal((await cancel(os[1])).status, 200);
  assert.deepEqual(await slotsHeld(), [1, 3]);
  const next = await place();
  assert.equal(next.json.order.amount, EB.feeVnd); assert.deepEqual(await slotsHeld(), [1, 2, 3]);
  assert.equal((await place()).json.order.amount, FEE); // nobody gets a second slot
  for (const o of [os[0], os[2], next]) await cancel(o);
});

test("expiry releases the slot", async () => {
  SITE.idg.earlyBird = EB;
  const a = await place(); assert.equal(a.json.order.amount, EB.feeVnd);
  const before = (await slotsHeld()).length;
  clock = NOW + (Number(SITE.reviewHoldDays) + 1) * 86400000;
  try {
    assert.equal((await call("POST", "/api/orders", { kind: "registration", customer: { name: "Tick", email: "tick-eb@example.org" }, registration: { package: "night" } })).status, 200); // runs expireStale
    assert.equal((await slotsHeld()).length, before - 1);
  } finally { clock = NOW; }
  const row = (await app.db.query("SELECT status, idg_early_slot FROM orders WHERE code=$1", [a.json.order.code])).rows[0];
  assert.equal(row.status, "EXPIRED"); assert.equal(row.idg_early_slot, null);
  const b = await place(); assert.equal(b.json.order.amount, EB.feeVnd);
  await cancel(b);
});

test("an admin cancellation of a paid order gives the slot back, and voiding it never takes or gives one twice", async () => {
  SITE.idg.earlyBird = EB;
  const a = await place(), b = await place(), c = await place();
  assert.deepEqual(await slotsHeld(), [1, 2, 3]);
  assert.equal((await admin("POST", `/api/admin/orders/${a.json.order.code}/confirm`, { by: "t", override: true })).status, 200);
  const adj = await admin("POST", `/api/admin/orders/${a.json.order.code}/adjustments`, { kind: "cancellation", amount: 0, reason: "Withdrew", releaseSlot: false });
  assert.equal(adj.status, 201, JSON.stringify(adj.json));
  assert.equal((await slotsHeld()).length, 2); // the Early Bird slot is freed whatever releaseSlot says
  const d = await place(); assert.equal(d.json.order.amount, EB.feeVnd);
  assert.equal((await place()).json.order.amount, FEE);
  assert.equal((await admin("POST", `/api/admin/adjustments/${adj.json.adjustment.id}/void`, { reason: "Mistake" })).status, 200);
  assert.equal((await slotsHeld()).length, 3); // the freed slot now belongs to d: voiding gives nothing back
  assert.equal((await place()).json.order.amount, FEE);
  for (const o of [b, c, d]) await cancel(o);
});

test("concurrent creation cannot exceed the slots", async () => {
  SITE.idg.earlyBird = EB;
  await app.db.query("UPDATE orders SET idg_early_slot=NULL");
  const rs = await Promise.all(Array.from({ length: 12 }, () => place()));
  assert.ok(rs.every((r) => r.status === 200), JSON.stringify(rs.filter((r) => r.status !== 200).map((r) => r.text)));
  assert.equal(rs.filter((r) => r.json.order.amount === EB.feeVnd).length, 3);
  assert.equal(rs.filter((r) => r.json.order.amount === FEE).length, 9);
  assert.deepEqual(await slotsHeld(), [1, 2, 3]);
  await Promise.all(rs.map((r) => cancel(r)));
  assert.deepEqual(await slotsHeld(), []);
});

test("the database refuses two orders on one slot", async () => {
  SITE.idg.earlyBird = EB;
  const a = await place(), b = await place();
  await assert.rejects(app.db.query("UPDATE orders SET idg_early_slot=(SELECT idg_early_slot FROM orders WHERE code=$1) WHERE code=$2", [a.json.order.code, b.json.order.code]), /orders_idg_early_slot_uq|unique/);
  await cancel(a); await cancel(b);
});

test("discount codes are ignored: a stale code, in any field, claims nothing and Early Bird still applies", async () => {
  SITE.idg.earlyBird = EB;
  const before = (await app.db.query("SELECT used FROM vouchers WHERE code='IDGTIER1'")).rows[0].used;
  await app.db.query("UPDATE orders SET idg_early_slot=NULL");
  const o = await place({ voucherCode: "IDGTIER1" }, { voucher_code: "IDGTIER2" });
  assert.equal(o.status, 200, o.text); assert.equal(o.json.order.amount, EB.feeVnd); assert.equal(o.json.order.voucherCode, null);
  assert.equal((await app.db.query("SELECT used FROM vouchers WHERE code='IDGTIER1'")).rows[0].used, before);
  const q = await call("POST", "/api/quote", { registration: { package: "idg", form: "v2" }, voucherCode: "IDGTIER1" }, { "x-region": "intl" });
  assert.equal(q.json.voucher, null);
  const unknown = await place({ voucherCode: "NOPE" });
  assert.equal(unknown.status, 200, unknown.text); assert.equal(unknown.json.order.voucherCode, null);
  await app.db.query("UPDATE orders SET idg_early_slot=NULL");
});

test("Vietnam isolation: no Early Bird amount, slot count or flag in any Vietnam response, and a Vietnam order never takes a slot", async () => {
  SITE.idg.earlyBird = EB;
  await app.db.query("UPDATE orders SET idg_early_slot=NULL");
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
  assert.equal(res[0].json.discountCodes, false);
  assert.deepEqual(await slotsHeld(), []);
});
