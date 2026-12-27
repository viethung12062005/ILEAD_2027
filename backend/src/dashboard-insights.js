import { registrationPkg, pkgAudience } from "./registration-helpers.js";
import { needsHrLetter } from "./hr-approval.js";
import { paidSum } from "./group-payments.js";

/* What the OC has to act on and how the registrations break down. Pure function over rows that are already loaded.
   Aggregates only: no name, e-mail or registration code leaves this file. */

const DAY = 86400e3;
const VN_OFFSET_MS = 7 * 3600e3;
const LOST = new Set(["REJECTED", "CANCELLED", "EXPIRED"]);
/* Below this many payments a median says nothing, so none is given. */
const MIN_FOR_MEDIAN = 3;
const INTERNATIONAL = "International";

export const vnDay = (t) => new Date(Number(t) + VN_OFFSET_MS).toISOString().slice(0, 10);

const daysSince = (t, now) => Math.max(0, Math.floor((now - Number(t)) / DAY));

const median = (list) => {
  if (list.length < MIN_FOR_MEDIAN) return null;
  const s = [...list].sort((a, b) => a - b), mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

/* The people of one registration (three in a Combo 3), each with their own committee, size and payment state. */
export function peopleOf(o, data = {}, payments = []) {
  const intl = (registrationPkg(o)?.delegateType || "vn") === "idg";
  const forms = [data, ...(!intl && Array.isArray(data.members) ? data.members : [])];
  return forms.map((f, i) => {
    const pay = payments[i];
    const paid = o.status === "PAID" || (o.status === "AWAITING_PAYMENT" && pay?.paid === true);
    return {
      committee: intl ? INTERNATIONAL : String(f?.entity || "") || "Not given",
      size: String(f?.tshirt_size || ""),
      newbie: needsHrLetter(data, intl ? "idg" : "vn", i + 1),
      state: paid ? "paid" : o.status === "AWAITING_PAYMENT" ? "awaiting" : o.status === "IN_REVIEW" ? "review" : "lost",
      paidAt: paid ? pay?.paidAt ?? o.paid_at : null
    };
  });
}

/* The same rule as the "Pass mail" chip of the registration list, so the number and the list it opens agree. */
export function passMailMissing(o, payments = [], marks = []) {
  const marked = (position) => marks.some((m) => m.kind === "result_pass" && m.position === position);
  if (payments.length) return payments.some((m) => !m.paymentMailAt && !marked(m.position));
  return !(o.payment_mail_count > 0) && !marked(0);
}

export function insights({ rows, forms, groups, marks, opsFields, now, dueNow, sizes = [] }) {
  const todo = {
    overdue: { n: 0, oldestDays: 0 }, dueSoon: { n: 0 }, grading: { n: 0, oldestDays: 0 }, passMailMissing: { n: 0 }
  };
  const week = { registrations: 0, previousRegistrations: 0 };
  const passToPay = { now: [], before: [] };
  const unpaidAge = { upTo2: 0, upTo5: 0, over5: 0, overdue: 0 };
  const groupsPaid = [0, 0, 0, 0];
  const committees = new Map(), shirts = new Map(), track = new Map();
  const people = { registered: 0, paid: 0, newbies: 0 };
  let overdueVnd = 0;
  const onDay = (t) => {
    const day = vnDay(t);
    if (!track.has(day)) track.set(day, { day, registered: 0, paid: 0 });
    return track.get(day);
  };
  const oldest = (item, t) => { item.n += 1; item.oldestDays = Math.max(item.oldestDays, t); };

  for (const o of rows) {
    const payments = groups.get(o.code) || [];
    const age = now - Number(o.created_at);
    if (age < 7 * DAY) week.registrations += 1;
    else if (age < 14 * DAY) week.previousRegistrations += 1;

    if (o.status === "IN_REVIEW") oldest(todo.grading, daysSince(o.created_at, now));
    if (o.status === "AWAITING_PAYMENT") {
      const { dueAt, overdue } = opsFields(o), due = dueAt ? Date.parse(dueAt) : null;
      if (overdue) { oldest(todo.overdue, daysSince(due, dueNow)); overdueVnd += Math.max(0, Number(o.amount) - paidSum(payments)); }
      else if (due != null && due - dueNow < 2 * DAY) todo.dueSoon.n += 1;
      if (passMailMissing(o, payments, marks.get(o.code))) todo.passMailMissing.n += 1;
      const waited = o.reviewed_at == null ? 0 : daysSince(o.reviewed_at, now);
      unpaidAge[overdue ? "overdue" : waited <= 2 ? "upTo2" : waited <= 5 ? "upTo5" : "over5"] += 1;
    }
    if (o.status === "PAID" && o.paid_at != null && o.reviewed_at != null && Number(o.paid_at) >= Number(o.reviewed_at)) {
      const paidAgo = now - Number(o.paid_at), took = (Number(o.paid_at) - Number(o.reviewed_at)) / DAY;
      if (paidAgo < 7 * DAY) passToPay.now.push(took);
      else if (paidAgo < 14 * DAY) passToPay.before.push(took);
    }
    if (payments.length === 3 && !LOST.has(o.status) && o.status !== "IN_REVIEW") groupsPaid[payments.filter((m) => m.paid).length] += 1;

    for (const p of peopleOf(o, forms.get(o.code), payments)) {
      people.registered += 1;
      onDay(o.created_at).registered += 1;
      const c = committees.get(p.committee) || { name: p.committee, paid: 0, awaiting: 0, review: 0, lost: 0, total: 0 };
      c[p.state] += 1; c.total += 1;
      committees.set(p.committee, c);
      if (p.state !== "paid") continue;
      people.paid += 1;
      if (p.paidAt != null) onDay(p.paidAt).paid += 1;
      if (p.newbie) people.newbies += 1;
      if (p.size) shirts.set(p.size, (shirts.get(p.size) || 0) + 1);
    }
  }

  const rank = (s) => (sizes.includes(s) ? sizes.indexOf(s) : sizes.length);
  return {
    todo, week, people, unpaidAge, overdueVnd,
    passToPay: { medianDays: median(passToPay.now), previousMedianDays: median(passToPay.before) },
    byCommittee: [...committees.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name)),
    groups: { paid0: groupsPaid[0], paid1: groupsPaid[1], paid2: groupsPaid[2], paid3: groupsPaid[3] },
    shirts: [...shirts].map(([size, n]) => ({ size, n })).sort((a, b) => rank(a.size) - rank(b.size) || a.size.localeCompare(b.size)),
    track: [...track.values()].sort((a, b) => (a.day < b.day ? -1 : 1))
  };
}

export const audienceOf = (o) => { const pkg = registrationPkg(o); return pkg ? pkgAudience(pkg) : "vn"; };
