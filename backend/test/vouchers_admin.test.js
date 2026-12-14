import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { createMailer } from "../src/mail.js";
import { SITE } from "../src/catalog.js";
import { seed } from "../src/db.js";
import { openDbForTest, makeDbForTest, closeTestDbs } from "./helpers.js";

SITE.roundsNowOverride = "2026-12-17T10:00:00+07:00";
const ADMIN = "admin-token-for-tests";
const AUTH = { Authorization: `Bearer ${ADMIN}` };
let app, base, db;

before(async () => {
  db = await openDbForTest();
  app = createApp({
    env: { NODE_ENV: "test", PAYMENT_PROVIDER: "mock", ADMIN_TOKEN: ADMIN, ORDER_RATE_LIMIT: "1000", LOOKUP_RATE_LIMIT: "1000", ADMIN_RATE_LIMIT: "1000" },
    db, mailer: createMailer(), now: () => Date.parse("2026-12-17T10:00:00+07:00"), roundsNow: () => Date.parse("2026-12-17T10:00:00+07:00")
  });
  await new Promise((r) => app.server.listen(0, r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(async () => { app.server.close(); await closeTestDbs(); });

const call = async (method, path, body, headers = AUTH) => {
  const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json(), cache: r.headers.get("cache-control") };
};
const mk = (over = {}) => ({ code: "T-DISC", label: "Test", type: "percent", percent: 10, appliesTo: ["full"], delegateTypes: ["vn"], quota: 2, validFrom: "2026-12-12", validUntil: "2026-12-31", ...over });
let n = 0;
const reg = (pkg, voucher, extra = {}) => call("POST", "/api/orders", {
  kind: "registration", customer: { name: "Test Person", email: `va${++n}@example.org` }, registration: { package: pkg, voucher_code: voucher, ...extra }
}, {});

test("auth: 404 without ADMIN_TOKEN, 401 with a wrong one, no-store on answers", async () => {
  for (const [m, p] of [["GET", "/api/admin/vouchers"], ["POST", "/api/admin/vouchers"], ["GET", "/api/admin/voucher-options"], ["PATCH", "/api/admin/vouchers/OCIP"], ["POST", "/api/admin/vouchers/bulk"]]) {
    const r = await call(m, p, m === "GET" ? null : {}, { Authorization: "Bearer wrong" });
    assert.equal(r.status, 401, `${m} ${p}`);
  }
  const noAdmin = createApp({ env: { NODE_ENV: "test" }, db: makeDbForTest() });
  await new Promise((r) => noAdmin.server.listen(0, r));
  try {
    const r = await fetch(`http://127.0.0.1:${noAdmin.server.address().port}/api/admin/vouchers`, { headers: AUTH });
    assert.equal(r.status, 404);
  } finally { noAdmin.server.close(); }
  const ok = await call("GET", "/api/admin/vouchers");
  assert.equal(ok.status, 200); assert.equal(ok.cache, "no-store");
});

test("seed inserts missing codes and never overwrites an admin edit or the used count", async () => {
  const p = await call("PATCH", "/api/admin/vouchers/IDGTIER1", { quota: 9, label: "Edited", active: false, by: "tester" });
  assert.equal(p.status, 200);
  await db.query("UPDATE vouchers SET used = 2 WHERE code='IDGTIER1'");
  SITE.vouchers.push({ code: "SEED-NEW", label: "Seeded", type: "unlock", appliesTo: ["full"], delegateTypes: ["vn"], regions: null, quota: 5, validFrom: "2026-12-12", validUntil: "2026-12-31" });
  try {
    await seed(db); await seed(db);
  } finally { SITE.vouchers.pop(); }
  const list = (await call("GET", "/api/admin/vouchers")).json.vouchers;
  const d = list.find((v) => v.code === "IDGTIER1");
  assert.equal(d.quota, 9); assert.equal(d.label, "Edited"); assert.equal(d.active, false); assert.equal(d.used, 2); assert.equal(d.updatedBy, "tester");
  assert.equal(list.find((v) => v.code === "SEED-NEW").quota, 5);
  await call("PATCH", "/api/admin/vouchers/IDGTIER1", { active: true, quota: 3 });
  await db.query("UPDATE vouchers SET used = 0 WHERE code='IDGTIER1'");
});

test("list shape, create (201), duplicate 409, patch, unknown 404", async () => {
  const c = await call("POST", "/api/admin/vouchers", mk({ code: "t-disc", by: "me" }));
  assert.equal(c.status, 201); assert.equal(c.json.voucher.code, "T-DISC");
  assert.deepEqual(Object.keys(c.json.voucher).sort(), ["active", "amountOff", "appliesTo", "code", "delegateTypes", "entities", "label", "left", "percent", "price", "quota", "regions", "type", "updatedAt", "updatedBy", "used", "validFrom", "validUntil"]);
  assert.equal(c.json.voucher.left, 2); assert.equal(c.json.voucher.updatedBy, "me");
  const dup = await call("POST", "/api/admin/vouchers", mk());
  assert.equal(dup.status, 409); assert.equal(dup.json.code, "voucher_exists");
  const p = await call("PATCH", "/api/admin/vouchers/T-DISC", { percent: 20, entities: ["hanoi"] });
  assert.equal(p.status, 200); assert.equal(p.json.voucher.percent, 20); assert.deepEqual(p.json.voucher.entities, ["Hanoi"]);
  assert.equal((await call("PATCH", "/api/admin/vouchers/NOPE-X", { quota: 1 })).status, 404);
  assert.equal((await call("PATCH", "/api/admin/vouchers/T-DISC", { used: 0 })).status, 400);
  assert.equal((await call("PATCH", "/api/admin/vouchers/T-DISC", { code: "OTHER" })).status, 400);
});

test("percent voucher on a Vietnam package: validate prices full and half delegate and group of 3", async () => {
  const v = (b) => call("POST", "/api/vouchers/validate", b, {});
  await call("PATCH", "/api/admin/vouchers/T-DISC", { entities: null });
  const full = await v({ code: "T-DISC", package: "full" });
  assert.equal(full.json.valid, true); assert.equal(full.json.basePrice, 3100000); assert.equal(full.json.price, Math.round(3100000 * 0.8));
  assert.equal((await v({ code: "T-DISC", package: "half" })).json.reason, "voucher_not_applicable");
  await call("PATCH", "/api/admin/vouchers/T-DISC", { appliesTo: ["full", "half", "group3"], type: "price", price: { north: 2000000, south: 1900000 } });
  const south = await v({ code: "T-DISC", package: "full", region: "south" });
  assert.equal(south.json.price, 1900000);
  const g = await v({ code: "T-DISC", package: "group3" });
  assert.equal(g.json.valid, true); assert.equal(g.json.price, 2000000);
  await call("PATCH", "/api/admin/vouchers/T-DISC", { type: "percent", percent: 10, price: null, quota: null });
  const half = await v({ code: "T-DISC", package: "half" });
  assert.equal(half.json.valid, true); assert.equal(half.json.price, Math.round(1700000 * 0.9));
  // registration does not read the code: full price, no slot
  const o = await reg("full", "T-DISC");
  assert.equal(o.status, 200); assert.equal(o.json.order.amount, 3100000); assert.equal(o.json.order.voucherCode, null);
});

test("quota_below_used and exhausted vouchers", async () => {
  await call("POST", "/api/admin/vouchers", mk({ code: "T-QUOTA", quota: 2, appliesTo: ["night"] }));
  await db.query("UPDATE vouchers SET used=2 WHERE code='T-QUOTA'"); // two orders placed before discount codes were removed
  const low = await call("PATCH", "/api/admin/vouchers/T-QUOTA", { quota: 1 });
  assert.equal(low.status, 409); assert.equal(low.json.code, "quota_below_used");
  assert.equal((await call("PATCH", "/api/admin/vouchers/T-QUOTA", { quota: 2 })).status, 200);
  assert.equal((await call("POST", "/api/vouchers/validate", { code: "T-QUOTA", package: "night" }, {})).json.reason, "voucher_exhausted");
  assert.equal((await reg("night", "T-QUOTA")).status, 200); // registration ignores the exhausted code
  assert.equal((await call("PATCH", "/api/admin/vouchers/T-QUOTA", { quota: null })).json.voucher.left, null);
});

test("deactivated voucher answers like an unknown code", async () => {
  await call("POST", "/api/admin/vouchers", mk({ code: "T-OFF", appliesTo: ["night"], quota: null }));
  assert.equal((await call("POST", "/api/vouchers/validate", { code: "T-OFF", package: "night" }, {})).json.valid, true);
  await call("PATCH", "/api/admin/vouchers/T-OFF", { active: false });
  const r = await call("POST", "/api/vouchers/validate", { code: "T-OFF", package: "night" }, {});
  assert.equal(r.json.valid, false); assert.equal(r.json.reason, "voucher_unknown");
  assert.equal((await reg("night", "T-OFF")).status, 200);
  assert.equal((await call("GET", "/api/slots", null, {})).json.voucherSlots["T-OFF"], undefined);
  assert.equal((await call("GET", "/api/admin/vouchers")).json.vouchers.find((x) => x.code === "T-OFF").active, false);
});

test("bulk create is all-or-nothing", async () => {
  const good = (code) => mk({ code, type: "unlock", percent: undefined, appliesTo: ["ocip"], entities: ["Hanoi"], quota: 3 });
  const bad = await call("POST", "/api/admin/vouchers/bulk", { vouchers: [good("OCIP-B1"), good("OCIP-B2"), mk({ code: "T-DISC" })] });
  assert.equal(bad.status, 409); assert.equal(bad.json.code, "voucher_exists");
  const after1 = (await call("GET", "/api/admin/vouchers")).json.vouchers.map((v) => v.code);
  assert.ok(!after1.includes("OCIP-B1") && !after1.includes("OCIP-B2"));
  const ok = await call("POST", "/api/admin/vouchers/bulk", { vouchers: [good("OCIP-B1"), good("OCIP-B2")] });
  assert.equal(ok.status, 201); assert.equal(ok.json.created, 2);
  assert.equal((await call("POST", "/api/admin/vouchers/bulk", { vouchers: [] })).status, 400);
  assert.equal((await call("POST", "/api/admin/vouchers/bulk", { vouchers: Array.from({ length: 201 }, (_, i) => good(`OCIP-X${i}`)) })).status, 400);
  assert.equal((await call("POST", "/api/admin/vouchers/bulk", { vouchers: [good("OCIP-D1"), good("OCIP-D1")] })).status, 400);
});

test("strict validation answers 400 with the field name", async () => {
  const cases = [
    [{ code: "ab" }, "code"], [{ code: "bad code!" }, "code"], [{ type: "free" }, "type"], [{ percent: 0 }, "percent"], [{ percent: 101 }, "percent"],
    [{ percent: 5.5 }, "percent"], [{ type: "price", percent: undefined }, "price"], [{ appliesTo: ["nope"] }, "appliesTo"], [{ appliesTo: [] }, "appliesTo"],
    [{ delegateTypes: ["vn", "xx"] }, "delegateTypes"], [{ entities: ["Mars"] }, "entities"], [{ quota: -1 }, "quota"], [{ quota: 1.5 }, "quota"],
    [{ validFrom: "2026-13-01" }, "validFrom"], [{ validFrom: "2026-12-20", validUntil: "2026-12-10" }, "validUntil"], [{ surprise: 1 }, "surprise"], [{ regions: ["east"] }, "regions"]
  ];
  for (const [over, field] of cases) {
    const r = await call("POST", "/api/admin/vouchers", mk({ code: "T-BAD", ...over }));
    assert.equal(r.status, 400, JSON.stringify(over));
    assert.ok(r.json.error.startsWith(field + ":"), r.json.error);
  }
  assert.equal((await call("GET", "/api/admin/vouchers")).json.vouchers.some((v) => v.code === "T-BAD"), false);
});

test("early bird, per-LC OCIP, VN discount and IDG discount can all be created; entities optional on every kind", async () => {
  const mkAll = [
    { code: "EB-2", label: "Early Bird 2", type: "unlock", appliesTo: ["early"], delegateTypes: ["vn"], quota: 10, validFrom: "2026-12-12", validUntil: "2026-12-12" },
    { code: "OCIP-NEU", label: "OCIP NEU", type: "unlock", appliesTo: ["ocip"], delegateTypes: ["vn"], entities: ["NEU"], quota: 2 },
    { code: "VN-15", label: "VN 15", type: "percent", percent: 15, appliesTo: ["full", "half", "group3"], delegateTypes: ["vn"], entities: ["Hanoi", "FHN"] },
    { code: "IDG-30", label: "IDG 30", type: "percent", percent: 30, appliesTo: ["idg"], delegateTypes: ["idg"], quota: 1 }
  ];
  assert.equal((await call("POST", "/api/admin/vouchers/bulk", { vouchers: mkAll })).json.created, 4);
  const val = await call("POST", "/api/vouchers/validate", { code: "IDG-30", package: "idg" }, {});
  assert.equal(val.json.valid, true); assert.equal(val.json.price, Math.round(7000000 * 0.7));
  const wrongEntity = await call("POST", "/api/vouchers/validate", { code: "VN-15", package: "full", entity: "NEU" }, {});
  assert.equal(wrongEntity.json.reason, "voucher_wrong_entity");
  assert.equal((await call("POST", "/api/vouchers/validate", { code: "VN-15", package: "full", entity: "Hanoi" }, {})).json.valid, true);
});

test("two codes, a list of codes or a repeated code at registration: none is read, none is refused", async () => {
  await call("POST", "/api/admin/vouchers", mk({ code: "T-ONE", appliesTo: ["night"], quota: null }));
  await call("POST", "/api/admin/vouchers", mk({ code: "T-TWO", appliesTo: ["night"], quota: null }));
  const body = (extra, reg_) => ({ kind: "registration", customer: { name: "Test Person", email: `one${++n}@example.org` }, registration: { package: "night", ...reg_ }, ...extra });
  for (const b of [body({ voucherCode: "T-TWO" }, { voucher_code: "T-ONE" }), body({}, { voucher_code: "T-ONE, T-TWO" }), body({ voucherCode: "t-one" }, { voucher_code: "T-ONE" })]) {
    const r = await call("POST", "/api/orders", b, {});
    assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal(r.json.order.voucherCode, null);
    assert.equal(r.json.order.packageId, "night");
    assert.equal(r.json.order.amount, 700000);
    assert.ok(!r.json.order.earlyBird);
  }
  const held = (await db.query("SELECT COUNT(*) AS n FROM orders WHERE voucher_code IS NOT NULL AND email LIKE 'one%@example.org'")).rows[0].n;
  assert.equal(Number(held), 0);
  const used = async (c) => (await db.query("SELECT used FROM vouchers WHERE code=$1", [c])).rows[0].used;
  assert.equal(await used("T-TWO"), 0); assert.equal(await used("T-ONE"), 0);
});

test("voucher-options lists packages, entities and types", async () => {
  const r = await call("GET", "/api/admin/voucher-options");
  assert.equal(r.status, 200); assert.equal(r.cache, "no-store");
  assert.deepEqual(r.json.types, ["unlock", "percent", "price", "amount"]);
  const by = Object.fromEntries(r.json.packages.map((p) => [p.id, p]));
  assert.deepEqual(by.early, { id: "early", name: "Early Bird", delegateType: "vn", needsVoucher: false });
  assert.equal(by.idg.delegateType, "idg"); assert.equal(by.full.needsVoucher, false); assert.ok(by.group3 && by.night);
  assert.ok(r.json.entities.includes("Hanoi") && r.json.entities.includes("International entity"));
});
