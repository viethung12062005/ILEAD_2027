import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createApp } from "../src/server.js";
import { createMailer, buildRawMessage } from "../src/mail.js";
import { SITE } from "../src/catalog.js";
import { sanitizeHtml, renderMail, formatVnd, DEFAULTS } from "../src/mail_template.js";
import { crc16, vietQrPayload, qrGif } from "../src/vietqr.js";
import { openDbForTest, closeTestDbs } from "./helpers.js";

/* Approving a Vietnam registration builds a VietQR code from our own bank account and e-mails it (no network call, no gateway).
   The QR exists nowhere else: not in the registration, the create response or the "received" mail. The OC edits the mail text in the admin. */
SITE.roundsNowOverride = "2026-12-17T10:00:00+07:00";
const NOW = Date.parse("2026-12-17T10:00:00+07:00");
const ADMIN = "payment-mail-admin-token";
const adminH = { Authorization: `Bearer ${ADMIN}` };
const noNetwork = async () => { throw new Error("unexpected network call"); };

let app, base, mailer, n = 0;
const imageOf = new Map(); // mail record -> the inline image bytes, which the recorded mail itself does not keep
const capture = (m) => { const orig = m.send; m.send = async (msg) => { await orig(msg); imageOf.set(m.sent[m.sent.length - 1], msg.images?.find((i) => i.cid === "qr")?.data); }; return m; };
before(async () => {
  mailer = capture(createMailer());
  app = createApp({
    env: { NODE_ENV: "test", PAYMENT_PROVIDER: "mock", BANK_ID: "TCB", BANK_ACCOUNT_NO: "0000000000", BANK_ACCOUNT_NAME: "TEST", IDG_BANK_NAME: "TCB", IDG_BANK_ACCOUNT_NO: "9999999999", IDG_BANK_BENEFICIARY: "IDG TEST", IDG_BANK_SWIFT: "VTCBVNVX", SITE_URL: "https://example.org",
      ADMIN_TOKEN: ADMIN, ORDER_RATE_LIMIT: "1000", LOOKUP_RATE_LIMIT: "1000" },
    db: await openDbForTest(), mailer, now: () => NOW, roundsNow: () => NOW, fetchImpl: noNetwork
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
  return r;
};
const row = async (code) => (await app.db.query("SELECT status, provider, transfer_content, payment_mail_at FROM registrations WHERE code=$1", [code])).rows[0];
/* The registration confirmation goes to the same address; the payment mail is the one with an HTML body. */
/* The transfer content as printed in the mail. */
const memoOf = (m) => m.text.match(/ILEAD 2027 Early Bird [^\n]*/)?.[0].trim();
const mailsTo = (email) => mailer.sent.filter((m) => m.to === email && m.html);

test("payment mail requires confirmation after approval", async () => {
  const o = (await place()).json.order;
  assert.equal(mailer.sent.filter((m) => m.to === `pm${n}@example.org`).length, 0);
  await call("POST", `/api/admin/orders/${o.code}/approve`, {}, adminH);
  assert.equal(mailer.sent.filter((m) => m.to === `pm${n}@example.org`).length, 0);
  assert.equal(mailsTo(`pm${n}@example.org`).length, 0);
  const denied = await call("POST", `/api/admin/orders/${o.code}/result-mail`, {}, adminH);
  assert.equal(denied.status, 400);
  assert.equal(denied.json.code, "confirmation_required");
  const sent = await call("POST", `/api/admin/orders/${o.code}/result-mail`, { confirm: true }, adminH);
  assert.equal(sent.status, 200, sent.text);
  const detail = await call("GET", `/api/admin/orders/${o.code}/registration`, undefined, adminH);
  assert.equal(detail.json.paymentMail.count, 1);
  assert.equal(detail.json.paymentMail.sent, true);
  assert.equal(detail.json.paymentMail.lastAt, sent.json.sentAt);
  assert.ok(detail.json.paymentMail.lastBy);
  const list = await call("GET", "/api/admin/orders?stage=awaiting_payment", undefined, adminH);
  const listed = list.json.orders.find((x) => x.code === o.code);
  assert.equal(listed.paymentMailCount, 1);
  assert.equal(listed.paymentMailAt, sent.json.sentAt);
  assert.ok(sent.json.sentAt);
  assert.equal(mailsTo(`pm${n}@example.org`).length, 1);
  assert.equal(new Date((await row(o.code)).payment_mail_at).toISOString(), sent.json.sentAt);
});

test("payment mail refuses expired, cancelled and paid registrations", async () => {
  for (const state of ["expired", "cancelled", "paid"]) {
    const o = (await place()).json.order;
    await call("POST", `/api/admin/orders/${o.code}/approve`, {}, adminH);
    await app.db.query("UPDATE registrations SET status=$2 WHERE code=$1", [o.code, state.toUpperCase()]);
    const r = await call("POST", `/api/admin/orders/${o.code}/result-mail`, { confirm: true }, adminH);
    assert.equal(r.status, 409); assert.equal(r.json.code, "mail_not_applicable");
    assert.equal(mailsTo(`pm${n}@example.org`).length, 0);
  }
});

test("after sending, an awaiting-payment package change has a neutral adjustment", async () => {
  const o = (await place()).json.order;
  await call("POST", `/api/admin/orders/${o.code}/approve`, {}, adminH);
  assert.equal((await call("POST", `/api/admin/orders/${o.code}/result-mail`, { confirm: true }, adminH)).status, 200);
  const r = await call("PATCH", `/api/admin/orders/${o.code}`, { package: "full" }, adminH);
  assert.equal(r.status, 200, r.text);
  assert.ok(!r.json.warnings.includes("topup_needed") && !r.json.warnings.includes("refund_needed"));
  assert.ok(r.json.adjustmentId);
  assert.equal(r.json.order.amount, SITE.packages.find((p) => p.id === "full").price);
  const adjustments = (await app.db.query("SELECT id, kind, status FROM registration_adjustments WHERE registration_code=$1", [o.code])).rows;
  assert.deepEqual(adjustments, [{ id: r.json.adjustmentId, kind: "package_change", status: "waived" }]);
});

test("registering sends no QR: no payment payload in the response and no payment mail", async () => {
  const r = await place();
  assert.ok(!/000201|qrPayload|qrData|payQr|pay_qr|"qr"/i.test(JSON.stringify({ ...r.json, next: undefined })), r.text);
  assert.equal(mailsTo(`pm${n}@example.org`).length, 0);
  assert.equal(mailer.sent.filter((m) => m.to === `pm${n}@example.org`).some((m) => (m.images || []).length), false);
  assert.equal((await row(r.json.order.code)).payment_mail_at, null);
});

test("approval sends no payment mail; confirmed send carries the inline VietQR", async () => {
  const o = (await place()).json.order;
  const r = await call("POST", `/api/admin/orders/${o.code}/approve`, {}, adminH);
  assert.equal(r.status, 200, r.text);
  assert.ok(!/000201|qrPayload|qrData/.test(r.text), "no QR in the admin response");
  const db = await row(o.code);
  assert.equal(db.provider, "manual");
  assert.equal(db.status, "AWAITING_PAYMENT");
  assert.equal(db.payment_mail_at, null);
  assert.equal(mailsTo(`pm${n}@example.org`).length, 0);
  const sent = await call("POST", `/api/admin/orders/${o.code}/result-mail`, { confirm: true }, adminH);
  assert.equal(sent.status, 200, sent.text);
  assert.ok((await row(o.code)).payment_mail_at);
  const audit = (await app.db.query("SELECT by_user FROM registration_edits WHERE registration_code=$1 AND kind='result_mail'", [o.code])).rows;
  assert.equal(audit.length, 1); assert.ok(audit[0].by_user);
  const [m] = mailsTo(`pm${n}@example.org`);
  assert.ok(m, "a mail was sent");
  assert.match(m.html, /src="cid:qr"/);
  assert.ok(m.images.includes("qr"));
  assert.ok(!`${m.subject}${m.text}${m.html}`.includes(o.code), "no order code in the mail");
  assert.ok(m.text.includes("ILEAD 2027"), m.text);
  assert.ok(m.text.includes("0000000000") && m.text.includes("Techcombank"));
});

test("the QR in the payment mail is built by vietqr.js from our bank, the registration amount and the memo", async () => {
  const o = (await place()).json.order;
  await call("POST", `/api/admin/orders/${o.code}/approve`, {}, adminH);
  await call("POST", `/api/admin/orders/${o.code}/result-mail`, { confirm: true }, adminH);
  const again = await call("POST", `/api/admin/orders/${o.code}/result-mail`, { confirm: true }, adminH);
  assert.equal(again.status, 200, again.text);
  assert.equal((await call("GET", `/api/admin/orders/${o.code}/registration`, undefined, adminH)).json.paymentMail.count, 2);
  const sent = mailsTo(`pm${n}@example.org`);
  assert.equal(sent.length, 2);
  const memo = memoOf(sent[1]);
  const want = qrGif(vietQrPayload({ bankId: "TCB", accountNo: "0000000000", amount: o.amount, memo }));
  for (const m of sent) assert.ok(Buffer.from(imageOf.get(m)).equals(want), "the inline image is the QR of the registration amount and the memo");
  assert.ok(memo, sent[1].text);
  assert.ok(sent[0].text.includes(String(o.amount).replace(/\B(?=(\d{3})+(?!\d))/g, ",")), "the mail text names the amount");
  // a different amount or memo would give a different image
  assert.ok(!qrGif(vietQrPayload({ bankId: "TCB", accountNo: "0000000000", amount: o.amount + 1, memo })).equals(want));
});

test("the received/confirmation mail and the public registration JSON carry no QR, before and after approval", async () => {
  const placed = await place();
  const o = placed.json.order;
  const email = `pm${n}@example.org`;
  await call("POST", `/api/admin/orders/${o.code}/approve`, {}, adminH);
  const plain = mailer.sent.filter((m) => m.to === email && !m.html);
  assert.equal(plain.length, 0, "creation and approval send no mail");
  for (const m of plain) { assert.equal(m.images, undefined); assert.ok(!/000201|cid:qr/.test(`${m.subject}\n${m.text}`)); }
  const look = await call("GET", `/api/orders/${o.code}?email=${email}`, undefined, { "x-region": "vn" });
  assert.equal(look.status, 200, look.text);
  assert.ok(!/000201|qrPayload|qrData|payQr|pay_qr|"qr"|cid:qr/i.test(look.text), "no QR in the public lookup");
});

test("BANK_CODE alone picks the bank of the QR; BANK_ID wins over it", async () => {
  for (const [env, bankId] of [[{ BANK_CODE: "ACB" }, "ACB"], [{ BANK_ID: "VCB", BANK_CODE: "ACB" }, "VCB"]]) {
    const m2 = capture(createMailer());
    const app2 = createApp({ env: { NODE_ENV: "test", PAYMENT_PROVIDER: "mock", ...env, BANK_ACCOUNT_NO: "0000000000", SITE_URL: "https://example.org", ADMIN_TOKEN: ADMIN, ORDER_RATE_LIMIT: "1000", LOOKUP_RATE_LIMIT: "1000" },
      db: await openDbForTest(), mailer: m2, now: () => NOW, roundsNow: () => NOW, fetchImpl: noNetwork });
    await new Promise((r) => app2.server.listen(0, r));
    const b2 = `http://127.0.0.1:${app2.server.address().port}`, hdr = { "Content-Type": "application/json", ...adminH };
    try {
      const mk = await fetch(b2 + "/api/orders", { method: "POST", headers: { "Content-Type": "application/json", "x-region": "vn" }, body: JSON.stringify({
        kind: "registration", customer: { name: "Bank Pick", email: "bankpick@example.org", phone: "0900000000" }, registration: { package: "early", entity: "Hanoi", role: "Member" } }) });
      const { order: savedRegistration } = await mk.json();
      await fetch(`${b2}/api/admin/orders/${savedRegistration.code}/approve`, { method: "POST", headers: hdr, body: "{}" });
      await fetch(`${b2}/api/admin/orders/${savedRegistration.code}/result-mail`, { method: "POST", headers: hdr, body: JSON.stringify({ confirm: true }) });
      const [mail] = m2.sent.filter((x) => x.html);
      assert.ok(mail, "a QR mail was sent");
      assert.ok(Buffer.from(imageOf.get(mail)).equals(qrGif(vietQrPayload({ bankId, accountNo: "0000000000", amount: savedRegistration.amount, memo: memoOf(mail) }))), bankId);
    } finally { app2.server.close(); }
  }
});

test("resend: the admin answer is ok, sent, kind, to; the memo is ASCII and at most 50 characters", async () => {
  const o = (await place()).json.order;
  await call("POST", `/api/admin/orders/${o.code}/approve`, {}, adminH);
  await call("POST", `/api/admin/orders/${o.code}/result-mail`, { confirm: true }, adminH);
  const again = await call("POST", `/api/admin/orders/${o.code}/result-mail`, { confirm: true }, adminH);
  assert.equal(again.status, 200, again.text);
  assert.deepEqual(Object.keys(again.json).sort(), ["kind", "ok", "sent", "sentAt", "to"]);
  assert.match(memoOf(mailsTo(`pm${n}@example.org`)[1]), /^[\x20-\x7e]{1,50}$/);
  assert.equal(mailsTo(`pm${n}@example.org`).length, 2);
  assert.equal((await call("POST", `/api/admin/orders/${o.code}/result-mail`, {})).status, 401);
});

test("pass mail guards: unknown registration, not approved, IDG", async () => {
  assert.equal((await call("POST", "/api/admin/orders/ZZZZZZZZZZ/payment-mail", { confirm: true }, adminH)).status, 404);
  const o = (await place()).json.order;
  const r = await call("POST", `/api/admin/orders/${o.code}/result-mail`, { confirm: true }, adminH);
  assert.equal(r.status, 409); assert.equal(r.json.code, "mail_not_applicable");
  const idg = (await place("idg", "intl")).json.order;
  assert.equal((await call("POST", `/api/admin/orders/${idg.code}/result-mail`, { confirm: true }, adminH)).status, 409);
  await call("POST", `/api/admin/orders/${idg.code}/approve`, {}, adminH);
  assert.equal((await call("POST", `/api/admin/orders/${idg.code}/result-mail`, { confirm: true }, adminH)).status, 200);
  const pass = mailer.sent.at(-1);
  assert.doesNotMatch(pass.html, /cid:qr|https:\/\/example.org\/fees/);
  assert.ok(!pass.images?.includes("qr"));
  if (SITE.feePolicyUrlVn) assert.ok(!pass.html.includes(SITE.feePolicyUrlVn));
  assert.doesNotMatch(pass.html, /scan|use (?:the |a )?QR/i);
  assert.match(pass.text, /For International Delegates/);
  assert.match(pass.text, /9999999999/);
  assert.match(pass.text, /SWIFT\/BIC code/);
  assert.doesNotMatch(pass.text, /North Region|0000000000|\{fee_lines\}|\{bank_extra\}/);
});

test("without a bank account the mail includes details without a QR", async () => {
  const mail2 = createMailer();
  const app2 = createApp({ env: { NODE_ENV: "test", PAYMENT_PROVIDER: "mock", SITE_URL: "https://example.org", ADMIN_TOKEN: ADMIN, ORDER_RATE_LIMIT: "1000", LOOKUP_RATE_LIMIT: "1000" },
    db: await openDbForTest(), mailer: mail2, now: () => NOW, roundsNow: () => NOW, fetchImpl: noNetwork });
  await new Promise((r) => app2.server.listen(0, r));
  const b2 = `http://127.0.0.1:${app2.server.address().port}`;
  const hdr = { "Content-Type": "application/json", ...adminH };
  try {
    const mk = await fetch(b2 + "/api/orders", { method: "POST", headers: { "Content-Type": "application/json", "x-region": "vn" }, body: JSON.stringify({
      kind: "registration", customer: { name: "No Bank", email: "nobank@example.org", phone: "0900000000" }, registration: { package: "early", entity: "Hanoi", role: "Member" } }) });
    const code = (await mk.json()).order.code;
    await fetch(`${b2}/api/admin/orders/${code}/approve`, { method: "POST", headers: hdr, body: "{}" });
    assert.equal(mail2.sent.filter((m) => m.html).length, 0);
    const r = await fetch(`${b2}/api/admin/orders/${code}/result-mail`, { method: "POST", headers: hdr, body: JSON.stringify({ confirm: true }) });
    assert.equal(r.status, 200);
    assert.doesNotMatch(mail2.sent.find((m) => m.html).html, /cid:qr/);
  } finally { app2.server.close(); }
});

test("the payment request and reminder mails are gone: no route, no template, no mark", async () => {
  const o = (await place()).json.order;
  await call("POST", `/api/admin/orders/${o.code}/approve`, {}, adminH);
  for (const path of ["payment-mail", "payment-reminder"]) assert.ok([403, 404].includes((await call("POST", `/api/admin/orders/${o.code}/${path}`, { confirm: true }, adminH)).status), path);
  assert.deepEqual(Object.keys(DEFAULTS), ["result_pass", "result_fail", "payment_confirmed"]);
  assert.equal((await call("POST", `/api/admin/orders/${o.code}/mail-sent`, { kind: "payment_request", confirm: true }, adminH)).status, 400);
  assert.equal(mailsTo(`pm${n}@example.org`).length, 0);
});

test("a failed payment send does not change the count", async () => {
  const o = (await place()).json.order;
  await call("POST", `/api/admin/orders/${o.code}/approve`, {}, adminH);
  const send = mailer.send;
  mailer.send = async () => { throw new Error("delivery failed"); };
  try {
    const result = await call("POST", `/api/admin/orders/${o.code}/result-mail`, { confirm: true }, adminH);
    assert.equal(result.status, 500);
    const state = (await app.db.query("SELECT payment_mail_count, payment_mail_at FROM registrations WHERE code=$1", [o.code])).rows[0];
    assert.equal(state.payment_mail_count, 0);
    assert.equal(state.payment_mail_at, null);
  } finally { mailer.send = send; }
});

test("migration backfills existing sent registrations only", async () => {
  const sql = await readFile(new URL("../migrations/026_payment_mail_count.sql", import.meta.url), "utf8");
  await app.db.tx(async (q) => {
    await q.query("CREATE TEMP TABLE orders (payment_mail_at timestamptz) ON COMMIT DROP");
    await q.query("INSERT INTO orders VALUES (now()), (NULL)");
    await q.query(sql);
    const { rows } = await q.query("SELECT payment_mail_count FROM orders ORDER BY payment_mail_count DESC");
    assert.deepEqual(rows.map((r) => r.payment_mail_count), [1, 0]);
  });
});

test("payment mail text lists bank, account, amount and the exact transfer content", () => {
  const mail = renderMail(DEFAULTS.result_pass, { name: "Test", code: "ILD23456789", amount: "1,000 VND", fee: "1,000 VND", transfer_format: "ILEAD 2027 Early Bird A B", memo: "ILEAD 2027 Early Bird A B", bank: "TCB", account: "1234567890" });
  for (const value of ["Techcombank", "1234567890", "1,000 VND", "ILEAD 2027 Early Bird A B"]) assert.ok(mail.text.includes(value), value);
  assert.ok(!mail.images.some((i) => i.cid === "qr"), "no QR without a QR image");
  assert.equal(crc16("123456789"), "29B1");
});


test("admin templates: needs sign-in, save with history, preview, reset", async () => {
  assert.equal((await call("GET", "/api/admin/mail-templates/result_pass")).status, 401);
  const def = await call("GET", "/api/admin/mail-templates/result_pass", undefined, adminH);
  assert.equal(def.json.template.isDefault, true);
  const put = await call("PUT", "/api/admin/mail-templates/result_pass", { subject: "Pay {code}", body_html: "<p>Hi {name}</p><script>x()</script>{qr}" }, adminH);
  assert.equal(put.status, 200, put.text);
  assert.ok(!put.json.template.body_html.includes("script"));
  const prev = await call("POST", "/api/admin/mail-templates/result_pass/preview", {}, adminH);
  assert.match(prev.json.html, /Hi Nguyen Van A/);
  assert.equal((await call("GET", "/api/admin/mail-templates/result_pass/history", undefined, adminH)).json.history.length, 1);
  const test1 = await call("POST", "/api/admin/mail-templates/result_pass/test", { to: "not an address" }, adminH);
  assert.equal(test1.status, 400);
  const reset = await call("POST", "/api/admin/mail-templates/result_pass/reset", {}, adminH);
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
  for (const [key, t] of Object.entries(DEFAULTS)) assert.ok(!`${t.subject}${t.body_html}`.includes("{code}"), `${key} prints no order code`);
});

test("mail builder: html + inline image produce multipart/related, plain text stays simple", () => {
  const raw = buildRawMessage({ from: "a@example.org", to: "b@example.org", subject: "s", text: "plain", html: '<img src="cid:qr">', images: [{ cid: "qr", type: "image/gif", data: Buffer.from("GIF89a") }] }).toString();
  assert.match(raw, /multipart\/related/);
  assert.match(raw, /multipart\/alternative/);
  assert.match(raw, /Content-ID: <qr>/);
  const plain = buildRawMessage({ from: "a@example.org", to: "b@example.org", subject: "s", text: "plain" }).toString();
  assert.ok(!/multipart/.test(plain));
});


test("IDG default mails omit QR instructions, empty QR column, and domestic fee policy fallback", () => {
  const vars = { name: "Test", code: "ILD1", amount: "1,000 VND", memo: "MEMO", bank: "TCB", account: "123", holder: "TEST", swift: "SWIFT", idg: { fee: "1,000 VND" }, fee_policy_url: "" };
  for (const key of ["result_pass"]) {
    const mail = renderMail(DEFAULTS[key], vars, { siteUrl: "https://example.org", templateKey: key });
    assert.doesNotMatch(mail.html, /cid:qr|https:\/\/example.org\/fees/i);
    assert.doesNotMatch(mail.text, /scan|use (?:the |a )?QR/i);
    assert.ok(!mail.images.some((image) => image.cid === "qr"));
    if (key === "result_pass") assert.doesNotMatch(mail.html, /<td[^>]*class="m-col"[^>]*>\s*<p[^>]*>\s*<\/p>\s*<\/td>/);
  }
});
