import crypto from "node:crypto";
import { ms } from "./db.js";
import { membersOf, memberView } from "./group-payments.js";
import { HttpError, bad, normEmail, sha } from "./registration-validation.js";
import { pkgCurrency, toMajor, pkgAudience, stageOf, registrationPkg, isoOrNull } from "./registration-helpers.js";
import { describeAttribution } from "./attribution.js";

/* Reading one registration back: by poll token, by upload ticket, by code + e-mail, or the device list. */
export function createLookup({ db, one, expireStale, SELECT_REGISTRATION, publicRegistration, reviewOf }) {
  /* Kept for the old web route GET /api/orders/:code/payment. Payment details (QR, bank account, transfer content) are never
     returned by a public endpoint: the OC e-mails the QR after the registration form is approved. */
  async function paymentDetails(code, pollToken) {
    const o = await registrationByPollToken(code, pollToken);
    return { payment: null, order: publicRegistration(o) };
  }

  /* The answers of one registration. Owner: poll token. Admin: the route checks the admin token first. Never logged. */
  async function registrationData(code) {
    const r = await one(db, "SELECT data_json FROM registration_forms WHERE registration_code=$1", [String(code || "").toUpperCase()]);
    return r ? JSON.parse(r.data_json) : null;
  }
  async function registrationForOwner(code, pollToken) {
    const o = await registrationByPollToken(code, pollToken);
    return { code: o.code, registration: await registrationData(o.code) };
  }
  async function registrationForAdmin(code) {
    const c = String(code || "").toUpperCase();
    const savedRegistration = await one(db, `SELECT ${ms("payment_mail_at")} AS payment_mail_at, payment_mail_count, ${ms("created_at")} AS created_at, attribution FROM registrations WHERE code=$1`, [c]);
    if (!savedRegistration) throw new HttpError(404, "Registration not found.", "not_found");
    const last = await one(db, `SELECT by_user FROM registration_edits WHERE registration_code=$1 AND (kind='payment_mail' OR (kind='result_mail' AND changes::text LIKE '%"result_pass"%')) ORDER BY at DESC, id DESC LIMIT 1`, [c]);
    return { code: c, registration: await registrationData(c), paymentMail: { sent: savedRegistration.payment_mail_count > 0, count: savedRegistration.payment_mail_count, lastAt: isoOrNull(savedRegistration.payment_mail_at), lastBy: last?.by_user || null }, attribution: describeAttribution(savedRegistration.attribution, savedRegistration.created_at) };
  }

  async function lookupRegistration(code, email) {
    await expireStale();
    const o = await one(db, `${SELECT_REGISTRATION} WHERE code=$1`, [String(code || "").toUpperCase()]);
    // same answer for "missing" and "wrong e-mail": no way to probe which codes exist
    const members = o ? await membersOf(db, o.code) : [];
    /* Combo 3: each member opens it with their own e-mail and sees only their own share and paid state. */
    const member = members.find((m) => m.email === normEmail(email));
    if (member) return memberView(publicRegistration(o, { includeCheckIn: false }), member);
    if (!o || members.length || o.email !== normEmail(email)) throw new HttpError(404, "Registration not found.", "not_found");
    // Unauthenticated lookup intentionally omits checkIn QR payload (delivered via /api/me & confirmation e-mail).
    return publicRegistration(o, { includeCheckIn: false });
  }

  /* "Add documents": code + the registration e-mail give a one-hour upload ticket (only its hash is stored, apart from the poll token). */
  const DOCS_TICKET_MS = 60 * 60 * 1000;
  async function documentsTicket(code, email) {
    await expireStale();
    const c = String(code || "").toUpperCase();
    const o = await one(db, `${SELECT_REGISTRATION} WHERE code=$1`, [c]);
    const want = Buffer.from(String(o?.email || ""));
    const got = Buffer.from(normEmail(email));
    // same answer for a missing registration and a wrong e-mail
    if (!o || want.length !== got.length || !crypto.timingSafeEqual(want, got)) throw new HttpError(404, "Registration not found.", "not_found");
    const ticket = crypto.randomBytes(32).toString("hex");
    const expires = Date.now() + DOCS_TICKET_MS;
    await db.query("UPDATE registrations SET docs_token_hash=$1, docs_token_expires_at=to_timestamp($2::double precision / 1000) WHERE code=$3", [sha(ticket), expires, c]);
    return { code: c, ticket, expiresAt: new Date(expires).toISOString() };
  }
  /* The registration's poll token or an unexpired upload ticket opens the registration for uploads and the checklist. */
  async function registrationByUploadToken(code, token) {
    const tok = String(token || "");
    const c = String(code || "").toUpperCase();
    if (/^[0-9a-f]{64}$/i.test(tok)) {
      const t = await one(db, "SELECT docs_token_hash AS h FROM registrations WHERE code=$1 AND docs_token_expires_at > to_timestamp($2::double precision / 1000)", [c, Date.now()]);
      if (t?.h) {
        const want = Buffer.from(t.h, "hex");
        const got = Buffer.from(sha(tok), "hex");
        if (want.length === got.length && crypto.timingSafeEqual(want, got)) return one(db, `${SELECT_REGISTRATION} WHERE code=$1`, [c]);
      }
    }
    return registrationByPollToken(code, token);
  }

  async function registrationByPollToken(code, pollToken) {
    await expireStale();
    const tok = String(pollToken || "");
    if (!/^[0-9a-f]{64}$/i.test(tok)) throw new HttpError(404, "Registration not found.", "not_found");
    const o = await one(db, `${SELECT_REGISTRATION} WHERE code=$1`, [String(code || "").toUpperCase()]);
    if (!o || !o.poll_token_hash) throw new HttpError(404, "Registration not found.", "not_found");
    const want = Buffer.from(o.poll_token_hash, "hex");
    const got = Buffer.from(sha(tok), "hex");
    if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) throw new HttpError(404, "Registration not found.", "not_found");
    return o;
  }

  async function pollRegistrationStatus(code, pollToken) {
    const o = await registrationByPollToken(code, pollToken);
    const amount = (await membersOf(db, o.code))[0]?.amount ?? o.amount; // Combo 3: the registering member's share
    // Minimal non-PII status payload for checkout live polling.
    return {
      code: o.code,
      status: o.status,
      stage: stageOf(o),
      review: reviewOf(o),
      amount: toMajor(amount, registrationPkg(o)),
      amountMinor: amount,
      orderCurrency: pkgCurrency(registrationPkg(o)),
      currency: o.provider_currency || "vnd",
      chargeAmount: amount === o.amount ? o.provider_amount ?? o.amount : amount,
      note: o.note,
      paidAt: o.paid_at,
      expiresAt: o.expires_at
    };
  }

  /* Device registration list (no login): every { code, token } pair is checked like the poll route does (sha256 of the token against the stored
     hash, constant time). A pair that does not match is dropped without a trace, so the answer never says which codes exist. Only the
     registrations of the caller's audience come back, and only what the delegate typed in: no ID photos, phone, amounts, bank,
     voucher or admin fields. */
  const LOOKUP_MAX = 20;
  async function lookupRegistrations(pairs, audience) {
    if (!Array.isArray(pairs)) throw bad("\"orders\" must be a list.");
    if (pairs.length > LOOKUP_MAX) throw new HttpError(400, `At most ${LOOKUP_MAX} registrations per request.`, "too_many_orders");
    await expireStale();
    const dummy = Buffer.alloc(32);
    const out = [];
    const seen = new Set();
    for (const p of pairs) {
      const code = typeof p?.code === "string" ? p.code.trim().toUpperCase() : "";
      const tok = typeof p?.token === "string" ? p.token : "";
      if (!/^[A-Z0-9]{1,40}$/.test(code) || !/^[0-9a-f]{64}$/i.test(tok) || seen.has(code)) continue;
      const o = await one(db, `${SELECT_REGISTRATION} WHERE code=$1`, [code]);
      const want = o?.poll_token_hash && /^[0-9a-f]{64}$/i.test(o.poll_token_hash) ? Buffer.from(o.poll_token_hash, "hex") : dummy;
      const got = Buffer.from(sha(tok), "hex");
      const match = want.length === got.length && crypto.timingSafeEqual(want, got) && want !== dummy;
      if (!o || !match) continue;
      const pkg = registrationPkg(o);
      if (audience && pkg && pkgAudience(pkg) !== audience) continue;
      seen.add(code);
      const d = (await registrationData(o.code)) || {};
      const clean = (v) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
      let names = [d.full_name, ...(Array.isArray(d.members) ? d.members.map((m) => m?.full_name) : [])].map(clean).filter(Boolean);
      if (names.length === 1 && Array.isArray(d.group_members) && d.group_members.length) names = d.group_members.map(clean).filter(Boolean);
      if (!names.length) names = [clean(o.name)].filter(Boolean);
      names = names.slice(0, 3);
      out.push({
        code: o.code, state: stageOf(o), createdAt: isoOrNull(o.created_at), reviewedAt: isoOrNull(o.reviewed_at),
        packageName: pkg?.name || null, people: names.length, names, email: o.email
      });
    }
    return out;
  }
  return { paymentDetails, registrationData, registrationForOwner, registrationForAdmin, lookupRegistration, documentsTicket, registrationByUploadToken, registrationByPollToken, pollRegistrationStatus, lookupRegistrations };
}
