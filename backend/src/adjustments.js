import crypto from "node:crypto";
import { SITE, packageById } from "./catalog.js";
import { ts, ms } from "./db.js";

/* The money ledger of a registration. Late fines, cancellation fees, package differences and refunds are rows the OC records and settles BY HAND.
   The system never charges or refunds anything and never e-mails the delegate. Every case is stored for good: rows are never deleted, voiding is
   a status change. direction: "in" = the OC collects money, "out" = the OC pays money back. package_change is a log row only.
   Statuses: pending (to do), done (money moved, with a bank reference), waived, voided.
   Older callers may still send package_refund / package_topup (kinds) and recorded / collected / refunded (statuses); they are read as refund /
   package_diff and pending / done / done. */
export const KINDS = ["late_fine", "cancellation_fee", "package_diff", "refund", "other", "package_change"];
export const STATUSES = ["pending", "done", "waived", "voided"];
const KIND_ALIAS = { package_refund: "refund", package_topup: "package_diff" };
const STATUS_ALIAS = { recorded: "pending", collected: "done", refunded: "done" };
const DIRECTION_OF = { late_fine: "in", cancellation_fee: "in", package_diff: "in", refund: "out", package_change: "in" };
const LIVE = ["IN_REVIEW", "AWAITING_PAYMENT", "PAID"];
const MAX_AMOUNT = 1e11;
const ID_RE = /^adj_[0-9a-f]{32}$/;

const colsOf = (p = "") => ["id", "registration_code AS order_code", "kind", "direction", "amount", "suggested_amount", "reason", "status", "reference"] .map((c) => p + c).join(", ")
  + `, ${ms(p + "done_at")} AS done_at, ${p}done_by, ${ms(p + "created_at")} AS created_at, ${p}created_by, ${ms(p + "updated_at")} AS updated_at, ${p}updated_by, ${ms(p + "notified_at")} AS notified_at, ${p}void_reason, ${p}change_details`;
const COLS = colsOf();

