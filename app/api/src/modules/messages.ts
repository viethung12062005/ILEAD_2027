/* Messages from the OC: now, later, or held until the venue wakes up. */
import type { Db, Q, Row } from "../platform/db.ts";
import type { Auth } from "../platform/auth.ts";
import type { Note, Push, Topic } from "../platform/push.ts";
import { bad, HttpError, int, route, text, type Route } from "../platform/http.ts";
import { attendees, readAudience, reaches, resolveStations } from "./audience.ts";
import { audit } from "./oc.ts";
import { APP_CLOSES, dayOf, quietUntil } from "../../../shared/conference.ts";
import type { SentMessage } from "../../../shared/oc.ts";

export { quietUntil };

interface Draft { title: string; body: string; audience: string[]; exclude?: string[]; urgent?: boolean; ack?: boolean; link?: string | null; author: string; asked?: string[]; askedExclude?: string[] }
const recipients = async (q: Q, audience: string[], exclude: string[]) => (await attendees(q)).filter((p) => reaches(audience, p.words) && !reaches(exclude, p.words));
/* Urgent messages, messages to confirm and changes of the plan have no topic, so nobody can switch them off. */
const topicOf = (m: Row): Topic | undefined => (m.urgent || m.ack || m.link?.startsWith("/agenda") ? undefined : m.link?.startsWith("/breakfast") ? "meal" : "news");
const noteOf = (m: Row): Note => ({ title: m.title, body: m.body, audience: m.audience, exclude: m.exclude, link: m.link || "/messages", topic: topicOf(m) });

/* Stores a message. With sendAt it waits (at = infinity, so nobody sees it) until the sender job releases it.
   Returns the note to push once the transaction is committed. */
