import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULTS, renderMail } from "../src/mail_template.js";
import { needsHrLetter } from "../src/hr-approval.js";

const vars = { name: "An", code: "ILD1", amount: "1 VND", memo: "M", bank: "MB", account: "1", holder: "H" };
const mail = (templateKey, hr_letter, tpl = DEFAULTS[templateKey]) => renderMail(tpl, { ...vars, hr_letter }, { templateKey });

test("a newbie is asked for the HR Approval letter only in the mails that say the form passed", () => {
  for (const key of ["payment_request", "result_pass"]) {
    assert.match(mail(key, true).text, /reply to this e-mail with the letter attached/, key);
    assert.doesNotMatch(mail(key, false).html, /HR Approval Letter/, key);
  }
  for (const key of ["result_fail", "payment_reminder", "payment_confirmed"]) assert.doesNotMatch(mail(key, true).html, /HR Approval Letter/, key);
});

test("a template the OC saved without a rule or signature still gets the reminder", () => {
  const out = mail("result_pass", true, { subject: "s", body_html: "<p>You passed.</p>" });
  assert.match(out.text, /You passed\.[\s\S]*HR Approval Letter/);
});

test("needsHrLetter: Vietnam only, the addressed person of a group, else anyone", () => {
  const vn = { role: "Team Member", members: [{ role: "Newbie (less than 3 months)" }, { role: "Alumni" }] };
  assert.deepEqual([1, 2, 3].map((p) => needsHrLetter(vn, "vn", p)), [false, true, false]);
  assert.equal(needsHrLetter(vn, "vn"), true);
  assert.equal(needsHrLetter({ role: "Newbie" }, "idg"), false);
  assert.equal(needsHrLetter({}, "vn"), false);
});
