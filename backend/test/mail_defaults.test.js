import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULTS, PLACEHOLDERS, sanitizeHtml, renderMail } from "../src/mail_template.js";
import { SITE, packageById, resultMailVars } from "../src/catalog.js";
import { mailFacts, packageContents, dmyOf, stripDiacritics, transferFormat } from "../src/mail_facts.js";
import { qrMemo } from "../src/vietqr.js";
import { normalizeContent } from "../src/transfer.js";
import { HR_APPROVAL_TEMPLATE_URL } from "../src/hr-approval.js";

/* Synthetic data only: example.com links, made-up names and amounts. */
const BASE = {
  name: "Sample Delegate", code: "ILDSAMPLE01", amount: "2,500,000 VND", memo: "ILEAD 2027 Full Sample Delegate", bank: "BANK", account: "000111", holder: "SAMPLE HOLDER",
  due_date: "2026-12-24", late_fine: "500,000 VND", fee_policy_url: "https://example.com/policy", contact_url: "https://example.com/contacts",
  group_url: "https://example.com/group", hr_folder_url: "https://example.com/hr-folder", oc_phone: "+84 000 000 000",
  fee_north: "1.000.000 VND", fee_south: "900.000 VND"
};
const SAMPLE_NOW = Date.parse("2026-12-25T10:00:00+07:00");
const facts = (pkgId, over = {}, form = { entity: "Sample LC", role: "Member" }) => {
  const pkg = packageById(pkgId);
  return { ...mailFacts({ o: { package_id: pkgId, created_at: Date.parse("2026-12-20T05:00:00Z"), half_choice: over.half, ...over.o }, pkg, form, site: SITE }), ...over.vars };
};
const render = (key, vars, siteUrl = "https://ilead.test", now = () => SAMPLE_NOW) => renderMail(DEFAULTS[key], { ...BASE, ...vars }, { qr: Buffer.from("GIF89a"), siteUrl, templateKey: key, now });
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
  const order = ["CONGRATULATIONS", "Delegation Fee", "What's included", "What's not included", "CALL-TO-ACTIONS", "BANK ACCOUNT INFORMATION", "Transfer content", "CRITICAL NOTICE", "late payment fine"];
  let at = -1;
  for (const part of order) { const i = html.indexOf(part, at + 1); assert.ok(i > at, `${part} after ${order[order.indexOf(part) - 1]}`); at = i; }
  assert.ok(!html.includes("For example:"), "default result_pass drops the separate For example line");
  assert.match(html, /write the transaction content in the exact format above/);
  assert.match(html, /before 23h59’ 24\/12\/2026/);
  assert.doesNotMatch(html, /designated folder/i, "the proof line is absent when no folder is set");
  const full = render("result_pass", { ...facts("full"), hr_letter: false, oc_representative: "Sample Representative", proof_folder_url: "https://example.com/proof" }).html;
  assert.match(full, /Warm greetings from <strong[^>]*>OC Delegation of ILEAD 2027<\/strong>\. It is our pleasure to be in touch with you\./);
  assert.doesNotMatch(full, /My name is|Sample Representative/, "the team greets, not one person");
  assert.match(full, /please upload your payment proof to the designated folder <\/span><b[^>]*><a href="https:\/\/example\.com\/proof"[^>]*>HERE<\/a><\/b><span[^>]*> for verification/);
  assert.ok(full.indexOf("before 23h59") < full.indexOf("upload your payment proof"));
});

test("package contents come from the package definition", () => {
  const full = packageContents(packageById("full"), SITE).included.join("|");
  assert.match(full, /T-shirt/);
  const half = facts("half", { half: "half1" });
  assert.ok(!half.included.join("|").includes("T-shirt"), "a half package has no T-shirt");
  assert.match(half.included.join("|"), /2 days 2 nights/);
  const night = packageById("night") ? facts("night") : null;
  if (night) {
    assert.match(night.included.join("|"), /Award Night/);
    assert.match(night.included.join("|"), /Accommodation for Day 4 and Breakfast for Day 5/);
    assert.equal(night.not_included[0], "Dinner for Day 4");
    assert.ok(!night.included.join("|").includes("T-shirt"));
  }
  if (packageById("group3")) {
    const g = render("result_pass", { ...facts("group3"), hr_letter: false }).html;
    assert.match(g, /\(per person\)/);
  }
  assert.ok(!render("result_pass", { ...facts("full"), hr_letter: false }).html.includes("(per person)"));
});

