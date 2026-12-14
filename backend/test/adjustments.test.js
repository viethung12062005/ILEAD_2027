import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { createMailer } from "../src/mail.js";
import { SITE } from "../src/catalog.js";
import { openDbForTest, closeTestDbs, attachLegacyVoucher } from "./helpers.js";

/* Late fines and cancellations are recorded by hand; every case is kept (no deletes). */
SITE.roundsNowOverride = "2026-12-17T10:00:00+07:00";
const NOW = Date.parse("2026-12-17T10:00:00+07:00");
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
const place = (pkg, voucher) => call("POST", "/api/orders", {
  kind: "registration", ...(pkg === "idg" ? { paymentMethod: "bank" } : {}),
  customer: { name: `Adj Person ${++n}`, email: `adj${n}@example.org` },
  registration: { package: pkg, ...(voucher ? { voucher_code: voucher } : {}), ...(pkg === "idg" ? { nation: "Laos" } : { entity: "Test LC", role: "Member" }) }
});
const paidOrder = async (pkg = "full", voucher) => {
  const keep = rulesClock; rulesClock = NOW; // orders are placed in an open round, whatever date the test is probing
  try { return await paidOrder0(pkg, voucher); } finally { rulesClock = keep; }
};
const paidOrder0 = async (pkg, voucher) => {
  const o = await place(pkg);
  assert.equal(o.status, 200, JSON.stringify(o.json));
  const code = o.json.order.code;
  /* Discount codes are gone from registration, so an order that holds a voucher slot is an order placed before they were removed:
     attach the code and its slot by hand to stand in for it. */
  if (voucher) await attachLegacyVoucher(app.db, code, voucher);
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
  const { code } = await paidOrder();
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
  const { code } = await paidOrder();
  const s = (await list(code)).json.suggestions;
  assert.equal(s.lateFine.amount, 400000);
  assert.equal(s.lateFine.merchAmount, 150000);
  const a = await admin("POST", `/api/admin/orders/${code}/adjustments`, { kind: "late_fine", amount: 400000, reason: "Paid 2 days late", by: "oc1" });
  assert.equal(a.status, 201, JSON.stringify(a.json));
  assert.equal(a.json.adjustment.status, "recorded");
  assert.equal(a.json.adjustment.suggestedAmount, 400000);
  const b = await admin("POST", `/api/admin/orders/${code}/adjustments`, { kind: "late_fine", amount: 777000, reason: "Second fine incl. merchandise" });
  assert.equal(b.status, 201);
  const l = (await list(code)).json.adjustments;
  assert.equal(l.length, 2);
  assert.equal(l[0].createdBy, "oc1");
  assert.equal(l[1].createdBy, "admin");
  const p = await admin("PATCH", `/api/admin/adjustments/${a.json.adjustment.id}`, { amount: 333000, status: "collected" });
  assert.equal(p.status, 200);
  assert.equal(p.json.adjustment.amount, 333000);
  assert.equal(p.json.adjustment.suggestedAmount, 400000);
  assert.equal(p.json.adjustment.status, "collected");
  assert.equal(p.json.adjustment.reason, "Paid 2 days late");
});

test("IDG late fine suggestion comes from the config", async () => {
  const { code } = await paidOrder("idg");
  const s = (await list(code)).json.suggestions;
  assert.equal(s.lateFine.amount, SITE.idg.lateFineVnd);
  assert.equal(s.cancellation.cutoff, new Date("2027-01-05T23:59:59+07:00").toISOString());
});

