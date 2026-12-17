import crypto from "node:crypto";
import { SITE, packageById, resultMailVars } from "./catalog.js";
import { ts, ms, REGISTRATION_COLS } from "./db.js";
import { liveSql } from "./registration-live.js";
import { buildTransferContent } from "./transfer.js";
import { qrGif, vietQrPayload, vietqrConfig, idgBankConfig, qrMemo } from "./vietqr.js";
import { renderMail, formatVnd } from "./mail_template.js";
import { GROUP_SIZE, HttpError, MEMBER_FIELDS, REG_FIELDS, bad, normId } from "./registration-validation.js";
import { priceMinorOf, toMajor, isIdgPkg, pkgCurrency, stageOf, isoOrNull, optText, reviewerName, vatRequested, tierOfItems } from "./registration-helpers.js";

const TIER_NAMES = { standard: "Standard", disc25: "Discount 25%", disc15: "Discount 15%" };

/* OC actions on a registration: the stage lists, manual payment confirmation, approval, the payment e-mail and the admin editor. */
export function createAdmin({ db, tx, one, now, env, siteUrl, mailer, mailTemplates, adjustments, SELECT_REGISTRATION, ADMIN_STAGES, STAGE_ALIAS, stageRows, opsFields, expireStale, publicRegistration, discountTiers, discountLeft, claimDiscountSlot, TIER_ORDER, transition, releaseHolds }) {
  /* filters: { overdue: true } keeps only approved, unpaid registrations past their due moment (a computed flag, nothing expires);
     { vat: "requested_missing" | "attached" | "none" } filters on the VAT document of paid registrations (attached = vat_document_at is set). */
  const VAT_FILTERS = ["requested_missing", "attached", "none"];
  async function listAdminRegistrations(stageIn = "in_review", filters = {}) {
    if (filters.vat !== undefined && !VAT_FILTERS.includes(filters.vat)) throw bad("\"vat\" must be requested_missing, attached or none.");
    await expireStale();
    const stage = STAGE_ALIAS[stageIn] || stageIn;
    if (!Object.hasOwn(ADMIN_STAGES, stage)) throw bad("Unknown stage filter.");
    let rows = stageRows((await db.query(`${SELECT_REGISTRATION} WHERE ${ADMIN_STAGES[stage]} ORDER BY created_at ASC`)).rows, stage);
    if (filters.overdue) rows = rows.filter((o) => opsFields(o).overdue === true);
    const forms = new Map((await db.query("SELECT registration_code, data_json FROM registration_forms WHERE registration_code = ANY($1::text[])", [rows.map((o) => o.code)])).rows.map((r) => [r.registration_code, r.data_json]));
    const vatOf = (o) => {
      const requested = vatRequested(forms.get(o.code) ? JSON.parse(forms.get(o.code)) : {}), attached = o.vat_document_at != null;
      return { requested, attached, filter: attached ? "attached" : requested && o.status === "PAID" ? "requested_missing" : "none" };
    };
    if (filters.vat) rows = rows.filter((o) => vatOf(o).filter === filters.vat);
    const counts = await adjustments.adjustmentCounts(rows.map((o) => o.code));
    return Promise.all(rows.map(async (o) => {
      const data = forms.get(o.code) ? JSON.parse(forms.get(o.code)) : {};
      const vat = vatOf(o);
      return {
        code: o.code, status: stageOf(o), stage: stageOf(o), name: o.name, email: o.email, nation: data.nation || "",
        packageId: o.package_id || null, amount: o.amount, currency: "VND", amountMinor: o.amount,
        transferContent: o.transfer_content || o.code, createdAt: o.created_at, expiresAt: o.expires_at, paidAt: o.paid_at,
        reviewedAt: isoOrNull(o.reviewed_at), reviewedBy: o.reviewed_by || null,
        cancelledAt: o.cancelled_at || null, rejectedAt: o.rejected_at || null, paymentMailCount: o.payment_mail_count, paymentMailAt: isoOrNull(o.payment_mail_at),
        ...(o.package_id === "idg" ? { earlyBird: JSON.parse(o.items_json).some((l) => l.earlyBird === true), discountTier: tierOfItems(o.items_json) } : {}),
        adjustments: counts.get(o.code) || { total: 0, active: 0 }, confirmedBy: o.confirmed_by || null, note: o.note,
        ...opsFields(o), vatRequested: vat.requested, vatAttached: vat.attached, vatDocumentAt: isoOrNull(o.vat_document_at)
      };
    }));
  }

  /* body: { by (80), reference (120), note (500), override }. Unknown fields are refused. A plain string is read as "by" (older callers).
     Paying is the AWAITING_PAYMENT -> PAID step. override: true also approves a registration that is still in review (two logged steps).
     No mail is sent: the "payment confirmed" mail is its own action (sendPaidMail). */
  const CONFIRM_FIELDS = ["by", "reference", "note", "override"];
  async function confirmManual(code, body) {
    const b = typeof body === "string" ? { by: body } : (body ?? {});
    if (typeof b !== "object" || Array.isArray(b)) throw bad("Send a JSON object.");
    for (const k of Object.keys(b)) if (!CONFIRM_FIELDS.includes(k)) throw bad(`Unknown field "${k.slice(0, 40)}".`);
    const confirmedBy = optText(b.by, "by", 80), reference = optText(b.reference, "reference", 120), payNote = optText(b.note, "note", 500);
    if (b.override !== undefined && typeof b.override !== "boolean") throw bad("\"override\" must be true or false.");
    await expireStale();
    const c = String(code || "").toUpperCase();
    await tx(async (q) => {
      const o = await one(q, "SELECT code, status FROM registrations WHERE code=$1 FOR UPDATE", [c]);
      if (!o) throw new HttpError(404, "Registration not found.", "not_found");
      if (o.status === "PAID") throw new HttpError(409, "This registration is already paid.", "already_paid");
      if (o.status === "IN_REVIEW") {
        if (b.override !== true) throw new HttpError(409, "This registration was never approved. Approve it first, or send override: true.", "not_approved");
        await transition(q, c, "approve", { by: confirmedBy || "admin", note: "approved by override", set: { reviewed_at: now(), reviewed_by: confirmedBy } });
      }
      await transition(q, c, "confirm", {
        by: confirmedBy || "admin", note: reference,
        set: { paid_at: now(), confirmed_by: confirmedBy, paid_method: "manual", paid_reference: reference, paid_note: payNote }
      });
      await q.query("UPDATE registrations SET checkin_token=$2, note=$3 WHERE code=$1", [c, crypto.randomBytes(16).toString("hex"), "Confirmed manually by an administrator."]);
    });
    return publicRegistration(await one(db, `${SELECT_REGISTRATION} WHERE code=$1`, [c]), { admin: true, ops: true });
  }

  /* Who is paid and the matching mail variables. International delegates pay their own account and never the domestic one. */
  function payee(packageId) {
    const pkg = packageId ? packageById(packageId) : null;
    if (pkg?.delegateType !== "idg") return { cfg: vietqrConfig(env, SITE.bank), extra: {} };
    const cfg = idgBankConfig(env);
    if (!cfg.accountNo) throw new HttpError(409, "The bank account for international delegates is not set up.", "idg_bank_off");
    const usd = Number(SITE.idg?.feeUsd) > 0 ? ` ($${SITE.idg.feeUsd})` : "";
    return { cfg, extra: { idg: { fee: `${Number(SITE.idg?.feeVnd).toLocaleString("de-DE")} VND${usd}` }, swift: cfg.swift } };
  }

  /* Payment mail is a separate, confirmed admin action for approved registrations. */
  async function sendPaymentMail(code, by, templateKey = "payment_request") {
    await expireStale();
    const c = String(code || "").toUpperCase();
    return tx(async (q) => {
    const o = await one(q, "SELECT code, status, reviewed_at, name, email, amount, package_id, transfer_content FROM registrations WHERE code=$1 FOR UPDATE", [c]);
    if (!o) throw new HttpError(404, "Registration not found.", "not_found");
    if (o.status === "IN_REVIEW") throw new HttpError(409, "This registration must be approved before a payment link can be sent.", "not_approved");
    if (o.status !== "AWAITING_PAYMENT") throw new HttpError(409, "This registration cannot receive a payment e-mail.", "mail_not_applicable");
    /* The QR is built here from our own bank account, the amount and the registration's transfer content. No network call, no gateway. */
    if (!mailTemplates) throw new HttpError(409, "The mail templates are not set up.", "mail_off");
    const { cfg, extra } = payee(o.package_id);
    const memo = qrMemo(o.transfer_content || o.code, Number(SITE.transfer?.qrMaxLength) || 50, o.code);
    const qrData = extra.idg ? null : vietQrPayload({ bankId: cfg.bankId, accountNo: cfg.accountNo, amount: o.amount, memo });
    const bank = cfg.bankId, account = cfg.accountNo;
    const tpl = await mailTemplates.get(templateKey);
    const stage = templateKey === "payment_request" ? {} : resultMailVars();
    const mail = renderMail(tpl, { ...stage, name: o.name, code: o.code, amount: formatVnd(o.amount), memo, bank, account, holder: cfg.accountName, ...extra }, { qr: qrData ? qrGif(qrData) : null, siteUrl, templateKey });
    await mailer.send({ to: o.email, subject: mail.subject, text: mail.text, html: mail.html, images: mail.images });
    const sentAt = now();
    const updated = await one(q, `UPDATE registrations SET payment_mail_at=${ts(1)}, payment_mail_count=payment_mail_count+1 WHERE code=$2 RETURNING payment_mail_count`, [sentAt, o.code]);
    await q.query(`INSERT INTO registration_edits (registration_code, at, by_user, kind, changes) VALUES ($1,${ts(2)},$3,'payment_mail',$4)`, [o.code, sentAt, String(by || "admin").slice(0, 80), JSON.stringify({ sent: true })]);
    return { sent: true, count: updated.payment_mail_count, to: o.email, memo, sentAt: new Date(sentAt).toISOString() };
    });
  }

  /* "Payment confirmed" mail: a separate, confirmed admin action for a PAID registration (confirming a payment never sends it). The sent time,
     the actor and a registration_edits row are recorded, like the payment mail. */
  async function sendPaidMail(code, by) {
    const c = String(code || "").toUpperCase();
    return tx(async (q) => {
      const o = await one(q, "SELECT code, status, name, email, checkin_token FROM registrations WHERE code=$1 FOR UPDATE", [c]);
      if (!o) throw new HttpError(404, "Registration not found.", "not_found");
      if (o.status !== "PAID") throw new HttpError(409, "Only a paid registration can receive the payment confirmed e-mail.", "not_paid");
      if (!mailTemplates) throw new HttpError(409, "The mail templates are not set up.", "mail_off");
      const tpl = await mailTemplates.get("payment_confirmed");
      const checkinCode = o.checkin_token ? `ILEAD27:${o.code}:${o.checkin_token}` : "";
      const mail = renderMail(tpl, { ...resultMailVars(), name: o.name, code: o.code, checkin_code: checkinCode }, { siteUrl, templateKey: "payment_confirmed" });
      await mailer.send({ to: o.email, subject: mail.subject, text: mail.text, html: mail.html, images: mail.images });
      const sentAt = now(), actor = String(by || "admin").slice(0, 80);
      const updated = await one(q, `UPDATE registrations SET paid_mail_at=${ts(1)}, paid_mail_by=$3, paid_mail_count=paid_mail_count+1 WHERE code=$2 RETURNING paid_mail_count`, [sentAt, o.code, actor]);
      await q.query(`INSERT INTO registration_edits (registration_code, at, by_user, kind, changes) VALUES ($1,${ts(2)},$3,'paid_mail',$4)`, [o.code, sentAt, actor, JSON.stringify({ sent: true })]);
      return { sent: true, count: updated.paid_mail_count, to: o.email, sentAt: new Date(sentAt).toISOString() };
    });
  }

  const reload = async (c) => publicRegistration(await one(db, `${SELECT_REGISTRATION} WHERE code=$1`, [c]), { admin: true, ops: true });

  async function approveRegistration(code, by) {
    const reviewedBy = reviewerName(by);
    await expireStale();
    const c = String(code || "").toUpperCase();
    await tx(async (q) => {
      const st = await one(q, "SELECT status FROM registrations WHERE code=$1", [c]);
      if (st?.status === "PAID") throw new HttpError(409, "This registration is already paid.", "already_paid");
      if (st?.status === "AWAITING_PAYMENT") throw new HttpError(409, "This registration is already approved.", "already_reviewed");
      await transition(q, c, "approve", { by: reviewedBy || "admin", set: { reviewed_at: now(), reviewed_by: reviewedBy } });
    });
    return reload(c);
  }
  /* Undo a mistaken approval while nothing depends on it: still awaiting payment. */
  async function unapproveRegistration(code, by) {
    const who = reviewerName(by);
    await expireStale();
    const c = String(code || "").toUpperCase();
    await tx(async (q) => {
      await transition(q, c, "unapprove", { by: who || "admin", set: { reviewed_at: null, reviewed_by: null } });
    });
    return reload(c);
  }

  /* Reject a registration that is in review: it frees its ID number, its group seat, its IDG early slot and its promo slots at once. The reason is
     internal (never shown to the delegate). No mail is sent. */
  async function rejectRegistration(code, body) {
    const b = body ?? {};
    if (typeof b !== "object" || Array.isArray(b)) throw bad("Send a JSON object.");
    for (const k of Object.keys(b)) if (!["by", "reason"].includes(k)) throw bad(`Unknown field "${k.slice(0, 40)}".`);
    const by = reviewerName(b.by), reason = optText(b.reason, "reason", 500);
    await expireStale();
    const c = String(code || "").toUpperCase();
    await tx(async (q) => {
      const o = await transition(q, c, "reject", { by: by || "admin", note: reason, set: { rejected_at: now(), rejected_by: by, reject_reason: reason } });
      await releaseHolds(q, [o]);
    });
    return reload(c);
  }

  /* Take a rejected registration back to review. Refused when the same ID number has registered again in the meantime. */
  async function unrejectRegistration(code, body) {
    const b = body ?? {};
    if (typeof b !== "object" || Array.isArray(b)) throw bad("Send a JSON object.");
    for (const k of Object.keys(b)) if (!["by"].includes(k)) throw bad(`Unknown field "${k.slice(0, 40)}".`);
    const by = reviewerName(b.by);
    await expireStale();
    const c = String(code || "").toUpperCase();
    await tx(async (q) => {
      const o = await one(q, "SELECT status, package_id, items_json FROM registrations WHERE code=$1 FOR UPDATE", [c]);
      if (o?.status === "REJECTED") {
        if (o.package_id === "idg") {
          const tier = tierOfItems(o.items_json);
          if (tier !== "standard") {
            const slot = await claimDiscountSlot(q, tier);
            if (!slot) throw new HttpError(409, "No discount slot is available.", "early_bird_unavailable");
            await q.query("UPDATE registrations SET idg_early_slot=$2, idg_discount_tier=$3 WHERE code=$1", [c, slot, tier]);
          }
        }
        const f = await one(q, "SELECT data_json FROM registration_forms WHERE registration_code=$1", [c]);
        const keys = [normId(JSON.parse(f?.data_json || "{}").id_number),
          ...(await q.query("SELECT id_key FROM registration_members WHERE registration_code=$1", [c])).rows.map((r) => r.id_key)].filter(Boolean);
        for (const k of [...new Set(keys)].sort()) await q.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`ilead:reg-id:${k}`]);
        for (const k of keys) if (await idTaken(q, k, c)) throw new HttpError(409, "A registration with this ID number already exists.", "duplicate_id_number");
      }
      await transition(q, c, "unreject", { by: by || "admin", set: { rejected_at: null, rejected_by: null, reject_reason: null } });
    });
    return reload(c);
  }

  /* The OC cancels a registration in review, awaiting payment or paid. A reason is required and kept in the status log. Nothing is charged or
     refunded and no mail is sent; the money is recorded as ledger rows for finance to settle by hand:
     - PAID: one pending "refund" row (direction out). Its amount is refundAmount if given, else the suggested tier refund (see
       GET /adjustments suggestions.cancellation), never more than the amount paid. The rest stays with the OC (paid - refund), it is not a row.
       A paid cancel needs payments.manage (ctx.canPay), because it creates a refund for finance.
     - IN_REVIEW / AWAITING_PAYMENT: a pending "cancellation_fee" row (direction in) only when feeAmount is given (or > 0 is chosen from the suggestion).
     The collected amount of a cancelled, paid registration stays collected until its refund row is done (see COLLECTED_SQL). */
  async function cancelRegistrationByAdmin(code, body, ctx = {}) {
    const b = body ?? {};
    if (typeof b !== "object" || Array.isArray(b)) throw bad("Send a JSON object.");
    for (const k of Object.keys(b)) if (!["by", "reason", "feeAmount", "refundAmount"].includes(k)) throw bad(`Unknown field "${k.slice(0, 40)}".`);
    const by = reviewerName(b.by), reason = optText(b.reason, "reason", 500);
    if (!reason) throw bad("\"reason\" is required (1 to 500 characters).");
    const money = (v, name) => {
      if (v === undefined || v === null) return null;
      if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 0 || v > 1e11) throw bad(`"${name}" must be a whole number of VND, 0 or more.`);
      return v;
    };
    const feeIn = money(b.feeAmount, "feeAmount"), refundIn = money(b.refundAmount, "refundAmount");
    await expireStale();
    const c = String(code || "").toUpperCase();
    await tx(async (q) => {
      const cur = await one(q, `SELECT code, status, amount, package_id, ${ms("created_at")} AS created_at FROM registrations WHERE code=$1 FOR UPDATE`, [c]);
      if (!cur) throw new HttpError(404, "Registration not found.", "not_found");
      const paid = cur.status === "PAID";
      if (paid && ctx.canPay === false) throw new HttpError(403, "Cancelling a paid registration creates a refund and needs the payments permission.", "forbidden");
      if (!paid && refundIn !== null && refundIn > 0) throw bad("Nothing was paid, so there is nothing to refund.");
      const sug = adjustments.adjustmentLedger.cancellationSuggestion(cur);
      const refund = paid ? (refundIn ?? sug?.refundAmount ?? 0) : 0;
      if (paid && refund > cur.amount) throw bad("\"refundAmount\" cannot be more than the amount paid.");
      if (paid && feeIn !== null && feeIn !== cur.amount - refund) throw bad("For a paid registration the fee is what is kept: amount paid minus the refund. Send refundAmount only.");
      const o = await transition(q, c, "cancel", { by: by || "admin", note: reason, set: { cancelled_at: now(), cancelled_by: by } });
      await releaseHolds(q, [o]);
      const detail = sug?.tier ? ` (suggested tier ${sug.tier})` : "";
      if (paid && refund > 0) {
        await adjustments.adjustmentLedger.insertRow(q, { code: c, kind: "refund", direction: "out", amount: refund, suggested: sug?.refundAmount ?? null, reason: `Cancellation refund${detail}: ${reason}`.slice(0, 500), by: by || "admin" });
      } else if (!paid && feeIn !== null && feeIn > 0) {
        await adjustments.adjustmentLedger.insertRow(q, { code: c, kind: "cancellation_fee", direction: "in", amount: feeIn, suggested: sug?.feeAmount ?? null, reason: `Cancellation fee${detail}: ${reason}`.slice(0, 500), by: by || "admin" });
      }
    });
    return reload(c);
  }

  /* ---------- admin edit of a registration ----------
     The OC may correct any answer and move the registration to another package at every stage (pending or paid). Rules:
     - the package must have the same delegate type and may not be, or become, a group package (those carry members and a x3 price);
     - while the registration is pending its amount, items and transfer content follow the new package; once it is paid
       the amount follows the new package too and the difference lands in the adjustments backlog (package_topup / package_refund)
       for the OC to settle by hand - the system never moves money;
     - every change is logged in registration_edits (sensitive answers are logged by key name only). */
  const EDIT_BLOCKED = new Set(["package", "half", "group_code", "group_members", "form", "consent", "consent_at", "members"]);
  const SENSITIVE_KEYS = new Set(["id_number", "date_of_birth", "medical", "emergency_contact"]);
  const LEAD_EDITABLE = new Set([...REG_FIELDS].filter((k) => !EDIT_BLOCKED.has(k)));
  const MEMBER_EDITABLE = new Set([...MEMBER_FIELDS]);
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  async function idTaken(q, key, code) {
    if (!key) return false;
    const live = `${liveSql("o")} AND o.code <> $2`;
    return Boolean(await one(q, `SELECT 1 FROM registration_forms r JOIN registrations o ON o.code=r.registration_code WHERE ${live}
         AND lower(regexp_replace(COALESCE((r.data_json::jsonb)->>'id_number',''), '[\\s.-]', '', 'g')) = $1 LIMIT 1`, [key, code])
      || await one(q, `SELECT 1 FROM registration_members om JOIN registrations o ON o.code=om.registration_code WHERE ${live} AND om.id_key=$1 LIMIT 1`, [key, code]));
  }

  /* What the edit window offers: packages the registration may move to (same delegate type, no group package) and the half choices. */
  async function adminEditChoices(codeRaw) {
    const o = await one(db, `SELECT ${REGISTRATION_COLS}, idg_early_slot, idg_discount_tier FROM registrations WHERE code=$1`, [String(codeRaw || "").toUpperCase()]);
    if (!o) throw new HttpError(404, "Registration not found.", "not_found");
    const cur = packageById(o.package_id);
    const type = cur?.delegateType || "vn";
    const fixed = !cur || cur.groupSize === GROUP_SIZE;
    const packages = fixed || type === "idg" ? [] : SITE.packages.filter((p) => (p.delegateType || "vn") === type && p.groupSize !== GROUP_SIZE)
      .map((p) => ({ id: p.id, name: p.name, price: toMajor(priceMinorOf(p), p), currency: pkgCurrency(p), halfChoice: Boolean(p.halfChoice), standalone: Boolean(p.standalone) }));
    /* IDG discount tiers on this registration: only for a live international registration, never in the Vietnam payload.
       `earlyBird` is the old single-tier answer (disc25), kept for older admin pages; `discounts` lists Standard and every configured tier. */
    let earlyBird, discounts;
    const tiers = discountTiers();
    if (isIdgPkg(cur) && Object.keys(tiers).length) {
      const heldTier = o.idg_early_slot != null ? (o.idg_discount_tier || "disc25") : "standard";
      const live = ["IN_REVIEW", "AWAITING_PAYMENT", "PAID"].includes(o.status);
      const baseAmount = toMajor(priceMinorOf(cur), cur);
      const list = [{ id: "standard", name: TIER_NAMES.standard, amount: baseAmount, slots: null, remaining: null, available: live }];
      for (const id of TIER_ORDER) {
        const t = tiers[id];
        if (!t) continue;
        const remaining = await discountLeft(db, id);
        list.push({ id, name: TIER_NAMES[id], amount: toMajor(t.feeVnd, cur), slots: t.slots, remaining, available: live && (heldTier === id || remaining > 0) });
      }
      discounts = { current: heldTier, baseAmount, paid: o.status === "PAID", tiers: list };
      if (tiers.disc25) {
        const active = heldTier === "disc25", remaining = list.find((t) => t.id === "disc25").remaining;
        earlyBird = { eligible: live && (active || remaining > 0), active, remaining, amount: toMajor(tiers.disc25.feeVnd, cur), baseAmount };
      }
    }
    return { packages, halves: SITE.halves.map((h) => ({ id: h.id, name: h.name })), packageLocked: fixed, ...(cur?.groupSize === GROUP_SIZE ? { lockReason: "group" } : {}), ...(earlyBird ? { earlyBird } : {}), ...(discounts ? { discounts } : {}), editableFields: [...LEAD_EDITABLE], memberFields: [...MEMBER_EDITABLE] };
  }

  async function adminEditRegistration(codeRaw, body, by) {
    const code = String(codeRaw || "").toUpperCase();
    if (!body || typeof body !== "object" || Array.isArray(body)) throw bad("Send a JSON object.");
    for (const k of Object.keys(body)) if (!["fields", "members", "package", "half", "earlyBird", "discountTier", "confirm", "note"].includes(k)) throw bad(`Unknown field "${String(k).slice(0, 40)}".`);
    const actor = String(by || "admin").slice(0, 80);
    const note = body.note == null ? null : (String(body.note).trim().slice(0, 500) || null);
    await expireStale();
    const warnings = [];
    let adjustmentId = null, finalData = null;
    await tx(async (q) => {
      const o = await one(q, `${SELECT_REGISTRATION} WHERE code=$1 FOR UPDATE`, [code]);
      if (!o) throw new HttpError(404, "Registration not found.", "not_found");
      if (!["IN_REVIEW", "AWAITING_PAYMENT", "PAID"].includes(o.status)) {
        throw new HttpError(409, "This registration is rejected, expired or cancelled and can no longer be edited.", "not_editable");
      }
      const regRow = await one(q, "SELECT data_json FROM registration_forms WHERE registration_code=$1 FOR UPDATE", [code]);
      const before = regRow?.data_json ? JSON.parse(regRow.data_json) : {};
      const data = structuredClone(before);
      const fieldLog = {};
      const patch = (target, src, allowed, prefix) => {
        if (src == null) return;
        if (typeof src !== "object" || Array.isArray(src)) throw bad("Send the answers as an object.");
        for (const [k, v] of Object.entries(src)) {
          if (!allowed.has(k)) throw bad(`"${String(k).slice(0, 40)}" cannot be edited here.`);
          if (v !== null && !["string", "number", "boolean"].includes(typeof v)) throw bad(`"${k}" has an unsupported value.`);
          let nv = typeof v === "string" ? v.trim().slice(0, 2000) : v;
          if (typeof nv === "number") nv = String(nv);
          if ((k === "full_name" || k === "email") && !nv) throw bad(`"${k}" cannot be empty.`);
          if (k === "email") { nv = nv.toLowerCase(); if (!EMAIL_RE.test(nv)) throw bad("Enter a valid e-mail address."); }
          const was = target[k];
          if (String(was ?? "") === String(nv ?? "")) continue;
          fieldLog[prefix + k] = SENSITIVE_KEYS.has(k) ? "changed" : { from: String(was ?? "").slice(0, 200), to: String(nv ?? "").slice(0, 200) };
          if (nv === null || nv === "") delete target[k]; else target[k] = nv;
        }
      };
      patch(data, body.fields, LEAD_EDITABLE, "");
      const memberIds = [];
      if (body.members != null) {
        if (!Array.isArray(body.members) || !Array.isArray(data.members)) throw bad("This registration has no group members to edit.");
        if (body.members.length > data.members.length) throw bad("Too many members.");
        body.members.forEach((m, i) => { if (m) { patch(data.members[i], m, MEMBER_EDITABLE, `members.${i + 1}.`); memberIds.push(i); } });
      }

      /* Package and half. */
      const cur = packageById(o.package_id);
      const wantPkg = body.package !== undefined && body.package !== o.package_id;
      const wantPrice = wantPkg || body.half !== undefined;
      let target = cur, amount = Number(o.amount), lines = JSON.parse(o.items_json), priced = false;
      let earlyChange = null;
      if (wantPrice) {
        if (!cur || cur.groupSize === GROUP_SIZE || (cur.delegateType || "vn") === "idg") throw new HttpError(409, (cur?.delegateType || "vn") === "idg" ? "An international registration is priced with the discount choice (Standard, Discount 25% or Discount 15%), not a package change." : "The price of a group registration cannot be changed here.", "package_change_not_supported");
        target = wantPkg ? packageById(body.package) : cur;
        if (!target) throw bad("Choose a valid package.");
        if ((target.delegateType || "vn") !== (cur.delegateType || "vn") || target.groupSize === GROUP_SIZE) throw new HttpError(409, "This package cannot be chosen for this registration.", "package_change_not_supported");
        if (target.standalone) for (const k of ["tshirt_size", "half", "group_code", "group_members"]) delete data[k];
        if (!target.tshirt) delete data.tshirt_size; // IDG prices are refused above
        if (target.halfChoice) {
          const half = body.half !== undefined ? body.half : data.half;
          if (!SITE.halves.some((h) => h.id === half)) throw new HttpError(400, "Choose the first half or the second half.", "half_required");
          data.half = half;
        } else delete data.half;
        amount = priceMinorOf(target);
        const line = { id: target.id, name: target.name, price: toMajor(amount, target), currency: pkgCurrency(target), qty: 1 };
        if (data.half) line.half = data.half;
        lines = [line];
        priced = target.id !== cur.id || amount !== Number(o.amount) || (data.half || null) !== (before.half || null);
      }

      /* IDG discount tier on an existing registration: move it to Standard, disc25 or disc15 (body.discountTier), or the old on/off switch
         (body.earlyBird, true = disc25). The old slot is released and the new one claimed under the same advisory lock, in this transaction. The
         registration is repriced; a paid registration gets a package_refund / package_topup adjustment below and needs body.confirm === true
         with discountTier (money is never moved by the system). */
      let discountLog = null;
      if (body.earlyBird !== undefined || body.discountTier !== undefined) {
        if (body.earlyBird !== undefined && body.discountTier !== undefined) throw bad("Send either \"discountTier\" or \"earlyBird\", not both.");
        const legacy = body.discountTier === undefined;
        let want;
        if (legacy) {
          if (typeof body.earlyBird !== "boolean") throw bad("\"earlyBird\" must be true or false.");
          want = body.earlyBird ? "disc25" : "standard";
        } else {
          if (!["standard", ...TIER_ORDER].includes(body.discountTier)) throw bad("\"discountTier\" must be \"standard\", \"disc25\" or \"disc15\".");
          want = body.discountTier;
        }
        if (body.confirm !== undefined && typeof body.confirm !== "boolean") throw bad("\"confirm\" must be true or false.");
        if (wantPrice) throw bad("Change the discount on its own, without a package change.");
        if (!isIdgPkg(cur)) throw new HttpError(409, "The Early Bird price applies to international registrations only.", "early_bird_not_supported");
        const tiers = discountTiers();
        const tier = want === "standard" ? null : tiers[want];
        if (want !== "standard" && !tier) throw new HttpError(409, legacy ? "The Early Bird price is not configured." : `${TIER_NAMES[want]} is not configured.`, "early_bird_unavailable");
        const heldRow = await one(q, "SELECT idg_early_slot, idg_discount_tier FROM registrations WHERE code=$1", [code]);
        const held = heldRow.idg_early_slot, heldTier = held != null ? (heldRow.idg_discount_tier || "disc25") : "standard";
        if (heldTier === want) {
          if (legacy) throw new HttpError(409, want === "standard" ? "This registration does not have the Early Bird price." : "This registration already has the Early Bird price.", want === "standard" ? "not_early_bird" : "already_early_bird");
          throw new HttpError(409, `This registration is already on ${TIER_NAMES[want]}.`, "same_tier");
        }
        const base = priceMinorOf(cur), qty = Math.max(Number(lines[0]?.qty) || 1, 1);
        const newAmount = (tier ? tier.feeVnd : base) * qty;
        if (o.status === "PAID" && !legacy && body.confirm !== true) {
          const d = newAmount - Number(o.amount);
          throw new HttpError(409, `This registration is already paid. Switching to ${TIER_NAMES[want]} changes the amount by ${d > 0 ? "+" : ""}${toMajor(d, cur)} VND; the difference is only recorded in Adjustments and money is settled by hand. Send confirm: true to continue.`, "confirm_required");
        }
        const line = { ...lines[0] };
        let slot = null;
        if (tier) {
          slot = await claimDiscountSlot(q, want); // takes the advisory lock
          if (!slot) throw new HttpError(409, legacy ? "No Early Bird slot is left." : `No ${TIER_NAMES[want]} slot is left.`, legacy ? "early_bird_full" : "discount_full");
          await q.query("UPDATE registrations SET idg_early_slot=$2, idg_discount_tier=$3 WHERE code=$1", [code, slot, want]);
          line.price = toMajor(tier.feeVnd, cur); line.earlyBird = true; line.discountTier = want; line.basePrice = toMajor(base, cur);
        } else {
          await q.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["ilead:idg-early-bird"]);
          await q.query("UPDATE registrations SET idg_early_slot=NULL, idg_discount_tier=NULL WHERE code=$1", [code]);
          line.price = toMajor(base, cur); delete line.earlyBird; delete line.discountTier; delete line.basePrice;
        }
        amount = newAmount;
        lines = [line, ...lines.slice(1)];
        earlyChange = { applied: Boolean(tier), slot: tier ? slot : held, tier: want };
        discountLog = { from: heldTier, to: want, fromSlot: held, toSlot: slot, ...(o.status === "PAID" ? { paid: true, confirmed: !legacy } : {}), ...(legacy ? { legacy: true } : {}) };
        priced = true;
      }

      /* The ID number must stay unique among live registrations (and members of group registrations). */
      const idChanged = normId(data.id_number) !== normId(before.id_number);
      if (normId(data.id_number) && idChanged) {
        await q.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`ilead:reg-id:${normId(data.id_number)}`]);
        if (await idTaken(q, normId(data.id_number), code)) throw new HttpError(409, "A registration with this ID number already exists.", "duplicate_id_number", { id_number: "A registration with this ID number already exists." });
      }
      for (const i of memberIds) {
        const m = data.members[i], was = before.members[i] || {};
        if (normId(m.id_number) !== normId(was.id_number) && await idTaken(q, normId(m.id_number), code)) {
          throw new HttpError(409, `Member ${i + 1}: a registration with this ID number already exists.`, "duplicate_id_number");
        }
      }

      const touched = Object.keys(fieldLog).length > 0 || priced;
      if (!touched) throw bad("Nothing to change.");
      const idg = (cur?.delegateType || "vn") === "idg";
      if (idg && (fieldLog.first_name || fieldLog.surname)) data.full_name = `${data.first_name || ""} ${data.surname || ""}`.trim();
      const name = String(data.full_name || o.name).trim();
      await q.query("UPDATE registration_forms SET data_json=$2, email=$3 WHERE registration_code=$1", [code, JSON.stringify(data), data.email || o.email]);
      await q.query("UPDATE registrations SET name=$2, email=$3, phone=$4 WHERE code=$1", [code, name, data.email || o.email, String(data.phone || "").slice(0, 30)]);
      for (const i of memberIds) await q.query("UPDATE registration_members SET email=$3, id_key=$4 WHERE registration_code=$1 AND position=$2", [code, i + 2, data.members[i].email, normId(data.members[i].id_number)]);

      const edits = [];
      if (Object.keys(fieldLog).length) edits.push(["fields", fieldLog]);
      if (priced) {
        const diff = amount - Number(o.amount);
        let tcSql = "";
        const params = [code, target.id, data.half || null, amount, JSON.stringify(lines)];
        if (o.status !== "PAID") {
          const taken = new Set();
          for (const r of (await q.query("SELECT match_keys FROM registrations WHERE status IN ('IN_REVIEW','AWAITING_PAYMENT') AND match_keys IS NOT NULL AND code <> $1", [code])).rows) for (const k of JSON.parse(r.match_keys)) taken.add(k);
          let tc = buildTransferContent({ pkg: target, earlyTag: earlyChange?.applied ? discountTiers()[earlyChange.tier].transferLabel : null, name, lc: data.entity, fn: data.function || data.role, nation: data.nation });
          if (tc.keys.some((k) => taken.has(k))) tc = { content: `${tc.content} ${code}`, keys: tc.keys.map((k) => k + code) };
          params.push(tc.content, JSON.stringify(tc.keys));
          tcSql = ", transfer_content=$6, match_keys=$7";
          if (diff !== 0 && o.reviewed_at != null) warnings.push("approved_amount_changed");
        }
        await q.query(`UPDATE registrations SET package_id=$2, half_choice=$3, amount=$4, provider_amount=$4, items_json=$5${tcSql} WHERE code=$1`, params);
        if (diff !== 0 && o.status === "PAID") {
          adjustmentId = "adj_" + crypto.randomBytes(16).toString("hex");
          const vnd = toMajor(Math.abs(diff), target);
          const kind = diff > 0 ? "package_diff" : "refund", direction = diff > 0 ? "in" : "out";
          await q.query(
            `INSERT INTO registration_adjustments (id, registration_code, kind, direction, amount, suggested_amount, reason, created_at, created_by, updated_at, updated_by)
             VALUES ($1,$2,$3,$8,$4,$4,$5,${ts(6)},$7,${ts(6)},$7)`,
            [adjustmentId, code, kind, vnd, earlyChange
              ? `Discount changed ${discountLog.from} -> ${discountLog.to} (${cur.id}): ${diff > 0 ? "delegate pays" : "refund"} ${vnd} VND`
              : `Package change ${cur.id} -> ${target.id}: ${diff > 0 ? "delegate pays" : "refund"} ${vnd} VND`, now(), actor, direction]
          );
          warnings.push(diff > 0 ? "topup_needed" : "refund_needed");
        } else if (o.status !== "PAID" && (wantPkg || earlyChange)) {
          adjustmentId = "adj_" + crypto.randomBytes(16).toString("hex");
          const details = { package: { from: cur.id, to: target.id }, amount: { from: toMajor(Number(o.amount), cur), to: toMajor(amount, target) }, difference: toMajor(diff, target), note, ...(earlyChange ? { earlyBird: { applied: earlyChange.applied } } : {}), ...(discountLog && !discountLog.legacy ? { discount: discountLog } : {}) };
          await q.query(
            `INSERT INTO registration_adjustments (id, registration_code, kind, direction, amount, suggested_amount, reason, status, change_details, created_at, created_by, updated_at, updated_by)
             VALUES ($1,$2,'package_change','in',$3,$3,$4,'waived',$5,${ts(6)},$7,${ts(6)},$7)`,
            [adjustmentId, code, toMajor(Math.abs(diff), target), earlyChange ? `Discount changed ${discountLog.from} -> ${discountLog.to} (${cur.id})` : `Package change ${cur.id} -> ${target.id}`, JSON.stringify(details), now(), actor]
          );
          if (diff !== 0) warnings.push("amount_changed");
        } else if (diff !== 0 && o.status !== "PAID") warnings.push("amount_changed");
        edits.push(["package", { package: { from: cur.id, to: target.id }, amount: { from: Number(o.amount), to: amount }, half: { from: before.half || null, to: data.half || null }, adjustment: adjustmentId, ...(earlyChange ? { earlyBird: { applied: earlyChange.applied, slot: earlyChange.slot }, discount: discountLog } : {}) }]);
      }
      for (const [kind, changes] of edits) {
        await q.query(`INSERT INTO registration_edits (registration_code, at, by_user, kind, changes, note) VALUES ($1,${ts(2)},$3,$4,$5,$6)`, [code, now(), actor, kind, JSON.stringify(changes), note]);
      }
      finalData = data;
    });
    return { order: publicRegistration(await one(db, `${SELECT_REGISTRATION} WHERE code=$1`, [code]), { admin: true, ops: true }), registration: finalData, warnings, adjustmentId };
  }

  /* Pass/fail result mail: a separate, confirmed admin action owned by OC Dele (orders.manage).
     AWAITING_PAYMENT sends result_pass (with the system QR, recipient amount, memo and due date);
     REJECTED sends result_fail (thanks, no reason, re-apply in a later round, no QR). */
  async function sendResultMail(code, by) {
    await expireStale();
    const c = String(code || "").toUpperCase();
    return tx(async (q) => {
      const o = await one(q, `SELECT code, status, name, email, amount, package_id, transfer_content, ${ms("created_at")} AS created_at, ${ms("reviewed_at")} AS reviewed_at, ${ms("paid_at")} AS paid_at FROM registrations WHERE code=$1 FOR UPDATE`, [c]);
      if (!o) throw new HttpError(404, "Registration not found.", "not_found");
      if (o.status !== "AWAITING_PAYMENT" && o.status !== "REJECTED") {
        throw new HttpError(409, "Result mail can only be sent when a registration is awaiting payment (pass) or rejected (fail).", "mail_not_applicable");
      }
      if (!mailTemplates) throw new HttpError(409, "The mail templates are not set up.", "mail_off");
      const pass = o.status === "AWAITING_PAYMENT";
      const templateKey = pass ? "result_pass" : "result_fail";
      const tpl = await mailTemplates.get(templateKey);
      const isIdg = o.package_id && packageById(o.package_id)?.delegateType === "idg";
      const feePolicyUrl = isIdg ? (env.IDG_FEE_POLICY_URL || SITE.idg?.feePolicyUrl || "") : (SITE.feePolicyUrlVn || (siteUrl ? `${siteUrl.replace(/\/+$/, "")}/fees` : ""));
      let vars, qr = null;
      if (pass) {
        const { cfg, extra } = payee(o.package_id);
        const memo = qrMemo(o.transfer_content || o.code, Number(SITE.transfer?.qrMaxLength) || 50, o.code);
        const qrData = extra.idg ? null : vietQrPayload({ bankId: cfg.bankId, accountNo: cfg.accountNo, amount: o.amount, memo });
        qr = qrData ? qrGif(qrData) : null;
        const dueIso = opsFields(o).dueAt;
        const dueDate = dueIso ? new Date(Date.parse(dueIso) + 7 * 3600e3).toISOString().slice(0, 10) : "";
        const pkg = o.package_id ? packageById(o.package_id) : null;
        const fineVnd = pkg?.delegateType === "idg" ? SITE.idg?.lateFineVnd : SITE.adjustments?.lateFine?.vn?.baseVnd;
        vars = { result: "pass", name: o.name, code: o.code, amount: formatVnd(o.amount), memo, bank: cfg.bankId, account: cfg.accountNo, holder: cfg.accountName, due_date: dueDate, late_fine: Number.isSafeInteger(fineVnd) && fineVnd > 0 ? formatVnd(fineVnd) : "", fee_policy_url: feePolicyUrl, ...extra };
      } else {
        vars = { result: "fail", name: o.name, code: o.code, amount: formatVnd(o.amount), memo: o.transfer_content || o.code, bank: "", account: "", holder: "", due_date: "", fee_policy_url: feePolicyUrl, ...(isIdg ? { idg: {} } : {}) };
      }
      const mail = renderMail(tpl, { ...resultMailVars(), ...vars }, { qr, siteUrl, templateKey });
      await mailer.send({ to: o.email, subject: mail.subject, text: mail.text, html: mail.html, images: mail.images });
      const sentAt = now(), actor = String(by || "admin").slice(0, 80);
      if (pass) {
        await q.query(`UPDATE registrations SET result_mail_sent_at=${ts(1)}, payment_mail_at=${ts(1)}, payment_mail_count=payment_mail_count+1 WHERE code=$2`, [sentAt, o.code]);
      } else {
        await q.query(`UPDATE registrations SET result_mail_sent_at=${ts(1)} WHERE code=$2`, [sentAt, o.code]);
      }
      await q.query(`INSERT INTO registration_edits (registration_code, at, by_user, kind, changes) VALUES ($1,${ts(2)},$3,'result_mail',$4)`, [o.code, sentAt, actor, JSON.stringify({ kind: templateKey, sent: true })]);
      return { sent: true, kind: templateKey, to: o.email, sentAt: new Date(sentAt).toISOString() };
    });
  }

  return { listAdminRegistrations, confirmManual, sendPaymentMail, sendPaidMail, sendResultMail, approveRegistration, unapproveRegistration, rejectRegistration, unrejectRegistration, cancelRegistrationByAdmin, adminEditChoices, adminEditRegistration };
}
