import { HR_APPROVAL_TEMPLATE_URL } from "./hr-approval.js";
import { INLINE_ASSET_NAMES, RESULT_SUBJECT, RESULT_PASS_BODY, RESULT_FAIL_BODY, PAID_SUBJECT, PAID_BODY, resultFrame, styleResultBody } from "./mail_result.js";

/* E-mail templates the OC can edit: a fixed frame (mail_result.js; the plain branded one here is the fallback without a key)
   around a body the OC writes or pastes from Google Docs.
   Body HTML is cleaned to a short allow-list before it is stored and again before it is sent. Placeholders: see PLACEHOLDERS. */

export const TEMPLATE_KEYS = ["result_pass", "result_fail", "payment_confirmed"];
/* Keys drawn in the OC's frame (header image, thick border, signature) instead of the plain branded one. */
const OC_FRAME_KEYS = new Set(TEMPLATE_KEYS);
export const PLACEHOLDERS = ["name", "code", "amount", "memo", "qr", "bank", "account", "holder", "due_date", "late_fine", "result_badge", "fee_card", "cta_banner", "fee_policy_here", "critical_notice", "signature", "fee_north", "fee_south", "due_date_dmy", "bank_name", "qr_image", "contact_url", "fee_policy_url", "oc_phone", "fee_lines", "bank_extra", "transfer_example", "package_name", "round_name", "lc", "included_lines", "not_included_lines", "per_person", "due_line", "late_fine_notice", "newbie_notice", "transfer_format", "oc_representative", "proof_bullet", "group_url", "register_url", "stay_days"];
const BANK_NAMES = { TCB: "Techcombank", 970407: "Techcombank" };
/* International delegates need the registered name of the bank. */
const BANK_FULL_NAMES = { TCB: "Techcombank (Vietnam Technological and Commercial Joint Stock Bank)" };
const PUBLIC_IMAGE_PATHS = new Map([
  ["PAVE THE WAY.jpg", "/mail/pave-the-way.jpg"],
  ["Our National Partners.gif", "/mail/our-national-partners.gif"]
]);
const MAX_BODY = 1_500_000; // characters, images pasted as data: URLs included
const MAX_SUBJECT = 150;

export const DEFAULTS = {
  result_pass: { subject: RESULT_SUBJECT, body_html: RESULT_PASS_BODY },
  result_fail: { subject: RESULT_SUBJECT, body_html: RESULT_FAIL_BODY },
  payment_confirmed: { subject: PAID_SUBJECT, body_html: PAID_BODY() }
};

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[c]);

const VOID = new Set(["br", "img", "hr"]);
const ALLOWED = new Set(["p", "br", "strong", "b", "em", "i", "u", "a", "ul", "ol", "li", "h2", "h3", "h4", "hr", "img", "div", "span", "table", "tbody", "tr", "td"]);
const RENAMED = { h1: "h2", h5: "h4", h6: "h4", th: "td" };
const DROP_WITH_CONTENT = new Set(["script", "style", "iframe", "object", "embed", "form", "head", "title", "svg", "math", "template"]);
/* The only classes that survive: the layout hooks of the result mails (see mail_result.js). */
const CLASS_NAMES = new Set(["m-header", "m-banner", "m-sec", "m-mid", "m-btn", "m-cols", "m-col", "m-center", "m-big", "m-tight", "m-signature", "m-signame", "m-sig"]);
/* Links filled in at send time. */
const LINK_TOKENS = new Set(["{fee_policy_url}", "{contact_url}", "{account_url}", "{group_url}", "{register_url}"]);