test("Vietnam packages follow the Domestic Delegation Fee Policy wording", () => {
  const FULL = [
    "A T-shirt of ILEAD 2027 & Delegate Welcome Kit",
    "Meals & Accommodation for 5 days 4 nights during the conference on-site (lunch & dinner for day 1, full 3 meals per day from day 2 to day 4, and breakfast & lunch for day 5)",
    "Transportation from Hanoi to the venue (Day 1) and from the venue back to Hanoi (Day 5)",
    "New friends and unforgettable memories"
  ];
  for (const id of ["full", "early", "ocip", "group3"]) {
    if (!packageById(id)) continue;
    const f = facts(id);
    assert.deepEqual(f.included, FULL, id);
    assert.deepEqual(f.not_included, ["Other personal services at the venue", "Other damages in your room or at the venue"], id);
    assert.ok(!f.included.join("|").includes("Exclusive"), `${id}: no Early Bird extra line`);
  }
});

test("the international package keeps its own wording", () => {
  const idg = facts("idg");
  assert.match(idg.included[1], /5 days and 4 nights/);
  assert.equal(idg.included.length, 4);
});

test("a half package prints only the half the delegate chose", () => {
  const h1 = facts("half", { half: "half1" });
  const h2 = facts("half", { half: "half2" });
  assert.deepEqual(h1.included, [
    "Delegate Welcome Kit",
    "Meals & Accommodation for 2 days 2 nights during the conference on-site (lunch and dinner for day 1, three meals for day 2, breakfast and lunch for day 3)",
    "Transportation from Hanoi to the venue on Day 1",
    "New friends and unforgettable memories"
  ]);
  assert.deepEqual(h1.not_included, [
    "ILEAD 2027 T-shirt",
    "Other personal services at the venue",
    "Transportation back from the venue to Hanoi on Day 3 (for First Half Delegates)",
    "Other damages in your room or at the venue"
  ]);
  assert.deepEqual(h2.included, [
    "Delegate Welcome Kit",
    "Meals & Accommodation for 2 days 2 nights during the conference on-site (dinner for day 3, three meals for day 4, breakfast and lunch for day 5)",
    "Transportation from the venue back to Hanoi on Day 5",
    "New friends and unforgettable memories"
  ]);
  assert.deepEqual(h2.not_included, [
    "ILEAD 2027 T-shirt",
    "Other personal services at the venue",
    "Transportation from Hanoi to the venue on Day 3 (for Second Half Delegates)",
    "Other damages in your room or at the venue"
  ]);
  const mail = render("result_pass", { ...h2, hr_letter: false }).html;
  assert.match(mail, /Transportation from the venue back to Hanoi on Day 5/);
  assert.ok(!/Second Half Delegates\)[^<]*<[^]*First Half Delegates/.test(mail) && !mail.includes("for First Half Delegates"));
});

test("a half package with no known half prints a neutral list", () => {
  const f = facts("half", {});
  assert.match(f.included.join("|"), /2 days 2 nights/);
  assert.equal(f.not_included[0], "ILEAD 2027 T-shirt");
  assert.ok(!f.included.join("|").includes("Day 3"), "no half-specific day in the neutral list");
});

test("newbie line only for a newbie, with deadline = send date + 2 calendar days in Vietnam time", () => {
  const non = render("result_pass", { ...facts("full"), hr_letter: false }).html;
  assert.ok(!/HR Approval Letter/.test(non), "non-newbie has no HR letter line");
  const newbie = render("result_pass", { ...facts("full"), hr_letter: true }).html;
  assert.match(newbie, /HR Approval Letter/);
  assert.match(newbie, /by <strong[^>]*>27\/12\/2026<\/strong>/);
  assert.ok(newbie.includes(HR_APPROVAL_TEMPLATE_URL));
  assert.match(newbie, /example\.com\/hr-folder/);
  const fallback = render("result_pass", { ...facts("full"), hr_letter: true, hr_folder_url: "" }).html;
  assert.match(fallback, /reply to this e-mail with the letter attached by <strong[^>]*>27\/12\/2026<\/strong>/);
  assert.ok(fallback.includes(HR_APPROVAL_TEMPLATE_URL));
  assert.equal("hr_deadline" in facts("full"), false);
  assert.equal(newbie.match(/HR Approval Letter/g).length, 1, "the generic HR block is not added a second time");
});

