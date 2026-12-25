import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULTS, PLACEHOLDERS, sanitizeHtml, renderMail } from "../src/mail_template.js";
import { SITE, packageById, resultMailVars } from "../src/catalog.js";
import { mailFacts, packageContents, dmyOf } from "../src/mail_facts.js";
import { HR_APPROVAL_TEMPLATE_URL } from "../src/hr-approval.js";

/* Synthetic data only: example.com links, made-up names and amounts. */
const BASE = {
  name: "Sample Delegate", code: "ILDSAMPLE01", amount: "2,500,000 VND", memo: "ILEAD 2027 Full Sample Delegate", bank: "BANK", account: "000111", holder: "SAMPLE HOLDER",
  due_date: "2026-12-24", late_fine: "500,000 VND", fee_policy_url: "https://example.com/policy", contact_url: "https://example.com/contacts",
  group_url: "https://example.com/group", hr_folder_url: "https://example.com/hr-folder", oc_representative: "Sample Representative", oc_phone: "+84 000 000 000",
  fee_north: "1.000.000 VND", fee_south: "900.000 VND"
};
const facts = (pkgId, over = {}, form = { entity: "Sample LC", role: "Member" }) => {
  const pkg = packageById(pkgId);
  return { ...mailFacts({ o: { package_id: pkgId, created_at: Date.parse("2026-12-20T05:00:00Z"), half_choice: over.half, ...over.o }, pkg, form, site: SITE }), ...over.vars };
};
const render = (key, vars, siteUrl = "https://ilead.test") => renderMail(DEFAULTS[key], { ...BASE, ...vars }, { qr: Buffer.from("GIF89a"), siteUrl, templateKey: key });
const left = (html) => html.match(/\{[a-z_]+\}/g);

test("every default renders with no raw placeholder left, in every package shape", () => {
  for (const [pkg, extra] of [["full", {}], ["early", {}], ["half", { half: "half1" }], ["night", {}], ["group3", {}], ["ocip", {}]]) {
    if (!packageById(pkg)) continue;
    for (const key of ["result_pass", "result_fail", "payment_confirmed"]) {
      const mail = render(key, { ...facts(pkg, extra), result: key === "result_fail" ? "fail" : "pass", hr_letter: false });
      assert.equal(left(mail.html), null, `${key}/${pkg}: ${left(mail.html)}`);
      assert.equal(left(mail.subject), null);
      assert.equal(sanitizeHtml(DEFAULTS[key].body_html), sanitizeHtml(sanitizeHtml(DEFAULTS[key].body_html)));
    }
  }
});

test("pass mail follows the reference sections in order", () => {
  const html = render("result_pass", { ...facts("full"), hr_letter: false }).html;
  const order = ["CONGRATULATIONS", "Delegation Fee", "What's included", "What's not included", "CALL-TO-ACTIONS", "BANK ACCOUNT INFORMATION", "Transfer content", "For example", "CRITICAL NOTICE", "late payment fine"];
  let at = -1;
  for (const part of order) { const i = html.indexOf(part, at + 1); assert.ok(i > at, `${part} after ${order[order.indexOf(part) - 1]}`); at = i; }
  assert.match(html, /before 23h59’ 24\/12\/2026/);
  assert.match(html, /Sample Representative/);
});

test("package contents come from the package definition", () => {
  const full = packageContents(packageById("full"), SITE).included.join("|");
  assert.match(full, /T-shirt/);
  const half = facts("half", { half: "half1" });
  assert.ok(!half.included.join("|").includes("T-shirt"), "a half package has no T-shirt");
  assert.match(half.included.join("|"), /2 days and 2 nights/);
  const night = packageById("night") ? facts("night") : null;
  if (night) {
    assert.match(night.included.join("|"), /Award Night/);
    assert.match(night.not_included.join("|"), /delegate pass/i);
    assert.ok(!night.included.join("|").includes("T-shirt"));
  }
  if (packageById("group3")) {
    const g = render("result_pass", { ...facts("group3"), hr_letter: false }).html;
    assert.match(g, /\(per person\)/);
  }
  assert.ok(!render("result_pass", { ...facts("full"), hr_letter: false }).html.includes("(per person)"));
});

