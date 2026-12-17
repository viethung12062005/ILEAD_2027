import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { createMailer } from "../src/mail.js";
import { SITE } from "../src/catalog.js";
import { openDbForTest, closeTestDbs } from "./helpers.js";

/* Late fines and other adjustments are recorded by hand; every case is kept (no deletes). */
SITE.roundsNowOverride = "2026-12-19T10:00:00+07:00";
const NOW = Date.parse("2026-12-19T10:00:00+07:00");
let rulesClock = NOW;
const ADMIN = "admin-token-for-tests";
const AUTH = { Authorization: `Bearer ${ADMIN}` };
let app, base, n = 0;

before(async () => {
  app = createApp({
    env: { NODE_ENV: "test", PAYMENT_PROVIDER: "mock", PAYMENT_MODE: "manual", BANK_ACCOUNT_NO: "0000000000", BANK_ACCOUNT_NAME: "TEST ACCOUNT",
      ADMIN_TOKEN: ADMIN, ORDER_RATE_LIMIT: "1000", LOOKUP_RATE_LIMIT: "1000", ADMIN_RATE_LIMIT: "1000" },
    db: await openDbForTest(), mailer: createMailer(), now: () => NOW, roundsNow: () => rulesClock
  });
  await new Promise((r) => app.server.listen(0, r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(async () => { app.server.close(); await closeTestDbs(); });

const call = async (method, path, body, headers = {}) => {
  const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json(), headers: r.headers };
};
const admin = (method, path, body) => call(method, path, body, AUTH);
const place = (pkg) => call("POST", "/api/orders", {
  kind: "registration", ...(pkg === "idg" ? { paymentMethod: "bank" } : {}),
  customer: { name: `Adj Person ${++n}`, email: `adj${n}@example.org` },
  registration: { package: pkg, ...(pkg === "idg" ? { nation: "Laos" } : { entity: "Test LC", role: "Member" }) }
});
const paidRegistration = async (pkg = "full") => {
  const keep = rulesClock; rulesClock = NOW; // registrations are placed in an open round, whatever date the test is probing
  try { return await paidOrder0(pkg); } finally { rulesClock = keep; }
};
const paidOrder0 = async (pkg) => {
  const o = await place(pkg);
  assert.equal(o.status, 200, JSON.stringify(o.json));
  const code = o.json.order.code;
  const c = await admin("POST", `/api/admin/orders/${code}/confirm`, { by: "t", override: true });
  assert.equal(c.status, 200, JSON.stringify(c.json));
  return { code, amount: o.json.order.amount };
};
const list = (code) => admin("GET", `/api/admin/orders/${code}/adjustments`);
const pkgPrice = (id) => SITE.packages.find((p) => p.id === id).price;

test("auth: 404 without ADMIN_TOKEN configured, 401 with a wrong token, no-store", async () => {
  const off = createApp({ env: { NODE_ENV: "test", PAYMENT_PROVIDER: "mock" }, db: await openDbForTest(), mailer: createMailer() });
  await new Promise((r) => off.server.listen(0, r));
  const r = await fetch(`http://127.0.0.1:${off.server.address().port}/api/admin/adjustments`);
  assert.equal(r.status, 404);
  off.server.close();
  const { code } = await paidRegistration();
  for (const [m, p, b] of [["GET", `/api/admin/orders/${code}/adjustments`], ["POST", `/api/admin/orders/${code}/adjustments`, { kind: "other", amount: 1, reason: "x" }],
    ["GET", "/api/admin/adjustments"], ["PATCH", "/api/admin/adjustments/adj_x", { amount: 1 }], ["POST", "/api/admin/adjustments/adj_x/void", { reason: "x" }], ["POST", "/api/admin/adjustments/adj_x/notified", {}]]) {
    const w = await call(m, p, b, { Authorization: "Bearer wrong" });
    assert.equal(w.status, 401, `${m} ${p}`);
    assert.ok(!JSON.stringify(w.json).includes(ADMIN));
    const none = await call(m, p, b);
    assert.equal(none.status, 401);
  }
  const ok = await list(code);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("cache-control"), "no-store");
});

test("late fine can be recorded twice; suggestion kept when the amount is overridden", async () => {
  const { code } = await paidRegistration();
  const s = (await list(code)).json.suggestions;
  assert.equal(s.lateFine.amount, 400000);
  assert.equal(s.lateFine.merchAmount, 150000);
  const a = await admin("POST", `/api/admin/orders/${code}/adjustments`, { kind: "late_fine", amount: 400000, reason: "Paid 2 days late", by: "oc1" });
  assert.equal(a.status, 201, JSON.stringify(a.json));
  assert.equal(a.json.adjustment.status, "pending");
  assert.equal(a.json.adjustment.suggestedAmount, 400000);
  const b = await admin("POST", `/api/admin/orders/${code}/adjustments`, { kind: "late_fine", amount: 777000, reason: "Second fine incl. merchandise" });
  assert.equal(b.status, 201);
  const l = (await list(code)).json.adjustments;
  assert.equal(l.length, 2);
  assert.equal(l[0].createdBy, "oc1");
  assert.equal(l[1].createdBy, "admin");
  const p = await admin("PATCH", `/api/admin/adjustments/${a.json.adjustment.id}`, { amount: 333000, status: "done" });
  assert.equal(p.status, 200);
  assert.equal(p.json.adjustment.amount, 333000);
  assert.equal(p.json.adjustment.suggestedAmount, 400000);
  assert.equal(p.json.adjustment.status, "done");
  assert.equal(p.json.adjustment.reason, "Paid 2 days late");
});

test("IDG late fine suggestion comes from the config", async () => {
  const { code } = await paidRegistration("idg");
  const s = (await list(code)).json.suggestions;
  assert.equal(s.lateFine.amount, SITE.idg.lateFineVnd);
});

test("void keeps the row, history is never deleted, void keeps history", async () => {
  const { code } = await paidRegistration();
  const a = (await admin("POST", `/api/admin/orders/${code}/adjustments`, { kind: "other", amount: 1000, reason: "Oops" })).json.adjustment;
  const v = await admin("POST", `/api/admin/adjustments/${a.id}/void`, { reason: "Wrong order", by: "oc3" });
  assert.equal(v.status, 200);
  assert.equal(v.json.adjustment.status, "voided");
  assert.equal(v.json.adjustment.amount, 1000);
  assert.equal(v.json.adjustment.voidReason, "Wrong order");
  assert.equal((await admin("POST", `/api/admin/adjustments/${a.id}/void`, { reason: "again" })).status, 409);
  assert.equal((await admin("PATCH", `/api/admin/adjustments/${a.id}`, { amount: 5 })).status, 409);
  const rows = (await list(code)).json;
  assert.equal(rows.adjustments.length, 1);
  assert.equal(rows.adjustments[0].status, "voided");
  const again = await admin("POST", `/api/admin/orders/${code}/adjustments`, { kind: "other", amount: 0, reason: "Real one" });
  assert.equal(again.status, 201);
  assert.equal((await list(code)).json.adjustments.length, 2);
  /* No endpoint deletes. */
  assert.equal((await admin("DELETE", `/api/admin/adjustments/${a.id}`)).status, 404);
  const db = await app.db.query("SELECT count(*)::int AS c FROM registration_adjustments WHERE registration_code=$1", [code]);
  assert.equal(db.rows[0].c, 2);
});

test("validation", async () => {
  const { code } = await paidRegistration();
  const post = (b) => admin("POST", `/api/admin/orders/${code}/adjustments`, b);
  for (const b of [
    { kind: "x", amount: 1, reason: "r" }, { kind: "late_fine", amount: -1, reason: "r" }, { kind: "late_fine", amount: 1.5, reason: "r" },
    { kind: "late_fine", amount: "5", reason: "r" }, { kind: "late_fine", amount: 1 }, { kind: "late_fine", amount: 1, reason: "  " },
    { kind: "late_fine", amount: 1, reason: "x".repeat(501) }, { kind: "late_fine", amount: 1, reason: "r", releaseSlot: true }, { kind: "late_fine", amount: 1, reason: "r", releaseSlot: false },
    { kind: "cancellation", amount: 1, reason: "r" }, { kind: "late_fine", amount: 1, reason: "r", by: "y".repeat(81) },
    { kind: "late_fine", amount: 1, reason: "r", status: "collected" }
  ]) assert.equal((await post(b)).status, 400, JSON.stringify(b).slice(0, 80));
  assert.equal((await admin("POST", "/api/admin/orders/ILDAAAAAAAA/adjustments", { kind: "other", amount: 0, reason: "r" })).status, 404);
  assert.equal((await admin("POST", "/api/admin/orders/ILD22222222/adjustments", { kind: "other", amount: 0, reason: "r" })).status, 404);
  const a = (await post({ kind: "other", amount: 0, reason: "Note" })).json.adjustment;
  const patch = (b) => admin("PATCH", `/api/admin/adjustments/${a.id}`, b);
  for (const b of [{}, { status: "voided" }, { status: "nope" }, { amount: -5 }, { amount: "1" }, { reason: "" }, { releaseSlot: true }, { kind: "late_fine" }]) {
    assert.equal((await patch(b)).status, 400, JSON.stringify(b));
  }
  assert.equal((await admin("PATCH", "/api/admin/adjustments/adj_00000000000000000000000000000000", { amount: 1 })).status, 404);
  assert.equal((await admin("POST", `/api/admin/adjustments/${a.id}/void`, {})).status, 400);
  assert.equal((await patch({ status: "waived", amount: 0 })).status, 200);
});

test("cancellation is no longer an adjustment kind: rejected, and the list summary has no cancellations count", async () => {
  const { code } = await paidRegistration();
  const r = await admin("POST", `/api/admin/orders/${code}/adjustments`, { kind: "cancellation", amount: 1000, reason: "Withdrew", by: "oc2" });
  assert.equal(r.status, 400, JSON.stringify(r.json));
  const row = (await admin("GET", "/api/admin/orders?stage=paid")).json.orders.find((o) => o.code === code);
  assert.equal(row.status, "paid");
  assert.deepEqual(Object.keys(row.adjustments).sort(), ["active", "total"]);
  assert.deepEqual(row.adjustments, { total: 0, active: 0 });
});

test("notified flag and the overview with filters", async () => {
  const { code } = await paidRegistration();
  const a = (await admin("POST", `/api/admin/orders/${code}/adjustments`, { kind: "late_fine", amount: 400000, reason: "Late" })).json.adjustment;
  assert.equal(a.notifiedAt, null);
  let all = (await admin("GET", "/api/admin/adjustments?kind=late_fine&notified=false")).json.adjustments;
  const mine = all.find((x) => x.id === a.id);
  assert.ok(mine);
  assert.equal(mine.orderCode, code);
  assert.ok(mine.email.endsWith("@example.org") && mine.name && mine.packageId === "full");
  const nt = await admin("POST", `/api/admin/adjustments/${a.id}/notified`, { by: "oc" });
  assert.equal(nt.status, 200);
  assert.ok(nt.json.adjustment.notifiedAt > 0);
  all = (await admin("GET", "/api/admin/adjustments?notified=false")).json.adjustments;
  assert.ok(!all.some((x) => x.id === a.id));
  assert.ok((await admin("GET", "/api/admin/adjustments?notified=true&status=pending")).json.adjustments.some((x) => x.id === a.id));
  assert.equal((await admin("GET", "/api/admin/adjustments?kind=zzz")).status, 400);
  assert.equal((await admin("GET", "/api/admin/adjustments?notified=maybe")).status, 400);
  assert.equal(pkgPrice("full") > 0, true);
});

test("new ledger kinds: cancellation_fee uniqueness, refund/package_diff directions, and done reference/audit", async () => {
  const { code } = await paidRegistration();
  // cancellation_fee: direction=in, only one active per registration, voiding allows a new one
  const cf1 = await admin("POST", `/api/admin/orders/${code}/adjustments`, { kind: "cancellation_fee", amount: 250000, reason: "Cancel fee", by: "fl1" });
  assert.equal(cf1.status, 201, JSON.stringify(cf1.json));
  assert.equal(cf1.json.adjustment.kind, "cancellation_fee");
  assert.equal(cf1.json.adjustment.direction, "in");
  assert.equal(cf1.json.adjustment.status, "pending");
  assert.equal(cf1.json.adjustment.doneAt, null);
  assert.equal(cf1.json.adjustment.doneBy, null);
  const cfDup = await admin("POST", `/api/admin/orders/${code}/adjustments`, { kind: "cancellation_fee", amount: 100000, reason: "Second fee" });
  assert.equal(cfDup.status, 409);
  assert.equal(cfDup.json.code, "cancellation_fee_exists");
  const cfVoid = await admin("POST", `/api/admin/adjustments/${cf1.json.adjustment.id}/void`, { reason: "Wrong amount", by: "fl1" });
  assert.equal(cfVoid.status, 200);
  assert.equal(cfVoid.json.adjustment.status, "voided");
  const cf2 = await admin("POST", `/api/admin/orders/${code}/adjustments`, { kind: "cancellation_fee", amount: 300000, reason: "Corrected fee", by: "fl2" });
  assert.equal(cf2.status, 201);
  assert.equal(cf2.json.adjustment.amount, 300000);

  // refund (direction=out) and package_diff (direction=in)
  const ref = await admin("POST", `/api/admin/orders/${code}/adjustments`, { kind: "refund", amount: 500000, reason: "Partial refund", by: "fl2" });
  assert.equal(ref.status, 201);
  assert.equal(ref.json.adjustment.kind, "refund");
  assert.equal(ref.json.adjustment.direction, "out");
  assert.equal(ref.json.adjustment.status, "pending");
  const diff = await admin("POST", `/api/admin/orders/${code}/adjustments`, { kind: "package_diff", amount: 400000, reason: "Upgrade diff", by: "fl2" });
  assert.equal(diff.status, 201);
  assert.equal(diff.json.adjustment.kind, "package_diff");
  assert.equal(diff.json.adjustment.direction, "in");

  // settling to done stores reference, doneAt, doneBy
  const done = await admin("PATCH", `/api/admin/adjustments/${ref.json.adjustment.id}`, { status: "done", reference: "BANK-REF-99", by: "fl3" });
  assert.equal(done.status, 200, JSON.stringify(done.json));
  assert.equal(done.json.adjustment.status, "done");
  assert.equal(done.json.adjustment.reference, "BANK-REF-99");
  assert.ok(done.json.adjustment.doneAt > 0);
  assert.equal(done.json.adjustment.doneBy, "fl3");

  // other accepts explicit in/out direction
  const othOut = await admin("POST", `/api/admin/orders/${code}/adjustments`, { kind: "other", direction: "out", amount: 50000, reason: "Reimburse" });
  assert.equal(othOut.status, 201);
  assert.equal(othOut.json.adjustment.direction, "out");
  const othIn = await admin("POST", `/api/admin/orders/${code}/adjustments`, { kind: "other", direction: "in", amount: 25000, reason: "Extra" });
  assert.equal(othIn.status, 201);
  assert.equal(othIn.json.adjustment.direction, "in");
  assert.equal((await admin("GET", "/api/admin/adjustments?kind=refund&status=done")).json.adjustments.some((x) => x.id === ref.json.adjustment.id), true);
  assert.equal((await admin("GET", "/api/admin/adjustments?kind=cancellation_fee&status=pending")).json.adjustments.some((x) => x.id === cf2.json.adjustment.id), true);
  assert.equal((await admin("GET", "/api/admin/adjustments?kind=package_diff")).json.adjustments.some((x) => x.id === diff.json.adjustment.id), true);
});
