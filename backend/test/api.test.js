import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { openDbForTest as openDb, makeDbForTest as mkDb, closeTestDbs, signedRegionHeaders, EARLY_BIRD_FIXTURE } from "./helpers.js";
const row = async (db, sql, params = []) => (await db.query(sql, params)).rows[0];
const allRows = async (db, sql, params = []) => (await db.query(sql, params)).rows;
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

test("price comes from the server, not from the browser", async () => {
  const r = await api("POST", "/api/orders", { ...merch([{ id: "tshirt", size: "M", qty: 2 }]), client_total: 1 });
  assert.equal(r.status, 200);
  assert.equal(r.json.order.amount, 300000);
  assert.match(r.json.order.code, /^ILD[2-9A-HJ-NP-Z]{8}$/);
  assert.equal(r.json.payment, undefined);
  assert.equal(r.json.order.status, "PENDING");
  assert.equal(r.json.order.provider, "manual");
});

test("manual merch orders have no checkout and gateway endpoints are absent", async () => {
  const created = await api("POST", "/api/orders", merch([{ id: "sticker", qty: 1 }], "transfer-merch@example.org", { paymentMethod: "bank" }));
  assert.equal(created.status, 200);
  assert.equal(created.json.order.status, "PENDING");
  assert.equal(created.json.order.paymentMethod, "bank");
  assert.equal(created.json.order.provider, "manual");
  assert.equal(created.json.payment, undefined);
  for (const provider of ["payos", "sepay", "stripe", "mock"]) {
    assert.equal((await api("POST", `/api/payments/webhook/${provider}`, {})).status, 404);
  }
  assert.equal((await api("POST", "/api/dev/simulate-payment", {})).status, 404);
  assert.equal((await api("POST", "/api/orders", merch([{ id: "sticker", qty: 1 }], "card@example.org", { paymentMethod: "card" }))).status, 400);
});

test("rejects bad input and non-JSON Content-Type (415)", async () => {
  assert.equal((await api("POST", "/api/orders", merch([{ id: "nope", qty: 1 }]))).status, 400);
  assert.equal((await api("POST", "/api/orders", merch([{ id: "tshirt", qty: 1 }]))).status, 400);
  assert.equal((await api("POST", "/api/orders", merch([{ id: "keychain", qty: 999 }]))).status, 400);
  assert.equal((await api("POST", "/api/orders", merch([null]))).status, 400);
  assert.equal((await api("POST", "/api/orders", merch([{ id: "keychain", qty: 1 }], "not-an-email"))).status, 400);
  assert.equal((await api("POST", "/api/orders", merch([{ id: "keychain", qty: 1 }], "a@example.org", { paymentMethod: "crypto" }))).status, 400);
  const plain = await fetch(base + "/api/orders", { method: "POST", headers: { "Content-Type": "text/plain" }, body: JSON.stringify(merch([{ id: "keychain", qty: 1 }])) });
  assert.equal(plain.status, 415);
});





test("order lookup needs the matching e-mail", async () => {
  const o = (await api("POST", "/api/orders", merch([{ id: "sticker", qty: 1 }]))).json.order;
  assert.equal((await api("GET", `/api/orders/${o.code}?email=other@example.org`)).status, 404);
  assert.equal((await api("GET", `/api/orders/${o.code}`)).status, 404);
});

test("promo deal: slots enforced, max 1 pending per email, released on expiry", async () => {
  const deal = [{ id: "deal-spark", qty: 1 }];
  assert.equal((await api("POST", "/api/orders", merch(deal, "d0@example.org"))).status, 200);
  // Second pending promo order for same email blocked
  assert.equal((await api("POST", "/api/orders", merch(deal, "d0@example.org"))).status, 409);
  for (let i = 1; i < 5; i++) assert.equal((await api("POST", "/api/orders", merch(deal, `d${i}@example.org`))).status, 200);
  const sold = await api("POST", "/api/orders", merch(deal, "late@example.org"));
  assert.equal(sold.status, 409);
  assert.equal(sold.json.code, "sold_out");
  clock += 31 * 60000; // holds expire
  assert.equal((await api("POST", "/api/orders", merch(deal, "again@example.org"))).status, 200);
  clock -= 31 * 60000;
});

