/* Delegate Tracking Tool, data side (README "Delegate Tracking Tool"). Reads the database and the admin export once per sync and builds
   one person-level model: a Combo 3 registration is three people, every other registration is one. All tracking tabs are built from it.
   Money is the stored amounts (the registration amount, or the member's own share for Combo 3); nothing is priced here. */
import { SITE, packageById } from "./catalog.js";
import { ms } from "./db.js";
import { loadGrading } from "./grading.js";
import { vatRequested } from "./registration-helpers.js";

const HOUR = 3_600_000;
export const vnTime = (v) => (v == null || v === "" ? "" : new Date(Number(v) + 7 * HOUR).toISOString().slice(0, 16).replace("T", " "));
const vnDate = (v) => new Date(Number(v) + 7 * HOUR).toISOString().slice(0, 10);

/* The grading words of the admin app. */
export const GRADE = { IN_REVIEW: "In review", AWAITING_PAYMENT: "Pass", PAID: "Pass", REJECTED: "Fail", CANCELLED: "Cancelled", EXPIRED: "Expired" };
export const PASSED = new Set(["AWAITING_PAYMENT", "PAID"]);

/* A registration made since migration 041 stores its round (registrations.round_id): that is used as it is, so changing the dates of a
   round later never moves existing people between tabs. An older row has none: it belongs to the round of its package whose window holds
   the day it was made (Vietnam time); made outside every window of its package, it goes to the latest round of the package that had started,
   else to the package's first round. IDG registrations are the IDG round. */
export function roundOf(createdMs, pkgId, rounds = SITE.rounds, storedRoundId = null) {
  if (storedRoundId && rounds.some((r) => r.id === storedRoundId)) return storedRoundId;
  const pkg = packageById(pkgId);
  if (pkg?.delegateType === "idg") return rounds.find((r) => (pkg.rounds || []).includes(r.id))?.id || "idg";
  const mine = rounds.filter((r) => (pkg ? (pkg.rounds || []).includes(r.id) : (packageById("idg")?.rounds || []).indexOf(r.id) < 0));
  const pool = mine.length ? mine : rounds;
  const day = vnDate(createdMs);
  const hit = pool.find((r) => day >= r.from && day <= r.to);
  if (hit) return hit.id;
  const started = pool.filter((r) => r.from <= day).sort((a, b) => (a.from < b.from ? -1 : 1));
  return (started.length ? started[started.length - 1] : pool[0]).id;
}

