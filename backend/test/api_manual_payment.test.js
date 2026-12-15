import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { openDbForTest as openDb, makeDbForTest as mkDb, closeTestDbs, signedRegionHeaders } from "./helpers.js";
const row = async (db, sql, params = []) => (await db.query(sql, params)).rows[0];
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

const merch = (items, email = "a@example.org", extra = {}) => ({ kind: "merch", customer: { name: "An", email }, items, ...extra });

const reg = (pkg, over = {}, customer = {}, extra = {}) => ({
  kind: "registration",
  customer: { name: "Test Person", email: `t${Math.random().toString(36).slice(2, 9)}@example.org`, ...customer },
  registration: { package: pkg, ...over },
  ...extra
});

/* ---------- IDG transfer to a personal VISA account, confirmed by hand ---------- */
const ADMIN = "admin-test-token-123";
let adminApp, aBase, aMailer, aClock;
const aApi = async (m, p, b, h = {}) => {
  const r = await fetch(aBase + p, { method: m, headers: { "Content-Type": "application/json", ...h }, body: b ? JSON.stringify(b) : undefined });
  return { status: r.status, json: await r.json() };
};
const adminH = { Authorization: `Bearer ${ADMIN}` };
async function startAdminApp(env = {}) {
  aMailer = { sent: [], async send(m) { this.sent.push(m); } };
  aClock = clock;
  adminApp = createApp({
    env: { NODE_ENV: "test", ADMIN_TOKEN: ADMIN, ORDER_RATE_LIMIT: "200", LOOKUP_RATE_LIMIT: "200", BANK_ACCOUNT_NO: "0000000001", BANK_ACCOUNT_NAME: "TEST ACCOUNT", ...env },
    db: await openDb(), mailer: aMailer, now: () => aClock, roundsNow: () => ruleClock
  });
  await new Promise((r) => adminApp.server.listen(0, r));
  aBase = `http://127.0.0.1:${adminApp.server.address().port}`;
}

test("admin: disabled without ADMIN_TOKEN, refuses a wrong token, lists and confirms", async () => {
  await startAdminApp({ ADMIN_TOKEN: "" });
  assert.equal((await aApi("GET", "/api/admin/orders", null, adminH)).status, 404);
  adminApp.server.close();

  await startAdminApp();
  try {
    const mk = await aApi("POST", "/api/orders", reg("idg", { nation: "Laos" }, { name: "Mai Lao", email: "bank5@example.org" }, { paymentMethod: "bank" }));
    const code = mk.json.order.code;
    assert.equal((await aApi("GET", "/api/admin/orders?status=awaiting_confirmation")).status, 401);
    assert.equal((await aApi("GET", "/api/admin/orders?status=awaiting_confirmation", null, { Authorization: "Bearer wrong" })).status, 401);
    assert.equal((await aApi("POST", `/api/admin/orders/${code}/confirm`, {}, { Authorization: "Bearer wrong" })).status, 401);
    const list = await aApi("GET", "/api/admin/orders?status=awaiting_confirmation", null, adminH);
    assert.equal(list.status, 200);
    const row = list.json.orders.find((o) => o.code === code);
    assert.deepEqual([row.name, row.email, row.nation, row.amount, row.transferContent], ["Mai Lao", "bank5@example.org", "Laos", 7000000, "ILEAD 2027 Standard IDG Mai Lao Laos"]);
    assert.ok(row.createdAt);
    aMailer.sent.length = 0;
    const ok = await aApi("POST", `/api/admin/orders/${code}/confirm`, { override: true }, adminH);
    assert.equal(ok.status, 200); assert.equal(ok.json.order.status, "PAID");
    assert.match(aMailer.sent[0].subject, /Payment confirmed/); assert.match(aMailer.sent[0].text, /ILEAD27:/);
    const look = (await aApi("GET", `/api/orders/${code}?email=bank5@example.org`)).json.order;
    assert.equal(look.status, "PAID"); assert.equal(look.stage, "paid");
    assert.equal((await aApi("POST", `/api/admin/orders/${code}/confirm`, {}, adminH)).json.code, "already_paid");
    assert.equal((await aApi("GET", "/api/admin/orders?status=awaiting_confirmation", null, adminH)).json.orders.some((o) => o.code === code), false);
    assert.equal((await aApi("POST", "/api/admin/orders/ILDNOPE0000/confirm", {}, adminH)).status, 404);
    // the check-in pass of a signed-in user is produced like the automated flow
    const link = (await aApi("POST", "/api/auth/request", { email: "bank5@example.org" })).json.devLink;
    const sess = (await aApi("POST", "/api/auth/verify", { token: link.split("verify=")[1] })).json.session;
    const me = await aApi("GET", "/api/me", null, { Authorization: `Bearer ${sess}` });
    assert.match(me.json.checkIn.qrPayload, new RegExp(`^ILEAD27:${code}:`));
  } finally { adminApp.server.close(); }
});

