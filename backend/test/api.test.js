import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { openDbForTest as openDb, makeDbForTest as mkDb, closeTestDbs, signedRegionHeaders, armPayment } from "./helpers.js";
const row = async (db, sql, params = []) => (await db.query(sql, params)).rows[0];
const allRows = async (db, sql, params = []) => (await db.query(sql, params)).rows;
import { createMailer } from "../src/mail.js";
import { SITE } from "../src/catalog.js";
import { signPayos, signStripe, buildDynamicVietQr, crc16Ccitt, vndToUsdCents, bankDetails } from "../src/payments.js";

// Fees come from the site config, never hard-coded: the full delegate package (north) and its USD card charge.
const FULL_PRICE = SITE.packages.find((p) => p.id === "full").price;
const FULL_USD_CENTS = vndToUsdCents(FULL_PRICE, SITE.usdVndRate);

/* Round windows use their own clock so the promo clock below can stay in early December. Default: Round 1 / Group 3 (17 Dec 2026).
   Other apps created in this file pick the same moment from the non-production config override. */
const R1 = Date.parse("2026-12-17T10:00:00+07:00");
SITE.roundsNowOverride = "2026-12-17T10:00:00+07:00";
let ruleClock = R1;
let app, base, clock = Date.parse(SITE.promo.startsAt) + 3600000; // one hour into the promo window (taken from the site config)
const mailer = createMailer();
const PAYOS_KEY = "payos_checksum_test_key";
const SEPAY_KEY = "sepay_api_test_key";
const STRIPE_WH_SECRET = "whsec_test_stripe_secret";

