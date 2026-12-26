import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { openDbForTest as openDb, makeDbForTest as mkDb, closeTestDbs } from "./helpers.js";
import { createMailer } from "../src/mail.js";
import { SITE } from "../src/catalog.js";

// Fees come from the site config, never hard-coded: the full delegate package (north).
const FULL_PRICE = SITE.packages.find((p) => p.id === "full").price;

/* Round windows use their own clock so the promo clock below can stay in early December. Default: Round 1 / Group 3 (17 Dec 2026).
   Other apps created in this file pick the same moment from the non-production config override. */
const R1 = Date.parse("2026-12-17T10:00:00+07:00");
SITE.roundsNowOverride = "2026-12-17T10:00:00+07:00";
let ruleClock = R1;
let app, base, clock = Date.parse(SITE.promo.startsAt) + 3600000; // one hour into the promo window (taken from the site config)
const mailer = createMailer();

before(async () => {
  app = createApp({
    env: {
      NODE_ENV: "test",
      ORDER_RATE_LIMIT: "200",
      LOOKUP_RATE_LIMIT: "200",
      AUTH_IP_RATE_LIMIT: "200"
    },
    db: await openDb(),
    mailer,
    now: () => clock,
    roundsNow: () => ruleClock
  });
  await new Promise((r) => app.server.listen(0, r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(async () => { app.server.close(); await closeTestDbs(); });

const api = async (method, path, body, headers = {}) => {
  const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json() };
};
const merch = (items, email = "a@example.org", extra = {}) => ({ kind: "merch", customer: { name: "An", email }, items, ...extra });

test("passwordless sign-in: unforgeable check-in QR only in /api/me, unpaid registration cannot shadow PAID registration", async () => {
  const email = "delegate@example.org";
  const reg = await api("POST", "/api/orders", { kind: "registration", customer: { name: "Delegate", email }, registration: { package: "full", why_attend: "learn", photo: { data: "AAAA" } } });
  assert.equal(reg.json.order.amount, FULL_PRICE);
  assert.equal((await api("GET", "/api/me")).status, 401);
  const link = (await api("POST", "/api/auth/request", { email })).json.devLink;
  const token = link.split("#verify=")[1];
  const v = await api("POST", "/api/auth/verify", { token });
  assert.equal(v.status, 200);
  assert.equal((await api("POST", "/api/auth/verify", { token })).status, 400); // reuse refused
  const auth = { Authorization: `Bearer ${v.json.session}` };
  let me = (await api("GET", "/api/me", null, auth)).json;
  assert.equal(me.orders.length, 1);
  assert.equal(me.checkIn, null);
  assert.equal(me.registration.data.photo, undefined); // inline photo never stored

  await app.svc.confirmManual(reg.json.order.code, { override: true });
  // Unauthenticated registration lookup must NOT expose checkIn token
  const pubLookup = await api("GET", `/api/orders/${reg.json.order.code}?email=${email}`);
  assert.equal(pubLookup.json.order.status, "PAID");
  assert.equal(pubLookup.json.order.checkIn, null);

  // Authenticated /api/me exposes high-entropy check-in QR payload
  me = (await api("GET", "/api/me", null, auth)).json;
  assert.match(me.checkIn.qrPayload, new RegExp(`^ILEAD27:${reg.json.order.code}:[0-9a-f]{32}$`));

  // Attacker creating an unpaid registration for victim's email must NOT shadow PAID registration
  await api("POST", "/api/orders", { kind: "registration", customer: { name: "Fake", email }, registration: { package: "night", why_attend: "spam" } });
  me = (await api("GET", "/api/me", null, auth)).json;
  assert.equal(me.registration.orderCode, reg.json.order.code);
});

test("a signed-in user cannot register under someone else's e-mail", async () => {
  const link = (await api("POST", "/api/auth/request", { email: "me@example.org" })).json.devLink;
  const s = (await api("POST", "/api/auth/verify", { token: link.split("#verify=")[1] })).json.session;
  const r = await api("POST", "/api/merch/orders", merch([{ id: "sticker", qty: 1 }], "victim@example.org"), { Authorization: `Bearer ${s}` });
  assert.equal(r.status, 403);
});

test("the merch catalogue is public and carries only what the onsite app needs", async () => {
  const r = await api("GET", "/api/merch/catalog");
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.sizes, [...SITE.sizes]);
  assert.deepEqual(r.json.products.map((p) => [p.id, p.price]), [...SITE.products].map((p) => [p.id, p.price]));
  assert.deepEqual(Object.keys(r.json.products[0]).sort(), ["blurb", "id", "image", "name", "price", "sizes", "tag", "type"]);
});

test("sign-in requests are rate limited", async () => {
  let last;
  for (let i = 0; i < 6; i++) last = await api("POST", "/api/auth/request", { email: "spam@example.org" });
  assert.equal(last.status, 429);
});


/* ==================== Real Payment Gateway Security Tests ==================== */






test("opaque X-Order-Token status polling (zero PII) & POST /api/auth/logout session revocation", async () => {
  const created = await api("POST", "/api/merch/orders", merch([{ id: "keychain", qty: 1 }], "poll@example.org"));
  const { order, pollToken } = created.json;
  assert.match(pollToken, /^[0-9a-f]{64}$/);
  // Wrong/missing token -> 404
  assert.equal((await api("GET", `/api/merch/orders/${order.code}/status`)).status, 404);
  assert.equal((await api("GET", `/api/merch/orders/${order.code}/status`, null, { "X-Order-Token": "0".repeat(64) })).status, 404);
  // Valid token -> minimal non-PII status (no email field)
  const st = await api("GET", `/api/merch/orders/${order.code}/status`, null, { "X-Order-Token": pollToken });
  assert.equal(st.status, 200);
  assert.equal(st.json.order.status, "PENDING");
  assert.equal(st.json.order.email, undefined);

  // Logout revokes session token
  const link = (await api("POST", "/api/auth/request", { email: "logout@example.org" })).json.devLink;
  const s = (await api("POST", "/api/auth/verify", { token: link.split("#verify=")[1] })).json.session;
  assert.equal((await api("GET", "/api/me", null, { Authorization: `Bearer ${s}` })).status, 200);
  assert.equal((await api("POST", "/api/auth/logout", {}, { Authorization: `Bearer ${s}` })).json.revoked, true);
  assert.equal((await api("GET", "/api/me", null, { Authorization: `Bearer ${s}` })).status, 401);
});

test("production rejects an insecure site URL and missing origins", () => {
  const env = { NODE_ENV: "production", REGION_SECRET: "r".repeat(32), SITE_URL: "https://example.org", ALLOWED_ORIGINS: "https://example.org" };
  assert.throws(() => createApp({ env: { ...env, SITE_URL: "http://example.org" }, db: mkDb(), mailer: createMailer() }), /SITE_URL/);
  assert.throws(() => createApp({ env: { ...env, ALLOWED_ORIGINS: "" }, db: mkDb(), mailer: createMailer() }), /ALLOWED_ORIGINS/);
});

test("production requires RESEND_API_KEY + MAIL_FROM when no custom mailer is injected", () => {
  assert.throws(() => createApp({
    env: {
      NODE_ENV: "production", REGION_SECRET: "r".repeat(32),

      SITE_URL: "https://ilead2027.vn",
      ALLOWED_ORIGINS: "https://ilead2027.vn"
    },
    db: mkDb()
  }));
});
