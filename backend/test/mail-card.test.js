import test from "node:test";
import assert from "node:assert/strict";
import { renderMail } from "../src/mail_template.js";

test("payment card includes escaped details and a white padded QR", () => {
  const vars = { bank: "Bank & Co", account: "1234", holder: "A <B>", amount: "1,000 VND", memo: "X<Y" };
  const mail = renderMail({ subject: "Payment", body_html: "<p>{qr} {holder}</p>" }, vars, { qr: Buffer.from("gif") });
  for (const value of ["BANK ACCOUNT INFORMATION", "Bank Name", "Bank &amp; Co", "Account Number", "Account Name", "A &lt;B&gt;", "1,000 VND", "Transfer content", "X&lt;Y", "write the transfer content in the exact format above", "cid:qr", "background:#ffffff", "padding:16px", "width:195px"]) assert.ok(mail.html.includes(value), value);
  assert.doesNotMatch(mail.html, /A <B>|X<Y/);
  assert.match(mail.text, /Account Name/);
  const noQr = renderMail({ subject: "Payment", body_html: "{qr}" }, { ...vars, holder: "" });
  assert.doesNotMatch(noQr.html, /Account Name|cid:qr/);
  assert.match(noQr.text, /Transfer content/);
});
