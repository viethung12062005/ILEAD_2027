/* Mailer: Resend HTTP API in production (zero dependencies), optional outbox file (MAIL_OUTBOX_FILE) and console log in dev/test. */
import fs from "node:fs/promises";

const MAIL_TIMEOUT_MS = 10000;

export function createMailer({ file = null, log = false, resendApiKey = "", from = "", fetchImpl = fetch, disabled = false } = {}) {
  const sent = [];
  return {
    sent,
    async send(msg) {
      if (disabled) {
        console.log(`[mail disabled] ${String(msg?.subject || "")}`);
        return;
      }
      const rec = { at: new Date().toISOString(), to: msg.to, subject: msg.subject, text: msg.text };
      sent.push(rec);
      if (resendApiKey) {
        const res = await fetchImpl("https://api.resend.com/emails", {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(MAIL_TIMEOUT_MS),
          headers: {
            "Authorization": `Bearer ${resendApiKey}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({ from, to: [msg.to], subject: msg.subject, text: msg.text })
        });
        if (!res.ok) throw new Error(`Mailer provider failed (${res.status}).`);
        return;
      }
      if (file) await fs.appendFile(file, JSON.stringify(rec) + "\n");
      if (log) console.log(`[mail] to=${msg.to} subject="${msg.subject}"`);
    }
  };
}
