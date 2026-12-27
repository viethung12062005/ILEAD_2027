import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { autoPic } from "../src/grading.js";
import { openDbForTest, closeTestDbs } from "./helpers.js";

const adminH = { Authorization: ["Bearer", "grading-token"].join(" ") };
const T0 = Date.parse("2026-12-19T05:00:00Z");
test.after(closeTestDbs);

const CONFIG = {
  graders: [{ name: "Ann", entities: ["FHN", "NEU"] }, { name: "Ben", entities: ["Hanoi", "Danang", "Cantho"] }, { name: "Cam", entities: ["HCMC", "FHCMC"] }, { name: "Dũng", entities: ["HCME", "HCMS"] }],
  idgOrder: ["Cam", "Dũng", "Ben", "Ann"], gradeHours: 24, mailHours: 24
};

test("the automatic PIC follows the LC, IDG forms go round in order, an LC without a grader has none", () => {
  const vn = (entity) => autoPic(CONFIG, { idg: false, entity });
  assert.deepEqual(["FHN", "NEU", "Hanoi", "Cantho", "Danang", "HCMC", "FHCMC", "HCME", "HCMS"].map(vn),
    ["Ann", "Ann", "Ben", "Ben", "Ben", "Cam", "Cam", "Dũng", "Dũng"]);
  assert.equal(vn("International entity"), null);
  assert.deepEqual([0, 1, 2, 3, 4].map((rank) => autoPic(CONFIG, { idg: true, rank })), ["Cam", "Dũng", "Ben", "Ann", "Cam"]);
});

