import crypto from "node:crypto";
import { SITE, packageById, resultMailVars } from "./catalog.js";
import { ts, ms, REGISTRATION_COLS } from "./db.js";
import { buildTransferContent } from "./transfer.js";
import { qrGif, vietQrPayload, vietqrConfig, idgBankConfig, qrMemo } from "./vietqr.js";
import { renderMail, formatVnd } from "./mail_template.js";
import { needsHrLetter } from "./hr-approval.js";
import { mailFacts } from "./mail_facts.js";
import { loadMailMarks } from "./mail_marks.js";
import { loadGrading } from "./grading.js";
import { membersByCode, membersOf, paidSum } from "./group-payments.js";
import { DISCOUNT_FIELDS, GROUP_SIZE, HttpError, MEMBER_FIELDS, REG_FIELDS, bad, normId } from "./registration-validation.js";
import { priceMinorOf, toMajor, isIdgPkg, pkgCurrency, stageOf, isoOrNull, optText, reviewerName, vatRequested, tierOfItems } from "./registration-helpers.js";

const TIER_NAMES = { standard: "Standard", disc25: "Discount 25%", disc15: "Discount 15%" };

/* OC actions on a registration: the stage lists, manual payment confirmation, approval, the payment e-mail and the admin editor. */
/* Confirm answers keep the `mail` field: an older admin web reads mail.sent and shows mail.error. */
export const NOT_MAILED = Object.freeze({ sent: false, error: "Confirming a payment sends no e-mail." });

