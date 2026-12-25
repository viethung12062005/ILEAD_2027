/* Sends one kind of mail: the sign-in code. Resend over HTTPS, or Gmail SMTP with an App Password, by the same names as the website backend. */
import nodemailer from "nodemailer";

type Env = Record<string, string | undefined>;
export type SendCode = (email: string, code: string) => Promise<void>;

export function codeMail(code: string) {
  return {
    subject: `${code} is your ILEAD 2027 code`,
    text: `Your code for the ILEAD 2027 app: ${code}\n\nType it on the phone where you asked for it. It works for 10 minutes.\nIf you did not ask for a code, you can ignore this mail. Nobody from the Organizing Committee will ask you for it.\n\nILEAD 2027, AIESEC in Vietnam`,
    html: `<!doctype html><html lang="en"><body style="margin:0;background:#F1F6F5;font-family:Montserrat,Arial,sans-serif;color:#123F65"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:440px;background:#FFFFFF;border-radius:10px"><tr><td style="height:6px;background:#F2B544;border-radius:10px 10px 0 0;font-size:0">&nbsp;</td></tr><tr><td style="padding:28px 28px 32px"><p style="margin:0 0 8px;font-size:16px;line-height:24px">Your code for the ILEAD 2027 app</p><p style="margin:0 0 20px;font-size:38px;line-height:46px;font-weight:700;letter-spacing:6px">${code}</p><p style="margin:0 0 12px;font-size:16px;line-height:24px">Type it on the phone where you asked for it. It works for 10 minutes.</p><p style="margin:0;font-size:14px;line-height:21px;color:#48667F">If you did not ask for a code, you can ignore this mail. Nobody from the Organizing Committee will ask you for it.</p></td></tr></table></td></tr></table></body></html>`
  };
}

/* null when mail is not set up; an error when it is set up by half. */
export function createMail(env: Env, deps: { fetch?: typeof fetch; transport?: { sendMail(m: object): Promise<unknown> } } = {}): SendCode | null {
  const { MAIL_FROM: from, RESEND_API_KEY: key, SMTP_USER: user } = env, pass = env.SMTP_PASS?.replace(/\s+/g, "");
  if (!from && !key && !user && !pass) return null;
  if (!from || /[\r\n]/.test(from) || !(key || (user && pass))) throw new Error("Mail needs MAIL_FROM with RESEND_API_KEY, or MAIL_FROM with SMTP_USER and SMTP_PASS.");
  if (key) return async (to, code) => {
    const res = await (deps.fetch ?? fetch)("https://api.resend.com/emails", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: JSON.stringify({ from, to: [to], ...codeMail(code) })
    });
    if (!res.ok) throw new Error(`The mail service answered ${res.status}.`);
  };
  const smtp = deps.transport ?? nodemailer.createTransport({
    host: env.SMTP_HOST || "smtp.gmail.com", port: Number(env.SMTP_PORT) || 465, secure: (Number(env.SMTP_PORT) || 465) === 465, requireTLS: true,
    auth: { user, pass }, connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 10_000
  });
  return async (to, code) => {
    try { await smtp.sendMail({ from, to, ...codeMail(code) }); }
    /* The server's own words may repeat the login, so only the kind of error is kept. */
    catch (e) { throw new Error(`The mail server refused the mail (${(e as { code?: string }).code ?? "unknown"}).`); }
  };
}
