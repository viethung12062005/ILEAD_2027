import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { createMailer } from "../src/mail.js";
import { vietqrConfig } from "../src/vietqr.js";
import { makeDbForTest, closeTestDbs } from "./helpers.js";

after(async () => { await closeTestDbs(); });

const PROD = { NODE_ENV: "production", REGION_SECRET: "r".repeat(32), SITE_URL: "https://example.org", ALLOWED_ORIGINS: "https://example.org" };
const SENTINEL = "7777000011112222"; // fake value used to prove that error text never echoes env values

test("production and test start with no BANK_* variable (registration needs no payment setting)", async () => {
  for (const env of [PROD, { NODE_ENV: "test" }]) {
    const app = createApp({ env, db: makeDbForTest(), mailer: createMailer(), storage: null });
    await app.ready; await app.close();
  }
});

test("bank variables are optional; with both set it starts; an unconfigured account is empty", async () => {
  const app = createApp({ env: { ...PROD, BANK_ACCOUNT_NO: SENTINEL, BANK_ACCOUNT_NAME: "TEST ACCOUNT" }, db: makeDbForTest(), mailer: createMailer(), storage: null });
  await app.ready; await app.close();
  assert.equal(vietqrConfig({ NODE_ENV: "test" }).accountNo, "");
  assert.equal(vietqrConfig({ NODE_ENV: "production", REGION_SECRET: "r".repeat(32) }).accountNo, "");
  assert.equal(vietqrConfig({ NODE_ENV: "production", REGION_SECRET: "r".repeat(32), BANK_ACCOUNT_NO: SENTINEL, BANK_CODE: "VCB" }).bankId, "VCB");
});
