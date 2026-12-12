import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { openDbForTest, closeTestDbs } from "./helpers.js";
let app, base, db;
before(async () => {
  db = await openDbForTest();
  app = createApp({ env: { NODE_ENV: "test", ADMIN_TOKEN: "settings-test", IDG_BOOKLET_URL: "https://example.org/default" }, db });
  await new Promise((resolve) => app.server.listen(0, resolve));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(async () => { app.server.close(); await closeTestDbs(); });
async function call(method, path, body, auth = true, region = "vn") {
  const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json", "X-Region": region, ...(auth ? { Authorization: "Bearer settings-test" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: r.status, data: await r.json(), cache: r.headers.get("cache-control") };
}
test("settings auth, updates, validation, public freshness and fallback", async () => {
  assert.equal((await call("GET", "/api/admin/settings", null, false)).status, 401);
  let r = await call("GET", "/api/admin/settings");
  assert.deepEqual(r.data, { ok: true, bookletUrlVn: "", bookletUrlIdg: "https://example.org/default" });
  r = await call("PUT", "/api/admin/settings", { bookletUrlVn: "https://example.org/vn", bookletUrlIdg: "https://example.org/idg" });
  assert.equal(r.status, 200);
  let config = await call("GET", "/api/registration/config", null, false, "vn");
  assert.deepEqual(config.data.bookletUrls, { vn: "https://example.org/vn" });
  config = await call("GET", "/api/registration/config", null, false, "intl");
  assert.deepEqual(config.data.bookletUrls, { idg: "https://example.org/idg" });
  assert.equal(config.data.idgForm.bookletUrl, config.data.bookletUrls.idg);
  assert.equal(config.cache, "no-store");
  for (const bad of ["http://example.org", "/relative", "https://example.org/" + "a".repeat(500), 4]) {
    r = await call("PUT", "/api/admin/settings", { bookletUrlVn: bad, bookletUrlIdg: bad });
    assert.equal(r.status, 400); assert.ok(r.data.fields.bookletUrlVn); assert.ok(r.data.fields.bookletUrlIdg);
  }
  r = await call("PUT", "/api/admin/settings", { bookletUrlIdg: "" });
  assert.equal(r.data.bookletUrlIdg, "https://example.org/default");
  assert.equal(r.data.bookletUrlVn, "https://example.org/vn");
  assert.equal((await db.query("SELECT value FROM app_settings WHERE key=$1", ["booklet_url_idg"])).rows[0].value, "");
});