before(async () => {
  app = createApp({
    env: {
      NODE_ENV: "test",
      WEBHOOK_SECRET: "s3cret",
      PAYMENT_PROVIDER: "mock",
      PAYOS_CHECKSUM_KEY: PAYOS_KEY,
      SEPAY_API_KEY: SEPAY_KEY,
      SEPAY_ACCOUNT_NO: "0000000002",
      STRIPE_WEBHOOK_SECRET: STRIPE_WH_SECRET,
      ORDER_RATE_LIMIT: "200",
      LOOKUP_RATE_LIMIT: "200",
      AUTH_IP_RATE_LIMIT: "200"
    },
    db: await openDb(),
    mailer,
    now: () => clock,
    roundsNow: () => ruleClock
  });
  await new Promise((r) => app.server.listen(0, r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(async () => { app.server.close(); await closeTestDbs(); });

const api = async (method, path, body, headers = {}) => {
  const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json() };
};
/* Registrations start no payment; this stands in for the OC approval step that ties the order to a gateway, so webhook tests can pay it. */
const arm = (code, opts = { provider: "mock" }) => armPayment(app.db, code, opts);
/* Ties a placed registration to the mock gateway and returns { order, payment: { transferContent } } as the e-mailed QR would carry. */
const withPay = async (r) => {
  await arm(r.order.code);
  r.payment = { transferContent: (await row(app.db, "SELECT transfer_content AS tc FROM orders WHERE code=$1", [r.order.code])).tc };
  return r;
};
const merch = (items, email = "a@example.org", extra = {}) => ({ kind: "merch", customer: { name: "An", email }, items, ...extra });
const webhook = (payload) => {
  const raw = JSON.stringify(payload);
  return api("POST", "/api/payments/webhook/mock", payload, { "x-signature": app.svc.sign(raw) });
};

test("price comes from the server, not from the browser", async () => {
  const r = await api("POST", "/api/orders", { ...merch([{ id: "tshirt", size: "M", qty: 2 }]), client_total: 1 });
  assert.equal(r.status, 200);
  assert.equal(r.json.order.amount, 300000);
  assert.match(r.json.order.code, /^ILD[2-9A-HJ-NP-Z]{8}$/);
  assert.equal(r.json.payment.transferContent, r.json.order.code);
});

test("rejects bad input and non-JSON Content-Type (415)", async () => {
  assert.equal((await api("POST", "/api/orders", merch([{ id: "nope", qty: 1 }]))).status, 400);
  assert.equal((await api("POST", "/api/orders", merch([{ id: "tshirt", qty: 1 }]))).status, 400);
  assert.equal((await api("POST", "/api/orders", merch([{ id: "keychain", qty: 999 }]))).status, 400);
  assert.equal((await api("POST", "/api/orders", merch([null]))).status, 400);
  assert.equal((await api("POST", "/api/orders", merch([{ id: "keychain", qty: 1 }], "not-an-email"))).status, 400);
  assert.equal((await api("POST", "/api/orders", merch([{ id: "keychain", qty: 1 }], "a@example.org", { paymentMethod: "crypto" }))).status, 400);
  const plain = await fetch(base + "/api/orders", { method: "POST", headers: { "Content-Type": "text/plain" }, body: JSON.stringify(merch([{ id: "keychain", qty: 1 }])) });
  assert.equal(plain.status, 415);
});

test("webhook: signature required", async () => {
  const r = await api("POST", "/api/payments/webhook/mock", { txnId: "X1", amount: 1000, content: "ILDAAAAAAAA" }, { "x-signature": "00" });
  assert.equal(r.status, 401);
});

test("payment flow: PENDING -> PAID, idempotent on retry, e-mail sent once", async () => {
  const o = (await api("POST", "/api/orders", merch([{ id: "keychain", qty: 2 }]))).json.order;
  const before = mailer.sent.length;
  const ok = await webhook({ txnId: "T-100", amount: o.amount, content: `NGUYEN VAN A chuyen khoan ${o.code.toLowerCase()}` });
  assert.equal(ok.json.result, "OK");
  assert.equal((await api("GET", `/api/orders/${o.code}?email=a@example.org`)).json.order.status, "PAID");
  const retry = await webhook({ txnId: "T-100", amount: o.amount, content: o.code });
  assert.equal(retry.json.duplicate, true);
  assert.equal(mailer.sent.length - before, 1);
});

test("amount mismatch goes to REVIEW, never auto-paid", async () => {
  const o = (await api("POST", "/api/orders", merch([{ id: "tshirt", size: "L", qty: 1 }]))).json.order;
  const r = await webhook({ txnId: "T-200", amount: o.amount - 1000, content: o.code });
  assert.equal(r.json.result, "UNDERPAID");
  assert.equal((await api("GET", `/api/orders/${o.code}?email=a@example.org`)).json.order.status, "REVIEW");
});

test("unmatched transfer and a second payment are recorded, not applied", async () => {
  assert.equal((await webhook({ txnId: "T-300", amount: 5000, content: "random" })).json.result, "UNMATCHED");
  const o = (await api("POST", "/api/orders", merch([{ id: "sticker", qty: 1 }]))).json.order;
  await webhook({ txnId: "T-301", amount: o.amount, content: o.code });
  assert.equal((await webhook({ txnId: "T-302", amount: o.amount, content: o.code })).json.result, "DUPLICATE_PAYMENT");
});

test("order lookup needs the matching e-mail", async () => {
  const o = (await api("POST", "/api/orders", merch([{ id: "sticker", qty: 1 }]))).json.order;
  assert.equal((await api("GET", `/api/orders/${o.code}?email=other@example.org`)).status, 404);
  assert.equal((await api("GET", `/api/orders/${o.code}`)).status, 404);
});

test("promo deal: slots enforced, max 1 pending per email, released on expiry", async () => {
  const deal = [{ id: "deal-spark", qty: 1 }];
  assert.equal((await api("POST", "/api/orders", merch(deal, "d0@example.org"))).status, 200);
  // Second pending promo order for same email blocked
  assert.equal((await api("POST", "/api/orders", merch(deal, "d0@example.org"))).status, 409);
  for (let i = 1; i < 5; i++) assert.equal((await api("POST", "/api/orders", merch(deal, `d${i}@example.org`))).status, 200);
  const sold = await api("POST", "/api/orders", merch(deal, "late@example.org"));
  assert.equal(sold.status, 409);
  assert.equal(sold.json.code, "sold_out");
  clock += 31 * 60000; // holds expire
  assert.equal((await api("POST", "/api/orders", merch(deal, "again@example.org"))).status, 200);
  clock -= 31 * 60000;
});

test("promo deal outside its window is refused", async () => {
  const saved = clock;
  clock = Date.parse(SITE.promo.startsAt) - 7 * 86400000;
  const r = await api("POST", "/api/orders", merch([{ id: "deal-flame", qty: 1 }]));
  clock = saved;
  assert.equal(r.status, 409);
  assert.equal(r.json.code, "promo_closed");
});

test("passwordless sign-in: unforgeable check-in QR only in /api/me, unpaid order cannot shadow PAID registration", async () => {
  const email = "delegate@example.org";
  const reg = await api("POST", "/api/orders", { kind: "registration", customer: { name: "Delegate", email }, registration: { package: "full", why_attend: "learn", photo: { data: "AAAA" } } });
  assert.equal(reg.json.order.amount, FULL_PRICE);
  assert.equal((await api("GET", "/api/me")).status, 401);
  const link = (await api("POST", "/api/auth/request", { email })).json.devLink;
  const token = link.split("#verify=")[1];
  const v = await api("POST", "/api/auth/verify", { token });
  assert.equal(v.status, 200);
  assert.equal((await api("POST", "/api/auth/verify", { token })).status, 400); // reuse refused
  const auth = { Authorization: `Bearer ${v.json.session}` };
  let me = (await api("GET", "/api/me", null, auth)).json;
  assert.equal(me.orders.length, 1);
  assert.equal(me.checkIn, null);
  assert.equal(me.registration.data.photo, undefined); // inline photo never stored

  await arm(reg.json.order.code);
  await webhook({ txnId: "T-400", amount: FULL_PRICE, content: reg.json.order.code });
  // Unauthenticated order lookup must NOT expose checkIn token
  const pubLookup = await api("GET", `/api/orders/${reg.json.order.code}?email=${email}`);
  assert.equal(pubLookup.json.order.status, "PAID");
  assert.equal(pubLookup.json.order.checkIn, null);

  // Authenticated /api/me exposes high-entropy check-in QR payload
  me = (await api("GET", "/api/me", null, auth)).json;
  assert.match(me.checkIn.qrPayload, new RegExp(`^ILEAD27:${reg.json.order.code}:[0-9a-f]{24}$`));

  // Attacker creating an unpaid registration for victim's email must NOT shadow PAID registration
  await api("POST", "/api/orders", { kind: "registration", customer: { name: "Fake", email }, registration: { package: "night", why_attend: "spam" } });
  me = (await api("GET", "/api/me", null, auth)).json;
  assert.equal(me.registration.orderCode, reg.json.order.code);
});

test("a signed-in user cannot order under someone else's e-mail", async () => {
  const link = (await api("POST", "/api/auth/request", { email: "me@example.org" })).json.devLink;
  const s = (await api("POST", "/api/auth/verify", { token: link.split("#verify=")[1] })).json.session;
  const r = await api("POST", "/api/orders", merch([{ id: "sticker", qty: 1 }], "victim@example.org"), { Authorization: `Bearer ${s}` });
  assert.equal(r.status, 403);
});

test("sign-in requests are rate limited", async () => {
  let last;
  for (let i = 0; i < 6; i++) last = await api("POST", "/api/auth/request", { email: "spam@example.org" });
  assert.equal(last.status, 429);
});

test("dev simulator pays an order through the same path as the real webhook", async () => {
  const o = (await api("POST", "/api/orders", merch([{ id: "keychain", qty: 1 }], "sim@example.org"))).json.order;
  assert.equal((await api("POST", "/api/dev/simulate-payment", { code: o.code, email: "sim@example.org" })).json.result, "OK");
});

/* ==================== Real Payment Gateway Security Tests ==================== */

test("payOS: matches provider_ref first, blocks memo hijack, verifies HMAC-SHA256 & signed data.code", async () => {
  let seq = 1000;
  const fakeFetch = async (_url, init) => {
    const reqBody = JSON.parse(init.body);
    const data = { orderCode: reqBody.orderCode, checkoutUrl: `https://pay.payos.vn/web/${++seq}`, accountNumber: "0000000002", accountName: "ILEAD", description: reqBody.description };
    return { ok: true, status: 200, json: async () => ({ code: "00", data, signature: signPayos(data, PAYOS_KEY) }) };
  };
  const pApp = createApp({
    env: { NODE_ENV: "test", PAYMENT_PROVIDER: "payos", PAYOS_CLIENT_ID: "cid", PAYOS_API_KEY: "akey", PAYOS_CHECKSUM_KEY: PAYOS_KEY },
    db: await openDb(), mailer: createMailer(), fetchImpl: fakeFetch, now: () => clock
  });
  await new Promise((r) => pApp.server.listen(0, r));
  const pBase = `http://127.0.0.1:${pApp.server.address().port}`;
  const pApi = async (m, p, b, h = {}) => {
    const r = await fetch(pBase + p, { method: m, headers: { "Content-Type": "application/json", ...h }, body: b ? JSON.stringify(b) : undefined });
    return { status: r.status, json: await r.json() };
  };
  try {
    // Ping test
    const pingData = { orderCode: 123, amount: 3000, description: "VQRIO123" };
    const pingRes = await pApi("POST", "/api/payments/webhook/payos", { code: "00", success: true, data: pingData, signature: signPayos(pingData, PAYOS_KEY) });
    assert.equal(pingRes.json.ping, true);

    // Bad signature rejected
    assert.equal((await pApi("POST", "/api/payments/webhook/payos", { code: "00", success: true, data: pingData, signature: "deadbeef" })).status, 401);

    // Signed inner data.code != "00" ignored even if outer code is "00"
    const failedData = { orderCode: 555, code: "09", amount: 25000, description: "FAILED" };
    assert.equal((await pApi("POST", "/api/payments/webhook/payos", { code: "00", success: true, data: failedData, signature: signPayos(failedData, PAYOS_KEY) })).json.ignored, true);

    // Create two payOS orders; attacker tries memo hijack on Order A referencing Order B
    const oA = (await pApi("POST", "/api/orders", merch([{ id: "sticker", qty: 1 }], "a@example.org"))).json.order;
    const oB = (await pApi("POST", "/api/orders", merch([{ id: "tshirt", size: "M", qty: 1 }], "b@example.org"))).json.order;
    const refA = Number((await row(pApp.db, "SELECT provider_ref FROM orders WHERE code=$1", [oA.code])).provider_ref);
    const refB = Number((await row(pApp.db, "SELECT provider_ref FROM orders WHERE code=$1", [oB.code])).provider_ref);

    const hijack = { orderCode: refA, code: "00", amount: oA.amount, description: `HIJACK ${oB.code}`, reference: "FT-HIJACK" };
    const hRes = await pApi("POST", "/api/payments/webhook/payos", { code: "00", success: true, data: hijack, signature: signPayos(hijack, PAYOS_KEY) });
    assert.equal(hRes.json.result, "CONTENT_MISMATCH");
    // Victim's Order B MUST remain untouched (PENDING)
    assert.equal((await pApi("GET", `/api/orders/${oB.code}?email=b@example.org`)).json.order.status, "PENDING");

    // Legitimate payOS payment confirms Order B
    const legit = { orderCode: refB, code: "00", amount: oB.amount, description: oB.code, reference: "FT-LEGIT" };
    const okRes = await pApi("POST", "/api/payments/webhook/payos", { code: "00", success: true, data: legit, signature: signPayos(legit, PAYOS_KEY) });
    assert.equal(okRes.json.result, "OK");
    assert.equal((await pApi("GET", `/api/orders/${oB.code}?email=b@example.org`)).json.order.status, "PAID");
  } finally {
    pApp.server.close();
  }
});

test("SePay: verifies Apikey, TCB account, transferType=in, returns {success:true}, and blocks cross-provider spoofing", async () => {
  const spApp = createApp({
    env: { NODE_ENV: "test", PAYMENT_PROVIDER: "sepay", SEPAY_API_KEY: SEPAY_KEY, SEPAY_ACCOUNT_NO: "0000000002" },
    db: await openDb(), mailer: createMailer(), now: () => clock
  });
  await new Promise((r) => spApp.server.listen(0, r));
  const spBase = `http://127.0.0.1:${spApp.server.address().port}`;
  const spApi = async (m, p, b, h = {}) => {
    const r = await fetch(spBase + p, { method: m, headers: { "Content-Type": "application/json", ...h }, body: b ? JSON.stringify(b) : undefined });
    return { status: r.status, json: await r.json() };
  };
  try {
    const o = (await spApi("POST", "/api/orders", merch([{ id: "keychain", qty: 2 }], "sepay@example.org"))).json.order;
    assert.equal(o.provider, "sepay");

    // Wrong / missing key -> 401
    assert.equal((await spApi("POST", "/api/payments/webhook/sepay", { id: 1, transferType: "in", accountNumber: "0000000002", transferAmount: o.amount, content: o.code })).status, 401);
    // Outgoing ignored
    assert.equal((await spApi("POST", "/api/payments/webhook/sepay", { id: 2, transferType: "out", accountNumber: "0000000002", transferAmount: o.amount, content: o.code }, { Authorization: `Apikey ${SEPAY_KEY}` })).json.ignored, true);
    // Wrong account ignored
    assert.equal((await spApi("POST", "/api/payments/webhook/sepay", { id: 3, transferType: "in", accountNumber: "9999999999", transferAmount: o.amount, content: o.code }, { Authorization: `Apikey ${SEPAY_KEY}` })).json.ignored, true);

    // Valid incoming TCB transfer confirms SePay order and returns { success: true }
    const ok = await spApi("POST", "/api/payments/webhook/sepay", {
      id: 4001, transferType: "in", accountNumber: "0000000002", transferAmount: o.amount, content: `TCB ${o.code}`
    }, { Authorization: `Apikey ${SEPAY_KEY}` });
    assert.equal(ok.status, 200);
    assert.equal(ok.json.success, true);
    assert.equal(ok.json.result, "OK");
    assert.equal((await spApi("GET", `/api/orders/${o.code}?email=sepay@example.org`)).json.order.status, "PAID");

    // Cross-provider spoofing: SePay transfer mentioning a card/mock order MUST NOT mutate that order
    const cardOrder = (await spApi("POST", "/api/orders", merch([{ id: "sticker", qty: 1 }], "card@example.org", { paymentMethod: "card" }))).json.order;
    const cross = await spApi("POST", "/api/payments/webhook/sepay", {
      id: 4002, transferType: "in", accountNumber: "0000000002", transferAmount: cardOrder.amount, content: cardOrder.code
    }, { Authorization: `Apikey ${SEPAY_KEY}` });
    assert.equal(cross.json.result, "PROVIDER_MISMATCH");
    assert.equal((await spApi("GET", `/api/orders/${cardOrder.code}?email=card@example.org`)).json.order.status, "PENDING");
  } finally {
    spApp.server.close();
  }
});

test("Stripe (Link + Credit Card, shop orders): unique sessions, replay & duplicate-t checks, currency check, livemode in prod", async () => {
  let sid = 0;
  const stripeCalls = [];
  const fakeFetch = async (url, init) => {
    stripeCalls.push({ url, body: init.body });
    const id = `cs_test_${++sid}`;
    return { ok: true, status: 200, json: async () => ({ id, url: `https://checkout.stripe.com/c/pay/${id}` }) };
  };
  const sApp = createApp({
    env: { NODE_ENV: "test", STRIPE_SECRET_KEY: "sk_test_123", STRIPE_WEBHOOK_SECRET: STRIPE_WH_SECRET, STRIPE_CURRENCY: "usd", USD_VND_RATE: "25000" },
    db: await openDb(), mailer: createMailer(), fetchImpl: fakeFetch, now: () => clock
  });
  await new Promise((r) => sApp.server.listen(0, r));
  const sBase = `http://127.0.0.1:${sApp.server.address().port}`;
  const sApi = async (m, p, b, h = {}) => {
    const r = await fetch(sBase + p, { method: m, headers: { "Content-Type": "application/json", ...h }, body: b ? JSON.stringify(b) : undefined });
    return { status: r.status, json: await r.json() };
  };

  try {
    const c1 = await sApi("POST", "/api/orders", merch([{ id: "sticker", qty: 1 }], "intl1@example.org", { paymentMethod: "card" }));
    assert.equal(c1.status, 200);
    assert.equal(c1.json.payment.provider, "stripe");
    assert.equal(c1.json.payment.sessionId, "cs_test_1");
    assert.equal(c1.json.order.currency, "usd");
    const USD1 = vndToUsdCents(c1.json.order.amount, "25000");
    assert.equal(c1.json.order.chargeAmount, USD1);
    assert.match(stripeCalls[0].body, /payment_method_types%5B0%5D=card/);
    assert.match(stripeCalls[0].body, /payment_method_types%5B1%5D=link/);

    const o1 = c1.json.order;
    const nowSec = Math.floor(clock / 1000);

    // Replay attack (10 min old) & duplicate t= rejected
    const ev1 = { livemode: false, type: "checkout.session.completed", data: { object: { id: "cs_test_1", payment_intent: "pi_1", payment_status: "paid", amount_total: USD1, currency: "usd", client_reference_id: o1.code } } };
    const raw1 = JSON.stringify(ev1);
    assert.equal((await sApi("POST", "/api/payments/webhook/stripe", ev1, { "stripe-signature": `t=${nowSec - 600},v1=${signStripe(raw1, nowSec - 600, STRIPE_WH_SECRET)}` })).status, 401);
    assert.equal((await sApi("POST", "/api/payments/webhook/stripe", ev1, { "stripe-signature": `t=${nowSec},t=${nowSec},v1=${signStripe(raw1, nowSec, STRIPE_WH_SECRET)}` })).status, 401);

    // Wrong currency -> REVIEW
    const eurEv = { livemode: false, type: "checkout.session.completed", data: { object: { id: "cs_test_1", payment_intent: "pi_eur", payment_status: "paid", amount_total: USD1, currency: "eur", client_reference_id: o1.code } } };
    const eurRaw = JSON.stringify(eurEv);
    assert.equal((await sApi("POST", "/api/payments/webhook/stripe", eurEv, { "stripe-signature": `t=${nowSec},v1=${signStripe(eurRaw, nowSec, STRIPE_WH_SECRET)}` })).json.result, "CURRENCY_MISMATCH");

    // Second order with unique session cs_test_2 -> PAID
    const c2 = await sApi("POST", "/api/orders", merch([{ id: "sticker", qty: 2 }], "intl2@example.org", { paymentMethod: "card" }));
    const o2 = c2.json.order;
    assert.equal(c2.json.payment.sessionId, "cs_test_2");
    const okEv = { livemode: false, type: "checkout.session.completed", data: { object: { id: "cs_test_2", payment_intent: "pi_ok_2", payment_status: "paid", amount_total: o2.chargeAmount, currency: "usd", client_reference_id: o2.code } } };
    const okRaw = JSON.stringify(okEv);
    const okRes = await sApi("POST", "/api/payments/webhook/stripe", okEv, { "stripe-signature": `t=${nowSec},v1=${signStripe(okRaw, nowSec, STRIPE_WH_SECRET)}` });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.json.result, "OK");
    assert.equal((await sApi("GET", `/api/orders/${o2.code}?email=intl2@example.org`)).json.order.status, "PAID");
  } finally {
    sApp.server.close();
  }
});

test("fail-closed production config: rejects unset NODE_ENV, incomplete keys, HTTP SITE_URL, and Stripe test events", async () => {
  // Unset NODE_ENV or staging fails closed
  assert.throws(() => createApp({ env: {}, db: mkDb(), mailer: createMailer() }));
  assert.throws(() => createApp({ env: { NODE_ENV: "staging" }, db: mkDb(), mailer: createMailer() }));
  // Partial payOS keys rejected
  assert.throws(() => createApp({ env: { NODE_ENV: "production", REGION_SECRET: "r".repeat(32), PAYOS_CHECKSUM_KEY: PAYOS_KEY, SITE_URL: "https://ilead.vn", ALLOWED_ORIGINS: "https://ilead.vn" }, db: mkDb(), mailer: createMailer() }));
  // Partial Stripe keys rejected
  assert.throws(() => createApp({ env: { NODE_ENV: "production", REGION_SECRET: "r".repeat(32), STRIPE_SECRET_KEY: "sk_live_x", SITE_URL: "https://ilead.vn", ALLOWED_ORIGINS: "https://ilead.vn" }, db: mkDb(), mailer: createMailer() }));
  // HTTP SITE_URL rejected in prod
  assert.throws(() => createApp({ env: { NODE_ENV: "production", REGION_SECRET: "r".repeat(32), SEPAY_API_KEY: SEPAY_KEY, SITE_URL: "http://ilead.vn", ALLOWED_ORIGINS: "https://ilead.vn" }, db: mkDb(), mailer: createMailer() }));

  // Valid prod config starts, hides mock routes, and ignores Stripe livemode=false events
  const pApp = createApp({
    env: {
      NODE_ENV: "production", REGION_SECRET: "r".repeat(32),
      BANK_ACCOUNT_NO: "0000000001", BANK_ACCOUNT_NAME: "TEST ACCOUNT",
      SEPAY_API_KEY: SEPAY_KEY,
      STRIPE_SECRET_KEY: "sk_live_test",
      STRIPE_WEBHOOK_SECRET: STRIPE_WH_SECRET,
      SITE_URL: "https://ilead2027.vn",
      ALLOWED_ORIGINS: "https://ilead2027.vn"
    },
    db: await openDb(),
    mailer: createMailer(),
    now: () => clock
  });
  await new Promise((r) => pApp.server.listen(0, r));
  const pBase = `http://127.0.0.1:${pApp.server.address().port}`;
  try {
    assert.equal((await fetch(pBase + "/api/payments/webhook/mock", { method: "POST", body: "{}" })).status, 404);
    assert.equal((await fetch(pBase + "/api/dev/simulate-payment", { method: "POST", body: "{}" })).status, 404);
    const nowSec = Math.floor(clock / 1000);
    const testEv = { livemode: false, type: "checkout.session.completed", data: { object: { id: "cs_test_9", payment_intent: "pi_9", payment_status: "paid", amount_total: 1000, currency: "usd" } } };
    const raw = JSON.stringify(testEv);
    const r = await fetch(pBase + "/api/payments/webhook/stripe", {
      method: "POST",
      headers: { "Content-Type": "application/json", "stripe-signature": `t=${nowSec},v1=${signStripe(raw, nowSec, STRIPE_WH_SECRET)}` },
      body: raw
    });
    assert.equal((await r.json()).ignored, true);
  } finally {
    pApp.server.close();
  }
});

test("EXPIRED order stays EXPIRED on repeated late payments (released promo slot never bypassed)", async () => {
  const created = await api("POST", "/api/orders", merch([{ id: "deal-duo", qty: 1 }], "late-buyer@example.org"));
  assert.equal(created.status, 200);
  const o = created.json.order;
  clock += 31 * 60000; // expire hold and release deal slot
  const late1 = await webhook({ txnId: "LATE-1", amount: o.amount, content: o.code });
  assert.equal(late1.json.result, "LATE");
  assert.equal((await api("POST", "/api/orders/lookup", { code: o.code, email: "late-buyer@example.org" })).json.order.status, "EXPIRED");
  // Second late payment must STILL not transition EXPIRED -> PAID
  const late2 = await webhook({ txnId: "LATE-2", amount: o.amount, content: o.code });
  assert.equal(late2.json.result, "LATE");
  assert.equal((await api("POST", "/api/orders/lookup", { code: o.code, email: "late-buyer@example.org" })).json.order.status, "EXPIRED");
  clock -= 31 * 60000;
});

test("opaque X-Order-Token status polling (zero PII) & POST /api/auth/logout session revocation", async () => {
  const created = await api("POST", "/api/orders", merch([{ id: "keychain", qty: 1 }], "poll@example.org"));
  const { order, pollToken } = created.json;
  assert.match(pollToken, /^[0-9a-f]{64}$/);
  // Wrong/missing token -> 404
  assert.equal((await api("GET", `/api/orders/${order.code}/status`)).status, 404);
  assert.equal((await api("GET", `/api/orders/${order.code}/status`, null, { "X-Order-Token": "0".repeat(64) })).status, 404);
  // Valid token -> minimal non-PII status (no email field)
  const st = await api("GET", `/api/orders/${order.code}/status`, null, { "X-Order-Token": pollToken });
  assert.equal(st.status, 200);
  assert.equal(st.json.order.status, "PENDING");
  assert.equal(st.json.order.email, undefined);

  // Logout revokes session token
  const link = (await api("POST", "/api/auth/request", { email: "logout@example.org" })).json.devLink;
  const s = (await api("POST", "/api/auth/verify", { token: link.split("#verify=")[1] })).json.session;
  assert.equal((await api("GET", "/api/me", null, { Authorization: `Bearer ${s}` })).status, 200);
  assert.equal((await api("POST", "/api/auth/logout", {}, { Authorization: `Bearer ${s}` })).json.revoked, true);
  assert.equal((await api("GET", "/api/me", null, { Authorization: `Bearer ${s}` })).status, 401);
});

test("production requires RESEND_API_KEY + MAIL_FROM when no custom mailer is injected", () => {
  assert.throws(() => createApp({
    env: {
      NODE_ENV: "production", REGION_SECRET: "r".repeat(32),
      SEPAY_API_KEY: SEPAY_KEY,
      SITE_URL: "https://ilead2027.vn",
      ALLOWED_ORIGINS: "https://ilead2027.vn"
    },
    db: mkDb()
  }));
});

test("Dynamic VietQR payload uses EMVCo 010212 (amount locked), TCB BIN 970407, exact Tag 54 amount, and valid CRC-16", async () => {
  const r = await api("POST", "/api/orders", merch([{ id: "tshirt", size: "M", qty: 1 }], "qr@example.org"));
  assert.equal(r.status, 200);
  const p = r.json.payment;
  assert.equal(p.amountLocked, true);
  assert.equal(p.bin, "970407");
  assert.ok(p.qrCode.startsWith("000201010212"), "must use Dynamic QR (010212) to lock amount");
  assert.ok(p.qrCode.includes("970407") && p.qrCode.includes(bankDetails({ NODE_ENV: "test" }).accountNo));
  assert.ok(p.qrCode.includes("5406150000"), "must embed exact Tag 54 amount");
  assert.ok(p.qrCode.includes(r.json.order.code));
  const withoutCrc = p.qrCode.slice(0, -4);
  assert.equal(p.qrCode.slice(-4), crc16Ccitt(withoutCrc));
  // Verify standalone builder matches
  assert.equal(buildDynamicVietQr({ bankCode: "TCB", accountNo: bankDetails({ NODE_ENV: "test" }).accountNo, amount: 150000, addInfo: r.json.order.code }), p.qrCode);
});

/* ==================== Rounds, vouchers, Half, Award Night, Group 3, transfer content ==================== */

import { buildTransferContent, normalizeContent } from "../src/transfer.js";

const reg = (pkg, over = {}, customer = {}, extra = {}) => ({
  kind: "registration",
  customer: { name: "Test Person", email: `t${Math.random().toString(36).slice(2, 9)}@example.org`, ...customer },
  registration: { package: pkg, ...over },
  ...extra
});
const pkgOf = (id) => SITE.packages.find((p) => p.id === id);
const at = (iso) => { ruleClock = Date.parse(iso); };

test("config: fee policy prices, bank account and seeded vouchers", async () => {
  assert.equal(SITE.bank.bankCode, "TCB");
  assert.equal(SITE.bank.accountNo, undefined); assert.equal(SITE.bank.accountName, undefined); // account details come from the environment only
  assert.equal(SITE.idg.account.accountNo, ""); assert.equal(SITE.idg.account.cardNumber, undefined); // no real account in the repo
  assert.equal(SITE.idg.methods.bank, true); assert.equal(SITE.idg.methods.card, false);
  assert.deepEqual(
    ["full", "full-south", "half", "half-south", "early", "early-south", "ocip", "ocip-south", "group3", "group3-south"].map((id) => pkgOf(id).price),
    [3100000, 3050000, 1700000, 1650000, 2900000, 2850000, 2900000, 2850000, 3020000, 2920000]
  );
  assert.equal(pkgOf("night").price, 700000);
  for (const id of ["early", "group3", "night"]) assert.equal(pkgOf(id).priceConfirmed, true);
  assert.equal(pkgOf("idg").price, 7000000); assert.equal(pkgOf("idg").currency, "VND"); assert.equal(pkgOf("idg").minorUnit, 1); assert.equal(pkgOf("idg").priceMinor, 7000000);
  assert.equal(SITE.idg.feeUsd, undefined); assert.equal(SITE.idg.exchangeFeeUsd, undefined);
  assert.equal(SITE.idg.lateFineVnd, 450000);
  const rows = Object.fromEntries((await allRows(app.db, "SELECT code, quota FROM vouchers", [])).map((r) => [r.code, r.quota]));
  assert.deepEqual(rows, { OCIP: null, EARLYBIRD: null, IDGTIER1: 4, IDGTIER2: 7 });
});

test("open packages: one static list decides, with no date logic; Award Night, Full and Half are closed by it", async () => {
  const mk = (id, extra = {}) => api("POST", "/api/orders", reg(id, { half: "half1", group_code: "RND" + id.length, ...extra }));
  const saved = SITE.openPackages;
  SITE.openPackages = ["early", "ocip", "idg"]; // the setting in site-config.js (backend/site-config.js: openPackages)
  try {
    for (const when of ["2026-12-12T09:00:00+07:00", "2026-12-17T10:00:00+07:00", "2027-02-01T10:00:00+07:00"]) { // the date changes nothing
      at(when);
      for (const id of ["full", "full-south", "half", "night", "group3"]) {
        const r = await mk(id);
        assert.equal(r.status, 409, id); assert.equal(r.json.code, "round_closed", id);
        const q = await api("POST", "/api/quote", { registration: { package: id, form: "v2", half: "half1" } });
        assert.equal(q.json.code, "round_closed", `quote ${id}`);
      }
      let r = await mk("early");
      assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal(r.json.order.amount, 2900000);
      r = await mk("ocip");
      assert.equal(r.status, 200); assert.equal(r.json.order.amount, 2900000);
      assert.equal((await mk("idg", { nation: "Laos" })).status, 200);
    }
    const st = (await api("GET", "/api/rounds")).json;
    assert.equal(st.ok, true); assert.deepEqual(st.openPackages.sort(), ["early", "early-south", "ocip", "ocip-south"]);
    // the OC reopens a package by adding it to the list: no code change
    SITE.openPackages = [...SITE.openPackages, "night"];
    assert.equal((await mk("night")).status, 200);
  } finally { SITE.openPackages = saved; ruleClock = R1; }
});

test("vouchers/validate: price, reasons and package rules", async () => {
  const v = (b) => api("POST", "/api/vouchers/validate", b);
  let r = await v({ code: "idgtier1", package: "idg", delegateType: "idg" });
  assert.equal(r.status, 200); assert.equal(r.json.valid, true);
  // IDG is priced in VND: percent discounts are exact integers on the VND base
  assert.equal(pkgOf("idg").currency, "VND"); assert.equal(pkgOf("idg").price, 7000000); assert.equal(pkgOf("idg").priceMinor, 7000000);
  assert.equal(r.json.currency, "VND");
  assert.equal(r.json.basePrice, 7000000); assert.equal(r.json.price, 5600000); assert.equal(r.json.discount, 1400000);
  assert.equal(r.json.priceMinor, 5600000); assert.equal(r.json.minorUnit, 1);
  assert.equal(r.json.slotsLeft, 4);
  const d15v = (await v({ code: "IDGTIER2", package: "idg" })).json;
  assert.equal(d15v.currency, "VND"); assert.equal(d15v.basePrice, 7000000); assert.equal(d15v.price, 6300000); assert.equal(d15v.discount, 700000);
  assert.equal(d15v.slotsLeft, 7);
  assert.equal((await v({ code: "OCIP", package: "ocip" })).json.currency, "VND");
  try {
    at("2026-12-12T09:00:00+07:00"); // the Early Bird voucher is valid on 12 December only
    assert.equal((await v({ code: "EARLYBIRD", package: "early" })).json.price, 2900000);
    assert.equal((await v({ code: "EARLYBIRD", package: "early", region: "south" })).json.price, 2850000);
  } finally { ruleClock = R1; }

  r = await v({ code: "OCIP", package: "ocip", region: "south" });
  assert.equal(r.json.valid, true); assert.equal(r.json.package, "ocip-south"); assert.equal(r.json.price, 2850000);
  assert.equal((await v({ code: "OCIP", package: "ocip-south" })).json.price, 2850000);
  assert.equal((await v({ code: "OCIP", package: "ocip" })).json.price, 2900000);

  assert.equal((await v({ code: "NOPE", package: "full" })).json.reason, "voucher_unknown");
  assert.equal((await v({ code: "OCIP", package: "full" })).json.reason, "voucher_not_applicable");
  assert.equal((await v({ code: "IDGTIER1", package: "idg", delegateType: "vn" })).json.reason, "voucher_wrong_delegate");
  assert.equal((await v({ code: "", package: "full" })).json.reason, "voucher_missing");
  assert.equal((await v({ code: "OCIP", package: "bogus" })).status, 400);
  try {
    at("2026-12-01T10:00:00+07:00");
    assert.equal((await v({ code: "IDGTIER1", package: "idg" })).json.reason, "voucher_not_started");
    at("2027-01-05T10:00:00+07:00");
    assert.equal((await v({ code: "IDGTIER1", package: "idg" })).json.reason, "voucher_expired");
  } finally { ruleClock = R1; }
});

test("vouchers: price recomputed by the server; OCIP and Early Bird need no code, a code that does not apply is still refused", async () => {
  const mail = "ocip1@example.org";
  const none = await api("POST", "/api/orders", reg("ocip", {}, { email: mail }));
  assert.equal(none.status, 200, JSON.stringify(none.json)); assert.equal(none.json.order.amount, 2900000); assert.equal(none.json.order.voucherCode, null);
  const wrong = await api("POST", "/api/orders", reg("ocip", { voucher_code: "EARLYBIRD" }, { email: mail }));
  assert.equal(wrong.status, 409); assert.equal(wrong.json.code, "voucher_not_applicable");
  const ok = await api("POST", "/api/orders", { ...reg("ocip-south", {}, { email: mail }), voucherCode: "ocip", client_total: 1 });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.order.amount, 2850000);
  assert.equal(ok.json.order.voucherCode, "OCIP");
  assert.equal(ok.json.order.packageId, "ocip-south");
  // Early Bird: no code, and no quota stops it
  for (let i = 0; i < 6; i++) {
    const e = await api("POST", "/api/orders", reg("early", {}, { name: `Early Person ${i}`, email: `early${i}@example.org` }));
    assert.equal(e.status, 200, JSON.stringify(e.json)); assert.equal(e.json.order.amount, 2900000); assert.equal(e.json.order.packageId, "early");
  }
  // a voucher on a package without one is just ignored? no: a code that does not apply is refused
  assert.equal((await api("POST", "/api/orders", reg("full", { voucher_code: "IDGTIER1" }))).json.code, "voucher_not_applicable");
});

test("vouchers: quota exhaustion, then released on expiry and on cancel", async () => {
  const idg = (email) => reg("idg", { nation: "Vietnam", voucher_code: "IDGTIER1" }, { name: "Quota " + email.slice(0, 2), email });
  const left = async () => (await row(app.db, "SELECT quota - used AS n FROM vouchers WHERE code='IDGTIER1'", [])).n;
  const used = [];
  for (let i = 0; i < 4; i++) {
    const r = await api("POST", "/api/orders", idg(`q${i}@example.org`));
    assert.equal(r.status, 200); assert.equal(r.json.order.amount, 5600000);
    assert.equal(r.json.order.orderCurrency, "VND"); assert.equal(r.json.order.currency, "vnd"); assert.equal(r.json.order.chargeAmount, 5600000);
    used.push(r.json);
  }
  assert.equal(await left(), 0);
  const full = await api("POST", "/api/orders", idg("q9@example.org"));
  assert.equal(full.status, 409); assert.equal(full.json.code, "voucher_exhausted");
  assert.match(full.json.error, /slots/i);
  const val = await api("POST", "/api/vouchers/validate", { code: "IDGTIER1", package: "idg" });
  assert.equal(val.json.valid, false); assert.equal(val.json.reason, "voucher_exhausted");
  assert.equal((await api("GET", "/api/slots")).json.voucherSlots.IDGTIER1, 0);

  // cancel one pending order: its slot comes back (poll token proves ownership)
  const c = used[0];
  assert.equal((await api("POST", `/api/orders/${c.order.code}/cancel`, {}, { "x-order-token": "0".repeat(64) })).status, 404);
  const cancelled = await api("POST", `/api/orders/${c.order.code}/cancel`, {}, { "x-order-token": c.pollToken });
  assert.equal(cancelled.status, 200); assert.equal(cancelled.json.order.status, "EXPIRED");
  assert.equal(await left(), 1);
  assert.equal((await api("POST", "/api/orders", idg("q10@example.org"))).status, 200);
  assert.equal(await left(), 0);

  // the holds expire: all slots return
  clock += (Number(SITE.reviewHoldDays) + 1) * 86400000; // the review hold ends
  try {
    assert.equal((await api("POST", "/api/orders", reg("night", {}, { email: "tick@example.org" }))).status, 200); // runs expireStale
    assert.equal(await left(), 4);
  } finally { clock -= (Number(SITE.reviewHoldDays) + 1) * 86400000; }
});

test("vouchers: a paid order keeps its slot; one pending order per e-mail on a limited voucher", async () => {
  const email = "d15@example.org";
  const a = await api("POST", "/api/orders", reg("idg", { nation: "Laos", voucher_code: "IDGTIER2" }, { name: "Dee Fifteen", email }));
  assert.equal(a.status, 200);
  const again = await api("POST", "/api/orders", reg("idg", { nation: "Laos", voucher_code: "IDGTIER2" }, { name: "Dee Fifteen", email }));
  assert.equal(again.json.code, "voucher_pending");
  await arm(a.json.order.code);
  await webhook({ txnId: "V-1", amount: a.json.order.chargeAmount, currency: "vnd", content: a.json.order.code });
  clock += (Number(SITE.reviewHoldDays) + 1) * 86400000; // the review hold ends
  try {
    await api("POST", "/api/orders", reg("night", {}, { email: "tick2@example.org" }));
    assert.equal((await row(app.db, "SELECT used FROM vouchers WHERE code='IDGTIER2'", [])).used, 1);
  } finally { clock -= (Number(SITE.reviewHoldDays) + 1) * 86400000; }
});

test("Half Delegate: first or second half is required and stored on the order", async () => {
  const miss = await api("POST", "/api/orders", reg("half"));
  assert.equal(miss.status, 400); assert.equal(miss.json.code, "half_required");
  assert.equal((await api("POST", "/api/orders", reg("half", { half: "half3" }))).json.code, "half_required");
  const h1 = await api("POST", "/api/orders", reg("half", { half: "half1" }));
  assert.equal(h1.status, 200); assert.equal(h1.json.order.half, "half1"); assert.equal(h1.json.order.amount, 1700000);
  const h2 = await api("POST", "/api/orders", reg("half-south", { half: "half2" }));
  assert.equal(h2.json.order.half, "half2"); assert.equal(h2.json.order.amount, 1650000);
  assert.equal((await row(app.db, "SELECT half_choice FROM orders WHERE code=$1", [h2.json.order.code])).half_choice, "half2");
  // a full delegate never carries a half
  const f = await api("POST", "/api/orders", reg("full", { half: "half1" }));
  assert.equal(f.json.order.half, null);
  assert.equal(SITE.halves.map((h) => h.id).join(), "half1,half2");
});

test("Award Night is a standalone registration with its own flow", async () => {
  const email = "night-only@example.org";
  const r = await api("POST", "/api/orders", reg("night", { tshirt_size: "M", half: "half1", group_code: "ABCD" }, { name: "Night Guest", email }));
  assert.equal(r.status, 200);
  assert.equal(r.json.order.amount, 700000);
  assert.equal(r.json.order.half, null);
  const data = JSON.parse((await row(app.db, "SELECT data_json FROM registrations WHERE order_code=$1", [r.json.order.code])).data_json);
  assert.equal(data.tshirt_size, undefined); assert.equal(data.half, undefined); assert.equal(data.group_code, undefined);
  assert.equal(r.json.payment, undefined); assert.equal(r.json.order.transferContent, null);
  await arm(r.json.order.code);
  assert.equal((await api("POST", "/api/orders", reg("night", { voucher_code: "OCIP" }))).json.code, "voucher_not_applicable");
  // paying it works through the order code
  assert.equal((await webhook({ txnId: "N-1", amount: 700000, content: r.json.order.code })).json.result, "OK");
  // it never replaces a delegate registration in /api/me
  const delegate = await api("POST", "/api/orders", reg("full", {}, { name: "Del Egate", email }));
  await arm(delegate.json.order.code);
  await webhook({ txnId: "N-2", amount: delegate.json.order.amount, content: delegate.json.order.code });
  const link = (await api("POST", "/api/auth/request", { email })).json.devLink;
  const s = (await api("POST", "/api/auth/verify", { token: link.split("verify=")[1] })).json.session;
  const me = (await api("GET", "/api/me", null, { Authorization: `Bearer ${s}` })).json;
  assert.equal(me.registration.orderCode, delegate.json.order.code);
});

test("Group of 3: needs a group code or exactly 3 different names", async () => {
  at("2026-12-17T10:00:00+07:00");
  const g = (over) => api("POST", "/api/orders", reg("group3", over));
  assert.equal((await g({})).json.code, "group_required");
  assert.equal((await g({ group_members: ["Only One", "Only Two"] })).json.code, "group_invalid");
  assert.equal((await g({ group_members: ["Same Name", "same name", "Other Person"] })).json.code, "group_invalid");
  assert.equal((await g({ group_members: "Ann A\nBen B, Cat C" })).status, 200);
  assert.equal((await g({ group_code: "no" })).json.code, "group_invalid");
  for (let i = 0; i < 3; i++) assert.equal((await g({ group_code: "TEAMX1" })).status, 200);
  const fourth = await g({ group_code: "teamx1" });
  assert.equal(fourth.status, 409); assert.equal(fourth.json.code, "group_full");
});

test("transfer content follows the fee policy formats", () => {
  const c = (id, extra = {}, voucherCode) => buildTransferContent({ pkg: pkgOf(id), voucherCode, name: "Nguyen Van A", lc: "Hanoi", fn: "OCP", nation: "Vietnam", ...extra });
  assert.equal(c("full").content, "ILEAD 2027 Full Delegate North Nguyen Van A Hanoi OCP");
  assert.equal(c("full-south").content, "ILEAD 2027 Full Delegate South Nguyen Van A Hanoi OCP");
  assert.equal(c("half").content, "ILEAD 2027 Half Delegate North Nguyen Van A Hanoi OCP");
  assert.equal(c("half-south").content, "ILEAD 2027 Half Delegate South Nguyen Van A Hanoi OCP");
  assert.equal(c("early", {}, "EARLYBIRD").content, "ILEAD 2027 Early Bird Nguyen Van A Hanoi OCP");
  assert.equal(c("ocip-south", {}, "OCIP").content, "ILEAD 2027 OCIP Nguyen Van A Hanoi OCP");
  assert.equal(c("group3").content, "ILEAD 2027 Group 3 Nguyen Van A Hanoi OCP");
  assert.equal(c("idg").content, "ILEAD 2027 Standard IDG Nguyen Van A Vietnam");
  assert.deepEqual(c("idg").keys.map((k) => k), [normalizeContent("ILEAD 2027 Standard IDG Nguyen Van A Vietnam"), normalizeContent("ILEAD 2027 Standard IDG Package Nguyen Van A Vietnam")]);
  assert.equal(c("idg", {}, "IDGTIER1").content, "ILEAD 2027 IDGTIER1 Nguyen Van A Vietnam");
  assert.equal(c("idg", {}, "IDGTIER2").content, "ILEAD 2027 IDGTIER2 Nguyen Van A Vietnam");
  assert.equal(c("night"), null);
  assert.equal(c("full", { lc: "", fn: "" }).content, "ILEAD 2027 Full Delegate North Nguyen Van A");
  assert.equal(buildTransferContent({ pkg: pkgOf("full"), name: "Nguyen Van A", lc: "Hanoi", fn: "OCP" }, "late").content, "ILEAD 2027 Late Full Delegate North Nguyen Van A Hanoi OCP");
  assert.equal(normalizeContent("Nguyễn Văn Đạt - Hà Nội"), "NGUYENVANDATHANOI");
});

test("webhook matches a transfer by policy content + amount when the order code is missing", async () => {
  const o = await withPay((await api("POST", "/api/orders", reg("full", { entity: "Hà Nội", role: "OCP" }, { name: "Trần Thị Mai", email: "mai@example.org" }))).json);
  assert.equal(o.payment.transferContent, "ILEAD 2027 Full Delegate North Trần Thị Mai Hà Nội OCP");
  // the bank strips accents, upper-cases and adds its own reference
  const r = await webhook({ txnId: "C-1", amount: o.order.amount, content: "MBVCB.123.ILEAD 2027 FULL DELEGATE NORTH TRAN THI MAI HA NOI OCP.CT tu 0123" });
  assert.equal(r.json.result, "OK");
  assert.equal((await api("GET", `/api/orders/${o.order.code}?email=mai@example.org`)).json.order.status, "PAID");
});

test("content matching: wrong amount goes to REVIEW, unknown content stays unmatched, order code still wins", async () => {
  const mk = async (name, email, extra = {}) => withPay((await api("POST", "/api/orders", reg("full-south", { entity: "Da Nang", role: "MC", ...extra }, { name, email }))).json);
  const a = await mk("Le Quang Under", "under@example.org");
  assert.equal((await webhook({ txnId: "C-2", amount: a.order.amount - 100000, content: a.payment.transferContent })).json.result, "UNDERPAID");
  assert.equal((await api("GET", `/api/orders/${a.order.code}?email=under@example.org`)).json.order.status, "REVIEW");

  const b = await mk("Pham Khong Ai", "nobody@example.org");
  assert.equal((await webhook({ txnId: "C-3", amount: b.order.amount, content: "ILEAD 2027 Full Delegate South Someone Else Da Nang MC" })).json.result, "UNMATCHED");
  assert.equal((await webhook({ txnId: "C-4", amount: b.order.amount, content: "ILEAD 2027 Full Delegate South" })).json.result, "UNMATCHED");
  // the order code always works, even next to a different name
  assert.equal((await webhook({ txnId: "C-5", amount: b.order.amount, content: `chuyen khoan ${b.order.code}` })).json.result, "OK");
});

test("content matching: same content twice gets the order code appended; longest name wins; ambiguity is never auto-paid", async () => {
  const mk = async (name, email) => withPay((await api("POST", "/api/orders", reg("full", { entity: "Hue", role: "Member" }, { name, email }))).json);
  const first = await mk("Dup Licate", "dup1@example.org");
  const second = await mk("Dup Licate", "dup2@example.org");
  assert.equal(first.payment.transferContent, "ILEAD 2027 Full Delegate North Dup Licate Hue Member");
  assert.equal(second.payment.transferContent, `${first.payment.transferContent} ${second.order.code}`);
  // memo of the second: contains its own code -> second. memo of the first -> first.
  assert.equal((await webhook({ txnId: "D-1", amount: second.order.amount, content: second.payment.transferContent })).json.result, "OK");
  assert.equal((await api("GET", `/api/orders/${second.order.code}?email=dup2@example.org`)).json.order.status, "PAID");
  assert.equal((await api("GET", `/api/orders/${first.order.code}?email=dup1@example.org`)).json.order.status, "PENDING");
  assert.equal((await webhook({ txnId: "D-2", amount: first.order.amount, content: first.payment.transferContent })).json.result, "OK");

  const short = await mk("Mac Van", "mv@example.org");
  const long = await mk("Mac Van Long", "mvl@example.org");
  assert.equal((await webhook({ txnId: "D-3", amount: long.order.amount, content: long.payment.transferContent })).json.result, "OK");
  assert.equal((await api("GET", `/api/orders/${long.order.code}?email=mvl@example.org`)).json.order.status, "PAID");
  assert.equal((await api("GET", `/api/orders/${short.order.code}?email=mv@example.org`)).json.order.status, "PENDING");

  // two pending orders that both fit a truncated memo: nobody is paid, a person decides
  const t1 = await mk("Truncate Anna", "tr1@example.org");
  const t2 = await mk("Truncate Bella", "tr2@example.org");
  const r = await webhook({ txnId: "D-4", amount: t1.order.amount, content: "ILEAD 2027 Full Delegate North Truncate" });
  assert.equal(r.json.result, "UNMATCHED");
  assert.equal((await row(app.db, "SELECT status FROM orders WHERE code=$1", [t1.order.code])).status, "PENDING");
  assert.equal((await row(app.db, "SELECT status FROM orders WHERE code=$1", [t2.order.code])).status, "PENDING");
});

test("content matching: IDG formats (standard, IDGTIER1, IDGTIER2) and a late repeat payment", async () => {
  const std = await withPay((await api("POST", "/api/orders", reg("idg", { nation: "Cambodia" }, { name: "Sok Dara", email: "sok@example.org" }))).json);
  assert.equal(std.payment.accountNo, undefined);
  assert.equal(std.payment.transferContent, "ILEAD 2027 Standard IDG Sok Dara Cambodia");
  // the transfer tab of the policy spells it "Standard IDG": accepted too
  assert.equal(std.order.orderCurrency, "VND"); assert.equal(std.order.amount, 7000000); assert.equal(std.order.chargeAmount, 7000000);
  // a payment in another currency never settles a VND order
  assert.equal((await webhook({ txnId: "I-0", amount: std.order.chargeAmount, currency: "usd", content: std.order.code })).json.result, "CURRENCY_MISMATCH");
  assert.equal((await api("GET", `/api/orders/${std.order.code}?email=sok@example.org`)).json.order.status, "REVIEW");
  const std2 = await withPay((await api("POST", "/api/orders", reg("idg", { nation: "Cambodia" }, { name: "Sok Dara Two", email: "sok2@example.org" }))).json);
  assert.equal((await webhook({ txnId: "I-1", amount: std2.order.chargeAmount, currency: "vnd", content: "ILEAD 2027 Standard IDG Sok Dara Two Cambodia" })).json.result, "OK");
  const d15 = await withPay((await api("POST", "/api/orders", reg("idg", { nation: "Japan", voucher_code: "IDGTIER2" }, { name: "Sato Kenji", email: "sato@example.org" }))).json);
  assert.equal(d15.payment.transferContent, "ILEAD 2027 IDGTIER2 Sato Kenji Japan");
  assert.equal(d15.order.amount, 6300000); assert.equal(d15.order.chargeAmount, 6300000);
  assert.equal((await webhook({ txnId: "I-2", amount: d15.order.chargeAmount, currency: "vnd", content: d15.payment.transferContent.toLowerCase() })).json.result, "OK");
  // paying the same content again is a duplicate, not a new payment
  assert.equal((await webhook({ txnId: "I-3", amount: d15.order.chargeAmount, currency: "vnd", content: d15.payment.transferContent })).json.result, "DUPLICATE_PAYMENT");
});

test("IDG registration never reaches a card gateway, even with a Stripe key and paymentMethod card; the amount stays in VND", async () => {
  const calls = [];
  const fakeFetch = async (_url, init) => { calls.push(init.body); return { ok: true, status: 200, json: async () => ({ id: "cs_x", url: "https://checkout.stripe.com/c/pay/cs_x" }) }; };
  const sApp = createApp({
    env: { NODE_ENV: "test", STRIPE_SECRET_KEY: "sk_test_123", STRIPE_WEBHOOK_SECRET: STRIPE_WH_SECRET },
    db: await openDb(), mailer: createMailer(), fetchImpl: fakeFetch, now: () => clock, roundsNow: () => ruleClock
  });
  await new Promise((r) => sApp.server.listen(0, r));
  try {
    const r = await fetch(`http://127.0.0.1:${sApp.server.address().port}/api/orders`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(reg("idg", { nation: "Laos" }, { email: "idgcard1@example.org" }, { paymentMethod: "card" }))
    });
    const j = await r.json();
    assert.equal(r.status, 200); assert.equal(j.payment, undefined); assert.equal(j.order.provider, "manual"); // the body's paymentMethod is ignored
    assert.equal(calls.length, 0); // no gateway call at registration
  } finally { sApp.server.close(); }
});

