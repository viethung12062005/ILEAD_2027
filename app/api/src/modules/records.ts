/* What needs attention now, settings, the audit log, exports and the privacy erase at the end. */
import type { Db } from "../platform/db.ts";
import type { Auth } from "../platform/auth.ts";
import { bad, HttpError, int, route, text, type Route } from "../platform/http.ts";
import { attendees, attends } from "./audience.ts";
import { audit, ocMember } from "./oc.ts";
import { meals } from "./meals.ts";
import { rooms } from "./desk.ts";
import { buses } from "./roster.ts";
import { agendaDraft } from "./sheets.ts";
import { tight } from "../../../shared/travel.ts";
import { APP_CLOSES, timeOf } from "../../../shared/conference.ts";
import type { Attention, AuditEntry, Settings } from "../../../shared/oc.ts";
import type { Duty } from "../../../shared/types.ts";

const MIN = 60_000, HOUR = 3600_000;
/* The technical reason stays in the log and in Settings. */
const JOBS: Record<string, string> = { scheduled_messages: "Scheduled messages are not going out", breakfast_reminder: "The breakfast reminder did not go out", shift_reminder: "Shift reminders are not going out", participant_sync: "New registrations are not coming in from the website", photo_cleanup: "Old photos are not being deleted", help_escalation: "Waiting help requests are not passed on", sheets: "The exchange with Google Sheets failed" };

