/* E-mail templates the OC can edit: a fixed branded frame (this file) around a body the OC pastes from Google Docs.
   Body HTML is cleaned to a short allow-list before it is stored and again before it is sent. Placeholders: {name} {code} {amount} {memo} {qr}. */

export const TEMPLATE_KEYS = ["payment_request", "result_pass", "result_fail"];
export const PLACEHOLDERS = ["name", "code", "amount", "memo", "qr", "bank", "account", "holder", "due_date", "late_fine", "result_badge", "fee_card", "cta_banner", "fee_policy_here", "critical_notice", "signature"];
const MAX_BODY = 1_500_000; // characters, images pasted as data: URLs included
const MAX_SUBJECT = 150;

export const DEFAULTS = {
  payment_request: {
    subject: "ILEAD 2027: your registration {code} is approved, please pay",
    body_html: [
      "<p>Hi {name},</p>",
      "<p>Thank you for registering for ILEAD 2027. Your registration <strong>{code}</strong> has been approved.</p>",
      "<p>{qr}</p>",
      "<p>You do not need to send us a receipt. Your registration is confirmed as soon as the payment arrives.</p>",
      "<p>See you in Ninh Binh!</p>"
    ].join("\n")
  },
  result_pass: {
    subject: "[AIESEC in Vietnam] ILEAD 2027 | APPLICATION FORM OFFICIAL RESULT ANNOUNCEMENT ({code})",
    body_html: [
      "<h3>Dear {name},</h3>",
      "<p>My name is Quynh Chi, representative from <strong>OC Delegation of ILEAD 2027</strong>.</p>",
      "<p>First and foremost, thank you for choosing to be part of ILEAD 2027. We truly appreciate the time and effort you have put into your application, and we are grateful for your interest in joining us on this journey.</p>",
      "<p>We truly hope that the days ahead will bring you new perspectives, genuine connections, and experiences that stay with you long after the conference comes to an end. And we are so happy to take this next step with you!</p>",
      "<p>Without further ado, we are pleased to announce the official result of your ILEAD 2027 application:</p>",
      "<p>{result_badge}</p>",
      "<p>To help you better prepare for ILEAD 2027, here is an overview of your delegate fee, what it covers, and what you can expect throughout your five-day experience with us.</p>",
      "<p>{fee_card}</p>",
      "<p><strong>What's included in your Delegate Fee:</strong></p>",
      "<ul>",
      "<li>A T-shirt of ILEAD 2027 &amp; Delegate Welcome Kit</li>",
      "<li>Meals &amp; Accommodation for 5 days and 4 nights during the conference on-site (lunch &amp; dinner for day 1, full 3 meals per day from day 2 to day 4, and breakfast &amp; lunch for day 5)</li>",
      "<li>Transportation from Hanoi to the venue (Day 1) and from the venue back to Hanoi (Day 5)</li>",
      "<li>New friends and unforgettable memories</li>",
      "</ul>",
      "<p><strong>What's not included in your Delegate Fee:</strong></p>",
      "<ul>",
      "<li>Other personal services at the venue</li>",
      "<li>Other damages in your room or at the venue</li>",
      "</ul>",
      "<p>{cta_banner}</p>",
      "<p>To be officially recognized as an Official Delegate, please complete the payment of the participation fee for ILEAD 2027 as follows:</p>",
      "<ul>",
      "<li>Carefully review the ILEAD 2027 Fee Policy: {fee_policy_here}</li>",
      "<li>Complete your bank transfer before <strong>23:59 on {due_date}</strong> using the exact transfer content below. You do not need to upload a receipt: our team reconciles directly with the bank statement.</li>",
      "</ul>",
      "<p>{qr}</p>",
      "<p>{critical_notice}</p>",
      "<p>Once again, congratulations on making it through this round! We are truly happy to have you one step closer to being part of ILEAD 2027. We sincerely hope that your time with us will be filled with wonderful experiences, meaningful connections, and beautiful memories that you will get to take home with us.</p>",
      "<p>Wishing you all the very best for the next steps! If you have any concerns, please contact your LC/OE's OCP OCIP or our OC Delegate team.</p>",
      "<p>Can't wait to welcome you home at ILEAD 2027!</p>",
      "<p><em>AIESECly yours,</em></p>",
      "<p>{signature}</p>"
    ].join("\n")
  },
  result_fail: {
    subject: "[AIESEC in Vietnam] ILEAD 2027 | APPLICATION FORM OFFICIAL RESULT ANNOUNCEMENT ({code})",
    body_html: [
      "<h3>Dear {name},</h3>",
      "<p>My name is Quynh Chi, representative from <strong>OC Delegation of ILEAD 2027</strong>.</p>",
      "<p>First and foremost, thank you for choosing to be part of ILEAD 2027. Regardless of the outcome, we truly appreciate the time and effort you have put into your application. We know that applying for an opportunity also means putting yourself out there, and we are genuinely grateful that you considered spending part of your journey with us. Sparing some moments to send you the biggest SO PROUD OF YOU for this courageous decision!</p>",
      "<p>After carefully reviewing all applications, we are sorry to inform you that:</p>",
      "<p>{result_badge}</p>",
      "<p>We understand that this might not be the news you were hoping for, and it is completely okay to feel disappointed. However, we hope you will not let this result discourage you from being part of ILEAD 2027, since this is not necessarily the end of your ILEAD journey just yet!</p>",
      "<p>We will be opening the next registration rounds soon, and there will be more opportunities for you to join us. If ILEAD 2027 is still something you would love to be part of, we sincerely hope you will give it another try.</p>",
      "<p>In the meantime, keep an eye on our official communication channels for the upcoming registration announcements and important updates. We would love to have you with us!</p>",
      "<p>Thank you once again for applying to become a part of ILEAD 2027. Whether you join us in this round or a later one, we sincerely hope to have the chance to welcome you and make you feel at home with us.</p>",
      "<p>If you have any questions or concerns regarding your application result or upcoming registration rounds, please contact your LC/OE's OCP OCIP or our OC Delegate team.</p>",
      "<p>Hope to see you soon!</p>",
      "<p><em>AIESECly yours,</em></p>",
      "<p>{signature}</p>"
    ].join("\n")
  }
};

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[c]);

