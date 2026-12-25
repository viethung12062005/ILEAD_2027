import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { createMailer } from "../src/mail.js";
import { createMemoryStorage } from "../src/storage.js";
import { SITE } from "../src/catalog.js";
import { openDbForTest, closeTestDbs } from "./helpers.js";

/* Registration form v2: required fields, option lists, duplicates, consent timestamp, ID card photos, owner/admin reads, CSV export. */
SITE.roundsNowOverride = "2026-12-17T10:00:00+07:00";
const NOW = Date.parse("2026-12-17T10:00:00+07:00");
const ADMIN = "admin-token-for-tests";
const AUTH = { Authorization: `Bearer ${ADMIN}` };
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 2)]);
const PDF = Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(64, 4)]);
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBP"), Buffer.alloc(32, 3)]);
let app, base, storage, n = 0;

before(async () => {
  storage = createMemoryStorage();
  app = createApp({
    env: { NODE_ENV: "test", PAYMENT_PROVIDER: "mock", PAYMENT_MODE: "manual", BANK_ACCOUNT_NO: "0000000000", BANK_ACCOUNT_NAME: "TEST ACCOUNT",
      ADMIN_TOKEN: ADMIN, ORDER_RATE_LIMIT: "1000", LOOKUP_RATE_LIMIT: "1000", ADMIN_RATE_LIMIT: "1000", UPLOAD_RATE_LIMIT: "1000" },
    db: await openDbForTest(), mailer: createMailer(), now: () => NOW, roundsNow: () => NOW, storage
  });
  await new Promise((r) => app.server.listen(0, r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(async () => { app.server.close(); await closeTestDbs(); });

const call = async (method, path, body, headers = {}) => {
  const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let j = null; try { j = JSON.parse(text); } catch { /* csv */ }
  return { status: r.status, json: j, text, headers: r.headers };
};
const upload = async (code, token, kind, buf, type) => {
  const r = await fetch(`${base}/api/orders/${code}/files/${kind}`, { method: "POST", headers: { "Content-Type": type, "X-Order-Token": token }, body: buf });
  return { status: r.status, json: await r.json() };
};

const answers = (over = {}) => ({
  form: "v2", package: "full", entity: "Hanoi", date_of_birth: "2003-05-17", id_issue_date: "2020-01-01", vat_invoice: "No", gender: "Female", id_number: `0010${String(++n).padStart(8, "0")}`,
  social_link: "https://facebook.com/someone", function: "iGV", role: "Team Member", expected_role: "Team Leader", tshirt_size: "M",
  why_attend: "To learn.", contribution: "Plan for the next term.", agenda_expectation: "Good sessions.", tribe_expectation: "Meet people.",
  food_preference: "None", medical: "N/A", room_arrangement: "No preference", emergency_contact: "A Parent - 0900000000 - Mother",
  night_expectation: "Fun.", consent: true, ack_english: true, ...over
});
const place = (reg = {}, cust = {}, extra = {}) => call("POST", "/api/orders", {
  kind: "registration", customer: { name: `Form Person ${n + 1}`, email: `form${n + 1}@example.org`, phone: "0900000000", ...cust }, registration: answers(reg), ...extra
});

test("public config serves the option lists, packages and rounds", async () => {
  const r = await call("GET", "/api/registration/config");
  assert.equal(r.status, 200);
  assert.ok(r.json.form.functions.includes("LC/OE President"));
  assert.ok(r.json.form.expectedRoles.includes("Outgoing member"));
  assert.equal(r.json.form.expectedTerm, "Summer 27.28");
  const round1 = r.json.rounds.find((r) => r.id === "round1");
  for (const base of ["full", "group3", "ocip"]) assert.ok(round1.packages.includes(base));
  for (const base of ["half", "night"]) assert.ok(!round1.packages.includes(base));
  assert.deepEqual(r.json.form.rooms.length, 3);
  assert.ok(r.json.form.tshirtSizes.includes("3XL"));
  assert.ok(r.json.packages.some((p) => p.id === "full-south"));
  assert.ok(Array.isArray(r.json.rounds) && r.json.uploads.idPhoto.maxFiles === 5);
});

test("a complete form is accepted, stored, and the consent is time-stamped by the server", async () => {
  const r = await place();
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const mine = await call("GET", `/api/orders/${r.json.order.code}/registration`, null, { "X-Order-Token": r.json.pollToken });
  assert.equal(mine.status, 200);
  const d = mine.json.registration;
  assert.equal(d.consent, true);
  assert.equal(d.consent_at, new Date(NOW).toISOString());
  assert.equal(d.function, "iGV");
  assert.equal(d.medical, "N/A");
  assert.equal(d.room_arrangement, "No preference");
  const other = await call("GET", `/api/orders/${r.json.order.code}/registration`, null, { "X-Order-Token": "0".repeat(64) });
  assert.equal(other.status, 404);
});

test("required fields are reported by name and nothing is created", async () => {
  const r = await place({ medical: "", night_expectation: " ", id_number: "", consent: false, ack_english: false, gender: "Other", function: "Boss", expected_role: "King", room_arrangement: "x", social_link: "nope", date_of_birth: "1850-01-01" });
  assert.equal(r.status, 400);
  assert.equal(r.json.code, "validation_failed");
  for (const k of ["medical", "night_expectation", "id_number", "consent", "ack_english", "gender_other", "function", "expected_role", "room_arrangement", "social_link", "date_of_birth"]) {
    assert.ok(r.json.fields[k], `field ${k}`);
  }
  assert.ok(!JSON.stringify(r.json).includes("0010")); // no personal data echoed back
});

test("optional answers may be empty; long text is trimmed to the limit", async () => {
  const r = await place({ organizing_expectation: "", night_suggestion: "", message: "", why_attend: "  " + "x".repeat(2500) + "  " });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const d = (await call("GET", `/api/admin/orders/${r.json.order.code}/registration`, null, AUTH)).json.registration;
  assert.equal(d.why_attend.length, 2000);
});

test("package must match the region of the LC; IDG needs a nation", async () => {
  const south = await place({ entity: "Danang", package: "full" });
  assert.equal(south.status, 400);
  assert.ok(south.json.fields.package);
  assert.equal((await place({ entity: "Danang", package: "full-south" })).status, 200);
  /* IDG has its own form (see idg_form.test.js): the Vietnam answers are not enough for it */
  const idg = await place({ package: "idg", nation: "Laos", entity: "", tshirt_size: undefined }, {}, { paymentMethod: "bank" });
  assert.equal(idg.status, 400);
  assert.ok(idg.json.fields.aiesec_country && idg.json.fields.first_name);
});

test("the same e-mail and ID number may register again, also while the first registration is live", async () => {
  const a = await place({ id_number: "AB 123-456" }, { email: "Dup.One@example.org" });
  assert.equal(a.status, 200, JSON.stringify(a.json));
  const sameMail = await place({}, { email: "dup.one@EXAMPLE.org" });
  assert.equal(sameMail.status, 200, JSON.stringify(sameMail.json));
  const sameId = await place({ id_number: "ab123456" }, { email: "dup.one@example.org" });
  assert.equal(sameId.status, 200, JSON.stringify(sameId.json));
  assert.notEqual(sameId.json.order.code, a.json.order.code);
});

test("a website field sent by an old cached page is ignored", async () => {
  assert.equal((await place({}, {}, { website: "http://autofill.example" })).status, 200);
});

test("the old minimal payload (no form marker) still works", async () => {
  const r = await call("POST", "/api/orders", { kind: "registration", customer: { name: "Legacy", email: "legacy-form@example.org" }, registration: { package: "full", entity: "Hanoi", role: "Member" } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
});

test("ID card photos: front and back, up to 5 files, 10 MB, JPG/PNG/PDF; admin gets the rename rule", async () => {
  const o = await place({ entity: "NEU" }, { name: "Phan Trung Hieu", email: "idphotos@example.org" });
  const { code } = o.json.order, token = o.json.pollToken;
  assert.equal((await upload(code, token, "id_front", JPEG, "image/jpeg")).status, 200);
  assert.equal((await upload(code, token, "id_back", PDF, "application/pdf")).status, 200);
  assert.equal((await upload(code, token, "id_back", PNG, "image/png")).status, 200);
  assert.equal((await upload(code, token, "id_front", WEBP, "image/webp")).status, 415);
  assert.equal((await upload(code, token, "id_front", PNG, "image/jpeg")).json.code, "type_mismatch");
  for (let i = 0; i < 4; i++) assert.equal((await upload(code, token, "id_front", JPEG, "image/jpeg")).status, 200);
  assert.equal((await upload(code, token, "id_front", JPEG, "image/jpeg")).json.code, "too_many_files");
  // 10 MB is allowed for ID photos, one byte more is not
  const exact = Buffer.concat([JPEG, Buffer.alloc(10 * 1024 * 1024 - JPEG.length)]);
  assert.equal((await upload(code, token, "id_back", exact, "image/jpeg")).status, 200);
  assert.equal((await upload(code, token, "id_back", Buffer.concat([exact, Buffer.from([1])]), "image/jpeg")).status, 413);
  assert.equal((await upload(code, "0".repeat(64), "id_back", JPEG, "image/jpeg")).status, 404);
  const list = await call("GET", `/api/admin/orders/${code}/files`, null, AUTH);
  assert.equal(list.status, 200);
  const names = list.json.files.map((f) => f.downloadName).filter(Boolean);
  assert.equal(new Set(names).size, names.length); // a counter keeps same-side names apart
  assert.ok(names.some((x) => x === "Phan Trung Hieu - NEU - Front.jpg"));
  const backs = names.filter((x) => x.startsWith("Phan Trung Hieu - NEU - Back"));
  assert.equal(backs.length, 3);
  assert.ok(backs.some((x) => /^Phan Trung Hieu - NEU - Back\.(pdf|png|jpg)$/.test(x)));
  assert.ok(backs.some((x) => /^Phan Trung Hieu - NEU - Back \(2\)\./.test(x)));
  assert.equal((await call("GET", `/api/admin/orders/${code}/files`)).status, 401);
});

test("payment details never show a QR or bank block; the token still gates the route", async () => {
  const o = await place();
  assert.equal(o.json.payment, undefined);
  const p = await call("GET", `/api/orders/${o.json.order.code}/payment`, null, { "X-Order-Token": o.json.pollToken });
  assert.equal(p.status, 200);
  assert.equal(p.json.payment, null);
  assert.equal((await call("GET", `/api/orders/${o.json.order.code}/payment`, null, { "X-Order-Token": "1".repeat(64) })).status, 404);
});

test("admin answers need the admin token", async () => {
  const o = await place();
  assert.equal((await call("GET", `/api/admin/orders/${o.json.order.code}/registration`)).status, 401);
  const r = await call("GET", `/api/admin/orders/${o.json.order.code}/registration`, null, AUTH);
  assert.equal(r.json.registration.why_attend, "To learn.");
  assert.equal((await call("GET", "/api/admin/orders/ILDNOPE0000/registration", null, AUTH)).status, 404);
});

test("CSV export: admin only, injection-safe, sensitive columns only with full=1", async () => {
  const o = await place({ id_number: "CSVID777777", medical: "Asthma", food_preference: "=HYPERLINK(\"x\")", entity: "Hanoi" }, { name: "@Sum, Test", email: "csv.person@example.org" });
  assert.equal(o.status, 200, JSON.stringify(o.json));
  assert.equal((await call("GET", "/api/admin/orders/export.csv")).status, 401);
  const r = await call("GET", "/api/admin/orders/export.csv", null, AUTH);
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-type"), /^text\/csv/);
  assert.match(r.headers.get("content-disposition"), /attachment/);
  // eslint-disable-next-line no-irregular-whitespace -- Intentional BOM in CSV test data.
  const head = r.text.replace(/^﻿/, "").split("\r\n")[0];
  assert.ok(head.startsWith("order_code,stage,"));
  assert.ok(!head.includes("id_number") && !head.includes("medical"));
  assert.ok(!r.text.includes("CSVID777777") && !r.text.includes("Asthma"));
  assert.ok(r.text.includes(`"'@Sum, Test"`) || r.text.includes("'@Sum, Test"));
  assert.ok(r.text.includes(`"'=HYPERLINK(""x"")"`));
  assert.ok(!/(^|,)=HYPERLINK/m.test(r.text));
  const full = await call("GET", "/api/admin/orders/export.csv?full=1", null, AUTH);
  assert.ok(full.text.includes("CSVID777777") && full.text.includes("Asthma"));
  assert.ok(full.text.split("\r\n")[0].includes("id_number"));
  const filtered = await call("GET", "/api/admin/orders/export.csv?stage=paid", null, AUTH);
  assert.ok(!filtered.text.includes(o.json.order.code));
  assert.equal((await call("GET", "/api/admin/orders/export.csv?stage=nope", null, AUTH)).status, 400);
});

test("T-shirt size: required for Full and for each Group of 3 member, not stored for Half or Award Night", async () => {
  for (const tshirt_size of ["", "XXXL"]) {
    const bad = await place({ tshirt_size });
    assert.equal(bad.status, 400);
    assert.ok(bad.json.fields.tshirt_size, JSON.stringify(bad.json));
  }
  const stored = async (o) => (await call("GET", `/api/admin/orders/${o.json.order.code}/registration`, null, AUTH)).json.registration;
  for (const [pkg, over] of [["half", { half: SITE.halves[0].id, half_transport: "Bus." }], ["night", {}]]) {
    const none = await place({ package: pkg, tshirt_size: undefined, ...over });
    assert.equal(none.status, 200, JSON.stringify(none.json));
    const sent = await place({ package: pkg, ...over });
    assert.equal(sent.status, 200, JSON.stringify(sent.json));
    assert.equal((await stored(sent)).tshirt_size, undefined, pkg);
  }
  const member = (i, tshirt_size) => answers({ full_name: `Member ${i}`, email: `tee${n}@example.org`, phone: "0900000000", tshirt_size });
  const missing = await place({ package: "group3", members: [member(2, "L"), member(3, "")] });
  assert.equal(missing.status, 400);
  assert.ok(missing.json.fields["members.2.tshirt_size"], JSON.stringify(missing.json));
  const ok = await place({ package: "group3", tshirt_size: "S", members: [member(2, "L"), member(3, "2XL")] });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  const d = await stored(ok);
  assert.deepEqual([d.tshirt_size, ...d.members.map((m) => m.tshirt_size)], ["S", "L", "2XL"]);
  const csv = await call("GET", "/api/admin/orders/export.csv", null, AUTH);
  // eslint-disable-next-line no-irregular-whitespace -- Intentional BOM in CSV test data.
  const rows = csv.text.replace(/^﻿/, "").split("\r\n").map((r) => r.split(","));
  const col = rows[0].indexOf("tshirt_size");
  assert.deepEqual(rows.filter((r) => r[0] === ok.json.order.code).map((r) => r[col]), ["S", "L", "2XL"]);
});


test("Vietnam issue dates and VAT answers are validated for registrations and group members", async () => {
  for (const date of ["", "2999-01-01", "2020-02-30"]) {
    const r = await place({ id_issue_date: date });
    assert.equal(r.status, 400);
    assert.ok(r.json.fields.id_issue_date);
  }
  for (const vat of ["", "Maybe"]) {
    const r = await place({ vat_invoice: vat });
    assert.equal(r.status, 400);
    assert.ok(r.json.fields.vat_invoice);
  }
  const missing = await place({ vat_invoice: "Yes", vat_information: " " });
  assert.equal(missing.status, 400);
  assert.ok(missing.json.fields.vat_information);
  const member = (i) => answers({ full_name: `Member ${i}`, email: `issuedate${n}@example.org`, phone: "0900000000" });
  const bad = await place({ package: "group3", members: [member(2), { ...member(3), id_issue_date: "2999-01-01" }] });
  assert.equal(bad.status, 400);
  assert.ok(bad.json.fields["members.2.id_issue_date"]);
  const ok = await place({ vat_invoice: "Yes", vat_information: "Name, address, person@example.org" });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  const plain = await call("GET", "/api/admin/orders/export.csv", null, AUTH);
  assert.ok(!plain.text.split("\r\n")[0].includes("id_issue_date"));
  assert.ok(plain.text.includes("Name, address, person@example.org"));
  const full = await call("GET", "/api/admin/orders/export.csv?full=1", null, AUTH);
  assert.ok(full.text.split("\r\n")[0].includes("id_issue_date"));
});

const storedForm = async (o) => (await call("GET", `/api/admin/orders/${o.json.order.code}/registration`, null, AUTH)).json.registration;

test("Half Delegate: half_transport is required for a half, not asked for other packages, and one field serves both halves", async () => {
  for (const half of SITE.halves.map((h) => h.id)) {
    const missing = await place({ package: "half", half, tshirt_size: undefined });
    assert.equal(missing.status, 400, half);
    assert.equal(missing.json.fields.half_transport, "This field is required.", half);
    assert.equal((await place({ package: "half", half, tshirt_size: undefined, half_transport: "   " })).status, 400);
    const ok = await place({ package: "half", half, tshirt_size: undefined, half_transport: "  Our own bus.  " });
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    assert.equal((await storedForm(ok)).half_transport, "Our own bus.");
  }
  const long = await place({ package: "half", half: SITE.halves[0].id, tshirt_size: undefined, half_transport: "x".repeat(2500) });
  assert.equal((await storedForm(long)).half_transport.length, 2000);
  // other packages: the answer is not required, and a stale one (a person who flipped the package) is not kept
  assert.equal((await place()).status, 200);
  const full = await place({ half_transport: "left over" });
  assert.equal(full.status, 200, JSON.stringify(full.json));
  assert.equal((await storedForm(full)).half_transport, undefined);
  const night = await place({ package: "night", tshirt_size: undefined, half_transport: "left over" });
  assert.equal((await storedForm(night)).half_transport, undefined);
  // the old minimal payload (no form marker) is untouched
  const old = await call("POST", "/api/orders", { kind: "registration", customer: { name: "Legacy", email: "legacy-half@example.org" }, registration: { package: "half", half: SITE.halves[0].id, entity: "Hanoi", role: "Member" } });
  assert.equal(old.status, 200, JSON.stringify(old.json));
});

test("logistics_needs and arrival_departure are optional on every package and stored; group members carry them too", async () => {
  const o = await place({ logistics_needs: "Vegan meals, step-free access", arrival_departure: "Arriving 06:00 by train on Day 1" });
  assert.equal(o.status, 200, JSON.stringify(o.json));
  const d = await storedForm(o);
  assert.equal(d.logistics_needs, "Vegan meals, step-free access");
  assert.equal(d.arrival_departure, "Arriving 06:00 by train on Day 1");
  const empty = await place({ logistics_needs: "", arrival_departure: "" });
  assert.equal(empty.status, 200);
  assert.ok(!(await storedForm(empty)).logistics_needs);
  const member = (i) => answers({ full_name: `Member ${i}`, email: `log${n}@example.org`, phone: "0900000000", logistics_needs: "Shared", half_transport: "no" });
  const g = await place({ package: "group3", tshirt_size: "S", logistics_needs: "Shared", members: [member(2), member(3)] });
  assert.equal(g.status, 200, JSON.stringify(g.json));
  const gd = await storedForm(g);
  assert.deepEqual(gd.members.map((m) => [m.logistics_needs, m.half_transport]), [["Shared", undefined], ["Shared", undefined]]);
});

test("Vietnam form: the social link must be a Facebook profile link", async () => {
  for (const link of ["https://facebook.com/someone", "https://m.facebook.com/someone", "https://fb.me/someone", "https://www.facebook.com/profile.php?id=100"]) {
    assert.equal((await place({ social_link: link })).status, 200, link);
  }
  for (const link of ["https://instagram.com/someone", "https://facebook.com.evil.example/x", "https://facebook.com/", "my facebook"]) {
    const r = await place({ social_link: link });
    assert.equal(r.status, 400, link);
    assert.equal(r.json.fields.social_link, "Please enter your Facebook profile link", link);
  }
});
