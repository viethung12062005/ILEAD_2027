import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { createMailer } from "../src/mail.js";
import { createMemoryStorage } from "../src/storage.js";
import { SITE } from "../src/catalog.js";
import { openDbForTest, closeTestDbs } from "./helpers.js";

/* Group of 3 as one registration, POST /api/quote, and the required-ness of the form fields. Fake data only. */
SITE.roundsNowOverride = "2026-12-17T10:00:00+07:00";
const NOW = Date.parse("2026-12-17T10:00:00+07:00");
const ADMIN = "admin-token-for-tests";
const AUTH = { Authorization: `Bearer ${ADMIN}` };
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
const PER = 3020000; // Group of 3, north, per person
let app, base, db, n = 0;

before(async () => {
  db = await openDbForTest();
  app = createApp({
    env: { NODE_ENV: "test", PAYMENT_PROVIDER: "mock", PAYMENT_MODE: "manual", BANK_ACCOUNT_NO: "0000000000", BANK_ACCOUNT_NAME: "TEST ACCOUNT",
      ADMIN_TOKEN: ADMIN, ORDER_RATE_LIMIT: "1000", LOOKUP_RATE_LIMIT: "1000", ADMIN_RATE_LIMIT: "1000", UPLOAD_RATE_LIMIT: "1000" },
    db, mailer: createMailer(), now: () => NOW, roundsNow: () => NOW, storage: createMemoryStorage()
  });
  await new Promise((r) => app.server.listen(0, r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(async () => { app.server.close(); await closeTestDbs(); });

const call = async (method, path, body, headers = {}) => {
  const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let j = null; try { j = JSON.parse(text); } catch { /* csv */ }
  return { status: r.status, json: j, text };
};

const person = (over = {}) => {
  const i = ++n;
  return {
    full_name: `Member ${i}`, email: `grp${i}@example.org`, phone: "0900000000", date_of_birth: "2003-05-17", id_issue_date: "2020-01-01", vat_invoice: "No", gender: "Female", id_number: `0020${String(i).padStart(8, "0")}`,
    social_link: "https://facebook.com/someone", entity: "Hanoi", function: "iGV", role: "Team Member", expected_role: "Team Leader", tshirt_size: "M",
    why_attend: "To learn.", contribution: "Plan.", agenda_expectation: "Good.", tribe_expectation: "People.", food_preference: "None", medical: "N/A",
    room_arrangement: "No preference", emergency_contact: "A Parent - 0900000000 - Mother", night_expectation: "Fun.", ...over
  };
};
/* One group registration: the first person is the one who registers, the others go in registration.members. */
const groupBody = (over = {}, { lead = person(), members = [person(), person()]} = {}) => {
  const { full_name, email, phone, ...leadRest } = lead;
  return {
    kind: "registration", paymentMethod: "vietqr", customer: { name: full_name, email, phone },
    registration: { form: "v2", package: "group3", consent: true, ack_english: true, ...leadRest, members, ...over }
  };
};
/* An individual v2 registration; `reg` overrides the answers, */
const individual = (reg) => {
  const p = person();
  const { full_name, email, phone, ...rest } = p;
  return call("POST", "/api/orders", { kind: "registration", customer: { name: full_name, email, phone },
    registration: { form: "v2", consent: true, ack_english: true, ...rest, ...reg } });
};

test("group package remains locked before payment mail", async () => {
  const r = await call("POST", "/api/orders", groupBody());
  assert.equal(r.status, 200, r.text);
  const code = r.json.order.code;
  const choices = await call("GET", `/api/admin/orders/${code}/edit`, null, AUTH);
  assert.equal(choices.json.packageLocked, true);
  assert.equal(choices.json.lockReason, "group");
  const change = await call("PATCH", `/api/admin/orders/${code}`, { package: "full" }, AUTH);
  assert.equal(change.status, 409); assert.equal(change.json.code, "package_change_not_supported");
});

test("a valid group is one registration with one amount, a server group code and the same amount on the QR", async () => {
  const body = groupBody();
  const r = await call("POST", "/api/orders", body);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.order.amount, PER * 3);
  assert.equal(r.json.order.items[0].qty, 3);
  assert.equal(r.json.order.items[0].price, PER);
  assert.equal(r.json.order.chargeAmount, PER * 3);
  assert.equal(r.json.payment, undefined); // no QR at registration
  const reg = (await call("GET", `/api/admin/orders/${r.json.order.code}/registration`, null, AUTH)).json.registration;
  assert.match(reg.group_code, /^GRP[A-Z0-9]{6}$/);
  assert.equal(reg.members.length, 2);
  assert.equal(reg.members[0].email, body.registration.members[0].email);
  assert.equal(reg.members[1].consent, true);
  // client-supplied group codes are ignored
  const r2 = await call("POST", "/api/orders", groupBody({ group_code: "CHOSEN1" }));
  assert.equal(r2.status, 200);
  assert.notEqual((await call("GET", `/api/admin/orders/${r2.json.order.code}/registration`, null, AUTH)).json.registration.group_code, "CHOSEN1");
});

test("a group needs exactly 3 complete members; errors name the member and field", async () => {
  const one = await call("POST", "/api/orders", groupBody({}, { members: [person()] }));
  assert.equal(one.status, 400);
  assert.equal(one.json.code, "group_invalid");
  const bad = await call("POST", "/api/orders", groupBody({}, { members: [person({ id_number: "", medical: "" }), person({ email: "nope" })] }));
  assert.equal(bad.status, 400);
  assert.equal(bad.json.code, "validation_failed");
  assert.ok(bad.json.fields["members.1.id_number"]);
  assert.ok(bad.json.fields["members.1.medical"]);
  assert.ok(bad.json.fields["members.2.email"]);
  assert.ok(!JSON.stringify(bad.json).includes("0020")); // no personal data echoed back
  // members from another region than the lead are allowed
  const south = await call("POST", "/api/orders", groupBody({}, { members: [person({ entity: "Danang" }), person()] }));
  assert.equal(south.status, 200, JSON.stringify(south.json));
});

test("duplicates inside the group: same e-mail or same ID number between members", async () => {
  const a = person(), b = person({ email: a.email.toUpperCase() });
  const sameMail = await call("POST", "/api/orders", groupBody({}, { members: [a, b] }));
  assert.equal(sameMail.status, 400);
  assert.ok(sameMail.json.fields["members.2.email"]);
  const lead = person(), m1 = person({ id_number: lead.id_number.replace(/(\d{4})(\d+)/, "$1 $2") });
  const sameId = await call("POST", "/api/orders", groupBody({}, { lead, members: [m1, person()] }));
  assert.equal(sameId.status, 400);
  assert.ok(sameId.json.fields["members.1.id_number"]);
  const leadAsMember = person();
  const sameAsLead = await call("POST", "/api/orders", groupBody({}, { lead: leadAsMember, members: [person({ email: leadAsMember.email }), person()] }));
  assert.equal(sameAsLead.status, 400);
  assert.ok(sameAsLead.json.fields["members.1.email"]);
});

test("across registrations nothing is a duplicate: the same group, a member alone and another group with a member register", async () => {
  const members = [person(), person()], lead = person();
  const first = await call("POST", "/api/orders", groupBody({}, { lead, members }));
  assert.equal(first.status, 200, JSON.stringify(first.json));
  // the very same group again
  const again = await call("POST", "/api/orders", groupBody({}, { lead, members }));
  assert.equal(again.status, 200, JSON.stringify(again.json));
  // a member of the first group registering alone, by e-mail and by ID number
  const m = members[0];
  const asLead = await call("POST", "/api/orders", { kind: "registration", customer: { name: m.full_name, email: m.email, phone: m.phone },
    registration: { form: "v2", package: "full", consent: true, ack_english: true, ...person({ email: undefined, full_name: undefined, phone: undefined }) } });
  assert.equal(asLead.status, 200, JSON.stringify(asLead.json));
  const asLeadById = await individual({ package: "full", id_number: m.id_number });
  assert.equal(asLeadById.status, 200, JSON.stringify(asLeadById.json));
  // another group that uses the first group's lead or a member
  const clash = await call("POST", "/api/orders", groupBody({}, { members: [person({ email: lead.email }), person()] }));
  assert.equal(clash.status, 200, JSON.stringify(clash.json)); // reusing the lead's e-mail for a member is allowed
  const clashId = await call("POST", "/api/orders", groupBody({}, { members: [person(), person({ id_number: members[1].id_number })] }));
  assert.equal(clashId.status, 200, JSON.stringify(clashId.json));
});

test("a voucher_code sent with a group registration is ignored: full price per person, no discount", async () => {
  const r = await call("POST", "/api/orders", groupBody({ voucher_code: "GRPPCT" }));
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.order.amount, PER * 3);
  assert.equal(r.json.order.voucherCode, undefined);
  assert.equal(r.json.order.items[0].price, PER);
  assert.equal(r.json.order.items[0].basePrice, undefined);
  assert.equal((await call("POST", "/api/orders", groupBody({ voucher_code: "IDGTIER1" }))).status, 200);
});

test("member ID photos: kinds id_front_2 / id_back_3 are accepted for a group registration, named after the member", async () => {
  const members = [person({ full_name: "Second Person" }), person({ full_name: "Third Person" })];
  const r = await call("POST", "/api/orders", groupBody({}, { members }));
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const up = async (kind) => (await fetch(`${base}/api/orders/${r.json.order.code}/files/${kind}`, { method: "POST", headers: { "Content-Type": "image/jpeg", "X-Order-Token": r.json.pollToken }, body: JPEG })).status;
  for (const k of ["id_front", "id_back", "id_front_2", "id_back_2", "id_front_3", "id_back_3"]) assert.equal(await up(k), 200, k);
  assert.equal(await up("id_front_4"), 400);
  const files = (await call("GET", `/api/admin/orders/${r.json.order.code}/files`, null, AUTH)).json.files;
  assert.equal(files.length, 6);
  const names = files.map((f) => f.downloadName);
  assert.ok(names.some((x) => x.startsWith("Third Person - Hanoi - Back")), names.join("|"));
  assert.ok(names.some((x) => x.startsWith("Second Person - Hanoi - Front")));
});

test("admin CSV lists the members of a group as extra rows, each with their own share", async () => {
  const lead = person({ full_name: "Csv Lead" }), members = [person({ full_name: "Csv Two" }), person({ full_name: "Csv Three" })];
  const r = await call("POST", "/api/orders", groupBody({}, { lead, members }));
  assert.equal(r.status, 200);
  const csv = (await call("GET", "/api/admin/orders/export.csv", null, AUTH)).text.split("\r\n");
  const head = csv[0].split(",");
  const rows = csv.filter((l) => l.startsWith(r.json.order.code));
  assert.equal(rows.length, 3);
  assert.ok(head.includes("member_no"));
  assert.ok(head.includes("vat_invoice") && head.includes("vat_information"));
  assert.deepEqual(head.slice(-7), ["paidMethod", "dueAt", "overdue", "latePaid", "vat_requested", "vat_attached", "paid_amount_vnd"]);
  assert.ok(rows[0].includes("Csv Lead") && rows[1].includes("Csv Two") && rows[2].includes("Csv Three"));
  const amount = head.indexOf("amount_vnd");
  assert.deepEqual(rows.map((l) => l.split(",")[amount]), [String(PER), String(PER), String(PER)]);
});

/* ---------- quote ---------- */
const quote = (registration, extra = {}) => call("POST", "/api/quote", { registration, ...extra });

test("quote equals the registration amount, and a code sent with it changes nothing", async () => {
  const q0 = await quote({ package: "full", entity: "Hanoi", form: "v2" });
  assert.equal(q0.status, 200, JSON.stringify(q0.json));
  assert.equal(q0.json.amount, 3100000);
  assert.equal(q0.json.people, 1);
  assert.equal(q0.json.voucher, undefined);
  for (const via of ["top", "inside"]) {
    const q = via === "top" ? await quote({ package: "full", entity: "Hanoi", form: "v2" }, { voucherCode: "qpct" }) : await quote({ package: "full", entity: "Hanoi", form: "v2", voucher_code: "QPCT" });
    assert.equal(q.status, 200, JSON.stringify(q.json));
    assert.equal(q.json.voucher, undefined);
    assert.equal(q.json.amount, 3100000);
    assert.equal(q.json.discountPerPerson, 0);
    assert.equal(q.json.basePerPerson, q.json.perPerson);
  }
  const withCode = await individual({ package: "full", entity: "Hanoi", voucher_code: "QPCT" });
  assert.equal(withCode.status, 200, JSON.stringify(withCode.json));
  assert.equal(withCode.json.order.amount, 3100000);
  assert.equal((await individual({ package: "full", entity: "Hanoi" })).json.order.amount, q0.json.amount);
});

test("quote: south price, half delegate, unknown package", async () => {
  assert.equal((await quote({ package: "full-south", form: "v2" })).json.amount, 3050000);
  assert.equal((await quote({ package: "half", half: "half1", form: "v2" })).json.amount, 1700000);
  assert.equal((await quote({ package: "half", form: "v2" })).json.code, "half_required");
  assert.equal((await quote({ package: "nope" })).status, 400);
  SITE.openPackages = SITE.openPackages.filter((id) => id !== "early");
  try { assert.equal((await quote({ package: "early" })).json.code, "round_closed"); } finally { SITE.openPackages.push("early"); } // closed by the open list
  assert.equal((await quote({ package: "full", voucher_code: "NOPE" })).json.amount, 3100000); // an unknown code is not read
  assert.equal((await quote({ package: "full" })).json.amount, 3100000);
  assert.equal((await call("POST", "/api/quote", { registration: "x" })).status, 400);
});

test("quote: a group (form v2) is 3 times the per-person price, and equals the registration", async () => {
  const q = await quote({ package: "group3", form: "v2" });
  assert.equal(q.status, 200, JSON.stringify(q.json));
  assert.equal(q.json.group, true); assert.equal(q.json.people, 3);
  assert.equal(q.json.perPerson, PER); assert.equal(q.json.amount, PER * 3);
  assert.equal((await quote({ package: "group3-south", form: "v2" })).json.amount, 2920000 * 3);
  const o = await call("POST", "/api/orders", groupBody({}));
  assert.equal(o.status, 200, JSON.stringify(o.json));
  assert.equal(q.json.amount, o.json.order.amount);
});

test("Combo 3 allows members from different regions (North and South) and prices each member by their own region", async () => {
  const NORTH = PER, SOUTH = 2920000;
  const qMixed = await quote({ package: "group3", form: "v2", entity: "Hanoi", members: [{ entity: "HCMC" }, { entity: "Hanoi" }] });
  assert.equal(qMixed.status, 200, JSON.stringify(qMixed.json));
  assert.deepEqual(qMixed.json.memberAmounts, [NORTH, SOUTH, NORTH]);
  assert.equal(qMixed.json.amount, NORTH + SOUTH + NORTH);

  const oMixed = await call("POST", "/api/orders", groupBody({}, { members: [person({ entity: "HCMC" }), person({ entity: "Hanoi" })] }));
  assert.equal(oMixed.status, 200, JSON.stringify(oMixed.json));
  assert.equal(oMixed.json.order.amount, NORTH + SOUTH + NORTH);
  const rows = (await db.query("SELECT position, amount FROM registration_member_payments WHERE registration_code=$1 ORDER BY position", [oMixed.json.order.code])).rows;
  assert.deepEqual(rows.map((r) => [r.position, Number(r.amount)]), [[1, NORTH], [2, SOUTH], [3, NORTH]]);

  const qSouthLead = await quote({ package: "group3-south", form: "v2", entity: "HCMC", members: [{ entity: "Hanoi" }, { entity: "Danang" }] });
  assert.equal(qSouthLead.status, 200, JSON.stringify(qSouthLead.json));
  assert.deepEqual(qSouthLead.json.memberAmounts, [SOUTH, NORTH, SOUTH]);
  assert.equal(qSouthLead.json.amount, SOUTH + NORTH + SOUTH);

  const oSouthLead = await call("POST", "/api/orders", groupBody({ package: "group3-south" }, { lead: person({ entity: "HCMC" }), members: [person({ entity: "Hanoi" }), person({ entity: "Danang" })] }));
  assert.equal(oSouthLead.status, 200, JSON.stringify(oSouthLead.json));
  assert.equal(oSouthLead.json.order.amount, SOUTH + NORTH + SOUTH);
  const rows2 = (await db.query("SELECT position, amount FROM registration_member_payments WHERE registration_code=$1 ORDER BY position", [oSouthLead.json.order.code])).rows;
  assert.deepEqual(rows2.map((r) => [r.position, Number(r.amount)]), [[1, SOUTH], [2, NORTH], [3, SOUTH]]);
});

test("quote: IDG equals the registration amount", async () => {
  const q = await quote({ package: "idg", form: "v2" });
  assert.equal(q.status, 200, JSON.stringify(q.json));
  assert.equal(q.json.currency, "VND");
  const idg = (_unused, over = {}) => {
    const { full_name, email, phone, ...rest } = person({ entity: undefined, tshirt_size: "M", id_number: undefined });
    return call("POST", "/api/orders", { kind: "registration", paymentMethod: "bank", customer: { name: full_name, email, phone },
      registration: { ...rest, form: "v2", consent: true, ack_english: true, package: "idg", first_name: "Ida", surname: `Test${n}`, social_platform: "Facebook",
        aiesec_country: "Laos", citizenship: "Lao", lc_oe_ig: "Vientiane", commission: "iGT", role: "Junior", join_fully: "yes", transport_support: "N/A",
        needs_visa: "No", needs_invitation_letter: "No", visa_apply_place: "N/A", organizing_expectation: "Good.", accompany_preference: "Anyone",
        room_arrangement: "I don't have any preference", arrive_date: "2027-01-26", arrive_time: "10:00", leave_date: "2027-01-31", leave_time: "18:00",
        ...over } });
  };
  const o = await idg();
  assert.equal(o.status, 200, JSON.stringify(o.json));
  assert.equal(o.json.order.amount, q.json.amount);
  const qd = await quote({ package: "idg", form: "v2" }, { voucherCode: "IDGTIER2" });
  assert.equal(qd.json.amount, q.json.amount); // a code is ignored
  const od = await idg(undefined, { voucher_code: "IDGTIER2" });
  assert.equal(od.status, 200, JSON.stringify(od.json));
  assert.equal(od.json.order.amount, qd.json.amount);
  // IDG: the AIESEC country is required; there is no ID or passport number any more
  assert.equal((await idg(undefined, { aiesec_country: "" })).status, 400);
});

test("quote and registration for a group agree field by field, whatever code the client sends", async () => {
  const qg = await quote({ package: "group3", form: "v2" }, { voucherCode: "GRPPCT" });
  assert.equal(qg.status, 200, JSON.stringify(qg.json));
  assert.equal(qg.json.voucher, undefined);
  assert.equal(qg.json.group, true);
  assert.equal(qg.json.people, 3);
  assert.equal(qg.json.perPerson, PER);
  assert.equal(qg.json.discountPerPerson, 0);
  assert.equal(qg.json.amount, PER * 3);
  const og = await call("POST", "/api/orders", groupBody({ voucher_code: "GRPPCT" }));
  assert.equal(og.status, 200, JSON.stringify(og.json));
  assert.equal(og.json.order.amount, qg.json.amount);
  assert.equal(og.json.order.items.length, 1);
  const stored = JSON.parse((await db.query("SELECT data_json FROM registration_forms WHERE registration_code=$1", [og.json.order.code])).rows[0].data_json);
  assert.equal(stored.voucher_code, undefined);
  assert.equal(stored.members.length, 2);
});

/* ---------- required-ness audit ---------- */
test("organizing_expectation is optional: absent, empty or filled, the registration is accepted and a value is stored", async () => {
  for (const v of [undefined, "", "   "]) {
    const r = await individual({ package: "full", entity: "Hanoi", organizing_expectation: v });
    assert.equal(r.status, 200, JSON.stringify(r.json));
  }
  const r = await individual({ package: "full", entity: "Hanoi", organizing_expectation: "Good venue." });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const d = (await call("GET", `/api/admin/orders/${r.json.order.code}/registration`, null, AUTH)).json.registration;
  assert.equal(d.organizing_expectation, "Good venue.");
});

test("required-ness table: each required field is refused when empty, each optional one is accepted when empty", async () => {
  const required = ["date_of_birth", "gender", "id_number", "id_issue_date", "vat_invoice", "social_link", "function", "role", "expected_role", "tshirt_size", "entity", "why_attend", "contribution",
    "agenda_expectation", "tribe_expectation", "food_preference", "medical", "room_arrangement", "emergency_contact", "night_expectation"];
  for (const k of required) {
    const r = await individual({ package: "full", entity: "Hanoi", [k]: "" });
    assert.equal(r.status, 400, `${k} should be required`);
    assert.ok(r.json.fields[k], `${k} should be named`);
  }
  for (const k of ["consent", "ack_english"]) {
    const r = await individual({ package: "full", entity: "Hanoi", [k]: false });
    assert.equal(r.status, 400); assert.ok(r.json.fields[k], k);
  }
  const p = person();
  const noName = await call("POST", "/api/orders", { kind: "registration", customer: { name: "", email: p.email, phone: p.phone }, registration: { form: "v2", package: "full" } });
  assert.equal(noName.status, 400);
  const { full_name, email, ...rest } = person();
  const noPhone = await call("POST", "/api/orders", { kind: "registration", customer: { name: full_name, email, phone: "" }, registration: { form: "v2", consent: true, ack_english: true, ...rest, phone: undefined, package: "full" } });
  assert.equal(noPhone.status, 400); assert.ok(noPhone.json.fields.phone);
  for (const k of ["organizing_expectation", "night_suggestion", "message", "vat_information"]) {
    const r = await individual({ package: "full", entity: "Hanoi", [k]: "" });
    assert.equal(r.status, 200, `${k} should be optional: ${JSON.stringify(r.json)}`);
  }
});


test("public and admin uploads store canonical names for each member", async () => {
  const body = groupBody();
  const created = await call("POST", "/api/orders", body);
  assert.equal(created.status, 200);
  const { code } = created.json.order;
  const token = created.json.pollToken;
  async function send(kind, name, admin = false) {
    const path = admin ? `/api/admin/orders/${code}/files/${kind}` : `/api/orders/${code}/files/${kind}`;
    const response = await fetch(base + path, { method: "POST", headers: { "Content-Type": "image/jpeg", ...(admin ? AUTH : { "X-Order-Token": token }), ...(name === null ? {} : { "X-File-Name": encodeURIComponent(name) }) }, body: JPEG });
    assert.equal(response.status, 200, await response.clone().text());
    return (await response.json()).file;
  }
  const files = [await send("id_front", null), await send("id_front_2", "wrong.JPEG"), await send("id_back_3", "unsafe.exe", true)];
  const expected = [`${body.customer.name} - ${body.registration.entity} - Front.jpg`, `${body.registration.members[0].full_name} - ${body.registration.members[0].entity} - Front.JPEG`, `${body.registration.members[1].full_name} - ${body.registration.members[1].entity} - Back.jpg`];
  for (const path of [`/api/admin/orders/${code}/files`, `/api/admin/orders/${code}/registration`]) {
    const listed = (await call("GET", path, null, AUTH)).json.files;
    for (let i = 0; i < files.length; i++) {
      const item = listed.find((f) => f.id === files[i].id);
      assert.equal(item.originalName, expected[i]);
      assert.notEqual(item.nameOk, false);
    }
  }
});
