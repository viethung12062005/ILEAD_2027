import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { createMailer } from "../src/mail.js";
import { hashPassword, verifyPassword } from "../src/admin_auth.js";
import { PERMISSIONS, permissionsOf } from "../src/rbac.js";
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
const reg = async () => {
  const r = await call("POST", "/api/orders", {
    kind: "registration", customer: { name: `Auth Test ${++n}`, email: `au${n}@example.org`, phone: "0900000000" },
    registration: { package: "early", entity: "Hanoi", role: "Member" }
  }, { "x-region": "vn" });
  assert.equal(r.status, 200, r.text);
  return r.json.order.code;
};

test("password hashing: scrypt$N$r$p$salt$hash with N=2^15, a random salt, and a constant-time check", async () => {
  const h = await hashPassword(PW);
  const [alg, N, r, p, salt, hash] = h.split("$");
  assert.equal(alg, "scrypt"); assert.equal(Number(N), 32768); assert.equal(Number(r), 8); assert.equal(Number(p), 1);
  assert.equal(Buffer.from(salt, "base64url").length, 16);
  assert.ok(hash.length > 20);
  assert.notEqual(h, await hashPassword(PW), "a fresh salt each time");
  assert.equal(await verifyPassword(PW, h), true);
  assert.equal(await verifyPassword(PW + "x", h), false);
  assert.equal(await verifyPassword(PW, "garbage"), false);
  assert.equal(await verifyPassword(PW, "scrypt$32768$8$1$AAAA$"), false);
});

test("login includes role labels and permissions for dele and owner", async () => {
  const dele = await mkUser("dele");
  const deleLogin = await login(dele.email);
  assert.equal(deleLogin.status, 200, deleLogin.text);
  assert.equal(deleLogin.json.user.roleLabel, "OC Dele");
  assert.deepEqual(deleLogin.json.user.permissions, permissionsOf("dele"));

  const owner = await mkUser("owner");
  const ownerLogin = await login(owner.email);
  assert.equal(ownerLogin.status, 200, ownerLogin.text);
  assert.deepEqual(ownerLogin.json.user.permissions, Object.keys(PERMISSIONS));
});

test("legacy ADMIN_TOKEN still works as an owner; /me says so; the admin API is off with neither token nor secret", async () => {
  assert.equal((await call("GET", "/api/admin/orders?stage=in_review", null, legacyH)).status, 200);
  const me = await call("GET", "/api/admin/me", null, legacyH);
  assert.equal(me.status, 200, me.text);
  assert.deepEqual({ ...me.json.user, permissions: undefined }, { id: null, email: null, name: "token", role: "owner", roleLabel: "Admin", legacyToken: true, permissions: undefined });
  assert.ok(me.json.user.permissions.includes("settings.manage"));
  assert.equal((await call("GET", "/api/admin/me")).status, 401);
  assert.equal((await call("GET", "/api/admin/me", null, bearer("nope"))).status, 401);
  assert.equal((await call("GET", "/api/admin/users", null, legacyH)).status, 200); // owner rights
  const off = await mkApp({ ADMIN_TOKEN: "" });
  try {
    assert.equal((await call("GET", "/api/admin/me", null, legacyH, off.base)).status, 404);
    assert.equal((await login("a@b.co", PW, off.base)).status, 404);
  } finally { off.app.server.close(); }
});

test("ADMIN_SESSION_SECRET is optional: with it alone (no ADMIN_TOKEN) accounts still work", async () => {
  const only = await mkApp({ ADMIN_TOKEN: "", ADMIN_SESSION_SECRET: "a-separate-session-secret-for-tests" });
  try {
    await only.app.db.query("INSERT INTO admin_users (email, name, password_hash, role, password_changed_at) VALUES ('boot@example.org','Boot',$1,'owner','2000-01-01')", [await hashPassword(PW)]);
    const l = await login("boot@example.org", PW, only.base);
    assert.equal(l.status, 200, l.text);
    assert.equal((await call("GET", "/api/admin/me", null, bearer(l.json.token), only.base)).json.user.name, "Boot");
    assert.equal((await call("GET", "/api/admin/me", null, legacyH, only.base)).status, 401);
    // a token signed with another secret is not accepted by this app
    assert.equal((await call("GET", "/api/admin/me", null, bearer(l.json.token))).status, 401);
  } finally { only.app.server.close(); }
});

