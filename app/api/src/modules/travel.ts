/* Arrival and flights of each person, buddies of international guests, and the headcount of each track. */
import type { Db, Q, Row } from "../platform/db.ts";
import type { Auth } from "../platform/auth.ts";
import type { Push } from "../platform/push.ts";
import { bad, HttpError, int, route, text, uuid, type Route } from "../platform/http.ts";
import { GONE } from "./audience.ts";
import { audit } from "./oc.ts";
import { NO_TRAVEL, phoneOf, TRAVEL_FROM, TRAVEL_UNTIL, WAYS, type Buddy, type Guest, type Travel, type Way } from "../../../shared/travel.ts";

const ms = (v: Date | null) => (v ? +v : null);
export const toTravel = (r: Row | undefined): Travel => r ? { arrivesAt: ms(r.arrives_at), arrivesHow: r.arrives_how, flightIn: r.flight_in, leavesAt: ms(r.leaves_at), flightOut: r.flight_out, whatsapp: r.whatsapp } : NO_TRAVEL;
export const travelMap = async (q: Q): Promise<Map<string, Travel>> => new Map((await q.query("SELECT * FROM travel")).rows.map((r) => [r.participant_id, toTravel(r)]));

/* The people this person can call: the own buddies, or the guests this person looks after. */
export async function buddiesOf(q: Q, id: string): Promise<Buddy[]> {
  const rows = (await q.query(`SELECT x.role, p.id, p.name, p.committee, t.whatsapp, t.arrives_at, t.flight_in FROM (
      SELECT buddy_id AS id, 'buddy' AS role FROM buddies WHERE guest_id=$1 UNION ALL SELECT backup_id, 'backup' FROM buddies WHERE guest_id=$1
      UNION ALL SELECT guest_id, 'guest' FROM buddies WHERE $1 IN (buddy_id, backup_id)) x
    JOIN participants p ON p.id=x.id LEFT JOIN travel t ON t.participant_id=p.id WHERE p.state <> ALL($2) ORDER BY x.role='backup', p.name`, [id, GONE])).rows;
  return rows.map((r) => ({ id: r.id, name: r.name, committee: r.committee, role: r.role, whatsapp: r.whatsapp, ...(r.role === "guest" ? { travel: { arrivesAt: ms(r.arrives_at), flightIn: r.flight_in } } : {}) }));
}

function time(v: unknown, name: string): Date | null {
  if (v === null || v === undefined) return null;
  if (typeof v !== "number" || v < TRAVEL_FROM || v > TRAVEL_UNTIL) throw bad(`Check the date of your ${name}.`);
  return new Date(v);
}
const flight = (v: unknown) => (v ? text(v, "flight", 40).toUpperCase() : null);

async function save(q: Q, id: string, b: Row, now: number, whatsapp?: string | null) {
  const way = b.arrivesHow ?? null;
  if (way !== null && !WAYS.includes(way as Way)) throw bad("Unknown way to travel.");
  const arrives = time(b.arrivesAt, "arrival"), leaves = time(b.leavesAt, "flight home");
  if (arrives && leaves && +leaves <= +arrives) throw bad("The flight home is before the arrival.");
  /* Without a number of its own, the stored WhatsApp number stays. */
  await q.query(`INSERT INTO travel (participant_id, arrives_at, arrives_how, flight_in, leaves_at, flight_out, whatsapp, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
    ON CONFLICT (participant_id) DO UPDATE SET arrives_at=$2, arrives_how=$3, flight_in=$4, leaves_at=$5, flight_out=$6, updated_at=$8${whatsapp === undefined ? "" : ", whatsapp=$7"}`,
    [id, arrives, way, flight(b.flightIn), leaves, flight(b.flightOut), whatsapp ?? null, new Date(now)]);
}