test("IDG registration does not depend on the payment provider; Vietnam packages keep VND", async () => {
  const sp = createApp({ env: { NODE_ENV: "test", PAYMENT_PROVIDER: "sepay", SEPAY_API_KEY: SEPAY_KEY }, db: await openDb(), mailer: createMailer(), now: () => clock, roundsNow: () => ruleClock });
  await new Promise((r) => sp.server.listen(0, r));
  try {
    const r = await fetch(`http://127.0.0.1:${sp.server.address().port}/api/orders`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(reg("idg", { nation: "Laos" })) });
    const j = await r.json();
    assert.equal(r.status, 200); assert.equal(j.payment, undefined); assert.equal(j.order.provider, "manual");
  } finally { sp.server.close(); }
  const vn = (await api("POST", "/api/orders", reg("full"))).json;
  assert.equal(vn.order.orderCurrency, "VND"); assert.equal(vn.order.currency, "vnd"); assert.equal(vn.order.amount, FULL_PRICE);
  assert.equal(pkgOf("full").currency, "VND");
});

/* ---------- IDG transfer to a personal VISA account, confirmed by hand ---------- */
const ADMIN = "admin-test-token-123";
let adminApp, aBase, aMailer, aClock;
const aApi = async (m, p, b, h = {}) => {
  const r = await fetch(aBase + p, { method: m, headers: { "Content-Type": "application/json", ...h }, body: b ? JSON.stringify(b) : undefined });
  return { status: r.status, json: await r.json() };
};
const adminH = { Authorization: `Bearer ${ADMIN}` };
async function startAdminApp(env = {}) {
  aMailer = { sent: [], async send(m) { this.sent.push(m); } };
  aClock = clock;
  adminApp = createApp({
    env: { NODE_ENV: "test", ADMIN_TOKEN: ADMIN, ORDER_RATE_LIMIT: "200", LOOKUP_RATE_LIMIT: "200", BANK_ACCOUNT_NO: "0000000001", BANK_ACCOUNT_NAME: "TEST ACCOUNT", ...env },
    db: await openDb(), mailer: aMailer, now: () => aClock, roundsNow: () => ruleClock
  });
  await new Promise((r) => adminApp.server.listen(0, r));
  aBase = `http://127.0.0.1:${adminApp.server.address().port}`;
}

