/* Payment deadline tracking. Pure functions: the clock and the site config are passed in, nothing is read from the environment.
   Every date and amount comes from the (private) config; nothing is hard-coded here. */

const VN_OFFSET_MS = 7 * 3600 * 1000; // Asia/Ho_Chi_Minh, no daylight saving

/* The end (23:59:59.999, Vietnam time) of the Vietnam calendar day that contains the instant `deadline` (ISO text, or a plain date). */
export function endOfVietnamDay(deadline, site) {
  const t = Date.parse(deadline || "");
  if (!Number.isFinite(t)) return null;
  const date = new Date(t + VN_OFFSET_MS).toISOString().slice(0, 10);
  const end = site.dayEnd(date);
  return Number.isFinite(end) ? end : null;
}

/* When this registration has to be paid, as epoch ms, or null when unknown.
   o: { created_at, reviewed_at } (epoch ms or null). pkg: the registration's package (or null).
   VN: the end of the fee deadline day of the registration's round (round resolved like the cancellation suggestion: the round that offers
       the package on the day the registration was placed). null when no round or no deadline matches.
   IDG: reviewed_at + payment.dueDaysAfterEmail days; null until the OC approved the registration. */
export function dueAtFor(o, pkg, { site, idgDays }) {
  if (!pkg) return null;
  if (pkg.delegateType === "idg") {
    if (o.reviewed_at == null) return null;
    const days = Number.isFinite(idgDays) && idgDays >= 0 ? idgDays : 7;
    return Number(o.reviewed_at) + days * 24 * 3600 * 1000;
  }
  const created = Number(o.created_at);
  const round = (o.round_id && (site.rounds || []).find((r) => r.id === o.round_id)) || (site.rounds || []).find((r) => (pkg.rounds || []).includes(r.id) && created >= site.dayStart(r.from) && created <= site.dayEnd(r.to));
  if (!round) return null;
  const fee = ((site.feeDeadlines || {}).rounds || []).find((f) => (f.roundIds || []).includes(round.id));
  return fee ? endOfVietnamDay(fee.deadline, site) : null;
}

/* overdue: still unpaid, approved, and past its due moment at `nowMs`. latePaid: paid after the due moment. */
export function paidState(o, dueAt, nowMs) {
  const overdue = o.status === "AWAITING_PAYMENT" && o.reviewed_at != null && dueAt != null && nowMs > dueAt;
  const latePaid = o.status === "PAID" && dueAt != null && o.paid_at != null && Number(o.paid_at) > dueAt;
  return { overdue, latePaid };
}
