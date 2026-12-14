import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp, validateProductionConfig } from "../src/server.js";
import { createMailer } from "../src/mail.js";
import { SITE } from "../src/catalog.js";
import {
  hmacHex, createSignatureString, ipnSignatureString, signPay2sIpn, createPay2sCollection, pay2sState, pay2sConfig, parsePay2sIpn, verifyPay2sIpn
} from "../src/pay2s.js";
import { openDbForTest, closeTestDbs, armPayment } from "./helpers.js";

SITE.roundsNowOverride = "2026-12-17T10:00:00+07:00";
const NOW = Date.parse("2026-12-17T10:00:00+07:00");

/* Fake values only. */
const KEYS = {
  PAY2S_PARTNER_CODE: "PTEST",
  PAY2S_ACCESS_KEY: "access_test_key",
  PAY2S_SECRET_KEY: "secret_test_key",
  PAY2S_BANK_ID: "TCB",
  PAY2S_ACCOUNT_NO: "19037000001",
  PAY2S_IPN_URL: "https://example.org/api/payments/webhook/pay2s"
};
const ENV = {
  NODE_ENV: "test", PAYMENT_PROVIDER: "mock", BANK_ACCOUNT_NO: "0000000000", BANK_ACCOUNT_NAME: "TEST ACCOUNT", SITE_URL: "https://example.org",
  ORDER_RATE_LIMIT: "1000", LOOKUP_RATE_LIMIT: "1000", PAY2S_IPN_RATE_LIMIT: "1000", ...KEYS
};

let mode = "ok"; // what the stub Pay2S answers
let createCalls = [];
const stubFetch = async (url, init) => {
  const sent = JSON.parse(init.body);
  createCalls.push({ url, sent });
  const base = {
    resultCode: 0, message: "ok", partnerCode: sent.partnerCode, orderId: sent.orderId, requestId: sent.requestId,
    amount: sent.amount, orderInfo: "PTESTMEMO" + sent.orderId.slice(-8), qrList: [{ account_number: KEYS.PAY2S_ACCOUNT_NO, bank_id: "TCB" }]
  };
  const bad = {
    amount: { amount: sent.amount + 1 }, order: { orderId: "OTHER1" }, partner: { partnerCode: "EVIL" },
    account: { qrList: [{ account_number: "99999999" }] }, code: { resultCode: 1005 }
  }[mode] || {};
  return new Response(JSON.stringify({ ...base, ...bad }), { status: 200, headers: { "Content-Type": "application/json" } });
};

let app, base, n = 0;
const rowOf = async (sql, params = []) => (await app.db.query(sql, params)).rows[0];
const api = async (method, path, body, headers = {}) => {
  const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, json, text };
};
const answers = () => ({
  form: "v2", package: "full", entity: "Hanoi", date_of_birth: "2003-05-17", gender: "Female", id_number: `0020${String(++n).padStart(8, "0")}`,
  social_link: "https://facebook.com/someone", function: "iGV", role: "Team Member", expected_role: "Team Leader", tshirt_size: "M",
  why_attend: "To learn.", contribution: "Plan for the next term.", agenda_expectation: "Good sessions.", tribe_expectation: "Meet people.",
  food_preference: "None", medical: "N/A", room_arrangement: "No preference", emergency_contact: "A Parent - 0900000000 - Mother",
  night_expectation: "Fun.", consent: true, ack_english: true
});
const place = (extra = {}) => api("POST", "/api/orders", {
  kind: "registration", customer: { name: `Pay Two S ${n + 1}`, email: `pay2s${n + 1}@example.org`, phone: "0900000000" }, registration: answers(), ...extra
});
/* Registration no longer starts a Pay2S collection. The IPN tests need a payable order, so this stands in for the later OC approval:
   it ties the placed order to Pay2S with a memo, as the e-mailed QR would. */
const placeArmed = async () => {
  const r = await place();
  assert.equal(r.status, 200, r.text);
  const memo = "PTESTMEMO" + r.json.order.code.slice(-8);
  await armPayment(app.db, r.json.order.code, { provider: "pay2s", memo });
  r.json.order.transferContent = memo;
  return r;
};
let txn = 0;
const ipn = (order, over = {}, secret = KEYS.PAY2S_SECRET_KEY) => signPay2sIpn({
  accessKey: KEYS.PAY2S_ACCESS_KEY, amount: order.amountMinor, extraData: "", message: "Success", orderId: order.code,
  orderInfo: order.transferContent, orderType: "pay2s", partnerCode: KEYS.PAY2S_PARTNER_CODE, payType: "qr", requestId: "REQ" + order.code,
  responseTime: "1765000000000", resultCode: 0, transId: `T${Date.now()}${++txn}`, ...over
}, secret);
const IPN = "/api/payments/webhook/pay2s";
const paymentsCount = async () => Number((await rowOf("SELECT COUNT(*)::int AS c FROM payments")).c);
const statusOf = async (code) => (await rowOf("SELECT status FROM orders WHERE code=$1", [code])).status;

