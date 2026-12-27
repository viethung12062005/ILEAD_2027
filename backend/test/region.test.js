import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { createMailer } from "../src/mail.js";
import { resolveRegion, signRegion, validateRegionConfig } from "../src/region.js";
import { openDbForTest, closeTestDbs, signedRegionHeaders, rawFetch } from "./helpers.js";

const SECRET = "s".repeat(40);
const NOW = Date.parse("2026-12-17T05:00:00Z");
const JSON_H = { "Content-Type": "application/json" };
const PROD_ENV = { NODE_ENV: "production", REGION_SECRET: SECRET, PAYMENT_MODE: "manual", BANK_ACCOUNT_NO: "0000000001", BANK_ACCOUNT_NAME: "TEST ACCOUNT",
  SITE_URL: "https://example.org", ALLOWED_ORIGINS: "https://example.org", ADMIN_TOKEN: "admin-region-test", MAIL_DISABLED: "true",
  ORDER_RATE_LIMIT: "1000", LOOKUP_RATE_LIMIT: "1000", ADMIN_RATE_LIMIT: "1000" };

let prod, prodBase, dev, devBase;
before(async () => {
  prod = createApp({ env: PROD_ENV, db: await openDbForTest(), mailer: createMailer(), now: () => NOW, roundsNow: () => NOW, storage: null });
  await new Promise((r) => prod.server.listen(0, r));
  prodBase = `http://127.0.0.1:${prod.server.address().port}`;
  dev = createApp({ env: { NODE_ENV: "development", DEV_REGION: "intl", ORDER_RATE_LIMIT: "1000", LOOKUP_RATE_LIMIT: "1000" }, db: await openDbForTest(), mailer: createMailer(), now: () => NOW, roundsNow: () => NOW });
  await new Promise((r) => dev.server.listen(0, r));
  devBase = `http://127.0.0.1:${dev.server.address().port}`;
});
after(async () => { prod.server.close(); dev.server.close(); await closeTestDbs(); });

const hdr = (region, over = {}) => ({ ...signedRegionHeaders(region, SECRET, NOW), ...over });
const call = async (base, method, path, body, headers = {}) => {
  const r = await rawFetch(base + path, { method, headers: { ...JSON_H, ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => null) };
};
const prodCall = (m, p, b, h) => call(prodBase, m, p, b, h);
const reqOf = (headers) => ({ headers: Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])) });
const reg = (pkg) => ({ kind: "registration", customer: { name: "Region Test", email: "region@example.org" }, registration: { package: pkg } });

test("signature: valid, expired, future, tampered, malformed and missing", () => {
  const env = { NODE_ENV: "production", REGION_SECRET: SECRET };
  assert.equal(resolveRegion(reqOf(hdr("vn")), env, NOW), "vn");
  assert.equal(resolveRegion(reqOf(hdr("intl")), env, NOW), "intl");
  assert.equal(resolveRegion(reqOf(signedRegionHeaders("vn", SECRET, NOW - 119000)), env, NOW), "vn");
  assert.equal(resolveRegion(reqOf(signedRegionHeaders("vn", SECRET, NOW - 130000)), env, NOW), null, "expired");
  assert.equal(resolveRegion(reqOf(signedRegionHeaders("vn", SECRET, NOW + 130000)), env, NOW), null, "from the future");
  assert.equal(resolveRegion(reqOf(hdr("vn", { "X-Region": "intl" })), env, NOW), null, "region swapped after signing");
  assert.equal(resolveRegion(reqOf(hdr("vn", { "X-Region-Ts": String(Math.floor(NOW / 1000) + 1) })), env, NOW), null, "ts changed");
  assert.equal(resolveRegion(reqOf(signedRegionHeaders("vn", "w".repeat(40), NOW)), env, NOW), null, "wrong secret");
  assert.equal(resolveRegion(reqOf(hdr("vn", { "X-Region-Sig": "abc" })), env, NOW), null, "short signature");
  assert.equal(resolveRegion(reqOf(hdr("vn", { "X-Region-Sig": "Z".repeat(64) })), env, NOW), null, "non-hex signature");
  assert.equal(resolveRegion(reqOf(hdr("vn", { "X-Region-Ts": "1e9" })), env, NOW), null, "malformed ts");
  const sig = signRegion("eu", String(Math.floor(NOW / 1000)), SECRET);
  assert.equal(resolveRegion(reqOf({ "X-Region": "eu", "X-Region-Ts": String(Math.floor(NOW / 1000)), "X-Region-Sig": sig }), env, NOW), null, "unknown region");
  assert.equal(resolveRegion(reqOf({}), env, NOW), null, "no headers");
  assert.equal(resolveRegion(reqOf(hdr("vn")), { NODE_ENV: "production" }, NOW), null, "no secret configured");
  assert.equal(resolveRegion(reqOf(hdr("vn")), { NODE_ENV: "production", REGION_SECRET: "short" }, NOW), null, "short secret");
});

