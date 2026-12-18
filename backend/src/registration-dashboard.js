import { stageOf, registrationPkg, pkgAudience } from "./registration-helpers.js";
import { PARTIAL_PAID_SQL } from "./group-payments.js";

const TIER_NAMES = { disc25: "Discount 25%", disc15: "Discount 15%" };

export function createDashboard({ db, SELECT_REGISTRATION, expireStale, now, slots, opsFields, discountTiers, discountLeft, TIER_ORDER = [] }) {
    /* One SQL, one definition of VND totals shared by financeSummary and dashboard (only exposed to roles with payments.manage).
       A CANCELLED registration that was paid keeps paid_at; its amount stays in collectedVnd and its refund is tracked in refundOwedVnd
       until the refund row is done (when refundedVnd increases and netVnd decreases accordingly). */
    async function financeTotals() {
      /* A Combo 3 member's share counts as soon as it is confirmed (PARTIAL_PAID_SQL), and is no longer expected. */
      const r = (await db.query(`
        SELECT
          (SELECT coalesce(sum(amount), 0) FROM registrations WHERE status IN ('PAID', 'CANCELLED') AND paid_at IS NOT NULL)
            ::bigint + (${PARTIAL_PAID_SQL("'AWAITING_PAYMENT', 'CANCELLED'")})::bigint AS collected_vnd,
          (SELECT coalesce(sum(amount), 0) FROM registrations WHERE status = 'AWAITING_PAYMENT')::bigint - (${PARTIAL_PAID_SQL("'AWAITING_PAYMENT'")})::bigint AS expected_vnd,
          (SELECT coalesce(sum(amount), 0)::text FROM registration_adjustments WHERE kind = 'refund' AND status = 'pending') AS refund_owed_vnd,
          (SELECT coalesce(sum(amount), 0)::text FROM registration_adjustments WHERE kind = 'refund' AND status = 'done') AS refunded_vnd,
          (SELECT coalesce(sum(amount), 0)::text FROM registration_adjustments WHERE kind IN ('late_fine', 'cancellation_fee', 'package_diff') AND direction = 'in' AND status = 'done') AS extras_collected_vnd,
          (SELECT coalesce(sum(amount), 0)::text FROM registration_adjustments WHERE kind IN ('late_fine', 'cancellation_fee', 'package_diff') AND direction = 'in' AND status = 'pending') AS extras_owed_vnd,
          (SELECT coalesce(sum(amount), 0)::text FROM registration_adjustments WHERE kind = 'late_fine' AND status = 'done') AS late_fines_collected_vnd,
          (SELECT coalesce(sum(amount), 0)::text FROM registration_adjustments WHERE kind = 'late_fine' AND status = 'pending') AS late_fines_owed_vnd,
          (SELECT coalesce(sum(amount), 0)::text FROM registration_adjustments WHERE kind = 'cancellation_fee' AND status = 'done') AS cancellation_fees_collected_vnd,
          (SELECT coalesce(sum(amount), 0)::text FROM registration_adjustments WHERE kind = 'cancellation_fee' AND status = 'pending') AS cancellation_fees_owed_vnd
      `)).rows[0];
      const collectedVnd = Number(r.collected_vnd);
      const expectedVnd = Number(r.expected_vnd);
      const refundOwedVnd = Number(r.refund_owed_vnd);
      const refundedVnd = Number(r.refunded_vnd);
      const extrasCollectedVnd = Number(r.extras_collected_vnd);
      const extrasOwedVnd = Number(r.extras_owed_vnd);
      const lateFinesCollectedVnd = Number(r.late_fines_collected_vnd);
      const lateFinesOwedVnd = Number(r.late_fines_owed_vnd);
      const cancellationFeesCollectedVnd = Number(r.cancellation_fees_collected_vnd);
      const cancellationFeesOwedVnd = Number(r.cancellation_fees_owed_vnd);
      const netVnd = collectedVnd - refundedVnd + extrasCollectedVnd;
      return {
        collectedVnd, expectedVnd, refundOwedVnd, refundedVnd,
        extrasCollectedVnd, extrasOwedVnd,
        lateFinesCollectedVnd, lateFinesOwedVnd,
        cancellationFeesCollectedVnd, cancellationFeesOwedVnd,
        netVnd
      };
    }

    /* Dashboard numbers for the OC: registrations only, counts by stage, audience and package, a daily series and the funnel.
       No names, e-mails or registration codes. VND sums only when money is true (roles that may see payments). */
    async function dashboard({ money = false, days = 45 } = {}) {
      await expireStale();
      const rows = (await db.query(SELECT_REGISTRATION)).rows;
      const byStage = {}, byAudience = { vn: { total: 0, paid: 0 }, intl: { total: 0, paid: 0 } }, byPackage = {}, series = {};
      let approved = 0, paid = 0, cancelled = 0, overdue = 0;
      const dayKey = (ms) => new Date(Number(ms) + 7 * 3600e3).toISOString().slice(0, 10); // Vietnam time
      for (const o of rows) {
        const st = stageOf(o);
        byStage[st] = (byStage[st] || 0) + 1;
        const pkg = registrationPkg(o), aud = pkg ? pkgAudience(pkg) : "vn", id = o.package_id || "unknown";
        byAudience[aud].total += 1;
        const p = (byPackage[id] ||= { id, name: pkg?.name || pkg?.label || id, audience: aud, total: 0, paid: 0 });
        p.total += 1;
        if (o.reviewed_at != null) approved += 1;
        if (o.status === "CANCELLED") cancelled += 1;
        if (o.status === "AWAITING_PAYMENT" && opsFields(o).overdue) overdue += 1;
        const d = dayKey(o.created_at);
        (series[d] ||= { day: d, registered: 0, paid: 0 }).registered += 1;
        if (o.status === "PAID") {
          paid += 1; byAudience[aud].paid += 1; p.paid += 1;
          if (o.paid_at != null) (series[dayKey(o.paid_at)] ||= { day: dayKey(o.paid_at), registered: 0, paid: 0 }).paid += 1;
        }
      }
      const tiers = discountTiers ? discountTiers() : {};
      const idgDiscounts = [];
      for (const id of TIER_ORDER) {
        const cfg = tiers[id];
        if (!cfg) continue;
        const remaining = await discountLeft(db, id);
        idgDiscounts.push({ id, name: TIER_NAMES[id] || id, total: cfg.slots, used: Math.max(0, cfg.slots - remaining), remaining });
      }
      const from = dayKey(now() - days * 86400e3);
      const out = {
        totals: { registrations: rows.length, approved, paid, cancelled, overdue },
        funnel: [
          { key: "submitted", label: "Submitted", n: rows.length },
          { key: "approved", label: "Passed by OC", n: approved },
          { key: "paid", label: "Paid", n: paid }
        ],
        byStage, byAudience, byPackage: Object.values(byPackage).sort((a, b) => b.total - a.total),
        series: Object.values(series).filter((s) => s.day >= from).sort((a, b) => (a.day < b.day ? -1 : 1)),
        slots: await slots(),
        idgDiscounts
      };
      if (money) {
        const totals = await financeTotals();
        out.money = { ...totals, paidVnd: totals.collectedVnd };
      }
      return out;
    }

  return { dashboard, financeTotals };
}
