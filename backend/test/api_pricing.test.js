import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { openDbForTest as openDb, closeTestDbs, EARLY_BIRD_FIXTURE } from "./helpers.js";
const row = async (db, sql, params = []) => (await db.query(sql, params)).rows[0];
import { createMailer } from "../src/mail.js";
import { SITE } from "../src/catalog.js";

// Fees come from the site config, never hard-coded: the full delegate package (north).
const FULL_PRICE = SITE.packages.find((p) => p.id === "full").price;

/* Round windows use their own clock so the promo clock below can stay in early December. Default: Round 1 / Combo 3 (17 Dec 2026).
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
/* ==================== Rounds, Half, Award Night, Combo 3, transfer content ==================== */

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
  const stored = JSON.parse((await row(app.db, "SELECT data_json FROM registration_forms WHERE registration_code=$1", [wrong.json.order.code])).data_json);
  assert.equal(stored.voucher_code, undefined);
  assert.equal((await api("POST", "/api/orders", reg("full", { voucher_code: "IDGTIER1" }))).status, 200);
  assert.equal((await api("POST", "/api/vouchers/validate", { code: "X", package: "full" })).status, 404);
  assert.equal((await api("GET", "/api/slots")).json.voucherSlots, undefined);
});

test("Half Delegate: first or second half is required and stored on the registration", async () => {
  const miss = await api("POST", "/api/orders", reg("half"));
  assert.equal(miss.status, 400); assert.equal(miss.json.code, "half_required");
  assert.equal((await api("POST", "/api/orders", reg("half", { half: "half3" }))).json.code, "half_required");
  const h1 = await api("POST", "/api/orders", reg("half", { half: "half1" }));
  assert.equal(h1.status, 200); assert.equal(h1.json.order.half, "half1"); assert.equal(h1.json.order.amount, 1700000);
  const h2 = await api("POST", "/api/orders", reg("half-south", { half: "half2" }));
  assert.equal(h2.json.order.half, "half2"); assert.equal(h2.json.order.amount, 1650000);
  assert.equal((await row(app.db, "SELECT half_choice FROM registrations WHERE code=$1", [h2.json.order.code])).half_choice, "half2");
  // a full delegate never carries a half
  const f = await api("POST", "/api/orders", reg("full", { half: "half1" }));
  assert.equal(f.json.order.half, null);
  assert.equal(SITE.halves.map((h) => h.id).join(), "half1,half2");
});