test("production never honours an unsigned header or DEV_REGION", () => {
  const env = { NODE_ENV: "production", REGION_SECRET: SECRET, DEV_REGION: "vn" };
  assert.equal(resolveRegion(reqOf({ "X-Region": "vn" }), env, NOW), null);
  assert.equal(resolveRegion(reqOf({}), env, NOW), null);
  assert.equal(resolveRegion(reqOf({ "X-Region": "vn" }), { REGION_SECRET: SECRET }, NOW), null, "unset NODE_ENV counts as production");
});

test("development: plain header, then DEV_REGION, else null; a bad signature does not block the fallback", () => {
  const env = { NODE_ENV: "development" };
  assert.equal(resolveRegion(reqOf({ "X-Region": "intl" }), env, NOW), "intl");
  assert.equal(resolveRegion(reqOf({}), env, NOW), null);
  assert.equal(resolveRegion(reqOf({}), { ...env, DEV_REGION: "VN" }, NOW), "vn");
  assert.equal(resolveRegion(reqOf({}), { ...env, DEV_REGION: "xx" }, NOW), null);
  assert.equal(resolveRegion(reqOf({ "X-Region": "vn" }), { ...env, DEV_REGION: "intl" }, NOW), "vn", "header beats DEV_REGION");
  assert.equal(resolveRegion(reqOf(hdr("intl")), { ...env, REGION_SECRET: SECRET }, NOW), "intl", "valid signature works in development too");
});

test("startup: production refuses a missing or short REGION_SECRET, development does not need one", async () => {
  assert.throws(() => validateRegionConfig({}), /REGION_SECRET/);
  assert.throws(() => validateRegionConfig({ REGION_SECRET: "x".repeat(31) }), /REGION_SECRET/);
  validateRegionConfig({ REGION_SECRET: "x".repeat(32) });
  const { REGION_SECRET, ...noSecret } = PROD_ENV;
  const db1 = await openDbForTest(), db2 = await openDbForTest();
  assert.throws(() => createApp({ env: noSecret, db: db1, mailer: createMailer() }), /REGION_SECRET/);
  assert.throws(() => createApp({ env: { ...PROD_ENV, REGION_SECRET: "short" }, db: db2, mailer: createMailer() }), /REGION_SECRET/);
  const ok = createApp({ env: { NODE_ENV: "development" }, db: await openDbForTest(), mailer: createMailer() });
  ok.server.close();
});

test("config: no audience is refused, each audience gets only its own packages and forms", async () => {
  let r = await prodCall("GET", "/api/registration/config");
  assert.equal(r.status, 403); assert.equal(r.json.error, "region_required"); assert.equal(r.json.code, "region_required");
  r = await prodCall("GET", "/api/registration/config", null, { "X-Region": "vn" });
  assert.equal(r.status, 403, "unsigned header in production");

  const vn = await prodCall("GET", "/api/registration/config", null, hdr("vn"));
  assert.equal(vn.status, 200); assert.equal(vn.json.region, "vn");
  assert.ok(vn.json.form && vn.json.packages.length > 0 && vn.json.halves && vn.json.group);
  assert.ok(vn.json.packages.every((p) => p.delegateType !== "idg"));
  assert.equal(vn.json.idgForm, undefined); assert.equal(vn.json.idgMethods, undefined); assert.equal(vn.json.payment.dueDaysAfterEmail, undefined);
  assert.ok(vn.json.payment.feeDeadlines.length && vn.json.payment.lateFineVnd === 400000);
  assert.equal(vn.json.payment.lateFineMerchVnd, 150000, "merchandise late fine comes from PRIVATE.vn.lateFine.merchVnd");
  assert.equal(vn.json.payment.violatorFineVnd, 910000); assert.deepEqual(vn.json.payment.cancelBy, { date: "20 January 2027", label: "22:00 on 20 January 2027" });
  assert.equal(vn.json.bookletUrls.idg, undefined); assert.equal(vn.json.uploads.idg, undefined);
  assert.ok(vn.json.openPackages.every((id) => !/idg/.test(id)));
  assert.ok(vn.json.rounds.every((x) => !x.packages.includes("idg")));
  assert.ok(!JSON.stringify(vn.json).includes("7000000"));

  const intl = await prodCall("GET", "/api/registration/config", null, hdr("intl"));
  assert.equal(intl.status, 200); assert.equal(intl.json.region, "intl");
  assert.ok(intl.json.idgForm && intl.json.idgForm.genders.length);
  assert.deepEqual(intl.json.packages.map((p) => p.delegateType), ["idg"]);
  assert.equal(intl.json.form, undefined); assert.equal(intl.json.halves, undefined); assert.equal(intl.json.group, undefined);
  assert.equal(intl.json.bookletUrls.vn, undefined);
  assert.ok(intl.json.rounds.every((x) => x.packages.every((id) => id === "idg")));
  assert.ok(!intl.json.packages.some((p) => p.id === "full"));
  assert.equal(intl.json.payment.feeDeadlines, undefined); assert.equal(intl.json.payment.dueDaysAfterEmail, 9); assert.equal(intl.json.payment.lateFineVnd, 450000); assert.equal(intl.json.payment.lateFineMerchVnd, undefined);
  assert.ok(!JSON.stringify(vn.json).includes("450000"));
  assert.equal(intl.json.payment.violatorFineVnd, undefined); assert.deepEqual(intl.json.payment.cancelBy, { date: "5 January 2027", label: "5 January 2027" });

  const rounds = await prodCall("GET", "/api/rounds", null, hdr("vn"));
  assert.equal(rounds.status, 200); assert.ok(rounds.json.openPackages.every((id) => id !== "idg"));
  assert.equal((await prodCall("GET", "/api/rounds")).status, 403);
});