before(async () => {
  app = createApp({ env: ENV, db: await openDbForTest(), mailer: createMailer(), now: () => NOW, roundsNow: () => NOW, fetchImpl: stubFetch });
  await new Promise((r) => app.server.listen(0, r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(async () => { app.server.close(); await closeTestDbs(); });

/* ---------- pure functions ---------- */

test("IPN without accessKey verifies with the configured one; a wrong accessKey is refused", () => {
  const f = { amount: 1, extraData: "", message: "m", orderId: "O", orderInfo: "I", orderType: "pay2s", partnerCode: KEYS.PAY2S_PARTNER_CODE,
    payType: "qr", requestId: "Q", responseTime: "9", resultCode: 0, transId: "T" };
  const sig = hmacHex(KEYS.PAY2S_SECRET_KEY, ipnSignatureString(f, KEYS.PAY2S_ACCESS_KEY));
  assert.equal(verifyPay2sIpn({ ...f, m2signature: sig }, ENV).ok, true);
  assert.equal(verifyPay2sIpn({ ...f, accessKey: "other", m2signature: sig }, ENV).ok, false);
});

test("HMAC-SHA256 hex vector", () => {
  assert.equal(hmacHex("key", "The quick brown fox jumps over the lazy dog"), "f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8");
});

test("signature strings use the documented field order", () => {
  const f = { accessKey: "A", amount: 10000, ipnUrl: "https://i", orderId: "O", orderInfo: "I", partnerCode: "P", redirectUrl: "https://r", requestId: "Q", requestType: "pay2s" };
  assert.equal(createSignatureString(f),
    "accessKey=A&amount=10000&bankAccounts=Array&ipnUrl=https://i&orderId=O&orderInfo=I&partnerCode=P&redirectUrl=https://r&requestId=Q&requestType=pay2s");
  const b = { accessKey: "A", amount: 1, extraData: "", message: "m", orderId: "O", orderInfo: "I", orderType: "t", partnerCode: "P", payType: "qr", requestId: "Q", responseTime: "9", resultCode: 0, transId: "T" };
  assert.equal(ipnSignatureString(b),
    "accessKey=A&amount=1&extraData=&message=m&orderId=O&orderInfo=I&orderType=t&partnerCode=P&payType=qr&requestId=Q&responseTime=9&resultCode=0&transId=T");
});

test("config state: off, partial, on", () => {
  assert.equal(pay2sState({}), "off");
  assert.equal(pay2sState({ PAY2S_PARTNER_CODE: "x" }), "partial");
  assert.equal(pay2sState(KEYS), "on");
  assert.equal(pay2sConfig({ ...KEYS, NODE_ENV: "production", REGION_SECRET: "r".repeat(32), PAY2S_API_URL: undefined }).apiBase, "https://payment.pay2s.vn");
  assert.throws(() => pay2sConfig({ ...KEYS, NODE_ENV: "production", REGION_SECRET: "r".repeat(32), PAY2S_API_URL: "https://evil.example" }));
  assert.throws(() => pay2sConfig({ ...KEYS, PAY2S_IPN_URL: "http://example.org/x" }));
});

/* ---------- create collection ---------- */

test("create collection: success returns the memo and signs the body", async () => {
  mode = "ok"; createCalls = [];
  const order = { code: "ILDABCDEFGH", amount: 1500000 };
  const r = await createPay2sCollection(order, ENV, stubFetch);
  assert.match(r.memo, /^[A-Za-z0-9]{6,40}$/);
  const sent = createCalls[0].sent;
  assert.equal(sent.signature, hmacHex(KEYS.PAY2S_SECRET_KEY, createSignatureString(sent)));
  assert.equal(sent.amount, 1500000);
});

test("create collection: mismatched amount, order, partner or account is rejected", async () => {
  for (const [m, re] of [["amount", /amount_mismatch/], ["order", /order_mismatch/], ["partner", /partner_mismatch/], ["account", /account_mismatch/], ["code", /rejected_1005/]]) {
    mode = m;
    await assert.rejects(createPay2sCollection({ code: "ILDABCDEFGH", amount: 1500000 }, ENV, stubFetch), re, m);
  }
  mode = "ok";
});

/* ---------- order creation ---------- */

test("registration creates no Pay2S collection and returns no payment payload", async () => {
  mode = "ok"; createCalls = [];
  const r = await place({ paymentMethod: "vietqr" });
  assert.equal(r.status, 200, r.text);
  assert.equal(createCalls.length, 0);
  assert.equal(r.json.payment, undefined);
  assert.equal(r.json.order.provider, "manual");
  assert.equal(r.json.order.status, "PENDING");
  assert.equal(r.json.order.transferContent, null);
  assert.ok(r.json.pollToken && r.json.next);
  assert.doesNotMatch(r.text, /qrUrl|vietqr\.io|accountNo|accountName|0000000000|TEST ACCOUNT/i);
});

test("a Pay2S failure cannot affect registration (the gateway is not called)", async () => {
  mode = "amount"; createCalls = [];
  const r = await place();
  assert.equal(r.status, 200, r.text);
  assert.equal(createCalls.length, 0);
  mode = "ok";
});

test("an international (IDG) order stays manual", async () => {
  mode = "ok"; createCalls = [];
  const r = await api("POST", "/api/orders", {
    kind: "registration", paymentMethod: "bank", customer: { name: "x", email: `idg${++n}@example.org`, phone: "+49 170 0000000" },
    registration: {
      form: "v2", package: "idg", first_name: "Anna", surname: "Meyer", date_of_birth: "2001-04-02", gender: "Female",
      social_platform: "Instagram", social_link: "https://instagram.com/anna", aiesec_country: "Germany", citizenship: "German", lc_oe_ig: "Berlin",
      function: "iGV", role: "Team Leader", commission: "iGT", tshirt_size: "M", join_fully: "yes", transport_support: "N/A",
      why_attend: "To learn.", contribution: "Plan.", agenda_expectation: "Good sessions.", needs_visa: "Yes", needs_invitation_letter: "No",
      visa_apply_place: "Berlin", organizing_expectation: "Smooth.", food_preference: "Vegetarian", medical: "N/A",
      room_arrangement: "I don't have any preference", tribe_expectation: "Fun.", accompany_preference: "Anyone",
      emergency_contact: "A Parent - +49 000 000 - Mother", arrive_date: "2027-01-26", arrive_time: "14:30", leave_date: "2027-01-31", leave_time: "20:00",
      night_expectation: "Fun.", consent: true, ack_english: true
    }
  });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.order.provider, "manual");
  assert.equal(createCalls.length, 0);
});

/* ---------- IPN ---------- */

test("IPN with a good signature pays the order exactly once; replay is idempotent", async () => {
  const { json } = await placeArmed();
  const o = json.order;
  const body = ipn(o);
  const a = await api("POST", IPN, body);
  assert.equal(a.status, 200);
  assert.deepEqual(a.json, { success: true });
  assert.equal(await statusOf(o.code), "PAID");
  const before = await paymentsCount();
  const b = await api("POST", IPN, body);
  assert.equal(b.status, 200);
  assert.deepEqual(b.json, { success: true });
  assert.equal(await paymentsCount(), before);
  // a different transaction for the already paid order is acknowledged and recorded as a duplicate, never paid twice
  const c = await api("POST", IPN, ipn(o));
  assert.equal(c.status, 200);
  assert.equal(await statusOf(o.code), "PAID");
  assert.equal((await rowOf("SELECT COUNT(*)::int AS c FROM payments WHERE order_code=$1 AND result='OK'", [o.code])).c, 1);
});

test("IPN with the wrong amount does not settle the order", async () => {
  const o = (await placeArmed()).json.order;
  const r = await api("POST", IPN, ipn(o, { amount: o.amountMinor - 1000 }));
  assert.equal(r.status, 200);
  assert.notEqual(await statusOf(o.code), "PAID");
});

test("bad signature: 401, no detail, no database change", async () => {
  const o = (await placeArmed()).json.order;
  const before = await paymentsCount();
  const r = await api("POST", IPN, ipn(o, {}, "wrong_secret"));
  assert.equal(r.status, 401);
  assert.deepEqual(r.json, { ok: false, error: "bad_signature" });
  assert.equal(await paymentsCount(), before);
  assert.equal(await statusOf(o.code), "PENDING");
});

test("a tampered field invalidates the signature", async () => {
  const o = (await placeArmed()).json.order;
  const good = ipn(o);
  for (const over of [{ amount: good.amount - 1 }, { orderId: "OTHER" }, { resultCode: 1 }, { orderInfo: "x" + good.orderInfo }]) {
    const r = await api("POST", IPN, { ...good, ...over });
    assert.equal(r.status, 401, JSON.stringify(over));
  }
  assert.equal(await statusOf(o.code), "PENDING");
});

test("cancel and unknown result codes are acknowledged without a state change", async () => {
  const o = (await placeArmed()).json.order;
  const before = await paymentsCount();
  for (const resultCode of [2, 1006]) {
    const r = await api("POST", IPN, ipn(o, { resultCode }));
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { success: true });
  }
  assert.equal(await paymentsCount(), before);
  assert.equal(await statusOf(o.code), "PENDING");
});

test("a notice for another partner code is rejected even when correctly signed", async () => {
  const o = (await placeArmed()).json.order;
  const r = await api("POST", IPN, ipn(o, { partnerCode: "OTHERP" }));
  assert.equal(r.status, 401);
  assert.equal(await statusOf(o.code), "PENDING");
  assert.equal(verifyPay2sIpn(ipn(o, { accessKey: "other" }), ENV).ok, false);
  assert.equal(parsePay2sIpn({ resultCode: 0, amount: "", transId: "x", orderId: "ILDX", orderInfo: "" }), null);
});

test("non-object body is rejected, unconfigured is 503", async () => {
  assert.equal((await api("POST", IPN, [1])).status, 400);
  const off = createApp({ env: { ...ENV, ...Object.fromEntries(Object.keys(KEYS).map((k) => [k, ""])) }, db: await openDbForTest(), mailer: createMailer() });
  await new Promise((r) => off.server.listen(0, r));
  try {
    const r = await fetch(`http://127.0.0.1:${off.server.address().port}${IPN}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    assert.equal(r.status, 503);
  } finally { off.server.close(); }
});

test("payment details never return a QR or bank block, even to the owner", async () => {
  const r = (await place()).json;
  const d = await api("GET", `/api/orders/${r.order.code}/payment`, undefined, { "X-Order-Token": r.pollToken });
  assert.equal(d.status, 200);
  assert.equal(d.json.payment, null);
  assert.doesNotMatch(d.text, /qrUrl|vietqr\.io|accountNo|accountName|0000000000/i);
});

/* ---------- production config ---------- */

test("production config: no gateway is required, but a started Pay2S setup must be complete", () => {
  const prod = { NODE_ENV: "production", REGION_SECRET: "r".repeat(32), SITE_URL: "https://example.org", ALLOWED_ORIGINS: "https://example.org" };
  assert.doesNotThrow(() => validateProductionConfig(prod)); // registration needs no gateway and no bank variable
  assert.doesNotThrow(() => validateProductionConfig({ ...prod, ...KEYS }));
  for (const k of ["PAY2S_PARTNER_CODE", "PAY2S_ACCESS_KEY", "PAY2S_SECRET_KEY", "PAY2S_BANK_ID", "PAY2S_ACCOUNT_NO", "PAY2S_IPN_URL"]) {
    const e = { ...prod, ...KEYS }; delete e[k];
    assert.throws(() => validateProductionConfig(e), (err) => err.message.includes(k) && !err.message.includes(KEYS.PAY2S_SECRET_KEY), k);
  }
  assert.throws(() => validateProductionConfig({ ...prod, ...KEYS, PAY2S_IPN_URL: "http://example.org/x" }), /https/);
  assert.throws(() => validateProductionConfig({ ...prod, PAY2S_REDIRECT_URL: "https://example.org" }), /Incomplete Pay2S/);
});

test("production needs mail settings unless MAIL_DISABLED=true", async () => {
  const prod = { NODE_ENV: "production", REGION_SECRET: "r".repeat(32), SITE_URL: "https://example.org", ALLOWED_ORIGINS: "https://example.org", BANK_ACCOUNT_NO: "123456", BANK_ACCOUNT_NAME: "TEST", ...KEYS };
  assert.throws(() => createApp({ env: prod, db: undefined }), /mailer/i);
  const a = createApp({ env: { ...prod, MAIL_DISABLED: "true" }, db: await openDbForTest(), storage: null });
  await a.ready;
  a.server.close();
});

test("MAIL_DISABLED sends nothing", async () => {
  let calls = 0;
  const m = createMailer({ disabled: true, resendApiKey: "re_test", from: "a@example.org", fetchImpl: async () => { calls++; return new Response("{}"); } });
  await m.send({ to: "x@example.org", subject: "Hello", text: "body" });
  assert.equal(calls, 0);
  assert.equal(m.sent.length, 0);
  const a = createApp({ env: { ...ENV, MAIL_DISABLED: "true" }, db: await openDbForTest() });
  await a.mailer.send({ to: "x@example.org", subject: "Hello", text: "body" });
  assert.equal(a.mailer.sent.length, 0);
});
