/* The two Early Bird result mails: default bodies rebuilt from the OC's originals, and the look they get at send time.
   The body keeps only semantic tags plus the "m-" classes below; every colour, size and spacing is added here, so text pasted
   from Google Docs takes the same look as the built-in text. This repository is public: fees, links, bank details and the
   OC phone number are placeholders filled from the private config and the environment. */
import fs from "node:fs";

const asset = (name, type) => `data:image/${type};base64,${fs.readFileSync(new URL(`./mail_assets/${name}`, import.meta.url)).toString("base64")}`;
const HEADER = asset("result-header.jpg", "jpeg");
const LOGO = asset("sig-logo.png", "png");
const PARTNERS = asset("sig-partners.gif", "gif");

/* Attachment names keyed by the exact data-URI content of each bundled asset (never guessed by position). */
export const INLINE_ASSET_NAMES = new Map([
  [HEADER, "PAVE THE WAY.jpg"],
  [LOGO, "AIESEC.png"],
  [PARTNERS, "Our National Partners.gif"]
]);

export const RESULT_SUBJECT = "[AIESEC in Vietnam] ILEAD 2027 || {round_name} APPLICATION FORM OFFICIAL RESULT ANNOUNCEMENT";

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

/* The sender line is dropped at send time when no representative name is configured (PRIVATE.vn.ocRepresentative). */
const intro = "<p>My name is <b>{oc_representative}</b>, representative from OC Delegation of ILEAD 2027.</p>";
const greeting = "<p>Warmest greetings from <strong>OC Delegation of ILEAD 2027</strong>!</p>";
const contact = "please contact your LC/OE’s OCP OCIP or our OC Delegate at";

/* Stage mails with no OC original: the same frame, header and signature, with short text the OC can rewrite. */
const stageBody = (...lines) => [header, block("m-sec", "<h4><strong>Dear {name},</strong></h4>", ...lines, "<p><strong><em>AIESECly yours.</em></strong></p>"), signature].join("\n");

export const PAID_SUBJECT = "[AIESEC in Vietnam] ILEAD 2027 || OFFICIAL DELEGATES ANNOUNCEMENT";
/* The official delegate announcement: payment received, the delegates group, the departure plan and the LC/OE's OCIP team. */
export const PAID_BODY = () => [
  header,
  block("m-sec",
    "<h4><strong>Dear {name},</strong></h4>",
    "<p>We're writing to confirm that your payment for your ILEAD 2027 registration has been <strong>successfully</strong> received.</p>",
    "<p>We're really glad to have you joining us! Whether you have been looking forward to this for a while or are just beginning to picture what these upcoming {stay_days} days might look like, we're excited to have you be part of it.</p>",
    "<p>We hope you're just as excited as we are for what's coming. There are still so many things waiting for us in the days ahead, and we can't wait for you to meet the people, experience the moments, and be part of everything we've been preparing for.</p>",
    "<p>With your registration confirmed and participation fee successfully received, we're excited to officially welcome you as:</p>"),
  block("m-mid", '<p class="m-center m-big"><strong>✨ AN OFFICIAL DELEGATE OF ILEAD 2027 ✨</strong></p>'),
  block("m-sec",
    "<p>To ensure you are well-prepared for what comes next, here are a few things we'd like you to take note of:</p>",
    "<p><strong>1. Join the Official Delegate's Group</strong></p>",
    "<p>This is where we'll keep you posted on everything leading up to ILEAD 2027, from important announcements to updates and other things you'll need to know before the conference. Make sure to join the group as soon as you receive this email so you won't miss out on anything important!</p>"),
  block("m-btn", '<p><a href="{group_url}">Official Delegate\'s Group ⛵✨</a></p>'),
  block("m-sec",
    "<p><strong>2. Arrange your departure plan carefully</strong></p>",
    "<p>The conference agenda is expected to end between 5:30 and 6:00 PM on the final day.</p>",
    "<p>To allow sufficient time for your journey from the conference venue to Noi Bai International Airport or the train station in Hanoi, we recommend booking your return flights or train tickets for departures after <strong>11:30 PM on 31 January 2027</strong> to ensure a comfortable journey without rushing.</p>",
    "<p>Should you have any specific travel arrangements or additional transportation needs, a dedicated travel guide, complete with contact details for recommended transport providers, will be shared ahead of the conference to help you plan your journey with ease and make the arrangements best suited to your schedule.</p>",
    "<p><strong>3. Stay connected with your LC/OE's OCIP Team</strong></p>",
    "<p>At ILEAD 2027, we want to make sure you never feel alone throughout this journey. Together with your LC/OE's OCIP team, we are here to ensure you feel well-informed, supported, and fully prepared for the conference ahead.</p>",
    "<p>We've included their contact details below, so if there's anything you're unsure about or simply need a little help with, please feel free to reach out at any time. It is our pleasure to assist you and make your experience as seamless and enjoyable as possible.</p>"),
  "<hr>",
  block("m-sec",
    "<p>As we get closer to <strong>ILEAD 2027</strong>, we hope you feel at ease knowing that everything is being prepared with you in mind. Whether you are joining us from a familiar place or travelling from somewhere new, we want <strong>ILEAD</strong> to be a place where you feel comfortable, included, and genuinely welcomed.</p>",
    `<p>Should you have any questions or concerns regarding your participation, please feel free to reach out to your LC/OE's OCIP Team at <strong><a href="{contact_url}"><em>HERE</em></a></strong><strong>.</strong></p>`,
    "<p>Can't wait to welcome you home at ILEAD 2027!</p>",
    "<p><strong><em>AIESECly yours.</em></strong></p>",
    "<p><br></p>"),
  signature
].join("\n");

