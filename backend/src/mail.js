/* Mailer: Resend HTTP API in production (zero dependencies), optional outbox file (MAIL_OUTBOX_FILE) and console log in dev/test. */
import fs from "node:fs/promises";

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
    const type = /^image\/(png|gif|jpeg)$/.test(i.type) ? i.type : "image/png";
    const id = cidOf(i.cid);
    out.push(`--${rel}`, `Content-Type: ${type}; name="${id}"`, "Content-Transfer-Encoding: base64", `Content-ID: <${id}>`, `Content-Disposition: inline; filename="${id}"`, "", b64(i.data));
  }
  out.push(`--${rel}--`);
  return out.join("\r\n");
}

/* gmail: { clientId, clientSecret, refreshToken } of the shared OC mailbox. Takes precedence over Resend when complete. */
export function createMailer({ file = null, log = false, resendApiKey = "", from = "", fetchImpl = fetch, disabled = false, gmail = null, now = () => Date.now() } = {}) {
  const sent = [];
  const notices = [];
  const useGmail = Boolean(gmail?.clientId && gmail?.clientSecret && gmail?.refreshToken);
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
       only records and logs one line: the event and the order code, nothing else. TODO(mail): send the OC a message here. */
    notifyOc(event, order) {
      const line = `[notify-oc] event=${String(event).slice(0, 40)} order=${String(order?.code ?? order ?? "").slice(0, 40)}`;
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
            ...(msg.html && msg.images?.length ? { attachments: msg.images.map((i) => ({ filename: cidOf(i.cid), content: Buffer.from(i.data).toString("base64"), content_type: i.type, content_id: cidOf(i.cid) })) } : {})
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
