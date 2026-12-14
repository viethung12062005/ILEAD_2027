import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { createMailer } from "../src/mail.js";
import { hashPassword } from "../src/admin_auth.js";
import { openDbForTest, closeTestDbs } from "./helpers.js";

/* Admin rate limits: the default ADMIN_RATE_LIMIT (600 per 10 min per IP) must let a normal admin UI load pass,
   while the login limiter keeps refusing after its own limit. */
const NOW = Date.parse("2026-12-12T10:00:00+07:00");
const PW = "correct horse battery";
const SECRET = "admin-rate-limit-test-session-secret-0123456789";

const mkApp = async (env = {}) => {
  const a = createApp({
    env: { NODE_ENV: "test", ADMIN_SESSION_SECRET: SECRET, ...env },
    db: await openDbForTest(), mailer: createMailer(), now: () => NOW, roundsNow: () => NOW
  });
  await new Promise((r) => a.server.listen(0, r));
  return { app: a, base: `http://127.0.0.1:${a.server.address().port}` };
};
const call = async (base, method, path, body, headers = {}) => {
  const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, json, text };
};
const login = (base, email, pw = PW) => call(base, "POST", "/api/admin/login", { email, password: pw });
const addOwner = async (app, email) => {
  await app.db.query(
    "INSERT INTO admin_users (email, name, password_hash, role, password_changed_at) VALUES ($1,'Rate Test',$2,'owner','2000-01-01')",
    [email, await hashPassword(PW)]
  );
};

test("100 consecutive GET /api/admin/me from one IP with a valid session all succeed under the default ADMIN_RATE_LIMIT; the login limiter still refuses after its limit", async () => {
  const { app, base } = await mkApp({ ADMIN_LOGIN_RATE_LIMIT: "3", ADMIN_LOGIN_EMAIL_RATE_LIMIT: "100" });
  try {
    await addOwner(app, "rate-owner@example.org");
    const session = await login(base, "rate-owner@example.org");
    assert.equal(session.status, 200, session.text);
    const headers = { Authorization: `Bearer ${session.json.token}` };
    for (let i = 1; i <= 100; i++) {
      const me = await call(base, "GET", "/api/admin/me", null, headers);
      assert.equal(me.status, 200, `request ${i}: ${me.text}`);
    }
    // The login limiter is separate: failed sign-ins from the same IP are refused once over ADMIN_LOGIN_RATE_LIMIT.
    let refused = null;
    for (let i = 0; i < 6 && !refused; i++) {
      const r = await login(base, `nobody${i}@example.org`, "wrong password!!");
      if (r.status === 429) refused = r;
      else assert.equal(r.status, 401, r.text);
    }
    assert.ok(refused, "login limiter never refused");
    assert.equal(refused.json.code, "rate_limited");
  } finally { app.server.close(); await closeTestDbs(); }
});
