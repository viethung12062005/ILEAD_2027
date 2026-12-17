import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { createMailer } from "../src/mail.js";
import { SITE } from "../src/catalog.js";
import { openDbForTest, closeTestDbs, EARLY_BIRD_FIXTURE } from "./helpers.js";

/* Admin: apply or remove the IDG Early Bird price on an existing registration (PATCH /api/admin/orders/:code { earlyBird }).
   Registrations are placed with the feature off (the full fee), as before Early Bird went live. Fake numbers only. */
SITE.roundsNowOverride = "2026-12-17T10:00:00+07:00";
const NOW = Date.parse("2026-12-17T10:00:00+07:00");
const ADMIN = "admin-token-for-tests";
const AUTH = { Authorization: `Bearer ${ADMIN}` };
const EB = EARLY_BIRD_FIXTURE;
const FEE = SITE.idg.feeVnd;
let app, base, n = 0;

before(async () => {
  app = createApp({
    env: { NODE_ENV: "test", PAYMENT_PROVIDER: "mock", PAYMENT_MODE: "manual", BANK_ACCOUNT_NO: "0000000000", BANK_ACCOUNT_NAME: "TEST ACCOUNT",
      ADMIN_TOKEN: ADMIN, ORDER_RATE_LIMIT: "1000", LOOKUP_RATE_LIMIT: "1000", ADMIN_RATE_LIMIT: "1000", AUTH_IP_RATE_LIMIT: "1000" },
    db: await openDbForTest(), mailer: createMailer(), now: () => NOW, roundsNow: () => NOW
  });
  await new Promise((r) => app.server.listen(0, r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(async () => { SITE.idg.earlyBird = null; app.server.close(); await closeTestDbs(); });

const call = async (method, path, body, headers = {}) => {
  const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, json, text };
};
const admin = (method, path, body) => call(method, path, body, AUTH);
/* An IDG registration placed while Early Bird is off: full fee, no slot. */
const placeFull = async () => {
  SITE.idg.earlyBird = null;
  const r = await call("POST", "/api/orders", {
    kind: "registration", paymentMethod: "bank", customer: { name: `Late Early ${++n}`, email: `ae${n}@example.org` },
    registration: { package: "idg", nation: "Laos" }
  }, { "x-region": "intl" });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.order.amount, FEE);
  SITE.idg.earlyBird = EB;
  return r.json.order.code;
};
const eb = (code, earlyBird) => admin("PATCH", `/api/admin/orders/${code}`, { earlyBird, note: "test" });
const registrationRow = async (code) => (await app.db.query("SELECT amount, items_json, transfer_content, idg_early_slot, status FROM registrations WHERE code=$1", [code])).rows[0];
const adjustments = async (code) => (await app.db.query("SELECT kind, amount, status FROM registration_adjustments WHERE registration_code=$1 ORDER BY created_at", [code])).rows;
const slotsHeld = async () => (await app.db.query("SELECT idg_early_slot AS s FROM registrations WHERE idg_early_slot IS NOT NULL ORDER BY 1")).rows.map((r) => r.s);
const reset = () => app.db.query("UPDATE registrations SET idg_early_slot=NULL");

test("GET edit tells the UI what is possible, for IDG registrations only", async () => {
  const code = await placeFull();
  const g = await admin("GET", `/api/admin/orders/${code}/edit`);
  assert.equal(g.status, 200, g.text);
  assert.equal(g.json.packageLocked, false);
  assert.deepEqual(g.json.earlyBird, { eligible: true, active: false, remaining: 3, amount: EB.feeVnd, baseAmount: FEE });
  assert.equal((await eb(code, true)).status, 200);
  const g2 = await admin("GET", `/api/admin/orders/${code}/edit`);
  assert.deepEqual(g2.json.earlyBird, { eligible: true, active: true, remaining: 2, amount: EB.feeVnd, baseAmount: FEE });
  SITE.idg.earlyBird = null;
  assert.equal((await admin("GET", `/api/admin/orders/${code}/edit`)).json.earlyBird, undefined); // feature off: nothing offered
  SITE.idg.earlyBird = EB;
  await reset();
});

test("a pending registration gets the Early Bird price and a neutral log", async () => {
  const code = await placeFull();
  const before = await registrationRow(code);
  assert.match(before.transfer_content, /^ILEAD 2027 Standard IDG /);
  const r = await eb(code, true);
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.order.amount, EB.feeVnd); assert.equal(r.json.order.earlyBird, true);
  assert.deepEqual(r.json.warnings, ["amount_changed"]);
  const o = await registrationRow(code);
  assert.equal(Number(o.amount), EB.feeVnd); assert.equal(o.idg_early_slot, 1);
  const item = JSON.parse(o.items_json)[0];
  assert.equal(item.price, EB.feeVnd); assert.equal(item.earlyBird, true); assert.equal(item.basePrice, FEE);
  assert.match(o.transfer_content, /^ILEAD 2027 DISC25 /);
  const list = await admin("GET", `/api/admin/orders/${code}/adjustments`);
  assert.equal(list.json.adjustments.length, 1);
  const a = list.json.adjustments[0];
  assert.equal(a.id, r.json.adjustmentId); assert.equal(a.kind, "package_change"); assert.equal(a.status, "waived");
  assert.deepEqual(a.changeDetails, { package: { from: "idg", to: "idg" }, amount: { from: FEE, to: EB.feeVnd }, difference: EB.feeVnd - FEE, note: "test", earlyBird: { applied: true } });
  const log = (await app.db.query("SELECT kind, changes, by_user, note FROM registration_edits WHERE registration_code=$1", [code])).rows[0];
  assert.equal(log.kind, "package"); assert.equal(log.note, "test");
  assert.deepEqual(JSON.parse(log.changes).earlyBird, { applied: true, slot: 1 });
  assert.deepEqual(JSON.parse(log.changes).amount, { from: FEE, to: EB.feeVnd });
  assert.equal((await eb(code, true)).status, 409); // second time
  await reset();
});

test("an approved IDG registration may change price before the mail is sent", async () => {
  const code = await placeFull();
  assert.equal((await admin("POST", `/api/admin/orders/${code}/approve`, {})).status, 200);
  assert.equal((await eb(code, true)).status, 200);
  assert.equal(Number((await registrationRow(code)).amount), EB.feeVnd);
  assert.equal((await adjustments(code)).length, 1);
  await reset();
});

test("pending registration with proof: applying and removing Early Bird create neutral logs", async () => {
  const code = await placeFull();
  await app.db.query("INSERT INTO registration_files (id, registration_code, kind, object_key, content_type, size_bytes, created_at) VALUES ($1,$2,'payment_proof',$3,'image/jpeg',1,now())", [`proof-${code}`, code, `proof-${code}`]);
  for (const [active, amount] of [[true, EB.feeVnd], [false, FEE]]) {
    const r = await eb(code, active);
    assert.equal(r.status, 200, r.text);
    assert.ok(r.json.adjustmentId);
    assert.ok(!r.json.warnings.includes("topup_needed") && !r.json.warnings.includes("refund_needed"));
    assert.equal(Number((await registrationRow(code)).amount), amount);
  }
  assert.deepEqual((await adjustments(code)).map((a) => a.kind), ["package_change", "package_change"]);
  assert.equal((await app.db.query("SELECT count(*)::int AS n FROM registration_edits WHERE registration_code=$1 AND kind='package'", [code])).rows[0].n, 2);
  await reset();
});

test("already_early_bird, not_early_bird and a non-boolean value are refused", async () => {
  const code = await placeFull();
  assert.equal((await eb(code, false)).json.code, "not_early_bird");
  assert.equal((await eb(code, "yes")).status, 400);
  assert.equal((await eb(code, true)).status, 200);
  const again = await eb(code, true);
  assert.equal(again.status, 409); assert.equal(again.json.code, "already_early_bird");
  assert.deepEqual(await slotsHeld(), [1]);
  await reset();
});

test("a paid registration that gets Early Bird records a package_refund for the difference, settled by hand", async () => {
  const code = await placeFull();
  assert.equal((await admin("POST", `/api/admin/orders/${code}/confirm`, { by: "t", override: true })).status, 200);
  const r = await eb(code, true);
  assert.equal(r.status, 200, r.text);
  assert.ok(r.json.warnings.includes("refund_needed"));
  assert.ok(r.json.adjustmentId);
  const adj = await adjustments(code);
  assert.equal(adj.length, 1); assert.equal(adj[0].kind, "package_refund"); assert.equal(Number(adj[0].amount), FEE - EB.feeVnd);
  const o = await registrationRow(code);
  assert.equal(o.status, "PAID"); assert.equal(Number(o.amount), EB.feeVnd);
  const list = await admin("GET", "/api/admin/adjustments?kind=package_refund");
  assert.ok(list.json.adjustments.some((a) => a.orderCode === code));
  const log = JSON.parse((await app.db.query("SELECT changes FROM registration_edits WHERE registration_code=$1 AND kind='package'", [code])).rows[0].changes);
  assert.equal(log.adjustment, r.json.adjustmentId);
});

test("removing Early Bird from a paid registration records a package_topup and frees the slot", async () => {
  const code = (await app.db.query("SELECT code FROM registrations WHERE idg_early_slot IS NOT NULL AND status='PAID'")).rows[0].code;
  const held = await slotsHeld(); assert.equal(held.length, 1);
  const r = await eb(code, false);
  assert.equal(r.status, 200, r.text);
  assert.ok(r.json.warnings.includes("topup_needed"));
  const adj = (await adjustments(code)).filter((a) => a.kind === "package_topup");
  assert.equal(adj.length, 1); assert.equal(Number(adj[0].amount), FEE - EB.feeVnd);
  const o = await registrationRow(code);
  assert.equal(Number(o.amount), FEE); assert.equal(o.idg_early_slot, null);
  const item = JSON.parse(o.items_json)[0];
  assert.equal(item.price, FEE); assert.equal(item.earlyBird, undefined); assert.equal(item.basePrice, undefined);
  assert.deepEqual(await slotsHeld(), []);
});

test("removing from a pending registration frees the slot for the next registration and reprices to the full fee", async () => {
  const a = await placeFull();
  assert.equal((await eb(a, true)).status, 200);
  assert.deepEqual(await slotsHeld(), [1]);
  const r = await eb(a, false);
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.order.amount, FEE); assert.equal(r.json.order.earlyBird, false);
  assert.match((await registrationRow(a)).transfer_content, /^ILEAD 2027 Standard IDG /);
  assert.equal((await adjustments(a)).length, 2);
  assert.deepEqual(await slotsHeld(), []);
  // a brand new public registration does not take the freed slot
  const fresh = await call("POST", "/api/orders", {
    kind: "registration", paymentMethod: "bank", customer: { name: "Next One", email: "next-eb@example.org" }, registration: { package: "idg", nation: "Laos" }
  }, { "x-region": "intl" });
  assert.equal(fresh.json.order.amount, FEE);
  assert.deepEqual(await slotsHeld(), []);
  await reset();
});