export function travelRoutes(db: Db, auth: Auth, push: Push): Route[] {
  return [
    route("PUT", "/me/travel", async (r) => {
      const id = await auth.participant(r), given = r.body.whatsapp ? text(r.body.whatsapp, "WhatsApp number", 30) : null, phone = given && phoneOf(given);
      if (given && !phone) throw bad("Write the WhatsApp number with the country code, for example +84 912 345 678.");
      await save(db, id, r.body, r.now, phone);
      return { body: { ok: true } };
    }),
    route("PUT", "/oc/people/:id/travel", async (r) => {
      const who = await auth.duty(r, "people"), id = uuid(r.params[0], "id");
      await db.tx(async (q) => {
        if (!(await q.query("SELECT 1 FROM participants WHERE id=$1 AND NOT erased", [id])).rowCount) throw new HttpError(404, "Not found.", "not_found");
        await save(q, id, r.body, r.now);
        await audit(q, who.actor, "travel", id, r.now);
      });
      return { body: { ok: true } };
    }),
    route("PUT", "/oc/people/:id/buddy", async (r) => {
      const who = await auth.duty(r, "people"), id = uuid(r.params[0], "id"), [buddy, backup] = [r.body.buddyId, r.body.backupId].map((v) => (v ? uuid(v, "buddy") : null));
      if (buddy === id || backup === id || (buddy && buddy === backup)) throw bad("Choose two different people.");
      const fresh = await db.tx(async (q) => {
        const guest = (await q.query("SELECT name, kind FROM participants WHERE id=$1 AND NOT erased FOR UPDATE", [id])).rows[0];
        if (!guest) throw new HttpError(404, "Not found.", "not_found");
        if (guest.kind !== "idg") throw bad("Only international guests have a buddy.");
        const chosen = [buddy, backup].filter((v) => v !== null);
        if ((await q.query("SELECT 1 FROM participants WHERE id = ANY($1) AND state <> ALL($2)", [chosen, GONE])).rowCount !== chosen.length) throw bad("This person is not at the conference any more.");
        const was = (await q.query("SELECT buddy_id, backup_id FROM buddies WHERE guest_id=$1", [id])).rows[0];
        await q.query("INSERT INTO buddies (guest_id, buddy_id, backup_id) VALUES ($1,$2,$3) ON CONFLICT (guest_id) DO UPDATE SET buddy_id=$2, backup_id=$3", [id, buddy, backup]);
        await audit(q, who.actor, "buddy", id, r.now, { buddy, backup });
        return { guest: guest.name as string, people: chosen.filter((v) => v !== was?.buddy_id && v !== was?.backup_id) };
      });
      if (fresh.people.length) push.send({ title: `You look after ${fresh.guest}`, body: "See when they arrive and say hello.", audience: fresh.people.map((v) => `person:${v}`), link: "/travel" });
      return { body: { ok: true } };
    }),
    route("GET", "/oc/guests", async (r) => {
      await auth.duty(r, "people");
      const rows = (await db.query(`SELECT p.id, p.name, p.committee, p.country, c.at AS arrived_at, t.*, b.buddy_id, x.name AS buddy, b.backup_id, y.name AS backup FROM participants p
        LEFT JOIN checkins c ON c.participant_id=p.id AND c.checkpoint='arrival' LEFT JOIN travel t ON t.participant_id=p.id LEFT JOIN buddies b ON b.guest_id=p.id
        LEFT JOIN participants x ON x.id=b.buddy_id AND x.state <> ALL($1) LEFT JOIN participants y ON y.id=b.backup_id AND y.state <> ALL($1)
        WHERE p.kind='idg' AND p.state <> ALL($1) ORDER BY t.arrives_at NULLS LAST, p.name`, [GONE])).rows;
      return { body: { guests: rows.map((g): Guest => ({ id: g.id, name: g.name, committee: g.committee, country: g.country, arrivedAt: ms(g.arrived_at), travel: toTravel(g),
        buddy: g.buddy ? { id: g.buddy_id, name: g.buddy } : null, backup: g.backup ? { id: g.backup_id, name: g.backup } : null })) } };
    }),
    /* The number of people in the room, typed by a facilitator. It may be sent late from the outbox, so an older one never replaces a newer one. */
    route("POST", "/me/session/:item/count", async (r) => {
      const me = await auth.participant(r), item = r.params[0], count = int(r.body.count, "count", 0, 1000), at = typeof r.body.at === "number" ? Math.min(r.body.at, r.now) : r.now;
      const own = (await db.query(`SELECT g.id, p.name, i.starts_at FROM group_members m JOIN groups g ON g.id=m.group_id JOIN participants p ON p.id=m.participant_id JOIN agenda_items i ON i.id=$2
        WHERE m.participant_id=$1 AND p.kind='faci' AND g.kind IN ('track','tribe','commission') AND g.id = ANY(i.audience)`, [me, item])).rows;
      if (!own.length) throw new HttpError(403, "Only a facilitator of this session can do this.", "not_leader");
      if (at < +own[0].starts_at - 30 * 60_000) throw new HttpError(409, "This session has not started yet.", "not_open");
      for (const g of own) await db.query(`INSERT INTO track_counts (item_id, group_id, count, by, at) VALUES ($1,$2,$3,$4,$5)
        ON CONFLICT (item_id, group_id) DO UPDATE SET count=$3, by=$4, at=$5 WHERE track_counts.at <= $5`, [item, g.id, count, g.name, new Date(at)]);
      return { body: { ok: true } };
    })
  ];
}