test("IDG order: VND amount, no payment payload, review message by e-mail, the stored transfer content only for the admin", async () => {
  await startAdminApp();
  try {
    const r = await aApi("POST", "/api/orders", reg("idg", { nation: "Laos", voucher_code: "IDGTIER1" }, { name: "Mai Lao", email: "bank1@example.org" }, { paymentMethod: "bank" }));
    assert.equal(r.status, 200);
    const { order } = r.json;
    assert.equal(r.json.payment, undefined); assert.ok(r.json.next && r.json.pollToken);
    assert.equal(order.status, "PENDING"); assert.equal(order.stage, "in_review"); assert.equal(order.proofSubmitted, false);
    assert.equal(order.orderCurrency, "VND"); assert.equal(order.amount, 5600000); assert.equal(order.chargeAmount, 5600000);
    assert.equal(order.transferContent, null);
    assert.doesNotMatch(aMailer.sent[0].text, /USD|exchange fee|Account|Transfer to/i); assert.match(aMailer.sent[0].text, /5600000 VND/);
    assert.match(aMailer.sent[0].text, /Do not transfer any money before you receive that e-mail/);
    const adminRow = (await aApi("GET", "/api/admin/orders?status=awaiting_confirmation", null, adminH)).json.orders.find((o) => o.code === order.code);
    assert.equal(adminRow.transferContent, "ILEAD 2027 IDGTIER1 Mai Lao Laos");
    // a card order is not a thing for registrations: the method in the body is ignored
    const card = await aApi("POST", "/api/orders", reg("idg", { nation: "Laos" }, { email: "bank2@example.org" }, { paymentMethod: "card" }));
    assert.equal(card.status, 200); assert.equal(card.json.payment, undefined);
    assert.equal((await aApi("GET", "/api/rounds", null, { "X-Region": "intl" })).json.idgMethods.card, false);
  } finally { adminApp.server.close(); }
});