async function attention(db: Db, duties: Duty[], now: number): Promise<Attention[]> {
  const items: Attention[] = [], has = (...d: Duty[]) => d.some((x) => duties.includes(x));
  const add = (kind: string, id: string, level: Attention["level"], title: string, detail: string, since: number | null, link: string) => items.push({ id: `${kind}:${id}`, kind, level, title, detail, since, link });
  const to = (screen: string, id: string) => `/oc/${screen}/${encodeURIComponent(id)}`;
  const people = await attendees(db);
  if (has("agenda")) {
    const all = (await db.query("SELECT id, title, starts_at, ends_at, audience FROM agenda_items WHERE ends_at > $1 ORDER BY starts_at, id", [new Date(now)])).rows;
    for (const [i, a] of all.entries()) for (const b of all.slice(i + 1)) {
      if (+b.starts_at >= +a.ends_at) break;
      const both = people.filter((p) => attends(a, p) && attends(b, p)).length;
      if (both) add("agenda", `${a.id}|${b.id}`, "soon", `${a.title} overlaps ${b.title}`, `${both} people are expected at both, from ${timeOf(+b.starts_at)}.`, null, to("agenda", a.id));
    }
  }
  if (has("logistics", "scan")) {
    const twice = (await db.query(`SELECT s.id, s.at, s.checkpoint, p.name FROM scans s JOIN participants p ON p.id=s.participant_id
      WHERE s.conflict AND s.undone_at IS NULL AND s.checkpoint LIKE 'breakfast:%' AND s.at > $1 ORDER BY s.at DESC LIMIT 20`, [new Date(now - 12 * HOUR)])).rows;
    for (const s of twice) add("breakfast", s.id, "soon", "Breakfast collected twice", `${s.name} was scanned again at ${timeOf(+s.at)}.`, +s.at, "/oc/meals");
  }
  if (has("care")) {
    const open = (await db.query("SELECT h.id, h.category, h.at, p.name FROM help_requests h JOIN participants p ON p.id=h.participant_id WHERE h.answer IS NULL AND h.taken_by IS NULL ORDER BY h.at")).rows;
    for (const h of open) if (h.category === "health" || now - +h.at > 10 * MIN) add("help", h.id, "now", h.category === "health" ? "Health request waiting" : "Help request waiting", `${h.name} has not been helped yet.`, +h.at, to("help", h.id));
  }
  if (has("logistics", "people")) {
    for (const room of await rooms(db)) {
      if (room.check.status === "problem") add("room", room.id, "now", `Problem in ${room.name}`, room.check.note ?? "", room.check.at, to("rooms", room.id));
      else if (room.check.status === "none" && room.key.state === "out" && now - room.key.at! >= 60 * MIN) add("room_check", room.id, "soon", `${room.name} has not been checked`, "The key was handed over more than an hour ago.", room.key.at, to("rooms", room.id));
    }
  }
  if (has("logistics")) {
    for (const b of await buses(db)) {
      if (b.departsAt !== null && b.departsAt - now <= 15 * MIN && b.departsAt > now - 2 * HOUR && ["planned", "boarding"].includes(b.state) && b.missing.length) {
        add("bus", b.id, "now", `${b.name}: ${b.missing.length} not on board`, `Leaves at ${timeOf(b.departsAt)}.`, b.departsAt - 15 * MIN, to("buses", b.id));
      }
      const late = b.kind === "bus_return" && !["departed", "arrived", "cancelled"].includes(b.state) ? b.people.filter((p) => tight(b.departsAt, p.flightAt ?? null)) : [];
      if (late.length) add("flight", b.id, "soon", `${b.name}: flight too close`, `${late.map((p) => p.name).slice(0, 3).join(", ")}${late.length > 3 ? ` and ${late.length - 3} more` : ""} may miss a flight with this bus.`, null, to("buses", b.id));
    }
    for (const m of await meals(db, people)) {
      if (m.confirmed && m.startsAt > now - HOUR && Math.abs(m.expected - m.confirmed.count) > 3) add("meal", m.itemId, "soon", `${m.title}: the number changed`, `Confirmed ${m.confirmed.count}, now ${m.expected} expected.`, m.confirmed.at, "/oc/meals");
    }
  }
  if (has("scan", "admin")) {
    const stale = (await db.query("SELECT * FROM devices WHERE unsent > 0 AND seen_at < $1 AND seen_at > $2", [new Date(now - 5 * MIN), new Date(now - 24 * HOUR)])).rows;
    for (const d of stale) add("device", d.device, "now", "A scanner has not sent its scans", `${d.operator}: ${d.unsent} unsent, last seen ${timeOf(+d.seen_at)}.`, +d.seen_at, "/oc/settings");
  }
  if (has("people")) {
    const p = (await db.query("SELECT count(*) AS n, min(created_at) AS since FROM pending_sync_decisions WHERE status='pending'")).rows[0];
    if (p.n) add("sync", "pending", "soon", "Website changes to decide", `${p.n} waiting.`, +p.since, "/oc/decisions");
    const alone = (await db.query("SELECT count(*) AS n FROM participants p WHERE kind='idg' AND state NOT IN ('WITHDRAWN','LEFT','DEPARTED') AND NOT EXISTS (SELECT 1 FROM buddies b JOIN participants x ON x.id=b.buddy_id AND x.state NOT IN ('WITHDRAWN','LEFT','DEPARTED') WHERE b.guest_id=p.id)")).rows[0].n;
    if (alone) add("guest", "buddy", "soon", "International guests without a buddy", `${alone} ${alone === 1 ? "guest has" : "guests have"} nobody to call.`, null, "/oc/guests");
  }
  if (has("admin", "logistics")) {
    const c = (await db.query("SELECT count(*)::int AS n, min(at) AS since FROM sheet_conflicts")).rows[0];
    if (c.n) add("sheet", "conflicts", "soon", "Changed in the app and in the sheet", `${c.n} ${c.n === 1 ? "cell needs" : "cells need"} a decision.`, +c.since, "/oc/sheets");
    for (const p of (await db.query("SELECT tab, paused FROM sheet_tabs WHERE paused IS NOT NULL")).rows) add("sheet", p.tab, "soon", `Sheet tab "${p.tab}" is paused`, `${p.paused.reason}.`, null, "/oc/sheets");
  }
  if (has("agenda")) {
    const n = (await agendaDraft(db)).changes.length;
    if (n) add("agenda_draft", "sheet", "soon", "Agenda changes from the sheet", `${n} ${n === 1 ? "session waits" : "sessions wait"} for Publish.`, null, "/oc/agenda/draft");
  }
  if (has("admin")) {
    const shifts = (await db.query(`SELECT s.id, s.station, s.role, s.starts_at, p.state FROM shifts s LEFT JOIN participants p ON p.id=s.person_id
      WHERE s.ends_at > $1 AND s.starts_at < $2 AND (s.person_id IS NULL OR p.state IN ('WITHDRAWN','LEFT','DEPARTED')) ORDER BY s.starts_at`, [new Date(now), new Date(now + 12 * HOUR)])).rows;
    for (const s of shifts) add("shift", s.id, +s.starts_at - now < HOUR ? "now" : "soon", `Nobody for ${s.role} at ${s.station}`, `Starts at ${timeOf(+s.starts_at)}.`, null, "/oc/roster");
    const push = (await db.query("SELECT * FROM push_health WHERE id=1 AND failed_since_ok >= 5")).rows[0];
    if (push) add("push", "failing", "now", "Notifications are not reaching phones", `${push.last_error}. Tell people in the hall as well, and tell the technical team.`, +push.last_failed_at, "/oc/settings");
    const failed = (await db.query("SELECT * FROM job_runs WHERE last_error IS NOT NULL")).rows;
    for (const j of failed) add("job", j.name, "soon", JOBS[j.name] ?? "A background task failed", "It tries again by itself. If this stays for an hour, tell the technical team.", +j.last_run_at, "/oc/settings");
  }
  return items.sort((a, b) => Number(b.level === "now") - Number(a.level === "now") || (a.since ?? now) - (b.since ?? now));
}

