import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { createMailer } from "../src/mail.js";
import { SITE } from "../src/catalog.js";
import { seed } from "../src/db.js";
import { openDbForTest, closeTestDbs, armPayment, attachLegacyVoucher } from "./helpers.js";

/* Discount codes are no longer read at registration. The per-LC OCIP vouchers stay in the table and in /api/vouchers/validate and the admin API; an order placed
   before the removal can still hold one of their slots (attachLegacyVoucher), and cancel or expiry still gives it back. Per-LC OCIP slots are plain vouchers with an `entities` list and their own quota. These fixtures are test data only. */
const clockStart = Date.parse(SITE.promo.startsAt) + 3600000;
let clock = clockStart;
SITE.roundsNowOverride = "2026-12-17T10:00:00+07:00";
const base0 = SITE.vouchers.length;
const mkV = (code, entities, quota) => ({
  code, label: code, type: "unlock", appliesTo: ["ocip"], delegateTypes: ["vn"], regions: null,
  entities, quota, validFrom: "2026-12-12", validUntil: "2026-12-20"
});
const LC_A = "Test LC Alpha", LC_B = "Test LC Beta";
let app, base;
const ADMIN = "admin-token-for-tests";

before(async () => {
  SITE.vouchers.push(mkV("OCIP-TA", [LC_A], 2), mkV("OCIP-TB", [LC_B], 1), mkV("OCIP-TAB", [LC_A, LC_B], 2));
  const db = await openDbForTest();
  await seed(db);
  app = createApp({
    env: { NODE_ENV: "test", PAYMENT_PROVIDER: "mock", ADMIN_TOKEN: ADMIN, ORDER_RATE_LIMIT: "1000", LOOKUP_RATE_LIMIT: "1000", AUTH_IP_RATE_LIMIT: "1000" },
    db, mailer: createMailer(), now: () => clock, roundsNow: () => Date.parse("2026-12-17T10:00:00+07:00")
  });
  await new Promise((r) => app.server.listen(0, r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(async () => { SITE.vouchers.length = base0; app.server.close(); await closeTestDbs(); });

const api = async (method, path, body, headers = {}) => {
  const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json() };
};
let n = 0;
const order = (code, entity, email = `ocip${++n}@example.org`) => api("POST", "/api/orders", {
  kind: "registration", customer: { name: "Test Person", email },
  registration: { package: "ocip", voucher_code: code, ...(entity ? { entity } : {}) }
});
/* an order that holds the voucher slot, as one placed before discount codes were removed */
const legacy = async (code, entity) => { const r = await order(code, entity); if (r.status === 200) await attachLegacyVoucher(app.db, r.json.order.code, code); return r; };
const used = async (code) => (await app.db.query("SELECT used FROM vouchers WHERE code=$1", [code])).rows[0].used;

test("a code sent with an OCIP order is ignored: no entity rule, no quota, price unchanged", async () => {
  const before = await used("OCIP-TA");
  for (const [code, entity] of [["OCIP-TA", LC_B], ["OCIP-TA", null], ["NOPE", null], ["OCIP-TB", LC_B]]) {
    const r = await order(code, entity);
    assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal(r.json.order.voucherCode, null); assert.equal(r.json.order.amount, 2900000);
  }
  assert.equal(await used("OCIP-TA"), before); assert.equal(await used("OCIP-TB"), 0);
});

test("the validate endpoint still describes per-LC vouchers (unchanged, not used by registration)", async () => {
  const v = (b) => api("POST", "/api/vouchers/validate", { package: "ocip", ...b });
  assert.equal((await v({ code: "OCIP-TA", entity: LC_B })).json.reason, "voucher_wrong_entity");
  assert.equal((await v({ code: "OCIP-TA" })).json.reason, "voucher_wrong_entity");
  const good = await v({ code: "OCIP-TA", entity: LC_A });
  assert.equal(good.json.valid, true); assert.equal(good.json.slotsLeft, 2);
  assert.equal((await v({ code: "OCIP" })).json.valid, true);
});

test("a cancelled order and an expired order give a legacy LC slot back; a paid one keeps it", async () => {
  const before = await used("OCIP-TAB");
  const a = await legacy("OCIP-TAB", LC_A);
  assert.equal(a.status, 200); assert.equal(await used("OCIP-TAB"), before + 1);
  const c = await api("POST", `/api/orders/${a.json.order.code}/cancel`, {}, { "x-order-token": a.json.pollToken });
  assert.equal(c.status, 200); assert.equal(await used("OCIP-TAB"), before);
  const b = await legacy("OCIP-TAB", LC_B);
  assert.equal(b.status, 200); assert.equal(await used("OCIP-TAB"), before + 1);
  clock += (Number(SITE.reviewHoldDays) + 1) * 86400000; // a registration waits for the OC review this long
  try {
    assert.equal((await api("POST", "/api/orders", { kind: "registration", customer: { name: "T", email: "tick-ocip@example.org" }, registration: { package: "night" } })).status, 200);
    assert.equal(await used("OCIP-TAB"), 0); // every unpaid hold, including earlier tests', expired
  } finally { clock = clockStart; }
  const p = await legacy("OCIP-TAB", LC_A);
  await armPayment(app.db, p.json.order.code, { provider: "mock" }); // stands in for the OC approval e-mail with the QR
  await api("POST", "/api/payments/webhook/mock", { txnId: "OC-1", amount: p.json.order.chargeAmount, currency: "vnd", content: p.json.order.code },
    { "x-signature": app.svc.sign(JSON.stringify({ txnId: "OC-1", amount: p.json.order.chargeAmount, currency: "vnd", content: p.json.order.code })) });
  clock += (Number(SITE.reviewHoldDays) + 1) * 86400000; // a registration waits for the OC review this long
  try {
    await api("POST", "/api/orders", { kind: "registration", customer: { name: "T", email: "tick-ocip2@example.org" }, registration: { package: "night" } });
    assert.equal(await used("OCIP-TAB"), 1);
  } finally { clock = clockStart; }
});

test("admin vouchers endpoint: auth and numbers", async () => {
  assert.equal((await api("GET", "/api/admin/vouchers")).status, 401);
  assert.equal((await api("GET", "/api/admin/vouchers", null, { Authorization: "Bearer wrong" })).status, 401);
  const r = await api("GET", "/api/admin/vouchers", null, { Authorization: `Bearer ${ADMIN}` });
  assert.equal(r.status, 200);
  await app.db.query("UPDATE vouchers SET used=0 WHERE code='OCIP-TB'");
  assert.equal((await legacy("OCIP-TB", LC_B)).status, 200);
  const r2 = await api("GET", "/api/admin/vouchers", null, { Authorization: `Bearer ${ADMIN}` });
  const by = Object.fromEntries(r2.json.vouchers.map((v) => [v.code, v]));
  const tb = by["OCIP-TB"];
  assert.deepEqual({ code: tb.code, label: tb.label, entities: tb.entities, quota: tb.quota, used: tb.used, left: tb.left }, { code: "OCIP-TB", label: "OCIP-TB", entities: [LC_B], quota: 1, used: 1, left: 0 });
  assert.equal(tb.type, "unlock"); assert.deepEqual(tb.appliesTo, ["ocip"]);
  assert.equal(by["OCIP"].quota, null); assert.equal(by["OCIP"].left, null); assert.equal(by["OCIP"].entities, null);
});

test("parallel OCIP orders with the same per-LC code all succeed, none uses a slot, none carries the code", async () => {
  const taBefore = await used("OCIP-TA");
  const rs = await Promise.all(Array.from({ length: 8 }, () => order("OCIP-TA", LC_A)));
  assert.equal(rs.filter((r) => r.status === 200).length, 8);
  for (const r of rs) {
    assert.equal(r.json.order.voucherCode, null);
    assert.equal(r.json.order.amount, 2900000);
    assert.equal(r.json.order.packageId, "ocip");
  }
  assert.equal(new Set(rs.map((r) => r.json.order.code)).size, 8);
  assert.equal(await used("OCIP-TA"), taBefore);
  const rows = (await app.db.query("SELECT voucher_code FROM orders WHERE code = ANY($1)", [rs.map((r) => r.json.order.code)])).rows;
  assert.equal(rows.length, 8);
  assert.ok(rows.every((x) => x.voucher_code === null));
});

test("a legacy slot of one LC voucher is independent of another, and /api/slots shows it", async () => {
  await app.db.query("UPDATE vouchers SET used=0 WHERE code IN ('OCIP-TA','OCIP-TB')");
  const slots = async () => (await api("GET", "/api/slots")).json.voucherSlots;
  const s0 = await slots();
  assert.equal(s0["OCIP-TA"], 2);
  assert.equal(s0["OCIP-TB"], 1);
  const a = await legacy("OCIP-TA", LC_A);
  const s1 = await slots();
  assert.equal(s1["OCIP-TA"], 1);
  assert.equal(s1["OCIP-TB"], 1);
  const c = await api("POST", `/api/orders/${a.json.order.code}/cancel`, {}, { "x-order-token": a.json.pollToken });
  assert.equal(c.status, 200);
  assert.equal((await slots())["OCIP-TA"], 2);
});

test("an exhausted per-LC voucher is reported by validate but never blocks an order", async () => {
  await app.db.query("UPDATE vouchers SET used=quota WHERE code='OCIP-TB'");
  const val = await api("POST", "/api/vouchers/validate", { code: "OCIP-TB", package: "ocip", entity: LC_B });
  assert.equal(val.json.valid, false);
  assert.equal(val.json.reason, "voucher_exhausted");
  const r = await order("OCIP-TB", LC_B);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.order.voucherCode, null);
  assert.equal(r.json.order.amount, 2900000);
  assert.equal(await used("OCIP-TB"), 1);
  assert.equal((await api("GET", "/api/slots")).json.voucherSlots["OCIP-TB"], 0);
});

test("the south OCIP package is priced from the server and a code in the request cannot move it", async () => {
  const south = (code) => api("POST", "/api/orders", { kind: "registration", customer: { name: "South Person", email: `south${++n}@example.org` },
    registration: { package: "ocip-south", ...(code ? { voucher_code: code } : {}) } });
  const plain = await south();
  const coded = await south("OCIP-TA");
  assert.equal(plain.status, 200, JSON.stringify(plain.json));
  assert.equal(coded.status, 200, JSON.stringify(coded.json));
  assert.equal(plain.json.order.amount, 2850000);
  assert.equal(coded.json.order.amount, plain.json.order.amount);
  assert.equal(coded.json.order.chargeAmount, plain.json.order.chargeAmount);
  assert.equal(coded.json.order.voucherCode, null);
  assert.equal(coded.json.order.items[0].basePrice, undefined);
  assert.equal(coded.json.order.packageId, "ocip-south");
});
