import { test } from "node:test";
import assert from "node:assert/strict";
import { createPay2sCollection, hmacHex, ipnSignatureString } from "../src/pay2s.js";
import { DEFAULTS, renderMail } from "../src/mail_template.js";

const env = {
  PAY2S_PARTNER_CODE: "PARTNER", PAY2S_ACCESS_KEY: "access", PAY2S_SECRET_KEY: "secret",
  PAY2S_BANK_ID: "VCB", PAY2S_ACCOUNT_NO: "1234567890", PAY2S_IPN_URL: "https://example.org/ipn",
  PAY2S_API_URL: "http://localhost:3333"
};
const responseFor = (qrFields) => async () => ({ ok: true, status: 200, json: async () => ({
  resultCode: 0, orderId: "ILD23456789", amount: 1000, partnerCode: "PARTNER", orderInfo: "MEMO123456",
  qrList: [{ account_number: "1234567890", ...qrFields }]
}) });

test("Pay2S accepts bounded qrCode payload text and never treats qrUrl as QR data", async () => {
  const payload = "00020101021226800012A0000007270110ACCOUNT1234567890";
  const accepted = await createPay2sCollection({ code: "ILD23456789", amount: 1000 }, env, responseFor({ qrCode: payload, qrUrl: "https://evil.example/qr" }));
  assert.equal(accepted.qrData, payload);
  const remote = await createPay2sCollection({ code: "ILD23456789", amount: 1000 }, env, responseFor({ qrCode: "https://evil.example/qr", qrUrl: "https://evil.example/qr" }));
  assert.equal(remote.qrData, null);
  const tooLarge = await createPay2sCollection({ code: "ILD23456789", amount: 1000 }, env, responseFor({ qrData: "A".repeat(1001) }));
  assert.equal(tooLarge.qrData, null);
});

test("payment mail fallback includes bank, account, amount, and exact transfer content", () => {
  const mail = renderMail(DEFAULTS.payment_request, { name: "Test", code: "ILD23456789", amount: "1,000 VND", memo: "MEMO123456", bank: "VCB", account: "1234567890" });
  for (const value of ["VCB", "1234567890", "1,000 VND", "MEMO123456"]) assert.ok(mail.text.includes(value), value);
  assert.equal(mail.images.length, 0);
});

test("valid Pay2S IPN with an unknown order id cannot settle a different pending order by content and amount", async () => {
  const { createApp } = await import("../src/server.js");
  const { createMailer } = await import("../src/mail.js");
  const { SITE } = await import("../src/catalog.js");
  const { openDbForTest, closeTestDbs, armPayment } = await import("./helpers.js");
  const keys = {
    PAY2S_PARTNER_CODE: "PTEST", PAY2S_ACCESS_KEY: "test-access", PAY2S_SECRET_KEY: "test-secret",
    PAY2S_BANK_ID: "TCB", PAY2S_ACCOUNT_NO: "19037000001", PAY2S_IPN_URL: "https://example.org/ipn"
  };
  const env = { NODE_ENV: "test", SITE_URL: "https://example.org", ORDER_RATE_LIMIT: "1000", LOOKUP_RATE_LIMIT: "1000", PAY2S_IPN_RATE_LIMIT: "1000", ...keys };
  SITE.roundsNowOverride = "2026-12-17T10:00:00+07:00";
  const db = await openDbForTest();
  const app = createApp({ env, db, mailer: createMailer(), fetchImpl: async () => { throw new Error("unexpected gateway call"); } });
  await new Promise((resolve) => app.server.listen(0, resolve));
  let seq = 0;
  try {
  const answers = () => ({ form: "v2", package: "full", entity: "Hanoi", date_of_birth: "2003-05-17", gender: "Female", id_number: `0020${String(++seq).padStart(8, "0")}`, social_link: "https://facebook.com/someone", function: "iGV", role: "Team Member", expected_role: "Team Leader", tshirt_size: "M", why_attend: "To learn.", contribution: "Plan for the next term.", agenda_expectation: "Good sessions.", tribe_expectation: "Meet people.", food_preference: "None", medical: "N/A", room_arrangement: "No preference", emergency_contact: "A Parent - 0900000000 - Mother", night_expectation: "Fun.", consent: true, ack_english: true });
    const response = await fetch(`http://127.0.0.1:${app.server.address().port}/api/orders`, { method: "POST", headers: { "content-type": "application/json", "x-region": "vn" }, body: JSON.stringify({ kind: "registration", customer: { name: "Pending", email: `pending${seq}@example.org`, phone: "0900000000" }, registration: answers() }) });
    const placed = await response.json();
    assert.equal(response.status, 200, JSON.stringify(placed));
    const order = placed.order;
    const memo = `PTESTMEMO${order.code.slice(-8)}`;
    await armPayment(db, order.code, { provider: "pay2s", memo });
    const fields = { amount: order.amountMinor, extraData: "", message: "ok", orderId: "NO-SUCH-ORDER", orderInfo: memo, orderType: "pay2s", partnerCode: keys.PAY2S_PARTNER_CODE, payType: "qr", requestId: "REQ-1", responseTime: "1", resultCode: 0, transId: "TXN-UNMATCHED" };
    const ipn = { ...fields, m2signature: hmacHex(keys.PAY2S_SECRET_KEY, ipnSignatureString(fields, keys.PAY2S_ACCESS_KEY)) };
    const result = await fetch(`http://127.0.0.1:${app.server.address().port}/api/payments/webhook/pay2s`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(ipn) });
    assert.equal(result.status, 200);
    assert.equal((await db.query("SELECT status FROM orders WHERE code=$1", [order.code])).rows[0].status, "PENDING");
    assert.equal((await db.query("SELECT result FROM payments WHERE provider='pay2s' AND txn_id='TXN-UNMATCHED'")).rows[0].result, "UNMATCHED");
  } finally {
    app.server.close();
    await closeTestDbs();
  }
});

