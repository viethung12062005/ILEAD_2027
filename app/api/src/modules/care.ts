/* Help desk and incidents. Health and safety come first: they are pushed at once and never wait for quiet hours. */
import type { Db, Row } from "../platform/db.ts";
import type { Auth } from "../platform/auth.ts";
import type { Push } from "../platform/push.ts";
import { bad, HttpError, route, text, uuid, type Route } from "../platform/http.ts";
import { attendees, brief, onDay } from "./audience.ts";
import { anyDuty, audit } from "./oc.ts";
import { clearMessage } from "./chat.ts";
import { URGENT, type HelpItem, type HelpState, type Incident } from "../../../shared/oc.ts";
import { DAYS, dayOf } from "../../../shared/conference.ts";

const DAY = 24 * 3600_000;
/* First team for a new request (design/app/SCOPE.md section 5). */
const TEAMS: Record<string, string> = {
  health: "health", safety: "safety", report: "safety", food: "food", bus: "transport", session: "content", payment: "finance"
};
export const teamOf = (r: Row): string => r.team ?? TEAMS[r.category] ?? "desk";
export const helpState = (r: Row): HelpState => (r.answer ? "answered" : r.taken_by ? "taken" : "open");
const INCIDENT_KINDS = ["health", "safety", "missing", "conduct", "venue", "other"];

/* The notice says nothing about the person: it can be read on a locked phone. */
export async function careAlert(db: Db, push: Push, category: string): Promise<void> {
  const ids = (await db.query("SELECT id FROM participants WHERE state NOT IN ('WITHDRAWN','LEFT','DEPARTED') AND duties && ARRAY['admin','care']")).rows;
  if (ids.length) push.send({ title: category === "health" ? "Health request" : "Safety request", body: "Somebody needs care now. Open the help desk.", audience: ids.map((p) => `person:${p.id}`), link: "/oc/help" });
}