test("promo deal outside its window is refused", async () => {
  const saved = clock;
  clock = Date.parse(SITE.promo.startsAt) - 7 * 86400000;
  const r = await api("POST", "/api/orders", merch([{ id: "deal-flame", qty: 1 }]));
  clock = saved;
  assert.equal(r.status, 409);
  assert.equal(r.json.code, "promo_closed");
});

test("passwordless sign-in: unforgeable check-in QR only in /api/me, unpaid order cannot shadow PAID registration", async () => {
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
  // Unauthenticated order lookup must NOT expose checkIn token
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

test("a signed-in user cannot order under someone else's e-mail", async () => {
  const link = (await api("POST", "/api/auth/request", { email: "me@example.org" })).json.devLink;
  const s = (await api("POST", "/api/auth/verify", { token: link.split("#verify=")[1] })).json.session;
  const r = await api("POST", "/api/orders", merch([{ id: "sticker", qty: 1 }], "victim@example.org"), { Authorization: `Bearer ${s}` });
  assert.equal(r.status, 403);
});

test("sign-in requests are rate limited", async () => {
  let last;
  for (let i = 0; i < 6; i++) last = await api("POST", "/api/auth/request", { email: "spam@example.org" });
  assert.equal(last.status, 429);
});


/* ==================== Real Payment Gateway Security Tests ==================== */






test("opaque X-Order-Token status polling (zero PII) & POST /api/auth/logout session revocation", async () => {
  const created = await api("POST", "/api/orders", merch([{ id: "keychain", qty: 1 }], "poll@example.org"));
  const { order, pollToken } = created.json;
  assert.match(pollToken, /^[0-9a-f]{64}$/);
  // Wrong/missing token -> 404
  assert.equal((await api("GET", `/api/orders/${order.code}/status`)).status, 404);
  assert.equal((await api("GET", `/api/orders/${order.code}/status`, null, { "X-Order-Token": "0".repeat(64) })).status, 404);
  // Valid token -> minimal non-PII status (no email field)
  const st = await api("GET", `/api/orders/${order.code}/status`, null, { "X-Order-Token": pollToken });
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


/* ==================== Rounds, Half, Award Night, Group 3, transfer content ==================== */

import { buildTransferContent, normalizeContent } from "../src/transfer.js";

const reg = (pkg, over = {}, customer = {}, extra = {}) => ({
  kind: "registration",
  customer: { name: "Test Person", email: `t${Math.random().toString(36).slice(2, 9)}@example.org`, ...customer },
  registration: { package: pkg, ...over },
  ...extra
});
const pkgOf = (id) => SITE.packages.find((p) => p.id === id);
const at = (iso) => { ruleClock = Date.parse(iso); };

test("config: fee policy prices and bank account", async () => {
  assert.equal(SITE.bank.bankCode, "TCB");
  assert.equal(SITE.bank.accountNo, undefined); assert.equal(SITE.bank.accountName, undefined); // account details come from the environment only
  assert.equal(SITE.idg.account.accountNo, ""); assert.equal(SITE.idg.account.cardNumber, undefined); // no real account in the repo
  assert.deepEqual(
    ["full", "full-south", "half", "half-south", "early", "early-south", "ocip", "ocip-south", "group3", "group3-south"].map((id) => pkgOf(id).price),
    [3100000, 3050000, 1700000, 1650000, 2900000, 2850000, 2900000, 2850000, 3020000, 2920000]
  );
  assert.equal(pkgOf("night").price, 700000);
  for (const id of ["early", "group3", "night"]) assert.equal(pkgOf(id).priceConfirmed, true);
  assert.equal(pkgOf("idg").price, 7000000); assert.equal(pkgOf("idg").currency, "VND"); assert.equal(pkgOf("idg").minorUnit, 1); assert.equal(pkgOf("idg").priceMinor, 7000000);
  assert.equal(SITE.idg.feeUsd, 100); assert.equal(SITE.idg.exchangeFeeUsd, undefined);
  assert.equal(SITE.idg.lateFineVnd, 450000);
  assert.equal(SITE.vouchers, undefined); // discount codes no longer exist
});

test("open packages: one static list decides, with no date logic; Award Night, Full and Half are closed by it", async () => {
  const mk = (id, extra = {}) => api("POST", "/api/orders", reg(id, { half: "half1", group_code: "RND" + id.length, ...extra }));
  const saved = SITE.openPackages;
  SITE.openPackages = ["early", "ocip", "idg"]; // the setting in site-config.js (backend/site-config.js: openPackages)
  try {
    for (const when of ["2026-12-12T09:00:00+07:00", "2026-12-17T10:00:00+07:00", "2027-02-01T10:00:00+07:00"]) { // the date changes nothing
      at(when);
      for (const id of ["full", "full-south", "half", "night", "group3"]) {
        const r = await mk(id);
        assert.equal(r.status, 409, id); assert.equal(r.json.code, "round_closed", id);
        const q = await api("POST", "/api/quote", { registration: { package: id, form: "v2", half: "half1" } });
        assert.equal(q.json.code, "round_closed", `quote ${id}`);
      }
      let r = await mk("early");
      assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal(r.json.order.amount, 2900000);
      r = await mk("ocip");
      assert.equal(r.status, 200); assert.equal(r.json.order.amount, 2900000);
      assert.equal((await mk("idg", { nation: "Laos" })).status, 200);
    }
    const st = (await api("GET", "/api/rounds")).json;
    assert.equal(st.ok, true); assert.deepEqual(st.openPackages.sort(), ["early", "early-south", "ocip", "ocip-south"]);
    // the OC reopens a package by adding it to the list: no code change
    SITE.openPackages = [...SITE.openPackages, "night"];
    assert.equal((await mk("night")).status, 200);
  } finally { SITE.openPackages = saved; ruleClock = R1; }
});

test("OCIP and Early Bird need no code and no quota; the removed voucher endpoints are gone", async () => {
  const mail = "ocip1@example.org";
  const none = await api("POST", "/api/orders", reg("ocip", {}, { email: mail }));
  assert.equal(none.status, 200, JSON.stringify(none.json)); assert.equal(none.json.order.amount, 2900000);
  const ok = await api("POST", "/api/orders", { ...reg("ocip-south", {}, { email: mail }), client_total: 1 });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.order.amount, 2850000);
  assert.equal(ok.json.order.packageId, "ocip-south");
  for (let i = 0; i < 6; i++) {
    const e = await api("POST", "/api/orders", reg("early", {}, { name: `Early Person ${i}`, email: `early${i}@example.org` }));
    assert.equal(e.status, 200, JSON.stringify(e.json)); assert.equal(e.json.order.amount, 2900000); assert.equal(e.json.order.packageId, "early");
  }
  // a submitted voucher_code is ignored: no discount, no stored code, any package
  const wrong = await api("POST", "/api/orders", reg("ocip", { voucher_code: "EARLYBIRD" }, { email: mail }));
  assert.equal(wrong.status, 200, JSON.stringify(wrong.json)); assert.equal(wrong.json.order.voucherCode, undefined); assert.equal(wrong.json.order.amount, 2900000);
  const stored = JSON.parse((await row(app.db, "SELECT data_json FROM registrations WHERE order_code=$1", [wrong.json.order.code])).data_json);
  assert.equal(stored.voucher_code, undefined);
  assert.equal((await api("POST", "/api/orders", reg("full", { voucher_code: "IDGTIER1" }))).status, 200);
  assert.equal((await api("POST", "/api/vouchers/validate", { code: "X", package: "full" })).status, 404);
  assert.equal((await api("GET", "/api/slots")).json.voucherSlots, undefined);
});

test("Half Delegate: first or second half is required and stored on the order", async () => {
  const miss = await api("POST", "/api/orders", reg("half"));
  assert.equal(miss.status, 400); assert.equal(miss.json.code, "half_required");
  assert.equal((await api("POST", "/api/orders", reg("half", { half: "half3" }))).json.code, "half_required");
  const h1 = await api("POST", "/api/orders", reg("half", { half: "half1" }));
  assert.equal(h1.status, 200); assert.equal(h1.json.order.half, "half1"); assert.equal(h1.json.order.amount, 1700000);
  const h2 = await api("POST", "/api/orders", reg("half-south", { half: "half2" }));
  assert.equal(h2.json.order.half, "half2"); assert.equal(h2.json.order.amount, 1650000);
  assert.equal((await row(app.db, "SELECT half_choice FROM orders WHERE code=$1", [h2.json.order.code])).half_choice, "half2");
  // a full delegate never carries a half
  const f = await api("POST", "/api/orders", reg("full", { half: "half1" }));
  assert.equal(f.json.order.half, null);
  assert.equal(SITE.halves.map((h) => h.id).join(), "half1,half2");
});

test("a stale IDG voucher_code never changes the price, the currency or blocks a second order, and the quote ignores a code", async () => {
  const idg = (email) => reg("idg", { nation: "Vietnam", voucher_code: "IDGTIER1" }, { name: "Quota " + email.slice(0, 2), email });
  for (let i = 0; i < 6; i++) {
    const r = await api("POST", "/api/orders", idg(i < 2 ? "same@example.org" : `q${i}@example.org`)); // the same e-mail twice is fine too
    assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal(r.json.order.amount, 7000000);
    assert.equal(r.json.order.voucherCode, undefined);
    assert.equal(r.json.order.orderCurrency, "VND"); assert.equal(r.json.order.currency, "vnd"); assert.equal(r.json.order.chargeAmount, 7000000);
  }
  const q = await api("POST", "/api/quote", { registration: { package: "idg", form: "v2" }, voucherCode: "IDGTIER1" });
  assert.equal(q.json.amount, 7000000); assert.equal(q.json.voucher, undefined);
});

test("Award Night is a standalone registration with its own flow", async () => {
  const email = "night-only@example.org";
  const r = await api("POST", "/api/orders", reg("night", { tshirt_size: "M", half: "half1", group_code: "ABCD" }, { name: "Night Guest", email }));
  assert.equal(r.status, 200);
  assert.equal(r.json.order.amount, 700000);
  assert.equal(r.json.order.half, null);
  const data = JSON.parse((await row(app.db, "SELECT data_json FROM registrations WHERE order_code=$1", [r.json.order.code])).data_json);
  assert.equal(data.tshirt_size, undefined); assert.equal(data.half, undefined); assert.equal(data.group_code, undefined);
  assert.equal(r.json.payment, undefined); assert.equal(r.json.order.transferContent, null);
  await app.svc.confirmManual(r.json.order.code, { override: true });
  assert.equal((await api("POST", "/api/orders", reg("night", { voucher_code: "OCIP" }))).status, 200); // a code is never read
  assert.equal((await api("GET", `/api/orders/${r.json.order.code}?email=${email}`)).json.order.status, "PAID");
  // it never replaces a delegate registration in /api/me
  const delegate = await api("POST", "/api/orders", reg("full", {}, { name: "Del Egate", email }));
  await app.svc.confirmManual(delegate.json.order.code, { override: true });
  const link = (await api("POST", "/api/auth/request", { email })).json.devLink;
  const s = (await api("POST", "/api/auth/verify", { token: link.split("verify=")[1] })).json.session;
  const me = (await api("GET", "/api/me", null, { Authorization: `Bearer ${s}` })).json;
  assert.equal(me.registration.orderCode, delegate.json.order.code);
});

test("Group of 3: needs a group code or exactly 3 different names", async () => {
  at("2026-12-17T10:00:00+07:00");
  const g = (over) => api("POST", "/api/orders", reg("group3", over));
  assert.equal((await g({})).json.code, "group_required");
  assert.equal((await g({ group_members: ["Only One", "Only Two"] })).json.code, "group_invalid");
  assert.equal((await g({ group_members: ["Same Name", "same name", "Other Person"] })).json.code, "group_invalid");
  assert.equal((await g({ group_members: "Ann A\nBen B, Cat C" })).status, 200);
  assert.equal((await g({ group_code: "no" })).json.code, "group_invalid");
  for (let i = 0; i < 3; i++) assert.equal((await g({ group_code: "TEAMX1" })).status, 200);
  const fourth = await g({ group_code: "teamx1" });
  assert.equal(fourth.status, 409); assert.equal(fourth.json.code, "group_full");
});

test("transfer content follows the fee policy formats", () => {
  const c = (id, extra = {}, earlyTag) => buildTransferContent({ pkg: pkgOf(id), earlyTag, name: "Nguyen Van A", lc: "Hanoi", fn: "OCP", nation: "Vietnam", ...extra });
  assert.equal(c("full").content, "ILEAD 2027 Full Delegate North Nguyen Van A Hanoi OCP");
  assert.equal(c("full-south").content, "ILEAD 2027 Full Delegate South Nguyen Van A Hanoi OCP");
  assert.equal(c("half").content, "ILEAD 2027 Half Delegate North Nguyen Van A Hanoi OCP");
  assert.equal(c("half-south").content, "ILEAD 2027 Half Delegate South Nguyen Van A Hanoi OCP");
  assert.equal(c("early").content, "ILEAD 2027 Early Bird Nguyen Van A Hanoi OCP");
  assert.equal(c("ocip-south").content, "ILEAD 2027 OCIP Nguyen Van A Hanoi OCP");
  assert.equal(c("group3").content, "ILEAD 2027 Group 3 Nguyen Van A Hanoi OCP");
  assert.equal(c("idg").content, "ILEAD 2027 Standard IDG Nguyen Van A Vietnam");
  assert.deepEqual(c("idg").keys.map((k) => k), [normalizeContent("ILEAD 2027 Standard IDG Nguyen Van A Vietnam"), normalizeContent("ILEAD 2027 Standard IDG Package Nguyen Van A Vietnam")]);
  assert.equal(c("idg", {}, "DISC25").content, "ILEAD 2027 DISC25 Nguyen Van A Vietnam");
  assert.equal(c("idg", {}, "DISC15").content, "ILEAD 2027 DISC15 Nguyen Van A Vietnam");
  assert.equal(c("night"), null);
  assert.equal(c("full", { lc: "", fn: "" }).content, "ILEAD 2027 Full Delegate North Nguyen Van A");
  assert.equal(buildTransferContent({ pkg: pkgOf("full"), name: "Nguyen Van A", lc: "Hanoi", fn: "OCP" }, "late").content, "ILEAD 2027 Late Full Delegate North Nguyen Van A Hanoi OCP");
  assert.equal(normalizeContent("Nguyễn Văn Đạt - Hà Nội"), "NGUYENVANDATHANOI");
});






test("Vietnam registration keeps the configured VND price", async () => {
  const vn = (await api("POST", "/api/orders", reg("full"))).json;
  assert.equal(vn.order.orderCurrency, "VND"); assert.equal(vn.order.currency, "vnd"); assert.equal(vn.order.amount, FULL_PRICE);
  assert.equal(pkgOf("full").currency, "VND");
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

test("IDG order: VND amount, no payment payload, review message by e-mail, the stored transfer content only for the admin", async () => {
  await startAdminApp();
  try {
    const r = await aApi("POST", "/api/orders", reg("idg", { nation: "Laos", voucher_code: "IDGTIER1" }, { name: "Mai Lao", email: "bank1@example.org" }, { paymentMethod: "bank" }));
    assert.equal(r.status, 200); // the stale code is ignored
    assert.equal(r.json.order.amount, 7000000); assert.equal(r.json.order.voucherCode, undefined);
    const { order } = r.json;
    assert.equal(r.json.payment, undefined); assert.ok(r.json.next && r.json.pollToken);
    assert.equal(order.status, "PENDING"); assert.equal(order.stage, "in_review"); assert.equal(order.proofSubmitted, false);
    assert.equal(order.orderCurrency, "VND"); assert.equal(order.amount, 7000000); assert.equal(order.chargeAmount, 7000000);
    assert.equal(order.transferContent, null);
    assert.doesNotMatch(aMailer.sent[0].text, /USD|exchange fee|Account|Transfer to/i); assert.match(aMailer.sent[0].text, /7000000 VND/);
    assert.match(aMailer.sent[0].text, /Do not transfer any money before you receive that e-mail/);
    const adminRow = (await aApi("GET", "/api/admin/orders?status=awaiting_confirmation", null, adminH)).json.orders.find((o) => o.code === order.code);
    assert.equal(adminRow.transferContent, "ILEAD 2027 Standard IDG Mai Lao Laos");
    // card payment is rejected
    const card = await aApi("POST", "/api/orders", reg("idg", { nation: "Laos" }, { email: "bank2@example.org" }, { paymentMethod: "card" }));
    assert.equal(card.status, 400);
    assert.equal((await aApi("GET", "/api/rounds", null, { "X-Region": "intl" })).json.idgMethods, undefined);
  } finally { adminApp.server.close(); }
});

test("a configured IDG bank account never appears in any public response or e-mail", async () => {
  await startAdminApp();
  const saved = { ...SITE.idg.account };
  Object.assign(SITE.idg.account, { beneficiary: "TEST HOLDER", bank: "TEST BANK", accountNo: "000111", reference: "REF1" });
  try {
    const r = await aApi("POST", "/api/orders", reg("idg", { nation: "Japan" }, { name: "Sato Ken", email: "bank4@example.org" }, { paymentMethod: "bank" }));
    assert.equal(r.json.payment, undefined);
    assert.equal(r.json.order.amount, 7000000);
    const code = r.json.order.code;
    const seen = [JSON.stringify(r.json), JSON.stringify((await aApi("GET", `/api/orders/${code}?email=bank4@example.org`)).json),
      JSON.stringify((await aApi("GET", `/api/orders/${code}/payment`, null, { "X-Order-Token": r.json.pollToken })).json),
      JSON.stringify((await aApi("GET", `/api/orders/${code}/status`, null, { "X-Order-Token": r.json.pollToken })).json),
      JSON.stringify((await aApi("GET", "/api/registration/config", null, { "X-Region": "intl" })).json),
      JSON.stringify((await aApi("GET", "/api/rounds", null, { "X-Region": "intl" })).json),
      aMailer.sent[0].text];
    for (const text of seen) assert.doesNotMatch(text, /000111|TEST HOLDER|TEST BANK|REF1/);
  } finally { Object.assign(SITE.idg.account, saved); adminApp.server.close(); }
});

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

test("every package is priced from the server config in both regions (VND, VAT inclusive)", async () => {
  const expect = {
    full: [3100000, 3050000], half: [1700000, 1650000], early: [2900000, 2850000],
    ocip: [2900000, 2850000], group3: [3020000, 2920000]
  };
  const roundAt = { early: "2026-12-12T09:00:00+07:00", ocip: "2026-12-17T10:00:00+07:00", group3: "2026-12-17T10:00:00+07:00", full: "2026-12-17T10:00:00+07:00", half: "2026-12-17T10:00:00+07:00" };
  try {
    for (const [id, [north, south]] of Object.entries(expect)) {
      at(roundAt[id]);
      const voucher = { early: "EARLYBIRD", ocip: "OCIP" };
      const extra = { ...(voucher[id] ? { voucher_code: voucher[id] } : {}), ...(id === "half" ? { half: "half1" } : {}), ...(id === "group3" ? { group_members: ["A One", "B Two", "C Three"] } : {}) };
      const n = await api("POST", "/api/orders", reg(id, extra));
      const so = await api("POST", "/api/orders", reg(id + "-south", extra));
      assert.equal(n.status, 200, id); assert.equal(so.status, 200, id + "-south");
      assert.equal(n.json.order.amount, north, id); assert.equal(n.json.order.orderCurrency, "VND");
      assert.equal(so.json.order.amount, south, id + "-south"); assert.equal(so.json.order.chargeAmount, south);
    }
    at("2026-12-17T10:00:00+07:00");
    const night = await api("POST", "/api/orders", reg("night"));
    assert.equal(night.json.order.amount, 700000);
    const idg = await api("POST", "/api/orders", reg("idg", { nation: "Laos" }, {}, { paymentMethod: "bank" }));
    assert.equal(idg.json.order.amount, 7000000); assert.equal(idg.json.order.orderCurrency, "VND"); assert.equal(idg.json.payment, undefined);
  } finally { ruleClock = R1; }
});

test("Early Bird and OCIP price at 2,900,000 north and 2,850,000 south", async () => {
  at("2026-12-12T09:00:00+07:00");
  try {
    const eb = await api("POST", "/api/orders", reg("early", { voucher_code: "EARLYBIRD" }));
    assert.equal(eb.json.order.amount, 2900000); assert.equal(eb.json.order.voucherCode, undefined);
    const ebS = await api("POST", "/api/orders", reg("early-south"));
    assert.equal(ebS.json.order.amount, 2850000);
    const oc = await api("POST", "/api/orders", reg("ocip", { voucher_code: "OCIP" }));
    assert.equal(oc.json.order.amount, 2900000);
    const ocS = await api("POST", "/api/orders", reg("ocip-south"));
    assert.equal(ocS.json.order.amount, 2850000);
  } finally { ruleClock = R1; }
});

test("IDG orders carry exact VND integers", async () => {
  const withCode = await api("POST", "/api/orders", reg("idg", { nation: "Laos", voucher_code: "IDGTIER2" }, {}, { paymentMethod: "bank" }));
  assert.equal(withCode.json.order.amount, 7000000); assert.equal(withCode.json.order.chargeAmount, 7000000);
  assert.equal(withCode.json.order.items[0].price, 7000000); assert.equal(withCode.json.order.items[0].currency, "VND");
  assert.equal(withCode.json.order.items[0].basePrice, undefined); assert.equal(withCode.json.order.items[0].voucher, undefined);

  const std = await api("POST", "/api/orders", reg("idg", { nation: "Laos" }, {}, { paymentMethod: "bank" }));
  assert.equal(std.json.order.amount, 7000000);
});

test("IDG Early Bird: fixed fee, DISC25 transfer content and the same amount in the mail; the next order pays the regular fee", async () => {
  const EB = EARLY_BIRD_FIXTURE;
  SITE.idg.earlyBird = { ...EB, slots: 1 };
  await startAdminApp();
  try {
    const early = await aApi("POST", "/api/orders", reg("idg", { nation: "Laos", voucher_code: "IDGTIER1" }, { name: "Eb Lao", email: "eb-api1@example.org" }, { paymentMethod: "bank" }));
    assert.equal(early.status, 200, JSON.stringify(early.json));
    const o = early.json.order;
    assert.equal(o.amount, EB.feeVnd); assert.equal(o.chargeAmount, EB.feeVnd);
    assert.equal(o.orderCurrency, "VND"); assert.equal(o.voucherCode, undefined);
    assert.equal(o.earlyBird, true); assert.equal(o.items[0].basePrice, SITE.idg.feeVnd); assert.equal(o.items[0].earlyBird, true);
    assert.match(aMailer.sent[0].text, new RegExp(`${EB.feeVnd} VND`)); assert.doesNotMatch(aMailer.sent[0].text, new RegExp(`${SITE.idg.feeVnd} VND`));
    const adminRow = (await aApi("GET", "/api/admin/orders?status=awaiting_confirmation", null, adminH)).json.orders.find((x) => x.code === o.code);
    assert.equal(adminRow.transferContent, "ILEAD 2027 DISC25 Eb Lao Laos"); assert.equal(adminRow.earlyBird, true); assert.equal(adminRow.voucherCode, undefined);
    const next = await aApi("POST", "/api/orders", reg("idg", { nation: "Laos" }, { name: "Reg Lao", email: "eb-api2@example.org" }, { paymentMethod: "bank" }));
    assert.equal(next.json.order.amount, SITE.idg.feeVnd); assert.equal(next.json.order.earlyBird, false);
    assert.match(aMailer.sent[1].text, new RegExp(`${SITE.idg.feeVnd} VND`));
  } finally { SITE.idg.earlyBird = null; adminApp.server.close(); }
});

/* ---------- manual payments: transfer, proof, admin confirm, submitted to host ---------- */
const PROOF_JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
const uploadProof = async (code, token) => {
  const r = await fetch(`${aBase}/api/orders/${code}/files/payment_proof`, { method: "POST", headers: { "Content-Type": "image/jpeg", "X-Order-Token": token }, body: PROOF_JPEG });
  return r.status;
};
const manualOrder = async (email, kindOfDelegate = "full", name = "Linh Tran") => {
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
    const { order, payment, pollToken, next } = await manualOrder("man1@example.org");
    assert.equal(payment, undefined); assert.match(next, /review/i);
    assert.equal(order.paymentMethod, "bank"); assert.equal(order.provider, "manual");
    assert.equal(order.status, "PENDING"); assert.equal(order.stage, "in_review"); assert.equal(order.proofSubmitted, false);
    assert.equal(order.amount, FULL_PRICE);
    assert.equal(order.transferContent, null);
    assert.equal(order.expiresAt - aClock, Number(SITE.reviewHoldDays) * 86400000);
    assert.match(pollToken, /^[0-9a-f]{64}$/);
    // Both accepted transfer methods create manual registrations.
    for (const [i, m] of ["bank", "vietqr"].entries()) {
      const x = await aApi("POST", "/api/orders", reg("full", {}, { email: `man1${i}@example.org` }, { paymentMethod: m }));
      assert.equal(x.status, 200); assert.equal(x.json.order.provider, "manual"); assert.equal(x.json.payment, undefined);
    }
    // Merch awaits manual payment too.
    assert.equal((await aApi("POST", "/api/orders", merch([{ id: "keychain", qty: 1 }], "man1m@example.org"))).json.order.provider, "manual");
  } finally { adminApp.server.close(); }
});

test("manual mode: proof upload moves the order to proof_submitted; only proof orders survive the hold", async () => {
  await startAdminApp({});
  try {
    const a = await manualOrder("man2a@example.org", "full", "Anh Nguyen");
    const b = await manualOrder("man2b@example.org", "full", "Binh Le");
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

test("manual mode: admin confirms domestic and IDG orders, e-mails the delegate, stores confirmed_by, refuses a double confirm", async () => {
  await startAdminApp({});
  try {
    for (const [kindOfDelegate, email] of [["full", "man3a@example.org"], ["idg", "man3b@example.org"]]) {
      const o = await manualOrder(email, kindOfDelegate);
      const code = o.order.code;
      assert.equal(await uploadProof(code, o.pollToken), 200);
      aMailer.sent.length = 0;
      assert.equal((await aApi("POST", `/api/admin/orders/${code}/confirm`, { by: "x".repeat(81) }, adminH)).status, 400);
      const ok = await aApi("POST", `/api/admin/orders/${code}/confirm`, { by: "OC F&L Minh", override: true }, adminH);
      assert.equal(ok.status, 200); assert.equal(ok.json.order.status, "PAID"); assert.equal(ok.json.order.stage, "paid");
      assert.equal(aMailer.sent.length, 1); assert.equal(aMailer.sent[0].to, email); assert.match(aMailer.sent[0].subject, /Payment confirmed/);
      assert.equal((await row(adminApp.db, "SELECT confirmed_by FROM orders WHERE code=$1", [code])).confirmed_by, "OC F&L Minh");
      assert.equal((await aApi("POST", `/api/admin/orders/${code}/confirm`, {}, adminH)).status, 409);
      assert.equal((await aApi("POST", `/api/admin/orders/${code}/confirm`, {}, adminH)).json.code, "already_paid");
    }
    // a confirm without a body leaves confirmed_by empty
    const n = await manualOrder("man3c@example.org");
    assert.equal((await aApi("POST", `/api/admin/orders/${n.order.code}/confirm`, { override: true }, adminH)).status, 200);
    assert.equal((await row(adminApp.db, "SELECT confirmed_by FROM orders WHERE code=$1", [n.order.code])).confirmed_by, null);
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
