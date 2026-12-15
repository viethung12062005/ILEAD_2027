import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { createMailer } from "../src/mail.js";
import { createMemoryStorage } from "../src/storage.js";
import { SITE } from "../src/catalog.js";
import { openDbForTest, closeTestDbs } from "./helpers.js";

/* "Add documents": registration code + registration e-mail give a one-hour upload ticket; the checklist shows what is still missing. */
SITE.roundsNowOverride = "2026-12-17T10:00:00+07:00";
const NOW = Date.parse("2026-12-17T10:00:00+07:00");
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
let app, base, db, n = 0;

before(async () => {
  db = await openDbForTest();
  app = createApp({
    env: { NODE_ENV: "test", PAYMENT_PROVIDER: "mock", PAYMENT_MODE: "manual", BANK_ACCOUNT_NO: "0000000000", BANK_ACCOUNT_NAME: "TEST ACCOUNT",
      ORDER_RATE_LIMIT: "1000", LOOKUP_RATE_LIMIT: "1000", UPLOAD_RATE_LIMIT: "1000", DOCS_ACCESS_RATE_LIMIT: "5" },
    db, mailer: createMailer(), now: () => NOW, roundsNow: () => NOW, storage: createMemoryStorage()
  });
  await new Promise((r) => app.server.listen(0, r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(async () => { app.server.close(); await closeTestDbs(); });

const call = async (method, path, body, headers = {}) => {
  const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json() };
};
const upload = async (code, token, kind) => {
  const r = await fetch(`${base}/api/orders/${code}/files/${kind}`, { method: "POST", headers: { "Content-Type": "image/jpeg", "X-Order-Token": token }, body: JPEG });
  return { status: r.status, json: await r.json() };
};
const idg = (over = {}) => ({
  form: "v2", package: "idg", first_name: "Anna", surname: "Meyer", date_of_birth: "2001-04-02", gender: "Female",
  social_platform: "Instagram", social_link: "https://instagram.com/anna", aiesec_country: "Germany", citizenship: "German", lc_oe_ig: "Berlin",
  function: "iGV", role: "Team Leader", commission: "iGT", tshirt_size: "M", join_fully: "yes", transport_support: "N/A",
  why_attend: "To learn.", contribution: "Plan.", agenda_expectation: "Good sessions.",
  needs_visa: "Yes", needs_invitation_letter: "No", visa_apply_place: "Berlin", organizing_expectation: "Smooth.", food_preference: "Vegetarian",
  medical: "N/A", room_arrangement: "I don't have any preference", tribe_expectation: "Fun.", accompany_preference: "Anyone",
  emergency_contact: "A Parent - +49 000 000 - Mother", arrive_date: "2027-01-26", arrive_time: "14:30", leave_date: "2027-01-31", leave_time: "20:00",
  night_expectation: "Fun.", consent: true, ack_english: true, ...over
});
const place = async () => {
  const email = `docs${++n}@example.org`;
  const r = await call("POST", "/api/orders", { kind: "registration", paymentMethod: "bank", customer: { name: "x", email, phone: "+49 170 0000000" }, registration: idg() });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return { code: r.json.order.code, token: r.json.pollToken, email };
};
const access = (code, email) => call("POST", `/api/orders/${code}/documents/access`, { email });
const list = (code, token) => call("GET", `/api/orders/${code}/documents`, null, { "X-Order-Token": token });

test("a wrong e-mail, an unknown code and a merch order all get the same 404", async () => {
  const { code, email } = await place();
  const merch = await call("POST", "/api/merch/orders", { kind: "merch", customer: { name: "An", email: "merch@example.org" }, items: [{ id: "keychain", qty: 1 }] });
  const wrong = await access(code, "someone-else@example.org");
  const none = await access("ILDZZZZZZZZZ", email);
  const m = await access(merch.json.order.code, "merch@example.org");
  for (const r of [wrong, none, m]) assert.deepEqual([r.status, r.json.code], [404, "not_found"]);
  assert.deepEqual(wrong.json, none.json);
  assert.deepEqual(wrong.json, m.json);
});

test("code + e-mail (any case) give a ticket; the checklist lists what is missing and an upload with the ticket ticks it", async () => {
  const { code, email } = await place();
  const t = await access(code.toLowerCase(), `  ${email.toUpperCase()} `);
  assert.equal(t.status, 200, JSON.stringify(t.json));
  assert.match(t.json.ticket, /^[0-9a-f]{64}$/);
  assert.ok(Date.parse(t.json.expiresAt) > Date.now());
  const before = await list(code, t.json.ticket);
  assert.equal(before.status, 200);
  assert.equal(before.json.complete, false);
  const items = before.json.people[0].items;
  assert.ok(items.length >= 3 && items.every((i) => i.have === false));
  const portrait = items.find((i) => i.kind === "portrait");
  assert.ok(portrait);
  assert.equal((await upload(code, t.json.ticket, "portrait")).status, 200);
  const after = await list(code, t.json.ticket);
  assert.equal(after.json.people[0].items.find((i) => i.kind === "portrait").have, true);
});

test("the delegate's own poll token still works and is not replaced by a ticket", async () => {
  const { code, token, email } = await place();
  await access(code, email);
  assert.equal((await upload(code, token, "id_front")).status, 200);
  assert.equal((await list(code, token)).status, 200);
});

test("a made-up, foreign or expired ticket is refused", async () => {
  const a = await place();
  const b = await place();
  const ta = (await access(a.code, a.email)).json.ticket;
  assert.equal((await list(a.code, "f".repeat(64))).status, 404);
  assert.equal((await list(b.code, ta)).status, 404);
  assert.equal((await upload(b.code, ta, "portrait")).status, 404);
  await db.query("UPDATE registrations SET docs_token_expires_at = now() - interval '1 minute' WHERE code=$1", [a.code]);
  assert.equal((await list(a.code, ta)).status, 404);
  assert.equal((await upload(a.code, ta, "portrait")).status, 404);
});

test("asking for tickets is rate limited per IP", async () => {
  const codes = [];
  for (let i = 0; i < 12; i++) codes.push((await access("ILDNOPE0000" + i, "x@example.org")).status);
  assert.ok(codes.includes(429), codes.join(","));
});
