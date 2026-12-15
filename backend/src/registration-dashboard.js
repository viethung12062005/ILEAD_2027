import { stageOf, registrationPkg, pkgAudience } from "./registration-helpers.js";

export function createDashboard({ db, SELECT_REGISTRATION, expireStale, now, slots }) {
    /* Dashboard numbers for the OC: registrations only, counts by stage, audience and package, a daily series and the funnel.
       No names, e-mails or registration codes. VND sums only when money is true (roles that may see payments). */
    async function dashboard({ money = false, days = 45 } = {}) {
      await expireStale();
      const rows = (await db.query(`${SELECT_REGISTRATION} WHERE kind='registration'`)).rows;
      const byStage = {}, byAudience = { vn: { total: 0, paid: 0 }, intl: { total: 0, paid: 0 } }, byPackage = {}, series = {};
      let approved = 0, paid = 0, cancelled = 0, paidVnd = 0, cancelPending = 0;
      const dayKey = (ms) => new Date(Number(ms) + 7 * 3600e3).toISOString().slice(0, 10); // Vietnam time
      for (const o of rows) {
        const st = stageOf(o);
        byStage[st] = (byStage[st] || 0) + 1;
        const pkg = registrationPkg(o), aud = pkg ? pkgAudience(pkg) : "vn", id = o.package_id || "unknown";
        byAudience[aud].total += 1;
        const p = (byPackage[id] ||= { id, name: pkg?.name || pkg?.label || id, audience: aud, total: 0, paid: 0 });
        p.total += 1;
        if (o.reviewed_at != null) approved += 1;
        if (o.cancelled_at != null) cancelled += 1;
        if (o.cancel_requested_at != null && !o.cancel_request_decision) cancelPending += 1;
        const d = dayKey(o.created_at);
        (series[d] ||= { day: d, registered: 0, paid: 0 }).registered += 1;
        if (o.status === "PAID") {
          paid += 1; byAudience[aud].paid += 1; p.paid += 1;
          paidVnd += Number(o.amount) || 0;
          if (o.paid_at != null) (series[dayKey(o.paid_at)] ||= { day: dayKey(o.paid_at), registered: 0, paid: 0 }).paid += 1;
        }
      }
      const from = dayKey(now() - days * 86400e3);
      const out = {
        totals: { registrations: rows.length, approved, paid, cancelled, cancelRequestsPending: cancelPending },
        funnel: [
          { key: "submitted", label: "Submitted", n: rows.length },
          { key: "approved", label: "Approved by OC", n: approved },
          { key: "paid", label: "Paid", n: paid }
        ],
        byStage, byAudience, byPackage: Object.values(byPackage).sort((a, b) => b.total - a.total),
        series: Object.values(series).filter((s) => s.day >= from).sort((a, b) => (a.day < b.day ? -1 : 1)),
        slots: await slots()
      };
      if (money) out.money = { paidVnd };
      return out;
    }

  return { dashboard };
}
