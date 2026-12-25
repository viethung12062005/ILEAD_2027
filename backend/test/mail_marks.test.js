import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { openDbForTest, closeTestDbs } from "./helpers.js";

const ADMIN = "marks-token";
const adminH = { Authorization: `Bearer ${ADMIN}` };
const T0 = Date.parse("2026-12-19T05:00:00Z");

async function call(base, method, path, body, headers = {}) {
  const res = await fetch(base + path, { method, headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* non-json */ }
  return { status: res.status, json, text };
}

test.after(closeTestDbs);

test("mark as sent manually: records who and when, sends nothing, counts as sent, never blocks a real send, follows permissions", async () => {
  const sent = [];
  const app = createApp({
    db: await openDbForTest(), now: () => T0,
    mailer: { send: async (m) => { sent.push(m); return { id: `m${sent.length}` }; } },
    env: { NODE_ENV: "test", ADMIN_TOKEN: ADMIN, ADMIN_SESSION_SECRET: "marks-session-secret-0123456789abcdef", SITE_URL: "https://ilead.test", BANK_ID: "MB", BANK_ACCOUNT_NO: "0123456789", BANK_ACCOUNT_NAME: "SAMPLE" }
  });
  await new Promise((r) => app.server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  let seq = 0;
  const reg = async () => {
    seq += 1;
    const r = await call(base, "POST", "/api/orders", { kind: "registration", customer: { name: `Delegate ${seq}`, email: `mk${seq}@example.org`, phone: "0900000001" }, registration: { package: "early", entity: "Hanoi", role: "Member", id_number: `MKS${String(seq).padStart(9, "0")}` } });
    assert.equal(r.status, 200, r.text);
    return r.json.order;
  };
  const row = async (code) => (await call(base, "GET", `/api/admin/orders/${code}`, null, adminH)).json.order;
  const mark = (code, body, h = adminH) => call(base, "POST", `/api/admin/orders/${code}/mail-sent`, body, h);

  try {
    for (const [name, email, role] of [["Dele", "dele-mk@example.org", "dele"], ["FL", "fl-mk@example.org", "fl"]]) await call(base, "POST", "/api/admin/users", { name, email, password: "Password1234!", role }, adminH);
    const login = async (email) => ({ Authorization: `Bearer ${(await call(base, "POST", "/api/admin/login", { email, password: "Password1234!" })).json.token}` });
    const deleH = await login("dele-mk@example.org"), flH = await login("fl-mk@example.org");

    const a = await reg();
    assert.equal((await call(base, "POST", `/api/admin/orders/${a.code}/approve`, {}, deleH)).status, 200);
    assert.equal(sent.length, 0, "approve sends nothing");
    assert.deepEqual((await row(a.code)).mailMarks, []);

    // confirm:true is required, unknown fields and kinds are refused, a note has a limit
    assert.equal((await mark(a.code, { kind: "result_pass" }, deleH)).json.code, "confirmation_required");
    assert.equal((await mark(a.code, { kind: "nope", confirm: true }, deleH)).status, 400);
    assert.equal((await mark(a.code, { kind: "result_pass", confirm: true, extra: 1 }, deleH)).status, 400);
    assert.equal((await mark(a.code, { kind: "result_pass", confirm: true, note: "x".repeat(501) }, deleH)).status, 400);

    // permissions follow the mail: F&L cannot mark a result mail, Dele cannot mark a payment mail
    assert.equal((await mark(a.code, { kind: "result_pass", confirm: true }, flH)).status, 403);
    assert.equal((await mark(a.code, { kind: "payment_confirmed", confirm: true }, deleH)).status, 403);

    // a mark that does not apply to the status is refused
    assert.equal((await mark(a.code, { kind: "result_fail", confirm: true }, deleH)).status, 409);

    const first = await mark(a.code, { kind: "result_pass", confirm: true, note: "sent from the shared mailbox" }, deleH);
    assert.equal(first.status, 200, first.text);
    assert.equal(first.json.first, true);
    assert.equal(sent.length, 0, "a mark sends nothing");
    let o = await row(a.code);
    assert.equal(o.mailMarks.length, 1);
    assert.equal(o.mailMarks[0].kind, "result_pass");
    assert.equal(o.mailMarks[0].via, "manual");
    assert.equal(o.mailMarks[0].marks, 1);
    assert.equal(o.mailMarks[0].note, "sent from the shared mailbox");
    assert.ok(o.mailMarks[0].lastBy && o.mailMarks[0].lastAt);
    assert.equal(o.paymentMailCount, 0, "the system counters are untouched");

    // a second click adds a log line but not a second "sent"
    const second = await mark(a.code, { kind: "result_pass", confirm: true }, deleH);
    assert.equal(second.json.first, false);
    o = await row(a.code);
    assert.equal(o.mailMarks.length, 1);
    assert.equal(o.mailMarks[0].marks, 2);

    // the list carries the mark too
    const list = (await call(base, "GET", "/api/admin/orders?stage=all", null, adminH)).json;
    const listed = (list.orders || list.registrations || []).find((r) => r.code === a.code);
    assert.equal(listed.mailMarks.length, 1);

    // a real send still works afterwards
    const real = await call(base, "POST", `/api/admin/orders/${a.code}/result-mail`, { confirm: true }, deleH);
    assert.equal(real.status, 200, real.text);
    assert.equal(sent.length, 1);
    o = await row(a.code);
    assert.equal(o.mailMarks.length, 1, "the mark stays next to the system send");
    assert.equal(o.paymentMailCount, 1);

    // payment confirmed: F&L marks it after the registration is paid
    assert.equal((await mark(a.code, { kind: "payment_confirmed", confirm: true }, flH)).status, 409, "not paid yet");
    assert.equal((await call(base, "POST", `/api/admin/orders/${a.code}/confirm`, { override: true }, flH)).status, 200);
    const paidMark = await mark(a.code, { kind: "payment_confirmed", confirm: true }, flH);
    assert.equal(paidMark.status, 200, paidMark.text);
    assert.equal(sent.length, 1);
    o = await row(a.code);
    assert.ok(o.mailMarks.some((m) => m.kind === "payment_confirmed"));
    assert.equal(o.paidMailCount ?? 0, 0, "the system paid-mail counter is untouched");
    const later = await call(base, "POST", `/api/admin/orders/${a.code}/paid-mail`, { confirm: true }, flH);
    assert.equal(later.status, 200, later.text);
    assert.equal(sent.length, 2);

    // a rejected registration takes the fail mark
    const b = await reg();
    assert.equal((await call(base, "POST", `/api/admin/orders/${b.code}/reject`, { reason: "r" }, deleH)).status, 200);
    assert.equal(sent.length, 2, "reject sends nothing");
    assert.equal((await mark(b.code, { kind: "result_fail", confirm: true }, deleH)).status, 200);
    assert.equal((await row(b.code)).mailMarks[0].kind, "result_fail");

    // an unknown code is 404
    assert.equal((await mark("NOPE12345", { kind: "result_pass", confirm: true }, deleH)).status, 404);
  } finally {
    await new Promise((r) => app.server.close(r));
  }
});
