/* Meals and breakfast: who is expected, the number confirmed to the kitchen, and orders entered at the desk. */
import type { Db, Q } from "../platform/db.ts";
import type { Auth } from "../platform/auth.ts";
import { bad, HttpError, int, route, text, uuid, type Route } from "../platform/http.ts";
import { attendees, attends, breakfastFor, exceptionsOf, GONE, type Attendee } from "./audience.ts";
import { anyDuty, audit } from "./oc.ts";
import { APP_CLOSES, DAYS } from "../../../shared/conference.ts";
import type { BreakfastBoard, Meal } from "../../../shared/oc.ts";

export async function meals(q: Q, people: Attendee[]): Promise<Meal[]> {
  const items = (await q.query("SELECT id, title, starts_at, place, audience FROM agenda_items WHERE kind='meal' ORDER BY starts_at, id")).rows;
  const confirmed = new Map((await q.query("SELECT DISTINCT ON (item_id) * FROM meal_counts ORDER BY item_id, seq DESC")).rows.map((c) => [c.item_id, c]));
  return items.map((i): Meal => {
    const expected = people.filter((p) => attends(i, p)), diets: Record<string, number> = {}, c = confirmed.get(i.id);
    for (const p of expected) if (p.diet) diets[p.diet] = (diets[p.diet] ?? 0) + 1;
    return { itemId: i.id, title: i.title, startsAt: +i.starts_at, place: i.place, expected: expected.length, diets, confirmed: c ? { count: c.count, note: c.note, by: c.by, at: +c.at } : null };
  });
}

export async function breakfastBoard(q: Q, people: Attendee[]): Promise<BreakfastBoard[]> {
  const days = (await q.query("SELECT * FROM breakfast_days ORDER BY day")).rows;
  const orders = (await q.query("SELECT day, participant_id, choice, released_at FROM breakfast_orders")).rows;
  const collected = (await q.query("SELECT checkpoint, participant_id FROM checkins WHERE checkpoint LIKE 'breakfast:%'")).rows;
  return days.map((d): BreakfastBoard => {
    const eligible = people.filter((p) => breakfastFor(p).includes(d.day)), own = new Map(orders.filter((o) => o.day === d.day).map((o) => [o.participant_id, o.choice as string]));
    const got = new Set(collected.filter((c) => c.checkpoint === `breakfast:${d.day}`).map((c) => c.participant_id)), freed = new Set(orders.filter((o) => o.day === d.day && o.released_at).map((o) => o.participant_id));
    const totals: Record<string, number> = Object.fromEntries(d.options.map((o: string) => [o, 0]));
    for (const p of eligible) if (own.has(p.id)) totals[own.get(p.id)!] = (totals[own.get(p.id)!] ?? 0) + 1;
    return { day: d.day, opensAt: +d.opens_at, closesAt: +d.closes_at, options: d.options, eligible: eligible.length, totals,
      collected: got.size,
      left: eligible.filter((p) => own.has(p.id) && own.get(p.id) !== "skip" && !got.has(p.id)).map((p) => ({ id: p.id, name: p.name, committee: p.committee, choice: own.get(p.id)!, released: freed.has(p.id) })),
      noAnswer: eligible.filter((p) => !own.has(p.id)).map((p) => ({ id: p.id, name: p.name, committee: p.committee })) };
  });
}

/* Opening hours and options of one breakfast. A new closing time gets a new reminder. */
export async function saveBreakfastDay(q: Q, date: string, b: Record<string, unknown>, actor: string, now: number) {
  const opensAt = int(b.opensAt, "opensAt", 0, APP_CLOSES), closesAt = int(b.closesAt, "closesAt", 0, APP_CLOSES);
  if (closesAt <= opensAt) throw bad("Ordering must close after it opens.");
  if (!Array.isArray(b.options) || !b.options.length || b.options.length > 10) throw bad("Give between 1 and 10 options.");
  const options = [...new Set(b.options.map((o) => text(o, "option", 80)))];
  await q.query(`INSERT INTO breakfast_days (day, opens_at, closes_at, options) VALUES ($1,$2,$3,$4) ON CONFLICT (day) DO UPDATE SET opens_at=$2, closes_at=$3, options=$4,
    reminded_at = CASE WHEN breakfast_days.closes_at=$3 THEN breakfast_days.reminded_at END`, [date, new Date(opensAt), new Date(closesAt), options]);
  await audit(q, actor, "breakfast_day", date, now, { opensAt, closesAt, options });
}

