import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { createMailer } from "../src/mail.js";
import { SITE } from "../src/catalog.js";
import { openDbForTest, closeTestDbs } from "./helpers.js";

/* OC review step (in_review -> awaiting_payment -> proof_submitted -> paid), the delegate-facing review state and the device order list. */
const NOW = Date.parse("2026-12-12T10:00:00+07:00");
SITE.roundsNowOverride = "2026-12-12T10:00:00+07:00";
const ADMIN = "review-admin-token-for-tests";
const adminH = { Authorization: `Bearer ${ADMIN}` };
let app, base, n = 0;

before(async () => {
  app = createApp({
    env: { NODE_ENV: "test", ADMIN_TOKEN: ADMIN, ORDER_RATE_LIMIT: "1000", LOOKUP_RATE_LIMIT: "1000", ADMIN_RATE_LIMIT: "1000" },
    db: await openDbForTest(), mailer: createMailer(), now: () => NOW, roundsNow: () => NOW
  });
  await new Promise((r) => app.server.listen(0, r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(async () => { app.server.close(); await closeTestDbs(); });

const call = async (method, path, body, headers = {}) => {
  const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, json, text, headers: r.headers };
};
const vn = async (extra = {}) => {
  const r = await call("POST", "/api/orders", {
    kind: "registration", customer: { name: `Reviewer Test ${++n}`, email: `rv${n}@example.org`, phone: "0900000000" },
    registration: { package: "early", entity: "Hanoi", role: "Member", ...extra }
  }, { "x-region": "vn" });
  assert.equal(r.status, 200, r.text);
  return { code: r.json.order.code, token: r.json.pollToken, email: `rv${n}@example.org`, name: `Reviewer Test ${n}` };
};
const idg = async () => {
  const r = await call("POST", "/api/orders", {
    kind: "registration", customer: { name: `Intl Review ${++n}`, email: `rvi${n}@example.org` }, registration: { package: "idg", nation: "Laos" }
  }, { "x-region": "intl" });
  assert.equal(r.status, 200, r.text);
  return { code: r.json.order.code, token: r.json.pollToken };
};
const merch = async () => {
  const r = await call("POST", "/api/orders", { kind: "merch", customer: { name: "Merch Buyer", email: `rvm${++n}@example.org` }, items: [{ id: "keychain", qty: 1 }] }, { "x-region": "vn" });
  assert.equal(r.status, 200, r.text);
  return r.json.order.code;
};
const status = async (o) => (await call("GET", `/api/orders/${o.code}/status`, null, { "X-Order-Token": o.token })).json.order;
const proof = (o) => app.db.query(
  "INSERT INTO order_files (id, order_code, kind, object_key, content_type, size_bytes, created_at) VALUES ($1,$2,'payment_proof',$3,'image/png',1,now())", [`f-${o.code}`, o.code, `k-${o.code}`]
);

test("approve: happy path stores reviewed_at and reviewed_by; the repeat is 409 already_reviewed", async () => {
  const o = await vn();
  const r = await call("POST", `/api/admin/orders/${o.code}/approve`, { by: "OC Minh" }, adminH);
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.order.stage, "awaiting_payment");
  assert.equal(r.json.order.reviewedBy, "OC Minh");
  assert.equal(r.json.order.review.state, "approved");
  assert.equal(r.json.order.review.reviewedAt, new Date(NOW).toISOString());
  assert.equal(r.headers.get("cache-control"), "no-store");
  const row = (await app.db.query("SELECT reviewed_by, reviewed_at FROM orders WHERE code=$1", [o.code])).rows[0];
  assert.equal(row.reviewed_by, "OC Minh"); assert.ok(row.reviewed_at);
  const again = await call("POST", `/api/admin/orders/${o.code}/approve`, {}, adminH);
  assert.equal(again.status, 409); assert.equal(again.json.code, "already_reviewed");
});

test("approve: admin only, 404 unknown code, 400 for a long name, 409 not_registration for merch", async () => {
  const o = await vn();
  assert.equal((await call("POST", `/api/admin/orders/${o.code}/approve`, {})).status, 401);
  assert.equal((await call("POST", `/api/admin/orders/${o.code}/approve`, {}, { Authorization: "Bearer wrong" })).status, 401);
  assert.equal((await call("POST", "/api/admin/orders/NOSUCH1/approve", {}, adminH)).status, 404);
  assert.equal((await call("POST", `/api/admin/orders/${o.code}/approve`, { by: "x".repeat(81) }, adminH)).status, 400);
  const m = await call("POST", `/api/admin/orders/${await merch()}/approve`, {}, adminH);
  assert.equal(m.status, 409); assert.equal(m.json.code, "not_registration");
  assert.equal((await call("POST", "/api/admin/orders/NOSUCH1/unapprove", {})).status, 401);
});

test("approve on a paid order is 409 already_paid", async () => {
  const o = await vn();
  assert.equal((await call("POST", `/api/admin/orders/${o.code}/confirm`, { override: true }, adminH)).status, 200);
  const r = await call("POST", `/api/admin/orders/${o.code}/approve`, {}, adminH);
  assert.equal(r.status, 409); assert.equal(r.json.code, "already_paid");
});

test("unapprove clears the review; 409 when not approved, after a proof, or once paid", async () => {
  const o = await vn();
  assert.equal((await call("POST", `/api/admin/orders/${o.code}/unapprove`, {}, adminH)).json.code, "not_reviewed");
  await call("POST", `/api/admin/orders/${o.code}/approve`, { by: "OC" }, adminH);
  const u = await call("POST", `/api/admin/orders/${o.code}/unapprove`, {}, adminH);
  assert.equal(u.status, 200, u.text);
  assert.equal(u.json.order.stage, "in_review"); assert.equal(u.json.order.review.state, "in_review"); assert.equal(u.json.order.review.reviewedAt, null);
  const row = (await app.db.query("SELECT reviewed_by, reviewed_at FROM orders WHERE code=$1", [o.code])).rows[0];
  assert.equal(row.reviewed_by, null); assert.equal(row.reviewed_at, null);
  await call("POST", `/api/admin/orders/${o.code}/approve`, {}, adminH);
  await proof(o);
  const withProof = await call("POST", `/api/admin/orders/${o.code}/unapprove`, {}, adminH);
  assert.equal(withProof.status, 409); assert.equal(withProof.json.code, "has_proof");
  await call("POST", `/api/admin/orders/${o.code}/confirm`, { override: true }, adminH);
  assert.equal((await call("POST", `/api/admin/orders/${o.code}/unapprove`, {}, adminH)).json.code, "not_pending");
  assert.equal((await call("POST", "/api/admin/orders/NOSUCH1/unapprove", {}, adminH)).status, 404);
});

test("stages: in_review -> awaiting_payment -> proof_submitted -> paid, with the admin filters and review.state", async () => {
  const o = await vn();
  const byStage = async (s) => (await call("GET", `/api/admin/orders?stage=${s}`, null, adminH)).json.orders.map((x) => x.code);
  let st = await status(o);
  assert.equal(st.stage, "in_review"); assert.deepEqual(st.review, { state: "in_review", reviewedAt: null });
  assert.ok((await byStage("in_review")).includes(o.code)); assert.ok(!(await byStage("awaiting_payment")).includes(o.code));
  await call("POST", `/api/admin/orders/${o.code}/approve`, {}, adminH);
  st = await status(o);
  assert.equal(st.stage, "awaiting_payment"); assert.deepEqual(st.review, { state: "approved", reviewedAt: new Date(NOW).toISOString() });
  assert.ok((await byStage("awaiting_payment")).includes(o.code)); assert.ok(!(await byStage("in_review")).includes(o.code));
  const row = (await call("GET", "/api/admin/orders?stage=awaiting_payment", null, adminH)).json.orders.find((x) => x.code === o.code);
  assert.equal(row.reviewedBy, null); assert.equal(row.reviewedAt, new Date(NOW).toISOString());
  await proof(o);
  st = await status(o);
  assert.equal(st.stage, "proof_submitted"); assert.equal(st.review.state, "approved");
  assert.ok((await byStage("proof_submitted")).includes(o.code));
  await call("POST", `/api/admin/orders/${o.code}/confirm`, { override: true }, adminH);
  st = await status(o);
  assert.equal(st.stage, "paid"); assert.equal(st.review.state, "paid");
  await call("POST", `/api/admin/orders/${o.code}/host-submitted`, {}, adminH);
  st = await status(o);
  assert.equal(st.stage, "submitted_to_host"); assert.equal(st.review.state, "paid");
});

test("GET /api/orders/:code?email= carries review too, and an unreviewed order stays in_review", async () => {
  const o = await vn();
  const a = (await call("GET", `/api/orders/${o.code}?email=${o.email}`)).json.order;
  assert.deepEqual(a.review, { state: "in_review", reviewedAt: null }); assert.equal(a.stage, "in_review");
  assert.equal(a.reviewedBy, undefined, "the reviewer name is for the admin only");
  await call("POST", `/api/admin/orders/${o.code}/approve`, { by: "OC" }, adminH);
  const b = (await call("GET", `/api/orders/${o.code}?email=${o.email}`)).json.order;
  assert.equal(b.review.state, "approved"); assert.equal(b.reviewedBy, undefined);
  assert.ok(typeof a.createdAt !== "undefined" && a.amount > 0 && a.status === "PENDING", "existing fields are still there");
});

const lookup = (orders, region = "vn") => call("POST", "/api/orders/lookup", { orders }, { "x-region": region });

test("device lookup: valid pairs come back with the delegate's own answers only", async () => {
  const o = await vn();
  await call("POST", `/api/admin/orders/${o.code}/approve`, {}, adminH);
  const r = await lookup([{ code: o.code, token: o.token }]);
  assert.equal(r.status, 200, r.text);
  assert.equal(r.headers.get("cache-control"), "no-store");
  assert.equal(r.json.ok, true); assert.equal(r.json.orders.length, 1);
  assert.deepEqual(r.json.orders[0], {
    code: o.code, state: "awaiting_payment", createdAt: new Date(NOW).toISOString(), reviewedAt: new Date(NOW).toISOString(),
    cancel: { state: "none", requestedAt: null, decidedAt: null }, packageName: SITE.packages.find((p) => p.id === "early").name, people: 1, names: [o.name], email: o.email
  });
  // a lower-case code is accepted
  assert.equal((await lookup([{ code: o.code.toLowerCase(), token: o.token }])).json.orders.length, 1);
});

test("device lookup: invalid pairs are dropped silently, mixed pairs keep only the valid ones", async () => {
  const a = await vn(), b = await vn();
  const wrong = "0".repeat(64);
  const r = await lookup([
    { code: a.code, token: b.token }, { code: "NOSUCH1", token: a.token }, { code: b.code, token: b.token },
    { code: a.code, token: "short" }, { code: 5, token: 5 }, null, "x", { code: a.code, token: wrong }
  ]);
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json.orders.map((x) => x.code), [b.code]);
  const none = await lookup([{ code: a.code, token: wrong }, { code: "NOSUCH1", token: wrong }]);
  assert.deepEqual(none.json, { ok: true, orders: [] });
  assert.equal((await lookup("nope")).status, 400);
  assert.equal((await lookup([a].map((x) => ({ code: x.code, token: x.token })).concat([{ code: a.code, token: a.token }]))).json.orders.length, 1, "a repeated code comes back once");
});

test("device lookup: rows of the other audience are dropped, a missing audience is 403", async () => {
  const v = await vn(), i = await idg();
  const pairs = [{ code: v.code, token: v.token }, { code: i.code, token: i.token }];
  assert.deepEqual((await lookup(pairs, "vn")).json.orders.map((x) => x.code), [v.code]);
  assert.deepEqual((await lookup(pairs, "intl")).json.orders.map((x) => x.code), [i.code]);
  const noRegion = await call("POST", "/api/orders/lookup", { orders: pairs }, { "x-no-region": "1" });
  assert.equal(noRegion.status, 403); assert.equal(noRegion.json.code, "region_required");
});

test("device lookup: registration orders only", async () => {
  const own = await call("POST", "/api/orders", { kind: "merch", customer: { name: "M", email: "rvm-y@example.org" }, items: [{ id: "keychain", qty: 1 }] }, { "x-region": "vn" });
  assert.equal(own.status, 200, own.text);
  assert.ok(own.json.pollToken);
  assert.deepEqual((await lookup([{ code: own.json.order.code, token: own.json.pollToken }])).json.orders, []);
});

test("device lookup: at most 20 orders per request (21 is 400), 20 is fine", async () => {
  const o = await vn();
  const pair = { code: o.code, token: o.token };
  const twenty = await lookup(Array.from({ length: 20 }, () => pair));
  assert.equal(twenty.status, 200); assert.equal(twenty.json.orders.length, 1);
  const many = await lookup(Array.from({ length: 21 }, () => pair));
  assert.equal(many.status, 400); assert.equal(many.json.code, "too_many_orders");
  // 20 different real orders all come back
  const real = [];
  for (let i = 0; i < 20; i++) { const x = await vn(); real.push({ code: x.code, token: x.token }); }
  assert.equal((await lookup(real)).json.orders.length, 20);
});

test("device lookup: leaks no ID photo, phone, amount, bank, voucher or admin field", async () => {
  const o = await vn({ voucher_code: "" });
  await call("POST", `/api/admin/orders/${o.code}/approve`, { by: "Secret Reviewer Name" }, adminH);
  const r = await lookup([{ code: o.code, token: o.token }]);
  assert.deepEqual(Object.keys(r.json.orders[0]).sort(), ["cancel", "code", "createdAt", "email", "names", "packageName", "people", "reviewedAt", "state"]);
  assert.doesNotMatch(r.text, /0900000000|Secret Reviewer Name|phone|amount|voucher|bank|account|transfer|checkin|poll|file|reviewedBy|confirmedBy|note/i);
});

test("the older single lookup { code, email } on the same path still works", async () => {
  const o = await vn();
  const r = await call("POST", "/api/orders/lookup", { code: o.code, email: o.email });
  assert.equal(r.status, 200, r.text); assert.equal(r.json.order.code, o.code); assert.equal(r.json.order.review.state, "in_review");
  assert.equal((await call("POST", "/api/orders/lookup", { code: o.code, email: "other@example.org" })).status, 404);
});
