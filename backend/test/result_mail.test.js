import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { DEFAULTS } from "../src/mail_template.js";
import { openDbForTest, closeTestDbs } from "./helpers.js";

const ADMIN = "resmail-token";
const SECRET = "resmail-session-secret-0123456789abcdef";
const adminH = { Authorization: `Bearer ${ADMIN}` };
const T0 = Date.parse("2026-12-19T05:00:00Z");

async function call(base, method, path, body, headers = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* non-json */ }
  return { status: res.status, json, text };
}

test.after(closeTestDbs);

test("result mails: no auto-mail on reject, confirm:true required, pass carries QR + fees + due date, fail carries no reason, RBAC & sanitizer enforced", async () => {
  const sent = [];
  const app = createApp({
    db: await openDbForTest(),
    now: () => T0,
    mailer: { send: async (m) => { sent.push(m); return { id: `m${sent.length}` }; } },
    env: {
      NODE_ENV: "test",
      ADMIN_TOKEN: ADMIN,
      ADMIN_SESSION_SECRET: SECRET,
      SITE_URL: "https://ilead.test",
      BANK_ID: "MB",
      BANK_ACCOUNT_NO: "0123456789",
      BANK_ACCOUNT_NAME: "AIESEC VN"
    }
  });
  await new Promise((r) => app.server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  let seq = 0;
  const reg = async () => {
    seq += 1;
    const r = await call(base, "POST", "/api/orders", {
      kind: "registration",
      customer: { name: `Delegate ${seq}`, email: `res${seq}@example.org`, phone: "0900000001" },
      registration: { package: "early", entity: "Hanoi", role: "Member", id_number: `RES${String(seq).padStart(9, "0")}` }
    });
    assert.equal(r.status, 200, r.text);
    return r.json.order;
  };

  try {
    // Create Dele (orders.manage) and F&L (payments.manage) accounts
    await call(base, "POST", "/api/admin/users", { name: "Dele", email: "dele-rm@example.org", password: "Password1234!", role: "dele" }, adminH);
    await call(base, "POST", "/api/admin/users", { name: "FL", email: "fl-rm@example.org", password: "Password1234!", role: "fl" }, adminH);
    const deleH = { Authorization: `Bearer ${(await call(base, "POST", "/api/admin/login", { email: "dele-rm@example.org", password: "Password1234!" })).json.token}` };
    const flH = { Authorization: `Bearer ${(await call(base, "POST", "/api/admin/login", { email: "fl-rm@example.org", password: "Password1234!" })).json.token}` };

    const passOrder = await reg();
    const failOrder = await reg();
    const reviewOrder = await reg();

    // 1. Transition to REJECTED sends ZERO mails
    assert.equal((await call(base, "POST", `/api/admin/orders/${failOrder.code}/reject`, { reason: "Internal secret reason" }, deleH)).status, 200);
    assert.equal(sent.length, 0);

    // 2. Approve sends ZERO mails
    assert.equal((await call(base, "POST", `/api/admin/orders/${passOrder.code}/approve`, {}, deleH)).status, 200);
    assert.equal(sent.length, 0);

    // 3. Without confirm:true -> 400 confirmation_required, sends nothing
    const noConfirm = await call(base, "POST", `/api/admin/orders/${passOrder.code}/result-mail`, {}, deleH);
    assert.equal(noConfirm.status, 400);
    assert.equal(noConfirm.json.code, "confirmation_required");
    assert.equal(sent.length, 0);

    // 4. RBAC: F&L cannot send result mail (403); Dele can
    const flTry = await call(base, "POST", `/api/admin/orders/${passOrder.code}/result-mail`, { confirm: true }, flH);
    assert.equal(flTry.status, 403);

    // 5. IN_REVIEW cannot receive result mail (409)
    const revTry = await call(base, "POST", `/api/admin/orders/${reviewOrder.code}/result-mail`, { confirm: true }, deleH);
    assert.equal(revTry.status, 409);

    // 6. Send pass mail (AWAITING_PAYMENT) -> contains QR GIF, Early Bird fees, due date, call-to-actions, notice, signature
    const passRes = await call(base, "POST", `/api/admin/orders/${passOrder.code}/result-mail`, { confirm: true }, deleH);
    assert.equal(passRes.status, 200, passRes.text);
    assert.equal(passRes.json.kind, "result_pass");
    assert.equal(sent.length, 1);
    const pm = sent[0];
    assert.equal(pm.to, passOrder.email);
    assert.match(pm.html, /CONGRATULATIONS/);
    assert.match(pm.html, /CALL-TO-ACTIONS/);
    assert.match(pm.html, /CRITICAL NOTICE/);
    assert.match(pm.html, /2\.900\.000 VND[\s\S]*2\.850\.000 VND/);
    assert.match(pm.html, /cid:qr/);
    assert.match(pm.html, /Organizing Committee/);
    const feeLinks = pm.html.match(/href="https:\/\/ilead\.test\/fees"/g) || [];
    const wanted = DEFAULTS.result_pass.body_html.match(/\{fee_policy_url\}/g).length;
    assert.equal(feeLinks.length, wanted, "every Fee Policy spot of result_pass is a link");
    assert.ok(pm.images.some((img) => img.cid === "qr" && img.type === "image/gif" && img.data.length > 50));

    // 7. Send fail mail (REJECTED) -> thanks, re-apply, NO reject reason, NO QR image
    const failRes = await call(base, "POST", `/api/admin/orders/${failOrder.code}/result-mail`, { confirm: true }, deleH);
    assert.equal(failRes.status, 200, failRes.text);
    assert.equal(failRes.json.kind, "result_fail");
    assert.equal(sent.length, 2);
    const fm = sent[1];
    assert.equal(fm.to, failOrder.email);
    assert.match(fm.html, /YOUR EARLY BIRD SPOT HASN&#39;T BEEN SECURED|YOUR EARLY BIRD SPOT HASN'T BEEN SECURED/);
    assert.match(fm.html, /next registration rounds/i);
    assert.doesNotMatch(fm.html, /Internal secret reason/);
    assert.doesNotMatch(fm.html, /cid:qr/);
    assert.ok(!fm.images.some((img) => img.cid === "qr"));

    // 8. Template edit + sanitizer + preview + test-send + reset
    const saveRes = await call(base, "PUT", "/api/admin/mail-templates/result_pass", {
      subject: "Custom pass {code}",
      body_html: "<p>{result_badge}</p><script>alert(1)</script><p onclick=\"evil()\">Hi {name}</p><p>{fee_card}</p><p>{qr}</p>"
    }, deleH);
    assert.equal(saveRes.status, 200, saveRes.text);
    assert.doesNotMatch(saveRes.json.template.body_html, /script|onclick|evil/i);

    const prevRes = await call(base, "POST", "/api/admin/mail-templates/result_pass/preview", {
      subject: "Preview {code}",
      body_html: "<p>{result_badge}</p><p>{fee_card}</p><p>{critical_notice}</p><p>{signature}</p>"
    }, deleH);
    assert.equal(prevRes.status, 200, prevRes.text);
    assert.match(prevRes.json.html, /YOU HAVE PASSED THE APPLICATION ROUND/);
    assert.match(prevRes.json.html, /2026-12-25/);
    assert.match(prevRes.json.html, /ILEAD 2027 Organising Committee/);

    const testRes = await call(base, "POST", "/api/admin/mail-templates/result_fail/test", {
      to: "qa@example.org"
    }, deleH);
    assert.equal(testRes.status, 200, testRes.text);
    assert.equal(sent.length, 3);
    assert.match(sent[2].subject, /^\[TEST\]/);

    const resetRes = await call(base, "POST", "/api/admin/mail-templates/result_pass/reset", {}, deleH);
    assert.equal(resetRes.status, 200, resetRes.text);
    assert.equal(resetRes.json.template.isDefault, true);
  } finally {
    app.server.close();
  }
});
