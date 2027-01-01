import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { openDbForTest, closeTestDbs } from "./helpers.js";
import { createMailer } from "../src/mail.js";
import { SITE } from "../src/catalog.js";
let app, base, clock = Date.parse(SITE.promo.startsAt) + 3600000;
before(async () => { app = createApp({ env: { NODE_ENV: "test", ORDER_RATE_LIMIT: "200", LOOKUP_RATE_LIMIT: "200", ADMIN_TOKEN: "test-admin" }, db: await openDbForTest(), mailer: createMailer(), now: () => clock }); await new Promise((r) => app.server.listen(0, r)); base = `http://127.0.0.1:${app.server.address().port}`; });
after(async () => { app.server.close(); await closeTestDbs(); });
const api = async (method, path, body, headers = {}) => { const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, json: await r.json() }; };
const merch = (items, email = "a@example.org", extra = {}) => ({ kind: "merch", customer: { name: "An", email }, items, ...extra });

test("price comes from the server, not from the browser", async () => {
  const r = await api("POST", "/api/merch/orders", { ...merch([{ id: "tshirt", size: "M", qty: 2 }]), client_total: 1, website: "http://autofill.example" });
  assert.equal(r.status, 200);
  assert.equal(r.json.order.amount, 300000);
  assert.match(r.json.order.code, /^ILM[2-9A-HJ-NP-Z]{8}$/);
  assert.equal(r.json.payment, undefined);
  assert.equal(r.json.order.status, "PENDING");
  assert.equal(r.json.order.provider, "manual");
});

test("the jersey has no 3XL while the T-shirts keep it", async () => {
  const cat = await api("GET", "/api/merch/catalog");
  assert.deepEqual(cat.json.products.find((p) => p.id === "jersey").sizes, ["S", "M", "L", "XL", "2XL"]);
  assert.deepEqual(cat.json.products.find((p) => p.id === "tshirt").sizes, cat.json.sizes);
  const bad = await api("POST", "/api/merch/orders", merch([{ id: "jersey", size: "3XL", qty: 1 }], "jersey3xl@example.org"));
  assert.equal(bad.status, 400);
  assert.equal((await api("POST", "/api/merch/orders", merch([{ id: "jersey", size: "2XL", qty: 1 }], "jersey2xl@example.org"))).status, 200);
  assert.equal((await api("POST", "/api/merch/orders", merch([{ id: "tshirt", size: "3XL", qty: 1 }], "tee3xl@example.org"))).status, 200);
});

test("a 2XL jersey costs 5,000 more per piece, other sizes and shirts do not", async () => {
  const cat = await api("GET", "/api/merch/catalog"), jersey = cat.json.products.find((p) => p.id === "jersey");
  assert.deepEqual(jersey.sizeExtra, { "2XL": 5000 });
  assert.equal(cat.json.products.find((p) => p.id === "tshirt").sizeExtra, undefined);
  const r = await api("POST", "/api/merch/orders", merch([{ id: "jersey", size: "2XL", qty: 2 }, { id: "jersey", size: "XL", qty: 1 }, { id: "tshirt", size: "2XL", qty: 1 }], "jerseyextra@example.org"));
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.order.items.map((l) => l.price), [204000, 199000, 150000]);
  assert.equal(r.json.order.amount, 757000);
});

test("manual merch orders have no checkout and gateway endpoints are absent", async () => {
  const created = await api("POST", "/api/merch/orders", merch([{ id: "sticker", qty: 1 }], "transfer-merch@example.org", { paymentMethod: "bank" }));
  assert.equal(created.status, 200);
  assert.equal(created.json.order.status, "PENDING");
  assert.equal(created.json.order.paymentMethod, "bank");
  assert.equal(created.json.order.provider, "manual");
  assert.equal(created.json.payment, undefined);
  for (const provider of ["payos", "sepay", "stripe", "mock"]) {
    assert.equal((await api("POST", `/api/payments/webhook/${provider}`, {})).status, 404);
  }
  assert.equal((await api("POST", "/api/dev/simulate-payment", {})).status, 404);
  assert.equal((await api("POST", "/api/merch/orders", merch([{ id: "sticker", qty: 1 }], "card@example.org", { paymentMethod: "card" }))).status, 400);
});