test("cancellation tiers (free, half, full_fee) for a domestic and an IDG order", async () => {
  const dom = await paidOrder();
  const idg = await paidOrder("idg");
  const at = async (o, iso) => { rulesClock = Date.parse(iso); try { return (await list(o.code)).json.suggestions.cancellation; } finally { rulesClock = NOW; } };
  /* Domestic, Round 1 (last registration day 20/12/2026): free until the end of 21/12, 40% until 15/01/2027 22:00, then 100%. */
  let c = await at(dom, "2026-12-21T23:59:00+07:00");
  assert.equal(c.tier, "free"); assert.equal(c.feePercent, 0); assert.equal(c.refundAmount, dom.amount); assert.equal(c.paidAmount, dom.amount);
  assert.equal(c.freeUntil, new Date("2026-12-21T23:59:59+07:00").toISOString());
  assert.equal(c.cutoff, new Date("2027-01-15T22:00:00+07:00").toISOString());
  c = await at(dom, "2026-12-22T00:30:00+07:00");
  assert.equal(c.tier, "half"); assert.equal(c.feePercent, 40); assert.equal(c.refundAmount, Math.round(dom.amount * 0.6));
  c = await at(dom, "2027-01-15T21:59:00+07:00");
  assert.equal(c.tier, "half");
  c = await at(dom, "2027-01-15T22:00:01+07:00");
  assert.equal(c.tier, "full_fee"); assert.equal(c.feePercent, 100); assert.equal(c.refundAmount, 0); assert.equal(c.paidAmount, dom.amount);
  /* IDG (window ends 31/12/2026): free until the end of 01/01/2027, 40% until the end of 05/01/2027, then 100%. */
  c = await at(idg, "2027-01-01T23:00:00+07:00");
  assert.equal(c.tier, "free"); assert.equal(c.refundAmount, idg.amount);
  c = await at(idg, "2027-01-02T10:00:00+07:00");
  assert.equal(c.tier, "half"); assert.equal(c.refundAmount, Math.round(idg.amount * 0.6));
  c = await at(idg, "2027-01-05T23:59:00+07:00");
  assert.equal(c.tier, "half");
  c = await at(idg, "2027-01-06T00:00:01+07:00");
  assert.equal(c.tier, "full_fee"); assert.equal(c.refundAmount, 0);
  /* Unpaid order: no guess. */
  const un = await place("full");
  const u = (await list(un.json.order.code)).json.suggestions.cancellation;
  assert.equal(u.tier, null); assert.equal(u.refundAmount, null); assert.match(u.note, /not paid/);
  /* Recording keeps the suggestion next to the (overridden) amount; one active cancellation per order. */
  rulesClock = Date.parse("2026-12-22T09:00:00+07:00");
  const amount = dom.amount;
  const before = await admin("GET", "/api/admin/orders?stage=paid");
  const row0 = before.json.orders.find((o) => o.code === dom.code);
  assert.equal(row0.cancelledAt, null);
  assert.deepEqual(row0.adjustments, { total: 0, active: 0, cancellations: 0 });

  const code = dom.code;
  const r1 = await admin("POST", `/api/admin/orders/${code}/adjustments`, { kind: "cancellation", amount: 1000, reason: "Withdrew", by: "oc2" });
  assert.equal(r1.status, 201, JSON.stringify(r1.json));
  assert.equal(r1.json.adjustment.suggestedAmount, Math.round(amount * 0.6));
  assert.equal(r1.json.adjustment.amount, 1000);
  assert.equal(r1.json.slotReleased, false);
  const r2 = await admin("POST", `/api/admin/orders/${code}/adjustments`, { kind: "cancellation", amount: 1, reason: "Again" });
  assert.equal(r2.status, 409);
  assert.equal(r2.json.code, "already_cancelled");
  const row = (await admin("GET", "/api/admin/orders?stage=paid")).json.orders.find((o) => o.code === code);
  assert.equal(row.status, "paid"); // order status unchanged
  assert.ok(row.cancelledAt > 0);
  assert.deepEqual(row.adjustments, { total: 1, active: 1, cancellations: 1 });
  rulesClock = NOW;
});

test("releaseSlot gives the voucher slot back exactly once", async () => {
  const v = await admin("POST", "/api/admin/vouchers", { code: "ADJ-REL", label: "T", type: "percent", percent: 10, appliesTo: ["full"], delegateTypes: ["vn"], quota: 1, validFrom: "2026-12-12", validUntil: "2026-12-31" });
  assert.equal(v.status, 201, JSON.stringify(v.json));
  const used = async () => (await admin("GET", "/api/admin/vouchers")).json.vouchers.find((x) => x.code === "ADJ-REL").used;
  const { code } = await paidOrder("full", "ADJ-REL");
  assert.equal(await used(), 1);
  const a = await admin("POST", `/api/admin/orders/${code}/adjustments`, { kind: "cancellation", amount: 0, reason: "Cancelled, free window" }); // releaseSlot defaults to true
  assert.equal(a.status, 201, JSON.stringify(a.json));
  assert.equal(a.json.slotReleased, true);
  assert.equal(a.json.adjustment.releaseSlot, true);
  assert.equal(a.json.adjustment.slotReleased, true);
  assert.match(a.json.adjustment.slotReleaseNote, /^released: voucher slot/);
  assert.equal(await used(), 0);
  /* Void the cancellation and cancel again with releaseSlot: the guard prevents a second release. */
  const other = await paidOrder("full", "ADJ-REL"); // takes the slot again
  assert.equal(await used(), 1);
  const vd = await admin("POST", `/api/admin/adjustments/${a.json.adjustment.id}/void`, { reason: "Entered by mistake" });
  assert.equal(vd.status, 200);
  const again = await admin("POST", `/api/admin/orders/${code}/adjustments`, { kind: "cancellation", amount: 0, reason: "Again", releaseSlot: true });
  assert.equal(again.status, 201);
  assert.equal(again.json.slotReleased, false);
  assert.equal(again.json.adjustment.slotReleaseNote, "already released");
  assert.equal(await used(), 1, "the other order's slot is untouched");
  assert.ok(other.code);
});