function attr(tag, name) {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag);
  return m ? (m[1] ?? m[2] ?? m[3] ?? "") : "";
}
const unesc = (v) => String(v).replace(/&amp;/g, "&").replace(/&quot;/g, "\"").replace(/&#39;/g, "'");
const safeHref = (v) => {
  const u = unesc(v).trim();
  return LINK_TOKENS.has(u) || /^(https:\/\/|mailto:)[^\s"'<>]+$/i.test(u) ? u : "";
};
const safeSrc = (v) => {
  const u = unesc(v).trim().replace(/\s+/g, "");
  return /^https:\/\/[^\s"'<>]+$/i.test(u) || /^data:image\/(png|jpeg|gif);base64,[A-Za-z0-9+/=]+$/i.test(u) ? u : "";
};
const num = (v) => { const n = Number(String(v).replace(/[^\d]/g, "")); return Number.isFinite(n) && n > 0 && n <= 2000 ? n : 0; };

/* Cleans pasted HTML down to the tags in ALLOWED. Only href (https, mailto, a link placeholder), src (https or an inline
   png/jpeg/gif), alt, numeric width and the "m-" layout classes survive. Everything else, event handlers and styles included,
   is dropped. Bold, italic, underline and centring that Google Docs writes as styles are kept as tags and a class. */
export function sanitizeHtml(input) {
  let s = String(input ?? "").replace(/<!--[\s\S]*?-->/g, "").replace(/<![^>]*>/g, "");
  for (const t of DROP_WITH_CONTENT) s = s.replace(new RegExp(`<${t}\\b[\\s\\S]*?</${t}\\s*>`, "gi"), "");
  const open = [];
  let out = "";
  const re = /<\s*(\/?)\s*([a-zA-Z][a-zA-Z0-9]*)([^>]*)>|([^<]+)|</g;
  let m;
  while ((m = re.exec(s))) {
    if (m[4] !== undefined) { out += m[4].replace(/&(?!(?:amp|lt|gt|quot|#39|nbsp);)/g, "&amp;").replace(/>/g, "&gt;"); continue; }
    if (m[2] === undefined) { out += "&lt;"; continue; }
    const closing = m[1] === "/", raw = m[3] || "";
    const lower = m[2].toLowerCase(), name = RENAMED[lower] || lower;
    if (!ALLOWED.has(name)) continue;
    if (closing) {
      const i = open.map((o) => o.name).lastIndexOf(name);
      if (i === -1) continue;
      while (open.length > i) out += open.pop().close;
      continue;
    }
    const style = unesc(attr(raw, "style")).toLowerCase();
    const classes = attr(raw, "class").split(/\s+/).filter((c) => CLASS_NAMES.has(c));
    const centred = /text-align\s*:\s*center/.test(style) || attr(raw, "align").toLowerCase() === "center";
    if (centred && /^(p|h2|h3|h4)$/.test(name) && !classes.includes("m-center")) classes.push("m-center");
    const cls = classes.length ? ` class="${classes.join(" ")}"` : "";
    if (name === "a") {
      const href = safeHref(attr(raw, "href"));
      out += href ? `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">` : "<a>";
      open.push({ name, close: "</a>" });
    } else if (name === "img") {
      const src = safeSrc(attr(raw, "src"));
      if (!src) continue;
      const w = num(attr(raw, "width"));
      out += `<img src="${esc(src)}" alt="${esc(unesc(attr(raw, "alt")).slice(0, 120))}"${w ? ` width="${w}"` : ""}${cls}>`;
    } else if (VOID.has(name)) {
      out += `<${name}>`;
    } else if ((name === "b" || name === "strong") && /font-weight\s*:\s*(normal|[1-4]00)/.test(style)) {
      open.push({ name, close: "" }); /* Google Docs wraps the whole clipboard in <b style="font-weight:normal"> */
    } else {
      let start = `<${name}${cls}>`, end = `</${name}>`;
      if (name === "span") {
        const wraps = [[/font-weight\s*:\s*(bold|[6-9]00)/, "strong"], [/font-style\s*:\s*italic/, "em"], [/text-decoration[a-z-]*\s*:[^;]*underline/, "u"]];
        for (const [test, tag] of wraps) if (test.test(style)) { start += `<${tag}>`; end = `</${tag}>${end}`; }
      }
      out += start;
      open.push({ name, close: end });
    }
  }
  while (open.length) out += open.pop().close;
  return out;
}

export function htmlToText(html) {
  return String(html ?? "")
    .replace(/<br\s*\/?>/gi, "\n").replace(/<\/td>(?=\s*<td)/gi, ": ").replace(/<\/(p|div|h2|h3|h4|li|ul|ol|tr)>/gi, "\n").replace(/<li\b[^>]*>/gi, "- ")
    .replace(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, h, t) => `${t.replace(/<[^>]+>/g, "")} (${unesc(h)})`)
    .replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&#39;/g, "'").replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n").trim();
}

export function formatVnd(n) {
  return `${Number(n).toLocaleString("en-US")} VND`;
}

/* A newbie (vars.hr_letter) is asked for the HR Approval letter in the mail that says the form passed. It is added at send time, so it
   also reaches templates the OC has already saved. It goes before the closing part (the rule or the signature) when the body has one. */
function addHrLetter(body) {
  const text = [
    "<p><strong>HR Approval Letter</strong></p>",
    "<p>As a newbie (less than 3 months in AIESEC), please inform your VP to provide you with an HR Approval Letter using the template below, then reply to this e-mail with the letter attached.</p>",
    `<p><a href="${esc(HR_APPROVAL_TEMPLATE_URL)}" target="_blank" rel="noopener noreferrer">HR Approval Letter template</a></p>`
  ].join("\n");
  const found = [body.indexOf("<hr>"), body.search(/<table class="m-signature"/)].find((i) => i !== -1);
  const at = found ?? body.length;
  const block = body.includes('class="m-sec"') ? `<table class="m-sec"><tbody><tr><td>${text}</td></tr></tbody></table>` : text;
  return `${body.slice(0, at)}${block}\n${body.slice(at)}`;
}

const VN_OFFSET_MS = 7 * 3600 * 1000;
const DAY_MS = 24 * 3600 * 1000;

/* HR Approval Letter deadline: send date + 2 calendar days in Vietnam time (Asia/Ho_Chi_Minh), DD/MM/YYYY. Pure: pass epoch ms in. */
export function hrDeadlineDmy(nowMs) {
  const t = Number(nowMs);
  if (!Number.isFinite(t)) return "";
  const d = new Date(t + VN_OFFSET_MS + 2 * DAY_MS).toISOString().slice(0, 10);
  return `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
}

/* The late fine and newbie lines of the critical notice, in the words of the delegation fee policy of each audience.
   A registration whose round has no deadline gets no late fine line.
   The newbie line is for a newbie only (vars.hr_letter); its deadline is the send date plus 2 calendar days in Vietnam time. */
function lateFineItem(vars, feePolicyToken) {
  if (!vars.late_fine || !vars.due_date) return "";
  const policy = vars.idg
    ? " <span><em>Please send this fine with the transfer evidence as soon as possible, no later than 3 days after the deadline.</em></span>"
    : ` <span><em>This fine must be transferred to the MC’s bank account within 24 hours after the deadline. If it is not, your LC/OE has to submit 100% of your late payment fine to the MC’s bank account. You may check the policy</em></span> <strong><a href="${feePolicyToken}">HERE</a></strong>.`;
  const noReapply = vars.idg ? "" : "<li><span><em>Delegates who have passed the registration round but are late in payment are not allowed to cancel this registration and apply for another round.</em></span></li>";
  const fine = String(vars.late_fine).replace(/(\d)\.(?=\d{3}(?!\d))/g, "$1,"); /* 500.000 VND is written 500,000 VND */
  return `<li><span><em>For delegates who submit the fee ${vars.idg ? "or the evidence " : ""}after the deadline without any previous notice, the late payment fine will be </em></span><strong><em>${esc(fine)}/delegate</em></strong><span><em> for the delegation fee.</em></span>${policy}</li>${noReapply}`;
}
function newbieItem(vars, deadline) {
  if (!vars.hr_letter) return "";
  const by = deadline ? ` by <strong>${esc(deadline)}</strong>` : "";
  const template = `<strong><a href="${esc(HR_APPROVAL_TEMPLATE_URL)}" target="_blank" rel="noopener noreferrer">this template</a></strong>`;
  const folder = /^https:\/\/[^\s"'<>]+$/i.test(String(vars.hr_folder_url || "")) ? String(vars.hr_folder_url) : "";
  const how = folder
    ? `please upload your HR Approval Letter to <strong><a href="${esc(folder)}" target="_blank" rel="noopener noreferrer">this designated folder</a></strong>${by} from your LCVP/OEVP using ${template}`
    : `please ask your LCVP/OEVP for an HR Approval Letter using ${template}, then reply to this e-mail with the letter attached${by}`;
  return `<li><span><em>For newbies who have not yet received their official probation results, ${how} to ensure that your participation in ILEAD 2027 has been acknowledged and approved.</em></span></li>`;
}

/* Payment proof bullet: Vietnam (domestic) mails only, and only with a valid https folder URL (vars.proof_folder_url).
   Uses the already-filled transfer_format string as the file name, falling back to the literal pattern when data is missing. */
function proofItem(vars) {
  if (vars.idg) return "";
  const url = /^https:\/\/[^\s"'<>]+$/i.test(String(vars.proof_folder_url || "")) ? String(vars.proof_folder_url) : "";
  if (!url) return "";
  const fileName = String(vars.transfer_format || "").trim();
  const naming = fileName && !/\[[^\]]+\]/.test(fileName)
    ? `Please name the uploaded file as follows: <b>${esc(fileName)}</b>.`
    : "Please name the uploaded file using the following format: ILEAD 2027 [Package] [Full Name] [LC] [Function].";
  return `<li><span>Once the payment is completed, please upload your payment proof to the designated folder </span><b><a href="${esc(url)}" target="_blank" rel="noopener noreferrer">HERE</a></b><span> for verification. ${naming}</span></li>`;
}

/* Fills placeholders (values escaped), turns inline data: images into cid attachments, wraps everything in the frame.
   Returns { subject, html, text, images:[{cid,filename,type,data}] }. qrGifBuffer may be null: {qr} then becomes the plain transfer note. */
export function renderMail({ subject, body_html }, vars, { qr = null, siteUrl = "", templateKey = "", now = Date.now } = {}) {
  /* The international payee may be a Visa card (16 digits, first digit 4): the mail then says so and groups the digits. */
  const isCard = Boolean(vars.idg) && /^4\d{15}$/.test(String(vars.account || ""));
  const accountLabel = isCard ? "VISA Card Number" : "Account Number";
  const v = {
    name: esc(vars.name),
    code: esc(vars.code),
    amount: esc(vars.amount),
    memo: esc(vars.memo),
    bank: esc(vars.bank),
    account: esc(isCard ? vars.account.replace(/(\d{4})(?=\d)/g, "$1 ") : vars.account),
    holder: esc(vars.holder),
    due_date: esc(vars.due_date || ""),
    late_fine: esc(vars.late_fine || ""),
    fee_north: esc(vars.fee_north),
    fee_south: esc(vars.fee_south),
    oc_phone: esc(vars.oc_phone),
    bank_name: esc((vars.idg && BANK_FULL_NAMES[vars.bank]) || BANK_NAMES[vars.bank] || vars.bank),
    due_date_dmy: esc(String(vars.due_date || "").replace(/^(\d{4})-(\d\d)-(\d\d)$/, "$3/$2/$1"))
  };
  const result = OC_FRAME_KEYS.has(templateKey);
  const images = [];
  let body = sanitizeHtml(body_html);
  /* The fee heading is always plain "Delegation Fee:", also in a saved template; the package name is only in the fee line below it. */
  if (result) body = body.replaceAll("{package_name} Delegation Fee:", "Delegation Fee:").replaceAll("Delegate fee:", "Delegation Fee:").replaceAll("Early Bird fee:", "Delegation Fee:");
  if (result && vars.package_name) {
    body = body.replaceAll("EARLY BIRD SPOT HASN'T BEEN SECURED", "APPLICATION HAS NOT PASSED");
    body = body.replace("Complete the payment and submit the required payment proof", "Complete the payment");
  }
  if (isCard) body = body.replaceAll("Account Number", accountLabel);
  /* The payment parts that differ for international delegates (vars.idg): fee list, extra bank lines, memo example. */
  const feeItem = (label, value) => `<li><strong>${label}</strong>: <span>${value}</span></li>`;
  /* A Combo 3 member (vars.member_fee) is told their own fee only, not the Early Bird price list. */
  const feeLines = vars.member_fee ? feeItem("Combo 3 fee", esc(vars.member_fee))
    : vars.idg
    ? feeItem("For International Delegates", esc(vars.idg.fee))
    : feeItem(esc(vars.package_name || "Delegate fee"), v.amount);
  const bankExtra = vars.idg
    ? [["Address", vars.bank_address], ["SWIFT/BIC code", vars.swift], ["Amount", vars.amount]].filter(([, x]) => x).map(([label, x]) => `<p><strong>${label}</strong>: <span>${esc(x)}</span></p>`).join("")
    : "";
  const filledTransfer = esc(vars.transfer_format || vars.memo || "");
  const items = (list) => (list || []).map((t) => `<li><span>${esc(t)}</span></li>`).join("");
  const ownsNewbieLine = body.includes("{newbie_notice}");
  const dueLine = vars.due_date ? `<li><span>Complete the payment </span><strong><em>before 23h59’ ${v.due_date_dmy}</em></strong><strong>.</strong></li>` : "";
  const hrDeadline = hrDeadlineDmy(typeof now === "function" ? now() : now);
  const facts = {
    "{package_name}": esc(vars.package_name || "Delegate"), "{round_name}": esc(vars.round_name || ""), "{lc}": esc(vars.lc || ""), "{stay_days}": esc(vars.stay_days || "5"),
    "{included_lines}": items(vars.included), "{not_included_lines}": items(vars.not_included), "{per_person}": vars.per_person ? " (per person)" : "",
    "{due_line}": dueLine, "{late_fine_notice}": lateFineItem(vars, "{fee_policy_url}"), "{newbie_notice}": newbieItem(vars, hrDeadline),
    "{transfer_format}": filledTransfer, "{proof_bullet}": proofItem(vars)
  };
  for (const [token, value] of Object.entries(facts)) body = body.replaceAll(token, () => value);
  /* Without a configured name the sender paragraph is dropped, so no raw token is ever sent. */
  const rep = String(vars.oc_representative || "").trim();
  body = body.replace(/<p[^>]*>(?:(?!<\/p>)[\s\S])*?\{oc_representative\}[\s\S]*?<\/p>/g, (all) => (rep ? all.replaceAll("{oc_representative}", () => esc(rep)) : ""));
  body = body.replaceAll("{oc_representative}", () => esc(rep)).replaceAll("{hr_deadline}", "");
  body = body.replaceAll("{fee_lines}", () => feeLines).replaceAll("{bank_extra}", () => bankExtra).replaceAll("{transfer_example}", () => filledTransfer);
  if (vars.idg) body = body.replace(/<p><em><span>If the deadline of the late payment fee is not met,[\s\S]*?<\/p>/, "");
  /* No QR for international delegates: the bank lines are then a normal section, in line with the text above and below. */
  if (vars.idg) body = body.replace(/<table class="m-cols">(\s*<tbody>\s*<tr>\s*)<td class="m-col">\s*<p>\{qr_image\}<\/p>\s*<\/td>\s*<td class="m-col">\s*(?:<p><br\s*\/?><\/p>\s*)?/g, '<table class="m-sec">$1<td>');
  if (vars.idg) body = body.replace(/<td class="m-col">\s*<p>\{qr_image\}<\/p>\s*<\/td>\s*/g, "");
  if (!v.oc_phone) body = body.replace(/<p[^>]*>(?:<em>)?Mobile: \{oc_phone\}(?:<\/em>)?<\/p>/g, "");
  /* No mail carries a check-in code: a saved template that still has the token loses that paragraph. */
  body = body.replace(/<p[^>]*>[^<]*(?:<(?!\/p>)[^<]*)*\{checkin_code\}[\s\S]*?<\/p>/g, "");
  body = body.replaceAll("{checkin_code}", "");
  const accountUrl = siteUrl ? esc(`${siteUrl.replace(/\/+$/, "")}/#orders`) : "";
  body = body.replaceAll(' href="{account_url}"', () => (accountUrl ? ` href="${accountUrl}"` : ""));
  body = body.replaceAll("{account_url}", () => accountUrl);
  body = body.replace(/\{(name|code|amount|memo|bank|account|holder|due_date|late_fine|fee_north|fee_south|oc_phone|bank_name|due_date_dmy)\}/g, (_m, k) => v[k]);
  const isFail = vars.result === "fail" || templateKey === "result_fail";
  const rawFeeUrl = String(vars.fee_policy_url || (!vars.idg && siteUrl ? `${siteUrl.replace(/\/+$/, "")}/fees` : "")).trim();
  const feePolicyUrl = /^(https?:\/\/)[^\s"'<>]+$/i.test(rawFeeUrl) ? rawFeeUrl : "";
  const contactUrl = /^https:\/\/[^\s"'<>]+$/i.test(String(vars.contact_url || "")) ? String(vars.contact_url) : "";
  const httpsOnly = (u) => (/^https:\/\/[^\s"'<>]+$/i.test(String(u || "")) ? String(u) : "");
  const registerUrl = siteUrl ? `${siteUrl.replace(/\/+$/, "")}/register` : "";
  /* With no usable group link the button block is dropped, never sent as a link-less button. */
  if (!httpsOnly(vars.group_url)) body = body.replace(/<table class="m-btn">(?:(?!<\/table>)[\s\S])*?\{group_url\}[\s\S]*?<\/table>\n?/g, "");
  for (const [token, url] of [["{fee_policy_url}", feePolicyUrl], ["{contact_url}", contactUrl], ["{group_url}", httpsOnly(vars.group_url)], ["{register_url}", httpsOnly(registerUrl)]]) {
    body = body.replaceAll(` href="${token}"`, () => (url ? ` href="${esc(url)}"` : ""));
    body = body.replaceAll(token, () => esc(url));
  }
  const policyHere = feePolicyUrl
    ? `<a href="${esc(feePolicyUrl)}" target="_blank" rel="noopener noreferrer" style="color:#123f65;font-weight:bold;text-decoration:underline">HERE</a>`
    : "<strong>HERE</strong>";
  if (vars.hr_letter && templateKey === "result_pass" && !ownsNewbieLine) body = addHrLetter(body);
  /* Layout and styling of the body first: the blocks inserted below bring their own inline styles. */
  if (result) body = styleResultBody(body);
  body = body.replace(/\{result_badge\}/g, () =>
    isFail
      ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:14px 0"><tr><td align="center" style="padding:14px 12px;border-top:1px solid #d2dde8;border-bottom:1px solid #d2dde8"><div style="font-size:16px;font-weight:bold;letter-spacing:0.6px;color:#123f65;text-transform:uppercase">YOU HAVE NOT PASSED THE APPLICATION ROUND</div></td></tr></table>`
      : `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:14px 0"><tr><td align="center" style="padding:14px 12px;border-top:1px solid #d2dde8;border-bottom:1px solid #d2dde8"><div style="font-size:15px;font-weight:bold;letter-spacing:0.8px;color:#123f65;text-transform:uppercase">&#10024; CONGRATULATIONS &#10024;</div><div style="font-size:16px;font-weight:bold;letter-spacing:0.5px;color:#123f65;text-transform:uppercase;margin-top:4px">YOU HAVE PASSED THE APPLICATION ROUND</div></td></tr></table>`
  );
  body = body.replace(/\{cta_banner\}/g, () => {
    const pillStyle = "display:inline-block;padding:9px 26px;border-radius:999px;background:#123f65;color:#ffffff;font-size:13px;font-weight:bold;letter-spacing:0.9px;text-transform:uppercase;text-decoration:none";
    const pill = feePolicyUrl
      ? `<a href="${esc(feePolicyUrl)}" target="_blank" rel="noopener noreferrer" style="${pillStyle}">CALL-TO-ACTIONS</a>`
      : `<span style="${pillStyle}">CALL-TO-ACTIONS</span>`;
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:18px 0 12px"><tr><td align="center">${pill}</td></tr></table>`;
  });
  body = body.replace(/\{fee_policy_here\}/g, () => policyHere);
  body = body.replace(/\{fee_card\}/g, () => {
    const row = (label, value) => `<tr><td style="padding:5px 8px;color:#52565e;font-size:14px">${label}</td><td style="padding:5px 8px;color:#123f65;font-size:14px;font-weight:bold">${value}</td></tr>`;
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:10px 0;border:1px solid #cdd8e3;border-radius:8px;background:#f7fafd"><tr><td style="padding:14px 16px"><div style="font-size:13px;font-weight:bold;color:#123f65;text-transform:uppercase;letter-spacing:0.5px;margin-bottom:6px">Your Delegate Fee</div><table role="presentation" cellpadding="0" cellspacing="0" width="100%">${row("Registration code", v.code)}${row("Delegate fee", v.amount)}${row("Transfer content", `<span style="font-family:monospace">${v.memo}</span>`)}${v.due_date ? row("Payment deadline", `23:59, ${v.due_date}`) : ""}</table></td></tr></table>`;
  });
  body = body.replace(/\{critical_notice\}/g, () =>
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:18px 0"><tr><td style="padding:14px 16px;border-top:1px solid #cdd8e3;border-bottom:1px solid #cdd8e3;background:#fbfdff"><div align="center" style="font-size:13px;font-weight:bold;font-style:italic;letter-spacing:0.8px;color:#123f65;text-transform:uppercase;margin-bottom:8px">CRITICAL NOTICE</div><p style="margin:0 0 8px;font-size:13.5px;line-height:1.55;font-style:italic;color:#123f65">${v.late_fine ? `For delegates who submit the fee after the deadline, the late payment fine will be <strong>${v.late_fine}/delegate</strong>.` : "Please complete your transfer before the deadline to avoid a late payment fine."} Keep the transfer content <strong style="font-family:monospace;font-style:normal">${v.memo}</strong> exactly as shown.</p><p style="margin:0;font-size:13.5px;line-height:1.55;font-style:italic;color:#123f65">If the deadline of the late payment fee is not met, your LC/OE has to submit 100% of your late payment fine to the MC's bank account. You may check the policy ${policyHere}.</p></td></tr></table>`
  );
  body = body.replace(/\{signature\}/g, () =>
    `<strong>ILEAD 2027 Organising Committee</strong><br><span style="color:#52565e;font-size:13px">AIESEC in Vietnam</span>`
  );
  const useQr = () => { if (qr && !images.some((image) => image.cid === "qr")) images.push({ cid: "qr", filename: "Payment QR.gif", type: "image/gif", data: qr }); };
  body = body.replace(/\{qr_image\}/g, () => {
    if (!qr) return "";
    useQr();
    return '<img src="cid:qr" alt="Payment QR code" width="270" style="max-width:100%;height:auto;border:0">';
  });
  body = body.replace(/\{qr\}/g, () => {
    useQr();
    const row = (label, value) => `<tr><td style="padding:4px 6px 4px 0;color:#123f65;font-weight:bold;font-size:13.5px;vertical-align:top;white-space:nowrap">${label}:</td><td style="padding:4px 0;color:#081f33;font-size:13.5px;vertical-align:top">${value}</td></tr>`;
    const details = `<table role="presentation" cellpadding="0" cellspacing="0">${row("Bank Name", v.bank || "—")}${row(accountLabel, v.account || "—")}${v.holder ? row("Account Name", v.holder) : ""}${vars.swift ? row("SWIFT/BIC code", esc(vars.swift)) : ""}${row("Amount", `<strong>${v.amount}</strong>`)}${row("Transfer content", `<strong style="font-family:monospace">${v.memo}</strong>`)}${v.due_date ? row("Deadline", `23:59, ${v.due_date}`) : ""}</table><p style="margin:10px 0 0;font-size:12.5px;font-style:italic;color:#52565e">*Delegates <strong>MUST</strong> write the transfer content in the exact format above.</p>`;
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:12px 0;border:1px solid #cdd8e3;border-radius:8px;background:#ffffff"><tr><td style="padding:16px"><div align="center" style="font-size:13px;font-weight:bold;font-style:italic;letter-spacing:0.6px;color:#123f65;text-transform:uppercase;margin-bottom:12px">BANK ACCOUNT INFORMATION</div><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${qr ? '<td width="210" valign="top" style="padding:0 16px 8px 0"><img src="cid:qr" alt="Payment QR code" width="195" style="display:block;width:195px;max-width:100%;height:auto;border:1px solid #e1e8f0;border-radius:6px"></td>' : ""}<td valign="top">${details}</td></tr></table></td></tr></table>`;
  });
  const EXT = { jpeg: "jpg", png: "png", gif: "gif" };
  let imageOrigin = "";
  try {
    const parsed = new URL(String(siteUrl || "").trim());
    if (parsed.protocol === "https:") imageOrigin = parsed.origin;
  } catch { /* Non-URL or non-https siteUrl keeps the inline cid attachment. */ }
  let n = 0, other = 0;
  body = body.replace(/<img src="(data:image\/(png|jpeg|gif);base64,([A-Za-z0-9+/=]+))"/g, (_m, uri, kind, data) => {
    const knownName = INLINE_ASSET_NAMES.get(uri);
    const publicPath = PUBLIC_IMAGE_PATHS.get(knownName);
    if (imageOrigin && publicPath) {
      return `<img src="${esc(imageOrigin + publicPath)}"`;
    }
    const cid = `pic${++n}`;
    const filename = knownName || `Image ${++other}.${EXT[kind]}`;
    images.push({ cid, filename, type: `image/${kind}`, data: Buffer.from(data, "base64") });
    return `<img src="cid:${cid}"`;
  });
  const subj = String(subject || "").replace(/EARLY BIRD APPLICATION FORM/g, vars.package_name ? `${String(vars.package_name).toUpperCase()} APPLICATION FORM` : "APPLICATION FORM").replace(/\{round_name\}/g, () => String(vars.round_name || vars.package_name || "").toUpperCase()).replace(/\{(name|code|amount|memo|package_name)\}/g, (_m, k) => String(vars[k] ?? "")).replace(/[\r\n]+/g, " ").slice(0, MAX_SUBJECT);
  const html = result ? resultFrame(body, esc(subj), templateKey) : frame(body, esc(subj), siteUrl);
  return { subject: subj, html, text: htmlToText(body), images };
}

/* The brand frame of the payment request: ocean header, ivory page, gold rule. Tables and inline styles because mail clients ignore most CSS. */
export function frame(bodyHtml, title, siteUrl = "") {
  const link = siteUrl ? `<a href="${esc(siteUrl)}" style="color:#f2b544;text-decoration:none">${esc(siteUrl.replace(/^https?:\/\//, ""))}</a>` : "";
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title></head>
<body style="margin:0;padding:0;background:#f8e8d2;font-family:Arial,Helvetica,sans-serif;color:#081f33">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f8e8d2"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border:4px solid #123f65;border-radius:10px;overflow:hidden">
<tr><td style="background:#123f65;padding:22px 28px"><div style="font-size:12px;letter-spacing:2px;color:#f2b544;text-transform:uppercase">AIESEC in Vietnam</div><div style="font-size:24px;font-weight:bold;color:#ffffff;margin-top:4px">ILEAD 2027</div></td></tr>
<tr><td style="height:4px;background:#f2b544;font-size:0;line-height:0">&nbsp;</td></tr>
<tr><td style="padding:28px;font-size:15px;line-height:1.6;color:#081f33">${bodyHtml}</td></tr>
<tr><td style="background:#081f33;padding:18px 28px;font-size:12px;line-height:1.6;color:#cfd8e0">Ninh Binh, 27 to 31 January 2027<br>${link}</td></tr>
</table></td></tr></table></body></html>`;
}

/* DB-backed templates with history. A stored template that is missing or no longer valid falls back to the default in code. */
export function createMailTemplates({ db, HttpError, now = () => Date.now() }) {
  const bad = (m) => new HttpError(400, m, "bad_request");
  const keyOf = (k) => {
    if (!TEMPLATE_KEYS.includes(k)) throw new HttpError(404, "Unknown template.", "not_found");
    return k;
  };
  async function get(key) {
    keyOf(key);
    const { rows } = await db.query("SELECT subject, body_html, updated_at, updated_by FROM mail_templates WHERE key=$1", [key]);
    const r = rows[0];
    if (r && r.subject && r.body_html) return { key, subject: r.subject, body_html: r.body_html, updatedAt: r.updated_at, updatedBy: r.updated_by, isDefault: false };
    return { key, ...DEFAULTS[key], updatedAt: null, updatedBy: null, isDefault: true };
  }
  async function save(key, input, by) {
    keyOf(key);
    const subject = typeof input?.subject === "string" ? input.subject.replace(/[\r\n]+/g, " ").trim() : "";
    if (!subject || subject.length > MAX_SUBJECT) throw bad(`"subject" is required, at most ${MAX_SUBJECT} characters.`);
    if (typeof input?.body_html !== "string" || input.body_html.length > MAX_BODY) throw bad("\"body_html\" must be text of at most 1.5 million characters.");
    const body = sanitizeHtml(input.body_html);
    if (!htmlToText(body).trim() && !body.includes("<img")) throw bad("The e-mail body cannot be empty.");
    const who = typeof by === "string" ? by.slice(0, 80) : null;
    const at = new Date(now()).toISOString();
    await db.tx(async (q) => {
      await q.query(`INSERT INTO mail_templates (key, subject, body_html, updated_at, updated_by) VALUES ($1,$2,$3,$4,$5)
        ON CONFLICT (key) DO UPDATE SET subject=EXCLUDED.subject, body_html=EXCLUDED.body_html, updated_at=EXCLUDED.updated_at, updated_by=EXCLUDED.updated_by`, [key, subject, body, at, who]);
      await q.query("INSERT INTO mail_template_history (key, subject, body_html, saved_at, saved_by) VALUES ($1,$2,$3,$4,$5)", [key, subject, body, at, who]);
    });
    return get(key);
  }
  async function history(key) {
    keyOf(key);
    const { rows } = await db.query("SELECT id, subject, body_html, saved_at, saved_by FROM mail_template_history WHERE key=$1 ORDER BY id DESC LIMIT 30", [key]);
    return rows.map((r) => ({ id: Number(r.id), subject: r.subject, body_html: r.body_html, savedAt: r.saved_at, savedBy: r.saved_by }));
  }
  async function reset(key, by) {
    keyOf(key);
    await db.query("DELETE FROM mail_templates WHERE key=$1", [key]);
    await db.query("INSERT INTO mail_template_history (key, subject, body_html, saved_at, saved_by) VALUES ($1,$2,$3,$4,$5)",
      [key, DEFAULTS[key].subject, DEFAULTS[key].body_html, new Date(now()).toISOString(), typeof by === "string" ? by.slice(0, 80) : null]);
    return get(key);
  }
  return { get, save, history, reset };
}