test("rejects bad input and non-JSON Content-Type (415)", async () => {
  assert.equal((await api("POST", "/api/merch/orders", merch([{ id: "nope", qty: 1 }]))).status, 400);
  assert.equal((await api("POST", "/api/merch/orders", merch([{ id: "tshirt", qty: 1 }]))).status, 400);
  assert.equal((await api("POST", "/api/merch/orders", merch([{ id: "keychain", qty: 999 }]))).status, 400);
  assert.equal((await api("POST", "/api/merch/orders", merch([null]))).status, 400);
  assert.equal((await api("POST", "/api/merch/orders", merch([{ id: "keychain", qty: 1 }], "not-an-email"))).status, 400);
  assert.equal((await api("POST", "/api/merch/orders", merch([{ id: "keychain", qty: 1 }], "a@example.org", { paymentMethod: "crypto" }))).status, 400);
  const plain = await fetch(base + "/api/merch/orders", { method: "POST", headers: { "Content-Type": "text/plain" }, body: JSON.stringify(merch([{ id: "keychain", qty: 1 }])) });
  assert.equal(plain.status, 415);
});





test("order lookup needs the matching e-mail", async () => {
  const o = (await api("POST", "/api/merch/orders", merch([{ id: "sticker", qty: 1 }]))).json.order;
  assert.equal((await api("GET", `/api/orders/${o.code}?email=other@example.org`)).status, 404);
  assert.equal((await api("GET", `/api/orders/${o.code}`)).status, 404);
});

test("promo deal outside its window is refused", async () => {
  const saved = clock;
  clock = Date.parse(SITE.promo.startsAt) - 7 * 86400000;
  const r = await api("POST", "/api/merch/orders", merch([{ id: "deal-flame", qty: 1 }]));
  clock = saved;
  assert.equal(r.status, 409);
  assert.equal(r.json.code, "promo_closed");
});


test("merch is isolated and confirmed using admin permissions", async () => {
  const request = merch([{ id: "sticker", qty: 1 }], "separate@example.org");
  const old = await api("POST", "/api/orders", request);
  assert.equal(old.status, 400); assert.match(old.json.error, /merch\/orders/i);
  const created = await api("POST", "/api/merch/orders", request);
  const { order, pollToken } = created.json;
  assert.equal((await api("GET", `/api/merch/orders/${order.code}/status`)).status, 404);
  assert.equal((await api("GET", `/api/merch/orders/${order.code}/status`, null, { "X-Order-Token": pollToken })).json.order.status, "PENDING");
  const auth = { "X-Admin-Token": "test-admin" };
  assert.ok((await api("GET", "/api/admin/merch-orders", null, auth)).json.orders.some((o) => o.code === order.code));
  assert.ok(!(await api("GET", "/api/admin/orders?stage=awaiting_confirmation", null, auth)).json.orders.some((o) => o.code === order.code));
  assert.equal((await api("POST", `/api/admin/merch-orders/${order.code}/confirm`, {}, auth)).json.order.status, "PAID");
});

test("the transfer content follows the finance template and hides the order code", async () => {
  const one = await api("POST", "/api/merch/orders", { kind: "merch", customer: { name: "Nguyễn Văn A", email: "tc1@example.org", lc: "Hà Nội" }, items: [{ id: "sticker", qty: 1 }] });
  assert.equal(one.status, 200);
  assert.equal(one.json.paymentInstructions.memo, "ILEAD 2027 Merch Sticker set Nguyen Van A Ha Noi");
  const mixed = await api("POST", "/api/merch/orders", { kind: "merch", customer: { name: "Binh", email: "tc2@example.org", lc: "HCMC" }, items: [{ id: "sticker", qty: 1 }, { id: "badge", qty: 1 }] });
  assert.equal(mixed.json.paymentInstructions.memo, "ILEAD 2027 Merch Mixed Binh HCMC");
  const nolc = await api("POST", "/api/merch/orders", { kind: "merch", customer: { name: "Chi", email: "tc3@example.org" }, items: [{ id: "badge", qty: 1 }] });
  assert.equal(nolc.json.paymentInstructions.memo, "ILEAD 2027 Merch Badge Chi");
  const again = await api("POST", "/api/merch/orders", { kind: "merch", customer: { name: "Chi", email: "tc4@example.org" }, items: [{ id: "badge", qty: 1 }] });
  assert.equal(again.json.paymentInstructions.memo, `ILEAD 2027 Merch Badge Chi ${again.json.order.code}`);
});

