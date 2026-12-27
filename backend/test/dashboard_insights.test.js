import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { SITE } from "../src/catalog.js";
import { insights, passMailMissing, peopleOf } from "../src/dashboard-insights.js";
import { openDbForTest, closeTestDbs } from "./helpers.js";

/* The Dashboard's work list, breakdowns and target. Fake data only. */
SITE.roundsNowOverride = "2026-12-17T10:00:00+07:00";
const T0 = Date.parse("2026-12-17T10:00:00+07:00"), DAY = 86400e3;
const ADMIN = "insights-token-for-tests";
const AUTH = { Authorization: `Bearer ${ADMIN}` };
let app, base, db, clock = T0, n = 0;

before(async () => {
  db = await openDbForTest();
  app = createApp({ db, now: () => clock, roundsNow: () => T0, mailer: { send: async () => ({ id: "m" }) }, env: { NODE_ENV: "test", ADMIN_TOKEN: ADMIN, ORDER_RATE_LIMIT: "1000", ADMIN_RATE_LIMIT: "1000" } });
  await new Promise((r) => app.server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(async () => { app.server.close(); await closeTestDbs(); });

const call = async (method, path, body) => {
  const r = await fetch(base + path, { method, headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...AUTH }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json() };
};
const register = async (entity) => {
  n += 1;
  const r = await call("POST", "/api/orders", {
    kind: "registration", customer: { name: `Secret Person ${n}`, email: `ins${n}@example.org`, phone: "0900000001" },
    registration: { package: "early", entity, role: "Member", id_number: `INS${String(n).padStart(9, "0")}` }
  });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return r.json.order.code;
};
const act = async (code, action) => assert.equal((await call("POST", `/api/admin/orders/${code}/${action}`, {})).status, 200);
const dash = async (q = "") => (await call("GET", `/api/admin/dashboard${q}`)).json;

test("the dashboard lists the open work and the committees, without names or codes", async () => {
  const review = await register("Hanoi"), unpaid = await register("Hanoi"), paid = await register("Danang");
  await act(unpaid, "approve"); await act(paid, "approve"); await act(paid, "confirm");
  clock = T0 + 60e3;
  const d = await dash();
  assert.equal(d.todo.grading.n, 1);
  assert.equal(d.todo.passMailMissing.n, 1);
  assert.equal(d.todo.refunds.n, 0);
  assert.deepEqual(d.people, { registered: 3, paid: 1, newbies: 0 });
  assert.deepEqual(d.byCommittee.map((c) => [c.name, c.paid, c.awaiting, c.review, c.lost, c.total]), [["Hanoi", 0, 1, 1, 0, 2], ["Danang", 1, 0, 0, 0, 1]]);
  assert.deepEqual(d.track, [{ day: "2026-12-17", registered: 3, paid: 1 }]);
  assert.equal(d.week.registrations, 3);
  assert.equal(Object.hasOwn(d, "overdueVnd"), false, "VND only inside money");
  assert.equal(d.money.overdueVnd, 0);
  assert.equal(d.passToPay.medianDays, null, "one payment gives no median");
  const text = JSON.stringify(d);
  for (const secret of [review, unpaid, paid, "Secret Person", "example.org"]) assert.ok(!text.includes(secret), secret);
});

test("the audience and round filters narrow the registrations and refuse unknown values", async () => {
  assert.equal((await dash("?audience=intl")).totals.registrations, 0);
  assert.equal((await dash("?audience=vn")).totals.registrations, 3);
  assert.equal((await dash("?audience=intl")).todo.grading.n, 1, "a filter never hides open work");
  const { rounds } = await dash();
  const perRound = await Promise.all(rounds.map(async (r) => (await dash(`?round=${r.id}`)).totals.registrations));
  assert.equal(perRound.reduce((a, b) => a + b, 0), 3, "every registration is in exactly one round");
  assert.equal((await call("GET", "/api/admin/dashboard?audience=mars")).status, 400);
  assert.equal((await call("GET", "/api/admin/dashboard?round=nope")).status, 400);
});

test("the target is checked, stored, logged and removable", async () => {
  assert.equal((await dash()).target, null);
  for (const target of [{ people: 0, by: "2027-01-31" }, { people: 2.5, by: "2027-01-31" }, { people: 200, by: "2027-02-31" }, { people: 200 }, undefined]) {
    assert.equal((await call("PUT", "/api/admin/dashboard-target", { target })).status, 400, JSON.stringify(target));
  }
  assert.deepEqual((await call("PUT", "/api/admin/dashboard-target", { target: { people: 200, by: "2027-01-31" } })).json.target, { people: 200, by: "2027-01-31" });
  assert.deepEqual((await dash()).target, { people: 200, by: "2027-01-31" });
  assert.equal((await call("PUT", "/api/admin/dashboard-target", { target: null })).json.target, null);
  assert.equal((await dash()).target, null);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM app_settings_log WHERE key='delegate_target'")).rows[0].n, 2);
});

const row = (over) => ({ code: "X", status: "AWAITING_PAYMENT", package_id: "early", created_at: T0 - 10 * DAY, reviewed_at: T0 - 4 * DAY, paid_at: null, payment_mail_count: 1, amount: 900, ...over });
const run = (rows, due = {}, groups = new Map()) => insights({
  rows, forms: new Map(), groups, marks: new Map(), now: T0, dueNow: T0,
  opsFields: (o) => { const at = due[o.code]; return { dueAt: at == null ? null : new Date(at).toISOString(), overdue: at != null && at < T0 }; }
});

test("overdue, due soon and later are three separate groups, and an overdue one is in one age group only", () => {
  const r = run([row({ code: "A" }), row({ code: "B" }), row({ code: "C" }), row({ code: "D", reviewed_at: T0 - DAY })], { A: T0 - 3 * DAY, B: T0 + DAY, C: T0 + 5 * DAY });
  assert.deepEqual(r.todo.overdue, { n: 1, oldestDays: 3 });
  assert.equal(r.todo.dueSoon.n, 1);
  assert.equal(r.overdueVnd, 900);
  assert.deepEqual(r.unpaidAge, { upTo2: 1, upTo5: 2, over5: 0, overdue: 1 });
});

test("days from pass to payment compare this week with the one before, from three payments up", () => {
  const paid = (code, ago, took) => row({ code, status: "PAID", paid_at: T0 - ago * DAY, reviewed_at: T0 - (ago + took) * DAY });
  const r = run([paid("A", 1, 1), paid("B", 2, 2), paid("C", 3, 6), paid("D", 8, 4), paid("E", 9, 4)]);
  assert.deepEqual(r.passToPay, { medianDays: 2, previousMedianDays: null });
});

test("a Combo 3 counts three people, each with their own payment and committee", () => {
  const data = { entity: "Hanoi", tshirt_size: "M", members: [{ entity: "Danang", tshirt_size: "L" }, { entity: "Hanoi", tshirt_size: "S" }] };
  const payments = [{ position: 1, paid: true, paidAt: T0, paymentMailAt: 1 }, { position: 2, paid: false, paymentMailAt: 1 }, { position: 3, paid: false, paymentMailAt: null }];
  assert.deepEqual(peopleOf(row({}), data, payments).map((p) => [p.committee, p.state]), [["Hanoi", "paid"], ["Danang", "awaiting"], ["Hanoi", "awaiting"]]);
  assert.deepEqual(run([row({ code: "G" })], {}, new Map([["G", payments]])).groups, { paid0: 0, paid1: 1, paid2: 0, paid3: 0 });
  assert.equal(passMailMissing(row({}), payments), true);
  assert.equal(passMailMissing(row({}), payments, [{ kind: "result_pass", position: 3 }]), false);
  assert.equal(passMailMissing(row({ payment_mail_count: 0 })), true);
  assert.equal(passMailMissing(row({ payment_mail_count: 0 }), [], [{ kind: "result_pass", position: 0 }]), false);
});