test("a registration waits for the OC review for the configured days, then expires", async () => {
  await startAdminApp();
  const D = Number(SITE.reviewHoldDays) * 86400000;
  try {
    const mk = await aApi("POST", "/api/orders", reg("idg", { nation: "Laos" }, { name: "Late Payer", email: "bank6@example.org" }, { paymentMethod: "bank" }));
    const code = mk.json.order.code, t0 = aClock;
    assert.equal(mk.json.order.expiresAt - t0, D);
    aClock = t0 + D - 60000;
    assert.equal((await aApi("GET", `/api/orders/${code}?email=bank6@example.org`)).json.order.status, "PENDING");
    aClock = t0 + D + 60000;
    assert.equal((await aApi("GET", `/api/orders/${code}?email=bank6@example.org`)).json.order.status, "EXPIRED");
    assert.equal((await aApi("POST", `/api/admin/orders/${code}/confirm`, {}, adminH)).json.code, "not_pending");
  } finally { adminApp.server.close(); }
});

/* ---------- manual payments: transfer, proof, admin confirm, submitted to host ---------- */
const PROOF_JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
const uploadProof = async (code, token) => {
  const r = await fetch(`${aBase}/api/orders/${code}/files/payment_proof`, { method: "POST", headers: { "Content-Type": "image/jpeg", "X-Order-Token": token }, body: PROOF_JPEG });
  return r.status;
};
const manualRegistration = async (email, kindOfDelegate = "full", name = "Linh Tran") => {
  const body = kindOfDelegate === "idg"
    ? reg("idg", { nation: "Laos" }, { name, email }, { paymentMethod: "bank" })
    : reg("full", {}, { name, email }, { paymentMethod: "vietqr" });
  const r = await aApi("POST", "/api/orders", body);
  assert.equal(r.status, 200);
  return r.json;
};

test("a domestic registration is stored as bank/manual PENDING with the server price, and returns no payment payload", async () => {
  await startAdminApp({});
  try {
    const { order: savedRegistration, payment, pollToken, next } = await manualRegistration("man1@example.org");
    assert.equal(payment, undefined); assert.match(next, /review/i);
    assert.equal(savedRegistration.paymentMethod, "bank"); assert.equal(savedRegistration.provider, "manual");
    assert.equal(savedRegistration.status, "PENDING"); assert.equal(savedRegistration.stage, "in_review"); assert.equal(savedRegistration.proofSubmitted, false);
    assert.equal(savedRegistration.amount, FULL_PRICE);
    assert.equal(savedRegistration.transferContent, null);
    assert.equal(savedRegistration.expiresAt - aClock, Number(SITE.reviewHoldDays) * 86400000);
    assert.match(pollToken, /^[0-9a-f]{64}$/);
    // Both accepted transfer methods create manual registrations.
    for (const [i, m] of ["bank", "vietqr"].entries()) {
      const x = await aApi("POST", "/api/orders", reg("full", {}, { email: `man1${i}@example.org` }, { paymentMethod: m }));
      assert.equal(x.status, 200); assert.equal(x.json.order.provider, "manual"); assert.equal(x.json.payment, undefined);
    }
    // Merch awaits manual payment too.
    assert.equal((await aApi("POST", "/api/merch/orders", merch([{ id: "keychain", qty: 1 }], "man1m@example.org"))).json.order.provider, "manual");
  } finally { adminApp.server.close(); }
});

