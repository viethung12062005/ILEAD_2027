import crypto from "node:crypto";
import { ts } from "./db.js";
import { EMAIL_RE, HttpError, bad, normEmail, sha } from "./registration-validation.js";

export function createLogin({ db, mailer, now, siteUrl, tx, one }) {
  /* ---------- passwordless sign-in ---------- */
  const attempts = new Map();
  async function requestLogin(emailRaw) {
    const email = normEmail(emailRaw);
    if (!EMAIL_RE.test(email)) throw bad("A valid e-mail is required.");
    const t = now(), recent = (attempts.get(email) || []).filter((x) => t - x < 10 * 60 * 1000);
    if (recent.length >= 5) throw new HttpError(429, "Too many requests. Try again in a few minutes.", "rate_limited");
    attempts.set(email, [...recent, t]);
    if (attempts.size > 5000) {
      for (const [k, v] of attempts) if (!v.some((x) => t - x < 10 * 60 * 1000)) attempts.delete(k);
    }
    const token = crypto.randomBytes(32).toString("hex");
    await db.query(`INSERT INTO magic_links (token_hash,email,expires_at) VALUES ($1,$2,${ts(3)})`, [sha(token), email, t + 15 * 60000]);
    const link = `${siteUrl}/#verify=${token}`;
    await mailer.send({ to: email, subject: "Your ILEAD 2027 sign-in link", text: `Sign in (valid 15 minutes, one use): ${link}\nIf you did not ask for this, ignore this e-mail.\n` });
    return { link };
  }
  async function verifyLogin(token) {
    const raw = String(token || "");
    if (!/^[0-9a-f]{64}$/i.test(raw)) throw new HttpError(400, "This sign-in link is invalid or has expired.", "bad_link");
    const t = now();
    const session = crypto.randomBytes(32).toString("hex");
    // Consume magic link AND create session atomically in a single transaction.
    const row = await tx(async (q) => {
      // One conditional UPDATE consumes the link: two parallel verifications of the same link cannot both succeed.
      const r = await one(q, `UPDATE magic_links SET used=true WHERE token_hash=$1 AND NOT used AND expires_at >= ${ts(2)} RETURNING email`, [sha(raw), t]);
      if (!r) return null;
      await q.query(`INSERT INTO users (email,created_at) VALUES ($1,${ts(2)}) ON CONFLICT (email) DO NOTHING`, [r.email, t]);
      await q.query(`INSERT INTO sessions (token_hash,email,expires_at) VALUES ($1,$2,${ts(3)})`, [sha(session), r.email, t + 30 * 86400000]);
      return r;
    });
    if (!row) throw new HttpError(400, "This sign-in link is invalid or has expired.", "bad_link");
    return { session, email: row.email };
  }
  async function userFromSession(session) {
    if (!session || !/^[0-9a-f]{64}$/i.test(session)) return null;
    const r = await one(db, `SELECT email FROM sessions WHERE token_hash=$1 AND expires_at > ${ts(2)}`, [sha(session), now()]);
    return r?.email ?? null;
  }
  async function revokeSession(session) {
    if (!session || !/^[0-9a-f]{64}$/i.test(session)) return false;
    const r = await db.query("DELETE FROM sessions WHERE token_hash=$1", [sha(session)]);
    return r.rowCount > 0;
  }

  return { requestLogin, verifyLogin, userFromSession, revokeSession };
}
