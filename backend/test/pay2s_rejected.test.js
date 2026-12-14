import { test, before, after, mock } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { createMailer } from "../src/mail.js";
import { SITE } from "../src/catalog.js";
import { createPay2sCollection, sanitizePay2sMessage } from "../src/pay2s.js";
import { openDbForTest, closeTestDbs } from "./helpers.js";

/* A rejected Pay2S create reply: the error names the code and Pay2S's message, the admin reply is 502 pay2s_rejected, and no key,
   signature or body value reaches the thrown message or the logs. All values here are fake. */
SITE.roundsNowOverride = "2026-12-17T10:00:00+07:00";
const NOW = Date.parse("2026-12-17T10:00:00+07:00");
const SECRET = "FAKESECRET_zq9Kd3LmPwX7TyVb";
const ACCESS = "FAKEACCESS_rT5nUa8WcYh2";
const HEX_SIG = "a".repeat(64);
const ENV = {
  NODE_ENV: "test", PAY2S_PARTNER_CODE: "PTEST", PAY2S_ACCESS_KEY: ACCESS, PAY2S_SECRET_KEY: SECRET,
  PAY2S_BANK_ID: "TCB", PAY2S_ACCOUNT_NO: "19037000001", PAY2S_IPN_URL: "https://example.org/api/payments/webhook/pay2s"
};
const ORDER = { code: "ABC123XYZ", amount: 500000 };
const NO_SECRET = (text) => {
  assert.ok(!String(text).includes(SECRET), "secret key leaked");
  assert.ok(!String(text).includes(ACCESS), "access key leaked");
  assert.ok(!String(text).includes(HEX_SIG), "signature-like value leaked");
};
const replyWith = (body, status = 200) => async () => new Response(body, { status, headers: { "Content-Type": "application/json" } });
const jsonReply = (obj, status = 200) => replyWith(JSON.stringify(obj), status);

async function rejectionOf(fetchImpl) {
  try {
    await createPay2sCollection(ORDER, ENV, fetchImpl);
  } catch (e) {
    return e;
  }
  assert.fail("expected a rejection");
}

test("resultCode 9999 with a message: error keeps the prefix, the code and the sanitised Pay2S message", async () => {
  const logs = mock.method(console, "error", () => {});
  try {
    const e = await rejectionOf(jsonReply({ resultCode: 9999, message: "Amount not allowed" }));
    assert.equal(e.message, "pay2s_rejected_9999: Amount not allowed");
    assert.equal(e.pay2sCode, 9999);
    assert.equal(e.pay2sMessage, "Amount not allowed");
    assert.equal(logs.mock.callCount(), 1, "one log line per rejection");
    const [tag, line] = logs.mock.calls[0].arguments;
    assert.equal(tag, "[pay2s_rejected]");
    assert.deepEqual(JSON.parse(line), { code: 9999, message: "Amount not allowed", keys: ["resultCode", "message"] });
  } finally {
    logs.mock.restore();
  }
});

test("missing resultCode: falls back to the HTTP status and logs only top-level key names", async () => {
  const logs = mock.method(console, "error", () => {});
  try {
    const e = await rejectionOf(jsonReply({ message: "no code here", extra: { nested: SECRET } }));
    assert.equal(e.message, "pay2s_rejected_200: no code here");
    assert.equal(e.pay2sCode, 200);
    assert.equal(logs.mock.callCount(), 1);
    const line = logs.mock.calls[0].arguments[1];
    assert.deepEqual(JSON.parse(line).keys, ["message", "extra"]);
    NO_SECRET(line);
    NO_SECRET(e.message);
  } finally {
    logs.mock.restore();
  }
});

test("non-JSON body: pay2s_bad_response with no body or secret in the error", async () => {
  const logs = mock.method(console, "error", () => {});
  try {
    const e = await rejectionOf(replyWith(`<html>gateway ${SECRET} ${HEX_SIG}</html>`, 502));
    assert.equal(e.message, "pay2s_bad_response");
    assert.equal(logs.mock.callCount(), 0);
    NO_SECRET(e.message);
  } finally {
    logs.mock.restore();
  }
});

