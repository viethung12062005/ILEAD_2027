/* Work that happens by the clock. One runner; an advisory lock keeps it to one copy of the server at a time. */
import type { Db } from "../platform/db.ts";
import type { Note, Push, Topic } from "../platform/push.ts";
import { logError } from "../platform/log.ts";
import { attendees, breakfastFor, GONE } from "./audience.ts";
import { postMessage, sendDue } from "./messages.ts";
import { syncParticipants } from "./participants.ts";
import { deleteOldChat } from "./chat.ts";
import { deleteOldPhotos } from "./photos.ts";
import type { SheetSync } from "./sheets.ts";
import { URGENT } from "../../../shared/oc.ts";
import { APP_CLOSES, dateLabel, quietUntil, timeOf } from "../../../shared/conference.ts";

const MIN = 60_000, EVERY = 30_000;

async function breakfastReminder(db: Db, push: Push, now: number) {
  if (quietUntil(now) !== null) return;
  const notes = await db.tx(async (q) => {
    /* Claiming the day first means one reminder, also after a restart. */
    const days = (await q.query("UPDATE breakfast_days SET reminded_at=$1 WHERE reminded_at IS NULL AND opens_at <= $1 AND closes_at > $1 AND closes_at <= $2 RETURNING day, closes_at",
      [new Date(now), new Date(now + 60 * MIN)])).rows;
    const out: Note[] = [];
    for (const d of days) {
      const chosen = new Set((await q.query("SELECT participant_id FROM breakfast_orders WHERE day=$1", [d.day])).rows.map((o) => o.participant_id));
      const audience = (await attendees(q)).filter((p) => breakfastFor(p).includes(d.day) && !chosen.has(p.id)).map((p) => `person:${p.id}`);
      if (!audience.length) continue;
      const sent = await postMessage(q, { title: "Choose your breakfast", body: `Ordering for ${dateLabel(Date.parse(`${d.day}T12:00:00+07:00`))} closes at ${timeOf(+d.closes_at)}.`, audience, link: `/breakfast/${d.day}`, author: "Organising committee" }, now, null);
      if (sent.note) out.push(sent.note);
    }
    return out;
  });
  for (const n of notes) push.send(n);
}

async function shiftReminder(db: Db, push: Push, now: number) {
  const due = (await db.query("UPDATE shifts SET reminded_at=$1 WHERE reminded_at IS NULL AND person_id IS NOT NULL AND starts_at > $1 AND starts_at <= $2 RETURNING station, place, starts_at, person_id",
    [new Date(now), new Date(now + 10 * MIN)])).rows;
  for (const s of due) push.send({ title: `Your shift starts at ${timeOf(+s.starts_at)}`, body: `${s.station}, ${s.place}`, audience: [`person:${s.person_id}`], link: "/shift" });
}

/* Fifteen minutes before an item starts, everybody it is for hears about it once. Not at night; a moved item reminds again. */
const topicOf = (kind: string): Topic => (/meal|food|dining/.test(kind) ? "meal" : /bus/.test(kind) ? "bus" : "session");
async function agendaReminder(db: Db, push: Push, now: number) {
  if (quietUntil(now) !== null) return;
  const due = (await db.query(`WITH c AS (INSERT INTO agenda_reminders (item_id, starts_at, sent_at)
      SELECT id, starts_at, $1 FROM agenda_items WHERE starts_at > $1 AND starts_at <= $2 ON CONFLICT DO NOTHING RETURNING item_id)
    SELECT a.title, a.place, a.kind, a.audience, a.starts_at FROM agenda_items a JOIN c ON c.item_id=a.id`, [new Date(now), new Date(now + 15 * MIN)])).rows;
  for (const a of due) push.send({ title: `${a.title} at ${timeOf(+a.starts_at)}`, body: `${a.place}. Starts in about ${Math.max(1, Math.round((+a.starts_at - now) / MIN))} minutes.`, audience: a.audience, link: "/agenda", topic: topicOf(a.kind) });
}

