import crypto from "node:crypto";
import { SITE, packageById } from "./catalog.js";
import { ts, ms } from "./db.js";

/* Late fines and cancellations are recorded BY HAND by the OC. The system never charges or refunds anything and never e-mails
   the delegate (that is a later step). Every case is stored for good: rows are never deleted, voiding is a status change. */
const KINDS = ["late_fine", "cancellation", "other", "package_refund", "package_topup"];
const STATUSES = ["recorded", "collected", "refunded", "waived", "voided"];
const MAX_AMOUNT = 1e11;
const ID_RE = /^adj_[0-9a-f]{32}$/;

const colsOf = (p = "") => ["id", "order_code", "kind", "amount", "suggested_amount", "reason", "status", "release_slot", "slot_released", "slot_release_note"].map((c) => p + c).join(", ")
  + `, ${ms(p + "created_at")} AS created_at, ${p}created_by, ${ms(p + "updated_at")} AS updated_at, ${p}updated_by, ${ms(p + "notified_at")} AS notified_at, ${p}void_reason`;
const COLS = colsOf();

export function createAdjustments({ db, tx, one, now, ruleNow, HttpError, releaseHolds, expireStale }) {
  const bad = (m) => new HttpError(400, m, "bad_request");
  const notFound = () => new HttpError(404, "Not found.", "not_found");

  const toRow = (r) => ({
    id: r.id, orderCode: r.order_code, kind: r.kind, amount: r.amount, suggestedAmount: r.suggested_amount,
    reason: r.reason, status: r.status, releaseSlot: r.release_slot, slotReleased: r.slot_released, slotReleaseNote: r.slot_release_note,
    createdAt: r.created_at, createdBy: r.created_by, updatedAt: r.updated_at, updatedBy: r.updated_by,
    notifiedAt: r.notified_at, voidReason: r.void_reason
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

  /* Cancellation tiers from the config and the order's round. free: until the end of the day after the round's last registration day
     (the round is the one that offers the package on the day the order was placed; date-only config means end of day, Vietnam time);
     half: keepPercent of the paid amount is kept; full_fee: after the cutoff, nothing is refunded. Nothing is guessed: when the round
     or the paid amount is unknown the tier is null with a note. */
  function cancellationTier(o, pkg, dt) {
    const c = SITE.adjustments?.cancellation;
    const cutoff = Date.parse(c?.cutoff?.[dt] || "");
    const keep = Number(c?.keepPercent);
    const base = { tier: null, feePercent: null, refundAmount: null, paidAmount: null, freeUntil: null, cutoff: Number.isFinite(cutoff) ? new Date(cutoff).toISOString() : null, round: null, delegateType: dt, note: "" };
    if (!Number.isFinite(cutoff) || !Number.isFinite(keep)) return { ...base, note: "The cancellation policy is not configured." };
    if (o.status !== "PAID") return { ...base, note: "The registration is not paid, so there is no paid amount to base a refund on." };
    const created = o.created_at;
    const round = (SITE.rounds || []).find((r) => (pkg.rounds || []).includes(r.id) && created >= SITE.dayStart(r.from) && created <= SITE.dayEnd(r.to));
    if (!round) return { ...base, paidAmount: o.amount, note: "The registration round of this registration could not be determined." };
    const freeUntil = SITE.dayEnd(round.to) + 24 * 3600 * 1000;
    const t = ruleNow();
    const paid = o.amount;
    const tier = t <= freeUntil ? "free" : t <= cutoff ? "half" : "full_fee";
    const feePercent = tier === "free" ? 0 : tier === "half" ? keep : 100;
    return { ...base, tier, feePercent, paidAmount: paid, refundAmount: Math.round(paid * (100 - feePercent) / 100),
      freeUntil: new Date(freeUntil).toISOString(), round: round.id,
      note: `Free until the end of the day after the last day of ${round.name} (end of day, Vietnam time).` };
  }

  /* What the config rules suggest for this order, with the server clock. Only suggestions: the OC decides the amount. */
  function suggestionsFor(o) {
    const pkg = o.package_id ? packageById(o.package_id) : null;
    const idg = pkg?.delegateType === "idg";
    const dt = pkg ? (idg ? "idg" : "vn") : null;
    const cfg = SITE.adjustments || {};
    let lateFine = null, cancellation = null;
    if (dt && o.kind === "registration") {
      const lf = cfg.lateFine?.vn;
      if (idg && Number.isSafeInteger(SITE.idg?.lateFineVnd)) {
        lateFine = { amount: SITE.idg.lateFineVnd, baseAmount: SITE.idg.lateFineVnd, merchAmount: 0, delegateType: "idg" };
      } else if (!idg && lf) {
        lateFine = { amount: lf.baseVnd, baseAmount: lf.baseVnd, merchAmount: lf.merchVnd, withMerchAmount: lf.baseVnd + lf.merchVnd, delegateType: "vn" };
      }
      cancellation = cancellationTier(o, pkg, dt);
    }
    return { lateFine, cancellation };
  }

  /* What a cancellation may give back. A voucher slot returns only while the voucher still has effect (active, today <= validUntil,
     same rule clock as voucher validation); a promo deal slot only while the promotion window is open. Nothing is released twice:
     an expired order already gave its slots back, and orders.slots_released_at marks an earlier release. */
  async function slotPlan(q, o) {
    if (o.status === "EXPIRED" || o.slots_released_at) return { release: null, note: "already released" };
    let deals = []; try { deals = JSON.parse(o.items_json).filter((l) => l.deal); } catch { deals = []; }
    if (!o.voucher_code && !deals.length) return { release: null, note: "no voucher" };
    const part = { items_json: "[]", voucher_code: null }, done = [], skipped = [];
    if (o.voucher_code) {
      const v = await one(q, "SELECT active, valid_until::text AS valid_until FROM vouchers WHERE code=$1", [o.voucher_code]);
      if (v && v.active && !(v.valid_until && ruleNow() > SITE.dayEnd(v.valid_until))) { part.voucher_code = o.voucher_code; done.push("voucher slot"); }
      else skipped.push(v && !v.active ? "voucher inactive" : "voucher expired");
    }
    if (deals.length) {
      if (now() < Date.parse(SITE.promo.endsAt)) { part.items_json = JSON.stringify(deals); done.push("promo slot"); }
      else skipped.push("promo ended");
    }
    const release = done.length ? part : null;
    const note = (done.length ? "released: " + done.join(" and ") : "") + (done.length && skipped.length ? "; " : "") + skipped.join(", ");
    return { release, note };
  }

  async function orderOr404(q, code, lock = false) {
    const o = await one(q, `SELECT code, kind, status, amount, package_id, ${ms("created_at")} AS created_at, items_json, voucher_code, ${ms("cancelled_at")} AS cancelled_at, ${ms("slots_released_at")} AS slots_released_at
      FROM orders WHERE code=$1${lock ? " FOR UPDATE" : ""}`, [code]);
    if (!o) throw new HttpError(404, "Registration not found.", "not_found");
    return o;
  }

  async function listForOrder(codeRaw) {
    const code = vCode(codeRaw);
    await expireStale();
    const o = await orderOr404(db, code);
    const rows = (await db.query(`SELECT ${COLS} FROM order_adjustments WHERE order_code=$1 ORDER BY seq ASC`, [code])).rows;
    const suggestions = suggestionsFor(o);
    if (suggestions.cancellation) {
      const plan = await slotPlan(db, o);
      suggestions.cancellation.slotRelease = { willRelease: !!plan.release, note: plan.note };
    }
    return { adjustments: rows.map(toRow), suggestions, cancelledAt: o.cancelled_at || null };
  }

  async function record(codeRaw, body) {
    const code = vCode(codeRaw);
    checkKeys(body, ["kind", "amount", "reason", "releaseSlot", "by"]);
    if (!KINDS.includes(body.kind)) throw bad("\"kind\" must be late_fine, cancellation, other, package_refund or package_topup.");
    const amount = vAmount(body.amount), reason = vReason(body.reason), by = vBy(body.by);
    if (body.releaseSlot !== undefined && typeof body.releaseSlot !== "boolean") throw bad("\"releaseSlot\" must be true or false.");
    if (body.releaseSlot !== undefined && body.kind !== "cancellation") throw bad("\"releaseSlot\" only applies to a cancellation.");
    const wantRelease = body.releaseSlot !== false;
    const id = "adj_" + crypto.randomBytes(16).toString("hex");
    await expireStale();
    const out = await tx(async (q) => {
      const o = await orderOr404(q, code, true);
      const sug = suggestionsFor(o);
      const suggested = body.kind === "late_fine" ? sug.lateFine?.amount ?? null : body.kind === "cancellation" ? sug.cancellation?.refundAmount ?? null : null;
      let slotReleased = false, slotNote = null;
      if (body.kind === "cancellation") {
        const dup = await one(q, "SELECT id FROM order_adjustments WHERE order_code=$1 AND kind='cancellation' AND status <> 'voided'", [code]);
        if (dup) throw new HttpError(409, "This registration already has an active cancellation.", "already_cancelled");
        if (!wantRelease) slotNote = "release skipped by the admin";
        else {
          const plan = await slotPlan(q, o);
          slotNote = plan.note;
          if (plan.release) {
            await releaseHolds(q, [plan.release]);
            await q.query(`UPDATE orders SET slots_released_at=${ts(1)} WHERE code=$2`, [now(), code]);
            slotReleased = true;
          }
        }
        await q.query(`UPDATE orders SET cancelled_at=${ts(1)}, cancelled_by=$3 WHERE code=$2`, [now(), code, by]);
        /* IDG Early Bird: a cancelled order gives its slot back to the next registrant, always (even a paid one, and whatever
           releaseSlot says, which only concerns promo and voucher slots). Voiding the cancellation later never takes a slot again. */
        await q.query("UPDATE orders SET idg_early_slot=NULL WHERE code=$1", [code]);
      }
      await q.query(
        `INSERT INTO order_adjustments (id, order_code, kind, amount, suggested_amount, reason, release_slot, slot_released, slot_release_note, created_at, created_by, updated_at, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, ${ts(10)}, $11, ${ts(10)}, $11)`,
        [id, code, body.kind, amount, suggested, reason, body.kind === "cancellation" && wantRelease, slotReleased, slotNote, now(), by]
      );
      return { slotReleased };
    });
    const row = await one(db, `SELECT ${COLS} FROM order_adjustments WHERE id=$1`, [id]);
    return { adjustment: toRow(row), slotReleased: out.slotReleased };
  }

  async function lockAdj(q, idRaw) {
    const id = vId(idRaw);
    const a = await one(q, `SELECT ${COLS} FROM order_adjustments WHERE id=$1 FOR UPDATE`, [id]);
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
      if (a.status === "voided") throw new HttpError(409, "A voided case cannot be changed.", "adjustment_voided");
      /* Unset fields keep their value; suggested_amount is never touched. */
      await q.query(`UPDATE order_adjustments SET status=$2, amount=$3, reason=$4, updated_at=${ts(5)}, updated_by=$6 WHERE id=$1`,
        [a.id, body.status ?? a.status, amount ?? a.amount, reason ?? a.reason, now(), by]);
      return a.id;
    });
    return toRow(await one(db, `SELECT ${COLS} FROM order_adjustments WHERE id=$1`, [id]));
  }

  async function voidAdjustment(idRaw, body) {
    checkKeys(body, ["reason", "by"]);
    const reason = vReason(body.reason), by = vBy(body.by);
    const id = await tx(async (q) => {
      const a = await lockAdj(q, idRaw);
      if (a.status === "voided") throw new HttpError(409, "This case is already voided.", "adjustment_voided");
      await q.query(`UPDATE order_adjustments SET status='voided', void_reason=$2, updated_at=${ts(3)}, updated_by=$4 WHERE id=$1`, [a.id, reason, now(), by]);
      /* The order's cancelled_at mirrors the active cancellation; the voided row itself stays as history. Slots released earlier stay released. */
      if (a.kind === "cancellation") await q.query("UPDATE orders SET cancelled_at=NULL, cancelled_by=NULL WHERE code=$1", [a.order_code]);
      return a.id;
    });
    return toRow(await one(db, `SELECT ${COLS} FROM order_adjustments WHERE id=$1`, [id]));
  }

  async function markNotified(idRaw, body) {
    checkKeys(body ?? {}, ["by"]);
    const by = vBy(body?.by);
    const id = await tx(async (q) => {
      const a = await lockAdj(q, idRaw);
      await q.query(`UPDATE order_adjustments SET notified_at=${ts(2)}, updated_at=${ts(2)}, updated_by=$3 WHERE id=$1`, [a.id, now(), by]);
      return a.id;
    });
    return toRow(await one(db, `SELECT ${COLS} FROM order_adjustments WHERE id=$1`, [id]));
  }

  /* Overview across orders for the OC. */
  async function listAll({ kind, status, notified } = {}) {
    const where = [], params = [];
    if (kind) { if (!KINDS.includes(kind)) throw bad("Unknown kind filter."); params.push(kind); where.push(`a.kind=$${params.length}`); }
    if (status) { if (!STATUSES.includes(status)) throw bad("Unknown status filter."); params.push(status); where.push(`a.status=$${params.length}`); }
    if (notified) {
      if (!["true", "false"].includes(notified)) throw bad("\"notified\" must be true or false.");
      where.push(notified === "false" ? "a.notified_at IS NULL" : "a.notified_at IS NOT NULL");
    }
    const rows = (await db.query(
      `SELECT ${colsOf("a.")},
         o.name AS o_name, o.email AS o_email, o.package_id AS o_package, ${ms("o.cancelled_at")} AS o_cancelled_at
       FROM order_adjustments a JOIN orders o ON o.code = a.order_code
       ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY a.seq DESC LIMIT 1000`, params
    )).rows;
    return rows.map((r) => ({
      ...toRow(r), name: r.o_name, email: r.o_email, packageId: r.o_package || null,
      packageName: (r.o_package && packageById(r.o_package)?.name) || null, orderCancelledAt: r.o_cancelled_at || null
    }));
  }

  /* Cheap counts for the admin orders list: { CODE: { total, active, cancelled } }. */
  async function countsFor(codes) {
    if (!codes.length) return new Map();
    const rows = (await db.query(
      `SELECT order_code, count(*)::int AS total, count(*) FILTER (WHERE status <> 'voided')::int AS active,
              count(*) FILTER (WHERE kind='cancellation' AND status <> 'voided')::int AS cancellations
       FROM order_adjustments WHERE order_code = ANY($1::text[]) GROUP BY order_code`, [codes]
    )).rows;
    return new Map(rows.map((r) => [r.order_code, { total: r.total, active: r.active, cancellations: r.cancellations }]));
  }

  return { listAdjustmentsForOrder: listForOrder, recordAdjustment: record, updateAdjustment: update, voidAdjustment, markAdjustmentNotified: markNotified, listAllAdjustments: listAll, adjustmentCounts: countsFor };
}