const NOTHING = /^(|none|no|n\/a|na|nil|nothing|normal|regular|no preference|no allerg(y|ies)|khong|không|-|\.|i don'?t have.*|i do not have.*)$/i;
export const worthActing = (v) => !NOTHING.test(String(v ?? "").trim());

/* Everything the tabs read. `table` is the admin export (header row first); `answers` maps a registration code to its parsed form answers. */
export async function loadModel({ db, table, answers, now, rounds = SITE.rounds }) {
  const [head, ...rows] = table;
  const col = (n) => head.indexOf(n);
  const due = new Map();
  for (const r of rows) {
    if (Number(r[col("member_no")]) >= 2) continue;
    due.set(r[0], { dueAt: r[col("dueAt")] || "", overdue: r[col("overdue")] === true || r[col("overdue")] === "true" });
  }
  const regs = (await db.query(`SELECT code, name, email, phone, status, package_id, amount, transfer_content, confirmed_by, reviewed_by, rejected_by, reject_reason,
      cancelled_by, round_id, ${ms("created_at")} AS created, ${ms("expires_at")} AS expires, ${ms("paid_at")} AS paid_at, ${ms("reviewed_at")} AS reviewed_at,
      ${ms("rejected_at")} AS rejected_at, ${ms("cancelled_at")} AS cancelled_at FROM registrations ORDER BY created_at, code`)).rows;
  const pays = new Map();
  for (const p of (await db.query(`SELECT registration_code AS code, position, amount, transfer_content, ${ms("confirmed_at")} AS confirmed_at, confirmed_by
      FROM registration_member_payments ORDER BY registration_code, position`)).rows) {
    if (!pays.has(p.code)) pays.set(p.code, []);
    pays.get(p.code).push(p);
  }
  const lastLog = new Map();
  for (const l of (await db.query(`SELECT DISTINCT ON (registration_code) registration_code AS code, by, note, ${ms("at")} AS at FROM registration_status_log
      WHERE to_status IN ('CANCELLED', 'EXPIRED') ORDER BY registration_code, at DESC, id DESC`)).rows) lastLog.set(l.code, l);
  const files = new Map();
  for (const f of (await db.query("SELECT registration_code AS code, kind FROM registration_files GROUP BY registration_code, kind")).rows) {
    if (!files.has(f.code)) files.set(f.code, new Set());
    files.get(f.code).add(f.kind);
  }

  const grading = await loadGrading(db);
  const persons = [];
  const registrations = [];
  for (const o of regs) {
    const pkg = packageById(o.package_id);
    const idg = pkg?.delegateType === "idg";
    const d = answers.get(o.code) || {};
    const members = Array.isArray(d.members) ? d.members : [];
    const pay = pays.get(o.code) || [];
    const size = pkg?.groupSize || (members.length ? members.length + 1 : 0) || pay.length || 1;
    const round = roundOf(o.created, o.package_id, rounds, o.round_id);
    const grade = GRADE[o.status] || "In review";
    const log = lastLog.get(o.code);
    let reason = "", by = "", at = null;
    if (o.status === "REJECTED") { reason = o.reject_reason || ""; by = o.rejected_by || ""; at = o.rejected_at; }
    else if (PASSED.has(o.status)) { by = o.reviewed_by || ""; at = o.reviewed_at; }
    else if (o.status === "CANCELLED") { reason = log?.note || ""; by = o.cancelled_by || log?.by || ""; at = o.cancelled_at ?? log?.at; }
    else if (o.status === "EXPIRED") { reason = log?.note || ""; by = log?.by || "system"; at = log?.at ?? o.expires; }
    const reg = { code: o.code, status: o.status, grade, reason, by, at, round, idg, group: size > 1, groupCode: d.group_code || "", pkg: o.package_id, data: d, created: o.created,
      lead: o, ...(due.get(o.code) || { dueAt: "", overdue: false }), fileKinds: files.get(o.code) || new Set(),
      ...grading.picOf({ code: o.code, idg, entity: d.entity, created: o.created }) };
    const joined = new Map(grading.odOf(o.code).map((x) => [x.position, x]));
    registrations.push(reg);
    for (let p = 1; p <= size; p++) {
      const m = p === 1 ? d : members[p - 2] || {};
      const pm = pay.find((x) => x.position === p);
      const share = pm ? Number(pm.amount) : (p === 1 ? Number(o.amount) : 0);
      const paid = pm ? pm.confirmed_at != null : (o.status === "PAID" || o.paid_at != null);
      const person = {
        reg, code: o.code, position: p, name: p === 1 ? o.name : m.full_name || "", email: p === 1 ? o.email : m.email || "", phone: p === 1 ? (o.phone || d.phone || "") : m.phone || "",
        lc: idg ? (d.aiesec_country || d.nation || "") : m.entity || "", entity: m.entity || "", nation: idg ? (d.aiesec_country || d.nation || "") : m.nation || "", idg,
        pkg: o.package_id, round, status: o.status, grade, passed: PASSED.has(o.status),
        amount: share, paid, paidAt: pm ? pm.confirmed_at : o.paid_at, confirmedBy: pm ? pm.confirmed_by : o.confirmed_by,
        content: pm ? pm.transfer_content : (o.transfer_content || o.code),
        vat: p === 1 ? vatRequested(d) : vatRequested({ vat_invoice: m.vat_invoice ?? d.vat_invoice }),
        tshirt: m.tshirt_size || "", food: m.food_preference ?? "", medical: m.medical ?? "", function: m.function || "", role: m.role || "",
        dob: m.date_of_birth || "", social: m.social_link || m.facebook || "", emergency: m.emergency_contact || ""
      };
      person.official = person.passed && person.paid;
      person.odGroup = joined.get(p) || null;
      persons.push(person);
    }
  }
  const roundName = (id) => rounds.find((r) => r.id === id)?.name || id;
  return { persons, registrations, now, roundName };
}
