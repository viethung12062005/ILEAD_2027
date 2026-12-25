/* Mailer: Resend HTTP API in production (zero dependencies), optional outbox file (MAIL_OUTBOX_FILE) and console log in dev/test. */
import fs from "node:fs/promises";
import nodemailer from "nodemailer";

const MAIL_TIMEOUT_MS = 10000;
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GMAIL_SEND_URL = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";

/* One header value on one line: no CR/LF (header injection); non-ASCII text goes out as an RFC 2047 UTF-8 word. */
function headerValue(s) {
  const v = String(s ?? "").replace(/[\r\n]+/g, " ").trim();
  return /^[\x20-\x7e]*$/.test(v) ? v : `=?UTF-8?B?${Buffer.from(v, "utf8").toString("base64")}?=`;
}

const b64 = (buf) => Buffer.from(buf).toString("base64").replace(/(.{76})/g, "$1\r\n");
const oneLine = (v) => String(v ?? "").replace(/[\r\n]+/g, " ").trim();
const cidOf = (v) => String(v ?? "").replace(/[^A-Za-z0-9._-]/g, "").slice(0, 60) || "img";
const EXT_BY_TYPE = { "image/jpeg": "jpg", "image/png": "png", "image/gif": "gif" };
const imageType = (v) => (/^image\/(png|gif|jpeg)$/.test(v) ? v : "image/png");
function filenameOf(i, type) {
  const raw = String(i?.filename ?? "").replace(/[\r\n"\\/]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
  if (raw) return raw;
  const id = cidOf(i?.cid);
  return /\.[A-Za-z0-9]+$/.test(id) ? id : `${id}.${EXT_BY_TYPE[type] || "png"}`;
}

/* RFC 2822 message, bodies as base64 so any language survives. Plain text only, or (with html) multipart/alternative; inline images
   (cid, type, data) wrap it in multipart/related so the HTML shows them with <img src="cid:...">. */
export function buildRawMessage({ from, to, subject, text, html, images }) {
  const head = [`From: ${oneLine(from)}`, `To: ${oneLine(to)}`, `Subject: ${headerValue(subject)}`, "MIME-Version: 1.0"];
  const textPart = ["Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", b64(Buffer.from(String(text ?? ""), "utf8"))];
  if (html === undefined || html === null || html === "") return [...head, ...textPart].join("\r\n");
  const htmlPart = ["Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: base64", "", b64(Buffer.from(String(html), "utf8"))];
  const stamp = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  const alt = `alt_${stamp}`, rel = `rel_${stamp}`;
  const altBlock = [`Content-Type: multipart/alternative; boundary="${alt}"`, "", `--${alt}`, ...textPart, `--${alt}`, ...htmlPart, `--${alt}--`];
  const imgs = Array.isArray(images) ? images.filter((i) => i && i.data) : [];
  if (!imgs.length) return [...head, ...altBlock].join("\r\n");
  const out = [...head, `Content-Type: multipart/related; boundary="${rel}"`, "", `--${rel}`, ...altBlock];
  for (const i of imgs) {
    const type = imageType(i.type);
    const id = cidOf(i.cid);
    const name = headerValue(filenameOf(i, type));
    out.push(`--${rel}`, `Content-Type: ${type}; name="${name}"`, "Content-Transfer-Encoding: base64", `Content-ID: <${id}>`, `Content-Disposition: inline; filename="${name}"`, "", b64(i.data));
  }
  out.push(`--${rel}--`);
  return out.join("\r\n");
}

/* MAIL_TRANSPORT=smtp: Gmail SMTP (nodemailer) with an App Password. Returns null for the default "resend" transport and when MAIL_DISABLED=true
   (which needs no mail settings). Throws a clear message naming the missing variables, never their values. */
export function mailTransportConfig(env = {}) {
  const choice = String(env.MAIL_TRANSPORT || "resend").trim().toLowerCase();
  if (choice !== "resend" && choice !== "smtp") throw new Error('MAIL_TRANSPORT must be "resend" or "smtp".');
  if (choice !== "smtp" || String(env.MAIL_DISABLED || "").toLowerCase() === "true") return null;
  const host = String(env.SMTP_HOST || "smtp.gmail.com").trim();
  const port = Number(String(env.SMTP_PORT || "465").trim());
  const user = String(env.SMTP_USER || "").trim();
  const pass = String(env.SMTP_PASS || "").replace(/\s+/g, ""); // Google shows App Passwords in groups of four
  const from = String(env.MAIL_FROM || "").trim();
  const missing = [["SMTP_USER", user], ["SMTP_PASS", pass], ["MAIL_FROM", from]].filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) throw new Error(`MAIL_TRANSPORT=smtp needs ${missing.join(", ")} set.`);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("SMTP_PORT must be a port number between 1 and 65535.");
  if (/(^|\.)(gmail|googlemail)\.com$/i.test(host) && addressOf(from).toLowerCase() !== user.toLowerCase()) {
    throw new Error("With Gmail SMTP, MAIL_FROM must be the same address as SMTP_USER.");
  }
  return { host, port, secure: port === 465, auth: { user, pass } };
}

/* The bare address of "Name <addr>" or "addr". */
function addressOf(from) {
  const m = /<([^>]+)>/.exec(String(from ?? ""));
  return (m ? m[1] : String(from ?? "")).trim();
}

/* The SMTP error code only (never the server text, which may echo credentials). */
function smtpErrorCode(err) {
  return String(err?.responseCode || err?.code || "error").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 20) || "error";
}

