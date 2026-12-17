/* The two Early Bird result mails: default bodies rebuilt from the OC's originals, and the look they get at send time.
   The body keeps only semantic tags plus the "m-" classes below; every colour, size and spacing is added here, so text pasted
   from Google Docs takes the same look as the built-in text. This repository is public: fees, links, bank details and the
   OC phone number are placeholders filled from the private config and the environment. */
import fs from "node:fs";

const asset = (name, type) => `data:image/${type};base64,${fs.readFileSync(new URL(`./mail_assets/${name}`, import.meta.url)).toString("base64")}`;
const HEADER = asset("result-header.jpg", "jpeg");
const LOGO = asset("sig-logo.png", "png");
const PARTNERS = asset("sig-partners.gif", "gif");

export const RESULT_SUBJECT = "[AIESEC in Vietnam] ILEAD 2027 || EARLY BIRD APPLICATION FORM OFFICIAL RESULT ANNOUNCEMENT";

const block = (cls, ...lines) => [`<table class="${cls}"><tbody><tr><td>`, ...lines, "</td></tr></tbody></table>"].join("\n");
const header = `<p class="m-header"><img class="m-banner" src="${HEADER}" alt="ILEAD 2027: Pave the Way" width="586"></p>`;

const signature = block("m-signature",
  "<p>-- </p>",
  '<p class="m-signame"><strong>ILEAD 2027 Organizing Committee (They/Them)</strong></p>',
  '<p class="m-sig"><strong>National Conference | AIESEC in Vietnam</strong></p>',
  '<p class="m-sig"><br></p>',
  '<p class="m-sig"><em>Email: <a href="mailto:ocilead27@aiesec.net">ocilead27@aiesec.net</a></em></p>',
  '<p class="m-sig"><em>Social: <a href="https://www.instagram.com/aiv.conferences/">Instagram</a></em></p>',
  '<p class="m-sig"><em>Mobile: {oc_phone}</em></p>',
  '<p class="m-sig"><em>Address: Floor 6, Vital Building, 16 Dang Tat Street, Tan Dinh Ward, Ho Chi Minh City</em></p>',
  '<p class="m-sig"><br></p>',
  `<p class="m-sig"><img src="${LOGO}" alt="AIESEC" width="200"></p>`,
  "<p class=\"m-sig\"><em>AIESEC is a global youth-led organization striving to achieve peace and fulfillment of humankind's potential by activating leadership qualities in youth through learning from practical experiences in challenging environments.</em></p>",
  '<p class="m-sig"><br></p>',
  '<p class="m-sig"><strong>Our National Partners:</strong></p>',
  `<p class="m-sig"><img src="${PARTNERS}" alt="Our National Partners" width="420"></p>`
);

const intro = "<p>My name is Quynh Chi, representative from <strong>OC Delegation of ILEAD 2027</strong>.</p>";
const contact = "please contact your LC/OE’s OCP OCIP or our OC Delegate at";

/* Stage mails with no OC original: the same frame, header and signature, with short text the OC can rewrite. */
const stageBody = (...lines) => [header, block("m-sec", "<h4><strong>Dear {name},</strong></h4>", ...lines, "<p><strong><em>AIESECly yours.</em></strong></p>"), signature].join("\n");

export const PAID_SUBJECT = "[AIESEC in Vietnam] ILEAD 2027 || Payment confirmed for {code}";
export const PAID_BODY = () => stageBody(
  "<p>We have received your payment for registration <strong>{code}</strong>. You are now an <strong>Official Delegate of ILEAD 2027</strong>.</p>",
  "<p>Your personal check-in code: <strong>{checkin_code}</strong></p>",
  '<p>You can follow your registration in <a href="{account_url}">your account</a>.</p>',
  "<p>We can't wait to welcome you home at ILEAD 2027!</p>");

export const REMINDER_SUBJECT = "[AIESEC in Vietnam] ILEAD 2027 || Payment reminder for {code}";
export const REMINDER_BODY = () => stageBody(
  "<p>This is a friendly reminder that we have not received the delegate fee for your registration <strong>{code}</strong> yet.</p>",
  "<p>Please complete the payment of <strong>{amount}</strong> VND before the deadline, using the information below.</p>",
  "<p>{qr}</p>",
  "<p>If you have already paid, please submit your payment proof or ignore this e-mail while we check it.</p>");

