import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { createMailer } from "../src/mail.js";
import { createMemoryStorage } from "../src/storage.js";
import { SITE } from "../src/catalog.js";
import { openDbForTest, closeTestDbs } from "./helpers.js";

/* POST /api/registrations/check: the Personal Information step learns there what order creation would refuse. */
SITE.roundsNowOverride = "2026-12-17T10:00:00+07:00";
const NOW = Date.parse("2026-12-17T10:00:00+07:00");
const env = { NODE_ENV: "test", PAYMENT_PROVIDER: "mock", PAYMENT_MODE: "manual", BANK_ACCOUNT_NO: "0000000000", BANK_ACCOUNT_NAME: "TEST ACCOUNT" };
const apps = [];
let base;

const start = async (extra) => {
  const app = createApp({ env: { ...env, ...extra }, db: await openDbForTest(), mailer: createMailer(), now: () => NOW, roundsNow: () => NOW, storage: createMemoryStorage() });
  await new Promise((r) => app.server.listen(0, r));
  apps.push(app);
  return `http://127.0.0.1:${app.server.address().port}`;
};
before(async () => { base = await start({ ORDER_RATE_LIMIT: "1000", CHECK_RATE_LIMIT: "1000" }); });
after(async () => { apps.forEach((a) => a.server.close()); await closeTestDbs(); });

const post = async (url, body) => {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json() };
};
const person = (id, over = {}) => ({
  entity: "Hanoi", date_of_birth: "2003-05-17", id_issue_date: "2020-01-01", gender: "Female", id_number: id,
  social_link: "https://facebook.com/someone", function: "iGV", role: "Team Member", expected_role: "Team Leader", ...over
});
const later = {
  tshirt_size: "M", why_attend: "To learn.", contribution: "Plan.", agenda_expectation: "Good sessions.", tribe_expectation: "Meet people.",
  food_preference: "None", medical: "N/A", room_arrangement: "No preference", emergency_contact: "A Parent - 0900000000 - Mother", night_expectation: "Fun."
};
const customer = { name: "Check Person", email: "check@example.org", phone: "0900000000" };
const body = (reg, cust = {}) => ({ customer: { ...customer, ...cust }, registration: { form: "v2", package: "full", ...reg } });
const check = (b) => post(`${base}/api/registrations/check`, b);
const order = (b) => post(`${base}/api/registrations`, { kind: "registration", ...b, registration: { consent: true, ack_english: true, vat_invoice: "No", ...b.registration } });
const member = (n, id, over = {}) => ({ full_name: `Member ${n}`, email: `member${n}@example.org`, phone: "0900000000", ...person(id), ...later, ...over });

test("a correct Personal Information step has no errors, whatever the later steps hold", async () => {
  const r = await check(body(person("001099000001")));
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json.fields, {});
});

test("format errors come back with the messages order creation uses", async () => {
  const bad = person("12", { id_issue_date: "2099-01-01", date_of_birth: "2020-01-01", social_link: "my facebook" });
  const r = await check(body(bad, { email: "nope", phone: "x" }));
  assert.deepEqual(Object.keys(r.json.fields).sort(), ["date_of_birth", "email", "id_issue_date", "id_number", "phone", "social_link"]);
  const sent = await order(body({ ...bad, ...later }, { phone: "x" }));
  assert.equal(sent.status, 400);
  for (const [k, v] of Object.entries(sent.json.fields)) assert.equal(r.json.fields[k], v, k);
});

test("an ID number already held by a lead or a group member is reported, without stored data", async () => {
  const group = { ...person("001099000010"), ...later, package: "group3", members: [member(2, "001099000011"), member(3, "001099000012")] };
  const made = await order(body(group, { email: "first@example.org", name: "Stored Name" }));
  assert.equal(made.status, 200, JSON.stringify(made.json));

  for (const id of ["0010 99000010", "001099000011"]) {
    const r = await check(body(person(id)));
    assert.deepEqual(r.json, { ok: true, fields: { id_number: "A registration with this ID number already exists." } });
    assert.equal((await order(body({ ...person(id), ...later }))).status, 409);
  }
});

test("Combo 3: errors are keyed per member, including members who share an ID or an e-mail", async () => {
  const members = [member(2, "001.099.000020", { email: "check@example.org" }), member(3, "x")];
  const r = await check(body({ ...person("001099000020"), ...later, package: "group3", members }));
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(Object.keys(r.json.fields).sort(), ["members.1.email", "members.1.id_number", "members.2.id_number"]);
});

test("IDG: only the personal fields are checked, and there is no ID number", async () => {
  const r = await fetch(`${base}/api/registrations/check`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ customer: { ...customer, phone: "x" }, registration: { form: "v2", package: "idg", first_name: "A", surname: "B", date_of_birth: "1900-01-01" } })
  });
  const { fields } = await r.json();
  assert.ok(fields.phone && fields.date_of_birth && fields.gender);
  for (const later of ["id_number", "arrive_date", "food_preference", "consent"]) assert.equal(fields[later], undefined, later);
});

test("the pre-check has its own rate limit and does not spend the order budget", async () => {
  const limited = await start({ ORDER_RATE_LIMIT: "1", CHECK_RATE_LIMIT: "2" });
  const call = () => post(`${limited}/api/registrations/check`, body(person("001099000030")));
  assert.equal((await call()).status, 200);
  assert.equal((await call()).status, 200);
  assert.equal((await call()).status, 429);
  const made = await post(`${limited}/api/registrations`, { kind: "registration", ...body({ ...person("001099000030"), ...later, consent: true, ack_english: true, vat_invoice: "No" }) });
  assert.equal(made.status, 200, JSON.stringify(made.json));
});
