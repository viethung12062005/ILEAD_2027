import { test, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { createMailer } from "../src/mail.js";
import { SITE } from "../src/catalog.js";
import { openDbForTest, closeTestDbs, EARLY_BIRD_FIXTURE } from "./helpers.js";

/* Admin: move an IDG registration between Standard, Discount 25% (disc25, 3 slots) and Discount 15% (disc15, 6 slots)
   (PATCH /api/admin/orders/:code { discountTier, confirm }). Fake numbers: the tier fees are derived from the fixture base fee. */
SITE.roundsNowOverride = "2026-12-17T10:00:00+07:00";
const NOW = Date.parse("2026-12-17T10:00:00+07:00");
const ADMIN = "admin-token-for-tests";
const AUTH = { Authorization: `Bearer ${ADMIN}` };
const FEE = SITE.idg.feeVnd;
const TIERS = { disc25: { slots: 3, feeVnd: Math.round(FEE * 0.75), transferLabel: "DISC25" }, disc15: { slots: 6, feeVnd: Math.round(FEE * 0.85), transferLabel: "DISC15" } };
let app, base, n = 0;

before(async () => {
  app = createApp({
    env: { NODE_ENV: "test", PAYMENT_PROVIDER: "mock", PAYMENT_MODE: "manual", BANK_ACCOUNT_NO: "0000000000", BANK_ACCOUNT_NAME: "TEST ACCOUNT",
      ADMIN_TOKEN: ADMIN, ORDER_RATE_LIMIT: "1000", LOOKUP_RATE_LIMIT: "1000", ADMIN_RATE_LIMIT: "1000", AUTH_IP_RATE_LIMIT: "1000" },
    db: await openDbForTest(), mailer: createMailer(), now: () => NOW, roundsNow: () => NOW
  });
  await new Promise((r) => app.server.listen(0, r));
  base = `http://127.0.0.1:${app.server.address().port}`;
  SITE.idg.discounts = TIERS;
});
after(async () => { SITE.idg.discounts = null; SITE.idg.earlyBird = null; app.server.close(); await closeTestDbs(); });
afterEach(async () => { SITE.idg.discounts = TIERS; SITE.idg.earlyBird = null; await app.db.query("UPDATE registrations SET idg_early_slot=NULL, idg_discount_tier=NULL"); });

const call = async (method, path, body, headers = {}) => {
  const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, json, text };
};
const admin = (method, path, body) => call(method, path, body, AUTH);
const place = async (name = `Tier Person ${++n}`, nation = "Laos") => {
  const r = await call("POST", "/api/orders", { kind: "registration", paymentMethod: "bank", customer: { name, email: `tier${++n}@example.org` }, registration: { package: "idg", nation } }, { "x-region": "intl" });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.order.amount, FEE); // public registration always pays the base fee
  return r.json.order.code;
};
const tier = (code, discountTier, extra = {}) => admin("PATCH", `/api/admin/orders/${code}`, { discountTier, note: "test", ...extra });
const row = async (code) => (await app.db.query("SELECT amount, items_json, transfer_content, idg_early_slot AS slot, idg_discount_tier AS tier, status FROM registrations WHERE code=$1", [code])).rows[0];
const held = async (t) => (await app.db.query("SELECT idg_early_slot AS s FROM registrations WHERE idg_early_slot IS NOT NULL AND COALESCE(idg_discount_tier,'disc25')=$1 ORDER BY 1", [t])).rows.map((r) => r.s);
const choices = async (code) => (await admin("GET", `/api/admin/orders/${code}/edit`)).json;

test("GET edit lists Standard, Discount 25% and Discount 15% with their fees and remaining slots", async () => {
  const code = await place();
  const c = await choices(code);
  assert.deepEqual(c.discounts, { current: "standard", baseAmount: FEE, paid: false, tiers: [
    { id: "standard", name: "Standard", amount: FEE, slots: null, remaining: null, available: true },
    { id: "disc25", name: "Discount 25%", amount: TIERS.disc25.feeVnd, slots: 3, remaining: 3, available: true },
    { id: "disc15", name: "Discount 15%", amount: TIERS.disc15.feeVnd, slots: 6, remaining: 6, available: true }
  ] });
  assert.equal(c.earlyBird.amount, TIERS.disc25.feeVnd);
  assert.equal((await tier(code, "disc15")).status, 200);
  const c2 = await choices(code);
  assert.equal(c2.discounts.current, "disc15");
  assert.deepEqual(c2.discounts.tiers.map((t) => t.remaining), [null, 3, 5]);
  assert.equal(c2.earlyBird.active, false);
});