test("a configured IDG bank account never appears in any public response or e-mail", async () => {
  await startAdminApp();
  const saved = { ...SITE.idg.account };
  Object.assign(SITE.idg.account, { beneficiary: "TEST HOLDER", bank: "TEST BANK", accountNo: "000111", reference: "REF1" });
  try {
    const r = await aApi("POST", "/api/orders", reg("idg", { nation: "Japan" }, { name: "Sato Ken", email: "bank4@example.org" }, { paymentMethod: "bank" }));
    assert.equal(r.json.payment, undefined);
    assert.equal(r.json.order.amount, 7000000);
    const code = r.json.order.code;
    const seen = [JSON.stringify(r.json), JSON.stringify((await aApi("GET", `/api/orders/${code}?email=bank4@example.org`)).json),
      JSON.stringify((await aApi("GET", `/api/orders/${code}/payment`, null, { "X-Order-Token": r.json.pollToken })).json),
      JSON.stringify((await aApi("GET", `/api/orders/${code}/status`, null, { "X-Order-Token": r.json.pollToken })).json),
      JSON.stringify((await aApi("GET", "/api/registration/config", null, { "X-Region": "intl" })).json),
      JSON.stringify((await aApi("GET", "/api/rounds", null, { "X-Region": "intl" })).json),
      aMailer.sent[0].text];
    for (const text of seen) assert.doesNotMatch(text, /000111|TEST HOLDER|TEST BANK|REF1/);
  } finally { Object.assign(SITE.idg.account, saved); adminApp.server.close(); }
});