export function createAdmin({ db, tx, one, now, env, siteUrl, mailer, mailTemplates, adjustments, SELECT_REGISTRATION, ADMIN_STAGES, STAGE_ALIAS, stageRows, opsFields, expireStale, publicRegistration, discountTiers, discountLeft, claimDiscountSlot, TIER_ORDER, transition, logStatus, releaseHolds }) {
  /* filters: { overdue: true } keeps only approved, unpaid registrations past their due moment (a computed flag, nothing expires);
     { vat: "requested_missing" | "attached" | "none" } filters VAT attachments at any stage; requested_missing applies to paid registrations. */
  const VAT_FILTERS = ["requested_missing", "attached", "none"];
  async function listAdminRegistrations(stageIn = "in_review", filters = {}) {
    if (filters.vat !== undefined && !VAT_FILTERS.includes(filters.vat)) throw bad("\"vat\" must be requested_missing, attached or none.");
    await expireStale();
    const stage = STAGE_ALIAS[stageIn] || stageIn;
    /* "all": every stage in one answer, so the admin list can filter and count the stage tabs itself. */
    if (stage !== "all" && !Object.hasOwn(ADMIN_STAGES, stage)) throw bad("Unknown stage filter.");
    let rows = stageRows((await db.query(`${SELECT_REGISTRATION} WHERE ${stage === "all" ? "TRUE" : ADMIN_STAGES[stage]} ORDER BY created_at ASC`)).rows, stage);
    if (filters.overdue) rows = rows.filter((o) => opsFields(o).overdue === true);
    return adminRows(rows, filters);
  }

  /* One registration in the same shape as a list row, for the admin window: it stays open and refreshed after an action moves it to another stage. */
  async function getAdminRegistration(code) {
    await expireStale();
    const rows = (await db.query(`${SELECT_REGISTRATION} WHERE code = $1`, [code])).rows;
    if (!rows.length) throw new HttpError(404, "Registration not found.", "not_found");
    return (await adminRows(rows, {}))[0];
  }

  async function adminRows(input, filters) {
    let rows = input;
    const forms = new Map((await db.query("SELECT registration_code, data_json FROM registration_forms WHERE registration_code = ANY($1::text[])", [rows.map((o) => o.code)])).rows.map((r) => [r.registration_code, r.data_json]));
    const vatOf = (o) => {
      const requested = vatRequested(forms.get(o.code) ? JSON.parse(forms.get(o.code)) : {}), attached = o.vat_document_at != null;
      return { requested, attached, filter: attached ? "attached" : requested && o.status === "PAID" ? "requested_missing" : "none" };
    };
    if (filters.vat) rows = rows.filter((o) => vatOf(o).filter === filters.vat);
    const counts = await adjustments.adjustmentCounts(rows.map((o) => o.code));
    const groups = await membersByCode(db, rows.map((o) => o.code));
    const marks = await loadMailMarks(db, rows.map((o) => o.code));
    const grading = await loadGrading(db);
    return Promise.all(rows.map(async (o) => {
      const data = forms.get(o.code) ? JSON.parse(forms.get(o.code)) : {};
      const vat = vatOf(o);
      return {
        code: o.code, status: stageOf(o), stage: stageOf(o), name: o.name, email: o.email, nation: data.nation || "",
        packageId: o.package_id || null, amount: o.amount, currency: "VND", amountMinor: o.amount,
        /* The LC / OE answers of a Vietnam registration (every Combo 3 member), for the list filter. */
        entities: o.package_id === "idg" ? [] : [...new Set([data.entity, ...(Array.isArray(data.members) ? data.members.map((m) => m?.entity) : [])].filter(Boolean))],
        transferContent: o.transfer_content || o.code, createdAt: o.created_at, expiresAt: o.expires_at, paidAt: o.paid_at,
        reviewedAt: isoOrNull(o.reviewed_at), reviewedBy: o.reviewed_by || null,
        cancelledAt: o.cancelled_at || null, rejectedAt: o.rejected_at || null, paymentMailCount: o.payment_mail_count, paymentMailAt: isoOrNull(o.payment_mail_at),
        ...(o.package_id === "idg" ? { earlyBird: JSON.parse(o.items_json).some((l) => l.earlyBird === true), discountTier: tierOfItems(o.items_json), discountApplied: data.discount_apply === "Yes" } : {}),
        ...(groups.has(o.code) ? { members: groups.get(o.code), paidAmount: paidSum(groups.get(o.code)) } : {}),
        adjustments: counts.get(o.code) || { total: 0, active: 0 }, confirmedBy: o.confirmed_by || null, note: o.note,
        resultMailAt: isoOrNull(o.result_mail_sent_at), mailMarks: marks.get(o.code) || [],
        ...grading.picOf({ code: o.code, idg: o.package_id === "idg", entity: data.entity, created: o.created_at }), odGroup: grading.odOf(o.code),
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
      if ((await membersOf(q, c)).length) throw new HttpError(409, "This is a Combo 3: confirm the payment of each member.", "confirm_per_member");
      if (o.status === "IN_REVIEW") {
        if (b.override !== true) throw new HttpError(409, "This registration has not passed review yet. Pass it first, or send override: true.", "not_approved");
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
    return { cfg, extra: { idg: { fee: `${Number(SITE.idg?.feeVnd).toLocaleString("en-US")} VND${usd}` }, swift: cfg.swift } };
  }

  /* Whether this mail must ask for the HR Approval letter: the addressed Combo 3 member (o.position), else anyone in the registration. */
  async function hrLetter(o) {
    const row = (await db.query("SELECT data_json FROM registration_forms WHERE registration_code=$1", [o.code])).rows[0];
    return needsHrLetter(JSON.parse(row?.data_json || "{}"), packageById(o.package_id)?.delegateType, o.position);
  }

  /* The facts of one payer that the mail defaults print (package contents, round, LC/OE, transfer format): from the registration, never typed. */
  async function factsOf(o) {
    const row = (await db.query("SELECT data_json FROM registration_forms WHERE registration_code=$1", [o.code])).rows[0];
    return mailFacts({ o, pkg: o.package_id ? packageById(o.package_id) : null, form: JSON.parse(row?.data_json || "{}"), site: SITE });
  }

  /* The mails of one payer: the registration, or one Combo 3 member (their name, share and transfer content in place of the group's). */
  async function paymentMail(o, templateKey) {
    /* The QR is built here from our own bank account, the amount and the transfer content. No network call, no gateway. */
    const { cfg, extra } = payee(o.package_id);
    const facts = await factsOf(o);
    const memo = qrMemo(facts.transfer_format || o.transfer_content || o.code, Number(SITE.transfer?.qrMaxLength) || 50, o.code);
    const qrData = extra.idg ? null : vietQrPayload({ bankId: cfg.bankId, accountNo: cfg.accountNo, amount: o.amount, memo });
    const bank = cfg.bankId, account = cfg.accountNo;
    const tpl = await mailTemplates.get(templateKey);
    const stage = templateKey === "payment_request" ? {} : resultMailVars({ idg: Boolean(extra.idg) });
    const mail = renderMail(tpl, { ...stage, ...facts, name: o.name, code: o.code, amount: formatVnd(o.amount), memo, bank, account, holder: cfg.accountName, hr_letter: await hrLetter(o), ...extra }, { qr: qrData ? qrGif(qrData) : null, siteUrl, templateKey, now });
    return { mail, memo };
  }
  async function paidMail(o) {
    const tpl = await mailTemplates.get("payment_confirmed");
    const idg = Boolean(o.package_id && packageById(o.package_id)?.delegateType === "idg");
    return renderMail(tpl, { ...resultMailVars({ idg }), ...(await factsOf(o)), name: o.name, code: o.code, amount: formatVnd(o.amount) }, { siteUrl, templateKey: "payment_confirmed", now });
  }
  const deliver = (to, mail) => mailer.send({ to, subject: mail.subject, text: mail.text, html: mail.html, images: mail.images });
  const logMail = (q, code, at, by, kind, changes) => q.query(`INSERT INTO registration_edits (registration_code, at, by_user, kind, changes) VALUES ($1,${ts(2)},$3,'${kind}',$4)`,
    [code, at, String(by || "admin").slice(0, 80), JSON.stringify(changes)]);
  const RESULT_COLS = () => `code, status, name, email, amount, package_id, half_choice, transfer_content, ${ms("created_at")} AS created_at, ${ms("reviewed_at")} AS reviewed_at, ${ms("paid_at")} AS paid_at`;

  /* Combo 3: one transaction per member, so a failed send keeps the members already mailed marked, and a retry mails only the rest. The row lock
     makes a double click wait and then find nothing left. `only` limits it to one member (after their confirmation). */
  async function mailMembers(c, { only, check, wants, send }) {
    const to = [];
    for (const position of only ? [only] : [1, 2, 3]) {
      await tx(async (q) => {
        const o = await one(q, `SELECT ${RESULT_COLS()} FROM registrations WHERE code=$1 FOR UPDATE`, [c]);
        check(o);
        const m = (await membersOf(q, c)).find((x) => x.position === position);
        if (!m || !wants(m, o)) return;
        await send(q, o, m);
        to.push(m.email);
      });
    }
    if (!to.length) throw new HttpError(409, "No member is waiting for this e-mail: it was already sent.", "already_sent");
    return { sent: true, to: to.join(", "), recipients: to.length, sentAt: new Date(now()).toISOString() };
  }
  const own = (o, m) => ({ ...o, member: true, position: m.position, name: m.name, amount: m.amount, transfer_content: m.transferContent });
  const setMember = (q, code, position, sql, at) => q.query(`UPDATE registration_member_payments SET ${sql} WHERE registration_code=$1 AND position=$2`, at === undefined ? [code, position] : [code, position, at]);

  /* Payment mail is a separate, confirmed admin action for approved registrations. A Combo 3 mails each unpaid member their own share: the payment
     mail once, a reminder again after a few minutes. */
  const REMINDER_GAP_MS = 10 * 60 * 1000;
  const MEMBER_RESEND_GAP_MS = 60 * 1000;
  async function sendPaymentMail(code, by, templateKey = "payment_request") {
    await expireStale();
    const c = String(code || "").toUpperCase();
    const check = (o) => {
      if (!o) throw new HttpError(404, "Registration not found.", "not_found");
      if (o.status === "IN_REVIEW") throw new HttpError(409, "This registration must pass review before a payment link can be sent.", "not_approved");
      if (o.status !== "AWAITING_PAYMENT") throw new HttpError(409, "This registration cannot receive a payment e-mail.", "mail_not_applicable");
      if (!mailTemplates) throw new HttpError(409, "The mail templates are not set up.", "mail_off");
    };
    const record = async (q, o, sentAt, changes) => {
      const u = await one(q, `UPDATE registrations SET payment_mail_at=${ts(1)}, payment_mail_count=payment_mail_count+1 WHERE code=$2 RETURNING payment_mail_count`, [sentAt, o.code]);
      await logMail(q, o.code, sentAt, by, "payment_mail", changes);
      return u.payment_mail_count;
    };
    if ((await membersOf(db, c)).length) {
      const reminder = templateKey !== "payment_request";
      return mailMembers(c, {
        check,
        wants: (m) => !m.paid && (reminder ? !m.reminderMailAt || now() - Number(m.reminderMailAt) >= REMINDER_GAP_MS : !m.paymentMailAt),
        send: async (q, o, m) => {
          const { mail } = await paymentMail(own(o, m), templateKey);
          await deliver(m.email, mail);
          const sentAt = now();
          await setMember(q, c, m.position, `${reminder ? "reminder_mail_at" : "payment_mail_at"}=${ts(3)}`, sentAt);
          await record(q, o, sentAt, { sent: true, member: m.position });
        }
      });
    }
    return tx(async (q) => {
      const o = await one(q, `SELECT code, status, ${ms("reviewed_at")} AS reviewed_at, ${ms("created_at")} AS created_at, name, email, amount, package_id, half_choice, transfer_content FROM registrations WHERE code=$1 FOR UPDATE`, [c]);
      check(o);
      const { mail, memo } = await paymentMail(o, templateKey);
      await deliver(o.email, mail);
      const sentAt = now();
      const count = await record(q, o, sentAt, { sent: true });
      return { sent: true, count, to: o.email, memo, sentAt: new Date(sentAt).toISOString() };
    });
  }

  /* "Payment confirmed" mail: a separate, confirmed admin action for a PAID registration (confirming a payment never sends it). The sent time,
     the actor and a registration_edits row are recorded, like the payment mail. Combo 3: it goes to every paid member still waiting for it, or
     with `only` to that one paid member, also while others are unpaid. Once per person. */
  async function sendPaidMail(code, by, only) {
    const c = String(code || "").toUpperCase();
    const actor = String(by || "admin").slice(0, 80);
    const record = async (q, o, sentAt, changes) => {
      const u = await one(q, `UPDATE registrations SET paid_mail_at=${ts(1)}, paid_mail_by=$3, paid_mail_count=paid_mail_count+1 WHERE code=$2 RETURNING paid_mail_count`, [sentAt, o.code, actor]);
      await logMail(q, o.code, sentAt, actor, "paid_mail", changes);
      return u.paid_mail_count;
    };
    const check = (o) => {
      if (!o) throw new HttpError(404, "Registration not found.", "not_found");
      if (!mailTemplates) throw new HttpError(409, "The mail templates are not set up.", "mail_off");
    };
    const members = await membersOf(db, c);
    if (only && !members.length) {
      if (!(await one(db, "SELECT code FROM registrations WHERE code=$1", [c]))) throw new HttpError(404, "Registration not found.", "not_found");
      throw new HttpError(409, "This registration has no members to mail one by one.", "not_group");
    }
    if (members.length) {
      if (only && !members.find((m) => m.position === only)?.paid) throw new HttpError(409, "Only a paid member can receive the payment confirmed e-mail.", "not_paid");
      if (!members.some((m) => m.paid)) throw new HttpError(409, "Only a paid member can receive the payment confirmed e-mail.", "not_paid");
      return mailMembers(c, {
        only,
        check: (o) => { check(o); if (!["AWAITING_PAYMENT", "PAID"].includes(o.status)) throw new HttpError(409, "This registration is not being paid.", "mail_not_applicable"); },
        wants: (m) => m.paid && !m.paidMailAt,
        send: async (q, o, m) => {
          await deliver(m.email, await paidMail(own(o, m)));
          const sentAt = now();
          await setMember(q, c, m.position, `paid_mail_at=${ts(3)}`, sentAt);
          await record(q, o, sentAt, { sent: true, member: m.position });
        }
      });
    }
    return tx(async (q) => {
      const o = await one(q, `SELECT ${RESULT_COLS()}, paid_mail_at FROM registrations WHERE code=$1 FOR UPDATE`, [c]);
      if (!o) throw new HttpError(404, "Registration not found.", "not_found");
      if (o.paid_mail_at) throw new HttpError(409, "Payment confirmation was already sent.", "already_sent");
      if (o.status !== "PAID") throw new HttpError(409, "Only a paid registration can receive the payment confirmed e-mail.", "not_paid");
      check(o);
      await deliver(o.email, await paidMail(o));
      const sentAt = now();
      const count = await record(q, o, sentAt, { sent: true });
      return { sent: true, count, to: o.email, sentAt: new Date(sentAt).toISOString() };
    });
  }

  /* Confirm one Combo 3 member's payment. No mail is sent. The third confirmation makes the registration PAID. Undone by unconfirmPayment. */
  async function confirmMember(code, position, body) {
    const b = body ?? {};
    if (typeof b !== "object" || Array.isArray(b)) throw bad("Send a JSON object.");
    for (const k of Object.keys(b)) if (!["by", "reference", "note"].includes(k)) throw bad(`Unknown field "${k.slice(0, 40)}".`);
    const by = optText(b.by, "by", 80), reference = optText(b.reference, "reference", 120), payNote = optText(b.note, "note", 500);
    await expireStale();
    const c = String(code || "").toUpperCase();
    await tx(async (q) => {
      const o = await one(q, "SELECT status FROM registrations WHERE code=$1 FOR UPDATE", [c]);
      if (!o) throw new HttpError(404, "Registration not found.", "not_found");
      if (o.status === "IN_REVIEW") throw new HttpError(409, "This registration has not passed review yet. Pass it first.", "not_approved");
      const members = await membersOf(q, c);
      if (!members.length) throw new HttpError(409, "This registration has no members to confirm one by one.", "not_group");
      if (members.find((m) => m.position === position)?.paid) throw new HttpError(409, "This member is already paid.", "already_paid");
      if (o.status !== "AWAITING_PAYMENT") throw new HttpError(409, `This registration is ${o.status.toLowerCase()}: a payment cannot be confirmed.`, "wrong_state");
      await q.query(`UPDATE registration_member_payments SET confirmed_at=${ts(3)}, confirmed_by=$4, paid_reference=$5, paid_note=$6 WHERE registration_code=$1 AND position=$2`,
        [c, position, now(), by, reference, payNote]);
      if (members.every((m) => m.paid || m.position === position)) {
        await transition(q, c, "confirm", {
          by: by || "admin", note: reference,
          set: { paid_at: now(), confirmed_by: by, paid_method: "manual", paid_reference: reference, paid_note: payNote }
        });
        await q.query("UPDATE registrations SET checkin_token=$2, note=$3 WHERE code=$1", [c, crypto.randomBytes(16).toString("hex"), "Confirmed manually by an administrator."]);
      }
    });
    return { order: await reload(c), members: await membersOf(db, c), mail: NOT_MAILED };
  }

  /* "Send back to awaiting payment": undo a payment confirmation made by mistake. A whole registration, or with `position` one Combo 3 member
     (the registration goes back only if it was PAID). Everything the confirmation set is cleared; the sent count and the history stay. Nothing is
     e-mailed and an e-mail already sent cannot be recalled. Refused while something recorded on top of the payment is still open: a refund or
     price difference row, or an attached VAT invoice. The system records no check-in, so there is nothing to check for that. */
  async function unconfirmPayment(code, body, position = null) {
    const b = body ?? {};
    if (typeof b !== "object" || Array.isArray(b)) throw bad("Send a JSON object.");
    for (const k of Object.keys(b)) if (!["by", "reason"].includes(k)) throw bad(`Unknown field "${k.slice(0, 40)}".`);
    const by = reviewerName(b.by), reason = optText(b.reason, "reason", 500);
    if (!reason) throw bad("\"reason\" is required (1 to 500 characters).");
    const c = String(code || "").toUpperCase();
    await tx(async (q) => {
      const o = await one(q, "SELECT status, vat_document_at FROM registrations WHERE code=$1 FOR UPDATE", [c]);
      if (!o) throw new HttpError(404, "Registration not found.", "not_found");
      const members = await membersOf(q, c);
      if (position) {
        if (!members.length) throw new HttpError(409, "This registration has no members to send back one by one.", "not_group");
        if (!members.find((m) => m.position === position)?.paid) throw new HttpError(409, "This member is not paid.", "not_paid");
        if (o.status !== "PAID" && o.status !== "AWAITING_PAYMENT") throw new HttpError(409, `This registration is ${o.status.toLowerCase()}: a payment cannot be sent back.`, "wrong_state");
      } else {
        if (members.length) throw new HttpError(409, "This is a Combo 3: send back the payment of each member.", "confirm_per_member");
        if (o.status !== "PAID") throw new HttpError(409, "Only a paid registration can be sent back to awaiting payment.", "wrong_state");
      }
      if (await one(q, "SELECT 1 FROM registration_adjustments WHERE registration_code=$1 AND kind IN ('refund','package_diff') AND status IN ('pending','done') LIMIT 1", [c])) {
        throw new HttpError(409, "This registration has a refund or price difference in Adjustments. Void or waive it first.", "adjustments_open");
      }
      if (o.vat_document_at != null) throw new HttpError(409, "A VAT invoice is attached to this payment. Remove it first.", "vat_attached");
      const note = position ? `member ${position}: ${reason}` : reason;
      if (position) {
        await q.query("UPDATE registration_member_payments SET confirmed_at=NULL, confirmed_by=NULL, paid_reference=NULL, paid_note=NULL, paid_mail_at=NULL WHERE registration_code=$1 AND position=$2", [c, position]);
      }
      if (o.status === "PAID") {
        await transition(q, c, "unconfirm", { by: by || "admin", note, set: { paid_at: null, confirmed_by: null, paid_method: null, paid_reference: null, paid_note: null } });
        await q.query("UPDATE registrations SET checkin_token=NULL, note=NULL WHERE code=$1", [c]);
      } else await logStatus(q, c, o.status, o.status, by || "admin", note); // partly paid Combo 3: the stage stays, the history still says who and why
      /* A Combo 3 keeps the latest "payment confirmed" time of the members who are still paid. */
      await q.query(`UPDATE registrations SET paid_mail_at=(SELECT max(paid_mail_at) FROM registration_member_payments WHERE registration_code=$1) WHERE code=$1`, [c]);
      await q.query("UPDATE registrations SET paid_mail_by=NULL WHERE code=$1 AND paid_mail_at IS NULL", [c]);
    });
    return { order: await reload(c), ...(position ? { members: await membersOf(db, c) } : {}) };
  }

  const reload = async (c) => publicRegistration(await one(db, `${SELECT_REGISTRATION} WHERE code=$1`, [c]), { admin: true, ops: true });

  /* Back in review: the next decision mails every member again. */
  const resetMemberMails = (q, code, position = null) => q.query(`UPDATE registration_member_payments SET result_mail_kind=NULL, result_mail_sent_at=NULL, payment_mail_at=NULL, reminder_mail_at=NULL
    WHERE registration_code=$1 AND ($2::int IS NULL OR position=$2)`, [code, position]);

  async function approveRegistration(code, by) {
    const reviewedBy = reviewerName(by);
    await expireStale();
    const c = String(code || "").toUpperCase();
    await tx(async (q) => {
      const st = await one(q, "SELECT status FROM registrations WHERE code=$1", [c]);
      if (st?.status === "PAID") throw new HttpError(409, "This registration is already paid.", "already_paid");
      if (st?.status === "AWAITING_PAYMENT") throw new HttpError(409, "This registration has already passed.", "already_reviewed");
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
      if ((await membersOf(q, c)).some((m) => m.paid)) throw new HttpError(409, "A member has already paid, so the pass cannot be undone. Cancel the registration instead.", "members_paid");
      await resetMemberMails(q, c);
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

  /* Take a rejected registration back to review. */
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
      }
      await transition(q, c, "unreject", { by: by || "admin", set: { rejected_at: null, rejected_by: null, reject_reason: null } });
      await resetMemberMails(q, c);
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
      const partial = cur.status === "AWAITING_PAYMENT" ? paidSum(await membersOf(q, c)) : 0; // Combo 3 members who already paid
      const paid = cur.status === "PAID" || partial > 0;
      const paidAmount = cur.status === "PAID" ? cur.amount : partial;
      if (paid && ctx.canPay === false) throw new HttpError(403, "Cancelling a paid registration creates a refund and needs the payments permission.", "forbidden");
      if (!paid && refundIn !== null && refundIn > 0) throw bad("Nothing was paid, so there is nothing to refund.");
      const sug = adjustments.adjustmentLedger.cancellationSuggestion({ ...cur, paid_amount: partial });
      const refund = paid ? (refundIn ?? sug?.refundAmount ?? 0) : 0;
      if (paid && refund > paidAmount) throw bad("\"refundAmount\" cannot be more than the amount paid.");
      if (paid && feeIn !== null && feeIn !== paidAmount - refund) throw bad("For a paid registration the fee is what is kept: amount paid minus the refund. Send refundAmount only.");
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
  const EDIT_BLOCKED = new Set(["package", "half", "group_code", "group_members", "form", "consent", "consent_at", "members", ...DISCOUNT_FIELDS]); // the discount application stays as the delegate sent it
  const SENSITIVE_KEYS = new Set(["id_number", "id_issue_date", "date_of_birth", "medical", "emergency_contact"]);
  const LEAD_EDITABLE = new Set([...REG_FIELDS].filter((k) => !EDIT_BLOCKED.has(k)));
  const MEMBER_EDITABLE = new Set([...MEMBER_FIELDS]);
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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
        throw new HttpError(409, "This registration is failed, expired or cancelled and can no longer be edited.", "not_editable");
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
        if (!Array.isArray(body.members) || !Array.isArray(data.members)) throw bad("This registration has no Combo 3 members to edit.");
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
        if (!cur || cur.groupSize === GROUP_SIZE || (cur.delegateType || "vn") === "idg") throw new HttpError(409, (cur?.delegateType || "vn") === "idg" ? "An international registration is priced with the discount choice (Standard, Discount 25% or Discount 15%), not a package change." : "The price of a Combo 3 registration cannot be changed here.", "package_change_not_supported");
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
          throw new HttpError(409, `This registration is already paid. Switching to ${TIER_NAMES[want]} changes the amount by ${d > 0 ? "+" : ""}${Number(toMajor(d, cur)).toLocaleString("en-US")} VND; the difference is only recorded in Adjustments and money is settled by hand. Send confirm: true to continue.`, "confirm_required");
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

      const touched = Object.keys(fieldLog).length > 0 || priced;
      if (!touched) throw bad("Nothing to change.");
      const idg = (cur?.delegateType || "vn") === "idg";
      if (idg && (fieldLog.first_name || fieldLog.surname)) data.full_name = `${data.first_name || ""} ${data.surname || ""}`.trim();
      const name = String(data.full_name || o.name).trim();
      await q.query("UPDATE registration_forms SET data_json=$2, email=$3 WHERE registration_code=$1", [code, JSON.stringify(data), data.email || o.email]);
      await q.query("UPDATE registrations SET name=$2, email=$3, phone=$4 WHERE code=$1", [code, name, data.email || o.email, String(data.phone || "").slice(0, 30)]);
      if ((data.email || o.email) !== o.email) await resetMemberMails(q, code, 1);
      for (const i of memberIds) if (data.members[i].email !== before.members[i]?.email) await resetMemberMails(q, code, i + 2);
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
          let tc = buildTransferContent({ pkg: target, earlyTag: earlyChange?.applied ? discountTiers()[earlyChange.tier].transferLabel : null, name, lc: data.entity, fn: data.function || data.role, nation: data.nation, vatInvoice: data.vat_invoice });
          if (tc.keys.some((k) => taken.has(k))) tc = { content: `${tc.content} ${code}`, keys: tc.keys.map((k) => k + code) };
          params.push(tc.content, JSON.stringify(tc.keys));
          tcSql = ", transfer_content=$6, match_keys=$7";
          if (diff !== 0 && o.reviewed_at != null) warnings.push("approved_amount_changed");
        }
        await q.query(`UPDATE registrations SET package_id=$2, half_choice=$3, amount=$4, provider_amount=$4, items_json=$5${tcSql} WHERE code=$1`, params);
        if (diff !== 0 && o.status === "PAID") {
          adjustmentId = "adj_" + crypto.randomBytes(16).toString("hex");
          const value = toMajor(Math.abs(diff), target);
          const vnd = value.toLocaleString("en-US");
          const kind = diff > 0 ? "package_diff" : "refund", direction = diff > 0 ? "in" : "out";
          await q.query(
            `INSERT INTO registration_adjustments (id, registration_code, kind, direction, amount, suggested_amount, reason, created_at, created_by, updated_at, updated_by)
             VALUES ($1,$2,$3,$8,$4,$4,$5,${ts(6)},$7,${ts(6)},$7)`,
            [adjustmentId, code, kind, value, earlyChange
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
  async function resultMail(o) {
    const pass = o.status !== "REJECTED";
    const templateKey = pass ? "result_pass" : "result_fail";
    const tpl = await mailTemplates.get(templateKey);
    const isIdg = o.package_id && packageById(o.package_id)?.delegateType === "idg";
    const feePolicyUrl = isIdg ? (env.IDG_FEE_POLICY_URL || SITE.idg?.feePolicyUrl || "") : (SITE.feePolicyUrlVn || (siteUrl ? `${siteUrl.replace(/\/+$/, "")}/fees` : ""));
    const facts = await factsOf(o);
    let vars, qr = null;
    if (pass) {
      const { cfg, extra } = payee(o.package_id);
      const memo = qrMemo(facts.transfer_format || o.transfer_content || o.code, Number(SITE.transfer?.qrMaxLength) || 50, o.code);
      const qrData = extra.idg ? null : vietQrPayload({ bankId: cfg.bankId, accountNo: cfg.accountNo, amount: o.amount, memo });
      qr = qrData ? qrGif(qrData) : null;
      const dueIso = opsFields(o).dueAt;
      const dueDate = dueIso ? new Date(Date.parse(dueIso) + 7 * 3600e3).toISOString().slice(0, 10) : "";
      const pkg = o.package_id ? packageById(o.package_id) : null;
      const fineVnd = pkg?.delegateType === "idg" ? SITE.idg?.lateFineVnd : SITE.adjustments?.lateFine?.vn?.baseVnd;
      vars = { result: "pass", ...facts, name: o.name, code: o.code, amount: formatVnd(o.amount), memo, bank: cfg.bankId, account: cfg.accountNo, holder: cfg.accountName, due_date: dueDate, late_fine: Number.isSafeInteger(fineVnd) && fineVnd > 0 ? formatVnd(fineVnd) : "", fee_policy_url: feePolicyUrl, ...extra };
    } else {
      vars = { result: "fail", ...facts, name: o.name, code: o.code, amount: formatVnd(o.amount), memo: facts.transfer_format || o.transfer_content || o.code, bank: "", account: "", holder: "", due_date: "", fee_policy_url: feePolicyUrl, ...(isIdg ? { idg: {} } : {}) };
    }
    const mail = renderMail(tpl, { ...resultMailVars({ idg: Boolean(isIdg) }), ...vars, hr_letter: pass && await hrLetter(o), ...(pass && o.member ? { member_fee: formatVnd(o.amount) } : {}) }, { qr, siteUrl, templateKey, now });
    return { templateKey, mail };
  }
  /* `only` (a Combo 3 position) sends or resends that one member's pass mail: unpaid members of an approved group, with a short pause between sends. */
  async function sendResultMail(code, by, only) {
    await expireStale();
    const c = String(code || "").toUpperCase();
    const check = (o) => {
      if (!o) throw new HttpError(404, "Registration not found.", "not_found");
      if (o.status !== "AWAITING_PAYMENT" && o.status !== "REJECTED") {
        throw new HttpError(409, "Result mail can only be sent when a registration is awaiting payment (pass) or marked Fail.", "mail_not_applicable");
      }
      if (only && o.status !== "AWAITING_PAYMENT") throw new HttpError(409, "Payment details are sent only while the Combo 3 is waiting for payment.", "mail_not_applicable");
      if (!mailTemplates) throw new HttpError(409, "The mail templates are not set up.", "mail_off");
    };
    const record = async (q, o, sentAt, templateKey, changes, count) => {
      if (templateKey === "result_pass") {
        await q.query(`UPDATE registrations SET result_mail_sent_at=${ts(1)}, payment_mail_at=${ts(1)}, payment_mail_count=payment_mail_count+$3 WHERE code=$2`, [sentAt, o.code, count]);
      } else {
        await q.query(`UPDATE registrations SET result_mail_sent_at=${ts(1)} WHERE code=$2`, [sentAt, o.code]);
      }
      await logMail(q, o.code, sentAt, by, "result_mail", { kind: templateKey, ...changes });
    };
    if ((await membersOf(db, c)).length) {
      /* Combo 3: the result goes to each member once, with one share. A member who already paid gets no payment details. */
      let kind;
      const result = await mailMembers(c, {
        only,
        check,
        wants: (m, o) => {
          if (!only) return o.status === "REJECTED" ? m.resultMailKind !== "result_fail" : !m.paid && m.resultMailKind !== "result_pass";
          if (m.paid) throw new HttpError(409, "This member is already paid.", "already_paid");
          if (m.paymentMailAt && now() - Number(m.paymentMailAt) < MEMBER_RESEND_GAP_MS) throw new HttpError(409, "This member was e-mailed less than a minute ago.", "just_sent");
          return true;
        },
        send: async (q, o, m) => {
          const { templateKey, mail } = await resultMail(own(o, m));
          await deliver(m.email, mail);
          const sentAt = now();
          kind = templateKey;
          await q.query(`UPDATE registration_member_payments SET result_mail_kind=$3, result_mail_sent_at=${ts(4)}${templateKey === "result_pass" ? `, payment_mail_at=${ts(4)}` : ""} WHERE registration_code=$1 AND position=$2`, [c, m.position, templateKey, sentAt]);
          await record(q, o, sentAt, templateKey, { sent: true, member: m.position }, 1);
        }
      });
      return { ...result, kind };
    }
    if (only) {
      if (!(await one(db, "SELECT code FROM registrations WHERE code=$1", [c]))) throw new HttpError(404, "Registration not found.", "not_found");
      throw new HttpError(409, "This registration has no members to e-mail one by one.", "not_group");
    }
    return tx(async (q) => {
      const o = await one(q, `SELECT ${RESULT_COLS()} FROM registrations WHERE code=$1 FOR UPDATE`, [c]);
      check(o);
      const { templateKey, mail } = await resultMail(o);
      await deliver(o.email, mail);
      const sentAt = now();
      await record(q, o, sentAt, templateKey, { sent: true }, 1);
      return { sent: true, kind: templateKey, to: o.email, sentAt: new Date(sentAt).toISOString() };
    });
  }

  return { listAdminRegistrations, getAdminRegistration, confirmManual, confirmMember, unconfirmPayment, sendPaymentMail, sendPaidMail, sendResultMail, approveRegistration, unapproveRegistration, rejectRegistration, unrejectRegistration, cancelRegistrationByAdmin, adminEditChoices, adminEditRegistration };
}