test("expired voucher: cancellation does not release the slot, and says so; no voucher; admin opt-out", async () => {
  const v = await admin("POST", "/api/admin/vouchers", { code: "ADJ-EXP", label: "T", type: "percent", percent: 10, appliesTo: ["full"], delegateTypes: ["vn"], quota: 3, validFrom: "2026-12-12", validUntil: "2026-12-31" });
  assert.equal(v.status, 201);
  const used = async (c) => (await admin("GET", "/api/admin/vouchers")).json.vouchers.find((x) => x.code === c).used;
  const { code } = await paidOrder("full", "ADJ-EXP");
  assert.equal(await used("ADJ-EXP"), 1);
  rulesClock = Date.parse("2027-01-01T00:30:00+07:00"); // the day after validUntil
  try {
    const pre = (await list(code)).json.suggestions.cancellation.slotRelease;
    assert.equal(pre.willRelease, false);
    assert.match(pre.note, /voucher expired/);
    const a = await admin("POST", `/api/admin/orders/${code}/adjustments`, { kind: "cancellation", amount: 0, reason: "Late withdrawal" });
    assert.equal(a.status, 201);
    assert.equal(a.json.slotReleased, false);
    assert.equal(a.json.adjustment.slotReleased, false);
    assert.equal(a.json.adjustment.slotReleaseNote, "voucher expired");
    assert.equal(await used("ADJ-EXP"), 1);
    const plain = await paidOrder("full");
    const p = await admin("POST", `/api/admin/orders/${plain.code}/adjustments`, { kind: "cancellation", amount: 0, reason: "No voucher" });
    assert.equal(p.json.adjustment.slotReleaseNote, "no voucher");
  } finally { rulesClock = NOW; }
  const { code: c2 } = await paidOrder("full", "ADJ-EXP");
  assert.equal(await used("ADJ-EXP"), 2);
  const o = await admin("POST", `/api/admin/orders/${c2}/adjustments`, { kind: "cancellation", amount: 0, reason: "Keep slot", releaseSlot: false });
  assert.equal(o.json.adjustment.releaseSlot, false);
  assert.equal(o.json.adjustment.slotReleased, false);
  assert.equal(await used("ADJ-EXP"), 2);
});

test("void keeps the row, history is never deleted, void frees the cancellation", async () => {
  const { code } = await paidOrder();
  const a = (await admin("POST", `/api/admin/orders/${code}/adjustments`, { kind: "cancellation", amount: 1000, reason: "Oops" })).json.adjustment;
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
  assert.equal(rows.cancelledAt, null);
  const again = await admin("POST", `/api/admin/orders/${code}/adjustments`, { kind: "cancellation", amount: 0, reason: "Real one" });
  assert.equal(again.status, 201);
  assert.equal((await list(code)).json.adjustments.length, 2);
  /* No endpoint deletes. */
  assert.equal((await admin("DELETE", `/api/admin/adjustments/${a.id}`)).status, 404);
  const db = await app.db.query("SELECT count(*)::int AS c FROM order_adjustments WHERE order_code=$1", [code]);
  assert.equal(db.rows[0].c, 2);
});

test("validation", async () => {
  const { code } = await paidOrder();
  const post = (b) => admin("POST", `/api/admin/orders/${code}/adjustments`, b);
  for (const b of [
    { kind: "x", amount: 1, reason: "r" }, { kind: "late_fine", amount: -1, reason: "r" }, { kind: "late_fine", amount: 1.5, reason: "r" },
    { kind: "late_fine", amount: "5", reason: "r" }, { kind: "late_fine", amount: 1 }, { kind: "late_fine", amount: 1, reason: "  " },
    { kind: "late_fine", amount: 1, reason: "x".repeat(501) }, { kind: "late_fine", amount: 1, reason: "r", releaseSlot: true }, { kind: "late_fine", amount: 1, reason: "r", releaseSlot: false },
    { kind: "cancellation", amount: 1, reason: "r", releaseSlot: "yes" }, { kind: "late_fine", amount: 1, reason: "r", by: "y".repeat(81) },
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

test("notified flag and the overview with filters", async () => {
  const { code } = await paidOrder();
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
  assert.ok((await admin("GET", "/api/admin/adjustments?notified=true&status=recorded")).json.adjustments.some((x) => x.id === a.id));
  assert.equal((await admin("GET", "/api/admin/adjustments?kind=zzz")).status, 400);
  assert.equal((await admin("GET", "/api/admin/adjustments?notified=maybe")).status, 400);
  assert.equal(pkgPrice("full") > 0, true);
});