test("admin: disabled without ADMIN_TOKEN, refuses a wrong token, lists and confirms", async () => {
  await startAdminApp({ ADMIN_TOKEN: "" });
  assert.equal((await aApi("GET", "/api/admin/orders", null, adminH)).status, 404);
  adminApp.server.close();

  await startAdminApp();
  try {
    const mk = await aApi("POST", "/api/orders", reg("idg", { nation: "Laos" }, { name: "Mai Lao", email: "bank5@example.org" }, { paymentMethod: "bank" }));
    const code = mk.json.order.code;
    assert.equal((await aApi("GET", "/api/admin/orders?status=awaiting_confirmation")).status, 401);
    assert.equal((await aApi("GET", "/api/admin/orders?status=awaiting_confirmation", null, { Authorization: "Bearer wrong" })).status, 401);
    assert.equal((await aApi("POST", `/api/admin/orders/${code}/confirm`, {}, { Authorization: "Bearer wrong" })).status, 401);
    const list = await aApi("GET", "/api/admin/orders?status=awaiting_confirmation", null, adminH);
    assert.equal(list.status, 200);
    const row = list.json.orders.find((o) => o.code === code);
    assert.deepEqual([row.name, row.email, row.nation, row.amount, row.transferContent], ["Mai Lao", "bank5@example.org", "Laos", 7000000, "ILEAD 2027 Standard IDG Mai Lao Laos"]);
    assert.ok(row.createdAt);
    aMailer.sent.length = 0;
    const ok = await aApi("POST", `/api/admin/orders/${code}/confirm`, { override: true }, adminH);
    assert.equal(ok.status, 200); assert.equal(ok.json.order.status, "PAID");
    assert.match(aMailer.sent[0].subject, /Payment confirmed/); assert.match(aMailer.sent[0].text, /ILEAD27:/);
    const look = (await aApi("GET", `/api/orders/${code}?email=bank5@example.org`)).json.order;
    assert.equal(look.status, "PAID"); assert.equal(look.stage, "paid");
    assert.equal((await aApi("POST", `/api/admin/orders/${code}/confirm`, {}, adminH)).json.code, "already_paid");
    assert.equal((await aApi("GET", "/api/admin/orders?status=awaiting_confirmation", null, adminH)).json.orders.some((o) => o.code === code), false);
    assert.equal((await aApi("POST", "/api/admin/orders/ILDNOPE0000/confirm", {}, adminH)).status, 404);
    // the check-in pass of a signed-in user is produced like the automated flow
    const link = (await aApi("POST", "/api/auth/request", { email: "bank5@example.org" })).json.devLink;
    const sess = (await aApi("POST", "/api/auth/verify", { token: link.split("verify=")[1] })).json.session;
    const me = await aApi("GET", "/api/me", null, { Authorization: `Bearer ${sess}` });
    assert.match(me.json.checkIn.qrPayload, new RegExp(`^ILEAD27:${code}:`));
  } finally { adminApp.server.close(); }
});