export const REMINDER_SUBJECT = "[AIESEC in Vietnam] ILEAD 2027 || Payment reminder for {code}";
export const REMINDER_BODY = () => stageBody(
  "<p>This is a friendly reminder that we have not received the delegate fee for your registration <strong>{code}</strong> yet.</p>",
  "<p>Please complete the payment of <strong>{amount}</strong> before the deadline, using the information below.</p>",
  "<p>{qr}</p>",
  "<p>If you have already paid, please disregard this reminder while we check it.</p>");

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
    "<p><strong><em>{package_name} Delegation Fee:</em></strong></p>",
    "<ul>",
    "{fee_lines}",
    "</ul>",
    "<p><strong>What's included in your Delegate Fee{per_person}:</strong></p>",
    "<ul>",
    "{included_lines}",
    "</ul>",
    "<p><strong>What's not included in your Delegate Fee{per_person}:</strong></p>",
    "<ul>",
    "{not_included_lines}",
    "</ul>"),
  block("m-btn", '<p><a href="{fee_policy_url}">🔥 CALL-TO-ACTIONS 🔥</a></p>'),
  block("m-sec",
    "<p>To be officially recognized as an Official Delegate, please complete the payment of the participation fee for ILEAD 2027 as follows:</p>",
    "<ul>",
    '<li><span>Carefully review the ILEAD 2027 Fee Policy:</span> <strong><a href="{fee_policy_url}">HERE</a></strong></li>',
    "{due_line}",
    "{proof_bullet}",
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
    "{bank_extra}",
    "<p><strong>Transfer content:</strong> <span>{transfer_format}</span></p>",
    "<p><br></p>",
    "<p><em>*<span>Delegates</span> <strong>MUST</strong> <span>write the transaction content in the exact format above</span>.</em></p>",
    "</td>",
    "</tr></tbody></table>"
  ].join("\n"),
  block("m-sec",
    '<p class="m-center"><strong><em>CRITICAL NOTICE</em></strong></p>',
    "<ol>",
    "{late_fine_notice}",
    "<li><span><em>The final session of the conference agenda is expected to end around 5:30 - 6:00 PM on 31 January 2027. Therefore, we highly recommend booking your return flights or train tickets for departures after </em></span><strong><em>11:30 PM on 31 January 2027</em></strong><span><em> to allow sufficient travel time and ensure a comfortable journey.</em></span></li>",
    "{newbie_notice}",
    "</ol>"),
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
    greeting,
    "<p>First and foremost, thank you for choosing to be part of ILEAD 2027. Regardless of the outcome, we truly appreciate the time and effort you have put into your application.</p>",
    "<p>We know that applying for an opportunity also means putting yourself out there, and we are genuinely grateful that you considered spending part of your journey with us. Sparing some moments to send you the biggest <strong>SO PROUD OF YOU</strong> for this courageous decision!</p>",
    "<p>After carefully reviewing all applications, we are sorry to inform you that:</p>"),
  block("m-mid", '<p class="m-center m-big"><strong>UNFORTUNATELY,<br>YOUR SPOT HASN\'T BEEN SECURED THIS TIME.</strong></p>'),
  block("m-sec",
    "<p>We understand that this might not be the news you were hoping for. However, we hope this will not discourage you from being part of ILEAD 2027! </p>",
    "<p>There are still more opportunities ahead, with <strong>upcoming registration rounds</strong> giving you another chance to join us. If ILEAD 2027 is still something you would love to be part of, we encourage you to visit our website to explore the available registration opportunities and find your next chance to apply.</p>",
    "<p>To help you better prepare for your next application, we would also like to share a few tips for your consideration:</p>",
    "<ul>",
    "<li><strong>Explain your motivation in detail:</strong> <span>Explain why you want to join ILEAD 2027 and how it relates to your personal interests and goals, rather than relying on generic statements.</span></li>",
    "<li><strong>Set specific expectations:</strong> <span>Clearly state what you hope to gain from ILEAD 2027 and what you wish to achieve through this experience.</span></li>",
    "<li><strong>Be authentic:</strong> <span>Support your answers with relevant personal experiences and make sure your answers genuinely reflect your own thoughts.</span></li>",
    "</ul>",
    "<p>We hope these suggestions will be helpful as you prepare for your next application. In the meantime, please keep an eye on our official communication channels for the latest announcements and updates:</p>"),
  block("m-btn", '<p><a href="{register_url}">EXPLORE REGISTRATION OPPORTUNITIES HERE✨</a></p>'),
  "<hr>",
  block("m-sec",
    "<p>Thank you once again for your interest in ILEAD 2027. If you decide to submit your application again, we hope the suggestions shared above will help you express yourself more clearly and confidently. Most importantly, remember that your aspirations are worth pursuing, and never hesitate to take another step towards an experience you truly wish to be part of. We would be delighted to welcome you home to ILEAD 2027!</p>",
    `<p>If you have any questions or concerns regarding your application result or upcoming registration rounds, ${contact} <strong><a href="{contact_url}"><em>HERE</em></a></strong><strong>.</strong></p>`,
    "<p>Hope to see you soon!</p>",
    "<p><strong><em>AIESECly yours.</em></strong></p>"),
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
  li: "color:#000000;font-size:inherit;line-height:inherit",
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
  /* A numbered list is sent as plain paragraphs "(1) ...", flush left like the text below (the reference mail). */
  html = html.replace(/<ol\b[^>]*>([\s\S]*?)<\/ol>/g, (all, inner) => {
    let n = 0;
    return inner.replace(/<li\b[^>]*>([\s\S]*?)<\/li>/g, (item, text) => `<p>(${++n}) ${text}</p>`);
  });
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