test("when every slot is taken the answer is 409 early_bird_full and nothing changes", async () => {
  const codes = []; for (let i = 0; i < 4; i++) codes.push(await placeFull());
  for (const c of codes.slice(0, 3)) assert.equal((await eb(c, true)).status, 200);
  const r = await eb(codes[3], true);
  assert.equal(r.status, 409); assert.equal(r.json.code, "early_bird_full");
  assert.equal(Number((await registrationRow(codes[3])).amount), FEE);
  assert.equal((await app.db.query("SELECT count(*)::int AS n FROM registration_edits WHERE registration_code=$1", [codes[3]])).rows[0].n, 0);
  const g = await admin("GET", `/api/admin/orders/${codes[3]}/edit`);
  assert.deepEqual(g.json.earlyBird, { eligible: false, active: false, remaining: 0, amount: EB.feeVnd, baseAmount: FEE });
  await reset();
});

test("expired and cancelled registrations are refused", async () => {
  const exp = await placeFull();
  await app.db.query("UPDATE registrations SET status='EXPIRED' WHERE code=$1", [exp]);
  const r1 = await eb(exp, true);
  assert.equal(r1.status, 409); assert.equal(r1.json.code, "not_editable");
  const can = await placeFull();
  await app.db.query("UPDATE registrations SET status='CANCELLED', cancelled_at=now() WHERE code=$1", [can]);
  const r2 = await eb(can, true);
  assert.equal(r2.status, 409); assert.equal(r2.json.code, "not_editable");
  assert.deepEqual(await slotsHeld(), []);
  assert.equal((await admin("GET", `/api/admin/orders/${can}/edit`)).json.earlyBird.eligible, false);
});

