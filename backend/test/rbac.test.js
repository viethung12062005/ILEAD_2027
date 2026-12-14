import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { allowed, ruleFor } from "../src/rbac.js";
import { createMailer } from "../src/mail.js";
import { hashPassword } from "../src/admin_auth.js";
import { SITE } from "../src/catalog.js";
import { openDbForTest, closeTestDbs } from "./helpers.js";

/* Personal admin accounts next to the shared ADMIN_TOKEN (kept as a break-glass owner credential). */
const NOW = Date.parse("2026-12-12T10:00:00+07:00");
SITE.roundsNowOverride = "2026-12-12T10:00:00+07:00";
const LEGACY = "legacy-admin-token-for-tests";
const legacyH = { Authorization: `Bearer ${LEGACY}` };
const PW = "correct horse battery";
let app, base, clock = NOW, n = 0;

const mkApp = async (env = {}) => {
  const a = createApp({
    env: { NODE_ENV: "test", ADMIN_TOKEN: LEGACY, ORDER_RATE_LIMIT: "1000", ADMIN_RATE_LIMIT: "1000", ADMIN_LOGIN_RATE_LIMIT: "1000", ADMIN_LOGIN_EMAIL_RATE_LIMIT: "1000", ...env },
    db: await openDbForTest(), mailer: createMailer(), now: () => clock, roundsNow: () => NOW
  });
  await new Promise((r) => a.server.listen(0, r));
  return { app: a, base: `http://127.0.0.1:${a.server.address().port}` };
};
before(async () => { ({ app, base } = await mkApp()); });
after(async () => { app.server.close(); await closeTestDbs(); });

const call = async (method, path, body, headers = {}, b = base) => {
  const r = await fetch(b + path, { method, headers: { "Content-Type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, json, text };
};
const bearer = (t) => ({ Authorization: `Bearer ${t}` });
const mkUser = async (role = "dele", extra = {}) => {
  const email = `Staff${++n}@Example.org`;
  const r = await call("POST", "/api/admin/users", { email, name: `Staff ${n}`, role, password: PW, ...extra }, legacyH);
  assert.equal(r.status, 201, r.text);
  return { id: r.json.user.id, email: email.toLowerCase(), name: `Staff ${n}` };
};
const login = async (email, password = PW, b = base) => call("POST", "/api/admin/login", { email, password }, {}, b);
const session = async (u) => { const r = await login(u.email); assert.equal(r.status, 200, r.text); return r.json.token; };

const matrix = {
  "dashboard.view": ["promo", "dele", "fl"],
  "orders.view": ["dele", "fl"],
  "orders.manage": ["dele"],
  "payments.manage": ["fl"],
  "adjustments.view": ["dele", "fl"],
  "vouchers.view": ["promo", "dele", "fl"],
  "vouchers.manage": ["promo"],
  "analytics.view": ["promo"],
  "analytics.manage": ["promo"],
  "mail.manage": ["dele"],
  "settings.manage": [],
  "users.manage": [],
  "sync.manage": []
};
const routes = [
  ["dashboard.view", "GET", "/api/admin/dashboard"],
  ["orders.view", "GET", "/api/admin/orders"],
  ["orders.manage", "GET", "/api/admin/orders/ABC/edit"],
  ["payments.manage", "GET", "/api/admin/finance-summary"],
  ["adjustments.view", "GET", "/api/admin/adjustments"],
  ["vouchers.view", "GET", "/api/admin/vouchers"],
  ["vouchers.manage", "POST", "/api/admin/vouchers"],
  ["analytics.view", "GET", "/api/admin/analytics"],
  ["analytics.manage", "POST", "/api/admin/utm-links"],
  ["mail.manage", "GET", "/api/admin/mail-templates/payment"],
  ["settings.manage", "GET", "/api/admin/settings"],
  ["users.manage", "GET", "/api/admin/users"],
  ["sync.manage", "GET", "/api/admin/sync/status"]
];
const labels = { owner: "Admin", promo: "OC Promo", dele: "OC Dele", fl: "OC F&L" };

for (const role of ["owner", "promo", "dele", "fl", "legacy"]) {
  test(`${role}: admin routes enforce the permission matrix`, async () => {
    const token = role === "legacy" ? LEGACY : await session(await mkUser(role));
    const headers = bearer(token);
    const owner = role === "owner" || role === "legacy";
    for (const [permission, method, path] of routes) {
      const response = await call(method, path, method === "POST" ? {} : null, headers);
      const permitted = owner || matrix[permission].includes(role);
      if (permitted) assert.notEqual(response.status, 403, `${role} ${method} ${path}: ${response.text}`);
      else {
        assert.equal(response.status, 403, `${role} ${method} ${path}: ${response.text}`);
        assert.equal(response.json.code, "forbidden");
      }
    }
    for (const path of ["/api/admin/me", "/api/admin/counts"]) {
      const response = await call("GET", path, null, headers);
      assert.equal(response.status, 200, `${role} ${path}: ${response.text}`);
    }
    const me = await call("GET", "/api/admin/me", null, headers);
    assert.equal(me.json.user.roleLabel, labels[owner ? "owner" : role]);
    assert.deepEqual([...me.json.user.permissions].sort(), Object.keys(matrix).filter((p) => owner || matrix[p].includes(role)).sort());
    const dashboard = await call("GET", "/api/admin/dashboard", null, headers);
    assert.equal(dashboard.status, 200, dashboard.text);
    assert.equal(Object.hasOwn(dashboard.json, "money"), owner || role === "fl");
    if (!owner) {
      const unknown = await call("GET", "/api/admin/not-a-route", null, headers);
      assert.equal(unknown.status, 404);
      assert.equal(allowed(role, ruleFor("GET", "/api/admin/not-a-route")), false);
    }
  });
}