const VOID = new Set(["br", "img"]);
const ALLOWED = new Set(["p", "br", "strong", "b", "em", "i", "u", "a", "ul", "ol", "li", "h2", "h3", "img", "div", "span"]);
const DROP_WITH_CONTENT = new Set(["script", "style", "iframe", "object", "embed", "form", "head", "title", "svg", "math", "template"]);

function attr(tag, name) {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag);
  return m ? (m[1] ?? m[2] ?? m[3] ?? "") : "";
}
const unesc = (v) => String(v).replace(/&amp;/g, "&").replace(/&quot;/g, "\"").replace(/&#39;/g, "'");
const safeHref = (v) => { const u = unesc(v).trim(); return /^(https:\/\/|mailto:)[^\s"'<>]+$/i.test(u) ? u : ""; };
const safeSrc = (v) => {
  const u = unesc(v).trim().replace(/\s+/g, "");
  return /^https:\/\/[^\s"'<>]+$/i.test(u) || /^data:image\/(png|jpeg|gif);base64,[A-Za-z0-9+/=]+$/i.test(u) ? u : "";
};
const num = (v) => { const n = Number(String(v).replace(/[^\d]/g, "")); return Number.isFinite(n) && n > 0 && n <= 2000 ? n : 0; };

/* Cleans pasted HTML down to: p br strong b em i u a ul ol li h2 h3 img div span. Only href (https, mailto), src (https or an inline
   png/jpeg/gif), alt and numeric width survive. Everything else, event handlers and styles included, is dropped. */
export function sanitizeHtml(input) {
  let s = String(input ?? "").replace(/<!--[\s\S]*?-->/g, "");
  for (const t of DROP_WITH_CONTENT) s = s.replace(new RegExp(`<${t}\\b[\\s\\S]*?</${t}\\s*>`, "gi"), "");
  const open = [];
  let out = "";
  const re = /<\s*(\/?)\s*([a-zA-Z][a-zA-Z0-9]*)([^>]*)>|([^<]+)|</g;
  let m;
  while ((m = re.exec(s))) {
    if (m[4] !== undefined) { out += m[4].replace(/&(?!(?:amp|lt|gt|quot|#39|nbsp);)/g, "&amp;").replace(/>/g, "&gt;"); continue; }
    if (m[2] === undefined) { out += "&lt;"; continue; }
    const closing = m[1] === "/", name = m[2].toLowerCase(), raw = m[3] || "";
    if (!ALLOWED.has(name)) continue;
    if (closing) {
      const i = open.lastIndexOf(name);
      if (i === -1) continue;
      while (open.length > i) out += `</${open.pop()}>`;
      continue;
    }
    if (name === "a") {
      const href = safeHref(attr(raw, "href"));
      out += href ? `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">` : "<a>";
      open.push("a");
    } else if (name === "img") {
      const src = safeSrc(attr(raw, "src"));
      if (!src) continue;
      const w = num(attr(raw, "width"));
      out += `<img src="${esc(src)}" alt="${esc(unesc(attr(raw, "alt")).slice(0, 120))}"${w ? ` width="${w}"` : ""}>`;
    } else if (VOID.has(name)) {
      out += `<${name}>`;
    } else {
      out += `<${name}>`;
      open.push(name);
    }
  }
  while (open.length) out += `</${open.pop()}>`;
  return out;
}

export function htmlToText(html) {
  return String(html ?? "")
    .replace(/<br\s*\/?>/gi, "\n").replace(/<\/td>/gi, ": ").replace(/<\/(p|div|h2|h3|li|ul|ol|tr)>/gi, "\n").replace(/<li>/gi, "- ")
    .replace(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, h, t) => `${t.replace(/<[^>]+>/g, "")} (${unesc(h)})`)
    .replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&#39;/g, "'").replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n").trim();
}

export function formatVnd(n) {
  return `${Number(n).toLocaleString("en-US")} VND`;
}

/* Fills placeholders (values escaped), turns inline data: images into cid attachments, wraps everything in the brand frame.
   Returns { subject, html, text, images:[{cid,type,data}] }. qrGifBuffer may be null: {qr} then becomes the plain transfer note. */
export function renderMail({ subject, body_html }, vars, { qr = null, siteUrl = "", templateKey = "" } = {}) {
  const v = {
    name: esc(vars.name),
    code: esc(vars.code),
    amount: esc(vars.amount),
    memo: esc(vars.memo),
    bank: esc(vars.bank),
    account: esc(vars.account),
    holder: esc(vars.holder),
    due_date: esc(vars.due_date || ""),
    late_fine: esc(vars.late_fine || "")
  };
  const images = [];
  let body = sanitizeHtml(body_html).replace(/\{(name|code|amount|memo|bank|account|holder|due_date|late_fine)\}/g, (_m, k) => v[k]);
  const isFail = vars.result === "fail" || templateKey === "result_fail";
  const rawFeeUrl = String(vars.fee_policy_url || (siteUrl ? `${siteUrl.replace(/\/+$/, "")}/fees` : "")).trim();
  const feePolicyUrl = /^(https?:\/\/)[^\s"'<>]+$/i.test(rawFeeUrl) ? rawFeeUrl : "";
  const policyHere = feePolicyUrl
    ? `<a href="${esc(feePolicyUrl)}" target="_blank" rel="noopener noreferrer" style="color:#123f65;font-weight:bold;text-decoration:underline">HERE</a>`
    : "<strong>HERE</strong>";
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
  body = body.replace(/\{qr\}/g, () => {
    if (qr && !images.some((image) => image.cid === "qr")) images.push({ cid: "qr", type: "image/gif", data: qr });
    const row = (label, value) => `<tr><td style="padding:4px 6px 4px 0;color:#123f65;font-weight:bold;font-size:13.5px;vertical-align:top;white-space:nowrap">${label}:</td><td style="padding:4px 0;color:#081f33;font-size:13.5px;vertical-align:top">${value}</td></tr>`;
    const details = `<table role="presentation" cellpadding="0" cellspacing="0">${row("Bank Name", v.bank || "—")}${row("Account Number", v.account || "—")}${v.holder ? row("Account Name", v.holder) : ""}${row("Amount", `<strong>${v.amount}</strong>`)}${row("Transfer content", `<strong style="font-family:monospace">${v.memo}</strong>`)}${v.due_date ? row("Deadline", `23:59, ${v.due_date}`) : ""}</table><p style="margin:10px 0 0;font-size:12.5px;font-style:italic;color:#52565e">*Delegates <strong>MUST</strong> write the transfer content in the exact format above.</p>`;
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:12px 0;border:1px solid #cdd8e3;border-radius:8px;background:#ffffff"><tr><td style="padding:16px"><div align="center" style="font-size:13px;font-weight:bold;font-style:italic;letter-spacing:0.6px;color:#123f65;text-transform:uppercase;margin-bottom:12px">BANK ACCOUNT INFORMATION</div><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${qr ? '<td width="210" valign="top" style="padding:0 16px 8px 0"><img src="cid:qr" alt="Payment QR code" width="195" style="display:block;width:195px;max-width:100%;height:auto;border:1px solid #e1e8f0;border-radius:6px"></td>' : ""}<td valign="top">${details}</td></tr></table></td></tr></table>`;
  });
  let n = 0;
  body = body.replace(/<img src="data:image\/(png|jpeg|gif);base64,([A-Za-z0-9+/=]+)"/g, (_m, kind, data) => {
    const cid = `pic${++n}`;
    images.push({ cid, type: `image/${kind}`, data: Buffer.from(data, "base64") });
    return `<img src="cid:${cid}"`;
  });
  const subj = String(subject || "").replace(/\{(name|code|amount|memo)\}/g, (_m, k) => String(vars[k] ?? "")).replace(/[\r\n]+/g, " ").slice(0, MAX_SUBJECT);
  const html = frame(body, esc(subj), siteUrl);
  return { subject: subj, html, text: htmlToText(body), images };
}

/* The fixed brand frame: ocean header, ivory page, gold rule. Tables and inline styles because mail clients ignore most CSS. */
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
