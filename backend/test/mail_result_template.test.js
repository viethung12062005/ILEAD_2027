import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULTS, PLACEHOLDERS, sanitizeHtml, renderMail, hrDeadlineDmy } from "../src/mail_template.js";
import { resultMailVars, packageById, SITE } from "../src/catalog.js";
import { mailFacts } from "../src/mail_facts.js";

const vars = {
  package_name: "Individual", name: "Nguyen Van A", code: "ILDSAMPLE01", amount: "2,500,000 VND", memo: "ILEAD 2027 Early Bird A Hanoi Member", bank: "TCB", account: "000111", holder: "SAMPLE HOLDER",
  due_date: "2026-12-22", late_fine: "500,000 VND", fee_policy_url: "https://example.com/policy", contact_url: "https://example.com/contacts",
  fee_north: "1.000.000 VND", fee_south: "900.000 VND", oc_phone: "+84 000 000 000"
};
const qr = Buffer.from("GIF89a-sample");

/* What a browser does to the stored body when the editor loads and saves it: entities and quoting may change, tags do not. */
const resave = (html) => sanitizeHtml(sanitizeHtml(html));

for (const key of ["result_pass", "result_fail"]) {
  test(`${key}: the default survives sanitise, save and save again`, () => {
    const once = sanitizeHtml(DEFAULTS[key].body_html);
    assert.equal(resave(once), once);
    for (const hook of ["m-banner", "m-sec", "m-signature", "data:image/jpeg", "data:image/gif", "<hr>", "<h4>", "{contact_url}"]) assert.ok(once.includes(hook), hook);
    const render = (body_html) => renderMail({ subject: "s", body_html }, vars, { qr, templateKey: key });
    assert.deepEqual(render(once), render(DEFAULTS[key].body_html));
    assert.deepEqual(render(resave(once)), render(once));
  });

  test(`${key}: renders without leftover placeholders, with inline images and links`, () => {
    const mail = renderMail(DEFAULTS[key], vars, { qr, templateKey: key });
    assert.equal(mail.subject, "[AIESEC in Vietnam] ILEAD 2027 || INDIVIDUAL APPLICATION FORM OFFICIAL RESULT ANNOUNCEMENT");
    assert.doesNotMatch(mail.html.replace(/<style>[\s\S]*?<\/style>/, ""), /\{[a-z_]+\}/);
    assert.doesNotMatch(mail.html, /data:image/);
    assert.match(mail.html, /border:12px solid #104a7a/);
    assert.match(mail.html, /href="https:\/\/example\.com\/contacts"/);
    assert.ok(mail.html.indexOf("Organizing Committee") > mail.html.indexOf("</table></td></tr></table>"), "signature sits after the box");
    assert.equal(mail.images.length, key === "result_pass" ? 4 : 3);
  });
}

test("result_pass carries the delegate's own values", () => {
  const mail = renderMail(DEFAULTS.result_pass, vars, { qr, templateKey: "result_pass" });
  for (const value of ["CONGRATULATIONS", "2,500,000 VND", "22/12/2026", "500,000 VND/delegate", "Techcombank", "000111", "SAMPLE HOLDER", vars.memo, "cid:qr", "https://example.com/policy"]) assert.ok(mail.html.includes(value), value);
});

test("missing config leaves no broken link and no empty phone line", () => {
  const mail = renderMail(DEFAULTS.result_fail, { ...vars, contact_url: "", oc_phone: "" }, { templateKey: "result_fail" });
  assert.doesNotMatch(mail.html, /href=""|\{contact_url\}|Mobile:/);
});

/* Shape of the clipboard HTML Google Docs writes. */
const DOCS = `<meta charset='utf-8'><!--StartFragment--><b style="font-weight:normal;" id="docs-internal-guid-1a2b3c4d-7fff-aaaa-bbbb-0123456789ab"><p dir="ltr" style="line-height:1.38;text-align: center;margin-top:0pt;margin-bottom:0pt;"><span style="font-size:11pt;font-family:Arial,sans-serif;color:#ff0000;background-color:transparent;font-weight:700;font-style:italic;text-decoration:underline;vertical-align:baseline;white-space:pre-wrap;">Heading {name}</span></p><br /><ul style="margin-top:0;margin-bottom:0;padding-inline-start:48px;"><li dir="ltr" style="list-style-type:disc;font-size:11pt;" aria-level="1"><p dir="ltr" style="line-height:1.38;" role="presentation"><span style="font-size:11pt;font-weight:400;font-style:normal;">Plain item </span><a href="https://example.com/x" style="text-decoration:none;"><span style="color:#1155cc;text-decoration:underline;">link</span></a></p></li></ul><div dir="ltr" style="margin-left:0pt;" align="left"><table style="border:none;border-collapse:collapse;"><colgroup><col width="300" /></colgroup><tbody><tr style="height:0pt"><td style="border-left:solid #000000 1pt;"><p dir="ltr"><span style="font-weight:400;">Cell</span></p></td></tr></tbody></table></div></b><br class="Apple-interchange-newline"><!--EndFragment-->`;

test("Google Docs clipboard HTML keeps its structure and emphasis, takes the mail's own look", () => {
  const clean = sanitizeHtml(DOCS);
  assert.equal(resave(clean), clean);
  assert.doesNotMatch(clean, /style=|docs-internal|<meta|colgroup|Apple-interchange|<b>/);
  assert.match(clean, /<p class="m-center"><span><strong><em><u>Heading \{name\}<\/u><\/em><\/strong><\/span><\/p>/);
  assert.doesNotMatch(clean, /<strong>Plain item|<em>Plain/);
  assert.match(clean, /<ul><li><p><span>Plain item <\/span><a href="https:\/\/example\.com\/x"/);
  assert.match(clean, /<table><tbody><tr><td><p><span>Cell<\/span><\/p><\/td><\/tr><\/tbody><\/table>/);
  const mail = renderMail({ subject: "s", body_html: clean }, vars, { templateKey: "result_pass" });
  assert.doesNotMatch(mail.html, /#ff0000|11pt/);
  assert.match(mail.html, /class="m-center" style="[^"]*text-align:center/);
  assert.match(mail.text, /Heading Nguyen Van A[\s\S]*- Plain item link \(https:\/\/example\.com\/x\)[\s\S]*Cell/);
});

test("classes, styles and links outside the allow-list are dropped", () => {
  const clean = sanitizeHtml('<p class="evil m-center" style="x" onclick="y">a</p><a href="{memo}">b</a><a href="javascript:alert(1)">c</a><table class="x" background="https://t.example"><tbody></tbody></table>');
  assert.equal(clean, '<p class="m-center">a</p><a>b</a><a>c</a><table><tbody></tbody></table>');
});

test("the Early Bird fees of the pass mail come from the private config", () => {
  const { fee_north, fee_south } = resultMailVars();
  assert.deepEqual([fee_north, fee_south], ["2,900,000 VND", "2,850,000 VND"]);
});

test("payment confirmed carries no check-in code, also from a saved template that still has the token", () => {
  const saved = { subject: "Paid {code}", body_html: "<p>Received {code}.</p><p>Your personal check-in code: <strong>{checkin_code}</strong></p><p>Bye</p>" };
  for (const [tpl, hasCode] of [[DEFAULTS.payment_confirmed, false], [saved, true]]) {
    const mail = renderMail(tpl, { ...vars, checkin_code: "ILEAD27:X:abc" }, { templateKey: "payment_confirmed" });
    assert.doesNotMatch(mail.text, /check-in|ILEAD27:|\{checkin_code\}/i);
    assert.equal(mail.text.includes(vars.code), hasCode);
  }
});


test("international result uses its own memo and omits domestic late-fee instructions and proof requests", () => {
  const mail = renderMail(DEFAULTS.result_pass, { ...vars, idg: { fee: vars.amount } }, { templateKey: "result_pass" });
  assert.ok(mail.text.includes(vars.memo));
  assert.doesNotMatch(mail.text, /submit the required payment proof|MC.s bank account/i);
  assert.match(mail.text, /500,000 VND/);
});

test("result mails of Individual and IDG name their own package, never Early Bird", () => {
  for (const package_name of ["Individual Package (Full Delegate)", "International delegate"]) {
    for (const templateKey of ["result_pass", "result_fail"]) {
      const mail = renderMail(DEFAULTS[templateKey], { ...vars, package_name, memo: "ILEAD 2027 A" }, { templateKey });
      assert.ok(mail.subject.includes(package_name.toUpperCase()) || mail.subject.includes(package_name), mail.subject);
      assert.doesNotMatch(`${mail.subject}\n${mail.text}`, /early bird/i, `${templateKey} ${package_name}`);
      if (templateKey === "result_pass") assert.match(mail.text, /Delegation Fee:/);
      assert.doesNotMatch(mail.text, new RegExp(`${package_name.replace(/[()]/g, "\\$&")} fee:`, "i"));
    }
  }
});

test("the fee heading of the pass mail is the same for every package, also from a saved template", () => {
  const saved = { ...DEFAULTS.result_pass, body_html: DEFAULTS.result_pass.body_html.replace("<em>Delegation Fee:", "<em>{package_name} Delegation Fee:") };
  assert.notEqual(saved.body_html, DEFAULTS.result_pass.body_html);
  for (const package_name of ["Individual Package (Full Delegate)", "Combo 3", "International delegate"]) {
    for (const tpl of [DEFAULTS.result_pass, saved]) {
      const mail = renderMail(tpl, { ...vars, package_name }, { templateKey: "result_pass" });
      assert.match(mail.html, /<em[^>]*>Delegation Fee:<\/em>/);
      assert.ok(!mail.text.includes(`${package_name} Delegation Fee`));
      assert.ok(mail.text.includes(`${package_name}: ${vars.amount}`));
    }
  }
});

test("the bank lines of the international pass mail start at the same left edge as the text above", () => {
  const cellOf = (html, text) => { const cells = [...html.slice(0, html.indexOf(text)).matchAll(/<td[^>]*style="([^"]*)"/g)]; return cells.at(-1)[1]; };
  const idg = renderMail(DEFAULTS.result_pass, { ...vars, idg: { fee: vars.amount } }, { templateKey: "result_pass" }).html;
  assert.equal(cellOf(idg, "Account Number"), cellOf(idg, "please complete the payment of the participation fee"));
  assert.doesNotMatch(idg, /m-cols?"/);
  const vn = renderMail(DEFAULTS.result_pass, vars, { templateKey: "result_pass" }).html;
  assert.match(cellOf(vn, "Account Number"), /width:50%/); /* next to the QR */
});

test("a Visa card as the international payee is labelled as a card, with address and SWIFT", () => {
  const idg = { ...vars, account: "4111111111111111", swift: "TESTVNVX", bank_address: "1 Sample Street, VN", idg: { fee: vars.amount } };
  const text = (v) => renderMail(DEFAULTS.result_pass, v, { templateKey: "result_pass" }).text;
  const lines = ["Bank Name: Techcombank (Vietnam Technological and Commercial Joint Stock Bank)", "VISA Card Number: 4111 1111 1111 1111", "Account Name: SAMPLE HOLDER", "Address: 1 Sample Street, VN", "SWIFT/BIC code: TESTVNVX", `Amount: ${vars.amount}`, "Transfer content: "];
  const card = text(idg), at = lines.map((l) => card.indexOf(`\n${l}`));
  assert.ok(at.every((n, i) => n > 0 && (!i || n > at[i - 1])), JSON.stringify(at));
  assert.doesNotMatch(card, /Account Number/);
  assert.match(text({ ...idg, account: "000111" }), /Account Number: 000111[\s\S]*Account Name: SAMPLE HOLDER/);
  assert.match(text({ ...vars, account: "4111111111111111" }), /Bank Name: Techcombank\s[\s\S]*Account Number: 4111111111111111/);
});

/* Official Delegates Group button: one shared mail, a link per audience, no dead button. */
const GROUP_VN = "https://www.facebook.com/share/g/EXAMPLE/", GROUP_IDG = "https://www.facebook.com/share/g/EXAMPLE-IDG/";
const groupMail = (group_url, extra = {}) => renderMail(DEFAULTS.payment_confirmed, { ...vars, group_url, ...extra }, { templateKey: "payment_confirmed" });

test("payment confirmed: the group button links to the configured https URL", () => {
  const mail = groupMail(GROUP_VN);
  assert.match(mail.html, /<a [^>]*href="https:\/\/www\.facebook\.com\/share\/g\/EXAMPLE\/"[^>]*>\s*Official Delegate's Group/);
});

test("payment confirmed: with no usable URL the button is left out, not a link-less button", () => {
  for (const bad of ["", undefined, "javascript:alert(1)", "http://example.com/g", "not a url"]) {
    const mail = groupMail(bad);
    assert.doesNotMatch(mail.html, /Official Delegate's Group ⛵/, String(bad));
    assert.doesNotMatch(mail.html, /\{group_url\}|javascript:/);
    assert.match(mail.html, /Join the Official Delegate's Group/); /* the text stays, only the button goes */
    assert.match(mail.html, /Arrange your departure plan/);
  }
});

test("group link: each audience reads its own key, IDG falls back to the Vietnam key", () => {
  const site = SITE, before = [site.delegateGroupUrlVn, site.delegateGroupUrlIdg];
  try {
    site.delegateGroupUrlVn = GROUP_VN; site.delegateGroupUrlIdg = GROUP_IDG;
    assert.equal(resultMailVars().group_url, GROUP_VN);
    assert.equal(resultMailVars({ idg: true }).group_url, GROUP_IDG);
    site.delegateGroupUrlIdg = "";
    assert.equal(resultMailVars({ idg: true }).group_url, GROUP_VN);
    site.delegateGroupUrlVn = "";
    assert.equal(resultMailVars({ idg: true }).group_url, "");
    assert.equal(resultMailVars().group_url, "");
  } finally { [site.delegateGroupUrlVn, site.delegateGroupUrlIdg] = before; }
});

test("group link: the IDG mail renders the button with the IDG URL", () => {
  const mail = groupMail(GROUP_IDG, { idg: { fee: "100 USD" } });
  assert.ok(mail.html.includes('href="https://www.facebook.com/share/g/EXAMPLE-IDG/"'));
});

const REP_LINE = /My name is <b[^>]*>Sample Representative<\/b>, representative from OC Delegation of ILEAD 2027\./;
const GREETING = /Dear Nguyen Van A,\s+Warm greetings from OC Delegation of ILEAD 2027\. It is our pleasure to be in touch with you\.\s+First and foremost/;
const PROOF_URL = "https://example.com/payment-proof-folder";
const PROOF_PREFIX = /Once the payment is completed, please upload your payment proof to the designated folder <\/span><b[^>]*><a href="https:\/\/example\.com\/payment-proof-folder"[^>]*>HERE<\/a><\/b><span[^>]*> for verification\. /;
const PROOF_BULLET_FALLBACK = new RegExp(`${PROOF_PREFIX.source}Please name the uploaded file using the following format: ILEAD 2027 \\[Package\\] \\[Full Name\\] \\[LC\\] \\[Function\\]\\.`);
const PROOF_BULLET_FILLED = (name) => new RegExp(`${PROOF_PREFIX.source}Please name the uploaded file as follows: <b[^>]*>${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}<\\/b>\\.`);

test("greeting: the default body greets from the OC team right after Dear {name}, with or without a representative name", () => {
  assert.equal(PLACEHOLDERS.includes("oc_representative"), true);
  assert.equal("oc_representative" in resultMailVars(), true);
  assert.equal("proof_folder_url" in resultMailVars(), true);
  for (const rep of ["Sample Representative", "", undefined]) {
    const { text, html } = renderMail(DEFAULTS.result_pass, { ...vars, oc_representative: rep }, { qr, templateKey: "result_pass" });
    assert.match(text, GREETING);
    assert.equal(html.split("Warm greetings").length, 2, "said once");
    assert.doesNotMatch(html, /<p[^>]*>\s*<\/p>\s*<p[^>]*>\s*First and foremost/);
    assert.doesNotMatch(html, /My name is|Sample Representative|\{oc_representative\}/i);
  }
});

test("sender line: a saved template with {oc_representative} renders it again, and drops the paragraph when empty", () => {
  const saved = {
    subject: "Pass {code}",
    body_html: [
      "<p>Dear {name},</p>",
      "<p>My name is <b>{oc_representative}</b>, representative from OC Delegation of ILEAD 2027.</p>",
      "<p>Leftover {hr_deadline} check.</p>",
      "<p>Congratulations!</p>"
    ].join("\n")
  };
  const on = renderMail(saved, { ...vars, oc_representative: "Sample Representative", hr_deadline: "99/99/9999" }, { templateKey: "result_pass" });
  assert.match(on.html, REP_LINE);
  assert.doesNotMatch(on.html, /\{oc_representative\}|\{hr_deadline\}|99\/99\/9999/);
  const off = renderMail(saved, { ...vars, oc_representative: "" }, { templateKey: "result_pass" });
  assert.doesNotMatch(off.html, /My name is|\{oc_representative\}|\{hr_deadline\}/i);
  assert.match(off.text, /Dear Nguyen Van A[\s\S]*Congratulations!/);
});

test("payment proof bullet: Vietnam result_pass fills the delegate's transfer_format file name, falls back when data is missing, IDG unchanged", () => {
  const filledFacts = mailFacts({
    o: { created_at: Date.parse("2026-12-10T10:00:00+07:00"), package_id: "full", name: "Trần Minh Khang" },
    pkg: packageById("full"),
    form: { full_name: "Trần Minh Khang", entity: "Hanoi", function: "oGV" },
    site: SITE
  });
  const expectedName = "ILEAD 2027 Full Delegate Tran Minh Khang Hanoi oGV";
  assert.equal(filledFacts.transfer_format, expectedName);

  const filled = renderMail(DEFAULTS.result_pass, { ...vars, ...filledFacts, proof_folder_url: PROOF_URL }, { qr, templateKey: "result_pass" });
  assert.match(filled.html, PROOF_BULLET_FILLED(expectedName));
  assert.doesNotMatch(filled.html, /\[Package\]|\[Full Name\]|\[LC\]|\[Function\]/);
  const list = filled.html.slice(filled.html.indexOf("Carefully review"));
  assert.ok(list.indexOf("before 23h59") < list.search(/Once the payment is completed/), "after the due line");
  assert.match(list.slice(list.search(/Once the payment is completed/)), /^[\s\S]*?<\/li>\s*<\/ul>/);

  const noTransfer = renderMail(DEFAULTS.result_pass, { ...vars, proof_folder_url: PROOF_URL }, { qr, templateKey: "result_pass" });
  assert.match(noTransfer.html, PROOF_BULLET_FALLBACK);

  const missingLcFacts = mailFacts({
    o: { created_at: Date.parse("2026-12-10T10:00:00+07:00"), package_id: "full", name: "Trần Minh Khang" },
    pkg: packageById("full"),
    form: { full_name: "Trần Minh Khang", function: "oGV" },
    site: SITE
  });
  const partial = renderMail(DEFAULTS.result_pass, { ...vars, ...missingLcFacts, proof_folder_url: PROOF_URL }, { qr, templateKey: "result_pass" });
  assert.match(partial.html, PROOF_BULLET_FALLBACK);

  for (const bad of ["", undefined, "http://example.com/folder", "javascript:alert(1)", "https://exa mple.com/x"]) {
    const off = renderMail(DEFAULTS.result_pass, { ...vars, ...filledFacts, proof_folder_url: bad }, { qr, templateKey: "result_pass" });
    assert.doesNotMatch(off.html, /designated folder|Once the payment is completed|\{proof_bullet\}/i, String(bad));
  }
  const idg = renderMail(DEFAULTS.result_pass, { ...vars, ...filledFacts, idg: { fee: vars.amount }, proof_folder_url: PROOF_URL, oc_representative: "Sample Representative" }, { templateKey: "result_pass" });
  assert.doesNotMatch(idg.html, /designated folder|Once the payment is completed|payment-proof-folder|Please name the uploaded file/i);
  assert.match(idg.text, GREETING, "international delegates get the same greeting");
});

test("HR letter deadline is send date + 2 calendar days in Vietnam time (folder, fallback, rollovers, UTC midnight)", () => {
  const cases = [
    ["2026-12-25T10:00:00+07:00", "27/12/2026", "normal Vietnam daytime"],
    ["2026-12-30T10:00:00+07:00", "01/01/2027", "year rollover 30/12 -> 01/01"],
    ["2027-02-27T10:00:00+07:00", "01/03/2027", "non-leap Feb rollover 27/02 -> 01/03"],
    ["2026-12-25T17:30:00Z", "28/12/2026", "near midnight UTC already next day (26/12 00:30) in Vietnam"]
  ];
  for (const [iso, expected, label] of cases) {
    const ms = Date.parse(iso);
    assert.equal(hrDeadlineDmy(ms), expected, label);
    const folderMail = renderMail(
      DEFAULTS.result_pass,
      { ...vars, hr_letter: true, hr_folder_url: "https://example.com/hr-folder" },
      { qr, templateKey: "result_pass", now: () => ms }
    );
    assert.match(folderMail.html, new RegExp(`this designated folder</a></strong> by <strong[^>]*>${expected.replace(/\//g, "\\/")}</strong> from your LCVP/OEVP`), `${label} (folder)`);
    assert.doesNotMatch(folderMail.html, /\{oc_representative\}|\{hr_deadline\}/, `${label} (folder no raw tokens)`);

    const fallbackMail = renderMail(
      DEFAULTS.result_pass,
      { ...vars, hr_letter: true, hr_folder_url: "" },
      { qr, templateKey: "result_pass", now: () => ms }
    );
    assert.match(fallbackMail.html, new RegExp(`reply to this e-mail with the letter attached by <strong[^>]*>${expected.replace(/\//g, "\\/")}</strong>`), `${label} (fallback)`);
    assert.doesNotMatch(fallbackMail.html, /\{oc_representative\}|\{hr_deadline\}/, `${label} (fallback no raw tokens)`);
  }
});
