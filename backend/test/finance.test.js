import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { SITE } from "../src/catalog.js";
import { openDbForTest, closeTestDbs } from "./helpers.js";

const ADMIN = "fin-test-token";
const SECRET = "fin-session-secret-0123456789abcdef";
const adminH = { Authorization: `Bearer ${ADMIN}` };
const T0 = Date.parse("2026-12-19T05:00:00Z");

async function call(base, method, path, body, headers = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* non-json */ }
  return { status: res.status, json, text };
}

test.after(closeTestDbs);

test("financeTotals: paid, awaiting, cancelled with pending/done refund, fines, fees, package_diff, and non-refund exclusions match Q9 exactly", async () => {
  const app = createApp({
    db: await openDbForTest(),
    now: () => T0,
    mailer: async () => ({ id: "m" }),
    env: { NODE_ENV: "test", ADMIN_TOKEN: ADMIN, ADMIN_SESSION_SECRET: SECRET, SITE_URL: "https://ilead.test" }
  });
  await new Promise((r) => app.server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  let seq = 0;
  const reg = async (pkg = "early") => {
    seq += 1;
    const r = await call(base, "POST", "/api/orders", {
      kind: "registration",
      customer: { name: `Fin ${seq}`, email: `fin${seq}@example.org`, phone: "0900000001" },
      registration: { package: pkg, entity: "Hanoi", role: "Member", id_number: `FIN${String(seq).padStart(9, "0")}` }
    });
    assert.equal(r.status, 200, r.text);
    return { code: r.json.order.code, amount: r.json.order.amount };
  };
  const approve = async (o) => assert.equal((await call(base, "POST", `/api/admin/orders/${o.code}/approve`, {}, adminH)).status, 200);
  const confirm = async (o) => assert.equal((await call(base, "POST", `/api/admin/orders/${o.code}/confirm`, {}, adminH)).status, 200);
  const addAdj = async (code, body) => {
    const r = await call(base, "POST", `/api/admin/orders/${code}/adjustments`, body, adminH);
    assert.equal(r.status, 201, r.text);
    return r.json.adjustment.id;
  };
  const patchAdj = async (id, body) => assert.equal((await call(base, "PATCH", `/api/admin/adjustments/${id}`, body, adminH)).status, 200);

  try {
    // 1. PAID registration
    const rPaid = await reg("early");
    await approve(rPaid); await confirm(rPaid);

    // 2. AWAITING_PAYMENT registration (counted in expectedVnd)
    const rAwait = await reg("full");
    await approve(rAwait);

    // 3. IN_REVIEW registration (not in collectedVnd or expectedVnd)
    await reg("early");

    // 4. PAID -> CANCELLED with pending refund (Q-D: stays in collectedVnd, refund in refundOwedVnd)
    const rCancelPending = await reg("early");
    await approve(rCancelPending); await confirm(rCancelPending);
    const c1 = await call(base, "POST", `/api/admin/orders/${rCancelPending.code}/cancel`, {
      reason: "withdrew before cutoff",
      refundAmount: rCancelPending.amount
    }, adminH);
    assert.equal(c1.status, 200, c1.text);

    // 5. PAID -> CANCELLED with done refund (in collectedVnd and refundedVnd; net subtracts refunded)
    const rCancelDone = await reg("early");
    await approve(rCancelDone); await confirm(rCancelDone);
    const c2 = await call(base, "POST", `/api/admin/orders/${rCancelDone.code}/cancel`, {
      reason: "withdrew half fee",
      refundAmount: 500000
    }, adminH);
    assert.equal(c2.status, 200, c2.text);
    const c2Adj = await call(base, "GET", `/api/admin/orders/${rCancelDone.code}/adjustments`, null, adminH);
    assert.equal(c2Adj.status, 200, c2Adj.text);
    const refundDoneRow = c2Adj.json.adjustments.find((a) => a.kind === "refund");
    assert.ok(refundDoneRow);
    await patchAdj(refundDoneRow.id, { status: "done", reference: "REF-1" });

    // 6. Extras: late_fine (done + pending), cancellation_fee (done + pending), package_diff (done + pending)
    const lfDone = await addAdj(rPaid.code, { kind: "late_fine", amount: 100000, reason: "late 1" });
    await patchAdj(lfDone, { status: "done", reference: "LF-1" });
    await addAdj(rPaid.code, { kind: "late_fine", amount: 50000, reason: "late 2" });

    const cfDone = await addAdj(rAwait.code, { kind: "cancellation_fee", amount: 200000, reason: "done fee" });
    await patchAdj(cfDone, { status: "done", reference: "FEE-1" });
    await addAdj(rPaid.code, { kind: "cancellation_fee", amount: 75000, reason: "pending fee" });

    const pdDone = await addAdj(rPaid.code, { kind: "package_diff", amount: 300000, reason: "upgrade paid" });
    await patchAdj(pdDone, { status: "done", reference: "UP-1" });
    await addAdj(rPaid.code, { kind: "package_diff", amount: 120000, reason: "upgrade pending" });

    // 7. Non-refund / non-extras / waived / voided rows must NOT pollute totals
    const otherOut = await addAdj(rPaid.code, { kind: "other", direction: "out", amount: 99999, reason: "misc out" });
    await patchAdj(otherOut, { status: "done" });
    const otherIn = await addAdj(rPaid.code, { kind: "other", direction: "in", amount: 88888, reason: "misc in" });
    await patchAdj(otherIn, { status: "done" });
    const waivedFine = await addAdj(rPaid.code, { kind: "late_fine", amount: 44444, reason: "waived" });
    await patchAdj(waivedFine, { status: "waived" });
    const voidedRefund = await addAdj(rPaid.code, { kind: "refund", amount: 33333, reason: "voided" });
    assert.equal((await call(base, "POST", `/api/admin/adjustments/${voidedRefund}/void`, { reason: "mistake" }, adminH)).status, 200);

    const collectedVnd = rPaid.amount + rCancelPending.amount + rCancelDone.amount;
    const expectedVnd = rAwait.amount;
    const refundOwedVnd = rCancelPending.amount;
    const refundedVnd = 500000;
    const lateFinesCollectedVnd = 100000;
    const lateFinesOwedVnd = 50000;
    const cancellationFeesCollectedVnd = 200000;
    const cancellationFeesOwedVnd = 75000;
    const extrasCollectedVnd = lateFinesCollectedVnd + cancellationFeesCollectedVnd + 300000;
    const extrasOwedVnd = lateFinesOwedVnd + cancellationFeesOwedVnd + 120000;
    const netVnd = collectedVnd - refundedVnd + extrasCollectedVnd;

    const expectedMoney = {
      collectedVnd, expectedVnd, refundOwedVnd, refundedVnd,
      extrasCollectedVnd, extrasOwedVnd,
      lateFinesCollectedVnd, lateFinesOwedVnd,
      cancellationFeesCollectedVnd, cancellationFeesOwedVnd,
      netVnd
    };

    const fin = await call(base, "GET", "/api/admin/finance-summary", null, adminH);
    assert.equal(fin.status, 200, fin.text);
    assert.deepEqual(fin.json.money, expectedMoney);
    assert.equal(fin.json.adjustments.refundedVnd, refundedVnd);
    assert.equal(fin.json.adjustments.lateFinesCollectedVnd, lateFinesCollectedVnd);
    assert.equal(fin.json.adjustments.cancellationFeesCollectedVnd, cancellationFeesCollectedVnd);

    const dash = await call(base, "GET", "/api/admin/dashboard", null, adminH);
    assert.equal(dash.status, 200, dash.text);
    assert.deepEqual(dash.json.money, { ...expectedMoney, paidVnd: collectedVnd, overdueVnd: 0 });

    // Create a Dele account (no payments.manage) -> dashboard must omit money, finance-summary is 403
    const acc = await call(base, "POST", "/api/admin/users", {
      name: "Dele", email: "dele-fin@example.org", password: "Password1234!", role: "dele"
    }, adminH);
    assert.equal(acc.status, 201, acc.text);
    const login = await call(base, "POST", "/api/admin/login", { email: "dele-fin@example.org", password: "Password1234!" });
    assert.equal(login.status, 200, login.text);
    const deleH = { Authorization: `Bearer ${login.json.token}` };

    const dashDele = await call(base, "GET", "/api/admin/dashboard", null, deleH);
    assert.equal(dashDele.status, 200, dashDele.text);
    assert.equal(dashDele.json.money, undefined);

    const finDele = await call(base, "GET", "/api/admin/finance-summary", null, deleH);
    assert.equal(finDele.status, 403);
    assert.ok(SITE.packages.length > 0);
  } finally {
    app.server.close();
  }
});
