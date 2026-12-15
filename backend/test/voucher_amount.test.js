import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { createMailer } from "../src/mail.js";
import { SITE } from "../src/catalog.js";
import { closeTestDbs, EARLY_BIRD_FIXTURE, openDbForTest } from "./helpers.js";

const NOW = Date.parse("2026-12-17T10:00:00+07:00");
const IDG_FEE = SITE.idg.feeVnd;
const EB = EARLY_BIRD_FIXTURE;
const CODES = { voucherCode: "IDGTIER1", discountCode: "DISC25" };
const REG_CODES = { voucher_code: "GRPPCT", discount_code: "QPCT" };
let app, base, nextPerson = 0;

before(async () => {
  app = createApp({
    env: { NODE_ENV: "test", PAYMENT_PROVIDER: "mock", ORDER_RATE_LIMIT: "200" },
    db: await openDbForTest(),
    mailer: createMailer(),
    now: () => NOW,
    roundsNow: () => NOW
  });
  await new Promise((resolve) => app.server.listen(0, resolve));
  base = `http://127.0.0.1:${app.server.address().port}`;
});

after(async () => {
  app?.server.close();
  await closeTestDbs();
});

async function post(path, body) {
  const response = await fetch(base + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  const json = await response.json();
  assert.equal(response.status, 200, JSON.stringify(json));
  assert.equal(json.error, undefined);
  return json;
}

function person(entity = "Hanoi") {
  const n = ++nextPerson;
  return {
    full_name: `Price Tester ${n}`, email: `price${n}@example.org`, phone: "0900000000",
    date_of_birth: "2003-05-17", gender: "Female", id_number: `0020${String(n).padStart(8, "0")}`,
    social_link: "https://facebook.com/someone", entity, function: "iGV", role: "Team Member",
    expected_role: "Team Leader", tshirt_size: "M", why_attend: "To learn.", contribution: "Plan.",
    agenda_expectation: "Good.", tribe_expectation: "People.", food_preference: "None", medical: "N/A",
    room_arrangement: "No preference", emergency_contact: "A Parent - 0900000000 - Mother", night_expectation: "Fun."
  };
}

function expectedLine(pkg, price, qty, half, early) {
  return {
    id: pkg.id, name: pkg.name, price, currency: "VND", qty,
    ...(half ? { half } : {}),
    ...(early ? { earlyBird: true, basePrice: IDG_FEE } : {})
  };
}

async function quote(registration, pkg, { price = pkg.price, qty = 1, early = false } = {}) {
  const clean = await post("/api/quote", { registration });
  const coded = await post("/api/quote", { ...CODES, registration: { ...registration, ...REG_CODES } });
  assert.deepEqual(coded, clean);
  assert.equal(coded.package, pkg.id);
  assert.equal(coded.name, pkg.name);
  assert.equal(coded.currency, "VND");
  assert.equal(coded.people, qty);
  assert.equal(coded.group, qty > 1);
  assert.equal(coded.basePerPerson, pkg.price);
  assert.equal(coded.perPerson, price);
  assert.equal(coded.discountPerPerson, pkg.price - price);
  assert.equal(coded.amount, price * qty);
  assert.equal(coded.amountMinor, coded.amount);
  assert.equal(coded.voucher, undefined);
  assert.equal(coded.discountCode, undefined);
  assert.deepEqual(coded.lines, [expectedLine(pkg, price, qty, registration.half, early)]);
  return coded;
}

async function place(customer, registration, priced, memo) {
  const result = await post("/api/orders", {
    ...CODES, kind: "registration", client_total: 1, customer, registration: { ...registration, ...REG_CODES }
  });
  const { order: savedRegistration } = result;
  assert.equal(result.payment, undefined);
  assert.equal(savedRegistration.packageId, priced.package);
  assert.equal(savedRegistration.orderCurrency, priced.currency);
  assert.equal(savedRegistration.amount, priced.amount);
  assert.equal(savedRegistration.amountMinor, priced.amountMinor);
  assert.equal(savedRegistration.chargeAmount, priced.amountMinor);
  assert.deepEqual(savedRegistration.items, priced.lines);
  assert.equal(savedRegistration.items.reduce((sum, item) => sum + item.price * item.qty, 0), savedRegistration.amount);
  assert.equal(savedRegistration.half, registration.half ?? null);
  assert.equal(savedRegistration.transferContent, null);
  assert.equal(savedRegistration.voucherCode, undefined);
  assert.equal(savedRegistration.discountCode, undefined);

  const { rows: [stored] } = await app.db.query(
    `SELECT o.amount, o.provider_amount, o.provider_currency, o.package_id, o.items_json,
            o.transfer_content, o.half_choice, o.voucher_code, o.idg_early_slot, r.data_json
     FROM registrations o JOIN registration_forms r ON r.registration_code = o.code WHERE o.code = $1`,
    [savedRegistration.code]
  );
  assert.equal(Number(stored.amount), priced.amountMinor);
  assert.equal(Number(stored.provider_amount), priced.amountMinor);
  assert.equal(stored.provider_currency, "vnd");
  assert.equal(stored.package_id, priced.package);
  assert.deepEqual(JSON.parse(stored.items_json), priced.lines);
  assert.equal(stored.half_choice, savedRegistration.half);
  assert.equal(stored.transfer_content, memo);
  assert.equal(stored.voucher_code, null);
  const data = JSON.parse(stored.data_json);
  assert.equal(data.package, priced.package);
  assert.equal(data.half, registration.half);
  assert.equal(data.voucher_code, undefined);
  assert.equal(data.discount_code, undefined);
  assert.equal(data.voucherCode, undefined);
  assert.equal(data.discountCode, undefined);
  return { order: savedRegistration, stored, data };
}

const labels = { full: "Full Delegate", half: "Half Delegate", early: "Early Bird", ocip: "OCIP" };
for (const pkg of SITE.packages.filter((p) => p.delegateType !== "idg" && !p.groupSize)) {
  for (const half of pkg.halfChoice ? SITE.halves.map((choice) => choice.id) : [undefined]) {
    test(`${pkg.id}${half ? ` (${half})` : ""} uses the Vietnam package price`, async () => {
      const south = pkg.region === "south";
      const entity = south ? "Danang" : "Hanoi";
      const { full_name: name, email } = person(entity);
      const registration = { package: pkg.id, entity, role: "Member", half };
      const label = pkg.halfChoice || pkg.base === "full"
        ? `${labels[pkg.base]} ${south ? "South" : "North"}`
        : labels[pkg.base];
      const priced = await quote(registration, pkg);
      const memo = label ? `ILEAD 2027 ${label} ${name} ${entity} Member` : null;
      const { order: savedRegistration, stored } = await place({ name, email }, registration, priced, memo);
      assert.equal(savedRegistration.earlyBird, undefined);
      assert.equal(stored.idg_early_slot, null);
    });
  }
}

for (const pkg of SITE.packages.filter((p) => p.groupSize)) {
  test(`${pkg.id} quotes and charges the undiscounted price for all three members`, async () => {
    const entity = pkg.region === "south" ? "Danang" : "Hanoi";
    const { full_name: name, email, phone, ...lead } = person(entity);
    const members = [person(entity), person(entity)];
    const registration = {
      ...lead, package: pkg.id, form: "v2", consent: true, ack_english: true, members
    };
    const priced = await quote(registration, pkg, { qty: 3 });
    const memo = `ILEAD 2027 Group 3 ${name} ${entity} ${lead.function}`;
    const { order: savedRegistration, data } = await place({ name, email, phone }, registration, priced, memo);
    assert.equal(priced.discountPerPerson, 0);
    assert.equal(savedRegistration.items[0].qty, 3);
    assert.equal(savedRegistration.items[0].basePrice, undefined);
    assert.equal(savedRegistration.amount, pkg.price * 3);
    assert.match(data.group_code, /^GRP[A-Z0-9]{6}$/);
    assert.deepEqual(data.members.map((member) => member.email), members.map((member) => member.email));
  });
}

test("a half delegate quote still requires a half choice when a code is sent", async () => {
  const response = await fetch(base + "/api/quote", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...CODES, registration: { package: "half", ...REG_CODES } })
  });
  assert.equal(response.status, 400);
  assert.equal((await response.json()).code, "half_required");
});