export const RESULT_PASS_BODY = [
  header,
  block("m-sec",
    "<h4><strong>Dear {name},</strong></h4>",
    intro,
    "<p>First and foremost, thank you for choosing to be part of ILEAD 2027. We truly appreciate the time and effort you have put into your application, and we are grateful for your interest in joining us on this journey.</p>",
    "<p>We truly hope that the days ahead will bring you new perspectives, genuine connections, and experiences that stay with you long after the conference comes to an end. And we are so happy to take this next step with you!</p>",
    "<p>Without further ado, we are pleased to announce the official result of your ILEAD 2027 application:</p>"),
  block("m-mid",
    '<p class="m-center m-big"><strong>✨ CONGRATULATIONS ✨</strong><br><strong>YOU HAVE PASSED THE APPLICATION ROUND</strong></p>'),
  block("m-sec",
    "<p>To help you better prepare for ILEAD 2027, here is an overview of the delegate fee, what it covers, and what you can expect throughout your five-day experience with us.</p>",
    "<p><strong><em>Early Bird fee:</em></strong></p>",
    "<ul>",
    "<li><strong>For North Region</strong>: <span>{fee_north}</span></li>",
    "<li><strong>For Other Region</strong>: <span>{fee_south}</span></li>",
    "</ul>",
    "<p><strong>What's included in your Delegate Fee:</strong></p>",
    "<ul>",
    "<li><span>A T-shirt of ILEAD 2027 &amp; Delegate Welcome Kit</span></li>",
    "<li><span>Meals &amp; Accommodation for 5 days and 4 nights during the conference on-site (lunch &amp; dinner for day 1, full 3 meals per day from day 2 to day 4, and breakfast &amp; lunch for day 5)</span></li>",
    "<li><span>Transportation from Hanoi to the venue (Day 1) and from the venue back to Hanoi (Day 5)</span></li>",
    "<li><span>New friends and unforgettable memories</span></li>",
    "</ul>",
    "<p><strong>What's not included in your Delegate Fee:</strong></p>",
    "<ul>",
    "<li><span>Other personal services at the venue</span></li>",
    "<li><span>Other damages in your room or at the venue</span></li>",
    "</ul>"),
  block("m-btn", '<p><a href="{fee_policy_url}">🔥 CALL-TO-ACTIONS 🔥</a></p>'),
  block("m-sec",
    "<p>To be officially recognized as an Official Delegate, please complete the payment of the participation fee for ILEAD 2027 as follows:</p>",
    "<ul>",
    '<li><span>Carefully review the ILEAD 2027 Fee Policy:</span> <strong><a href="{fee_policy_url}">HERE</a></strong></li>',
    "<li><span>Complete the payment and submit the required payment proof </span><strong><em>before 23h59’ {due_date_dmy}</em></strong><strong>.</strong></li>",
    "</ul>",
    '<p class="m-center"><strong><em>BANK ACCOUNT INFORMATION</em></strong></p>'),
  [
    '<table class="m-cols"><tbody><tr>',
    '<td class="m-col">',
    "<p>{qr_image}</p>",
    "</td>",
    '<td class="m-col">',
    "<p><br></p>",
    "<p><strong>Bank Name</strong>: <span>{bank_name}</span></p>",
    "<p><strong>Account Number</strong>: <span>{account}</span></p>",
    "<p><strong>Account Name</strong>: <span>{holder}</span></p>",
    "<p><strong>Transfer content:</strong> <span>{memo}</span></p>",
    "<p><strong>For example:</strong> <span>ILEAD 2027 Early Bird Pham Quynh Chi Hanoi oGV</span></p>",
    "<p><br></p>",
    "<p><em>*<span>Delegates</span> <strong>MUST</strong> <span>write the transaction content in the exact format above</span>.</em></p>",
    "</td>",
    "</tr></tbody></table>"
  ].join("\n"),
  block("m-sec",
    '<p class="m-center"><strong><em>CRITICAL NOTICE</em></strong></p>',
    "<p><span><em>For delegates who submit the fee after the deadline, the late payment fine will be </em></span><strong><em>{late_fine}/delegate</em></strong><span><em> for the delegation fee.</em></span></p>",
    '<p><em><span>If the deadline of the late payment fee is not met, your LC/OE has to submit 100% of your late payment fine to the MC’s bank account. You may check the policy</span> <strong><a href="{fee_policy_url}">HERE</a></strong>.</em></p>'),
  "<hr>",
  block("m-sec",
    "<p>Once again, congratulations on making it through this round! We are truly happy to have you one step closer to being part of ILEAD 2027. </p>",
    "<p>We sincerely hope that your time with us will be filled with wonderful experiences, meaningful connections, and beautiful memories that you will get to take home with us. Wishing you all the very best for the next steps!</p>",
    `<p>If you have any concerns, ${contact} <strong><a href="{contact_url}"><em>HERE</em></a></strong><strong>.</strong></p>`,
    "<p>Can't wait to welcome you home at ILEAD 2027!</p>",
    "<p><strong><em>AIESECly yours.</em></strong></p>"),
  signature
].join("\n");

