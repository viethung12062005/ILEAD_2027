import crypto from "node:crypto";
import { SITE, packageById } from "./catalog.js";
import { ts, REGISTRATION_COLS } from "./db.js";
import { createAdjustments } from "./adjustments.js";
import { createExport } from "./registration-export.js";
import { createDashboard } from "./registration-dashboard.js";
import { createAdmin } from "./registration-admin.js";
import { createCancel } from "./registration-cancel.js";
import { createLookup } from "./registration-lookup.js";
import { createLogin } from "./registration-login.js";
import { createPricing } from "./registration-pricing.js";
import { paidState } from "./paid.js";
import { buildTransferContent } from "./transfer.js";
import {
  CODE_RE, GROUP_SIZE, HttpError, IDG_FORM, EMAIL_RE, bad, expectedRoleList, formErrors, isProdEnv, newCode, newGroupCode, normEmail, normId, sanitizeRegistration, sha, validateRegistrationForm,
} from "./registration-validation.js";

import { pkgCurrency, toMajor, isIdgPkg, pkgAudience, assertAudience, stageOf, registrationPkg, dueMsOf, isoOrNull } from "./registration-helpers.js";

export { HttpError, CODE_RE, normEmail, GROUP_SIZE, isProdEnv };


export function createService({
  db,
  mailer,
  mailTemplates = null,
  env = {},
  now = () => Date.now(),
  siteUrl = "http://localhost:5170",
  registrationTtlMin = 30,
  roundsNow = null
}) {
  /* Round windows and voucher validity use the server clock only. Non-production overrides (tests): opts.roundsNow,
     env.ROUNDS_NOW_OVERRIDE or SITE.roundsNowOverride (ISO date-time). */
  const ruleNow = () => {
    if (typeof roundsNow === "function") return roundsNow();
    if (!isProdEnv(env)) {
      const o = Date.parse(env.ROUNDS_NOW_OVERRIDE || SITE.roundsNowOverride || "");
      if (Number.isFinite(o)) return o;
    }
    return now();
  };
  const tx = (fn) => db.tx(fn);
  const SELECT_REGISTRATION = `SELECT ${REGISTRATION_COLS} FROM registrations`;
  /* First row of a statement on the pool or on a transaction client. */
  const one = async (q, text, params) => (await q.query(text, params)).rows[0];

  const { roundsStatus, assertGroupHasRoom, priceRegistration, earlyBirdCfg, earlyBirdLeft, claimEarlySlot, idgEarlyBirdInfo, quote } = createPricing({ db, one, ruleNow, now });

  /* ---------- registrations ---------- */
  /* Give back the promo slots held by registrations. Call inside a transaction, after the registrations were set to EXPIRED by this same
     transaction (so a held registration is released exactly once). Rows are touched in sorted key registration, so two concurrent releases
     and a concurrent claim can never deadlock. */
  async function releaseHolds(q, savedRegistrations) {
    const deals = new Map();
    for (const o of savedRegistrations) {
      for (const l of JSON.parse(o.items_json)) if (l.deal) deals.set(l.id, (deals.get(l.id) || 0) + 1);
    }
    for (const id of [...deals.keys()].sort()) {
      await q.query("UPDATE deal_slots SET sold = GREATEST(sold - $2::int, 0) WHERE deal_id=$1", [id, deals.get(id)]);
    }
  }

  async function expireStale() {
    const t = now();
    await tx(async (q) => {
      /* One statement flips and returns the stale registrations: a concurrent expiry or payment cannot take the same row twice. */
      const stale = (await q.query(
        `UPDATE registrations SET status='EXPIRED', idg_early_slot=NULL WHERE kind='registration' AND status='PENDING' AND expires_at < ${ts(1)}
           AND NOT (payment_method='bank' AND EXISTS (SELECT 1 FROM registration_files f WHERE f.registration_code = registrations.code AND f.kind='payment_proof'))
         RETURNING code, items_json`, [t]
      )).rows;
      if (stale.length) await releaseHolds(q, stale);
    });
  }

  /* Payment deadline and how the registration was paid. OC (admin) output only: never part of a public or delegate answer (publicRegistration adds
     it only for ops: true, which the admin routes set; /api/me uses admin: true for its own registrations and must not show it). */
  const opsFields = (o) => {
    const due = dueMsOf(o), { overdue, latePaid } = paidState(o, due, ruleNow());
    return {
      dueAt: due == null ? null : new Date(due).toISOString(), overdue, latePaid,
      paidMethod: o.paid_method || null, paidReference: o.paid_reference || null, paidNote: o.paid_note || null,
      cancelRequestedAt: isoOrNull(o.cancel_requested_at), cancelRequestReason: o.cancel_request_reason || null, cancelRequestStatus: cancelStatusOf(o),
      cancelRequestDecidedAt: isoOrNull(o.cancel_request_decided_at), cancelRequestDecidedBy: o.cancel_request_decided_by || null, cancelRequestNote: o.cancel_request_note || null
    };
  };
  /* What the delegate sees of the OC review: in_review, approved (reviewed, not paid yet) or paid (PAID, also after the host submission). */
  const reviewOf = (o) => ({
    state: o.status === "PAID" ? "paid" : (o.reviewed_at != null ? "approved" : "in_review"),
    reviewedAt: isoOrNull(o.reviewed_at)
  });
  /* Cancellation request as the delegate sees it: only the state and the two moments. The reason, the OC's note and who decided stay
     internal, and no amount, fee or fine is ever part of it. cancelled = the OC recorded a cancellation case (registrations.cancelled_at). */
  const cancelOf = (o) => ({
    state: o.cancelled_at != null ? "cancelled" : (o.cancel_requested_at == null ? "none" : (o.cancel_request_decision || "requested")),
    requestedAt: isoOrNull(o.cancel_requested_at),
    decidedAt: isoOrNull(o.cancel_request_decided_at)
  });
  const cancelStatusOf = (o) => (o.cancel_requested_at == null ? null : (o.cancel_request_decision || "pending"));
  const publicRegistration = (o, { includeCheckIn = false, admin = false, ops = false } = {}) => ({
    code: o.code,
    kind: o.kind,
    name: o.name,
    email: o.email,
    items: JSON.parse(o.items_json),
    amount: toMajor(o.amount, registrationPkg(o)),
    amountMinor: o.amount,
    orderCurrency: pkgCurrency(registrationPkg(o)),
    packageId: o.package_id || null,
    /* IDG only: true when the registration was priced at the Early Bird amount (stays true after a cancellation; the slot itself is given back). */
    ...(o.package_id === "idg" ? { earlyBird: JSON.parse(o.items_json).some((l) => l.earlyBird === true) } : {}),
    half: o.half_choice || null,
    transferContent: (o.kind === "registration" && !admin) ? null : (o.transfer_content || o.code),
    paymentMethod: o.payment_method || "vietqr",
    provider: o.provider || "mock",
    currency: o.provider_currency || "vnd",
    chargeAmount: o.provider_amount ?? o.amount,
    status: o.status,
    awaitingConfirmation: o.status === "PENDING" && o.payment_method === "bank",
    stage: stageOf(o),
    review: reviewOf(o),
    cancel: cancelOf(o),
    ...(admin ? { reviewedBy: o.reviewed_by || null } : {}),
    ...(ops ? opsFields(o) : {}),
    proofSubmitted: Boolean(o.has_proof),
    note: o.note,
    createdAt: o.created_at,
    paidAt: o.paid_at,
    expiresAt: o.expires_at,
    checkIn: (includeCheckIn && o.kind === "registration" && o.status === "PAID" && o.checkin_token)
      ? { code: o.code, qrPayload: `ILEAD27:${o.code}:${o.checkin_token}` }
      : null
  });

  /* The registering person's e-mail and ID number against the members (2 and 3) of other live group registrations. */
  async function assertNotAnotherGroupsMember(q, live, email, idKey) {
    if (idKey && await one(q, `SELECT 1 FROM registration_members om JOIN registrations o ON o.code=om.registration_code WHERE ${live} AND om.id_key=$1 LIMIT 1`, [idKey])) {
      throw new HttpError(409, "A registration with this ID number already exists.", "duplicate_id_number");
    }
  }

  async function createRegistration(body, audience) {
    const kind = body?.kind;
    const paymentMethod = String(body?.paymentMethod || "vietqr").toLowerCase();
    if (!["vietqr", "bank"].includes(paymentMethod)) throw bad("Invalid payment method.");
    const c = body?.customer || {};
    const email = normEmail(c.email);
    let name = String(c.name || "").trim().slice(0, 120);
    if (!EMAIL_RE.test(email)) throw bad("A valid e-mail is required.");
    if (!name) throw bad("Name is required.");
    if (kind !== "registration") throw bad("Unknown order kind.");
    if (kind === "registration" && !SITE.registrationOpen) throw new HttpError(409, "Registration is closed.", "closed");
    /* Honeypot: a hidden field that people never fill in. Bots that do get the same plain refusal as any bad request. */
    if (typeof body?.website === "string" && body.website.trim()) throw bad("Invalid request.");

    await expireStale();
    const cleanReg = sanitizeRegistration(body.registration);
    if (cleanReg) assertAudience(packageById(cleanReg.package), audience);
    const fullForm = Boolean(cleanReg && cleanReg.form === "v2");
    if (cleanReg) delete cleanReg.form;
    const p0 = fullForm ? packageById(cleanReg.package) : null;
    const groupRegistration = Boolean(fullForm && p0 && p0.groupSize === GROUP_SIZE);
    if (fullForm && p0?.delegateType === "idg") {
      /* IDG: the name is first name + surname, the AIESEC country is the "nation" used in the transfer content, the arrival city is a
         snapshot of the config, and nothing of the Vietnam-only form (members, ID number) is kept. Times are stored as entered (no time zone). */
      delete cleanReg.members; delete cleanReg.id_number;
      const fn = [cleanReg.first_name, cleanReg.surname].filter(Boolean).join(" ").slice(0, 120);
      if (fn) { name = fn; c.name = fn; }
      cleanReg.nation = cleanReg.aiesec_country;
      cleanReg.arrival_city = IDG_FORM.arrivalCity || "";
      cleanReg.arrive_at = `${cleanReg.arrive_date}T${cleanReg.arrive_time}`;
      cleanReg.leave_at = `${cleanReg.leave_date}T${cleanReg.leave_time}`;
      if (cleanReg.social_platform !== "Other") delete cleanReg.social_platform_other;
      if (cleanReg.join_fully !== "other") delete cleanReg.join_fully_reason;
    }
    if (fullForm) {
      let extra = {};
      if (groupRegistration) {
        const members = cleanReg.members || [];
        if (members.length !== GROUP_SIZE - 1) {
          throw new HttpError(400, "A Group of 3 needs the details of all 3 members.", "group_invalid", { members: "Add the other 2 members." });
        }
        /* The person who registers confirms consent and the English form for the whole group. */
        members.forEach((m, i) => {
          m.consent = cleanReg.consent === true; m.ack_english = cleanReg.ack_english === true; m.package = cleanReg.package;
          if (!EMAIL_RE.test(normEmail(m.email))) extra[`members.${i + 1}.email`] = "Enter a valid e-mail.";
          for (const [k, msg] of Object.entries(formErrors(m, p0, { name: m.full_name, phone: m.phone }))) {
            if (k !== "consent" && k !== "ack_english") extra[`members.${i + 1}.${k}`] = msg;
          }
          delete m.package; m.email = normEmail(m.email);
        });
        /* The three members must differ, by e-mail and by ID number (same normalisation as the registration-wide check). */
        const keyOf = [email, ...members.map((m) => m.email)], idOf = [cleanReg.id_number, ...members.map((m) => m.id_number)].map(normId);
        for (let i = 1; i < GROUP_SIZE; i++) {
          if (keyOf.indexOf(keyOf[i]) !== i && keyOf[i]) extra[`members.${i}.email`] = "Each member needs a different e-mail.";
          if (idOf[i] && idOf.indexOf(idOf[i]) !== i) extra[`members.${i}.id_number`] = "Each member needs a different ID number.";
        }
      }
      if (p0) validateRegistrationForm(cleanReg, p0, { name, phone: c.phone }, extra);
      cleanReg.form = "v2";
      cleanReg.consent_at = new Date(now()).toISOString();
      cleanReg.full_name = name;
      cleanReg.email = email;
      if (c.phone) cleanReg.phone = String(c.phone).trim().slice(0, 30);
    }
    let { amount, lines, pkg } = await priceRegistration(cleanReg, { group: groupRegistration });
    if (groupRegistration) cleanReg.group_code = newGroupCode();
    const transferFor = (earlyTag) => (pkg
      ? buildTransferContent({ pkg, earlyTag, name, lc: cleanReg.entity, fn: cleanReg.function || cleanReg.role, nation: cleanReg.nation })
      : null);
    let transfer = transferFor(null);
    /* IDG Early Bird: this registration tries to take a slot inside its transaction (below); the price is final only after that. */
    const tryEarly = kind === "registration" && isIdgPkg(pkg) && !!earlyBirdCfg();

    const review = kind === "registration";
    const storedMethod = "bank", provider = "manual", providerCurrency = "vnd", initProviderRef = null;
    let providerAmount = amount;
    const ttlMin = review ? Math.round((Number(SITE.reviewHoldDays) || 60) * 1440) : registrationTtlMin;
    const t = now();

    const pollToken = crypto.randomBytes(32).toString("hex");
    const savedRegistration = await tx(async (q) => {
      /* The old SQLite writer lock made these read-then-write checks safe. Here they are serialised per e-mail (pending-registration
         limits) and, for policy transfer content, across all registrations. Always taken in this registration, so no deadlock.
         The slot claims themselves do not rely on these locks: each is one conditional UPDATE. */
      if (fullForm && !pkg.standalone) {
        /* Duplicate registrations (same e-mail or same national ID number, ignoring case, spaces, dots and dashes) among live registrations.
           Locks are taken in sorted registration; the messages never repeat the data. */
        const idKey = normId(cleanReg.id_number);
        const lockKeys = [`ilead:reg-email:${email}`];
        if (idKey) lockKeys.push(`ilead:reg-id:${idKey}`); // IDG has no ID number: only the e-mail is checked
        if (groupRegistration) for (const m of cleanReg.members) lockKeys.push(`ilead:reg-email:${m.email}`, `ilead:reg-id:${normId(m.id_number)}`);
        for (const k of [...new Set(lockKeys)].sort()) await q.query("SELECT pg_advisory_xact_lock(hashtext($1))", [k]);
        const live = "o.kind='registration' AND o.package_id <> 'night' AND o.status IN ('PENDING','PAID','REVIEW')";
        /* One e-mail may register more than one person (an OC or a friend registers for others), so the e-mail is not checked. */
        if (idKey && await one(q, `SELECT 1 FROM registration_forms r JOIN registrations o ON o.code=r.registration_code WHERE ${live}
             AND lower(regexp_replace(COALESCE((r.data_json::jsonb)->>'id_number',''), '[\\s.-]', '', 'g')) = $1 LIMIT 1`, [idKey])) {
          throw new HttpError(409, "A registration with this ID number already exists.", "duplicate_id_number");
        }
      }
      if (groupRegistration) {
        /* Same checks for members 2 and 3, against lead registrations and other groups' members. Locks sorted, taken before any read. */
        const mem = cleanReg.members.map((m, i) => ({ pos: i + 2, email: m.email, idKey: normId(m.id_number) }));
        const live = "o.kind='registration' AND o.package_id <> 'night' AND o.status IN ('PENDING','PAID','REVIEW')";
        for (const m of mem) {
          const fi = `members.${m.pos - 1}.id_number`;
          if (await one(q, `SELECT 1 FROM registration_forms r JOIN registrations o ON o.code=r.registration_code WHERE ${live}
               AND lower(regexp_replace(COALESCE((r.data_json::jsonb)->>'id_number',''), '[\\s.-]', '', 'g')) = $1 LIMIT 1`, [m.idKey])
            || await one(q, `SELECT 1 FROM registration_members om JOIN registrations o ON o.code=om.registration_code WHERE ${live} AND om.id_key=$1 LIMIT 1`, [m.idKey])) {
            throw new HttpError(409, `Member ${m.pos - 1}: a registration with this ID number already exists.`, "duplicate_id_number", { [fi]: "A registration with this ID number already exists." });
          }
        }
        /* The lead's e-mail / ID against earlier groups' members too. */
        await assertNotAnotherGroupsMember(q, live, email, normId(cleanReg.id_number));
      } else if (fullForm && !pkg.standalone) {
        const live = "o.kind='registration' AND o.package_id <> 'night' AND o.status IN ('PENDING','PAID','REVIEW')";
        await assertNotAnotherGroupsMember(q, live, email, normId(cleanReg.id_number));
      }
      if (transfer) await q.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["ilead:transfer-content"]);
      if (pkg?.groupSize && cleanReg.group_code) {
        // The member cap must hold under concurrency: one lock per group code, then count on this transaction's connection.
        await q.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`ilead:group:${cleanReg.group_code}`]);
        await assertGroupHasRoom(q, cleanReg.group_code);
      }
      let earlySlot = null;
      if (tryEarly) {
        earlySlot = await claimEarlySlot(q);
        if (earlySlot) {
          /* Got a slot: reprice this registration at the Early Bird amount (same rules, same transaction as the insert). */
          const eb = await priceRegistration(cleanReg, { group: groupRegistration, early: true });
          amount = eb.amount; lines = eb.lines; providerAmount = amount;
          transfer = transferFor(earlyBirdCfg().transferLabel);
        }
      }
      let code; do { code = newCode(); } while (await one(q, "SELECT 1 FROM registrations WHERE code=$1", [code]));
      let tc = transfer;
      if (tc) {
        // Two pending registrations with the same policy content (same name, package) could not be told apart: add the registration code to the newer one.
        const taken = new Set();
        for (const r of (await q.query("SELECT match_keys FROM registrations WHERE status='PENDING' AND match_keys IS NOT NULL")).rows) for (const k of JSON.parse(r.match_keys)) taken.add(k);
        if (tc.keys.some((k) => taken.has(k))) tc = { content: `${tc.content} ${code}`, keys: tc.keys.map((k) => k + code) };
      }
      const reg = kind === "registration";
      await q.query(
        `INSERT INTO registrations (code,kind,email,name,phone,items_json,amount,status,created_at,expires_at,payment_method,provider,provider_ref,provider_currency,provider_amount,poll_token_hash,package_id,voucher_code,half_choice,transfer_content,match_keys,idg_early_slot)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'PENDING',${ts(8)},${ts(9)},$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)`,
        [code, kind, email, name, String(c.phone || "").slice(0, 30), JSON.stringify(lines), amount, t, t + ttlMin * 60000, storedMethod, provider,
          initProviderRef, providerCurrency, providerAmount, sha(pollToken),
          reg ? pkg.id : null, null, reg ? (cleanReg.half ?? null) : null,
          reg && tc ? tc.content : null, reg && tc ? JSON.stringify(tc.keys) : null, earlySlot]
      );
      if (reg) {
        await q.query(`INSERT INTO registration_forms (registration_code,email,data_json,created_at) VALUES ($1,$2,$3,${ts(4)})`, [code, email, JSON.stringify(cleanReg), t]);
        if (groupRegistration) {
          for (const [i, m] of cleanReg.members.entries()) {
            await q.query("INSERT INTO registration_members (registration_code, position, email, id_key) VALUES ($1,$2,$3,$4)", [code, i + 2, m.email, normId(m.id_number)]);
          }
        }
      }
      return one(q, `${SELECT_REGISTRATION} WHERE kind='registration' AND code=$1`, [code]);
    });

    const NEXT = "Thank you. The OC team will review your registration form. If it passes, you will receive an e-mail with a QR code for your exact registration. Do not transfer any money before you receive that e-mail.";
    if (review) {
      const updated = await one(db, `${SELECT_REGISTRATION} WHERE kind='registration' AND code=$1`, [savedRegistration.code]);
      return { order: publicRegistration(updated), pollToken, next: NEXT };
    }

    return { order: publicRegistration(savedRegistration), pollToken, next: "Your order is awaiting payment confirmation." };
  }

  /* ---------- registration form: public config, owner and admin reads, export ---------- */
  /* Option lists, packages and rounds for the website. Prices are for display only; every registration is priced again on the server. */
  async function getSettings() {
    const rows = (await db.query("SELECT key, value FROM app_settings WHERE key IN ('booklet_url_vn', 'booklet_url_idg')")).rows;
    const values = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    return { bookletUrlVn: values.booklet_url_vn || "", bookletUrlIdg: values.booklet_url_idg || env.IDG_BOOKLET_URL || IDG_FORM.bookletUrl || "" };
  }
  async function updateSettings(body) {
    if (!body || typeof body !== "object" || Array.isArray(body)) throw bad("Invalid settings payload.");
    const keys = { bookletUrlVn: "booklet_url_vn", bookletUrlIdg: "booklet_url_idg" };
    const fields = {};
    for (const [key, value] of Object.entries(body)) {
      if (!Object.hasOwn(keys, key)) { fields[key] = "Unknown field."; continue; }
      try {
        if (typeof value !== "string" || value.length > 500 || (value !== "" && (new URL(value).protocol !== "https:" || !/^https:\/\//i.test(value) || /\s/.test(value)))) throw new Error();
      } catch { fields[key] = "Enter an absolute HTTPS URL of at most 500 characters, or an empty string."; }
    }
    if (Object.keys(fields).length) throw new HttpError(400, "Please correct the highlighted fields.", "validation_failed", fields);
    await db.tx(async (q) => {
      for (const [key, value] of Object.entries(body)) await q.query("INSERT INTO app_settings (key, value, updated_at) VALUES ($1, $2, now()) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=now()", [keys[key], value]);
    });
    return getSettings();
  }
  /* Per audience: "vn" gets the Vietnam wizard config, "intl" the IDG form config. The other audience's form, packages, prices and policy links are never included. */
  async function registrationConfig(audience) {
    const settings = await getSettings();
    const rf = SITE.registrationForm || {};
    const packages = SITE.packages.filter((p) => !audience || pkgAudience(p) === audience).map((p) => ({
      id: p.id, base: p.base, name: p.name, region: p.region, price: p.price, currency: p.currency, note: p.note, needsVoucher: p.needsVoucher,
      halfChoice: p.halfChoice, groupSize: p.groupSize, tshirt: p.tshirt, standalone: p.standalone, delegateType: p.delegateType, rounds: p.rounds
    }));
    if (audience === "intl") {
      return {
        region: "intl",
        bookletUrls: { idg: settings.bookletUrlIdg },
        /* IDG form (design/REGISTRATION.md). Links: TODO placeholders unless IDG_BOOKLET_URL / IDG_FEE_POLICY_URL are set. */
        idgForm: {
          genders: IDG_FORM.genders || [], socialPlatforms: IDG_FORM.socialPlatforms || [], functions: IDG_FORM.functions || [], roles: IDG_FORM.roles || [],
          commissions: IDG_FORM.commissions || [], tshirtSizes: IDG_FORM.tshirtSizes || rf.tshirtSizes || [], rooms: IDG_FORM.rooms || [],
          newbieRole: IDG_FORM.newbieRole || "Newbie", arrivalCity: IDG_FORM.arrivalCity || "", timezoneNote: "Vietnam time, GMT+7",
          event: { name: SITE.event?.name || "", dates: SITE.event?.dates || "", nights: SITE.event?.nights || "", venue: SITE.event?.venue || "" },
          location: IDG_FORM.location || IDG_FORM.arrivalCity || "", intro: IDG_FORM.intro || [], signoff: IDG_FORM.signoff || [],
          deadline: SITE.idg?.deadline || SITE.idg?.registration || "",
          bookletUrl: settings.bookletUrlIdg, feePolicyUrl: env.IDG_FEE_POLICY_URL || IDG_FORM.feePolicyUrl || ""
        },
        packages,
        /* Information-only payment step: no bank, QR or account is ever sent. IDG pays after the OC review, using the confirmation e-mail. */
        /* IDG Early Bird (null when the feature is off): slots = how many in total, remaining = how many are left now, amount = Early Bird fee,
           baseAmount = normal fee, all VND. Discount codes no longer exist for registration: discountCodes is always false. */
        idgEarlyBird: await idgEarlyBirdInfo(),
        payment: { dueDaysAfterEmail: Number(SITE.idg.bankHoldDays) || 7, lateFineVnd: SITE.idg.lateFineVnd, lateFineUsdApprox: SITE.idg.lateFineUsdApprox || 0, feeVnd: SITE.idg.feeVnd, feeUsd: SITE.idg.feeUsd || 0, feePolicyUrl: env.IDG_FEE_POLICY_URL || IDG_FORM.feePolicyUrl || "" },
        uploads: { idg: { kinds: ["id_front", "passport", "portrait", "newbie_letter"], maxBytes: 10 * 1024 * 1024, types: ["image/jpeg", "image/png", "application/pdf"] }},
        ...roundsStatus("intl")
      };
    }
    if (audience === "vn") {
      /* A delegate sees the deadline of the round that is open now, not the other rounds. */
      const openNow = SITE.registrationOpen ? SITE.openRoundIds(ruleNow()) : [];
      return {
        region: "vn",
        bookletUrls: { vn: settings.bookletUrlVn },
        form: {
          functions: rf.functions || [], roles: rf.roles || [], expectedRoles: expectedRoleList(), expectedTerm: rf.expectedTerm || "",
          genders: rf.genders || [], rooms: rf.rooms || [], tshirtSizes: rf.tshirtSizes || [], entities: SITE.entities || [],
          southEntities: rf.southEntities || [], maxTextLength: rf.maxTextLength || 2000
        },
        packages,
        halves: SITE.halves.map((h) => ({ id: h.id, name: h.name, dates: h.dates })),
        /* Information-only payment step: deadlines per round (Delegation Fee Policy) and the late fine. No bank, QR or account is ever sent. */
        payment: { feeDeadlines: ((SITE.feeDeadlines || {}).rounds || []).map((r) => ({ id: r.id, name: r.name, roundIds: r.roundIds, deadline: r.deadline, label: r.label, open: (r.roundIds || []).some((id) => openNow.includes(id)) })), lateFineVnd: (SITE.feeDeadlines || {}).lateFineVnd || 0, feePolicyUrl: SITE.feePolicyUrlVn || "" },
        group: { size: GROUP_SIZE, memberFileKinds: { 2: ["id_front_2", "id_back_2"], 3: ["id_front_3", "id_back_3"] } },
        uploads: { idPhoto: { kinds: ["id_front", "id_back"], maxFiles: 5, maxBytes: 10 * 1024 * 1024, types: ["image/jpeg", "image/png", "application/pdf"] },
          portrait: { kind: "portrait", memberKinds: { 2: "portrait_2", 3: "portrait_3" }, maxFiles: 1, maxBytes: 10 * 1024 * 1024, types: ["image/jpeg", "image/png"] }},
        ...roundsStatus("vn")
      };
    }
    throw new HttpError(403, "region_required", "region_required");
  }

  const { paymentDetails, registrationData, registrationForOwner, registrationForAdmin, lookupRegistration, documentsTicket, registrationByUploadToken, registrationByPollToken, pollRegistrationStatus, lookupRegistrations } = createLookup({ db, one, expireStale, SELECT_REGISTRATION, publicRegistration, cancelOf, reviewOf });

  const { cancelRegistration, requestCancel, decideCancel } = createCancel({ db, tx, one, now, mailer, SELECT_REGISTRATION, publicRegistration, releaseHolds, registrationByPollToken, pollRegistrationStatus });

  const { requestLogin, verifyLogin, userFromSession, revokeSession } = createLogin({ db, mailer, now, siteUrl, tx, one });
  async function me(email) {
    await expireStale();
    const savedRegistrations = (await db.query(`${SELECT_REGISTRATION} WHERE kind='registration' AND email=$1 ORDER BY created_at DESC`, [email])).rows
      .map((o) => publicRegistration(o, { includeCheckIn: true, admin: true }));
    // Prioritize PAID registrations so an attacker's unpaid PENDING/EXPIRED registration never shadows a paid registration.
    const reg = await one(db,
      `SELECT r.registration_code AS order_code, r.data_json FROM registration_forms r
       JOIN registrations o ON o.code=r.registration_code
       WHERE r.email=$1 AND o.status <> 'EXPIRED'
       ORDER BY CASE WHEN o.package_id='night' THEN 1 ELSE 0 END, CASE o.status WHEN 'PAID' THEN 0 WHEN 'REVIEW' THEN 1 ELSE 2 END, r.created_at DESC
       LIMIT 1`,
      [email]
    );
    const paidReg = savedRegistrations.find((o) => o.kind === "registration" && o.status === "PAID" && o.checkIn);
    return {
      email,
      orders: savedRegistrations,
      registration: reg ? { orderCode: reg.order_code, data: JSON.parse(reg.data_json) } : null,
      checkIn: paidReg ? paidReg.checkIn : null
    };
  }

  /* ---------- manual confirmation (bank transfer, domestic and IDG) ---------- */
  const PROOF = "EXISTS (SELECT 1 FROM registration_files f WHERE f.registration_code = registrations.code AND f.kind='payment_proof')";
  const ADMIN_STAGES = {
    in_review: `status='PENDING' AND NOT ${PROOF} AND reviewed_at IS NULL`,
    awaiting_payment: `status='PENDING' AND NOT ${PROOF} AND reviewed_at IS NOT NULL`,
    proof_submitted: `status='PENDING' AND ${PROOF}`,
    paid: "status='PAID'",
    expired: "status='EXPIRED'",
    /* PENDING, approved and past its due moment. The due moment depends on the round (VN) or the approval time (IDG), so SQL only
       pre-selects approved unpaid registrations and STAGE_FILTER finishes the job. */
    overdue: "status='PENDING' AND reviewed_at IS NOT NULL",
    /* Pending cancellation requests, any stage, oldest request first (see ADMIN_REGISTRATION). */
    cancel_requested: "cancel_requested_at IS NOT NULL AND cancel_request_decision IS NULL",
    awaiting_confirmation: "status='PENDING'" // legacy filter: every unpaid bank registration
  };
  const STAGE_FILTER = { overdue: (o) => opsFields(o).overdue };
  const ADMIN_REGISTRATION = { cancel_requested: "cancel_requested_at ASC, created_at ASC" };
  const stageRows = (rows, stage) => (STAGE_FILTER[stage] ? rows.filter(STAGE_FILTER[stage]) : rows);
  const { exportRows, exportCsv } = createExport({ db, SELECT_REGISTRATION, ADMIN_STAGES, stageRows, expireStale, registrationData, opsFields });
  /* Badge numbers for the admin page: counts only, no names or codes. Same population as the stage lists (bank registrations). */
  async function adminCounts() {
    await expireStale();
    const rows = (await db.query(`${SELECT_REGISTRATION} WHERE kind='registration' AND payment_method='bank'`)).rows;
    const out = { inReview: 0, awaitingPayment: 0, proofSubmitted: 0, overdue: 0, cancelRequested: 0 };
    for (const o of rows) {
      const st = stageOf(o);
      if (st === "in_review") out.inReview += 1;
      if (st === "awaiting_payment") out.awaitingPayment += 1;
      if (st === "proof_submitted") out.proofSubmitted += 1;
      if (o.status === "PENDING" && o.reviewed_at != null && opsFields(o).overdue) out.overdue += 1;
      if (o.cancel_requested_at != null && !o.cancel_request_decision) out.cancelRequested += 1;
    }
    return out;
  }

  /* Counts and VND sums for the OC finance view. No names, e-mails or registration codes. */
  async function financeSummary() {
    await expireStale();
    const rows = (await db.query(`${SELECT_REGISTRATION} WHERE kind='registration'`)).rows;
    const byStage = {}, paid = { pay2s: 0, manual: 0, unknown: 0 };
    let overdue = 0, latePaid = 0, cancelled = 0;
    const cancelRequests = { pending: 0, approved: 0, declined: 0 };
    for (const o of rows) {
      if (o.cancel_requested_at != null) cancelRequests[cancelStatusOf(o)] += 1;
      const st = stageOf(o);
      byStage[st] = (byStage[st] || 0) + 1;
      if (o.status === "PAID") paid[o.paid_method || "unknown"] += 1;
      const f = opsFields(o);
      if (f.overdue) overdue += 1;
      if (f.latePaid) latePaid += 1;
      if (o.cancelled_at != null) cancelled += 1;
    }
    const adj = (await db.query("SELECT kind, status, count(*)::int AS n, coalesce(sum(amount), 0)::text AS vnd FROM registration_adjustments GROUP BY kind, status")).rows;
    const byKind = {};
    let collectedVnd = 0, refundedVnd = 0;
    for (const r of adj) {
      (byKind[r.kind] ||= {})[r.status] = r.n;
      if (r.kind === "late_fine" && r.status === "collected") collectedVnd += Number(r.vnd);
      if (r.status === "refunded") refundedVnd += Number(r.vnd);
    }
    return {
      orders: { total: rows.length, byStage, paid: { pay2s: paid.pay2s, manual: paid.manual, unknown: paid.unknown }, overdue, latePaid, cancelled, cancelRequests },
      adjustments: { byKind, lateFinesCollectedVnd: collectedVnd, refundedVnd }
    };
  }

  const { dashboard } = createDashboard({ db, SELECT_REGISTRATION, expireStale, now, slots });

  async function slots() {
    await expireStale();
    return Object.fromEntries((await db.query("SELECT deal_id, total - sold AS slots_left FROM deal_slots")).rows.map((r) => [r.deal_id, r.slots_left]));
  }

  const adjustments = createAdjustments({ db, tx, one, now, ruleNow, HttpError, releaseHolds, expireStale });

  const { listAdminRegistrations, confirmManual, sendPaymentMail, approveRegistration, unapproveRegistration, adminEditChoices, adminEditRegistration } = createAdmin({ db, tx, one, now, env, siteUrl, mailer, mailTemplates, adjustments, SELECT_REGISTRATION, ADMIN_STAGES, ADMIN_REGISTRATION, stageRows, opsFields, expireStale, publicRegistration, earlyBirdCfg, earlyBirdLeft, claimEarlySlot });

  /* Choices for the admin registration editor: packages (with who they are for), local entities and the registration types. */
  function registrationOptions() {
    return {
      packages: SITE.packageDefs.map((d) => ({ id: d.id, name: d.name, delegateType: "vn" }))
        .concat([{ id: "idg", name: "International delegate", delegateType: "idg" }]),
      entities: [...(SITE.entities || [])],
      types: ["unlock", "percent", "price", "amount"]
    };
  }

  return { ...adjustments, getSettings, updateSettings, createRegistration, lookupRegistration, lookupRegistrations, approveRegistration, sendPaymentMail, unapproveRegistration, adminEditRegistration, adminEditChoices, pollRegistrationStatus, registrationByPollToken, documentsTicket, registrationByUploadToken, requestLogin, verifyLogin, userFromSession, revokeSession, me, slots, registrationOptions, roundsStatus, cancelRegistration, expireStale, listAdminRegistrations, financeSummary, dashboard, confirmManual, requestCancel, decideCancel, adminCounts, registrationConfig, paymentDetails, registrationForOwner, registrationForAdmin, exportCsv, exportRows, quote };
}
