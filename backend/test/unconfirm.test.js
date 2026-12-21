import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { SITE } from "../src/catalog.js";
import { openDbForTest, closeTestDbs } from "./helpers.js";

/* "Send back to awaiting payment" undoes a payment confirmation, and the admin list filter data (stage=all, entities). Fake data only. */
SITE.roundsNowOverride = "2026-12-17T10:00:00+07:00";
const NOW = Date.parse("2026-12-17T10:00:00+07:00");
const ADMIN = "admin-token-for-tests";
const AUTH = { Authorization: `Bearer ${ADMIN}` };
const sent = [];
let app, base, n = 0;

before(async () => {
  app = createApp({
    env: { NODE_ENV: "test", PAYMENT_PROVIDER: "mock", PAYMENT_MODE: "manual", BANK_ACCOUNT_NO: "0000000000", BANK_ACCOUNT_NAME: "TEST ACCOUNT",
      ADMIN_TOKEN: ADMIN, ORDER_RATE_LIMIT: "1000", LOOKUP_RATE_LIMIT: "1000", ADMIN_RATE_LIMIT: "1000", AUTH_IP_RATE_LIMIT: "1000" },
    db: await openDbForTest(), mailer: { async send(m) { sent.push(m); } }, now: () => NOW, roundsNow: () => NOW
  });
  await new Promise((r) => app.server.listen(0, r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(async () => { app.server.close(); await closeTestDbs(); });

const call = async (method, path, body, headers = {}) => {
  const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, json, text };
};
const admin = (method, path, body) => call(method, path, body, AUTH);
const act = (code, action, body = {}) => admin("POST", `/api/admin/registrations/${code}/${action}`, body);
const row = async (code) => (await app.db.query("SELECT * FROM registrations WHERE code=$1", [code])).rows[0];
const memberRows = async (code) => (await app.db.query("SELECT * FROM registration_member_payments WHERE registration_code=$1 ORDER BY position", [code])).rows;
const lastLog = async (code) => (await app.db.query("SELECT from_status, to_status, by, note FROM registration_status_log WHERE registration_code=$1 ORDER BY id DESC LIMIT 1", [code])).rows[0];

const person = (over = {}) => ({
  entity: "Hanoi", date_of_birth: "2003-05-17", id_issue_date: "2020-01-01", vat_invoice: "No", gender: "Female", id_number: `0040${String(++n).padStart(8, "0")}`,
  social_link: "https://facebook.com/someone", function: "iGV", role: "Team Member", expected_role: "Team Leader", tshirt_size: "M",
  why_attend: "To learn.", contribution: "Plan.", agenda_expectation: "Good.", tribe_expectation: "People.", food_preference: "None", medical: "N/A",
  room_arrangement: "No preference", emergency_contact: "A Parent - 0900000000 - Mother", night_expectation: "Fun.", ...over
});
const order = async (registration) => {
  const i = ++n;
  const r = await call("POST", "/api/orders", { kind: "registration", customer: { name: `Back Person ${i}`, email: `back${i}@example.org`, phone: "0900000000" }, registration });
  assert.equal(r.status, 200, r.text);
  return r.json.order.code;
};
const approved = async (code) => { assert.equal((await act(code, "approve")).status, 200); return code; };
const single = async () => approved(await order({ form: "v2", package: "full", consent: true, ack_english: true, ...person() }));
const combo = async () => approved(await order({
  form: "v2", package: "group3", consent: true, ack_english: true, ...person(),
  members: [2, 3].map((k) => ({ full_name: `Member ${k}`, email: `member${++n}@example.org`, phone: "0900000000", ...person({ entity: "NEU" }) }))
}));

test("sending a paid registration back clears the confirmation, logs who and why, and sends no mail", async () => {
  const c = await single();
  assert.equal((await act(c, "confirm", { by: "OC", reference: "FT1", note: "seen" })).status, 200);
  assert.equal((await act(c, "paid-mail", { confirm: true })).status, 200);
  const paid = await row(c);
  assert.ok(paid.checkin_token && paid.paid_mail_at);
  const mails = sent.length;
  for (const body of [{}, { reason: "  " }, { reason: "x", other: 1 }]) assert.equal((await act(c, "unconfirm", body)).status, 400, JSON.stringify(body));
  const r = await act(c, "unconfirm", { reason: "Wrong transfer", by: "OC Lan" });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.order.status, "AWAITING_PAYMENT");
  const o = await row(c);
  for (const col of ["paid_at", "confirmed_by", "paid_method", "paid_reference", "paid_note", "checkin_token", "note", "paid_mail_at", "paid_mail_by"]) assert.equal(o[col], null, col);
  assert.equal(o.paid_mail_count, paid.paid_mail_count, "the count stays");
  assert.deepEqual(await lastLog(c), { from_status: "PAID", to_status: "AWAITING_PAYMENT", by: "OC Lan", note: "Wrong transfer" });
  assert.equal(sent.length, mails, "no e-mail");
  assert.equal((await act(c, "unconfirm", { reason: "again" })).json.code, "wrong_state");
  assert.equal((await act(c, "confirm")).status, 200);
  assert.notEqual((await row(c)).checkin_token, paid.checkin_token, "a new check-in code");
});

test("sending back needs the payments permission rule and an existing paid registration", async () => {
  assert.equal((await call("POST", "/api/admin/registrations/NOPE/unconfirm", { reason: "x" })).status, 401);
  assert.equal((await act("NOPE", "unconfirm", { reason: "x" })).status, 404);
  assert.equal((await act(await single(), "unconfirm", { reason: "x" })).json.code, "wrong_state");
});

test("a refund or price difference, or a VAT invoice, blocks sending back until it is dealt with", async () => {
  const c = await single();
  await act(c, "confirm");
  const added = await admin("POST", `/api/admin/registrations/${c}/adjustments`, { kind: "refund", amount: 1000, reason: "test" });
  assert.equal(added.status, 201, added.text);
  assert.equal((await act(c, "unconfirm", { reason: "x" })).json.code, "adjustments_open");
  await app.db.query("UPDATE registration_adjustments SET status='voided' WHERE registration_code=$1", [c]);
  await app.db.query("UPDATE registrations SET vat_document_at=now() WHERE code=$1", [c]);
  assert.equal((await act(c, "unconfirm", { reason: "x" })).json.code, "vat_attached");
  assert.equal((await row(c)).status, "PAID");
});

test("Combo 3: only the chosen member is cleared; the registration goes back if it was paid", async () => {
  const c = await combo();
  for (const p of [1, 2, 3]) assert.equal((await act(c, `members/${p}/confirm`)).status, 200);
  for (const p of [1, 2]) assert.equal((await act(c, `members/${p}/paid-mail`, { confirm: true })).status, 200);
  assert.equal((await act(c, "unconfirm", { reason: "x" })).json.code, "confirm_per_member");
  const mails = sent.length;
  const r = await act(c, "members/2/unconfirm", { reason: "Bounced", by: "OC" });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.order.status, "AWAITING_PAYMENT");
  assert.deepEqual(r.json.members.map((m) => m.paid), [true, false, true]);
  assert.equal(r.json.members[1].paidMailAt, null);
  const [one, two] = await memberRows(c);
  assert.ok(one.paid_mail_at && one.confirmed_at);
  assert.equal(two.confirmed_by, null);
  let o = await row(c);
  assert.equal(o.paid_at, null);
  assert.equal(o.checkin_token, null);
  assert.equal(o.paid_mail_at.getTime(), one.paid_mail_at.getTime());
  assert.deepEqual(await lastLog(c), { from_status: "PAID", to_status: "AWAITING_PAYMENT", by: "OC", note: "member 2: Bounced" });

  assert.equal((await act(c, "members/2/unconfirm", { reason: "x" })).json.code, "not_paid");
  assert.equal((await act(c, "members/1/unconfirm", { reason: "Also wrong", by: "OC" })).status, 200);
  assert.deepEqual(await lastLog(c), { from_status: "AWAITING_PAYMENT", to_status: "AWAITING_PAYMENT", by: "OC", note: "member 1: Also wrong" });
  o = await row(c);
  assert.equal(o.status, "AWAITING_PAYMENT");
  assert.equal(o.paid_mail_at, null);
  assert.equal(sent.length, mails, "no e-mail");
});

test("stage=all lists every stage, with the LC / OE answers for the filter", async () => {
  const s = await single(), g = await combo();
  const rows = (await admin("GET", "/api/admin/registrations?stage=all")).json.orders;
  const of = (c) => rows.find((x) => x.code === c);
  assert.deepEqual(of(s).entities, ["Hanoi"]);
  assert.deepEqual(of(g).entities, ["Hanoi", "NEU"]);
  assert.ok(new Set(rows.map((x) => x.stage)).size > 1, "more than one stage");
  assert.equal((await admin("GET", "/api/admin/registrations?stage=nope")).status, 400);
});