export const RESULT_FAIL_BODY = [
  header,
  block("m-sec",
    "<h4><strong>Dear {name},</strong></h4>",
    intro,
    "<p>First and foremost, thank you for choosing to be part of ILEAD 2027. Regardless of the outcome, we truly appreciate the time and effort you have put into your application. We know that applying for an opportunity also means putting yourself out there, and we are genuinely grateful that you considered spending part of your journey with us. Sparing some moments to send you the biggest SO PROUD OF YOU for this courageous decision!</p>",
    "<p>After carefully reviewing all registrations, we are sorry to inform you that:</p>"),
  block("m-mid", "<p class=\"m-center m-big\"><strong>UNFORTUNATELY, YOUR EARLY BIRD SPOT HASN'T BEEN SECURED THIS TIME.</strong></p>"),
  block("m-sec",
    "<p>We understand that this might not be the news you were hoping for. However, we hope this will not discourage you from being part of ILEAD 2027! </p>",
    "<p>We will be opening the next registration rounds soon, and there will be more opportunities for you to join us. If ILEAD 2027 is still something you would love to be part of, we sincerely hope you will give it another try.</p>",
    "<p>In the meantime, keep an eye on our official communication channels for the upcoming <strong>Round 1</strong> and <strong>Round 2</strong> registration announcements and important updates. We would love to have you with us!</p>"),
  "<hr>",
  block("m-sec",
    '<p class="m-tight">Thank you once again for applying to become a part of ILEAD 2027. Whether you join us in this round or a later one, we sincerely hope to have the chance to welcome you and make you feel at home with us.</p>',
    `<p class="m-tight">If you have any questions or concerns regarding your application result or upcoming registration rounds, ${contact} <strong><em><a href="{contact_url}">HERE</a></em></strong><strong>.</strong></p>`,
    '<p class="m-tight">Hope to see you soon!</p>',
    '<p class="m-tight"><em><strong>AIESECly yours.</strong></em></p>'),
  signature
].join("\n");

/* ---------- send-time look ---------- */

const BLUE = "#104a7a";
const TABLE = "border-collapse:collapse;width:100%";
const TAGS = {
  p: "margin:0 0 10px;color:#000000",
  h2: "margin:0 0 10px;font-size:24px;line-height:1.2",
  h3: "margin:0 0 10px;font-size:22px;line-height:1.2",
  h4: "margin:0 0 10px;font-size:20px;line-height:1.2;font-weight:normal",
  ul: "margin:0 0 10px;padding:0 0 0 40px",
  ol: "margin:0 0 10px;padding:0 0 0 40px",
  span: "color:#000000",
  strong: `color:${BLUE}`,
  b: `color:${BLUE}`,
  a: `color:${BLUE};text-decoration:none`,
  hr: "border:0;border-top:1px solid #b2b2b2;margin:15px",
  img: "max-width:100%;height:auto;border:0",
  table: TABLE,
  td: "border:1px solid #cccccc;padding:5px;vertical-align:top"
};
/* Layout blocks: style of the table and of its cells. */
const BLOCKS = {
  "m-sec": "padding:20px 30px 0",
  "m-mid": "padding:15px",
  "m-btn": "padding:10px 30px 30px",
  "m-cols": "padding:15px;width:50%",
  "m-signature": "padding:0"
};
/* A paragraph with one of these classes replaces the listed defaults. */
const CLASSES = {
  "m-header": "margin:0;padding:7px;line-height:0",
  "m-center": "text-align:center",
  "m-big": "font-size:20px",
  "m-tight": "line-height:1.2",
  "m-banner": "display:block;width:100%",
  "m-signame": "margin:0 0 6px;font-family:Lato,Arial,sans-serif;font-size:18px;color:#3366ff",
  "m-sig": "margin:0;font-family:Lato,Arial,sans-serif;font-size:11px;line-height:1.73;color:#666666"
};
const BUTTON_CELL = `padding:12px 18px;text-align:center;background-color:${BLUE};background-image:linear-gradient(${BLUE} 0%,${BLUE} 85%,#092944 100%);border-radius:12px`;
const BUTTON_LINK = "color:#ffffff;font-size:16px;font-weight:bold;text-decoration:none";