test("switch up, across, and back to Standard: amount, transfer label, slots and audit follow", async () => {
  const code = await place("Le Xuan Tung", "Vietnam");
  assert.equal((await row(code)).transfer_content, "ILEAD 2027 Standard IDG Le Xuan Tung Vietnam");
  let r = await tier(code, "disc25");
  assert.equal(r.status, 200, r.text);
  let o = await row(code);
  assert.equal(Number(o.amount), TIERS.disc25.feeVnd); assert.equal(o.slot, 1); assert.equal(o.tier, "disc25");
  assert.equal(o.transfer_content, "ILEAD 2027 DISC25 Le Xuan Tung Vietnam");
  assert.equal(r.json.order.discountTier, "disc25"); assert.equal(r.json.order.earlyBird, true);
  r = await tier(code, "disc15");
  assert.equal(r.status, 200, r.text);
  o = await row(code);
  assert.equal(Number(o.amount), TIERS.disc15.feeVnd); assert.equal(o.slot, 1); assert.equal(o.tier, "disc15");
  assert.equal(o.transfer_content, "ILEAD 2027 DISC15 Le Xuan Tung Vietnam");
  assert.deepEqual(await held("disc25"), []); // the old slot was released in the same step
  const item = JSON.parse(o.items_json)[0];
  assert.equal(item.price, TIERS.disc15.feeVnd); assert.equal(item.discountTier, "disc15"); assert.equal(item.basePrice, FEE);
  r = await tier(code, "standard");
  assert.equal(r.status, 200, r.text);
  o = await row(code);
  assert.equal(Number(o.amount), FEE); assert.equal(o.slot, null); assert.equal(o.tier, null);
  assert.equal(o.transfer_content, "ILEAD 2027 Standard IDG Le Xuan Tung Vietnam");
  const it2 = JSON.parse(o.items_json)[0];
  assert.equal(it2.earlyBird, undefined); assert.equal(it2.discountTier, undefined); assert.equal(it2.basePrice, undefined);
  assert.deepEqual(await held("disc15"), []);
  const log = (await app.db.query("SELECT changes, note FROM registration_edits WHERE registration_code=$1 AND kind='package' ORDER BY id", [code])).rows.map((x) => JSON.parse(x.changes));
  assert.deepEqual(log.map((l) => [l.discount.from, l.discount.to]), [["standard", "disc25"], ["disc25", "disc15"], ["disc15", "standard"]]);
  assert.deepEqual(log[1].discount, { from: "disc25", to: "disc15", fromSlot: 1, toSlot: 1 });
  assert.deepEqual(log[1].amount, { from: TIERS.disc25.feeVnd, to: TIERS.disc15.feeVnd });
  const adj = (await admin("GET", `/api/admin/orders/${code}/adjustments`)).json.adjustments;
  assert.equal(adj.length, 3);
  assert.deepEqual(adj.map((a) => a.changeDetails.discount.to).sort(), ["disc15", "disc25", "standard"]);
});

test("slot limits: 3 for disc25, 6 for disc15, each counted separately; a full tier is refused and nothing changes", async () => {
  const codes = []; for (let i = 0; i < 10; i++) codes.push(await place());
  for (const c of codes.slice(0, 3)) assert.equal((await tier(c, "disc25")).status, 200);
  for (const c of codes.slice(3, 9)) assert.equal((await tier(c, "disc15")).status, 200);
  assert.deepEqual(await held("disc25"), [1, 2, 3]); assert.deepEqual(await held("disc15"), [1, 2, 3, 4, 5, 6]);
  for (const t of ["disc25", "disc15"]) {
    const r = await tier(codes[9], t);
    assert.equal(r.status, 409); assert.equal(r.json.code, "discount_full"); assert.match(r.json.error || r.json.message || r.text, /slot is left/);
  }
  const o = await row(codes[9]);
  assert.equal(Number(o.amount), FEE); assert.equal(o.slot, null);
  assert.equal((await app.db.query("SELECT count(*)::int AS n FROM registration_edits WHERE registration_code=$1", [codes[9]])).rows[0].n, 0);
  const c = await choices(codes[9]);
  assert.deepEqual(c.discounts.tiers.map((t) => [t.id, t.remaining, t.available]), [["standard", null, true], ["disc25", 0, false], ["disc15", 0, false]]);
  // a holder switching to a full tier keeps its own place
  const r = await tier(codes[0], "disc15");
  assert.equal(r.status, 409);
  const keep = await row(codes[0]);
  assert.equal(keep.tier, "disc25"); assert.equal(keep.slot, 1); assert.equal(Number(keep.amount), TIERS.disc25.feeVnd);
  // releasing one frees it for the next
  assert.equal((await tier(codes[3], "standard")).status, 200);
  assert.equal((await tier(codes[9], "disc15")).status, 200);
  assert.equal((await row(codes[9])).slot, 1); // codes[3] held disc15 slot 1
});

