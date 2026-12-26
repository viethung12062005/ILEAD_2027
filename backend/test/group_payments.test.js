import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createApp } from "../src/server.js";
import { SITE } from "../src/catalog.js";
import { openDbForTest, closeTestDbs } from "./helpers.js";

/* Combo 3: one registration and one review, three payers. Fake data only. */
SITE.roundsNowOverride = "2026-12-17T10:00:00+07:00";
const T0 = Date.parse("2026-12-17T10:00:00+07:00");
const ADMIN = "grouppay-token";
const AUTH = { Authorization: `Bearer ${ADMIN}` };
const PER = 3020000; // Group of 3, north, per person
let clock = T0, app, base, db, n = 0, failTo = null;
const sent = [];

before(async () => {
  db = await openDbForTest();
  app = createApp({
    db, now: () => clock, roundsNow: () => T0,
    mailer: { send: async (m) => { if (m.to === failTo) throw new Error("smtp down"); sent.push(m); return { id: `m${sent.length}` }; } },
    env: { NODE_ENV: "test", ADMIN_TOKEN: ADMIN, ADMIN_SESSION_SECRET: "grouppay-session-secret-0123456789abcdef", SITE_URL: "https://ilead.test",
      BANK_ID: "MB", BANK_ACCOUNT_NO: "0123456789", BANK_ACCOUNT_NAME: "AIESEC VN", ORDER_RATE_LIMIT: "1000", LOOKUP_RATE_LIMIT: "1000", ADMIN_RATE_LIMIT: "1000" }
  });
  await new Promise((r) => app.server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(async () => { app.server.close(); await closeTestDbs(); });

const call = async (method, path, body, headers = AUTH) => {
  const r = await fetch(base + path, { method, headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* csv */ }
  return { status: r.status, json, text };
};
const person = (name) => {
  const i = ++n;
  return {
    full_name: name, email: `pay${i}@example.org`, phone: "0900000000", date_of_birth: "2003-05-17", id_issue_date: "2020-01-01", vat_invoice: "No", gender: "Female", id_number: `0030${String(i).padStart(8, "0")}`,
    social_link: "https://facebook.com/someone", entity: "Hanoi", function: "iGV", role: "Team Member", expected_role: "Team Leader", tshirt_size: "M",
    why_attend: "To learn.", contribution: "Plan.", agenda_expectation: "Good.", tribe_expectation: "People.", food_preference: "None", medical: "N/A",
    room_arrangement: "No preference", emergency_contact: "A Parent - 0900000000 - Mother", night_expectation: "Fun."
  };
};
const group = async () => {
  const people = [person("Lead Payer"), person("Second Payer"), person("Third Payer")];
  const { full_name, email, phone, ...lead } = people[0];
  const r = await call("POST", "/api/orders", { kind: "registration", customer: { name: full_name, email, phone },
    registration: { form: "v2", package: "group3", consent: true, ack_english: true, ...lead, members: people.slice(1) } }, {});
  assert.equal(r.status, 200, r.text);
  return { code: r.json.order.code, pollToken: r.json.pollToken, emails: people.map((p) => p.email), names: people.map((p) => p.full_name) };
};
const admin = (g, action, body = { confirm: true }) => call("POST", `/api/admin/orders/${g.code}/${action}`, body);
const confirmMember = (g, position) => admin(g, `members/${position}/confirm`, { reference: `ref-${position}` });
const row = async (g) => (await call("GET", "/api/admin/orders?stage=awaiting_payment")).json.orders.find((o) => o.code === g.code);
const money = async () => (await call("GET", "/api/admin/dashboard")).json.money;
const lookup = (g, email) => call("POST", "/api/orders/lookup", { code: g.code, email }, {});
const mailText = (m) => `${m.subject}\n${m.text}\n${m.html}`;
const TOTAL = /9[.,]060[.,]000/;
const SHARE = /3[.,]020[.,]000/;

test("result and payment mails go to each member with their own name, share and transfer content, once", async () => {
  const g = await group();
  assert.equal((await admin(g, "approve", {})).status, 200);
  sent.length = 0;
  const r = await admin(g, "result-mail");
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.recipients, 3);
  assert.deepEqual(sent.map((m) => m.to), g.emails);
  const members = (await row(g)).members;
  assert.deepEqual(members.map((m) => m.amount), [PER, PER, PER]);
  assert.equal(new Set(members.map((m) => m.transferContent)).size, 3);
  sent.forEach((m, i) => {
    assert.ok(mailText(m).includes(g.names[i]), "own name");
    assert.match(mailText(m), SHARE);
    assert.doesNotMatch(mailText(m), TOTAL);
  });
  assert.equal((await admin(g, "result-mail")).json.code, "already_sent");
  assert.equal((await admin(g, "payment-mail")).json.code, "already_sent");
  assert.equal(sent.length, 3);
  assert.equal((await admin(g, "payment-reminder")).status, 200);
  assert.equal((await admin(g, "payment-reminder")).json.code, "already_sent");
  assert.equal(sent.length, 6);
  for (const m of sent) assert.doesNotMatch(mailText(m), TOTAL);
});

test("only the newbie member of a Combo 3 is asked for the HR Approval letter", async () => {
  const people = [person("Lead Payer"), { ...person("New Payer"), role: "Newbie (less than 3 months)" }, person("Third Payer")];
  const { full_name, email, phone, ...lead } = people[0];
  const made = await call("POST", "/api/orders", { kind: "registration", customer: { name: full_name, email, phone },
    registration: { form: "v2", package: "group3", consent: true, ack_english: true, ...lead, members: people.slice(1) } }, {});
  assert.equal(made.status, 200, made.text);
  const g = { code: made.json.order.code };
  await admin(g, "approve", {});
  sent.length = 0;
  assert.equal((await admin(g, "result-mail")).status, 200);
  assert.deepEqual(sent.map((m) => /HR Approval Letter/.test(mailText(m))), [false, true, false]);
  const [, newbie] = sent;
  assert.match(newbie.html, /href="https:\/\/docs\.google\.com\/document\/d\/1CLxkgNw/);
  assert.match(newbie.text, /reply to this e-mail with the letter attached/);
  assert.ok(newbie.html.indexOf("HR Approval Letter") < newbie.html.indexOf("Once again, congratulations"), "before the closing part");
  sent.length = 0;
  assert.equal((await admin(g, "payment-reminder")).status, 200);
  for (const m of sent) assert.doesNotMatch(mailText(m), /HR Approval Letter/);
});

test("payment details can be sent to one unpaid member, not twice within a minute", async () => {
  const g = await group();
  const send = (position) => admin(g, `members/${position}/result-mail`);
  assert.equal((await send(2)).json.code, "mail_not_applicable");
  await admin(g, "approve", {});
  assert.equal((await admin(g, "members/2/result-mail", {})).json.code, "confirmation_required");
  sent.length = 0;
  const r = await send(2);
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(sent.map((m) => m.to), [g.emails[1]]);
  assert.ok(mailText(sent[0]).includes(g.names[1]));
  assert.match(mailText(sent[0]), SHARE);
  assert.doesNotMatch(mailText(sent[0]), TOTAL);
  const members = (await row(g)).members;
  assert.ok(members[1].transferContent, "the stored content stays as it is");
  assert.match(mailText(sent[0]), new RegExp(`ILEAD 2027 .*${g.names[1].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`), "own rebuilt transfer content");
  assert.deepEqual(members.map((m) => m.paymentMailAt != null), [false, true, false]);
  assert.equal((await send(2)).json.code, "just_sent");
  assert.equal((await send(3)).status, 200, "the pause is per member");
  clock += 61 * 1000;
  assert.equal((await send(2)).status, 200);
  assert.deepEqual(sent.map((m) => m.to), [g.emails[1], g.emails[2], g.emails[1]]);
  const log = (await db.query("SELECT changes FROM registration_edits WHERE registration_code=$1 AND kind='result_mail'", [g.code])).rows;
  assert.equal(log.length, 3);
  await confirmMember(g, 2);
  clock += 61 * 1000;
  assert.equal((await send(2)).json.code, "already_paid");
});

test("a failed send is retried for that member only", async () => {
  const g = await group();
  await admin(g, "approve", {});
  sent.length = 0; failTo = g.emails[1];
  assert.notEqual((await admin(g, "result-mail")).status, 200);
  failTo = null;
  assert.equal((await admin(g, "result-mail")).status, 200);
  assert.deepEqual(sent.map((m) => m.to), g.emails);
});

test("members are confirmed one by one; the registration is paid only with all three; revenue counts each share once", async () => {
  const g = await group();
  assert.equal((await confirmMember(g, 1)).json.code, "not_approved");
  await admin(g, "approve", {});
  assert.equal((await admin(g, "confirm", {})).json.code, "confirm_per_member");
  const before = await money();
  const diff = async () => { const m = await money(); return [m.collectedVnd - before.collectedVnd, m.expectedVnd - before.expectedVnd]; };

  sent.length = 0;
  const first = await confirmMember(g, 2);
  assert.equal(first.status, 200, first.text);
  assert.equal(first.json.order.status, "AWAITING_PAYMENT");
  assert.equal(first.json.mail.sent, false);
  assert.equal(sent.length, 0, "confirm sends no mail");
  assert.deepEqual(first.json.members.map((m) => m.paid), [false, true, false]);
  assert.deepEqual(await diff(), [PER, -PER]);
  assert.equal((await confirmMember(g, 2)).json.code, "already_paid");
  assert.equal((await admin(g, "unapprove", {})).json.code, "members_paid");

  const csv = (await call("GET", "/api/admin/orders/export.csv")).text.split("\r\n");
  const head = csv[0].split(","), rows = csv.filter((l) => l.startsWith(g.code)).map((l) => l.split(","));
  assert.deepEqual(rows.map((c) => c[head.indexOf("amount_vnd")]), [PER, PER, PER].map(String));
  assert.deepEqual(rows.map((c) => c[head.indexOf("paid_amount_vnd")]), ["", String(PER), ""]);

  sent.length = 0;
  await admin(g, "result-mail");
  assert.deepEqual(sent.map((m) => m.to), [g.emails[0], g.emails[2]], "a paid member gets no payment details");

  for (const [i, email] of g.emails.entries()) {
    const r = await lookup(g, email);
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.order.amount, PER);
    assert.equal(r.json.order.name, g.names[i]);
    assert.deepEqual(r.json.order.member, { position: i + 1, paid: i === 1 });
    for (const other of g.emails.filter((e) => e !== email)) assert.ok(!r.text.includes(other));
    assert.ok(!r.text.includes(String(PER * 3)));
  }
  assert.equal((await lookup(g, "someone@example.org")).status, 404);
  const poll = await call("GET", `/api/orders/${g.code}/status`, null, { "X-Poll-Token": g.pollToken });
  if (poll.status === 200) assert.equal(poll.json.amountMinor, PER);

  sent.length = 0;
  assert.equal((await confirmMember(g, 1)).status, 200);
  assert.equal(sent.length, 0);
  failTo = g.emails[0];
  assert.notEqual((await admin(g, "paid-mail")).status, 200);
  assert.deepEqual((await row(g)).members.map((m) => m.paidMailAt), [null, null, null], "a failed send is not recorded");
  failTo = null;
  sent.length = 0;
  assert.equal((await admin(g, "paid-mail")).status, 200);
  assert.deepEqual(sent.map((m) => m.to), [g.emails[0], g.emails[1]], "every paid member, not the unpaid one");

  sent.length = 0;
  const third = await confirmMember(g, 3);
  assert.equal(third.json.order.status, "PAID");
  assert.equal(sent.length, 0);
  assert.equal((await admin(g, "members/3/paid-mail")).status, 200);
  assert.deepEqual(sent.map((m) => m.to), [g.emails[2]]);
  assert.doesNotMatch(mailText(sent[0]), /ILEAD27:|check-in/i);
  assert.deepEqual(await diff(), [PER * 3, -PER * 3], "counted once");
  sent.length = 0;
  assert.equal((await admin(g, "paid-mail")).json.code, "already_sent", "nothing is resent once everyone has paid");
  assert.equal(sent.length, 0);
});

test("the payment confirmed mail of one paid member is sent once, while others are unpaid", async () => {
  const g = await group();
  await admin(g, "approve", {});
  const send = (position, body) => admin(g, `members/${position}/paid-mail`, body);
  assert.equal((await send(2)).json.code, "not_paid");
  sent.length = 0;
  await confirmMember(g, 2);
  await confirmMember(g, 3);
  assert.equal(sent.length, 0);
  assert.equal((await send(2, {})).json.code, "confirmation_required");
  assert.equal((await send(1)).json.code, "not_paid");
  assert.equal(sent.length, 0);
  const both = await Promise.all([send(2), send(2)]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409], "a double click sends once");
  assert.deepEqual(sent.map((m) => m.to), [g.emails[1]]);
  assert.match(sent[0].subject, /OFFICIAL DELEGATES ANNOUNCEMENT/);
  assert.ok(mailText(sent[0]).includes(g.names[1]));
  assert.equal((await send(2)).json.code, "already_sent");
  assert.deepEqual((await row(g)).members.map((m) => m.paidMailAt != null), [false, true, false]);
  assert.equal((await send(3)).status, 200);
  assert.equal(sent.length, 2);
  assert.equal((await call("POST", "/api/admin/orders/ILDNOPE0000/members/2/paid-mail", { confirm: true })).status, 404);
  assert.equal((await call("POST", `/api/admin/orders/${g.code}/members/3/paid-mail`, { confirm: true }, {})).status, 401);
});

test("cancelling a partly paid Combo 3 refunds at most what was paid and keeps it collected", async () => {
  const g = await group();
  await admin(g, "approve", {});
  const before = await money();
  await confirmMember(g, 1);
  assert.equal((await admin(g, "cancel", { reason: "left", refundAmount: PER + 1 })).status, 400);
  assert.equal((await admin(g, "cancel", { reason: "left", refundAmount: PER })).status, 200);
  const m = await money();
  assert.equal(m.collectedVnd - before.collectedVnd, PER);
  assert.equal(m.refundOwedVnd - before.refundOwedVnd, PER);
  assert.equal(m.expectedVnd, before.expectedVnd - PER * 3, "nothing more is expected from a cancelled group");
});

test("a failed result goes to all three members once", async () => {
  const g = await group();
  await admin(g, "reject", {});
  sent.length = 0;
  assert.equal((await admin(g, "result-mail")).status, 200);
  assert.deepEqual(sent.map((m) => m.to), g.emails);
  assert.equal((await admin(g, "result-mail")).json.code, "already_sent");
});

test("the migration splits existing Combo 3 registrations, all members paid when it was confirmed", async () => {
  const paid = await group(), open = await group();
  await admin(paid, "approve", {});
  for (const p of [1, 2, 3]) await confirmMember(paid, p);
  await db.query("DELETE FROM registration_member_payments WHERE registration_code = ANY($1::text[])", [[paid.code, open.code]]);
  await db.query(await readFile(new URL("../migrations/036_group_member_payments.sql", import.meta.url), "utf8"));
  const rows = async (g) => (await db.query("SELECT amount::int AS amount, confirmed_at IS NOT NULL AS paid, transfer_content FROM registration_member_payments WHERE registration_code=$1 ORDER BY position", [g.code])).rows;
  assert.deepEqual((await rows(paid)).map((r) => [r.amount, r.paid]), [[PER, true], [PER, true], [PER, true]]);
  const o = await rows(open);
  assert.deepEqual(o.map((r) => [r.amount, r.paid]), [[PER, false], [PER, false], [PER, false]]);
  assert.equal(o[1].transfer_content, `${open.code} M2`);
});

test("a single registration keeps the whole-registration confirm and has no members", async () => {
  const { full_name, email, phone, ...rest } = person("Solo Payer");
  const r = await call("POST", "/api/orders", { kind: "registration", customer: { name: full_name, email, phone }, registration: { form: "v2", package: "full", consent: true, ack_english: true, ...rest } }, {});
  assert.equal(r.status, 200, r.text);
  const g = { code: r.json.order.code };
  await admin(g, "approve", {});
  assert.equal((await confirmMember(g, 1)).json.code, "not_group");
  assert.equal((await admin(g, "members/1/paid-mail")).json.code, "not_group");
  assert.equal((await row(g)).members, undefined);
  sent.length = 0;
  assert.equal((await admin(g, "result-mail")).status, 200);
  assert.equal((await admin(g, "result-mail")).status, 200, "a single may be mailed again, as before");
  assert.equal(sent.length, 2);
  assert.equal((await lookup(g, email)).json.order.member, undefined);
  assert.equal((await admin(g, "confirm", {})).json.order.status, "PAID");
});

const signIn = async (email) => {
  const link = (await call("POST", "/api/auth/request", { email }, {})).json.devLink;
  const session = (await call("POST", "/api/auth/verify", { token: link.split("verify=")[1] }, {})).json.session;
  return (await call("GET", "/api/me", null, { Authorization: `Bearer ${session}` })).json;
};

test("/api/me gives Combo 3 members 2 and 3 their own registration answers", async () => {
  const g = await group();
  for (const i of [1, 2]) {
    const me = await signIn(g.emails[i]);
    assert.equal(me.registration?.orderCode, g.code);
    assert.equal(me.registration.data.full_name, g.names[i]);
    assert.equal(me.orders.length, 1);
  }
});

test("the admin window reads one registration by code, in the shape of a list row", async () => {
  const g = await group();
  const one = await call("GET", `/api/admin/orders/${g.code}`);
  assert.equal(one.status, 200, one.text);
  assert.equal(one.json.order.code, g.code);
  assert.equal(one.json.order.members.length, 3);
  assert.equal((await call("GET", "/api/admin/orders/ILDNOPE0000")).status, 404);
  assert.equal((await call("GET", `/api/admin/orders/${g.code}`, null, {})).status, 401);
});

test("the member routes answer 404 for an unknown code, not not_group", async () => {
  for (const [action, body] of [["members/2/confirm", { reference: "x" }], ["members/2/result-mail", { confirm: true }], ["members/2/paid-mail", { confirm: true }]]) {
    const r = await call("POST", `/api/admin/orders/ILDNOPE0000/${action}`, body);
    assert.equal(r.status, 404, r.text);
    assert.equal(r.json.code, "not_found");
  }
});
