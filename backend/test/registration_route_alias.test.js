import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";

test("registration and legacy admin routes share authorization and mark the legacy route", async () => {
  const app = createApp({ env: { NODE_ENV: "test", ADMIN_TOKEN: "test-token" }, db: {} });
  await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  try {
    const oldResponse = await fetch(`${base}/api/admin/orders`);
    const newResponse = await fetch(`${base}/api/admin/registrations`);
    assert.equal(oldResponse.status, 401);
    assert.equal(newResponse.status, oldResponse.status);
    assert.deepEqual(await newResponse.json(), await oldResponse.json());
    assert.equal(oldResponse.headers.get("deprecation"), "true");
    assert.equal(newResponse.headers.get("deprecation"), null);
  } finally {
    await app.close();
  }
});