/* gmail: { clientId, clientSecret, refreshToken } of the shared OC mailbox. Takes precedence over Resend when complete.
   smtp: the mailTransportConfig() result; when set, SMTP is used before Gmail OAuth and Resend. smtpTransport: a nodemailer transport (tests). */
export function createMailer({ file = null, log = false, resendApiKey = "", from = "", fetchImpl = fetch, disabled = false, gmail = null, smtp = null, smtpTransport = null, now = () => Date.now() } = {}) {
  const sent = [];
  const notices = [];
  const useGmail = Boolean(gmail?.clientId && gmail?.clientSecret && gmail?.refreshToken);
  // nodemailer connects only on send, so building the transport here does no network I/O.
  const smtpSender = smtp ? (smtpTransport ?? nodemailer.createTransport({ ...smtp, connectionTimeout: MAIL_TIMEOUT_MS, greetingTimeout: MAIL_TIMEOUT_MS, socketTimeout: MAIL_TIMEOUT_MS })) : null;
  let cached = null; // { token, until }
  async function gmailAccessToken() {
    if (cached && now() < cached.until - 60000) return cached.token;
    const res = await fetchImpl(GOOGLE_TOKEN_URL, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(MAIL_TIMEOUT_MS),
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: gmail.clientId,
        client_secret: gmail.clientSecret,
        refresh_token: gmail.refreshToken,
        grant_type: "refresh_token"
      }).toString()
    });
    if (!res.ok) throw new Error(`Mailer token request failed (${res.status}).`);
    const j = await res.json();
    if (!j?.access_token) throw new Error("Mailer token request returned no token.");
    cached = { token: j.access_token, until: now() + Math.max(60, Number(j.expires_in) || 3600) * 1000 };
    return cached.token;
  }
  return {
    sent,
    notices,
    /* Hook point for telling the OC that something needs a decision (event, e.g. "cancel_requested"). Mail is off for this launch, so it
       only records and logs one line: the event and the registration code, nothing else. TODO(mail): send the OC a message here. */
    notifyOc(event, registration) {
      const line = `[notify-oc] event=${String(event).slice(0, 40)} registration=${String(registration?.code ?? registration ?? "").slice(0, 40)}`;
      notices.push(line);
      if (notices.length > 200) notices.shift();
      if (log || disabled) console.log(line);
    },
    async send(msg) {
      if (disabled) {
        console.log(`[mail disabled] ${String(msg?.subject || "")}`);
        return;
      }
      const rec = { at: new Date().toISOString(), to: msg.to, subject: msg.subject, text: msg.text };
      if (msg.html) { rec.html = msg.html; rec.images = (msg.images || []).map((i) => cidOf(i.cid)); }
      sent.push(rec);
      if (smtpSender) {
        const images = msg.html && msg.images?.length ? msg.images.filter((i) => i && i.data).map((i) => {
          const contentType = imageType(i.type);
          return {
            filename: filenameOf(i, contentType),
            content: Buffer.from(i.data),
            contentType,
            cid: cidOf(i.cid),
            contentDisposition: "inline"
          };
        }) : [];
        try {
          await smtpSender.sendMail({
            from, to: msg.to, subject: msg.subject, text: msg.text,
            ...(msg.html ? { html: msg.html } : {}),
            ...(images.length ? { attachments: images } : {})
          });
        } catch (err) {
          throw new Error(`Mailer provider failed (smtp ${smtpErrorCode(err)}).`);
        }
        return;
      }
      if (useGmail) {
        const token = await gmailAccessToken();
        const res = await fetchImpl(GMAIL_SEND_URL, {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(MAIL_TIMEOUT_MS),
          headers: { "Authorization": `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ raw: Buffer.from(buildRawMessage({ from, to: msg.to, subject: msg.subject, text: msg.text, html: msg.html, images: msg.images }), "utf8").toString("base64url") })
        });
        if (res.status === 401) cached = null; // let the next send ask for a fresh access token
        if (!res.ok) throw new Error(`Mailer provider failed (${res.status}).`);
        return;
      }
      if (resendApiKey) {
        const res = await fetchImpl("https://api.resend.com/emails", {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(MAIL_TIMEOUT_MS),
          headers: {
            "Authorization": `Bearer ${resendApiKey}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            from, to: [msg.to], subject: msg.subject, text: msg.text,
            ...(msg.html ? { html: msg.html } : {}),
            ...(msg.html && msg.images?.length ? {
              attachments: msg.images.filter((i) => i && i.data).map((i) => {
                const content_type = imageType(i.type);
                return { filename: filenameOf(i, content_type), content: Buffer.from(i.data).toString("base64"), content_type, content_id: cidOf(i.cid) };
              })
            } : {})
          })
        });
        if (!res.ok) throw new Error(`Mailer provider failed (${res.status}).`);
        return;
      }
      if (file) await fs.appendFile(file, JSON.stringify(rec) + "\n");
      if (log) console.log(`[mail] to=${msg.to} subject="${msg.subject}"`);
    }
  };
}