export function createAdjustments({ db, tx, one, now, ruleNow, HttpError, expireStale }) {
  const bad = (m) => new HttpError(400, m, "bad_request");
  const notFound = () => new HttpError(404, "Not found.", "not_found");

  const toRow = (r) => ({
    id: r.id, orderCode: r.order_code, kind: r.kind, direction: r.direction, amount: r.amount, suggestedAmount: r.suggested_amount,
    reason: r.reason, status: r.status, reference: r.reference, doneAt: r.done_at, doneBy: r.done_by,
    createdAt: r.created_at, createdBy: r.created_by, updatedAt: r.updated_at, updatedBy: r.updated_by,
    notifiedAt: r.notified_at, voidReason: r.void_reason, changeDetails: r.change_details
  });

  const checkKeys = (body, allowed) => {
    if (!body || typeof body !== "object" || Array.isArray(body)) throw bad("Send a JSON object.");
    for (const k of Object.keys(body)) if (!allowed.includes(k)) throw bad(`Unknown field "${k.slice(0, 40)}".`);
  };
  const vAmount = (v) => {
    if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 0 || v > MAX_AMOUNT) throw bad("\"amount\" must be a whole number of VND, 0 or more.");
    return v;
  };
  const vReason = (v, name = "reason") => {
    if (typeof v !== "string" || !v.trim() || v.trim().length > 500) throw bad(`"${name}" is required (1 to 500 characters).`);
    return v.trim();
  };
  const vBy = (v) => {
    if (v === undefined || v === null) return "admin";
    if (typeof v !== "string" || v.trim().length > 80) throw bad("\"by\" must be text of at most 80 characters.");
    return v.trim() || "admin";
  };
  const vCode = (c) => {
    const code = String(c || "").toUpperCase();
    if (!/^ILD[23456789A-HJ-NP-Z]{8}$/.test(code)) throw notFound();
    return code;
  };
  const vId = (id) => { if (!ID_RE.test(String(id || ""))) throw notFound(); return String(id); };

  /* Cancellation tier from the config and the registration's round. free: until the end of the day (Vietnam time) that is freeDays after the
     last day of the round that offered the package when the registration was placed; for international delegates, freeDays after the day they registered; half: keepPercent of the
     amount is kept; full_fee: after the cutoff everything is kept. This is only a SUGGESTION for the OC and finance, who edit it: nothing is charged or
     refunded by the system. It is computed for registrations in review, awaiting payment and paid; the refund suggestion is 0 until money was paid.
     When the config or the round is unknown the tier is null with a note, nothing is guessed. */
  function cancellationTier(o, pkg, dt) {
    const c = SITE.adjustments?.cancellation;
    const cutoff = Date.parse(c?.cutoff?.[dt] || "");
    const keep = Number(c?.keepPercent);
    const paid = o.status === "PAID" ? o.amount : Number(o.paid_amount || 0); // paid_amount: Combo 3 members confirmed so far
    const base = { tier: null, feePercent: null, feeAmount: null, refundAmount: null, paidAmount: paid, amount: o.amount, freeUntil: null, cutoff: Number.isFinite(cutoff) ? new Date(cutoff).toISOString() : null, round: null, delegateType: dt, note: "" };
    if (!Number.isFinite(cutoff) || !Number.isFinite(keep)) return { ...base, note: "The cancellation policy is not configured." };
    const created = o.created_at;
    const round = (o.round_id && (SITE.rounds || []).find((r) => r.id === o.round_id)) || (SITE.rounds || []).find((r) => (pkg.rounds || []).includes(r.id) && created >= SITE.dayStart(r.from) && created <= SITE.dayEnd(r.to));
    if (!round) return { ...base, note: "The registration round of this registration could not be determined." };
    const from = dt === "idg" ? new Date(Number(created) + 7 * 3600 * 1000).toISOString().slice(0, 10) : round.to; // a Vietnam day
    const freeUntil = SITE.dayEnd(from) + c.freeDays * 24 * 3600 * 1000;
    const t = ruleNow();
    const tier = t <= freeUntil ? "free" : t <= cutoff ? "half" : "full_fee";
    const feePercent = tier === "free" ? 0 : tier === "half" ? keep : 100;
    const refundAmount = Math.round(paid * (100 - feePercent) / 100);
    return { ...base, tier, feePercent, refundAmount, feeAmount: Math.round((paid || o.amount) * feePercent / 100),
      freeUntil: new Date(freeUntil).toISOString(), round: round.id,
      note: `Free until ${c.freeDays} days after ${dt === "idg" ? "the day of registration" : `the last day of ${round.name}`} (end of day, Vietnam time). Only a suggestion: finance edits the amounts.` };
  }

  /* What the config rules suggest for this registration. Only suggestions: the OC decides the amount. */
  function suggestionsFor(o) {
    const pkg = o.package_id ? packageById(o.package_id) : null;
    const idg = pkg?.delegateType === "idg";
    const cfg = SITE.adjustments || {};
    let lateFine = null;
    if (pkg) {
      const lf = cfg.lateFine?.vn;
      if (idg && Number.isSafeInteger(SITE.idg?.lateFineVnd)) {
        lateFine = { amount: SITE.idg.lateFineVnd, baseAmount: SITE.idg.lateFineVnd, merchAmount: 0, delegateType: "idg" };
      } else if (!idg && lf) {
        lateFine = { amount: lf.baseVnd, baseAmount: lf.baseVnd, merchAmount: lf.merchVnd, withMerchAmount: lf.baseVnd + lf.merchVnd, delegateType: "vn" };
      }
    }
    const dt = pkg ? (idg ? "idg" : "vn") : null;
    const cancellation = dt && LIVE.includes(o.status) ? cancellationTier(o, pkg, dt) : null;
    return { lateFine, cancellation };
  }

  async function registrationOr404(q, code, lock = false) {
    const o = await one(q, `SELECT code, status, amount, package_id, ${ms("created_at")} AS created_at, items_json, ${ms("cancelled_at")} AS cancelled_at,
        (SELECT sum(p.amount) FROM registration_member_payments p WHERE p.registration_code = registrations.code AND p.confirmed_at IS NOT NULL) AS paid_amount
      FROM registrations WHERE code=$1${lock ? " FOR UPDATE" : ""}`, [code]);
    if (!o) throw new HttpError(404, "Registration not found.", "not_found");
    return o;
  }

  /* The single insert of a ledger row; every writer (manual, cancel, package change) goes through it. */
  async function insertRow(q, { id = "adj_" + crypto.randomBytes(16).toString("hex"), code, kind, direction, amount, suggested = null, reason, by, status = "pending", details = null }) {
    await q.query(
      `INSERT INTO registration_adjustments (id, registration_code, kind, direction, amount, suggested_amount, reason, status, change_details, created_at, created_by, updated_at, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, ${ts(10)}, $11, ${ts(10)}, $11)`,
      [id, code, kind, direction, amount, suggested, reason, status, details ? JSON.stringify(details) : null, now(), by]
    );
    return id;
  }

  async function listForRegistration(codeRaw) {
    const code = vCode(codeRaw);
    await expireStale();
    const o = await registrationOr404(db, code);
    const rows = (await db.query(`SELECT ${COLS} FROM registration_adjustments WHERE registration_code=$1 ORDER BY seq ASC`, [code])).rows;
    const suggestions = suggestionsFor(o);
    return { adjustments: rows.map(toRow), suggestions, cancelledAt: o.cancelled_at || null };
  }

  async function record(codeRaw, body) {
    const code = vCode(codeRaw);
    checkKeys(body, ["kind", "amount", "reason", "by", "direction"]);
    const kind = KIND_ALIAS[body.kind] || body.kind;
    if (!KINDS.includes(kind) || kind === "package_change") throw bad("\"kind\" must be late_fine, cancellation_fee, package_diff, refund or other.");
    if (body.direction !== undefined && !["in", "out"].includes(body.direction)) throw bad("\"direction\" must be in or out.");
    if (body.direction !== undefined && DIRECTION_OF[kind] && body.direction !== DIRECTION_OF[kind]) throw bad(`A ${kind} row is always direction "${DIRECTION_OF[kind]}".`);
    const direction = DIRECTION_OF[kind] || body.direction || "in";
    const amount = vAmount(body.amount), reason = vReason(body.reason), by = vBy(body.by);
    const id = "adj_" + crypto.randomBytes(16).toString("hex");
    await expireStale();
    await tx(async (q) => {
      const o = await registrationOr404(q, code, true);
      const sug = suggestionsFor(o);
      const suggested = kind === "late_fine" ? sug.lateFine?.amount ?? null : kind === "cancellation_fee" ? sug.cancellation?.feeAmount ?? null : null;
      if (kind === "cancellation_fee" && await one(q, "SELECT 1 FROM registration_adjustments WHERE registration_code=$1 AND kind='cancellation_fee' AND status <> 'voided'", [code])) {
        throw new HttpError(409, "This registration already has a cancellation fee. Edit or void it first.", "cancellation_fee_exists");
      }
      await insertRow(q, { id, code, kind, direction, amount, suggested, reason, by });
    });
    const row = await one(db, `SELECT ${COLS} FROM registration_adjustments WHERE id=$1`, [id]);
    return { adjustment: toRow(row) };
  }

  async function lockAdj(q, idRaw) {
    const id = vId(idRaw);
    const a = await one(q, `SELECT ${COLS} FROM registration_adjustments WHERE id=$1 FOR UPDATE`, [id]);
    if (!a) throw notFound();
    return a;
  }

  async function update(idRaw, body) {
    checkKeys(body, ["status", "amount", "reason", "by", "reference"]);
    if (body.status === undefined && body.amount === undefined && body.reason === undefined && body.reference === undefined) throw bad("Nothing to update.");
    const status = body.status === undefined ? undefined : (STATUS_ALIAS[body.status] || body.status);
    if (status !== undefined && (!STATUSES.includes(status) || status === "voided")) throw bad("\"status\" must be pending, done or waived (use the void action to void).");
    let reference;
    if (body.reference !== undefined) {
      if (body.reference !== null && (typeof body.reference !== "string" || body.reference.trim().length > 120)) throw bad("\"reference\" must be text of at most 120 characters.");
      reference = body.reference === null ? null : body.reference.trim() || null;
    }
    const amount = body.amount === undefined ? undefined : vAmount(body.amount);
    const reason = body.reason === undefined ? undefined : vReason(body.reason);
    const by = vBy(body.by);
    const id = await tx(async (q) => {
      const a = await lockAdj(q, idRaw);
      if (a.kind === "package_change") throw new HttpError(409, "A package change log cannot be settled or edited.", "adjustment_log_only");
      if (a.status === "voided") throw new HttpError(409, "A voided case cannot be changed.", "adjustment_voided");
      const next = status ?? a.status;
      /* Closing a refund of a registration that has a VAT document needs the signed VAT adjustment record (an attachment of kind vat_adjustment_record). */
      if (next === "done" && a.status !== "done" && a.kind === "refund") {
        const reg = await one(q, "SELECT vat_document_at FROM registrations WHERE code=$1", [a.order_code]);
        if (reg?.vat_document_at && !(await one(q, "SELECT 1 FROM registration_attachments WHERE registration_code=$1 AND kind='vat_adjustment_record' AND deleted_at IS NULL", [a.order_code]))) {
          throw new HttpError(409, "This registration has a VAT invoice. Attach the signed VAT adjustment record before the refund is marked done.", "vat_adjustment_record_required");
        }
      }
      const becomesDone = next === "done" && a.status !== "done", leavesDone = next !== "done" && a.status === "done";
      /* Unset fields keep their value; suggested_amount is never touched. */
      await q.query(`UPDATE registration_adjustments SET status=$2, amount=$3, reason=$4, reference=$7, updated_at=${ts(5)}, updated_by=$6,
          done_at = CASE WHEN $8 THEN ${ts(5)} WHEN $9 THEN NULL ELSE done_at END, done_by = CASE WHEN $8 THEN $6 WHEN $9 THEN NULL ELSE done_by END WHERE id=$1`,
        [a.id, next, amount ?? a.amount, reason ?? a.reason, now(), by, reference === undefined ? a.reference : reference, becomesDone, leavesDone]);
      return a.id;
    });
    return toRow(await one(db, `SELECT ${COLS} FROM registration_adjustments WHERE id=$1`, [id]));
  }

  async function voidAdjustment(idRaw, body) {
    checkKeys(body, ["reason", "by"]);
    const reason = vReason(body.reason), by = vBy(body.by);
    const id = await tx(async (q) => {
      const a = await lockAdj(q, idRaw);
      if (a.status === "voided") throw new HttpError(409, "This case is already voided.", "adjustment_voided");
      await q.query(`UPDATE registration_adjustments SET status='voided', void_reason=$2, updated_at=${ts(3)}, updated_by=$4 WHERE id=$1`, [a.id, reason, now(), by]);
      return a.id;
    });
    return toRow(await one(db, `SELECT ${COLS} FROM registration_adjustments WHERE id=$1`, [id]));
  }

  async function markNotified(idRaw, body) {
    checkKeys(body ?? {}, ["by"]);
    const by = vBy(body?.by);
    const id = await tx(async (q) => {
      const a = await lockAdj(q, idRaw);
      if (a.kind === "package_change") throw new HttpError(409, "A package change log cannot be marked notified.", "adjustment_log_only");
      await q.query(`UPDATE registration_adjustments SET notified_at=${ts(2)}, updated_at=${ts(2)}, updated_by=$3 WHERE id=$1`, [a.id, now(), by]);
      return a.id;
    });
    return toRow(await one(db, `SELECT ${COLS} FROM registration_adjustments WHERE id=$1`, [id]));
  }

  /* Overview across registrations for the OC. */
  async function listAll({ kind, status, notified } = {}) {
    const where = [], params = [];
    if (kind) { if (!KINDS.includes(KIND_ALIAS[kind] || kind)) throw bad("Unknown kind filter."); params.push(KIND_ALIAS[kind] || kind); where.push(`a.kind=$${params.length}`); }
    if (status) { const st = STATUS_ALIAS[status] || status; if (!STATUSES.includes(st)) throw bad("Unknown status filter."); params.push(st); where.push(`a.status=$${params.length}`); }
    if (notified) {
      if (!["true", "false"].includes(notified)) throw bad("\"notified\" must be true or false.");
      where.push(notified === "false" ? "a.notified_at IS NULL AND a.kind <> 'package_change'" : "a.notified_at IS NOT NULL");
    }
    const rows = (await db.query(
      `SELECT ${colsOf("a.")},
         o.name AS o_name, o.email AS o_email, o.package_id AS o_package, ${ms("o.cancelled_at")} AS o_cancelled_at
       FROM registration_adjustments a JOIN registrations o ON o.code = a.registration_code
       ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY a.seq DESC LIMIT 1000`, params
    )).rows;
    return rows.map((r) => ({
      ...toRow(r), name: r.o_name, email: r.o_email, packageId: r.o_package || null,
      packageName: (r.o_package && packageById(r.o_package)?.name) || null, orderCancelledAt: r.o_cancelled_at || null
    }));
  }

  /* Cheap counts for the admin registrations list: { CODE: { total, active, cancelled } }. */
  async function countsFor(codes) {
    if (!codes.length) return new Map();
    const rows = (await db.query(
      `SELECT registration_code AS order_code, count(*)::int AS total, count(*) FILTER (WHERE status <> 'voided' AND kind <> 'package_change')::int AS active
       FROM registration_adjustments WHERE registration_code = ANY($1::text[]) GROUP BY registration_code`, [codes]
    )).rows;
    return new Map(rows.map((r) => [r.order_code, { total: r.total, active: r.active }]));
  }

  return { adjustmentLedger: { insertRow, cancellationSuggestion: (o) => suggestionsFor(o).cancellation }, listAdjustmentsForRegistration: listForRegistration, recordAdjustment: record, updateAdjustment: update, voidAdjustment, markAdjustmentNotified: markNotified, listAllAdjustments: listAll, adjustmentCounts: countsFor };
}