test("a registration waits for the OC review for the configured days, then expires and gives the voucher slot back", async () => {
  await startAdminApp();
  const D = Number(SITE.reviewHoldDays) * 86400000;
  try {
    const before = (await aApi("GET", "/api/slots")).json.voucherSlots.IDGTIER1;
    const mk = await aApi("POST", "/api/orders", reg("idg", { nation: "Laos", voucher_code: "IDGTIER1" }, { name: "Late Payer", email: "bank6@example.org" }, { paymentMethod: "bank" }));
    const code = mk.json.order.code, t0 = aClock;
    assert.equal(mk.json.order.expiresAt - t0, D);
    assert.equal((await aApi("GET", "/api/slots")).json.voucherSlots.IDGTIER1, before - 1);
    aClock = t0 + D - 60000;
    assert.equal((await aApi("GET", `/api/orders/${code}?email=bank6@example.org`)).json.order.status, "PENDING");
    assert.equal((await aApi("GET", "/api/slots")).json.voucherSlots.IDGTIER1, before - 1);
    aClock = t0 + D + 60000;
    assert.equal((await aApi("GET", `/api/orders/${code}?email=bank6@example.org`)).json.order.status, "EXPIRED");
    assert.equal((await aApi("GET", "/api/slots")).json.voucherSlots.IDGTIER1, before);
    assert.equal((await aApi("POST", `/api/admin/orders/${code}/confirm`, {}, adminH)).json.code, "not_pending");
  } finally { adminApp.server.close(); }
});

test("every package is priced from the server config in both regions (VND, VAT inclusive)", async () => {
  const expect = {
    full: [3100000, 3050000], half: [1700000, 1650000], early: [2900000, 2850000],
    ocip: [2900000, 2850000], group3: [3020000, 2920000]
  };
  const voucher = { early: "EARLYBIRD", ocip: "OCIP" };
  const roundAt = { early: "2026-12-12T09:00:00+07:00", ocip: "2026-12-17T10:00:00+07:00", group3: "2026-12-17T10:00:00+07:00", full: "2026-12-17T10:00:00+07:00", half: "2026-12-17T10:00:00+07:00" };
  try {
    for (const [id, [north, south]] of Object.entries(expect)) {
      at(roundAt[id]);
      const extra = { ...(voucher[id] ? { voucher_code: voucher[id] } : {}), ...(id === "half" ? { half: "half1" } : {}), ...(id === "group3" ? { group_members: ["A One", "B Two", "C Three"] } : {}) };
      const n = await api("POST", "/api/orders", reg(id, extra));
      const so = await api("POST", "/api/orders", reg(id + "-south", extra));
      assert.equal(n.status, 200, id); assert.equal(so.status, 200, id + "-south");
      assert.equal(n.json.order.amount, north, id); assert.equal(n.json.order.orderCurrency, "VND");
      assert.equal(so.json.order.amount, south, id + "-south"); assert.equal(so.json.order.chargeAmount, south);
    }
    at("2026-12-17T10:00:00+07:00");
    const night = await api("POST", "/api/orders", reg("night"));
    assert.equal(night.json.order.amount, 700000);
    const idg = await api("POST", "/api/orders", reg("idg", { nation: "Laos" }, {}, { paymentMethod: "bank" }));
    assert.equal(idg.json.order.amount, 7000000); assert.equal(idg.json.order.orderCurrency, "VND"); assert.equal(idg.json.payment, undefined);
  } finally { ruleClock = R1; }
});

test("Early Bird and OCIP vouchers price at 2,900,000 north and 2,850,000 south", async () => {
  at("2026-12-12T09:00:00+07:00");
  try {
    const eb = await api("POST", "/api/orders", reg("early", { voucher_code: "EARLYBIRD" }));
    assert.equal(eb.json.order.amount, 2900000); assert.equal(eb.json.order.voucherCode, "EARLYBIRD");
    const ebS = await api("POST", "/api/orders", reg("early-south", { voucher_code: "EARLYBIRD" }));
    assert.equal(ebS.json.order.amount, 2850000);
    const oc = await api("POST", "/api/orders", reg("ocip", { voucher_code: "OCIP" }));
    assert.equal(oc.json.order.amount, 2900000);
    const ocS = await api("POST", "/api/orders", reg("ocip-south", { voucher_code: "OCIP" }));
    assert.equal(ocS.json.order.amount, 2850000);
  } finally { ruleClock = R1; }
});

test("IDG IDGTIER2 and IDGTIER1 orders carry exact VND integers", async () => {
  const d15 = await api("POST", "/api/orders", reg("idg", { nation: "Laos", voucher_code: "IDGTIER2" }, {}, { paymentMethod: "bank" }));
  assert.equal(d15.json.order.amount, 6300000); assert.equal(d15.json.order.chargeAmount, 6300000);
  assert.equal(d15.json.order.items[0].basePrice, 7000000); assert.equal(d15.json.order.items[0].currency, "VND");
  const d25 = await api("POST", "/api/orders", reg("idg", { nation: "Laos", voucher_code: "IDGTIER1" }, {}, { paymentMethod: "bank" }));
  assert.equal(d25.json.order.amount, 5600000); assert.equal(d25.json.order.chargeAmount, 5600000);
  const std = await api("POST", "/api/orders", reg("idg", { nation: "Laos" }, {}, { paymentMethod: "bank" }));
  assert.equal(std.json.order.amount, 7000000);
});

/* ---------- manual payments: transfer, proof, admin confirm, submitted to host ---------- */
const PROOF_JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
const uploadProof = async (code, token) => {
  const r = await fetch(`${aBase}/api/orders/${code}/files/payment_proof`, { method: "POST", headers: { "Content-Type": "image/jpeg", "X-Order-Token": token }, body: PROOF_JPEG });
  return r.status;
};
const manualOrder = async (email, kindOfDelegate = "full", name = "Linh Tran") => {
  const body = kindOfDelegate === "idg"
    ? reg("idg", { nation: "Laos" }, { name, email }, { paymentMethod: "bank" })
    : reg("full", {}, { name, email }, { paymentMethod: "vietqr" });
  const r = await aApi("POST", "/api/orders", body);
  assert.equal(r.status, 200);
  return r.json;
};