test("secrets, signature-like tokens and long text are removed from the Pay2S message", async () => {
  const logs = mock.method(console, "error", () => {});
  try {
    const hostile = `bad ${SECRET} and ${ACCESS} sig=${HEX_SIG} token eyJhbGciOiJIUzI1NiJ9.payload.part\nline2 ${"x".repeat(300)}`;
    const e = await rejectionOf(jsonReply({ resultCode: 1005, message: hostile }));
    NO_SECRET(e.message);
    NO_SECRET(logs.mock.calls[0].arguments.join(" "));
    assert.ok(e.message.startsWith("pay2s_rejected_1005: "));
    assert.ok(e.pay2sMessage.length <= 200, `message is ${e.pay2sMessage.length} chars`);
    assert.ok(!/[\n\r]/.test(e.message));
    assert.match(e.pay2sMessage, /\[redacted\]/);
  } finally {
    logs.mock.restore();
  }
});

test("sanitizePay2sMessage: plain text passes, key-looking text is redacted", () => {
  assert.equal(sanitizePay2sMessage("Invalid partner", {}), "Invalid partner");
  assert.equal(sanitizePay2sMessage(42, {}), "");
  assert.equal(sanitizePay2sMessage(`x ${SECRET}`, { secretKey: SECRET }), "x [redacted]");
  assert.equal(sanitizePay2sMessage("accessKey=abc signature: 123", {}), "[redacted] [redacted] 123");
});

/* End to end: the admin payment-mail reply is 502 with code pay2s_rejected and the Pay2S reason. */
const ADMIN = "pay2s-rejected-admin-token";
const adminH = { Authorization: `Bearer ${ADMIN}` };
let reject = false;
const stubFetch = async (_url, init) => {
  if (reject) return jsonReply({ resultCode: 9999, message: `Denied for ${ACCESS}` }, 200)();
  const sent = JSON.parse(init.body);
  return jsonReply({
    resultCode: 0, message: "ok", partnerCode: sent.partnerCode, orderId: sent.orderId, requestId: sent.requestId, amount: sent.amount,
    orderInfo: "PTESTMEMO" + sent.orderId.slice(-6), qrList: [{ account_number: ENV.PAY2S_ACCOUNT_NO, bank_id: "TCB" }]
  })();
};
let app, base, n = 0;
before(async () => {
  app = createApp({
    env: { ...ENV, PAYMENT_PROVIDER: "mock", BANK_ACCOUNT_NO: "0000000000", BANK_ACCOUNT_NAME: "TEST", SITE_URL: "https://example.org",
      ADMIN_TOKEN: ADMIN, ORDER_RATE_LIMIT: "1000", LOOKUP_RATE_LIMIT: "1000", ADMIN_RATE_LIMIT: "1000", PAY2S_IPN_RATE_LIMIT: "1000" },
    db: await openDbForTest(), mailer: createMailer(), now: () => NOW, roundsNow: () => NOW, fetchImpl: stubFetch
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
const place = async () => {
  const r = await call("POST", "/api/orders", {
    kind: "registration", customer: { name: `Rejected ${++n}`, email: `rej${n}@example.org`, phone: "0900000000" },
    registration: { package: "early", entity: "Hanoi", role: "Member" }
  }, { "x-region": "vn" });
  assert.equal(r.status, 200, r.text);
  return r.json.order;
};

test("admin payment-mail resend: 502 pay2s_rejected with the Pay2S message and no secret", async () => {
  const logs = mock.method(console, "error", () => {});
  try {
    const o = await place();
    reject = true;
    const approved = await call("POST", `/api/admin/orders/${o.code}/approve`, {}, adminH);
    assert.equal(approved.status, 200, approved.text);
    const r = await call("POST", `/api/admin/orders/${o.code}/payment-mail`, {}, adminH);
    reject = false;
    assert.equal(r.status, 502, r.text);
    assert.equal(r.json.code, "pay2s_rejected");
    assert.match(r.json.error, /code 9999/);
    assert.match(r.json.error, /Pay2S said: Denied for \[redacted\]/);
    NO_SECRET(r.text);
    for (const c of logs.mock.calls) NO_SECRET(c.arguments.join(" "));
  } finally {
    reject = false;
    logs.mock.restore();
  }
});