/* Every cell is quoted; a cell a spreadsheet would read as a formula gets an apostrophe. The BOM makes Excel read UTF-8. */
export const csv = (head: string[], rows: unknown[][]) => "\uFEFF" + [head, ...rows].map((row) => row.map((v) => {
  const s = v === null || v === undefined ? "" : v instanceof Date ? new Date(+v + 7 * HOUR).toISOString().slice(0, 16).replace("T", " ") : String(v);
  return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replaceAll('"', '""')}"`;
}).join(",")).join("\r\n") + "\r\n";

const EXPORTS: Record<string, string> = {
  people: "SELECT name, email, committee, country, kind, half, diet, state, away_reason FROM participants WHERE NOT erased ORDER BY committee, name",
  attendance: "SELECT c.checkpoint, p.name, p.committee, c.at AS venue_time, c.late FROM checkins c JOIN participants p ON p.id=c.participant_id ORDER BY c.checkpoint, c.at",
  breakfast: "SELECT to_char(o.day, 'YYYY-MM-DD') AS day, p.name, p.committee, o.choice FROM breakfast_orders o JOIN participants p ON p.id=o.participant_id ORDER BY o.day, p.committee, p.name",
  rooms: `SELECT g.name AS room, p.name, p.committee, m.leader FROM group_members m JOIN groups g ON g.id=m.group_id JOIN participants p ON p.id=m.participant_id
    WHERE g.kind='room' AND p.state<>'WITHDRAWN' ORDER BY g.name, p.name`,
  buses: `SELECT g.name AS bus, p.name, p.committee, c.at AS boarded FROM group_members m JOIN groups g ON g.id=m.group_id JOIN participants p ON p.id=m.participant_id
    LEFT JOIN checkins c ON c.checkpoint='bus:' || g.id AND c.participant_id=p.id WHERE g.kind LIKE 'bus%' AND p.state<>'WITHDRAWN' ORDER BY g.name, p.name`,
  travel: `SELECT p.name, p.committee, p.country, p.kind, t.arrives_at, t.arrives_how, t.flight_in, t.leaves_at, t.flight_out FROM travel t JOIN participants p ON p.id=t.participant_id
    WHERE p.state<>'WITHDRAWN' ORDER BY t.arrives_at, p.name`,
  feedback: "SELECT to_char(day, 'YYYY-MM-DD') AS day, energy, clarity, value, change FROM feedback ORDER BY day, change",
  ratings: `SELECT i.title AS session, s.stars, s.comment, CASE WHEN s.anonymous THEN 'Anonymous' ELSE p.committee END AS "from" FROM session_ratings s JOIN agenda_items i ON i.id=s.item_id
    JOIN participants p ON p.id=s.participant_id ORDER BY i.starts_at, i.id, s.stars, s.comment`,
  closing: `SELECT f.overall, f.recommend, f.best, f.change, CASE WHEN f.anonymous THEN 'Anonymous' ELSE p.committee END AS "from" FROM final_feedback f JOIN participants p ON p.id=f.participant_id
    ORDER BY f.overall, f.recommend, f.best, f.change`,
  merch: `SELECT 'imported order' AS record, o.code AS reference, o.name, o.committee, l->>'sku' AS sku, (l->>'qty')::int AS qty,
      coalesce((SELECT sum(hl.qty) FROM merch_handovers h JOIN merch_handover_lines hl ON hl.handover_id=h.id WHERE h.order_code=o.code AND h.undone_at IS NULL AND hl.sku=l->>'sku'), 0) AS given,
      CASE WHEN o.paid THEN 'paid' ELSE 'unpaid' END AS state, o.created_at AS venue_time FROM merch_imports o, jsonb_array_elements(o.lines) l
    UNION ALL SELECT 'handover', h.order_code, h.receiver, h.committee, hl.sku, hl.qty, hl.qty, CASE WHEN h.undone_at IS NULL THEN 'given' ELSE 'undone' END, h.at
      FROM merch_handovers h JOIN merch_handover_lines hl ON hl.handover_id=h.id
    UNION ALL SELECT 'sale', s.memo, p.name, p.committee, sl.sku, sl.qty - sl.returned - sl.exchanged, NULL, s.state, s.at
      FROM merch_sales s JOIN merch_sale_lines sl ON sl.sale_id=s.id LEFT JOIN participants p ON p.id=s.buyer_id
    ORDER BY record, reference, sku`
};
const HEADS: Record<string, string[]> = {
  people: ["name", "email", "committee", "country", "kind", "half", "diet", "state", "away_reason"], attendance: ["checkpoint", "name", "committee", "venue_time", "late"],
  breakfast: ["day", "name", "committee", "choice"], rooms: ["room", "name", "committee", "leader"], buses: ["bus", "name", "committee", "boarded"],
  travel: ["name", "committee", "country", "kind", "arrives_at", "arrives_how", "flight_in", "leaves_at", "flight_out"], feedback: ["day", "energy", "clarity", "value", "change"], ratings: ["session", "stars", "comment", "from"], closing: ["overall", "recommend", "best", "change", "from"], merch: ["record", "reference", "name", "committee", "sku", "qty", "given", "state", "venue_time"]
};