test("a domestic registration is stored as bank/manual PENDING with the server price, and returns no payment payload", async () => {
  await startAdminApp({ PAYMENT_MODE: "manual" });
  try {
    const { order, payment, pollToken, next } = await manualOrder("man1@example.org");
    assert.equal(payment, undefined); assert.match(next, /review/i);
    assert.equal(order.paymentMethod, "bank"); assert.equal(order.provider, "manual");
    assert.equal(order.status, "PENDING"); assert.equal(order.stage, "in_review"); assert.equal(order.proofSubmitted, false);
    assert.equal(order.amount, FULL_PRICE);
    assert.equal(order.transferContent, null);
    assert.equal(order.expiresAt - aClock, Number(SITE.reviewHoldDays) * 86400000);
    assert.match(pollToken, /^[0-9a-f]{64}$/);
    // whatever the body says (card, bank, vietqr), a registration is the same: no gateway, no payment block
    for (const [i, m] of ["card", "bank", "vietqr"].entries()) {
      const x = await aApi("POST", "/api/orders", reg("full", {}, { email: `man1${i}@example.org` }, { paymentMethod: m }));
      assert.equal(x.status, 200); assert.equal(x.json.order.provider, "manual"); assert.equal(x.json.payment, undefined);
    }
    // merch is unchanged
    assert.equal((await aApi("POST", "/api/orders", merch([{ id: "keychain", qty: 1 }], "man1m@example.org"))).json.order.provider, "mock");
  } finally { adminApp.server.close(); }
});

test("manual mode: proof upload moves the order to proof_submitted; only proof orders survive the hold", async () => {
  await startAdminApp({ PAYMENT_MODE: "manual" });
  try {
    const a = await manualOrder("man2a@example.org", "full", "Anh Nguyen");
    const b = await manualOrder("man2b@example.org", "full", "Binh Le");
    assert.equal(await uploadProof(a.order.code, a.pollToken), 200);
    const look = (await aApi("GET", `/api/orders/${a.order.code}?email=man2a@example.org`)).json.order;
    assert.equal(look.stage, "proof_submitted"); assert.equal(look.proofSubmitted, true); assert.equal(look.status, "PENDING");
    const st = (await aApi("GET", `/api/orders/${a.order.code}/status`, null, { "X-Order-Token": a.pollToken })).json.order;
    assert.equal(st.stage, "proof_submitted"); assert.equal(st.proofSubmitted, true);
    const byStage = async (s) => (await aApi("GET", `/api/admin/orders?stage=${s}`, null, adminH)).json.orders.map((o) => o.code);
    assert.ok((await byStage("proof_submitted")).includes(a.order.code));
    assert.ok(!(await byStage("proof_submitted")).includes(b.order.code));
    assert.ok((await byStage("in_review")).includes(b.order.code));
    assert.ok(!(await byStage("awaiting_payment")).includes(b.order.code));
    assert.deepEqual((await aApi("GET", "/api/admin/orders", null, adminH)).json.orders.map((o) => o.code).filter((c) => [a.order.code, b.order.code].includes(c)), [a.order.code]); // default stage
    const row = (await aApi("GET", "/api/admin/orders?stage=proof_submitted", null, adminH)).json.orders.find((o) => o.code === a.order.code);
    assert.deepEqual([row.proofSubmitted, row.amount, row.email, row.name, row.packageId], [true, FULL_PRICE, "man2a@example.org", "Anh Nguyen", "full"]);
    assert.equal((await aApi("GET", "/api/admin/orders?stage=bogus", null, adminH)).status, 400);
    aClock += (Number(SITE.reviewHoldDays) + 1) * 86400000; // past the review hold
    assert.equal((await aApi("GET", `/api/orders/${a.order.code}?email=man2a@example.org`)).json.order.status, "PENDING");
    assert.equal((await aApi("GET", `/api/orders/${b.order.code}?email=man2b@example.org`)).json.order.status, "EXPIRED");
    assert.ok((await byStage("expired")).includes(b.order.code));
    // the customer can still cancel while PENDING
    const cancel = await aApi("POST", `/api/orders/${a.order.code}/cancel`, {}, { "X-Order-Token": a.pollToken });
    assert.equal(cancel.status, 200); assert.equal(cancel.json.order.status, "EXPIRED");
  } finally { adminApp.server.close(); }
});

test("manual mode: admin confirms domestic and IDG orders, e-mails the delegate, stores confirmed_by, refuses a double confirm", async () => {
  await startAdminApp({ PAYMENT_MODE: "manual" });
  try {
    for (const [kindOfDelegate, email] of [["full", "man3a@example.org"], ["idg", "man3b@example.org"]]) {
      const o = await manualOrder(email, kindOfDelegate);
      const code = o.order.code;
      assert.equal(await uploadProof(code, o.pollToken), 200);
      aMailer.sent.length = 0;
      assert.equal((await aApi("POST", `/api/admin/orders/${code}/confirm`, { by: "x".repeat(81) }, adminH)).status, 400);
      const ok = await aApi("POST", `/api/admin/orders/${code}/confirm`, { by: "OC F&L Minh", override: true }, adminH);
      assert.equal(ok.status, 200); assert.equal(ok.json.order.status, "PAID"); assert.equal(ok.json.order.stage, "paid");
      assert.equal(aMailer.sent.length, 1); assert.equal(aMailer.sent[0].to, email); assert.match(aMailer.sent[0].subject, /Payment confirmed/);
      assert.equal((await row(adminApp.db, "SELECT confirmed_by FROM orders WHERE code=$1", [code])).confirmed_by, "OC F&L Minh");
      assert.equal((await aApi("POST", `/api/admin/orders/${code}/confirm`, {}, adminH)).status, 409);
      assert.equal((await aApi("POST", `/api/admin/orders/${code}/confirm`, {}, adminH)).json.code, "already_paid");
    }
    // a confirm without a body leaves confirmed_by empty
    const n = await manualOrder("man3c@example.org");
    assert.equal((await aApi("POST", `/api/admin/orders/${n.order.code}/confirm`, { override: true }, adminH)).status, 200);
    assert.equal((await row(adminApp.db, "SELECT confirmed_by FROM orders WHERE code=$1", [n.order.code])).confirmed_by, null);
  } finally { adminApp.server.close(); }
});

test("manual mode: host-submitted needs a paid registration and is set once", async () => {
  await startAdminApp({ PAYMENT_MODE: "manual" });
  try {
    const o = await manualOrder("man4@example.org");
    const code = o.order.code, path = `/api/admin/orders/${code}/host-submitted`;
    assert.equal((await aApi("POST", path, {}, { Authorization: "Bearer wrong" })).status, 401);
    const early = await aApi("POST", path, {}, adminH);
    assert.equal(early.status, 409); assert.equal(early.json.code, "not_paid");
    assert.equal((await aApi("POST", `/api/admin/orders/${code}/confirm`, { override: true }, adminH)).status, 200);
    const ok = await aApi("POST", path, {}, adminH);
    assert.equal(ok.status, 200); assert.equal(ok.json.order.stage, "submitted_to_host"); assert.ok(ok.json.order.hostSubmittedAt);
    const again = await aApi("POST", path, {}, adminH);
    assert.equal(again.status, 409); assert.equal(again.json.code, "already_host_submitted");
    const listed = (await aApi("GET", "/api/admin/orders?stage=submitted_to_host", null, adminH)).json.orders.find((x) => x.code === code);
    assert.ok(listed.hostSubmittedAt);
    assert.ok(!(await aApi("GET", "/api/admin/orders?stage=paid", null, adminH)).json.orders.some((x) => x.code === code));
    assert.equal((await aApi("POST", "/api/admin/orders/ILDNOPE0000/host-submitted", {}, adminH)).status, 404);
  } finally { adminApp.server.close(); }
});

test("manual mode: admin routes are 404 without ADMIN_TOKEN and 401 with a wrong one", async () => {
  await startAdminApp({ PAYMENT_MODE: "manual", ADMIN_TOKEN: "" });
  try {
    assert.equal((await aApi("GET", "/api/admin/orders?stage=paid", null, adminH)).status, 404);
    assert.equal((await aApi("POST", "/api/admin/orders/ILDNOPE0000/confirm", {}, adminH)).status, 404);
    assert.equal((await aApi("POST", "/api/admin/orders/ILDNOPE0000/host-submitted", {}, adminH)).status, 404);
  } finally { adminApp.server.close(); }
  await startAdminApp({ PAYMENT_MODE: "manual" });
  try {
    const bad = { Authorization: "Bearer wrong" };
    assert.equal((await aApi("GET", "/api/admin/orders?stage=paid", null, bad)).status, 401);
    assert.equal((await aApi("POST", "/api/admin/orders/ILDNOPE0000/confirm", {}, bad)).status, 401);
    assert.equal((await aApi("POST", "/api/admin/orders/ILDNOPE0000/host-submitted", {}, bad)).status, 401);
  } finally { adminApp.server.close(); }
});

test("production starts without a gateway or bank variable and takes registrations (no gateway_unconfigured)", async () => {
  const pApp = createApp({
    env: { NODE_ENV: "production", REGION_SECRET: "r".repeat(32), PAYMENT_MODE: "manual", BANK_ACCOUNT_NO: "0000000001", BANK_ACCOUNT_NAME: "TEST ACCOUNT", SITE_URL: "https://ilead2027.vn", ALLOWED_ORIGINS: "https://ilead2027.vn", ORDER_RATE_LIMIT: "200" },
    db: await openDb(), mailer: { sent: [], async send(m) { this.sent.push(m); } }, now: () => clock, roundsNow: () => ruleClock, storage: null
  });
  await new Promise((r) => pApp.server.listen(0, r));
  try {
    const r = await fetch(`http://127.0.0.1:${pApp.server.address().port}/api/orders`, { method: "POST", headers: { "Content-Type": "application/json", ...signedRegionHeaders("vn", "r".repeat(32), Number(clock)) }, body: JSON.stringify(reg("full", {}, { email: "man6@example.org" }, { paymentMethod: "vietqr" })) });
    const j = await r.json();
    assert.equal(r.status, 200); assert.equal(j.order.provider, "manual"); assert.equal(j.payment, undefined); assert.equal(j.order.amount, FULL_PRICE);
  } finally { pApp.server.close(); }
  // registration needs no payment setting at all: production with no gateway, no PAYMENT_MODE and no bank variable starts
  const bare = createApp({ env: { NODE_ENV: "production", REGION_SECRET: "r".repeat(32), SITE_URL: "https://ilead2027.vn", ALLOWED_ORIGINS: "https://ilead2027.vn" }, db: mkDb(), mailer: { sent: [], async send() {} }, storage: null });
  await bare.ready; await bare.close();
});
