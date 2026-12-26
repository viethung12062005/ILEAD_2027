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

test("promo deal: slots enforced, max 1 pending per email, released on expiry", async () => {
  const deal = [{ id: "deal-spark", qty: 1 }];
  assert.equal((await api("POST", "/api/merch/orders", merch(deal, "d0@example.org"))).status, 200);
  // Second pending promo order for same email blocked
  assert.equal((await api("POST", "/api/merch/orders", merch(deal, "d0@example.org"))).status, 409);
  for (let i = 1; i < 5; i++) assert.equal((await api("POST", "/api/merch/orders", merch(deal, `d${i}@example.org`))).status, 200);
  const sold = await api("POST", "/api/merch/orders", merch(deal, "late@example.org"));
  assert.equal(sold.status, 409);
  assert.equal(sold.json.code, "sold_out");
  clock += 31 * 60000; // holds expire
  assert.equal((await api("POST", "/api/merch/orders", merch(deal, "again@example.org"))).status, 200);
  clock -= 31 * 60000;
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
});
