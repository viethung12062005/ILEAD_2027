import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { createMailer } from "../src/mail.js";
import { createMemoryStorage } from "../src/storage.js";
import { createSheetsClient, metadataTokenProvider } from "../src/sheets.js";
import { SITE } from "../src/catalog.js";
import { headerLabel } from "../src/sheetHeaders.js";
import { roundOf } from "../src/trackingModel.js";
import { parseGoals, lcNames } from "../src/trackingLive.js";
import { trackingTabNames } from "../src/trackingSync.js";
import { packageTabList } from "../src/trackingTabs.js";
import { styleRequests, COLOR } from "../src/trackingStyle.js";
import { fakeSheets } from "./sheets_fake.js";
import { openDbForTest, closeTestDbs } from "./helpers.js";

/* Delegate Tracking Tool: the worker-managed tabs, against the local Sheets stand-in. Fake data only. */
SITE.roundsNowOverride = "2026-12-17T10:00:00+07:00";
const NOW = Date.parse("2026-12-17T10:00:00+07:00");
const ADMIN = "admin-token-for-tests";
const AUTH = { Authorization: `Bearer ${ADMIN}` };
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
let app, base, fake, n = 0;

before(async () => {
  fake = fakeSheets();
  const sheets = createSheetsClient({ spreadsheetId: "sheet-id-1", tokenProvider: metadataTokenProvider({ fetchImpl: fake.fetch }), fetchImpl: fake.fetch, base: "http://sheets.test" });
  app = createApp({
    env: { NODE_ENV: "test", PAYMENT_PROVIDER: "mock", PAYMENT_MODE: "manual", BANK_ACCOUNT_NO: "0000000000", BANK_ACCOUNT_NAME: "TEST ACCOUNT", ADMIN_TOKEN: ADMIN,
      ORDER_RATE_LIMIT: "1000", LOOKUP_RATE_LIMIT: "1000", ADMIN_RATE_LIMIT: "1000", UPLOAD_RATE_LIMIT: "1000", SITE_URL: "https://ilead.test" },
    db: await openDbForTest(), mailer: createMailer(), now: () => NOW, roundsNow: () => NOW, storage: createMemoryStorage(), sheets, sheetsManual: true
  });
  await new Promise((r) => app.server.listen(0, r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(async () => { app.server.close(); app.syncWorker.stop(); await closeTestDbs(); });

const call = async (method, path, body, headers = {}) => {
  const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => null) };
};
const admin = (code, action, body = {}) => call("POST", `/api/admin/orders/${code}/${action}`, body, AUTH);
const vnAnswers = (over = {}) => ({
  form: "v2", package: "full", entity: "Hanoi", date_of_birth: "2003-05-17", id_issue_date: "2020-01-01", vat_invoice: "No", gender: "Female", id_number: `0020${String(++n).padStart(8, "0")}`,
  social_link: "https://facebook.com/someone", function: "iGV", role: "Team Member", expected_role: "Team Leader", tshirt_size: "M",
  why_attend: "To learn.", contribution: "Plan.", agenda_expectation: "Good.", tribe_expectation: "Meet.", food_preference: "None", medical: "N/A",
  room_arrangement: "No preference", emergency_contact: "A Parent - 0900000000 - Mother", night_expectation: "Fun.", consent: true, ack_english: true, ...over
});
const placeVn = async (name, over = {}) => {
  const r = await call("POST", "/api/orders", { kind: "registration", customer: { name, email: `track${n + 1}@example.org`, phone: "0900000000" }, registration: vnAnswers(over) });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return { code: r.json.order.code, token: r.json.pollToken };
};
const person = (name, entity, extra = {}) => {
  const i = ++n;
  return { full_name: name, email: `trackm${i}@example.org`, phone: "0900000000", date_of_birth: "2003-05-17", id_issue_date: "2020-01-01", vat_invoice: "No", gender: "Female", id_number: `0030${String(i).padStart(8, "0")}`,
    social_link: "https://facebook.com/someone", entity, function: "iGV", role: "Team Member", expected_role: "Team Leader", tshirt_size: "M", why_attend: "To learn.", contribution: "Plan.",
    agenda_expectation: "Good.", tribe_expectation: "People.", food_preference: "None", medical: "N/A", room_arrangement: "No preference", emergency_contact: "A Parent - 0900000000 - Mother", night_expectation: "Fun.", ...extra };
};
const placeGroup = async () => {
  const people = [person("Combo Lead", "Hanoi"), person("Combo Second", "NEU"), person("Combo Third", "FHN", { food_preference: "Halal", medical: "Asthma" })];
  const { full_name, email, phone, ...lead } = people[0];
  const r = await call("POST", "/api/orders", { kind: "registration", customer: { name: full_name, email, phone }, registration: { form: "v2", package: "group3", consent: true, ack_english: true, ...lead, members: people.slice(1) } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return { code: r.json.order.code };
};
const placeIdg = async (name) => {
  const r = await call("POST", "/api/orders", { kind: "registration", paymentMethod: "bank", customer: { name: "ignored", email: `trackidg${++n}@example.org`, phone: "+49 170 0000000" }, registration: {
    form: "v2", package: "idg", first_name: name, surname: "Meyer", date_of_birth: "2001-04-02", gender: "Female", social_link: "https://facebook.com/anna",
    aiesec_country: "Germany", citizenship: "German", lc_oe_ig: "Berlin", function: "iGV", role: "Team Leader", commission: "iGT", tshirt_size: "M", join_fully: "yes", transport_support: "N/A",
    why_attend: "To learn.", contribution: "Plan.", agenda_expectation: "Good sessions.", needs_visa: "Yes", needs_invitation_letter: "No", visa_apply_place: "Berlin", organizing_expectation: "Smooth.",
    food_preference: "Vegetarian", medical: "N/A", room_arrangement: "I don't have any preference", tribe_expectation: "Fun.", accompany_preference: "Anyone",
    emergency_contact: "A Parent - +49 000 000 - Mother", arrive_date: "2027-01-26", arrive_time: "14:30", leave_date: "2027-01-31", leave_time: "20:00", night_expectation: "Fun.", consent: true, ack_english: true } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return { code: r.json.order.code, token: r.json.pollToken };
};

/* Values of a tab as rows with trailing empty cells dropped, and as objects keyed by the header. */
const tab = (name) => (fake.tabs.get(name) || []).map((r) => { const x = [...r]; while (x.length && x[x.length - 1] === "") x.pop(); return x; }).filter((r) => r.length);
const table = (name) => { const [h, ...rows] = tab(name); return h ? rows.map((r) => Object.fromEntries(h.map((k, i) => [k, r[i] ?? ""]))) : []; };
const liveRow = (label) => {
  const rows = tab("0. Live Update");
  const h = rows.find((r) => r[0] === "LC");
  const r = rows.find((x) => x[0] === label);
  return Object.fromEntries(h.map((k, i) => [k, r[i]]));
};
const ids = {};

test("roundOf assigns by package and day; parseGoals reads only whole numbers", () => {
  assert.equal(roundOf(Date.parse("2026-12-20T10:00:00+07:00"), "full"), "round1");
  assert.equal(roundOf(Date.parse("2026-12-26T10:00:00+07:00"), "full"), "round2");
  assert.equal(roundOf(Date.parse("2027-01-02T10:00:00+07:00"), "full"), "round3");
  assert.equal(roundOf(Date.parse("2027-01-09T10:00:00+07:00"), "full"), "extra");
  assert.equal(roundOf(Date.parse("2026-12-12T10:00:00+07:00"), "early"), "earlybird");
  assert.equal(roundOf(Date.parse("2026-12-12T10:00:00+07:00"), "ocip"), "earlybird");
  assert.equal(roundOf(Date.parse("2026-12-19T10:00:00+07:00"), "group3"), "round1");
  assert.equal(roundOf(Date.parse("2026-12-19T10:00:00+07:00"), "idg"), "idg");
  const g = parseGoals([["Hanoi", "40"], ["FHN", ""], ["NEU", "abc"], ["HCMC", "1,200"], ["", "5"]]);
  assert.deepEqual([...g], [["Hanoi", 40], ["HCMC", 1200]]);
});

test("the first sync creates every tracking tab and leaves a tab it does not know alone", async () => {
  fake.addTab("Notes");
  fake.tabs.set("Notes", [["OC private note"], ["do not touch"]]);
  ids.a = await placeVn("=Evil Delegate", { food_preference: "Vegan", medical: "Peanut allergy", vat_invoice: "Yes", vat_information: "Company X, tax code 0123456789, 1 Test Street" });
  ids.b = await placeVn("Unpaid Passed", { entity: "Danang", package: "full-south" });
  ids.c = await placeVn("Still In Review", { entity: "HCMC", package: "full-south" });
  ids.d = await placeVn("Rejected Person", { entity: "NEU" });
  ids.g = await placeGroup();
  ids.i = await placeIdg("Anna");
  for (const k of ["a", "b", "g", "i"]) assert.equal((await admin(ids[k].code, "approve")).status, 200);
  assert.equal((await admin(ids.d.code, "reject", { reason: "Incomplete answers", by: "Grader One" })).status, 200);
  assert.equal((await admin(ids.a.code, "confirm", { reference: "r1", by: "Finance One" })).status, 200);
  assert.equal((await admin(ids.i.code, "confirm", { reference: "r2", by: "Finance One" })).status, 200);
  assert.equal((await admin(ids.g.code, "members/2/confirm", { reference: "m2", by: "Finance Two" })).status, 200);
  assert.equal(await app.syncWorker.runOnce(), "synced");
  for (const name of trackingTabNames()) assert.ok(fake.tabs.has(name), `tab ${name} exists`);
  assert.deepEqual(trackingTabNames().slice(2, 8), ["Early Bird", "Round 1", "IDG Orders", "Round 2", "Round 3", "Extra Round"], "round tabs follow the round names");
  assert.deepEqual(fake.tabs.get("Notes"), [["OC private note"], ["do not touch"]]);
  assert.ok(fake.requests.every((r) => !JSON.stringify(r).includes("Notes")));
});

test("Goals is created once with the LC names and empty goals; the worker never overwrites a goal", async () => {
  const goals = fake.tabs.get("Goals");
  assert.deepEqual(goals[0], ["LC", "Goal"]);
  assert.deepEqual(goals.slice(1).map((r) => r[0]), [...lcNames(), "IDG"]);
  assert.ok(goals.slice(1).every((r) => r[1] === ""), "empty goals");
  fake.tabs.set("Goals", goals.map((r) => (r[0] === "Hanoi" ? ["Hanoi", 10] : r[0] === "IDG" ? ["IDG", "5"] : [...r])));
  const before = JSON.stringify(fake.tabs.get("Goals"));
  assert.equal((await call("POST", "/api/admin/sync/resync", {}, AUTH)).json.result, "synced");
  assert.equal(JSON.stringify(fake.tabs.get("Goals")), before, "goal cells are untouched");
  assert.equal(liveRow("Hanoi").Goal, 10);
  assert.equal(liveRow("FHN").Goal, "-", "no goal: a dash, not a percentage");
  assert.equal(liveRow("FHN")["GvA % (SU)"], "-");
  assert.equal(liveRow("Total").Goal, 15, "total goal is the sum of the goals set");
});

test("Live Update counts people per LC and round; a paid Combo 3 member is official alone", async () => {
  const rows = tab("0. Live Update");
  const days = Math.ceil((Date.parse(SITE.event.startsAt) - NOW) / 86400000);
  assert.equal(rows[0][0], `ILEAD 2027: ${days} days to the conference`);
  assert.equal(rows[1][0], "Last update (Vietnam time): 2026-12-17 10:00");
  /* Hanoi: A (paid) and the group lead (passed, unpaid). NEU: member 2 (paid) and D (rejected). Danang: B (passed, unpaid). FHN: member 3 (unpaid). */
  const hanoi = liveRow("Hanoi");
  assert.equal(hanoi["SU total"], 2);
  assert.equal(hanoi["SU Round 1"], 2);
  assert.equal(hanoi["QSU total"], 2);
  assert.equal(hanoi["Official total"], 1);
  assert.equal(hanoi["GvA % (Official)"], 0.1);
  assert.equal(hanoi["GvA % (SU)"], 0.2);
  const neu = liveRow("NEU");
  assert.equal(neu["SU total"], 2);
  assert.equal(neu["QSU total"], 1, "the rejected delegate is not passed");
  assert.equal(neu["Official total"], 1, "member 2 paid alone");
  const danang = liveRow("Danang");
  assert.equal([danang["SU total"], danang["QSU total"], danang["Official total"]].join(), "1,1,0");
  assert.equal(liveRow("HCMC")["SU total"], 1);
  assert.equal(liveRow("HCMC")["QSU total"], 0);
  const idg = liveRow("IDG");
  assert.equal([idg["SU total"], idg["QSU total"], idg["Official total"], idg["SU IDG window"]].join(), "1,1,1,1");
  const total = liveRow("Total");
  assert.equal([total["SU total"], total["QSU total"], total["Official total"]].join(), "8,6,3");
  assert.ok(total["Revenue confirmed (VND)"] > 0 && total["Revenue confirmed (VND)"] === total["Revenue Round 1"] + total["Revenue IDG window"], "revenue comes from the stored amounts, per round");
  assert.equal(hanoi["Revenue confirmed (VND)"], hanoi["Revenue Round 1"]);
  const byRound = rows.slice(rows.findIndex((r) => r[0] === "Round"));
  assert.deepEqual(byRound[0], ["Round", "SU", "QSU", "Official", "Revenue confirmed (VND)"]);
  assert.deepEqual(byRound.slice(1, 1 + SITE.rounds.length).map((r) => r[0]), [...SITE.rounds.map((r) => r.name)]);
  assert.equal(byRound.find((r) => r[0] === "Round 1")[1], 7);
});

test("Official Delegates: passed and paid, a paid Combo 3 member counts individually", async () => {
  const rows = table("Official Delegates");
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map((r) => r.Name).sort(), ["'=Evil Delegate", "Anna Meyer", "Combo Second"]);
  const second = rows.find((r) => r.Name === "Combo Second");
  assert.equal(second.Member, 2);
  assert.equal(second["LC / Nation"], "NEU");
  assert.equal(typeof second["Paid (VND)"], "number");
  assert.equal(rows.find((r) => r.Name === "Anna Meyer")["Delegate type"], "IDG");
  assert.ok(rows.every((r) => r["Joined OD group"] === "No"), "nobody is ticked yet");
  assert.equal(rows.find((r) => r.Name === "Anna Meyer")["LC / Nation"], "Germany");
});

test("Fee Submission has one row per paying person with status, VAT and who confirmed", async () => {
  const rows = table("Fee Submission");
  assert.deepEqual(rows.map((r) => r.Name).sort(), ["'=Evil Delegate", "Anna Meyer", "Combo Lead", "Combo Second", "Combo Third", "Unpaid Passed"]);
  const a = rows.find((r) => r.Name === "'=Evil Delegate");
  assert.equal(a.Status, "Paid");
  assert.equal(a["VAT requested"], "Yes");
  assert.equal(a["Confirmed by"], "Finance One");
  assert.equal(a["Confirmed at (Vietnam time)"], "2026-12-17 10:00");
  assert.ok(a["Transfer content"].includes("ILEAD 2027"), "the stored transfer content");
  assert.equal(rows.find((r) => r.Name === "Combo Second")["Confirmed by"], "Finance Two");
  assert.equal(rows.find((r) => r.Name === "Combo Third").Status, "Unpaid");
  assert.equal(rows.find((r) => r.Name === "Unpaid Passed")["VAT requested"], "No");
  assert.ok(rows.every((r) => typeof r["Amount (VND)"] === "number" && r["Amount (VND)"] > 0));
  assert.equal(new Set(rows.filter((r) => r["Registration code"] === ids.g.code).map((r) => r["Transfer content"])).size, 3, "each Combo 3 member has their own transfer content");
});

test("Group Pass shows members, LCs, result and the paid count of 3", async () => {
  const rows = table("Group Pass");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].Members, "Combo Lead; Combo Second; Combo Third");
  assert.equal(rows[0].LCs, "Hanoi, NEU, FHN");
  assert.equal(rows[0].Result, "Pass");
  assert.equal(rows[0].Paid, "1 of 3");
});

test("one tab per package, north and south together, with result and paid", async () => {
  assert.deepEqual(trackingTabNames().slice(-7), ["Individual Package (Full Delegate)", "Half Delegate", "Early Bird (package)",
    "OCIP Discount Package", "Combo 3", "Award Night", "International delegate"]);
  const full = table("Individual Package (Full Delegate)");
  assert.deepEqual(Object.keys(full[0]), ["Registration code", "Name", "LCs / Nation", "Round", "Result", "Paid"]);
  assert.equal(full.length, 4);
  const by = (name) => full.find((r) => r.Name === name);
  assert.deepEqual([by("'=Evil Delegate").Result, by("'=Evil Delegate").Paid], ["Pass", "Yes"]);
  assert.deepEqual([by("Unpaid Passed").Result, by("Unpaid Passed").Paid, by("Unpaid Passed")["LCs / Nation"]], ["Pass", "No", "Danang"]);
  assert.deepEqual([by("Still In Review").Result, by("Rejected Person").Result, by("Rejected Person").Round], ["In review", "Fail", "Round 1"]);
  const combo = table("Combo 3");
  assert.deepEqual(Object.keys(combo[0]), ["Group code", "Registration code", "Names", "LCs / Nation", "Round", "Result", "Paid"]);
  assert.equal(combo.length, 1);
  assert.match(combo[0]["Group code"], /^GRP/);
  assert.deepEqual([combo[0].Names, combo[0]["LCs / Nation"], combo[0].Paid], ["Combo Lead; Combo Second; Combo Third", "Hanoi, NEU, FHN", "1 of 3"]);
  assert.equal(table("International delegate")[0]["LCs / Nation"], "Germany");
  assert.deepEqual(tab("Early Bird (package)"), [["Registration code", "Name", "LCs / Nation", "Round", "Result", "Paid"]]);
  const rows = fake.tabs.get("Individual Package (Full Delegate)");
  const bad = rows.findIndex((r) => r[4] === "Fail");
  assert.deepEqual(fake.formats.get(fake.ids.get("Individual Package (Full Delegate)")).get(`${bad},4`).backgroundColor, COLOR.coral);
});

test("package tab names are valid, unique, and cover ids that are no longer configured", () => {
  const packages = [{ id: "a", name: "Pass: day/night [x]", delegateType: "vn" }, { id: "a-south", base: "a", name: "Pass: day/night [x]", delegateType: "vn" },
    { id: "v", name: "Delegate", delegateType: "vn" }, { id: "i", name: "delegate", delegateType: "idg" },
    { id: "l1", name: "L".repeat(150), delegateType: "vn" }, { id: "l2", name: "L".repeat(150), delegateType: "vn" }];
  const names = packageTabList(["gone", "a-south", null, "gone"], ["pass day night x"], packages).map((t) => t.name);
  assert.deepEqual(names.slice(0, 3), ["Pass day night x (package)", "Delegate (Vietnam)", "delegate (IDG)"]);
  assert.equal(names.length, 6);
  assert.equal(names[5], "gone");
  assert.ok(names.every((t) => t.length <= 100 && !/[[\]*?:/\\]/.test(t)));
  assert.equal(new Set(names.map((t) => t.toLowerCase())).size, names.length);
});

test("Form Grading and Form Grading IDG show the admin status, reason and decider", async () => {
  const vn = table("Form Grading");
  const by = (name) => vn.find((r) => r.Name === name);
  assert.equal(by("Rejected Person").Status, "Fail");
  assert.equal(by("Rejected Person").Reason, "Incomplete answers");
  assert.equal(by("Rejected Person")["Decided by"], "Grader One");
  assert.equal(by("Rejected Person")["Decided at (Vietnam time)"], "2026-12-17 10:00");
  assert.equal(by("Still In Review").Status, "In review");
  assert.ok(vn.every((r) => typeof r.PIC === "string" && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(r["Grade by (Vietnam time)"])), "who grades it and until when");
  assert.ok("PIC" in table("Form Grading IDG")[0]);
  assert.equal(by("Unpaid Passed").Status, "Pass");
  assert.equal(vn.find((r) => r["Registration code"] === ids.g.code).Package, "Combo 3");
  assert.equal(vn.length, 5, "one row per registration, a Combo 3 is one review");
  const contact = ["Email", "Phone", "Date of birth", "Facebook link", "Emergency contact", "T-shirt size"];
  assert.deepEqual(Object.keys(vn[0]).slice(10, 16), contact);
  const single = by("Still In Review");
  assert.match(single.Email, /^track\d+@example\.org$/);
  assert.deepEqual(contact.slice(1).map((k) => single[k]), ["0900000000", "2003-05-17", "https://facebook.com/someone", "A Parent - 0900000000 - Mother", "M"]);
  const combo = vn.find((r) => r["Registration code"] === ids.g.code);
  assert.equal(combo.Name, "1. Combo Lead\n2. Combo Second\n3. Combo Third");
  assert.match(combo.Email, /^1\. trackm\d+@example\.org\n2\. trackm\d+@example\.org\n3\. trackm\d+@example\.org$/);
  assert.equal(combo.Phone, "1. 0900000000\n2. 0900000000\n3. 0900000000", "leading zeros stay");
  assert.equal(combo["Date of birth"], "1. 2003-05-17\n2. 2003-05-17\n3. 2003-05-17");
  assert.equal(combo["T-shirt size"], "1. M\n2. M\n3. M");
  assert.deepEqual(Object.keys(vn[0]).slice(0, 10), ["No", "Round", "Status", "Reason", "Decided by", "Decided at (Vietnam time)", "Registration code", "Name", "LC / OE", "Package"]);
  assert.ok(Object.keys(vn[0]).includes(headerLabel("vn", "why_attend")));
  const idg = table("Form Grading IDG");
  assert.equal(idg.length, 1);
  assert.equal(idg[0].Status, "Pass");
  assert.equal(idg[0].Nation, "Germany");
  assert.equal(idg[0]["Social link"], "https://facebook.com/anna");
  assert.equal(idg[0]["Date of birth"], "2001-04-02");
  assert.equal(idg[0].Phone, "'+49 170 0000000", "a leading + is shown as text");
  assert.ok(Object.keys(idg[0]).includes(headerLabel("idg", "discount_apply")));
});

test("Special Meals lists passed and official delegates with a preference or condition worth acting on", async () => {
  const rows = table("Special Meals");
  assert.deepEqual(rows.map((r) => r.Name).sort(), ["'=Evil Delegate", "Anna Meyer", "Combo Third"]);
  assert.equal(rows.find((r) => r.Name === "Combo Third")["Medical conditions"], "Asthma");
  assert.equal(rows.find((r) => r.Name === "Combo Third").Delegate, "Passed, unpaid");
  assert.equal(rows.find((r) => r.Name === "Anna Meyer")["Food preference"], "Vegetarian");
  assert.ok(!rows.some((r) => r.Name === "Still In Review"), "in review is not passed");
});

test("one tab per round holds that round's registrations with the questions of the form as headers, in form order, and the file links", async () => {
  const r1 = table("Round 1");
  const head = Object.keys(r1[0]);
  assert.ok(head.includes(headerLabel("vn", "why_attend")) && head.includes(headerLabel("vn", "night_expectation")));
  assert.ok(head.indexOf(headerLabel("vn", "why_attend")) < head.indexOf(headerLabel("vn", "night_suggestion")), "form order");
  assert.deepEqual(head.slice(-4), ["File: ID card, front", "File: ID card, back", "File: Portrait", "File: HR Approval letter"]);
  assert.equal(r1.length, 7, "the Vietnam registrations of the round, a Combo 3 member on each row");
  assert.equal(table("Early Bird").length, 0);
  assert.equal(table("Round 2").length, 0);
  const idg = table("IDG Orders");
  assert.equal(idg.length, 1);
  assert.ok(Object.keys(idg[0]).includes("Country of citizenship") && Object.keys(idg[0]).includes("File: Passport"));
  assert.ok(!Object.keys(idg[0]).includes("National ID number"));
  assert.ok(Object.keys(idg[0]).includes("File: HR Approval letter") && !Object.keys(idg[0]).includes("File: Newbie letter"), "one column for the letter");
  /* The platform is always Facebook now (the form asks for a Facebook profile link only). */
  for (const name of ["IDG Orders", "IDG Registration"]) assert.equal(table(name)[0][headerLabel("idg", "social_platform")], "Facebook", name);
  /* A stored file shows as a stable admin link, never a signed URL. */
  const up = await fetch(`${base}/api/orders/${ids.b.code}/files/id_front`, { method: "POST", headers: { "Content-Type": "image/jpeg", "X-Order-Token": ids.b.token }, body: JPEG });
  assert.equal(up.status, 200);
  assert.equal(await app.syncWorker.resync(), "synced");
  const row = table("Round 1").find((r) => r["Full name"] === "Unpaid Passed");
  assert.equal(row["File: ID card, front"], `https://ilead.test/api/admin/orders/${ids.b.code}/files`);
  assert.equal(row["File: ID card, back"], "");
});

test("the existing two tabs still work and every write is RAW", async () => {
  assert.ok(fake.tabs.has("Vietnam Registration") && fake.tabs.has("IDG Registration"));
  assert.equal(table("Vietnam Registration").length, 7);
  const writes = fake.calls.filter((c) => c.url.endsWith("/values:batchUpdate"));
  assert.ok(writes.length > 0 && writes.every((c) => c.body.valueInputOption === "RAW"));
  const cells = writes.flatMap((c) => c.body.data.flatMap((d) => d.values.flat()));
  assert.ok(!cells.some((v) => typeof v === "string" && /^[=+@]/.test(v)), "no cell can be read as a formula");
  assert.ok(cells.includes("'=Evil Delegate"));
});

test("styling is applied again without stacking rules or charts, and uses the brand colours", async () => {
  const liveId = fake.ids.get("0. Live Update");
  const state = () => JSON.stringify([[...fake.rules], [...fake.charts], [...fake.formats].map(([k, v]) => [k, v.size])]);
  assert.equal(fake.charts.get(liveId).length, 6, "the four charts of the reference plus our two");
  const first = state();
  assert.equal(await app.syncWorker.resync(), "synced");
  assert.equal(await app.syncWorker.resync(), "synced");
  assert.equal(state(), first, "same rules and charts after more syncs");
  const json = JSON.stringify(fake.requests);
  for (const c of ["night", "ivory", "ocean", "gold", "coral", "teal"]) assert.ok(json.includes(JSON.stringify(COLOR[c])), `colour ${c}`);
  assert.ok(json.includes("#,##0") && json.includes("frozenRowCount"));
  const feeId = fake.ids.get("Fee Submission");
  assert.ok(!json.includes("ConditionalFormatRule"), "no conditional-format rule is added or deleted");
  const fee = fake.tabs.get("Fee Submission");
  const unpaid = fee.findIndex((r) => r[7] === "Unpaid" || r[7] === "Overdue");
  assert.ok(unpaid > 0);
  assert.deepEqual(fake.formats.get(feeId).get(`${unpaid},7`).backgroundColor, COLOR.coral, "attention word coloured");
  assert.deepEqual(fake.formats.get(feeId).get("1,0").backgroundColor, COLOR.band, "banding");
  assert.ok(!json.includes("Evil"), "no user data in a formatting request");
  /* A full rewrite is a handful of calls. */
  const mark = fake.calls.length;
  await app.syncWorker.resync();
  assert.ok(fake.calls.length - mark <= 14, `calls per full rewrite: ${fake.calls.length - mark}`);
});

test("Live Update has the reference's sections, charts and Performance column, and no chart covers a table", async () => {
  const sheetId = fake.ids.get("0. Live Update");
  const mark = fake.requests.length;
  assert.equal(await app.syncWorker.resync(), "synced");
  const reqs = fake.requests.slice(mark);
  const rows = fake.tabs.get("0. Live Update");
  assert.ok(!reqs.some((r) => r.addChart || r.deleteEmbeddedObject), "existing charts are updated in place");
  assert.equal(reqs.filter((r) => r.updateChartSpec).length, 6);
  const charts = fake.charts.get(sheetId);
  assert.equal(charts.length, 6);
  assert.equal(charts.filter((c) => c.spec.pieChart).length, 2);
  assert.equal(charts.filter((c) => c.spec.basicChart?.stackedType === "STACKED").length, 1);
  const lastRow = rows.reduce((n, r, i) => (r.some((v) => v !== "") ? i : n), 0);
  for (const c of charts) assert.ok(c.position.overlayPosition.anchorCell.rowIndex > lastRow, `${c.spec.title} is below every table`);
  assert.equal(new Set(charts.map((c) => JSON.stringify(c.position.overlayPosition.anchorCell))).size, 6);

  const merges = reqs.filter((r) => r.mergeCells?.range.sheetId === sheetId);
  assert.ok(merges.some((r) => r.mergeCells.range.startRowIndex === 0), "banner");
  assert.ok(merges.filter((r) => r.mergeCells.range.startRowIndex === 4).length >= 5, "group header bands");
  assert.ok(reqs.findIndex((r) => r.unmergeCells) >= 0 && reqs.findIndex((r) => r.unmergeCells) < reqs.findIndex((r) => r.mergeCells), "unmerged before merging again");
  assert.ok(reqs.some((r) => r.updateBorders));
  assert.deepEqual(rows[4].filter(Boolean), ["Local committee", "Goal", "SUs", "QSUs (registered and passed)", "Official (passed and paid)", "GvA", "Performance", "Revenue confirmed"]);

  const hanoi = liveRow("Hanoi");
  assert.equal(hanoi.Performance, "█░░░░░░░░░ 10%");
  assert.equal(hanoi["Gap (Official - Goal)"], -9);
  assert.equal(liveRow("FHN").Performance, "-");
  const demo = rows.slice(rows.findIndex((r) => r[0] === "Delegates demographic (official, by role)") + 1);
  const h = demo[0];
  const total = demo.find((r) => r[0] === "Total");
  assert.equal(total[h.indexOf("Total")], 2, "official Vietnam delegates; IDG is not in the demographic");
  assert.equal(total[h.indexOf("Team Member")], 2);
  const gapCol = rows[5].indexOf("Gap (Official - Goal)");
  const hanoiRow = rows.findIndex((r) => r[0] === "Hanoi");
  assert.deepEqual(fake.formats.get(sheetId).get(`${hanoiRow},${gapCol}`).backgroundColor, COLOR.coral, "a negative gap is coloured");
});

test("what an organiser adds survives two syncs: a chart, a rule, a side note, a merge, formatting and a moved chart of ours", async () => {
  const liveId = fake.ids.get("0. Live Update");
  const goalsId = fake.ids.get("Goals");
  const rows = fake.tabs.get("0. Live Update");
  const side = Math.max(...rows.map((r) => r.length)) + 2;
  Object.assign(fake.grids.get(liveId), { columnCount: side + 5 });
  const theirs = { chartId: 42, spec: { title: "OC chart" }, position: { overlayPosition: { anchorCell: { sheetId: liveId, rowIndex: 1, columnIndex: side } } } };
  const rule = { ranges: [{ sheetId: liveId, startRowIndex: 0, endRowIndex: 3, startColumnIndex: 0, endColumnIndex: 2 }], booleanRule: {} };
  const mine = fake.charts.get(liveId)[0];
  const moved = { overlayPosition: { anchorCell: { sheetId: liveId, rowIndex: 2, columnIndex: side }, widthPixels: 100, heightPixels: 100 } };
  mine.position = moved;
  fake.charts.get(liveId).push(structuredClone(theirs));
  fake.charts.get(goalsId).push({ ...structuredClone(theirs), chartId: 43 });
  fake.rules.get(liveId).push(rule);
  fake.rules.get(goalsId).push(rule);
  const sideMerge = { r0: 4, r1: 8, c0: side, c1: side + 2 };
  fake.merges.get(liveId).push(sideMerge);
  const note = (name, r, c, v) => { const t = fake.tabs.get(name); while (t.length <= r) t.push([]); while (t[r].length < c) t[r].push(""); t[r][c] = v; };
  note("0. Live Update", 0, side, "side note");
  note("0. Live Update", 200, side, "far below");
  note("Goals", 1, 4, "goals note");
  const green = { backgroundColor: { green: 1 } };
  fake.formats.get(liveId).set(`9,${side}`, green);
  fake.formats.get(goalsId).set("1,0", green);
  fake.formats.get(liveId).set("150,0", green); // a colour left by an earlier, longer layout
  const mark = fake.requests.length;
  for (let i = 0; i < 2; i++) assert.equal(await app.syncWorker.resync(), "synced");
  const charts = fake.charts.get(liveId);
  assert.equal(charts.length, 7);
  assert.deepEqual(charts.find((c) => c.chartId === 42), theirs);
  assert.deepEqual(charts.find((c) => c.chartId === mine.chartId).position, moved, "our chart stays where a human put it");
  assert.ok(fake.charts.get(goalsId).some((c) => c.chartId === 43));
  assert.deepEqual(fake.rules.get(liveId), [rule]);
  assert.deepEqual(fake.rules.get(goalsId), [rule]);
  assert.equal(fake.tabs.get("0. Live Update")[0][side], "side note");
  assert.equal(fake.tabs.get("0. Live Update")[200][side], "far below");
  assert.equal(fake.tabs.get("Goals")[1][4], "goals note");
  assert.ok(fake.merges.get(liveId).some((m) => JSON.stringify(m) === JSON.stringify(sideMerge)), "side merge kept");
  assert.deepEqual(fake.formats.get(liveId).get(`9,${side}`), green);
  assert.deepEqual(fake.formats.get(goalsId).get("1,0"), green);
  assert.equal(fake.formats.get(liveId).get("150,0"), undefined, "stale colour in our columns is cleared");
  const onGoals = fake.requests.slice(mark).filter((r) => JSON.stringify(r).includes(`"sheetId":${goalsId},`));
  assert.deepEqual(onGoals, [], "an existing Goals tab is not formatted");

  /* A chart of ours that somebody deleted comes back; one moved to another tab is updated there, not added twice. */
  const [gone, away] = fake.charts.get(liveId).filter((c) => c.chartId !== 42);
  fake.charts.set(liveId, fake.charts.get(liveId).filter((c) => c !== gone && c !== away));
  fake.charts.get(goalsId).push(away);
  assert.equal(await app.syncWorker.resync(), "synced");
  const all = [...fake.charts.values()].flat().map((c) => c.chartId);
  assert.equal(all.filter((id) => id === gone.chartId).length, 1);
  assert.equal(all.filter((id) => id === away.chartId).length, 1);
});

test("tabs are grown to fit before the write and never shrunk; other tabs keep their size", async () => {
  const grid = (name) => fake.grids.get(fake.ids.get(name));
  const wide = Math.max(...fake.tabs.get("Round 1").map((r) => r.length));
  assert.ok(wide > 26 && grid("Round 1").columnCount >= wide, "a round tab is wider than a new tab");
  Object.assign(grid("Fee Submission"), { rowCount: 3, columnCount: 3 });
  Object.assign(grid("Goals"), { rowCount: 3 });
  Object.assign(grid("0. Live Update"), { rowCount: 10, columnCount: 4, frozenRowCount: 1, frozenColumnCount: 0 });
  Object.assign(grid("Official Delegates"), { rowCount: 5000, columnCount: 60 });
  Object.assign(grid("Notes"), { rowCount: 2, columnCount: 2 });
  assert.equal(await app.syncWorker.resync(), "synced");
  assert.ok(grid("Fee Submission").rowCount >= 7 && grid("Fee Submission").columnCount >= 10);
  assert.ok(grid("0. Live Update").columnCount > 26);
  assert.deepEqual([grid("Official Delegates").rowCount, grid("Official Delegates").columnCount], [5000, 60]);
  assert.deepEqual([grid("Notes").rowCount, grid("Notes").columnCount], [2, 2]);
});

test("the stand-in refuses what the real API refuses", async () => {
  const local = fakeSheets();
  local.addTab("T");
  const client = createSheetsClient({ spreadsheetId: "sheet-id-1", tokenProvider: metadataTokenProvider({ fetchImpl: local.fetch }), fetchImpl: local.fetch, base: "http://sheets.test" });
  const wide = [Array.from({ length: 30 }, () => "x")];
  await assert.rejects(client.replaceTab("T", wide), /sheets_http_400/, "no ensureTabs, so no grid to grow");
  const id = (await client.ensureTabs(["T"])).get("T").sheetId;
  await client.replaceTab("T", wide);
  const range = (r1, c1) => ({ sheetId: id, startRowIndex: 0, endRowIndex: r1, startColumnIndex: 0, endColumnIndex: c1 });
  await client.batchUpdate([{ updateSheetProperties: { properties: { sheetId: id, gridProperties: { frozenColumnCount: 1 } } } }]);
  await assert.rejects(client.batchUpdate([{ mergeCells: { range: range(1, 3) } }]), /sheets_http_400/, "merge across the frozen edge");
  await assert.rejects(client.batchUpdate([{ repeatCell: { range: range(1001, 1), cell: {} } }]), /sheets_http_400/);
  await assert.rejects(client.batchUpdate([{ addChart: { chart: { position: { overlayPosition: { anchorCell: { sheetId: id, rowIndex: 1000, columnIndex: 0 } } } } } }]), /sheets_http_400/);
});

test("a package tab whose rows all disappear is rewritten empty; an unconfigured package id gets a tab", async () => {
  const one = table("International delegate")[0]["Registration code"];
  await app.db.query("UPDATE registrations SET package_id = 'retired' WHERE code = $1", [one]);
  try {
    assert.equal(await app.syncWorker.resync(), "synced");
    assert.equal(tab("International delegate").length, 1, "header only");
    assert.equal(table("retired")[0]["Registration code"], one);
  } finally {
    await app.db.query("UPDATE registrations SET package_id = 'idg' WHERE code = $1", [one]);
  }
});

test("the merch tabs count pieces sold alone and in combos, list every order, and show who has not sent a proof", async () => {
  const buy = async (name, items) => {
    const r = await call("POST", "/api/merch/orders", { customer: { name, email: `shop${++n}@example.org`, phone: "0900000000", lc: "Hanoi" }, items });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    return { code: r.json.order.code, token: r.json.pollToken };
  };
  assert.equal(await app.syncWorker.resync(), "synced");
  const made = await call("POST", "/api/admin/merch-combos", { name: "Jersey set", price: 220000, items: [{ id: "jersey", qty: 1 }, { id: "badge", qty: 2 }], slots: 10 }, AUTH), id = made.json.combo.id;
  assert.equal((await call("POST", `/api/admin/merch-combos/${id}/on`, {}, AUTH)).status, 200);
  const paid = await buy("=Paid Buyer", [{ id: "jersey", size: "XL", qty: 2 }, { id: "badge", qty: 1 }, { id, qty: 1, sizes: ["2XL"] }]);
  const waiting = await buy("Waiting Buyer", [{ id: "jersey", size: "2XL", qty: 1 }]);
  const gone = await buy("Cancelled Buyer", [{ id: "badge", qty: 5 }, { id, qty: 1, sizes: ["S"] }]);
  assert.equal((await call("POST", `/api/admin/merch-orders/${paid.code}/confirm`, {}, AUTH)).status, 200);
  assert.equal((await call("POST", `/api/admin/merch-orders/${gone.code}/cancel`, {}, AUTH)).status, 200);
  assert.equal(await app.syncWorker.runOnce(), "synced", "a merch change alone starts a sync");

  const rows = tab("Merch Tracking"), at = (a) => rows.find((r) => r[0] === a), from = rows.findIndex((r) => r[0] === "Jersey");
  const money = (sheet) => { const i = sheet.findIndex((r) => r[0] === "Payment"); return sheet.slice(i + 1, i + 5); };
  assert.deepEqual(money(rows), [["Paid (money received)", 1, 413000, 225000, 0, 638000], ["Proof to check", 0, 0, 0, 0, 0], ["No proof yet", 1, 204000, 0, 0, 204000], ["Total if everyone pays", 2, 617000, 225000, 0, 842000]]);
  assert.deepEqual(rows.slice(from, from + 6), [["Jersey", "All sizes", 3, 1, 4, 3, 1], ["", "S", 0, 0, 0, 0, 0], ["", "M", 0, 0, 0, 0, 0], ["", "L", 0, 0, 0, 0, 0], ["", "XL", 2, 0, 2, 2, 0], ["", "2XL", 1, 1, 2, 1, 1]]);
  assert.deepEqual(at("Badge").slice(2), [1, 2, 3, 3, 0]);
  assert.deepEqual(at("Wristband").slice(2), [0, 0, 0, 0, 0], "a product nobody ordered still has its row");
  assert.deepEqual(at("Total").slice(2), [4, 3, 7, 6, 1]);
  assert.deepEqual(at("Jersey set"), ["Jersey set", 220000, 10, 9, 1, 1, 0, "1 × Jersey, 2 × Badge"]);
  const list = rows.slice(rows.findIndex((r) => r[0] === "Name") + 1);
  assert.deepEqual(list.map((r) => [r[0], r[2], r[3], r[4]]).sort(), [["'=Paid Buyer", "Paid", 6, 638000], ["Cancelled Buyer", "Cancelled", 8, 295000], ["Waiting Buyer", "No proof yet", 1, 204000]]);
  const mine = list.find((r) => r[0] === "'=Paid Buyer");
  assert.deepEqual([mine[7], mine[8]], ["2 × Jersey XL\n1 × Badge", "1 × Jersey set (Jersey 2XL, Badge, Badge)"]);

  assert.deepEqual(table("Merch No Proof").map((r) => [r.Name, r["Items sold alone"], r["Amount (VND)"], r["Order code"]]), [["Waiting Buyer", "1 × Jersey 2XL", 204000, waiting.code]]);
  const sent = await fetch(`${base}/api/merch/orders/${waiting.code}/proof`, { method: "POST", headers: { "Content-Type": "image/jpeg", "X-Order-Token": waiting.token }, body: JPEG });
  assert.equal(sent.status, 200);
  assert.equal(await app.syncWorker.runOnce(), "synced");
  assert.equal(table("Merch No Proof").length, 0, "the order leaves the tab when its proof arrives");
  assert.equal(tab("Merch Tracking").find((r) => r[0] === "Waiting Buyer")[2], "Proof to check");
  await app.db.query("UPDATE merch_orders SET discount = 4000, amount = amount - 4000 WHERE code = $1", [waiting.code]);
  assert.equal(await app.syncWorker.runOnce(), "synced");
  assert.deepEqual(money(tab("Merch Tracking"))[1], ["Proof to check", 1, 204000, 0, 4000, 200000], "a voucher lowers the revenue");
});

test("a tab the OC deleted is created again", async () => {
  fake.tabs.delete("Special Meals");
  fake.ids.delete("Special Meals");
  assert.equal(await app.syncWorker.resync(), "synced");
  assert.ok(fake.tabs.has("Special Meals"));
  assert.equal(table("Special Meals").length, 3);
});

test("a failing Sheet never blocks a business action and no personal data reaches the status", async () => {
  fake.fail = 500;
  const r = await placeVn("Late Person");
  assert.equal(r.code.startsWith("ILD"), true);
  assert.equal(await app.syncWorker.runOnce(), "failed");
  const st = await call("GET", "/api/admin/sync/status", null, AUTH);
  assert.equal(st.json.lastError, "sheets_http_500");
  assert.ok(!JSON.stringify(st.json).includes("Late Person"));
  fake.fail = 0;
  assert.equal((await call("POST", "/api/admin/sync/resync", {}, AUTH)).json.result, "synced");
});

test("styleRequests: a tab with no body rows still formats and never indexes below zero", () => {
  const reqs = styleRequests({ name: "Official Delegates", rows: [["A", "B"]], style: { headerRows: [0], frozenRows: 1, frozenCols: 1, widths: {}, vnd: [1], attention: [] } }, { sheetId: 7, merges: [] });
  assert.ok(!reqs.some((r) => r.addConditionalFormatRule || r.deleteConditionalFormatRule || r.deleteEmbeddedObject));
  for (const r of reqs.filter((x) => x.repeatCell)) assert.ok((r.repeatCell.range.startRowIndex ?? 0) >= 0 && !(r.repeatCell.range.endRowIndex < r.repeatCell.range.startRowIndex));
});
