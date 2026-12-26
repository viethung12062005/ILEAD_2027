/* The view the onsite app reads website merch orders through (migration 040), and the app's port of the VietQR payload. */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { openDbForTest, closeTestDbs } from "./helpers.js";
import { vietQrPayload } from "../src/vietqr.js";
import { vietQrPayload as appPayload } from "../../app/api/src/modules/merch-vietqr.ts";

after(closeTestDbs);

test("app_merch_order_source shows live orders without phone, token or payment reference", async () => {
  const db = await openDbForTest();
  const add = (code, status) => db.query(
    `INSERT INTO merch_orders (code,email,name,phone,items_json,amount,status,created_at,expires_at,poll_token_hash,transfer_content,paid_reference)
     VALUES ($1,'Buyer@Example.com','Test Buyer','phone-secret','[{"id":"sticker","qty":1}]',1000,$2,now(),now(),'token-secret','memo-secret','ref-secret')`, [code, status]);
  await add("ILMPAID", "PAID");
  await add("ILMWAIT", "PENDING");
  await add("ILMGONE", "EXPIRED");
  const rows = (await db.query("SELECT * FROM app_merch_order_source ORDER BY code")).rows;
  assert.deepEqual(rows.map((r) => [r.code, r.paid, r.email]), [["ILMPAID", true, "buyer@example.com"], ["ILMWAIT", false, "buyer@example.com"]]);
  assert.deepEqual(Object.keys(rows[0]).sort(), ["amount", "code", "created_at", "email", "items", "name", "paid"]);
  assert.ok(!JSON.stringify(rows).includes("secret"));
});

test("the onsite app builds the same VietQR payload as the website", () => {
  for (const v of [
    { bankId: "VCB", accountNo: "0123456789", amount: 150000, memo: "ILPOS2ABCDE" },
    { bankId: "970436", accountNo: "0123 4567 89", amount: 1, memo: "" },
    { bankId: "Techcombank", accountNo: "ABC12345", amount: 999999999, memo: "A B 1" },
    { bankId: "nowhere", accountNo: "0123456789", amount: 1000, memo: "X" },
    { bankId: "VCB", accountNo: "1", amount: 1000, memo: "X" },
    { bankId: "VCB", accountNo: "0123456789", amount: 0, memo: "X" }
  ]) assert.equal(appPayload(v), vietQrPayload(v), JSON.stringify(v));
});