export function careRoutes(db: Db, auth: Auth): Route[] {
  return [
    /* What delegates said about each session and about the conference. Names never leave this query: an open answer shows its committee, an anonymous one shows nothing. */
    route("GET", "/oc/feedback", async (r) => {
      await anyDuty(auth, r, ["care", "admin"]);
      const by = (a: Row) => (a.anonymous ? "Anonymous" : a.committee || "No committee");
      const sessions = (await db.query(`SELECT i.id, i.title, i.starts_at, count(*)::int AS n, round(avg(s.stars), 1)::float AS stars FROM session_ratings s JOIN agenda_items i ON i.id=s.item_id GROUP BY i.id ORDER BY i.starts_at, i.id`)).rows;
      const said = (await db.query(`SELECT s.item_id, s.stars, s.comment, s.anonymous, p.committee FROM session_ratings s JOIN participants p ON p.id=s.participant_id WHERE s.comment IS NOT NULL ORDER BY s.at DESC`)).rows;
      const all = (await db.query(`SELECT count(*)::int AS n, round(avg(overall), 1)::float AS overall,
        count(*) FILTER (WHERE recommend >= 9)::int AS promoters, count(*) FILTER (WHERE recommend <= 6)::int AS detractors FROM final_feedback`)).rows[0];
      const notes = (await db.query(`SELECT f.best, f.change, f.anonymous, p.committee FROM final_feedback f JOIN participants p ON p.id=f.participant_id WHERE f.best IS NOT NULL OR f.change IS NOT NULL ORDER BY f.at DESC`)).rows;
      /* How many of the people at the venue answered. A committee with one or two people is counted under Others, so nobody can be picked out. */
      const people = (await attendees(db)).filter((p) => p.kind !== "oc" && p.kind !== "night"), answers = (await db.query("SELECT day, participant_id FROM feedback")).rows;
      const days = DAYS.filter((d) => d.date <= dayOf(r.now)).map((d) => {
        const here = people.filter((p) => onDay(p, d.date)), by = new Set(answers.filter((a) => a.day === d.date).map((a) => a.participant_id)), sizes = new Map<string, number>(), rows = new Map<string, { committee: string; present: number; n: number }>();
        for (const p of here) sizes.set(p.committee, (sizes.get(p.committee) ?? 0) + 1);
        for (const p of here) {
          const committee = p.committee && sizes.get(p.committee)! > 2 ? p.committee : "Others", row = rows.get(committee) ?? { committee, present: 0, n: 0 };
          row.present++;
          if (by.has(p.id)) row.n++;
          rows.set(committee, row);
        }
        return { day: d.date, present: here.length, n: here.filter((p) => by.has(p.id)).length, committees: [...rows.values()].sort((a, b) => a.n / a.present - b.n / b.present || a.committee.localeCompare(b.committee)) };
      });
      return { body: {
        days,
        sessions: sessions.map((x) => ({ id: x.id, title: x.title, at: +x.starts_at, n: x.n, stars: x.stars, comments: said.filter((c) => c.item_id === x.id).map((c) => ({ stars: c.stars, text: c.comment, by: by(c) })) })),
        closing: { n: all.n, overall: all.overall, score: all.n ? Math.round(((all.promoters - all.detractors) / all.n) * 100) : null, notes: notes.map((c) => ({ best: c.best, change: c.change, by: by(c) })) }
      } };
    }),
    route("GET", "/oc/help", async (r) => {
      await auth.duty(r, "care");
      const rows = (await db.query(`SELECT h.*, p.name, p.committee, p.kind, p.half, p.diet, p.state, p.away_reason,
          EXISTS (SELECT 1 FROM chat_messages c WHERE c.id=h.chat_message AND c.deleted_at IS NULL) AS chat_there, EXISTS (SELECT 1 FROM help_photos f WHERE f.request_id=h.id) AS photo,
          (SELECT g.name FROM group_members m JOIN groups g ON g.id=m.group_id WHERE m.participant_id=p.id AND g.kind='room' LIMIT 1) AS room
        FROM help_requests h JOIN participants p ON p.id=h.participant_id
        WHERE h.answer IS NULL OR coalesce(h.answered_at, h.at) > $1
        ORDER BY (h.answer IS NOT NULL), (h.category = ANY($2)) DESC, h.at, h.id LIMIT 500`, [new Date(r.now - DAY), URGENT])).rows;
      const requests: HelpItem[] = rows.map((h) => ({
        id: h.id, category: h.category, body: h.body, at: +h.at, person: brief({ ...h, id: h.participant_id }), room: h.room, state: helpState(h), team: teamOf(h),
        takenBy: h.taken_by, answer: h.answer, answeredBy: h.answered_by, reopened: h.reopened, photo: h.photo,
        chat: h.chat_message ? { id: h.chat_message, there: h.chat_there } : null
      }));
      return { body: { requests } };
    }),
    route("GET", "/oc/help/:id/photo", async (r) => {
      await auth.duty(r, "care");
      const f = (await db.query("SELECT image FROM help_photos WHERE request_id=$1", [uuid(r.params[0], "id")])).rows[0];
      if (!f) throw new HttpError(404, "There is no photo.", "not_found");
      return { image: { data: f.image, seconds: 0 } };
    }),
    /* Only a message that a member showed to the OC. */
    route("DELETE", "/oc/help/:id/chat-message", async (r) => {
      const who = await auth.duty(r, "care"), id = uuid(r.params[0], "id");
      await db.tx(async (q) => {
        const h = (await q.query("SELECT chat_message FROM help_requests WHERE id=$1", [id])).rows[0];
        if (!h?.chat_message) throw new HttpError(404, "This request shows no chat message.", "not_found");
        if (await clearMessage(q, h.chat_message, r.now)) await audit(q, who.actor, "chat_remove", h.chat_message, r.now);
      });
      return { body: { ok: true } };
    }),
    route("POST", "/oc/help/:id", async (r) => {
      const who = await auth.duty(r, "care"), id = uuid(r.params[0], "id"), action = r.body.action ?? "answer";
      const said = action === "answer" ? text(r.body.text ?? r.body.answer, "answer", 600) : null;
      const team = action === "route" ? text(r.body.team, "team", 40) : null;
      if (!["take", "release", "answer", "route", "reopen"].includes(action as string)) throw bad("Unknown action.");
      await db.tx(async (q) => {
        /* The row lock makes two people taking the same request a matter of who came first. */
        const h = (await q.query("SELECT * FROM help_requests WHERE id=$1 FOR UPDATE", [id])).rows[0];
        if (!h) throw new HttpError(404, "Not found.", "not_found");
        const held = h.taken_by && h.taken_by !== who.actor;
        if (action === "take" || action === "answer") {
          if (h.answer) {
            if (action === "answer" && h.answer === said && h.answered_by === who.actor) return;
            throw new HttpError(409, "Somebody already answered this.", "answered");
          }
          if (held) throw new HttpError(409, `${h.taken_by} is handling this.`, "taken");
          if (action === "take" && h.taken_by) return;
          if (action === "take") await q.query("UPDATE help_requests SET taken_by=$2, taken_at=$3 WHERE id=$1", [id, who.actor, new Date(r.now)]);
          else await q.query("UPDATE help_requests SET answer=$2, answered_by=$3, answered_at=$4 WHERE id=$1", [id, said, who.actor, new Date(r.now)]);
        } else if (action === "release") {
          if (!h.taken_by) return;
          /* Any care member may free a request, because the holder may be gone; the log says who held it. */
          await q.query("UPDATE help_requests SET taken_by=NULL, taken_at=NULL WHERE id=$1", [id]);
        } else if (action === "route") {
          if (h.team === team) return;
          await q.query("UPDATE help_requests SET team=$2, taken_by=NULL, taken_at=NULL WHERE id=$1", [id, team]);
        } else {
          if (!h.answer) return;
          await q.query(`UPDATE help_requests SET history = history || jsonb_build_array(jsonb_build_object('answer', answer, 'by', answered_by)),
            answer=NULL, answered_by=NULL, answered_at=NULL, taken_by=NULL, taken_at=NULL, escalated_at=NULL, reopened=reopened+1 WHERE id=$1`, [id]);
        }
        await audit(q, who.actor, `help_${action}`, id, r.now, team ? { team } : action === "release" ? { heldBy: h.taken_by } : {});
      });
      return { body: { ok: true } };
    }),
    route("POST", "/me/help/:id/reopen", async (r) => {
      const me = await auth.participant(r), id = uuid(r.params[0], "id"), more = text(r.body.text, "text", 600, 3);
      await db.tx(async (q) => {
        const h = (await q.query("SELECT * FROM help_requests WHERE id=$1 AND participant_id=$2 FOR UPDATE", [id, me])).rows[0];
        if (!h) throw new HttpError(404, "Not found.", "not_found");
        if (!h.answer) return;
        if (h.reopened >= 5) throw new HttpError(409, "Please talk to the OC desk about this one.", "limit");
        await q.query(`UPDATE help_requests SET history = history || jsonb_build_array(jsonb_build_object('answer', answer, 'by', answered_by)),
          body=body || $2, answer=NULL, answered_by=NULL, answered_at=NULL, taken_by=NULL, taken_at=NULL, escalated_at=NULL, reopened=reopened+1, at=$3 WHERE id=$1`,
          [id, `\nReopened: ${more}`, new Date(r.now)]);
      });
      return { body: { ok: true } };
    }),
    route("POST", "/oc/replies", async (r) => {
      const who = await auth.duty(r, "care");
      await db.query("INSERT INTO feedback_replies (said, did, at) VALUES ($1,$2,$3)", [text(r.body.said, "said", 200), text(r.body.did, "did", 200), new Date(r.now)]);
      await audit(db, who.actor, "feedback_reply", "", r.now);
      return { body: { ok: true } };
    }),

    route("GET", "/oc/incidents", async (r) => {
      await careOrAdmin(auth, r);
      const rows = (await db.query(`SELECT i.*, p.id AS pid, p.name, p.committee, p.kind AS pkind, p.half, p.diet, p.state AS pstate, p.away_reason,
          coalesce((SELECT json_agg(json_build_object('text', n.text, 'by', n.by, 'at', floor(extract(epoch FROM n.at)*1000)) ORDER BY n.seq) FROM incident_notes n WHERE n.incident_id=i.id), '[]') AS notes
        FROM incidents i LEFT JOIN participants p ON p.id=i.person_id ORDER BY (i.state='closed'), (i.severity='high') DESC, i.opened_at DESC LIMIT 300`)).rows;
      const incidents: Incident[] = rows.map((i) => ({
        id: i.id, kind: i.kind, severity: i.severity, title: i.title, place: i.place,
        person: i.pid ? brief({ ...i, id: i.pid, kind: i.pkind, state: i.pstate }) : null,
        state: i.state, openedAt: +i.opened_at, openedBy: i.opened_by, notes: i.notes
      }));
      return { body: { incidents } };
    }),
    route("POST", "/oc/incidents", async (r) => {
      const who = await careOrAdmin(auth, r), b = r.body, id = uuid(b.id, "id");
      if (!INCIDENT_KINDS.includes(b.kind as string)) throw bad("Unknown kind of incident.");
      if (b.severity !== "low" && b.severity !== "high") throw bad("Unknown severity.");
      const person = b.personId ? uuid(b.personId, "personId") : null;
      const v = [id, b.kind, b.severity, text(b.title, "title", 120), text(b.place, "place", 120), person, new Date(r.now), who.actor], note = text(b.note, "note", 2000);
      await db.tx(async (q) => {
        if (person && !(await q.query("SELECT 1 FROM participants WHERE id=$1", [person])).rowCount) throw bad("Unknown person.");
        const added = await q.query("INSERT INTO incidents (id,kind,severity,title,place,person_id,opened_at,opened_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (id) DO NOTHING", v);
        if (!added.rowCount) return;
        await q.query("INSERT INTO incident_notes (incident_id,text,by,at) VALUES ($1,$2,$3,$4)", [id, note, who.actor, new Date(r.now)]);
        /* The audit log keeps no health detail. */
        await audit(q, who.actor, "incident_open", id, r.now, { kind: b.kind, severity: b.severity });
      });
      return { body: { id } };
    }),
    route("POST", "/oc/incidents/:id/notes", async (r) => {
      const who = await careOrAdmin(auth, r), id = uuid(r.params[0], "id"), note = text(r.body.text, "text", 2000), close = r.body.close === true;
      await db.tx(async (q) => {
        if (!(await q.query("SELECT 1 FROM incidents WHERE id=$1 FOR UPDATE", [id])).rowCount) throw new HttpError(404, "Not found.", "not_found");
        const last = (await q.query("SELECT text, by FROM incident_notes WHERE incident_id=$1 ORDER BY seq DESC LIMIT 1", [id])).rows[0];
        if (!last || last.text !== note || last.by !== who.actor) await q.query("INSERT INTO incident_notes (incident_id,text,by,at) VALUES ($1,$2,$3,$4)", [id, note, who.actor, new Date(r.now)]);
        if (close && (await q.query("UPDATE incidents SET state='closed' WHERE id=$1 AND state='open'", [id])).rowCount) await audit(q, who.actor, "incident_close", id, r.now);
      });
      return { body: { ok: true } };
    })
  ];
}

async function careOrAdmin(auth: Auth, r: Parameters<Auth["who"]>[0]) {
  const who = await auth.who(r);
  if (!who.duties.includes("care") && !who.duties.includes("admin")) throw new HttpError(403, "You do not have this duty.", "forbidden");
  return who;
}
