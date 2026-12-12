import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { createMailer } from "../src/mail.js";
import { createMemoryStorage } from "../src/storage.js";
import { SITE } from "../src/catalog.js";
import { openDbForTest, closeTestDbs } from "./helpers.js";

/* Group of 3 as one order, POST /api/quote, and the required-ness of the form fields. Fake data only. */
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
    full_name: `Member ${i}`, email: `grp${i}@example.org`, phone: "0900000000", date_of_birth: "2003-05-17", gender: "Female", id_number: `0020${String(i).padStart(8, "0")}`,
    social_link: "https://facebook.com/someone", entity: "Hanoi", function: "iGV", role: "Team Member", expected_role: "Team Leader", tshirt_size: "M",
    why_attend: "To learn.", contribution: "Plan.", agenda_expectation: "Good.", tribe_expectation: "People.", food_preference: "None", medical: "N/A",
    room_arrangement: "No preference", emergency_contact: "A Parent - 0900000000 - Mother", night_expectation: "Fun.", ...over
  };
};
/* One group order: the first person is the one who registers, the others go in registration.members. */
const groupBody = (over = {}, { lead = person(), members = [person(), person()], voucher } = {}) => {
  const { full_name, email, phone, ...leadRest } = lead;
  return {
    kind: "registration", paymentMethod: "vietqr", customer: { name: full_name, email, phone },
    registration: { form: "v2", package: "group3", consent: true, ack_english: true, ...leadRest, members, ...(voucher ? { voucher_code: voucher } : {}), ...over }
  };
};
const mkVoucher = (over) => call("POST", "/api/admin/vouchers", { label: "Group test", appliesTo: ["group3"], delegateTypes: ["vn"], quota: 5, validFrom: "2026-12-12", validUntil: "2026-12-31", ...over }, AUTH);
/* An individual v2 registration; `reg` overrides the answers, `voucher` goes in registration.voucher_code. */
const individual = (reg, voucher) => {
  const p = person();
  const { full_name, email, phone, ...rest } = p;
  return call("POST", "/api/orders", { kind: "registration", customer: { name: full_name, email, phone },
    registration: { form: "v2", consent: true, ack_english: true, ...rest, ...reg, ...(voucher ? { voucher_code: voucher } : {}) } });
};

