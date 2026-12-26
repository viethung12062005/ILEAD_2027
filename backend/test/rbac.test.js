import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { createAdminRoutes } from "../src/routes-admin.js";
import { allowed, ruleFor } from "../src/rbac.js";
import { createMailer } from "../src/mail.js";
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
  "dashboard.money": ["promo", "fl"],
  "orders.view": ["promo", "dele", "fl"],
  "orders.export": ["dele", "fl"],
  "orders.manage": ["dele"],
  "payments.manage": ["fl"],
  "adjustments.view": ["promo", "dele", "fl"],
  "analytics.view": ["promo"],
  "analytics.manage": ["promo"],
  "vouchers.manage": ["promo"],
  "mail.manage": ["dele"],
  "settings.manage": [],
  "users.manage": [],
  "sync.manage": []
};
const routes = [
  ["dashboard.view", "GET", "/api/admin/dashboard"],
  ["orders.view", "GET", "/api/admin/orders"],
  ["orders.export", "GET", "/api/admin/orders/export.csv"],
  ["orders.manage", "GET", "/api/admin/orders/ABC/edit"],
  ["orders.manage", "GET", "/api/admin/order-options"],
  ["payments.manage", "GET", "/api/admin/finance-summary"],
  ["adjustments.view", "GET", "/api/admin/adjustments"],
  ["analytics.view", "GET", "/api/admin/analytics"],
  ["analytics.manage", "POST", "/api/admin/utm-links"],
  ["vouchers.manage", "GET", "/api/admin/merch-campaigns"],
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
    assert.equal(Object.hasOwn(dashboard.json, "money"), owner || role === "fl" || role === "promo");
    if (!owner) {
      const unknown = await call("GET", "/api/admin/not-a-route", null, headers);
      assert.equal(unknown.status, 404);
      assert.equal(allowed(role, ruleFor("GET", "/api/admin/not-a-route")), false);
    }
  });
}

/* OC Promo reads Registrations and Adjustments and changes nothing. The route list is read from the handlers, so a new mutating
   admin route is covered without editing this test. UTM links (analytics.manage) and merch voucher campaigns (vouchers.manage)
   are Promo's own work, and login is public. */
const PROMO_MAY_WRITE = /^\/api\/admin\/(utm-links|merch-campaigns|login)/;
const samplePath = (re) => re.source.replace(/^\^|\$$/g, "").replace(/\\\//g, "/")
  .replace("([A-Za-z0-9]+)", "ABC").replace("([A-Za-z0-9_]+)", "att_" + "0".repeat(32)).replace("([a-z_]{1,40})", "payment")
  .replace("([a-z_]+)", "vat_document").replace("([a-z0-9_]+)", "id_front").replace("([123])", "1").replace("([0-9]+)", "1").replace("(\\d{1,12})", "1")
  .replace(/\((?:\?:)?([a-z-]+)(?:\|[a-z-]+)*\)/, "$1");

test("OC Promo: every mutating admin route answers 403, on both path spellings, and the export too", async () => {
  const headers = bearer(await session(await mkUser("promo")));
  const mutating = createAdminRoutes({}).filter(([method, re]) => method !== "GET" && !PROMO_MAY_WRITE.test(samplePath(re)));
  assert.ok(mutating.length >= 25, String(mutating.length));
  const calls = [];
  for (const [method, re] of mutating) {
    /* Alternations such as (approve|reject|...) are expanded so that each action is tried. */
    const alternatives = re.source.match(/\(([a-z-]+(?:\|[a-z-]+)+)\)/);
    for (const word of alternatives ? alternatives[1].split("|") : [null]) {
      const one = word ? new RegExp(re.source.replace(alternatives[0], word)) : re;
      const path = samplePath(one);
      assert.match(path, one, `no sample path for ${re}`);
      calls.push([method, path]);
    }
  }
  calls.push(["GET", "/api/admin/finance-summary"], ["GET", "/api/admin/orders/export.csv"], ["GET", "/api/admin/orders/export.csv?full=1"]);
  for (const [method, path] of calls) {
    for (const spelling of new Set([path, path.replace("/api/admin/orders", "/api/admin/registrations")])) {
      const r = await call(method, spelling, method === "GET" || method === "DELETE" ? null : {}, headers);
      assert.equal(r.status, 403, `${method} ${spelling}: ${r.status} ${r.text}`);
      assert.equal(r.json.code, "forbidden", `${method} ${spelling}`);
    }
  }
});

test("the per-member payment confirmed mail needs the same permission as paid-mail", () => {
  for (const path of ["/api/admin/orders/ABC/paid-mail", "/api/admin/orders/ABC/members/2/paid-mail"]) assert.deepEqual(ruleFor("POST", path), { permission: "payments.manage" }, path);
});
