import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { createMailer } from "../src/mail.js";
import { bankDetails } from "../src/payments.js";
import { makeDbForTest, closeTestDbs } from "./helpers.js";

after(async () => { await closeTestDbs(); });

const PROD = { NODE_ENV: "production", PAYMENT_MODE: "manual", SITE_URL: "https://example.org", ALLOWED_ORIGINS: "https://example.org" };
const SENTINEL = "7777000011112222"; // fake value used to prove that error text never echoes env values

test("production and PAYMENT_MODE=manual refuse to start without the bank variables, and the message has no values", () => {
  for (const env of [PROD, { NODE_ENV: "test", PAYMENT_MODE: "manual" }, { ...PROD, BANK_ACCOUNT_NO: SENTINEL }, { ...PROD, BANK_ACCOUNT_NAME: SENTINEL }]) {
    assert.throws(() => createApp({ env, db: makeDbForTest(), mailer: createMailer() }), (e) => {
      assert.match(e.message, /BANK_ACCOUNT_/);
      assert.ok(!e.message.includes(SENTINEL));
      return true;
    });
  }
});

test("with both variables set it starts; dev falls back to an obviously fake account", async () => {
  const app = createApp({ env: { ...PROD, BANK_ACCOUNT_NO: SENTINEL, BANK_ACCOUNT_NAME: "TEST ACCOUNT" }, db: makeDbForTest(), mailer: createMailer(), storage: null });
  await app.ready; await app.close();
  assert.equal(bankDetails({ NODE_ENV: "test" }).accountNo, "0000000000");
  assert.equal(bankDetails({ NODE_ENV: "production" }).accountNo, "");
  assert.equal(bankDetails({ NODE_ENV: "production", BANK_ACCOUNT_NO: SENTINEL, BANK_CODE: "VCB" }).bankCode, "VCB");
});
