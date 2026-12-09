import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { createMailer } from "../src/mail.js";
import { SITE } from "../src/catalog.js";
import { openDbForTest, closeTestDbs } from "./helpers.js";

/* Vouchers that discount: percent, amount (new) and price. For each one, on a Vietnam package and on IDG, the validated price,
   the order amount and every amount shown for the payment must be the same figure, and the transfer content follows the policy. */
SITE.roundsNowOverride = "2026-12-17T10:00:00+07:00";
const NOW = Date.parse("2026-12-17T10:00:00+07:00");
const ADMIN = "admin-token-for-tests";
const AUTH = { Authorization: `Bearer ${ADMIN}` };
let app, base, n = 0;

before(async () => {
  app = createApp({
    env: { NODE_ENV: "test", PAYMENT_PROVIDER: "mock", PAYMENT_MODE: "manual", BANK_ACCOUNT_NO: "0000000000", BANK_ACCOUNT_NAME: "TEST ACCOUNT",
      ADMIN_TOKEN: ADMIN, ORDER_RATE_LIMIT: "1000", LOOKUP_RATE_LIMIT: "1000", ADMIN_RATE_LIMIT: "1000" },
    db: await openDbForTest(), mailer: createMailer(), now: () => NOW, roundsNow: () => NOW
  });
  await new Promise((r) => app.server.listen(0, r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(async () => { app.server.close(); await closeTestDbs(); });

const call = async (method, path, body, headers = {}) => {
  const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json() };
};
const admin = (method, path, body) => call(method, path, body, AUTH);
const mk = (over) => ({ label: "T", appliesTo: ["full"], delegateTypes: ["vn"], quota: 5, validFrom: "2026-12-12", validUntil: "2026-12-31", ...over });
const place = (pkg, code, { name, ...extra } = {}) => call("POST", "/api/orders", {
  kind: "registration", ...(pkg === "idg" ? { paymentMethod: "bank" } : {}),
  customer: { name: name || "Test Person", email: `amt${++n}@example.org` },
  registration: { package: pkg, voucher_code: code, ...(pkg === "idg" ? { nation: "Laos" } : { entity: "Test LC", role: "Member" }), ...extra }
});
const pkgPrice = (id) => SITE.packages.find((p) => p.id === id).price;

const CASES = [
  { pkg: "full", dt: "vn", code: "T-PCT-VN", rec: { type: "percent", percent: 10 }, final: Math.round(pkgPrice("full") * 0.9) },
  { pkg: "full", dt: "vn", code: "T-AMT-VN", rec: { type: "amount", amountOff: 300000 }, final: pkgPrice("full") - 300000 },
  { pkg: "full", dt: "vn", code: "T-PRC-VN", rec: { type: "price", price: { all: 2000000 } }, final: 2000000 },
  { pkg: "idg", dt: "idg", code: "T-PCT-IDG", rec: { type: "percent", percent: 20 }, final: Math.round(pkgPrice("idg") * 0.8) },
  { pkg: "idg", dt: "idg", code: "T-AMT-IDG", rec: { type: "amount", amountOff: 500000 }, final: pkgPrice("idg") - 500000 },
  { pkg: "idg", dt: "idg", code: "T-PRC-IDG", rec: { type: "price", price: { all: 5000000 } }, final: 5000000 }
];

for (const c of CASES) {
  test(`${c.rec.type} voucher on ${c.pkg}: validate, order amount, payment amount and transfer content agree`, async () => {
    const created = await admin("POST", "/api/admin/vouchers", mk({ code: c.code, delegateTypes: [c.dt], appliesTo: [c.pkg], ...c.rec }));
    assert.equal(created.status, 201, JSON.stringify(created.json));
    if (c.rec.type === "amount") assert.equal(created.json.voucher.amountOff, c.rec.amountOff);

    const v = (await call("POST", "/api/vouchers/validate", { code: c.code.toLowerCase(), package: c.pkg, entity: "Test LC" })).json;
    assert.equal(v.valid, true);
    assert.equal(v.type, c.rec.type); assert.equal(v.currency, "VND");
    assert.equal(v.basePrice, pkgPrice(c.pkg)); assert.equal(v.price, c.final); assert.equal(v.priceMinor, c.final);
    assert.equal(v.discount, pkgPrice(c.pkg) - c.final); assert.equal(v.basePrice - v.discount, v.price);
    if (c.rec.type === "amount") assert.equal(v.amountOff, c.rec.amountOff);
    assert.ok(Number.isInteger(v.price) && v.price > 0);

    const who = `Tester ${c.code}`; // unique name: two pending orders with the same policy content get the order code appended
    const o = await place(c.pkg, c.code, { name: who });
    assert.equal(o.status, 200, JSON.stringify(o.json));
    const { order, payment } = o.json;
    assert.equal(order.amount, c.final); assert.equal(order.chargeAmount, c.final); assert.equal(order.voucherCode, c.code);
    assert.equal(payment.amount, c.final); assert.equal(payment.chargeAmount, c.final); assert.equal(payment.currency, "vnd");
    if (c.pkg === "full") assert.match(payment.qrUrl, new RegExp(`[?&]amount=${c.final}&`)); // the QR itself carries the discounted amount
    if (c.pkg === "full") assert.ok(payment.qrCode.includes(String(c.final)));
    const row = (await app.db.query("SELECT amount, provider_amount, transfer_content FROM orders WHERE code=$1", [order.code])).rows[0];
    assert.equal(Number(row.amount), c.final); assert.equal(Number(row.provider_amount), c.final);

    // transfer content: policy format with the package label; the voucher code only where the policy has a label for it (IDG DISC25 / DISC15)
    assert.equal(payment.transferContent, row.transfer_content);
    assert.equal(payment.transferContent, order.transferContent);
    const expect = c.pkg === "idg" ? `ILEAD 2027 Standard IDG Package ${who} Laos` : `ILEAD 2027 Full Delegate North ${who} Test LC Member`;
    assert.equal(payment.transferContent, expect);
  });
}

test("IDG DISC25 keeps its voucher code in the transfer content and the discounted amount on the payment", async () => {
  const o = await place("idg", "DISC25");
  assert.equal(o.status, 200);
  assert.equal(o.json.order.amount, Math.round(pkgPrice("idg") * 0.75)); assert.equal(o.json.payment.chargeAmount, o.json.order.amount);
  assert.equal(o.json.payment.transferContent, "ILEAD 2027 DISC25 Test Person Laos");
});

test("amount voucher: strict validation, patch, bulk, list and options", async () => {
  const bad = async (rec, field) => {
    const r = await admin("POST", "/api/admin/vouchers", mk({ code: "T-BAD", type: "amount", ...rec }));
    assert.equal(r.status, 400, JSON.stringify(rec)); assert.match(r.json.error, new RegExp(field));
  };
  await bad({}, "amountOff"); await bad({ amountOff: 0 }, "amountOff"); await bad({ amountOff: -5 }, "amountOff");
  await bad({ amountOff: 1.5 }, "amountOff"); await bad({ amountOff: "100000" }, "amountOff");
  await bad({ amountOff: pkgPrice("full") }, "amountOff"); await bad({ amountOff: 99999999 }, "amountOff");
  await bad({ amountOff: 100000, percent: 10 }, "percent");
  const pct = await admin("POST", "/api/admin/vouchers", mk({ code: "T-BAD", type: "percent", percent: 10, amountOff: 5 }));
  assert.equal(pct.status, 400); assert.match(pct.json.error, /amountOff/);
  assert.equal((await admin("POST", "/api/admin/vouchers", mk({ code: "T-BAD", type: "percent", percent: 100 }))).status, 201); // 100 percent passes admin rules ...
  const zero = await call("POST", "/api/vouchers/validate", { code: "T-BAD", package: "full" });
  assert.equal(zero.json.valid, false); assert.equal(zero.json.reason, "voucher_misconfigured"); // ... but can never produce a zero price
  assert.equal((await place("full", "T-BAD")).status, 409);

  const lowest = Math.min(...SITE.packages.filter((p) => p.base === "full").map((p) => p.price));
  assert.equal((await admin("POST", "/api/admin/vouchers", mk({ code: "T-EDGE", type: "amount", amountOff: lowest - 1 }))).status, 201);
  const edge = (await call("POST", "/api/vouchers/validate", { code: "T-EDGE", package: "full", region: "south" })).json;
  assert.equal(edge.price, 1); // never zero or negative

  const p = await admin("PATCH", "/api/admin/vouchers/T-AMT-VN", { amountOff: 100000 });
  assert.equal(p.status, 200); assert.equal(p.json.voucher.amountOff, 100000); assert.equal(p.json.voucher.type, "amount");
  assert.equal((await call("POST", "/api/vouchers/validate", { code: "T-AMT-VN", package: "full" })).json.price, pkgPrice("full") - 100000);
  const toPct = await admin("PATCH", "/api/admin/vouchers/T-AMT-VN", { type: "percent", percent: 5 });
  assert.equal(toPct.status, 200); assert.equal(toPct.json.voucher.amountOff, null);
  assert.equal((await admin("PATCH", "/api/admin/vouchers/T-AMT-VN", { amountOff: 5 })).status, 400); // amountOff on a percent voucher

  const bulk = await admin("POST", "/api/admin/vouchers/bulk", { vouchers: [mk({ code: "T-B1", type: "amount", amountOff: 100000 }), mk({ code: "T-B2", type: "amount", amountOff: 200000 })] });
  assert.equal(bulk.status, 201); assert.equal(bulk.json.created, 2);
  assert.equal((await admin("POST", "/api/admin/vouchers/bulk", { vouchers: [mk({ code: "T-B3", type: "amount", amountOff: 100000 }), mk({ code: "T-B4", type: "amount" })] })).status, 400);
  const list = (await admin("GET", "/api/admin/vouchers")).json.vouchers;
  assert.equal(list.find((x) => x.code === "T-B2").amountOff, 200000);
  assert.equal(list.find((x) => x.code === "T-B3"), undefined);
  assert.deepEqual((await admin("GET", "/api/admin/voucher-options")).json.types, ["unlock", "percent", "price", "amount"]);
});

test("amount voucher refusals: quota, entity, inactive, expired, wrong package, one voucher per order", async () => {
  const LC = SITE.entities[0];
  assert.equal((await admin("POST", "/api/admin/vouchers", mk({ code: "T-Q1", type: "amount", amountOff: 100000, quota: 1 }))).status, 201);
  assert.equal((await place("full", "T-Q1")).status, 200);
  const full = await place("full", "T-Q1");
  assert.equal(full.status, 409); assert.equal(full.json.code, "voucher_exhausted");
  assert.equal((await call("POST", "/api/vouchers/validate", { code: "T-Q1", package: "full" })).json.reason, "voucher_exhausted");

  assert.equal((await admin("POST", "/api/admin/vouchers", mk({ code: "T-ENT", type: "amount", amountOff: 100000, entities: [LC] }))).status, 201);
  const wrong = await place("full", "T-ENT", { entity: SITE.entities[1] });
  assert.equal(wrong.status, 409); assert.equal(wrong.json.code, "voucher_wrong_entity");
  const ok = await place("full", "T-ENT", { entity: LC });
  assert.equal(ok.status, 200); assert.equal(ok.json.order.amount, pkgPrice("full") - 100000);

  assert.equal((await admin("POST", "/api/admin/vouchers", mk({ code: "T-OFF", type: "amount", amountOff: 100000, active: false }))).status, 201);
  assert.equal((await place("full", "T-OFF")).json.code, "voucher_unknown");
  assert.equal((await admin("POST", "/api/admin/vouchers", mk({ code: "T-OLD", type: "amount", amountOff: 100000, validFrom: "2026-12-01", validUntil: "2026-12-05" }))).status, 201);
  assert.equal((await place("full", "T-OLD")).json.code, "voucher_expired");
  assert.equal((await place("half", "T-AMT-VN", { half: "half1" })).json.code, "voucher_not_applicable");

  const two = await call("POST", "/api/orders", { kind: "registration", voucherCode: "T-PRC-VN", customer: { name: "Test Person", email: "two@example.org" }, registration: { package: "full", voucher_code: "T-ENT", entity: LC } });
  assert.equal(two.status, 400); assert.equal(two.json.code, "voucher_single");
});
