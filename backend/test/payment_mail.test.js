import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { createMailer, buildRawMessage } from "../src/mail.js";
import { SITE } from "../src/catalog.js";
import { sanitizeHtml, renderMail, formatVnd, DEFAULTS } from "../src/mail_template.js";
import { signPay2sIpn } from "../src/pay2s.js";
import { openDbForTest, closeTestDbs } from "./helpers.js";

/* Approving a Vietnam registration asks Pay2S for its own QR and e-mails it; the OC edits the mail text in the admin. */
SITE.roundsNowOverride = "2026-12-17T10:00:00+07:00";
const NOW = Date.parse("2026-12-17T10:00:00+07:00");
const ADMIN = "payment-mail-admin-token";
const adminH = { Authorization: `Bearer ${ADMIN}` };
const KEYS = {
  PAY2S_PARTNER_CODE: "PTEST", PAY2S_ACCESS_KEY: "access_test_key", PAY2S_SECRET_KEY: "secret_test_key",
  PAY2S_BANK_ID: "TCB", PAY2S_ACCOUNT_NO: "19037000001", PAY2S_IPN_URL: "https://example.org/api/payments/webhook/pay2s"
};
const QR_TEXT = "00020101021238570010A000000727012700069704070113190370000010208QRIBFTTA53037045802VN6304ABCD";
let payFails = false;
const stubFetch = async (_url, init) => {
  if (payFails) return new Response("{}", { status: 500 });
  const sent = JSON.parse(init.body);
  return new Response(JSON.stringify({
    resultCode: 0, message: "ok", partnerCode: sent.partnerCode, orderId: sent.orderId, requestId: sent.requestId, amount: sent.amount,
    orderInfo: "P2SMEMO" + sent.orderId.slice(-6), qrList: [{ account_number: KEYS.PAY2S_ACCOUNT_NO, bank_id: "TCB", qrData: QR_TEXT }]
  }), { status: 200, headers: { "Content-Type": "application/json" } });
};

