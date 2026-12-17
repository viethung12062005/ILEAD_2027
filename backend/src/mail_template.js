/* E-mail templates the OC can edit: a fixed branded frame (this file) around a body the OC pastes from Google Docs.
   Body HTML is cleaned to a short allow-list before it is stored and again before it is sent. Placeholders: {name} {code} {amount} {memo} {qr}. */

export const TEMPLATE_KEYS = ["payment_request", "result_pass", "result_fail"];
export const PLACEHOLDERS = ["name", "code", "amount", "memo", "qr", "bank", "account", "holder", "due_date", "result_badge", "fee_card", "critical_notice", "signature"];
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
    subject: "ILEAD 2027: congratulations — your registration {code} passed",
    body_html: [
      "<p>{result_badge}</p>",
      "<p>Hi {name},</p>",
      "<p>Congratulations! Your application for ILEAD 2027 (registration <strong>{code}</strong>) has passed our review.</p>",
      "<p>{fee_card}</p>",
      "<p>{qr}</p>",
      "<p>{critical_notice}</p>",
      "<p>{signature}</p>"
    ].join("\n")
  },
  result_fail: {
    subject: "ILEAD 2027: update on your registration {code}",
    body_html: [
      "<p>{result_badge}</p>",
      "<p>Hi {name},</p>",
      "<p>Thank you very much for taking the time to apply for ILEAD 2027 (registration <strong>{code}</strong>).</p>",
      "<p>We are sorry to share that we are unable to offer you a place in this round. We warmly encourage you to apply again in a future round.</p>",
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
  body = body.replace(/\{result_badge\}/g, () =>
    isFail
      ? `<span style="display:inline-block;padding:6px 12px;border-radius:999px;background:#e6ebf0;color:#123f65;font-size:12px;font-weight:bold;letter-spacing:0.5px;text-transform:uppercase">Application update</span>`
      : `<span style="display:inline-block;padding:6px 12px;border-radius:999px;background:#e3f6ec;color:#0a6b3d;font-size:12px;font-weight:bold;letter-spacing:0.5px;text-transform:uppercase">Application passed</span>`
  );
  body = body.replace(/\{fee_card\}/g, () => {
    const row = (label, value) => `<tr><td style="padding:4px 8px;color:#52565e">${label}</td><td style="padding:4px 8px;color:#081f33;font-weight:bold">${value}</td></tr>`;
    return `<table role="presentation" cellpadding="0" cellspacing="0" style="border:1px solid #b5c1ca;border-radius:8px;background:#f9fbfc;width:100%"><tr><td style="padding:12px"><table role="presentation" cellpadding="0" cellspacing="0">${row("Registration code", v.code)}${row("Amount to pay", v.amount)}${row("Transfer content", `<span style="font-family:monospace">${v.memo}</span>`)}${v.due_date ? row("Payment due", v.due_date) : ""}</table></td></tr></table>`;
  });
  body = body.replace(/\{critical_notice\}/g, () =>
    `<table role="presentation" cellpadding="0" cellspacing="0" style="border-left:4px solid #f2b544;background:#fff8eb;width:100%"><tr><td style="padding:12px 14px;color:#081f33;font-size:14px"><strong>Important:</strong> Keep the transfer content <strong style="font-family:monospace">${v.memo}</strong> exactly as shown${v.due_date ? ` and complete payment by <strong>${v.due_date}</strong>` : ""}.${v.late_fine ? ` Late payments incur a fine of <strong>${v.late_fine}</strong>.` : ""} You do not need to upload a receipt: the OC team reconciles directly with the bank statement.</td></tr></table>`
  );
  body = body.replace(/\{signature\}/g, () =>
    `Warm regards,<br><strong>ILEAD 2027 Organising Committee</strong><br>AIESEC in Vietnam`
  );
  body = body.replace(/\{qr\}/g, () => {
    if (qr && !images.some((image) => image.cid === "qr")) images.push({ cid: "qr", type: "image/gif", data: qr });
    const row = (label, value) => `<tr><td style="padding:4px;color:#081f33">${label}</td><td style="padding:4px;color:#081f33">${value}</td></tr>`;
    return `<table role="presentation" cellpadding="0" cellspacing="0" style="border:1px solid #b5c1ca;border-radius:8px;background:#ffffff;color:#081f33"><tr><td style="padding:16px;color:#081f33"><strong>Scan to pay</strong>${qr ? '<table role="presentation" cellpadding="0" cellspacing="0" style="background:#ffffff"><tr><td style="padding:16px;background:#ffffff"><img src="cid:qr" alt="Payment QR code" width="220" style="display:block;width:220px;max-width:100%;height:auto;border:0"></td></tr></table>' : ""}<table role="presentation" cellpadding="0" cellspacing="0">${row("Bank", v.bank)}${row("Account number", v.account)}${v.holder ? row("Account holder", v.holder) : ""}${row("Amount (VND)", v.amount)}${row("Transfer content", `<strong style="font-family:monospace">${v.memo}</strong><br>Keep this content exactly`)}${v.due_date ? row("Payment due", v.due_date) : ""}</table></td></tr></table>`;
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
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:10px;overflow:hidden">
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
