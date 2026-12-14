import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { createMailer } from "../src/mail.js";
import { SITE } from "../src/catalog.js";
import { dueAtFor, paidState, endOfVietnamDay } from "../src/paid.js";
import { openDbForTest, closeTestDbs, armPayment } from "./helpers.js";

/* How an order was paid (pay2s or manual), the payment deadline per order (dueAt, overdue, latePaid) and the finance summary.
   Every date comes from the loaded config (rounds, fee deadlines, IDG hold days) and a fake clock, nothing is hard-coded. */
const HOUR = 3600 * 1000, DAY = 24 * HOUR;
const ADMIN = "paid-admin-token-for-tests";
const adminH = { Authorization: `Bearer ${ADMIN}` };
const earlyRound = SITE.rounds.find((r) => r.id === "earlybird");
const T0 = SITE.dayStart(earlyRound.from) + 3 * HOUR; // a moment inside the Early Bird round
const fee = SITE.feeDeadlines.rounds.find((f) => (f.roundIds || []).includes("earlybird"));
const vnDay = (ms) => new Date(ms + 7 * HOUR).toISOString().slice(0, 10);
const DUE_VN = SITE.dayEnd(vnDay(Date.parse(fee.deadline)));
const IDG_DAYS = Number(SITE.idg.bankHoldDays) || 7;

let clock = T0;
const setClock = (t) => { clock = t; };
SITE.roundsNowOverride = new Date(T0).toISOString(); // overridden by the roundsNow option below, which follows `clock`
let app, base, n = 0;

const boot = async () => {
  const a = createApp({
    env: { NODE_ENV: "test", ADMIN_TOKEN: ADMIN, ORDER_RATE_LIMIT: "1000", LOOKUP_RATE_LIMIT: "1000", ADMIN_RATE_LIMIT: "1000" },
    db: await openDbForTest(), mailer: createMailer(), now: () => clock, roundsNow: () => clock
  });
  await new Promise((r) => a.server.listen(0, r));
  return { app: a, base: `http://127.0.0.1:${a.server.address().port}` };
};
before(async () => { ({ app, base } = await boot()); });
after(async () => { app.server.close(); await closeTestDbs(); });

const callOn = async (b, method, path, body, headers = {}) => {
  const r = await fetch(b + path, { method, headers: { "Content-Type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json (CSV) */ }
  return { status: r.status, json, text, headers: r.headers };
};
const call = (method, path, body, headers) => callOn(base, method, path, body, headers);
const vnOn = async (b, extra = {}) => {
  const r = await callOn(b, "POST", "/api/orders", {
    kind: "registration", customer: { name: `Paid Test ${++n}`, email: `pd${n}@example.org`, phone: "0900000000" },
    registration: { package: "early", entity: "Hanoi", role: "Member", ...extra }
  }, { "x-region": "vn" });
  assert.equal(r.status, 200, r.text);
  return { code: r.json.order.code, token: r.json.pollToken, email: `pd${n}@example.org`, amount: r.json.order.amountMinor };
};
const idgOn = async (b) => {
  const r = await callOn(b, "POST", "/api/orders", {
    kind: "registration", customer: { name: `Intl Paid ${++n}`, email: `pdi${n}@example.org` }, registration: { package: "idg", nation: "Laos" }
  }, { "x-region": "intl" });
  assert.equal(r.status, 200, r.text);
  return { code: r.json.order.code, token: r.json.pollToken, email: `pdi${n}@example.org`, amount: r.json.order.amountMinor };
};
const vn = (extra) => vnOn(base, extra);
const idg = () => idgOn(base);
const approve = (o, b = base) => callOn(b, "POST", `/api/admin/orders/${o.code}/approve`, {}, adminH);
const confirm = (o, body = {}, b = base) => callOn(b, "POST", `/api/admin/orders/${o.code}/confirm`, body, adminH);
const rowOf = async (code, a = app) => (await a.db.query("SELECT status, paid_method, paid_reference, paid_note, confirmed_by FROM orders WHERE code=$1", [code])).rows[0];
const adminRow = async (stage, code, b = base) => (await callOn(b, "GET", `/api/admin/orders?stage=${stage}`, null, adminH)).json.orders.find((x) => x.code === code);

test("manual confirm (Vietnam order): stores method, reference and note, admin output carries them, repeat is 409 already_paid", async () => {
  setClock(T0);
  const o = await vn();
  await approve(o);
  const r = await confirm(o, { by: "OC Minh", reference: "TRANSFER-REF-1", note: "Paid at the office." });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.order.stage, "paid");
  assert.equal(r.json.order.paidMethod, "manual");
  assert.equal(r.json.order.paidReference, "TRANSFER-REF-1");
  assert.equal(r.json.order.paidNote, "Paid at the office.");
  assert.equal(r.json.order.overdue, false);
  assert.equal(r.json.order.latePaid, false);
  assert.deepEqual(await rowOf(o.code), { status: "PAID", paid_method: "manual", paid_reference: "TRANSFER-REF-1", paid_note: "Paid at the office.", confirmed_by: "OC Minh" });
  const again = await confirm(o);
  assert.equal(again.status, 409); assert.equal(again.json.code, "already_paid");
  assert.equal(again.headers.get("cache-control"), "no-store");
});

test("manual confirm without reference and note leaves them empty", async () => {
  const o = await vn(); await approve(o);
  const r = await confirm(o);
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.order.paidMethod, "manual"); assert.equal(r.json.order.paidReference, null); assert.equal(r.json.order.paidNote, null);
});

test("manual confirm (IDG order, the normal path for IDG)", async () => {
  const o = await idg(); await approve(o);
  const r = await confirm(o, { reference: "BANK-EVIDENCE-7" });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.order.paidMethod, "manual"); assert.equal(r.json.order.paidReference, "BANK-EVIDENCE-7");
  assert.equal((await rowOf(o.code)).paid_method, "manual");
});

