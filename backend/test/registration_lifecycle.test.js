import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { SITE } from "../src/catalog.js";
import { openDbForTest, closeTestDbs, EARLY_BIRD_FIXTURE } from "./helpers.js";

/* Registration status model: IN_REVIEW, REJECTED, AWAITING_PAYMENT, PAID, CANCELLED, EXPIRED. Every move is one transition(), logged in
   registration_status_log; reject, cancel, expire and paid send no mail by themselves. Fake data only. */
SITE.roundsNowOverride = "2026-12-17T10:00:00+07:00";
const NOW = Date.parse("2026-12-17T10:00:00+07:00");
const DAY = 86400000;
const IDG_DAYS = Number(SITE.idg.bankHoldDays) || 7;
let clock = NOW;
const ADMIN = "admin-token-for-tests";
const AUTH = { Authorization: `Bearer ${ADMIN}` };
const sent = [];
let app, base, n = 0;

before(async () => {
  app = createApp({
    env: { NODE_ENV: "test", PAYMENT_PROVIDER: "mock", PAYMENT_MODE: "manual", BANK_ACCOUNT_NO: "0000000000", BANK_ACCOUNT_NAME: "TEST ACCOUNT",
      ADMIN_TOKEN: ADMIN, ORDER_RATE_LIMIT: "1000", LOOKUP_RATE_LIMIT: "1000", ADMIN_RATE_LIMIT: "1000", AUTH_IP_RATE_LIMIT: "1000" },
    db: await openDbForTest(), mailer: { async send(m) { sent.push(m); } }, now: () => clock, roundsNow: () => clock
  });
  await new Promise((r) => app.server.listen(0, r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(async () => { SITE.idg.earlyBird = null; app.server.close(); await closeTestDbs(); });

const call = async (method, path, body, headers = {}) => {
  const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, json, text };
};
const admin = (method, path, body) => call(method, path, body, AUTH);
const act = (code, action, body = {}) => admin("POST", `/api/admin/orders/${code}/${action}`, body);
const statusOf = async (code) => (await app.db.query("SELECT status FROM registrations WHERE code=$1", [code])).rows[0].status;
const logOf = async (code) => (await app.db.query("SELECT from_status, to_status, by, note FROM registration_status_log WHERE registration_code=$1 ORDER BY id", [code])).rows;

const answers = (over = {}) => ({
  form: "v2", package: "full", entity: "Hanoi", date_of_birth: "2003-05-17", id_issue_date: "2020-01-01", vat_invoice: "No", gender: "Female", id_number: `0030${String(++n).padStart(8, "0")}`,
  social_link: "https://facebook.com/someone", function: "iGV", role: "Team Member", expected_role: "Team Leader", tshirt_size: "M",
  why_attend: "To learn.", contribution: "Plan.", agenda_expectation: "Good.", tribe_expectation: "People.", food_preference: "None", medical: "N/A",
  room_arrangement: "No preference", emergency_contact: "A Parent - 0900000000 - Mother", night_expectation: "Fun.", consent: true, ack_english: true, ...over
});
const place = (reg = {}) => call("POST", "/api/orders", {
  kind: "registration", customer: { name: `Life Person ${n + 1}`, email: `life${n + 1}@example.org`, phone: "0900000000" }, registration: answers(reg)
});
const idg = () => call("POST", "/api/orders", {
  kind: "registration", paymentMethod: "bank", customer: { name: `Life Intl ${++n}`, email: `lifei${n}@example.org` }, registration: { package: "idg", nation: "Laos" }
}, { "x-region": "intl" });
const code = (r) => { assert.equal(r.status, 200, r.text); return r.json.order.code; };
/* Early Bird is never public: a new IDG registration pays the normal fee and the OC grants the price (and a slot) by hand. */
const grantedIdg = async () => {
  const c = code(await idg());
  const r = await admin("PATCH", `/api/admin/orders/${c}`, { earlyBird: true, note: "test" });
  assert.equal(r.status, 200, r.text);
  return c;
};

test("admin counts require authentication and reflect review and payment stages", async () => {
  assert.equal((await call("GET", "/api/admin/counts")).status, 401);
  assert.equal((await call("GET", "/api/admin/counts", null, { Authorization: "Bearer wrong-token" })).status, 401);
  const before = (await admin("GET", "/api/admin/counts")).json.counts;
  const a = code(await place()), b = code(await place());
  assert.equal((await act(b, "approve")).status, 200);
  const after = (await admin("GET", "/api/admin/counts")).json.counts;
  assert.equal(after.inReview, before.inReview + 1);
  assert.equal(after.awaitingPayment, before.awaitingPayment + 1);
  await act(a, "reject");
  await act(b, "cancel", { reason: "test cleanup" });
});

test("unreject reclaims an Early Bird slot or leaves the rejection unchanged", async () => {
  SITE.idg.earlyBird = { ...EARLY_BIRD_FIXTURE, slots: 1 };
  try {
    const a = await grantedIdg();
    assert.equal((await act(a, "reject")).status, 200);
    const b = await grantedIdg();
    const blocked = await act(a, "unreject");
    assert.equal(blocked.status, 409);
    assert.equal(blocked.json.code, "early_bird_unavailable");
    assert.equal(await statusOf(a), "REJECTED");
    assert.equal((await act(b, "reject")).status, 200);
    assert.equal((await act(a, "unreject")).status, 200);
    const row = (await app.db.query("SELECT status, idg_early_slot FROM registrations WHERE code=$1", [a])).rows[0];
    assert.equal(row.status, "IN_REVIEW");
    assert.equal(row.idg_early_slot, 1);
    await act(a, "reject");
  } finally { SITE.idg.earlyBird = null; }
});

test("transition table: each action works from its own states only, and every move is logged", async () => {
  const c = code(await place());
  assert.equal(await statusOf(c), "IN_REVIEW");
  for (const a of ["unapprove", "unreject"]) assert.equal((await act(c, a)).json.code, "wrong_state", a);
  assert.equal((await act(c, "confirm")).json.code, "not_approved");
  assert.equal((await act(c, "approve")).json.order.status, "AWAITING_PAYMENT");
  for (const a of ["approve", "reject", "unreject"]) assert.equal((await act(c, a, a === "reject" ? {} : {})).status, 409, a);
  assert.equal((await act(c, "unapprove")).json.order.status, "IN_REVIEW");
  const rj = await act(c, "reject", { reason: "Not eligible", by: "OC Lan" });
  assert.equal(rj.status, 200, rj.text);
  assert.equal(rj.json.order.status, "REJECTED"); assert.equal(rj.json.order.stage, "rejected");
  assert.equal(rj.json.order.rejectReason, "Not eligible"); assert.equal(rj.json.order.rejectedBy, "OC Lan");
  for (const a of ["approve", "confirm", "reject", "unapprove"]) assert.equal((await act(c, a)).status, 409, a);
  assert.equal((await act(c, "cancel", { reason: "x" })).status, 409);
  assert.equal((await act(c, "unreject")).json.order.status, "IN_REVIEW");
  assert.equal((await act(c, "approve")).status, 200);
  assert.equal((await act(c, "confirm", { by: "OC" })).json.order.status, "PAID");
  for (const a of ["approve", "unapprove", "reject", "confirm"]) assert.equal((await act(c, a)).status, 409, a);
  assert.equal((await act(c, "cancel", {})).status, 400, "a reason is required");
  assert.equal((await act(c, "cancel", { reason: "   " })).status, 400);
  const cn = await act(c, "cancel", { reason: "Withdrew", by: "OC Lan" });
  assert.equal(cn.status, 200, cn.text);
  assert.equal(cn.json.order.status, "CANCELLED"); assert.equal(cn.json.order.cancelledBy, "OC Lan");
  for (const a of ["approve", "unapprove", "reject", "unreject", "confirm"]) assert.equal((await act(c, a)).status, 409, a);
  assert.equal((await act(c, "cancel", { reason: "again" })).status, 409);
  assert.deepEqual((await logOf(c)).map((r) => [r.from_status, r.to_status]), [
    [null, "IN_REVIEW"], ["IN_REVIEW", "AWAITING_PAYMENT"], ["AWAITING_PAYMENT", "IN_REVIEW"], ["IN_REVIEW", "REJECTED"], ["REJECTED", "IN_REVIEW"],
    ["IN_REVIEW", "AWAITING_PAYMENT"], ["AWAITING_PAYMENT", "PAID"], ["PAID", "CANCELLED"]
  ]);
  assert.equal((await logOf(c)).at(-1).note, "Withdrew");
  assert.equal((await act("ILDNOPE0000", "reject")).status, 404);
});

test("cancel works from in review and from awaiting payment too", async () => {
  const a = code(await place()), b = code(await place());
  await act(b, "approve");
  assert.equal((await act(a, "cancel", { reason: "r" })).json.order.status, "CANCELLED");
  assert.equal((await act(b, "cancel", { reason: "r" })).json.order.status, "CANCELLED");
});

test("reject frees the ID number: the same ID registers again, and unreject then conflicts", async () => {
  const idn = "REJ-ID-0001";
  const first = await place({ id_number: idn });
  const c = code(first);
  assert.equal((await place({ id_number: idn })).json.code, "duplicate_id_number");
  assert.equal((await act(c, "reject", { reason: "dup" })).status, 200);
  const again = await place({ id_number: idn });
  assert.equal(again.status, 200, again.text);
  const un = await act(c, "unreject");
  assert.equal(un.status, 409); assert.equal(un.json.code, "duplicate_id_number");
  assert.equal(await statusOf(c), "REJECTED");
  // once the new one is out of the way, the old one can come back
  assert.equal((await act(code(again), "reject")).status, 200);
  assert.equal((await act(c, "unreject")).status, 200);
  assert.equal(await statusOf(c), "IN_REVIEW");
});

test("Award Night is an ordinary package: one live registration per ID number, inactive ones release the ID", async () => {
  for (const state of ["REJECTED", "CANCELLED", "EXPIRED"]) {
    const id = `NIGHT-${state}-123`;
    const holder = code(await place({ id_number: id }));
    const duplicate = await place({ package: "night", id_number: id });
    assert.equal(duplicate.status, 409, duplicate.text);
    assert.equal(duplicate.json.code, "duplicate_id_number");
    if (state === "REJECTED") await act(holder, "reject");
    else if (state === "CANCELLED") await act(holder, "cancel", { reason: "Withdrew" });
    else {
      clock = NOW + (Number(SITE.reviewHoldDays) + 1) * DAY;
      await app.svc.expireStale();
      clock = NOW;
    }
    assert.equal(await statusOf(holder), state);
    const night = await place({ package: "night", id_number: id });
    assert.equal(night.status, 200, night.text);
    const reverse = await place({ id_number: id });
    assert.equal(reverse.status, 409, reverse.text);
    assert.equal(reverse.json.code, "duplicate_id_number");
  }
});

test("reject, cancel and expiry free the IDG early slot", async () => {
  SITE.idg.earlyBird = EARLY_BIRD_FIXTURE;
  const held = async () => (await app.db.query("SELECT code FROM registrations WHERE idg_early_slot IS NOT NULL")).rows.map((r) => r.code);
  try {
    const a = await grantedIdg(), b = await grantedIdg(), d = await grantedIdg();
    assert.deepEqual((await held()).sort(), [a, b, d].sort());
    assert.equal((await act(a, "reject")).status, 200);
    assert.ok(!(await held()).includes(a));
    await act(b, "approve");
    assert.equal((await act(b, "cancel", { reason: "r" })).status, 200);
    assert.ok(!(await held()).includes(b));
    clock = NOW + (Number(SITE.reviewHoldDays) + 1) * DAY;
    await app.svc.expireStale();
    assert.equal(await statusOf(d), "EXPIRED");
    assert.deepEqual(await held(), []);
  } finally { clock = NOW; SITE.idg.earlyBird = null; }
});

test("a rejected registration never expires; an in-review one expires after the review hold", async () => {
  const r = code(await place()), v = code(await place());
  await act(r, "reject");
  clock = NOW + (Number(SITE.reviewHoldDays) + 200) * DAY;
  try {
    await app.svc.expireStale();
    assert.equal(await statusOf(r), "REJECTED");
    assert.equal(await statusOf(v), "EXPIRED");
    assert.equal((await logOf(v)).at(-1).by, "system");
  } finally { clock = NOW; }
});

test("expireStale: an awaiting-payment registration never expires; overdue is only a flag and a late payer can still be confirmed", async () => {
  SITE.idg.earlyBird = EARLY_BIRD_FIXTURE;
  try {
    const c = await grantedIdg();
    assert.equal((await act(c, "approve")).status, 200);
    const due = NOW + IDG_DAYS * DAY;
    for (const at of [due - 3600000, due + 3600000, due + 8 * DAY, due + (Number(SITE.reviewHoldDays) + 30) * DAY]) {
      clock = at;
      await app.svc.expireStale();
      assert.equal(await statusOf(c), "AWAITING_PAYMENT", new Date(at).toISOString());
      const slot = (await app.db.query("SELECT idg_early_slot FROM registrations WHERE code=$1", [c])).rows[0].idg_early_slot;
      assert.ok(slot != null, "lateness does not release the IDG early slot");
    }
    const row = (await admin("GET", "/api/admin/orders?stage=awaiting_payment")).json.orders.find((o) => o.code === c);
    assert.equal(row.overdue, true);
    const paid = await act(c, "confirm", { by: "OC" });
    assert.equal(paid.status, 200, paid.text);
    assert.equal(paid.json.order.status, "PAID"); assert.equal(paid.json.order.latePaid, true);
  } finally { clock = NOW; SITE.idg.earlyBird = null; }
});

test("confirm sends payment confirmation once and records it", async () => {
  const c = code(await place());
  const before = sent.length;
  await act(c, "approve"); await act(c, "unapprove"); await act(c, "reject"); await act(c, "unreject"); await act(c, "approve");
  assert.equal((await act(c, "confirm", { by: "OC" })).status, 200);
  assert.equal(sent.length, before + 1, "confirm sends the payment confirmation");
  // paid-mail
  assert.equal((await act(c, "paid-mail")).json.code, "confirmation_required");
  assert.equal((await act(c, "paid-mail", { confirm: "yes" })).status, 400);
  assert.equal(sent.length, before + 1);
  const pm = await act(c, "paid-mail", { confirm: true, by: "ignored" });
  assert.equal(pm.status, 409, pm.text);
  assert.equal(pm.json.code, "already_sent");
  assert.equal(sent.length, before + 1);
  assert.match(sent.at(-1).subject, /Payment confirmed/); assert.doesNotMatch(sent.at(-1).text, /ILEAD27:|check-in/i);
  const row = (await app.db.query("SELECT paid_mail_at, paid_mail_by, paid_mail_count FROM registrations WHERE code=$1", [c])).rows[0];
  assert.ok(row.paid_mail_at); assert.equal(row.paid_mail_by, "admin"); assert.equal(row.paid_mail_count, 1);
  assert.equal((await app.db.query("SELECT count(*)::int AS n FROM registration_edits WHERE registration_code=$1 AND kind='paid_mail'", [c])).rows[0].n, 1);
  // cancelling a paid registration sends nothing either
  assert.equal((await act(c, "cancel", { reason: "r" })).status, 200);
  assert.equal(sent.length, before + 1);
  // not PAID: 409; unknown: 404; no admin: 401
  const u = code(await place());
  assert.equal((await act(u, "paid-mail", { confirm: true })).status, 409);
  assert.equal((await act(c, "paid-mail", { confirm: true })).status, 409, "cancelled is not paid");
  assert.equal((await act("ILDNOPE0000", "paid-mail", { confirm: true })).status, 404);
  assert.equal((await call("POST", `/api/admin/orders/${u}/paid-mail`, { confirm: true })).status, 401);
});

test("the delegate lookup shows rejected and cancelled as states, with no reason", async () => {
  const r = await place();
  const c = code(r);
  await act(c, "reject", { reason: "Secret internal reason" });
  const look = await call("POST", "/api/orders/lookup", { orders: [{ code: c, token: r.json.pollToken }] }, { "x-region": "vn" });
  assert.equal(look.status, 200, look.text);
  assert.equal(look.json.orders[0].state, "rejected");
  assert.doesNotMatch(look.text, /Secret internal reason|rejectReason|reject_reason/);
  const pub = await call("GET", `/api/orders/${c}/status`, null, { "X-Order-Token": r.json.pollToken });
  assert.doesNotMatch(pub.text, /Secret internal reason/);
});

test("admin stages: rejected (alias not_passed), cancelled and expired list their rows", async () => {
  const a = code(await place()), b = code(await place());
  await act(a, "reject"); await act(b, "cancel", { reason: "r" });
  const codes = async (s) => (await admin("GET", `/api/admin/orders?stage=${s}`)).json.orders.map((x) => x.code);
  assert.ok((await codes("rejected")).includes(a)); assert.ok((await codes("not_passed")).includes(a));
  assert.ok((await codes("cancelled")).includes(b));
  assert.equal((await admin("GET", "/api/admin/orders?stage=bogus")).status, 400);
  const counts = (await admin("GET", "/api/admin/counts")).json.counts;
  assert.ok(counts.rejected >= 1 && counts.cancelled >= 1);
});

test("merch is its own order type and keeps working", async () => {
  const m = await call("POST", "/api/merch/orders", { kind: "merch", customer: { name: "Merch Buyer", email: "life-merch@example.org" }, items: [{ id: "keychain", qty: 1 }] }, { "x-region": "vn" });
  assert.equal(m.status, 200, m.text);
  const mc = m.json.order.code;
  assert.equal((await app.db.query("SELECT count(*)::int AS n FROM merch_orders WHERE code=$1", [mc])).rows[0].n, 1);
  assert.equal((await app.db.query("SELECT count(*)::int AS n FROM registrations WHERE code=$1", [mc])).rows[0].n, 0);
  assert.equal((await act(mc, "approve")).status, 404, "a merch code is not a registration");
  const cf = await admin("POST", `/api/admin/merch-orders/${mc}/confirm`, {});
  assert.equal(cf.status, 200, cf.text);
});