test("a valid group is one order with one amount, a server group code and the same amount on the QR", async () => {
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
  // a member from another region than the package is refused
  const south = await call("POST", "/api/orders", groupBody({}, { members: [person({ entity: "Danang" }), person()] }));
  assert.equal(south.status, 400);
  assert.ok(south.json.fields["members.1.package"]);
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

test("duplicates across orders: a registered member, another group and a duplicate group are refused; cancelling frees everyone", async () => {
  const members = [person(), person()], lead = person();
  const first = await call("POST", "/api/orders", groupBody({}, { lead, members }));
  assert.equal(first.status, 200, JSON.stringify(first.json));
  // the very same group again
  const again = await call("POST", "/api/orders", groupBody({}, { lead, members }));
  assert.equal(again.status, 409);
  assert.equal(again.json.code, "duplicate_id_number");
  // a member of the first group registering alone, by e-mail and by ID number
  const m = members[0];
  const asLead = await call("POST", "/api/orders", { kind: "registration", customer: { name: m.full_name, email: m.email, phone: m.phone },
    registration: { form: "v2", package: "full", consent: true, ack_english: true, ...person({ email: undefined, full_name: undefined, phone: undefined }) } });
  assert.equal(asLead.status, 200, JSON.stringify(asLead.json)); // the e-mail may be reused: only the ID number is unique
  const asLeadById = await individual({ package: "full", id_number: m.id_number });
  assert.equal(asLeadById.status, 409);
  assert.equal(asLeadById.json.code, "duplicate_id_number");
  // another group that uses the first group's lead or a member
  const clash = await call("POST", "/api/orders", groupBody({}, { members: [person({ email: lead.email }), person()] }));
  assert.equal(clash.status, 200, JSON.stringify(clash.json)); // reusing the lead's e-mail for a member is allowed
  const clashId = await call("POST", "/api/orders", groupBody({}, { members: [person(), person({ id_number: members[1].id_number })] }));
  assert.equal(clashId.status, 409);
  assert.equal(clashId.json.code, "duplicate_id_number");
  assert.ok(clashId.json.fields["members.2.id_number"]);
  // after the first group is cancelled all three can register again
  assert.equal((await call("POST", `/api/orders/${first.json.order.code}/cancel`, null, { "X-Order-Token": first.json.pollToken })).status, 200);
  assert.equal((await call("POST", "/api/orders", groupBody({}, { lead, members }))).status, 200);
});

test("duplicate check is atomic across groups that share a member", async () => {
  const shared = person();
  const res = await Promise.all([1, 2, 3].map(() => call("POST", "/api/orders", groupBody({}, { members: [shared, person()] }))));
  assert.equal(res.filter((x) => x.status === 200).length, 1, JSON.stringify(res.map((x) => x.status)));
});

test("voucher on a group: the discount is per person, the total is 3 times, one slot is used", async () => {
  const pct = await mkVoucher({ code: "GRPPCT", type: "percent", percent: 10 });
  assert.equal(pct.status, 201, JSON.stringify(pct.json));
  const per = Math.round(PER * 90 / 100);
  const r = await call("POST", "/api/orders", groupBody({}, { voucher: "grppct" }));
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.order.amount, per * 3);
  assert.equal(r.json.order.voucherCode, "GRPPCT");
  assert.equal(r.json.order.items[0].price, per);
  assert.equal(r.json.order.items[0].basePrice, PER);
  assert.equal(r.json.order.amount, per * 3);
  const list = (await call("GET", "/api/admin/vouchers", null, AUTH)).json.vouchers;
  assert.equal(list.find((v) => v.code === "GRPPCT").used, 1);
  await mkVoucher({ code: "GRPOFF", type: "amount", amountOff: 100000 });
  const off = await call("POST", "/api/orders", groupBody({}, { voucher: "GRPOFF" }));
  assert.equal(off.json.order.amount, (PER - 100000) * 3);
  await mkVoucher({ code: "GRPFIX", type: "price", price: { all: 2000000 } });
  const fix = await call("POST", "/api/orders", groupBody({}, { voucher: "GRPFIX" }));
  assert.equal(fix.json.order.amount, 6000000);
  // a voucher that does not apply to the group package is refused
  const no = await call("POST", "/api/orders", groupBody({}, { voucher: "IDGTIER1" }));
  assert.equal(no.status, 409);
});

test("member ID photos: kinds id_front_2 / id_back_3 are accepted for a group order, named after the member", async () => {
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

test("admin CSV lists the members of a group as extra rows without an amount of their own", async () => {
  const lead = person({ full_name: "Csv Lead" }), members = [person({ full_name: "Csv Two" }), person({ full_name: "Csv Three" })];
  const r = await call("POST", "/api/orders", groupBody({}, { lead, members }));
  assert.equal(r.status, 200);
  const csv = (await call("GET", "/api/admin/orders/export.csv", null, AUTH)).text.split("\r\n");
  const head = csv[0].split(",");
  const rows = csv.filter((l) => l.startsWith(r.json.order.code));
  assert.equal(rows.length, 3);
  assert.equal(head[head.length - 5], "member_no"); // the payment columns (paidMethod, dueAt, overdue, latePaid) follow it
  assert.deepEqual(head.slice(-4), ["paidMethod", "dueAt", "overdue", "latePaid"]);
  assert.ok(rows[0].includes("Csv Lead") && rows[1].includes("Csv Two") && rows[2].includes("Csv Three"));
  assert.ok(rows[0].includes(String(PER * 3)));
  assert.ok(!rows[1].includes(String(PER * 3)));
});

/* ---------- quote ---------- */
const quote = (registration, extra = {}) => call("POST", "/api/quote", { registration, ...extra });

test("quote equals the order amount: no voucher, percent, amount, price", async () => {
  const q0 = await quote({ package: "full", entity: "Hanoi", form: "v2" });
  assert.equal(q0.status, 200, JSON.stringify(q0.json));
  assert.equal(q0.json.amount, 3100000);
  assert.equal(q0.json.people, 1);
  assert.equal(q0.json.voucher, null);
  assert.equal((await individual({ package: "full", entity: "Hanoi" })).json.order.amount, q0.json.amount);
  await mkVoucher({ code: "QPCT", type: "percent", percent: 15, appliesTo: ["full"] });
  await mkVoucher({ code: "QOFF", type: "amount", amountOff: 150000, appliesTo: ["full"] });
  await mkVoucher({ code: "QFIX", type: "price", price: { all: 2000000 }, appliesTo: ["full"] });
  for (const code of ["QPCT", "QOFF", "QFIX"]) {
    const q = await quote({ package: "full", entity: "Hanoi", form: "v2" }, { voucherCode: code.toLowerCase() });
    assert.equal(q.status, 200, JSON.stringify(q.json));
    assert.equal(q.json.voucher.code, code);
    const o = await individual({ package: "full", entity: "Hanoi" }, code);
    assert.equal(o.status, 200, JSON.stringify(o.json));
    assert.equal(o.json.order.amount, q.json.amount, code);
    assert.equal(q.json.basePerPerson - q.json.discountPerPerson, q.json.perPerson);
  }
  // a voucher in the registration object works like the top-level field; two different codes are refused
  assert.equal((await quote({ package: "full", entity: "Hanoi", voucher_code: "QPCT" })).json.voucher.code, "QPCT");
  assert.equal((await quote({ package: "full", entity: "Hanoi", voucher_code: "QPCT" }, { voucherCode: "QOFF" })).status, 400);
  // the quote itself never takes a voucher slot: only the three orders did
  const used = (await call("GET", "/api/admin/vouchers", null, AUTH)).json.vouchers.filter((v) => v.code.startsWith("Q")).map((v) => v.used).sort();
  assert.deepEqual(used, [1, 1, 1]);
});

test("quote: south price, half delegate, unknown package, bad vouchers", async () => {
  assert.equal((await quote({ package: "full-south", form: "v2" })).json.amount, 3050000);
  assert.equal((await quote({ package: "half", half: "half1", form: "v2" })).json.amount, 1700000);
  assert.equal((await quote({ package: "half", form: "v2" })).json.code, "half_required");
  assert.equal((await quote({ package: "nope" })).status, 400);
  SITE.openPackages = SITE.openPackages.filter((id) => id !== "early");
  try { assert.equal((await quote({ package: "early" })).json.code, "round_closed"); } finally { SITE.openPackages.push("early"); } // closed by the open list
  assert.equal((await quote({ package: "full", voucher_code: "NOPE" })).json.code, "voucher_unknown");
  assert.equal((await quote({ package: "full" })).json.amount, 3100000);
  assert.equal((await call("POST", "/api/quote", { registration: "x" })).status, 400);
});

test("quote: a group (form v2) is 3 times the per-person price, voucher per person, and equals the order", async () => {
  const q = await quote({ package: "group3", form: "v2" });
  assert.equal(q.status, 200, JSON.stringify(q.json));
  assert.equal(q.json.group, true); assert.equal(q.json.people, 3);
  assert.equal(q.json.perPerson, PER); assert.equal(q.json.amount, PER * 3);
  assert.equal((await quote({ package: "group3-south", form: "v2" })).json.amount, 2920000 * 3);
  const withV = await quote({ package: "group3", form: "v2" }, { voucherCode: "GRPPCT" });
  assert.equal(withV.status, 200, JSON.stringify(withV.json));
  const o = await call("POST", "/api/orders", groupBody({}, { voucher: "GRPPCT" }));
  assert.equal(o.status, 200, JSON.stringify(o.json));
  assert.equal(withV.json.amount, o.json.order.amount);
  assert.equal(withV.json.perPerson, Math.round(PER * 0.9));
});

test("quote: IDG, with and without a voucher, equals the order amount", async () => {
  const q = await quote({ package: "idg", form: "v2" });
  assert.equal(q.status, 200, JSON.stringify(q.json));
  assert.equal(q.json.currency, "VND");
  const idg = (voucher, over = {}) => {
    const { full_name, email, phone, ...rest } = person({ entity: undefined, tshirt_size: "M", id_number: undefined });
    return call("POST", "/api/orders", { kind: "registration", paymentMethod: "bank", customer: { name: full_name, email, phone },
      registration: { ...rest, form: "v2", consent: true, ack_english: true, package: "idg", first_name: "Ida", surname: `Test${n}`, social_platform: "Facebook",
        aiesec_country: "Laos", citizenship: "Lao", lc_oe_ig: "Vientiane", commission: "iGT", role: "Junior", join_fully: "yes", transport_support: "N/A",
        needs_visa: "No", needs_invitation_letter: "No", visa_apply_place: "N/A", organizing_expectation: "Good.", accompany_preference: "Anyone",
        room_arrangement: "I don't have any preference", arrive_date: "2027-01-26", arrive_time: "10:00", leave_date: "2027-01-31", leave_time: "18:00",
        ...over, ...(voucher ? { voucher_code: voucher } : {}) } });
  };
  const o = await idg();
  assert.equal(o.status, 200, JSON.stringify(o.json));
  assert.equal(o.json.order.amount, q.json.amount);
  const qd = await quote({ package: "idg", form: "v2" }, { voucherCode: "IDGTIER2" });
  assert.equal(qd.status, 200, JSON.stringify(qd.json));
  assert.equal(qd.json.amount, Math.round(q.json.amount * 0.9));
  const od = await idg("IDGTIER2");
  assert.equal(od.status, 200, JSON.stringify(od.json));
  assert.equal(od.json.order.amount, qd.json.amount);
  // IDG: the AIESEC country is required; there is no ID or passport number any more
  assert.equal((await idg(undefined, { aiesec_country: "" })).status, 400);
});

/* ---------- required-ness audit ---------- */
test("organizing_expectation is optional: absent, empty or filled, the order is accepted and a value is stored", async () => {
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
  const required = ["date_of_birth", "gender", "id_number", "social_link", "function", "role", "expected_role", "tshirt_size", "entity", "why_attend", "contribution",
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
  for (const k of ["organizing_expectation", "night_suggestion", "message", "vat_invoice", "vat_information"]) {
    const r = await individual({ package: "full", entity: "Hanoi", [k]: "" });
    assert.equal(r.status, 200, `${k} should be optional: ${JSON.stringify(r.json)}`);
  }
});


test("upload checks and persists each member's file name without rejecting mismatches", async () => {
  const body = groupBody();
  const created = await call("POST", "/api/orders", body);
  assert.equal(created.status, 200);
  const { code } = created.json.order;
  const token = created.json.pollToken;
  async function send(kind, name) {
    const response = await fetch(`${base}/api/orders/${code}/files/${kind}`, { method: "POST", headers: { "Content-Type": "image/jpeg", "X-Order-Token": token, ...(name === null ? {} : { "X-File-Name": encodeURIComponent(name) }) }, body: JPEG });
    assert.equal(response.status, 200);
    return (await response.json()).file;
  }
  const member = body.registration.members[0];
  const correct = await send("id_front_2", `${member.full_name} - ${member.entity} - Front.jpg`);
  assert.equal(correct.nameOk, true);
  assert.equal(correct.expectedName, `${member.full_name} - ${member.entity} - Front`);
  const wrong = await send("id_back_3", "wrong.jpg");
  assert.equal(wrong.nameOk, false);
  const missing = await send("id_front", null);
  assert.equal(missing.nameOk, null);
  for (const path of [`/api/admin/orders/${code}/files`, `/api/admin/orders/${code}/registration`]) {
    const files = (await call("GET", path, null, AUTH)).json.files;
    assert.equal(files.find((f) => f.id === correct.id).originalName, `${member.full_name} - ${member.entity} - Front.jpg`);
    assert.equal(files.find((f) => f.id === wrong.id).nameOk, false);
    assert.equal(files.find((f) => f.id === missing.id).nameOk, null);
  }
});