test("confirm validation: unknown field, long reference, long note, bad override are 400", async () => {
  const o = await vn(); await approve(o);
  for (const body of [{ amount: 1 }, { reference: "x".repeat(121) }, { note: "x".repeat(501) }, { override: "yes" }, { by: "x".repeat(81) }, { reference: 5 }]) {
    const r = await confirm(o, body);
    assert.equal(r.status, 400, JSON.stringify(body));
  }
  assert.equal((await rowOf(o.code)).status, "PENDING");
  assert.equal((await confirm(o, { reference: "x".repeat(120), note: "y".repeat(500) })).status, 200);
});

test("confirm on an order that was never approved is 409 not_approved; override: true allows it", async () => {
  const o = await vn();
  const r = await confirm(o, { by: "OC" });
  assert.equal(r.status, 409); assert.equal(r.json.code, "not_approved");
  assert.equal((await rowOf(o.code)).status, "PENDING");
  const forced = await confirm(o, { override: true, note: "Paid in cash at the booth." });
  assert.equal(forced.status, 200, forced.text);
  assert.equal(forced.json.order.paidMethod, "manual");
  // a merch order has no review step and needs no approval
  const m = await call("POST", "/api/orders", { kind: "merch", customer: { name: "Merch Paid", email: "pdm@example.org" }, items: [{ id: "keychain", qty: 1 }] }, { "x-region": "vn" });
  assert.equal(m.status, 200, m.text);
  assert.notEqual((await confirm({ code: m.json.order.code })).json?.code, "not_approved");
});

test("A gateway settlement stores the gateway and still settles an order the OC never approved", async () => {
  const o = await vn();
  assert.equal((await adminRow("in_review", o.code)).stage, "in_review");
  await armPayment(app.db, o.code, { provider: "sepay", memo: "PTESTMEMO" + o.code.slice(-8) });
  const out = await app.svc.applyPayment("sepay", { txnId: `T-${o.code}`, amount: o.amount, content: o.code });
  assert.equal(out.ok, true);
  assert.deepEqual(await rowOf(o.code), { status: "PAID", paid_method: null, paid_reference: null, paid_note: null, confirmed_by: null });
  // the order now belongs to the gateway (payment_method is not "bank"), so the manual route does not offer it any more
  assert.equal((await confirm(o)).status, 404);
});

test("orders paid before the migration (and paid by another gateway) have no method", async () => {
  const o = await vn(); await approve(o);
  await app.db.query("UPDATE orders SET status='PAID', paid_at=now() WHERE code=$1", [o.code]);
  const row = await adminRow("paid", o.code);
  assert.equal(row.paidMethod, null); assert.equal(row.paidReference, null); assert.equal(row.paidNote, null);
});

