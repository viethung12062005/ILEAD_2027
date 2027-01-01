import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createApp } from "../src/server.js";
import { createMailer } from "../src/mail.js";
import { SITE } from "../src/catalog.js";
import { openDbForTest, closeTestDbs } from "./helpers.js";

/* Product decision: registration shows no QR, bank account or payment proof. The OC reviews the form first and e-mails a QR for the exact registration.
   This file runs with the real open list from site-config.js (helpers.js opens everything for the other tests). */
const SHIPPED = /openPackages:\s*(\[[^\]]*\])/.exec(fs.readFileSync(new URL("../site-config.js", import.meta.url), "utf8"));
const NOW = Date.parse("2026-12-12T10:00:00+07:00");
SITE.roundsNowOverride = "2026-12-12T10:00:00+07:00";
/* The rules clock sits between Round 1 and Round 2, where only the IDG round is open. */
const QUIET = Date.parse("2026-12-23T10:00:00+07:00");
let rulesClock = QUIET;
const ACCOUNT_NO = "7777000011112222", ACCOUNT_NAME = "SECRET HOLDER NAME";
const BANK_LITERALS = /7777000011112222|SECRET HOLDER NAME|qrUrl|qrCode|vietqr\.io|accountNo|accountName|beneficiary|addInfo/i;
let app, base, n = 0;
const mail = createMailer();