test("newbie line only for a newbie, with the HR deadline only when the round has one", () => {
  const non = render("result_pass", { ...facts("full"), hr_letter: false }).html;
  assert.ok(!/HR Approval Letter/.test(non), "non-newbie has no HR letter line");
  const newbie = render("result_pass", { ...facts("full"), hr_letter: true, hr_deadline: "27/12/2026" }).html;
  assert.match(newbie, /HR Approval Letter/);
  assert.match(newbie, /by <strong[^>]*>27\/12\/2026/);
  assert.ok(newbie.includes(HR_APPROVAL_TEMPLATE_URL));
  assert.match(newbie, /example\.com\/hr-folder/);
  const noDeadline = render("result_pass", { ...facts("full"), hr_letter: true, hr_deadline: "" }).html;
  assert.match(noDeadline, /HR Approval Letter/);
  assert.ok(!/ by <strong[^>]*>\d/.test(noDeadline), "no date without a configured deadline");
  assert.equal(newbie.match(/HR Approval Letter/g).length, 1, "the generic HR block is not added a second time");
});

test("a missing deadline drops the due and late fine lines instead of printing blanks", () => {
  const html = render("result_pass", { ...facts("full"), hr_letter: false, due_date: "", late_fine: "" }).html;
  assert.equal(left(html), null);
  assert.ok(!/before 23h59/.test(html));
  assert.ok(!/late payment fine/.test(html));
  assert.match(html, /CRITICAL NOTICE/);
});

test("international delegates keep their own wording: no MC bank sentence", () => {
  const html = render("result_pass", { ...facts("full"), hr_letter: false, idg: { fee: "1 VND" } }).html;
  assert.ok(!/MC’s bank account/.test(html));
  assert.match(html, /late payment fine/);
});

test("fail and payment confirmed follow the references", () => {
  const fail = render("result_fail", { ...facts("full"), result: "fail" }).html;
  for (const part of ["YOUR SPOT HASN'T BEEN SECURED THIS TIME", "upcoming registration rounds", "Be authentic", "EXPLORE REGISTRATION OPPORTUNITIES HERE", "Hope to see you soon!"]) assert.ok(fail.includes(part), part);
  assert.match(fail, /href="https:\/\/ilead\.test\/register"/);
  const paid = render("payment_confirmed", { ...facts("full") }).html;
  for (const part of ["AN OFFICIAL DELEGATE OF ILEAD 2027", "Join the Official Delegate's Group", "departure plan", "OCIP Team", "AIESECly yours"]) assert.ok(paid.includes(part), part);
  assert.match(paid, /href="https:\/\/example\.com\/group"/);
});

test("a saved custom template is not changed by the new defaults", () => {
  const saved = { subject: "Custom {code}", body_html: "<p>Hi {name}, your fee is {amount}. {fee_lines}</p>" };
  const a = renderMail(saved, { ...BASE, ...facts("full"), hr_letter: false }, { siteUrl: "https://ilead.test", templateKey: "result_pass" });
  assert.match(a.html, /Hi Sample Delegate, your fee is 2,500,000 VND/);
  assert.equal(a.subject, "Custom ILDSAMPLE01");
  assert.ok(!a.html.includes("CRITICAL NOTICE"));
  /* An old saved pass template still gets the generic HR block for a newbie. */
  const old = renderMail(saved, { ...BASE, ...facts("full"), hr_letter: true }, { siteUrl: "https://ilead.test", templateKey: "result_pass" });
  assert.match(old.html, /HR Approval Letter/);
});

test("facts helpers", () => {
  assert.equal(dmyOf("2026-12-24"), "24/12/2026");
  assert.equal(dmyOf(""), "");
  assert.equal(dmyOf("garbage"), "");
  assert.ok(resultMailVars().contact_url !== undefined);
});

test("payment confirmed says 3 days for a half order and 5 days for every other package", () => {
  const days = (pkgId, extra = {}) => {
    const html = render("payment_confirmed", { ...facts(pkgId, extra) }).html;
    assert.equal(left(html), null);
    return /upcoming (\d+) days/.exec(html)?.[1];
  };
  assert.equal(days("half", { half: "half1" }), "3");
  assert.equal(days("half", { half: "half2" }), "3");
  assert.equal(days("half-south", { half: "half2" }), "3");
  for (const id of ["full", "full-south", "early", "ocip", "group3", "idg"]) if (packageById(id)) assert.equal(days(id), "5", id);
  assert.equal(facts("half", { half: "half1" }).stay_days, "3");
  assert.equal(facts("full").stay_days, "5");
});