test("VN dueAt is the end of the fee deadline day of the order's round; overdue and latePaid follow the clock", async () => {
  setClock(T0);
  const early = await vn(), late = await vn(), unpaid = await vn(), unapproved = await vn();
  for (const o of [early, late, unpaid]) await approve(o);
  const row0 = await adminRow("awaiting_payment", unpaid.code);
  assert.equal(row0.dueAt, new Date(DUE_VN).toISOString());
  assert.equal(new Date(DUE_VN + 7 * HOUR).toISOString().slice(11, 16), "23:59");
  assert.equal(vnDay(DUE_VN), vnDay(Date.parse(fee.deadline)));
  assert.equal(row0.overdue, false); assert.equal(row0.latePaid, false);
  // just before the end of the deadline day: not overdue
  setClock(DUE_VN - 1000);
  assert.equal((await adminRow("awaiting_payment", unpaid.code)).overdue, false);
  assert.equal((await confirm(early)).json.order.latePaid, false);
  // after the deadline day
  setClock(DUE_VN + HOUR);
  const od = await adminRow("overdue", unpaid.code);
  assert.ok(od, "an approved unpaid order past its due moment is listed under overdue");
  assert.equal(od.overdue, true); assert.equal(od.stage, "awaiting_payment");
  const odCodes = (await call("GET", "/api/admin/orders?stage=overdue", null, adminH)).json.orders.map((x) => x.code);
  assert.ok(odCodes.includes(unpaid.code) && odCodes.includes(late.code));
  assert.ok(!odCodes.includes(early.code), "a paid order is not overdue");
  assert.ok(!odCodes.includes(unapproved.code), "an order the OC has not approved is not overdue");
  const lateOut = await confirm(late);
  assert.equal(lateOut.json.order.latePaid, true); assert.equal(lateOut.json.order.overdue, false);
  assert.equal((await adminRow("in_review", unapproved.code)).overdue, false);
  assert.equal((await call("GET", "/api/admin/orders?stage=nonsense", null, adminH)).status, 400);
  setClock(T0);
});

test("IDG dueAt is reviewed_at plus the configured days; null until approved", async () => {
  setClock(T0);
  const a = await idg(), b = await idg();
  assert.equal((await adminRow("in_review", a.code)).dueAt, null);
  assert.equal((await adminRow("in_review", a.code)).overdue, false);
  await approve(a);
  const due = T0 + IDG_DAYS * DAY;
  assert.equal((await adminRow("awaiting_payment", a.code)).dueAt, new Date(due).toISOString());
  setClock(due - HOUR);
  assert.equal((await adminRow("awaiting_payment", a.code)).overdue, false);
  setClock(due + HOUR);
  const od = await adminRow("overdue", a.code);
  assert.ok(od); assert.equal(od.overdue, true);
  assert.equal(await adminRow("overdue", b.code), undefined, "unapproved IDG order is not overdue");
  const r = await confirm(a, { reference: "late transfer" });
  assert.equal(r.json.order.latePaid, true); assert.equal(r.json.order.overdue, false);
  setClock(T0);
});

