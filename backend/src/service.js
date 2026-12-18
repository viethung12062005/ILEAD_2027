import crypto from "node:crypto";
import { SITE, packageById } from "./catalog.js";
import { ts, REGISTRATION_COLS } from "./db.js";
import { createAdjustments } from "./adjustments.js";
import { createExport } from "./registration-export.js";
import { createDashboard } from "./registration-dashboard.js";
import { createAdmin } from "./registration-admin.js";
import { createLookup } from "./registration-lookup.js";
import { createLogin } from "./registration-login.js";
import { createPricing } from "./registration-pricing.js";
import { paidState } from "./paid.js";
import { liveSql } from "./registration-live.js";
import { HR_APPROVAL_ROLES, HR_APPROVAL_TEMPLATE_URL } from "./hr-approval.js";
import { buildTransferContent } from "./transfer.js";
import {
  CODE_RE, GROUP_SIZE, HttpError, IDG_FORM, EMAIL_RE, bad, expectedRoleList, groupMemberErrors, isProdEnv, newCode, newGroupCode, normEmail, normId, registrationErrors, sanitizeRegistration, sha, validateRegistrationForm, cleanDiscount,
} from "./registration-validation.js";

import { pkgCurrency, toMajor, pkgAudience, assertAudience, stageOf, registrationPkg, dueMsOf, isoOrNull, tierOfItems } from "./registration-helpers.js";
import { insertMemberPayments, memberContents, membersByCode, memberView } from "./group-payments.js";

export { HttpError, CODE_RE, normEmail, GROUP_SIZE, isProdEnv };