export async function postMessage(q: Q, m: Draft, now: number, sendAt: number | null): Promise<{ id: number; count: number; note: Note | null }> {
  const exclude = m.exclude ?? [];
  const count = (await recipients(q, m.audience, exclude)).length;
  const row = (await q.query(`INSERT INTO messages (title,body,audience,urgent,link,at,author,exclude,ack,send_at,state,recipients,asked,asked_exclude)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
    [m.title, m.body, m.audience, !!m.urgent, m.link ?? null, sendAt === null ? new Date(now) : "infinity", m.author, exclude, !!m.ack,
      sendAt === null ? null : new Date(sendAt), sendAt === null ? "sent" : "scheduled", count, m.asked ?? null, m.askedExclude ?? null])).rows[0];
  return { id: row.id, count, note: sendAt === null ? noteOf(row) : null };
}

/* Releases what is due. Each row is claimed with a lock, so two servers never send it twice and a cancel either wins or is told it is late. */
export async function sendDue(db: Db, push: Push, now: number): Promise<number> {
  const notes = await db.tx(async (q) => {
    const due = (await q.query("SELECT * FROM messages WHERE state='scheduled' AND send_at <= $1 ORDER BY send_at, id LIMIT 50 FOR UPDATE SKIP LOCKED", [new Date(now)])).rows;
    const out: Note[] = [];
    for (const m of due) {
      /* Who is on a station and who is expected are both decided at the moment of sending. */
      const audience = m.asked ? await resolveStations(q, m.asked, now) : m.audience;
      const exclude = m.asked_exclude ? await resolveStations(q, m.asked_exclude, now) : m.exclude;
      const count = (await recipients(q, audience, exclude)).length;
      await q.query("UPDATE messages SET state='sent', at=$2, audience=$3, exclude=$4, recipients=$5 WHERE id=$1", [m.id, new Date(now), audience, exclude, count]);
      out.push(noteOf({ ...m, audience, exclude }));
    }
    return out;
  });
  for (const n of notes) push.send(n);
  return notes.length;
}

export function messageRoutes(db: Db, auth: Auth, push: Push): Route[] {
  return [
    route("GET", "/oc/messages", async (r) => {
      await auth.duty(r, "messages");
      const rows = (await db.query("SELECT * FROM messages ORDER BY coalesce(send_at, at) DESC, id DESC LIMIT 60")).rows;
      const ids = rows.map((m) => m.id);
      const [people, read, seen] = [
        await attendees(db),
        (await db.query("SELECT id, read_messages_at FROM participants WHERE read_messages_at IS NOT NULL")).rows,
        (await db.query("SELECT message_id, participant_id FROM message_seen WHERE message_id = ANY($1)", [ids])).rows
      ];
      const readAt = new Map(read.map((p) => [p.id, +p.read_messages_at]));
      const confirmed = new Set(seen.map((s) => `${s.message_id}/${s.participant_id}`));
      const messages: SentMessage[] = rows.map((m) => {
        const to = m.state === "cancelled" ? [] : people.filter((p) => reaches(m.audience, p.words) && !reaches(m.exclude, p.words));
        const when = +(m.state === "sent" ? m.at : m.send_at ?? m.at);
        const sent = m.state === "sent";
        const count: number = sent && m.recipients !== null ? m.recipients : to.length;
        return {
          id: m.id, title: m.title, body: m.body, audience: m.asked ?? m.audience, exclude: m.asked_exclude ?? m.exclude, urgent: m.urgent, ack: m.ack, link: m.link,
          state: m.state, at: when, author: m.author, count,
          /* People who joined the audience after sending can read it too; the figure never passes the number it was sent to. */
          read: sent ? Math.min(count, to.filter((p) => confirmed.has(`${m.id}/${p.id}`) || (readAt.get(p.id) ?? 0) >= when).length) : 0,
          notSeen: sent && m.ack ? to.filter((p) => !confirmed.has(`${m.id}/${p.id}`)).map((p) => ({ id: p.id, name: p.name })) : []
        };
      });
      return { body: { messages } };
    }),
    route("POST", "/oc/messages", async (r) => {
      const who = await auth.who(r), b = r.body, urgent = b.urgent === true;
      /* The urgent safety message may also be sent by an admin. */
      if (!who.duties.includes("messages") && !(urgent && who.duties.includes("admin"))) throw new HttpError(403, "You do not have access to this.", "forbidden");
      const asked = await readAudience(db, b.audience);
      const askedExclude = Array.isArray(b.exclude) && b.exclude.length ? await readAudience(db, b.exclude) : [];
      const audience = await resolveStations(db, asked, r.now), exclude = await resolveStations(db, askedExclude, r.now);
      const later = b.sendAt === undefined || b.sendAt === null ? null : int(b.sendAt, "sendAt", 0, APP_CLOSES);
      let sendAt = later !== null && later > r.now ? later : null;
      const morning = urgent ? null : quietUntil(sendAt ?? r.now);
      if (morning !== null) sendAt = morning;
      if (b.preview === true) {
        const to = await recipients(db, audience, exclude);
        /* What the same people already got today, so one more message is a decision. */
        const today = (await db.query("SELECT audience, exclude FROM messages WHERE state='sent' AND NOT urgent AND at >= $1 AND at <= $2", [new Date(Date.parse(`${dayOf(r.now)}T00:00:00+07:00`)), new Date(r.now)])).rows;
        const most = to.reduce((n, p) => Math.max(n, today.filter((m) => reaches(m.audience, p.words) && !reaches(m.exclude ?? [], p.words)).length), 0);
        return { body: { today: most, count: to.length, sample: to.slice(0, 5).map((p) => p.name), quiet: morning !== null } };
      }
      const link = b.link ? text(b.link, "link", 200) : null;
      if (link && !/^\/(?![/\\])/.test(link)) throw bad("The link must be a page of this app.");
      const draft: Draft = { title: text(b.title, "title", 80), body: text(b.body, "body", 600), audience, exclude, urgent, ack: b.ack === true, link, author: who.actor, asked, askedExclude };
      const out = await db.tx(async (q) => {
        /* The contract has no client id here, so the same message by the same author within a minute is taken as a repeated request. */
        await q.query("SELECT pg_advisory_xact_lock(hashtext('app:message'))");
        const same = (await q.query("SELECT id, recipients, state FROM messages WHERE author=$1 AND title=$2 AND body=$3 AND asked=$4 AND state<>'cancelled' AND coalesce(send_at, at) BETWEEN $5 AND $6",
          [who.actor, draft.title, draft.body, asked, new Date((sendAt ?? r.now) - 60_000), new Date((sendAt ?? r.now) + 60_000)])).rows[0];
        if (same) return { id: same.id as number, count: same.recipients as number, note: null };
        const made = await postMessage(q, draft, r.now, sendAt);
        await audit(q, who.actor, "message", String(made.id), r.now, { audience: asked, count: made.count, scheduled: sendAt !== null });
        return made;
      });
      if (out.note) push.send(out.note);
      return { body: { id: out.id, count: out.count, state: sendAt === null ? "sent" : "scheduled" } };
    }),
    route("POST", "/oc/messages/:id/cancel", async (r) => {
      const who = await auth.duty(r, "messages"), id = int(Number(r.params[0]), "id", 1, 1e12);
      const done = await db.query("UPDATE messages SET state='cancelled' WHERE id=$1 AND state='scheduled'", [id]);
      if (!done.rowCount) {
        const m = (await db.query("SELECT state FROM messages WHERE id=$1", [id])).rows[0];
        if (!m) throw new HttpError(404, "Not found.", "not_found");
        if (m.state !== "cancelled") throw new HttpError(409, "This message was already sent.", "sent");
      } else await audit(db, who.actor, "message_cancel", String(id), r.now);
      return { body: { ok: true } };
    }),
    route("POST", "/me/messages/:id/seen", async (r) => {
      const me = await auth.participant(r), id = int(Number(r.params[0]), "id", 1, 1e12);
      const person = (await attendees(db)).find((p) => p.id === me);
      const m = (await db.query("SELECT audience, exclude FROM messages WHERE id=$1 AND state='sent' AND at <= $2", [id, new Date(r.now)])).rows[0];
      if (!person || !m || !reaches(m.audience, person.words) || reaches(m.exclude, person.words)) throw new HttpError(404, "Not found.", "not_found");
      await db.query("INSERT INTO message_seen VALUES ($1,$2,$3) ON CONFLICT DO NOTHING", [id, me, new Date(r.now)]);
      return { body: { ok: true } };
    })
  ];
}