test("manual mode: proof upload moves the registration to proof_submitted; only proof registrations survive the hold", async () => {
  await startAdminApp({});
  try {
    const a = await manualRegistration("man2a@example.org", "full", "Anh Nguyen");
    const b = await manualRegistration("man2b@example.org", "full", "Binh Le");
    assert.equal(await uploadProof(a.order.code, a.pollToken), 200);
    const look = (await aApi("GET", `/api/orders/${a.order.code}?email=man2a@example.org`)).json.order;
    assert.equal(look.stage, "proof_submitted"); assert.equal(look.proofSubmitted, true); assert.equal(look.status, "PENDING");
    const st = (await aApi("GET", `/api/orders/${a.order.code}/status`, null, { "X-Order-Token": a.pollToken })).json.order;
    assert.equal(st.stage, "proof_submitted"); assert.equal(st.proofSubmitted, true);
    const byStage = async (s) => (await aApi("GET", `/api/admin/orders?stage=${s}`, null, adminH)).json.orders.map((o) => o.code);
    assert.ok((await byStage("proof_submitted")).includes(a.order.code));
    assert.ok(!(await byStage("proof_submitted")).includes(b.order.code));
    assert.ok((await byStage("in_review")).includes(b.order.code));
    assert.ok(!(await byStage("awaiting_payment")).includes(b.order.code));
    assert.deepEqual((await aApi("GET", "/api/admin/orders", null, adminH)).json.orders.map((o) => o.code).filter((c) => [a.order.code, b.order.code].includes(c)), [a.order.code]); // default stage
    const row = (await aApi("GET", "/api/admin/orders?stage=proof_submitted", null, adminH)).json.orders.find((o) => o.code === a.order.code);
    assert.deepEqual([row.proofSubmitted, row.amount, row.email, row.name, row.packageId], [true, FULL_PRICE, "man2a@example.org", "Anh Nguyen", "full"]);
    assert.equal((await aApi("GET", "/api/admin/orders?stage=bogus", null, adminH)).status, 400);
    aClock += (Number(SITE.reviewHoldDays) + 1) * 86400000; // past the review hold
    assert.equal((await aApi("GET", `/api/orders/${a.order.code}?email=man2a@example.org`)).json.order.status, "PENDING");
    assert.equal((await aApi("GET", `/api/orders/${b.order.code}?email=man2b@example.org`)).json.order.status, "EXPIRED");
    assert.ok((await byStage("expired")).includes(b.order.code));
    // the customer can still cancel while PENDING
    const cancel = await aApi("POST", `/api/orders/${a.order.code}/cancel`, {}, { "X-Order-Token": a.pollToken });
    assert.equal(cancel.status, 200); assert.equal(cancel.json.order.status, "EXPIRED");
  } finally { adminApp.server.close(); }
});

