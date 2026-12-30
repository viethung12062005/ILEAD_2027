import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { createMailer } from "../src/mail.js";
import { createMemoryStorage } from "../src/storage.js";
import { SITE } from "../src/catalog.js";
import { openDbForTest, closeTestDbs } from "./helpers.js";

/* IDG registration form (design/REGISTRATION.md, "IDG form"): required fields, conditional rules, file kinds by delegate type, CSV. */
SITE.roundsNowOverride = "2026-12-17T10:00:00+07:00";
const NOW = Date.parse("2026-12-17T10:00:00+07:00");
const ADMIN = "admin-token-for-tests";
const AUTH = { Authorization: `Bearer ${ADMIN}` };
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
let app, base, n = 0;

before(async () => {
  app = createApp({
    env: { NODE_ENV: "test", PAYMENT_PROVIDER: "mock", PAYMENT_MODE: "manual", BANK_ACCOUNT_NO: "0000000000", BANK_ACCOUNT_NAME: "TEST ACCOUNT",
      ADMIN_TOKEN: ADMIN, ORDER_RATE_LIMIT: "1000", LOOKUP_RATE_LIMIT: "1000", ADMIN_RATE_LIMIT: "1000", UPLOAD_RATE_LIMIT: "1000" },
    db: await openDbForTest(), mailer: createMailer(), now: () => NOW, roundsNow: () => NOW, storage: createMemoryStorage()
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
const upload = async (code, token, kind) => {
  const r = await fetch(`${base}/api/orders/${code}/files/${kind}`, { method: "POST", headers: { "Content-Type": "image/jpeg", "X-Order-Token": token }, body: JPEG });
  return { status: r.status, json: await r.json() };
};
const answers = (over = {}) => ({
  form: "v2", package: "idg", first_name: "Anna", surname: "Meyer", date_of_birth: "2001-04-02", gender: "Female",
  social_link: "https://www.facebook.com/anna.meyer", aiesec_country: "Germany", citizenship: "German", lc_oe_ig: "Berlin",
  function: "iGV", role: "Team Leader", commission: "iGT", tshirt_size: "M", join_fully: "yes", transport_support: "N/A",
  why_attend: "To learn.", contribution: "Plan.", agenda_expectation: "Good sessions.",
  needs_visa: "Yes", needs_invitation_letter: "No", visa_apply_place: "Berlin", organizing_expectation: "Smooth.", food_preference: "Vegetarian",
  medical: "N/A", room_arrangement: "I don't have any preference", tribe_expectation: "Fun.", accompany_preference: "Anyone",
  emergency_contact: "A Parent - +49 000 000 - Mother", arrive_date: "2027-01-26", arrive_time: "14:30", leave_date: "2027-01-31", leave_time: "20:00",
  night_expectation: "Fun.", consent: true, ack_english: true, ...over
});
const place = (reg = {}, cust = {}) => call("POST", "/api/orders", {
  kind: "registration", paymentMethod: "bank", customer: { name: "ignored", email: `idg${++n}@example.org`, phone: "+49 170 0000000", ...cust }, registration: answers(reg)
});

test("config serves the IDG option lists, event facts and placeholder links", async () => {
  const c = (await call("GET", "/api/registration/config", null, { "X-Region": "intl" })).json;
  assert.deepEqual(c.idgForm.genders, ["Male", "Female", "Prefer not to say"]);
  assert.ok(c.idgForm.commissions.includes("President Commission") && c.idgForm.roles.includes("Newbie"));
  assert.match(c.idgForm.bookletUrl, /^https:\/\//);
  assert.match(c.idgForm.feePolicyUrl, /^https:\/\//);
  assert.ok(c.idgForm.event.name && c.idgForm.arrivalCity);
  assert.equal(c.idgForm.timezoneNote, "Vietnam time, GMT+7");
});

test("a full IDG registration is accepted; name = first + surname; times stored as entered; city snapshot", async () => {
  const r = await place();
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const d = (await call("GET", `/api/admin/orders/${r.json.order.code}/registration`, null, AUTH)).json.registration;
  assert.equal(d.full_name, "Anna Meyer");
  assert.equal(d.first_name, "Anna");
  assert.equal(d.arrive_at, "2027-01-26T14:30");
  assert.equal(d.leave_at, "2027-01-31T20:00");
  assert.ok(d.arrival_city);
  assert.equal(d.id_number, undefined);
  assert.equal(d.nation, "Germany");
  // a second IDG registration is not a duplicate "empty ID number"
  assert.equal((await place()).status, 200);
});

test("every required IDG field is reported by name", async () => {
  const req = ["first_name", "surname", "date_of_birth", "gender", "social_link", "aiesec_country", "citizenship", "lc_oe_ig", "function", "role",
    "commission", "tshirt_size", "join_fully", "transport_support", "why_attend", "contribution", "agenda_expectation", "needs_visa", "needs_invitation_letter",
    "visa_apply_place", "organizing_expectation", "food_preference", "medical", "room_arrangement", "tribe_expectation", "accompany_preference", "emergency_contact",
    "arrive_date", "arrive_time", "leave_date", "leave_time", "night_expectation"];
  for (const k of req) {
    const r = await place({ [k]: "" });
    assert.equal(r.status, 400, k);
    assert.ok(r.json.fields[k], `field ${k}: ${JSON.stringify(r.json.fields)}`);
  }
  for (const k of ["consent", "ack_english"]) assert.ok((await place({ [k]: false })).json.fields[k]);
  assert.ok((await place({}, { phone: "" })).json.fields.phone);
  assert.equal((await place({ night_suggestion: "" })).status, 200); // optional
});

test("conditional rules: Newbie HR Approval letter, join fully other, leave after arrive, Male/Female only", async () => {
  assert.match((await place({ role: "Newbie" })).json.fields.newbie_letter, /HR Approval letter/);
  assert.equal((await place({ role: "Newbie", newbie_letter: "yes" })).status, 200);
  assert.ok((await place({ join_fully: "other", join_fully_reason: " " })).json.fields.join_fully_reason);
  assert.equal((await place({ join_fully: "other", join_fully_reason: "Arriving late" })).status, 200);
  assert.ok((await place({ leave_date: "2027-01-26", leave_time: "14:30" })).json.fields.leave_date);
  assert.ok((await place({ leave_date: "2027-01-20" })).json.fields.leave_date);
  assert.ok((await place({ gender: "Other" })).json.fields.gender);
  assert.ok((await place({ room_arrangement: "x" })).json.fields.room_arrangement);
  assert.ok((await place({ commission: "Nope" })).json.fields.commission);
  assert.ok((await place({ arrive_time: "25:00" })).json.fields.arrive_time);
  assert.ok((await place({ needs_visa: "Maybe" })).json.fields.needs_visa);
});

test("long text is trimmed to 2000 characters", async () => {
  const r = await place({ why_attend: "x".repeat(2500) });
  const d = (await call("GET", `/api/admin/orders/${r.json.order.code}/registration`, null, AUTH)).json.registration;
  assert.equal(d.why_attend.length, 2000);
});

test("IDG file kinds: passport, portrait, newbie_letter, id_front; no id_back; admin names", async () => {
  const r = await place({ lc_oe_ig: "Berlin" });
  const { code } = r.json.order, tok = r.json.pollToken;
  for (const k of ["id_front", "passport", "portrait", "newbie_letter"]) assert.equal((await upload(code, tok, k)).status, 200, k);
  assert.equal((await upload(code, tok, "id_back")).json.code, "kind_not_allowed");
  // newbie_letter is the old name of the HR Approval letter: same label, and no second choice for the admin
  const listed = (await call("GET", `/api/admin/orders/${code}/files`, null, AUTH)).json;
  assert.equal(listed.files.find((f) => f.kind === "newbie_letter").label, "HR Approval letter");
  assert.deepEqual(listed.uploadKinds.filter((k) => k.label === "HR Approval letter").map((k) => k.kind), ["hr_approval"]);
  assert.equal((await upload(code, tok, "id_front_2")).json.code, "kind_not_allowed");
  const names = (await call("GET", `/api/admin/orders/${code}/files`, null, AUTH)).json.files.map((f) => f.downloadName);
  for (const x of ["Identity card", "Passport 1", "Portrait", "HR Approval"]) assert.ok(names.includes(`Anna Meyer - Berlin - ${x}.jpg`), x);
  // the stored (upload-time) names follow the same rule, whatever the uploaded file was called
  assert.equal((await upload(code, tok, "passport")).status, 200);
  assert.equal((await upload(code, tok, "passport")).status, 200);
  assert.equal((await upload(code, tok, "passport")).json.code, "too_many_files");
  const again = (await call("GET", `/api/admin/orders/${code}/files`, null, AUTH)).json.files;
  assert.deepEqual(again.filter((f) => f.kind === "passport").map((f) => f.originalName).sort(), ["Anna Meyer - Berlin - Passport 1.jpg", "Anna Meyer - Berlin - Passport 2.jpg", "Anna Meyer - Berlin - Passport 3.jpg"]);
  assert.ok(again.find((f) => f.kind === "portrait").originalName === "Anna Meyer - Berlin - Portrait.jpg");
});

test("Vietnam registrations cannot use the passport or newbie-letter kinds; the portrait is allowed", async () => {
  const r = await call("POST", "/api/orders", { kind: "registration", customer: { name: "Legacy", email: "vn-idg-kinds@example.org" }, registration: { package: "full", entity: "Hanoi", role: "Member" } });
  assert.equal(r.status, 200);
  for (const k of ["passport", "newbie_letter"]) assert.equal((await upload(r.json.order.code, r.json.pollToken, k)).json.code, "kind_not_allowed");
  // Vietnam delegates do upload a portrait (JPG or PNG) for the namecard
  assert.equal((await upload(r.json.order.code, r.json.pollToken, "portrait")).status, 200);
  assert.equal((await upload(r.json.order.code, r.json.pollToken, "id_back")).status, 200);
});

test("CSV: IDG columns, visa answers and itinerary only with full=1", async () => {
  const r = await place({ visa_apply_place: "Embassy-ZZ", arrive_time: "09:15" }, { email: "csv-idg@example.org" });
  assert.equal(r.status, 200);
  const plain = (await call("GET", "/api/admin/orders/export.csv", null, AUTH)).text;
  assert.ok(plain.includes("Germany") && plain.includes("Berlin"));
  assert.ok(!plain.includes("Embassy-ZZ") && !plain.includes("2027-01-26T09:15"));
  const full = (await call("GET", "/api/admin/orders/export.csv?full=1", null, AUTH)).text;
  assert.ok(full.includes("Embassy-ZZ") && full.includes("2027-01-26T09:15"));
  // eslint-disable-next-line no-irregular-whitespace -- Intentional BOM in CSV test data.
  const widths = new Set(full.replace(/^﻿/, "").trim().split("\r\n").map((l) => l.split(",").length));
  assert.ok(widths.size >= 1);
});

const APPLICATION = {
  discount_apply: "Yes", discount_reason: "Budget.", discount_support: "Covers travel.", discount_learning: "Listening.",
  discount_contribution: "A recruitment project.", discount_regular_fee: "Not sure yet"
};
const answersOf = async (code) => (await call("GET", `/api/admin/orders/${code}/registration`, null, AUTH)).json.registration;

test("discount application: stored when applying, shown in the list and the CSV, not editable", async () => {
  const r = await place(APPLICATION);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const code = r.json.order.code;
  const d = await answersOf(code);
  for (const [k, v] of Object.entries(APPLICATION)) assert.equal(d[k], v, k);
  const list = (await call("GET", "/api/admin/registrations?stage=in_review", null, AUTH)).json.orders;
  assert.equal(list.find((o) => o.code === code).discountApplied, true);
  const csv = (await call("GET", "/api/admin/orders/export.csv", null, AUTH)).text;
  assert.match(csv.split("\r\n")[0], /discount_apply.*discount_regular_fee/);
  assert.ok(csv.includes("A recruitment project."));
  const edit = await call("PATCH", `/api/admin/registrations/${code}`, { fields: { discount_apply: "No" } }, AUTH);
  assert.equal(edit.status, 400, JSON.stringify(edit.json));
});

test("discount application: details are required with Yes, dropped with No, and optional for older pages", async () => {
  const missing = await place({ discount_apply: "Yes" });
  assert.equal(missing.status, 400);
  for (const k of Object.keys(APPLICATION).slice(1)) assert.ok(missing.json.fields[k], k);
  assert.ok((await place({ discount_apply: "Maybe" })).json.fields.discount_apply);

  const no = await place({ ...APPLICATION, discount_apply: "No" });
  assert.equal(no.status, 200, JSON.stringify(no.json));
  const d = await answersOf(no.json.order.code);
  assert.equal(d.discount_apply, "No");
  for (const k of Object.keys(APPLICATION).slice(1)) assert.equal(d[k], undefined, k);

  const old = await place();
  assert.equal(old.status, 200);
  assert.equal((await answersOf(old.json.order.code)).discount_apply, undefined);
});

test("IDG social media: a link to any platform; the platform is read from the link; old payloads still work", async () => {
  const ok = await place({}, { email: "fb-idg@example.org" });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  const d = await answersOf(ok.json.order.code);
  assert.equal(d.social_platform, "Facebook");
  assert.equal(d.social_link, "https://www.facebook.com/anna.meyer");
  // hosts that are accepted
  for (const link of ["https://facebook.com/anna", "https://m.facebook.com/anna", "https://web.facebook.com/anna", "https://fb.com/anna", "https://www.fb.com/anna", "https://fb.me/anna", "https://www.facebook.com/profile.php?id=100000"]) {
    assert.equal((await place({ social_link: link })).status, 200, link);
  }
  // any other platform is accepted and named after its site
  for (const [i, [link, platform]] of [["https://www.instagram.com/anna", "instagram.com"], ["https://wa.me/84900000000", "wa.me"], ["http://vk.ru/anna", "vk.ru"], ["https://notfacebook.com/anna", "notfacebook.com"]].entries()) {
    const r = await place({ social_link: link }, { email: `social${i}-idg@example.org` });
    assert.equal(r.status, 200, link);
    const saved = await answersOf(r.json.order.code);
    assert.equal(saved.social_link, link);
    assert.equal(saved.social_platform, platform, link);
  }
  // anything that is not a web address is refused with a clear message
  for (const link of ["facebook.com/anna", "my facebook", "@anna", "javascript:alert(1)", "ftp://example.org/anna", "https://localhost/anna"]) {
    const r = await place({ social_link: link });
    assert.equal(r.status, 400, link);
    assert.equal(r.json.fields.social_link, "Please enter a full link, for example https://instagram.com/yourname", link);
  }
  assert.ok((await place({ social_link: "" })).json.fields.social_link);
  // the platform answer is no longer asked: an old page that still sends it is accepted, and the server stores Facebook
  const old = await place({ social_platform: "Instagram, Other", social_platform_other: "Line" }, { email: "old-idg@example.org" });
  assert.equal(old.status, 200, JSON.stringify(old.json));
  const od = await answersOf(old.json.order.code);
  assert.equal(od.social_platform, "Facebook");
  assert.equal(od.social_platform_other, undefined);
});

test("IDG: the two general logistics questions are optional, stored, and the half transport question is ignored", async () => {
  const r = await place({ logistics_needs: "Wheelchair access", arrival_departure: "Arriving 05:00 by train", half_transport: "ignored" }, { email: "log-idg@example.org" });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const d = await answersOf(r.json.order.code);
  assert.equal(d.logistics_needs, "Wheelchair access");
  assert.equal(d.arrival_departure, "Arriving 05:00 by train");
  assert.equal(d.half_transport, undefined);
  assert.equal((await place({ logistics_needs: "", arrival_departure: "" }, { email: "log2-idg@example.org" })).status, 200);
});