test("pure helpers: no matching round or deadline gives null, a fake clock decides overdue and latePaid", () => {
  const site = {
    rounds: [{ id: "r1", from: "2030-01-01", to: "2030-01-02" }],
    feeDeadlines: { rounds: [{ roundIds: ["r1"], deadline: "2030-01-10T23:59:00+07:00" }] },
    dayStart: (d) => Date.parse(`${d}T00:00:00+07:00`), dayEnd: (d) => Date.parse(`${d}T23:59:59.999+07:00`)
  };
  const t = Date.parse("2030-01-01T10:00:00+07:00");
  const pkg = { delegateType: "vn", rounds: ["r1"] }, other = { delegateType: "vn", rounds: ["zzz"] };
  const due = Date.parse("2030-01-10T23:59:59.999+07:00");
  const o = { kind: "registration", created_at: t, reviewed_at: t, status: "PENDING", paid_at: null };
  assert.equal(dueAtFor(o, pkg, { site, idgDays: 7 }), due);
  assert.equal(dueAtFor(o, other, { site, idgDays: 7 }), null, "package not offered by a round");
  assert.equal(dueAtFor({ ...o, created_at: t - 30 * DAY }, pkg, { site, idgDays: 7 }), null, "created outside every round window");
  assert.equal(dueAtFor(o, pkg, { site: { ...site, feeDeadlines: { rounds: [] } }, idgDays: 7 }), null, "round without a fee deadline");
  assert.equal(dueAtFor({ ...o, kind: "merch" }, pkg, { site, idgDays: 7 }), null);
  assert.equal(dueAtFor(o, null, { site, idgDays: 7 }), null);
  assert.equal(endOfVietnamDay("2030-01-10T23:59:00+07:00", site), due);
  assert.equal(endOfVietnamDay("2030-01-10", site), due);
  assert.equal(endOfVietnamDay("garbage", site), null);
  assert.deepEqual(paidState(o, due, due), { overdue: false, latePaid: false });
  assert.deepEqual(paidState(o, due, due + 1), { overdue: true, latePaid: false });
  assert.deepEqual(paidState({ ...o, reviewed_at: null }, due, due + 1), { overdue: false, latePaid: false });
  assert.deepEqual(paidState(o, null, due + 1), { overdue: false, latePaid: false });
  assert.deepEqual(paidState({ ...o, status: "PAID", paid_at: due + 1 }, due, due + 5), { overdue: false, latePaid: true });
  assert.deepEqual(paidState({ ...o, status: "PAID", paid_at: due }, due, due + 5), { overdue: false, latePaid: false });
  const idgPkg = { delegateType: "idg", rounds: ["idg"] };
  assert.equal(dueAtFor({ ...o, reviewed_at: t }, idgPkg, { site, idgDays: 3 }), t + 3 * DAY);
  assert.equal(dueAtFor({ ...o, reviewed_at: null }, idgPkg, { site, idgDays: 3 }), null);
  assert.equal(dueAtFor({ ...o, reviewed_at: t }, idgPkg, { site, idgDays: NaN }), t + 7 * DAY, "default is 7 days");
});

test("CSV: paidMethod, dueAt, overdue, latePaid are appended after the existing columns", async () => {
  setClock(T0);
  const o = await vn(); await approve(o);
  await confirm(o, { reference: "csv-ref" });
  const p = await vn(); await approve(p);
  const l = await vn(); await approve(l);
  setClock(DUE_VN + HOUR);
  await confirm(l);
  for (const q of ["", "?full=1"]) {
    const csv = (await call("GET", `/api/admin/orders/export.csv${q}`, null, adminH)).text.replace(/^﻿/, "").split("\r\n");
    const head = csv[0].split(",");
    assert.deepEqual(head.slice(-4), ["paidMethod", "dueAt", "overdue", "latePaid"]);
    assert.equal(head[0], "order_code"); assert.ok(head.includes("member_no"));
    const rowO = csv.find((l) => l.startsWith(o.code)).split(","), rowP = csv.find((l) => l.startsWith(p.code)).split(",");
    const rowL = csv.find((l2) => l2.startsWith(l.code)).split(",");
    assert.deepEqual(rowO.slice(-4), ["manual", new Date(DUE_VN).toISOString(), "false", "false"]);
    assert.deepEqual(rowL.slice(-4), ["manual", new Date(DUE_VN).toISOString(), "false", "true"]);
    assert.deepEqual(rowP.slice(-4), ["", new Date(DUE_VN).toISOString(), "true", "false"]);
  }
  const only = (await call("GET", "/api/admin/orders/export.csv?stage=overdue", null, adminH)).text;
  assert.ok(only.includes(p.code) && !only.includes(o.code));
  setClock(T0);
});

test("no public or delegate answer carries dueAt, overdue, latePaid or the paid method", async () => {
  setClock(T0);
  const o = await vn(); await approve(o);
  await confirm(o, { reference: "secret-ref", note: "secret-note" });
  const KEYS = /dueAt|overdue|latePaid|paidMethod|paidReference|paidNote|secret-ref|secret-note/;
  const created = await vn();
  const answers = [
    await call("GET", "/api/registration/config", null, { "x-region": "vn" }),
    await call("GET", `/api/orders/${o.code}?email=${o.email}`),
    await call("GET", `/api/orders/${o.code}/status`, null, { "X-Order-Token": o.token }),
    await call("POST", "/api/orders/lookup", { code: o.code, email: o.email }),
    await call("POST", "/api/orders/lookup", { orders: [{ code: o.code, token: o.token }] }, { "x-region": "vn" }),
    await call("GET", `/api/orders/${o.code}/payment`, null, { "X-Order-Token": o.token }),
    await call("POST", "/api/orders", { kind: "registration", customer: { name: "Leak Check", email: "pd-leak@example.org" }, registration: { package: "early", entity: "Hanoi", role: "Member" } }, { "x-region": "vn" })
  ];
  for (const a of answers) assert.doesNotMatch(a.text, KEYS, a.text.slice(0, 120));
  assert.ok(created.code);
  // the admin endpoints do carry them
  assert.match((await call("GET", "/api/admin/orders?stage=paid", null, adminH)).text, /paidMethod/);
});

