import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { SITE } from "../src/catalog.js";
import { openDbForTest, closeTestDbs } from "./helpers.js";

SITE.roundsNowOverride = "2026-12-17T10:00:00+07:00";
const NOW = Date.parse("2026-12-17T10:00:00+07:00");
const clock = NOW;
const ADMIN = "admin-token-for-tests";
const sent = [];
let app, base;

before(async () => {
  app = createApp({
    env: { NODE_ENV: "test", PAYMENT_PROVIDER: "mock", PAYMENT_MODE: "manual", BANK_ACCOUNT_NO: "0000000000", BANK_ACCOUNT_NAME: "TEST ACCOUNT",
      ADMIN_TOKEN: ADMIN, ORDER_RATE_LIMIT: "1000", LOOKUP_RATE_LIMIT: "1000", ADMIN_RATE_LIMIT: "1000", AUTH_IP_RATE_LIMIT: "1000" },
    db: await openDbForTest(), mailer: { async send(m) { sent.push(m); } }, now: () => clock, roundsNow: () => NOW
  });
  await new Promise((r) => app.server.listen(0, r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(async () => { app.server.close(); await closeTestDbs(); });

const call = async (path, body = {}, admin = false) => {
  const response = await fetch(base + path, {
    method: "POST", headers: { "Content-Type": "application/json", "x-region": "intl", ...(admin ? { Authorization: `Bearer ${ADMIN}` } : {}) },
    body: JSON.stringify(body)
  });
  const text = await response.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: response.status, json, text };
};

test("removed delegate cancellation routes and admin decision route are unavailable", async () => {
  for (const path of ["/api/orders/ILDNOPE0000/cancel", "/api/orders/ILDNOPE0000/cancel-request"]) {
    assert.equal((await call(path)).status, 404, path);
  }
  assert.equal((await call("/api/admin/orders/ILDNOPE0000/cancel-request/decide", {}, true)).status, 404);
});

test("admin cancellation requires a reason, logs the transition, and sends no mail", async () => {
  const placed = await call("/api/orders", {
    kind: "registration", paymentMethod: "bank", customer: { name: "Cancel Test", email: "cancel@example.org" },
    registration: { package: "idg", nation: "Laos" }
  });
  assert.equal(placed.status, 200, placed.text);
  const code = placed.json.order.code;
  const path = `/api/admin/orders/${code}/cancel`;
  assert.equal((await call(path, {}, true)).status, 400);
  const beforeMail = sent.length;
  const cancelled = await call(path, { reason: "Withdrew", by: "OC" }, true);
  assert.equal(cancelled.status, 200, cancelled.text);
  assert.equal(cancelled.json.order.status, "CANCELLED");
  assert.equal(sent.length, beforeMail);
  const log = await app.db.query("SELECT from_status, to_status, note FROM registration_status_log WHERE registration_code=$1 ORDER BY id", [code]);
  assert.deepEqual(log.rows.at(-1), { from_status: "IN_REVIEW", to_status: "CANCELLED", note: "Withdrew" });
  const again = await call(path, { reason: "Again" }, true);
  assert.equal(again.status, 409);
  assert.equal(again.json.code, "wrong_state");
});

test("the removed cancel-request state is gone from the admin stages, the counts and the finance summary", async () => {
  const get = async (path) => { const r = await fetch(base + path, { headers: { Authorization: `Bearer ${ADMIN}`, "x-region": "intl" } }); const text = await r.text(); return { status: r.status, text, json: JSON.parse(text) }; };
  assert.equal((await get("/api/admin/orders?stage=cancel_requested")).status, 400);
  assert.equal((await get("/api/admin/orders?stage=cancelled")).status, 200);
  const counts = (await get("/api/admin/counts")).json.counts;
  for (const k of ["cancelRequests", "cancelRequested", "cancelRequestsPending", "proofSubmitted"]) assert.equal(counts[k], undefined, k);
  const fin = await get("/api/admin/finance-summary");
  assert.equal(fin.status, 200, fin.text);
  assert.doesNotMatch(fin.text, /cancelRequest|cancel_request/);
  assert.equal((await fetch(base + "/api/admin/counts")).status, 401);
});

test("a guest never sees why a registration was cancelled, who cancelled it, or any amount of a fee", async () => {
  const placed = await call("/api/orders", {
    kind: "registration", paymentMethod: "bank", customer: { name: "Quiet Cancel", email: "quiet-cancel@example.org" },
    registration: { package: "idg", nation: "Laos" }
  });
  assert.equal(placed.status, 200, placed.text);
  const code = placed.json.order.code;
  assert.equal((await call(`/api/admin/orders/${code}/cancel`, { reason: "Secret internal reason", by: "OC Secret" }, true)).status, 200);
  const status = await fetch(`${base}/api/orders/${code}/status`, { headers: { "X-Order-Token": placed.json.pollToken, "x-region": "intl" } });
  const text = await status.text();
  assert.equal(status.status, 200, text);
  const body = JSON.parse(text), o = body.order ?? body;
  assert.equal(o.status, "CANCELLED");
  assert.equal(o.review.state, "cancelled");
  assert.doesNotMatch(text, /Secret internal reason|OC Secret|cancelledBy|cancel_reason|lateFine|refund/i);
  const lookup = await call("/api/orders/lookup", { orders: [{ code, token: placed.json.pollToken }] });
  assert.equal(lookup.status, 200, lookup.text);
  assert.equal(lookup.json.orders[0].state, "cancelled");
  assert.doesNotMatch(lookup.text, /Secret internal reason|OC Secret|cancelledBy/);
});

test("admin cancel: 401 without the admin token, 404 for an unknown code, 400 for a bad body, 409 for a wrong state", async () => {
  const raw = (path, body, headers = {}) => fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body });
  const AUTH = { Authorization: `Bearer ${ADMIN}` };
  assert.equal((await raw("/api/admin/orders/ILDNOPE0000/cancel", JSON.stringify({ reason: "r" }))).status, 401);
  assert.equal((await raw("/api/admin/orders/ILDNOPE0000/cancel", JSON.stringify({ reason: "r" }), { Authorization: "Bearer wrong" })).status, 401);
  assert.equal((await call("/api/admin/orders/ILDNOPE0000/cancel", { reason: "r" }, true)).status, 404);
  const placed = await call("/api/orders", {
    kind: "registration", paymentMethod: "bank", customer: { name: "Bad Body", email: "bad-body@example.org" }, registration: { package: "idg", nation: "Laos" }
  });
  const path = `/api/admin/orders/${placed.json.order.code}/cancel`;
  for (const body of [{}, { reason: "" }, { reason: "   " }, { reason: 5 }, { reason: ["x"] }]) assert.equal((await call(path, body, true)).status, 400, JSON.stringify(body));
  assert.equal((await raw(path, "not json", AUTH)).status, 400);
  assert.equal((await raw(path, JSON.stringify({ reason: "r" }), { ...AUTH, "Content-Type": "text/plain" })).status >= 400, true);
  const row = (await app.db.query("SELECT status FROM registrations WHERE code=$1", [placed.json.order.code])).rows[0];
  assert.equal(row.status, "IN_REVIEW", "a refused cancel changes nothing");
  assert.equal((await call(`/api/admin/orders/${placed.json.order.code}/reject`, {}, true)).status, 200);
  const wrong = await call(path, { reason: "r" }, true);
  assert.equal(wrong.status, 409); assert.equal(wrong.json.code, "wrong_state");
  assert.equal((await call(`/api/admin/orders/${placed.json.order.code}/confirm`, { by: "t" }, true)).status, 409);
});

test("guest writes are rate limited per client on the remaining public write routes", async () => {
  const limited = createApp({
    env: { NODE_ENV: "test", PAYMENT_PROVIDER: "mock", ADMIN_TOKEN: ADMIN, ORDER_RATE_LIMIT: "2", LOOKUP_RATE_LIMIT: "1000", ADMIN_RATE_LIMIT: "1000" },
    db: await openDbForTest(), mailer: { async send() {} }, now: () => clock, roundsNow: () => NOW
  });
  await new Promise((r) => limited.server.listen(0, r));
  try {
    const url = `http://127.0.0.1:${limited.server.address().port}/api/orders`;
    const post = (n) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json", "x-region": "intl" },
      body: JSON.stringify({ kind: "registration", paymentMethod: "bank", customer: { name: `Rate ${n}`, email: `rate${n}@example.org` }, registration: { package: "idg", nation: "Laos" } }) });
    const statuses = [];
    for (let i = 0; i < 5; i++) statuses.push((await post(i)).status);
    assert.deepEqual(statuses.slice(0, 2), [200, 200]);
    assert.ok(statuses.slice(2).every((s) => s === 429), statuses.join(","));
  } finally { limited.server.close(); }
});
