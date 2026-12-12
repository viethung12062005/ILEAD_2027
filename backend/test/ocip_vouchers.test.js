import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { createMailer } from "../src/mail.js";
import { SITE } from "../src/catalog.js";
import { seed } from "../src/db.js";
import { openDbForTest, closeTestDbs, armPayment } from "./helpers.js";

/* Per-LC OCIP slots are plain vouchers with an `entities` list and their own quota. These fixtures are test data only. */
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
const used = async (code) => (await app.db.query("SELECT used FROM vouchers WHERE code=$1", [code])).rows[0].used;

test("entity restriction: another LC, a missing entity and a different case are handled", async () => {
  const wrong = await order("OCIP-TA", LC_B);
  assert.equal(wrong.status, 409); assert.equal(wrong.json.code, "voucher_wrong_entity");
  assert.equal((await order("OCIP-TA", null)).json.code, "voucher_wrong_entity");
  assert.equal(await used("OCIP-TA"), 0);
  const ok = await order("ocip-ta", "  test lc ALPHA ");
  assert.equal(ok.status, 200); assert.equal(ok.json.order.voucherCode, "OCIP-TA");
  assert.equal(await used("OCIP-TA"), 1);
  const v = (b) => api("POST", "/api/vouchers/validate", { package: "ocip", ...b });
  assert.equal((await v({ code: "OCIP-TA", entity: LC_B })).json.reason, "voucher_wrong_entity");
  assert.equal((await v({ code: "OCIP-TA" })).json.reason, "voucher_wrong_entity");
  const good = await v({ code: "OCIP-TA", entity: LC_A });
  assert.equal(good.json.valid, true); assert.equal(good.json.slotsLeft, 1);
});

test("a voucher without entities, and the generic OCIP voucher, still work for any entity", async () => {
  assert.equal((await order("OCIP", LC_A)).status, 200);
  assert.equal((await order("OCIP", null)).status, 200);
  assert.equal((await api("POST", "/api/vouchers/validate", { code: "OCIP", package: "ocip" })).json.valid, true);
  assert.equal((await order("OCIP-TAB", LC_B)).status, 200);
});

test("per-LC quotas are independent", async () => {
  assert.equal((await order("OCIP-TB", LC_B)).status, 200); // TB quota 1
  const full = await order("OCIP-TB", LC_B);
  assert.equal(full.status, 409); assert.equal(full.json.code, "voucher_exhausted");
  assert.equal((await order("OCIP-TA", LC_A)).status, 200); // TA had 1 left, unaffected by TB
  assert.equal((await order("OCIP-TA", LC_A)).json.code, "voucher_exhausted");
  const slots = (await api("GET", "/api/slots")).json.voucherSlots;
  assert.equal(slots["OCIP-TA"], 0); assert.equal(slots["OCIP-TB"], 0);
});

test("a cancelled order and an expired order give the LC slot back; a paid one keeps it", async () => {
  const before = await used("OCIP-TAB");
  const a = await order("OCIP-TAB", LC_A);
  assert.equal(a.status, 200); assert.equal(await used("OCIP-TAB"), before + 1);
  const c = await api("POST", `/api/orders/${a.json.order.code}/cancel`, {}, { "x-order-token": a.json.pollToken });
  assert.equal(c.status, 200); assert.equal(await used("OCIP-TAB"), before);
  const b = await order("OCIP-TAB", LC_B);
  assert.equal(b.status, 200); assert.equal(await used("OCIP-TAB"), before + 1);
  clock += (Number(SITE.reviewHoldDays) + 1) * 86400000; // a registration waits for the OC review this long
  try {
    assert.equal((await api("POST", "/api/orders", { kind: "registration", customer: { name: "T", email: "tick-ocip@example.org" }, registration: { package: "night" } })).status, 200);
    assert.equal(await used("OCIP-TAB"), 0); // every unpaid hold, including earlier tests', expired
  } finally { clock = clockStart; }
  const p = await order("OCIP-TAB", LC_A);
  await armPayment(app.db, p.json.order.code, { provider: "mock" }); // stands in for the OC approval e-mail with the QR
  await api("POST", "/api/payments/webhook/mock", { txnId: "OC-1", amount: p.json.order.chargeAmount, currency: "vnd", content: p.json.order.code },
    { "x-signature": app.svc.sign(JSON.stringify({ txnId: "OC-1", amount: p.json.order.chargeAmount, currency: "vnd", content: p.json.order.code })) });
  clock += (Number(SITE.reviewHoldDays) + 1) * 86400000; // a registration waits for the OC review this long
  try {
    await api("POST", "/api/orders", { kind: "registration", customer: { name: "T", email: "tick-ocip2@example.org" }, registration: { package: "night" } });
    assert.equal(await used("OCIP-TAB"), 1);
  } finally { clock = clockStart; }
});

test("concurrent orders for the last LC slot cannot oversell", async () => {
  SITE.vouchers.push(mkV("OCIP-TC", [LC_A], 1));
  await seed(app.db);
  const rs = await Promise.all(Array.from({ length: 15 }, () => order("OCIP-TC", LC_A)));
  assert.equal(rs.filter((r) => r.status === 200).length, 1);
  for (const r of rs.filter((x) => x.status !== 200)) { assert.equal(r.status, 409); assert.equal(r.json.code, "voucher_exhausted"); }
  assert.equal(await used("OCIP-TC"), 1);
});

test("admin vouchers endpoint: auth and numbers", async () => {
  assert.equal((await api("GET", "/api/admin/vouchers")).status, 401);
  assert.equal((await api("GET", "/api/admin/vouchers", null, { Authorization: "Bearer wrong" })).status, 401);
  const r = await api("GET", "/api/admin/vouchers", null, { Authorization: `Bearer ${ADMIN}` });
  assert.equal(r.status, 200);
  await app.db.query("UPDATE vouchers SET used=0 WHERE code='OCIP-TB'");
  assert.equal((await order("OCIP-TB", LC_B)).status, 200);
  const r2 = await api("GET", "/api/admin/vouchers", null, { Authorization: `Bearer ${ADMIN}` });
  const by = Object.fromEntries(r2.json.vouchers.map((v) => [v.code, v]));
  const tb = by["OCIP-TB"];
  assert.deepEqual({ code: tb.code, label: tb.label, entities: tb.entities, quota: tb.quota, used: tb.used, left: tb.left }, { code: "OCIP-TB", label: "OCIP-TB", entities: [LC_B], quota: 1, used: 1, left: 0 });
  assert.equal(tb.type, "unlock"); assert.deepEqual(tb.appliesTo, ["ocip"]);
  assert.equal(by["OCIP"].quota, null); assert.equal(by["OCIP"].left, null); assert.equal(by["OCIP"].entities, null);
  assert.equal(by["OCIP-TC"].left, 0);
});