/* Deletes what identifies a person and keeps the rows that totals are counted from. */
const ERASE = [
  `UPDATE participants SET name='Erased person', email=id::text || '@erased.invalid', country=NULL, diet=NULL, away_reason=NULL, duties='{}', source_code=NULL, source_position=NULL,
    pass_token=gen_random_uuid()::text, hello_token=gen_random_uuid()::text, edited='{}', erased=true`,
  "DELETE FROM notes", "DELETE FROM meetings", "DELETE FROM login_codes", "DELETE FROM sessions", "DELETE FROM push_subscriptions", "DELETE FROM pending_sync_decisions", "DELETE FROM oc_accounts",
  "DELETE FROM incidents WHERE person_id IS NOT NULL", "DELETE FROM contacts", "DELETE FROM devices",
  "UPDATE help_requests SET body='', answer=CASE WHEN answer IS NULL THEN NULL ELSE '' END, answered_by=NULL, taken_by=NULL, history='[]'",
  "UPDATE feedback SET change=NULL", "UPDATE session_ratings SET comment=NULL", "UPDATE final_feedback SET best=NULL, change=NULL", "UPDATE live_questions SET body=''", "UPDATE stay_exceptions SET reason='', by='OC'",
  "UPDATE unlisted SET name='Erased person', note=NULL, operator='OC', outcome=NULL", "UPDATE scans SET operator='OC', reason=NULL, undone_by=NULL, undo_reason=NULL",
  "UPDATE shifts SET brief=''", "UPDATE oc_tasks SET owner='', done_by=CASE WHEN done_by IS NULL THEN NULL ELSE 'OC' END",
  "UPDATE bus_state SET report_by=NULL, report_note=NULL", "UPDATE room_state SET key_person=NULL, check_note=NULL", "UPDATE meal_counts SET by='OC', note=NULL",
  "UPDATE messages SET author='OC'", "UPDATE live_moments SET author='OC'", "UPDATE agenda_versions SET author='OC'",
  "UPDATE merch_imports SET name='Erased person', email='', imported_by='OC'", "UPDATE merch_handovers SET receiver='Erased person', actor='OC', undone_by=NULL, undo_reason=NULL",
  "UPDATE breakfast_orders SET released_by=NULL", "DELETE FROM merch_requests", "DELETE FROM merch_holds", "UPDATE merch_movements SET actor='OC', reason=NULL", "UPDATE merch_sales SET actor='OC', reference=NULL, confirmed_by=NULL, undone_by=NULL, undo_reason=NULL",
  "UPDATE merch_closes SET actor='OC', reason=NULL, confirmed_by=NULL", "UPDATE merch_cash SET actor='OC'",
  "DELETE FROM chat_messages", "DELETE FROM chat_seen", "DELETE FROM photos", "DELETE FROM photo_seen", "DELETE FROM photo_gone", "DELETE FROM room_photos", "DELETE FROM help_photos", "DELETE FROM lockets", "DELETE FROM locket_friends", "DELETE FROM cards", "DELETE FROM travel", "DELETE FROM buddies", "UPDATE track_counts SET by='OC'", "UPDATE day_albums SET updated_by='OC'",
  "UPDATE audit SET actor='OC', detail='{}'"
];