test("create account: owner only, validation, e-mail normalised, duplicate is 409, no hash in any answer", async () => {
  const u = await mkUser("dele");
  const dup = await call("POST", "/api/admin/users", { email: u.email.toUpperCase(), name: "Dup", role: "dele", password: PW }, legacyH);
  assert.equal(dup.status, 409); assert.equal(dup.json.code, "email_taken");
  for (const bad of [
    { email: "not valid", name: "A", role: "dele", password: PW },
    { email: "ab", name: "A", role: "dele", password: PW }, // too short
    { email: "x1@example.org", name: "", role: "dele", password: PW },
    { email: "x2@example.org", name: "A", role: "root", password: PW },
    { email: "x3@example.org", name: "A", role: "dele" },
    { email: "x4@example.org", name: "A", role: "dele", password: "short" },
    { email: "x5@example.org", name: "A", role: "dele", password: "12345678901" }, // 11 characters
    { email: "x6@example.org", name: "A", role: "dele", password: PW, admin: true },
    { email: "x7@example.org", name: "A", role: "dele", password: "x".repeat(201) }
  ]) assert.equal((await call("POST", "/api/admin/users", bad, legacyH)).status, 400, JSON.stringify(bad).slice(0, 60));
  assert.equal((await call("POST", "/api/admin/users", { email: "Hung.Admin", name: "A", role: "dele", password: PW }, legacyH)).status, 201); // a user name, lower-cased
  assert.equal((await call("POST", "/api/admin/users", { email: "x8@example.org", name: "A", role: "dele", password: "123456789012" }, legacyH)).status, 201); // exactly 12
  assert.equal((await call("POST", "/api/admin/users", { email: "x9@example.org", name: "A", role: "dele", password: PW })).status, 401);
  const list = await call("GET", "/api/admin/users", null, legacyH);
  assert.equal(list.status, 200);
  assert.ok(list.json.users.find((x) => x.email === u.email));
  assert.equal(list.json.users.find((x) => x.email === u.email).createdBy, "token");
  const stored = (await app.db.query("SELECT password_hash FROM admin_users WHERE email=$1", [u.email])).rows[0].password_hash;
  assert.match(stored, /^scrypt\$32768\$8\$1\$/);
  for (const text of [list.text, dup.text, JSON.stringify((await call("PATCH", `/api/admin/users/${u.id}`, { name: "Renamed" }, legacyH)).json)]) {
    assert.doesNotMatch(text, /password|hash|scrypt/i);
  }
});