test("a missing deadline drops the due and late fine lines instead of printing blanks", () => {
  const html = render("result_pass", { ...facts("full"), hr_letter: false, due_date: "", late_fine: "" }).html;
  assert.equal(left(html), null);
  assert.ok(!/before 23h59/.test(html));
  assert.ok(!/late payment fine/.test(html));
  assert.match(html, /CRITICAL NOTICE/);
});

test("the late payment lines follow the fee policy of each audience", () => {
  const vn = render("result_pass", { ...facts("full"), hr_letter: false }).text;
  assert.match(vn, /submit the fee after the deadline without any previous notice, the late payment fine will be 500,000 VND\/delegate/);
  assert.match(vn, /transferred to the MC’s bank account within 24 hours after the deadline/);
  assert.match(vn, /not allowed to cancel this registration and apply for another round/);
  const idg = render("result_pass", { ...facts("idg"), hr_letter: false, idg: { fee: "1 VND" } }).text;
  assert.match(idg, /submit the fee or the evidence after the deadline without any previous notice/);
  assert.match(idg, /no later than 3 days after the deadline/);
  assert.doesNotMatch(idg, /24 hours|LC\/OE has to submit|apply for another round/);
  assert.doesNotMatch(render("result_pass", { ...facts("half", { half: "half1" }), hr_letter: false }).text, /five-day/);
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
  if (packageById("night")) assert.equal(days("night"), "2");
});