export function recordRoutes(db: Db, auth: Auth): Route[] {
  return [
    route("GET", "/oc/attention", async (r) => {
      const who = await ocMember(db, auth, r);
      return { body: { items: await attention(db, who.duties, r.now) } };
    }),
    route("GET", "/oc/settings", async (r) => {
      await auth.duty(r, "admin");
      const contacts = (await db.query("SELECT name, role, phone FROM contacts ORDER BY position")).rows;
      const jobs = (await db.query("SELECT * FROM job_runs ORDER BY name")).rows.map((j) => ({ name: j.name, lastRunAt: +j.last_run_at, lastError: j.last_error }));
      const pending = (await db.query("SELECT count(*) AS n FROM pending_sync_decisions WHERE status='pending'")).rows[0].n;
      const p = (await db.query("SELECT * FROM push_health WHERE id=1")).rows[0], people = (await db.query("SELECT count(DISTINCT participant_id)::int AS n FROM push_subscriptions")).rows[0].n;
      const devices = (await db.query("SELECT device, operator, checkpoint, unsent, seen_at FROM devices ORDER BY unsent DESC, seen_at DESC LIMIT 50")).rows.map((d) => ({ device: d.device, operator: d.operator, checkpoint: d.checkpoint, unsent: d.unsent, seenAt: +d.seen_at }));
      const push = { people, lastOkAt: p?.last_ok_at ? +p.last_ok_at : null, lastFailedAt: p?.last_failed_at ? +p.last_failed_at : null, lastError: p?.last_error ?? null, failing: p?.failed_since_ok ?? 0 };
      return { body: { contacts, jobs, devices, push, sync: { lastAt: jobs.find((j) => j.name === "participant_sync")?.lastRunAt ?? null, pending } } as Settings };
    }),
    route("PUT", "/oc/contacts", async (r) => {
      const who = await auth.duty(r, "admin"), list = r.body.contacts;
      if (!Array.isArray(list) || list.length > 20) throw bad("Send at most 20 contacts.");
      const rows = list.map((c) => [text(c?.name, "name", 80), text(c?.role, "role", 80), text(c?.phone, "phone", 30)]);
      await db.tx(async (q) => {
        await q.query("SELECT pg_advisory_xact_lock(hashtext('app:contacts'))");
        await q.query("DELETE FROM contacts");
        for (const [i, c] of rows.entries()) await q.query("INSERT INTO contacts VALUES ($1,$2,$3,$4)", [i, ...c]);
        await audit(q, who.actor, "contacts", "contacts", r.now, { count: rows.length });
      });
      return { body: { ok: true } };
    }),
    route("GET", "/oc/audit", async (r) => {
      await auth.duty(r, "admin");
      const before = r.query.get("before") ? int(Number(r.query.get("before")), "before", 1, Number.MAX_SAFE_INTEGER) : Number.MAX_SAFE_INTEGER;
      const q = (r.query.get("q") ?? "").slice(0, 80).replace(/[\\%_]/g, "\\$&");
      const rows = (await db.query("SELECT * FROM audit WHERE id < $1 AND (actor ILIKE $2 OR action ILIKE $2 OR target ILIKE $2) ORDER BY id DESC LIMIT 100", [before, `%${q}%`])).rows;
      return { body: { entries: rows.map((a): AuditEntry => ({ id: a.id, actor: a.actor, action: a.action, target: a.target, detail: a.detail, at: +a.at })) } };
    }),
    route("GET", "/oc/export/:what", async (r) => {
      const who = await auth.duty(r, "admin"), what = r.params[0];
      if (!Object.hasOwn(EXPORTS, what)) throw new HttpError(404, "Not found.", "not_found");
      const rows = (await db.query(EXPORTS[what])).rows, head = HEADS[what];
      await audit(db, who.actor, "export", what, r.now, { rows: rows.length });
      return { raw: { type: "text/csv; charset=utf-8", text: csv(head, rows.map((row) => head.map((h) => row[h]))), filename: `ilead-${what}.csv` } };
    }),
    route("POST", "/oc/privacy/erase", async (r) => {
      await auth.duty(r, "admin");
      if (r.body.confirm !== "ERASE") throw bad('Type "ERASE" to confirm.');
      if (r.now < APP_CLOSES) throw new HttpError(409, "Personal data can be erased after the app closes on 14 February.", "too_early");
      await db.tx(async (q) => {
        await q.query("SELECT pg_advisory_xact_lock(hashtext('app:sync'))");
        for (const sql of ERASE) await q.query(sql);
        await audit(q, "OC", "privacy_erase", "all", r.now);
      });
      return { body: { ok: true } };
    })
  ];
}