test("a Vietnam registration is refused and its edit answer carries no Early Bird data", async () => {
  const r = await call("POST", "/api/orders", {
    kind: "registration", customer: { name: "Vn Person", email: "vn-eb@example.org", phone: "0900000000" },
    registration: { package: "early", entity: "Hanoi", role: "Member" }
  }, { "x-region": "vn" });
  assert.equal(r.status, 200, r.text);
  const code = r.json.order.code;
  const p = await eb(code, true);
  assert.equal(p.status, 409); assert.equal(p.json.code, "early_bird_not_supported");
  const g = await admin("GET", `/api/admin/orders/${code}/edit`);
  assert.equal(g.status, 200); assert.equal(g.json.earlyBird, undefined);
  assert.deepEqual(await slotsHeld(), []);
});

test("two admins racing for the last slot: exactly one wins, the other gets early_bird_full", async () => {
  await reset();
  const codes = []; for (let i = 0; i < 4; i++) codes.push(await placeFull());
  for (const c of codes.slice(0, 2)) assert.equal((await eb(c, true)).status, 200);
  const rs = await Promise.all(codes.slice(2).map((c) => eb(c, true)));
  assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409]);
  assert.equal(rs.find((r) => r.status === 409).json.code, "early_bird_full");
  assert.deepEqual(await slotsHeld(), [1, 2, 3]);
  // a new public registration racing an edit takes no slot: the edit gets it
  await app.db.query("UPDATE registrations SET idg_early_slot=NULL WHERE idg_early_slot=3");
  const late = await placeFull();
  const [pa, pb] = await Promise.all([eb(late, true), call("POST", "/api/orders", {
    kind: "registration", paymentMethod: "bank", customer: { name: "Racer", email: "racer-eb@example.org" }, registration: { package: "idg", nation: "Laos" }
  }, { "x-region": "intl" })]);
  assert.equal(pb.status, 200, pb.text);
  assert.equal(pa.status, 200, pa.text); assert.equal(pb.json.order.amount, FEE);
  assert.deepEqual(await slotsHeld(), [1, 2, 3]);
  await reset();
});
