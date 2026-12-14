import test from "node:test";
import assert from "node:assert/strict";
import { renderMail } from "../src/mail_template.js";

test("payment card includes escaped details and a white padded QR", () => {
  const vars = { bank: "Bank & Co", account: "1234", holder: "A <B>", amount: "1,000 VND", memo: "X<Y" };
  const mail = renderMail({ subject: "Payment", body_html: "<p>{qr} {holder}</p>" }, vars, { qr: Buffer.from("gif") });
  for (const value of ["Scan to pay", "Bank &amp; Co", "Account number", "Account holder", "A &lt;B&gt;", "Amount (VND)", "Transfer content", "X&lt;Y", "Keep this content exactly", "cid:qr", "padding:16px", "width:220px"]) assert.ok(mail.html.includes(value), value);
  assert.match(mail.text, /Account holder/);
  const noQr = renderMail({ subject: "Payment", body_html: "{qr}" }, { ...vars, holder: "" });
  assert.doesNotMatch(noQr.html, /Account holder|cid:qr/);
  assert.match(noQr.text, /Transfer content/);
});