test("payment mail requires approval and sends a Pay2S link after approval", async () => {
  const { createApp } = await import("../src/server.js");
  const { createMailer } = await import("../src/mail.js");
  const { SITE } = await import("../src/catalog.js");
  const { openDbForTest, closeTestDbs } = await import("./helpers.js");
  const keys = {
    PAY2S_PARTNER_CODE: "PTEST", PAY2S_ACCESS_KEY: "TESTACCESS", PAY2S_SECRET_KEY: "TESTSECRET",
    PAY2S_BANK_ID: "TCB", PAY2S_ACCOUNT_NO: "19037000001", PAY2S_IPN_URL: "https://example.org/ipn"
  };
  const env = { NODE_ENV: "test", SITE_URL: "https://example.org", ORDER_RATE_LIMIT: "1000", LOOKUP_RATE_LIMIT: "1000", PAY2S_IPN_RATE_LIMIT: "1000", ...keys };
  SITE.roundsNowOverride = "2026-12-17T10:00:00+07:00";
  const db = await openDbForTest();
  const mailer = createMailer();
  const app = createApp({ env, db, mailer, fetchImpl: async (_url, init) => {
    const sent = JSON.parse(init.body);
    return new Response(JSON.stringify({ resultCode: 0, message: "ok", partnerCode: sent.partnerCode, orderId: sent.orderId, requestId: sent.requestId, amount: sent.amount, orderInfo: `PTESTMEMO${sent.orderId.slice(-8)}`, qrList: [{ account_number: keys.PAY2S_ACCOUNT_NO, bank_id: "TCB" }] }), { status: 200, headers: { "Content-Type": "application/json" } });
  } });
  await new Promise((resolve) => app.server.listen(0, resolve));
  let seq = 0;
  try {
    const answers = { form: "v2", package: "full", entity: "Hanoi", date_of_birth: "2003-05-17", gender: "Female", id_number: `0020${String(++seq).padStart(8, "0")}`, social_link: "https://facebook.com/someone", function: "iGV", role: "Team Member", expected_role: "Team Leader", tshirt_size: "M", why_attend: "To learn.", contribution: "Plan for the next term.", agenda_expectation: "Good sessions.", tribe_expectation: "Meet people.", food_preference: "None", medical: "N/A", room_arrangement: "No preference", emergency_contact: "A Parent - 0900000000 - Mother", night_expectation: "Fun.", consent: true, ack_english: true };
    const placedResponse = await fetch(`http://127.0.0.1:${app.server.address().port}/api/orders`, { method: "POST", headers: { "content-type": "application/json", "x-region": "vn" }, body: JSON.stringify({ kind: "registration", customer: { name: "Pending", email: "payment-mail@example.org", phone: "0900000000" }, registration: answers }) });
    const placed = await placedResponse.json();
    assert.equal(placedResponse.status, 200, JSON.stringify(placed));
    const code = placed.order.code;
    const before = mailer.sent.length;
    await assert.rejects(app.svc.sendPaymentMail(code), (error) => error.code === "not_approved");
    assert.equal(mailer.sent.length, before);
    await db.query("UPDATE orders SET reviewed_at=NOW() WHERE code=$1", [code]);
    const sent = await app.svc.sendPaymentMail(code);
    assert.equal(sent.sent, true);
    assert.equal(mailer.sent.length, before + 1);
    assert.equal(mailer.sent[0].to, "payment-mail@example.org");
    assert.equal((await db.query("SELECT provider FROM orders WHERE code=$1", [code])).rows[0].provider, "pay2s");
  } finally {
    await app.close();
    await closeTestDbs();
  }
});