test("login: success returns a token, the user and an expiry; no hash, and the answer is not cached", async () => {
  const u = await mkUser("dele");
  const r = await login(u.email.toUpperCase());
  assert.equal(r.status, 200, r.text);
  assert.match(r.json.token, /^ils1\.[\w-]+\.[\w-]+$/);
  assert.equal(r.json.expiresAt, new Date(NOW + 12 * 3600 * 1000).toISOString());
  assert.deepEqual(Object.keys(r.json.user).sort(), ["active", "createdAt", "createdBy", "email", "id", "lastLoginAt", "name", "permissions", "role", "roleLabel"]);
  assert.doesNotMatch(r.text, /password|hash|scrypt/i);
  const me = await call("GET", "/api/admin/me", null, bearer(r.json.token));
  assert.equal(me.json.user.email, u.email); assert.equal(me.json.user.role, "dele"); assert.equal(me.json.user.legacyToken, false);
  const row = (await app.db.query("SELECT last_login_at FROM admin_users WHERE id=$1", [u.id])).rows[0];
  assert.ok(row.last_login_at);
  const x = await fetch(`${base}/api/admin/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: u.email, password: PW }) });
  assert.equal(x.headers.get("cache-control"), "no-store");
});

test("login failures look the same: unknown e-mail, wrong password, deactivated account, bad shapes", async () => {
  const u = await mkUser("dele"), gone = await mkUser("dele");
  await call("PATCH", `/api/admin/users/${gone.id}`, { active: false }, legacyH);
  const answers = [
    await login("nobody@example.org"),
    await login(u.email, "wrong password!!"),
    await login(gone.email),
    await login(u.email, ""),
    await call("POST", "/api/admin/login", { email: u.email }),
    await call("POST", "/api/admin/login", { email: u.email, password: 12345678901234 }),
    await call("POST", "/api/admin/login", {}),
    await login("", PW)
  ];
  for (const a of answers) {
    assert.equal(a.status, 401, a.text);
    assert.equal(a.text, answers[0].text, "same body for every failure");
    assert.equal(a.json.code, "invalid_credentials");
  }
  assert.equal((await call("POST", "/api/admin/login", { email: u.email, password: PW }, { "Content-Type": "text/plain" })).status, 415);
});

test("login is rate limited per client address and per e-mail", async () => {
  const lim = await mkApp({ ADMIN_LOGIN_RATE_LIMIT: "3", ADMIN_LOGIN_EMAIL_RATE_LIMIT: "100" });
  try {
    for (let i = 0; i < 3; i++) assert.equal((await login(`a${i}@example.org`, PW, lim.base)).status, 401);
    const r = await login("a9@example.org", PW, lim.base);
    assert.equal(r.status, 429); assert.equal(r.json.code, "rate_limited");
  } finally { lim.app.server.close(); }
  const per = await mkApp({ ADMIN_LOGIN_RATE_LIMIT: "100", ADMIN_LOGIN_EMAIL_RATE_LIMIT: "2" });
  try {
    assert.equal((await login("same@example.org", PW, per.base)).status, 401);
    assert.equal((await login("SAME@example.org", PW, per.base)).status, 401);
    assert.equal((await login("same@example.org", PW, per.base)).status, 429);
    assert.equal((await login("other@example.org", PW, per.base)).status, 401); // another e-mail is not affected
  } finally { per.app.server.close(); }
});

test("a session expires after 12 hours (ADMIN_SESSION_HOURS) and a tampered or foreign token is refused", async () => {
  const u = await mkUser("dele");
  const t = await session(u);
  assert.equal((await call("GET", "/api/admin/me", null, bearer(t))).status, 200);
  const [pre, payload, sig] = t.split(".");
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload, "base64url")), u: u.id + 1000, e: NOW + 1e12 })).toString("base64url");
  for (const bad of [`${pre}.${forged}.${sig}`, `${pre}.${payload}.${sig.slice(0, -2)}AA`, `${pre}.${payload}`, `${pre}.${payload}.`, `xx.${payload}.${sig}`, t + "x", "ils1..", "ils1.e30.e30"]) {
    assert.equal((await call("GET", "/api/admin/me", null, bearer(bad))).status, 401, bad.slice(0, 30));
  }
  clock = NOW + 12 * 3600 * 1000 - 1;
  assert.equal((await call("GET", "/api/admin/me", null, bearer(t))).status, 200);
  clock = NOW + 12 * 3600 * 1000;
  assert.equal((await call("GET", "/api/admin/me", null, bearer(t))).status, 401);
  clock = NOW;
  const short = await mkApp({ ADMIN_SESSION_HOURS: "1" });
  try {
    await short.app.db.query("INSERT INTO admin_users (email, name, password_hash, role, password_changed_at) VALUES ('s@example.org','S',$1,'dele','2000-01-01')", [await hashPassword(PW)]);
    const l = await login("s@example.org", PW, short.base);
    assert.equal(l.json.expiresAt, new Date(NOW + 3600 * 1000).toISOString());
  } finally { short.app.server.close(); }
});

test("deactivating an account ends its session on the very next request; reactivating does not revive an old password", async () => {
  const u = await mkUser("dele");
  const t = await session(u);
  assert.equal((await call("GET", "/api/admin/counts", null, bearer(t))).status, 200);
  assert.equal((await call("PATCH", `/api/admin/users/${u.id}`, { active: false }, legacyH)).status, 200);
  assert.equal((await call("GET", "/api/admin/counts", null, bearer(t))).status, 401);
  assert.equal((await login(u.email)).status, 401);
  assert.equal((await call("PATCH", `/api/admin/users/${u.id}`, { active: true }, legacyH)).status, 200);
  assert.equal((await login(u.email)).status, 200);
});

test("changing a password ends older sessions; the new password works and the old one does not", async () => {
  const u = await mkUser("dele");
  const old = await session(u);
  clock = NOW + 1000;
  const short = await call("PATCH", `/api/admin/users/${u.id}`, { password: "too short" }, legacyH);
  assert.equal(short.status, 400);
  assert.equal((await call("GET", "/api/admin/me", null, bearer(old))).status, 200, "a refused change leaves the session alone");
  assert.equal((await call("PATCH", `/api/admin/users/${u.id}`, { password: "a brand new passphrase" }, legacyH)).status, 200);
  assert.equal((await call("GET", "/api/admin/me", null, bearer(old))).status, 401);
  assert.equal((await login(u.email, PW)).status, 401);
  const fresh = await login(u.email, "a brand new passphrase");
  assert.equal(fresh.status, 200, fresh.text);
  assert.equal((await call("GET", "/api/admin/me", null, bearer(fresh.json.token))).status, 200);
  clock = NOW;
});

test("roles: an oc account runs the registrations but cannot manage accounts (403); an owner can", async () => {
  const oc = await mkUser("dele"), owner = await mkUser("owner");
  const ot = await session(oc), wt = await session(owner);
  assert.equal((await call("GET", "/api/admin/orders?stage=in_review", null, bearer(ot))).status, 200);
  assert.equal((await call("GET", "/api/admin/me", null, bearer(ot))).status, 200);
  for (const [m, p, b] of [["GET", "/api/admin/users"], ["POST", "/api/admin/users", { email: "z@example.org", name: "Z", role: "dele", password: PW }], ["PATCH", `/api/admin/users/${oc.id}`, { role: "owner" }]]) {
    const r = await call(m, p, b, bearer(ot));
    assert.equal(r.status, 403, `${m} ${p}`); assert.equal(r.json.code, "forbidden");
  }
  assert.equal((await call("GET", "/api/admin/users", null, bearer(wt))).status, 200);
  assert.equal((await call("PATCH", `/api/admin/users/${oc.id}`, { role: "owner" }, bearer(wt))).status, 200);
  assert.equal((await call("GET", "/api/admin/users", null, bearer(ot))).status, 200, "role changes apply at once");
  assert.equal((await call("PATCH", "/api/admin/users/999999", { name: "x" }, legacyH)).status, 404);
  assert.equal((await call("PATCH", "/api/admin/users/abc", { name: "x" }, legacyH)).status, 404);
  assert.equal((await call("PATCH", `/api/admin/users/${oc.id}`, {}, legacyH)).status, 400);
  assert.equal((await call("PATCH", `/api/admin/users/${oc.id}`, { email: "new@example.org" }, legacyH)).status, 400);
  assert.equal((await call("PATCH", `/api/admin/users/${oc.id}`, { active: "no" }, legacyH)).status, 400);
});

test("the last active owner cannot be deactivated or demoted (the legacy token does not count)", async () => {
  const lone = await mkApp();
  try {
    const mk = async (email, role) => (await call("POST", "/api/admin/users", { email, name: email, role, password: PW }, legacyH, lone.base)).json.user;
    const a = await mk("o1@example.org", "owner"), b = await mk("o2@example.org", "owner"), oc = await mk("oc@example.org", "dele");
    const patch = (id, body) => call("PATCH", `/api/admin/users/${id}`, body, legacyH, lone.base);
    assert.equal((await patch(a.id, { role: "dele" })).status, 200); // b is still an owner
    for (const body of [{ active: false }, { role: "dele" }, { role: "dele", active: false }]) {
      const r = await patch(b.id, body);
      assert.equal(r.status, 409, JSON.stringify(body)); assert.equal(r.json.code, "last_owner");
    }
    assert.equal((await patch(b.id, { name: "Still owner", role: "owner" })).status, 200);
    assert.equal((await patch(oc.id, { active: false })).status, 200); // only owners are protected
    assert.equal((await patch(a.id, { role: "owner" })).status, 200);
    assert.equal((await patch(b.id, { active: false })).status, 200); // a is an owner again
    assert.equal((await patch(a.id, { active: false })).status, 409);
  } finally { lone.app.server.close(); }
});

test("\"by\" defaults to the signed-in person's name on confirm, approve, adjustments and decide; an explicit by wins; the shared token adds none", async () => {
  const u = await mkUser("owner");
  const t = await session(u);
  const h = bearer(t);
  const a = await reg(), b = await reg(), c = await reg(), d = await reg();
  const ap = await call("POST", `/api/admin/orders/${a}/approve`, {}, h);
  assert.equal(ap.status, 200, ap.text); assert.equal(ap.json.order.reviewedBy, u.name);
  const cf = await call("POST", `/api/admin/orders/${a}/confirm`, {}, h);
  assert.equal(cf.status, 200, cf.text);
  assert.equal((await app.db.query("SELECT confirmed_by FROM registrations WHERE code=$1", [a])).rows[0].confirmed_by, u.name);
  const adj = await call("POST", `/api/admin/orders/${a}/adjustments`, { kind: "late_fine", amount: 0, reason: "r" }, h);
  assert.equal(adj.status, 201, adj.text); assert.equal(adj.json.adjustment.createdBy, u.name);
  const upd = await call("PATCH", `/api/admin/adjustments/${adj.json.adjustment.id}`, { status: "waived" }, h);
  assert.equal(upd.json.adjustment.updatedBy, u.name);
  const nt = await call("POST", `/api/admin/adjustments/${adj.json.adjustment.id}/notified`, {}, h);
  assert.equal(nt.json.adjustment.updatedBy, u.name);
  const vd = await call("POST", `/api/admin/adjustments/${adj.json.adjustment.id}/void`, { reason: "mistake" }, h);
  assert.equal(vd.json.adjustment.updatedBy, u.name);
  // an explicit by is kept
  assert.equal((await call("POST", `/api/admin/orders/${b}/approve`, { by: "Someone Else" }, h)).json.order.reviewedBy, "Someone Else");
  // decide
  const tk = (await call("GET", "/api/admin/me", null, h)).status; assert.equal(tk, 200);
  const o = await call("POST", "/api/orders", { kind: "registration", customer: { name: "Decide By", email: "decby@example.org", phone: "0900000000" }, registration: { package: "early", entity: "Hanoi", role: "Member" } }, { "x-region": "vn" });
  await call("POST", `/api/orders/${o.json.order.code}/cancel-request`, { reason: "x" }, { "X-Order-Token": o.json.pollToken });
  const dc = await call("POST", `/api/admin/orders/${o.json.order.code}/cancel-request/decide`, { decision: "approved" }, h);
  assert.equal(dc.status, 200, dc.text); assert.equal(dc.json.order.cancelRequestDecidedBy, u.name);
  // the shared token is not a person: no default on the old routes (behaviour unchanged), "token" on the new decide route
  const lg = await call("POST", `/api/admin/orders/${c}/approve`, {}, legacyH);
  assert.equal(lg.json.order.reviewedBy, null);
  const lg2 = await call("POST", `/api/admin/orders/${d}/approve`, { by: "Named" }, legacyH);
  assert.equal(lg2.json.order.reviewedBy, "Named");
  const dc2 = await call("POST", "/api/orders", { kind: "registration", customer: { name: "Decide Two", email: "decby2@example.org", phone: "0900000000" }, registration: { package: "early", entity: "Hanoi", role: "Member" } }, { "x-region": "vn" });
  await call("POST", `/api/orders/${dc2.json.order.code}/cancel-request`, { reason: "x" }, { "X-Order-Token": dc2.json.pollToken });
  const r2 = await call("POST", `/api/admin/orders/${dc2.json.order.code}/cancel-request/decide`, { decision: "declined" }, legacyH);
  assert.equal(r2.json.order.cancelRequestDecidedBy, "token");
});

test("no hash or secret leaks anywhere: list, create, patch, login, me, errors", async () => {
  const u = await mkUser("owner");
  const t = await session(u);
  const outputs = [
    (await call("GET", "/api/admin/users", null, bearer(t))).text,
    (await call("PATCH", `/api/admin/users/${u.id}`, { name: "Renamed Owner" }, bearer(t))).text,
    (await call("GET", "/api/admin/me", null, bearer(t))).text,
    (await login(u.email, "nope nope nope nope")).text,
    (await call("POST", "/api/admin/users", { email: u.email, name: "x", role: "dele", password: PW }, bearer(t))).text
  ];
  for (const o of outputs) assert.doesNotMatch(o, /scrypt|password_hash|passwordHash|"hash"|legacy-admin-token/i);
});