test("stay_days is an allowed placeholder and old saved templates keep working", () => {
  assert.ok(PLACEHOLDERS.includes("stay_days"));
  const saved = { subject: "Hi", body_html: "<p>Only {stay_days} or 5 days, {unknown_token}.</p>" };
  const mail = renderMail(saved, { ...BASE, ...facts("half", { half: "half1" }) }, { templateKey: "payment_confirmed" });
  assert.match(mail.html, /Only 3 or 5 days, \{unknown_token\}/);
  const literal = renderMail({ subject: "Hi", body_html: "<p>these upcoming 5 days</p>" }, { ...BASE, ...facts("half", { half: "half1" }) }, { templateKey: "payment_confirmed" });
  assert.match(literal.html, /upcoming 5 days/);
  assert.equal(renderMail(saved, { ...BASE }, { templateKey: "payment_confirmed" }).html.includes("Only 5 or"), true);
});

test("payment confirmed keeps a blank line after the sign-off, the other mails are unchanged", () => {
  const body = sanitizeHtml(DEFAULTS.payment_confirmed.body_html);
  assert.match(body, /AIESECly yours\.<\/em><\/strong><\/p>\s*<p><br><\/p>\s*<\/td>/);
  const html = render("payment_confirmed", { ...facts("full") }).html;
  assert.match(html, /AIESECly yours\.<\/em><\/strong><\/p>\s*<p [^>]*><br><\/p>\s*<\/td>/);
  for (const key of ["payment_reminder", "result_pass", "result_fail"]) assert.ok(!/AIESECly yours\.<\/em><\/strong><\/p>\s*<p><br><\/p>/.test(DEFAULTS[key].body_html), key);
});

test("result subject shows the round and package name in capitals", () => {
  for (const [round, want] of [["Round 1", "ROUND 1"], ["Round 2", "ROUND 2"], ["Extra Round", "EXTRA ROUND"]]) {
    const m = render("result_pass", { ...facts("full"), round_name: round, hr_letter: false });
    assert.equal(m.subject, `[AIESEC in Vietnam] ILEAD 2027 || ${want} APPLICATION FORM OFFICIAL RESULT ANNOUNCEMENT`);
    assert.ok(m.html.includes(`<title>${m.subject.replace(/\|/g, "|")}</title>`));
  }
  const early = renderMail({ subject: "ILEAD || EARLY BIRD APPLICATION FORM RESULT", body_html: "<p>x</p>" }, { ...BASE, package_name: "Early Bird" }, { templateKey: "result_pass" });
  assert.equal(early.subject, "ILEAD || EARLY BIRD APPLICATION FORM RESULT");
  const noRound = renderMail({ subject: "ILEAD || {round_name} APPLICATION FORM", body_html: "<p>x</p>" }, { ...BASE, round_name: "", package_name: "Early Bird" }, { templateKey: "result_pass" });
  assert.equal(noRound.subject, "ILEAD || EARLY BIRD APPLICATION FORM");
});

test("critical notice is a real numbered list in the body font with the reference wording", () => {
  const html = render("result_pass", { ...facts("full"), hr_letter: true, hr_deadline: "27/12/2026", late_fine: "500.000 VND" }).html;
  const notice = html.slice(html.indexOf("CRITICAL NOTICE"), html.indexOf("Once again"));
  assert.equal((notice.match(/<ol /g) || []).length, 1);
  assert.equal((notice.match(/<li /g) || []).length, 3);
  assert.doesNotMatch(notice, /\(\d\)/);
  assert.match(notice, /500,000 VND\/delegate/);
  assert.ok(!notice.includes("500.000"));
  assert.match(notice, /<strong[^>]*><a [^>]*>HERE<\/a><\/strong>/);
  assert.match(notice, /<strong[^>]*><a [^>]*>this designated folder<\/a><\/strong>/);
  assert.match(notice, /<strong[^>]*><a [^>]*>this template<\/a><\/strong>/);
  assert.doesNotMatch(notice, /background/);
  const items = notice.match(/<li [\s\S]*?<\/li>/g);
  assert.ok(items.every((i) => i.includes("<em>")), "every item is italic like the reference");
  assert.ok(items.every((i) => /^<li style="[^"]*color:#000000/.test(i)));
  const plain = render("result_pass", { ...facts("full"), hr_letter: false }).html;
  assert.equal((plain.slice(plain.indexOf("CRITICAL NOTICE"), plain.indexOf("Once again")).match(/<li /g) || []).length, 2, "newbie item only for newbies");
});
