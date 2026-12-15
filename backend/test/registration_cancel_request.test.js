import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { createMailer } from "../src/mail.js";
import { SITE } from "../src/catalog.js";
import { openDbForTest, closeTestDbs } from "./helpers.js";

/* Cancellation request: the delegate asks, the OC decides. Nothing here cancels a registration or touches money. */
const NOW = Date.parse("2026-12-12T10:00:00+07:00");
SITE.roundsNowOverride = "2026-12-12T10:00:00+07:00";
const ADMIN = "cancel-request-admin-token-for-tests";
const adminH = { Authorization: `Bearer ${ADMIN}` };
let app, base, mailer, clock = NOW, n = 0;

before(async () => {
  mailer = createMailer();
  app = createApp({
    env: { NODE_ENV: "test", ADMIN_TOKEN: ADMIN, ORDER_RATE_LIMIT: "1000", LOOKUP_RATE_LIMIT: "1000", ADMIN_RATE_LIMIT: "1000", CANCEL_REQUEST_RATE_LIMIT: "1000" },
    db: await openDbForTest(), mailer, now: () => clock, roundsNow: () => NOW
  });
  await new Promise((r) => app.server.listen(0, r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(async () => { app.server.close(); await closeTestDbs(); });

const call = async (method, path, body, headers = {}, b = base) => {
  const r = await fetch(b + path, { method, headers: { "Content-Type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, json, text, headers: r.headers };
};
const vn = async () => {
  const r = await call("POST", "/api/orders", {
    kind: "registration", customer: { name: `Cancel Test ${++n}`, email: `cr${n}@example.org`, phone: "0900000000" },
    registration: { package: "early", entity: "Hanoi", role: "Member" }
  }, { "x-region": "vn" });
  assert.equal(r.status, 200, r.text);
  return { code: r.json.order.code, token: r.json.pollToken, email: `cr${n}@example.org` };
};
const idg = async () => {
  const r = await call("POST", "/api/orders", {
    kind: "registration", customer: { name: `Intl Cancel ${++n}`, email: `cri${n}@example.org` }, registration: { package: "idg", nation: "Laos" }
  }, { "x-region": "intl" });
  assert.equal(r.status, 200, r.text);
  return { code: r.json.order.code, token: r.json.pollToken };
};
const merch = async () => {
  const r = await call("POST", "/api/merch/orders", { kind: "merch", customer: { name: "Merch Buyer", email: `crm${++n}@example.org` }, items: [{ id: "keychain", qty: 1 }] }, { "x-region": "vn" });
  assert.equal(r.status, 200, r.text);
  return { code: r.json.order.code, token: r.json.pollToken };
};
const ask = (o, body = { reason: "I cannot travel any more" }, headers = {}) =>
  call("POST", `/api/orders/${o.code}/cancel-request`, body, { "X-Order-Token": o.token, "x-region": "vn", ...headers });
const decide = (o, body, headers = adminH) => call("POST", `/api/admin/orders/${o.code}/cancel-request/decide`, body, headers);
const status = async (o) => (await call("GET", `/api/orders/${o.code}/status`, null, { "X-Order-Token": o.token })).json.order;

test("request: 201 with the time, stored, pending; the OC is notified through the hook with the registration code only", async () => {
  const o = await vn();
  const before = mailer.notices.length, sentBefore = mailer.sent.length;
  const r = await ask(o, { reason: "  Exams clash with the event  " });
  assert.equal(r.status, 201, r.text);
  assert.equal(r.json.ok, true);
  assert.equal(r.json.cancelRequestedAt, new Date(NOW).toISOString());
  assert.equal(r.headers.get("cache-control"), "no-store");
  assert.deepEqual(Object.keys(r.json).sort(), ["cancelRequestedAt", "ok"]);
  const row = (await app.db.query("SELECT cancel_request_reason, cancel_request_decision FROM registrations WHERE code=$1", [o.code])).rows[0];
  assert.equal(row.cancel_request_reason, "Exams clash with the event");
  assert.equal(row.cancel_request_decision, null);
  assert.equal(mailer.notices.length, before + 1);
  assert.equal(mailer.notices.at(-1), `[notify-oc] event=cancel_requested registration=${o.code}`);
  assert.doesNotMatch(mailer.notices.at(-1), /Exams|@|Cancel Test/);
  assert.equal(mailer.sent.length, sentBefore, "no e-mail is sent while mail is off");
});

test("request: status codes and validation", async () => {
  const o = await vn();
  assert.equal((await ask(o, { reason: "" })).status, 400);
  assert.equal((await ask(o, { reason: "   " })).status, 400);
  assert.equal((await ask(o, {})).status, 400);
  assert.equal((await ask(o, { reason: 5 })).status, 400);
  assert.equal((await ask(o, { reason: "x".repeat(501) })).status, 400);
  assert.equal((await ask(o, { reason: "ok", extra: 1 })).status, 400);
  assert.equal((await ask(o, [])).status, 400);
  assert.equal((await ask(o, { reason: "x".repeat(500) })).status, 201); // the longest allowed reason
  const again = await ask(o);
  assert.equal(again.status, 409); assert.equal(again.json.code, "already_requested");
  const m = await merch();
  const nr = await ask(m);
  assert.equal(nr.status, 404); assert.equal(nr.json.code, "not_found");
});

test("request: needs the registration token (wrong, missing, another registration's) and a JSON body; unknown code is 404", async () => {
  const a = await vn(), b = await vn();
  assert.equal((await ask(a, undefined, { "X-Order-Token": b.token })).status, 404);
  assert.equal((await ask({ code: a.code, token: "0".repeat(64) })).status, 404);
  assert.equal((await ask({ code: a.code, token: "short" })).status, 404);
  assert.equal((await call("POST", `/api/orders/${a.code}/cancel-request`, { reason: "x" }, { "x-region": "vn" })).status, 404);
  assert.equal((await ask({ code: "NOSUCH1", token: a.token })).status, 404);
  const r = await fetch(`${base}/api/orders/${a.code}/cancel-request`, { method: "POST", headers: { "Content-Type": "text/plain", "X-Order-Token": a.token, "x-region": "vn" }, body: "x" });
  assert.equal(r.status, 415);
  // the registration is still untouched
  assert.equal((await status(a)).cancel.state, "none");
});

test("request: audience is checked (VN registration from an intl caller and the reverse are 403)", async () => {
  const v = await vn(), g = await idg();
  const wrong = await ask(v, undefined, { "x-region": "intl" });
  assert.equal(wrong.status, 403); assert.equal(wrong.json.code, "region_mismatch");
  const wrong2 = await ask(g, undefined, { "x-region": "vn" });
  assert.equal(wrong2.status, 403);
  assert.equal((await status(v)).cancel.state, "none");
  assert.equal((await status(g)).cancel.state, "none");
  assert.equal((await ask(g, undefined, { "x-region": "intl" })).status, 201);
  const noRegion = await call("POST", `/api/orders/${v.code}/cancel-request`, { reason: "x" }, { "X-Order-Token": v.token, "x-no-region": "1" });
  assert.equal(noRegion.status, 403); assert.equal(noRegion.json.code, "region_required");
});

test("request: allowed at every stage, even paid; refused once the OC recorded the cancellation", async () => {
  const inReview = await vn();
  assert.equal((await ask(inReview)).status, 201);
  const paid = await vn();
  assert.equal((await call("POST", `/api/admin/orders/${paid.code}/approve`, {}, adminH)).status, 200);
  assert.equal((await call("POST", `/api/admin/orders/${paid.code}/confirm`, {}, adminH)).status, 200);
  assert.equal((await ask(paid)).status, 201);
  assert.equal((await status(paid)).status, "PAID"); // the request does not change the registration
  const cx = await vn();
  assert.equal((await call("POST", `/api/admin/orders/${cx.code}/adjustments`, { kind: "cancellation", amount: 0, reason: "Recorded by the OC" }, adminH)).status, 201);
  const r = await ask(cx);
  assert.equal(r.status, 409); assert.equal(r.json.code, "already_cancelled");
});

test("rate limit: guest writes are limited per client", async () => {
  const lim = createApp({
    env: { NODE_ENV: "test", ADMIN_TOKEN: ADMIN, ORDER_RATE_LIMIT: "1000", CANCEL_REQUEST_RATE_LIMIT: "2" },
    db: await openDbForTest(), mailer: createMailer(), now: () => NOW, roundsNow: () => NOW
  });
  await new Promise((r) => lim.server.listen(0, r));
  try {
    const b = `http://127.0.0.1:${lim.server.address().port}`;
    const r0 = await call("POST", "/api/orders", { kind: "registration", customer: { name: "Rate Limit", email: "rl@example.org", phone: "0900000000" }, registration: { package: "early", entity: "Hanoi", role: "Member" } }, { "x-region": "vn" }, b);
    assert.equal(r0.status, 200, r0.text);
    const go = () => call("POST", `/api/orders/${r0.json.order.code}/cancel-request`, { reason: "x" }, { "X-Order-Token": r0.json.pollToken }, b);
    assert.equal((await go()).status, 201);
    assert.equal((await go()).status, 409);
    const third = await go();
    assert.equal(third.status, 429); assert.equal(third.json.code, "rate_limited");
  } finally { lim.server.close(); }
});

test("decide: approved only records the decision, the registration is not cancelled and the delegate sees no OC note", async () => {
  const o = await vn();
  await ask(o);
  clock = NOW + 60_000;
  const r = await decide(o, { decision: "approved", by: "OC Lan", note: "Internal: refund talk" });
  clock = NOW;
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.order.cancelRequestStatus, "approved");
  assert.equal(r.json.order.cancelRequestDecidedBy, "OC Lan");
  assert.equal(r.json.order.cancelRequestNote, "Internal: refund talk");
  assert.equal(r.json.order.cancelRequestDecidedAt, new Date(NOW + 60_000).toISOString());
  assert.equal(r.json.order.status, "PENDING");
  const row = (await app.db.query("SELECT status, cancelled_at FROM registrations WHERE code=$1", [o.code])).rows[0];
  assert.equal(row.status, "PENDING"); assert.equal(row.cancelled_at, null);
  const s = await status(o);
  assert.deepEqual(s.cancel, { state: "approved", requestedAt: new Date(NOW).toISOString(), decidedAt: new Date(NOW + 60_000).toISOString() });
  // the OC then records the case through the existing adjustments endpoint: only now the registration is cancelled
  assert.equal((await call("POST", `/api/admin/orders/${o.code}/adjustments`, { kind: "cancellation", amount: 0, reason: "Approved request" }, adminH)).status, 201);
  assert.equal((await status(o)).cancel.state, "cancelled");
});

test("decide: declined stores the note; the delegate may ask again and the new request replaces it", async () => {
  const o = await vn();
  await ask(o);
  const d = await decide(o, { decision: "declined", note: "Deadline passed" });
  assert.equal(d.status, 200, d.text);
  assert.equal(d.json.order.cancelRequestStatus, "declined");
  assert.equal(d.json.order.cancelRequestNote, "Deadline passed");
  assert.equal((await status(o)).cancel.state, "declined");
  const again = await ask(o, { reason: "New situation" });
  assert.equal(again.status, 201, again.text);
  assert.equal((await status(o)).cancel.state, "requested");
  const row = (await app.db.query("SELECT cancel_request_reason, cancel_request_decision, cancel_request_note FROM registrations WHERE code=$1", [o.code])).rows[0];
  assert.deepEqual(row, { cancel_request_reason: "New situation", cancel_request_decision: null, cancel_request_note: null });
});

test("decide: 404, 409 no_request, 409 already_decided, 400 for bad bodies, 401 without admin", async () => {
  const o = await vn();
  assert.equal((await decide(o, { decision: "approved" }, {})).status, 401);
  assert.equal((await decide(o, { decision: "approved" }, { Authorization: "Bearer wrong" })).status, 401);
  assert.equal((await call("POST", "/api/admin/orders/NOSUCH1/cancel-request/decide", { decision: "approved" }, adminH)).status, 404);
  const none = await decide(o, { decision: "approved" });
  assert.equal(none.status, 409); assert.equal(none.json.code, "no_request");
  await ask(o);
  assert.equal((await decide(o, {})).status, 400);
  assert.equal((await decide(o, { decision: "maybe" })).status, 400);
  assert.equal((await decide(o, { decision: "approved", other: 1 })).status, 400);
  assert.equal((await decide(o, { decision: "approved", note: "x".repeat(501) })).status, 400);
  assert.equal((await decide(o, { decision: "approved", by: "x".repeat(81) })).status, 400);
  assert.equal((await decide(o, { decision: "approved" })).status, 200);
  const dec = await decide(o, { decision: "declined" });
  assert.equal(dec.status, 409); assert.equal(dec.json.code, "already_decided");
});

test("guest output: only state and moments, never the reason, the OC note, who decided, an amount, a fee or a fine", async () => {
  const o = await vn();
  await ask(o, { reason: "SECRETREASON about my health" });
  await decide(o, { decision: "declined", by: "SECRETOC", note: "SECRETNOTE too late for a refund" });
  const poll = await call("GET", `/api/orders/${o.code}/status`, null, { "X-Order-Token": o.token });
  const lookup = await call("POST", "/api/orders/lookup", { orders: [{ code: o.code, token: o.token }] });
  const single = await call("POST", "/api/orders/lookup", { code: o.code, email: o.email });
  const byCode = await call("GET", `/api/orders/${o.code}?email=${encodeURIComponent(o.email)}`);
  for (const r of [poll, lookup, single, byCode]) {
    assert.equal(r.status, 200, r.text);
    assert.doesNotMatch(r.text, /SECRET|health|too late|cancelRequest|cancel_request/i);
  }
  assert.deepEqual(Object.keys(poll.json.order.cancel).sort(), ["decidedAt", "requestedAt", "state"]);
  assert.equal(lookup.json.orders[0].cancel.state, "declined");
  assert.equal(single.json.order.cancel.state, "declined");
  assert.equal(byCode.json.order.cancel.state, "declined");
  const ask2 = await ask(o);
  assert.doesNotMatch(ask2.text, /SECRET|fee|fine|refund|amount|price/i);
  // the 409 answers say nothing about money either
  const pending = await ask(o);
  assert.doesNotMatch(pending.text, /fee|fine|refund|amount|price|VND|USD/i);
});

test("admin rows and the cancel_requested filter: oldest pending request first, decided ones leave the list", async () => {
  const a = await vn(), b = await vn(), c = await vn(), plain = await vn();
  clock = NOW + 3000; await ask(b);
  clock = NOW + 1000; await ask(a, { reason: "first reason" });
  clock = NOW + 2000; await ask(c);
  clock = NOW;
  await decide(c, { decision: "approved" });
  const r = await call("GET", "/api/admin/orders?stage=cancel_requested", null, adminH);
  assert.equal(r.status, 200, r.text);
  const mine = r.json.orders.filter((x) => [a.code, b.code, c.code, plain.code].includes(x.code));
  assert.deepEqual(mine.map((x) => x.code), [a.code, b.code]);
  assert.equal(mine[0].cancelRequestStatus, "pending");
  assert.equal(mine[0].cancelRequestReason, "first reason");
  assert.equal(mine[0].cancelRequestedAt, new Date(NOW + 1000).toISOString());
  // the same stage is in the CSV export filter
  assert.equal((await fetch(`${base}/api/admin/orders/export.csv?stage=cancel_requested`, { headers: adminH })).status, 200);
  const inReview = (await call("GET", "/api/admin/orders?stage=in_review", null, adminH)).json.orders;
  assert.equal(inReview.find((x) => x.code === plain.code).cancelRequestStatus, null);
  assert.equal(inReview.find((x) => x.code === c.code).cancelRequestStatus, "approved");
  assert.equal((await call("GET", "/api/admin/orders?stage=cancel_requested")).status, 401);
});

test("counts: admin only, numbers only; finance summary shows the request totals", async () => {
  assert.equal((await call("GET", "/api/admin/counts")).status, 401);
  assert.equal((await call("GET", "/api/admin/counts", null, { Authorization: "Bearer wrong" })).status, 401);
  const before = (await call("GET", "/api/admin/counts", null, adminH)).json.counts;
  assert.deepEqual(Object.keys(before).sort(), ["awaitingPayment", "cancelRequested", "inReview", "overdue", "proofSubmitted"]);
  const a = await vn(), b = await vn();
  await call("POST", `/api/admin/orders/${a.code}/approve`, {}, adminH);
  await ask(b);
  const r = await call("GET", "/api/admin/counts", null, adminH);
  assert.equal(r.status, 200, r.text);
  assert.equal(r.headers.get("cache-control"), "no-store");
  assert.equal(r.json.counts.inReview, before.inReview + 1);
  assert.equal(r.json.counts.awaitingPayment, before.awaitingPayment + 1);
  assert.equal(r.json.counts.cancelRequested, before.cancelRequested + 1);
  assert.ok(Object.values(r.json.counts).every((x) => Number.isInteger(x)));
  assert.doesNotMatch(r.text, /@example|"code"/);
  const fin = (await call("GET", "/api/admin/finance-summary", null, adminH)).json;
  assert.ok(fin.orders.cancelRequests.pending >= 1);
});
