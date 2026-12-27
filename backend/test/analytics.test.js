import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { createMailer } from "../src/mail.js";
import { createMemoryStorage } from "../src/storage.js";
import { SITE } from "../src/catalog.js";
import { openDbForTest, closeTestDbs } from "./helpers.js";

/* Visit counter and campaign registry. */
const NOW = Date.parse("2026-12-12T10:00:00+07:00");
SITE.roundsNowOverride = "2026-12-12T10:00:00+07:00";
const ADMIN = "analytics-admin-token-for-tests";
const adminH = { Authorization: `Bearer ${ADMIN}`, "Content-Type": "application/json" };
let app, base, db;

before(async () => {
  db = await openDbForTest();
  app = createApp({
    env: { NODE_ENV: "test", ADMIN_TOKEN: ADMIN, ADMIN_RATE_LIMIT: "1000", TRACK_RATE_LIMIT: "1000" },
    db, mailer: createMailer(), now: () => NOW, roundsNow: () => NOW, storage: createMemoryStorage()
  });
  await new Promise((r) => app.server.listen(0, r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(async () => { await new Promise((r) => app.server.close(r)); await closeTestDbs(); });

const track = (body, { country = "VN", ua = "Mozilla/5.0 (iPhone)", region = "vn" } = {}) =>
  fetch(`${base}/api/track`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": ua, "X-Region": region, ...(country ? { "X-Visitor-Country": country } : {}) },
    body: JSON.stringify(body)
  });
const get = (p) => fetch(`${base}${p}`, { headers: adminH }).then(async (r) => ({ status: r.status, body: await r.json() }));
const send = (method, p, body) => fetch(`${base}${p}`, { method, headers: adminH, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json() }));

test("views are counted by Vietnam or abroad, with UTM and referrer, and no personal data is stored", async () => {
  const utm = { source: "Facebook", medium: "social", campaign: "Early Bird", content: "post1" };
  assert.equal((await track({ kind: "view", path: "/register?x=1", ref: "www.facebook.com", utm })).status, 200);
  await track({ kind: "view", path: "/register", utm }, { country: "US", region: "intl", ua: "Mozilla/5.0 (Windows NT 10.0)" });
  await track({ kind: "click", path: "/", link: "register_cta", utm });
  await track({ kind: "order", path: "/register", utm });
  const r = await get("/api/admin/analytics?from=2026-12-12&to=2026-12-12");
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.totals.views, { vn: 1, other: 1 });
  assert.deepEqual(r.body.totals.visitors, { vn: 1, other: 1 });
  assert.deepEqual(r.body.totals.clicks, { vn: 1, other: 0 });
  assert.deepEqual(r.body.totals.orders, { vn: 1, other: 0 });
  assert.equal(r.body.pages[0].key, "/register");
  assert.equal(r.body.referrers.find((x) => x.key === "facebook.com").total, 1);
  const c = r.body.campaigns[0];
  assert.deepEqual([c.source, c.campaign, c.content, c.views, c.clicks, c.orders, c.registered], ["facebook", "early_bird", "post1", 2, 1, 1, false]);
  assert.equal(r.body.series[0].t, "2026-12-12");
  const cols = (await db.query("SELECT column_name FROM information_schema.columns WHERE table_name IN ('track_daily','track_visitors')")).rows.map((x) => x.column_name);
  for (const bad of ["ip", "ip_address", "user_agent", "ua", "email"]) assert.ok(!cols.includes(bad), bad);
  const v = (await db.query("SELECT vid FROM track_visitors")).rows[0].vid;
  assert.match(v, /^[0-9a-f]{32}$/);
});

test("bots and unknown events are not counted", async () => {
  const before = (await get("/api/admin/analytics?from=2026-12-12&to=2026-12-12")).body.totals.views;
  const bot = await track({ kind: "view", path: "/about" }, { ua: "Googlebot/2.1" });
  assert.equal((await bot.json()).ignored, true);
  assert.equal((await track({ kind: "hack", path: "/" })).status, 400);
  assert.equal((await track({ kind: "view", path: "/about" }, { country: "" })).status, 200);
  const after = (await get("/api/admin/analytics?from=2026-12-12&to=2026-12-12")).body.totals.views;
  assert.equal(after.vn + after.other, before.vn + before.other + 1);
});

test("analytics and the link registry need an admin", async () => {
  for (const p of ["/api/admin/analytics", "/api/admin/utm-links"]) assert.equal((await fetch(`${base}${p}`)).status, 401);
  assert.equal((await fetch(`${base}/api/admin/utm-links`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).status, 401);
});

test("registry: create a tagged link with Drive content and post image, audit it against traffic, refuse bad input", async () => {
  const body = { name: "Early Bird post", baseUrl: "https://aivconference.com/register", source: "facebook", medium: "social", campaign: "early bird", content: "post1",
    driveUrl: "https://drive.google.com/drive/folders/abc123", imageUrl: "https://drive.google.com/file/d/img456/view", note: "Posted by Media" };
  const made = await send("POST", "/api/admin/utm-links", body);
  assert.equal(made.status, 201);
  assert.equal(made.body.link.campaign, "early_bird");
  assert.equal(made.body.link.url, "https://aivconference.com/register?utm_source=facebook&utm_medium=social&utm_campaign=early_bird&utm_content=post1");
  assert.equal((await send("POST", "/api/admin/utm-links", body)).status, 409);
  assert.equal((await send("POST", "/api/admin/utm-links", { ...body, source: "tiktok", driveUrl: "http://drive.google.com/x" })).status, 400);
  assert.equal((await send("POST", "/api/admin/utm-links", { ...body, source: "tiktok", imageUrl: "javascript:alert(1)" })).status, 400);
  assert.equal((await send("POST", "/api/admin/utm-links", { ...body, source: "tiktok", extra: 1 })).status, 400);
  assert.equal((await send("POST", "/api/admin/utm-links", { name: "x" })).status, 400);
  const list = await get("/api/admin/utm-links");
  const l = list.body.links.find((x) => x.id === made.body.link.id);
  assert.deepEqual([l.views, l.clicks, l.orders], [2, 1, 1]);
  const a = (await get("/api/admin/analytics?from=2026-12-12&to=2026-12-12")).body.campaigns.find((c) => c.campaign === "early_bird");
  assert.equal(a.registered, true);
  assert.equal(a.driveUrl, body.driveUrl);
  assert.equal(a.imageUrl, body.imageUrl);
  const up = await send("PATCH", `/api/admin/utm-links/${l.id}`, { imageUrl: "https://example.com/post.png", archived: true });
  assert.equal(up.status, 200);
  assert.equal(up.body.link.imageUrl, "https://example.com/post.png");
  assert.equal(up.body.link.archived, true);
  assert.equal((await send("PATCH", `/api/admin/utm-links/${l.id}`, {})).status, 400);
  assert.equal((await send("PATCH", "/api/admin/utm-links/999999", { note: "x" })).status, 404);
});

test("the series covers the whole period with zeros, hours stop at now, and link counts follow the period", async () => {
  for (const [day, n] of [["2026-09-20", 4], ["2026-11-05", 7], ["2026-12-10", 2]])
    await db.query(`INSERT INTO track_daily (day,hour,kind,path,link,country,grp,ref_host,utm_source,utm_medium,utm_campaign,utm_content,n)
      VALUES ($1,9,'view','/','','VN','vn','','period','','period_test','',$2)`, [day, n]);
  const made = await send("POST", "/api/admin/utm-links", { name: "Period link", baseUrl: "https://example.org/", source: "period", campaign: "period_test" });
  assert.equal(made.status, 201);
  for (const [from, days, views] of [["2026-12-06", 7, 2], ["2026-11-01", 42, 9], ["2026-09-14", 90, 13]]) {
    const period = `from=${from}&to=2026-12-12`;
    const { body } = await get(`/api/admin/analytics?${period}`);
    assert.equal(body.series.length, days);
    assert.deepEqual([body.series[0].t, body.series.at(-1).t], [from, "2026-12-12"]);
    assert.equal(body.series.find((s) => s.t === "2026-12-10").vn, 2);
    assert.deepEqual(body.series.find((s) => s.t === "2026-12-09"), { t: "2026-12-09", vn: 0, other: 0 });
    const links = (await get(`/api/admin/utm-links?${period}`)).body.links;
    assert.equal(links.find((l) => l.name === "Period link").views, views);
  }
  /* now() is 10:00 on 12 December in Vietnam. */
  const hourly = (await get("/api/admin/analytics?from=2026-12-10&to=2026-12-12&group=hour")).body.series;
  assert.equal(hourly.length, 24 + 24 + 11);
  assert.deepEqual([hourly[0].t, hourly.at(-1).t], ["2026-12-10 00:00", "2026-12-12 10:00"]);
  assert.equal(hourly.find((s) => s.t === "2026-12-10 09:00").vn, 2);
  assert.equal((await get("/api/admin/utm-links")).body.links.find((l) => l.name === "Period link").views, 13);
});

test("the summary compares with the period before and gives the weekday-hour grid, channels and link days", async () => {
  const add = (day, hour, kind, path, grp, source, ref, count) => db.query(
    `INSERT INTO track_daily (day, hour, kind, path, link, country, grp, ref_host, utm_source, utm_medium, utm_campaign, utm_content, n)
     VALUES ($1,$2,$3,$4,'','',$5,$6,$7,'','','',$8)`, [day, hour, kind, path, grp, ref, source, count]);
  /* 2026-11-02 is a Monday. */
  await add("2026-11-02", 21, "view", "/", "vn", "email", "", 7);
  await add("2026-11-03", 9, "view", "/register", "other", "", "example.org", 5);
  await add("2026-11-03", 9, "order", "/register", "vn", "email", "", 2);
  await add("2026-11-01", 9, "view", "/register", "vn", "", "", 3);
  await add("2026-10-30", 9, "view", "/", "vn", "", "", 9);
  const { body } = await get("/api/admin/analytics?from=2026-11-02&to=2026-11-03");
  assert.deepEqual(body.previous.views, { vn: 3, other: 0 });
  assert.deepEqual(body.previous.registerPage, { vn: 3, other: 0 });
  assert.equal(body.heat.vn[21], 7);
  assert.equal(body.heat.other[24 + 9], 5);
  assert.equal(body.heat.vn.length, 168);
  assert.deepEqual(body.channels, [
    { source: "email", views: { vn: 7, other: 0 }, orders: { vn: 2, other: 0 } },
    { source: "example.org", views: { vn: 0, other: 5 }, orders: { vn: 0, other: 0 } }
  ]);
  assert.deepEqual(body.orderSeries, [{ t: "2026-11-02", vn: 0, other: 0 }, { t: "2026-11-03", vn: 2, other: 0 }]);
  assert.deepEqual(body.linkMarks, []);
});