test("parallel switches never oversell: 10 registrations race for 6 disc15 slots", async () => {
  const codes = []; for (let i = 0; i < 10; i++) codes.push(await place());
  const rs = await Promise.all(codes.map((c) => tier(c, "disc15")));
  assert.equal(rs.filter((r) => r.status === 200).length, 6);
  assert.deepEqual(rs.filter((r) => r.status !== 200).map((r) => r.json.code), Array(4).fill("discount_full"));
  assert.deepEqual(await held("disc15"), [1, 2, 3, 4, 5, 6]);
  // mixed: both tiers at once, plus moves between them
  await app.db.query("UPDATE registrations SET idg_early_slot=NULL, idg_discount_tier=NULL");
  const more = []; for (let i = 0; i < 12; i++) more.push(await place());
  const rs2 = await Promise.all(more.map((c, i) => tier(c, i % 2 ? "disc25" : "disc15")));
  assert.equal(rs2.filter((r) => r.status === 200).length, 3 + 6);
  assert.equal((await held("disc25")).length, 3); assert.equal((await held("disc15")).length, 6);
  assert.equal(new Set(await held("disc15")).size, 6);
});

test("legacy config: only PRIVATE.idg.earlyBird present = the disc25 tier; disc15 is not offered", async () => {
  SITE.idg.discounts = null; SITE.idg.earlyBird = EARLY_BIRD_FIXTURE;
  const code = await place();
  const c = await choices(code);
  assert.deepEqual(c.discounts.tiers.map((t) => t.id), ["standard", "disc25"]);
  assert.equal(c.discounts.tiers[1].amount, EARLY_BIRD_FIXTURE.feeVnd); assert.equal(c.discounts.tiers[1].remaining, EARLY_BIRD_FIXTURE.slots);
  const r15 = await tier(code, "disc15");
  assert.equal(r15.status, 409); assert.equal(r15.json.code, "early_bird_unavailable");
  assert.equal((await tier(code, "disc25")).status, 200);
  assert.equal(Number((await row(code)).amount), EARLY_BIRD_FIXTURE.feeVnd);
  assert.match((await row(code)).transfer_content, /^ILEAD 2027 DISC25 /);
  // a row from before the migration (slot, no tier) counts as disc25
  const other = await place();
  await app.db.query("UPDATE registrations SET idg_early_slot=2, idg_discount_tier=NULL WHERE code=$1", [other]);
  assert.equal((await choices(code)).discounts.tiers[1].remaining, EARLY_BIRD_FIXTURE.slots - 2);
  assert.equal((await choices(other)).discounts.current, "disc25");
  // everything off: no choices at all
  SITE.idg.earlyBird = null;
  assert.equal((await choices(code)).discounts, undefined);
});

test("a paid registration needs confirm:true; the difference is recorded, not moved, and the audit says so", async () => {
  const code = await place("Paid Person", "Laos");
  assert.equal((await admin("POST", `/api/admin/orders/${code}/confirm`, { by: "t", override: true })).status, 200);
  const refused = await tier(code, "disc15");
  assert.equal(refused.status, 409); assert.equal(refused.json.code, "confirm_required");
  assert.match(refused.json.error || refused.json.message || refused.text, /already paid/);
  let o = await row(code);
  assert.equal(Number(o.amount), FEE); assert.equal(o.slot, null); assert.equal(o.status, "PAID");
  assert.equal((await tier(code, "disc15", { confirm: "yes" })).status, 400);
  const r = await tier(code, "disc15", { confirm: true });
  assert.equal(r.status, 200, r.text);
  assert.ok(r.json.warnings.includes("refund_needed"));
  o = await row(code);
  assert.equal(o.status, "PAID"); assert.equal(Number(o.amount), TIERS.disc15.feeVnd); assert.equal(o.tier, "disc15");
  const adj = (await app.db.query("SELECT kind, amount, status FROM registration_adjustments WHERE registration_code=$1", [code])).rows;
  assert.equal(adj.length, 1); assert.equal(adj[0].kind, "refund"); assert.equal(Number(adj[0].amount), FEE - TIERS.disc15.feeVnd);
  const log = JSON.parse((await app.db.query("SELECT changes FROM registration_edits WHERE registration_code=$1 AND kind='package'", [code])).rows[0].changes);
  assert.deepEqual(log.discount, { from: "standard", to: "disc15", fromSlot: null, toSlot: 1, paid: true, confirmed: true });
  // and back: a top-up this time, confirm needed again
  assert.equal((await tier(code, "standard")).json.code, "confirm_required");
  const back = await tier(code, "standard", { confirm: true });
  assert.ok(back.json.warnings.includes("topup_needed"));
  assert.equal((await choices(code)).discounts.paid, true);
});