test("grading: PIC on every row, change by hand, settings, OD group tick, permissions", async () => {
  const db = await openDbForTest();
  let at = T0;
  const app = createApp({ db, now: () => at, mailer: { send: async () => ({ id: "x" }) }, env: { NODE_ENV: "test", ADMIN_TOKEN: "grading-token", ADMIN_SESSION_SECRET: "marks-session-secret-0123456789abcdef", SITE_URL: "https://ilead.test", BANK_ID: "MB", BANK_ACCOUNT_NO: "0123456789", BANK_ACCOUNT_NAME: "SAMPLE" } });
  await new Promise((r) => app.server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const call = async (method, path, body, headers = adminH) => {
    const res = await fetch(base + path, { method, headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, json: await res.json() };
  };
  const add = async (code, pkg, status, data) => {
    at += 60_000;
    await db.query(`INSERT INTO registrations (code, name, email, phone, amount, status, package_id, items_json, created_at, expires_at)
      VALUES ($1, $1, $2, '0900000000', 1000, $3, $4, '[]', to_timestamp($5::bigint / 1000.0), to_timestamp($5::bigint / 1000.0) + interval '90 days')`, [code, `${code}@example.org`.toLowerCase(), status, pkg, at]);
    await db.query("INSERT INTO registration_forms (registration_code, email, data_json, created_at) VALUES ($1, $2, $3, now())", [code, `${code}@example.org`.toLowerCase(), JSON.stringify(data)]);
  };
  const row = async (code) => (await call("GET", `/api/admin/orders/${code}`)).json.order;
  const dirty = async () => Number((await db.query("SELECT count(*) AS n FROM sync_dirty")).rows[0].n);
  try {
    await add("ILDVN1", "full", "IN_REVIEW", { entity: "NEU" });
    await add("ILDIDG1", "idg", "IN_REVIEW", { nation: "Germany" });
    await add("ILDIDG2", "idg", "IN_REVIEW", { nation: "France" });
    await add("ILDPAID", "full", "PAID", { entity: "HCME" });

    assert.equal((await row("ILDVN1")).pic, null, "no graders entered yet");
    assert.equal((await call("PUT", "/api/admin/grading", CONFIG)).status, 200);
    const vn = await row("ILDVN1");
    assert.equal(vn.pic, "Ann");
    assert.equal(vn.picManual, false);
    assert.equal(Date.parse(vn.gradeDueAt) - Date.parse(new Date(vn.createdAt).toISOString()), 24 * 3_600_000);
    assert.deepEqual([(await row("ILDIDG1")).pic, (await row("ILDIDG2")).pic], ["Cam", "Dũng"]);

    // by hand, and back to automatic
    assert.equal((await call("POST", "/api/admin/orders/ILDVN1/pic", { pic: "Nobody" })).status, 400);
    const before = await dirty();
    assert.equal((await call("POST", "/api/admin/orders/ILDVN1/pic", { pic: "Cam" })).status, 200);
    assert.ok((await dirty()) > before, "a change starts a sheet sync");
    assert.deepEqual([(await row("ILDVN1")).pic, (await row("ILDVN1")).picAuto, (await row("ILDVN1")).picManual], ["Cam", "Ann", true]);
    assert.equal((await call("POST", "/api/admin/orders/ILDVN1/pic", { pic: null })).status, 200);
    assert.equal((await row("ILDVN1")).pic, "Ann");
    assert.equal((await call("POST", "/api/admin/orders/ILDNONE/pic", { pic: "Cam" })).status, 404);

    // OD group: only a paid delegate can be ticked, a tick can be taken away
    assert.equal((await call("POST", "/api/admin/orders/ILDVN1/od-group", { joined: true })).status, 409);
    assert.equal((await call("POST", "/api/admin/orders/ILDPAID/od-group", { joined: "yes" })).status, 400);
    assert.deepEqual((await row("ILDPAID")).odGroup, []);
    for (let i = 0; i < 2; i++) assert.equal((await call("POST", "/api/admin/orders/ILDPAID/od-group", { joined: true })).status, 200);
    const od = (await row("ILDPAID")).odGroup;
    assert.equal(od.length, 1);
    assert.ok(od[0].position === 1 && od[0].by && od[0].at);
    assert.equal((await call("POST", "/api/admin/orders/ILDPAID/od-group", { joined: false })).status, 200);
    assert.deepEqual((await row("ILDPAID")).odGroup, []);
    const log = (await db.query("SELECT kind FROM registration_edits ORDER BY id")).rows.map((r) => r.kind);
    assert.deepEqual(log, ["pic", "pic", "od_group", "od_group"], "a repeated tick is not logged twice");

    // a Combo 3 is ticked per paid member
    await add("ILDCOMBO", "group3", "AWAITING_PAYMENT", { entity: "Hanoi", members: [{ entity: "NEU" }, { entity: "FHN" }] });
    for (const p of [1, 2, 3]) await db.query(`INSERT INTO registration_member_payments (registration_code, position, amount, transfer_content, confirmed_at) VALUES ('ILDCOMBO', $1, 100, $2, $3)`, [p, `C${p}`, p === 2 ? new Date(T0) : null]);
    assert.equal((await row("ILDCOMBO")).pic, "Ben", "the LC of the registrant");
    assert.equal((await call("POST", "/api/admin/orders/ILDCOMBO/od-group", { joined: true, member: 1 })).status, 409);
    assert.equal((await call("POST", "/api/admin/orders/ILDCOMBO/od-group", { joined: true })).status, 200);
    assert.deepEqual((await row("ILDCOMBO")).odGroup.map((x) => x.position), [2]);

    // settings: validated, and used at once
    const g = (await call("GET", "/api/admin/grading")).json;
    assert.deepEqual(g.config, CONFIG);
    assert.ok(g.feeDeadlines.length && g.policy.cutoff && g.policy.keepPercent > 0);
    const cfg = structuredClone(g.config);
    for (const broken of [{ ...cfg, gradeHours: 0 }, { ...cfg, extra: 1 }, { ...cfg, idgOrder: ["Nobody"] }, { ...cfg, graders: [...cfg.graders, { name: "cam", entities: [] }] },
      { ...cfg, graders: [...cfg.graders, { name: "New", entities: ["NEU"] }] }, { ...cfg, graders: [{ name: "New", entities: ["Mars"] }] }]) assert.equal((await call("PUT", "/api/admin/grading", broken)).status, 400);
    cfg.graders[0].entities = ["FHN"]; cfg.graders[2].entities.push("NEU"); cfg.idgOrder = ["Dũng"]; cfg.gradeHours = 12;
    assert.equal((await call("PUT", "/api/admin/grading", cfg)).status, 200);
    const changed = await row("ILDVN1");
    assert.equal(changed.pic, "Cam");
    assert.equal(Date.parse(changed.mailDueAt) - Date.parse(changed.gradeDueAt), 12 * 3_600_000);
    assert.equal((await row("ILDIDG1")).pic, "Dũng");

    // everyone who sees registrations may read, only OC Dele and the Admin may change
    const login = async (role) => {
      const email = `${role}-gr@example.org`, password = "Grading-pass-2027!";
      assert.equal((await call("POST", "/api/admin/users", { email, name: role, role, password })).status, 201);
      return { Authorization: `Bearer ${(await call("POST", "/api/admin/login", { email, password }, {})).json.token}` };
    };
    const [fl, dele] = [await login("fl"), await login("dele")];
    assert.equal((await call("GET", "/api/admin/grading", null, fl)).status, 200);
    assert.equal((await call("PUT", "/api/admin/grading", cfg, fl)).status, 403);
    assert.equal((await call("POST", "/api/admin/orders/ILDPAID/od-group", { joined: true }, fl)).status, 403);
    assert.equal((await call("POST", "/api/admin/orders/ILDPAID/od-group", { joined: true }, dele)).status, 200);
    assert.equal((await call("POST", "/api/admin/orders/ILDVN1/pic", { pic: "Dũng" }, dele)).status, 200);
  } finally { await new Promise((r) => app.server.close(r)); }
});