test("a stale IDG voucher_code never changes the price, the currency or blocks a second registration, and the quote ignores a code", async () => {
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

test("Award Night is an ordinary package: it has no T-shirt, half or group, and /api/me treats it like any other registration", async () => {
  const email = "night-only@example.org";
  const r = await api("POST", "/api/orders", reg("night", { tshirt_size: "M", half: "half1", group_code: "ABCD" }, { name: "Night Guest", email }));
  assert.equal(r.status, 200);
  assert.equal(r.json.order.amount, 700000);
  assert.equal(r.json.order.half, null);
  const data = JSON.parse((await row(app.db, "SELECT data_json FROM registration_forms WHERE registration_code=$1", [r.json.order.code])).data_json);
  assert.equal(data.tshirt_size, undefined); assert.equal(data.half, undefined); assert.equal(data.group_code, undefined);
  assert.equal(r.json.payment, undefined); assert.equal(r.json.order.transferContent, null);
  await app.svc.confirmManual(r.json.order.code, { override: true });
  assert.equal((await api("POST", "/api/orders", reg("night", { voucher_code: "OCIP" }))).status, 200); // a code is never read
  assert.equal((await api("GET", `/api/orders/${r.json.order.code}?email=${email}`)).json.order.status, "PAID");
  // Night is an ordinary package: /api/me gives one of the paid registrations of this e-mail, and lists them all
  const delegate = await api("POST", "/api/orders", reg("full", {}, { name: "Del Egate", email }));
  await app.svc.confirmManual(delegate.json.order.code, { override: true });
  const link = (await api("POST", "/api/auth/request", { email })).json.devLink;
  const s = (await api("POST", "/api/auth/verify", { token: link.split("verify=")[1] })).json.session;
  const me = (await api("GET", "/api/me", null, { Authorization: `Bearer ${s}` })).json;
  assert.ok([r.json.order.code, delegate.json.order.code].includes(me.registration.orderCode));
  assert.ok(me.orders.some((o) => o.code === delegate.json.order.code) && me.orders.some((o) => o.code === r.json.order.code));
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
  assert.equal(c("full").content, "ILEAD 2027 Full Delegate Nguyen Van A Hanoi OCP");
  assert.equal(c("full-south").content, "ILEAD 2027 Full Delegate Nguyen Van A Hanoi OCP");
  assert.equal(c("half").content, "ILEAD 2027 Half Delegate Nguyen Van A Hanoi OCP");
  assert.equal(c("half-south").content, "ILEAD 2027 Half Delegate Nguyen Van A Hanoi OCP");
  assert.equal(c("early").content, "ILEAD 2027 Early Bird Nguyen Van A Hanoi OCP");
  assert.equal(c("ocip-south").content, "ILEAD 2027 OCIP Nguyen Van A Hanoi OCP");
  assert.equal(c("group3").content, "ILEAD 2027 Combo 3 Nguyen Van A Hanoi OCP");
  assert.equal(c("idg").content, "ILEAD 2027 Standard IDG Nguyen Van A Vietnam");
  assert.deepEqual(c("idg").keys.map((k) => k), [normalizeContent("ILEAD 2027 Standard IDG Nguyen Van A Vietnam"), normalizeContent("ILEAD 2027 Standard IDG Package Nguyen Van A Vietnam")]);
  assert.equal(c("idg", {}, "DISC25").content, "ILEAD 2027 DISC25 Nguyen Van A Vietnam");
  assert.equal(c("idg", {}, "DISC15").content, "ILEAD 2027 DISC15 Nguyen Van A Vietnam");
  assert.equal(c("night").content, "ILEAD 2027 Award Night Nguyen Van A Hanoi OCP");
  assert.equal(c("full", { lc: "", fn: "" }).content, "ILEAD 2027 Full Delegate Nguyen Van A");
  assert.equal(buildTransferContent({ pkg: pkgOf("full"), name: "Nguyen Van A", lc: "Hanoi", fn: "OCP" }, "late").content, "ILEAD 2027 Late Full Delegate Nguyen Van A Hanoi OCP");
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

test("IDG registration: VND amount, no payment payload, review message by e-mail, the stored transfer content only for the admin", async () => {
  await startAdminApp();
  try {
    const r = await aApi("POST", "/api/orders", reg("idg", { nation: "Laos", voucher_code: "IDGTIER1" }, { name: "Mai Lao", email: "bank1@example.org" }, { paymentMethod: "bank" }));
    assert.equal(r.status, 200); // the stale code is ignored
    assert.equal(r.json.order.amount, 7000000); assert.equal(r.json.order.voucherCode, undefined);
    const { order: savedRegistration } = r.json;
    assert.equal(r.json.payment, undefined); assert.ok(r.json.next && r.json.pollToken);
    assert.equal(savedRegistration.status, "IN_REVIEW"); assert.equal(savedRegistration.stage, "in_review");
    assert.equal(savedRegistration.orderCurrency, "VND"); assert.equal(savedRegistration.amount, 7000000); assert.equal(savedRegistration.chargeAmount, 7000000);
    assert.equal(savedRegistration.transferContent, null);
    assert.equal(aMailer.sent.length, 0);
    const adminRow = (await aApi("GET", "/api/admin/orders?stage=in_review", null, adminH)).json.orders.find((o) => o.code === savedRegistration.code);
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
      ...aMailer.sent.map((mail) => mail.text)];
    for (const text of seen) assert.doesNotMatch(text, /000111|TEST HOLDER|TEST BANK|REF1/);
  } finally { Object.assign(SITE.idg.account, saved); adminApp.server.close(); }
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

test("IDG registrations carry exact VND integers", async () => {
  const withCode = await api("POST", "/api/orders", reg("idg", { nation: "Laos", voucher_code: "IDGTIER2" }, {}, { paymentMethod: "bank" }));
  assert.equal(withCode.json.order.amount, 7000000); assert.equal(withCode.json.order.chargeAmount, 7000000);
  assert.equal(withCode.json.order.items[0].price, 7000000); assert.equal(withCode.json.order.items[0].currency, "VND");
  assert.equal(withCode.json.order.items[0].basePrice, undefined); assert.equal(withCode.json.order.items[0].voucher, undefined);

  const std = await api("POST", "/api/orders", reg("idg", { nation: "Laos" }, {}, { paymentMethod: "bank" }));
  assert.equal(std.json.order.amount, 7000000);
});

test("IDG Early Bird: registering pays the regular fee; the admin grant sets the fixed fee and DISC25 transfer content", async () => {
  const EB = EARLY_BIRD_FIXTURE;
  SITE.idg.earlyBird = { ...EB, slots: 1 };
  await startAdminApp();
  try {
    const early = await aApi("POST", "/api/orders", reg("idg", { nation: "Laos", voucher_code: "IDGTIER1" }, { name: "Eb Lao", email: "eb-api1@example.org" }, { paymentMethod: "bank" }));
    assert.equal(early.status, 200, JSON.stringify(early.json));
    const o = early.json.order;
    assert.equal(o.amount, SITE.idg.feeVnd); assert.equal(o.chargeAmount, SITE.idg.feeVnd);
    assert.equal(o.orderCurrency, "VND"); assert.equal(o.voucherCode, undefined);
    assert.equal(o.earlyBird, false); assert.equal(o.items[0].basePrice, undefined); assert.equal(o.items[0].earlyBird, undefined);
    assert.equal(aMailer.sent.length, 0);
    const granted = await aApi("PATCH", `/api/admin/orders/${o.code}`, { earlyBird: true, note: "test" }, adminH);
    assert.equal(granted.status, 200, JSON.stringify(granted.json));
    assert.equal(granted.json.order.amount, EB.feeVnd); assert.equal(granted.json.order.earlyBird, true);
    assert.equal(granted.json.order.items[0].basePrice, SITE.idg.feeVnd); assert.equal(granted.json.order.items[0].earlyBird, true);
    const adminRow = (await aApi("GET", "/api/admin/orders?stage=in_review", null, adminH)).json.orders.find((x) => x.code === o.code);
    assert.equal(adminRow.transferContent, "ILEAD 2027 DISC25 Eb Lao Laos"); assert.equal(adminRow.earlyBird, true); assert.equal(adminRow.voucherCode, undefined);
    const next = await aApi("POST", "/api/orders", reg("idg", { nation: "Laos" }, { name: "Reg Lao", email: "eb-api2@example.org" }, { paymentMethod: "bank" }));
    assert.equal(next.json.order.amount, SITE.idg.feeVnd); assert.equal(next.json.order.earlyBird, false);
    assert.equal(aMailer.sent.length, 0);
    const full = await aApi("PATCH", `/api/admin/orders/${next.json.order.code}`, { earlyBird: true, note: "test" }, adminH);
    assert.equal(full.status, 409); assert.equal(full.json.code, "early_bird_full"); // the single slot is taken
  } finally { SITE.idg.earlyBird = null; adminApp.server.close(); }
});