/* A request nobody takes goes one step up, once: health and safety after 3 minutes at any hour, the rest after 10 minutes and not at night. */
async function helpEscalation(db: Db, push: Push, now: number) {
  const due = (await db.query(`UPDATE help_requests SET escalated_at=$1 WHERE escalated_at IS NULL AND answer IS NULL AND taken_by IS NULL
    AND ((category = ANY($2) AND at <= $3) OR ($5 AND category <> ALL($2) AND at <= $4)) RETURNING category = ANY($2) AS urgent`,
    [new Date(now), URGENT, new Date(now - 3 * MIN), new Date(now - 10 * MIN), quietUntil(now) === null])).rows;
  if (!due.length) return;
  const urgent = due.some((h) => h.urgent);
  const ids = (await db.query("SELECT id FROM participants WHERE state <> ALL($1) AND duties && ARRAY['admin','care']", [GONE])).rows;
  /* It says nothing about the person: it can be read on a locked phone. */
  if (ids.length) push.send({ title: urgent ? "Nobody has taken an urgent request" : due.length === 1 ? "A help request is waiting" : `${due.length} help requests are waiting`,
    body: urgent ? "Open the help desk now, or call the person on duty." : "Nobody has taken it for 10 minutes. Open the help desk.", audience: ids.map((p) => `person:${p.id}`), link: "/oc/help" });
}

export async function runJobs(db: Db, push: Push, now: number, sheets: SheetSync | null = null): Promise<void> {
  await db.tx(async (lock) => {
    if (!(await lock.query("SELECT pg_try_advisory_xact_lock(hashtext('app:jobs:' || current_schema())) AS ok")).rows[0].ok) return;
    const jobs: [string, number, () => Promise<unknown>][] = [
      ["scheduled_messages", 0, () => sendDue(db, push, now)],
      ["breakfast_reminder", 0, () => breakfastReminder(db, push, now)],
      ["agenda_reminder", 0, () => agendaReminder(db, push, now)],
      ["shift_reminder", 0, () => shiftReminder(db, push, now)],
      ["participant_sync", 5 * MIN, async () => { if (now < APP_CLOSES) await syncParticipants(db); }],
      ["help_escalation", 0, () => helpEscalation(db, push, now)],
      ["photo_cleanup", 60 * MIN, () => deleteOldPhotos(db, now)],
      ["chat_cleanup", 60 * MIN, () => deleteOldChat(db, now)],
      /* Last, because it waits for Google: the reminders above are never late because of it. */
      ["sheets", MIN - EVERY / 2, async () => { if (sheets && now < APP_CLOSES) await sheets.run(now); }]
    ];
    for (const [name, gap, run] of jobs) {
      try {
        const last = (await db.query("SELECT last_run_at FROM job_runs WHERE name=$1", [name])).rows[0];
        if (gap && last && now - +last.last_run_at < gap) continue;
        let error: string | null = null;
        try { await run(); } catch (e) { error = String((e as Error).message).slice(0, 300); logError("job_failed", e, { job: name }); }
        await db.query("INSERT INTO job_runs VALUES ($1,$2,$3) ON CONFLICT (name) DO UPDATE SET last_run_at=$2, last_error=$3", [name, new Date(now), error]);
      } catch (e) { logError("job_failed", e, { job: name }); }
    }
  });
}

/* Returns a function that stops the runner. */
export function startJobs(db: Db, push: Push, clock: () => number = Date.now, sheets: SheetSync | null = null): () => void {
  let busy = false;
  const timer = setInterval(() => {
    if (busy) return;
    busy = true;
    void runJobs(db, push, clock(), sheets).catch((e) => logError("job_failed", e)).finally(() => { busy = false; });
  }, EVERY);
  timer.unref();
  return () => clearInterval(timer);
}
