import { ts, ms } from "./db.js";
import { HttpError, bad } from "./registration-validation.js";
import { membersOf } from "./group-payments.js";

/* "Mark as sent manually": the OC sent a mail outside the system (for example from their own mailbox) and records it here.
   A mark stores who and when. It sends nothing and never touches the system's own sent counters, so a real send stays possible later. */
export const MARK_KINDS = Object.freeze({
  result_pass: { permission: "orders.manage", status: ["AWAITING_PAYMENT", "PAID"] },
  result_fail: { permission: "orders.manage", status: ["REJECTED"] },
  payment_confirmed: { permission: "payments.manage", status: ["PAID"] },
  payment_request: { permission: "payments.manage", status: ["AWAITING_PAYMENT"] }
});
const NOTE_MAX = 500;

/* All marks of the given registrations, grouped by code, in the shape the admin rows carry. */
export async function loadMailMarks(db, codes) {
  const out = new Map();
  if (!codes.length) return out;
  const rows = (await db.query(
    `SELECT registration_code, kind, position, via, marks, ${ms("first_at")} AS first_at, first_by, ${ms("last_at")} AS last_at, last_by, last_note
       FROM registration_mail_marks WHERE registration_code = ANY($1::text[]) ORDER BY registration_code, kind, position`, [codes])).rows;
  for (const r of rows) {
    const list = out.get(r.registration_code) || [];
    list.push({
      kind: r.kind, position: r.position, via: r.via, marks: r.marks,
      firstAt: new Date(Number(r.first_at)).toISOString(), firstBy: r.first_by,
      lastAt: new Date(Number(r.last_at)).toISOString(), lastBy: r.last_by, note: r.last_note || null
    });
    out.set(r.registration_code, list);
  }
  return out;
}

export function createMailMarks({ tx, one, now }) {
  async function markMailSent(code, by, body) {
    const input = body && typeof body === "object" && !Array.isArray(body) ? body : {};
    for (const k of Object.keys(input)) if (!["kind", "confirm", "note", "member"].includes(k)) throw bad(`Unknown field "${k}".`);
    if (input.confirm !== true) throw new HttpError(400, "Confirm that this mail was already sent by hand.", "confirmation_required");
    const rule = MARK_KINDS[input.kind];
    if (!rule) throw bad("\"kind\" must be result_pass, result_fail, payment_confirmed or payment_request.");
    if (input.note != null && (typeof input.note !== "string" || input.note.length > NOTE_MAX)) throw bad(`"note" must be text of at most ${NOTE_MAX} characters.`);
    const note = typeof input.note === "string" && input.note.trim() ? input.note.trim() : null;
    if (input.member != null && !(Number.isInteger(input.member) && input.member >= 1 && input.member <= 3)) throw bad("\"member\" must be 1, 2 or 3.");
    const actor = String(by || "admin").slice(0, 80);
    return tx(async (q) => {
      const o = await one(q, "SELECT code, status FROM registrations WHERE code=$1 FOR UPDATE", [code]);
      if (!o) throw new HttpError(404, "Registration not found.", "not_found");
      const members = await membersOf(q, code);
      let positions = [0];
      if (members.length) {
        /* Combo 3: every member gets their own mail, so the mark is per member (all members that the mail applies to when none is named). */
        const fits = (m) => input.kind === "payment_confirmed" ? m.paid : input.kind === "result_fail" ? true : !m.paid;
        const chosen = input.member ? members.filter((m) => m.position === input.member) : members.filter(fits);
        if (input.member && !chosen.length) throw new HttpError(404, "Member not found.", "not_found");
        if (!chosen.length || (input.member && !fits(chosen[0]) && input.kind !== "result_pass")) throw new HttpError(409, "This mail does not apply to this registration now.", "mail_not_applicable");
        positions = chosen.map((m) => m.position);
      } else if (!rule.status.includes(o.status)) {
        throw new HttpError(409, "This mail does not apply to this registration now.", "mail_not_applicable");
      }
      const at = now();
      const results = [];
      for (const position of positions) {
        const prior = await one(q, "SELECT marks FROM registration_mail_marks WHERE registration_code=$1 AND kind=$2 AND position=$3", [code, input.kind, position]);
        /* A second mark adds a log line but not a second count: "sent" is a state, and the totals count registrations. */
        await q.query(
          `INSERT INTO registration_mail_marks (registration_code, kind, position, via, marks, first_at, first_by, last_at, last_by, last_note)
           VALUES ($1,$2,$3,'manual',1,${ts(4)},$5,${ts(4)},$5,$6)
           ON CONFLICT (registration_code, kind, position) DO UPDATE SET marks = registration_mail_marks.marks + 1, last_at=${ts(4)}, last_by=$5, last_note=$6`,
          [code, input.kind, position, at, actor, note]);
        results.push({ position, first: !prior });
      }
      await q.query(`INSERT INTO registration_edits (registration_code, at, by_user, kind, changes) VALUES ($1,${ts(2)},$3,'mail_marked',$4)`,
        [code, at, actor, JSON.stringify({ kind: input.kind, via: "manual", note, positions, first: results.every((r) => r.first) })]);
      return { marked: true, kind: input.kind, via: "manual", sent: false, positions, first: results.every((r) => r.first) };
    });
  }
  return { markMailSent };
}
