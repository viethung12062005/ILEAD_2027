import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { openDbForTest, closeTestDbs } from "./helpers.js";
import { createMailer } from "../src/mail.js";
import { SITE } from "../src/catalog.js";
let app, base, clock = Date.parse(SITE.promo.endsAt) + 3600000;
const auth = { "X-Admin-Token": "test-admin" };
before(async () => { app = createApp({ env: { NODE_ENV: "test", ORDER_RATE_LIMIT: "200", LOOKUP_RATE_LIMIT: "200", ADMIN_TOKEN: "test-admin" }, db: await openDbForTest(), mailer: createMailer(), now: () => clock }); await new Promise((r) => app.server.listen(0, r)); base = `http://127.0.0.1:${app.server.address().port}`; });
after(async () => { app.server.close(); await closeTestDbs(); });
const api = async (method, path, body, headers = {}) => { const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, json: await r.json() }; };
const order = (items, email, extra = {}) => api("POST", "/api/merch/orders", { kind: "merch", customer: { name: "An", email }, items, ...extra });
const make = async (over = {}) => (await api("POST", "/api/admin/merch-combos", { name: "Starter", price: 180000, items: [{ id: "tshirt", qty: 1 }, { id: "keychain", qty: 1 }], slots: null, ...over }, auth));
const on = (id) => api("POST", `/api/admin/merch-combos/${id}/on`, {}, auth);
const catalog = async () => (await api("GET", "/api/merch/catalog")).json;

test("no combo is listed until one is turned on", async () => {
  assert.deepEqual((await catalog()).combos, []);
  const made = await make();
  assert.equal(made.status, 201);
  assert.deepEqual((await catalog()).combos, [], "a draft stays hidden");
  assert.equal((await order([{ id: made.json.combo.id, qty: 1, sizes: ["M"] }], "c0@example.org")).status, 409);
  assert.equal((await on(made.json.combo.id)).status, 200);
  const [c] = (await catalog()).combos;
  assert.equal(c.id, made.json.combo.id);
  assert.equal(c.price, 180000);
  assert.equal(c.listPrice, 150000 + 45000);
  assert.equal(c.left, null);
  assert.equal((await api("POST", `/api/admin/merch-combos/${c.id}/off`, {}, auth)).status, 200);
  assert.deepEqual((await catalog()).combos, []);
});

test("a 2XL jersey in a combo adds its extra to the combo price", async () => {
  const c = (await make({ name: "Jersey set", price: 220000, items: [{ id: "jersey", qty: 1 }, { id: "keychain", qty: 1 }] })).json.combo; await on(c.id);
  const big = await order([{ id: c.id, qty: 1, sizes: ["2XL"] }], "cx1@example.org"), usual = await order([{ id: c.id, qty: 1, sizes: ["L"] }], "cx2@example.org");
  assert.deepEqual([big.json.order.amount, usual.json.order.amount], [225000, 220000]);
  assert.equal((await api("POST", `/api/admin/merch-combos/${c.id}/off`, {}, auth)).status, 200);
});

test("an order takes the combo price, the sizes and a readable detail", async () => {
  const c = (await make()).json.combo; await on(c.id);
  const r = await order([{ id: c.id, qty: 1, sizes: ["XL"] }], "c1@example.org");
  assert.equal(r.status, 200);
  assert.equal(r.json.order.amount, 180000);
  const line = r.json.order.items[0];
  assert.equal(line.combo, true);
  assert.equal(line.detail, "Standard T-shirt XL, Clicker keychain");
  assert.deepEqual(line.picks.map((p) => p.size), ["XL", undefined]);
  assert.equal((await order([{ id: c.id, qty: 1 }], "c2@example.org")).status, 400, "size is required");
  assert.equal((await order([{ id: c.id, qty: 1, sizes: ["XXXXL"] }], "c2@example.org")).status, 400);
  assert.equal((await order([{ id: c.id, qty: 2, sizes: ["M", "M"] }], "c2@example.org")).status, 400);
  assert.equal((await order([{ id: c.id, qty: 1, sizes: ["M"] }, { id: c.id, qty: 1, sizes: ["M"] }], "c2@example.org")).status, 400);
});

test("slots run out, and come back when an order is cancelled", async () => {
  const c = (await make({ name: "Limited", slots: 2, items: [{ id: "keychain", qty: 2 }] })).json.combo; await on(c.id);
  const a = await order([{ id: c.id, qty: 1 }], "s1@example.org");
  const b = await order([{ id: c.id, qty: 1 }], "s2@example.org");
  assert.equal(a.status, 200); assert.equal(b.status, 200);
  const full = await order([{ id: c.id, qty: 1 }], "s3@example.org");
  assert.equal(full.status, 409); assert.equal(full.json.code, "sold_out");
  assert.equal((await catalog()).combos.find((x) => x.id === c.id).left, 0);
  assert.equal((await api("POST", `/api/admin/merch-orders/${a.json.order.code}/cancel`, {}, auth)).status, 200);
  assert.equal((await catalog()).combos.find((x) => x.id === c.id).left, 1);
  assert.equal((await order([{ id: c.id, qty: 1 }], "s3@example.org")).status, 200);
  clock += 31 * 60000;
  const held = await order([{ id: c.id, qty: 1 }], "s4@example.org");
  assert.equal(held.json.code, "sold_out", "an unpaid order keeps its slot until an admin cancels it");
  clock -= 31 * 60000;
});

test("a voucher cannot be stacked on a combo", async () => {
  const c = (await make({ name: "NoVoucher" })).json.combo; await on(c.id);
  const r = await order([{ id: c.id, qty: 1, sizes: ["S"] }], "v1@example.org", { voucherCode: "ANYCODE" });
  assert.notEqual(r.status, 200, "a voucher never rides on a combo (anonymous buyers are refused before that)");
});

test("combo input is checked", async () => {
  assert.equal((await make({ name: "" })).status, 400);
  assert.equal((await make({ price: 5 })).status, 400);
  assert.equal((await make({ items: [] })).status, 400);
  assert.equal((await make({ items: [{ id: "nope", qty: 1 }] })).status, 400);
  assert.equal((await make({ items: [{ id: "tshirt", qty: 1 }, { id: "tshirt", qty: 1 }] })).status, 400);
  assert.equal((await make({ slots: -1 })).status, 400);
  assert.equal((await make({ image: "https://evil.example/x.png" })).status, 400);
  assert.equal((await make({ image: "/merch/combo.webp" })).status, 201);
  assert.equal((await api("POST", "/api/admin/merch-combos", { name: "x", price: 5000, items: [{ id: "sticker", qty: 1 }] })).status, 401, "needs the admin token");
});

test("editing keeps taken slots", async () => {
  const c = (await make({ name: "Edit", slots: 3, items: [{ id: "sticker", qty: 1 }] })).json.combo; await on(c.id);
  await order([{ id: c.id, qty: 1 }], "e1@example.org"); await order([{ id: c.id, qty: 1 }], "e2@example.org");
  assert.equal((await api("PATCH", `/api/admin/merch-combos/${c.id}`, { slots: 1 }, auth)).status, 400);
  const ok = await api("PATCH", `/api/admin/merch-combos/${c.id}`, { slots: 5, price: 40000 }, auth);
  assert.equal(ok.status, 200);
  const list = (await api("GET", "/api/admin/merch-combos", null, auth)).json.combos.find((x) => x.id === c.id);
  assert.equal(list.sold, 2); assert.equal(list.slots, 5); assert.equal(list.price, 40000); assert.equal(list.active, true);
});