export function createService({
  db,
  mailer,
  mailTemplates = null,
  env = {},
  now = () => Date.now(),
  siteUrl = "http://localhost:5170",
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

  const { roundsStatus, assertGroupHasRoom, priceRegistration, discountTiers, discountLeft, claimDiscountSlot, TIER_ORDER, quote } = createPricing({ db, one, ruleNow, now });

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

  /* ---------- status model ----------
     Statuses: IN_REVIEW, REJECTED, AWAITING_PAYMENT, PAID, CANCELLED, EXPIRED. Every change of status goes through transition() below, inside
     the caller's transaction, and writes one row to registration_status_log. Nothing here sends mail. */
  const TRANSITIONS = {
    approve: { from: ["IN_REVIEW"], to: "AWAITING_PAYMENT" },
    unapprove: { from: ["AWAITING_PAYMENT"], to: "IN_REVIEW" },
    reject: { from: ["IN_REVIEW"], to: "REJECTED" },
    unreject: { from: ["REJECTED"], to: "IN_REVIEW" },
    confirm: { from: ["AWAITING_PAYMENT"], to: "PAID" },
    cancel: { from: ["IN_REVIEW", "AWAITING_PAYMENT", "PAID"], to: "CANCELLED" },
    expire: { from: ["IN_REVIEW", "AWAITING_PAYMENT"], to: "EXPIRED" }
  };
  /* Statuses that give back the IDG early slot and the promo slots they held. */
  const FREES_SLOTS = new Set(["reject", "cancel", "expire"]);
  const TS_COLS = new Set(["reviewed_at", "rejected_at", "cancelled_at", "paid_at"]);
  const SET_COLS = new Set([...TS_COLS, "reviewed_by", "rejected_by", "reject_reason", "cancelled_by", "confirmed_by", "paid_method", "paid_reference", "paid_note"]);

  async function logStatus(q, code, from, to, by, note = null) {
    await q.query("INSERT INTO registration_status_log (registration_code, from_status, to_status, by, at, note) VALUES ($1,$2,$3,$4,to_timestamp($5/1000.0),$6)",
      [code, from, to, String(by || "admin").slice(0, 80), now(), note ? String(note).slice(0, 500) : null]);
  }

  /* The only writer of registrations.status. Locks the row, checks the move against TRANSITIONS, applies `set` (other columns changed by the
     same step, timestamps as epoch ms), frees the IDG early slot for a reject, cancel or expiry, and logs. Returns the row as it was before.
     Refuses with 404 (no such registration) or 409 wrong_state. Releasing promo slots is left to the caller (releaseHolds), which knows the batch. */
  async function transition(q, code, action, { by = "admin", note = null, set = {}, lock = true } = {}) {
    const rule = TRANSITIONS[action];
    if (!rule) throw new Error(`Unknown transition "${action}".`);
    const o = await one(q, `SELECT code, status, items_json FROM registrations WHERE code=$1${lock ? " FOR UPDATE" : ""}`, [code]);
    if (!o) throw new HttpError(404, "Registration not found.", "not_found");
    if (!rule.from.includes(o.status)) throw new HttpError(409, `This registration is ${o.status.toLowerCase().replace(/_/g, " ")}; "${action}" needs ${rule.from.join(" or ").toLowerCase().replace(/_/g, " ")}.`, "wrong_state");
    const cols = ["status=$2"], params = [code, rule.to];
    for (const [k, v] of Object.entries(set)) {
      if (!SET_COLS.has(k)) throw new Error(`transition cannot set ${k}`);
      params.push(v);
      cols.push(TS_COLS.has(k) ? `${k}=${ts(params.length)}` : `${k}=$${params.length}`);
    }
    if (FREES_SLOTS.has(action)) cols.push("idg_early_slot=NULL, idg_discount_tier=NULL");
    await q.query(`UPDATE registrations SET ${cols.join(", ")} WHERE code=$1`, params);
    await logStatus(q, code, o.status, rule.to, by, note);
    return o;
  }

  /* Only a registration still IN_REVIEW expires, after reviewHoldDays (expires_at). An AWAITING_PAYMENT registration never expires: a late payer
     keeps the ID and the IDG Early Bird slot and can still be confirmed (with the late fine). "Overdue" is only a flag. A rejected one never expires. */
  async function expireStale() {
    const t = now();
    await tx(async (q) => {
      const stale = (await q.query(`SELECT code FROM registrations WHERE status='IN_REVIEW' AND expires_at < ${ts(1)} ORDER BY code FOR UPDATE`, [t])).rows.map((r) => r.code);
      const freed = [];
      for (const code of stale) freed.push(await transition(q, code, "expire", { by: "system", note: "expired", lock: false }));
      if (freed.length) await releaseHolds(q, freed);
    });
  }

  /* Payment deadline and how the registration was paid. OC (admin) output only: never part of a public or delegate answer (publicRegistration adds
     it only for ops: true, which the admin routes set; /api/me uses admin: true for its own registrations and must not show it). */
  const opsFields = (o) => {
    const due = dueMsOf(o), { overdue, latePaid } = paidState(o, due, ruleNow());
    return {
      dueAt: due == null ? null : new Date(due).toISOString(), overdue, latePaid,
      paidMethod: o.paid_method || null, paidReference: o.paid_reference || null, paidNote: o.paid_note || null,
      rejectedAt: isoOrNull(o.rejected_at), rejectedBy: o.rejected_by || null, rejectReason: o.reject_reason || null,
      cancelledBy: o.cancelled_by || null,
      paidMailAt: isoOrNull(o.paid_mail_at), paidMailBy: o.paid_mail_by || null
    };
  };
  /* What the delegate sees of the OC review. A rejected or cancelled registration shows only its state, never a reason. */
  const REVIEW_STATE = { IN_REVIEW: "in_review", AWAITING_PAYMENT: "approved", PAID: "paid", REJECTED: "rejected", CANCELLED: "cancelled", EXPIRED: "expired" };
  const reviewOf = (o) => ({
    state: REVIEW_STATE[o.status] || "in_review",
    reviewedAt: isoOrNull(o.reviewed_at)
  });
  const publicRegistration = (o, { includeCheckIn = false, admin = false, ops = false } = {}) => ({
    code: o.code,
    name: o.name,
    email: o.email,
    items: JSON.parse(o.items_json),
    amount: toMajor(o.amount, registrationPkg(o)),
    amountMinor: o.amount,
    orderCurrency: pkgCurrency(registrationPkg(o)),
    packageId: o.package_id || null,
    /* IDG only: true when the registration was priced at the Early Bird amount (stays true after a cancellation; the slot itself is given back). */
    ...(o.package_id === "idg" ? { earlyBird: JSON.parse(o.items_json).some((l) => l.earlyBird === true) } : {}),
    ...(o.package_id === "idg" && admin ? { discountTier: tierOfItems(o.items_json) } : {}),
    half: o.half_choice || null,
    transferContent: !admin ? null : (o.transfer_content || o.code),
    paymentMethod: o.payment_method || "vietqr",
    provider: o.provider || "mock",
    currency: o.provider_currency || "vnd",
    chargeAmount: o.provider_amount ?? o.amount,
    status: o.status,
    stage: stageOf(o),
    review: reviewOf(o),
    ...(admin ? { reviewedBy: o.reviewed_by || null } : {}),
    ...(ops ? opsFields(o) : {}),
    note: o.note,
    createdAt: o.created_at,
    paidAt: o.paid_at,
    expiresAt: o.expires_at,
    checkIn: (includeCheckIn && o.status === "PAID" && o.checkin_token)
      ? { code: o.code, qrPayload: `ILEAD27:${o.code}:${o.checkin_token}` }
      : null
  });

  /* Is this ID number (normId form) held by a live registration: as its lead, or as member 2 or 3 of a group? */
  const heldByLead = async (q, idKey) => Boolean(await one(q, `SELECT 1 FROM registration_forms r JOIN registrations o ON o.code=r.registration_code WHERE ${liveSql("o")}
      AND lower(regexp_replace(COALESCE((r.data_json::jsonb)->>'id_number',''), '[\\s.-]', '', 'g')) = $1 LIMIT 1`, [idKey]));
  const heldByMember = async (q, idKey) => Boolean(await one(q, `SELECT 1 FROM registration_members om JOIN registrations o ON o.code=om.registration_code WHERE ${liveSql("o")} AND om.id_key=$1 LIMIT 1`, [idKey]));
  const DUPLICATE_ID_MSG = "A registration with this ID number already exists.";

  /* The registering person's e-mail and ID number against the members (2 and 3) of other live group registrations. */
  async function assertNotAnotherGroupsMember(q, idKey) {
    if (idKey && await heldByMember(q, idKey)) throw new HttpError(409, DUPLICATE_ID_MSG, "duplicate_id_number");
  }

  /* The fields of the Personal Information step. The group-only ones are on that step for a Combo 3, on a later step otherwise. */
  const PERSONAL_FIELDS = new Set(["full_name", "email", "phone", "date_of_birth", "gender", "gender_other", "id_number", "id_issue_date", "social_link", "entity",
    "nation", "function", "role", "expected_role", "package", "first_name", "surname", "social_platform", "social_platform_other", "aiesec_country", "citizenship", "lc_oe_ig", "commission"]);
  const GROUP_PERSONAL_FIELDS = new Set(["food_preference", "medical", "room_arrangement", "emergency_contact"]);

  /* Pre-check for the Personal Information step, so a delegate learns there what order creation would refuse. It writes nothing for the
     caller and answers only { field: message } with fixed messages, never stored data. Order creation still runs every check itself. */
  async function checkPersonal(body, audience) {
    const reg = sanitizeRegistration(body?.registration);
    const pkg = packageById(reg.package);
    if (!pkg) throw bad("Unknown package.");
    assertAudience(pkg, audience);
    if (!SITE.registrationOpen) throw new HttpError(409, "Registration is closed.", "closed");
    if (audience !== "intl" && await getUiMode() === "preview") throw new HttpError(409, "Registration has not opened yet.", "registration_preview");
    await expireStale();
    const email = normEmail(body?.customer?.email);
    const group = pkg.groupSize === GROUP_SIZE;
    const idg = pkg.delegateType === "idg";
    if (!group || idg) delete reg.members;
    const all = registrationErrors(reg, pkg, { name: body?.customer?.name, phone: body?.customer?.phone }, group ? groupMemberErrors(reg, pkg, email) : {});
    if (!EMAIL_RE.test(email)) all.email = "Enter a valid e-mail.";
    const fields = {};
    for (const [key, msg] of Object.entries(all)) {
      const field = key.replace(/^members\.\d\./, "");
      if (PERSONAL_FIELDS.has(field) || (group && GROUP_PERSONAL_FIELDS.has(field)) || (idg && field === "tshirt_size")) fields[key] = msg;
    }
    if (!idg) {
      const people = [["id_number", reg.id_number], ...(reg.members || []).slice(0, GROUP_SIZE - 1).map((m, i) => [`members.${i + 1}.id_number`, m.id_number])];
      for (const [key, value] of people) {
        const idKey = normId(value);
        if (!fields[key] && idKey && (await heldByLead(db, idKey) || await heldByMember(db, idKey))) fields[key] = DUPLICATE_ID_MSG;
      }
    }
    return { fields };
  }

  async function createRegistration(body, audience) {
    const paymentMethod = String(body?.paymentMethod || "vietqr").toLowerCase();
    if (!["vietqr", "bank"].includes(paymentMethod)) throw bad("Invalid payment method.");
    const c = body?.customer || {};
    const email = normEmail(c.email);
    let name = String(c.name || "").trim().slice(0, 120);
    if (!EMAIL_RE.test(email)) throw bad("A valid e-mail is required.");
    if (!name) throw bad("Name is required.");
    if (!SITE.registrationOpen) throw new HttpError(409, "Registration is closed.", "closed");
    /* Preview mode (admin switch) refuses the Vietnam form on the server too, not only in the website. IDG and admin-made registrations are not affected. */
    if (audience !== "intl" && await getUiMode() === "preview") throw new HttpError(409, "Registration has not opened yet.", "registration_preview");
    /* Honeypot: a hidden field that people never fill in. Bots that do get the same plain refusal as any bad request. */

    await expireStale();
    const cleanReg = sanitizeRegistration(body.registration);
    if (cleanReg) assertAudience(packageById(cleanReg.package), audience);
    const fullForm = Boolean(cleanReg && cleanReg.form === "v2");
    if (cleanReg) delete cleanReg.form;
    if (cleanReg) cleanDiscount(cleanReg, fullForm && packageById(cleanReg.package)?.delegateType === "idg");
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
      if (!String(cleanReg.social_platform || "").split(",").map((x) => x.trim()).includes("Other")) delete cleanReg.social_platform_other;
      if (cleanReg.join_fully !== "other") delete cleanReg.join_fully_reason;
    }
    if (fullForm) {
      let extra = {};
      if (groupRegistration) {
        if ((cleanReg.members || []).length !== GROUP_SIZE - 1) {
          throw new HttpError(400, "A Combo 3 needs the details of all 3 members.", "group_invalid", { members: "Add the other 2 members." });
        }
        extra = groupMemberErrors(cleanReg, p0, email);
      }
      if (p0) validateRegistrationForm(cleanReg, p0, { name, phone: c.phone }, extra);
      cleanReg.form = "v2";
      cleanReg.consent_at = new Date(now()).toISOString();
      cleanReg.full_name = name;
      cleanReg.email = email;
      if (c.phone) cleanReg.phone = String(c.phone).trim().slice(0, 30);
    }
    const { amount, lines, pkg } = await priceRegistration(cleanReg, { group: groupRegistration });
    if (groupRegistration) cleanReg.group_code = newGroupCode();
    const transfer = pkg
      ? buildTransferContent({ pkg, name, lc: cleanReg.entity, fn: cleanReg.function || cleanReg.role, nation: cleanReg.nation, vatInvoice: cleanReg.vat_invoice })
      : null;

    const storedMethod = "bank", provider = "manual", providerCurrency = "vnd", initProviderRef = null;
    const providerAmount = amount;
    const ttlMin = Math.round((Number(SITE.reviewHoldDays) || 60) * 1440);
    const t = now();

    const pollToken = crypto.randomBytes(32).toString("hex");
    const savedRegistration = await tx(async (q) => {
      /* The old SQLite writer lock made these read-then-write checks safe. Here they are serialised per e-mail (pending-registration
         limits) and, for policy transfer content, across all registrations. Always taken in this registration, so no deadlock.
         The slot claims themselves do not rely on these locks: each is one conditional UPDATE. */
      if (fullForm) {
        /* Duplicate registrations (same e-mail or same national ID number, ignoring case, spaces, dots and dashes) among live registrations.
           Locks are taken in sorted registration; the messages never repeat the data. */
        const idKey = normId(cleanReg.id_number);
        const lockKeys = [`ilead:reg-email:${email}`];
        if (idKey) lockKeys.push(`ilead:reg-id:${idKey}`); // IDG has no ID number: only the e-mail is checked
        if (groupRegistration) for (const m of cleanReg.members) lockKeys.push(`ilead:reg-email:${m.email}`, `ilead:reg-id:${normId(m.id_number)}`);
        for (const k of [...new Set(lockKeys)].sort()) await q.query("SELECT pg_advisory_xact_lock(hashtext($1))", [k]);
        /* One e-mail may register more than one person (an OC or a friend registers for others), so the e-mail is not checked. */
        if (idKey && await heldByLead(q, idKey)) throw new HttpError(409, DUPLICATE_ID_MSG, "duplicate_id_number");
      }
      if (groupRegistration) {
        /* Same checks for members 2 and 3, against lead registrations and other groups' members. Locks sorted, taken before any read. */
        for (const [i, m] of cleanReg.members.entries()) {
          const idKey = normId(m.id_number);
          if (await heldByLead(q, idKey) || await heldByMember(q, idKey)) {
            throw new HttpError(409, `Member ${i + 1}: a registration with this ID number already exists.`, "duplicate_id_number", { [`members.${i + 1}.id_number`]: DUPLICATE_ID_MSG });
          }
        }
        /* The lead's ID against earlier groups' members too. */
        await assertNotAnotherGroupsMember(q, normId(cleanReg.id_number));
      } else if (fullForm) {
        await assertNotAnotherGroupsMember(q, normId(cleanReg.id_number));
      }
      if (transfer) await q.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["ilead:transfer-content"]);
      if (pkg?.groupSize && cleanReg.group_code) {
        // The member cap must hold under concurrency: one lock per group code, then count on this transaction's connection.
        await q.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`ilead:group:${cleanReg.group_code}`]);
        await assertGroupHasRoom(q, cleanReg.group_code);
      }
      let code; do { code = newCode(); } while (await one(q, "SELECT 1 FROM registrations WHERE code=$1", [code]));
      let tc = transfer, contents = null, matchKeys = null;
      const taken = new Set();
      if (tc) {
        // Two pending registrations with the same policy content (same name, package) could not be told apart: add the registration code to the newer one.
        for (const r of (await q.query("SELECT match_keys FROM registrations WHERE status IN ('IN_REVIEW','AWAITING_PAYMENT') AND match_keys IS NOT NULL")).rows) for (const k of JSON.parse(r.match_keys)) taken.add(k);
        if (tc.keys.some((k) => taken.has(k))) tc = { content: `${tc.content} ${code}`, keys: tc.keys.map((k) => k + code) };
      }
      matchKeys = tc?.keys || null;
      if (groupRegistration) {
        const max = Number(SITE.transfer?.qrMaxLength) || 50;
        const own = memberContents({ pkg, code, lead: tc, members: cleanReg.members, vatInvoice: cleanReg.vat_invoice, max, taken });
        contents = own.contents; matchKeys = own.keys;
      }
      await q.query(
        `INSERT INTO registrations (code,email,name,phone,items_json,amount,status,created_at,expires_at,payment_method,provider,provider_ref,provider_currency,provider_amount,poll_token_hash,package_id,voucher_code,half_choice,transfer_content,match_keys)
         VALUES ($1,$2,$3,$4,$5,$6,'IN_REVIEW',${ts(7)},${ts(8)},$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
        [code, email, name, String(c.phone || "").slice(0, 30), JSON.stringify(lines), amount, t, t + ttlMin * 60000, storedMethod, provider,
          initProviderRef, providerCurrency, providerAmount, sha(pollToken),
          pkg.id, null, cleanReg.half ?? null,
          tc ? tc.content : null, matchKeys ? JSON.stringify(matchKeys) : null]
      );
      await logStatus(q, code, null, "IN_REVIEW", "delegate", "registered");
      await q.query(`INSERT INTO registration_forms (registration_code,email,data_json,created_at) VALUES ($1,$2,$3,${ts(4)})`, [code, email, JSON.stringify(cleanReg), t]);
      if (groupRegistration) {
        for (const [i, m] of cleanReg.members.entries()) {
          await q.query("INSERT INTO registration_members (registration_code, position, email, id_key) VALUES ($1,$2,$3,$4)", [code, i + 2, m.email, normId(m.id_number)]);
        }
        await insertMemberPayments(q, code, amount, contents);
      }
      return one(q, `${SELECT_REGISTRATION} WHERE code=$1`, [code]);
    });

    const NEXT = "Thank you. The OC team will review your registration form. If it passes, you will receive an e-mail with a QR code for your exact registration. Do not transfer any money before you receive that e-mail.";
    const updated = await one(db, `${SELECT_REGISTRATION} WHERE code=$1`, [savedRegistration.code]);
    return { order: publicRegistration(updated), pollToken, next: NEXT };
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
  /* Public registration page mode: "preview" (first page only, no Continue, registrations refused) or "open". No row means open. */
  async function getUiMode() {
    const r = (await db.query("SELECT value FROM app_settings WHERE key='registration_ui_mode'")).rows[0];
    return r?.value === "preview" ? "preview" : "open";
  }
  async function setUiMode(mode, by) {
    if (mode !== "preview" && mode !== "open") throw new HttpError(400, "Mode must be preview or open.", "validation_failed", { uiMode: "Choose preview or open." });
    await db.tx(async (q) => {
      const old = (await q.query("SELECT value FROM app_settings WHERE key='registration_ui_mode' FOR UPDATE")).rows[0]?.value ?? null;
      await q.query("INSERT INTO app_settings (key, value, updated_at) VALUES ('registration_ui_mode', $1, now()) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=now()", [mode]);
      await q.query("INSERT INTO app_settings_log (key, old_value, new_value, by_user) VALUES ('registration_ui_mode', $1, $2, $3)", [old, mode, String(by || "admin").slice(0, 80)]);
    });
    return { uiMode: mode };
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
          hrApproval: { roles: HR_APPROVAL_ROLES.idg, templateUrl: HR_APPROVAL_TEMPLATE_URL },
          bookletUrl: settings.bookletUrlIdg, feePolicyUrl: env.IDG_FEE_POLICY_URL || IDG_FORM.feePolicyUrl || ""
        },
        packages,
        /* Information-only payment step: no bank, QR or account is ever sent. IDG pays after the OC review, using the confirmation e-mail. */
        payment: { dueDaysAfterEmail: Number(SITE.idg.bankHoldDays) || 7, lateFineVnd: SITE.idg.lateFineVnd, lateFineUsdApprox: SITE.idg.lateFineUsdApprox || 0, feeVnd: SITE.idg.feeVnd, feeUsd: SITE.idg.feeUsd || 0, feePolicyUrl: env.IDG_FEE_POLICY_URL || IDG_FORM.feePolicyUrl || "" },
        uploads: { idg: { kinds: ["id_front", "passport", "portrait", "newbie_letter"], maxBytes: 10 * 1024 * 1024, types: ["image/jpeg", "image/png", "application/pdf"] },
          hrApproval: { kind: "hr_approval", maxFiles: 1, maxBytes: 10 * 1024 * 1024, types: ["application/pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"] }},
        ...roundsStatus("intl")
      };
    }
    if (audience === "vn") {
      /* A delegate sees the deadline of the round that is open now, not the other rounds. */
      const openNow = SITE.registrationOpen ? SITE.openRoundIds(ruleNow()) : [];
      const uiMode = await getUiMode();
      return {
        region: "vn",
        uiMode,
        bookletUrls: { vn: settings.bookletUrlVn },
        form: {
          functions: rf.functions || [], roles: rf.roles || [], expectedRoles: expectedRoleList(), expectedTerm: rf.expectedTerm || "",
          genders: rf.genders || [], rooms: rf.rooms || [], tshirtSizes: rf.tshirtSizes || [], entities: SITE.entities || [],
          southEntities: rf.southEntities || [], maxTextLength: rf.maxTextLength || 2000,
          hrApproval: { roles: HR_APPROVAL_ROLES.vn, templateUrl: HR_APPROVAL_TEMPLATE_URL }
        },
        packages,
        halves: SITE.halves.map((h) => ({ id: h.id, name: h.name, dates: h.dates })),
        /* Information-only payment step: deadlines per round (Delegation Fee Policy) and the late fine. No bank, QR or account is ever sent. */
        payment: { feeDeadlines: ((SITE.feeDeadlines || {}).rounds || []).map((r) => ({ id: r.id, name: r.name, roundIds: r.roundIds, deadline: r.deadline, label: r.label, open: (r.roundIds || []).some((id) => openNow.includes(id)) })), lateFineVnd: (SITE.feeDeadlines || {}).lateFineVnd || 0, feePolicyUrl: SITE.feePolicyUrlVn || "" },
        group: { size: GROUP_SIZE, memberFileKinds: { 2: ["id_front_2", "id_back_2"], 3: ["id_front_3", "id_back_3"] } },
        uploads: { idPhoto: { kinds: ["id_front", "id_back"], maxFiles: 5, maxBytes: 10 * 1024 * 1024, types: ["image/jpeg", "image/png", "application/pdf"] },
          hrApproval: { kind: "hr_approval", memberKinds: { 2: "hr_approval_2", 3: "hr_approval_3" }, maxFiles: 1, maxBytes: 10 * 1024 * 1024, types: ["application/pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"] },
          portrait: { kind: "portrait", memberKinds: { 2: "portrait_2", 3: "portrait_3" }, maxFiles: 1, maxBytes: 10 * 1024 * 1024, types: ["image/jpeg", "image/png"] }},
        ...roundsStatus("vn")
      };
    }
    throw new HttpError(403, "region_required", "region_required");
  }

  const { paymentDetails, registrationData, registrationForOwner, registrationForAdmin, lookupRegistration, documentsTicket, registrationByUploadToken, registrationByPollToken, pollRegistrationStatus, lookupRegistrations } = createLookup({ db, one, expireStale, SELECT_REGISTRATION, publicRegistration, reviewOf });


  const { requestLogin, verifyLogin, userFromSession, revokeSession } = createLogin({ db, mailer, now, siteUrl, tx, one });
  async function me(email) {
    await expireStale();
    const mine = (await db.query(`${SELECT_REGISTRATION} WHERE email=$1 OR code IN (SELECT registration_code FROM registration_members WHERE lower(email)=lower($1)) ORDER BY created_at DESC`, [email])).rows;
    const groups = await membersByCode(db, mine.map((o) => o.code));
    /* The registering member of a Combo 3 sees their own share only, like the other two. */
    const savedRegistrations = mine.map((o) => {
      const pub = publicRegistration(o, { includeCheckIn: true, admin: true });
      const m = groups.get(o.code)?.find((member) => member.email?.toLowerCase() === email.toLowerCase());
      return m ? memberView(pub, m) : pub;
    });
    // Prioritize PAID registrations so an attacker's unpaid registration never shadows a paid registration.
    const rank = "CASE o.status WHEN 'PAID' THEN 0 WHEN 'AWAITING_PAYMENT' THEN 1 ELSE 2 END";
    let reg = await one(db,
      `SELECT r.registration_code AS order_code, r.data_json FROM registration_forms r
       JOIN registrations o ON o.code=r.registration_code
       WHERE r.email=$1 AND ${liveSql("o")}
       ORDER BY ${rank}, r.created_at DESC
       LIMIT 1`,
      [email]
    );
    /* Members 2 and 3 of a Combo 3 get their own answers only, never the registering member's. */
    if (!reg) {
      const m = await one(db,
        `SELECT m.registration_code AS order_code, m.position, r.data_json FROM registration_members m
         JOIN registrations o ON o.code=m.registration_code
         JOIN registration_forms r ON r.registration_code=m.registration_code
         WHERE lower(m.email)=lower($1) AND ${liveSql("o")}
         ORDER BY ${rank}, r.created_at DESC
         LIMIT 1`,
        [email]
      );
      const own = m && JSON.parse(m.data_json).members?.[m.position - 2];
      if (own) reg = { order_code: m.order_code, data_json: JSON.stringify(own) };
    }
    const paidReg = savedRegistrations.find((o) => o.status === "PAID" && o.checkIn);
    return {
      email,
      orders: savedRegistrations,
      registration: reg ? { orderCode: reg.order_code, data: JSON.parse(reg.data_json) } : null,
      checkIn: paidReg ? paidReg.checkIn : null
    };
  }

  /* ---------- manual confirmation (bank transfer, domestic and IDG) ---------- */
  /* Admin stages. overdue is a filter only (approved, unpaid, past the due moment); the others are the statuses. Older names stay accepted. */
  const ADMIN_STAGES = {
    in_review: "status='IN_REVIEW'",
    awaiting_payment: "status='AWAITING_PAYMENT'",
    paid: "status='PAID'",
    rejected: "status='REJECTED'",
    cancelled: "status='CANCELLED'",
    expired: "status='EXPIRED'",
    /* The due moment depends on the round (VN) or the approval time (IDG), so SQL only pre-selects awaiting-payment registrations
       and STAGE_FILTER finishes the job. */
    overdue: "status='AWAITING_PAYMENT'"
  };
  const STAGE_ALIAS = { not_passed: "rejected", awaiting_confirmation: "awaiting_payment" };
  const STAGE_FILTER = { overdue: (o) => opsFields(o).overdue };
  const stageRows = (rows, stage) => (STAGE_FILTER[stage] ? rows.filter(STAGE_FILTER[stage]) : rows);
  const { exportRows, exportCsv } = createExport({ db, SELECT_REGISTRATION, ADMIN_STAGES, STAGE_ALIAS, stageRows, expireStale, registrationData, opsFields });
  async function adminCounts() {
    await expireStale();
    const rows = (await db.query(`${SELECT_REGISTRATION}`)).rows;
    const out = { inReview: 0, awaitingPayment: 0, paid: 0, rejected: 0, cancelled: 0, expired: 0, overdue: 0 };
    for (const o of rows) {
      const st = stageOf(o);
      if (st === "in_review") out.inReview += 1;
      if (st === "awaiting_payment") out.awaitingPayment += 1;
      if (st === "paid") out.paid += 1;
      if (st === "rejected") out.rejected += 1;
      if (st === "cancelled") out.cancelled += 1;
      if (st === "expired") out.expired += 1;
      if (o.status === "AWAITING_PAYMENT" && opsFields(o).overdue) out.overdue += 1;
    }
    return out;
  }

  const { dashboard, financeTotals } = createDashboard({ db, SELECT_REGISTRATION, expireStale, now, slots, opsFields, discountTiers, discountLeft, TIER_ORDER });

  /* Counts and VND sums for the OC finance view. No names, e-mails or registration codes. */
  async function financeSummary() {
    await expireStale();
    const rows = (await db.query(`${SELECT_REGISTRATION}`)).rows;
    const byStage = {}, paid = { pay2s: 0, manual: 0, unknown: 0 };
    let overdue = 0, latePaid = 0, cancelled = 0;
    for (const o of rows) {
      const st = stageOf(o);
      byStage[st] = (byStage[st] || 0) + 1;
      if (o.status === "PAID") paid[o.paid_method || "unknown"] += 1;
      const f = opsFields(o);
      if (f.overdue) overdue += 1;
      if (f.latePaid) latePaid += 1;
      if (o.status === "CANCELLED") cancelled += 1;
    }
    const adj = (await db.query("SELECT kind, status, count(*)::int AS n FROM registration_adjustments GROUP BY kind, status")).rows;
    const byKind = {};
    for (const r of adj) {
      const k = (byKind[r.kind] ||= {}); k[r.status] = (k[r.status] || 0) + r.n;
    }
    const money = await financeTotals();
    return {
      orders: { total: rows.length, byStage, paid: { pay2s: paid.pay2s, manual: paid.manual, unknown: paid.unknown }, overdue, latePaid, cancelled },
      adjustments: {
        byKind,
        lateFinesCollectedVnd: money.lateFinesCollectedVnd,
        cancellationFeesCollectedVnd: money.cancellationFeesCollectedVnd,
        refundedVnd: money.refundedVnd
      },
      money
    };
  }

  async function slots() {
    await expireStale();
    return Object.fromEntries((await db.query("SELECT deal_id, total - sold AS slots_left FROM deal_slots")).rows.map((r) => [r.deal_id, r.slots_left]));
  }

  const adjustments = createAdjustments({ db, tx, one, now, ruleNow, HttpError, releaseHolds, expireStale });

  const { listAdminRegistrations, getAdminRegistration, confirmManual, confirmMember, sendPaymentMail, sendPaidMail, sendResultMail, approveRegistration, unapproveRegistration, rejectRegistration, unrejectRegistration, cancelRegistrationByAdmin, adminEditChoices, adminEditRegistration } = createAdmin({ db, tx, one, now, env, siteUrl, mailer, mailTemplates, adjustments, SELECT_REGISTRATION, ADMIN_STAGES, STAGE_ALIAS, stageRows, opsFields, expireStale, publicRegistration, discountTiers, discountLeft, claimDiscountSlot, TIER_ORDER, transition, releaseHolds });

  /* Choices for the admin registration editor: packages (with who they are for), local entities and the registration types. */
  function registrationOptions() {
    return {
      packages: SITE.packageDefs.map((d) => ({ id: d.id, name: d.name, delegateType: "vn" }))
        .concat([{ id: "idg", name: "International delegate", delegateType: "idg" }]),
      entities: [...(SITE.entities || [])],
      types: ["unlock", "percent", "price", "amount"]
    };
  }

  return { ...adjustments, getUiMode, setUiMode, getSettings, updateSettings, createRegistration, checkPersonal, lookupRegistration, lookupRegistrations, approveRegistration, sendPaymentMail, sendResultMail, unapproveRegistration, adminEditRegistration, adminEditChoices, pollRegistrationStatus, registrationByPollToken, documentsTicket, registrationByUploadToken, requestLogin, verifyLogin, userFromSession, revokeSession, me, slots, registrationOptions, roundsStatus, expireStale, listAdminRegistrations, getAdminRegistration, financeSummary, dashboard, confirmManual, confirmMember, sendPaidMail, rejectRegistration, unrejectRegistration, cancelRegistrationByAdmin, adminCounts, registrationConfig, paymentDetails, registrationForOwner, registrationForAdmin, exportCsv, exportRows, quote };
}