test("quote and registration creation refuse the other audience's package", async () => {
  for (const [region, own, other] of [["vn", "full", "idg"], ["intl", "idg", "full"]]) {
    const h = hdr(region);
    let r = await prodCall("POST", "/api/quote", { registration: { package: other, form: "v2" } }, h);
    assert.equal(r.status, 403, `quote ${region}`); assert.equal(r.json.error, "region_mismatch");
    r = await prodCall("POST", "/api/vouchers/validate", { code: "IDGTIER1", package: other }, h);
    assert.ok(r.status === 403 || r.status === 404, `voucher route ${region} is gone or refused`);
    r = await prodCall("POST", "/api/orders", reg(other), h);
    assert.equal(r.status, 403, `registration ${region}`); assert.equal(r.json.error, "region_mismatch");
    r = await prodCall("POST", "/api/quote", { registration: { package: own, form: "v2" } }, h);
    assert.equal(r.status, 200, `own quote ${region}`);
  }
  for (const [m, p, b] of [["POST", "/api/quote", { registration: { package: "full" } }], ["POST", "/api/orders", reg("full")]]) {
    const r = await prodCall(m, p, b);
    assert.equal(r.status, 403); assert.equal(r.json.error, "region_required");
  }
  const tampered = hdr("vn", { "X-Region": "intl" });
  assert.equal((await prodCall("POST", "/api/quote", { registration: { package: "idg", form: "v2" } }, tampered)).json.error, "region_required");
});

test("exempt routes need no audience: health, order-token routes, admin, webhooks", async () => {
  assert.equal((await prodCall("GET", "/api/health")).status, 200);
  const slots = await prodCall("GET", "/api/slots");
  assert.equal(slots.status, 200);
  const status = await prodCall("GET", "/api/orders/ILDNOPE0000/status", null, { "X-Order-Token": "nope" });
  assert.notEqual(status.json?.error, "region_required");
  const admin = await prodCall("GET", "/api/admin/orders", null, { Authorization: "Bearer admin-region-test" });
  assert.equal(admin.status, 200);
  assert.equal((await prodCall("GET", "/api/admin/orders", null, { Authorization: "Bearer wrong" })).status, 401);
  assert.equal((await prodCall("POST", "/api/payments/webhook/pay2s", {})).status, 404, "the Pay2S webhook is gone");
  for (const w of ["payos", "sepay", "stripe"]) {
    const r = await prodCall("POST", `/api/payments/webhook/${w}`, {});
    assert.notEqual(r.json?.error, "region_required", w);
    assert.notEqual(r.status, 403, w);
  }
});

test("development app: DEV_REGION and plain header decide the audience", async () => {
  let r = await call(devBase, "GET", "/api/registration/config");
  assert.equal(r.status, 200); assert.equal(r.json.region, "intl");
  r = await call(devBase, "GET", "/api/registration/config", null, { "X-Region": "vn" });
  assert.equal(r.json.region, "vn");
  r = await call(devBase, "POST", "/api/quote", { registration: { package: "full", form: "v2" } });
  assert.equal(r.json.error, "region_mismatch", "DEV_REGION=intl refuses a Vietnam package");
});

test("CORS: X-Region and X-Dev-Region are allowed only when NODE_ENV=development", async () => {
  const pre = async (base, origin) => (await rawFetch(base + "/api/registration/config", { method: "OPTIONS", headers: { Origin: origin, "Access-Control-Request-Method": "GET" } })).headers.get("access-control-allow-headers") || "";
  const d = await pre(devBase, "http://localhost:5170");
  assert.match(d, /X-Region/); assert.match(d, /X-Dev-Region/); assert.match(d, /Content-Type/);
  const ph = await pre(prodBase, "https://example.org");
  assert.match(ph, /X-Order-Token/); assert.doesNotMatch(ph, /X-Region|X-Dev-Region/);
});
