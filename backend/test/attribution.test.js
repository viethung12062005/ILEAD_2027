import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { createMailer } from "../src/mail.js";
import { createMemoryStorage } from "../src/storage.js";
import { SITE } from "../src/catalog.js";
import { attributionReport, describeAttribution, sanitizeAttribution, sourceOf } from "../src/attribution.js";
import { openDbForTest, closeTestDbs } from "./helpers.js";

/* "How they found us": kept only with consent, sanitised, reported as counts. */
const NOW = Date.parse("2026-12-19T10:00:00+07:00");
const DAY = 86400000;
SITE.roundsNowOverride = "2026-12-19T10:00:00+07:00";
const ADMIN = "attribution-admin-token-for-tests";
const adminH = { Authorization: `Bearer ${ADMIN}`, "Content-Type": "application/json" };
let app, base, db;

before(async () => {
  db = await openDbForTest();
  app = createApp({
    env: { NODE_ENV: "test", ADMIN_TOKEN: ADMIN, ADMIN_RATE_LIMIT: "1000", TRACK_RATE_LIMIT: "1000", ORDER_RATE_LIMIT: "1000", REGISTRATION_RATE_LIMIT: "1000" },
    db, mailer: createMailer(), now: () => NOW, roundsNow: () => NOW, storage: createMemoryStorage()
  });
  await new Promise((r) => app.server.listen(0, r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(async () => { await new Promise((r) => app.server.close(r)); await closeTestDbs(); });

const post = (path, body) => fetch(`${base}${path}`, { method: "POST", headers: { "Content-Type": "application/json", "User-Agent": "Mozilla/5.0 (iPhone)" }, body: JSON.stringify(body) })
  .then(async (r) => ({ status: r.status, body: await r.json() }));
const get = (path) => fetch(`${base}${path}`, { headers: adminH }).then(async (r) => ({ status: r.status, body: await r.json() }));
let seq = 0;
const register = (attribution) => post("/api/registrations", {
  paymentMethod: "bank", customer: { email: `a${++seq}@example.com`, name: `Delegate ${seq}`, phone: "0900000000" },
  registration: { package: "full", entity: "Hanoi", role: "Member", consent: true }, ...(attribution === undefined ? {} : { attribution })
});
const storedOf = async (code) => (await db.query("SELECT attribution FROM registrations WHERE code=$1", [code])).rows[0].attribution;
const journey = (extra = {}) => ({
  consent: true, firstSeen: NOW - 3 * DAY, visits: 3,
  touches: [{ at: NOW - 3 * DAY, source: "Facebook", medium: "social", campaign: "Early Bird", content: "post1" }, { at: NOW - 1000 }], ...extra
});

test("nothing is stored without the consent flag, and old payloads still register", async () => {
  for (const attribution of [undefined, null, journey({ consent: false }), journey({ consent: "true" }), journey({ consent: undefined }), "facebook", [journey()]]) {
    const r = await register(attribution);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(await storedOf(r.body.order.code), null);
  }
});

test("bad attribution never fails a registration", async () => {
  for (const attribution of [{ consent: true }, journey({ touches: "x" }), journey({ touches: [null, 5, { at: "now" }, { at: NOW + 9 * DAY }] })]) {
    const r = await register(attribution);
    assert.equal(r.status, 200);
    assert.equal(await storedOf(r.body.order.code), null);
  }
});

test("the stored journey is sanitised and capped; click id values and unknown keys are dropped", async () => {
  const touches = Array.from({ length: 30 }, (_, i) => ({ at: NOW - (30 - i) * 60000, source: `s${i}`, fbclid: "SECRET", email: "x@y.z" }));
  touches[29] = { at: NOW - 1000, source: "a@b.com " + "z".repeat(100), ref: "WWW.Facebook.com", platform: "evil" };
  const r = await register(journey({ touches, visits: 99999, extra: "no" }));
  const s = await storedOf(r.body.order.code);
  assert.deepEqual(Object.keys(s).sort(), ["firstSeen", "touches", "v", "visits"]);
  assert.equal(s.touches.length, 10);
  assert.equal(s.touches[0].source, "s0");
  assert.equal(s.visits, 1000);
  assert.equal(s.touches[9].source.length, 60);
  assert.equal(s.touches[9].ref, "facebook.com");
  assert.equal(s.touches[9].platform, undefined);
  assert.ok(!JSON.stringify(s).includes("SECRET"));
});

test("admin sees first and last source; the owner's read and the registration list do not carry it", async () => {
  const made = await register(journey());
  const code = made.body.order.code;
  const r = await get(`/api/admin/registrations/${code}/registration`);
  assert.equal(r.body.attribution.first.source, "facebook");
  assert.equal(r.body.attribution.first.campaign, "early_bird");
  assert.equal(r.body.attribution.last.source, "facebook", "a later direct visit does not replace a known source");
  assert.equal(r.body.attribution.days, 3);
  assert.equal(r.body.attribution.visits, 3);
  assert.equal(r.body.registration.attribution, undefined);
  const owner = await fetch(`${base}/api/registrations/${code}/registration`, { headers: { "X-Order-Token": made.body.pollToken } }).then((x) => x.json());
  assert.ok(!("attribution" in owner));
  const list = await get("/api/admin/registrations?stage=in_review");
  assert.ok(!JSON.stringify(list.body).includes("early_bird"));
});

test("sources come from the tag, the referring site, then the click id platform", () => {
  assert.equal(sourceOf({ source: "news", ref: "facebook.com" }), "news");
  assert.equal(sourceOf({ ref: "l.instagram.com", platform: "facebook" }), "instagram");
  assert.equal(sourceOf({ platform: "tiktok" }), "tiktok");
  assert.equal(sourceOf({ ref: "google.com.vn" }), "google");
  assert.equal(sourceOf({ ref: "aiesec.vn" }), "aiesec.vn");
  assert.equal(sourceOf({}), "direct");
  assert.equal(describeAttribution(null, NOW), null);
  assert.equal(sanitizeAttribution(journey({ consent: false }), NOW), null);
});

test("aggregates count passed and paid per source and say too few under 10", () => {
  const att = (source) => sanitizeAttribution(journey({ touches: [{ at: NOW - 1000, source }] }), NOW);
  const rows = [
    ...Array.from({ length: 12 }, (_, i) => ({ status: i < 6 ? "PAID" : "AWAITING_PAYMENT", attribution: att("facebook") })),
    { status: "PAID", attribution: att("tiktok") }, { status: "REJECTED", attribution: att("tiktok") }, { status: "IN_REVIEW", attribution: null }
  ];
  const r = attributionReport(rows);
  assert.equal(r.total, 15);
  assert.equal(r.without, 1);
  assert.deepEqual(r.first[0], { source: "facebook", registrations: 12, passed: 12, paid: 6, paidRate: 0.5 });
  assert.deepEqual(r.first[1], { source: "tiktok", registrations: 2, passed: 1, paid: 1, paidRate: null });
});

test("analytics carries the source tables and the step drop-off without personal data", async () => {
  for (const link of ["vn_0", "vn_0", "vn_1", "idg_8"]) assert.equal((await post("/api/track", { kind: "step", link, utm: { source: "facebook" }, ref: "x.com" })).status, 200);
  assert.equal((await post("/api/track", { kind: "step", link: "vn_7" })).status, 400);
  assert.equal((await post("/api/track", { kind: "step", link: "a@b.com" })).status, 400);
  const r = await get("/api/admin/analytics?from=2026-12-19&to=2026-12-19");
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.steps.vn, [2, 1, 0, 0, 0, 0, 0]);
  assert.equal(r.body.steps.idg[8], 1);
  assert.equal(r.body.campaigns.length, 0, "steps are not campaign traffic");
  assert.equal(r.body.totals.orders.vn + r.body.totals.orders.other, 0);
  assert.equal(r.body.attribution.total, seq);
  assert.ok(r.body.attribution.without > 0);
  assert.ok(!JSON.stringify(r.body).includes("@example.com"));
  const none = await get("/api/admin/analytics?from=2026-12-01&to=2026-12-02");
  assert.equal(none.body.attribution.total, 0);
});