test("buyer details are checked, and a VAT invoice needs every detail", async () => {
  const base = { name: "Dung", email: "bd1@example.org", lc: "Hue", phone: "0900000000", facebook: "https://facebook.com/dung", function: "iGV (incoming Global Volunteer)", registered: true };
  const place = (customer) => api("POST", "/api/merch/orders", { kind: "merch", customer, items: [{ id: "badge", qty: 1 }] });
  assert.equal((await place({ ...base, function: "Astronaut" })).status, 400);
  assert.equal((await place({ ...base, email: "bd2@example.org", vatInvoice: true, vatCompany: "ACME", vatTaxCode: "12345", vatAddress: "15 D5, HCMC" })).status, 400);
  assert.equal((await place({ ...base, email: "bd3@example.org", vatInvoice: true, vatCompany: "ACME", vatTaxCode: "0123456789", vatAddress: "" })).status, 400);
  const ok = await place({ ...base, email: "bd4@example.org", vatInvoice: true, vatCompany: "ACME", vatTaxCode: "0123 456 789", vatAddress: "15 D5, Thanh My Tay Ward, HCMC" });
  assert.equal(ok.status, 200);
  /* An individual invoice needs no tax code, as in the registration. */
  assert.equal((await place({ ...base, email: "bd6@example.org", vatInvoice: true, vatIndividual: true, vatCompany: "Nguyen Van A", vatTaxCode: "", vatAddress: "15 D5, HCMC" })).status, 200);
  const plain = await place({ ...base, email: "bd5@example.org" });
  assert.equal(plain.status, 200);
  /* The link may be of any social platform; the admin sees it on the order. */
  const insta = await place({ ...base, email: "bd7@example.org", facebook: "https://instagram.com/dung" });
  const seen = (await api("GET", "/api/admin/merch-orders", null, { "X-Admin-Token": "test-admin" })).json.orders.find((o) => o.code === insta.json.order.code);
  assert.deepEqual([seen.facebook, seen.lc], ["https://instagram.com/dung", "Hue"]);
});

test("an order does not expire; the buyer uploads a proof, an admin confirms paid, then completes", async () => {
  const placed = await api("POST", "/api/merch/orders", merch([{ id: "badge", qty: 1 }], "proof@example.org"));
  assert.equal(placed.status, 200);
  const { order, pollToken } = placed.json, token = { "X-Order-Token": pollToken }, admin = { "X-Admin-Token": "test-admin" };
  assert.equal(order.stage, "awaiting");
  clock += 10 * 86400_000;
  const status = () => api("GET", `/api/merch/orders/${order.code}/status`, null, token);
  assert.deepEqual([(await status()).json.order.status, (await status()).json.order.stage], ["PENDING", "awaiting"]);
  const send = (headers, bytes, type) => fetch(`${base}/api/merch/orders/${order.code}/proof`, { method: "POST", headers: { "Content-Type": type, ...headers }, body: bytes }).then(async (r) => ({ status: r.status, json: await r.json() }));
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);
  assert.equal((await send({}, png, "image/png")).status, 404);
  assert.equal((await send(token, Buffer.from("not an image at all"), "image/png")).status, 415);
  assert.equal((await send(token, png, "image/jpeg")).status, 415);
  const sent = await send(token, png, "image/png");
  assert.equal(sent.status, 200);
  assert.deepEqual([sent.json.order.stage, sent.json.order.hasProof], ["proof", true]);
  assert.equal((await api("GET", `/api/admin/merch-orders/${order.code}/proof`, null, admin)).json.contentType, "image/png");
  assert.equal((await api("POST", `/api/admin/merch-orders/${order.code}/complete`, {}, admin)).status, 409);
  assert.equal((await api("POST", `/api/admin/merch-orders/${order.code}/confirm`, {}, admin)).status, 200);
  assert.equal((await status()).json.order.stage, "paid");
  assert.equal((await send(token, png, "image/png")).status, 409);
  const done = await api("POST", `/api/admin/merch-orders/${order.code}/complete`, {}, admin);
  assert.equal(done.status, 200);
  assert.equal((await status()).json.order.stage, "completed");
});