let app, base, mailer, n = 0;
before(async () => {
  mailer = createMailer();
  app = createApp({
    env: { NODE_ENV: "test", PAYMENT_PROVIDER: "mock", BANK_ACCOUNT_NO: "0000000000", BANK_ACCOUNT_NAME: "TEST", SITE_URL: "https://example.org",
      ADMIN_TOKEN: ADMIN, ORDER_RATE_LIMIT: "1000", LOOKUP_RATE_LIMIT: "1000", ADMIN_RATE_LIMIT: "1000", PAY2S_IPN_RATE_LIMIT: "1000", ...KEYS },
    db: await openDbForTest(), mailer, now: () => NOW, roundsNow: () => NOW, fetchImpl: stubFetch
  });
  await new Promise((r) => app.server.listen(0, r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(async () => { app.server.close(); await closeTestDbs(); });

const call = async (method, path, body, headers = {}) => {
  const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, json, text };
};
const place = async (pkg = "early", region = "vn") => {
  const r = await call("POST", "/api/orders", {
    kind: "registration", customer: { name: `Mail Test ${++n}`, email: `pm${n}@example.org`, phone: "0900000000" },
    registration: { package: pkg, entity: "Hanoi", role: "Member" }
  }, { "x-region": region });
  assert.equal(r.status, 200, r.text);
  return r.json.order;
};
const row = async (code) => (await app.db.query("SELECT status, provider, provider_ref, transfer_content, pay_qr, payment_mail_at FROM orders WHERE code=$1", [code])).rows[0];
/* The order confirmation goes to the same address; the payment mail is the one with an HTML body. */
const mailsTo = (email) => mailer.sent.filter((m) => m.to === email && m.html);

test("approve: Pay2S collection, mail with inline QR and the memo, order tied to Pay2S", async () => {
  const o = await place();
  const r = await call("POST", `/api/admin/orders/${o.code}/approve`, {}, adminH);
  assert.equal(r.status, 200, r.text);
  const db = await row(o.code);
  assert.equal(db.provider, "pay2s");
  assert.equal(db.provider_ref, o.code);
  assert.ok(db.transfer_content.startsWith("P2SMEMO"));
  assert.equal(db.pay_qr, QR_TEXT);
  assert.ok(db.payment_mail_at);
  const [m] = mailsTo(`pm${n}@example.org`);
  assert.ok(m, "a mail was sent");
  assert.match(m.html, /src="cid:qr"/);
  assert.deepEqual(m.images, ["qr"]);
  assert.ok(m.text.includes(o.code));
});

test("approve still succeeds when Pay2S fails; the resend route sends the mail later", async () => {
  const o = await place();
  payFails = true;
  const r = await call("POST", `/api/admin/orders/${o.code}/approve`, {}, adminH);
  payFails = false;
  assert.equal(r.status, 200, r.text);
  assert.equal(mailsTo(`pm${n}@example.org`).length, 0);
  assert.equal((await row(o.code)).payment_mail_at, null);
  const again = await call("POST", `/api/admin/orders/${o.code}/payment-mail`, {}, adminH);
  assert.equal(again.status, 200, again.text);
  assert.equal(mailsTo(`pm${n}@example.org`).length, 1);
});

test("the Pay2S webhook still moves the approved order to paid", async () => {
  const o = await place();
  await call("POST", `/api/admin/orders/${o.code}/approve`, {}, adminH);
  const db = await row(o.code);
  const body = signPay2sIpn({
    accessKey: KEYS.PAY2S_ACCESS_KEY, amount: o.amountMinor, extraData: "", message: "Success", orderId: o.code, orderInfo: db.transfer_content,
    orderType: "pay2s", partnerCode: KEYS.PAY2S_PARTNER_CODE, payType: "qr", requestId: "REQ" + o.code, responseTime: "1765000000000", resultCode: 0, transId: "TM" + n
  }, KEYS.PAY2S_SECRET_KEY);
  const w = await call("POST", "/api/payments/webhook/pay2s", body);
  assert.equal(w.status, 200, w.text);
  assert.equal((await row(o.code)).status, "PAID");
});

test("IDG orders get no payment mail", async () => {
  const o = await place("idg", "intl");
  const r = await call("POST", `/api/admin/orders/${o.code}/payment-mail`, {}, adminH);
  assert.equal(r.status, 409);
});

test("admin templates: needs sign-in, save with history, preview, reset", async () => {
  assert.equal((await call("GET", "/api/admin/mail-templates/payment_request")).status, 401);
  const def = await call("GET", "/api/admin/mail-templates/payment_request", undefined, adminH);
  assert.equal(def.json.template.isDefault, true);
  const put = await call("PUT", "/api/admin/mail-templates/payment_request", { subject: "Pay {code}", body_html: "<p>Hi {name}</p><script>x()</script>{qr}" }, adminH);
  assert.equal(put.status, 200, put.text);
  assert.ok(!put.json.template.body_html.includes("script"));
  const prev = await call("POST", "/api/admin/mail-templates/payment_request/preview", {}, adminH);
  assert.match(prev.json.html, /Hi Nguyen Van A/);
  assert.equal((await call("GET", "/api/admin/mail-templates/payment_request/history", undefined, adminH)).json.history.length, 1);
  const test1 = await call("POST", "/api/admin/mail-templates/payment_request/test", { to: "not an address" }, adminH);
  assert.equal(test1.status, 400);
  const reset = await call("POST", "/api/admin/mail-templates/payment_request/reset", {}, adminH);
  assert.equal(reset.json.template.isDefault, true);
});

test("sanitizer and renderer: dangerous markup dropped, values escaped, placeholders filled", () => {
  const clean = sanitizeHtml('<p onclick="x()">a</p><a href="javascript:alert(1)">l</a><img src="http://x/y.png"><iframe src="https://e"></iframe>');
  assert.ok(!/onclick|javascript:|<iframe|http:\/\//.test(clean), clean);
  const mail = renderMail({ subject: "S {code}", body_html: "<p>{name} {amount} {memo}</p>{qr}" },
    { name: "<b>X</b>", code: "ILD1", amount: formatVnd(1000000), memo: "M1" }, { qr: Buffer.from("GIF89a"), siteUrl: "https://example.org" });
  assert.equal(mail.subject, "S ILD1");
  assert.ok(mail.html.includes("&lt;b&gt;X&lt;/b&gt;") && mail.html.includes("1,000,000 VND"));
  assert.equal(mail.images.length, 1);
  assert.ok(DEFAULTS.payment_request.subject.includes("{code}"));
});

test("mail builder: html + inline image produce multipart/related, plain text stays simple", () => {
  const raw = buildRawMessage({ from: "a@example.org", to: "b@example.org", subject: "s", text: "plain", html: '<img src="cid:qr">', images: [{ cid: "qr", type: "image/gif", data: Buffer.from("GIF89a") }] }).toString();
  assert.match(raw, /multipart\/related/);
  assert.match(raw, /multipart\/alternative/);
  assert.match(raw, /Content-ID: <qr>/);
  const plain = buildRawMessage({ from: "a@example.org", to: "b@example.org", subject: "s", text: "plain" }).toString();
  assert.ok(!/multipart/.test(plain));
});