test("every package has a complete transfer content without the order code", () => {
  const form = { full_name: "Sample Guest", entity: "Hanoi", function: "oGV" };
  assert.equal(facts("night", { o: { code: "ILDSAMPLE01" } }, form).transfer_format, "ILEAD 2027 Award Night Sample Guest Hanoi oGV");
  for (const id of ["full", "half", "night", "early", "ocip", "group3", "idg"]) {
    if (!packageById(id)) continue;
    const memo = facts(id, { o: { code: "ILDSAMPLE01" } }, { ...form, nation: "Japan" }).transfer_format;
    assert.match(memo, /^ILEAD 2027 .*Sample Guest/, id);
    assert.doesNotMatch(memo, /\[|ILDSAMPLE01/, id);
  }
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
  for (const key of ["result_pass", "result_fail"]) assert.ok(!/AIESECly yours\.<\/em><\/strong><\/p>\s*<p><br><\/p>/.test(DEFAULTS[key].body_html), key);
});

test("the mail names the round stored on the registration, even when that round no longer lists the package", () => {
  const o = { created_at: Date.parse("2026-12-26T05:00:00Z") };
  assert.equal(facts("night", { o }).round_name, "");
  assert.equal(facts("night", { o: { ...o, round_id: "round2" } }).round_name, "Round 2");
});

test("result subject shows the round and package name in capitals", () => {
  for (const [round, want] of [["Round 1", "ROUND 1"], ["Round 2", "ROUND 2"], ["Round 3", "ROUND 3"], ["Extra Round", "EXTRA ROUND"]]) {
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
  const html = render("result_pass", { ...facts("full"), hr_letter: true, late_fine: "500.000 VND" }).html;
  const notice = html.slice(html.indexOf("CRITICAL NOTICE"), html.indexOf("Once again"));
  assert.equal((notice.match(/<ol|<li /g) || []).length, 0, "sent as paragraphs, not a list");
  assert.equal((notice.match(/<p style="[^"]*">\(\d\) /g) || []).length, 4);
  assert.match(notice, /\(1\) [\s\S]*\(2\) [\s\S]*\(3\) [\s\S]*\(4\) /);
  assert.match(notice, /500,000 VND\/delegate/);
  assert.ok(!notice.includes("500.000"));
  assert.match(notice, /<strong[^>]*><a [^>]*>HERE<\/a><\/strong>/);
  assert.match(notice, /<strong[^>]*><a [^>]*>this designated folder<\/a><\/strong>/);
  assert.match(notice, /<strong[^>]*><a [^>]*>this template<\/a><\/strong>/);
  assert.doesNotMatch(notice, /background/);
  const items = notice.match(/<p [^>]*>\(\d\) [\s\S]*?<\/p>/g);
  assert.ok(items.every((i) => i.includes("<em>")), "every item is italic like the reference");
  assert.ok(items.every((i) => /^<p style="[^"]*color:#000000/.test(i)));
  assert.ok(items.every((i) => !/padding-left|margin-left|text-indent/.test(i)), "flush left like the paragraphs below");
  assert.match(items[0], /^<p [^>]*>\(1\) /);
  assert.match(items[2], /^<p [^>]*>\(3\) /);
  assert.ok(notice.indexOf("(1) ") < notice.indexOf("(2) ") && notice.indexOf("(2) ") < notice.indexOf("(3) "), "numbered in order");
  const feeSection = html.slice(0, html.indexOf("CRITICAL NOTICE"));
  assert.match(feeSection, /<ul style="margin:0 0 10px;padding:0 0 0 40px">/);
  const plain = render("result_pass", { ...facts("full"), hr_letter: false }).html;
  assert.equal((plain.slice(plain.indexOf("CRITICAL NOTICE"), plain.indexOf("Once again")).match(/<p [^>]*>\(\d\) /g) || []).length, 3, "newbie item only for newbies");
});

test("stripDiacritics normalises Vietnamese names and keeps case, digits, space and hyphen", () => {
  assert.equal(stripDiacritics("Trần Việt Hưng"), "Tran Viet Hung");
  assert.equal(stripDiacritics("Đỗ Thị Ánh"), "Do Thi Anh");
  assert.equal(stripDiacritics("  Nguyễn  Đức-Anh! (K20) "), "Nguyen Duc-Anh K20");
  assert.equal(stripDiacritics("oGV"), "oGV");
  assert.equal(stripDiacritics(""), "");
});

test("transfer_format fills the delegate's own bank text without diacritics (VN, IDG, Combo 3, missing function, fallback)", () => {
  const vn = facts("half", { half: "half1", o: { name: "Trần Việt Hưng" } }, { full_name: "Trần Việt Hưng", entity: "Hanoi", function: "oGV" });
  assert.equal(vn.transfer_format, "ILEAD 2027 Half Delegate Tran Viet Hung Hanoi oGV");

  const vnNoFn = facts("half", { half: "half1", o: { name: "Trần Việt Hưng" } }, { full_name: "Trần Việt Hưng", entity: "Hanoi" });
  assert.equal(vnNoFn.transfer_format, "ILEAD 2027 Half Delegate Tran Viet Hung Hanoi");

  const idg = facts("idg", { o: { name: "Somsack Phommavong" } }, { first_name: "Somsack", surname: "Phommavong", aiesec_country: "Laos" });
  assert.equal(idg.transfer_format, "ILEAD 2027 Standard IDG Somsack Phommavong Laos");

  const comboForm = {
    full_name: "Nguyễn Minh Quân", entity: "Hanoi", function: "oGV",
    members: [
      { full_name: "Đỗ Thị Ánh", entity: "HCMC", function: "iGV" },
      { full_name: "Lê Quốc Bảo", entity: "Danang", function: "TM" }
    ]
  };
  assert.equal(facts("group3", { o: { position: 1 } }, comboForm).transfer_format, "ILEAD 2027 Combo 3 Nguyen Minh Quan Hanoi oGV");
  assert.equal(facts("group3", { o: { position: 2 } }, comboForm).transfer_format, "ILEAD 2027 Combo 3 Do Thi Anh HCMC iGV");
  assert.equal(facts("group3", { o: { position: 3 } }, comboForm).transfer_format, "ILEAD 2027 Combo 3 Le Quoc Bao Danang TM");

  const missingName = facts("half", { half: "half1" }, { entity: "Hanoi", function: "oGV" });
  assert.equal(missingName.transfer_format, "ILEAD 2027 Half Delegate [Full Name] Hanoi oGV");
  assert.equal(transferFormat(SITE, false), "ILEAD 2027 [Package] [Full Name] [LC] [Function]");
  assert.equal(transferFormat(SITE, true), "ILEAD 2027 [Package] [Full Name] [Nation]");

  const stored = facts("half", { half: "half1", o: { transfer_content: "ILEAD 2027 Half Delegate North Trần Việt Hưng Hanoi oGV VAT" } }, { full_name: "Trần Việt Hưng", entity: "Hanoi", function: "oGV" });
  assert.equal(stored.transfer_format, "ILEAD 2027 Half Delegate Tran Viet Hung Hanoi oGV VAT");

  const legacySite = { transfer: { ...SITE.transfer, labels: { ...SITE.transfer.labels, full: "Full Delegate South", half: "North Half Delegate" } } };
  assert.equal(transferFormat(legacySite, false, { pkg: packageById("full-south"), person: { full_name: "Le Ngoc Anh", entity: "HCMC", function: "iGV" } }), "ILEAD 2027 Full Delegate Le Ngoc Anh HCMC iGV");
  assert.equal(transferFormat(legacySite, false, { pkg: packageById("half"), person: { full_name: "Tran Minh Khang", entity: "Hanoi", function: "oGV" } }), "ILEAD 2027 Half Delegate Tran Minh Khang Hanoi oGV");
});

test("old orders show the rebuilt transfer content (no region, current name) in the mail and the same string in the QR memo", () => {
  const form = { full_name: "Trần Việt Hưng", entity: "Hanoi", function: "oGV" };
  const oldOrder = { transfer_content: "ILEAD 2027 Half Delegate North Hanoi oGV", name: "", code: "ILDSAMPLE02" };
  const f = facts("half", { half: "half1", o: oldOrder }, form);
  assert.equal(f.transfer_format, "ILEAD 2027 Half Delegate Tran Viet Hung Hanoi oGV");
  const memo = qrMemo(f.transfer_format, Number(SITE.transfer?.qrMaxLength) || 50, oldOrder.code);
  assert.equal(memo, "ILEAD 2027 Half Delegate Tran Viet Hung Hanoi oGV");
  assert.ok(memo.length <= 50);
  assert.ok(render("result_pass", { ...f, memo, hr_letter: false }).text.includes(memo));

  // Data without a name: the stored content, region word removed, so the mail never shows less than before.
  const noName = facts("half", { half: "half1", o: { transfer_content: "ILEAD 2027 Half Delegate North Tran Viet Hung Hanoi oGV" } }, { entity: "Hanoi", function: "oGV" });
  assert.equal(noName.transfer_format, "ILEAD 2027 Half Delegate Tran Viet Hung Hanoi oGV");
  // No name anywhere and nothing stored: the bracketed pattern, as before.
  assert.equal(facts("half", { half: "half1" }, { entity: "Hanoi", function: "oGV" }).transfer_format, "ILEAD 2027 Half Delegate [Full Name] Hanoi oGV");
  // Order code suffix (collision) of the stored content is not printed; a South-labelled stored content is rebuilt too.
  const coll = facts("half", { half: "half1", o: { code: "ILDSAMPLE03", transfer_content: "ILEAD 2027 Half Delegate South Tran Viet Hung Hanoi oGV ILDSAMPLE03" } }, form);
  assert.equal(coll.transfer_format, "ILEAD 2027 Half Delegate Tran Viet Hung Hanoi oGV");
  // Matching keys are untouched by the mail: the stored content is not read for them here.
  assert.equal(normalizeContent("ILEAD 2027 Half Delegate North Hanoi oGV"), "ILEAD2027HALFDELEGATENORTHHANOIOGV");
});

test("result_pass renders one filled Transfer content line; saved templates with both tokens render the same filled string", () => {
  const vn = facts("half", { half: "half1", o: { name: "Trần Việt Hưng" } }, { full_name: "Trần Việt Hưng", entity: "Hanoi", function: "oGV" });
  const mail = render("result_pass", { ...vn, hr_letter: false });
  assert.ok(mail.html.includes("ILEAD 2027 Half Delegate Tran Viet Hung Hanoi oGV"));
  assert.ok(!mail.html.includes("For example:"));
  assert.ok(!mail.html.includes("[Full Name]"));

  const saved = {
    subject: "Saved {code}",
    body_html: "<p><strong>Transfer content:</strong> {transfer_format}</p><p><strong>For example:</strong> {transfer_example}</p>"
  };
  const both = renderMail(saved, { ...BASE, ...vn }, { templateKey: "result_pass" });
  assert.equal(left(both.html), null);
  assert.equal((both.text.match(/ILEAD 2027 Half Delegate Tran Viet Hung Hanoi oGV/g) || []).length, 2);
});