test("validation: unknown tier, both fields, same tier, expired and cancelled registrations", async () => {
  const code = await place();
  assert.equal((await tier(code, "disc50")).status, 400);
  assert.equal((await admin("PATCH", `/api/admin/orders/${code}`, { discountTier: "disc15", earlyBird: true })).status, 400);
  assert.equal((await tier(code, "standard")).json.code, "same_tier");
  assert.equal((await tier(code, "disc25")).status, 200);
  assert.equal((await tier(code, "disc25")).json.code, "same_tier");
  assert.equal((await admin("PATCH", `/api/admin/orders/${code}`, { earlyBird: true })).json.code, "already_early_bird");
  // legacy switch still maps true = disc25, false = standard
  assert.equal((await admin("PATCH", `/api/admin/orders/${code}`, { earlyBird: false })).status, 200);
  assert.equal((await row(code)).tier, null);
  const exp = await place(); await app.db.query("UPDATE registrations SET status='EXPIRED' WHERE code=$1", [exp]);
  assert.equal((await tier(exp, "disc15")).json.code, "not_editable");
  const can = await place(); await app.db.query("UPDATE registrations SET status='CANCELLED', cancelled_at=now() WHERE code=$1", [can]);
  assert.equal((await tier(can, "disc15")).json.code, "not_editable");
});

test("a Vietnam registration is refused and gets no discount data", async () => {
  const r = await call("POST", "/api/orders", { kind: "registration", customer: { name: "Vn Person", email: "vn-tier@example.org", phone: "0900000000" }, registration: { package: "early", entity: "Hanoi", role: "Member" } }, { "x-region": "vn" });
  assert.equal(r.status, 200, r.text);
  assert.equal((await tier(r.json.order.code, "disc15")).json.code, "early_bird_not_supported");
  assert.equal((await choices(r.json.order.code)).discounts, undefined);
});

test("cancelling a discounted registration frees its slot and tier; the public pages never show a discount", async () => {
  const code = await place();
  assert.equal((await tier(code, "disc15")).status, 200);
  const pub = await call("POST", "/api/quote", { registration: { package: "idg", form: "v2" } }, { "x-region": "intl" });
  assert.equal(pub.json.amount, FEE);
  for (const needle of [String(TIERS.disc15.feeVnd), String(TIERS.disc25.feeVnd), "DISC15", "disc15"]) assert.ok(!pub.text.includes(needle), needle);
  await app.db.query("UPDATE registrations SET expires_at = to_timestamp($2 / 1000.0) WHERE code=$1", [code, NOW - 86400000]);
  assert.equal((await tier(code, "disc25")).json.code, "not_editable"); // the sweep expires it first
  const o = await row(code);
  assert.equal(o.status, "EXPIRED"); assert.equal(o.slot, null); assert.equal(o.tier, null);
  assert.deepEqual(await held("disc15"), []);
});

test("dashboard reports IDG discount tier used/total/remaining slots accurately", async () => {
  const c1 = await place("Dash One", "Thailand");
  const c2 = await place("Dash Two", "Malaysia");
  assert.equal((await tier(c1, "disc25")).status, 200);
  assert.equal((await tier(c2, "disc15")).status, 200);
  const d = await admin("GET", "/api/admin/dashboard");
  assert.equal(d.status, 200, d.text);
  assert.deepEqual(d.json.idgDiscounts, [
    { id: "disc25", name: "Discount 25%", total: 3, used: 1, remaining: 2 },
    { id: "disc15", name: "Discount 15%", total: 6, used: 1, remaining: 5 }
  ]);
});
