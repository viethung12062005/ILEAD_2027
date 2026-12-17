import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { allowed, ruleFor } from "../src/rbac.js";
import { openDbForTest, closeTestDbs } from "./helpers.js";
import { SITE } from "../src/catalog.js";
SITE.roundsNowOverride = "2026-12-17T10:00:00+07:00";

const LEGACY = "legacy-admin-token-for-tests";
const legacyH = { Authorization: `Bearer ${LEGACY}` };
const PW = "correct horse battery";
let app, base, db, n = 0;
before(async () => {
  db = await openDbForTest();
  app = createApp({ env: { NODE_ENV: "test", ADMIN_TOKEN: LEGACY, ORDER_RATE_LIMIT: "500", ADMIN_RATE_LIMIT: "500", ADMIN_LOGIN_RATE_LIMIT: "500", ADMIN_LOGIN_EMAIL_RATE_LIMIT: "500" }, db });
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
const staff = async (role) => {
  const email = `mode${++n}@example.org`;
  assert.equal((await call("POST", "/api/admin/users", { email, name: `S${n}`, role, password: PW }, legacyH)).status, 201);
  const l = await call("POST", "/api/admin/login", { email, password: PW });
  return { Authorization: `Bearer ${l.json.token}` };
};
const config = async (region = "vn") => (await call("GET", "/api/registration/config", null, { "X-Region": region })).json;
const place = (email = `p${++n}@example.org`) => call("POST", "/api/orders", { kind: "registration", customer: { name: "An", email }, registration: { package: "full" } });

test("rbac: reading needs orders.view, changing needs orders.manage", () => {
  const get = ruleFor("GET", "/api/admin/registration-mode"), put = ruleFor("PUT", "/api/admin/registration-mode");
  assert.deepEqual([get.permission, put.permission], ["orders.view", "orders.manage"]);
  for (const [role, canPut] of [["owner", true], ["dele", true], ["fl", false], ["promo", false]]) assert.equal(allowed(role, put), canPut, role);
});

test("open by default: the config says open and registrations go through", async () => {
  assert.equal((await config()).uiMode, "open");
  assert.equal((await place()).status, 200);
});

test("only an account with orders.manage can switch; others get 403 and nothing changes", async () => {
  for (const role of ["fl", "promo"]) {
    const h = await staff(role);
    assert.equal((await call("PUT", "/api/admin/registration-mode", { uiMode: "preview" }, h)).status, 403, role);
  }
  assert.equal((await call("PUT", "/api/admin/registration-mode", { uiMode: "preview" })).status, 401);
  assert.equal((await config()).uiMode, "open");
  assert.equal((await call("GET", "/api/admin/registration-mode", null, await staff("promo"))).status, 403);
});

test("invalid values are refused", async () => {
  const h = await staff("dele");
  for (const v of ["closed", "", null, 1]) assert.equal((await call("PUT", "/api/admin/registration-mode", { uiMode: v }, h)).status, 400, String(v));
});

test("preview: config exposes it, the public endpoint refuses with registration_preview, admin edits are unaffected, open reverses it", async () => {
  const dele = await staff("dele");
  const code = (await place()).json.order.code; // created while open
  const put = await call("PUT", "/api/admin/registration-mode", { uiMode: "preview" }, dele);
  assert.equal(put.status, 200);
  assert.equal(put.json.uiMode, "preview");
  assert.equal((await call("GET", "/api/admin/registration-mode", null, dele)).json.uiMode, "preview");
  assert.equal((await config()).uiMode, "preview");
  const refused = await place();
  assert.equal(refused.status, 409);
  assert.equal(refused.json.code, "registration_preview");
  /* admin edit of an existing registration still works */
  const edit = await call("PATCH", `/api/admin/orders/${code}`, { name: "An Nguyen" }, dele);
  assert.notEqual(edit.json?.code, "registration_preview");
  assert.equal((await call("PUT", "/api/admin/registration-mode", { uiMode: "open" }, dele)).json.uiMode, "open");
  assert.equal((await config()).uiMode, "open");
  assert.equal((await place()).status, 200);
});

test("IDG config and registrations are not gated by the Vietnam preview", async () => {
  await call("PUT", "/api/admin/registration-mode", { uiMode: "preview" }, legacyH);
  assert.equal((await config("intl")).uiMode, undefined);
  const r = await call("POST", "/api/orders", { kind: "registration", customer: { name: "Ian", email: "ian-mode@example.org" }, registration: { package: "idg" } }, { "X-Region": "intl" });
  assert.notEqual(r.json?.code, "registration_preview");
  await call("PUT", "/api/admin/registration-mode", { uiMode: "open" }, legacyH);
});

test("every change is logged with who, old and new value", async () => {
  const rows = (await db.query("SELECT key, old_value, new_value, by_user FROM app_settings_log ORDER BY id")).rows;
  assert.ok(rows.length >= 3);
  assert.deepEqual([rows[0].key, rows[0].old_value, rows[0].new_value], ["registration_ui_mode", "open", "preview"]);
  assert.ok(rows.every((r) => r.by_user));
  assert.ok(rows.some((r) => r.old_value === "preview" && r.new_value === "open"));
});