test("manual mode: admin confirms domestic and IDG registrations, e-mails the delegate, stores confirmed_by, refuses a double confirm", async () => {
  await startAdminApp({});
  try {
    for (const [kindOfDelegate, email] of [["full", "man3a@example.org"], ["idg", "man3b@example.org"]]) {
      const o = await manualRegistration(email, kindOfDelegate);
      const code = o.order.code;
      assert.equal(await uploadProof(code, o.pollToken), 200);
      aMailer.sent.length = 0;
      assert.equal((await aApi("POST", `/api/admin/orders/${code}/confirm`, { by: "x".repeat(81) }, adminH)).status, 400);
      const ok = await aApi("POST", `/api/admin/orders/${code}/confirm`, { by: "OC F&L Minh", override: true }, adminH);
      assert.equal(ok.status, 200); assert.equal(ok.json.order.status, "PAID"); assert.equal(ok.json.order.stage, "paid");
      assert.equal(aMailer.sent.length, 1); assert.equal(aMailer.sent[0].to, email); assert.match(aMailer.sent[0].subject, /Payment confirmed/);
      assert.equal((await row(adminApp.db, "SELECT confirmed_by FROM registrations WHERE code=$1", [code])).confirmed_by, "OC F&L Minh");
      assert.equal((await aApi("POST", `/api/admin/orders/${code}/confirm`, {}, adminH)).status, 409);
      assert.equal((await aApi("POST", `/api/admin/orders/${code}/confirm`, {}, adminH)).json.code, "already_paid");
    }
    // a confirm without a body leaves confirmed_by empty
    const n = await manualRegistration("man3c@example.org");
    assert.equal((await aApi("POST", `/api/admin/orders/${n.order.code}/confirm`, { override: true }, adminH)).status, 200);
    assert.equal((await row(adminApp.db, "SELECT confirmed_by FROM registrations WHERE code=$1", [n.order.code])).confirmed_by, null);
  } finally { adminApp.server.close(); }
});

test("manual mode: admin routes are 404 without ADMIN_TOKEN and 401 with a wrong one", async () => {
  await startAdminApp({ ADMIN_TOKEN: "" });
  try {
    assert.equal((await aApi("GET", "/api/admin/orders?stage=paid", null, adminH)).status, 404);
    assert.equal((await aApi("POST", "/api/admin/orders/ILDNOPE0000/confirm", {}, adminH)).status, 404);
  } finally { adminApp.server.close(); }
  await startAdminApp({});
  try {
    const bad = { Authorization: "Bearer wrong" };
    assert.equal((await aApi("GET", "/api/admin/orders?stage=paid", null, bad)).status, 401);
    assert.equal((await aApi("POST", "/api/admin/orders/ILDNOPE0000/confirm", {}, bad)).status, 401);
  } finally { adminApp.server.close(); }
});

test("production starts without a gateway or bank variable and takes registrations (no gateway_unconfigured)", async () => {
  const pApp = createApp({
    env: { NODE_ENV: "production", REGION_SECRET: "r".repeat(32), BANK_ACCOUNT_NO: "0000000001", BANK_ACCOUNT_NAME: "TEST ACCOUNT", SITE_URL: "https://ilead2027.vn", ALLOWED_ORIGINS: "https://ilead2027.vn", ORDER_RATE_LIMIT: "200" },
    db: await openDb(), mailer: { sent: [], async send(m) { this.sent.push(m); } }, now: () => clock, roundsNow: () => ruleClock, storage: null
  });
  await new Promise((r) => pApp.server.listen(0, r));
  try {
    const r = await fetch(`http://127.0.0.1:${pApp.server.address().port}/api/orders`, { method: "POST", headers: { "Content-Type": "application/json", ...signedRegionHeaders("vn", "r".repeat(32), Number(clock)) }, body: JSON.stringify(reg("full", {}, { email: "man6@example.org" }, { paymentMethod: "vietqr" })) });
    const j = await r.json();
    assert.equal(r.status, 200); assert.equal(j.order.provider, "manual"); assert.equal(j.payment, undefined); assert.equal(j.order.amount, FULL_PRICE);
  } finally { pApp.server.close(); }
  // registration needs no payment setting at all: production with no gateway, no bank variable starts
  const bare = createApp({ env: { NODE_ENV: "production", REGION_SECRET: "r".repeat(32), SITE_URL: "https://ilead2027.vn", ALLOWED_ORIGINS: "https://ilead2027.vn" }, db: mkDb(), mailer: { sent: [], async send() {} }, storage: null });
  await bare.ready; await bare.close();
});