/* Adds the inline styles to sanitised (well formed) body HTML. */
export function styleResultBody(html) {
  const tables = [], paras = [];
  let items = 0, links = 0, bold = 0;
  return html.replace(/<(\/?)(table|td|p|h2|h3|h4|ul|ol|li|span|strong|b|a|hr|img)\b([^>]*)>/g, (all, closing, tag, attrs) => {
    if (closing) {
      if (tag === "table") { const t = tables.pop(); if (t === "m-btn") return "</table></td></tr></table>"; }
      if (tag === "p") paras.pop();
      if (tag === "li") items--;
      if (tag === "a") links--;
      if (tag === "strong" || tag === "b") bold--;
      return all;
    }
    const classes = (/ class="([^"]*)"/.exec(attrs)?.[1] || "").split(" ").filter(Boolean);
    const layout = tables[tables.length - 1] || "";
    const signatureText = layout === "m-signature" || paras.includes("m-sig") || paras.includes("m-signame");
    let style = TAGS[tag] || "";
    if (tag === "li") items++;
    /* The black of a span must not repaint a link or bold text around it (Google Docs wraps both in spans). */
    if (tag === "span" && (links > 0 || bold > 0)) style = "";
    if (tag === "a") links++;
    if (tag === "strong" || tag === "b") bold++;
    if (tag === "table") {
      const name = classes.find((c) => BLOCKS[c]) || "";
      tables.push(name);
      const open = (s, extra = "") => `<table role="presentation" cellpadding="0" cellspacing="0"${extra} style="${s}"${attrs}>`;
      if (name === "m-btn") return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:10px 30px 30px">${open("border-collapse:separate", ' align="center"')}`;
      return name ? open(TABLE, ' width="100%"') : `<table style="${TABLE}"${attrs}>`;
    }
    if (tag === "td") {
      if (layout === "m-btn") style = BUTTON_CELL;
      else if (layout) style = `${BLOCKS[layout]};vertical-align:top`;
    }
    if (tag === "p") {
      if (items > 0 || layout === "m-btn" || tables.length && !layout) style = "margin:0;color:#000000";
      paras.push(classes[0] || "");
      if (layout === "m-signature" && !classes.length) style = "margin:0 0 10px;color:#222222";
    }
    if (tag === "a" && layout === "m-btn") style = BUTTON_LINK;
    else if (tag === "a" && signatureText) style = "color:#1155cc";
    if ((tag === "strong" || tag === "b" || tag === "span") && signatureText) style = "";
    const extra = classes.map((c) => CLASSES[c]).filter(Boolean).join(";");
    const full = [style, extra].filter(Boolean).join(";");
    return full ? `<${tag}${attrs} style="${full}">` : all;
  });
}

/* The frame of the originals: white page, 600px box with a thick blue border, signature outside the box. */
export function resultFrame(bodyHtml, title, key) {
  const at = bodyHtml.search(/<table [^>]*class="m-signature"/);
  const inside = at === -1 ? bodyHtml : bodyHtml.slice(0, at);
  const outside = at === -1 ? "" : bodyHtml.slice(at);
  const fail = key === "result_fail";
  const align = fail ? "center" : "left";
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>@media (max-width:520px){.m-col{display:block!important;width:auto!important}}</style></head>
<body style="margin:0;padding:8px;background:#ffffff;font-family:Arial,'Helvetica Neue',Helvetica,sans-serif;font-size:14px;color:${BLUE}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="${align}">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" bgcolor="#ffffff" style="width:100%;max-width:624px;border:12px solid ${BLUE};border-collapse:separate;text-align:left">
<tr><td style="line-height:${fail ? "1.5" : "1.2"};color:${BLUE};word-break:break-word">${inside}</td></tr>
</table></td></tr></table>
<div style="font-size:13px;line-height:normal;color:#222222;padding-top:14px">${outside}</div></body></html>`;
}