export function mealRoutes(db: Db, auth: Auth): Route[] {
  const day = (v: string) => { if (!DAYS.some((d) => d.date === v)) throw bad("This is not a conference day."); return v; };
  return [
    route("GET", "/oc/meals", async (r) => {
      await auth.duty(r, "logistics");
      const people = await attendees(db);
      return { body: { meals: await meals(db, people), breakfast: await breakfastBoard(db, people) } };
    }),
    route("POST", "/oc/meals/:itemId", async (r) => {
      const who = await auth.duty(r, "logistics"), id = r.params[0], count = int(r.body.count, "count", 0, 5000), note = r.body.note ? text(r.body.note, "note", 300) : null;
      await db.tx(async (q) => {
        /* The item lock keeps two identical sends from both being recorded. */
        if (!(await q.query("SELECT 1 FROM agenda_items WHERE id=$1 AND kind='meal' FOR UPDATE", [id])).rowCount) throw new HttpError(404, "This meal does not exist.", "not_found");
        const last = (await q.query("SELECT count, note, by FROM meal_counts WHERE item_id=$1 ORDER BY seq DESC LIMIT 1", [id])).rows[0];
        if (last && last.count === count && last.note === note && last.by === who.actor) return;
        await q.query("INSERT INTO meal_counts (item_id, count, note, by, at) VALUES ($1,$2,$3,$4,$5)", [id, count, note, who.actor, new Date(r.now)]);
        await audit(q, who.actor, "meal_count", id, r.now, { count });
      });
      return { body: { ok: true } };
    }),
    route("PUT", "/oc/breakfast/:day", async (r) => {
      const who = await auth.duty(r, "logistics"), date = day(r.params[0]);
      await db.tx((q) => saveBreakfastDay(q, date, r.body, who.actor, r.now));
      return { body: { ok: true } };
    }),
    route("POST", "/oc/breakfast/:day/order", async (r) => {
      const who = await anyDuty(auth, r, ["logistics", "scan"]), date = day(r.params[0]), id = uuid(r.body.personId, "personId");
      const choice = text(r.body.choice, "choice", 80), reason = text(r.body.reason, "reason", 200, 3);
      await db.tx(async (q) => {
        const d = (await q.query("SELECT options FROM breakfast_days WHERE day=$1", [date])).rows[0];
        if (!d) throw new HttpError(404, "Breakfast is not set up for this day.", "not_found");
        if (!d.options.includes(choice)) throw bad("This is not one of the options.");
        const p = (await q.query("SELECT kind, half FROM participants WHERE id=$1 AND state <> ALL($2) FOR UPDATE", [id, GONE])).rows[0];
        if (!p || !breakfastFor({ kind: p.kind, half: p.half, ex: (await exceptionsOf(q, [id])).get(id) }).includes(date)) throw new HttpError(409, "This person has no breakfast on this day.", "not_eligible");
        const changed = await q.query(`INSERT INTO breakfast_orders (day, participant_id, choice, updated_at) VALUES ($1,$2,$3,$4)
          ON CONFLICT (day, participant_id) DO UPDATE SET choice=$3, updated_at=$4, released_at=NULL, released_by=NULL WHERE breakfast_orders.choice <> $3 OR breakfast_orders.released_at IS NOT NULL`,
          [date, id, choice, new Date(r.now)]);
        if (changed.rowCount) await audit(q, who.actor, "breakfast_order", id, r.now, { day: date, choice, reason });
      });
      return { body: { ok: true } };
    }),
    /* Portions nobody came for can be given away. The phone names the people, so somebody who joined the list a moment ago is not released unseen. */
    route("POST", "/oc/breakfast/:day/release", async (r) => {
      const who = await anyDuty(auth, r, ["logistics", "scan"]), date = day(r.params[0]), ids = r.body.personIds, back = r.body.undo === true;
      if (!Array.isArray(ids) || !ids.length || ids.length > 1000) throw bad("Choose at least one person.");
      const people = ids.map((v) => uuid(v, "personIds"));
      const count = await db.tx(async (q) => {
        const d = (await q.query("SELECT closes_at FROM breakfast_days WHERE day=$1", [date])).rows[0];
        if (!d) throw new HttpError(404, "Breakfast is not set up for this day.", "not_found");
        if (r.now < Math.max(+d.closes_at, Date.parse(`${date}T06:00:00+07:00`))) throw new HttpError(409, "Breakfast has not started yet.", "too_early");
        const done = (await q.query(`UPDATE breakfast_orders o SET released_at=$3, released_by=$4 WHERE o.day=$1 AND o.participant_id = ANY($2) AND o.choice <> 'skip' AND (o.released_at IS NULL) = $5
          AND NOT EXISTS (SELECT 1 FROM checkins c WHERE c.checkpoint=$6 AND c.participant_id=o.participant_id)`,
          [date, people, back ? null : new Date(r.now), back ? null : who.actor, !back, `breakfast:${date}`])).rowCount ?? 0;
        if (done) await audit(q, who.actor, back ? "breakfast_keep" : "breakfast_release", date, r.now, { people: done });
        return done;
      });
      return { body: { count } };
    })
  ];
}
