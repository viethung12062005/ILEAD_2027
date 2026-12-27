import { stageOf, registrationPkg, pkgAudience } from "./registration-helpers.js";
import { PARTIAL_PAID_SQL, membersByCode } from "./group-payments.js";
import { SITE } from "./catalog.js";
import { HttpError } from "./registration-validation.js";
import { loadMailMarks } from "./mail_marks.js";
import { endOfVietnamDay } from "./paid.js";
import { roundOf } from "./trackingModel.js";
import { audienceOf, insights, vnDay } from "./dashboard-insights.js";

const TIER_NAMES = { disc25: "Discount 25%", disc15: "Discount 15%" };

export function createDashboard({ db, SELECT_REGISTRATION, expireStale, now, slots, opsFields, discountTiers, discountLeft, TIER_ORDER = [], ruleNow = now }) {
    const TARGET_KEY = "delegate_target";
    const TARGET_MAX = 5000;
    const isDay = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v);

    /* How many paid delegates the OC wants, and by which day. No row (or an emptied one) means no target: the chart then leaves the line out. */
    async function getTarget() {
      const value = (await db.query("SELECT value FROM app_settings WHERE key=$1", [TARGET_KEY])).rows[0]?.value;
      return value ? JSON.parse(value) : null;
    }
    async function setTarget(body, by) {
      const target = body?.target;
      if (target !== null) {
        const fields = {};
        if (!Number.isInteger(target?.people) || target.people < 1 || target.people > TARGET_MAX) fields.people = `Enter a whole number from 1 to ${TARGET_MAX}.`;
        if (!isDay(target?.by)) fields.by = "Choose a date.";
        if (Object.keys(fields).length) throw new HttpError(400, "Please correct the highlighted fields.", "validation_failed", fields);
      }
      const value = target === null ? "" : JSON.stringify({ people: target.people, by: target.by });
      await db.tx(async (q) => {
        const old = (await q.query("SELECT value FROM app_settings WHERE key=$1 FOR UPDATE", [TARGET_KEY])).rows[0]?.value ?? null;
        await q.query("INSERT INTO app_settings (key, value, updated_at) VALUES ($1, $2, now()) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=now()", [TARGET_KEY, value]);
        await q.query("INSERT INTO app_settings_log (key, old_value, new_value, by_user) VALUES ($1, $2, $3, $4)", [TARGET_KEY, old, value, String(by || "admin").slice(0, 80)]);
      });
      return getTarget();
    }

    /* The fee deadlines, as marks on the progress chart. */
    const feeDeadlines = () => ((SITE.feeDeadlines || {}).rounds || []).flatMap((f) => {
      const end = endOfVietnamDay(f.deadline, SITE);
      const names = (f.roundIds || []).map((id) => (SITE.rounds || []).find((r) => r.id === id)?.name || id);
      return end == null ? [] : [{ day: vnDay(end), rounds: names.join(", ") }];
    });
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
       No names, e-mails or registration codes. VND sums only when money is true (roles that may see payments).
       audience ("vn" or "intl") and round narrow the registrations; the work list (todo), money, discount slots and slots left always cover
       everything, so nothing that is due disappears behind a filter. */
    async function dashboard({ money = false, days = 45, audience = "", round = "" } = {}) {
      const rounds = (SITE.rounds || []).map((r) => ({ id: r.id, name: r.name || r.id }));
      if (audience && audience !== "vn" && audience !== "intl") throw new HttpError(400, "\"audience\" must be vn or intl.", "bad_request");
      if (round && !rounds.some((r) => r.id === round)) throw new HttpError(400, "Unknown round.", "bad_request");
      await expireStale();
      const all = (await db.query(SELECT_REGISTRATION)).rows;
      const rows = all.filter((o) =>
        (!audience || audienceOf(o) === audience) && (!round || roundOf(Number(o.created_at), o.package_id, SITE.rounds, o.round_id) === round));
      const codes = all.map((o) => o.code);
      const forms = new Map((await db.query("SELECT registration_code, data_json FROM registration_forms WHERE registration_code = ANY($1::text[])", [codes])).rows
        .map((r) => [r.registration_code, JSON.parse(r.data_json || "{}")]));
      const refunds = (await db.query("SELECT count(*)::int AS n FROM registration_adjustments WHERE kind='refund' AND status='pending'")).rows[0].n;
      const ctx = {
        forms, groups: await membersByCode(db, codes), marks: await loadMailMarks(db, codes), opsFields, now: now(), dueNow: ruleNow(),
        sizes: SITE.registrationForm?.tshirtSizes || []
      };
      const { todo, overdueVnd } = insights({ rows: all, ...ctx });
      const { overdueVnd: _, ...more } = insights({ rows, ...ctx });
      const byStage = {}, byAudience = { vn: { total: 0, paid: 0 }, intl: { total: 0, paid: 0 } }, byPackage = {}, series = {};
      let approved = 0, paid = 0, cancelled = 0, overdue = 0;
      const dayKey = vnDay;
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
        idgDiscounts,
        ...more, todo: { ...todo, refunds: { n: refunds } },
        rounds, deadlines: feeDeadlines(), target: await getTarget(), today: vnDay(now())
      };
      if (money) {
        const totals = await financeTotals();
        out.money = { ...totals, paidVnd: totals.collectedVnd, overdueVnd };
      }
      return out;
    }

  return { dashboard, financeTotals, setTarget };
}