before(async () => {
  SITE.openPackages = JSON.parse(SHIPPED[1].replace(/'/g, '"'));
  app = createApp({
    env: { NODE_ENV: "test", PAYMENT_PROVIDER: "mock", BANK_ACCOUNT_NO: ACCOUNT_NO, BANK_ACCOUNT_NAME: ACCOUNT_NAME, ORDER_RATE_LIMIT: "1000", LOOKUP_RATE_LIMIT: "1000" },
    db: await openDbForTest(), mailer: mail, now: () => NOW, roundsNow: () => rulesClock
  });
  await new Promise((r) => app.server.listen(0, r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(async () => { app.server.close(); await closeTestDbs(); });

const call = async (method, path, body, headers = {}) => {
  const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, json, text };
};
const vnReg = (pkg, extra = {}, who = {}) => ({
  kind: "registration", customer: { name: `Person ${++n}`, email: `np${n}@example.org`, ...who },
  registration: { package: pkg, entity: "Hanoi", role: "Member", ...extra }
});
const idgReg = (extra = {}) => ({
  kind: "registration", customer: { name: `Intl ${++n}`, email: `npi${n}@example.org` }, registration: { package: "idg", nation: "Laos", ...extra }
});

test("the shipped always-open list is empty: every package, IDG included, follows its round", () => {
  assert.deepEqual([...SITE.openPackages], []);
  for (const id of ["full", "ocip", "half"]) assert.ok(SITE.packageDefs.find((d) => d.id === id).rounds.includes("round2"));
  const round = (id) => SITE.effectiveRounds(null, 0).find((r) => r.id === id);
  assert.deepEqual([...round("round2").packages], ["full", "half", "ocip"]);
  assert.deepEqual([...round("round3").packages], ["full", "half", "ocip", "night"]);
  assert.deepEqual([...round("extra").packages], ["full", "half", "night"]);
});

test("by server time, Vietnam time: Round 2 opens Full Delegate, OCIP and Half Delegate; Round 3 adds Award Night; Extra drops OCIP; Combo 3 and Early Bird stay closed", async () => {
  const timed = ["full", "full-south", "half", "half-south", "night", "ocip", "ocip-south"];
  const closed = { full: "round_closed", half: "round_closed", group3: "round_closed", night: "round_closed", early: "round_closed", ocip: "round_closed" };
  const state = async (iso) => {
    rulesClock = Date.parse(iso);
    const open = (await call("GET", "/api/registration/config", null, { "x-region": "vn" })).json.openPackages;
    const quoted = {};
    for (const pkg of Object.keys(closed)) {
      const q = await call("POST", "/api/quote", { registration: { package: pkg, form: "v2", half: "half1" } }, { "x-region": "vn" });
      quoted[pkg] = q.status === 200 ? "open" : q.json.code;
    }
    const night = await call("POST", "/api/orders", vnReg("night"), { "x-region": "vn" });
    const locked = await call("POST", "/api/orders", vnReg("early"), { "x-region": "vn" });
    assert.equal(locked.json.code, "round_closed", iso);
    if (iso >= "2027") for (const pkg of ["ocip", "ocip-south"]) {
      const r = await call("POST", "/api/orders", vnReg(pkg), { "x-region": "vn" });
      if (iso < "2027-01-06") assert.equal(r.status, 200, `${pkg} ${iso} ${r.text}`);
      else assert.equal(r.json.code, "round_closed", `${pkg} ${iso}`);
    }
    assert.equal((await call("POST", "/api/orders", idgReg(), { "x-region": "intl" })).status, 200, `idg ${iso}`);
    return { open: [...open].sort(), quoted, night: night.status };
  };
  try {
    for (const iso of ["2026-12-24T23:59:59+07:00", "2026-12-30T00:00:00+07:00", "2027-01-06T00:00:00+07:00", "2027-01-11T00:00:00+07:00"]) assert.deepEqual(await state(iso), { open: [], quoted: closed, night: 409 }, iso);
    for (const iso of ["2026-12-25T00:00:00+07:00", "2026-12-29T23:59:59+07:00"]) {
      assert.deepEqual(await state(iso), { open: timed.filter((id) => id !== "night"), quoted: { ...closed, full: "open", ocip: "open", half: "open" }, night: 409 }, iso);
    }
    for (const iso of ["2027-01-01T00:00:00+07:00", "2027-01-05T23:59:59+07:00"]) {
      assert.deepEqual(await state(iso), { open: timed, quoted: { ...closed, full: "open", ocip: "open", half: "open", night: "open" }, night: 200 }, iso);
    }
    for (const iso of ["2027-01-09T00:00:00+07:00", "2027-01-10T23:59:59+07:00"]) {
      assert.deepEqual(await state(iso), { open: timed.filter((id) => !id.startsWith("ocip")), quoted: { ...closed, full: "open", half: "open", night: "open" }, night: 200 }, iso);
    }
  } finally { rulesClock = QUIET; }
});

test("Combo 3 is closed during round 2: a complete group registration is refused, and listing it again is all it takes to reopen", async () => {
  const group = (pkg) => vnReg(pkg, { group_members: ["A One", "B Two", "C Three"] });
  rulesClock = Date.parse("2026-12-26T10:00:00+07:00");
  const settings = app.svc.roundSettings;
  try {
    for (const pkg of ["group3", "group3-south"]) {
      const o = await call("POST", "/api/orders", group(pkg), { "x-region": "vn" });
      assert.equal(o.status, 409, pkg); assert.equal(o.json.code, "round_closed", pkg);
      const q = await call("POST", "/api/quote", { registration: { package: pkg, form: "v2" } }, { "x-region": "vn" });
      assert.equal(q.json.code, "round_closed", `quote ${pkg}`);
    }
    await app.db.query("INSERT INTO registration_rounds (round_id, mode, packages) VALUES ('round2', 'auto', $1)", [JSON.stringify(["full", "half", "ocip", "night", "group3"])]);
    settings.invalidate();
    const r = await call("POST", "/api/orders", group("group3"), { "x-region": "vn" });
    assert.equal(r.status, 200, r.text);
  } finally { await app.db.query("DELETE FROM registration_rounds"); settings.invalidate(); rulesClock = QUIET; }
});

test("Vietnam registration is closed with the shipped list: orders and quotes answer round_closed", async () => {
  for (const pkg of ["early", "early-south", "ocip", "ocip-south", "group3"]) {
    const o = await call("POST", "/api/orders", vnReg(pkg), { "x-region": "vn" });
    assert.equal(o.status, 409, pkg); assert.equal(o.json.code, "round_closed", pkg);
    const q = await call("POST", "/api/quote", { registration: { package: pkg, form: "v2" } }, { "x-region": "vn" });
    assert.equal(q.json.code, "round_closed", `quote ${pkg}`);
  }
  assert.deepEqual((await call("GET", "/api/registration/config", null, { "x-region": "vn" })).json.openPackages, []);
  SITE.openPackages = ["early", "early-south", "ocip", "ocip-south", "idg"]; // the remaining tests cover those packages once they are open
});

test("no payment payload at registration creation for Vietnam and IDG, whatever payment method the body names", async () => {
  for (const [body, who] of [[vnReg("early"), "vn"], [vnReg("ocip"), "vn"], [idgReg(), "intl"], [idgReg({ nation: "Japan" }), "intl"]]) {
    for (const method of [undefined, "vietqr", "bank"]) {
      const r = await call("POST", "/api/orders", method ? { ...body, customer: { ...body.customer, email: `m${++n}@example.org` }, paymentMethod: method } : body, { "x-region": who });
      assert.equal(r.status, 200, r.text);
      assert.equal(r.json.payment, undefined);
      assert.equal(r.json.order.status, "IN_REVIEW");
      assert.equal(r.json.order.transferContent, null);
      assert.ok(r.json.order.code && r.json.order.amount > 0 && r.json.order.currency && r.json.pollToken);
      assert.match(r.json.next, /review/i);
      assert.doesNotMatch(r.text, BANK_LITERALS);
    }
  }
});

test("no bank field in any public response: config, rounds, quote, registration, lookup, status, payment, e-mail", async () => {
  const placed = await call("POST", "/api/orders", vnReg("early"), { "x-region": "vn" });
  const { code } = placed.json.order, email = `np${n}@example.org`, tok = { "X-Order-Token": placed.json.pollToken };
  const idg = await call("POST", "/api/orders", idgReg(), { "x-region": "intl" });
  const responses = [
    placed, idg,
    await call("GET", "/api/registration/config", null, { "x-region": "vn" }), await call("GET", "/api/registration/config", null, { "x-region": "intl" }),
    await call("GET", "/api/rounds", null, { "x-region": "vn" }), await call("GET", "/api/rounds", null, { "x-region": "intl" }),
    await call("POST", "/api/quote", { registration: { package: "early", form: "v2" } }, { "x-region": "vn" }),
    await call("POST", "/api/quote", { registration: { package: "idg", form: "v2" } }, { "x-region": "intl" }),
    await call("GET", `/api/orders/${code}?email=${email}`), await call("GET", `/api/orders/${code}/status`, null, tok), await call("GET", `/api/orders/${code}/payment`, null, tok),
    await call("GET", "/api/config"), await call("GET", "/api/slots")
  ];
  for (const r of responses) assert.doesNotMatch(r.text, BANK_LITERALS, r.text.slice(0, 120));
  assert.equal(responses[10].json.payment, null);
  for (const m of mail.sent ?? []) assert.doesNotMatch(`${m.subject}\n${m.text}`, BANK_LITERALS);
});

test("Early Bird and OCIP register without a code and without a quota", async () => {
  for (const pkg of ["early", "ocip", "early-south", "ocip-south"]) {
    for (let i = 0; i < 4; i++) {
      const r = await call("POST", "/api/orders", vnReg(pkg), { "x-region": "vn" });
      assert.equal(r.status, 200, r.text);
      assert.equal(r.json.order.voucherCode, undefined);
      assert.equal(r.json.order.amount, pkg.endsWith("south") ? 2850000 : 2900000);
    }
  }
  const q = await call("POST", "/api/quote", { registration: { package: "early", form: "v2" } }, { "x-region": "vn" });
  assert.equal(q.status, 200, q.text); assert.equal(q.json.amount, 2900000);
  for (const [pkg, code] of [["early", "NOPE"], ["ocip", "IDGTIER1"], ["early", "EARLYBIRD"]]) {
    const r = await call("POST", "/api/orders", vnReg(pkg, { voucher_code: code }), { "x-region": "vn" });
    assert.equal(r.status, 200, r.text); assert.equal(r.json.order.voucherCode, undefined); assert.equal(r.json.order.amount, 2900000);
    assert.equal(r.json.order.packageId, pkg);
    assert.equal(r.json.order.chargeAmount, 2900000);
    assert.ok(!r.json.order.earlyBird);
  }
  const cfg = (await call("GET", "/api/registration/config", null, { "x-region": "vn" })).json;
  assert.ok(cfg.packages.every((p) => p.needsVoucher === false));
  assert.equal(cfg.discountCodes, undefined);
});

test("Full, Half, Group of 3 and Award Night are closed by the open list: POST /api/orders and /api/quote refuse them with round_closed", async () => {
  for (const pkg of ["full", "full-south", "half", "half-south", "group3", "night"]) {
    const o = await call("POST", "/api/orders", vnReg(pkg, { half: "half1", group_members: ["A One", "B Two", "C Three"] }), { "x-region": "vn" });
    assert.equal(o.status, 409, pkg); assert.equal(o.json.code, "round_closed", pkg);
    const q = await call("POST", "/api/quote", { registration: { package: pkg, form: "v2", half: "half1" } }, { "x-region": "vn" });
    assert.equal(q.json.code, "round_closed", `quote ${pkg}`);
  }
  const cfg = (await call("GET", "/api/registration/config", null, { "x-region": "vn" })).json;
  assert.deepEqual(cfg.openPackages.sort(), ["early", "early-south", "ocip", "ocip-south"]);
  // reopening is a change of the list only
  SITE.openPackages.push("night");
  try { assert.equal((await call("POST", "/api/orders", vnReg("night"), { "x-region": "vn" })).status, 200); } finally { SITE.openPackages.pop(); }
});

test("the payment info in the config is per audience: Vietnam deadlines and fine, IDG days after the e-mail and fine", async () => {
  const vn = (await call("GET", "/api/registration/config", null, { "x-region": "vn" })).json;
  assert.equal(vn.payment.lateFineVnd, 400000);
  // the fixture also holds an Extra Round deadline before that round ends: it is never served
  assert.deepEqual(vn.payment.feeDeadlines.map((d) => d.label), ["before 23:59 on 24 December 2026", "before 23:59 on 30 December 2026"]);
  assert.doesNotMatch(JSON.stringify(vn), /450000|7000000|dueDaysAfterEmail/);
  const intl = (await call("GET", "/api/registration/config", null, { "x-region": "intl" })).json;
  assert.equal(intl.payment.dueDaysAfterEmail, 9); assert.equal(intl.payment.lateFineVnd, 450000); assert.equal(intl.payment.lateFineUsdApprox, 18);
  assert.doesNotMatch(JSON.stringify(intl), /feeDeadlines|400000|2900000/);
});