test("IDG uses the regular fee when Early Bird is disabled", async () => {
  const pkg = SITE.packages.find((p) => p.id === "idg");
  const { full_name: name, email } = person();
  const registration = { package: pkg.id, nation: "Laos" };
  const priced = await quote(registration, pkg, { price: IDG_FEE });
  const { order: savedRegistration, stored } = await place({ name, email }, registration, priced, `ILEAD 2027 Standard IDG ${name} Laos`);
  assert.equal(priced.earlyBird, undefined);
  assert.equal(priced.earlyBirdRemaining, undefined);
  assert.equal(savedRegistration.earlyBird, false);
  assert.equal(savedRegistration.items[0].basePrice, undefined);
  assert.equal(stored.idg_early_slot, null);
});

test("IDG uses the configured Early Bird fee and memo only while slots remain", async () => {
  SITE.idg.earlyBird = EB;
  try {
    const pkg = SITE.packages.find((p) => p.id === "idg");
    for (let claimed = 0; claimed <= EB.slots; claimed++) {
      const { full_name: name, email } = person();
      const registration = { package: pkg.id, nation: "Laos" };
      const early = claimed < EB.slots;
      const priced = await quote(registration, pkg, { price: early ? EB.feeVnd : IDG_FEE, early });
      const label = early ? EB.transferLabel : "Standard IDG";
      const { order: savedRegistration, stored } = await place({ name, email }, registration, priced, `ILEAD 2027 ${label} ${name} Laos`);
      assert.equal(priced.earlyBird, early);
      assert.equal(priced.earlyBirdRemaining, EB.slots - claimed);
      assert.equal(savedRegistration.earlyBird, early);
      assert.equal(savedRegistration.items[0].earlyBird, early || undefined);
      assert.equal(savedRegistration.items[0].basePrice, early ? IDG_FEE : undefined);
      assert.equal(stored.idg_early_slot, early ? claimed + 1 : null);
    }
  } finally {
    SITE.idg.earlyBird = null;
  }
});
