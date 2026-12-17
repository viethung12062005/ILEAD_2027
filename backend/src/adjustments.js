import crypto from "node:crypto";
import { SITE, packageById } from "./catalog.js";
import { ts, ms } from "./db.js";

/* Late fines and other charges are recorded BY HAND by the OC. The system never charges or refunds anything and never e-mails
   the delegate (that is a later step). Every case is stored for good: rows are never deleted, voiding is a status change. */
const KINDS = ["late_fine", "other", "package_refund", "package_topup", "package_change"];
const STATUSES = ["recorded", "collected", "refunded", "waived", "voided"];
const MAX_AMOUNT = 1e11;
const ID_RE = /^adj_[0-9a-f]{32}$/;

const colsOf = (p = "") => ["id", "registration_code AS order_code", "kind", "amount", "suggested_amount", "reason", "status"] .map((c) => p + c).join(", ")
  + `, ${ms(p + "created_at")} AS created_at, ${p}created_by, ${ms(p + "updated_at")} AS updated_at, ${p}updated_by, ${ms(p + "notified_at")} AS notified_at, ${p}void_reason, ${p}change_details`;
const COLS = colsOf();

export function createAdjustments({ db, tx, one, now, HttpError, expireStale }) {
  const bad = (m) => new HttpError(400, m, "bad_request");
  const notFound = () => new HttpError(404, "Not found.", "not_found");

  const toRow = (r) => ({
    id: r.id, orderCode: r.order_code, kind: r.kind, amount: r.amount, suggestedAmount: r.suggested_amount,
    reason: r.reason, status: r.status,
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
    return { lateFine };
  }

  async function registrationOr404(q, code, lock = false) {
    const o = await one(q, `SELECT code, status, amount, package_id, ${ms("created_at")} AS created_at, items_json, ${ms("cancelled_at")} AS cancelled_at
      FROM registrations WHERE code=$1${lock ? " FOR UPDATE" : ""}`, [code]);
    if (!o) throw new HttpError(404, "Registration not found.", "not_found");
    return o;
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
    checkKeys(body, ["kind", "amount", "reason", "by"]);
    if (!KINDS.includes(body.kind) || body.kind === "package_change") throw bad("\"kind\" must be late_fine, other, package_refund or package_topup.");
    const amount = vAmount(body.amount), reason = vReason(body.reason), by = vBy(body.by);
    const id = "adj_" + crypto.randomBytes(16).toString("hex");
    await expireStale();
    await tx(async (q) => {
      const o = await registrationOr404(q, code, true);
      const sug = suggestionsFor(o);
      const suggested = body.kind === "late_fine" ? sug.lateFine?.amount ?? null : null;
      await q.query(
        `INSERT INTO registration_adjustments (id, registration_code, kind, amount, suggested_amount, reason, created_at, created_by, updated_at, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, ${ts(7)}, $8, ${ts(7)}, $8)`,
        [id, code, body.kind, amount, suggested, reason, now(), by]
      );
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
    checkKeys(body, ["status", "amount", "reason", "by"]);
    if (body.status === undefined && body.amount === undefined && body.reason === undefined) throw bad("Nothing to update.");
    if (body.status !== undefined && (!STATUSES.includes(body.status) || body.status === "voided")) throw bad("\"status\" must be recorded, collected, refunded or waived (use the void action to void).");
    const amount = body.amount === undefined ? undefined : vAmount(body.amount);
    const reason = body.reason === undefined ? undefined : vReason(body.reason);
    const by = vBy(body.by);
    const id = await tx(async (q) => {
      const a = await lockAdj(q, idRaw);
      if (a.kind === "package_change") throw new HttpError(409, "A package change log cannot be settled or edited.", "adjustment_log_only");
      if (a.status === "voided") throw new HttpError(409, "A voided case cannot be changed.", "adjustment_voided");
      /* Unset fields keep their value; suggested_amount is never touched. */
      await q.query(`UPDATE registration_adjustments SET status=$2, amount=$3, reason=$4, updated_at=${ts(5)}, updated_by=$6 WHERE id=$1`,
        [a.id, body.status ?? a.status, amount ?? a.amount, reason ?? a.reason, now(), by]);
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
    if (kind) { if (!KINDS.includes(kind)) throw bad("Unknown kind filter."); params.push(kind); where.push(`a.kind=$${params.length}`); }
    if (status) { if (!STATUSES.includes(status)) throw bad("Unknown status filter."); params.push(status); where.push(`a.status=$${params.length}`); }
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

  return { listAdjustmentsForRegistration: listForRegistration, recordAdjustment: record, updateAdjustment: update, voidAdjustment, markAdjustmentNotified: markNotified, listAllAdjustments: listAll, adjustmentCounts: countsFor };
}