test("finance-summary: counts and VND sums only, admin only, no-store, no personal data", async () => {
  const f = await boot();
  setClock(T0);
  const call2 = (m, p, b, h) => callOn(f.base, m, p, b, h);
  try {
    assert.equal((await call2("GET", "/api/admin/finance-summary")).status, 401);
    assert.equal((await call2("GET", "/api/admin/finance-summary", null, { Authorization: "Bearer wrong" })).status, 401);
    const empty = await call2("GET", "/api/admin/finance-summary", null, adminH);
    assert.equal(empty.status, 200, empty.text);
    assert.equal(empty.headers.get("cache-control"), "no-store");
    assert.deepEqual(empty.json.orders, { total: 0, byStage: {}, paid: { pay2s: 0, manual: 0, unknown: 0 }, overdue: 0, latePaid: 0, cancelled: 0, cancelRequests: { pending: 0, approved: 0, declined: 0 } });

    const m1 = await vnOn(f.base), m2 = await idgOn(f.base), p1 = await vnOn(f.base), od = await vnOn(f.base), inRev = await vnOn(f.base), cx = await vnOn(f.base);
    for (const o of [m1, m2, od, cx]) await approve(o, f.base);
    await confirm(m1, {}, f.base); await confirm(m2, {}, f.base);
    await armPayment(f.app.db, p1.code, { provider: "sepay", memo: "PTESTMEMO" + p1.code.slice(-8) });
    await f.app.svc.applyPayment("sepay", { txnId: `T-${p1.code}`, amount: p1.amount, content: p1.code });
    // the Vietnam order is overdue after its deadline; the IDG order is paid, so only `od` counts
    setClock(DUE_VN + HOUR);
    const adj = (code, body) => call2("POST", `/api/admin/orders/${code}/adjustments`, body, adminH);
    const fine1 = await adj(m1.code, { kind: "late_fine", amount: 11111, reason: "late" });
    const fine2 = await adj(m2.code, { kind: "late_fine", amount: 2222, reason: "late" });
    const fine3 = await adj(od.code, { kind: "late_fine", amount: 333, reason: "late" });
    const canc = await adj(cx.code, { kind: "cancellation", amount: 4444, reason: "cancelled", releaseSlot: false });
    for (const r of [fine1, fine2, fine3, canc]) assert.equal(r.status, 201, r.text);
    for (const r of [fine1, fine2]) assert.equal((await call2("PATCH", `/api/admin/adjustments/${r.json.adjustment.id}`, { status: "collected" }, adminH)).status, 200);
    assert.equal((await call2("PATCH", `/api/admin/adjustments/${canc.json.adjustment.id}`, { status: "refunded" }, adminH)).status, 200);

    const r = await call2("GET", "/api/admin/finance-summary", null, adminH);
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.ok, true);
    assert.equal(r.json.orders.total, 6);
    assert.deepEqual(r.json.orders.paid, { pay2s: 0, manual: 2, unknown: 1 });
    assert.equal(r.json.orders.byStage.paid, 3);
    assert.equal(r.json.orders.byStage.in_review, 1);
    assert.equal(r.json.orders.byStage.awaiting_payment, 2);
    assert.equal(r.json.orders.overdue, 2, "od and cx are approved, unpaid and past the deadline");
    assert.equal(r.json.orders.latePaid, 0, "paid before the deadline");
    assert.equal(r.json.orders.cancelled, 1);
    assert.deepEqual(r.json.adjustments.byKind, { late_fine: { collected: 2, recorded: 1 }, cancellation: { refunded: 1 } });
    assert.equal(r.json.adjustments.lateFinesCollectedVnd, 11111 + 2222);
    assert.equal(r.json.adjustments.refundedVnd, 4444);
    for (const o of [m1, m2, p1, od, inRev, cx]) assert.ok(!r.text.includes(o.code) && !r.text.includes(o.email));
    assert.doesNotMatch(r.text, /@|Paid Test|Intl Paid/);
  } finally {
    setClock(T0);
    f.app.server.close();
  }
});
